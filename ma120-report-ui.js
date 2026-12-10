(()=>{
'use strict';
const panel=document.createElement('details');panel.id='betaMa120History';panel.className='strategy-report beta-history-report';
panel.innerHTML='<summary>0050 MA120與Beta曝險比較</summary><div id="ma120StudyBody">載入固定候選比較…</div>';
document.getElementById('betaHistoryReports').prepend(panel);
const pct=x=>(x*100).toFixed(2)+'%',escape=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const table=rows=>'<div class="table-wrap"><table><thead><tr><th>規則</th><th>累積報酬</th><th>年化報酬</th><th>最大回撤</th><th>Calmar</th><th>調整次數</th></tr></thead><tbody>'+rows.map(r=>`<tr><td>${escape(r.name)}</td><td>${pct(r.totalReturn)}</td><td>${pct(r.cagr)}</td><td>${pct(r.maxDrawdown)}</td><td>${r.calmar.toFixed(2)}</td><td>${r.rebalances}</td></tr>`).join('')+'</tbody></table></div>';
fetch('/ma120-report.json').then(r=>{if(!r.ok)throw Error();return r.json();}).then(r=>{
 if(!Array.isArray(r.train)||!Array.isArray(r.test)||!r.selection?.candidate||!['current','currentFast','ma120Core','ma120Base','combinedCore','combinedBase','combinedHalf','combinedHalfGradual'].includes(r.selectedId))throw Error('研究摘要格式無法確認');
 window.exposureMa120Study=r;
 const winner=r.test.find(x=>x.id===r.selectedId),core=r.test.find(x=>x.id==='ma120Core');
 document.getElementById('ma120StudyBody').innerHTML=`<p>基準Beta ${r.baseline.toFixed(2)}，資料截至 ${escape(r.asOf)}。預先固定8組規則，前段選配方、後段只否決，不依後段另選第二名。</p><p class="heat-study-caution">前段評分首選：${escape(winner.name)}；${r.passed?'通過本次後段與雙倍成本比較':'未通過後段檢查，保留原預設'}。這是已觀察歷史的追加開發比較，不是新盲測。本次預設依使用者要求採前段首選；不自動改目標或持倉，之後自選設定保留。與先前「回撤至少改善5%」的調整速度報告門檻不同，不能混稱同一次驗證。</p><p>MA120上限1對照在後段年化 ${pct(core.cagr)}、回撤 ${pct(core.maxDrawdown)}；但前段Calmar未高於現有整合規則，因此不能只用後段回頭選它為最佳。載入前段首選或MA120對照請至「設定與規則」，載入後仍須另行採用目標。</p><h3>後段比較 ${escape(r.splitDate)}～${escape(r.asOf)}</h3>${table(r.test)}<details><summary>前段與雙倍成本</summary><h3>前段評選</h3>${table(r.train)}<h3>後段雙倍成本</h3>${table(r.stress)}</details><details><summary>方法、來源與限制</summary><p>${escape(r.design.selection)}</p><p>${escape(r.methodology)}</p><p>沿用本機既存的Fugle還原日K存檔，沒有呼叫Fugle或需要新金鑰。線上0050訊號則使用證交所日線與官方企業行動，兩種來源分開標示。來源SHA256：${escape(r.design.sourceSha256)}。</p><p>前段 ${escape(r.train[0].from)}～${escape(r.train[0].to)}；目前圖上日線與研究報告截止日不同。報告只代表近似的0050／00631L／現金配置，不代表實際00685L、009816或其他持股績效。現金利息、個人稅負、整股限制及人工未照建議執行未計入。規則若頻繁跨均線，可能增加換手或錯過反彈。</p><p><a href="/ma120-report.json" target="_blank" rel="noopener">完整固定比較摘要JSON</a></p></details>`;
 window.dispatchEvent(new Event('exposure-ma120-study-ready'));
}).catch(()=>{document.getElementById('ma120StudyBody').textContent='MA120比較摘要暫不可用；不據此變更設定或宣稱策略已驗證。';});
})();
