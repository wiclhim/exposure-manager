(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.StockFlowData=api;
})(typeof globalThis!=='undefined'?globalThis:this,()=>{
  'use strict';
  const symbol=value=>typeof value==='string'&&/^\d{4,6}[A-Z]?$/.test(value);
  const threshold=value=>typeof value==='number'&&Number.isFinite(value)&&value>=10000&&value<=1e9;
  function normalize(value,now=Date.now()){
    if(!value||value.version!==1||!symbol(value.symbol)||!threshold(value.threshold))return null;
    if(typeof value.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value.date))return null;
    const day=Date.parse(value.date+'T00:00:00+08:00');
    if(!Number.isFinite(day)||new Date(day+8*3600000).toISOString().slice(0,10)!==value.date||day>now)return null;
    if(!['waiting','loading','ready','partial','limit','unavailable'].includes(value.status))return null;
    if(typeof value.epoch!=='string'||!/^[a-f0-9]{32}$/.test(value.epoch))return null;
    if(![value.generation,value.revision].every(n=>Number.isSafeInteger(n)&&n>=0)||!Array.isArray(value.bars)||value.bars.length>271)return null;
    const bars=[],seen=new Set();
    for(const row of value.bars){
      if(!Array.isArray(row)||row.length!==8||!row.every(n=>typeof n==='number'&&Number.isFinite(n)))return null;
      if(!Number.isInteger(row[0])||row[0]<540||row[0]>810||seen.has(row[0])||row[1]<=0||row.slice(2).some(n=>!Number.isSafeInteger(n)||n<0))return null;
      if(row[2]!==row.slice(3).reduce((a,b)=>a+b,0))return null;
      seen.add(row[0]);bars.push([...row]);
    }
    const quoteTime=value.quoteTime;
    if(quoteTime!=null&&(!Number.isFinite(quoteTime)||quoteTime<day||quoteTime>=day+86400000||quoteTime>now+300000))return null;
    return {version:1,symbol:value.symbol,date:value.date,threshold:value.threshold,epoch:value.epoch,
      generation:value.generation,revision:value.revision,complete:value.complete===true,status:value.status,
      quoteTime:quoteTime??null,replace:value.replace!==false,bars:bars.sort((a,b)=>a[0]-b[0])};
  }
  function merge(previous,incoming,now=Date.now()){
    const next=normalize(incoming,now),old=normalize(previous,now);
    if(!next)return old;
    if(!old)return next.replace?next:null;
    if(next.symbol!==old.symbol||next.date<old.date)return old;
    const same=['symbol','date','threshold','epoch','generation'].every(key=>next[key]===old[key]);
    if(same&&next.revision<old.revision)return old;
    if(!next.replace&&!same)return old;
    if(next.replace){
      if(!next.bars.length&&old.bars.length&&next.date===old.date&&next.threshold===old.threshold&&next.status!=='ready')return {...next,bars:old.bars,quoteTime:old.quoteTime,complete:false};
      return next;
    }
    const bars=new Map(old.bars.map(row=>[row[0],row]));
    next.bars.forEach(row=>bars.set(row[0],row));
    return {...next,replace:true,bars:[...bars.values()].sort((a,b)=>a[0]-b[0])};
  }
  function history(...sources){
    const output={};
    for(const source of sources){
      if(!source||typeof source!=='object'||Array.isArray(source))continue;
      for(const [code,value] of Object.entries(source).slice(0,100)){
        if(!symbol(code)||value?.symbol!==code)continue;
        const next=normalize(value),old=output[code];
        if(next&&next.replace&&(!old||next.date>old.date||next.date===old.date&&(next.quoteTime||0)>=(old.quoteTime||0)))output[code]=next;
      }
    }
    return output;
  }
  function thresholds(source){
    const output={};
    if(source&&typeof source==='object')for(const [code,value]of Object.entries(source).slice(0,100))if(symbol(code)&&threshold(value))output[code]=value;
    return output;
  }
  return {symbol,threshold,normalize,merge,history,thresholds};
});
