(()=>{'use strict';let all=[],days=60,live=window.exposureIndexQuote?.();const panel=document.createElement('section');panel.className='market-level-view index-price-panel';panel.setAttribute('aria-labelledby','indexMarketTitle');panel.innerHTML='<h3 id="indexMarketTitle">加權指數</h3><div id="indexPriceSummary" class="market-stat-row">等待已收盤指數資料…</div><p id="indexPriceDates" class="market-chart-dates"></p><div id="indexPriceSvg" class="market-chart"></div><div id="indexPriceHigh" class="market-high-row"></div>';
document.getElementById('marketLevelCharts').append(panel);
const sharedInspector=window.exposureMarketInspector ||= MarketLevelChart.createInspector({cursor:document.getElementById('marketCursor'),reading:document.getElementById('marketInspect')});
const inspector=sharedInspector.addChart({chart:document.getElementById('indexPriceSvg'),label:'加權指數',unit:'點'});
const fmt=n=>Number(n).toLocaleString('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const latestQuote = last => live?.price > 0 && (!last || !live.date || live.date >= last.date) ? live : null;
let vixQuote = window.exposureVixQuote?.();
let vixClose = null;
function dateWindow(){return window.exposureMarketWindow?.()||MarketLevelChart.dateWindow(days,all.map(row=>row.date),live?.date);}
function renderSummary(){
 const last=all.at(-1),domain=dateWindow(),annual=domain?all.filter(row=>row.date>=MarketLevelChart.startDate(domain.to,12)&&row.date<=domain.to):all;
 const highRow=annual.reduce((best,row)=>!best||row.close>best.close?row:best,null);
 const quote=latestQuote(last);
 const price=quote?.price??last?.close,high=highRow?.close,distance=price>0&&high>0?(price/high-1)*100:null;
 const zone=distance==null?'等待歷史高點':distance>=0?'已達／超過高點':distance<=-20?'股災區間':distance<=-10?'觀察區間':'正常區間';
 const liveVix = vixQuote?.price > 0 && (!vixClose || vixQuote.date > vixClose.date);
 const vixValue = liveVix ? vixQuote.price : vixClose?.close;
 const vixStatus = liveVix ? vixQuote.time + ' · 永豐' : vixClose ? vixClose.date + ' · 期交所收盤' : '等待行情';
 const color=distance==null?'#5F5C56':distance<=-20?'#8F343E':distance<=-10?'#8A6525':'#2B6E5B';
 document.getElementById('indexPriceSummary').innerHTML=`<div><div class="market-stat-label">距近一年最高收盤</div><div class="market-distance" style="color:${color}">${distance==null?'—':distance.toFixed(2)+'%'}</div><div class="market-state">${zone}</div></div><div class="market-price-box"><span>${quote?'目前指數':'最新收盤指數'}</span><strong>${price?fmt(price):'—'}<small>點</small></strong><small>${quote?esc(quote.time):esc(last?.date||'等待報價')}</small></div>`;
 document.getElementById('indexPriceHigh').innerHTML=`<span>最高收盤 <strong>${high?fmt(high):'—'} 點</strong></span><span>高點日期 ${esc(highRow?.date||'—')}</span>`;
 document.getElementById('marketVixReading').innerHTML=`<span>VIXTWN</span><strong>${vixValue?fmt(vixValue):'—'}</strong><small>${esc(vixStatus)}</small>`;
}
function render(){
 const domain=dateWindow();
 document.getElementById('indexPriceDates').textContent=domain?`${domain.from} — ${domain.to}`:'';
 if(!all.length){
   renderSummary();
   inspector.render({rows:[],high:0});
   document.getElementById('indexKdContext').textContent='';
   return;
 }
 const last=all.at(-1),previous=all.at(-2)||last,high=Math.max(...all.filter(row=>row.date>=MarketLevelChart.startDate(domain.to,12)&&row.date<=domain.to).map(r=>r.close));
 const quote=latestQuote(last);
 const plot=MarketLevelChart.series(all,quote);
 const rows=plot.filter(r=>r.date>=domain.from&&r.date<=domain.to);
renderSummary();
inspector.render({rows,high,days,label:'加權指數',unit:'點',width:document.getElementById('indexPriceSvg').clientWidth,...domain,calendar:[...(domain.calendar||[]),...all.map(row=>row.date)]});
const low=last.k<20&&last.d<20,golden=previous.k<=previous.d&&last.k>last.d&&Math.min(previous.k,previous.d)<20,recover=last.k>last.d&&last.k>previous.k&&last.rsi>previous.rsi&&last.histogram>previous.histogram;
document.getElementById('indexKdContext').textContent=golden?'KD 低檔黃金交叉：可列回補觀察，但單日交叉仍可能失敗，請等 RSI 與 MACD 改善及多日確認。':low?'KD 低檔：可能超賣，也可能弱勢鈍化；低數值本身不是提高 Beta 的充分條件。':recover?'短線修復觀察：K 在 D 上方且上升、RSI 回升、MACD 柱改善；依原規則確認後逐步恢復至基準 Beta 1.30，不因單日訊號追高。':'KD 與趨勢需一起判讀；目前尚未同時符合 K 上升且高於 D、RSI 回升、MACD 柱改善的短線修復條件。';
}
window.addEventListener('exposure-market-range',e=>{if([60,120,252].includes(e.detail)){days=e.detail;render();}});
window.addEventListener('exposure-market-window',render);
window.addEventListener('exposure-index-data',e=>{all=e.detail;render();});
window.addEventListener('exposure-index-quote',e=>{live=e.detail;render();});
window.addEventListener('exposure-vix-quote', e=>{ vixQuote=e.detail;renderSummary(); });
window.addEventListener('exposure-vix-close', e=>{ vixClose=e.detail;renderSummary(); });
renderSummary();
})();
