/**
 * views/bushingtest.js — Bushing Condition Assessment
 *
 * Measures tan delta (power factor) and capacitance (C1/C2) of transformer
 * bushings, compared against factory values per IEC 60137 / IEC 60076-3.
 *
 * Table: bushingTests
 * Routes: /bushingtest (list), /bushingtest/:id (detail)
 */

const ViewBushingTest = globalThis.ViewBushingTest = (() => {

  /* ── Constants ──────────────────────────────────────────────────────── */

  const BUSHING_TYPES = ['HV', 'LV', 'NEUTRAL', 'TERTIARY'];

  const BUSHING_TAGS_DEFAULT = ['HV-A', 'HV-B', 'HV-C', 'LV-a', 'LV-b', 'LV-c', 'NEUTRAL'];

  const RESULT_ORDER = ['PASS', 'CAUTION', 'FAIL'];

  let _filters = { tf: '', result: '', type: '' };

  /* ── Pure calculation helpers ───────────────────────────────────────── */

  function calcDeltaPct(factory, measured) {
    const f = parseFloat(factory);
    const m = parseFloat(measured);
    if (!f || isNaN(f) || isNaN(m)) return null;
    return ((m - f) / f) * 100;
  }

  function bushingResult(tanDelta, deltaC1Pct) {
    const td  = parseFloat(tanDelta);
    const dc1 = Math.abs(parseFloat(deltaC1Pct));
    const hasTd = Number.isFinite(td) && td >= 0, hasDc = Number.isFinite(dc1);
    if (!hasTd && !hasDc) return null;
    // FAIL: Tan δ > 0.7% or |ΔC1| > 10%
    if ((hasTd && td > 0.7) || (hasDc && dc1 > 10)) return 'FAIL';
    // CAUTION: 0.4% < Tan δ ≤ 0.7% or 5% < |ΔC1| ≤ 10%
    if ((hasTd && td > 0.4) || (hasDc && dc1 > 5)) return 'CAUTION';
    return 'PASS';
  }

  function overallResult(bushings) {
    let worst = -1;
    let incomplete = false;
    (bushings || []).forEach(b => {
      const idx = RESULT_ORDER.indexOf(b.result);
      if (idx < 0) incomplete = true;
      if (idx > worst) worst = idx;
    });
    if (worst < 0 || (incomplete && worst === 0)) return null;
    return RESULT_ORDER[worst];
  }

  /* ── Badge helpers ──────────────────────────────────────────────────── */

  function resultBadge(result) {
    const map = {
      PASS:    '<span class="badge badge-green">PASS</span>',
      CAUTION: '<span class="badge badge-yellow">CAUTION</span>',
      FAIL:    '<span class="badge badge-red">FAIL</span>',
    };
    return map[result] || `<span class="badge badge-gray">${result || '—'}</span>`;
  }

  function resultBadgeClass(result) {
    if (result === 'PASS')    return 'badge-green';
    if (result === 'CAUTION') return 'badge-yellow';
    if (result === 'FAIL')    return 'badge-red';
    return 'badge-gray';
  }

  /* ── Date helpers ───────────────────────────────────────────────────── */

  function _today() {
    return new Date().toISOString().slice(0, 10);
  }

  function _fmtDate(d) {
    if (!d) return '—';
    return fmtDate ? fmtDate(d) : new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  /* ── Data helpers ───────────────────────────────────────────────────── */

  function _norm(t) {
    if (!t) return t;
    const pick = (o, k, alt) => (o[k] != null ? o[k] : o[alt]);
    return Object.assign({}, t, {
      code:        t.code != null ? t.code : t.testNo,
      testVoltage: pick(t, 'testVoltage', 'testVoltageKV'),
      ambientTemp: pick(t, 'ambientTemp', 'ambientTempC'),
      oilTemp:     pick(t, 'oilTemp', 'oilTempC'),
      bushings:    (t.bushings || []).map(b => Object.assign({}, b, {
        voltageClass:       pick(b, 'voltageClass', 'voltageClassKV'),
        factoryC1:          pick(b, 'factoryC1', 'factoryC1pF'),
        measuredC1:         pick(b, 'measuredC1', 'measuredC1pF'),
        factoryC2:          pick(b, 'factoryC2', 'factoryC2pF'),
        measuredC2:         pick(b, 'measuredC2', 'measuredC2pF'),
        factoryTanDeltaC1:  pick(b, 'factoryTanDeltaC1', 'factoryTanD1Pct'),
        measuredTanDeltaC1: pick(b, 'measuredTanDeltaC1', 'measuredTanD1Pct'),
      })),
    });
  }

  function _allTests() {
    return DB.all('bushingTests').map(_norm).sort((a, b) =>
      (b.assessmentDate || '').localeCompare(a.assessmentDate || ''));
  }

  function _nextCode() {
    const all  = DB.all('bushingTests');
    const nums = all
      .map(r => parseInt((r.code || '').replace('BT-', ''), 10))
      .filter(n => !isNaN(n));
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return 'BT-' + String(next).padStart(3, '0');
  }

  function _thisMonth(tests) {
    const now = new Date();
    const ym  = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return tests.filter(t => (t.assessmentDate || '').startsWith(ym)).length;
  }

  /* ── List render ────────────────────────────────────────────────────── */

  function render(params) {
    if (params && params.id) {
      _renderDetail(params.id);
    } else {
      _renderList();
    }
  }

  function _renderList() {
    setBreadcrumb([{ label: 'Bushing Assessment' }]);

    const tests        = _allTests();
    const transformers = DB.all('transformers');

    const total      = tests.length;
    const passCnt    = tests.filter(t => t.overallResult === 'PASS').length;
    const cautionCnt = tests.filter(t => t.overallResult === 'CAUTION').length;
    const failCnt    = tests.filter(t => t.overallResult === 'FAIL').length;
    const monthCnt   = _thisMonth(tests);

    // Filter state from URL query or defaults
    const fTf     = _filters.tf;
    const fResult = _filters.result;
    const fType   = _filters.type;

    const filtered = tests.filter(t => {
      if (fTf     && t.transformerId !== fTf)   return false;
      if (fResult && t.overallResult !== fResult) return false;
      if (fType) {
        const hasType = (t.bushings || []).some(b => b.bushingType === fType || b.type === fType);
        if (!hasType) return false;
      }
      return true;
    });

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Bushing Condition Assessment</div>
          <div class="page-sub">IEC 60137 / IEC 60076-3</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.openNewModal()`}">+ New Assessment</button>
        </div>
      </div>

      <!-- KPI Stats -->
      <div class="csp-style-e2858e02b6">
        <div class="card csp-style-860db85bee">
          <div class="csp-style-167d7b1ba0">${total}</div>
          <div class="csp-style-a9bfe6ffca">Total</div>
        </div>
        <div class="card csp-style-860db85bee">
          <div class="csp-style-bc96a60673">${passCnt}</div>
          <div class="csp-style-a9bfe6ffca">PASS</div>
        </div>
        <div class="card csp-style-860db85bee">
          <div class="csp-style-e6d26d0878">${cautionCnt}</div>
          <div class="csp-style-a9bfe6ffca">CAUTION</div>
        </div>
        <div class="card csp-style-860db85bee">
          <div class="csp-style-598868df9c">${failCnt}</div>
          <div class="csp-style-a9bfe6ffca">FAIL</div>
        </div>
        <div class="card csp-style-860db85bee">
          <div class="csp-style-167d7b1ba0">${monthCnt}</div>
          <div class="csp-style-a9bfe6ffca">This Month</div>
        </div>
      </div>

      <!-- Filters -->
      <div class="card csp-style-8fa0936ccf">
        <div class="csp-style-0947090a6a">
          <select class="csp-style-61889ba5c3" id="bt-filter-tf" data-csp-onchange="${sealDelegatedAction`ViewBushingTest.applyFilters()`}">
            <option value="">All Transformers</option>
            ${transformers.map(t => `<option value="${t.id}" ${fTf===t.id?'selected':''}>${t.tagNumber}</option>`).join('')}
          </select>
          <select class="csp-style-28d585f2ac" id="bt-filter-result" data-csp-onchange="${sealDelegatedAction`ViewBushingTest.applyFilters()`}">
            <option value="">All Results</option>
            <option value="PASS"    ${fResult==='PASS'   ?'selected':''}>PASS</option>
            <option value="CAUTION" ${fResult==='CAUTION'?'selected':''}>CAUTION</option>
            <option value="FAIL"    ${fResult==='FAIL'   ?'selected':''}>FAIL</option>
          </select>
          <select class="csp-style-28d585f2ac" id="bt-filter-type" data-csp-onchange="${sealDelegatedAction`ViewBushingTest.applyFilters()`}">
            <option value="">All Bushing Types</option>
            ${BUSHING_TYPES.map(bt => `<option value="${bt}" ${fType===bt?'selected':''}>${bt}</option>`).join('')}
          </select>
          ${(fTf || fResult || fType) ? `<button class="btn btn-sm csp-style-a726b01e4d" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.clearFilters()`}">Clear</button>` : ''}
        </div>
      </div>

      <!-- Table -->
      <div class="card csp-style-0ddf068bfb">
        ${filtered.length === 0
          ? `<div class="csp-style-bb36163196">
               <div class="empty-state"><p>${tests.length === 0 ? 'No bushing assessments recorded yet.' : 'No assessments match the current filters.'}</p></div>
             </div>`
          : `<div class="csp-style-0ddf068bfb">
               <table class="table table-zebra">
                 <thead><tr>
                   <th>Date</th>
                   <th>Transformer</th>
                   <th>Bushing</th>
                   <th>Voltage Class</th>
                   <th>C1 (pF)</th>
                   <th>ΔC1%</th>
                   <th>Tan δ C1 (%)</th>
                   <th>Result</th>
                   <th>Actions</th>
                 </tr></thead>
                 <tbody>
                   ${filtered.map(t => {
                     const tf      = DB.find('transformers', t.transformerId);
                     const worst   = (t.bushings || []).reduce((w, b) => {
                       if (b.result === 'FAIL') return b;
                       if (b.result === 'CAUTION' && w.result !== 'FAIL') return b;
                       return w;
                     }, (t.bushings || [])[0] || {});
                     return `<tr>
                       <td class="csp-style-7b404b4179">${_fmtDate(t.assessmentDate)}</td>
                       <td class="csp-style-02a2d333e2">${tf ? tf.tagNumber : '—'}</td>
                       <td class="csp-style-9bcd21d223">${worst.tag || '—'}</td>
                       <td class="csp-style-9bcd21d223">${worst.voltageClass ? worst.voltageClass + ' kV' : '—'}</td>
                       <td class="csp-style-0c3b65cfba">${worst.measuredC1 != null ? worst.measuredC1 : '—'}</td>
                       <td class="csp-style-0c3b65cfba">${worst.deltaC1Pct != null ? worst.deltaC1Pct.toFixed(2) + '%' : '—'}</td>
                       <td class="csp-style-0c3b65cfba">${worst.measuredTanDeltaC1 != null ? worst.measuredTanDeltaC1.toFixed(3) + '%' : '—'}</td>
                       <td>${resultBadge(t.overallResult)}</td>
                       <td>
                         <button class="btn btn-sm" data-csp-onclick="${sealDelegatedAction`Router.navigate('/bushingtest/${t.id}')`}">View</button>
                       </td>
                     </tr>`;
                   }).join('')}
                 </tbody>
               </table>
             </div>`}
      </div>
    `);
  }

  /* ── Filter helpers ─────────────────────────────────────────────────── */

  function applyFilters() {
    const tf     = document.getElementById('bt-filter-tf')?.value     || '';
    const result = document.getElementById('bt-filter-result')?.value || '';
    const type   = document.getElementById('bt-filter-type')?.value   || '';
    _filters = { tf, result, type };
    _renderList();
  }

  function clearFilters() {
    _filters = { tf: '', result: '', type: '' };
    _renderList();
  }

  /* ── Detail render ──────────────────────────────────────────────────── */

  function _renderDetail(id) {
    const test = _norm(DB.find('bushingTests', id));
    if (!test) {
      toast('Bushing assessment not found', 'danger');
      Router.navigate('/bushingtest');
      return;
    }

    const tf = DB.find('transformers', test.transformerId);

    setBreadcrumb([
      { label: 'Bushing Assessment', href: '/bushingtest' },
      { label: test.code || id },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">${test.code || 'Bushing Assessment'}</div>
          <div class="page-sub">${tf ? tf.tagNumber + ' — ' : ''}${_fmtDate(test.assessmentDate)}</div>
        </div>
        <div class="page-actions">
          <button class="btn" data-csp-onclick="${sealDelegatedAction`Router.navigate('/bushingtest')`}">← Back</button>
        </div>
      </div>

      <!-- Overall result banner -->
      <div class="info-banner${test.overallResult === 'FAIL' ? ' danger' : test.overallResult === 'CAUTION' ? ' warning' : ''} csp-style-3ffdc92604">
        Overall Result: <strong>${test.overallResult || 'Pending'}</strong>
        ${test.overallResult === 'FAIL' ? ' — Immediate action required' : test.overallResult === 'CAUTION' ? ' — Monitor closely, schedule re-test' : test.overallResult === 'PASS' ? ' — Bushing condition acceptable' : ''}
      </div>

      <!-- Spec grid -->
      <div class="card csp-style-3ffdc92604">
        <div class="csp-style-ec3c7d8adc">Assessment Details</div>
        <div class="spec-grid csp-style-ea111ff5eb">
          <div class="spec-label">Transformer</div>
          <div class="spec-value">${tf ? tf.tagNumber + (tf.serialNumber ? ' / ' + tf.serialNumber : '') : '—'}</div>
          <div class="spec-label">Assessment Date</div>
          <div class="spec-value">${_fmtDate(test.assessmentDate)}</div>
          <div class="spec-label">Test Voltage</div>
          <div class="spec-value">${test.testVoltage ? test.testVoltage + ' kV' : '—'}</div>
          <div class="spec-label">Ambient Temp</div>
          <div class="spec-value">${test.ambientTemp != null ? test.ambientTemp + ' °C' : '—'}</div>
          <div class="spec-label">Oil Temp</div>
          <div class="spec-value">${test.oilTemp != null ? test.oilTemp + ' °C' : '—'}</div>
          <div class="spec-label">Instrument</div>
          <div class="spec-value">${test.instrument || '—'}</div>
          <div class="spec-label">Standard</div>
          <div class="spec-value">IEC 60137 / IEC 60076-3</div>
          <div class="spec-label">Work Order</div>
          <div class="spec-value">${test.workOrderId ? (() => { const wo = DB.find('workOrders', test.workOrderId); return wo ? wo.workOrderCode || wo.id : test.workOrderId; })() : '—'}</div>
          <div class="spec-label">Notes</div>
          <div class="spec-value">${esc(test.notes || '—')}</div>
        </div>
      </div>

      <!-- IEC info banner -->
      <div class="info-banner csp-style-3ffdc92604">
        Per IEC 60137 Annex D: Tan δ alarm level <strong>0.7%</strong> for oil-impregnated (OIP) bushings at 10 kV. ΔC1 exceeding ±10% indicates significant deterioration.
      </div>

      <!-- Tabs -->
      <div class="tabs" id="bt-tabs">
        <button class="tab-btn active" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.switchTab('measurements')`}">Bushing Measurements</button>
        <button class="tab-btn" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.switchTab('trend')`}">Trend Analysis</button>
        <button class="tab-btn" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.switchTab('reference')`}">IEC 60137 Reference</button>
        <button class="tab-btn" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.switchTab('actions')`}">Actions</button>
      </div>

      <!-- Tab: Measurements -->
      <div class="tab-panel active" id="bt-tab-measurements">
        <div class="card csp-style-7a2c2d0660">
          ${(test.bushings || []).length === 0
            ? `<div class="csp-style-bb36163196"><div class="empty-state"><p>No bushing measurements recorded.</p></div></div>`
            : `<div class="csp-style-0ddf068bfb">
                 <table class="table">
                   <thead><tr>
                     <th>Tag</th>
                     <th>Type</th>
                     <th>kV Class</th>
                     <th>Factory C1 (pF)</th>
                     <th>Measured C1 (pF)</th>
                     <th>ΔC1 (%)</th>
                     <th>Tan δ C1 (%)</th>
                     <th>Factory Tan δ (%)</th>
                     <th>Δ Tan δ (%)</th>
                     <th>Factory C2 (pF)</th>
                     <th>Measured C2 (pF)</th>
                     <th>ΔC2 (%)</th>
                     <th>Result</th>
                   </tr></thead>
                   <tbody>
                     ${(test.bushings || []).map(b => {
                       const dTanD = (b.measuredTanDeltaC1 != null && b.factoryTanDeltaC1 != null)
                         ? (b.measuredTanDeltaC1 - b.factoryTanDeltaC1).toFixed(3)
                         : '—';
                       return `<tr data-csp-style="${b.result === 'FAIL' ? 'background:rgba(220,38,38,.06)' : b.result === 'CAUTION' ? 'background:rgba(217,119,6,.05)' : ''}">
                         <td class="csp-style-eed0f8fb89">${b.tag || '—'}</td>
                         <td>${b.bushingType || '—'}</td>
                         <td>${b.voltageClass != null ? b.voltageClass + ' kV' : '—'}</td>
                         <td class="csp-style-54c2afb7ba">${b.factoryC1 != null ? b.factoryC1 : '—'}</td>
                         <td class="csp-style-54c2afb7ba">${b.measuredC1 != null ? b.measuredC1 : '—'}</td>
                         <td data-csp-style="text-align:right;font-weight:600;color:${Math.abs(b.deltaC1Pct) > 10 ? '#dc2626' : Math.abs(b.deltaC1Pct) > 5 ? '#d97706' : 'inherit'}">${b.deltaC1Pct != null ? b.deltaC1Pct.toFixed(2) + '%' : '—'}</td>
                         <td data-csp-style="text-align:right;font-weight:600;color:${b.measuredTanDeltaC1 > 0.7 ? '#dc2626' : b.measuredTanDeltaC1 > 0.4 ? '#d97706' : 'inherit'}">${b.measuredTanDeltaC1 != null ? b.measuredTanDeltaC1.toFixed(3) + '%' : '—'}</td>
                         <td class="csp-style-54c2afb7ba">${b.factoryTanDeltaC1 != null ? b.factoryTanDeltaC1.toFixed(3) + '%' : '—'}</td>
                         <td class="csp-style-54c2afb7ba">${dTanD !== '—' ? dTanD + '%' : '—'}</td>
                         <td class="csp-style-54c2afb7ba">${b.factoryC2 != null ? b.factoryC2 : '—'}</td>
                         <td class="csp-style-54c2afb7ba">${b.measuredC2 != null ? b.measuredC2 : '—'}</td>
                         <td class="csp-style-54c2afb7ba">${b.deltaC2Pct != null ? b.deltaC2Pct.toFixed(2) + '%' : '—'}</td>
                         <td>${resultBadge(b.result)}</td>
                       </tr>`;
                     }).join('')}
                   </tbody>
                 </table>
               </div>`}
        </div>
      </div>

      <!-- Tab: Trend Analysis -->
      <div class="tab-panel" id="bt-tab-trend">
        <div class="card csp-style-8c40c9a553">
          <div class="csp-style-ec3c7d8adc">Previous Readings — Same Transformer</div>
          ${(() => {
            const history = DB.filter('bushingTests', t =>
              t.transformerId === test.transformerId && t.id !== test.id
            ).map(_norm).sort((a, b) => (b.assessmentDate || '').localeCompare(a.assessmentDate || '')).slice(0, 10);
            if (!history.length) return `<div class="csp-style-76b2926551">No previous assessments found for this transformer.</div>`;
            return `<div class="csp-style-0ddf068bfb"><table class="table table-zebra">
              <thead><tr><th>Date</th><th>Code</th><th>Worst Tan δ C1 (%)</th><th>Worst ΔC1 (%)</th><th>Overall Result</th></tr></thead>
              <tbody>
                ${history.map(h => {
                  const worstTD  = (h.bushings || []).reduce((mx, b) => Math.max(mx, b.measuredTanDeltaC1 || 0), 0);
                  const worstDC1 = (h.bushings || []).reduce((mx, b) => Math.max(mx, Math.abs(b.deltaC1Pct || 0)), 0);
                  return `<tr>
                    <td>${_fmtDate(h.assessmentDate)}</td>
                    <td><a class="csp-style-1e83a9d81d" href="#/bushingtest/${h.id}">${h.code || h.id}</a></td>
                    <td class="csp-style-54c2afb7ba">${worstTD.toFixed(3)}%</td>
                    <td class="csp-style-54c2afb7ba">${worstDC1.toFixed(2)}%</td>
                    <td>${resultBadge(h.overallResult)}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table></div>`;
          })()}
        </div>
      </div>

      <!-- Tab: IEC 60137 Reference -->
      <div class="tab-panel" id="bt-tab-reference">
        <div class="card csp-style-8c40c9a553">
          <div class="csp-style-ec3c7d8adc">IEC 60137 Acceptance Criteria</div>
          <div class="csp-style-3c409baa37">
            <table class="table">
              <thead><tr>
                <th>Bushing Type</th>
                <th>Normal Tan δ at 10 kV</th>
                <th>Alarm Level</th>
                <th>Max ΔC1</th>
                <th>Max ΔC2</th>
              </tr></thead>
              <tbody>
                <tr>
                  <td>OIP (Oil Impregnated Paper)</td>
                  <td>≤ 0.4%</td>
                  <td><span class="badge badge-red">&gt; 0.7%</span></td>
                  <td>± 10%</td>
                  <td>± 10%</td>
                </tr>
                <tr>
                  <td>RIP (Resin Impregnated Paper)</td>
                  <td>≤ 0.3%</td>
                  <td><span class="badge badge-red">&gt; 0.5%</span></td>
                  <td>± 5%</td>
                  <td>± 5%</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="csp-style-a622264886">
            <div class="section-heading csp-style-2239d6d55d">Pass / Caution / Fail Criteria (This Application)</div>
            <div class="csp-style-5dfc26fa68">
              <div class="csp-style-bb0fc7fd8b">
                <div class="badge badge-green csp-style-e9520ddd6e">PASS</div>
                <ul class="csp-style-29873c8503">
                  <li>Tan δ ≤ 0.4%</li>
                  <li>|ΔC1| ≤ 5%</li>
                </ul>
              </div>
              <div class="csp-style-44523fe9fa">
                <div class="badge badge-yellow csp-style-e9520ddd6e">CAUTION</div>
                <ul class="csp-style-29873c8503">
                  <li>0.4% &lt; Tan δ ≤ 0.7%</li>
                  <li>5% &lt; |ΔC1| ≤ 10%</li>
                </ul>
              </div>
              <div class="csp-style-9c89b1cee7">
                <div class="badge badge-red csp-style-e9520ddd6e">FAIL</div>
                <ul class="csp-style-29873c8503">
                  <li>Tan δ &gt; 0.7%</li>
                  <li>|ΔC1| &gt; 10%</li>
                </ul>
              </div>
            </div>

            <div class="info-banner warning csp-style-2239d6d55d">
              IEC 60137 Annex D: For oil-impregnated paper bushings, the tan delta alarm level is 0.7% measured at 10 kV and rated frequency. Temperature-corrected values should be used where significant deviation from reference temperature (20°C) exists.
            </div>
          </div>
        </div>
      </div>

      <!-- Tab: Actions -->
      <div class="tab-panel" id="bt-tab-actions">
        <div class="card csp-style-8c40c9a553">
          <div class="csp-style-ec3c7d8adc">Linked Defects & Maintenance Actions</div>
          ${(() => {
            const defects = DB.filter('defects', d => (test.transformerId && d.transformerId === test.transformerId) || (test.workOrderId && d.workOrderId === test.workOrderId));
            if (!defects.length) return `<div class="csp-style-76b2926551">No defects or maintenance actions linked to this assessment.</div>`;
            return `<div class="csp-style-0ddf068bfb"><table class="table table-zebra">
              <thead><tr><th>Defect #</th><th>Title</th><th>Severity</th><th>Status</th><th>Reported</th></tr></thead>
              <tbody>
                ${defects.map(d => `<tr>
                  <td class="csp-style-036b5a8d57">${d.defectCode || d.id}</td>
                  <td>${esc(d.title || '—')}</td>
                  <td>${badge ? badge(d.severity) : d.severity || '—'}</td>
                  <td>${badge ? badge(d.status) : d.status || '—'}</td>
                  <td class="csp-style-9bcd21d223">${_fmtDate(d.reportedAt || d.createdAt)}</td>
                </tr>`).join('')}
              </tbody>
            </table></div>`;
          })()}
          <div class="csp-style-954380ec97">
            ${test.overallResult === 'FAIL' || test.overallResult === 'CAUTION'
              ? `<button class="btn btn-primary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.raiseDefect('${id}')`}">Raise Defect</button>` : ''}
            <button class="btn btn-sm" data-csp-onclick="${sealDelegatedAction`Router.navigate('/workorders')`}">View Work Orders</button>
          </div>
        </div>
      </div>
    `);
  }

  /* ── Tab switching ──────────────────────────────────────────────────── */

  function switchTab(name) {
    const tabIds = ['measurements', 'trend', 'reference', 'actions'];
    tabIds.forEach(t => {
      const panel = document.getElementById('bt-tab-' + t);
      const btn   = document.querySelector(`[data-csp-onclick="${sealDelegatedAction`ViewBushingTest.switchTab('${t}')`}"]`);
      if (panel) panel.classList.toggle('active', t === name);
      if (btn)   btn.classList.toggle('active',   t === name);
    });
  }

  /* ── Raise defect shortcut ──────────────────────────────────────────── */

  function raiseDefect(testId) {
    const test = DB.find('bushingTests', testId);
    if (!test) return;
    const tf = DB.find('transformers', test.transformerId);
    if (!Auth.canDo('manageDefects')) { toast('You do not have permission to raise defects', 'warning'); return; }
    if (!test.workOrderId) {
      toast('Select the work order in Defects to raise a defect for ' + (tf ? tf.tagNumber : 'this transformer'), 'info');
      Router.navigate('/defects');
      return;
    }
    Router.navigate('/defects/' + test.workOrderId);
    setTimeout(() => ViewDefects.openAddModal(test.workOrderId), 0);
  }

  /* ── New Assessment Modal ───────────────────────────────────────────── */

  function openNewModal() {
    const transformers = DB.all('transformers');

    Modal.open('New Bushing Assessment', `
      <form id="bt-form" data-csp-onsubmit="${sealDelegatedAction`ViewBushingTest.submitNew(event)`}">

        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="bt-transformer">Transformer *</label>
            <select id="bt-transformer" required data-csp-onchange="${sealDelegatedAction`ViewBushingTest.onTransformerChange()`}">
              <option value="">Select transformer</option>
              ${transformers.map(t => `<option value="${t.id}">${t.tagNumber}${t.serialNumber ? ' / ' + t.serialNumber : ''}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="bt-wo">Work Order</label>
            <select id="bt-wo">
              <option value="">— Not linked —</option>
            </select>
          </div>
        </div>

        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="bt-date">Assessment Date *</label>
            <input id="bt-date" type="date" required value="${_today()}">
          </div>
          <div class="form-group">
            <label for="bt-instrument">Instrument / Make-Model</label>
            <input id="bt-instrument" type="text" placeholder="e.g. Doble M4100, Megger BITE3">
          </div>
        </div>

        <div class="csp-style-02c5db5b66">
          <div class="form-group">
            <label for="bt-testvoltage">Test Voltage (kV)</label>
            <select id="bt-testvoltage">
              <option value="2">2 kV</option>
              <option value="10" selected>10 kV</option>
            </select>
          </div>
          <div class="form-group">
            <label for="bt-ambtemp">Ambient Temp (°C)</label>
            <input id="bt-ambtemp" type="number" step="0.1" placeholder="e.g. 32">
          </div>
          <div class="form-group">
            <label for="bt-oiltemp">Oil Temp (°C)</label>
            <input id="bt-oiltemp" type="number" step="0.1" placeholder="e.g. 45">
          </div>
        </div>

        <!-- Bushing entries -->
        <div class="csp-style-b310ca1dcf">
          <div class="csp-style-c42b9d6d2c">
            <div class="csp-style-ed6db4dff7">Bushing Measurements</div>
            <div class="csp-style-a04f76761f">
              <input class="csp-style-74a5542ff7" type="number" id="bt-bushing-count" min="1" max="24" placeholder="No. of bushings"
                     title="Bushing count varies per unit — can be 12 or more">
              <button type="button" class="btn btn-sm" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.generateRows()`}">Generate Rows</button>
              <button type="button" class="btn btn-sm" data-csp-onclick="${sealDelegatedAction`ViewBushingTest.addBushingRow()`}">+ Add Bushing</button>
            </div>
          </div>
          <div class="csp-style-578a5f7549">
            All data entry is manual. The number of bushings varies per transformer — up to 12, sometimes more
            (HV / LV / tertiary / neutral). Enter the count and generate rows, or add them one by one.
          </div>
          <div id="bt-bushing-rows"></div>
        </div>

        <div class="form-group csp-style-8c40c9a553">
          <label for="bt-notes">Overall Notes</label>
          <textarea id="bt-notes" rows="3" placeholder="Any additional observations or notes…"></textarea>
        </div>

        <div class="csp-style-10b611db3c">
          <button type="button" class="btn" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Assessment</button>
        </div>
      </form>
    `, 'xl');

    // Pre-populate bushing rows with defaults
    BUSHING_TAGS_DEFAULT.forEach(tag => addBushingRow(tag));
  }

  /* ── Transformer change: cascade work orders ────────────────────────── */

  function onTransformerChange() {
    const tid  = document.getElementById('bt-transformer')?.value;
    const woSel = document.getElementById('bt-wo');
    if (!woSel) return;
    const wos = tid ? DB.filter('workOrders', wo => wo.transformerId === tid) : [];
    woSel.innerHTML = '<option value="">— Not linked —</option>' +
      wos.map(wo => `<option value="${wo.id}">${wo.workOrderCode || wo.id}</option>`).join('');
  }

  /* ── Add bushing row to modal ───────────────────────────────────────── */

  function addBushingRow(defaultTag) {
    const container = document.getElementById('bt-bushing-rows');
    if (!container) return;

    const idx = container.querySelectorAll('.bt-bushing-row').length;
    const div = document.createElement('div');
    div.className = 'bt-bushing-row';
    div.style.cssText = 'border:1px solid var(--color-border);border-radius:7px;padding:.75rem;margin-bottom:.5rem;background:var(--color-bg-alt,#f9fafb)';
    div.innerHTML = `
      <div class="csp-style-ae8face00b">
        <div class="csp-style-9013bd66ce">Bushing ${idx + 1}</div>
        <button type="button" class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`this.closest('.bt-bushing-row').remove();ViewBushingTest.recalcLive()`}">Remove</button>
      </div>
      <div class="csp-style-3e3d0462c1">
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Tag</label>
          <input type="text" class="bt-b-tag" value="${defaultTag || ''}" placeholder="e.g. HV-A" data-csp-oninput="${sealDelegatedAction`ViewBushingTest.recalcLive()`}" aria-label="Tag">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Type</label>
          <select class="bt-b-type" aria-label="Type">
            ${BUSHING_TYPES.map(t => `<option value="${t}">${t}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">kV Class</label>
          <input type="number" class="bt-b-kv" step="1" placeholder="e.g. 220" data-csp-oninput="${sealDelegatedAction`ViewBushingTest.recalcLive()`}" aria-label="kV Class">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Factory C1 (pF)</label>
          <input type="number" class="bt-b-fc1" step="any" placeholder="e.g. 250" data-csp-oninput="${sealDelegatedAction`ViewBushingTest.recalcLive()`}" aria-label="Factory C1 (pF)">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Measured C1 (pF)</label>
          <input type="number" class="bt-b-mc1" step="any" placeholder="e.g. 252" data-csp-oninput="${sealDelegatedAction`ViewBushingTest.recalcLive()`}" aria-label="Measured C1 (pF)">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">ΔC1 (%)</label>
          <input type="text" class="bt-b-dc1 csp-style-aa0c536b80" readonly placeholder="Auto" aria-label="ΔC1 (%)">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Factory Tan δ C1 (%)</label>
          <input type="number" class="bt-b-ftd1" step="any" placeholder="e.g. 0.25" data-csp-oninput="${sealDelegatedAction`ViewBushingTest.recalcLive()`}" aria-label="Factory Tan δ C1 (%)">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Measured Tan δ C1 (%)</label>
          <input type="number" class="bt-b-mtd1" step="any" placeholder="e.g. 0.31" data-csp-oninput="${sealDelegatedAction`ViewBushingTest.recalcLive()`}" aria-label="Measured Tan δ C1 (%)">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Factory C2 (pF)</label>
          <input type="number" class="bt-b-fc2" step="any" placeholder="e.g. 650" aria-label="Factory C2 (pF)">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Measured C2 (pF)</label>
          <input type="number" class="bt-b-mc2" step="any" placeholder="e.g. 655" aria-label="Measured C2 (pF)">
        </div>
        <div class="form-group">
          <label class="csp-style-f63147b2ed">Measured Tan δ C2 (%)</label>
          <input type="number" class="bt-b-mtd2" step="any" placeholder="e.g. 0.28" aria-label="Measured Tan δ C2 (%)">
        </div>
        <div class="form-group csp-style-0237f138b5">
          <div class="bt-b-result-badge csp-style-603e328b43">—</div>
        </div>
      </div>
    `;
    container.appendChild(div);
  }

  /* R1 review (Section 09): generate N bushing rows from the count field */
  function generateRows() {
    const n = parseInt(document.getElementById('bt-bushing-count')?.value);
    if (!n || n < 1) { toast('Enter the number of bushings first', 'warning'); return; }
    const container = document.getElementById('bt-bushing-rows');
    if (!container) return;
    const existing = container.querySelectorAll('.bt-bushing-row').length;
    for (let i = existing; i < n; i++) addBushingRow();
    if (existing >= n) toast(`${existing} row(s) already present — remove extras manually if needed`, 'default');
  }

  /* ── Live recalculation in modal ────────────────────────────────────── */

  function recalcLive() {
    const rows = document.querySelectorAll('.bt-bushing-row');
    rows.forEach(row => {
      const fc1  = parseFloat(row.querySelector('.bt-b-fc1')?.value);
      const mc1  = parseFloat(row.querySelector('.bt-b-mc1')?.value);
      const mtd1 = parseFloat(row.querySelector('.bt-b-mtd1')?.value);
      const dc1El     = row.querySelector('.bt-b-dc1');
      const resultEl  = row.querySelector('.bt-b-result-badge');

      let dc1Pct = null;
      if (!isNaN(fc1) && !isNaN(mc1) && fc1 !== 0) {
        dc1Pct = ((mc1 - fc1) / fc1) * 100;
      }

      if (dc1El) {
        dc1El.value = dc1Pct != null ? dc1Pct.toFixed(2) + '%' : '';
      }

      if (resultEl) {
        const res = bushingResult(isNaN(mtd1) ? null : mtd1, dc1Pct);
        resultEl.textContent = res || '—';
        resultEl.style.background = !res ? '#f0f0f0' : res === 'PASS' ? '#dcfce7' : res === 'CAUTION' ? '#fef9c3' : '#fee2e2';
        resultEl.style.color      = !res ? '' : res === 'PASS' ? '#16a34a' : res === 'CAUTION' ? '#b45309' : '#dc2626';
      }
    });
  }

  /* ── Submit new assessment ──────────────────────────────────────────── */

  function submitNew(e) {
    e.preventDefault();

    const tid  = document.getElementById('bt-transformer')?.value;
    if (!tid) { toast('Select a transformer', 'warning'); return; }

    const rows    = document.querySelectorAll('.bt-bushing-row');
    const bushings = [];
    let invalid = false;

    rows.forEach(row => {
      const fields = ['.bt-b-fc1','.bt-b-mc1','.bt-b-ftd1','.bt-b-mtd1','.bt-b-fc2','.bt-b-mc2','.bt-b-mtd2','.bt-b-kv'];
      if (fields.some(sel => {
        const v = row.querySelector(sel)?.value;
        return v != null && v !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0);
      })) invalid = true;
      const fc1  = parseFloat(row.querySelector('.bt-b-fc1')?.value)  || null;
      const mc1  = parseFloat(row.querySelector('.bt-b-mc1')?.value)  || null;
      const mtd1 = parseFloat(row.querySelector('.bt-b-mtd1')?.value);
      const ftd1 = parseFloat(row.querySelector('.bt-b-ftd1')?.value);
      const fc2  = parseFloat(row.querySelector('.bt-b-fc2')?.value)  || null;
      const mc2  = parseFloat(row.querySelector('.bt-b-mc2')?.value)  || null;
      const mtd2 = parseFloat(row.querySelector('.bt-b-mtd2')?.value);
      const dc1Pct  = calcDeltaPct(fc1, mc1);
      const dc2Pct  = calcDeltaPct(fc2, mc2);
      const res     = bushingResult(isNaN(mtd1) ? null : mtd1, dc1Pct);

      if (mc1 == null && isNaN(mtd1) && mc2 == null && isNaN(mtd2)) return;

      bushings.push({
        tag:               row.querySelector('.bt-b-tag')?.value?.trim() || '',
        bushingType:       row.querySelector('.bt-b-type')?.value || 'HV',
        voltageClass:      parseFloat(row.querySelector('.bt-b-kv')?.value)  || null,
        factoryC1:         fc1,
        measuredC1:        mc1,
        deltaC1Pct:        dc1Pct != null ? parseFloat(dc1Pct.toFixed(3)) : null,
        factoryTanDeltaC1: isNaN(ftd1) ? null : ftd1,
        measuredTanDeltaC1: isNaN(mtd1) ? null : mtd1,
        factoryC2:         fc2,
        measuredC2:        mc2,
        deltaC2Pct:        dc2Pct != null ? parseFloat(dc2Pct.toFixed(3)) : null,
        measuredTanDeltaC2: isNaN(mtd2) ? null : mtd2,
        result:            res,
      });
    });

    if (invalid) { toast('Bushing readings must be finite and non-negative.', 'error'); return; }
    if (!bushings.some(b => b.result)) {
      toast('Enter Tan δ, or factory and measured C1, for at least one bushing', 'warning');
      return;
    }

    const overall = overallResult(bushings);
    const user    = Auth.currentUser();

    const rec = DB.insert('bushingTests', {
      code:           _nextCode(),
      transformerId:  tid,
      workOrderId:    document.getElementById('bt-wo')?.value || null,
      assessmentDate: document.getElementById('bt-date')?.value || _today(),
      instrument:     document.getElementById('bt-instrument')?.value?.trim() || null,
      testVoltage:    parseFloat(document.getElementById('bt-testvoltage')?.value) || 10,
      ambientTemp:    document.getElementById('bt-ambtemp')?.value === '' ? null : Number(document.getElementById('bt-ambtemp')?.value),
      oilTemp:        document.getElementById('bt-oiltemp')?.value === '' ? null : Number(document.getElementById('bt-oiltemp')?.value),
      bushings,
      overallResult:  overall,
      notes:          document.getElementById('bt-notes')?.value?.trim() || null,
      createdBy:      user ? user.id : null,
      createdAt:      new Date().toISOString(),
    });

    if (user) DB.audit(user.id, 'BushingTest', rec.id, 'CREATE', null, rec);

    Modal.close();
    toast(`Bushing assessment ${rec.code} saved — ${overall}`, overall === 'FAIL' ? 'danger' : overall === 'CAUTION' ? 'warning' : 'success');
    Router.navigate('/bushingtest/' + rec.id);
  }

  /* ── Public API ─────────────────────────────────────────────────────── */

  return {
    bushingResult,
    overallResult,
    render,
    openNewModal,
    onTransformerChange,
    addBushingRow,
    generateRows,
    recalcLive,
    submitNew,
    switchTab,
    applyFilters,
    clearFilters,
    raiseDefect,
  };

})();

Router.register('/bushingtest',     ()  => ViewBushingTest.render());
Router.register('/bushingtest/:id', p   => ViewBushingTest.render(p));
