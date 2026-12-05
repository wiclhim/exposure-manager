const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const nodes=new Map(),urls=[],events=[];
const context={URLSearchParams,Event,console,StockFlowData:require('../stock-flow-data'),MarketQuotes:require('../market-quotes'),IndexRisk:require('../risk-engine'),MarginData:require('../margin-data'),CnnSentiment:require('../cnn-sentiment'),
  window:{dispatchEvent:event=>events.push(event.type)},localStorage:{getItem:()=>null,setItem(){}},document:{hidden:false,getElementById(id){if(!nodes.has(id))nodes.set(id,{textContent:'',classList:{toggle(){}}});return nodes.get(id)}},requestAnimationFrame:fn=>{fn();return 1},cancelAnimationFrame(){}};
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8').replace('  init();',`
  state={holdings:[{symbol:'00631L'},{symbol:'00685L'}],settings:{benchmark:'0050'},quoteCache:{},stockFlowHistory:{},stockFlowThresholds:{}};
  shioajiEnabled=true;ngrokToken='test';persist=()=>{};renderAll=()=>{};showQuoteStatus=()=>{};
  openNgrokStream=url=>globalThis.makeSource(url);
  globalThis.flowApi={get:()=>state,source:()=>marketStream,reset:resetPortfolioRuntime};
`);
context.makeSource=url=>{urls.push(url);return {readyState:1,close(){this.readyState=2}}};
vm.createContext(context);vm.runInContext(source,context);
const bridge=context.window.exposureStockFlow;
bridge.watch('00631L');
assert.equal(new URL(urls.at(-1)).searchParams.get('flow'),'00631L');assert.equal(new URL(urls.at(-1)).searchParams.get('mode'),'xq');assert.equal(new URL(urls.at(-1)).searchParams.has('threshold'),false);
const base={version:2,mode:'xq',openingPrice:25,limits:{medium:250000,large:400000,extra:800000},periodic:false,dispositionKnown:true,symbol:'00631L',date:'2026-12-04',threshold:null,epoch:'a'.repeat(32),generation:1,revision:1,complete:true,status:'ready',replace:true,quoteTime:Date.parse('2026-12-04T09:00:00+08:00'),bars:[[540,25,16,16,0,0,0,0,0,0,0]]};
const send=(value,extra={})=>context.flowApi.source().onmessage({data:JSON.stringify({state:'connected',marketSession:'closed',quotes:[],stockFlow:value,...extra})});
send(base,{holdingsSync:true});assert.equal(bridge.read('00631L').bars.length,1,'flow is processed before the holdings-sync early return');
send({...base,replace:false,revision:2,bars:[[541,25,1,0,0,0,1,0,0,0,0]]});assert.equal(bridge.read('00631L').bars.length,2,'a flow-only message updates its chart');
assert.ok(events.includes('exposure-stock-flow'));
send({...base,version:1,threshold:1e6,revision:3,bars:[[541,25,1,0,0,0,1,0]]});assert.equal(bridge.read('00631L').revision,2,'late legacy amount frames are ignored');
bridge.watch('00631L');assert.equal(urls.length,1,'repeated open does not create another connection');
bridge.watch('00685L');assert.equal(new URL(urls.at(-1)).searchParams.get('flow'),'00685L');
bridge.watch(null);assert.equal(new URL(urls.at(-1)).searchParams.has('flow'),false,'collapsing the chart stops the flow payload');
const before=urls.length;bridge.watch('IX0001');assert.equal(urls.length,before,'unsupported/unheld instruments cannot subscribe');
assert.equal(bridge.threshold,undefined,'there is no manual threshold control');
console.log('PASS: automatic XQ stream, holdings-sync/flow-only updates, legacy-frame rejection and collapse cleanup');
