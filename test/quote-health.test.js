const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8').replace('  init();',`
  globalThis.healthTest={
    setup(input,holdingsSync=true){
      state=input;ngrokToken='test-token';shioajiEnabled=true;
      marketStream={readyState:1,holdingsSync,close(){globalThis.closed++}};
      marketStreamKey=quoteOrigin()+'|'+currentQuoteSymbols().slice(0,100).join(',');
      refreshQuotes=async()=>{globalThis.refreshes++;return true};
      showQuoteStatus=(_status,_origin,delayed)=>{globalThis.delayed=delayed};
    },start:startQuoteTimer,accept:updateQuoteEverywhere,get:()=>state
  };
`);
const quotesSource=fs.readFileSync(path.join(__dirname,'../market-quotes.js'),'utf8');
const now=Date.parse('2026-11-30T12:35:00+08:00');
class Clock extends Date {static now(){return now;}}
function scenario(stale,holdingsSync=true){
  const context={Date:Clock,closed:0,refreshes:0,delayed:false,localStorage:{getItem:()=>null},window:{},document:{hidden:false,getElementById:()=>null},clearInterval(){},setInterval(callback){context.tick=callback;return 1}};
  vm.createContext(context);vm.runInContext(quotesSource,context);vm.runInContext(source,context);
  context.healthTest.setup({holdings:[],quoteCache:{'0050':{symbol:'0050',price:100,quoteTime:now},IX0001:{symbol:'IX0001',price:20000,quoteTime:now-(stale?240000:0)}},settings:{benchmark:'0050'}},holdingsSync);
  context.healthTest.start();context.tick();return context;
}
const fresh=scenario(false);assert.equal(fresh.refreshes,0);assert.equal(fresh.closed,0,'a healthy combined stream never adds REST polling');
const stale=scenario(true);assert.equal(stale.refreshes,1);assert.equal(stale.closed,1);assert.equal(stale.delayed,true,'a transport heartbeat cannot hide frozen quotes');
const partial=scenario(true,false);assert.equal(partial.closed,1,'stalled streams must recover before the first holdingsSync marker too');assert.equal(partial.refreshes,1);
stale.healthTest.get().quoteCache['0050']={price:110,quoteTime:now+8*3600000};
stale.healthTest.accept('0050',{symbol:'0050',price:105,quoteTime:now});
assert.equal(stale.healthTest.get().quoteCache['0050'].quoteTime,now,'valid incoming data replaces an invalid future cache entry');
console.log('PASS: frozen-stream recovery, no extra healthy-stream polling and future-cache repair');
