"""Trade-size classification, units, recovery, cache and bounded history calls."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import sys
sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
from stock_flow import StockFlowStore, historical_records, delta, TAIPEI, xq_thresholds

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

# Exact values transcribed from XQ's published table, including price boundaries.
for price, expected in [(5,(200000,400000,800000)),(15,(200000,400000,800000)),
                        (20,(250000,400000,800000)),(30,(250000,500000,1000000)),
                        (45,(250000,500000,1000000)),(50,(350000,700000,1200000)),
                        (100,(600000,1200000,2000000)),(200,(1000000,2000000,4000000)),
                        (500,(1500000,2500000,4000000)),(1000,(2000000,2500000,4000000))]:
    assert tuple(xq_thresholds(price).values()) == expected
assert xq_thresholds(None) is None and xq_thresholds(float('nan')) is None
xq=StockFlowStore();xq.ensure('00631L',DAY,stamp)
history=dict(ts=[ns(0),ns(60),ns(61),ns(62),ns(63),ns(64),ns(65),ns(270*60)],
             close=[25]*8,volume=[100,9,10,15,16,32,2,200],tick_type=[1,1,2,1,1,2,0,2])
xq.apply_history('00631L',DAY,history)
result=xq.snapshot('00631L',mode='xq')
assert result['version']==2 and result['threshold'] is None and result['openingPrice']==25
assert result['limits']==dict(medium=250000,large=400000,extra=800000)
assert result['bars']==[[540,25,100,0,0,0,0,0,0,0,100],
                        [541,25,84,16,32,9,0,2,15,10,0],
                        [810,25,200,0,0,0,0,0,0,0,200]]
assert all(sum(row[3:])==row[2] for row in result['bars']), 'middle/unknown/excluded lots must reconcile to total'
assert delta(result,xq.snapshot('00631L',1e6))['replace'], 'new rules never merge with an old money-threshold frame'
xq.set_market_info('00631L',DAY,True)
periodic=xq.snapshot('00631L',mode='xq')
assert periodic['periodic'] and all(row[10]==row[2] for row in periodic['bars'])
xq.set_market_info('00631L','2026-12-03',True)
assert not xq.snapshot('00631L',mode='xq')['periodic'], 'do not project today disposition status onto another date'

pending=StockFlowStore();pending.ensure('00631L',DAY,stamp)
tick(pending,60,25,16,1,1000)
assert pending.snapshot('00631L',mode='xq')['status']=='opening_pending'
assert pending.snapshot('00631L',mode='xq')['bars'][0][10]==16, 'unknown opening price cannot silently use a guessed tier'
pending.record(SimpleNamespace(code='00631L',close=110,open=25,volume=1,tick_type=1,total_volume=1001),stamp+timedelta(seconds=61))
assert pending.snapshot('00631L',mode='xq')['limits']['large']==400000, 'use open, not the latest price'
pending.mark_auction(SimpleNamespace(code='00631L'),stamp+timedelta(seconds=120))
tick(pending,180,25,16,1,1017)
assert pending.snapshot('00631L',mode='xq')['bars'][-1][10]==16
pending.apply_history('00631L',DAY,dict(ts=[ns(0),ns(60),ns(61),ns(180)],close=[25,25,110,25],volume=[984,16,1,16],tick_type=[1]*4))
assert pending.snapshot('00631L',mode='xq')['bars'][-1][10]==16, 'history reconciliation retains an observed auction marker'
with TemporaryDirectory() as directory:
    pending.directory=Path(directory);pending.save()
    restored=StockFlowStore(directory);restored.ensure('00631L',DAY,stamp+timedelta(days=1))
    assert restored.snapshot('00631L',mode='xq')['openingPrice']==25
    assert restored.snapshot('00631L',mode='xq')['bars'][-1][10]==16
print('PASS: all XQ tiers, exact amount boundaries, separate medium orders, auction/batch exclusion, opening-price stability and old raw-cache compatibility')

# Within-minute price changes must use every trade, never minute close * volume.
vwap=StockFlowStore();vwap.ensure('00631L',DAY,stamp)
vwap.apply_history('00631L',DAY,dict(ts=[ns(0),ns(1),ns(60),ns(270*60)],
                                  close=[10,20,30,40],volume=[1,9,10,5],tick_type=[1,2,0,2]))
prices=vwap.snapshot('00631L',mode='xq')
assert prices['turnover']=={540:19_000_000,541:30_000_000,810:20_000_000}
assert prices['turnover'][540]/100/1000/prices['bars'][0][2]==19
assert sum(prices['turnover'].values())/100/1000/sum(row[2] for row in prices['bars'])==27.6
assert prices['bars'][0][10]==1 and prices['bars'][-1][10]==5, 'opening and closing auctions still count toward VWAP'
assert vwap.snapshot('00631L',mode='xq')['turnover']==prices['turnover'], 'memoized snapshot retains amounts'
changed=delta({**prices,'revision':prices['revision']+1,'turnover':{**prices['turnover'],541:31_000_000}},prices)
assert [row[0] for row in changed['bars']]==[541] and changed['turnover']=={541:31_000_000}
assert 'turnover' not in vwap.snapshot('00631L'), 'legacy amount clients retain their existing payload'
with TemporaryDirectory() as directory:
    vwap.directory=Path(directory);vwap.save()
    restored=StockFlowStore(directory);assert not restored.ensure('00631L',DAY,stamp+timedelta(days=1))
    assert restored.snapshot('00631L',mode='xq')['turnover']==prices['turnover'], 'raw cache reconstructs VWAP with no history request'
print('PASS: exact per-trade VWAP amounts, auctions, memoized/delta amounts and no-query raw-cache reconstruction')
