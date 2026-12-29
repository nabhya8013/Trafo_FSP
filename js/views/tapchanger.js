/**
 * views/tapchanger.js — Tap Changer (OLTC) Log
 *
 * Tracks on-load tap changer operations, contact wear, oil condition,
 * and maintenance history per transformer. Includes an SVG wear-trend
 * line chart (last 10 CONTACT_WEAR_CHECK entries), a tap-position
 * visualiser, and a maintenance progress bar.
 *
 * Tables:
 *   oltcLog      — per-entry operation/maintenance log
 *   oltcSettings — one record per transformer (make, model, intervals)
 */

const ViewTapChanger = globalThis.ViewTapChanger = (() => {

  /* ── Constants ──────────────────────────────────────────────────────── */

  const ENTRY_TYPES = [
    'OPERATION_COUNT',
    'CONTACT_WEAR_CHECK',
    'OIL_SAMPLE',
    'MAINTENANCE',
    'ADJUSTMENT',
    'FAULT',
  ];

  const ENTRY_ICONS = {
    OPERATION_COUNT:    '🔢',
    CONTACT_WEAR_CHECK: '🔍',
    OIL_SAMPLE:         '🧪',
    MAINTENANCE:        '🔧',
    ADJUSTMENT:         '⚙️',
    FAULT:              '⚠️',
  };

  /* ── Data helpers ────────────────────────────────────────────────────── */

  function _logByTransformer(tid) {
    return DB.filter('oltcLog', e => e.transformerId === tid)
      .sort((a, b) => (b.logDate || '').localeCompare(a.logDate || ''));
  }

  function _settingsFor(tid) {
    return DB.filter('oltcSettings', s => s.transformerId === tid)[0] || null;
  }

  function _fmtDate(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return isNaN(d) ? dateStr : d.toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  function _today() {
    return new Date().toISOString().slice(0, 10);
  }

  /* ── Latest values from log ──────────────────────────────────────────── */

  function _latestWithField(entries, field) {
    return entries.find(e => e[field] != null) || null;
  }

  /* ── Ops to next maintenance ─────────────────────────────────────────── */

  function _opsToMaintenance(settings, currentOps) {
    if (!settings || settings.maintenanceIntervalOps == null) return null;
    const done  = (currentOps || 0) - (settings.lastMaintenanceCount || 0);
    const total = settings.maintenanceIntervalOps;
    const remaining = total - done;
    return { done, total, remaining: Math.max(0, remaining), pct: Math.min(100, (done / total) * 100) };
  }

  /* ── Render entry point ──────────────────────────────────────────────── */

  function render(transformerId) {
    if (transformerId) {
      _renderForTransformer(transformerId);
    } else {
      _renderPicker();
    }
  }

  /* ── Picker: all transformers ────────────────────────────────────────── */

  function _renderPicker() {
    setBreadcrumb([{ label: 'Tap Changer Log' }]);

    const transformers = Transformers.all();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Tap Changer (OLTC) Log</div>
          <div class="page-sub">On-load tap changer operation and maintenance tracking</div>
        </div>
      </div>

      ${transformers.length === 0
        ? `<div class="card"><div class="card-body"><div class="empty-state"><p>No transformers found. Add transformers first.</p></div></div></div>`
        : `<div class="card csp-style-b9e7e46305">
            <table class="data-table">
              <thead><tr>
                <th>Tag</th>
                <th>Serial No.</th>
                <th>OLTC Make / Model</th>
                <th>Last Tap Position</th>
                <th>Operation Count</th>
                <th>Contact Wear</th>
                <th>Maintenance Due</th>
                <th>Actions</th>
              </tr></thead>
              <tbody>
                ${transformers.map(t => {
                  const settings = _settingsFor(t.id);
                  const entries  = _logByTransformer(t.id);
                  const latestTap  = _latestWithField(entries, 'tapPosition');
                  const latestOps  = _latestWithField(entries, 'operationCount');
                  const latestWear = _latestWithField(entries, 'contactWearPct');
                  const ops        = latestOps ? latestOps.operationCount : null;
                  const wear       = latestWear ? latestWear.contactWearPct : null;
                  const opsInfo    = settings && ops != null ? _opsToMaintenance(settings, ops) : null;

                  let wearBadge = '<span class="csp-style-e5242a0e2c">—</span>';
                  if (wear != null && settings) {
                    const threshold = settings.alertThresholdPct || 80;
                    if (wear >= 95)        wearBadge = `<span class="badge badge-danger">${wear}%</span>`;
                    else if (wear >= threshold) wearBadge = `<span class="badge badge-warning">${wear}%</span>`;
                    else                   wearBadge = `<span class="badge badge-success">${wear}%</span>`;
                  } else if (wear != null) {
                    wearBadge = `<span class="font-medium">${wear}%</span>`;
                  }

                  let maintenanceBadge = '<span class="csp-style-e5242a0e2c">—</span>';
                  if (opsInfo) {
                    if (opsInfo.remaining <= 0)          maintenanceBadge = `<span class="badge badge-danger">OVERDUE</span>`;
                    else if (opsInfo.pct >= 80)          maintenanceBadge = `<span class="badge badge-warning">${opsInfo.remaining.toLocaleString()} ops</span>`;
                    else                                 maintenanceBadge = `<span class="badge badge-success">${opsInfo.remaining.toLocaleString()} ops</span>`;
                  }

                  return `<tr>
                    <td class="font-medium csp-style-d760798ee1"
                        data-csp-onclick="${sealDelegatedAction`ViewTapChanger.render('${t.id}')`}">${t.tagNumber}</td>
                    <td class="font-mono csp-style-1fe8667280">${t.serialNumber}</td>
                    <td class="csp-style-9bcd21d223">
                      ${settings
                        ? `<span class="csp-style-02a2d333e2">${esc(settings.make || '—')}</span>${settings.model ? ' / ' + esc(settings.model) : ''}`
                        : `<span class="csp-style-e5242a0e2c">Not configured</span>`}
                    </td>
                    <td class="csp-style-91a87015f4">
                      ${latestTap ? `<span class="font-medium">${latestTap.tapPosition}</span>` : `<span class="csp-style-e5242a0e2c">—</span>`}
                    </td>
                    <td class="csp-style-54c2afb7ba">
                      ${ops != null ? `<span class="font-medium">${ops.toLocaleString()}</span>` : `<span class="csp-style-e5242a0e2c">—</span>`}
                    </td>
                    <td>${wearBadge}</td>
                    <td>${maintenanceBadge}</td>
                    <td>
                      <div class="csp-style-5600189ee1">
                        <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.render('${t.id}')`}">View</button>
                        <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.openAddModal('${t.id}')`}">+ Log</button>
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
    `);
  }

  /* ── Full OLTC dashboard for a single transformer ────────────────────── */

  function _renderForTransformer(transformerId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }

    const settings   = _settingsFor(transformerId);
    const entries    = _logByTransformer(transformerId);
    const isAdmin    = Auth.can(['ADMIN']);

    const latestTap  = _latestWithField(entries, 'tapPosition');
    const latestOps  = _latestWithField(entries, 'operationCount');
    const latestWear = _latestWithField(entries, 'contactWearPct');
    const currentOps = latestOps ? latestOps.operationCount : null;
    const currentWear = latestWear ? latestWear.contactWearPct : null;

    const opsInfo    = settings && currentOps != null ? _opsToMaintenance(settings, currentOps) : null;

    const threshold  = settings ? (settings.alertThresholdPct || 80) : 80;
    const wearAlert  = currentWear != null && currentWear >= threshold;
    const wearCrit   = currentWear != null && currentWear >= 95;

    const numTaps    = settings ? (settings.numTaps || 17) : 17;
    const currentTap = latestTap ? latestTap.tapPosition : null;

    const wearChecks = entries
      .filter(e => e.entryType === 'CONTACT_WEAR_CHECK' && e.contactWearPct != null)
      .slice(0, 10)
      .reverse();

    setBreadcrumb([
      { label: 'Tap Changer Log', href: '/tapchanger' },
      { label: t.tagNumber },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">OLTC Dashboard — ${t.tagNumber}</div>
          <div class="page-sub">${t.serialNumber} · ${t.mvaRating} MVA · ${t.kvPrimary} kV primary</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.render()`}">← All Transformers</button>
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.openSettingsModal('${t.id}')`}">⚙ ${settings ? 'Edit Settings' : 'Configure OLTC'}</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.openAddModal('${t.id}')`}">+ Log Entry</button>
        </div>
      </div>

      ${wearCrit
        ? `<div class="alert alert-warning csp-style-a06e16d698">
             <strong>⚠ CRITICAL:</strong> Contact wear at ${currentWear}% — immediate maintenance required.
           </div>`
        : wearAlert
          ? `<div class="alert alert-warning csp-style-363cdaa22c">
               <strong>⚠ Warning:</strong> Contact wear at ${currentWear}% — maintenance threshold of ${threshold}% reached.
             </div>`
          : ''}

      <!-- Settings card -->
      <div class="card mb-4">
        <div class="card-header">
          <h3>OLTC Settings</h3>
          <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.openSettingsModal('${t.id}')`}">${settings ? 'Edit' : 'Configure'}</button>
        </div>
        <div class="card-body">
          ${settings
            ? `<div class="csp-style-e9f9234b40">
                <div><div class="csp-style-5d1d9d66ee">Make</div><div class="csp-style-c4288c8602">${esc(settings.make || '—')}</div></div>
                <div><div class="csp-style-5d1d9d66ee">Model</div><div class="csp-style-c4288c8602">${settings.model || '—'}</div></div>
                <div><div class="csp-style-5d1d9d66ee">Voltage Reg. Range</div><div class="csp-style-c4288c8602">${settings.voltageRegRange != null ? settings.voltageRegRange + '%' : '—'}</div></div>
                <div><div class="csp-style-5d1d9d66ee">Number of Taps</div><div class="csp-style-c4288c8602">${settings.numTaps || '—'}</div></div>
                <div><div class="csp-style-5d1d9d66ee">Nominal Tap</div><div class="csp-style-c4288c8602">${settings.nominalTapPosition || '—'}</div></div>
                <div><div class="csp-style-5d1d9d66ee">Maintenance Interval</div><div class="csp-style-c4288c8602">${settings.maintenanceIntervalOps != null ? settings.maintenanceIntervalOps.toLocaleString() + ' ops' : '—'}</div></div>
                <div><div class="csp-style-5d1d9d66ee">Last Maintenance</div><div class="csp-style-c4288c8602">${_fmtDate(settings.lastMaintenanceAt)}</div></div>
                <div><div class="csp-style-5d1d9d66ee">Wear Alert Threshold</div><div class="csp-style-c4288c8602">${settings.alertThresholdPct != null ? settings.alertThresholdPct + '%' : '80%'}</div></div>
              </div>`
            : `<div class="empty-state"><p>No OLTC settings configured yet.</p><button class="btn btn-primary mt-3" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.openSettingsModal('${t.id}')`}">Configure OLTC</button></div>`}
        </div>
      </div>

      <!-- KPI bar -->
      <div class="csp-style-de49499a17">
        <div class="card csp-style-860db85bee">
          <div class="csp-style-f23931c491">${currentTap != null ? currentTap : '—'}</div>
          <div class="csp-style-a9bfe6ffca">Current Tap Position</div>
        </div>
        <div class="card csp-style-860db85bee">
          <div class="csp-style-f23931c491">${currentOps != null ? currentOps.toLocaleString() : '—'}</div>
          <div class="csp-style-a9bfe6ffca">Cumulative Operations</div>
        </div>
        <div class="card csp-style-860db85bee">
          <div data-csp-style="font-size:1.75rem;font-weight:700;color:${wearCrit ? 'var(--color-danger)' : wearAlert ? '#f59e0b' : 'var(--color-success)'}">
            ${currentWear != null ? currentWear + '%' : '—'}
          </div>
          <div class="csp-style-a9bfe6ffca">Contact Wear</div>
        </div>
        <div class="card csp-style-ea111ff5eb">
          <div class="csp-style-24daccde80">Ops Until Next Maintenance</div>
          ${opsInfo
            ? `<div data-csp-style="font-size:1.1rem;font-weight:700;color:${opsInfo.remaining <= 0 ? 'var(--color-danger)' : opsInfo.pct >= 80 ? '#f59e0b' : 'var(--color-success)'}">
                 ${opsInfo.remaining <= 0 ? 'OVERDUE' : opsInfo.remaining.toLocaleString() + ' ops'}
               </div>
               <div class="csp-style-fcb9a1651e">
                 <div data-csp-style="height:100%;border-radius:4px;width:${opsInfo.pct.toFixed(1)}%;background:${opsInfo.pct >= 100 ? 'var(--color-danger)' : opsInfo.pct >= 80 ? '#f59e0b' : 'var(--color-success)'}"></div>
               </div>
               <div class="csp-style-15cf7bf609">${opsInfo.done.toLocaleString()} / ${opsInfo.total.toLocaleString()} ops since last maintenance</div>`
            : `<div class="csp-style-98638e6a11">Configure settings to track</div>`}
        </div>
      </div>

      <!-- Tap position visualiser -->
      <div class="card mb-4">
        <div class="card-header"><h3>Current Tap Position</h3></div>
        <div class="card-body csp-style-0ddf068bfb">
          ${_buildTapVisualiser(numTaps, currentTap, settings ? settings.nominalTapPosition : null)}
        </div>
      </div>

      <!-- Wear trend chart -->
      <div class="card mb-4">
        <div class="card-header"><h3>Contact Wear Trend (Last 10 Checks)</h3></div>
        <div class="card-body csp-style-0ddf068bfb">
          ${_buildWearChart(wearChecks, settings)}
        </div>
      </div>

      <!-- Full log table -->
      <div class="card">
        <div class="card-header"><h3>Log Entries (${entries.length})</h3></div>
        ${entries.length === 0
          ? `<div class="card-body"><div class="empty-state">
               <p>No OLTC log entries yet.</p>
               <button class="btn btn-primary csp-style-2239d6d55d" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.openAddModal('${t.id}')`}">+ Log First Entry</button>
             </div></div>`
          : `<div class="csp-style-0ddf068bfb">
               <table class="data-table">
                 <thead><tr>
                   <th>Date</th><th>Type</th><th>Tap Pos.</th>
                   <th>Op Count</th><th>Wear %</th><th>BDV (kV)</th>
                   <th>Motor (A)</th><th>Finding</th><th>Performed By</th>
                   ${isAdmin ? '<th></th>' : ''}
                 </tr></thead>
                 <tbody>
                   ${entries.map(e => {
                     const users  = DB.all('users');
                     const perf   = users.find(u => u.id === e.performedById);
                     const wPct   = e.contactWearPct;
                     let wearCell = '<span class="csp-style-e5242a0e2c">—</span>';
                     if (wPct != null) {
                       if (wPct >= 95)          wearCell = `<span class="badge badge-danger">${wPct}%</span>`;
                       else if (wPct >= threshold) wearCell = `<span class="badge badge-warning">${wPct}%</span>`;
                       else                       wearCell = `<span class="font-medium">${wPct}%</span>`;
                     }
                     return `<tr>
                       <td class="csp-style-c96b3499cc">${_fmtDate(e.logDate)}</td>
                       <td class="csp-style-86abdab991">
                         <span class="csp-style-9b0feb0509">${ENTRY_ICONS[e.entryType] || ''}</span>
                         <span class="badge badge-outline csp-style-0da13144de">${(e.entryType || '').replace(/_/g, ' ')}</span>
                       </td>
                       <td class="csp-style-91a87015f4">${e.tapPosition != null ? `<span class="font-mono">${e.tapPosition}</span>` : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                       <td class="csp-style-54c2afb7ba">${e.operationCount != null ? e.operationCount.toLocaleString() : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                       <td>${wearCell}</td>
                       <td class="csp-style-54c2afb7ba">${e.oilBdvKv != null ? e.oilBdvKv : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                       <td class="csp-style-54c2afb7ba">${e.motorCurrentA != null ? e.motorCurrentA : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                       <td class="csp-style-17c4bd7fcf">${e.finding ? esc(e.finding) : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                       <td class="csp-style-9bcd21d223">${perf ? perf.fullName : '—'}</td>
                       ${isAdmin ? `<td><button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewTapChanger.deleteEntry('${e.id}')`}">Delete</button></td>` : ''}
                     </tr>`;
                   }).join('')}
                 </tbody>
               </table>
             </div>`}
      </div>
    `);
  }

  /* ── Tap position SVG visualiser ─────────────────────────────────────── */

  function _buildTapVisualiser(numTaps, currentTap, nominalTap) {
    const n   = Math.max(2, numTaps || 17);
    const W   = Math.max(300, n * 22 + 20);
    const H   = 30;
    const pad = 10;
    const step = (W - 2 * pad) / (n - 1);

    const dots = [];
    for (let i = 1; i <= n; i++) {
      const cx     = pad + (i - 1) * step;
      const cy     = H / 2;
      const isCur  = currentTap === i;
      const isNom  = nominalTap === i;
      const r      = isCur ? 8 : 4;
      const fill   = isCur ? 'var(--color-primary)' : isNom ? '#a3e635' : 'var(--color-border)';
      const stroke = isCur ? 'var(--color-primary)' : isNom ? '#65a30d' : 'var(--color-border)';
      dots.push(`
        <circle cx="${cx.toFixed(1)}" cy="${cy}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.5">
          <title>Tap ${i}${isCur ? ' (current)' : ''}${isNom ? ' (nominal)' : ''}</title>
        </circle>
        ${isCur
          ? `<text x="${cx.toFixed(1)}" y="${H - 1}" text-anchor="middle" font-size="7.5"
               fill="var(--color-primary)" font-weight="bold">${i}</text>`
          : (i === 1 || i === n || i % 5 === 0)
            ? `<text x="${cx.toFixed(1)}" y="${H - 1}" text-anchor="middle" font-size="7"
                 fill="var(--color-text-muted)">${i}</text>`
            : ''}
      `);
    }

    const lineY = H / 2;
    return `
      <div class="csp-style-e9b63eb746">
        <svg class="csp-style-cee72d1247" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
          <line x1="${pad}" y1="${lineY}" x2="${W - pad}" y2="${lineY}"
                stroke="var(--color-border)" stroke-width="2" stroke-linecap="round"/>
          ${dots.join('')}
        </svg>
        <div class="csp-style-74735935c8">
          <span><span class="csp-style-44e184c2ec"></span>Current tap${currentTap != null ? ' (' + currentTap + ')' : ' (unknown)'}</span>
          ${nominalTap != null ? `<span><span class="csp-style-a39ae16f4f"></span>Nominal tap (${nominalTap})</span>` : ''}
        </div>
      </div>`;
  }

  /* ── Contact wear SVG line chart ─────────────────────────────────────── */

  function _buildWearChart(data, settings) {
    if (data.length < 2) {
      return `<div class="csp-style-2cad0deb55">
        No data — fewer than 2 contact wear check entries recorded
      </div>`;
    }

    const W = 300, H = 60;
    const padL = 30, padR = 10, padT = 6, padB = 18;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;
    const threshold = settings ? (settings.alertThresholdPct || 80) : 80;

    const maxVal = 100, minVal = 0;
    const xPt = i => padL + (i / (data.length - 1)) * chartW;
    const yPt = v => padT + chartH - ((parseFloat(v) - minVal) / (maxVal - minVal)) * chartH;

    const points = data.map((e, i) => `${xPt(i).toFixed(1)},${yPt(e.contactWearPct).toFixed(1)}`).join(' ');
    const yThresh = yPt(threshold).toFixed(1);
    const y95     = yPt(95).toFixed(1);

    const dots = data.map((e, i) => {
      const v   = e.contactWearPct;
      const cx  = xPt(i).toFixed(1);
      const cy  = yPt(v).toFixed(1);
      const col = v >= 95 ? 'var(--color-danger)' : v >= threshold ? '#f59e0b' : 'var(--color-success)';
      return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="${col}" stroke="#fff" stroke-width="1.5">
        <title>${_fmtDate(e.logDate)}: ${v}%</title>
      </circle>`;
    }).join('');

    const yLabels = [0, 25, 50, 75, 100];

    return `<svg class="csp-style-5970bc636a" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <!-- Threshold zones -->
      <rect x="${padL}" y="${padT}" width="${chartW}" height="${(yPt(threshold) - padT).toFixed(1)}"
            fill="rgba(34,197,94,.05)"/>
      <rect x="${padL}" y="${yThresh}" width="${chartW}" height="${(yPt(95) - yPt(threshold)).toFixed(1)}"
            fill="rgba(245,158,11,.07)"/>
      <rect x="${padL}" y="${y95}" width="${chartW}" height="${(padT + chartH - yPt(95)).toFixed(1)}"
            fill="rgba(239,68,68,.07)"/>

      <!-- Threshold lines -->
      <line x1="${padL}" y1="${yThresh}" x2="${W - padR}" y2="${yThresh}"
            stroke="rgba(245,158,11,.6)" stroke-width="1" stroke-dasharray="4,3"/>
      <text x="${padL - 3}" y="${yThresh}" text-anchor="end" font-size="7.5"
            fill="rgba(245,158,11,.9)" dominant-baseline="middle">${threshold}</text>

      <line x1="${padL}" y1="${y95}" x2="${W - padR}" y2="${y95}"
            stroke="rgba(239,68,68,.6)" stroke-width="1" stroke-dasharray="4,3"/>
      <text x="${padL - 3}" y="${y95}" text-anchor="end" font-size="7.5"
            fill="rgba(239,68,68,.9)" dominant-baseline="middle">95</text>

      <!-- Y-axis labels -->
      ${yLabels.map(v => `<text x="${padL - 3}" y="${yPt(v).toFixed(1)}" text-anchor="end" font-size="7.5"
        fill="var(--color-text-muted)" dominant-baseline="middle">${v}</text>`).join('')}

      <!-- X-axis date labels -->
      ${data.map((e, i) => {
        if (data.length > 5 && i % 2 !== 0 && i !== data.length - 1) return '';
        const lbl = new Date(e.logDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
        return `<text x="${xPt(i).toFixed(1)}" y="${H - 3}" text-anchor="middle" font-size="7"
          fill="var(--color-text-muted)">${lbl}</text>`;
      }).join('')}

      <!-- Wear polyline -->
      <polyline points="${points}" fill="none" stroke="var(--color-primary)" stroke-width="2"
                stroke-linejoin="round" stroke-linecap="round"/>

      <!-- Data dots -->
      ${dots}

      <!-- Y-axis label -->
      <text x="9" y="${(H / 2).toFixed(1)}" text-anchor="middle" font-size="7.5"
            fill="var(--color-text-muted)" transform="rotate(-90,9,${(H / 2).toFixed(1)})">%</text>
    </svg>`;
  }

  /* ── Settings modal ──────────────────────────────────────────────────── */

  function openSettingsModal(transformerId) {
    const t   = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }
    const s   = _settingsFor(transformerId) || {};

    Modal.open(`OLTC Settings — ${t.tagNumber}`, `
      <form id="oltc-settings-form">
        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="os-make" class="form-label">Make</label>
            <input id="os-make" class="form-control" type="text" placeholder="e.g. Maschinenfabrik Reinhausen" value="${esc(s.make || '')}">
          </div>
          <div class="form-group">
            <label for="os-model" class="form-label">Model</label>
            <input id="os-model" class="form-control" type="text" placeholder="e.g. OILTAP M" value="${s.model || ''}">
          </div>
        </div>
        <div class="csp-style-02c5db5b66">
          <div class="form-group">
            <label for="os-reg-range" class="form-label">Voltage Reg. Range (%)</label>
            <input id="os-reg-range" class="form-control" type="number" step="0.1" min="0" placeholder="e.g. 10" value="${s.voltageRegRange != null ? s.voltageRegRange : ''}">
          </div>
          <div class="form-group">
            <label for="os-num-taps" class="form-label">Number of Taps</label>
            <input id="os-num-taps" class="form-control" type="number" min="2" max="33" placeholder="e.g. 17" value="${s.numTaps != null ? s.numTaps : ''}">
          </div>
          <div class="form-group">
            <label for="os-nominal-tap" class="form-label">Nominal Tap Position</label>
            <input id="os-nominal-tap" class="form-control" type="number" min="1" max="33" placeholder="e.g. 9" value="${s.nominalTapPosition != null ? s.nominalTapPosition : ''}">
          </div>
        </div>
        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="os-maint-interval" class="form-label">Maintenance Interval (ops)</label>
            <input id="os-maint-interval" class="form-control" type="number" min="1" placeholder="e.g. 50000" value="${s.maintenanceIntervalOps != null ? s.maintenanceIntervalOps : ''}">
          </div>
          <div class="form-group">
            <label for="os-alert-threshold" class="form-label">Wear Alert Threshold (%)</label>
            <input id="os-alert-threshold" class="form-control" type="number" min="0" max="100" step="1" placeholder="80" value="${s.alertThresholdPct != null ? s.alertThresholdPct : 80}">
          </div>
        </div>
        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="os-last-maint-date" class="form-label">Last Maintenance Date</label>
            <input id="os-last-maint-date" class="form-control" type="date" value="${s.lastMaintenanceAt ? s.lastMaintenanceAt.slice(0, 10) : ''}">
          </div>
          <div class="form-group">
            <label for="os-last-maint-count" class="form-label">Op Count at Last Maintenance</label>
            <input id="os-last-maint-count" class="form-control" type="number" min="0" placeholder="e.g. 120000" value="${s.lastMaintenanceCount != null ? s.lastMaintenanceCount : ''}">
          </div>
        </div>
        <div class="csp-style-10b611db3c">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Settings</button>
        </div>
      </form>
    `, 'lg');

    document.getElementById('oltc-settings-form').addEventListener('submit', e => {
      e.preventDefault();
      saveSettings(transformerId);
    });
  }

  /* ── Save (upsert) settings ──────────────────────────────────────────── */

  function saveSettings(transformerId) {
    const u   = Auth.currentUser();
    const now = new Date().toISOString();

    const patch = {
      transformerId,
      make:                 document.getElementById('os-make')?.value?.trim() || null,
      model:                document.getElementById('os-model')?.value?.trim() || null,
      voltageRegRange:      parseFloat(document.getElementById('os-reg-range')?.value) || null,
      numTaps:              parseInt(document.getElementById('os-num-taps')?.value, 10) || null,
      nominalTapPosition:   parseInt(document.getElementById('os-nominal-tap')?.value, 10) || null,
      maintenanceIntervalOps: parseInt(document.getElementById('os-maint-interval')?.value, 10) || null,
      alertThresholdPct:    parseInt(document.getElementById('os-alert-threshold')?.value, 10) || 80,
      lastMaintenanceAt:    document.getElementById('os-last-maint-date')?.value || null,
      lastMaintenanceCount: parseInt(document.getElementById('os-last-maint-count')?.value, 10) || null,
      updatedAt:            now,
    };

    if (patch.numTaps && patch.nominalTapPosition && patch.nominalTapPosition > patch.numTaps) {
      toast('Nominal tap position cannot exceed the number of taps', 'warning');
      return;
    }

    const existing = _settingsFor(transformerId);

    if (existing) {
      DB.update('oltcSettings', existing.id, patch);
      DB.audit(u.id, 'OLTCSettings', existing.id, 'UPDATE', existing, { ...existing, ...patch });
    } else {
      const rec = DB.insert('oltcSettings', { ...patch, createdAt: now });
      DB.audit(u.id, 'OLTCSettings', rec.id, 'CREATE', null, rec);
    }

    Modal.close();
    toast('OLTC settings saved', 'success');
    _renderForTransformer(transformerId);
  }

  /* ── Add log entry modal ─────────────────────────────────────────────── */

  function openAddModal(transformerId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }

    const workOrders = DB.filter('workOrders', wo => wo.transformerId === transformerId);
    const users      = DB.all('users').filter(u => u.isActive);
    const maxTap     = _settingsFor(transformerId)?.numTaps || 33;

    Modal.open(`Log OLTC Entry — ${t.tagNumber}`, `
      <form id="oltc-add-form">
        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="oe-type" class="form-label">Entry Type *</label>
            <select id="oe-type" class="form-control" required data-csp-onchange="${sealDelegatedAction`ViewTapChanger._onEntryTypeChange()`}">
              ${ENTRY_TYPES.map(et => `<option value="${et}">${ENTRY_ICONS[et]} ${et.replace(/_/g, ' ')}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="oe-date" class="form-label">Log Date *</label>
            <input id="oe-date" class="form-control" type="date" required value="${_today()}">
          </div>
        </div>

        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="oe-tap-position" class="form-label">Tap Position</label>
            <input id="oe-tap-position" class="form-control" type="number" min="1" max="${maxTap}" placeholder="e.g. 9">
          </div>
          <div class="form-group">
            <label for="oe-op-count" class="form-label">Operation Count (cumulative)</label>
            <input id="oe-op-count" class="form-control" type="number" min="0" placeholder="e.g. 132500">
          </div>
        </div>

        <!-- CONTACT_WEAR_CHECK fields -->
        <div class="csp-style-6b99de8b69" id="oe-wear-fields">
          <div class="form-group">
            <label for="oe-contact-wear" class="form-label">Contact Wear (%)</label>
            <input id="oe-contact-wear" class="form-control" type="number" min="0" max="100" step="0.1" placeholder="e.g. 42.5">
          </div>
        </div>

        <!-- OIL_SAMPLE fields -->
        <div class="csp-style-6b99de8b69" id="oe-oil-fields">
          <div class="csp-style-f1117a4a4f">
            <div class="form-group">
              <label for="oe-bdv" class="form-label">Oil BDV (kV)</label>
              <input id="oe-bdv" class="form-control" type="number" step="0.1" min="0" placeholder="e.g. 45">
            </div>
            <div class="form-group">
              <label for="oe-dielec" class="form-label">Dielectric Strength (kV)</label>
              <input id="oe-dielec" class="form-control" type="number" step="0.1" min="0" placeholder="e.g. 40">
            </div>
          </div>
        </div>

        <!-- MAINTENANCE fields -->
        <div class="csp-style-6b99de8b69" id="oe-maint-fields">
          <div class="csp-style-f1117a4a4f">
            <div class="form-group">
              <label for="oe-motor-current" class="form-label">Motor Current (A)</label>
              <input id="oe-motor-current" class="form-control" type="number" step="0.01" min="0" placeholder="e.g. 3.2">
            </div>
            <div class="form-group">
              <label for="oe-trans-res" class="form-label">Transition Resistance (Ω)</label>
              <input id="oe-trans-res" class="form-control" type="number" step="0.001" min="0" placeholder="e.g. 0.025">
            </div>
          </div>
        </div>

        <div class="form-group">
          <label for="oe-finding" class="form-label">Finding</label>
          <textarea id="oe-finding" class="form-control" rows="2" placeholder="Observations, anomalies, condition notes…"></textarea>
        </div>

        <div class="form-group">
          <label for="oe-action-taken" class="form-label">Action Taken</label>
          <textarea id="oe-action-taken" class="form-control" rows="2" placeholder="Corrective or preventive actions performed…"></textarea>
        </div>

        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="oe-performer" class="form-label">Performed By *</label>
            <select id="oe-performer" class="form-control" required>
              <option value="">Select person</option>
              ${users.map(u => `<option value="${u.id}">${esc(u.fullName)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="oe-wo" class="form-label">Work Order (optional)</label>
            <select id="oe-wo" class="form-control">
              <option value="">— Not linked —</option>
              ${workOrders.map(wo => `<option value="${wo.id}">${wo.workOrderCode}${wo.type ? ' — ' + wo.type.replace(/_/g, ' ') : ''}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="csp-style-10b611db3c">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Entry</button>
        </div>
      </form>
    `, 'lg');

    document.getElementById('oltc-add-form').addEventListener('submit', e => {
      e.preventDefault();
      createEntry(transformerId);
    });

    // Set initial conditional field visibility
    _onEntryTypeChange();
  }

  /* ── Toggle conditional fields ───────────────────────────────────────── */

  function _onEntryTypeChange() {
    const sel = document.getElementById('oe-type');
    if (!sel) return;
    const type = sel.value;

    const wearFields  = document.getElementById('oe-wear-fields');
    const oilFields   = document.getElementById('oe-oil-fields');
    const maintFields = document.getElementById('oe-maint-fields');

    if (wearFields)  wearFields.style.display  = type === 'CONTACT_WEAR_CHECK' ? 'block' : 'none';
    if (oilFields)   oilFields.style.display   = type === 'OIL_SAMPLE'         ? 'block' : 'none';
    if (maintFields) maintFields.style.display = type === 'MAINTENANCE'        ? 'block' : 'none';
  }

  /* ── Create log entry ────────────────────────────────────────────────── */

  function createEntry(transformerId) {
    const u = Auth.currentUser();

    const performedById = document.getElementById('oe-performer')?.value;
    if (!performedById) { toast('Select who performed this entry', 'warning'); return; }

    const entryType = document.getElementById('oe-type')?.value;
    const isWear    = entryType === 'CONTACT_WEAR_CHECK';
    const isOil     = entryType === 'OIL_SAMPLE';
    const isMaint   = entryType === 'MAINTENANCE';

    const num = (id, int) => {
      const raw = document.getElementById(id)?.value;
      if (raw === '' || raw == null) return null;
      const n = int ? parseInt(raw, 10) : parseFloat(raw);
      return isNaN(n) ? null : n;
    };

    const contactWearPct = isWear ? num('oe-contact-wear') : null;
    if (isWear && contactWearPct == null) { toast('Enter the contact wear reading', 'warning'); return; }

    const tapPosition = num('oe-tap-position', true);
    const numTaps     = _settingsFor(transformerId)?.numTaps;
    if (tapPosition != null && numTaps && (tapPosition < 1 || tapPosition > numTaps)) {
      toast(`Tap position must be between 1 and ${numTaps}`, 'warning');
      return;
    }

    const rec = DB.insert('oltcLog', {
      transformerId,
      workOrderId:           document.getElementById('oe-wo')?.value || null,
      entryType,
      logDate:               document.getElementById('oe-date')?.value || _today(),
      tapPosition,
      operationCount:        num('oe-op-count', true),
      contactWearPct,
      oilBdvKv:              isOil ? num('oe-bdv') : null,
      dielectricStrengthKv:  isOil ? num('oe-dielec') : null,
      motorCurrentA:         isMaint ? num('oe-motor-current') : null,
      transitionResistanceOhm: isMaint ? num('oe-trans-res') : null,
      finding:               document.getElementById('oe-finding')?.value?.trim() || null,
      actionTaken:           document.getElementById('oe-action-taken')?.value?.trim() || null,
      performedById,
      createdAt:             new Date().toISOString(),
      updatedAt:             new Date().toISOString(),
    });

    DB.audit(u.id, 'OLTCLog', rec.id, 'CREATE', null, rec);

    // Wear alert on save
    if (contactWearPct != null) {
      const settings  = _settingsFor(transformerId);
      const threshold = settings ? (settings.alertThresholdPct || 80) : 80;
      if (contactWearPct >= 95) {
        toast(`⚠ CRITICAL: Contact wear at ${contactWearPct}% — schedule immediate maintenance`, 'danger');
      } else if (contactWearPct >= threshold) {
        toast(`⚠ Warning: Contact wear at ${contactWearPct}% — maintenance threshold reached`, 'warning');
      }
    }

    Modal.close();
    toast('OLTC log entry saved', 'success');
    _renderForTransformer(transformerId);
  }

  /* ── Delete entry (ADMIN only) ───────────────────────────────────────── */

  function deleteEntry(id) {
    if (!Auth.can(['ADMIN'])) { toast('Only admins can delete OLTC log entries', 'danger'); return; }

    const e = DB.find('oltcLog', id);
    if (!e) { toast('Entry not found', 'danger'); return; }

    Modal.confirmDanger('Delete OLTC Entry', `Delete this ${(e.entryType || '').replace(/_/g, ' ')} entry from ${_fmtDate(e.logDate)}? This cannot be undone.`, () => {
      const u = Auth.currentUser();
      DB.audit(u.id, 'OLTCLog', id, 'DELETE', e, null);
      DB.delete('oltcLog', id);
      toast('OLTC entry deleted', 'success');
      _renderForTransformer(e.transformerId);
    });
  }

  /* ── Public API ──────────────────────────────────────────────────────── */

  return {
    render,
    openSettingsModal,
    saveSettings,
    openAddModal,
    createEntry,
    deleteEntry,
    _onEntryTypeChange,
  };

})();
