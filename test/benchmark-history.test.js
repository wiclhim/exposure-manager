'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const SOURCE='臺灣證券交易所收盤日線';
const fields=['日期','成交股數','成交金額','開盤價','最高價','最低價','收盤價'];
const bundle=(data,coveredThrough='2026-12-04')=>({symbol:'0050',source:SOURCE,adjusted:false,coveredThrough,data});
const fixture=[{date:'2026-11-09',close:97.45},{date:'2026-12-04',close:93}];

function apiHarness(){
  let now=Date.parse('2026-12-07T09:29:00+08:00'),active=0,maxActive=0,invalidMonth='',badFields=false;
  const calls=[];
  class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
  const context={module:{exports:{}},require,Date:Clock,URLSearchParams,AbortSignal,
    fetch:async input=>{
      const url=new URL(input),month=url.searchParams.get('date').slice(0,6);calls.push(url);active++;maxActive=Math.max(maxActive,active);
      await new Promise(resolve=>setImmediate(resolve));active--;
      if(month===invalidMonth)return {ok:false};
      const year=Number(month.slice(0,4))-1911,m=month.slice(4);
      return {ok:true,json:async()=>({stat:'OK',fields:badFields?['日期']:fields,data:[1,5,20].map(day=>[`${year}/${m}/${String(day).padStart(2,'0')}`,'1,000','100,000','100','101','99','100'])})};
    }};
  vm.createContext(context);vm.runInContext(fs.readFileSync(require.resolve('../api/benchmark-history'),'utf8'),context);
  return {calls,get maxActive(){return maxActive},fail:month=>invalidMonth=month,bad:()=>badFields=true,advance:ms=>now+=ms,
    async get(query={},method='GET'){
      const result={headers:{}};await context.module.exports({method,query},{setHeader:(name,value)=>result.headers[name]=value,status(code){result.status=code;return this},json(body){result.body=body;return this}});return result;
    }};
}

function appHarness(){
  let now=Date.parse('2026-12-07T09:29:00+08:00'),reply=bundle(fixture),fail=false;
  const requests=[],writes=[],nodes=new Map();
  const element=id=>{if(!nodes.has(id))nodes.set(id,{style:{},dataset:{},clientWidth:360,classList:{contains:()=>false,toggle(){},add(){},remove(){}},setAttribute(){},addEventListener(){},querySelector:()=>null,innerHTML:'',textContent:'',hidden:false});return nodes.get(id)};
  class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
  const context={Date:Clock,URLSearchParams,AbortSignal,setTimeout,clearTimeout,Event:class{constructor(type){this.type=type}},CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail}},
    MarketQuotes:require('../market-quotes'),MarketLevelChart:require('../market-level-chart'),IndexRisk:require('../risk-engine'),MarginData:require('../margin-data'),CnnSentiment:require('../cnn-sentiment'),StockFlowData:require('../stock-flow-data'),
    window:{dispatchEvent(){}},document:{hidden:false,getElementById:element,querySelectorAll:()=>[]},localStorage:{getItem:()=>null,setItem:(_key,value)=>writes.push(JSON.parse(value))},
    fetch:async url=>{requests.push(url);if(fail)throw Error('timeout');return {ok:true,json:async()=>reply}}};
  const source=fs.readFileSync(require.resolve('../app'),'utf8').replace('  init();','  globalThis.review={get:()=>state,set:value=>state=normalizeStateShape(value),refresh:refreshBenchmarkHistory,reset:resetPortfolioRuntime};');
  vm.createContext(context);vm.runInContext(source,context);
  const legacy={symbol:'0050',highClose:116.5,to:'2026-11-06',data:[{date:'2026-11-06',close:92.5}]};
  context.review.set({settings:{benchmark:'0050'},holdings:[],marketHistory:legacy});
  return {api:context.review,context,requests,writes,legacy,reply:value=>reply=value,fail:()=>fail=true,advance:ms=>now+=ms};
}

(async()=>{
  const server=apiHarness(),full=await server.get();
  assert.equal(full.status,200);assert.equal(full.body.adjusted,false);assert.equal(full.body.source,SOURCE);
  assert.equal(server.calls.length,13,'first use fills the past year by calendar month');
  assert.ok(server.maxActive<=4,'upstream work is bounded');
  assert.ok(full.body.data.every(row=>row.date>='2025-12-07'&&row.date<='2026-12-06'),'future month rows and out-of-year data are excluded');
  assert.equal(full.body.coveredThrough,'2026-12-06');
  const count=server.calls.length;await server.get();assert.equal(server.calls.length-count,1,'completed months are reused while the current month remains fresh');
  const increment=await server.get({symbol:'0050',after:'2026-12-04'});
  assert.equal(increment.status,200);assert.ok(increment.body.data.every(row=>row.date>'2026-12-04'));
  const requests=server.calls.length;
  assert.equal((await server.get({symbol:'../../secret'})).status,400);assert.equal((await server.get({after:'2026-02-30'})).status,400);assert.equal((await server.get({},'POST')).status,405);
  assert.equal(server.calls.length,requests,'invalid requests never reach the exchange');
  const failed=apiHarness();failed.fail('202611');const unavailable=await failed.get();
  assert.equal(unavailable.status,502);assert.equal(unavailable.headers['Cache-Control'],'no-store');assert.equal(unavailable.body.data,undefined,'a failed month cannot masquerade as a complete year');
  const changed=apiHarness();changed.bad();assert.equal((await changed.get()).status,502,'source column changes fail closed');

  const client=appHarness();await client.api.refresh();
  assert.equal(client.requests.length,1);assert.equal(client.api.get().benchmarkHistory.data.length,2);
  assert.equal(JSON.stringify(client.api.get().marketHistory),JSON.stringify(client.legacy));
  assert.equal(client.writes.at(-1).benchmarkHistory.source,SOURCE,'exchange history is included in the saved portfolio and backup state');
  await client.api.refresh();assert.equal(client.requests.length,1,'a complete premarket cache does not poll a quote provider');
  client.advance(5*3600000);client.reply(bundle([], '2026-12-06'));
  await client.api.refresh();assert.match(client.requests.at(-1),/after=2026-12-04/,'only new official closes are requested');
  const emptyCount=client.requests.length;await client.api.refresh();assert.equal(client.requests.length,emptyCount,'unpublished closes use a five-minute retry');
  client.advance(300001);client.reply(bundle([{date:'2026-12-07',close:91.8}],'2026-12-07'));await client.api.refresh();
  assert.equal(client.api.get().benchmarkHistory.data.at(-1).close,91.8,'a later publication fills the missing session');
  const complete=JSON.stringify(client.api.get().benchmarkHistory);client.fail();await client.api.refresh(true);
  assert.equal(JSON.stringify(client.api.get().benchmarkHistory),complete,'network failures never erase good history');

  const stale=appHarness();let resolve;
  stale.context.fetch=()=>new Promise(done=>resolve=done);
  const pending=stale.api.refresh(true);stale.api.reset();stale.api.set({settings:{benchmark:'0050'},holdings:[]});
  resolve({ok:true,json:async()=>bundle(fixture)});await pending;
  assert.equal(stale.api.get().benchmarkHistory,null,'a pending fill cannot restore pre-reset data');
  console.log('PASS: exchange history parsing, bounded/cache-aware fills, incremental retries, separate legacy prices, backup persistence and reset safety');
})().catch(error=>{console.error(error);process.exitCode=1});
