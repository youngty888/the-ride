// One account for siccycles.com and RIDE: the webhook's customers/create and
// customers/update handling and store-spend points
// (supabase/functions/shopify-orders-paid/lib.mjs), and the database side
// (sql/shop/2026-12-04-shop-019-store-accounts.sql). Uses sample data only.
// Database part needs PGlite: `npm i --no-save @electric-sql/pglite`. Skipped without it.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

let hasPg = false;
try { require.resolve('@electric-sql/pglite'); hasPg = true; } catch { /* skipped below */ }
const skip = hasPg ? false : 'PGlite not installed (npm i --no-save @electric-sql/pglite)';
const root = path.join(__dirname, '..');
const sql = f => fs.readFileSync(path.join(root, 'sql', 'shop', f), 'utf8');
const lib = () => import(path.join(root, 'supabase', 'functions', 'shopify-orders-paid', 'lib.mjs'));

const SECRET = 'test-signing-secret';
const PLAN = '111222333';
const GIFT = '67925558296676';
const sign = body => crypto.createHmac('sha256', SECRET).update(body).digest('base64');
function req(body, topic) {
  const raw = JSON.stringify(body);
  return new Request('https://fn.test/shopify-orders-paid', { method: 'POST', body: raw,
    headers: { 'x-shopify-hmac-sha256': sign(raw), 'x-shopify-topic': topic, 'x-shopify-shop-domain': 'shop.test' } });
}
const customer = over => ({ id: 8801, email: 'New.Rider@Test.Local', first_name: 'Sam', last_name: 'Rider',
  state: 'enabled', verified_email: true, tags: 'Login with Shop, Shop', ...over });
const order = over => ({ id: 6670001, name: '#2101', currency: 'USD', email: 'new.rider@test.local', test: false,
  customer: customer(), note_attributes: [],
  line_items: [{ variant_id: 501, product_id: 9, vendor: 'SIC Cycles', price: '40.00', quantity: 2, discount_allocations: [{ amount: '5.00' }] },
    { variant_id: Number(PLAN), price: '500.00', quantity: 1 },
    { variant_id: Number(GIFT), price: '10.00', quantity: 1 }], ...over });

// A fake of the server: link answers by what "exists", create adds it.
function fakeAccounts({ exists = [], welcome = true, failCreate = false } = {}) {
  const have = new Set(exists); const calls = [];
  return { calls, tags: ['rewards'],
    link: async r => { calls.push(['link', r.email]); return have.has(r.email) ? { status: 'linked', claimed_points: 0 } : { status: 'no_account' }; },
    create: async r => { calls.push(['create', r.email, r.name]); if (failCreate) throw new Error('auth down'); have.add(r.email); },
    welcome: welcome ? async r => { calls.push(['welcome', r.email]); } : undefined };
}

test('a store account becomes a RIDE account; a guest checkout does not', async () => {
  const { customerToAccount } = await lib();
  assert.deepEqual(customerToAccount(customer()), { customer_id: '8801', email: 'new.rider@test.local', name: 'Sam Rider' });
  assert.equal(customerToAccount(customer({ state: 'disabled' })), null);
  assert.deepEqual(customerToAccount(customer({ state: 'disabled', tags: ['VIP', 'Rewards'] }), { tags: ['rewards'] })?.customer_id, '8801');
  assert.equal(customerToAccount(customer({ verified_email: false })), null);
  for (const bad of [{ email: '' }, { email: 'no-at-sign' }, { id: 'abc' }, { id: null }]) assert.equal(customerToAccount(customer(bad)), null);
  assert.equal(customerToAccount(null), null);
});

test('customers/create makes the RIDE login once, links it, and sends the welcome link', async () => {
  const { handleShopifyWebhook } = await lib();
  const accounts = fakeAccounts();
  const cfg = { secret: SECRET, variantIds: [], shopDomain: 'shop.test', record: async () => ({}), accounts };
  const res = await handleShopifyWebhook(req(customer(), 'customers/create'), cfg);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { account: { status: 'linked', claimed_points: 0, created: true, welcomed: true } });
  assert.deepEqual(accounts.calls, [['link', 'new.rider@test.local'], ['create', 'new.rider@test.local', 'Sam Rider'],
    ['link', 'new.rider@test.local'], ['welcome', 'new.rider@test.local']]);
  // the same customer again (customers/update): linked, nothing made or sent twice
  accounts.calls.length = 0;
  const again = await handleShopifyWebhook(req(customer(), 'customers/update'), cfg);
  assert.deepEqual(await again.json(), { account: { status: 'linked', claimed_points: 0 } });
  assert.deepEqual(accounts.calls, [['link', 'new.rider@test.local']]);
  // a guest customer record is left alone
  const guest = await handleShopifyWebhook(req(customer({ id: 8802, state: 'disabled' }), 'customers/create'), cfg);
  assert.match((await guest.json()).ignored, /not a store account/);
});

