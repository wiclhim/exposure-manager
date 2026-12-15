(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.StockFlowData=api;
})(typeof globalThis!=='undefined'?globalThis:this,()=>{
  'use strict';
  const symbol=value=>typeof value==='string'&&/^\d{4,6}[A-Z]?$/.test(value);
  const threshold=value=>typeof value==='number'&&Number.isFinite(value)&&value>=10000&&value<=1e9;
  const mode=value=>value?.version===2?'xq':'amount';
  const ruleKey=value=>mode(value)==='xq'?'xq:'+value.openingPrice+':'+JSON.stringify(value.limits):'amount:'+value?.threshold;
  const matches=(value,selected,amount)=>!!value&&mode(value)===selected&&(selected==='xq'||value.threshold===amount);
  function normalize(value,now=Date.now()){
    if(!value||![1,2].includes(value.version)||!symbol(value.symbol))return null;
    if(value.version===1&&!threshold(value.threshold))return null;
    if(value.version===2){
      if(value.mode!=='xq'||value.threshold!==null)return null;
      if(value.openingPrice===null){if(value.limits!==null||value.status!=='opening_pending')return null;}
      else if(!Number.isFinite(value.openingPrice)||value.openingPrice<=0||!value.limits||
        !['medium','large','extra'].every(key=>Number.isSafeInteger(value.limits[key])&&value.limits[key]>0)||
        !(value.limits.medium<value.limits.large&&value.limits.large<value.limits.extra))return null;
    }
    if(typeof value.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value.date))return null;
    const day=Date.parse(value.date+'T00:00:00+08:00');
    if(!Number.isFinite(day)||new Date(day+8*3600000).toISOString().slice(0,10)!==value.date||day>now)return null;
    if(!['waiting','loading','ready','partial','limit','unavailable','opening_pending'].includes(value.status))return null;
    if(typeof value.epoch!=='string'||!/^[a-f0-9]{32}$/.test(value.epoch))return null;
    if(![value.generation,value.revision].every(n=>Number.isSafeInteger(n)&&n>=0)||!Array.isArray(value.bars)||value.bars.length>271)return null;
    const bars=[],seen=new Set();
    for(const row of value.bars){
      if(!Array.isArray(row)||row.length!==(value.version===2?11:8)||!row.every(n=>typeof n==='number'&&Number.isFinite(n)))return null;
      if(!Number.isInteger(row[0])||row[0]<540||row[0]>810||seen.has(row[0])||row[1]<=0||row.slice(2).some(n=>!Number.isSafeInteger(n)||n<0))return null;
      if(row[2]!==row.slice(3).reduce((a,b)=>a+b,0))return null;
      seen.add(row[0]);bars.push([...row]);
    }
    const quoteTime=value.quoteTime;
    if(quoteTime!=null&&(!Number.isFinite(quoteTime)||quoteTime<day||quoteTime>=day+86400000||quoteTime>now+300000))return null;
    let turnover;
    if(value.version===2&&value.turnover!==undefined){
      if(!value.turnover||typeof value.turnover!=='object'||Array.isArray(value.turnover))return null;
      turnover={};
      for(const [minute,amount]of Object.entries(value.turnover)){
        if(!/^\d{3}$/.test(minute)||!seen.has(Number(minute))||!Number.isSafeInteger(amount)||amount<0)return null;
        const volume=bars.find(row=>row[0]===Number(minute))[2];
        if((volume>0)!==(amount>0))return null;
        turnover[minute]=amount;
      }
    }
    return {version:value.version,symbol:value.symbol,date:value.date,threshold:value.threshold,epoch:value.epoch,
      generation:value.generation,revision:value.revision,complete:value.complete===true,status:value.status,
      quoteTime:quoteTime??null,replace:value.replace!==false,bars:bars.sort((a,b)=>a[0]-b[0]),
      ...(turnover?{turnover}:{}),
      ...(value.version===2&&['loading','waiting','partial','limit','unavailable'].includes(value.historyStatus)?{historyStatus:value.historyStatus}:{}),
      ...(value.version===2?{mode:'xq',openingPrice:value.openingPrice,limits:value.limits?{medium:value.limits.medium,large:value.limits.large,extra:value.limits.extra}:null,periodic:value.periodic===true,dispositionKnown:value.dispositionKnown===true}:{})};
  }
  function merge(previous,incoming,now=Date.now()){
    const next=normalize(incoming,now),old=normalize(previous,now);
    if(!next)return old;
    if(!old)return next.replace?next:null;
    if(next.symbol!==old.symbol||next.date<old.date)return old;
    const same=['symbol','date','epoch','generation'].every(key=>next[key]===old[key])&&ruleKey(next)===ruleKey(old);
    if(same&&next.revision<old.revision)return old;
    if(!next.replace&&!same)return old;
    if(next.replace){
      // A reconnect can report an unknown opening before history arrives.
      // Keep today's XQ snapshot intact, without assigning it to a new generation.
      if(old.version===2&&next.version===2&&old.date===next.date&&old.bars.length&&old.limits&&!next.limits&&!next.bars.length){
        return {...old,complete:false,status:'partial',historyStatus:next.historyStatus||'loading'};
      }
      if(!next.bars.length&&old.bars.length&&next.date===old.date&&ruleKey(next)===ruleKey(old)&&next.status!=='ready')return {...next,bars:old.bars,...(old.turnover?{turnover:old.turnover}:{}),quoteTime:old.quoteTime,complete:false};
      return next;
    }
    const bars=new Map(old.bars.map(row=>[row[0],row]));
    const turnover={...old.turnover};
    next.bars.forEach(row=>{if(next.turnover?.[row[0]]!==undefined)turnover[row[0]]=next.turnover[row[0]];else delete turnover[row[0]];});
    next.bars.forEach(row=>bars.set(row[0],row));
    return {...next,...(Object.keys(turnover).length?{turnover}:{}),replace:true,bars:[...bars.values()].sort((a,b)=>a[0]-b[0])};
  }
  function averages(value){
    const rows=value?.bars;
    if(!rows?.length||!value.turnover||rows.some(row=>!Object.hasOwn(value.turnover,row[0])))return [];
    let amount=0,volume=0;
    const output=[];
    for(const row of rows){
      amount+=value.turnover[row[0]];volume+=row[2];
      if(!Number.isSafeInteger(amount)||!Number.isSafeInteger(volume)||volume<=0)return [];
      output.push(amount/100/1000/volume);
    }
    return output;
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
  return {symbol,threshold,normalize,merge,history,thresholds,mode,matches,averages};
});
