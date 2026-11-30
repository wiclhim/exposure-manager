'use strict';
const {validDate}=require('./risk-engine');
const SOURCE='https://api.finmindtrade.com/api/v4/data';

function normalize(body,today){
  if(body?.status!==200||!Array.isArray(body.data))throw new Error('FinMind 融資備援暫不可用');
  const seen=new Set();
  const rows=body.data.filter(row=>row?.name==='MarginPurchaseMoney').map(row=>{
    if(!validDate(row.date)||row.date>today||seen.has(row.date)||!Number.isFinite(row.TodayBalance)||row.TodayBalance<0)throw new Error('FinMind 融資備援資料格式異常');
    seen.add(row.date);
    // FinMind money is TWD; TWSE's marginAmt uses TWD thousands.
    return {date:row.date.replaceAll('-',''),marginAmt:row.TodayBalance/1000};
  }).sort((a,b)=>a.date.localeCompare(b.date));
  if(rows.length<2)throw new Error('FinMind 融資備援資料不足');
  const latest=rows.at(-1).date;
  const first=new Date(latest.replace(/^(....)(..)(..)$/,'$1-$2-$3')+'T00:00:00Z');
  first.setUTCDate(first.getUTCDate()-364);
  const from=first.toISOString().slice(0,10),rawFrom=from.replaceAll('-','');
  const index=rows.findIndex(row=>row.date>=rawFrom);
  return {body:{stat:'OK',data:rows.slice(Math.max(0,index-1))},from,
    yearSessions:rows.filter(row=>row.date>=rawFrom).length,
    historyIncomplete:rows[0].date>rawFrom,balanceSource:'FinMind'};
}
async function load(){
  const now=new Date(Date.now()+8*3600000),today=now.toISOString().slice(0,10);
  const start=new Date(now);start.setUTCDate(start.getUTCDate()-400);
  const params=new URLSearchParams({dataset:'TaiwanStockTotalMarginPurchaseShortSale',start_date:start.toISOString().slice(0,10),end_date:today});
  const response=await fetch(SOURCE+'?'+params,{signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw new Error('FinMind 融資備援連線失敗');
  return normalize(await response.json(),today);
}
module.exports={normalize,load};
