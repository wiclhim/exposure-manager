'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
function harness({badFields=false,unavailable=false}={}){
 let calls=0;const rows=Array.from({length:240},(_,i)=>({date:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),close:100+i*.1}));
 class Clock extends Date{constructor(...args){super(...(args.length?args:['2026-12-10T23:00:00Z']));}static now(){return Date.parse('2026-12-10T23:00:00Z');}}
 const context={module:{exports:{}},Date:Clock,URLSearchParams,AbortSignal,setTimeout,console,
  require:name=>name==='./benchmark-history'?async(req,res)=>res.status(200).json({from:'2025-12-11',to:'2026-12-10',coveredThrough:'2026-12-10',data:rows}):require(name.startsWith('../')?name:name),
  fetch:async url=>{calls++;const split=url.includes('TWTCAU');return {ok:!unavailable,text:async()=>JSON.stringify({stat:'OK',fields:badFields?[]:split?['恢復買賣日期','ETF代號','名稱','分割(反分割)','停止買賣前收盤價格','恢復買賣參考價']:['資料日期','股票代號','股票名稱','除權息前收盤價','除權息參考價','權值+息值','權/息'],data:[]})};}};
 vm.createContext(context);vm.runInContext(fs.readFileSync(require.resolve('../api/beta-benchmark'),'utf8'),context);
 return {get calls(){return calls},async get(method='GET'){let status,body;await context.module.exports({method},{setHeader(){},status(code){status=code;return this},json(value){body=value;return this}});return {status,body};}};
}
(async()=>{
 const h=harness(),r=await h.get();assert.equal(r.status,200);assert.equal(r.body.adjusted,true);assert.equal(r.body.data.length,240);assert(r.body.data.at(-1).ma120>0);assert.equal(h.calls,3);
 const bad=harness({badFields:true});assert.equal((await bad.get()).status,502,'schema changes never silently discard actions');
 const down=harness({unavailable:true});assert.equal((await down.get()).status,502,'unknown corporate actions cannot yield a valid trading signal');
 const method=harness();assert.equal((await method.get('POST')).status,405);assert.equal(method.calls,0);
 console.log('PASS: MA120 official-source schema, bounded corporate action requests, unavailable-source gate and read-only API');
})().catch(e=>{console.error(e);process.exitCode=1});
