const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'geo.js'), 'utf8') + '\nthis.G = Geo;', ctx);
const fmt = s => ctx.G.fmtDuration(s);

test('ride time never shows 60 minutes', () => {
  assert.equal(fmt(3599), '1h 00m');
  assert.equal(fmt(7180), '2h 00m');
});

test('ordinary ride times are unchanged', () => {
  assert.equal(fmt(0), '0m');
  assert.equal(fmt(2700), '45m');
  assert.equal(fmt(3900), '1h 05m');
  assert.equal(fmt(null), '—');
});
