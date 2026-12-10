'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {defaults,migrate}=require('../beta-defaults');
const initial=migrate({});assert.equal(initial.execution,'fastDown');assert.equal(initial.model,'recovery');assert.equal(initial.baseline,1.3);assert.equal(initial.overheatEnabled,true);assert.equal(initial.benchmarkMode,'off');
const before={baseline:1.6,appliedDate:'2026-12-10',model:'legacy',execution:'gradual',unrelated:'kept'};
const updated=migrate(before);assert.equal(updated.baseline,1.6,'custom risk budget is preserved');assert.equal(updated.appliedDate,before.appliedDate,'migration cannot clear cooldown or allow a second same-day adoption');assert.equal(updated.unrelated,'kept');assert.equal(before.execution,'gradual','no mutation of source');
const custom={...updated,benchmarkMode:'combinedHalf',execution:'gradual'};assert.deepEqual(migrate(custom),custom,'manual choices after migration survive refresh');
const report=JSON.parse(fs.readFileSync(require.resolve('../ma120-report.json'),'utf8'));assert.equal(report.passed,true);assert.equal(defaults.id,report.selectedId,'the shipped default must match the fixed front-selected and validated candidate');assert.equal(defaults.execution,report.selection.candidate.execution);assert.equal(report.recommendedMode,'recoveryHeat');
console.log('PASS: research-backed default, one-time migration, preserved risk budget/cooldown and subsequent user preferences');
