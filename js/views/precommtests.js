/**
 * views/precommtests.js — Pre-Commissioning Test Report
 *
 * Covers Procedure Rev 3 — Part G:
 *   • Tan delta & capacitance of windings (2 kV, 5 kV, 10 kV)
 *   • Magnetizing current at all taps (1-phase & 3-phase)
 *   • Tan delta & capacitance of bushings
 *   • Turn ratio test (TTR)
 *   • Magnetic balance test (first / middle / last tap)
 *   • Short circuit impedance (first / middle / last tap)
 *   • Vector group verification
 *   • CT testing (continuity, IR, ratio, polarity, magnetizing, knee point)
 *   • SFRA test & comparison with FAT
 *   • IR & Polarization Index (PI) of windings at 5 kV
 *   • Core-Frame IR at 2.5 kV
 *   • Winding resistance
 *   • Pre-erection bushing tests (Tan delta OIP/RIP/RIS, standing-time rules)
 *
 * Table: preCommTests
 */

const ViewPreCommTests = globalThis.ViewPreCommTests = (() => {

  const TEST_TYPES = [
    { value: 'TAN_DELTA_WINDING',  label: 'Tan Delta — Winding',         group: 'Insulation Tests' },
    { value: 'TAN_DELTA_BUSHING',  label: 'Tan Delta — Bushing',          group: 'Insulation Tests' },
    { value: 'IR_PI_WINDING',      label: 'IR & PI — Winding (5 kV)',     group: 'Insulation Tests' },
    { value: 'IR_CORE_FRAME',      label: 'IR — Core / Frame (2.5 kV)',   group: 'Insulation Tests' },
    { value: 'WINDING_RESISTANCE', label: 'Winding Resistance',            group: 'Resistance & Ratio' },
    { value: 'TURN_RATIO',         label: 'Turn Ratio Test (TTR)',         group: 'Resistance & Ratio' },
    { value: 'MAGNETIZING_CURRENT',label: 'Magnetizing Current',           group: 'Excitation Tests' },
    { value: 'MAGNETIC_BALANCE',   label: 'Magnetic Balance',              group: 'Excitation Tests' },
    { value: 'SHORT_CIRCUIT_IMP',  label: 'Short Circuit Impedance',       group: 'Impedance' },
    { value: 'VECTOR_GROUP',       label: 'Vector Group Verification',     group: 'Protection' },
    { value: 'CT_TESTING',         label: 'CT Testing',                    group: 'Protection' },
    { value: 'SFRA',               label: 'SFRA (Sweep Frequency Response)',group: 'Diagnostic' },
    { value: 'BUSHING_PRE_ERECT',  label: 'Bushing Pre-Erection Test',     group: 'Pre-Erection' },
    { value: 'PRE_ERECTION_CT_BUSHING', label: 'Pre-Erection CT & Bushing Tests', group: 'Pre-Erection' },
    { value: 'CT_TEST_FORMAT',     label: "CT's Test Format (Nameplate / FAT / Site)", group: 'Pre-Erection' },
    { value: 'CT_PHASE_INJECTION',    label: "CT Phase Injection Test (Core Balance)",         group: 'Pre-Erection' },
    { value: 'BUSHING_CAP_TANDELTA',  label: 'Bushing Capacitance & Tan Delta Test Format',    group: 'Pre-Erection' },
    { value: 'CT_FULL_PROCEDURE',     label: 'CT Testing — Full Procedure',                    group: 'Pre-Erection' },
    { value: 'CONDENSER_BUSHING',       label: 'Condenser Bushing Testing (Cap & Tan \u03b4)',    group: 'Pre-Erection' },
    { value: 'PRE_ERECT_ACCESSORIES',  label: 'Pre-Erection Accessories Inspection (Part B)',   group: 'Pre-Erection' },
    { value: 'OIL_PREFILT_SAMPLING',   label: 'Oil Test on Supply & Pre-Filtration Sampling',   group: 'Pre-Erection' },
  ];

  const RESULT_OPTIONS = ['PASS', 'FAIL', 'MARGINAL', 'PENDING'];

  const STATUS_MAP = {
    PASS: 'badge-success', FAIL: 'badge-danger', MARGINAL: 'badge-warning', PENDING: 'badge-default',
  };

  /* ── Domain helpers ─────────────────────────────────────────────────── */
  const PCT = {
    all()       { return DB.all('preCommTests').sort((a,b) => (b.testDate||'').localeCompare(a.testDate||'')); },
    find(id)    { return DB.find('preCommTests', id); },
    forTx(tid)  { return PCT.all().filter(t => t.transformerId === tid); },
    create(d)   { return DB.insert('preCommTests', { createdById: Auth.currentUser()?.id, ...d }); },
    update(id,d){ return DB.update('preCommTests', id, d); },
    remove(id)  { return DB.delete('preCommTests', id); },
  };

  function _txName(id) {
    const t = DB.find('transformers', id);
    return t ? `${t.serialNumber} — ${t.name||''}`.replace(/— $/, '') : id;
  }

  function _fmtDate(s) {
    if (!s) return '—';
    return new Date(s).toLocaleDateString('en-ZA', { day:'2-digit', month:'short', year:'numeric' });
  }

  function _typeLabel(v) {
    const t = TEST_TYPES.find(x => x.value === v);
    return t ? t.label : v;
  }

  function _resultBadge(r) {
    const cls = STATUS_MAP[r] || 'badge-default';
    return `<span class="badge ${cls}">${r||'—'}</span>`;
  }

  /* ── Test summary stats for a transformer ──────────────────────────── */
  function _stats(tests) {
    const total  = tests.length;
    const latest = {};
    [...tests]
      .sort((a, b) => String(b.testDate || '').localeCompare(String(a.testDate || '')))
      .forEach(t => { if (!(t.testType in latest)) latest[t.testType] = t; });
    const latestList = TEST_TYPES.map(tt => latest[tt.value]).filter(Boolean);
    const required = TEST_TYPES.length;
    const passed = latestList.filter(t => t.overallResult === 'PASS').length;
    const failed = latestList.filter(t => t.overallResult === 'FAIL').length;
    const pending= latestList.filter(t => !t.overallResult || t.overallResult === 'PENDING').length;
    const pct    = required ? Math.round((passed / required) * 100) : 0;
    return { total, required, passed, failed, pending, pct };
  }

  /* ════════════════════════════════════════════════════════════════════
   *  RENDER — overview or per-transformer
   * ════════════════════════════════════════════════════════════════════ */
  function render(transformerId) {
    const all = DB.all('transformers').sort((a,b) => (a.serialNumber||'').localeCompare(b.serialNumber||''));
    if (!transformerId) return _renderOverview(all);
    const tx = DB.find('transformers', transformerId);
    if (!tx) return _renderOverview(all);
    return _renderTransformer(tx, all);
  }

  /* ── Overview ───────────────────────────────────────────────────────── */
  function _renderOverview(all) {
    setBreadcrumb([{ label: 'Pre-Comm Tests' }]);
    const tests = PCT.all();

    const cards = all.map(tx => {
      const txTests = tests.filter(t => t.transformerId === tx.id);
      const s = _stats(txTests);
      const barColor = s.failed ? '#ef4444' : s.pct === 100 ? '#10b981' : '#6366f1';
      return `
        <div class="card card-hover csp-style-3b6a3a65d8" data-csp-onclick="${sealDelegatedAction`Router.navigate('/precommtests/${tx.id}')`}">
          <div class="csp-style-4c81210574">
            <div>
              <div class="csp-style-3df874d3c0">${tx.serialNumber||'(no SN)'}</div>
              <div class="csp-style-7d84d0698a">${esc(tx.name||'')} · ${tx.voltageRating||''}</div>
            </div>
            <div class="csp-style-1d6bcfa923">
              <div data-csp-style="font-size:1.1rem;font-weight:700;color:${barColor}">${s.pct}%</div>
              <div class="csp-style-bc4e39aebc">${s.passed}/${s.required} pass</div>
            </div>
          </div>
          <div class="csp-style-61f6345af8">
            <div data-csp-style="height:100%;width:${s.pct}%;background:${barColor};transition:width .4s"></div>
          </div>
          <div class="csp-style-bf900df98c">
            ${s.passed  ? `<span class="badge badge-success">${s.passed} Pass</span>` : ''}
            ${s.failed  ? `<span class="badge badge-danger">${s.failed} Fail</span>` : ''}
            ${s.pending ? `<span class="badge badge-default">${s.pending} Pending</span>` : ''}
          </div>
        </div>`;
    }).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Pre-Commissioning Tests</h1>
          <p class="page-subtitle">Procedure Part G — Electrical test records before energization</p>
        </div>
        <div class="csp-style-48591d9c7d">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewPreCommTests.exportAll()`}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>
            Export
          </button>
        </div>
      </div>
      <div class="csp-style-f4a166b669">
        ${cards || '<div class="alert alert-info">No transformers found. Add transformers first.</div>'}
      </div>`;
  }

  /* ── Per-transformer ────────────────────────────────────────────────── */
  function _renderTransformer(tx, all) {
    setBreadcrumb([
      { label: 'Pre-Comm Tests', href: '/precommtests' },
      { label: tx.serialNumber || tx.id },
    ]);
    const tests = PCT.forTx(tx.id);
    const s = _stats(tests);

    // Group tests by type
    const groups = {};
    TEST_TYPES.forEach(tt => {
      const list = tests.filter(t => t.testType === tt.value);
      if (!groups[tt.group]) groups[tt.group] = [];
      groups[tt.group].push({ ...tt, records: list });
    });

    const groupHtml = Object.entries(groups).map(([grp, items]) => `
      <div class="csp-style-561f378bf0">
        <div class="form-section-title csp-style-248fd4434b">${grp}</div>
        <div class="csp-style-ead3903adf">
          ${items.map(item => {
            const latest = item.records[0];
            const cnt = item.records.length;
            return `
              <div class="card csp-style-4444ec2ebb">
                <div class="csp-style-97445a8d93">
                  <div class="csp-style-9726db0ffa">${item.label}</div>
                  ${latest ? `<div class="csp-style-655ee4488d">${cnt} record${cnt>1?'s':''} · Last: ${_fmtDate(latest.testDate)}</div>` : '<div class="csp-style-eea74cebbe">No records yet</div>'}
                </div>
                <div class="csp-style-30f5849b78">
                  ${latest ? _resultBadge(latest.overallResult) : ''}
                  <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPreCommTests.openAdd('${tx.id}','${item.value}')`}">+ Add</button>
                  ${cnt ? `<button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewPreCommTests.openHistory('${tx.id}','${item.value}')`}">History</button>` : ''}
                </div>
              </div>`;
          }).join('')}
        </div>
      </div>`).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${tx.serialNumber||'Transformer'} — Pre-Commissioning Tests</h1>
          <p class="page-subtitle">${esc(tx.name||'')} · ${tx.voltageRating||''} · ${tx.mvaRating||''} MVA</p>
        </div>
        <div class="csp-style-48591d9c7d">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/precommtests')`}">← All Transformers</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPreCommTests.openAdd('${tx.id}')`}">+ Add Test</button>
        </div>
      </div>

      <!-- Stats strip -->
      <div class="csp-style-dfa522ddf2">
        ${[
          { label:'Total Tests', val: s.total, color:'#6366f1' },
          { label:'Passed',      val: s.passed, color:'#10b981' },
          { label:'Failed',      val: s.failed, color:'#ef4444' },
          { label:'% Complete',  val: s.pct+'%', color: s.pct===100?'#10b981':'#f59e0b' },
        ].map(k => `
          <div class="card csp-style-eea125e9de">
            <div data-csp-style="font-size:1.5rem;font-weight:700;color:${k.color}">${k.val}</div>
            <div class="csp-style-655ee4488d">${k.label}</div>
          </div>`).join('')}
      </div>

      ${groupHtml}`;
  }

  /* ════════════════════════════════════════════════════════════════════
   *  FORM HTML per test type
   * ════════════════════════════════════════════════════════════════════ */
  function _formHtml(transformerId, testType) {
    const allTx = DB.all('transformers').sort((a,b) => (a.serialNumber||'').localeCompare(b.serialNumber||''));
    const txOpts = allTx.map(t => `<option value="${t.id}" ${t.id===transformerId?'selected':''}>${t.serialNumber} — ${esc(t.name||'')}</option>`).join('');

    const typeOpts = TEST_TYPES.map(t => `<option value="${t.value}" ${t.value===testType?'selected':''}>${t.label}</option>`).join('');

    return `
    <div class="form-section-title">Test Identity</div>
    <div class="form-row">
      <div class="form-group">
        <label for="pct-tx">Transformer *</label>
        <select id="pct-tx" required>${txOpts}</select>
      </div>
      <div class="form-group">
        <label for="pct-type">Test Type *</label>
        <select id="pct-type" required data-csp-onchange="${sealDelegatedAction`ViewPreCommTests._onTypeChange(this.value)`}">${typeOpts}</select>
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label for="pct-date">Test Date *</label>
        <input type="date" id="pct-date" value="${new Date().toISOString().slice(0,10)}" required />
      </div>
      <div class="form-group">
        <label for="pct-engineer">Test Engineer</label>
        <input type="text" id="pct-engineer" placeholder="Name of test engineer" />
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label for="pct-witness">Witnessed By</label>
        <input type="text" id="pct-witness" placeholder="Customer / OEM witness name" />
      </div>
      <div class="form-group">
        <label for="pct-result">Overall Result *</label>
        <select id="pct-result" required>
          <option value="">Select result</option>
          ${RESULT_OPTIONS.map(r => `<option value="${r}">${r}</option>`).join('')}
        </select>
      </div>
    </div>

    <div class="form-section-title">Test Instrument & Conditions</div>
    <div class="form-row">
      <div class="form-group">
        <label for="pct-inst-make">Instrument Make</label>
        <input type="text" id="pct-inst-make" placeholder="e.g. Omicron, Megger, TTR-100" />
      </div>
      <div class="form-group">
        <label for="pct-inst-serial">Instrument Model / Serial</label>
        <input type="text" id="pct-inst-serial" placeholder="Model + Serial No." />
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label for="pct-cal-date">Calibration Valid Until</label>
        <input type="date" id="pct-cal-date" />
      </div>
      <div class="form-group">
        <label for="pct-amb-temp">Ambient Temp (°C)</label>
        <input type="number" id="pct-amb-temp" placeholder="e.g. 32" step="0.1" />
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label for="pct-humidity">Humidity (%RH)</label>
        <input type="number" id="pct-humidity" placeholder="e.g. 55" min="0" max="100" />
      </div>
      <div class="form-group">
        <label for="pct-oil-temp">Oil Temperature (°C)</label>
        <input type="number" id="pct-oil-temp" placeholder="e.g. 45" step="0.1" />
      </div>
    </div>

    <!-- ── Tan Delta Winding section ─────────────────────────────── -->
    <div id="pct-sec-tandelta-winding" class="pct-section">
      <div class="form-section-title">Tan Delta — Winding Measurements</div>
      <p class="csp-style-3f317733c4">Test at 2 kV, 5 kV &amp; 10 kV. During testing, record magnetizing current values also.</p>
      ${['HV-LV1','HV-LV2','HV-GND','LV1-GND','LV2-GND','HV-LV1-LV2'].map(pair => `
        <div class="csp-style-a3e4919a39">
          <div class="csp-style-7be04e9d56">${pair}</div>
          <div class="form-row csp-style-ef0b7a1148">
            ${['2kV','5kV','10kV'].map(v => `
              <div class="form-group csp-style-3922d32600">
                <label class="csp-style-0da13144de" for="pct-td-w-${pair.replace(/-/g,'_')}-${v}">${v} — Tan δ / Cap (pF)</label>
                <input type="text" id="pct-td-w-${pair.replace(/-/g,'_')}-${v}" placeholder="0.0001 / 12500" />
              </div>`).join('')}
          </div>
        </div>`).join('')}
      <div class="form-row">
        <div class="form-group">
          <label for="pct-mag-r">Magnetizing Current (A) — R Phase</label>
          <input type="number" id="pct-mag-r" step="0.001" placeholder="0.123" />
        </div>
        <div class="form-group">
          <label for="pct-mag-y">Magnetizing Current (A) — Y Phase</label>
          <input type="number" id="pct-mag-y" step="0.001" placeholder="0.120" />
        </div>
        <div class="form-group">
          <label for="pct-mag-b">Magnetizing Current (A) — B Phase</label>
          <input type="number" id="pct-mag-b" step="0.001" placeholder="0.125" />
        </div>
      </div>
    </div>

    <!-- ── Tan Delta Bushing section ─────────────────────────────── -->
    <div id="pct-sec-tandelta-bushing" class="pct-section">
      <div class="form-section-title">Tan Delta — Bushing Measurements</div>
      <p class="csp-style-3f317733c4">
        Storage &gt;180 days: hold bushing vertical for 12 hrs before testing.
        Angle from horizontal: 30–40° for OIP. Air part must be clean (no moisture/dust).
      </p>
      <div class="form-row">
        <div class="form-group">
          <label for="pct-bush-type">Bushing Type</label>
          <select id="pct-bush-type">
            <option value="OIP">OIP (Oil Impregnated Paper)</option>
            <option value="RIP">RIP (Resin Impregnated Paper)</option>
            <option value="RIS">RIS (Resin Impregnated Synthetic)</option>
          </select>
        </div>
        <div class="form-group">
          <label for="pct-bush-storage-days">Days in Storage at Site</label>
          <input type="number" id="pct-bush-storage-days" placeholder="e.g. 45" min="0" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label for="pct-bush-stand-hrs">Standing Time Given (hrs)</label>
          <input type="number" id="pct-bush-stand-hrs" placeholder="Required if >180 days storage" step="0.5" />
        </div>
        <div class="form-group">
          <label for="pct-bush-angle">Test Angle from Horizontal (°)</label>
          <input type="number" id="pct-bush-angle" placeholder="30–40° for OIP" min="0" max="90" />
        </div>
      </div>
      ${['HV-R','HV-Y','HV-B','LV-R','LV-Y','LV-B','Neutral'].map(b => `
        <div class="csp-style-a3e4919a39">
          <div class="csp-style-7be04e9d56">Bushing ${b}</div>
          <div class="form-row csp-style-ef0b7a1148">
            ${['2kV','5kV','10kV'].map(v => `
              <div class="form-group csp-style-3922d32600">
                <label class="csp-style-0da13144de" for="pct-td-b-${b.replace(/-/g,'_')}-${v}">${v} — Tan δ / Cap (pF)</label>
                <input type="text" id="pct-td-b-${b.replace(/-/g,'_')}-${v}" placeholder="0.0003 / 840" />
              </div>`).join('')}
          </div>
        </div>`).join('')}
    </div>

    <!-- ── IR / PI section ───────────────────────────────────────── -->
    <div id="pct-sec-irpi" class="pct-section">
      <div class="form-section-title">Insulation Resistance &amp; Polarization Index (5 kV)</div>
      ${[
        ['HV–LV+Ground','pct-ir-hv-lv'],
        ['LV–HV+Ground','pct-ir-lv-hv'],
        ['TV–HV+LV+Ground','pct-ir-tv'],
      ].map(([lbl,id]) => `
        <div class="csp-style-a3e4919a39">
          <div class="csp-style-7be04e9d56">${lbl}</div>
          <div class="form-row csp-style-ef0b7a1148">
            <div class="form-group"><label for="${id}-1min">IR @ 1 min (MΩ)</label><input type="number" id="${id}-1min" step="0.1" placeholder="e.g. 20000" /></div>
            <div class="form-group"><label for="${id}-10min">IR @ 10 min (MΩ)</label><input type="number" id="${id}-10min" step="0.1" placeholder="e.g. 180000" /></div>
            <div class="form-group"><label for="${id}-pi">PI (10min / 1min)</label><input type="number" id="${id}-pi" step="0.01" placeholder="≥ 2.0 is good" /></div>
          </div>
        </div>`).join('')}
    </div>

    <!-- ── Core-Frame IR section ─────────────────────────────────── -->
    <div id="pct-sec-core-ir" class="pct-section">
      <div class="form-section-title">Core / Frame Insulation Resistance (2.5 kV)</div>
      <div class="form-row">
        <div class="form-group"><label for="pct-core-ir">Core–Frame IR (MΩ)</label><input type="number" id="pct-core-ir" step="0.1" placeholder="e.g. 5000" /></div>
        <div class="form-group"><label for="pct-frame-ir">Frame–Ground IR (MΩ)</label><input type="number" id="pct-frame-ir" step="0.1" placeholder="e.g. 8000" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pct-clamp-ir">Clamping Structure IR (MΩ)</label><input type="number" id="pct-clamp-ir" step="0.1" /></div>
        <div class="form-group"><label for="pct-shield-ir">Shield IR (MΩ)</label><input type="number" id="pct-shield-ir" step="0.1" /></div>
      </div>
    </div>

    <!-- ── Winding Resistance section ───────────────────────────── -->
    <div id="pct-sec-winding-res" class="pct-section">
      <div class="form-section-title">Winding Resistance Measurements</div>
      <p class="csp-style-3f317733c4">Measure at each tap (first, middle, last) and all three phases.</p>
      ${['HV','LV1','LV2','TV'].map(w => `
        <div class="csp-style-a3e4919a39">
          <div class="csp-style-7be04e9d56">Winding ${w}</div>
          <div class="form-row csp-style-ef0b7a1148">
            ${['R','Y','B'].map(ph => `
              <div class="form-group csp-style-3922d32600">
                <label class="csp-style-0da13144de" for="pct-wr-${w}-${ph}">${ph}-Phase (mΩ)</label>
                <input type="number" id="pct-wr-${w}-${ph}" step="0.001" placeholder="e.g. 123.45" />
              </div>`).join('')}
          </div>
        </div>`).join('')}
      <div class="form-row">
        <div class="form-group"><label for="pct-wr-temp">Winding Temp at Test (°C)</label><input type="number" id="pct-wr-temp" step="0.1" placeholder="e.g. 30" /></div>
        <div class="form-group"><label for="pct-wr-dev">Max Deviation from Nameplate (%)</label><input type="number" id="pct-wr-dev" step="0.01" placeholder="≤ 2%" /></div>
      </div>
    </div>

    <!-- ── Turn Ratio Test ───────────────────────────────────────── -->
    <div id="pct-sec-ttr" class="pct-section">
      <div class="form-section-title">Turn Ratio Test (TTR) — All Taps</div>
      <div class="form-row">
        <div class="form-group"><label for="pct-ttr-first">First Tap — Measured Ratio</label><input type="number" id="pct-ttr-first" step="0.001" /></div>
        <div class="form-group"><label for="pct-ttr-first-np">First Tap — Nameplate Ratio</label><input type="number" id="pct-ttr-first-np" step="0.001" /></div>
        <div class="form-group"><label for="pct-ttr-first-err">First Tap — Error (%)</label><input type="number" id="pct-ttr-first-err" step="0.001" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pct-ttr-mid">Middle Tap — Measured Ratio</label><input type="number" id="pct-ttr-mid" step="0.001" /></div>
        <div class="form-group"><label for="pct-ttr-mid-np">Middle Tap — Nameplate Ratio</label><input type="number" id="pct-ttr-mid-np" step="0.001" /></div>
        <div class="form-group"><label for="pct-ttr-mid-err">Middle Tap — Error (%)</label><input type="number" id="pct-ttr-mid-err" step="0.001" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pct-ttr-last">Last Tap — Measured Ratio</label><input type="number" id="pct-ttr-last" step="0.001" /></div>
        <div class="form-group"><label for="pct-ttr-last-np">Last Tap — Nameplate Ratio</label><input type="number" id="pct-ttr-last-np" step="0.001" /></div>
        <div class="form-group"><label for="pct-ttr-last-err">Last Tap — Error (%)</label><input type="number" id="pct-ttr-last-err" step="0.001" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pct-ttr-max-err">Max Error Across All Taps (%)</label><input type="number" id="pct-ttr-max-err" step="0.001" placeholder="≤ 0.5% acceptable" /></div>
      </div>
    </div>

    <!-- ── Magnetizing Current section ──────────────────────────── -->
    <div id="pct-sec-magcurrent" class="pct-section">
      <div class="form-section-title">Magnetizing Current Test</div>
      <p class="csp-style-3f317733c4">Test at all taps with single-phase and three-phase supply.</p>
      <div class="form-row">
        <div class="form-group"><label for="pct-mc-volt">Test Voltage Applied (V)</label><input type="number" id="pct-mc-volt" placeholder="e.g. 415" /></div>
        <div class="form-group"><label for="pct-mc-supply">Supply Type</label>
          <select id="pct-mc-supply">
            <option value="SINGLE_PHASE">Single Phase</option>
            <option value="THREE_PHASE">Three Phase</option>
            <option value="BOTH">Both</option>
          </select>
        </div>
      </div>
      ${['FIRST','MIDDLE','LAST'].map(tap => `
        <div class="csp-style-a3e4919a39">
          <div class="csp-style-7be04e9d56">${tap} Tap</div>
          <div class="form-row csp-style-ef0b7a1148">
            <div class="form-group"><label for="pct-mc-${tap}-r">I-R (mA)</label><input type="number" id="pct-mc-${tap}-r" step="0.01" /></div>
            <div class="form-group"><label for="pct-mc-${tap}-y">I-Y (mA)</label><input type="number" id="pct-mc-${tap}-y" step="0.01" /></div>
            <div class="form-group"><label for="pct-mc-${tap}-b">I-B (mA)</label><input type="number" id="pct-mc-${tap}-b" step="0.01" /></div>
          </div>
        </div>`).join('')}
    </div>

    <!-- ── Magnetic Balance section ─────────────────────────────── -->
    <div id="pct-sec-magbalance" class="pct-section">
      <div class="form-section-title">Magnetic Balance Test</div>
      <p class="csp-style-3f317733c4">Test at first, middle and last tap with single-phase supply.</p>
      ${['FIRST','MIDDLE','LAST'].map(tap => `
        <div class="csp-style-a3e4919a39">
          <div class="csp-style-7be04e9d56">${tap} Tap</div>
          <div class="form-row csp-style-ef0b7a1148">
            ${['V-RY','V-YB','V-BR','V-RN','V-YN','V-BN'].map(meas => `
              <div class="form-group csp-style-3922d32600">
                <label class="csp-style-0da13144de" for="pct-mb-${tap}-${meas.replace('-','_')}">${meas} (V)</label>
                <input type="number" id="pct-mb-${tap}-${meas.replace('-','_')}" step="0.1" />
              </div>`).join('')}
          </div>
        </div>`).join('')}
    </div>

    <!-- ── Short Circuit Impedance section ──────────────────────── -->
    <div id="pct-sec-sci" class="pct-section">
      <div class="form-section-title">Short Circuit Impedance Test</div>
      ${['FIRST','MIDDLE','LAST'].map(tap => `
        <div class="csp-style-a3e4919a39">
          <div class="csp-style-7be04e9d56">${tap} Tap</div>
          <div class="form-row csp-style-ef0b7a1148">
            <div class="form-group"><label for="pct-sci-${tap}-meas">Measured Imp (%)</label><input type="number" id="pct-sci-${tap}-meas" step="0.001" /></div>
            <div class="form-group"><label for="pct-sci-${tap}-np">Nameplate Imp (%)</label><input type="number" id="pct-sci-${tap}-np" step="0.001" /></div>
            <div class="form-group"><label for="pct-sci-${tap}-dev">Deviation (%)</label><input type="number" id="pct-sci-${tap}-dev" step="0.001" /></div>
          </div>
        </div>`).join('')}
      <div class="form-row">
        <div class="form-group"><label for="pct-sci-loadloss">Load Loss Measured (kW)</label><input type="number" id="pct-sci-loadloss" step="0.1" /></div>
        <div class="form-group"><label for="pct-sci-loadloss-np">Load Loss Nameplate (kW)</label><input type="number" id="pct-sci-loadloss-np" step="0.1" /></div>
      </div>
    </div>

    <!-- ── Vector Group section ──────────────────────────────────── -->
    <div id="pct-sec-vg" class="pct-section">
      <div class="form-section-title">Vector Group Verification</div>
      <div class="form-row">
        <div class="form-group"><label for="pct-vg-np">Nameplate Vector Group</label><input type="text" id="pct-vg-np" placeholder="e.g. YNd11" /></div>
        <div class="form-group"><label for="pct-vg-meas">Measured Vector Group</label><input type="text" id="pct-vg-meas" placeholder="e.g. YNd11" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pct-vg-match">Match</label>
          <select id="pct-vg-match">
            <option value="">Select</option>
            <option value="YES">Yes — Match</option>
            <option value="NO">No — Mismatch (FAIL)</option>
          </select>
        </div>
        <div class="form-group"><label for="pct-vg-remarks">Remarks</label><input type="text" id="pct-vg-remarks" /></div>
      </div>
    </div>

    <!-- ── CT Testing section ────────────────────────────────────── -->
    <div id="pct-sec-ct" class="pct-section">
      <div class="form-section-title">CT Testing</div>
      <p class="csp-style-3f317733c4">
        For CTs inside the tank: test with dry air flow in tank. Dew point of dry air generator ≤ −55 °C.
      </p>
      <div class="form-row">
        <div class="form-group"><label for="pct-ct-count">No. of CTs</label><input type="number" id="pct-ct-count" min="1" max="36" placeholder="e.g. 6" /></div>
        <div class="form-group"><label for="pct-ct-location">CT Location</label>
          <select id="pct-ct-location">
            <option value="BUSHING">Bushing CT (External)</option>
            <option value="TANK">Inside Tank (Turret)</option>
            <option value="BOTH">Both</option>
          </select>
        </div>
      </div>
      ${['CT-1','CT-2','CT-3','CT-4','CT-5','CT-6'].map(ct => `
        <div class="csp-style-a3e4919a39">
          <div class="csp-style-7be04e9d56">${ct}</div>
          <div class="form-row csp-style-ef0b7a1148">
            <div class="form-group csp-style-3922d32600"><label class="csp-style-0da13144de" for="pct-ct-${ct}-ratio">Ratio</label><input type="text" id="pct-ct-${ct}-ratio" placeholder="e.g. 400/1" /></div>
            <div class="form-group csp-style-3922d32600"><label class="csp-style-0da13144de" for="pct-ct-${ct}-ir">IR @ 500V (MΩ)</label><input type="number" id="pct-ct-${ct}-ir" step="0.1" /></div>
            <div class="form-group csp-style-3922d32600"><label class="csp-style-0da13144de" for="pct-ct-${ct}-res">Wdg Res (Ω)</label><input type="number" id="pct-ct-${ct}-res" step="0.001" /></div>
            <div class="form-group csp-style-3922d32600"><label class="csp-style-0da13144de" for="pct-ct-${ct}-knee">Knee Pt (V)</label><input type="number" id="pct-ct-${ct}-knee" step="0.1" /></div>
            <div class="form-group csp-style-3922d32600"><label class="csp-style-0da13144de" for="pct-ct-${ct}-pol">Polarity</label>
              <select id="pct-ct-${ct}-pol">
                <option value="">—</option>
                <option value="CORRECT">Correct</option>
                <option value="WRONG">Wrong</option>
              </select>
            </div>
          </div>
        </div>`).join('')}
      <div class="form-row">
        <div class="form-group"><label for="pct-ct-ir-between">IR Between CT Assemblies (MΩ)</label><input type="number" id="pct-ct-ir-between" step="0.1" /></div>
        <div class="form-group"><label for="pct-ct-ir-turret">IR CT Assembly–Turret Body (MΩ)</label><input type="number" id="pct-ct-ir-turret" step="0.1" /></div>
      </div>
    </div>

    <!-- ── SFRA section ──────────────────────────────────────────── -->
    <div id="pct-sec-sfra" class="pct-section">
      <div class="form-section-title">SFRA Test</div>
      <p class="csp-style-3f317733c4">Compare with Factory Acceptance Test (FAT) results. SFRA validates no winding deformation occurred during transport/erection.</p>
      <div class="form-row">
        <div class="form-group"><label for="pct-sfra-equip">SFRA Equipment Make/Model</label><input type="text" id="pct-sfra-equip" placeholder="e.g. Omicron FRAnalyzer" /></div>
        <div class="form-group"><label for="pct-sfra-fat-avail">FAT Reference Available</label>
          <select id="pct-sfra-fat-avail">
            <option value="YES">Yes</option>
            <option value="NO">No</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pct-sfra-cf-hv">Correlation Factor HV (R²)</label><input type="number" id="pct-sfra-cf-hv" step="0.001" min="0" max="1" placeholder="≥ 0.95 acceptable" /></div>
        <div class="form-group"><label for="pct-sfra-cf-lv">Correlation Factor LV (R²)</label><input type="number" id="pct-sfra-cf-lv" step="0.001" min="0" max="1" placeholder="≥ 0.95 acceptable" /></div>
        <div class="form-group"><label for="pct-sfra-cf-tv">Correlation Factor TV (R²)</label><input type="number" id="pct-sfra-cf-tv" step="0.001" min="0" max="1" /></div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label for="pct-sfra-deviations">Deviations / Anomalies Noted</label>
          <textarea id="pct-sfra-deviations" rows="3" placeholder="Describe any deviations from FAT reference…"></textarea>
        </div>
      </div>
    </div>

    <!-- ── Pre-Erection CT & Bushing Tests section ───────────────────── -->
    <div id="pct-sec-pre-erect-ct-bushing" class="pct-section">
      <div class="form-section-title">Pre-Erection CT &amp; Bushing Tests — At Site</div>
      <p class="csp-style-3f317733c4">
        Tests and checks conducted on CTs and Bushings at site before start of erection activities.
      </p>

      <!-- Checklist status overview -->
      <div class="csp-style-3b88fc06e5">
        <table class="csp-style-796deaa00c">
          <thead>
            <tr class="csp-style-d994785bfe">
              <th class="csp-style-bc3b959994">Sl.</th>
              <th class="csp-style-ce010f46e2">Description of Test</th>
              <th class="csp-style-b4ce0d7298">Status</th>
            </tr>
          </thead>
          <tbody>
            ${[
              [1, "Tests and checks on the turret CT's (HV, LV and Tertiary), Neutral turret CT's"],
              [2, "IR values check of the CT assembly mounting to the turret (For each and every turret — HV, LV, Neutral and Tertiary)"],
              [3, "IR values check between the individual CT of each complete CT assembly (all CTs as per R&D plate)"],
              [4, "Ratio test of the CT's"],
              [5, "Magnetising current and Knee point measurement of the CT's"],
              [6, "Tan delta and capacitance measurement of the Bushings at 2 kV, 5 kV &amp; 10 kV"],
              [7, "During the tan delta testing the magnetizing current values are to be also recorded"],
            ].map(([n, desc]) => `
              <tr class="csp-style-02c1276f88">
                <td class="csp-style-ca537987e7">${n}.</td>
                <td class="csp-style-265279a857">${desc}</td>
                <td class="csp-style-c19c341ea7">
                  <select class="csp-style-aade0676e8" id="pct-pect-chk-${n}">
                    <option value="PENDING">Pending</option>
                    <option value="DONE">Done \u2713</option>
                    <option value="NA">N/A</option>
                  </select>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>

      <!-- Section A: CT Measurements per Turret Type -->
      <div class="csp-style-508191e1bf">
        A. Turret CT Measurements
        <span class="csp-style-d0768a3346">(Items 1\u20135)</span>
      </div>
      ${['HV','LV','TERTIARY','NEUTRAL'].map(turret => `
        <div class="csp-style-2328aac93f">
          <div class="csp-style-f16ba1d5cf">
            <span class="csp-style-459a383c12">${turret}</span>
            <span class="csp-style-7e02baa4f7">Turret CTs</span>
          </div>
          <div class="form-row csp-style-248fd4434b">
            <div class="form-group">
              <label class="csp-style-0da13144de">No. of CTs (R&amp;D plate) [Item 1]</label>
              <input type="number" id="pct-pect-${turret.toLowerCase()}-count" min="1" max="12" placeholder="e.g. 3" />
            </div>
            <div class="form-group">
              <label class="csp-style-0da13144de">General Condition Check [Item 1]</label>
              <select id="pct-pect-${turret.toLowerCase()}-cond">
                <option value="">-- Select --</option>
                <option value="SATISFACTORY">Satisfactory</option>
                <option value="DEFECT">Defect Noted</option>
                <option value="NA">Not Applicable</option>
              </select>
            </div>
            <div class="form-group">
              <label class="csp-style-0da13144de">IR &mdash; CT Assembly to Turret (M&Omega;) [Item 2]</label>
              <input type="number" id="pct-pect-${turret.toLowerCase()}-ir-to-turret" step="0.1" placeholder="M\u03a9" />
            </div>
          </div>
          <div class="csp-style-01b5627214">
            Individual CT Measurements [Items 3, 4, 5]
          </div>
          <div class="csp-style-0ddf068bfb">
            <table class="csp-style-4302ab4355">
              <thead>
                <tr class="csp-style-a955ec7fd7">
                  <th class="csp-style-c1866458cf">CT #</th>
                  <th class="csp-style-72f1c05b7c">IR to Adj. CT (M&Omega;)<br><small class="csp-style-bd4a0bda49">Item 3</small></th>
                  <th class="csp-style-72f1c05b7c">Nameplate Ratio<br><small class="csp-style-bd4a0bda49">Item 4</small></th>
                  <th class="csp-style-72f1c05b7c">Measured Ratio<br><small class="csp-style-bd4a0bda49">Item 4</small></th>
                  <th class="csp-style-72f1c05b7c">Mag. Current (mA)<br><small class="csp-style-bd4a0bda49">Item 5</small></th>
                  <th class="csp-style-72f1c05b7c">Knee Point (V)<br><small class="csp-style-bd4a0bda49">Item 5</small></th>
                </tr>
              </thead>
              <tbody>
                ${[1,2,3,4,5,6].map(n => `
                  <tr>
                    <td class="csp-style-0f5347b2d7">${turret[0]}${n}</td>
                    <td class="csp-style-66590f82ec"><input class="csp-style-b6d8a1996f" type="number" id="pct-pect-${turret.toLowerCase()}-ct${n}-ir" step="0.1" placeholder="M\u03a9" /></td>
                    <td class="csp-style-66590f82ec"><input class="csp-style-b6d8a1996f" type="text" id="pct-pect-${turret.toLowerCase()}-ct${n}-ratio-np" placeholder="e.g. 400/1" /></td>
                    <td class="csp-style-66590f82ec"><input class="csp-style-b6d8a1996f" type="text" id="pct-pect-${turret.toLowerCase()}-ct${n}-ratio-m" placeholder="e.g. 400/1" /></td>
                    <td class="csp-style-66590f82ec"><input class="csp-style-b6d8a1996f" type="number" id="pct-pect-${turret.toLowerCase()}-ct${n}-mag" step="0.01" placeholder="mA" /></td>
                    <td class="csp-style-66590f82ec"><input class="csp-style-b6d8a1996f" type="number" id="pct-pect-${turret.toLowerCase()}-ct${n}-knee" step="0.1" placeholder="V" /></td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`).join('')}

      <!-- Section B: Bushing Tan Delta & Capacitance + Magnetizing Current -->
      <div class="csp-style-153e8d009b">
        B. Bushing Tan Delta &amp; Capacitance at 2 kV, 5 kV &amp; 10 kV
        <span class="csp-style-d0768a3346">(Items 6 &amp; 7)</span>
      </div>
      <p class="csp-style-3f317733c4">
        Record magnetizing current values simultaneously during tan delta testing (Item 7).
      </p>
      ${['HV-R','HV-Y','HV-B','LV-R','LV-Y','LV-B','Neutral'].map(b => {
        const bid = b.replace(/[^a-zA-Z0-9]/g,'_').toLowerCase();
        return `
        <div class="csp-style-f4d34ac7c4">
          <div class="csp-style-7be04e9d56">Bushing ${b}</div>
          <div class="csp-style-0ddf068bfb">
            <table class="csp-style-8d485eb86d">
              <thead>
                <tr class="csp-style-a955ec7fd7">
                  <th class="csp-style-a705d35541">Voltage</th>
                  <th class="csp-style-c7ce42fbb1">Tan &delta; (%)</th>
                  <th class="csp-style-c7ce42fbb1">Capacitance (pF)</th>
                  <th class="csp-style-c7ce42fbb1">Mag. Current (mA)<br><small class="csp-style-bd4a0bda49">Item 7</small></th>
                </tr>
              </thead>
              <tbody>
                ${['2kV','5kV','10kV'].map(v => `
                  <tr>
                    <td class="csp-style-1832b89cd4">${v}</td>
                    <td class="csp-style-66590f82ec"><input class="csp-style-b6d8a1996f" type="number" id="pct-pect-bush-${bid}-${v}-td" step="0.0001" placeholder="%" /></td>
                    <td class="csp-style-66590f82ec"><input class="csp-style-b6d8a1996f" type="number" id="pct-pect-bush-${bid}-${v}-cap" step="1" placeholder="pF" /></td>
                    <td class="csp-style-66590f82ec"><input class="csp-style-b6d8a1996f" type="number" id="pct-pect-bush-${bid}-${v}-mag" step="0.01" placeholder="mA" /></td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`;
      }).join('')}
    </div>

    <!-- ── CT's Test Format (Detailed) section ───────────────────────── -->
    <div id="pct-sec-ct-test-format" class="pct-section">
      <div class="form-section-title">CT's Test Format &mdash; Nameplate / FAT / Site Comparison</div>
      <p class="csp-style-3f317733c4">
        Record CT test values against nameplate specification, Factory Acceptance Test (FAT) values, and site-measured values
        for each CT on the turret assembly (up to 4 CTs per record).
      </p>

      <div class="form-row">
        <div class="form-group">
          <label>Turret Location *</label>
          <select id="pct-ctf-turret">
            <option value="">-- Select --</option>
            <option value="HV">HV Turret</option>
            <option value="LV">LV Turret</option>
            <option value="LV1">LV1 Turret</option>
            <option value="LV2">LV2 Turret</option>
            <option value="TERTIARY">Tertiary Turret</option>
            <option value="NEUTRAL">Neutral Turret</option>
          </select>
        </div>
        <div class="form-group">
          <label>CT Assembly Reference</label>
          <input type="text" id="pct-ctf-asmref" placeholder="e.g. LV1 CT Assembly" />
        </div>
        <div class="form-group">
          <label>R&amp;D Plate / Drawing Ref.</label>
          <input type="text" id="pct-ctf-rdref" placeholder="R&D plate / drawing no." />
        </div>
      </div>

      <div class="csp-style-07303623ea">
        Column labels &mdash; type a short identifier for each CT (e.g., "LV1 U CT1", "LV1 W CT1"). Leave unused columns empty.
      </div>
      <div class="form-row csp-style-248fd4434b">
        <div class="form-group"><label class="csp-style-0da13144de">CT-1 Label</label><input type="text" id="pct-ctf-ct1-label" placeholder="e.g. LV1 U CT1" data-csp-oninput="${sealDelegatedAction`ViewPreCommTests._syncCtfHeaders()`}" /></div>
        <div class="form-group"><label class="csp-style-0da13144de">CT-2 Label</label><input type="text" id="pct-ctf-ct2-label" placeholder="e.g. LV1 W CT1" data-csp-oninput="${sealDelegatedAction`ViewPreCommTests._syncCtfHeaders()`}" /></div>
        <div class="form-group"><label class="csp-style-0da13144de">CT-3 Label</label><input type="text" id="pct-ctf-ct3-label" placeholder="(optional)" data-csp-oninput="${sealDelegatedAction`ViewPreCommTests._syncCtfHeaders()`}" /></div>
        <div class="form-group"><label class="csp-style-0da13144de">CT-4 Label</label><input type="text" id="pct-ctf-ct4-label" placeholder="(optional)" data-csp-oninput="${sealDelegatedAction`ViewPreCommTests._syncCtfHeaders()`}" /></div>
      </div>

      <!-- Test parameter matrix -->
      <div class="csp-style-eee379efca">
        <table class="csp-style-58556e3759">
          <thead>
            <tr class="csp-style-d994785bfe">
              <th class="csp-style-b72805d971" rowspan="2">Parameter</th>
              <th class="csp-style-14ebc70c67" rowspan="2">Details as per<br>Name plate</th>
              <th class="csp-style-ff9548bd96" colspan="2" id="pct-ctf-hdr-ct1">CT-1</th>
              <th class="csp-style-ff9548bd96" colspan="2" id="pct-ctf-hdr-ct2">CT-2</th>
              <th class="csp-style-97a0884e2a" colspan="2" id="pct-ctf-hdr-ct3">CT-3</th>
              <th class="csp-style-97a0884e2a" colspan="2" id="pct-ctf-hdr-ct4">CT-4</th>
            </tr>
            <tr class="csp-style-d994785bfe">
              ${[1,2,3,4].flatMap(i => [
                `<th class="csp-style-4235ab4d48">FAT</th>`,
                `<th class="csp-style-4235ab4d48">Site</th>`
              ]).join('')}
            </tr>
          </thead>
          <tbody>
            ${[
              ['class',     'Class',                         'PS',     'PS'],
              ['nomratio',  'Nominal Ratio',                 'e.g. 2000/1',   ''],
              ['kneept',    'Knee Point Voltage (V)',        'e.g. 800',      ''],
              ['imag',      'I\u2098\u2090\u2098 at V\u2096 (mA)', 'e.g. 30',      ''],
              ['measratio', 'Measured Ratio',                'e.g. 2000/1',   ''],
              ['ratioerr',  'Ratio (% Error)',               'e.g. 0.15',     ''],
              ['polarity',  'Polarity',                      'Correct/Wrong', ''],
              ['res75',     'Resistance at 75&deg;C (\u03a9)', 'e.g. 2.5',    ''],
            ].map(([slug, label, ph, dflt]) => `
              <tr>
                <td class="csp-style-96afef74c9">${label}</td>
                <td class="csp-style-d50e5fc06e">
                  <input class="csp-style-ef9db37346" type="text" id="pct-ctf-${slug}-np" value="${dflt}" placeholder="${ph}"
                         />
                </td>
                ${[1,2,3,4].flatMap(i => [
                  `<td class="csp-style-d50e5fc06e"><input class="csp-style-ef9db37346" type="text" id="pct-ctf-${slug}-ct${i}-fat" /></td>`,
                  `<td class="csp-style-d50e5fc06e"><input class="csp-style-ef9db37346" type="text" id="pct-ctf-${slug}-ct${i}-site" /></td>`
                ]).join('')}
              </tr>`).join('')}
          </tbody>
        </table>
      </div>

      <div class="form-row csp-style-8c40c9a553">
        <div class="form-group">
          <label>Overall Test Assessment</label>
          <select id="pct-ctf-assess">
            <option value="">-- Select --</option>
            <option value="SATISFACTORY">Satisfactory &mdash; all within tolerance</option>
            <option value="MARGINAL">Marginal &mdash; minor deviations noted</option>
            <option value="FAIL">Fail &mdash; major deviations, retest required</option>
          </select>
        </div>
        <div class="form-group">
          <label>Reference Standard</label>
          <input type="text" id="pct-ctf-std" placeholder="e.g. IEC 61869-2, IS 2705" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Test Remarks / Observations</label>
          <textarea id="pct-ctf-remarks" rows="2" placeholder="Deviations from FAT/nameplate, observations during test, polarity check notes, etc."></textarea>
        </div>
      </div>
    </div>

    <!-- ── CT Phase Injection Test section ──────────────────────────── -->
    <div id="pct-sec-ct-phase-injection" class="pct-section">
      <div class="form-section-title">CT Phase Injection Test &mdash; Core Balance</div>
      <p class="csp-style-3f317733c4">
        For each CT core, record readings when current is injected from R, Y and B phases.
        <strong>R</strong> = measured reading on the R terminal &nbsp;|&nbsp;
        <strong>N</strong> = measured reading on the Neutral terminal.
        "CT Core Used" identifies the relay/protection core mapped to each injection.
      </p>

      <div class="form-row csp-style-248fd4434b">
        <div class="form-group">
          <label>Test Voltage / Current Applied</label>
          <input type="text" id="pct-pi-test-input" placeholder="e.g. 240 V single-phase" />
        </div>
        <div class="form-group">
          <label>Test Instrument</label>
          <input type="text" id="pct-pi-instrument" placeholder="Make &amp; Model" />
        </div>
        <div class="form-group">
          <label>Dry Air Dew Point (°C)</label>
          <input type="number" id="pct-pi-dewpoint" step="0.1" placeholder="≤ −55 °C for in-tank CTs" />
        </div>
      </div>

      <div class="csp-style-eee379efca">
        <table class="csp-style-33e5167f19">
          <thead>
            <tr class="csp-style-d994785bfe">
              <th class="csp-style-bbedabbb5b" rowspan="2">CT Location / Core</th>
              <th class="csp-style-ff9548bd96" colspan="2">R phase Injection</th>
              <th class="csp-style-ff9548bd96" colspan="2">Y phase Injection</th>
              <th class="csp-style-ff9548bd96" colspan="2">B phase Injection</th>
              <th class="csp-style-56e0e3a55c" rowspan="2">CT Core<br>Used</th>
              <th class="csp-style-56e0e3a55c" rowspan="2">Remarks</th>
            </tr>
            <tr class="csp-style-d994785bfe">
              <th class="csp-style-5fbeb830df">R</th>
              <th class="csp-style-5fbeb830df">N</th>
              <th class="csp-style-5fbeb830df">R</th>
              <th class="csp-style-5fbeb830df">N</th>
              <th class="csp-style-5fbeb830df">R</th>
              <th class="csp-style-5fbeb830df">N</th>
            </tr>
          </thead>
          <tbody>
            ${[
              { id:'hv',   label:'HV Turret (HV BCT)',       cores:['1','2','3','4','5','6','n'], bg:'#eff6ff' },
              { id:'iv',   label:'IV Turret (IV BCT)',        cores:['1','2','3','4','5','6','n'], bg:'#f0fdf4' },
              { id:'nbct', label:'Neutral Turret (NBCT)',     cores:['1','2','n'],                 bg:'#fefce8' },
              { id:'nct',  label:'Neutral CT External (NCT)', cores:['1','2','n'],                 bg:'#fff7ed' },
            ].flatMap(({ id, label, cores, bg }) => [
              `<tr data-csp-style="background:${bg}">
                <td class="csp-style-5c22179206" colspan="9">${label}</td>
              </tr>`,
              ...cores.map(c => {
                const rid = `pct-pi-${id}-c${c}`;
                const isN = c === 'n';
                return `<tr data-csp-style="${isN ? 'background:var(--gray-50)' : ''}">
                  <td data-csp-style="padding:.3rem .65rem;border:1px solid var(--gray-300);font-weight:${isN ? '500' : '400'};color:var(--gray-700);padding-left:1.25rem">Core ${c === 'n' ? 'n (additional)' : c}</td>
                  <td class="csp-style-d50e5fc06e"><input class="csp-style-5ff6a13390" type="text" id="${rid}-rr" placeholder="—" /></td>
                  <td class="csp-style-d50e5fc06e"><input class="csp-style-5ff6a13390" type="text" id="${rid}-rn" placeholder="—" /></td>
                  <td class="csp-style-d50e5fc06e"><input class="csp-style-5ff6a13390" type="text" id="${rid}-yr" placeholder="—" /></td>
                  <td class="csp-style-d50e5fc06e"><input class="csp-style-5ff6a13390" type="text" id="${rid}-yn" placeholder="—" /></td>
                  <td class="csp-style-d50e5fc06e"><input class="csp-style-5ff6a13390" type="text" id="${rid}-br" placeholder="—" /></td>
                  <td class="csp-style-d50e5fc06e"><input class="csp-style-5ff6a13390" type="text" id="${rid}-bn" placeholder="—" /></td>
                  <td class="csp-style-d50e5fc06e"><input class="csp-style-5ff6a13390" type="text" id="${rid}-coreused" placeholder="e.g. P1" /></td>
                  <td class="csp-style-d50e5fc06e"><input class="csp-style-f46cb625e9" type="text" id="${rid}-rem" placeholder="—" /></td>
                </tr>`;
              }),
            ]).join('')}
          </tbody>
        </table>
      </div>

      <div class="form-row csp-style-8c40c9a553">
        <div class="form-group">
          <label>Overall Test Assessment</label>
          <select id="pct-pi-assess">
            <option value="">-- Select --</option>
            <option value="SATISFACTORY">Satisfactory &mdash; all cores balance within tolerance</option>
            <option value="MARGINAL">Marginal &mdash; minor deviations noted</option>
            <option value="FAIL">Fail &mdash; core imbalance detected</option>
          </select>
        </div>
        <div class="form-group">
          <label>Test Remarks / Observations</label>
          <textarea id="pct-pi-remarks" rows="2" placeholder="Core balance observations, any cores with high deviation, re-test results, etc."></textarea>
        </div>
      </div>
    </div>

    <!-- ── Bushing Capacitance & Tan Delta Test Format section ──────── -->
    <div id="pct-sec-bushing-cap-td" class="pct-section">
      <div class="form-section-title">Capacitance &amp; Tan Delta Test Format &mdash; Bushings</div>

      <!-- Equipment details header -->
      <div class="csp-style-2328aac93f">
        <div class="csp-style-6adc0e0eca">Equipment Details</div>
        <div class="form-row csp-style-e9520ddd6e">
          <div class="form-group">
            <label class="csp-style-0da13144de">Make</label>
            <input type="text" id="pct-bctd-make" placeholder="e.g. Omicron, Megger" />
          </div>
          <div class="form-group">
            <label class="csp-style-0da13144de">Model</label>
            <input type="text" id="pct-bctd-model" placeholder="e.g. BDS 5910" />
          </div>
          <div class="form-group">
            <label class="csp-style-0da13144de">Sl. No.</label>
            <input type="text" id="pct-bctd-serial" placeholder="Instrument serial no." />
          </div>
        </div>
        <div class="form-row csp-style-ef0b7a1148">
          <div class="form-group">
            <label class="csp-style-0da13144de">Calibration Validity</label>
            <input type="date" id="pct-bctd-cal-date" />
          </div>
          <div class="form-group">
            <label class="csp-style-0da13144de">Ambient Temp. (°C)</label>
            <input type="number" id="pct-bctd-amb-temp" step="0.1" placeholder="e.g. 32" />
          </div>
          <div class="form-group">
            <label class="csp-style-0da13144de">Humidity (%RH)</label>
            <input type="number" id="pct-bctd-humidity" min="0" max="100" placeholder="e.g. 55" />
          </div>
        </div>
      </div>

      <!-- Main 12-bushing × 3-voltage measurement table -->
      <div class="csp-style-eee379efca">
        <table class="csp-style-33e5167f19">
          <thead>
            <tr class="csp-style-d994785bfe">
              <th class="csp-style-5180a0c6b4">Sl.<br>No.</th>
              <th class="csp-style-fe431a5770">Bushing<br>Sl. No.</th>
              <th class="csp-style-621940fb99">OEM</th>
              <th class="csp-style-de6b5e3947">R&amp;D<br>Plate ID</th>
              <th class="csp-style-de6b5e3947">Appl.<br>voltage &mdash; kV</th>
              <th class="csp-style-ef6251418a">Capacitance</th>
              <th class="csp-style-67a66ed2e6">Tan<br>delta</th>
              <th class="csp-style-ef6251418a">Magnetising<br>Current</th>
            </tr>
          </thead>
          <tbody>
            ${Array.from({length:12}, (_,i) => {
              const n = i + 1;
              const bg = n % 2 === 0 ? 'var(--gray-50)' : '#fff';
              const voltages = ['2','5','10'];
              return voltages.map((v, vi) => {
                const isFirst = vi === 0;
                const cells = isFirst ? `
                  <td class="csp-style-a7d9ada30f" rowspan="3">${n}.</td>
                  <td class="csp-style-e335f369df" rowspan="3"><input class="csp-style-0ec632f259" type="text" id="pct-bctd-b${n}-slno" placeholder="Bushing S/N" /></td>
                  <td class="csp-style-e335f369df" rowspan="3"><input class="csp-style-0ec632f259" type="text" id="pct-bctd-b${n}-oem" placeholder="OEM" /></td>
                  <td class="csp-style-e335f369df" rowspan="3"><input class="csp-style-0ec632f259" type="text" id="pct-bctd-b${n}-rdid" placeholder="Plate ID" /></td>` : '';
                const vSlug = `${v}kv`;
                const vLabel = `${v} kV`;
                const borderTop = isFirst ? '' : 'border-top:1px solid var(--gray-200);';
                return `<tr data-csp-style="background:${bg}">
                  ${cells}
                  <td data-csp-style="padding:.3rem .4rem;border:1px solid var(--gray-300);text-align:center;font-weight:500;color:var(--gray-600);${borderTop}">${vLabel}</td>
                  <td data-csp-style="padding:.1rem .2rem;border:1px solid var(--gray-300);${borderTop}"><input class="csp-style-f66fe89ca2" type="number" id="pct-bctd-b${n}-${vSlug}-cap" step="0.01" placeholder="pF" /></td>
                  <td data-csp-style="padding:.1rem .2rem;border:1px solid var(--gray-300);${borderTop}"><input class="csp-style-f66fe89ca2" type="number" id="pct-bctd-b${n}-${vSlug}-td" step="0.0001" placeholder="%" /></td>
                  <td data-csp-style="padding:.1rem .2rem;border:1px solid var(--gray-300);${borderTop}"><input class="csp-style-f66fe89ca2" type="number" id="pct-bctd-b${n}-${vSlug}-mag" step="0.01" placeholder="mA" /></td>
                </tr>`;
              }).join('');
            }).join('')}
          </tbody>
        </table>
      </div>

      <div class="form-row csp-style-8c40c9a553">
        <div class="form-group">
          <label>Overall Assessment</label>
          <select id="pct-bctd-assess">
            <option value="">-- Select --</option>
            <option value="PASS">Pass &mdash; all within limits</option>
            <option value="MARGINAL">Marginal &mdash; minor deviations</option>
            <option value="FAIL">Fail &mdash; retest / investigate</option>
          </select>
        </div>
        <div class="form-group">
          <label>Acceptance Criteria Reference</label>
          <input type="text" id="pct-bctd-criteria" placeholder="e.g. Tan \u03b4 &lt; 0.7%, \u0394C1 &lt; 10% — IEC 60137" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Remarks / Observations</label>
          <textarea id="pct-bctd-remarks" rows="2" placeholder="Bushings with elevated tan delta, temperature correction applied, deviations, etc."></textarea>
        </div>
      </div>
    </div>

    <!-- ── CT Testing — Full Procedure section ──────────────────────── -->
    <div id="pct-sec-ct-full-procedure" class="pct-section">
      <div class="form-section-title">CT Testing &mdash; Full Procedure</div>

      <!-- Procedure notes panel -->
      <div class="csp-style-03bc7c110b">
        <div class="csp-style-239c2b55db">&#9432; Procedure Notes &amp; Acceptance Criteria</div>
        <ul class="csp-style-7cdab3a72f">
          <li>CT should <strong>not saturate</strong> at <strong>110% of Knee Point Voltage (V<sub>k</sub>)</strong>.</li>
          <li>If Knee Point Voltage is not stated on nameplate, <strong>Knee Point Current</strong> may be taken into consideration.</li>
          <li><strong>For CTs inside tank:</strong> test with dry air flow in the tank. Dew point of dry air generator must be <strong>&minus;55&thinsp;&deg;C or better</strong>.</li>
        </ul>
      </div>

      <!-- Test instrument & conditions -->
      <div class="form-row">
        <div class="form-group">
          <label>Megger Make / Model (500 V)</label>
          <input type="text" id="pct-ctfp-megger" placeholder="e.g. Megger MIT525" />
        </div>
        <div class="form-group">
          <label>TTR / Ratio Test Instrument</label>
          <input type="text" id="pct-ctfp-ttr-inst" placeholder="Make &amp; Model" />
        </div>
        <div class="form-group">
          <label>Dew Point &mdash; Dry Air Generator (&deg;C)</label>
          <input type="number" id="pct-ctfp-dewpoint" step="0.1" placeholder="&le; &minus;55 &deg;C" />
        </div>
        <div class="form-group">
          <label>Dry Air Flow Confirmed (in-tank CTs)</label>
          <select id="pct-ctfp-dryair">
            <option value="">-- Select --</option>
            <option value="YES">Yes &mdash; Confirmed</option>
            <option value="NA">N/A (External / Bushing CTs)</option>
          </select>
        </div>
      </div>

      <!-- Per-CT comprehensive test table -->
      <div class="csp-style-a93fe03403">
        Enter test results for each bushing CT below (up to 12 CTs).
      </div>
      <div class="csp-style-eee379efca">
        <table class="csp-style-1a2f74e62c">
          <thead>
            <tr class="csp-style-d994785bfe">
              <th class="csp-style-62e0e94e47">CT<br>Designation</th>
              <th class="csp-style-5db9686ca9">Continuity<br>Check</th>
              <th class="csp-style-58bce30aaf">IR @500 V<br>(M&Omega;)</th>
              <th class="csp-style-58bce30aaf">Sec. Wdg.<br>Res. (&Omega;)</th>
              <th class="csp-style-2928256976">Nameplate<br>Ratio</th>
              <th class="csp-style-2928256976">Measured<br>Ratio</th>
              <th class="csp-style-4857265b3d">Ratio<br>Error (%)</th>
              <th class="csp-style-8acb65df07">Polarity</th>
              <th class="csp-style-c0023e2f59">Knee Pt.<br>V<sub>k</sub> (V)</th>
              <th class="csp-style-c0023e2f59">I<sub>mag</sub> @V<sub>k</sub><br>(mA)</th>
              <th class="csp-style-2928256976">@110% V<sub>k</sub><br>Saturate?</th>
            </tr>
          </thead>
          <tbody>
            ${Array.from({length:12}, (_,i) => {
              const n = i + 1;
              const bg = n % 2 === 0 ? 'var(--gray-50)' : '#fff';
              const inp = (id, type, ph, extra='') =>
                `<input class="csp-style-e027aa22c2" type="${type}" id="${id}" placeholder="${ph}" ${extra} />`;
              const sel = (id, opts) =>
                `<select class="csp-style-2c42de5cca" id="${id}">${opts}</select>`;
              return `
              <tr data-csp-style="background:${bg}">
                <td class="csp-style-d50e5fc06e">${inp(`pct-ctfp-ct${n}-desig`,'text',`CT-${n}`)}</td>
                <td class="csp-style-d50e5fc06e">${sel(`pct-ctfp-ct${n}-cont`,'<option value="">--</option><option value="PASS">Pass</option><option value="FAIL">Fail</option><option value="OPEN">Open</option>')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-ctfp-ct${n}-ir`,'number','M\u03a9','step="0.1"')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-ctfp-ct${n}-res`,'number','\u03a9','step="0.001"')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-ctfp-ct${n}-ratio-np`,'text','e.g. 400/1')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-ctfp-ct${n}-ratio-m`,'text','e.g. 400/1')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-ctfp-ct${n}-ratio-err`,'number','%','step="0.01"')}</td>
                <td class="csp-style-d50e5fc06e">${sel(`pct-ctfp-ct${n}-pol`,'<option value="">--</option><option value="CORRECT">Correct</option><option value="REVERSED">Reversed</option>')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-ctfp-ct${n}-knee`,'number','V','step="0.1"')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-ctfp-ct${n}-imag`,'number','mA','step="0.01"')}</td>
                <td class="csp-style-d50e5fc06e">${sel(`pct-ctfp-ct${n}-sat110`,'<option value="">--</option><option value="NO">No \u2014 Pass</option><option value="YES">Yes \u2014 Fail</option>')}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>

      <div class="form-row csp-style-8c40c9a553">
        <div class="form-group">
          <label>Overall CT Test Result</label>
          <select id="pct-ctfp-overall">
            <option value="">-- Select --</option>
            <option value="PASS">Pass &mdash; all CTs within acceptance criteria</option>
            <option value="MARGINAL">Marginal &mdash; deviations noted, acceptable</option>
            <option value="FAIL">Fail &mdash; one or more CTs outside criteria</option>
          </select>
        </div>
        <div class="form-group">
          <label>Reference Standard</label>
          <input type="text" id="pct-ctfp-std" placeholder="e.g. IEC 61869-2, IS 2705, IEEE C57.13" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Remarks / Observations</label>
          <textarea id="pct-ctfp-remarks" rows="2" placeholder="CTs with anomalies, re-test results, knee point current used (if Vk not stated), etc."></textarea>
        </div>
      </div>
    </div>

    <!-- ── Condenser Bushing Testing — Full Procedure section ─────────── -->
    <div id="pct-sec-condenser-bushing" class="pct-section">
      <div class="form-section-title">Condenser Bushing Testing &mdash; Capacitance &amp; Tan &delta; (Full Procedure)</div>

      <!-- Scope note -->
      <div class="csp-style-84bdc4383e">
        <div class="csp-style-3f0f758b4d">Scope</div>
        Capacitance and Tan Delta (Dissipation Factor) tests on high-voltage bushings assess insulation health and detect early signs of deterioration such as moisture ingress, carbonisation, or mechanical damage.
        OIP, RIP and RIS bushings of the transformer must be tested for capacitance and tan delta values <strong>before commencement of erection activities</strong>.
      </div>

      <!-- Pre-test conditions checklist -->
      <div class="csp-style-8b9865ebdd">
        Pre-Test Conditions Checklist
      </div>
      <div class="csp-style-b1ad589ff0">
        <table class="csp-style-796deaa00c">
          <thead>
            <tr class="csp-style-d994785bfe">
              <th class="csp-style-e19427b8fd">Sl.</th>
              <th class="csp-style-457247c785">Condition / Precaution</th>
              <th class="csp-style-0c24c3366f">Status</th>
            </tr>
          </thead>
          <tbody>
            ${[
              'Bushing stored <strong>&gt; 180 days</strong>: make bushing vertical and maintain for <strong>12 hours</strong> before testing.',
              'If tested in <strong>hanging condition</strong>: angle from horizontal must be <strong>30&ndash;40&deg;</strong>; ensure complete core is soaked for <strong>minimum 30 min</strong> before voltage application.',
              '<strong>OIP, RIP and RIS</strong> bushings of the transformer identified and scheduled for capacitance and tan delta testing.',
              'All test team members briefed on <strong>sensitive test precautions</strong> before testing.',
              '<strong>Air part</strong> of the bushing cleaned thoroughly of all moisture, dust and dirt particles / accumulations.',
              'For <strong>OIP bushings</strong>: <strong>top air part</strong> AND <strong>bottom oil part</strong> are thoroughly cleaned.',
            ].map((cond, i) => `
              <tr class="csp-style-02c1276f88">
                <td class="csp-style-255d8233b2">${i+1}.</td>
                <td class="csp-style-80e8f1b432">${cond}</td>
                <td class="csp-style-c19c341ea7">
                  <select class="csp-style-aade0676e8" id="pct-cb-pre-${i+1}">
                    <option value="PENDING">Pending</option>
                    <option value="DONE">Done \u2713</option>
                    <option value="NA">N/A</option>
                  </select>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>

      <!-- Atmospheric conditions -->
      <div class="csp-style-73e96615e7">
        Atmospheric Conditions
        <span class="csp-style-d0768a3346">&nbsp;(Preferred: sunny &amp; dry, humidity 50&ndash;60%)</span>
      </div>
      <div class="form-row csp-style-248fd4434b">
        <div class="form-group">
          <label>Weather Conditions</label>
          <select id="pct-cb-weather">
            <option value="">-- Select --</option>
            <option value="SUNNY_DRY">Sunny and Dry (Preferred)</option>
            <option value="CLOUDY_DRY">Cloudy but Dry</option>
            <option value="OVERCAST_HUMID">Overcast / Humid</option>
            <option value="RAINY">Rainy (Not Recommended)</option>
          </select>
        </div>
        <div class="form-group">
          <label>Humidity (%RH)</label>
          <input type="number" id="pct-cb-humidity" min="0" max="100" step="0.1" placeholder="Preferred: 50&ndash;60%" />
        </div>
        <div class="form-group">
          <label>Ambient Temp. (&deg;C)</label>
          <input type="number" id="pct-cb-amb-temp" step="0.1" placeholder="e.g. 30" />
        </div>
      </div>

      <!-- Bushing type & storage -->
      <div class="csp-style-73e96615e7">
        Bushing Details
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Bushing Types Under Test</label>
          <div class="csp-style-6aad2bb9b4">
            <label class="csp-style-ec2bbda292">
              <input type="checkbox" id="pct-cb-type-oip" data-csp-onchange="${sealDelegatedAction`ViewPreCommTests._updateStandingReadiness()`}" /> OIP
            </label>
            <label class="csp-style-ec2bbda292">
              <input type="checkbox" id="pct-cb-type-rip" data-csp-onchange="${sealDelegatedAction`ViewPreCommTests._updateStandingReadiness()`}" /> RIP
            </label>
            <label class="csp-style-ec2bbda292">
              <input type="checkbox" id="pct-cb-type-ris" /> RIS
            </label>
          </div>
        </div>
        <div class="form-group">
          <label>Storage Duration at Site (days)</label>
          <input type="number" id="pct-cb-storage-days" min="0" placeholder="Enter total days"
            data-csp-oninput="${sealDelegatedAction`ViewPreCommTests._updateStandingReadiness()`}" />
        </div>
        <div class="form-group">
          <label>If &gt; 180 days &mdash; Standing Time Given (hrs)</label>
          <input type="number" id="pct-cb-standing-hrs" min="0" step="0.5" placeholder="&ge; 12 hrs"
            data-csp-oninput="${sealDelegatedAction`ViewPreCommTests._updateStandingReadiness()`}" />
        </div>
      </div>

      <!-- ── Standing Time Readiness Indicator ───────────────────────── -->
      <div class="csp-style-2dc070822f" id="pct-cb-standing-banner">
        <span class="csp-style-f15bdb61bd" id="pct-cb-standing-icon"></span>
        <span id="pct-cb-standing-msg"></span>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label>Test Instrument (Make / Model)</label>
          <input type="text" id="pct-cb-inst" placeholder="e.g. Omicron BDS 5910" />
        </div>
        <div class="form-group">
          <label>Instrument Serial / Cal. Valid Until</label>
          <input type="text" id="pct-cb-inst-cal" placeholder="Serial no. &mdash; Cal. date" />
        </div>
      </div>

      <!-- Assessment -->
      <div class="form-row">
        <div class="form-group">
          <label>Pre-Test Checklist Status</label>
          <select id="pct-cb-checklist-status">
            <option value="">-- Select --</option>
            <option value="ALL_CLEAR">All Clear &mdash; Ready to Test</option>
            <option value="CONDITIONAL">Conditional &mdash; deviations noted below</option>
            <option value="NOT_READY">Not Ready &mdash; conditions not met</option>
          </select>
        </div>
        <div class="form-group">
          <label>Overall Test Assessment</label>
          <select id="pct-cb-overall">
            <option value="">-- Select --</option>
            <option value="PASS">Pass &mdash; all bushings within limits</option>
            <option value="MARGINAL">Marginal &mdash; caution bushings found</option>
            <option value="FAIL">Fail &mdash; bushing(s) failed, hold erection</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Remarks / Observations</label>
          <textarea id="pct-cb-remarks" rows="3" placeholder="Deviations from preconditions, humidity outside range, bushings with elevated tan delta, actions taken, etc."></textarea>
        </div>
      </div>
    </div>

    <!-- ── Pre-Erection Accessories Inspection (Part B) section ─────── -->
    <div id="pct-sec-pre-erect-accessories" class="pct-section">
      <div class="form-section-title">Pre-Erection Accessories Inspection &mdash; Part B</div>
      <p class="csp-style-4caedae1d1">
        Checks on transformer accessories before starting erection. Inspection and cleaning of fabrication accessories
        per the plant procedure. Document each item photographically and maintain EOD pressure test records.
      </p>

      ${(() => {
        // Helper to render a consistent item card header
        const card = (num, title, body) => `
          <div class="csp-style-4020edd929">
            <div class="csp-style-d3720a692a">
              <span class="csp-style-13e91a288e">${num}</span>
              <span class="csp-style-3782f6efb5">${title}</span>
            </div>
            ${body}
          </div>`;
        const note = (txt) => `
          <div class="csp-style-cac588301c">
            <strong class="csp-style-91ee9a7572">Note:</strong> ${txt}
          </div>`;
        const okSelect = (id) =>
          `<select id="${id}"><option value="">-- Select --</option><option value="OK">OK</option><option value="ISSUES">Issues Found</option><option value="CLEANED_OK">Cleaned &mdash; OK</option><option value="NA">N/A</option></select>`;
        const ynSelect = (id) =>
          `<select id="${id}"><option value="">-- Select --</option><option value="YES">Yes</option><option value="NO">No</option><option value="NA">N/A</option></select>`;
        const chk = (id, lbl) =>
          `<label class="csp-style-ef07ee752b"><input type="checkbox" id="${id}" /> ${lbl}</label>`;

        return [
          /* ── Item 1 — Cooler Pipeline ─────────────────────────── */
          card(1, 'Cooler Pipeline',
            `<div class="form-row">
              <div class="form-group"><label>Inside surface condition</label>${okSelect('pct-pea-c1-inside')}</div>
              <div class="form-group"><label>Flange surface condition</label>${okSelect('pct-pea-c1-flange')}</div>
              <div class="form-group"><label>Groove surface (for gaskets)</label>${okSelect('pct-pea-c1-groove')}</div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Pipeline supports aligned (water-level checked)</label>${ynSelect('pct-pea-c1-support')}</div>
              <div class="form-group"><label>Touch-up painting performed</label>${ynSelect('pct-pea-c1-paint')}</div>
              <div class="form-group"><label>Gaskets replaced with new ones</label>${ynSelect('pct-pea-c1-gasket')}</div>
            </div>
            <div class="csp-style-caa8dc478e">Cleaning Methods Used:</div>
            <div class="csp-style-042ec2dfb8">
              ${chk('pct-pea-c1-cln-dryair','Dry air flushing')}
              ${chk('pct-pea-c1-cln-cotton','Cotton cloth')}
              ${chk('pct-pea-c1-cln-thinner','Thinner')}
              ${chk('pct-pea-c1-cln-brush','Brush')}
              ${chk('pct-pea-c1-cln-oil','Oil flushing (finalising)')}
            </div>
            ${note('If necessary, clean inside using dry air flushing, cotton cloth, thinner, brush and finalise with oil flushing. Touch-up paint if inside paint is not proper. Clean flanges and grooves; replace gaskets with new ones and ensure correct placement.')}
            <div class="form-row"><div class="form-group"><label>Remarks</label><textarea id="pct-pea-c1-rem" rows="2" placeholder="Stressed joints, support deviations, leakage concerns, etc."></textarea></div></div>`
          ),

          /* ── Item 2 — Turrets (Pressure Check) ─────────────────── */
          card(2, 'Turrets &mdash; Pressure Check',
            `<div class="form-row">
              <div class="form-group"><label>Turrets received under pressurised conditions</label>${ynSelect('pct-pea-c2-pressurised')}</div>
              <div class="form-group"><label>Positive pressure maintained at receipt</label>${ynSelect('pct-pea-c2-positive')}</div>
              <div class="form-group"><label>Pressure reading (bar / kg/cm&sup2;)</label><input type="number" id="pct-pea-c2-value" step="0.01" placeholder="e.g. 0.2" /></div>
            </div>
            <div class="form-row"><div class="form-group"><label>Remarks</label><textarea id="pct-pea-c2-rem" rows="2" placeholder="Handling issues, pressure drop observed, etc."></textarea></div></div>`
          ),

          /* ── Item 3 — Radiators ───────────────────────────────── */
          card(3, 'Radiators',
            `<div class="form-row">
              <div class="form-group"><label>Sent pressurised, pressure maintained</label>${ynSelect('pct-pea-c3-pressure')}</div>
              <div class="form-group"><label>Handling issues observed</label>${ynSelect('pct-pea-c3-handling')}</div>
              <div class="form-group"><label>Borescope inspection done (if no pressure)</label>${ynSelect('pct-pea-c3-borescope')}</div>
            </div>
            <div class="csp-style-caa8dc478e">Borescope Findings:</div>
            <div class="csp-style-042ec2dfb8">
              ${chk('pct-pea-c3-fnd-carbon','Loose carbon / dust')}
              ${chk('pct-pea-c3-fnd-rust','Rusting')}
              ${chk('pct-pea-c3-fnd-foreign','Foreign particles')}
              ${chk('pct-pea-c3-fnd-clean','Clean &mdash; no issues')}
            </div>
            <div class="form-row">
              <div class="form-group"><label>Internal paint dryness</label>${okSelect('pct-pea-c3-paint')}</div>
              <div class="form-group"><label>Radiator flange healthiness</label>${okSelect('pct-pea-c3-flange')}</div>
              <div class="form-group"><label>Cooler Bank Type</label>
                <select id="pct-pea-c3-bank">
                  <option value="">--</option>
                  <option value="HEADER">Header-based (radiator in place)</option>
                  <option value="TANK_MOUNTED">Tank-mounted (remove &amp; flush)</option>
                </select>
              </div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Oil flushing performed</label>${ynSelect('pct-pea-c3-oilflush')}</div>
              <div class="form-group"><label>Flange touch-up painting done</label>${ynSelect('pct-pea-c3-paintup')}</div>
              <div class="form-group"><label>Mounting gaskets changed</label>${ynSelect('pct-pea-c3-gasket')}</div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Mounted immediately after flushing &amp; pressurised</label>${ynSelect('pct-pea-c3-remount')}</div>
            </div>
            ${note('Header-based bank: flush oil in mounted condition. Tank-mounted: flush hot oil holding radiator vertical, push oil from top into a container with filter-machine suction; tilt to clear residual oil, remove and flush inside with oil circulation. Touch-up paint radiator flange surfaces and change mounting gaskets. After flushing, mount immediately, tighten and pressurise.')}
            <div class="form-row"><div class="form-group"><label>Remarks</label><textarea id="pct-pea-c3-rem" rows="2"></textarea></div></div>`
          ),

          /* ── Item 4 — Headers ──────────────────────────────────── */
          card(4, 'Headers',
            `<div class="form-row">
              <div class="form-group"><label>Inside surface condition</label>${okSelect('pct-pea-c4-inside')}</div>
              <div class="form-group"><label>Flange condition</label>${okSelect('pct-pea-c4-flange')}</div>
              <div class="form-group"><label>Side inspection cover groove</label>${okSelect('pct-pea-c4-groove')}</div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Positive pressure on receipt</label>${ynSelect('pct-pea-c4-positive')}</div>
              <div class="form-group"><label>Touch-up painting done (if needed)</label>${ynSelect('pct-pea-c4-paint')}</div>
              <div class="form-group"><label>Side inspection cover gaskets replaced</label>${ynSelect('pct-pea-c4-gasket')}</div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Headers &amp; supports properly matched</label>${ynSelect('pct-pea-c4-support')}</div>
            </div>
            ${note('Touch-up paint if inside paint is not proper. Clean grooves of side inspection cover and replace gaskets, ensuring proper placement. Match headers and their supports properly to avoid leakage later.')}
            <div class="form-row"><div class="form-group"><label>Remarks</label><textarea id="pct-pea-c4-rem" rows="2"></textarea></div></div>`
          ),

          /* ── Item 5 — Turrets with CT Assemblies ─────────────────── */
          card(5, 'Turrets with CT Assemblies',
            `<div class="form-row">
              <div class="form-group"><label>Turrets with CT assemblies received pressurised</label>${ynSelect('pct-pea-c5-pressurised')}</div>
              <div class="form-group"><label>CT displacement noted (during transit)</label>${ynSelect('pct-pea-c5-displaced')}</div>
              <div class="form-group"><label>Electrical checks completed (refer CT Testing forms)</label>${ynSelect('pct-pea-c5-electrical')}</div>
            </div>
            <div class="csp-style-43d44ee26b">CT Assembly &mdash; Mechanical Check</div>
            <div class="form-row">
              <div class="form-group"><label>Hardware tightness of clamping arrangements</label>${okSelect('pct-pea-c5-hw')}</div>
              <div class="form-group"><label>CT IDs aligned (for smooth bushing oil part movement)</label>${ynSelect('pct-pea-c5-idalign')}</div>
              <div class="form-group"><label>Insulation washers between CTs aligned</label>${ynSelect('pct-pea-c5-washer')}</div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>CT terminal connections &mdash; tightness</label>${okSelect('pct-pea-c5-term-tight')}</div>
              <div class="form-group"><label>CT terminal connections &mdash; damage check</label>${okSelect('pct-pea-c5-term-dmg')}</div>
            </div>
            ${note('Verify mechanical assembly before mounting on main tank. If CT displacement is observed during transit, specifically check terminal connections for tightness and damage. For detailed electrical checks, use the CT Testing test types.')}
            <div class="form-row"><div class="form-group"><label>Remarks</label><textarea id="pct-pea-c5-rem" rows="2"></textarea></div></div>`
          ),

          /* ── Item 6 — Conservator (Main Tank & OLTC) ─────────────── */
          card(6, 'Conservator &mdash; Main Tank &amp; OLTC',
            `<div class="csp-style-40130777bf">
              ${['main','oltc'].map(which => {
                const lbl = which === 'main' ? 'Main Tank Conservator' : 'OLTC Conservator';
                return `
                <div class="csp-style-2a384b8062">
                  <div class="csp-style-1793523347">${lbl}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">Inside surface condition</label>${okSelect(`pct-pea-c6-${which}-inside`)}</div>
                  <div class="csp-style-c47c15a78b">Contamination Found:</div>
                  <div class="csp-style-4b7fdf9123">
                    ${chk(`pct-pea-c6-${which}-cnt-carbon`,'Carbon deposits')}
                    ${chk(`pct-pea-c6-${which}-cnt-water`,'Water ingress / rust')}
                    ${chk(`pct-pea-c6-${which}-cnt-foreign`,'Foreign particles')}
                  </div>
                  <div class="form-group"><label class="csp-style-0da13144de">Cleaning performed (cotton/thinner/brush/oil flush)</label>${ynSelect(`pct-pea-c6-${which}-clean`)}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">Touch-up painting done</label>${ynSelect(`pct-pea-c6-${which}-paint`)}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">MOG operation verified (full range)</label>${ynSelect(`pct-pea-c6-${which}-mog`)}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">COPS (air cell) replaced</label>${ynSelect(`pct-pea-c6-${which}-cops`)}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">Flanges clean &amp; gasket set</label>${ynSelect(`pct-pea-c6-${which}-gasket`)}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">Oil level indicator / gauge glass</label>${okSelect(`pct-pea-c6-${which}-oillevel`)}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">Breather silica-gel condition</label>
                    <select id="pct-pea-c6-${which}-breather">
                      <option value="">-- Select --</option>
                      <option value="BLUE">Blue (active / dry)</option>
                      <option value="PINK">Pink (saturated &mdash; replace)</option>
                      <option value="REPLACED">Replaced with new</option>
                      <option value="NA">N/A</option>
                    </select>
                  </div>
                  <div class="form-group"><label class="csp-style-0da13144de">Dehydrating breather oil cup level OK</label>${ynSelect(`pct-pea-c6-${which}-breather-oil`)}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">Mounting bolts torqued per spec</label>${ynSelect(`pct-pea-c6-${which}-bolts`)}</div>
                  <div class="form-group"><label class="csp-style-0da13144de">Air release plug / valve operation</label>${okSelect(`pct-pea-c6-${which}-airplug`)}</div>
                </div>`;
              }).join('')}
            </div>
            <div class="form-row csp-style-8c40c9a553"><div class="form-group"><label>Remarks</label><textarea id="pct-pea-c6-rem" rows="2"></textarea></div></div>`
          ),

          /* ── Item 7 — Other Pipelines ──────────────────────────── */
          card(7, 'Other Pipelines',
            `<div class="csp-style-a90c459e08">
              <table class="csp-style-ce4fe73495">
                <thead>
                  <tr class="csp-style-d994785bfe">
                    <th class="csp-style-59538ee373">Pipeline</th>
                    <th class="csp-style-9b79343082">Dry Air<br>Flush</th>
                    <th class="csp-style-9b79343082">Cotton /<br>Thinner</th>
                    <th class="csp-style-0d73cac1cc">Brush</th>
                    <th class="csp-style-f7a1b2bc87">Oil Flush</th>
                    <th class="csp-style-77be92c5b4">Flood /<br>Touch-up Paint</th>
                  </tr>
                </thead>
                <tbody>
                  ${[
                    ['buchholz', 'Buchholz relay pipeline',     false],
                    ['equal',    'Equalising pipelines',         false],
                    ['breather', 'Breather pipeline',            false],
                    ['mainosr',  'Main &amp; OSR pipeline',       false],
                    ['prd',      'PRD drainpipes',               false],
                    ['other1',   '',                             true],
                    ['other2',   '',                             true],
                    ['other3',   '',                             true],
                  ].map(([slug,label,editable],i) => `
                    <tr data-csp-style="border-bottom:1px solid var(--gray-100);${i%2===0?'background:var(--gray-50)':''}">
                      <td class="csp-style-6f5d09adf3">${editable
                        ? `<input class="csp-style-8044d9dce8" type="text" id="pct-pea-c7-${slug}-label" placeholder="Other / custom pipeline…" />`
                        : `<span class="csp-style-02a2d333e2">${label}</span>`}</td>
                      <td class="csp-style-448f736d50"><input type="checkbox" id="pct-pea-c7-${slug}-air" /></td>
                      <td class="csp-style-448f736d50"><input type="checkbox" id="pct-pea-c7-${slug}-cotton" /></td>
                      <td class="csp-style-448f736d50"><input type="checkbox" id="pct-pea-c7-${slug}-brush" /></td>
                      <td class="csp-style-448f736d50"><input type="checkbox" id="pct-pea-c7-${slug}-oil" /></td>
                      <td class="csp-style-448f736d50"><input type="checkbox" id="pct-pea-c7-${slug}-paint" /></td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>
            ${note('Clean pipelines with dry air pressure first, then cotton cloth, thinner and brush, finalising with oil flushing and flood painting if necessary. Perform touch-up painting on flanges if required.')}
            <div class="form-row"><div class="form-group"><label>Remarks</label><textarea id="pct-pea-c7-rem" rows="2"></textarea></div></div>`
          ),

          /* ── Item 8 — Documentation ─────────────────────────────── */
          card(8, 'Documentation &amp; Communication',
            `<div class="form-row">
              <div class="form-group"><label>All work photographed</label>${ynSelect('pct-pea-c8-photo')}</div>
              <div class="form-group"><label>EOD pressure test records maintained</label>${ynSelect('pct-pea-c8-eod')}</div>
              <div class="form-group"><label>Details communicated to plant daily</label>${ynSelect('pct-pea-c8-plant')}</div>
            </div>
            <div class="form-row">
              <div class="form-group"><label>Photo log reference / folder</label><input type="text" id="pct-pea-c8-photoref" placeholder="e.g. TX-PT/photos/2026-04" /></div>
              <div class="form-group"><label>EOD records reference</label><input type="text" id="pct-pea-c8-eodref" placeholder="e.g. TX-PT/EOD/April-2026" /></div>
            </div>
            <div class="form-row"><div class="form-group"><label>Remarks</label><textarea id="pct-pea-c8-rem" rows="2"></textarea></div></div>`
          ),

          /* ── Item 9 — Daily Records (ambient, dew point, CFT IR) ── */
          card(9, 'Daily Records &mdash; Ambient / Dew Point / CFT IR',
            `<p class="csp-style-bfa89a86c4">
              Record daily readings for the duration of main-tank intervention (up to 30 days). Main tank erection to be performed under dry air injection.
            </p>
            <div class="csp-style-0b65205a98">
              <table class="csp-style-f1313893cb">
                <thead>
                  <tr class="csp-style-41f473de0f">
                    <th class="csp-style-30dc9b4e28">Day</th>
                    <th class="csp-style-092ac4e77b">Date</th>
                    <th class="csp-style-af16e52664">Ambient Temp<br>(&deg;C)</th>
                    <th class="csp-style-62b3d267b6">Dew Point<br>(&deg;C)</th>
                    <th class="csp-style-38df42f535">CFT IR Value<br>(M&Omega;)</th>
                    <th class="csp-style-092ac4e77b">EOD Pressure<br>(bar)</th>
                    <th class="csp-style-197cd19e25">Dry Air<br>Injection</th>
                    <th class="csp-style-bad2984a5e">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  ${Array.from({length:30},(_,i)=>i+1).map(d => {
                    const bg = d % 2 === 0 ? 'var(--gray-50)' : '#fff';
                    const inp = (id, type, ph='', extra='') =>
                      `<input class="csp-style-f66fe89ca2" type="${type}" id="${id}" placeholder="${ph}" ${extra} />`;
                    return `
                    <tr data-csp-style="background:${bg}">
                      <td class="csp-style-587fe6fa9f">${d}</td>
                      <td class="csp-style-d50e5fc06e">${inp(`pct-pea-c9-d${d}-date`,'date')}</td>
                      <td class="csp-style-d50e5fc06e">${inp(`pct-pea-c9-d${d}-amb`,'number','','step="0.1"')}</td>
                      <td class="csp-style-d50e5fc06e">${inp(`pct-pea-c9-d${d}-dew`,'number','','step="0.1"')}</td>
                      <td class="csp-style-d50e5fc06e">${inp(`pct-pea-c9-d${d}-cft`,'number','','step="0.1"')}</td>
                      <td class="csp-style-d50e5fc06e">${inp(`pct-pea-c9-d${d}-pres`,'number','','step="0.01"')}</td>
                      <td class="csp-style-d50e5fc06e"><select class="csp-style-a71190e986" id="pct-pea-c9-d${d}-dryair"><option value="">--</option><option value="YES">Yes</option><option value="NO">No</option><option value="NA">N/A</option></select></td>
                      <td class="csp-style-d50e5fc06e">${inp(`pct-pea-c9-d${d}-note`,'text')}</td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>`
          ),
        ].join('');
      })()}

      <!-- Overall assessment -->
      <div class="form-row csp-style-2239d6d55d">
        <div class="form-group">
          <label>Overall Accessories Inspection Status</label>
          <select id="pct-pea-overall">
            <option value="">-- Select --</option>
            <option value="READY">Ready for Erection</option>
            <option value="CONDITIONAL">Conditional &mdash; minor items pending</option>
            <option value="HOLD">On Hold &mdash; rectification required</option>
          </select>
        </div>
        <div class="form-group">
          <label>Clearance Given By</label>
          <input type="text" id="pct-pea-clearedby" placeholder="Site engineer / QA name" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>General Remarks / Open Items</label>
          <textarea id="pct-pea-gen-rem" rows="3" placeholder="Pending items, deviations, plant communication summary, etc."></textarea>
        </div>
      </div>
    </div>

    <!-- ── Oil Test on Supply & Pre-Filtration Sampling section ──────── -->
    <div id="pct-sec-oil-prefilt" class="pct-section">
      <div class="form-section-title">Oil Test on Supply &amp; Pre-Filtration Sampling</div>

      <!-- Receipt note -->
      <div class="csp-style-84bdc4383e">
        <div class="csp-style-735533fde6">Oil Test on Receipt</div>
        If the oil is delivered in <strong>200-litre drums</strong>, apply the sampling scheme below.
        In case any <strong>doubt arises</strong>, the number of drums to be checked should be <strong>increased</strong>.
      </div>

      <!-- Supply details -->
      <div class="form-row">
        <div class="form-group">
          <label>Supplier / OEM</label>
          <input type="text" id="pct-oil-supplier" placeholder="Oil supplier name" />
        </div>
        <div class="form-group">
          <label>Oil Grade / Spec</label>
          <input type="text" id="pct-oil-grade" placeholder="e.g. IEC 60296 Class I / IS 335" />
        </div>
        <div class="form-group">
          <label>Receipt Date</label>
          <input type="date" id="pct-oil-receipt-date" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Batch / Lot No.</label>
          <input type="text" id="pct-oil-batch" placeholder="Manufacturer batch no." />
        </div>
        <div class="form-group">
          <label>Drum Capacity</label>
          <select id="pct-oil-drum-cap">
            <option value="200">200 L (standard)</option>
            <option value="210">210 L</option>
            <option value="BULK">Bulk / Tanker</option>
            <option value="OTHER">Other</option>
          </select>
        </div>
        <div class="form-group">
          <label>Total Drums Delivered *</label>
          <input type="number" id="pct-oil-total-drums" min="0" step="1"
                 placeholder="Enter total no."
                 data-csp-oninput="${sealDelegatedAction`ViewPreCommTests._updateOilSamples()`}" />
        </div>
      </div>

      <!-- Sampling scheme reference + auto-calc -->
      <div class="csp-style-6de2b57717">
        <div>
          <div class="csp-style-0ea487c9b2">Sampling Scheme Reference</div>
          <div class="csp-style-a5758984bf">
            <table class="csp-style-ce4fe73495">
              <thead>
                <tr class="csp-style-d994785bfe">
                  <th class="csp-style-304bc85ba3">Number of drums delivered</th>
                  <th class="csp-style-0ced5d8ecc">No. of drums to be checked</th>
                </tr>
              </thead>
              <tbody>
                ${[
                  ['2 to 5',     2],
                  ['6 to 20',    3],
                  ['21 to 50',   4],
                  ['51 to 100',  7],
                  ['101 to 200', 10],
                  ['201 to 400', 15],
                ].map(([range,n], i) => `
                  <tr class="csp-style-02c1276f88" id="pct-oil-sch-row-${i}">
                    <td class="csp-style-c302e8bc21">${range}</td>
                    <td class="csp-style-9cfbe2e9d8">${n}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
        <div class="csp-style-97b121d5f0">
          <div class="csp-style-5f5fbd95aa">Required Sample Size</div>
          <div class="csp-style-0fd66289c0" id="pct-oil-required-samples">—</div>
          <div class="csp-style-9c8a1cf674">drums to be tested</div>
          <div class="csp-style-ca06594187" id="pct-oil-required-note">&nbsp;</div>
        </div>
      </div>

      <!-- Per-drum sample test grid -->
      <div class="csp-style-0ad5a9a85c">
        Per-Drum Sample Test Results
        <span class="csp-style-d0768a3346">(fill rows up to the required sample size)</span>
      </div>
      <div class="csp-style-eee379efca">
        <table class="csp-style-3bddc39465">
          <thead>
            <tr class="csp-style-d994785bfe">
              <th class="csp-style-32bcb38669">#</th>
              <th class="csp-style-62e0e94e47">Drum ID /<br>Batch</th>
              <th class="csp-style-aef0a2bce9">BDV<br>(kV)</th>
              <th class="csp-style-199a932c3a">Moisture<br>(ppm)</th>
              <th class="csp-style-199a932c3a">IFT<br>(mN/m)</th>
              <th class="csp-style-199a932c3a">Density<br>@ 29.5 &deg;C</th>
              <th class="csp-style-30a158f313">Tan &delta;<br>@ 90 &deg;C</th>
              <th class="csp-style-8105c3b762">Resistivity<br>(G&Omega;&middot;m @ 90 &deg;C)</th>
              <th class="csp-style-199a932c3a">Appearance</th>
              <th class="csp-style-5db9686ca9">Result</th>
            </tr>
          </thead>
          <tbody>
            ${Array.from({length:15}, (_,i) => {
              const n = i + 1;
              const bg = n % 2 === 0 ? 'var(--gray-50)' : '#fff';
              const inp = (id, type, ph='', extra='') =>
                `<input class="csp-style-e027aa22c2" type="${type}" id="${id}" placeholder="${ph}" ${extra} />`;
              return `
              <tr id="pct-oil-drum-row-${n}" data-csp-style="background:${bg}">
                <td class="csp-style-587fe6fa9f">${n}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-oil-d${n}-id`,'text','Drum / Batch ID')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-oil-d${n}-bdv`,'number','kV','step="0.1"')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-oil-d${n}-moist`,'number','ppm','step="0.1"')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-oil-d${n}-ift`,'number','mN/m','step="0.1"')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-oil-d${n}-dens`,'number','g/cm³','step="0.0001"')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-oil-d${n}-tand`,'number','','step="0.0001"')}</td>
                <td class="csp-style-d50e5fc06e">${inp(`pct-oil-d${n}-res`,'number','GΩ·m','step="1"')}</td>
                <td class="csp-style-d50e5fc06e">
                  <select class="csp-style-2c42de5cca" id="pct-oil-d${n}-appear">
                    <option value="">--</option>
                    <option value="CLEAR">Clear</option>
                    <option value="CLOUDY">Cloudy</option>
                    <option value="SEDIMENT">Sediment</option>
                    <option value="DISCOLOURED">Discoloured</option>
                  </select>
                </td>
                <td class="csp-style-d50e5fc06e">
                  <select class="csp-style-2c42de5cca" id="pct-oil-d${n}-result">
                    <option value="">--</option>
                    <option value="PASS">Pass</option>
                    <option value="FAIL">Fail</option>
                    <option value="REJECT">Reject</option>
                  </select>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>

      <!-- Pre-filtration enablement -->
      <div class="csp-style-c7d8d690ed">
        Pre-Filtration Readiness
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Filter Machine Available &amp; Ready</label>
          <select id="pct-oil-filter-ready">
            <option value="">-- Select --</option>
            <option value="YES">Yes</option>
            <option value="NO">No</option>
          </select>
        </div>
        <div class="form-group">
          <label>Sample Test Outcome</label>
          <select id="pct-oil-sample-outcome">
            <option value="">-- Select --</option>
            <option value="ALL_PASS">All samples pass &mdash; proceed to pre-filtration</option>
            <option value="DOUBT">Doubt raised &mdash; increase sample size</option>
            <option value="FAIL">Failed samples &mdash; hold supply, escalate</option>
          </select>
        </div>
        <div class="form-group">
          <label>Pre-Filtration Enabled</label>
          <select id="pct-oil-prefilt-enabled">
            <option value="">-- Select --</option>
            <option value="YES">Yes &mdash; cleared to start</option>
            <option value="CONDITIONAL">Conditional &mdash; see remarks</option>
            <option value="NO">No &mdash; withheld</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Reference Standard</label>
          <input type="text" id="pct-oil-std" placeholder="e.g. IEC 60296, IS 335, IEC 60422" />
        </div>
        <div class="form-group">
          <label>Cleared By</label>
          <input type="text" id="pct-oil-clearedby" placeholder="QA / Site engineer name" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Remarks / Observations</label>
          <textarea id="pct-oil-remarks" rows="2" placeholder="Drums rejected, re-sampling done, deviations, etc."></textarea>
        </div>
      </div>
    </div>

    <!-- ── General Remarks ───────────────────────────────────────── -->
    <div class="form-section-title">General Remarks</div>
    <div class="form-row">
      <div class="form-group">
        <label for="pct-remarks">Test Remarks / Observations</label>
        <textarea id="pct-remarks" rows="3" placeholder="Any anomalies, conditions, or deviations noted…"></textarea>
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label for="pct-standard">Reference Standard</label>
        <input type="text" id="pct-standard" placeholder="e.g. IEC 60076-1, IEEE C57.12, IS 2026" />
      </div>
      <div class="form-group">
        <label for="pct-fat-attached">Factory Test Report Attached</label>
        <select id="pct-fat-attached">
          <option value="NO">No</option>
          <option value="YES">Yes — Scan uploaded</option>
          <option value="REFERENCE">Reference on file</option>
        </select>
      </div>
    </div>`;
  }

  /* ── Show/hide sections by test type ────────────────────────────────── */
  function _onTypeChange(v) {
    const sections = {
      TAN_DELTA_WINDING:  ['tandelta-winding'],
      TAN_DELTA_BUSHING:  ['tandelta-bushing'],
      IR_PI_WINDING:      ['irpi'],
      IR_CORE_FRAME:      ['core-ir'],
      WINDING_RESISTANCE: ['winding-res'],
      TURN_RATIO:         ['ttr'],
      MAGNETIZING_CURRENT:['magcurrent'],
      MAGNETIC_BALANCE:   ['magbalance'],
      SHORT_CIRCUIT_IMP:  ['sci'],
      VECTOR_GROUP:       ['vg'],
      CT_TESTING:              ['ct'],
      SFRA:                    ['sfra'],
      BUSHING_PRE_ERECT:       ['tandelta-bushing'],
      PRE_ERECTION_CT_BUSHING: ['pre-erect-ct-bushing'],
      CT_TEST_FORMAT:          ['ct-test-format'],
      CT_PHASE_INJECTION:      ['ct-phase-injection'],
      BUSHING_CAP_TANDELTA:    ['bushing-cap-td'],
      CT_FULL_PROCEDURE:       ['ct-full-procedure'],
      CONDENSER_BUSHING:       ['condenser-bushing'],
      PRE_ERECT_ACCESSORIES:   ['pre-erect-accessories'],
      OIL_PREFILT_SAMPLING:    ['oil-prefilt'],
    };
    const all = ['tandelta-winding','tandelta-bushing','irpi','core-ir','winding-res',
                 'ttr','magcurrent','magbalance','sci','vg','ct','sfra',
                 'pre-erect-ct-bushing','ct-test-format','ct-phase-injection',
                 'bushing-cap-td','ct-full-procedure','condenser-bushing',
                 'pre-erect-accessories','oil-prefilt'];
    all.forEach(s => {
      const el = document.getElementById(`pct-sec-${s}`);
      if (el) el.style.display = 'none';
    });
    (sections[v] || []).forEach(s => {
      const el = document.getElementById(`pct-sec-${s}`);
      if (el) el.style.display = '';
    });
  }

  /* ── Sync CT column headers in "CT's Test Format" table with user labels ─ */
  function _syncCtfHeaders() {
    for (let i = 1; i <= 4; i++) {
      const lbl = (document.getElementById(`pct-ctf-ct${i}-label`)?.value || '').trim();
      const hdr = document.getElementById(`pct-ctf-hdr-ct${i}`);
      if (hdr) {
        hdr.textContent = lbl || `CT-${i}`;
        hdr.style.color = lbl ? 'var(--gray-700)' : 'var(--gray-500)';
      }
    }
  }

  /* ── Oil sampling scheme: drums-delivered → drums-to-be-checked ─────── */
  function _calcOilSamples(total) {
    const n = Number(total) || 0;
    if (n < 2)   return { required: 0, rowIndex: -1, note: 'Enter total drums delivered.' };
    if (n <= 5)  return { required: 2,  rowIndex: 0, note: '' };
    if (n <= 20) return { required: 3,  rowIndex: 1, note: '' };
    if (n <= 50) return { required: 4,  rowIndex: 2, note: '' };
    if (n <= 100)return { required: 7,  rowIndex: 3, note: '' };
    if (n <= 200)return { required: 10, rowIndex: 4, note: '' };
    if (n <= 400)return { required: 15, rowIndex: 5, note: '' };
    return { required: 15, rowIndex: 5, note: 'Above 400 drums — increase sample size at discretion.' };
  }

  function _updateOilSamples() {
    const total = document.getElementById('pct-oil-total-drums')?.value;
    const { required, rowIndex, note } = _calcOilSamples(total);
    const outEl  = document.getElementById('pct-oil-required-samples');
    const noteEl = document.getElementById('pct-oil-required-note');
    if (outEl)  outEl.textContent = required ? String(required) : '—';
    if (noteEl) noteEl.textContent = note || '\u00a0';
    // Highlight the matched row in the reference table
    for (let i = 0; i < 6; i++) {
      const row = document.getElementById(`pct-oil-sch-row-${i}`);
      if (!row) continue;
      if (i === rowIndex) {
        row.style.background = '#dcfce7';
        row.style.fontWeight = '600';
      } else {
        row.style.background = '';
        row.style.fontWeight = '';
      }
    }
    // Dim drum-sample rows beyond the required count
    for (let n = 1; n <= 15; n++) {
      const row = document.getElementById(`pct-oil-drum-row-${n}`);
      if (!row) continue;
      row.style.opacity = required > 0 && n > required ? '0.45' : '1';
    }
  }

  /* ── Standing Time Readiness Indicator ──────────────────────────────
   *
   * Rules (IEC / OEM procedure):
   *   ≤ 180 days storage  → no mandatory standing time
   *   > 180 days, OIP     → 12 hrs vertical standing before testing
   *   > 180 days, RIP/RIS → 6 hrs vertical standing before testing
   *
   * Called on every input change in storage-days, standing-hrs, or
   * bushing type checkboxes. Updates the banner below those fields.
   * ─────────────────────────────────────────────────────────────────── */
  function _updateStandingReadiness() {
    const banner     = document.getElementById('pct-cb-standing-banner');
    const iconEl     = document.getElementById('pct-cb-standing-icon');
    const msgEl      = document.getElementById('pct-cb-standing-msg');
    if (!banner) return;

    const storageDays = parseFloat(document.getElementById('pct-cb-storage-days')?.value || 0);
    const standingHrs = parseFloat(document.getElementById('pct-cb-standing-hrs')?.value  || 0);
    const isOip = document.getElementById('pct-cb-type-oip')?.checked;
    const isRip = document.getElementById('pct-cb-type-rip')?.checked;
    const isRis = document.getElementById('pct-cb-type-ris')?.checked;

    if (!storageDays || storageDays <= 0) {
      banner.style.display = 'none';
      return;
    }
    banner.style.display = 'flex';

    if (storageDays <= 180) {
      banner.style.background = '#f0fdf4';
      banner.style.border     = '1px solid #86efac';
      banner.style.color      = '#166534';
      iconEl.textContent = '\u2705';
      msgEl.textContent  = `Storage ${storageDays} days \u2264 180 days — no mandatory standing time required. Ready to test.`;
      return;
    }

    // > 180 days — standing time required
    const requiredHrs = isOip ? 12 : (isRip || isRis ? 6 : 12);
    const typeNote    = isOip ? 'OIP: 12 hrs' : (isRip ? 'RIP: 6 hrs' : (isRis ? 'RIS: 6 hrs' : '12 hrs (OIP assumed)'));

    if (standingHrs <= 0) {
      banner.style.background = '#fff7ed';
      banner.style.border     = '1px solid #fdba74';
      banner.style.color      = '#9a3412';
      iconEl.textContent = '\u26a0\ufe0f';
      msgEl.innerHTML  = `Storage <strong>${storageDays} days &gt; 180 days</strong> — enter standing time given. Required: <strong>${typeNote}</strong>.`;
    } else if (standingHrs < requiredHrs) {
      const deficit = (requiredHrs - standingHrs).toFixed(1);
      banner.style.background = '#fef2f2';
      banner.style.border     = '1px solid #fca5a5';
      banner.style.color      = '#991b1b';
      iconEl.textContent = '\u274c';
      msgEl.innerHTML  = `Insufficient standing time: <strong>${standingHrs} hrs</strong> given vs <strong>${requiredHrs} hrs</strong> required (${typeNote}). Needs <strong>${deficit} more hrs</strong>. Cannot save until fulfilled.`;
    } else {
      banner.style.background = '#f0fdf4';
      banner.style.border     = '1px solid #86efac';
      banner.style.color      = '#166534';
      iconEl.textContent = '\u2705';
      msgEl.innerHTML  = `Standing time <strong>${standingHrs} hrs</strong> \u2265 required <strong>${requiredHrs} hrs</strong> (${typeNote}) \u2014 condition satisfied. Ready to test.`;
    }
  }

  /* ════════════════════════════════════════════════════════════════════
   *  OPEN ADD / EDIT
   * ════════════════════════════════════════════════════════════════════ */
  function openAdd(transformerId, testType) {
    /* ── Prerequisite / sequence validation (before opening form) ────── */
    const resolvedType = testType || TEST_TYPES[0].value;
    const seqCheck = SequenceValidator.check(transformerId, resolvedType);
    if (seqCheck.blocked) {
      Modal.open(
        'Prerequisite Test Not Completed',
        `<div class="csp-style-6e12e032c1">
          <p class="csp-style-248fd4434b">
            <strong>${_typeLabel(resolvedType)}</strong> cannot be started until the following
            prerequisite test(s) are completed with a <strong>PASS</strong> or <strong>MARGINAL</strong> result
            on this transformer:
          </p>
          <ul class="csp-style-3761818424">
            ${seqCheck.missing.map(m => `<li class="csp-style-495e1c8674">${m}</li>`).join('')}
          </ul>
          <p class="csp-style-83661f3539">
            Complete the prerequisite test(s) first, then return here to record
            <em>${_typeLabel(resolvedType)}</em>.
          </p>
        </div>`,
        'sm'
      );
      return;
    }
    if (seqCheck.warnings.length) {
      toast(
        `Recommended prerequisite(s) not yet done: ${seqCheck.warnings.join(', ')}. Proceeding anyway.`,
        'warning'
      );
    }

    Modal.open('New Pre-Commissioning Test', _formHtml(transformerId, resolvedType), 'lg');
    // inject style for pct-section visibility
    if (!document.getElementById('pct-section-style')) {
      const st = document.createElement('style');
      st.id = 'pct-section-style';
      st.textContent = '.pct-section{display:none}';
      document.head.appendChild(st);
    }
    _onTypeChange(resolvedType);

    // Save button
    const body = document.getElementById('modal-body');
    const btn = document.createElement('div');
    btn.style.cssText = 'margin-top:1.5rem;display:flex;gap:.75rem;justify-content:flex-end';
    btn.innerHTML = `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
      <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPreCommTests._save()`}">Save Test Record</button>`;
    body.appendChild(btn);
  }

  function openEdit(id) {
    const rec = PCT.find(id);
    if (!rec) return;
    Modal.open('Edit Pre-Commissioning Test', _formHtml(rec.transformerId, rec.testType), 'lg');
    if (!document.getElementById('pct-section-style')) {
      const st = document.createElement('style');
      st.id = 'pct-section-style';
      st.textContent = '.pct-section{display:none}';
      document.head.appendChild(st);
    }
    _onTypeChange(rec.testType);
    try {
      const raw = typeof rec.rawData === 'string' ? JSON.parse(rec.rawData) : (rec.rawData || {});
      Object.entries(raw || {}).forEach(([eid, val]) => {
        if (eid === 'pct-tx' || eid === 'pct-type') return;
        const el = document.getElementById(eid);
        if (el && val != null) el.value = val;
      });
    } catch (e) { /* stored rawData unreadable; leave inputs empty */ }
    // Populate known fields
    const map = {
      'pct-tx': rec.transformerId, 'pct-type': rec.testType,
      'pct-date': rec.testDate, 'pct-engineer': rec.testEngineer,
      'pct-witness': rec.witnessedBy, 'pct-result': rec.overallResult,
      'pct-inst-make': rec.instrumentMake, 'pct-inst-serial': rec.instrumentSerial,
      'pct-cal-date': rec.calibrationDate, 'pct-amb-temp': rec.ambientTempC,
      'pct-humidity': rec.humidityPct, 'pct-oil-temp': rec.oilTempC,
      'pct-remarks': rec.remarks, 'pct-standard': rec.standardRef,
      'pct-fat-attached': rec.fatAttached,
    };
    Object.entries(map).forEach(([eid, val]) => {
      const el = document.getElementById(eid);
      if (el && val != null) el.value = val;
    });

    const body = document.getElementById('modal-body');
    const btn = document.createElement('div');
    btn.style.cssText = 'margin-top:1.5rem;display:flex;gap:.75rem;justify-content:flex-end';
    btn.innerHTML = `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
      ${Auth.canDelete(rec) ? `<button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewPreCommTests.confirmDelete('${id}')`}">Delete</button>` : ''}
      <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPreCommTests._save('${id}')`}">Update</button>`;
    body.appendChild(btn);
  }

  function openHistory(transformerId, testType) {
    const records = PCT.forTx(transformerId).filter(t => t.testType === testType);
    const rows = records.map(r => `
      <tr>
        <td>${_fmtDate(r.testDate)}</td>
        <td>${r.testEngineer || '—'}</td>
        <td>${r.witnessedBy || '—'}</td>
        <td>${_resultBadge(r.overallResult)}</td>
        <td>
          <button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close();ViewPreCommTests.openEdit('${r.id}')`}">Edit</button>
        </td>
      </tr>`).join('');
    const label = _typeLabel(testType);
    Modal.open(`History: ${label}`, `
      <table class="data-table">
        <thead><tr><th>Date</th><th>Engineer</th><th>Witness</th><th>Result</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td class="csp-style-4d9d7cc0a0" colspan="5">No records</td></tr>'}</tbody>
      </table>`);
  }

  function confirmDelete(id) {
    if (Auth.refuseDelete(PCT.find(id))) return;
    Modal.setBody(`<p class="csp-style-3a065eb2bc">Delete this test record? This cannot be undone.</p>
      <div class="csp-style-e3dc0f36a5">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewPreCommTests._doDelete('${id}')`}">Delete</button>
      </div>`);
  }

  function _doDelete(id) {
    const rec = PCT.find(id);
    const tid = rec?.transformerId;
    PCT.remove(id);
    Modal.close();
    toast('Test record deleted', 'success');
    render(tid);
  }

  /* ════════════════════════════════════════════════════════════════════
   *  COLLECT & SAVE
   * ════════════════════════════════════════════════════════════════════ */
  function _v(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function _n(id) { const v = _v(id); return v === '' ? null : Number(v); }

  function _collectRawData() {
    // Collect all visible form inputs into rawData JSON string
    const data = {};
    const ids = [
      'pct-mag-r','pct-mag-y','pct-mag-b',
      'pct-bush-type','pct-bush-storage-days','pct-bush-stand-hrs','pct-bush-angle',
      'pct-core-ir','pct-frame-ir','pct-clamp-ir','pct-shield-ir',
      'pct-wr-temp','pct-wr-dev',
      'pct-ttr-first','pct-ttr-first-np','pct-ttr-first-err',
      'pct-ttr-mid','pct-ttr-mid-np','pct-ttr-mid-err',
      'pct-ttr-last','pct-ttr-last-np','pct-ttr-last-err','pct-ttr-max-err',
      'pct-mc-volt','pct-mc-supply',
      'pct-vg-np','pct-vg-meas','pct-vg-match','pct-vg-remarks',
      'pct-ct-count','pct-ct-location','pct-ct-ir-between','pct-ct-ir-turret',
      'pct-sfra-equip','pct-sfra-fat-avail','pct-sfra-cf-hv','pct-sfra-cf-lv','pct-sfra-cf-tv','pct-sfra-deviations',
    ];
    ids.forEach(id => { const v = _v(id); if (v) data[id] = v; });
    // Also sweep all pct-td-*, pct-ir-*, pct-wr-*, pct-mc-*, pct-mb-*, pct-sci-*, pct-ct-* inputs
    document.querySelectorAll('[id^="pct-"]').forEach(el => {
      if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') {
        const v = el.value?.trim();
        if (v && !data[el.id]) data[el.id] = v;
      }
    });
    return JSON.stringify(data);
  }

  function _save(editId) {
    const tx      = _v('pct-tx');
    const type    = _v('pct-type');
    const date    = _v('pct-date');
    const result  = _v('pct-result');
    if (!tx || !type || !date || !result) { toast('Transformer, type, date and result are required', 'error'); return; }
    const humidity = _n('pct-humidity');
    if (humidity != null && (!Number.isFinite(humidity) || humidity < 0 || humidity > 100)) {
      toast('Humidity must be between 0 and 100%.', 'error'); return;
    }
    if (type === 'VECTOR_GROUP' && _v('pct-vg-match') === 'NO' && result === 'PASS') {
      toast('Vector group mismatch cannot be recorded as PASS', 'error'); return;
    }

    if (editId && Auth.refuseMove(PCT.find(editId), tx)) return;

    /* ── Calibration expiry gate ──────────────────────────────────────── */
    const calDate = _v('pct-cal-date');
    if (calDate) {
      const { status, daysLeft } = CalibrationValidator.check(calDate);
      if (status === 'EXPIRED') {
        toast(`Instrument calibration expired ${Math.abs(daysLeft)} day(s) ago — update calibration certificate before saving.`, 'error');
        return;
      }
      if (status === 'DUE_SOON') {
        toast(`Calibration due in ${daysLeft} day(s) — record is saved but please renew calibration soon.`, 'warning');
      }
    }

    /* ── Standing time gate (Condenser Bushing) ───────────────────────── */
    if (type === 'CONDENSER_BUSHING' || type === 'BUSHING_PRE_ERECT') {
      const storageDays  = parseFloat(_v('pct-cb-storage-days') || _v('pct-bush-storage-days') || 0);
      const standingHrs  = parseFloat(_v('pct-cb-standing-hrs') || _v('pct-bush-stand-hrs') || 0);
      if (storageDays > 180 && standingHrs < 12) {
        toast(`Bushing stored > 180 days — minimum 12 hrs vertical standing required (entered: ${standingHrs} hrs). Correct before saving.`, 'error');
        return;
      }
    }

    const data = {
      transformerId:    tx,
      testType:         type,
      testDate:         date,
      testEngineer:     _v('pct-engineer'),
      witnessedBy:      _v('pct-witness'),
      overallResult:    result,
      instrumentMake:   _v('pct-inst-make'),
      instrumentSerial: _v('pct-inst-serial'),
      calibrationDate:  _v('pct-cal-date') || null,
      ambientTempC:     _n('pct-amb-temp'),
      humidityPct:      _n('pct-humidity'),
      oilTempC:         _n('pct-oil-temp'),
      remarks:          _v('pct-remarks'),
      standardRef:      _v('pct-standard'),
      fatAttached:      _v('pct-fat-attached'),
      rawData:          _collectRawData(),
    };

    if (editId) {
      PCT.update(editId, data);
      toast('Test record updated', 'success');
    } else {
      PCT.create(data);
      toast('Test record saved', 'success');
    }
    Modal.close();
    render(tx);
  }

  /* ── Export ──────────────────────────────────────────────────────────── */
  function exportAll() {
    const rows = PCT.all().map(r => ({
      Date: r.testDate, Transformer: _txName(r.transformerId),
      TestType: _typeLabel(r.testType), Engineer: r.testEngineer,
      Witness: r.witnessedBy, Result: r.overallResult,
      Instrument: r.instrumentMake, AmbientTemp: r.ambientTempC,
    }));
    if (!rows.length) { toast('No data to export', 'warning'); return; }
    const csv = [Object.keys(rows[0]).join(','),
      ...rows.map(r => Object.values(r).map(v => `"${(v??'').toString().replace(/"/g,'""')}"`).join(','))
    ].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `precomm-tests-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
  }

  /* ── Public API ──────────────────────────────────────────────────────── */
  return {
    render,
    openAdd,
    openEdit,
    openHistory,
    confirmDelete,
    _doDelete,
    _onTypeChange,
    _syncCtfHeaders,
    _updateOilSamples,
    _updateStandingReadiness,
    _save,
    exportAll,
  };
})();
