/**
 * views/erectiondevicechecks.js — Erection Device IR Checks & Atmospheric Monitoring
 *
 * Covers Procedure Rev 3 — Part D & Part E:
 *   • Daily atmospheric & dew point monitoring during main tank erection
 *   • Device IR values (500 V DC) before mounting: BR, PRD, MOG, OSR, SPR, OFI, pumps, fans, NRV
 *   • Cable IR values before termination
 *   • Instrument & device contact operation checks
 *   • Pressure test record (5 PSI, with cooler bank)
 *   • Main tank erection exposure log (daily exposure in hours, dry air applied)
 *
 * Table: erectionDeviceChecks
 */

const ViewErectionDeviceChecks = globalThis.ViewErectionDeviceChecks = (() => {

  /* ── Device list for IR checks ─────────────────────────────────────── */
  const DEVICE_LIST = [
    { id: 'br',       label: 'Buchholz Relay (BR)',          hasContactOp: true,  hasMountDir: true  },
    { id: 'prd1',     label: 'PRD-1 (Pressure Relief Device)',hasContactOp: true,  hasMountDir: false },
    { id: 'prd2',     label: 'PRD-2',                         hasContactOp: true,  hasMountDir: false },
    { id: 'prd3',     label: 'PRD-3',                         hasContactOp: true,  hasMountDir: false },
    { id: 'mog_main', label: 'MOG — Main',                    hasContactOp: true,  hasMountDir: false },
    { id: 'mog_oltc', label: 'MOG — OLTC',                    hasContactOp: true,  hasMountDir: false },
    { id: 'osr1',     label: 'OSR-1',                         hasContactOp: false, hasMountDir: false },
    { id: 'osr2',     label: 'OSR-2',                         hasContactOp: false, hasMountDir: false },
    { id: 'osr3',     label: 'OSR-3',                         hasContactOp: false, hasMountDir: false },
    { id: 'spr',      label: 'SPR (Sudden Pressure Relay)',   hasContactOp: true,  hasMountDir: false },
    { id: 'ofi1',     label: 'OFI-1 (Oil Flow Indicator)',    hasContactOp: false, hasMountDir: true  },
    { id: 'ofi2',     label: 'OFI-2',                         hasContactOp: false, hasMountDir: true  },
    { id: 'ofi3',     label: 'OFI-3',                         hasContactOp: false, hasMountDir: true  },
    { id: 'ofi4',     label: 'OFI-4',                         hasContactOp: false, hasMountDir: true  },
    { id: 'pump1',    label: 'Oil Pump-1',                     hasContactOp: false, hasMountDir: true  },
    { id: 'pump2',    label: 'Oil Pump-2',                     hasContactOp: false, hasMountDir: true  },
    { id: 'pump3',    label: 'Oil Pump-3',                     hasContactOp: false, hasMountDir: true  },
    { id: 'pump4',    label: 'Oil Pump-4',                     hasContactOp: false, hasMountDir: true  },
    { id: 'nrv_ff',   label: 'NRV — Fire Fighting System',    hasContactOp: false, hasMountDir: false },
    { id: 'fans_all', label: 'Fans (all — record S/N wise)',   hasContactOp: false, hasMountDir: true  },
  ];

  /* ── Status helpers ─────────────────────────────────────────────────── */
  const PASS_FAIL = ['PENDING', 'PASS', 'FAIL', 'NA'];
  const OK_NOK    = ['PENDING', 'OK', 'NOT_OK', 'NA'];

  /* R1 review (Section 09): CT checks per IEC 61869-1/-2, IEEE C57.13/.13.1,
     IS 16227 / IS 2705, CBIP Manual. Turret / bushing / neutral CTs — count
     varies per transformer (enter No. of CTs below). */
  const CT_ITEMS = [
    // Mechanical — identification, rating, condition, mounting
    { id: 'ct_m01', label: 'M01 — Nameplate / GTP particulars match approved drawing (ratio, class, burden, Vk, Rct, cores, taps)' },
    { id: 'ct_m02', label: 'M02 — Primary / secondary terminal markings legible and per standard (P1/P2, 1S1–1S2…)' },
    { id: 'ct_m03', label: 'M03 — Polarity dots present and consistent with schematic' },
    { id: 'ct_m04', label: 'M04 — CT identification vs schematic; correct core allocated to each protection' },
    { id: 'ct_m05', label: 'M05 — No transit / handling damage to ring, terminals or insulation; clean and dry' },
    { id: 'ct_m06', label: 'M06 — Secondary terminal box and leads sound; cores ferruled per schematic' },
    { id: 'ct_m07', label: 'M07 — Core / screen earthing arranged for single-point earthing' },
    { id: 'ct_m08', label: 'M08 — Mounting, support, clearance and bore fit per manufacturer drawing' },
    { id: 'ct_m09', label: 'M09 — Terminals tightened to manufacturer torque' },
    { id: 'ct_m10', label: 'M10 — No looseness in CT assembly clamping; CTs aligned (no bushing mounting problem)' },
    // Electrical — insulation, winding, polarity, ratio, magnetization
    { id: 'ct_e01', label: 'E01 — Insulation resistance 500/1000 V: secondary-to-earth & core-to-core ≥ 100 MΩ (typ.)' },
    { id: 'ct_e02', label: 'E02 — Secondary winding DC resistance Rct per core, temperature-corrected, within tolerance' },
    { id: 'ct_e03', label: 'E03 — Polarity (flick test / CT analyzer): subtractive, P1–S1 correct' },
    { id: 'ct_e04', label: 'E04 — Turns-ratio each tap: error within accuracy class' },
    { id: 'ct_e05', label: 'E05 — Magnetization characteristic: Vk ≥ specified, Ie at Vk ≤ specified, no early saturation' },
  ];

  /* ── Domain helpers ─────────────────────────────────────────────────── */
  const EDC = {
    all()       { return DB.all('erectionDeviceChecks').sort((a,b) => (b.checkDate||b.createdAt||'').localeCompare(a.checkDate||a.createdAt||'')); },
    find(id)    { return DB.find('erectionDeviceChecks', id); },
    forTx(tid)  { return EDC.all().filter(c => c.transformerId === tid); },
    create(d)   { return DB.insert('erectionDeviceChecks', { createdById: Auth.currentUser()?.id, ...d }); },
    update(id,d){ return DB.update('erectionDeviceChecks', id, d); },
    remove(id)  { return DB.delete('erectionDeviceChecks', id); },
  };

  function _fmtDate(s) {
    if (!s) return '—';
    return new Date(s).toLocaleDateString('en-ZA', { day:'2-digit', month:'short', year:'numeric' });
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
    setBreadcrumb([{ label: 'Erection Device Checks' }]);
    const allChecks = EDC.all();

    const cards = all.map(tx => {
      const checks = allChecks.filter(c => c.transformerId === tx.id);
      const latest = checks[0];
      const devChecks = latest?.deviceChecks || {};
      const done = DEVICE_LIST.filter(d => devChecks[d.id]?.irResult === 'PASS').length;
      const pct  = DEVICE_LIST.length ? Math.round(done / DEVICE_LIST.length * 100) : 0;
      return `
        <div class="card card-hover csp-style-3b6a3a65d8" data-csp-onclick="${sealDelegatedAction`Router.navigate('/erectiondevicechecks/${tx.id}')`}">
          <div class="csp-style-4c81210574">
            <div>
              <div class="csp-style-3df874d3c0">${tx.serialNumber||'(no SN)'}</div>
              <div class="csp-style-83661f3539">${tx.tagNumber||''} · ${(tx.kvPrimary ? tx.kvPrimary + (tx.kvSecondary ? '/' + tx.kvSecondary : '') + ' kV' : '')}</div>
            </div>
            <div class="csp-style-1d6bcfa923">
              <div data-csp-style="font-size:1rem;font-weight:700;color:${pct===100?'#10b981':'#6366f1'}">${done}/${DEVICE_LIST.length}</div>
              <div class="csp-style-bc4e39aebc">devices checked</div>
            </div>
          </div>
          <div class="csp-style-f336660112">
            <div data-csp-style="height:100%;width:${pct}%;background:${pct===100?'#10b981':'#6366f1'}"></div>
          </div>
          ${latest ? `<div class="csp-style-7bb803ee7e">${checks.length} record${checks.length!==1?'s':''} · Last: ${_fmtDate(latest.checkDate)}</div>` : '<div class="csp-style-7bb803ee7e">No records yet</div>'}
        </div>`;
    }).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Erection Device Checks</h1>
          <p class="page-subtitle">Procedure Part D &amp; E — Device IR values, atmospheric monitoring &amp; pressure tests</p>
        </div>
      </div>
      <div class="csp-style-f4a166b669">
        ${cards || '<div class="alert alert-info">No transformers found.</div>'}
      </div>`;
  }

  function _renderTransformer(tx) {
    setBreadcrumb([
      { label: 'Erection Device Checks', href: '/erectiondevicechecks' },
      { label: tx.serialNumber || tx.id },
    ]);
    const checks = EDC.forTx(tx.id);

    const rows = checks.map(c => {
      const devChecks = c.deviceChecks || {};
      const passed = DEVICE_LIST.filter(d => devChecks[d.id]?.irResult === 'PASS').length;
      const failed = DEVICE_LIST.filter(d => devChecks[d.id]?.irResult === 'FAIL').length;
      const stageBadge = c.checkStage === 'PRE_COMMISSIONING'
        ? `<span class="badge badge-warning csp-style-652db75ef3">Pre-Comm Repeat</span>`
        : `<span class="badge badge-default csp-style-652db75ef3">Erection</span>`;
      const mboxOk = Object.values(c.mboxChecks||{}).filter(x=>x.result==='OK').length;
      return `
        <tr>
          <td>${_fmtDate(c.checkDate)}</td>
          <td>
            ${c.checkType === 'DEVICE_IR' ? 'Device IR' : c.checkType === 'ATMOSPHERIC' ? 'Atmospheric' : c.checkType === 'PRESSURE_TEST' ? 'Pressure Test' : 'Full Check'}
            <br>${stageBadge}
          </td>
          <td>
            ${passed ? `<span class="badge badge-success">${passed} Pass</span>` : ''}
            ${failed ? `<span class="badge badge-danger">${failed} Fail</span>` : ''}
          </td>
          <td class="csp-style-a726b01e4d">${c.ambientTempC != null ? c.ambientTempC + '°C' : '—'} · ${c.dewPointC != null ? c.dewPointC + '°C dp' : ''} · ${c.rh != null ? c.rh + '%RH' : ''}</td>
          <td class="csp-style-a726b01e4d">
            ${c.checkedBy || '—'}
            ${mboxOk > 0 ? `<br><span class="csp-style-bc4e39aebc">MBox: ${mboxOk}/${MBOX_ITEMS.length} OK</span>` : ''}
          </td>
          <td>
            <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewErectionDeviceChecks.openForm('${tx.id}','${c.id}')`}">Edit</button>
            ${Auth.canDelete(c) ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewErectionDeviceChecks.confirmDelete('${c.id}','${tx.id}')`}">Del</button>` : ''}
          </td>
        </tr>`;
    }).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${tx.serialNumber||'Transformer'} — Erection Device Checks</h1>
          <p class="page-subtitle">${tx.tagNumber||''} · ${(tx.kvPrimary ? tx.kvPrimary + (tx.kvSecondary ? '/' + tx.kvSecondary : '') + ' kV' : '')}</p>
        </div>
        <div class="csp-style-80cb878caf">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/erectiondevicechecks')`}">← All</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewErectionDeviceChecks.openForm('${tx.id}')`}">+ New Check</button>
        </div>
      </div>
      <div class="card csp-style-a632715a5f">
        <table class="data-table">
          <thead><tr><th>Date</th><th>Type</th><th>IR Results</th><th>Conditions</th><th>Checked By</th><th></th></tr></thead>
          <tbody>${rows || '<tr><td class="csp-style-4d9d7cc0a0" colspan="6">No checks yet</td></tr>'}</tbody>
        </table>
      </div>`;
  }

  /* ════════════════════════════════════════════════════════════════════
   *  FORM
   * ════════════════════════════════════════════════════════════════════ */
  function openForm(transformerId, existingId) {
    const existing = existingId ? EDC.find(existingId) : null;
    const devChecks = existing?.deviceChecks || {};
    const atmos = existing?.atmosphericLog || [];
    const expLog = existing?.exposureLog || [];

    const allTx = DB.all('transformers').sort((a,b) => (a.serialNumber||'').localeCompare(b.serialNumber||''));
    const txOpts = allTx.map(t => `<option value="${t.id}" ${t.id===transformerId?'selected':''}>${t.serialNumber} — ${esc(t.name||'')}</option>`).join('');

    /* ── Atmospheric log rows (up to 5 daily entries) ─── */
    const atmosRows = Array.from({ length: Math.max(5, atmos.length) }, (_, i) => atmos[i] || {}).map((r,i) => `
      <tr>
        <td><input class="csp-style-465bfea3ed" type="date" id="edc-atm-date-${i}" value="${r.date||''}" /></td>
        <td><input class="csp-style-ec6626e1ed" type="number" id="edc-atm-dewpt-${i}" value="${r.dewPointC!=null?r.dewPointC:''}" step="0.1" /></td>
        <td><input class="csp-style-ec6626e1ed" type="number" id="edc-atm-amb-${i}" value="${r.ambientTempC!=null?r.ambientTempC:''}" step="0.1" /></td>
        <td><input class="csp-style-bd09c419b5" type="number" id="edc-atm-rh-${i}" value="${r.rh!=null?r.rh:''}" step="0.1" /></td>
        <td><input class="csp-style-bd09c419b5" type="number" id="edc-atm-exp-${i}" value="${r.exposureHrs!=null?r.exposureHrs:''}" step="0.5" /></td>
        <td>
          <select class="csp-style-7fc7918bbb" id="edc-atm-dryair-${i}">
            <option value="">—</option>
            <option value="YES" ${r.dryAirApplied==='YES'?'selected':''}>Applied</option>
            <option value="NO" ${r.dryAirApplied==='NO'?'selected':''}>Not applied</option>
          </select>
        </td>
        <td>
          <select class="csp-style-b77595ffc7" id="edc-atm-wx-${i}">
            <option value="">—</option>
            ${['SUNNY','PARTLY_CLOUDY','CLOUDY','LIGHT_RAIN','HEAVY_RAIN','STORMY'].map(w=>`<option value="${w}" ${r.weather===w?'selected':''}>${w.replace('_',' ')}</option>`).join('')}
          </select>
        </td>
      </tr>`).join('');

    /* ── Exposure log rows (up to 3 days) ─── */
    const expRows = Array.from({ length: Math.max(3, expLog.length) }, (_, i) => expLog[i] || {}).map((r,i) => `
      <tr>
        <td class="csp-style-02a2d333e2">Day-${i+1}</td>
        <td><input class="csp-style-465bfea3ed" type="date" id="edc-exp-date-${i}" value="${r.date||''}" /></td>
        <td><input class="csp-style-2acaf3b57e" type="text" id="edc-exp-desc-${i}" value="${esc(r.description||'')}" placeholder="Work description" /></td>
        <td><input class="csp-style-bd09c419b5" type="number" id="edc-exp-hrs-${i}" value="${r.exposureHrs!=null?r.exposureHrs:''}" step="0.5" /></td>
      </tr>`).join('');

    /* ── Device IR checks ─── */
    const deviceRows = DEVICE_LIST.map(dev => {
      const d = devChecks[dev.id] || {};
      return `
        <tr id="edc-row-${dev.id}">
          <td class="csp-style-4a272977af">${dev.label}</td>
          <td><input class="csp-style-8573bae381" type="text" id="edc-contactid-${dev.id}" value="${d.contactId||''}" placeholder="e.g. 1,2" /></td>
          <td>
            <input class="csp-style-8573bae381" type="number" id="edc-ir-${dev.id}" value="${d.irValue!=null?d.irValue:''}" step="0.1" placeholder="MΩ" />
            <span class="csp-style-bc4e39aebc"> @500V</span>
          </td>
          ${dev.hasContactOp ? `<td>
            <select class="csp-style-fc40b7a7fe" id="edc-contop-${dev.id}">
              <option value="">—</option>
              ${OK_NOK.map(v=>`<option value="${v}" ${d.contactOpStatus===v?'selected':''}>${v}</option>`).join('')}
            </select>
          </td>` : '<td class="csp-style-6c0c91b246">—</td>'}
          ${dev.hasMountDir ? `<td>
            <select class="csp-style-fc40b7a7fe" id="edc-dir-${dev.id}">
              <option value="">—</option>
              <option value="CORRECT" ${d.directionStatus==='CORRECT'?'selected':''}>Correct</option>
              <option value="REVERSED" ${d.directionStatus==='REVERSED'?'selected':''}>Reversed</option>
              <option value="NA" ${d.directionStatus==='NA'?'selected':''}>N/A</option>
            </select>
          </td>` : '<td class="csp-style-6c0c91b246">—</td>'}
          <td>
            <select class="csp-style-443aa77135" id="edc-ir-result-${dev.id}"
              data-csp-onchange="${sealDelegatedAction`ViewErectionDeviceChecks._onIRResult('${dev.id}',this.value)`}">
              ${PASS_FAIL.map(v=>`<option value="${v}" ${d.irResult===v?'selected':''}>${v}</option>`).join('')}
            </select>
          </td>
          <td><input class="csp-style-465bfea3ed" type="text" id="edc-remarks-${dev.id}" value="${esc(d.remarks||'')}" placeholder="Remarks" /></td>
        </tr>`;
    }).join('');

    Modal.open(existingId ? 'Edit Erection Device Check' : 'New Erection Device Check', `
      <div class="form-section-title">Check Header</div>
      <div class="form-row">
        <div class="form-group"><label for="edc-tx">Transformer *</label><select id="edc-tx">${txOpts}</select></div>
        <div class="form-group"><label for="edc-date">Check Date *</label><input type="date" id="edc-date" value="${existing?.checkDate||new Date().toISOString().slice(0,10)}" required /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="edc-type">Check Type</label>
          <select id="edc-type">
            <option value="FULL" ${existing?.checkType==='FULL'?'selected':''}>Full Check (Device IR + Atmospheric + Pressure)</option>
            <option value="DEVICE_IR" ${existing?.checkType==='DEVICE_IR'?'selected':''}>Device IR Checks only</option>
            <option value="ATMOSPHERIC" ${existing?.checkType==='ATMOSPHERIC'?'selected':''}>Atmospheric Monitoring only</option>
            <option value="PRESSURE_TEST" ${existing?.checkType==='PRESSURE_TEST'?'selected':''}>Pressure Test only</option>
          </select>
        </div>
        <div class="form-group"><label for="edc-stage">Check Stage</label>
          <select id="edc-stage">
            <option value="ERECTION" ${(existing?.checkStage||'ERECTION')==='ERECTION'?'selected':''}>Erection Phase (Before Mounting)</option>
            <option value="PRE_COMMISSIONING" ${existing?.checkStage==='PRE_COMMISSIONING'?'selected':''}>Pre-Commissioning Repeat (After Oil Fill)</option>
          </select>
        </div>
        <div class="form-group"><label for="edc-by">Checked By</label><input type="text" id="edc-by" value="${existing?.checkedBy||''}" placeholder="Name" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="edc-amb">Ambient Temp (°C)</label><input type="number" id="edc-amb" value="${existing?.ambientTempC??''}" step="0.1" /></div>
        <div class="form-group"><label for="edc-dp">Dew Point (°C)</label><input type="number" id="edc-dp" value="${existing?.dewPointC??''}" step="0.1" /></div>
        <div class="form-group"><label for="edc-rh">% RH</label><input type="number" id="edc-rh" value="${existing?.rh??''}" step="0.1" max="100" /></div>
      </div>
      <p class="csp-style-0bdf5d59e7">
        ⚠️ No erection work on main tank if RH &gt; 80%. All erection to be done under dry air flow.
      </p>

      <!-- IR Tester details -->
      <div class="form-section-title">IR Tester Details (for Device Checks)</div>
      <div class="form-row">
        <div class="form-group"><label for="edc-irt-make">IR Tester Make</label><input type="text" id="edc-irt-make" value="${existing?.irTesterMake||''}" placeholder="e.g. Megger, Fluke" /></div>
        <div class="form-group"><label for="edc-irt-serial">Model / Serial No.</label><input type="text" id="edc-irt-serial" value="${existing?.irTesterSerial||''}" /></div>
        <div class="form-group"><label for="edc-irt-cal">Calibration Expiry</label><input type="date" id="edc-irt-cal" value="${existing?.irTesterCalibDate||''}" /></div>
      </div>

      <!-- Device IR checks table -->
      <div class="form-section-title csp-style-2239d6d55d">Device IR Values @ 500 V DC (Before Mounting)</div>
      <p class="csp-style-3f317733c4">
        Contact operation check to be done before mounting on the main tank. BR arrow must point towards conservator.
        All IR measured @ 500 V DC.
      </p>
      <div class="csp-style-0ddf068bfb">
        <table class="data-table csp-style-3f69389924">
          <thead>
            <tr>
              <th>Device</th>
              <th>Contact ID</th>
              <th>IR Value</th>
              <th>Contact Operation</th>
              <th>Direction Check</th>
              <th>Result</th>
              <th>Remarks</th>
            </tr>
          </thead>
          <tbody>${deviceRows}</tbody>
        </table>
      </div>

      <!-- Cable IR checks -->
      <div class="form-section-title csp-style-fc511f0ce0">Cable IR Values (Before Termination)</div>
      <p class="csp-style-3f317733c4">
        Record IR values of cables before termination on MB and device end.
        For CT control cables record before termination on CT terminals.
      </p>
      <div class="form-row">
        <div class="form-group"><label for="edc-cable-ct">Cable IR (MΩ) — CT Control Cables</label><input type="number" id="edc-cable-ct" value="${existing?.cableCTIrMOhm??''}" step="0.1" /></div>
        <div class="form-group"><label for="edc-cable-prot">Cable IR (MΩ) — Protection Device Cables</label><input type="number" id="edc-cable-prot" value="${existing?.cableProtIrMOhm??''}" step="0.1" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="edc-cable-pwr">Cable IR (MΩ) — Power Cables</label><input type="number" id="edc-cable-pwr" value="${existing?.cablePowerIrMOhm??''}" step="0.1" /></div>
        <div class="form-group"><label for="edc-cable-tb">Cable IR after TB Termination (MΩ)</label><input type="number" id="edc-cable-tb" value="${existing?.cableTBIrMOhm??''}" step="0.1" /></div>
      </div>

      <!-- MBox Cabling Checks -->
      <div class="form-section-title csp-style-fc511f0ce0">Marshalling Box (MBox) Cabling Checks</div>
      <p class="csp-style-3f317733c4">
        Verify all cable runs, terminal connections, tagging and loop IR after full cabling assembly.
        Repeat in Pre-Commissioning stage to confirm no damage after oil filling / filtration.
      </p>
      <div class="form-row">
        <div class="form-group"><label for="edc-mbox-make">MBox Make / Type</label><input type="text" id="edc-mbox-make" value="${existing?.mboxMake||''}" placeholder="e.g. Rittal 400×600" /></div>
        <div class="form-group"><label for="edc-mbox-tb-count">No. of Terminal Blocks</label><input type="number" id="edc-mbox-tb-count" value="${existing?.mboxTBCount??''}" min="1" /></div>
      </div>
      <div class="csp-style-0ddf068bfb">
        <table class="data-table csp-style-04ffae98db">
          <thead>
            <tr><th class="csp-style-aa550ac6a0">Check Item</th><th>Result</th><th>Remarks</th></tr>
          </thead>
          <tbody>
            ${[
              { id: 'mbox_cable_tray', label: 'Cable tray installation complete' },
              { id: 'mbox_tags',       label: 'All cable tags verified (ferrule marking)' },
              { id: 'mbox_glands',     label: 'All cable glands tight &amp; weatherproof' },
              { id: 'mbox_tb_conn',    label: 'All terminal block connections torqued' },
              { id: 'mbox_ct_short',   label: 'CT secondary circuits shorted/open-circuit tested' },
              { id: 'mbox_lr_switch',  label: 'Local-Remote selector switch tested' },
              { id: 'mbox_earthing',   label: 'Earthing/grounding continuity verified' },
            ].map(item => {
              const chk = (existing?.mboxChecks||{})[item.id] || {};
              return `<tr>
                <td class="csp-style-4a272977af">${item.label}</td>
                <td>
                  <select class="csp-style-78c66afe5d" id="edc-mb-${item.id}">
                    <option value="">—</option>
                    ${OK_NOK.map(v=>`<option value="${v}" ${chk.result===v?'selected':''}>${v}</option>`).join('')}
                  </select>
                </td>
                <td><input class="csp-style-7c07cdf8bd" type="text" id="edc-mb-rem-${item.id}" value="${esc(chk.remarks||'')}" placeholder="Remarks" /></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      <div class="form-row csp-style-8c40c9a553">
        <div class="form-group">
          <label for="edc-mbox-loop-ir">Loop / Circuit IR after Full Cabling (MΩ @ 1 kV DC)</label>
          <input type="number" id="edc-mbox-loop-ir" value="${existing?.mboxLoopIrMOhm??''}" step="0.1" placeholder="e.g. 200" />
        </div>
        <div class="form-group">
          <label for="edc-mbox-loop-result">Loop IR Result</label>
          <select id="edc-mbox-loop-result">
            <option value="">—</option>
            <option value="PASS" ${existing?.mboxLoopIrResult==='PASS'?'selected':''}>PASS (&ge; 100 MΩ)</option>
            <option value="FAIL" ${existing?.mboxLoopIrResult==='FAIL'?'selected':''}>FAIL (&lt; 100 MΩ)</option>
          </select>
        </div>
      </div>

      <!-- CT checks (R1 review, Section 09) -->
      <div class="form-section-title csp-style-fc511f0ce0">Current Transformer Checks (IEC 61869 / IEEE C57.13 / IS 16227)</div>
      <p class="csp-style-3f317733c4">
        Turret-mounted and core-coil-assembly CTs. The number of CTs varies per transformer — record the count and
        complete the mechanical (M) and electrical (E) checks. Safety: never leave a CT secondary open while the
        primary is energized — short unused secondaries at the terminal block.
      </p>
      <div class="form-row">
        <div class="form-group"><label for="edc-ct-count">No. of CTs on This Unit</label><input type="number" id="edc-ct-count" min="0" value="${existing?.ctCount??''}" placeholder="Turret + bushing + neutral CTs" /></div>
        <div class="form-group"><label for="edc-ct-locations">CT Location(s)</label><input type="text" id="edc-ct-locations" value="${existing?.ctLocations||''}" placeholder="e.g. HV turret ×3, neutral ×1" /></div>
      </div>
      <div class="csp-style-0ddf068bfb">
        <table class="data-table csp-style-85c8a158b4">
          <thead>
            <tr><th class="csp-style-69a0fd5a03">Check / Test Item</th><th>Result</th><th>Remarks</th></tr>
          </thead>
          <tbody>
            ${CT_ITEMS.map(item => {
              const chk = (existing?.ctChecks||{})[item.id] || {};
              return `<tr>
                <td class="csp-style-67f9211dc6">${item.label}</td>
                <td>
                  <select class="csp-style-78c66afe5d" id="edc-ct-${item.id}">
                    <option value="">—</option>
                    ${OK_NOK.map(v=>`<option value="${v}" ${chk.result===v?'selected':''}>${v}</option>`).join('')}
                  </select>
                </td>
                <td><input class="csp-style-7c07cdf8bd" type="text" id="edc-ct-rem-${item.id}" value="${esc(chk.remarks||'')}" placeholder="Value / remarks" /></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>

      <!-- Daily atmospheric monitoring -->
      <div class="form-section-title csp-style-fc511f0ce0">Daily Atmospheric Monitoring During Erection</div>
      <p class="csp-style-3f317733c4">
        Record dew point, ambient temperature, % RH and daily exposure hours for the duration of main tank intervention.
        N₂ / dry air pressure to be applied at end of each day's work.
      </p>
      <div class="csp-style-0ddf068bfb">
        <table class="data-table csp-style-85fbd901c6">
          <thead>
            <tr><th>Date</th><th>Dew Pt (°C)</th><th>Amb Temp (°C)</th><th>%RH</th><th>Exposure (hrs)</th><th>Dry Air End of Day</th><th>Weather</th></tr>
          </thead>
          <tbody>${atmosRows}</tbody>
        </table>
      </div>

      <!-- Exposure log -->
      <div class="form-section-title csp-style-fc511f0ce0">Main Tank Exposure Log</div>
      <div class="form-row">
        <div class="form-group"><label for="edc-erect-start">Start Date of Erection</label><input type="date" id="edc-erect-start" value="${existing?.erectionStartDate||''}" /></div>
        <div class="form-group"><label for="edc-erect-end">End Date of Erection</label><input type="date" id="edc-erect-end" value="${existing?.erectionEndDate||''}" /></div>
        <div class="form-group"><label for="edc-total-exp">Total Exposure (hrs)</label><input type="number" id="edc-total-exp" value="${existing?.totalExposureHrs??''}" step="0.5" /></div>
      </div>
      <div class="csp-style-0ddf068bfb">
        <table class="data-table csp-style-04ffae98db">
          <thead><tr><th>Day</th><th>Date</th><th>Work Description</th><th>Exposure (hrs)</th></tr></thead>
          <tbody>${expRows}</tbody>
        </table>
      </div>

      <!-- Pressure test record -->
      <div class="form-section-title csp-style-fc511f0ce0">Pressure Test Record (5 PSI)</div>
      <div class="form-row">
        <div class="form-group"><label for="edc-pt-start">Pressure Test Start Date</label><input type="date" id="edc-pt-start" value="${existing?.pressureTestStartDate||''}" /></div>
        <div class="form-group"><label for="edc-pt-end">Pressure Test End Date</label><input type="date" id="edc-pt-end" value="${existing?.pressureTestEndDate||''}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="edc-pt-psi">Dry Air Pressure Applied (PSI)</label><input type="number" id="edc-pt-psi" value="${existing?.pressureAppliedPsi??5}" step="0.1" /></div>
        <div class="form-group"><label for="edc-pt-result">Pressure Test Result</label>
          <select id="edc-pt-result">
            <option value="">Pending</option>
            <option value="PASS" ${existing?.pressureTestResult==='PASS'?'selected':''}>PASS — No leakage</option>
            <option value="FAIL" ${existing?.pressureTestResult==='FAIL'?'selected':''}>FAIL — Leakage found</option>
          </select>
        </div>
        <div class="form-group"><label for="edc-pt-by">Pressure Test Verified By</label><input type="text" id="edc-pt-by" value="${existing?.pressureTestVerifiedBy||''}" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="edc-pt-leak">Leakage Location (if any)</label><textarea id="edc-pt-leak" rows="2" placeholder="Describe any leakage found…">${existing?.leakageLocation||''}</textarea></div>
      </div>

      <!-- General remarks -->
      <div class="form-section-title">General Remarks</div>
      <div class="form-row">
        <div class="form-group"><label for="edc-remarks">Remarks / Observations</label><textarea id="edc-remarks" rows="3">${existing?.remarks||''}</textarea></div>
      </div>

      <div class="csp-style-f1a7f8467d">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewErectionDeviceChecks._save(${existingId || null})`}">
          ${existingId ? 'Update' : 'Save'} Device Check
        </button>
      </div>`, 'lg');

    // Apply result colors
    setTimeout(() => {
      DEVICE_LIST.forEach(dev => {
        const d = devChecks[dev.id] || {};
        _onIRResult(dev.id, d.irResult || 'PENDING');
      });
    }, 50);
  }

  function _onIRResult(devId, val) {
    const row = document.getElementById(`edc-row-${devId}`);
    if (!row) return;
    const bg = { PASS:'#f0fdf4', FAIL:'#fef2f2', NA:'#f8fafc', PENDING:'#fffbeb' };
    row.style.background = bg[val] || '';
  }

  function _v(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function _n(id) { const v = _v(id); return v === '' ? null : Number(v); }

  function _collectDeviceChecks() {
    const checks = {};
    DEVICE_LIST.forEach(dev => {
      checks[dev.id] = {
        contactId:       _v(`edc-contactid-${dev.id}`) || null,
        irValue:         _n(`edc-ir-${dev.id}`),
        contactOpStatus: _v(`edc-contop-${dev.id}`) || null,
        directionStatus: _v(`edc-dir-${dev.id}`) || null,
        irResult:        _v(`edc-ir-result-${dev.id}`) || 'PENDING',
        remarks:         _v(`edc-remarks-${dev.id}`) || null,
      };
    });
    return checks;
  }

  function _collectAtmosphericLog() {
    const n = document.querySelectorAll('[id^="edc-atm-date-"]').length || 5;
    return Array.from({length:n}, (_,i) => ({
      date:          _v(`edc-atm-date-${i}`) || null,
      dewPointC:     _n(`edc-atm-dewpt-${i}`),
      ambientTempC:  _n(`edc-atm-amb-${i}`),
      rh:            _n(`edc-atm-rh-${i}`),
      exposureHrs:   _n(`edc-atm-exp-${i}`),
      dryAirApplied: _v(`edc-atm-dryair-${i}`) || null,
      weather:       _v(`edc-atm-wx-${i}`) || null,
    })).filter(r => r.date || r.dewPointC != null || r.ambientTempC != null || r.rh != null ||
                    r.exposureHrs != null || r.dryAirApplied || r.weather);
  }

  function _collectExposureLog() {
    const n = document.querySelectorAll('[id^="edc-exp-date-"]').length || 3;
    return Array.from({length:n}, (_,i) => ({
      date:        _v(`edc-exp-date-${i}`) || null,
      description: _v(`edc-exp-desc-${i}`) || null,
      exposureHrs: _n(`edc-exp-hrs-${i}`),
    })).filter(r => r.date || r.description || r.exposureHrs != null);
  }

  const MBOX_ITEMS = ['mbox_cable_tray','mbox_tags','mbox_glands','mbox_tb_conn','mbox_ct_short','mbox_lr_switch','mbox_earthing'];
  function _collectMboxChecks() {
    const checks = {};
    MBOX_ITEMS.forEach(id => {
      checks[id] = {
        result:  _v(`edc-mb-${id}`) || null,
        remarks: _v(`edc-mb-rem-${id}`) || null,
      };
    });
    return checks;
  }

  function _collectCtChecks() {
    const checks = {};
    CT_ITEMS.forEach(({ id }) => {
      const result  = _v(`edc-ct-${id}`) || null;
      const remarks = _v(`edc-ct-rem-${id}`) || null;
      if (result || remarks) checks[id] = { result, remarks };
    });
    return checks;
  }

  function _save(editId) {
    const tx   = _v('edc-tx');
    const date = _v('edc-date');
    if (!tx || !date) { toast('Transformer and date are required', 'error'); return; }

    const data = {
      transformerId:             tx,
      checkDate:                 date,
      checkType:                 _v('edc-type') || 'FULL',
      checkStage:                _v('edc-stage') || 'ERECTION',
      checkedBy:                 _v('edc-by'),
      ambientTempC:              _n('edc-amb'),
      dewPointC:                 _n('edc-dp'),
      rh:                        _n('edc-rh'),
      irTesterMake:              _v('edc-irt-make'),
      irTesterSerial:            _v('edc-irt-serial'),
      irTesterCalibDate:         _v('edc-irt-cal') || null,
      cableCTIrMOhm:             _n('edc-cable-ct'),
      cableProtIrMOhm:           _n('edc-cable-prot'),
      cablePowerIrMOhm:          _n('edc-cable-pwr'),
      cableTBIrMOhm:             _n('edc-cable-tb'),
      erectionStartDate:         _v('edc-erect-start') || null,
      erectionEndDate:           _v('edc-erect-end') || null,
      totalExposureHrs:          _n('edc-total-exp'),
      pressureTestStartDate:     _v('edc-pt-start') || null,
      pressureTestEndDate:       _v('edc-pt-end') || null,
      pressureAppliedPsi:        _n('edc-pt-psi'),
      pressureTestResult:        _v('edc-pt-result') || null,
      pressureTestVerifiedBy:    _v('edc-pt-by'),
      leakageLocation:           _v('edc-pt-leak'),
      remarks:                   _v('edc-remarks'),
      deviceChecks:              _collectDeviceChecks(),
      atmosphericLog:            _collectAtmosphericLog(),
      exposureLog:               _collectExposureLog(),
      mboxMake:                  _v('edc-mbox-make') || null,
      mboxTBCount:               _n('edc-mbox-tb-count'),
      mboxLoopIrMOhm:            _n('edc-mbox-loop-ir'),
      mboxLoopIrResult:          _v('edc-mbox-loop-result') || null,
      mboxChecks:                _collectMboxChecks(),
      // CT checks (R1 review, Section 09)
      ctCount:                   _n('edc-ct-count'),
      ctLocations:               _v('edc-ct-locations') || null,
      ctChecks:                  _collectCtChecks(),
    };

    const invalidRange = (start, end) => start && end && end < start;
    if (invalidRange(data.erectionStartDate, data.erectionEndDate) || invalidRange(data.pressureTestStartDate, data.pressureTestEndDate)) {
      toast('End dates must be on or after their start dates.', 'error'); return;
    }
    const nonnegative = [data.totalExposureHrs, data.pressureAppliedPsi, data.mboxLoopIrMOhm,
      ...Object.values(data.deviceChecks).map(d => d.irValue), ...data.exposureLog.map(r => r.exposureHrs)];
    if (nonnegative.some(v => v != null && (!Number.isFinite(v) || v < 0)) ||
        [data.rh, ...data.atmosphericLog.map(r => r.rh)].some(v => v != null && (!Number.isFinite(v) || v < 0 || v > 100))) {
      toast('Check exposure, pressure, IR and humidity values.', 'error'); return;
    }
    if (data.mboxLoopIrMOhm != null && data.mboxLoopIrResult === 'PASS' && data.mboxLoopIrMOhm < 100) {
      toast('Loop IR below 100 MΩ cannot be marked Pass.', 'error'); return;
    }
    if (editId && Auth.refuseMove(EDC.find(editId), tx)) return;
    if (editId) {
      EDC.update(editId, data);
      toast('Device check updated', 'success');
    } else {
      EDC.create(data);
      toast('Device check saved', 'success');
    }
    Modal.close();
    render(tx);
  }

  function confirmDelete(id, tid) {
    if (Auth.refuseDelete(EDC.find(id))) return;
    Modal.confirmDanger('Delete Device Check', 'Delete this device check record?', () => _doDelete(id, tid));
  }

  function _doDelete(id, tid) {
    EDC.remove(id);
    Modal.close();
    toast('Record deleted', 'success');
    render(tid);
  }

  return {
    render,
    openForm,
    confirmDelete,
    _save,
    _doDelete,
    _onIRResult,
    MBOX_ITEMS,
  };
})();
