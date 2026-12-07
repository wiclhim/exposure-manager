'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const chart=require('../market-level-chart');
assert.equal(chart.startDate('2026-12-04',12),'2025-12-05');assert.equal(chart.startDate('2026-12-04',3),'2026-09-04');
assert.equal(chart.startDate('2026-03-31',1),'2026-02-28','calendar months clamp to the actual last day');
const nodes=new Map(),events=new Map();
function node(){const attrs={};return {attrs,style:{},dataset:{},clientWidth:360,textContent:'',innerHTML:'',append(){},setAttribute:(name,value)=>attrs[name]=String(value),classList:{toggle(){}},addEventListener(){}};}
const element=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)};
const buttons=[1,3,6,12].map(months=>({...node(),dataset:{range:String(months)}}));
const context={MarketLevelChart:chart,MarketQuotes:require('../market-quotes'),IndexRisk:require('../risk-engine'),MarginData:require('../margin-data'),CnnSentiment:require('../cnn-sentiment'),StockFlowData:require('../stock-flow-data'),
  localStorage:{getItem:()=>null},CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail;}},
  document:{getElementById:element,createElement:node,querySelectorAll:selector=>selector==='#marketRanges button'?buttons:[]},
  window:{addEventListener(type,fn){if(!events.has(type))events.set(type,[]);events.get(type).push(fn);},dispatchEvent(e){for(const fn of events.get(e.type)||[])fn(e);}},
  fetch(){throw Error('Switching the market chart range must not fetch quotes');}
};
vm.createContext(context);
const app=fs.readFileSync(require.resolve('../app'),'utf8').replace('  init();','  globalThis.review={set(value){state=value;},range:setMarketRange,render:renderMarketCard,live:(symbol,quote)=>liveMarketQuotes.set(symbol,quote)};');
vm.runInContext(app,context);
const dates=Array.from({length:365},(_,i)=>new Date(Date.parse('2026-12-04')-(364-i)*86400000).toISOString().slice(0,10));
const state={settings:{benchmark:'0050'},holdings:[],quoteCache:{'0050':{price:90,date:'2026-12-04',quoteTime:Date.parse('2026-12-04T13:30:00+08:00'),source:'永豐 Shioaji'}},marketHistory:{symbol:'0050',highClose:100,highDate:dates[0],data:dates.map((date,i)=>({date,close:100-i/40})),to:dates.at(-1)}};
context.review.set(state);
vm.runInContext(fs.readFileSync(require.resolve('../index-price-chart'),'utf8'),context);
context.window.dispatchEvent({type:'exposure-index-data',detail:dates.map((date,i)=>({date,close:40000-i*10,k:30,d:35,rsi:45,histogram:-1}))});
const before=element('indexPriceSummary').innerHTML;
for(const months of [1,3,6,12]){
  context.review.range(months);
  assert.match(element('marketChart').innerHTML,new RegExp(`最近 ${months} 個月`));
  assert.match(element('indexPriceSvg').innerHTML,new RegExp(`最近 ${months} 個月`));
  assert.equal(element('marketChartDates').textContent,element('indexPriceDates').textContent,'one range updates both date windows');
  assert.equal(buttons.find(b=>Number(b.dataset.range)===months).attrs['aria-pressed'],'true');
  assert.equal(element('indexPriceSummary').innerHTML,before,'range changes preserve the current index value and drawdown');
}
context.review.range(2);assert.match(element('marketChart').innerHTML,/最近 12 個月/,'invalid ranges do not change either graph');
assert.equal(element('marketDistance').textContent,'-10.00%');assert.equal(element('marketPrice').textContent,'NT$90.00');
context.review.live('0050',{price:92,date:'2026-12-04',quoteTime:Date.parse('2026-12-04T13:31:00+08:00'),source:'永豐 Shioaji'});context.review.render();
assert.equal(element('marketPrice').textContent,'NT$92.00');assert.equal(element('marketDistance').textContent,'-8.00%');
context.window.dispatchEvent({type:'exposure-index-quote',detail:{price:39000,date:'2026-12-04',time:'12/04 13:31:00',source:'永豐 Shioaji'}});
assert.match(element('indexPriceSummary').innerHTML,/39,000.00/);assert.match(element('indexPriceSummary').innerHTML,/-2.50%/);assert.match(element('indexPriceSvg').innerHTML,/39,000.00 點/);
context.window.dispatchEvent({type:'exposure-vix-close',detail:{date:'2026-12-03',close:20}});
context.window.dispatchEvent({type:'exposure-vix-quote',detail:{date:'2026-12-04',price:22,time:'12/04 13:31:00'}});
assert.match(element('marketVixReading').innerHTML,/22.00/);assert.match(element('marketVixReading').innerHTML,/永豐/);
// Phone regression: the legacy benchmark stops on Nov 6, its live quote is
// Dec 7, and the index contains the November sessions missing from the ETF.
state.marketHistory.data=[{date:'2026-11-06',close:92.5}];state.marketHistory.to='2026-11-06';
state.indexHistory=[{date:'2026-11-09',close:41000},{date:'2026-12-04',close:39000}];
context.review.live('0050',{price:91.8,date:'2026-12-07',quoteTime:Date.parse('2026-12-07T09:28:12+08:00')});
context.window.dispatchEvent({type:'exposure-index-data',detail:state.indexHistory});
context.review.range(1);
assert.equal(element('marketChartDates').textContent,'2026-11-07 — 2026-12-07');
assert.equal(element('marketChartDates').textContent,element('indexPriceDates').textContent,'different history coverage still has one date domain');
assert.match(element('marketChart').innerHTML,/cx="292"[^>]*r="4"/,'a lone current quote stays at the right edge of the shared month');
assert.doesNotMatch(element('marketChart').innerHTML,/2026-11-09 ·/,'missing history is never fabricated from the index');
assert.match(element('indexPriceSvg').innerHTML,/data-from="2026-11-07" data-to="2026-12-07"/);
for(const months of [3,6,12]){
  context.review.range(months);
  assert.equal(element('marketChartDates').textContent,element('indexPriceDates').textContent);
}
const sparse=chart.render({rows:[{date:'2026-11-09',close:100},{date:'2026-11-11',close:99}],calendar:['2026-11-09','2026-11-10','2026-11-11'],from:'2026-11-07',to:'2026-12-07',high:100,months:1,label:'0050',unit:'元',width:360});
assert.equal((sparse.match(/<polyline/g)||[]).length,2,'missing trading sessions break the price line instead of bridging the gap');
const legacy=JSON.stringify(state.marketHistory);
state.benchmarkHistory={symbol:'0050',source:'臺灣證券交易所收盤日線',adjusted:false,coveredThrough:'2026-12-04',data:[{date:'2026-11-09',close:97.45},{date:'2026-12-04',close:93}]};
context.review.range(1);
assert.match(element('marketChart').innerHTML,/2026-11-09 · 97.45/,'verified exchange closes restore missing benchmark history');
assert.equal(JSON.stringify(state.marketHistory),legacy,'legacy adjusted history remains separate from exchange closes');
assert.match(element('marketSourceText').textContent,/未還原/);
context.window.dispatchEvent({type:'exposure-index-data',detail:[]});assert.equal(element('indexPriceSvg').textContent,'');
state.marketHistory=null;state.benchmarkHistory=null;context.review.render();assert.match(element('marketChart').innerHTML,/等待歷史/);
for(const width of [260,360,520]){
  const svg=chart.render({rows:[{date:'2026-12-04',close:80}],high:100,months:1,label:'0050',unit:'元',width});
  assert.match(svg,new RegExp(`viewBox="0 0 ${width} 218"`));assert.doesNotMatch(svg,/NaN|Infinity/);assert.match(svg,/-20%/);
}
assert.equal(chart.render({rows:[],high:100}), '');assert.equal(chart.render({rows:[{date:'2026-12-04',close:100}],high:0}), '');
const unsafe=chart.render({rows:[{date:'2026-12-04',close:100}],high:100,label:'<script>',months:1,unit:'元',width:320});assert.doesNotMatch(unsafe,/<script>/);
console.log('PASS: shared market ranges, independent quotes/highs, VIX values, responsive chart geometry, empty histories and no API requests');
