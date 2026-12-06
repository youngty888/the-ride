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

// Saving the form must keep the decimals, or every edit rounds down the miles a ride added.
const vm = require('node:vm');
function saveWithMileage(raw) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  let saved = null;
  const el = { value: '', classList: { remove() {} }, style: {} };
  const ctx = vm.createContext({ console, Date, Math, parseInt, parseFloat,
    document: { addEventListener() {}, getElementById: id => id === 'bikeMileage' ? { ...el, value: raw } : { ...el } },
    Storage: { genId: () => 'x', getBike: () => null, saveBike: b => { saved = b; return true; } } });
  vm.runInContext(src + '\nthis.A = App;', ctx);
  ctx.A.hideOverlay = () => {}; ctx.A.renderGarage = () => {}; ctx.A.toast = () => {};
  ctx.A.saveBike();
  return saved.mileage;
}
test('saving the bike keeps odometer decimals', () => {
  assert.equal(saveWithMileage('12000.45'), 12000.45);
  assert.equal(saveWithMileage('12000'), 12000);
});
test('saving the bike never stores a negative or blank odometer', () => {
  assert.equal(saveWithMileage('-5'), 0);
  assert.equal(saveWithMileage(''), 0);
});
