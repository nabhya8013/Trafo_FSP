/**
 * chargingclearance.js — Charging Clearance Gate
 * A pre-energization prerequisite checklist. ALL items must be checked PASS
 * before the clearance can be issued. Issuing date/time is recorded.
 * Source: Service Software Development Rev 1 spec.
 */

const ViewChargingClearance = globalThis.ViewChargingClearance = (() => {

  const CHECKLIST_ITEMS = [
    { key: 'preCommDone',         label: 'Pre-commissioning tests completed' },
    { key: 'relaySettingsDone',   label: 'Relay tests completed' },
    { key: 'protectionDone',      label: 'Protection settings verified' },
    { key: 'checklistDone',       label: 'Commissioning checklist finalised' },
    { key: 'earthingConnected',   label: 'Earthing verified' },
    { key: 'fireProtectionReady', label: 'Fire protection ready' },
    { key: 'oilFilledVerified',   label: 'Oil filling and oil quality verified' },
    { key: 'buchholzPrimed',      label: 'Buchholz / PRV verified' },
    { key: 'coolerConnected',     label: 'Cooling system verified' },
    { key: 'oltcOilFilled',       label: 'OLTC verified' },
    { key: 'scadaReady',          label: 'SCADA verified' },
    { key: 'ptwIssued',           label: 'Permit to Work active' },
    { key: 'siteIsolated',        label: 'Area clearance verified' },
    { key: 'signaturesVerified',  label: 'Required signatures verified' },
  ];

  const STATUS_MAP = {
    DRAFT:   'badge-gray',
    PENDING: 'badge-yellow',
    ISSUED:  'badge-green',
    REVOKED: 'badge-red',
  };

  function statusBadge(s) { return `<span class="badge ${STATUS_MAP[s] || 'badge-gray'}">${s}</span>`; }

  const _who = id => (id && Users.find(id)?.fullName) || id || '—';
  const _canIssue = () => Auth.can(['ADMIN', 'SAFETY_OFFICER']);
  const _canDeleteRole = () => Auth.can(['ADMIN']);
  const _isFinal = c => !!c && (c.status === 'ISSUED' || c.status === 'REVOKED');

  function _deleteAllowed(c) {
    if (!_canDeleteRole()) { toast('Only Admin can delete charging clearances.', 'error'); return false; }
    if (_isFinal(c)) { toast('Issued or revoked clearances cannot be deleted.', 'error'); return false; }
    return true;
  }

  /* ── Domain helpers ──────────────────────────────────────────── */
  const ChargingClearances = {
    all()             { return DB.all('chargingClearances').sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))); },
    find(id)          { return DB.find('chargingClearances', id); },
    byTransformer(tid){ return DB.filter('chargingClearances', c => c.transformerId === tid); },
    byWorkOrder(woid) { return DB.filter('chargingClearances', c => c.workOrderId === woid); },
    create(data, actor){ const r = DB.insert('chargingClearances', { ...data, createdById: actor, createdAt: new Date().toISOString() }); DB.audit(actor,'ChargingClearance',r.id,'CREATE',null,r); return r; },
    update(id,patch,actor){ const p=DB.find('chargingClearances',id); const r=DB.update('chargingClearances',id,patch); DB.audit(actor,'ChargingClearance',id,'UPDATE',p,r); return r; },
    delete(id,actor){ const p=DB.find('chargingClearances',id); if (!_deleteAllowed(p)) return null; DB.audit(actor,'ChargingClearance',id,'DELETE',p,null); return DB.delete('chargingClearances',id); },
    issue(id,actor){
      if (!_canIssue()) { toast('Only Admin or Safety Officer can issue a charging clearance.', 'error'); return null; }
      const c = DB.find('chargingClearances', id);
      if (!c || !['DRAFT', 'PENDING'].includes(c.status)) { toast('Only draft or pending clearances can be issued.', 'error'); return null; }
      if (c.createdById ? c.createdById === actor : Auth.created(c)) { toast('Someone other than the person who prepared this clearance must issue it.', 'error'); return null; }
      const allPassed = CHECKLIST_ITEMS.every(item => c[item.key] === true);
      if (!allPassed) { toast('All checklist items must be checked before issuing clearance.', 'error'); return null; }
      const patch = { status: 'ISSUED', issuedAt: new Date().toISOString(), issuedBy: actor };
      const r = DB.update('chargingClearances', id, patch);
      DB.audit(actor,'ChargingClearance',id,'ISSUE',c,r);
      // Trigger warranty start date calculation
      _triggerWarrantyCalc(r.transformerId, r.issuedAt, actor);
      return r;
    },
    revoke(id,reason,actor){
      if (!_canIssue()) { toast('Only Admin or Safety Officer can revoke a charging clearance.', 'error'); return null; }
      const p = DB.find('chargingClearances',id);
      if (!p || p.status !== 'ISSUED' || !reason?.trim()) { toast('Only issued clearances can be revoked with a reason.', 'error'); return null; }
      const r = DB.update('chargingClearances',id,{ status:'REVOKED', revokedAt:new Date().toISOString(), revokeReason:reason, revokedBy:actor });
      DB.audit(actor,'ChargingClearance',id,'REVOKE',p,r);
      return r;
    },
  };

  function _triggerWarrantyCalc(transformerId, issuedAt, actor) {
    const t = Transformers.find(transformerId);
    if (!t || t.energizationDate) return;
    if (!Auth.canDo('manageTransformers')) {
      toast('Ask a service or project manager to record the energisation date on the transformer.', 'warning');
      return;
    }
    const patch = { energizationDate: issuedAt };
    const months = parseInt((DB.find('projects', t.projectId) || {}).warrantyMonths, 10);
    if (!t.warrantyExpiryDate && months > 0) {
      const d = new Date(issuedAt);
      d.setMonth(d.getMonth() + months);
      patch.warrantyExpiryDate = d.toISOString();
    }
    Transformers.update(transformerId, patch, actor);
    toast('Warranty start date auto-set from charging clearance.', 'info');
  }

  /* ── Render main list ────────────────────────────────────────── */
  function render(transformerId) {
    if (transformerId) { renderForTransformer(transformerId); return; }
    renderPicker();
  }

  function renderPicker() {
    setBreadcrumb([{ label: 'Charging Clearances' }]);
    const all = ChargingClearances.all();
    const issued  = all.filter(c => c.status === 'ISSUED').length;
    const pending = all.filter(c => c.status === 'PENDING' || c.status === 'DRAFT').length;
    const revoked = all.filter(c => c.status === 'REVOKED').length;

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Charging Clearances</h2>
          <div class="page-sub">Pre-energization gate — all checks must pass before clearance is issued</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.openAdd()`}">+ New Clearance</button>
        </div>
      </div>

      <!-- KPI row -->
      <div class="csp-style-35fb81f812">
        <div class="stat-card">
          <div class="stat-label">Issued</div>
          <div class="stat-value csp-style-7238926958">${issued}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Pending / Draft</div>
          <div class="stat-value csp-style-488b9b9757">${pending}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Revoked</div>
          <div class="stat-value csp-style-2056554381">${revoked}</div>
        </div>
      </div>

      <!-- Filter bar -->
      <div class="filter-bar">
        <input class="csp-style-5af557a50a" type="search" id="cc-search" placeholder="Search transformer or clearance number…"
          data-csp-oninput="${sealDelegatedAction`ViewChargingClearance.applyFilter()`}">
        <select id="cc-filter-status" aria-label="Filter by status" data-csp-onchange="${sealDelegatedAction`ViewChargingClearance.applyFilter()`}">
          <option value="">All Statuses</option>
          <option value="DRAFT">Draft</option>
          <option value="PENDING">Pending</option>
          <option value="ISSUED">Issued</option>
          <option value="REVOKED">Revoked</option>
        </select>
      </div>

      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr>
              <th>Clearance #</th>
              <th>Transformer</th>
              <th>Work Order</th>
              <th>Status</th>
              <th>Issued At</th>
              <th>Issued By</th>
              <th>Checklist</th>
              <th></th>
            </tr></thead>
            <tbody id="cc-tbody"><tr><td colspan="8" class="text-center text-muted">Loading…</td></tr></tbody>
          </table>
        </div>
        <div id="cc-pagination"></div>
      </div>`);

    applyFilter();
  }

  function renderForTransformer(tid) {
    const t = Transformers.find(tid);
    if (!t) { renderMain('<div class="alert alert-danger">Transformer not found.</div>'); return; }
    setBreadcrumb([{ label:'Transformers', href:'/transformers' }, { label:t.tagNumber, href:`/transformers/${tid}` }, { label:'Charging Clearances' }]);
    const list = ChargingClearances.byTransformer(tid);
    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Charging Clearances — ${t.tagNumber}</h2>
          <div class="page-sub">${list.length} record${list.length!==1?'s':''}</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.openAdd('${tid}')`}">+ New Clearance</button>
        </div>
      </div>
      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr><th>Clearance #</th><th>Status</th><th>Checklist</th><th>Issued At</th><th>Issued By</th><th></th></tr></thead>
            <tbody>
              ${list.length === 0 ? '<tr><td colspan="6" class="text-center text-muted">No clearances yet.</td></tr>' :
                list.map(c => {
                  const passed = CHECKLIST_ITEMS.filter(i => c[i.key]).length;
                  return `<tr>
                    <td>${c.clearanceNumber || '—'}</td>
                    <td>${statusBadge(c.status)}</td>
                    <td><span class="badge ${passed===CHECKLIST_ITEMS.length?'badge-green':'badge-yellow'}">${passed}/${CHECKLIST_ITEMS.length}</span></td>
                    <td>${c.issuedAt ? Fmt.datetime(c.issuedAt) : '—'}</td>
                    <td>${_who(c.issuedBy)}</td>
                    <td><button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.renderDetail('${c.id}')`}">View</button></td>
                  </tr>`;
                }).join('')}
            </tbody>
          </table>
        </div>
      </div>`);
  }

  /* ── Detail view ─────────────────────────────────────────────── */
  function renderDetail(id) {
    const c = ChargingClearances.find(id);
    if (!c) { toast('Record not found.', 'error'); return; }
    const t  = Transformers.find(c.transformerId);
    const wo = WorkOrders.find(c.workOrderId);
    const passed = CHECKLIST_ITEMS.filter(i => c[i.key]).length;
    const allPassed = passed === CHECKLIST_ITEMS.length;
    setBreadcrumb([{ label:'Charging Clearances', href:'/charging-clearances' }, { label: c.clearanceNumber || id }]);

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Charging Clearance ${c.clearanceNumber || ''}</h2>
          <div class="page-sub">${t?.tagNumber || '—'} · ${statusBadge(c.status)}</div>
        </div>
        <div class="page-actions">
          ${!_isFinal(c) ? `
            <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.openEdit('${id}')`}">Edit</button>` : ''}
          ${!_isFinal(c) && _canIssue() && !(c.createdById ? c.createdById === Auth.currentUser()?.id : Auth.created(c)) ? `
            <button class="btn btn-primary ${allPassed?'':'btn-disabled'}"
              data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.issueNow('${id}')`}"
              ${allPassed?'':'disabled title="All checklist items must pass first"'}>
              Issue Clearance
            </button>` : ''}
          ${c.status === 'ISSUED' && _canIssue() ? `
            <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.revokeModal('${id}')`}">Revoke</button>` : ''}
          ${_canDeleteRole() && !_isFinal(c) ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.confirmDelete('${id}')`}">Delete</button>` : ''}
        </div>
      </div>

      <div class="csp-style-f1117a4a4f">
        <!-- Info -->
        <div class="card">
          <div class="card-header"><h3 class="card-title">Clearance Info</h3></div>
          <div class="card-body">
            ${kv('Clearance #', c.clearanceNumber || '—')}
            ${kv('Transformer', t?.tagNumber || '—')}
            ${kv('Work Order',  wo?.workOrderCode || '—')}
            ${kv('Status',      statusBadge(c.status))}
            ${kv('Issued At',   c.issuedAt ? Fmt.datetime(c.issuedAt) : '—')}
            ${kv('Issued By',   _who(c.issuedBy))}
            ${c.revokeReason ? kv('Revoke Reason', c.revokeReason) : ''}
          </div>
        </div>

        <!-- Checklist progress -->
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Checklist Progress</h3>
            <span class="badge ${allPassed?'badge-green':'badge-yellow'}">${passed}/${CHECKLIST_ITEMS.length} passed</span>
          </div>
          <div class="card-body csp-style-894717e6bd">
            ${CHECKLIST_ITEMS.map(item => `
              <div class="csp-style-8533609f09">
                <span data-csp-style="color:${c[item.key]?'#16a34a':'#9ca3af'};font-size:1rem">${c[item.key]?'✓':'○'}</span>
                <span data-csp-style="font-size:.875rem;color:${c[item.key]?'var(--gray-900)':'var(--gray-500)'}">${item.label}</span>
              </div>`).join('')}
          </div>
        </div>

        ${c.notes ? `<div class="card csp-style-068a8ddc17">
          <div class="card-header"><h3 class="card-title">Notes</h3></div>
          <div class="card-body"><p class="csp-style-5fac2a3318">${esc(c.notes)}</p></div>
        </div>` : ''}
      </div>`);
  }

  function kv(label, val) {
    return `<div class="csp-style-2a762785d8">
      <span class="csp-style-3dd4e0791a">${label}</span>
      <span class="csp-style-f8277db2d1">${val}</span>
    </div>`;
  }

  /* ── Add / Edit modal ────────────────────────────────────────── */
  function openAdd(transformerId) {
    const tOpts = Transformers.all().map(t => `<option value="${t.id}" ${t.id===transformerId?'selected':''}>${t.tagNumber} — ${t.serialNumber}</option>`).join('');
    const maxNo = ChargingClearances.all().reduce((m, c) => {
      const mt = /^CC-(\d+)$/.exec(String(c.clearanceNumber || ''));
      return mt ? Math.max(m, parseInt(mt[1], 10)) : m;
    }, 0);
    const num   = 'CC-' + String(maxNo + 1).padStart(4, '0');
    const woTid = transformerId || (Transformers.all()[0] || {}).id;

    Modal.open('New Charging Clearance', `
      <form class="csp-style-f1117a4a4f" id="cc-form" data-csp-onsubmit="${sealDelegatedAction`ViewChargingClearance.save(event)`}">
        <div class="form-group">
          <label for="cc-clearanceNumber">Clearance Number</label>
          <input type="text" id="cc-clearanceNumber" value="${num}" placeholder="Auto-generated">
        </div>
        <div class="form-group">
          <label for="cc-transformerId">Transformer *</label>
          <select id="cc-transformerId" required data-csp-onchange="${sealDelegatedAction`ViewChargingClearance._loadWOs(this.value)`}">${tOpts}</select>
        </div>
        <div class="form-group">
          <label for="cc-workOrderId">Work Order</label>
          <select id="cc-workOrderId">
            <option value="">— none —</option>
            ${woTid ? WorkOrders.all().filter(w=>w.transformerId===woTid).map(w=>`<option value="${w.id}">${w.workOrderCode}</option>`).join('') : ''}
          </select>
        </div>
        <div class="form-group">
          <label for="cc-status">Status</label>
          <select id="cc-status">
            <option value="DRAFT">Draft</option>
            <option value="PENDING">Pending</option>
          </select>
        </div>

        <div class="csp-style-068a8ddc17"><div class="form-section-title">Prerequisite Checklist</div></div>
        <div class="csp-style-329c49da30">
          ${CHECKLIST_ITEMS.map(item => `
            <label class="csp-style-bdce9ffd2f">
              <input class="csp-style-dca8810c93" type="checkbox" id="cc-${item.key}">
              <span class="csp-style-d04bb165c0">${item.label}</span>
            </label>`).join('')}
        </div>

        <div class="form-group csp-style-068a8ddc17">
          <label for="cc-notes">Notes</label>
          <textarea id="cc-notes" rows="3" placeholder="Additional notes or conditions…"></textarea>
        </div>

        <div class="csp-style-51c655c573">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save</button>
        </div>
      </form>`);
  }

  function openEdit(id) {
    const c = ChargingClearances.find(id);
    if (!c || _isFinal(c)) return;
    openAdd(c.transformerId);
    setTimeout(() => {
      ['clearanceNumber','transformerId','workOrderId','status','notes'].forEach(f => {
        const el = document.getElementById('cc-'+f);
        if (el) el.value = c[f] ?? '';
      });
      CHECKLIST_ITEMS.forEach(item => {
        const el = document.getElementById('cc-'+item.key);
        if (el) el.checked = !!c[item.key];
      });
      if (!Auth.canDelete(c)) ['clearanceNumber','transformerId','workOrderId'].forEach(f => {
        const el = document.getElementById('cc-'+f);
        if (el) el.disabled = true;   // a colleague completes the checklist, not the identity
      });
      const form = document.getElementById('cc-form');
      if (form) form.dataset.editId = id;
    }, 50);
  }

  function save(e) {
    e.preventDefault();
    const editId = document.getElementById('cc-form')?.dataset?.editId;
    const actor  = Auth.currentUser()?.id;
    const existing = editId ? ChargingClearances.find(editId) : null;
    if (!actor || (editId && (!existing || _isFinal(existing)))) { toast('This clearance cannot be edited.', 'error'); return; }

    const checklistData = {};
    CHECKLIST_ITEMS.forEach(item => {
      checklistData[item.key] = document.getElementById('cc-'+item.key)?.checked || false;
    });

    const data = {
      clearanceNumber: document.getElementById('cc-clearanceNumber')?.value.trim(),
      transformerId:   document.getElementById('cc-transformerId')?.value,
      workOrderId:     document.getElementById('cc-workOrderId')?.value || null,
      status:          document.getElementById('cc-status')?.value || 'DRAFT',
      notes:           document.getElementById('cc-notes')?.value.trim(),
      ...checklistData,
    };

    if (!['DRAFT', 'PENDING'].includes(data.status)) { toast('Use the issue action to issue a clearance.', 'error'); return; }
    if (existing && Auth.refuseMove(existing, data.transformerId)) return;
    if (data.workOrderId && WorkOrders.find(data.workOrderId)?.transformerId !== data.transformerId) { toast('Work order must belong to the selected transformer.', 'error'); return; }
    const { valid, errors } = Validate.check(data, { transformerId: [Validate.required('Transformer')], clearanceNumber: [Validate.required('Clearance Number')] });
    if (!valid) { Validate.showErrors(errors, document.getElementById('cc-form')); return; }

    if (editId) {
      // Avoid adding absent checklist fields to older records during a colleague's edit.
      const patch = Object.fromEntries(Object.entries(data).filter(([key, value]) =>
        value !== existing[key] && !(existing[key] == null && (value === '' || value === false || value === null))));
      ChargingClearances.update(editId, patch, actor); toast('Clearance updated.', 'success');
    }
    else        { ChargingClearances.create(data, actor);          toast('Clearance saved.',   'success'); }

    Modal.close();
    renderPicker();
  }

  function issueNow(id) {
    if (!_canIssue()) { toast('Only Admin or Safety Officer can issue a charging clearance.', 'error'); return; }
    const actor = Auth.currentUser()?.id || 'system';
    const r = ChargingClearances.issue(id, actor);
    if (r) { toast('Charging clearance issued.', 'success'); renderDetail(id); }
  }

  function revokeModal(id) {
    Modal.open('Revoke Clearance', `
      <p>Provide a reason for revoking this charging clearance:</p>
      <div class="form-group">
        <label for="revoke-reason">Reason *</label>
        <textarea id="revoke-reason" rows="3" required placeholder="e.g. Protection relay settings changed…"></textarea>
      </div>
      <div class="csp-style-b28325de19">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewChargingClearance._doRevoke('${id}')`}">Revoke</button>
      </div>`);
  }

  function _doRevoke(id) {
    const reason = document.getElementById('revoke-reason')?.value.trim();
    if (!reason) { toast('Reason is required.', 'error'); return; }
    const actor = Auth.currentUser()?.id || 'system';
    if (!ChargingClearances.revoke(id, reason, actor)) return;
    Modal.close();
    toast('Clearance revoked.', 'success');
    renderDetail(id);
  }

  function applyFilter(resetPage = false) {
    if (resetPage) Paginator.resetPage('charging');
    const q   = (document.getElementById('cc-search')?.value || '').toLowerCase().trim();
    const sta = document.getElementById('cc-filter-status')?.value || '';

    let list = ChargingClearances.all();
    if (q) list = list.filter(c => {
      const t = Transformers.find(c.transformerId);
      return [c.clearanceNumber||'', t?.tagNumber||''].some(f => f.toLowerCase().includes(q));
    });
    if (sta) list = list.filter(c => c.status === sta);

    list = list.sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const page = Paginator.paginate(list, 'charging');

    const tbody = document.getElementById('cc-tbody');
    if (!tbody) return;

    if (page.items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">No clearances found.</td></tr>';
    } else {
      tbody.innerHTML = page.items.map(c => {
        const t  = Transformers.find(c.transformerId);
        const wo = WorkOrders.find(c.workOrderId);
        const passed = CHECKLIST_ITEMS.filter(i => c[i.key]).length;
        return `<tr>
          <td>${c.clearanceNumber || '—'}</td>
          <td>${t?.tagNumber || '—'}</td>
          <td>${wo?.workOrderCode || '—'}</td>
          <td>${statusBadge(c.status)}</td>
          <td>${c.issuedAt ? Fmt.datetime(c.issuedAt) : '—'}</td>
          <td>${_who(c.issuedBy)}</td>
          <td><span class="badge ${passed===CHECKLIST_ITEMS.length?'badge-green':'badge-yellow'}">${passed}/${CHECKLIST_ITEMS.length}</span></td>
          <td class="csp-style-86abdab991">
            <button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.renderDetail('${c.id}')`}">View</button>
            ${c.status !== 'ISSUED' && c.status !== 'REVOKED' ? `<button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.openEdit('${c.id}')`}">Edit</button>` : ''}
            ${_canDeleteRole() && !_isFinal(c) ? `<button class="btn btn-xs btn-danger" data-csp-onclick="${sealDelegatedAction`ViewChargingClearance.confirmDelete('${c.id}')`}">Del</button>` : ''}
          </td>
        </tr>`;
      }).join('');
    }

    const pag = document.getElementById('cc-pagination');
    if (pag) pag.innerHTML = Paginator.renderBar(page, 'charging');
  }

  function confirmDelete(id) {
    const c = ChargingClearances.find(id);
    if (!c) return;
    if (!_deleteAllowed(c)) return;
    Modal.open('Confirm Delete', `
      <p>Delete charging clearance <strong>${c.clearanceNumber || id}</strong>?</p>
      <div class="csp-style-b28325de19">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewChargingClearance._doDelete('${id}')`}">Delete</button>
      </div>`);
  }

  function _doDelete(id) {
    if (!_deleteAllowed(ChargingClearances.find(id))) return;
    const actor = Auth.currentUser()?.id || 'system';
    ChargingClearances.delete(id, actor);
    Modal.close();
    toast('Clearance deleted.', 'success');
    renderPicker();
  }

  function _loadWOs(transformerId) {
    const wos = WorkOrders.all().filter(w => w.transformerId === transformerId);
    const sel = document.getElementById('cc-workOrderId');
    if (sel) sel.innerHTML = '<option value="">— none —</option>' + wos.map(w=>`<option value="${w.id}">${w.workOrderCode}</option>`).join('');
    return wos;
  }

  return { render, renderDetail, renderPicker, renderForTransformer, openAdd, openEdit, save, issueNow, revokeModal, _doRevoke, applyFilter, confirmDelete, _doDelete, _loadWOs };
})();
