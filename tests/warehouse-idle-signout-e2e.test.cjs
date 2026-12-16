// Warehouse in a real browser with a stand-in WhApi (no server, no database): the 30-minute
// idle sign-out keeps changes that could not be saved and gives them back only to the same
// person. Skipped without Playwright.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped */ }
const root = path.join(__dirname, '..');

const STUB = `(() => {
  const item = { id: 'i1', sku: 'SIC-000001', title: 'Part', status: 'draft', created_by: 'u1', version: 1 };
  let signedIn = true;
  window.whoAmI = 'u1'; window.offline = true; window.saves = [];
  window.WhApi = {
    readSession: () => signedIn ? { access_token: 'x' } : null, verify: async () => ({}), baseUrl: () => '', publicUrl: () => '',
    signIn: async () => { signedIn = true; }, signOut: async () => { signedIn = false; },
    select: async (t, q) => (t === 'wh_items' && (/id=eq/.test(q) || /offset=0/.test(q))) ? [{ ...item }] : [],
    rpc: async (fn, a) => {
      if (fn === 'wh_me') return { staff: true, user_id: window.whoAmI, roles: ['intake'], display_name: 'Test' };
      if (fn === 'wh_update_item') {
        if (window.offline) throw new Error('Failed to fetch');
        window.saves.push(a.p_changes);
        return { ok: true, item: { ...item, ...a.p_changes, version: 2 } };
      }
      return [];
    },
  };
})();`;

async function editThenIdle(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await page.clock.install();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'wh.test') return route.abort();
    if (url.pathname.endsWith('/wh-api.js')) return route.fulfill({ contentType: 'text/javascript', body: STUB });
    const file = path.join(root, url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[path.extname(file)];
    return route.fulfill({ contentType: type || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto('http://wh.test/warehouse/');
  await page.locator('table.grid tbody tr').first().click();
  await page.locator('.editor input[type=text]').first().fill('Typed while offline');
  await page.clock.runFor(32 * 60 * 1000);
  await page.getByText('Staff sign-in').waitFor();
  return page;
}

async function signIn(page) {
  await page.getByLabel('Email').fill('a@b.test');
  await page.getByLabel('Password').fill('long-enough-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('unsaved changes come back to the same person after the idle sign-out', { skip: chromium ? false : 'needs playwright' }, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await editThenIdle(browser);
  assert.equal(await page.locator('.editor').count(), 0);
  await page.evaluate(() => { window.offline = false; });
  await signIn(page);
  await page.locator('.editor').waitFor();
  assert.equal(await page.locator('.editor input[type=text]').first().inputValue(), 'Typed while offline');
  await page.clock.runFor(2000);
  await page.waitForFunction(() => window.saves.length === 1);
});

test('another person signing in does not get them', { skip: chromium ? false : 'needs playwright' }, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await editThenIdle(browser);
  await page.evaluate(() => { window.offline = false; window.whoAmI = 'u2'; });
  await signIn(page);
  await page.getByRole('button', { name: 'Sign out' }).waitFor();
  assert.equal(await page.locator('.editor').count(), 0);
  await page.clock.runFor(20000);
  assert.equal(await page.evaluate(() => window.saves.length), 0);
});
