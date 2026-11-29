// A ride logged in the evening in Arizona must be dated that day, not the UTC
// day (which is already tomorrow from 5 pm).
process.env.TZ = 'America/Phoenix';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

function loadStorage() {
  const ctx = { window: {}, console, Date };
  vm.createContext(ctx);
  vm.runInContext(read('storage.js') + ';this.S = Storage;', ctx);
  return ctx.S;
}

test('today() is the date on the device, not the UTC date', () => {
  const S = loadStorage();
  assert.equal(S.today(new Date('2026-11-29T01:30:00Z')), '2026-11-28'); // 6:30 pm Arizona
  assert.equal(S.today(new Date('2026-11-28T08:00:00Z')), '2026-11-28'); // 1 am Arizona
});

test('rides, service records, posts and reviews are not stamped with the UTC date', () => {
  for (const f of ['app.js', 'map.js', 'route.js']) {
    assert.doesNotMatch(read(f), /toISOString\(\)\.split\('T'\)/, f);
  }
});
