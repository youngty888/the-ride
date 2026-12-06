/* ============================================
   RideFlow — Map Module
   Leaflet + OpenStreetMap + GPS + Overpass API
   ============================================ */

const MapModule = {
  map: null,
  userMarker: null,
  userCircle: null,
  stopMarkers: [],
  watchId: null,
  currentLocation: null,
  isTracking: false,
  rideStartTime: null,
  rideDistance: 0,
  lastPosition: null,
  speed: 0,
  lastHeading: null,
  paused: false,          // set by AlertsModule on Page Visibility change
  navigating: false,      // high-accuracy GPS only while true
  ridePath: null,
  ridePathCoords: [],
  followUser: true,
  guidanceRoute: null,
  guidanceManeuvers: [],
  guidanceSpoken: null,
  activeBikeId: null,
  activeBikeName: '',
  bikeStartMileage: 0,
  mileagePersistedAt: 0,
  trackingSource: 'manual',

  // --- Init ---
  init() {
    if (this.map) return;

    this.map = L.map('map', {
      center: [32.2226, -110.9747], // Tucson, AZ default
      zoom: 14,
      zoomControl: false,
      attributionControl: true,
    });

    // Dark theme — OSM tiles with CSS filter for dark mode
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      subdomains: 'abc',
      maxZoom: 19,
    }).addTo(this.map);

    // Let riders inspect the map without snapping it back. GPS-center resumes follow.
    this.map.on('dragstart', () => { this.followUser = false; });
    // Battery Saver stays on after a reload: re-apply the slower map look
    try {
      if (typeof AlertsModule !== 'undefined' && AlertsModule.settings && AlertsModule.settings().batterySaver) {
        this.map.getContainer().classList.add('map-battery-saver');
      }
    } catch (e) { /* settings unreadable: leave the map as is */ }
    // Start GPS
    this.startGPS();
  },

  /* --- GPS ---
     BATTERY: this is the ONE and ONLY watchPosition in the whole app.
     Nothing else may open a watch or poll getCurrentPosition on a timer.
     High accuracy is requested only while actively navigating a route;
     otherwise we accept coarser, cheaper fixes and reuse cached ones. */
  startGPS() {
    if (!navigator.geolocation) {
      console.warn('Geolocation not supported');
      return;
    }
    this.restartWatch();
  },

  gpsOptions() {
    const saver = typeof AlertsModule !== 'undefined' && AlertsModule.batteryHeavy && AlertsModule.batteryHeavy();
    if (saver) {
      // Cheapest useful tier: coarse fixes, happily reuse a 30 s old one.
      return { enableHighAccuracy: false, maximumAge: 30000, timeout: 20000 };
    }
    if (this.navigating) {
      return { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 };
    }
    return { enableHighAccuracy: false, maximumAge: 15000, timeout: 15000 };
  },

  restartWatch() {
    if (!navigator.geolocation) return;
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => this.onPositionUpdate(pos),
      (err) => this.onLocationError(err),
      this.gpsOptions()
    );
  },

  setNavigating(on) {
    if (this.navigating === !!on) return;
    this.navigating = !!on;
    this.restartWatch();
  },

  /* One-shot fix for a user-initiated action (Use My Location, Center on me).
     Never called on a timer. */
  requestOneFix(cb) {
    if (!navigator.geolocation) { if (cb) cb(null); return; }
    if (this._oneFixPending) return;
    this._oneFixPending = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this._oneFixPending = false;
        this.onPositionUpdate(pos);
        if (cb) cb(this.currentLocation);
      },
      (err) => { this._oneFixPending = false; this.onLocationError(err); if (cb) cb(null); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
    );
  },

  onLocationError(error) {
    console.warn('GPS error:', error.message);
    const message = error.code === 1
      ? 'Location access is blocked. Allow location for RIDE in your browser settings.'
      : 'GPS location is unavailable. Keep RIDE open and tap the location button to retry.';
    if (this.lastLocationError !== message) App.toast(message);
    this.lastLocationError = message;
  },

  onPositionUpdate(pos) {
    this.lastLocationError = null;
    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    const accuracy = pos.coords.accuracy || 0;
    this.speed = pos.coords.speed ? Math.round(pos.coords.speed * 2.23694) : 0; // m/s to mph
    if (pos.coords.heading != null && !isNaN(pos.coords.heading)) {
      this.lastHeading = pos.coords.heading;
    } else if (this.currentLocation && typeof Geo !== 'undefined') {
      const moved = Geo.distMi(this.currentLocation.lat, this.currentLocation.lon, lat, lon);
      if (moved > 0.01) this.lastHeading = Geo.bearing(this.currentLocation.lat, this.currentLocation.lon, lat, lon);
    }
    // `at` is when the phone took this fix, so the SOS screen can say when it is old.
    this.currentLocation = { lat, lon, accuracy, speedMph: this.speed, heading: this.lastHeading, at: pos.timestamp || Date.now() };

    // BATTERY: marker redraws are skipped while the page is hidden or the map
    // screen isn't the one on screen.
    if (this.map && !this.paused && App.currentScreen === 'map') {
      this.updateUserMarker(lat, lon, accuracy);
      if (this.followUser) this.map.panTo([lat, lon], { animate: false });
    }

    // Local, network-free proximity check against the prefetched cache.
    if (typeof AlertsModule !== 'undefined') AlertsModule.onPosition(this.currentLocation);

    // If tracking a ride, update distance
    if (this.isTracking) {
      this.updateRideTracking(lat, lon);
    }
  },

  updateUserMarker(lat, lon, accuracy) {
    if (this.userMarker) {
      this.userMarker.setLatLng([lat, lon]);
    } else {
      const icon = L.divIcon({
        className: 'user-location-marker',
        html: '',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      this.userMarker = L.marker([lat, lon], { icon }).addTo(this.map);
    }

    if (this.userCircle) {
      this.userCircle.setLatLng([lat, lon]).setRadius(accuracy);
    } else {
      this.userCircle = L.circle([lat, lon], {
        radius: accuracy,
        color: '#ff6b1a',
        fillColor: '#ff6b1a',
        fillOpacity: 0.1,
        weight: 1,
      }).addTo(this.map);
    }
  },

  centerOnUser() {
    if (!this.map) { App.toast('Map is unavailable. Check your connection and reload.'); return; }
    this.followUser = true;
    this.requestOneFix((loc) => {
      if (loc) this.map.setView([loc.lat, loc.lon], 16, { animate: false });
    });
    if (this.currentLocation) {
      this.map.setView([this.currentLocation.lat, this.currentLocation.lon], 16, {
        animate: false,
      });
    }
  },

  // --- Add Stop (Overpass API) ---
  async findNearbyStops(type, openNow = true) {
    if (!this.currentLocation) {
      // Try one-shot
      await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            this.currentLocation = {
              lat: pos.coords.latitude,
              lon: pos.coords.longitude,
              accuracy: pos.coords.accuracy,
              at: pos.timestamp || Date.now(),
            };
            resolve();
          },
          () => resolve(),
          { enableHighAccuracy: true, timeout: 8000 }
        );
      });
    }

    if (!this.currentLocation) {
      return { error: 'Unable to determine your location. Please enable location services.' };
    }

    const { lat, lon } = this.currentLocation;
    const radius = 16000; // 10 miles in meters

    // Build Overpass query
    const queries = {
      fuel: `node["amenity"="fuel"](around:${radius},${lat},${lon});out body;`,
      restaurant: `node["amenity"="restaurant"](around:${radius},${lat},${lon});out body 30;`,
      cafe: `node["amenity"="cafe"](around:${radius},${lat},${lon});out body 20;`,
      car_repair: `node["shop"="car_repair"](around:${radius},${lat},${lon});node["craft"="mechanic"](around:${radius},${lat},${lon});out body 20;`,
      convenience: `node["shop"="convenience"](around:${radius},${lat},${lon});out body 20;`,
      toilets: `node["amenity"="toilets"](around:${radius},${lat},${lon});out body 20;`,
    };

    const query = queries[type] || queries.fuel;

    try {
      const response = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent('[out:json];' + query),
      });

      if (!response.ok) throw new Error('Overpass API error');

      const data = await response.json();
      const stops = this.parseOverpassResults(data.elements, type, openNow, lat, lon);

      return { stops, lat, lon };
    } catch (err) {
      console.error('Overpass error:', err);
      return { error: 'Unable to search for nearby stops. Check your internet connection.' };
    }
  },

  parseOverpassResults(elements, type, openNow, userLat, userLon) {
    const stops = elements
      .map((el) => {
        const tags = el.tags || {};
        const name = tags.name || tags.brand || this.getDefaultName(type);
        const lat = el.lat;
        const lon = el.lon;

        if (!lat || !lon) return null;

        const distance = this.calculateDistance(userLat, userLon, lat, lon);
        const distanceMi = (distance * 0.621371).toFixed(1);

        // Check if open
        let isOpen = null;
        let hours = tags.opening_hours || tags['opening_hours:signed'] || '';

        if (hours) {
          isOpen = this.checkOpenNow(hours);
        } else {
          // No hours listed — assume open (common for gas stations)
          if (type === 'fuel') isOpen = true;
        }

        return {
          name,
          lat,
          lon,
          distance: distanceMi,
          isOpen,
          hours,
          type,
          phone: tags.phone || tags['contact:phone'] || '',
          brand: tags.brand || '',
        };
      })
      .filter((s) => s !== null)
      .sort((a, b) => parseFloat(a.distance) - parseFloat(b.distance));

    // Filter by open now
    if (openNow) {
      return stops.filter((s) => s.isOpen !== false);
    }

    return stops;
  },

  getDefaultName(type) {
    const names = {
      fuel: 'Gas Station',
      restaurant: 'Restaurant',
      cafe: 'Coffee Shop',
      car_repair: 'Mechanic Shop',
      convenience: 'Convenience Store',
      toilets: 'Restroom',
    };
    return names[type] || 'Stop';
  },

  // --- Opening Hours Parser (simplified) ---
  checkOpenNow(hoursStr) {
    if (!hoursStr) return null;

    const now = new Date();
    const day = now.getDay(); // 0=Sun
    const hours = now.getHours();
    const mins = now.getMinutes();
    const currentTime = hours * 60 + mins;

    // Simplified: check for 24/7
    if (hoursStr.toLowerCase().includes('24/7') || hoursStr.toLowerCase().includes('mo-su 00:00-24:00')) {
      return true;
    }

    // Very simplified parser — handles common formats
    // This is a basic implementation; production would use a proper library
    try {
      const dayMap = { 'mo': 1, 'tu': 2, 'we': 3, 'th': 4, 'fr': 5, 'sa': 6, 'su': 0 };
      const dayStr = Object.keys(dayMap).find(k => dayMap[k] === day);

      // Look for patterns like "Mo-Sa 06:00-22:00" or "Mo-Fr 08:00-20:00; Sa 09:00-18:00"
      const parts = hoursStr.toLowerCase().split(';');
      for (const part of parts) {
        const trimmed = part.trim();
        // Check if this part applies to today
        if (trimmed.includes(dayStr) || trimmed.includes('mo-su') || trimmed.includes('ph')) {
          // Extract time range
          const timeMatch = trimmed.match(/(\d{2}):(\d{2})-(\d{2}):(\d{2})/);
          if (timeMatch) {
            const openTime = parseInt(timeMatch[1]) * 60 + parseInt(timeMatch[2]);
            const closeTime = parseInt(timeMatch[3]) * 60 + parseInt(timeMatch[4]);
            if (closeTime < openTime) {
              // Overnight (e.g., open past midnight)
              return currentTime >= openTime || currentTime <= closeTime;
            }
            return currentTime >= openTime && currentTime <= closeTime;
          }
        }
      }
    } catch (e) {
      // Can't parse — return null (unknown)
      return null;
    }

    return null;
  },

  // --- Haversine distance ---
  calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; // Earth radius in km
    const dLat = this.toRad(lat2 - lat1);
    const dLon = this.toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(this.toRad(lat1)) * Math.cos(this.toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c; // km
  },

  toRad(deg) {
    return (deg * Math.PI) / 180;
  },

  // --- Stop Markers ---
  showStopMarkers(stops) {
    this.clearStopMarkers();

    stops.forEach((stop) => {
      const icon = L.divIcon({
        className: 'stop-marker',
        html: `<div style="width:32px;height:32px;border-radius:50%;background:${stop.isOpen === false ? '#e53e3e' : '#ff6b1a'};display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;font-weight:700;border:2px solid #fff;">${this.getStopIcon(stop.type)}</div>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });

      const marker = L.marker([stop.lat, stop.lon], { icon }).addTo(this.map);
      marker.bindPopup(`
        <div style="color:#000;">
          <strong>${stop.name}</strong><br>
          ${stop.distance} mi away<br>
          ${stop.isOpen === true ? '<span style="color:green;">Open Now</span>' : stop.isOpen === false ? '<span style="color:red;">Closed</span>' : 'Hours unknown'}
        </div>
      `);
      this.stopMarkers.push(marker);
    });
  },

  getStopIcon(type) {
    const icons = {
      fuel: '⛽',
      restaurant: '🍔',
      cafe: '☕',
      car_repair: '🔧',
      convenience: '🛒',
      toilets: '🚻',
    };
    return icons[type] || '📍';
  },

  clearStopMarkers() {
    this.stopMarkers.forEach((m) => this.map.removeLayer(m));
    this.stopMarkers = [];
  },

  // --- Ride Tracking ---
  startRideTracking(bike, source = 'manual') {
    this.isTracking = true;
    this.rideStartTime = Date.now();
    this.rideDistance = 0;
    this.ridePathCoords = [];
    this.lastPosition = null;

    this.maxFromStartMi = 0;
    this.arrivedDest = false;
    this.returnPrompted = false;
    this.arrivalOpen = false;
    this.jumpCount = 0;
    if (!bike && typeof RouteModule !== 'undefined' && typeof RouteModule.selectedBike === 'function') {
      bike = RouteModule.selectedBike();
    }
    this.activeBikeId = bike?.id || null;
    this.activeBikeName = bike ? (bike.nickname || `${bike.make || ''} ${bike.model || ''}`.trim()) : '';
    this.bikeStartMileage = Number(bike?.mileage) || 0;
    this.mileagePersistedAt = 0;
    this.trackingSource = source;
    this.rideId = null;
    this.rideCheckpointAt = 0;
    this.holdRideLock();
    // Show zeros until the first GPS fix, not the previous ride's numbers.
    const zero = { statSpeed: '0', statDistance: '0.0', statTime: '00:00' };
    for (const id in zero) {
      const el = document.getElementById(id);
      if (el) el.textContent = zero[id];
    }
    this.startGuidance(typeof RouteModule !== 'undefined' && typeof RouteModule.activeRoute === 'function'
      ? RouteModule.activeRoute()
      : null);

    // Draw ride path
    this.ridePath = L.polyline([], {
      color: '#ff6b1a',
      weight: 4,
      opacity: 0.8,
    }).addTo(this.map);
  },

  /* Ride distance filter. Every GPS fix wobbles by several metres even when parked, and
     summing every wobble adds phantom miles (parked at a destination, waiting at a light).
     A fix counts only once it is farther from the last COUNTED position than its own
     uncertainty (twice its reported accuracy, never less than MIN_STEP_M), so drift adds nothing while steady movement
     always does. Fixes with very poor accuracy are skipped. A jump implying more than
     MAX_PLAUSIBLE_MPH is ignored unless it persists for JUMP_ACCEPT_AFTER fixes, in which
     case the position is re-anchored there without adding the jump to the distance. */
  MIN_STEP_M: 15,
  MAX_FIX_ACCURACY_M: 100,
  MAX_PLAUSIBLE_MPH: 120,
  JUMP_ACCEPT_AFTER: 3,

  acceptFix(lat, lon, accuracy, now) {
    if (accuracy && accuracy > this.MAX_FIX_ACCURACY_M) return { accept: false, km: 0 };
    const last = this.lastPosition;
    if (!last) return { accept: true, km: 0 };
    const km = this.calculateDistance(last.lat, last.lon, lat, lon);
    if (km * 1000 < Math.max(this.MIN_STEP_M, 2 * (accuracy || 0))) {
      this.jumpCount = 0;
      return { accept: false, km: 0 };
    }
    const seconds = Math.max(((now || 0) - (last.at || 0)) / 1000, 1);
    if ((km * 0.621371) / (seconds / 3600) > this.MAX_PLAUSIBLE_MPH) {
      this.jumpCount = (this.jumpCount || 0) + 1;
      if (this.jumpCount < this.JUMP_ACCEPT_AFTER) return { accept: false, km: 0 };
      this.jumpCount = 0;
      return { accept: true, km: 0 };
    }
    this.jumpCount = 0;
    return { accept: true, km };
  },
  updateRideTracking(lat, lon) {
    if (!this.isTracking) return;

    // Count the fix only if it is real movement (see acceptFix); jitter while parked adds nothing.
    const accuracy = this.currentLocation && this.currentLocation.accuracy;
    const step = this.acceptFix(lat, lon, accuracy, Date.now());
    if (step.accept) {
      this.ridePathCoords.push([lat, lon]);
      this.ridePath.setLatLngs(this.ridePathCoords);
      this.rideDistance += step.km; // km
      this.lastPosition = { lat, lon, at: Date.now() };
      this.persistBikeMileage(false);
      this.checkpointRide();
    }
    this.updateGuidance(lat, lon);
    this.checkArrival(lat, lon);

    // Update stats display
    const speedEl = document.getElementById('statSpeed');
    const distEl = document.getElementById('statDistance');
    const timeEl = document.getElementById('statTime');

    if (speedEl) speedEl.textContent = this.speed || 0;
    if (distEl) distEl.textContent = (this.rideDistance * 0.621371).toFixed(1);

    // Update timer
    if (timeEl && this.rideStartTime) {
      const elapsed = Math.floor((Date.now() - this.rideStartTime) / 1000);
      const mins = Math.floor(elapsed / 60);
      const secs = elapsed % 60;
      timeEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
  },

  /* The GPS path remains the source of mileage. A connected motorcycle or screen
     starts/stops the ride automatically; each accepted dot movement increments
     rideDistance immediately. Garage mileage is checkpointed every 0.1 mi and at
     ride end so a refresh does not lose an entire trip or write on GPS jitter. */
  persistBikeMileage(final) {
    if (!this.activeBikeId || typeof Storage === 'undefined' || !Storage.getBike) return;
    const ridden = this.rideDistance * 0.621371;
    if (!final && ridden - this.mileagePersistedAt < 0.1) return;
    const bike = Storage.getBike(this.activeBikeId);
    if (!bike) return;
    bike.mileage = Math.round((this.bikeStartMileage + ridden) * 100) / 100;
    Storage.saveBike(bike);
    this.mileagePersistedAt = ridden;
  },

  /* If the phone closes or reloads RIDE mid-ride, stopRideTracking never runs. So the
     ride in progress is noted on the device every 0.1 mi and saved the next time RIDE
     opens. The lock shows another open tab that the ride is still running. */
  ACTIVE_RIDE_KEY: 'rideflow_active_ride',

  checkpointRide() {
    if (typeof Storage === 'undefined' || !Storage.set) return;
    const miles = Math.round(this.rideDistance * 0.621371 * 100) / 100;
    if (miles - (this.rideCheckpointAt || 0) < 0.1) return;
    this.rideId = this.rideId || Storage.genId();
    Storage.set(this.ACTIVE_RIDE_KEY, {
      id: this.rideId,
      date: Storage.today(),
      distance: miles,
      duration: Math.floor((Date.now() - this.rideStartTime) / 60000),
      bikeId: this.activeBikeId,
      bikeName: this.activeBikeName,
      startedBy: this.trackingSource,
    });
    this.rideCheckpointAt = miles;
  },

  holdRideLock() {
    if (typeof navigator === 'undefined' || !navigator.locks) return;
    navigator.locks.request('ride-active', { mode: 'shared' },
      () => new Promise((release) => { this.releaseRideLock = release; })).catch(() => {});
  },

  // Returns the ride it saved, or null. Does nothing while another tab is still riding.
  async recoverRide() {
    if (typeof navigator === 'undefined' || !navigator.locks) return null;
    return navigator.locks.request('ride-active', { ifAvailable: true }, (lock) => {
      const ride = lock && Storage.get(this.ACTIVE_RIDE_KEY);
      if (!ride) return null;
      if (Storage.getRides().some((r) => r.id === ride.id)) {
        Storage.remove(this.ACTIVE_RIDE_KEY);
        return null;
      }
      if (Storage.saveRide(ride) === false) return null; // keep it and try next time
      Storage.remove(this.ACTIVE_RIDE_KEY);
      return ride;
    });
  },

  /* Ride ends. Arriving at the planned destination (after a real ride of at least a
     quarter mile), or getting back to where the ride started after going 2+ miles
     away, asks the rider whether to end the ride (App.promptEndRide). Fixes with poor
     accuracy are ignored so a jumpy GPS cannot trigger it. */
  ARRIVE_RADIUS_MI: 0.12,

  checkArrival(lat, lon) {
    if (this.arrivalOpen) return;
    const accuracy = this.currentLocation && this.currentLocation.accuracy;
    if (accuracy && accuracy > 150) return;
    const first = this.ridePathCoords[0];
    if (!first) return;
    const r = this.ARRIVE_RADIUS_MI;
    const fromStart = Geo.distMi(first[0], first[1], lat, lon);
    this.maxFromStartMi = Math.max(this.maxFromStartMi || 0, fromStart);
    const dest = typeof RouteModule !== 'undefined' ? RouteModule.to : null;
    const rideMiles = this.rideDistance * 0.621371;
    if (dest && !this.arrivedDest && rideMiles >= 0.25 && Geo.distMi(lat, lon, dest.lat, dest.lon) <= r) {
      this.arrivedDest = true;
      this.arrivalOpen = true;
      App.promptEndRide(`You have arrived at ${dest.name}.`, { lat: dest.lat, lon: dest.lon });
    } else if (!this.returnPrompted && this.maxFromStartMi >= 2 && fromStart <= r) {
      this.returnPrompted = true;
      this.arrivalOpen = true;
      App.promptEndRide('You are back where you started.', { lat: first[0], lon: first[1] });
    }
  },
  stopRideTracking() {
    this.isTracking = false;
    if (typeof App !== 'undefined' && App.hideArrivalPrompt) App.hideArrivalPrompt();

    const miles = Math.round(this.rideDistance * 0.621371 * 100) / 100;
    const duration = this.rideStartTime ? Math.floor((Date.now() - this.rideStartTime) / 60000) : 0;
    this.persistBikeMileage(true);

    // Save ride
    let saved = true;
    if (miles > 0) {
      const ride = {
        id: this.rideId || Storage.genId(),
        date: Storage.today(),
        distance: miles,
        duration: duration,
        bikeId: this.activeBikeId,
        bikeName: this.activeBikeName,
        startedBy: this.trackingSource,
      };
      saved = Storage.saveRide(ride) !== false;
    }

    if (typeof Storage !== 'undefined' && Storage.remove) Storage.remove(this.ACTIVE_RIDE_KEY);
    this.rideId = null;
    if (this.releaseRideLock) this.releaseRideLock();
    this.releaseRideLock = null;

    // Reset display
    this.rideDistance = 0;
    this.rideStartTime = null;
    this.lastPosition = null;
    this.stopGuidance();

    // Remove ride path
    if (this.ridePath) {
      this.map.removeLayer(this.ridePath);
      this.ridePath = null;
      this.ridePathCoords = [];
    }

    const result = { saved, miles, duration, bikeId: this.activeBikeId, bikeName: this.activeBikeName, source: this.trackingSource };
    this.activeBikeId = null;
    this.activeBikeName = '';
    this.trackingSource = 'manual';
    return result;
  },

  /* Active-ride guidance. OSRM supplies maneuver distances; the rider's GPS fix
     is projected onto the route so the map bar can show the next instruction and
     voice can announce it without the rider touching the phone. */
  startGuidance(route) {
    this.guidanceRoute = route && route.coords?.length ? route : null;
    this.guidanceSpoken = new Set();
    let mile = 0;
    this.guidanceManeuvers = (route?.steps || []).map((step, index) => {
      const item = { step, index, atMile: mile };
      mile += step.distanceMi || 0;
      return item;
    });
  },

  updateGuidance(lat, lon) {
    const route = this.guidanceRoute;
    const title = document.getElementById('routeBarTitle');
    const sub = document.getElementById('routeBarSub');
    if (!route || !title || !sub) return;
    const near = Geo.nearestOnPath(route.coords, route.cum, lat, lon, 3);
    const left = Math.max(0, route.distanceMi - near.mile);
    if (near.distMi > 0.75) {
      title.textContent = 'Return to the planned route';
      sub.textContent = `${Geo.fmtMi(near.distMi)} mi off route · Keep RIDE visible`;
      return;
    }
    const next = this.guidanceManeuvers.find(m => m.atMile > near.mile + 0.02);
    if (!next) {
      title.textContent = left <= 0.15 ? 'Destination ahead' : `${Geo.fmtMi(left)} mi remaining`;
      sub.textContent = 'Ride active · Keep RIDE visible on iPhone';
      return;
    }
    const remaining = Math.max(0, next.atMile - near.mile);
    const instruction = RouteModule.stepText(next.step);
    title.textContent = `${Geo.fmtMi(remaining)} mi · ${instruction}`;
    sub.textContent = `${Geo.fmtMi(left)} mi left · Ride active · Keep RIDE visible on iPhone`;

    const bucket = remaining <= 0.12 ? 'now' : remaining <= 0.5 ? 'soon' : '';
    const key = bucket && `${next.index}:${bucket}`;
    if (key && !this.guidanceSpoken.has(key) && typeof AlertsModule !== 'undefined' && AlertsModule.settings().voiceAlerts) {
      this.guidanceSpoken.add(key);
      AlertsModule.speak(bucket === 'now' ? instruction : `In half a mile, ${instruction}`);
    }
  },

  stopGuidance() {
    this.guidanceRoute = null;
    this.guidanceManeuvers = [];
    this.guidanceSpoken = null;
    if (typeof App !== 'undefined' && App.updateRouteBar) App.updateRouteBar();
  },

  // --- Navigate to a stop ---
  navigateTo(lat, lon) {
    // Open in device's default maps app
    if (/iPhone|iPad|iPod/.test(navigator.userAgent)) {
      window.open(`maps://maps.apple.com/?daddr=${lat},${lon}`, '_blank');
    } else {
      window.open(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`, '_blank');
    }
  },
};
