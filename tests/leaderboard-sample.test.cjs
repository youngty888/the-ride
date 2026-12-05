// The leaderboard uses made-up riders, so the screen must say so.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('every made-up leaderboard rider is marked Sample, but not you', () => {
  const body = app.slice(app.indexOf('  renderLeaderboard(scope) {'), app.indexOf('  saveProfile() {'));
  const render = new Function('Storage', 'document', `return ({${body}});`);
  const list = {};
  const obj = render(
    { getLeaderboard: () => [{ name: 'Me', miles: 5, level: 'Novice', isYou: true }, { name: 'Made Up', miles: 9, level: 'Demon' }] },
    { getElementById: () => list });
  obj.escapeHtml = s => s;
  obj.renderLeaderboard('local');
  const rows = list.innerHTML.split('class="leaderboard-row"').slice(1);
  assert.match(rows[0], /Made Up[\s\S]*sample-badge/);
  assert.match(rows[1], /\(You\)/);
  assert.doesNotMatch(rows[1], /sample-badge/);
});

test('the leaderboard heading explains the sample riders', () => {
  assert.match(app, /class="leaderboard-note">Preview only/);
});
