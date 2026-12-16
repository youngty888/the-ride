const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Bid book: past estimate lines become reusable bids, newest first, with their bike.
function load() {
  const ctx = { document: { addEventListener() {} }, console };
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['sh-calc.js', 'sh-app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'shop', f), 'utf8'), ctx, { filename: f });
  return ctx;
}

test('loadBook lists each job line per estimate with its bike, newest first', async () => {
  const ctx = load(); const { App } = ctx;
  App.jobs = [
    { id: 'j2', customer_id: 'c1', bike_id: 'b2', estimate_number: 1002, job_date: '2026-12-01' },
    { id: 'j1', customer_id: 'c1', bike_id: 'b1', estimate_number: 1001, job_date: '2026-11-01' },
  ];
  App.customers = [{ id: 'c1', name: 'Sam' }];
  App.bikes = [{ id: 'b1', year: 2015, make: 'Harley', model: 'Road Glide' }, { id: 'b2', year: 2012, make: 'Honda', model: 'Goldwing' }];
  App.savedJobs = [{ name: 'Oil change', name_key: 'oil change', hours: '0.75' }, { name: 'Rear tire', name_key: 'rear tire', hours: '1' }];
  ctx.ShApi = { selectAll: async () => [
    { job_id: 'j1', kind: 'part', description: 'Rear tire', quantity: 1, unit_price: 200, unit_cost: 150 },
    { job_id: 'j1', kind: 'labor', description: 'Rear tire', quantity: 1, unit_price: 150 },
    { job_id: 'j2', kind: 'labor', description: 'Rear tire: Goldwing', quantity: 2, unit_price: 150 },
  ] };
  const book = await App.loadBook();
  assert.deepEqual(Array.from(book, e => [e.name, e.bike || '', e.hours]), [
    ['Rear tire: Goldwing', '2012 Honda Goldwing', '2'],
    ['Rear tire', '2015 Harley Road Glide', '1'],
    ['Oil change', '', '0.75'],
  ]);
  assert.equal(book[1].parts, '200.00');
  assert.equal(book[1].wo, 'IV#1001');
  assert.ok(App.matchesWords('goldwing rear tire', [book[0].name, book[0].bike]));
});

test('bookChanges reports only what differs from the past bid', () => {
  const { App } = load();
  assert.equal(App.bookChanges({ hours: '1', parts: '200.00' }, { hours: '1.00', parts: '200' }).length, 0);
  assert.deepEqual(Array.from(App.bookChanges({ hours: '1', parts: '200.00' }, { hours: '1.5', parts: '200' })), ['hours 1 to 1.5']);
});
