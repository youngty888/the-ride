const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Opening and saving an old estimate must not change its price.
function load() {
  const ctx = { document: { addEventListener() {} }, console };
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['sh-calc.js', 'sh-app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'shop', f), 'utf8'), ctx, { filename: f });
  return ctx;
}
const labor = (description, quantity, unit_price) => ({ kind: 'labor', description, quantity, unit_price });

test('same job name at two rates keeps both prices when edited', () => {
  const { App, ShCalc } = load();
  const saved = [labor('Tune up', 1, 50), labor('tune up', 1, 80), labor('Tune up (2)', 1, 20), labor('Tune up', 2, 50)];
  const split = App.splitMixedRates(saved);
  assert.deepEqual(Array.from(split.renamed), ['tune up']);
  const rows = ShCalc.groupJobs(split.items);
  assert.deepEqual(Array.from(rows, r => [r.name, r.hours, r.rate]), [['Tune up', '3', '50'], ['tune up (3)', '1', '80'], ['Tune up (2)', '1', '20']]);
  assert.equal(ShCalc.calculate(ShCalc.jobsToItems(rows), {}).total, 250);
});

test('same name at one rate still folds into one row', () => {
  const { App, ShCalc } = load();
  const split = App.splitMixedRates([labor('Brakes', 1, 150), labor('Brakes', '2.00', '150.00'), { kind: 'part', description: 'Brakes', quantity: 1, unit_price: 40 }]);
  assert.equal(split.renamed.length, 0);
  assert.equal(ShCalc.groupJobs(split.items).length, 1);
});
