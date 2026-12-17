const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const MarginData=require('../margin-data');
let now=Date.parse('2026-11-30T21:00:00+08:00'),fail=true,requests=0;
class Clock extends Date {static now(){return now;}}
const nodes=new Map(),windowEvents=new Map(),documentEvents=new Map(),timers=[];
function node(){return {innerHTML:'',textContent:'',disabled:false,insertAdjacentElement(){},setAttribute(){},addEventListener(){},replaceChildren(){},querySelector:()=>null};}
const element=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)};
const stored=['2026-11-26','2026-11-27'].map((date,i)=>({date,listedBalance:4000+i,otcBalance:1000,financingRate:150,financingSource:'FinLab'}));
const incoming=[...stored,{date:'2026-11-30',listedBalance:4100,otcBalance:1010,financingRate:null}];
let history=MarginData.mergeHistory(stored);
const context={Date:Clock,MarginData,MarketLevelChart:require('../market-level-chart'),MarketQuotes:{expectedClosingDay:()=> '2026-11-30'},AbortSignal,CustomEvent:class{},
  sessionStorage:{getItem:()=>null,removeItem(){}},document:{hidden:false,getElementById:element,createElement:node,querySelector:node,addEventListener:(name,fn)=>documentEvents.set(name,fn)},
  window:{matchMedia:()=>({matches:true,addEventListener(){}}),addEventListener:(name,fn)=>windowEvents.set(name,fn),dispatchEvent(){},exposureMarginHistory:{readMargin:()=>history,readVix:()=>[],mergeMargin:rows=>history=MarginData.mergeHistory(history,rows),mergeVix:rows=>rows}},
  setInterval:fn=>timers.push(fn),fetch:async url=>{if(url.includes('/api/vix'))return {ok:true,json:async()=>({data:[{date:'2026-11-30',close:20}]})};requests++;return {ok:!fail,json:async()=>fail?{error:'temporary outage'}:{version:6,data:incoming}};}};
const source=fs.readFileSync(require.resolve('../margin-ui'),'utf8').replace(/\r\n/g,'\n').replace('  refreshCharts();\n})();','  globalThis.review={refreshCharts};\n})();');
vm.createContext(context);vm.runInContext(source,context);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  await context.review.refreshCharts();assert.equal(requests,1);
  assert.match(element('marginStatus').textContent,/2026-11-27.*更新失敗/,'failed requests retain the saved date and show failure');
  await context.review.refreshCharts();assert.equal(requests,1,'no immediate retry storm');
  fail=false;now+=300001;timers[0]();await flush();await flush();
  assert.equal(requests,2);assert.match(element('marginStatus').textContent,/2026-11-30/,'a later successful retry advances the balance date');
  assert.doesNotMatch(element('marginStatus').textContent,/更新失敗/);
  context.document.hidden=true;now+=300001;timers[0]();await flush();assert.equal(requests,2,'hidden pages do not poll');
  context.document.hidden=false;documentEvents.get('visibilitychange')();await flush();await flush();assert.equal(requests,3,'resuming a due page retries incomplete data');
  windowEvents.get('online')();await flush();await flush();assert.equal(requests,4,'network recovery can retry immediately');
  console.log('PASS: retained margin history, bounded automatic retry, background pause and network recovery');
})().catch(error=>{console.error(error);process.exitCode=1});
