/**
 * views/protectionsettings.js — Protection Settings Register
 *
 * Documents all transformer protection relay settings as applied and tested.
 * Critical for commissioning sign-off. Each record is one complete protection
 * register for a transformer at a given date (versioned, living document).
 *
 * Standards: IEC 60255, IEEE C37.90, IEC 60076-5
 *
 * Table: protectionSettings
 * Fields: id, regCode, transformerId, workOrderId, revisionNo,
 *         relayMake, relayModel, relaySerialNo, firmwareVersion,
 *         datePrepared, preparedById, reviewedById, approvedById,
 *         reviewedDate, approvedDate, status,
 *         -- 87T Differential --
 *         ctRatioHV, ctRatioLV, turnsRatio, iNomA,
 *         iDiffMinPct, slope1Pct, slope2Pct, ibp1Pu, ibp2Pu,
 *         inrush2ndHarmPct, inrush5thHarmPct, iDiffHsPu, tripTimeMs,
 *         -- 87REF --
 *         refCtRatio, refPickupPct, refDelayMs, refRstabOhm,
 *         -- 50/51 OC --
 *         hvCtRatio, hvOcPickupA, hvTms, hvCurveType, hvCurveShape,
 *         hvInstPickupA, hvInstDelayMs,
 *         lvCtRatio, lvOcPickupA, lvTms, lvCurveType, lvCurveShape,
 *         lvInstPickupA, lvInstDelayMs,
 *         -- Temperature / Alarms --
 *         otiAlarmC, otiTripC, wtiAlarmC, wtiTripC,
 *         buchholzGasSens, buchholzSurgeMps, prdTripKpa, oilLevelAlarmPct,
 *         -- Voltage & Frequency --
 *         ov59PickupPct, ov59DelayS,
 *         uv27PickupPct, uv27DelayS,
 *         of81oPickupHz, of81oDelayS,
 *         uf81uPickupHz, uf81uDelayS,
 *         notes, createdBy, createdAt, updatedAt
 */

