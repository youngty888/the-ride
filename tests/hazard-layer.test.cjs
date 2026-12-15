const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The crash layer with a stand-in map, whose state file only arrives when the test says so.
function setup() {
  const onMap = new Set();
  let zoom = 12, arrive;
  const group = () => {
    const layers = [];
    const g = { addLayer: l => layers.push(l), getLayers: () => layers, addTo: () => (onMap.add(g), g), clearLayers: () => (layers.length = 0) };
    return g;
  };
  const map = {
    getZoom: () => zoom,
    getBounds: () => ({ contains: () => true }),
    hasLayer: l => onMap.has(l),
    removeLayer: l => onMap.delete(l),
    on() {}, off() {},
  };
  const ctx = vm.createContext({
    MapModule: { map },
    L: { layerGroup: group, circleMarker: () => ({ on() {} }) },
    Geo: {},
    document: { getElementById: () => null },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'hazards.js'), 'utf8') + '\nthis.H = HazardModule;', ctx);
  const H = ctx.H;
  H.hotspots = [{ lat: 32.2, lon: -110.9, st: 'Arizona', n: 2 }];
  H.visible = true;
  const pts = [{ lat: 32.21, lon: -110.91 }];   // the app keeps a downloaded file, so it is the same list each time
  H.loadState = () => new Promise(res => { arrive = () => res(pts); });
  return { H, onMap, arrive: () => arrive(), zoomTo: z => { zoom = z; } };
}

test('crash dots appear once the state file arrives', async () => {
  const s = setup();
  const p = s.H.maybeLoadStateDetail();
  s.arrive(); await p;
  assert.ok(s.onMap.has(s.H.pointsLayer));
});

test('no crash dots if the layer was switched off while the file was downloading', async () => {
  const s = setup();
  const p = s.H.maybeLoadStateDetail();
  s.H.hideLayer();
  s.arrive(); await p;
  assert.equal(s.onMap.has(s.H.pointsLayer), false);
});

test('no crash dots if the rider zoomed out while the file was downloading', async () => {
  const s = setup();
  const p = s.H.maybeLoadStateDetail();
  s.zoomTo(7);
  s.arrive(); await p;
  assert.equal(s.onMap.has(s.H.pointsLayer), false);
});

test('switching the layer back on shows the dots already downloaded', async () => {
  const s = setup();
  const p = s.H.maybeLoadStateDetail();
  s.H.hideLayer();
  s.arrive(); await p;
  s.H.visible = true;
  const again = s.H.maybeLoadStateDetail();
  s.arrive(); await again;
  assert.ok(s.onMap.has(s.H.pointsLayer));
  assert.equal(s.H.pointsLayer.getLayers().length, 1);
});
