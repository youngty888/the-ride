/* ============================================
   The Ride — POI Module (Phase 1, sections A3 + A4)

   - Split POI categories, each with its own Overpass filter + icon + chip
   - Overpass with mirror fallback, 10 s timeout, real error states
   - Opening-hours parsing with "Closing soon" / "Opens in Xm"
   - Preference presets: favorite brands ranked first, blocked brands hidden
   - Along-route corridor search with detour mileage
   - In-app bottom-sheet POI card. NOTHING here opens Google Maps except the
     one explicitly labeled "Navigate" button the rider has to tap on purpose.
   ============================================ */

const PoiModule = {
  /* Overpass mirrors, tried in order. Every one must hold the WHOLE world's map:
     overpass.osm.ch (Switzerland only) used to be last here, so whenever the first
     two were busy a gas search in Arizona came back "no stations". kumi.systems was
     renamed to private.coffee, so it was the same server listed twice. */
  ENDPOINTS: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
  ],

  // --- Categories (spec A3) ---
  CATS: [
    { id: 'fuel',       label: 'Gas',        icon: '⛽', filters: ['nwr["amenity"="fuel"]'] },
    { id: 'fast_food',  label: 'Fast Food',  icon: '🍟', filters: ['nwr["amenity"="fast_food"]'] },
    { id: 'restaurant', label: 'Sit-Down',   icon: '🍽', filters: ['nwr["amenity"="restaurant"]'] },
    { id: 'cafe',       label: 'Coffee',     icon: '☕', filters: ['nwr["amenity"="cafe"]'] },
    { id: 'hotel',      label: 'Hotel',      icon: '🛏', filters: ['nwr["tourism"~"^(hotel|motel)$"]'] },
    { id: 'campsite',   label: 'Campsite',   icon: '⛺', filters: ['nwr["tourism"~"^(camp_site|caravan_site)$"]'] },
    { id: 'mechanic',   label: 'Mechanic',   icon: '🔧', filters: ['nwr["shop"~"^(motorcycle|motorcycle_repair|car_repair|tyres)$"]', 'nwr["craft"="mechanic"]'] },
    { id: 'toilets',    label: 'Restroom',   icon: '🚻', filters: ['nwr["amenity"="toilets"]'] },
    { id: 'store',      label: 'Store',      icon: '🛒', filters: ['nwr["shop"~"^(convenience|supermarket)$"]'] },
    { id: 'viewpoint',  label: 'Scenic',     icon: '🏞', filters: ['nwr["tourism"="viewpoint"]'] },
    { id: 'attraction', label: 'Attractions', icon: '🎡', filters: ['nwr["tourism"~"^(attraction|museum|zoo|theme_park|gallery)$"]', 'nwr["historic"~"^(monument|memorial|castle|ruins|fort)$"]'] },
    { id: 'hospital',   label: 'Hospital',   icon: '🏥', filters: ['nwr["amenity"~"^(hospital|clinic)$"]'] },
  ],

  cat(id) { return this.CATS.find(c => c.id === id) || this.CATS[0]; },
  // --- Add Stop groups: five main choices, each with sub-choices. `all` adds an
  // "All" sub-choice that searches every sub-category in one request. Hospital is
  // deliberately not a group; it lives on the Emergency screen.
  GROUPS: [
    { id: 'gas',     label: 'Gas',           icon: '⛽', all: false, subs: ['fuel', 'toilets'] },
    { id: 'food',    label: 'Food',          icon: '🍽', all: true,  subs: ['fast_food', 'restaurant', 'cafe'] },
    { id: 'lodging', label: 'Lodging',       icon: '🛏', all: true,  subs: ['hotel', 'campsite'] },
    { id: 'store',   label: 'Store',         icon: '🛒', all: true,  subs: ['store', 'mechanic'] },
    { id: 'see',     label: 'Things to See', icon: '🏞', all: true,  subs: ['viewpoint', 'attraction'] },
  ],

  group(id) { return this.GROUPS.find(g => g.id === id) || this.GROUPS[0]; },

  // --- Search-by-kind: words a rider types into "Where to?" that mean "places of this
  // kind near me" rather than an address or a name. Whole-phrase matches only, so
  // "Gas City, Indiana" is still an address search.
  KINDS: [
    { re: /^(gas|gas stations?|fuel|petrol|filling stations?)$/, label: 'Gas', icon: '⛽', cats: ['fuel'] },
    { re: /^(restrooms?|bathrooms?|toilets?)$/, label: 'Restrooms', icon: '🚻', cats: ['toilets'] },
    { re: /^(food|eat|restaurants?|dinner|lunch|breakfast|places to eat)$/, label: 'Food', icon: '🍽', cats: ['fast_food', 'restaurant', 'cafe'] },
    { re: /^(fast food|burgers?|drive.?thr(u|ough))$/, label: 'Fast food', icon: '🍟', cats: ['fast_food'] },
    { re: /^(coffee|cafes?|espresso)$/, label: 'Coffee', icon: '☕', cats: ['cafe'] },
    { re: /^(hotels?|motels?|lodging|places to stay)$/, label: 'Lodging', icon: '🛏', cats: ['hotel'] },
    { re: /^(camping|campgrounds?|campsites?|rv parks?)$/, label: 'Camping', icon: '⛺', cats: ['campsite'] },
    { re: /^(mechanics?|repair|repair shops?|motorcycle (shop|repair)|bike shops?)$/, label: 'Repair', icon: '🔧', cats: ['mechanic'] },
    { re: /^(stores?|groceries|grocery|convenience( stores?)?|supermarkets?)$/, label: 'Stores', icon: '🛒', cats: ['store'] },
    { re: /^(scenic|viewpoints?|overlooks?|scenic (views?|stops?))$/, label: 'Scenic stops', icon: '🏞', cats: ['viewpoint'] },
    { re: /^(attractions?|museums?|things to (do|see)|sights?)$/, label: 'Things to see', icon: '🎡', cats: ['attraction', 'viewpoint'] },
    { re: /^(hospitals?|urgent care|emergency room)$/, label: 'Hospitals', icon: '🏥', cats: ['hospital'] },
  ],

  matchKind(q) {
    const s = String(q || '').toLowerCase().trim().replace(/\s+/g, ' ');
    return this.KINDS.find(k => k.re.test(s)) || null;
  },

  // A short business/brand query ("Circle K", "Shell", "Starbucks") should be
  // searched around the rider, not treated like a worldwide address lookup.
  looksLikePlaceName(q) {
    const s = String(q || '').trim();
    return s.length >= 3 && s.length <= 48 && /[a-z]/i.test(s) && !/[\d,@]/.test(s) && s.split(/\s+/).length <= 5;
  },

  /* ---------- Big map hotkeys ----------
     One tap from the map, no typing: each opens Add Stop on the right group and
     sub-choice. Along a planned route they search the route corridor instead. */
  HOTKEYS: [
    { id: 'gas',      label: 'Gas',      icon: '⛽', group: 'gas',     sub: 'fuel' },
    { id: 'food',     label: 'Food',     icon: '🍔', group: 'food',    sub: 'all' },
    { id: 'hotel',    label: 'Hotels',   icon: '🛏', group: 'lodging', sub: 'hotel' },
    { id: 'mechanic', label: 'Mechanic', icon: '🔧', group: 'store',   sub: 'mechanic' },
  ],

  hotkey(id) { return this.HOTKEYS.find(h => h.id === id) || null; },

  /* ---------- Search by business name ----------
     "mcdonalds", "Mc Donalds" and "McDonald's" should all find the McDonald's down
     the street. The address geocoder ranks by fame, not distance, so a chain name used
     to come back from across the country. This asks the map data directly for things
     whose name or brand matches, around the rider, nearest first. */
  normName(q) {
    return String(q || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
  },

  // Letters in order with any punctuation or spaces between them, starting a word.
  nameRegex(q) {
    const chars = this.normName(q);
    if (chars.length < 3) return null;
    return '(^|[^a-z0-9])' + chars.split('').join('[^a-z0-9]*');
  },

  buildNameQuery(re, lat, lon, radiusM, limit = 40) {
    const a = `(around:${Math.round(radiusM)},${lat.toFixed(5)},${lon.toFixed(5)})`;
    return `[out:json][timeout:25];(nwr["name"~"${re}",i]${a};nwr["brand"~"${re}",i]${a};);out center ${limit};`;
  },

  // 0 when the name or brand starts with what was typed, else 1. Used before distance.
  nameTier(poi, q) {
    const n = this.normName(q);
    return [poi.name, poi.brand].some(v => this.normName(v).startsWith(n)) ? 0 : 1;
  },

  // Widens 25 -> 75 miles. Returns [] (not an error) when nothing matches.
  async searchByName(q, lat, lon, radiiMi = [25, 75]) {
    const re = this.nameRegex(q);
    if (!re) return [];
    for (const r of radiiMi) {
      const els = await this.overpass(this.buildNameQuery(re, lat, lon, r * 1609.34));
      const seen = new Set();
      const out = [];
      els.forEach(el => {
        const poi = this.elToPoi(el, this.guessCat(el));
        if (!poi || seen.has(poi.id) || this.isBlocked(poi)) return;
        seen.add(poi.id);
        poi.distanceMi = Geo.distMi(lat, lon, poi.lat, poi.lon);
        poi.bearing = Geo.bearing(lat, lon, poi.lat, poi.lon);
        out.push(poi);
      });
      out.sort((a, b) => (this.nameTier(a, q) - this.nameTier(b, q)) || (a.distanceMi - b.distanceMi));
      if (out.length) return out.slice(0, 8);
    }
    return [];
  },

  // Current UI state
  activeCat: 'fuel',
  alongRoute: false,
  lastResults: [],
  markers: [],
  sheetPoi: null,

  /* ---------- Overpass ---------- */

  // One request, tried against each mirror in turn.
  async overpass(body, timeoutMs = 25000) {
    let lastErr;
    for (const url of this.ENDPOINTS) {
      try {
        const res = await Geo.fetchTimeout(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'data=' + encodeURIComponent(body),
        }, timeoutMs);
        if (!res.ok) throw new Error('Overpass ' + res.status);
        const json = await res.json();
        if (json.remark || !Array.isArray(json.elements)) throw new Error('Map data service could not complete the search');
        return json.elements;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('Overpass unavailable');
  },

  // around: [{lat,lon,radiusM}] — all bundled into ONE query to stay polite.
  buildAroundQuery(catIds, points, limit = 60) {
    const parts = [];
    catIds.forEach(id => {
      this.cat(id).filters.forEach(f => {
        points.forEach(p => {
          parts.push(`${f}(around:${Math.round(p.radiusM)},${p.lat.toFixed(5)},${p.lon.toFixed(5)});`);
        });
      });
    });
    return `[out:json][timeout:25];(${parts.join('')});out center ${limit};`;
  },

  elToPoi(el, catId) {
    const tags = el.tags || {};
    const lat = el.lat != null ? el.lat : (el.center && el.center.lat);
    const lon = el.lon != null ? el.lon : (el.center && el.center.lon);
    if (lat == null || lon == null) return null;
    return {
      id: el.type + '/' + el.id,
      cat: catId,
      name: tags.name || tags.brand || tags.operator || this.cat(catId).label,
      brand: tags.brand || tags.operator || '',
      lat, lon,
      tags,
      hours: tags.opening_hours || tags['opening_hours:signed'] || '',
      phone: tags.phone || tags['contact:phone'] || '',
      address: [tags['addr:housenumber'], tags['addr:street'], tags['addr:city'], tags['addr:state']]
        .filter(Boolean).join(' '),
    };
  },

  // Guess the category of an element from its tags (needed for multi-cat queries)
  guessCat(el) {
    const t = el.tags || {};
    for (const c of this.CATS) {
      for (const f of c.filters) {
        const m = f.match(/\["([a-z_:]+)"(?:~"\^?\(?([^")]+)\)?\$?"|="([^"]+)")\]/);
        if (!m) continue;
        const key = m[1], val = t[key];
        if (!val) continue;
        if (m[3] && val === m[3]) return c.id;
        if (m[2] && m[2].replace(/[()^$]/g, '').split('|').includes(val)) return c.id;
      }
    }
    return 'store';
  },

  /* ---------- Opening hours ----------
     OSM opening_hours is a whole grammar. This handles the shapes that
     actually show up on gas stations and restaurants, and returns
     "unknown" honestly rather than guessing when it can't parse. */
  parseHours(str, now = new Date()) {
    if (!str) return { state: 'unknown' };
    const s = str.toLowerCase().trim();
    if (s === '24/7' || s.includes('24/7') || s.includes('mo-su 00:00-24:00')) {
      return { state: 'open', always: true };
    }
    const dayKeys = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'];
    const nowMin = now.getHours() * 60 + now.getMinutes();

    // The hours listed for one weekday (0 = Sunday).
    const rulesFor = (idx) => {
      const today = dayKeys[idx];
      const appliesToday = (spec) => {
        if (!spec) return true;
        if (spec.includes('ph')) return false;
        const ranges = spec.split(',');
        for (const r of ranges) {
          const t = r.trim();
          const dash = t.match(/^(su|mo|tu|we|th|fr|sa)-(su|mo|tu|we|th|fr|sa)$/);
          if (dash) {
            let a = dayKeys.indexOf(dash[1]), b = dayKeys.indexOf(dash[2]);
            if (a <= b) { if (idx >= a && idx <= b) return true; }
            else { if (idx >= a || idx <= b) return true; }
          } else if (t === today) return true;
        }
        return false;
      };

      let sawTodayRule = false;
      // This day's hours. A later rule naming today replaces an earlier one
      // ("Mo-Su 09:00-17:00; Tu off" is closed on Tuesday), so read every rule
      // before deciding.
      let spans = [];
      for (const chunk of s.split(';')) {
        const c = chunk.trim().replace(/^ph\s*,\s*/, '');
        if (!c) continue;
        const dayPart = (c.match(/^((?:su|mo|tu|we|th|fr|sa)(?:-(?:su|mo|tu|we|th|fr|sa))?(?:,(?:su|mo|tu|we|th|fr|sa)(?:-(?:su|mo|tu|we|th|fr|sa))?)*)/) || [])[1];
        if (dayPart && !appliesToday(dayPart)) continue;
        // Plain "days then hours/off" only: "Su[1] off" (first Sunday) replaces nothing.
        const plain = !!dayPart && /^(?:,\s*ph)?:?\s+(?:\d|off\b|closed\b)/.test(c.slice(dayPart.length));
        if (/off|closed/.test(c) && dayPart) { sawTodayRule = true; if (plain) spans = []; continue; }
        const times = [...c.matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)];
        if (!times.length) continue;
        sawTodayRule = true;
        spans = plain ? times : spans.concat(times);
      }
      return { sawTodayRule, spans };
    };

    const minutes = (m) => {
      const open = (+m[1]) * 60 + (+m[2]);
      let close = (+m[3]) * 60 + (+m[4]);
      if (close <= open) close += 1440; // runs past midnight
      return { open, close };
    };

    // Still open from last night? That belongs to yesterday's hours, not today's.
    for (const m of rulesFor((now.getDay() + 6) % 7).spans) {
      const { close } = minutes(m);
      if (close > 1440 && nowMin + 1440 <= close) {
        return { state: 'open', minsToClose: close - 1440 - nowMin };
      }
    }

    const { sawTodayRule, spans } = rulesFor(now.getDay());
    let opensAt = null;
    for (const m of spans) {
      const { open, close } = minutes(m);
      if (nowMin >= open && nowMin <= close) {
        return { state: 'open', minsToClose: close - nowMin };
      }
      if (nowMin < open && (opensAt == null || open < opensAt)) opensAt = open;
    }
    if (!sawTodayRule) return { state: 'unknown' };
    return { state: 'closed', minsToOpen: opensAt != null ? opensAt - nowMin : null };
  },

  hoursBadge(poi) {
    const h = this.parseHours(poi.hours);
    if (h.state === 'open') {
      if (h.always) return { cls: 'poi-open', text: 'Open 24/7' };
      if (h.minsToClose != null && h.minsToClose <= 60) {
        return { cls: 'poi-soon', text: `Closing in ${h.minsToClose}m` };
      }
      return { cls: 'poi-open', text: 'Open now' };
    }
    if (h.state === 'closed') {
      if (h.minsToOpen != null && h.minsToOpen > 0 && h.minsToOpen <= 180) {
        return { cls: 'poi-soon', text: `Opens in ${h.minsToOpen}m` };
      }
      return { cls: 'poi-closed', text: 'Closed' };
    }
    // Gas stations very often have no hours mapped; say so instead of lying.
    return { cls: 'poi-unknown', text: poi.cat === 'fuel' ? 'Hours not listed' : 'Hours unknown' };
  },

  /* ---------- Preferences ---------- */
  prefKey(poi) { return (poi.brand || poi.name || '').toLowerCase().trim(); },

  isFavorite(poi) {
    const p = Storage.getPoiPrefs();
    const k = this.prefKey(poi);
    return p.favorites.some(f => k.includes(f));
  },

  isBlocked(poi) {
    const p = Storage.getPoiPrefs();
    const k = this.prefKey(poi);
    return p.blocked.some(f => f && k.includes(f));
  },

  toggleFavorite(poi) {
    const p = Storage.getPoiPrefs();
    const k = this.prefKey(poi);
    if (!k) return;
    if (p.favorites.includes(k)) p.favorites = p.favorites.filter(f => f !== k);
    else { p.favorites.push(k); p.blocked = p.blocked.filter(f => f !== k); }
    Storage.savePoiPrefs(p);
  },

  toggleBlocked(poi) {
    const p = Storage.getPoiPrefs();
    const k = this.prefKey(poi);
    if (!k) return;
    if (p.blocked.includes(k)) p.blocked = p.blocked.filter(f => f !== k);
    else { p.blocked.push(k); p.favorites = p.favorites.filter(f => f !== k); }
    Storage.savePoiPrefs(p);
  },

  /* ---------- Learned "usual" stops ----------
     Each time the rider adds a stop to a route or sets one as the destination, the
     brand is counted (on this device only). After USUAL_AT picks it becomes a "usual":
     ranked just below favorites and marked "Your usual". Riders can turn learning off,
     forget any one entry, or clear everything in Stop Preferences. */
  USUAL_AT: 3,
  LEARNED_MAX: 60,

  isGenericName(poi, key) { return !poi.brand && key === this.cat(poi.cat).label.toLowerCase(); },

  recordPick(poi) {
    const p = Storage.getPoiPrefs();
    const key = this.prefKey(poi);
    if (!p.learn || !key || this.isGenericName(poi, key)) return false;
    const old = p.learned[key] || { n: 0 };
    p.learned[key] = { n: old.n + 1, cat: poi.cat, name: poi.brand || poi.name, last: Date.now() };
    const keys = Object.keys(p.learned);
    if (keys.length > this.LEARNED_MAX) {
      keys.sort((a, b) => (p.learned[a].n - p.learned[b].n) || (p.learned[a].last - p.learned[b].last));
      keys.slice(0, keys.length - this.LEARNED_MAX).forEach(x => delete p.learned[x]);
    }
    Storage.savePoiPrefs(p);
    return true;
  },

  isUsual(poi) {
    const p = Storage.getPoiPrefs();
    if (!p.learn) return false;
    const e = p.learned[this.prefKey(poi)];
    return !!e && e.n >= this.USUAL_AT;
  },

  // 0 favorite, 1 usual, 2 everything else
  tier(poi) { return this.isFavorite(poi) ? 0 : this.isUsual(poi) ? 1 : 2; },
  // Favorites first, then usual stops, then distance. Blocked entries are dropped.
  rank(list) {
    return list
      .filter(p => !this.isBlocked(p))
      .sort((a, b) => {
        const fa = this.tier(a), fb = this.tier(b);
        if (fa !== fb) return fa - fb;
        const ka = a.routeMile != null ? a.routeMile : a.distanceMi;
        const kb = b.routeMile != null ? b.routeMile : b.distanceMi;
        return ka - kb;
      });
  },

  /* ---------- Searches ---------- */

  // Nearby search around a point.
  async searchNearby(catId, lat, lon, radiusMi = 10) {
    const ids = [].concat(catId); // one category id, or several searched together
    const els = await this.overpass(this.buildAroundQuery(ids, [{ lat, lon, radiusM: radiusMi * 1609.34 }], 60));
    const seen = new Set();
    const out = [];
    els.forEach(el => {
      const poi = this.elToPoi(el, ids.length > 1 ? this.guessCat(el) : ids[0]);
      if (!poi || seen.has(poi.id)) return;
      seen.add(poi.id);
      poi.distanceMi = Geo.distMi(lat, lon, poi.lat, poi.lon);
      poi.bearing = Geo.bearing(lat, lon, poi.lat, poi.lon);
      out.push(poi);
    });
    return this.rank(out);
  },

  /* Along-route corridor search (spec A3): sample the route every ~15 mi and
     query all sample points in a single Overpass request, then report each
     result's detour off the route and how far along the route it sits. */
  async searchAlongRoute(catId, coords, cum, corridorMi = 3, sampleEveryMi = 15) {
    const samples = Geo.sampleEvery(coords, cum, sampleEveryMi, 24);
    const points = samples.map(s => ({ lat: s.lat, lon: s.lon, radiusM: corridorMi * 1609.34 }));
    const ids = [].concat(catId);
    const els = await this.overpass(this.buildAroundQuery(ids, points, 120));
    const maxDetour = Storage.getPoiPrefs().maxDetourMi || 5;
    const seen = new Set();
    const out = [];
    els.forEach(el => {
      const poi = this.elToPoi(el, ids.length > 1 ? this.guessCat(el) : ids[0]);
      if (!poi || seen.has(poi.id)) return;
      seen.add(poi.id);
      const near = Geo.nearestOnPath(coords, cum, poi.lat, poi.lon, 3);
      poi.detourMi = near.distMi;
      poi.routeMile = near.mile;
      if (poi.detourMi > maxDetour) return;
      out.push(poi);
    });
    return this.rank(out);
  },

  /* ---------- Gas along a whole route, in ONE request ----------
     The fuel planner used to send a separate search (up to three, widening) for
     every stop, one after another. On a long ride that was a dozen requests in a
     row, the busy public server turned most of them away, and the plan said "no
     fuel for 735 mi". Now the route line itself goes to the map server once and it
     returns every station within the corridor. */
  FUEL_CORRIDOR_MI: 3,

  // A thinned copy of the route line, one point every `everyMi` (at most `max`).
  routeLine(coords, cum, everyMi = 2, max = 500) {
    return Geo.sampleEvery(coords, cum, everyMi, max);
  },

  buildCorridorQuery(catId, line, corridorMi, limit = 1500) {
    const pts = line.map(p => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`).join(',');
    const r = Math.round(corridorMi * 1609.34);
    const parts = this.cat(catId).filters.map(f => `${f}(around:${r},${pts});`).join('');
    return `[out:json][timeout:60];(${parts});out center ${limit};`;
  },

  /* Where a place sits along the route: check the thinned line first, then the
     real route points near that spot. Checking every route point for every
     station took seconds on a phone for a long ride. */
  placeOnRoute(coords, cum, line, lat, lon) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < line.length; i++) {
      const d = Geo.distMi(lat, lon, line[i].lat, line[i].lon);
      if (d < bd) { bd = d; bi = i; }
    }
    const lo = line[Math.max(0, bi - 1)], hi = line[Math.min(line.length - 1, bi + 1)];
    const from = Math.max(0, (lo && lo.idx != null ? lo.idx : 0) - 1);
    const to = Math.min(coords.length - 1, hi && hi.idx != null ? hi.idx : coords.length - 1);
    let best = { distMi: Infinity, mile: line[bi] ? line[bi].mile : 0 };
    for (let i = from; i <= to; i++) {
      const d = Geo.distMi(lat, lon, coords[i][0], coords[i][1]);
      if (d < best.distMi) best = { distMi: d, mile: cum[i] };
    }
    if (!isFinite(best.distMi)) best = { distMi: bd, mile: line[bi] ? line[bi].mile : 0 };
    return best;
  },

  // Every gas station within the corridor, each with its route mile and detour.
  async fuelAlongRoute(coords, cum, corridorMi = this.FUEL_CORRIDOR_MI) {
    const line = this.routeLine(coords, cum).map(p => Object.assign(p, {
      idx: Geo.pointAtMile(coords, cum, p.mile).idx,
    }));
    if (!line.length) return [];
    const els = await this.overpass(this.buildCorridorQuery('fuel', line, corridorMi), 60000);
    const seen = new Set();
    const out = [];
    els.forEach(el => {
      const poi = this.elToPoi(el, 'fuel');
      if (!poi || seen.has(poi.id) || this.isBlocked(poi)) return;
      seen.add(poi.id);
      const near = this.placeOnRoute(coords, cum, line, poi.lat, poi.lon);
      poi.detourMi = near.distMi;
      poi.routeMile = near.mile;
      out.push(poi);
    });
    return out.sort((a, b) => a.routeMile - b.routeMile);
  },

  /* Pick stops from the stations along the route. From the last fill-up, look for a
     station in the last stretch of the range (from 60% of it to the full range),
     favorites and usual stops first, then the smallest detour. If that stretch has
     none, take the farthest station still inside the range. If there is none at all,
     that is a real gap: report it and carry on from the next station. */
  pickFuelStops(stations, total, rangeMi) {
    const stops = [];
    const gaps = [];
    let at = 0;
    for (let guard = 0; guard < 200 && total - at > rangeMi; guard++) {
      const reach = at + rangeMi;
      const inRange = stations.filter(s => s.routeMile > at + 0.5 && s.routeMile <= reach);
      if (!inRange.length) {
        const next = stations.find(s => s.routeMile > reach);
        const to = next ? next.routeMile : total;
        gaps.push({ from: at, to, gapMi: to - at });
        stops.push({ targetMile: reach, chosen: null, candidates: [], searchRadiusMi: this.FUEL_CORRIDOR_MI });
        if (!next) break;
        stops.push(this.fuelStopFor(next.routeMile, [next], stations));
        at = next.routeMile;
        continue;
      }
      const late = inRange.filter(s => s.routeMile >= at + rangeMi * 0.6);
      const pool = late.length ? late : inRange;
      // In the late window, a much shorter detour wins; otherwise go farther (fewer stops).
      const ranked = pool.slice().sort((a, b) =>
        (this.tier(a) - this.tier(b)) ||
        (late.length ? (Math.round(a.detourMi * 2) - Math.round(b.detourMi * 2)) : 0) ||
        (b.routeMile - a.routeMile));
      stops.push(this.fuelStopFor(reach, ranked, stations));
      at = ranked[0].routeMile;
    }
    return { stops, gaps };
  },

  // A stop: the chosen station, then other stations within 10 route miles of it.
  fuelStopFor(targetMile, ranked, stations) {
    const chosen = ranked[0];
    const alts = stations
      .filter(s => s !== chosen && Math.abs(s.routeMile - chosen.routeMile) <= 10 && s.routeMile <= targetMile + 0.01)
      .sort((a, b) => (this.tier(a) - this.tier(b)) || (a.detourMi - b.detourMi));
    return { targetMile, chosen, candidates: [chosen, ...alts].slice(0, 8), searchRadiusMi: this.FUEL_CORRIDOR_MI };
  },

  /* Fuel candidates near one target point, widening 5 → 10 → 20 mi.
     Used by the fuel planner in route.js. */
  async fuelNear(lat, lon, coords, cum) {
    for (const r of [5, 10, 20]) {
      let els = [];
      try {
        els = await this.overpass(this.buildAroundQuery(['fuel'], [{ lat, lon, radiusM: r * 1609.34 }], 40));
      } catch (e) { throw e; }
      const list = [];
      els.forEach(el => {
        const poi = this.elToPoi(el, 'fuel');
        if (!poi) return;
        poi.distanceMi = Geo.distMi(lat, lon, poi.lat, poi.lon);
        if (coords) {
          const near = Geo.nearestOnPath(coords, cum, poi.lat, poi.lon, 3);
          poi.detourMi = near.distMi;
          poi.routeMile = near.mile;
        }
        list.push(poi);
      });
      const ranked = this.rank(list).sort((a, b) => (a.detourMi ?? a.distanceMi) - (b.detourMi ?? b.distanceMi));
      if (ranked.length) return { candidates: ranked, searchRadiusMi: r };
    }
    return { candidates: [], searchRadiusMi: 20 };
  },

  /* ---------- Map markers ---------- */
  showMarkers(list) {
    this.clearMarkers();
    if (!MapModule.map) return;
    list.slice(0, 60).forEach(poi => {
      const c = this.cat(poi.cat);
      const fav = this.isFavorite(poi);
      const icon = L.divIcon({
        className: 'poi-marker',
        html: `<div class="poi-pin${fav ? ' fav' : ''}">${c.icon}</div>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      });
      const m = L.marker([poi.lat, poi.lon], { icon }).addTo(MapModule.map);
      // Tapping a marker opens the in-app card. No external maps handoff.
      m.on('click', () => this.showCard(poi));
      this.markers.push(m);
    });
  },

  clearMarkers() {
    if (MapModule.map) this.markers.forEach(m => MapModule.map.removeLayer(m));
    this.markers = [];
  },

  /* ---------- List rendering ---------- */
  poiRowHtml(poi, idx) {
    const c = this.cat(poi.cat);
    const badge = this.hoursBadge(poi);
    const fav = this.isFavorite(poi);
    const dist = poi.detourMi != null
      ? `+${poi.detourMi.toFixed(1)} mi detour`
      : `${Geo.fmtMi(poi.distanceMi)} mi ${Geo.compass(poi.bearing || 0)}`;
    const mile = poi.routeMile != null ? `<span class="poi-mile">Mile ${Math.round(poi.routeMile)}</span>` : '';
    return `
      <button class="poi-row" data-poi-idx="${idx}">
        <span class="poi-row-icon">${c.icon}</span>
        <span class="poi-row-body">
          <span class="poi-row-name">${fav ? '<span class="poi-fav-dot">♥</span> ' : ''}${App.escapeHtml(poi.name)}${!fav && this.isUsual(poi) ? ' <span class="poi-usual">Your usual</span>' : ''}</span>
          <span class="poi-row-meta">
            <span>${dist}</span>
            ${mile}
            <span class="${badge.cls}">${badge.text}</span>
          </span>
        </span>
        <span class="poi-row-chevron">›</span>
      </button>`;
  },

  renderList(listEl, list, emptyMsg) {
    this.lastResults = list;
    if (!list.length) {
      listEl.innerHTML = `<div class="empty-state-container"><p class="empty-state">${App.escapeHtml(emptyMsg || 'Nothing found here. Try another category or a wider search.')}</p></div>`;
      return;
    }
    listEl.innerHTML = list.slice(0, 60).map((p, i) => this.poiRowHtml(p, i)).join('');
    listEl.querySelectorAll('.poi-row').forEach(btn => {
      btn.addEventListener('click', () => {
        const poi = this.lastResults[+btn.dataset.poiIdx];
        if (poi) this.showCard(poi);
      });
    });
  },

  /* ---------- In-app POI card (spec A4) ----------
     This replaces the old behaviour where tapping a stop threw the rider out
     to Google Maps. The ONLY external handoff left is the Navigate button. */
  showCard(poi) {
    this.sheetPoi = poi;
    const sheet = document.getElementById('poiSheet');
    const body = document.getElementById('poiSheetBody');
    const c = this.cat(poi.cat);
    const badge = this.hoursBadge(poi);
    const t = poi.tags || {};

    const here = MapModule.currentLocation;
    const distLine = here
      ? `${Geo.fmtMi(Geo.distMi(here.lat, here.lon, poi.lat, poi.lon))} mi ${Geo.compass(Geo.bearing(here.lat, here.lon, poi.lat, poi.lon))} of you`
      : 'Distance unavailable — no GPS fix';

    const facts = [];
    if (t.brand) facts.push(['Brand', t.brand]);
    if (t['fuel:diesel']) facts.push(['Diesel', t['fuel:diesel'] === 'yes' ? 'Yes' : 'No']);
    if (t['fuel:octane_91'] || t['fuel:octane_92'] || t['fuel:octane_93']) facts.push(['Premium', 'Yes']);
    if (t.internet_access) facts.push(['Wi-Fi', t.internet_access === 'wlan' ? 'Yes' : t.internet_access]);
    if (t.outdoor_seating) facts.push(['Outdoor seating', t.outdoor_seating]);
    if (t.drive_through) facts.push(['Drive-through', t.drive_through]);
    if (t.wheelchair) facts.push(['Wheelchair', t.wheelchair]);
    if (t.cuisine) facts.push(['Cuisine', t.cuisine.replace(/;/g, ', ')]);
    if (t.stars) facts.push(['Star rating', t.stars + ' star' + (t.stars === '1' ? '' : 's')]);
    if (t.tents || t.caravans) facts.push(['Sites', [t.tents ? 'tents' : '', t.caravans ? 'RV' : ''].filter(Boolean).join(', ')]);
    if (t.shower) facts.push(['Showers', t.shower]);
    if (t.compressed_air) facts.push(['Air pump', t.compressed_air]);

    const fav = this.isFavorite(poi);
    const blocked = this.isBlocked(poi);

    body.innerHTML = `
      <div class="poi-card-head">
        <div class="poi-card-icon">${c.icon}</div>
        <div class="poi-card-titles">
          <div class="poi-card-name">${App.escapeHtml(poi.name)}</div>
          <div class="poi-card-sub">${App.escapeHtml(c.label)} · <span class="${badge.cls}">${badge.text}</span></div>
        </div>
      </div>

      <div class="poi-card-lines">
        ${this.isUsual(poi) && !fav ? '<div class="poi-card-line poi-card-usual">You usually stop here. Tap Favorite to keep it at the top.</div>' : ''}
        <div class="poi-card-line">${App.escapeHtml(distLine)}</div>
        ${poi.detourMi != null ? `<div class="poi-card-line">+${poi.detourMi.toFixed(1)} mi detour off your route${poi.routeMile != null ? ` · mile ${Math.round(poi.routeMile)}` : ''}</div>` : ''}
        ${poi.address ? `<div class="poi-card-line">${App.escapeHtml(poi.address)}</div>` : ''}
        ${poi.hours ? `<div class="poi-card-line poi-card-hours">${App.escapeHtml(poi.hours)}</div>` : ''}
      </div>

      ${facts.length ? `<div class="poi-facts">${facts.map(([k, v]) =>
        `<div class="poi-fact"><span class="poi-fact-k">${App.escapeHtml(k)}</span><span class="poi-fact-v">${App.escapeHtml(String(v))}</span></div>`).join('')}</div>` : ''}

      ${this.phoneList(poi.phone).map(p => `<a class="btn-secondary btn-large poi-btn" href="tel:${App.escapeHtml(p.dial)}">Call ${App.escapeHtml(p.label)}</a>`).join('')}

      <div class="poi-actions">
        <button class="btn-primary poi-btn" id="poiAddRoute">Add to Route</button>
        <button class="btn-secondary poi-btn" id="poiSetDest">Set as Destination</button>
        <button class="btn-secondary poi-btn${fav ? ' poi-btn-on' : ''}" id="poiFav">${fav ? '♥ Favorited' : '♡ Favorite'}</button>
        <button class="btn-secondary poi-btn${blocked ? ' poi-btn-off' : ''}" id="poiBlock">${blocked ? '⃠ Blocked' : 'Block'}</button>
      </div>

      <button class="btn-secondary poi-btn poi-nav-btn" id="poiNavigate">
        Navigate — opens outside The Ride
      </button>
      <p class="poi-nav-note">Everything above stays in the app. Only this button hands you off to your phone's maps app.</p>
    `;

    sheet.classList.add('active');

    document.getElementById('poiAddRoute').addEventListener('click', () => {
      this.recordPick(poi);
      RouteModule.addWaypointFromPoi(poi);
      this.hideCard();
    });
    document.getElementById('poiSetDest').addEventListener('click', () => {
      this.recordPick(poi);
      RouteModule.setDestinationFromPoi(poi);
      this.hideCard();
    });
    document.getElementById('poiFav').addEventListener('click', () => {
      this.toggleFavorite(poi); this.showCard(poi); this.refreshOpenList();
    });
    document.getElementById('poiBlock').addEventListener('click', () => {
      this.toggleBlocked(poi); this.showCard(poi); this.refreshOpenList();
    });
    document.getElementById('poiNavigate').addEventListener('click', () => {
      MapModule.navigateTo(poi.lat, poi.lon);
    });
  },

  // Map listings often hold several numbers in one field ("a; b"). Each gets its own
  // Call button; one link built from the whole field cannot be dialed reliably.
  phoneList(raw) {
    const out = [];
    String(raw || '').split(/[;,]|\s+\/\s+|\s+or\s+/i).forEach(part => {
      const label = part.trim();
      // An extension is shown but not dialed: its digits would corrupt the number.
      const main = label.replace(/\s*(?:ext\.?|extension|x)\s*\d+$/i, '');
      const digits = main.replace(/\D/g, '');
      if (digits.length < 3) return;
      // Letter numbers (1-800-FLOWERS) stay as written so no letters are lost.
      const dial = /[a-z]/i.test(main) ? main : (main.startsWith('+') ? '+' : '') + digits;
      if (!out.some(p => p.dial === dial)) out.push({ label, dial });
    });
    return out.slice(0, 3);
  },

  hideCard() {
    document.getElementById('poiSheet').classList.remove('active');
    this.sheetPoi = null;
  },

  /* Store the full result set, then render it through the "Open Now" filter.
     Keeping the unfiltered set means toggling Open Now costs nothing — no
     second network call. */
  display(listEl, list, emptyMsg) {
    this.allResults = list;
    this.lastEmptyMsg = emptyMsg;
    this.lastListEl = listEl;
    const openOnly = (document.getElementById('openNowToggle') || {}).checked;
    const shown = openOnly
      ? list.filter(p => {
          const st = this.parseHours(p.hours, new Date()).state;
          return st !== 'closed';
        })
      : list;
    const msg = openOnly && list.length && !shown.length
      ? `All ${list.length} of these are closed right now. Switch off "Open Now Only" to see them anyway.`
      : emptyMsg;
    this.renderList(listEl, shown, msg);
  },

  refreshOpenList() {
    const listEl = this.lastListEl || document.getElementById('stopsList');
    if (listEl && this.allResults && document.getElementById('overlay-addstop').classList.contains('active')) {
      this.display(listEl, this.allResults, this.lastEmptyMsg);
    }
  },
};
