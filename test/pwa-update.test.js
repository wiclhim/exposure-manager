'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const {prepareRelease}=require('../scripts/prepare-release');
const source=fs.readFileSync(path.join(__dirname,'../install.js'),'utf8');
const oldVersion='1'.repeat(20),newVersion='2'.repeat(20);
const flush=()=>new Promise(resolve=>setTimeout(resolve,5));

function harness(loaded=oldVersion,href='https://example.test/?view=overview#shioaji=backup',session=new Map()){
  const events=new Map(),elements=new Map(),requests=[],replacements=[],cleaned=[];
  const state={version:loaded,online:true,hidden:false,editing:false,focused:false,fail:false,now:100000};
  function node(){
    const handlers=new Map();
    return {children:[],textContent:'',value:'',hidden:false,append(...children){this.children.push(...children);},get firstElementChild(){return this.children[0];},setAttribute(){},addEventListener:(event,handler)=>handlers.set(event,handler),fire:event=>handlers.get(event)?.(),remove(){this.removed=true;},matches(){return state.focused;}};
  }
  for(const id of ['installAppBtn','installStrip','installHelp','closeInstallHelp','installHelpStatus'])elements.set(id,node());
  const listen=(target,name,handler)=>{const key=target+':'+name;if(!events.has(key))events.set(key,[]);events.get(key).push(handler);};
  const document={
    readyState:'loading',body:node(),activeElement:node(),get hidden(){return state.hidden;},
    querySelector:selector=>selector==='meta[name="app-version"]'?(loaded?{content:loaded}:null):
      (state.editing&&selector.includes('.modal-backdrop.open'))||(state.pairing&&selector.includes('#pairNgrokBtn:disabled'))||(state.confirming&&selector.includes('[data-rbconfirm]'))?node():null,
    getElementById:id=>elements.get(id)||null,createElement:node,
    addEventListener:(name,handler)=>listen('document',name,handler)
  };
  const window={
    location:{href,replace:url=>replacements.push(url),reload:()=>replacements.push('reload')},
    history:{state:null,replaceState:(_state,_title,url)=>cleaned.push(url)},
    addEventListener:(name,handler)=>listen('window',name,handler),
    matchMedia:()=>({matches:false,addEventListener(){}})
  };
  class Clock extends Date {static now(){return state.now;}}
  const navigator={get onLine(){return state.online;},serviceWorker:{addEventListener:(name,handler)=>listen('worker',name,handler),register:async()=>({update:async()=>{}})}};
  const sessionStorage={getItem:key=>session.get(key),setItem:(key,value)=>session.set(key,value)};
  vm.runInNewContext(source,{window,document,navigator,sessionStorage,URL,Date:Clock,AbortSignal,setTimeout,fetch:async(url,options)=>{
    requests.push({url,options});if(state.fail)throw Error('offline');return {ok:true,json:async()=>({version:state.version})};
  }});
  return {state,requests,replacements,cleaned,elements,document,async emit(target,name,event={}){
    for(const handler of events.get(target+':'+name)||[])handler(event);await flush();
  }};
}

