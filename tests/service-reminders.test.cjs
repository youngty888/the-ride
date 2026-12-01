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
