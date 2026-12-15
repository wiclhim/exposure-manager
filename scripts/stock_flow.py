"""Size-based Taiwan stock flow, derived from regular-lot Shioaji trades.

This estimates aggressive buying/selling by trade size, not investor identity.
Historical calls are queued by the relay, never made from a tick callback.
"""
from datetime import datetime, timedelta, timezone
import gzip
import json
from math import isfinite
import os
from pathlib import Path
import re
from threading import Condition, Lock
import uuid

TAIPEI = timezone(timedelta(hours=8))
STOCK = re.compile(r"\d{4,6}[A-Z]?")
DEFAULT_THRESHOLD = 1_000_000
# XQ's currently published "單別定義" table. Each row contains the
# opening-price upper bound and the medium/large/extra-large amount thresholds.
XQ_TIERS = (
    (10, 200_000, 400_000, 800_000), (20, 200_000, 400_000, 800_000),
    (30, 250_000, 400_000, 800_000), (40, 250_000, 500_000, 1_000_000),
    (50, 250_000, 500_000, 1_000_000), (100, 350_000, 700_000, 1_200_000),
    (200, 600_000, 1_200_000, 2_000_000), (500, 1_000_000, 2_000_000, 4_000_000),
    (1000, 1_500_000, 2_500_000, 4_000_000), (float("inf"), 2_000_000, 2_500_000, 4_000_000),
)


def xq_thresholds(opening):
    if opening is None or not isfinite(opening) or opening <= 0:
        return None
    for upper, medium, large, extra in XQ_TIERS:
        if opening < upper:
            return dict(medium=medium, large=large, extra=extra)


def valid_threshold(value):
    try:
        value = float(value)
        return value if isfinite(value) and 10_000 <= value <= 1_000_000_000 else None
    except (TypeError, ValueError, OverflowError):
        return None


def historical_records(data, date):
    """Shioaji ts stores Taipei wall-clock nanoseconds, not UTC instants."""
    def values(key):
        value = data.get(key, ()) if isinstance(data, dict) else getattr(data, key, ())
        return value if value is not None else ()
    rows = []
    for ts, price, volume, side in zip(values("ts"), values("close"), values("volume"), values("tick_type")):
        try:
            micros = int(ts) // 1000 - 8 * 3600 * 1_000_000
            stamp = datetime.fromtimestamp(micros / 1_000_000, TAIPEI)
            price, volume, side = float(price), int(volume), int(side)
            if stamp.date().isoformat() != date or not 540 <= stamp.hour * 60 + stamp.minute <= 810:
                continue
            if not isfinite(price) or price <= 0 or volume <= 0:
                continue
            rows.append([micros, price, volume, side if side in (1, 2) else 0, price * volume * 1000])
        except (ValueError, TypeError, OverflowError, OSError):
            continue
    # Equal timestamps can represent distinct valid trades. Do not deduplicate them.
    return sorted(rows, key=lambda row: row[0])


