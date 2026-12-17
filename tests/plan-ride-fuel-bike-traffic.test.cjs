// Plan a Ride: gas stops along the whole route, the rider's own bike, and live
// traffic in place of crash history (Tyler, Dec 17 2026).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// A straight east-west road along latitude 33, 0 to ~600 miles, vertices every ~5 mi.
function straightRoute(miles = 600) {
  const ctx = vm.createContext({console, Math});
  vm.runInContext(src('geo.js') + '\nthis.G = Geo;', ctx);
  const G = ctx.G, coords = [];
  const degPerMi = 1 / (69.17 * Math.cos(33 * Math.PI / 180));
  for (let m = 0; m <= miles; m += 5) coords.push([33, -114 + m * degPerMi]);
  return {G, coords, cum: G.cumulative(coords), degPerMi};
}

function loadPoi(G) {
  const ctx = vm.createContext({
    console, Math, Set, JSON, Map, Promise, Geo: G,
    Storage: {getPoiPrefs: () => ({favorites: [], blocked: [], maxDetourMi: 5})},
    MapModule: {}, App: {}, document: {getElementById: () => null}, window: {}, L: {},
  });
  vm.runInContext(src('poi.js') + '\nthis.P = PoiModule;', ctx);
  return ctx.P;
}

test('the map servers asked for gas are global, not the Switzerland-only one', () => {
  const {G} = straightRoute(10);
  const P = loadPoi(G);
  assert.ok(P.ENDPOINTS.length >= 2);
  for (const url of P.ENDPOINTS) assert.doesNotMatch(url, /osm\.ch|kumi\.systems/);
});

