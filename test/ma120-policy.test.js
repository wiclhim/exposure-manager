'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const market=require('../benchmark-trend'),policy=require('../risk-policy'),study=require('../strategy-study-engine');
const candles=Array.from({length:800},(_,i)=>{const close=100+i*.1+Math.sin(i/13);return {date:new Date(Date.UTC(2022,0,i+1)).toISOString().slice(0,10),close,high:close+1,low:close-1};});
const split=candles.map((r,i)=>({...r,close:r.close/(i>=300?4:1)}));
const actions=[{date:split[300].date,reference:split[299].close/4}];
const linked=market.linkPrices(split,actions),signals=market.calculate(linked);
assert(signals[300].above,'a split must not create a false MA120 breakdown');
assert(!market.calculate(split)[300].above,'unadjusted split prices are an invalid substitute');
const prefix=market.calculate(market.linkPrices(split.slice(0,250),[]));
assert.deepEqual(prefix.map(x=>x.above),signals.slice(0,250).map(x=>x.above),'future adjustments cannot alter earlier crossing states');
assert.throws(()=>market.linkPrices(split,[]),/未確認/);
assert.throws(()=>market.calculate([{date:'2026-02-30',close:10}]),/無法確認/);
assert.throws(()=>market.calculate([{date:'2026-02-02',close:10},{date:'2026-02-02',close:20}]),/衝突/);
assert.equal(market.calculate(candles.slice(0,119)).at(-1).ma120,null);
const rows=study.signals(candles),last=rows.at(-1),base=1.3,current=1.6;
for(const mode of market.MODES.slice(1)){
 const signal={date:last.date,close:90,ma120:100,above:false};
 const r=policy.recommendation(rows,base,current,'recovery','signal',10,true,{signal,mode});
 const expected=mode==='combinedHalf'?Math.min(policy.recommendation(rows,base,current).ceiling,.65):0;
 assert.equal(r.ceiling,expected);assert.equal(r.next,expected);assert(r.canApply);
 assert(!policy.recommendation(rows,base,current,'recovery','signal',0,true,{signal,mode}).canApply,'same candle cannot be applied twice');
 assert(!policy.recommendation(rows,base,current,'recovery','signal',10,true,{signal:{...signal,date:'2022-01-01'},mode}).canApply,'mismatched closing dates are blocked');
 assert(!policy.recommendation(rows,base,current,'recovery','signal',10,true,{signal:null,mode}).canApply,'missing data never becomes a cash signal');
}
const signal={date:last.date,close:110,ma120:100,above:true};
assert.equal(policy.recommendation(rows,base,current,'recovery','signal',10,true,{signal,mode:'ma120Core'}).ceiling,1);
assert.deepEqual(policy.recommendation(rows,base,current),policy.recommendation(rows,base,current,'recovery','gradual',Infinity,true,{mode:'off'}));
assert.equal(policy.executionStep(0,1,'signal',1).next,1);assert(policy.executionStep(0,1,'signal',1).canApply);
const decorated=market.decorate(rows,candles),short=market.decorate(study.signals(candles.slice(0,700)),candles.slice(0,700));
assert.deepEqual(short,decorated.slice(0,700),'no future prices in benchmark integration');
const normal=study.simulate(decorated,'combinedCore',300,650,1.3,1,'signal');
const changed=structuredClone(decorated);changed[300].targets.combinedCore=0;
assert.equal(study.simulate(changed,'combinedCore',300,301,1.3,1,'signal').totalReturn,study.simulate(decorated,'combinedCore',300,301,1.3,1,'signal').totalReturn);
assert(normal.tradeLog.every(t=>t.signalDate<t.date));
// Check reachability against the real app bridge without initializing UI or reading user storage.
const node=()=>({style:{},dataset:{},classList:{contains:()=>false},setAttribute(){}});
const context={URLSearchParams,AbortSignal,setTimeout,clearTimeout,Event:class{},CustomEvent:class{},
 MarketQuotes:require('../market-quotes'),MarketLevelChart:require('../market-level-chart'),IndexRisk:require('../risk-engine'),MarginData:require('../margin-data'),CnnSentiment:require('../cnn-sentiment'),StockFlowData:require('../stock-flow-data'),
 window:{dispatchEvent(){}},document:{getElementById:node,querySelectorAll:()=>[]},localStorage:{getItem:()=>null,setItem(){}}};
vm.createContext(context);vm.runInContext(fs.readFileSync(require.resolve('../app'),'utf8').replace('  init();','  globalThis.review={set:v=>state=normalizeStateShape(v)};'),context);
context.review.set({holdings:[{id:'c',symbol:'0050',category:'core',beta:1,quantity:1},{id:'l',symbol:'00631L',category:'lever',beta:2,quantity:1}],settings:{coreTarget:30,targetBeta:1.3,allocationMode:'beta'}});
assert(!context.window.exposureRiskBridge.getReachability(0).canReach,'fixed core allocation can make cash-only target unreachable');
assert(context.window.exposureRiskBridge.getReachability(1).canReach);assert.equal(context.window.exposureRiskBridge.getTarget(),1.3,'preview never changes user target');
console.log('PASS: split-safe MA120, causal signals, date/data gates, execution parity, unchanged opt-out and reachable Beta guard');
