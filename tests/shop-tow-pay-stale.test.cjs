// Tow board Pay tab: an older or failed load must never leave another period's
// totals on screen under the new dates.
// Real browser, real page and tow scripts, with the server calls faked.
// Skipped without Playwright.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped */ }
const ROOT = path.join(__dirname, '..');
// Each pay load waits until the test answers it.
const FAKE_API = `window.pays = [];
window.ShApi = { rpc: (fn) => {
  if (fn === 'shop_tow_me') return Promise.resolve({ user_id: 'u1', crew_member: true, admin: true, on_duty: false, on_duty_names: [] });
  if (fn === 'shop_tow_board') return Promise.resolve([]);
  if (fn === 'shop_tow_pay') return new Promise((ok, fail) => window.pays.push({ ok, fail }));
  return Promise.resolve(null);
} };`;
const period = n => ({ admin: true, tows: n, revenue: n * 100, crew_pay: n * 50, people: [] });

test('Pay tab shows only the newest period, and clears on a failed load', { skip: chromium ? false : 'needs playwright' }, async () => {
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
    await page.locator('#twTabs button[data-t=pay]').click();
    const out = page.locator('#twPayOut');

    await page.evaluate(() => window.pays[0].ok({ admin: true, tows: 3, revenue: 300, crew_pay: 150, people: [] }));
    await out.getByText('3 tows delivered').waitFor();

    // Tap Last week, then This month; the Last week answer arrives last.
    await page.locator('#twPayChips button[data-p=last]').click();
    await page.locator('#twPayChips button[data-p=month]').click();
    assert.equal(await page.evaluate(() => window.pays.length), 3);
    await page.evaluate(p => window.pays[2].ok(p), period(9));
    await out.getByText('9 tows delivered').waitFor();
    await page.evaluate(p => window.pays[1].ok(p), period(1));
    await page.waitForTimeout(50);
    assert.match(await out.textContent(), /9 tows delivered/);

    // A failed load clears the old totals.
    await page.locator('#twPayChips button[data-p=week]').click();
    await page.evaluate(() => window.pays[3].fail(new TypeError('Failed to fetch')));
    await out.getByText('Could not load pay for these dates').waitFor();
    assert.doesNotMatch(await out.textContent(), /tows delivered/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
