(()=>{
 'use strict';
 let report=null,reportFailed=false;
 const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const fmt=n=>n==null?'—':Number(n).toFixed(2),beta=n=>fmt(Math.round(n*100)/100),pct=n=>(n*100).toFixed(2)+'%';
 function comparison(execution){
  if(!['gradual','fastDown'].includes(execution))return '<p>前次高檔防守比較未涵蓋「直接到規則上限」方式；請查看下方0050 MA120比較，不能套用舊方式的績效。</p>';
  if(!report)return `<p>${reportFailed?'比較摘要讀取失敗；新規則未獲績效保證。':'正在載入前後比較…'}</p>`;
  const pair=report.test.filter(r=>r.execution===execution),[old,newer]=pair;
  if(!old||!newer)return '<p>此調整方式的前次高檔比較資料不足，請查看完整MA120比較。</p>';
  const table=rows=>'<div class="table-wrap"><table><thead><tr><th>規則</th><th>年化報酬</th><th>最大回撤</th><th>調整次數</th><th>成本／初始本金</th></tr></thead><tbody>'+rows.filter(r=>r.execution===execution).map(r=>`<tr><td>${r.id==='recovery'?'原趨勢修復版':'加入高檔轉弱防守'}</td><td>${pct(r.cagr)}</td><td>−${pct(r.maxDrawdown)}</td><td>${r.rebalances}</td><td>${pct(r.costPerInitialCapital)}</td></tr>`).join('')+'</tbody></table></div>';
  return `<p class="heat-study-caution">歷史代價：${execution==='gradual'?'雙向分段':'確認後快降'}模式，後段年化報酬由 ${pct(old.cagr)} 變為 ${pct(newer.cagr)}，最大回撤由 ${pct(old.maxDrawdown)} 變為 ${pct(newer.maxDrawdown)}；調整次數 ${old.rebalances} → ${newer.rebalances}。這項新增防守不代表較高報酬或一定減少回撤。</p><details id="betaHeatComparisonDetails"><summary>查看高檔防守前後比較</summary><h4>後段 ${esc(old.from)} ～ ${esc(old.to)}</h4>${table(report.test)}<h4>前段 ${esc(report.train[0].from)} ～ ${esc(report.train[0].to)}</h4>${table(report.train)}<h4>後段：雙倍交易成本</h4>${table(report.stress)}<p>${esc(report.methodology)}</p><p>${esc(report.limitations)}</p><p>資料：${esc(report.source)} · ${report.observations} 個有效交易日 · 截至 ${esc(report.asOf)}。本表以原趨勢修復版作比較；選擇其他策略時不代表該策略也有相同結果。</p></details>`;
 }
 function rules(){return `<h4>高檔過熱與轉弱防守</h4><ol><li>過熱觀察：K ≥ 80、RSI ≥ 70，或標準化 MACD 高於先前最多 120 日的第 90 百分位，任一成立。MACD 使用 DIF ÷ 收盤 × 100，需為正且至少有 60 筆過往有效資料；不使用固定指數點數門檻。</li><li>最近 10 日曾過熱後，以下至少 2 項成立且連續 2 日：K 低於 D 且下降、RSI 下降、MACD 柱連續兩日下降。啟動第 1 級，上限為基準 Beta × 90%。</li><li>最近曾過熱或防守仍在持續時，收盤低於 MA20、MACD 柱 &lt; 0，且上列至少 1 項轉弱，連續 2 日確認，啟動第 2 級，上限為基準 × 80%。</li><li>防守啟動後，需同時收盤高於 MA20、K 高於 D、MACD 柱改善，且當日訊號級別低於已確認級別，連續 3 個交易日才解除一級。最近 10 日過熱紀錄到期不會直接解除防守。</li></ol><p>基準 1.30：第 1 級為 1.17，第 2 級為 1.04。若原 MA 防守上限更低，沿用更低值；低檔修復也不能越過高檔防守上限。僅依已收盤日線計算，需開啟或重新整理總覽頁面。指標可能高檔鈍化，門檻是本網站試行設計，並非經證明的最佳參數。</p><p>指標背景：<a href="https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/slow-stochastic" target="_blank" rel="noopener noreferrer">Fidelity 隨機指標說明</a>、<a href="https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/macd" target="_blank" rel="noopener noreferrer">MACD 說明</a>。本網站 KD 平滑方式及複合防守門檻依網站規則計算。</p>`;}
 function render(advice,base,last){
  const h=advice.heat,pure=advice.benchmark?.enabled&&advice.benchmark.mode.startsWith('ma120'),enabled=advice.overheatEnabled&&!pure;
  const summary=pure?`目前採0050 MA120獨立上限 ${fmt(advice.ceiling)}；以下趨勢、過熱與修復指標僅供觀察，未納入此上限。`:`${advice.model==='legacy'?'原始防守':'趨勢防守'}確認 ${advice.stage} / 3 級；高檔防守 ${h.level} / 2 級${enabled?'（已納入）':'（未套用）'}。原策略上限 ${beta(base*advice.baseMultiplier)}，高檔上限 ${beta(base*h.multiplier)}，合併參考 ${fmt(advice.ceiling)}。`;
  return `<div class="beta-diagnostics"><h4>${esc(last.date)} 判斷依據</h4><p>${summary}</p><p>K ${fmt(last.k)} ／ D ${fmt(last.d)} · RSI ${fmt(last.rsi)} · 標準化 MACD ${fmt(h.normalizedMacd)}%</p><p>當日過熱：${h.hotReasons.length?h.hotReasons.map(esc).join('；'):'未達門檻'}。最近過熱日期：${esc(h.lastHotDate||'尚無紀錄')}。</p><p>高檔轉弱條件：${h.weakReasons.length?h.weakReasons.map(esc).join('；'):'未達條件'}。${h.level?'目前級別自 '+esc(h.levelSince)+' 確認，改善確認 '+h.improving+' / 3 日；仍需改善確認才逐級解除。':h.raw?'等待連續 2 個交易日確認。':'尚未啟動高檔防守。'}</p><p>原始訊號：趨勢 ${last.trendRaw} / 3 級，高檔 ${h.raw} / 2 級。低檔修復${last.repair?'條件符合':'條件尚未齊備'}；是否套用依所選策略與回檔條件決定。</p></div>`;
 }
 window.ExposureOverheatUI={render,comparison,rules};
 fetch('/overheat-report.json').then(r=>{if(!r.ok)throw Error();return r.json();}).then(r=>{report=r;window.dispatchEvent(new Event('exposure-overheat-report-ready'));}).catch(()=>{reportFailed=true;window.dispatchEvent(new Event('exposure-overheat-report-ready'));});
})();
