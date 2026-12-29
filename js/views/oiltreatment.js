/**
 * views/oiltreatment.js — Oil Filtration & Treatment Plant Log
 *
 * Records oil filtration plant operations (filtration, degassing, dehydration,
 * reconditioning, regeneration, top-ups and drains) per transformer.
 * Displays dual-axis BDV / Moisture trend as inline SVG and evaluates final
 * oil quality against voltage-class acceptance thresholds.
 *
 * Table: oilTreatmentLogs
 */

const ViewOilTreatment = globalThis.ViewOilTreatment = (() => {

  /* ── Constants ───────────────────────────────────────────────────────── */

  const TREATMENT_TYPES = [
    'FILTRATION', 'DEGASSING', 'DEHYDRATION',
    'RECONDITIONING', 'REGENERATION', 'TOP_UP', 'DRAIN', 'HOT_OIL_CIRCULATION',
  ];

  const TYPE_LABELS = {
    FILTRATION:      'Filtration',
    DEGASSING:       'Degassing',
    DEHYDRATION:     'Dehydration',
    RECONDITIONING:  'Reconditioning',
    REGENERATION:    'Regeneration',
    TOP_UP:          'Top-Up',
    DRAIN:           'Drain',
    HOT_OIL_CIRCULATION: 'Hot Oil Circulation',
  };

  function _typeLabel(t) {
    return TYPE_LABELS[t] || (t ? String(t).replace(/_/g, ' ') : '—');
  }

  const STATUS_FLOW = {
    PLANNED:     'IN_PROGRESS',
    IN_PROGRESS: 'COMPLETED',
    COMPLETED:   null,
  };

  const STATUS_BADGE = {
    PLANNED:     '<span class="badge badge-outline">PLANNED</span>',
    IN_PROGRESS: '<span class="badge badge-warning">IN PROGRESS</span>',
    COMPLETED:   '<span class="badge badge-success">COMPLETED</span>',
  };

  /* ── BDV acceptance thresholds by voltage class ──────────────────────── */

  function _bdvAcceptance(kv_class) {
    if (!kv_class) return 50;
    const n = parseFloat(String(kv_class).replace(/[^\d.]/g, ''));
    if (n >= 275) return 60;
    if (n >= 132) return 50;
    return 40;
  }

  function _bdvStatus(finalBDV, threshold) {
    if (finalBDV == null) return null;
    return parseFloat(finalBDV) >= threshold ? 'PASS' : 'FAIL';
  }

  function _moistureStatus(ppm, systemType) {
    if (ppm == null) return null;
    const limit = (systemType || '').toUpperCase().includes('BREATH') ? 15 : 10;
    return parseFloat(ppm) <= limit ? 'PASS' : 'FAIL';
  }

  /* ── Data helpers ────────────────────────────────────────────────────── */

  function _normLog(l) {
    return {
      ...l,
      startTime:           l.startTime || l.treatmentDate,
      treatment_type:      l.treatment_type || l.treatmentType,
      duration_hrs:        l.duration_hrs != null ? l.duration_hrs : l.durationHours,
      initialMoisture_ppm: l.initialMoisture_ppm != null ? l.initialMoisture_ppm : l.moistureBeforePpm,
    };
  }

  function _allLogs() {
    return DB.all('oilTreatmentLogs').map(_normLog).sort((a, b) =>
      (b.startTime || '').localeCompare(a.startTime || ''));
  }

  function _byTransformer(tid) {
    return _allLogs().filter(l => l.transformerId === tid);
  }

  function _completed(tid) {
    return _byTransformer(tid).filter(l => l.status === 'COMPLETED');
  }

  function _nextCode() {
    const all  = DB.all('oilTreatmentLogs');
    const nums = all
      .map(r => parseInt((r.logCode || '').replace('OTL-', ''), 10))
      .filter(n => !isNaN(n));
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return 'OTL-' + String(next).padStart(3, '0');
  }

  function _calcDuration(start, end) {
    if (!start || !end) return null;
    const diff = (new Date(end) - new Date(start)) / 3600000;
    return diff > 0 ? Math.round(diff * 100) / 100 : null;
  }

  function _calcBDVImprovement(initial, final_v) {
    if (!(initial > 0) || final_v == null) return null;
    return Math.round(((parseFloat(final_v) - parseFloat(initial)) / parseFloat(initial)) * 10000) / 100;
  }

  function _calcMoistureReduction(initial, final_v) {
    if (!(initial > 0) || final_v == null) return null;
    return Math.round(((parseFloat(initial) - parseFloat(final_v)) / parseFloat(initial)) * 10000) / 100;
  }

  function _cumHours(logs) {
    return Math.round(logs.filter(l => l.duration_hrs > 0)
      .reduce((sum, l) => sum + (l.duration_hrs || 0), 0) * 10) / 10;
  }

  /* ── Render entry point ──────────────────────────────────────────────── */

  function render(transformerId) {
    if (transformerId) { _renderForTransformer(transformerId); return; }
    _renderPicker();
  }

  /* ── Picker: transformer table ───────────────────────────────────────── */

  function _renderPicker() {
    setBreadcrumb([
      { label: 'Transformers', href: '/transformers' },
      { label: 'Oil Treatment' },
    ]);

    const transformers = Transformers.all();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Oil Filtration &amp; Treatment Log</div>
          <div class="page-sub">Oil plant operations — filtration, degassing, dehydration and reconditioning</div>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Tag</th><th>Serial No.</th><th>kV Class</th><th>MVA</th>
            <th>Sessions</th><th>Latest BDV (kV)</th><th>Latest Moisture (ppm)</th><th>Acceptance</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${transformers.length === 0
              ? `<tr><td colspan="9"><div class="empty-state"><p>No transformers found</p></div></td></tr>`
              : transformers.map(tr => {
                  const logs     = _byTransformer(tr.id);
                  const done     = logs.filter(l => l.status === 'COMPLETED');
                  const latest   = done.find(l => l.finalBDV_kV != null) || null;
                  const latestMo = done.find(l => l.finalMoisture_ppm != null) || null;
                  const kvClass  = tr.kvPrimary ? tr.kvPrimary + ' kV' : null;
                  const thresh   = _bdvAcceptance(tr.kvPrimary);
                  const bdvSt    = latest ? _bdvStatus(latest.finalBDV_kV, thresh) : null;
                  return `<tr>
                    <td class="font-medium csp-style-d760798ee1"
                        data-csp-onclick="${sealDelegatedAction`ViewOilTreatment.render('${tr.id}')`}">${tr.tagNumber}</td>
                    <td class="text-sm">${tr.serialNumber}</td>
                    <td>${kvClass || '—'}</td>
                    <td>${tr.mvaRating} MVA</td>
                    <td class="csp-style-91a87015f4">
                      ${logs.length > 0
                        ? `<span class="font-medium">${logs.length}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td class="font-medium">
                      ${latest && latest.finalBDV_kV != null
                        ? `${latest.finalBDV_kV} kV`
                        : `<span class="csp-style-e5242a0e2c">—</span>`}
                    </td>
                    <td>
                      ${latestMo
                        ? `${latestMo.finalMoisture_ppm} ppm`
                        : `<span class="csp-style-e5242a0e2c">—</span>`}
                    </td>
                    <td>
                      ${bdvSt === 'PASS'
                        ? `<span class="badge badge-success">ACCEPTED</span>`
                        : bdvSt === 'FAIL'
                        ? `<span class="badge badge-danger">BELOW MIN</span>`
                        : `<span class="csp-style-e5242a0e2c">—</span>`}
                    </td>
                    <td>
                      <div class="table-action-cell">
                        <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewOilTreatment.render('${tr.id}')`}">${iconEye()} View</button>
                        <button class="btn btn-primary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewOilTreatment.openAddModal('${tr.id}')`}">${iconPlus()} Log</button>
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
          </tbody>
        </table>
      </div>
    `);
  }

  /* ── Per-transformer view ────────────────────────────────────────────── */

  function _renderForTransformer(transformerId) {
    const tr = Transformers.find(transformerId);
    if (!tr) { toast('Transformer not found', 'danger'); return; }

    const logs      = _byTransformer(transformerId);
    const done      = logs.filter(l => l.status === 'COMPLETED');
    const latest    = done.find(l => l.finalBDV_kV != null) || null;
    const latestMo  = done.find(l => l.finalMoisture_ppm != null) || null;
    const cumHrs    = _cumHours(done);
    const isAdmin   = Auth.can(['ADMIN', 'MANUFACTURER_ENGINEER']);
    const kvClass   = tr.kvPrimary ? tr.kvPrimary + ' kV' : (tr.voltageRating_kV || tr.hvVoltage || null);
    const thresh    = _bdvAcceptance(kvClass);

    setBreadcrumb([
      { label: 'Transformers', href: '/transformers' },
      { label: tr.tagNumber, href: `/projects/${tr.projectId}/transformers/${tr.id}` },
      { label: 'Oil Treatment' },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Oil Treatment Log — ${tr.tagNumber}</div>
          <div class="page-sub">${tr.serialNumber} · ${tr.mvaRating} MVA · BDV threshold ≥${thresh} kV for this voltage class</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewOilTreatment.openAddModal('${tr.id}')`}">${iconPlus()} Log Session</button>
          ${done.length > 0 ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewOilTreatment.printReport('${tr.id}')`}">Print Report</button>` : ''}
        </div>
      </div>

      <!-- KPI cards -->
      <div class="stats-row csp-style-3ffdc92604">
        <div class="stat-card">
          <div class="stat-value">${logs.length}</div>
          <div class="stat-label">Total Sessions</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${cumHrs > 0 ? cumHrs + ' h' : '—'}</div>
          <div class="stat-label">Cumulative Hours</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" data-csp-style="${latest && latest.finalBDV_kV != null ? (_bdvStatus(latest.finalBDV_kV, thresh) === 'PASS' ? 'color:var(--color-success)' : 'color:var(--color-danger)') : ''}">
            ${latest && latest.finalBDV_kV != null ? latest.finalBDV_kV + ' kV' : '—'}
          </div>
          <div class="stat-label">Latest BDV</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" data-csp-style="${latestMo ? (parseFloat(latestMo.finalMoisture_ppm) <= 10 ? 'color:var(--color-success)' : 'color:var(--color-danger)') : ''}">
            ${latestMo ? latestMo.finalMoisture_ppm + ' ppm' : '—'}
          </div>
          <div class="stat-label">Latest Moisture</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${logs.filter(l => l.status === 'IN_PROGRESS').length}</div>
          <div class="stat-label">In Progress</div>
        </div>
      </div>

      <!-- Trend chart -->
      <div class="card mb-4">
        <div class="card-header"><h3>Oil Quality Trend — BDV &amp; Moisture (Last 10 Completed)</h3></div>
        <div class="card-body">${_buildTrendChart(done.slice(0, 10).reverse())}</div>
      </div>

      <!-- Records table -->
      <div class="card">
        <div class="card-header"><h3>Treatment Sessions (${logs.length})</h3></div>
        ${logs.length === 0
          ? `<div class="card-body"><div class="empty-state"><p>No oil treatment sessions recorded yet</p>
               <button class="btn btn-primary mt-3" data-csp-onclick="${sealDelegatedAction`ViewOilTreatment.openAddModal('${tr.id}')`}">${iconPlus()} Log First Session</button>
             </div></div>`
          : `<div class="table-wrap"><table>
               <thead><tr>
                 <th>Code</th><th>Date</th><th>Type</th><th>Duration (h)</th>
                 <th>Initial BDV</th><th>Final BDV</th><th>BDV Δ</th>
                 <th>Init. Moisture</th><th>Final Moisture</th><th>Moisture Δ</th>
                 <th>Status</th><th>Actions</th>
               </tr></thead>
               <tbody>
                 ${logs.map(l => _logRow(l, isAdmin)).join('')}
               </tbody>
             </table></div>`}
      </div>
    `);
  }

  /* ── Table row ───────────────────────────────────────────────────────── */

  function _logRow(l, isAdmin) {
    const bdvDelta  = _calcBDVImprovement(l.initialBDV_kV, l.finalBDV_kV);
    const moisDelta = _calcMoistureReduction(l.initialMoisture_ppm, l.finalMoisture_ppm);
    const nextSt    = STATUS_FLOW[l.status];

    return `<tr>
      <td class="font-mono text-sm">${l.logCode}</td>
      <td class="text-sm">${fmtDate(l.startTime)}</td>
      <td><span class="badge badge-purple">${_typeLabel(l.treatment_type || l.treatmentType)}</span></td>
      <td>${l.duration_hrs != null ? l.duration_hrs : '—'}</td>
      <td>${l.initialBDV_kV != null ? l.initialBDV_kV + ' kV' : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
      <td class="font-medium">${l.finalBDV_kV != null ? l.finalBDV_kV + ' kV' : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
      <td class="text-sm">
        ${bdvDelta != null
          ? `<span data-csp-style="color:${bdvDelta >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}">${bdvDelta >= 0 ? '+' : ''}${bdvDelta}%</span>`
          : '<span class="csp-style-e5242a0e2c">—</span>'}
      </td>
      <td>${l.initialMoisture_ppm != null ? l.initialMoisture_ppm + ' ppm' : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
      <td class="font-medium">${l.finalMoisture_ppm != null ? l.finalMoisture_ppm + ' ppm' : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
      <td class="text-sm">
        ${moisDelta != null
          ? `<span data-csp-style="color:${moisDelta >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}">${moisDelta >= 0 ? '↓' : '↑'}${Math.abs(moisDelta)}%</span>`
          : '<span class="csp-style-e5242a0e2c">—</span>'}
      </td>
      <td>${STATUS_BADGE[l.status] || l.status}</td>
      <td>
        <div class="table-action-cell">
          ${nextSt ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewOilTreatment.updateStatus('${l.id}','${l.transformerId}')`}">${nextSt === 'IN_PROGRESS' ? 'Start' : 'Complete'}</button>` : ''}
          ${isAdmin ? `<button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewOilTreatment.deleteLog('${l.id}','${l.transformerId}')`}">${iconTrash()}</button>` : ''}
        </div>
      </td>
    </tr>`;
  }

  /* ── Dual-axis BDV / Moisture SVG sparkline ──────────────────────────── */

  function _buildTrendChart(data) {
    const bdvData  = data.filter(l => l.finalBDV_kV != null);
    const moisData = data.filter(l => l.finalMoisture_ppm != null);

    if (bdvData.length < 2 && moisData.length < 2) {
      return `<div class="csp-style-66d99acf64">
        Fewer than 2 completed sessions with BDV or moisture data — chart will appear after more sessions are logged.
      </div>`;
    }

    const W = 560, H = 110;
    const padL = 40, padR = 44, padT = 12, padB = 24;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;

    // BDV axis (left) — kV
    const bdvVals  = bdvData.map(l => parseFloat(l.finalBDV_kV));
    const bdvMax   = Math.max(80, ...bdvVals);
    const bdvMin   = 0;

    // Moisture axis (right) — ppm
    const moisVals = moisData.map(l => parseFloat(l.finalMoisture_ppm));
    const moisMax  = Math.max(30, ...moisVals);
    const moisMin  = 0;

    // Use full data array indices for x positioning (shared timeline)
    const xPt = i => padL + (data.length > 1 ? (i / (data.length - 1)) * chartW : chartW / 2);
    const yBDV  = v => padT + chartH - ((v - bdvMin) / (bdvMax - bdvMin)) * chartH;
    const yMois = v => padT + chartH - ((v - moisMin) / (moisMax - moisMin)) * chartH;

    // BDV polyline — only use points that have BDV
    const bdvPoints = data
      .map((l, i) => l.finalBDV_kV != null ? `${xPt(i).toFixed(1)},${yBDV(parseFloat(l.finalBDV_kV)).toFixed(1)}` : null)
      .filter(Boolean).join(' ');

    // Moisture polyline
    const moisPoints = data
      .map((l, i) => l.finalMoisture_ppm != null ? `${xPt(i).toFixed(1)},${yMois(parseFloat(l.finalMoisture_ppm)).toFixed(1)}` : null)
      .filter(Boolean).join(' ');

    // Threshold lines
    const bdvThreshLine = (v) => {
      const y = yBDV(v).toFixed(1);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}"
        stroke="rgba(34,197,94,.45)" stroke-width="1" stroke-dasharray="5,3"/>
        <text x="${padL - 3}" y="${y}" text-anchor="end" font-size="8"
          fill="rgba(34,197,94,.75)" dominant-baseline="middle">${v}</text>`;
    };

    const moisLimitLine = (v, label) => {
      const y = yMois(v).toFixed(1);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}"
        stroke="rgba(239,68,68,.35)" stroke-width="1" stroke-dasharray="5,3"/>
        <text x="${W - padR + 3}" y="${y}" font-size="8"
          fill="rgba(239,68,68,.75)" dominant-baseline="middle">${label}</text>`;
    };

    // Y-axis ticks
    const bdvTicks  = [0, 20, 40, 60, 80].filter(v => v <= bdvMax);
    const moisTicks = [0, 10, 20, 30].filter(v => v <= moisMax);

    // X-axis date labels
    const xLabels = data.map((l, i) => {
      if (data.length > 6 && i % 2 !== 0 && i !== data.length - 1) return '';
      const d = new Date(l.startTime);
      const lbl = isNaN(d) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      return `<text x="${xPt(i).toFixed(1)}" y="${H - 4}" text-anchor="middle" font-size="7.5"
        fill="var(--color-text-muted)">${lbl}</text>`;
    }).join('');

    // BDV dots
    const bdvDots = data.map((l, i) => {
      if (l.finalBDV_kV == null) return '';
      const v  = parseFloat(l.finalBDV_kV);
      const cx = xPt(i).toFixed(1);
      const cy = yBDV(v).toFixed(1);
      return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#3b82f6" stroke="#fff" stroke-width="1.5">
        <title>${fmtDate(l.startTime)}: BDV ${v} kV</title>
      </circle>`;
    }).join('');

    // Moisture dots
    const moisDots = data.map((l, i) => {
      if (l.finalMoisture_ppm == null) return '';
      const v  = parseFloat(l.finalMoisture_ppm);
      const cx = xPt(i).toFixed(1);
      const cy = yMois(v).toFixed(1);
      return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#f97316" stroke="#fff" stroke-width="1.5">
        <title>${fmtDate(l.startTime)}: Moisture ${v} ppm</title>
      </circle>`;
    }).join('');

    return `<div class="csp-style-0ddf068bfb">
      <svg class="csp-style-5970bc636a" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">

        <!-- Chart area background -->
        <rect x="${padL}" y="${padT}" width="${chartW}" height="${chartH}"
              fill="rgba(59,130,246,.03)" rx="2"/>

        <!-- BDV threshold lines (left axis) -->
        ${bdvThreshLine(60)}
        ${bdvThreshLine(50)}

        <!-- Moisture limit lines (right axis) -->
        ${moisLimitLine(10, '10')}
        ${moisMax > 14 ? moisLimitLine(15, '15') : ''}

        <!-- Left Y-axis ticks (BDV) -->
        ${bdvTicks.map(v => `<text x="${padL - 3}" y="${yBDV(v).toFixed(1)}" text-anchor="end"
          font-size="8" fill="#3b82f6" fill-opacity=".7" dominant-baseline="middle">${v}</text>`).join('')}

        <!-- Right Y-axis ticks (Moisture) -->
        ${moisTicks.map(v => `<text x="${W - padR + 3}" y="${yMois(v).toFixed(1)}"
          font-size="8" fill="#f97316" fill-opacity=".7" dominant-baseline="middle">${v}</text>`).join('')}

        <!-- Left axis label -->
        <text x="10" y="${(padT + chartH / 2).toFixed(1)}" text-anchor="middle"
          font-size="8" fill="#3b82f6" fill-opacity=".8"
          transform="rotate(-90,10,${(padT + chartH / 2).toFixed(1)})">kV</text>

        <!-- Right axis label -->
        <text x="${W - 6}" y="${(padT + chartH / 2).toFixed(1)}" text-anchor="middle"
          font-size="8" fill="#f97316" fill-opacity=".8"
          transform="rotate(90,${W - 6},${(padT + chartH / 2).toFixed(1)})">ppm</text>

        <!-- BDV polyline -->
        ${bdvPoints ? `<polyline points="${bdvPoints}" fill="none" stroke="#3b82f6" stroke-width="2"
          stroke-linejoin="round" stroke-linecap="round"/>` : ''}

        <!-- Moisture polyline -->
        ${moisPoints ? `<polyline points="${moisPoints}" fill="none" stroke="#f97316" stroke-width="2"
          stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="none"/>` : ''}

        <!-- BDV dots -->
        ${bdvDots}

        <!-- Moisture dots -->
        ${moisDots}

        <!-- X-axis date labels -->
        ${xLabels}

        <!-- Legend -->
        <rect x="${padL + 4}" y="${padT + 2}" width="8" height="4" fill="#3b82f6" rx="1"/>
        <text x="${padL + 14}" y="${padT + 6}" font-size="8" fill="#3b82f6">BDV (kV)</text>
        <rect x="${padL + 64}" y="${padT + 2}" width="8" height="4" fill="#f97316" rx="1"/>
        <text x="${padL + 74}" y="${padT + 6}" font-size="8" fill="#f97316">Moisture (ppm)</text>
      </svg>
    </div>`;
  }

  /* ── Add log modal ───────────────────────────────────────────────────── */

  function openAddModal(transformerId) {
    const tr = Transformers.find(transformerId);
    if (!tr) { toast('Transformer not found', 'danger'); return; }

    const workOrders = WorkOrders.all ? WorkOrders.all().filter(wo => wo.transformerId === transformerId) : [];
    const users      = Users.all ? Users.all() : [];
    const kvClass    = tr.kvPrimary ? tr.kvPrimary + ' kV' : (tr.voltageRating_kV || tr.hvVoltage || null);
    const thresh     = _bdvAcceptance(kvClass);
    const nowLocal   = new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
                         .toISOString().slice(0, 16);

    Modal.open('Log Oil Treatment Session', `
      <form id="otl-add-form" data-csp-onsubmit="${sealDelegatedAction`ViewOilTreatment.createLog(event,'${transformerId}')`}">

        <div class="form-row">
          <div class="form-group">
            <label for="oiltreatment-treatment_type-1">Treatment Type *</label>
            <select name="treatment_type" required id="oiltreatment-treatment_type-1">
              ${TREATMENT_TYPES.map(t => `<option value="${t}">${TYPE_LABELS[t]}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="oiltreatment-status-2">Status</label>
            <select name="status" id="oiltreatment-status-2">
              <option value="PLANNED">Planned</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="oiltreatment-startTime-3">Start Time *</label>
            <input name="startTime" type="datetime-local" required value="${nowLocal}" id="oiltreatment-startTime-3">
          </div>
          <div class="form-group">
            <label for="oiltreatment-endTime-4">End Time</label>
            <input name="endTime" type="datetime-local" id="oiltreatment-endTime-4">
          </div>
        </div>

        <!-- BDV acceptance hint -->
        <div class="csp-style-87b09c953a">
          BDV acceptance: ≥${thresh} kV for ${kvClass ? kvClass + ' class' : 'this transformer'} &nbsp;|&nbsp;
          Moisture limit: &lt;10 ppm (sealed system), &lt;15 ppm (breathing system)
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="oiltreatment-initialBDV_kV-5">Initial BDV (kV)</label>
            <input name="initialBDV_kV" type="number" step="any" min="0" placeholder="e.g. 42" id="oiltreatment-initialBDV_kV-5">
          </div>
          <div class="form-group">
            <label for="oiltreatment-finalBDV_kV-6">Final BDV (kV)</label>
            <input name="finalBDV_kV" type="number" step="any" min="0" placeholder="e.g. 68" id="oiltreatment-finalBDV_kV-6">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="oiltreatment-initialMoisture_ppm-7">Initial Moisture (ppm)</label>
            <input name="initialMoisture_ppm" type="number" step="any" min="0" placeholder="e.g. 35" id="oiltreatment-initialMoisture_ppm-7">
          </div>
          <div class="form-group">
            <label for="oiltreatment-finalMoisture_ppm-8">Final Moisture (ppm)</label>
            <input name="finalMoisture_ppm" type="number" step="any" min="0" placeholder="e.g. 8" id="oiltreatment-finalMoisture_ppm-8">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="oiltreatment-initialColor-9">Initial Color (ASTM 1–8)</label>
            <input name="initialColor" type="number" step="0.5" min="1" max="8" placeholder="e.g. 3.5" id="oiltreatment-initialColor-9">
          </div>
          <div class="form-group">
            <label for="oiltreatment-finalColor-10">Final Color (ASTM 1–8)</label>
            <input name="finalColor" type="number" step="0.5" min="1" max="8" placeholder="e.g. 1.5" id="oiltreatment-finalColor-10">
          </div>
          <div class="form-group">
            <label for="oiltreatment-oilQuantity_litres-11">Oil Quantity (Litres)</label>
            <input name="oilQuantity_litres" type="number" step="any" min="0" placeholder="e.g. 12000" id="oiltreatment-oilQuantity_litres-11">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="oiltreatment-filterPressure_bar-12">Filter Pressure (bar)</label>
            <input name="filterPressure_bar" type="number" step="any" min="0" placeholder="e.g. 2.5" id="oiltreatment-filterPressure_bar-12">
          </div>
          <div class="form-group">
            <label for="oiltreatment-filterTemp_C-13">Filter Temp (°C)</label>
            <input name="filterTemp_C" type="number" step="any" placeholder="e.g. 65" id="oiltreatment-filterTemp_C-13">
          </div>
          <div class="form-group">
            <label for="oiltreatment-vacuumLevel_mbar-14">Vacuum Level (mbar)</label>
            <input name="vacuumLevel_mbar" type="number" step="any" min="0" placeholder="e.g. 0.5" id="oiltreatment-vacuumLevel_mbar-14">
          </div>
          <div class="form-group">
            <label for="oiltreatment-oilPump_lph-15">Oil Pump (L/h)</label>
            <input name="oilPump_lph" type="number" step="any" min="0" placeholder="e.g. 3000" id="oiltreatment-oilPump_lph-15">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="oiltreatment-operatorId-16">Operator *</label>
            <select name="operatorId" required id="oiltreatment-operatorId-16">
              <option value="">— Select —</option>
              ${users.map(u => `<option value="${u.id}">${esc(u.fullName)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="oiltreatment-workOrderId-17">Work Order</label>
            <select name="workOrderId" id="oiltreatment-workOrderId-17">
              <option value="">— Not linked —</option>
              ${workOrders.map(wo => `<option value="${wo.id}">${wo.workOrderCode}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label for="otl-witness">Witness</label>
            <select id="otl-witness" name="witnessId">
              <option value="">— Not selected —</option>
              ${users.map(u => `<option value="${u.id}">${esc(u.fullName)}</option>`).join('')}
            </select></div>
        </div>

        <div class="form-group">
          <label for="oiltreatment-notes-18">Notes</label>
          <textarea name="notes" rows="2" placeholder="Observations, plant conditions, oil quality remarks…" id="oiltreatment-notes-18"></textarea>
        </div>

        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Log</button>
        </div>
      </form>
    `, 'lg');
  }

  /* ── Create log ──────────────────────────────────────────────────────── */

  function createLog(event, transformerId) {
    event.preventDefault();
    if (!Auth.canDo('manageOilOps')) { toast('Permission denied', 'danger'); return; }
    const fd  = new FormData(event.target);
    const u   = Auth.currentUser();

    const startTime = fd.get('startTime') ? new Date(fd.get('startTime')).toISOString() : null;
    const endTime   = fd.get('endTime')   ? new Date(fd.get('endTime')).toISOString()   : null;
    if (startTime && endTime && new Date(endTime) <= new Date(startTime)) {
      toast('End time must be after the start time', 'danger'); return;
    }
    if (fd.get('status') === 'COMPLETED' && !endTime) {
      toast('A completed session needs an end time', 'danger'); return;
    }
    if (fd.get('witnessId') && fd.get('witnessId') === fd.get('operatorId')) {
      toast('Operator and witness must be different people', 'danger'); return;
    }
    if (fd.get('workOrderId') && DB.find('workOrders', fd.get('workOrderId'))?.transformerId !== transformerId) {
      toast('Select a work order for this transformer', 'danger'); return;
    }
    if (fd.get('status') !== 'PLANNED' &&
        ((startTime && new Date(startTime).getTime() > Date.now() + 3600000) ||
         (endTime && new Date(endTime).getTime() > Date.now() + 3600000))) {
      toast('Actual treatment times cannot be in the future', 'danger'); return;
    }
    if (fd.get('status') === 'COMPLETED' &&
        (!fd.get('finalBDV_kV') || !fd.get('finalMoisture_ppm'))) {
      toast('Completed treatment requires final BDV and moisture readings', 'danger'); return;
    }
    if (['initialBDV_kV','finalBDV_kV'].some(k => fd.get(k) && Number(fd.get(k)) > 100) ||
        ['initialMoisture_ppm','finalMoisture_ppm'].some(k => fd.get(k) && Number(fd.get(k)) > 500)) {
      toast('BDV must be 0–100 kV and moisture 0–500 ppm', 'danger'); return;
    }
    const duration  = _calcDuration(startTime, endTime);

    const initialBDV  = fd.get('initialBDV_kV')      ? parseFloat(fd.get('initialBDV_kV'))      : null;
    const finalBDV    = fd.get('finalBDV_kV')         ? parseFloat(fd.get('finalBDV_kV'))         : null;
    const initMois    = fd.get('initialMoisture_ppm') ? parseFloat(fd.get('initialMoisture_ppm')) : null;
    const finalMois   = fd.get('finalMoisture_ppm')   ? parseFloat(fd.get('finalMoisture_ppm'))   : null;

    const rec = DB.insert('oilTreatmentLogs', {
      logCode:                _nextCode(),
      transformerId,
      workOrderId:            fd.get('workOrderId')       || null,
      operatorId:             fd.get('operatorId')        || null,
      witnessId:              fd.get('witnessId')         || null,
      startTime,
      endTime,
      duration_hrs:           duration,
      treatment_type:         fd.get('treatment_type'),
      initialBDV_kV:          initialBDV,
      finalBDV_kV:            finalBDV,
      initialMoisture_ppm:    initMois,
      finalMoisture_ppm:      finalMois,
      initialColor:           fd.get('initialColor')       ? parseFloat(fd.get('initialColor'))       : null,
      finalColor:             fd.get('finalColor')         ? parseFloat(fd.get('finalColor'))         : null,
      oilQuantity_litres:     fd.get('oilQuantity_litres') ? parseFloat(fd.get('oilQuantity_litres')) : null,
      filterPressure_bar:     fd.get('filterPressure_bar') ? parseFloat(fd.get('filterPressure_bar')) : null,
      filterTemp_C:           fd.get('filterTemp_C')       ? parseFloat(fd.get('filterTemp_C'))       : null,
      vacuumLevel_mbar:       fd.get('vacuumLevel_mbar')   ? parseFloat(fd.get('vacuumLevel_mbar'))   : null,
      oilPump_lph:            fd.get('oilPump_lph')        ? parseFloat(fd.get('oilPump_lph'))        : null,
      bdvImprovement_pct:     _calcBDVImprovement(initialBDV, finalBDV),
      moistureReduction_pct:  _calcMoistureReduction(initMois, finalMois),
      notes:                  fd.get('notes') || null,
      status:                 fd.get('status') || 'PLANNED',
    });

    DB.audit(u.id, 'OilTreatmentLog', rec.id, 'CREATE', null, rec);
    Modal.close();
    toast('Oil treatment session logged ✓', 'success');
    _renderForTransformer(transformerId);
  }

  /* ── Advance status ──────────────────────────────────────────────────── */

  function updateStatus(logId, transformerId) {
    if (!Auth.canDo('manageOilOps')) { toast('Permission denied', 'danger'); return; }
    const l = DB.all('oilTreatmentLogs').find(r => r.id === logId);
    if (!l) { toast('Log entry not found', 'danger'); return; }

    const next = STATUS_FLOW[l.status];
    if (!next) { toast('Session is already completed', 'info'); return; }
    if (next === 'COMPLETED') {
      const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0,16);
      Modal.open('Complete Oil Treatment', `<form id="otl-complete-form">
        <div class="form-group"><label>End time</label><input name="endTime" type="datetime-local" required value="${local}"></div>
        <div class="form-group"><label>Final BDV (kV)</label><input name="finalBDV" type="number" min="0" max="100" step="any" required value="${l.finalBDV_kV ?? ''}"></div>
        <div class="form-group"><label>Final moisture (ppm)</label><input name="finalMoisture" type="number" min="0" max="500" step="any" required value="${l.finalMoisture_ppm ?? ''}"></div>
        <div class="form-group"><label>Final colour (1–8)</label><input name="finalColor" type="number" min="0.5" max="8" step="any" value="${l.finalColor ?? ''}"></div>
        <button type="submit" class="btn btn-primary">Complete session</button>
      </form>`);
      document.getElementById('otl-complete-form').addEventListener('submit', e => {
        e.preventDefault();
        if (!Auth.canDo('manageOilOps')) return;
        const current = DB.find('oilTreatmentLogs', logId);
        if (!current || current.status !== 'IN_PROGRESS') return;
        const fd = new FormData(e.target);
        const end = new Date(fd.get('endTime'));
        if (!current.startTime || end <= new Date(current.startTime) || end.getTime() > Date.now() + 3600000) {
          toast('End time must follow start time and cannot be in the future', 'danger'); return;
        }
        const finalBDV = Number(fd.get('finalBDV')), finalMoisture = Number(fd.get('finalMoisture'));
        const patch = { status: 'COMPLETED', endTime: end.toISOString(),
          finalBDV_kV: finalBDV, finalMoisture_ppm: finalMoisture,
          finalColor: fd.get('finalColor') === '' ? null : Number(fd.get('finalColor')),
          duration_hrs: _calcDuration(current.startTime, end.toISOString()),
          bdvImprovement_pct: _calcBDVImprovement(current.initialBDV_kV, finalBDV),
          moistureReduction_pct: _calcMoistureReduction(current.initialMoisture_ppm, finalMoisture) };
        DB.update('oilTreatmentLogs', logId, patch);
        DB.audit(Auth.currentUser().id, 'OilTreatmentLog', logId, 'STATUS_CHANGE', current, { ...current, ...patch });
        Modal.close();
        toast('Session completed', 'success');
        _renderForTransformer(transformerId || current.transformerId);
      });
      return;
    }

    const u    = Auth.currentUser();
    const prev = { ...l };

    const patch = { status: next };
    if (next === 'IN_PROGRESS' && !l.startTime) patch.startTime = now();

    DB.update('oilTreatmentLogs', logId, patch);
    DB.audit(u.id, 'OilTreatmentLog', logId, 'STATUS_CHANGE', prev, { ...l, ...patch });
    toast(`Session marked as ${next.replace('_', ' ')} ✓`, 'success');
    _renderForTransformer(transformerId || l.transformerId);
  }

  /* ── Delete log ──────────────────────────────────────────────────────── */

  function deleteLog(logId, transformerId) {
    if (!Auth.can(['ADMIN'])) { toast('Only admins can delete treatment logs', 'danger'); return; }
    const l = DB.all('oilTreatmentLogs').find(r => r.id === logId);
    if (!l) { toast('Log entry not found', 'danger'); return; }
    Modal.confirmDanger('Delete Treatment Log', `Delete session ${l.logCode} (${_typeLabel(l.treatment_type || l.treatmentType)})? This cannot be undone.`, () => {
      const u = Auth.currentUser();
      DB.audit(u.id, 'OilTreatmentLog', logId, 'DELETE', l, null);
      DB.delete('oilTreatmentLogs', logId);
      toast('Treatment log deleted', 'success');
      _renderForTransformer(transformerId || l.transformerId);
    });
  }

  /* ── Print oil treatment report ─────────────────────────────────────── */

  function printReport(transformerId) {
    const tr   = Transformers.find(transformerId);
    if (!tr) { toast('Transformer not found', 'danger'); return; }

    const logs  = _completed(transformerId);
    const proj  = Projects.find ? Projects.find(tr.projectId) : null;
    const kvClass = tr.kvPrimary ? tr.kvPrimary + ' kV' : (tr.voltageRating_kV || tr.hvVoltage || null);
    const thresh  = _bdvAcceptance(kvClass);
    const latest  = logs.find(l => l.finalBDV_kV != null) || null;

    const rows = logs.map(l => {
      const op = l.operatorId ? (Users.find ? Users.find(l.operatorId) : null) : null;
      return `<tr>
        <td>${l.logCode}</td>
        <td>${fmtDate(l.startTime)}</td>
        <td>${_typeLabel(l.treatment_type || l.treatmentType)}</td>
        <td>${l.duration_hrs != null ? l.duration_hrs + ' h' : '—'}</td>
        <td>${l.initialBDV_kV != null ? l.initialBDV_kV : '—'}</td>
        <td><strong>${l.finalBDV_kV != null ? l.finalBDV_kV : '—'}</strong></td>
        <td>${l.initialMoisture_ppm != null ? l.initialMoisture_ppm : '—'}</td>
        <td><strong>${l.finalMoisture_ppm != null ? l.finalMoisture_ppm : '—'}</strong></td>
        <td>${l.bdvImprovement_pct != null ? l.bdvImprovement_pct + '%' : '—'}</td>
        <td>${op ? op.fullName : '—'}</td>
      </tr>`;
    }).join('');

    const acceptance = latest && latest.finalBDV_kV != null
      ? (_bdvStatus(latest.finalBDV_kV, thresh) === 'PASS'
          ? `<span class="csp-style-a6ca92935a">ACCEPTED — ${latest.finalBDV_kV} kV ≥ ${thresh} kV</span>`
          : `<span class="csp-style-42f8ef6805">NOT ACCEPTED — ${latest.finalBDV_kV} kV &lt; ${thresh} kV required</span>`)
      : '—';

    const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Oil Treatment Report — ${tr.tagNumber}</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 11px; margin: 0; padding: 18mm 16mm; color: #111; }
  h1 { font-size: 17px; margin: 0 0 3px; }
  h2 { font-size: 12px; font-weight: normal; color: #555; margin: 0 0 14px; }
  .header { border-bottom: 2px solid #1e40af; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; }
  .logo-block { font-size: 10px; color: #666; text-align: right; }
  .info-grid { display: grid; grid-template-columns: repeat(3,1fr); gap: 6px 16px; margin-bottom: 14px; }
  .info-item label { display: block; font-size: 9px; text-transform: uppercase; letter-spacing: .05em; color: #888; margin-bottom: 1px; }
  .info-item span  { font-weight: bold; }
  .section-title { font-size: 10px; font-weight: bold; text-transform: uppercase; letter-spacing: .06em; color: #555; margin: 12px 0 5px; border-bottom: 1px solid #e5e7eb; padding-bottom: 3px; }
  table { width: 100%; border-collapse: collapse; font-size: 10px; margin-bottom: 14px; }
  th { background: #eff6ff; padding: 5px 7px; text-align: left; border: 1px solid #dde; font-size: 9px; }
  td { padding: 4px 7px; border: 1px solid #e5e7eb; vertical-align: top; }
  .acceptance-box { border: 1px solid #d1d5db; border-radius: 5px; padding: 8px 12px; margin-bottom: 14px; font-size: 12px; }
  .sig-row { display: flex; gap: 32px; margin-top: 22px; }
  .sig-block { flex: 1; border-top: 1px solid #333; padding-top: 5px; font-size: 10px; }
  .sig-name { font-weight: bold; margin-bottom: 2px; }
  @media print { body { padding: 0; } }
</style></head>
<body>
  <div class="header">
    <div>
      <h1>Oil Filtration &amp; Treatment Report</h1>
      <h2>${tr.tagNumber} — ${tr.serialNumber}</h2>
    </div>
    <div class="logo-block">
      ${proj ? proj.projectCode + '<br>' : ''}
      Report Date: ${fmtDate(now())}
    </div>
  </div>

  <div class="section-title">Transformer Details</div>
  <div class="info-grid">
    <div class="info-item"><label>Tag Number</label><span>${tr.tagNumber}</span></div>
    <div class="info-item"><label>Serial Number</label><span>${tr.serialNumber}</span></div>
    <div class="info-item"><label>MVA Rating</label><span>${tr.mvaRating} MVA</span></div>
    <div class="info-item"><label>Voltage Class</label><span>${kvClass || '—'}</span></div>
    <div class="info-item"><label>BDV Minimum Threshold</label><span>${thresh} kV</span></div>
    <div class="info-item"><label>Total Completed Sessions</label><span>${logs.length}</span></div>
  </div>

  <div class="section-title">Final Oil Acceptance Status</div>
  <div class="acceptance-box">${acceptance}</div>

  <div class="section-title">Completed Treatment Sessions</div>
  <table>
    <thead><tr>
      <th>Code</th><th>Date</th><th>Type</th><th>Duration</th>
      <th>Initial BDV (kV)</th><th>Final BDV (kV)</th>
      <th>Init. Moisture (ppm)</th><th>Final Moisture (ppm)</th>
      <th>BDV Improvement</th><th>Operator</th>
    </tr></thead>
    <tbody>${rows || '<tr><td class="csp-style-2a60f4d510" colspan="10">No completed sessions</td></tr>'}</tbody>
  </table>

  <div class="sig-row">
    <div class="sig-block">
      <div class="sig-name">Oil Treatment Supervisor</div>
      <div class="csp-style-ef58e70dda">Signature / Date</div>
    </div>
    <div class="sig-block">
      <div class="sig-name">Test &amp; Commissioning Engineer</div>
      <div class="csp-style-ef58e70dda">Signature / Date</div>
    </div>
    <div class="sig-block">
      <div class="sig-name">Client Representative</div>
      <div class="csp-style-ef58e70dda">Signature / Date</div>
    </div>
  </div>
</body></html>`;

    const win = window.open('', '_blank', 'width=900,height=700');
    // A blocked pop-up returned null and the next line threw, so the button
    // appeared to do nothing at all. Tell the user what happened.
    if (!win) { toast('Pop-up blocked — please allow pop-ups for this site and try again', 'warning'); return; }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  }

  return {
    render,
    openAddModal,
    createLog,
    updateStatus,
    deleteLog,
    printReport,
  };
})();