class StockFlowStore:
    def __init__(self, directory=None):
        self.directory = Path(directory) if directory else None
        self.lock = Lock()
        self.chart_changed = Condition(self.lock)
        self.days = {}
        self.market_info = {}
        self.epoch = uuid.uuid4().hex
        self.budget = {}
        if self.directory:
            try:
                self.budget = json.loads((self.directory / "requests.json").read_text("utf-8"))
            except (OSError, ValueError, TypeError):
                pass

    @staticmethod
    def day(date):
        return dict(date=date, records=[], complete=False, status="waiting", revision=0,
                    generation=0, last_total=0, queued=False, retry_at=0, memo={}, opening=None,
                    opening_stamp=None, auction_pending=False)

    def set_market_info(self, code, date, periodic):
        with self.lock:
            previous = self.market_info.get(code)
            self.market_info[code] = (date, bool(periodic))
            if code in self.days and previous != self.market_info[code]:
                self.days[code]["revision"] += 1
                self.days[code]["memo"].clear()

    def mark_auction(self, event, stamp):
        if getattr(event, "intraday_odd", False):
            return
        with self.lock:
            item = self.days.get(str(getattr(event, "code", "")))
            if item and item["date"] == stamp.date().isoformat():
                item["auction_pending"] = True

    def _load(self, code, date):
        item = self.day(date)
        if self.directory:
            try:
                with gzip.open(self.directory / (code + ".json.gz"), "rt", encoding="utf-8") as stream:
                    saved = json.load(stream)
                if saved.get("date") == date:
                    rows = saved.get("records", [])
                    if isinstance(rows, list) and len(rows) <= 1_000_000:
                        clean = []
                        for row in rows:
                            if not isinstance(row, list) or len(row) not in (5, 6) or not all(isinstance(n, (int, float)) and isfinite(n) for n in row):
                                continue
                            stamp = datetime.fromtimestamp(row[0] / 1_000_000, TAIPEI)
                            if stamp.date().isoformat() == date and 540 <= stamp.hour * 60 + stamp.minute <= 810 and row[1] > 0 and row[2] > 0 and row[3] in (0, 1, 2) and row[4] > 0:
                                clean.append(row)
                        item["records"] = sorted(clean, key=lambda row: row[0])
                        item["last_total"] = max(0, int(saved.get("last_total", 0)))
                        # A closed, fully fetched session survives restarts. Today's
                        # cache can have an offline gap, and must be reconciled once.
                        item["complete"] = bool(saved.get("complete")) and date < datetime.now(TAIPEI).date().isoformat()
                        opening = saved.get("opening")
                        item["opening"] = opening if isinstance(opening, (int, float)) and isfinite(opening) and opening > 0 else clean[0][1] if clean and saved.get("complete") else None
                        item["opening_stamp"] = saved.get("opening_stamp") or (clean[0][0] if clean and saved.get("complete") else None)
                        item["status"] = "ready" if item["complete"] else "partial"
                        item["revision"] = 1
            except (OSError, ValueError, TypeError, OverflowError):
                pass
        return item

    def ensure(self, code, date, now=None):
        """Return True once when a bounded historical request should be queued."""
        now = now or datetime.now(TAIPEI)
        if not STOCK.fullmatch(code):
            return False
        with self.lock:
            item = self.days.get(code)
            if item is None or item["date"] < date:
                item = self.days[code] = self._load(code, date)
            if item["date"] != date or item["complete"] or item["queued"] or now.timestamp() < item["retry_at"]:
                return False
            today = now.date().isoformat()
            self.budget = {k: v for k, v in self.budget.items() if k.startswith(today + ":")}
            count = sum(self.budget.values())
            key = today + ":" + code
            if count >= 8 or self.budget.get(key, 0) >= 2:
                item["status"] = "partial" if item["records"] else "limit"
                return False
            self.budget[key] = self.budget.get(key, 0) + 1
            # Persist the budget before enqueueing: service restarts cannot reset it.
            if self.directory:
                self.directory.mkdir(parents=True, exist_ok=True)
                temporary = self.directory / "requests.tmp"
                temporary.write_text(json.dumps(self.budget), "utf-8")
                os.replace(temporary, self.directory / "requests.json")
            item["queued"], item["status"] = True, "loading"
            item["retry_at"] = now.timestamp() + 300
            return True

    def record(self, event, stamp):
        code = str(getattr(event, "code", ""))
        if not STOCK.fullmatch(code) or getattr(event, "simtrade", False) or getattr(event, "intraday_odd", False):
            return
        if not 540 <= stamp.hour * 60 + stamp.minute <= 810:
            return
        try:
            price, volume = float(event.close), int(event.volume)
            total, side = int(event.total_volume), int(event.tick_type)
            amount = float(getattr(event, "amount", 0))
            if not isfinite(amount) or amount <= 0:
                amount = price * volume * 1000
            if not isfinite(price) or price <= 0 or volume <= 0 or total < volume:
                return
        except (ValueError, TypeError, AttributeError, OverflowError):
            return
        date, micros = stamp.date().isoformat(), int(stamp.timestamp() * 1_000_000)
        with self.lock:
            item = self.days.get(code)
            if item is None:
                return  # Capture only stocks whose chart has been requested.
            if item["date"] < date:
                item = self.days[code] = self.day(date)
            if item["date"] != date or total <= item["last_total"]:
                return
            # Reject out-of-order replays before updating the session's opening.
            if item["records"] and micros < item["records"][-1][0]:
                return
            had_opening = item["opening"] is not None
            try:
                opening = float(event.open)
                if isfinite(opening) and opening > 0 and item["opening"] is None:
                    item["opening"] = opening
            except (AttributeError, ValueError, TypeError):
                pass
            if total == volume:
                item["opening_stamp"] = micros
                item["opening"] = item["opening"] or price
            # SDK reconnection may replay trades already covered by history/cache.
            if item["last_total"] and total - item["last_total"] != volume:
                item["complete"] = False
                item["status"] = "partial"
            item["last_total"] = total
            record = [micros, price, volume, side if side in (1, 2) else 0, amount]
            if item["auction_pending"]:
                record.append(1)
                item["auction_pending"] = False
            item["records"].append(record)
            item["revision"] += 1
            item["memo"].clear()
            if len(item["records"]) == 1 or (not had_opening and item["opening"] is not None):
                self.chart_changed.notify_all()

    def apply_history(self, code, date, data, failed=False):
        rows = [] if failed else historical_records(data, date)
        with self.lock:
            item = self.days.get(code)
            if not item or item["date"] != date:
                return
            item["queued"] = False
            if rows:
                boundary = rows[-1][0]
                auctions = {tuple(row[:3]) for row in item["records"] if len(row) == 6 and row[5] == 1}
                for row in rows:
                    if tuple(row[:3]) in auctions:
                        row.append(1)
                tail = [row for row in item["records"] if row[0] > boundary]
                item["records"] = rows + tail
                item["opening"] = item["opening"] or rows[0][1]
                item["opening_stamp"] = rows[0][0]
                item["last_total"] = max(item["last_total"], sum(row[2] for row in item["records"]))
                item["complete"] = True
                item["status"] = "ready"
                item["generation"] += 1
                item["revision"] += 1
                item["memo"].clear()
            else:
                item["complete"] = False
                item["status"] = "partial" if item["records"] else "unavailable" if failed else "waiting"
            self.chart_changed.notify_all()

    def wait_for_chart(self, previous, timeout):
        """Wake a pending chart on first data or backfill completion, never on ordinary ticks."""
        loading = previous.get("historyStatus", previous["status"]) == "loading"
        awaiting_open = previous["status"] == "opening_pending"
        if previous["bars"] and not (loading or awaiting_open):
            return False

        def changed():
            item = self.days.get(previous["symbol"])
            if not item or item["date"] != previous["date"]:
                return False
            return bool((not previous["bars"] and item["records"])
                        or (loading and not item["queued"])
                        or (awaiting_open and item["opening"] is not None))

        # Test under the same lock as the writers. History may already have
        # arrived while the empty SSE frame was being flushed.
        with self.chart_changed:
            return self.chart_changed.wait_for(changed, timeout)

    def disconnected(self, now=None):
        now = now or datetime.now(TAIPEI)
        if now.weekday() >= 5 or not 540 <= now.hour * 60 + now.minute < 810:
            return
        with self.lock:
            for item in self.days.values():
                if item["date"] == now.date().isoformat():
                    item["complete"], item["status"] = False, "partial"

    def snapshot(self, code, threshold=DEFAULT_THRESHOLD, mode="amount"):
        if mode not in ("amount", "xq"):
            raise ValueError("Unknown stock-flow classification")
        threshold = None if mode == "xq" else threshold
        memo_key = (mode, threshold)
        with self.lock:
            item = self.days.get(code)
            if not item:
                return None
            cache = item["memo"].get(memo_key)
            records = list(item["records"]) if cache is None else None
            revision = item["revision"]
            opening, opening_stamp = item["opening"], item["opening_stamp"]
            limits = xq_thresholds(opening)
            info_date, periodic = self.market_info.get(code, (None, False))
            periodic = periodic and info_date == item["date"]
            result = dict(version=2 if mode == "xq" else 1, symbol=code, date=item["date"], threshold=threshold,
                          complete=item["complete"], status=item["status"], epoch=self.epoch,
                          generation=item["generation"], revision=revision, replace=True,
                          quoteTime=item["records"][-1][0] // 1000 if item["records"] else None)
            if mode == "xq":
                result.update(mode="xq", openingPrice=opening, limits=limits, periodic=periodic,
                              dispositionKnown=info_date == item["date"])
                if not limits:
                    result["status"] = "opening_pending"
                if item["queued"] or not limits:
                    result["historyStatus"] = "loading" if item["queued"] else item["status"]
        if cache is None:
            minutes = {}
            turnover = {}
            for record in records:
                ts, price, volume, side, amount = record[:5]
                minute = ((ts // 60_000_000) + 480) % 1440
                bar = minutes.setdefault(minute, [minute, price, 0, 0, 0, 0, 0, 0] + ([0, 0, 0] if mode == "xq" else []))
                bar[1], bar[2] = price, bar[2] + volume
                if mode == "xq":
                    # All regular trades, including auctions, contribute to VWAP.
                    # Integer NT$ cents avoid rounding each minute's average.
                    turnover[minute] = turnover.get(minute, 0) + round(amount * 100)
                    # Keep auction prices/volume on the price plot but exclude
                    # them from investor flow. Known intraday resumptions are
                    # marked after simulated matching callbacks.
                    excluded = periodic or not limits or ts == opening_stamp or minute >= 805 or len(record) == 6 and record[5] == 1
                    group = 3 if limits and amount >= limits["large"] else 5 if limits and amount < limits["medium"] else 8
                    column = 10 if excluded else 7 if side == 0 else group + (side == 2)
                else:
                    column = 7 if side == 0 else (3 if amount >= threshold else 5) + (side == 2)
                bar[column] += volume
            cache = (sorted(minutes.values(), key=lambda bar: bar[0]), turnover)
            with self.lock:
                item = self.days.get(code)
                if item and item["date"] == result["date"] and item["revision"] == revision:
                    item["memo"][memo_key] = cache
                    # A single connection can adjust its threshold without retaining
                    # an unbounded set of reclassified copies in RAM.
                    if len(item["memo"]) > 4:
                        del item["memo"][next(iter(item["memo"]))]
        result["bars"] = cache[0]
        if mode == "xq":
            result["turnover"] = cache[1]
        return result

    def save(self):
        if not self.directory:
            return
        with self.lock:
            snapshots = [(code, dict(date=item["date"], records=list(item["records"]), complete=item["complete"], last_total=item["last_total"], opening=item["opening"], opening_stamp=item["opening_stamp"]))
                         for code, item in self.days.items() if item["records"]]
        self.directory.mkdir(parents=True, exist_ok=True)
        for code, saved in snapshots:
            temporary = self.directory / (code + ".tmp")
            with gzip.open(temporary, "wt", encoding="utf-8") as stream:
                json.dump(saved, stream, separators=(",", ":"))
            os.replace(temporary, self.directory / (code + ".json.gz"))


def delta(current, previous):
    """Minute replacements keep 20-second messages small and idempotent."""
    if not current:
        return None
    keys = ("version", "symbol", "date", "threshold", "epoch", "generation")
    if (not previous or any(current[key] != previous[key] for key in keys)
            or current.get("openingPrice") != previous.get("openingPrice")
            or (not previous["bars"] and (current["bars"] or current.get("historyStatus") != previous.get("historyStatus")))):
        return current
    old = {bar[0]: bar for bar in previous["bars"]}
    changed = [bar for bar in current["bars"] if old.get(bar[0]) != bar or
               current.get("turnover", {}).get(bar[0]) != previous.get("turnover", {}).get(bar[0])]
    if not changed and all(current.get(key) == previous.get(key) for key in ("revision", "complete", "status", "historyStatus", "periodic", "dispositionKnown")):
        return None
    result = {**current, "replace": False, "bars": changed}
    if "turnover" in current:
        result["turnover"] = {bar[0]: current["turnover"][bar[0]] for bar in changed}
    return result
