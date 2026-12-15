"""Validate quote enrichment without brokerage login or network requests."""
from datetime import datetime, timezone, timedelta
from decimal import Decimal
import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace

sys.modules["shioaji"] = SimpleNamespace()
sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
spec = importlib.util.spec_from_file_location("relay", Path(__file__).parents[1] / "scripts/shioaji-feed.py")
relay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(relay)

feed = relay.QuoteFeed()
feed.read(["0050"])
stamp = datetime(2026, 11, 27, 10)


def tick(price, change=None, **extra):
    fields = dict(code="0050", close=Decimal(price), datetime=stamp)
    if change is not None:
        fields["price_chg"] = Decimal(change)
    feed.on_quote(SimpleNamespace(**fields, **extra))
    return feed.read(["0050"])["quotes"][0]


assert tick("110", "10")["previousClose"] == 100
assert tick("90", "-10")["previousClose"] == 100
assert tick("100", "0")["previousClose"] == 100
assert tick("10.51", ".13")["previousClose"] == 10.38
for change in ("NaN", "Infinity", "200"):
    assert "previousClose" not in tick("110", change)
assert "previousClose" not in tick("110")
assert tick("110", reference=Decimal("100"))["previousClose"] == 100
tick("90", "-10", simtrade=True)
assert feed.read(["0050"])["quotes"][0]["price"] == 110
feed.on_quote(SimpleNamespace(code="0050", close=Decimal("90"), price_chg=Decimal("-10"), datetime=datetime(2026, 11, 26, 10)))
assert feed.read(["0050"])["quotes"][0]["price"] == 110

for reference in (0, -1, float("nan")):
    cache = relay.QuoteFeed([{"symbol":"0050", "date":"2026-11-27", "price":110}])
    cache.seed_previous_close(SimpleNamespace(code="0050", reference=reference, update_date="2026-11-27"))
    assert "previousClose" not in cache.quotes["0050"]
cache = relay.QuoteFeed([{"symbol":"0050", "date":"2026-11-27", "price":110}])
cache.seed_previous_close(SimpleNamespace(code="0050", reference=100, update_date="2026-11-26"))
assert "previousClose" not in cache.quotes["0050"], "a contract from another date cannot fill the reference"
cache.seed_previous_close(SimpleNamespace(code="0050", reference=100, update_date="2026-11-27"))
assert cache.quotes["0050"]["previousClose"] == 100
cache.seed_previous_close(SimpleNamespace(code="0050", reference=90, update_date="2026-11-27"))
assert cache.quotes["0050"]["previousClose"] == 100, "keep the reference already received with the quote"
saved_snapshot=cache.snapshot(["0050"])
cache.seed_previous_close(SimpleNamespace(code="0050", reference=95, update_date="2026/11/27"))
assert cache.references["0050"]["date"]=="2026-11-27"
assert saved_snapshot["references"][0]["previousClose"]==90, "snapshots must not share mutable references with the feed"
dedup=relay.QuoteFeed();dedup.read(["0050","0050",relay.INDEX,relay.INDEX]);assert dedup.requests.qsize()==2
print("PASS: signed and flat tick changes, invalid fields, simulated and stale ticks, and same-date cached contract references")

feed.seed_name(SimpleNamespace(code='0050',name='  元大台灣50  '))
assert tick('110')['name']=='元大台灣50', 'live callbacks preserve the loaded contract name'
for name in (None,'','0050'):
    feed.seed_name(SimpleNamespace(code='0050',name=name))
    assert feed.snapshot(['0050'])['quotes'][0]['name']=='元大台灣50'
named_snapshot=feed.snapshot(['0050'])
restored=relay.QuoteFeed(q for q in named_snapshot['quotes'])
assert restored.names['0050']=='元大台灣50', 'cached names survive restart and iterable input'
assert named_snapshot['quotes'][0]['name']=='元大台灣50'
print('PASS: existing contract names, live tick/cache persistence and invalid-name rejection without extra API calls')

live = relay.QuoteFeed()
live.read(["0050", relay.INDEX])
live.set_state("connected")
morning = datetime(2026, 11, 30, 12, 35, tzinfo=relay.TAIPEI)
fresh = int(morning.timestamp() * 1000)
live.quotes = {"0050":{"symbol":"0050","quoteTime":fresh}, relay.INDEX:{"symbol":relay.INDEX,"quoteTime":fresh-240000}}
assert live.market_stale(morning), "one frozen benchmark must not be hidden by the other"
live.quotes[relay.INDEX]["quoteTime"] = fresh
assert not live.market_stale(morning)
live.on_broker_event(0,12,"","")
assert live.state == "reconnecting" and live.disconnected_since is not None
live.on_broker_event(0,13,"","")
assert live.state == "connected" and live.disconnected_since is None
queued=[]
while not live.requests.empty(): queued.append(live.requests.get_nowait())
assert queued.count("0050") == 2 and queued.count(relay.INDEX) == 2, "restore requested subscriptions after broker reconnection"

