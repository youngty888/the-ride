const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('starting a ride resets the on-screen speed, distance and time to zero', () => {
  const els = {statSpeed: {textContent: '61'}, statDistance: {textContent: '42.5'}, statTime: {textContent: '93:10'}};
  const ctx = vm.createContext({console, Math, Date, Set, Object,
    L: {polyline: () => ({addTo() { return this; }, setLatLngs() {}})},
    document: {getElementById: id => els[id] || null, addEventListener() {}},
    RouteModule: {to: null}, App: {promptEndRide() {}, hideArrivalPrompt() {}},
    Storage: {today: () => '2026-01-01', genId: () => 'x', saveRide() {}}});
  vm.runInContext(src('geo.js') + '\n' + src('map.js') + '\nthis.M = MapModule;', ctx);
  ctx.M.map = {removeLayer() {}};
  ctx.M.startRideTracking();
  assert.equal(els.statSpeed.textContent, '0');
  assert.equal(els.statDistance.textContent, '0.0');
  assert.equal(els.statTime.textContent, '00:00');
});
