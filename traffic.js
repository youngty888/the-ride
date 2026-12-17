/* =============================================================
   TRAFFIC — live road closures, crashes and roadwork on a planned route
   Source: AZ511 (ADOT), through the shop server's traffic-events function,
   which keeps the AZ511 key off this public site. Arizona only.
   Replaces the old crash-history list in Plan a Ride: riders want what is
   happening on the road now, not crashes from years ago.
   ============================================================= */

const TrafficModule = {
  CORRIDOR_MI: 0.3,        // an event counts if it sits this close to the route line (on the road, not a side street)
  CACHE_MS: 3 * 60 * 1000, // the server caches 2 min; don't ask more often than this
  MAX_SHOWN: 15,

  feed: null,      // { configured, events, fetchedAt } from the server
  feedAt: 0,       // when we fetched it (ms)
  hits: [],        // events on the current route, sorted by route mile
  state: 'idle',   // idle | loading | ok | off | failed
  token: 0,        // a newer route load wins over a late answer for an old one

  endpoint() {
    const c = (typeof window !== 'undefined' && window.SICC_RIDE_SUPABASE) || null;
    return c && c.url ? { url: `${c.url}/functions/v1/traffic-events`, key: c.anonKey } : null;
  },

  async fetchFeed(force) {
    if (!force && this.feed && Date.now() - this.feedAt < this.CACHE_MS) return this.feed;
    const ep = this.endpoint();
    if (!ep) throw new Error('backend not configured');
    const headers = ep.key ? { apikey: ep.key, Authorization: `Bearer ${ep.key}` } : {};
    const feed = await Geo.fetchJson(ep.url, { headers }, 15000);
    if (!feed || typeof feed !== 'object') throw new Error('bad answer');
    this.feed = feed;
    this.feedAt = Date.now();
    return feed;
  },

  // Every point we know for an event: its main spot, its far end, and the
  // road segment it covers when AZ511 sends one.
  eventPoints(ev) {
    const pts = [];
    if (Number.isFinite(ev.lat) && Number.isFinite(ev.lon)) pts.push([ev.lat, ev.lon]);
    if (Number.isFinite(ev.lat2) && Number.isFinite(ev.lon2)) pts.push([ev.lat2, ev.lon2]);
    if (ev.polyline) {
      try {
        const line = Geo.decodePolyline(ev.polyline);
        const step = Math.max(1, Math.floor(line.length / 20));
        for (let i = 0; i < line.length; i += step) pts.push(line[i]);
        if (line.length) pts.push(line[line.length - 1]);
      } catch (e) { /* a bad polyline still leaves the main point */ }
    }
    return pts;
  },

  // Distance from a point to the route line, measured to each segment rather
  // than each vertex: a straight interstate can go miles between vertices.
  nearestOnLine(coords, cum, lat, lon) {
    const kx = 69.17 * Math.cos(lat * Math.PI / 180), ky = 69.0; // miles per degree
    let best = { distMi: Infinity, mile: 0 };
    for (let i = 1; i < coords.length; i++) {
      const ax = (coords[i - 1][1] - lon) * kx, ay = (coords[i - 1][0] - lat) * ky;
      const bx = (coords[i][1] - lon) * kx, by = (coords[i][0] - lat) * ky;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const px = ax + t * dx, py = ay + t * dy;
      const d = Math.sqrt(px * px + py * py);
      if (d < best.distMi) best = { distMi: d, mile: cum[i - 1] + t * (cum[i] - cum[i - 1]) };
    }
    return best;
  },

  // Pure: events within CORRIDOR_MI of the route, each with routeMile, sorted.
  matchRoute(route, events) {
    if (!route || !route.coords || route.coords.length < 2 || !Array.isArray(events)) return [];
    const coords = route.coords;
    const cum = route.cum || Geo.cumulative(coords);
    const total = cum[cum.length - 1];
    // Cheap box test first so a statewide feed doesn't scan every vertex.
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const [la, lo] of coords) {
      if (la < minLat) minLat = la; if (la > maxLat) maxLat = la;
      if (lo < minLon) minLon = lo; if (lo > maxLon) maxLon = lo;
    }
    const pad = this.CORRIDOR_MI / 60 + 0.01;
    const out = [];
    for (const ev of events) {
      let best = null;
      for (const [la, lo] of this.eventPoints(ev)) {
        if (la < minLat - pad || la > maxLat + pad || lo < minLon - pad * 1.3 || lo > maxLon + pad * 1.3) continue;
        const near = this.nearestOnLine(coords, cum, la, lo);
        if (near.distMi <= this.CORRIDOR_MI && (!best || near.mile < best.mile)) best = near;
      }
      if (best) out.push({ ...ev, routeMile: Math.min(total, best.mile), offMi: best.distMi });
    }
    // Closures first only when at the same spot; otherwise in the order you reach them.
    return out.sort((a, b) => a.routeMile - b.routeMile || (b.fullClosure ? 1 : 0) - (a.fullClosure ? 1 : 0));
  },

  async loadForRoute(route, force) {
    const t = ++this.token;
    this.state = 'loading';
    this.hits = [];
    this.render();
    try {
      const feed = await this.fetchFeed(force);
      if (t !== this.token) return;
      if (feed.configured === false) { this.state = 'off'; this.render(); return; }
      if (!Array.isArray(feed.events)) throw new Error('no events');
      this.hits = this.matchRoute(route, feed.events);
      this.state = 'ok';
    } catch (e) {
      if (t !== this.token) return;
      this.state = 'failed';
    }
    this.render();
  },

  kind(ev) {
    if (ev.fullClosure) return { label: 'Road closed', cls: 'tr-closed' };
    const t = (ev.type || '').toLowerCase();
    if (t === 'closures') return { label: 'Closure', cls: 'tr-closed' };
    if (t === 'accidentsandincidents') return { label: 'Crash or incident', cls: 'tr-incident' };
    if (t === 'roadwork') return { label: 'Roadwork', cls: 'tr-work' };
    return { label: ev.subType || 'Traffic event', cls: 'tr-work' };
  },

  ago(unix) {
    if (!Number.isFinite(unix)) return '';
    const min = Math.round((Date.now() / 1000 - unix) / 60);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const h = Math.round(min / 60);
    if (h < 48) return `${h} hr ago`;
    return `${Math.round(h / 24)} days ago`;
  },

  sectionHtml(route) {
    const esc = s => App.escapeHtml(String(s || ''));
    const lemmon = (typeof HazardModule !== 'undefined' && HazardModule.lemmonHtml) ? HazardModule.lemmonHtml(route) : '';
    const title = '<h3 class="plan-section-title">Live Traffic &amp; Road Closures</h3>';
    const attr = '<p class="plan-section-note plan-attribution">Arizona events from <a href="https://az511.com" target="_blank" rel="noopener">AZ511 (ADOT)</a>. Outside Arizona is not covered yet.</p>';
    let body;
    if (this.state === 'loading' || this.state === 'idle') {
      body = '<p class="plan-section-note">Checking closures, crashes and roadwork on this route…</p>';
    } else if (this.state === 'off') {
      body = '<p class="plan-section-note">Live traffic isn\'t switched on yet. Check <a href="https://az511.com" target="_blank" rel="noopener">az511.com</a> before you leave.</p>';
    } else if (this.state === 'failed') {
      body = `<div class="err-box">Couldn't get live traffic right now, so this does not mean the road is clear. <button type="button" class="btn-secondary" id="trRetry">Retry</button></div>`;
    } else if (!this.hits.length) {
      body = `<p class="plan-section-note">No closures, crashes or roadwork reported on the Arizona part of this route right now.</p>`;
    } else {
      const closed = this.hits.filter(h => this.kind(h).cls === 'tr-closed').length;
      body = `<p class="plan-section-note"><strong>${this.hits.length} report${this.hits.length === 1 ? '' : 's'}</strong> on this route${closed ? `, ${closed} closure${closed === 1 ? '' : 's'}` : ''}.</p>
        <div class="tr-list">
          ${this.hits.slice(0, this.MAX_SHOWN).map(h => {
            const k = this.kind(h);
            const when = this.ago(h.updated || h.reported);
            return `<div class="tr-row ${k.cls}">
              <div class="tr-head"><span class="tr-kind">${esc(k.label)}</span> <span class="tr-mile">Mile ${Math.round(h.routeMile)}</span></div>
              <div class="tr-road">${esc(h.road)}${h.direction ? ' · ' + esc(h.direction) : ''}</div>
              ${h.description ? `<div class="tr-desc">${esc(h.description)}</div>` : ''}
              ${h.lanes ? `<div class="tr-meta">Lanes: ${esc(h.lanes)}</div>` : ''}
              ${h.detour ? `<div class="tr-meta">Detour: ${esc(h.detour)}</div>` : ''}
              ${when ? `<div class="tr-meta">Updated ${esc(when)}</div>` : ''}
            </div>`;
          }).join('')}
        </div>
        ${this.hits.length > this.MAX_SHOWN ? `<p class="plan-section-note">+ ${this.hits.length - this.MAX_SHOWN} more further along.</p>` : ''}`;
    }
    const refresh = this.state === 'ok' ? '<button type="button" class="btn-secondary" id="trRefresh">Refresh</button>' : '';
    return lemmon + title + body + refresh + attr;
  },

  render() {
    const el = typeof document !== 'undefined' && document.getElementById('trafficSection');
    if (!el) return;
    const route = RouteModule.activeRoute();
    el.innerHTML = this.sectionHtml(route);
    ['trRetry', 'trRefresh'].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', () => this.loadForRoute(RouteModule.activeRoute(), true));
    });
  }
};
