/**
 * views/erectionlog.js — Mechanical Installation Progress Log
 *
 * Tracks day-by-day mechanical installation activities for transformer commissioning.
 * Provides per-transformer progress bars, activity-category cards, timeline list,
 * Gantt SVG, delay analysis bar chart, and S-curve SVG.
 *
 * Table: erectionLogs
 * Fields: id, logCode, projectId, transformerId, workOrderId, logDate, shift,
 *         supervisorId, crewSize, activityCategory, activityDescription,
 *         completionPercent, materialUsed, equipmentUsed, issuesEncountered,
 *         delayHours, weatherCondition, nextDayPlan, safetyObservations,
 *         photosCount, status
 */

const ViewErectionLog = globalThis.ViewErectionLog = (() => {

  const ACTIVITY_CATEGORIES = [
    'FOUNDATION', 'TANK_POSITIONING', 'CORE_ASSEMBLY', 'BUSHING_INSTALLATION',
    'RADIATOR_ASSEMBLY', 'CONSERVATOR_INSTALLATION', 'BUCHHOLZ_FITTING',
    'CABLE_TERMINATION', 'EARTHING', 'OIL_FILLING', 'FITMENTS',
    'CONTROL_PANEL', 'MISC',
  ];

  const CATEGORY_LABELS = {
    FOUNDATION:                'Foundation',
    TANK_POSITIONING:          'Tank Positioning',
    CORE_ASSEMBLY:             'Core Assembly',
    BUSHING_INSTALLATION:      'Bushing Installation',
    RADIATOR_ASSEMBLY:         'Radiator Assembly',
    CONSERVATOR_INSTALLATION:  'Conservator Installation',
    BUCHHOLZ_FITTING:          'Buchholz Fitting',
    CABLE_TERMINATION:         'Cable Termination',
    EARTHING:                  'Earthing',
    OIL_FILLING:               'Oil Filling',
    FITMENTS:                  'Fitments',
    CONTROL_PANEL:             'Control Panel',
    MISC:                      'Miscellaneous',
  };

  const CATEGORY_COLORS = {
    FOUNDATION:                '#6366f1',
    TANK_POSITIONING:          '#f59e0b',
    CORE_ASSEMBLY:             '#10b981',
    BUSHING_INSTALLATION:      '#ef4444',
    RADIATOR_ASSEMBLY:         '#06b6d4',
    CONSERVATOR_INSTALLATION:  '#8b5cf6',
    BUCHHOLZ_FITTING:          '#f97316',
    CABLE_TERMINATION:         '#3b82f6',
    EARTHING:                  '#84cc16',
    OIL_FILLING:               '#78716c',
    FITMENTS:                  '#ec4899',
    CONTROL_PANEL:             '#0ea5e9',
    MISC:                      '#94a3b8',
  };

  const SHIFTS = ['DAY', 'NIGHT'];

  const WEATHER_CONDITIONS = [
    'CLEAR', 'PARTLY_CLOUDY', 'CLOUDY', 'LIGHT_RAIN',
    'HEAVY_RAIN', 'STORMY', 'FOG', 'HOT',
  ];

  /* ── Helpers ──────────────────────────────────────────────────────────── */

  function todayStr() { return new Date().toISOString().slice(0, 10); }

  function _fmtDate(str) {
    if (!str) return '—';
    return new Date(str).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  const SEED_ACTIVITY_CATEGORY = { FOUNDATION_CIVIL_CHECK: 'FOUNDATION', MAIN_TANK_PLACEMENT: 'TANK_POSITIONING' };

  function withSeedFields(l) {
    if (l.activityCategory) return l;
    const o = { ...l };
    o.activityCategory = ACTIVITY_CATEGORIES.includes(l.activity) ? l.activity : (SEED_ACTIVITY_CATEGORY[l.activity] || 'MISC');
    if (o.activityDescription == null && l.description != null) o.activityDescription = l.description;
    if (!o.supervisorId && l.supervisedById) o.supervisorId = l.supervisedById;
    if (!o.shift) o.shift = 'DAY';
    if (o.completionPercent == null) o.completionPercent = l.status === 'COMPLETED' ? 100 : 0;
    return o;
  }

  function logsForTransformer(transformerId) {
    return DB.all('erectionLogs')
      .filter(l => l.transformerId === transformerId)
      .map(withSeedFields)
      .sort((a, b) => (b.logDate || '').localeCompare(a.logDate || ''));
  }

  function logsForProject(projectId) {
    return DB.all('erectionLogs').filter(l => l.projectId === projectId).map(withSeedFields);
  }

  function nextLogCode() {
    const all = DB.all('erectionLogs');
    const nums = all
      .map(l => parseInt((l.logCode || '').replace('ERL-', ''), 10))
      .filter(n => !isNaN(n));
    const next = nums.length ? Math.max(...nums) + 1 : 1;
    return 'ERL-' + String(next).padStart(3, '0');
  }

  function overallProgress(transformerId) {
    const cp = categoryProgress(transformerId);
    return Math.round(ACTIVITY_CATEGORIES.reduce((s, c) => s + (cp[c] || 0), 0) / ACTIVITY_CATEGORIES.length);
  }

  function categoryProgress(transformerId) {
    const logs = logsForTransformer(transformerId);
    const result = {};
    ACTIVITY_CATEGORIES.forEach(cat => { result[cat] = 0; });
    logs.forEach(l => {
      const cat = l.activityCategory;
      if (cat && (l.completionPercent || 0) > (result[cat] || 0)) {
        result[cat] = l.completionPercent || 0;
      }
    });
    return result;
  }

  function progressBar(pct, color) {
    const p = Math.max(0, Math.min(100, pct || 0));
    const col = color || 'var(--color-primary)';
    return `<div class="csp-style-0fec261b24">
      <div data-csp-style="background:${col};width:${p}%;height:100%;border-radius:99px;transition:width .3s;"></div>
    </div>`;
  }

  function shiftBadge(shift) {
    return shift === 'NIGHT'
      ? `<span class="badge csp-style-302f5379b9">NIGHT</span>`
      : `<span class="badge csp-style-658d20698f">DAY</span>`;
  }

  function statusBadge(st) {
    return st === 'CLOSED' || st === 'COMPLETED'
      ? `<span class="badge badge-success">${st === 'COMPLETED' ? 'COMPLETED' : 'CLOSED'}</span>`
      : `<span class="badge badge-outline">OPEN</span>`;
  }

  function userName(id) {
    if (!id) return '—';
    const u = DB.find('users', id);
    return u ? (u.fullName || u.name || id) : id;
  }

  function woOptions(projectId, sel) {
    const wos = DB.all('workOrders').filter(w => w.projectId === projectId);
    return `<option value="">— None —</option>` +
      wos.map(w => `<option value="${w.id}" ${sel === w.id ? 'selected' : ''}>${w.workOrderCode || w.id}</option>`).join('');
  }

  function supervisorOptions(sel) {
    const users = DB.all('users');
    return `<option value="">— Select —</option>` +
      users.map(u => `<option value="${u.id}" ${sel === u.id ? 'selected' : ''}>${u.fullName || u.name}</option>`).join('');
  }

  /* ── SVG: Gantt chart ─────────────────────────────────────────────────── */

  function buildGantt(transformerId) {
    const logs = logsForTransformer(transformerId);
    if (!logs.length) return `<div class="empty-state csp-style-0c936fa08a"><p>No log entries yet</p></div>`;

    const byCategory = {};
    logs.forEach(l => {
      if (!byCategory[l.activityCategory]) byCategory[l.activityCategory] = [];
      byCategory[l.activityCategory].push(l.logDate);
    });

    const cats = Object.keys(byCategory);
    if (!cats.length) return '';

    const allDates = logs.map(l => l.logDate).sort();
    const minDate  = new Date(allDates[0]);
    const maxDate  = new Date(allDates[allDates.length - 1]);
    const totalDays = Math.max(1, (maxDate - minDate) / 86400000) + 1;

    const ROW_H = 28, LABEL_W = 170, CHART_W = 560, PAD = 8;
    const svgH = cats.length * ROW_H + 36;

    const bars = cats.map((cat, i) => {
      const dates = byCategory[cat].sort();
      const start = (new Date(dates[0]) - minDate) / 86400000;
      const end   = (new Date(dates[dates.length - 1]) - minDate) / 86400000 + 1;
      const x     = PAD + (start / totalDays) * CHART_W;
      const w     = Math.max(8, (end - start) / totalDays * CHART_W);
      const y     = 30 + i * ROW_H + 4;
      const col   = CATEGORY_COLORS[cat] || '#94a3b8';
      const label = CATEGORY_LABELS[cat] || cat;
      const pct   = categoryProgress(transformerId)[cat] || 0;
      return `
        <text x="${LABEL_W - 6}" y="${y + 11}" text-anchor="end" font-size="11" fill="#64748b">${label}</text>
        <rect x="${LABEL_W + x}" y="${y}" width="${w}" height="18" rx="4" fill="${col}" opacity=".85"/>
        <text x="${LABEL_W + x + w / 2}" y="${y + 12}" text-anchor="middle" font-size="10" fill="#fff" font-weight="600">${pct}%</text>
      `;
    });

    // date axis ticks
    const tickCount = Math.min(6, totalDays);
    const ticks = Array.from({ length: tickCount }, (_, i) => {
      const d = new Date(minDate);
      d.setDate(d.getDate() + Math.round(i * (totalDays - 1) / (tickCount - 1 || 1)));
      const x = LABEL_W + PAD + (i / (tickCount - 1 || 1)) * CHART_W;
      const label = d.toLocaleDateString('en-ZA', { day: '2-digit', month: 'short' });
      return `<text x="${x}" y="18" text-anchor="middle" font-size="10" fill="#94a3b8">${label}</text>
               <line x1="${x}" y1="22" x2="${x}" y2="${svgH - 4}" stroke="#e2e8f0" stroke-width="1"/>`;
    }).join('');

    return `<svg class="csp-style-438a49a3c5" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 ${LABEL_W + CHART_W + PAD * 2} ${svgH}"
             >
      ${ticks}
      ${bars.join('')}
    </svg>`;
  }

  /* ── SVG: S-curve ─────────────────────────────────────────────────────── */

  function buildSCurve(transformerId) {
    const logs = logsForTransformer(transformerId).slice().reverse(); // oldest first
    if (logs.length < 2) return `<div class="empty-state csp-style-ea111ff5eb"><p>Insufficient data for S-curve</p></div>`;

    // Compute cumulative avg completion% per calendar day
    const byDate = {};
    logs.forEach(l => {
      if (!byDate[l.logDate]) byDate[l.logDate] = [];
      byDate[l.logDate].push(l.completionPercent || 0);
    });
    const days = Object.keys(byDate).sort();
    if (days.length < 2) return `<div class="empty-state csp-style-ea111ff5eb"><p>Insufficient data for S-curve</p></div>`;
    const cumulative = [];
    let runningAvg = 0;
    days.forEach(d => {
      const dayAvg = byDate[d].reduce((a, b) => a + b, 0) / byDate[d].length;
      runningAvg = Math.max(runningAvg, dayAvg);
      cumulative.push({ date: d, pct: Math.min(100, runningAvg) });
    });

    const W = 600, H = 200, PAD_L = 40, PAD_B = 30, PAD_T = 12, PAD_R = 20;
    const cW = W - PAD_L - PAD_R;
    const cH = H - PAD_B - PAD_T;
    const n  = cumulative.length;

    const ptArr = cumulative.map((c, i) => {
      const x = PAD_L + (i / Math.max(1, n - 1)) * cW;
      const y = PAD_T + cH - (c.pct / 100) * cH;
      return `${x},${y}`;
    });
    const pts = ptArr.join(' ');

    const areaPath = `M ${PAD_L},${PAD_T + cH} L ${ptArr.join(' L ')} L ${PAD_L + cW},${PAD_T + cH} Z`;

    // Y axis ticks
    const yTicks = [0, 25, 50, 75, 100].map(v => {
      const y = PAD_T + cH - (v / 100) * cH;
      return `<line x1="${PAD_L}" y1="${y}" x2="${PAD_L + cW}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>
              <text x="${PAD_L - 4}" y="${y + 4}" text-anchor="end" font-size="10" fill="#94a3b8">${v}%</text>`;
    }).join('');

    // X axis labels (first, mid, last)
    const xLabels = [0, Math.floor(n / 2), n - 1].filter(i => i < n).map(i => {
      const x = PAD_L + (i / Math.max(1, n - 1)) * cW;
      const d = new Date(cumulative[i].date).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short' });
      return `<text x="${x}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#94a3b8">${d}</text>`;
    }).join('');

    const last = cumulative[cumulative.length - 1];
    const lastX = PAD_L + cW;
    const lastY = PAD_T + cH - (last.pct / 100) * cH;

    return `<svg class="csp-style-eb3d076e4f" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 ${W} ${H}">
      <defs>
        <linearGradient id="scurve-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#6366f1" stop-opacity=".25"/>
          <stop offset="100%" stop-color="#6366f1" stop-opacity=".02"/>
        </linearGradient>
      </defs>
      ${yTicks}
      <path d="${areaPath}" fill="url(#scurve-grad)"/>
      <polyline points="${pts}" fill="none" stroke="#6366f1" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${lastX}" cy="${lastY}" r="4" fill="#6366f1"/>
      <text x="${lastX - 6}" y="${lastY - 8}" text-anchor="end" font-size="11" fill="#6366f1" font-weight="700">${Math.round(last.pct)}%</text>
      ${xLabels}
      <text x="${PAD_L}" y="${PAD_T - 2}" font-size="11" fill="#64748b" font-weight="600">Cumulative Progress (%)</text>
    </svg>`;
  }

  /* ── SVG: Delay bar chart ─────────────────────────────────────────────── */

  function buildDelayChart(transformerId) {
    const logs = logsForTransformer(transformerId);
    const delays = {};
    ACTIVITY_CATEGORIES.forEach(c => { delays[c] = 0; });
    logs.forEach(l => { if (l.activityCategory) delays[l.activityCategory] = (delays[l.activityCategory] || 0) + (l.delayHours || 0); });
    const cats = ACTIVITY_CATEGORIES.filter(c => delays[c] > 0);
    if (!cats.length) return `<p class="csp-style-36730a32e3">No delay hours recorded.</p>`;

    const maxVal = Math.max(...cats.map(c => delays[c]));
    const BAR_H  = 22, LABEL_W = 160, CHART_W = 340, PAD = 6;
    const svgH   = cats.length * (BAR_H + PAD) + 16;

    const bars = cats.map((cat, i) => {
      const val  = delays[cat];
      const w    = Math.max(4, (val / maxVal) * CHART_W);
      const y    = 8 + i * (BAR_H + PAD);
      const col  = CATEGORY_COLORS[cat] || '#94a3b8';
      const label = CATEGORY_LABELS[cat] || cat;
      return `
        <text x="${LABEL_W - 6}" y="${y + 15}" text-anchor="end" font-size="11" fill="#64748b">${label}</text>
        <rect x="${LABEL_W}" y="${y}" width="${w}" height="${BAR_H}" rx="3" fill="${col}" opacity=".85"/>
        <text x="${LABEL_W + w + 5}" y="${y + 15}" font-size="11" fill="#64748b">${val}h</text>
      `;
    }).join('');

    return `<svg class="csp-style-eb3d076e4f" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 ${LABEL_W + CHART_W + 60} ${svgH}">
      ${bars}
    </svg>`;
  }

  /* ── Render: picker ───────────────────────────────────────────────────── */

  function render(transformerId) {
    if (transformerId) { renderForTransformer(transformerId); return; }
    renderPicker();
  }

  function renderPicker() {
    setBreadcrumb([{ label: 'Erection Log' }]);
    const projects = Projects.all();

    const rows = projects.map(p => {
      const txs  = Transformers.all().filter(t => t.projectId === p.id);
      return txs.map(t => {
        const logs    = logsForTransformer(t.id);
        const latest  = logs.length ? _fmtDate(logs[0].logDate) : '—';
        const overall = overallProgress(t.id);
        return `<tr>
          <td>
            <div class="csp-style-b084defed5">${p.projectCode}</div>
            <div class="csp-style-1f055d24db">${esc(p.title || '')}</div>
          </td>
          <td>
            <div class="csp-style-0b749b951e"
                 data-csp-onclick="${sealDelegatedAction`ViewErectionLog.render('${t.id}')`}">${t.serialNumber || t.id}</div>
            <div class="csp-style-1f055d24db">${t.mvaRating ? t.mvaRating + ' MVA' : ''}</div>
          </td>
          <td class="csp-style-505f0aafd1">${logs.length}</td>
          <td class="csp-style-9bcd21d223">${latest}</td>
          <td class="csp-style-4592c743a5">
            ${progressBar(overall, overall >= 80 ? '#22c55e' : overall >= 40 ? '#f59e0b' : '#6366f1')}
            <div class="csp-style-15631ecc7f">${overall}%</div>
          </td>
          <td>
            <div class="csp-style-966656f704">
              <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewErectionLog.render('${t.id}')`}">Open →</button>
              <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewErectionLog.openAddModalGated('${t.id}','${p.id}')`}">+ Log</button>
            </div>
          </td>
        </tr>`;
      }).join('');
    }).join('');

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Mechanical Installation Log</div>
          <div class="page-sub">Day-by-day installation activity tracking per transformer</div>
        </div>
      </div>

      ${!rows
        ? `<div class="empty-state"><p>No transformers found. Create a project and transformers first.</p></div>`
        : `<div class="card csp-style-b9e7e46305">
            <table class="data-table">
              <thead><tr>
                <th>Project</th><th>Transformer</th>
                <th class="csp-style-91a87015f4">Logs</th>
                <th>Latest Entry</th>
                <th>Erection Progress</th>
                <th>Actions</th>
              </tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>`}
    `);
  }

  /* ── Render: per-transformer ──────────────────────────────────────────── */

  function renderForTransformer(transformerId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); render(); return; }

    const proj   = Projects.find(t.projectId);
    const logs   = logsForTransformer(transformerId);
    const overall = overallProgress(transformerId);
    const catPct  = categoryProgress(transformerId);
    const canEdit = Auth.canDo('manageTransformers');

    setBreadcrumb([
      { label: 'Erection Log', href: '/erectionlog' },
      { label: t.serialNumber || transformerId },
    ]);

    const categoryCards = ACTIVITY_CATEGORIES.map(cat => {
      const pct = catPct[cat] || 0;
      const col = CATEGORY_COLORS[cat];
      return `<div class="card csp-style-802458690d">
        <div class="csp-style-87100ba053">
          ${CATEGORY_LABELS[cat]}
        </div>
        <div class="csp-style-878d17de90">
          <svg class="csp-style-b2d26bf531" viewBox="0 0 36 36">
            <circle cx="18" cy="18" r="15.9" fill="none" stroke="#e2e8f0" stroke-width="3"/>
            <circle cx="18" cy="18" r="15.9" fill="none" stroke="${col}" stroke-width="3"
              stroke-dasharray="${pct} ${100 - pct}" stroke-linecap="round"/>
          </svg>
          <div data-csp-style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:.8rem;font-weight:700;color:${col}">
            ${pct}%
          </div>
        </div>
      </div>`;
    }).join('');

    const timelineRows = logs.map(l => {
      const supervisor = userName(l.supervisorId);
      const delay = l.delayHours > 0
        ? `<span class="csp-style-31de665ec6">⚠ ${l.delayHours}h delay</span>`
        : '';
      return `<div class="card" data-csp-style="padding:.9rem 1rem;border-left:4px solid ${CATEGORY_COLORS[l.activityCategory] || '#94a3b8'}">
        <div class="csp-style-2224bd09e0">
          <div>
            <div class="csp-style-dd746be405">
              <span class="csp-style-7039f03654">${_fmtDate(l.logDate)}</span>
              ${shiftBadge(l.shift)}
              ${statusBadge(l.status)}
              <span class="badge badge-outline csp-style-0da13144de">${CATEGORY_LABELS[l.activityCategory] || l.activityCategory || 'Miscellaneous'}</span>
              ${delay}
            </div>
            <div class="csp-style-d6ae4467ba">${l.activityDescription || '—'}</div>
            <div class="csp-style-1f055d24db">
              Supervisor: ${supervisor} &nbsp;|&nbsp; Crew: ${l.crewSize || '—'} &nbsp;|&nbsp; Photos: ${l.photosCount || 0}
            </div>
            ${l.issuesEncountered ? `<div class="csp-style-857623a9aa"><strong>Issues:</strong> ${l.issuesEncountered}</div>` : ''}
            ${l.nextDayPlan ? `<div class="csp-style-1f055d24db"><strong>Next:</strong> ${l.nextDayPlan}</div>` : ''}
          </div>
          <div class="csp-style-c05c6a6a21">
            <div data-csp-style="font-size:.85rem;font-weight:700;color:${CATEGORY_COLORS[l.activityCategory] || '#6366f1'}">${l.completionPercent || 0}%</div>
            <div class="csp-style-2e62f17f77">${l.logCode || '—'}</div>
            ${canEdit && Auth.canDelete(l) ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewErectionLog.deleteLog('${l.id}','${transformerId}')`}">Delete</button>` : ''}
          </div>
        </div>
      </div>`;
    }).join('');

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Installation Log — ${t.serialNumber || transformerId}</div>
          <div class="page-sub">${proj ? proj.projectCode + ' · ' : ''}${t.mvaRating ? t.mvaRating + ' MVA' : ''} ${t.manufacturer || t.make || ''}</div>
        </div>
        <div class="csp-style-48591d9c7d">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewErectionLog.render()`}">← All Transformers</button>
          ${canEdit ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewErectionLog.printReport('${transformerId}')`}">Print Report</button>` : ''}
          ${canEdit ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewErectionLog.openAddModalGated('${transformerId}','${t.projectId}')`}">+ Add Log</button>` : ''}
        </div>
      </div>

      <!-- Overall progress -->
      <div class="card csp-style-584ef1cf79">
        <div class="csp-style-5410d57338">
          <div class="csp-style-6343e6fbba">Overall Erection Progress</div>
          <div data-csp-style="font-size:1.5rem;font-weight:800;color:${overall >= 80 ? '#22c55e' : overall >= 40 ? '#f59e0b' : '#6366f1'}">${overall}%</div>
        </div>
        ${progressBar(overall, overall >= 80 ? '#22c55e' : overall >= 40 ? '#f59e0b' : '#6366f1')}
      </div>

      <!-- Activity category cards -->
      <div class="csp-style-8d49a6a9c9">
        ${categoryCards}
      </div>

      <!-- Tabs -->
      <div class="csp-style-6ee6230e07">
        <button id="erl-tab-timeline" class="btn btn-sm csp-style-102949c169"
          data-csp-onclick="${sealDelegatedAction`ViewErectionLog._switchTab('timeline','${transformerId}')`}">Timeline</button>
        <button id="erl-tab-gantt" class="btn btn-sm btn-outline csp-style-8b42087199"
          data-csp-onclick="${sealDelegatedAction`ViewErectionLog._switchTab('gantt','${transformerId}')`}">Gantt</button>
        <button id="erl-tab-scurve" class="btn btn-sm btn-outline csp-style-8b42087199"
          data-csp-onclick="${sealDelegatedAction`ViewErectionLog._switchTab('scurve','${transformerId}')`}">S-Curve</button>
        <button id="erl-tab-delays" class="btn btn-sm btn-outline csp-style-8b42087199"
          data-csp-onclick="${sealDelegatedAction`ViewErectionLog._switchTab('delays','${transformerId}')`}">Delay Analysis</button>
      </div>

      <div id="erl-panel-timeline">
        ${!logs.length
          ? `<div class="empty-state"><p>No log entries yet.</p>${canEdit ? `<button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewErectionLog.openAddModalGated('${transformerId}','${t.projectId}')`}">+ Create First Log</button>` : ''}</div>`
          : `<div class="csp-style-324965894c">${timelineRows}</div>`}
      </div>

      <div class="csp-style-6b99de8b69" id="erl-panel-gantt">
        <div class="card csp-style-3c409baa37">${buildGantt(transformerId)}</div>
      </div>

      <div class="csp-style-6b99de8b69" id="erl-panel-scurve">
        <div class="card csp-style-3c409baa37">
          <div class="csp-style-450a57f14f">S-Curve — Cumulative Erection Progress</div>
          ${buildSCurve(transformerId)}
        </div>
      </div>

      <div class="csp-style-6b99de8b69" id="erl-panel-delays">
        <div class="card csp-style-3c409baa37">
          <div class="csp-style-450a57f14f">Total Delay Hours by Activity Category</div>
          ${buildDelayChart(transformerId)}
        </div>
      </div>
    `);
  }

  /* ── Tab switcher ─────────────────────────────────────────────────────── */

  function _switchTab(tab, transformerId) {
    ['timeline', 'gantt', 'scurve', 'delays'].forEach(t => {
      const panel = document.getElementById(`erl-panel-${t}`);
      const btn   = document.getElementById(`erl-tab-${t}`);
      if (panel) panel.style.display = t === tab ? '' : 'none';
      if (btn) {
        btn.classList.toggle('btn-outline', t !== tab);
        btn.classList.toggle('btn-primary', t === tab);
      }
    });
  }

  /* ── Gate: prerequisite checks ────────────────────────────────────────── */

  function checkPrerequisites(transformerId) {
    const results = [];

    // 1. Receipt Inspection
    const receipts = DB.all('receiptInspections').filter(r => r.transformerId === transformerId);
    results.push({ label: 'Main Tank Receipt Inspection', ok: receipts.length > 0 });

    // 2. Oil Receipt (OIL_RECEIPT entry in oilLog)
    const oilReceipts = DB.all('oilLog').filter(r => r.transformerId === transformerId && r.entryType === 'OIL_RECEIPT');
    results.push({ label: 'Oil Receipt at Site', ok: oilReceipts.length > 0 });

    // 3. Foundation Checks
    const foundations = DB.all('foundationChecks').filter(r => r.transformerId === transformerId);
    results.push({ label: 'Foundation Checks', ok: foundations.length > 0 });

    // 4. T&P Checks / Tank Checks
    const tankChecks = DB.all('tankChecks').filter(r => r.transformerId === transformerId);
    results.push({ label: 'Main Tank Internal Checks', ok: tankChecks.length > 0 });

    // 5. Device IR Checks
    const devChecks = DB.all('erectionDeviceChecks').filter(r => r.transformerId === transformerId);
    results.push({ label: 'Protective Device IR Checks', ok: devChecks.length > 0 });

    const allPassed = results.every(r => r.ok);
    return { results, allPassed };
  }

  function openAddModalGated(transformerId, projectId) {
    // Only Department Heads (ADMIN, PLANT_HEAD) can override prerequisite gate
    const isDeptHead = Auth.canDo('gateOverride');
    const gate = checkPrerequisites(transformerId);

    if (!gate.allPassed && !isDeptHead) {
      // Show gate failure — cannot proceed
      const failList = gate.results.filter(r => !r.ok).map(r =>
        `<li class="csp-style-2cb6eb9ba8">❌ ${r.label}</li>`
      ).join('');
      const okList = gate.results.filter(r => r.ok).map(r =>
        `<li class="csp-style-79c0b3543a">✅ ${r.label}</li>`
      ).join('');
      Modal.open('Erection Log — Prerequisites Not Met', `
        <div class="csp-style-45d2bbbf1c">
          <p class="csp-style-6b34048425">
            The following prerequisite steps must be completed before erection logging can begin:
          </p>
          <ul class="csp-style-0dba6acc6d">
            ${okList}${failList}
          </ul>
          <p class="csp-style-ec730b8e1e">
            Please complete the above checks first. Contact an Administrator or Plant Head for an override if there are valid reasons to proceed.
          </p>
          <div class="csp-style-b5c9733a73">
            <button class="btn btn-ghost" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Close</button>
          </div>
        </div>
      `);
      return;
    }

    if (!gate.allPassed && isDeptHead) {
      // Dept Head override: show gate warning with reason field
      const failList = gate.results.filter(r => !r.ok).map(r =>
        `<li class="csp-style-4ca936d7f0">⚠️ ${r.label}</li>`
      ).join('');
      Modal.open('Erection Log — Override Required', `
        <div>
          <p class="csp-style-2fd581fcd7">
            The following prerequisites are not complete. As Department Head / Administrator, you may override and proceed, but a reason is required:
          </p>
          <ul class="csp-style-345c0d4f63">${failList}</ul>
          <div class="form-group">
            <label for="erl-gate-reason" class="form-label">Override Reason (mandatory) *</label>
            <textarea id="erl-gate-reason" class="form-control" rows="3" placeholder="Enter the reason for proceeding without completing prerequisites…"></textarea>
          </div>
          <div class="csp-style-762966ae72">
            <button class="btn btn-ghost" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
            <button class="btn btn-warning" data-csp-onclick="${sealDelegatedAction`ViewErectionLog._proceedWithOverride('${transformerId}','${projectId}')`}">Proceed with Override →</button>
          </div>
        </div>
      `);
      return;
    }

    // All prerequisites met — open the log form
    openAddModal(transformerId, projectId);
  }

  function _proceedWithOverride(transformerId, projectId) {
    if (!Auth.canDo('gateOverride')) { toast('Permission denied.', 'error'); return; }
    const reason = document.getElementById('erl-gate-reason')?.value?.trim();
    if (!reason) { toast('Override reason is required.', 'error'); return; }
    const me = Auth.currentUser();
    // Log the override in the audit trail
    DB.audit(me?.id, 'ErectionLog', transformerId, 'GATE_OVERRIDE',
      { prerequisitesNotMet: true },
      { overrideReason: reason, overriddenBy: me?.fullName, overrideAt: now() }
    );
    toast('Override recorded. Proceeding to add log.', 'warning');
    Modal.close();
    openAddModal(transformerId, projectId);
  }

  /* ── Modal: add log ───────────────────────────────────────────────────── */

  function openAddModal(transformerId, projectId) {
    const t    = Transformers.find(transformerId);
    const proj = Projects.find(projectId || (t && t.projectId));
    const pId  = proj ? proj.id : '';

    Modal.open('Add Erection Log Entry', `
      <div class="csp-style-a0e5339fa7">
        <div>
          <label for="erl-logDate" class="form-label">Log Date *</label>
          <input type="date" id="erl-logDate" class="form-input" value="${todayStr()}">
        </div>
        <div>
          <label for="erl-shift" class="form-label">Shift *</label>
          <select id="erl-shift" class="form-input">
            ${SHIFTS.map(s => `<option value="${s}">${s}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="erl-category" class="form-label">Activity Category *</label>
          <select id="erl-category" class="form-input">
            ${ACTIVITY_CATEGORIES.map(c => `<option value="${c}">${CATEGORY_LABELS[c]}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="erl-pct" class="form-label">Completion % *</label>
          <input type="number" id="erl-pct" class="form-input" min="0" max="100" value="0">
        </div>
        <div>
          <label for="erl-supervisor" class="form-label">Supervisor</label>
          <select id="erl-supervisor" class="form-input">${supervisorOptions('')}</select>
        </div>
        <div>
          <label for="erl-crew" class="form-label">Crew Size</label>
          <input type="number" id="erl-crew" class="form-input" min="1" value="1">
        </div>
        <div>
          <label for="erl-wo" class="form-label">Work Order</label>
          <select id="erl-wo" class="form-input">${woOptions(pId, '')}</select>
        </div>
        <div>
          <label for="erl-weather" class="form-label">Weather</label>
          <select id="erl-weather" class="form-input">
            ${WEATHER_CONDITIONS.map(w => `<option value="${w}">${w.replace(/_/g,' ')}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="erl-delay" class="form-label">Delay Hours</label>
          <input type="number" id="erl-delay" class="form-input" min="0" step="0.5" value="0">
        </div>
        <div>
          <label for="erl-photos" class="form-label">Photos Count</label>
          <input type="number" id="erl-photos" class="form-input" min="0" value="0">
        </div>
        <div class="csp-style-068a8ddc17">
          <label for="erl-desc" class="form-label">Activity Description *</label>
          <textarea id="erl-desc" class="form-input" rows="2" placeholder="Describe work done today..."></textarea>
        </div>
        <div class="csp-style-068a8ddc17">
          <label for="erl-materials" class="form-label">Materials Used</label>
          <input type="text" id="erl-materials" class="form-input" placeholder="e.g. Gasket set, bolts M16 x 40 nos">
        </div>
        <div class="csp-style-068a8ddc17">
          <label for="erl-equipment" class="form-label">Equipment Used</label>
          <input type="text" id="erl-equipment" class="form-input" placeholder="e.g. 5T crane, torque wrench">
        </div>
        <div class="csp-style-068a8ddc17">
          <label for="erl-issues" class="form-label">Issues Encountered</label>
          <textarea id="erl-issues" class="form-input" rows="2"></textarea>
        </div>
        <div class="csp-style-068a8ddc17">
          <label for="erl-nextday" class="form-label">Next Day Plan</label>
          <textarea id="erl-nextday" class="form-input" rows="2"></textarea>
        </div>
        <div class="csp-style-068a8ddc17">
          <label for="erl-safety" class="form-label">Safety Observations</label>
          <textarea id="erl-safety" class="form-input" rows="2"></textarea>
        </div>
      </div>
      <div class="csp-style-10b611db3c">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewErectionLog.createLog('${transformerId}','${pId}')`}">Save Log</button>
      </div>
    `, 'lg');
  }

  /* ── CRUD ─────────────────────────────────────────────────────────────── */

  function createLog(transformerId, projectId) {
    const logDate  = document.getElementById('erl-logDate')?.value;
    const desc     = document.getElementById('erl-desc')?.value?.trim();
    const category = document.getElementById('erl-category')?.value;
    const pct      = parseInt(document.getElementById('erl-pct')?.value, 10);

    if (!logDate || !desc || !category) { toast('Date, category and description are required', 'danger'); return; }
    if (isNaN(pct) || pct < 0 || pct > 100) { toast('Completion % must be 0–100', 'danger'); return; }
    const delayRaw  = document.getElementById('erl-delay')?.value;
    const crewRaw   = document.getElementById('erl-crew')?.value;
    const photosRaw = document.getElementById('erl-photos')?.value;
    const delay  = delayRaw === '' || delayRaw == null ? 0 : parseFloat(delayRaw);
    const crew   = crewRaw === '' || crewRaw == null ? 1 : parseInt(crewRaw, 10);
    const photos = photosRaw === '' || photosRaw == null ? 0 : parseInt(photosRaw, 10);
    if (isNaN(delay) || delay < 0) { toast('Delay hours must be 0 or more', 'danger'); return; }
    if (isNaN(crew) || crew < 1) { toast('Crew size must be at least 1', 'danger'); return; }
    if (isNaN(photos) || photos < 0) { toast('Photos count must be 0 or more', 'danger'); return; }

    const actor = Auth.currentUser();
    const id    = uid();
    const rec   = {
      id,
      logCode:             nextLogCode(),
      projectId,
      transformerId,
      workOrderId:         document.getElementById('erl-wo')?.value || null,
      logDate,
      shift:               document.getElementById('erl-shift')?.value || 'DAY',
      supervisorId:        document.getElementById('erl-supervisor')?.value || null,
      crewSize:            crew,
      activityCategory:    category,
      activityDescription: desc,
      completionPercent:   pct,
      materialUsed:        document.getElementById('erl-materials')?.value?.trim() || '',
      equipmentUsed:       document.getElementById('erl-equipment')?.value?.trim() || '',
      issuesEncountered:   document.getElementById('erl-issues')?.value?.trim() || '',
      delayHours:          delay,
      weatherCondition:    document.getElementById('erl-weather')?.value || '',
      nextDayPlan:         document.getElementById('erl-nextday')?.value?.trim() || '',
      safetyObservations:  document.getElementById('erl-safety')?.value?.trim() || '',
      photosCount:         photos,
      status:              'OPEN',
      createdById:         actor?.id,
      createdAt:           now(),
    };

    DB.insert('erectionLogs', rec);
    DB.audit(actor?.id, 'erectionLog', id, 'CREATE', null, rec);
    Modal.close();
    toast('Erection log entry saved', 'success');
    renderForTransformer(transformerId);
  }

  function deleteLog(logId, transformerId) {
    if (Auth.refuseDelete(DB.find('erectionLogs', logId))) return;
    Modal.confirmDanger('Delete Log Entry', 'Delete this log entry? This cannot be undone.', () => {
      const actor = Auth.currentUser();
      const prev  = DB.find('erectionLogs', logId);
      DB.delete('erectionLogs', logId);
      DB.audit(actor?.id, 'erectionLog', logId, 'DELETE', prev, null);
      toast('Log entry deleted', 'success');
      renderForTransformer(transformerId);
    });
  }

  /* ── Print report ─────────────────────────────────────────────────────── */

  function printReport(transformerId) {
    const t     = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }
    const proj  = Projects.find(t.projectId);
    const logs  = logsForTransformer(transformerId).slice().reverse();
    const overall = overallProgress(transformerId);
    const catPct  = categoryProgress(transformerId);

    const catRows = ACTIVITY_CATEGORIES.map(cat => {
      const pct = catPct[cat] || 0;
      const bar = `<div class="csp-style-f5a54ad766">
        <div data-csp-style="background:${CATEGORY_COLORS[cat]};width:${pct}%;height:100%;border-radius:4px;"></div></div>`;
      return `<tr>
        <td>${CATEGORY_LABELS[cat]}</td>
        <td class="csp-style-2acaf3b57e">${bar}</td>
        <td class="csp-style-54c2afb7ba">${pct}%</td>
      </tr>`;
    }).join('');

    const logRows = logs.map(l => `<tr>
      <td>${_fmtDate(l.logDate)}</td>
      <td>${l.shift}</td>
      <td>${CATEGORY_LABELS[l.activityCategory] || l.activityCategory || 'Miscellaneous'}</td>
      <td>${l.activityDescription || '—'}</td>
      <td class="csp-style-54c2afb7ba">${l.completionPercent || 0}%</td>
      <td class="csp-style-54c2afb7ba">${l.delayHours || 0}h</td>
      <td>${l.status}</td>
    </tr>`).join('');

    const win = window.open('', '_blank');
    // A blocked pop-up returned null and the next line threw, so the button
    // appeared to do nothing at all. Tell the user what happened.
    if (!win) { toast('Pop-up blocked — please allow pop-ups for this site and try again', 'warning'); return; }
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
      <title>Erection Progress Report — ${t.serialNumber || transformerId}</title>
      <style>
        body{font-family:Arial,sans-serif;font-size:11px;color:#1a1a1a;margin:0;padding:24px}
        h1{font-size:16px;margin-bottom:4px} h2{font-size:13px;margin:16px 0 6px;border-bottom:2px solid #1a1a1a;padding-bottom:4px}
        table{width:100%;border-collapse:collapse;margin-bottom:12px}
        th{background:#1a1a1a;color:#fff;padding:5px 8px;text-align:left;font-size:10px}
        td{padding:4px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top}
        .meta{display:flex;gap:24px;font-size:11px;color:#4b5563;margin-bottom:12px}
        .overall{font-size:20px;font-weight:800;color:#6366f1}
        @media print{button{display:none}}
      </style></head><body>
      <h1>Mechanical Installation Progress Report</h1>
      <div class="meta">
        <span>Transformer: <strong>${t.serialNumber || transformerId}</strong></span>
        <span>Project: <strong>${proj ? proj.projectCode : '—'}</strong></span>
        <span>Rating: <strong>${t.mvaRating ? t.mvaRating + ' MVA' : '—'}</strong></span>
        <span>Printed: <strong>${_fmtDate(new Date().toISOString().slice(0,10))}</strong></span>
      </div>
      <div class="csp-style-da12f2858b">Overall Erection Progress: <span class="overall">${overall}%</span></div>
      <h2>Activity Category Progress</h2>
      <table><thead><tr><th>Category</th><th>Progress</th><th>%</th></tr></thead><tbody>${catRows}</tbody></table>
      <h2>Log Entries (${logs.length})</h2>
      <table><thead><tr>
        <th>Date</th><th>Shift</th><th>Category</th><th>Description</th><th>%</th><th>Delay</th><th>Status</th>
      </tr></thead><tbody>${logRows}</tbody></table>
      <button class="csp-style-9abe6d99d2" data-csp-onclick="${sealDelegatedAction`window.print()`}">Print / Save PDF</button>
    </body></html>`);
    win.document.close();
  }

  /* ── Public API ───────────────────────────────────────────────────────── */

  return { render, openAddModal, openAddModalGated, _proceedWithOverride, createLog, deleteLog, printReport, _switchTab, checkPrerequisites };

})();
