// Fangs Warehouse: picking the sharpest stills from a video of a part.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../warehouse/wh-frames.js');
const FR = globalThis.WhFrames;

const img = (w, h, f) => { const g = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = f(x, y); return g; };

test('a sharp checkerboard scores higher than a smooth blur', () => {
  const sharp = img(32, 32, (x, y) => ((x >> 2) + (y >> 2)) % 2 ? 255 : 0);
  const smooth = img(32, 32, x => x * 8);
  assert.ok(FR.sharpness(sharp, 32, 32) > 100 * Math.max(1, FR.sharpness(smooth, 32, 32)));
  assert.equal(FR.sharpness(img(32, 32, () => 128), 32, 32), 0);
});

test('grayscale uses the usual weights', () => {
  const g = FR.toGray(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]), 2, 1);
  assert.ok(Math.abs(g[0] - 76.245) < 0.01 && Math.abs(g[1] - 149.685) < 0.01);
});

test('keeps the sharpest frames, in video order', () => {
  const frames = [{ time: 0, score: 5 }, { time: 1, score: 50 }, { time: 2, score: 1 }, { time: 3, score: 40 }, { time: 4, score: 30 }];
  assert.deepEqual(FR.pickFrames(frames, 3).map(f => f.time), [1, 3, 4]);
});
