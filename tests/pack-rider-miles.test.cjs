// "12,500" typed as a pack rider's total miles used to save as 12.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function addRider(entered) {
  const els = {}, alerts = [], pack = {id: 'p1', name: 'P', gasInterval: 100, members: []};
  const answers = ['Sam', 'Expert', entered];
  const el = id => els[id] || (els[id] = {addEventListener(_, fn) { this.click = fn; }, classList: {add() {}}});
  const ctx = vm.createContext({console, Date, Math,
    document: {addEventListener() {}, getElementById: el},
    prompt: () => answers.shift(), alert: m => alerts.push(m),
    Storage: {getPack: () => pack, getProfile: () => ({}), savePack: () => true, genId: () => 'm1'}});
  vm.runInContext(src + '\nthis.A = App;', ctx);
  ctx.A.renderPacks = () => {};
  ctx.A.escapeHtml = s => s;
  ctx.A.showPackDetail('p1');
  els.btnInviteRider.click();
  return {members: pack.members, alerts};
}

test('commas are read as the full mileage; blank or Cancel means 0', () => {
  for (const [text, miles] of [['12,500', 12500], ['800', 800], ['', 0], [null, 0]]) {
    assert.equal(addRider(text).members[0].miles, miles, String(text));
  }
});

test('unclear miles add nobody and say so', () => {
  const {members, alerts} = addRider('12k');
  assert.equal(members.length, 0);
  assert.match(alerts[0], /not added/);
});
