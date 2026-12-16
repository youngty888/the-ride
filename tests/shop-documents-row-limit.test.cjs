// Document library: with over 1,000 rows on the server, the ones past 1,000 are still
// loaded. The fake server honours limit/offset and, like Supabase, returns at most
// 1,000 rows per request.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'shop', 'docs-app.js'), 'utf8');

async function loaded(tables, search) {
  const seen = [], els = {};
  const node = () => ({ dataset: {}, style: {}, hidden: false, textContent: '', value: '', checked: false, options: [],
    classList: { add() {}, toggle() {}, remove() {} }, addEventListener() {}, setAttribute() {},
    append() {}, prepend() {}, appendChild() {}, replaceChildren() {}, querySelectorAll: () => [] });
  const select = async (name, query) => {
    seen.push(`${name}?${query}`);
    const p = new URLSearchParams(query);
    const off = Number(p.get('offset') || 0);
    const lim = Math.min(Number(p.get('limit') || 1000), 1000);
    return (tables[name] || []).slice(off, off + lim);
  };
  const ctx = { Node: class {}, Date, URLSearchParams, Option: function (t, v) { return { text: t, value: v }; },
    ShApi: { verify: async () => {}, rpc: async fn => (fn === 'shop_has_staff_access' ? true : null), select },
    location: { search }, addEventListener() {},
    document: { readyState: 'complete', getElementById: id => (els[id] ||= node()),
      querySelectorAll: () => [], createElement: node, createTextNode: t => t, addEventListener() {} } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  await new Promise(r => setTimeout(r, 100));
  return { els, seen };
}

const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('every list on the documents page is read past 1,000 rows', async () => {
  const tables = {
    shop_documents: many(1001, i => ({ id: `d${i}`, doc_type: 'other', title: 't', data: {} })),
    shop_jobs: many(1001, i => ({ id: `j${i}` })),
    shop_customers: many(1001, i => ({ id: `c${i}`, name: 'n' })),
    shop_bikes: many(1001, i => ({ id: `b${i}` })),
    shop_payment_plans: many(1001, i => ({ id: `p${i}` })),
  };
  const { seen } = await loaded(tables, '');
  for (const name of Object.keys(tables)) {
    const asked = seen.filter(q => q.startsWith(`${name}?`));
    assert.equal(asked.length, 2, name);
    assert.match(asked[1], /id\.asc&limit=1000&offset=1000$/, name);
  }
});