const ViewProtectionSettings = globalThis.ViewProtectionSettings = (() => {

  /* ── Constants ───────────────────────────────────────────────────────── */

  const STATUSES = ['DRAFT', 'PENDING REVIEW', 'REVIEWED', 'APPROVED', 'SUPERSEDED'];

  const CURVE_TYPES  = ['IEC', 'IEEE'];
  const CURVE_SHAPES = ['Standard Inverse', 'Very Inverse', 'Extremely Inverse', 'Long Time Inverse'];

  /* ── Status badge ────────────────────────────────────────────────────── */
  function statusBadge(status) {
    const map = {
      'APPROVED':       '<span class="badge badge-green">APPROVED</span>',
      'PENDING REVIEW': '<span class="badge badge-yellow">PENDING REVIEW</span>',
      'DRAFT':          '<span class="badge badge-gray">DRAFT</span>',
      'SUPERSEDED':     '<span class="badge badge-purple">SUPERSEDED</span>',
    };
    return map[status] || `<span class="badge badge-gray">${status || '—'}</span>`;
  }

  function statusBannerClass(status) {
    if (status === 'APPROVED')       return 'success';
    if (status === 'PENDING REVIEW') return 'warning';
    if (status === 'SUPERSEDED')     return '';
    return '';
  }

  /* ── ANSI function chip ──────────────────────────────────────────────── */
  function ansiChip(code) {
    return `<span class="chip csp-style-289687029b">${code}</span>`;
  }

  /* ── Spec row helper: two-column spec-grid table row ─────────────────── */
  function specRow(label, value) {
    return `<tr>
      <td class="spec-label csp-style-fd3867848e">${label}</td>
      <td class="spec-value">${value != null && value !== '' && value !== null ? value : '—'}</td>
    </tr>`;
  }

  /* ── Next register code ──────────────────────────────────────────────── */
  function nextRegCode() {
    const all  = DB.all('protectionSettings');
    const nums = all
      .map(r => parseInt((r.regCode || '').replace('PS-', ''), 10))
      .filter(n => !isNaN(n));
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return 'PS-' + String(next).padStart(4, '0');
  }

  /* ── Count active protection functions in a record ───────────────────── */
  function countFunctions(rec) {
    let n = 0;
    if (rec.iDiffMinPct != null) n++;
    if (rec.refPickupPct != null) n++;
    if (rec.hvOcPickupA != null || rec.lvOcPickupA != null) n++;
    if (rec.otiAlarmC != null || rec.wtiAlarmC != null) n++;
    if (rec.ov59PickupPct != null || rec.uv27PickupPct != null) n++;
    if (rec.of81oPickupHz != null || rec.uf81uPickupHz != null) n++;
    return n;
  }

  /* ── User name helper ────────────────────────────────────────────────── */
  function userName(id) {
    if (!id) return '—';
    const u = DB.find('users', id);
    return u ? u.fullName : id;
  }

  /* ═══════════════════════════════════════════════════════════════════════
     LIST VIEW  /protectionsettings
  ═══════════════════════════════════════════════════════════════════════ */
  function renderList() {
    setBreadcrumb([{ label: 'Protection Settings Register' }]);

    const all = DB.all('protectionSettings').sort((a, b) =>
      (b.datePrepared || b.createdAt || '').localeCompare(a.datePrepared || a.createdAt || ''));

    const transformers = DB.all('transformers');
    const tfMap = {};
    transformers.forEach(t => { tfMap[t.id] = t; });

    const total    = all.length;
    const approved = all.filter(r => r.status === 'APPROVED').length;
    const pending  = all.filter(r => r.status === 'PENDING REVIEW').length;
    const supersed = all.filter(r => r.status === 'SUPERSEDED').length;

    // Filter state
    const filterTf     = document.getElementById('ps-tf-filter')?.value     || '';
    const filterStatus = document.getElementById('ps-status-filter')?.value || '';

    let records = all;
    if (filterTf)     records = records.filter(r => r.transformerId === filterTf);
    if (filterStatus) records = records.filter(r => r.status        === filterStatus);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Protection Settings Register</div>
          <div class="page-sub">IEC 60255 / IEEE C37.90 / IEC 60076-5</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.openNewRegister()`}">+ New Settings Register</button>
        </div>
      </div>

      <!-- Stats -->
      <div class="csp-style-e8d4b62ed0">
        <div class="card csp-style-860db85bee">
          <div class="csp-style-193ca8b767">${total}</div>
          <div class="text-sm csp-style-eee182bf80">Total Registers</div>
        </div>
        <div class="card csp-style-75366476fe">
          <div class="csp-style-2bbd138add">${approved}</div>
          <div class="text-sm csp-style-eee182bf80">APPROVED</div>
        </div>
        <div class="card csp-style-a6496770ab">
          <div class="csp-style-32271bd839">${pending}</div>
          <div class="text-sm csp-style-eee182bf80">PENDING REVIEW</div>
        </div>
        <div class="card csp-style-4fa8679fd5">
          <div class="csp-style-7adbf15fd0">${supersed}</div>
          <div class="text-sm csp-style-eee182bf80">SUPERSEDED</div>
        </div>
      </div>

      <!-- Filters -->
      <div class="filter-bar csp-style-7f2e200ecc">
        <div class="form-group csp-style-e873c51be7">
          <label class="csp-style-f63147b2ed" for="ps-tf-filter">Transformer</label>
          <select id="ps-tf-filter" data-csp-onchange="${sealDelegatedAction`ViewProtectionSettings.applyFilters()`}">
            <option value="">All Transformers</option>
            ${transformers.map(t => `<option value="${t.id}" ${filterTf===t.id?'selected':''}>${t.tagNumber}</option>`).join('')}
          </select>
        </div>
        <div class="form-group csp-style-ee8e482c82">
          <label class="csp-style-f63147b2ed" for="ps-status-filter">Status</label>
          <select id="ps-status-filter" data-csp-onchange="${sealDelegatedAction`ViewProtectionSettings.applyFilters()`}">
            <option value="">All Statuses</option>
            ${STATUSES.map(s => `<option value="${s}" ${filterStatus===s?'selected':''}>${s}</option>`).join('')}
          </select>
        </div>
        <button class="btn btn-sm csp-style-227f2db21f" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.clearFilters()`}">Clear</button>
      </div>

      <!-- Table -->
      <div class="card">
        <div class="card-header"><h3>Settings Registers (${records.length})</h3></div>
        ${records.length === 0
          ? `<div class="card-body"><div class="empty-state"><p>No protection settings registers found. Adjust filters or create a new register.</p></div></div>`
          : `<div class="table-wrap"><table class="table table-zebra">
              <thead><tr>
                <th>Rev</th>
                <th>Register No.</th>
                <th>Transformer</th>
                <th>Relay Make / Model</th>
                <th>Prepared By</th>
                <th>Approved By</th>
                <th>Approved Date</th>
                <th>Functions</th>
                <th>Status</th>
                <th>Actions</th>
              </tr></thead>
              <tbody>
                ${records.map(r => {
                  const t = tfMap[r.transformerId];
                  return `<tr>
                    <td class="font-medium"><span class="chip">${r.revisionNo || 'Rev.01'}</span></td>
                    <td class="font-medium">${r.regCode || '—'}</td>
                    <td class="text-sm">${t ? t.tagNumber : '—'}</td>
                    <td class="text-sm">${[r.relayMake, r.relayModel].filter(Boolean).join(' / ') || '—'}</td>
                    <td class="text-sm">${userName(r.preparedById)}</td>
                    <td class="text-sm">${userName(r.approvedById)}</td>
                    <td class="text-sm">${fmtDate(r.approvedDate)}</td>
                    <td><span class="chip">${countFunctions(r)} functions</span></td>
                    <td>${statusBadge(r.status)}</td>
                    <td>
                      <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/protectionsettings/${r.id}')`}">View</button>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table></div>`}
      </div>

      <!-- IEC 60255 Reference Banner -->
      <div class="card mt-4">
        <div class="card-header"><h3>IEC 60255 / IEC 60076-5 Quick Reference</h3></div>
        <div class="card-body">
          <div class="csp-style-c80b5f1321">
            <div class="info-banner">
              ${ansiChip('87T')} Differential: Response time &lt; 20 ms per IEC 60255-151.
              Typical I_diff_min = 0.20–0.30 pu, Slope 1 = 25–40%, Slope 2 = 60–80%.
            </div>
            <div class="info-banner">
              ${ansiChip('87REF')} Restricted Earth Fault: High-impedance type, sensitivity 5–10% of CT rating.
              Stabilising resistance R_stab prevents maloperation on through-faults.
            </div>
            <div class="info-banner">
              ${ansiChip('50/51')} Overcurrent: IEC Standard Inverse:
              <code class="csp-style-a726b01e4d">t = 0.14 × TMS / ((I/Is)^0.02 − 1)</code>
            </div>
            <div class="info-banner">
              ${ansiChip('26/63')} Buchholz: Per IEC 60076-5, surge trip set at 0.9–1.5 m/s oil velocity.
              Gas alarm should be set for minor faults and partial discharge detection.
            </div>
          </div>
        </div>
      </div>
    `);
  }

  function applyFilters() {
    renderList();
  }

  function clearFilters() {
    const tf = document.getElementById('ps-tf-filter');
    const st = document.getElementById('ps-status-filter');
    if (tf) tf.value = '';
    if (st) st.value = '';
    renderList();
  }

  /* ═══════════════════════════════════════════════════════════════════════
     DETAIL VIEW  /protectionsettings/:id
  ═══════════════════════════════════════════════════════════════════════ */
  function renderDetail(params) {
    const id = params && params.id;
    const rec = id ? DB.find('protectionSettings', id) : null;
    if (!rec) {
      toast('Protection settings register not found', 'danger');
      Router.navigate('/protectionsettings');
      return;
    }

    const transformer = DB.find('transformers', rec.transformerId);
    const tfName = transformer ? transformer.tagNumber : '—';

    setBreadcrumb([
      { label: 'Protection Settings Register', href: '/protectionsettings' },
      { label: rec.regCode || 'Register' },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">${rec.regCode || 'Protection Settings'} — ${rec.revisionNo || 'Rev.01'}</div>
          <div class="page-sub">${tfName} · Prepared ${fmtDate(rec.datePrepared)}</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`window.print()`}">Print Register</button>
          ${(Auth.canDo('manageProjects') || Auth.can(['QA_INSPECTOR']) || Auth.created(rec)) && nextStatuses(rec).length ? `
            <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.openApproveModal('${rec.id}')`}">Update Status</button>
          ` : ''}
        </div>
      </div>

      <!-- Header spec grid -->
      <div class="card mb-4">
        <div class="card-body">
          <div class="spec-grid">
            <div class="spec-label">Transformer</div><div class="spec-value">${tfName}</div>
            <div class="spec-label">Register No.</div><div class="spec-value">${rec.regCode || '—'}</div>
            <div class="spec-label">Revision</div><div class="spec-value"><span class="chip">${rec.revisionNo || 'Rev.01'}</span></div>
            <div class="spec-label">Relay Make</div><div class="spec-value">${rec.relayMake || '—'}</div>
            <div class="spec-label">Relay Model</div><div class="spec-value">${rec.relayModel || '—'}</div>
            <div class="spec-label">Relay Serial No.</div><div class="spec-value">${rec.relaySerialNo || '—'}</div>
            <div class="spec-label">Firmware Version</div><div class="spec-value">${rec.firmwareVersion || '—'}</div>
            <div class="spec-label">Date Prepared</div><div class="spec-value">${fmtDate(rec.datePrepared)}</div>
            <div class="spec-label">Prepared By</div><div class="spec-value">${userName(rec.preparedById)}</div>
            <div class="spec-label">Reviewed By</div><div class="spec-value">${userName(rec.reviewedById)}</div>
            <div class="spec-label">Approved By</div><div class="spec-value">${userName(rec.approvedById)}</div>
            <div class="spec-label">Approved Date</div><div class="spec-value">${fmtDate(rec.approvedDate)}</div>
          </div>
        </div>
      </div>

      <!-- Status banner -->
      <div class="info-banner ${statusBannerClass(rec.status)} csp-style-017ce20e46">
        Register Status: ${statusBadge(rec.status)}
        ${rec.status === 'APPROVED' ? ' — Settings approved for commissioning use.' : ''}
        ${rec.status === 'PENDING REVIEW' ? ' — Awaiting engineering review and approval.' : ''}
        ${rec.status === 'SUPERSEDED' ? ' — This register has been superseded by a newer revision.' : ''}
      </div>

      <!-- Tabs -->
      <div class="tabs" id="ps-tabs">
        <button class="tab-btn active" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.switchTab('diff',this)`}">87T — Differential</button>
        <button class="tab-btn" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.switchTab('ref',this)`}">REF / Earth Fault</button>
        <button class="tab-btn" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.switchTab('oc',this)`}">Overcurrent (50/51)</button>
        <button class="tab-btn" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.switchTab('temp',this)`}">Temperature / Alarms</button>
        <button class="tab-btn" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.switchTab('vf',this)`}">Voltage &amp; Frequency</button>
        <button class="tab-btn" data-csp-onclick="${sealDelegatedAction`ViewProtectionSettings.switchTab('approval',this)`}">Approval Trail</button>
      </div>

      <!-- Tab 1: 87T Differential -->
      <div class="tab-panel active" id="ps-tab-diff">
        <div class="card">
          <div class="card-header">
            <h3>${ansiChip('87T')} Transformer Differential Protection</h3>
            <span class="chip">IEC 60255-151</span>
          </div>
          <div class="info-banner csp-style-f096f33d35">
            IEC 60255-151: Differential protection response time &lt; 20 ms. Inrush restraint via 2nd harmonic blocking (typical 15–20%).
            High-set unrestrained element bypasses harmonic restraint for severe internal faults.
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th class="csp-style-aa550ac6a0">Setting Parameter</th><th>Value</th></tr></thead>
              <tbody>
                ${specRow('CT Ratio — HV Side', rec.ctRatioHV)}
                ${specRow('CT Ratio — LV Side', rec.ctRatioLV)}
                ${specRow('Turns Ratio (from transformer nameplate)', rec.turnsRatio)}
                ${specRow('Nominal Restraint Current I_nom (A)', rec.iNomA != null ? rec.iNomA + ' A' : null)}
                ${specRow('Minimum Differential Pickup I_diff_min (% of I_nom) [typical 0.20–0.30]', rec.iDiffMinPct != null ? rec.iDiffMinPct + '%' : null)}
                ${specRow('Slope 1 — Characteristic Slope (%) [typical 25–40%]', rec.slope1Pct != null ? rec.slope1Pct + '%' : null)}
                ${specRow('Slope 2 — High-load Slope (%) [typical 60–80%]', rec.slope2Pct != null ? rec.slope2Pct + '%' : null)}
                ${specRow('Break Point 1 I_bp1 (pu)', rec.ibp1Pu != null ? rec.ibp1Pu + ' pu' : null)}
                ${specRow('Break Point 2 I_bp2 (pu)', rec.ibp2Pu != null ? rec.ibp2Pu + ' pu' : null)}
                ${specRow('Inrush Restraint — 2nd Harmonic (%) [typical 15–20%]', rec.inrush2ndHarmPct != null ? rec.inrush2ndHarmPct + '%' : null)}
                ${specRow('Inrush Restraint — 5th Harmonic (%) [typical 35%]', rec.inrush5thHarmPct != null ? rec.inrush5thHarmPct + '%' : null)}
                ${specRow('High-set Instantaneous Pickup I_diff_hs (pu) [typical 8–10 pu]', rec.iDiffHsPu != null ? rec.iDiffHsPu + ' pu' : null)}
                ${specRow('Trip Time (ms) [typical < 20 ms]', rec.tripTimeMs != null ? rec.tripTimeMs + ' ms' : null)}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Tab 2: REF / Earth Fault -->
      <div class="tab-panel" id="ps-tab-ref">
        <div class="card">
          <div class="card-header">
            <h3>${ansiChip('87REF')} / ${ansiChip('64')} Restricted Earth Fault Protection</h3>
            <span class="chip">IEC 60255-87</span>
          </div>
          <div class="info-banner csp-style-f096f33d35">
            High-impedance REF: typical sensitivity 5–10% of CT rating. Stabilising resistance R_stab prevents
            maloperation for through-faults. Instantaneous or 20 ms time delay is typical.
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th class="csp-style-aa550ac6a0">Setting Parameter</th><th>Value</th></tr></thead>
              <tbody>
                ${specRow('CT Ratio', rec.refCtRatio)}
                ${specRow('Pickup Current (% of CT secondary) [typical 5–20%]', rec.refPickupPct != null ? rec.refPickupPct + '%' : null)}
                ${specRow('Time Delay (ms) [typical instantaneous or 20 ms]', rec.refDelayMs != null ? rec.refDelayMs + ' ms' : null)}
                ${specRow('Stabilising Resistance R_stab (Ω)', rec.refRstabOhm != null ? rec.refRstabOhm + ' Ω' : null)}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Tab 3: Overcurrent -->
      <div class="tab-panel" id="ps-tab-oc">
        <div class="card mb-3">
          <div class="card-header">
            <h3>${ansiChip('51')} / ${ansiChip('50')} Overcurrent Protection — HV Side</h3>
          </div>
          <div class="info-banner csp-style-f096f33d35">
            IEC Standard Inverse: <code>t = 0.14 × TMS / ((I/Is)^0.02 − 1)</code> &nbsp;|&nbsp;
            Very Inverse: <code>t = 13.5 × TMS / ((I/Is) − 1)</code> &nbsp;|&nbsp;
            Extremely Inverse: <code>t = 80 × TMS / ((I/Is)² − 1)</code>
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th class="csp-style-aa550ac6a0">Setting Parameter</th><th>Value</th></tr></thead>
              <tbody>
                ${specRow('CT Ratio — HV Side', rec.hvCtRatio)}
                ${specRow('Phase OC Pickup Current Is (A)', rec.hvOcPickupA != null ? rec.hvOcPickupA + ' A' : null)}
                ${specRow('Time Multiplier Setting (TMS)', rec.hvTms)}
                ${specRow('Curve Type (IEC / IEEE)', rec.hvCurveType)}
                ${specRow('Curve Shape', rec.hvCurveShape)}
                ${specRow('Instantaneous Pickup (A)', rec.hvInstPickupA != null ? rec.hvInstPickupA + ' A' : null)}
                ${specRow('Instantaneous Delay (ms)', rec.hvInstDelayMs != null ? rec.hvInstDelayMs + ' ms' : null)}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <div class="card-header">
            <h3>${ansiChip('51')} / ${ansiChip('50')} Overcurrent Protection — LV Side</h3>
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th class="csp-style-aa550ac6a0">Setting Parameter</th><th>Value</th></tr></thead>
              <tbody>
                ${specRow('CT Ratio — LV Side', rec.lvCtRatio)}
                ${specRow('Phase OC Pickup Current Is (A)', rec.lvOcPickupA != null ? rec.lvOcPickupA + ' A' : null)}
                ${specRow('Time Multiplier Setting (TMS)', rec.lvTms)}
                ${specRow('Curve Type (IEC / IEEE)', rec.lvCurveType)}
                ${specRow('Curve Shape', rec.lvCurveShape)}
                ${specRow('Instantaneous Pickup (A)', rec.lvInstPickupA != null ? rec.lvInstPickupA + ' A' : null)}
                ${specRow('Instantaneous Delay (ms)', rec.lvInstDelayMs != null ? rec.lvInstDelayMs + ' ms' : null)}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Tab 4: Temperature / Alarms -->
      <div class="tab-panel" id="ps-tab-temp">
        <div class="card mb-3">
          <div class="card-header">
            <h3>${ansiChip('26OTI')} Oil Temperature Indicator &amp; ${ansiChip('26WTI')} Winding Temperature Indicator</h3>
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th class="csp-style-aa550ac6a0">Setting Parameter</th><th>Value</th></tr></thead>
              <tbody>
                ${specRow(ansiChip('26OTI') + ' Oil Temp Alarm (°C) [typical 85°C]', rec.otiAlarmC != null ? rec.otiAlarmC + '°C' : null)}
                ${specRow(ansiChip('26OTI') + ' Oil Temp Trip (°C) [typical 95°C]', rec.otiTripC != null ? rec.otiTripC + '°C' : null)}
                ${specRow(ansiChip('26WTI') + ' Winding Temp Alarm (°C) [typical 100°C]', rec.wtiAlarmC != null ? rec.wtiAlarmC + '°C' : null)}
                ${specRow(ansiChip('26WTI') + ' Winding Temp Trip (°C) [typical 115°C]', rec.wtiTripC != null ? rec.wtiTripC + '°C' : null)}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card mb-3">
          <div class="card-header">
            <h3>${ansiChip('26')} / ${ansiChip('63')} Buchholz Relay &amp; ${ansiChip('63PRD')} Pressure Relief Device</h3>
          </div>
          <div class="info-banner csp-style-f096f33d35">
            Per IEC 60076-5: Buchholz surge trip velocity typically set at 0.9–1.5 m/s oil flow.
            Gas alarm detects minor faults and partial discharge.
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th class="csp-style-aa550ac6a0">Setting Parameter</th><th>Value</th></tr></thead>
              <tbody>
                ${specRow(ansiChip('63') + ' Buchholz Gas Alarm Sensitivity', rec.buchholzGasSens)}
                ${specRow(ansiChip('63') + ' Buchholz Surge Trip Velocity (m/s) [typical 0.9–1.5 m/s]', rec.buchholzSurgeMps != null ? rec.buchholzSurgeMps + ' m/s' : null)}
                ${specRow(ansiChip('63PRD') + ' Pressure Relief Device Trip Pressure (kPa) [typical 50–80 kPa]', rec.prdTripKpa != null ? rec.prdTripKpa + ' kPa' : null)}
                ${specRow(ansiChip('71') + ' Oil Level Alarm (% of conservator)', rec.oilLevelAlarmPct != null ? rec.oilLevelAlarmPct + '%' : null)}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Tab 5: Voltage & Frequency -->
      <div class="tab-panel" id="ps-tab-vf">
        <div class="card mb-3">
          <div class="card-header">
            <h3>${ansiChip('59')} Overvoltage &amp; ${ansiChip('27')} Undervoltage Protection</h3>
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th class="csp-style-aa550ac6a0">Setting Parameter</th><th>Value</th></tr></thead>
              <tbody>
                ${specRow(ansiChip('59') + ' Overvoltage Pickup (% Un)', rec.ov59PickupPct != null ? rec.ov59PickupPct + '% Un' : null)}
                ${specRow(ansiChip('59') + ' Overvoltage Time Delay (s)', rec.ov59DelayS != null ? rec.ov59DelayS + ' s' : null)}
                ${specRow(ansiChip('27') + ' Undervoltage Pickup (% Un)', rec.uv27PickupPct != null ? rec.uv27PickupPct + '% Un' : null)}
                ${specRow(ansiChip('27') + ' Undervoltage Time Delay (s)', rec.uv27DelayS != null ? rec.uv27DelayS + ' s' : null)}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <div class="card-header">
            <h3>${ansiChip('81O')} Over-frequency &amp; ${ansiChip('81U')} Under-frequency Protection</h3>
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th class="csp-style-aa550ac6a0">Setting Parameter</th><th>Value</th></tr></thead>
              <tbody>
                ${specRow(ansiChip('81O') + ' Over-frequency Pickup (Hz)', rec.of81oPickupHz != null ? rec.of81oPickupHz + ' Hz' : null)}
                ${specRow(ansiChip('81O') + ' Over-frequency Time Delay (s)', rec.of81oDelayS != null ? rec.of81oDelayS + ' s' : null)}
                ${specRow(ansiChip('81U') + ' Under-frequency Pickup (Hz)', rec.uf81uPickupHz != null ? rec.uf81uPickupHz + ' Hz' : null)}
                ${specRow(ansiChip('81U') + ' Under-frequency Time Delay (s)', rec.uf81uDelayS != null ? rec.uf81uDelayS + ' s' : null)}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Tab 6: Approval Trail -->
      <div class="tab-panel" id="ps-tab-approval">
        <div class="card">
          <div class="card-header"><h3>Approval Trail</h3></div>
          <div class="card-body">
            <div class="spec-grid csp-style-3ffdc92604">
              <div class="spec-label">Current Status</div>
              <div class="spec-value">${statusBadge(rec.status)}</div>
              <div class="spec-label">Revision Number</div>
              <div class="spec-value">${rec.revisionNo || 'Rev.01'}</div>
            </div>

            <!-- Timeline -->
            <div class="csp-style-455bf20bb9">
              <div>
                <div class="csp-style-ed6db4dff7">Prepared</div>
                <div class="text-sm csp-style-31d6430e09">${userName(rec.preparedById)}</div>
                <div class="text-sm csp-style-eee182bf80">${fmtDate(rec.datePrepared)}</div>
              </div>
              <div>
                <div class="csp-style-ed6db4dff7">Reviewed</div>
                <div class="text-sm csp-style-31d6430e09">${rec.reviewedById ? userName(rec.reviewedById) : 'Not yet reviewed'}</div>
                <div class="text-sm csp-style-eee182bf80">${fmtDate(rec.reviewedDate)}</div>
              </div>
              <div>
                <div class="csp-style-ed6db4dff7">Approved</div>
                <div class="text-sm csp-style-31d6430e09">${rec.approvedById ? userName(rec.approvedById) : 'Not yet approved'}</div>
                <div class="text-sm csp-style-eee182bf80">${fmtDate(rec.approvedDate)}</div>
              </div>
            </div>

            ${rec.notes ? `<div class="alert mt-4">${esc(rec.notes)}</div>` : ''}
          </div>
        </div>
      </div>
    `);
  }

  /* ── Tab switch ──────────────────────────────────────────────────────── */
  function switchTab(name, btn) {
    const panels = ['diff', 'ref', 'oc', 'temp', 'vf', 'approval'];
    panels.forEach(p => {
      const el = document.getElementById('ps-tab-' + p);
      if (el) el.classList.remove('active');
    });
    document.querySelectorAll('#ps-tabs .tab-btn').forEach(b => b.classList.remove('active'));
    const target = document.getElementById('ps-tab-' + name);
    if (target) target.classList.add('active');
    if (btn) btn.classList.add('active');
  }

  /* ═══════════════════════════════════════════════════════════════════════
     NEW SETTINGS REGISTER MODAL
  ═══════════════════════════════════════════════════════════════════════ */
  function openNewRegister(presetTfId) {
    const transformers = DB.all('transformers');
    const workOrders   = DB.all('workOrders');
    const users        = DB.all('users');
    const today        = new Date().toISOString().slice(0, 10);
    const newCode      = nextRegCode();
    const cu           = Auth.currentUser();

    Modal.open('New Protection Settings Register', `
      <form id="ps-form" data-csp-onsubmit="${sealDelegatedAction`ViewProtectionSettings.submitRegister(event)`}">

        <!-- Common header -->
        <div class="section-heading">Register Header</div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group">
            <label for="protectionsettings-transformerId-1">Transformer *</label>
            <select name="transformerId" required data-csp-onchange="${sealDelegatedAction`ViewProtectionSettings.loadWOs(this.value)`}" id="protectionsettings-transformerId-1">
              <option value="">Select transformer</option>
              ${transformers.map(t => `<option value="${t.id}" ${t.id===presetTfId?'selected':''}>${t.tagNumber}${t.serialNumber?' — '+t.serialNumber:''}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="ps-wo-select">Work Order</label>
            <select name="workOrderId" id="ps-wo-select">
              <option value="">— None —</option>
              ${workOrders.map(w => `<option value="${w.id}">${w.workOrderCode || w.id}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="protectionsettings-revisionNo-2">Revision Number</label>
            <input name="revisionNo" type="text" value="Rev.01" placeholder="e.g. Rev.01" id="protectionsettings-revisionNo-2">
          </div>
          <div class="form-group">
            <label for="protectionsettings-regCode-3">Register Number</label>
            <input name="regCode" type="text" value="${newCode}" id="protectionsettings-regCode-3">
          </div>
          <div class="form-group">
            <label for="protectionsettings-relayMake-4">Relay Make</label>
            <input name="relayMake" type="text" placeholder="e.g. ABB / Siemens / SEL / GE" id="protectionsettings-relayMake-4">
          </div>
          <div class="form-group">
            <label for="protectionsettings-relayModel-5">Relay Model</label>
            <input name="relayModel" type="text" placeholder="e.g. RET670 / 7UT86" id="protectionsettings-relayModel-5">
          </div>
          <div class="form-group">
            <label for="protectionsettings-relaySerialNo-6">Relay Serial No.</label>
            <input name="relaySerialNo" type="text" id="protectionsettings-relaySerialNo-6">
          </div>
          <div class="form-group">
            <label for="protectionsettings-firmwareVersion-7">Firmware Version</label>
            <input name="firmwareVersion" type="text" placeholder="e.g. 2.3.0" id="protectionsettings-firmwareVersion-7">
          </div>
          <div class="form-group">
            <label for="protectionsettings-datePrepared-8">Date Prepared</label>
            <input name="datePrepared" type="date" value="${today}" id="protectionsettings-datePrepared-8">
          </div>
          <div class="form-group">
            <label for="protectionsettings-preparedById-9">Prepared By</label>
            <input name="preparedById" id="protectionsettings-preparedById-9" type="hidden" value="${cu.id}">
            <div>${esc(cu.fullName)}</div>
          </div>
          <div class="form-group">
            <label for="protectionsettings-status-10">Status</label>
            <select name="status" id="protectionsettings-status-10">
              ${['DRAFT', 'PENDING REVIEW'].map(s => `<option value="${s}" ${s==='DRAFT'?'selected':''}>${s}</option>`).join('')}
            </select>
          </div>
        </div>

        <!-- 87T Differential -->
        <div class="section-heading csp-style-2239d6d55d">${ansiChip('87T')} Transformer Differential Protection <span class="chip csp-style-652db75ef3">IEC 60255-151</span></div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group">
            <label for="protectionsettings-ctRatioHV-11">CT Ratio — HV Side</label>
            <input name="ctRatioHV" type="text" placeholder="e.g. 600/1" id="protectionsettings-ctRatioHV-11">
          </div>
          <div class="form-group">
            <label for="protectionsettings-ctRatioLV-12">CT Ratio — LV Side</label>
            <input name="ctRatioLV" type="text" placeholder="e.g. 3000/1" id="protectionsettings-ctRatioLV-12">
          </div>
          <div class="form-group">
            <label for="protectionsettings-turnsRatio-13">Turns Ratio</label>
            <input name="turnsRatio" type="text" placeholder="e.g. 5.0 (auto from nameplate)" id="protectionsettings-turnsRatio-13">
          </div>
          <div class="form-group">
            <label for="protectionsettings-iNomA-14">Nominal Restraint Current I_nom (A)</label>
            <input name="iNomA" type="number" step="any" min="0" placeholder="e.g. 1.0" id="protectionsettings-iNomA-14">
          </div>
          <div class="form-group">
            <label for="protectionsettings-iDiffMinPct-15">Min Pickup I_diff_min (% I_nom) <span class="chip csp-style-652db75ef3">typical 20–30%</span></label>
            <input name="iDiffMinPct" type="number" step="any" min="0" placeholder="e.g. 20" id="protectionsettings-iDiffMinPct-15">
          </div>
          <div class="form-group">
            <label for="protectionsettings-slope1Pct-16">Slope 1 (%) <span class="chip csp-style-652db75ef3">typical 25–40%</span></label>
            <input name="slope1Pct" type="number" step="any" min="0" placeholder="e.g. 30" id="protectionsettings-slope1Pct-16">
          </div>
          <div class="form-group">
            <label for="protectionsettings-slope2Pct-17">Slope 2 (%) <span class="chip csp-style-652db75ef3">typical 60–80%</span></label>
            <input name="slope2Pct" type="number" step="any" min="0" placeholder="e.g. 70" id="protectionsettings-slope2Pct-17">
          </div>
          <div class="form-group">
            <label for="protectionsettings-ibp1Pu-18">Break Point I_bp1 (pu)</label>
            <input name="ibp1Pu" type="number" step="any" min="0" placeholder="e.g. 1.0" id="protectionsettings-ibp1Pu-18">
          </div>
          <div class="form-group">
            <label for="protectionsettings-ibp2Pu-19">Break Point I_bp2 (pu)</label>
            <input name="ibp2Pu" type="number" step="any" min="0" placeholder="e.g. 2.5" id="protectionsettings-ibp2Pu-19">
          </div>
          <div class="form-group">
            <label for="protectionsettings-inrush2ndHarmPct-20">2nd Harmonic Restraint (%) <span class="chip csp-style-652db75ef3">typical 15–20%</span></label>
            <input name="inrush2ndHarmPct" type="number" step="any" min="0" placeholder="e.g. 15" id="protectionsettings-inrush2ndHarmPct-20">
          </div>
          <div class="form-group">
            <label for="protectionsettings-inrush5thHarmPct-21">5th Harmonic Restraint (%) <span class="chip csp-style-652db75ef3">typical 35%</span></label>
            <input name="inrush5thHarmPct" type="number" step="any" min="0" placeholder="e.g. 35" id="protectionsettings-inrush5thHarmPct-21">
          </div>
          <div class="form-group">
            <label for="protectionsettings-iDiffHsPu-22">High-set Pickup I_diff_hs (pu) <span class="chip csp-style-652db75ef3">typical 8–10 pu</span></label>
            <input name="iDiffHsPu" type="number" step="any" min="0" placeholder="e.g. 8" id="protectionsettings-iDiffHsPu-22">
          </div>
          <div class="form-group">
            <label for="protectionsettings-tripTimeMs-23">Trip Time (ms) <span class="chip csp-style-652db75ef3">&lt; 20 ms</span></label>
            <input name="tripTimeMs" type="number" step="any" min="0" placeholder="e.g. 15" id="protectionsettings-tripTimeMs-23">
          </div>
        </div>

        <!-- 87REF -->
        <div class="section-heading csp-style-2239d6d55d">${ansiChip('87REF')} / ${ansiChip('64')} Restricted Earth Fault</div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group">
            <label for="protectionsettings-refCtRatio-24">CT Ratio</label>
            <input name="refCtRatio" type="text" placeholder="e.g. 200/1" id="protectionsettings-refCtRatio-24">
          </div>
          <div class="form-group">
            <label for="protectionsettings-refPickupPct-25">Pickup Current (% CT secondary) <span class="chip csp-style-652db75ef3">typical 5–20%</span></label>
            <input name="refPickupPct" type="number" step="any" min="0" placeholder="e.g. 10" id="protectionsettings-refPickupPct-25">
          </div>
          <div class="form-group">
            <label for="protectionsettings-refDelayMs-26">Time Delay (ms) <span class="chip csp-style-652db75ef3">typically instantaneous or 20 ms</span></label>
            <input name="refDelayMs" type="number" step="any" min="0" placeholder="e.g. 0" id="protectionsettings-refDelayMs-26">
          </div>
          <div class="form-group">
            <label for="protectionsettings-refRstabOhm-27">Stabilising Resistance R_stab (Ω)</label>
            <input name="refRstabOhm" type="number" step="any" min="0" placeholder="e.g. 470" id="protectionsettings-refRstabOhm-27">
          </div>
        </div>

        <!-- 50/51 HV -->
        <div class="section-heading csp-style-2239d6d55d">${ansiChip('50')}/${ansiChip('51')} Overcurrent — HV Side</div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group">
            <label for="protectionsettings-hvCtRatio-28">CT Ratio — HV</label>
            <input name="hvCtRatio" type="text" placeholder="e.g. 600/1" id="protectionsettings-hvCtRatio-28">
          </div>
          <div class="form-group">
            <label for="protectionsettings-hvOcPickupA-29">Phase OC Pickup Is (A)</label>
            <input name="hvOcPickupA" type="number" step="any" min="0" placeholder="e.g. 0.8" id="protectionsettings-hvOcPickupA-29">
          </div>
          <div class="form-group">
            <label for="protectionsettings-hvTms-30">Time Multiplier Setting (TMS)</label>
            <input name="hvTms" type="number" step="any" min="0" placeholder="e.g. 0.2" id="protectionsettings-hvTms-30">
          </div>
          <div class="form-group">
            <label for="protectionsettings-hvCurveType-31">Curve Type</label>
            <select name="hvCurveType" id="protectionsettings-hvCurveType-31">
              <option value="">—</option>
              ${CURVE_TYPES.map(c => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="protectionsettings-hvCurveShape-32">Curve Shape</label>
            <select name="hvCurveShape" id="protectionsettings-hvCurveShape-32">
              <option value="">—</option>
              ${CURVE_SHAPES.map(c => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="protectionsettings-hvInstPickupA-33">Instantaneous Pickup (A)</label>
            <input name="hvInstPickupA" type="number" step="any" min="0" placeholder="e.g. 5.0" id="protectionsettings-hvInstPickupA-33">
          </div>
          <div class="form-group">
            <label for="protectionsettings-hvInstDelayMs-34">Instantaneous Delay (ms)</label>
            <input name="hvInstDelayMs" type="number" step="any" min="0" placeholder="e.g. 0" id="protectionsettings-hvInstDelayMs-34">
          </div>
        </div>

        <!-- 50/51 LV -->
        <div class="section-heading csp-style-2239d6d55d">${ansiChip('50')}/${ansiChip('51')} Overcurrent — LV Side</div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group">
            <label for="protectionsettings-lvCtRatio-35">CT Ratio — LV</label>
            <input name="lvCtRatio" type="text" placeholder="e.g. 3000/1" id="protectionsettings-lvCtRatio-35">
          </div>
          <div class="form-group">
            <label for="protectionsettings-lvOcPickupA-36">Phase OC Pickup Is (A)</label>
            <input name="lvOcPickupA" type="number" step="any" min="0" placeholder="e.g. 0.8" id="protectionsettings-lvOcPickupA-36">
          </div>
          <div class="form-group">
            <label for="protectionsettings-lvTms-37">Time Multiplier Setting (TMS)</label>
            <input name="lvTms" type="number" step="any" min="0" placeholder="e.g. 0.15" id="protectionsettings-lvTms-37">
          </div>
          <div class="form-group">
            <label for="protectionsettings-lvCurveType-38">Curve Type</label>
            <select name="lvCurveType" id="protectionsettings-lvCurveType-38">
              <option value="">—</option>
              ${CURVE_TYPES.map(c => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="protectionsettings-lvCurveShape-39">Curve Shape</label>
            <select name="lvCurveShape" id="protectionsettings-lvCurveShape-39">
              <option value="">—</option>
              ${CURVE_SHAPES.map(c => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="protectionsettings-lvInstPickupA-40">Instantaneous Pickup (A)</label>
            <input name="lvInstPickupA" type="number" step="any" min="0" placeholder="e.g. 8.0" id="protectionsettings-lvInstPickupA-40">
          </div>
          <div class="form-group">
            <label for="protectionsettings-lvInstDelayMs-41">Instantaneous Delay (ms)</label>
            <input name="lvInstDelayMs" type="number" step="any" min="0" placeholder="e.g. 0" id="protectionsettings-lvInstDelayMs-41">
          </div>
        </div>

        <!-- Temperature / Alarms -->
        <div class="section-heading csp-style-2239d6d55d">${ansiChip('26WTI')} / ${ansiChip('26OTI')} Temperature &amp; Alarm Setpoints</div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group">
            <label for="protectionsettings-otiAlarmC-42">OTI Alarm (°C) <span class="chip csp-style-652db75ef3">typical 85°C</span></label>
            <input name="otiAlarmC" type="number" step="any" placeholder="85" id="protectionsettings-otiAlarmC-42">
          </div>
          <div class="form-group">
            <label for="protectionsettings-otiTripC-43">OTI Trip (°C) <span class="chip csp-style-652db75ef3">typical 95°C</span></label>
            <input name="otiTripC" type="number" step="any" placeholder="95" id="protectionsettings-otiTripC-43">
          </div>
          <div class="form-group">
            <label for="protectionsettings-wtiAlarmC-44">WTI Alarm (°C) <span class="chip csp-style-652db75ef3">typical 100°C</span></label>
            <input name="wtiAlarmC" type="number" step="any" placeholder="100" id="protectionsettings-wtiAlarmC-44">
          </div>
          <div class="form-group">
            <label for="protectionsettings-wtiTripC-45">WTI Trip (°C) <span class="chip csp-style-652db75ef3">typical 115°C</span></label>
            <input name="wtiTripC" type="number" step="any" placeholder="115" id="protectionsettings-wtiTripC-45">
          </div>
          <div class="form-group">
            <label for="protectionsettings-buchholzGasSens-46">Buchholz Gas Alarm Sensitivity</label>
            <input name="buchholzGasSens" type="text" placeholder="e.g. 50 cc gas accumulation" id="protectionsettings-buchholzGasSens-46">
          </div>
          <div class="form-group">
            <label for="protectionsettings-buchholzSurgeMps-47">Buchholz Surge Trip (m/s) <span class="chip csp-style-652db75ef3">typical 0.9–1.5 m/s</span></label>
            <input name="buchholzSurgeMps" type="number" step="any" min="0" placeholder="1.2" id="protectionsettings-buchholzSurgeMps-47">
          </div>
          <div class="form-group">
            <label for="protectionsettings-prdTripKpa-48">PRD Trip Pressure (kPa) <span class="chip csp-style-652db75ef3">typical 50–80 kPa</span></label>
            <input name="prdTripKpa" type="number" step="any" min="0" placeholder="60" id="protectionsettings-prdTripKpa-48">
          </div>
          <div class="form-group">
            <label for="protectionsettings-oilLevelAlarmPct-49">Oil Level Alarm (% of conservator)</label>
            <input name="oilLevelAlarmPct" type="number" step="any" min="0" placeholder="e.g. 20" id="protectionsettings-oilLevelAlarmPct-49">
          </div>
        </div>

        <!-- Voltage & Frequency -->
        <div class="section-heading csp-style-2239d6d55d">${ansiChip('59')} / ${ansiChip('27')} / ${ansiChip('81O')} / ${ansiChip('81U')} Voltage &amp; Frequency</div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group">
            <label for="protectionsettings-ov59PickupPct-50">${ansiChip('59')} Overvoltage Pickup (% Un)</label>
            <input name="ov59PickupPct" type="number" step="any" min="0" placeholder="e.g. 110" id="protectionsettings-ov59PickupPct-50">
          </div>
          <div class="form-group">
            <label for="protectionsettings-ov59DelayS-51">${ansiChip('59')} Overvoltage Delay (s)</label>
            <input name="ov59DelayS" type="number" step="any" min="0" placeholder="e.g. 1.0" id="protectionsettings-ov59DelayS-51">
          </div>
          <div class="form-group">
            <label for="protectionsettings-uv27PickupPct-52">${ansiChip('27')} Undervoltage Pickup (% Un)</label>
            <input name="uv27PickupPct" type="number" step="any" min="0" placeholder="e.g. 85" id="protectionsettings-uv27PickupPct-52">
          </div>
          <div class="form-group">
            <label for="protectionsettings-uv27DelayS-53">${ansiChip('27')} Undervoltage Delay (s)</label>
            <input name="uv27DelayS" type="number" step="any" min="0" placeholder="e.g. 3.0" id="protectionsettings-uv27DelayS-53">
          </div>
          <div class="form-group">
            <label for="protectionsettings-of81oPickupHz-54">${ansiChip('81O')} Over-frequency Pickup (Hz)</label>
            <input name="of81oPickupHz" type="number" step="any" min="0" placeholder="e.g. 51.5" id="protectionsettings-of81oPickupHz-54">
          </div>
          <div class="form-group">
            <label for="protectionsettings-of81oDelayS-55">${ansiChip('81O')} Over-frequency Delay (s)</label>
            <input name="of81oDelayS" type="number" step="any" min="0" placeholder="e.g. 0.5" id="protectionsettings-of81oDelayS-55">
          </div>
          <div class="form-group">
            <label for="protectionsettings-uf81uPickupHz-56">${ansiChip('81U')} Under-frequency Pickup (Hz)</label>
            <input name="uf81uPickupHz" type="number" step="any" min="0" placeholder="e.g. 47.5" id="protectionsettings-uf81uPickupHz-56">
          </div>
          <div class="form-group">
            <label for="protectionsettings-uf81uDelayS-57">${ansiChip('81U')} Under-frequency Delay (s)</label>
            <input name="uf81uDelayS" type="number" step="any" min="0" placeholder="e.g. 0.2" id="protectionsettings-uf81uDelayS-57">
          </div>
        </div>

        <!-- Notes -->
        <div class="section-heading csp-style-2239d6d55d">Notes</div>
        <div class="form-group">
          <label for="protectionsettings-notes-58">Notes / Deviations from Standard</label>
          <textarea name="notes" rows="3" placeholder="Any deviations from typical settings, special conditions, coordination notes…" id="protectionsettings-notes-58"></textarea>
        </div>

        <div class="form-actions csp-style-b700c0fc47">
          <button type="button" class="btn" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Register</button>
        </div>
      </form>
    `, 'xl');
  }

  /* ── Load work orders for transformer ───────────────────────────────── */
  function loadWOs(tfId) {
    const sel = document.getElementById('ps-wo-select');
    if (!sel) return;
    const wos = DB.filter('workOrders', w => w.transformerId === tfId);
    sel.innerHTML = '<option value="">— None —</option>' +
      wos.map(w => `<option value="${w.id}">${w.workOrderCode || w.id}</option>`).join('');
  }

  /* ── Submit new register ─────────────────────────────────────────────── */
  function submitRegister(e) {
    e.preventDefault();
    const fd  = new FormData(e.target);
    const get = k => fd.get(k) || null;
    const num = k => { const v = fd.get(k); return v && v !== '' ? parseFloat(v) : null; };
    const str = k => fd.get(k) && fd.get(k) !== '' ? fd.get(k) : null;

    const data = {
      regCode:          get('regCode') || nextRegCode(),
      transformerId:    get('transformerId'),
      workOrderId:      get('workOrderId'),
      revisionNo:       get('revisionNo') || 'Rev.01',
      relayMake:        get('relayMake'),
      relayModel:       get('relayModel'),
      relaySerialNo:    get('relaySerialNo'),
      firmwareVersion:  get('firmwareVersion'),
      datePrepared:     get('datePrepared'),
      preparedById:     get('preparedById'),
      status:           get('status') === 'PENDING REVIEW' ? 'PENDING REVIEW' : 'DRAFT',
      // 87T
      ctRatioHV:        str('ctRatioHV'),
      ctRatioLV:        str('ctRatioLV'),
      turnsRatio:       str('turnsRatio'),
      iNomA:            num('iNomA'),
      iDiffMinPct:      num('iDiffMinPct'),
      slope1Pct:        num('slope1Pct'),
      slope2Pct:        num('slope2Pct'),
      ibp1Pu:           num('ibp1Pu'),
      ibp2Pu:           num('ibp2Pu'),
      inrush2ndHarmPct: num('inrush2ndHarmPct'),
      inrush5thHarmPct: num('inrush5thHarmPct'),
      iDiffHsPu:        num('iDiffHsPu'),
      tripTimeMs:       num('tripTimeMs'),
      // 87REF
      refCtRatio:       str('refCtRatio'),
      refPickupPct:     num('refPickupPct'),
      refDelayMs:       num('refDelayMs'),
      refRstabOhm:      num('refRstabOhm'),
      // 50/51 HV
      hvCtRatio:        str('hvCtRatio'),
      hvOcPickupA:      num('hvOcPickupA'),
      hvTms:            num('hvTms'),
      hvCurveType:      str('hvCurveType'),
      hvCurveShape:     str('hvCurveShape'),
      hvInstPickupA:    num('hvInstPickupA'),
      hvInstDelayMs:    num('hvInstDelayMs'),
      // 50/51 LV
      lvCtRatio:        str('lvCtRatio'),
      lvOcPickupA:      num('lvOcPickupA'),
      lvTms:            num('lvTms'),
      lvCurveType:      str('lvCurveType'),
      lvCurveShape:     str('lvCurveShape'),
      lvInstPickupA:    num('lvInstPickupA'),
      lvInstDelayMs:    num('lvInstDelayMs'),
      // Temperature
      otiAlarmC:        num('otiAlarmC'),
      otiTripC:         num('otiTripC'),
      wtiAlarmC:        num('wtiAlarmC'),
      wtiTripC:         num('wtiTripC'),
      buchholzGasSens:  str('buchholzGasSens'),
      buchholzSurgeMps: num('buchholzSurgeMps'),
      prdTripKpa:       num('prdTripKpa'),
      oilLevelAlarmPct: num('oilLevelAlarmPct'),
      // Voltage & Frequency
      ov59PickupPct:    num('ov59PickupPct'),
      ov59DelayS:       num('ov59DelayS'),
      uv27PickupPct:    num('uv27PickupPct'),
      uv27DelayS:       num('uv27DelayS'),
      of81oPickupHz:    num('of81oPickupHz'),
      of81oDelayS:      num('of81oDelayS'),
      uf81uPickupHz:    num('uf81uPickupHz'),
      uf81uDelayS:      num('uf81uDelayS'),
      notes:            get('notes'),
      createdBy:        Auth.currentUser().id,
    };

    const nonNegKeys = ["iNomA","iDiffMinPct","slope1Pct","slope2Pct","ibp1Pu","ibp2Pu","inrush2ndHarmPct","inrush5thHarmPct","iDiffHsPu","tripTimeMs","refPickupPct","refDelayMs","refRstabOhm","hvOcPickupA","hvTms","hvInstPickupA","hvInstDelayMs","lvOcPickupA","lvTms","lvInstPickupA","lvInstDelayMs","buchholzSurgeMps","prdTripKpa","oilLevelAlarmPct","ov59PickupPct","ov59DelayS","uv27PickupPct","uv27DelayS","of81oPickupHz","of81oDelayS","uf81uPickupHz","uf81uDelayS"];
    if (nonNegKeys.some(k => data[k] != null && data[k] < 0)) { toast('Setpoints, delays, TMS and percentages cannot be negative', 'error'); return; }
    if (data.otiAlarmC != null && data.otiTripC != null && data.otiAlarmC >= data.otiTripC) { toast('OTI alarm must be below OTI trip', 'error'); return; }
    if (data.wtiAlarmC != null && data.wtiTripC != null && data.wtiAlarmC >= data.wtiTripC) { toast('WTI alarm must be below WTI trip', 'error'); return; }
    if (data.slope1Pct != null && data.slope2Pct != null && data.slope2Pct < data.slope1Pct) { toast('Slope 2 must not be less than Slope 1', 'error'); return; }
    if (data.ibp1Pu != null && data.ibp2Pu != null && data.ibp2Pu <= data.ibp1Pu) { toast('Break point 2 must be greater than break point 1', 'error'); return; }

    const saved = DB.insert('protectionSettings', data);
    DB.audit(Auth.currentUser().id, 'protectionSettings', saved.id, 'CREATE', null, data);

    Modal.close();
    toast(`Protection settings register ${data.regCode} saved`, 'success');
    Router.navigate('/protectionsettings/' + saved.id);
  }

  /* Next steps this user may take. Approval needs an Admin or Plant Head who did
     not prepare the register, and comes only after review. */
  function nextStatuses(rec) {
    const next = { DRAFT: ['PENDING REVIEW', 'SUPERSEDED'], 'PENDING REVIEW': ['DRAFT', 'REVIEWED', 'SUPERSEDED'], REVIEWED: ['PENDING REVIEW', 'APPROVED', 'SUPERSEDED'],
                   APPROVED: ['SUPERSEDED'] }[rec.status] || [];
    const canApprove = Auth.can(['ADMIN', 'PLANT_HEAD']) && !Auth.created(rec)
      && rec.preparedById !== Auth.currentUser()?.id;
    return next.filter(s => (s !== 'APPROVED' || (canApprove && rec.reviewedById !== Auth.currentUser()?.id))
      && (s !== 'REVIEWED' || (Auth.can(['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD', 'PROJECT_MANAGER', 'QA_INSPECTOR']) && !Auth.wrote(rec) && rec.preparedById !== Auth.currentUser()?.id)));
  }

  /* ── Approve / update status modal ──────────────────────────────────── */
  function openApproveModal(id) {
    const rec   = DB.find('protectionSettings', id);
    if (!rec) return;
    const next = nextStatuses(rec);
    if (!next.length) { toast('A superseded register cannot be changed', 'error'); return; }
    const today = new Date().toISOString().slice(0, 10);
    const final = rec.status === 'APPROVED';

    Modal.open('Update Register Status', `
      <form id="ps-approve-form" data-csp-onsubmit="${sealDelegatedAction`ViewProtectionSettings.submitApproval(event,'${id}')`}">
        <div class="form-group">
          <label for="protectionsettings-status-59">New Status *</label>
          <select name="status" required id="protectionsettings-status-59">
            ${(final ? next : [rec.status, ...next]).map(s => `<option value="${s}" ${rec.status===s?'selected':''}>${s}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Reviewed By</label>
          <div>${rec.reviewedById ? userName(rec.reviewedById) : 'Not yet reviewed'}</div>
        </div>
        ${next.includes('APPROVED') ? `<div class="form-group">
          <label for="protectionsettings-approvedDate-63">Approval Date</label>
          <input name="approvedDate" type="date" value="${today}" id="protectionsettings-approvedDate-63">
        </div>` : ''}
        <div class="form-actions">
          <button type="button" class="btn" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Update</button>
        </div>
      </form>
    `);
  }

  function submitApproval(e, id) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const prev = DB.find('protectionSettings', id);
    const status = fd.get('status');
    if (!nextStatuses(prev).includes(status)) { toast('Select an authorized next status', 'error'); return; }
    const patch = { status };
    if (status === 'REVIEWED') {
      patch.reviewedById = Auth.currentUser().id;
      patch.reviewedDate = new Date().toISOString().slice(0, 10);
    }
    if (prev.status === 'REVIEWED' && status === 'PENDING REVIEW') {
      patch.reviewedById = null;
      patch.reviewedDate = null;
    }
    if (status === 'APPROVED') {
      patch.approvedById = Auth.currentUser().id;
      patch.approvedDate = fd.get('approvedDate') || null;
      if (!patch.approvedDate) { toast('Approval Date is required', 'error'); return; }
    }
    DB.update('protectionSettings', id, patch);
    DB.audit(Auth.currentUser().id, 'protectionSettings', id, 'UPDATE', prev, patch);
    Modal.close();
    toast('Register status updated to ' + patch.status, 'success');
    renderDetail({ id });
  }

  /* ── Public render entry point ───────────────────────────────────────── */
  function render(params) {
    if (params && params.id) {
      renderDetail(params);
    } else {
      renderList();
    }
  }

  return {
    render,
    renderList,
    renderDetail,
    openNewRegister,
    submitRegister,
    openApproveModal,
    submitApproval,
    applyFilters,
    clearFilters,
    switchTab,
    loadWOs,
  };
})();

Router.register('/protectionsettings',     () => ViewProtectionSettings.render());
Router.register('/protectionsettings/:id', p  => ViewProtectionSettings.render(p));
