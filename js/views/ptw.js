/**
 * views/ptw.js — Permit to Work management
 */

const ViewPTW = globalThis.ViewPTW = (() => {

  const PTW_STATUSES = ['DRAFT','ISSUED','ACTIVE','SUSPENDED','CLOSED'];
  const toLocalInput = v => { if (!v) return ''; const d = new Date(v); if (isNaN(d)) return ''; return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const HAZARD_TYPES = ['ELECTRICAL','HV','LV','MECHANICAL','CHEMICAL','HEIGHT','CONFINED_SPACE','HOT_WORK'];

  /* ── All PTWs ──────────────────────────────────────────────────────── */
  function render() {
    setBreadcrumb([{ label: 'Permits to Work' }]);
    const canIssue = Auth.canDo('issuePTW');

    const allPTWs = PermitsToWork.all().sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Permits to Work</div>
          <div class="page-sub">Safety authorization for high-risk field activities</div>
        </div>
        <div class="page-actions">
          ${canIssue ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPTW.openCreate(null)`}">${iconPlus()} Issue PTW</button>` : ''}
        </div>
      </div>
      <div class="filter-bar">
        <select id="ptw-status" data-csp-onchange="${sealDelegatedAction`ViewPTW.applyFilter()`}">
          <option value="">All Statuses</option>
          ${PTW_STATUSES.map(s => `<option>${s}</option>`).join('')}
        </select>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Permit No.</th><th>Work Order</th><th>Hazards</th><th>Issued To</th>
            <th>Valid From</th><th>Valid To</th><th>Status</th><th>Actions</th>
          </tr></thead>
          <tbody id="ptw-tbody"></tbody>
        </table>
      </div>
    `);
    applyFilter();
  }

  /* ── Per Work Order ────────────────────────────────────────────────── */
  function renderForWorkOrder(workOrderId) {
    const wo = WorkOrders.find(workOrderId);
    if (!wo) { toast('Work order not found', 'danger'); Router.navigate('/ptw'); return; }
    const ptws = PermitsToWork.byWorkOrder(workOrderId);
    const canIssue = Auth.canDo('issuePTW');

    setBreadcrumb([
      { label:'Work Orders', href:'/workorders' },
      { label: wo.workOrderCode, href:`/workorders/${workOrderId}` },
      { label:'PTW' },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Permits — ${wo.workOrderCode}</div>
          <div class="page-sub">Safety permits for this work order</div>
        </div>
        <div class="page-actions">
          ${canIssue ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPTW.openCreate('${workOrderId}')`}">${iconPlus()} Issue PTW</button>` : ''}
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/workorders/${workOrderId}')`}">← Back to WO</button>
        </div>
      </div>
      ${ptws.length === 0
        ? `<div class="empty-state"><p>No permits issued for this work order</p>
           ${canIssue ? `<button class="btn btn-primary mt-3" data-csp-onclick="${sealDelegatedAction`ViewPTW.openCreate('${workOrderId}')`}">${iconPlus()} Issue First PTW</button>`:''}</div>`
        : `<div class="table-wrap"><table>
            <thead><tr>
              <th>Permit No.</th><th>Hazards</th><th>Issued To</th>
              <th>Valid From</th><th>Valid To</th><th>Status</th><th>Actions</th>
            </tr></thead>
            <tbody>${renderPTWRows(ptws)}</tbody>
          </table></div>`}
    `);
  }

  function applyFilter() {
    const st = document.getElementById('ptw-status')?.value || '';
    let list = PermitsToWork.all().sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    if (st) list = list.filter(p => p.status === st);
    const tbody = document.getElementById('ptw-tbody');
    if (tbody) tbody.innerHTML = renderPTWRows(list);
  }

  function renderPTWRows(list) {
    if (list.length === 0) return `<tr><td colspan="8"><div class="empty-state"><p>No permits found</p></div></td></tr>`;
    return list.map(p => {
      const wo    = WorkOrders.find(p.workOrderId);
      const issuedTo = Users.find(p.issuedToId);
      const hazards  = (p.hazardType || []).join(', ');
      const isExpired= new Date(p.validTo) < new Date();
      return `<tr>
        <td class="font-medium">${p.permitNumber}</td>
        <td class="text-sm">${wo ? wo.workOrderCode : '—'}</td>
        <td class="text-sm">${hazards||'—'}</td>
        <td class="text-sm">${issuedTo ? issuedTo.fullName : '—'}</td>
        <td class="text-sm">${fmtDateTime(p.validFrom)}</td>
        <td class="text-sm ${isExpired?'text-red-600':''}">${fmtDateTime(p.validTo)}</td>
        <td>${badge(p.status)}${isExpired&&p.status==='ACTIVE'?' <span class="badge badge-red">Expired</span>':''}</td>
        <td>
          <div class="table-action-cell">
            <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewPTW.openViewDetails('${p.id}')`}">${iconEye()} View</button>
            ${Auth.canDo('issuePTW') && p.status === 'DRAFT' ? `<button class="btn btn-outline btn-sm" data-csp-onclick="${sealDelegatedAction`ViewPTW.openEdit('${p.id}')`}">${iconEdit()} Edit</button>` : ''}
            ${Auth.canDo('issuePTW') && p.status !== 'CLOSED' ? `
              ${p.status === 'DRAFT' && !Auth.wrote(p) ? `<button class="btn btn-success btn-sm" data-csp-onclick="${sealDelegatedAction`ViewPTW.updateStatus('${p.id}','ISSUED','${p.workOrderId}')`}">Issue</button>` : ''}
              ${p.status === 'ISSUED' ? `<button class="btn btn-success btn-sm" data-csp-onclick="${sealDelegatedAction`ViewPTW.updateStatus('${p.id}','ACTIVE','${p.workOrderId}')`}">Activate</button>` : ''}
              ${p.status === 'ACTIVE' ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewPTW.updateStatus('${p.id}','SUSPENDED','${p.workOrderId}')`}">Suspend</button>` : ''}
              ${p.status !== 'CLOSED' ? `<button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewPTW.updateStatus('${p.id}','CLOSED','${p.workOrderId}')`}">Close</button>` : ''}
            ` : ''}
          </div>
        </td>
      </tr>`;
    }).join('');
  }

  /* ── Create PTW ────────────────────────────────────────────────────── */
  async function loadAssignees() {
    try {
      const result = await TFSPApi.listPtwAssignees();
      return result.items || [];
    } catch (error) {
      toast('Could not load permit assignees. Try again.', 'danger');
      return null;
    }
  }

  async function openCreate(presetWorkOrderId) {
    const engineers = await loadAssignees();
    if (!engineers) return;
    const workOrders = WorkOrders.all().filter(w => ['ASSIGNED','IN_PROGRESS'].includes(w.status));
    const count = PermitsToWork.all().length + 1;
    const permitNum = `PTW-${new Date().getFullYear()}-${String(count).padStart(3,'0')}`;

    Modal.open('Issue Permit to Work', `
      <form id="ptw-form">
        <div class="form-row">
          <div class="form-group">
            <label for="ptw-permitNumber-1">Permit Number</label>
            <input name="permitNumber" value="${permitNum}" readonly id="ptw-permitNumber-1">
          </div>
          <div class="form-group">
            <label for="ptw-workOrderId-2">Work Order *</label>
            <select name="workOrderId" required id="ptw-workOrderId-2">
              <option value="">Select work order</option>
              ${workOrders.map(w => `<option value="${w.id}" ${presetWorkOrderId===w.id?'selected':''}>${w.workOrderCode} (${w.type.replace(/_/g,' ')})</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Hazard Types (select all applicable)</label>
          <div class="csp-style-fac90180e8">
            ${HAZARD_TYPES.map(h => `
              <label class="csp-style-676edf0084">
                <input type="checkbox" name="hazard_${h}" value="${h}"> ${h}
              </label>`).join('')}
          </div>
        </div>
        <div class="form-group">
          <label for="ptw-workDescription-3">Work Description *</label>
          <textarea name="workDescription" rows="3" placeholder="Detailed description of work to be performed, equipment involved…" required id="ptw-workDescription-3"></textarea>
        </div>
        <div class="form-group">
          <label for="ptw-precautions-4">Precautions</label>
          <textarea name="precautions" placeholder="List safety precautions, one per line…" id="ptw-precautions-4"></textarea>
        </div>
        <div class="form-group">
          <label for="ptw-isolationPointsText-5">Isolation Points</label>
          <textarea name="isolationPointsText" rows="2" placeholder="List all isolation points, one per line (e.g. CB-11kV-Bus1, DS-132kV-Line2)…" id="ptw-isolationPointsText-5"></textarea>
        </div>
        <div class="form-row csp-style-e9520ddd6e">
          <label class="csp-style-9847d51d56">
            <input class="csp-style-30e741d98e" type="checkbox" name="electricalIsolationConfirmed"> Electrical Isolation Confirmed
          </label>
          <label class="csp-style-9847d51d56">
            <input class="csp-style-30e741d98e" type="checkbox" name="mechanicalIsolationConfirmed"> Mechanical Isolation Confirmed
          </label>
        </div>
        <div class="form-group">
          <label>PPE Required (select all)</label>
          <div class="csp-style-fac90180e8">
            ${['HARD_HAT','SAFETY_GLASSES','GLOVES','HV_GLOVES','FACE_SHIELD','SAFETY_BOOTS','ARC_FLASH_SUIT','HARNESS'].map(p => `
              <label class="csp-style-676edf0084">
                <input type="checkbox" name="ppe_${p}" value="${p}"> ${p.replace(/_/g,' ')}
              </label>`).join('')}
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="ptw-riskLevel-6">Risk Level</label>
            <select name="riskLevel" id="ptw-riskLevel-6">
              <option value="LOW">Low</option><option value="MEDIUM">Medium</option>
              <option value="HIGH">High</option><option value="EXTREME">Extreme</option>
            </select>
          </div>
          <div class="form-group">
            <label class="csp-style-27946a4576" for="ptw-safetyObserverName-7">
              <input class="csp-style-30e741d98e" type="checkbox" name="safetyObserverRequired"> Safety Observer Required
            </label>
            <input class="csp-style-25747e0cf7" name="safetyObserverName" placeholder="Observer name (if required)" id="ptw-safetyObserverName-7">
          </div>
        </div>
        <div class="csp-style-f2962d4d3d">
          <label class="csp-style-7125c7acad">
            <input class="csp-style-30e741d98e" type="checkbox" name="rescuePlanBriefed"> Rescue Plan Briefed
          </label>
        </div>
        <div class="form-group">
          <label for="ptw-issuedToId-8">Issued To *</label>
          <select name="issuedToId" required id="ptw-issuedToId-8">
            <option value="">${engineers.length ? 'Select engineer' : 'No eligible assignees available'}</option>
            ${engineers.map(e => `<option value="${e.id}">${esc(e.fullName)} (${roleLabel(e.role)})</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="ptw-validFrom-9">Valid From *</label>
            <input name="validFrom" type="datetime-local" required value="${toLocalInput(new Date())}" id="ptw-validFrom-9">
          </div>
          <div class="form-group">
            <label for="ptw-validTo-10">Valid To *</label>
            <input name="validTo" type="datetime-local" required value="${toLocalInput(new Date(Date.now()+8*3600000))}" id="ptw-validTo-10">
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">${iconShield()} Issue Permit</button>
        </div>
      </form>
    `, 'lg');
    document.getElementById('ptw-form').addEventListener('submit', e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const hazards = HAZARD_TYPES.filter(h => fd.get(`hazard_${h}`));
      const precs   = (fd.get('precautions')||'').split('\n').filter(Boolean);
      const vf = new Date(fd.get('validFrom')), vt = new Date(fd.get('validTo'));
      if (isNaN(vf) || isNaN(vt) || vt <= vf) { toast('Valid To must be after Valid From', 'error'); return; }
      PermitsToWork.create({
        workOrderId:   fd.get('workOrderId'),
        permitNumber:  fd.get('permitNumber'),
        hazardType:    hazards,
        precautions:   precs,
        isolationPoints: {},
        authorizedById: Auth.currentUser().id,
        issuedToId:    fd.get('issuedToId'),
        validFrom:     fd.get('validFrom') ? new Date(fd.get('validFrom')).toISOString() : now(),
        validTo:       fd.get('validTo')   ? new Date(fd.get('validTo')).toISOString()   : now(),
        status:        'DRAFT',
        workDescription:              fd.get('workDescription') || null,
        isolationPointsText:          fd.get('isolationPointsText') || null,
        electricalIsolationConfirmed: !!fd.get('electricalIsolationConfirmed'),
        mechanicalIsolationConfirmed: !!fd.get('mechanicalIsolationConfirmed'),
        ppeRequired:                  ['HARD_HAT','SAFETY_GLASSES','GLOVES','HV_GLOVES','FACE_SHIELD','SAFETY_BOOTS','ARC_FLASH_SUIT','HARNESS'].filter(p => fd.get(`ppe_${p}`)),
        riskLevel:                    fd.get('riskLevel') || 'LOW',
        safetyObserverRequired:       !!fd.get('safetyObserverRequired'),
        safetyObserverName:           fd.get('safetyObserverName') || null,
        rescuePlanBriefed:            !!fd.get('rescuePlanBriefed'),
      }, Auth.currentUser().id);
      Modal.close();
      toast('Permit to Work created', 'success');
      if (presetWorkOrderId) renderForWorkOrder(presetWorkOrderId);
      else render();
    });
  }

  function updateStatus(id, newStatus, workOrderId) {
    if (!Auth.canDo('issuePTW')) { toast('Not permitted', 'danger'); return; }
    const cur = PermitsToWork.find(id);
    if (!cur) return;
    const NEXT = { DRAFT: ['ISSUED', 'CLOSED'], ISSUED: ['ACTIVE', 'CLOSED'], ACTIVE: ['SUSPENDED', 'CLOSED'], SUSPENDED: ['CLOSED'] };
    if (!(NEXT[cur.status] || []).includes(newStatus)) { toast('Invalid status change', 'danger'); render(); return; }
    if (newStatus === 'ISSUED' && Auth.wrote(cur)) { toast('Someone other than the person who prepared this permit must issue it', 'danger'); return; }
    if (newStatus === 'ISSUED' && !cur.hazardType?.length) { toast('Identify the hazards before issuing the permit', 'danger'); return; }
    if (['ISSUED','ACTIVE'].includes(newStatus) && (!cur.workDescription?.trim() ||
        !cur.issuedToId || !cur.validFrom || !cur.validTo ||
        !Number.isFinite(Date.parse(cur.validFrom)) || !Number.isFinite(Date.parse(cur.validTo)) ||
        Date.parse(cur.validTo) <= Date.parse(cur.validFrom) ||
        (cur.safetyObserverRequired && !cur.safetyObserverName?.trim()))) {
      toast('Complete permit details, validity dates and required observer before issuing or activating', 'danger'); return;
    }
    if (newStatus === 'ACTIVE' && Date.parse(cur.validFrom) > Date.now()) {
      toast('Permit is not valid yet', 'danger'); return;
    }
    if ((newStatus === 'ISSUED' || newStatus === 'ACTIVE') && cur.validTo && new Date(cur.validTo) <= new Date()) {
      toast('Permit validity has expired - edit Valid To before issuing/activating', 'danger');
      return;
    }
    PermitsToWork.update(id, { status: newStatus }, Auth.currentUser().id);
    toast(`PTW → ${newStatus}`, 'success');
    if (workOrderId && location.hash.includes(workOrderId)) renderForWorkOrder(workOrderId);
    else render();
  }

  /* ── View Details modal ────────────────────────────────────────────── */
  function openViewDetails(ptwId) {
    const p = PermitsToWork.find(ptwId);
    if (!p) return;
    const wo       = WorkOrders.find(p.workOrderId);
    const issuedTo = Users.find(p.issuedToId);
    const authBy   = Users.find(p.authorizedById);
    const isExpired= p.validTo && new Date(p.validTo) < new Date();

    const row = (label, val) =>
      `<div class="info-item"><div class="info-label">${label}</div><div class="info-value">${val || '—'}</div></div>`;

    Modal.open(`PTW — ${p.permitNumber}`, `
      <div class="csp-style-1c321992d4">
        ${badge(p.status)}
        ${isExpired && p.status !== 'CLOSED' ? '<span class="badge badge-red">Expired</span>' : ''}
        <span class="text-muted csp-style-a726b01e4d">Risk: <strong>${p.riskLevel || 'LOW'}</strong></span>
      </div>

      <div class="info-grid csp-style-363cdaa22c">
        ${row('Work Order', wo?.workOrderCode)}
        ${row('Issued To', issuedTo?.fullName)}
        ${row('Authorized By', authBy?.fullName)}
        ${row('Valid From', fmtDateTime(p.validFrom))}
        ${row('Valid To', fmtDateTime(p.validTo))}
        ${row('Risk Level', p.riskLevel)}
        ${row('Safety Observer', p.safetyObserverRequired ? (p.safetyObserverName || 'Required') : 'Not Required')}
        ${row('Rescue Plan Briefed', p.rescuePlanBriefed ? '✅ Yes' : '❌ No')}
        ${row('Elec. Isolation Confirmed', p.electricalIsolationConfirmed ? '✅ Yes' : '—')}
        ${row('Mech. Isolation Confirmed', p.mechanicalIsolationConfirmed ? '✅ Yes' : '—')}
      </div>

      ${p.hazardType?.length ? `
        <div class="csp-style-248fd4434b">
          <div class="form-label csp-style-495e1c8674">Hazard Types</div>
          <div class="csp-style-02eb5a1db4">
            ${(p.hazardType||[]).map(h=>`<span class="badge badge-red">${h}</span>`).join('')}
          </div>
        </div>` : ''}

      ${p.ppeRequired?.length ? `
        <div class="csp-style-248fd4434b">
          <div class="form-label csp-style-495e1c8674">PPE Required</div>
          <div class="csp-style-02eb5a1db4">
            ${(p.ppeRequired||[]).map(pp=>`<span class="badge badge-blue">${pp.replace(/_/g,' ')}</span>`).join('')}
          </div>
        </div>` : ''}

      ${p.workDescription ? `
        <div class="csp-style-248fd4434b">
          <div class="form-label">Work Description</div>
          <div class="csp-style-4e40fb523f">${p.workDescription}</div>
        </div>` : ''}

      ${p.precautions?.length ? `
        <div class="csp-style-248fd4434b">
          <div class="form-label">Precautions</div>
          <ul class="csp-style-ee88ebdd5c">
            ${(p.precautions||[]).map(pc=>`<li>${pc}</li>`).join('')}
          </ul>
        </div>` : ''}

      ${p.isolationPointsText ? `
        <div class="csp-style-248fd4434b">
          <div class="form-label">Isolation Points</div>
          <pre class="csp-style-38bba16d5f">${p.isolationPointsText}</pre>
        </div>` : ''}

      <div class="csp-style-9739fc5457">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Close</button>
      </div>
    `, 'lg');
  }

  /* ── Edit PTW (DRAFT only) ─────────────────────────────────────────── */
  async function openEdit(ptwId) {
    const p = PermitsToWork.find(ptwId);
    if (!p) return;
    if (p.status !== 'DRAFT') { toast('Only DRAFT permits can be edited', 'warning'); return; }
    const engineers = await loadAssignees();
    if (!engineers) return;
    const workOrders = WorkOrders.all().filter(w => ['ASSIGNED','IN_PROGRESS'].includes(w.status));
    const curWo = WorkOrders.find(p.workOrderId);
    if (curWo && !workOrders.some(w => w.id === curWo.id)) workOrders.unshift(curWo);

    Modal.open('Edit Permit to Work', `
      <form id="ptw-edit-form">
        <div class="form-row">
          <div class="form-group">
            <label>Permit Number</label>
            <input class="csp-style-d09139983e" value="${p.permitNumber}" disabled aria-label="Permit Number">
          </div>
          <div class="form-group">
            <label for="ptw-workOrderId-11">Work Order *</label>
            <select name="workOrderId" required id="ptw-workOrderId-11">
              ${workOrders.map(w => `<option value="${w.id}" ${w.id===p.workOrderId?'selected':''}>${w.workOrderCode} (${w.type.replace(/_/g,' ')})</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Hazard Types</label>
          <div class="csp-style-fac90180e8">
            ${HAZARD_TYPES.map(h => `
              <label class="csp-style-676edf0084">
                <input type="checkbox" name="hazard_${h}" value="${h}" ${(p.hazardType||[]).includes(h)?'checked':''}> ${h}
              </label>`).join('')}
          </div>
        </div>
        <div class="form-group">
          <label for="ptw-workDescription-12">Work Description *</label>
          <textarea name="workDescription" rows="3" required id="ptw-workDescription-12">${p.workDescription||''}</textarea>
        </div>
        <div class="form-group">
          <label for="ptw-precautions-13">Precautions</label>
          <textarea name="precautions" id="ptw-precautions-13">${(p.precautions||[]).join('\n')}</textarea>
        </div>
        <div class="form-group">
          <label for="ptw-isolationPointsText-14">Isolation Points</label>
          <textarea name="isolationPointsText" rows="2" id="ptw-isolationPointsText-14">${p.isolationPointsText||''}</textarea>
        </div>
        <div class="form-row csp-style-e9520ddd6e">
          <label class="csp-style-9847d51d56">
            <input class="csp-style-30e741d98e" type="checkbox" name="electricalIsolationConfirmed" ${p.electricalIsolationConfirmed?'checked':''}> Electrical Isolation Confirmed
          </label>
          <label class="csp-style-9847d51d56">
            <input class="csp-style-30e741d98e" type="checkbox" name="mechanicalIsolationConfirmed" ${p.mechanicalIsolationConfirmed?'checked':''}> Mechanical Isolation Confirmed
          </label>
        </div>
        <div class="form-group">
          <label>PPE Required</label>
          <div class="csp-style-fac90180e8">
            ${['HARD_HAT','SAFETY_GLASSES','GLOVES','HV_GLOVES','FACE_SHIELD','SAFETY_BOOTS','ARC_FLASH_SUIT','HARNESS'].map(pp => `
              <label class="csp-style-676edf0084">
                <input type="checkbox" name="ppe_${pp}" value="${pp}" ${(p.ppeRequired||[]).includes(pp)?'checked':''}> ${pp.replace(/_/g,' ')}
              </label>`).join('')}
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="ptw-riskLevel-15">Risk Level</label>
            <select name="riskLevel" id="ptw-riskLevel-15">
              ${['LOW','MEDIUM','HIGH','EXTREME'].map(rl => `<option value="${rl}" ${p.riskLevel===rl?'selected':''}>${rl}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="ptw-issuedToId-16">Issued To *</label>
            <select name="issuedToId" required id="ptw-issuedToId-16">
              <option value="" ${!engineers.some(e => e.id === p.issuedToId) ? 'selected' : ''}>${engineers.length ? 'Select engineer' : 'No eligible assignees available'}</option>
              ${engineers.map(e => `<option value="${e.id}" ${e.id===p.issuedToId?'selected':''}>${esc(e.fullName)} (${roleLabel(e.role)})</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="csp-style-f2962d4d3d">
          <label class="csp-style-7125c7acad">
            <input class="csp-style-30e741d98e" type="checkbox" name="safetyObserverRequired" ${p.safetyObserverRequired?'checked':''}> Safety Observer Required
          </label>
          <label class="csp-style-7125c7acad">
            <input class="csp-style-30e741d98e" type="checkbox" name="rescuePlanBriefed" ${p.rescuePlanBriefed?'checked':''}> Rescue Plan Briefed
          </label>
        </div>
        <div class="form-group">
          <label for="ptw-safetyObserverName-17">Safety Observer Name</label>
          <input name="safetyObserverName" value="${p.safetyObserverName||''}" placeholder="Observer name (if required)" id="ptw-safetyObserverName-17">
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="ptw-validFrom-18">Valid From *</label>
            <input name="validFrom" type="datetime-local" required value="${toLocalInput(p.validFrom)}" id="ptw-validFrom-18">
          </div>
          <div class="form-group">
            <label for="ptw-validTo-19">Valid To *</label>
            <input name="validTo" type="datetime-local" required value="${toLocalInput(p.validTo)}" id="ptw-validTo-19">
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Changes</button>
        </div>
      </form>
    `, 'lg');

    document.getElementById('ptw-edit-form').addEventListener('submit', e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const hazards = HAZARD_TYPES.filter(h => fd.get(`hazard_${h}`));
      const precs   = (fd.get('precautions')||'').split('\n').filter(Boolean);
      const vf = new Date(fd.get('validFrom')), vt = new Date(fd.get('validTo'));
      if (isNaN(vf) || isNaN(vt) || vt <= vf) { toast('Valid To must be after Valid From', 'error'); return; }
      const patch   = {
        workOrderId:                  fd.get('workOrderId') || p.workOrderId,
        hazardType:                   hazards,
        precautions:                  precs,
        workDescription:              fd.get('workDescription') || null,
        isolationPointsText:          fd.get('isolationPointsText') || null,
        electricalIsolationConfirmed: !!fd.get('electricalIsolationConfirmed'),
        mechanicalIsolationConfirmed: !!fd.get('mechanicalIsolationConfirmed'),
        ppeRequired:                  ['HARD_HAT','SAFETY_GLASSES','GLOVES','HV_GLOVES','FACE_SHIELD','SAFETY_BOOTS','ARC_FLASH_SUIT','HARNESS'].filter(pp => fd.get(`ppe_${pp}`)),
        riskLevel:                    fd.get('riskLevel') || 'LOW',
        issuedToId:                   fd.get('issuedToId') || p.issuedToId,
        safetyObserverRequired:       !!fd.get('safetyObserverRequired'),
        safetyObserverName:           fd.get('safetyObserverName') || null,
        rescuePlanBriefed:            !!fd.get('rescuePlanBriefed'),
        validFrom:                    fd.get('validFrom') ? new Date(fd.get('validFrom')).toISOString() : p.validFrom,
        validTo:                      fd.get('validTo')   ? new Date(fd.get('validTo')).toISOString()   : p.validTo,
      };
      PermitsToWork.update(ptwId, patch, Auth.currentUser().id);
      Modal.close();
      toast('PTW updated ✓', 'success');
      if (location.hash.includes(p.workOrderId)) renderForWorkOrder(p.workOrderId);
      else render();
    });
  }

  return { render, renderForWorkOrder, openCreate, openEdit, openViewDetails, updateStatus, applyFilter };
})();
