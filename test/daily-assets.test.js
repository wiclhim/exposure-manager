const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

let now = Date.parse('2026-12-06T14:00:00+08:00');
class Clock extends Date {
  constructor(...args) {
    super(...(args.length ? args : [now]));
  }
  static now() {
    return now;
  }
}

function harness() {
  const nodes = new Map();
  function makeNode() {
    const classes = new Set();
    return {
      textContent: '',
      innerHTML: '',
      value: '',
      hidden: false,
      style: {},
      dataset: {},
      children: [{ hidden: false }, { hidden: false }],
      setAttribute() {},
      append() {},
      insertBefore() {},
      click() {},
      remove() {},
      querySelector: () => makeNode(),
      querySelectorAll: () => [],
      addEventListener() {},
      classList: {
        toggle(name, on) {
          if (on) classes.add(name);
          else classes.delete(name);
        },
        contains: name => classes.has(name),
        add: name => classes.add(name),
        remove: name => classes.delete(name)
      }
    };
  }
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, makeNode());
    return nodes.get(id);
  };
  let storageWrites = 0;
  let confirmCalls = 0;
  const context = {
    Date: Clock,
    setTimeout,
    clearTimeout,
    IndexRisk: require('../risk-engine'),
    MarginData: require('../margin-data'),
    CnnSentiment: require('../cnn-sentiment'),
    StockFlowData: require('../stock-flow-data'),
    confirm: () => {
      confirmCalls++;
      return true;
    },
    window: { dispatchEvent() {} },
    document: {
      hidden: false,
      getElementById: element,
      createElement: makeNode,
      querySelector: () => makeNode(),
      querySelectorAll: () => [],
      body: { appendChild() {} }
    },
    localStorage: {
      getItem: () => null,
      setItem() {
        storageWrites++;
      }
    },
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    CustomEvent: class {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    Blob,
    URL: {
      createObjectURL(blob) {
        context.download = blob;
        return 'blob:daily-assets-test';
      },
      revokeObjectURL() {}
    }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../market-quotes.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../market-level-chart.js'), 'utf8'), context);
  const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8').replace('  init();', `
    globalThis.testApi = {
      set(value) { state = normalizeStateShape(value); },
      get: () => state,
      record: recordDailyAssetTotal,
      renderDailyAssets,
      renderOverview,
      normalize: normalizeDailyAssets,
      merge: mergeDailyAssets,
      backup: backupData,
      restore: restoreData
    };
  `);
  vm.runInContext(source, context);
  return {
    api: context.testApi,
    context,
    element,
    writes: () => storageWrites,
    confirms: () => confirmCalls
  };
}

(async () => {
  const { api, context, element, writes, confirms } = harness();

  // 1. Empty portfolio (total === 0) must not record an entry and must stay hidden
  api.set({ holdings: [], cash: 0, cashUsd: 0, usdTwd: 32, settings: { benchmark: '0050', target: { lever: 20, core: 60, cash: 20 }, targetBeta: 1, tolerance: 10 } });
  const writesBeforeEmpty = writes();
  api.renderOverview();
  assert.equal(api.get().dailyAssetHistory.length, 0, 'zero portfolio value is not recorded');
  assert.equal(element('dailyAssetDetails').hidden, true, 'empty daily asset history stays hidden');
  assert.equal(writes(), writesBeforeEmpty, 'empty render does not persist a zero record');

  // 2. Overflow / non-finite values are rejected in both record and normalize
  assert.equal(api.record(1e308), false, 'overflowing total is rejected before storage');
  assert.equal(api.normalize([{ date: '2026-12-06', total: 1e308 }]).length, 0, 'overflowing total is filtered by normalizer');

  // 3. Mixed updatedAt vs null deduplication never lets null overwrite timestamped entry
  const deduped = JSON.parse(JSON.stringify(api.normalize([
    { date: '2026-12-05', total: 200, updatedAt: 1700000000000 },
    { date: '2026-12-05', total: 100, updatedAt: null }
  ])));
  assert.deepEqual(deduped, [{ date: '2026-12-05', total: 200, updatedAt: 1700000000000 }]);

  // 4. Positive portfolio value records under Taipei date and un-hides details
  api.set({
    holdings: [{ id: 'h1', symbol: '0050', name: '元大台灣50', category: 'core', quantity: 1000, beta: 1, manualPrice: 100 }],
    cash: 50000,
    cashUsd: 0,
    usdTwd: 32,
    settings: { benchmark: '0050', target: { lever: 20, core: 60, cash: 20 }, targetBeta: 1, tolerance: 10 }
  });
  const writesBeforeFirst = writes();
  api.renderOverview();
  assert.equal(writes(), writesBeforeFirst + 1, 'first positive render persists today asset total');
  assert.deepEqual(JSON.parse(JSON.stringify(api.get().dailyAssetHistory)), [{ date: '2026-12-06', total: 150000, updatedAt: now }]);
  assert.equal(element('dailyAssetDetails').hidden, false, 'panel reveals once at least one day is recorded');
  assert.equal(element('dailyAssetCount').textContent, '（1 天）');
  assert.match(element('dailyAssetRows').innerHTML, /2026-12-06/);
  assert.match(element('dailyAssetRows').innerHTML, /NT\$150,000/);
  assert.match(element('dailyAssetRows').innerHTML, />—</, 'first recorded day shows dash for prior diff');

  // 5. Re-rendering on same day with unchanged total does not trigger extra localStorage writes
  now = Date.parse('2026-12-06T14:05:00+08:00');
  const writesBeforeNoop = writes();
  api.renderOverview();
  assert.equal(writes(), writesBeforeNoop, 'unchanged same-day total avoids redundant persist');
  assert.equal(api.get().dailyAssetHistory.length, 1);

  // 6. Updating total on the same day overwrites the existing date in place
  now = Date.parse('2026-12-06T14:30:00+08:00');
  api.get().holdings[0].manualPrice = 110; // 110,000 + 50,000 = 160,000
  api.renderOverview();
  assert.equal(api.get().dailyAssetHistory.length, 1);
  assert.equal(api.get().dailyAssetHistory[0].total, 160000);
  assert.equal(api.get().dailyAssetHistory[0].updatedAt, now);

  // 7. Next day records a second entry, keeps previous day intact, and shows newest-first with diff
  now = Date.parse('2026-12-07T09:15:00+08:00');
  api.get().holdings[0].manualPrice = 126; // 126,000 + 50,000 = 176,000 (+16,000 / +10.00%)
  api.renderOverview();
  assert.equal(api.get().dailyAssetHistory.length, 2);
  assert.equal(element('dailyAssetCount').textContent, '（2 天）');
  const rowsHtml = element('dailyAssetRows').innerHTML;
  assert.ok(rowsHtml.indexOf('2026-12-07') < rowsHtml.indexOf('2026-12-06'), 'newest date appears first');
  assert.match(rowsHtml, /\+NT\$16,000/);
  assert.match(rowsHtml, /\+10\.00%/);
  assert.match(rowsHtml, /daily-profit/);

  // 8. Date gap (12-07 -> 12-09) still computes diff against prior record
  now = Date.parse('2026-12-09T10:00:00+08:00');
  api.get().holdings[0].manualPrice = 117.2; // 117,200 + 50,000 = 167,200 (-8,800 / -5.00%)
  api.renderOverview();
  const dropHtml = element('dailyAssetRows').innerHTML;
  assert.match(dropHtml, /-NT\$8,800/);
  assert.match(dropHtml, /-5\.00%/);
  assert.match(dropHtml, /daily-loss/);

  // 9. Full backup exports dailyAssetHistory
  api.backup();
  const exported = JSON.parse(await context.download.text());
  assert.equal(exported.dailyAssetHistory.length, 3);
  assert.equal(exported.dailyAssetHistory[0].date, '2026-12-06');

  // 10. Legacy restore with positive portfolio (cash: 100 on today 2026-12-09) must NOT overwrite today's 167,200
  const confirmsBeforeLegacy = confirms();
  await api.restore({ text: async () => JSON.stringify({ holdings: [], cash: 100, settings: {} }) });
  assert.equal(confirms(), confirmsBeforeLegacy + 1);
  assert.equal(element('toast').textContent, '資料備份已匯入', 'restore must complete without runtime error');
  assert.equal(api.get().dailyAssetHistory.length, 3, 'legacy backup without dailyAssetHistory preserves local records');
  assert.equal(api.get().dailyAssetHistory.find(r => r.date === '2026-12-09').total, 167200, 'post-restore render does not overwrite today history with backup cash 100');

  // 11. Restore backup containing today's dailyAssetHistory with different portfolio value (cash: 100) preserves backup's today total
  const partialBackup = {
    holdings: [],
    cash: 100,
    settings: {},
    dailyAssetHistory: [
      { date: '2026-12-06', total: 155555, updatedAt: Date.parse('2026-12-06T13:30:00+08:00') },
      { date: '2026-12-09', total: 180000, updatedAt: Date.parse('2026-12-09T13:30:00+08:00') },
      { date: '2026-02-30', total: 999999 },
      { date: '2026-12-10', total: -50 }
    ]
  };
  await api.restore({ text: async () => JSON.stringify(partialBackup) });
  assert.equal(element('toast').textContent, '資料備份已匯入');
  const merged = api.get().dailyAssetHistory;
  assert.equal(merged.length, 3, 'invalid dates and negative totals are filtered out');
  assert.equal(merged.find(r => r.date === '2026-12-06').total, 155555, 'backup overwrites matching historical date');
  assert.equal(merged.find(r => r.date === '2026-12-07').total, 176000, 'unrelated local date survives restore');
  assert.equal(merged.find(r => r.date === '2026-12-09').total, 180000, 'backup today entry is not overwritten by cash 100');

  // 12. Invalid dailyAssetHistory types (including explicit null) are atomically rejected BEFORE confirm/persist
  for (const invalidValue of [null, { bad: true }, 'invalid', 123, true]) {
    const stateBeforeBad = JSON.stringify(api.get());
    const confirmsBeforeBad = confirms();
    const writesBeforeBad = writes();
    await api.restore({ text: async () => JSON.stringify({ holdings: [], settings: {}, dailyAssetHistory: invalidValue }) });
    assert.equal(confirms(), confirmsBeforeBad, 'invalid dailyAssetHistory must reject before confirm');
    assert.equal(writes(), writesBeforeBad, 'invalid dailyAssetHistory must not write storage');
    assert.equal(JSON.stringify(api.get()), stateBeforeBad, 'invalid dailyAssetHistory must not mutate state');
    assert.match(element('toast').textContent, /^匯入失敗：/);
  }

  console.log('PASS: daily asset total auto-recording, same-day dedupe, diff display, backup export and atomic merge restore');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
