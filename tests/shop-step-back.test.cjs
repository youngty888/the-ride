// A job started or finished by mistake can be moved back one step (no SQL: the
// database already allows one step either way).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(confirmAnswer) {
  const calls = [];
  const ctx = { document: { addEventListener() {} }, console, confirm: () => confirmAnswer };
  ctx.globalThis = ctx; ctx.window = ctx;
  ctx.ShApi = { rpc: async (fn, args) => { calls.push([fn, args]); return {}; } };
  vm.createContext(ctx);
  for (const f of ['sh-calc.js', 'sh-app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'shop', f), 'utf8'), ctx, { filename: f });
  return { App: ctx.App, calls };
}

test('step back map only goes one step', () => {
  const { App } = load(true);
  assert.deepEqual(JSON.parse(JSON.stringify(App.PREV)), { in_progress: ['estimate', 'Back to estimate'], complete: ['in_progress', 'Back to in progress'] });
});

test('moving back asks first and does nothing on Cancel', async () => {
  const { App, calls } = load(false);
  App.jobs = [{ id: 'j1', status: 'complete', estimate_number: 1004 }];
  App.refresh = async () => true; App.message = () => {};
  await App.setStatus('j1', 'in_progress', null);
  assert.equal(calls.length, 0);
});

test('moving back after OK calls the status function once', async () => {
  const { App, calls } = load(true);
  App.jobs = [{ id: 'j1', status: 'complete', estimate_number: 1004 }];
  App.refresh = async () => true; App.message = () => {};
  await App.setStatus('j1', 'in_progress', null);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['shop_set_job_status', { p_job_id: 'j1', p_status: 'in_progress' }]]);
});
