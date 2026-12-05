"""Trade-size classification, units, recovery, cache and bounded history calls."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import sys
sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
from stock_flow import StockFlowStore, historical_records, delta, TAIPEI

DAY = "2026-12-04"
stamp = datetime(2026, 12, 4, 9, 0, tzinfo=TAIPEI)


def tick(store, second, price, volume, side, total, **extra):
    event = SimpleNamespace(code="00631L", close=price, volume=volume, tick_type=side, total_volume=total, **extra)
    store.record(event, stamp + timedelta(seconds=second))


def ns(second):
    # Encode Taipei wall clock as Shioaji's historical API does.
    return int((stamp + timedelta(seconds=second)).replace(tzinfo=timezone.utc).timestamp() * 1e9)


with TemporaryDirectory() as directory:
    store = StockFlowStore(directory)
    assert store.ensure("00631L", DAY, stamp)
    assert not store.ensure("00631L", DAY, stamp), "one queued backfill only"
    tick(store, 0, 100, 10, 1, 10)  # exact NT$1m is a large buy, 10 lots
    tick(store, 0, 100, 1, 2, 11)   # same timestamp, distinct cumulative count
    tick(store, 0, 100, 1, 2, 11)   # replay must be ignored
    tick(store, 1, 100, 2, 0, 13)   # undetermined direction
    tick(store, 2, 100, 20, 1, 33, intraday_odd=True)
    tick(store, 2, 100, 20, 1, 33, simtrade=True)
    snapshot = store.snapshot("00631L", 1_000_000)
    assert snapshot["bars"] == [[540, 100, 13, 10, 0, 0, 1, 2]]
    assert not snapshot["complete"]
    assert store.snapshot("00631L", 2_000_000)["bars"] == [[540, 100, 13, 0, 0, 10, 1, 2]]
    data = dict(ts=[ns(0), ns(0), ns(1)], close=[100, 100, 100], volume=[10, 1, 2], tick_type=[1, 2, 0])
    assert len(historical_records(data, DAY)) == 3, "equal history timestamps are legitimate trades"
    assert historical_records(data, "2026-12-03") == []
    store.apply_history("00631L", DAY, data)
    complete = store.snapshot("00631L", 1_000_000)
    assert complete["complete"] and complete["bars"] == snapshot["bars"], "history replaces overlapping live prefix"
    tick(store, 60, 101, 10, 2, 23)
    updated = store.snapshot("00631L", 1_000_000)
    changes = delta(updated, complete)
    assert not changes["replace"] and changes["bars"] == [[541, 101, 10, 0, 10, 0, 0, 0]]
    assert delta(updated, updated) is None
    assert delta(updated, snapshot)["replace"], "history reconciliation replaces the old generation"
    store.save()
    restored = StockFlowStore(directory)
    assert not restored.ensure("00631L", DAY, stamp + timedelta(days=1)), "complete closed-session cache needs no API call"
    assert restored.snapshot("00631L", 1_000_000)["bars"] == updated["bars"]
    store.disconnected(stamp + timedelta(hours=1))
    assert not store.snapshot("00631L", 1_000_000)["complete"]
    assert store.ensure("00631L", DAY, stamp + timedelta(hours=1))
    store.apply_history("00631L", DAY, None, failed=True)
    assert not store.ensure("00631L", DAY, stamp + timedelta(hours=2)), "two requests per stock per day"
    again = StockFlowStore(directory)
    again.days["00631L"] = again.day(DAY)
    assert not again.ensure("00631L", DAY, stamp + timedelta(hours=3)), "persisted budget survives restart"

store = StockFlowStore()
for i in range(8):
    assert store.ensure(str(1100+i), DAY, stamp)
assert not store.ensure("2200", DAY, stamp), "all stocks share a conservative eight-call history budget"
assert not store.ensure("IX0001", DAY, stamp)
store = StockFlowStore();store.ensure("00631L", DAY, stamp)
tick(store, 0, 100, 1, 1, 1)
tick(store, 1, 100, 1, 2, 5)
assert not store.snapshot("00631L", 1e6)["complete"], "a cumulative-volume gap cannot look complete"
store.record(SimpleNamespace(code="00631L", close=100, volume=2, tick_type=1, total_volume=2), datetime(2026,12,7,9,tzinfo=TAIPEI))
assert store.snapshot("00631L",1e6)["date"] == "2026-12-07", "new session starts clean"
print("PASS: NT$ threshold, lots/shares, buy/sell/unknown, duplicates, history clock/overlap, delta, cache, gaps and persistent budgets")
