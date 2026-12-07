// Early installs saved made-up events (Daytona Bike Week, '2105 going').
// The Community events list must hide them but keep real events.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const body = app.slice(app.indexOf('  renderEvents() {'), app.indexOf('  toggleEventGoing(eventId) {'));

function render(events) {
  const list = { innerHTML: '', querySelectorAll: () => [] };
  const obj = new Function('Storage', 'document', `return ({${body}});`)(
    { getEvents: () => events }, { getElementById: () => list });
  obj.escapeHtml = s => String(s);
  obj.renderEvents();
  return list.innerHTML;
}

test('old made-up Daytona event is hidden, a real event with the same name is kept', () => {
  const html = render([
    { id: 'demo', name: 'Daytona Bike Week', type: 'Rally', startDate: '2099-03-05', endDate: '2099-03-14',
      location: 'Daytona Beach, FL', description: '10-day motorcycle event with racing, bike shows, and beach riding.', goingCount: 2105 },
    { id: 'real', name: 'Daytona Bike Week', type: 'Rally', startDate: '2099-03-05', endDate: '2099-03-14',
      location: 'Daytona Beach, FL', description: 'Going with the crew.', goingCount: 3 },
  ]);
  assert.doesNotMatch(html, /2105 going/);
  assert.match(html, /data-event-id="real"/);
});

test('only made-up events saved: shows the empty message', () => {
  const html = render([{ id: 'd', name: 'Phoenix Bike Fest', startDate: '2099-10-10',
    description: '3-day motorcycle festival with stunt shows, vendors, and live music.' }, null]);
  assert.match(html, /No events yet/);
});
