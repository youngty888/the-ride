// A payment-plan payment sent again after a lost reply must keep the same id, so
// the database (which skips an id it already has) records it only once.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('retrying a plan payment reuses its id until a reply comes back', async () => {
  require('../shop/pp-calc.js');
  require('../shop/pp-app.js');
  const App = globalThis.PpApp;
  const fields = { ppPayAmount: '150', ppPayDate: '2026-12-08', ppPayMethod: 'Cash', ppPayNotes: '', ppPaySave: '' };
  globalThis.document = { getElementById: id => ({ value: fields[id], textContent: '', disabled: false }) };
  globalThis.confirm = () => true;
  const stored = new Set(); const sent = []; let loseReply = true; let said = '';
  globalThis.ShApi = { rpc: async (fn, args) => {
    sent.push(args.p_payment_id);
    const duplicate = stored.has(args.p_payment_id);
    stored.add(args.p_payment_id);
    if (loseReply) { loseReply = false; throw new Error('Failed to fetch'); }
    return duplicate ? { duplicate: true } : { balance: 100 };
  } };
  Object.assign(App, { plans: [{ id: 'plan1', customer_id: 'c1' }], customers: [], current: 'plan1', busy: false,
    refresh: async () => true, openPlan: () => {}, message: text => { said = text; } });

  await App.savePayment();                 // saved on the server, reply lost
  await App.savePayment();                 // tapped again
  assert.equal(sent[1], sent[0]);
  assert.equal(stored.size, 1);
  assert.match(said, /already saved/);

  await App.savePayment();                 // a real second payment of the same amount
  assert.notEqual(sent[2], sent[0]);
  assert.equal(stored.size, 2);
  assert.match(said, /^Saved /);

  loseReply = true;
  await App.savePayment();
  fields.ppPayAmount = '200';              // a different payment gets its own id
  await App.savePayment();
  assert.notEqual(sent[4], sent[3]);
});
