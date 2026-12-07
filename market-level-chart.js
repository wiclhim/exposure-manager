(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MarketLevelChart=api;})(globalThis,()=>{
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=value=>Number(value).toLocaleString('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2});
  const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
  function startDate(end,months){
    const cutoff=new Date(end+'T00:00:00Z');
    if(months===12)cutoff.setUTCDate(cutoff.getUTCDate()-364);
    else {
      const day=cutoff.getUTCDate();
      cutoff.setUTCDate(1);
      cutoff.setUTCMonth(cutoff.getUTCMonth()-months);
      const last=new Date(Date.UTC(cutoff.getUTCFullYear(),cutoff.getUTCMonth()+1,0)).getUTCDate();
      cutoff.setUTCDate(Math.min(day,last));
    }
    return cutoff.toISOString().slice(0,10);
  }
  function series(rows,quote){
    const byDate=new Map();
    for(const row of Array.isArray(rows)?rows:[]){
      const date=typeof row?.date==='string'?row.date.slice(0,10):'';
      if(validDate(date)&&Number.isFinite(Number(row.close))&&Number(row.close)>0)byDate.set(date,{date,close:Number(row.close),...(row.isQuote?{isQuote:true}:{})});
    }
    const last=[...byDate.keys()].sort().at(-1),date=typeof quote?.date==='string'?quote.date.slice(0,10):'';
    if(validDate(date)&&Number.isFinite(Number(quote.price))&&Number(quote.price)>0&&(!last||date>=last))byDate.set(date,{date,close:Number(quote.price),isQuote:true});
    return [...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }
  function dateWindow(months,...dates){
    const to=dates.flat().filter(validDate).sort().at(-1);
    return to?{from:startDate(to,months),to}:null;
  }
  function render({rows,high,months,label,unit,width,from,to,calendar=[]}){
    const data=series(rows).filter(row=>(!validDate(from)||row.date>=from)&&(!validDate(to)||row.date<=to));
    if(!data.length||!Number.isFinite(high)||high<=0)return '';
    from=validDate(from)?from:data[0].date;to=validDate(to)?to:data.at(-1).date;
    const w=Math.max(220,Math.round(Number(width)||600)),height=218,left=36,right=w-68,top=12,bottom=185;
    const ratios=data.map(row=>row.close/high),floor=Math.min(.7,...ratios)-.015,ceiling=Math.max(1,...ratios)+.025;
    const beginning=Date.parse(from+'T00:00:00Z'),duration=Math.max(86400000,Date.parse(to+'T00:00:00Z')-beginning);
    const x=date=>left+(Date.parse(date+'T00:00:00Z')-beginning)/duration*(right-left),y=value=>top+(ceiling-value)/(ceiling-floor)*(bottom-top);
    let svg=[[1,.9,'#E4EFE9'],[.9,.8,'#F5ECD7'],[.8,floor,'#F4E2E4']].map(([upper,lower,color])=>`<rect x="0" y="${y(upper)}" width="${w}" height="${y(lower)-y(upper)}" fill="${color}"/>`).join('');
    [1,.9,.8].forEach(ratio=>{svg+=`<line x1="${left}" x2="${right}" y1="${y(ratio)}" y2="${y(ratio)}" stroke="#A8A49B" stroke-dasharray="4 4"/><text x="5" y="${y(ratio)+14}">${Math.round((ratio-1)*100)}%</text><text x="${w-5}" y="${y(ratio)+14}" text-anchor="end">${fmt(high*ratio)}</text>`;});
    const tradingDates=[...new Set([...calendar.filter(validDate),...data.map(row=>row.date)])].sort();
    const positions=new Map(tradingDates.map((date,i)=>[date,i])),segments=[];
    data.forEach((row,i)=>{if(!i||positions.get(row.date)-positions.get(data[i-1].date)>1)segments.push([]);segments.at(-1).push(row);});
    for(const segment of segments)svg+=`<polyline points="${segment.map(row=>`${x(row.date)},${y(row.close/high)}`).join(' ')}" fill="none" stroke="#2D3A3E" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    data.forEach(row=>{svg+=`<circle cx="${x(row.date)}" cy="${y(row.close/high)}" r="7" fill="transparent"><title>${esc(row.date)} · ${fmt(row.close)} ${esc(unit)} · 距高點 ${((row.close/high-1)*100).toFixed(2)}%${row.isQuote?' · 永豐報價':''}</title></circle>`;});
    const last=data.at(-1);svg+=`<circle cx="${x(last.date)}" cy="${y(last.close/high)}" r="4" fill="#2B6E5B" stroke="#FDFCFA" stroke-width="1.5" pointer-events="none"/>`;
    const middle=new Date(beginning+(Date.parse(to+'T00:00:00Z')-beginning)/2).toISOString().slice(0,10);
    [...new Set(w<310?[from,to]:[from,middle,to])].forEach(date=>{svg+=`<text x="${x(date)}" y="209" text-anchor="${date===from?'start':date===to?'end':'middle'}">${esc(date.slice(5).replace('-','/'))}</text>`;});
    return `<svg viewBox="0 0 ${w} ${height}" role="img" data-from="${from}" data-to="${to}" aria-label="${esc(label)} 最近 ${months} 個月走勢與回檔區間"><title>${esc(label)} ${from} — ${to} 走勢與回檔區間</title>${svg}</svg>`;
  }
  return {render,startDate,series,dateWindow,validDate};
});
