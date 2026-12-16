const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const box = (value = '') => ({value, dataset: {}});
const type = (input, text) => { input.value = text; input.dataset.typed = text; };
const viaRow = (value, name) => {
  const input = box(value);
  return {input, dataset: name ? {name, lat: '1', lon: '2'} : {}, querySelector: () => input};
};

function load() {
  const els = {planFrom: box('Current location'), planTo: box('Old Place'),
    planStatus: {}, planResults: {}};
  const rows = [];
  const asked = [];
  const ctx = vm.createContext({console, Math, Set, JSON, Date, window: {}, L: {}, MapModule: {},
    document: {getElementById: id => els[id] || null, querySelectorAll: () => rows},
    App: {escapeHtml: s => s}, Geo: {}});
  vm.runInContext(src('route.js') + '\nthis.R = RouteModule;', ctx);
  const R = ctx.R;
  R.from = {name: 'Current location', lat: 1, lon: 1};
  R.to = {name: 'Old Place', lat: 2, lon: 2};
  R.freshDepart = () => {};
  // Stop after the routing request: these tests are about whether it is made.
  R.fetchRoutes = async points => { asked.push(Array.from(points, p => p.name)); throw new Error('stop here'); };
  const go = async () => { await R.plan(); return {asked: asked.pop(), status: els.planStatus.innerHTML}; };
  return {R, els, rows, go};
}

test('chosen places are routed as before', async () => {
  const {go} = load();
  assert.deepEqual((await go()).asked, ['Current location', 'Old Place']);
});

test('a new destination typed but not tapped does not route to the old one', async () => {
  const {els, go} = load();
  type(els.planTo, 'Bisbee');
  const r = await go();
  assert.equal(r.asked, undefined);
  assert.match(r.status, /To<\/strong> field and tap a result/);
});

test('an emptied destination does not route to the old one', async () => {
  const {els, go} = load();
  type(els.planTo, '');
  assert.equal((await go()).asked, undefined);
});

test('retyping the same destination, or a later pick from elsewhere, is fine', async () => {
  const {els, go} = load();
  type(els.planTo, 'Old Place');
  assert.ok((await go()).asked);
  type(els.planTo, 'Bis');
  els.planTo.value = 'Old Place';   // filled by a saved route, trip or map card
  assert.ok((await go()).asked);
});

test('a typed start that was not tapped is not swapped for GPS', async () => {
  const {els, go} = load();
  type(els.planFrom, 'Sierra Vista');
  const r = await go();
  assert.equal(r.asked, undefined);
  assert.match(r.status, /From<\/strong>/);
});

test('an emptied start box still starts from GPS', async () => {
  const {els, go} = load();
  type(els.planFrom, '');
  assert.ok((await go()).asked);
});

test('stops: unpicked text is flagged, an emptied stop is dropped', async () => {
  const {rows, go} = load();
  const stop = viaRow('Sonoita', 'Sonoita');
  rows.push(stop);
  assert.deepEqual((await go()).asked, ['Current location', 'Sonoita', 'Old Place']);
  type(stop.input, 'Patagonia');
  const r = await go();
  assert.equal(r.asked, undefined);
  assert.match(r.status, /stop along the way/);
  type(stop.input, '');
  assert.deepEqual((await go()).asked, ['Current location', 'Old Place']);
});
