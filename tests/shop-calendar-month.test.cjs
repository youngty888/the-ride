// Shop calendar: the picked day follows the month, and no signal is not shown as
// a silent "sign in first".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'shop', 'cal-app.js'), 'utf8');

// Runs the page script against a bare-bones page. `verify` answers the sign-in check.
async function page(verify) {
  const els = {};
  const node = () => ({ hidden: false, textContent: '', classList: { toggle() {} }, handlers: {},
    addEventListener(type, fn) { this.handlers[type] = fn; }, setAttribute() {}, append() {}, replaceChildren() {} });
  const ctx = { Node: class {}, Date, URLSearchParams, ShApi: { verify, rpc: async () => true, select: async () => [] },
    location: { search: '' },
    document: { readyState: 'complete', getElementById: id => (els[id] ||= node()), querySelectorAll: () => [],
      createElement: node, createTextNode: t => t } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  await new Promise(r => setImmediate(r));
  return els;
}

test('changing month moves the picked day into that month', async () => {
  const els = await page(async () => ({ user: { id: 'u' } }));
  const title = () => els.caDayTitle.textContent;
  const today = title();
  els.caNext.handlers.click();
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  assert.equal(title(), first.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }));
  els.caPrev.handlers.click();
  assert.equal(title(), today);
});

test('no signal says so; a rejected sign-in just asks to sign in', async () => {
  const offline = await page(async () => { throw new TypeError('Failed to fetch'); });
  assert.match(offline.caMsg.textContent, /Check your signal/);
  const rejected = await page(async () => { throw Object.assign(new Error('Sign in to continue.'), { status: 401 }); });
  assert.equal(rejected.caMsg?.textContent || '', '');
});
