'use strict';
const crypto=require('node:crypto');
const benchmarkHistory=require('./benchmark-history');
const {validDate}=require('../risk-engine');
const {calculate,linkPrices}=require('../benchmark-trend');
let cached=null;
function day(value){
 const normalized=String(value).replace(/[年月]/g,'/').replace(/日$/,'');
 const m=/^(\d{2,4})\/(\d{1,2})\/(\d{1,2})$/.exec(normalized);
 const result=m?[Number(m[1])<1911?Number(m[1])+1911:Number(m[1]),m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-'):normalized;
 if(!validDate(result))throw Error('0050企業行動日期無法確認');return result;
}
function number(value){const s=String(value).replaceAll(',','').trim();if(!/^\d+(\.\d+)?$/.test(s))throw Error('0050企業行動參考價無法確認');return Number(s);}
async function readJson(url){
 for(let attempt=0;attempt<2;attempt++){
  try{
   const response=await fetch(url,{signal:AbortSignal.timeout(8000)});
   if(!response.ok){const e=Error('0050企業行動來源暫不可用');e.retryable=[500,502,503,504].includes(response.status);throw e;}
   const text=await response.text();if(text.length>8*1024*1024)throw Error('0050企業行動回應過大');
   const body=JSON.parse(text);if(String(body.stat).toLowerCase()!=='ok'||!Array.isArray(body.data))throw Error('0050企業行動資料無法確認');
   return {body,source:{url,sha256:crypto.createHash('sha256').update(text).digest('hex')}};
  }catch(error){
   if(attempt===1||!error.retryable&&!['TimeoutError','AbortError'].includes(error.name))throw error;
   await new Promise(resolve=>setTimeout(resolve,500));
  }
 }
}
async function actions(from,to){
 const jobs=[];
 for(let year=Number(from.slice(0,4));year<=Number(to.slice(0,4));year++){
  const params=new URLSearchParams({startDate:Math.max(Number(from.replaceAll('-','')),year*10000+101).toString(),endDate:Math.min(Number(to.replaceAll('-','')),year*10000+1231).toString(),response:'json'});
  jobs.push({kind:'dividend',url:'https://www.twse.com.tw/rwd/zh/exRight/TWT49U?'+params});
 }
 jobs.push({kind:'split',url:'https://www.twse.com.tw/rwd/zh/split/TWTCAU?'+new URLSearchParams({startDate:from.replaceAll('-',''),endDate:to.replaceAll('-',''),response:'json'})});
 const responses=await Promise.all(jobs.map(async job=>({...job,...await readJson(job.url)})));const events=[];
 for(const r of responses){
  const expected=r.kind==='dividend'?['資料日期','股票代號','除權息參考價']:['恢復買賣日期','ETF代號','恢復買賣參考價'];
  if(r.body.fields?.[0]!==expected[0]||r.body.fields?.[1]!==expected[1]||r.body.fields?.[r.kind==='split'?5:4]!==expected[2])throw Error('0050企業行動欄位無法確認');
  for(const row of r.body.data){
   if(String(row[1]).trim()!=='0050')continue;
   const date=day(row[0]);if(date<from||date>to)continue;
   if(r.kind==='dividend'&&row[6]!=='息')throw Error('0050非現金除權資料待核對');
   events.push({date,reference:number(row[r.kind==='split'?5:4]),kind:r.kind});
  }
 }
 return {events,sources:responses.map(r=>r.source)};
}
async function load(){
 const now=new Date(),taipei=new Date(now.getTime()+8*3600000),key=taipei.toISOString().slice(0,10)+':'+(taipei.getUTCHours()*60+taipei.getUTCMinutes()>=825);
 if(cached?.key===key&&Date.now()-cached.at<cached.ttl)return cached.data;
 const end=new Date(taipei);if(end.getUTCHours()*60+end.getUTCMinutes()<825)end.setUTCDate(end.getUTCDate()-1);
 const start=new Date(end);start.setUTCDate(start.getUTCDate()-364);const from=start.toISOString().slice(0,10),to=end.toISOString().slice(0,10);
 const history=async()=>{
  let result,status;
  await benchmarkHistory({method:'GET',query:{symbol:'0050'}},{setHeader(){},status(code){status=code;return this},json(body){result=body;return this}});
  if(status!==200||!Array.isArray(result?.data))throw Error(result?.error||'0050日線尚未齊備');
  return result;
 };
 const [prices,adjustments]=await Promise.allSettled([history(),actions(from,to)]);
 if(prices.status!=='fulfilled'){console.warn('beta-benchmark-failure',{stage:'daily_prices',kind:prices.reason?.name});throw prices.reason;}
 if(adjustments.status!=='fulfilled'){console.warn('beta-benchmark-failure',{stage:'corporate_actions',kind:adjustments.reason?.name});throw Error('0050官方企業行動資料暫不可用，稍後重試');}
 const result=prices.value,corporate=adjustments.value;
 if(result.from!==from||result.to!==to)throw Error('0050收盤查詢日期已切換，稍後重試');
 const linked=linkPrices(result.data,corporate.events),data=calculate(linked).map((r,i)=>({...r,rawClose:linked[i].rawClose}));
 if(!data.at(-1)?.ma120)throw Error('0050 MA120暖機不足120筆');
 const output={symbol:'0050',adjusted:true,basis:'企業行動參考價銜接，均線換算至最新收盤價格基準',source:'證交所收盤與官方企業行動',
  from:result.from,to:result.to,coveredThrough:result.coveredThrough,fetchedAt:now.toISOString(),adjustmentSources:corporate.sources,data};
 cached={key,at:Date.now(),ttl:data.at(-1).date===result.to?3600000:300000,data:output};return output;
}
module.exports=async function(req,res){
 if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
 try{const data=await load();res.setHeader('Cache-Control','s-maxage=300, stale-while-revalidate=300');return res.status(200).json(data);}
 catch(error){res.setHeader('Cache-Control','no-store');return res.status(502).json({error:error.message});}
};
