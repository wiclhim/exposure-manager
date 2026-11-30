// Keep this in the existing entry point so cached older HTML can also update.
(() => {
  'use strict';
  const loadedVersion=document.querySelector('meta[name="app-version"]')?.content||'legacy';
  let pendingVersion=null,checking=false,reloading=false,lastCheck=-Infinity;
  let notice=null;
  let workerVersion=null;
  const workerRetryKey='exposureWorkerUpdateRetry.v1';
  const versionPattern=/^[a-f0-9]{20}$/;
  function canReload() {
    const active=document.activeElement;
    return !document.hidden&&!document.querySelector('.modal-backdrop.open,dialog[open],#pairNgrokBtn:disabled,#pairShioajiBtn:disabled,[data-rbconfirm]')
      &&!active?.matches('input,textarea,select,[contenteditable="true"]')
      &&!document.getElementById('settingsSaveStatus')?.textContent.includes('尚有未儲存')
      &&!document.getElementById('cashAdjustmentAmount')?.value.trim();
  }
  function showNotice(message) {
    if(!notice){
      notice=document.createElement('aside');notice.className='app-update-notice';notice.setAttribute('role','status');
      const text=document.createElement('span'),button=document.createElement('button');
      button.type='button';button.textContent='更新網站';
      button.addEventListener('click',()=>{
        if(!canReload()){showNotice('有新版可用，請先完成或取消目前的編輯。');return;}
        reloading=true;window.location.reload();
      });
      notice.append(text,button);document.body.append(notice);
    }
    notice.firstElementChild.textContent=message;
  }
  function applyUpdate() {
    if(!pendingVersion||document.hidden||reloading)return;
    if(!canReload()){showNotice('有新版可用，完成編輯後會自動更新。');return;}
    const url=new URL(window.location.href);
    if(url.searchParams.get('_app')===pendingVersion){
      if(workerVersion===pendingVersion){
        try{
          if(sessionStorage.getItem(workerRetryKey)!==pendingVersion){
            sessionStorage.setItem(workerRetryKey,pendingVersion);reloading=true;window.location.reload();return;
          }
        }catch{}
      }
      showNotice('新版尚未載入完成，請稍後再更新。');return;
    }
    reloading=true;url.searchParams.set('_app',pendingVersion);window.location.replace(url.href);
  }
  async function checkVersion(force=false) {
    if(document.hidden||navigator.onLine===false||checking||reloading)return;
    if(!force&&Date.now()-lastCheck<60000){applyUpdate();return;}
    checking=true;lastCheck=Date.now();
    try {
      const response=await fetch('/app-version.json',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)});
      if(!response.ok)return;
      const {version}=await response.json();
      if(!versionPattern.test(version))return;
      pendingVersion=version===loadedVersion?null:version;
      if(!pendingVersion){notice?.remove();notice=null;return;}
      applyUpdate();
    } catch {
      // Offline checks must not interrupt the portfolio or change stored data.
    } finally {checking=false;}
  }
  const url=new URL(window.location.href);
  if(url.searchParams.get('_app')===loadedVersion){
    url.searchParams.delete('_app');window.history.replaceState(window.history.state,'',url.href);
  }
  window.addEventListener('load',()=>void checkVersion());
  window.addEventListener('pageshow',event=>void checkVersion(event.persisted));
  window.addEventListener('online',()=>void checkVersion(true));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void checkVersion();});
  for(const event of ['focusout','submit','click'])document.addEventListener(event,()=>{if(pendingVersion)setTimeout(applyUpdate,0);});
  navigator.serviceWorker?.addEventListener('message',event=>{
    if(event.data?.type==='exposure-update-ready'){workerVersion=event.data.version;void checkVersion(true);}
  });
  window.addEventListener('exposure-operation-complete',()=>{if(pendingVersion)setTimeout(applyUpdate,0);});
  void Promise.resolve().then(()=>checkVersion());
})();

(() => {
  'use strict';
  let installPrompt = null;
  const button = document.getElementById('installAppBtn');
  const strip = document.getElementById('installStrip');
  const help = document.getElementById('installHelp');
  const standalone = window.matchMedia('(display-mode: standalone)');
  const update = () => { strip.hidden = standalone.matches || navigator.standalone === true; };
  update();
  standalone.addEventListener('change', update);
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    button.textContent = '安裝桌面 App';
  });
  window.addEventListener('appinstalled', () => { installPrompt = null; strip.hidden = true; });
  document.getElementById('closeInstallHelp').addEventListener('click', () => help.close());
  button.addEventListener('click', async () => {
    if (!installPrompt) { help.showModal(); return; }
    const prompt = installPrompt;
    installPrompt = null;
    button.disabled = true;
    try {
      await prompt.prompt();
      const result = await prompt.userChoice;
      if (result.outcome === 'accepted') strip.hidden = true;
    } catch (_) {
      document.getElementById('installHelpStatus').textContent = '瀏覽器未開啟安裝視窗，請使用下列方式安裝。';
      help.showModal();
    } finally { button.disabled = false; }
  });
  if ('serviceWorker' in navigator) {
    let registration=null;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(worker=>{registration=worker;}).catch(() => {
        // Browsing and portfolio data continue to work when offline support is unavailable.
      });
    });
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden)registration?.update().catch(()=>{});
    });
  }
})();
