// Shop home strip: with over 1,000 past appointments on the server, this week's
// still show. The fake server below honours the strip's date filters and, like
// Supabase, returns at most 1,000 rows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'shop', 'home-app.js'), 'utf8');

// Minimal PostgREST: or=(col.gte."iso",...), col=lte.iso, order=starts_at.asc, 1,000-row cap.
function fakeSelect(rows, seen) {
  return async (table, query) => {
    seen.push(query);
    const params = new URLSearchParams(query);
    const cmp = (row, col, op, val) => {
      if (row[col] == null) return false;
      const a = new Date(row[col]).getTime(), b = new Date(val).getTime();
      return op === 'gte' ? a >= b : op === 'lte' ? a <= b : assert.fail('op ' + op);
    };
    let out = rows.filter(r => {
      for (const [k, v] of params) {
        if (k === 'or') {
          const parts = v.replace(/^\(|\)$/g, '').split(',').map(p => p.match(/^(\w+)\.(\w+)\."?([^"]+)"?$/));
          if (!parts.some(([, c, op, val]) => cmp(r, c, op, val))) return false;
        } else if (!['select', 'order'].includes(k)) {
          const [op, val] = [v.slice(0, v.indexOf('.')), v.slice(v.indexOf('.') + 1)];
          if (!cmp(r, k, op, val)) return false;
        }
      }
      return true;
    });
    out = out.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return out.slice(0, 1000);
  };
}

async function listed(now, rows, seen = []) {
  const node = () => ({ hidden: false, textContent: '', kids: [],
    append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; } });
  const els = {}; const handlers = {};
  class Clock extends Date {
    constructor(...a) { super(...(a.length ? a : [now.getTime()])); }
    static now() { return now.getTime(); }
  }
  const ctx = { Date: Clock, URLSearchParams, encodeURIComponent,
    ShApi: { rpc: async () => null, select: fakeSelect(rows, seen) },
    document: { getElementById: id => (els[id] ||= node()), createElement: node,
      addEventListener: (type, fn) => { handlers[type] = fn; } } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  handlers['shop:ready']({ detail: {} });
  await new Promise(r => setImmediate(r));
  return els.hmAppts.kids.map(li => li.kids[1]?.textContent).filter(Boolean);
}

const timed = (start, hours, title) => ({ title, all_day: false,
  starts_at: start.toISOString(), ends_at: new Date(start.getTime() + hours * 3600000).toISOString() });

test('this week still shows when there are over 1,000 past appointments', async () => {
  const now = new Date(2026, 11, 11, 9, 0);
  const old = Array.from({ length: 1200 }, (_, i) => timed(new Date(2025, 0, 1, 8 + (i % 8), 0), 1, `old ${i}`));
  old.forEach((a, i) => { a.starts_at = new Date(Date.UTC(2025, 0, 1) + i * 3600000).toISOString(); a.ends_at = a.starts_at; });
  const seen = [];
  const got = await listed(now, [...old, timed(new Date(2026, 11, 12, 10, 0), 1, 'Dyno day')], seen);
  assert.deepEqual(got, ['Dyno day']);
  assert.match(seen[0], /starts_at=lte\./);
});

test('a multi-day job that started last week and is still running is kept', async () => {
  const now = new Date(2026, 11, 11, 9, 0);
  const got = await listed(now, [timed(new Date(2026, 11, 4, 8, 0), 24 * 8, 'Engine rebuild')]);
  assert.deepEqual(got, ['Engine rebuild']);
});

test('nothing past 7 days out, and nothing long finished', async () => {
  const now = new Date(2026, 11, 11, 9, 0);
  const got = await listed(now, [timed(new Date(2026, 11, 20, 10, 0), 1, 'Too far'),
    timed(new Date(2026, 11, 10, 8, 0), 1, 'Yesterday'), timed(new Date(2026, 11, 11, 8, 30), 1, 'This morning')]);
  assert.deepEqual(got, ['This morning']);
});
