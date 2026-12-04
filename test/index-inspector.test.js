const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const IndexRisk = require('../risk-engine');
const RiskPolicy = require('../risk-policy');

let history = Array.from({length:240}, (_, index) => {
  const close = 20000 + index * 3 + Math.sin(index / 8) * 400;
  return {
    date:new Date(Date.parse('2026-12-03') - (239-index) * 86400000).toISOString().slice(0,10),
    close, high:close+90, low:close-90
  };
});
const nodes = new Map(), created = [];
let targetWrites = 0, storageWrites = 0;
function node() {
  const events = {}, attrs = {};
  const element = {
    events, attrs, textContent:'', innerHTML:'', value:'',
    append(){}, querySelectorAll:()=>[],
    addEventListener:(name, handler)=>events[name]=handler,
    setAttribute:(name, value)=>attrs[name]=String(value)
  };
  created.push(element);
  return element;
}
function element(id) {
  if (!nodes.has(id)) nodes.set(id, node());
  return nodes.get(id);
}
const context = {
  IndexRisk, RiskPolicy, MarketQuotes:require('../market-quotes'),
  localStorage:{getItem:()=>JSON.stringify({baselinePreset:'1.30',baseline:1.3}),setItem(){storageWrites++;}},
  sessionStorage:{getItem:()=>null,removeItem(){}},
  document:{getElementById:element,createElement:node,querySelector:node,addEventListener(){}},
  window:{
    exposureIndexHistory:{read:()=>history},
    exposureRiskBridge:{getTarget:()=>1.7,setTarget(){targetWrites++;}},
    addEventListener(){},dispatchEvent(){}
  },
  ExposureOverheatUI:{
    render:(advice, base, row)=>`${row.date} stage=${advice.stage} heat=${advice.heat.level} K=${row.k}`,
    comparison:()=>'', rules:()=>''
  },
  CustomEvent:class{}, setInterval(){},
  fetch(){throw Error('Browsing indicator dates must not request data');}
};
const source = fs.readFileSync(require.resolve('../index-signals-ui'),'utf8').replace(
  '  if(!historyStore.read().length){',
  '  globalThis.review={render,inspectIndicators,range(value){range=value;render();}};return;\n  if(!historyStore.read().length){'
);
vm.createContext(context);
vm.runInContext(source, context);
const api = context.review;
const panel = created.find(item=>item.className==='panel index-signals-panel');
api.render();
assert.equal(element('indexIndicatorCursor').value,59);
assert.match(element('indexIndicatorInspect').textContent,/^2026-12-03/);
const latestAdvice = element('indexSignalsContent').innerHTML;
const expected = RiskPolicy.decorate(IndexRisk.calculate(history));

panel.events.input({target:{id:'indexIndicatorCursor',value:'40'}});
const selected = expected[220];
assert.equal(element('indexKdReading').textContent,`K ${selected.k.toFixed(2)} ／ D ${selected.d.toFixed(2)}`);
assert.equal(element('indexRsiReading').textContent,selected.rsi.toFixed(2));
assert.match(element('indexIndicatorReasons').innerHTML,new RegExp(selected.date));
assert.equal(element('indexSignalsContent').innerHTML,latestAdvice,'history inspection cannot re-render the current Beta recommendation');
assert.match(element('indexIndicatorCursor').attrs['aria-valuetext'],/收盤.*MACD 柱/);

api.render();
assert.equal(element('indexIndicatorCursor').value,40,'refresh preserves a historical selection');
api.inspectIndicators(0);
assert.match(element('indexIndicatorReasons').innerHTML,/MA200 尚未齊備/);
api.range(252);
api.inspectIndicators(0);
assert.match(element('indexKdReading').textContent,/K — ／ D —/,'warmup values remain missing');
assert.equal(element('indexRsiReading').textContent,'—');
api.range(60);
assert.equal(element('indexIndicatorCursor').value,59,'a selection outside the new range returns to the latest date');
api.range(120);
assert.equal(element('indexIndicatorCursor').value,119);
api.inspectIndicators(10000);
assert.equal(element('indexIndicatorCursor').value,119);

history = [...history,{date:'2026-12-04',close:21000,high:21100,low:20900}];
api.render();
assert.match(element('indexIndicatorInspect').textContent,/^2026-12-04/,'following the latest date advances when a new daily bar arrives');
history = [];
api.render();
api.inspectIndicators(0);
assert.match(element('indexSignalsContent').textContent,/^$/);
assert.equal(targetWrites,0,'inspecting history never applies a Beta target');
assert.equal(storageWrites,0,'dragging the date cursor does not persist portfolio changes');
console.log('PASS: synchronized historical indicator values/reasons, warmup gaps, selection/range behavior, new bars and no fetch/target writes');
