// Tow page: before a booking is sent, say what is still missing and point at it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'tow', 'tow.js'), 'utf8');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(src.slice(src.indexOf('  function missing(f, signed)'), src.indexOf('  function quote()'))
  + '\nthis.missing = missing;', ctx);

function form(over = {}) {
  const v = { customer_name: 'Sam', phone: '(520) 555-0100', pickup_address: 'Ina and I-10', dropoff_address: '12 Main', waiver_name: 'Sam Doe', ...over };
  const f = { querySelector: () => 'canvas' };
  for (const [k, value] of Object.entries(v)) f[k] = { name: k, value };
  f.to_shop = { checked: !!over.to_shop };
  f.agree = { checked: over.agree !== false };
  return f;
}
const at = (f, signed = true) => { const r = ctx.missing(f, signed); return r && (r[1].name || r[1]); };

test('a complete form has nothing missing', () => {
  assert.equal(ctx.missing(form(), true), null);
  assert.equal(at(form({ phone: '+1 520 555 0100' })), null);
  assert.equal(at(form({ to_shop: true, dropoff_address: '' })), null);
});

test('each missing answer is pointed out', () => {
  assert.equal(at(form({ customer_name: '  ' })), 'customer_name');
  assert.equal(at(form({ phone: '555-0100' })), 'phone');
  assert.equal(at(form({ pickup_address: '' })), 'pickup_address');
  assert.equal(at(form({ dropoff_address: ' ' })), 'dropoff_address');
  assert.equal(at(form({ waiver_name: '' })), 'waiver_name');
  assert.equal(at(form(), false), 'canvas');
});
