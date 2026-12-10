'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const report=JSON.parse(fs.readFileSync(require.resolve('../overheat-report.json'),'utf8'));
const context={window:{dispatchEvent(){}},Event:class{},fetch:async()=>({ok:true,json:async()=>report})};
vm.createContext(context);vm.runInContext(fs.readFileSync(require.resolve('../overheat-ui'),'utf8'),context);
(async()=>{
 await new Promise(resolve=>setImmediate(resolve));
 for(const mode of ['signal','unknown'])assert.match(context.window.ExposureOverheatUI.comparison(mode),/未涵蓋/,'new execution modes cannot index nonexistent old report metrics');
 for(const mode of ['gradual','fastDown'])assert.match(context.window.ExposureOverheatUI.comparison(mode),/後段/);
 const policy=require('../risk-policy'),rows=policy.decorate(require('../risk-engine').calculate(Array.from({length:240},(_,i)=>({date:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),close:100+i*.1,high:101+i*.1,low:99+i*.1}))));
 const last=rows.at(-1),advice=policy.recommendation(rows,1.3,1.3,'recovery','signal',10,true,{mode:'ma120Core',signal:{date:last.date,close:90,ma120:100,above:false}});
 assert.match(context.window.ExposureOverheatUI.render(advice,1.3,last),/僅供觀察/,'independent MA mode must not claim other defense signals were applied');
 const ui=fs.readFileSync(require.resolve('../index-signals-ui'),'utf8'),start=ui.indexOf('  function adviceFor(rows){'),end=ui.indexOf('  function benchmarkReading',start);
 const live={config:{baseline:1.3,execution:'fastDown'},RiskPolicy:policy,MarketQuotes:{tradingDaysSince:()=>10},window:{exposureRiskBridge:{getTarget:()=>1.6,getReachability:()=>({min:1.5,max:2,canReach:false})}}};
 vm.createContext(live);vm.runInContext(ui.slice(start,end)+';globalThis.readAdvice=adviceFor;',live);
 assert.equal(live.readAdvice(rows).advice.canApply,false,'the default also blocks an unreachable Beta, even with MA observation-only');
 live.window.exposureRiskBridge.getReachability=()=>({min:0,max:2,canReach:true});assert.equal(live.readAdvice(rows).advice.canApply,true);
 console.log('PASS: new-mode report compatibility and independent MA120 diagnostic labels');
})().catch(e=>{console.error(e);process.exitCode=1});
