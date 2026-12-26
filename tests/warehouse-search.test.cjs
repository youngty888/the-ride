// Fangs Warehouse inventory search: bin, fitment, name, part number, size, color, side,
// and the title fallbacks used for parts imported from eBay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../warehouse/wh-search.js');
const Q = globalThis.WhSearch;

const evoCover = {
  id: 'a', sku: 'SIC-000001', status: 'published', title: 'Harley Evolution Big Twin Chrome Cam Cover', description: '',
  oem_part_number: '25214-86', casting_numbers: ['25214-86'], system_code: 'engine', condition_grade: 'good', oem_aftermarket: 'oem',
  color: 'Chrome', material: 'Aluminum', quantity: 1, asking_price: '52', location_code: '100-A-1',
  bare_length_in: 6.5, bare_width_in: 4, bare_height_in: 2, weight_oz: 14,
};
const shovelCaliper = {
  id: 'b', sku: 'SIC-000002', status: 'draft', title: "Shovelhead OEM Banana Brake Caliper Front Left '73-'84 black", description: '',
  oem_part_number: null, casting_numbers: [], system_code: 'brakes', condition_grade: null, oem_aftermarket: 'oem',
  color: null, material: null, quantity: 1, asking_price: '70', location_code: null,
};
const rotor = {
  id: 'c', sku: 'SIC-000003', status: 'listing_review', title: 'Rear brake rotor 11.5 in', description: 'Right side',
  system_code: 'brakes', condition_grade: 'fair', color: 'Black', quantity: 0, asking_price: '35', location_code: '100-A-10',
  bare_length_in: 11.5, bare_width_in: 11.5, bare_height_in: 0.3, weight_oz: 40,
};
const items = [evoCover, shovelCaliper, rotor];
const ctx = {
  fitments: { a: [{ engine_family: 'evolution', platform: 'Softail', model_codes: 'FXST', start_year: 1986, end_year: 1999 }] },
  measurements: { c: [{ item_id: 'c', key: 'rotor_diameter', value: 11.5, unit: 'in' }] },
};
const find = over => items.filter(i => Q.matches(i, { ...Q.emptyFilters(), ...over }, ctx)).map(i => i.id);

test('empty search shows everything', () => {
  assert.deepEqual(find({}), ['a', 'b', 'c']);
  assert.equal(Q.isActive(Q.emptyFilters()), false);
  assert.equal(Q.isActive({ ...Q.emptyFilters(), color: 'black' }), true);
});

test('bin search matches a whole row or one bin', () => {
  assert.deepEqual(find({ bin: '100' }), ['a', 'c']);
  assert.deepEqual(find({ bin: '100-a-1' }), ['a']);
  assert.deepEqual(find({ bin: '100-A-10' }), ['c']);
  assert.deepEqual(find({ bin: '10' }), []);
});

test('name, part number and casting number', () => {
  assert.deepEqual(find({ name: 'cam cover' }), ['a']);
  assert.deepEqual(find({ part: '25214 86'.replace(' ', '-') }), ['a']);
  assert.deepEqual(find({ part: 'SIC-000002' }), ['b']);
});

test('fitment: family from fitment lines, or from the title when there are none', () => {
  assert.deepEqual(find({ family: 'evolution' }), ['a']);
  assert.deepEqual(find({ family: 'shovelhead' }), ['b']);
  assert.deepEqual(find({ model: 'softail' }), ['a']);
});

test('fits year uses fitment lines, then years written in the title', () => {
  assert.deepEqual(find({ year: '1995' }), ['a']);
  assert.deepEqual(find({ year: '1980' }), ['b']);
  assert.deepEqual(find({ year: '2005' }), []);
  assert.deepEqual(Q.titleYears('oil pump big twin 1973-1999'), [[1973, 1999]]);
  assert.deepEqual(Q.titleYears('08 - 09 softail pulley'), [[2008, 2009]]);
  assert.deepEqual(Q.titleYears('cover 17416-01KA and 44477-99'), []);
});

test('color and material use the field, or the title when the field is empty', () => {
  assert.deepEqual(find({ color: 'chrome' }), ['a']);
  assert.deepEqual(find({ color: 'black' }), ['b', 'c']);
  assert.deepEqual(find({ material: 'alum' }), ['a']);
});

test('side, size range, price range, condition and stock', () => {
  assert.deepEqual(find({ side: 'left' }), ['b']);
  assert.deepEqual(find({ side: 'right' }), ['c']);
  assert.deepEqual(find({ measure: 'bare_length_in', min: '6', max: '7' }), ['a']);
  assert.deepEqual(find({ measure: 'rotor_diameter', min: '11' }), ['c']);
  assert.deepEqual(find({ priceMin: '50', priceMax: '60' }), ['a']);
  assert.deepEqual(find({ condition: 'fair' }), ['c']);
  assert.deepEqual(find({ inStock: true }), ['a', 'b']);
});

test('missing grade, weight, size or bin', () => {
  assert.deepEqual(find({ missing: true }), ['b']);
  assert.deepEqual(Q.missingBasics(shovelCaliper), ['grade', 'weight', 'size', 'location']);
  assert.deepEqual(Q.missingBasics(evoCover), []);
});

test('search anything needs every word somewhere in the part', () => {
  assert.deepEqual(find({ q: 'chrome softail' }), ['a']);
  assert.deepEqual(find({ q: 'rotor black' }), ['c']);
});

test('size choices list item sizes, category sizes and recorded sizes once each', () => {
  const opts = Q.measureOptions([{ key: 'rotor_diameter', label: 'Rotor diameter', unit: 'in' }], ctx.measurements.c);
  assert.equal(opts.filter(([k]) => k === 'rotor_diameter').length, 1);
  assert.ok(opts.some(([k]) => k === 'bare_length_in'));
});

test('duplicates group by part number and grade, or by title and grade', () => {
  const twin = { ...evoCover, id: 'a2', sku: 'SIC-000010', oem_part_number: '25214 86' };
  const otherGrade = { ...evoCover, id: 'a3', sku: 'SIC-000011', condition_grade: 'fair' };
  const sold = { ...evoCover, id: 'a4', sku: 'SIC-000012', status: 'sold' };
  const titleTwin = { ...shovelCaliper, id: 'b2', sku: 'SIC-000013', title: "Shovelhead OEM banana brake caliper, front left '73-'84 BLACK" };
  const groups = Q.duplicateGroups([evoCover, twin, otherGrade, sold, shovelCaliper, titleTwin, rotor]);
  assert.deepEqual(groups.map(g => g.map(i => i.id)), [['a', 'a2'], ['b', 'b2']]);
});
