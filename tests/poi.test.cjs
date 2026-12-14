const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function load() {
  const ctx = vm.createContext({
    console, Math, Set, JSON,
    Storage: {getPoiPrefs: () => ({favorites: [], blocked: [], maxDetourMi: 5})},
    Geo: {distMi: () => 1, bearing: () => 0, sampleEvery: () => [{lat: 1, lon: 1}], nearestOnPath: () => ({distMi: 1, mile: 5})},
    MapModule: {}, App: {}, document: {getElementById: () => null}, window: {}, L: {},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'poi.js'), 'utf8') + '\nthis.P = PoiModule;', ctx);
  return ctx.P;
}
const el = (id, tags) => ({type: 'node', id, lat: 1, lon: 1, tags});

test('Add Stop offers exactly five groups and every sub-choice is a real category', () => {
  const P = load();
  assert.equal(JSON.stringify(P.GROUPS.map(g => g.label)), JSON.stringify(['Gas', 'Food', 'Lodging', 'Store', 'Things to See']));
  for (const g of P.GROUPS) for (const id of g.subs) assert.ok(P.CATS.some(c => c.id === id), `${g.id}/${id}`);
});
test('Hospital is not an Add Stop choice, but the category still exists for Emergency', () => {
  const P = load();
  assert.ok(!P.GROUPS.some(g => g.subs.includes('hospital')));
  assert.ok(P.CATS.some(c => c.id === 'hospital'));
});
test('Gas group has no All (gas and restrooms should not be mixed); other groups do', () => {
  const P = load();
  assert.equal(P.group('gas').all, false);
  for (const id of ['food', 'lodging', 'store', 'see']) assert.equal(P.group(id).all, true);
});
test('an unknown group falls back to Gas', () => {
  assert.equal(load().group('nope').id, 'gas');
});
test('searching a whole group sends ONE query with every sub-category', async () => {
  const P = load(); let bodies = [];
  P.overpass = async body => { bodies.push(body); return []; };
  await P.searchNearby(P.group('food').subs, 1, 1, 10);
  assert.equal(bodies.length, 1);
  for (const f of ['fast_food', 'restaurant', 'cafe']) assert.ok(bodies[0].includes(`"amenity"="${f}"`), f);
});
test('results from a group search are labelled with their own category', async () => {
  const P = load();
  P.overpass = async () => [el(1, {amenity: 'cafe', name: 'Beans'}), el(2, {amenity: 'fast_food', name: 'Burgers'}), el(3, {amenity: 'restaurant', name: 'Diner'})];
  const out = await P.searchNearby(P.group('food').subs, 1, 1, 10);
  const byName = Object.fromEntries(out.map(p => [p.name, p.cat]));
  assert.equal(JSON.stringify(byName), JSON.stringify({Beans: 'cafe', Burgers: 'fast_food', Diner: 'restaurant'}));
});
test('a single category still works with a plain string id', async () => {
  const P = load();
  P.overpass = async () => [el(1, {amenity: 'fuel', name: 'Shell'})];
  const out = await P.searchNearby('fuel', 1, 1, 10);
  assert.equal(out[0].cat, 'fuel');
});
test('Things to See finds viewpoints and attractions along a route too', async () => {
  const P = load(); let body = '';
  P.overpass = async b => { body = b; return [el(1, {tourism: 'viewpoint', name: 'Overlook'}), el(2, {tourism: 'museum', name: 'Museum'})]; };
  const out = await P.searchAlongRoute(P.group('see').subs, [[1, 1]], [0]);
  assert.ok(body.includes('viewpoint') && body.includes('museum'));
  assert.equal(out.map(p => p.cat).sort().join(), 'attraction,viewpoint');
});
test('Store group finds both shops and mechanics', async () => {
  const P = load();
  P.overpass = async () => [el(1, {shop: 'convenience', name: 'Mart'}), el(2, {shop: 'motorcycle_repair', name: 'Wrench'})];
  const out = await P.searchNearby(P.group('store').subs, 1, 1, 10);
  assert.equal(out.map(p => p.cat).sort().join(), 'mechanic,store');
});

