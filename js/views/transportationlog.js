/**
 * views/transportationlog.js — Transformer Transportation & Transit Monitoring
 *
 * Covers the full transport workflow from dispatch to site:
 *
 * TRANSPORT TYPES:
 *   ROAD        — Direct road transport (1300–1500 km, 30–45 days typical)
 *   MULTIMODAL  — Road → Port → Ship/Barge → Rail/Road → Site
 *   AIR         — Air freight (flight-based, e.g. India → Jamaica)
 *
 * WORKFLOW PHASES (sequential, each unlocks the next):
 *   1. PRE_LOADING       — Factory checks before dispatch
 *   2. IN_TRANSIT        — Periodic monitoring during road leg
 *   3. LEG_TRANSITION    — Port loading/unloading, ship-to-road handoff (multimodal)
 *   4. AT_DESTINATION    — On-site arrival checks before unloading
 *   5. AFTER_UNLOADING   — Post-placement, shock recorder removal, final checks
 *
 * EQUIPMENT SPECS tracked:
 *   Weight range: 35,000 – 275,000 kg
 *   Special transport: Low-bed trailers, SPMT, cranes
 *   CIGRE standards for transformer transport
 *
 * Table: transportationLogs
 */

const ViewTransportationLog = globalThis.ViewTransportationLog = (() => {

  const TRANSPORT_TYPES = [
    { value: 'ROAD',           label: 'Road Transport (Direct)',           icon: '🚛', phases: ['PRE_LOADING','IN_TRANSIT','AT_DESTINATION','AFTER_UNLOADING'] },
    { value: 'MULTIMODAL_SEA', label: 'Multimodal — Road + Sea',           icon: '🚢', phases: ['PRE_LOADING','LEG_ROAD_TO_PORT','LEG_SHIP_LOADING','LEG_AT_SEA','LEG_PORT_UNLOADING','LEG_ROAD_TO_SITE','AT_DESTINATION','AFTER_UNLOADING'] },
    { value: 'MULTIMODAL_RAIL',label: 'Multimodal — Road + Rail + Sea',    icon: '🚂', phases: ['PRE_LOADING','LEG_ROAD_TO_RAIL','LEG_RAIL','LEG_ROAD_TO_PORT','LEG_SHIP_LOADING','LEG_AT_SEA','LEG_PORT_UNLOADING','LEG_ROAD_TO_SITE','AT_DESTINATION','AFTER_UNLOADING'] },
    { value: 'AIR',            label: 'Air Freight',                        icon: '✈️', phases: ['PRE_LOADING','LEG_ROAD_TO_AIRPORT','LEG_AIR','LEG_AIRPORT_TO_SITE','AT_DESTINATION','AFTER_UNLOADING'] },
  ];

  const PHASE_META = {
    PRE_LOADING:        { label: 'Pre-Loading (Factory)',         seq: 1,  mandatory: true,  sfra: false },
    IN_TRANSIT:         { label: 'In Transit (Road)',             seq: 2,  mandatory: false, sfra: false },
    LEG_ROAD_TO_PORT:   { label: 'Leg 1 — Road to Port',         seq: 2,  mandatory: true,  sfra: false },
    LEG_SHIP_LOADING:   { label: 'Leg 2 — Ship Loading at Port',  seq: 3,  mandatory: true,  sfra: true  },
    LEG_AT_SEA:         { label: 'Leg 3 — In Transit (Sea)',      seq: 4,  mandatory: false, sfra: false },
    LEG_PORT_UNLOADING: { label: 'Leg 4 — Port Unloading',        seq: 5,  mandatory: true,  sfra: true  },
    LEG_ROAD_TO_SITE:   { label: 'Leg 5 — Road to Final Site',    seq: 6,  mandatory: false, sfra: false },
    LEG_ROAD_TO_RAIL:   { label: 'Leg 1 — Road to Rail Head',     seq: 2,  mandatory: true,  sfra: false },
    LEG_RAIL:           { label: 'Leg 2 — Rail Transit',          seq: 3,  mandatory: false, sfra: false },
    LEG_ROAD_TO_AIRPORT:{ label: 'Leg 1 — Road to Airport',       seq: 2,  mandatory: true,  sfra: false },
    LEG_AIR:            { label: 'Leg 2 — Air Transit',           seq: 3,  mandatory: true,  sfra: true  },
    LEG_AIRPORT_TO_SITE:{ label: 'Leg 3 — Airport to Site',       seq: 4,  mandatory: true,  sfra: true  },
    AT_DESTINATION:     { label: 'Arrival at Site (Pre-Unload)',   seq: 7,  mandatory: true,  sfra: false },
    AFTER_UNLOADING:    { label: 'After Unloading & Placement',    seq: 8,  mandatory: true,  sfra: false },
  };

  const STATUS_MAP = {
    COMPLETED: 'badge-success', IN_PROGRESS: 'badge-warning', PENDING: 'badge-default',
    HOLD: 'badge-danger', SKIPPED: 'badge-outline',
  };
  const LEG_FIELDS = {
    LEG_ROAD_TO_PORT: [['route','Road route'],['port','Receiving port']],
    LEG_SHIP_LOADING: [['vessel','Vessel / voyage'],['lifting','Lifting plan reference']],
    LEG_AT_SEA: [['vessel','Vessel / voyage'],['seaCondition','Sea conditions']],
    LEG_PORT_UNLOADING: [['port','Port'],['handover','Handover reference']],
    LEG_ROAD_TO_SITE: [['route','Road route'],['vehicle','Vehicle registration']],
    LEG_ROAD_TO_RAIL: [['route','Road route'],['railHead','Rail head']],
    LEG_RAIL: [['wagon','Wagon / train reference'],['railHead','Rail destination']],
    LEG_ROAD_TO_AIRPORT: [['route','Road route'],['airport','Airport']],
    LEG_AIR: [['flight','Flight / air waybill'],['airport','Airport']],
    LEG_AIRPORT_TO_SITE: [['route','Road route'],['vehicle','Vehicle registration']],
    IN_TRANSIT: [['route','Road route'],['vehicle','Vehicle registration']],
    AT_DESTINATION: [['handover','Site handover reference']],
  };

  /* ── Domain helpers ─────────────────────────────────────────────────── */
  const TL = {
    all()         { return DB.all('transportationLogs').sort((a,b) => (b.eventDate||b.createdAt||'').localeCompare(a.eventDate||a.createdAt||'')); },
    find(id)      { return DB.find('transportationLogs', id); },
    forTx(tid)    { return TL.all().filter(l => l.transformerId === tid); },
    create(d)     { return DB.insert('transportationLogs', { createdById: Auth.currentUser()?.id, ...d }); },
    update(id, d) { return DB.update('transportationLogs', id, d); },
    remove(id)    { return DB.delete('transportationLogs', id); },
  };

  /* Get the active transport configuration for a transformer */
  function _getTxConfig(tid) {
    const logs = TL.forTx(tid);
    const preLoad = logs.find(l => l.phase === 'PRE_LOADING');
    return preLoad ? (preLoad.transportType || 'ROAD') : null;
  }

  function _phaseLabel(p) { return PHASE_META[p]?.label || p; }

  function _fmtDate(s) {
    if (!s) return '—';
    return new Date(s).toLocaleDateString('en-ZA', { day:'2-digit', month:'short', year:'numeric' });
  }
  function _fmtDT(s) {
    if (!s) return '—';
    try { return new Date(s).toLocaleString('en-ZA', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }); }
    catch { return s; }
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
    setBreadcrumb([{ label: 'Transportation Log' }]);
    const allLogs = TL.all();

    const cards = all.map(tx => {
      const logs = allLogs.filter(l => l.transformerId === tx.id);
      const transportType = _getTxConfig(tx.id);
      const typeMeta = TRANSPORT_TYPES.find(t => t.value === transportType);
      const phases = typeMeta?.phases || [];
      const completed = phases.filter(p => logs.some(l => l.phase === p && l.status === 'COMPLETED')).length;
      const pct = phases.length ? Math.round(completed / phases.length * 100) : 0;
      const atDest = logs.some(l => l.phase === 'AT_DESTINATION' && l.status === 'COMPLETED');
      const barColor = atDest ? '#10b981' : pct > 0 ? '#f59e0b' : '#94a3b8';

      return `
        <div class="card card-hover csp-style-3b6a3a65d8" data-csp-onclick="${sealDelegatedAction`Router.navigate('/transportationlog/${tx.id}')`}">
          <div class="csp-style-4c81210574">
            <div>
              <div class="csp-style-3df874d3c0">${tx.serialNumber||'(no SN)'}</div>
              <div class="csp-style-83661f3539">${tx.tagNumber||''} · ${(tx.kvPrimary ? tx.kvPrimary + (tx.kvSecondary ? '/' + tx.kvSecondary : '') + ' kV' : '')}</div>
            </div>
            <div class="csp-style-1d6bcfa923">
              ${typeMeta ? `<div class="csp-style-951b72dbdd">${typeMeta.icon} <span class="csp-style-bc4e39aebc">${typeMeta.label.split(' — ')[0]}</span></div>` : '<div class="csp-style-eea74cebbe">Not configured</div>'}
              <div class="csp-style-655ee4488d">${completed}/${phases.length} phases done</div>
            </div>
          </div>
          <div class="csp-style-b7db86b1db">
            <div data-csp-style="height:100%;width:${pct}%;background:${barColor}"></div>
          </div>
          <div class="csp-style-0013c43032">
            ${atDest ? '<span class="badge badge-success">Arrived at Site</span>' : ''}
            ${(tx.totalWeightKg ?? tx.weightKg) ? `<span class="badge badge-default">${((tx.totalWeightKg ?? tx.weightKg)/1000).toFixed(0)} t</span>` : ''}
          </div>
        </div>`;
    }).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Transportation Log</h1>
          <p class="page-subtitle">Dispatch → Transit → Site arrival — shock recorders, pressure, dew point monitoring</p>
        </div>
      </div>
      <div class="alert csp-style-db9cef1968">
        ℹ️ Equipment weight: 35,000 – 275,000 kg. Transport duration: 30–45 days road, longer for multimodal.
        Shock recorder data is critical — retained for OEM analysis. Internal dry air pressure monitored throughout.
      </div>
      <div class="csp-style-f4a166b669">
        ${cards || '<div class="alert alert-info">No transformers found.</div>'}
      </div>`;
  }

  function _renderTransformer(tx) {
    setBreadcrumb([
      { label: 'Transportation Log', href: '/transportationlog' },
      { label: tx.serialNumber || tx.id },
    ]);
    const logs = TL.forTx(tx.id);
    const transportType = _getTxConfig(tx.id);
    const typeMeta = TRANSPORT_TYPES.find(t => t.value === transportType);
    const phases = typeMeta?.phases || [];
    const canEdit = Auth.canDo('manageOperations');

    /* ── Phase timeline ─── */
    const timeline = phases.map(phase => {
      const phMeta = PHASE_META[phase] || {};
      const log = logs.find(l => l.phase === phase);
      const status = log?.status || 'PENDING';
      const sfraNote = phMeta.sfra ? ' · SFRA check may be required' : '';
      return `
        <div class="card csp-style-b8658a5072">
          <div data-csp-style="flex-shrink:0;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;
            background:${status==='COMPLETED'?'#10b981':status==='IN_PROGRESS'?'#f59e0b':'var(--gray-200)'};
            color:${status==='COMPLETED'||status==='IN_PROGRESS'?'#fff':'var(--gray-400)'};font-weight:700;font-size:.875rem">
            ${phMeta.seq||'?'}
          </div>
          <div class="csp-style-59eddc679e">
            <div class="csp-style-7e02baa4f7">${phMeta.label||phase}</div>
            ${log ? `<div class="csp-style-655ee4488d">${_fmtDT(log.eventDate)} · ${log.performedBy||''}</div>` : ''}
            ${phMeta.sfra ? '<div class="csp-style-bb576ee716">⚠ SFRA comparison required at this transition</div>' : ''}
          </div>
          <div class="csp-style-345c705fde">
            <span class="badge ${STATUS_MAP[status]||'badge-default'}">${status.replace('_',' ')}</span>
            ${canEdit ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTransportationLog.openPhaseForm('${tx.id}','${phase}','${log?.id||''}')`}">
              ${log ? 'Edit' : '+ Log'}
            </button>` : ''}
          </div>
        </div>`;
    }).join('');

    /* ── Summary cards ─── */
    const preLoad = logs.find(l => l.phase === 'PRE_LOADING');
    const atDest  = logs.find(l => l.phase === 'AT_DESTINATION');
    const afterUnload = logs.find(l => l.phase === 'AFTER_UNLOADING');
    const shockRemoved = afterUnload?.shockRecorderRemovedAt;

    /* ── In-transit pressure readings table ─── */
    const transitLogs = logs.filter(l => l.phase === 'IN_TRANSIT' || l.phase?.startsWith('LEG_AT') || l.phase === 'LEG_RAIL' || l.phase === 'LEG_AIR');
    const transitRows = transitLogs.map(l => `
      <tr>
        <td>${_fmtDT(l.eventDate)}</td>
        <td>${l.currentLocation || '—'}</td>
        <td>${l.tankPressurePsi != null ? l.tankPressurePsi + ' PSI' : '—'}</td>
        <td>${l.dewPointC != null ? l.dewPointC + '°C' : '—'}</td>
        <td>${l.ambientTempC != null ? l.ambientTempC + '°C' : '—'}</td>
        <td>${l.performedBy || '—'}</td>
        <td>
          ${canEdit ? `<button class="btn btn-sm btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewTransportationLog.openPhaseForm('${tx.id}','${l.phase}','${l.id}')`}">Edit</button>` : ''}
        </td>
      </tr>`).join('');

    document.getElementById('main-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${tx.serialNumber||'Transformer'} — Transportation Log</h1>
          <p class="page-subtitle">${tx.tagNumber||''} · ${(tx.kvPrimary ? tx.kvPrimary + (tx.kvSecondary ? '/' + tx.kvSecondary : '') + ' kV' : '')} · ${(tx.totalWeightKg ?? tx.weightKg) ? ((tx.totalWeightKg ?? tx.weightKg)/1000).toFixed(1)+' t' : 'weight not set'}</p>
        </div>
        <div class="csp-style-48591d9c7d">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/transportationlog')`}">← All</button>
          ${canEdit && !transportType ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTransportationLog.openPhaseForm('${tx.id}','PRE_LOADING','')`}">Configure Transport</button>` : ''}
          ${canEdit && transportType ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewTransportationLog.openTransitReading('${tx.id}')`}">+ Transit Reading</button>` : ''}
        </div>
      </div>

      <!-- Status strip -->
      <div class="csp-style-dfa522ddf2">
        <div class="card csp-style-e584ed7894">
          <div class="csp-style-8f960010ee">${typeMeta ? typeMeta.icon + ' ' + typeMeta.label.split(' — ')[0] : '—'}</div>
          <div class="csp-style-bc4e39aebc">Transport Type</div>
        </div>
        <div class="card csp-style-e584ed7894">
          <div data-csp-style="font-size:1.2rem;font-weight:700;color:${preLoad?.status==='COMPLETED'?'#10b981':'#94a3b8'}">${preLoad?.status==='COMPLETED'?'Done':'Pending'}</div>
          <div class="csp-style-bc4e39aebc">Pre-Loading Checks</div>
        </div>
        <div class="card csp-style-e584ed7894">
          <div data-csp-style="font-size:.875rem;font-weight:700;color:${atDest?.status==='COMPLETED'?'#10b981':'#94a3b8'}">${atDest?.status==='COMPLETED'?_fmtDate(atDest.eventDate):'Not arrived'}</div>
          <div class="csp-style-bc4e39aebc">Site Arrival</div>
        </div>
        <div class="card csp-style-e584ed7894">
          <div data-csp-style="font-size:.875rem;font-weight:700;color:${shockRemoved?'#10b981':'#94a3b8'}">${shockRemoved?_fmtDate(shockRemoved):'Pending'}</div>
          <div class="csp-style-bc4e39aebc">Shock Recorder Removed</div>
        </div>
      </div>

      <!-- Shock recorder alert -->
      ${preLoad?.shockRecorderSerial ? `
        <div class="alert csp-style-4584175798">
          📊 Shock recorder <strong>${preLoad.shockRecorderSerial}</strong> (${preLoad.shockRecorderMake||'make unknown'}) —
          Started: ${_fmtDT(preLoad.shockRecorderStartedAt) || '—'} |
          ${shockRemoved ? `Removed: ${_fmtDT(shockRemoved)} — to be sent to OEM for analysis` : 'Still on unit — remove after placement on foundation and send to OEM'}
        </div>` : ''}

      <!-- Phase timeline -->
      ${transportType ? `
        <div class="csp-style-561f378bf0">
          <div class="form-section-title">Transport Phases</div>
          <div class="csp-style-9e0d37b579">${timeline}</div>
        </div>` : '<div class="alert alert-info">Log the pre-loading phase first to configure the transport type.</div>'}

      <!-- In-transit readings -->
      ${transitLogs.length ? `
        <div class="card csp-style-baba2a07b8">
          <div class="csp-style-21db3e41b1">In-Transit Pressure &amp; Condition Readings</div>
          <table class="data-table">
            <thead><tr><th>Date/Time</th><th>Location</th><th>Tank Pressure</th><th>Dew Pt</th><th>Ambient</th><th>Recorded By</th><th></th></tr></thead>
            <tbody>${transitRows}</tbody>
          </table>
        </div>` : ''}`;
  }

  /* ════════════════════════════════════════════════════════════════════
   *  PHASE FORM — adapts per phase
   * ════════════════════════════════════════════════════════════════════ */
  function openPhaseForm(transformerId, phase, existingId) {
    if (!Auth.canDo('manageOperations')) { toast('Permission denied', 'error'); return; }
    const existing = existingId ? TL.find(existingId) : null;
    const tx = DB.find('transformers', transformerId);
    if (existingId && (!existing || existing.transformerId !== transformerId || existing.phase !== phase)) return;
    const transportType = existing?.transportType || _getTxConfig(transformerId) || 'ROAD';

    Modal.open(
      `${_phaseLabel(phase)} — ${tx?.serialNumber || transformerId}`,
      _buildPhaseForm(transformerId, phase, transportType, existing),
      'lg'
    );

    // Wire transport type change for pre-loading
    if (phase === 'PRE_LOADING') {
      setTimeout(() => {
        const sel = document.getElementById('tl-transport-type');
        if (sel) sel.addEventListener('change', e => {
          const wrap = document.getElementById('tl-sfra-section');
          if (wrap) wrap.style.display = ['MULTIMODAL_SEA','MULTIMODAL_RAIL','AIR'].includes(e.target.value) ? '' : 'none';
        });
      }, 50);
    }
  }

  function openTransitReading(transformerId) {
    if (!Auth.canDo('manageOperations')) { toast('Permission denied', 'error'); return; }
    const transportType = _getTxConfig(transformerId);
    const phase = transportType === 'ROAD' ? 'IN_TRANSIT'
                : transportType === 'AIR' ? 'LEG_AIR'
                : transportType === 'MULTIMODAL_RAIL' ? 'LEG_RAIL'
                : 'LEG_AT_SEA';
    openPhaseForm(transformerId, phase, '');
  }

  function _buildPhaseForm(transformerId, phase, transportType, existing) {
    const allTx = DB.all('transformers').sort((a,b) => (a.serialNumber||'').localeCompare(b.serialNumber||''));
    const txOpts = allTx.map(t => `<option value="${t.id}" ${t.id===transformerId?'selected':''}>${t.serialNumber} — ${t.tagNumber||''}</option>`).join('');
    const isMultimodal = ['MULTIMODAL_SEA','MULTIMODAL_RAIL'].includes(transportType);
    const isAir = transportType === 'AIR';
    const phMeta = PHASE_META[phase] || {};
    const sfraPhase = phMeta.sfra;

    const now = new Date();
    const nowDT = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}T${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;

    let html = `
      <form id="tl-form" data-csp-onsubmit="${sealDelegatedAction`event.preventDefault(); ViewTransportationLog._save('${existing?.id||''}','${phase}')`}">
      <div class="form-section-title">Event Details</div>
      <div class="form-row">
        <div class="form-group"><label for="tl-tx">Transformer *</label><select id="tl-tx" ${existing ? 'disabled' : ''}>${txOpts}</select></div>
        <div class="form-group"><label>Phase</label><input class="csp-style-85caad1aac" type="text" value="${_phaseLabel(phase)}" readonly / aria-label="Phase"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="tl-dt">Date &amp; Time *</label><input type="datetime-local" id="tl-dt" value="${existing?.eventDate?.slice(0,16)||nowDT}" required /></div>
        <div class="form-group"><label for="tl-by">Performed By</label><input type="text" id="tl-by" value="${esc(existing?.performedBy || '')}" placeholder="Name / Designation" /></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label for="tl-location">Current Location / Checkpoint</label><input type="text" id="tl-location" value="${esc(existing?.currentLocation || '')}" placeholder="e.g. Nagpur, 320 km from factory" /></div>
        <div class="form-group"><label for="tl-status">Status</label>
          <select id="tl-status">
            ${['PENDING','IN_PROGRESS','COMPLETED','HOLD','SKIPPED'].map(s => `<option value="${s}" ${(existing?.status||'PENDING')===s?'selected':''}>${s.replace('_',' ')}</option>`).join('')}
          </select>
        </div>
      </div>`;

    /* ── PRE_LOADING specific ─── */
    if (phase === 'PRE_LOADING') {
      html += `
        <div class="form-section-title">Transport Configuration</div>
        <div class="form-row">
          <div class="form-group"><label for="tl-transport-type">Transport Type *</label>
            <select id="tl-transport-type" required>
              ${TRANSPORT_TYPES.map(t => `<option value="${t.value}" ${(existing?.transportType||transportType)===t.value?'selected':''}>${t.icon} ${t.label}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label for="tl-distance">Transport Distance (km)</label><input type="number" id="tl-distance" value="${esc(existing?.distanceKm || '')}" step="1" placeholder="e.g. 1400" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-eta-days">Estimated Travel Duration (days)</label><input type="number" id="tl-eta-days" value="${esc(existing?.estimatedDays || '')}" step="1" placeholder="e.g. 35" /></div>
          <div class="form-group"><label for="tl-vehicle">Vehicle / Vessel Type</label><input type="text" id="tl-vehicle" value="${esc(existing?.vehicleType || '')}" placeholder="e.g. Low-bed trailer, 18-axle SPMT" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-weight">Transformer Weight (kg)</label><input type="number" id="tl-weight" value="${existing?.weightKg || (DB.find('transformers',transformerId)?.totalWeightKg ?? DB.find('transformers',transformerId)?.weightKg) || ''}" step="1" /></div>
          <div class="form-group"><label for="tl-contractor">Transport Contractor</label><input type="text" id="tl-contractor" value="${esc(existing?.transportContractor || '')}" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-permit">Transport Permit Number</label><input type="text" id="tl-permit" value="${esc(existing?.transportPermitNo || '')}" /></div>
          <div class="form-group"><label for="tl-escort">Escort Required</label>
            <select id="tl-escort">
              <option value="NO" ${existing?.escortRequired==='NO'?'selected':''}>No</option>
              <option value="POLICE" ${existing?.escortRequired==='POLICE'?'selected':''}>Police Escort</option>
              <option value="PILOT_VEHICLE" ${existing?.escortRequired==='PILOT_VEHICLE'?'selected':''}>Pilot Vehicle</option>
              <option value="BOTH" ${existing?.escortRequired==='BOTH'?'selected':''}>Police + Pilot</option>
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group"><label for="tl-trailer-cap">Trailer capacity (t)</label><input id="tl-trailer-cap" type="number" min="0" step="any" value="${existing?.trailerCapacityT ?? ''}"></div>
          <div class="form-group"><label for="tl-trailer-axles">Trailer axles</label><input id="tl-trailer-axles" type="number" min="1" step="1" value="${existing?.trailerAxles ?? ''}"></div>
          <div class="form-group"><label for="tl-trailer-type">Trailer type</label><input id="tl-trailer-type" value="${esc(existing?.trailerType || '')}"></div>
        </div>

        <div class="form-section-title">Shock Recorder Details</div>
        <p class="csp-style-3f317733c4">
          Shock recorder must be mounted, reset and started before loading. After placement at final destination,
          switch off and return to OEM for analysis. Procedure: refer OEM instructions.
        </p>
        <div class="form-row">
          <div class="form-group"><label for="tl-sr-count">No. of Shock Recorders</label><input type="number" id="tl-sr-count" value="${existing?.shockRecorderCount??1}" min="0" /></div>
          <div class="form-group"><label for="tl-sr-make">Shock Recorder Make</label><input type="text" id="tl-sr-make" value="${esc(existing?.shockRecorderMake || '')}" placeholder="e.g. Shock Watch, SpotSee" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-sr-serial">Shock Recorder Serial No.(s)</label><input type="text" id="tl-sr-serial" value="${esc(existing?.shockRecorderSerial || '')}" placeholder="e.g. SW-2024-001, SW-2024-002" /></div>
          <div class="form-group"><label for="tl-sr-started">Recorder Started At (Date &amp; Time)</label><input type="datetime-local" id="tl-sr-started" value="${existing?.shockRecorderStartedAt?.slice(0,16)||''}" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-sr-status">Recorder Functionality Status</label>
            <select id="tl-sr-status">
              <option value="">Select</option>
              <option value="OK_ON" ${existing?.shockRecorderStartStatus==='OK_ON'?'selected':''}>OK — Unit ON, recording</option>
              <option value="FAULT" ${existing?.shockRecorderStartStatus==='FAULT'?'selected':''}>Fault — defective</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-sr-threshold">G-Threshold Setting (g)</label><input type="number" id="tl-sr-threshold" value="${esc(existing?.gThreshold || '')}" step="0.1" placeholder="Per OEM spec" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-sr-loc-count">No. of Shock Recorder Reading Locations</label>
            <input type="number" id="tl-sr-loc-count" min="1" value="${esc(existing?.shockReadingLocations || '')}" placeholder="Multimodal: one per mode shift" />
          </div>
          <div class="form-group"><label for="tl-press-loc-count">No. of Pressure Reading Locations</label>
            <input type="number" id="tl-press-loc-count" min="1" value="${esc(existing?.pressureReadingLocations || '')}" placeholder="Pressure / dew point / humidity points" />
          </div>
        </div>
        <div class="form-row">
          ${['X','Y','Z'].map(axis => `<div class="form-group"><label for="tl-alarm-${axis}">Impact alarm ${axis} (g)</label>
            <input id="tl-alarm-${axis}" type="number" min="0" step="any" value="${existing?.['impactAlarm'+axis] ?? ''}"></div>`).join('')}
        </div>
        <div class="form-row">
          ${['HV','LV','Tertiary'].map(axis => `<div class="form-group"><label for="tl-pre-ir-${axis}">${axis} IR (MΩ)</label>
            <input id="tl-pre-ir-${axis}" type="number" min="0" step="any" value="${existing?.['preloadIr'+axis] ?? ''}"></div>`).join('')}
        </div>
        <div class="form-row">
          ${['Before','After'].map(x => `<div class="form-group"><label for="tl-ir-pressure-${x}">Pressure ${x.toLowerCase()} IR (PSI)</label>
            <input id="tl-ir-pressure-${x}" type="number" min="0" step="any" value="${existing?.['irPressure'+x] ?? ''}"></div>`).join('')}
          <div class="form-group"><label for="tl-dp-accept">Dew point acceptance (°C)</label><input id="tl-dp-accept" type="number" step="any" value="${existing?.dewPointAcceptanceC ?? ''}"></div>
        </div>

        <div id="tl-sfra-section" data-csp-style="${isMultimodal||isAir?'':'display:none'}">
          <div class="form-section-title">SFRA at Factory (Baseline — Multimodal/Air)</div>
          <p class="csp-style-3f317733c4">
            For multimodal and air transport, SFRA should be conducted at the factory before dispatch as a baseline.
            This is then compared at each major transit leg transition and at final destination.
          </p>
          <div class="form-row">
            <div class="form-group"><label for="tl-sfra-done">SFRA Conducted at Factory</label>
              <select id="tl-sfra-done">
                <option value="">Select</option>
                <option value="YES" ${existing?.sfraAtFactory==='YES'?'selected':''}>Yes — report available</option>
                <option value="NO" ${existing?.sfraAtFactory==='NO'?'selected':''}>No — customer waiver</option>
                <option value="REQUIRED" ${existing?.sfraAtFactory==='REQUIRED'?'selected':''}>Required — pending</option>
              </select>
            </div>
            <div class="form-group"><label for="tl-sfra-date">SFRA Date at Factory</label><input type="date" id="tl-sfra-date" value="${esc(existing?.sfraFactoryDate || '')}" /></div>
          </div>
        </div>`;
    }

    /* ── Common: CFT-IR measurement (pre-loading and all transition points) ─── */
    if (['PRE_LOADING','LEG_SHIP_LOADING','LEG_PORT_UNLOADING','LEG_ROAD_TO_RAIL','LEG_AIRPORT_TO_SITE','AT_DESTINATION'].includes(phase)) {
      html += `
        <div class="form-section-title">CFT-IR Values &amp; Insulation Check</div>
        <p class="csp-style-3f317733c4">
          CFT-IR values measured at ambient temperature (temperature-sensitive). Reference values are factory test results.
          If IR values are unsatisfactory, the transformer must not be unloaded / proceed to next stage.
        </p>
        <div class="form-row">
          <div class="form-group"><label for="tl-cft-volt">CFT-IR Voltage (kV)</label><input type="number" id="tl-cft-volt" value="${existing?.cftVoltageKv||1.5}" step="0.1" /></div>
          <div class="form-group"><label for="tl-cft-amb">Ambient Temp at IR Test (°C)</label><input type="number" id="tl-cft-amb" value="${existing?.cftAmbientTempC??''}" step="0.1" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-ir-ccg">CC-G IR (MΩ)</label><input type="number" id="tl-ir-ccg" value="${existing?.irCCG??''}" step="0.1" /></div>
          <div class="form-group"><label for="tl-ir-clg">CL-G IR (MΩ)</label><input type="number" id="tl-ir-clg" value="${existing?.irCLG??''}" step="0.1" /></div>
          <div class="form-group"><label for="tl-ir-cccl">CC-CL IR (MΩ)</label><input type="number" id="tl-ir-cccl" value="${existing?.irCCCL??''}" step="0.1" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-ir-result">IR Result vs Factory Reference</label>
            <select id="tl-ir-result">
              <option value="">Pending</option>
              <option value="ACCEPTABLE" ${existing?.irComparisonResult==='ACCEPTABLE'?'selected':''}>Acceptable — within 5% of reference</option>
              <option value="MARGINAL" ${existing?.irComparisonResult==='MARGINAL'?'selected':''}>Marginal — 5–10% deviation, monitor</option>
              <option value="FAIL" ${existing?.irComparisonResult==='FAIL'?'selected':''}>Fail — &gt;10% or below minimum</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-ir-action">Action if Fail</label><input type="text" id="tl-ir-action" value="${esc(existing?.irFailAction || '')}" placeholder="e.g. Do not unload, contact OEM" /></div>
        </div>`;
    }

    /* ── Dry Air Pressurization (pre-loading and pressure checks) ─── */
    if (['PRE_LOADING','LEG_SHIP_LOADING','LEG_PORT_UNLOADING'].includes(phase)) {
      html += `
        <div class="form-section-title">Dry Air Pressurization &amp; Leakage Test</div>
        <p class="csp-style-3f317733c4">
          Pressurize with dry air. Check for 24 hours. Measure dew point at pressurization and again after 24 hours.
          If there is a drop in pressure, locate and plug leakage and re-check for 24 hours before loading.
        </p>
        <div class="form-row">
          <div class="form-group"><label for="tl-da-psi">Dry Air Pressure Applied (PSI)</label><input type="number" id="tl-da-psi" value="${existing?.dryAirPressurePsi??''}" step="0.1" /></div>
          <div class="form-group"><label for="tl-da-psi-24h">Pressure After 24 hrs (PSI)</label><input type="number" id="tl-da-psi-24h" value="${existing?.dryAirPressureAfter24hPsi??''}" step="0.1" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-dp-initial">Dew Point at Pressurization (°C)</label><input type="number" id="tl-dp-initial" value="${existing?.dewPointInitialC??''}" step="0.1" /></div>
          <div class="form-group"><label for="tl-dp-24h">Dew Point After 24 hrs (°C)</label><input type="number" id="tl-dp-24h" value="${existing?.dewPointAfter24hC??''}" step="0.1" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-leakage">Leakage Detected</label>
            <select id="tl-leakage">
              <option value="NO" ${existing?.leakageDetected==='NO'?'selected':''}>No leakage</option>
              <option value="YES_FIXED" ${existing?.leakageDetected==='YES_FIXED'?'selected':''}>Yes — located and fixed</option>
              <option value="YES_PENDING" ${existing?.leakageDetected==='YES_PENDING'?'selected':''}>Yes — pending fix (HOLD)</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-leak-loc">Leakage Location (if any)</label><input type="text" id="tl-leak-loc" value="${esc(existing?.leakageLocation || '')}" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-dp-make">Dew Point Meter Make</label><input type="text" id="tl-dp-make" value="${esc(existing?.dewPointMeterMake || '')}" placeholder="e.g. Vaisala HMT360" /></div>
          <div class="form-group"><label for="tl-dp-cal">Dew Point Meter Calibration Expiry</label><input type="date" id="tl-dp-cal" value="${esc(existing?.dewPointMeterCalibDate || '')}" /></div>
        </div>`;
    }

    /* ── In-transit periodic reading ─── */
    if (phase === 'IN_TRANSIT' || phase === 'LEG_AT_SEA' || phase === 'LEG_RAIL' || phase === 'LEG_AIR') {
      html += `
        <div class="form-section-title">Transit Condition Reading</div>
        <p class="csp-style-3f317733c4">
          Pressure is temperature-sensitive — record ambient temperature alongside pressure.
          Report transmitted to OEM. Any pressure drop must be investigated immediately.
        </p>
        <div class="form-row">
          <div class="form-group"><label for="tl-tank-psi">Tank Internal Pressure (PSI)</label><input type="number" id="tl-tank-psi" value="${existing?.tankPressurePsi??''}" step="0.1" /></div>
          <div class="form-group"><label for="tl-amb-temp">Ambient Temperature (°C)</label><input type="number" id="tl-amb-temp" value="${existing?.ambientTempC??''}" step="0.1" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-dp-transit">Dew Point (°C)</label><input type="number" id="tl-dp-transit" value="${existing?.dewPointC??''}" step="0.1" /></div>
          <div class="form-group"><label for="tl-odo">Odometer Reading / Distance Covered (km)</label><input type="number" id="tl-odo" value="${existing?.distanceCoveredKm??''}" step="1" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-psi-trend">Pressure Trend vs Previous</label>
            <select id="tl-psi-trend">
              <option value="">—</option>
              <option value="STABLE" ${existing?.pressureTrend==='STABLE'?'selected':''}>Stable (within tolerance)</option>
              <option value="SLIGHT_DROP" ${existing?.pressureTrend==='SLIGHT_DROP'?'selected':''}>Slight drop — monitoring</option>
              <option value="SIGNIFICANT_DROP" ${existing?.pressureTrend==='SIGNIFICANT_DROP'?'selected':''}>Significant drop — action required</option>
              <option value="INCREASING" ${existing?.pressureTrend==='INCREASING'?'selected':''}>Increasing (temperature rise)</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-vehicle-cond">Vehicle/Vessel Condition</label>
            <select id="tl-vehicle-cond">
              <option value="">—</option>
              <option value="OK" ${existing?.vehicleCondition==='OK'?'selected':''}>OK</option>
              <option value="MINOR_ISSUE" ${existing?.vehicleCondition==='MINOR_ISSUE'?'selected':''}>Minor issue</option>
              <option value="BREAKDOWN" ${existing?.vehicleCondition==='BREAKDOWN'?'selected':''}>Breakdown / delay</option>
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-oem-report">Report Sent to OEM</label>
            <select id="tl-oem-report">
              <option value="YES" ${existing?.reportSentToOEM==='YES'?'selected':''}>Yes</option>
              <option value="NO" ${existing?.reportSentToOEM==='NO'?'selected':''}>No</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-oem-ack">OEM Acknowledgement</label>
            <select id="tl-oem-ack">
              <option value="">Pending</option>
              <option value="OK" ${existing?.oemAcknowledgement==='OK'?'selected':''}>OK — no concerns</option>
              <option value="ACTION_REQUIRED" ${existing?.oemAcknowledgement==='ACTION_REQUIRED'?'selected':''}>Action required</option>
            </select>
          </div>
        </div>`;
    }

    /* ── SFRA at leg transitions ─── */
    if (sfraPhase) {
      html += `
        <div class="form-section-title">⚠️ SFRA Check at This Transition</div>
        <p class="csp-style-cc8f8ebbdc">
          Customer specification may require SFRA at each major leg transition. Results are compared with factory baseline
          to validate no winding deformation occurred during that transport leg.
        </p>
        <div class="form-row">
          <div class="form-group"><label for="tl-sfra-req">SFRA Required at This Leg</label>
            <select id="tl-sfra-req">
              <option value="NO" ${existing?.sfraRequiredAtLeg==='NO'?'selected':''}>No — not in customer spec</option>
              <option value="YES" ${existing?.sfraRequiredAtLeg==='YES'?'selected':''}>Yes — customer requirement</option>
              <option value="CIGRE" ${existing?.sfraRequiredAtLeg==='CIGRE'?'selected':''}>Yes — per CIGRE TF 15.01.09</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-sfra-status">SFRA Status at This Leg</label>
            <select id="tl-sfra-status">
              <option value="">Pending</option>
              <option value="PASS" ${existing?.sfraLegStatus==='PASS'?'selected':''}>PASS — correlation acceptable</option>
              <option value="FAIL" ${existing?.sfraLegStatus==='FAIL'?'selected':''}>FAIL — deviation found</option>
              <option value="SKIPPED" ${existing?.sfraLegStatus==='SKIPPED'?'selected':''}>Skipped — customer waiver</option>
            </select>
          </div>
        </div>`;
    }

    /* ── AT_DESTINATION specific ─── */
    if (phase === 'AT_DESTINATION') {
      html += `
        <div class="form-section-title">Arrival at Site — Pre-Unloading Checks</div>
        <p class="csp-style-3f317733c4">
          Check shock recorder status before unloading. If shock levels exceeded, do not unload — contact OEM.
          Check tank pressure and CFT-IR before deciding to unload.
        </p>
        <div class="form-row">
          <div class="form-group"><label for="tl-arr-date">Date of Receipt at Site</label><input type="date" id="tl-arr-date" value="${esc(existing?.dateOfReceiptAtSite || '')}" /></div>
          <div class="form-group"><label for="tl-first-insp">Date of 1st Inspection after Receipt</label><input type="date" id="tl-first-insp" value="${esc(existing?.dateOfFirstInspection || '')}" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-arr-psi">Tank Pressure on Arrival (PSI)</label><input type="number" id="tl-arr-psi" value="${existing?.tankPressureOnArrivalPsi??''}" step="0.1" /></div>
          <div class="form-group"><label for="tl-sr-arr-status">Shock Recorder Status on Arrival</label>
            <select id="tl-sr-arr-status">
              <option value="">Select</option>
              <option value="ON_NORMAL" ${existing?.shockRecorderArrivalStatus==='ON_NORMAL'?'selected':''}>ON — functioning normally</option>
              <option value="ON_TRIGGERED" ${existing?.shockRecorderArrivalStatus==='ON_TRIGGERED'?'selected':''}>ON — triggered (shocks recorded)</option>
              <option value="OFF" ${existing?.shockRecorderArrivalStatus==='OFF'?'selected':''}>OFF — not functioning</option>
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-unload-ok">Unloading Approved</label>
            <select id="tl-unload-ok">
              <option value="">Select</option>
              <option value="YES" ${existing?.unloadingApproved==='YES'?'selected':''}>Yes — cleared to unload</option>
              <option value="NO_HOLD" ${existing?.unloadingApproved==='NO_HOLD'?'selected':''}>No — HOLD, OEM review needed</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-cust-witness">Customer Inspection Witness</label><input type="text" id="tl-cust-witness" value="${esc(existing?.customerWitnessAtArrival || '')}" /></div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="tl-damage">Physical Damage Observed</label>
            <textarea id="tl-damage" rows="2" placeholder="Any physical damage to main tank, fabricated accessories or packing boxes — must be reported within 7 days of receipt">${existing?.physicalDamageNotes||''}</textarea>
          </div>
        </div>`;
    }

    /* ── AFTER_UNLOADING specific ─── */
    if (phase === 'AFTER_UNLOADING') {
      html += `
        <div class="form-section-title">After Placement on Foundation</div>
        <div class="form-row">
          <div class="form-group"><label for="tl-placed-date">Date Placed on Foundation</label><input type="date" id="tl-placed-date" value="${esc(existing?.datePlacedOnFoundation || '')}" /></div>
          <div class="form-group"><label for="tl-found-type">Foundation Type</label>
            <select id="tl-found-type">
              <option value="PERMANENT" ${existing?.foundationType==='PERMANENT'?'selected':''}>Permanent foundation</option>
              <option value="TEMPORARY" ${existing?.foundationType==='TEMPORARY'?'selected':''}>Temporary platform (1.5m clearance)</option>
            </select>
          </div>
        </div>
        <div class="form-section-title">Shock Recorder Removal</div>
        <p class="csp-style-3f317733c4">
          Switch off shock recorder after placing on foundation plinth. Send to OEM for analysis.
          Note: In India, unloading is manual and prone to shocks — the unloading itself may trigger the recorder.
        </p>
        <div class="form-row">
          <div class="form-group"><label for="tl-sr-off-dt">Shock Recorder Switched Off At</label><input type="datetime-local" id="tl-sr-off-dt" value="${existing?.shockRecorderRemovedAt?.slice(0,16)||''}" /></div>
          <div class="form-group"><label for="tl-sr-removed-by">Removed By</label><input type="text" id="tl-sr-removed-by" value="${esc(existing?.shockRecorderRemovedBy || '')}" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-sr-dispatch">Shock Recorder Dispatched to OEM</label>
            <select id="tl-sr-dispatch">
              <option value="PENDING" ${existing?.shockRecorderDispatchedToOEM==='PENDING'?'selected':''}>Pending</option>
              <option value="YES" ${existing?.shockRecorderDispatchedToOEM==='YES'?'selected':''}>Yes — dispatched</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-sr-dispatch-date">Dispatch Date</label><input type="date" id="tl-sr-dispatch-date" value="${esc(existing?.shockRecorderDispatchDate || '')}" /></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-sr-oemresult">OEM Analysis Result (when received)</label>
            <select id="tl-sr-oemresult">
              <option value="">Awaiting OEM report</option>
              <option value="NO_EXCESSIVE_SHOCKS" ${existing?.shockRecorderOEMResult==='NO_EXCESSIVE_SHOCKS'?'selected':''}>No excessive shocks recorded</option>
              <option value="SHOCKS_RECORDED" ${existing?.shockRecorderOEMResult==='SHOCKS_RECORDED'?'selected':''}>Shocks exceeding limit recorded — OEM action required</option>
            </select>
          </div>
        </div>
        <div class="form-section-title">Centering on Foundation</div>
        <div class="form-row">
          <div class="form-group"><label for="tl-centring">Tank Centring on Foundation</label>
            <select id="tl-centring">
              <option value="">Select</option>
              <option value="OK" ${existing?.tankCentring==='OK'?'selected':''}>OK — centred within tolerance</option>
              <option value="ADJUSTED" ${existing?.tankCentring==='ADJUSTED'?'selected':''}>Adjusted — re-centred</option>
              <option value="NOT_OK" ${existing?.tankCentring==='NOT_OK'?'selected':''}>Not OK — requires re-positioning</option>
            </select>
          </div>
          <div class="form-group"><label for="tl-levelness">Rail Levelness (mm)</label><input type="number" id="tl-levelness" value="${existing?.railLevelnessMm??''}" step="0.1" /></div>
        </div>
        <p class="csp-style-2988c16156">
          ⚠️ Any physical damage, missing/stolen items must be reported within 7 days of receipt at site.
          After 7 days it is considered site damage. Photographs mandatory.
        </p>`;
    }

    /* Route and handling evidence for each leg, including repeated transit readings. */
    if (phase !== 'PRE_LOADING' && phase !== 'AFTER_UNLOADING') {
      html += `<div class="form-row">${(LEG_FIELDS[phase] || []).map(([key,label]) => `
        <div class="form-group"><label for="tl-specific-${key}">${label}</label>
        <input id="tl-specific-${key}" value="${esc(existing?.legDetails?.[key] || '')}"></div>`).join('')}</div>`;
      html += `
        <div class="form-section-title">Route and handling evidence</div>
        <div class="form-row">
          <div class="form-group"><label for="tl-route-survey">Route survey reference</label><input id="tl-route-survey" value="${esc(existing?.routeSurveyRef || '')}"></div>
          <div class="form-group"><label for="tl-leg-permit">Permit reference</label><input id="tl-leg-permit" value="${esc(existing?.legPermitRef || '')}"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-leg-shock">Maximum recorded shock (g)</label><input id="tl-leg-shock" type="number" min="0" step="any" value="${existing?.legMaxShockG ?? ''}"></div>
          <div class="form-group"><label for="tl-leg-tilt">Maximum recorded tilt (°)</label><input id="tl-leg-tilt" type="number" min="0" max="180" step="any" value="${existing?.legMaxTiltDeg ?? ''}"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-leg-review">Recorder review</label><select id="tl-leg-review">
            <option value="">Pending</option>
            ${['ACCEPTABLE','INVESTIGATE','HOLD'].map(v => `<option value="${v}" ${existing?.legRecorderReview===v?'selected':''}>${v}</option>`).join('')}
          </select></div>
          <div class="form-group"><label for="tl-leg-ref">Recorder / photo evidence reference</label><input id="tl-leg-ref" value="${esc(existing?.legEvidenceRef || '')}"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="tl-leg-sfra-ref">SFRA report reference</label><input id="tl-leg-sfra-ref" value="${esc(existing?.legSfraReportRef || '')}"></div>
          <div class="form-group"><label for="tl-leg-sfra-result">SFRA comparison</label><select id="tl-leg-sfra-result">
            <option value="">Pending</option>
            ${['PASS','FAIL','WAIVED'].map(v => `<option value="${v}" ${existing?.legSfraComparison===v?'selected':''}>${v}</option>`).join('')}
          </select></div>
        </div>`;
    }

    /* ── General notes (all phases) ─── */
    html += `
      <div class="form-section-title">Notes &amp; Observations</div>
      <div class="form-row">
        <div class="form-group">
          <label for="tl-notes">Notes</label>
          <textarea id="tl-notes" rows="3" placeholder="Any anomalies, delays, special observations…">${existing?.notes||''}</textarea>
        </div>
      </div>
      <div class="csp-style-f1a7f8467d">
        <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button type="button" class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTransportationLog._save('${existing?.id||''}','${phase}')`}">
          ${existing?.id ? 'Update' : 'Save'} Entry
        </button>
      </div></form>`;

    return html;
  }

  /* ════════════════════════════════════════════════════════════════════
   *  COLLECT & SAVE
   * ════════════════════════════════════════════════════════════════════ */
  function _v(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function _n(id) { const v = _v(id); return v === '' ? null : Number(v); }

  function _save(editId, phase) {
    if (!Auth.canDo('manageOperations')) { toast('Permission denied', 'error'); return; }
    const form = document.getElementById('tl-form');
    if (form && !form.reportValidity()) return;
    const tx  = _v('tl-tx');
    const dt  = _v('tl-dt');
    if (!tx || !dt) { toast('Transformer and date/time are required', 'error'); return; }
    if (!Object.hasOwn(PHASE_META, phase) || !DB.find('transformers', tx)) return;
    if (editId && (TL.find(editId)?.transformerId !== tx || TL.find(editId)?.phase !== phase)) return;
    if (_n('tl-dp-initial') != null && _n('tl-dp-accept') != null &&
        _n('tl-dp-initial') > _n('tl-dp-accept')) {
      toast('Measured dew point exceeds the acceptance limit', 'warning');
      if (_v('tl-status') === 'COMPLETED') return;
    }

    const data = {
      transformerId:               tx,
      phase,
      eventDate:                   dt,
      status:                      _v('tl-status') || 'IN_PROGRESS',
      performedBy:                 _v('tl-by'),
      currentLocation:             _v('tl-location'),
      notes:                       _v('tl-notes'),
      // Pre-loading config
      transportType:               _v('tl-transport-type') || _getTxConfig(tx) || 'ROAD',
      distanceKm:                  _n('tl-distance'),
      estimatedDays:               _n('tl-eta-days'),
      vehicleType:                 _v('tl-vehicle'),
      weightKg:                    _n('tl-weight'),
      transportContractor:         _v('tl-contractor'),
      transportPermitNo:           _v('tl-permit'),
      escortRequired:              _v('tl-escort') || null,
      // Shock recorder
      shockRecorderCount:          _n('tl-sr-count'),
      shockRecorderMake:           _v('tl-sr-make'),
      shockRecorderSerial:         _v('tl-sr-serial'),
      shockRecorderStartedAt:      _v('tl-sr-started') || null,
      shockRecorderStartStatus:    _v('tl-sr-status') || null,
      gThreshold:                  _n('tl-sr-threshold'),
      // R1 review (Section 03): reading-location counts for multimodal moves
      shockReadingLocations:       _n('tl-sr-loc-count'),
      pressureReadingLocations:    _n('tl-press-loc-count'),
      // SFRA pre-loading
      sfraAtFactory:               _v('tl-sfra-done') || null,
      sfraFactoryDate:             _v('tl-sfra-date') || null,
      // CFT-IR
      cftVoltageKv:                _n('tl-cft-volt'),
      cftAmbientTempC:             _n('tl-cft-amb'),
      irCCG:                       _n('tl-ir-ccg'),
      irCLG:                       _n('tl-ir-clg'),
      irCCCL:                      _n('tl-ir-cccl'),
      irComparisonResult:          _v('tl-ir-result') || null,
      irFailAction:                _v('tl-ir-action'),
      // Dry air
      dryAirPressurePsi:           _n('tl-da-psi'),
      dryAirPressureAfter24hPsi:   _n('tl-da-psi-24h'),
      dewPointInitialC:            _n('tl-dp-initial'),
      dewPointAfter24hC:           _n('tl-dp-24h'),
      leakageDetected:             _v('tl-leakage') || null,
      leakageLocation:             _v('tl-leak-loc'),
      dewPointMeterMake:           _v('tl-dp-make'),
      dewPointMeterCalibDate:      _v('tl-dp-cal') || null,
      // Transit reading
      tankPressurePsi:             _n('tl-tank-psi'),
      ambientTempC:                _n('tl-amb-temp'),
      dewPointC:                   _n('tl-dp-transit'),
      distanceCoveredKm:           _n('tl-odo'),
      pressureTrend:               _v('tl-psi-trend') || null,
      vehicleCondition:            _v('tl-vehicle-cond') || null,
      reportSentToOEM:             _v('tl-oem-report') || null,
      oemAcknowledgement:          _v('tl-oem-ack') || null,
      // SFRA at leg
      sfraRequiredAtLeg:           _v('tl-sfra-req') || null,
      sfraLegStatus:               _v('tl-sfra-status') || null,
      // Arrival
      dateOfReceiptAtSite:         _v('tl-arr-date') || null,
      dateOfFirstInspection:       _v('tl-first-insp') || null,
      tankPressureOnArrivalPsi:    _n('tl-arr-psi'),
      shockRecorderArrivalStatus:  _v('tl-sr-arr-status') || null,
      unloadingApproved:           _v('tl-unload-ok') || null,
      customerWitnessAtArrival:    _v('tl-cust-witness'),
      physicalDamageNotes:         _v('tl-damage'),
      // After unloading
      datePlacedOnFoundation:      _v('tl-placed-date') || null,
      foundationType:              _v('tl-found-type') || null,
      shockRecorderRemovedAt:      _v('tl-sr-off-dt') || null,
      shockRecorderRemovedBy:      _v('tl-sr-removed-by'),
      shockRecorderDispatchedToOEM:_v('tl-sr-dispatch') || null,
      shockRecorderDispatchDate:   _v('tl-sr-dispatch-date') || null,
      shockRecorderOEMResult:      _v('tl-sr-oemresult') || null,
      tankCentring:                _v('tl-centring') || null,
      railLevelnessMm:             _n('tl-levelness'),
      routeSurveyRef:              _v('tl-route-survey'),
      legPermitRef:                _v('tl-leg-permit'),
      legMaxShockG:                _n('tl-leg-shock'),
      legMaxTiltDeg:               _n('tl-leg-tilt'),
      legRecorderReview:           _v('tl-leg-review'),
      legEvidenceRef:              _v('tl-leg-ref'),
      legSfraReportRef:            _v('tl-leg-sfra-ref'),
      legSfraComparison:           _v('tl-leg-sfra-result'),
    };
    if (phase === 'PRE_LOADING') {
      Object.assign(data, { trailerCapacityT: _n('tl-trailer-cap'), trailerAxles: _n('tl-trailer-axles'),
        trailerType: _v('tl-trailer-type'), dewPointAcceptanceC: _n('tl-dp-accept'),
        irPressureBefore: _n('tl-ir-pressure-Before'), irPressureAfter: _n('tl-ir-pressure-After') });
      for (const axis of ['X','Y','Z']) data['impactAlarm'+axis] = _n('tl-alarm-'+axis);
      for (const axis of ['HV','LV','Tertiary']) data['preloadIr'+axis] = _n('tl-pre-ir-'+axis);
    }
    if (LEG_FIELDS[phase]) {
      data.legDetails = Object.fromEntries(LEG_FIELDS[phase].map(([key]) => [key, _v('tl-specific-'+key)]));
    }

    const controls = {"status": "tl-status", "performedBy": "tl-by", "currentLocation": "tl-location", "notes": "tl-notes", "transportType": "tl-transport-type", "distanceKm": "tl-distance", "estimatedDays": "tl-eta-days", "vehicleType": "tl-vehicle", "weightKg": "tl-weight", "transportContractor": "tl-contractor", "transportPermitNo": "tl-permit", "escortRequired": "tl-escort", "shockRecorderCount": "tl-sr-count", "shockRecorderMake": "tl-sr-make", "shockRecorderSerial": "tl-sr-serial", "shockRecorderStartedAt": "tl-sr-started", "shockRecorderStartStatus": "tl-sr-status", "gThreshold": "tl-sr-threshold", "shockReadingLocations": "tl-sr-loc-count", "pressureReadingLocations": "tl-press-loc-count", "sfraAtFactory": "tl-sfra-done", "sfraFactoryDate": "tl-sfra-date", "cftVoltageKv": "tl-cft-volt", "cftAmbientTempC": "tl-cft-amb", "irCCG": "tl-ir-ccg", "irCLG": "tl-ir-clg", "irCCCL": "tl-ir-cccl", "irComparisonResult": "tl-ir-result", "irFailAction": "tl-ir-action", "dryAirPressurePsi": "tl-da-psi", "dryAirPressureAfter24hPsi": "tl-da-psi-24h", "dewPointInitialC": "tl-dp-initial", "dewPointAfter24hC": "tl-dp-24h", "leakageDetected": "tl-leakage", "leakageLocation": "tl-leak-loc", "dewPointMeterMake": "tl-dp-make", "dewPointMeterCalibDate": "tl-dp-cal", "tankPressurePsi": "tl-tank-psi", "ambientTempC": "tl-amb-temp", "dewPointC": "tl-dp-transit", "distanceCoveredKm": "tl-odo", "pressureTrend": "tl-psi-trend", "vehicleCondition": "tl-vehicle-cond", "reportSentToOEM": "tl-oem-report", "oemAcknowledgement": "tl-oem-ack", "sfraRequiredAtLeg": "tl-sfra-req", "sfraLegStatus": "tl-sfra-status", "dateOfReceiptAtSite": "tl-arr-date", "dateOfFirstInspection": "tl-first-insp", "tankPressureOnArrivalPsi": "tl-arr-psi", "shockRecorderArrivalStatus": "tl-sr-arr-status", "unloadingApproved": "tl-unload-ok", "customerWitnessAtArrival": "tl-cust-witness", "physicalDamageNotes": "tl-damage", "datePlacedOnFoundation": "tl-placed-date", "foundationType": "tl-found-type", "shockRecorderRemovedAt": "tl-sr-off-dt", "shockRecorderRemovedBy": "tl-sr-removed-by", "shockRecorderDispatchedToOEM": "tl-sr-dispatch", "shockRecorderDispatchDate": "tl-sr-dispatch-date", "shockRecorderOEMResult": "tl-sr-oemresult", "tankCentring": "tl-centring", "railLevelnessMm": "tl-levelness", "routeSurveyRef": "tl-route-survey", "legPermitRef": "tl-leg-permit", "legMaxShockG": "tl-leg-shock", "legMaxTiltDeg": "tl-leg-tilt", "legRecorderReview": "tl-leg-review", "legEvidenceRef": "tl-leg-ref", "legSfraReportRef": "tl-leg-sfra-ref", "legSfraComparison": "tl-leg-sfra-result"};
    for (const [key, id] of Object.entries(controls)) {
      if (!document.getElementById(id)) delete data[key];
    }
    if (phase !== 'PRE_LOADING') {
      delete data.transportType;
    }
    if (editId) {
      TL.update(editId, data);
      toast('Entry updated', 'success');
    } else {
      TL.create(data);
      toast('Entry saved', 'success');
    }
    Modal.close();
    render(tx);
  }

  function confirmDelete(id, tid) {
    if (!Auth.canDo('manageOperations')) { toast('Permission denied', 'error'); return; }
    if (Auth.refuseDelete(TL.find(id))) return;
    Modal.confirmDanger('Delete Entry', 'Delete this transport log entry?', () => _doDelete(id, tid));
  }

  function _doDelete(id, tid) {
    if (!Auth.canDo('manageOperations')) { toast('Permission denied', 'error'); return; }
    TL.remove(id);
    toast('Entry deleted', 'success');
    render(tid);
  }

  return {
    render,
    openPhaseForm,
    openTransitReading,
    confirmDelete,
    _save,
    _doDelete,
  };
})();
