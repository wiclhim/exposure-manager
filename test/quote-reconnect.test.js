const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function harness(){
  const timers=new Map(),nodes=new Map();let nextId=1;
  const element=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',classList:{contains:()=>false,toggle(){}}});return nodes.get(id)};
  const context={URLSearchParams,timers,used:[],calls:[],window:{},document:{hidden:false,getElementById:element},localStorage:{getItem:()=>null,setItem(){}},setTimeout(fn,delay){const id=nextId++;timers.set(id,{fn,delay});return id},clearTimeout:id=>timers.delete(id),clearInterval(){},setInterval(fn){context.tick=fn;return 1}};
  context.http=async(symbols,interactive,origin)=>{context.calls.push({origin,interactive});return {quotes:[],state:'connected',stream:false}};
  vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../market-quotes.js'),'utf8'),context);
  const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8').replace('  init();',`
    state={holdings:[],quoteCache:{},settings:{benchmark:'0050'}};ngrokToken='test-token';shioajiEnabled=true;
    renderAll=()=>{};persist=()=>{};
    fetchShioajiQuotes=(symbols,interactive,origin)=>globalThis.http(symbols,interactive,origin);
    useQuoteConnection=origin=>globalThis.used.push(origin);
    openNgrokStream=()=>globalThis.source={readyState:1,close(){this.readyState=2}};
    globalThis.retryApi={connect:connectMarketStream,resume:resumeQuotes,refresh:refreshQuotes,invalidate(){connectionVersion++}};
  `);
  vm.runInContext(source,context);
  context.fire=async()=>{const [id,timer]=timers.entries().next().value;timers.delete(id);timer.fn();await flush();await flush();};
  return context;
}
(async()=>{
  let app=harness();app.retryApi.connect();app.source.readyState=2;app.source.onerror();
  assert.equal(app.calls.length,0,'a transient stream failure gets a bounded short delay');
  assert.equal([...app.timers.values()][0].delay,3000);await app.fire();
  assert.match(app.calls[0].origin,/ngrok/,'retry the paired default connection before trying a fallback');
  assert.equal(app.used.length,1);

  app=harness();app.http=async(_s,_i,origin)=>{app.calls.push({origin});throw Error('offline')};
  app.retryApi.connect();app.source.readyState=2;app.source.onerror();await app.fire();
  assert.match(app.calls[0].origin,/ngrok/);assert.equal([...app.timers.values()][0].delay,10000,'a real outage backs off instead of retrying in a tight loop');
  await app.fire();assert.equal([...app.timers.values()][0].delay,30000);
  app.document.hidden=true;await app.fire();assert.equal(app.timers.size,0,'background pages stop the retry chain');

  app=harness();app.retryApi.connect();app.source.readyState=2;app.source.onerror();app.retryApi.resume();await flush();
  assert.equal(app.timers.size,0,'network recovery clears the old backoff');assert.match(app.calls[0].origin,/ngrok/);

  app=harness();let release;
  app.http=async(_s,_i,origin)=>{app.calls.push({origin});if(app.calls.length===1)await new Promise(resolve=>release=resolve);return {quotes:[],state:'connected',stream:false}};
  const first=app.retryApi.refresh();app.retryApi.invalidate();await app.retryApi.refresh(true);release();await first;await flush();await flush();
  assert.equal(app.calls.length,2,'queue the latest refresh while an obsolete request is in flight');assert.equal(app.used.length,1,'discard obsolete results but apply the queued result');
  console.log('PASS: ngrok-first reconnect, bounded retry/backoff, hidden-page stop, resume reset and queued refresh');
})().catch(error=>{console.error(error);process.exitCode=1});
