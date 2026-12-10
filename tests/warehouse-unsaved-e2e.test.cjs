// Warehouse editor in a real browser with a stand-in WhApi (no server, no database):
// edits that fail to save must not be thrown away silently. Skipped without Playwright.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* skipped */ }
const root = path.join(__dirname, '..');

const STUB = `(() => {
  const item = { id: 'i1', sku: 'SIC-000001', title: 'Old title', status: 'draft', created_by: 'u1', version: 1 };
  window.saveFails = true;
  window.WhApi = {
    readSession: () => ({ access_token: 'x' }), verify: async () => ({}), baseUrl: () => '', publicUrl: () => '',
    select: async (t, q) => (t === 'wh_items' && (/id=eq/.test(q) || /offset=0/.test(q)) ? [{ ...item }] : []),
    rpc: async (fn, a) => {
      if (fn === 'wh_me') return { staff: true, user_id: 'u1', roles: ['intake'], display_name: 'Test' };
      if (fn === 'wh_update_item') {
        if (window.saveFails) throw new Error('Failed to fetch');
        Object.assign(item, a.p_changes, { version: item.version + 1 });
        return { ok: true, item: { ...item } };
      }
      return [];
    },
  };
})();`;

test('a failed save is not thrown away by Back or a status change', { skip: chromium ? false : 'needs playwright' }, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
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
  await page.goto('http://wh.test/warehouse/');
  await page.locator('table.grid tbody tr').first().click();
  const title = page.getByLabel(/^Title/);
  await title.fill('New title');

  await page.getByRole('button', { name: '← Back' }).click();
  const dialog = page.locator('#dialog');
  await dialog.getByText('Leave without saving?').waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await title.inputValue(), 'New title');
  assert.match(await page.locator('#save-state').textContent(), /^Not saved/);

  await page.getByRole('button', { name: 'Submit for fitment review' }).click();
  await page.getByText('the status was not changed').waitFor();
  assert.equal(await dialog.isVisible(), false);

  // Signal is back: Back saves and leaves without asking.
  await page.evaluate(() => { window.saveFails = false; });
  await page.getByRole('button', { name: '← Back' }).click();
  await page.getByRole('cell', { name: 'New title' }).waitFor();

  // A fitment line that was typed but not saved blocks the status change.
  await page.locator('table.grid tbody tr').first().click();
  await page.getByRole('button', { name: /Add fitment/ }).click();
  await page.getByLabel('Platform').fill('FLH Touring');
  await page.getByRole('button', { name: 'Submit for fitment review' }).click();
  await page.getByText('Tap “Save fitment list” first').waitFor();
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await page.getByLabel('Platform').inputValue(), 'FLH Touring');
});
