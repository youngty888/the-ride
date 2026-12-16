/* SICC Syndicate weekly meeting form.
   Reads shop data (jobs, customers, bikes, part orders) with the staff
   sign-in and fills the job call board, parts on order and shop numbers.
   Notes typed on the page are kept in this browser (localStorage), per
   meeting date, so a half-filled form survives a reload. Save to library
   stores the whole meeting (every field plus a copy of the job board,
   parts and tech hours as they were) in the shop document library
   (shop_save_document, shop-010); ?doc=<id> opens a saved meeting.
   Print gives a paper copy. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);

  const TOPICS = [
    ['calendar_week', 'Calendar review: this week', 'Events, appointments, pickups, shows.'],
    ['calendar_month', 'Calendar review: this month', 'Bigger dates coming up.'],
    ['property', 'Property', 'Shop space, lease, rent, building details.'],
    ['budgets', 'Budgets', 'What each area is allowed to spend.'],
    ['spending', 'Spending', 'What went out this week, anything over budget.'],
    ['goals', 'Goals', 'This week, this month, this year.'],
    ['production', 'Production', 'Bikes through the shop, bottlenecks, hours.'],
    ['sales', 'Sales', 'Shop sales, quotes out, follow-ups.'],
    ['organization', 'Organization', 'Who does what, systems, cleanup.'],
    ['constraints', 'Constraints', 'What is holding us back: people, parts, money, space, time.'],
    ['parts_orders', 'Parts and orders', 'Anything to order, returns, supplier problems.'],
    ['marketing', 'Marketing', 'Posts, events, ads, promotions.'],
    ['online_sales', 'Online sales', 'siccycles.com orders, listings, what is moving.'],
    ['consign_bikes', 'Consignment: bikes', 'Bikes in, priced, sold, paid out.'],
    ['consign_parts', 'Consignment: parts', 'Parts in, priced, sold, paid out.'],
  ];

  const money = n => (n == null || isNaN(n)) ? '' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const iso = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
  const daysSince = s => { if (!s) return ''; const t = Date.parse(s + (s.length === 10 ? 'T12:00:00' : '')); return isNaN(t) ? '' : Math.max(0, Math.floor((Date.now() - t) / 86400000)); };
  const shortDate = s => s ? new Date(s.length === 10 ? s + 'T12:00:00' : s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
  const STATUS = { estimate: 'Estimate', in_progress: 'In work', complete: 'Done' };
  const PAID = { unpaid: 'No', partial: 'Partial', paid: 'Yes' };

  function el(tag, attrs = {}, kids = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) { if (k === 'text') e.textContent = v; else if (k === 'cls') e.className = v; else e.setAttribute(k, v); }
    for (const k of [].concat(kids)) if (k != null) e.append(k);
    return e;
  }
  const td = (text, cls) => el('td', cls ? { cls, text: text ?? '' } : { text: text ?? '' });
  const inputCell = (name, type = 'text') => el('td', {}, el('input', { name, type, 'aria-label': name }));

  // ---------- notes kept in this browser ----------
  const keyFor = () => 'sicc-syndicate-' + ($('syDate').value || 'undated');
  function saveDraft() {
    // Start from what is already kept: job and part boxes are not on the page while
    // the shop data is loading or out of reach, and their notes must not be dropped.
    let data = {};
    try { data = JSON.parse(localStorage.getItem(keyFor()) || '{}') || {}; } catch { data = {}; }
    for (const f of $('syForm').elements) {
      if (!f.name || f.name === 'meeting_date') continue;
      data[f.name] = f.type === 'checkbox' ? f.checked : f.value;
    }
    try { localStorage.setItem(keyFor(), JSON.stringify(data)); } catch { /* private mode */ }
  }
  function loadDraft() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(keyFor()) || 'null'); } catch { data = null; }
    for (const f of $('syForm').elements) {
      if (!f.name || f.name === 'meeting_date') continue;
      const v = data ? data[f.name] : undefined;
      if (f.type === 'checkbox') f.checked = !!v;
      else if (v !== undefined) f.value = v;
      else if (f.name !== 'start_time' && f.name !== 'next_date') f.value = '';
    }
  }

  // ---------- static parts of the form ----------
  function buildTopics() {
    const box = $('syTopics');
    for (const [key, title, hint] of TOPICS) {
      box.append(el('section', { cls: 'sy-sec sy-topic' }, [
        el('h2', { text: title }),
        el('p', { cls: 'sy-note', text: hint }),
        el('textarea', { name: key + '_notes', rows: '3', 'aria-label': title + ' notes' }),
        el('div', { cls: 'sy-inline' }, [
          el('label', {}, ['Number / amount ', el('input', { name: key + '_amount' })]),
          el('label', {}, ['Follow-up owner ', el('input', { name: key + '_owner' })]),
          el('label', {}, ['Due ', el('input', { name: key + '_due', type: 'date' })]),
        ]),
      ]));
    }
  }
  function fillBlankRows(table) {
    const rows = Number(table.dataset.rows || 5), name = table.dataset.name;
    const tb = table.tBodies[0]; tb.replaceChildren();
    const cols = table.tHead.rows[0].cells.length;
    for (let r = 0; r < rows; r++) {
      const tr = el('tr');
      for (let c = 0; c < cols; c++) {
        const last = c === cols - 1 && name === 'action';
        tr.append(last ? el('td', { cls: 'sy-c' }, el('input', { type: 'checkbox', name: `${name}_${r}_${c}`, 'aria-label': 'done' }))
          : inputCell(`${name}_${r}_${c}`, /due|deadline/i.test(table.tHead.rows[0].cells[c].textContent) && c !== 1 ? 'date' : 'text'));
      }
      tb.append(tr);
    }
  }
  function blankRows(tbody, cols, n, prefix) {
    for (let r = 0; r < n; r++) {
      const tr = el('tr', { cls: 'sy-blank' });
      for (let c = 0; c < cols; c++) tr.append(inputCell(`${prefix}_extra_${r}_${c}`));
      tbody.append(tr);
    }
  }

  // ---------- shop data ----------
  // The server hands back at most 1,000 rows per request, so read in pages until a
  // short page comes back. Jobs and the status log are listed oldest first, so
  // without this the newest ones drop off the board and the numbers.
  const PAGE = 1000;
  async function selectAll(table, query) {
    const out = [];
    for (let i = 0; i < 100; i++) {
      const rows = await ShApi.select(table, `${query}&limit=${PAGE}&offset=${out.length}`);
      if (!Array.isArray(rows)) break;
      out.push(...rows);
      if (rows.length < PAGE) break;
    }
    return out;
  }
  const msg = (text, bad) => { const m = $('syMsg'); m.textContent = text; m.hidden = !text; m.classList.toggle('sh-msg-error', !!bad); };

  async function loadShop() {
    msg('');
    let ok = false; let unreachable = false;
    try { await ShApi.verify(); ok = (await ShApi.rpc('shop_has_staff_access', {})) === true; }
    catch (e) {
      if (e.status !== 401 && e.status !== 403) {
        unreachable = true;
        msg(e.status ? `Could not reach the shop: ${e.message}` : 'Could not reach the shop. Check your signal, then tap Refresh data.', true);
      }
    }
    if (!ok) {
      renderBoard([], {}, {}); renderParts([], {}, {});
      $('syAsOf').textContent = unreachable
        ? 'Could not reach the shop, so the job board and numbers are blank for hand entry. Tap Refresh data to try again.'
        : 'Not signed in to the shop, so the job board and numbers are blank for hand entry. Sign in on the shop page, then tap Refresh data.';
      return;
    }
    try {
      const weekAgoTs = new Date(Date.now() - 7 * 86400000).toISOString();
      const [jobs, customers, bikes, parts, audit, staff, signs, logins] = await Promise.all([
        selectAll('shop_jobs', 'select=id,invoice_number,estimate_number,customer_id,bike_id,status,payment_status,job_date,total_amount,work_description,notes,customer_notes&order=job_date.asc,id.asc'),
        selectAll('shop_customers', 'select=id,name,phone&order=id.asc'),
        selectAll('shop_bikes', 'select=id,vin,make,model,year,mileage&order=id.asc'),
        ShApi.select('shop_part_orders', 'select=*&received=eq.false&order=date_ordered.asc').catch(() => null),
        selectAll('shop_audit_log', 'select=row_id,actor,changed_at,detail&table_name=eq.shop_jobs&action=eq.status&order=changed_at.asc,id.asc').catch(() => []),
        ShApi.select('shop_staff', 'select=user_id,display_name').catch(() => []),
        ShApi.select('shop_labor_signoffs', `select=job_id,tech_id,hours,disputed&signed_at=gte.${encodeURIComponent(weekAgoTs)}`).catch(() => null),
        ShApi.select('shop_staff_logins', `select=user_id&logged_at=gte.${encodeURIComponent(weekAgoTs)}`).catch(() => null),
      ]);
      const staffName = Object.fromEntries((staff || []).map(s => [s.user_id, s.display_name]));
      const signedBy = {};
      for (const a of audit || []) if (a.detail && a.detail.to === 'complete') signedBy[a.row_id] = staffName[a.actor] || 'staff';
      const cById = Object.fromEntries(customers.map(c => [c.id, c]));
      const bById = Object.fromEntries(bikes.map(b => [b.id, b]));
      const jById = Object.fromEntries(jobs.map(j => [j.id, j]));
      const open = jobs.filter(j => !(j.status === 'complete' && j.payment_status === 'paid'));
      renderBoard(open, cById, bById, signedBy);
      renderParts(parts || [], jById, cById);
      renderStats(jobs, parts);
      renderTech(signs, logins, staffName);
      $('syAsOf').textContent = `Filled from the shop ${new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` + (parts ? '' : ' Parts orders could not be read.');
    } catch (e) {
      msg(`Could not load shop data: ${e.message}`, true);
    }
  }

  function bikeText(b) {
    if (!b) return '';
    const name = [b.year, b.make, b.model].filter(Boolean).join(' ');
    const vin = b.vin ? `VIN …${String(b.vin).slice(-6)}` : '';
    const mi = b.mileage ? `${Number(b.mileage).toLocaleString()} mi` : '';
    return [name, vin, mi].filter(Boolean).join(' · ');
  }
  function jobNo(j) { return j.invoice_number ? `IV#${j.invoice_number}` : (j.estimate_number ? `EST#${j.estimate_number}` : ''); }

  function renderBoard(jobs, cById, bById, signedBy = {}) {
    const tb = $('syBoard').tBodies[0]; tb.replaceChildren();
    const rank = j => (j.status === 'complete' ? 0 : j.status === 'in_progress' ? 1 : 2);
    jobs.sort((a, b) => rank(a) - rank(b) || String(a.job_date).localeCompare(String(b.job_date)));
    jobs.forEach((j, i) => {
      const c = cById[j.customer_id] || {}; const unpaidDone = j.status === 'complete' && j.payment_status !== 'paid';
      const tr = el('tr', unpaidDone ? { cls: 'sy-flag' } : {});
      tr.append(
        el('td', {}, [el('b', { text: c.name || '' }), el('br'), c.phone || '']),
        td(bikeText(bById[j.bike_id])),
        el('td', {}, [jobNo(j), j.work_description ? el('div', { cls: 'sy-small', text: j.work_description }) : null]),
        el('td', {}, [STATUS[j.status] || j.status, signedBy[j.id] ? el('div', { cls: 'sy-small', text: `signed off: ${signedBy[j.id]}` }) : null]),
        td(money(j.total_amount), 'num'),
        td((unpaidDone ? 'NOT PAID' : PAID[j.payment_status]) || ''),
        td(String(daysSince(j.job_date)), 'num'),
        td([j.notes, j.customer_notes].filter(Boolean).join(' / '), 'sy-small'),
        inputCell(`board_${j.id}_next`),
      );
      tb.append(tr);
    });
    blankRows(tb, 9, jobs.length ? 3 : 8, 'board');
  }

  function renderParts(parts, jById, cById) {
    const tb = $('syParts').tBodies[0]; tb.replaceChildren();
    for (const p of parts) {
      const j = jById[p.job_id]; const c = j ? cById[j.customer_id] : null;
      tb.append(el('tr', {}, [
        td(p.part_description),
        td([p.supplier_name, p.order_number && `#${p.order_number}`].filter(Boolean).join(' ')),
        td([j && jobNo(j), c && c.name].filter(Boolean).join(' · ')),
        td(shortDate(p.date_ordered)),
        td(String(daysSince(p.date_ordered)), 'num'),
        inputCell(`part_${p.id}_eta`, 'date'),
      ]));
    }
    blankRows(tb, 6, parts.length ? 3 : 6, 'part');
  }

  function renderTech(signs, logins, staffName) {
    const table = $('syTech'); fillBlankRows(table);
    if (!signs && !logins) return;                       // shop-008 not installed: stays fill-in
    const by = {};
    const row = id => (by[id] ||= { name: staffName[id] || 'Staff', jobs: new Set(), hours: 0, disputed: 0, logins: 0 });
    for (const x of signs || []) { const r = row(x.tech_id); r.jobs.add(x.job_id); r.hours += Number(x.hours) || 0; if (x.disputed) r.disputed++; }
    for (const x of logins || []) row(x.user_id).logins++;
    const tb = table.tBodies[0]; const blanks = [...tb.rows];
    const rows = Object.values(by).sort((a, b) => b.hours - a.hours);
    rows.forEach((r, i) => {
      const tr = el('tr', {}, [td(r.name), td(String(r.jobs.size), 'num'), td(r.hours ? r.hours.toFixed(2) : '0', 'num'),
        el('td', {}, [el('input', { name: `techhours_auto_${i}`, 'aria-label': 'notes' }),
          el('div', { cls: 'sy-small', text: [r.logins ? `${r.logins} shop logins` : '', r.disputed ? `${r.disputed} disputed` : ''].filter(Boolean).join(' · ') })])]);
      tb.insertBefore(tr, blanks[0] || null);
    });
    blanks.slice(2).forEach(b => b.remove());
    table.previousElementSibling.textContent = 'Hours each tech signed off in the last 7 days, from the shop. Disputes are settled by the payroll manager.';
  }

  function renderStats(jobs, parts) {
    const now = new Date(); const weekAgo = iso(new Date(Date.now() - 7 * 86400000)); const monthStart = iso(new Date(now.getFullYear(), now.getMonth(), 1));
    const sum = list => list.reduce((s, j) => s + Number(j.total_amount || 0), 0);
    const invoiced = jobs.filter(j => j.status !== 'estimate');
    const unpaid = jobs.filter(j => j.status === 'complete' && j.payment_status !== 'paid');
    $('stInWork').textContent = jobs.filter(j => j.status === 'in_progress').length;
    $('stEstimates').textContent = jobs.filter(j => j.status === 'estimate').length;
    $('stUnpaidCount').textContent = unpaid.length;
    $('stUnpaid').textContent = money(sum(unpaid));
    $('stWeek').textContent = money(sum(invoiced.filter(j => j.job_date >= weekAgo)));
    $('stMonth').textContent = money(sum(invoiced.filter(j => j.job_date >= monthStart)));
    $('stParts').textContent = parts ? parts.length : '—';
  }

  // ---------- document library (shop-010) ----------
  let saved = null;                                     // the library copy this page is showing, if any
  const SNAP_TABLES = ['syBoard', 'syParts', 'syTech'];
  const cellText = c => { const i = c.querySelector('input'); return i ? (i.type === 'checkbox' ? (i.checked ? '✓' : '') : i.value) : c.innerText.trim(); };
  function snapshot() {
    const tables = {};
    for (const id of SNAP_TABLES) {
      tables[id] = [...$(id).tBodies[0].rows].map(r => [...r.cells].map(cellText)).filter(r => r.some(Boolean));
    }
    const stats = {}; for (const s of $('syStats').querySelectorAll('[id^=st]')) stats[s.id] = s.textContent;
    return { tables, stats, as_of: $('syAsOf').textContent };
  }
  function fields() {
    const data = {};
    for (const f of $('syForm').elements) {
      if (!f.name || f.closest('#syBoard, #syParts, #syTech')) continue;
      data[f.name] = f.type === 'checkbox' ? f.checked : f.value;
    }
    return data;
  }
  function showSnapshot(snap, savedAt) {
    for (const id of SNAP_TABLES) {
      const rows = snap?.tables?.[id]; if (!rows) continue;
      const tb = $(id).tBodies[0]; tb.replaceChildren();
      const cols = $(id).tHead.rows[0].cells.length;
      for (const r of rows) tb.append(el('tr', {}, r.slice(0, cols).map(t => td(t))));
      for (let i = 0; i < 2; i++) tb.append(el('tr', { cls: 'sy-blank' }, Array.from({ length: cols }, () => td(''))));
    }
    for (const [k, v] of Object.entries(snap?.stats || {})) if ($(k)) $(k).textContent = v;
    $('syAsOf').textContent = `Saved copy from ${savedAt}. ${snap?.as_of || ''} Tap Refresh data to fill the board from the shop as it is now.`;
  }
  async function saveToLibrary() {
    const btn = $('sySave'); if (btn.disabled) return;
    const date = $('syDate').value;
    if (!date) { msg('Pick the meeting date first.', true); return; }
    btn.disabled = true; btn.textContent = 'Saving…'; msg('');
    try {
      let id = saved?.id, expected = saved?.updated_at || null;
      if (!saved || String(saved.doc_date || '').slice(0, 10) !== date) {
        id = 'meet-' + date;                             // one saved meeting per date
        const [old] = await ShApi.select('shop_documents', `select=id,updated_at&id=eq.${id}`);
        if (old && !root.confirm(`A meeting for ${new Date(date + 'T12:00:00').toLocaleDateString('en-US')} is already saved. Replace it with this one?`)) return;
        expected = old ? old.updated_at : null;
      }
      const data = { ...fields(), meeting_date: date, snapshot: snapshot() };
      const title = `Syndicate meeting · ${new Date(date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
      saved = await ShApi.rpc('shop_save_document', { p_id: id, p_type: 'meeting', p_doc: { title, doc_date: date, data, expected_updated_at: expected } });
      root.history.replaceState(null, '', `syndicate.html?doc=${encodeURIComponent(saved.id)}`);
      msg('Saved to the shop document library.');
    } catch (e) {
      if (e.status === 401) msg('Sign in on the shop page first, then save again. Your notes are still here.', true);
      else if (e.status === 404 || /shop_save_document|shop_documents/.test(e.message)) msg('The document library is not set up on the server yet (ask Tyler to run the shop-010 SQL file).', true);
      else if (/changed by someone else/.test(e.message)) msg('Someone else saved this meeting after you opened it. Reload to see theirs, then add your notes again.', true);
      else msg(`Not saved: ${e.message}`, true);
    } finally { btn.disabled = false; btn.textContent = 'Save to library'; }
  }
  async function openSaved(id) {
    try {
      await ShApi.verify();
      const [d] = await ShApi.select('shop_documents', `select=*&id=eq.${encodeURIComponent(id)}`);
      if (!d || d.doc_type !== 'meeting') { msg('That saved meeting was not found.', true); return false; }
      saved = d;
      $('syDate').value = String(d.doc_date || d.data?.meeting_date || $('syDate').value).slice(0, 10);
      for (const f of $('syForm').elements) {
        if (!f.name || f.name === 'meeting_date' || !(f.name in (d.data || {}))) continue;
        if (f.type === 'checkbox') f.checked = !!d.data[f.name]; else f.value = d.data[f.name];
      }
      showSnapshot(d.data?.snapshot, new Date(d.updated_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
      saveDraft();
      return true;
    } catch (e) { msg(e.status === 401 ? 'Sign in on the shop page to open saved meetings.' : `Could not open the saved meeting: ${e.message}`, true); return false; }
  }

  // ---------- start ----------
  function nextSunday(from) { const d = new Date(from); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return d; }
  function init() {
    buildTopics();
    document.querySelectorAll('table.sy-fill').forEach(fillBlankRows);
    const meet = nextSunday(new Date());
    $('syDate').value = iso(meet);
    $('syNext').value = iso(new Date(meet.getTime() + 7 * 86400000));
    $('syPrinted').textContent = new Date().toLocaleDateString('en-US');
    loadDraft();
    $('syForm').addEventListener('input', saveDraft);
    $('syForm').addEventListener('change', e => { if (e.target.id === 'syDate') loadDraft(); else saveDraft(); });
    $('syPrint').addEventListener('click', () => { $('syPrinted').textContent = new Date().toLocaleDateString('en-US'); root.print(); });
    $('syRefresh').addEventListener('click', () => loadShop().then(loadDraft));
    $('syClear').addEventListener('click', () => {
      if (!root.confirm('Clear the notes typed for this meeting date on this device?')) return;
      try { localStorage.removeItem(keyFor()); } catch { /* ignore */ }
      loadDraft();
    });
    $('sySave').addEventListener('click', saveToLibrary);
    const docId = new URLSearchParams(root.location.search).get('doc');
    if (docId) openSaved(docId).then(ok => { if (!ok) loadShop().then(loadDraft); });
    else loadShop().then(loadDraft);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window);
