// Saving a new payment plan with a new customer and bike: if the customer is
// saved but the plan save fails, tapping Save again must reuse the same
// customer and bike ids, so the database (which updates an id it already has)
// does not end up with the customer or bike twice.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('retrying a new plan reuses the new customer and bike ids', async () => {
  require('../shop/pp-calc.js');
  require('../shop/pp-app.js');
  const App = globalThis.PpApp;
  const fields = { ppCustomer: '__new', ppBike: '__new', ppCName: 'Sam Rider', ppItem: '2015 Harley',
    ppSaleDate: '2026-12-01', ppFirstDue: '2026-12-15', ppSchedule: 'weekly', ppApr: '0', ppTerm: '',
    ppPrice: '5000', ppAmount: '100', ppDown: '500', ppStatus: 'active' };
  const nodes = {};
  globalThis.document = { getElementById: id => (nodes[id] ||= { value: fields[id] ?? '', textContent: '', disabled: false, hidden: true, checked: false, replaceChildren() {} }) };
  const customers = new Set(); const bikes = new Set(); const plans = new Set(); let failPlan = true;
  globalThis.ShApi = { rpc: async (fn, args) => {
    if (fn === 'shop_save_customer') { customers.add(args.p_customer_id); if (args.p_bike_id) bikes.add(args.p_bike_id); return {}; }
    if (fn === 'shop_save_payment_plan') {
      if (failPlan) { failPlan = false; throw new Error('Failed to fetch'); }
      plans.add(args.p_plan_id); return {};
    }
    throw new Error('unexpected ' + fn);
  } };
  let said = '';
  Object.assign(App, { plans: [], customers: [], bikes: [], busy: false, editing: { planId: 'plan-new', isNew: true },
    customer: () => null, bike: () => null, refresh: async () => true, openPlan: () => {}, message: t => { said = t; } });

  await App.savePlan();                    // customer saved, plan save fails
  assert.match(said, /Failed to fetch/);
  await App.savePlan();                    // tapped again
  assert.equal(said, 'Plan saved.');
  assert.equal(customers.size, 1);
  assert.equal(bikes.size, 1);
  assert.equal(plans.size, 1);

  App.editing = { planId: 'plan-2', isNew: true };   // a fresh form gets new ids
  await App.savePlan();
  assert.equal(customers.size, 2);
  assert.equal(bikes.size, 2);
});
