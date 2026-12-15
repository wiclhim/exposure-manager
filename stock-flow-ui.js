(() => {
  'use strict';
  const bridge=window.exposureStockFlow,panel=document.querySelector('.overview-table-panel');
  if(!bridge||!panel)return;
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num=value=>Number(value).toLocaleString('zh-TW',{maximumFractionDigits:2});
  const signed=value=>(value>0?'+':'')+num(value);
  const color=value=>value>0?'flow-buy':value<0?'flow-sell':'';
  const time=minute=>String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
  const stamp=value=>value?new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(value)):'尚無成交時間';
  const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const host=document.createElement('section');host.className='stock-flow-list';host.setAttribute('aria-label','個股當日走勢');panel.append(host);
  const dialog=document.createElement('dialog');dialog.className='stock-flow-dialog';dialog.id='stockFlowDialog';dialog.setAttribute('aria-labelledby','stockFlowTitle');
  dialog.innerHTML=`<div class="flow-screen">
    <header class="flow-screen-header"><button type="button" class="flow-back" data-flow-close aria-label="關閉看盤，返回總覽">‹ 返回</button><h2 id="stockFlowTitle"></h2><button type="button" data-flow-details>規則</button></header>
    <div class="flow-quote"><div class="flow-quote-main"><strong class="flow-quote-price">—</strong><span class="flow-quote-change"></span></div><div class="flow-quote-meta"><span class="flow-quote-volume"></span><span class="flow-quote-time"></span></div></div>
    <div class="flow-price-legend"><span class="flow-price-key">股價</span><span class="flow-average-key">當日均價</span><span class="flow-volume-key">成交量（張）</span></div>
    <div class="flow-main"><div class="flow-price-chart"></div>
      <div class="flow-totals" aria-label="本資料日累計買賣超"><div><span>大戶累計買賣超</span><strong class="flow-large-total">—</strong></div><div><span>散戶累計買賣超</span><strong class="flow-small-total">—</strong></div></div>
      <div class="flow-charts"><section class="flow-plot"><h3>大戶每分鐘買賣超 <span class="flow-large-reading"></span></h3><div class="flow-mini-canvas flow-large-chart"></div></section><section class="flow-plot"><h3>散戶累計買賣超 <span class="flow-small-reading"></span></h3><div class="flow-mini-canvas flow-small-chart"></div></section></div>
    </div>
    <div class="flow-inspector"><div class="flow-reading" aria-live="polite"><strong class="flow-selected-time">—</strong><span class="flow-selected-price"></span><span class="flow-average-reading"></span></div><label class="flow-range-label"><span class="flow-sr-only">查看盤中時間</span><input type="range" min="0" max="0" value="0" aria-label="查看盤中時間"/></label></div>
    <footer class="flow-screen-footer"><span class="flow-status" role="status"></span><button type="button" data-flow-details>分類與完整明細</button></footer>
  </div>`;
  const details=document.createElement('dialog');details.className='flow-details-dialog';details.setAttribute('aria-labelledby','flowDetailsTitle');
  details.innerHTML=`<header><h2 id="flowDetailsTitle">分類與完整明細</h2><button type="button" class="flow-details-close" aria-label="關閉明細，返回看盤">關閉</button></header><div class="flow-details-body"></div>`;
  document.body.append(dialog,details);
  const $=selector=>dialog.querySelector(selector);
  let active='',signature='',selected=null,following=true,frame=null,returnFocus=null,returnScroll=null,closingHistory=false,pendingOpen=null;
  const historyKey='exposureStockFlowView';
  if(history.state?.[historyKey]){const saved={...history.state};delete saved[historyKey];history.replaceState(saved,'');}
  function schedule(){if(frame===null)frame=requestAnimationFrame(()=>{frame=null;render();});}
  function sync(){
    const all=bridge.holdings(),search=(document.getElementById('overviewHoldingSearch')?.value||'').trim().toLowerCase();
    if(active&&!all.some(row=>row.symbol===active))close();
    const holdings=[...new Map(all.map(row=>[row.symbol,row])).values()].filter(row=>(row.symbol+' '+row.name).toLowerCase().includes(search));
    const next=JSON.stringify(holdings);
    if(next!==signature){signature=next;host.innerHTML=holdings.length?`<div class="flow-section-title"><h3>個股當日走勢</h3><span>股價、均價與大小單買賣力</span></div><div class="flow-stock-list"><div class="flow-stock-columns" aria-hidden="true"><span>代號</span><span>名稱</span><span></span></div>`+holdings.map(row=>`<button type="button" class="stock-flow-trigger" data-flow-symbol="${escape(row.symbol)}" aria-haspopup="dialog" aria-controls="stockFlowDialog"><strong class="flow-stock-code">${escape(row.symbol)}</strong><span class="flow-stock-name">${escape(row.name)}</span><span class="flow-open-label">查看走勢</span></button>`).join('')+'</div>':'';}
    schedule();
  }
  function open(symbol,opener){
    if(closingHistory){pendingOpen={symbol,opener};return;}
    if(!bridge.holdings().some(row=>row.symbol===symbol))return;
    if(dialog.open&&active===symbol)return;
    const wasOpen=dialog.open;active=symbol;selected=null;following=true;returnFocus=opener;
    if(!wasOpen){returnScroll={left:scrollX,top:scrollY};document.body.classList.add('flow-view-open');dialog.showModal();history.pushState({...history.state,[historyKey]:true},'');}
    bridge.watch(symbol);render();
  }
  function close(updateHistory=true,stopWatching=true){
    if(!active&&!dialog.open)return;
    const opener=returnFocus,scroll=returnScroll,symbol=active;active='';selected=null;following=true;
    if(details.open)details.close();if(dialog.open)dialog.close();
    document.body.classList.remove('flow-view-open');if(stopWatching)bridge.watch(null);
    if(updateHistory&&history.state?.[historyKey]){closingHistory=true;history.back();}
    requestAnimationFrame(()=>{if(!dialog.open){const target=opener?.isConnected?opener:[...host.querySelectorAll('[data-flow-symbol]')].find(row=>row.dataset.flowSymbol===symbol);target?.focus({preventScroll:true});if(scroll)window.scrollTo({...scroll,behavior:'instant'});}});
  }
  host.addEventListener('click',event=>{const button=event.target.closest('[data-flow-symbol]');if(button)open(button.dataset.flowSymbol,button);});
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('close',()=>{if(active&&!dialog.open)close();});
  dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-flow-close]')){close();return;}
    if(event.target.closest('[data-flow-details]')){if(!details.open)details.showModal();return;}
    const svg=event.target.closest('svg[data-flow-chart]'),data=bridge.read(active);if(!svg||!data?.bars?.length)return;
    const box=svg.getBoundingClientRect(),width=Number(svg.dataset.width),left=Number(svg.dataset.left),minute=540+Math.max(0,Math.min(1,((event.clientX-box.left)/box.width*width-left)/(width-left-10)))*270;
    selected=data.bars.reduce((a,row)=>Math.abs(a-minute)<Math.abs(row[0]-minute)?a:row[0],data.bars[0][0]);following=selected===data.bars.at(-1)[0];render();
  });
  $('.flow-inspector input').addEventListener('input',event=>{const rows=bridge.read(active)?.bars||[],index=Number(event.target.value);selected=rows[index]?.[0]??null;following=index===rows.length-1;render();});
  details.querySelector('.flow-details-close').addEventListener('click',()=>details.close());
  window.addEventListener('popstate',()=>{closingHistory=false;if(dialog.open&&!history.state?.[historyKey])close(false);if(pendingOpen){const next=pendingOpen;pendingOpen=null;open(next.symbol,next.opener);}});
  window.addEventListener('exposure-holdings-changed',sync);window.addEventListener('exposure-stock-flow',schedule);window.addEventListener('exposure-stock-flow-reset',()=>close(true,false));window.addEventListener('resize',schedule);
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(schedule).observe($('.flow-main'));
  function chartStatus(data,connected,hasBars){
    if(!connected){
      if(bridge.connecting?.())return ['連線中','正在連線永豐行情…'];
      return [hasBars?'離線快取':'行情未連線','尚無已儲存的走勢，請至設定確認永豐連線。'];
    }
    const state=data?.historyStatus||data?.status;
    if(!hasBars){
      if(state==='limit')return ['已達補取上限','歷史補取已達當日限制，等待後續即時成交。'];
      if(state==='unavailable')return ['補取暫時失敗','暫時無法取得當日走勢，有新成交時會自動顯示。'];
      if(state==='waiting')return ['等待成交','尚未收到成交，取得後會自動顯示。'];
      return ['讀取成交中','正在載入當日走勢…'];
    }
    if(state==='loading')return ['同步當日走勢中'];
    if(data.periodic)return ['分盤標的'];
    if(!data.limits)return ['已收到成交，待開盤價分類'];
    if(!data.complete)return [state==='unavailable'?'補取失敗 · 顯示已存走勢':'部分成交 · 20 秒更新'];
    return [data.date===today()?'永豐 · 20 秒更新':'最近交易日 · 20 秒同步'];
  }
  function render(){
    if(!active||!dialog.open)return;
    const holding=bridge.holdings().find(row=>row.symbol===active);if(!holding){close();return;}
    $('#stockFlowTitle').innerHTML=`<span class="flow-title-code">${escape(active)}</span>　${escape(holding.name)}`;
    const raw=bridge.read(active),data=StockFlowData.matches(raw,'xq')?raw:null,rows=data?.bars||[],quote=bridge.quote?.(active),connected=bridge.connected();
    const sums=rows.reduce((sum,row)=>sum.map((value,i)=>value+row[i+3]),[0,0,0,0,0,0,0,0]),large=sums[0]-sums[1],small=sums[2]-sums[3],volume=rows.reduce((n,row)=>n+row[2],0),classified=!!data?.limits&&!data.periodic;
    const price=rows.at(-1)?.[1]??quote?.price,move=window.MarketQuotes?.dailyMove(quote),change=Number.isFinite(price)&&move?.previousClose&&(!data||move.date===data.date)?price-move.previousClose:null;
    $('.flow-quote-price').textContent=Number.isFinite(price)?num(price):'—';$('.flow-quote-price').className='flow-quote-price '+(change==null?'':color(change));
    $('.flow-quote-change').textContent=change==null?'':`${signed(change)}（${signed(change/move.previousClose*100)}%）`;$('.flow-quote-change').className='flow-quote-change '+(change==null?'':color(change));
    const [status,emptyMessage]=chartStatus(data,connected,rows.length);
    $('.flow-quote-volume').textContent=rows.length?`${data.complete?'成交':'已接收'} ${num(volume)} 張`:'成交量 —';$('.flow-quote-time').textContent=stamp(data?.quoteTime||quote?.quoteTime);
    $('.flow-status').textContent=status;$('.flow-status').classList.toggle('flow-warning',!connected||!data?.complete||!classified);
    $('.flow-main').classList.toggle('flow-no-data',!rows.length);$('.flow-totals').hidden=!rows.length;$('.flow-charts').hidden=!rows.length;$('.flow-inspector').hidden=!rows.length;
    for(const [selector,value]of [['.flow-large-total',large],['.flow-small-total',small]]){$(selector).innerHTML=classified?`${signed(value)} <small>張</small>`:'—';$(selector).className=selector.slice(1)+' '+(classified?color(value):'');}
    if(!rows.length){
      $('.flow-average-key').textContent='均價待同步';
      $('.flow-large-chart').replaceChildren();$('.flow-small-chart').replaceChildren();
      $('.flow-price-chart').innerHTML='<p class="flow-empty">'+escape(emptyMessage)+'</p>';
      renderDetails(data,rows,sums,null,null,status);return;
    }
    const averages=StockFlowData.averages(data);let index=following?rows.length-1:rows.findIndex(row=>row[0]>=selected);if(index<0)index=rows.length-1;selected=rows[index][0];
    const row=rows[index],range=$('.flow-inspector input');range.max=rows.length-1;range.value=index;range.setAttribute('aria-valuetext',data.date+' '+time(selected));
    $('.flow-selected-time').textContent=time(selected);$('.flow-selected-price').textContent='股價 '+num(row[1]);$('.flow-average-reading').textContent=averages.length?`${data.complete?'均價':'已接收均價'} ${num(averages[index])}`:'均價待同步';$('.flow-average-key').textContent=averages.length?(data.complete?'當日均價':'已接收均價'):'均價待同步';
    let retail=0;const cumulative=rows.map(r=>retail+=r[5]-r[6]),minuteLarge=row[3]-row[4];
    $('.flow-large-reading').textContent=classified?signed(minuteLarge)+' 張':'—';$('.flow-large-reading').className='flow-large-reading '+(classified?color(minuteLarge):'');$('.flow-small-reading').textContent=classified?signed(cumulative[index])+' 張':'—';$('.flow-small-reading').className='flow-small-reading '+(classified?color(cumulative[index]):'');
    const width=Math.max(200,Math.floor($('.flow-price-chart').clientWidth)),labels=rows.map(r=>r[1]).concat(averages,cumulative,rows.map(r=>r[3]-r[4])),left=Math.min(80,Math.max(48,...labels.map(value=>num(value).length*6.5+8))),mainHeight=Math.max(80,Math.floor($('.flow-price-chart').clientHeight));
    $('.flow-price-chart').innerHTML=priceChart(rows,averages,width,mainHeight,left);
    const flowWidth=Math.max(200,Math.floor($('.flow-large-chart').clientWidth)),largeHeight=Math.max(34,Math.floor($('.flow-large-chart').clientHeight)),smallHeight=Math.max(48,Math.floor($('.flow-small-chart').clientHeight));
    $('.flow-large-chart').innerHTML=classified?largeChart(rows,flowWidth,largeHeight,left):emptyChart(flowWidth,largeHeight,data.periodic?'分盤成交不計買賣力':'等待開盤價');$('.flow-small-chart').innerHTML=classified?smallChart(rows,cumulative,flowWidth,smallHeight,left):emptyChart(flowWidth,smallHeight,'尚無可分類成交');
    renderDetails(data,rows,sums,index,averages,status);
  }
  function renderDetails(data,rows,sums,index,averages,status){
    const rule=data?.limits?`開盤價 NT$${num(data.openingPrice)}；中單 ${num(data.limits.medium/10000)} 萬元起、大單 ${num(data.limits.large/10000)} 萬元起、特大單 ${num(data.limits.extra/10000)} 萬元起。`:'等待開盤價與當日成交資料，暫不套用猜測級距。';let selectedInfo='';
    if(index!=null){const row=rows[index],cumulative=rows.slice(0,index+1).reduce((sum,r)=>[sum[0]+r[3]-r[4],sum[1]+r[5]-r[6]],[0,0]);selectedInfo=`<h3>選取時間 ${escape(data.date)} ${time(row[0])}</h3><dl><div><dt>股價／累計均價</dt><dd>NT$${num(row[1])}／${averages.length?'NT$'+num(averages[index]):'待同步'}</dd></div><div><dt>該分鐘成交</dt><dd>${num(row[2])} 張</dd></div><div><dt>該分鐘大戶／散戶買賣超</dt><dd>${signed(row[3]-row[4])}／${signed(row[5]-row[6])} 張</dd></div><div><dt>截至此時大戶／散戶累計</dt><dd>${signed(cumulative[0])}／${signed(cumulative[1])} 張</dd></div><div><dt>該分鐘中單／排除量</dt><dd>${num(row[8]+row[9])}／${num(row[10])} 張</dd></div></dl>`;}
    details.querySelector('.flow-details-body').innerHTML=`<p class="flow-detail-status">${escape(data?.date||'')} ${escape(status)} · ${escape(stamp(data?.quoteTime))}。${data?.complete?'已補齊本資料日成交。':'成交尚未補齊，累計數字僅計已接收資料。'}</p>${selectedInfo}<h3>XQ 公開級距・自動分類</h3><p>${rule}</p><p>大戶＝大單＋特大單；散戶只計小單，中單另列。紅色買超、綠色賣超；1 張＝1,000 股。</p><dl><div><dt>中單成交／買賣超</dt><dd>${num(sums[5]+sums[6])}／${signed(sums[5]-sums[6])} 張</dd></div><div><dt>排除集合競價／分盤成交</dt><dd>${num(sums[7])} 張</dd></div><div><dt>無法判定買賣方向</dt><dd>${num(sums[4])} 張</dd></div></dl>${!data?.dispositionKnown?'<p>未取得此資料日完整分盤註記，買賣力為試算值。</p>':''}<h3>均價與資料範圍</h3><p>均價＝截至該分鐘的累計成交金額 ÷ 累計股數，包含集合競價。成交尚未補齊時顯示已接收均價；舊備份未含成交金額時，連線同步後才顯示均價。</p><p>以永豐 Shioaji 逐筆成交，依 <a href="https://www.xq.com.tw/learn/beginner/blocktrades/" target="_blank" rel="noopener noreferrer">XQ 官方公開金額級距</a>自行試算。開盤首筆、13:25 起收盤集合競價、已辨識的盤中集合競價及當日分盤標的，不計買賣力；股價、成交量與均價仍保留全部一般成交，不含零股與試撮。</p><p>資料沒有原始委託單號，未還原拆單；歷史資料缺少完整盤中集合競價標記，與 XQ 官方數字可能不同。</p>`;
  }
  const coord=(width,left,minute)=>left+(minute-540)/270*(width-left-10);
  function verticals(width,left,top,bottom){return [540,660,810].map(minute=>`<line class="flow-grid" x1="${coord(width,left,minute)}" x2="${coord(width,left,minute)}" y1="${top}" y2="${bottom}"/>`).join('');}
  function guide(width,left,top,bottom){return `<line class="flow-guide" x1="${coord(width,left,selected)}" x2="${coord(width,left,selected)}" y1="${top}" y2="${bottom}"/>`;}
  function svg(width,height,left,label,content){return `<svg viewBox="0 0 ${width} ${height}" data-flow-chart data-width="${width}" data-left="${left}" role="img" aria-label="${escape(active+' '+label)}">${content}</svg>`;}
  function emptyChart(width,height,label){return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(label)}"><text x="${width/2}" y="${height/2}" text-anchor="middle">${escape(label)}</text></svg>`;}
  function priceChart(rows,averages,width,height,left){
    const prices=rows.map(row=>row[1]).concat(averages),low=Math.min(...prices),high=Math.max(...prices),pad=Math.max((high-low)*.1,high*.002),volumeHeight=Math.min(34,Math.max(15,height*.15)),bottom=height-volumeHeight-9,y=p=>10+(high+pad-p)/(high-low+pad*2)*(bottom-10),maxVol=Math.max(1,...rows.map(row=>row[2])),barWidth=Math.max(.7,(width-left-10)/271*.8);
    let content=verticals(width,left,8,height-1)+[low,(low+high)/2,high].filter((p,i,a)=>a.indexOf(p)===i).map(p=>`<line class="flow-grid" x1="${left}" x2="${width-10}" y1="${y(p)}" y2="${y(p)}"/><text x="${left-7}" y="${y(p)+4}" text-anchor="end">${num(p)}</text>`).join('');
    content+=`<polyline class="flow-price-line" points="${rows.map(r=>`${coord(width,left,r[0])},${y(r[1])}`).join(' ')}"/>`;
    if(averages.length){const index=rows.findIndex(row=>row[0]===selected);content+=`<polyline class="flow-average-line" points="${rows.map((r,i)=>`${coord(width,left,r[0])},${y(averages[i])}`).join(' ')}"/><circle class="flow-average-dot" cx="${coord(width,left,selected)}" cy="${y(averages[index])}" r="2.5"/>`;}
    content+=`<circle class="flow-price-dot" cx="${coord(width,left,selected)}" cy="${y(rows.find(row=>row[0]===selected)[1])}" r="3"/>`;
    content+=rows.map(r=>`<rect class="flow-volume" x="${coord(width,left,r[0])-barWidth/2}" y="${height-1-r[2]/maxVol*volumeHeight}" width="${barWidth}" height="${r[2]/maxVol*volumeHeight}"/>`).join('');
    return svg(width,height,left,'盤中股價、成交量加權均價與每分鐘成交量',content+guide(width,left,8,height-1));
  }
  function largeChart(rows,width,height,left){
    const values=rows.map(r=>r[3]-r[4]),high=Math.max(0,...values),low=Math.min(0,...values),span=high-low,top=7,bottom=height-7;
    const y=value=>span?top+(high-value)/span*(bottom-top):height/2,zero=y(0),bw=Math.max(.7,(width-left-10)/271*.8),ticks=[...new Set([high,0,low])];
    let content=verticals(width,left,2,height-2)+ticks.map(n=>`<line class="${n===0?'flow-zero':'flow-grid'}" x1="${left}" x2="${width-10}" y1="${y(n)}" y2="${y(n)}"/><text x="${left-7}" y="${y(n)+4}" text-anchor="end">${num(n)}</text>`).join('');
    content+=rows.map((r,i)=>`<rect class="${values[i]>=0?'flow-buy-bar':'flow-sell-bar'}" x="${coord(width,left,r[0])-bw/2}" y="${Math.min(zero,y(values[i]))}" width="${bw}" height="${Math.abs(y(values[i])-zero)}"/>`).join('');
    return svg(width,height,left,'大戶每分鐘買賣超，單位張',content+guide(width,left,2,height-2));
  }
  function smallChart(rows,values,width,height,left){
    const high=Math.max(0,...values),low=Math.min(0,...values),span=high-low,bottom=height-22,y=value=>span?7+(high-value)/span*(bottom-7):(bottom+7)/2,zero=y(0),points=rows.map((row,i)=>`${coord(width,left,row[0])},${y(values[i])}`).join(' '),area=`${coord(width,left,rows[0][0])},${zero} ${points} ${coord(width,left,rows.at(-1)[0])},${zero}`,buyId='flow-buy-area',sellId='flow-sell-area';
    let content=verticals(width,left,2,bottom)+`<defs><clipPath id="${buyId}"><rect x="${left}" y="0" width="${width-left-10}" height="${zero}"/></clipPath><clipPath id="${sellId}"><rect x="${left}" y="${zero}" width="${width-left-10}" height="${height-zero}"/></clipPath></defs>`;
    content+=[high,0,low].filter((n,i,a)=>a.indexOf(n)===i).map(n=>`<line class="${n===0?'flow-zero':'flow-grid'}" x1="${left}" x2="${width-10}" y1="${y(n)}" y2="${y(n)}"/><text x="${left-7}" y="${y(n)+4}" text-anchor="end">${num(n)}</text>`).join('');
    content+=`<polygon class="flow-buy-area" points="${area}" clip-path="url(#${buyId})"/><polygon class="flow-sell-area" points="${area}" clip-path="url(#${sellId})"/><polyline class="flow-buy-line" points="${points}" clip-path="url(#${buyId})"/><polyline class="flow-sell-line" points="${points}" clip-path="url(#${sellId})"/>`;
    content+=`<circle class="flow-average-dot" cx="${coord(width,left,selected)}" cy="${y(values[rows.findIndex(row=>row[0]===selected)])}" r="2.5"/>`;
    content+=[540,660,810].map(minute=>`<text x="${coord(width,left,minute)}" y="${height-5}" text-anchor="${minute===540?'start':minute===810?'end':'middle'}">${time(minute)}</text>`).join('');
    return svg(width,height,left,'散戶累計買賣超，單位張，共用盤中時間軸',content+guide(width,left,2,bottom));
  }
  sync();
})();
