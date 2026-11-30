// An old GPS fix must never be sent as the rider's "current" location.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function app(at) {
  const els = {}, sent = [];
  const ctx = vm.createContext({console, alert() {},
    navigator: {share: d => { sent.push(d.text); return Promise.resolve(); }},
    window: {addEventListener() {}},
    document: {addEventListener() {}, getElementById: id => els[id] || (els[id] = {style: {}, textContent: ''})},
    Storage: {getProfile: () => ({})},
    MapModule: {currentLocation: {lat: 32.1, lon: -110.9, at}}});
  vm.runInContext(read('app.js') + '\nthis.A = App;', ctx);
  const A = ctx.A;
  A.shareLocation();
  A.notifyPack();
  const sms = decodeURIComponent(A.locationTextHref('5205550101').split('body=')[1]);
  return {share: sent[0], pack: sent[1], sms, coords: els.locationCoords.textContent};
}

test('a fresh fix is sent as the current location', () => {
  const r = app(Date.now() - 30000);
  assert.match(r.share, /my current location/);
  assert.match(r.sms, /my current location/);
  assert.match(r.pack, /\nLocation: /);
  assert.doesNotMatch(r.coords, /old/);
});

test('an old fix says it is the last known location and how old', () => {
  const r = app(Date.now() - 12.5 * 60000);
  for (const text of [r.share, r.sms]) {
    assert.match(text, /my last known location \(12 min old\)/);
    assert.doesNotMatch(text, /current/);
  }
  assert.match(r.pack, /Last known location \(12 min old\): /);
  assert.match(r.coords, /\(last known, 12 min old\)/);
  assert.match(app(Date.now() - 3 * 3600000).share, /\(3 hr old\)/);
});

test('every fix records when it was taken', () => {
  const ctx = vm.createContext({console, App: {}, Date});
  vm.runInContext(read('map.js') + '\nthis.M = MapModule;', ctx);
  ctx.M.onPositionUpdate({timestamp: 1234567, coords: {latitude: 32.1, longitude: -110.9, accuracy: 10}});
  assert.equal(ctx.M.currentLocation.at, 1234567);
});
