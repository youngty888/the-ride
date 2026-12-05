const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'shop', 'sh.css'), 'utf8');

// On a phone the third grid column is only 44px (the remove button). The Hours box
// once landed there and showed nothing but the list arrow.
test('phone estimate row: Hours gets a full-width line', () => {
  assert.match(css, /\.sh-f-hours\s*\{\s*grid-column:\s*1 \/ -1;/);
});
