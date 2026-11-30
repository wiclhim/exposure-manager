const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8').replace('  init();', `
  globalThis.testApi = {
    set: value => state = value,
    get: () => state,
    pnl: holdingPnl,
    summary: portfolioPnl,
    daily: portfolioDailyPnl,
    price: priceOf,
    renderDaily: renderDailyPnl,
    apply: applyRebalancePlan,
    undo: undoRebalancePlan
  };
`);
const elements=new Map();
const element=id=>{
  if(!elements.has(id))elements.set(id,{textContent:'',innerHTML:'',hidden:false,classList:{toggle(){}}});
  return elements.get(id);
};
const context = {
  localStorage: { getItem: () => null, setItem() {} },
  window: {},
  MarketQuotes: require('../market-quotes'),
  document: {getElementById:element}
};
vm.createContext(context);
vm.runInContext(source, context);
const api = context.testApi;
const holding = { id: 'test', symbol: '0050', quantity: 10, cost: 100, manualPrice: 120 };
api.set({ holdings: [holding], quoteCache: {}, cash: 1000 });
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-8, message);

near(api.pnl(holding).amount, 200);
near(api.pnl(holding).percent, 20);
near(api.pnl({ ...holding, manualPrice: 80 }).amount, -200);
near(api.pnl({ ...holding, manualPrice: 80 }).percent, -20);
assert.equal(api.pnl({ ...holding, manualPrice: 100 }).amount, 0);
for (const cost of [undefined, null, '', 0, '0', -1, NaN, Infinity]) {
  assert.equal(api.pnl({ ...holding, cost }), null, 'legacy missing costs cannot appear as gains');
}
assert.equal(api.pnl({ ...holding, manualPrice: 0 }), null, 'missing prices cannot appear as total losses');
assert.equal(api.pnl({ ...holding, quantity: 0 }), null);
api.get().quoteCache['0050'] = { price: 130 };
near(api.pnl(holding).amount, 300, 'quotes drive the calculation');
delete api.get().quoteCache['0050'];

function apply(delta) {
  const current = api.get().holdings[0];
  api.apply({
    rows: [{ h: current, before: current.quantity, delta, price: 120 }],
    cash: api.get().cash - delta * 120,
    p: { beta: 1 },
    beta: 1
  });
  return api.get().holdings[0];
}
let current = apply(5);
near(current.cost, 1600 / 15);
near(api.pnl(current).amount, 200, 'buying at the current price preserves existing unrealized profit');
const buyCost = current.cost;
current = apply(-5);
near(current.cost, buyCost, 'partial sales retain the average cost');
api.undo();
assert.equal(api.get().holdings[0].quantity, 15);
near(api.get().holdings[0].cost, buyCost);
current = apply(-15);
assert.equal(current.cost, null);
assert.equal(api.pnl(current), null);
current = apply(5);
assert.equal(current.cost, 120, 'a new position starts at its simulated purchase price');
assert.equal(api.pnl(current).amount, 0);
api.set({ holdings: [{ ...holding, cost: null }], quoteCache: {}, cash: 1000 });
assert.equal(apply(5).cost, null, 'unknown existing cost remains unknown after additional buys');

api.set({
  holdings: [
    { symbol: 'A', quantity: 10, cost: 100, manualPrice: 120 },
    { symbol: 'B', quantity: 5, cost: 100, manualPrice: 80 },
    { symbol: 'C', quantity: 5, cost: 0, manualPrice: 80 },
    { symbol: 'D', quantity: 5, cost: 100, manualPrice: 0 },
    { symbol: 'E', quantity: 0, cost: 100, manualPrice: 80 },
    { symbol: '', quantity: 5, cost: 100, manualPrice: 80 }
  ],
  quoteCache: {},
  cash: 999999
});
let totals = api.summary();
assert.equal(totals.amount, 100);
assert.equal(totals.cost, 1500, 'total cost uses the same eligible holdings as profit');
near(totals.percent, 100 / 1500 * 100, 'total return uses eligible cost weights');
assert.equal(totals.count, 2);
assert.equal(totals.total, 4, 'missing costs and missing quotes remain visible in coverage');
api.get().quoteCache.A = { price: 130 };
assert.equal(api.summary().amount, 200);
api.set({ holdings: [{ symbol: 'A', quantity: 10, cost: null, manualPrice: 120 }], quoteCache: {} });
assert.equal(api.summary().amount, null, 'no cost coverage cannot appear as zero profit');
assert.equal(api.summary().cost, null, 'missing costs cannot appear as a zero cost basis');
assert.equal(api.summary().percent, null);
api.set({ holdings: [], quoteCache: {} });
assert.equal(api.summary().total, 0);

const dayQuote=(price,previousClose,date='2026-11-20')=>({price,previousClose,date,quoteTime:Date.parse(date+'T10:00:00+08:00'),source:'永豐 Shioaji'});
api.set({
  holdings:[
    {symbol:'A',quantity:10,cost:null},
    {symbol:'B',quantity:5},
    {symbol:'C',quantity:5},
    {symbol:'D',quantity:5,manualPrice:999},
    {symbol:'E',quantity:0}
  ],
  quoteCache:{A:dayQuote(120,100),B:dayQuote(80,100),C:dayQuote(80,undefined)},
  cash:999999,cashUsd:1000,usdTwd:32
});
let daily=api.daily();
assert.equal(daily.amount,100);
near(daily.percent,100/1500*100,'daily return uses prior holding value, independent of purchase cost and cash');
assert.equal(daily.count,2);
assert.equal(daily.total,4);
assert.equal(daily.date,'2026-11-20');
assert.equal(api.pnl(api.get().holdings[0]),null,'a missing purchase cost does not block daily P/L');
api.get().quoteCache.A=dayQuote(130,100);
assert.equal(api.daily().amount,200,'live quote changes drive daily P/L');
api.get().quoteCache.C=dayQuote(80,undefined,'2026-11-23');
assert.equal(api.daily().amount,null,'do not add a previous day return to a newer quote day');
api.get().quoteCache.IX0001=dayQuote(22000,undefined,'2026-11-24');
assert.equal(api.daily().date,'2026-11-24','the shared market quote establishes the current session');
assert.equal(api.daily().count,0);
api.get().quoteCache.A=dayQuote(110,100,'2026-11-24');
assert.equal(api.daily().amount,100);
assert.equal(api.daily().count,1,'older holding quotes are excluded instead of mixed into today');
api.get().quoteCache.A=dayQuote(100,100,'2026-11-24');
assert.equal(api.daily().amount,0);
assert.equal(api.daily().percent,0,'a genuine flat day remains zero');
for(const previousClose of [undefined,null,0,-1,NaN,Infinity,'100']){
  api.get().quoteCache.A=dayQuote(120,previousClose,'2026-11-24');
  assert.equal(api.daily().amount,null,'invalid references must not become a daily gain or loss');
}
api.set({holdings:[],quoteCache:{}});
assert.equal(api.daily().amount,null);
assert.equal(api.daily().total,0);

// A phone clock a few seconds behind the broker must not drop the latest trade.
const phoneNow=Date.parse('2026-11-30T09:35:00+08:00');
const phoneQuote=(price,previousClose,seconds)=>({...dayQuote(price,previousClose,'2026-11-30'),quoteTime:phoneNow+seconds*1000});
api.set({
  holdings:[{symbol:'A',quantity:28},{symbol:'B',quantity:72},{symbol:'C',quantity:12}],
  quoteCache:{A:phoneQuote(26.9,25.4,2),B:phoneQuote(8.69,8.18,-1),C:phoneQuote(14.09,13.67,-2)}
});
daily=api.daily(phoneNow);
assert.equal(daily.count,3,'minor phone clock skew must not produce an intermittent 2/3 subtotal');
near(daily.amount,83.76,'all three price differences contribute once, without multiplying leverage');
api.renderDaily(daily);
assert.equal(element('totalDayPnlLabel').textContent,'當日損益');
assert.equal(element('totalDayPnlAmount').textContent,'+NT$84');
assert.match(element('totalDayPnlCoverage').textContent,/已計入 3 檔/);
assert.equal((element('dailyPnlRows').innerHTML.match(/<tr>/g)||[]).length,3,'the audit table shows all holdings');
assert.match(element('dailyPnlRows').innerHTML,/25.4/,'the prior reference price is visible for checking');
assert.equal(element('dailyPnlDetails').hidden,false);
api.get().holdings[0].quote=phoneQuote(25.5,25.4,-60);
near(api.daily(phoneNow).amount,83.76,'new cache quotes take precedence over a stale embedded holding quote');
assert.equal(api.price(api.get().holdings[0]),26.9,'asset value and daily P/L use the same latest quote');
api.get().quoteCache.A=phoneQuote(27,undefined,3);
near(api.daily(phoneNow).amount,86.56,'a valid same-session reference survives a later tick missing that field');
api.get().holdings[0].quote=dayQuote(25.5,25.4,'2026-11-27');
assert.equal(api.daily(phoneNow).count,2,'references from another trading date must not be carried forward');
assert.equal(api.daily(phoneNow).rows.find(row=>row.symbol==='A').reason,'缺少昨收參考價');
api.renderDaily(api.daily(phoneNow));
assert.equal(element('totalDayPnlLabel').textContent,'當日損益（部分）');
assert.match(element('totalDayPnlCoverage').textContent,/2 \/ 3/);
assert.match(element('dailyPnlRows').innerHTML,/缺少昨收參考價/);
api.get().holdings[0].symbol='<img src=x>';
api.renderDaily(api.daily(phoneNow));
assert.match(element('dailyPnlRows').innerHTML,/&lt;img src=x&gt;/,'holding labels are escaped in the audit table');
api.set({holdings:[],quoteCache:{}});
api.renderDaily();
assert.equal(element('dailyPnlDetails').hidden,true);

console.log('PASS: optional costs, gain/loss, quote updates, average purchase cost, rebalance undo, daily holding return and mixed-session guards');
