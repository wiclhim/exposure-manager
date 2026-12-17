(()=>{'use strict';
  const historyStore=window.exposureMarginHistory,legacyCacheKey='exposureMarginCache.v3';
  let payload=null,range=60,mobile=window.matchMedia('(max-width:640px)').matches,historyVersion=0,refreshing=false,nextRefresh=0,marginFailed=false;
  let vixData=[],vixRows=[],marketDays=60,vixFailed=false,vixGeometry=null,marginRows=[],selectedMarginDate=null,chartGeometry=null,resizeFrame=null;
  const panel=document.createElement('article');panel.className='panel margin-panel';
  panel.innerHTML=`<div class="panel-top"><h2>上市櫃融資水位</h2><button type="button" class="secondary-button small" id="marginRefresh">更新資料</button></div><p id="marginStatus" class="margin-status" role="status">正在取得盤後資料…</p><div id="marginContent"></div>
    <details class="margin-details"><summary>資料說明與明細</summary><div class="margin-details-body"><p id="marginCoverage"></p><div id="marginExtraStats"></div><h3>選取日期明細</h3><p id="marginSelectedDetails">尚未選取資料。</p><h3>計算方式</h3><p>融資餘額為上市與上櫃同日金額合計；任一市場缺資料時，該日留白。日增減為相鄰資料日之差；近 5 日比較最新與 5 個交易日前。20 日均線不足 20 筆時不繪製。</p><p>近一年高點採最新資料日往前 364 日的最高融資合計，完整資料不足時不比較。融資維持率採 FinLab 估算，使用同一來源的歷史數列；未取得的日期留白，不跨缺口連線。</p><p>資料來源：<a href="https://www.twse.com.tw/zh/trading/margin/mi-margn.html" target="_blank" rel="noopener noreferrer">證交所</a>、<a href="https://www.tpex.org.tw/zh-tw/market-infomation.html" target="_blank" rel="noopener noreferrer">櫃買中心</a>、<a href="https://finlab.finance/tools/margin-maintenance-ratio" target="_blank" rel="noopener noreferrer">FinLab</a>。僅供觀察，不更動 Beta 規則。</p></div></details>`;
  document.querySelector('.combined-market-panel').insertAdjacentElement('afterend',panel);
  const $=id=>document.getElementById(id),fmt=n=>n==null?'—':Number(n).toLocaleString('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2}),signed=n=>n==null?'—':`${n>0?'+':''}${fmt(n)}`,color=n=>n>0?'#8F343E':n<0?'#2B6E5B':'#5F5C56';
  const vix=document.createElement('details');vix.className='margin-vix';
  vix.innerHTML='<summary><span id="vixHeading" title="臺指選擇權波動率指數">VIXTWN</span><strong id="vixLatest">—</strong><span id="vixLatestDate"></span><span class="margin-vix-toggle">查看走勢</span></summary><div class="margin-vix-body"><div class="margin-toolbar"><span id="vixRangeDates" class="vix-range-dates"></span></div><div id="vixChart" class="margin-chart"></div><p id="vixReading" class="vix-selected-reading" aria-live="polite">正在取得期交所收盤資料…</p><small>與 0050、加權指數共用下方日期拖曳桿。<br><a href="https://www.taifex.com.tw/indes/index.aspx" target="_blank" rel="noopener noreferrer">臺灣期貨交易所</a> · 臺指選擇權波動率指數，日收盤值（點）</small></div>';
  document.querySelector('.index-price-panel').insertAdjacentElement('beforeend',vix);
  const sharedInspector=window.exposureMarketInspector ||= MarketLevelChart.createInspector({cursor:$('marketCursor'),reading:$('marketInspect')});
  sharedInspector.addReading({label:'VIXTWN',unit:'點',read:date=>vixData.find(row=>row.date===date),onSelect:inspectVix});

  function visibleRows(rows,days=range){
    const latest=rows.at(-1);if(!latest)return [];
    const start=new Date(latest.date+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-364);
    return rows.filter(row=>row.date>=start.toISOString().slice(0,10)).slice(-days);
  }
  function chartWidth(){return Math.max(220,Math.floor($('marginContent').clientWidth||(mobile?320:900)));}
  function inspectVix(date,row){
    $('vixReading').textContent=`${date} · VIXTWN ${row?fmt(row.close)+' 點':'未提供當日資料'}${vixFailed?' · 更新失敗，保留上次資料':''}`;
    const g=vixGeometry;if(!g)return;
    const visible=date>=g.from&&date<=g.to,x=g.x(date),guide=$('vixDateGuide'),dot=$('vixSelectedPoint');
    guide.setAttribute('visibility',visible?'visible':'hidden');guide.setAttribute('x1',x);guide.setAttribute('x2',x);
    dot.setAttribute('visibility',visible&&row?'visible':'hidden');
    if(row){dot.setAttribute('cx',x);dot.setAttribute('cy',g.y(row.close));}
  }
  function renderVix(){
    const domain=window.exposureMarketWindow?.()||MarketLevelChart.dateWindow(marketDays,vixData.map(row=>row.date)),last=vixData.at(-1);
    vixRows=domain?vixData.filter(row=>row.date>=domain.from&&row.date<=domain.to):[];
    $('vixRangeDates').textContent=domain?`${domain.from} — ${domain.to}`:'';
    $('vixLatest').textContent=last?fmt(last.close):'—';$('vixLatestDate').textContent=last?last.date.slice(5).replace('-','/')+(vixFailed?' · 更新失敗':''):(vixFailed?'暫無資料':'');
    if(!vixRows.length){vixGeometry=null;$('vixChart').replaceChildren();$('vixReading').textContent=vixFailed?'資料暫時無法取得，可按「更新資料」重試。':'此區間尚無 VIXTWN 日線。';sharedInspector.refresh();return;}
    const chartWidth=$('vixChart').clientWidth||$('indexPriceSvg').clientWidth||(mobile?320:450);
    const {w:width,left,right,x,labels}=MarketLevelChart.dateAxis(chartWidth,domain.from,domain.to);
    const height=145,values=vixRows.map(row=>row.close),low=Math.min(...values),high=Math.max(...values),pad=Math.max(1,(high-low)*.12),bottom=Math.max(0,low-pad),top=high+pad;
    const y=value=>10+(top-value)/(top-bottom)*105;
    vixGeometry={x,y,...domain};
    const calendar=[...new Set([...(domain.calendar||[]),...vixRows.map(row=>row.date)])].sort().filter(date=>date>=domain.from&&date<=domain.to),byDate=new Map(vixRows.map(row=>[row.date,row]));
    let svg=[bottom,(top+bottom)/2,top].map(n=>`<line x1="${left}" x2="${right}" y1="${y(n)}" y2="${y(n)}" stroke="#E4E1D9"/><text x="${left-7}" y="${y(n)+4}" text-anchor="end">${fmt(n)}</text>`).join('');
    let segment=[];
    function flush(){if(segment.length===1)svg+=`<circle cx="${x(segment[0].date)}" cy="${y(segment[0].close)}" r="2.5" fill="#2E5D7A"/>`;else if(segment.length)svg+=`<polyline points="${segment.map(row=>`${x(row.date)},${y(row.close)}`).join(' ')}" fill="none" stroke="#2E5D7A" stroke-width="2" stroke-linejoin="round"/>`;segment=[];}
    for(const date of calendar){const row=byDate.get(date);if(row)segment.push(row);else flush();}flush();
    svg+=`<line id="vixDateGuide" x1="${right}" x2="${right}" y1="6" y2="120" stroke="#B59862" stroke-dasharray="3 4"/><circle id="vixSelectedPoint" r="3.5" fill="#2E5D7A" stroke="#FDFCFA" stroke-width="1.5" visibility="hidden"/>`;
    svg+=labels(138);
    calendar.forEach((date,i)=>{const l=i?(x(calendar[i-1])+x(date))/2:left,r=i===calendar.length-1?right:(x(date)+x(calendar[i+1]))/2,row=byDate.get(date);svg+=`<rect data-vix-date="${date}" x="${l}" y="6" width="${r-l}" height="114" fill="transparent"><title>${date} · ${row?fmt(row.close)+' 點':'未提供當日資料'}</title></rect>`;});
    $('vixChart').innerHTML=`<svg viewBox="0 0 ${width} ${height}" role="img" data-from="${domain.from}" data-to="${domain.to}" aria-label="VIXTWN 每日收盤走勢，與加權指數共用日期">${svg}</svg>`;
    sharedInspector.refresh();
  }
  function showVix(rows){vixData=rows;window.dispatchEvent(new CustomEvent('exposure-vix-close',{detail:rows.at(-1)??null}));renderVix();}
  async function refreshVix(version){
    try{const response=await fetch('/api/vix?v=2');if(!response.ok)throw Error('VIXTWN unavailable');const {data}=await response.json();if(version!==historyVersion)return;
      if(!Array.isArray(data)||!data.length||!data.every(row=>/^\d{4}-\d{2}-\d{2}$/.test(row?.date)&&Number.isFinite(row.close)&&row.close>0))throw Error('Invalid VIXTWN data');vixFailed=false;showVix(historyStore.mergeVix(data));
    }catch{if(version!==historyVersion)return;vixFailed=true;renderVix();}
  }
  function inspect(index){
    if(!marginRows.length||!Number.isFinite(index))return;
    const i=Math.max(0,Math.min(marginRows.length-1,Math.round(index))),row=marginRows[i];selectedMarginDate=row.date;
    const money=value=>value==null?'未提供':`${fmt(value)} 億元`;
    const detail=`${row.date}｜融資 ${money(row.balance)}（上市 ${money(row.listedBalance)}／上櫃 ${money(row.otcBalance)}）｜日增減 ${row.change==null?'未提供':signed(row.change)+' 億元'}｜20 日均線 ${money(row.ma20)}｜融資維持率 ${row.financingRate==null?'未提供':fmt(row.financingRate)+'%'}`;
    $('marginInspect').textContent=`${row.date} · 餘額 ${fmt(row.balance)} 億 · 增減 ${signed(row.change)} 億 · 維持率 ${fmt(row.financingRate)}%`;
    $('marginSelectedDetails').textContent=detail;$('marginCursor').value=i;$('marginCursor').setAttribute('aria-valuetext',detail);
    const g=chartGeometry,x=g.left+i/Math.max(1,marginRows.length-1)*(g.right-g.left);
    $('marginDateGuide').setAttribute('x1',x);$('marginDateGuide').setAttribute('x2',x);
  }
  function render(){
    if(!payload){marginRows=[];selectedMarginDate=null;$('marginStatus').textContent=marginFailed?'更新失敗，暫無已存資料':'尚無融資日線';$('marginContent').textContent='';$('marginCoverage').textContent='可按「更新資料」取得盤後資料。';$('marginExtraStats').textContent='';$('marginSelectedDetails').textContent='尚無資料。';return;}
    const all=payload.data,rows=visibleRows(all),s=MarginData.summary(all),last=s.last,latest=all.at(-1),annual=MarginData.annualHigh(all),rates=rows.filter(r=>Number.isFinite(r.financingRate)),lastRate=all.findLast(r=>Number.isFinite(r.financingRate));marginRows=rows;
    const balanceCount=rows.filter(row=>row.balance!=null).length,stale=last&&(Date.now()-Date.parse(last.date+'T00:00:00+08:00'))/86400000>7;
    const warnings=[marginFailed?'更新失敗，保留上次資料':'',stale?'資料較舊':'',latest?.balance==null?'合計待補':'',latest?.financingRate==null?'維持率待補':'',payload.balanceSource==='FinMind'?'備援資料':'',payload.historyIncomplete||payload.maintenance?.historyIncomplete?'歷史未齊':''].filter(Boolean);
    $('marginStatus').textContent=`${latest?.date||'暫無資料'} 盤後${warnings.length?' · '+warnings.join(' · '):''}`;
    const width=chartWidth(),left=70,right=width-10,plotWidth=right-left,values=rows.flatMap(r=>[r.balance,r.ma20]).filter(v=>v!=null),min=values.length?Math.min(...values):0,max=values.length?Math.max(...values):1,pad=Math.max((max-min)*.15,1),lo=min-pad,hi=max+pad;
    const x=i=>left+i/Math.max(1,rows.length-1)*plotWidth,y=value=>24+(hi-value)/(hi-lo)*78;
    chartGeometry={left,right};
    let svg='<text x="0" y="13">融資餘額（億元）</text>';
    svg+=`<line x1="${right-108}" x2="${right-94}" y1="9" y2="9" stroke="#2B6E5B" stroke-width="2"/><text x="${right-90}" y="13">餘額</text><line x1="${right-55}" x2="${right-41}" y1="9" y2="9" stroke="#8A6525" stroke-dasharray="4 3"/><text x="${right}" y="13" text-anchor="end">20 日線</text>`;
    if(values.length){
      [0,.5,1].forEach(f=>{const n=lo+(hi-lo)*f;svg+=`<line x1="${left}" x2="${right}" y1="${y(n)}" y2="${y(n)}" stroke="#E4E1D9"/><text x="${left-7}" y="${y(n)+4}" text-anchor="end">${fmt(n)}</text>`;});
      for(const [key,stroke,dash]of [['balance','#2B6E5B',''],['ma20','#8A6525','4 3']])for(const group of MarginData.segments(rows,key)){const points=group.map(({row,index})=>`${x(index)},${y(row[key])}`).join(' ');svg+=group.length===1?`<circle cx="${x(group[0].index)}" cy="${y(group[0].row[key])}" r="2.5" fill="${stroke}"/>`:`<polyline points="${points}" fill="none" stroke="${stroke}" stroke-width="${key==='balance'?2:1.5}" stroke-dasharray="${dash}"/>`;}
    }else svg+=`<text x="${left}" y="66">尚無同日合計</text>`;
    svg+='<text x="0" y="122">單日增減（億元）</text>';
    const changes=rows.map(row=>row.change).filter(Number.isFinite);
    if(changes.length){
      const upper=Math.max(0,...changes),lower=Math.min(0,...changes);
      const top=132,bottom=170,barY=value=>upper===lower?(top+bottom)/2:top+(upper-value)/(upper-lower)*(bottom-top);
      const zero=barY(0),barWidth=Math.min(10,plotWidth*.74/rows.length);
      svg+=`<line data-margin-zero x1="${left}" x2="${right}" y1="${zero}" y2="${zero}" stroke="#928D84"/>`;
      // Keep both extrema legible when one is too close to the zero line.
      const ticks=[...new Set([upper,0,lower])];
      for(const n of ticks){
        if(n===0&&ticks.length===3&&Math.min(zero-top,bottom-zero)<12)continue;
        svg+=`<text x="${left-7}" y="${barY(n)+4}" text-anchor="end">${signed(n)}</text>`;
      }
      rows.forEach((row,i)=>{
        if(!Number.isFinite(row.change)||row.change===0)return;
        const end=barY(row.change);
        svg+=`<rect x="${x(i)-barWidth/2}" y="${Math.min(zero,end)}" width="${barWidth}" height="${Math.abs(end-zero)}" fill="${color(row.change)}"/>`;
      });
    }else svg+=`<text x="${left}" y="155">尚無單日增減資料</text>`;
    svg+='<text x="0" y="189">融資維持率（估算）</text>';
    if(rates.length){const low=Math.min(...rates.map(r=>r.financingRate)),high=Math.max(...rates.map(r=>r.financingRate)),padding=Math.max(.5,(high-low)*.15),bottom=low-padding,top=high+padding,rateY=value=>207+(top-value)/(top-bottom)*44;
      [bottom,top].forEach(n=>{svg+=`<line x1="${left}" x2="${right}" y1="${rateY(n)}" y2="${rateY(n)}" stroke="#E4E1D9"/><text x="${left-7}" y="${rateY(n)+4}" text-anchor="end">${fmt(n)}%</text>`;});
      for(const group of MarginData.segments(rows,'financingRate')){svg+=`<polyline data-maintenance-line points="${group.map(({row,index})=>`${x(index)},${rateY(row.financingRate)}`).join(' ')}" fill="none" stroke="#6F5A82" stroke-width="2" stroke-linejoin="round"/>`;if(group.length===1)svg+=`<circle cx="${x(group[0].index)}" cy="${rateY(group[0].row.financingRate)}" r="2.5" fill="#6F5A82"/>`;}
    }else svg+=`<text x="${left}" y="233">尚無維持率資料</text>`;
    [...new Set(width<320?[0,rows.length-1]:[0,Math.round((rows.length-1)/2),rows.length-1])].forEach(i=>{svg+=`<text x="${x(i)}" y="273" text-anchor="${i===0?'start':i===rows.length-1?'end':'middle'}">${rows[i].date.slice(5).replace('-','/')}</text>`;});
    svg+=`<line id="marginDateGuide" x1="${right}" x2="${right}" y1="18" y2="253" stroke="#B59862" stroke-width="1" stroke-dasharray="3 4"/>`;
    rows.forEach((row,i)=>{const step=plotWidth/Math.max(1,rows.length-1),l=rows.length===1?left:Math.max(left,x(i)-step/2),r=rows.length===1?right:Math.min(right,x(i)+step/2);svg+=`<rect data-margin-point="${i}" x="${l}" y="18" width="${r-l}" height="235" fill="transparent"><title>${row.date} · 餘額 ${fmt(row.balance)} 億元 · 增減 ${signed(row.change)} 億元 · 維持率 ${fmt(row.financingRate)}%</title></rect>`;});
    const rateDate=lastRate&&lastRate.date!==last?.date?' · '+lastRate.date.slice(5).replace('-','/'):'';
    $('marginContent').innerHTML=`<div class="margin-hero"><span>融資餘額${last&&last.date!==latest.date?' · '+last.date:''}</span><strong>${fmt(last?.balance)}<small>億元</small></strong><div class="margin-market-split">上市 ${fmt(last?.listedBalance)} ＋ 上櫃 ${fmt(last?.otcBalance)}</div></div>
      <div class="margin-summary"><div><span>單日增減</span><strong style="color:${color(s.dayChange)}">${signed(s.dayChange)}<small>億元</small></strong><small>上市 ${signed(s.listedDayChange)}／上櫃 ${signed(s.otcDayChange)}</small></div><div><span>融資維持率</span><strong>${fmt(lastRate?.financingRate)}<small>%</small></strong><small>FinLab 估算${rateDate}</small></div></div>
      <div class="margin-toolbar"><div class="index-range">${[60,120,252].map(n=>`<button type="button" data-margin-days="${n}" aria-pressed="${range===n}">${n===252?'近一年':`近 ${n} 日`}</button>`).join('')}</div><div class="margin-year-distance"><span>距近一年高點</span><strong id="marginYearDistance">${annual.distance==null?'—':annual.distance.toFixed(2)+'%'}</strong></div></div>
      <div class="margin-chart"><svg viewBox="0 0 ${width} 282" role="img" aria-label="上市櫃融資餘額、20 日均線、單日增減及融資維持率（FinLab 估算）趨勢">${svg}</svg></div><div class="margin-inspector"><label for="marginCursor">查看日期</label><input id="marginCursor" type="range" min="0" max="${rows.length-1}" value="${rows.length-1}" step="1"/><output id="marginInspect" for="marginCursor" aria-live="polite"></output></div>`;
    $('marginCoverage').textContent=`${rows[0].date} — ${rows.at(-1).date}；融資合計 ${balanceCount}/${rows.length} 筆，維持率 ${rates.length}/${rows.length} 筆。${annual.complete?'':'近一年資料未齊，暫無高點比較。'}${balanceCount<rows.length?'缺少同日上市或上櫃資料的日期留白。':''}${payload.otcError?'櫃買更新失敗，保留已存資料。':''}${payload.maintenance?.error?'維持率更新失敗，保留已存資料。':''}${payload.historyIncomplete||payload.maintenance?.historyIncomplete?'歷史資料未補齊。':''}`;
    $('marginExtraStats').innerHTML=`<dl><div><dt>近 5 個交易日增減</dt><dd>${signed(s.fiveChange)} 億元（${s.fivePercent==null?'—':signed(s.fivePercent)+'%'}）</dd></div><div><dt>單日增減比例</dt><dd>${s.dayPercent==null?'—':signed(s.dayPercent)+'%'}</dd></div><div><dt>近一年最高餘額</dt><dd id="marginYearHigh">${annual.high?fmt(annual.high.balance)+' 億元 · '+annual.high.date:'資料未齊'}</dd></div><div><dt>融資合計資料日</dt><dd>${last?.date||'—'}</dd></div><div><dt>維持率資料日</dt><dd>${lastRate?.date||'—'}</dd></div><div><dt>上市融資來源</dt><dd>${payload.balanceSource==='FinMind'?'FinMind 備援':'證交所'}</dd></div></dl>`;
    const selected=rows.findIndex(row=>row.date===selectedMarginDate);inspect(selected<0?rows.length-1:selected);
  }
  function renderMargin(rows,metadata={}){const data=rows.map(row=>({...row,financingRate:row.financingSource==='FinLab'?row.financingRate:null})),latest=data.findLast(row=>Number.isFinite(row.financingRate));payload=data.length?{...metadata,data,maintenance:{...metadata.maintenance,latest}}:null;render();}
  async function refresh(version){
    try{const response=await fetch('/api/margin?v=6',{signal:AbortSignal.timeout(32000)}),data=await response.json();if(version!==historyVersion)return;
      if(!response.ok||data.version!==6||!Array.isArray(data.data)||data.data.length<2)throw Error('融資資料暫時無法取得');marginFailed=false;renderMargin(historyStore.mergeMargin(data.data),data);return true;
    }catch{if(version!==historyVersion)return;marginFailed=true;render();return false;}
  }
  async function refreshCharts(force=false){
    if(refreshing||document.hidden||(!force&&Date.now()<nextRefresh))return;
    const button=$('marginRefresh'),version=historyVersion,due=MarketQuotes.expectedClosingDay(),latestMargin=payload?.data.at(-1);
    const updateMargin=force||!latestMargin||latestMargin.date<due||latestMargin.balance==null||latestMargin.financingRate==null||payload?.balanceSource==='FinMind'||payload?.historyIncomplete||!MarginData.annualHigh(payload.data).complete;
    const updateVix=force||vixData.length<120||vixData.at(-1).date<due;if(!updateMargin&&!updateVix)return;
    refreshing=true;button.disabled=true;
    try{const [success]=await Promise.all([updateMargin?refresh(version):true,updateVix?refreshVix(version):null]),latest=payload?.data.at(-1),incomplete=!success||!latest||latest.date<due||latest.balance==null||latest.financingRate==null||payload?.balanceSource==='FinMind'||payload?.historyIncomplete||!MarginData.annualHigh(payload.data).complete;nextRefresh=Date.now()+(incomplete?300000:3600000);}
    finally{refreshing=false;button.disabled=false;}
  }
  panel.addEventListener('click',e=>{const button=e.target.closest('[data-margin-days]');if(button){range=Number(button.dataset.marginDays);render();}const point=e.target.closest('[data-margin-point]');if(point)inspect(Number(point.dataset.marginPoint));});
  panel.addEventListener('input',event=>{if(event.target.id==='marginCursor')inspect(Number(event.target.value));});
  panel.addEventListener('pointermove',e=>{const point=e.target.closest('[data-margin-point]');if(point)inspect(Number(point.dataset.marginPoint));});
  function selectVixPoint(event){const point=event.target.closest('[data-vix-date]');if(point)sharedInspector.selectDate(point.dataset.vixDate);}
  $('vixChart').addEventListener('click',selectVixPoint);$('vixChart').addEventListener('pointermove',selectVixPoint);
  vix.addEventListener('toggle',()=>{if(vix.open)renderVix();});
  window.addEventListener('exposure-market-window',renderVix);
  window.addEventListener('exposure-market-range',event=>{if([60,120,252].includes(event.detail)){marketDays=event.detail;renderVix();}});
  $('marginRefresh').addEventListener('click',()=>refreshCharts(true));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshCharts();});window.addEventListener('online',()=>{nextRefresh=0;void refreshCharts();});
  setInterval(()=>{if(!document.hidden)void refreshCharts();},300000);
  window.matchMedia('(max-width:640px)').addEventListener('change',e=>{mobile=e.matches;render();renderVix();});
  window.addEventListener('resize',()=>{if(resizeFrame===null)resizeFrame=requestAnimationFrame(()=>{resizeFrame=null;render();renderVix();});});
  function showSavedHistory(){vixFailed=false;marginFailed=false;renderMargin(historyStore.readMargin());showVix(historyStore.readVix());}
  window.addEventListener('exposure-market-history-changed',()=>{historyVersion++;showSavedHistory();});
  try{const cached=JSON.parse(sessionStorage.getItem(legacyCacheKey)||'null');if(!historyStore.readMargin().length&&cached?.payload?.version===3&&Array.isArray(cached.payload.data))historyStore.mergeMargin(cached.payload.data);sessionStorage.removeItem(legacyCacheKey);}catch{}
  showSavedHistory();
  refreshCharts();
})();
