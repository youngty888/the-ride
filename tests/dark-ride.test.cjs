process.env.TZ = 'America/Phoenix';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Real sun math from geo.js with the real advisory code, for Tucson.
const ctx = vm.createContext({Date});
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
vm.runInContext(read('geo.js') + '\n' + read('weather.js') + '\nthis.W = WeatherModule;', ctx);
const dark = (month, day, h, m, period = {temperature: 70}) => ctx.W
  .potentialAdvisories(period, {lat: 32.22, lon: -110.97, heading: null, arrival: new Date(2026, month - 1, day, h, m)})
  .some(a => a.title === 'Riding in the dark');

test('December: dark in the evening and before dawn, not in daylight or just after sunset', () => {
  assert.equal(dark(12, 5, 12, 0), false);
  assert.equal(dark(12, 5, 17, 25), false);   // sunset is about 5:20 pm
  assert.equal(dark(12, 5, 18, 0), true);
  assert.equal(dark(12, 5, 23, 30), true);
  assert.equal(dark(12, 5, 5, 30), true);
  assert.equal(dark(12, 5, 7, 30), false);
});

test('June: 7 pm is still light, 9 pm is dark', () => {
  assert.equal(dark(6, 20, 19, 0), false);
  assert.equal(dark(6, 20, 21, 0), true);
});

test('shown even when there is no forecast for that point', () => {
  assert.equal(dark(12, 5, 19, 0, null), true);
  assert.equal(dark(12, 5, 12, 0, null), false);
});
