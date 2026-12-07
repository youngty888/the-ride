// The Money page must never show one period's figures under another's dates.
// Real browser, real page and script, with the server calls faked.
// Skipped without Playwright.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped */ }
const ROOT = path.join(__dirname, '..');
// Each summary waits until the test answers it.
const FAKE_API = `window.asks = [];
window.ShApi = { verify: async () => ({}),
  rpc: () => new Promise((ok, fail) => window.asks.push({ ok, fail })) };`;

test('late answers are ignored and a failed load shows no old figures', { skip: chromium ? false : 'needs playwright' }, async () => {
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
    const answer = (i, amount) => page.evaluate(([i, amount]) => window.asks[i].ok({
      money_in: amount, money_out: 0, net: amount, in_jobs: amount, in_jobs_count: 1, in_plans: 0, in_plans_count: 0,
      plans_installed: true, part_paid_count: 0, out_by_category: [] }), [i, amount]);
    const asked = n => page.waitForFunction(n => window.asks.length === n, n);
    const shown = () => page.locator('#moIn').textContent();

    await page.goto('http://shop.test/shop/money.html');
    await asked(1); await answer(0, 100);
    await page.locator('#moMain').waitFor();
    assert.equal(await shown(), '$100.00');

    // Year is picked, then Week before Year answers. Week answers first.
    await page.getByRole('button', { name: 'This year' }).click();
    assert.equal(await shown(), '–');
    await page.getByRole('button', { name: 'This week' }).click();
    await asked(3); await answer(2, 25); await answer(1, 9000);
    assert.equal(await shown(), '$25.00');

    // No signal: the old figures must not stay on screen.
    await page.getByRole('button', { name: 'This month' }).click();
    await asked(4);
    await page.evaluate(() => window.asks[3].fail(new TypeError('Failed to fetch')));
    await page.getByText('Could not load money').waitFor();
    assert.equal(await shown(), '–');
    assert.equal(await page.locator('#moInRows tr').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
