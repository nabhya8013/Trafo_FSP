/**
 * views/dispatchdata.js — Factory Dispatch Data
 *
 * Captures transformer condition data recorded at the factory before dispatch:
 *   • Shock recorder (3-axis g-values) serial number and pre-dispatch reading
 *   • Factory test dates and dispatch reference
 *   • CFT (Cold-Frequency Test) Insulation Resistance readings with timestamps
 *   • Dry-air dew point and positive pressure at dispatch
 *   • Loading date/time and dispatch clearance
 *
 * DB table: factoryDispatchData
 * Write: ADMIN, SERVICE_MANAGER, QA_INSPECTOR
 * Read:  All other authenticated roles
 */

const ViewDispatchData = globalThis.ViewDispatchData = (() => {

  /* ─────────────────────────────────────────────────────────────────────
   * Domain helpers
   * ───────────────────────────────────────────────────────────────────── */
  const FDD = {
    all()          { return DB.all('factoryDispatchData').sort((a,b) => (b.dispatchDate||b.createdAt||'').localeCompare(a.dispatchDate||a.createdAt||'')); },
    find(id)       { return DB.find('factoryDispatchData', id); },
    forTx(tid)     { return FDD.all().filter(r => r.transformerId === tid); },
    latest(tid)    { return FDD.forTx(tid)[0] || null; },
    create(d, uid) {
      const r = DB.insert('factoryDispatchData', d);
      DB.audit(uid, 'FactoryDispatchData', r.id, 'CREATE', null, r);
      return r;
    },
    update(id, d, uid) {
      const prev = DB.find('factoryDispatchData', id);
      const r = DB.update('factoryDispatchData', id, d);
      DB.audit(uid, 'FactoryDispatchData', id, 'UPDATE', prev, r);
      return r;
    },
    remove(id, uid) {
      const prev = DB.find('factoryDispatchData', id);
      DB.audit(uid, 'FactoryDispatchData', id, 'DELETE', prev, null);
      return DB.delete('factoryDispatchData', id);
    },
  };

  function _canWrite() { return Auth.canDo('manageDispatchData'); }

  function _toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }

  /* ─────────────────────────────────────────────────────────────────────
   * Page render
   * ───────────────────────────────────────────────────────────────────── */
  function render(preselectedTid) {
    setBreadcrumb([{ label: 'Factory Dispatch Data' }]);

    const transformers = Transformers.all();
    const me = Auth.currentUser();
    const selTid = preselectedTid || '';

    const txOptions = transformers.map(t =>
      `<option value="${t.id}" ${t.id === selTid ? 'selected' : ''}>${t.tagNumber} — ${t.serialNumber}</option>`
    ).join('');

    const records = selTid ? FDD.forTx(selTid) : FDD.all();

    const rows = records.length === 0
      ? `<tr><td class="csp-style-1e0cbbedb5" colspan="8">No dispatch records yet${selTid ? ' for this transformer' : ''}</td></tr>`
      : records.map(r => {
          const shockOk = _assessShock(r);
          const irOk    = _assessIR(r);
          const dptOk   = r.dryAirDewPointC !== null && r.dryAirDewPointC <= -25;
          const presOk  = r.dryAirPressureKpa !== null && r.dryAirPressureKpa > 0;
          return `
          <tr>
            <td>${Transformers.find(r.transformerId)?.tagNumber || '—'}</td>
            <td><span class="badge badge-outline csp-style-652db75ef3">${r.dispatchRefNo || '—'}</span></td>
            <td>${fmtDate(r.dispatchDate)}</td>
            <td>
              ${r.shockRecorderSerial || '—'}
              ${r.shockRecorderSerial ? `
                <div class="csp-style-4596ca69e8">
                  X:${r.shockMaxGX??'—'}g Y:${r.shockMaxGY??'—'}g Z:${r.shockMaxGZ??'—'}g
                  <span class="badge ${shockOk ? 'badge-success' : 'badge-danger'} csp-style-33b583b65a">${shockOk ? 'OK' : 'EXCEEDED'}</span>
                </div>` : ''}
            </td>
            <td class="csp-style-0da13144de">
              HV-E: <strong>${r.cftIrHvE ?? '—'}</strong> GΩ&nbsp;
              LV-E: <strong>${r.cftIrLvE ?? '—'}</strong> GΩ&nbsp;
              HV-LV: <strong>${r.cftIrHvLv ?? '—'}</strong> GΩ
              <span class="badge ${irOk ? 'badge-success' : 'badge-danger'} csp-style-33b583b65a">${irOk ? 'OK' : 'CHECK'}</span>
            </td>
            <td class="csp-style-0da13144de">
              DP: <strong>${r.dryAirDewPointC ?? '—'}°C</strong>&nbsp;
              <span class="badge ${dptOk ? 'badge-success' : 'badge-warning'} csp-style-7171988908">${dptOk ? '≤−25°C' : 'CHECK'}</span><br>
              Press: <strong>${r.dryAirPressureKpa ?? '—'} kPa</strong>
              <span class="badge ${presOk ? 'badge-success' : 'badge-warning'} csp-style-7171988908">${presOk ? '+ve' : 'CHECK'}</span>
            </td>
            <td>${fmtDateTime(r.loadingDatetime)}</td>
            <td>
              <button class="btn btn-xs btn-outline" data-csp-onclick="${sealDelegatedAction`ViewDispatchData.openView('${r.id}')`}">👁 View</button>
              ${_canWrite() ? `
              <button class="btn btn-xs btn-outline csp-style-33b583b65a" data-csp-onclick="${sealDelegatedAction`ViewDispatchData.openEdit('${r.id}')`}">✏️ Edit</button>
              ${Auth.canDelete(r) ? `<button class="btn btn-xs btn-danger csp-style-33b583b65a" data-csp-onclick="${sealDelegatedAction`ViewDispatchData.confirmDelete('${r.id}')`}">🗑</button>` : ''}` : ''}
            </td>
          </tr>`;
        }).join('');

    const stats = _calcStats(records);

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Factory Dispatch Data</h2>
          <p class="page-sub">Pre-dispatch factory condition record — shock recorder, CFT IR, dry-air pressure</p>
        </div>
        ${_canWrite() ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewDispatchData.openAdd()`}">+ Add Record</button>` : ''}
      </div>

      <!-- Transformer selector -->
      <div class="card csp-style-e2514b8160">
        <label class="csp-style-10bea40749">Transformer</label>
        <select class="csp-style-de4134619c" data-csp-onchange="${sealDelegatedAction`Router.navigate('/dispatchdata/' + this.value)`}" aria-label="Transformer">
          <option value="" ${!selTid ? 'selected' : ''}>— All Transformers —</option>
          ${txOptions}
        </select>
      </div>

      <!-- Summary stats (if transformer selected) -->
      ${selTid && records.length > 0 ? `
      <div class="csp-style-d7739b277a">
        <div class="card kpi-card">
          <div class="kpi-label">Dispatch Records</div>
          <div class="kpi-value">${records.length}</div>
        </div>
        <div class="card kpi-card">
          <div class="kpi-label">Shock Status</div>
          <div class="kpi-value" data-csp-style="color:${stats.shockFail > 0 ? 'var(--color-danger)' : 'var(--color-success)'}">${stats.shockFail > 0 ? stats.shockFail + ' EXCEEDED' : 'ALL OK'}</div>
        </div>
        <div class="card kpi-card">
          <div class="kpi-label">Latest Dew Point</div>
          <div class="kpi-value" data-csp-style="color:${stats.latestDPOk ? 'var(--color-success)' : 'var(--color-warning)'}">${stats.latestDP !== null ? stats.latestDP + '°C' : '—'}</div>
        </div>
        <div class="card kpi-card">
          <div class="kpi-label">Latest Pressure</div>
          <div class="kpi-value" data-csp-style="color:${stats.latestPresOk ? 'var(--color-success)' : 'var(--color-warning)'}">${stats.latestPres !== null ? stats.latestPres + ' kPa' : '—'}</div>
        </div>
      </div>` : ''}

      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Transformer</th>
            <th>Dispatch Ref</th>
            <th>Dispatch Date</th>
            <th>Shock Recorder</th>
            <th>CFT IR Values</th>
            <th>Dry-Air Condition</th>
            <th>Loading Date/Time</th>
            <th>Actions</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `);
  }

  /* ─────────────────────────────────────────────────────────────────────
   * Stats helpers
   * ───────────────────────────────────────────────────────────────────── */
  function _assessShock(r) {
    const lim = parseFloat(r.shockAlarmLimitG);
    const limit = (isFinite(lim) && lim > 0) ? lim : 3.0; // g — CIGRE default
    const x = parseFloat(r.shockMaxGX) || 0;
    const y = parseFloat(r.shockMaxGY) || 0;
    const z = parseFloat(r.shockMaxGZ) || 0;
    return x <= limit && y <= limit && z <= limit;
  }

  function _assessIR(r) {
    const minIR = 1.0; // GΩ minimum at factory (cold)
    return (r.cftIrHvE ?? 0) >= minIR && (r.cftIrLvE ?? 0) >= minIR;
  }

  function _calcStats(records) {
    const shockFail = records.filter(r => !_assessShock(r)).length;
    const latest = records[0];
    const latestDP  = latest?.dryAirDewPointC ?? null;
    const latestPres = latest?.dryAirPressureKpa ?? null;
    return {
      shockFail,
      latestDP, latestDPOk: latestDP !== null && latestDP <= -25,
      latestPres, latestPresOk: latestPres !== null && latestPres > 0,
    };
  }

  /* ─────────────────────────────────────────────────────────────────────
   * Add modal
   * ───────────────────────────────────────────────────────────────────── */
  function openAdd() {
    if (!_canWrite()) { toast('No permission to add dispatch records.', 'error'); return; }
    const transformers = Transformers.all();
    Modal.open('Add Factory Dispatch Record', _buildForm(null, transformers), 'lg');
  }

  function openEdit(id) {
    if (!_canWrite()) { toast('No permission to edit.', 'error'); return; }
    const r = FDD.find(id);
    if (!r) { toast('Record not found.', 'error'); return; }
    const transformers = Transformers.all();
    Modal.open('Edit Factory Dispatch Record', _buildForm(r, transformers), 'lg');
  }

  function openView(id) {
    const r = FDD.find(id);
    if (!r) { toast('Record not found.', 'error'); return; }
    const tx = Transformers.find(r.transformerId);
    Modal.open(`Dispatch Record — ${tx?.tagNumber ?? 'Unknown'}`, _buildViewModal(r, tx));
  }

  function _buildViewModal(r, tx) {
    const shockOk = _assessShock(r);
    const irOk    = _assessIR(r);
    const field = (label, value, highlight) =>
      `<div class="csp-style-6d0f650d2b">
        <span class="csp-style-d8a858d94f">${label}</span>
        <span data-csp-style="font-size:.78rem;font-weight:500;color:${highlight || 'var(--gray-800)'}">${value || '—'}</span>
      </div>`;
    return `
      <div class="csp-style-a7ef6ffcc7">
        <div class="card csp-style-b6471a1c41">
          <div class="csp-style-6f0b64b9da">Dispatch Details</div>
          ${field('Transformer', tx ? `${tx.tagNumber} — ${tx.serialNumber}` : 'Unknown')}
          ${field('Dispatch Ref No.', r.dispatchRefNo)}
          ${field('Dispatch Date', fmtDate(r.dispatchDate))}
          ${field('Loading Date/Time', fmtDateTime(r.loadingDatetime))}
          ${field('Dispatched By', r.dispatchedBy)}
          ${field('Notes', r.notes)}
        </div>

        <div class="card csp-style-b6471a1c41">
          <div class="csp-style-6f0b64b9da">Shock Recorder</div>
          ${field('Serial Number', r.shockRecorderSerial)}
          ${field('Max G — X-axis', r.shockMaxGX !== null ? r.shockMaxGX + ' g' : null)}
          ${field('Max G — Y-axis', r.shockMaxGY !== null ? r.shockMaxGY + ' g' : null)}
          ${field('Max G — Z-axis', r.shockMaxGZ !== null ? r.shockMaxGZ + ' g' : null)}
          ${field('Alarm Limit', (r.shockAlarmLimitG ?? 3.0) + ' g')}
          ${field('Overall Assessment', shockOk ? 'ACCEPTABLE ✅' : 'EXCEEDED — INVESTIGATE ❌',
            shockOk ? 'var(--color-success)' : 'var(--color-danger)')}
        </div>

        <div class="card csp-style-b6471a1c41">
          <div class="csp-style-6f0b64b9da">CFT Insulation Resistance (Factory Cold)</div>
          ${field('HV to Earth (GΩ)', r.cftIrHvE !== null ? r.cftIrHvE + ' GΩ' : null)}
          ${field('LV to Earth (GΩ)', r.cftIrLvE !== null ? r.cftIrLvE + ' GΩ' : null)}
          ${field('HV to LV (GΩ)', r.cftIrHvLv !== null ? r.cftIrHvLv + ' GΩ' : null)}
          ${field('Test Voltage', r.cftTestVoltageKv ? r.cftTestVoltageKv + ' kV' : null)}
          ${field('Test Duration', r.cftTestDurationSec ? r.cftTestDurationSec + ' s' : null)}
          ${field('Test Date/Time', fmtDateTime(r.cftTestDatetime))}
          ${field('Overall Assessment', irOk ? 'ACCEPTABLE ✅' : 'CHECK REQUIRED ❌',
            irOk ? 'var(--color-success)' : 'var(--color-danger)')}
        </div>

        <div class="card csp-style-ea111ff5eb">
          <div class="csp-style-6f0b64b9da">Dry Air / Nitrogen Blanket at Dispatch</div>
          ${field('Dew Point (°C)', r.dryAirDewPointC !== null ? r.dryAirDewPointC + ' °C' : null,
            r.dryAirDewPointC !== null ? (r.dryAirDewPointC <= -25 ? 'var(--color-success)' : 'var(--color-warning)') : null)}
          ${field('Acceptance Criterion', '≤ −25 °C')}
          ${field('Positive Pressure (kPa)', r.dryAirPressureKpa !== null ? r.dryAirPressureKpa + ' kPa' : null,
            r.dryAirPressureKpa !== null ? (r.dryAirPressureKpa > 0 ? 'var(--color-success)' : 'var(--color-danger)') : null)}
          ${field('Medium', r.dryAirMedium || 'Dry Air')}
        </div>
      </div>
      <div class="csp-style-9739fc5457">
        <button class="btn btn-ghost" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Close</button>
      </div>`;
  }

  function _buildForm(r, transformers) {
    const isEdit = !!r;
    return `
      <form id="fdd-form" data-csp-onsubmit="${sealDelegatedAction`event.preventDefault(); ViewDispatchData.save()`}">
        <div class="csp-style-a0e5339fa7">
          <!-- Transformer & Dispatch Info -->
          <div class="form-group csp-style-068a8ddc17">
            <label for="fdd-tx" class="form-label">Transformer *</label>
            <select id="fdd-tx" class="form-control" required>
              <option value="">— Select Transformer —</option>
              ${transformers.map(t => `<option value="${t.id}" ${r?.transformerId === t.id ? 'selected' : ''}>${t.tagNumber} — ${t.serialNumber} (${t.make||'—'})</option>`).join('')}
            </select>
          </div>

          <div class="form-group">
            <label for="fdd-refno" class="form-label">Dispatch Ref. No. *</label>
            <input id="fdd-refno" class="form-control" type="text" placeholder="e.g. ABB-DISP-2025-001" required value="${esc(r?.dispatchRefNo || '')}">
          </div>
          <div class="form-group">
            <label for="fdd-dispdate" class="form-label">Dispatch Date *</label>
            <input id="fdd-dispdate" class="form-control" type="date" required value="${(r?.dispatchDate||'').slice(0,10)}">
          </div>
          <div class="form-group">
            <label for="fdd-loaddt" class="form-label">Loading Date/Time</label>
            <input id="fdd-loaddt" class="form-control" type="datetime-local" value="${_toLocalInput(r?.loadingDatetime)}">
          </div>
          <div class="form-group">
            <label for="fdd-by" class="form-label">Dispatched By (Name)</label>
            <input id="fdd-by" class="form-control" type="text" value="${esc(r?.dispatchedBy || '')}">
          </div>
          <div class="form-group">
            <label for="fdd-factory-sr">Factory Serial No.</label>
            <input id="fdd-factory-sr" value="${esc(r?.factorySerialNo || '')}">
          </div>
          <div class="form-group">
            <label for="fdd-dispdt">Dispatch Date &amp; Time</label>
            <input id="fdd-dispdt" type="datetime-local" value="${_toLocalInput(r?.dispatchDatetime)}">
          </div>
          <div class="form-group">
            <label for="fdd-group" class="form-label">Consignment / Group Ref.</label>
            <input id="fdd-group" class="form-control" type="text" placeholder="Links multiple equipment — same customer / site / project"
                   value="${esc(r?.consignmentGroup || '')}">
          </div>
        </div>

        <!-- Transportation (R1 review, Section 02) -->
        <div class="card csp-style-e0e4d994e7">
          <div class="csp-style-4dbd1137f9">🚚 Transportation</div>
          <div class="csp-style-a0e5339fa7">
            <div class="form-group">
              <label for="fdd-transport-type" class="form-label">Type of Transportation</label>
              <select id="fdd-transport-type" class="form-control" data-csp-onchange="${sealDelegatedAction`ViewDispatchData.toggleMultimodal()`}">
                <option value="SINGLE_MODE" ${(r?.transportType||'SINGLE_MODE')==='SINGLE_MODE'?'selected':''}>Single Mode (Road Direct)</option>
                <option value="MULTI_MODAL" ${r?.transportType==='MULTI_MODAL'?'selected':''}>Multi Modal</option>
              </select>
            </div>
            <div class="form-group" data-multimodal data-csp-style="${(r?.transportType==='MULTI_MODAL')?'':'display:none'}">
              <label for="fdd-mode-chain" class="form-label">Mode Chain</label>
              <select id="fdd-mode-chain" class="form-control">
                <option value="">— Select —</option>
                <option ${r?.modeChain==='Road → Sea → Road → Destination'?'selected':''}>Road → Sea → Road → Destination</option>
                <option ${r?.modeChain==='Road → Sea → Rail → Road → Destination'?'selected':''}>Road → Sea → Rail → Road → Destination</option>
                <option ${r?.modeChain==='Road → Air → Road → Destination'?'selected':''}>Road → Air → Road → Destination</option>
                <option ${r?.modeChain==='Other'?'selected':''}>Other</option>
              </select>
            </div>
            <div class="form-group" data-multimodal data-csp-style="${(r?.transportType==='MULTI_MODAL')?'':'display:none'}">
              <label for="fdd-sr-locs" class="form-label">No. of Shock Recorder Reading Locations</label>
              <input id="fdd-sr-locs" class="form-control" type="number" min="1" value="${r?.shockReadingLocations??''}">
            </div>
            <div class="form-group" data-multimodal data-csp-style="${(r?.transportType==='MULTI_MODAL')?'':'display:none'}">
              <label for="fdd-sfra-locs" class="form-label">No. of SFRA Reading Locations</label>
              <input id="fdd-sfra-locs" class="form-control" type="number" min="1" value="${r?.sfraReadingLocations??''}">
            </div>
          </div>
          <p data-multimodal data-csp-style="font-size:.72rem;color:var(--gray-500);margin:.25rem 0 0;${(r?.transportType==='MULTI_MODAL')?'':'display:none'}">
            Multi-modal handling requires shock recorder readings and an SFRA test at every mode-shift location —
            record pressure, dew point and humidity with date &amp; time at each.
          </p>
        </div>

        <!-- Shock Recorder -->
        <div class="card csp-style-e0e4d994e7">
          <div class="csp-style-4dbd1137f9">📦 Shock Recorder</div>
          <div class="csp-style-bcf68710ad">
            <div class="form-group csp-style-5b966c1555">
              <label for="fdd-sr-serial" class="form-label">Serial Number</label>
              <input id="fdd-sr-serial" class="form-control" type="text" placeholder="e.g. SR-2025-0041" value="${esc(r?.shockRecorderSerial || '')}">
            </div>
            <div class="form-group csp-style-17e016f04a">
              <label for="fdd-sr-start" class="form-label">Recorder Start Date &amp; Time</label>
              <input id="fdd-sr-start" class="form-control" type="datetime-local" value="${_toLocalInput(r?.shockRecorderStart)}">
            </div>
            <div class="form-group">
              <label for="fdd-sr-gx" class="form-label">Max G — X axis</label>
              <input id="fdd-sr-gx" class="form-control" type="number" min="0" step="0.01" placeholder="g" value="${r?.shockMaxGX??''}">
            </div>
            <div class="form-group">
              <label for="fdd-sr-gy" class="form-label">Max G — Y axis</label>
              <input id="fdd-sr-gy" class="form-control" type="number" min="0" step="0.01" placeholder="g" value="${r?.shockMaxGY??''}">
            </div>
            <div class="form-group">
              <label for="fdd-sr-gz" class="form-label">Max G — Z axis</label>
              <input id="fdd-sr-gz" class="form-control" type="number" min="0" step="0.01" placeholder="g" value="${r?.shockMaxGZ??''}">
            </div>
            <div class="form-group">
              <label for="fdd-sr-limit" class="form-label">Alarm Limit (g)</label>
              <input id="fdd-sr-limit" class="form-control" type="number" min="0.5" max="10" step="0.1" value="${r?.shockAlarmLimitG ?? 3.0}">
            </div>
          </div>
          <p class="csp-style-e5f5900bfd">CIGRE TB 722 recommended limit: 3.0 g. Values above limit require engineering review.</p>
        </div>

        <!-- CFT IR Values -->
        <div class="card csp-style-e0e4d994e7">
          <div class="csp-style-4dbd1137f9">⚡ CFT Insulation Resistance (Factory Cold)</div>
          <div class="csp-style-d151051492">
            <div class="form-group">
              <label for="fdd-dp-date">Dew Point Measurement Date</label>
              <input id="fdd-dp-date" type="date" value="${(r?.dewPointMeasurementDate || '').slice(0,10)}">
            </div>
            <div class="form-group">
              <label for="fdd-ir-hve" class="form-label">HV to Earth (GΩ)</label>
              <input id="fdd-ir-hve" class="form-control" type="number" step="0.01" placeholder="GΩ" value="${r?.cftIrHvE??''}">
            </div>
            <div class="form-group">
              <label for="fdd-ir-lve" class="form-label">LV to Earth (GΩ)</label>
              <input id="fdd-ir-lve" class="form-control" type="number" step="0.01" placeholder="GΩ" value="${r?.cftIrLvE??''}">
            </div>
            <div class="form-group">
              <label for="fdd-ir-hvlv" class="form-label">HV to LV (GΩ)</label>
              <input id="fdd-ir-hvlv" class="form-control" type="number" step="0.01" placeholder="GΩ" value="${r?.cftIrHvLv??''}">
            </div>
            <div class="form-group">
              <label for="fdd-ir-kv" class="form-label">Test Voltage (kV)</label>
              <input id="fdd-ir-kv" class="form-control" type="number" step="0.1" value="${r?.cftTestVoltageKv??5}">
            </div>
            <div class="form-group">
              <label for="fdd-ir-dur" class="form-label">Duration (seconds)</label>
              <input id="fdd-ir-dur" class="form-control" type="number" value="${r?.cftTestDurationSec??60}">
            </div>
            <div class="form-group">
              <label for="fdd-ir-dt" class="form-label">Test Date/Time</label>
              <input id="fdd-ir-dt" class="form-control" type="datetime-local" value="${_toLocalInput(r?.cftTestDatetime)}">
            </div>
          </div>
        </div>

        <!-- Dry Air -->
        <div class="card csp-style-e0e4d994e7">
          <div class="csp-style-4dbd1137f9">💨 Dry Air / N₂ Condition at Dispatch</div>
          <div class="csp-style-d151051492">
            <div class="form-group">
              <label for="fdd-dp" class="form-label">Dew Point (°C)</label>
              <input id="fdd-dp" class="form-control" type="number" step="0.1" placeholder="e.g. -35" value="${r?.dryAirDewPointC??''}">
              <span class="csp-style-f905b54c54">Criterion: ≤ −25 °C</span>
            </div>
            <div class="form-group">
              <label for="fdd-pres" class="form-label">Internal Pressure (PSI)</label>
              <input id="fdd-pres" class="form-control" type="number" step="any" min="0" value="${r?.internalPressurePsi ?? (r?.dryAirPressureKpa != null ? Number((r.dryAirPressureKpa / 6.894757293).toFixed(5)) : '')}">
              <span class="csp-style-f905b54c54">Positive pressure for a gas-filled tank</span>
            </div>
            <div class="form-group">
              <label for="fdd-medium" class="form-label">Medium</label>
              <select id="fdd-medium" class="form-control">
                <option value="DRY_AIR" ${(r?.dryAirMedium||'DRY_AIR')==='DRY_AIR'?'selected':''}>Dry Air</option>
                <option value="NITROGEN" ${r?.dryAirMedium==='NITROGEN'?'selected':''}>Nitrogen (N₂)</option>
                <option value="OIL" ${r?.dryAirMedium==='OIL'?'selected':''}>Oil (Main Tank Fill)</option>
              </select>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="form-section-title">Dispatch dimensions and quantities</div>
          <div class="form-row">
            ${[['lengthM','Length (m)'],['widthM','Width (m)'],['heightM','Height (m)'],['weightT','Weight (t)'],['oilVolumeL','Oil Volume Dispatched (L)']].map(([key,label]) => `
              <div class="form-group"><label for="fdd-${key}">${label}</label>
              <input id="fdd-${key}" type="number" min="0" step="any" value="${r?.[key] ?? ''}"></div>`).join('')}
          </div>
        </div>
        <!-- Enroute pressure readings (R1 review, Section 02) -->
        <div class="card csp-style-e0e4d994e7">
          <div class="csp-style-ae8face00b">
            <div class="csp-style-9ad44ab960">🛣️ En-route Pressure Readings (Transporter Inputs)</div>
            <button type="button" class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDispatchData.addEnrouteRow()`}">+ Add Reading</button>
          </div>
          <p class="csp-style-c5a00a3dc3">
            During transit the transporter records distance travelled per day, cumulative distance and the pressure
            gauge value as a photographic record. The photo is taken with the valve open — the valve must be closed
            again immediately after.
          </p>
          <div id="fdd-enroute-rows">
            ${(r?.enrouteReadings || []).map((er, index) => _enrouteRowHtml(er, index)).join('')}
          </div>
        </div>

        <div class="form-group">
          <label for="fdd-notes" class="form-label">Notes / Observations</label>
          <textarea id="fdd-notes" class="form-control" rows="2">${r?.notes||''}</textarea>
        </div>

        <input type="hidden" id="fdd-edit-id" value="${esc(r?.id || '')}">
        <div class="csp-style-762966ae72">
          <button type="button" class="btn btn-ghost" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save Changes' : 'Save Record'}</button>
        </div>
      </form>`;
  }

  /* R1 review: one editable en-route reading row */
  function _enrouteRowHtml(er = {}, index = -1) {
    return `
      <div class="fdd-er-row csp-style-1e51b21ef8" data-original-index="${index}">
        <input class="form-control er-dt"    type="datetime-local" title="Date & time" value="${_toLocalInput(er.datetime)}">
        <input class="form-control er-day"   type="number" step="any" min="0" placeholder="km today"      title="Distance travelled this day (km)" value="${er.distanceDayKm ?? ''}">
        <input class="form-control er-cum"   type="number" step="any" min="0" placeholder="km cumulative" title="Cumulative distance (km)"          value="${er.distanceCumKm ?? ''}">
        <input class="form-control er-press" type="number" step="any" min="0" placeholder="PSI" title="Pressure value (PSI)" value="${er.pressurePsi ?? (er.pressureKpa != null ? Number((er.pressureKpa / 6.894757293).toFixed(5)) : '')}">
        <input class="form-control er-photo" type="text" placeholder="Photo ref." title="Photographic record reference" value="${esc(er.photoRef || '')}">
        <input class="er-file" type="file" accept="image/jpeg,image/png" aria-label="Pressure reading photo">
        <button type="button" class="btn btn-ghost btn-sm" title="Remove" data-csp-onclick="${sealDelegatedAction`this.closest('.fdd-er-row').remove()`}">✕</button>
      </div>`;
  }

  function addEnrouteRow() {
    const wrap = document.getElementById('fdd-enroute-rows');
    if (wrap) wrap.insertAdjacentHTML('beforeend', _enrouteRowHtml());
  }

  function toggleMultimodal() {
    const isMulti = document.getElementById('fdd-transport-type')?.value === 'MULTI_MODAL';
    document.querySelectorAll('[data-multimodal]').forEach(el => { el.style.display = isMulti ? '' : 'none'; });
  }

  async function save() {
    if (!_canWrite()) { toast('Permission denied', 'error'); return; }
    const me = Auth.currentUser();
    if (!me) return;

    const v = val => document.getElementById(val)?.value?.trim() || null;
    const n = id  => { const v2 = parseFloat(document.getElementById(id)?.value); return isNaN(v2) ? null : v2; };

    const tid = v('fdd-tx');
    const refno = v('fdd-refno');
    const dispDate = v('fdd-dispdate');
    if (!tid || !refno || !dispDate) { toast('Transformer, Dispatch Ref No., and Dispatch Date are required.', 'error'); return; }
    if (!Transformers.find(tid)) { toast('Select an existing transformer', 'error'); return; }
    if (['fdd-sr-gx','fdd-sr-gy','fdd-sr-gz'].some(id => n(id) != null && n(id) > (n('fdd-sr-limit') ?? 3))) {
      toast('Shock exceeds the alarm threshold. Arrange an inspection.', 'warning');
    }
    if (v('fdd-transport-type') === 'MULTI_MODAL' && !v('fdd-mode-chain')) {
      toast('Select the multimodal route chain.', 'error'); return;
    }
    if (!document.getElementById('fdd-form')?.reportValidity()) return;
    const rows = [...document.querySelectorAll('#fdd-enroute-rows .fdd-er-row')];
    const original = FDD.find(v('fdd-edit-id'))?.enrouteReadings || [];
    const evidence = new Map();
    try {
      for (const row of rows) {
        const file = row.querySelector('.er-file')?.files?.[0];
        if (file && !['image/jpeg','image/png'].includes(file.type)) throw new Error('Select a JPEG or PNG photo');
        const previous = original[Number(row.dataset.originalIndex)];
        const attachment = file ? await Attachments.read(file) : null;
        evidence.set(row, attachment ? { photoData: attachment.dataUrl, filename: attachment.name } :
          { photoData: previous?.photoData || null, filename: previous?.filename || null });
      }
    } catch (error) { toast(error.message || 'Unable to read photo', 'error'); return; }

    const data = {
      transformerId:      tid,
      dispatchRefNo:      refno,
      dispatchDate:       dispDate ? new Date(dispDate).toISOString() : null,
      loadingDatetime:    v('fdd-loaddt') ? new Date(v('fdd-loaddt')).toISOString() : null,
      dispatchedBy:       v('fdd-by'),
      factorySerialNo:     v('fdd-factory-sr'),
      dispatchDatetime:    v('fdd-dispdt') || null,
      dewPointMeasurementDate: v('fdd-dp-date'),
      internalPressurePsi: n('fdd-pres'),
      lengthM: n('fdd-lengthM'), widthM: n('fdd-widthM'), heightM: n('fdd-heightM'),
      weightT: n('fdd-weightT'), oilVolumeL: n('fdd-oilVolumeL'),
      consignmentGroup:   v('fdd-group'),
      // Transportation (R1 review)
      transportType:        v('fdd-transport-type') || 'SINGLE_MODE',
      modeChain:            v('fdd-mode-chain'),
      shockReadingLocations: n('fdd-sr-locs'),
      sfraReadingLocations:  n('fdd-sfra-locs'),
      // En-route pressure readings (R1 review)
      enrouteReadings: rows.map(row => {
        const num = sel => { const x = parseFloat(row.querySelector(sel).value); return isNaN(x) ? null : x; };
        return {
          ...evidence.get(row),
          datetime:      row.querySelector('.er-dt').value ? new Date(row.querySelector('.er-dt').value).toISOString() : null,
          distanceDayKm: num('.er-day'),
          distanceCumKm: num('.er-cum'),
          pressurePsi:   num('.er-press'),
          pressureKpa:   num('.er-press') == null ? null : num('.er-press') * 6.894757293,
          photoRef:      row.querySelector('.er-photo').value.trim() || null,
        };
      }).filter(er => er.datetime || er.distanceDayKm !== null || er.distanceCumKm !== null || er.pressureKpa !== null || er.photoRef || er.photoData),
      // Shock recorder
      shockRecorderSerial: v('fdd-sr-serial'),
      shockRecorderStart:  v('fdd-sr-start') ? new Date(v('fdd-sr-start')).toISOString() : null,
      shockMaxGX:          n('fdd-sr-gx'),
      shockMaxGY:          n('fdd-sr-gy'),
      shockMaxGZ:          n('fdd-sr-gz'),
      shockAlarmLimitG:    n('fdd-sr-limit') ?? 3.0,
      // CFT IR
      cftIrHvE:           n('fdd-ir-hve'),
      cftIrLvE:           n('fdd-ir-lve'),
      cftIrHvLv:          n('fdd-ir-hvlv'),
      cftTestVoltageKv:   n('fdd-ir-kv'),
      cftTestDurationSec: n('fdd-ir-dur'),
      cftTestDatetime:    v('fdd-ir-dt') ? new Date(v('fdd-ir-dt')).toISOString() : null,
      // Dry air
      dryAirDewPointC:    n('fdd-dp'),
      dryAirPressureKpa:  n('fdd-pres') == null ? null : n('fdd-pres') * 6.894757293,
      dryAirMedium:       v('fdd-medium') || 'DRY_AIR',
      notes:              v('fdd-notes'),
    };

    const editId = v('fdd-edit-id');
    if (editId) {
      FDD.update(editId, data, me.id);
      toast('Dispatch record updated.', 'success');
    } else {
      FDD.create(data, me.id);
      toast('Dispatch record saved.', 'success');
    }
    Modal.close();
    render(tid);
  }

  function confirmDelete(id) {
    const r = FDD.find(id);
    if (!r || Auth.refuseDelete(r)) return;
    Modal.confirmDanger(
      'Delete Dispatch Record',
      `Delete dispatch record "${r.dispatchRefNo}"? This cannot be undone.`,
      () => {
        const tid = r.transformerId;
        FDD.remove(id, Auth.currentUser()?.id);
        toast('Record deleted.', 'success');
        render(tid);
      }
    );
  }

  return { render, openAdd, openEdit, openView, save, confirmDelete, addEnrouteRow, toggleMultimodal };
})();
