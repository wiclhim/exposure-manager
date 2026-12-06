(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MarketLevelChart=api;})(globalThis,()=>{
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=value=>Number(value).toLocaleString('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2});
  function startDate(end,months){
    const cutoff=new Date(end+'T00:00:00Z');
    if(months===12)cutoff.setUTCDate(cutoff.getUTCDate()-364);
    else cutoff.setUTCMonth(cutoff.getUTCMonth()-months);
    return cutoff.toISOString().slice(0,10);
  }
  function render({rows,high,months,label,unit,width}){
    const data=rows.filter(row=>row.date&&Number.isFinite(row.close)&&row.close>0);
    if(!data.length||!Number.isFinite(high)||high<=0)return '';
    const w=Math.max(220,Math.round(Number(width)||600)),height=218,left=36,right=w-68,top=12,bottom=185;
    const ratios=data.map(row=>row.close/high),floor=Math.min(.7,...ratios)-.015,ceiling=Math.max(1,...ratios)+.025;
    const x=i=>left+i/Math.max(1,data.length-1)*(right-left),y=value=>top+(ceiling-value)/(ceiling-floor)*(bottom-top);
    let svg=[[1,.9,'#E4EFE9'],[.9,.8,'#F5ECD7'],[.8,floor,'#F4E2E4']].map(([upper,lower,color])=>`<rect x="0" y="${y(upper)}" width="${w}" height="${y(lower)-y(upper)}" fill="${color}"/>`).join('');
    [1,.9,.8].forEach(ratio=>{svg+=`<line x1="${left}" x2="${right}" y1="${y(ratio)}" y2="${y(ratio)}" stroke="#A8A49B" stroke-dasharray="4 4"/><text x="5" y="${y(ratio)+14}">${Math.round((ratio-1)*100)}%</text><text x="${w-5}" y="${y(ratio)+14}" text-anchor="end">${fmt(high*ratio)}</text>`;});
    svg+=`<polyline points="${data.map((row,i)=>`${x(i)},${y(row.close/high)}`).join(' ')}" fill="none" stroke="#2D3A3E" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    data.forEach((row,i)=>{svg+=`<circle cx="${x(i)}" cy="${y(row.close/high)}" r="7" fill="transparent"><title>${esc(row.date)} · ${fmt(row.close)} ${esc(unit)} · 距高點 ${((row.close/high-1)*100).toFixed(2)}%${row.isQuote?' · 永豐報價':''}</title></circle>`;});
    const last=data.at(-1);svg+=`<circle cx="${x(data.length-1)}" cy="${y(last.close/high)}" r="4" fill="#2B6E5B" stroke="#FDFCFA" stroke-width="1.5" pointer-events="none"/>`;
    [...new Set(w<310?[0,data.length-1]:[0,Math.round((data.length-1)/2),data.length-1])].forEach(i=>{svg+=`<text x="${x(i)}" y="209" text-anchor="${i===0?'start':i===data.length-1?'end':'middle'}">${esc(data[i].date.slice(5).replace('-','/'))}</text>`;});
    return `<svg viewBox="0 0 ${w} ${height}" role="img" aria-label="${esc(label)} 最近 ${months} 個月走勢與回檔區間"><title>${esc(label)} 走勢與回檔區間</title>${svg}</svg>`;
  }
  return {render,startDate};
});
