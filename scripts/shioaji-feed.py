"""Private Windows quote relay. Read the two Shioaji keys as JSON on stdin."""

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
from logging.handlers import RotatingFileHandler
from math import isfinite
import os
from pathlib import Path
from queue import Empty, Queue
import re
import sys
from threading import BoundedSemaphore, Lock, Thread
from time import monotonic, sleep
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import shioaji as sj
from stock_flow import StockFlowStore, STOCK, valid_threshold, DEFAULT_THRESHOLD, delta as flow_delta


PORT = 8765
SITE = "https://exposure-manager.vercel.app"
INDEX = "IX0001"
VIX = "TAIWANVIX"
MARKET_SYMBOLS = ("0050", INDEX)
MAX_SYMBOLS = 100
STREAM_INTERVAL = 20
HOLDINGS_INTERVAL = 60
STALE_SECONDS = 180
TAIPEI = timezone(timedelta(hours=8))
log = logging.getLogger("shioaji-relay")


def log_broker_event(response_code, event_code, _info, _event):
    if event_code in (0, 1, 2, 4, 12, 13, 17):
        log.info("broker event=%s response=%s", event_code, response_code)
    elif event_code == 16 and VIX in (_info or ""):
        log.info("VIX subscription acknowledged: response=%s", response_code)


def chart_updates(store, current, interval):
    """Use the existing SSE connection between scheduled market frames."""
    deadline = monotonic() + interval
    while current:
        remaining = deadline - monotonic()
        if remaining <= 0 or not store.wait_for_chart(current, remaining):
            break
        # Read only memory here. Queueing history remains on the regular path.
        updated = store.snapshot(current["symbol"], current["threshold"], current.get("mode", "amount"))
        if not updated or updated["date"] != current["date"]:
            break
        current = updated
        yield updated
    sleep(max(0, deadline - monotonic()))


def allowed_request(headers, remote_host, remote_login):
    host = headers.get("Host")
    forwarded = headers.get("X-Forwarded-Host")
    if headers.get("Origin") not in (None, SITE):
        return False
    if host == f"127.0.0.1:{PORT}" and forwarded is None:
        return True
    return bool(
        remote_host and remote_login and host == forwarded == remote_host
        and headers.get("X-Forwarded-Proto") == "https"
        and headers.get("Tailscale-User-Login") == remote_login
    )


