// Shopify "Order payment" (orders/paid) webhook -> payment plan credit.
// Plain web-standard JavaScript (Request, Response, WebCrypto) so it runs in the
// Supabase edge runtime (Deno) and in the Node tests the same way.
// No secrets here: the signing secret and keys come from the server's settings.

const enc = new TextEncoder();

function b64(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}

function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Shopify signs the raw request body with HMAC-SHA256 and sends it base64 in
// X-Shopify-Hmac-Sha256. Checked on the exact bytes received, before parsing.
export async function verifyShopifyHmac(rawBody, header, secret) {
  if (!secret || !header) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, rawBody);
  return sameText(b64(sig), String(header).trim());
}

const cents = v => Math.round(Number(v || 0) * 100);
const attr = (list, names) => {
  for (const a of Array.isArray(list) ? list : []) {
    const n = String(a?.name ?? a?.key ?? '').trim().toLowerCase();
    if (names.includes(n)) { const v = String(a?.value ?? '').trim(); if (v) return v; }
  }
  return '';
};
const LOAN_NAMES = ['loan', 'loan number', 'loan #'];

// What one paid order means for payment plans. Only the order's lines for the
// plan-payment product (variantIds) count; returns null when it has none, so
// normal store orders are ignored.
export function orderToRecord(order, variantIds) {
  if (!order || typeof order !== 'object') return null;
  const ids = new Set((variantIds || []).map(String));
  const lines = (Array.isArray(order.line_items) ? order.line_items : []).filter(l => ids.has(String(l?.variant_id ?? '')));
  if (!lines.length) return null;
  let total = 0;
  for (const l of lines) {
    const disc = (Array.isArray(l.discount_allocations) ? l.discount_allocations : []).reduce((s, d) => s + cents(d?.amount), 0);
    total += cents(l.price) * Math.max(0, Number(l.quantity) || 0) - disc;
  }
  const ref = attr(order.note_attributes, LOAN_NAMES) || lines.map(l => attr(l.properties, LOAN_NAMES)).find(Boolean) || '';
  return {
    order_id: String(order.id ?? ''),
    order_name: order.name ? String(order.name) : null,
    pay_ref: ref ? ref.toUpperCase().slice(0, 40) : null,
    amount: (Math.max(0, total) / 100).toFixed(2),
    currency: order.currency || null,
    ordered_at: order.processed_at || order.created_at || null,
    test: order.test === true,
  };
}

// What one paid order means for Dads Don't Quit points: the order's Dollars for
// Dads donation lines and its ManUp merch lines, in dollars. Returns null when it
// has neither. cfg: { donationVariantIds: [..], manupVendors: ['manup', ..],
// manupProductIds: [..] }. A merch line is one whose product is listed in
// manupProductIds, or whose vendor contains one of manupVendors (letters and
// digits only, any case: "ManUp Movement" and "The Man Up Movement" both match
// "manup").
const squash = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const lineCents = l => {
  const disc = (Array.isArray(l.discount_allocations) ? l.discount_allocations : []).reduce((s, d) => s + cents(d?.amount), 0);
  return Math.max(0, cents(l.price) * Math.max(0, Number(l.quantity) || 0) - disc);
};
const MEMBER_NAMES = ['ride member', 'ride_member', 'ride member id'];
// cfg.storePoints (STORE_POINTS=on): every other line of the order counts too, as
// store spend (kind 'store'), except plan-payment lines (cfg.planVariantIds), which
// pay off a bike and earn nothing.
export function orderToDads(order, cfg) {
  if (!order || typeof order !== 'object' || !cfg) return null;
  const donIds = new Set((cfg.donationVariantIds || []).map(String));
  const prodIds = new Set((cfg.manupProductIds || []).map(String));
  const planIds = new Set((cfg.planVariantIds || []).map(String));
  const vendors = (cfg.manupVendors || []).map(squash).filter(Boolean);
  let don = 0; let merch = 0; let store = 0; let member = '';
  for (const l of Array.isArray(order.line_items) ? order.line_items : []) {
    if (!l || typeof l !== 'object') continue;
    if (donIds.has(String(l.variant_id ?? ''))) {
      don += lineCents(l);
      member = member || attr(l.properties, MEMBER_NAMES);
    } else if (prodIds.has(String(l.product_id ?? '')) || (vendors.length && vendors.some(v => squash(l.vendor).includes(v)))) {
      merch += lineCents(l);
    } else if (cfg.storePoints && !planIds.has(String(l.variant_id ?? ''))) {
      store += lineCents(l);
    }
  }
  if (!don && !merch && !store) return null;
  member = attr(order.note_attributes, MEMBER_NAMES) || member;
  const email = String(order.email || order.contact_email || order.customer?.email || '').trim().toLowerCase();
  const cid = String(order.customer?.id ?? '');
  return {
    order_id: String(order.id ?? ''),
    order_name: order.name ? String(order.name) : null,
    email: email || null,
    customer_id: /^[0-9]{1,20}$/.test(cid) ? cid : null,
    ride_member: member ? member.toLowerCase().slice(0, 40) : null,
    donation: (don / 100).toFixed(2),
    merch: (merch / 100).toFixed(2),
    store: (store / 100).toFixed(2),
    currency: order.currency || null,
    test: order.test === true,
  };
}

