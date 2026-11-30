// The Moto Tow board's 1-minute refresh must not wipe a box open on a card.
// Real browser, real page and tow scripts, with the server calls faked.
// Skipped without Playwright.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped */ }
const ROOT = path.join(__dirname, '..');
const FAKE_API = `window.boardCalls = 0;
window.ShApi = { rpc: async fn => {
  if (fn === 'shop_tow_me') return { user_id: 'u1', crew_member: true, admin: false, on_duty: false, on_duty_names: [] };
  if (fn === 'shop_tow_board') { window.boardCalls++; return [{ id: 't1', ref: 'TOW-1', status: 'quoted', price: 125, zone: 'tucson',
    vehicle_type: 'motorcycle', customer_name: 'TEST Rider', phone: '555-0100', waiver_signed: true, created_at: '2026-11-29T12:00:00Z' }]; }
  return null;
} };`;

test('timed refresh waits while a card box is open, then resumes', { skip: chromium ? false : 'needs playwright' }, async () => {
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
    await page.clock.install();
    await page.goto('http://shop.test/shop/tow.html');
    const card = page.locator('#twOpenList .tw-card');
    await card.waitFor();
    await card.getByRole('button', { name: 'Mark paid' }).click();
    await card.locator('input[name=ref]').fill('RCPT-42');
    await page.clock.runFor(180000);
    assert.equal(await card.locator('input[name=ref]').inputValue(), 'RCPT-42');
    assert.equal(await page.evaluate(() => window.boardCalls), 1);
    await card.getByRole('button', { name: 'Close' }).click();
    await page.waitForFunction(() => window.boardCalls === 2);
    assert.equal(await card.locator('input[name=ref]').count(), 0);
    await page.clock.runFor(60000);
    await page.waitForFunction(() => window.boardCalls >= 3);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
