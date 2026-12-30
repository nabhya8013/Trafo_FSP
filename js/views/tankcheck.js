/**
 * tankcheck.js — Main Tank Inspection Checks
 * Covers: pre-unloading checks (OLTC, pressure, CFT-IR, dew point, shock recorder),
 *         post-placement checks, daily exposure records during erection.
 * Source: Service Software Development Rev 1 spec.
 */

const ViewTankCheck = globalThis.ViewTankCheck = (() => {

  const CHECK_TYPES = [
    { value: 'PRE_UNLOADING',       label: 'Pre-Unloading Check',        seq: 1 },
    { value: 'POST_PLACEMENT',      label: 'Post-Placement Check',       seq: 2 },
    { value: 'POST_COOLER',         label: 'Post-Cooler Assembly Check', seq: 3 },
    { value: 'DAILY_EXPOSURE',      label: 'Daily Exposure Record',      seq: 4 },
    { value: 'ACCESS_ROAD',         label: 'Access Road Inspection',     seq: 0 },
    { value: 'INTERNAL_INSPECTION', label: 'Internal Inspection — Active Part (IIC-001)', seq: 5 },
  ];

  /* ── Internal Inspection Checklist (R1 review, Section 08) ──────────
     Source: TRAFO-SITE-IIC-001 Rev 1.0 — Active-Part Internal Inspection
     During Final Site Assembly. Refs: IEC 60076-1, IEEE C57.93, CBIP Manual;
     OEM erection manual governs clearances, torques and exposure limits.
     Marking: OK = conforms · N/C = non-conforming (raise NCR, cross-ref in
     observations) · N/A = not applicable. */
  const IIC_SECTIONS = [
    { key: 'B', title: 'Permits and Safety Preparation', items: [
      ['B1',  'Permit to work (PTW) issued, displayed and valid for the activity.'],
      ['B2',  'Confined-space entry permit issued; entry supervisor and standby attendant assigned.'],
      ['B3',  'Transformer electrically isolated; HV / LV / neutral earthed; isolation verified and tagged.'],
      ['B4',  'Nitrogen blanket purged with dry-air flow, proven safe; oxygen 19.5–23.5 % verified by gas test.'],
      ['B5',  'Flammable / toxic gas test (LEL, CO, etc.) within safe limits; results logged.'],
      ['B6',  'Forced ventilation or supplied breathing air in place for the duration of entry.'],
      ['B7',  'Rescue plan, retrieval equipment and first-aid cover available at the manway.'],
      ['B8',  'Access platform / scaffold and fall-protection in place at the manway and turrets.'],
      ['B9',  'Adequate low-voltage / intrinsically safe lighting arranged inside the tank.'],
      ['B10', 'Personnel briefed (toolbox talk); PPE and clean cotton clothing worn; no loose items or jewellery.'],
    ]},
    { key: 'C', title: 'Environmental Control and Dry-Air Management', items: [
      ['C1', 'Continuous dry-air purge established before opening; dew point ≤ −40 °C (or per OEM) confirmed.'],
      ['C2', 'Ambient RH within limit to open (< 65 %, max < 75 % per OEM); no rain or fog.'],
      ['C3', 'Active-part / tank surface temperature at or above ambient to prevent condensation.'],
      ['C4', 'Internal dew point monitored and logged at 30–60 min intervals (use Daily Exposure Records).'],
      ['C5', 'Cumulative exposure time tracked against OEM limit; running clock maintained.'],
      ['C6', 'Means to suspend exposure and re-establish positive pressure available at all times.'],
    ]},
    { key: 'D', title: 'Active Part — Core and Clamping Structure', items: [
      ['D1', 'No displacement of the active part against transit reference / witness marks.'],
      ['D2', 'Core frames and clamping structure tight; through-bolts and locking devices secure.'],
      ['D3', 'No loose, buckled or displaced core laminations; step-lap joints intact.'],
      ['D4', 'Core earthing strap connected at a single point; earth link accessible and secure.'],
      ['D5', 'No evidence of overheating, discoloration or burnt paint on core or frames.'],
      ['D6', 'Tie-rods, pressure plates and end-frame insulation in position, correct pressure, no deformation.'],
      ['D7', 'No metallic swarf, burrs or bridging across core / frame insulation surfaces.'],
      ['D8', 'No fibrous or dirt particles on the top yoke (fine insulation wood, paper particles).'],
    ]},
    { key: 'E', title: 'Active Part — Windings and Insulation', items: [
      ['E1', 'No fibrous or dirt particles on the winding top plate (fine insulation wood, paper particles).'],
      ['E2', 'No axial or radial movement, tilting or telescoping of windings.'],
      ['E3', 'Axial pressure / clamping intact; pressure rings and packing blocks in place.'],
      ['E4', 'Radial spacers, axial sticks and key spacers correctly positioned, not dislodged.'],
      ['E5', 'End insulation, angle rings and barrier insulation undamaged, clean and dry.'],
      ['E6', 'No carbon tracking, partial-discharge marks, blistering or discoloration on insulation.'],
      ['E7', 'Cooling / oil ducts between windings and to the yoke clear and unobstructed.'],
      ['E8', 'No fibrous debris, paper fragments or foreign material lodged in the windings.'],
    ]},
    { key: 'F', title: 'Leads, Connections and Tap Leads', items: [
      ['F1', 'All winding-to-bushing and winding-to-tap leads secure; torque / index marks aligned.'],
      ['F2', 'Crimped / bolted joints sound; no signs of overheating or looseness.'],
      ['F3', 'Lead supports, cleats and insulating spacers in place; clearances to earth maintained.'],
      ['F4', 'Phase-to-phase and phase-to-earth clearances per drawing; no encroachment.'],
      ['F5', 'Tap leads correctly dressed and supported; no chafing against structure.'],
      ['F6', 'Flexible connections and braids intact; no broken strands.'],
      ['F7', 'Bushing draw-lead / draw-rod terminations accessible and correctly prepared.'],
    ]},
    { key: 'G', title: 'Tap Selector / DETC and Current Transformers', items: [
      ['G1', 'DETC contacts fully engaged at set position; position matches nameplate / order.'],
      ['G2', 'DETC operating shaft and detent function correctly over range (where accessible).'],
      ['G3', 'OLTC selector / barrel interface within the main tank free of damage and debris (if applicable).'],
      ['G4', 'OLTC diverter-to-main-tank leakage check: dry air 2–3 PSI applied to diverter chamber; pressure drop monitored.'],
      ['G5', 'Bushing / neutral CTs correctly oriented; polarity (P1–P2) per drawing.'],
      ['G6', 'CT secondary leads routed and supported; no secondary left open-circuited within the main tank.'],
      ['G7', 'CT rating / tap connections agree with the protection schedule.'],
    ]},
    { key: 'H', title: 'Tank Interior and Foreign Material Exclusion', items: [
      ['H1', 'Tank bottom free of metallic particles, swarf, debris, sludge and free water (magnet sweep done).'],
      ['H2', 'Internal paint / coating intact; no flaking into the tank.'],
      ['H3', 'Shunt / magnetic shields and tank-wall fittings secure and undamaged.'],
      ['H4', 'Internal piping, oil-flow guides and baffles secure and unobstructed.'],
      ['H5', 'FME register maintained; every tool entered is tethered and logged.'],
      ['H6', 'Tool-and-material reconciliation completed: items in = items out (HOLD POINT before closing).'],
      ['H7', 'Photographic record of the active part and tank interior taken.'],
    ]},
    { key: 'J', title: 'Closure and Reinstatement', items: [
      ['J1', 'Final FME reconciliation signed; no tools or materials left inside the tank.'],
      ['J2', 'Sealing surfaces cleaned; new manway / inspection-cover gaskets fitted.'],
      ['J3', 'Manway and inspection cover refitted and tightened to specified torque sequence.'],
      ['J4', 'Dry-air purge stopped only after closure; tank restored to positive pressure / vacuum-ready.'],
      ['J5', 'Exposure log closed; total exposure time within OEM limit confirmed.'],
      ['J6', 'All temporary lighting, ventilation and access equipment removed; permits closed out.'],
      ['J7', 'Unit handed over for leak test, vacuum treatment and oil filling.'],
    ]},
  ];

  const STATUS_MAP = {
    PASS: 'badge-green', FAIL: 'badge-red', PENDING: 'badge-yellow', OBSERVATION: 'badge-orange',
  };

  function typeMeta(v) { return CHECK_TYPES.find(t => t.value === v) || { label: v }; }

  function statusBadge(s) {
    return `<span class="badge ${STATUS_MAP[s] || 'badge-gray'}">${s}</span>`;
  }

  /* ── Domain helpers ─────────────────────────────────────────── */
  const TankChecks = {
    all()             { return DB.all('tankChecks').sort((a,b) => String(b.checkDate || '').localeCompare(String(a.checkDate || ''))); },
    find(id)          { return DB.find('tankChecks', id); },
    byTransformer(tid){ return DB.filter('tankChecks', c => c.transformerId === tid); },
    byWorkOrder(woid) { return DB.filter('tankChecks', c => c.workOrderId === woid); },
    create(data, actor){ const r = DB.insert('tankChecks', data); DB.audit(actor,'TankCheck',r.id,'CREATE',null,r); return r; },
    update(id,patch,actor){ const p=DB.find('tankChecks',id); const r=DB.update('tankChecks',id,patch); DB.audit(actor,'TankCheck',id,'UPDATE',p,r); return r; },
    delete(id,actor){ const p=DB.find('tankChecks',id); DB.audit(actor,'TankCheck',id,'DELETE',p,null); return DB.delete('tankChecks',id); },
  };

  /* ── Render main list ───────────────────────────────────────── */
  function render(transformerId) {
    if (transformerId) { renderForTransformer(transformerId); return; }
    renderPicker();
  }

  function renderPicker() {
    setBreadcrumb([{ label: 'Tank Checks' }]);
    const transformers = Transformers.all();
    const allChecks    = TankChecks.all();

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Tank Checks</h2>
          <div class="page-sub">Main tank inspections — pre-unloading, post-placement, daily exposure</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTankCheck.openAdd()`}">+ New Check</button>
        </div>
      </div>

      <!-- Summary cards -->
      <div class="stats-grid csp-style-561f378bf0">
        ${['PRE_UNLOADING','POST_PLACEMENT','POST_COOLER','DAILY_EXPOSURE'].map(type => {
          const cnt   = allChecks.filter(c => c.checkType === type).length;
          const fails = allChecks.filter(c => c.checkType === type && c.overallStatus === 'FAIL').length;
          const meta  = typeMeta(type);
          return `<div class="stat-card">
            <div class="stat-label">${meta.label}</div>
            <div class="stat-value">${cnt}</div>
            ${fails > 0 ? `<span class="badge badge-red">${fails} failed</span>` : `<span class="badge badge-green">All OK</span>`}
          </div>`;
        }).join('')}
      </div>

      <!-- Filter bar -->
      <div class="filter-bar">
        <input class="csp-style-5af557a50a" type="search" id="tc-search" placeholder="Search transformer tag or serial…"
          data-csp-oninput="${sealDelegatedAction`ViewTankCheck.applyFilter()`}">
        <select id="tc-type" data-csp-onchange="${sealDelegatedAction`ViewTankCheck.applyFilter()`}">
          <option value="">All Check Types</option>
          ${CHECK_TYPES.map(t => `<option value="${t.value}">${t.label}</option>`).join('')}
        </select>
        <select id="tc-status" data-csp-onchange="${sealDelegatedAction`ViewTankCheck.applyFilter()`}">
          <option value="">All Statuses</option>
          <option value="PASS">Pass</option>
          <option value="FAIL">Fail</option>
          <option value="OBSERVATION">Observation</option>
          <option value="PENDING">Pending</option>
        </select>
      </div>

      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr>
              <th>Date</th>
              <th>Transformer</th>
              <th>Check Type</th>
              <th>OLTC</th>
              <th>Pressure (kPa)</th>
              <th>CFT-IR (°C)</th>
              <th>Dew Point (°C)</th>
              <th>Shock Recorder</th>
              <th>Result</th>
              <th>Actions</th>
            </tr></thead>
            <tbody id="tc-tbody"></tbody>
          </table>
        </div>
        <div id="tc-pagination"></div>
      </div>
    `);
    applyFilter();
  }

  function applyFilter(resetPage = false) {
    if (resetPage) Paginator.resetPage('tankchecks');
    const q    = (document.getElementById('tc-search')?.value || '').toLowerCase();
    const type = document.getElementById('tc-type')?.value || '';
    const st   = document.getElementById('tc-status')?.value || '';

    let list = TankChecks.all();
    if (q) list = list.filter(c => {
      const t = Transformers.find(c.transformerId);
      return (t?.tagNumber||'').toLowerCase().includes(q) || (t?.serialNumber||'').toLowerCase().includes(q);
    });
    if (type) list = list.filter(c => c.checkType === type);
    if (st)   list = list.filter(c => c.overallStatus === st);
    list = list.sort((a,b) => String(b.checkDate || '').localeCompare(String(a.checkDate || '')));
    const page = Paginator.paginate(list, 'tankchecks', 20);

    const tbody = document.getElementById('tc-tbody');
    if (!tbody) return;

    if (page.items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="10"><div class="empty-state csp-style-ebb73b4e8a">
        <p class="csp-style-02a2d333e2">No tank checks recorded yet</p>
        <p class="text-sm text-gray-400 csp-style-4b4bfd433b">Click "New Check" to start recording</p>
      </div></td></tr>`;
    } else {
      tbody.innerHTML = page.items.map(c => {
        const t = Transformers.find(c.transformerId);
        return `<tr class="csp-style-3b6a3a65d8" data-csp-onclick="${sealDelegatedAction`ViewTankCheck.renderDetail('${c.id}')`}">
          <td class="text-sm">${fmtDate(c.checkDate)}</td>
          <td>
            <div class="font-medium csp-style-66fca6d96a">${t?.tagNumber || '—'}</div>
            <div class="text-xs text-gray-400">${t?.serialNumber || ''}</div>
          </td>
          <td><span class="badge badge-indigo csp-style-229fef1faa">${typeMeta(c.checkType).label}</span></td>
          <td class="text-sm">${c.oltcCondition || '—'}</td>
          <td class="text-sm">${c.pressureKPa != null ? c.pressureKPa + ' kPa' : '—'}</td>
          <td class="text-sm">${c.cftIrValue != null ? c.cftIrValue + '°C' : '—'}</td>
          <td class="text-sm">${c.dewPointCelsius != null ? c.dewPointCelsius + '°C' : '—'}</td>
          <td class="text-sm">${c.shockRecorderRemoved ? '<span class="badge badge-green">Removed</span>' : '<span class="badge badge-gray">—</span>'}</td>
          <td>${statusBadge(c.overallStatus || 'PENDING')}</td>
          <td data-csp-onclick="${sealDelegatedAction`event.stopPropagation()`}">
            <div class="table-action-cell">
              <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewTankCheck.renderDetail('${c.id}')`}">View</button>
              ${Auth.canDelete(c) ? `<button class="btn btn-ghost btn-icon btn-sm" data-csp-onclick="${sealDelegatedAction`ViewTankCheck.confirmDelete('${c.id}')`}" title="Delete">${iconTrash()}</button>` : ''}
            </div>
          </td>
        </tr>`;
      }).join('');
    }
    const pgEl = document.getElementById('tc-pagination');
    if (pgEl) pgEl.innerHTML = Paginator.renderBar(page, 'tankchecks');
  }

  /* ── Detail view ────────────────────────────────────────────── */
  function renderDetail(id) {
    const c = TankChecks.find(id);
    if (!c) { toast('Record not found','error'); return; }
    const t  = Transformers.find(c.transformerId);
    const wo = WorkOrders.find(c.workOrderId);
    const actor = Users.find(c.conductedById);

    setBreadcrumb([
      { label: 'Tank Checks', href: '/tank-checks' },
      { label: `${typeMeta(c.checkType).label} — ${t?.tagNumber || id}` },
    ]);

    const row = (label, value, html = false) =>
      `<div class="settings-row"><span class="text-muted">${label}</span><span>${html ? value : esc(value ?? '—')}</span></div>`;

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">${typeMeta(c.checkType).label}</h2>
          <div class="page-sub">${t ? `${t.tagNumber} · ${t.serialNumber}` : ''} · ${fmtDate(c.checkDate)}</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Router.navigate('/tank-checks')`}">← Back</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTankCheck.openEdit('${id}')`}">Edit</button>
        </div>
      </div>

      <div class="csp-style-338bb37dab">

        <!-- Core Measurements -->
        <div class="card">
          <h3 class="card-title">Measurements</h3>
          <div class="settings-info-list">
            ${row('OLTC Condition', c.oltcCondition)}
            ${row('Pressure', c.pressureKPa != null ? `${c.pressureKPa} kPa` : null)}
            ${row('CFT-IR Value', c.cftIrValue != null ? `${c.cftIrValue} °C` : null)}
            ${row('Dew Point', c.dewPointCelsius != null ? `${c.dewPointCelsius} °C` : null)}
            ${row('Oil BDV', c.oilBdvKV != null ? `${c.oilBdvKV} kV` : null)}
            ${row('Oil PPM (moisture)', c.oilPpmMoisture != null ? `${c.oilPpmMoisture} ppm` : null)}
          </div>
        </div>

        <!-- Shock Recorder & Status -->
        <div class="card">
          <h3 class="card-title">Shock Recorder & Result</h3>
          <div class="settings-info-list">
            ${row('Shock Recorder Removed', c.shockRecorderRemoved ? '✅ Yes' : '❌ No')}
            ${row('Shock Recorder Reading', c.shockRecorderReading)}
            ${row('Overall Status', statusBadge(esc(c.overallStatus || 'PENDING')), true)}
            ${row('Conducted By', actor?.fullName)}
            ${row('Work Order', wo ? `<span class="csp-style-66fca6d96a">${esc(wo.workOrderCode)}</span>` : '—', true)}
          </div>
        </div>

        <!-- Gas & Environment -->
        <div class="card">
          <h3 class="card-title">Gas & Environmental Readings</h3>
          <div class="settings-info-list">
            ${row('Gas Pressure', c.gasPressureKPa != null ? `${c.gasPressureKPa} kPa` : null)}
            ${row('Ambient Temperature', c.ambientTempC != null ? `${c.ambientTempC} °C` : null)}
            ${row('Relative Humidity', c.humidityPct != null ? `${c.humidityPct}%` : null)}
            ${row('Weather Condition', c.weatherCondition)}
          </div>
        </div>

        <!-- Notes & Observations -->
        <div class="card">
          <h3 class="card-title">Notes & Observations</h3>
          <div class="csp-style-45d2bbbf1c">
            ${c.observations ? `<p class="csp-style-3b50630a42">${esc(c.observations)}</p>` : `<p class="text-muted text-sm">No observations recorded</p>`}
            ${c.deviationNoted ? `<div class="alert alert-warning csp-style-8c40c9a553">⚠ Deviation noted: ${esc(c.deviationNoted)}</div>` : ''}
          </div>
        </div>

      </div>

      ${c.checkType === 'INTERNAL_INSPECTION' && c.iicResults ? `
        <div class="card csp-style-b700c0fc47">
          <h3 class="card-title">Internal Inspection Checklist — TRAFO-SITE-IIC-001</h3>
          <div class="csp-style-36f350d2f4">
            ${Object.values(c.iicResults).filter(x=>x.r==='OK').length} OK ·
            <span class="csp-style-c234e639b2">${Object.values(c.iicResults).filter(x=>x.r==='NC').length} N/C</span> ·
            ${Object.values(c.iicResults).filter(x=>x.r==='NA').length} N/A
            — Core-Frame IR: ${c.iicCoreFrameIrMOhm != null ? c.iicCoreFrameIrMOhm + ' MΩ' : '—'} ·
            Frame-Tank IR: ${c.iicFrameTankIrMOhm != null ? c.iicFrameTankIrMOhm + ' MΩ' : '—'} ·
            Core Earth Continuity: ${c.iicCoreEarthCont || '—'}
          </div>
          ${IIC_SECTIONS.map(sec => {
            const rows = sec.items.filter(([iid]) => c.iicResults[iid]);
            if (!rows.length) return '';
            return `<div class="csp-style-d43fed6797">${sec.key}. ${esc(sec.title)}</div>` +
              rows.map(([iid, text]) => {
                const res = c.iicResults[iid];
                const color = res.r === 'OK' ? 'var(--green-600)' : res.r === 'NC' ? 'var(--red-600)' : 'var(--gray-400)';
                return `<div class="csp-style-209647124a">
                  <span class="csp-style-a9016c2902">${iid}</span>
                  <span class="csp-style-97445a8d93">${text}</span>
                  <span data-csp-style="font-weight:700;color:${color};min-width:32px">${res.r === 'NC' ? 'N/C' : res.r === 'NA' ? 'N/A' : res.r}</span>
                  ${res.note ? `<span class="csp-style-c679543df5">${esc(res.note)}</span>` : ''}
                </div>`;
              }).join('');
          }).join('')}
        </div>` : ''}
    `);
  }

  /* ── Add / Edit modal ───────────────────────────────────────── */
  function openAdd(transformerId) {
    const transformers = Transformers.all();
    const workOrders   = WorkOrders.all();
    const users        = Users.all();

    Modal.open('Record Tank Check', `
      <div class="form-row">
        <div class="form-group">
          <label for="tc-f-transformer">Transformer *</label>
          <select id="tc-f-transformer" data-field="transformerId" data-csp-onchange="${sealDelegatedAction`ViewTankCheck._loadWOs(this.value)`}">
            <option value="">Select transformer…</option>
            ${transformers.map(t => `<option value="${esc(t.id)}" ${t.id===transformerId?'selected':''}>${esc(t.tagNumber)} — ${esc(t.serialNumber)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="tc-f-type">Check Type *</label>
          <select id="tc-f-type" data-field="checkType" data-csp-onchange="${sealDelegatedAction`ViewTankCheck._toggleIic()`}">
            ${CHECK_TYPES.map(t => `<option value="${t.value}">${t.label}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label for="tc-f-wo">Work Order</label>
          <select id="tc-f-wo" data-field="workOrderId">
            <option value="">Select work order…</option>
            ${workOrders.map(w => `<option value="${esc(w.id)}">${esc(w.workOrderCode)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="tc-f-date">Check Date *</label>
          <input type="date" id="tc-f-date" data-field="checkDate" value="${new Date().toISOString().slice(0,10)}">
        </div>
      </div>

      <div class="form-section-title">Measurements</div>
      <div class="form-row-3">
        <div class="form-group">
          <label for="tc-f-oltc">OLTC Condition</label>
          <select id="tc-f-oltc" data-field="oltcCondition">
            <option value="">Select…</option>
            <option>OK</option><option>Leak Observed</option><option>Damaged</option><option>Not Applicable</option>
          </select>
        </div>
        <div class="form-group">
          <label for="tc-f-pressure">Tank Pressure (kPa)</label>
          <input type="number" id="tc-f-pressure" data-field="pressureKPa" placeholder="e.g. 5.0" step="0.1">
        </div>
        <div class="form-group">
          <label for="tc-f-cftir">CFT-IR Value (°C)</label>
          <input type="number" id="tc-f-cftir" data-field="cftIrValue" placeholder="e.g. 25.3" step="0.1">
        </div>
      </div>
      <div class="form-row-3">
        <div class="form-group">
          <label for="tc-f-dewpoint">Dew Point (°C)</label>
          <input type="number" id="tc-f-dewpoint" data-field="dewPointCelsius" placeholder="e.g. -10" step="0.1">
        </div>
        <div class="form-group">
          <label for="tc-f-gaspressure">Gas Pressure (kPa)</label>
          <input type="number" id="tc-f-gaspressure" data-field="gasPressureKPa" placeholder="e.g. 12.0" step="0.1">
        </div>
        <div class="form-group">
          <label for="tc-f-ambtemp">Ambient Temp (°C)</label>
          <input type="number" id="tc-f-ambtemp" data-field="ambientTempC" placeholder="e.g. 32" step="0.1">
        </div>
      </div>
      <div class="form-row-3">
        <div class="form-group">
          <label for="tc-f-humidity">Relative Humidity (%)</label>
          <input type="number" id="tc-f-humidity" data-field="humidityPct" placeholder="e.g. 65" min="0" max="100">
        </div>
        <div class="form-group">
          <label for="tc-f-bdv">Oil BDV (kV)</label>
          <input type="number" id="tc-f-bdv" data-field="oilBdvKV" placeholder="e.g. 60" step="0.1">
        </div>
        <div class="form-group">
          <label for="tc-f-ppm">Oil PPM (moisture)</label>
          <input type="number" id="tc-f-ppm" data-field="oilPpmMoisture" placeholder="e.g. 8" step="0.1">
        </div>
      </div>

      <div class="form-section-title">Shock Recorder</div>
      <div class="form-row">
        <div class="form-group">
          <label class="csp-style-79731a164c">
            <input class="csp-style-155a62aad8" type="checkbox" id="tc-f-shockremoved">
            Shock recorder removed
          </label>
        </div>
        <div class="form-group">
          <label for="tc-f-shockreading">Shock Recorder Reading</label>
          <input type="text" id="tc-f-shockreading" data-field="shockRecorderReading" placeholder="e.g. 0.3g — No anomaly">
        </div>
      </div>

      <!-- Internal Inspection Checklist (IIC-001) — shown only for that check type -->
      <div class="csp-style-6b99de8b69" id="tc-iic-panel">
        <div class="form-section-title">Internal Inspection Checklist — TRAFO-SITE-IIC-001</div>
        <div class="info-banner csp-style-ccd54ec4b6">
          Complete under continuous dry-air control before the tank is sealed and oil-filled.
          <strong>OK</strong> = conforms · <strong>N/C</strong> = non-conforming — raise an NCR and record it in
          Observations; do not close until dispositioned · <strong>N/A</strong> = not applicable.
          Interval dew-point readings go in separate <em>Daily Exposure Record</em> entries.
        </div>
        ${IIC_SECTIONS.map(sec => `
          <div class="csp-style-19bc241d17">${sec.key}. ${esc(sec.title)}</div>
          ${sec.items.map(([id, text]) => `
            <div class="csp-style-45509ebddf">
              <div class="csp-style-dc33c78ffc"><span class="csp-style-9f6ff94b3b">${id}</span> ${text}</div>
              <select class="csp-style-57eb79897f" id="tc-iic-r-${id}">
                <option value=""></option>
                <option value="OK">OK</option>
                <option value="NC">N/C</option>
                <option value="NA">N/A</option>
              </select>
              <input class="csp-style-cd3277f500" id="tc-iic-n-${id}" placeholder="Remarks">
            </div>`).join('')}
        `).join('')}
        <div class="csp-style-92613a40a9">I. Electrical Checks During Internal Inspection</div>
        <div class="csp-style-8da377f787">Compare with works (factory) results; investigate any unexpected deviation with the OEM before closing the tank.</div>
        <div class="form-row-3">
          <div class="form-group">
            <label class="csp-style-0da13144de" for="tc-iic-corefr">Core-to-Frame IR @ 1 kV, 1 min (MΩ)</label>
            <input type="number" id="tc-iic-corefr" step="any" min="0">
          </div>
          <div class="form-group">
            <label class="csp-style-0da13144de" for="tc-iic-frtank">Frame-to-Tank IR @ 1 kV, 1 min (MΩ)</label>
            <input type="number" id="tc-iic-frtank" step="any" min="0">
          </div>
          <div class="form-group">
            <label class="csp-style-0da13144de" for="tc-iic-earthcont">Core Single-Point Earth Continuity</label>
            <select id="tc-iic-earthcont">
              <option value=""></option>
              <option value="OK">OK — Continuous</option>
              <option value="FAIL">Fail — Investigate</option>
            </select>
          </div>
        </div>
      </div>

      <div class="form-section-title">Result &amp; Notes</div>
      <div class="form-row">
        <div class="form-group">
          <label for="tc-f-status">Overall Status *</label>
          <select id="tc-f-status" data-field="overallStatus">
            <option value="PASS">Pass</option>
            <option value="OBSERVATION">Observation</option>
            <option value="FAIL">Fail</option>
            <option value="PENDING">Pending</option>
          </select>
        </div>
        <div class="form-group">
          <label for="tc-f-actor">Conducted By</label>
          <select id="tc-f-actor" data-field="conductedById">
            ${users.map(u => `<option value="${u.id}">${esc(u.fullName)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-group">
        <label for="tc-f-obs">Observations / Notes</label>
        <textarea id="tc-f-obs" rows="3" placeholder="Record any observations, deviations or follow-up actions…"></textarea>
      </div>
      <div class="form-group">
        <label for="tc-f-deviation">Deviation Noted (if any)</label>
        <input type="text" id="tc-f-deviation" placeholder="Describe any deviation from standard procedure">
      </div>

      <div class="form-actions">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTankCheck.save()`}">Save Check</button>
      </div>
    `, 'lg');

    // Set current user as default conductor
    const me = Auth.currentUser();
    if (me) document.getElementById('tc-f-actor').value = me.id;
    _toggleIic();
  }

  /* Show the IIC-001 checklist only for the Internal Inspection check type */
  function _toggleIic() {
    const panel = document.getElementById('tc-iic-panel');
    if (panel) panel.style.display =
      document.getElementById('tc-f-type')?.value === 'INTERNAL_INSPECTION' ? '' : 'none';
  }

  function _loadWOs(transformerId) {
    const wos = WorkOrders.all().filter(w => w.transformerId === transformerId);
    const sel = document.getElementById('tc-f-wo');
    if (!sel) return;
    sel.innerHTML = '<option value="">Select work order…</option>' +
      wos.map(w => `<option value="${esc(w.id)}">${esc(w.workOrderCode)}</option>`).join('');
  }

  function openEdit(id) {
    const c = TankChecks.find(id);
    if (!c) return;
    openAdd(c.transformerId);
    // Pre-fill
    const f = (fid, val) => { const el = document.getElementById(fid); if (el) el.value = val ?? ''; };
    f('tc-f-transformer', c.transformerId);
    f('tc-f-type', c.checkType);
    f('tc-f-wo', c.workOrderId);
    f('tc-f-date', c.checkDate?.slice(0,10));
    f('tc-f-oltc', c.oltcCondition);
    f('tc-f-pressure', c.pressureKPa);
    f('tc-f-cftir', c.cftIrValue);
    f('tc-f-dewpoint', c.dewPointCelsius);
    f('tc-f-gaspressure', c.gasPressureKPa);
    f('tc-f-ambtemp', c.ambientTempC);
    f('tc-f-humidity', c.humidityPct);
    f('tc-f-bdv', c.oilBdvKV);
    f('tc-f-ppm', c.oilPpmMoisture);
    f('tc-f-shockreading', c.shockRecorderReading);
    f('tc-f-status', c.overallStatus);
    f('tc-f-actor', c.conductedById);
    f('tc-f-obs', c.observations);
    f('tc-f-deviation', c.deviationNoted);
    const cb = document.getElementById('tc-f-shockremoved'); if (cb) cb.checked = !!c.shockRecorderRemoved;
    // IIC-001 checklist prefill (R1 review, Section 08)
    _toggleIic();
    if (c.iicResults) {
      Object.entries(c.iicResults).forEach(([iid, res]) => {
        f('tc-iic-r-' + iid, res.r);
        f('tc-iic-n-' + iid, res.note);
      });
    }
    f('tc-iic-corefr', c.iicCoreFrameIrMOhm);
    f('tc-iic-frtank', c.iicFrameTankIrMOhm);
    f('tc-iic-earthcont', c.iicCoreEarthCont);
    document.querySelector('#modal-body button.btn-primary').dataset.editId = id;
    _loadWOs(c.transformerId);
    document.getElementById('tc-f-wo').value = c.workOrderId || '';
  }

  function save(existingId) {
    existingId ||= document.querySelector('#modal-body button.btn-primary')?.dataset.editId;
    if (!Auth.canDo('accessTesting')) { toast('Insufficient permissions', 'danger'); return; }
    const g = id => document.getElementById(id);
    const num = id => { const v = g(id)?.value; return v !== '' && v != null ? parseFloat(v) : null; };

    const { valid, errors } = Validate.check({
      transformerId: g('tc-f-transformer')?.value,
      checkDate:     g('tc-f-date')?.value,
      overallStatus: g('tc-f-status')?.value,
    }, {
      transformerId: [Validate.required('Transformer')],
      checkDate:     [Validate.required('Check date')],
    });
    if (!valid) { Validate.showErrors(errors, document.getElementById('modal-body')); return; }

    const data = {
      transformerId:        g('tc-f-transformer').value,
      workOrderId:          g('tc-f-wo')?.value || null,
      checkType:            g('tc-f-type').value,
      checkDate:            g('tc-f-date').value,
      oltcCondition:        g('tc-f-oltc')?.value || null,
      pressureKPa:          num('tc-f-pressure'),
      cftIrValue:           num('tc-f-cftir'),
      dewPointCelsius:      num('tc-f-dewpoint'),
      gasPressureKPa:       num('tc-f-gaspressure'),
      ambientTempC:         num('tc-f-ambtemp'),
      humidityPct:          num('tc-f-humidity'),
      oilBdvKV:             num('tc-f-bdv'),
      oilPpmMoisture:       num('tc-f-ppm'),
      shockRecorderRemoved: document.getElementById('tc-f-shockremoved')?.checked || false,
      shockRecorderReading: g('tc-f-shockreading')?.value || null,
      overallStatus:        g('tc-f-status').value,
      conductedById:        g('tc-f-actor')?.value || null,
      observations:         g('tc-f-obs')?.value || null,
      deviationNoted:       g('tc-f-deviation')?.value || null,
    };

    if (data.humidityPct != null && (!Number.isFinite(data.humidityPct) || data.humidityPct < 0 || data.humidityPct > 100)) {
      toast('Relative humidity must be between 0 and 100%.', 'error'); return;
    }
    if (data.pressureKPa != null && (!Number.isFinite(data.pressureKPa) || data.pressureKPa < 0)) {
      toast('Tank pressure must be a finite non-negative value.', 'error'); return;
    }
    if (existingId && Auth.refuseMove(TankChecks.find(existingId), data.transformerId)) return;
    // Internal Inspection Checklist results (R1 review, Section 08)
    if (data.checkType === 'INTERNAL_INSPECTION') {
      const results = {};
      IIC_SECTIONS.forEach(sec => sec.items.forEach(([id]) => {
        const r = g('tc-iic-r-' + id)?.value || '';
        const note = g('tc-iic-n-' + id)?.value?.trim() || '';
        if (r || note) results[id] = { r, note };
      }));
      data.iicResults          = results;
      data.iicCoreFrameIrMOhm  = num('tc-iic-corefr');
      data.iicFrameTankIrMOhm  = num('tc-iic-frtank');
      data.iicCoreEarthCont    = g('tc-iic-earthcont')?.value || null;
      const ncCount = Object.values(results).filter(x => x.r === 'NC').length;
      if ((ncCount || data.iicCoreEarthCont === 'FAIL') && data.overallStatus === 'PASS') {
        toast(`${ncCount} N/C item(s)${data.iicCoreEarthCont === 'FAIL' ? ' and a failed core earth continuity' : ''} recorded — status set to Observation. Raise NCR(s) and disposition before closure.`, 'warning', 6000);
        data.overallStatus = 'OBSERVATION';
      }
    }

    const actor = Auth.currentUser();
    if (existingId) {
      TankChecks.update(existingId, data, actor?.id);
      toast('Tank check updated', 'success');
    } else {
      TankChecks.create(data, actor?.id);
      toast('Tank check recorded', 'success');
    }
    Modal.close();
    Router.dispatch();
  }

  function confirmDelete(id) {
    if (Auth.refuseDelete(TankChecks.find(id))) return;
    Modal.open('Delete Check', `
      <p>Permanently delete this tank check record?</p>
      <div class="form-actions">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewTankCheck._doDelete('${id}')`}">Delete</button>
      </div>
    `, 'sm');
  }

  function _doDelete(id) {
    if (!Auth.canDo('accessTesting')) { toast('Insufficient permissions', 'danger'); return; }
    const actor = Auth.currentUser();
    TankChecks.delete(id, actor?.id);
    Modal.close();
    toast('Record deleted', 'success');
    Router.dispatch();
  }

  function renderForTransformer(tid) {
    const t     = Transformers.find(tid);
    const checks = TankChecks.byTransformer(tid);
    setBreadcrumb([
      { label: 'Transformers', href: '/transformers' },
      { label: t?.tagNumber || tid },
      { label: 'Tank Checks' },
    ]);
    renderMain(`
      <div class="page-header">
        <div><h2 class="page-title">Tank Checks — ${t?.tagNumber || tid}</h2></div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTankCheck.openAdd('${tid}')`}">+ New Check</button>
        </div>
      </div>
      ${checks.length === 0
        ? `<div class="empty-state"><p>No checks recorded for this transformer</p></div>`
        : `<div class="card csp-style-b9e7e46305">
          <div class="table-wrap csp-style-1169661891"><table>
            <thead><tr><th>Date</th><th>Check Type</th><th>Pressure</th><th>CFT-IR</th><th>Dew Point</th><th>Status</th><th></th></tr></thead>
            <tbody>${checks.map(c => `<tr>
              <td class="text-sm">${fmtDate(c.checkDate)}</td>
              <td><span class="badge badge-indigo csp-style-229fef1faa">${typeMeta(c.checkType).label}</span></td>
              <td class="text-sm">${c.pressureKPa != null ? c.pressureKPa+' kPa' : '—'}</td>
              <td class="text-sm">${c.cftIrValue != null ? c.cftIrValue+'°C' : '—'}</td>
              <td class="text-sm">${c.dewPointCelsius != null ? c.dewPointCelsius+'°C' : '—'}</td>
              <td>${statusBadge(c.overallStatus||'PENDING')}</td>
              <td><button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewTankCheck.renderDetail('${c.id}')`}">View</button></td>
            </tr>`).join('')}</tbody>
          </table></div>
        </div>`}
    `);
  }

  return { render, renderDetail, renderForTransformer, openAdd, openEdit, save, applyFilter, confirmDelete, _doDelete, _loadWOs, _toggleIic };
})();
