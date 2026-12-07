'use strict';
const {validDate}=require('../risk-engine');
const monthCache=new Map();
const SOURCE='臺灣證券交易所收盤日線';

function parseRow(row){
  const match=/^(\d{2,3})\/(\d{2})\/(\d{2})$/.exec(row?.[0]);
  if(!match)return null;
  const date=[Number(match[1])+1911,match[2],match[3]].join('-');
  const [high,low,close]=[row[4],row[5],row[6]].map(value=>Number(String(value).replaceAll(',','')));
  return validDate(date)&&[high,low,close].every(value=>Number.isFinite(value)&&value>0)&&low<=close&&close<=high?{date,close}:null;
}

async function readMonth(symbol,month,currentMonth){
  const key=symbol+':'+month;
  const cached=monthCache.get(key);
  if(month!==currentMonth&&cached&&Date.now()-cached.at<3600000)return cached.rows;
  const query=new URLSearchParams({response:'json',stockNo:symbol,date:month.replace('-','')+'01'});
  const response=await fetch('https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?'+query,{signal:AbortSignal.timeout(4500)});
  if(!response.ok)throw Error('證交所收盤資料暫時無法取得');
  const body=await response.json();
  if(body.stat!=='OK'||!Array.isArray(body.data)){
    if(/沒有符合條件|查無資料/.test(String(body.stat)))return [];
    throw Error('證交所收盤資料暫時無法取得');
  }
  if(body.fields?.[0]!=='日期'||body.fields?.[4]!=='最高價'||body.fields?.[5]!=='最低價'||body.fields?.[6]!=='收盤價')throw Error('證交所日線欄位無法確認');
  const rows=body.data.map(parseRow).filter(Boolean);
  if(rows.length!==body.data.length||rows.some(row=>!row.date.startsWith(month+'-')))throw Error('證交所日線資料無法確認');
  if(month!==currentMonth){
    monthCache.set(key,{rows,at:Date.now()});
    if(monthCache.size>104)monthCache.delete(monthCache.keys().next().value);
  }
  return rows;
}

module.exports=async function handler(req,res){
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
  const symbol=req.query?.symbol||'0050',after=req.query?.after;
  if(typeof symbol!=='string'||!/^\d{4,6}[A-Z]?$/.test(symbol)||after!==undefined&&!validDate(after))return res.status(400).json({error:'股票代號或日線日期格式錯誤'});
  const now=new Date(),taipei=new Date(now.getTime()+8*3600000),today=taipei.toISOString().slice(0,10);
  const end=new Date(taipei);
  if(end.getUTCHours()*60+end.getUTCMinutes()<13*60+45)end.setUTCDate(end.getUTCDate()-1);
  const to=end.toISOString().slice(0,10),start=new Date(end);start.setUTCDate(start.getUTCDate()-364);
  const from=start.toISOString().slice(0,10),first=after&&after>from?after:from,months=[];
  if(!after||after<to)for(const cursor=new Date(first.slice(0,7)+'-01T00:00:00Z');cursor<=end;cursor.setUTCMonth(cursor.getUTCMonth()+1))months.push(cursor.toISOString().slice(0,7));
  try{
    // Four bounded workers keep a first-year fill below the function timeout.
    const batches=new Array(months.length);let next=0,failure;
    await Promise.all(Array.from({length:Math.min(4,months.length)},async()=>{
      while(next<months.length&&!failure){
        const index=next++;
        try{batches[index]=await readMonth(symbol,months[index],today.slice(0,7));}catch(error){failure=error;}
      }
    }));
    if(failure)throw failure;
    const data=batches.flat().filter(row=>row.date>=from&&row.date<=to&&(!after||row.date>after)).sort((a,b)=>a.date.localeCompare(b.date));
    if(!after&&!data.length)throw Error('尚無可核對的證交所日線');
    const hasTodayClose=data.some(row=>row.date===today);
    const previous=new Date(taipei);previous.setUTCDate(previous.getUTCDate()-1);
    const coveredThrough=hasTodayClose?today:[to,previous.toISOString().slice(0,10)].sort()[0];
    res.setHeader('Cache-Control',hasTodayClose?'s-maxage=3600, stale-while-revalidate=3600':'s-maxage=300, stale-while-revalidate=300');
    return res.status(200).json({symbol,source:SOURCE,adjusted:false,from,to,coveredThrough,fetchedAt:now.toISOString(),data});
  }catch(error){
    res.setHeader('Cache-Control','no-store');
    return res.status(502).json({error:error.name==='TimeoutError'?'證交所收盤資料查詢逾時':error.message});
  }
};
