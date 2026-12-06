(()=>{
  'use strict';
  const store=window.exposureSentimentHistory;
  if(!store||document.getElementById('cnnSentimentPanel'))return;
  const INTERVAL=15*60000;
  let data=store.read(),range=60,version=0,active=null,lastAttempt=0,failure='';
  let selected=-1,visible={dates:[],fear:[],putCall:[]},chartWidth=0;
  const panel=document.createElement('article');panel.className='panel cnn-sentiment-panel';panel.id='cnnSentimentPanel';
  panel.setAttribute('aria-labelledby','cnnSentimentTitle');
  panel.innerHTML=`
    <div class="panel-top"><h2 id="cnnSentimentTitle">美股市場情緒</h2><button type="button" class="secondary-button small" id="cnnSentimentRefresh">更新資料</button></div>
    <p id="cnnSentimentStatus" class="cnn-status" role="status"></p>
    <div class="cnn-summary">
      <section><h3>恐懼貪婪指數</h3><p class="cnn-reading"><strong id="cnnFearValue">—</strong><span id="cnnFearRating" class="cnn-layer-badge"></span></p><p class="cnn-updated" id="cnnFearTime"></p></section>
      <section><h3>Put/Call 比率</h3><p class="cnn-reading"><strong id="cnnPutValue">—</strong><span id="cnnPutRating"></span></p><p class="cnn-updated" id="cnnPutTime"></p></section>
    </div>
    <aside class="cnn-personal-notes" aria-labelledby="cnnPersonalNotesTitle">
      <h3 id="cnnPersonalNotesTitle">我的操作備註</h3>
      <ul>
        <li><strong>全力做多</strong> · 恐懼貪婪指數 &lt; 15，且 <span class="cnn-note-condition">Put/Call &gt; 0.90</span>。</li>
        <li><strong>提高現金比例</strong> · 恐懼貪婪指數 &gt; 55，且 <span class="cnn-note-condition">Put/Call &lt; 0.65</span>。</li>
      </ul>
    </aside>
    <div class="cnn-toolbar"><div class="cnn-ranges" role="group" aria-label="美股情緒走勢區間"><button type="button" data-cnn-range="60" aria-pressed="true">近60日</button><button type="button" data-cnn-range="120" aria-pressed="false">近120日</button><button type="button" data-cnn-range="252" aria-pressed="false">近一年</button></div><span id="cnnSentimentDates"></span></div>
    <section class="cnn-plot"><h3>恐懼貪婪指數走勢 <small>0–100 分，低分恐懼、高分貪婪</small></h3><p id="cnnFearNow" class="cnn-fear-now"></p><div id="cnnFearChart" class="cnn-chart"></div><ol id="cnnFearLegend" class="cnn-layer-legend" aria-label="恐懼貪婪五層分界">${CnnSentiment.FEAR_LAYERS.map(layer=>`<li data-fear-layer="${layer.id}" aria-current="false"><span>${layer.label}</span><small>${layer.range.replace('<','&lt;')}</small></li>`).join('')}</ol></section>
    <section class="cnn-plot cnn-put-plot"><h3>Put/Call 比率走勢 <small>5 日平均；虛線為 1.00 參考值</small></h3><p id="cnnPutCoverage" class="cnn-coverage"></p><div id="cnnPutChart" class="cnn-chart"></div></section>
    <div class="cnn-inspector"><label for="cnnSentimentCursor">查看日期</label><input id="cnnSentimentCursor" type="range" min="0" max="0" value="0" disabled/><output id="cnnSentimentInspect" for="cnnSentimentCursor" aria-live="polite"></output></div>
    <details class="cnn-explanation"><summary>指標與更新方式</summary><p>恐懼貪婪指數綜合七項美股指標。底色以原始分數分層：未滿25為極度恐懼、25至未滿45為恐懼、45至未滿55為中性、55至未滿75為貪婪、75以上為極度貪婪。框線標示最新值所在層，圖上白邊圓點標示最新位置；查看歷史時，下方讀數另列該日層級。</p><p>Put/Call 顯示 CNN 的 5 日平均賣權／買權比率，與 0–100 分的情緒評分不同。</p><p>圖表保留 CNN 日線的日期標記，同一資料日保留最新一筆；上方另列來源更新的美東與台灣時間。兩種指標可能有不同資料日期，未提供的日期留白、不補線。近60日、近120日以資料日計算；近一年取最新資料日往前一年。</p><p>停留在總覽頁時會每 15 分鐘自動檢查更新，切換分頁或背景時暫停。已儲存走勢會包含在「下載備份檔案」中；更新失敗時保留原資料及來源時間。這是市場觀察資料，採用 Beta 建議仍由你確認。</p></details>
    <p class="cnn-source">資料來源：<a href="https://edition.cnn.com/markets/fear-and-greed" target="_blank" rel="noopener noreferrer">CNN Fear &amp; Greed Index</a></p>`;
  document.querySelector('.margin-panel').insertAdjacentElement('afterend',panel);
  const $=id=>document.getElementById(id);
  const format=(value,digits=0)=>value==null?'—':Number(value).toLocaleString('zh-TW',{minimumFractionDigits:digits,maximumFractionDigits:digits});
  const dateTime=(time,zone)=>new Intl.DateTimeFormat('zh-TW',{timeZone:zone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(time));
  function sourceTime(time){return time?`美東 ${dateTime(time,'America/New_York')}／台灣 ${dateTime(time,'Asia/Taipei')}`:'尚無來源時間';}
  function foreground(){return !document.hidden&&document.getElementById('page-overview').classList.contains('active');}
  function status(){
    $('cnnSentimentStatus').textContent=active?(data?'正在更新，顯示已儲存資料…':'正在讀取 CNN 資料…'):failure?`${failure}${data?'，保留上次資料。':'，可稍後重試或查看 CNN 原頁。'}`:data?'CNN 來源時間分別列於下方；停留在總覽頁時每 15 分鐘自動檢查。':'尚無 CNN 資料，可按「更新資料」取得。';
    panel.classList.toggle('cnn-update-failed',Boolean(failure));
  }
  function chart(values,key){
    const width=Math.max(260,Math.min(1100,Math.round($('cnnFearChart').getBoundingClientRect().width||800)));
    chartWidth=width;
    const left=42,right=width-12,top=12,bottom=168,height=198;
    const valid=values.filter(Number.isFinite);
    if(!valid.length)return '<p class="cnn-empty">尚無此區間資料，缺少日期不補值。</p>';
    const low=key==='fear'?0:Math.max(0,Math.min(...valid,1)-.06),high=key==='fear'?100:Math.max(...valid,1)+.06;
    const x=i=>left+i/Math.max(1,visible.dates.length-1)*(right-left),y=v=>top+(high-v)/(high-low)*(bottom-top);
    const ticks=key==='fear'?[0,25,45,55,75,100]:[low,(low+high)/2,high];
    let svg=key==='fear'?CnnSentiment.FEAR_LAYERS.map(layer=>`<rect data-fear-layer="${layer.id}" class="cnn-fear-band" x="${left}" y="${y(layer.max)}" width="${right-left}" height="${y(layer.min)-y(layer.max)}"/>`).join(''):'';
    svg+=ticks.map(value=>`<line x1="${left}" x2="${right}" y1="${y(value)}" y2="${y(value)}" class="cnn-grid"/><text x="${left-9}" y="${y(value)+4}" text-anchor="end">${format(value,key==='fear'?0:2)}</text>`).join('');
    if(key==='putCall')svg+=`<line x1="${left}" x2="${right}" y1="${y(1)}" y2="${y(1)}" class="cnn-reference"/>`;
    let segment=[];
    const flush=()=>{if(segment.length===1)svg+=`<circle cx="${segment[0][0]}" cy="${segment[0][1]}" r="2.5" class="cnn-series-point"/>`;else if(segment.length)svg+=`<polyline points="${segment.map(pair=>pair.join(',')).join(' ')}" class="cnn-series"/>`;segment=[];};
    values.forEach((value,i)=>{if(value==null)flush();else segment.push([x(i),y(value)]);});flush();
    if(key==='fear'&&data?.fear){
      const latest=visible.dates.indexOf(CnnSentiment.dateOf(data.fear.time)),layer=CnnSentiment.fearLayer(data.fear.value);
      if(latest>=0&&layer)svg+=`<circle data-cnn-latest="fear" data-fear-layer="${layer.id}" cx="${x(latest)}" cy="${y(data.fear.value)}" r="4.5" class="cnn-fear-latest"><title>最新 ${format(data.fear.value,1)} 分 · ${layer.label}</title></circle>`;
    }
    const last=visible.dates.length-1;
    const labels=[...new Set(width<500?[0,Math.round(last/2),last]:[0,Math.round(last/3),Math.round(last*2/3),last])];
    labels.forEach(i=>{svg+=`<text x="${x(i)}" y="190" text-anchor="${i===0?'start':i===last?'end':'middle'}">${visible.dates[i].slice(5).replace('-','/')}</text>`;});
    svg+=`<line data-cnn-guide="${key}" x1="${right}" x2="${right}" y1="${top}" y2="${bottom}" class="cnn-guide"/><circle data-cnn-selected="${key}" cx="${right}" cy="${top}" r="3.5" class="cnn-selected" visibility="hidden"/>`;
    const step=(right-left)/Math.max(1,last);
    visible.dates.forEach((date,i)=>{svg+=`<rect data-cnn-point="${i}" x="${Math.max(left,x(i)-step/2)}" y="${top}" width="${Math.min(right,x(i)+step/2)-Math.max(left,x(i)-step/2)}" height="${bottom-top}" fill="transparent"><title>${date}｜${key==='fear'?'恐懼貪婪 '+format(values[i],1):'Put/Call '+format(values[i],2)}</title></rect>`;});
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${key==='fear'?'CNN 恐懼貪婪指數':'CNN 5日平均 Put/Call 比率'}走勢" data-cnn-chart="${key}" data-low="${low}" data-high="${high}" data-left="${left}" data-right="${right}">${svg}</svg>`;
  }
  function inspect(index){
    if(!visible.dates.length){$('cnnSentimentInspect').textContent='取得資料後，可拖曳查看日期。';return;}
    selected=Math.max(0,Math.min(visible.dates.length-1,index));
    const layer=CnnSentiment.fearLayer(visible.fear[selected]);
    const text=`${visible.dates[selected]}（CNN資料日）｜恐懼貪婪 ${layer?format(visible.fear[selected],1)+'（'+layer.label+'）':'CNN 未提供'}｜Put/Call ${visible.putCall[selected]==null?'CNN 未提供':format(visible.putCall[selected],2)}`;
    $('cnnSentimentInspect').textContent=text;$('cnnSentimentCursor').value=selected;$('cnnSentimentCursor').setAttribute('aria-valuetext',text);
    for(const svg of panel.querySelectorAll('[data-cnn-chart]')){
      const key=svg.dataset.cnnChart,value=visible[key][selected];
      const x=Number(svg.dataset.left)+selected/Math.max(1,visible.dates.length-1)*(Number(svg.dataset.right)-Number(svg.dataset.left));
      const guide=svg.querySelector('[data-cnn-guide]'),dot=svg.querySelector('[data-cnn-selected]');
      guide.setAttribute('x1',x);guide.setAttribute('x2',x);dot.setAttribute('visibility',value==null?'hidden':'visible');
      if(value!=null){dot.setAttribute('cx',x);dot.setAttribute('cy',12+(Number(svg.dataset.high)-value)/(Number(svg.dataset.high)-Number(svg.dataset.low))*156);}
    }
  }
  function render(){
    $('cnnFearValue').textContent=format(data?.fear?.value);$('cnnPutValue').textContent=format(data?.putCall?.value,2);
    $('cnnFearRating').textContent=data?.fear?CnnSentiment.ratingLabel(data.fear.rating):'';
    const layer=CnnSentiment.fearLayer(data?.fear?.value);
    $('cnnFearRating').dataset.fearLayer=layer?.id||'';$('cnnFearValue').dataset.fearLayer=layer?.id||'';
    $('cnnFearNow').textContent=layer?`最新 ${format(data.fear.value,1)} 分 · ${layer.label}`:'';
    $('cnnFearNow').dataset.fearLayer=layer?.id||'';$('cnnFearNow').hidden=!layer;
    for(const item of $('cnnFearLegend').querySelectorAll('[data-fear-layer]'))item.setAttribute('aria-current',String(item.dataset.fearLayer===layer?.id));
    $('cnnPutRating').textContent=data?.putCall?CnnSentiment.ratingLabel(data.putCall.rating):'';
    $('cnnFearTime').textContent=sourceTime(data?.fear?.time);$('cnnPutTime').textContent=sourceTime(data?.putCall?.time);
    visible=CnnSentiment.view(data,range);
    $('cnnSentimentDates').textContent=visible.dates.length?`${visible.dates[0]} — ${visible.dates.at(-1)}（CNN資料日）`:'';
    const missing=visible.putCall.filter(value=>value==null).length;
    $('cnnPutCoverage').textContent=visible.dates.length&&missing?`本區間有 ${missing} 個日期 CNN 未提供 Put/Call，圖表留白；兩種指標的更新日可能不同。`:'';
    $('cnnPutCoverage').hidden=!missing;
    for(const button of panel.querySelectorAll('[data-cnn-range]'))button.setAttribute('aria-pressed',String(Number(button.dataset.cnnRange)===range));
    $('cnnFearChart').innerHTML=chart(visible.fear,'fear');$('cnnPutChart').innerHTML=chart(visible.putCall,'putCall');
    $('cnnSentimentCursor').disabled=!visible.dates.length;$('cnnSentimentCursor').max=Math.max(0,visible.dates.length-1);
    inspect(visible.dates.length-1);status();
  }
  async function refresh(force=false){
    if(active||!foreground())return;
    const now=Date.now(),checked=Math.max(lastAttempt,data?.fetchedAt||0);
    if(!force&&now-checked<INTERVAL)return;
    const request={version,controller:new AbortController()};active=request;lastAttempt=now;
    $('cnnSentimentRefresh').disabled=true;status();
    const timeout=setTimeout(()=>request.controller.abort(),12000);
    try{
      const response=await fetch(CnnSentiment.URL,{credentials:'omit',cache:'no-store',signal:request.controller.signal});
      if(!response.ok)throw new Error([403,418,429].includes(response.status)?'CNN 暫時限制這次連線':'CNN 資料暫時無法讀取');
      const incoming=CnnSentiment.normalize(await response.json());
      if(request.version!==version)return;
      data=store.merge(incoming);failure='';render();
    }catch(error){
      if(request.version!==version||document.hidden)return;
      failure=error.name==='AbortError'?'CNN 讀取逾時':error.message==='CNN 暫時限制這次連線'?error.message:'CNN 資料暫時無法讀取';
    }finally{
      clearTimeout(timeout);
      if(active===request){active=null;$('cnnSentimentRefresh').disabled=false;status();}
    }
  }
  panel.addEventListener('click',event=>{
    const button=event.target.closest('[data-cnn-range]');
    if(button){range=Number(button.dataset.cnnRange);render();return;}
    const point=event.target.closest('[data-cnn-point]');if(point)inspect(Number(point.dataset.cnnPoint));
  });
  panel.addEventListener('pointermove',event=>{const point=event.target.closest('[data-cnn-point]');if(point)inspect(Number(point.dataset.cnnPoint));});
  $('cnnSentimentCursor').addEventListener('input',event=>inspect(Number(event.target.value)));
  $('cnnSentimentRefresh').addEventListener('click',()=>void refresh(true));
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){if(active){lastAttempt=0;active.controller.abort();}}else void refresh();
  });
  document.addEventListener('click',event=>{if(event.target.closest('[data-page="overview"],[data-goto="overview"]'))void refresh();});
  window.addEventListener('online',()=>{lastAttempt=0;void refresh();});
  window.addEventListener('exposure-market-history-changed',()=>{
    version++;active?.controller.abort();active=null;lastAttempt=0;failure='';data=store.read();$('cnnSentimentRefresh').disabled=false;render();void refresh();
  });
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>{
    const measured=$('cnnFearChart').getBoundingClientRect().width;
    const width=measured?Math.max(260,Math.min(1100,Math.round(measured))):0;
    if(width&&Math.abs(width-chartWidth)>2)render();
  }).observe($('cnnFearChart'));
  setInterval(()=>void refresh(),60000);
  render();void refresh();
})();
