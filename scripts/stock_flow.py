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
from threading import Lock
import uuid

TAIPEI = timezone(timedelta(hours=8))
STOCK = re.compile(r"\d{4,6}[A-Z]?")
DEFAULT_THRESHOLD = 1_000_000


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
        self.days = {}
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
                    generation=0, last_total=0, queued=False, retry_at=0, memo={})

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
                            if not isinstance(row, list) or len(row) != 5 or not all(isinstance(n, (int, float)) and isfinite(n) for n in row):
                                continue
                            stamp = datetime.fromtimestamp(row[0] / 1_000_000, TAIPEI)
                            if stamp.date().isoformat() == date and 540 <= stamp.hour * 60 + stamp.minute <= 810 and row[1] > 0 and row[2] > 0 and row[3] in (0, 1, 2) and row[4] > 0:
                                clean.append(row)
                        item["records"] = sorted(clean, key=lambda row: row[0])
                        item["last_total"] = max(0, int(saved.get("last_total", 0)))
                        # A closed, fully fetched session survives restarts. Today's
                        # cache can have an offline gap, and must be reconciled once.
                        item["complete"] = bool(saved.get("complete")) and date < datetime.now(TAIPEI).date().isoformat()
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
            # SDK reconnection may replay trades already covered by history/cache.
            if item["records"] and micros < item["records"][-1][0]:
                return
            if item["last_total"] and total - item["last_total"] != volume:
                item["complete"] = False
                item["status"] = "partial"
            item["last_total"] = total
            item["records"].append([micros, price, volume, side if side in (1, 2) else 0, amount])
            item["revision"] += 1
            item["memo"].clear()

    def apply_history(self, code, date, data, failed=False):
        rows = [] if failed else historical_records(data, date)
        with self.lock:
            item = self.days.get(code)
            if not item or item["date"] != date:
                return
            item["queued"] = False
            if rows:
                boundary = rows[-1][0]
                tail = [row for row in item["records"] if row[0] > boundary]
                item["records"] = rows + tail
                item["last_total"] = max(item["last_total"], sum(row[2] for row in item["records"]))
                item["complete"] = True
                item["status"] = "ready"
                item["generation"] += 1
                item["revision"] += 1
                item["memo"].clear()
            else:
                item["complete"] = False
                item["status"] = "partial" if item["records"] else "unavailable" if failed else "waiting"

    def disconnected(self, now=None):
        now = now or datetime.now(TAIPEI)
        if now.weekday() >= 5 or not 540 <= now.hour * 60 + now.minute < 810:
            return
        with self.lock:
            for item in self.days.values():
                if item["date"] == now.date().isoformat():
                    item["complete"], item["status"] = False, "partial"

    def snapshot(self, code, threshold):
        with self.lock:
            item = self.days.get(code)
            if not item:
                return None
            cache = item["memo"].get(threshold)
            records = list(item["records"]) if cache is None else None
            revision = item["revision"]
            result = dict(version=1, symbol=code, date=item["date"], threshold=threshold,
                          complete=item["complete"], status=item["status"], epoch=self.epoch,
                          generation=item["generation"], revision=revision, replace=True,
                          quoteTime=item["records"][-1][0] // 1000 if item["records"] else None)
        if cache is None:
            minutes = {}
            for ts, price, volume, side, amount in records:
                minute = ((ts // 60_000_000) + 480) % 1440
                bar = minutes.setdefault(minute, [minute, price, 0, 0, 0, 0, 0, 0])
                bar[1], bar[2] = price, bar[2] + volume
                column = 7 if side == 0 else (3 if amount >= threshold else 5) + (side == 2)
                bar[column] += volume
            cache = sorted(minutes.values(), key=lambda bar: bar[0])
            with self.lock:
                item = self.days.get(code)
                if item and item["date"] == result["date"] and item["revision"] == revision:
                    item["memo"][threshold] = cache
                    # A single connection can adjust its threshold without retaining
                    # an unbounded set of reclassified copies in RAM.
                    if len(item["memo"]) > 4:
                        del item["memo"][next(iter(item["memo"]))]
        result["bars"] = cache
        return result

    def save(self):
        if not self.directory:
            return
        with self.lock:
            snapshots = [(code, dict(date=item["date"], records=list(item["records"]), complete=item["complete"], last_total=item["last_total"]))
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
    keys = ("symbol", "date", "threshold", "epoch", "generation")
    if not previous or any(current[key] != previous[key] for key in keys):
        return current
    old = {bar[0]: bar for bar in previous["bars"]}
    changed = [bar for bar in current["bars"] if old.get(bar[0]) != bar]
    if not changed and all(current[key] == previous[key] for key in ("revision", "complete", "status")):
        return None
    return {**current, "replace": False, "bars": changed}
