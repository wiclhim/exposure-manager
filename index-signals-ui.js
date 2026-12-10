(()=>{
  'use strict';
  const KEY='exposureIndexRisk.v1';
  const LEGACY_CACHE_KEY='exposureIndexCache.v3';
  const historyStore=window.exposureIndexHistory;
  let config;try{config=JSON.parse(localStorage.getItem(KEY)||'{}');}catch{config={};}
  let range=60,live=window.exposureIndexQuote?.(),loading=false,lastFetch=0,historyVersion=0;
  let liveBar=MarketQuotes.shioajiIndexBar(live), closingBar=liveBar?.closed?liveBar:null, signalRows=null;
  let indicatorRows = [], indicatorDate = null;
  if(window.BetaDefaults){config=window.BetaDefaults.migrate(config);localStorage.setItem(KEY,JSON.stringify(config));}
  else if(config.baselinePreset!=='1.30'){config.baseline=1.3;config.baselinePreset='1.30';localStorage.setItem(KEY,JSON.stringify(config));}
  const panel=document.createElement('article');panel.className='panel index-signals-panel';
  panel.innerHTML='<div class="panel-top"><h2>Beta 調整建議</h2><button class="secondary-button small" id="indexSignalsRefresh">更新指數</button></div><p id="indexSignalsStatus">正在取得加權指數日線…</p><p id="indexSignalsLive" hidden></p><p id="indexSignalsPreview" hidden></p><div id="indexSignalsContent"></div><details id="betaHistoryDetails" class="beta-fold"><summary>歷史驗證與比較</summary><p class="beta-note">試行規則可能增加交易成本或錯過漲幅，過去的回測結果不代表未來表現。</p><div id="betaHeatComparison"></div><div id="betaHistoryReports"></div></details>';
  document.querySelector('#page-overview .overview-grid').append(panel);
  const $=id=>document.getElementById(id),fmt=value=>value==null?'—':Number(value).toFixed(2),escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmtIndex=value=>value.toLocaleString('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2});
  const staleDate=date=>Date.now()-Date.parse(date+'T00:00:00+08:00')>7*86400000;
  const freshThrough=date=>[date,config.verifiedThrough].filter(Boolean).sort().at(-1);
  function save(){localStorage.setItem(KEY,JSON.stringify(config));}
  function adviceFor(rows){
    const current=Number(window.exposureRiskBridge?.getTarget()??1),base=Number(config.baseline??1.3);
    const daysSinceApplied=MarketQuotes.tradingDaysSince(rows,config.appliedDate);
    const execution=['fastDown','signal'].includes(config.execution)?config.execution:'gradual',model=config.model||'recovery';
    const mode=['ma120Core','ma120Base','combinedCore','combinedBase','combinedHalf'].includes(config.benchmarkMode)?config.benchmarkMode:'off';
    const market=window.exposureBenchmarkTrend?.read(rows.at(-1)?.date)||{};
    const advice=RiskPolicy.recommendation(rows,base,current,model,execution,daysSinceApplied,config.overheatEnabled!==false,{...market,mode});
    if(window.exposureRiskBridge?.getReachability){
      advice.reachability=window.exposureRiskBridge.getReachability(advice.next);
      if(!advice.reachability.canReach)advice.canApply=false;
    }
    return {current,base,daysSinceApplied,execution,model,advice};
  }
  function benchmarkReading(advice){
    const view=window.exposureBenchmarkTrend?.read(advice.date)||{},signal=view.signal;
    if(!signal?.ma120)return `<p class="beta-note" role="status">0050 MA120：${escape(view.error||'等待官方收盤與企業行動資料')}。${advice.benchmark?.enabled?'資料齊備前暫停採用新建議。':'目前僅觀察，不影響原建議。'}</p>`;
    return `<p class="beta-note">0050 ${escape(signal.date)}：調整後收盤 ${fmt(signal.close)} ／ MA120 ${fmt(signal.ma120)}，距均線 ${((signal.close/signal.ma120-1)*100).toFixed(2)}%。${advice.benchmark?.enabled?'已依所選方式納入上限。':'目前僅觀察，尚未納入上限。'}官方企業行動已銜接。</p>`;
  }
  function renderLive(){
    const reading=$('indexSignalsLive'),preview=$('indexSignalsPreview');
    const last=signalRows?.at(-1);
    const quote=live?.source==='永豐 Shioaji'&&Number.isFinite(live.price)&&live.price>0 ? live : null;
    const shownAsClose=liveBar?.closed&&last?.date===liveBar.date&&last?.close===liveBar.close;
    reading.hidden=!quote||shownAsClose||Boolean(last&&quote.date<last.date);
    if(!reading.hidden) reading.textContent=`永豐最新指數 ${fmtIndex(quote.price)} 點 · ${quote.time}`;
    const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    preview.hidden=reading.hidden||!last||staleDate(freshThrough(last.date))||quote.date!==today||quote.date<=last.date;
    if(preview.hidden)return;
    if(!liveBar){
      preview.textContent='等待永豐提供當日高低點，收盤建議以已確認日線為準。';
      return;
    }
    if(!MarketQuotes.historyCovered(last.date,liveBar.date,config.verifiedThrough)){
      preview.textContent='歷史日線待補齊，收盤建議以最後一筆完整資料為準。';
      return;
    }
    const {advice}=adviceFor(IndexRisk.calculate([...signalRows,liveBar]));
    if(advice.benchmark?.ready===false){preview.textContent='0050 MA120只使用已完成日線；今日尚未有對齊資料，盤中不產生新的均線採用建議。';return;}
    preview.textContent=`即時試算 Beta ${fmt(advice.next)} · 依永豐指數與當日高低點計算，待收盤報價。`;
  }
  function chart(rows,keys,colors,limits){
    const valid=rows.flatMap(r=>keys.map(k=>r[k])).filter(v=>v!=null);if(!valid.length)return '';
    let min=limits?limits[0]:Math.min(...valid,0),max=limits?limits[1]:Math.max(...valid,0);const padding=(max-min||1)*.1;if(!limits){min-=padding;max+=padding;}
    const x=i=>45+i/Math.max(1,rows.length-1)*690,y=v=>18+(max-v)/(max-min||1)*140;
    let svg=[0,.5,1].map(f=>{const v=min+(max-min)*f;return `<line x1="45" x2="735" y1="${y(v)}" y2="${y(v)}" stroke="#E4E1D9"/><text x="40" y="${y(v)+4}" text-anchor="end">${v.toFixed(0)}</text>`;}).join('');
    keys.forEach((key,j)=>{if(key==='histogram'){rows.forEach((r,i)=>{if(r[key]!=null)svg+=`<rect x="${x(i)-2}" y="${Math.min(y(0),y(r[key]))}" width="4" height="${Math.max(1,Math.abs(y(r[key])-y(0)))}" fill="${r[key]>=0?'#2B6E5B':'#A24B54'}"/>`;});}else svg+=`<polyline points="${rows.map((r,i)=>r[key]==null?'':`${x(i)},${y(r[key])}`).filter(Boolean).join(' ')}" fill="none" stroke="${colors[j]}" stroke-width="2"/>`;});
    [0,rows.length-1].forEach(i=>svg+=`<text x="${x(i)}" y="181" text-anchor="${i?'end':'start'}">${rows[i].date}</text>`);
    svg += '<line data-index-guide x1="735" x2="735" y1="18" y2="158" stroke="#A8A49B" stroke-dasharray="3 4"/>';
    keys.forEach((key, index) => {
      if (key !== 'histogram') svg += `<circle data-index-value="${key}" r="3.5" fill="${colors[index]}" stroke="#FDFCFA" stroke-width="1.5" visibility="hidden"/>`;
    });
    const step = 690 / Math.max(1, rows.length - 1);
    rows.forEach((row, index) => {
      const left = Math.max(45, x(index) - step / 2);
      const right = Math.min(735, x(index) + step / 2);
      svg += `<rect data-index-point="${index}" x="${left}" y="18" width="${right-left}" height="140" fill="transparent"><title>${row.date}</title></rect>`;
    });
    return `<svg viewBox="0 0 760 190" role="img" data-index-chart data-min="${min}" data-max="${max}" aria-label="${keys.join('、')} 最近 ${rows.length} 個交易日走勢">${svg}</svg>`;
  }
  function inspectIndicators(index) {
    if (!indicatorRows.length || !Number.isFinite(index)) return;
    const selected = Math.max(0, Math.min(indicatorRows.length - 1, Math.round(index)));
    const row = indicatorRows[selected];
    indicatorDate = row.date;
    const text = `${row.date}｜收盤 ${fmtIndex(row.close)} 點｜K ${fmt(row.k)}／D ${fmt(row.d)}｜RSI ${fmt(row.rsi)}｜DIF ${fmt(row.dif)}／訊號 ${fmt(row.signal)}／MACD 柱 ${fmt(row.histogram)}`;
    $('indexIndicatorInspect').textContent = text;
    $('indexIndicatorCursor').value = selected;
    $('indexIndicatorCursor').setAttribute('aria-valuetext', text);
    $('indexIndicatorDate').textContent = `查看 ${row.date} · 收盤 ${fmtIndex(row.close)} 點`;
    $('indexKdReading').textContent = `K ${fmt(row.k)} ／ D ${fmt(row.d)}`;
    $('indexKdRelation').textContent = `綠線 K · 褐線 D${row.k==null||row.d==null?' · 等待足夠日線':row.k<row.d?' · K 位於 D 下方':row.k>row.d?' · K 位於 D 上方':' · K 與 D 相同'}`;
    $('indexRsiReading').textContent = fmt(row.rsi);
    $('indexMacdReading').textContent = `DIF ${fmt(row.dif)} · 訊號 ${fmt(row.signal)} · 柱 ${fmt(row.histogram)}`;
    const x = 45 + selected / Math.max(1, indicatorRows.length - 1) * 690;
    for (const svg of panel.querySelectorAll('[data-index-chart]')) {
      const guide = svg.querySelector('[data-index-guide]');
      guide.setAttribute('x1', x);
      guide.setAttribute('x2', x);
      const low = Number(svg.dataset.min), high = Number(svg.dataset.max);
      for (const dot of svg.querySelectorAll('[data-index-value]')) {
        const value = row[dot.dataset.indexValue];
        dot.setAttribute('visibility', Number.isFinite(value) ? 'visible' : 'hidden');
        if (Number.isFinite(value)) {
          dot.setAttribute('cx', x);
          dot.setAttribute('cy', 18 + (high - value) / (high - low || 1) * 140);
        }
      }
    }
    if (row.studyReady) {
      const position = signalRows.findIndex(item => item.date === row.date);
      const {advice, base} = adviceFor(signalRows.slice(0, position + 1));
      $('indexIndicatorReasons').innerHTML = ExposureOverheatUI.render(advice, base, row);
    } else {
      $('indexIndicatorReasons').innerHTML = `<div class="beta-diagnostics"><h4>${row.date} 判斷依據</h4><p>此日期的 MA200 尚未齊備，暫無完整風險分級。已取得的指標可於下方查看。</p></div>`;
    }
  }
  function render(){
    const history=historyStore.read(), latest=history.at(-1);
    if(!latest){
      indicatorRows = []; indicatorDate = null;
      signalRows=null;
      window.dispatchEvent(new CustomEvent('exposure-index-data',{detail:[]}));
      $('indexSignalsStatus').textContent='尚無加權指數日線，可按「更新指數」取得。';
      $('indexSignalsContent').textContent='';
      $('betaHeatComparison').textContent='';
      renderLive();
      return;
    }
    const firstDay=new Date(latest.date+'T00:00:00Z');
    firstDay.setUTCDate(firstDay.getUTCDate()-364);
    const from=firstDay.toISOString().slice(0,10);
    const data=history.filter(row=>row.date>=from);
    const source=latest.quoteTime?'永豐 Shioaji 收盤報價':'臺灣證券交易所收盤日線';
    $('indexSignalsStatus').textContent=`${latest.date} 已收盤 · 臺灣加權指數 ${fmtIndex(latest.close)} 點 · ${source}`;
    if(data.length<200){
      indicatorRows = []; indicatorDate = null;
      signalRows=null;
      window.dispatchEvent(new CustomEvent('exposure-index-data',{detail:data}));
      $('indexSignalsContent').textContent='近一年日線少於 MA200 所需的 200 筆，正在等待補齊，暫停計算 Beta 建議。';
      $('betaHeatComparison').textContent='';
      renderLive();
      return;
    }
    const openDetails=new Map([...panel.querySelectorAll('details[id]')].map(el=>[el.id,el.open]));
    const all=RiskPolicy.decorate(IndexRisk.calculate(data)),last=all.at(-1),rows=all.slice(-range);
    const followLatest = !indicatorDate || indicatorDate === indicatorRows.at(-1)?.date;
    indicatorRows = rows;
    signalRows=all;
    const {current,base,daysSinceApplied,execution,model,advice}=adviceFor(all);
    const stale=staleDate(freshThrough(last.date)),cooldown=advice.cooldown;
    const pureMa=advice.benchmark?.enabled&&advice.benchmark.mode.startsWith('ma120');
    const heat=advice.heat,heatActive=!pureMa&&advice.overheatEnabled&&heat.level>0,repair=!pureMa&&model==='recovery'&&last.repair&&last.drawdown>-20;
    const state=advice.benchmark?.enabled&&!advice.benchmark.ready?'0050資料待補':advice.benchmark?.enabled&&!advice.benchmark.above?'0050均線防守':pureMa?'0050均線上方':heatActive?'高檔轉弱防守':advice.multiplier<1?'趨勢防守中':repair?'低檔修復中':heat.hot||heat.raw?'過熱觀察中':'趨勢平穩';
    const action=advice.direction==='hold'?'維持目標':advice.direction==='decrease'?'建議降低目標':'建議提高目標';
    const actionText=advice.direction==='hold'?'目前目標已等於規則參考值。':execution==='signal'?'本次直接到規則參考值；同一日線不重複採用，可能大幅調整曝險。':advice.direction==='decrease'&&execution==='fastDown'?'向下直接到規則參考值；同一日線不重複採用。':`本次${advice.direction==='increase'?'增加':'降低'}最多 0.10，相隔至少 5 個交易日。`;
    const notice=stale?'日線資料已超過 7 天，暫停採用建議。':advice.benchmark?.ready===false?'0050與加權指數收盤日期尚未一致或MA120待補，暫停採用。':advice.reachability&&!advice.reachability.canReach?`目前原型比例與標的可達 Beta 約 ${fmt(advice.reachability.min)}～${fmt(advice.reachability.max)}；此建議暫不可採用，請先至設定檢查原型比例與標的。`:cooldown?(daysSinceApplied===0?'同一日線已採用，暫停重複調整。':'距上次採用不足 5 個交易日，暫停本次調整。'):'採用後只更新目標 Beta；實際持股調整請至再平衡頁確認。';
    const reasons=advice.reasons.length?advice.reasons.map(escape).join('；'):'目前未符合轉弱防守條件。';
    window.dispatchEvent(new CustomEvent('exposure-index-data',{detail:all}));
    renderLive();
    $('indexSignalsContent').innerHTML=`
      <section class="beta-unified" aria-label="整合 Beta 建議">
        <div class="beta-unified-heading"><h3>${action}</h3><span class="beta-state ${advice.multiplier<1?'defensive':''}">${state}</span></div>
        <div class="beta-targets"><div><span>目前目標</span><strong>${fmt(current)}</strong></div><span class="beta-target-arrow" aria-hidden="true">→</span><div><span>本次建議</span><strong>${fmt(advice.next)}</strong></div></div>
        <p class="beta-reference">規則參考 <strong>${fmt(advice.ceiling)}</strong> ＝ 基準 ${fmt(base)} × ${(advice.multiplier*100).toFixed(0)}%</p>
        <p class="beta-reasons">${reasons}</p>
        <div class="beta-signal-states beta-with-benchmark"><div><span>${model==='legacy'?'原始防守':'趨勢防守'}</span><strong>${pureMa?'僅觀察':advice.stage+' / 3 級'}</strong></div><div><span>高檔防守</span><strong>${pureMa?'僅觀察':advice.overheatEnabled?heat.level+' / 2 級':'已關閉'}</strong></div><div><span>低檔修復</span><strong>${pureMa?'僅觀察':model!=='recovery'?'未啟用':repair?'條件符合':'等待轉強'}</strong></div><div><span>0050 MA120</span><strong>${!advice.benchmark?.enabled?'僅觀察':!advice.benchmark.ready?'資料待補':advice.benchmark.above?'收盤在線上':'收盤在線下'}</strong></div></div>
        ${benchmarkReading(advice)}
        <p class="beta-action-note">${actionText}</p>
        <button class="primary-button" id="indexApplyBeta" ${stale||!advice.canApply?'disabled':''}>採用收盤建議 Beta ${fmt(advice.next)}</button>
        <p class="beta-note" role="status">${notice}</p>
      </section>
      <p class="beta-note beta-trial-note">趨勢、高檔與低檔訊號已合併；兩種防守取較低上限。試行規則可能增加交易、錯過漲幅，歷史比較未證明一定更好。</p>
      <details id="betaSettingsDetails" class="beta-fold"><summary>設定與規則</summary>
        <div class="beta-settings-grid"><label>基準 Beta<input id="indexBaseline" type="number" min="0" max="5" step="0.1" value="${base}"></label><label>Beta 調整方式<select id="indexExecutionMode" aria-label="Beta 調整方式"><option value="gradual">雙向分段調整（原設定）</option><option value="fastDown">確認後快降、分段回補（本次預設）</option><option value="signal">直接到規則上限（試行）</option></select></label><label>趨勢與修復策略<select id="indexPolicyModel"><option value="recovery">趨勢防守＋低檔轉強回補（試行）</option><option value="trend">MA60／MA200 趨勢版</option><option value="legacy">原始防守版</option></select></label><label class="heat-toggle"><input id="indexOverheatEnabled" type="checkbox" ${advice.overheatEnabled?'checked':''}>加入高檔轉弱防守（試行）</label><label>0050 MA120 曝險方式<select id="indexBenchmarkMode"><option value="off">只觀察（保留原建議）</option><option value="ma120Core">MA120：站上Beta≤1，跌破歸零</option><option value="ma120Base">MA120：站上基準，跌破歸零</option><option value="combinedCore">整合：Beta≤1，跌破歸零</option><option value="combinedBase">整合：跌破歸零</option><option value="combinedHalf">整合：跌破保留半曝險</option></select></label></div>
        <div class="beta-preset-actions"><button type="button" class="secondary-button small" id="indexMa120Preset">載入MA120低曝險對照</button><button type="button" class="secondary-button small" id="indexStudyPreset">回到本次預設配方</button></div>
        <p class="beta-note">載入配方只更改研究設定；仍須按「採用收盤建議」才改目標。研究以基準Beta1.30比較，自訂基準與實際持股不代表已驗證。MA120獨立模式不套用其他防守；整合模式取較低上限。</p>
        <p class="beta-note">設定只會保存在這台裝置的瀏覽器；更改設定不會直接改動目標或持股。</p>
        <details id="betaRulesDetails" class="beta-nested-fold"><summary>完整判斷規則與限制</summary>
          <h4>趨勢防守與低檔修復</h4><p>收盤低於 MA60 為 1 級，低於 MA200 為 2 級，低於 MA200 且 MA60 低於 5 日前為 3 級；近 252 筆最高收盤回檔達 20% 亦為 3 級。轉弱連續 2 日確認，改善連續 3 日逐級恢復，對應基準 Beta 的 100%／85%／65%／50%。</p>
          <p>低檔修復需最近 10 日 K 曾低於 30，且 K 高於 D 並上升、RSI 上升、MACD 柱連續兩日改善、收盤回到 MA20 之上，並未回檔達 20%，才暫時回補一級。低 KD 本身不加碼，回補不越過高檔防守上限。</p>
          ${ExposureOverheatUI.rules()}
          <h4>0050均線與調整方式</h4><p>MA120使用120筆已完成0050收盤，按官方除息／分割參考價銜接，避免企業行動造成假跌破。站上才開啟，等於或低於均線視為防守。獨立模式以基準或Beta1為上限、線下歸零；整合模式與原規則取較低上限，可選線下歸零或基準的一半。新訊號資料未齊、日期不同或目前配置無法達標時停用採用。</p><p>分段模式雙向每次最多 0.10、相隔 5 個交易日；快降模式向下直接到規則參考值，可略過五日冷卻，向上仍每次最多 0.10、相隔 5 日。「直接到規則上限」雙向不分段，只保留同一日線不重複採用；可能有較大換手與來回切換。</p>
          <p>原始防守版：K &lt; D 且 K &lt; 50、RSI &lt; 45、DIF &lt; 0 且 MACD 柱 &lt; 0 各一分；低於 MA60 至少 2 級，近一年收盤回檔達 20% 為 3 級。同樣經 2 日轉弱與 3 日改善確認。</p>
          <p>KD(9,3,3) 起始 50，RSI14 採 Wilder 平滑，MACD(12,26,9) 柱為 DIF−訊號、不乘 2。收盤建議優先使用永豐的收盤報價及當日高低點，歷史日線由證交所提供。資料超過 7 天停用。採用僅更改目標、不會下單；請檢查原型比例與可達 Beta。策略設定存在此瀏覽器，不包含於投組備份。</p>
        </details>
      </details>
      <details id="betaIndicatorsDetails" class="beta-fold"><summary>查看指標與判斷依據</summary>
        <div id="indexIndicatorReasons"></div>
        <div class="index-range"><button data-days="60">近 60 日</button><button data-days="120">近 120 日</button><button data-days="252">近一年</button></div>
        <p id="indexIndicatorDate" class="index-indicator-date"></p>
        <div class="index-indicators"><section><h3>KD(9,3,3) <small id="indexKdReading"></small></h3><p id="indexKdRelation"></p>${chart(rows,['k','d'],['#2B6E5B','#B89352'],[0,100])}</section><section><h3>RSI(14) <small id="indexRsiReading"></small></h3><p>Wilder 平滑</p>${chart(rows,['rsi'],['#2B6E5B'],[0,100])}</section><section><h3>MACD(12,26,9)</h3><p id="indexMacdReading"></p>${chart(rows,['histogram','dif','signal'],['','#2B6E5B','#B89352'])}</section></div>
        <div class="index-indicator-inspector"><label for="indexIndicatorCursor">查看日期</label><input id="indexIndicatorCursor" type="range" min="0" max="${rows.length-1}" value="${rows.length-1}" step="1"/><output id="indexIndicatorInspect" for="indexIndicatorCursor" aria-live="polite"></output></div>
      </details>`;
    $('betaHeatComparison').innerHTML=ExposureOverheatUI.comparison(execution);
    panel.querySelectorAll('[data-days]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.days)===range)));
    for(const [id,open] of openDetails){const el=$(id);if(el)el.open=open;}
    const selected = followLatest ? rows.length - 1 : rows.findIndex(row => row.date === indicatorDate);
    inspectIndicators(selected < 0 ? rows.length - 1 : selected);
    $('indexOverheatEnabled').addEventListener('change',e=>{config.overheatEnabled=e.target.checked;save();render();});
    $('indexExecutionMode').value=execution;
    $('indexExecutionMode').addEventListener('change',e=>{config.execution=e.target.value;save();render();});
    $('indexBenchmarkMode').value=advice.benchmark?.mode||'off';
    $('indexBenchmarkMode').addEventListener('change',e=>{config.benchmarkMode=e.target.value;save();render();});
    $('indexMa120Preset').addEventListener('click',()=>{config.benchmarkMode='ma120Core';config.execution='signal';save();render();});
    const studyPreset=window.exposureMa120Study?.passed&&window.exposureMa120Study.selection?.candidate;
    $('indexStudyPreset').disabled=!studyPreset;
    $('indexStudyPreset').addEventListener('click',()=>{
      if(!studyPreset)return;
      config.benchmarkMode=studyPreset.target==='recoveryHeat'?'off':studyPreset.target;
      config.execution=studyPreset.execution;config.model='recovery';config.overheatEnabled=true;save();render();
    });
    $('indexPolicyModel').value=model;
    $('indexPolicyModel').addEventListener('change',e=>{config.model=e.target.value;save();render();});
    $('indexBaseline').addEventListener('change',e=>{const v=Number(e.target.value);if(Number.isFinite(v)&&v>=0&&v<=5){config.baseline=v;save();render();}});
    $('indexApplyBeta').addEventListener('click',()=>{if(stale||!advice.canApply)return;config.baseline=base;config.appliedDate=last.date;save();window.exposureRiskBridge.setTarget(advice.next);render();});
  }
  function saveClosingBar(){
    const last=historyStore.read().at(-1);
    if(!closingBar || !last || closingBar.date<last.date || !MarketQuotes.historyCovered(last.date,closingBar.date,config.verifiedThrough)) return false;
    if(closingBar.date===last.date && (!last.quoteTime || closingBar.quoteTime<=last.quoteTime)) return false;
    historyStore.merge([closingBar]);
    return true;
  }
  function refreshCloseIfDue(){
    const last=historyStore.read().at(-1);
    if(document.hidden)return;
    if(!last){if(Date.now()-lastFetch>=300000)void refresh();return;}
    const rows=historyStore.read(),provisional=Boolean(last.quoteTime);
    if(rows.length>=200&&!provisional&&last.date>=MarketQuotes.expectedClosingDay())return;
    if(provisional&&MarketQuotes.historyRefreshAfter(rows)>=MarketQuotes.expectedClosingDay())return;
    const retry=rows.length<200||provisional||live?.date>last.date?300000:3600000;
    if(Date.now()-lastFetch>=retry)void refresh();
  }
  async function refresh(){
    if(loading)return;
    loading=true;
    $('indexSignalsRefresh').disabled=true;
    const version=historyVersion, after=MarketQuotes.historyRefreshAfter(historyStore.read());
    try{
      lastFetch=Date.now();
      const path=after?'/api/index-signals?'+new URLSearchParams({after}):'/api/index-signals';
      const response=await fetch(path),data=await response.json();
      if(version!==historyVersion)return;
      if(!response.ok||!Array.isArray(data.data))throw new Error(data.error||'讀取失敗');
      if(IndexRisk.validDate(data.coveredThrough)){config.verifiedThrough=data.coveredThrough;save();}
      if(data.data.length)historyStore.merge(data.data);
      saveClosingBar();
      render();
    }catch(e){
      if(version!==historyVersion)return;
      if(historyStore.read().length){render();$('indexSignalsStatus').textContent+=' · 新日線暫時無法取得';}
      else{$('indexSignalsStatus').textContent=`日線更新失敗：${e.message}。暫不產生新建議。`;}
    }
    finally{loading=false;$('indexSignalsRefresh').disabled=false;}
  }
  panel.addEventListener('click', event => {
    const button = event.target.closest('[data-days]');
    if (button) { range = Number(button.dataset.days); render(); return; }
    const point = event.target.closest('[data-index-point]');
    if (point) inspectIndicators(Number(point.dataset.indexPoint));
  });
  panel.addEventListener('input', event => {
    if (event.target.id === 'indexIndicatorCursor') inspectIndicators(Number(event.target.value));
  });
  panel.addEventListener('pointermove', event => {
    const point = event.target.closest('[data-index-point]');
    if (point) inspectIndicators(Number(point.dataset.indexPoint));
  });
  $('indexSignalsRefresh').addEventListener('click',()=>{
    void window.exposureRefreshIndexQuote?.();
    void window.exposureBenchmarkTrend?.refresh(true);
    void refresh();
  });
  window.addEventListener('exposure-index-quote',event=>{
    live=event.detail;
    liveBar=MarketQuotes.shioajiIndexBar(live);
    if(liveBar?.closed&&liveBar.quoteTime>=(closingBar?.quoteTime??0)&&
      ['quoteTime','high','low','close'].some(key=>liveBar[key]!==closingBar?.[key])){
      closingBar=liveBar;
      if(saveClosingBar()){render();return;}
    }
    renderLive();
  });
  document.addEventListener('visibilitychange',refreshCloseIfDue);
  window.addEventListener('online',()=>{lastFetch=0;refreshCloseIfDue();});
  setInterval(refreshCloseIfDue,300000);
  window.addEventListener('exposure-target-changed',render);
  window.addEventListener('exposure-ma120-updated',()=>{if(historyStore.read().length)render();});
  window.addEventListener('exposure-ma120-study-ready',()=>{if(historyStore.read().length)render();});
  window.addEventListener('exposure-overheat-report-ready',()=>{if(historyStore.read().length)render();});
  window.addEventListener('exposure-market-history-changed',()=>{
    historyVersion++;
    delete config.verifiedThrough;lastFetch=0;save();
    render();
  });
  if(!historyStore.read().length){
    try{
      const cached=JSON.parse(sessionStorage.getItem(LEGACY_CACHE_KEY)||'null');
      if(Array.isArray(cached?.payload?.data))historyStore.merge(cached.payload.data);
    }catch{}
  }
  try{sessionStorage.removeItem(LEGACY_CACHE_KEY);}catch{}
  if(historyStore.read().length){
    saveClosingBar();
    render();
    refreshCloseIfDue();
  }else{
    renderLive();
    void refresh();
  }
})();
