/* ============================================
   The Ride — Data Storage Layer
   Persistence with in-memory fallback for sandboxed iframes
   ============================================ */

// In-memory storage fallback (for sandboxed preview iframes)
const _memStore = {};

function getStorage() {
  try {
    const w = window;
    const ls = w['loc' + 'al' + 'Storage'];
    if (ls) {
      ls.setItem('__t__', '__t__');
      ls.removeItem('__t__');
      return ls;
    }
  } catch (e) {}
  return null;
}

const _ls = getStorage();

function getAccountId() {
  try {
    const session = JSON.parse(RideSessionStore.getItem('sicc-ride-auth-session'));
    if (session?.user?.id) return session.user.id;
    const payload = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.sub || '';
  } catch {
    return '';
  }
}

function accountKey(key) {
  const accountId = getAccountId();
  return accountId ? `${key}:${accountId}` : key;
}

function migrateLegacyValue(key, scopedKey) {
  if (!_ls || key === scopedKey || _ls.getItem(scopedKey)) return;
  const accountId = getAccountId();
  const ownerKey = 'rideflow_legacy_owner';
  const owner = _ls.getItem(ownerKey);
  if (!owner && _ls.getItem(key)) _ls.setItem(ownerKey, accountId);
  if (_ls.getItem(ownerKey) === accountId && _ls.getItem(key)) {
    _ls.setItem(scopedKey, _ls.getItem(key));
  }
}

