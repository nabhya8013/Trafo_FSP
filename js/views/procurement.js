/**
 * views/procurement.js — Procurement Order Tracker
 * Tracks purchase orders for materials, spare parts, and equipment.
 * Table: `procurementOrders`
 *
 * Status FSM: DRAFT → RAISED → APPROVED → ORDERED → RECEIVED
 *             Any state except RECEIVED → CANCELLED
 */

const ViewProcurement = globalThis.ViewProcurement = (() => {

  const CATEGORIES = [
    'TRANSFORMER_OIL', 'SPARE_PARTS', 'CONSUMABLES',
    'SAFETY_EQUIPMENT', 'TEST_EQUIPMENT', 'CIVIL', 'GENERAL',
  ];

  const CATEGORY_LABELS = {
    TRANSFORMER_OIL:  'Transformer Oil',
    SPARE_PARTS:      'Spare Parts',
    CONSUMABLES:      'Consumables',
    SAFETY_EQUIPMENT: 'Safety Equipment',
    TEST_EQUIPMENT:   'Test Equipment',
    CIVIL:            'Civil',
    GENERAL:          'General',
  };

  const UNITS = ['nos', 'litres', 'kg', 'metres', 'sets', 'lot', 'MT'];

  const STATUSES = ['DRAFT', 'RAISED', 'APPROVED', 'ORDERED', 'RECEIVED', 'DELIVERED', 'CANCELLED'];

  const STATUS_FLOW = {
    DRAFT:     ['RAISED', 'CANCELLED'],
    RAISED:    ['APPROVED', 'CANCELLED'],
    APPROVED:  ['ORDERED', 'CANCELLED'],
    ORDERED:   ['RECEIVED', 'CANCELLED'],
    RECEIVED:  [],
    DELIVERED: [],
    CANCELLED: [],
  };

  const STATUS_BADGE = {
    DRAFT:     'badge-secondary',
    RAISED:    'badge-primary',
    APPROVED:  'badge-info',
    ORDERED:   'badge-warning',
    RECEIVED:  'badge-success',
    DELIVERED: 'badge-success',
    CANCELLED: 'badge-danger',
  };

  const STATUS_NEXT_LABEL = {
    RAISED:   'Mark Approved',
    APPROVED: 'Mark Ordered',
    ORDERED:  'Mark Received',
  };

  /* ── State ────────────────────────────────────────────────────────────── */
  let _activeProject = null;
  let _filterStatus  = '';
  let _filterCat     = '';

  /* ── Helpers ──────────────────────────────────────────────────────────── */
  function nowIso()   { return new Date().toISOString(); }
  function todayStr() { return new Date().toISOString().slice(0, 10); }

  function localFmtDate(str) {
    if (!str) return '—';
    return new Date(str).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  /**
   * Format number in Indian Rupee notation: ₹X,XX,XXX
   * Uses the Indian grouping system (last 3 digits, then groups of 2).
   */
  function formatINR(amount) {
    if (amount == null || isNaN(amount)) return '₹0';
    const n      = Number(amount);
    const abs    = Math.abs(n);
    const intPart = Math.floor(abs).toString();
    let result;
    if (intPart.length <= 3) {
      result = intPart;
    } else {
      const last3 = intPart.slice(-3);
      const rest  = intPart.slice(0, -3);
      const groups = [];
      let i = rest.length;
      while (i > 0) {
        groups.unshift(rest.slice(Math.max(0, i - 2), i));
        i -= 2;
      }
      result = groups.join(',') + ',' + last3;
    }
    const sign = n < 0 ? '-' : '';
    return `${sign}₹${result}`;
  }

  function nextPONumber() {
    const all  = DB.all('procurementOrders');
    const year = new Date().getFullYear();
    const num  = all.length + 1;
    return `PO-${year}-${String(num).padStart(3, '0')}`;
  }

  function allOrders() {
    return DB.all('procurementOrders').sort((a, b) =>
      String(b.orderDate || '').localeCompare(String(a.orderDate || ''))
    );
  }

  function projectName(projectId) {
    if (!projectId) return '—';
    const p = Projects.all().find(x => x.id === projectId);
    return p ? (p.title || p.projectCode || projectId) : projectId;
  }

  function userName(userId) {
    if (!userId) return '—';
    const u = DB.find('users', userId);
    return u ? (u.fullName || u.email) : userId;
  }

  function isThisMonth(dateStr) {
    if (!dateStr) return false;
    const d   = new Date(dateStr);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }

  /* ── Main render ──────────────────────────────────────────────────────── */
  function render(projectId) {
    _activeProject = projectId || null;

    setBreadcrumb(
      _activeProject
        ? [{ label: 'Projects', href: '/projects' }, { label: projectName(_activeProject) }, { label: 'Procurement' }]
        : [{ label: 'Procurement' }]
    );

    const canManage  = Auth.can(['ADMIN', 'SERVICE_MANAGER']);
    const canApprove = Auth.can(['ADMIN', 'SERVICE_MANAGER']);

    let orders = allOrders();
    if (_activeProject)  orders = orders.filter(o => o.projectId === _activeProject);
    if (_filterStatus)   orders = orders.filter(o => o.status === _filterStatus);
    if (_filterCat)      orders = orders.filter(o => o.category === _filterCat);

    const totalValue    = orders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
    const pending       = orders.filter(o => ['APPROVED', 'ORDERED'].includes(o.status)).length;
    const thisMonth     = orders.filter(o => isThisMonth(o.orderDate)).length;

    const projects   = Projects.all();
    const projFilter = `
      <select class="form-control csp-style-27af8985f8" data-csp-onchange="${sealDelegatedAction`ViewProcurement.setProjectFilter(this.value)`}">
        <option value="">All Projects</option>
        ${projects.map(p => `<option value="${p.id}" ${_activeProject === p.id ? 'selected' : ''}>${esc(p.title || p.projectCode || "Project")}</option>`).join('')}
      </select>`;

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Procurement Orders</div>
          <div class="page-sub">
            ${_activeProject ? `Project: <strong>${projectName(_activeProject)}</strong>` : 'All procurement orders across projects'}
          </div>
        </div>
        <div class="csp-style-80cb878caf">
          ${canManage ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewProcurement.openAddModal()`}">+ Raise PO</button>` : ''}
        </div>
      </div>

      <div class="csp-style-cc608c0a23">
        <div class="card csp-style-8bb7a6d340">
          <div class="csp-style-2e62f17f77">Total POs</div>
          <div class="csp-style-d520173452">${orders.length}</div>
        </div>
        <div class="card csp-style-8bb7a6d340">
          <div class="csp-style-2e62f17f77">Total Value</div>
          <div class="csp-style-1f495bfe04">${formatINR(totalValue)}</div>
        </div>
        <div class="card" data-csp-style="padding:.75rem 1rem;${pending > 0 ? 'border-color:#f59e0b' : ''}">
          <div class="csp-style-2e62f17f77">Pending Delivery</div>
          <div data-csp-style="font-size:1.5rem;font-weight:700;color:${pending > 0 ? '#f59e0b' : 'inherit'}">${pending}</div>
        </div>
        <div class="card csp-style-8bb7a6d340">
          <div class="csp-style-2e62f17f77">This Month</div>
          <div class="csp-style-d520173452">${thisMonth}</div>
        </div>
      </div>

      <div class="csp-style-e3f2a0c5a3">
        ${projFilter}
        <select class="form-control csp-style-532b403970" data-csp-onchange="${sealDelegatedAction`ViewProcurement.setStatusFilter(this.value)`}">
          <option value="">All Statuses</option>
          ${STATUSES.map(s => `<option value="${s}" ${_filterStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <select class="form-control csp-style-a828909e66" data-csp-onchange="${sealDelegatedAction`ViewProcurement.setCategoryFilter(this.value)`}">
          <option value="">All Categories</option>
          ${CATEGORIES.map(c => `<option value="${c}" ${_filterCat === c ? 'selected' : ''}>${CATEGORY_LABELS[c] || c}</option>`).join('')}
        </select>
        ${(_filterStatus || _filterCat || _activeProject)
          ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewProcurement.clearFilters()`}">Clear Filters</button>`
          : ''}
      </div>

      <div class="card csp-style-b9e7e46305">
        <div class="csp-style-0ddf068bfb">
          <table class="data-table">
            <thead><tr>
              <th>PO Number</th><th>Description</th><th>Project</th>
              <th>Category</th><th>Vendor</th>
              <th class="csp-style-54c2afb7ba">Qty</th>
              <th class="csp-style-54c2afb7ba">Amount</th>
              <th>Status</th><th>Expected</th><th>Actions</th>
            </tr></thead>
            <tbody id="po-tbody">
              ${renderRows(orders, canManage, canApprove)}
            </tbody>
          </table>
        </div>
      </div>
    `);
  }

  /* ── Table rows ───────────────────────────────────────────────────────── */
  function renderRows(orders, canManage, canApprove) {
    if (orders.length === 0) {
      return `<tr><td colspan="10"><div class="empty-state">
        <p>No procurement orders found.</p>
        ${canManage ? `<button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewProcurement.openAddModal()`}">+ Raise First PO</button>` : ''}
      </div></td></tr>`;
    }

    return orders.map(po => {
      const nexts = STATUS_FLOW[po.status] || [];
      const progressNext = nexts.find(s => s !== 'CANCELLED');
      const canCancel    = nexts.includes('CANCELLED') && canManage;
      const qty = po.qty ?? po.items?.[0]?.qty;
      const isOverdue    = po.status === 'ORDERED' && po.requiredDate && new Date(po.requiredDate) < new Date();

      return `<tr ${isOverdue ? 'style="background:rgba(239,68,68,0.05)"' : ''}>
        <td class="font-mono csp-style-c85ef718a8">${po.poNumber}</td>
        <td>
          <strong>${esc(po.title)}</strong>
          ${po.invoiceRef ? `<div class="csp-style-2e62f17f77">Inv: ${po.invoiceRef}</div>` : ''}
        </td>
        <td class="csp-style-a726b01e4d">${projectName(po.projectId)}</td>
        <td class="csp-style-a726b01e4d">${CATEGORY_LABELS[po.category] || po.category}</td>
        <td class="csp-style-a726b01e4d">${po.supplierName || '—'}</td>
        <td class="csp-style-f152aa97d5">${qty != null ? `${Number(qty).toLocaleString('en-IN')} ${po.unit || po.items?.[0]?.unit || ''}` : '—'}</td>
        <td class="csp-style-7b287df0b1">${po.totalAmount != null ? formatINR(po.totalAmount) : '—'}</td>
        <td>
          <span class="badge ${STATUS_BADGE[po.status] || 'badge-secondary'} csp-style-652db75ef3">
            ${po.status}
          </span>
        </td>
        <td data-csp-style="font-size:.8rem;white-space:nowrap${isOverdue ? ';color:#ef4444;font-weight:600' : ''}">
          ${localFmtDate(po.requiredDate)}
          ${isOverdue ? ' <span title="Overdue">&#9888;</span>' : ''}
        </td>
        <td>
          <div class="csp-style-7555b7c290">
            ${canManage && po.status !== 'CANCELLED' ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewProcurement.openEditModal('${po.id}')`}" title="Edit">Edit</button>` : ''}
            ${progressNext && (progressNext === 'RAISED' ? canManage : canApprove || canManage) && !(progressNext === 'APPROVED' && Auth.wrote(po))
              ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewProcurement.advance('${po.id}','${progressNext}')`}"
                   title="${STATUS_NEXT_LABEL[progressNext] || progressNext}">
                   ${STATUS_NEXT_LABEL[progressNext] || progressNext}
                 </button>`
              : ''}
            ${canCancel
              ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewProcurement.advance('${po.id}','CANCELLED')`}" title="Cancel PO">Cancel</button>`
              : ''}
          </div>
        </td>
      </tr>`;
    }).join('');
  }

  /* ── Filters ──────────────────────────────────────────────────────────── */
  function setProjectFilter(val) {
    _activeProject = val || null;
    render(_activeProject);
  }

  function setStatusFilter(val) {
    _filterStatus = val;
    render(_activeProject);
  }

  function setCategoryFilter(val) {
    _filterCat = val;
    render(_activeProject);
  }

  function clearFilters() {
    _filterStatus  = '';
    _filterCat     = '';
    _activeProject = null;
    render(null);
  }

  /* ── FSM advance ──────────────────────────────────────────────────────── */
  function advance(poId, newStatus) {
    const po   = DB.find('procurementOrders', poId);
    const user = Auth.currentUser();
    if (!po) return;

    const allowed = STATUS_FLOW[po.status] || [];
    if (!allowed.includes(newStatus)) {
      toast('Invalid status transition', 'error');
      return;
    }
    const canManage = Auth.can(['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD']);
    const canApprove = Auth.can(['ADMIN', 'SERVICE_MANAGER']);
    if (!canManage || (newStatus === 'APPROVED' && !canApprove)) { toast('Insufficient permission', 'error'); return; }
    if (newStatus === 'APPROVED' && Auth.wrote(po)) { toast('Someone other than the author must approve this', 'error'); return; }

    const patch = { status: newStatus };

    if (newStatus === 'RAISED')   patch.raisedById  = user?.id || null;
    if (newStatus === 'APPROVED') patch.approvedById = user?.id || null;
    if (newStatus === 'RECEIVED') patch.receivedDate = todayStr();

    const prev = { ...po };
    DB.update('procurementOrders', poId, patch);
    DB.audit(user?.id, 'procurementOrders', poId, newStatus, prev, patch);

    toast(`PO ${po.poNumber} → ${newStatus}`, 'success');
    render(_activeProject);
  }

  /* ── Add PO modal ─────────────────────────────────────────────────────── */
  function openAddModal() {
    _renderPOModal(null);
  }

  function openEditModal(poId) {
    const po = DB.find('procurementOrders', poId);
    if (!po) return;
    if (po.status === 'CANCELLED') { toast('A cancelled PO cannot be changed', 'error'); return; }
    _renderPOModal(po);
    // An approved order is fixed: only delivery date, invoice and notes stay open.
    if (_isFixed(po)) FIXED_FIELD_IDS.forEach(id => { document.getElementById(id).disabled = true; });
  }

  function _renderPOModal(po) {
    const isEdit     = !!po;
    const projects   = Projects.all();
    const catOptions = CATEGORIES.map(c =>
      `<option value="${c}" ${po?.category === c ? 'selected' : ''}>${CATEGORY_LABELS[c] || c}</option>`
    ).join('');
    const unitOptions = UNITS.map(u =>
      `<option value="${u}" ${po?.unit === u ? 'selected' : ''}>${u}</option>`
    ).join('');
    const projOptions = projects.map(p =>
      `<option value="${p.id}" ${(po?.projectId || _activeProject) === p.id ? 'selected' : ''}>${esc(p.title || p.projectCode || "Project")}</option>`
    ).join('');

    Modal.open(isEdit ? `Edit PO — ${po.poNumber}` : 'Raise New Purchase Order', `
      <div class="csp-style-a0e5339fa7">
        <div class="form-group csp-style-068a8ddc17">
          <label for="po-desc" class="form-label">Description *</label>
          <input id="po-desc" class="form-control" value="${esc(po?.title || po?.description || '')}" placeholder="e.g. Transformer Oil — Diala S4 ZX-I">
        </div>
        <div class="form-group">
          <label for="po-project" class="form-label">Project *</label>
          <select id="po-project" class="form-control">
            <option value="">— Select Project —</option>
            ${projOptions}
          </select>
        </div>
        <div class="form-group">
          <label for="po-category" class="form-label">Category *</label>
          <select id="po-category" class="form-control">${catOptions}</select>
        </div>
        <div class="form-group csp-style-068a8ddc17">
          <label for="po-supplierName" class="form-label">Vendor</label>
          <input id="po-supplierName" class="form-control" value="${esc(po?.supplierName || '')}" placeholder="Vendor / supplier name">
        </div>
        <div class="form-group">
          <label for="po-qty" class="form-label">Quantity</label>
          <input id="po-qty" type="number" min="0" step="any" class="form-control" value="${po?.qty ?? ''}"
            data-csp-oninput="${sealDelegatedAction`ViewProcurement.updateTotal()`}">
        </div>
        <div class="form-group">
          <label for="po-unit" class="form-label">Unit</label>
          <select id="po-unit" class="form-control">${unitOptions}</select>
        </div>
        <div class="form-group">
          <label for="po-unit-rate" class="form-label">Unit Rate (₹)</label>
          <input id="po-unit-rate" type="number" min="0" step="any" class="form-control"
            value="${po?.unitRate ?? ''}"
            data-csp-oninput="${sealDelegatedAction`ViewProcurement.updateTotal()`}">
        </div>
        <div class="form-group">
          <label for="po-total" class="form-label">Total Amount (₹)</label>
          <input id="po-total" readonly type="number" min="0" step="any" class="form-control" value="${po?.totalAmount ?? ''}">
        </div>
        <div class="form-group">
          <label for="po-raised-date" class="form-label">Raised Date</label>
          <input id="po-raised-date" type="date" class="form-control" value="${po?.orderDate || todayStr()}">
        </div>
        <div class="form-group">
          <label for="po-exp-delivery" class="form-label">Expected Delivery</label>
          <input id="po-exp-delivery" type="date" class="form-control" value="${po?.requiredDate || ''}">
        </div>
        <div class="form-group">
          <label for="po-invoice" class="form-label">Invoice Ref</label>
          <input id="po-invoice" class="form-control" value="${esc(po?.invoiceRef || '')}" placeholder="Invoice number">
        </div>
        <div class="form-group csp-style-068a8ddc17">
          <label for="po-notes" class="form-label">Notes</label>
          <textarea id="po-notes" class="form-control" rows="2">${esc(po?.notes || '')}</textarea>
        </div>
      </div>
      <div class="csp-style-10b611db3c">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewProcurement.savePO('${po?.id || ''}')`}">
          ${isEdit ? 'Save Changes' : 'Raise PO'}
        </button>
      </div>
    `, 'lg');
  }

  function updateTotal() {
    const qty  = parseFloat(document.getElementById('po-qty')?.value)  || 0;
    const rate = parseFloat(document.getElementById('po-unit-rate')?.value) || 0;
    const totalEl = document.getElementById('po-total');
    if (totalEl) totalEl.value = (qty * rate).toFixed(2);
  }

  const FIXED_FIELD_IDS = ['po-desc', 'po-project', 'po-category', 'po-supplierName', 'po-qty', 'po-unit',
    'po-unit-rate', 'po-total', 'po-raised-date'];
  function _isFixed(po) { return !['DRAFT', 'RAISED'].includes(po.status || 'DRAFT'); }

  function savePO(poId) {
    const desc = document.getElementById('po-desc')?.value.trim();
    const proj = document.getElementById('po-project')?.value;
    if (!desc) { toast('Description is required', 'error'); return; }
    if (!proj) { toast('Please select a project', 'error'); return; }
    const negQty   = parseFloat(document.getElementById('po-qty')?.value);
    const negRate  = parseFloat(document.getElementById('po-unit-rate')?.value);
    const negTotal = parseFloat(document.getElementById('po-total')?.value);
    if (![negQty, negRate].every(n => Number.isNaN(n) || Number.isFinite(n))) { toast('Enter finite quantities and rates', 'error'); return; }
    if (!Projects.find(proj)) { toast('Select an existing project', 'error'); return; }
    const invoice = document.getElementById('po-invoice')?.value.trim();
    if (invoice && (!/^[A-Za-z0-9][A-Za-z0-9/_-]{1,49}$/.test(invoice) ||
      DB.all('procurementOrders').some(p => p.id !== poId && p.projectId === proj && String(p.invoiceRef || '').toLowerCase() === invoice.toLowerCase()))) {
      toast('Enter a valid, unique invoice number', 'error'); return;
    }
    if (negQty <= 0) { toast('Quantity must be greater than zero', 'error'); return; }
    if (negRate < 0 || negTotal < 0) { toast('Rate and total cannot be negative', 'error'); return; }

    const user = Auth.currentUser();
    const isEdit = !!poId;

    const data = {
      title:      desc,
      projectId:        proj,
      category:         document.getElementById('po-category')?.value || 'CONSUMABLES',
      supplierName:           document.getElementById('po-supplierName')?.value.trim() || '',
      qty:         Number.isFinite(negQty) ? negQty : null,
      unit:             document.getElementById('po-unit')?.value || 'nos',
      unitRate:         Number.isFinite(negRate) ? negRate : null,
      totalAmount:      Number.isFinite(negQty) && Number.isFinite(negRate) ? Math.round(negQty * negRate * 100) / 100 : null,
      currency:         'INR',
      orderDate:       document.getElementById('po-raised-date')?.value || todayStr(),
      requiredDate: document.getElementById('po-exp-delivery')?.value || '',
      invoiceRef:       document.getElementById('po-invoice')?.value.trim() || '',
      notes:            document.getElementById('po-notes')?.value.trim() || '',
    };

    if (isEdit) {
      const prev = DB.find('procurementOrders', poId);
      if (_isFixed(prev)) {
        Object.keys(data).filter(k => !['requiredDate', 'invoiceRef', 'notes'].includes(k)).forEach(k => delete data[k]);
      }
      DB.update('procurementOrders', poId, data);
      DB.audit(user?.id, 'procurementOrders', poId, 'UPDATE', prev, data);
      Modal.close();
      toast('PO updated', 'success');
    } else {
      data.poNumber    = nextPONumber();
      data.status      = 'DRAFT';
      data.raisedById  = user?.id || null;
      data.approvedById = null;
      data.receivedDate = null;
      const created = DB.insert('procurementOrders', data);
      DB.audit(user?.id, 'procurementOrders', created.id, 'CREATE', null, data);
      Modal.close();
      toast(`${data.poNumber} saved as draft`, 'success');
    }

    render(_activeProject);
  }

  return {
    render,
    setProjectFilter,
    setStatusFilter,
    setCategoryFilter,
    clearFilters,
    advance,
    openAddModal,
    openEditModal,
    updateTotal,
    savePO,
  };

})();
