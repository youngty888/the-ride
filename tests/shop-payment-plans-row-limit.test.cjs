// Payment plans: with over 1,000 payments on the server, the newest ones still count.
// The fake server honours limit/offset and, like Supabase, returns at most 1,000 rows.
const { test } = require('node:test');
const assert = require('node:assert/strict');

require('../shop/pp-calc.js');
require('../shop/pp-app.js');
const App = globalThis.PpApp;

async function refreshed(tables) {
  const seen = [];
  globalThis.ShApi = { select: async (table, query) => {
    seen.push(`${table}?${query}`);
    const p = new URLSearchParams(query);
    const off = Number(p.get('offset') || 0);
    const lim = Math.min(Number(p.get('limit') || 1000), 1000);
    return (tables[table] || []).slice(off, off + lim);
  } };
  assert.equal(await App.refresh(), true);
  return seen;
}

test('payments past the first 1,000 are loaded', async () => {
  const pays = Array.from({ length: 2500 }, (_, i) => ({ id: `p${i}`, plan_id: 'plan1', amount: 1 }));
  const seen = await refreshed({ shop_plan_payments: pays });
  assert.equal(App.payments.length, 2500);
  assert.equal(App.payments[2499].id, 'p2499');
  const asked = seen.filter(q => q.startsWith('shop_plan_payments'));
  assert.equal(asked.length, 3);
  assert.match(asked[2], /order=received_date\.asc,created_at\.asc,id\.asc&limit=1000&offset=2000$/);
});

test('loan numbers past the first 1,000 plans still attach', async () => {
  const plans = Array.from({ length: 1001 }, (_, i) => ({ id: `n${i}` }));
  await refreshed({ shop_payment_plan_summary: plans, shop_payment_plans: plans.map((p, i) => ({ id: p.id, pay_ref: `L${i}` })) });
  assert.equal(App.plans[1000].pay_ref, 'L1000');
});
