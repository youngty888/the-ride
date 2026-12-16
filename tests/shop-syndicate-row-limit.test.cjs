// Weekly meeting page: with over 1,000 jobs on the server, the newest ones still
// reach the board and numbers. The fake server honours limit/offset and, like
// Supabase, returns at most 1,000 rows per request.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'shop', 'sy-app.js'), 'utf8');

async function loaded(tables) {
  const seen = [];
  const els = {};
  const node = () => ({ hidden: false, textContent: '', value: '', elements: [], tBodies: [], rows: [],
    classList: { add() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, append() {}, replaceChildren() {},
    querySelectorAll: () => [] });
  const table = () => Object.assign(node(), { tBodies: [node()] });
  const select = async (name, query) => {
    seen.push(`${name}?${query}`);
    const p = new URLSearchParams(query);
    const off = Number(p.get('offset') || 0);
    const lim = Math.min(Number(p.get('limit') || 1000), 1000);
    return (tables[name] || []).slice(off, off + lim);
  };
  const ctx = { Node: class {}, Date, URLSearchParams,
    ShApi: { verify: async () => {}, rpc: async () => true, select },
    location: { search: '' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { readyState: 'complete', getElementById: id => (els[id] ||= /^sy(Board|Parts|Tech)$/.test(id) ? table() : node()),
      querySelectorAll: () => [], createElement: node, createTextNode: t => t } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  await new Promise(r => setTimeout(r, 50));
  return { els, seen };
}

test('jobs past the first 1,000 reach the numbers', async () => {
  const jobs = Array.from({ length: 1005 }, (_, i) => ({ id: `j${i}`, status: i >= 1000 ? 'in_progress' : 'complete',
    payment_status: 'paid', total_amount: 1, job_date: '2026-01-01' }));
  const { els, seen } = await loaded({ shop_jobs: jobs });
  assert.equal(els.stInWork.textContent, 5);
  const asked = seen.filter(q => q.startsWith('shop_jobs'));
  assert.equal(asked.length, 2);
  assert.match(asked[1], /order=job_date\.asc,id\.asc&limit=1000&offset=1000$/);
});

test('the status log is read past 1,000 rows', async () => {
  const log = Array.from({ length: 2001 }, (_, i) => ({ row_id: `j${i}`, detail: { to: 'complete' } }));
  const { seen } = await loaded({ shop_audit_log: log });
  assert.equal(seen.filter(q => q.startsWith('shop_audit_log')).length, 3);
});
