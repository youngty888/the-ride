// Shop home strip: today's all-day appointment stays listed all day, and
// yesterday's does not.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'shop', 'home-app.js'), 'utf8');

// Runs the strip with the clock fixed and returns the titles it lists.
async function listed(now, appts) {
  const node = () => ({ hidden: false, textContent: '', kids: [],
    append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; } });
  const els = {}; const handlers = {};
  class Clock extends Date {
    constructor(...a) { super(...(a.length ? a : [now.getTime()])); }
    static now() { return now.getTime(); }
  }
  const ctx = { Date: Clock,
    ShApi: { rpc: async () => null, select: async () => appts },
    document: { getElementById: id => (els[id] ||= node()), createElement: node,
      addEventListener: (type, fn) => { handlers[type] = fn; } } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  handlers['shop:ready']({ detail: {} });
  await new Promise(r => setImmediate(r));
  return els.hmAppts.kids.map(li => li.kids[1]?.textContent).filter(Boolean);
}

const allDay = (day, title) => ({ title, starts_at: new Date(2026, 11, day).toISOString(), ends_at: null, all_day: true });

test("today's all-day appointment is still listed in the evening", async () => {
  const now = new Date(2026, 11, 1, 18, 0);
  assert.deepEqual(await listed(now, [allDay(1, 'Parts delivery')]), ['Parts delivery']);
});

test("yesterday's all-day appointment drops off right after midnight", async () => {
  const now = new Date(2026, 11, 2, 0, 15);
  assert.deepEqual(await listed(now, [allDay(1, 'Parts delivery'), allDay(2, 'Dyno day')]), ['Dyno day']);
});
