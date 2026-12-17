// Warehouse editor in a real browser with a stand-in WhApi (no server, no database):
// private pricing and the bin location box keep what was typed when the screen redraws
// (e.g. a photo finishing upload or the history reloading). Skipped without Playwright.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped */ }
const root = path.join(__dirname, '..');

const STUB = `(() => {
  const item = { id: 'i1', sku: 'SIC-000001', title: 'Part', status: 'draft', created_by: 'u1', version: 1 };
  window.finSaves = [];
  window.WhApi = {
    readSession: () => ({ access_token: 'x' }), verify: async () => ({}), baseUrl: () => '', publicUrl: () => '',
    select: async (t, q) => {
      if (t === 'wh_items' && (/id=eq/.test(q) || /offset=0/.test(q))) return [{ ...item }];
      if (t === 'wh_item_financials') return [{ item_id: 'i1', cost: 10, consignor: 'Old', min_approved_price: 20 }];
      return [];
    },
    rpc: async (fn, a) => {
      if (fn === 'wh_me') return { staff: true, user_id: 'u1', roles: ['intake', 'listing_approver'], display_name: 'Test' };
      if (fn === 'wh_set_financials') { window.finSaves.push(a); return { ok: true }; }
      return [];
    },
  };
})();`;

async function openPage(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'wh.test') return route.abort();
    if (url.pathname.endsWith('/wh-api.js')) return route.fulfill({ contentType: 'text/javascript', body: STUB });
    const file = path.join(root, url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[path.extname(file)];
    return route.fulfill({ contentType: type || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  return page;
}

test('typed private pricing and bin location survive a redraw', { skip: chromium ? false : 'needs playwright' }, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await openPage(browser);
  await page.goto('http://wh.test/warehouse/');
  await page.locator('table.grid tbody tr').first().click();
  const cost = page.getByLabel('Cost ($)');
  await page.waitForFunction(() => document.querySelector('.editor') && [...document.querySelectorAll('label')].some(l => /Cost/.test(l.textContent) && l.querySelector('input').value === '10'));
  await cost.fill('55');
  await page.getByLabel('Consignor').fill('New guy');
  await page.getByPlaceholder(/Scan bin label/).fill('WH1-R03-S02-B07');
  await page.getByPlaceholder('Reason (optional)').fill('moved shelf');

  // Something else redraws the editor (here: adding a fitment line).
  await page.getByRole('button', { name: /Add fitment/ }).click();
  assert.equal(await page.getByLabel('Cost ($)').inputValue(), '55');
  assert.equal(await page.getByLabel('Consignor').inputValue(), 'New guy');
  assert.equal(await page.getByLabel('Minimum approved price ($)').inputValue(), '20');
  assert.equal(await page.getByPlaceholder(/Scan bin label/).inputValue(), 'WH1-R03-S02-B07');
  assert.equal(await page.getByPlaceholder('Reason (optional)').inputValue(), 'moved shelf');

  // Saving sends the typed values; afterwards the box shows what the server has again.
  await page.getByRole('button', { name: 'Save private pricing' }).click();
  await page.waitForFunction(() => window.finSaves.length === 1);
  const sent = await page.evaluate(() => window.finSaves[0]);
  assert.equal(sent.p_cost, 55);
  assert.equal(sent.p_consignor, 'New guy');
  assert.equal(sent.p_min_price, 20);
  await page.waitForFunction(() => [...document.querySelectorAll('label')].some(l => /Cost/.test(l.textContent) && l.querySelector('input').value === '10'));
});

test('Back warns about a typed price that was not saved', { skip: chromium ? false : 'needs playwright' }, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await openPage(browser);
  await page.goto('http://wh.test/warehouse/');
  await page.locator('table.grid tbody tr').first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('label')].some(l => /Cost/.test(l.textContent) && l.querySelector('input').value === '10'));
  await page.getByLabel('Cost ($)').fill('55');
  await page.getByRole('button', { name: /Back/ }).click();
  await page.getByText('Leave without saving?').waitFor();
  assert.equal(await page.locator('.editor').count(), 1);
});
