const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// One "page load". `disk` and `locks` outlive it, like a phone's storage and other open tabs.
function page(disk, locks) {
  let n = 0;
  const Storage = {
    today: () => '2026-12-05', genId: () => 'ride' + (++n),
    get: k => disk[k] ? JSON.parse(disk[k]) : null,
    set: (k, v) => { disk[k] = JSON.stringify(v); return true; },
    remove: k => { delete disk[k]; },
    getRides() { return this.get('rides') || []; },
    saveRide(r) { return this.set('rides', [r, ...this.getRides()]); },
  };
  const ctx = vm.createContext({console, Math, Date, Set, Object, Promise, Storage,
    navigator: {locks}, L: {polyline: () => ({addTo() { return this; }, setLatLngs() {}})},
    document: {getElementById: () => null, addEventListener() {}},
    RouteModule: {to: null}, App: {promptEndRide() {}, hideArrivalPrompt() {}}});
  vm.runInContext(src('geo.js') + '\n' + src('map.js') + '\nthis.M = MapModule;', ctx);
  ctx.M.map = {removeLayer() {}};
  return {M: ctx.M, Storage};
}

// Just enough of the Web Locks API: shared holders block an ifAvailable exclusive request.
function fakeLocks() {
  const locks = {held: 0, request(name, opts, cb) {
    if (opts.ifAvailable) return Promise.resolve(cb(locks.held ? null : {name}));
    locks.held++;
    return Promise.resolve(cb({name})).finally(() => { locks.held--; });
  }};
  return locks;
}

function ride(M, km) { M.rideDistance = km; M.checkpointRide(); }

test('a ride cut off by a reload is saved once on the next open', async () => {
  const disk = {};
  const first = page(disk, fakeLocks());
  first.M.startRideTracking();
  ride(first.M, 16.09344); // 10 miles, then the page dies

  const next = page(disk, fakeLocks());
  const saved = await next.M.recoverRide();
  assert.equal(saved.distance, 10);
  assert.equal(next.Storage.getRides().length, 1);
  assert.equal(await next.M.recoverRide(), null);
  assert.equal(next.Storage.getRides().length, 1);
});

test('another tab does not take a ride that is still running', async () => {
  const disk = {}, locks = fakeLocks();
  const riding = page(disk, locks);
  riding.M.startRideTracking();
  ride(riding.M, 5);

  const other = page(disk, locks);
  assert.equal(await other.M.recoverRide(), null);
  assert.equal(other.Storage.getRides().length, 0);
});

test('ending a ride normally leaves nothing to recover', async () => {
  const disk = {};
  const first = page(disk, fakeLocks());
  first.M.startRideTracking();
  ride(first.M, 5);
  first.M.stopRideTracking();
  assert.equal(first.Storage.getRides().length, 1);
  assert.equal(await page(disk, fakeLocks()).M.recoverRide(), null);
});
