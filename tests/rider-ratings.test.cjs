// Rider ratings: a category the rater skipped must not count as zero stars.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function summary(ratings) {
  const ctx = vm.createContext({console, window: {addEventListener() {}}, document: {addEventListener() {}},
    Storage: {getRatingsForRider: () => ratings}});
  vm.runInContext(src + '\nthis.A = App; A.escapeHtml = t => String(t || "");', ctx);
  const html = ctx.A.renderRatingsSummary('Sam');
  return {
    overall: html.match(/★ (\d\.\d)</)[1],
    stars: (html.match(/rating-summary-star "/g) || []).length,
  };
}
const rating = scores => ({ratedBy: 'You', safe: 0, formation: 0, comms: 0, onTime: 0, withinAbility: 0, ...scores});

test('one category rated 5 shows 5.0, not 1.0', () => {
  assert.deepEqual(summary([rating({safe: 5})]), {overall: '5.0', stars: 5});
});
test('fully rated riders score as before', () => {
  assert.equal(summary([rating({safe: 5, formation: 4, comms: 3, onTime: 4, withinAbility: 4})]).overall, '4.0');
});
test('overall is the average of each rating', () => {
  assert.equal(summary([rating({safe: 5}), rating({safe: 3, comms: 3})]).overall, '4.0');
});
