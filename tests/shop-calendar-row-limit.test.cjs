// Shop calendar: with over 1,000 appointments on the server, the newest ones still
// load. The fake server below honours limit/offset and, like Supabase, returns at
// most 1,000 rows per request.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'shop', 'cal-app.js'), 'utf8');

async function loaded(tables, seen = []) {
  const els = {};
  const node = () => ({ hidden: false, textContent: '', classList: { toggle() {} }, handlers: {},
    addEventListener(type, fn) { this.handlers[type] = fn; }, setAttribute() {}, append() {}, replaceChildren() {} });
  const select = async (table, query) => {
    seen.push(`${table}?${query}`);
    const p = new URLSearchParams(query);
    const off = Number(p.get('offset') || 0);
    const lim = Math.min(Number(p.get('limit') || 1000), 1000);
    return (tables[table] || []).slice(off, off + lim);
  };
  const ctx = { Node: class {}, Date, URLSearchParams,
    ShApi: { verify: async () => ({ user: { id: 'u' } }), rpc: async () => true, select },
    location: { search: '' },
    document: { readyState: 'complete', getElementById: id => (els[id] ||= node()), querySelectorAll: () => [],
      createElement: node, createTextNode: t => t } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  await new Promise(r => setTimeout(r, 20));
  return { els, seen, ctx };
}

const appt = i => ({ id: `a${i}`, title: `Job ${i}`, starts_at: new Date(Date.UTC(2024, 0, 1) + i * 3600000).toISOString(),
  ends_at: new Date(Date.UTC(2024, 0, 1) + i * 3600000 + 1800000).toISOString(), all_day: false });

test('appointments past the first 1,000 are loaded (2,500 -> 3 pages)', async () => {
  const appts = Array.from({ length: 2500 }, (_, i) => appt(i));
  const { seen } = await loaded({ shop_appointments: appts });
  const asked = seen.filter(q => q.startsWith('shop_appointments'));
  assert.equal(asked.length, 3);
  assert.match(asked[2], /offset=2000/);
  assert.match(asked[0], /order=starts_at\.asc,id\.asc/);
});

test('a small shop still loads each table in one request', async () => {
  const { seen } = await loaded({ shop_appointments: [appt(1)], shop_customers: [{ id: 'c', name: 'A' }] });
  assert.equal(seen.length, 4);
  for (const q of seen) assert.match(q, /limit=1000&offset=0$/);
});

test('exactly 1,000 rows asks once more and stops on the empty page', async () => {
  const { seen } = await loaded({ shop_customers: Array.from({ length: 1000 }, (_, i) => ({ id: `c${i}`, name: `C${i}` })) });
  const asked = seen.filter(q => q.startsWith('shop_customers'));
  assert.equal(asked.length, 2);
  assert.match(asked[1], /offset=1000/);
});
