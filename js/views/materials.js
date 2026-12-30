/**
 * views/materials.js — Material & Spare Parts Tracker
 * Tracks materials in a catalog and their issuance/return against work orders.
 * Two tables: `materialCatalog` (stock master) and `materialIssues` (transactions).
 */

const ViewMaterials = globalThis.ViewMaterials = (() => {

  const CATEGORIES = [
    'TRANSFORMER_OIL', 'GASKET', 'BUSHING', 'CABLE',
    'HARDWARE', 'CONSUMABLE', 'PPE', 'TOOLS', 'SPARE_PARTS', 'OTHER',
  ];

  const UNITS = ['nos', 'litres', 'kg', 'metres', 'sets'];

  const CATEGORY_ICONS = {
    TRANSFORMER_OIL: '🛢',
    GASKET:          '🔩',
    BUSHING:         '⚡',
    CABLE:           '🔌',
    HARDWARE:        '🔧',
    CONSUMABLE:      '📦',
    PPE:             '🦺',
    TOOLS:           '🪛',
    SPARE_PARTS:     '⚙️',
    OTHER:           '📋',
  };

  /* ── State ───────────────────────────────────────────────────────────── */
  let _activeTab = 'catalog';
  let _filterWoId = '';

  /* ── Domain helpers ──────────────────────────────────────────────────── */
  function allItems()  { return DB.all('materialCatalog').sort((a,b) => String(a.materialCode || '').localeCompare(String(b.materialCode || ''))); }
  function allIssues() { return DB.all('materialIssues').sort((a,b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || ''))); }

  function isLowStock(item) {
    // A catalogue row with no reorder level configured is not "low stock" —
    // without this guard every item reads 0 <= 0 and flags as LOW.
    const min = Number(item.minStockQty) || 0;
    if (min <= 0) return false;
    return Number(item.currentStockQty || 0) <= min;
  }

  function nextItemCode() {
    const all = DB.all('materialCatalog');
    let num = all.reduce((m, r) => { const x = /^MAT-(\d+)$/.exec(r.materialCode || ''); return x ? Math.max(m, parseInt(x[1], 10)) : m; }, 0) + 1;
    while (all.some(r => r.materialCode === `MAT-${String(num).padStart(3, '0')}`)) num++;
    return `MAT-${String(num).padStart(3, '0')}`;
  }

  function nowISO() { return new Date().toISOString(); }

  function openWorkOrders() {
    return WorkOrders.all().filter(w =>
      ['ASSIGNED', 'IN_PROGRESS', 'PENDING'].includes(w.status)
    );
  }

  /* ── Main render (tabbed) ────────────────────────────────────────────── */
  function render(tab) {
    _activeTab = tab || 'catalog';
    setBreadcrumb([{ label: 'Materials & Spares' }]);

    const items  = allItems();
    const issues = allIssues();
    const lowStockCount = items.filter(isLowStock).length;
    const totalCategories = new Set(items.map(i => i.category)).size;

    const canManage = Auth.can(['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER']);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Materials &amp; Spare Parts</div>
          <div class="page-sub">Catalog and issuance tracking for field operations</div>
        </div>
        <div class="csp-style-80cb878caf">
          ${_activeTab === 'catalog' && canManage
            ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewMaterials.openAddItemModal()`}">+ Add Item</button>`
            : ''}
        </div>
      </div>

      <div class="csp-style-2e663a95e3">
        <button data-tab="catalog" data-csp-onclick="${sealDelegatedAction`ViewMaterials.switchTab('catalog')`}"
          data-csp-style="padding:.5rem 1.25rem;border:none;background:none;cursor:pointer;font-weight:600;
                 border-bottom:${_activeTab==='catalog' ? '2px solid var(--color-primary);color:var(--color-primary);margin-bottom:-2px' : '2px solid transparent;color:var(--color-text-muted)'};font-size:.9rem">
          Catalog
        </button>
        <button data-tab="issues" data-csp-onclick="${sealDelegatedAction`ViewMaterials.switchTab('issues')`}"
          data-csp-style="padding:.5rem 1.25rem;border:none;background:none;cursor:pointer;font-weight:600;
                 border-bottom:${_activeTab==='issues' ? '2px solid var(--color-primary);color:var(--color-primary);margin-bottom:-2px' : '2px solid transparent;color:var(--color-text-muted)'};font-size:.9rem">
          Issues &amp; Returns
        </button>
      </div>

      <div id="materials-content">
        ${_activeTab === 'catalog' ? renderCatalogContent(items, lowStockCount, totalCategories, canManage) : renderIssuesContent(issues)}
      </div>
    `);
  }

  /* ── Tab switch (only replaces inner content) ────────────────────────── */
  function switchTab(tab) {
    _activeTab = tab;
    const el = document.getElementById('materials-content');
    if (!el) { render(tab); return; }

    const items  = allItems();
    const issues = allIssues();
    const lowStockCount   = items.filter(isLowStock).length;
    const totalCategories = new Set(items.map(i => i.category)).size;
    const canManage = Auth.can(['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER']);

    // Update tab button styles
    const tabs = document.querySelectorAll('button[data-tab]');
    tabs.forEach(btn => {
      const t = btn.dataset.tab;
      btn.style.borderBottom   = t === tab ? '2px solid var(--color-primary)' : '2px solid transparent';
      btn.style.color          = t === tab ? 'var(--color-primary)' : 'var(--color-text-muted)';
      btn.style.marginBottom   = t === tab ? '-2px' : '0';
    });

    // Update add button
    const pageActions = document.querySelector('.page-header .btn-primary');
    if ((tab === 'catalog' && canManage) !== !!pageActions) { render(tab); return;
      // re-render fully to show the button
    }

    el.innerHTML = tab === 'catalog'
      ? renderCatalogContent(items, lowStockCount, totalCategories, canManage)
      : renderIssuesContent(issues);
  }

  /* ── Catalog tab content ─────────────────────────────────────────────── */
  function renderCatalogContent(items, lowStockCount, totalCategories, canManage) {
    const rows = items.length === 0
      ? `<tr><td colspan="9"><div class="empty-state"><p>No items in catalog.</p>
           ${canManage ? `<button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewMaterials.openAddItemModal()`}">+ Add First Item</button>` : ''}
         </div></td></tr>`
      : items.map(item => {
          const low = isLowStock(item);
          const rowStyle = low ? 'background:rgba(245,158,11,0.08)' : '';
          return `<tr data-csp-style="${rowStyle}">
            <td class="font-mono csp-style-a726b01e4d">${item.materialCode}</td>
            <td>
              <span class="csp-style-c53eff106c">${CATEGORY_ICONS[item.category] || '📋'}</span>
              <strong>${esc(item.name)}</strong>
              ${item.description ? `<div class="csp-style-2e62f17f77">${esc(item.description)}</div>` : ''}
            </td>
            <td class="csp-style-a726b01e4d">${String(item.category || '—').replace(/_/g,' ')}</td>
            <td class="csp-style-54c2afb7ba">${Number(item.currentStockQty).toLocaleString()}</td>
            <td class="csp-style-da4cbaf67d">${Number(item.minStockQty).toLocaleString()}</td>
            <td>${low ? '<span class="csp-style-0a31f17c3d" title="Low stock">⚠️</span> <span class="badge badge-warning csp-style-652db75ef3">Low</span>' : '<span class="badge badge-success csp-style-652db75ef3">OK</span>'}</td>
            <td>${esc(item.unit)}</td>
            <td class="csp-style-bc53535b67">${item.unitCost != null ? Number(item.unitCost).toFixed(2) : '—'}</td>
            <td>
              <div class="csp-style-966656f704">
                ${canManage ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewMaterials.openIssueModal('${item.id}')`}">Issue</button>` : ''}
                ${Auth.can(['ADMIN']) ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewMaterials.deleteItem('${item.id}')`}">✕</button>` : ''}
              </div>
            </td>
          </tr>`;
        }).join('');

    return `
      <div class="csp-style-cc608c0a23">
        <div class="card csp-style-8bb7a6d340">
          <div class="csp-style-2e62f17f77">Total Items</div>
          <div class="csp-style-d520173452">${items.length}</div>
        </div>
        <div class="card" data-csp-style="padding:.75rem 1rem;${lowStockCount > 0 ? 'border-color:#f59e0b' : ''}">
          <div class="csp-style-2e62f17f77">Low Stock</div>
          <div data-csp-style="font-size:1.5rem;font-weight:700;color:${lowStockCount > 0 ? '#f59e0b' : 'inherit'}">${lowStockCount}</div>
        </div>
        <div class="card csp-style-8bb7a6d340">
          <div class="csp-style-2e62f17f77">Categories</div>
          <div class="csp-style-d520173452">${totalCategories}</div>
        </div>
      </div>
      <div class="card csp-style-b9e7e46305">
        <div class="csp-style-0ddf068bfb">
          <table class="data-table">
            <thead><tr>
              <th>Code</th><th>Item</th><th>Category</th>
              <th class="csp-style-54c2afb7ba">In Stock</th>
              <th class="csp-style-54c2afb7ba">Min Stock</th>
              <th>Status</th><th>Unit</th>
              <th class="csp-style-54c2afb7ba">Unit Cost</th>
              <th></th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  /* ── Issues tab content ──────────────────────────────────────────────── */
  function renderIssuesContent(issues) {
    const wos = WorkOrders.all();

    const filtered = _filterWoId
      ? issues.filter(i => i.workOrderId === _filterWoId)
      : issues;

    const rows = filtered.length === 0
      ? `<tr><td colspan="8"><div class="empty-state"><p>No issue records${_filterWoId ? ' for this work order' : ''}.</p></div></td></tr>`
      : filtered.map(iss => {
          const item    = DB.find('materialCatalog', iss.catalogId);
          const wo      = WorkOrders.find(iss.workOrderId);
          const balance = Number(iss.quantityIssued) - Number(iss.returnedQty || 0);
          return `<tr>
            <td>
              ${item ? `<strong>${esc(item.name)}</strong>
              <div class="font-mono csp-style-2e62f17f77">${item.materialCode}</div>` : '—'}
            </td>
            <td class="font-mono csp-style-a726b01e4d">${wo ? wo.workOrderCode : '—'}</td>
            <td class="csp-style-54c2afb7ba">${Number(iss.quantityIssued).toLocaleString()} ${item ? item.unit : ''}</td>
            <td class="csp-style-1f055d24db">${iss.issuedAt ? iss.issuedAt.slice(0,10) : '—'}</td>
            <td class="csp-style-54c2afb7ba">${Number(iss.returnedQty || 0).toLocaleString()} ${item ? item.unit : ''}</td>
            <td data-csp-style="text-align:right;font-weight:600;color:${balance > 0 ? 'var(--color-warning,#f59e0b)' : 'inherit'}">${balance.toLocaleString()} ${item ? item.unit : ''}</td>
            <td class="csp-style-9147505746">${iss.purposeNote || '—'}</td>
            <td>
              ${balance > 0 && Auth.can(['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER'])
                ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewMaterials.openReturnModal('${iss.id}')`}">Return</button>`
                : balance === 0 ? '<span class="badge badge-success csp-style-652db75ef3">Returned</span>' : ''}
            </td>
          </tr>`;
        }).join('');

    const woOptions = wos.map(w =>
      `<option value="${w.id}" ${_filterWoId === w.id ? 'selected' : ''}>${w.workOrderCode}</option>`
    ).join('');

    return `
      <div class="csp-style-e3f2a0c5a3">
        <label class="csp-style-2eb02442a6">Filter by Work Order:</label>
        <select class="form-control csp-style-55585d51f2" data-csp-onchange="${sealDelegatedAction`ViewMaterials._filterByWO(this.value)`}" aria-label="Filter by Work Order:">
          <option value="">All Work Orders</option>
          ${woOptions}
        </select>
      </div>
      <div class="card csp-style-b9e7e46305">
        <div class="csp-style-0ddf068bfb">
          <table class="data-table">
            <thead><tr>
              <th>Item</th><th>Work Order</th>
              <th class="csp-style-54c2afb7ba">Issued</th>
              <th>Date</th>
              <th class="csp-style-54c2afb7ba">Returned</th>
              <th class="csp-style-54c2afb7ba">Balance</th>
              <th>Purpose</th>
              <th></th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function _filterByWO(woId) {
    _filterWoId = woId;
    switchTab('issues');
  }

  /* ── Add item modal ──────────────────────────────────────────────────── */
  function openAddItemModal() {
    const catOptions = CATEGORIES.map(c =>
      `<option value="${c}">${CATEGORY_ICONS[c] || ''} ${c.replace(/_/g,' ')}</option>`
    ).join('');
    const unitOptions = UNITS.map(u => `<option value="${u}">${u}</option>`).join('');

    Modal.open('Add Catalog Item', `
      <div class="csp-style-a0e5339fa7">
        <div class="form-group">
          <label for="mi-name" class="form-label">Name *</label>
          <input id="mi-name" class="form-control" placeholder="e.g. Transformer Oil (Diala S4 ZX-I)">
        </div>
        <div class="form-group">
          <label for="mi-category" class="form-label">Category *</label>
          <select id="mi-category" class="form-control">${catOptions}</select>
        </div>
        <div class="form-group">
          <label for="mi-unit" class="form-label">Unit *</label>
          <select id="mi-unit" class="form-control">${unitOptions}</select>
        </div>
        <div class="form-group">
          <label for="mi-cost" class="form-label">Unit Cost</label>
          <input id="mi-cost" class="form-control" type="number" min="0" step="0.01" placeholder="0.00">
        </div>
        <div class="form-group">
          <label for="mi-current" class="form-label">Current Stock *</label>
          <input id="mi-current" class="form-control" type="number" min="0" step="0.001" value="0">
        </div>
        <div class="form-group">
          <label for="mi-min" class="form-label">Min Stock *</label>
          <input id="mi-min" class="form-control" type="number" min="0" step="0.001" value="0">
        </div>
      </div>
      <div class="form-group">
        <label for="mi-desc" class="form-label">Description</label>
        <textarea id="mi-desc" class="form-control" rows="2" placeholder="Optional notes or specifications…"></textarea>
      </div>
      <div class="csp-style-762966ae72">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewMaterials.createItem()`}">Add Item</button>
      </div>
    `, 'lg');
  }

  function createItem() {
    const name     = document.getElementById('mi-name')?.value?.trim();
    const category = document.getElementById('mi-category')?.value;
    const unit     = document.getElementById('mi-unit')?.value;
    const cost     = document.getElementById('mi-cost')?.value;
    const current  = document.getElementById('mi-current')?.value;
    const min      = document.getElementById('mi-min')?.value;
    const desc     = document.getElementById('mi-desc')?.value?.trim();

    if (!name) { toast('Item name is required', 'danger'); return; }
    if (!category || !unit) { toast('Category and unit are required', 'danger'); return; }
    if (name.length < 2 || name.length > 150 ||
      [cost, current, min].some(v => v !== '' && v != null && (!Number.isFinite(Number(v)) || Number(v) < 0))) {
      toast('Check item name, cost and stock quantities', 'danger'); return;
    }

    const u   = Auth.currentUser();
    const now = nowISO();
    const created = DB.insert('materialCatalog', {
      materialCode:        nextItemCode(),
      name,
      description:     desc || null,
      category,
      unit,
      minStockQty:     Number(min) || 0,
      currentStockQty: Number(current) || 0,
      unitCost:        cost !== '' && cost != null ? Number(cost) : null,
      createdAt:       now,
      updatedAt:       now,
    });

    DB.audit(u.id, 'MaterialCatalog', created.id, 'CREATE', null, { name, category });
    Modal.close();
    toast(`Item "${name}" added to catalog`, 'success');
    render('catalog');
  }

  /* ── Issue item modal ────────────────────────────────────────────────── */
  function openIssueModal(catalogId) {
    const item = DB.find('materialCatalog', catalogId);
    if (!item) { toast('Item not found', 'danger'); return; }

    const wos = openWorkOrders();
    if (wos.length === 0) {
      toast('No open work orders available for issuance', 'danger');
      return;
    }

    const woOptions = wos.map(w => `<option value="${w.id}">${w.workOrderCode} — ${w.type ? w.type.replace(/_/g,' ') : ''}</option>`).join('');

    Modal.open(`Issue: ${item.name}`, `
      <div class="alert alert-info csp-style-58e97df0c3">
        <strong>${item.materialCode}</strong> · ${CATEGORY_ICONS[item.category] || ''} ${String(item.category || '—').replace(/_/g,' ')} ·
        Current stock: <strong>${Number(item.currentStockQty).toLocaleString()} ${esc(item.unit)}</strong>
        ${isLowStock(item) ? ' · <span class="csp-style-6a6a237e2c">⚠️ Low stock</span>' : ''}
      </div>
      <div class="form-group">
        <label for="iss-wo" class="form-label">Work Order *</label>
        <select id="iss-wo" class="form-control">
          <option value="">Select work order</option>
          ${woOptions}
        </select>
      </div>
      <div class="form-group">
        <label for="iss-qty" class="form-label">Quantity * (max: ${Number(item.currentStockQty).toLocaleString()} ${esc(item.unit)})</label>
        <input id="iss-qty" class="form-control" type="number" min="0.001" max="${item.currentStockQty}" step="0.001" placeholder="0">
      </div>
      <div class="form-group">
        <label for="iss-purposeNote" class="form-label">Purpose *</label>
        <input id="iss-purposeNote" class="form-control" placeholder="e.g. Oil top-up for T1 commissioning">
      </div>
      <div class="form-group">
        <label for="iss-notes" class="form-label">Notes</label>
        <textarea id="iss-notes" class="form-control" rows="2" placeholder="Optional notes…"></textarea>
      </div>
      <div class="csp-style-762966ae72">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewMaterials.issueItem('${catalogId}')`}">Issue</button>
      </div>
    `, 'md');
  }

  function issueItem(catalogId) {
    const item = DB.find('materialCatalog', catalogId);
    if (!item) { toast('Item not found', 'danger'); return; }

    const woId   = document.getElementById('iss-wo')?.value;
    const qty    = Number(document.getElementById('iss-qty')?.value || 0);
    const purposeNote = document.getElementById('iss-purposeNote')?.value?.trim();
    const notes  = document.getElementById('iss-notes')?.value?.trim();

    if (!woId)    { toast('Select a work order', 'danger'); return; }
    if (!Number.isFinite(qty) || qty <= 0) { toast('Enter a valid quantity', 'danger'); return; }
    if (qty > Number(item.currentStockQty)) {
      toast(`Quantity exceeds available stock (${item.currentStockQty} ${item.unit})`, 'danger');
      return;
    }
    if (!purposeNote) { toast('Purpose is required', 'danger'); return; }

    if (!openWorkOrders().some(w => w.id === woId)) { toast('Select an open work order', 'danger'); return; }
    const u   = Auth.currentUser();
    const now = nowISO();

    const issRec = DB.insert('materialIssues', {
      catalogId,
      workOrderId:  woId,
      quantityIssued:     qty,
      issuedById:   u.id,
      issuedAt:     now,
      returnedQty:  0,
      returnedAt:   null,
      purposeNote,
      notes:        notes || null,
      createdAt:    now,
      updatedAt:    now,
    });

    const prevStock = item.currentStockQty;
    DB.update('materialCatalog', catalogId, {
      currentStockQty: Number(item.currentStockQty) - qty,
      updatedAt:       now,
    });

    DB.audit(u.id, 'MaterialIssue', issRec.id, 'CREATE', null, { catalogId, qty, woId });
    DB.audit(u.id, 'MaterialCatalog', catalogId, 'STOCK_DECREMENT', { currentStockQty: prevStock }, { currentStockQty: Number(item.currentStockQty) - qty });

    Modal.close();
    toast(`Issued ${qty} ${item.unit} of ${item.name}`, 'success');
    render(_activeTab);
  }

  /* ── Return item modal ───────────────────────────────────────────────── */
  function openReturnModal(issueId) {
    const iss = DB.find('materialIssues', issueId);
    if (!iss) { toast('Issue record not found', 'danger'); return; }

    const item       = DB.find('materialCatalog', iss.catalogId);
    const maxReturn  = Number(iss.quantityIssued) - Number(iss.returnedQty || 0);

    Modal.open('Return Items', `
      <div class="alert alert-info csp-style-58e97df0c3">
        ${item ? `<strong>${esc(item.name)}</strong> (${item.materialCode}) — ` : ''}
        Originally issued: ${Number(iss.quantityIssued).toLocaleString()} ${item ? item.unit : ''}<br>
        Already returned: ${Number(iss.returnedQty || 0).toLocaleString()} ${item ? item.unit : ''}<br>
        <strong>Returnable: ${maxReturn.toLocaleString()} ${item ? item.unit : ''}</strong>
      </div>
      <div class="form-group">
        <label for="ret-qty" class="form-label">Return Quantity * (max: ${maxReturn.toLocaleString()} ${item ? item.unit : ''})</label>
        <input id="ret-qty" class="form-control" type="number" min="0.001" max="${maxReturn}" step="0.001" value="${maxReturn}">
      </div>
      <div class="form-group">
        <label for="ret-notes" class="form-label">Notes</label>
        <textarea id="ret-notes" class="form-control" rows="2" placeholder="Condition of returned items, reason for partial return, etc."></textarea>
      </div>
      <div class="csp-style-762966ae72">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewMaterials.returnItem('${issueId}')`}">Confirm Return</button>
      </div>
    `, 'md');
  }

  function returnItem(issueId) {
    const iss = DB.find('materialIssues', issueId);
    if (!iss) { toast('Issue record not found', 'danger'); return; }

    const returnQty  = Number(document.getElementById('ret-qty')?.value || 0);
    const notes      = document.getElementById('ret-notes')?.value?.trim();
    const maxReturn  = Number(iss.quantityIssued) - Number(iss.returnedQty || 0);

    if (!Number.isFinite(returnQty) || returnQty <= 0) { toast('Enter a valid return quantity', 'danger'); return; }
    if (returnQty > maxReturn) {
      toast(`Cannot return more than ${maxReturn} (balance outstanding)`, 'danger');
      return;
    }

    const item = DB.find('materialCatalog', iss.catalogId);
    const u    = Auth.currentUser();
    const now  = nowISO();

    if (!item) { toast('Catalog item not found', 'danger'); return; }
    const newReturnedQty = Number(iss.returnedQty || 0) + returnQty;
    const prevIss = { returnedQty: iss.returnedQty };
    DB.update('materialIssues', issueId, {
      returnedQty: newReturnedQty,
      returnedAt:  now,
      notes:       notes ? (iss.notes ? `${iss.notes}; ${notes}` : notes) : iss.notes,
      updatedAt:   now,
    });

    if (item) {
      const prevStock = item.currentStockQty;
      DB.update('materialCatalog', iss.catalogId, {
        currentStockQty: Number(item.currentStockQty) + returnQty,
        updatedAt:       now,
      });
      DB.audit(u.id, 'MaterialCatalog', iss.catalogId, 'STOCK_INCREMENT',
        { currentStockQty: prevStock },
        { currentStockQty: Number(item.currentStockQty) + returnQty }
      );
    }

    DB.audit(u.id, 'MaterialIssue', issueId, 'RETURN', prevIss, { returnedQty: newReturnedQty });
    Modal.close();
    toast(`Returned ${returnQty} ${item ? item.unit : ''} of ${item ? item.name : 'item'}`, 'success');
    render(_activeTab);
  }

  /* ── Delete catalog item ─────────────────────────────────────────────── */
  function deleteItem(catalogId) {
    if (!Auth.can(['ADMIN'])) { toast('Insufficient permissions', 'danger'); return; }

    const item = DB.find('materialCatalog', catalogId);
    if (!item) return;

    // Check for outstanding issues (issued > returned)
    const issues = DB.filter('materialIssues', i => i.catalogId === catalogId);
    const outstanding = issues.reduce((sum, i) => sum + (Number(i.quantityIssued) - Number(i.returnedQty || 0)), 0);
    if (outstanding > 0) {
      toast(`Cannot delete: ${outstanding} ${item.unit} still outstanding on issue records`, 'danger');
      return;
    }

    Modal.confirmDanger('Delete Catalog Item', `Delete "${item.name}" (${item.materialCode}) from catalog? This cannot be undone.`, () => {
      DB.audit(Auth.currentUser().id, 'MaterialCatalog', catalogId, 'DELETE', item, null);
      DB.delete('materialCatalog', catalogId);
      toast(`Deleted ${item.materialCode} — ${item.name}`, 'success');
      render('catalog');
    });
  }

  return {
    render,
    switchTab,
    openAddItemModal,
    createItem,
    openIssueModal,
    issueItem,
    openReturnModal,
    returnItem,
    deleteItem,
    _filterByWO,
  };
})();
