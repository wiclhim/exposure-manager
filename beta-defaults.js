(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.BetaDefaults=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const defaults=Object.freeze({version:'ma120-study-20261211-v1',id:'currentFast',model:'recovery',execution:'fastDown',benchmarkMode:'off',overheatEnabled:true,baseline:1.3});
function migrate(input){
 const saved=input&&typeof input==='object'&&!Array.isArray(input)?input:{};
 if(saved.defaultPresetVersion===defaults.version)return {...saved};
 return {...saved,model:defaults.model,execution:defaults.execution,benchmarkMode:defaults.benchmarkMode,
  overheatEnabled:defaults.overheatEnabled,baseline:Number.isFinite(saved.baseline)&&saved.baseline>=0&&saved.baseline<=5?saved.baseline:defaults.baseline,
  baselinePreset:'1.30',defaultPresetVersion:defaults.version};
}
return {defaults,migrate};
});
