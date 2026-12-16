const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const ctx = { document: { addEventListener() {} }, console };
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['sh-calc.js', 'sh-app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'shop', f), 'utf8'), ctx, { filename: f });
  return ctx.App;
}

test('job search matches words from different fields in any order', () => {
  const { matchesWords } = load();
  const job = ['John Smith', '555-123-4567', null, '2015 Harley Softail', 1004, 'IV#1004', undefined, 'Brakes, Tires'];
  for (const q of ['smith softail', 'softail  john', '2015 brakes', 'iv#1004', 'john smith']) assert.equal(matchesWords(q, job), true, q);
  for (const q of ['smith sportster', 'jones brakes']) assert.equal(matchesWords(q, job), false, q);
});
