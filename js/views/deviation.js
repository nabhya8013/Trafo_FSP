/**
 * deviation.js — Deviation Log
 * Records deviations from the commissioning procedure with reason, severity,
 * approval workflow, and link to a commissioning step.
 * Source: Service Software Development Rev 1 spec.
 */

const ViewDeviation = globalThis.ViewDeviation = (() => {

  const SEVERITY_LEVELS = [
    { value: 'MINOR',    label: 'Minor',    color: '#16a34a' },
    { value: 'MODERATE', label: 'Moderate', color: '#d97706' },
    { value: 'MAJOR',    label: 'Major',    color: '#dc2626' },
    { value: 'CRITICAL', label: 'Critical', color: '#7c3aed' },
  ];

  const STATUS_MAP = {
    OPEN:     'badge-yellow',
    PENDING_APPROVAL: 'badge-orange',
    APPROVED: 'badge-green',
    REJECTED: 'badge-red',
    CLOSED:   'badge-gray',
  };

  function severityBadge(s) {
    const meta = SEVERITY_LEVELS.find(l => l.value === s);
    return `<span class="badge" data-csp-style="background:${meta?.color||'#6b7280'}20;color:${meta?.color||'#6b7280'};border:1px solid ${meta?.color||'#6b7280'}40">${meta?.label||s}</span>`;
  }
  function statusBadge(s) { return `<span class="badge ${STATUS_MAP[s]||'badge-gray'}">${s?.replace(/_/g,' ')}</span>`; }

  /* ── Domain helpers ──────────────────────────────────────────── */
  const Deviations = {
    all()             { return DB.all('deviations').sort((a,b) => String(b.reportedAt || '').localeCompare(String(a.reportedAt || ''))); },
    find(id)          { return DB.find('deviations', id); },
    byWorkOrder(woid) { return DB.filter('deviations', d => d.workOrderId === woid); },
    byTransformer(tid){ return DB.filter('deviations', d => d.transformerId === tid); },
    create(data,actor){ const r=DB.insert('deviations',{...data,reportedAt:new Date().toISOString(),status:'OPEN'}); DB.audit(actor,'Deviation',r.id,'CREATE',null,r); return r; },
    update(id,patch,actor){ const p=DB.find('deviations',id); const r=DB.update('deviations',id,patch); DB.audit(actor,'Deviation',id,'UPDATE',p,r); return r; },
    delete(id,actor){ const p=DB.find('deviations',id); DB.audit(actor,'Deviation',id,'DELETE',p,null); return DB.delete('deviations',id); },
    submit(id,actor){ const p=DB.find('deviations',id); const r=DB.update('deviations',id,{status:'PENDING_APPROVAL',submittedAt:new Date().toISOString(),submittedBy:actor}); DB.audit(actor,'Deviation',id,'SUBMIT',p,r); return r; },
    reopen(id,actor){ const p=DB.find('deviations',id); const r=DB.update('deviations',id,{status:'OPEN'}); DB.audit(actor,'Deviation',id,'REOPEN',p,r); return r; },
    approve(id,remarks,actor){ const p=DB.find('deviations',id); const r=DB.update('deviations',id,{status:'APPROVED',approvedAt:new Date().toISOString(),approvedBy:actor,approvalRemarks:remarks}); DB.audit(actor,'Deviation',id,'APPROVE',p,r); return r; },
    reject(id,remarks,actor){ const p=DB.find('deviations',id); const r=DB.update('deviations',id,{status:'REJECTED',rejectedAt:new Date().toISOString(),rejectedBy:actor,rejectionRemarks:remarks}); DB.audit(actor,'Deviation',id,'REJECT',p,r); return r; },
    close(id,actor){ const p=DB.find('deviations',id); const r=DB.update('deviations',id,{status:'CLOSED',closedAt:new Date().toISOString(),closedBy:actor}); DB.audit(actor,'Deviation',id,'CLOSE',p,r); return r; },
  };

  function canApprove() { return Auth.can(['ADMIN', 'SERVICE_MANAGER']); }
  function canDeleteDev(d) { return Auth.canDelete(d) && ['OPEN', ...(Auth.can(['ADMIN']) ? ['PENDING_APPROVAL', 'REJECTED'] : [])].includes(d.status || 'OPEN'); }
  function isOwnDev(d, actor) {
    return d.submittedBy === actor || d.reportedById === actor || Auth.wrote(d) ||
      DB.filter('auditTrail', a => a.entityId === d.id && a.actorId === actor && a.action === 'SUBMIT').length > 0;
  }

  let _devNum = 0;
  function nextDevNum() {
    const all = Deviations.all();
    _devNum = all.length ? Math.max(...all.map(d => parseInt(d.deviationNumber?.replace(/\D/g,''))||0)) : 0;
    return 'DEV-' + String(_devNum + 1).padStart(4, '0');
  }

  /* ── Render ──────────────────────────────────────────────────── */
  function render(workOrderId) {
    if (workOrderId) { renderForWorkOrder(workOrderId); return; }
    renderPicker();
  }

  function renderPicker() {
    setBreadcrumb([{ label: 'Deviation Log' }]);
    const all  = Deviations.all();
    const open = all.filter(d => d.status === 'OPEN' || d.status === 'PENDING_APPROVAL').length;
    const crit = all.filter(d => d.severity === 'CRITICAL' || d.severity === 'MAJOR').length;

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Deviation Log</h2>
          <div class="page-sub">Procedure deviations with approval workflow</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewDeviation.openAdd()`}">+ Log Deviation</button>
        </div>
      </div>

      <div class="stats-grid csp-style-561f378bf0">
        <div class="stat-card">
          <div class="stat-label">Total</div>
          <div class="stat-value">${all.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Open / Pending</div>
          <div class="stat-value csp-style-488b9b9757">${open}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Major / Critical</div>
          <div class="stat-value csp-style-2056554381">${crit}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Approved</div>
          <div class="stat-value csp-style-7238926958">${all.filter(d=>d.status==='APPROVED').length}</div>
        </div>
      </div>

      <div class="filter-bar">
        <input class="csp-style-5af557a50a" type="search" id="dv-search" placeholder="Search deviation #, description…"
          data-csp-oninput="${sealDelegatedAction`ViewDeviation.applyFilter()`}">
        <select id="dv-filter-severity" aria-label="Filter by severity" data-csp-onchange="${sealDelegatedAction`ViewDeviation.applyFilter()`}">
          <option value="">All Severities</option>
          ${SEVERITY_LEVELS.map(l=>`<option value="${l.value}">${l.label}</option>`).join('')}
        </select>
        <select id="dv-status" data-csp-onchange="${sealDelegatedAction`ViewDeviation.applyFilter()`}">
          <option value="">All Statuses</option>
          <option value="OPEN">Open</option>
          <option value="PENDING_APPROVAL">Pending Approval</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
          <option value="CLOSED">Closed</option>
        </select>
      </div>

      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr>
              <th>Dev #</th>
              <th>Transformer / WO</th>
              <th>Severity</th>
              <th>Status</th>
              <th>Description</th>
              <th>Reported</th>
              <th>Reported By</th>
              <th></th>
            </tr></thead>
            <tbody id="dv-tbody"><tr><td colspan="8" class="text-center text-muted">Loading…</td></tr></tbody>
          </table>
        </div>
        <div id="dv-pagination"></div>
      </div>`);

    applyFilter();
  }

  function renderForWorkOrder(woid) {
    const wo = WorkOrders.find(woid);
    if (!wo) { renderMain('<div class="alert alert-danger">Work order not found.</div>'); return; }
    setBreadcrumb([{label:'Work Orders',href:'/workorders'},{label:wo.workOrderCode,href:`/workorders/${woid}`},{label:'Deviations'}]);
    const list = Deviations.byWorkOrder(woid);
    renderMain(`
      <div class="page-header">
        <div><h2 class="page-title">Deviations — ${wo.workOrderCode}</h2></div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewDeviation.openAdd('${woid}')`}">+ Log Deviation</button>
        </div>
      </div>
      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr><th>Dev #</th><th>Severity</th><th>Status</th><th>Description</th><th>Reported</th><th></th></tr></thead>
            <tbody>
              ${list.length===0?'<tr><td colspan="6" class="text-center text-muted">No deviations.</td></tr>':
                list.map(d=>`<tr>
                  <td>${d.deviationNumber||'—'}</td>
                  <td>${severityBadge(d.severity)}</td>
                  <td>${statusBadge(d.status)}</td>
                  <td class="csp-style-f55b647552">${esc(d.description||'—')}</td>
                  <td>${Fmt.date(d.reportedAt)}</td>
                  <td><button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewDeviation.renderDetail('${d.id}')`}">View</button></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`);
  }

  /* ── Detail ──────────────────────────────────────────────────── */
  function renderDetail(id) {
    const d  = Deviations.find(id);
    if (!d) { toast('Deviation not found.', 'error'); return; }
    const t  = Transformers.find(d.transformerId);
    const wo = WorkOrders.find(d.workOrderId);
    const actor = Auth.currentUser()?.id || 'system';
    setBreadcrumb([{label:'Deviation Log',href:'/deviations'},{label:d.deviationNumber||id}]);

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Deviation ${d.deviationNumber || ''}</h2>
          <div class="page-sub">${severityBadge(d.severity)} ${statusBadge(d.status)}</div>
        </div>
        <div class="page-actions">
          ${d.status==='OPEN' ? `
            <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewDeviation.openEdit('${id}')`}">Edit</button>
            <button class="btn btn-primary"   data-csp-onclick="${sealDelegatedAction`ViewDeviation._submit('${id}')`}">Submit for Approval</button>` : ''}
          ${d.status==='REJECTED' && Auth.canDelete(d) ? `
            <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewDeviation._reopen('${id}')`}">Reopen for Resubmission</button>` : ''}
          ${d.status==='PENDING_APPROVAL' && canApprove() && !isOwnDev(d, actor) ? `
            <button class="btn btn-primary"  data-csp-onclick="${sealDelegatedAction`ViewDeviation._approveModal('${id}')`}">Approve</button>
            <button class="btn btn-danger"   data-csp-onclick="${sealDelegatedAction`ViewDeviation._rejectModal('${id}')`}">Reject</button>` : ''}
          ${d.status==='APPROVED' && canApprove() ? `
            <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewDeviation._close('${id}')`}">Close Deviation</button>` : ''}
          ${canDeleteDev(d) ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewDeviation.confirmDelete('${id}')`}">Delete</button>` : ''}
        </div>
      </div>

      <div class="csp-style-f1117a4a4f">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Deviation Details</h3></div>
          <div class="card-body">
            ${kv('Deviation #',    d.deviationNumber || '—')}
            ${kv('Severity',       severityBadge(d.severity))}
            ${kv('Status',         statusBadge(d.status))}
            ${kv('Transformer',    t?.tagNumber || '—')}
            ${kv('Work Order',     wo?.workOrderCode || '—')}
            ${kv('Commissioning Step', esc(d.commissioningStepRef || '—'))}
            ${kv('Reported At',    Fmt.datetime(d.reportedAt))}
            ${kv('Reported By',    esc(d.reportedBy || '—'))}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Approval Trail</h3></div>
          <div class="card-body">
            ${d.submittedAt ? kv('Submitted', `${Fmt.datetime(d.submittedAt)} by ${d.submittedBy||'—'}`) : kv('Submitted', '—')}
            ${d.approvedAt  ? kv('Approved',  `${Fmt.datetime(d.approvedAt)}  by ${d.approvedBy||'—'}`)  : ''}
            ${d.rejectedAt  ? kv('Rejected',  `${Fmt.datetime(d.rejectedAt)}  by ${d.rejectedBy||'—'}`)  : ''}
            ${d.closedAt    ? kv('Closed',    `${Fmt.datetime(d.closedAt)}    by ${d.closedBy||'—'}`)    : ''}
            ${d.approvalRemarks  ? kv('Approval Remarks', esc(d.approvalRemarks))  : ''}
            ${d.rejectionRemarks ? kv('Rejection Reason', esc(d.rejectionRemarks)) : ''}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Description</h3></div>
          <div class="card-body"><p class="csp-style-5fac2a3318">${esc(d.description||'—')}</p></div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Root Cause &amp; Corrective Action</h3></div>
          <div class="card-body">
            <div class="csp-style-ef1483f157">Root Cause</div>
            <p class="csp-style-4b9b096ae5">${esc(d.rootCause||'—')}</p>
            <div class="csp-style-ef1483f157">Corrective Action</div>
            <p class="csp-style-530cb1814f">${esc(d.correctiveAction||'—')}</p>
          </div>
        </div>
      </div>`);
  }

  function kv(label, val) {
    return `<div class="csp-style-2a762785d8">
      <span class="csp-style-3dd4e0791a">${label}</span>
      <span class="csp-style-f8277db2d1">${val}</span>
    </div>`;
  }

  /* ── Add / Edit modal ────────────────────────────────────────── */
  function openAdd(workOrderId) {
    const tOpts  = Transformers.all().map(t=>`<option value="${t.id}">${t.tagNumber}</option>`).join('');
    const woOpts = WorkOrders.all().map(w=>`<option value="${w.id}" ${w.id===workOrderId?'selected':''}>${w.workOrderCode}</option>`).join('');

    Modal.open('Log Deviation', `
      <form class="csp-style-f1117a4a4f" id="dv-form" data-csp-onsubmit="${sealDelegatedAction`ViewDeviation.save(event)`}">
        <div class="form-group">
          <label for="dv-deviationNumber">Deviation Number</label>
          <input type="text" id="dv-deviationNumber" value="${nextDevNum()}" placeholder="Auto-generated">
        </div>
        <div class="form-group">
          <label for="dv-severity">Severity *</label>
          <select id="dv-severity" required>
            ${SEVERITY_LEVELS.map(l=>`<option value="${l.value}">${l.label}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="dv-transformerId">Transformer</label>
          <select id="dv-transformerId"><option value="">— select —</option>${tOpts}</select>
        </div>
        <div class="form-group">
          <label for="dv-workOrderId">Work Order</label>
          <select id="dv-workOrderId"><option value="">— none —</option>${woOpts}</select>
        </div>
        <div class="form-group csp-style-068a8ddc17">
          <label for="dv-commissioningStepRef">Commissioning Step Reference</label>
          <input type="text" id="dv-commissioningStepRef" placeholder="e.g. Step 3.4.2 — Insulation Resistance Test">
        </div>
        <div class="form-group">
          <label for="dv-reportedBy">Reported By *</label>
          <input type="text" id="dv-reportedBy" required value="${Auth.currentUser()?.fullName||''}">
        </div>
        <div class="form-group"></div>

        <div class="form-group csp-style-068a8ddc17">
          <label for="dv-description">Description *</label>
          <textarea id="dv-description" rows="3" required placeholder="What deviated from the procedure and how…"></textarea>
        </div>
        <div class="form-group csp-style-068a8ddc17">
          <label for="dv-rootCause">Root Cause</label>
          <textarea id="dv-rootCause" rows="2" placeholder="Why did this deviation occur?"></textarea>
        </div>
        <div class="form-group csp-style-068a8ddc17">
          <label for="dv-correctiveAction">Corrective Action</label>
          <textarea id="dv-correctiveAction" rows="2" placeholder="Steps taken or planned to correct…"></textarea>
        </div>

        <div class="csp-style-51c655c573">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Deviation</button>
        </div>
      </form>`);
  }

  function openEdit(id) {
    const d = Deviations.find(id);
    if (!d || d.status !== 'OPEN') return;
    openAdd(d.workOrderId);
    ['deviationNumber','severity','transformerId','workOrderId','commissioningStepRef',
     'reportedBy','description','rootCause','correctiveAction'].forEach(f => {
      const el = document.getElementById('dv-'+f);
      if (el) el.value = d[f] ?? '';
    });
    const form = document.getElementById('dv-form');
    if (form) form.dataset.editId = id;
  }

  function save(e) {
    e.preventDefault();
    const editId = document.getElementById('dv-form')?.dataset?.editId;
    if (editId && Deviations.find(editId)?.status !== 'OPEN') {
      toast('Only open deviations can be edited.', 'error');
      return;
    }
    const actor  = Auth.currentUser()?.id || 'system';

    const data = {
      deviationNumber:       document.getElementById('dv-deviationNumber')?.value.trim() || '',
      severity:              document.getElementById('dv-severity')?.value,
      transformerId:         document.getElementById('dv-transformerId')?.value || null,
      workOrderId:           document.getElementById('dv-workOrderId')?.value   || null,
      commissioningStepRef:  document.getElementById('dv-commissioningStepRef')?.value.trim() || null,
      reportedBy:            document.getElementById('dv-reportedBy')?.value.trim(),
      description:           document.getElementById('dv-description')?.value.trim(),
      rootCause:             document.getElementById('dv-rootCause')?.value.trim() || null,
      correctiveAction:      document.getElementById('dv-correctiveAction')?.value.trim() || null,
    };

    const { valid, errors } = Validate.check(data, {
      severity:    [Validate.required('Severity')],
      reportedBy:  [Validate.required('Reported By')],
      description: [Validate.required('Description')],
    });
    if (!valid) { Validate.showErrors(errors, document.getElementById('dv-form')); return; }

    if (!data.deviationNumber) data.deviationNumber = nextDevNum();
    if (Deviations.all().some(d => d.id !== editId && d.deviationNumber === data.deviationNumber)) {
      toast('Deviation number ' + data.deviationNumber + ' is already in use.', 'error');
      return;
    }

    if (editId) { Deviations.update(editId, data, actor); toast('Deviation updated.', 'success'); }
    else        { Deviations.create({ ...data, reportedById: actor }, actor); toast('Deviation logged.',  'success'); }

    Modal.close();
    renderPicker();
  }

  function _submit(id) {
    const d = Deviations.find(id);
    if (!d || d.status !== 'OPEN') return;
    const actor = Auth.currentUser()?.id || 'system';
    Deviations.submit(id, actor);
    toast('Deviation submitted for approval.', 'success');
    renderDetail(id);
  }

  function _reopen(id) {
    const d = Deviations.find(id);
    if (!d || d.status !== 'REJECTED' || !Auth.canDelete(d)) return;
    Deviations.reopen(id, Auth.currentUser().id);
    toast('Deviation reopened. Edit the details and submit for approval.', 'success');
    renderDetail(id);
  }

  function _approveModal(id) {
    Modal.open('Approve Deviation', `
      <div class="form-group">
        <label for="ap-remarks">Approval Remarks</label>
        <textarea id="ap-remarks" rows="3" placeholder="Optional remarks…"></textarea>
      </div>
      <div class="csp-style-b28325de19">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary"   data-csp-onclick="${sealDelegatedAction`ViewDeviation._doApprove('${id}')`}">Approve</button>
      </div>`);
  }

  function _doApprove(id) {
    const actor   = Auth.currentUser()?.id || 'system';
    const dv = Deviations.find(id);
    if (!dv || dv.status !== 'PENDING_APPROVAL') return;
    if (!canApprove()) { toast('Only Admin or Service Manager can approve deviations.', 'error'); return; }
    if (isOwnDev(dv, actor)) { toast('You cannot approve a deviation you reported or submitted.', 'error'); return; }
    const remarks = document.getElementById('ap-remarks')?.value.trim() || '';
    Deviations.approve(id, remarks, actor);
    Modal.close();
    toast('Deviation approved.', 'success');
    renderDetail(id);
  }

  function _rejectModal(id) {
    Modal.open('Reject Deviation', `
      <div class="form-group">
        <label for="rj-remarks">Rejection Reason *</label>
        <textarea id="rj-remarks" rows="3" required placeholder="Reason for rejection…"></textarea>
      </div>
      <div class="csp-style-b28325de19">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewDeviation._doReject('${id}')`}">Reject</button>
      </div>`);
  }

  function _doReject(id) {
    const remarks = document.getElementById('rj-remarks')?.value.trim();
    if (!remarks) { toast('Rejection reason is required.', 'error'); return; }
    const actor = Auth.currentUser()?.id || 'system';
    const dv = Deviations.find(id);
    if (!dv || dv.status !== 'PENDING_APPROVAL') return;
    if (!canApprove()) { toast('Only Admin or Service Manager can reject deviations.', 'error'); return; }
    if (isOwnDev(dv, actor)) { toast('You cannot reject a deviation you reported or submitted.', 'error'); return; }
    Deviations.reject(id, remarks, actor);
    Modal.close();
    toast('Deviation rejected.', 'success');
    renderDetail(id);
  }

  function _close(id) {
    if (Deviations.find(id)?.status !== 'APPROVED') return;
    const actor = Auth.currentUser()?.id || 'system';
    if (!canApprove()) { toast('Only Admin or Service Manager can close deviations.', 'error'); return; }
    Deviations.close(id, actor);
    toast('Deviation closed.', 'success');
    renderDetail(id);
  }

  function applyFilter(resetPage = false) {
    if (resetPage) Paginator.resetPage('deviation');
    const q   = (document.getElementById('dv-search')?.value || '').toLowerCase().trim();
    const sev = document.getElementById('dv-filter-severity')?.value || '';
    const sta = document.getElementById('dv-status')?.value   || '';

    let list = Deviations.all();
    if (q)   list = list.filter(d => [d.deviationNumber||'',d.description||''].some(f=>f.toLowerCase().includes(q)));
    if (sev) list = list.filter(d => d.severity === sev);
    if (sta) list = list.filter(d => d.status === sta);

    list = list.sort((a,b) => String(b.reportedAt || '').localeCompare(String(a.reportedAt || '')));
    const page = Paginator.paginate(list, 'deviation');

    const tbody = document.getElementById('dv-tbody');
    if (!tbody) return;
    if (page.items.length === 0) { tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">No deviations found.</td></tr>'; return; }
    tbody.innerHTML = page.items.map(d => {
      const t  = Transformers.find(d.transformerId);
      const wo = WorkOrders.find(d.workOrderId);
      return `<tr>
        <td>${d.deviationNumber||'—'}</td>
        <td><div class="csp-style-097602c1e9">${t?.tagNumber||'—'}</div><div class="csp-style-bc4e39aebc">${wo?.workOrderCode||''}</div></td>
        <td>${severityBadge(d.severity)}</td>
        <td>${statusBadge(d.status)}</td>
        <td class="csp-style-f55b647552" title="${esc(d.description||'')}">${esc(d.description||'—')}</td>
        <td>${Fmt.date(d.reportedAt)}</td>
        <td>${d.reportedBy||'—'}</td>
        <td class="csp-style-86abdab991">
          <button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewDeviation.renderDetail('${d.id}')`}">View</button>
          ${d.status==='OPEN'?`<button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewDeviation.openEdit('${d.id}')`}">Edit</button>`:''}
          ${canDeleteDev(d)?`<button class="btn btn-xs btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewDeviation.confirmDelete('${d.id}')`}">Del</button>`:''}
        </td>
      </tr>`;
    }).join('');

    const pag = document.getElementById('dv-pagination');
    if (pag) pag.innerHTML = Paginator.renderBar(page, 'deviation');
  }

  function confirmDelete(id) {
    const d = Deviations.find(id);
    if (!d) return;
    if (!canDeleteDev(d)) { toast('Only Admin can delete a deviation that is no longer open.', 'error'); return; }
    Modal.open('Confirm Delete', `
      <p>Delete deviation <strong>${d.deviationNumber||id}</strong>?</p>
      <div class="csp-style-b28325de19">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewDeviation._doDelete('${id}')`}">Delete</button>
      </div>`);
  }

  function _doDelete(id) {
    const dv = Deviations.find(id);
    if (!dv) return;
    if (!canDeleteDev(dv)) { toast('Only Admin can delete a deviation that is no longer open.', 'error'); return; }
    Deviations.delete(id, Auth.currentUser()?.id||'system');
    Modal.close();
    toast('Deviation deleted.', 'success');
    renderPicker();
  }

  return { render, renderDetail, renderPicker, renderForWorkOrder, openAdd, openEdit, save, applyFilter, confirmDelete, _doDelete, _submit, _reopen, _approveModal, _doApprove, _rejectModal, _doReject, _close };
})();
