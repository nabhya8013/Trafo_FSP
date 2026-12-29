/**
 * views/postcommissioninglog.js — Post-Commissioning Monitoring Log
 *
 * Covers Procedure Rev 3 — Post-Commissioning Checks:
 *   • Date & time of commissioning record
 *   • Noise monitoring (all-around check)
 *   • DGA oil samples at intervals: immediately, 24hr, 3 days, 7 days, after 24hr loading
 *   • OTI/WTI temperature readings at hourly intervals in no-load condition
 *   • Pre-loading checks (minimum 24hr energized before loading)
 *   • Loading log with OTI/WTI readings, ambient temp at time of loading
 *   • Post-loading DGA at 24hr (from top, at peak load)
 *   • Warranty validation date auto-generated
 *
 * Table: postCommLogs
 */

const ViewPostCommissioningLog = globalThis.ViewPostCommissioningLog = (() => {

  const LOG_TYPES = [
    { value: 'COMMISSIONING_EVENT', label: 'Commissioning Event',       icon: '⚡' },
    { value: 'OTI_WTI_READING',    label: 'OTI/WTI Temperature Reading', icon: '🌡️' },
    { value: 'DGA_SAMPLE',         label: 'DGA Oil Sample',             icon: '🧪' },
    { value: 'NOISE_CHECK',        label: 'Noise/Vibration Check',      icon: '🔊' },
    { value: 'LOADING_EVENT',      label: 'Loading Event',              icon: '⚙️' },
    { value: 'WARRANTY_MILESTONE', label: 'Warranty Milestone',         icon: '📋' },
    { value: 'ROUTINE_CHECK',      label: 'Routine Post-Comm Check',    icon: '✅' },
  ];

  const DGA_INTERVALS = [
    { value: 'IMMEDIATELY',         label: 'Immediately after charging' },
    { value: '24HR_ENERGIZED',      label: '24 hours after energization' },
    { value: '3_DAYS_ENERGIZED',    label: '3 days after energization' },
    { value: '7_DAYS_ENERGIZED',    label: '7 days after energization' },
    { value: '24HR_LOADING',        label: '24 hours after loading' },
    { value: 'PEAK_LOADING',        label: 'At peak loading (top oil sample)' },
    { value: 'MONTHLY',             label: 'Monthly check' },
    { value: 'QUARTERLY',           label: 'Quarterly check' },
    { value: 'ANNUAL',              label: 'Annual check' },
  ];

  const STATUS_MAP = {
    NORMAL: 'badge-success', ATTENTION: 'badge-warning', ABNORMAL: 'badge-danger', PENDING: 'badge-default',
  };

  /* ── Domain helpers ─────────────────────────────────────────────────── */
  const PCL = {
    all()       { return DB.all('postCommLogs').sort((a,b) => (b.logDateTime||b.createdAt||'').localeCompare(a.logDateTime||a.createdAt||'')); },
    find(id)    { return DB.find('postCommLogs', id); },
    forTx(tid)  { return PCL.all().filter(l => l.transformerId === tid); },
    create(d)   { return DB.insert('postCommLogs', { createdById: Auth.currentUser()?.id, ...d }); },
    update(id,d){ return DB.update('postCommLogs', id, d); },
    remove(id)  { return DB.delete('postCommLogs', id); },
  };

  function _txName(id) {
    const t = DB.find('transformers', id);
    return t ? (t.serialNumber || id) : id;
  }

  function _fmtDT(s) {
    if (!s) return '—';
    try { return new Date(s).toLocaleString('en-ZA', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }); }
    catch { return s; }
  }

  function _typeLabel(v) {
    const t = LOG_TYPES.find(x => x.value === v);
    return t ? `${t.icon} ${t.label}` : v;
  }

  function _warrantyDate(commissDate, months) {
    if (!commissDate || !months) return null;
    const d = new Date(commissDate);
    const count = Number(months);
    if (!Number.isFinite(d.getTime()) || !Number.isInteger(count) || count < 1) return null;
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + count);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    if (!Number.isFinite(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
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
    setBreadcrumb([{ label: 'Post-Commissioning Log' }]);
    const allLogs = PCL.all();

    const cards = all.map(tx => {
      const logs = allLogs.filter(l => l.transformerId === tx.id);
      const commEvent = logs.find(l => l.logType === 'COMMISSIONING_EVENT');
      const latestDGA = logs.find(l => l.logType === 'DGA_SAMPLE');
      const commissioned = commEvent?.logDateTime;

      // Warranty calculation
      const warrantyMonths = tx.warrantyMonths ?? (DB.find('projects', tx.projectId) || {}).warrantyMonths;
      const warrantyEnd = _warrantyDate(commissioned, warrantyMonths);
      const today = new Date().toISOString().slice(0, 10);
      const inWarranty = warrantyEnd && today <= warrantyEnd;

      return `
        <div class="card card-hover csp-style-3b6a3a65d8" data-csp-onclick="${sealDelegatedAction`Router.navigate('/postcommissioninglog/${tx.id}')`}">
          <div class="csp-style-4c81210574">
            <div>
              <div class="csp-style-3df874d3c0">${tx.serialNumber||'(no SN)'}</div>
              <div class="csp-style-7d84d0698a">${tx.tagNumber||''} · ${(tx.kvPrimary ? tx.kvPrimary + (tx.kvSecondary ? '/' + tx.kvSecondary : '') + ' kV' : '')}</div>
            </div>
            <div class="csp-style-1d6bcfa923">
              <div class="csp-style-eea74cebbe">${logs.length} records</div>
            </div>
          </div>
          <div class="csp-style-accd0daafc">
            ${commissioned ? `<span class="badge badge-success">Commissioned ${_fmtDT(commissioned).split(',')[0]}</span>` : '<span class="badge badge-default">Not commissioned</span>'}
            ${warrantyEnd ? `<span class="badge ${inWarranty?'badge-warning':'badge-default'}">${inWarranty?'In Warranty':'Warranty Expired'}: ${warrantyEnd}</span>` : ''}
            ${latestDGA ? `<span class="badge badge-info">DGA: ${_fmtDT(latestDGA.logDateTime).split(',')[0]}</span>` : ''}
          </div>
        </div>`;
    }).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Post-Commissioning Log</h1>
          <p class="page-subtitle">OTI/WTI readings · DGA samples · Loading events · Warranty tracking</p>
        </div>
      </div>
      <div class="csp-style-f4a166b669">
        ${cards || '<div class="alert alert-info">No transformers found.</div>'}
      </div>`;
  }

  function _renderTransformer(tx) {
    setBreadcrumb([
      { label: 'Post-Commissioning Log', href: '/postcommissioninglog' },
      { label: tx.serialNumber || tx.id },
    ]);
    const logs = PCL.forTx(tx.id);

    const commEvent = logs.find(l => l.logType === 'COMMISSIONING_EVENT');
    const commissioned = commEvent?.logDateTime;
    const warrantyMonths = tx.warrantyMonths ?? (DB.find('projects', tx.projectId) || {}).warrantyMonths;
    const warrantyEnd = _warrantyDate(commissioned, warrantyMonths);
    const today = new Date().toISOString().slice(0, 10);
    const inWarranty = warrantyEnd && today <= warrantyEnd;
    const daysToExpiry = warrantyEnd ? Math.ceil((new Date(warrantyEnd) - new Date(today)) / 86400000) : null;

    // Type filter
    const activeFilter = window._pcl_filter || 'ALL';
    const filtered = activeFilter === 'ALL' ? logs : logs.filter(l => l.logType === activeFilter);

    const typeFilterBtns = ['ALL', ...LOG_TYPES.map(t => t.value)].map(v => {
      const label = v === 'ALL' ? 'All' : (LOG_TYPES.find(t => t.value===v)?.label || v);
      const cnt = v === 'ALL' ? logs.length : logs.filter(l => l.logType === v).length;
      return `<button class="btn btn-sm ${activeFilter===v?'btn-primary':'btn-secondary'}"
        data-csp-onclick="${sealDelegatedAction`window._pcl_filter='${v}';ViewPostCommissioningLog.render('${tx.id}')`}">${label} (${cnt})</button>`;
    }).join('');

    const rows = filtered.map(l => `
      <tr>
        <td>${_fmtDT(l.logDateTime)}</td>
        <td>${_typeLabel(l.logType)}</td>
        <td>${esc(l.recordedBy || '—')}</td>
        <td>
          ${l.oilTempC != null ? `Oil: ${l.oilTempC}°C` : ''}
          ${l.windingTempC != null ? ` Wdg: ${l.windingTempC}°C` : ''}
          ${l.ambientTempC != null ? ` Amb: ${l.ambientTempC}°C` : ''}
          ${l.loadMW != null ? ` Load: ${l.loadMW} MW` : ''}
          ${l.dgaBdv != null ? ` BDV: ${l.dgaBdv}kV` : ''}
          ${l.dgaPpm != null ? ` PPM: ${l.dgaPpm}` : ''}
          ${l.noiseStatus ? ` Noise: ${l.noiseStatus}` : ''}
          ${(!l.oilTempC && !l.windingTempC && !l.loadMW && !l.dgaBdv) ? esc(l.notes||'—') : ''}
        </td>
        <td><span class="badge ${STATUS_MAP[l.status]||'badge-default'}">${l.status||'PENDING'}</span></td>
        <td>
          <button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewPostCommissioningLog.openEdit('${l.id}')`}">Edit</button>
          ${Auth.canDelete(l) ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewPostCommissioningLog.confirmDelete('${l.id}','${tx.id}')`}">Del</button>` : ''}
        </td>
      </tr>`).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${tx.serialNumber||'Transformer'} — Post-Commissioning Log</h1>
          <p class="page-subtitle">${tx.tagNumber||''} · ${(tx.kvPrimary ? tx.kvPrimary + (tx.kvSecondary ? '/' + tx.kvSecondary : '') + ' kV' : '')} · ${tx.mvaRating||''} MVA</p>
        </div>
        <div class="csp-style-48591d9c7d">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/postcommissioninglog')`}">← All</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPostCommissioningLog.openAdd('${tx.id}')`}">+ Add Entry</button>
        </div>
      </div>

      <!-- Status strip -->
      <div class="csp-style-dfa522ddf2">
        <div class="card csp-style-e584ed7894">
          <div data-csp-style="font-size:1rem;font-weight:700;color:${commissioned?'#10b981':'#94a3b8'}">${commissioned?_fmtDT(commissioned).split(',')[0]:'—'}</div>
          <div class="csp-style-bc4e39aebc">Commissioning Date</div>
        </div>
        <div class="card csp-style-e584ed7894">
          <div data-csp-style="font-size:1rem;font-weight:700;color:${warrantyEnd?(inWarranty?'#f59e0b':'#94a3b8'):'#94a3b8'}">${warrantyEnd||'—'}</div>
          <div class="csp-style-bc4e39aebc">${inWarranty&&daysToExpiry?`Warranty (${daysToExpiry}d left)`:'Warranty Expiry'}</div>
        </div>
        <div class="card csp-style-e584ed7894">
          <div class="csp-style-2025c12d7a">${logs.filter(l=>l.logType==='DGA_SAMPLE').length}</div>
          <div class="csp-style-bc4e39aebc">DGA Samples</div>
        </div>
        <div class="card csp-style-e584ed7894">
          <div class="csp-style-2025c12d7a">${logs.length}</div>
          <div class="csp-style-bc4e39aebc">Total Entries</div>
        </div>
      </div>

      <!-- Filter buttons -->
      <div class="csp-style-5b0aea7ec3">${typeFilterBtns}</div>

      <div class="card csp-style-a632715a5f">
        <table class="data-table">
          <thead><tr><th>Date/Time</th><th>Type</th><th>Recorded By</th><th>Data</th><th>Status</th><th></th></tr></thead>
          <tbody>${rows || '<tr><td class="csp-style-4d9d7cc0a0" colspan="6">No entries yet — add your first entry</td></tr>'}</tbody>
        </table>
      </div>`;
  }

  /* ════════════════════════════════════════════════════════════════════
   *  FORM
   * ════════════════════════════════════════════════════════════════════ */
  function _formHtml(transformerId, rec) {
    const allTx = DB.all('transformers').sort((a,b) => (a.serialNumber||'').localeCompare(b.serialNumber||''));
    const txOpts = allTx.map(t => `<option value="${t.id}" ${t.id===transformerId?'selected':''}>${t.serialNumber} — ${esc(t.name||'')}</option>`).join('');
    const typeOpts = `<option value="">Select log type</option>` + LOG_TYPES.map(t => `<option value="${t.value}" ${rec?.logType===t.value?'selected':''}>${t.icon} ${t.label}</option>`).join('');
    const dgaIntervalOpts = DGA_INTERVALS.map(d => `<option value="${d.value}" ${rec?.dgaInterval===d.value?'selected':''}>${d.label}</option>`).join('');
    const statusOpts = ['PENDING','NORMAL','ATTENTION','ABNORMAL'].map(s => `<option value="${s}" ${rec?.status===s?'selected':''}>${s}</option>`).join('');

    const now = new Date();
    const nowDT = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}T${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;

    return `
    <div class="form-section-title">Entry Details</div>
    <div class="form-row">
      <div class="form-group"><label for="pcl-tx">Transformer *</label><select id="pcl-tx">${txOpts}</select></div>
      <div class="form-group">
        <label for="pcl-type">Log Type *</label>
        <select id="pcl-type" data-csp-onchange="${sealDelegatedAction`ViewPostCommissioningLog._onTypeChange(this.value)`}">${typeOpts}</select>
      </div>
    </div>
    <div class="form-row">
      <div class="form-group"><label for="pcl-dt">Date & Time *</label><input type="datetime-local" id="pcl-dt" value="${rec?.logDateTime?.slice(0,16)||nowDT}" required /></div>
      <div class="form-group"><label for="pcl-by">Recorded By</label><input type="text" id="pcl-by" value="${esc(rec?.recordedBy||'')}" placeholder="Name of person" /></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label for="pcl-status">Status</label><select id="pcl-status">${statusOpts}</select></div>
    </div>

    <!-- Commissioning event section -->
    <div class="csp-style-6b99de8b69" id="pcl-sec-commissioning">
      <div class="form-section-title">⚡ Commissioning Event</div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-ce-voltage">Charging Voltage (kV)</label><input type="number" id="pcl-ce-voltage" value="${rec?.chargingVoltageKv??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-ce-mode">Energization Mode</label>
          <select id="pcl-ce-mode">
            <option value="NO_LOAD" ${rec?.energizationMode==='NO_LOAD'?'selected':''}>No Load</option>
            <option value="FULL_LOAD" ${rec?.energizationMode==='FULL_LOAD'?'selected':''}>Full Load</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-ce-witness">Customer Witness</label><input type="text" id="pcl-ce-witness" value="${esc(rec?.customerWitness||'')}" /></div>
        <div class="form-group"><label for="pcl-ce-oem">OEM Representative</label><input type="text" id="pcl-ce-oem" value="${esc(rec?.oemRepresentative||'')}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-ce-result">Energisation sub-result</label>
          <select id="pcl-ce-result"><option value="">Pending</option>
            <option value="PASS" ${rec?.energisationSubResult==='PASS'?'selected':''}>Pass</option>
            <option value="FAIL" ${rec?.energisationSubResult==='FAIL'?'selected':''}>Fail</option>
          </select></div>
        <div class="form-group"><label for="pcl-ce-tap">Tap position at energisation</label><input type="number" step="1" id="pcl-ce-tap" value="${rec?.energisationTapPosition??''}" /></div>
        <div class="form-group"><label for="pcl-ce-inrush">Inrush current (× rated)</label><input type="number" min="0" step="any" id="pcl-ce-inrush" value="${rec?.inrushCurrentRatio??''}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-noise">Noise Level</label>
          <select id="pcl-noise">
            <option value="">Select</option>
            <option value="UNIFORM_NORMAL" ${rec?.noiseStatus==='UNIFORM_NORMAL'?'selected':''}>Uniform — Normal all around</option>
            <option value="NON_UNIFORM" ${rec?.noiseStatus==='NON_UNIFORM'?'selected':''}>Non-uniform — Investigation required</option>
            <option value="ABNORMAL" ${rec?.noiseStatus==='ABNORMAL'?'selected':''}>Abnormal — High/unusual noise</option>
          </select>
        </div>
        <div class="form-group"><label for="pcl-ce-min-hrs">Minimum Energized Duration before Loading (hrs)</label>
          <input type="number" id="pcl-ce-min-hrs" value="${rec?.minEnergizedHrsBeforeLoading||24}" step="0.5" min="24" />
        </div>
      </div>
    </div>

    <!-- OTI/WTI reading section -->
    <div class="csp-style-6b99de8b69" id="pcl-sec-temp">
      <div class="form-section-title">🌡️ Temperature Readings</div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-oil-temp">Oil Temp (OTI) °C</label><input type="number" id="pcl-oil-temp" value="${rec?.oilTempC??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-wdg-temp">Winding Temp (WTI) °C</label><input type="number" id="pcl-wdg-temp" value="${rec?.windingTempC??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-amb-temp">Ambient Temp °C</label><input type="number" id="pcl-amb-temp" value="${rec?.ambientTempC??''}" step="0.1" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-load-pct">Load (%)</label><input type="number" min="0" max="150" step="any" id="pcl-load-pct" value="${rec?.loadPct??''}" /></div>
        <div class="form-group"><label for="pcl-load-mva">Load at time of reading (MVA)</label><input type="number" id="pcl-load-mva" value="${rec?.loadMVA??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-load-mw">Load (MW)</label><input type="number" id="pcl-load-mw" value="${rec?.loadMW??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-temp-interval">Reading Interval</label>
          <select id="pcl-temp-interval">
            <option value="HOURLY" ${rec?.readingInterval==='HOURLY'?'selected':''}>Hourly (no load)</option>
            <option value="PRE_LOADING" ${rec?.readingInterval==='PRE_LOADING'?'selected':''}>Before loading</option>
            <option value="AT_LOADING" ${rec?.readingInterval==='AT_LOADING'?'selected':''}>At loading</option>
            <option value="OTHER" ${rec?.readingInterval==='OTHER'?'selected':''}>Other</option>
          </select>
        </div>
      </div>
    </div>

    <!-- DGA sample section -->
    <div class="csp-style-6b99de8b69" id="pcl-sec-dga" data-csp-oninput="${sealDelegatedAction`ViewPostCommissioningLog._updateTdcg()`}">
      <div class="form-section-title">🧪 DGA Oil Sample</div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-dga-interval">Sample Interval *</label><select id="pcl-dga-interval">${dgaIntervalOpts}</select></div>
        <div class="form-group"><label for="pcl-dga-loc">Sample Location</label>
          <select id="pcl-dga-loc">
            <option value="TOP" ${rec?.dgaSampleLocation==='TOP'?'selected':''}>Top (oil)</option>
            <option value="BOTTOM" ${rec?.dgaSampleLocation==='BOTTOM'?'selected':''}>Bottom (drain)</option>
            <option value="DRAIN_VALVE" ${rec?.dgaSampleLocation==='DRAIN_VALVE'?'selected':''}>Drain valve</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-dga-bdv">Oil BDV (kV)</label><input type="number" id="pcl-dga-bdv" value="${rec?.dgaBdv??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-dga-ppm">Moisture (PPM)</label><input type="number" id="pcl-dga-ppm" value="${rec?.dgaPpm??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-dga-oiltemp">Oil Temp at Sampling (°C)</label><input type="number" id="pcl-dga-oiltemp" value="${rec?.dgaOilTempC??''}" step="0.1" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-dga-h2">H2 (ppm)</label><input type="number" id="pcl-dga-h2" value="${rec?.dgaH2??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-dga-ch4">CH4 (ppm)</label><input type="number" id="pcl-dga-ch4" value="${rec?.dgaCH4??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-dga-c2h6">C2H6 (ppm)</label><input type="number" id="pcl-dga-c2h6" value="${rec?.dgaC2H6??''}" step="0.1" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-dga-c2h4">C2H4 (ppm)</label><input type="number" id="pcl-dga-c2h4" value="${rec?.dgaC2H4??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-dga-c2h2">C2H2 (ppm)</label><input type="number" id="pcl-dga-c2h2" value="${rec?.dgaC2H2??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-dga-co">CO (ppm)</label><input type="number" id="pcl-dga-co" value="${rec?.dgaCO??''}" step="0.1" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-dga-co2">CO2 (ppm)</label><input type="number" id="pcl-dga-co2" value="${rec?.dgaCO2??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-dga-tdcg">TDCG (ppm, calculated)</label><input type="number" id="pcl-dga-tdcg" value="${rec?.dgaTDCG??''}" readonly /></div>
        <div class="form-group"><label for="pcl-dga-lab">Lab Name</label><input type="text" id="pcl-dga-lab" value="${esc(rec?.dgaLabName||'')}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-dga-report-no">Lab Report Number</label><input type="text" id="pcl-dga-report-no" value="${esc(rec?.dgaLabReportNo||'')}" /></div>
        <div class="form-group"><label for="pcl-dga-review">OEM Review Status</label>
          <select id="pcl-dga-review">
            <option value="">Pending</option>
            <option value="OK" ${rec?.dgaOemReview==='OK'?'selected':''}>Reviewed — OK</option>
            <option value="ACTION_REQUIRED" ${rec?.dgaOemReview==='ACTION_REQUIRED'?'selected':''}>Action Required</option>
          </select>
        </div>
      </div>
    </div>

    <!-- Loading event section -->
    <div class="csp-style-6b99de8b69" id="pcl-sec-loading">
      <div class="form-section-title">⚙️ Loading Event</div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-ld-mva">Load Applied (MVA)</label><input type="number" id="pcl-ld-mva" value="${rec?.loadMVA??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-ld-mw">Load (MW)</label><input type="number" id="pcl-ld-mw" value="${rec?.loadMW??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-ld-pf">Power Factor</label><input type="number" id="pcl-ld-pf" value="${rec?.powerFactor??''}" step="0.001" min="0" max="1" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-ld-oti">OTI at Loading (°C)</label><input type="number" id="pcl-ld-oti" value="${rec?.oilTempC??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-ld-wti">WTI at Loading (°C)</label><input type="number" id="pcl-ld-wti" value="${rec?.windingTempC??''}" step="0.1" /></div>
        <div class="form-group"><label for="pcl-ld-amb">Ambient at Loading (°C)</label><input type="number" id="pcl-ld-amb" value="${rec?.ambientTempC??''}" step="0.1" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-ld-hrs">Hours Energized before Loading</label><input type="number" id="pcl-ld-hrs" value="${rec?.hoursEnergizedBeforeLoading??''}" step="0.5" min="24" /></div>
      </div>
    </div>

    <!-- Warranty milestone section -->
    <div class="csp-style-6b99de8b69" id="pcl-sec-warranty">
      <div class="form-section-title">📋 Warranty Milestone</div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-wm-months">Warranty Duration (months)</label><input type="number" id="pcl-wm-months" value="${rec?.warrantyMonths??''}" min="1" /></div>
        <div class="form-group"><label for="pcl-wm-start">Warranty Start Date</label><input type="date" id="pcl-wm-start" value="${rec?.warrantyStartDate||''}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="pcl-wm-expiry">Warranty Expiry Date (auto-computed)</label><input class="csp-style-85caad1aac" type="date" id="pcl-wm-expiry" value="${rec?.warrantyExpiryDate||''}" readonly /></div>
        <div class="form-group"><label for="pcl-wm-next-insp">Next Inspection Due</label><input type="date" id="pcl-wm-next-insp" value="${rec?.nextInspectionDue||''}" /></div>
      </div>
    </div>

    <div class="csp-style-6b99de8b69" id="pcl-sec-noise">
      <div class="form-section-title">🔊 Noise Check</div>
      <div class="form-group"><label for="pcl-noise-check">Noise condition</label>
        <select id="pcl-noise-check">
          <option value="">Select</option>
          <option value="UNIFORM_NORMAL" ${rec?.noiseStatus==='UNIFORM_NORMAL'?'selected':''}>Uniform — Normal</option>
          <option value="NON_UNIFORM" ${rec?.noiseStatus==='NON_UNIFORM'?'selected':''}>Non-uniform — Investigate</option>
          <option value="ABNORMAL" ${rec?.noiseStatus==='ABNORMAL'?'selected':''}>Abnormal</option>
        </select>
      </div>
    </div>

    <div class="csp-style-6b99de8b69" id="pcl-sec-routine">
      <div class="form-section-title">Routine Check</div>
      <p>Record the observations and action taken in Notes below.</p>
    </div>

    <!-- General notes -->
    <div class="form-section-title">Notes & Observations</div>
    <div class="form-row">
      <div class="form-group">
        <label for="pcl-notes">Notes / Observations</label>
        <textarea id="pcl-notes" rows="3" placeholder="Any observations, deviations, actions taken…">${esc(rec?.notes||'')}</textarea>
      </div>
    </div>`;
  }

  function _onTypeChange(v) {
    const secs = ['commissioning','temp','dga','loading','warranty','noise','routine'];
    secs.forEach(s => {
      const el = document.getElementById(`pcl-sec-${s}`);
      if (el) el.style.display = 'none';
    });
    const show = {
      COMMISSIONING_EVENT: 'commissioning',
      OTI_WTI_READING:     'temp',
      DGA_SAMPLE:          'dga',
      LOADING_EVENT:       'loading',
      WARRANTY_MILESTONE:  'warranty',
      NOISE_CHECK:         'noise',
      ROUTINE_CHECK:       'routine',
    }[v];
    if (show) {
      const el = document.getElementById(`pcl-sec-${show}`);
      if (el) el.style.display = '';
    }
    // warranty: wire up auto-compute
    if (v === 'WARRANTY_MILESTONE') {
      setTimeout(() => {
        const mEl = document.getElementById('pcl-wm-months');
        const sEl = document.getElementById('pcl-wm-start');
        const eEl = document.getElementById('pcl-wm-expiry');
        if (mEl && sEl && eEl) {
          const compute = () => {
            const d = _warrantyDate(sEl.value, mEl.value);
            if (d) eEl.value = d;
          };
          mEl.addEventListener('change', compute);
          sEl.addEventListener('change', compute);
        }
      }, 50);
    }
  }

  function openAdd(transformerId) {
    if (!Auth.canDo('addTestRecord')) { toast('Not permitted', 'error'); return; }
    Modal.open('New Post-Commissioning Entry', _formHtml(transformerId, null), 'lg');
    _onTypeChange('');

    const body = document.getElementById('modal-body');
    const btn = document.createElement('div');
    btn.style.cssText = 'margin-top:1.5rem;display:flex;gap:.75rem;justify-content:flex-end';
    btn.innerHTML = `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
      <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPostCommissioningLog._save()`}">Save Entry</button>`;
    body.appendChild(btn);
  }

  /* The gas reading saved with a DGA sample belongs to whoever entered it. */
  function _lockedDga(id) {
    const locked = DB.filter('dgaReadings', r => r.postCommLogId === id).some(r => !Auth.canDelete(r));
    if (locked) toast('Only the person who entered this gas sample or an administrator can change it', 'error');
    return locked;
  }

  function openEdit(id) {
    if (!Auth.canDo('addTestRecord')) { toast('Not permitted', 'error'); return; }
    if (_lockedDga(id)) return;
    const rec = PCL.find(id);
    if (!rec) return;
    Modal.open('Edit Post-Commissioning Entry', _formHtml(rec.transformerId, rec), 'lg');
    _onTypeChange(rec.logType);

    const body = document.getElementById('modal-body');
    const btn = document.createElement('div');
    btn.style.cssText = 'margin-top:1.5rem;display:flex;gap:.75rem;justify-content:flex-end';
    btn.innerHTML = `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
      ${Auth.canDelete(rec) ? `<button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewPostCommissioningLog.confirmDelete('${id}','${rec.transformerId}')`}">Delete</button>` : ''}
      <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPostCommissioningLog._save('${id}')`}">Update</button>`;
    body.appendChild(btn);
  }

  function confirmDelete(id, tid) {
    if (Auth.refuseDelete(PCL.find(id)) || _lockedDga(id)) return;
    Modal.confirmDanger('Delete Entry', 'Delete this log entry? This cannot be undone.', () => _doDelete(id, tid));
  }

  function _doDelete(id, tid) {
    DB.filter('dgaReadings', r => r.postCommLogId === id).forEach(r => DB.delete('dgaReadings', r.id));
    PCL.remove(id);
    toast('Entry deleted', 'success');
    render(tid);
  }

  function _v(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function _n(id) { const v = _v(id); return v === '' ? null : Number(v); }
  function _updateTdcg() {
    const el = document.getElementById('pcl-dga-tdcg');
    if (el) el.value = ['pcl-dga-h2','pcl-dga-ch4','pcl-dga-c2h6','pcl-dga-c2h4','pcl-dga-c2h2','pcl-dga-co']
      .reduce((sum, id) => sum + (_n(id) || 0), 0);
  }

  function _save(editId) {
    if (!Auth.canDo('addTestRecord') || (editId && _lockedDga(editId))) return;
    if (editId && Auth.refuseDelete(PCL.find(editId))) return;
    const tx   = _v('pcl-tx');
    const type = _v('pcl-type');
    const dt   = _v('pcl-dt');
    if (!tx || !type || !dt) { toast('Transformer, type and date/time are required', 'error'); return; }
    const isLd = type === 'LOADING_EVENT';
    if (isLd) {
      const pf = _n('pcl-ld-pf'), mva = _n('pcl-ld-mva'), mw = _n('pcl-ld-mw'), hrs = _n('pcl-ld-hrs');
      if ([pf, mva, mw, hrs].some(x => x != null && Number.isNaN(x))) { toast('Loading values must be valid numbers', 'error'); return; }
      if (pf != null && (pf < 0 || pf > 1)) { toast('Power factor must be between 0 and 1', 'error'); return; }
      if ((mva != null && mva < 0) || (mw != null && mw < 0) || (hrs != null && hrs < 0)) { toast('Load and hours values cannot be negative', 'error'); return; }
      if (hrs != null && hrs < 24 && !window.confirm('Transformer should be energised for at least 24 hours before loading. Save anyway?')) return;
    }

    const oil = _n('pcl-oil-temp'), winding = _n('pcl-wdg-temp'), ambient = _n('pcl-amb-temp');
    const loadPct = _n('pcl-load-pct');
    if (type === 'OTI_WTI_READING') {
      const mva = _n('pcl-load-mva');
      if ([oil, winding, ambient, loadPct, mva].some(v => v != null && !Number.isFinite(v)) ||
          (loadPct != null && (loadPct < 0 || loadPct > 150)) || (mva ?? 0) < 0) {
        toast('Enter valid temperature and load values', 'error'); return;
      }
      if ((winding != null && oil != null && winding < oil) ||
          (oil != null && ambient != null && oil < ambient - 5)) {
        if (!window.confirm('Temperatures are inconsistent. Save this reading anyway?')) return;
      }
    }
    if (type === 'COMMISSIONING_EVENT') {
      const voltage = _n('pcl-ce-voltage'), inrush = _n('pcl-ce-inrush'), tap = _n('pcl-ce-tap');
      if ([voltage, inrush].some(v => v != null && (!Number.isFinite(v) || v < 0)) ||
          (tap != null && !Number.isInteger(tap))) {
        toast('Enter non-negative voltage and inrush and an integer tap position', 'error'); return;
      }
    }
    const data = {
      transformerId:             tx,
      logType:                   type,
      logDateTime:               dt,
      recordedBy:                _v('pcl-by'),
      status:                    _v('pcl-status') || 'PENDING',
      // Commissioning event
      energisationSubResult: type === 'COMMISSIONING_EVENT' ? _v('pcl-ce-result') || null : null,
      energisationResult: type === 'COMMISSIONING_EVENT' ? _v('pcl-ce-result') || 'PENDING' : null,
      energisationTapPosition: type === 'COMMISSIONING_EVENT' ? _n('pcl-ce-tap') : null,
      inrushCurrentRatio: type === 'COMMISSIONING_EVENT' ? _n('pcl-ce-inrush') : null,
      loadPct: type === 'OTI_WTI_READING' ? loadPct : null,
      chargingVoltageKv:         _n('pcl-ce-voltage'),
      energizationMode:          _v('pcl-ce-mode') || null,
      customerWitness:           _v('pcl-ce-witness'),
      oemRepresentative:         _v('pcl-ce-oem'),
      noiseStatus:               _v(type === 'NOISE_CHECK' ? 'pcl-noise-check' : 'pcl-noise') || null,
      minEnergizedHrsBeforeLoading: _n('pcl-ce-min-hrs'),
      // Temperature
      oilTempC:                  _n(isLd ? 'pcl-ld-oti' : 'pcl-oil-temp'),
      windingTempC:              _n(isLd ? 'pcl-ld-wti' : 'pcl-wdg-temp'),
      ambientTempC:              _n(isLd ? 'pcl-ld-amb' : 'pcl-amb-temp'),
      loadMVA:                   _n(isLd ? 'pcl-ld-mva' : 'pcl-load-mva'),
      loadMW:                    _n(isLd ? 'pcl-ld-mw' : 'pcl-load-mw'),
      readingInterval:           _v('pcl-temp-interval') || null,
      // Loading
      powerFactor:               _n('pcl-ld-pf'),
      hoursEnergizedBeforeLoading: _n('pcl-ld-hrs'),
      // DGA
      dgaInterval:               _v('pcl-dga-interval') || null,
      dgaSampleLocation:         _v('pcl-dga-loc') || null,
      dgaBdv:                    _n('pcl-dga-bdv'),
      dgaPpm:                    _n('pcl-dga-ppm'),
      dgaOilTempC:               _n('pcl-dga-oiltemp'),
      dgaH2:                     _n('pcl-dga-h2'),
      dgaCH4:                    _n('pcl-dga-ch4'),
      dgaC2H6:                   _n('pcl-dga-c2h6'),
      dgaC2H4:                   _n('pcl-dga-c2h4'),
      dgaC2H2:                   _n('pcl-dga-c2h2'),
      dgaCO:                     _n('pcl-dga-co'),
      dgaCO2:                    _n('pcl-dga-co2'),
      dgaTDCG:                   ['pcl-dga-h2','pcl-dga-ch4','pcl-dga-c2h6','pcl-dga-c2h4','pcl-dga-c2h2','pcl-dga-co'].reduce((sum, id) => sum + (_n(id) || 0), 0),
      dgaLabName:                _v('pcl-dga-lab'),
      dgaLabReportNo:            _v('pcl-dga-report-no'),
      dgaOemReview:              _v('pcl-dga-review') || null,
      // Warranty
      warrantyMonths:            _n('pcl-wm-months'),
      warrantyStartDate:         _v('pcl-wm-start') || null,
      warrantyExpiryDate:        _v('pcl-wm-expiry') || null,
      nextInspectionDue:         _v('pcl-wm-next-insp') || null,
      // General
      notes:                     _v('pcl-notes'),
    };

    if (type === 'DGA_SAMPLE') {
      const gases = ['dgaH2','dgaCH4','dgaC2H6','dgaC2H4','dgaC2H2','dgaCO','dgaCO2'];
      if (gases.some(key => data[key] == null || !Number.isFinite(data[key]) || data[key] < 0)) {
        toast('Enter valid non-negative gas readings', 'error'); return;
      }
    }
    if (type === 'WARRANTY_MILESTONE') {
      data.warrantyExpiryDate = _warrantyDate(data.warrantyStartDate, data.warrantyMonths);
    }
    if (editId && Auth.refuseMove(PCL.find(editId), tx)) return;
    if (editId) {
      PCL.update(editId, data);
      toast('Entry updated', 'success');
    } else {
      const saved = PCL.create(data);
      editId = saved.id;
      toast('Entry saved', 'success');
    }
    const linked = DB.filter('dgaReadings', r => r.postCommLogId === editId);
    if (type === 'DGA_SAMPLE') {
      const reading = { postCommLogId: editId, transformerId: tx, sampledAt: new Date(dt).toISOString(),
        h2: data.dgaH2, ch4: data.dgaCH4, c2h6: data.dgaC2H6, c2h4: data.dgaC2H4,
        c2h2: data.dgaC2H2, co: data.dgaCO, co2: data.dgaCO2, tdcg: data.dgaTDCG,
        oilTempC: data.dgaOilTempC, lab: data.dgaLabName, labReportNo: data.dgaLabReportNo };
      if (linked.length) DB.update('dgaReadings', linked[0].id, reading);
      else DGAReadings.create(reading, Auth.currentUser().id);
    } else linked.forEach(r => DB.delete('dgaReadings', r.id));
    Modal.close();
    render(tx);
  }

  return {
    render,
    openAdd,
    openEdit,
    confirmDelete,
    _doDelete,
    _onTypeChange,
    _updateTdcg,
    _save,
    _warrantyDate,
  };
})();
