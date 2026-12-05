// Edge function: Shopify "Order payment" webhook -> credit a RIDE payment plan.
// Runs in the shop server's supabase-edge-functions container at
//   https://api.ride.siccycles.com/functions/v1/shopify-orders-paid
// Settings it reads (server only, never in this repo):
//   SHOPIFY_WEBHOOK_SECRET     the signing secret shown under Shopify admin >
//                              Settings > Notifications > Webhooks
//   SHOPIFY_PLAN_VARIANT_IDS   comma list of the plan-payment product variant ids
//   SHOPIFY_SHOP_DOMAIN        optional, e.g. xxxx.myshopify.com
//   DADS_POINTS                "on" to give Dads Don't Quit points (needs shop-016)
//   D4D_VARIANT_IDS            optional, the Dollars for Dads Donation variant ids;
//                              defaults to the ones on siccycles.com today
//   MANUP_VENDORS              optional, comma list; a line whose vendor contains one
//                              counts as ManUp merch (default "manup")
//   MANUP_PRODUCT_IDS          optional, comma list of ManUp merch product ids
//   STORE_POINTS               "on" to give 1 point per $1 on every other store line
//                              too, as the siccycles.com rewards page says (needs shop-019)
//   STORE_ACCOUNTS             "link" to join store customers to the RIDE accounts they
//                              already have; "on" to also make the RIDE login for store
//                              customers who have none (needs shop-019 and the Shopify
//                              customers/create and customers/update webhooks)
//   STORE_ACCOUNT_TAGS         optional, comma list of customer tags that also count as
//                              rewards members (a store account always counts)
//   STORE_WELCOME_EMAIL        "on" to email a new RIDE account a set-your-password link
//                              (uses the server's email settings, like Forgot password)
//   RIDE_SITE_URL              optional, where that link opens (default
//                              https://ride.siccycles.com)
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   already set for every function
// See supabase/functions/README.md for how to install it.
import { handleShopifyWebhook } from './lib.mjs';

const env = (k: string) => (Deno.env.get(k) ?? '').trim();

// "Dollars for Dads Donation" on siccycles.com: $1, $5, $10, $25, $50. Not secret.
const D4D_DEFAULT = '67925558132836,67925558263908,67925558296676,69139665453156,67925558329444,67925558362212,69139665485924,69139909771364,69139664994404';
const list = (k: string, fallback = '') => (env(k) || fallback).split(',').map(s => s.trim()).filter(Boolean);

async function rpc(fn: string, rec: Record<string, unknown>) {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: env('SUPABASE_SERVICE_ROLE_KEY'),
      authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`,
    },
    body: JSON.stringify({ p_order: rec }),
  });
  if (!res.ok) {
    console.error(fn, 'failed', res.status, (await res.text()).slice(0, 300));
    throw new Error(`database ${res.status}`);
  }
  const out = await res.json();
  console.log(fn, rec.order_id, out?.status, out?.reason ?? '');
  return out;
}
const record = (rec: Record<string, unknown>) => rpc('shop_record_shopify_order', rec);
const recordDads = (rec: Record<string, unknown>) => rpc('ride_record_dads_order', rec);
const linkCustomer = async (rec: Record<string, unknown>) => {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/ride_link_store_customer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: env('SUPABASE_SERVICE_ROLE_KEY'), authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}` },
    body: JSON.stringify({ p_customer: { customer_id: rec.customer_id, email: rec.email } }),
  });
  if (!res.ok) { console.error('link failed', res.status, (await res.text()).slice(0, 300)); throw new Error(`database ${res.status}`); }
  const out = await res.json();
  console.log('store account', rec.customer_id, out?.status);
  return out;
};

// Makes the RIDE login for a store customer: same email, already confirmed (the
// store checked it with a sign-in code), no password yet. They set one with the
// welcome link or "Forgot password?" on the RIDE sign-in page. Public sign-up stays off.
async function createRider(rec: Record<string, unknown>) {
  const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: env('SUPABASE_SERVICE_ROLE_KEY'), authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}` },
    body: JSON.stringify({ email: rec.email, email_confirm: true,
      user_metadata: { role: 'rider', source: 'siccycles.com', name: rec.name ?? undefined } }),
  });
  // 422: someone made the same login a moment ago (Shopify sends a webhook more than
  // once); the link that follows finds it.
  if (!res.ok && res.status !== 422) { console.error('create rider failed', res.status); throw new Error(`auth ${res.status}`); }
  console.log('store account', rec.customer_id, 'RIDE login made');
}
async function welcome(rec: Record<string, unknown>) {
  const site = (env('RIDE_SITE_URL') || 'https://ride.siccycles.com').replace(/\/+$/, '');
  // redirect_to goes in the address; the sign-in server ignores it in the JSON body.
  const back = encodeURIComponent(`${site}/auth.html?mode=invite`);
  const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/recover?redirect_to=${back}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: env('SUPABASE_SERVICE_ROLE_KEY') },
    body: JSON.stringify({ email: rec.email }),
  });
  if (!res.ok) { console.error('welcome email failed', res.status); throw new Error(`auth ${res.status}`); }
}
const accountsMode = env('STORE_ACCOUNTS').toLowerCase();

Deno.serve(async (req: Request) => {
  const res = await handleShopifyWebhook(req, {
    secret: env('SHOPIFY_WEBHOOK_SECRET'),
    variantIds: list('SHOPIFY_PLAN_VARIANT_IDS'),
    shopDomain: env('SHOPIFY_SHOP_DOMAIN'),
    record,
    dads: env('DADS_POINTS').toLowerCase() === 'on' || env('STORE_POINTS').toLowerCase() === 'on' ? {
      donationVariantIds: list('D4D_VARIANT_IDS', D4D_DEFAULT),
      manupVendors: list('MANUP_VENDORS', 'manup'),
      manupProductIds: list('MANUP_PRODUCT_IDS'),
      storePoints: env('STORE_POINTS').toLowerCase() === 'on',
      record: recordDads,
    } : undefined,
    accounts: accountsMode === 'on' || accountsMode === 'link' ? {
      tags: list('STORE_ACCOUNT_TAGS'),
      link: linkCustomer,
      create: accountsMode === 'on' ? createRider : undefined,
      welcome: accountsMode === 'on' && env('STORE_WELCOME_EMAIL').toLowerCase() === 'on' ? welcome : undefined,
    } : undefined,
  });
  // One line per call in the container log, so a setup mistake (wrong secret: 401)
  // is easy to spot. Never logs the order itself.
  console.log('shopify webhook', req.headers.get('x-shopify-topic') ?? '-', res.status);
  return res;
});
