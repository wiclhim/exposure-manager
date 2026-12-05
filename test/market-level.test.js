'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const chart=require('../market-level-chart');
assert.equal(chart.startDate('2026-12-04',12),'2025-12-05');assert.equal(chart.startDate('2026-12-04',3),'2026-09-04');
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
context.window.dispatchEvent({type:'exposure-index-data',detail:[]});assert.equal(element('indexPriceSvg').textContent,'');
state.marketHistory=null;context.review.render();assert.match(element('marketChart').innerHTML,/等待歷史/);
for(const width of [260,360,520]){
  const svg=chart.render({rows:[{date:'2026-12-04',close:80}],high:100,months:1,label:'0050',unit:'元',width});
  assert.match(svg,new RegExp(`viewBox="0 0 ${width} 218"`));assert.doesNotMatch(svg,/NaN|Infinity/);assert.match(svg,/-20%/);
}
assert.equal(chart.render({rows:[],high:100}), '');assert.equal(chart.render({rows:[{date:'2026-12-04',close:100}],high:0}), '');
const unsafe=chart.render({rows:[{date:'2026-12-04',close:100}],high:100,label:'<script>',months:1,unit:'元',width:320});assert.doesNotMatch(unsafe,/<script>/);
console.log('PASS: shared market ranges, independent quotes/highs, VIX values, responsive chart geometry, empty histories and no API requests');
