/**
 * views/defects.js — Non-Conformance / Defect Tracker
 *
 * Allows engineers and QA to log defects found during commissioning,
 * track their severity and status, and record resolution details.
 *
 * Table: defects
 * Fields: id, workOrderId, stepId, defectCode, title, description,
 *         severity (CRITICAL/MAJOR/MINOR/OBSERVATION),
 *         status (OPEN/IN_PROGRESS/RESOLVED/CLOSED),
 *         foundById, foundAt, assignedToId, resolvedAt, resolutionNote,
 *         rootCause, createdAt, updatedAt
 */

const ViewDefects = globalThis.ViewDefects = (() => {

  const SEVERITIES = ['CRITICAL', 'MAJOR', 'MINOR', 'OBSERVATION'];
  const STATUSES   = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];

  /* ── Badge helpers (not in global STATUS_META, so inline) ───────────── */
  function severityBadge(sev) {
    const map = {
      CRITICAL:    'badge-red',
      MAJOR:       'badge-yellow',
      MINOR:       'badge-cyan',
      OBSERVATION: 'badge-gray',
    };
    return `<span class="badge ${map[sev] || 'badge-gray'}">${sev}</span>`;
  }

  function statusBadge(st) {
    const map = {
      OPEN:        'badge-red',
      IN_PROGRESS: 'badge-yellow',
      RESOLVED:    'badge-green',
      CLOSED:      'badge-gray',
    };
    return `<span class="badge ${map[st] || 'badge-gray'}">${st.replace('_', ' ')}</span>`;
  }

  /* ── Data helpers ────────────────────────────────────────────────────── */
  function allDefects()      { return DB.all('defects').sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))); }
  function byWorkOrder(woId) { return DB.filter('defects', d => d.workOrderId === woId).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))); }

  function nextDefectCode() {
    const max = DB.all('defects').reduce((mx, d) => {
      const m = /^D-(\d+)$/.exec(d.defectCode || '');
      return m ? Math.max(mx, parseInt(m[1], 10)) : mx;
    }, 0);
    return `D-${String(max + 1).padStart(3, '0')}`;
  }

  /* ── Render entry point ──────────────────────────────────────────────── */
  function render(woId) {
    if (woId) { renderForWorkOrder(woId); return; }
    renderPicker();
  }

  /* ── Picker: all work orders + defect counts ─────────────────────────── */
  function renderPicker() {
    setBreadcrumb([
      { label: 'Work Orders', href: '/workorders' },
      { label: 'Defects' },
    ]);

    const workOrders = WorkOrders.all();
    const canCreate  = Auth.canDo('updateStep');

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Defect Tracker</div>
          <div class="page-sub">Non-conformance records across all work orders</div>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Work Order</th><th>Transformer</th><th>Type</th><th>Status</th>
            <th class="csp-style-91a87015f4">Total Defects</th>
            <th class="csp-style-91a87015f4">Open</th>
            <th class="csp-style-91a87015f4">Critical</th>
            <th>Actions</th>
          </tr></thead>
          <tbody>
            ${workOrders.length === 0
              ? `<tr><td colspan="8"><div class="empty-state"><p>No work orders found</p></div></td></tr>`
              : workOrders.map(wo => {
                  const t        = Transformers.find(wo.transformerId);
                  const defects  = byWorkOrder(wo.id);
                  const open     = defects.filter(d => d.status === 'OPEN').length;
                  const critical = defects.filter(d => d.severity === 'CRITICAL').length;
                  return `<tr>
                    <td class="font-medium csp-style-d760798ee1"
                        data-csp-onclick="${sealDelegatedAction`ViewDefects.render('${wo.id}')`}">${wo.workOrderCode}</td>
                    <td class="text-sm">${t ? t.tagNumber : '—'}</td>
                    <td><span class="badge badge-purple">${wo.type.replace(/_/g, ' ')}</span></td>
                    <td>${badge(wo.status)}</td>
                    <td class="csp-style-91a87015f4">
                      ${defects.length > 0
                        ? `<span class="font-medium">${defects.length}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td class="csp-style-91a87015f4">
                      ${open > 0
                        ? `<span class="badge badge-red">${open}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td class="csp-style-91a87015f4">
                      ${critical > 0
                        ? `<span class="badge badge-red">${critical}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td>
                      <div class="table-action-cell">
                        <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDefects.render('${wo.id}')`}">${iconEye()} View</button>
                        ${canCreate ? `<button class="btn btn-primary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDefects.openAddModal('${wo.id}')`}">${iconPlus()} Add</button>` : ''}
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
          </tbody>
        </table>
      </div>
    `);
  }

  /* ── Defect list for a single work order ─────────────────────────────── */
  function renderForWorkOrder(woId) {
    const wo = WorkOrders.find(woId);
    if (!wo) { toast('Work order not found', 'danger'); Router.navigate('/workorders'); return; }

    const t            = Transformers.find(wo.transformerId);
    const allForWo     = byWorkOrder(woId);
    const viewKey      = `defects_${woId}`;
    const defects      = FilterChips.apply(viewKey, allForWo, { severity: SEVERITIES, status: STATUSES });
    const total        = allForWo.length;
    const open         = allForWo.filter(d => d.status === 'OPEN').length;
    const inProg       = allForWo.filter(d => d.status === 'IN_PROGRESS').length;
    const critical     = allForWo.filter(d => d.severity === 'CRITICAL').length;
    const resolved     = allForWo.filter(d => ['RESOLVED', 'CLOSED'].includes(d.status)).length;
    const canCreate    = Auth.canDo('updateStep');
    const isAdmin      = Auth.can(['ADMIN']);
    const visibleIds   = defects.map(d => d.id);
    const deletableIds = defects.filter(d => d.status === 'OPEN').map(d => d.id);

    setBreadcrumb([
      { label: 'Work Orders', href: '/workorders' },
      { label: wo.workOrderCode, href: `/workorders/${woId}` },
      { label: 'Defects' },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Defects — ${wo.workOrderCode}</div>
          <div class="page-sub">${t ? t.tagNumber : '—'} · Non-Conformance Tracker</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDefects.exportCsv('${woId}')`}">Export CSV</button>
          ${Print.btn(`Defects — ${wo.workOrderCode}`)}
          ${canCreate ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewDefects.openAddModal('${woId}')`}">${iconPlus()} New Defect</button>` : ''}
        </div>
      </div>

      <!-- Filter chips -->
      ${FilterChips.renderGroup(viewKey, 'severity', 'Severity', SEVERITIES)}
      ${FilterChips.renderGroup(viewKey, 'status',   'Status',   STATUSES, v => v.replace('_',' '))}

      <!-- Bulk actions toolbar -->
      ${isAdmin ? BulkActions.renderToolbar(viewKey, `
        <button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDefects.bulkDelete('${woId}','${viewKey}')`}">Delete selected</button>
      `) : ''}

      <!-- Summary KPI bar -->
      <div class="stats-row csp-style-3ffdc92604">
        <div class="stat-card">
          <div class="stat-value">${total}</div>
          <div class="stat-label">Total Defects</div>
        </div>
        <div class="stat-card stat-red">
          <div class="stat-value csp-style-2cb6eb9ba8">${open}</div>
          <div class="stat-label">Open</div>
        </div>
        <div class="stat-card stat-yellow">
          <div class="stat-value csp-style-30d76ad8f3">${inProg}</div>
          <div class="stat-label">In Progress</div>
        </div>
        <div class="stat-card stat-red">
          <div class="stat-value csp-style-2cb6eb9ba8">${critical}</div>
          <div class="stat-label">Critical</div>
        </div>
        <div class="stat-card stat-green">
          <div class="stat-value csp-style-79c0b3543a">${resolved}</div>
          <div class="stat-label">Resolved / Closed</div>
        </div>
      </div>

      ${defects.length === 0
        ? `<div class="empty-state empty-state-lg">
             <p>No defects logged for this work order</p>
             ${canCreate ? `<button class="btn btn-primary mt-3" data-csp-onclick="${sealDelegatedAction`ViewDefects.openAddModal('${woId}')`}">${iconPlus()} Log First Defect</button>` : ''}
           </div>`
        : `<div class="table-wrap">
             <table>
               <thead><tr>
                 ${isAdmin ? BulkActions.thCheckbox(viewKey, deletableIds) : ''}
                 <th>Code</th><th>Title</th><th>Severity</th><th>Status</th>
                 <th>Step</th><th>Found By</th><th>Found At</th>
                 <th>Assigned To</th><th>Resolved At</th><th>Actions</th>
               </tr></thead>
               <tbody>
                 ${defects.map(d => {
                   const foundBy   = d.foundById   ? Users.find(d.foundById)   : null;
                   const assignee  = d.assignedToId ? Users.find(d.assignedToId) : null;
                   const step      = d.stepId       ? CommissioningSteps.find(d.stepId) : null;
                   return `<tr>
                     ${isAdmin ? (d.status === 'OPEN' ? BulkActions.tdCheckbox(viewKey, d.id) : '<td></td>') : ''}
                     <td class="font-medium font-mono csp-style-86abdab991">${d.defectCode}</td>
                     <td>
                       <div class="font-medium">${esc(d.title)}</div>
                       ${d.description ? `<div class="text-sm csp-style-a292b030ad">${esc(d.description.slice(0, 80))}${d.description.length > 80 ? '…' : ''}</div>` : ''}
                     </td>
                     <td>${severityBadge(d.severity)}</td>
                     <td>${statusBadge(d.status)}</td>
                     <td class="text-sm">${step ? `${step.stepCode}` : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                     <td class="text-sm">${foundBy ? foundBy.fullName : '—'}</td>
                     <td class="text-sm">${fmtDate(d.foundAt)}</td>
                     <td class="text-sm">${assignee ? assignee.fullName : '<span class="csp-style-e5242a0e2c">Unassigned</span>'}</td>
                     <td class="text-sm">${d.resolvedAt ? fmtDate(d.resolvedAt) : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                     <td>
                       <div class="table-action-cell">
                         ${canCreate ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDefects.openUpdateModal('${d.id}')`}">${iconEdit()} Update</button>` : ''}
                         ${isAdmin && d.status === 'OPEN' ? `<button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDefects.deleteDefect('${d.id}','${woId}')`}">${iconTrash()}</button>` : ''}
                       </div>
                     </td>
                   </tr>`;
                 }).join('')}
               </tbody>
             </table>
           </div>`}
    `);
  }

  /* ── Add modal ────────────────────────────────────────────────────────── */
  function openAddModal(woId) {
    const wo    = WorkOrders.find(woId);
    if (!wo) { toast('Work order not found', 'danger'); return; }
    const steps = CommissioningSteps.byWorkOrder(woId);
    const users = Users.all();
    const nextCode = nextDefectCode();

    Modal.open('Log New Defect', `
      <form id="defect-add-form">
        <div class="form-row">
          <div class="form-group">
            <label>Defect Code</label>
            <input class="csp-style-d09139983e" value="${nextCode}" disabled aria-label="Defect Code">
          </div>
          <div class="form-group">
            <label for="defects-severity-1">Severity *</label>
            <select name="severity" required id="defects-severity-1">
              <option value="">Select severity</option>
              ${SEVERITIES.map(s => `<option value="${s}">${s}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="defects-category-2">Category</label>
            <select name="category" id="defects-category-2">
              <option value="">— Select —</option>
              <option>DESIGN</option><option>MANUFACTURING</option><option>INSTALLATION</option>
              <option>MATERIAL</option><option>WORKMANSHIP</option><option>ELECTRICAL</option>
              <option>MECHANICAL</option><option>OTHER</option>
            </select>
          </div>
          <div class="form-group">
            <label for="defects-defectSource-3">Source</label>
            <select name="defectSource" id="defects-defectSource-3">
              <option value="">— Select —</option>
              <option>INSPECTION</option><option>TEST</option><option>COMMISSIONING</option>
              <option>OPERATION</option><option>CUSTOMER_REPORT</option><option>AUDIT</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label for="defects-title-4">Title *</label>
          <input name="title" required placeholder="Brief description of the defect" id="defects-title-4">
        </div>
        <div class="form-group">
          <label for="defects-location-5">Location / Component</label>
          <input name="location" placeholder="e.g. HV Bushing, Tank Weld, OLTC, CT Secondary Terminal" id="defects-location-5">
        </div>
        <div class="form-group">
          <label for="defects-description-6">Description</label>
          <textarea name="description" rows="3" placeholder="Detailed description, observations, measurements…" id="defects-description-6"></textarea>
        </div>
        <div class="form-group">
          <label for="defects-rootCause-7">Root Cause Analysis</label>
          <textarea name="rootCause" rows="2" placeholder="Identified or suspected root cause…" id="defects-rootCause-7"></textarea>
        </div>
        <div class="form-group">
          <label for="defects-correctiveAction-8">Corrective Action</label>
          <textarea name="correctiveAction" rows="2" placeholder="Proposed or completed corrective action…" id="defects-correctiveAction-8"></textarea>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="defects-stepId-9">Related Step (optional)</label>
            <select name="stepId" id="defects-stepId-9">
              <option value="">— None —</option>
              ${steps.map(s => `<option value="${s.id}">${s.stepCode} — ${esc(s.title)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="defects-assignedToId-10">Assign To (optional)</label>
            <select name="assignedToId" id="defects-assignedToId-10">
              <option value="">— Unassigned —</option>
              ${users.map(u => `<option value="${u.id}">${esc(u.fullName)} (${roleLabel(u.role)})</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="defects-dueDate-11">Due Date</label>
            <input name="dueDate" type="date" id="defects-dueDate-11">
          </div>
          <div class="form-group">
            <label for="defects-costEstimate-12">Cost Estimate (₹)</label>
            <input name="costEstimate" type="number" min="0" step="any" placeholder="e.g. 25000" id="defects-costEstimate-12">
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Log Defect</button>
        </div>
      </form>
    `);

    document.getElementById('defect-add-form').addEventListener('submit', e => {
      e.preventDefault();
      createDefect(woId, new FormData(e.target));
    });
  }

  /* ── Create defect ────────────────────────────────────────────────────── */
  function createDefect(woId, fd) {
    if (!Auth.canDo('manageDefects') || !fd.get('title')?.trim() || !SEVERITIES.includes(fd.get('severity'))) {
      toast('Select a severity and enter a title', 'danger'); return;
    }
    const u = Auth.currentUser();
    const rec = DB.insert('defects', {
      workOrderId:    woId,
      stepId:         fd.get('stepId')       || null,
      defectCode:     nextDefectCode(),
      title:          fd.get('title'),
      description:    fd.get('description')  || null,
      severity:       fd.get('severity'),
      status:         'OPEN',
      foundById:      u.id,
      foundAt:        now(),
      assignedToId:   fd.get('assignedToId') || null,
      resolvedAt:     null,
      resolutionNote: null,
      rootCause:      fd.get('rootCause')      || null,
      category:       fd.get('category')       || null,
      defectSource:   fd.get('defectSource')   || null,
      location:       fd.get('location')       || null,
      correctiveAction: fd.get('correctiveAction') || null,
      dueDate:        fd.get('dueDate') ? new Date(fd.get('dueDate')).toISOString() : null,
      costEstimate:   parseFloat(fd.get('costEstimate')) || null,
    });
    DB.audit(u.id, 'Defect', rec.id, 'CREATE', null, rec);
    Modal.close();
    toast('Defect logged ✓', 'success');
    renderForWorkOrder(woId);
  }

  /* ── Update modal ────────────────────────────────────────────────────── */
  function openUpdateModal(defectId) {
    const d = DB.find('defects', defectId);
    if (!d) { toast('Defect not found', 'danger'); return; }
    const users = Users.all();

    Modal.open('Update Defect', `
      <div class="csp-style-0582f5408e">
        <div class="csp-style-467f969375">${d.defectCode} · Current status</div>
        <div class="csp-style-615b9ada2b">
          ${statusBadge(d.status)}
          ${severityBadge(d.severity)}
          <span class="font-medium">${esc(d.title)}</span>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label for="defect-upd-status">New Status *</label>
          <select id="defect-upd-status">
            ${STATUSES.map(s => `<option value="${s}" ${d.status === s ? 'selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="defect-upd-assignee">Assign To</label>
          <select id="defect-upd-assignee">
            <option value="">— Unassigned —</option>
            ${users.map(u => `<option value="${u.id}" ${d.assignedToId === u.id ? 'selected' : ''}>${esc(u.fullName)} (${roleLabel(u.role)})</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-group">
        <label for="defect-upd-rootcause">Root Cause</label>
        <input id="defect-upd-rootcause" value="${d.rootCause || ''}" placeholder="Identified root cause of the defect">
      </div>
      <div class="form-group">
        <label for="defect-upd-resolution">Resolution Note (required to resolve or close)</label>
        <textarea id="defect-upd-resolution" placeholder="Describe how the defect was resolved…">${d.resolutionNote || ''}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewDefects.updateDefect('${defectId}')`}">Save Changes</button>
      </div>
    `);
  }

  /* ── Update defect ────────────────────────────────────────────────────── */
  function updateDefect(defectId) {
    const d      = DB.find('defects', defectId);
    if (!d) { toast('Defect not found', 'danger'); return; }
    const u      = Auth.currentUser();
    const status = document.getElementById('defect-upd-status').value;
    const assignedToId = document.getElementById('defect-upd-assignee').value || null;
    const rootCause    = document.getElementById('defect-upd-rootcause').value  || null;
    const resolutionNote = document.getElementById('defect-upd-resolution').value.trim() || null;

    if (!Auth.canDo('manageDefects')) { toast('Permission denied', 'danger'); return; }
    if (!STATUSES.includes(status)) { toast('Invalid status', 'danger'); return; }
    if (d.status === 'CLOSED' && status !== 'CLOSED') { toast('Closed defects cannot be reopened here', 'danger'); return; }
    if (status === 'CLOSED' && d.status !== 'CLOSED' && (d.foundById === u?.id || Auth.wrote(d))) {
      toast('A different user must close the defect', 'danger'); return;
    }
    if (['RESOLVED', 'CLOSED'].includes(status) && !resolutionNote) {
      toast('Resolution note is required when resolving or closing a defect', 'danger');
      return;
    }

    const patch = { status, assignedToId, rootCause, resolutionNote };
    if (['RESOLVED', 'CLOSED'].includes(status) && !d.resolvedAt) {
      patch.resolvedAt = now();
    }
    if (!['RESOLVED', 'CLOSED'].includes(status)) {
      patch.resolvedAt = null;
    }

    const prev = { ...d };
    DB.update('defects', defectId, patch);
    DB.audit(u.id, 'Defect', defectId, 'UPDATE', prev, { ...d, ...patch });
    Modal.close();
    toast(`Defect → ${status.replace('_', ' ')}`, 'success');
    renderForWorkOrder(d.workOrderId);
  }

  /* ── Delete defect (with Undo) ────────────────────────────────────────── */
  async function deleteDefect(defectId, woId) {
    if (!Auth.can(['ADMIN'])) { toast('Only admins can delete defects', 'danger'); return; }
    const d = DB.find('defects', defectId);
    if (!d) { toast('Defect not found', 'danger'); return; }
    if (d.status !== 'OPEN') { toast('Only OPEN defects can be deleted', 'danger'); return; }

    const ok = await Confirm.ask(
      `Delete defect <strong>${d.defectCode}</strong> — &ldquo;${esc(d.title)}&rdquo;?`,
      { title: 'Delete defect', okLabel: 'Delete', danger: true },
    );
    if (!ok) return;

    const u = Auth.currentUser();
    const snapshot = JSON.parse(JSON.stringify(d));
    DB.audit(u.id, 'Defect', defectId, 'DELETE', d, null);
    DB.delete('defects', defectId);
    renderForWorkOrder(woId || d.workOrderId);
    Undo.offer(`Defect ${snapshot.defectCode} deleted`, () => {
      DB.restore('defects', snapshot);
      DB.audit(u.id, 'Defect', defectId, 'UNDO_DELETE', null, snapshot);
      renderForWorkOrder(woId || snapshot.workOrderId);
    });
  }

  /* ── Bulk delete defects ──────────────────────────────────────────────── */
  async function bulkDelete(woId, viewKey) {
    if (!Auth.can(['ADMIN'])) { toast('Only admins can delete defects', 'danger'); return; }
    const ids = BulkActions.selected(viewKey);
    if (!ids.length) { toast('Nothing selected', 'warning'); return; }

    const ok = await Confirm.ask(
      `Delete <strong>${ids.length}</strong> selected defect${ids.length === 1 ? '' : 's'}?`,
      { title: 'Bulk delete', okLabel: `Delete ${ids.length}`, danger: true },
    );
    if (!ok) return;

    const u = Auth.currentUser();
    const snapshots = [];
    ids.forEach(id => {
      const d = DB.find('defects', id);
      if (!d || d.status !== 'OPEN') return;
      snapshots.push(JSON.parse(JSON.stringify(d)));
      DB.audit(u.id, 'Defect', id, 'BULK_DELETE', d, null);
      DB.delete('defects', id);
    });
    BulkActions.clear(viewKey);
    renderForWorkOrder(woId);
    Undo.offer(`${snapshots.length} defect${snapshots.length === 1 ? '' : 's'} deleted`, () => {
      snapshots.forEach(s => DB.restore('defects', s));
      renderForWorkOrder(woId);
    });
  }

  /* ── Export defects to CSV ────────────────────────────────────────────── */
  function exportCsv(woId) {
    const wo = WorkOrders.find(woId);
    const defects = FilterChips.apply('defects_' + woId, byWorkOrder(woId), { severity: SEVERITIES, status: STATUSES });
    const rows = defects.map(d => ({
      code:       d.defectCode,
      title:      d.title,
      severity:   d.severity,
      status:     d.status,
      foundAt:    d.foundAt,
      foundBy:    d.foundById   ? (Users.find(d.foundById)?.fullName   || '') : '',
      assignedTo: d.assignedToId ? (Users.find(d.assignedToId)?.fullName || '') : '',
      resolvedAt: d.resolvedAt || '',
      rootCause:  d.rootCause   || '',
      description: d.description || '',
    }));
    if (!rows.length) { toast('No defects to export', 'warning'); return; }
    const headers = ['code','title','severity','status','foundAt','foundBy','assignedTo','resolvedAt','rootCause','description'];
    ExportUtils.csv(rows, headers, `defects_${wo?.workOrderCode || woId}.csv`);
    toast('CSV exported', 'success');
  }

  return {
    render,
    openAddModal,
    createDefect,
    openUpdateModal,
    updateDefect,
    deleteDefect,
    bulkDelete,
    exportCsv,
  };
})();
