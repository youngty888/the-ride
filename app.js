/* ============================================
   The Ride — Main App Logic
   Screen navigation, event handlers, rendering
   ============================================ */

const App = {
  currentScreen: 'map',
  currentStopGroup: 'gas',
  currentStopType: 'fuel', // a category id, or 'all' for the whole group
  stopScope: 'near',
  currentBlogCategory: 'all',
  emergencyContacts: [],
  currentRating: { safe: 0, formation: 0, comms: 0, onTime: 0, withinAbility: 0 },
  shopCategory: 'all',
  shopProducts: [
    { id: 'thundermax', name: 'ThunderMax Engine Control Module Kit', category: 'performance', price: 1170.95, fit: 'Fitment must be confirmed for your motorcycle', install: 'Quote required', icon: 'TM', description: 'The RIDE flagship performance path. Submit your motorcycle details for fitment and installed pricing from SIC Cycles.' },
    { id: 'service', name: 'Motorcycle service request', category: 'service', price: null, fit: 'Appointment request - Tucson, Arizona', install: 'Quote required', icon: 'SVC', description: 'Describe what your motorcycle needs. SIC Cycles confirms scope, availability, and price privately.' }
  ],

  // --- Init ---
  init() {
    // Existing device data is reviewed before cloud import. Never seed real accounts.

    // Map features depend on third-party assets. Keep the rest of the rider app
    // usable if those assets are unavailable on a weak or offline connection.
    try {
      MapModule.init();
    } catch (error) {
      console.warn('Map features are temporarily unavailable.', error);
      this.toast('Map could not load. Check your connection and reload. Destination search is still available.');
    }
    try {
      RouteModule.init();
      RouteModule.setupUI();
      HazardModule.hotspots = null;
      AlertsModule.init();
      this.setupRideButtons();
    } catch (error) {
      console.warn('Route tools are temporarily unavailable.', error);
    }

    // Set up navigation
    this.setupNavigation();

    // Set up map buttons
    this.setupMapButtons();
    if (typeof BikeConnection !== 'undefined') BikeConnection.init();

    // Set up overlays
    this.setupOverlays();

    // Set up garage
    this.setupGarage();

    // Set up packs
    this.setupPacks();

    // Set up blog
    this.setupBlog();

    // Set up community toggle
    this.setupCommunityToggle();

    // Set up pack rating
    this.setupPackRating();

    // Set up profile
    this.setupProfile();
    this.setupShop();
    this.showStaffLinkIfStaff();

    // Render initial screens
    this.renderGarage();
    this.renderPacks();
    this.renderBlog();
    this.renderEvents();
    this.renderProfile();
    this.renderShop();
    this.updateTotalMiles();

    // Check for profile setup
    const profile = Storage.getProfile();
    if (profile.name === 'Rider' && !profile.region) {
      // Show profile on first load
      setTimeout(() => this.switchScreen('profile'), 500);
    }
  },

  // --- Navigation ---
  setupNavigation() {
    document.querySelectorAll('.nav-item').forEach((item) => {
      item.addEventListener('click', () => {
        const screen = item.dataset.screen;
        this.switchScreen(screen);
      });
    });
  },

  switchScreen(screenName) {
    this.currentScreen = screenName;
    // Update nav
    document.querySelectorAll('.nav-item').forEach((item) => {
      item.classList.toggle('active', item.dataset.screen === screenName);
    });

    // Show screen
    document.querySelectorAll('.screen').forEach((screen) => {
      screen.classList.toggle('active', screen.id === 'screen-' + screenName);
    });

    if (screenName === 'shop' || screenName === 'profile') this.refreshDadsTally();
    // Opening SOS asks for a fresh fix, so a share is less likely to send an old spot.
    if (screenName === 'emergency') MapModule.requestOneFix?.();

    // Invalidate map if switching back to map
    if (screenName === 'map' && MapModule.map) {
      setTimeout(() => MapModule.map.invalidateSize(), 100);
    }
  },

  // --- Map Buttons ---
  setupMapButtons() {
    // GPS center
    document.getElementById('btnGpsCenter').addEventListener('click', () => {
      MapModule.centerOnUser();
    });

    // Start/Stop ride
    document.getElementById('btnRide').addEventListener('click', () => {
      if (MapModule.isTracking) this.stopRide('manual');
      else this.startRide('manual');
    });

    // Add Stop
    document.getElementById('btnArrivalEnd').addEventListener('click', () => this.endRideFromPrompt());
    document.getElementById('btnArrivalKeep').addEventListener('click', () => this.hideArrivalPrompt());

    document.getElementById('btnAddStop').addEventListener('click', () => {
      this.showOverlay('overlay-addstop');
      this.loadStops();
    });

    // Map hotkeys: Gas / Food / Hotels / Mechanic in one tap
    document.querySelectorAll('#mapHotkeys [data-hotkey]').forEach((btn) => {
      btn.addEventListener('click', () => this.openHotkey(btn.dataset.hotkey));
    });

    // Report a hazard — the whole flow is two taps and no typing
    document.getElementById('btnReport').addEventListener('click', () => {
      AlertsModule.openReportSheet();
    });

    // Emergency
    document.getElementById('btnEmergency').addEventListener('click', () => {
      this.showOverlay('overlay-emergency');
      this.renderEmergencyContacts();
      document.getElementById('locationDisplay').style.display = 'none'; // no stale share status
    });
  },

  startRide(source = 'manual', bikeId = null) {
    if (MapModule.isTracking) return;
    const bike = (bikeId && Storage.getBike(bikeId)) || RouteModule.selectedBike();
    MapModule.startRideTracking(bike, source);
    MapModule.setNavigating(true);
    AlertsModule.beginRideMode();
    AlertsModule.prefetchCorridor(RouteModule.activeRoute());
    document.getElementById('btnRide').classList.add('recording');
    document.getElementById('btnRideLabel').textContent = source === 'manual' ? 'Stop Ride' : 'Auto Tracking';
    document.getElementById('idleStats').style.display = 'none';
    document.getElementById('rideStats').style.display = '';
  },

  stopRide(reason = 'manual') {
    if (!MapModule.isTracking) return null;
    const result = MapModule.stopRideTracking();
    MapModule.setNavigating(false);
    AlertsModule.endRideMode();
    document.getElementById('btnRide').classList.remove('recording');
    document.getElementById('btnRideLabel').textContent = 'Start Ride';
    document.getElementById('idleStats').style.display = '';
    document.getElementById('rideStats').style.display = 'none';

    if (result.miles > 0) {
      const profile = Storage.getProfile();
      profile.totalMiles = (profile.totalMiles || 0) + result.miles;
      Storage.saveProfile(profile);
      this.updateTotalMiles();
      this.renderProfile();
      this.renderGarage();
      const summary = `${result.miles} miles, ${result.duration} min`;
      const message = result.saved === false
        ? `Ride NOT saved, this device is out of storage space. Write it down: ${summary}`
        : `Ride saved: ${summary}`;
      // A lost ride must not vanish with a toast, however the ride ended.
      if (reason === 'manual' || result.saved === false) alert(message); else this.toast(message);
    }
    return result;
  },

  // A ride cut off by a closed or reloaded page: save it and count its miles.
  async recoverRide() {
    const ride = await MapModule.recoverRide();
    if (!ride) return null;
    const profile = Storage.getProfile();
    profile.totalMiles = (profile.totalMiles || 0) + ride.distance;
    Storage.saveProfile(profile);
    return ride;
  },

  onBikeConnectionChanged(connected, info) {
    if (connected) {
      if (!MapModule.isTracking) this.startRide(info.source || 'bluetooth', info.bikeId);
      this.toast(`${info.name || 'Motorcycle'} connected. Mileage is tracking automatically.`);
    } else if (MapModule.isTracking && ['bluetooth', 'screen'].includes(MapModule.trackingSource)) {
      this.stopRide('connection-lost');
      this.toast('Motorcycle disconnected. Automatic mileage tracking stopped.');
    }
  },

  // --- Overlays ---
  setupOverlays() {
    // Close buttons
    document.querySelectorAll('.overlay-close').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const overlay = e.target.closest('.overlay');
        if (overlay) overlay.classList.remove('active');
      });
    });

    // Add Stop: five groups, each with sub-choices
    document.querySelectorAll('#stopGroups .chip').forEach((chip) => {
      chip.addEventListener('click', () => this.selectStopGroup(chip.dataset.group));
    });
    this.renderStopSubs();

    this.applyStartGroup();
    document.getElementById('btnStopPrefsFromAddStop').addEventListener('click', () => PrefsModule.open());

    // Emergency: nearest hospital (Hospital is not an Add Stop choice)
    document.getElementById('btnNearestHospital').addEventListener('click', () => this.findNearestHospitals());

    // Near me / along my route
    document.querySelectorAll('#stopScope .toggle-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#stopScope .toggle-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.stopScope = btn.dataset.scope;
        this.loadStops();
      });
    });

    // Open now toggle
    document.getElementById('openNowToggle').addEventListener('change', () => {
      PoiModule.refreshOpenList();
    });

    // Emergency actions
    document.getElementById('btnCall911').addEventListener('click', () => {
      window.location.href = 'tel:911';
    });

    document.getElementById('btnShareLocation').addEventListener('click', () => {
      this.shareLocation();
    });

    document.getElementById('btnNotifyPack').addEventListener('click', () => {
      this.notifyPack();
    });

    document.getElementById('btnAddEmergencyContact').addEventListener('click', () => {
      this.addEmergencyContact();
    });

    // Pack gas interval custom toggle
    document.getElementById('packGasInterval').addEventListener('change', (e) => {
      const custom = document.getElementById('customGasGroup');
      custom.style.display = e.target.value === 'custom' ? '' : 'none';
    });
  },

  showOverlay(id) {
    document.getElementById(id).classList.add('active');
  },

  hideOverlay(id) {
    document.getElementById(id).classList.remove('active');
  },

  /* --- Add Stop -> POI search (in-app cards, no Google redirect) ---
     The old version rendered its own list and auto-opened Google Maps when
     you tapped a row. PoiModule now owns the list and shows an in-app card. */
  // Add Stop opens on the group chosen in Stop Preferences (no search is fired here).
  applyStartGroup() {
    const group = PoiModule.group(Storage.getPoiPrefs().startGroup);
    this.currentStopGroup = group.id;
    this.currentStopType = group.all ? 'all' : group.subs[0];
    document.querySelectorAll('#stopGroups .chip').forEach((c) => c.classList.toggle('active', c.dataset.group === group.id));
    this.renderStopSubs();
  },
  /* Arrival prompt (see MapModule.checkArrival). "End ride" runs the normal Stop Ride
     flow. With no answer (phone in a pocket) the ride ends by itself after 2 minutes if
     the rider is still at that spot; if they have ridden on, the prompt just closes. */
  promptEndRide(message, spot) {
    const box = document.getElementById('arrivalPrompt');
    if (!box) { MapModule.arrivalOpen = false; return; }
    document.getElementById('arrivalText').textContent = message;
    box.hidden = false;
    clearTimeout(this.arrivalTimer);
    this.arrivalTimer = setTimeout(() => {
      const here = MapModule.currentLocation;
      const stillThere = here && Geo.distMi(here.lat, here.lon, spot.lat, spot.lon) <= MapModule.ARRIVE_RADIUS_MI * 2;
      if (MapModule.isTracking && stillThere) {
        this.endRideFromPrompt();
        this.toast('Ride ended automatically. Tap Start Ride to begin a new one.');
      } else {
        this.hideArrivalPrompt();
      }
    }, 120000);
  },

  hideArrivalPrompt() {
    clearTimeout(this.arrivalTimer);
    const box = document.getElementById('arrivalPrompt');
    if (box) box.hidden = true;
    MapModule.arrivalOpen = false;
  },

  endRideFromPrompt() {
    this.hideArrivalPrompt();
    if (MapModule.isTracking) document.getElementById('btnRide').click();
  },
  // After a sync changes the start group: apply it unless the rider is in the middle of Add Stop.
  applyStartGroupIfIdle() {
    const addStop = document.getElementById('overlay-addstop');
    if (!(addStop && addStop.classList.contains('active'))) this.applyStartGroup();
  },

  /* One-tap hotkey from the map. Opens Add Stop on that kind of stop; with a route
     planned it searches along the route, otherwise around the rider. */
  openHotkey(id) {
    const h = PoiModule.hotkey(id);
    if (!h) return;
    const group = PoiModule.group(h.group);
    this.currentStopGroup = group.id;
    this.currentStopType = h.sub === 'all' && group.all ? 'all' : (group.subs.includes(h.sub) ? h.sub : group.subs[0]);
    this.stopScope = (typeof RouteModule !== 'undefined' && RouteModule.activeRoute()) ? 'route' : 'near';
    document.querySelectorAll('#stopScope .toggle-btn').forEach((b) => b.classList.toggle('active', b.dataset.scope === this.stopScope));
    document.querySelectorAll('#stopGroups .chip').forEach((c) => c.classList.toggle('active', c.dataset.group === group.id));
    this.renderStopSubs();
    this.showOverlay('overlay-addstop');
    return this.loadStops();
  },

  selectStopGroup(id) {
    const group = PoiModule.group(id);
    this.currentStopGroup = group.id;
    this.currentStopType = group.all ? 'all' : group.subs[0];
    document.querySelectorAll('#stopGroups .chip').forEach((c) => c.classList.toggle('active', c.dataset.group === group.id));
    this.renderStopSubs();
    this.loadStops();
  },

  // Second row of chips: the group's sub-choices (plus "All" where it makes sense).
  renderStopSubs() {
    const group = PoiModule.group(this.currentStopGroup);
    const el = document.getElementById('stopSubs');
    if (!el) return;
    const options = [...(group.all ? [{ id: 'all', label: 'All', icon: group.icon }] : []), ...group.subs.map((id) => PoiModule.cat(id))];
    el.hidden = options.length < 2;
    el.innerHTML = options.map((o) => `<button type="button" class="chip${o.id === this.currentStopType ? ' active' : ''}" data-sub="${o.id}">${o.icon} ${o.label}</button>`).join('');
    el.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('click', () => {
      this.currentStopType = chip.dataset.sub;
      this.renderStopSubs();
      this.loadStops();
    }));
  },

  // Emergency screen: closest hospitals by distance (favorites/blocked brands do not apply).
  async findNearestHospitals() {
    const listEl = document.getElementById('emergencyHospitals');
    const loc = MapModule.currentLocation;
    if (!loc) {
      listEl.innerHTML = '<div class="err-box">No GPS fix yet. Allow location, then tap again. In an emergency call 911.</div>';
      MapModule.requestOneFix((fix) => { if (fix) this.findNearestHospitals(); });
      return;
    }
    listEl.innerHTML = '<div class="skeleton-row"></div><div class="skeleton-row"></div>';
    try {
      const pois = await PoiModule.searchNearby('hospital', loc.lat, loc.lon, 30);
      pois.sort((a, b) => a.distanceMi - b.distanceMi);
      PoiModule.renderList(listEl, pois.slice(0, 5), 'No hospital found within 30 miles. Call 911.');
    } catch (e) {
      listEl.innerHTML = '<div class="err-box">Could not reach the map data server. If this is an emergency, call 911.</div>';
    }
  },

  async loadStops() {
    const searchId = this.stopSearchId = (this.stopSearchId || 0) + 1;
    const listEl = document.getElementById('stopsList');
    const group = PoiModule.group(this.currentStopGroup);
    const cats = this.currentStopType === 'all' ? group.subs : [this.currentStopType];
    const catLabel = (this.currentStopType === 'all' ? group.label : PoiModule.cat(cats[0]).label).toLowerCase();

    if (this.stopScope === 'route') {
      const route = RouteModule.activeRoute();
      if (!route) {
        listEl.innerHTML = `<div class="empty-state-container"><p class="empty-state">No route planned yet. Tap <strong>Where to?</strong> on the map to build one, then come back and I'll find ${catLabel} along the whole line.</p></div>`;
        return;
      }
      listEl.innerHTML = '<div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-line">Searching along your route…</div>';
      try {
        const pois = await PoiModule.searchAlongRoute(cats, route.coords, route.cum);
        if (searchId !== this.stopSearchId) return;
        PoiModule.display(listEl, pois, `No ${catLabel} found within 3 miles of your route.`);
        PoiModule.showMarkers(pois);
      } catch (e) {
        if (searchId !== this.stopSearchId) return;
        this.poiError(listEl, e);
      }
      return;
    }

    const loc = MapModule.currentLocation;
    if (!loc) {
      listEl.innerHTML = `<div class="empty-state-container"><p class="empty-state">No GPS fix yet, so I can't search around you. Allow location access, or switch to <strong>Along my route</strong> after you plan a ride.</p></div>`;
      MapModule.requestOneFix((fix) => {
        if (searchId !== this.stopSearchId) return;
        if (fix) this.loadStops();
        else {
          listEl.innerHTML = '<div class="err-box">Location is unavailable. Allow location for RIDE in your browser settings, then retry. <button type="button" class="btn-secondary" id="poiRetry">Retry location</button></div>';
          listEl.querySelector('#poiRetry').addEventListener('click', () => this.loadStops());
        }
      });
      return;
    }

    listEl.innerHTML = '<div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-line">Searching nearby…</div>';
    try {
      const pois = await PoiModule.searchNearby(cats, loc.lat, loc.lon, 15);
      if (searchId !== this.stopSearchId) return;
      PoiModule.display(listEl, pois, `No ${catLabel} found within 15 miles.`);
      PoiModule.showMarkers(pois);
    } catch (e) {
      if (searchId !== this.stopSearchId) return;
      this.poiError(listEl, e);
    }
  },

  poiError(listEl, e) {
    listEl.innerHTML = `<div class="err-box">Couldn't reach the map data server${e && e.message ? ' (' + this.escapeHtml(e.message) + ')' : ''}. <button type="button" class="btn-secondary" id="poiRetry">Retry</button></div>`;
    const btn = document.getElementById('poiRetry');
    if (btn) btn.addEventListener('click', () => this.loadStops());
  },

  /* --- Phase 1 + 2 buttons: planner, sheets, crash layer, settings --- */
  setupRideButtons() {
    document.getElementById('routeBar').addEventListener('click', () => {
      RouteModule.openPanel(RouteModule.routes.length ? 'plan' : 'plan');
    });

    document.getElementById('btnHazardToggle').addEventListener('click', () => {
      HazardModule.toggleLayer();
    });

    document.getElementById('btnMapSettings').addEventListener('click', () => {
      this.showOverlay('overlay-settings');
      AlertsModule.renderSettings();
    });

    document.getElementById('closePoiSheet').addEventListener('click', () => {
      document.getElementById('poiSheet').classList.remove('active');
    });
    document.getElementById('poiSheet').addEventListener('click', (e) => {
      if (e.target.id === 'poiSheet') e.target.classList.remove('active');
    });

    // Escape closes whichever sheet is up — handy on desktop, harmless on a phone.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const poi = document.getElementById('poiSheet');
      if (poi && poi.classList.contains('active')) { poi.classList.remove('active'); return; }
      const rep = document.getElementById('reportSheet');
      if (rep && rep.classList.contains('active')) AlertsModule.closeReportSheet();
    });

    document.getElementById('closeReportSheet').addEventListener('click', () => {
      AlertsModule.closeReportSheet();
    });
    document.getElementById('reportSheet').addEventListener('click', (e) => {
      if (e.target.id === 'reportSheet') AlertsModule.closeReportSheet();
    });
    document.querySelectorAll('.report-btn').forEach((btn) => {
      btn.addEventListener('click', () => AlertsModule.fileReport(btn.dataset.report));
    });
  },

  /* Reflects the planned route on the map screen's top bar. */
  updateRouteBar() {
    const bar = document.getElementById('routeBar');
    const title = document.getElementById('routeBarTitle');
    const sub = document.getElementById('routeBarSub');
    const route = RouteModule.activeRoute();
    if (!route || !RouteModule.to) {
      bar.classList.remove('has-route');
      title.textContent = 'Where to?';
      sub.textContent = 'Plan a ride, fuel stops and all';
      return;
    }
    bar.classList.add('has-route');
    title.textContent = RouteModule.to.name;
    const stops = RouteModule.fuelPlan ? RouteModule.fuelPlan.stops.length : 0;
    sub.textContent = `${Geo.fmtMi(route.distanceMi)} mi · ${Geo.fmtDuration(route.durationSec)}` +
      (stops ? ` · ${stops} fuel stop${stops === 1 ? '' : 's'}` : '');
  },

  toast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('active');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('active'), 4500);
  },

  // --- Emergency ---
  shareLocation() {
    if (!MapModule.currentLocation) {
      alert('Unable to get your location. Please enable location services.');
      return;
    }

    const { lat, lon } = MapModule.currentLocation;
    const link = `https://www.google.com/maps?q=${lat},${lon}`;
    const locationLink = document.getElementById('locationLink');
    const locationDisplay = document.getElementById('locationDisplay');
    const coordsEl = document.getElementById('locationCoords');

    locationLink.href = link;
    const age = this.oldFixAge(MapModule.currentLocation);
    coordsEl.textContent = `${lat.toFixed(6)}, ${lon.toFixed(6)}` + (age ? ` (last known, ${age} old)` : '');
    locationDisplay.style.display = '';

    // Only say it was shared or copied after that really happens.
    const status = document.getElementById('locationStatus');
    status.textContent = 'Your location (not shared yet):';

    const copyLink = () => {
      const failed = () => {
        status.textContent = 'Not shared. Your location:';
        alert(`Could not share or copy your location. Nothing was sent.\n\n${link}`);
      };
      if (!navigator.clipboard) { failed(); return; }
      navigator.clipboard.writeText(link).then(() => {
        status.textContent = 'Link copied, not sent yet. Paste it into a message:';
        alert('Location link copied. Nothing is sent yet: paste it into a message to your contacts.');
      }, failed);
    };

    // Try to use Web Share API
    if (navigator.share) {
      navigator.share({
        title: 'Emergency — My Location',
        text: `I need help. This is ${this.locationWords(MapModule.currentLocation)}: ${link}`,
        url: link,
      }).then(() => {
        status.textContent = 'Passed to your share app. Check that the message was sent:';
      }, (err) => {
        if (err && err.name === 'AbortError') status.textContent = 'Not shared. Tap Share Location to try again. Your location:';
        else copyLink();
      });
    } else {
      copyLink();
    }
  },

  notifyPack() {
    if (!MapModule.currentLocation) {
      alert('Unable to get your location. Nothing was sent.');
      return;
    }

    const { lat, lon } = MapModule.currentLocation;
    const link = `https://www.google.com/maps?q=${lat},${lon}`;

    // Get emergency contacts from profile
    const profile = Storage.getProfile();
    const contacts = profile.emergencyContacts || [];

    const age = this.oldFixAge(MapModule.currentLocation);
    let message = `EMERGENCY ALERT: I need help.\n${age ? `Last known location (${age} old)` : 'Location'}: ${link}`;
    if (contacts.length > 0) {
      message += `\n\nEmergency contacts:\n${contacts.map(c => `${c.name}: ${c.phone}`).join('\n')}`;
    }

    // Nothing goes out by itself: the rider picks who gets it. If there is no
    // share sheet, or it fails, say plainly that nothing was sent.
    const notSent = () => alert(`Nothing was sent. Call or text someone and give them this:\n\n${message}`);
    if (navigator.share) {
      navigator.share({
        title: 'Emergency Alert',
        text: message,
      }).catch((err) => { if (!err || err.name !== 'AbortError') notSent(); });
    } else {
      notSent();
    }
  },

  // Only digits and a leading + go into call and text links.
  dialNumber(phone) {
    const text = String(phone || '').trim();
    const digits = text.replace(/\D/g, '');
    return digits ? (text.startsWith('+') ? '+' : '') + digits : '';
  },

  // How old a GPS fix is ("12 min", "3 hr"), or '' while it is under 2 minutes.
  oldFixAge(fix) {
    const mins = fix && fix.at ? Math.floor((Date.now() - fix.at) / 60000) : 0;
    if (mins < 2) return '';
    return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} hr`;
  },

  // Never call an old fix "current": helpers would go to the wrong place.
  locationWords(fix) {
    const age = this.oldFixAge(fix);
    return age ? `my last known location (${age} old)` : 'my current location';
  },

  // A text message the rider still has to send. "?&body=" is read by iPhone and Android.
  locationTextHref(number) {
    const at = MapModule.currentLocation;
    const body = at
      ? `I need help. This is ${this.locationWords(at)}: https://www.google.com/maps?q=${at.lat},${at.lon}`
      : 'I need help. My phone could not get my location. Please call me.';
    return `sms:${number}?&body=${encodeURIComponent(body)}`;
  },

  renderEmergencyContacts() {
    const profile = Storage.getProfile();
    const contacts = profile.emergencyContacts || [];
    const listEl = document.getElementById('emergencyContactsList');

    if (contacts.length === 0) {
      listEl.innerHTML = '<p class="empty-state">No emergency contacts yet. Tap Add Contact.</p>';
      return;
    }

    listEl.innerHTML = contacts
      .map((c, i) => {
        const number = this.dialNumber(c.phone);
        return `
        <div class="contact-item">
          <div class="contact-info">
            <div class="contact-name">${this.escapeHtml(c.name)}</div>
            <div class="contact-phone">${this.escapeHtml(c.phone)}</div>
            <button type="button" class="contact-remove" data-index="${i}" aria-label="Remove ${this.escapeHtml(c.name)}">Remove</button>
          </div>
          ${number ? `<a href="sms:${number}" class="contact-text" data-number="${number}" aria-label="Text my location to ${this.escapeHtml(c.name)}">Text location</a>
          <a href="tel:${number}" class="contact-call" aria-label="Call ${this.escapeHtml(c.name)}">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
            </svg>
          </a>` : ''}
        </div>
      `;
      })
      .join('');
    // Built on tap so the text carries where the rider is now.
    listEl.querySelectorAll('.contact-text').forEach((a) => {
      a.addEventListener('click', () => { a.href = this.locationTextHref(a.dataset.number); });
    });
    listEl.querySelectorAll('.contact-remove').forEach((b) => {
      b.addEventListener('click', () => this.removeEmergencyContact(Number(b.dataset.index)));
    });
  },

  removeEmergencyContact(index) {
    const profile = Storage.getProfile();
    const contact = (profile.emergencyContacts || [])[index];
    if (!contact || !confirm(`Remove ${contact.name} from your emergency contacts?`)) return;
    profile.emergencyContacts.splice(index, 1);
    Storage.saveProfile(profile);
    this.renderEmergencyContacts();
    this.renderProfile();
  },

  addEmergencyContact() {
    const name = prompt('Contact name:');
    if (!name) return;
    const phone = prompt('Phone number:');
    if (!phone) return;
    // Without a number there is nothing to call or text in an emergency.
    if (this.dialNumber(phone).replace('+', '').length < 3) {
      alert('That is not a phone number. Nothing was saved.');
      return;
    }

    const profile = Storage.getProfile();
    if (!profile.emergencyContacts) profile.emergencyContacts = [];
    profile.emergencyContacts.push({ name, phone });
    Storage.saveProfile(profile);
    this.renderEmergencyContacts();
    this.renderProfile();
  },

  // --- Garage ---
  setupGarage() {
    document.getElementById('btnAddBike').addEventListener('click', () => {
      document.getElementById('bikeFormTitle').textContent = 'Add Bike';
      document.getElementById('bikeForm').reset();
      document.getElementById('bikeId').value = '';
      this.showOverlay('overlay-bike-form');
    });

    document.getElementById('closeBikeForm').addEventListener('click', () => {
      this.hideOverlay('overlay-bike-form');
    });

    document.getElementById('bikeForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.saveBike();
    });

    document.getElementById('closeBikeDetail').addEventListener('click', () => {
      this.hideOverlay('overlay-bike-detail');
    });
  },

  saveBike() {
    const id = document.getElementById('bikeId').value || Storage.genId();
    const bike = {
      id,
      make: document.getElementById('bikeMake').value,
      model: document.getElementById('bikeModel').value,
      year: parseInt(document.getElementById('bikeYear').value) || null,
      tankRange: parseInt(document.getElementById('bikeTankRange').value) || 100,
      color: document.getElementById('bikeColor').value || '',
      nickname: document.getElementById('bikeNickname').value || '',
      // Keep tenths of a mile that a ride added; parseInt used to cut them off on every edit.
      mileage: Math.round(Math.max(0, parseFloat(document.getElementById('bikeMileage').value) || 0) * 100) / 100,
      engineSize: document.getElementById('bikeEngineSize').value || '',
      tankSize: parseFloat(document.getElementById('bikeTankSize').value) || null,
      mpg: parseInt(document.getElementById('bikeMpg').value) || null,
      horsepower: parseInt(document.getElementById('bikeHorsepower').value) || null,
      weight: parseInt(document.getElementById('bikeWeight').value) || null,
      mods: document.getElementById('bikeMods').value || '',
      serviceRecords: [],
    };

    // Preserve existing service records if editing
    const existing = Storage.getBike(id);
    if (existing && existing.serviceRecords) {
      bike.serviceRecords = existing.serviceRecords;
    }

    if (Storage.saveBike(bike) === false) {
      this.toast('Bike not saved: this device is out of storage space.');
      return;
    }
    this.hideOverlay('overlay-bike-form');
    this.renderGarage();
  },

  renderGarage() {
    const bikes = Storage.getBikes();
    // Plan a Ride lists the same bikes; keep it in step with the garage.
    if (typeof RouteModule !== 'undefined' && RouteModule.populateSelectors) RouteModule.populateSelectors();
    const listEl = document.getElementById('garageList');

    if (bikes.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-container">
          <p class="empty-state">No bikes in your garage yet. Tap + to add your first bike.</p>
        </div>
      `;
      this.renderRideHistory();
      return;
    }

    listEl.innerHTML = bikes
      .map((bike) => `
        <div class="bike-card" data-bike-id="${bike.id}">
          <div class="bike-card-header">
            <div class="bike-card-icon">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="5.5" cy="17.5" r="3.5"/>
                <circle cx="18.5" cy="17.5" r="3.5"/>
                <path d="M15 6a5 5 0 0 1 5 5"/>
                <path d="M4 12a8 8 0 0 1 8-8"/>
                <path d="M8.5 17.5L12 7l3.5 10.5"/>
              </svg>
            </div>
            <div class="bike-card-info">
              <div class="bike-card-title">${this.escapeHtml(bike.nickname || `${bike.make} ${bike.model}`)}</div>
              <div class="bike-card-subtitle">${bike.year || ''} ${this.escapeHtml(bike.make)} ${this.escapeHtml(bike.model)}</div>
            </div>
          </div>
          <div class="bike-card-stats">
            <div class="bike-stat">
              <div class="bike-stat-value">${bike.mileage.toLocaleString()}</div>
              <div class="bike-stat-label">Miles</div>
            </div>
            <div class="bike-stat">
              <div class="bike-stat-value">${bike.tankRange}</div>
              <div class="bike-stat-label">Tank Range</div>
            </div>
          </div>
        </div>
      `)
      .join('');

    // Click to view detail
    listEl.querySelectorAll('.bike-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.showBikeDetail(card.dataset.bikeId);
      });
    });

    this.renderRideHistory();
  },

  showBikeDetail(bikeId) {
    const bike = Storage.getBike(bikeId);
    if (!bike) return;

    document.getElementById('bikeDetailTitle').textContent = bike.nickname || `${bike.make} ${bike.model}`;

    const content = document.getElementById('bikeDetailContent');
    content.innerHTML = `
      <div class="bike-card" style="border:none;margin-bottom:0;">
        <div class="bike-card-header">
          <div class="bike-card-icon">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="5.5" cy="17.5" r="3.5"/>
              <circle cx="18.5" cy="17.5" r="3.5"/>
              <path d="M15 6a5 5 0 0 1 5 5"/>
              <path d="M4 12a8 8 0 0 1 8-8"/>
              <path d="M8.5 17.5L12 7l3.5 10.5"/>
            </svg>
          </div>
          <div class="bike-card-info">
            <div class="bike-card-title">${bike.year || ''} ${this.escapeHtml(bike.make)} ${this.escapeHtml(bike.model)}</div>
            <div class="bike-card-subtitle">${bike.color ? this.escapeHtml(bike.color) : ''}</div>
          </div>
        </div>
        <div class="bike-card-stats">
          <div class="bike-stat">
            <div class="bike-stat-value">${bike.mileage.toLocaleString()}</div>
            <div class="bike-stat-label">Total Miles</div>
          </div>
          <div class="bike-stat">
            <div class="bike-stat-value">${bike.tankRange}</div>
            <div class="bike-stat-label">Tank Range (mi)</div>
          </div>
        </div>
      </div>

      ${this.getServiceRemindersHTML(bike)}

      ${bike.engineSize || bike.tankSize || bike.mpg || bike.horsepower || bike.weight ? `
        <hr class="divider">
        <h3 class="section-title">Bike Specs</h3>
        <div class="bike-specs">
          ${bike.engineSize ? `<div class="bike-spec-item"><div class="bike-spec-label">Engine</div><div class="bike-spec-value">${this.escapeHtml(bike.engineSize)}</div></div>` : ''}
          ${bike.tankSize ? `<div class="bike-spec-item"><div class="bike-spec-label">Tank</div><div class="bike-spec-value">${bike.tankSize} gal</div></div>` : ''}
          ${bike.mpg ? `<div class="bike-spec-item"><div class="bike-spec-label">MPG</div><div class="bike-spec-value">${bike.mpg}</div></div>` : ''}
          ${bike.horsepower ? `<div class="bike-spec-item"><div class="bike-spec-label">HP</div><div class="bike-spec-value">${bike.horsepower}</div></div>` : ''}
          ${bike.weight ? `<div class="bike-spec-item"><div class="bike-spec-label">Weight</div><div class="bike-spec-value">${bike.weight} lbs</div></div>` : ''}
          ${bike.tankSize && bike.mpg ? `<div class="bike-spec-item"><div class="bike-spec-label">Est. Range</div><div class="bike-spec-value">${Math.round(bike.tankSize * bike.mpg)} mi</div></div>` : ''}
        </div>
        ${bike.mods ? `<div class="bike-mods">${this.escapeHtml(bike.mods)}</div>` : ''}
      ` : ''}

      <hr class="divider">

      <h3 class="section-title">Service Records</h3>
      <div id="serviceRecordsList">
        ${bike.serviceRecords && bike.serviceRecords.length > 0
          ? bike.serviceRecords.map((r, i) => `
              <div class="service-record">
                <div class="service-record-info">
                  <div class="service-record-type">${this.escapeHtml(r.type)}</div>
                  <div class="service-record-date">${r.date} · ${r.miles.toLocaleString()} mi${r.cost ? ' · $' + r.cost : ''}</div>
                  ${r.notes ? `<div style="font-size:var(--text-xs);color:var(--color-text-muted);margin-top:4px;">${this.escapeHtml(r.notes)}</div>` : ''}
                </div>
                <button type="button" class="record-remove" data-index="${i}" aria-label="Remove ${this.escapeHtml(r.type)} at ${r.miles.toLocaleString()} miles">Remove</button>
              </div>
            `).join('')
          : '<p class="empty-state">No service records yet.</p>'
        }
      </div>

      <a class="btn-primary btn-large" id="btnTowBike" href="tow/?bike=${encodeURIComponent(bike.id)}#book" style="display:block;text-align:center;text-decoration:none;width:100%;margin-top:var(--space-4);">
        Broke down? Order a tow
      </a>
      <button class="btn-secondary btn-large" id="btnAddService" style="width:100%;margin-top:var(--space-2);">
        Add Service Record
      </button>
      <button class="btn-secondary btn-large" id="btnEditBike" style="width:100%;margin-top:var(--space-2);">
        Edit Bike
      </button>
      <button class="btn-secondary btn-large" id="btnDeleteBike" style="width:100%;margin-top:var(--space-2);color:var(--color-error);">
        Delete Bike
      </button>
    `;

    this.showOverlay('overlay-bike-detail');

    content.querySelectorAll('.record-remove').forEach((b) => {
      b.addEventListener('click', () => this.removeServiceRecord(bikeId, Number(b.dataset.index)));
    });

    // Service record
    document.getElementById('btnAddService').addEventListener('click', () => {
      this.addServiceRecord(bikeId);
    });

    // Edit
    document.getElementById('btnEditBike').addEventListener('click', () => {
      this.hideOverlay('overlay-bike-detail');
      document.getElementById('bikeFormTitle').textContent = 'Edit Bike';
      document.getElementById('bikeId').value = bike.id;
      document.getElementById('bikeMake').value = bike.make || '';
      document.getElementById('bikeModel').value = bike.model || '';
      document.getElementById('bikeYear').value = bike.year || '';
      document.getElementById('bikeTankRange').value = bike.tankRange || '';
      document.getElementById('bikeColor').value = bike.color || '';
      document.getElementById('bikeNickname').value = bike.nickname || '';
      document.getElementById('bikeMileage').value = bike.mileage || '';
      document.getElementById('bikeEngineSize').value = bike.engineSize || '';
      document.getElementById('bikeTankSize').value = bike.tankSize || '';
      document.getElementById('bikeMpg').value = bike.mpg || '';
      document.getElementById('bikeHorsepower').value = bike.horsepower || '';
      document.getElementById('bikeWeight').value = bike.weight || '';
      document.getElementById('bikeMods').value = bike.mods || '';
      this.showOverlay('overlay-bike-form');
    });

    // Delete
    document.getElementById('btnDeleteBike').addEventListener('click', () => {
      if (confirm('Delete this bike? This cannot be undone.')) {
        Storage.deleteBike(bikeId);
        this.hideOverlay('overlay-bike-detail');
        this.renderGarage();
      }
    });
  },

  addServiceRecord(bikeId) {
    const type = prompt('Service type (e.g., Oil Change, Tire Replacement):');
    if (!type) return;
    const entered = prompt('Mileage at service:');
    if (!entered) return;
    const miles = this.parseMiles(entered);
    if (miles === null) {
      alert('Enter the mileage as a number, like 12500. Nothing was saved.');
      return;
    }
    const notes = prompt('Notes (optional):') || '';

    const bike = Storage.getBike(bikeId);
    if (!bike.serviceRecords) bike.serviceRecords = [];
    bike.serviceRecords.unshift({
      id: Storage.genId(),
      type,
      date: Storage.today(),
      miles,
      notes,
    });

    if (Storage.saveBike(bike) === false) {
      alert('Service record not saved: this device is out of storage space.');
      return;
    }
    this.showBikeDetail(bikeId); // Re-render
  },

  // A mistyped mileage would otherwise stay forever and throw off the reminders.
  removeServiceRecord(bikeId, index) {
    const bike = Storage.getBike(bikeId);
    const record = bike?.serviceRecords?.[index];
    if (!record || !confirm(`Remove ${record.type} at ${record.miles.toLocaleString()} miles?`)) return;
    bike.serviceRecords.splice(index, 1);
    if (Storage.saveBike(bike) === false) {
      alert('Service record not removed: this device is out of storage space.');
      return;
    }
    this.showBikeDetail(bikeId); // Re-render the list and reminders
  },

  // "12,500" or "12500 mi" -> 12500. Anything else -> null (never guess a mileage).
  parseMiles(text) {
    const match = String(text).trim().match(/^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(?:mi|miles)?$/i);
    return match ? Math.round(Number(match[1].replace(/,/g, '') + (match[2] || ''))) : null;
  },

  // --- Packs ---
  setupPacks() {
    document.getElementById('btnCreatePack').addEventListener('click', () => {
      document.getElementById('packForm').reset();
      this.showOverlay('overlay-pack-form');
    });

    document.getElementById('closePackForm').addEventListener('click', () => {
      this.hideOverlay('overlay-pack-form');
    });

    document.getElementById('packForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.savePack();
    });

    document.getElementById('closePackDetail').addEventListener('click', () => {
      this.hideOverlay('overlay-pack-detail');
    });
  },

  savePack() {
    let gasInterval = document.getElementById('packGasInterval').value;
    if (gasInterval === 'custom') {
      gasInterval = parseInt(document.getElementById('packGasCustom').value) || 100;
    } else {
      gasInterval = parseInt(gasInterval);
    }

    const profile = Storage.getProfile();
    const pack = {
      id: Storage.genId(),
      name: document.getElementById('packName').value,
      gasInterval,
      captain: profile.name || 'You',
      createdAt: Date.now(),
      members: [
        {
          id: 'me',
          name: profile.name || 'You',
          level: profile.level || 'Novice',
          miles: profile.totalMiles || 0,
          isCaptain: true,
          isYou: true,
        },
      ],
    };

    if (Storage.savePack(pack) === false) {
      this.toast('Pack not saved: this device is out of storage space.');
      return;
    }
    this.hideOverlay('overlay-pack-form');
    this.renderPacks();
  },

  renderPacks() {
    const packs = Storage.getPacks();
    const listEl = document.getElementById('packList');

    if (packs.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-container">
          <p class="empty-state">No packs yet. Tap + to create a pack and add rider names.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = packs
      .map((pack) => {
        const member = pack.members.find((m) => m.isYou);
        const isCaptain = member && member.isCaptain;

        return `
        <div class="pack-card" data-pack-id="${pack.id}">
          <div class="pack-card-header">
            <div class="pack-card-title">${this.escapeHtml(pack.name)}</div>
            <span class="pack-badge ${isCaptain ? 'captain' : 'member'}">
              ${isCaptain ? 'Road Captain' : 'Member'}
            </span>
          </div>
          <div class="pack-members">
            ${pack.members.slice(0, 5).map((m) => `
              <div class="pack-member-avatar">${(m.name || '?')[0].toUpperCase()}</div>
            `).join('')}
            ${pack.members.length > 5 ? `<div class="pack-member-avatar">+${pack.members.length - 5}</div>` : ''}
          </div>
          <div class="pack-card-footer">
            <span>${pack.members.length} ${pack.members.length === 1 ? 'member' : 'members'}</span>
            <span>Gas every ${pack.gasInterval} mi</span>
          </div>
        </div>
      `;
      })
      .join('');

    listEl.querySelectorAll('.pack-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.showPackDetail(card.dataset.packId);
      });
    });
  },

  showPackDetail(packId) {
    const pack = Storage.getPack(packId);
    if (!pack) return;

    document.getElementById('packDetailTitle').textContent = pack.name;

    const content = document.getElementById('packDetailContent');
    content.innerHTML = `
      <div class="pack-card" style="border:none;">
        <div class="pack-card-header">
          <div class="pack-card-title">Gas Stop Interval</div>
          <span class="pack-badge captain">Every ${pack.gasInterval} mi</span>
        </div>
        <p style="font-size:var(--text-sm);color:var(--color-text-muted);">
          Road Captain sets gas stops based on the lowest tank range in the pack.
        </p>
      </div>

      <h3 class="section-title">Pack Members</h3>
      ${pack.members.map((m) => `
        <div class="pack-member-row">
          <div class="member-avatar">${(m.name || '?')[0].toUpperCase()}</div>
          <div class="member-info">
            <div class="member-name">
              ${this.escapeHtml(m.name)} ${m.isYou ? '(You)' : ''}
              ${m.isCaptain ? '<span style="font-size:var(--text-xs);color:var(--color-primary);margin-left:4px;">★ Captain</span>' : ''}
            </div>
            <div class="member-meta">
              <span class="member-level-badge ${m.level}">${m.level}</span>
              <span>${(m.miles || 0).toLocaleString()} mi</span>
            </div>
          </div>
        </div>
      `).join('')}

      <h3 class="section-title">Pack Stats</h3>
      <div class="profile-stats">
        <div class="profile-stat">
          <div class="profile-stat-value">${pack.members.length}</div>
          <div class="profile-stat-label">Members</div>
        </div>
        <div class="profile-stat">
          <div class="profile-stat-value">${pack.ridesLed || 0}</div>
          <div class="profile-stat-label">Rides Led</div>
        </div>
        <div class="profile-stat">
          <div class="profile-stat-value">${pack.gasInterval}</div>
          <div class="profile-stat-label">Gas Every</div>
        </div>
      </div>

      <h3 class="section-title">Emergency Contacts</h3>
      <p style="font-size:var(--text-sm);color:var(--color-text-muted);margin-bottom:var(--space-3);">
        Saved on this phone only. Other riders cannot see this.
      </p>
      ${pack.members.map((m) => {
        const profile = Storage.getProfile();
        const contact = m.isYou ? (profile.emergencyContacts || []).map(c => `${c.name}: ${c.phone}`).join(', ') : (m.emergencyContact || 'Not set');
        return `
        <div class="pack-member-row">
          <div class="member-avatar">${(m.name || '?')[0].toUpperCase()}</div>
          <div class="member-info">
            <div class="member-name">${this.escapeHtml(m.name)} ${m.isYou ? '(You)' : ''}</div>
            <div class="member-meta">Emergency: ${this.escapeHtml(contact)}</div>
          </div>
        </div>
      `;
      }).join('')}

      <button class="btn-secondary btn-large" id="btnInviteRider" style="width:100%;margin-top:var(--space-4);">
        Add Rider Name
      </button>
      <p style="font-size:var(--text-sm);color:var(--color-text-muted);text-align:center;">
        Saved on this phone only. No invite is sent.
      </p>
      <button class="btn-secondary btn-large" id="btnRateRider" style="width:100%;margin-top:var(--space-2);">
        Rate a Rider
      </button>
      <button class="btn-primary btn-large" id="btnStartGroupRide" style="margin-top:var(--space-2);">
        Start My Ride Tracking
      </button>
      <p style="font-size:var(--text-sm);color:var(--color-text-muted);text-align:center;">
        Tracks only you. Your pack is not told and cannot see you.
      </p>
      <button class="btn-secondary btn-large" id="btnDeletePack" style="width:100%;margin-top:var(--space-2);color:var(--color-error);">
        Delete Pack
      </button>
    `;

    this.showOverlay('overlay-pack-detail');

    document.getElementById('btnInviteRider').addEventListener('click', () => {
      const name = prompt('Rider name:');
      if (!name) return;
      const typed = (prompt('Riding level (Novice/Expert/Demon):', 'Novice') || '').trim().toLowerCase();
      const level = ['Novice', 'Expert', 'Demon'].find((l) => l.toLowerCase() === typed) || 'Novice';
      const entered = (prompt('Total miles:', '0') || '').trim();
      const miles = entered ? this.parseMiles(entered) : 0;
      if (miles === null) {
        alert('Enter the miles as a number, like 12500. The rider was not added.');
        return;
      }

      pack.members.push({
        id: Storage.genId(),
        name,
        level,
        miles,
        isCaptain: false,
        isYou: false,
      });

      Storage.savePack(pack);
      this.showPackDetail(packId);
      this.renderPacks();
    });

    document.getElementById('btnStartGroupRide').addEventListener('click', () => {
      this.hideOverlay('overlay-pack-detail');
      this.switchScreen('map');
      // If not already tracking, start
      if (!MapModule.isTracking) {
        document.getElementById('btnRide').click();
      }
    });

    document.getElementById('btnDeletePack').addEventListener('click', () => {
      if (confirm('Delete this pack?')) {
        Storage.deletePack(packId);
        this.hideOverlay('overlay-pack-detail');
        this.renderPacks();
      }
    });

    document.getElementById('btnRateRider').addEventListener('click', () => {
      const otherMembers = pack.members.filter(m => !m.isYou);
      if (otherMembers.length === 0) {
        alert('No other riders to rate. Add rider names to your pack first.');
        return;
      }
      const riderList = otherMembers.map((m, i) => `${i + 1}. ${m.name}`).join('\n');
      const choice = prompt(`Which rider would you like to rate?\n\n${riderList}`, '1');
      if (!choice) return;
      const rider = otherMembers[Number(choice.trim()) - 1];
      if (!rider) {
        alert('Type the number next to the rider, like 1. Nothing was rated.');
        return;
      }
      this.hideOverlay('overlay-pack-detail');
      this.showPackRating(rider.name, Storage.today(), pack.name);
    });
  },

  // --- Blog ---
  setupBlog() {
    document.getElementById('btnCreatePost').addEventListener('click', () => {
      document.getElementById('postForm').reset();
      document.getElementById('photoPreview').innerHTML = '';
      this.showOverlay('overlay-post-form');
      this.setupPhotoPreview();
    });

    document.getElementById('closePostForm').addEventListener('click', () => {
      this.hideOverlay('overlay-post-form');
    });

    document.getElementById('postForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.savePost();
    });

    document.querySelectorAll('#blogFilters .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#blogFilters .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        this.currentBlogCategory = chip.dataset.cat;
        this.renderBlog();
      });
    });
  },

  savePost() {
    if (this.postSaving) return; // a second tap while the photo is still shrinking
    const profile = Storage.getProfile();
    const photoInput = document.getElementById('postPhoto');
    const file = photoInput.files && photoInput.files[0];
    if (!file) return this._savePostWithPhoto(profile, null);

    this.postSaving = true;
    this.shrinkPhoto(file, 1280)
      .then((photo) => this._savePostWithPhoto(profile, photo))
      .catch(() => this.toast("Couldn't read that photo, so nothing was posted. Try a JPG or PNG."))
      .finally(() => { this.postSaving = false; });
  },

  /* Phone photos are several MB, which fills the browser's storage and stops later rides and
     bikes from saving. Every stored photo is scaled to maxSide pixels and saved as a JPEG. */
  shrinkPhoto(file, maxSide) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Not a readable image'));
        img.onload = () => {
          const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject(new Error('No canvas'));
          ctx.fillStyle = '#fff'; // JPEG has no transparency
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  },

  _savePostWithPhoto(profile, photoData) {
    const post = {
      id: Storage.genId(),
      title: document.getElementById('postTitle').value,
      category: document.getElementById('postCategory').value,
      content: document.getElementById('postContent').value,
      author: profile.name || 'Anonymous',
      authorLevel: profile.level || 'Novice',
      date: Storage.today(),
      photo: photoData,
      likes: 0,
      liked: false,
      comments: [],
    };

    if (!Storage.savePost(post)) {
      this.toast('Not posted: this device is out of storage space.');
      return;
    }
    this.hideOverlay('overlay-post-form');
    this.renderBlog();
  },

  // Photo preview handler
  setupPhotoPreview() {
    const photoInput = document.getElementById('postPhoto');
    const preview = document.getElementById('photoPreview');
    if (!photoInput) return;
    photoInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        const reader = new FileReader();
        reader.onload = (ev) => {
          preview.innerHTML = `<img src="${ev.target.result}" style="width:100%;border-radius:var(--radius-md);margin-top:var(--space-2);">`;
        };
        reader.readAsDataURL(e.target.files[0]);
      } else {
        preview.innerHTML = '';
      }
    });
  },

  toggleLike(postId) {
    const posts = Storage.getPosts();
    const post = posts.find(p => p.id === postId);
    if (!post) return;

    if (post.liked) {
      post.likes = (post.likes || 0) - 1;
      post.liked = false;
    } else {
      post.likes = (post.likes || 0) + 1;
      post.liked = true;
    }
    Storage.set(Storage.KEYS.POSTS, posts);
    this.renderBlog();
  },

  // Posts and their photos stay on this phone, so this is how a rider frees the space.
  deletePost(postId) {
    const post = Storage.getPosts().find(p => p.id === postId);
    if (!post || !confirm(`Delete "${post.title}"? This cannot be undone.`)) return;
    if (Storage.deletePost(postId) === false) {
      this.toast('Post not deleted. This device would not save the change.');
      return;
    }
    this.renderBlog();
  },

  addComment(postId) {
    const comment = prompt('Add a comment:');
    if (!comment) return;

    const profile = Storage.getProfile();
    const posts = Storage.getPosts();
    const post = posts.find(p => p.id === postId);
    if (!post) return;

    if (!post.comments) post.comments = [];
    post.comments.push({
      author: profile.name || 'Anonymous',
      text: comment,
      date: Storage.today(),
    });
    Storage.set(Storage.KEYS.POSTS, posts);
    this.renderBlog();
  },

  renderBlog() {
    const posts = Storage.getPosts();
    const listEl = document.getElementById('blogList');
    const demoTitles = new Set([
      'My 2023 Street Glide',
      'Sunday Pack Ride - 8 Riders',
      'Mt. Lemmon Sunset Run',
      'Catalina Highway - Best Twisties in Tucson'
    ]);

    const filtered = this.currentBlogCategory === 'all'
      ? posts
      : posts.filter((p) => p.category === this.currentBlogCategory);

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-container">
          <p class="empty-state">No posts yet. Tap + to share your bike, pack, or ride photos.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered
      .map((post) => {
        const catLabels = { bike: 'My Bike', pack: 'My Pack', ride: 'Ride Photos', event: 'Event', destination: 'Destination', rides: 'Ride', events: 'Event', destinations: 'Destination' };
        const catLabel = catLabels[post.category] || post.category;
        const authorInitial = (post.author || '?')[0].toUpperCase();
        const likeClass = post.liked ? 'liked' : '';
        const likeIcon = post.liked ? '♥' : '♡';
        const sample = post.sample === true || demoTitles.has(post.title);

        return `
        <div class="social-post" data-post-id="${post.id}">
          <div class="social-post-header">
            <div class="social-avatar">${authorInitial}</div>
            <div class="social-author">
              <div class="social-author-name">${this.escapeHtml(post.author)}</div>
              <div class="social-post-date">${post.date} · ${catLabel}</div>
            </div>
            ${sample ? '<span class="sample-badge">Sample</span>' : ''}
          </div>
          ${post.photo ? `<div class="social-post-photo"><img src="${post.photo}" alt="${this.escapeHtml(post.title)}"></div>` : ''}
          <div class="social-post-body">
            <div class="social-post-title">${this.escapeHtml(post.title)}</div>
            <div class="social-post-caption">${this.escapeHtml(post.content)}</div>
          </div>
          <div class="social-post-actions">
            <button class="social-action like-btn ${likeClass}" data-post-id="${post.id}">
              <span class="like-icon">${likeIcon}</span>
              <span class="like-count">${post.likes || 0}</span>
            </button>
            <button class="social-action comment-btn" data-post-id="${post.id}">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
              <span>${(post.comments || []).length}</span>
            </button>
            <button type="button" class="social-action delete-btn" data-post-id="${post.id}" aria-label="Delete post ${this.escapeHtml(post.title)}">Delete</button>
          </div>
          ${(post.comments || []).length > 0 ? `
            <div class="social-comments">
              ${post.comments.map(c => `
                <div class="social-comment">
                  <span class="comment-author">${this.escapeHtml(c.author)}:</span>
                  <span class="comment-text">${this.escapeHtml(c.text)}</span>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
      })
      .join('');

    // Like buttons
    listEl.querySelectorAll('.like-btn').forEach(btn => {
      btn.addEventListener('click', () => this.toggleLike(btn.dataset.postId));
    });

    listEl.querySelectorAll('.delete-btn').forEach(btn => {
      btn.addEventListener('click', () => this.deletePost(btn.dataset.postId));
    });

    // Comment buttons
    listEl.querySelectorAll('.comment-btn').forEach(btn => {
      btn.addEventListener('click', () => this.addComment(btn.dataset.postId));
    });
  },

  // --- Profile ---
  setupProfile() {
    // Edit profile button is rendered dynamically
    document.getElementById('closeProfileForm').addEventListener('click', () => {
      this.hideOverlay('overlay-profile-form');
    });

    document.getElementById('profileForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.saveProfile();
    });

    // Profile pic upload
    this.setupProfilePicUpload();
  },

  renderProfile() {
    const profile = Storage.getProfile();
    const packs = Storage.getPacks();
    const packsRidden = packs.length;
    const packsLed = packs.filter(pack => pack.members?.some(member => member.isYou && member.isCaptain)).length;
    const contentEl = document.getElementById('profileContent');
    let accountEmail = '';
    try {
      accountEmail = JSON.parse(RideSessionStore.getItem('sicc-ride-auth-session'))?.user?.email || '';
    } catch {}

    const initials = (profile.name || 'R')[0].toUpperCase();

    contentEl.innerHTML = `
      <div class="profile-header">
        ${profile.profilePic
          ? `<div class="profile-avatar" style="background:url('${profile.profilePic}')center/cover;width:80px;height:80px;"></div>`
          : `<div class="profile-avatar">${initials}</div>`
        }
        <div class="profile-name">${this.escapeHtml(profile.name || 'Rider')}</div>
        <button type="button" class="dads-tally dads-tally-lg" data-dads-tally data-dads-goto="dadsCard" aria-label="Your Dads Don't Quit points"><i aria-hidden="true">&#9829;</i><b>&ndash;</b><span>Dads Don't Quit points</span></button>
        <div class="profile-level ${profile.level || 'Novice'}">${profile.level || 'Novice'}</div>
        <div class="profile-region">${this.escapeHtml(profile.region || 'Set your region')}</div>
        ${accountEmail ? `<div class="profile-account">Signed in as ${this.escapeHtml(accountEmail)}</div>` : ''}
      </div>

      <div class="profile-stats">
        <div class="profile-stat">
          <div class="profile-stat-value">${(profile.totalMiles || 0).toLocaleString()}</div>
          <div class="profile-stat-label">Total Miles</div>
        </div>
        <div class="profile-stat">
          <div class="profile-stat-value">${packsRidden}</div>
          <div class="profile-stat-label">Packs Ridden</div>
        </div>
        <div class="profile-stat">
          <div class="profile-stat-value">${packsLed}</div>
          <div class="profile-stat-label">Packs Led</div>
        </div>
      </div>

      ${profile.bio ? `<p style="font-size:var(--text-sm);color:var(--color-text-muted);text-align:center;margin-bottom:var(--space-4);">${this.escapeHtml(profile.bio)}</p>` : ''}

      <section class="dads-card" id="dadsCard" aria-label="Dads Don't Quit"></section>

      <button class="btn-primary btn-large" id="btnEditProfile">Edit Profile</button>
      <button class="btn-secondary btn-large" id="btnManageContacts" style="margin-top:var(--space-2);">Emergency Contacts</button>
      <button class="btn-secondary btn-large btn-sign-out" id="btnSignOut" style="margin-top:var(--space-2);">Sign Out</button>

      <div class="leaderboard-section">
        <h3>Leaderboard</h3>
        <p class="leaderboard-note">Preview only: riders marked Sample are made up. Only your miles are real.</p>
        <div class="leaderboard-tabs">
          <button class="chip active" id="lbLocal">Local</button>
          <button class="chip" id="lbRegional">Regional</button>
          <button class="chip" id="lbNational">National</button>
        </div>
        <div id="leaderboardList"></div>
      </div>
    `;

    // Edit profile
    document.getElementById('btnEditProfile').addEventListener('click', () => {
      document.getElementById('profileName').value = profile.name || '';
      document.getElementById('profileLevel').value = profile.level || 'Novice';
      document.getElementById('profileGasInterval').value = profile.gasInterval || 100;
      document.getElementById('profileRegion').value = profile.region || '';
      document.getElementById('profileBio').value = profile.bio || '';
      this.showOverlay('overlay-profile-form');
    });

    // Emergency contacts
    document.getElementById('btnManageContacts').addEventListener('click', () => {
      this.showOverlay('overlay-emergency');
      this.renderEmergencyContacts();
      document.getElementById('locationDisplay').style.display = 'none'; // no stale share status
    });

    document.getElementById('btnSignOut').addEventListener('click', () => this.signOut());

    this.renderDads(document.getElementById('dadsCard'), { withPoints: true });
    this.refreshDadsTally();

    // Leaderboard
    this.renderLeaderboard('local');

    document.getElementById('lbLocal').addEventListener('click', () => {
      this.setLeaderboardTab('local');
    });
    document.getElementById('lbRegional').addEventListener('click', () => {
      this.setLeaderboardTab('regional');
    });
    document.getElementById('lbNational').addEventListener('click', () => {
      this.setLeaderboardTab('national');
    });
  },

  // The "SIC Cycles Shop (staff)" link stays hidden for riders and buyers. It shows only
  // when the shop database says this login is on the shop staff list. (The shop pages
  // check this again themselves; hiding the link just keeps riders out of a dead end.)
  async showStaffLinkIfStaff() {
    const link = document.getElementById('shopStaffLink');
    if (!link) return;
    try {
      const session = await RideAuth.session();
      const config = window.SICC_RIDE_SUPABASE;
      const response = await fetch(`${config.url}/rest/v1/rpc/shop_has_staff_access`, {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { apikey: config.anonKey, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: '{}'
      });
      link.hidden = !(response.ok && (await response.json()) === true);
    } catch { link.hidden = true; }
  },

  setupShop() {
    document.getElementById('closeShopDetail')?.addEventListener('click', () => this.hideOverlay('overlay-shop-detail'));
    document.getElementById('closeCart')?.addEventListener('click', () => this.hideOverlay('overlay-cart'));
    document.getElementById('btnCart')?.addEventListener('click', () => { this.renderCart(); this.showOverlay('overlay-cart'); });
    document.getElementById('btnBookInstall')?.addEventListener('click', () => this.openInstallRequest());
    document.getElementById('btnShopGarage')?.addEventListener('click', () => this.switchScreen('garage'));
    document.querySelectorAll('[data-product]').forEach(button => button.addEventListener('click', () => this.openShopProduct(button.dataset.product)));
    document.querySelectorAll('#serviceRail [data-category]').forEach(button => button.addEventListener('click', () => {
      this.shopCategory = button.dataset.category;
      document.querySelectorAll('#serviceRail button').forEach(item => item.classList.toggle('active', item === button));
      this.renderShopProducts();
    }));
    document.querySelectorAll('#serviceRail [data-link]').forEach(button => button.addEventListener('click', () => window.open(button.dataset.link, '_blank', 'noopener')));
    this.renderDads(document.getElementById('shopDads'), { withPoints: false });
  },

  // ===== DADS DON'T QUIT (Dollars for Dads, ManUp Movement) =====
  // Giving goes through the SIC Cycles store (siccycles.com cart links from d4d.js).
  // Nothing is charged in RIDE: every button opens the store's checkout, where the
  // rider pays. Points come from the shop server once Shopify reports the order paid.
  dadsMember() {
    try { return RideAuth.read()?.user?.id || ''; } catch { return ''; }
  },

  renderDads(el, { withPoints } = {}) {
    if (!el || !window.D4D) return;
    const D = window.D4D;
    const member = this.dadsMember();
    const amounts = [10, 20, 30, 50, 100];
    const money = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
    el.innerHTML = `
      <div class="dads-head">
        <div><div class="dads-kicker">Dollars for Dads &middot; ManUp Movement</div><h3>Dads Don't Quit</h3></div>
        ${withPoints ? '<span class="dads-badge" data-k="tier">Supporter Brother</span>' : ''}
      </div>
      ${withPoints ? `
        <div class="dads-points"><b data-k="points">&ndash;</b><span>points</span></div>
        <div class="dads-progress" data-k="progressBox" hidden><div class="dads-bar"><i data-k="bar"></i></div><small data-k="next"></small></div>` : ''}
      <p class="dads-sub">Every $1 you give, and every $1 you spend on ManUp merch, is 1 point. Gifts check out at the SIC Cycles store and go to ManUp Movement.</p>
      ${withPoints ? '<p class="dads-store" data-k="store" hidden></p>' : ''}
      <div class="dads-amounts" role="group" aria-label="Gift amount">
        ${amounts.map(a => `<button type="button" class="chip${a === 30 ? ' active' : ''}" data-dads-amount="${a}">$${a}</button>`).join('')}
        <label class="dads-other">Other $<input type="number" inputmode="numeric" min="1" max="${D.MAX_GIFT}" step="1" placeholder="20" data-k="other" aria-label="Other amount in dollars"></label>
      </div>
      <a class="btn-primary btn-large dads-give" data-k="give" target="_blank" rel="noopener noreferrer">Give $30 to Dollars for Dads</a>
      <details class="dads-roundup">
        <summary>Round up for Dads</summary>
        <label>What did you spend? <input type="text" inputmode="decimal" placeholder="37.40" data-k="spent" aria-label="Amount you spent"></label>
        <div class="dads-round-choices" data-k="choices"><small>Enter an amount to see your round-up.</small></div>
      </details>
      <a class="dads-alt" href="${D.MANUP_DONATE}" target="_blank" rel="noopener noreferrer">Or give on manup-movement.org (PayPal)</a>
      <small class="dads-note">Points for gifts made on manup-movement.org are added by SIC Cycles.</small>
      ${withPoints ? '<ul class="dads-tiers" data-k="tiers"></ul><div class="dads-status" data-k="status" role="status"></div>' : ''}
    `;
    const k = name => el.querySelector(`[data-k="${name}"]`);
    const give = k('give');
    const setAmount = n => {
      const link = D.donateLink(n, { member, how: 'RIDE app' });
      if (link) { give.href = link; give.textContent = `Give ${money(n)} to Dollars for Dads`; give.removeAttribute('aria-disabled'); }
      else { give.removeAttribute('href'); give.textContent = `Pick an amount from $1 to $${D.MAX_GIFT}`; give.setAttribute('aria-disabled', 'true'); }
    };
    el.querySelectorAll('[data-dads-amount]').forEach(button => button.addEventListener('click', () => {
      el.querySelectorAll('[data-dads-amount]').forEach(b => b.classList.toggle('active', b === button));
      k('other').value = '';
      setAmount(Number(button.dataset.dadsAmount));
    }));
    k('other').addEventListener('input', () => {
      el.querySelectorAll('[data-dads-amount]').forEach(b => b.classList.remove('active'));
      setAmount(Number(k('other').value));
    });
    k('spent').addEventListener('input', () => {
      const choices = D.roundUpChoices(k('spent').value);
      const box = k('choices');
      if (!choices.length) {
        box.innerHTML = `<small>${String(k('spent').value).trim() ? 'Already a round number. Pick an amount above instead.' : 'Enter an amount to see your round-up.'}</small>`;
        return;
      }
      box.innerHTML = choices.map(c => `<a class="btn-secondary dads-round" target="_blank" rel="noopener noreferrer" href="${this.escapeHtml(D.donateLink(c.add, { member, how: 'Round-up' }))}">Add ${money(c.add)} <small>${money(c.total)} total, next $${c.step}</small></a>`).join('');
    });
    setAmount(30);
    if (withPoints) this.loadDadsPoints(el);
  },

  // One read of the rider's points, shared by the profile card and the tallies.
  // Kept a minute so switching tabs doesn't ask the server every time.
  // Resolves to the points object, 'off' (server not set up yet) or null (failed).
  fetchDads(force) {
    if (!force && this._dadsFetch && Date.now() - this._dadsFetch.at < 60000) return this._dadsFetch.p;
    const p = (async () => {
      try {
        const session = await RideAuth.session();
        const config = window.SICC_RIDE_SUPABASE;
        const response = await fetch(`${config.url}/rest/v1/rpc/ride_my_dads`, {
          method: 'POST', signal: AbortSignal.timeout(15000),
          headers: { apikey: config.anonKey, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
          body: '{}'
        });
        if (response.status === 404) return 'off';
        if (!response.ok) throw new Error(String(response.status));
        return await response.json();
      } catch { return null; }
    })();
    this._dadsFetch = { at: Date.now(), p };
    p.then(r => { if (r === null && this._dadsFetch?.p === p) this._dadsFetch = null; });
    return p;
  },

  // The points tally on the Shop header and the profile. A tap opens the Dads card.
  async refreshDadsTally() {
    const tallies = document.querySelectorAll('[data-dads-tally]');
    tallies.forEach(t => {
      if (t.dataset.wired) return;
      t.dataset.wired = '1';
      t.addEventListener('click', () => {
        const target = document.getElementById(t.dataset.dadsGoto);
        if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); const d = target.querySelector('details'); if (d && t.dataset.dadsGoto === 'shopDads') d.open = true; }
      });
    });
    const data = await this.fetchDads();
    document.querySelectorAll('[data-dads-tally]').forEach(t => {
      const b = t.querySelector('b');
      const ok = data && typeof data === 'object';
      b.textContent = ok ? Number(data.points || 0).toLocaleString() : '\u2013';
      const tier = ok ? (D4D.tierFor(data.donated).current?.name || 'Supporter Brother') : '';
      t.title = ok ? `${tier}: ${b.textContent} Dads Don't Quit points` : data === 'off' ? 'Points show here once SIC Cycles turns them on' : "Couldn't load your points right now";
      t.setAttribute('aria-label', t.title);
    });
  },

  async loadDadsPoints(el) {
    const D = window.D4D;
    const k = name => el.querySelector(`[data-k="${name}"]`);
    const show = data => {
      const tiers = Array.isArray(data?.tiers) && data.tiers.length ? data.tiers
        : D.TIERS.map(t => ({ min: t.min, name: t.name, gift: t.gift, earned: false, given: false }));
      const donated = Number(data?.donated || 0);
      const earned = t => !!t.earned || donated >= Number(t.min);
      const reached = tiers.filter(earned).pop();
      const next = tiers.find(t => !earned(t));
      k('points').textContent = data ? Number(data.points || 0).toLocaleString() : '–';
      k('tier').textContent = reached ? reached.name : 'Supporter Brother';
      if (next) {
        const prev = reached ? Number(reached.min) : 0;
        k('progressBox').hidden = false;
        k('bar').style.width = `${Math.max(0, Math.min(100, ((donated - prev) / (Number(next.min) - prev)) * 100))}%`;
        k('next').textContent = `$${(Math.ceil((Number(next.min) - donated) * 100) / 100).toLocaleString()} more to ${next.name} (${String(next.gift).toLowerCase()})`;
      } else {
        k('progressBox').hidden = !reached; k('bar').style.width = '100%'; k('next').textContent = 'Top tier reached. Thank you!';
      }
      k('tiers').innerHTML = tiers.map(t => {
        const state = t.given ? 'Handed out' : earned(t) ? 'Earned. SIC Cycles will get it to you' : `Give $${Number(t.min).toLocaleString()} total`;
        return `<li class="${earned(t) ? 'earned' : ''}"><strong>${this.escapeHtml(t.name)}</strong><span>${this.escapeHtml(t.gift)}</span><small>${this.escapeHtml(state)}</small></li>`;
      }).join('');
    };
    show(null);
    const data = await this.fetchDads();
    if (!el.isConnected) return;
    if (data === 'off') { k('status').textContent = 'Points show here once SIC Cycles turns them on.'; return; }
    if (!data) { k('status').textContent = "Couldn't load your points right now. Your gifts still count."; return; }
    show(data);
    // One account for siccycles.com and RIDE: say so, and show store-spend points.
    const store = Number(data.store || 0);
    const storeLine = k('store');
    if (storeLine && (store > 0 || data.store_linked)) {
      storeLine.hidden = false;
      storeLine.textContent = store > 0
        ? `Includes ${Math.floor(store).toLocaleString()} points from your siccycles.com orders. Your store account and RIDE are one account.`
        : 'Your siccycles.com store account and RIDE are one account. Store orders earn points here too.';
    }
    k('status').textContent = 'New points show once the store marks your order paid.';
  },

  renderShop() {
    const bike = Storage.getBikes()[0];
    const bikeName = document.getElementById('shopBikeName');
    if (bikeName) bikeName.textContent = bike ? `${bike.year || ''} ${bike.make || ''} ${bike.model || ''}`.trim() : 'Add a bike to check fit';
    this.renderShopProducts();
    this.updateCartCount();
  },

  renderShopProducts() {
    const target = document.getElementById('shopProducts');
    if (!target) return;
    const products = this.shopCategory === 'all' ? this.shopProducts : this.shopProducts.filter(product => product.category === this.shopCategory);
    target.innerHTML = products.map(product => `
      <button class="shop-product-row" data-shop-id="${product.id}">
        <span class="shop-product-icon">${product.icon}</span>
        <span class="shop-product-copy"><strong>${this.escapeHtml(product.name)}</strong><small>${this.escapeHtml(product.fit)}</small></span>
        <span class="shop-product-price">${product.price !== null ? '$' + product.price.toLocaleString(undefined, { minimumFractionDigits: 2 }) : 'Quote'}<small>${product.install}</small></span>
        <span class="row-chevron">&rsaquo;</span>
      </button>`).join('') || '<p class="empty-state">More compatible options are being curated.</p>';
    target.querySelectorAll('[data-shop-id]').forEach(button => button.addEventListener('click', () => this.openShopProduct(button.dataset.shopId)));
  },

  openShopProduct(id) {
    const product = this.shopProducts.find(item => item.id === id);
    if (!product) return;
    const target = document.getElementById('shopDetailContent');
    target.innerHTML = `<div class="shop-detail-mark">${product.icon}</div><h2>${this.escapeHtml(product.name)}</h2><p>${this.escapeHtml(product.description)}</p><div class="detail-price"><span>Published part price</span><strong>${product.price !== null ? '$' + product.price.toLocaleString(undefined, { minimumFractionDigits: 2 }) : 'Not published'}</strong></div><div class="detail-price"><span>Fitment / service</span><strong>${product.install}</strong></div><p class="fit-note">${this.escapeHtml(product.fit)}<br>No appointment or installed price is promised until SIC Cycles confirms it.</p><button class="btn-primary btn-large" id="addShopItem">Add to quote request</button>`;
    document.getElementById('addShopItem').addEventListener('click', () => {
      const cart = Storage.getCart();
      if (!cart.includes(id)) cart.push(id);
      Storage.saveCart(cart);
      this.updateCartCount();
      this.hideOverlay('overlay-shop-detail');
    });
    this.showOverlay('overlay-shop-detail');
  },

  updateCartCount() {
    const count = document.getElementById('cartCount');
    if (count) count.textContent = Storage.getCart().length;
  },

  renderCart() {
    const items = Storage.getCart().map(id => this.shopProducts.find(product => product.id === id)).filter(Boolean);
    const target = document.getElementById('cartContent');
    target.innerHTML = items.length ? `${items.map(product => `<div class="cart-row"><div><strong>${this.escapeHtml(product.name)}</strong><small>${this.escapeHtml(product.install)}</small></div><button data-remove-cart="${product.id}">Remove</button></div>`).join('')}<button class="btn-primary btn-large" id="cartBookInstall">Email quote to SIC Cycles</button><a class="btn-secondary btn-large shop-call" href="tel:+15204204214">Call (520) 420-4214</a>` : '<div class="empty-state-container"><p class="empty-state">Your quote list is empty. Add a verified product or service request first.</p></div>';
    target.querySelectorAll('[data-remove-cart]').forEach(button => button.addEventListener('click', () => {
      Storage.saveCart(Storage.getCart().filter(id => id !== button.dataset.removeCart));
      this.updateCartCount();
      this.renderCart();
    }));
    document.getElementById('cartBookInstall')?.addEventListener('click', () => this.openInstallRequest());
  },

  openInstallRequest() {
    const items = Storage.getCart();
    if (!items.length) {
      this.showOverlay('overlay-cart');
      this.renderCart();
      return;
    }
    const profile = Storage.getProfile();
    const bike = Storage.getBikes()[0] || null;
    const products = items.map(id => this.shopProducts.find(product => product.id === id)).filter(Boolean);
    const request = { id: Storage.genId(), createdAt: new Date().toISOString(), items, rider: profile.name, bike, status: 'email-opened' };
    Storage.saveInstallRequest(request);
    this.hideOverlay('overlay-cart');
    const bikeLine = bike ? `${bike.year || ''} ${bike.make || ''} ${bike.model || ''}`.trim() : 'Motorcycle details not added yet';
    const body = [
      'RIDE by SIC Cycles - install quote request',
      '',
      `Rider: ${profile.name || 'Rider'}`,
      `Motorcycle: ${bikeLine}`,
      `Requested: ${products.map(product => product.name).join(', ')}`,
      '',
      'Please contact me to confirm fitment, installed price, and availability.'
    ].join('\n');
    const mailtoUrl = `mailto:info@siccycles.com?subject=${encodeURIComponent('RIDE install quote request')}&body=${encodeURIComponent(body)}`;
    // RIDE can't tell whether an email app opened or Send was pressed, so the list stays.
    this.toast('Not sent yet: press Send in your email. No email app? Call (520) 420-4214. Your list is kept.');
    window.open(mailtoUrl, '_self');
  },

  async signOut() {
    if (RiderCloud.meta?.dirty && !confirm('Profile or Garage changes have not saved online. They will remain on this device. Sign out anyway?')) return;
    const sessionKey = 'sicc-ride-auth-session';
    let session;
    try {
      session = JSON.parse(RideSessionStore.getItem(sessionKey));
    } catch {
      session = null;
    }

    const config = window.SICC_RIDE_SUPABASE || {};
    try {
      if (session?.access_token) {
        await fetch(`${config.url}/auth/v1/logout`, {
          method: 'POST',
          headers: {
            apikey: config.anonKey,
            Authorization: `Bearer ${session.access_token}`
          }
        });
      }
    } finally {
      RideSessionStore.removeItem(sessionKey);
      location.replace('auth.html');
    }
  },

  setLeaderboardTab(scope) {
    document.querySelectorAll('.leaderboard-tabs .chip').forEach((c) => c.classList.remove('active'));
    document.getElementById('lb' + scope.charAt(0).toUpperCase() + scope.slice(1)).classList.add('active');
    this.renderLeaderboard(scope);
  },

  renderLeaderboard(scope) {
    const riders = Storage.getLeaderboard(scope).slice().sort((a, b) => b.miles - a.miles);
    const listEl = document.getElementById('leaderboardList');

    listEl.innerHTML = riders
      .map((rider, idx) => {
        const rank = idx + 1;
        const rankClass = rank <= 3 ? `top-${rank}` : '';
        return `
          <div class="leaderboard-row" ${rider.isYou ? 'style="border:1px solid var(--color-primary);"' : ''}>
            <div class="leaderboard-rank ${rankClass}">${rank}</div>
            <div class="leaderboard-name">
              ${this.escapeHtml(rider.name)}
              ${rider.isYou ? '<span style="font-size:var(--text-xs);color:var(--color-primary);margin-left:4px;">(You)</span>' : '<span class="sample-badge" style="margin-left:4px;">Sample</span>'}
              <span class="member-level-badge ${rider.level}" style="margin-left:4px;font-size:9px;">${rider.level}</span>
            </div>
            <div class="leaderboard-miles">${rider.miles.toLocaleString()} mi</div>
          </div>
        `;
      })
      .join('');
  },

  saveProfile() {
    const profile = Storage.getProfile();
    profile.name = document.getElementById('profileName').value;
    profile.level = document.getElementById('profileLevel').value;
    profile.gasInterval = parseInt(document.getElementById('profileGasInterval').value);
    profile.region = document.getElementById('profileRegion').value;
    profile.bio = document.getElementById('profileBio').value;
    if (Storage.saveProfile(profile) === false) {
      this.toast('Profile not saved: this device is out of storage space.');
      return;
    }
    this.hideOverlay('overlay-profile-form');
    this.renderProfile();
    this.updateTotalMiles();
  },

  setupProfilePicUpload() {
    const picInput = document.getElementById('profilePic');
    const preview = document.getElementById('profilePicPreview');
    if (!picInput) return;
    picInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) { preview.innerHTML = ''; return; }
      this.shrinkPhoto(file, 400).then((photo) => {
        const profile = Storage.getProfile();
        profile.profilePic = photo;
        if (!Storage.saveProfile(profile)) {
          preview.innerHTML = '';
          this.toast('Picture not saved: this device is out of storage space.');
          return;
        }
        preview.innerHTML = `<img src="${photo}" style="width:100%;border-radius:var(--radius-md);margin-top:var(--space-2);">`;
        this.renderProfile();
      }).catch(() => {
        preview.innerHTML = '';
        this.toast("Couldn't read that picture. Try a JPG or PNG.");
      });
    });
  },

  updateTotalMiles() {
    const profile = Storage.getProfile();
    const el = document.getElementById('totalMiles');
    if (el) el.textContent = (profile.totalMiles || 0).toLocaleString();
  },

  // --- Service Reminders ---
  getServiceRemindersHTML(bike) {
    const reminders = [];
    const mileage = bike.mileage || 0;

    // "Last" means the highest mileage, not the record typed in most recently:
    // riders add older services later.
    const services = bike.serviceRecords || [];
    const lastMatching = test => services
      .filter(s => test(s.type.toLowerCase()))
      .sort((a, b) => (b.miles || 0) - (a.miles || 0))[0];
    const lastService = word => lastMatching(type => type.includes(word));
    // "DOT 4" or "brake and clutch fluid" is a fluid flush, not a pad or rotor check.
    const fluidWords = /\bbrakes?\s*(?:(?:and|&|\/|\+)\s*clutch\s*)?-?\s*fluid|\bpads\s*(?:and|&|\+)\s*fluid|\bdot\s?[345](?:\.1)?\b/g;

    // Find last oil change
    // Whole word, so "coil" is not oil. Fork oil is not an engine oil change.
    const lastOil = lastMatching(type => /\boil/.test(type.replace(/\bfork oil/g, '')));
    if (lastOil) {
      const milesSinceOil = mileage - (lastOil.miles || 0);
      if (milesSinceOil >= 4000) {
        reminders.push({
          text: `Oil change overdue — ${milesSinceOil.toLocaleString()} miles since last change`,
          urgent: milesSinceOil >= 5000,
        });
      } else if (milesSinceOil >= 3500) {
        reminders.push({
          text: `Oil change due soon — ${milesSinceOil.toLocaleString()} miles since last change`,
          urgent: false,
        });
      }
    } else {
      reminders.push({
        text: 'No oil change recorded — add a service record',
        urgent: true,
      });
    }

    // Find last tire replacement
    const lastTire = lastService('tire');
    if (lastTire) {
      const milesSinceTire = mileage - (lastTire.miles || 0);
      if (milesSinceTire >= 8000) {
        reminders.push({
          text: `Tire replacement due — ${milesSinceTire.toLocaleString()} miles on current tires`,
          urgent: milesSinceTire >= 10000,
        });
      }
    }

    // Brake check
    const lastBrake = lastMatching(type => /\bbrake/.test(type.replace(fluidWords, '')));
    if (lastBrake) {
      const milesSinceBrake = mileage - (lastBrake.miles || 0);
      if (milesSinceBrake >= 12000) {
        reminders.push({
          text: `Brake check recommended — ${milesSinceBrake.toLocaleString()} miles since last brake service`,
          urgent: false,
        });
      }
    }

    // Chain and brake fluid only remind after one has been logged (many bikes are belt drive).
    const lastChain = lastMatching(type => /\bchain/.test(type.replace(/\b(?:cam|timing|primary) chain/g, '')));
    if (lastChain) {
      const milesSinceChain = mileage - (lastChain.miles || 0);
      if (milesSinceChain >= 500) {
        reminders.push({
          text: `Chain clean and lube due — ${milesSinceChain.toLocaleString()} miles since last chain service`,
          urgent: milesSinceChain >= 1000,
        });
      }
    }

    // Brake fluid ages with time, not miles.
    const lastFluid = lastMatching(type => type.search(fluidWords) !== -1);
    if (lastFluid) {
      const months = Math.floor((Date.now() - Date.parse(lastFluid.date)) / (30.44 * 24 * 60 * 60 * 1000));
      if (months >= 24) {
        reminders.push({
          text: `Brake fluid change due — ${months} months since last change`,
          urgent: false,
        });
      }
    }

    if (reminders.length === 0) return '';

    return `
      <hr class="divider">
      <h3 class="section-title">Service Reminders</h3>
      ${reminders.map(r => `
        <div class="service-reminder" style="${r.urgent ? '' : 'background:rgba(150,66,25,0.08);border-color:rgba(150,66,25,0.2);'}">
          <div class="service-reminder-icon" style="${r.urgent ? '' : 'background:var(--color-warning);'}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>
          </div>
          <div class="service-reminder-text">${this.escapeHtml(r.text)}</div>
        </div>
      `).join('')}
    `;
  },

  // --- Ride History ---
  renderRideHistory() {
    const rides = Storage.getRides();
    const sectionEl = document.getElementById('rideHistorySection');
    const listEl = document.getElementById('rideHistoryList');
    if (!sectionEl || !listEl) return;

    if (rides.length === 0) {
      sectionEl.style.display = 'none';
      return;
    }

    sectionEl.style.display = 'block';
    listEl.innerHTML = rides.slice(0, 10).map(ride => {
      const duration = typeof ride.duration === 'number'
        ? (ride.duration ? ride.duration + ' min' : '')
        : (ride.duration || '');
      const meta = [ride.date, ride.bikeName, duration]
        .filter(Boolean)
        .map(value => this.escapeHtml(String(value)))
        .join(' · ');
      return `
      <div class="ride-history-card">
        <div class="ride-history-info">
          <div class="ride-history-route">${this.escapeHtml(ride.route || 'Unknown route')}</div>
          <div class="ride-history-meta">${meta}</div>
        </div>
        <div class="ride-history-distance">
          <div class="ride-history-miles">${ride.distance.toFixed(1)}</div>
          <div class="ride-history-label">MI</div>
        </div>
      </div>`;
    }).join('');
  },

  // --- Community Toggle (Feed / Events) ---
  setupCommunityToggle() {
    document.querySelectorAll('#communityToggle .toggle-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#communityToggle .toggle-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        const view = btn.dataset.view;
        document.getElementById('feedView').style.display = view === 'feed' ? 'block' : 'none';
        document.getElementById('eventsView').style.display = view === 'events' ? 'block' : 'none';
      });
    });
  },

  // --- Events ---
  renderEvents() {
    const parseEventDate = value => {
      const [year, month, day] = String(value || '').split('-').map(Number);
      return new Date(year, month - 1, day);
    };
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // Early installs saved six made-up events (e.g. 'Daytona Bike Week',
    // '2105 going'). Hide them; match name AND description so a real event is never hidden.
    const demoEvents = new Set([
      'Sturgis Motorcycle Rally|The largest motorcycle rally in the world. 10 days of riding, music, and culture.',
      'Laughlin River Run|Annual motorcycle rally along the Colorado River. Casino hotels, bike shows, and scenic rides.',
      'Daytona Bike Week|10-day motorcycle event with racing, bike shows, and beach riding.',
      'Tucson Bike Night|Monthly bike night at Saguaro Harley. Food trucks, live music, and bike show. 6 PM start.',
      'Catalina Highway Charity Ride|Annual charity ride up Catalina Highway benefiting local veterans. $20 entry, all proceeds donated.',
      'Phoenix Bike Fest|3-day motorcycle festival with stunt shows, vendors, and live music.',
    ]);
    const events = Storage.getEvents().filter(event => {
      if (!event || demoEvents.has(`${event.name}|${event.description}`)) return false;
      const end = parseEventDate(event.endDate || event.startDate);
      end.setHours(23, 59, 59, 999);
      return end >= today;
    });
    const listEl = document.getElementById('eventsList');
    if (!listEl) return;

    if (events.length === 0) {
      listEl.innerHTML = '<p class="empty-state">No events yet.</p>';
      return;
    }

    // Sort by date
    events.sort((a, b) => parseEventDate(a.startDate) - parseEventDate(b.startDate));

    listEl.innerHTML = events.map(event => {
      const d = parseEventDate(event.startDate);
      const month = d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
      const day = d.getDate();
      const year = d.getFullYear();

      return `
        <div class="event-card" data-event-id="${event.id}">
          <div class="event-date-box">
            <div class="event-date-month">${month}</div>
            <div class="event-date-day">${day}</div>
            <div class="event-date-year">${year}</div>
          </div>
          <div class="event-info">
            <div class="event-type">${this.escapeHtml(event.type)}</div>
            <div class="event-name">${this.escapeHtml(event.name)}</div>
            <div class="event-location">${this.escapeHtml(event.location)}</div>
            <div class="event-desc">${this.escapeHtml(event.description)}</div>
            <div class="event-going">
              <button class="event-going-btn ${event.isGoing ? 'going' : ''}" data-event-id="${event.id}">
                ${event.isGoing ? 'Going' : 'I\'m Going'}
              </button>
              <span class="event-going-count">${event.goingCount} going</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    // Going button handlers
    listEl.querySelectorAll('.event-going-btn').forEach(btn => {
      btn.addEventListener('click', () => this.toggleEventGoing(btn.dataset.eventId));
    });
  },

  toggleEventGoing(eventId) {
    const events = Storage.getEvents();
    const event = events.find(e => e.id === eventId);
    if (!event) return;

    event.isGoing = !event.isGoing;
    event.goingCount = (event.goingCount || 0) + (event.isGoing ? 1 : -1);
    Storage.set(Storage.KEYS.EVENTS, events);
    this.renderEvents();
  },

  // --- Pack Rating System ---
  setupPackRating() {
    document.getElementById('closePackRating').addEventListener('click', () => {
      this.hideOverlay('overlay-pack-rating');
    });
  },

  showPackRating(riderName, rideDate, rideRoute) {
    this.currentRating = { safe: 0, formation: 0, comms: 0, onTime: 0, withinAbility: 0 };
    const content = document.getElementById('packRatingContent');

    const criteria = [
      { key: 'safe', label: 'Safe Rider' },
      { key: 'formation', label: 'Keeps Formation' },
      { key: 'comms', label: 'Communicates Well' },
      { key: 'onTime', label: 'On Time' },
      { key: 'withinAbility', label: 'Rides Within Ability' },
    ];

    content.innerHTML = `
      <div style="text-align:center;margin-bottom:var(--space-4);">
        <div style="font-size:var(--text-lg);font-weight:700;">${this.escapeHtml(riderName)}</div>
        <div style="font-size:var(--text-sm);color:var(--color-text-muted);">${rideDate} · ${this.escapeHtml(rideRoute || '')}</div>
      </div>

      <div class="rating-criteria">
        ${criteria.map(c => `
          <div class="rating-criteria-item">
            <div class="rating-criteria-label">${c.label}</div>
            <div class="rating-stars" data-criteria="${c.key}">
              ${[1,2,3,4,5].map(n => `<button class="rating-star" data-value="${n}" data-criteria="${c.key}">\u2605</button>`).join('')}
            </div>
          </div>
        `).join('')}
      </div>

      <div class="form-group" style="padding:0 var(--space-4);">
        <label>Written Note (optional)</label>
        <textarea class="rating-note-input" id="ratingNote" placeholder="Great rider, stays in formation..."></textarea>
      </div>

      <div style="padding:0 var(--space-4);">
        <button class="btn-primary btn-large" id="btnSubmitRating" style="width:100%;">Submit Rating</button>
      </div>

      <hr class="divider" style="margin:var(--space-4) 0;">

      <h3 class="section-title" style="padding:0 var(--space-4);">Existing Ratings for ${this.escapeHtml(riderName)}</h3>
      <div id="existingRatings" style="padding:0 var(--space-4);">
        ${this.renderRatingsSummary(riderName)}
      </div>
    `;

    this.showOverlay('overlay-pack-rating');

    // Star handlers
    content.querySelectorAll('.rating-star').forEach(star => {
      star.addEventListener('click', () => {
        const criteria = star.dataset.criteria;
        const value = parseInt(star.dataset.value);
        this.currentRating[criteria] = value;

        // Update stars
        const starsContainer = content.querySelector(`.rating-stars[data-criteria="${criteria}"]`);
        starsContainer.querySelectorAll('.rating-star').forEach(s => {
          s.classList.toggle('active', parseInt(s.dataset.value) <= value);
        });
      });
    });

    // Submit handler
    document.getElementById('btnSubmitRating').addEventListener('click', () => {
      const total = Object.values(this.currentRating).reduce((a, b) => a + b, 0);
      if (total === 0) {
        alert('Please rate at least one category.');
        return;
      }

      const profile = Storage.getProfile();
      const rating = {
        id: Storage.genId(),
        riderName,
        ratedBy: profile.name || 'You',
        rideDate,
        rideRoute,
        ...this.currentRating,
        note: document.getElementById('ratingNote').value || '',
      };

      Storage.saveRating(rating);
      this.hideOverlay('overlay-pack-rating');

      // Re-render pack detail to show updated ratings
      const packDetail = document.getElementById('packDetailContent');
      if (packDetail) {
        // Find the pack and re-render
        const packs = Storage.getPacks();
        // Just re-render the pack detail if it was open
      }
    });
  },

  renderRatingsSummary(riderName) {
    const ratings = Storage.getRatingsForRider(riderName);
    if (ratings.length === 0) {
      return '<p class="empty-state">No ratings yet. This rider is new.</p>';
    }

    // A category the rater skipped is saved as 0. Average only the ones they scored.
    const score = (r) => {
      const vals = ['safe', 'formation', 'comms', 'onTime', 'withinAbility'].map(k => r[k] || 0).filter(v => v > 0);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    };
    const overallAvg = (ratings.reduce((total, r) => total + score(r), 0) / ratings.length).toFixed(1);

    return `
      <div style="margin-bottom:var(--space-3);">
        <div style="display:flex;align-items:center;gap:var(--space-2);margin-bottom:var(--space-2);">
          <span style="font-size:var(--text-xl);font-weight:700;color:#ffc553;">\u2605 ${overallAvg}</span>
          <span style="font-size:var(--text-sm);color:var(--color-text-muted);">from ${ratings.length} rating${ratings.length !== 1 ? 's' : ''}</span>
        </div>
      </div>
      ${ratings.map(r => {
        const avgStars = Math.round(score(r));
        return `
          <div class="rating-summary">
            <div class="rating-summary-header">
              <div class="rating-summary-name">${this.escapeHtml(r.ratedBy)}</div>
              <div class="rating-summary-stars">
                ${[1,2,3,4,5].map(n => `<span class="rating-summary-star ${n <= avgStars ? '' : 'empty'}">\u2605</span>`).join('')}
              </div>
            </div>
            ${r.note ? `<div class="rating-summary-note">"${this.escapeHtml(r.note)}"</div>` : ''}
            <div class="rating-summary-meta">${r.rideDate} · ${this.escapeHtml(r.rideRoute || '')}</div>
          </div>
        `;
      }).join('')}
    `;
  },

  // --- Utility ---
  escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    // innerHTML leaves quotes alone; escape them too so the result is safe inside attributes.
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },
};

// --- Boot ---
document.addEventListener('DOMContentLoaded', async () => {
  if (!await RideAuth.ready) return;
  try { await RiderCloud.init(); }
  catch (error) { RiderCloud.status(error.message); }
  // After the account copy has loaded, before ride history syncs.
  let recovered = null;
  try { recovered = await App.recoverRide(); }
  catch (error) { console.warn('Could not recover an unfinished ride.', error); }
  if (typeof RidesCloud !== 'undefined') {
    try { await RidesCloud.init(); }
    catch (error) { RidesCloud.status(error.message); }
  }
  if (typeof RoutesCloud !== 'undefined') {
    try { await RoutesCloud.init(); }
    catch (error) { RoutesCloud.status(error.message); }
  }
  if (typeof PrefsCloud !== 'undefined') {
    try { await PrefsCloud.init(); }
    catch (error) { PrefsCloud.say(error.message); }
  }
  App.init();
  document.documentElement.classList.remove('auth-pending');
  if (recovered) App.toast(`Saved your unfinished ride: ${recovered.distance} miles.`);
});
