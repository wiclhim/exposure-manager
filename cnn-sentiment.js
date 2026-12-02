(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CnnSentiment=api;})(typeof globalThis!=='undefined'?globalThis:this,()=>{
  'use strict';
  const URL='https://production.dataviz.cnn.io/index/fearandgreed/graphdata';
  const RATINGS={'extreme fear':'極度恐懼',fear:'恐懼',neutral:'中性',greed:'貪婪','extreme greed':'極度貪婪'};
  const FEAR_LAYERS=Object.freeze([
    {id:'extreme-fear',label:'極度恐懼',min:0,max:25,range:'0–<25'},
    {id:'fear',label:'恐懼',min:25,max:45,range:'25–<45'},
    {id:'neutral',label:'中性',min:45,max:55,range:'45–<55'},
    {id:'greed',label:'貪婪',min:55,max:75,range:'55–<75'},
    {id:'extreme-greed',label:'極度貪婪',min:75,max:100,range:'75–100'}
  ].map(Object.freeze));
  function fearLayer(value){
    if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100)return null;
    return FEAR_LAYERS.find(layer=>value<layer.max)||FEAR_LAYERS.at(-1);
  }
  function timestamp(value,now=Date.now()){
    const time=typeof value==='number'?value:typeof value==='string'?Date.parse(value):NaN;
    return Number.isFinite(time)&&time>0&&time<=now+300000?time:null;
  }
  function dateOf(time){
    // CNN encodes daily date labels at UTC midnight. Converting those labels
    // to New York time incorrectly turns Monday observations into Sunday.
    // Source update times are still formatted separately in both timezones.
    return new Date(time).toISOString().slice(0,10);
  }
  function number(value){return typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100;}
  function observation(row,now){
    const time=timestamp(row?.time,now);
    if(!time||!number(row?.value))return null;
    const rating=typeof row.rating==='string'?row.rating.toLowerCase().trim():'';
    return {time,value:row.value,rating:Object.hasOwn(RATINGS,rating)?rating:null};
  }
  function history(rows,now){
    const days=new Map();
    for(const row of Array.isArray(rows)?rows:[]){
      const time=timestamp(row?.time??row?.x,now),value=row?.value??row?.y;
      if(!time||!number(value))continue;
      const date=dateOf(time),previous=days.get(date);
      if(!previous||time>=previous.time)days.set(date,{date,time,value});
    }
    return [...days.values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(-2000);
  }
  function merge(...bundles){
    const now=Date.now(),fearRows=[],putRows=[];let fear=null,putCall=null,fetchedAt=0;
    for(const bundle of bundles){
      if(bundle?.version!==1)continue;
      const nextFear=observation(bundle.fear,now),nextPut=observation(bundle.putCall,now);
      if(nextFear&&(!fear||nextFear.time>=fear.time))fear=nextFear;
      if(nextPut&&(!putCall||nextPut.time>=putCall.time))putCall=nextPut;
      fearRows.push(...history(bundle.fearHistory,now));putRows.push(...history(bundle.putCallHistory,now));
      fetchedAt=Math.max(fetchedAt,timestamp(bundle.fetchedAt,now)||0);
    }
    if(fear)fearRows.push(fear);if(putCall)putRows.push(putCall);
    const fearHistory=history(fearRows,now),putCallHistory=history(putRows,now);
    if(!fear&&!putCall&&!fearHistory.length&&!putCallHistory.length)return null;
    return {version:1,source:'CNN',fetchedAt,fear,putCall,fearHistory,putCallHistory};
  }
  function normalize(body,now=Date.now()){
    const fear=observation({time:body?.fear_and_greed?.timestamp,value:body?.fear_and_greed?.score,rating:body?.fear_and_greed?.rating},now);
    const fearHistory=history(body?.fear_and_greed_historical?.data,now);
    const putCallHistory=history(body?.put_call_options?.data,now);
    const putTime=timestamp(body?.put_call_options?.timestamp,now);
    const lastPut=putCallHistory.filter(row=>row.time<=(putTime??0)).at(-1);
    // The component's score is 0–100 sentiment; only data[].y is the put/call ratio.
    const putCall=observation({time:putTime,value:lastPut?.value,rating:body?.put_call_options?.rating},now);
    if(!fear||!putCall||fearHistory.length<2||putCallHistory.length<2)throw new Error('CNN 指標資料不完整');
    return merge({version:1,fetchedAt:now,fear,putCall,fearHistory,putCallHistory});
  }
  function view(bundle,range=60){
    const fear=bundle?.fearHistory||[],put=bundle?.putCallHistory||[];
    let dates=[...new Set([...fear,...put].map(row=>row.date))].sort();
    if(dates.length){
      const start=new Date(dates.at(-1)+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-364);
      dates=dates.filter(date=>date>=start.toISOString().slice(0,10));
    }
    if(range!==252)dates=dates.slice(-range);
    const f=new Map(fear.map(row=>[row.date,row.value])),p=new Map(put.map(row=>[row.date,row.value]));
    return {dates,fear:dates.map(date=>f.get(date)??null),putCall:dates.map(date=>p.get(date)??null)};
  }
  return {URL,normalize,merge,view,dateOf,FEAR_LAYERS,fearLayer,ratingLabel:rating=>RATINGS[rating]||'分區未提供'};
});
