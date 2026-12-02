const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),CnnSentiment=require('../cnn-sentiment');
let now=Date.now(),calls=0,mode='ok',pending;
class Clock extends Date {static now(){return now;}}
const time=Date.parse('2026-11-30T21:00:00Z');
const payload=()=>({fear_and_greed:{score:35,rating:'fear',timestamp:new Date(time).toISOString()},fear_and_greed_historical:{data:[{x:time-86400000,y:80},{x:time,y:35}]},put_call_options:{timestamp:time,score:38.8,rating:'fear',data:[{x:time-86400000,y:.7},{x:time,y:.8}]}});
let data=null,overview=true;
const nodes=new Map(),events=new Map(),windowEvents=new Map(),intervals=[];
function node(){return {innerHTML:'',textContent:'',disabled:false,style:{},dataset:{},setAttribute(){},getBoundingClientRect:()=>({width:800}),insertAdjacentElement(){},querySelectorAll:()=>[],addEventListener(){},classList:{contains:()=>overview,toggle(){}}};}
function element(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)}
const context={Date:Clock,CnnSentiment,Intl,AbortController,setTimeout,clearTimeout,setInterval:fn=>intervals.push(fn),document:{hidden:false,getElementById:id=>id==='cnnSentimentPanel'?null:element(id),createElement:node,querySelector:node,addEventListener:(name,fn)=>events.set(name,fn)},window:{exposureSentimentHistory:{read:()=>data,merge:incoming=>data=CnnSentiment.merge(data,incoming)},addEventListener:(name,fn)=>windowEvents.set(name,fn)},fetch:async(_url,options)=>{
  calls++;assert.equal(options.credentials,'omit');
  if(mode==='pending')return new Promise(resolve=>pending=resolve);
  if(mode==='fail')throw new Error('offline');
  return {ok:true,json:async()=>payload()};
}};
const source=fs.readFileSync(require.resolve('../cnn-sentiment-ui'),'utf8').replace('  render();void refresh();','  globalThis.review={refresh,inspect};render();');
vm.createContext(context);vm.runInContext(source,context);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  await context.review.refresh();assert.equal(calls,1);assert.equal(data.fear.value,35);assert.equal(data.putCall.value,.8);now=Math.max(now,data.fetchedAt);
  assert.equal(element('cnnFearRating').dataset.fearLayer,'fear');context.review.inspect(0);
  assert.match(element('cnnSentimentInspect').textContent,/80.0（極度貪婪）/);
  assert.equal(element('cnnFearNow').textContent,'最新 35.0 分 · 恐懼','history selection must not relabel the current layer');
  assert.equal((element('cnnFearChart').innerHTML.match(/class="cnn-fear-band"/g)||[]).length,5);
  assert.equal(element('cnnPutChart').innerHTML.includes('cnn-fear-band'),false,'raw ratios cannot use score bands');
  now+=14*60000;await context.review.refresh();assert.equal(calls,1,'foreground checks are limited to 15 minutes');
  now+=60001;mode='fail';await context.review.refresh();assert.equal(calls,2);assert.equal(data.fear.value,35);assert.match(element('cnnSentimentStatus').textContent,/保留上次資料/);
  await context.review.refresh();assert.equal(calls,2,'failure cannot create a retry storm');
  now+=15*60000;context.document.hidden=true;intervals[0]();assert.equal(calls,2,'background pages do not poll');
  context.document.hidden=false;mode='ok';events.get('visibilitychange')();await flush();assert.equal(calls,3);assert.doesNotMatch(element('cnnSentimentStatus').textContent,/保留上次資料/);
  overview=false;now+=15*60000;await context.review.refresh();assert.equal(calls,3,'other pages do not poll');overview=true;
  mode='pending';const olderRequest=context.review.refresh();assert.equal(calls,4);
  data={...data,fear:{time:time+1000,value:70,rating:'greed'},fetchedAt:now};
  windowEvents.get('exposure-market-history-changed')();pending({ok:true,json:async()=>payload()});await olderRequest;
  assert.equal(data.fear.value,70,'a response from before import cannot overwrite restored state');
  assert.equal(element('cnnSentimentRefresh').disabled,false);
  console.log('PASS: CNN 15-minute budget, failed-cache retention, hidden-page pause, resume and import/request race');
})().catch(error=>{console.error(error);process.exitCode=1});
