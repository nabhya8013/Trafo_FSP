/**
 * views/dga.js — Dissolved Gas Analysis with Rogers Ratio & IEC Ratio methods
 */

const ViewDGA = globalThis.ViewDGA = (() => {

  function render(transformerId) {
    setBreadcrumb([{ label: 'DGA Analysis' }]);

    /* ── CUSTOMER_REP data scoping ────────────────────────────────── */
    const user          = Auth.currentUser();
    const isCustomerRep = user?.role === 'CUSTOMER_REP';
    const assignedTid   = user?.assignedTransformerId || null;

    if (isCustomerRep) {
      // Force scope to assigned transformer only; ignore any other requested tid
      transformerId = assignedTid;
    }

    const allTransformers = Transformers.all();
    /* CUSTOMER_REP sees only their assigned transformer in the selector */
    const transformers = isCustomerRep
      ? allTransformers.filter(t => t.id === assignedTid)
      : allTransformers;

    const readings = transformerId
      ? DGAReadings.byTransformer(transformerId)
      : DGAReadings.all().sort((a,b) => String(b.sampledAt || '').localeCompare(String(a.sampledAt || '')));

    const selTransformer = transformerId ? Transformers.find(transformerId) : null;
    const canRecord = Auth.canDo('addTestRecord');

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">DGA Analysis</div>
          <div class="page-sub">Dissolved Gas Analysis — Rogers Ratio &amp; IEC 60599 methods
            ${isCustomerRep && selTransformer ? `<span class="badge badge-default csp-style-10664d47b1">${selTransformer.tagNumber}</span>` : ''}
          </div>
        </div>
        <div class="page-actions">
          ${canRecord ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewDGA.openAddReading('${transformerId||''}')`}">${iconPlus()} Record DGA Sample</button>` : ''}
        </div>
      </div>

      <!-- Transformer filter (hidden for CUSTOMER_REP) -->
      ${!isCustomerRep ? `
      <div class="filter-bar">
        <select id="dga-tf-filter" data-csp-onchange="${sealDelegatedAction`ViewDGA.filterByTransformer(this.value)`}">
          <option value="">All Transformers</option>
          ${transformers.map(t => `<option value="${t.id}" ${transformerId===t.id?'selected':''}>${t.tagNumber} (${t.serialNumber})</option>`).join('')}
        </select>
      </div>` : ''}

      <!-- Readings table -->
      <div class="card mb-4">
        <div class="card-header"><h3>DGA Readings History</h3></div>
        ${readings.length === 0
          ? `<div class="card-body"><div class="empty-state"><p>No DGA readings recorded yet</p></div></div>`
          : `<div class="table-wrap"><table>
              <thead><tr>
                <th>Sampled</th><th>Transformer</th><th>H₂</th><th>CH₄</th><th>C₂H₂</th>
                <th>C₂H₄</th><th>CO</th><th>TDCG</th><th>Rogers</th><th>Severity</th><th>Actions</th>
              </tr></thead>
              <tbody>
                ${readings.map(r => {
                  const t = Transformers.find(r.transformerId);
                  const analysis = analyzeRogers(r);
                  // IEEE C57.104-2008 Table 1: condition = worst of per-gas AND TDCG
                  const std = TransformerStandards.classifyDGA(r);
                  const sev = severityOfCondition(std.condition);
                  return `<tr>
                    <td class="text-sm">${fmtDate(r.sampledAt)}</td>
                    <td class="text-sm">${t ? t.tagNumber : '—'}</td>
                    <td>${r.h2}</td><td>${r.ch4}</td><td>${r.c2h2}</td>
                    <td>${r.c2h4}</td><td>${r.co}</td>
                    <td class="font-medium">${r.tdcg}</td>
                    <td class="text-sm">${analysis.faultCode}</td>
                    <td><span class="badge severity-${sev.level} ${sev.cls}" title="Driven by: ${std.drivers.join(', ') || 'all gases C1'}">Cond. ${std.condition}</span></td>
                    <td>
                      <div class="table-action-cell">
                        <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDGA.showAnalysis('${r.id}')`}">Analyse</button>
                        ${Auth.canDo('addTestRecord') && Auth.canDelete(r) ? `<button class="btn btn-outline btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDGA.openEditReading('${r.id}')`}">${iconEdit()}</button>` : ''}
                        ${Auth.can(['ADMIN']) ? `<button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDGA.deleteReading('${r.id}')`}">${iconTrash()}</button>` : ''}
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table></div>`}
      </div>

      <!-- Reference guide -->
      <div class="card">
        <div class="card-header"><h3>TDCG Severity Reference (IEEE C57.104)</h3></div>
        <div class="card-body">
          <div class="dga-grid csp-style-355b188f27">
            ${[
              { range:'≤ 720 ppm',   level:'NORMAL',      desc:'Normal ageing. Continue routine monitoring.' },
              { range:'721–1920 ppm',level:'MONITOR',    desc:'Increased gas generation. Increase sampling frequency.' },
              { range:'1921–4630 ppm',level:'INVESTIGATE',desc:'High gas levels. Investigate and consider outage.' },
              { range:'> 4630 ppm',  level:'CRITICAL',    desc:'Very high levels. Plan immediate corrective action.' },
            ].map(r => `
              <div class="dga-result severity-${r.level}">
                <div class="font-semibold">${r.level}</div>
                <div class="text-sm font-medium">${r.range}</div>
                <div class="text-xs mt-1">${r.desc}</div>
              </div>`).join('')}
          </div>
        </div>
      </div>
    `);
  }

  /* ── Analysis modal ────────────────────────────────────────────────── */
  function showAnalysis(readingId) {
    const r = DGAReadings.all().find(x => x.id === readingId);
    if (!r) return;
    const t        = Transformers.find(r.transformerId);
    const rogers   = analyzeRogers(r);
    const iec      = analyzeIEC(r);
    const duvall   = analyzeDuvall(r);
    const tdcgSev  = severityOfCondition(TransformerStandards.classifyDGA(r).condition);

    Modal.open(`DGA Analysis — ${t ? t.tagNumber : 'Unknown'}`, `
      <div class="mb-3">
        <div class="alert alert-info">
          Sample date: ${fmtDate(r.sampledAt)} · Method: ${r.sampleMethod} · TDCG: <strong>${r.tdcg} ppm</strong>
        </div>
      </div>

      <!-- Gas values -->
      <h4 class="csp-style-762867f5ee">Gas Concentrations (ppm)</h4>
      <div class="dga-grid mb-4 csp-style-aafcd3ee44">
        ${[['H₂',r.h2],['CH₄',r.ch4],['C₂H₆',r.c2h6],['C₂H₄',r.c2h4],['C₂H₂',r.c2h2],
           ['CO',r.co],['CO₂',r.co2],['O₂',r.o2],['N₂',r.n2],['TDCG',r.tdcg]].map(([k,v]) =>
          `<div class="csp-style-369cf2a3fb">
            <div class="csp-style-f905b54c54">${k}</div>
            <div class="csp-style-e3ec02ace9">${v}</div>
          </div>`).join('')}
      </div>

      <!-- Severity -->
      <div class="dga-result severity-${tdcgSev.level} mb-4">
        <div class="font-semibold">Overall Severity: ${tdcgSev.level}</div>
        <div class="text-sm">${tdcgSev.desc}</div>
      </div>

      <!-- IEEE C57.104-2008 condition assessment (standards engine) -->
      ${(() => {
        const std  = TransformerStandards.classifyDGA(r);
        // rate vs previous sample of the same transformer (TDCG ppm/day)
        const hist = DGAReadings.all()
          .filter(x => x.transformerId === r.transformerId && x.sampledAt < r.sampledAt)
          .sort((a, b) => String(b.sampledAt || '').localeCompare(String(a.sampledAt || '')));
        let rate = null;
        if (hist.length) {
          const prev = hist[0];
          const prevStd = TransformerStandards.classifyDGA(prev);
          const days = (new Date(r.sampledAt) - new Date(prev.sampledAt)) / 86400000;
          if (days >= 1) rate = (std.tdcg - prevStd.tdcg) / days;
        }
        const act = TransformerStandards.dgaAction(std.condition, rate);
        const CC = { 1: 'var(--green-600)', 2: '#b45309', 3: 'var(--orange-600)', 4: 'var(--red-600)' };
        return `
      <h4 class="csp-style-762867f5ee">IEEE C57.104-2008 Condition Assessment</h4>
      <div class="dga-grid mb-2 csp-style-355b188f27">
        ${Object.values(std.gases).map(gs => `
          <div class="csp-style-8a376663e5">
            <div class="csp-style-f905b54c54">${gs.label}</div>
            <div data-csp-style="font-weight:700;color:${CC[gs.condition]}">Condition ${gs.condition}</div>
            <div class="csp-style-f905b54c54">${gs.ppm} ppm</div>
          </div>`).join('')}
      </div>
      <div class="alert ${std.condition >= 3 ? 'alert-danger' : std.condition === 2 ? 'alert-warning' : 'alert-info'} mb-4">
        <strong>Condition ${std.condition}</strong>${std.drivers.length ? ` — driven by ${std.drivers.join(', ')}` : ''}
        · TDCG ${std.tdcg} ppm${act.rate != null ? ` · rate ${act.rate >= 0 ? '+' : ''}${act.rate} ppm/day vs previous sample` : ' · no previous sample for rate'}
        <br><strong>Table 3:</strong> sample <strong>${act.interval.toLowerCase()}</strong> — ${act.procedure}
      </div>`;
      })()}

      <!-- Rogers Ratio -->
      <h4 class="csp-style-762867f5ee">Rogers Ratio Method</h4>
      <div class="info-grid mb-4">
        <div class="info-item"><div class="info-label">CH₄/H₂</div><div class="info-value">${rogers.r1.toFixed(2)}</div></div>
        <div class="info-item"><div class="info-label">C₂H₂/C₂H₄</div><div class="info-value">${rogers.r2.toFixed(2)}</div></div>
        <div class="info-item"><div class="info-label">C₂H₄/C₂H₆</div><div class="info-value">${rogers.r3.toFixed(2)}</div></div>
        <div class="info-item"><div class="info-label">Fault Code</div><div class="info-value font-bold csp-style-45edc815fe">${rogers.faultCode}</div></div>
      </div>
      <div class="alert alert-warning mb-4">${rogers.interpretation}</div>

      <!-- IEC Ratio -->
      <h4 class="csp-style-762867f5ee">IEC 60599 Ratio Method</h4>
      <div class="info-grid mb-4">
        <div class="info-item"><div class="info-label">C₂H₂/C₂H₄</div><div class="info-value">${iec.r1.toFixed(2)}</div></div>
        <div class="info-item"><div class="info-label">CH₄/H₂</div><div class="info-value">${iec.r2.toFixed(2)}</div></div>
        <div class="info-item"><div class="info-label">C₂H₄/C₂H₆</div><div class="info-value">${iec.r3.toFixed(2)}</div></div>
        <div class="info-item"><div class="info-label">Fault Type</div><div class="info-value font-bold csp-style-9902bdb0d6">${iec.faultType}</div></div>
      </div>
      <div class="alert alert-info">${iec.interpretation}</div>

      <!-- Duval Triangle -->
      ${duvallTriangleSVG(r)}
    `, 'lg');
  }

  /* ── Rogers Ratio ──────────────────────────────────────────────────── */
  function analyzeRogers(r) {
    const h2   = +r.h2   || 0.001;
    const ch4  = +r.ch4  || 0;
    const c2h2 = +r.c2h2 || 0;
    const c2h4 = +r.c2h4 || 0.001;
    const c2h6 = +r.c2h6 || 0.001;

    const r1 = ch4  / h2;    // CH4/H2
    const r2 = c2h2 / c2h4;  // C2H2/C2H4
    const r3 = c2h4 / c2h6;  // C2H4/C2H6

    // Rogers fault codes
    let faultCode = 'Unknown';
    let interpretation = 'Pattern does not match standard fault signatures.';

    if (r1 >= 0.1 && r1 <= 1 && r2 < 0.1 && r3 < 1)         { faultCode = 'N'; interpretation = 'No fault (normal ageing).'; }
    else if (r1 < 0.1 && r2 < 0.1 && r3 < 1)                { faultCode = 'PD'; interpretation = 'Partial discharge in gas-filled cavities.'; }
    else if (r1 >= 0.1 && r1 <= 1 && r2 >= 0.1 && r2 <= 3 && r3 > 3) { faultCode = 'D2'; interpretation = 'Discharge of high energy (arcing).'; }
    else if (r1 >= 0.1 && r1 <= 1 && r2 < 0.1 && r3 >= 1 && r3 <= 3) { faultCode = 'T1'; interpretation = 'Thermal fault, temperature < 300°C.'; }
    else if (r1 > 1 && r2 < 0.1 && r3 >= 1 && r3 <= 3)      { faultCode = 'T2'; interpretation = 'Thermal fault, temperature 300–700°C.'; }
    else if (r1 > 1 && r2 < 0.1 && r3 > 3)                  { faultCode = 'T3'; interpretation = 'Thermal fault, temperature > 700°C.'; }

    return { r1, r2, r3, faultCode, interpretation };
  }

  /* ── IEC 60599 Ratio ───────────────────────────────────────────────── */
  function analyzeIEC(r) {
    const h2   = +r.h2   || 0.001;
    const ch4  = +r.ch4  || 0;
    const c2h2 = +r.c2h2 || 0;
    const c2h4 = +r.c2h4 || 0.001;
    const c2h6 = +r.c2h6 || 0.001;

    const r1 = c2h2 / c2h4;  // C2H2/C2H4
    const r2 = ch4  / h2;    // CH4/H2
    const r3 = c2h4 / c2h6;  // C2H4/C2H6

    const res = TransformerStandards.iecRatioFault(r);
    const faultType = res.code === 'NS' ? 'Not significant' : res.code === 'UNRESOLVED' ? 'Unresolved' : res.code;
    const interpretation = res.label;

    return res.r
      ? { r1: res.r.r1, r2: res.r.r2, r3: res.r.r3, faultType, interpretation }
      : { r1, r2, r3, faultType, interpretation };
  }

  /* ── Duval Triangle ──────────────────────────────────────────────── */
  function analyzeDuvall(r) {
    const c2h2 = +r.c2h2 || 0;
    const c2h4 = +r.c2h4 || 0;
    const ch4  = +r.ch4  || 0;
    const total = c2h2 + c2h4 + ch4 || 1;
    const pct_c2h2 = (c2h2 / total) * 100;
    const pct_c2h4 = (c2h4 / total) * 100;
    const pct_ch4  = (ch4  / total) * 100;
    return { pct_c2h2, pct_c2h4, pct_ch4 };
  }

  function getDuvalFaultType(pch4, pc2h4, pc2h2) {
    if (pch4 + pc2h4 + pc2h2 <= 0) return 'N/A';
    if (pch4 >= 98)                       return 'PD';
    if (pc2h2 < 4  && pc2h4 < 20)         return 'T1';
    if (pc2h2 < 4  && pc2h4 < 50)         return 'T2';
    if (pc2h2 < 15 && pc2h4 >= 50)        return 'T3';
    if (pc2h2 >= 13 && pc2h4 < 23)        return 'D1';
    if (pc2h2 >= 13 && pc2h4 >= 23)       return (pc2h4 < 40 || pc2h2 >= 29) ? 'D2' : 'DT';
    return 'DT';
  }

  function duvallTriangleSVG(r) {
    const c2h2  = +r.c2h2 || 0;
    const c2h4  = +r.c2h4 || 0;
    const ch4   = +r.ch4  || 0;
    const total = c2h2 + c2h4 + ch4 || 1;
    const pc2h2 = c2h2 / total * 100;
    const pc2h4 = c2h4 / total * 100;
    const pch4  = ch4  / total * 100;

    // SVG coordinate transform: BL(40,360)=CH4, BR(360,360)=C2H4, T(200,20)=C2H2
    const px = 40 + pc2h4 / 100 * 320 + pc2h2 / 100 * 160;
    const py = 360 - pc2h2 / 100 * 340;

    const faultType = getDuvalFaultType(pch4, pc2h4, pc2h2);
    const FAULT_LABEL = {
      PD:'Partial Discharge', T1:'Thermal < 300°C', T2:'Thermal 300-700°C',
      T3:'Thermal > 700°C', DT:'Mixed D+T', D1:'Low Energy Discharge', D2:'High Energy Discharge',
      'N/A':'No fault gases detected',
    };
    const FAULT_COLOR = { PD:'#9333ea', T1:'#16a34a', T2:'#ca8a04', T3:'#ea580c', DT:'#0284c7', D1:'#2563eb', D2:'#dc2626', 'N/A':'#6b7280' };
    const color = FAULT_COLOR[faultType] || '#6b7280';

    return `
    <div class="csp-style-2239d6d55d">
      <h4 class="csp-style-762867f5ee">Duval Triangle (IEC 60599)</h4>
      <div class="csp-style-6310c45868">
        <svg class="csp-style-6754cd1e0b" viewBox="0 0 400 420" width="280">
          <!-- Zone fills -->
          <polygon points="40,360 104,360 110.4,346.4 46.4,346.4"              fill="#dcfce7" stroke="#86efac" stroke-width=".5"/>
          <polygon points="104,360 200,360 220.8,315.8 124.8,315.8"            fill="#fef9c3" stroke="#fde047" stroke-width=".5"/>
          <polygon points="200,360 360,360 336,309 224,309"                    fill="#fed7aa" stroke="#fdba74" stroke-width=".5"/>
          <polygon points="110.4,346.4 206.4,346.4 220.8,315.8 224,309 336,309 313.6,261.4 160,261.4 134.4,315.8 124.8,315.8" fill="#e0f2fe" stroke="#7dd3fc" stroke-width=".5"/>
          <polygon points="46.4,346.4 120,346.4 134.4,315.8 160,261.4 86.4,261.4" fill="#dbeafe" stroke="#93c5fd" stroke-width=".5"/>
          <polygon points="200,20 86.4,261.4 313.6,261.4"                      fill="#fee2e2" stroke="#fca5a5" stroke-width=".5"/>
          <!-- Triangle outline -->
          <polygon points="40,360 360,360 200,20" fill="none" stroke="#374151" stroke-width="1.5"/>
          <!-- Zone labels -->
          <text x="72"  y="358" text-anchor="middle" font-size="7.5" fill="#15803d" font-weight="700">T1</text>
          <text x="155" y="354" text-anchor="middle" font-size="7.5" fill="#854d0e" font-weight="700">T2</text>
          <text x="278" y="352" text-anchor="middle" font-size="7.5" fill="#9a3412" font-weight="700">T3</text>
          <text x="215" y="334" text-anchor="middle" font-size="7.5" fill="#0369a1" font-weight="700">DT</text>
          <text x="99"  y="308" text-anchor="middle" font-size="7.5" fill="#1d4ed8" font-weight="700">D1</text>
          <text x="200" y="210" text-anchor="middle" font-size="8"   fill="#b91c1c" font-weight="700">D2</text>
          <!-- Corner labels -->
          <text x="28"  y="378" text-anchor="middle" font-size="9" fill="#374151" font-weight="600">%CH₄</text>
          <text x="372" y="378" text-anchor="middle" font-size="9" fill="#374151" font-weight="600">%C₂H₄</text>
          <text x="200" y="13"  text-anchor="middle" font-size="9" fill="#374151" font-weight="600">%C₂H₂</text>
          <!-- Sample percentage labels -->
          <text x="28"  y="394" text-anchor="middle" font-size="7.5" fill="#6b7280">${pch4.toFixed(1)}%</text>
          <text x="372" y="394" text-anchor="middle" font-size="7.5" fill="#6b7280">${pc2h4.toFixed(1)}%</text>
          <text x="200" y="400" text-anchor="middle" font-size="7.5" fill="#6b7280">${pc2h2.toFixed(1)}% C₂H₂</text>
          <!-- Sample point -->
          <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5.5" fill="${color}" stroke="white" stroke-width="1.5"/>
          <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="9" fill="none" stroke="${color}" stroke-width="1" opacity=".5"/>
        </svg>
        <div class="csp-style-aae0403196">
          <div class="csp-style-6d79131449">Sample point falls in zone:</div>
          <div data-csp-style="display:inline-flex;align-items:center;gap:.4rem;background:${color}1a;
            border:1.5px solid ${color};border-radius:var(--radius-full);
            padding:.3rem .75rem;margin-bottom:.75rem">
            <div data-csp-style="width:10px;height:10px;border-radius:50%;background:${color}"></div>
            <span data-csp-style="font-weight:700;color:${color};font-size:.9375rem">${faultType}</span>
          </div>
          <div class="csp-style-9419cbb0a5">${FAULT_LABEL[faultType]}</div>
          <div class="csp-style-bc4e39aebc">Gas mix: CH₄ ${pch4.toFixed(1)}% · C₂H₄ ${pc2h4.toFixed(1)}% · C₂H₂ ${pc2h2.toFixed(1)}%</div>
        </div>
      </div>
    </div>`;
  }

  /* ── TDCG Severity ─────────────────────────────────────────────────── */
  const SEVERITY_BY_CONDITION = {
    1: { level:'NORMAL',      cls:'badge-green',  desc:'Normal ageing. Routine monitoring.' },
    2: { level:'MONITOR',     cls:'badge-blue',   desc:'Elevated gases. Increase sampling frequency.' },
    3: { level:'INVESTIGATE', cls:'badge-yellow', desc:'High gas levels. Investigate promptly.' },
    4: { level:'CRITICAL',    cls:'badge-red',    desc:'Critical levels. Immediate action required.' },
  };

  function severityOfCondition(cond) {
    return SEVERITY_BY_CONDITION[cond] || SEVERITY_BY_CONDITION[1];
  }

  function tdcgSeverity(tdcg) {
    const v = +tdcg;
    if (v <= 720)  return SEVERITY_BY_CONDITION[1];
    if (v <= 1920) return SEVERITY_BY_CONDITION[2];
    if (v <= 4630) return SEVERITY_BY_CONDITION[3];
    return SEVERITY_BY_CONDITION[4];
  }

  /* ── Add reading modal ──────────────────────────────────────────────── */
  function openAddReading(presetTransformerId) {
    const user          = Auth.currentUser();
    const isCustomerRep = user?.role === 'CUSTOMER_REP';
    /* CUSTOMER_REP can only record for their assigned transformer */
    if (isCustomerRep) presetTransformerId = user.assignedTransformerId || presetTransformerId;
    const transformers = isCustomerRep
      ? Transformers.all().filter(t => t.id === user.assignedTransformerId)
      : Transformers.all();
    Modal.open('Record DGA Sample', `
      <form id="dga-form">
        <div class="form-row">
          <div class="form-group">
            <label for="dga-transformerId-1">Transformer *</label>
            <select name="transformerId" required ${isCustomerRep ? 'disabled' : ''} id="dga-transformerId-1">
              <option value="">Select transformer</option>
              ${transformers.map(t => `<option value="${t.id}" ${presetTransformerId===t.id?'selected':''}>${t.tagNumber} — ${t.serialNumber}</option>`).join('')}
            </select>
            ${isCustomerRep ? `<input type="hidden" name="transformerId" value="${presetTransformerId||''}">` : ''}
          </div>
          <div class="form-group">
            <label for="dga-sampledAt-2">Sample Date *</label>
            <input name="sampledAt" type="date" required value="${new Date().toISOString().slice(0,10)}" id="dga-sampledAt-2">
          </div>
        </div>
        <div class="form-group">
          <label for="dga-sampleMethod-3">Sample Method</label>
          <select name="sampleMethod" id="dga-sampleMethod-3"><option>MANUAL</option><option>ONLINE</option></select>
        </div>
        <div class="form-row-3 csp-style-e9520ddd6e">
          <div class="form-group"><label for="dga-h2-4">H₂ (ppm) *</label><input name="h2" type="number" step="any" min="0" required value="0" id="dga-h2-4"></div>
          <div class="form-group"><label for="dga-ch4-5">CH₄ (ppm) *</label><input name="ch4" type="number" step="any" min="0" required value="0" id="dga-ch4-5"></div>
          <div class="form-group"><label for="dga-c2h6-6">C₂H₆ (ppm)</label><input name="c2h6" type="number" step="any" min="0" value="0" id="dga-c2h6-6"></div>
        </div>
        <div class="form-row-3">
          <div class="form-group"><label for="dga-c2h4-7">C₂H₄ (ppm)</label><input name="c2h4" type="number" step="any" min="0" value="0" id="dga-c2h4-7"></div>
          <div class="form-group"><label for="dga-c2h2-8">C₂H₂ (ppm)</label><input name="c2h2" type="number" step="any" min="0" value="0" id="dga-c2h2-8"></div>
          <div class="form-group"><label for="dga-co-9">CO (ppm)</label><input name="co" type="number" step="any" min="0" value="0" id="dga-co-9"></div>
        </div>
        <div class="form-row-3">
          <div class="form-group"><label for="dga-co2-10">CO₂ (ppm)</label><input name="co2" type="number" step="any" min="0" value="0" id="dga-co2-10"></div>
          <div class="form-group"><label for="dga-o2-11">O₂ (ppm)</label><input name="o2" type="number" step="any" min="0" value="0" id="dga-o2-11"></div>
          <div class="form-group"><label for="dga-n2-12">N₂ (ppm)</label><input name="n2" type="number" step="any" min="0" value="0" id="dga-n2-12"></div>
        </div>
        <div class="form-section-title csp-style-8c40c9a553">Operating Conditions</div>
        <div class="form-row-3">
          <div class="form-group"><label for="dga-oilTempC-13">Oil Temp (°C)</label><input name="oilTempC" type="number" step="any" placeholder="e.g. 65" id="dga-oilTempC-13"></div>
          <div class="form-group"><label for="dga-ambientTempC-14">Ambient Temp (°C)</label><input name="ambientTempC" type="number" step="any" placeholder="e.g. 32" id="dga-ambientTempC-14"></div>
          <div class="form-group"><label for="dga-loadPct-15">Load (%)</label><input name="loadPct" type="number" step="any" min="0" max="150" placeholder="e.g. 80" id="dga-loadPct-15"></div>
        </div>
        <div class="form-row-3">
          <div class="form-group"><label for="dga-oilLevelPct-16">Oil Level (%)</label><input name="oilLevelPct" type="number" step="any" min="0" max="100" placeholder="e.g. 95" id="dga-oilLevelPct-16"></div>
          <div class="form-group"><label for="dga-tankPressureKpa-17">Tank Pressure (kPa)</label><input name="tankPressureKpa" type="number" step="any" placeholder="e.g. 5" id="dga-tankPressureKpa-17"></div>
          <div class="form-group"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="dga-lab-18">Laboratory Name</label><input name="lab" placeholder="e.g. CPCB Accredited Lab, Mumbai" id="dga-lab-18"></div>
          <div class="form-group"><label for="dga-labReportNo-19">Lab Report No.</label><input class="csp-style-72126da263" name="labReportNo" placeholder="LAB-2025-0042" id="dga-labReportNo-19"></div>
        </div>
        <div class="form-group"><label for="dga-sampledByName-20">Sampled By (Name)</label><input name="sampledByName" placeholder="Name of technician who drew the sample" id="dga-sampledByName-20"></div>
        <div class="form-group"><label for="dga-notes-21">Notes / Observations</label><textarea name="notes" rows="2" placeholder="Visual observations, unusual conditions, equipment status…" id="dga-notes-21"></textarea></div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save & Analyse</button>
        </div>
      </form>
    `, 'lg');
    document.getElementById('dga-form').addEventListener('submit', e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const g = k => parseFloat(fd.get(k)) || 0;
      const h2=g('h2'), ch4=g('ch4'), c2h6=g('c2h6'), c2h4=g('c2h4'), c2h2=g('c2h2'),
            co=g('co'), co2=g('co2'), o2=g('o2'), n2=g('n2');
      if ([h2, ch4, c2h6, c2h4, c2h2, co, co2, o2, n2].some(v => v < 0)) { toast('Gas concentrations cannot be negative', 'error'); return; }
      const num = k => { const s = fd.get(k); const v = parseFloat(s); return (s === '' || s == null || isNaN(v)) ? null : v; };
      const tdcg = h2 + ch4 + c2h6 + c2h4 + c2h2 + co;
      DGAReadings.create({
        transformerId: fd.get('transformerId'),
        h2, ch4, c2h6, c2h4, c2h2, co, co2, o2, n2, tdcg,
        sampledAt: fd.get('sampledAt') ? new Date(fd.get('sampledAt')).toISOString() : now(),
        sampleMethod: fd.get('sampleMethod'),
        oilTempC:        num('oilTempC'),
        ambientTempC:    num('ambientTempC'),
        oilLevelPct:     num('oilLevelPct'),
        tankPressureKpa: num('tankPressureKpa'),
        loadPct:         num('loadPct'),
        lab:             fd.get('lab')         || null,
        labReportNo:     fd.get('labReportNo') || null,
        sampledByName:   fd.get('sampledByName') || null,
        notes:           fd.get('notes')       || null,
      }, Auth.currentUser().id);
      Modal.close();
      toast('DGA reading saved', 'success');
      render(fd.get('transformerId') || undefined);
    });
  }

  function filterByTransformer(tid) {
    Router.navigate(tid ? `/dga/${tid}` : '/dga');
  }

  /* ── Edit reading modal ─────────────────────────────────────────────── */
  function openEditReading(readingId) {
    const r = DGAReadings.all().find(x => x.id === readingId);
    if (!r) { toast('Reading not found', 'error'); return; }
    if (!Auth.canDelete(r)) { toast('Only the person who entered this reading or an administrator can change it', 'error'); return; }
    const transformers = Transformers.all();

    Modal.open('Edit DGA Sample', `
      <form id="dga-edit-form">
        <div class="form-row">
          <div class="form-group">
            <label for="dga-transformerId-22">Transformer *</label>
            <select name="transformerId" required id="dga-transformerId-22">
              ${transformers.map(t => `<option value="${t.id}" ${t.id===r.transformerId?'selected':''}>${t.tagNumber} — ${t.serialNumber}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="dga-sampledAt-23">Sample Date *</label>
            <input name="sampledAt" type="date" required value="${(r.sampledAt||'').slice(0,10)}" id="dga-sampledAt-23">
          </div>
        </div>
        <div class="form-group">
          <label for="dga-sampleMethod-24">Sample Method</label>
          <select name="sampleMethod" id="dga-sampleMethod-24">
            <option ${r.sampleMethod==='MANUAL'?'selected':''}>MANUAL</option>
            <option ${r.sampleMethod==='ONLINE'?'selected':''}>ONLINE</option>
          </select>
        </div>
        <div class="form-row-3 csp-style-e9520ddd6e">
          <div class="form-group"><label for="dga-h2-25">H₂ (ppm)</label><input name="h2" type="number" step="any" min="0" value="${r.h2||0}" id="dga-h2-25"></div>
          <div class="form-group"><label for="dga-ch4-26">CH₄ (ppm)</label><input name="ch4" type="number" step="any" min="0" value="${r.ch4||0}" id="dga-ch4-26"></div>
          <div class="form-group"><label for="dga-c2h6-27">C₂H₆ (ppm)</label><input name="c2h6" type="number" step="any" min="0" value="${r.c2h6||0}" id="dga-c2h6-27"></div>
        </div>
        <div class="form-row-3">
          <div class="form-group"><label for="dga-c2h4-28">C₂H₄ (ppm)</label><input name="c2h4" type="number" step="any" min="0" value="${r.c2h4||0}" id="dga-c2h4-28"></div>
          <div class="form-group"><label for="dga-c2h2-29">C₂H₂ (ppm)</label><input name="c2h2" type="number" step="any" min="0" value="${r.c2h2||0}" id="dga-c2h2-29"></div>
          <div class="form-group"><label for="dga-co-30">CO (ppm)</label><input name="co" type="number" step="any" min="0" value="${r.co||0}" id="dga-co-30"></div>
        </div>
        <div class="form-row-3">
          <div class="form-group"><label for="dga-co2-31">CO₂ (ppm)</label><input name="co2" type="number" step="any" min="0" value="${r.co2||0}" id="dga-co2-31"></div>
          <div class="form-group"><label for="dga-o2-32">O₂ (ppm)</label><input name="o2" type="number" step="any" min="0" value="${r.o2||0}" id="dga-o2-32"></div>
          <div class="form-group"><label for="dga-n2-33">N₂ (ppm)</label><input name="n2" type="number" step="any" min="0" value="${r.n2||0}" id="dga-n2-33"></div>
        </div>
        <div class="form-section-title csp-style-8c40c9a553">Operating Conditions</div>
        <div class="form-row-3">
          <div class="form-group"><label for="dga-oilTempC-34">Oil Temp (°C)</label><input name="oilTempC" type="number" step="any" value="${r.oilTempC??''}" id="dga-oilTempC-34"></div>
          <div class="form-group"><label for="dga-ambientTempC-35">Ambient Temp (°C)</label><input name="ambientTempC" type="number" step="any" value="${r.ambientTempC??''}" id="dga-ambientTempC-35"></div>
          <div class="form-group"><label for="dga-loadPct-36">Load (%)</label><input name="loadPct" type="number" step="any" min="0" max="150" value="${r.loadPct??''}" id="dga-loadPct-36"></div>
        </div>
        <div class="form-row-3">
          <div class="form-group"><label for="dga-oilLevelPct-37">Oil Level (%)</label><input name="oilLevelPct" type="number" step="any" min="0" max="100" value="${r.oilLevelPct??''}" id="dga-oilLevelPct-37"></div>
          <div class="form-group"><label for="dga-tankPressureKpa-38">Tank Pressure (kPa)</label><input name="tankPressureKpa" type="number" step="any" value="${r.tankPressureKpa??''}" id="dga-tankPressureKpa-38"></div>
          <div class="form-group"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="dga-lab-39">Laboratory Name</label><input name="lab" value="${esc(r.lab||'')}" id="dga-lab-39"></div>
          <div class="form-group"><label for="dga-labReportNo-40">Lab Report No.</label><input class="csp-style-72126da263" name="labReportNo" value="${esc(r.labReportNo||'')}" id="dga-labReportNo-40"></div>
        </div>
        <div class="form-group"><label for="dga-sampledByName-41">Sampled By (Name)</label><input name="sampledByName" value="${esc(r.sampledByName||'')}" id="dga-sampledByName-41"></div>
        <div class="form-group"><label for="dga-notes-42">Notes / Observations</label><textarea name="notes" rows="2" id="dga-notes-42">${esc(r.notes||'')}</textarea></div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Changes</button>
        </div>
      </form>
    `, 'lg');

    document.getElementById('dga-edit-form').addEventListener('submit', e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const g  = k => parseFloat(fd.get(k)) || 0;
      const h2=g('h2'), ch4=g('ch4'), c2h6=g('c2h6'), c2h4=g('c2h4'), c2h2=g('c2h2'),
            co=g('co'), co2=g('co2'), o2=g('o2'), n2=g('n2');
      if ([h2, ch4, c2h6, c2h4, c2h2, co, co2, o2, n2].some(v => v < 0)) { toast('Gas concentrations cannot be negative', 'error'); return; }
      const num = k => { const s = fd.get(k); const v = parseFloat(s); return (s === '' || s == null || isNaN(v)) ? null : v; };
      const tdcg = h2 + ch4 + c2h6 + c2h4 + c2h2 + co;
      const prev = { ...r };
      const patch = {
        transformerId: fd.get('transformerId'),
        h2, ch4, c2h6, c2h4, c2h2, co, co2, o2, n2, tdcg,
        sampledAt:       fd.get('sampledAt') ? new Date(fd.get('sampledAt')).toISOString() : r.sampledAt,
        sampleMethod:    fd.get('sampleMethod'),
        oilTempC:        num('oilTempC'),
        ambientTempC:    num('ambientTempC'),
        oilLevelPct:     num('oilLevelPct'),
        tankPressureKpa: num('tankPressureKpa'),
        loadPct:         num('loadPct'),
        lab:             fd.get('lab')         || null,
        labReportNo:     fd.get('labReportNo') || null,
        sampledByName:   fd.get('sampledByName') || null,
        notes:           fd.get('notes')       || null,
      };
      DB.update('dgaReadings', readingId, patch);
      DB.audit(Auth.currentUser().id, 'DGAReading', readingId, 'UPDATE', prev, patch);
      Modal.close();
      toast('DGA reading updated ✓', 'success');
      render(patch.transformerId || undefined);
    });
  }

  /* ── Delete reading ─────────────────────────────────────────────────── */
  function deleteReading(readingId) {
    const r = DGAReadings.all().find(x => x.id === readingId);
    if (!r) return;
    if (!Auth.can(['ADMIN']) || Auth.refuseDelete(r)) { toast('Not permitted', 'error'); return; }
    const t = Transformers.find(r.transformerId);
    Modal.confirmDanger('Delete DGA Reading',
      `Delete the DGA sample from ${fmtDate(r.sampledAt)} for ${t?.tagNumber ?? 'transformer'} (TDCG ${r.tdcg} ppm)? This cannot be undone.`,
      () => {
        if (!Auth.can(['ADMIN']) || Auth.refuseDelete(r)) return;
        DB.audit(Auth.currentUser().id, 'DGAReading', readingId, 'DELETE', r, null);
        DB.delete('dgaReadings', readingId);
        toast('DGA reading deleted', 'success');
        render(r.transformerId || undefined);
      }
    );
  }

  return { render, openAddReading, openEditReading, deleteReading, showAnalysis, filterByTransformer };
})();
