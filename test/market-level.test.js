'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const chart=require('../market-level-chart');
assert.equal(chart.startDate('2026-12-04',12),'2025-12-05');assert.equal(chart.startDate('2026-12-04',3),'2026-09-04');
assert.equal(chart.startDate('2026-03-31',1),'2026-02-28','calendar months clamp to the actual last day');
const nodes=new Map(),events=new Map();
function node(){const attrs={},events={},children=new Map();return {attrs,events,style:{},dataset:{},clientWidth:360,textContent:'',innerHTML:'',append(){},setAttribute:(name,value)=>attrs[name]=String(value),classList:{toggle(){}},addEventListener:(name,fn)=>events[name]=fn,querySelector(selector){if(!children.has(selector))children.set(selector,node());return children.get(selector)}};}
const element=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)};
const buttons=[60,120,252].map(days=>({...node(),dataset:{range:String(days)}}));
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
for(const days of [60,120,252]){
  context.review.range(days);
  const label=days===252?'近一年':`近${days}天`;
  assert.match(element('marketChart').innerHTML,new RegExp(label));
  assert.match(element('indexPriceSvg').innerHTML,new RegExp(label));
  assert.equal(element('marketChartDates').textContent,element('indexPriceDates').textContent,'one range updates both date windows');
  assert.equal(buttons.find(b=>Number(b.dataset.range)===days).attrs['aria-pressed'],'true');
  assert.equal(element('marketCursor').max,days-1,'the common slider uses data days');
  assert.equal(element('indexPriceSummary').innerHTML,before,'range changes preserve the current index value and drawdown');
}
context.review.range(3);assert.match(element('marketChart').innerHTML,/近一年/,'obsolete month ranges do not change either graph');
const cursor=element('marketCursor'),reading=element('marketInspect');
const slide=value=>cursor.events.input({target:{value:String(value)}});
slide(0);
assert.match(reading.textContent,new RegExp(`^${dates[113]}`));
assert.match(reading.textContent,/0050 97.18 元.*加權指數|加權指數.*0050 97.18 元/);
assert.match(reading.textContent,/38,870.00 點/);
assert.equal(cursor.attrs['aria-valuetext'],reading.textContent);
assert.equal(element('marketChart').querySelector('[data-market-guide]').attrs.x1,element('indexPriceSvg').querySelector('[data-market-guide]').attrs.x1,'one slider moves both date guides');
const selected=reading.textContent;context.review.render();assert.equal(reading.textContent,selected,'refresh preserves the inspected date');
assert.equal(element('indexPriceSummary').innerHTML,before,'inspection leaves the latest summary unchanged');
context.review.range(60);assert.equal(cursor.value,59,'a selection outside the new range returns to the latest date');
slide(20);const selectedDate=reading.textContent.slice(0,10);context.review.range(120);assert.equal(reading.textContent.slice(0,10),selectedDate,'a selection within the new range is retained');
element('indexPriceSvg').events.pointermove({target:{closest:()=>({dataset:{marketDate:dates.at(-1)}})}});
assert.equal(cursor.value,119,'hovering either chart updates the common slider');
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
context.review.range(60);
assert.equal(element('marketChartDates').textContent,'2026-11-06 — 2026-12-07');
assert.equal(element('marketChartDates').textContent,element('indexPriceDates').textContent,'different history coverage still has one date domain');
assert.match(element('marketChart').innerHTML,/cx="355"[^>]*r="4"/,'the current quote fits against the right edge');
assert.ok(Number(element('indexPriceSvg').querySelector('[data-market-selected]').attrs.cx)<355,'an earlier index close is not stretched to the last quote date');
assert.doesNotMatch(element('marketChart').innerHTML,/2026-11-09 · [\d,]+\.\d{2}/,'missing history is never fabricated from the index');
assert.match(element('indexPriceSvg').innerHTML,/data-from="2026-11-06" data-to="2026-12-07"/);
slide(1);assert.match(reading.textContent,/2026-11-09.*0050 未提供當日資料/,'missing benchmark history is not interpolated');
assert.equal(element('marketChart').querySelector('[data-market-selected]').attrs.visibility,'hidden');
assert.equal(element('indexPriceSvg').querySelector('[data-market-selected]').attrs.visibility,'visible');
for(const days of [120,252]){
  context.review.range(days);
  assert.equal(element('marketChartDates').textContent,element('indexPriceDates').textContent);
}
const sparse=chart.render({rows:[{date:'2026-11-09',close:100},{date:'2026-11-11',close:99}],calendar:['2026-11-09','2026-11-10','2026-11-11'],from:'2026-11-07',to:'2026-12-07',high:100,days:60,label:'0050',unit:'元',width:360});
assert.equal((sparse.match(/<polyline/g)||[]).length,2,'missing trading sessions break the price line instead of bridging the gap');
const legacy=JSON.stringify(state.marketHistory);
state.benchmarkHistory={symbol:'0050',source:'臺灣證券交易所收盤日線',adjusted:false,coveredThrough:'2026-12-04',data:[{date:'2026-11-09',close:97.45},{date:'2026-12-04',close:93}]};
context.review.range(60);
assert.match(element('marketChart').innerHTML,/2026-11-09 · 97.45/,'verified exchange closes restore missing benchmark history');
assert.equal(JSON.stringify(state.marketHistory),legacy,'legacy adjusted history remains separate from exchange closes');
assert.match(element('marketSourceText').textContent,/未還原/);
context.window.dispatchEvent({type:'exposure-index-data',detail:[]});assert.doesNotMatch(element('indexPriceSvg').innerHTML,/<svg/);
state.marketHistory=null;state.benchmarkHistory=null;context.review.render();assert.match(element('marketChart').innerHTML,/等待歷史/);
assert.equal(cursor.disabled,true);assert.equal(cursor.value,0);assert.equal(cursor.max,0);
for(const width of [260,360,520]){
  const svg=chart.render({rows:[{date:'2026-12-04',close:80}],high:100,days:60,label:'0050',unit:'元',width});
  assert.match(svg,new RegExp(`viewBox="0 0 ${width} 218"`));assert.doesNotMatch(svg,/NaN|Infinity/);assert.match(svg,/-20%/);
  assert.match(svg,new RegExp(`data-market-selected cx="${width-5}"`),'even a single date is visible at the right edge');
}
assert.equal(chart.render({rows:[],high:100}), '');assert.equal(chart.render({rows:[{date:'2026-12-04',close:100}],high:0}), '');
const unsafe=chart.render({rows:[{date:'2026-12-04',close:100}],high:100,label:'<script>',days:60,unit:'元',width:320});assert.doesNotMatch(unsafe,/<script>/);
const sessions=dates.filter(date=>![0,6].includes(new Date(date+'T00:00:00Z').getUTCDay()));
assert.equal(chart.dateWindow(60,sessions,sessions).from,sessions.at(-60),'weekends and duplicate dates do not count as data days');
assert.equal(chart.dateWindow(120,sessions).from,sessions.at(-120));
assert.equal(chart.dateWindow(252,['2020-01-01',...sessions]).from,sessions.at(-252),'the annual view has at most 252 sessions');
assert.equal(chart.dateWindow(60,[]),null);
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
assert.equal((html.match(/id="marketCursor"/g)||[]).length,1);assert.doesNotMatch(fs.readFileSync(require.resolve('../index-price-chart'),'utf8'),/indexPriceCursor/);
console.log('PASS: shared data-day ranges and date slider, synchronized guides/readings, preserved dates, missing data, independent live summaries and no API requests');
