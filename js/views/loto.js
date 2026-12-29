/**
 * loto.js — Lockout-Tagout (LOTO) record management
 * LOTO records track equipment isolation points for safe working.
 */

const ViewLOTO = globalThis.ViewLOTO = (() => {

  const LOCKOUT_TYPES = ['ELECTRICAL', 'MECHANICAL', 'PNEUMATIC', 'HYDRAULIC', 'THERMAL', 'GRAVITY'];

  let currentPermitId = null;

  /* ── Domain helpers ───────────────────────────────────────────────── */
  function allRecords()  { return DB.all('lotoRecords').sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))); }
  function byPermit(pid) { return DB.filter('lotoRecords', r => r.permitId === pid); }

  /* ── Main render ──────────────────────────────────────────────────── */
  function render(permitId) {
    if (permitId) { renderForPermit(permitId); return; }
    currentPermitId = null;

    setBreadcrumb([{ label: 'Safety', href: '/ptw' }, { label: 'LOTO Records' }]);

    const records  = allRecords();
    const permits  = PermitsToWork.all();
    const active   = records.filter(r => !r.removedAt);
    const removed  = records.filter(r => r.removedAt);

    const rows = records.length === 0
      ? `<tr><td colspan="7" class="text-center text-muted csp-style-42aa6d9c6f">No LOTO records. Records are created from Permit to Work pages.</td></tr>`
      : records.map(r => {
          const permit = PermitsToWork.find(r.permitId);
          const tagger = Users.find(r.taggedById);
          const remover= r.removedById ? Users.find(r.removedById) : null;
          return `<tr>
            <td>
              <div class="font-medium font-mono">${r.equipmentTag}</div>
              <div class="text-muted csp-style-0da13144de">${permit?.permitNumber || permit?.ptwNumber || '—'}</div>
            </td>
            <td><span class="badge badge-gray">${r.lockoutType}</span></td>
            <td class="text-sm">${r.notes ? `<span title="${esc(r.notes)}">${r.notes.slice(0,40)}${r.notes.length>40?'…':''}</span>` : '<span class="text-muted">—</span>'}</td>
            <td>${tagger?.fullName ?? '—'}</td>
            <td>${fmtDateTime(r.taggedAt)}</td>
            <td>${r.removedAt
              ? `<span class="badge badge-green">Removed ${fmtDate(r.removedAt)}</span>`
              : `<span class="badge badge-orange">Active</span>`}</td>
            <td>
              <div class="table-action-cell">
                ${!r.removedAt ? `
                  <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewLOTO.openEditNotes('${r.id}')`}" aria-label="Edit LOTO notes" title="Edit notes">${iconEdit()}</button>
                  <button class="btn btn-sm btn-outline text-danger" data-csp-onclick="${sealDelegatedAction`ViewLOTO.confirmRemove('${r.id}')`}">Remove Tag</button>
                ` : (remover ? `<span class="text-muted text-sm">by ${esc(remover.fullName)}</span>` : '—')}
              </div>
            </td>
          </tr>`;
        }).join('');

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">LOTO Records</h2>
          <p class="page-sub">Lockout-Tagout equipment isolation records</p>
        </div>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewLOTO.openAddModal()`}">+ Add LOTO Record</button>
      </div>

      <!-- Filter bar -->
      <div class="filter-bar csp-style-363cdaa22c">
        <select id="loto-filter-status" data-csp-onchange="${sealDelegatedAction`ViewLOTO.applyFilter()`}">
          <option value="">All Records</option>
          <option value="active">Active Tags Only</option>
          <option value="removed">Removed Only</option>
        </select>
        <select id="loto-filter-type" data-csp-onchange="${sealDelegatedAction`ViewLOTO.applyFilter()`}">
          <option value="">All Types</option>
          ${LOCKOUT_TYPES.map(t => `<option value="${t}">${t}</option>`).join('')}
        </select>
      </div>

      <div class="stats-row csp-style-363cdaa22c">
        <div class="stat-card"><div class="stat-value">${records.length}</div><div class="stat-label">Total Records</div></div>
        <div class="stat-card"><div class="stat-value text-danger">${active.length}</div><div class="stat-label">Active Tags</div></div>
        <div class="stat-card"><div class="stat-value text-success">${removed.length}</div><div class="stat-label">Removed</div></div>
      </div>

      <div class="card csp-style-811b697b85">
        <table class="data-table" id="loto-table">
          <thead><tr><th>Equipment Tag</th><th>Lockout Type</th><th>Notes</th><th>Tagged By</th><th>Tagged At</th><th>Status</th><th></th></tr></thead>
          <tbody id="loto-tbody">${rows}</tbody>
        </table>
      </div>
    `);
  }

  function renderForPermit(permitId) {
    const permit  = PermitsToWork.find(permitId);
    if (!permit) { render(); return; }
    currentPermitId = permitId;

    setBreadcrumb([
      { label: 'PTW', href: '/ptw' },
      { label: permit.permitNumber || permit.ptwNumber || '—', href: `/ptw/${permit.workOrderId}` },
      { label: 'LOTO' },
    ]);

    const records = byPermit(permitId);
    const u = Auth.currentUser();

    const rows = records.length === 0
      ? `<tr><td colspan="5" class="text-center text-muted csp-style-0c936fa08a">No LOTO records for this permit</td></tr>`
      : records.map(r => {
          const tagger = Users.find(r.taggedById);
          return `<tr>
            <td class="font-mono font-medium">${r.equipmentTag}</td>
            <td><span class="badge badge-gray">${r.lockoutType}</span></td>
            <td>${tagger?.fullName ?? '—'}</td>
            <td>${fmtDateTime(r.taggedAt)}</td>
            <td>${r.removedAt
              ? `<span class="badge badge-green">Removed</span>`
              : `<button class="btn btn-sm btn-outline text-danger" data-csp-onclick="${sealDelegatedAction`ViewLOTO.confirmRemove('${r.id}')`}">Remove Tag</button>`}</td>
          </tr>`;
        }).join('');

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">LOTO — ${permit.permitNumber || permit.ptwNumber || '—'}</h2>
          <p class="page-sub">${records.length} isolation point(s)</p>
        </div>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewLOTO.openAddModal('${permitId}')`}">+ Add Isolation Point</button>
      </div>
      <div class="card csp-style-811b697b85">
        <table class="data-table">
          <thead><tr><th>Equipment Tag</th><th>Type</th><th>Tagged By</th><th>Tagged At</th><th></th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `);
  }

  /* ── Add modal ────────────────────────────────────────────────────── */
  function openAddModal(permitId) {
    const permits = PermitsToWork.all().filter(p => p.status === 'ACTIVE' || p.status === 'ISSUED');
    const permitOptions = permits.map(p => {
      const num = p.permitNumber || p.ptwNumber || '—';
      const desc = p.workDescription || p.title || '';
      return `<option value="${p.id}" ${p.id === permitId ? 'selected' : ''}>${num}${desc ? ' — ' + desc.slice(0, 60) : ''}</option>`;
    }).join('');
    const typeOptions = LOCKOUT_TYPES.map(t => `<option value="${t}">${t}</option>`).join('');

    Modal.open('Add LOTO Record', `
      <div class="form-group">
        <label for="loto-permit" class="form-label">Permit to Work</label>
        <select id="loto-permit" class="form-control">${permitOptions || '<option disabled>No active permits</option>'}</select>
      </div>
      <div class="form-group">
        <label for="loto-tag" class="form-label">Equipment Tag</label>
        <input type="text" id="loto-tag" class="form-control" placeholder="e.g. CB-132-T1, DISC-11kV-BUS" />
      </div>
      <div class="form-group">
        <label for="loto-type" class="form-label">Lockout Type</label>
        <select id="loto-type" class="form-control">${typeOptions}</select>
      </div>
      <div class="form-group">
        <label for="loto-notes" class="form-label">Notes</label>
        <textarea id="loto-notes" class="form-control" rows="2" placeholder="Isolation procedure details..."></textarea>
      </div>
      <div class="csp-style-93cad0d4e3">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewLOTO.createRecord()`}">Tag Equipment</button>
      </div>
    `, 'sm');
  }

  function createRecord() {
    const permitId   = document.getElementById('loto-permit')?.value;
    const tag        = document.getElementById('loto-tag')?.value?.trim();
    const type       = document.getElementById('loto-type')?.value;
    const notes      = document.getElementById('loto-notes')?.value?.trim();
    const u          = Auth.currentUser();

    if (!Auth.canDo('manageLOTO')) { toast('Permission denied', 'danger'); return; }
    const permit = PermitsToWork.find(permitId);
    if (!permit || !['ISSUED','ACTIVE'].includes(permit.status)) { toast('Select an issued or active permit', 'danger'); return; }
    if (DB.filter('lotoRecords', r => r.permitId === permitId && !r.removedAt && r.equipmentTag === tag).length) {
      toast('An active tag already exists for this permit and equipment', 'danger'); return;
    }
    if (!permitId || !tag || !type) { toast('Fill all required fields', 'error'); return; }

    DB.insert('lotoRecords', {
      permitId, equipmentTag: tag, lockoutType: type, notes: notes || null,
      taggedById: u.id, taggedAt: new Date().toISOString(),
      removedById: null, removedAt: null,
    });
    DB.audit(u.id, 'LOTORecord', permitId, 'CREATE', null, { equipmentTag: tag, lockoutType: type });

    toast(`LOTO tag applied: ${tag}`, 'success');
    Modal.close();
    render(currentPermitId);
  }

  /* ── Remove tag ───────────────────────────────────────────────────── */
  function confirmRemove(recordId) {
    const r = DB.find('lotoRecords', recordId);
    if (!r) return;
    Modal.open('Remove LOTO Tag', `
      <div class="alert alert-warning csp-style-363cdaa22c">
        <strong>⚠ Warning:</strong> Only remove this tag after verifying the equipment is safe to energize.
      </div>
      <p>Equipment: <strong class="font-mono">${r.equipmentTag}</strong></p>
      <p class="csp-style-b310ca1dcf">Type: <strong>${r.lockoutType}</strong></p>
      <div class="csp-style-042a0f64b6">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewLOTO.doRemove('${recordId}')`}">Confirm Remove</button>
      </div>
    `, 'sm');
  }

  function doRemove(recordId) {
    if (!Auth.canDo('manageLOTO')) { toast('Permission denied', 'danger'); return; }
    const record = DB.find('lotoRecords', recordId);
    if (!record || record.removedAt) return;
    const u = Auth.currentUser();
    DB.update('lotoRecords', recordId, { removedById: u.id, removedAt: new Date().toISOString() });
    DB.audit(u.id, 'LOTORecord', recordId, 'UPDATE', { removedAt: null }, { removedAt: new Date().toISOString() });
    toast('LOTO tag removed', 'success');
    Modal.close();
    render(currentPermitId);
  }

  /* ── Edit notes modal ─────────────────────────────────────────────── */
  function openEditNotes(recordId) {
    const r = DB.find('lotoRecords', recordId);
    if (!r) return;
    const typeOptions = LOCKOUT_TYPES.map(t => `<option value="${t}" ${t===r.lockoutType?'selected':''}>${t}</option>`).join('');
    Modal.open('Edit LOTO Record', `
      <div class="csp-style-6cd72c21b6">
        <div class="csp-style-e2f1e08b45">Equipment Tag</div>
        <div class="font-medium font-mono csp-style-951b72dbdd">${r.equipmentTag}</div>
      </div>
      <div class="form-group">
        <label for="loto-edit-type" class="form-label">Lockout Type</label>
        <select id="loto-edit-type" class="form-control">${typeOptions}</select>
      </div>
      <div class="form-group">
        <label for="loto-edit-notes" class="form-label">Notes / Isolation Procedure</label>
        <textarea id="loto-edit-notes" class="form-control" rows="4" placeholder="Isolation procedure details, safety observations…">${esc(r.notes||'')}</textarea>
      </div>
      <div class="csp-style-93cad0d4e3">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewLOTO.saveNotes('${recordId}')`}">Save Changes</button>
      </div>
    `, 'sm');
  }

  function saveNotes(recordId) {
    const r     = DB.find('lotoRecords', recordId);
    const notes = document.getElementById('loto-edit-notes')?.value?.trim() || null;
    const type  = document.getElementById('loto-edit-type')?.value;
    const u     = Auth.currentUser();
    DB.update('lotoRecords', recordId, { notes, lockoutType: type });
    DB.audit(u.id, 'LOTORecord', recordId, 'UPDATE',
      { notes: r?.notes, lockoutType: r?.lockoutType },
      { notes, lockoutType: type });
    toast('LOTO record updated ✓', 'success');
    Modal.close();
    render();
  }

  /* ── Filter ──────────────────────────────────────────────────────── */
  function applyFilter() {
    const statusF = document.getElementById('loto-filter-status')?.value || '';
    const typeF   = document.getElementById('loto-filter-type')?.value   || '';
    let list = allRecords();
    if (statusF === 'active')   list = list.filter(r => !r.removedAt);
    if (statusF === 'removed')  list = list.filter(r => r.removedAt);
    if (typeF) list = list.filter(r => r.lockoutType === typeF);

    const tbody = document.getElementById('loto-tbody');
    if (!tbody) return;
    const permits = PermitsToWork.all();
    tbody.innerHTML = list.length === 0
      ? `<tr><td colspan="7" class="text-center text-muted csp-style-0c936fa08a">No matching records</td></tr>`
      : list.map(r => {
          const permit  = PermitsToWork.find(r.permitId);
          const tagger  = Users.find(r.taggedById);
          const remover = r.removedById ? Users.find(r.removedById) : null;
          return `<tr>
            <td>
              <div class="font-medium font-mono">${r.equipmentTag}</div>
              <div class="text-muted csp-style-0da13144de">${permit?.permitNumber || permit?.ptwNumber || '—'}</div>
            </td>
            <td><span class="badge badge-gray">${r.lockoutType}</span></td>
            <td class="text-sm">${r.notes ? `<span title="${esc(r.notes)}">${r.notes.slice(0,40)}${r.notes.length>40?'…':''}</span>` : '<span class="text-muted">—</span>'}</td>
            <td>${tagger?.fullName ?? '—'}</td>
            <td>${fmtDateTime(r.taggedAt)}</td>
            <td>${r.removedAt
              ? `<span class="badge badge-green">Removed ${fmtDate(r.removedAt)}</span>`
              : `<span class="badge badge-orange">Active</span>`}</td>
            <td>
              <div class="table-action-cell">
                ${!r.removedAt ? `
                  <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewLOTO.openEditNotes('${r.id}')`}" aria-label="Edit LOTO notes" title="Edit notes">${iconEdit()}</button>
                  <button class="btn btn-sm btn-outline text-danger" data-csp-onclick="${sealDelegatedAction`ViewLOTO.confirmRemove('${r.id}')`}">Remove Tag</button>
                ` : (remover ? `<span class="text-muted text-sm">by ${esc(remover.fullName)}</span>` : '—')}
              </div>
            </td>
          </tr>`;
        }).join('');
  }

  return { render, renderForPermit, openAddModal, createRecord, confirmRemove, doRemove, openEditNotes, saveNotes, applyFilter };
})();
