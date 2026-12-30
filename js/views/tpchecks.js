/**
 * views/tpchecks.js — T&P (Tools, Plants & Equipment) Readiness Checks
 *
 * Covers Procedure Rev 3 — Part C:
 *   • Oil storage tank condition checklist
 *   • Oil filter machine checks
 *   • Dry air generator checks
 *   • Particle filter machine checks
 *   • Oil transfer log (drums → storage tanks)
 *   • T&P availability list (20+ items with make/model/serial/calibration)
 *
 * Table: tpReadinessChecks
 */

const ViewTPChecks = globalThis.ViewTPChecks = (() => {

  /* ── T&P availability checklist items ──────────────────────────────── */
  const TP_ITEMS = [
    { id: 'dry_air_gen',       label: 'Dry air generator: 60–100 CFM, –60°C dew point capacity',       requiresCalib: true },
    { id: 'dew_point_meter',   label: 'Dew point meter (Vaisala make preferred)',                        requiresCalib: true },
    { id: 'vacuum_plant',      label: 'Vacuum plant with booster pump',                                  requiresCalib: true },
    { id: 'mcleod_gauge',      label: 'McLeod gauge / Digital vacuum gauge (valid calibration required)', requiresCalib: true },
    { id: 'vacuum_hoses',      label: 'Proper flanges and hose pipe for vacuum pulling',                  requiresCalib: false },
    { id: 'pressure_gauge',    label: 'Pressure gauge / compound gauge (PSI)',                            requiresCalib: true },
    { id: 'oil_dipping_rod',   label: 'Oil dipping SS rod with water-detecting paste for drum checking', requiresCalib: false },
    { id: 'filter_machine',    label: 'Filter machine — minimum 6000 litres/hr capacity',                requiresCalib: false },
    { id: 'oil_tankers',       label: 'Full oil capacity tankers with breather (specify individual size)',requiresCalib: false },
    { id: 'heater',            label: 'Heater arrangement (if necessary)',                                requiresCalib: false },
    { id: 'ir_instrument',     label: 'IR measurement instrument for use during filtration',              requiresCalib: true },
    { id: 'bdv_kit',           label: 'BDV measurement kit (100 kV motorized)',                           requiresCalib: true },
    { id: 'oil_moisture_meter',label: 'Oil moisture measurement instrument (Vaisala make preferred)',     requiresCalib: true },
    { id: 'test_apparatus',    label: 'Testing apparatus: CT tester, Tan-delta, Digital IR tester, multimeter etc.', requiresCalib: true },
    { id: 'bushing_slings',    label: 'Bushing lifting slings and fixtures (if required)',                requiresCalib: false },
    { id: 'hand_tools',        label: 'Standard hand tools: 3 sets minimum',                             requiresCalib: false },
    { id: 'torque_spanner',    label: 'Torque spanner: suitable capacity',                               requiresCalib: true },
    { id: 'particle_counter',  label: 'Particle count meter',                                            requiresCalib: true },
    { id: 'particle_filter',   label: 'Particle filter machine',                                         requiresCalib: false },
    { id: 'welding_machine',   label: 'Fabrication tools, welding machine and related tools',            requiresCalib: false },
    { id: 'painting_tools',    label: 'Small painting tools (brush, roller, spray gun)',                  requiresCalib: false },
    { id: 'crane',             label: 'Crane of suitable capacity for radiator/SA dismantling and erection', requiresCalib: false },
    { id: 'man_lifter',        label: 'Man lifter / scaffolding for working at heights',                  requiresCalib: false },
    { id: 'fire_fighting',     label: 'Firefighting arrangement during site works',                       requiresCalib: false },
  ];

  /* ── Oil storage tank checklist ─────────────────────────────────────── */
  const TANK_ITEMS = [
    { id: 'silica_breather',    label: 'Silica gel breather provided in the tank' },
    { id: 'no_open_uncovered',  label: 'No opening left uncovered' },
    { id: 'inside_paint',       label: 'Inside paint condition and cleanliness inside storage tank — OK' },
    { id: 'pipes_clean',        label: 'Cleanliness of inside of pipes/hoses to the storage tank' },
    { id: 'hoses_ok',           label: 'No damage of hoses to the storage tank' },
    { id: 'no_leakage',         label: 'No leakage in any location from valves or oil level indicator' },
    { id: 'unused_blanked',     label: 'All valves not in use are blanked' },
    { id: 'breather_oil_level', label: 'Breather bottom cup has oil level as required' },
  ];

  /* ── Oil filter machine checklist ──────────────────────────────────── */
  const FILTER_ITEMS = [
    { id: 'lube_oil_changed',   label: 'Changing of lubricating oil of vacuum pump done' },
    { id: 'filter_packs',       label: 'Cleaning of filter packs at site done' },
    { id: 'machine_flushed',    label: 'Flushing of whole filter machine with fresh oil done' },
    { id: 'vacuum_unloaded',    label: 'Vacuum obtained without load (mbar) — recorded and acceptable' },
    { id: 'no_leakage_fm',      label: 'No leakage in filter machine from oil circuit, valves and connecting pipes to Transformer' },
    { id: 'no_mseal',           label: 'No damage and no M-seal applied in filter machine joints and connecting pipes' },
    { id: 'magnetic_filter',    label: 'Magnetic filter cleanliness checked before oil processing' },
    { id: 'old_oil_drained',    label: 'All old oil drained from all chambers of filter machine via drain arrangement' },
    { id: 'bdv_ppm_flushed',    label: 'Filter machine flushed with fresh oil; BDV and PPM measured and recorded' },
  ];

  /* ── Particle filter machine checklist ─────────────────────────────── */
  const PF_ITEMS = [
    { id: 'pf_filter_packs',    label: 'Cleaning of filter packs at site done' },
    { id: 'pf_flushed',         label: 'Flushing of whole particle filter machine with fresh oil done' },
    { id: 'pf_magnetic',        label: 'Check and cleaning of magnetic filter (if applicable) done before filtration' },
    { id: 'pf_no_leak',         label: 'No leakage in particle filter machine and connecting pipes to Transformer' },
    { id: 'pf_no_mseal',        label: 'No damage and no M-seal applied in threaded joints and welded joints' },
  ];

  const STATUS_OPTIONS = ['PENDING', 'OK', 'NOT_OK', 'NA'];
  const STATUS_COLORS  = { OK:'#10b981', NOT_OK:'#ef4444', NA:'#94a3b8', PENDING:'#f59e0b' };

  /* ── Domain helpers ─────────────────────────────────────────────────── */
  const TPC = {
    all()       { return DB.all('tpReadinessChecks').sort((a,b) => (b.checkDate||b.createdAt||'').localeCompare(a.checkDate||a.createdAt||'')); },
    find(id)    { return DB.find('tpReadinessChecks', id); },
    forTx(tid)  { return TPC.all().filter(c => c.transformerId === tid); },
    create(d)   { return DB.insert('tpReadinessChecks', { createdById: Auth.currentUser()?.id, ...d }); },
    update(id,d){ return DB.update('tpReadinessChecks', id, d); },
    remove(id)  { return DB.delete('tpReadinessChecks', id); },
  };

  function _fmtDate(s) {
    if (!s) return '—';
    return new Date(s).toLocaleDateString('en-ZA', { day:'2-digit', month:'short', year:'numeric' });
  }

  function _completionPct(check) {
    const all = [...TANK_ITEMS, ...FILTER_ITEMS, ...PF_ITEMS];
    let total = all.length, done = 0;
    const checks = check.checks || {};
    all.forEach(item => {
      const v = checks[item.id];
      if (v === 'OK' || v === 'NA') done++;
    });
    return total ? Math.round(done / total * 100) : 0;
  }

  function _availablePct(check) {
    const avail = check.tpAvailability || {};
    const yes = TP_ITEMS.filter(i => avail[i.id]?.available === 'YES').length;
    return TP_ITEMS.length ? Math.round(yes / TP_ITEMS.length * 100) : 0;
  }

  /* ════════════════════════════════════════════════════════════════════
   *  RENDER
   * ════════════════════════════════════════════════════════════════════ */
  function render(transformerId) {
    const all = DB.all('transformers').sort((a,b) => (a.serialNumber||'').localeCompare(b.serialNumber||''));
    if (!transformerId) return _renderOverview(all);
    const tx = DB.find('transformers', transformerId);
    if (!tx) return _renderOverview(all);
    return _renderTransformer(tx);
  }

  function _renderOverview(all) {
    setBreadcrumb([{ label: 'T&P Readiness Checks' }]);
    const allChecks = TPC.all();

    const cards = all.map(tx => {
      const checks = allChecks.filter(c => c.transformerId === tx.id);
      const latest = checks[0];
      const pct = latest ? _completionPct(latest) : 0;
      const avail = latest ? _availablePct(latest) : 0;
      const barColor = pct === 100 ? '#10b981' : pct > 50 ? '#f59e0b' : '#6366f1';
      return `
        <div class="card card-hover csp-style-3b6a3a65d8" data-csp-onclick="${sealDelegatedAction`Router.navigate('/tpchecks/${tx.id}')`}">
          <div class="csp-style-4c81210574">
            <div>
              <div class="csp-style-3df874d3c0">${tx.serialNumber||'(no SN)'}</div>
              <div class="csp-style-83661f3539">${esc(tx.name||'')} · ${tx.voltageRating||''}</div>
            </div>
            <div class="csp-style-1d6bcfa923">
              <div data-csp-style="font-size:1rem;font-weight:700;color:${barColor}">${pct}%</div>
              <div class="csp-style-bc4e39aebc">${checks.length} check${checks.length!==1?'s':''}</div>
            </div>
          </div>
          <div class="csp-style-b7db86b1db">
            <div data-csp-style="height:100%;width:${pct}%;background:${barColor}"></div>
          </div>
          ${latest ? `<div class="csp-style-7bb803ee7e">T&P Available: ${avail}% · Last: ${_fmtDate(latest.checkDate)}</div>` : ''}
        </div>`;
    }).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">T&amp;P Readiness Checks</h1>
          <p class="page-subtitle">Procedure Part C — Oil tank, filter machine, dry air generator and tools availability</p>
        </div>
      </div>
      <div class="csp-style-f4a166b669">
        ${cards || '<div class="alert alert-info">No transformers found.</div>'}
      </div>`;
  }

  function _renderTransformer(tx) {
    setBreadcrumb([
      { label: 'T&P Readiness', href: '/tpchecks' },
      { label: tx.serialNumber || tx.id },
    ]);
    const checks = TPC.forTx(tx.id);

    const rows = checks.map(c => `
      <tr>
        <td>${_fmtDate(c.checkDate)}</td>
        <td>${_completionPct(c)}%</td>
        <td>${_availablePct(c)}%</td>
        <td>${c.checkedBy || '—'}</td>
        <td>
          <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTPChecks.openForm('${tx.id}','${c.id}')`}">Edit</button>
          ${Auth.canDelete(c) ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewTPChecks.confirmDelete('${c.id}','${tx.id}')`}">Del</button>` : ''}
        </td>
      </tr>`).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${tx.serialNumber||'Transformer'} — T&amp;P Readiness</h1>
          <p class="page-subtitle">${esc(tx.name||'')} · ${tx.voltageRating||''}</p>
        </div>
        <div class="csp-style-80cb878caf">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/tpchecks')`}">← All</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTPChecks.openForm('${tx.id}')`}">+ New Check</button>
        </div>
      </div>
      <div class="card csp-style-0ddf068bfb">
        <table class="data-table">
          <thead><tr><th>Date</th><th>Checklist %</th><th>T&P Available %</th><th>Checked By</th><th></th></tr></thead>
          <tbody>${rows || '<tr><td class="csp-style-4d9d7cc0a0" colspan="5">No checks yet</td></tr>'}</tbody>
        </table>
      </div>`;
  }

  /* ════════════════════════════════════════════════════════════════════
   *  FORM
   * ════════════════════════════════════════════════════════════════════ */
  function _checklistSection(sectionLabel, items, keyPrefix, existingChecks) {
    const rows = items.map(item => {
      const cur = (existingChecks||{})[item.id] || 'PENDING';
      const remark = (existingChecks||{})[`${item.id}_remark`] || '';
      return `
        <div class="tpc-item csp-style-ecef54689c" id="tpc-wrap-${keyPrefix}-${item.id}"
         >
          <div class="csp-style-23a6d9b59a">${item.label}</div>
          <input class="csp-style-b75e8e1115" type="text" id="tpc-remark-${keyPrefix}-${item.id}" value="${esc(remark)}"
            placeholder="Remarks" />
          <select class="csp-style-b6ed1b4170" id="tpc-sel-${keyPrefix}-${item.id}"
            data-csp-onchange="${sealDelegatedAction`ViewTPChecks._onItemChange('${keyPrefix}-${item.id}',this.value)`}"
           >
            ${STATUS_OPTIONS.map(s => `<option value="${s}" ${s===cur?'selected':''}>${s}</option>`).join('')}
          </select>
        </div>`;
    }).join('');
    return `
      <div class="csp-style-3ffdc92604">
        <div class="form-section-title csp-style-630cfbaace">${sectionLabel}</div>
        ${rows}
      </div>`;
  }

  function _tpAvailabilitySection(existing) {
    const avail = existing?.tpAvailability || {};
    const rows = TP_ITEMS.map(item => {
      const curAvail = (avail[item.id]||{}).available || '';
      const make     = (avail[item.id]||{}).make     || '';
      const serial   = (avail[item.id]||{}).serial   || '';
      const calibDate= (avail[item.id]||{}).calibDate|| '';
      return `
        <div class="csp-style-699abb11b4">
          <div class="csp-style-893837e06d">${item.label}</div>
          <div class="csp-style-5809966e9d">
            <select class="csp-style-b77595ffc7" id="tpa-avail-${item.id}">
              <option value="">—</option>
              <option value="YES" ${curAvail==='YES'?'selected':''}>Available</option>
              <option value="NO" ${curAvail==='NO'?'selected':''}>Not Available</option>
              <option value="PARTIAL" ${curAvail==='PARTIAL'?'selected':''}>Partial</option>
            </select>
            <input class="csp-style-ee4c1f3b6b" type="text" id="tpa-make-${item.id}" value="${esc(make)}" placeholder="Make/Model"
              />
            <input class="csp-style-6006ef0936" type="text" id="tpa-serial-${item.id}" value="${esc(serial)}" placeholder="Serial No."
              />
            ${item.requiresCalib ? `<input class="csp-style-ee4c1f3b6b" type="date" id="tpa-calib-${item.id}" value="${calibDate}"
              title="Calibration expiry" />` : ''}
          </div>
        </div>`;
    }).join('');

    return `
      <div class="csp-style-3ffdc92604">
        <div class="form-section-title csp-style-630cfbaace">T&amp;P Availability List</div>
        <p class="csp-style-3f317733c4">
          If T&amp;P is not available or calibration is not valid, the related ETC activities cannot proceed.
        </p>
        ${rows}
      </div>`;
  }

  function _oilTransferSection(existing) {
    const transfers = existing?.oilTransfers || [
      { tank:'Tank-1', capacity:'', startDate:'', endDate:'', bdv:'', ppm:'' },
      { tank:'Tank-2', capacity:'', startDate:'', endDate:'', bdv:'', ppm:'' },
      { tank:'Tank-3', capacity:'', startDate:'', endDate:'', bdv:'', ppm:'' },
      { tank:'Tank-4', capacity:'', startDate:'', endDate:'', bdv:'', ppm:'' },
    ];
    const rows = transfers.map((t, i) => `
      <tr>
        <td class="csp-style-02a2d333e2">${t.tank}</td>
        <td><input class="csp-style-ec6626e1ed" type="number" id="ot-cap-${i}" value="${t.capacity}" placeholder="kL" /></td>
        <td><input class="csp-style-465bfea3ed" type="date" id="ot-start-${i}" value="${t.startDate}" /></td>
        <td><input class="csp-style-465bfea3ed" type="date" id="ot-end-${i}" value="${t.endDate}" /></td>
        <td><input class="csp-style-ec6626e1ed" type="number" id="ot-bdv-${i}" value="${t.bdv}" step="0.1" placeholder="kV" /></td>
        <td><input class="csp-style-ec6626e1ed" type="number" id="ot-ppm-${i}" value="${t.ppm}" step="0.1" placeholder="ppm" /></td>
      </tr>`).join('');

    return `
      <div class="csp-style-3ffdc92604">
        <div class="form-section-title csp-style-630cfbaace">Oil Transfer — Drums to Storage Tanks</div>
        <div class="form-row">
          <div class="form-group"><label for="ot-oil-make">Oil Make</label><input type="text" id="ot-oil-make" value="${esc(existing?.oilMake||'')}" placeholder="e.g. AGIP Nytro 10X" /></div>
          <div class="form-group"><label for="ot-oil-type">Oil Type / Grade</label><input type="text" id="ot-oil-type" value="${esc(existing?.oilType||'')}" placeholder="e.g. IEC 60296 Class II" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="ot-batch">Batch No. on Drums</label><input type="text" id="ot-batch" value="${esc(existing?.oilBatchNo||'')}" /></div>
          <div class="form-group"><label for="ot-drum-check">Drum Moisture Check</label>
            <select id="ot-drum-check">
              <option value="">Select</option>
              <option value="ALL_OK" ${existing?.drumMoistureCheck==='ALL_OK'?'selected':''}>All drums checked — free of moisture</option>
              <option value="SOME_REJECTED" ${existing?.drumMoistureCheck==='SOME_REJECTED'?'selected':''}>Some drums rejected</option>
              <option value="NOT_DONE" ${existing?.drumMoistureCheck==='NOT_DONE'?'selected':''}>Not done</option>
            </select>
          </div>
        </div>
        <table class="data-table csp-style-b310ca1dcf">
          <thead>
            <tr><th>Tank</th><th>Capacity (kL)</th><th>Filtration Start</th><th>Filtration End</th><th>BDV (kV)</th><th>PPM</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <p class="csp-style-7c12958e3f">
          After filtration, oil sample from each tank to be lab-tested and results submitted to OEM for approval.
        </p>
      </div>`;
  }

  function openForm(transformerId, existingId) {
    const existing = existingId ? TPC.find(existingId) : null;
    const allTx = DB.all('transformers').sort((a,b) => (a.serialNumber||'').localeCompare(b.serialNumber||''));
    const txOpts = allTx.map(t => `<option value="${t.id}" ${t.id===transformerId?'selected':''}>${esc(t.serialNumber)} — ${esc(t.name||'')}</option>`).join('');

    const bodyHtml = `
      <div class="form-section-title">Check Header</div>
      <div class="form-row">
        <div class="form-group"><label for="tpc-tx">Transformer *</label><select id="tpc-tx">${txOpts}</select></div>
        <div class="form-group"><label for="tpc-date">Check Date *</label><input type="date" id="tpc-date" value="${existing?.checkDate||new Date().toISOString().slice(0,10)}" required /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="tpc-by">Checked By</label><input type="text" id="tpc-by" value="${esc(existing?.checkedBy||'')}" placeholder="Name" /></div>
        <div class="form-group"><label for="tpc-tank-make">Oil Tank Make</label><input type="text" id="tpc-tank-make" value="${esc(existing?.oilTankMake||'')}" placeholder="e.g. MS welded tank" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="tpc-tank-cap">Oil Tank Capacity (kL)</label><input type="number" id="tpc-tank-cap" value="${existing?.oilTankCapacity||''}" step="0.1" /></div>
        <div class="form-group"><label for="tpc-fm-make">Filter Machine Make</label><input type="text" id="tpc-fm-make" value="${esc(existing?.filterMachineMake||'')}" placeholder="e.g. GlobeCore CMM-2.2" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="tpc-fm-cap">Filter Machine Capacity (L/hr)</label><input type="number" id="tpc-fm-cap" value="${existing?.filterMachineCapacity||''}" placeholder="≥6000" /></div>
        <div class="form-group"><label for="tpc-dag-make">Dry Air Generator Make</label><input type="text" id="tpc-dag-make" value="${esc(existing?.dryAirGenMake||'')}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="tpc-dag-cap">Dry Air Generator Capacity (CFM)</label><input type="number" id="tpc-dag-cap" value="${existing?.dryAirGenCapacity||''}" placeholder="60–100 CFM" /></div>
        <div class="form-group"><label for="tpc-pf-make">Particle Filter Machine Make</label><input type="text" id="tpc-pf-make" value="${esc(existing?.particleFilterMake||'')}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="tpc-vac-unloaded">Vacuum Obtained without Load (mbar)</label><input type="number" id="tpc-vac-unloaded" value="${existing?.vacuumUnloadedMbar||''}" step="0.01" /></div>
        <div class="form-group"><label for="tpc-remarks">General Remarks</label><input type="text" id="tpc-remarks" value="${esc(existing?.remarks||'')}" /></div>
      </div>

      ${_checklistSection('Oil Storage Tank Checks', TANK_ITEMS, 'tank', existing?.checks)}
      ${_checklistSection('Oil Filter Machine Checks', FILTER_ITEMS, 'fm', existing?.checks)}
      ${_checklistSection('Particle Filter Machine Checks', PF_ITEMS, 'pf', existing?.checks)}
      ${_oilTransferSection(existing)}
      ${_tpAvailabilitySection(existing)}

      <div class="csp-style-f1a7f8467d">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTPChecks._save(${existingId || null})`}">
          ${existingId ? 'Update' : 'Save'} Readiness Check
        </button>
      </div>`;

    Modal.open(existingId ? 'Edit T&P Readiness Check' : 'New T&P Readiness Check', bodyHtml, 'lg');

    // Apply colors
    setTimeout(() => {
      [...TANK_ITEMS, ...FILTER_ITEMS, ...PF_ITEMS].forEach(item => {
        [['tank',TANK_ITEMS],['fm',FILTER_ITEMS],['pf',PF_ITEMS]].forEach(([prefix, list]) => {
          if (list.includes(item)) {
            const v = (existing?.checks || {})[item.id] || 'PENDING';
            _onItemChange(`${prefix}-${item.id}`, v);
          }
        });
      });
    }, 50);
  }

  function _onItemChange(key, val) {
    const wrap = document.getElementById(`tpc-wrap-${key}`);
    if (!wrap) return;
    const bg = { OK:'#f0fdf4', NOT_OK:'#fef2f2', NA:'#f8fafc', PENDING:'#fffbeb' };
    const bdr= { OK:'#86efac', NOT_OK:'#fca5a5', NA:'#e2e8f0', PENDING:'#fde68a' };
    wrap.style.background   = bg[val]  || '#fffbeb';
    wrap.style.borderColor  = bdr[val] || '#fde68a';
  }

  function _v(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function _n(id) { const v = _v(id); return v === '' ? null : Number(v); }

  function _collectChecks() {
    const checks = {};
    [...TANK_ITEMS.map(i=>['tank',i]),...FILTER_ITEMS.map(i=>['fm',i]),...PF_ITEMS.map(i=>['pf',i])].forEach(([prefix, item]) => {
      checks[item.id] = _v(`tpc-sel-${prefix}-${item.id}`) || 'PENDING';
      const rem = _v(`tpc-remark-${prefix}-${item.id}`);
      if (rem) checks[`${item.id}_remark`] = rem;
    });
    return checks;
  }

  function _collectTPAvailability() {
    const avail = {};
    TP_ITEMS.forEach(item => {
      avail[item.id] = {
        available: _v(`tpa-avail-${item.id}`) || '',
        make:      _v(`tpa-make-${item.id}`)  || '',
        serial:    _v(`tpa-serial-${item.id}`)|| '',
        calibDate: _v(`tpa-calib-${item.id}`) || '',
      };
    });
    return avail;
  }

  function _collectOilTransfers() {
    return [0,1,2,3].map(i => ({
      tank:      `Tank-${i+1}`,
      capacity:  _n(`ot-cap-${i}`),
      startDate: _v(`ot-start-${i}`) || null,
      endDate:   _v(`ot-end-${i}`)   || null,
      bdv:       _n(`ot-bdv-${i}`),
      ppm:       _n(`ot-ppm-${i}`),
    }));
  }

  function _save(editId) {
    const tx   = _v('tpc-tx');
    const date = _v('tpc-date');
    if (!tx || !date) { toast('Transformer and date are required', 'error'); return; }

    const data = {
      transformerId:          tx,
      checkDate:              date,
      checkedBy:              _v('tpc-by'),
      oilTankMake:            _v('tpc-tank-make'),
      oilTankCapacity:        _n('tpc-tank-cap'),
      filterMachineMake:      _v('tpc-fm-make'),
      filterMachineCapacity:  _n('tpc-fm-cap'),
      dryAirGenMake:          _v('tpc-dag-make'),
      dryAirGenCapacity:      _n('tpc-dag-cap'),
      particleFilterMake:     _v('tpc-pf-make'),
      vacuumUnloadedMbar:     _n('tpc-vac-unloaded'),
      remarks:                _v('tpc-remarks'),
      oilMake:                _v('ot-oil-make'),
      oilType:                _v('ot-oil-type'),
      oilBatchNo:             _v('ot-batch'),
      drumMoistureCheck:      _v('ot-drum-check') || null,
      checks:                 _collectChecks(),
      tpAvailability:         _collectTPAvailability(),
      oilTransfers:           _collectOilTransfers(),
    };

    if (data.oilTransfers.some(t => t.startDate && t.endDate && t.endDate < t.startDate)) {
      toast('Storage tank fill end date cannot precede its start date.', 'error'); return;
    }
    const readings = [data.oilTankCapacity, data.filterMachineCapacity, data.dryAirGenCapacity,
      data.vacuumUnloadedMbar, ...data.oilTransfers.flatMap(t => [t.capacity, t.bdv, t.ppm])];
    if (readings.some(v => v != null && (!Number.isFinite(v) || v < 0))) {
      toast('T&P capacities and oil readings must be finite and non-negative.', 'error'); return;
    }
    if (editId && Auth.refuseMove(TPC.find(editId), tx)) return;
    if (editId) {
      TPC.update(editId, data);
      toast('T&P check updated', 'success');
    } else {
      TPC.create(data);
      toast('T&P check saved', 'success');
    }
    Modal.close();
    render(tx);
  }

  function confirmDelete(id, tid) {
    if (Auth.refuseDelete(TPC.find(id))) return;
    Modal.confirmDanger('Delete T&P Check', 'Delete this T&amp;P readiness check?', () => _doDelete(id, tid));
  }

  function _doDelete(id, tid) {
    TPC.remove(id);
    toast('Check deleted', 'success');
    render(tid);
  }

  return {
    render,
    openForm,
    confirmDelete,
    _save,
    _doDelete,
    _onItemChange,
  };
})();
