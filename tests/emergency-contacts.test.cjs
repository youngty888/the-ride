// Emergency screen contacts (app.js): call and text links carry only a phone
// number, and the text carries the rider's location only when there is one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const code = src.slice(src.indexOf('  // Only digits and a leading +'), src.indexOf('  renderEmergencyContacts() {'));
const ctx = { MapModule: { currentLocation: null }, encodeURIComponent };
vm.createContext(ctx);
const App = vm.runInContext(`({${code}})`, ctx);

test('only digits and a leading + reach the link', () => {
  assert.equal(App.dialNumber('(520) 555-0101'), '5205550101');
  assert.equal(App.dialNumber(' +1 520.555.0101'), '+15205550101');
  assert.equal(App.dialNumber('520" onclick="x'), '520');
  assert.equal(App.dialNumber('call mom'), '');
});

test('the text has the location, or says there is none', () => {
  const body = () => decodeURIComponent(App.locationTextHref('5205550101').split('body=')[1]);
  assert.match(body(), /could not get my location/);
  assert.doesNotMatch(body(), /maps/);
  ctx.MapModule.currentLocation = { lat: 32.1, lon: -110.9 };
  assert.match(body(), /maps\?q=32\.1,-110\.9$/);
  assert.ok(App.locationTextHref('5205550101').startsWith('sms:5205550101?&body='));
});

test('a contact can be removed, and a non-number is not saved', () => {
  const part = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
  const methods = part('  // Only digits and a leading +', '  // A text message the rider') +
    part('  removeEmergencyContact(index) {', '  // --- Garage ---');
  let profile = { emergencyContacts: [{ name: 'A', phone: '5205550101' }, { name: 'B', phone: '5205550102' }] };
  const sandbox = {
    Storage: { getProfile: () => JSON.parse(JSON.stringify(profile)), saveProfile: p => { profile = p; return true; } },
    confirm: () => false, alert: () => {}, prompt: () => null,
  };
  vm.createContext(sandbox);
  const app = vm.runInContext(`({${methods}})`, sandbox);
  app.renderEmergencyContacts = app.renderProfile = () => {};
  const names = () => profile.emergencyContacts.map(c => c.name).join();

  app.removeEmergencyContact(0);
  assert.equal(names(), 'A,B', 'Cancel keeps the contact');
  sandbox.confirm = () => true;
  app.removeEmergencyContact(9);
  assert.equal(names(), 'A,B');
  app.removeEmergencyContact(0);
  assert.equal(names(), 'B');

  const answers = ['C', 'call mom'];
  sandbox.prompt = () => answers.shift();
  app.addEmergencyContact();
  assert.equal(names(), 'B');
  answers.push('C', '(520) 555-0103');
  app.addEmergencyContact();
  assert.equal(names(), 'B,C');
});
