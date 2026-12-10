// Syndicate meeting: a job's "next step" note must survive typing while the shop
// is out of reach (the job rows are not on the page then).
// Real browser, real page and script, with the server calls faked.
// Skipped without Playwright.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped */ }
const ROOT = path.join(__dirname, '..');
const FAKE_API = `window.ShApi = {
  verify: async () => { if (localStorage.getItem('offline')) throw new TypeError('Failed to fetch'); return {}; },
  rpc: async () => true,
  select: async table => table === 'shop_jobs'
    ? [{ id: 'j1', status: 'in_progress', payment_status: 'unpaid', job_date: '2026-12-01', total_amount: 100, work_description: 'TEST job' }] : [],
};`;

test('job notes survive typing while the shop is out of reach', { skip: chromium ? false : 'needs playwright' }, async () => {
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
    const next = page.locator('input[name=board_j1_next]');
    const topic = page.locator('textarea[name=goals_notes]');
    await page.goto('http://shop.test/shop/syndicate.html');
    await next.fill('Order gaskets');

    await page.evaluate(() => localStorage.setItem('offline', '1'));
    await page.reload();
    await page.getByText('Could not reach the shop, so').waitFor();
    await topic.fill('Typed with no signal');

    await page.evaluate(() => localStorage.removeItem('offline'));
    await page.locator('#syRefresh').click();
    await next.waitFor();
    await page.waitForFunction(() => document.querySelector('input[name=board_j1_next]').value === 'Order gaskets');
    assert.equal(await topic.inputValue(), 'Typed with no signal');

    // A note the person erases stays erased, and Clear notes still clears everything.
    await next.fill('');
    await page.reload(); await next.waitFor();
    await page.waitForFunction(() => document.querySelector('textarea[name=goals_notes]').value === 'Typed with no signal');
    assert.equal(await next.inputValue(), '');
    page.once('dialog', d => d.accept());
    await page.locator('#syClear').click();
    assert.equal(await topic.inputValue(), '');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
