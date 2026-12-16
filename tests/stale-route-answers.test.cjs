const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('a slow fuel lookup for the old route does not replace the new one', async () => {
  const ctx = vm.createContext({console, Math, Date, App: {updateRouteBar() {}}});
  vm.runInContext(read('route.js') + '\nthis.R = RouteModule;', ctx);
  const R = ctx.R;
  const answer = {};
  const shown = [];
  R.computeFuelPlan = route => new Promise(ok => { answer[route] = () => ok({route}); });
  R.renderFuelPlan = loading => { if (!loading) shown.push(R.fuelPlan.route); };
  const first = R.loadFuelPlan('old');
  const second = R.loadFuelPlan('new');
  answer.new(); await second;
  answer.old(); await first;
  assert.deepEqual(shown, ['new']);
  assert.equal(R.fuelPlan.route, 'new');
});

test('weather for a route the rider left is not shown', async () => {
  const section = {innerHTML: ''};
  const active = {name: 'new'};
  const ctx = vm.createContext({console, Math, Date,
    document: {getElementById: () => section},
    RouteModule: {activeRoute: () => active},
    HazardModule: {routeCrossesWash: () => false},
    Geo: {sampleEvery: () => []}});
  vm.runInContext(read('weather.js') + '\nthis.W = WeatherModule;', ctx);
  let rendered = false;
  ctx.W.render = () => { rendered = true; };
  await ctx.W.loadForRoute({cum: [0], coords: [], durationSec: 0}, new Date());
  assert.equal(rendered, false);
  await ctx.W.loadForRoute(Object.assign(active, {cum: [0], coords: [], durationSec: 0}), new Date());
  assert.equal(rendered, true);
});
