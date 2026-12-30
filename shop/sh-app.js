/* Shop module app logic.
   Screens: sign in -> jobs list -> estimate editor -> customer copy (print/PDF).
   One estimate form captures customer + bike + itemized parts/labor and saves
   them together with ONE database call (shop_save_estimate), so staff never
   re-enter customer or bike details anywhere else. The database recalculates
   every total from the line items; the on-screen math (sh-calc.js) uses the
   same rules so the preview matches what is saved.
   All customer-entered text is written with textContent, never innerHTML. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const BUCKET = 'shop-bike-photos';
  const COND_BUCKET = 'shop-condition-photos';   // shop-018: locked intake photos
  const MIN_INTAKE = 4;
  const STATUS_LABEL = { estimate: 'Estimate', in_progress: 'In progress', complete: 'Complete' };
  const PAY_LABEL = { unpaid: 'Unpaid', partial: 'Part paid', paid: 'Paid' };
  const PAY_METHOD = { cash: 'Cash', card: 'Card', zelle: 'Zelle', cash_app: 'Cash App', venmo: 'Venmo', paypal: 'PayPal', check: 'Check', shopify: 'Online (Shopify)', financing: 'Financing', other: 'Other' };
  const NEXT = { estimate: ['in_progress', 'Start job'], in_progress: ['complete', 'Mark complete'] };
  // One step back, for a button pressed by mistake. The database already allows one step either way.
  const PREV = { in_progress: ['estimate', 'Back to estimate'], complete: ['in_progress', 'Back to in progress'] };
  const TAX_LABEL = { parts: 'on parts', parts_labor: 'on parts and labor', none: '' };
  // Board colors (Tyler, Nov 23): grey = estimate never started; yellow = in work, unpaid;
  // orange = parts/part paid and in work; red = finished but not fully paid;
  // green = paid and finished (these drop off the board unless "Show paid" is on).
  const BOARD_LABEL = { grey: 'Estimate', yellow: 'In work, unpaid', orange: 'Part paid, in work', red: 'Done, not paid', green: 'Paid and done' };
  const payOf = j => j.payment_status || 'unpaid';
  const boardColor = j => {
    if (j.status === 'estimate') return 'grey';
    if (j.status === 'complete') return payOf(j) === 'paid' ? 'green' : 'red';
    return payOf(j) === 'unpaid' ? 'yellow' : 'orange';
  };
  // Closed folder (Tyler, Nov 26): a completed work order, or an estimate closed by hand,
  // leaves the job board and lives in "Closed". Search still finds it.
  const isClosed = j => j.status === 'complete' || (j.status === 'estimate' && !!j.closed_at);
  // The year a closed job counts toward: its job date, or when it was closed if no date was set.
  const jobYear = j => String(j.job_date || j.closed_at || j.updated_at || '').slice(0, 4);
  const NEEDS_016 = ' (ask Tyler to run the shop-016 SQL file)';
  const needs016 = e => /Could not find the function|schema cache|closed_at|tracking_number/i.test(e?.message || '') ? NEEDS_016 : '';

  const genId = () => (root.crypto?.randomUUID ? root.crypto.randomUUID().replace(/-/g, '') : (Date.now().toString(36) + Math.random().toString(36).slice(2, 12)));
  const localToday = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const fmtDate = iso => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${Number(m)}/${Number(d)}/${y}`; };
  const money = v => ShCalc.money(ShCalc.centsOf(v ?? 0));
  const numText = v => { if (v === null || v === undefined || v === '') return ''; const n = Number(v); return Number.isInteger(n) ? String(n) : String(n); };
  // Work order numbers show as IV#1001. The database still stores the plain number.
  const wo = n => (n === null || n === undefined || n === '') ? 'IV#—' : `IV#${n}`;
  // Every word typed must be somewhere on the job, in any order: "smith softail" finds it.
  const matchesWords = (query, values) => {
    const text = values.filter(v => v !== null && v !== undefined).join('\n').toLowerCase();
    return String(query).toLowerCase().split(/\s+/).filter(Boolean).every(w => text.includes(w));
  };
  // Adds hour amounts in hundredths so 1.1 + 2.2 prints 3.3 (not 3.3000000000000003).
  const sumHours = list => {
    const hundredths = list.reduce((n, h) => n + (ShCalc.parseScaled(h, 2) || 0n), 0n);
    return (Number(hundredths) / 100).toFixed(2).replace(/\.?0+$/, '');
  };
  // The editor shows one row per job name, with one hourly rate. Saved labor lines that
  // share a name but not a rate (imported or old records) would be folded into one row and
  // repriced at the shop rate, so each extra rate gets its own row: "Tune up (2)".
  const splitMixedRates = items => {
    const keyOf = d => String(d || '').trim().toLowerCase();
    const taken = new Set((items || []).map(i => keyOf(i.description)));
    const rows = new Map(); const renamed = [];
    const out = (items || []).map(it => {
      if (it.kind !== 'labor') return it;
      const key = keyOf(it.description); const rate = String(ShCalc.parseScaled(it.unit_price, 2));
      if (!rows.has(key)) rows.set(key, new Map());
      const byRate = rows.get(key);
      if (!byRate.has(rate)) {
        const name = String(it.description || '').trim();
        let label = name;
        if (byRate.size) {
          let n = 2;
          while (taken.has(keyOf(`${name} (${n})`))) n++;
          label = `${name} (${n})`; taken.add(keyOf(label));
          if (!renamed.includes(name)) renamed.push(name);
        }
        byRate.set(rate, label);
      }
      return { ...it, description: byRate.get(rate) };
    });
    return { items: out, renamed };
  };
  const bikeLabel = b => b ? [b.year, b.make, b.model].filter(Boolean).join(' ') : '';

  // Tiny safe DOM builder: text children become text nodes.
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k in node && typeof v !== 'string') node[k] = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return node;
  }

  const App = {
    user: null, jobs: [], customers: [], bikes: [], settings: null, savedJobs: [], parts: [],
    filter: '', search: '', year: String(new Date().getFullYear()), form: null, partForm: null, busy: false, photoCache: new Map(),

    // ---------- startup / sign-in ----------
    async init() {
      this.bind();
      await this.start();
    },

    bind() {
      $('shSignInForm').addEventListener('submit', e => { e.preventDefault(); this.signIn(); });
      $('shSignOutBtn').addEventListener('click', () => this.signOut());
      $('shNoAccessSignOut').addEventListener('click', () => this.signOut());
      $('shNewJobBtn').addEventListener('click', () => { this.closeMenu(); this.openEditor(null); });
      $('shNewMenuBtn').addEventListener('click', () => this.toggleMenu());
      $('shNewSignoff').addEventListener('click', () => { this.closeMenu(); this.pickJobForSignoff(); });
      $('shNewList').addEventListener('click', e => { if (e.target.closest('a')) this.closeMenu(); });
      document.addEventListener('click', e => { if (!e.target.closest('#shNewMenu')) this.closeMenu(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('shNewList').hidden) { this.closeMenu(); $('shNewMenuBtn').focus(); } });
      $('shSettingsBtn').addEventListener('click', () => this.openSettings());
      document.querySelectorAll('[data-go-settings]').forEach(b => b.addEventListener('click', () => this.openSettings()));
      $('shSearch').addEventListener('input', e => { this.search = e.target.value; this.renderJobs(); });
      $('shYearPick').addEventListener('change', e => { this.year = e.target.value; this.renderJobs(); });
      $('shFilter').addEventListener('click', e => {
        const b = e.target.closest('[data-filter]'); if (!b) return;
        this.filter = b.dataset.filter;
        $('shFilter').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        this.renderJobs();
      });
      $('shOrderPartBtn').addEventListener('click', () => this.openPartForm(null, null));
      $('shPartOrderForm').addEventListener('submit', e => { e.preventDefault(); this.savePartOrder(); });
      $('shPoCancel').addEventListener('click', () => this.show('shList'));
      $('shPoJob').addEventListener('change', () => this.loadJobParts($('shPoJob').value));
      $('shPoDesc').addEventListener('change', () => this.fillPartCost());
      $('shEstimateForm').addEventListener('submit', e => { e.preventDefault(); this.save(); });
      $('shEstimateForm').addEventListener('input', () => { if (this.form) { this.form.dirty = true; this.recalc(); } });
      $('shEstimateForm').addEventListener('keydown', e => this.enterMovesOn(e));
      $('shCancelBtn').addEventListener('click', () => { if (this.confirmLeave()) this.show('shList'); });
      $('shCustomerPick').addEventListener('change', () => this.pickCustomer($('shCustomerPick').value));
      $('shBikePick').addEventListener('change', () => this.pickBike($('shBikePick').value));
      $('shAddJob').addEventListener('click', () => { this.addJob(); this.form.dirty = true; });
      const hl = $('shHoursList'); for (let h = 0.25; h <= 16; h += h < 4 ? 0.25 : 0.5) hl.append(el('option', { value: String(h) }));
      $('shPhotoFiles').addEventListener('change', () => this.renderPhotos());
      $('shPrintBtn').addEventListener('click', () => root.print());
      $('shPrintBack').addEventListener('click', () => this.show('shList'));
      $('shPrintEdit').addEventListener('click', () => this.openEditor(this.printJobId));
      $('shSettingsForm').addEventListener('submit', e => { e.preventDefault(); this.saveSettings(); });
      $('shSetCancel').addEventListener('click', () => this.show('shList'));
      $('shSoBack').addEventListener('click', () => this.show('shList'));
      $('shPayBack').addEventListener('click', () => this.show('shList'));
      $('shInBack').addEventListener('click', () => this.show('shList'));
      $('shInSave').addEventListener('click', () => this.saveIntake());
      $('shPayForm').addEventListener('submit', ev => this.savePayment(ev));
      $('shBookBtn').addEventListener('click', () => this.openBook());
      $('shBookBack').addEventListener('click', () => this.show('shList'));
      $('shBookSearch').addEventListener('input', () => this.renderBook());
      $('shFromBook').addEventListener('click', () => this.toggleBookPick());
      // The picker sits inside the estimate form: typing a search must not mark the
      // estimate changed, and Enter must not save or jump to the next box.
      const pick = $('shBookPickSearch');
      pick.addEventListener('input', e => { e.stopPropagation(); this.renderBookPick(); });
      pick.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); } });
      root.addEventListener('beforeunload', e => { if (this.form?.dirty && !$('shEditor').hidden) { e.preventDefault(); e.returnValue = ''; } });
    },

    async start() {
      this.show('shLoading');
      let s;
      try { s = await ShApi.verify(); }
      catch (e) {
        if (e.status !== 401 && e.status !== 403) this.message(e.status ? `Could not reach the shop server: ${e.message}` : 'Could not reach the shop. Check your signal and reload.', true);
        this.show('shSignIn'); return;
      }
      this.user = s.user;
      let ok = false;
      try { ok = await ShApi.rpc('shop_has_staff_access', {}); }
      catch (e) { this.message(`Could not check shop access: ${e.message}`, true); this.show('shSignIn'); return; }
      if (ok !== true) { $('shNoAccessEmail').textContent = this.user?.email || 'this account'; this.show('shNoAccess'); return; }
      $('shNav').hidden = false;
      ShApi.rpc('shop_log_login', {}).catch(() => { /* shop-008 not installed yet */ });
      if (await this.refresh()) { this.openFromUrl(); document.dispatchEvent(new CustomEvent('shop:ready', { detail: { user: this.user } })); }
    },

    // Links from the document library and the New menu: ?job=<id> opens the
    // customer copy, ?new=estimate opens a blank estimate, ?signoff=1 picks a job.
    openFromUrl() {
      const q = new URLSearchParams(root.location.search);
      const job = q.get('job');
      if (job && this.jobs.some(j => j.id === job)) return this.openPrint(job);
      if (q.get('new') === 'estimate') return this.openEditor(null);
      if (q.get('signoff')) return this.pickJobForSignoff();
      this.show('shList');
    },

    toggleMenu() {
      const list = $('shNewList'); const open = list.hidden;
      list.hidden = !open; $('shNewMenuBtn').setAttribute('aria-expanded', String(open));
      if (open) list.querySelector('[role=menuitem]')?.focus();
    },
    closeMenu() { $('shNewList').hidden = true; $('shNewMenuBtn').setAttribute('aria-expanded', 'false'); },

    // Tech sign-off belongs to a job, so show the jobs in work and say what to press.
    pickJobForSignoff() {
      if (!this.confirmLeave()) return;
      this.filter = 'in_progress'; this.search = ''; $('shSearch').value = '';
      $('shFilter').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.filter === 'in_progress'));
      this.renderJobs(); this.show('shList');
      this.message('Pick the job, then press Tech sign-off on it.');
    },

    async signIn() {
      if (this.busy) return;
      const btn = $('shSignInForm').querySelector('button[type=submit]');
      this.busy = true; btn.disabled = true; btn.textContent = 'Signing in…'; this.message('');
      try {
        await ShApi.signIn($('shSignInEmail').value.trim(), $('shSignInPassword').value);
        $('shSignInPassword').value = '';
        this.busy = false;
        await this.start();
      } catch (e) {
        this.message(e.status === 400 ? 'Email or password is not right.' : `Sign in failed: ${e.message}`, true);
      } finally { this.busy = false; btn.disabled = false; btn.textContent = 'Sign in'; }
    },

    async signOut() {
      if (!this.confirmLeave()) return;
      await ShApi.signOut();
      this.jobs = []; this.customers = []; this.bikes = []; this.form = null;
      $('shNav').hidden = true; $('shJobsList').replaceChildren(); document.dispatchEvent(new CustomEvent('shop:signedout'));
      this.show('shSignIn');
    },

    handleAuthError(e) {
      if (e?.status === 401) { this.message('Your sign-in expired. Sign in again.', true); $('shNav').hidden = true; this.show('shSignIn'); return true; }
      return false;
    },

    // ---------- data ----------
    async refresh() {
      try {
        const [jobs, customers, bikes, settings, parts, balances, intake] = await Promise.all([
          ShApi.selectAll('shop_jobs', 'select=*&order=job_date.desc,estimate_number.desc,id.asc'),
          ShApi.selectAll('shop_customers', 'select=id,name,phone,email,address&order=name.asc,id.asc'),
          ShApi.selectAll('shop_bikes', 'select=id,customer_id,vin,make,model,year,mileage,photo_urls&order=id.asc'),
          ShApi.select('shop_settings', 'select=*'),
          ShApi.select('shop_part_orders', 'select=*&order=date_ordered.desc,created_at.desc').catch(e => { if (e?.status === 401) throw e; return []; }),
          // shop-017: what each job has been paid. null = that SQL file isn't on the server yet.
          ShApi.selectAll('shop_job_balances', 'select=*&order=job_id.asc').catch(e => { if (e?.status === 401) throw e; return null; }),
          // shop-018: how many locked intake photos each job has. null = not on the server yet.
          ShApi.select('shop_condition_photos', 'select=job_id&kind=eq.intake').catch(e => { if (e?.status === 401) throw e; return null; }),
        ]);
        this.jobs = jobs; this.customers = customers; this.bikes = bikes; this.settings = settings[0] || {}; this.parts = parts || [];
        this.balances = balances ? Object.fromEntries(balances.map(b => [b.job_id, b])) : null;
        this.intake = intake ? intake.reduce((m, r) => { m[r.job_id] = (m[r.job_id] || 0) + 1; return m; }, {}) : null;
        await this.loadSavedJobs();
        this.renderJobs();
        return true;
      } catch (e) {
        if (!this.handleAuthError(e)) this.message(`Could not load shop records: ${e.message}`, true);
        return false;
      }
    },

    // Saved jobs (name + usual hours). Optional: if the shop-007 SQL has not been
    // run yet, the list is simply empty and everything else works.
    async loadSavedJobs() {
      try { this.savedJobs = await ShApi.select('shop_saved_jobs', 'select=name,name_key,hours,use_count&order=use_count.desc,name.asc'); }
      catch (e) { if (e?.status === 401) throw e; this.savedJobs = []; }
      $('shJobNames')?.replaceChildren(...this.savedJobs.map(j => el('option', { value: j.name })));
    },

    savedJob(name) { const k = String(name || '').trim().toLowerCase(); return k ? this.savedJobs.find(j => j.name_key === k) : null; },

    customer(id) { return this.customers.find(c => c.id === id); },
    bike(id) { return this.bikes.find(b => b.id === id); },

    // ---------- views ----------
    show(id) {
      for (const v of document.querySelectorAll('.sh-view')) v.hidden = v.id !== id;
      if (id !== 'shEditor') this.form = null;
      if (id !== 'shPartForm') this.partForm = null;
      root.scrollTo?.(0, 0);
    },

    message(text, isError = false) {
      const m = $('shMsg');
      m.textContent = text || ''; m.hidden = !text; m.classList.toggle('sh-msg-error', !!isError);
      if (text && !isError) setTimeout(() => { if (m.textContent === text) m.hidden = true; }, 4000);
    },

    confirmLeave() {
      return !(this.form?.dirty && !$('shEditor').hidden) || root.confirm('Leave without saving this estimate?');
    },

    openParts(jobId) { return this.parts.filter(p => !p.received && p.job_id === jobId); },

    renderJobs() {
      $('shTaxWarning').hidden = this.settings?.default_tax_rate !== null && this.settings?.default_tax_rate !== undefined;
      const onOrder = this.parts.filter(p => !p.received).length;
      const closedCount = this.jobs.filter(isClosed).length;
      $('shPartsChip').textContent = `Parts on order${onOrder ? ` (${onOrder})` : ''}`;
      $('shClosedChip').textContent = `Closed${closedCount ? ` (${closedCount})` : ''}`;
      $('shPartsTools').hidden = this.filter !== 'parts';
      $('shYearBar').hidden = this.filter !== 'closed';
      if (this.filter === 'parts') { $('shUnpaidSummary').hidden = true; return this.renderParts(); }
      const q = this.search.trim().toLowerCase();
      let closedHidden = 0;
      const rows = this.jobs.filter(j => {
        if (this.filter === 'unpaid') { if (j.status === 'estimate' || (j.payment_status || 'unpaid') === 'paid') return false; }
        else if (this.filter === 'closed') { if (!isClosed(j) || (this.year && jobYear(j) !== this.year)) return false; }
        else if (this.filter && j.status !== this.filter) return false;
        if (!q) return true;
        const c = this.customer(j.customer_id) || {}; const b = this.bike(j.bike_id) || {};
        const hit = matchesWords(q, [c.name, c.phone, c.email, b.vin, bikeLabel(b), j.estimate_number, wo(j.estimate_number), j.invoice_number, j.work_description]);
        // A phone number matches however it was typed: 555-123-4567, (555) 123 4567, 5551234567.
        const qd = q.replace(/\D/g, '');
        return hit || (qd.length >= 3 && /^[\d\s().+-]+$/.test(q) && String(c.phone || '').replace(/\D/g, '').includes(qd));
      }).filter(j => {
        // Closed jobs come off the board (All / Estimates / In progress). "Not paid" still
        // lists a finished job that is owed money. A search still finds a closed job.
        if (this.filter === 'closed' || this.filter === 'unpaid' || q || !isClosed(j)) return true;
        closedHidden++; return false;
      });
      if (this.filter === 'closed') this.renderYearBar(rows);
      if (this.filter === 'closed') rows.sort((x, y) => String(y.closed_at || y.updated_at || '').localeCompare(String(x.closed_at || x.updated_at || '')));
      const sum = $('shUnpaidSummary');
      if (this.filter === 'unpaid' && rows.length) {
        // With shop-017 on the server, take off what has already been paid on each job.
        const cents = rows.reduce((n, j) => {
          const due = ShCalc.centsOf(this.balances?.[j.id]?.balance_due ?? j.total_amount ?? 0);
          return n + (due > 0n ? due : 0n);
        }, 0n);
        const noAmount = this.balances ? rows.filter(j => j.payment_status === 'partial' && !this.balances[j.id]?.has_payments).length : 0;
        sum.textContent = `${rows.length} job${rows.length === 1 ? '' : 's'} not fully paid · ${ShCalc.money(cents)} ${this.balances ? 'still owed' : 'total on those jobs'}`
          + (noAmount ? ` · ${noAmount} marked Part paid with no payment recorded (counted in full)` : '');
        sum.hidden = false;
      } else sum.hidden = true;
      const box = $('shJobsList');
      if (!rows.length) {
        const empty = this.filter === 'closed' ? 'Nothing closed yet. Completed work orders and closed estimates land here.'
          : this.jobs.length ? (closedHidden ? 'Nothing open here. Finished jobs are in Closed.' : 'No jobs match.') : 'No estimates yet. Tap “+ New estimate” to write the first one.';
        box.replaceChildren(el('p', { class: 'sh-muted sh-empty', text: empty }));
        return;
      }
      box.replaceChildren(...rows.map(j => {
        const c = this.customer(j.customer_id) || {}; const b = this.bike(j.bike_id);
        const closed = isClosed(j);
        const next = closed ? null : NEXT[j.status];
        const prev = PREV[j.status];
        const color = boardColor(j);
        const waiting = this.openParts(j.id).length;
        return el('div', { class: `sh-job sh-status-${j.status} sh-c-${color}${closed ? ' sh-closed' : ''}`, title: BOARD_LABEL[color], dataset: { board: color, closed: closed ? '1' : '' } },
          el('div', { class: 'sh-job-main' },
            el('div', { class: 'sh-job-top' },
              el('strong', { text: c.name || '(no name)' }),
              el('span', { class: 'sh-job-total', text: money(j.total_amount) })),
            el('div', { class: 'sh-job-sub' },
              el('span', { class: 'sh-job-wo', text: wo(j.estimate_number) }),
              el('span', { text: fmtDate(j.job_date) }),
              el('span', { class: 'sh-pill', text: STATUS_LABEL[j.status] || j.status }),
              j.status === 'estimate' ? null : el('span', { class: `sh-pill sh-pay-${j.payment_status || 'unpaid'}`, text: this.payText(j) }),
              closed ? el('span', { class: 'sh-tag sh-tag-closed', text: 'Closed' }) : null,
              waiting ? el('span', { class: 'sh-tag sh-tag-parts', text: `${waiting} part${waiting === 1 ? '' : 's'} on order` }) : null,
              this.intake && !closed ? el('span', { class: `sh-tag${(this.intake[j.id] || 0) < MIN_INTAKE ? ' sh-tag-late' : ''}`, text: `${this.intake[j.id] || 0} intake photo${this.intake[j.id] === 1 ? '' : 's'}` }) : null,
              b ? el('span', { text: bikeLabel(b) || b.vin || '' }) : null),
            j.work_description ? el('div', { class: 'sh-job-desc', text: j.work_description }) : null),
          el('div', { class: 'sh-job-actions' },
            el('button', { type: 'button', class: 'sh-btn', text: 'View / Print', onclick: () => this.openPrint(j.id) }),
            el('button', { type: 'button', class: 'sh-btn', text: 'Edit', onclick: () => this.openEditor(j.id) }),
            this.intake ? el('button', { type: 'button', class: 'sh-btn', text: 'Intake photos', onclick: () => this.openIntake(j.id) }) : null,
            closed ? null : el('button', { type: 'button', class: 'sh-btn', text: 'Order part', onclick: () => this.openPartForm(null, j.id) }),
            j.status === 'estimate' || closed ? null : el('button', { type: 'button', class: 'sh-btn', text: 'Tech sign-off', onclick: () => this.openSignoff(j.id) }),
            j.status === 'estimate' || !this.balances ? null : el('button', { type: 'button', class: 'sh-btn', text: 'Payments', onclick: () => this.openPayments(j.id) }),
            j.status === 'estimate' || this.balances?.[j.id]?.has_payments ? null : el('select', { class: 'sh-btn sh-pay-select', 'aria-label': `Payment status for ${wo(j.estimate_number)}`, onchange: ev => this.setPayment(j.id, ev.currentTarget) },
              ...Object.entries(PAY_LABEL).map(([v, t]) => el('option', { value: v, text: t, selected: (j.payment_status || 'unpaid') === v }))),
            j.status === 'estimate' && !closed ? el('button', { type: 'button', class: 'sh-btn sh-btn-quiet', text: 'Close estimate', onclick: ev => this.setClosed(j.id, true, ev.currentTarget) }) : null,
            j.status === 'estimate' && closed ? el('button', { type: 'button', class: 'sh-btn', text: 'Reopen', onclick: ev => this.setClosed(j.id, false, ev.currentTarget) }) : null,
            prev ? el('button', { type: 'button', class: 'sh-btn sh-btn-quiet', text: prev[1], onclick: ev => this.setStatus(j.id, prev[0], ev.currentTarget) }) : null,
            next ? el('button', { type: 'button', class: 'sh-btn sh-btn-step', text: next[1], onclick: ev => this.setStatus(j.id, next[0], ev.currentTarget) }) : null));
      }));
    },

    async setClosed(jobId, closed, btn) {
      if (this.busy) return;
      const j = this.jobs.find(x => x.id === jobId);
      if (closed && !root.confirm(`Close estimate ${wo(j?.estimate_number)}? It moves to Closed and off the board. You can reopen it.`)) return;
      this.busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
      try {
        await ShApi.rpc('shop_set_job_closed', { p_job_id: jobId, p_closed: closed });
        this.message(closed ? `${wo(j?.estimate_number)} closed. It's in Closed.` : `${wo(j?.estimate_number)} is back on the board.`);
      } catch (e) {
        if (!this.handleAuthError(e)) this.message(`Not changed: ${e.message}${needs016(e)}`, true);
      } finally { this.busy = false; await this.refresh(); }
    },

    // ---------- Closed: pick a year, see the count and total of finished work orders ----------
    renderYearBar(rows) {
      const pick = $('shYearPick');
      const years = [...new Set(this.jobs.filter(isClosed).map(jobYear).filter(y => /^\d{4}$/.test(y)))];
      const now = String(new Date().getFullYear());
      if (!years.includes(now)) years.push(now);
      years.sort((a, b) => b.localeCompare(a));
      const want = [...years.map(y => [y, y]), ['', 'All years']];
      if (pick.options.length !== want.length || want.some(([v], i) => pick.options[i].value !== v))
        pick.replaceChildren(...want.map(([v, t]) => el('option', { value: v, text: t })));
      pick.value = this.year;
      const done = rows.filter(j => j.status === 'complete');
      const cents = done.reduce((n, j) => n + ShCalc.centsOf(j.total_amount ?? 0), 0n);
      $('shYearSum').textContent = `${done.length} finished job${done.length === 1 ? '' : 's'} · ${ShCalc.money(cents)}`
        + (rows.length > done.length ? ` · ${rows.length - done.length} closed estimate${rows.length - done.length === 1 ? '' : 's'}` : '');
    },

    // ---------- parts on order (shop-016) ----------
    renderParts() {
      const box = $('shJobsList');
      const job = id => this.jobs.find(j => j.id === id);
      const byEta = (x, y) => (x.eta ? 0 : 1) - (y.eta ? 0 : 1) || String(x.eta || '').localeCompare(String(y.eta || '')) || String(x.date_ordered || '').localeCompare(String(y.date_ordered || ''));
      const open = this.parts.filter(p => !p.received).sort(byEta);
      const done = this.parts.filter(p => p.received).sort((x, y) => String(y.received_at || '').localeCompare(String(x.received_at || ''))).slice(0, 10);
      const today = localToday();
      const card = p => {
        const j = p.job_id ? job(p.job_id) : null; const c = j ? this.customer(j.customer_id) : null;
        const late = !p.received && p.eta && String(p.eta).slice(0, 10) < today;
        return el('div', { class: `sh-job sh-part${p.received ? ' sh-part-done' : ''}`, dataset: { part: p.id } },
          el('div', { class: 'sh-job-main' },
            el('div', { class: 'sh-job-top' }, el('strong', { text: p.part_description || '(no description)' }), el('span', { class: 'sh-job-total', text: money(p.cost) })),
            el('div', { class: 'sh-job-sub' },
              el('span', { text: p.supplier_name ? `From ${p.supplier_name}` : 'Vendor not set' }),
              p.received ? el('span', { text: `Received ${fmtDate(p.received_at)}` })
                : el('span', { class: late ? 'sh-tag sh-tag-late' : '', text: p.eta ? `ETA ${fmtDate(p.eta)}${late ? ' (late)' : ''}` : 'No ETA' }),
              el('span', { class: j ? 'sh-job-wo' : '', text: j ? `${wo(j.estimate_number)} · ${c?.name || ''}` : 'Shop stock' }),
              p.order_number ? el('span', { text: `Order ${p.order_number}` }) : null),
            el('div', { class: 'sh-job-desc sh-part-track', text: p.tracking_number ? `Tracking ${p.tracking_number}` : 'No tracking # yet' })),
          el('div', { class: 'sh-job-actions' },
            p.received ? el('button', { type: 'button', class: 'sh-btn sh-btn-quiet', text: 'Not received', onclick: ev => this.setReceived(p.id, false, ev.currentTarget) })
              : el('button', { type: 'button', class: 'sh-btn sh-btn-step', text: 'Received', onclick: ev => this.setReceived(p.id, true, ev.currentTarget) }),
            el('button', { type: 'button', class: 'sh-btn', text: 'Edit', onclick: () => this.openPartForm(p.id, p.job_id) }),
            j ? el('button', { type: 'button', class: 'sh-btn sh-btn-quiet', text: `Open ${wo(j.estimate_number)}`, onclick: () => this.openEditor(j.id) }) : null));
      };
      box.replaceChildren(
        ...(open.length ? open.map(card) : [el('p', { class: 'sh-muted sh-empty', text: 'No parts on order. Press “Order part” on a job, or “+ Order a part” for shop stock.' })]),
        ...(done.length ? [el('h2', { class: 'sh-parts-received', text: 'Recently received' }), ...done.map(card)] : []));
    },

    async setReceived(id, received, btn) {
      if (this.busy) return;
      const p = this.parts.find(x => x.id === id);
      this.busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
      try {
        await ShApi.rpc('shop_set_part_received', { p_id: id, p_received: received });
        this.message(received ? `${p?.part_description || 'Part'} received. It's off the list.` : `${p?.part_description || 'Part'} is back on order.`);
      } catch (e) {
        if (!this.handleAuthError(e)) this.message(`Not changed: ${e.message}${needs016(e)}`, true);
      } finally { this.busy = false; await this.refresh(); }
    },

    openPartForm(partId, jobId) {
      if (this.busy || !this.confirmLeave()) return;
      this.message('');
      const p = partId ? this.parts.find(x => x.id === partId) : null;
      this.partForm = { id: p?.id || null, back: this.filter, lines: [] };
      $('shPoTitle').textContent = p ? 'Edit part order' : 'Order a part';
      const sel = $('shPoJob');
      const pickable = this.jobs.filter(j => !isClosed(j) || j.id === (p?.job_id || jobId));
      sel.replaceChildren(el('option', { value: '', text: 'Shop stock / tools (no job)' }),
        ...pickable.map(j => el('option', { value: j.id, text: `${wo(j.estimate_number)} · ${this.customer(j.customer_id)?.name || '(no name)'}${bikeLabel(this.bike(j.bike_id)) ? ' · ' + bikeLabel(this.bike(j.bike_id)) : ''}` })));
      sel.value = p ? (p.job_id || '') : (jobId || '');
      $('shPoDesc').value = p?.part_description || '';
      $('shPoVendor').value = p?.supplier_name || '';
      $('shPoCost').value = p ? numText(p.cost) : '';
      $('shPoTracking').value = p?.tracking_number || '';
      $('shPoEta').value = p?.eta ? String(p.eta).slice(0, 10) : '';
      $('shPoOrderNo').value = p?.order_number || '';
      $('shPoDate').value = p?.date_ordered ? String(p.date_ordered).slice(0, 10) : localToday();
      $('shPoErrors').hidden = true;
      const vendors = [...new Set(['JP Cycles', 'Drag', 'Amazon', "O'Reilly", ...this.parts.map(x => (x.supplier_name || '').trim()).filter(Boolean)])];
      $('shPoVendors').replaceChildren(...vendors.map(v => el('option', { value: v })));
      $('shPoSave').textContent = p ? 'Save changes' : 'Save part order';
      this.show('shPartForm');
      this.loadJobParts(sel.value);
      $('shPoDesc').focus();
    },

    // Offer the job's own part lines, so the description and our cost come from the estimate.
    async loadJobParts(jobId) {
      $('shPoParts').replaceChildren();
      if (this.partForm) this.partForm.lines = [];
      if (!jobId) return;
      try {
        const lines = await ShApi.select('shop_job_line_items', `select=description,unit_cost,quantity&job_id=eq.${encodeURIComponent(jobId)}&kind=eq.part&order=sort_order.asc`);
        if (!this.partForm || $('shPoJob').value !== jobId) return;
        this.partForm.lines = lines;
        $('shPoParts').replaceChildren(...lines.map(l => el('option', { value: l.description })));
      } catch (e) { this.handleAuthError(e); }
    },

    fillPartCost() {
      const k = $('shPoDesc').value.trim().toLowerCase();
      const line = (this.partForm?.lines || []).find(l => String(l.description || '').trim().toLowerCase() === k);
      if (line && !$('shPoCost').value.trim() && Number(line.unit_cost) > 0) $('shPoCost').value = numText(+(Number(line.unit_cost) * Number(line.quantity || 1)).toFixed(2));
    },

    async savePartOrder() {
      if (this.busy || !this.partForm) return;
      const errs = [];
      const desc = $('shPoDesc').value.trim();
      if (!desc) errs.push('Part description is required');
      const cost = $('shPoCost').value.trim().replace(/^\$/, '').replace(/,/g, '');
      if (cost && !/^\d{0,7}(\.\d{1,2})?$/.test(cost)) errs.push('Cost must be a dollar amount like 42.50');
      const box = $('shPoErrors');
      if (errs.length) { box.replaceChildren(...errs.map(t => el('div', { text: t }))); box.hidden = false; return; }
      box.hidden = true;
      const btn = $('shPoSave'); const label = btn.textContent;
      this.busy = true; btn.disabled = true; btn.textContent = 'Saving…';
      const back = this.partForm.back;
      try {
        await ShApi.rpc('shop_save_part_order', { p_order: {
          id: this.partForm.id, job_id: $('shPoJob').value || null, part_description: desc, supplier_name: $('shPoVendor').value,
          cost, tracking_number: $('shPoTracking').value, eta: $('shPoEta').value, order_number: $('shPoOrderNo').value, date_ordered: $('shPoDate').value } });
        this.busy = false; this.partForm = null;
        this.filter = back === 'parts' ? 'parts' : back;
        await this.refresh();
        this.show('shList');
        this.message(`${desc} is on the Parts on order list.`);
      } catch (e) {
        if (!this.handleAuthError(e)) { box.replaceChildren(el('div', { text: `Not saved: ${e.message}${needs016(e)}` })); box.hidden = false; }
      } finally { this.busy = false; btn.disabled = false; btn.textContent = label; }
    },

    async setStatus(jobId, status, btn) {
      if (this.busy) return;
      const j = this.jobs.find(x => x.id === jobId);
      if (status === 'complete' && !root.confirm(`Mark ${wo(j?.estimate_number)} complete?`)) return;
      if (j && PREV[j.status]?.[0] === status && !root.confirm(`Move ${wo(j.estimate_number)} back to ${STATUS_LABEL[status].toLowerCase()}?`)) return;
      if (status === 'in_progress' && this.intake && (this.intake[jobId] || 0) < MIN_INTAKE &&
        !root.confirm(`${wo(j?.estimate_number)} has ${this.intake[jobId] || 0} intake photos. Take at least ${MIN_INTAKE} (front, back and both sides) before work starts. Start anyway?`)) return;
      this.busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
      try {
        await ShApi.rpc('shop_set_job_status', { p_job_id: jobId, p_status: status });
        this.message(`${wo(j?.estimate_number)} is now ${STATUS_LABEL[status].toLowerCase()}.`);
      } catch (e) {
        if (!this.handleAuthError(e)) this.message(`Status not changed: ${e.message}`, true);
      } finally { this.busy = false; await this.refresh(); }
    },

    async setPayment(jobId, sel) {
      if (this.busy) { await this.refresh(); return; }
      const j = this.jobs.find(x => x.id === jobId);
      this.busy = true; sel.disabled = true;
      try {
        await ShApi.rpc('shop_set_payment_status', { p_job_id: jobId, p_payment_status: sel.value });
        this.message(`${wo(j?.estimate_number)} marked ${PAY_LABEL[sel.value].toLowerCase()}.`);
      } catch (e) {
        if (!this.handleAuthError(e)) this.message(`Payment not changed: ${e.message}${/Could not find the function/i.test(e.message) ? ' (ask Tyler to run the shop-006 SQL file)' : ''}`, true);
      } finally { this.busy = false; await this.refresh(); }
    },

    // ---------- tech sign-off (shop-008) ----------
    async openSignoff(jobId, keepMessage = false) {
      if (this.busy) return;
      if (!keepMessage) this.message('');   // after a save, leave its result on screen
      const j = this.jobs.find(x => x.id === jobId);
      if (!j) return;
      let items, signs, staff, pm = false;
      try {
        [items, signs, staff] = await Promise.all([
          ShApi.select('shop_job_line_items', `select=kind,description,quantity&job_id=eq.${encodeURIComponent(jobId)}&kind=eq.labor&order=sort_order.asc`),
          ShApi.select('shop_labor_signoffs', `select=*&job_id=eq.${encodeURIComponent(jobId)}`),
          ShApi.select('shop_staff', 'select=user_id,display_name,active'),
        ]);
        pm = (await ShApi.rpc('shop_is_payroll_manager', {})) === true;
      } catch (e) {
        if (this.handleAuthError(e)) return;
        this.message(/shop_labor_signoffs|shop_is_payroll_manager|Could not find/i.test(e.message) ? 'Tech sign-off is not set up on the server yet (ask Tyler to run the shop-008 SQL file).' : `Could not open sign-off: ${e.message}`, true);
        return;
      }
      const c = this.customer(j.customer_id) || {};
      $('shSoTitle').textContent = `Tech sign-off · ${wo(j.estimate_number)}`;
      $('shSoSub').textContent = [c.name, bikeLabel(this.bike(j.bike_id))].filter(Boolean).join(' · ');
      const name = Object.fromEntries(staff.map(s => [s.user_id, s.display_name]));
      const me = this.user?.id;
      const steps = new Map();
      for (const it of items) {
        const key = String(it.description || '').trim().toLowerCase(); if (!key) continue;
        if (!steps.has(key)) steps.set(key, { name: String(it.description).trim(), bid: 0, signs: [] });
        steps.get(key).bid += Number(it.quantity) || 0;
      }
      for (const sg of signs) {
        if (!steps.has(sg.step_key)) steps.set(sg.step_key, { name: sg.step_name, bid: 0, signs: [], gone: true });
        steps.get(sg.step_key).signs.push(sg);
      }
      const box = $('shSoSteps'); box.replaceChildren();
      if (!steps.size) box.append(el('p', { class: 'sh-card', text: 'This estimate has no labor lines to sign.' }));
      for (const st of steps.values()) {
        const used = st.signs.reduce((t, x) => t + Number(x.hours), 0);
        const mine = st.signs.find(x => x.tech_id === me);
        const disputed = st.signs.some(x => x.disputed);
        const settled = st.signs.length && st.signs.every(x => x.resolved_at);
        const hoursIn = el('input', { type: 'number', min: '0', step: '0.25', inputmode: 'decimal', value: mine ? numText(mine.hours) : '', 'aria-label': `My hours on ${st.name}` });
        const card = el('div', { class: 'sh-card sh-so-step' },
          el('div', { class: 'sh-job-top' }, el('strong', { text: st.name }),
            el('span', { text: `${numText(+used.toFixed(2))} of ${numText(+st.bid.toFixed(2))} bid hrs signed` })),
          st.gone ? el('div', { class: 'sh-warn', text: 'This step is no longer on the estimate. The payroll manager should settle it.' }) : null,
          used > st.bid ? el('div', { class: 'sh-warn', text: 'Signed hours are over the bid (the estimate changed). The payroll manager should settle it.' }) : null,
          disputed ? el('div', { class: 'sh-warn', text: `Disputed${st.signs.find(x => x.dispute_note)?.dispute_note ? ': ' + st.signs.find(x => x.dispute_note).dispute_note : ''}. Waiting on the payroll manager.` }) : null,
          settled ? el('div', { class: 'sh-muted', text: 'Settled by the payroll manager.' }) : null,
          el('ul', { class: 'sh-so-list' }, ...st.signs.map(x => el('li', { text: `${name[x.tech_id] || 'Staff'}: ${numText(+Number(x.hours).toFixed(2))} hrs` }))),
          el('div', { class: 'sh-so-row' },
            el('label', {}, 'My hours', hoursIn),
            el('button', { type: 'button', class: 'sh-btn sh-btn-primary', text: mine ? 'Update' : 'Sign off', onclick: ev => this.signStep(jobId, st.name, hoursIn.value, ev.currentTarget) }),
            mine ? el('button', { type: 'button', class: 'sh-btn sh-btn-quiet', text: 'Take back', onclick: ev => this.signStep(jobId, st.name, '0', ev.currentTarget) }) : null,
            st.signs.length ? el('button', { type: 'button', class: 'sh-btn sh-btn-quiet', text: 'Flag dispute', onclick: () => this.disputeStep(jobId, st.name) }) : null));
        if (pm && (st.signs.length || st.bid)) card.append(this.settleForm(jobId, st, staff));
        box.append(card);
      }
      this.show('shSignoff');
    },

    settleForm(jobId, st, staff) {
      const rows = staff.filter(s => s.active || st.signs.some(x => x.tech_id === s.user_id)).map(s => {
        const cur = st.signs.find(x => x.tech_id === s.user_id);
        return { id: s.user_id, input: el('input', { type: 'number', min: '0', step: '0.25', inputmode: 'decimal', value: cur ? numText(cur.hours) : '', 'aria-label': `Final hours for ${s.display_name}` }), label: s.display_name };
      });
      return el('details', { class: 'sh-so-settle' }, el('summary', { text: 'Payroll manager: set final hours' }),
        el('div', { class: 'sh-grid2' }, ...rows.map(r => el('label', {}, r.label, r.input))),
        el('button', { type: 'button', class: 'sh-btn', text: 'Save final hours', onclick: async ev => {
          const splits = rows.filter(r => Number(r.input.value) > 0).map(r => ({ tech_id: r.id, hours: r.input.value }));
          await this.runSignoff(jobId, ev.currentTarget, () => ShApi.rpc('shop_settle_step', { p_job_id: jobId, p_step: st.name, p_splits: splits }), `Final hours saved for ${st.name}.`);
        } }));
    },

    async runSignoff(jobId, btn, call, okText) {
      if (this.busy) return;
      this.busy = true; if (btn) { btn.disabled = true; }
      try { await call(); this.message(okText); }
      catch (e) { if (!this.handleAuthError(e)) this.message(e.message, true); }
      finally { this.busy = false; if (btn) btn.disabled = false; }
      if (!$('shSignoff').hidden) await this.openSignoff(jobId, true);
    },
    signStep(jobId, step, hours, btn) {
      return this.runSignoff(jobId, btn, () => ShApi.rpc('shop_sign_step', { p_job_id: jobId, p_step: step, p_hours: String(hours || '0') }),
        Number(hours) > 0 ? `Signed ${hours} hrs on ${step}.` : `Took back your sign-off on ${step}.`);
    },
    disputeStep(jobId, step) {
      const note = root.prompt(`What's wrong with the split on "${step}"? The payroll manager will settle it.`);
      if (note === null) return;
      return this.runSignoff(jobId, null, () => ShApi.rpc('shop_dispute_step', { p_job_id: jobId, p_step: step, p_note: note }), `Flagged ${step} for the payroll manager.`);
    },

    // ---------- payments on a job (shop-017) ----------
    payText(j) {
      const b = this.balances?.[j.id];
      if (b && Number(b.amount_paid) > 0 && j.payment_status !== 'paid') return `Paid ${money(b.amount_paid)} of ${money(j.total_amount)}`;
      return PAY_LABEL[j.payment_status] || 'Unpaid';
    },

    async openPayments(jobId, keepMessage = false) {
      if (this.busy) return;
      if (!keepMessage) this.message('');   // after a save, leave its result on screen
      const j = this.jobs.find(x => x.id === jobId);
      if (!j) return;
      let pays;
      try {
        pays = await ShApi.select('shop_job_payments', `select=*&job_id=eq.${encodeURIComponent(jobId)}&order=paid_on.asc,created_at.asc`);
      } catch (e) {
        if (this.handleAuthError(e)) return;
        this.message(/shop_job_payments|Could not find|does not exist/i.test(e.message) ? 'Payments are not set up on the server yet (ask Tyler to run the shop-017 SQL file).' : `Could not open payments: ${e.message}`, true);
        return;
      }
      this.payJobId = jobId;
      const c = this.customer(j.customer_id) || {};
      const live = pays.filter(p => !p.voided_at);
      const paidCents = live.reduce((n, p) => n + ShCalc.centsOf(p.amount), 0n);
      const dueCents = ShCalc.centsOf(j.total_amount ?? 0) - paidCents;
      $('shPayTitle').textContent = `Payments · ${wo(j.estimate_number)}`;
      $('shPaySub').textContent = [c.name, bikeLabel(this.bike(j.bike_id))].filter(Boolean).join(' · ');
      $('shPayTotals').replaceChildren(
        el('div', {}, el('span', { class: 'sh-muted', text: 'Total' }), el('strong', { text: money(j.total_amount) })),
        el('div', {}, el('span', { class: 'sh-muted', text: 'Paid' }), el('strong', { text: ShCalc.money(paidCents) })),
        el('div', {}, el('span', { class: 'sh-muted', text: dueCents < 0n ? 'Overpaid' : 'Balance due' }), el('strong', { id: 'shPayDue', text: ShCalc.money(dueCents < 0n ? -dueCents : dueCents) })));
      const f = $('shPayForm');
      f.reset();
      $('shPayAmount').value = dueCents > 0n ? ShCalc.money(dueCents).replace(/[$,]/g, '') : '';
      $('shPayDate').value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      f.hidden = dueCents <= 0n;
      $('shPayDone').hidden = dueCents > 0n;
      $('shPayList').replaceChildren(...(pays.length ? pays.map(p => el('li', { class: `sh-pay-row${p.voided_at ? ' sh-pay-void' : ''}` },
        el('span', { text: `${fmtDate(p.paid_on)} · ${money(p.amount)} · ${PAY_METHOD[p.method] || p.method}${p.reference ? ` · ${p.reference}` : ''}` }),
        p.note ? el('span', { class: 'sh-muted', text: p.note }) : null,
        p.voided_at ? el('span', { class: 'sh-tag', text: `Void: ${p.void_reason || ''}` })
          : el('button', { type: 'button', class: 'sh-btn sh-btn-quiet', text: 'Void', onclick: ev => this.voidPayment(p, ev.currentTarget) })))
        : [el('li', { class: 'sh-muted', text: 'No payments recorded yet.' })]));
      this.show('shPayments');
    },

    async savePayment(ev) {
      ev.preventDefault();
      if (this.busy) return;
      const jobId = this.payJobId; const j = this.jobs.find(x => x.id === jobId);
      const btn = $('shPaySave');
      const payment = { amount: $('shPayAmount').value.replace(/[$,\s]/g, ''), paid_on: $('shPayDate').value, method: $('shPayMethod').value,
        reference: $('shPayRef').value, note: $('shPayNote').value };
      if (!payment.method) { this.message('Pick how they paid.', true); return; }
      const typed = ['shPayAmount', 'shPayDate', 'shPayMethod', 'shPayRef', 'shPayNote'].map(id => [id, $(id).value]);
      let saved = false;
      this.busy = true; btn.disabled = true; btn.textContent = 'Saving…';
      try {
        if (!this.payDraftId || this.payDraftFor !== JSON.stringify([jobId, payment])) { this.payDraftId = genId(); this.payDraftFor = JSON.stringify([jobId, payment]); }
        const r = await ShApi.rpc('shop_record_job_payment', { p_id: this.payDraftId, p_job_id: jobId, p_payment: payment });
        this.payDraftId = null;
        saved = true;
        this.message(`${money(payment.amount)} recorded on ${wo(j?.estimate_number)}. It is now ${(PAY_LABEL[r?.payment_status] || '').toLowerCase()}.`);
      } catch (e) {
        if (!this.handleAuthError(e)) this.message(`Payment not saved: ${e.message}`, true);
      } finally { this.busy = false; btn.disabled = false; btn.textContent = 'Save payment'; }
      await this.refresh();
      if (!$('shPayments').hidden) await this.openPayments(jobId, true);
      // A failed save keeps what was typed, so it can be sent again without retyping.
      if (!saved && !$('shPayments').hidden && this.payJobId === jobId) for (const [id, value] of typed) $(id).value = value;
    },

    async voidPayment(p, btn) {
      if (this.busy) return;
      const reason = root.prompt(`Void the ${money(p.amount)} payment from ${fmtDate(p.paid_on)}? It stays on record, marked void. Why?`);
      if (reason === null) return;
      this.busy = true; btn.disabled = true;
      try {
        await ShApi.rpc('shop_void_job_payment', { p_id: p.id, p_reason: reason });
        this.message(`Voided the ${money(p.amount)} payment.`);
      } catch (e) {
        if (!this.handleAuthError(e)) this.message(`Not voided: ${e.message}`, true);
      } finally { this.busy = false; }
      await this.refresh();
      if (!$('shPayments').hidden) await this.openPayments(p.job_id, true);
    },

    // ---------- locked intake photos (shop-018) ----------
    async openIntake(jobId, keepMessage = false) {
      if (this.busy) return;
      if (!keepMessage) this.message('');   // after a save, leave its result on screen
      const j = this.jobs.find(x => x.id === jobId);
      if (!j) return;
      let photos;
      try {
        photos = await ShApi.select('shop_condition_photos', `select=id,storage_path,note,taken_at,taken_by&job_id=eq.${encodeURIComponent(jobId)}&order=taken_at.asc`);
      } catch (e) {
        if (this.handleAuthError(e)) return;
        this.message(/shop_condition_photos|Could not find|does not exist/i.test(e.message) ? 'Intake photos are not set up on the server yet (ask Tyler to run the shop-018 SQL file).' : `Could not open photos: ${e.message}`, true);
        return;
      }
      this.intakeJobId = jobId;
      const c = this.customer(j.customer_id) || {};
      $('shInTitle').textContent = `Intake photos · ${wo(j.estimate_number)}`;
      $('shInSub').textContent = [c.name, bikeLabel(this.bike(j.bike_id))].filter(Boolean).join(' · ');
      $('shInCount').textContent = photos.length >= MIN_INTAKE ? `${photos.length} photos saved.`
        : `${photos.length} of at least ${MIN_INTAKE} photos. Get the front, back, both sides and any damage up close.`;
      $('shInCount').className = photos.length >= MIN_INTAKE ? 'sh-muted' : 'sh-warn';
      $('shInFiles').value = ''; $('shInNote').value = '';
      $('shInGrid').replaceChildren(...photos.map((p, i) => {
        const img = el('img', { alt: `Intake photo ${i + 1}` });
        this.condSrc(p.storage_path).then(src => { img.src = src; }).catch(() => { img.alt = 'Photo unavailable'; img.classList.add('sh-photo-bad'); });
        return el('figure', {}, img, el('figcaption', { text: `${new Date(p.taken_at).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${p.note ? ' · ' + p.note : ''}` }));
      }));
      this.show('shIntake');
    },

    condSrc(path) {
      const key = `${COND_BUCKET}/${path}`;
      if (!this.photoCache.has(key)) {
        this.photoCache.set(key, ShApi.download(COND_BUCKET, path).then(b => URL.createObjectURL(b)).catch(e => { this.photoCache.delete(key); throw e; }));
      }
      return this.photoCache.get(key);
    },

    // Each file is uploaded once, then saved to the job. A retry skips what is already saved.
    async saveIntake() {
      if (this.busy) return;
      const jobId = this.intakeJobId; const files = [...$('shInFiles').files];
      if (!files.length) { this.message('Take or pick at least one photo first.', true); return; }
      const btn = $('shInSave'); const note = $('shInNote').value;
      this.busy = true; btn.disabled = true;
      let saved = 0;
      try {
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          btn.textContent = `Saving photo ${i + 1} of ${files.length}…`;
          const ext = (/\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1] || 'jpg').toLowerCase();
          const id = genId(); const path = `job/${jobId}/${Date.now()}-${id.slice(0, 8)}.${ext}`;
          await ShApi.upload(COND_BUCKET, path, file, file.type || 'image/jpeg');
          await ShApi.rpc('shop_add_condition_photo', { p_id: id, p_kind: 'intake', p_target_id: jobId, p_path: path, p_note: note || null });
          saved++;
        }
        this.message(`${saved} intake photo${saved === 1 ? '' : 's'} saved and locked.`);
      } catch (e) {
        if (!this.handleAuthError(e)) this.message(`${saved ? `${saved} saved, then ` : ''}a photo was not saved: ${e.message}. Pick the rest again and press Save.`, true);
      } finally { this.busy = false; btn.disabled = false; btn.textContent = 'Save photos'; }
      await this.refresh();
      if (!$('shIntake').hidden) await this.openIntake(jobId, true);
    },

    // ---------- editor ----------
    async openEditor(jobId) {
      if (this.busy) return;
      this.message('');
      let job = null, items = [];
      if (jobId) {
        // Always reopen from the database so we edit what is really saved.
        try {
          await this.refresh();
          job = this.jobs.find(j => j.id === jobId);
          if (!job) throw new Error('That job no longer exists.');
          items = await ShApi.select('shop_job_line_items', `select=*&job_id=eq.${encodeURIComponent(jobId)}&order=sort_order.asc`);
        } catch (e) { if (!this.handleAuthError(e)) this.message(`Could not open the estimate: ${e.message}`, true); return; }
      }
      const s = this.settings || {};
      this.form = {
        jobId: job?.id || genId(), isNew: !job, expectedUpdatedAt: job?.updated_at || null,
        status: job?.status || 'estimate', estimateNumber: job?.estimate_number ?? null,
        customerId: job?.customer_id || genId(), customerIsNew: !job,
        bikeId: job?.bike_id || genId(), bikeIsNew: !job?.bike_id, noBike: !!job && !job.bike_id,
        photos: [], uploaded: [], dirty: false,
      };
      $('shEstimateForm').reset();
      $('shJobLines').replaceChildren();
      $('shFormErrors').hidden = true;
      $('shBookPick').hidden = true; $('shFromBook').setAttribute('aria-expanded', 'false');
      $('shFormTitle').textContent = job ? 'Edit estimate' : 'New estimate';
      const nextNo = Math.max(1000, ...this.jobs.map(j => Number(j.estimate_number) || 0)) + 1;
      $('shFormNumber').textContent = job ? wo(job.estimate_number) : `${wo(nextNo)} (confirmed when saved)`;
      $('shStatusText').value = STATUS_LABEL[this.form.status];
      $('shJobDate').value = job?.job_date?.slice(0, 10) || localToday();
      $('shCustomerNotes').value = job?.customer_notes || '';
      $('shNotes').value = job?.notes || '';
      $('shInvoiceNumber').value = job?.invoice_number || '';
      const rate = job ? job.tax_rate : s.default_tax_rate;
      $('shTaxRate').value = rate === null || rate === undefined ? '' : numText(rate);
      $('shTaxApplies').value = (job ? job.tax_applies_to : s.default_tax_applies_to) || 'parts';

      this.renderCustomerOptions();
      $('shCustomerPick').value = job ? job.customer_id : '';
      this.fillCustomer(job ? this.customer(job.customer_id) : null);
      this.renderBikeOptions();
      if (job?.bike_id) { $('shBikePick').value = job.bike_id; this.fillBike(this.bike(job.bike_id)); }
      else if (job) { $('shBikePick').value = '__none'; this.fillBike(null); }
      else { $('shBikePick').value = ''; this.fillBike(null); }

      const split = splitMixedRates(items);
      for (const row of ShCalc.groupJobs(split.items)) this.addJob(row);
      if (!items.length) this.addJob();
      this.recalc();
      this.show('shEditor');
      if (split.renamed.length) this.message(`${split.renamed.join(', ')} had two labor rates, so it is on separate lines to keep the price.`);
      $('shSaveBtn').disabled = false; $('shSaveBtn').textContent = 'Save estimate';
    },

    renderCustomerOptions() {
      $('shCustomerPick').replaceChildren(el('option', { value: '', text: 'New customer…' }),
        ...this.customers.map(c => el('option', { value: c.id, text: [c.name, c.phone].filter(Boolean).join(' · ') })));
    },

    renderBikeOptions() {
      const f = this.form;
      const bikes = f.customerIsNew ? [] : this.bikes.filter(b => b.customer_id === f.customerId);
      $('shBikePick').replaceChildren(el('option', { value: '', text: 'New bike…' }),
        ...bikes.map(b => el('option', { value: b.id, text: `${bikeLabel(b) || 'Bike'}${b.vin ? ' · ' + b.vin : ''}` })),
        el('option', { value: '__none', text: 'No bike on this job' }));
    },

    fillCustomer(c) {
      $('shName').value = c?.name || ''; $('shPhone').value = c?.phone || '';
      $('shEmail').value = c?.email || ''; $('shAddress').value = c?.address || '';
    },

    pickCustomer(id) {
      const f = this.form; f.dirty = true;
      if (id) { f.customerId = id; f.customerIsNew = false; this.fillCustomer(this.customer(id)); }
      else { f.customerId = genId(); f.customerIsNew = true; this.fillCustomer(null); }
      this.renderBikeOptions();
      const own = this.bikes.filter(b => b.customer_id === f.customerId);
      if (own.length === 1) { $('shBikePick').value = own[0].id; this.pickBike(own[0].id); }
      else { $('shBikePick').value = ''; this.pickBike(''); }
    },

    fillBike(b) {
      $('shYear').value = numText(b?.year); $('shMake').value = b?.make || ''; $('shModel').value = b?.model || '';
      $('shVin').value = b?.vin || ''; $('shMileage').value = numText(b?.mileage);
      $('shPhotoFiles').value = '';
      this.form.photos = Array.isArray(b?.photo_urls) ? [...b.photo_urls] : [];
      this.form.uploaded = [];
      $('shBikeFields').hidden = this.form.noBike;
      this.renderPhotos();
    },

    pickBike(id) {
      const f = this.form; f.dirty = true;
      f.noBike = id === '__none';
      if (id && id !== '__none') { f.bikeId = id; f.bikeIsNew = false; this.fillBike(this.bike(id)); }
      else { f.bikeId = genId(); f.bikeIsNew = true; this.fillBike(null); }
    },

    // Photos are stored as storage paths ("<bike id>/<file>"). Older records may
    // hold full public URLs; both are loaded through the staff sign-in.
    photoPath(ref) {
      const m = /\/storage\/v1\/object\/(?:public|authenticated|sign)\/shop-bike-photos\/([^?]+)/.exec(ref);
      return m ? m[1].split('/').map(decodeURIComponent).join('/') : ref;
    },

    async photoSrc(ref) {
      const path = this.photoPath(ref);
      if (!this.photoCache.has(path)) {
        this.photoCache.set(path, ShApi.download(BUCKET, path).then(b => URL.createObjectURL(b)).catch(e => { this.photoCache.delete(path); throw e; }));
      }
      return this.photoCache.get(path);
    },

    renderPhotos() {
      const f = this.form; const box = $('shPhotoPreview');
      const saved = f.photos.map((ref, i) => {
        const img = el('img', { alt: `Bike photo ${i + 1}` });
        this.photoSrc(ref).then(src => { img.src = src; }).catch(() => { img.alt = 'Photo unavailable'; img.classList.add('sh-photo-bad'); });
        return el('figure', {}, img, el('button', { type: 'button', class: 'sh-photo-x', title: 'Remove photo', 'aria-label': `Remove photo ${i + 1}`,
          onclick: () => { f.photos.splice(i, 1); f.dirty = true; this.renderPhotos(); } }, '×'));
      });
      const pending = [...$('shPhotoFiles').files].map(file => {
        const img = el('img', { alt: `New photo ${file.name}` }); img.src = URL.createObjectURL(file);
        return el('figure', { class: 'sh-photo-new' }, img, el('figcaption', { text: 'new' }));
      });
      box.replaceChildren(...saved, ...pending);
    },

    // Enter (or the phone keyboard's Next key) moves to the next box; it used to save a
    // half-written estimate. On the last job's Hours it starts a new job. Ctrl/Cmd+Enter saves.
    enterMovesOn(e) {
      const t = e.target;
      if (e.key !== 'Enter' || e.isComposing || t.tagName !== 'INPUT' || t.type === 'file') return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) return this.save();
      const row = t.closest('.sh-line');
      if (row && t.classList.contains('sh-l-hours') && row === $('shJobLines').lastElementChild && !this.readJobs().at(-1).empty) {
        this.form.dirty = true;
        return this.addJob().querySelector('.sh-l-desc').focus();
      }
      const boxes = [...$('shEstimateForm').querySelectorAll('input, select, textarea, #shSaveBtn')]
        .filter(b => !b.readOnly && !b.disabled && b.type !== 'file' && b.getClientRects().length);
      boxes[boxes.indexOf(t) + 1]?.focus();
    },

    // One row per job: name, parts price, our cost (internal), hours (pick or
    // type), labor (hours x the shop rate, filled in), amount.
    addJob(it = {}) {
      const field = (cls, label, props) => el('label', { class: `sh-lf sh-f-${cls}` }, el('span', { text: label }), el('input', { class: `sh-l-${cls}`, 'aria-label': label, autocomplete: 'off', enterkeyhint: 'next', ...props }));
      const row = el('div', { class: 'sh-line sh-lines-job', dataset: { rate: it.rate || '' } },
        field('desc', 'Job', { placeholder: 'e.g. Brake pads', list: 'shJobNames', value: it.name || '' }),
        field('parts', 'Parts price', { inputmode: 'decimal', placeholder: '0.00', value: it.parts || '' }),
        field('cost', 'What we paid for parts (internal, optional)', { inputmode: 'decimal', placeholder: '0.00', value: it.cost || '' }),
        field('hours', 'Hours', { inputmode: 'decimal', placeholder: '0', list: 'shHoursList', value: it.hours || '' }),
        el('output', { class: 'sh-l-labor', 'aria-label': 'Labor amount', text: '$0.00' }),
        el('output', { class: 'sh-l-total', 'aria-label': 'Job amount', text: '$0.00' }),
        el('button', { type: 'button', class: 'sh-l-x', 'aria-label': 'Remove job', title: 'Remove job', onclick: () => { row.remove(); this.form.dirty = true; this.recalc(); } }, '×'));
      // Picking a saved job refills its usual hours (only if hours is still empty).
      row.querySelector('.sh-l-desc').addEventListener('change', () => {
        const sj = this.savedJob(row.querySelector('.sh-l-desc').value); const h = row.querySelector('.sh-l-hours');
        if (sj && sj.hours && !h.value.trim()) { h.value = String(Number(sj.hours)); this.form.dirty = true; this.recalc(); }
      });
      $('shJobLines').append(row);
      this.recalc();
      return row;
    },

    // Job rows as typed. Completely empty rows are ignored (not saved).
    readJobs() {
      return [...document.querySelectorAll('#shJobLines .sh-line')].map(r => {
        const v = c => r.querySelector(c)?.value?.trim() ?? '';
        const job = { name: v('.sh-l-desc'), parts: v('.sh-l-parts'), cost: v('.sh-l-cost'), hours: v('.sh-l-hours'), rate: r.dataset.rate || '' };
        return { row: r, job, empty: !job.name && !job.parts && !job.cost && !job.hours };
      });
    },

    recalc() {
      if (!this.form) return null;
      const rows = this.readJobs();
      const used = rows.filter(r => !r.empty);
      const items = ShCalc.jobsToItems(used.map(r => r.job));
      const r = ShCalc.calculate(items, { rate: $('shTaxRate').value, appliesTo: $('shTaxApplies').value });
      // per-row display: add up the (part, labor) items that belong to each job row
      let idx = 0;
      const hoursTotal = sumHours(used.map(u => u.job.hours));
      for (const u of rows) {
        const out = u.row.querySelector('.sh-l-total'), lab = u.row.querySelector('.sh-l-labor');
        if (u.empty) { out.textContent = ''; lab.textContent = ''; continue; }
        const mine = ShCalc.jobsToItems([u.job]);
        let jobTotal = 0n, labTotal = 0n;
        for (const it of mine) { const t = r.lines[idx++].totalCents; jobTotal += t; if (it.kind === 'labor') labTotal += t; }
        lab.textContent = u.job.hours ? ShCalc.money(labTotal) : '';
        out.textContent = ShCalc.money(jobTotal);
      }
      $('shTotParts').textContent = ShCalc.money(r.partsCents);
      $('shTotLaborLabel').textContent = Number(hoursTotal) ? `Labor (${hoursTotal} hr${hoursTotal === '1' ? '' : 's'})` : 'Labor';
      $('shTotLabor').textContent = ShCalc.money(r.laborCents);
      $('shTotTaxLabel').textContent = r.appliesTo === 'none' ? 'Tax (none)' : r.taxRateSet ? `Tax ${$('shTaxRate').value.trim()}% ${TAX_LABEL[r.appliesTo]}` : 'Tax (rate not set)';
      $('shTotTax').textContent = ShCalc.money(r.taxCents);
      $('shTotTotal').textContent = ShCalc.money(r.totalCents);
      $('shTotInternal').textContent = `Internal: our parts cost ${ShCalc.money(r.partsCostCents)} · parts profit ${ShCalc.money(r.partsCents - r.partsCostCents)}`;
      return { calc: r, items, jobs: used.map(u => u.job) };
    },

    validate(calc) {
      const errs = calc.errors.filter(e => !/description is required/.test(e));
      this.readJobs().forEach((u, i) => { if (!u.empty && !u.job.name) errs.push(`Job ${i + 1}: enter what the job is (like Brakes).`); });
      // Lines are stored by job name, so two rows with one name come back (and print) as one.
      const seen = new Map();
      this.readJobs().forEach((u, i) => {
        const key = u.job.name.toLowerCase(); if (u.empty || !key) return;
        if (seen.has(key)) errs.push(`Job ${i + 1} has the same name as job ${seen.get(key)}. Give each its own name (like Tires front and Tires rear) so each prints on its own line.`);
        else seen.set(key, i + 1);
      });
      if (!$('shName').value.trim()) errs.unshift('Customer name is required.');
      if (!$('shJobDate').value) errs.push('Date is required.');
      if (!this.form.noBike) {
        if ($('shYear').value.trim() && !/^\d{4}$/.test($('shYear').value.trim())) errs.push('Year must be 4 digits, like 2015.');
        if ($('shMileage').value.trim() && !/^\d{1,9}$/.test($('shMileage').value.trim().replace(/,/g, ''))) errs.push('Mileage must be a whole number.');
      }
      return errs;
    },

    bikeEntered() {
      return ['shYear', 'shMake', 'shModel', 'shVin', 'shMileage'].some(id => $(id).value.trim()) || this.form.photos.length || $('shPhotoFiles').files.length;
    },

    // Upload new photo files once; a retry after a failed save reuses them.
    async uploadPhotos(bikeId) {
      const f = this.form; const files = [...$('shPhotoFiles').files];
      for (let i = f.uploaded.length; i < files.length; i++) {
        const file = files[i];
        const ext = (/\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1] || 'jpg').toLowerCase();
        const path = `${bikeId}/${Date.now()}-${genId().slice(0, 8)}.${ext}`;
        $('shSaveBtn').textContent = `Uploading photo ${i + 1} of ${files.length}…`;
        await ShApi.upload(BUCKET, path, file, file.type || 'image/jpeg');
        f.uploaded.push(path);
      }
      return [...f.photos, ...f.uploaded];
    },

    async save() {
      const f = this.form; if (!f || this.busy) return;
      const { calc, items, jobs } = this.recalc();
      const errs = this.validate(calc);
      const box = $('shFormErrors');
      if (errs.length) { box.replaceChildren(el('strong', { text: 'Fix before saving:' }), el('ul', {}, errs.map(e => el('li', { text: e })))); box.hidden = false; box.scrollIntoView?.({ block: 'center' }); return; }
      box.hidden = true;
      if (this.offerVariants()) return this.save();
      $('shNotes').value = this.bookNotes($('shNotes').value);
      if (!calc.taxRateSet && calc.appliesTo !== 'none' && !root.confirm('No tax rate is entered, so this estimate will show $0.00 tax. Save anyway?')) return;

      this.busy = true; const btn = $('shSaveBtn'); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const withBike = !f.noBike && (!f.bikeIsNew || this.bikeEntered());
        const photos = withBike ? await this.uploadPhotos(f.bikeId) : [];
        btn.textContent = 'Saving…';
        const res = await ShApi.rpc('shop_save_estimate', {
          p_job_id: f.jobId, p_customer_id: f.customerId,
          p_customer: { name: $('shName').value, phone: $('shPhone').value, email: $('shEmail').value, address: $('shAddress').value },
          p_bike_id: withBike ? f.bikeId : null,
          p_bike: withBike ? { vin: $('shVin').value, make: $('shMake').value, model: $('shModel').value, year: $('shYear').value, mileage: $('shMileage').value.replace(/,/g, ''), photos } : null,
          p_job: {
            status: f.status, job_date: $('shJobDate').value, invoice_number: $('shInvoiceNumber').value,
            work_description: jobs.map(j => j.name).filter(Boolean).join(', '), customer_notes: $('shCustomerNotes').value, notes: $('shNotes').value,
            tax_rate: $('shTaxRate').value.trim(), tax_applies_to: $('shTaxApplies').value,
            expected_updated_at: f.expectedUpdatedAt,
          },
          p_items: items,
        });
        if (ShCalc.centsOf(res.total_amount) !== calc.totalCents) console.warn('Server total differs from screen total', res.total_amount, calc.total);
        f.dirty = false; this.book = null;
        // Remember these jobs and their hours for next time (best effort, never blocks the save).
        try { await ShApi.rpc('shop_remember_jobs', { p_jobs: jobs.map(j => ({ name: j.name, hours: j.hours })) }); await this.loadSavedJobs(); } catch { /* shop-007 not installed yet */ }
        this.message(`${wo(res.estimate_number)} saved.`);
        this.busy = false;
        await this.openPrint(res.job_id);
      } catch (e) {
        if (!this.handleAuthError(e)) {
          box.replaceChildren(el('strong', { text: 'Not saved. ' }), document.createTextNode(e.message || 'Unknown error.'));
          box.hidden = false; box.scrollIntoView?.({ block: 'center' });
        }
      } finally { this.busy = false; btn.disabled = false; btn.textContent = 'Save estimate'; }
    },

    // ---------- bid book (Dec 16) ----------
    // Every job line ever bid, newest first, built from saved estimates (no extra table):
    // one entry per job name per estimate, with its bike. Saved job names that were never
    // on an estimate still show with their usual hours.
    async loadBook() {
      const lines = await ShApi.selectAll('shop_job_line_items', 'select=job_id,kind,description,quantity,unit_price,unit_cost,sort_order&order=job_id.asc,sort_order.asc,id.asc');
      const byJob = new Map();
      for (const r of lines || []) { if (!byJob.has(r.job_id)) byJob.set(r.job_id, []); byJob.get(r.job_id).push(r); }
      const out = [];
      for (const j of this.jobs) {
        const items = byJob.get(j.id); if (!items) continue;
        const b = this.bike(j.bike_id); const c = this.customer(j.customer_id);
        for (const g of ShCalc.groupJobs(splitMixedRates(items).items)) {
          if (!g.name) continue;
          out.push({ name: g.name, parts: g.parts, cost: g.cost, hours: g.hours, rate: g.rate, totalCents: g.totalCents,
            jobId: j.id, wo: wo(j.estimate_number), date: j.job_date, bike: bikeLabel(b), customer: c?.name || '' });
        }
      }
      const have = new Set(out.map(e => e.name.toLowerCase()));
      for (const sj of this.savedJobs) if (!have.has(sj.name_key)) out.push({ name: sj.name, hours: sj.hours ? numText(Number(sj.hours)) : '', parts: '', cost: '', rate: '', saved: true });
      this.book = out;
      return out;
    },

    bookCard(e, label, onUse) {
      return el('div', { class: 'sh-job sh-book-item' },
        el('div', { class: 'sh-job-main' },
          el('div', { class: 'sh-job-top' }, el('strong', { text: e.name }), e.saved ? null : el('span', { class: 'sh-job-total', text: ShCalc.money(e.totalCents) })),
          el('div', { class: 'sh-job-sub' },
            el('span', { text: e.bike || (e.saved ? 'Saved job, usual hours' : 'No bike on file') }),
            e.hours ? el('span', { text: `${e.hours} hr${e.rate ? ` at $${e.rate}` : ''}` }) : null,
            e.parts ? el('span', { text: `Parts ${money(e.parts)}` }) : null,
            e.wo ? el('span', { class: 'sh-job-wo', text: `${e.wo} · ${fmtDate(e.date)}` }) : null,
            e.customer ? el('span', { text: e.customer }) : null)),
        el('div', { class: 'sh-job-actions' }, el('button', { type: 'button', class: 'sh-btn sh-btn-step', text: label, onclick: () => onUse(e) })));
    },

    // Words match the job name, bike, customer or IV#. `bikeFirst` (the bike on the
    // estimate being written) puts past bids on that same model at the top.
    renderBookInto(box, query, label, onUse, bikeFirst = '') {
      const list = this.book || [];
      let hits = list.filter(e => !query.trim() || matchesWords(query, [e.name, e.bike, e.customer, e.wo]));
      const want = bikeFirst.trim().toLowerCase();
      if (want) hits = hits.map((e, i) => [String(e.bike || '').toLowerCase().includes(want) ? 0 : 1, i, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
      const MAX = 60;
      if (!hits.length) {
        box.replaceChildren(el('p', { class: 'sh-muted sh-empty', text: list.length ? 'No past bids match.' : 'No bids yet. Every estimate you save lands here for next time.' }));
        return;
      }
      box.replaceChildren(...hits.slice(0, MAX).map(e => this.bookCard(e, label, onUse)),
        hits.length > MAX ? el('p', { class: 'sh-muted', text: `Showing ${MAX} of ${hits.length}. Type more words to narrow it.` }) : null);
    },

    async openBook() {
      if (!this.confirmLeave()) return;
      this.show('shBook');
      $('shBookList').replaceChildren(el('p', { class: 'sh-muted', text: 'Loading…' }));
      try { await this.refresh(); await this.loadBook(); this.renderBook(); $('shBookSearch').focus(); }
      catch (e) { if (!this.handleAuthError(e)) $('shBookList').replaceChildren(el('p', { class: 'sh-msg-error', text: `Could not load past bids: ${e.message}` })); }
    },

    renderBook() { this.renderBookInto($('shBookList'), $('shBookSearch').value, 'Start new bid', e => this.startBidFrom(e)); },

    async startBidFrom(e) {
      await this.openEditor(null);
      if (this.form) this.useBookEntry(e);
    },

    async toggleBookPick() {
      const box = $('shBookPick'); const open = box.hidden;
      box.hidden = !open; $('shFromBook').setAttribute('aria-expanded', String(open));
      if (!open) return;
      $('shBookPickList').replaceChildren(el('p', { class: 'sh-muted', text: 'Loading…' }));
      try { if (!this.book) await this.loadBook(); this.renderBookPick(); $('shBookPickSearch').focus(); }
      catch (e) { if (!this.handleAuthError(e)) $('shBookPickList').replaceChildren(el('p', { class: 'sh-msg-error', text: `Could not load past bids: ${e.message}` })); }
    },

    renderBookPick() {
      this.renderBookInto($('shBookPickList'), $('shBookPickSearch').value, 'Add', e => this.useBookEntry(e), $('shModel')?.value || $('shMake')?.value || '');
    },

    // Adds the past job as a row on the open estimate, remembering where it came from so
    // the save can note what was changed for this bike.
    useBookEntry(e) {
      const rows = this.readJobs();
      if (rows.length === 1 && rows[0].empty) rows[0].row.remove();
      const row = this.addJob({ name: e.name, parts: e.parts, cost: e.cost, hours: e.hours, rate: e.rate });
      row.dataset.from = JSON.stringify({ name: e.name, wo: e.wo || '', bike: e.bike || '', parts: e.parts || '', hours: e.hours || '' });
      row.classList.add('sh-from-book');
      this.form.dirty = true; this.recalc();
      this.message(`${e.name} added. Change the hours or parts if this bike is different.`);
      row.querySelector('.sh-l-hours')?.focus();
    },

    // What changed on a row taken from the bid book: [] when it is the same price.
    bookChanges(from, job) {
      const same = (a, b) => (ShCalc.parseScaled(String(a || '0'), 2) ?? -1n) === (ShCalc.parseScaled(String(b || '0'), 2) ?? -1n);
      const ch = [];
      if (!same(from.hours, job.hours)) ch.push(`hours ${from.hours || 0} to ${job.hours || 0}`);
      if (!same(from.parts, job.parts)) ch.push(`parts ${money(from.parts || 0)} to ${money(job.parts || 0)}`);
      return ch;
    },

    // Internal-notes line per bid-book row, e.g. "Bid book: Rear tire from IV#1023
    // (2012 Honda Goldwing), changed hours 1 to 1.5." Re-saving replaces its own line.
    bookNotes(base) {
      let lines = String(base || '').split('\n');
      for (const u of this.readJobs()) {
        if (u.empty || !u.row.dataset.from) continue;
        let from; try { from = JSON.parse(u.row.dataset.from); } catch { continue; }
        const head = `Bid book: ${from.name} from ${from.wo || 'saved job'}`;
        const ch = this.bookChanges(from, u.job);
        const renamed = u.job.name !== from.name ? `, saved as ${u.job.name}` : '';
        lines = lines.filter(l => !l.startsWith(head));
        lines.push(`${head}${from.bike ? ` (${from.bike})` : ''}${ch.length ? `, changed ${ch.join(', ')}` : ', same price'}${renamed}.`);
      }
      return lines.join('\n').replace(/^\n+/, '');
    },

    // A bid-book job repriced for this bike can be kept as its own job, named for the
    // model ("Rear tire: Goldwing"), so it comes up next time for that bike. Asks once per
    // row; returns true when a name changed (the caller saves again with the new names).
    offerVariants() {
      const model = ($('shModel').value || $('shMake').value || '').trim();
      if (!model || this.form?.noBike) return false;
      let changed = false;
      for (const u of this.readJobs()) {
        if (u.empty || !u.row.dataset.from || u.row.dataset.asked) continue;
        let from; try { from = JSON.parse(u.row.dataset.from); } catch { continue; }
        u.row.dataset.asked = '1';
        if (!this.bookChanges(from, u.job).length || u.job.name.toLowerCase().includes(model.toLowerCase())) continue;
        const name = `${u.job.name}: ${model}`.slice(0, 80);
        if (root.confirm(`${u.job.name} has a new price for this bike. Save it as its own job, "${name}", so it comes up next time for a ${model}?`)) {
          u.row.querySelector('.sh-l-desc').value = name; changed = true;
        }
      }
      if (changed) this.recalc();
      return changed;
    },

    // ---------- customer copy ----------
    async openPrint(jobId) {
      this.message('', false);
      let job, items;
      try {
        await this.refresh();
        job = this.jobs.find(j => j.id === jobId);
        if (!job) throw new Error('That job no longer exists.');
        items = await ShApi.select('shop_job_line_items', `select=kind,description,quantity,unit_price,sort_order&job_id=eq.${encodeURIComponent(jobId)}&order=sort_order.asc`);
      } catch (e) { if (!this.handleAuthError(e)) this.message(`Could not open the estimate: ${e.message}`, true); return; }
      let pays = [];
      if (this.balances) {
        try {
          pays = (await ShApi.select('shop_job_payments', `select=amount,paid_on,method,voided_at&job_id=eq.${encodeURIComponent(jobId)}&order=paid_on.asc`)).filter(p => !p.voided_at);
        } catch (e) {
          // Never hand a customer a copy that leaves out money they already paid.
          if (this.handleAuthError(e)) return;
          if (this.balances[jobId]?.has_payments) { this.message(`Could not load the payments, so the copy was not made. Try again. (${e.message})`, true); return; }
        }
      }
      this.printJobId = jobId;
      $('shDoc').replaceChildren(...this.buildDoc(job, items, pays).filter(Boolean));
      document.title = `SIC Cycles ${job.status === 'complete' ? 'Invoice' : 'Estimate'} ${wo(job.estimate_number)} — ${this.customer(job.customer_id)?.name || ''}`;
      this.show('shPrintView');
    },

    // Builds the customer copy from SAVED data only. Never includes parts
    // cost, profit, invoice-internal fields or internal notes.
    buildDoc(job, items, pays = []) {
      const s = this.settings || {}; const c = this.customer(job.customer_id) || {}; const b = this.bike(job.bike_id);
      const jobs = ShCalc.groupJobs(items);
      const jobRow = j => el('tr', {},
        el('td', { text: j.name }),
        el('td', { class: 'num', text: j.partsCents ? ShCalc.money(j.partsCents) : '' }),
        el('td', { class: 'num', text: j.hours ? `${j.hours} hr` : '' }),
        el('td', { class: 'num', text: j.laborCents ? ShCalc.money(j.laborCents) : '' }),
        el('td', { class: 'num', text: ShCalc.money(j.totalCents) }));
      const taxLabel = job.tax_applies_to === 'none' ? 'Tax' : job.tax_rate === null || job.tax_rate === undefined ? 'Tax (not included)' : `Tax ${numText(job.tax_rate)}% ${TAX_LABEL[job.tax_applies_to]}`;
      const isInv = job.status === 'complete';
      const contact = [s.phone, s.email].filter(Boolean).join(' · ');
      const bikeBits = b ? [bikeLabel(b), b.vin ? `VIN ${b.vin}` : '', b.mileage !== null && b.mileage !== undefined ? `${Number(b.mileage).toLocaleString('en-US')} mi` : ''].filter(Boolean) : [];
      return [
        el('header', { class: 'sh-doc-head' },
          el('div', {},
            el('img', { class: 'sh-doc-logo', src: 'sic-logo.png', alt: s.business_name || 'SIC Cycles' }),
            s.address ? el('div', { class: 'sh-doc-addr', text: s.address }) : null,
            contact ? el('div', { text: contact }) : null),
          el('div', { class: 'sh-doc-meta' },
            el('div', { class: 'sh-doc-title', text: isInv ? 'INVOICE' : 'ESTIMATE' }),
            el('div', { text: wo(job.estimate_number) }),
            el('div', { text: `Date ${fmtDate(job.job_date)}` }),
            isInv ? el('div', { text: `Status: ${{ paid: 'Paid', partial: 'Partial payment', unpaid: 'Unpaid' }[job.payment_status] || 'Unpaid'}` }) : null)),
        el('div', { class: 'sh-doc-parties' },
          el('div', {}, el('h3', { text: 'Customer' }), el('div', { text: c.name || '' }),
            c.phone ? el('div', { text: c.phone }) : null, c.email ? el('div', { text: c.email }) : null,
            c.address ? el('div', { text: c.address }) : null),
          el('div', {}, el('h3', { text: 'Motorcycle' }), ...(bikeBits.length ? bikeBits.map(t => el('div', { text: t })) : [el('div', { text: '—' })]))),
        el('table', { class: 'sh-doc-table' },
          el('thead', {}, el('tr', {}, el('th', { text: 'Work to be done' }), el('th', { class: 'num', text: 'Parts' }), el('th', { class: 'num', text: 'Hours' }), el('th', { class: 'num', text: 'Labor' }), el('th', { class: 'num', text: 'Amount' }))),
          el('tbody', {}, ...(jobs.length ? jobs.map(jobRow) : [el('tr', {}, el('td', { colspan: '5', text: 'No work listed.' }))])),
          jobs.length ? el('tfoot', {}, el('tr', { class: 'sh-doc-sum' }, el('td', { text: 'Subtotal' }),
            el('td', { class: 'num', text: money(job.parts_amount) }),
            el('td', { class: 'num', text: jobs.some(j => j.hours) ? `${sumHours(jobs.map(j => j.hours))} hr` : '' }),
            el('td', { class: 'num', text: money(job.labor_amount) }),
            el('td', { class: 'num', text: ShCalc.money(jobs.reduce((n, j) => n + j.totalCents, 0n)) }))) : null),
        el('table', { class: 'sh-doc-totals' }, el('tbody', {},
          el('tr', {}, el('td', { text: taxLabel }), el('td', { class: 'num', text: money(job.tax_amount) })),
          el('tr', { class: 'sh-doc-grand' }, el('td', { text: isInv ? 'Total' : 'Estimated total' }), el('td', { class: 'num', text: money(job.total_amount) })),
          ...pays.map(p => el('tr', { class: 'sh-doc-paid' }, el('td', { text: `Paid ${fmtDate(p.paid_on)} (${PAY_METHOD[p.method] || p.method})` }), el('td', { class: 'num', text: `-${money(p.amount)}` }))),
          pays.length ? el('tr', { class: 'sh-doc-grand' }, el('td', { text: 'Balance due' }),
            el('td', { class: 'num', text: ShCalc.money(ShCalc.centsOf(job.total_amount ?? 0) - pays.reduce((n, p) => n + ShCalc.centsOf(p.amount), 0n)) })) : null)),
        job.customer_notes ? el('div', { class: 'sh-doc-block' }, el('h3', { text: 'Notes' }), el('p', { class: 'sh-pre', text: job.customer_notes })) : null,
        s.estimate_terms ? el('div', { class: 'sh-doc-block sh-doc-terms' }, el('p', { class: 'sh-pre', text: s.estimate_terms })) : null,
        isInv ? null : el('p', { class: 'sh-doc-auth', text: 'I authorize the work listed above.' }),
        el('div', { class: 'sh-doc-sign' },
          el('div', {}, el('span', { text: 'Authorized by (signature)' })), el('div', {}, el('span', { text: 'Date' }))),
      ];
    },

    // ---------- settings ----------
    async openSettings() {
      if (!this.confirmLeave()) return;
      if (!(await this.refresh())) return;
      const s = this.settings || {};
      $('shSetName').value = s.business_name || 'SIC Cycles'; $('shSetPhone').value = s.phone || '';
      $('shSetEmail').value = s.email || ''; $('shSetAddress').value = s.address || '';
      $('shSetTaxRate').value = s.default_tax_rate === null || s.default_tax_rate === undefined ? '' : numText(s.default_tax_rate);
      $('shSetTaxApplies').value = s.default_tax_applies_to || 'parts'; $('shSetTerms').value = s.estimate_terms || '';
      this.show('shSettings');
    },

    async saveSettings() {
      if (this.busy) return;
      const rate = $('shSetTaxRate').value.trim();
      if (rate && Number.isNaN(ShCalc.parseScaled(rate, 3))) { this.message('Tax rate must be a number like 8.7', true); return; }
      this.busy = true; const btn = $('shSetSave'); btn.disabled = true;
      try {
        await ShApi.rpc('shop_update_settings', { p_settings: {
          business_name: $('shSetName').value, phone: $('shSetPhone').value, email: $('shSetEmail').value,
          address: $('shSetAddress').value, default_tax_rate: rate, default_tax_applies_to: $('shSetTaxApplies').value,
          estimate_terms: $('shSetTerms').value } });
        this.busy = false;
        await this.refresh(); this.message('Settings saved.'); this.show('shList');
      } catch (e) { if (!this.handleAuthError(e)) this.message(`Settings not saved: ${e.message}`, true); }
      finally { this.busy = false; btn.disabled = false; }
    },
  };
  App.PREV = PREV;
  App.matchesWords = matchesWords;
  App.sumHours = sumHours;
  App.splitMixedRates = splitMixedRates;
  root.App = App;
  document.addEventListener('DOMContentLoaded', () => App.init());
})(typeof window !== 'undefined' ? window : globalThis);
