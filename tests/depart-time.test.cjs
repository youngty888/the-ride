const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'route.js'), 'utf8');

function load() {
  const input = {value: ''};
  const ctx = vm.createContext({console, Math, Date, Set, JSON,
    document: {getElementById: id => id === 'planDepart' ? input : null}});
  vm.runInContext(source + '\nthis.R = RouteModule;', ctx);
  return {R: ctx.R, input, at: (h, m = 0) => vm.runInContext(`new Date(2026, 11, 1, ${h}, ${m})`, ctx)};
}

test('a time the rider never picked moves up to now', () => {
  const {R, input, at} = load();
  input.value = R.toLocalInput(at(7));
  assert.equal(R.freshDepart(at(13)).getHours(), 13);
  assert.equal(input.value, '2026-12-01T13:00');
});
test('a picked later time is kept', () => {
  const {R, input, at} = load();
  R.departPicked = true;
  input.value = '2026-12-01T17:30';
  assert.equal(R.freshDepart(at(13)).getHours(), 17);
  assert.equal(input.value, '2026-12-01T17:30');
});
test('a picked time just passed is kept; one over an hour old is not', () => {
  const {R, input, at} = load();
  R.departPicked = true;
  input.value = '2026-12-01T12:30';
  assert.equal(R.freshDepart(at(13)).getMinutes(), 30);
  assert.equal(R.freshDepart(at(14)).getHours(), 14);
  assert.equal(R.departPicked, false);
});
test('an emptied box means now', () => {
  const {R, input, at} = load();
  R.departPicked = true;
  assert.equal(R.freshDepart(at(9)).getHours(), 9);
  assert.equal(input.value, '2026-12-01T09:00');
});