test('link-only mode never makes a login; accounts off ignores customer webhooks', async () => {
  const { handleShopifyWebhook } = await lib();
  const accounts = fakeAccounts(); delete accounts.create; delete accounts.welcome;
  const res = await handleShopifyWebhook(req(customer(), 'customers/create'),
    { secret: SECRET, variantIds: [PLAN], shopDomain: 'shop.test', record: async () => ({}), accounts });
  assert.deepEqual(await res.json(), { account: { status: 'no_account' } });
  const off = await handleShopifyWebhook(req(customer(), 'customers/create'),
    { secret: SECRET, variantIds: [PLAN], shopDomain: 'shop.test', record: async () => ({}) });
  assert.match((await off.json()).ignored, /store accounts are off/);
});

test('a forged customer webhook makes nothing; a failed login answers 500 so Shopify retries', async () => {
  const { handleShopifyWebhook } = await lib();
  const accounts = fakeAccounts();
  const cfg = { secret: SECRET, variantIds: [], shopDomain: 'shop.test', record: async () => ({}), accounts };
  const raw = JSON.stringify(customer());
  const forged = new Request('https://fn.test/x', { method: 'POST', body: raw,
    headers: { 'x-shopify-hmac-sha256': 'forged', 'x-shopify-topic': 'customers/create', 'x-shopify-shop-domain': 'shop.test' } });
  assert.equal((await handleShopifyWebhook(forged, cfg)).status, 401);
  assert.equal(accounts.calls.length, 0);
  const failing = await handleShopifyWebhook(req(customer(), 'customers/create'), { ...cfg, accounts: fakeAccounts({ failCreate: true }) });
  assert.equal(failing.status, 500);
});

test('store points count every store line except bike plan payments, only when on', async () => {
  const { orderToDads } = await lib();
  const cfg = { donationVariantIds: [GIFT], manupVendors: ['manup'], planVariantIds: [PLAN] };
  const off = orderToDads(order(), cfg);
  assert.equal(off.store, '0.00'); assert.equal(off.donation, '10.00'); assert.equal(off.customer_id, '8801');
  const on = orderToDads(order(), { ...cfg, storePoints: true });
  assert.equal(on.store, '75.00'); // 2 x $40 - $5 discount; the $500 plan payment and the gift are not store spend
  assert.equal(on.donation, '10.00');
  assert.equal(orderToDads(order({ line_items: [{ variant_id: 501, price: '40', quantity: 1 }] }), cfg), null);
  assert.equal(orderToDads(order({ line_items: [{ variant_id: 501, price: '40', quantity: 1 }] }), { ...cfg, storePoints: true }).store, '40.00');
});

test('a paid order from a store account makes the RIDE login before the points are recorded', async () => {
  const { handleShopifyWebhook } = await lib();
  const accounts = fakeAccounts({ welcome: false });
  const seen = [];
  const cfg = { secret: SECRET, variantIds: [PLAN], shopDomain: 'shop.test',
    record: async r => { seen.push(['plan', r.amount]); return { status: 'credited' }; },
    dads: { donationVariantIds: [GIFT], manupVendors: ['manup'], storePoints: true,
      record: async r => { seen.push(['points', r.store, accounts.calls.some(c => c[0] === 'create')]); return { status: 'credited', points: 85 }; } },
    accounts };
  const res = await handleShopifyWebhook(req(order(), 'orders/paid'), cfg);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'credited'); assert.equal(body.dads.points, 85); assert.equal(body.account.created, true);
  assert.deepEqual(seen, [['plan', '500.00'], ['points', '75.00', true]]);
  // the login step failing never blocks the points (they wait by email)
  const down = fakeAccounts({ failCreate: true });
  const res2 = await handleShopifyWebhook(req(order({ id: 6670002 }), 'orders/paid'), { ...cfg, accounts: down });
  assert.equal(res2.status, 200);
  assert.equal((await res2.json()).account.status, 'error');
  // a guest checkout: points recorded, no login made
  const guestAccts = fakeAccounts();
  await handleShopifyWebhook(req(order({ id: 6670003, customer: customer({ state: 'disabled' }) }), 'orders/paid'), { ...cfg, accounts: guestAccts });
  assert.equal(guestAccts.calls.length, 0);
});