class QuoteFeed:
    def __init__(self, previous_quotes=(), flow_directory=None):
        self.state = "connecting"
        self.lock = Lock()
        self.asked = set()
        self.unsupported = set()
        self.quotes = {quote["symbol"]: quote for quote in previous_quotes}
        self.references = {}
        self.names = {q["symbol"]: q["name"].strip() for q in self.quotes.values()
                      if isinstance(q.get("name"), str) and q["name"].strip() and q["name"].strip().upper() != q["symbol"]}
        self.requests = Queue()
        self.close_attempts = {}
        self.last_health = None
        self.disconnected_since = None
        self.flows = StockFlowStore(flow_directory)

    def on_broker_event(self, response_code, event_code, info, event):
        log_broker_event(response_code, event_code, info, event)
        if event_code in (1, 2, 12, 17):
            self.flows.disconnected()
            with self.lock:
                if self.disconnected_since is None:
                    self.disconnected_since = int(datetime.now(TAIPEI).timestamp() * 1000)
                self.state = "reconnecting"
        elif event_code in (0, 13):
            with self.lock:
                self.state = "connected"
                self.disconnected_since = None
                restore = sorted(self.asked) if event_code == 13 else []
                self.unsupported.difference_update(restore)
            for code in restore:
                self.requests.put_nowait(code)

    def on_quote(self, event):
        try:
            price = float(event.close)
            stamp = event.datetime
            if isinstance(stamp, tuple):
                stamp = datetime(*stamp)
            stamp = stamp.replace(tzinfo=TAIPEI) if stamp.tzinfo is None else stamp.astimezone(TAIPEI)
        except (ValueError, TypeError, AttributeError, OverflowError):
            return
        if getattr(event, "simtrade", False):
            self.flows.mark_auction(event, stamp)
            return
        if not isfinite(price) or price <= 0:
            return
        millis = int(stamp.timestamp() * 1000)
        if millis > datetime.now(TAIPEI).timestamp() * 1000 + 300000:
            return
        code = event.code
        quote = {
            "symbol": code, "price": price, "quoteTime": millis,
            "date": stamp.date().isoformat(), "source": "永豐 Shioaji",
        }
        try:
            reference = getattr(event, "reference", None)
            reference = float(reference) if reference is not None else price - float(event.price_chg)
            if isfinite(reference) and reference > 0:
                quote["previousClose"] = round(reference, 8)
        except (ValueError, TypeError, AttributeError, OverflowError):
            pass
        if code == INDEX:
            try:
                high, low = float(event.high), float(event.low)
                if isfinite(high) and isfinite(low) and 0 < low <= price <= high:
                    quote.update(high=high, low=low)
            except (ValueError, TypeError, AttributeError, OverflowError):
                pass
        with self.lock:
            previous = self.quotes.get(code)
            if code in self.asked and (not previous or previous["quoteTime"] <= millis):
                if code in self.names:
                    quote["name"] = self.names[code]
                self.quotes[code] = quote
        self.flows.record(event, stamp)

    def read_flow(self, code, threshold, mode="amount"):
        now = datetime.now(TAIPEI)
        with self.lock:
            quote_date = self.quotes.get(code, {}).get("date")
        # Outside the session show the latest trading day, not a fabricated
        # weekend/overnight line. During a weekday session request today's data.
        if now.weekday() < 5 and now.hour >= 9:
            date = now.date().isoformat()
        else:
            previous = now - timedelta(days=1)
            while previous.weekday() >= 5:
                previous -= timedelta(days=1)
            date = quote_date or previous.date().isoformat()
        try:
            if self.flows.ensure(code, date, now):
                self.requests.put_nowait(("flow", code, date))
        except OSError:
            log.warning("stock flow request budget could not be saved")
        return self.flows.snapshot(code, threshold, mode)

    def seed_name(self, contract):
        code, name = str(getattr(contract, "code", "")).strip(), getattr(contract, "name", None)
        if not code or not isinstance(name, str) or not name.strip() or name.strip().upper() == code:
            return
        with self.lock:
            self.names[code] = name.strip()
            if code in self.quotes:
                self.quotes[code] = {**self.quotes[code], "name": name.strip()}

    def seed_previous_close(self, contract):
        # Reuse the already-loaded contract after restarting outside market hours.
        # Its reference is only valid for quotes from the contract's own update date.
        try:
            reference = float(contract.reference)
            date = str(contract.update_date).strip().replace("/", "-")
        except (ValueError, TypeError, AttributeError, OverflowError):
            return
        if not isfinite(reference) or reference <= 0:
            return
        with self.lock:
            self.references[contract.code] = {"symbol": contract.code, "date": date, "previousClose": reference}
            quote = self.quotes.get(contract.code)
            if quote and quote.get("date") == date and "previousClose" not in quote:
                self.quotes[contract.code] = {**quote, "previousClose": reference}

    def read(self, symbols):
        with self.lock:
            new_symbols = list(dict.fromkeys(code for code in symbols if code not in self.asked))
            remaining = max(0, MAX_SYMBOLS - len(self.asked))
            for code in new_symbols[:remaining]:
                self.asked.add(code)
                self.requests.put_nowait(code)
            return self.snapshot(symbols)

    def market_stale(self, now):
        minutes = now.hour * 60 + now.minute
        if now.weekday() >= 5 or not 9 * 60 + STALE_SECONDS // 60 <= minutes < 13 * 60 + 30:
            return False
        cutoff = (now.timestamp() - STALE_SECONDS) * 1000
        return any(self.quotes.get(code, {}).get("quoteTime", 0) < cutoff for code in MARKET_SYMBOLS)

    @staticmethod
    def after_close(now):
        return now.weekday() < 5 and now.hour * 60 + now.minute >= 13 * 60 + 40

    def needs_close(self, code, now):
        quote = self.quotes.get(code, {})
        close = now.replace(hour=13, minute=33 if code == INDEX else 30, second=0, microsecond=0)
        return quote.get("date") != now.date().isoformat() or quote.get("quoteTime", 0) < close.timestamp() * 1000

    def sync_close_if_needed(self, api, now=None):
        now = now or datetime.now(TAIPEI)
        if not self.after_close(now):
            return
        date = now.date().isoformat()
        with self.lock:
            if self.state != "connected":
                return
            self.close_attempts = {key: value for key, value in self.close_attempts.items() if key[0] == date}
            codes = sorted(code for code in self.asked if code != VIX and code not in self.unsupported
                           and self.close_attempts.get((date, code), {}).get("count", 0) < 3
                           and self.close_attempts.get((date, code), {}).get("retryAt", 0) <= now.timestamp()
                           and self.needs_close(code, now))
            for code in codes:
                old = self.close_attempts.get((date, code), {})
                self.close_attempts[(date, code)] = {"count": old.get("count", 0) + 1, "retryAt": now.timestamp() + 300}
        if not codes:
            return
        try:
            contracts = [contract for code in codes if (contract := api.contracts.get(code)) is not None]
            if not contracts:
                return
            snapshots = api.snapshots(contracts, timeout=8000)
            for snapshot in snapshots:
                try:
                    # Shioaji 1.7 snapshot ts encodes Taipei wall-clock nanoseconds,
                    # as displayed by pandas.to_datetime, rather than a UTC instant.
                    stamp = datetime.fromtimestamp(int(snapshot.ts) / 1_000_000_000, timezone.utc).replace(tzinfo=TAIPEI)
                    self.on_quote(SimpleNamespace(code=snapshot.code, close=snapshot.close,
                                  datetime=stamp, price_chg=snapshot.change_price,
                                  high=snapshot.high, low=snapshot.low))
                except (ValueError, TypeError, AttributeError, OverflowError):
                    continue
            log.info("closing snapshot batch requested=%s received=%s", len(contracts), len(snapshots))
        except Exception as error:
            log.warning("closing snapshot failed: %s", type(error).__name__)

    def snapshot(self, symbols):
        now = datetime.now(TAIPEI)
        stale = self.market_stale(now)
        pending = self.after_close(now) and any(self.needs_close(code, now) for code in MARKET_SYMBOLS)
        minute = now.hour * 60 + now.minute
        trading = now.weekday() < 5 and 9 * 60 <= minute < 13 * 60 + 40
        health = (self.state, stale, pending, int(now.timestamp() // 60) if trading else None)
        if health != self.last_health:
            self.last_health = health
            times = {code: self.quotes.get(code, {}).get("quoteTime") for code in MARKET_SYMBOLS}
            log.info("quote health state=%s stale=%s closing_pending=%s times=%s", self.state, stale, pending, json.dumps(times))
        return {
            "state": self.state,
            "marketStale": stale,
            "closingPending": pending,
            "marketSession": "closed" if now.weekday() >= 5 or minute >= 13 * 60 + 40 else "open" if minute >= 9 * 60 else "before_open",
            "brokerDisconnectedAt": self.disconnected_since,
            "quotes": [dict(self.quotes[code]) for code in symbols if code in self.quotes],
            "references": [dict(self.references[code]) for code in symbols if code in self.references],
            "unsupported": [code for code in symbols if code in self.unsupported],
            "stream": True,
        }

    def set_state(self, state):
        with self.lock:
            self.state = state

    def run(self, keys):
        api = sj.Shioaji(simulation=True)
        api.set_event_callback(self.on_broker_event)
        try:
            api.login(api_key=keys["api_key"], secret_key=keys["secret_key"], subscribe_trade=False)
        except Exception as error:
            log.warning("broker login failed: %s", type(error).__name__)
            self.set_state("login_error")
            return
        finally:
            keys.clear()
        api.set_on_tick_stk_v1_callback(self.on_quote)
        api.set_on_quote_idx_v1_callback(self.on_quote)
        log.info("broker login succeeded")
        self.set_state("connected")
        while True:
            try:
                code = self.requests.get(timeout=30)
            except Empty:
                self.sync_close_if_needed(api)
                continue
            if isinstance(code, tuple) and code[0] == "flow":
                _, symbol, date = code
                try:
                    contract = api.contracts.get(symbol)
                    if contract is None or contract.security_type != sj.SecurityType.Stock:
                        raise LookupError(symbol)
                    data = api.ticks(contract, date=date, timeout=8000)
                    self.flows.apply_history(symbol, date, data)
                    log.info("stock flow history received: %s %s", symbol, date)
                except Exception as error:
                    self.flows.apply_history(symbol, date, None, failed=True)
                    log.warning("stock flow history failed: %s %s", symbol, type(error).__name__)
                continue
            try:
                contract = api.contracts.get(code)
                if contract is None or contract.security_type not in (sj.SecurityType.Stock, sj.SecurityType.Index):
                    raise LookupError(code)
                self.seed_name(contract)
                try:
                    info = api.contracts.info(contract) if hasattr(api.contracts, "info") else contract
                    self.seed_name(info)
                    self.seed_previous_close(info)
                    info_date = str(getattr(info, "update_date", "")).replace("/", "-")
                    level = getattr(info, "disposition_level", None)
                    interval = getattr(info, "disposition_match_interval_min", None)
                    if level is not None or interval is not None:
                        self.flows.set_market_info(code, info_date, bool((interval or 0) > 0 or (level or 0) > 0))
                except Exception:
                    pass
                quote_type = sj.QuoteType.Quote if contract.security_type == sj.SecurityType.Index else sj.QuoteType.Tick
                api.subscribe(contract, quote_type=quote_type)
            except Exception as error:
                if code in (*MARKET_SYMBOLS, VIX):
                    log.warning("benchmark subscription failed: %s %s", code, type(error).__name__)
                with self.lock:
                    self.unsupported.add(code)


def serve(keys):
    log_path = os.environ.get("EXPOSURE_SHIOAJI_LOG_FILE")
    if log_path:
        try:
            handler = RotatingFileHandler(log_path, maxBytes=1048576, backupCount=2, encoding="utf-8")
            handler.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
            log.addHandler(handler)
            log.setLevel(logging.INFO)
        except OSError:
            pass
    previous_quotes = list(keys.pop("previous_quotes", ()))
    cache_path = Path(log_path).with_name("quotes-cache.json") if log_path else None
    if cache_path:
        try:
            saved = json.loads(cache_path.read_text(encoding="utf-8"))
            previous_quotes.extend(saved.get("quotes", []))
        except (OSError, ValueError, TypeError, AttributeError):
            pass
    latest = {}
    for quote in previous_quotes:
        try:
            code, stamp, price = quote["symbol"], int(quote["quoteTime"]), float(quote["price"])
            if not re.fullmatch(r"[A-Z0-9.-]{1,12}", code) or not isfinite(price) or price <= 0 or stamp <= 0:
                continue
            if stamp > datetime.now(TAIPEI).timestamp() * 1000 + 300000:
                continue
            if stamp >= latest.get(code, {}).get("quoteTime", 0):
                latest[code] = {**quote, "quoteTime": stamp, "price": price}
        except (KeyError, TypeError, ValueError, OverflowError):
            continue
    feed = QuoteFeed(latest.values(), cache_path.with_name("stock-flow") if cache_path else None)
    feed.read((*MARKET_SYMBOLS, VIX, *latest))
    if cache_path:
        def save_quotes():
            previous = None
            while True:
                try:
                    with feed.lock:
                        quotes = [dict(quote) for quote in feed.quotes.values()]
                    body = json.dumps({"quotes": quotes}, ensure_ascii=False, sort_keys=True)
                    if body != previous:
                        temporary = cache_path.with_suffix(".tmp")
                        temporary.write_text(body, encoding="utf-8")
                        os.replace(temporary, cache_path)
                        previous = body
                    feed.flows.save()
                except OSError:
                    log.warning("quote cache write failed")
                sleep(60)
        Thread(target=save_quotes, daemon=True).start()
    stream_slots = BoundedSemaphore(12)
    remote_host = os.environ.get("EXPOSURE_TAILSCALE_HOST")
    remote_login = os.environ.get("EXPOSURE_TAILSCALE_LOGIN")
    token_path = os.environ.get("EXPOSURE_NGROK_TOKEN_FILE")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            origin = self.headers.get("Origin")
            target = urlsplit(self.path)
            if not allowed_request(self.headers, remote_host, remote_login):
                self.send_error(403)
                return
            if target.path == "/pair-ngrok":
                if origin != SITE or target.query:
                    self.send_error(403)
                    return
                try:
                    token = Path(token_path).read_text(encoding="ascii").strip() if token_path else ""
                except OSError:
                    token = ""
                if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
                    self.send_error(503)
                    return
                body = json.dumps({"token": token}).encode("ascii")
                self.quote_headers(origin, "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if target.path not in ("/quotes", "/stream"):
                self.send_error(404)
                return
            query = parse_qs(target.query)
            raw = query.get("symbols", ["0050,IX0001"])[0]
            if len(raw) > MAX_SYMBOLS * 13:
                self.send_error(400)
                return
            symbols = list(dict.fromkeys(code for code in raw.split(",") if re.fullmatch(r"[A-Z0-9.-]{1,12}", code)))
            flow = query.get("flow", [""])[0]
            mode = query.get("mode", ["amount"])[0]
            threshold = valid_threshold(query.get("threshold", [DEFAULT_THRESHOLD])[0])
            if flow and (not STOCK.fullmatch(flow) or flow not in symbols or mode not in ("xq", "amount") or mode == "amount" and threshold is None):
                self.send_error(400)
                return
            if target.path == "/stream":
                if not 1 <= len(symbols) <= MAX_SYMBOLS:
                    self.send_error(400)
                    return
                if not stream_slots.acquire(blocking=False):
                    self.send_error(503)
                    return
                try:
                    self.stream_quotes(origin, symbols, flow, threshold, mode)
                finally:
                    stream_slots.release()
                return
            snapshot = feed.read(symbols[:MAX_SYMBOLS])
            if flow:
                snapshot["stockFlow"] = feed.read_flow(flow, threshold, mode)
            body = json.dumps(snapshot, ensure_ascii=False).encode("utf-8")
            self.quote_headers(origin, "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def quote_headers(self, origin, content_type):
            self.send_response(200)
            if origin == SITE:
                self.send_header("Access-Control-Allow-Origin", SITE)
                self.send_header("Vary", "Origin")
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")

        def stream_quotes(self, origin, symbols, flow="", threshold=DEFAULT_THRESHOLD, mode="amount"):
            self.quote_headers(origin, "text/event-stream; charset=utf-8")
            self.end_headers()
            self.connection.settimeout(5)
            market_symbols = [code for code in symbols if code in (symbols[0], INDEX, VIX)]
            previous_market = None
            previous_flow = None
            cycle = 0
            try:
                while True:
                    full_sync = cycle == 0
                    snapshot = feed.read(symbols if full_sync else market_symbols)
                    market = snapshot
                    if full_sync:
                        market = {
                            **snapshot,
                            "quotes": [quote for quote in snapshot["quotes"] if quote["symbol"] in market_symbols],
                            "references": [ref for ref in snapshot["references"] if ref["symbol"] in market_symbols],
                            "unsupported": [code for code in snapshot["unsupported"] if code in market_symbols],
                        }
                        snapshot = {**snapshot, "holdingsSync": True}
                    frame = ": heartbeat\n\n"
                    current_flow = feed.read_flow(flow, threshold, mode) if flow and market["state"] in ("connected", "reconnecting") else None
                    changed_flow = flow_delta(current_flow, previous_flow)
                    if changed_flow:
                        snapshot = {**snapshot, "stockFlow": changed_flow}
                    if full_sync or market != previous_market or changed_flow:
                        frame = "data: " + json.dumps(snapshot, ensure_ascii=False) + "\n\n"
                    self.wfile.write(frame.encode("utf-8"))
                    self.wfile.flush()
                    previous_market = market
                    previous_flow = current_flow
                    cycle = (cycle + 1) % (HOLDINGS_INTERVAL // STREAM_INTERVAL)
                    for updated in chart_updates(feed.flows, current_flow, STREAM_INTERVAL):
                        change = flow_delta(updated, previous_flow)
                        if change:
                            # Repeat only the market envelope, never a holdings sync.
                            extra = {**market, "stockFlow": change}
                            self.wfile.write(("data: " + json.dumps(extra, ensure_ascii=False) + "\n\n").encode("utf-8"))
                            self.wfile.flush()
                        previous_flow = updated
            except OSError:
                return

    with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as server:
        Thread(target=feed.run, args=(keys,), daemon=True).start()
        server.serve_forever()


if __name__ == "__main__":
    serve(json.load(sys.stdin.buffer))