// 2026-11-29 is a Sunday, 2026-12-01 a Tuesday, 2026-12-04 a Friday.
const at = (day, h, m = 0) => new Date(2026, day > 20 ? 10 : 11, day, h, m);
test('a later "off" rule closes that day instead of showing "Open now"', () => {
  const P = load();
  assert.equal(P.parseHours('Mo-Su 11:00-22:00; Tu off', at(1, 12)).state, 'closed');
  assert.equal(P.parseHours('Mo-Su 11:00-22:00; Su,PH off', at(29, 12)).state, 'closed');
  assert.equal(P.parseHours('Mo-Su 11:00-22:00; PH,Su off', at(29, 12)).state, 'closed');
  assert.equal(P.parseHours('Mo-Su 11:00-22:00; Tu off', at(4, 12)).state, 'open');
});
test('later hours for a day replace the earlier ones', () => {
  const P = load();
  assert.equal(P.parseHours('Mo-Su 06:00-23:00; Su 08:00-20:00', at(29, 21)).state, 'closed');
  assert.equal(P.parseHours('Mo-Su 06:00-23:00; Su 08:00-20:00', at(29, 19)).minsToClose, 60);
  assert.equal(P.parseHours('Mo-Su 06:00-22:00; Fr-Sa 06:00-24:00', at(4, 23)).state, 'open');
});
test('split shifts, holiday-only and first-Sunday rules keep working', () => {
  const P = load();
  assert.equal(P.parseHours('Mo-Fr 08:00-12:00,13:00-18:00', at(1, 9)).state, 'open');
  assert.equal(P.parseHours('Mo-Fr 08:00-12:00,13:00-18:00', at(1, 12, 30)).minsToOpen, 30);
  assert.equal(P.parseHours('Mo-Su 09:00-17:00; Dec 25 off', at(1, 10)).state, 'open');
  assert.equal(P.parseHours('Mo-Su 09:00-17:00; Su[1] off', at(29, 10)).state, 'open');
});
test('after midnight, last night\'s hours decide', () => {
  const P = load();
  const late = 'Su-Th 11:00-22:00; Fr-Sa 11:00-02:00';
  // 1 a.m. Sunday: still open from Saturday.
  assert.equal(P.parseHours(late, at(29, 1)).state, 'open');
  assert.equal(P.parseHours(late, at(29, 1)).minsToClose, 60);
  assert.equal(P.parseHours(late, at(29, 3)).state, 'closed');
  // Open Friday and Saturday nights only: 1 a.m. Friday is not open yet.
  assert.equal(P.parseHours('Fr-Sa 18:00-02:00', at(4, 1)).state, 'closed');
  assert.equal(P.parseHours('Fr-Sa 18:00-02:00', at(29, 1)).state, 'open');
  assert.equal(P.parseHours('Fr-Sa 18:00-02:00; Su off', at(29, 1)).state, 'open');
  assert.equal(P.parseHours('Mo-Su 18:00-02:00', at(1, 1)).state, 'open');
  assert.equal(P.parseHours('Mo-Su 18:00-02:00', at(1, 19)).minsToClose, 420);
});
test('a listing with two numbers gets a separate Call link for each', () => {
  const P = load();
  const list = raw => JSON.stringify(P.phoneList(raw).map(p => p.dial));
  assert.equal(list('+1 520-555-0100;+1 520-555-0101'), '["+15205550100","+15205550101"]');
  assert.equal(list('(520) 555-0100, (520) 555-0101'), '["5205550100","5205550101"]');
  assert.equal(list('520-555-0100 / 520-555-0101'), '["5205550100","5205550101"]');
  assert.equal(list('520-555-0100 or 520-555-0101'), '["5205550100","5205550101"]');
  assert.equal(list('520-555-0100 ext. 12'), '["5205550100"]');
  assert.equal(P.phoneList('520-555-0100 ext. 12')[0].label, '520-555-0100 ext. 12');
  assert.equal(list('1-800-FLOWERS'), '["1-800-FLOWERS"]');
  assert.equal(list('520-555-0100;520-555-0100'), '["5205550100"]');
  assert.equal(list(''), '[]');
  assert.equal(list('yes'), '[]');
});
