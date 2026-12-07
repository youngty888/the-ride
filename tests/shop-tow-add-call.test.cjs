// "Add a call" on the Moto Tow board must not add the same tow twice.
// Real browser, real page and tow scripts, with the server calls faked.
// Skipped without Playwright.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped */ }
const ROOT = path.join(__dirname, '..');
// Each add waits until the test answers it.
const FAKE_API = `window.adds = []; window.boardCalls = 0;
window.ShApi = { rpc: (fn) => {
  if (fn === 'shop_tow_me') return Promise.resolve({ user_id: 'u1', crew_member: true, admin: false, on_duty: false, on_duty_names: [] });
  if (fn === 'shop_tow_board') { window.boardCalls++; return Promise.resolve([]); }
  if (fn === 'shop_tow_add_call') return new Promise((ok, fail) => window.adds.push({ ok, fail }));
  return Promise.resolve(null);
} };`;

test('Add a call sends once, and a lost answer says to check the board', { skip: chromium ? false : 'needs playwright' }, async () => {
  const browser = await chromium.launch(process.env.SHOP_E2E_CHROME ? { executablePath: process.env.SHOP_E2E_CHROME } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'shop.test') return route.abort();
      if (url.pathname.endsWith('/sh-api.js')) return route.fulfill({ contentType: 'text/javascript', body: FAKE_API });
      const file = path.join(ROOT, url.pathname);
      if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)];
      return route.fulfill({ contentType: type || 'application/octet-stream', body: fs.readFileSync(file) });
    });
    await page.goto('http://shop.test/shop/tow.html');
    await page.locator('#twAddWrap summary').click();
    const form = page.locator('#twAddForm');
    const fill = async () => {
      await form.locator('[name=customer_name]').fill('TEST Rider');
      await form.locator('[name=phone]').fill('555-0100');
      await form.locator('[name=pickup_address]').fill('TEST pickup');
    };
    await fill();
    const button = form.locator('button[type=submit]');
    // Two taps, plus a second submit from the keyboard.
    await button.dblclick();
    await form.evaluate(f => f.requestSubmit());
    assert.equal(await page.evaluate(() => window.adds.length), 1);
    assert.equal(await button.isDisabled(), true);

    // No answer: keep what was typed and say to check the board.
    await page.evaluate(() => window.adds[0].fail(new TypeError('Failed to fetch')));
    await page.getByText('Could not confirm the tow was added').waitFor();
    assert.equal(await form.locator('[name=customer_name]').inputValue(), 'TEST Rider');
    assert.equal(await button.isEnabled(), true);
    assert.equal(await page.evaluate(() => window.boardCalls), 2);

    // The server's own refusal is still shown as it is.
    await button.click();
    await page.evaluate(() => window.adds[1].fail(Object.assign(new Error('Enter the pickup spot'), { status: 400 })));
    await page.getByText('Enter the pickup spot').waitFor();

    await button.click();
    await page.evaluate(() => window.adds[2].ok({ ref: 'TOW-9' }));
    await page.getByText('TOW-9 added.').waitFor();
    assert.equal(await form.locator('[name=customer_name]').inputValue(), '');
    assert.equal(await button.textContent(), 'Add to board');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
