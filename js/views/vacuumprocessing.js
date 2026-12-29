/**
 * views/vacuumprocessing.js — Vacuum Processing, Oil Filling & Filtration Log
 *
 * Covers Procedure Rev 3 — Part F:
 *   • Vacuum pump setup & leak rate check
 *   • Vacuum application records (initial 60-72 hr + final with cooler bank)
 *   • OLTC Oil Equalization
 *   • Dry air filling after vacuum
 *   • Oil filling under vacuum
 *   • Oil filtration / circulation cycles (NAS + main filter)
 *   • OLTC oil filtration
 *   • Oil quality parameters (BDV, PPM, DGA)
 *   • Dry Air Repressurization (24-36 hr hold verification)
 *
 * Table: vacuumLogs
 *
 * Gate enforcement: All 10 prerequisite steps must be complete before
 * first log entry. ADMIN can override with mandatory reason
 * (logged to audit trail).
 */

const ViewVacuumProcessing = globalThis.ViewVacuumProcessing = (() => {

  const PROCESS_TYPES = [
    { value: 'VACUUM_INITIAL',       label: 'Initial Vacuum (Main Tank)',   icon: '🔵', seq: 1 },
    { value: 'VACUUM_FINAL',         label: 'Final Vacuum (Tank + Cooler)', icon: '🔷', seq: 2 },
    { value: 'OLTC_EQUALIZATION',    label: 'OLTC Oil Equalization',        icon: '🔩', seq: 3 },
    { value: 'DRY_AIR_FILL',         label: 'Dry Air Filling',              icon: '💨', seq: 4 },
    { value: 'OIL_FILLING',          label: 'Oil Filling Under Vacuum',     icon: '🛢',  seq: 5 },
    { value: 'OIL_FILTRATION',       label: 'Oil Filtration / Circulation', icon: '🔄', seq: 6 },
    { value: 'NAS_FILTRATION',       label: 'NAS Filtration',               icon: '✨', seq: 7 },
    { value: 'OLTC_OIL_FILT',        label: 'OLTC Oil Filtration',          icon: '🔧', seq: 8 },
    { value: 'OIL_QUALITY_CHECK',    label: 'Oil Quality Check',            icon: '🧪', seq: 9 },
    { value: 'DRY_AIR_REPRESSURIZE', label: 'Dry Air Repressurization',     icon: '💨', seq: 10 },
  ];

  const STATUS_MAP = {
    PASS: 'badge-success', FAIL: 'badge-danger', IN_PROGRESS: 'badge-warning',
    COMPLETED: 'badge-success', PENDING: 'badge-default',
  };

  /* ── Domain helpers ───────────────────────────────────────────────── */
  const VL = {
    all()              { return DB.all('vacuumLogs').sort((a,b) => (b.startTime||b.createdAt||'').localeCompare(a.startTime||a.createdAt||'')); },
    find(id)           { return DB.find('vacuumLogs', id); },
    byTransformer(tid) { return DB.filter('vacuumLogs', r => r.transformerId === tid).sort((a,b) => (b.startTime||b.createdAt||'').localeCompare(a.startTime||a.createdAt||'')); },
    create(data, actor){ const r = DB.insert('vacuumLogs', data); DB.audit(actor,'VacuumLog',r.id,'CREATE',null,r); return r; },
    update(id,patch,actor){ const p=VL.find(id); const r=DB.update('vacuumLogs',id,patch); DB.audit(actor,'VacuumLog',id,'UPDATE',p,r); return r; },
    delete(id,actor){ const p=VL.find(id); DB.audit(actor,'VacuumLog',id,'DELETE',p,null); return DB.delete('vacuumLogs',id); },
  };

  /* ── Helpers ──────────────────────────────────────────────────────── */
  function fmtDT(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('en-IN', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
  }
  function canEditLogs() { return Auth.can(['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR']); }
  function gateEnforced() { return AdminSettings.feature('vacuumGateEnforcement') !== false; }
  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  function typeMeta(v) { return PROCESS_TYPES.find(t => t.value === v) || { label: v, icon: '📋', seq: 99 }; }
  function statusBadge(s) { return `<span class="badge ${STATUS_MAP[s]||'badge-default'}">${s||'—'}</span>`; }

  /* Duration in hours between two ISO strings */
  function durationHrs(start, end) {
    if (!start || !end) return null;
    const hrs = (new Date(end) - new Date(start)) / 3600000;
    return Math.round(hrs * 10) / 10;
  }

  /* ── Render ───────────────────────────────────────────────────────── */
  function render(transformerId) {
    if (transformerId) { renderForTransformer(transformerId); return; }
    renderOverview();
  }

  function renderOverview() {
    setBreadcrumb([{ label: 'Vacuum & Oil Processing' }]);
    const all   = VL.all();
    const trans = Transformers.all();

    /* Type summary */
    const counts = {};
    PROCESS_TYPES.forEach(t => { counts[t.value] = 0; });
    all.forEach(r => { if (counts[r.processType] !== undefined) counts[r.processType]++; });

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Vacuum Processing &amp; Oil Filling Log</h2>
          <div class="page-sub">Vacuum cycles, oil filling under vacuum, filtration &amp; quality checks (Procedure Rev 3 — Part F)</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.openAdd()`}">+ New Log Entry</button>
        </div>
      </div>

      <!-- Process pipeline cards -->
      <div class="csp-style-08886e2d7e">
        ${PROCESS_TYPES.map(t => `
          <div class="card csp-style-2cce41784f">
            <div class="csp-style-b022b6f61a">${t.icon}</div>
            <div class="csp-style-d3499173f5">${t.label}</div>
            <div class="csp-style-c0d0b928c1">${counts[t.value]}</div>
          </div>`).join('')}
      </div>

      <!-- Filter bar -->
      <div class="filter-bar csp-style-363cdaa22c">
        <input class="csp-style-47b618fc66" type="search" id="vp-search" placeholder="Search transformer…"
          data-csp-oninput="${sealDelegatedAction`ViewVacuumProcessing.applyFilter()`}">
        <select id="vp-type" data-csp-onchange="${sealDelegatedAction`ViewVacuumProcessing.applyFilter()`}">
          <option value="">All Process Types</option>
          ${PROCESS_TYPES.map(t => `<option value="${t.value}">${t.icon} ${t.label}</option>`).join('')}
        </select>
        <select id="vp-status" data-csp-onchange="${sealDelegatedAction`ViewVacuumProcessing.applyFilter()`}">
          <option value="">All Statuses</option>
          <option value="COMPLETED">Completed</option>
          <option value="IN_PROGRESS">In Progress</option>
          <option value="PASS">Pass</option>
          <option value="FAIL">Fail</option>
        </select>
      </div>

      <div class="card csp-style-a632715a5f">
        <table class="data-table" id="vp-table">
          <thead>
            <tr>
              <th>Transformer</th>
              <th>Process</th>
              <th>Start</th>
              <th>End</th>
              <th>Duration</th>
              <th>Key Value</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="vp-tbody">
            ${all.length === 0
              ? `<tr><td colspan="8" class="empty-state"><div class="empty-state-icon">⚗️</div><div>No vacuum processing records yet</div><div class="empty-state-sub">Log your first vacuum cycle to begin tracking</div></td></tr>`
              : all.map(r => summaryRow(r, trans)).join('')}
          </tbody>
        </table>
      </div>
    `);
  }

  function summaryRow(r, trans) {
    trans = trans || Transformers.all();
    const t   = trans.find(x => x.id === r.transformerId);
    const tag = t ? t.tagNumber : r.transformerId || '—';
    const meta = typeMeta(r.processType);
    const dur  = durationHrs(r.startTime, r.endTime);
    let keyVal = '—';
    if (['VACUUM_INITIAL','VACUUM_FINAL'].includes(r.processType)) {
      keyVal = r.vacuumLeakRate != null ? `Leak: ${r.vacuumLeakRate} mmHg·L/min` : (r.vacuumLevelMbar != null ? `${r.vacuumLevelMbar} mbar` : '—');
      if (r.holdDurationHrs != null) keyVal += ` | Hold: ${r.holdDurationHrs} hrs`;
    } else if (r.processType === 'OLTC_EQUALIZATION') {
      keyVal = r.oltcBdvPostKv != null ? `BDV Post: ${r.oltcBdvPostKv} kV` : (r.oltcOilVolumeL != null ? `Vol: ${r.oltcOilVolumeL} L` : '—');
    } else if (['DRY_AIR_FILL','DRY_AIR_REPRESSURIZE'].includes(r.processType)) {
      keyVal = r.dewPointC != null ? `DP: ${r.dewPointC} °C` : '—';
      if (r.holdDurationHrs != null) keyVal += ` | Hold: ${r.holdDurationHrs} hrs`;
    } else if (r.processType === 'OIL_FILLING') {
      keyVal = r.oilVolumeL != null ? `${r.oilVolumeL} L @ ${r.oilTempC||'?'}°C` : '—';
    } else if (['OIL_FILTRATION','NAS_FILTRATION','OLTC_OIL_FILT','OIL_QUALITY_CHECK'].includes(r.processType)) {
      keyVal = r.bdvKv != null ? `BDV: ${r.bdvKv} kV, PPM: ${r.moisturePpm||'—'}` : '—';
    }
    const canEdit = Auth.can(['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR']);
    return `
      <tr>
        <td><span class="font-mono csp-style-1fe8667280">${tag}</span></td>
        <td><span class="csp-style-c53eff106c">${meta.icon}</span>${meta.label}</td>
        <td class="csp-style-1fe8667280">${fmtDT(r.startTime)}</td>
        <td class="csp-style-1fe8667280">${fmtDT(r.endTime)}</td>
        <td class="csp-style-1fe8667280">${dur != null ? dur + ' hrs' : '—'}</td>
        <td class="csp-style-adfac0b4b4">${keyVal}</td>
        <td>${statusBadge(r.status)}</td>
        <td>
          <div class="csp-style-966656f704">
            <button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.openDetail('${r.id}')`}">View</button>
            ${canEdit ? `<button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.openEdit('${r.id}')`}">Edit</button>` : ''}
            ${canEdit && Auth.canDelete(r) ? `<button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.confirmDelete('${r.id}')`}">✕</button>` : ''}
          </div>
        </td>
      </tr>`;
  }

  function renderForTransformer(tid) {
    const t    = Transformers.find(tid);
    const recs = VL.byTransformer(tid);
    setBreadcrumb([
      { label: 'Vacuum Processing', href: '/vacuumprocessing' },
      { label: t ? t.tagNumber : tid },
    ]);

    /* Group by process type for pipeline view */
    const byType = {};
    PROCESS_TYPES.forEach(pt => { byType[pt.value] = recs.filter(r => r.processType === pt.value); });

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Vacuum Processing — ${t ? t.tagNumber : tid}</h2>
          <div class="page-sub">${t ? `${t.serialNumber} · ${t.mvaRating} MVA · ${t.kvPrimary}/${t.kvSecondary} kV` : ''}</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/vacuumprocessing')`}">← All</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.openAddGated('${tid}')`}">+ New Log</button>
        </div>
      </div>

      <!-- Process completion pipeline -->
      <div class="csp-style-4ff0cd858c">
        ${PROCESS_TYPES.map(pt => {
          const cnt = byType[pt.value].length;
          const hasFail = byType[pt.value].some(r => r.status === 'FAIL');
          const hasPass = byType[pt.value].some(r => ['PASS','COMPLETED'].includes(r.status));
          return `<div class="card" data-csp-style="padding:.75rem;text-align:center;border-top:3px solid ${hasFail?'var(--red-500)':hasPass?'var(--green-500)':'var(--gray-200)'}">
            <div class="csp-style-3fdd2b0576">${pt.icon}</div>
            <div class="csp-style-4eebff50bd">${pt.label}</div>
            <div class="csp-style-32cbe96997">${cnt}</div>
            <div data-csp-style="font-size:.7rem;color:${hasFail?'var(--red-500)':hasPass?'var(--green-500)':'var(--gray-400)'}">${hasFail?'FAIL':hasPass?'PASS':'—'}</div>
          </div>`;
        }).join('')}
      </div>

      <div class="card csp-style-a632715a5f">
        <table class="data-table">
          <thead><tr><th>Process</th><th>Start</th><th>End</th><th>Duration</th><th>Key Parameter</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${recs.length === 0
              ? `<tr><td colspan="7" class="empty-state"><div class="empty-state-icon">⚗️</div><div>No vacuum processing records yet</div></td></tr>`
              : recs.map(r => {
                  const meta = typeMeta(r.processType);
                  const dur  = durationHrs(r.startTime, r.endTime);
                  let kv = '—';
                  if (['VACUUM_INITIAL','VACUUM_FINAL'].includes(r.processType)) kv = r.vacuumLeakRate != null ? `Leak: ${r.vacuumLeakRate}` : (r.vacuumLevelMbar != null ? `${r.vacuumLevelMbar} mbar` : '—');
                  else if (r.processType === 'OLTC_EQUALIZATION') kv = r.oltcBdvPostKv != null ? `BDV Post: ${r.oltcBdvPostKv} kV` : '—';
                  else if (['DRY_AIR_FILL','DRY_AIR_REPRESSURIZE'].includes(r.processType)) kv = r.dewPointC != null ? `DP: ${r.dewPointC} °C` : '—';
                  else if (r.processType === 'OIL_FILLING') kv = r.oilVolumeL != null ? `${r.oilVolumeL} L` : '—';
                  else if (r.bdvKv != null) kv = `BDV: ${r.bdvKv} kV, PPM: ${r.moisturePpm||'—'}`;
                  return `<tr>
                    <td>${meta.icon} ${meta.label}</td>
                    <td class="csp-style-1fe8667280">${fmtDT(r.startTime)}</td>
                    <td class="csp-style-1fe8667280">${fmtDT(r.endTime)}</td>
                    <td>${dur != null ? dur + ' hrs' : '—'}</td>
                    <td class="csp-style-02a2d333e2">${kv}</td>
                    <td>${statusBadge(r.status)}</td>
                    <td>
                      <button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.openDetail('${r.id}')`}">View</button>
                      ${canEditLogs() ? `<button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.openEdit('${r.id}')`}">Edit</button>` : ''}
                    </td>
                  </tr>`;
                }).join('')}
          </tbody>
        </table>
      </div>
    `);
  }

  /* ── Filter ───────────────────────────────────────────────────────── */
  function applyFilter() {
    const q      = (document.getElementById('vp-search')?.value || '').toLowerCase();
    const type   = document.getElementById('vp-type')?.value || '';
    const status = document.getElementById('vp-status')?.value || '';
    const trans  = Transformers.all();
    VL.all().forEach((r, i) => {
      const t   = trans.find(x => x.id === r.transformerId);
      const tag = (t ? t.tagNumber + ' ' + t.serialNumber : '').toLowerCase();
      const show = (!q || tag.includes(q))
                && (!type || r.processType === type)
                && (!status || r.status === status);
      const el = document.querySelectorAll('#vp-tbody tr')[i];
      if (el) el.style.display = show ? '' : 'none';
    });
  }

  /* ── Detail Modal ─────────────────────────────────────────────────── */
  function openDetail(id) {
    const r    = VL.find(id);
    if (!r) return;
    const t    = Transformers.find(r.transformerId);
    const meta = typeMeta(r.processType);
    const dur  = durationHrs(r.startTime, r.endTime);
    const field = (label, val, unit) => val != null && val !== ''
      ? `<div class="csp-style-2a762785d8"><span class="csp-style-6bde7425db">${label}</span><span class="csp-style-9ad44ab960">${esc(val)}${unit?' '+unit:''}</span></div>`
      : '';
    const sec = (title) => `<div class="form-section-title csp-style-8c40c9a553">${title}</div>`;

    Modal.open(`${meta.icon} ${meta.label}`, `
      <div class="csp-style-68b0f1cd2c">
        ${sec('Transformer &amp; Process')}
        ${field('Transformer', t ? t.tagNumber : r.transformerId)}
        ${field('Serial Number', t ? t.serialNumber : '')}
        ${field('Process Type', meta.label)}
        ${field('Status', r.status)}
        ${field('Start', fmtDT(r.startTime))}
        ${field('End', fmtDT(r.endTime))}
        ${field('Duration (calc.)', dur != null ? dur + ' hrs' : null)}

        ${['VACUUM_INITIAL','VACUUM_FINAL'].includes(r.processType) ? `
          ${sec('Vacuum Parameters')}
          ${field('Vacuum Pump Capacity', r.vacuumPumpCapacity)}
          ${field('Vacuum Hose Diameter (mm)', r.vacuumHoseDiameter)}
          ${field('1 mbar Achieved At', fmtDT(r.oneMillibarAchievedAt))}
          ${field('Vacuum Level (mbar)', r.vacuumLevelMbar)}
          ${field('Vacuum Leak Rate (mmHg·L/min)', r.vacuumLeakRate)}
          ${field('Permissible Limit', '< 150 mmHg·L/min')}
          ${field('Leak Rate Result', r.leakRatePass != null ? (r.leakRatePass ? 'PASS' : 'FAIL') : null)}
          ${r.resultOverride ? field('Reviewed Result', r.resultOverride.result ? 'PASS' : 'FAIL') : ''}
          ${r.resultOverride ? field('Override Reason', r.resultOverride.reason) : ''}
          ${r.resultOverride ? field('Reviewed At', fmtDT(r.resultOverride.timestamp)) : ''}
          ${r.holdDurationHrs != null ? `
            <div class="csp-style-2a762785d8">
              <span class="csp-style-6bde7425db">Hold Duration</span>
              <span data-csp-style="font-weight:600;font-size:.85rem;color:${r.holdDurationHrs >= 60 ? 'var(--color-success)' : 'var(--color-warning)'}">
                ${r.holdDurationHrs} hrs ${r.holdDurationHrs < 60 ? '⚠ (target: 60–72 hrs)' : '✓'}
              </span>
            </div>` : ''}
        ` : ''}

        ${r.processType === 'OLTC_EQUALIZATION' ? `
          ${sec('OLTC Oil Equalization Parameters')}
          ${field('OLTC Model / Type', r.oltcModel)}
          ${field('OLTC Oil Volume (L)', r.oltcOilVolumeL)}
          ${field('Pre-Equalization BDV (kV)', r.oltcBdvPreKv)}
          ${field('Post-Equalization BDV (kV)', r.oltcBdvPostKv)}
          ${field('Moisture Post-Equalization (PPM)', r.moisturePpm)}
          ${field('NAS Cleanliness Level', r.nasLevel)}
          ${r.holdDurationHrs != null ? `
            <div class="csp-style-2a762785d8">
              <span class="csp-style-6bde7425db">Hold / Equalization Duration</span>
              <span class="csp-style-9ad44ab960">${r.holdDurationHrs} hrs</span>
            </div>` : ''}
        ` : ''}

        ${r.processType === 'DRY_AIR_FILL' ? `
          ${sec('Dry Air Parameters')}
          ${field('Dew Point of Generator (°C)', r.dewPointC)}
          ${field('Ambient Temperature (°C)', r.ambientTempC)}
          ${field('Relative Humidity (%)', r.relativeHumidity)}
          ${field('Fill Pressure (kg/cm²)', r.dryAirPressureKgCm2)}
          ${field('24h Pressure Check Result', r.pressureHoldResult)}
        ` : ''}

        ${r.processType === 'DRY_AIR_REPRESSURIZE' ? `
          ${sec('Dry Air Repressurization Parameters')}
          ${field('Dew Point of Generator (°C)', r.dewPointC)}
          ${field('Ambient Temperature (°C)', r.ambientTempC)}
          ${field('Fill Pressure (kg/cm²)', r.dryAirPressureKgCm2)}
          ${r.holdDurationHrs != null ? `
            <div class="csp-style-2a762785d8">
              <span class="csp-style-6bde7425db">Hold Duration</span>
              <span data-csp-style="font-weight:600;font-size:.85rem;color:${r.holdDurationHrs >= 24 ? 'var(--color-success)' : 'var(--color-warning)'}">
                ${r.holdDurationHrs} hrs ${r.holdDurationHrs < 24 ? '⚠ (target: 24–36 hrs)' : '✓'}
              </span>
            </div>` : ''}
          ${field('Pressure Hold Result', r.pressureHoldResult)}
        ` : ''}

        ${r.processType === 'OIL_FILLING' ? `
          ${sec('Oil Filling Parameters')}
          ${field('Oil Temperature (°C)', r.oilTempC)}
          ${field('Fill Rate (L/hr)', r.oilFillRateLhr)}
          ${field('Volume Filled (L)', r.oilVolumeL)}
          ${field('Filling Method', r.oilFillMethod)}
        ` : ''}

        ${['OIL_FILTRATION','NAS_FILTRATION','OLTC_OIL_FILT','OIL_QUALITY_CHECK'].includes(r.processType) ? `
          ${sec('Oil Quality Parameters')}
          ${field('BDV (kV)', r.bdvKv)}
          ${field('Moisture (PPM)', r.moisturePpm)}
          ${field('NAS Cleanliness Level', r.nasLevel)}
          ${field('Filtration Cycle No.', r.cycleNumber)}
          ${field('Flow Rate (L/hr)', r.flowRateLhr)}
          ${field('Lab Reference', r.labReference)}
        ` : ''}

        ${r.coreIrCcG != null ? `
          ${sec('Core Insulation Test During/After Process')}
          ${field('CC-G (1 kV DC) MΩ', r.coreIrCcG)}
          ${field('CL-G (1 kV DC) MΩ', r.coreIrClG)}
          ${field('CC-CL (1 kV DC) MΩ', r.coreIrCcCl)}
        ` : ''}

        ${r.notes ? `${sec('Notes')}<p class="csp-style-68ee52f1e6">${esc(r.notes)}</p>` : ''}
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Close</button>
        ${canOverrideResult(r) ? `<button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.openResultOverride('${r.id}')`}">Review Result</button>` : ''}
        ${canEditLogs() ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`Modal.close();ViewVacuumProcessing.openEdit('${r.id}')`}">Edit</button>` : ''}
      </div>
    `, 'lg');
  }

  function canOverrideResult(r) {
    return ['VACUUM_INITIAL', 'VACUUM_FINAL'].includes(r.processType)
      && r.leakRatePass != null
      && (Number.isInteger(r.serverVersion) && r.serverVersion > 0 || Number.isInteger(r.version) && r.version > 0)
      && !r.resultOverride && Auth.can(['QA_INSPECTOR', 'PLANT_HEAD'])
      && !Auth.wrote(r)   // whoever wrote the measurement cannot review it
      && !DB.filter('actionQueue', a => a.type === 'vacuumLogs' && a.payload?.id === r.id && a.status !== 'DONE').length;
  }

  function openResultOverride(id) {
    const r = VL.find(id);
    if (!r || !canOverrideResult(r)) { toast('A synced vacuum record and authorized reviewer are required', 'error'); return; }
    Modal.open('Review Vacuum Result', `
      <p>Calculated result: <strong>${r.leakRatePass ? 'PASS' : 'FAIL'}</strong></p>
      <div class="form-group"><label for="vp-override-result">Reviewed result</label>
        <select id="vp-override-result" class="form-control"><option value="">Select result</option><option value="PASS">PASS</option><option value="FAIL">FAIL</option></select></div>
      <div class="form-group"><label for="vp-override-reason">Reason (10–500 characters)</label>
        <textarea id="vp-override-reason" class="form-control" rows="3" maxlength="500"></textarea></div>
      <div class="form-actions"><button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing.submitResultOverride('${id}')`}">Submit Review</button></div>
    `);
  }

  async function submitResultOverride(id) {
    const r = VL.find(id);
    if (!r || !canOverrideResult(r)) { toast('Record changed. Reload before reviewing.', 'error'); return; }
    const selection = document.getElementById('vp-override-result')?.value;
    const reason = document.getElementById('vp-override-reason')?.value.trim() || '';
    if (!['PASS', 'FAIL'].includes(selection) || reason.length < 10 || reason.length > 500) {
      toast('Select a result and enter a reason of 10–500 characters', 'error'); return;
    }
    try {
      const response = await TFSPApi.push([{ operation_id: crypto.randomUUID(), device_id: 'vacuum-review',
        entity_type: 'vacuumLogs', entity_id: id, kind: 'update',
        base_version: Number.isInteger(r.serverVersion) && r.serverVersion > 0 ? r.serverVersion : r.version,
        data: { payload: { resultOverride: { result: selection === 'PASS', reason } } } }]);
      const outcome = response.results?.[0];
      if (outcome?.status !== 'accepted' || !outcome.data) {
        toast(outcome?.error?.code || 'Review could not be saved. Reload and retry.', 'error'); return;
      }
      const row = outcome.data;
      DB._applyServerRecord('vacuumLogs', { ...row.payload, id: row.id, status: row.status,
        projectId: row.project_id, transformerId: row.transformer_id }, outcome.server_version);
      Modal.close();
      toast('Reviewed result recorded with audit trail', 'success');
      openDetail(id);
    } catch (error) { toast(error.message || 'Review could not be saved', 'error'); }
  }

  /* ── Gate Enforcement ─────────────────────────────────────────────── */

  /**
   * Check all 10 prerequisite steps before allowing vacuum processing entry.
   * Returns array of { label, ok } objects.
   */
  function checkVacuumPrerequisites(tid) {
    return [
      { label: 'Factory Dispatch Data',        ok: DB.filter('factoryDispatchData',  r => r.transformerId === tid).length > 0 },
      { label: 'Transportation Log',            ok: DB.filter('transportationLogs',   r => r.transformerId === tid).length > 0 },
      { label: 'Receipt Inspection',            ok: DB.filter('receiptInspections',   r => r.transformerId === tid).length > 0 },
      { label: 'Oil Receipt (Oil Log)',         ok: DB.filter('oilLog',               r => r.transformerId === tid && r.entryType === 'OIL_RECEIPT').length > 0 },
      { label: 'T&P Checks for Oil',            ok: DB.filter('tpReadinessChecks',            r => r.transformerId === tid).length > 0 },
      { label: 'Main Tank Internal Checks',     ok: DB.filter('erectionDeviceChecks', r => r.transformerId === tid).length > 0 },
      { label: 'Pre-Erection Tests & Checks',   ok: DB.filter('preCommTests',          r => r.transformerId === tid).length > 0 },
      { label: 'Erection Log',                  ok: DB.filter('erectionLogs',          r => r.transformerId === tid).length > 0 },
      { label: 'Foundation Checks',             ok: DB.filter('foundationChecks',      r => r.transformerId === tid).length > 0 },
      { label: 'Tank Checks',                   ok: DB.filter('tankChecks',            r => r.transformerId === tid).length > 0 },
    ];
  }

  /**
   * Gated entry point — replaces openAdd for UI buttons.
   * Enforces prerequisite gate; ADMIN can override with reason.
   */
  function openAddGated(presetTid) {
    if (!presetTid || !gateEnforced()) { openAdd(presetTid); return; }
    const checks = checkVacuumPrerequisites(presetTid);
    const failed  = checks.filter(c => !c.ok);
    if (!failed.length) { openAdd(presetTid, presetTid); return; }

    const isDeptHead = Auth.can(['ADMIN']);
    const t   = Transformers.find(presetTid);
    const tag = t ? t.tagNumber : presetTid;

    const failList   = failed.map(c =>
      `<li class="csp-style-508bff644e">&#10060; ${c.label}</li>`).join('');
    const passedList = checks.filter(c => c.ok).map(c =>
      `<li class="csp-style-985f21008c">&#9989; ${c.label}</li>`).join('');

    if (!isDeptHead) {
      Modal.open('Prerequisites Not Met', `
        <div class="csp-style-45d2bbbf1c">
          <p class="csp-style-248fd4434b">The following prerequisite steps must be completed before logging Vacuum Processing for <strong>${tag}</strong>:</p>
          <ul class="csp-style-0f65415b1d">${failList}</ul>
          ${passedList ? `<div class="csp-style-8bae60e398">Completed steps:<ul class="csp-style-79496b4ca4">${passedList}</ul></div>` : ''}
        </div>
        <div class="form-actions"><button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Close</button></div>
      `, 'md');
      return;
    }

    /* Department Head override path */
    Modal.open('Gate Override — Vacuum Processing', `
      <div class="csp-style-45d2bbbf1c">
        <div class="alert alert-warning csp-style-248fd4434b">
          <strong>Department Head Override</strong><br>
          The following prerequisites are not yet complete for <strong>${tag}</strong>:
          <ul class="csp-style-457878788a">${failList}</ul>
        </div>
        <div class="form-group">
          <label for="vp-override-reason">Reason for Override <span class="csp-style-2cb6eb9ba8">*</span></label>
          <textarea class="csp-style-4ca2d10126" id="vp-override-reason" rows="3"
            placeholder="Enter mandatory justification for proceeding without completing all prerequisites…"></textarea>
        </div>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-warning" data-csp-onclick="${sealDelegatedAction`ViewVacuumProcessing._proceedWithOverride('${presetTid}')`}">Override &amp; Proceed</button>
      </div>
    `, 'md');
  }

  function _proceedWithOverride(presetTid) {
    const reason = (document.getElementById('vp-override-reason')?.value || '').trim();
    if (!Auth.can(['ADMIN'])) { toast('Permission denied', 'error'); return; }
    if (!reason) { toast('Override reason is mandatory', 'error'); return; }
    const uid = Auth.currentUser().id;
    DB.audit(uid, 'VacuumProcessing', presetTid, 'GATE_OVERRIDE',
      { step: 'VACUUM_PROCESSING', reason: null },
      { step: 'VACUUM_PROCESSING', reason });
    Modal.close();
    openAdd(presetTid, presetTid);
  }

  /* ── Add / Edit Modal ─────────────────────────────────────────────── */
  function openAdd(presetTid, clearedTid) {
    if (!Auth.can(['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'])) {
      toast('Permission denied', 'error'); return;
    }
    Modal.open('New Vacuum Processing Log', formHtml(null, presetTid), 'xl');
    document.getElementById('vp-form').addEventListener('submit', e => {
      e.preventDefault();
      const data = collectForm();
      if (!validateSession(data)) return;
      if (data.transformerId !== clearedTid && gateEnforced() && checkVacuumPrerequisites(data.transformerId).some(c => !c.ok)) {
        Modal.close();
        openAddGated(data.transformerId);
        return;
      }
      VL.create(data, Auth.currentUser().id);
      Modal.close();
      toast('Log entry saved ✓', 'success');
      render(data.transformerId);
    });
    _bindTypeToggle();
  }

  function openEdit(id) {
    if (!canEditLogs()) { toast('Permission denied', 'error'); return; }
    const r = VL.find(id);
    if (!r) return;
    Modal.open('Edit Vacuum Processing Log', formHtml(r, r.transformerId), 'xl');
    document.getElementById('vp-form').addEventListener('submit', e => {
      e.preventDefault();
      const data = collectForm();
      if (!validateSession(data)) return;
      if (Auth.refuseMove(r, data.transformerId)) return;
      VL.update(id, data, Auth.currentUser().id);
      Modal.close();
      toast('Log updated ✓', 'success');
      render(data.transformerId);
    });
    _bindTypeToggle();
  }

  function _bindTypeToggle() {
    const sel = document.getElementById('vp-process-type');
    if (sel) sel.addEventListener('change', () => _onTypeChange(sel.value));
    const cur = sel ? sel.value : '';
    _onTypeChange(cur);
  }

  function _onTypeChange(type) {
    const sections = {
      vacuum:   ['VACUUM_INITIAL','VACUUM_FINAL'],
      oltceq:   ['OLTC_EQUALIZATION'],
      dryair:   ['DRY_AIR_FILL'],
      dryrepr:  ['DRY_AIR_REPRESSURIZE'],
      oilfill:  ['OIL_FILLING'],
      filtrate: ['OIL_FILTRATION','NAS_FILTRATION','OLTC_OIL_FILT','OIL_QUALITY_CHECK'],
    };
    Object.keys(sections).forEach(sec => {
      const el = document.getElementById('vp-sec-' + sec);
      if (!el) return;
      const show = sections[sec].includes(type);
      el.style.display = show ? '' : 'none';
      el.querySelectorAll('input,select,textarea').forEach(c => { c.disabled = !show; });
    });
    /* Show hold duration field for types that require it */
    const holdEl = document.getElementById('vp-sec-holdtime');
    if (holdEl) {
      const showHold = ['VACUUM_INITIAL','VACUUM_FINAL','OLTC_EQUALIZATION','DRY_AIR_REPRESSURIZE'].includes(type);
      holdEl.style.display = showHold ? '' : 'none';
      holdEl.querySelectorAll('input,select,textarea').forEach(c => { c.disabled = !showHold; });
    }
  }

  function formHtml(r, presetTid) {
    const v = r || {};
    const trans = Transformers.all();
    const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
    return `
    <form class="csp-style-700a21af7b" id="vp-form">
      <div class="form-section-title">Process Details</div>
      <div class="form-row">
        <div class="form-group">
          <label for="vacuumprocessing-transformerId-1">Transformer *</label>
          <select name="transformerId" required id="vacuumprocessing-transformerId-1">
            <option value="">— Select —</option>
            ${trans.map(t => `<option value="${t.id}" ${(v.transformerId||presetTid)===t.id?'selected':''}>${t.tagNumber} — ${t.serialNumber}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="vp-process-type">Process Type *</label>
          <select name="processType" id="vp-process-type" required>
            ${PROCESS_TYPES.map(t => `<option value="${t.value}" ${v.processType===t.value?'selected':''}>${t.icon} ${t.label}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-row csp-style-cb7c5c70a2">
        <div class="form-group">
          <label for="vacuumprocessing-status-2">Status</label>
          <select name="status" id="vacuumprocessing-status-2">
            <option value="IN_PROGRESS" ${(v.status||'IN_PROGRESS')==='IN_PROGRESS'?'selected':''}>In Progress</option>
            <option value="COMPLETED" ${v.status==='COMPLETED'?'selected':''}>Completed</option>
            <option value="PASS" ${v.status==='PASS'?'selected':''}>Pass</option>
            <option value="FAIL" ${v.status==='FAIL'?'selected':''}>Fail</option>
            <option value="PENDING" ${v.status==='PENDING'?'selected':''}>Pending</option>
          </select>
        </div>
        <div class="form-group">
          <label for="vacuumprocessing-startTime-3">Start Date &amp; Time</label>
          <input name="startTime" type="datetime-local" value="${toLocalInput(v.startTime) || nowLocal}" id="vacuumprocessing-startTime-3">
        </div>
        <div class="form-group">
          <label for="vacuumprocessing-endTime-4">End Date &amp; Time</label>
          <input name="endTime" type="datetime-local" value="${toLocalInput(v.endTime)}" id="vacuumprocessing-endTime-4">
        </div>
      </div>

      <!-- Hold Duration (Vacuum, OLTC EQ, Dry Air Repressurize) -->
      <div id="vp-sec-holdtime">
        <div class="form-row csp-style-c1fa300b9c">
          <div class="form-group">
            <label for="vacuumprocessing-holdDurationHrs-5">Recorded Hold Duration (hrs)</label>
            <input name="holdDurationHrs" type="number" step="0.5" min="0" value="${v.holdDurationHrs||''}"
              placeholder="e.g. 60" id="vacuumprocessing-holdDurationHrs-5">
            <div class="csp-style-c520067ed4" id="vp-hold-hint"></div>
          </div>
        </div>
      </div>

      <!-- VACUUM Section -->
      <div id="vp-sec-vacuum">
        <div class="form-section-title">Vacuum Parameters</div>
        <div class="csp-style-0c7e41e224">
          IEC 60076-3: Main tank vacuum hold target <strong>60–72 hours</strong> at ≤ 0.5 mbar. Leak rate must be &lt; 150 mmHg·L/min.
        </div>
        <div class="form-row csp-style-33e95ec3b4">
          <div class="form-group">
            <label for="vacuumprocessing-vacuumPumpCapacity-6">Vacuum Pump Capacity</label>
            <input name="vacuumPumpCapacity" value="${v.vacuumPumpCapacity||''}" placeholder="e.g. 300 m³/hr with booster" id="vacuumprocessing-vacuumPumpCapacity-6">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-vacuumHoseDiameter-7">Vacuum Hose Diameter (mm)</label>
            <input name="vacuumHoseDiameter" type="number" step="any" value="${v.vacuumHoseDiameter||''}" placeholder="e.g. 100" id="vacuumprocessing-vacuumHoseDiameter-7">
          </div>
        </div>
        <div class="form-row csp-style-cb7c5c70a2">
          <div class="form-group">
            <label for="vacuumprocessing-oneMillibarAchievedAt-8">1 mbar Achieved At</label>
            <input name="oneMillibarAchievedAt" type="datetime-local" value="${toLocalInput(v.oneMillibarAchievedAt)}" id="vacuumprocessing-oneMillibarAchievedAt-8">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-vacuumLevelMbar-9">Final Vacuum Level (mbar)</label>
            <input name="vacuumLevelMbar" type="number" step="any" min="0" value="${v.vacuumLevelMbar||''}" placeholder="e.g. 0.5" id="vacuumprocessing-vacuumLevelMbar-9">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-vacuumLeakRate-10">Vacuum Leak Rate (mmHg·L/min)</label>
            <input name="vacuumLeakRate" type="number" step="any" min="0" value="${v.vacuumLeakRate||''}" placeholder="Target: &lt; 150" id="vacuumprocessing-vacuumLeakRate-10">
          </div>
        </div>
        <p class="form-hint">Leak rate result is calculated from the recorded rate (PASS below 150 mmHg·L/min).</p>
      </div>

      <!-- OLTC EQUALIZATION Section -->
      <div id="vp-sec-oltceq">
        <div class="form-section-title">OLTC Oil Equalization Parameters</div>
        <div class="csp-style-3b53ae4475">
          Fill OLTC compartment from main tank oil. Allow oil to equalize and settle. Sample &amp; test BDV before and after.
        </div>
        <div class="form-row csp-style-33e95ec3b4">
          <div class="form-group">
            <label for="vacuumprocessing-oltcModel-12">OLTC Model / Type</label>
            <input name="oltcModel" value="${v.oltcModel||''}" placeholder="e.g. REINHAUSEN OILTAP M" id="vacuumprocessing-oltcModel-12">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-oltcOilVolumeL-13">OLTC Oil Volume (L)</label>
            <input name="oltcOilVolumeL" type="number" step="any" min="0" value="${v.oltcOilVolumeL||''}" placeholder="e.g. 350" id="vacuumprocessing-oltcOilVolumeL-13">
          </div>
        </div>
        <div class="form-row csp-style-cb7c5c70a2">
          <div class="form-group">
            <label for="vacuumprocessing-oltcBdvPreKv-14">Pre-Equalization BDV (kV)</label>
            <input name="oltcBdvPreKv" type="number" step="any" min="0" value="${v.oltcBdvPreKv||''}" placeholder="e.g. 45" id="vacuumprocessing-oltcBdvPreKv-14">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-oltcBdvPostKv-15">Post-Equalization BDV (kV)</label>
            <input name="oltcBdvPostKv" type="number" step="any" min="0" value="${v.oltcBdvPostKv||''}" placeholder="e.g. 70" id="vacuumprocessing-oltcBdvPostKv-15">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-moisturePpm-16">Moisture Post (PPM)</label>
            <input name="moisturePpm" type="number" step="any" min="0" value="${v.moisturePpm||''}" placeholder="e.g. 8" id="vacuumprocessing-moisturePpm-16">
          </div>
        </div>
        <div class="form-row csp-style-c1fa300b9c">
          <div class="form-group">
            <label for="vacuumprocessing-nasLevel-17">NAS Level (post)</label>
            <input name="nasLevel" type="number" min="1" max="12" value="${v.nasLevel||''}" placeholder="e.g. 7" id="vacuumprocessing-nasLevel-17">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-labReference-18">Lab Reference No.</label>
            <input class="csp-style-72126da263" name="labReference" value="${v.labReference||''}" placeholder="LAB-2025-001" id="vacuumprocessing-labReference-18">
          </div>
        </div>
      </div>

      <!-- DRY AIR FILLING Section -->
      <div id="vp-sec-dryair">
        <div class="form-section-title">Dry Air Filling Parameters</div>
        <div class="form-row csp-style-2d3d5b729e">
          <div class="form-group">
            <label for="vacuumprocessing-dewPointC-19">Dew Point of Generator (°C)</label>
            <input name="dewPointC" type="number" step="0.1" value="${v.dewPointC||''}" placeholder="e.g. -60" id="vacuumprocessing-dewPointC-19">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-ambientTempC-20">Ambient Temp (°C)</label>
            <input name="ambientTempC" type="number" step="0.5" value="${v.ambientTempC||''}" placeholder="e.g. 32" id="vacuumprocessing-ambientTempC-20">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-relativeHumidity-21">Relative Humidity (%)</label>
            <input name="relativeHumidity" type="number" step="0.1" value="${v.relativeHumidity||''}" placeholder="e.g. 65" id="vacuumprocessing-relativeHumidity-21">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-dryAirPressureKgCm2-22">Fill Pressure (kg/cm²)</label>
            <input name="dryAirPressureKgCm2" type="number" step="any" value="${v.dryAirPressureKgCm2||''}" placeholder="e.g. 1.0 (= 5 PSI)" id="vacuumprocessing-dryAirPressureKgCm2-22">
          </div>
        </div>
        <div class="form-group">
          <label for="vacuumprocessing-pressureHoldResult-23">24-Hour Pressure Hold Result</label>
          <select name="pressureHoldResult" id="vacuumprocessing-pressureHoldResult-23">
            <option value="">— Not done —</option>
            <option value="PASS" ${v.pressureHoldResult==='PASS'?'selected':''}>PASS — No pressure drop</option>
            <option value="FAIL" ${v.pressureHoldResult==='FAIL'?'selected':''}>FAIL — Pressure dropped (leakage found)</option>
          </select>
        </div>
      </div>

      <!-- DRY AIR REPRESSURIZATION Section -->
      <div id="vp-sec-dryrepr">
        <div class="form-section-title">Dry Air Repressurization Parameters</div>
        <div class="csp-style-0c7e41e224">
          After oil filling &amp; filtration, repressurize with dry air to operating pressure. Hold <strong>24–36 hours</strong> and verify no pressure drop.
        </div>
        <div class="form-row csp-style-cb7c5c70a2">
          <div class="form-group">
            <label for="vacuumprocessing-dewPointC-24">Dew Point of Generator (°C)</label>
            <input name="dewPointC" type="number" step="0.1" value="${v.dewPointC||''}" placeholder="e.g. -60" id="vacuumprocessing-dewPointC-24">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-ambientTempC-25">Ambient Temperature (°C)</label>
            <input name="ambientTempC" type="number" step="0.5" value="${v.ambientTempC||''}" placeholder="e.g. 32" id="vacuumprocessing-ambientTempC-25">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-dryAirPressureKgCm2-26">Target Pressure (kg/cm²)</label>
            <input name="dryAirPressureKgCm2" type="number" step="any" value="${v.dryAirPressureKgCm2||''}" placeholder="e.g. 0.35" id="vacuumprocessing-dryAirPressureKgCm2-26">
          </div>
        </div>
        <div class="form-group">
          <label for="vacuumprocessing-pressureHoldResult-27">Pressure Hold Result (24–36 hrs)</label>
          <select name="pressureHoldResult" id="vacuumprocessing-pressureHoldResult-27">
            <option value="">— Not done —</option>
            <option value="PASS" ${v.pressureHoldResult==='PASS'?'selected':''}>PASS — Pressure maintained within tolerance</option>
            <option value="FAIL" ${v.pressureHoldResult==='FAIL'?'selected':''}>FAIL — Pressure dropped; leakage point to be investigated</option>
          </select>
        </div>
      </div>

      <!-- OIL FILLING Section -->
      <div id="vp-sec-oilfill">
        <div class="form-section-title">Oil Filling Parameters</div>
        <div class="csp-style-60f923e56c">Oil temperature: 55–60°C. Fill rate: 2,500–3,500 L/hr. Fill from top under vacuum.</div>
        <div class="form-row csp-style-cb7c5c70a2">
          <div class="form-group">
            <label for="vacuumprocessing-oilTempC-28">Oil Temperature (°C)</label>
            <input name="oilTempC" type="number" step="any" value="${v.oilTempC||''}" placeholder="Target: 55–60°C" id="vacuumprocessing-oilTempC-28">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-oilFillRateLhr-29">Fill Rate (L/hr)</label>
            <input name="oilFillRateLhr" type="number" step="any" value="${v.oilFillRateLhr||''}" placeholder="Target: 2500–3500" id="vacuumprocessing-oilFillRateLhr-29">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-oilVolumeL-30">Volume Filled (Litres)</label>
            <input name="oilVolumeL" type="number" step="any" value="${v.oilVolumeL||''}" placeholder="e.g. 35000" id="vacuumprocessing-oilVolumeL-30">
          </div>
        </div>
        <div class="form-group">
          <label for="vacuumprocessing-oilFillMethod-31">Filling Method</label>
          <select name="oilFillMethod" id="vacuumprocessing-oilFillMethod-31">
            <option value="TOP_UNDER_VACUUM" ${(v.oilFillMethod||'TOP_UNDER_VACUUM')==='TOP_UNDER_VACUUM'?'selected':''}>From Top Under Vacuum (Standard)</option>
            <option value="BOTTOM_UNDER_VACUUM" ${v.oilFillMethod==='BOTTOM_UNDER_VACUUM'?'selected':''}>From Bottom Under Vacuum (OEM Specific)</option>
          </select>
        </div>
      </div>

      <!-- FILTRATION Section -->
      <div id="vp-sec-filtrate">
        <div class="form-section-title">Oil Quality Parameters</div>
        <div class="form-row csp-style-2d3d5b729e">
          <div class="form-group">
            <label for="vacuumprocessing-bdvKv-32">BDV (kV)</label>
            <input name="bdvKv" type="number" step="any" min="0" value="${v.bdvKv||''}" placeholder="e.g. 75" id="vacuumprocessing-bdvKv-32">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-moisturePpm-33">Moisture (PPM)</label>
            <input name="moisturePpm" type="number" step="any" min="0" value="${v.moisturePpm||''}" placeholder="e.g. 8" id="vacuumprocessing-moisturePpm-33">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-nasLevel-34">NAS Cleanliness Level</label>
            <input name="nasLevel" type="number" min="1" max="12" value="${v.nasLevel||''}" placeholder="e.g. 7" id="vacuumprocessing-nasLevel-34">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-cycleNumber-35">Cycle No.</label>
            <input name="cycleNumber" type="number" min="1" value="${v.cycleNumber||''}" placeholder="e.g. 1" id="vacuumprocessing-cycleNumber-35">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="vacuumprocessing-flowRateLhr-36">Flow Rate (L/hr)</label>
            <input name="flowRateLhr" type="number" step="any" value="${v.flowRateLhr||''}" placeholder="OLTC: 1000–2000" id="vacuumprocessing-flowRateLhr-36">
          </div>
          <div class="form-group">
            <label for="vacuumprocessing-labReference-37">Lab Reference No.</label>
            <input class="csp-style-72126da263" name="labReference" value="${v.labReference||''}" placeholder="LAB-2025-001" id="vacuumprocessing-labReference-37">
          </div>
        </div>
      </div>

      <!-- Core Insulation Test (applicable to all types) -->
      <div class="form-section-title">Core Insulation Test (optional — during/after process)</div>
      <div class="csp-style-60f923e56c">Remove shorting link. Apply 1 kV DC. Re-connect after measurement.</div>
      <div class="form-row csp-style-cb7c5c70a2">
        <div class="form-group">
          <label for="vacuumprocessing-coreIrCcG-38">CC-G @ 1 kV (MΩ)</label>
          <input name="coreIrCcG" type="number" step="any" min="0" value="${v.coreIrCcG||''}" id="vacuumprocessing-coreIrCcG-38">
        </div>
        <div class="form-group">
          <label for="vacuumprocessing-coreIrClG-39">CL-G @ 1 kV (MΩ)</label>
          <input name="coreIrClG" type="number" step="any" min="0" value="${v.coreIrClG||''}" id="vacuumprocessing-coreIrClG-39">
        </div>
        <div class="form-group">
          <label for="vacuumprocessing-coreIrCcCl-40">CC-CL @ 1 kV (MΩ)</label>
          <input name="coreIrCcCl" type="number" step="any" min="0" value="${v.coreIrCcCl||''}" id="vacuumprocessing-coreIrCcCl-40">
        </div>
      </div>

      <div class="form-section-title">Notes</div>
      <div class="form-group">
        <label for="vacuumprocessing-notes-41">Notes / Observations</label>
        <textarea name="notes" rows="3" placeholder="Deviations, actions taken, abnormalities observed, weather conditions…" id="vacuumprocessing-notes-41">${esc(v.notes||'')}</textarea>
      </div>
      <div class="form-group">
        <label for="vacuumprocessing-performedById-42">Performed By</label>
        <select name="performedById" id="vacuumprocessing-performedById-42">
          <option value="">— Select —</option>
          ${Users.all().map(u => `<option value="${u.id}" ${v.performedById===u.id?'selected':''}>${esc(u.fullName)}</option>`).join('')}
        </select>
      </div>

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Log Entry</button>
      </div>
    </form>`;
  }

  function validateSession(data) {
    if (!data.transformerId || !data.processType) { toast('Select a transformer and process type.', 'error'); return false; }
    if (data.startTime && data.endTime && data.endTime <= data.startTime) {
      toast('End time must be after start time.', 'error'); return false;
    }
    if (data.status === 'COMPLETED' && (!data.startTime || !data.endTime)) {
      toast('Completed sessions require start and end times.', 'error'); return false;
    }
    if (data.oneMillibarAchievedAt && ((data.startTime && data.oneMillibarAchievedAt < data.startTime) ||
        (data.endTime && data.oneMillibarAchievedAt > data.endTime))) {
      toast('1 mbar time must fall within the session.', 'error'); return false;
    }
    const values = [data.holdDurationHrs, data.vacuumHoseDiameter, data.vacuumLevelMbar, data.vacuumLeakRate,
      data.oltcOilVolumeL, data.oltcBdvPreKv, data.oltcBdvPostKv, data.moisturePpm, data.dryAirPressureKgCm2,
      data.oilFillRateLhr, data.oilVolumeL, data.bdvKv, data.flowRateLhr, data.coreIrCcG, data.coreIrClG, data.coreIrCcCl];
    if (values.some(v => v != null && (!Number.isFinite(v) || v < 0)) ||
        (data.relativeHumidity != null && (data.relativeHumidity < 0 || data.relativeHumidity > 100))) {
      toast('Check numeric readings and relative humidity.', 'error'); return false;
    }
    return true;
  }

  function collectForm() {
    const f  = document.getElementById('vp-form');
    const fd = new FormData(f);
    const pf = k => { const s = fd.get(k); const n = parseFloat(s); return (s === '' || s == null || isNaN(n)) ? null : n; };
    const pi = k => { const s = fd.get(k); const n = parseInt(s, 10); return (s === '' || s == null || isNaN(n)) ? null : n; };
    return {
      transformerId:          fd.get('transformerId'),
      processType:            fd.get('processType'),
      status:                 fd.get('status') || 'IN_PROGRESS',
      startTime:              fd.get('startTime') ? new Date(fd.get('startTime')).toISOString() : null,
      endTime:                fd.get('endTime') ? new Date(fd.get('endTime')).toISOString() : null,
      /* Hold duration (Vacuum, OLTC EQ, Dry Air Repressurize) */
      holdDurationHrs:        pf('holdDurationHrs'),
      /* Vacuum */
      vacuumPumpCapacity:     fd.get('vacuumPumpCapacity') || null,
      vacuumHoseDiameter:     pf('vacuumHoseDiameter'),
      oneMillibarAchievedAt:  fd.get('oneMillibarAchievedAt') ? new Date(fd.get('oneMillibarAchievedAt')).toISOString() : null,
      vacuumLevelMbar:        pf('vacuumLevelMbar'),
      vacuumLeakRate:         pf('vacuumLeakRate'),
      leakRatePass:           pf('vacuumLeakRate') != null ? pf('vacuumLeakRate') < 150 : null,
      /* OLTC Equalization */
      oltcModel:              fd.get('oltcModel') || null,
      oltcOilVolumeL:         pf('oltcOilVolumeL'),
      oltcBdvPreKv:           pf('oltcBdvPreKv'),
      oltcBdvPostKv:          pf('oltcBdvPostKv'),
      /* Dry Air (both DRY_AIR_FILL and DRY_AIR_REPRESSURIZE) */
      dewPointC:              pf('dewPointC'),
      ambientTempC:           pf('ambientTempC'),
      relativeHumidity:       pf('relativeHumidity'),
      dryAirPressureKgCm2:    pf('dryAirPressureKgCm2'),
      pressureHoldResult:     fd.get('pressureHoldResult') || null,
      /* Oil Filling */
      oilTempC:               pf('oilTempC'),
      oilFillRateLhr:         pf('oilFillRateLhr'),
      oilVolumeL:             pf('oilVolumeL'),
      oilFillMethod:          fd.get('oilFillMethod') || null,
      /* Filtration / Oil Quality (also OLTC EQ) */
      bdvKv:                  pf('bdvKv'),
      moisturePpm:            pf('moisturePpm'),
      nasLevel:               pi('nasLevel'),
      cycleNumber:            pi('cycleNumber'),
      flowRateLhr:            pf('flowRateLhr'),
      labReference:           fd.get('labReference') || null,
      /* Core IR */
      coreIrCcG:              pf('coreIrCcG'),
      coreIrClG:              pf('coreIrClG'),
      coreIrCcCl:             pf('coreIrCcCl'),
      /* General */
      performedById:          fd.get('performedById') || null,
      notes:                  fd.get('notes') || null,
    };
  }

  /* ── Delete ───────────────────────────────────────────────────────── */
  function confirmDelete(id) {
    if (!canEditLogs()) { toast('Permission denied', 'error'); return; }
    const r = VL.find(id);
    if (!r || Auth.refuseDelete(r)) return;
    Modal.confirmDanger('Delete Log Entry', `Delete ${typeMeta(r.processType).label} log entry?`, () => {
      VL.delete(id, Auth.currentUser().id);
      toast('Log deleted', 'danger');
      render(r.transformerId);
    });
  }

  /* ── Public API ──────────────────────────────────────────────────── */
  return {
    render,
    openAdd,
    openAddGated,
    _proceedWithOverride,
    openEdit,
    openDetail,
    openResultOverride,
    submitResultOverride,
    confirmDelete,
    applyFilter,
    checkVacuumPrerequisites,
  };
})();