test('the app and sign-in page tell riders the store account and RIDE are one account', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const auth = fs.readFileSync(path.join(root, 'auth.html'), 'utf8');
  assert.match(app, /store account and RIDE are one account/);
  assert.match(auth, /siccycles\.com store account and RIDE are one account/);
  assert.doesNotMatch(auth, /PRIVATE ADMIN INVITE/);
  const fn = fs.readFileSync(path.join(root, 'supabase', 'functions', 'shopify-orders-paid', 'index.ts'), 'utf8');
  assert.match(fn, /email_confirm: true/);
  assert.match(fn, /accountsMode === 'on' \? createRider : undefined/);
});

// --- database -------------------------------------------------------------------
const U = { tyler: '00000000-0000-4000-9000-000000000001', rider: '00000000-0000-4000-9000-000000000003' };
const NEWBIE = '00000000-0000-4000-9000-000000000009';
let db;
const STUB = `
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key, email text unique, email_confirmed_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$
  select nullif((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant select, insert, update on storage.objects to anon, authenticated;
`;
async function as(role, text, params) {
  await db.exec('reset role');
  const user = role === 'newbie' ? NEWBIE : U[role];
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [user ? JSON.stringify({ sub: user, role: 'authenticated' }) : '']);
  await db.exec(user ? 'set role authenticated' : role === 'server' ? 'set role service_role' : 'set role anon');
  try { return (await db.query(text, params)).rows; } finally { await db.exec('reset role'); }
}
const rpc = async (role, fn, args = {}) => {
  const keys = Object.keys(args);
  return (await as(role, `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => args[k])))[0].r;
};
const record = o => rpc('server', 'ride_record_dads_order', { p_order: o });
const link = c => rpc('server', 'ride_link_store_customer', { p_customer: c });
const paid = over => ({ order_id: '7100001', order_name: '#4001', email: 'newbie@test.local', customer_id: '8801', ride_member: null,
  donation: '10.00', merch: '0.00', store: '75.00', currency: 'USD', test: false, ...over });

before(async () => {
  if (skip) return;
  const { PGlite } = await import('@electric-sql/pglite');
  db = new PGlite();
  await db.exec(STUB);
  for (const [name, id] of Object.entries(U)) await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${name}@test.local`]);
  await db.exec(sql('2026-10-04-shop-001-core.sql'));
  await db.query(`insert into public.shop_staff (user_id, display_name) values ($1, 'Tyler')`, [U.tyler]);
  await db.exec(sql('2026-11-27-shop-016-dads-points.sql'));
  await db.exec(sql('2026-12-04-shop-019-store-accounts.sql'));
  await db.exec(sql('2026-12-04-shop-019-store-accounts.sql')); // safe to re-run
});

test('points from before the RIDE account existed move onto it when the store links it', { skip }, async () => {
  assert.equal((await record(paid())).reason, 'No RIDE account for this order');
  assert.equal((await link({ customer_id: '8801', email: 'Newbie@Test.Local' })).status, 'no_account');
  await db.query('insert into auth.users (id, email) values ($1, $2)', [NEWBIE, 'newbie@test.local']);
  const linked = await link({ customer_id: '8801', email: 'newbie@test.local' });
  assert.equal(linked.status, 'linked'); assert.equal(linked.claimed_points, 85);
  const mine = await rpc('newbie', 'ride_my_dads');
  assert.equal(mine.points, 85); assert.equal(Number(mine.store), 75); assert.equal(Number(mine.donated), 10); assert.equal(mine.store_linked, true);
  // nothing moves twice
  assert.equal((await link({ customer_id: '8801', email: 'newbie@test.local' })).claimed_points, 0);
  assert.equal((await rpc('newbie', 'ride_my_dads')).points, 85);
});

test('a later order lands by store customer id even under another email', { skip }, async () => {
  const r = await record(paid({ order_id: '7100002', email: 'typo@test.local', donation: '0', store: '20.00' }));
  assert.equal(r.status, 'credited'); assert.equal(r.points, 20);
  assert.equal((await record(paid({ order_id: '7100002' }))).duplicate, true);
});

