const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The customer copy's hours subtotal must be exact (1.1 + 2.2 once printed 3.3000000000000003 hr).
function load() {
  const ctx = { document: { addEventListener() {} }, console };
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['sh-calc.js', 'sh-app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'shop', f), 'utf8'), ctx, { filename: f });
  return ctx.App;
}
test('hours subtotal adds exactly', () => {
  const { sumHours } = load();
  assert.equal(sumHours(['1.1', '2.2']), '3.3');
  assert.equal(sumHours(['0.1', '0.2']), '0.3');
  assert.equal(sumHours(['1.5', '', '2']), '3.5');
  assert.equal(sumHours(['2']), '2');
});

// The editor's Labor total uses the same exact adder (it used to add with plain numbers).
test('editor labor label uses the exact hours adder', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'shop', 'sh-app.js'), 'utf8');
  assert.match(src, /const hoursTotal = sumHours\(/);
  assert.doesNotMatch(src, /n \+ \(Number\(u\.job\.hours\)/);
});
