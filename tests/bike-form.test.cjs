// Edit Bike: a tracked ride leaves the odometer with a decimal (map.js), and the
// mileage box must accept it or the browser refuses to save the whole form.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Current Mileage accepts a decimal odometer', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const input = html.match(/<input[^>]*id="bikeMileage"[^>]*>/)[0];
  assert.match(input, /step="any"/);
});
