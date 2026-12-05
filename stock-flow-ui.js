(() => {
  'use strict';
  const bridge=window.exposureStockFlow,panel=document.querySelector('.overview-table-panel');
  if(!bridge||!panel)return;
  const host=document.createElement('section');host.className='stock-flow-list';
  host.setAttribute('aria-label','逐檔盤中走勢');panel.append(host);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num=value=>Number(value).toLocaleString('zh-TW',{maximumFractionDigits:2});
  const signed=value=>(value>0?'+':'')+num(value);
  const time=minute=>String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
  const color=value=>value>0?'flow-buy':value<0?'flow-sell':'';
  const stamp=value=>value?new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(value)):'—';
  let signature='',active='',selected=null,following=true;

  function sync(){
    const search=(document.getElementById('overviewHoldingSearch')?.value||'').trim().toLowerCase();
    const holdings=[...new Map(bridge.holdings().map(row=>[row.symbol,row])).values()].filter(row=>(row.symbol+' '+row.name).toLowerCase().includes(search));
    const next=JSON.stringify(holdings);
    if(next===signature){render();return;}
    signature=next;
    if(active&&!holdings.some(row=>row.symbol===active)){active='';bridge.watch(null);}
    host.innerHTML=holdings.length?`<div class="flow-section-title"><h3>逐檔盤中走勢</h3><span>股價・大小單買賣力估算</span></div>`+holdings.map(row=>`<details class="stock-flow" name="stock-flow-chart" data-flow-symbol="${escape(row.symbol)}" ${active===row.symbol?'open':''}>
      <summary><span><strong>${escape(row.symbol)}</strong><span class="flow-stock-name">${escape(row.name)}</span></span><span class="flow-open-label">當日走勢 <span aria-hidden="true">＋</span></span></summary>
      <div class="stock-flow-body"><p class="flow-status" role="status"></p>
        <div class="flow-controls"><label>大單門檻 <span><input type="number" min="1" max="100000" step="1" required value="${bridge.threshold(row.symbol)/10000}" aria-label="${escape(row.symbol)} 大單成交金額門檻，單位萬元"> 萬元／筆</span></label><span class="flow-cadence">每 20 秒更新</span></div>
        <p class="flow-method">按單筆成交金額估算，<span class="flow-buy">紅色買超</span>、<span class="flow-sell">綠色賣超</span>；單位為張。</p><details class="flow-explanation"><summary>估算方式與限制</summary><p>達門檻歸大單，其餘歸小單；買賣力＝外盤買進量－內盤賣出量。1 張＝1,000 股，不含零股與試撮。無法識別實際大戶／散戶身分，與其他平台的分類可能不同。</p></details>
        <div class="flow-totals"></div><div class="flow-charts"></div>
        <div class="flow-inspector" hidden><label>查看時間 <input type="range" min="0" max="0" value="0" aria-label="${escape(row.symbol)} 查看盤中時間"></label><div class="flow-reading" aria-live="polite"></div></div>
      </div></details>`).join(''):'';
    host.querySelectorAll('details.stock-flow').forEach(detail=>{
      const symbol=detail.dataset.flowSymbol;
      detail.addEventListener('toggle',()=>{
        if(detail.open){
          if(active!==symbol){active=symbol;selected=null;following=true;}
          host.querySelectorAll('details.stock-flow').forEach(other=>{if(other!==detail)other.open=false;});
          bridge.watch(symbol,bridge.threshold(symbol));render();
        }else if(active===symbol){active='';bridge.watch(null);}
      });
      detail.querySelector('input[type=number]').addEventListener('change',event=>{
        const input=event.target,amount=Number(input.value)*10000;
        if(!input.checkValidity()||!StockFlowData.threshold(amount)){input.reportValidity();return;}
        following=true;selected=null;bridge.watch(symbol,amount);render();
      });
      detail.querySelector('input[type=range]').addEventListener('input',event=>{
        const data=bridge.read(symbol);if(!data)return;
        selected=data.bars[Number(event.target.value)]?.[0]??null;
        following=Number(event.target.value)===data.bars.length-1;render();
      });
    });
    render();
  }

  function render(){
    const detail=[...host.querySelectorAll('details.stock-flow')].find(item=>item.dataset.flowSymbol===active&&item.open);
    if(!detail)return;
    const data=bridge.read(active),threshold=bridge.threshold(active),body=detail.querySelector('.stock-flow-body');
    const valid=data?.threshold===threshold,rows=valid?data.bars:[],connected=bridge.connected();
    const currentDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    let status=!connected?'行情尚未連線，可至「設定 → 行情資料來源」重新連線。':!valid?'正在讀取當日逐筆成交…':({loading:'正在補取當日成交；完成後會自動更新。',waiting:'此資料日尚未取得成交資料，等待下一次推播。',limit:'今日歷史補取額度已保留／用完，後續仍接收即時成交。',unavailable:'暫時無法補取歷史成交，稍後會有限次重試。',partial:'目前僅有部分成交，累計數字可能不完整。',ready:data.complete?'已補齊本資料日的成交。':'目前僅有部分成交。'})[data.status];
    if(valid)status=`${data.date}${data.date!==currentDay?'（最近交易日）':''} · 永豐 Shioaji · 最後成交 ${stamp(data.quoteTime)}。${status}`;
    detail.querySelector('.flow-status').textContent=status;
    detail.querySelector('.flow-status').classList.toggle('flow-partial',!!valid&&!data.complete);
    const charts=detail.querySelector('.flow-charts'),inspector=detail.querySelector('.flow-inspector');
    inspector.hidden=!rows.length;
    if(!rows.length){detail.querySelector('.flow-totals').innerHTML='';charts.innerHTML='<p class="flow-empty">'+(valid&&data.status==='limit'?'當日成交尚未補齊，請稍後查看即時資料。':'等待成交資料；沒有資料的區間會保留空白。')+'</p>';return;}
    const sums=rows.reduce((sum,row)=>sum.map((value,i)=>value+row[i+3]),[0,0,0,0,0]);
    const large=sums[0]-sums[1],small=sums[2]-sums[3];
    detail.querySelector('.flow-totals').innerHTML=`<div><span>大單累計買賣超</span><strong class="${color(large)}">${signed(large)} <small>張</small></strong></div><div><span>小單累計買賣超</span><strong class="${color(small)}">${signed(small)} <small>張</small></strong></div>${sums[4]?`<p>另有 ${num(sums[4])} 張無法判定買賣方向，未計入買賣超。</p>`:''}`;
    let index=following?rows.length-1:rows.findIndex(row=>row[0]>=selected);
    if(index<0)index=rows.length-1;
    selected=rows[index][0];
    const range=inspector.querySelector('input');range.max=rows.length-1;range.value=index;range.setAttribute('aria-valuetext',time(selected));
    const row=rows[index],cumulative=rows.slice(0,index+1).reduce((sum,r)=>[sum[0]+r[3]-r[4],sum[1]+r[5]-r[6]],[0,0]);
    inspector.querySelector('.flow-reading').innerHTML=`<strong>${escape(data.date)} ${time(selected)}</strong><span>股價 NT$${num(row[1])} · 該分鐘成交 ${num(row[2])} 張</span><span>該分鐘：大單 <b class="${color(row[3]-row[4])}">${signed(row[3]-row[4])}</b>／小單 <b class="${color(row[5]-row[6])}">${signed(row[5]-row[6])}</b> 張</span><span>截至此時累計：大單 <b class="${color(cumulative[0])}">${signed(cumulative[0])}</b>／小單 <b class="${color(cumulative[1])}">${signed(cumulative[1])}</b> 張</span>`;
    const width=Math.max(260,Math.min(1100,body.clientWidth||600));
    charts.innerHTML=priceChart(rows,width,selected)+flowChart(rows,width,selected,3,'大單每分鐘買賣超')+cumulativeChart(rows,width,selected);
    charts.querySelectorAll('svg').forEach(svg=>{
      svg.addEventListener('click',event=>{
        const rect=svg.getBoundingClientRect(),minute=540+Math.max(0,Math.min(1,((event.clientX-rect.left)/rect.width*width-52)/(width-66)))*270;
        selected=rows.reduce((a,b)=>Math.abs(a-minute)<Math.abs(b[0]-minute)?a:b[0],rows[0][0]);following=selected===rows.at(-1)[0];render();
      });
    });
  }
  const coord=(width,minute)=>52+(minute-540)/270*(width-66);
  function axes(width,bottom){
    return [540,600,660,720,780,810].filter((m,i)=>width>420||[0,2,5].includes(i)).map(m=>`<text x="${coord(width,m)}" y="${bottom+19}" text-anchor="${m===810?'end':'middle'}">${time(m)}</text>`).join('');
  }
  function guide(width,minute,top,bottom){return `<line class="flow-guide" x1="${coord(width,minute)}" x2="${coord(width,minute)}" y1="${top}" y2="${bottom}"/>`;}
  function priceChart(rows,width,minute){
    const prices=rows.map(row=>row[1]),low=Math.min(...prices),high=Math.max(...prices),pad=Math.max((high-low)*.12,high*.002),bottom=156;
    const y=p=>16+(high+pad-p)/(high-low+pad*2)*140;
    const maxVol=Math.max(...rows.map(r=>r[2]),1),barWidth=Math.max(.7,(width-66)/271*.8);
    let content=[low,(low+high)/2,high].filter((n,i,a)=>a.indexOf(n)===i).map(p=>`<line class="flow-grid" x1="52" x2="${width-14}" y1="${y(p)}" y2="${y(p)}"/><text x="45" y="${y(p)+4}" text-anchor="end">${num(p)}</text>`).join('');
    content+=`<polyline class="flow-price-line" points="${rows.map(r=>`${coord(width,r[0])},${y(r[1])}`).join(' ')}"/>`;
    const selectedRow=rows.find(row=>row[0]===minute);
    content+=`<circle cx="${coord(width,minute)}" cy="${y(selectedRow[1])}" r="4" class="flow-price-dot"/>`;
    content+=rows.map(r=>`<rect class="flow-volume" x="${coord(width,r[0])-barWidth/2}" y="${214-r[2]/maxVol*38}" width="${barWidth}" height="${r[2]/maxVol*38}"/>`).join('');
    content+=`<text x="45" y="189" text-anchor="end">量</text>`+guide(width,minute,12,214)+axes(width,214);
    return `<div class="flow-plot"><h4>股價與成交量</h4><svg viewBox="0 0 ${width} 240" role="img" aria-label="${escape(active)} ${escape(bridge.read(active).date)} 盤中股價與每分鐘成交量">${content}</svg></div>`;
  }
  function flowChart(rows,width,minute,column,title){
    const values=rows.map(r=>r[column]-r[column+1]),max=Math.max(1,...values.map(Math.abs)),zero=58,scale=42/max,bw=Math.max(.7,(width-66)/271*.8);
    let content=[max,0,-max].map(value=>`<line class="${value===0?'flow-zero':'flow-grid'}" x1="52" x2="${width-14}" y1="${zero-value*scale}" y2="${zero-value*scale}"/><text x="45" y="${zero-value*scale+4}" text-anchor="end">${num(value)}</text>`).join('');
    content+=rows.map((r,i)=>`<rect class="${values[i]>=0?'flow-buy-bar':'flow-sell-bar'}" x="${coord(width,r[0])-bw/2}" y="${Math.min(zero,zero-values[i]*scale)}" width="${bw}" height="${Math.abs(values[i])*scale}"/>`).join('');
    content+=guide(width,minute,12,103)+axes(width,103);
    return `<div class="flow-plot"><h4>${title}<small>張</small></h4><svg viewBox="0 0 ${width} 129" role="img" aria-label="${escape(active)} ${title}，紅色買超、綠色賣超">${content}</svg></div>`;
  }
  function cumulativeChart(rows,width,minute){
    let total=0;const values=rows.map(row=>total+=row[5]-row[6]);
    const high=Math.max(0,...values),low=Math.min(0,...values),span=Math.max(1,high-low),y=value=>16+(high-value)/span*88,zero=y(0);
    const points=rows.map((row,i)=>`${coord(width,row[0])},${y(values[i])}`).join(' ');
    const area=`${coord(width,rows[0][0])},${zero} ${points} ${coord(width,rows.at(-1)[0])},${zero}`;
    const buyId='flow-buy-'+active,sellId='flow-sell-'+active;
    let content=`<defs><clipPath id="${buyId}"><rect x="52" y="0" width="${width-66}" height="${zero}"/></clipPath><clipPath id="${sellId}"><rect x="52" y="${zero}" width="${width-66}" height="${120-zero}"/></clipPath></defs>`;
    content+=[high,0,low].filter((value,i,a)=>a.indexOf(value)===i).map(value=>`<line class="${value===0?'flow-zero':'flow-grid'}" x1="52" x2="${width-14}" y1="${y(value)}" y2="${y(value)}"/><text x="45" y="${y(value)+4}" text-anchor="end">${num(value)}</text>`).join('');
    content+=`<polygon points="${area}" fill="#eedcdf" clip-path="url(#${buyId})"/><polygon points="${area}" fill="#dbeae4" clip-path="url(#${sellId})"/><polyline points="${points}" fill="none" stroke="#a33e46" stroke-width="1.8" clip-path="url(#${buyId})"/><polyline points="${points}" fill="none" stroke="#286d59" stroke-width="1.8" clip-path="url(#${sellId})"/>`;
    content+=guide(width,minute,12,104)+axes(width,104);
    return `<div class="flow-plot"><h4>小單累計買賣超<small>張</small></h4><svg viewBox="0 0 ${width} 130" role="img" aria-label="${escape(active)} 小單累計買賣超，紅色買超、綠色賣超">${content}</svg></div>`;
  }
  window.addEventListener('exposure-holdings-changed',sync);
  window.addEventListener('exposure-stock-flow',render);
  window.addEventListener('exposure-stock-flow-reset',()=>{active='';selected=null;following=true;host.querySelectorAll('details.stock-flow').forEach(detail=>{detail.open=false;});});
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>render()).observe(host);
  sync();
})();
