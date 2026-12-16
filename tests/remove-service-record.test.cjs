// A mistyped service record can be removed, after a confirm.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function setup({yes = true, saveOk = true} = {}) {
  let bike = {id: 'b1', serviceRecords: [{type: 'Oil Change', miles: 125000}, {type: 'Tire', miles: 9000}]};
  const alerts = [], renders = [], asked = [];
  const ctx = vm.createContext({console, Date, Math, Number,
    document: {addEventListener() {}},
    confirm: m => { asked.push(m); return yes; }, alert: m => alerts.push(m),
    Storage: {getBike: () => JSON.parse(JSON.stringify(bike)), saveBike: b => { if (!saveOk) return false; bike = b; return true; }}});
  vm.runInContext(src + '\nthis.A = App;', ctx);
  ctx.A.showBikeDetail = id => renders.push(id);
  return {A: ctx.A, types: () => bike.serviceRecords.map(r => r.type).join(), alerts, renders, asked};
}

test('removes only the chosen record and redraws', () => {
  const t = setup();
  t.A.removeServiceRecord('b1', 0);
  assert.equal(t.types(), 'Tire');
  assert.match(t.asked[0], /Oil Change at 125,000 miles/);
  assert.deepEqual(t.renders, ['b1']);
});

test('cancel or a bad index changes nothing', () => {
  const t = setup({yes: false});
  t.A.removeServiceRecord('b1', 0);
  t.A.removeServiceRecord('b1', 7);
  assert.equal(t.types(), 'Oil Change,Tire');
  assert.equal(t.asked.length, 1);
});

test('a failed save says so', () => {
  const t = setup({saveOk: false});
  t.A.removeServiceRecord('b1', 0);
  assert.equal(t.types(), 'Oil Change,Tire');
  assert.match(t.alerts[0], /not removed/);
});
