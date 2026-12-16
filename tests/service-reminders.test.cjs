// An older service added later used to count as the "last" one and raise a false "overdue".
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const ctx = vm.createContext({console, Date, Math, document: {addEventListener() {}}});
vm.runInContext(src + '\nthis.A = App;', ctx);
ctx.A.escapeHtml = s => s;

// Newest entry first, as addServiceRecord stores them.
const html = (records, mileage = 12500) => ctx.A.getServiceRemindersHTML({mileage, serviceRecords: records});

test('back-filled older services do not raise reminders', () => {
  const records = [];
  for (const type of ['Oil Change', 'Tire Replacement', 'Brake Pads']) {
    records.unshift({type, miles: 12000});
    records.unshift({type, miles: 100}); // entered later, done earlier
  }
  assert.equal(html(records, 13000), '');
});

test('an overdue oil change still shows, counted from the highest-mileage record', () => {
  const out = html([{type: 'Oil Change', miles: 2000}, {type: 'Oil Change', miles: 8000}]);
  assert.match(out, /Oil change overdue/);
  assert.match(out, /4,500 miles/);
});

test('no oil record still says so', () => {
  assert.match(html([]), /No oil change recorded/);
});

const rec = (type, miles, date = new Date().toISOString().slice(0, 10)) => ({type, miles, date});
const oil = rec('Oil Change', 12000);

test('a coil or fork oil job does not count as an oil change', () => {
  const out = html([rec('Ignition coil', 12000), rec('Fork oil', 12000), rec('Oil Change', 2000)]);
  assert.match(out, /Oil change overdue/);
  assert.equal(html([rec('Engine oil + filter', 12000)]), '');
});

test('chain reminder shows only for a logged chain, after 500 miles', () => {
  assert.equal(html([oil]), '');
  assert.equal(html([oil, rec('Chain lube', 12100)]), '');
  assert.match(html([oil, rec('Chain lube', 11900)]), /Chain clean and lube due — 600 miles/);
  assert.equal(html([oil, rec('Cam chain tensioner', 100)]), '');
});

test('brake fluid reminds after two years and does not reset the brake check', () => {
  assert.match(html([oil, rec('Brake fluid flush', 12000, '2020-01-15')]), /Brake fluid change due/);
  assert.equal(html([oil, rec('Brake fluid flush', 12000)]), '');
  const out = html([oil, rec('DOT 4 flush', 12000), rec('Brake Pads', 500)], 13000);
  assert.match(out, /Brake check recommended/);
  assert.doesNotMatch(out, /fluid change due/);
  assert.doesNotMatch(html([oil, rec('Brake pads and fluid', 12000)]), /Brake/);
});
