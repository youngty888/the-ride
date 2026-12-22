const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function setup() {
  const waiting = {};
  const timers = [];
  const ctx = vm.createContext({console, Math, Date,
    setTimeout: fn => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    PoiModule: {matchKind: () => null, looksLikePlaceName: () => false}});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'route.js'), 'utf8') + '\nthis.R = RouteModule;', ctx);
  const R = ctx.R;
  R.searchCenter = () => null;
  R.photon = q => new Promise((ok, fail) => { waiting[q] = {ok: () => ok([q]), fail: () => fail(new Error('x'))}; });
  R.geocode = async q => { if (q === 'bad') throw new Error('x'); return []; };
  R.mergeResults = (a, b) => [...a, ...b];
  R.buildSuggestions = (kind, places, results) => ({html: results.join(), picks: results});
  let onInput;
  const input = {id: 'from', value: '', dataset: {}, addEventListener: (type, fn) => { onInput = fn; }};
  const list = {innerHTML: '', querySelectorAll: () => [], querySelector: () => null};
  R.attachAutocomplete(input, list, () => {});
  const type = text => { input.value = text; onInput(); };
  const search = () => timers.shift()();
  return {waiting, list, type, search};
}

test('a slow old search does not replace newer results', async () => {
  const s = setup();
  s.type('old'); const first = s.search();
  s.type('new'); const second = s.search();
  s.waiting.new.ok(); await second;
  s.waiting.old.ok(); await first;
  assert.equal(s.list.innerHTML, 'new');
});

test('a late failure from an old search does not replace newer results', async () => {
  const s = setup();
  s.type('bad'); const first = s.search();
  s.type('new'); const second = s.search();
  s.waiting.new.ok(); await second;
  s.waiting.bad.fail(); await first;
  assert.equal(s.list.innerHTML, 'new');
});

test('an old search does not refill the list after the box is cleared', async () => {
  const s = setup();
  s.type('old'); const first = s.search();
  s.type('');
  s.waiting.old.ok(); await first;
  assert.equal(s.list.innerHTML, '');
});
