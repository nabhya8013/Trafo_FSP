/**
 * tandinventory.js — Tools & Plants (T&P) Inventory
 * Site tool / instrument inventory with calibration validity gate.
 * Exposes checkCalibrationGate(projectId) so calibration-gated activities can be checked for expired instruments.
 * Source: Service Software Development Rev 1 spec.
 */

const ViewTandPInventory = globalThis.ViewTandPInventory = (() => {

  /* R1 review (Section 07): T&P is grouped into three functional categories —
     mechanical (lifting & fixing), oil storage & processing, and electrical
     testing — so tools can be assessed for suitability by type, adequate
     quantity, and safety requirements. */
  const CATEGORY_GROUPS = [
    { value: 'MECHANICAL_LIFTING',      label: 'Mechanical — Lifting & Fixing' },
    { value: 'OIL_STORAGE_PROCESSING',  label: 'Oil Storage & Processing'      },
    { value: 'ELECTRICAL_TESTING',      label: 'Electrical Testing Equipment'  },
  ];

  const CATEGORIES = [
    { value: 'MEASURING_INSTRUMENT', label: 'Measuring Instrument', group: 'ELECTRICAL_TESTING' },
    { value: 'SAFETY_EQUIPMENT',     label: 'Safety Equipment',     group: 'MECHANICAL_LIFTING' },
    { value: 'HAND_TOOL',            label: 'Hand Tool',            group: 'MECHANICAL_LIFTING' },
    { value: 'POWER_TOOL',           label: 'Power Tool',           group: 'MECHANICAL_LIFTING' },
    { value: 'LIFTING_EQUIPMENT',    label: 'Lifting Equipment',    group: 'MECHANICAL_LIFTING' },
    { value: 'OIL_PROCESSING',       label: 'Oil Storage / Processing Plant', group: 'OIL_STORAGE_PROCESSING' },
    { value: 'ELECTRICAL_TEST_KIT',  label: 'Electrical Test Kit',  group: 'ELECTRICAL_TESTING' },
    { value: 'COMMUNICATION',        label: 'Communication Device', group: 'MECHANICAL_LIFTING' },
    { value: 'OTHER',                label: 'Other',                group: 'MECHANICAL_LIFTING' },
  ];

  function groupLabel(v) { return CATEGORY_GROUPS.find(g => g.value === v)?.label || v || '—'; }
  function groupOfCategory(cat) { return CATEGORIES.find(c => c.value === cat)?.group || null; }

  const STATUS_MAP = {
    AVAILABLE:  'badge-green',
    IN_USE:     'badge-blue',
    CALIBRATING:'badge-yellow',
    FAULTY:     'badge-red',
    MISSING:    'badge-red',
  };

  function catLabel(v) { return CATEGORIES.find(c => c.value === v)?.label || v; }
  function statusBadge(s) { return `<span class="badge ${STATUS_MAP[s] || 'badge-gray'}">${s?.replace(/_/g,' ')}</span>`; }

  function calDaysLeft(item) {
    if (!item.requiresCalibration || !item.calibrationExpiryDate) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(item.calibrationExpiryDate));
    let exp;
    if (m) exp = new Date(+m[1], +m[2] - 1, +m[3]);
    else {
      const d = new Date(item.calibrationExpiryDate);
      if (isNaN(d.getTime())) return null;
      exp = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
    const n = new Date();
    const today = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    return Math.round((exp - today) / 86400000);
  }

  function isCalibrationExpired(item) {
    const d = calDaysLeft(item);
    return d !== null && d < 0;
  }

  function calibrationStatus(item) {
    if (!item.requiresCalibration) return '<span class="badge badge-gray">N/A</span>';
    if (!item.calibrationExpiryDate) return '<span class="badge badge-yellow">Not Set</span>';
    const daysLeft = calDaysLeft(item);
    if (daysLeft === null) return '<span class="badge badge-yellow">Not Set</span>';
    if (daysLeft < 0)  return `<span class="badge badge-red">Expired ${Math.abs(daysLeft)}d ago</span>`;
    if (daysLeft < 30) return `<span class="badge badge-orange">Expires in ${daysLeft}d</span>`;
    return `<span class="badge badge-green">Valid · ${Fmt.date(item.calibrationExpiryDate)}</span>`;
  }

  /* ── Domain helpers ──────────────────────────────────────────── */
  const TandPItems = {
    all()         { return DB.all('tandpItems').sort((a,b) => (a.itemCode||'').localeCompare(b.itemCode||'')); },
    find(id)      { return DB.find('tandpItems', id); },
    byProject(pid){ return DB.filter('tandpItems', i => i.projectId === pid); },
    expiredCalibration(){ return DB.all('tandpItems').filter(isCalibrationExpired); },
    create(data,actor){ const r=DB.insert('tandpItems',data); DB.audit(actor,'TandPItem',r.id,'CREATE',null,r); return r; },
    update(id,patch,actor){ const p=DB.find('tandpItems',id); const r=DB.update('tandpItems',id,patch); DB.audit(actor,'TandPItem',id,'UPDATE',p,r); return r; },
    delete(id,actor){ const p=DB.find('tandpItems',id); DB.audit(actor,'TandPItem',id,'DELETE',p,null); return DB.delete('tandpItems',id); },
  };

  /* ── Public gate check (called by other modules) ─────────────── */
  function checkCalibrationGate(projectId) {
    const expired = TandPItems.all().filter(i =>
      (!projectId || !i.projectId || i.projectId === projectId) && isCalibrationExpired(i)
    );
    return expired; // empty = all OK
  }

  /* ── Render ──────────────────────────────────────────────────── */
  function render() {
    setBreadcrumb([{ label: 'T&P Inventory' }]);
    const all     = TandPItems.all();
    const expired = all.filter(isCalibrationExpired);
    const expiringSoon = all.filter(i => {
      const daysLeft = calDaysLeft(i);
      return daysLeft !== null && daysLeft >= 0 && daysLeft < 30;
    });

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Tools &amp; Plants Inventory</h2>
          <div class="page-sub">Site equipment register with calibration validity tracking</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewTandPInventory.openAdd()`}">+ Add Item</button>
        </div>
      </div>

      ${expired.length > 0 ? `
        <div class="alert alert-danger csp-style-363cdaa22c">
          <strong>⚠ Calibration Expired:</strong> ${expired.length} instrument${expired.length>1?'s':''} have expired calibration.
          Activities gated on calibration may be blocked until recalibrated.
          <a class="csp-style-256f1011c4" href="#" data-csp-onclick="${sealDelegatedAction`ViewTandPInventory.applyFilter(false,'EXPIRED');return false;`}">View expired</a>
        </div>` : ''}

      <!-- Summary cards -->
      <div class="stats-grid csp-style-561f378bf0">
        <div class="stat-card">
          <div class="stat-label">Total Items</div>
          <div class="stat-value">${all.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Available</div>
          <div class="stat-value csp-style-7238926958">${all.filter(i=>i.status==='AVAILABLE').length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Calibration Expired</div>
          <div class="stat-value csp-style-2056554381">${expired.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Expiring Soon (30d)</div>
          <div class="stat-value csp-style-488b9b9757">${expiringSoon.length}</div>
        </div>
      </div>

      <!-- Filter bar -->
      <div class="filter-bar">
        <input class="csp-style-5af557a50a" type="search" id="tp-search" placeholder="Search item code, name, serial…"
          data-csp-oninput="${sealDelegatedAction`ViewTandPInventory.applyFilter()`}">
        <select id="tp-category" data-csp-onchange="${sealDelegatedAction`ViewTandPInventory.applyFilter()`}">
          <option value="">All Categories</option>
          ${CATEGORIES.map(c=>`<option value="${c.value}">${c.label}</option>`).join('')}
        </select>
        <select id="tp-filter-status" aria-label="Filter by status" data-csp-onchange="${sealDelegatedAction`ViewTandPInventory.applyFilter()`}">
          <option value="">All Statuses</option>
          <option value="AVAILABLE">Available</option>
          <option value="IN_USE">In Use</option>
          <option value="CALIBRATING">Calibrating</option>
          <option value="FAULTY">Faulty</option>
          <option value="MISSING">Missing</option>
          <option value="EXPIRED">Calibration Expired</option>
        </select>
      </div>

      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr>
              <th>Item Code</th>
              <th>Name</th>
              <th>Category</th>
              <th>Serial / Tag</th>
              <th>Status</th>
              <th>Calibration</th>
              <th>Location</th>
              <th>Assigned To</th>
              <th></th>
            </tr></thead>
            <tbody id="tp-tbody"><tr><td colspan="9" class="text-center text-muted">Loading…</td></tr></tbody>
          </table>
        </div>
        <div id="tp-pagination"></div>
      </div>`);

    applyFilter();
  }

  /* ── Detail ──────────────────────────────────────────────────── */
  function renderDetail(id) {
    const item = TandPItems.find(id);
    if (!item) { toast('Item not found.', 'error'); return; }
    setBreadcrumb([{ label:'T&P Inventory', href:'/tandp-inventory' }, { label: item.itemCode || item.itemName }]);
    const expired = isCalibrationExpired(item);

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">${esc(item.itemName)}</h2>
          <div class="page-sub">${item.itemCode || ''} · ${catLabel(item.category)} ${expired ? '· <span class="csp-style-1c038f687b">CALIBRATION EXPIRED</span>' : ''}</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewTandPInventory.openEdit('${id}')`}">Edit</button>
          ${Auth.canDelete(item) ? `<button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewTandPInventory.confirmDelete('${id}')`}">Delete</button>` : ''}
        </div>
      </div>

      <div class="csp-style-f1117a4a4f">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Item Details</h3></div>
          <div class="card-body">
            ${kv('Item Code',      esc(item.itemCode || '—'))}
            ${kv('Name',           esc(item.itemName))}
            ${kv('Category',       catLabel(item.category))}
            ${kv('Category Group', groupLabel(item.categoryGroup || groupOfCategory(item.category)))}
            ${kv('Make / Model',   esc(item.makeModel || '—'))}
            ${kv('Serial Number',  esc(item.serialNumber || '—'))}
            ${kv('Status',         statusBadge(item.status))}
            ${kv('Location',       esc(item.location || '—'))}
            ${kv('Assigned To',    esc(item.assignedTo || '—'))}
          </div>
        </div>

        <div class="card ${expired ? 'border border-red-500' : ''}">
          <div class="card-header"><h3 class="card-title">Calibration</h3></div>
          <div class="card-body">
            ${kv('Requires Calibration', item.requiresCalibration ? 'Yes' : 'No')}
            ${kv('Calibration Agency',   esc(item.calibrationAgency || '—'))}
            ${kv('Last Calibrated',      item.lastCalibratedDate ? Fmt.date(item.lastCalibratedDate) : '—')}
            ${kv('Calibration Expiry',   item.calibrationExpiryDate ? Fmt.date(item.calibrationExpiryDate) : '—')}
            ${kv('Certificate Number',   esc(item.calibrationCertNumber || '—'))}
            ${kv('Status',               calibrationStatus(item))}
          </div>
        </div>

        ${item.notes ? `<div class="card csp-style-068a8ddc17">
          <div class="card-header"><h3 class="card-title">Notes</h3></div>
          <div class="card-body"><p class="csp-style-5fac2a3318">${esc(item.notes)}</p></div>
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
  function openAdd() {
    Modal.open('Add T&P Item', `
      <form class="csp-style-f1117a4a4f" id="tp-form" data-csp-onsubmit="${sealDelegatedAction`ViewTandPInventory.save(event)`}">
        <div class="form-group">
          <label for="tp-itemCode">Item Code</label>
          <input type="text" id="tp-itemCode" placeholder="e.g. MEAS-001">
        </div>
        <div class="form-group">
          <label for="tp-projectId">Project</label>
          <select id="tp-projectId">
            <option value="">— Site-wide —</option>
            ${Projects.all().map(p => `<option value="${p.id}">${p.projectCode} — ${esc(p.title)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="tp-itemName">Item Name *</label>
          <input type="text" id="tp-itemName" required placeholder="e.g. Tan Delta Test Kit">
        </div>
        <div class="form-group">
          <label for="tp-cat">Category *</label>
          <select id="tp-cat" required>
            ${CATEGORY_GROUPS.map(g => `
              <optgroup label="${g.label}">
                ${CATEGORIES.filter(c => c.group === g.value).map(c=>`<option value="${c.value}">${c.label}</option>`).join('')}
              </optgroup>`).join('')}
          </select>
          <div class="csp-style-f46ae223d0">
            Grouped by function: mechanical (lifting &amp; fixing) · oil storage &amp; processing · electrical testing.
            Mainly used when the OEM is responsible for ETC completion and provides the complete T&amp;P for the project duration.
          </div>
        </div>
        <div class="form-group">
          <label for="tp-makeModel">Make / Model</label>
          <input type="text" id="tp-makeModel" placeholder="Manufacturer and model">
        </div>
        <div class="form-group">
          <label for="tp-serialNumber">Serial Number</label>
          <input type="text" id="tp-serialNumber">
        </div>
        <div class="form-group">
          <label for="tp-status">Status</label>
          <select id="tp-status" required>
            <option value="">Select status</option>
            <option value="AVAILABLE">Available</option>
            <option value="IN_USE">In Use</option>
            <option value="CALIBRATING">Calibrating</option>
            <option value="FAULTY">Faulty</option>
            <option value="MISSING">Missing</option>
          </select>
        </div>
        <div class="form-group">
          <label for="tp-location">Location</label>
          <input type="text" id="tp-location" placeholder="Site storage area">
        </div>
        <div class="form-group">
          <label for="tp-assignedTo">Assigned To</label>
          <input type="text" id="tp-assignedTo" placeholder="Engineer name">
        </div>

        <div class="csp-style-068a8ddc17">
          <label class="csp-style-7f381f4918">
            <input type="checkbox" id="tp-requiresCalibration" data-csp-onchange="${sealDelegatedAction`ViewTandPInventory._toggleCalFields(this.checked)`}">
            Requires Calibration / Certification
          </label>
        </div>

        <div class="csp-style-be8996cf41" id="tp-cal-fields">
          <div class="form-group">
            <label for="tp-calibrationAgency">Calibration Agency</label>
            <input type="text" id="tp-calibrationAgency">
          </div>
          <div class="form-group">
            <label for="tp-calibrationCertNumber">Certificate Number</label>
            <input type="text" id="tp-calibrationCertNumber">
          </div>
          <div class="form-group">
            <label for="tp-lastCalibratedDate">Last Calibrated Date</label>
            <input type="date" id="tp-lastCalibratedDate">
          </div>
          <div class="form-group">
            <label for="tp-calibrationExpiryDate">Calibration Expiry Date</label>
            <input type="date" id="tp-calibrationExpiryDate">
          </div>
        </div>

        <div class="form-group csp-style-068a8ddc17">
          <label for="tp-notes">Notes</label>
          <textarea id="tp-notes" rows="2" placeholder="Additional notes…"></textarea>
        </div>

        <div class="csp-style-51c655c573">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Item</button>
        </div>
      </form>`);
  }

  function _toggleCalFields(show) {
    const el = document.getElementById('tp-cal-fields');
    if (el) el.style.display = show ? 'grid' : 'none';
  }

  function openEdit(id) {
    const item = TandPItems.find(id);
    if (!item) return;
    openAdd();
    setTimeout(() => {
      ['itemCode','projectId','itemName','makeModel','serialNumber','location','assignedTo',
       'calibrationAgency','calibrationCertNumber','lastCalibratedDate','calibrationExpiryDate','notes'].forEach(f => {
        const el = document.getElementById('tp-'+f);
        if (el) el.value = item[f] ?? '';
      });
      const catEl = document.getElementById('tp-cat');
      if (catEl) catEl.value = item.category || '';
      const statEl = document.getElementById('tp-status');
      if (statEl) statEl.value = item.status || '';
      const calCb = document.getElementById('tp-requiresCalibration');
      if (calCb) { calCb.checked = !!item.requiresCalibration; _toggleCalFields(!!item.requiresCalibration); }
      const form = document.getElementById('tp-form');
      if (form) form.dataset.editId = id;
    }, 50);
  }

  function save(e) {
    e.preventDefault();
    const editId = document.getElementById('tp-form')?.dataset?.editId;
    const actor  = Auth.currentUser()?.id || 'system';

    const data = {
      itemCode:              document.getElementById('tp-itemCode')?.value.trim() || null,
      projectId:             document.getElementById('tp-projectId')?.value || null,
      itemName:              document.getElementById('tp-itemName')?.value.trim(),
      category:              document.getElementById('tp-cat')?.value,
      categoryGroup:         groupOfCategory(document.getElementById('tp-cat')?.value),   // R1 review
      makeModel:             document.getElementById('tp-makeModel')?.value.trim() || null,
      serialNumber:          document.getElementById('tp-serialNumber')?.value.trim() || null,
      status:                document.getElementById('tp-status')?.value || '',
      location:              document.getElementById('tp-location')?.value.trim() || null,
      assignedTo:            document.getElementById('tp-assignedTo')?.value.trim() || null,
      requiresCalibration:   document.getElementById('tp-requiresCalibration')?.checked || false,
      calibrationAgency:     document.getElementById('tp-calibrationAgency')?.value.trim() || null,
      calibrationCertNumber: document.getElementById('tp-calibrationCertNumber')?.value.trim() || null,
      lastCalibratedDate:    document.getElementById('tp-lastCalibratedDate')?.value || null,
      calibrationExpiryDate: document.getElementById('tp-calibrationExpiryDate')?.value || null,
      notes:                 document.getElementById('tp-notes')?.value.trim() || null,
    };

    const { valid, errors } = Validate.check(data, {
      itemName: [Validate.required('Item Name')],
      category: [Validate.required('Category')],
      status: [Validate.required('Status')],
    });
    if (!valid) { Validate.showErrors(errors, document.getElementById('tp-form')); return; }
    if (data.lastCalibratedDate && data.calibrationExpiryDate && data.calibrationExpiryDate < data.lastCalibratedDate) {
      toast('Calibration due date cannot precede the last calibration.', 'error'); return;
    }
    if (data.itemCode && !/^[A-Za-z0-9][A-Za-z0-9/_-]{1,49}$/.test(data.itemCode)) {
      toast('Item code must contain 2–50 letters, numbers, /, _ or -.', 'error'); return;
    }
    if (data.itemCode && TandPItems.all().some(i => i.id !== editId && String(i.itemCode || '').toLowerCase() === data.itemCode.toLowerCase())) {
      toast('Item code already exists.', 'error'); return;
    }
    if (data.requiresCalibration && !data.calibrationExpiryDate) { toast('Calibration expiry date is required for instruments that require calibration.', 'error'); return; }

    if (editId) { TandPItems.update(editId, data, actor); toast('Item updated.', 'success'); }
    else        { TandPItems.create(data, actor);          toast('Item added.',   'success'); }

    Modal.close();
    render();
  }

  function applyFilter(resetPage = false, calFilter = '') {
    if (resetPage) Paginator.resetPage('tandp');
    const q   = (document.getElementById('tp-search')?.value || '').toLowerCase().trim();
    const cat = document.getElementById('tp-category')?.value || '';
    const sta = document.getElementById('tp-filter-status')?.value || calFilter;

    let list = TandPItems.all();
    if (q) list = list.filter(i => [i.itemCode||'',i.itemName||'',i.serialNumber||'',i.makeModel||''].some(f=>f.toLowerCase().includes(q)));
    if (cat) list = list.filter(i => i.category === cat);
    if (sta === 'EXPIRED') list = list.filter(isCalibrationExpired);
    else if (sta) list = list.filter(i => i.status === sta);

    list = list.sort((a,b) => (a.itemCode||'').localeCompare(b.itemCode||''));
    const page = Paginator.paginate(list, 'tandp');

    const tbody = document.getElementById('tp-tbody');
    if (!tbody) return;
    if (page.items.length === 0) { tbody.innerHTML = '<tr><td colspan="9" class="text-center text-muted">No items found.</td></tr>'; return; }
    tbody.innerHTML = page.items.map(item => `
      <tr ${isCalibrationExpired(item) ? 'style="background:rgba(239,68,68,.05)"' : ''}>
        <td>${item.itemCode || '—'}</td>
        <td>${esc(item.itemName)}</td>
        <td>${catLabel(item.category)}</td>
        <td>${item.serialNumber || '—'}</td>
        <td>${statusBadge(item.status)}</td>
        <td>${calibrationStatus(item)}</td>
        <td>${item.location || '—'}</td>
        <td>${esc(item.assignedTo || '—')}</td>
        <td class="csp-style-86abdab991">
          <button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewTandPInventory.renderDetail('${item.id}')`}">View</button>
          <button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewTandPInventory.openEdit('${item.id}')`}">Edit</button>
          ${Auth.canDelete(item) ? `<button class="btn btn-xs btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewTandPInventory.confirmDelete('${item.id}')`}">Del</button>` : ''}
        </td>
      </tr>`).join('');

    const pag = document.getElementById('tp-pagination');
    if (pag) pag.innerHTML = Paginator.renderBar(page, 'tandp');
  }

  function confirmDelete(id) {
    const item = TandPItems.find(id);
    if (!item || Auth.refuseDelete(item)) return;
    Modal.open('Confirm Delete', `
      <p>Delete <strong>${esc(item.itemName)}</strong> (${item.itemCode || id})?</p>
      <div class="csp-style-b28325de19">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewTandPInventory._doDelete('${id}')`}">Delete</button>
      </div>`);
  }

  function _doDelete(id) {
    TandPItems.delete(id, Auth.currentUser()?.id || 'system');
    Modal.close();
    toast('Item deleted.', 'success');
    render();
  }

  return { render, renderDetail, openAdd, openEdit, save, applyFilter, confirmDelete, _doDelete, _toggleCalFields, checkCalibrationGate };
})();