(async()=>{
  let app=harness();
  await app.emit('window','load');
  assert.equal(app.requests.length,1);assert.equal(app.requests[0].options.cache,'no-store');
  assert.equal(app.requests[0].url,'/app-version.json','version checks never request broker quotes');
  assert.equal(app.replacements.length,0,'current pages do not reload');
  await app.emit('window','pageshow',{persisted:false});
  assert.equal(app.requests.length,1,'coalesce startup lifecycle events');
  app.state.version=newVersion;app.state.hidden=true;app.state.now+=61000;
  await app.emit('document','visibilitychange');assert.equal(app.requests.length,1,'hidden apps do not check or reload');
  app.state.hidden=false;await app.emit('document','visibilitychange');
  assert.equal(app.replacements.length,1,'resuming an old page automatically navigates to the new release');
  const target=new URL(app.replacements[0]);assert.equal(target.searchParams.get('_app'),newVersion);
  assert.equal(target.searchParams.get('view'),'overview');assert.equal(target.hash,'#shioaji=backup');
  await app.emit('window','online');assert.equal(app.replacements.length,1,'in-flight navigation must not loop');

  app=harness();app.state.version=newVersion;
  await app.emit('window','pageshow',{persisted:true});assert.equal(app.replacements.length,1,'bfcache restoration checks the document version');
  app=harness(null);app.state.version=newVersion;
  await app.emit('window','load');assert.equal(app.replacements.length,1,'legacy HTML without a version marker migrates automatically');

  for(const protection of ['editing','focused','settings','cash','pairing','confirming']){
    app=harness();app.state.version=newVersion;
    if(['editing','focused','pairing','confirming'].includes(protection))app.state[protection]=true;
    if(protection==='settings')app.elements.set('settingsSaveStatus',{textContent:'尚有未儲存變更'});
    if(protection==='cash')app.elements.set('cashAdjustmentAmount',{value:'-500'});
    await app.emit('window','load');assert.equal(app.replacements.length,0,protection+' must defer automatic reload');
    assert.ok(app.document.body.children.some(n=>n.className==='app-update-notice'),'explain a deferred update');
    app.state.editing=false;app.state.focused=false;app.state.pairing=false;app.state.confirming=false;app.elements.delete('settingsSaveStatus');app.elements.delete('cashAdjustmentAmount');
    await app.emit('document','focusout');assert.equal(app.replacements.length,1,'continue the pending update after editing ends');
  }
  app=harness();app.state.version=newVersion;app.state.fail=true;
  await app.emit('window','load');assert.equal(app.replacements.length,0,'network failures retain the current page');
  app.state.fail=false;await app.emit('window','online');assert.equal(app.replacements.length,1,'retry on reconnection');
  app=harness();app.state.version='not-a-release';await app.emit('window','load');assert.equal(app.replacements.length,0);
  app=harness(oldVersion,'https://example.test/?_app='+newVersion);app.state.version=newVersion;
  await app.emit('window','load');assert.equal(app.replacements.length,0,'a persistently stale response cannot cause a reload loop');
  app.document.body.children.find(node=>node.className==='app-update-notice').children[1].fire('click');
  await app.emit('document','click');assert.deepEqual(app.replacements,['reload'],'an explicit update does not trigger a second navigation');
  const session=new Map();
  app=harness(oldVersion,'https://example.test/?_app='+newVersion,session);app.state.version=newVersion;
  await app.emit('window','load');await app.emit('worker','message',{data:{type:'exposure-update-ready',version:newVersion}});
  assert.deepEqual(app.replacements,['reload'],'a newly activated worker gets one automatic retry');
  app=harness(oldVersion,'https://example.test/?_app='+newVersion,session);app.state.version=newVersion;
  await app.emit('window','load');await app.emit('worker','message',{data:{type:'exposure-update-ready',version:newVersion}});
  assert.equal(app.replacements.length,0,'worker notifications cannot create an across-reload loop');
  app=harness(newVersion,'https://example.test/?view=overview&_app='+newVersion+'#keep');
  assert.equal(new URL(app.cleaned[0]).searchParams.has('_app'),false);assert.equal(new URL(app.cleaned[0]).hash,'#keep');

  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'exposure-update-test-'));
  try{
    fs.writeFileSync(path.join(temporary,'index.html'),'<head><meta name="app-version" content="development" /><link rel="stylesheet" href="/theme.css" /></head><script src="/app.js"></script>');
    fs.writeFileSync(path.join(temporary,'app.js'),'window.started=true;\r\n');
    fs.writeFileSync(path.join(temporary,'theme.css'),"@import url('/base.css') layer(legacy);\n");
    fs.writeFileSync(path.join(temporary,'base.css'),':root{color:red}\n');
    fs.writeFileSync(path.join(temporary,'sw.js'),"const APP_VERSION = 'development';\n");
    const version=prepareRelease(temporary),html=fs.readFileSync(path.join(temporary,'index.html'),'utf8');
    assert.match(version,/^[a-f0-9]{20}$/);assert.ok(html.includes('content="'+version+'"'));
    assert.ok(html.includes('/app.js?v='+version));assert.ok(html.includes('/theme.css?v='+version));
    assert.ok(fs.readFileSync(path.join(temporary,'theme.css'),'utf8').includes('/base.css?v='+version));
    assert.ok(fs.readFileSync(path.join(temporary,'sw.js'),'utf8').includes("APP_VERSION = '"+version+"'"));
    assert.equal(JSON.parse(fs.readFileSync(path.join(temporary,'app-version.json'))).version,version);
    assert.equal(fs.readFileSync(path.join(temporary,'app.js'),'utf8'),'window.started=true;\r\n','preserve line endings in untouched sources');
    assert.equal(prepareRelease(temporary),version,'repeated builds must produce the same release');
    fs.appendFileSync(path.join(temporary,'app.js'),'window.fixed=true;\n');const next=prepareRelease(temporary);
    assert.notEqual(next,version,'script changes create a new document and asset version');
    fs.appendFileSync(path.join(temporary,'base.css'),'body{color:blue}\n');assert.notEqual(prepareRelease(temporary),next,'imported CSS changes also update the release');
  }finally{
    const resolved=path.resolve(temporary);
    assert.equal(path.dirname(resolved),path.resolve(os.tmpdir()));assert.ok(path.basename(resolved).startsWith('exposure-update-test-'));
    fs.rmSync(resolved,{recursive:true,force:true});
  }
  const config=JSON.parse(fs.readFileSync(path.join(__dirname,'../vercel.json')));
  assert.equal(config.outputDirectory,'.','the static build serves this repository root instead of a nonexistent public directory');
  for(const route of ['/','/index.html','/app-version.json'])assert.equal(config.headers.find(header=>header.source===route).headers.find(header=>header.key==='Cache-Control').value,'no-store');
  console.log('PASS: versioned release assets, mobile/bfcache resume, legacy HTML migration, edit protection, offline retry, reload-loop prevention and document cache headers');
})().catch(error=>{console.error(error);process.exitCode=1});