// One account for siccycles.com and RIDE. A Shopify customer gets a RIDE account
// when they have made a store account (state "enabled"; the store has checked the
// email with a sign-in code), or carry one of cfg.tags. Guest checkouts (state
// "disabled") don't: their points wait, by email, until they make an account.
// Returns { customer_id, email, name } or null.
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function customerToAccount(customer, cfg = {}) {
  if (!customer || typeof customer !== 'object') return null;
  const id = String(customer.id ?? '');
  const email = String(customer.email || '').trim().toLowerCase();
  if (!/^[0-9]{1,20}$/.test(id) || !EMAIL.test(email) || email.length > 200) return null;
  if (customer.verified_email === false) return null;
  const tags = (Array.isArray(customer.tags) ? customer.tags : String(customer.tags || '').split(','))
    .map(t => String(t).trim().toLowerCase()).filter(Boolean);
  const wanted = (cfg.tags || []).map(t => String(t).trim().toLowerCase()).filter(Boolean);
  const member = String(customer.state || '').toLowerCase() === 'enabled' || wanted.some(t => tags.includes(t));
  if (!member) return null;
  const name = [customer.first_name, customer.last_name].map(v => String(v || '').trim()).filter(Boolean).join(' ').slice(0, 80);
  return { customer_id: id, email, name: name || null };
}

// Make sure a store customer has their RIDE account, linked. accounts: {
//   link: async rec => ({status: 'linked'|'no_account'|'unconfirmed', ...}),
//   create?: async rec => void,   // makes the RIDE login (server admin call)
//   welcome?: async rec => void } // optional: emails a set-your-password link
// Without create, it only links accounts that already exist.
export async function ensureAccount(rec, accounts) {
  let out = await accounts.link(rec);
  if (out?.status === 'no_account' && accounts.create) {
    await accounts.create(rec);
    out = await accounts.link(rec);
    if (out?.status === 'linked') {
      out = { ...out, created: true };
      if (accounts.welcome) {
        try { await accounts.welcome(rec); out.welcomed = true; } catch { out.welcomed = false; }
      }
    }
  }
  return out ?? { status: 'unknown' };
}

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// cfg: { secret, variantIds: [..], shopDomain?: 'xxx.myshopify.com', record: async (rec) => result,
//        dads?: { donationVariantIds, manupVendors, manupProductIds, storePoints?, record: async (rec) => result },
//        accounts?: { tags?: [..], link, create?, welcome? } }
// Topics: orders/paid (plan payments, rewards points), customers/create and
// customers/update (one account for the store and RIDE, when accounts is set).
// One order can pay a plan and give to Dads at the same time (a round-up on a bike
// payment); each part is recorded on its own. Every record ignores repeats, so when
// any part fails the whole call answers 500 and Shopify sends it again.
export async function handleShopifyWebhook(req, cfg) {
  if (req.method !== 'POST') return reply(405, { error: 'POST only' });
  const dadsOn = !!(cfg?.dads?.record && (cfg.dads.donationVariantIds?.length || cfg.dads.storePoints));
  const accountsOn = !!cfg?.accounts?.link;
  if (!cfg?.secret || (!cfg?.variantIds?.length && !dadsOn && !accountsOn)) return reply(500, { error: 'webhook is not configured on the server' });
  const raw = new Uint8Array(await req.arrayBuffer());
  if (!(await verifyShopifyHmac(raw, req.headers.get('x-shopify-hmac-sha256'), cfg.secret))) {
    return reply(401, { error: 'bad signature' });
  }
  if (cfg.shopDomain && String(req.headers.get('x-shopify-shop-domain') || '').toLowerCase() !== cfg.shopDomain.toLowerCase()) {
    return reply(401, { error: 'wrong shop' });
  }
  const topic = String(req.headers.get('x-shopify-topic') || '');
  if (topic === 'customers/create' || topic === 'customers/update') {
    if (!accountsOn) return reply(200, { ignored: 'store accounts are off' });
    let customer;
    try { customer = JSON.parse(new TextDecoder().decode(raw)); } catch { return reply(400, { error: 'not JSON' }); }
    const acct = customerToAccount(customer, cfg.accounts);
    if (!acct) return reply(200, { ignored: 'not a store account yet' });
    try { return reply(200, { account: await ensureAccount(acct, cfg.accounts) }); } catch {
      return reply(500, { error: 'could not link the account' });
    }
  }
  if (topic !== 'orders/paid') return reply(200, { ignored: `topic ${topic || 'missing'}` });
  let order;
  try { order = JSON.parse(new TextDecoder().decode(raw)); } catch { return reply(400, { error: 'not JSON' }); }
  const rec = cfg.variantIds?.length ? orderToRecord(order, cfg.variantIds) : null;
  const dads = dadsOn ? orderToDads(order, { planVariantIds: cfg.variantIds, ...cfg.dads }) : null;
  if (!rec && !dads) return reply(200, { ignored: dadsOn ? 'no plan payment or Dads gift in this order' : 'no plan payment in this order' });
  if (!/^[0-9]{1,20}$/.test((rec || dads).order_id)) return reply(400, { error: 'no order id' });
  let plan; let gift; let account;
  try {
    if (rec) plan = (await cfg.record(rec)) ?? { ok: true };
    // A store-account customer with no RIDE account yet gets one before the points
    // are recorded, so they land on it straight away.
    const acct = dads && accountsOn ? customerToAccount(order.customer, cfg.accounts) : null;
    if (acct) {
      // A failed account step never blocks the points: they wait, by email, and
      // move onto the account when it is made.
      try { account = await ensureAccount(acct, cfg.accounts); } catch { account = { status: 'error' }; }
    }
    if (dads) gift = (await cfg.dads.record(dads)) ?? { ok: true };
  } catch (e) {
    // 500 makes Shopify send it again later; the database ignores repeats.
    return reply(500, { error: 'could not record the order' });
  }
  // Same answer as before for a plan payment alone; the Dads part rides along.
  if (rec && !dads) return reply(200, plan);
  const extra = account ? { account } : {};
  if (dads && !rec) return reply(200, { dads: gift, ...extra });
  return reply(200, { ...plan, dads: gift, ...extra });
}
