const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),MarginData=require('../margin-data'),MarketLevelChart=require('../market-level-chart');
const nodes=new Map(),created=[],windowEvents=new Map();
function node(){const events={},attrs={},inserted=[],children=new Map();const el={events,attrs,inserted,innerHTML:'',textContent:'',value:'',clientWidth:320,setAttribute:(key,value)=>attrs[key]=String(value),addEventListener:(name,fn)=>events[name]=fn,insertAdjacentElement(position,child){inserted.push({position,child})},replaceChildren(){this.innerHTML='';this.textContent='';},querySelector(selector){if(!children.has(selector))children.set(selector,node());return children.get(selector)}};created.push(el);return el;}
const element=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)};
const days=Array.from({length:150},(_,i)=>new Date(Date.parse('2026-07-01')+i*86400000).toISOString().slice(0,10));
const stored=MarginData.mergeHistory(days.map((date,i)=>({date,listedBalance:4000+i,otcBalance:i===100?null:1000,financingRate:i===100?null:150+i/10,financingSource:'FinLab'})));
const storedVix=days.map((date,i)=>({date,close:15+i/10}));
let marketDays=60;
const sharedInspector=MarketLevelChart.createInspector({cursor:element('marketCursor'),reading:element('marketInspect')});
const benchmark=sharedInspector.addChart({chart:element('marketChart'),label:'0050',unit:'元'}),index=sharedInspector.addChart({chart:element('indexPriceSvg'),label:'加權指數',unit:'點'});
const marketWindow=()=>({...MarketLevelChart.dateWindow(marketDays,days),calendar:days});
function renderPrices(){const domain=marketWindow();benchmark.render({rows:days.map((date,i)=>({date,close:100+i})),high:250,width:320,...domain});index.render({rows:days.map((date,i)=>({date,close:20000+i})),high:21000,width:320,...domain});}
renderPrices();
const context={MarginData,MarketLevelChart,MarketQuotes:{},CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail;}},sessionStorage:{getItem:()=>null,removeItem(){}},document:{getElementById:element,querySelector:element,createElement:node,addEventListener(){}},window:{exposureMarketInspector:sharedInspector,exposureMarketWindow:marketWindow,matchMedia:()=>({matches:true,addEventListener(){}}),addEventListener:(type,fn)=>windowEvents.set(type,fn),dispatchEvent:event=>windowEvents.get(event.type)?.(event),exposureMarginHistory:{readMargin:()=>stored,readVix:()=>storedVix}},setInterval(){},fetch(){throw Error('inspecting dates must not fetch')}};
const source=fs.readFileSync(require.resolve('../margin-ui'),'utf8').replace(/\r\n/g,'\n').replace('  refreshCharts();\n})();','  globalThis.review={inspect,renderMargin,showVix,range(value){range=value;render();}};\n})();');
vm.createContext(context);vm.runInContext(source,context);
const api=context.review,panel=created.find(el=>el.innerHTML.includes('marginStatus'));
assert.match(element('marginContent').innerHTML,/id="marginCursor"[^>]+max="59"/);
api.inspect(0);assert.match(element('marginInspect').textContent,new RegExp(days[90]));assert.equal(element('marginCursor').value,0);const firstX=Number(element('marginDateGuide').attrs.x1);assert.ok(firstX>0);
panel.events.input({target:{id:'marginCursor',value:'10'}});
assert.match(element('marginInspect').textContent,new RegExp(days[100]));assert.match(element('marginInspect').textContent,/餘額 —/);assert.match(element('marginInspect').textContent,/維持率 —/);assert.match(element('marginCursor').attrs['aria-valuetext'],/上櫃 未提供/);assert.match(element('marginSelectedDetails').textContent,/融資維持率 未提供/);
api.inspect(10000);assert.equal(element('marginCursor').value,59);assert.ok(Number(element('marginDateGuide').attrs.x1)>firstX);
api.range(120);assert.match(element('marginContent').innerHTML,/id="marginCursor"[^>]+max="119"/);api.inspect(0);assert.match(element('marginInspect').textContent,new RegExp(days[30]));
api.range(60);assert.equal(element('marginCursor').value,59,'a selection outside the smaller range falls back to the latest date');
api.range(252);assert.match(element('marginContent').innerHTML,/id="marginCursor"[^>]+max="149"/);api.inspect(50);const selected=element('marginInspect').textContent;api.renderMargin(stored);assert.equal(element('marginInspect').textContent,selected,'updates preserve an inspected date');
api.renderMargin([]);assert.equal(element('marginContent').textContent,'');api.inspect(1);
api.renderMargin(stored.slice(-1));api.inspect(-99);assert.equal(element('marginCursor').value,0);assert.equal(Number(element('marginDateGuide').attrs.x1),firstX);assert.match(element('marginSelectedDetails').textContent,/上市 4,149.00 億元/);
function changePlot(changes){
  api.renderMargin(changes.map((change,i)=>({...stored[i],change})));
  const plot=element('marginContent').innerHTML.split('單日增減（億元）</text>')[1].split('融資維持率（估算）')[0];
  assert.doesNotMatch(plot,/NaN|Infinity/);
  return {
    ticks:[...plot.matchAll(/<text [^>]*>([^<]+)<\/text>/g)].map(m=>m[1]),
    zero:Number(plot.match(/data-margin-zero [^>]*y1="([^"]+)"/)?.[1]),
    bars:[...plot.matchAll(/<rect [^>]*y="([^"]+)" [^>]*height="([^"]+)"/g)].map(m=>[Number(m[1]),Number(m[2])])
  };
}
const mixed=changePlot([100,-300,0,null]);
assert.deepEqual(mixed.ticks,['+100.00','-300.00']);
const [[gainY,gainHeight],[lossY,lossHeight]]=mixed.bars;
assert.equal(gainY+gainHeight,mixed.zero);
assert.equal(lossY,mixed.zero);
assert.equal(lossHeight,3*gainHeight,'positive and negative bars share the same units per pixel');
assert.deepEqual(changePlot([100,-100]).ticks,['+100.00','0.00','-100.00']);
assert.deepEqual(changePlot([100,5]).ticks,['+100.00','0.00']);
assert.deepEqual(changePlot([-5,-100]).ticks,['0.00','-100.00']);
assert.deepEqual(changePlot([null,0]).ticks,['0.00']);
assert.deepEqual(changePlot([null]).ticks,['尚無單日增減資料']);
api.range(60);
assert.deepEqual(changePlot([-500,...Array(59).fill(50),-50]).ticks,['+50.00','0.00','-50.00']);
api.range(120);
assert.match(element('marginContent').innerHTML,/>-500.00<\/text>/);
const vix=created.find(el=>el.innerHTML.includes('id="vixHeading"'));
assert.equal(element('.index-price-panel').inserted[0].child,vix,'the collapsed VIX chart is placed under the weighted index');
assert.equal(panel.inserted.length,0,'VIX is no longer part of the financing panel');
const cursor=element('marketCursor'),slide=value=>cursor.events.input({target:{value:String(value)}});
function marketRange(value){marketDays=value;renderPrices();context.window.dispatchEvent({type:'exposure-market-range',detail:value});}
assert.doesNotMatch(vix.innerHTML,/id="vixCursor"|id="vixRanges"/,'VIX has no separate slider or range selector');
assert.equal(cursor.max,59);assert.equal(cursor.disabled,false);
assert.equal(element('vixRangeDates').textContent,`${days[90]} — ${days[149]}`);
assert.match(element('vixReading').textContent,new RegExp(days[149]+'.*29.90'));
assert.equal(element('vixSelectedPoint').attrs.cx,'315','the marker fits against the edge of a 320px chart');
assert.equal(element('vixSelectedPoint').attrs.cx,element('indexPriceSvg').querySelector('[data-market-selected]').attrs.cx);
slide(0);
assert.match(element('vixReading').textContent,new RegExp(days[90]+'.*24.00'));assert.equal(cursor.value,0);
assert.match(element('marketInspect').textContent,/0050 190.00 元.*加權指數 20,090.00 點.*VIXTWN 24.00 點/);
const vixFirstX=Number(element('vixDateGuide').attrs.x1);assert.ok(vixFirstX>0);assert.equal(Number(element('vixSelectedPoint').attrs.cx),vixFirstX);
assert.equal(Number(element('indexPriceSvg').querySelector('[data-market-guide]').attrs.x1),vixFirstX,'the index and VIX guides share actual date geometry');
element('vixChart').events.pointermove({target:{closest:selector=>selector==='[data-vix-date]'?{dataset:{vixDate:days[110]}}:null}});
assert.equal(cursor.value,20);assert.match(cursor.attrs['aria-valuetext'],new RegExp(days[110]+'.*VIXTWN 26.00'));
assert.equal(element('vixDateGuide').attrs.x1,element('indexPriceSvg').querySelector('[data-market-guide]').attrs.x1);
const selectedVix=element('vixReading').textContent;marketRange(120);assert.equal(cursor.max,119);assert.equal(element('vixReading').textContent,selectedVix);
assert.equal(element('vixRangeDates').textContent,`${days[30]} — ${days[149]}`);
api.range(60);assert.equal(cursor.max,119,'financing controls do not change the three market charts');
marketRange(252);assert.equal(cursor.max,149);slide(0);assert.match(element('vixReading').textContent,new RegExp(days[0]));
marketRange(60);assert.equal(cursor.value,59,'out-of-range dates return to latest');
slide(12);const retained=element('vixReading').textContent;api.showVix(storedVix);assert.equal(element('vixReading').textContent,retained,'refreshes retain the shared selected date');
vix.open=true;vix.events.toggle();assert.equal(element('vixReading').textContent,retained,'opening the chart retains the shared selected date');
api.showVix(storedVix.filter(row=>row.date!==days[100]));slide(10);
assert.match(element('marketInspect').textContent,new RegExp(days[100]+'.*加權指數 20,100.00 點.*VIXTWN 未提供當日資料'));
assert.equal(element('vixSelectedPoint').attrs.visibility,'hidden','a missing day is not replaced by a neighboring VIX close');
assert.equal((element('vixChart').innerHTML.match(/<polyline/g)||[]).length,2,'missing VIX sessions break the line');
api.showVix([]);assert.equal(cursor.disabled,false,'missing VIX does not disable the index slider');assert.match(element('vixReading').textContent,/未提供當日資料/);assert.equal(element('vixChart').innerHTML,'');
api.showVix(storedVix.slice(-1));slide(59);assert.match(element('vixReading').textContent,new RegExp(days[149]+'.*29.90'));assert.equal(element('vixSelectedPoint').attrs.visibility,'visible');
slide(0);assert.match(element('vixReading').textContent,new RegExp(days[90]+'.*未提供'));assert.equal(element('vixSelectedPoint').attrs.visibility,'hidden');
console.log('PASS: shared index/VIX cursor and ranges, bidirectional date guides, retained selection, missing/single-day VIX and independent financing controls without API calls');
