// "Email quote" only opens a mail draft, so the rider's quote list must not be thrown away.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('emailing a quote opens the draft, keeps the list and says it is not sent', () => {
  let cart = ['service'];
  const opened = [], toasts = [];
  const ctx = vm.createContext({console, encodeURIComponent,
    window: {addEventListener() {}, open: url => opened.push(url)},
    document: {addEventListener() {}},
    Storage: {getCart: () => cart, saveCart: c => { cart = c; }, getProfile: () => ({name: 'Sam'}),
      getBikes: () => [], genId: () => 'x', saveInstallRequest: () => true}});
  vm.runInContext(src + '\nthis.A = App;', ctx);
  ctx.A.hideOverlay = () => {};
  ctx.A.updateCartCount = () => {};
  ctx.A.toast = m => toasts.push(m);
  ctx.A.openInstallRequest();
  assert.match(opened[0], /^mailto:info@siccycles\.com\?subject=/);
  assert.deepEqual([...cart], ['service']);
  assert.match(toasts[0], /Not sent yet/);
});
