// Typing a name in "Rate a Rider" used to crash; "expert" in lower case saved as Novice.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function open(members, answers) {
  const els = {}, alerts = [], rated = [], pack = {id: 'p1', name: 'P', gasInterval: 100, members};
  const el = id => els[id] || (els[id] = {addEventListener(_, fn) { this.click = fn; }, classList: {add() {}, remove() {}}});
  const ctx = vm.createContext({console, Date, Math,
    document: {addEventListener() {}, getElementById: el},
    prompt: () => answers.shift(), alert: m => alerts.push(m),
    Storage: {getPack: () => pack, getProfile: () => ({}), savePack: () => true, genId: () => 'm1', today: () => '2026-12-21'}});
  vm.runInContext(src + '\nthis.A = App;', ctx);
  ctx.A.renderPacks = () => {};
  ctx.A.hideOverlay = () => {};
  ctx.A.escapeHtml = s => s;
  ctx.A.showPackRating = name => rated.push(name);
  ctx.A.showPackDetail('p1');
  return {els, alerts, rated, pack};
}
const sam = {id: 'm1', name: 'Sam', level: 'Novice', miles: 0};

test('Rate a Rider: the number picks that rider', () => {
  const t = open([sam], [' 1 ']);
  t.els.btnRateRider.click();
  assert.deepEqual(t.rated, ['Sam']);
});

test('Rate a Rider: a name or wrong number says what to type', () => {
  for (const choice of ['Sam', '2', '0', '1.5']) {
    const t = open([sam], [choice]);
    t.els.btnRateRider.click();
    assert.deepEqual(t.rated, [], choice);
    assert.match(t.alerts[0], /Type the number/);
  }
});

test('riding level is read in any letter case', () => {
  for (const [typed, level] of [['expert', 'Expert'], [' DEMON ', 'Demon'], ['', 'Novice'], [null, 'Novice'], ['pro', 'Novice']]) {
    const t = open([], ['Sam', typed, '0']);
    t.els.btnInviteRider.click();
    assert.equal(t.pack.members[0].level, level, String(typed));
  }
});
