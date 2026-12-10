const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'alerts.js'), 'utf8');

async function refresh({route, scan, quiet = false}) {
  const toasts = [];
  const ctx = vm.createContext({console, App: {toast: m => toasts.push(m)},
    RouteModule: {activeRoute: () => route}, HazardModule: {scanRoute: scan}});
  vm.runInContext(source + '\nthis.A = AlertsModule;', ctx);
  Object.assign(ctx.A, {pruneExpired: () => [], rebuildIndex() {}, renderMapReports() {}});
  await ctx.A.manualRefresh(quiet);
  return toasts;
}

test('refresh with no route only says reports were refreshed', async () => {
  assert.deepEqual(await refresh({route: null}), ['Reports refreshed.']);
});

test('a failed hazard load is reported as unavailable', async () => {
  const toasts = await refresh({route: {}, scan: async () => { throw new Error('offline'); }});
  assert.deepEqual(toasts, ['Riding without the crash cache — data file unavailable.']);
});

test('a timed refresh with a route stays silent when it works', async () => {
  assert.deepEqual(await refresh({route: {}, scan: async () => [], quiet: true}), []);
  assert.equal((await refresh({route: {}, scan: async () => []})).length, 1);
});

test('a timed refresh still says when it fails', async () => {
  const toasts = await refresh({route: {}, scan: async () => { throw new Error('offline'); }, quiet: true});
  assert.deepEqual(toasts, ['Riding without the crash cache — data file unavailable.']);
});

test('the refresh button does not claim success on its own', () => {
  assert.doesNotMatch(source, /refreshed from the network/);
});