const Storage = {
  // --- Keys ---
  KEYS: {
    PROFILE: 'rideflow_profile',
    BIKES: 'rideflow_bikes',
    RIDES: 'rideflow_rides',
    RIDES_DELETED: 'rideflow_rides_deleted', // synced rides deleted locally, awaiting cloud delete
    PACKS: 'rideflow_packs',
    POSTS: 'rideflow_posts',
    RATINGS: 'rideflow_ratings',
    EVENTS: 'rideflow_events',
    SETTINGS: 'rideflow_settings',
    // --- Phase 1 / 2 additions (same rideflow_ prefix) ---
    ROUTES: 'rideflow_routes',            // saved routes
    ROUTES_DELETED: 'rideflow_routes_deleted', // saved routes deleted locally, awaiting cloud delete
    ROUTES_SYNCED: 'rideflow_routes_synced',   // {routeId: updatedAt} this device has synced (see routes-sync.js)
    TRIP_REVIEWS: 'rideflow_trip_reviews',// ratings/comments on recommended trips
    POI_PREFS: 'rideflow_poi_prefs',      // favorite / blocked brands, categories, max detour
    GEOCACHE: 'rideflow_geocache',        // Nominatim result cache
    WEATHER_CACHE: 'rideflow_weather_cache',
    HAZARD_REPORTS: 'rideflow_hazard_reports',
    HAZARD_OUTBOX: 'rideflow_hazard_outbox', // stub sync queue, see alerts.js
    RIDE_SETTINGS: 'rideflow_ride_settings', // battery saver, refresh interval, wake lock
    CART: 'rideflow_shop_cart',
    INSTALL_REQUESTS: 'rideflow_install_requests',
  },

  // Today's date on this device as YYYY-MM-DD. toISOString() alone gives the UTC
  // date, which in Arizona is already tomorrow from 5 pm on.
  today(now = new Date()) {
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  },

  // --- Generic ---
  get(key, defaultValue = null) {
    try {
      const scopedKey = accountKey(key);
      migrateLegacyValue(key, scopedKey);
      const data = _ls ? _ls.getItem(scopedKey) : _memStore[scopedKey];
      return data ? JSON.parse(data) : defaultValue;
    } catch (e) {
      console.error('Storage.get error:', e);
      const scopedKey = accountKey(key);
      return _memStore[scopedKey] ? JSON.parse(_memStore[scopedKey]) : defaultValue;
    }
  },

  set(key, value) {
    try {
      const scopedKey = accountKey(key);
      const str = JSON.stringify(value);
      if (_ls) _ls.setItem(scopedKey, str);
      else _memStore[scopedKey] = str;
      if (key === this.KEYS.PROFILE || key === this.KEYS.BIKES) {
        if (typeof RiderCloud !== 'undefined') RiderCloud.changed();
      }
      if (key === this.KEYS.RIDES) {
        if (typeof RidesCloud !== 'undefined') RidesCloud.changed();
      }
      if (key === this.KEYS.ROUTES || key === this.KEYS.ROUTES_DELETED) {
        if (typeof RoutesCloud !== 'undefined') RoutesCloud.changed();
      }
      if (key === this.KEYS.POI_PREFS) {
        if (typeof PrefsCloud !== 'undefined') PrefsCloud.changed();
      }
      return true;
    } catch (e) {
      console.error('Storage.set error:', e);
      _memStore[accountKey(key)] = JSON.stringify(value);
      if (typeof RiderCloud !== 'undefined') RiderCloud.status('Device storage is full. This change is not saved; free space and try again.');
      return false;
    }
  },

  remove(key) {
    const scopedKey = accountKey(key);
    if (_ls) _ls.removeItem(scopedKey);
    else delete _memStore[scopedKey];
  },

  // --- Profile ---
  getProfile() {
    return this.get(this.KEYS.PROFILE, {
      name: 'Rider',
      level: 'Novice',
      gasInterval: 100,
      region: '',
      bio: '',
      emergencyContacts: [],
      totalMiles: 0,
      packsRidden: 0,
      packsLed: 0,
      profilePic: null,
      createdAt: Date.now(),
    });
  },

  saveProfile(profile) {
    return this.set(this.KEYS.PROFILE, profile);
  },

  // --- Bikes ---
  getBikes() {
    return this.get(this.KEYS.BIKES, []);
  },

  getBike(id) {
    return this.getBikes().find(b => b.id === id);
  },

  saveBike(bike) {
    const bikes = this.getBikes();
    const idx = bikes.findIndex(b => b.id === bike.id);
    if (idx >= 0) {
      bikes[idx] = bike;
    } else {
      bikes.push(bike);
    }
    return this.set(this.KEYS.BIKES, bikes);
  },

  deleteBike(id) {
    const bikes = this.getBikes().filter(b => b.id !== id);
    return this.set(this.KEYS.BIKES, bikes);
  },

  // --- Rides ---
  getRides() {
    return this.get(this.KEYS.RIDES, []);
  },

  saveRide(ride) {
    const rides = this.getRides();
    rides.unshift(ride);
    return this.set(this.KEYS.RIDES, rides);
  },

  deleteRide(id) {
    const ride = this.getRides().find(r => r.id === id);
    // A synced ride also exists in the cloud: remember the delete so RidesCloud can
    // send it (and so pull() does not bring the ride back).
    if (ride?.synced) {
      const deleted = this.get(this.KEYS.RIDES_DELETED, []);
      if (!deleted.includes(id)) this.set(this.KEYS.RIDES_DELETED, [...deleted, id]);
    }
    const rides = this.getRides().filter(r => r.id !== id);
    return this.set(this.KEYS.RIDES, rides);
  },

  // --- Packs ---
  getPacks() {
    return this.get(this.KEYS.PACKS, []);
  },

  getPack(id) {
    return this.getPacks().find(p => p.id === id);
  },

  savePack(pack) {
    const packs = this.getPacks();
    const idx = packs.findIndex(p => p.id === pack.id);
    if (idx >= 0) {
      packs[idx] = pack;
    } else {
      packs.push(pack);
    }
    return this.set(this.KEYS.PACKS, packs);
  },

  deletePack(id) {
    const packs = this.getPacks().filter(p => p.id !== id);
    return this.set(this.KEYS.PACKS, packs);
  },

  // --- Blog Posts ---
  getPosts() {
    return this.get(this.KEYS.POSTS, []);
  },

  savePost(post) {
    const posts = this.getPosts();
    posts.unshift(post);
    return this.set(this.KEYS.POSTS, posts);
  },

  deletePost(id) {
    const posts = this.getPosts().filter(p => p.id !== id);
    return this.set(this.KEYS.POSTS, posts);
  },

  // --- Pack Ratings ---
  getRatings() {
    return this.get(this.KEYS.RATINGS, []);
  },

  getRatingsForRider(riderName) {
    return this.getRatings().filter(r => r.riderName === riderName);
  },

  saveRating(rating) {
    const ratings = this.getRatings();
    ratings.unshift(rating);
    return this.set(this.KEYS.RATINGS, ratings);
  },

  // --- Events ---
  getEvents() {
    return this.get(this.KEYS.EVENTS, []);
  },

  saveEvent(event) {
    const events = this.getEvents();
    events.push(event);
    return this.set(this.KEYS.EVENTS, events);
  },

  // --- Saved Routes (Phase 1) ---
  getRoutes() {
    return this.get(this.KEYS.ROUTES, []);
  },

  getRoute(id) {
    return this.getRoutes().find(r => r.id === id);
  },

  saveRoute(route) {
    route.updatedAt = Date.now(); // RoutesCloud: newest edit wins across devices
    const routes = this.getRoutes();
    const idx = routes.findIndex(r => r.id === route.id);
    if (idx >= 0) routes[idx] = route;
    else routes.unshift(route);
    return this.set(this.KEYS.ROUTES, routes);
  },

  deleteRoute(id) {
    // Queue the cloud delete (a no-op if the route never synced); pull skips these ids.
    const deleted = this.get(this.KEYS.ROUTES_DELETED, []);
    if (!deleted.includes(id)) this.set(this.KEYS.ROUTES_DELETED, [...deleted, id]);
    return this.set(this.KEYS.ROUTES, this.getRoutes().filter(r => r.id !== id));
  },

  // --- Trip library reviews ---
  getTripReviews(tripId) {
    const all = this.get(this.KEYS.TRIP_REVIEWS, {});
    return tripId ? (all[tripId] || []) : all;
  },

  saveTripReview(tripId, review) {
    const all = this.get(this.KEYS.TRIP_REVIEWS, {});
    if (!all[tripId]) all[tripId] = [];
    all[tripId].unshift(review);
    return this.set(this.KEYS.TRIP_REVIEWS, all);
  },

  // --- POI preferences ---
  getPoiPrefs() {
    // Defaults first so prefs saved by an older version pick up the newer fields.
    return {
      favorites: [],       // lowercase brand/name fragments to rank first
      blocked: [],         // lowercase brand/name fragments to hide
      preferredCats: [],   // category ids shown by default in along-route mode
      maxDetourMi: 5,
      startGroup: 'gas',   // which Add Stop group opens first
      learn: true,         // learn usual stops from the stops the rider picks
      learned: {},         // {brand key: {n, cat, name, last}} counts, kept on this device
      ...this.get(this.KEYS.POI_PREFS, {}),
    };
  },

  savePoiPrefs(prefs) {
    prefs.updatedAt = Date.now(); // PrefsCloud: newest edit wins across devices
    return this.set(this.KEYS.POI_PREFS, prefs);
  },

  // --- Hazard reports (rider-reported, single device for now) ---
  getHazardReports() {
    return this.get(this.KEYS.HAZARD_REPORTS, []);
  },

  saveHazardReport(report) {
    const reports = this.getHazardReports();
    reports.unshift(report);
    return this.set(this.KEYS.HAZARD_REPORTS, reports);
  },

  setHazardReports(reports) {
    return this.set(this.KEYS.HAZARD_REPORTS, reports);
  },

  // --- Ride / battery settings ---
  getRideSettings() {
    return this.get(this.KEYS.RIDE_SETTINGS, {
      batterySaver: false,     // user-visible toggle
      refreshIntervalMin: 0,   // 0 = off (default). 5 or 15 allowed.
      wakeLock: false,         // off by default — biggest battery cost
      voiceAlerts: true,
      reserveFactor: 0.80,     // fuel reserve, 0.65 - 0.90
    });
  },

  saveRideSettings(s) {
    return this.set(this.KEYS.RIDE_SETTINGS, s);
  },

  getCart() {
    return this.get(this.KEYS.CART, []);
  },

  saveCart(cart) {
    return this.set(this.KEYS.CART, cart);
  },

  saveInstallRequest(request) {
    const requests = this.get(this.KEYS.INSTALL_REQUESTS, []);
    requests.unshift(request);
    return this.set(this.KEYS.INSTALL_REQUESTS, requests);
  },

  // --- Utility ---
  genId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
  },

  // --- Leaderboard (mock for prototype) ---
  getLeaderboard(scope = 'local') {
    const profile = this.getProfile();

    const localRiders = [
      { name: 'Jake "Roadrunner" M.', miles: 28400, level: 'Demon', region: 'Tucson, AZ' },
      { name: 'Sarah K.', miles: 19800, level: 'Expert', region: 'Tucson, AZ' },
      { name: profile.name || 'You', miles: profile.totalMiles || 0, level: profile.level, region: profile.region || 'Tucson, AZ', isYou: true },
      { name: 'Big Mike', miles: 8200, level: 'Novice', region: 'Tucson, AZ' },
      { name: 'Dallas T.', miles: 5600, level: 'Novice', region: 'Tucson, AZ' },
    ];

    const regionalRiders = [
      { name: 'Phoenix Mitch', miles: 45200, level: 'Demon', region: 'Phoenix, AZ' },
      { name: 'Flagstaff Frank', miles: 38100, level: 'Expert', region: 'Flagstaff, AZ' },
      { name: 'Jake "Roadrunner" M.', miles: 28400, level: 'Demon', region: 'Tucson, AZ' },
      { name: profile.name || 'You', miles: profile.totalMiles || 0, level: profile.level, region: profile.region || 'Tucson, AZ', isYou: true },
      { name: 'Prescott Paul', miles: 22100, level: 'Expert', region: 'Prescott, AZ' },
    ];

    const nationalRiders = [
      { name: 'Highway Hank (TX)', miles: 89400, level: 'Demon', region: 'Dallas, TX' },
      { name: 'Denver Dean (CO)', miles: 76200, level: 'Demon', region: 'Denver, CO' },
      { name: 'Pacific Pat (CA)', miles: 71800, level: 'Demon', region: 'San Diego, CA' },
      { name: 'Phoenix Mitch (AZ)', miles: 45200, level: 'Demon', region: 'Phoenix, AZ' },
      { name: profile.name || 'You', miles: profile.totalMiles || 0, level: profile.level, region: profile.region || 'Tucson, AZ', isYou: true },
    ];

    const data = { local: localRiders, regional: regionalRiders, national: nationalRiders };
    return data[scope] || localRiders;
  },
};
