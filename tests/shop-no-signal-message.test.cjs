// Shop pages with no signal must say so, not just show a sign-in screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'shop', f), 'utf8');

test('every shop page script has a plain no-signal message', () => {
  for (const f of ['sh-app.js', 'docs-app.js', 'pp-app.js', 'money-app.js', 'sy-app.js']) {
    assert.match(read(f), /Could not reach the shop\. Check your signal/, f);
  }
});
