(()=>{
'use strict';
const KEY='exposureBenchmarkTrend.v1';let saved=null,loading=false,lastAttempt=0,failed='';
function normalize(value){
 if(value?.symbol!=='0050'||value.adjusted!==true||!Array.isArray(value.data)||value.data.length<120||value.data.length>400||!IndexRisk.validDate(value.coveredThrough))return null;
 try{return {...value,data:BenchmarkTrend.calculate(value.data)};}catch{return null;}
}
try{saved=normalize(JSON.parse(localStorage.getItem(KEY)||'null'));}catch{}
function read(date){
 const latest=saved?.data.at(-1),signal=date?saved?.data.find(r=>r.date===date):latest;
 return {signal:signal||null,sourceReady:!!saved,latestDate:latest?.date||null,source:saved?.source||'',loading,error:failed};
}
async function refresh(force=false){
 if(loading||document.hidden||!force&&Date.now()-lastAttempt<300000)return;
 if(!force&&saved?.data.at(-1)?.date>=MarketQuotes.expectedClosingDay())return;
 loading=true;lastAttempt=Date.now();failed='';
 window.dispatchEvent(new Event('exposure-ma120-updated'));
 try{
  const response=await fetch('/api/beta-benchmark'),body=await response.json(),valid=normalize(body);
  if(!response.ok||!valid)throw Error(body.error||'0050均線資料無法確認');
  if(!saved||valid.data.at(-1).date>=saved.data.at(-1).date){saved=valid;localStorage.setItem(KEY,JSON.stringify(saved));}
 }catch(error){failed=error.message||'0050均線更新失敗';}
 finally{loading=false;window.dispatchEvent(new Event('exposure-ma120-updated'));}
}
window.exposureBenchmarkTrend={read,refresh};
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
window.addEventListener('online',()=>void refresh(true));setInterval(()=>void refresh(),300000);void refresh();
})();