test('gas along a long route is ONE request covering the whole line', async () => {
  const {G, coords, cum, degPerMi} = straightRoute(600);
  const P = loadPoi(G);
  const bodies = [];
  P.overpass = async body => {
    bodies.push(body);
    return [100, 140, 290, 430, 560].map((m, i) => ({type: 'node', id: i + 1, lat: 33.01, lon: -114 + m * degPerMi, tags: {amenity: 'fuel', name: 'Gas ' + m}}));
  };
  const stations = await P.fuelAlongRoute(coords, cum);
  assert.equal(bodies.length, 1);
  assert.match(bodies[0], /amenity"="fuel"/);
  assert.match(bodies[0], /around:\d+/);
  assert.equal(stations.length, 5);
  assert.equal(JSON.stringify(stations.map(s => Math.round(s.routeMile / 10) * 10)), '[100,140,290,430,560]');
});

test('stops are real stations spaced inside the safe range, with no gaps', () => {
  const {G} = straightRoute(10);
  const P = loadPoi(G);
  const stations = [100, 140, 290, 430, 560].map((m, i) => ({id: i, name: 'Gas ' + m, routeMile: m, detourMi: 0.2}));
  const {stops, gaps} = P.pickFuelStops(stations, 600, 154);
  assert.equal(JSON.stringify(stops.map(s => s.chosen.routeMile)), '[140,290,430,560]');
  assert.equal(gaps.length, 0);
});

test('a real stretch with no gas is shown as a gap, not a whole-route failure', () => {
  const {G} = straightRoute(10);
  const P = loadPoi(G);
  const stations = [100, 400].map((m, i) => ({id: i, name: 'Gas ' + m, routeMile: m, detourMi: 0.2}));
  const {stops, gaps} = P.pickFuelStops(stations, 500, 154);
  assert.ok(stops.some(s => s.chosen && s.chosen.routeMile === 100));
  assert.ok(stops.some(s => s.chosen && s.chosen.routeMile === 400));
  assert.ok(gaps.length >= 1);
  assert.ok(!gaps.some(g => g.from === 0 && g.to === 500));
});

// --- the rider's own bike ---
function loadRoute({bikes, settings = {}}) {
  const els = {};
  const mk = id => (els[id] = els[id] || {id, value: '', innerHTML: '', _l: {}, addEventListener(ev, f) { this._l[ev] = f; }, set innerHTML(h) { this._h = h; const m = /value="([^"]*)"/.exec(h); this.value = m ? m[1] : ''; }, get innerHTML() { return this._h || ''; }});
  ['planBike', 'planPack'].forEach(mk);
  let saved = settings;
  const ctx = vm.createContext({
    console, Math, Date, JSON,
    document: {getElementById: id => els[id] || null},
    App: {escapeHtml: s => String(s)},
    Storage: {getBikes: () => bikes, getPacks: () => [], getRideSettings: () => ({...saved}), saveRideSettings: s => { saved = s; }},
    Geo: {}, MapModule: {}, PoiModule: {}, WeatherModule: {}, HazardModule: {},
  });
  vm.runInContext(src('route.js') + '\nthis.R = RouteModule;', ctx);
  ctx.R.updateReserveLabel = () => {};
  return {R: ctx.R, els, saved: () => saved};
}

test('bikes that arrive from the account after start-up show in the plan list', () => {
  const bikes = [];
  const {R, els} = loadRoute({bikes});
  R.populateSelectors();
  assert.match(els.planBike.innerHTML, /No bike in your garage/);
  bikes.push({id: 'b1', nickname: 'Street Glide', tankRange: 250}, {id: 'b2', nickname: 'Great White', tankRange: 220});
  R.populateSelectors();
  assert.match(els.planBike.innerHTML, /Street Glide/);
  assert.match(els.planBike.innerHTML, /Great White/);
});

test('the bike the rider picked is remembered and used for the fuel range', () => {
  const bikes = [{id: 'b1', nickname: 'Street Glide', tankRange: 250}, {id: 'b2', nickname: 'Great White', tankRange: 220}];
  const {R, els, saved} = loadRoute({bikes});
  R.populateSelectors();
  els.planBike.value = 'b2';
  els.planBike._l.change();
  assert.equal(saved().planBikeId, 'b2');
  // A fresh app start (empty list) still lands on the remembered bike.
  const again = loadRoute({bikes, settings: {planBikeId: 'b2'}});
  again.R.populateSelectors();
  assert.equal(again.els.planBike.value, 'b2');
  assert.equal(again.R.selectedBike().nickname, 'Great White');
});

test('the garage refresh also refreshes the plan bike list', () => {
  assert.match(src('app.js'), /renderGarage\(\)\s*\{[\s\S]{0,400}RouteModule\.populateSelectors\(\)/);
});

// --- live traffic in place of crash history ---
test('Plan a Ride no longer shows crash history; it has a live traffic section', () => {
  const r = src('route.js');
  assert.doesNotMatch(r, /hazardSection|renderHazards|HazardModule\.scanRoute/);
  assert.match(r, /id="trafficSection"/);
  assert.match(src('index.html'), /<script src="traffic\.js\?v=\d+"><\/script>/);
});

function loadTraffic(G) {
  const ctx = vm.createContext({console, Math, Date, JSON, Number, Geo: G, App: {escapeHtml: s => String(s)},
    HazardModule: {lemmonHtml: () => ''}, RouteModule: {activeRoute: () => null}});
  vm.runInContext(src('traffic.js') + '\nthis.T = TrafficModule;', ctx);
  return ctx.T;
}

test('only events on the route line count, in the order you reach them', () => {
  const {G, coords, cum, degPerMi} = straightRoute(300);
  const T = loadTraffic(G);
  const at = (mi, dLat = 0) => ({lat: 33 + dLat, lon: -114 + mi * degPerMi});
  const events = [
    {id: 'a', type: 'roadwork', ...at(212.4)},                          // mid-segment, on the road
    {id: 'b', type: 'closures', fullClosure: true, ...at(48)},
    {id: 'c', type: 'accidentsAndIncidents', ...at(120, 0.05)},          // ~3.5 mi off the road
    {id: 'd', type: 'roadwork', ...at(500)},                            // past the end
  ];
  const hits = T.matchRoute({coords, cum}, events);
  assert.equal(hits.map(h => h.id).join(), 'b,a');
  assert.ok(Math.abs(hits[1].routeMile - 212.4) < 0.5);
});

test('an event whose road segment crosses the route counts even if its main point is off it', () => {
  const {G, coords, cum, degPerMi} = straightRoute(100);
  const T = loadTraffic(G);
  const ev = {id: 'x', type: 'roadwork', lat: 33.2, lon: -114 + 50 * degPerMi, lat2: 33.0, lon2: -114 + 50 * degPerMi};
  assert.equal(T.matchRoute({coords, cum}, [ev]).length, 1);
});

test('traffic section says plainly when live data is off or failed, never "clear"', () => {
  const {G} = straightRoute(10);
  const T = loadTraffic(G);
  T.state = 'off';
  assert.match(T.sectionHtml(null), /isn't switched on yet/);
  T.state = 'failed';
  const html = T.sectionHtml(null);
  assert.match(html, /does not mean the road is clear/);
  assert.match(html, /id="trRetry"/);
  T.state = 'ok'; T.hits = [{type: 'closures', fullClosure: true, road: 'I-10', routeMile: 48.2, description: 'All lanes closed'}];
  assert.match(T.sectionHtml(null), /Road closed[\s\S]*Mile 48[\s\S]*I-10[\s\S]*All lanes closed/);
});

test('a late traffic answer for an old route is ignored', async () => {
  const {G} = straightRoute(10);
  const T = loadTraffic(G);
  T.render = () => {};
  let release;
  T.fetchFeed = () => new Promise(r => { release = r; });
  const first = T.loadForRoute({coords: [[33, -114], [33, -113]]});
  const r1 = release;
  T.fetchFeed = async () => ({configured: true, events: []});
  await T.loadForRoute({coords: [[33, -114], [33, -113]]});
  r1({configured: true, events: [{id: 'old', lat: 33, lon: -113.5}]});
  await first;
  assert.equal(T.hits.length, 0);
  assert.equal(T.state, 'ok');
});

test('the AZ511 key lives only on the server function', () => {
  assert.doesNotMatch(src('traffic.js'), /az511\.com\/api/);
  const fn = src('supabase/functions/traffic-events/index.ts');
  assert.match(fn, /Deno\.env\.get/);
  assert.match(fn, /AZ511_KEY/);
});
