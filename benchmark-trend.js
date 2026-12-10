(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./risk-engine'));else root.BenchmarkTrend=factory(root.IndexRisk);})(typeof globalThis!=='undefined'?globalThis:this,function(IndexRisk){
'use strict';
const MODES=['off','ma120Core','ma120Base','combinedCore','combinedBase','combinedHalf'];
function linkPrices(input,actions){
 const rows=[...input].sort((a,b)=>a.date.localeCompare(b.date)),events=new Map();
 for(const e of actions){
  if(!IndexRisk.validDate(e.date)||!Number.isFinite(e.reference)||e.reference<=0||events.has(e.date))throw Error('0050企業行動資料無法確認');
  events.set(e.date,e);
 }
 let scale=1,previous=null;
 const connected=rows.map(r=>{
  if(!IndexRisk.validDate(r.date)||!Number.isFinite(r.close)||r.close<=0)throw Error('0050日線資料無法確認');
  const event=events.get(r.date);
  if(event&&previous!=null)scale*=previous/event.reference;
  if(previous!=null&&!event&&Math.abs(r.close/previous-1)>.25)throw Error('0050價格有未確認的大幅跳動，暫停均線訊號');
  previous=r.close;return {date:r.date,rawClose:r.close,close:r.close*scale};
 });
 return connected.map(r=>({...r,close:r.close/scale}));
}
function calculate(input){
 const seen=new Map();
 for(const r of input||[]){
  if(!IndexRisk.validDate(r?.date)||!Number.isFinite(r.close)||r.close<=0)throw Error('0050日線資料無法確認');
  if(seen.has(r.date)&&seen.get(r.date)!==r.close)throw Error('0050同日日線衝突');
  seen.set(r.date,r.close);
 }
 const rows=[...seen].sort((a,b)=>a[0].localeCompare(b[0]));
 return rows.map(([date,close],i)=>{const ma120=i>=119?rows.slice(i-119,i+1).reduce((a,r)=>a+r[1],0)/120:null;return {date,close,ma120,above:ma120==null?null:close>ma120,observations:i+1};});
}
function ceiling(signal,baseline,mode,existing){
 if(!MODES.includes(mode)||mode==='off')return existing;
 if(!signal||signal.above==null||!Number.isFinite(signal.ma120)||signal.ma120<=0)throw Error('0050 MA120尚未齊備');
 const cap=mode.endsWith('Core')?Math.min(baseline,1):baseline;
 const market=signal.above?cap:mode==='combinedHalf'?baseline*.5:0;
 return Math.round((mode.startsWith('combined')?Math.min(existing,market):market)*100)/100;
}
function decorate(rows,benchmark,baseline=1.3){
 const byDate=new Map(calculate(benchmark).map(r=>[r.date,r]));
 return rows.map(r=>{
  const market=byDate.get(r.date),targets={...r.targets};
  for(const mode of MODES.slice(1))targets[mode]=market?.above==null?null:baseline>0?ceiling(market,baseline,mode,baseline*r.targets.recoveryHeat)/baseline:0;
  return {...r,benchmark:market||null,targets};
 });
}
function combine(advice,{signal,mode='off',baseline,current,execution,daysSinceApplied,sourceReady=true}={}){
 if(mode==='off')return {...advice,benchmark:{enabled:false}};
 const ready=sourceReady&&signal?.date===advice.date&&signal.above!=null&&Number.isFinite(signal.ma120);
 if(!ready)return {...advice,canApply:false,benchmark:{enabled:true,ready:false,mode,date:signal?.date||null},reasons:[...advice.reasons,'0050 MA120資料不足或與加權指數日期不同，暫停採用']};
 const target=ceiling(signal,baseline,mode,advice.ceiling);
 return {...advice,ceiling:target,multiplier:baseline>0?target/baseline:0,
  benchmark:{enabled:true,ready:true,mode,...signal},
  reasons:[...(mode.startsWith('combined')?advice.reasons:[]),`0050 ${signal.above?'高於':'不高於'} MA120；${mode.startsWith('combined')?'與原規則取較低上限':'採均線曝險上限'}`]};
}
return {calculate,ceiling,decorate,combine,linkPrices,MODES};
});
