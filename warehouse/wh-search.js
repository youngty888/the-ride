/* Fangs Warehouse inventory search: the filters on the "All inventory" tab.
   Pure functions, no network, so they run the same in the browser and in `node --test`.
   Items that came from eBay often have only a title, so family, years, color and side
   also read the title and description when the structured field is empty. */
(function (root) {
  'use strict';

  const low = v => String(v ?? '').toLowerCase();
  const num = v => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

  // Words in a title that point to an engine family, for parts with no fitment lines yet.
  const FAMILY_WORDS = {
    knucklehead: /\bknuckle ?head|\bknuck\b/,
    panhead: /\bpan ?head\b/,
    shovelhead: /\bshovel(head)?\b/,
    ironhead: /\biron ?head\b|\bxlch?\b/,
    evolution: /\bevo(lution)?\b/,
    evo_sportster: /\bevo(lution)? sportster\b|\bsportster\b/,
    twin_cam_88: /\btwin ?cam\b|\btc ?88\b/,
    twin_cam_96: /\btwin ?cam\b|\btc ?96\b/,
    twin_cam_103: /\btwin ?cam\b|\btc ?103\b/,
    twin_cam_110: /\btwin ?cam\b|\btc ?110\b/,
    milwaukee_eight: /\bm-?8\b|\bmilwaukee[- ]?eight\b/,
    revolution: /\bv-?rod\b|\brevolution\b|\bvrsc/,
  };

  // Common finish words, offered as suggestions in the editor and the search box.
  const FINISHES = ['Black', 'Gloss black', 'Wrinkle black', 'Satin black', 'Chrome', 'Polished', 'Brushed', 'Raw / bare metal',
    'Silver', 'Painted', 'Powder coat', 'Gold', 'Anodized'];

  const SIDES = {
    left: /\bleft\b|\blh\b|\bl\/h\b/, right: /\bright\b|\brh\b|\br\/h\b/,
    front: /\bfront\b|\bfwd\b/, rear: /\brear\b|\bback\b/,
    upper: /\bupper\b|\btop\b/, lower: /\blower\b|\bbottom\b/,
  };

  // Item columns that can be searched by size, plus any measurement keys staff have recorded.
  const ITEM_MEASURES = [['bare_length_in', 'Length (in)'], ['bare_width_in', 'Width (in)'], ['bare_height_in', 'Height (in)'],
    ['weight_oz', 'Weight (oz)']];

  function measureOptions(catMeas, measurements) {
    const out = new Map(ITEM_MEASURES);
    for (const c of catMeas || []) if (!out.has(c.key)) out.set(c.key, `${c.label} (${c.unit})`);
    for (const m of measurements || []) if (!out.has(m.key)) out.set(m.key, `${m.key.replace(/_/g, ' ')} (${m.unit})`);
    return [...out.entries()];
  }

  const two = y => (y < 100 ? (y >= 30 ? 1900 + y : 2000 + y) : y);
  // Year ranges written in a title, such as "1973-1999", "'84-'99" or "2017-2020".
  function titleYears(text) {
    const out = [];
    const re = /(?:^|[^\d])'?((?:19|20)?\d{2})\s*(?:-|–|to)\s*'?((?:19|20)?\d{2})(?!\d)/g;
    let m;
    while ((m = re.exec(text))) {
      const a = Number(m[1]), b = Number(m[2]);
      if ((m[1].length !== 2 && m[1].length !== 4) || (m[2].length !== 2 && m[2].length !== 4)) continue;
      const s = two(a), e = two(b);
      if (s >= 1900 && e <= 2100 && e >= s) out.push([s, e]);
    }
    const single = text.match(/(?:^|[^\d-])((?:19|20)\d{2})(?![\d-])/g) || [];
    for (const y of single) { const n = Number(y.replace(/\D/g, '')); out.push([n, n]); }
    return out;
  }

  // Every part gets graded, weighed, sized and shelved. This lists what is still missing.
  function missingBasics(item) {
    const out = [];
    if (!item.condition_grade) out.push('grade');
    if (!(Number(item.weight_oz) > 0)) out.push('weight');
    if (!(Number(item.bare_length_in) > 0 && Number(item.bare_width_in) > 0 && Number(item.bare_height_in) > 0)) out.push('size');
    if (!item.location_code) out.push('location');
    return out;
  }

  // Parts that look like the same thing: same part number and grade, or the same title and grade.
  // Staff keep one record, raise its quantity, and archive the others.
  const DONE = ['sold', 'shipped', 'installed', 'archived'];
  function duplicateGroups(items) {
    const groups = new Map();
    for (const i of items) {
      if (DONE.includes(i.status)) continue;
      const pn = low(i.oem_part_number).replace(/[^a-z0-9]/g, '');
      const title = low(i.title).replace(/[^a-z0-9]+/g, ' ').trim();
      const key = pn ? `pn:${pn}|${i.condition_grade || ''}` : title ? `t:${title}|${i.condition_grade || ''}` : null;
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    }
    return [...groups.values()].filter(g => g.length > 1);
  }

  const emptyFilters = () => ({ q: '', bin: '', name: '', part: '', family: '', model: '', year: '', system: '', condition: '',
    oem: '', color: '', material: '', side: '', measure: '', min: '', max: '', priceMin: '', priceMax: '', inStock: false, missing: false, status: '' });
  const isActive = f => Object.entries(f || {}).some(([k, v]) => k !== 'measure' && (v === true || (typeof v === 'string' && v.trim() !== '')));

  // ctx: { fitments: {item_id: [rows]}, measurements: {item_id: [rows]}, families: {code: label} }
  function matches(item, f, ctx = {}) {
    const fits = (ctx.fitments || {})[item.id] || [];
    const meas = (ctx.measurements || {})[item.id] || [];
    const text = low([item.title, item.description, item.condition_notes].join(' '));
    const fitText = low(fits.map(x => [x.make, x.platform, x.model_codes, x.conditions, x.exclusions].join(' ')).join(' '));

    if (f.status && item.status !== f.status) return false;
    if (f.system && item.system_code !== f.system) return false;
    if (f.condition && item.condition_grade !== f.condition) return false;
    if (f.oem && item.oem_aftermarket !== f.oem) return false;
    if (f.inStock && !(Number(item.quantity) > 0)) return false;
    if (f.missing && missingBasics(item).length === 0) return false;

    // 100 finds the whole rack, 100-A the shelf, 100-A-1 one tote (never 100-A-10).
    const bin = low(f.bin).replace(/\s+/g, '').replace(/-+$/, '');
    const loc = low(item.location_code);
    if (bin && loc !== bin && !loc.startsWith(bin + '-')) return false;

    const name = low(f.name).trim();
    if (name && !name.split(/\s+/).every(w => low([item.title, item.description, item.brand].join(' ')).includes(w))) return false;

    const part = low(f.part).replace(/\s+/g, '');
    if (part) {
      const pool = [item.oem_part_number, ...(item.casting_numbers || []), item.sku, item.ebay_item_id, item.title].map(v => low(v).replace(/\s+/g, ''));
      if (!pool.some(v => v.includes(part))) return false;
    }

    if (f.family) {
      const byFit = fits.some(x => x.engine_family === f.family);
      const words = FAMILY_WORDS[f.family];
      if (!byFit && !(fits.length === 0 && words && words.test(text))) return false;
    }

    const model = low(f.model).trim();
    if (model && !fitText.includes(model) && !text.includes(model)) return false;

    const year = num(f.year);
    if (year !== null) {
      const ranges = fits.length ? fits.map(x => [x.start_year ?? -Infinity, x.end_year ?? Infinity]) : titleYears(text);
      if (!ranges.some(([s, e]) => year >= s && year <= e)) return false;
    }

    const color = low(f.color).trim();
    if (color && !low(item.color).includes(color) && !(item.color ? false : text.includes(color))) return false;

    const material = low(f.material).trim();
    if (material && !low(item.material).includes(material) && !(item.material ? false : text.includes(material))) return false;

    if (f.side && SIDES[f.side] && !SIDES[f.side].test(text + ' ' + fitText)) return false;

    const min = num(f.min), max = num(f.max);
    if (f.measure && (min !== null || max !== null)) {
      const own = item[f.measure];
      const row = meas.find(m => m.key === f.measure);
      const v = num(own ?? (row && row.value));
      if (v === null || (min !== null && v < min) || (max !== null && v > max)) return false;
    }

    const pMin = num(f.priceMin), pMax = num(f.priceMax), price = num(item.asking_price);
    if ((pMin !== null || pMax !== null) && (price === null || (pMin !== null && price < pMin) || (pMax !== null && price > pMax))) return false;

    const q = low(f.q).trim();
    if (q) {
      const pool = low([item.sku, item.title, item.description, item.brand, item.oem_part_number, ...(item.casting_numbers || []),
        item.location_code, item.ebay_item_id, item.color, item.material].join(' ')) + ' ' + fitText;
      if (!q.split(/\s+/).every(w => pool.includes(w))) return false;
    }
    return true;
  }

  root.WhSearch = { matches, missingBasics, duplicateGroups, emptyFilters, isActive, measureOptions, titleYears, FINISHES, SIDES, FAMILY_WORDS };
})(typeof window !== 'undefined' ? window : globalThis);
