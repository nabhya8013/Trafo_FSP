/**
 * views/commissioning.js — Commissioning Step detail + checklist
 */

const ViewCommissioning = globalThis.ViewCommissioning = (() => {

  const STEP_STATUSES = ['PENDING','IN_PROGRESS','PASSED','FAILED','WAIVED','BLOCKED_BY_ENV'];

  /* ── Step detail page ──────────────────────────────────────────────── */
  function renderStep(workOrderId, stepId) {
    const wo   = WorkOrders.find(workOrderId);
    const step = CommissioningSteps.find(stepId);
    if (!wo || !step) { toast('Step not found','danger'); Router.navigate('/workorders'); return; }

    const t    = Transformers.find(wo.transformerId);
    const proj = Projects.find(wo.projectId || (t && t.projectId));
    const asgn = step.assignedToId ? Users.find(step.assignedToId) : null;
    const tests = TestRecords.byStep(stepId);
    const checks= ChecklistItems.byStep(stepId);
    const canUpdate = Auth.canDo('updateStep');
    const canTest   = Auth.canDo('addTestRecord');

    setBreadcrumb([
      { label:'Work Orders', href:'/workorders' },
      { label: wo.workOrderCode, href: `/workorders/${workOrderId}` },
      { label: `Step ${step.sequence}: ${step.stepCode}` },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Step ${step.sequence} — ${esc(step.title)}</div>
          <div class="page-sub">${step.stepCode} · WO: ${wo.workOrderCode}</div>
        </div>
        <div class="page-actions">
          ${canUpdate ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewCommissioning.openStatusUpdate('${stepId}','${workOrderId}')`}">${iconEdit()} Update Status</button>` : ''}
          ${canTest ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTestRecords.openAdd('${stepId}','${workOrderId}')`}">${iconPlus()} Add Test Result</button>` : ''}
        </div>
      </div>

      <!-- Step info -->
      <div class="card mb-4">
        <div class="card-header"><h3>Step Information</h3>${badge(step.status)}</div>
        <div class="card-body">
          <div class="info-grid">
            <div class="info-item"><div class="info-label">Step Code</div><div class="info-value">${step.stepCode}</div></div>
            <div class="info-item"><div class="info-label">Sequence</div><div class="info-value">#${step.sequence}</div></div>
            <div class="info-item"><div class="info-label">Standard Reference</div><div class="info-value">${step.standardRef||'—'}</div></div>
            <div class="info-item"><div class="info-label">Mandatory</div><div class="info-value">${step.isMandatory?'Yes':'No'}</div></div>
            <div class="info-item"><div class="info-label">Assignee</div><div class="info-value">${asgn?asgn.fullName:'Unassigned'}</div></div>
            <div class="info-item"><div class="info-label">Started</div><div class="info-value">${fmtDateTime(step.startedAt)}</div></div>
            <div class="info-item"><div class="info-label">Completed</div><div class="info-value">${fmtDateTime(step.completedAt)}</div></div>
          </div>
          <div class="csp-style-2239d6d55d">
            <div class="info-label">Description</div>
            <div class="csp-style-29ec2649a6">${esc(step.description)}</div>
          </div>
          ${step.notes ? `<div class="alert alert-info mt-3">${esc(step.notes)}</div>` : ''}
        </div>
      </div>

      <div class="tab-bar">
        <div class="tab-item active" id="tab-tests" data-csp-onclick="${sealDelegatedAction`showTab('tests')`}">Test Records <span class="tab-count">${tests.length}</span></div>
        <div class="tab-item" id="tab-checks" data-csp-onclick="${sealDelegatedAction`showTab('checks')`}">Checklist <span class="tab-count">${checks.length}</span></div>
      </div>

      <!-- Test records -->
      <div id="panel-tests">
        ${tests.length === 0
          ? `<div class="empty-state"><p>No test records yet</p>${canTest ? `<button class="btn btn-primary mt-3" data-csp-onclick="${sealDelegatedAction`ViewTestRecords.openAdd('${stepId}','${workOrderId}')`}">${iconPlus()} Add First Test</button>`:''}</div>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Type</th><th>Result</th><th>Measured</th><th>Standard</th><th>Conducted By</th><th>Date</th></tr></thead>
              <tbody>
                ${tests.map(r => {
                  const by = Users.find(r.conductedById);
                  return `<tr>
                    <td class="font-medium">${r.testType}</td>
                    <td>${badge(r.resultStatus)}</td>
                    <td>${r.measuredValue != null ? `${r.measuredValue} ${esc(r.unit||'')}` : '—'}</td>
                    <td>${r.standardLimit != null ? `${r.standardLimit} ${esc(r.unit||'')}` : '—'}</td>
                    <td class="text-sm">${by ? by.fullName : '—'}</td>
                    <td class="text-sm">${fmtDate(r.conductedAt)}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table></div>`}
      </div>

      <!-- Checklist -->
      <div id="panel-checks" class="hidden">
        ${checks.length === 0
          ? `<div class="empty-state"><p>No checklist items</p>${canUpdate ? `<button class="btn btn-primary mt-3" data-csp-onclick="${sealDelegatedAction`ViewCommissioning.openAddChecklistItem('${stepId}','${workOrderId}')`}">${iconPlus()} Add Item</button>`:''}</div>`
          : `<div>
              ${canUpdate ? `<div class="mb-3"><button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewCommissioning.openAddChecklistItem('${stepId}','${workOrderId}')`}">${iconPlus()} Add Item</button></div>` : ''}
              <div class="table-wrap"><table>
                <thead><tr><th>Code</th><th>Item</th><th>Blocking</th><th>Response</th><th>Observation</th><th>Action</th></tr></thead>
                <tbody>
                  ${checks.map(c => `<tr>
                    <td class="text-sm font-medium">${c.itemCode}</td>
                    <td>${esc(c.description)}</td>
                    <td>${c.isBlocking ? '<span class="badge badge-red">Yes</span>' : '<span class="badge badge-gray">No</span>'}</td>
                    <td>${c.response ? badge(c.response) : '<span class="text-gray-400">—</span>'}</td>
                    <td class="text-sm">${c.observation||'—'}</td>
                    <td>
                      ${canUpdate ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewCommissioning.respondChecklist('${c.id}','${stepId}','${workOrderId}')`}">${iconEdit()} Respond</button>` : ''}
                    </td>
                  </tr>`).join('')}
                </tbody>
              </table></div>
            </div>`}
      </div>
    `);
  }

  function showTab(tab) {
    document.getElementById('tab-tests').classList.toggle('active', tab === 'tests');
    document.getElementById('tab-checks').classList.toggle('active', tab === 'checks');
    document.getElementById('panel-tests').classList.toggle('hidden', tab !== 'tests');
    document.getElementById('panel-checks').classList.toggle('hidden', tab !== 'checks');
  }

  /* ── Status update modal ──────────────────────────────────────────── */
  function openStatusUpdate(stepId, workOrderId) {
    const s = CommissioningSteps.find(stepId);
    const users = Users.all();
    Modal.open('Update Step Status', `
      <div class="form-group">
        <label for="step-new-status">Status</label>
        <select id="step-new-status">
          ${STEP_STATUSES.map(st => `<option ${s.status===st?'selected':''}>${st}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label for="step-assignee">Assignee</label>
        <select id="step-assignee">
          <option value="">Unassigned</option>
          ${users.map(u => `<option value="${u.id}" ${s.assignedToId===u.id?'selected':''}>${esc(u.fullName)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label for="step-notes">Notes / Remarks</label>
        <textarea id="step-notes" placeholder="Optional observations or remarks…">${esc(s.notes||'')}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewCommissioning.saveStatusUpdate('${stepId}','${workOrderId}')`}">Save</button>
      </div>
    `);
  }

  function saveStatusUpdate(stepId, workOrderId) {
    const step = CommissioningSteps.find(stepId);
    if (!Auth.canDo('updateStep') || !step || step.workOrderId !== workOrderId) { toast('Step update not permitted.', 'error'); return; }
    const newStatus  = document.getElementById('step-new-status').value;
    if (!STEP_STATUSES.includes(newStatus)) { toast('Invalid step status.', 'error'); return; }
    const assigneeId = document.getElementById('step-assignee').value;
    const notes      = document.getElementById('step-notes').value;
    const u = Auth.currentUser();
    const prev = CommissioningSteps.find(stepId);
    if (newStatus === 'PASSED') {
      const bad = ChecklistItems.byStep(stepId).filter(c => c.isBlocking && !['YES', 'NA'].includes(c.response));
      if (bad.length) {
        toast(`Cannot pass: blocking checklist item(s) unresolved — ${bad.map(c => c.itemCode).join(', ')}`, 'error');
        return;
      }
    }
    const patch = {
      status:       newStatus,
      assignedToId: assigneeId || null,
      notes:        notes || null,
    };
    if (newStatus === 'IN_PROGRESS' && !prev.startedAt) {
      patch.startedAt = now();
    }
    if (['PASSED','FAILED','WAIVED'].includes(newStatus)) {
      if (prev.status !== newStatus || !prev.completedAt) patch.completedAt = now();
    } else {
      patch.completedAt = null;
    }
    CommissioningSteps.update(stepId, patch, u.id);
    Modal.close();
    toast(`Step → ${newStatus.replace(/_/g,' ')}`, 'success');
    renderStep(workOrderId, stepId);
  }

  /* ── Add step modal ────────────────────────────────────────────────── */
  function openAddStep(workOrderId) {
    const users = Users.all();
    const existing = CommissioningSteps.byWorkOrder(workOrderId);
    const nextSeq  = existing.length + 1;
    Modal.open('Add Commissioning Step', `
      <form id="step-form">
        <div class="form-row">
          <div class="form-group">
            <label for="commissioning-stepCode-1">Step Code *</label>
            <input name="stepCode" required placeholder="PC-001" id="commissioning-stepCode-1">
          </div>
          <div class="form-group">
            <label for="commissioning-sequence-2">Sequence *</label>
            <input name="sequence" type="number" required value="${nextSeq}" id="commissioning-sequence-2">
          </div>
        </div>
        <div class="form-group">
          <label for="commissioning-title-3">Title *</label>
          <input name="title" required placeholder="Step name" id="commissioning-title-3">
        </div>
        <div class="form-group">
          <label for="commissioning-description-4">Description *</label>
          <textarea name="description" required placeholder="Detailed description of what to do…" id="commissioning-description-4"></textarea>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="commissioning-standardRef-5">Standard Reference</label>
            <input name="standardRef" placeholder="IEC 60156" id="commissioning-standardRef-5">
          </div>
          <div class="form-group">
            <label for="commissioning-assignedToId-6">Assignee</label>
            <select name="assignedToId" id="commissioning-assignedToId-6">
              <option value="">Unassigned</option>
              ${users.map(u => `<option value="${u.id}">${esc(u.fullName)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label><input class="csp-style-42e4e7d18d" type="checkbox" name="isMandatory" checked>Mandatory step</label>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Step</button>
        </div>
      </form>
    `);
    document.getElementById('step-form').addEventListener('submit', e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      CommissioningSteps.create({
        workOrderId,
        stepCode:    fd.get('stepCode'),
        title:       fd.get('title'),
        description: fd.get('description'),
        sequence:    parseInt(fd.get('sequence')),
        standardRef: fd.get('standardRef') || null,
        assignedToId:fd.get('assignedToId') || null,
        isMandatory: fd.get('isMandatory') === 'on',
        status:      'PENDING',
      }, Auth.currentUser().id);
      Modal.close();
      toast('Step added', 'success');
      ViewWorkOrders.renderDetail(workOrderId);
    });
  }

  /* ── Checklist ────────────────────────────────────────────────────── */
  function openAddChecklistItem(stepId, workOrderId) {
    Modal.open('Add Checklist Item', `
      <form id="checklist-form">
        <div class="form-row">
          <div class="form-group">
            <label for="commissioning-itemCode-7">Item Code *</label>
            <input name="itemCode" required placeholder="CHK-001" id="commissioning-itemCode-7">
          </div>
          <div class="form-group">
            <label><input class="csp-style-42e4e7d18d" type="checkbox" name="isBlocking">Blocking item</label>
          </div>
        </div>
        <div class="form-group">
          <label for="commissioning-description-8">Description *</label>
          <input name="description" required placeholder="What to verify" id="commissioning-description-8">
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Item</button>
        </div>
      </form>
    `);
    document.getElementById('checklist-form').addEventListener('submit', e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      DB.insert('checklistItems', {
        stepId,
        itemCode:    fd.get('itemCode'),
        description: fd.get('description'),
        isBlocking:  fd.get('isBlocking') === 'on',
        response:    null,
        photoUrls:   [],
      });
      Modal.close();
      toast('Checklist item added', 'success');
      renderStep(workOrderId, stepId);
    });
  }

  function respondChecklist(checkId, stepId, workOrderId) {
    const c = DB.find('checklistItems', checkId);
    Modal.open('Respond to Checklist Item', `
      <div class="alert alert-info mb-3">${esc(c.description)}</div>
      <div class="form-group">
        <label for="cl-response">Response *</label>
        <select id="cl-response">
          ${['YES','NO','NA','OBSERVATION'].map(r => `<option ${c.response===r?'selected':''}>${r}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label for="cl-observation">Observation (optional)</label>
        <textarea id="cl-observation" placeholder="Add notes or observations…">${c.observation||''}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewCommissioning.saveChecklistResponse('${checkId}','${stepId}','${workOrderId}')`}">Save Response</button>
      </div>
    `);
  }

  function saveChecklistResponse(checkId, stepId, workOrderId) {
    const item = DB.find('checklistItems', checkId);
    if (!Auth.canDo('updateStep') || !item || item.stepId !== stepId ||
        CommissioningSteps.find(stepId)?.workOrderId !== workOrderId) { toast('Checklist update not permitted.', 'error'); return; }
    const response    = document.getElementById('cl-response').value;
    const observation = document.getElementById('cl-observation').value;
    if (!['YES', 'NO', 'NA', 'OBSERVATION'].includes(response) ||
        (response === 'NA' && !observation.trim())) { toast('Provide a reason for N/A.', 'error'); return; }
    ChecklistItems.update(checkId, {
      response, observation,
      respondedById: Auth.currentUser().id,
      respondedAt:   now(),
    }, Auth.currentUser().id);
    Modal.close();
    toast('Response saved', 'success');
    renderStep(workOrderId, stepId);
  }

  // Make showTab global
  window.showTab = showTab;

  return {
    renderStep, openStatusUpdate, saveStatusUpdate,
    openAddStep, openAddChecklistItem, respondChecklist, saveChecklistResponse,
  };
})();
