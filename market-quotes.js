(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MarketQuotes=api;})(globalThis,()=>{
  'use strict';
  const INDEX='IX0001';
  const VIX='TAIWANVIX';
  const CLOCK_SKEW_MS=5*60*1000;
  const symbol=value=>String(value||'').trim().toUpperCase();
  function securityName(code,...candidates){
    const normalized=symbol(code);
    return candidates.find(value=>typeof value==='string'&&value.trim()&&symbol(value)!==normalized)?.trim()||'';
  }
  const symbols=values=>[...new Set(values.map(symbol).filter(s=>/^[A-Z0-9.-]{1,12}$/.test(s)))];
  const marketSymbols=benchmark=>symbols([symbol(benchmark)||'0050',INDEX,VIX]);
  function privateOrigin(value) {
    try {
      const url = new URL(String(value || '').trim());
      const tailscaleHost = /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/;
      if (url.protocol !== 'https:' || !tailscaleHost.test(url.hostname) || url.port ||
          url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
      return url.origin;
    } catch { return null; }
  }
  function timestamp(value){
    if(!value)return null;
    const n=Number(value);
    const ms=Number.isFinite(n)?(n>1e14?n/1000:n<1e11?n*1000:n):Date.parse(value);
    return Number.isFinite(new Date(ms).getTime())?ms:null;
  }
  function localBatch(quotes, requested){
    const wanted = new Set(requested);
    return (Array.isArray(quotes) ? quotes : []).filter(q =>
      wanted.has(q?.symbol) && Number.isFinite(q.price) && q.price > 0 && timestamp(q.quoteTime));
  }
  function dailyMove(quote,now=Date.now()) {
    if(!Number.isFinite(quote?.price)||quote.price<=0)return null;
    const stamp=timestamp(quote.quoteTime||quote.lastUpdated);
    // Broker timestamps can be a few seconds ahead of a phone's local clock.
    // Keep rejecting implausible future quotes without dropping valid live trades.
    if(!stamp||stamp>now+CLOCK_SKEW_MS)return null;
    const date=new Date(stamp+8*3600000).toISOString().slice(0,10);
    if(quote.date&&quote.date!==date)return null;
    const previousClose=Number.isFinite(quote.previousClose)&&quote.previousClose>0?quote.previousClose:null;
    return {date,previousClose,change:previousClose==null?null:quote.price-previousClose};
  }
  function latestQuote(quotes,now=Date.now()) {
    const valid=quotes.filter(quote=>Number.isFinite(quote?.price)&&quote.price>0&&
      (timestamp(quote.quoteTime||quote.lastUpdated)||0)<=now+CLOCK_SKEW_MS);
    let latest=null;
    for(const quote of valid){
      const time=timestamp(quote.quoteTime||quote.lastUpdated)||0;
      const latestTime=timestamp(latest?.quoteTime||latest?.lastUpdated)||0;
      if(!latest||time>latestTime||(time===latestTime&&dailyMove(quote,now)?.previousClose!=null&&dailyMove(latest,now)?.previousClose==null))latest=quote;
    }
    const move=dailyMove(latest,now);
    if(move&&move.previousClose==null){
      const reference=valid.map(quote=>dailyMove(quote,now)).find(candidate=>candidate?.date===move.date&&candidate.previousClose!=null);
      if(reference)return {...latest,previousClose:reference.previousClose};
    }
    return latest;
  }
  function referenceBatch(quotes,requested,references,cached=[]) {
    const wanted=new Set(requested),result=new Map(localBatch(quotes,requested).map(quote=>[quote.symbol,quote]));
    const refs=new Map((Array.isArray(references)?references:[]).filter(ref=>wanted.has(ref?.symbol)&&Number.isFinite(ref.previousClose)&&ref.previousClose>0).map(ref=>[ref.symbol,ref]));
    const saved=new Map();
    for(const quote of localBatch(cached,requested)){
      saved.set(quote.symbol,latestQuote([quote,saved.get(quote.symbol)]));
    }
    for(const symbol of new Set([...result.keys(),...refs.keys()])){
      const latest=latestQuote([result.get(symbol),saved.get(symbol)]);
      const name=securityName(symbol,result.get(symbol)?.name,latest?.name,saved.get(symbol)?.name);
      const quote=latest&&name?{...latest,name}:latest;
      const move=dailyMove(quote),ref=refs.get(symbol);
      if(result.has(symbol)){
        if(quote)result.set(symbol,quote);else result.delete(symbol);
      }
      if(move&&ref&&move.date===ref.date){
        result.set(symbol,move.previousClose==null?{...quote,previousClose:ref.previousClose}:quote);
      }
    }
    return [...result.values()];
  }
  function shioajiIndexBar(quote, now = Date.now()) {
    if (quote?.source !== '永豐 Shioaji') return null;
    const { price, high, low } = quote;
    if (![price, high, low].every(Number.isFinite) || low <= 0 || price < low || price > high) return null;
    const quoteTime = timestamp(quote.quoteTime);
    if (!quoteTime || quoteTime > now+CLOCK_SKEW_MS) return null;
    const taipei = new Date(quoteTime + 8 * 3600000);
    const date = taipei.toISOString().slice(0, 10);
    if (quote.date !== date) return null;
    // Delayed closing auctions can change the index through 13:33.
    const closed = taipei.getUTCHours() * 60 + taipei.getUTCMinutes() >= 13 * 60 + 33;
    return { date, high, low, close: price, quoteTime, closed };
  }
  function connectionStatus(body,streamReady=false,now=Date.now(),benchmark='0050') {
    const taipei=new Date(now+8*3600000),minute=taipei.getUTCHours()*60+taipei.getUTCMinutes();
    const trading=taipei.getUTCDay()>0&&taipei.getUTCDay()<6&&minute>=543&&minute<810;
    const market=[symbol(benchmark)||'0050',INDEX];
    const incoming=Array.isArray(body.quotes)?body.quotes:[];
    const stale=trading&&market.some(code=>!incoming.some(quote=>quote.symbol===code&&(timestamp(quote.quoteTime)||0)>=now-180000&&timestamp(quote.quoteTime)<=now+CLOCK_SKEW_MS));
    if(body.state==='login_error')return {delayed:true,text:'永豐登入失敗，顯示最後報價'};
    if(body.state==='connecting')return {delayed:true,text:'永豐連線中，顯示最後報價'};
    if(body.state==='reconnecting')return {delayed:true,text:'已連線 · 永豐行情重連中，顯示最後報價'};
    if(body.marketStale||stale)return {delayed:true,text:'已連線 · 永豐報價延遲，顯示最後報價'};
    if(body.closingPending)return {delayed:true,text:'已連線 · 收盤報價待補，顯示最後報價'};
    if(body.marketSession==='closed')return {delayed:false,text:'已連線 · 永豐盤後報價'};
    return {delayed:false,text:streamReady?'已連線 · 永豐行情推播':body.stream?'已連線 · 正在連接永豐推播':'已連線 · 每 60 秒同步'};
  }
  function gainToHigh(price,high){
    const p=Number(price),h=Number(high);
    return Number.isFinite(p)&&Number.isFinite(h)&&p>0&&h>0?Math.max(0,(h-p)/p*100):null;
  }
  function previousWeekday(date) {
    const day = new Date(date + 'T00:00:00Z');
    do { day.setUTCDate(day.getUTCDate() - 1); }
    while (day.getUTCDay() === 0 || day.getUTCDay() === 6);
    return day.toISOString().slice(0, 10);
  }
  function expectedClosingDay(now = Date.now()) {
    const taipei = new Date(now + 8 * 3600000);
    const weekday = taipei.getUTCDay();
    const minutes = taipei.getUTCHours() * 60 + taipei.getUTCMinutes();
    const today = taipei.toISOString().slice(0, 10);
    return weekday >= 1 && weekday <= 5 && minutes >= 13 * 60 + 45 ? today : previousWeekday(today);
  }
  function historyRefreshAfter(rows) {
    const latest=rows.at(-1);if(!latest)return undefined;
    const first=new Date(latest.date+'T00:00:00Z');first.setUTCDate(first.getUTCDate()-364);
    if(rows.filter(row=>row.date>=first.toISOString().slice(0,10)).length<200)return undefined;
    return rows.filter(row=>!row.quoteTime).at(-1)?.date;
  }
  function historyCovered(lastDate,nextDate,verifiedThrough) {
    return [lastDate,verifiedThrough].filter(Boolean).sort().at(-1)>=previousWeekday(nextDate);
  }
  function tradingDaysSince(rows,appliedDate) {
    if(!appliedDate)return Infinity;
    return rows.filter(row=>row.date>appliedDate).length;
  }
  return {INDEX,VIX,symbol,securityName,symbols,marketSymbols,privateOrigin,timestamp,localBatch,dailyMove,latestQuote,referenceBatch,connectionStatus,shioajiIndexBar,gainToHigh,previousWeekday,expectedClosingDay,historyRefreshAfter,historyCovered,tradingDaysSince};
});
