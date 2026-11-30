// When the phone's storage is full, nothing may claim it was saved or throw away what was typed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function load(extra = {}) {
  const said = [], closed = [];
  const el = {value: '5', classList: {remove() {}}, style: {}};
  const ctx = vm.createContext({console, Date, Math, parseInt, parseFloat,
    alert: m => said.push(m),
    document: {addEventListener() {}, getElementById: () => el},
    Storage: {genId: () => 'x', getProfile: () => ({}), getBike: () => null,
      saveBike: () => false, savePack: () => false, saveProfile: () => false},
    ...extra});
  vm.runInContext(src + '\nthis.A = App;', ctx);
  const A = ctx.A;
  A.toast = m => said.push(m); A.hideOverlay = id => closed.push(id);
  for (const f of ['renderGarage', 'renderPacks', 'renderProfile', 'updateTotalMiles']) A[f] = () => {};
  return {A, said, closed};
}

for (const name of ['saveBike', 'savePack', 'saveProfile']) {
  test(`${name}: full storage keeps the form open and says so`, () => {
    const {A, said, closed} = load();
    A[name]();
    assert.equal(closed.length, 0);
    assert.match(said[0], /not saved: this device is out of storage/);
  });
}

for (const reason of ['manual', 'connection-lost']) {
  test(`ending a ride (${reason}) with full storage does not say "Ride saved"`, () => {
    const {A, said} = load({
      MapModule: {isTracking: true, setNavigating() {},
        stopRideTracking: () => ({saved: false, miles: 12.5, duration: 30})},
      AlertsModule: {endRideMode() {}},
    });
    A.stopRide(reason);
    assert.equal(said.length, 1);
    assert.match(said[0], /Ride NOT saved.*12\.5 miles, 30 min/);
  });
}
