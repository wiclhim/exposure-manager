const assert = require('node:assert/strict');
const quotes = require('../market-quotes');

assert.deepEqual(quotes.marketSymbols('006208'), ['006208', 'IX0001', 'TAIWANVIX']);
assert.deepEqual(quotes.marketSymbols('IX0001'), ['IX0001', 'TAIWANVIX']);
assert.equal(quotes.privateOrigin('https://home.tailnet.ts.net/'), 'https://home.tailnet.ts.net');
for (const value of ['http://home.tailnet.ts.net', 'https://home.tailnet.ts.net.example.com', 'https://home.tailnet.ts.net:8765', 'https://user@home.tailnet.ts.net', 'https://home.tailnet.ts.net/quotes']) {
  assert.equal(quotes.privateOrigin(value), null);
}
assert.deepEqual(quotes.symbols(['0050', '0050', '', ' ix0001 ', '2330']), ['0050', 'IX0001', '2330']);
const pair = [{ symbol:'0050', price:98.2, quoteTime:1794192297360 }, { symbol:'IX0001', price:42056.18, quoteTime:1794192300000 }];
const invalid = [{ symbol:'0050', price:0, quoteTime:1794192297360 }, { symbol:'IX0001', price:42056.18 }, { symbol:'006208', price:184, quoteTime:1794192300000 }];
assert.deepEqual(quotes.localBatch([...pair, ...invalid], quotes.marketSymbols('0050')), pair);
assert.deepEqual(quotes.localBatch(null, []), []);
const dayTime=Date.parse('2026-11-20T10:00:00+08:00');
const dailyQuote={price:110,previousClose:100,date:'2026-11-20',quoteTime:dayTime};
assert.deepEqual(quotes.dailyMove(dailyQuote,dayTime),{date:'2026-11-20',previousClose:100,change:10});
assert.equal(quotes.dailyMove({...dailyQuote,price:90},dayTime).change,-10);
assert.equal(quotes.dailyMove({...dailyQuote,price:100},dayTime).change,0);
assert.equal(quotes.dailyMove({...dailyQuote,previousClose:null},dayTime).change,null);
const cachedHolding={symbol:'0050',...dailyQuote,previousClose:undefined};
const reference={symbol:'0050',date:'2026-11-20',previousClose:100};
assert.equal(quotes.referenceBatch([],['0050'],[reference],[cachedHolding])[0].previousClose,100,'same-day contract data enriches an existing browser quote after restart');
assert.equal(quotes.referenceBatch([],['0050'],[{...reference,date:'2026-11-23'}],[cachedHolding]).length,0,'never pair a new contract reference with an older trade');
assert.equal(quotes.referenceBatch([],['0050'],[reference],[]).length,0,'a reference without a trade must not invent a current price');
assert.equal(quotes.referenceBatch([{...cachedHolding,price:120}],['0050'],[reference],[cachedHolding])[0].price,120,'new broker prices retain priority over browser cache');
assert.equal(quotes.dailyMove({...dailyQuote,quoteTime:dayTime+2000},dayTime).change,10,'allow small differences between a phone and broker clock');
assert.equal(quotes.dailyMove({...dailyQuote,quoteTime:dayTime+300000},dayTime).change,10);
assert.equal(quotes.latestQuote([{...dailyQuote,quoteTime:dayTime+8*3600000},dailyQuote],dayTime).quoteTime,dayTime,'implausible future timestamps cannot outrank valid prices');
assert.equal(quotes.referenceBatch([{...cachedHolding,quoteTime:Date.now()+8*3600000}],['0050'],[]).length,0,'invalid future frames must not send null quotes into the renderer');
assert.equal(quotes.referenceBatch([{...cachedHolding,previousClose:99}],['0050'],[reference])[0].previousClose,99,'do not overwrite the valid reference supplied with a trade');
assert.equal(quotes.referenceBatch([{...cachedHolding,price:120,quoteTime:dayTime+1000}],['0050'],[],[{...cachedHolding,previousClose:100}])[0].previousClose,100,'preserve a same-session reference when a later tick omits it');
assert.equal(quotes.referenceBatch([{...cachedHolding,price:120}],['0050'],[],[{...cachedHolding,previousClose:100,date:'2026-11-19',quoteTime:dayTime-86400000}])[0].previousClose,undefined,'never borrow a different session reference');
assert.equal(quotes.referenceBatch([{...cachedHolding,date:'1999-01-01'}],['0050'],[]).length,1,'an invalid quote date must not crash quote processing');
for(const patch of [{price:0},{price:NaN},{date:'2026-11-19'},{quoteTime:dayTime+300001},{quoteTime:null}]){
  assert.equal(quotes.dailyMove({...dailyQuote,...patch},dayTime),null,'invalid or future quotes cannot drive daily P/L');
}
assert.equal(quotes.timestamp(1793683800000000), 1793683800000);
const closeTime = Date.parse('2026-11-12T13:33:00+08:00');
const indexQuote = { date:'2026-11-12', price:43091.87, high:44525.24, low:42943.50, quoteTime:closeTime, source:'永豐 Shioaji' };
assert.deepEqual(quotes.shioajiIndexBar(indexQuote, closeTime), {
  date:'2026-11-12', close:43091.87, high:44525.24, low:42943.50, quoteTime:closeTime, closed:true
});
assert.equal(quotes.shioajiIndexBar({ ...indexQuote, quoteTime:closeTime - 1000 }, closeTime).closed, false);
assert.equal(quotes.shioajiIndexBar({ ...indexQuote, quoteTime:closeTime - 3 * 60000 }, closeTime).closed, false);
for (const invalidQuote of [
  { ...indexQuote, high:undefined }, { ...indexQuote, low:44000 },
  { ...indexQuote, date:'2026-11-11' }, { ...indexQuote, source:'既有報價' }
]) {
  assert.equal(quotes.shioajiIndexBar(invalidQuote, closeTime), null);
}
assert.equal(quotes.shioajiIndexBar(indexQuote, closeTime - 2000).closed,true,'index bars allow the same small clock skew as prices');
assert.equal(quotes.shioajiIndexBar(indexQuote, closeTime - 300001), null);
assert.equal(quotes.gainToHigh(80, 100), 25);
assert.equal(quotes.gainToHigh(101, 100), 0);
assert.equal(quotes.gainToHigh(100, 100), 0);
assert.equal(quotes.gainToHigh(0, 100), null);
assert.equal(quotes.gainToHigh(100, null), null);
const liveNow=Date.parse('2026-11-30T12:35:00+08:00');
const liveBody={state:'connected',stream:true,marketStale:false,quotes:[{symbol:'0050',quoteTime:liveNow},{symbol:'IX0001',quoteTime:liveNow}]};
assert.equal(quotes.connectionStatus(liveBody,true,liveNow).delayed,false);
assert.equal(quotes.connectionStatus({...liveBody,quotes:[liveBody.quotes[0],{symbol:'IX0001',quoteTime:liveNow-240000}]},true,liveNow).delayed,true,'transport availability cannot hide a single stale market quote');
assert.equal(quotes.connectionStatus({...liveBody,state:'reconnecting'},true,liveNow).delayed,true);
for(const state of ['connecting','login_error'])assert.equal(quotes.connectionStatus({...liveBody,state,marketSession:'closed'},true,liveNow).delayed,true);
assert.equal(quotes.tradingDaysSince([{date:'2026-11-20'}],'2026-11-25'),0,'restoring older history cannot bypass the last applied-date cooldown');
assert.equal(quotes.historyCovered('2026-11-30','2026-12-02','2026-12-01'),true,'a verified weekday closure is not a missing trading day');
assert.equal(quotes.historyCovered('2026-11-30','2026-12-02','2026-11-30'),false,'unverified gaps must stay blocked');
assert.match(quotes.connectionStatus({...liveBody,closingPending:true},true,Date.parse('2026-11-30T17:00:00+08:00')).text,/收盤報價待補/);
assert.match(quotes.connectionStatus({...liveBody,marketSession:'closed'},true,Date.parse('2026-11-30T17:00:00+08:00')).text,/盤後報價/);
console.log('PASS: paired Shioaji quotes, invalid quotes, and 52-week recovery gain');
assert.equal(quotes.securityName('00631L','00631l','  元大台灣50正2  '),'元大台灣50正2');
assert.equal(quotes.securityName('00631L',null,'','00631L'),'');
assert.equal(quotes.securityName('00631L','我的槓桿ETF','元大台灣50正2'),'我的槓桿ETF');
const named=quotes.referenceBatch([{symbol:'00631L',price:25,name:'元大台灣50正2',quoteTime:Date.parse('2026-12-04T10:00:00+08:00')}],['00631L'],[],[{symbol:'00631L',price:26,quoteTime:Date.parse('2026-12-04T10:01:00+08:00')}])[0];
assert.equal(named.price,26,'name enrichment cannot roll back a newer cached price');
assert.equal(named.name,'元大台灣50正2');
console.log('PASS: security names, symbol-placeholder rejection, custom labels and name enrichment without price rollback');
