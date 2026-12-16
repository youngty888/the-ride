// ShApi.selectAll: reads past the server's 1,000-row-per-request limit.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'shop', 'sh-api.js'), 'utf8');

function api(total, urls) {
  const tok = 'x.' + Buffer.from(JSON.stringify({ exp: 9999999999 })).toString('base64') + '.x';
  const data = { 'sicc-ride-auth-session': JSON.stringify({ access_token: tok, user: { id: 'u' } }) };
  const fetch = async url => {
    urls.push(url);
    const p = new URL(url).searchParams;
    const off = Number(p.get('offset')), lim = Math.min(Number(p.get('limit')), 1000);
    const rows = Array.from({ length: Math.max(0, Math.min(total - off, lim)) }, (_, i) => ({ id: off + i }));
    return { ok: true, status: 200, text: async () => JSON.stringify(rows) };
  };
  const ctx = { AbortSignal, atob, fetch, URL, SICC_RIDE_SUPABASE: { url: 'https://example.test', anonKey: 'anon' },
    RideSessionStore: { getItem: k => data[k] ?? null, setItem() {}, removeItem() {} } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.ShApi;
}

test('2,500 rows come back in 3 requests', async () => {
  const urls = [];
  const rows = await api(2500, urls).selectAll('shop_jobs', 'select=*&order=id.asc');
  assert.equal(rows.length, 2500);
  assert.equal(urls.length, 3);
  assert.match(urls[2], /offset=2000/);
});

test('a small table is one request; exactly 1,000 asks once more', async () => {
  let urls = [];
  assert.equal((await api(5, urls).selectAll('t', 'select=*')).length, 5);
  assert.equal(urls.length, 1);
  urls = [];
  assert.equal((await api(1000, urls).selectAll('t', 'select=*')).length, 1000);
  assert.equal(urls.length, 2);
});

test('shop page loads its jobs, customers and bikes with selectAll', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'shop', 'sh-app.js'), 'utf8');
  for (const t of ['shop_jobs', 'shop_customers', 'shop_bikes', 'shop_job_balances'])
    assert.match(app, new RegExp(`ShApi\\.selectAll\\('${t}'`));
});