closing = relay.QuoteFeed()
closing.read(["0050",relay.INDEX])
closing.set_state("connected")
calls=[]
close_time=datetime(2026,11,30,13,33,tzinfo=relay.TAIPEI)
def snapshots(contracts,timeout):
    calls.append([contract.code for contract in contracts])
    return [SimpleNamespace(code=contract.code,ts=int(close_time.replace(tzinfo=timezone.utc).timestamp()*1_000_000_000),close=110,change_price=10,high=112,low=100) for contract in contracts]
api=SimpleNamespace(contracts=SimpleNamespace(get=lambda code:SimpleNamespace(code=code)),snapshots=snapshots)
closing.sync_close_if_needed(api,morning)
assert not calls, "never replace the normal streaming session with snapshot polling"
evening=datetime(2026,11,30,17,tzinfo=relay.TAIPEI)
closing.sync_close_if_needed(api,evening)
assert len(calls)==1 and set(calls[0])=={"0050",relay.INDEX}
assert closing.quotes["0050"]["previousClose"]==100
assert closing.quotes["0050"]["quoteTime"]==int(close_time.timestamp()*1000), "snapshot wall-clock timestamps must not gain a second UTC+8 offset"
assert closing.quotes[relay.INDEX]["high"]==112
assert not closing.needs_close("0050",evening)
closing.sync_close_if_needed(api,evening)
assert len(calls)==1, "do not spend another snapshot request once the close is available"
missing=relay.QuoteFeed();missing.read(["0050"]);missing.set_state("connected")
failed=[]
def unavailable(contracts,timeout):
    failed.append(True)
    raise RuntimeError("test")
missing_api=SimpleNamespace(contracts=api.contracts,snapshots=unavailable)
missing.sync_close_if_needed(missing_api,evening);missing.sync_close_if_needed(missing_api,evening)
assert len(failed)==1, "failed closing fetches must wait before retrying"
for minutes in (5,10,15,20): missing.sync_close_if_needed(missing_api,evening+timedelta(minutes=minutes))
assert len(failed)==3, "closing retries remain bounded to three per symbol per day"
retry=relay.QuoteFeed();retry.read(["0050"]);retry.set_state("connected")
retry.sync_close_if_needed(missing_api,evening)
retry.sync_close_if_needed(api,evening+timedelta(minutes=5));assert not retry.needs_close("0050",evening)
index_only=relay.QuoteFeed();index_only.read([relay.INDEX]);index_only.set_state("connected")
index_only.quotes[relay.INDEX]={"symbol":relay.INDEX,"price":110,"date":"2026-11-30","quoteTime":int(close_time.replace(minute=30,second=5).timestamp()*1000)}
assert index_only.needs_close(relay.INDEX,evening), "a 13:30 index quote is not the final 13:33 close"
print("PASS: per-symbol freshness, broker state/re-subscription and bounded missing-close recovery")

# First-open race: a quote can be current before the history worker has run.
symbol, day = "00631L", morning.date().isoformat()
clock = morning.replace(hour=9, minute=2)
ns = int(clock.replace(tzinfo=timezone.utc).timestamp()) * 1_000_000_000
history = dict(ts=[ns, ns+60_000_000_000], close=[21.59,21.52], volume=[5,10], tick_type=[1,2])
store = relay.StockFlowStore()
assert store.ensure(symbol, day, morning)
empty = store.snapshot(symbol, mode="xq")
assert not empty["bars"] and empty["historyStatus"] == "loading"
updates = relay.chart_updates(store, empty, 1)
store.record(SimpleNamespace(code=symbol, close=21.48, open=21.59, volume=1,
                             total_volume=16, tick_type=1), clock+timedelta(minutes=17))
first = next(updates)
assert first["bars"][0][0] == 559 and first["historyStatus"] == "loading"
assert relay.flow_delta(first, empty)["replace"]
store.apply_history(symbol, day, history)
ready = next(updates)
assert ready["complete"] and [row[0] for row in ready["bars"]] == [542,543,559]
assert relay.flow_delta(ready, first)["replace"]
assert not store.wait_for_chart(ready, 0)
assert not list(relay.chart_updates(store, ready, .01))
assert sum(store.budget.values()) == 1
updates.close()

store = relay.StockFlowStore()
store.ensure(symbol, day, morning)
empty = store.snapshot(symbol, mode="xq")
# Complete between reading the snapshot and starting the wait.
store.apply_history(symbol, day, history)
assert store.wait_for_chart(empty, 0)
assert next(relay.chart_updates(store, empty, 1))["complete"]
other = "00685L"
store.ensure(other, day, morning)
pending = store.snapshot(other, mode="xq")
assert not store.wait_for_chart(pending, 0)
store.apply_history(other, day, None, failed=True)
failed = next(relay.chart_updates(store, pending, 1))
assert relay.flow_delta(failed, pending)["historyStatus"] == "unavailable"
assert not store.wait_for_chart(failed, 0)
assert sum(store.budget.values()) == 2
print("PASS: first trade, completed/failed backfill and missed-notification recovery without polling or extra history")
