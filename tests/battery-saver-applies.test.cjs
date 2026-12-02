const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('map start re-applies Battery Saver look when the setting is on', () => {
  assert.match(read('map.js'), /settings\(\)\.batterySaver[\s\S]{0,200}add\('map-battery-saver'\)/);
});

test('switching Battery Saver restarts the GPS watch right away', () => {
  assert.match(read('alerts.js'), /getElementById\('setBatterySaver'\)\.addEventListener[\s\S]{0,500}MapModule\.restartWatch\(\)/);
});
