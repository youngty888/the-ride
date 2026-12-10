const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Events = require('../events.js');
const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'events.json'), 'utf8'));

test('events.json: every event has id, title, dates and an https source', () => {
  for (const e of data.events) {
    assert.ok(e.id && e.title);
    assert.match(e.start, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(e.end, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(e.start <= e.end);
    assert.match(e.source, /^https:\/\//);
  }
});
test('active(): shows inside the window, hides before and after', () => {
  const l = [{id: 'a', title: 'A', start: '2026-11-18', end: '2026-11-21'}];
  assert.equal(Events.active(l, new Date(2026, 10, 17)).length, 0);
  assert.equal(Events.active(l, new Date(2026, 10, 18)).length, 1);
  assert.equal(Events.active(l, new Date(2026, 10, 21)).length, 1);
  assert.equal(Events.active(l, new Date(2026, 10, 22)).length, 0);
});
test('active(): ignores junk instead of throwing', () => {
  assert.deepEqual(Events.active(null), []);
  assert.deepEqual(Events.active([null, {}, {id: 1}]), []);
});
test('esc() and safeUrl() block markup and non-https links', () => {
  assert.equal(Events.esc('<b>"x"</b>'), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
  assert.equal(Events.safeUrl('javascript:alert(1)'), '');
  assert.equal(Events.safeUrl('https://a.com'), 'https://a.com');
});
test('banner: notices sit in a scrolling box with the close button outside it', () => {
  let html = '';
  const box = {setAttribute() {}, querySelector: () => ({addEventListener() {}}), set innerHTML(v) { html = v; }};
  global.document = {getElementById: () => ({appendChild() {}}), createElement: () => box};
  try { Events.render([{id: 'a', title: 'A'}, {id: 'b', title: 'B'}]); } finally { delete global.document; }
  assert.match(html, /^<div class="events-scroll" tabindex="0">[\s\S]*data-id="b"[\s\S]*<\/div><button[^>]*events-close/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.events-scroll\s*\{[^}]*max-height[^}]*overflow-y:\s*auto/);
});
test('upcoming(): keeps future events, drops past and junk, soonest first', () => {
  const l = [
    {id: 'later', title: 'L', start: '2027-03-17', end: '2027-04-04'},
    {id: 'past', title: 'P', start: '2026-11-01', end: '2026-11-30'},
    null, {id: 'noend', title: 'N'},
    {id: 'today', title: 'T', start: '2026-11-28', end: '2026-12-01'}
  ];
  assert.deepEqual(Events.upcoming(l, new Date(2026, 11, 1)).map(e => e.id), ['today', 'later']);
  assert.deepEqual(Events.upcoming(null), []);
});
test('renderList(): fills Community > Events, escapes text, stays empty with nothing to show', () => {
  const host = {innerHTML: ''};
  global.document = {getElementById: id => id === 'localEvents' ? host : null};
  try {
    Events.renderList([]);
    assert.equal(host.innerHTML, '');
    Events.renderList([{id: 'a', title: '<img>', source: 'javascript:alert(1)'}]);
  } finally { delete global.document; }
  assert.match(host.innerHTML, /Coming up[\s\S]*&lt;img&gt;/);
  assert.doesNotMatch(host.innerHTML, /<img>|javascript:/);
});

// Tyler asked for this one to come off the app and stay off.
test('the Soldado toy drive is not listed', () => {
  assert.ok(!data.events.some(e => /soldado/i.test(JSON.stringify(e))));
});
