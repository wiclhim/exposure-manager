const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const Risk=require('../risk-engine');
function fixture(count){return Array.from({length:count},(_,i)=>({date:new Date(Date.parse('2026-11-30T00:00:00Z')-(count-1-i)*86400000).toISOString().slice(0,10),close:100+i,high:102+i,low:98+i}));}
const elements=new Map(),listeners=new Map(),requests=[];let rows=fixture(100),reply={data:fixture(200),coveredThrough:'2026-12-01'};
function node(){return {textContent:'',innerHTML:'',hidden:false,disabled:false,append(){},querySelectorAll:()=>[],addEventListener(){},setAttribute(){}};}
const element=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id)};
const context={URLSearchParams,IndexRisk:Risk,MarketQuotes:require('../market-quotes'),localStorage:{getItem:()=>JSON.stringify({baselinePreset:'1.30'}),setItem(){}},sessionStorage:{getItem:()=>null,removeItem(){}},document:{hidden:false,getElementById:element,createElement:node,querySelector:node,addEventListener(){}},window:{exposureIndexHistory:{read:()=>rows,merge:incoming=>rows=Risk.mergeDailyBars(rows,incoming)},dispatchEvent(){},addEventListener:(name,callback)=>listeners.set(name,callback)},CustomEvent:class{},setInterval(){},fetch:async url=>{requests.push(url);return {ok:true,json:async()=>reply}}};
let source=fs.readFileSync(path.join(__dirname,'../index-signals-ui.js'),'utf8');
source=source.replace('  if(!historyStore.read().length){','  globalThis.review={render,refresh,saveClosingBar,setClosing:bar=>closingBar=bar,suppressRender(){render=()=>{}},getConfig:()=>config,retry(){lastFetch=0;refreshCloseIfDue();}};return;\n  if(!historyStore.read().length){');
vm.createContext(context);vm.runInContext(source,context);
(async()=>{
  assert.doesNotThrow(()=>context.review.render());assert.match(element('indexSignalsContent').textContent,/200/,'insufficient MA200 history is a normal loading state');
  context.review.suppressRender();await context.review.refresh();assert.equal(requests[0],'/api/index-signals','partial histories request the full year');assert.equal(rows.length,200);
  const bar={date:'2026-12-02',close:350,high:360,low:340,quoteTime:Date.parse('2026-12-02T13:33:00+08:00')};
  context.review.setClosing(bar);assert.equal(context.review.saveClosingBar(),true,'verified weekday closures allow the next trading close');
  const official={date:bar.date,close:351,high:361,low:339};reply={data:[official],coveredThrough:'2026-12-02'};
  await context.review.refresh();assert.match(requests.at(-1),/after=2026-11-30/,'refresh resumes after the latest official bar, not a provisional close');
  assert.equal(rows.at(-1).close,351);assert.equal(rows.at(-1).quoteTime,undefined,'official OHLC replaces a provisional broker close');
  assert.equal(context.review.saveClosingBar(),false,'the broker close cannot overwrite an official same-day bar');
  rows=fixture(200);context.MarketQuotes={...context.MarketQuotes,expectedClosingDay:()=> '2026-12-01'};
  context.review.getConfig().verifiedThrough='2026-12-01';reply={data:[],coveredThrough:'2026-11-30'};
  const count=requests.length;context.review.retry();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,count+1,'an empty successful query never stops later daily-close publication checks');
  class ApiClock extends Date {constructor(...args){super(...(args.length?args:['2026-11-30T14:00:00+08:00']))}}
  const api={module:{exports:{}},require,Date:ApiClock,URLSearchParams,AbortSignal,fetch:async()=>({ok:true,json:async()=>({stat:'OK',data:[]})})};
  vm.createContext(api);vm.runInContext(fs.readFileSync(path.join(__dirname,'../api/index-signals.js'),'utf8'),api);
  let result;const response={setHeader(){},status(){return this},json(value){result=value;return this}};
  await api.module.exports({method:'GET',query:{after:'2026-11-27'}},response);
  assert.equal(result.coveredThrough,'2026-11-29','an unpublished current day is not certified as a weekday closure');
  console.log('PASS: MA200 partial-history recovery, verified weekday closures and official-close authority');
})().catch(error=>{console.error(error);process.exitCode=1});
