const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const trips = JSON.parse(read('data/routes_seed.json'));

function load(answer) {
  const asked = [], planned = [], els = {};
  const el = () => ({value: '', innerHTML: '', querySelectorAll: () => []});
  const ctx = vm.createContext({
    App: {escapeHtml: s => String(s)},
    Storage: {getTripReviews: () => []},
    document: {getElementById: id => els[id] || (els[id] = el())},
    confirm: msg => { asked.push(msg); return answer; }
  });
  vm.runInContext(read('route.js') + '\nthis.R = RouteModule;', ctx);
  const R = ctx.R;
  R.trips = trips;
  R.showView = () => {};
  R.plan = () => planned.push(R.to.name);
  return {R, els, asked, planned};
}

test('every road alert has its words, a source link and a checked date', () => {
  for (const {alert} of trips.filter(t => t.alert)) {
    assert.ok(alert.text && alert.source && alert.checked);
    assert.match(alert.url, /^https:\/\//);
  }
});

test('the trip list shows the Oak Creek closure with its source', async () => {
  const {R, els} = load(true);
  await R.renderTrips();
  const cards = els.tripsList.innerHTML.split('<div class="trip-card">');
  const flagged = cards.filter(c => c.includes('trip-card-alert'));
  assert.equal(flagged.length, trips.filter(t => t.alert).length);
  assert.match(flagged[0], /Oak Creek Canyon/);
  assert.match(flagged[0], /Road closed/);
  assert.match(flagged[0], /href="https:\/\/azdot\.gov\//);
});

test('Route It on a closed road asks first and does nothing on Cancel', () => {
  const {R, asked, planned} = load(false);
  R.planTrip('seed-oak-creek');
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Road closed/);
  assert.equal(planned.length, 0);
});

test('Route It still plans after OK, and never asks on an open road', () => {
  const ok = load(true);
  ok.R.planTrip('seed-oak-creek');
  assert.deepEqual(ok.planned, ['Flagstaff, AZ']);
  const open = load(false);
  open.R.planTrip(trips.find(t => !t.alert).id);
  assert.equal(open.asked.length, 0);
  assert.equal(open.planned.length, 1);
});
