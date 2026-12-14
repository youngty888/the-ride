const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'route.js'), 'utf8');

function load({location = {lat: 32.22, lon: -110.97}, saved = []} = {}) {
  const els = {};
  const el = id => els[id] || (els[id] = {value: '', innerHTML: '', className: '', dataset: {}, scrollIntoView() {}});
  const fixes = [];
  const routes = new Map(saved.map(r => [r.id, r]));
  const ctx = vm.createContext({console, Math, Date, Set, JSON, setTimeout,
    document: {getElementById: el, querySelectorAll: () => []},
    MapModule: {currentLocation: location, requestOneFix: cb => fixes.push(cb)},
    Storage: {
      getRoute: id => routes.get(id), saveRoute: r => { routes.set(r.id, r); return true; }, genId: () => 'new-id',
    },
    Geo: {decodePolyline: () => [], cumulative: () => [0]}, PoiModule: {}, App: {escapeHtml: String},
    HazardModule: {}, window: {}, L: {}, prompt: (_, def) => def});
  vm.runInContext(source + '\nthis.R = RouteModule;', ctx);
  const R = ctx.R;
  const sent = [];
  // Stop plan() right after it has decided which points to route between.
  R.fetchRoutes = points => { sent.push(points); return new Promise(() => {}); };
  R.collectVia = () => {}; R.addViaRow = () => {}; R.drawRoutes = () => {}; R.showView = () => {};
  R.renderSaved = () => {};
  return {R, el, sent, fixes, routes};
}

const route = (from, extra = {}) => ({id: 'r1', name: 'My loop', from,
  to: {name: 'Mt Lemmon', lat: 32.44, lon: -110.78}, waypoints: [], createdAt: 111, ...extra});

test('loading a saved route keeps the start the rider picked', () => {
  const t = load({saved: [route({name: 'Bisbee', lat: 31.45, lon: -109.93})]});
  t.R.loadSaved('r1');
  assert.equal(t.sent[0][0].name, 'Bisbee');
  assert.equal(t.el('planFrom').value, 'Bisbee');
});

test('a route saved from GPS still starts from where the rider is now', () => {
  const t = load({saved: [route({name: 'Current location', lat: 31, lon: -109})]});
  t.R.originFollowsLocation = false;
  t.R.loadSaved('r1');
  assert.equal(t.sent[0][0].lat, 32.22);
});

test('a suggested trip planned from GPS says so in the From box', () => {
  const t = load();
  t.R.trips = [{id: 't', from: {name: 'Tucson', lat: 32, lon: -111}, to: {name: 'Sonoita', lat: 31.6, lon: -110.6}}];
  t.R.planTrip('t');
  assert.equal(t.sent[0][0].name, 'Current location');
  assert.equal(t.el('planFrom').value, 'Current location');
});

test('a late GPS fix does not replace a loaded start', () => {
  const t = load({location: null, saved: [route({name: 'Bisbee', lat: 31.45, lon: -109.93})]});
  t.R.useGpsAsOrigin(true);
  t.R.loadSaved('r1');
  t.fixes[0](true);
  assert.equal(t.R.from.name, 'Bisbee');
  assert.equal(t.R.originFollowsLocation, false);
});

function saveAgain(t, loadedRouteId) {
  t.R.loadedRouteId = loadedRouteId;
  t.R.from = {name: 'Bisbee'}; t.R.to = {name: 'Mt Lemmon'}; t.R.departAt = new Date();
  t.R.routes = [{geometry: 'g', distanceMi: 10, durationSec: 60}]; t.R.selectedIdx = 0;
  t.R.saveCurrent();
}

test('saving a loaded route again keeps its name, notes and ratings', () => {
  const t = load({saved: [route({name: 'Bisbee'}, {notes: 'gas in Benson', rating: 4, ratingCount: 1})]});
  saveAgain(t, 'r1');
  const r = t.routes.get('r1');
  assert.deepEqual([r.name, r.notes, r.rating, r.ratingCount, r.createdAt], ['My loop', 'gas in Benson', 4, 1, 111]);
});

test('saving a route that was deleted meanwhile makes a new one', () => {
  const t = load();
  saveAgain(t, 'gone');
  assert.ok(t.routes.has('new-id'));
  assert.ok(!t.routes.has('gone'));
});