test('a rider made by hand picks up waiting orders when they open their profile', { skip }, async () => {
  assert.equal((await record(paid({ order_id: '7100003', email: 'rider@test.local', customer_id: null }))).status, 'credited');
  await db.query(`update auth.users set email = 'late@test.local', email_confirmed_at = null where id = $1`, [U.rider]);
  assert.equal((await record(paid({ order_id: '7100004', email: 'late@test.local', customer_id: null, store: '5' }))).status, 'held');
  assert.equal((await rpc('rider', 'ride_my_dads')).points, 85); // unconfirmed email: nothing moves yet
  await db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [U.rider]);
  assert.equal((await rpc('rider', 'ride_my_dads')).points, 100);
  // test orders stay held for staff
  assert.equal((await record(paid({ order_id: '7100005', email: 'late@test.local', customer_id: null, test: true }))).status, 'held');
  assert.equal((await rpc('rider', 'ride_my_dads')).points, 100);
});

test('only the server links accounts; riders see only their own link', { skip }, async () => {
  await assert.rejects(rpc('rider', 'ride_link_store_customer', { p_customer: { customer_id: '9', email: 'x@test.local' } }), /permission denied/);
  await assert.rejects(rpc('rider', 'ride_dads_claim', { p_user: U.rider }), /permission denied/);
  await assert.rejects(link({ customer_id: 'abc', email: 'x@test.local' }), /invalid customer id/);
  await assert.rejects(link({ customer_id: '9', email: 'nope' }), /invalid email/);
  assert.equal((await as('rider', 'select * from public.ride_store_customers')).length, 0);
  assert.equal((await as('newbie', 'select * from public.ride_store_customers')).length, 1);
});

test('balances carried over from LoyaltyLion land once, now or when the account appears', { skip }, async () => {
  const editor = async (q, params) => { // the Supabase SQL editor: no app login
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claims', '', false)`);
    return (await db.query(q, params)).rows[0].r;
  };
  const before = (await rpc('rider', 'ride_my_dads')).points;
  const carry = `select public.ride_carry_points($1, $2, $3) as r`;
  assert.equal((await editor(carry, ['Late@Test.Local', 225, 'Carried over from LoyaltyLion'])).status, 'added');
  assert.equal((await rpc('rider', 'ride_my_dads')).points, before + 225);
  assert.equal((await editor(carry, ['late@test.local', 225, 'again'])).status, 'already carried');
  assert.equal((await rpc('rider', 'ride_my_dads')).points, before + 225);
  // staff in the app can carry too; it waits until the account exists
  const waiting = await rpc('tyler', 'ride_carry_points', { p_email: 'member2@test.local', p_points: 100, p_note: 'Carried over from LoyaltyLion' });
  assert.equal(waiting.status, 'waiting for account');
  await db.query('insert into auth.users (id, email) values ($1, $2)', ['00000000-0000-4000-9000-000000000010', 'member2@test.local']);
  assert.equal((await link({ customer_id: '8802', email: 'member2@test.local' })).claimed_points, 100);
  // riders cannot carry or read the list; bad input is refused
  await assert.rejects(rpc('rider', 'ride_carry_points', { p_email: 'late@test.local', p_points: 999, p_note: 'self' }), /not authorized/);
  await assert.rejects(rpc('anon', 'ride_carry_points', { p_email: 'a@test.local', p_points: 1, p_note: 'x' }), /permission denied/);
  await assert.rejects(editor(carry, ['b@test.local', 0, 'x']), /invalid points/);
  await assert.rejects(editor(carry, ['b@test.local', 5, ' ']), /Say where these points came from/);
  assert.equal((await as('rider', 'select * from public.ride_points_carried')).length, 0);
  assert.equal((await as('tyler', 'select * from public.ride_points_carried')).length, 2);
});

test('rollback removes store links and store points, then shop-016 puts its versions back', { skip }, async () => {
  await db.exec(sql('2026-12-04-shop-019-store-accounts-rollback.sql'));
  await db.exec(sql('2026-11-27-shop-016-dads-points.sql'));
  const mine = await rpc('newbie', 'ride_my_dads');
  assert.equal(mine.points, 10); assert.equal(mine.store, undefined);
});
