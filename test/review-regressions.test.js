const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const now=Date.parse('2026-11-30T12:35:00+08:00');
class Clock extends Date {static now(){return now;}}
function harness(){
  const nodes=new Map();
  function make(){
    const classes=new Set(),events={};let id='';
    return {events,children:[{hidden:false},{hidden:false}],dataset:{},style:{},value:'',textContent:'',hidden:false,innerHTML:'',
      set id(value){id=value;nodes.set(value,this)},get id(){return id},append(){},insertBefore(){},click(){},remove(){},querySelector:()=>make(),querySelectorAll:()=>[],
      addEventListener:(name,callback)=>events[name]=callback,
      classList:{contains:value=>classes.has(value),toggle(value,on){if(on)classes.add(value);else classes.delete(value)},add:value=>classes.add(value),remove:value=>classes.delete(value)}};
  }
  const element=id=>{if(!nodes.has(id)){const node=make();node.id=id;}return nodes.get(id)};
  const context={Date:Clock,IndexRisk:require('../risk-engine'),MarginData:require('../margin-data'),CnnSentiment:require('../cnn-sentiment'),confirm:()=>true,window:{dispatchEvent(){}},document:{hidden:false,getElementById:element,createElement:make,body:{appendChild(){}}},localStorage:{getItem:()=>null},Event:class{constructor(type){this.type=type}},messages:[],writes:0,Blob,URL:{createObjectURL(blob){context.download=blob;return 'blob:test'},revokeObjectURL(){}}};
  context.StockFlowData=require('../stock-flow-data');
  vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../market-quotes.js'),'utf8'),context);
  const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8').replace('  init();',`
    globalThis.reviewApi={set(value){state=value;persist=()=>{globalThis.writes++};renderAll=()=>{};renderSettings=()=>{};renderFamiliarSettings=()=>{};renderCashAdjustmentPreview=()=>{};notify=value=>globalThis.messages.push(value);refreshQuotes=async()=>true;},
      get:()=>state,live:(symbol,quote)=>liveMarketQuotes.set(symbol,quote),market:marketQuote,
      stream(){marketStream={readyState:1,close(){}}},apply:applyShioajiQuotes,familiar:initFamiliarSettings,restore:restoreData,backup:backupData,
      status(value,delayed){shioajiStatus=value;shioajiQuoteDelayed=delayed;updateApiStatusUi();}
    };
  `);
  vm.runInContext(source,context);
  context.reviewApi.set({holdings:[{id:'a',symbol:'0050',name:'ETF',quantity:10,beta:1,cost:90,manualPrice:100}],quoteCache:{'0050':{symbol:'0050',price:120,quoteTime:now}},cash:1000,cashUsd:0,usdTwd:32,settings:{benchmark:'0050',target:{lever:0,core:100,cash:0},targetBeta:1,tolerance:10,coreTarget:100,realCashPct:10}});
  return {api:context.reviewApi,context,element,make};
}
const failures=[];
function check(name,fn){try{fn();console.log('PASS: '+name)}catch(error){failures.push({name,message:error.message});}}
check('an active stream never overrides a newer saved quote',()=>{
  const {api}=harness();api.live('0050',{symbol:'0050',price:110,quoteTime:now-300000});api.stream();assert.equal(api.market('0050').price,120);
  api.apply({state:'connected',stream:true,quotes:[{symbol:'0050',price:125,quoteTime:now+1000}]},false);assert.equal(api.market('0050').price,125);
});
check('contract names repair code-only legacy holdings and preserve custom names',()=>{
  const {api,context}=harness(),h=api.get().holdings[0];h.name='0050';
  api.apply({state:'connected',quotes:[{symbol:'0050',name:'元大台灣50',price:121,quoteTime:now+1000}]},false);
  assert.equal(h.name,'元大台灣50');
  assert.equal(context.window.exposureStockFlow.holdings()[0].name,'元大台灣50');
  h.name='我的核心ETF';
  api.apply({state:'connected',quotes:[{symbol:'0050',name:'元大台灣50',price:122,quoteTime:now+2000}]},false);
  assert.equal(h.name,'我的核心ETF');
  h.name='0050';h.quote=null;
  assert.equal(context.window.exposureStockFlow.holdings()[0].name,'元大台灣50','saved quote metadata resolves names before another API request');
});
check('editing and restoring a stock symbol before blur preserves its cost',()=>{
  const {api,element}=harness();api.familiar();const workspace=element('familiarWorkspace');
  const card={dataset:{holding:'a'},querySelectorAll:()=>[]};
  const input={value:'005',dataset:{holdingField:'symbol'},validity:{badInput:false},closest:()=>card};
  workspace.events.input({target:input});assert.equal(api.get().holdings[0].cost,90);assert.equal(api.get().holdings[0].symbol,'0050');
  input.value='0050';workspace.events.input({target:input});workspace.events.change({target:input});assert.equal(api.get().holdings[0].cost,90);
});
check('a cash balance edit produces one committed audit entry',()=>{
  const {api,element}=harness();api.familiar();const workspace=element('familiarWorkspace');
  const input={value:'1',dataset:{setting:'cash'}};
  workspace.events.input({target:input});input.value='12';workspace.events.input({target:input});input.value='123';workspace.events.input({target:input});
  assert.equal(api.get().cash,1000);assert.equal(api.get().cashChanges?.length||0,0);
  workspace.events.change({target:input});assert.equal(api.get().cash,123);assert.equal(api.get().cashChanges.length,1);
});
check('delayed quotes never display a green status dot',()=>{
  const {api,element}=harness();api.status('已連線 · 永豐報價延遲，顯示最後報價',true);
  assert.equal(element('providerState').textContent,'報價延遲');assert.equal(element('marketDot').classList.contains('ok'),false);assert.equal(element('marketDot').classList.contains('warn'),true);
});
(async()=>{
  const {api,context}=harness();api.live('0050',{symbol:'0050',price:130,quoteTime:now+1000});api.stream();
  await api.restore({text:async()=>JSON.stringify({holdings:[],settings:{},quoteCache:null,history:[{date:'invalid'}]})});
  assert.equal(api.get().quoteCache&&Object.keys(api.get().quoteCache).length,0);assert.equal(api.get().history.length,0);assert.equal(api.market('0050'),null,'restoring a backup clears quotes from the prior runtime');
  const before=JSON.stringify(api.get()),writes=context.writes;
  await api.restore({text:async()=>JSON.stringify({holdings:[{symbol:'0050',quantity:-10}],settings:{}})});
  assert.equal(JSON.stringify(api.get()),before);assert.equal(context.writes,writes,'invalid backup data cannot partially overwrite the portfolio');
  console.log('PASS: legacy backup shapes, stale runtime cleanup and atomic invalid-import rejection');
  const saved={version:1,fetchedAt:now,fear:{time:now-60000,value:35,rating:'fear'},putCall:{time:now-60000,value:.8,rating:'fear'},fearHistory:[],putCallHistory:[]};
  context.window.exposureSentimentHistory.merge(saved);
  api.backup();const exported=JSON.parse(await context.download.text());
  assert.equal(exported.cnnSentiment.fear.value,35);assert.equal(exported.cnnSentiment.putCall.value,.8);
  await api.restore({text:async()=>JSON.stringify({holdings:[],settings:{}})});
  assert.equal(api.get().cnnSentiment.fear.value,35,'legacy backups preserve saved CNN history');
  const newer=JSON.parse(JSON.stringify(exported));newer.cnnSentiment.fear={time:now,value:36,rating:'fear'};
  await api.restore({text:async()=>JSON.stringify(newer)});
  assert.equal(api.get().cnnSentiment.fear.value,36);
  await api.restore({text:async()=>JSON.stringify(exported)});
  assert.equal(api.get().cnnSentiment.fear.value,36,'older imports cannot replace newer source observations');
  console.log('PASS: CNN current values/history export, legacy restore and newer-data merge');
  const flow={version:1,symbol:'00631L',date:'2026-11-27',threshold:1e6,epoch:'a'.repeat(32),generation:1,revision:1,complete:true,status:'ready',replace:true,quoteTime:Date.parse('2026-11-27T13:30:00+08:00'),bars:[[810,100,10,10,0,0,0,0]]};
  api.get().stockFlowHistory={'00631L':flow};api.get().stockFlowThresholds={'00631L':1e6};
  api.backup();const flowExport=JSON.parse(await context.download.text());
  assert.equal(flowExport.stockFlowHistory['00631L'].bars[0][3],10);assert.equal(flowExport.stockFlowThresholds['00631L'],1e6);
  await api.restore({text:async()=>JSON.stringify({holdings:[],settings:{}})});
  assert.equal(api.get().stockFlowHistory['00631L'].date,'2026-11-27','legacy backups preserve cached stock flow');
  assert.equal(api.get().stockFlowThresholds['00631L'],1e6,'legacy backups preserve the corresponding threshold');
  await api.restore({text:async()=>JSON.stringify(flowExport)});
  assert.equal(api.get().stockFlowThresholds['00631L'],1e6);
  console.log('PASS: stock-flow minute data/threshold backup, legacy import retention and restore');
  api.get().stockFlowHistory={'00631L':{...flow,version:2,mode:'xq',threshold:null,openingPrice:100,limits:{medium:600000,large:1200000,extra:2000000},periodic:false,dispositionKnown:true,bars:[[600,100,10,0,0,0,0,0,10,0,0]],turnover:{600:100000000}}};
  api.backup();const xqExport=JSON.parse(await context.download.text());
  assert.equal(xqExport.stockFlowHistory['00631L'].limits.large,1200000);
  await api.restore({text:async()=>JSON.stringify(xqExport)});
  assert.equal(api.get().stockFlowHistory['00631L'].bars[0][8],10,'XQ middle orders survive full backup/restore');
  assert.equal(api.get().stockFlowHistory['00631L'].turnover[600],100000000,'VWAP trade amounts survive full backup/restore');
  console.log('PASS: XQ opening-price/tiers and separate middle-order backup/restore');
  for(const failure of failures)console.error('FAIL: '+failure.name+' — '+failure.message);
  assert.equal(failures.length,0,'review findings must remain fixed');
})().catch(error=>{console.error(error);process.exitCode=1});
