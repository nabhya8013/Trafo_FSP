/**
 * views/punchlist.js — Pre-Handover Punch List
 *
 * Tracks snag items (punch items) that must be cleared before a work order
 * can be handed over. Supports OPEN → IN_PROGRESS → RESOLVED / WAIVED / CLOSED
 * workflow with category classification and priority weighting.
 *
 * Table: punchItems
 * Fields: id, punchCode, workOrderId, category, title, description,
 *         raisedById, raisedAt, assignedToId, priority, status,
 *         targetDate, resolvedById, resolvedAt, resolutionNote,
 *         createdAt, updatedAt
 */

const ViewPunchList = globalThis.ViewPunchList = (() => {

  const CATEGORIES = [
    'CIVIL', 'ELECTRICAL', 'MECHANICAL', 'DOCUMENTATION',
    'TESTING', 'SAFETY', 'COSMETIC', 'OTHER',
  ];

  const CATEGORY_ICONS = {
    CIVIL:         '🏗',
    ELECTRICAL:    '⚡',
    MECHANICAL:    '⚙️',
    DOCUMENTATION: '📄',
    TESTING:       '🔬',
    SAFETY:        '🦺',
    COSMETIC:      '🎨',
    OTHER:         '📌',
  };

  const PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'];
  const STATUSES   = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'WAIVED', 'CLOSED'];

  const PRIORITY_BADGE = {
    HIGH:   'badge-danger',
    MEDIUM: 'badge-warning',
    LOW:    'badge-info',
  };

  const STATUS_BADGE = {
    OPEN:        'badge-danger',
    IN_PROGRESS: 'badge-warning',
    RESOLVED:    'badge-success',
    WAIVED:      'badge-outline',
    CLOSED:      'badge-outline',
  };

  /* ── Helpers ─────────────────────────────────────────────────────────── */

  function nowIso() { return new Date().toISOString(); }

  function fmtDate(str) {
    if (!str) return '—';
    return new Date(str).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  function allItems() {
    return DB.all('punchItems').sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  function itemsForWO(woId) {
    return DB.filter('punchItems', p => p.workOrderId === woId)
      .sort((a, b) => {
        const priOrder = { HIGH: 0, MEDIUM: 1, LOW: 2 };
        return (priOrder[a.priority] ?? 3) - (priOrder[b.priority] ?? 3)
          || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
  }

  function nextPunchCode() {
    const all = DB.all('punchItems');
    const nums = all
      .map(p => parseInt((p.punchCode || '').replace('PL-', ''), 10))
      .filter(n => !isNaN(n));
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return 'PL-' + String(next).padStart(3, '0');
  }

  function priorityBadge(pri) {
    const cls = PRIORITY_BADGE[pri] || 'badge-outline';
    return `<span class="badge ${cls}">${pri}</span>`;
  }

  function statusBadge(st) {
    const cls = STATUS_BADGE[st] || 'badge-outline';
    return `<span class="badge ${cls}">${st.replace('_', ' ')}</span>`;
  }

  function categoryLabel(cat) {
    return (CATEGORY_ICONS[cat] || '') + ' ' + (cat || '').replace(/_/g, ' ');
  }

  function userName(userId) {
    if (!userId) return '—';
    const u = DB.find('users', userId);
    return u ? u.fullName : '—';
  }

  function userOptions(selectedId) {
    const users = DB.all('users');
    return `<option value="">— Unassigned —</option>` +
      users.map(u => `<option value="${u.id}" ${selectedId === u.id ? 'selected' : ''}>${esc(u.fullName)}</option>`).join('');
  }

  function isDone(status) {
    return status === 'RESOLVED' || status === 'WAIVED' || status === 'CLOSED';
  }

  function progressStats(items) {
    const total    = items.length;
    const resolved = items.filter(p => isDone(p.status)).length;
    const pct      = total > 0 ? Math.round((resolved / total) * 100) : 0;
    return { total, resolved, pct };
  }

  function progressBar(pct) {
    const color = pct === 100 ? 'var(--color-success)'
                : pct > 50   ? 'var(--color-warning)'
                :               'var(--color-danger)';
    return `<div class="csp-style-1c13bab4d6">
      <div data-csp-style="background:${color}; width:${pct}%; height:100%; border-radius:99px;"></div>
    </div>`;
  }

  /* ── Public: render ──────────────────────────────────────────────────── */

  function render(woId) {
    if (woId) { renderForWorkOrder(woId); return; }
    renderPicker();
  }

  /* ── Work order picker ───────────────────────────────────────────────── */

  function renderPicker() {
    setBreadcrumb([{ label: 'Punch List' }]);
    const workOrders = WorkOrders.all();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Pre-Handover Punch List</div>
          <div class="page-sub">Snag items across all work orders — select a work order to manage</div>
        </div>
      </div>

      ${workOrders.length === 0
        ? `<div class="empty-state"><p>No work orders found. Create a work order first.</p></div>`
        : `<div class="card csp-style-811b697b85">
            <table class="data-table">
              <thead><tr>
                <th>Work Order</th>
                <th>Type</th>
                <th>Status</th>
                <th class="csp-style-91a87015f4">Total Items</th>
                <th class="csp-style-91a87015f4">Open</th>
                <th>Resolved %</th>
                <th>Actions</th>
              </tr></thead>
              <tbody>
                ${workOrders.map(wo => {
                  const items  = itemsForWO(wo.id);
                  const { total, resolved, pct } = progressStats(items);
                  const open = items.filter(p => p.status === 'OPEN').length;
                  return `<tr>
                    <td>
                      <div class="csp-style-1e5fd36772"
                           data-csp-onclick="${sealDelegatedAction`ViewPunchList.render('${wo.id}')`}">${wo.workOrderCode}</div>
                    </td>
                    <td><span class="badge badge-info">${wo.type.replace(/_/g, ' ')}</span></td>
                    <td>${statusBadge(wo.status)}</td>
                    <td class="csp-style-0ee3f89e5b">${total}</td>
                    <td class="csp-style-91a87015f4">
                      ${open > 0
                        ? `<span class="badge badge-danger">${open}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td class="csp-style-651945a073">
                      <div class="csp-style-f973bb4d1b">${resolved}/${total} (${pct}%)</div>
                      ${total > 0 ? progressBar(pct) : `<span class="csp-style-321119be3d">No items</span>`}
                    </td>
                    <td>
                      <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewPunchList.render('${wo.id}')`}">Open →</button>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
    `);
  }

  /* ── Punch list for a work order ─────────────────────────────────────── */

  function renderForWorkOrder(woId) {
    const wo = WorkOrders.find(woId);
    if (!wo) { toast('Work order not found', 'danger'); render(); return; }

    const items  = itemsForWO(woId);
    const { total, resolved, pct } = progressStats(items);
    const allClear = total > 0 && items.every(p => isDone(p.status));
    const isAdmin  = Auth.can(['ADMIN']);

    setBreadcrumb([
      { label: 'Punch List', href: '/punchlist' },
      { label: wo.workOrderCode },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Punch List — ${wo.workOrderCode}</div>
          <div class="page-sub">Pre-handover snag tracker</div>
        </div>
        <div class="csp-style-dd5596e165">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewPunchList.render()`}">← All Work Orders</button>
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewPunchList.printPunchList('${woId}')`}">🖨 Print</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPunchList.openAddModal('${woId}')`}">+ Add Item</button>
        </div>
      </div>

      ${allClear
        ? `<div class="alert alert-info csp-style-458bf40f3e">
             ✅ Punch List Clear! All ${total} items resolved/waived/closed. Ready for handover.
           </div>`
        : ''}

      <!-- Progress summary -->
      <div class="card csp-style-fc256fe32d">
        <div class="csp-style-e642626425">
          <div class="csp-style-51a0046e48">${resolved} / ${total} items resolved (${pct}%)</div>
          <div class="csp-style-83807b4fd4">
            <span>Open: <strong class="csp-style-2cb6eb9ba8">${items.filter(p => p.status === 'OPEN').length}</strong></span>
            <span>·</span>
            <span>In Progress: <strong class="csp-style-30d76ad8f3">${items.filter(p => p.status === 'IN_PROGRESS').length}</strong></span>
            <span>·</span>
            <span>High Priority: <strong class="csp-style-2cb6eb9ba8">${items.filter(p => p.priority === 'HIGH').length}</strong></span>
          </div>
        </div>
        ${total > 0 ? progressBar(pct) : `<div class="csp-style-aa300c9c89">No items yet</div>`}
      </div>

      <!-- Filter bar -->
      <div class="card csp-style-cebd8a4e49">
        <span class="csp-style-ae5a76a088">Filter:</span>
        <select id="pl-filter-status" class="form-control csp-style-1057a9eaa2"
                data-csp-onchange="${sealDelegatedAction`ViewPunchList.filterPunchList('${woId}')`}">
          <option value="">All Statuses</option>
          ${STATUSES.map(s => `<option value="${s}">${s.replace('_', ' ')}</option>`).join('')}
        </select>
        <select id="pl-filter-cat" class="form-control csp-style-1057a9eaa2"
                data-csp-onchange="${sealDelegatedAction`ViewPunchList.filterPunchList('${woId}')`}">
          <option value="">All Categories</option>
          ${CATEGORIES.map(c => `<option value="${c}">${categoryLabel(c)}</option>`).join('')}
        </select>
      </div>

      ${items.length === 0
        ? `<div class="empty-state">
             <p>No punch items yet for this work order.</p>
             <button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewPunchList.openAddModal('${woId}')`}">+ Add First Item</button>
           </div>`
        : `<div class="card csp-style-811b697b85">
             <table class="data-table">
               <thead><tr>
                 <th>Code</th>
                 <th>Category</th>
                 <th>Title</th>
                 <th>Priority</th>
                 <th>Status</th>
                 <th>Raised By</th>
                 <th>Assigned To</th>
                 <th>Target Date</th>
                 <th>Resolved</th>
                 <th>Actions</th>
               </tr></thead>
               <tbody id="pl-tbody">${renderRows(items, woId, isAdmin)}</tbody>
             </table>
           </div>`}
    `);
  }

  /* ── Table rows (used for initial render and filter refresh) ──────────── */

  function renderRows(items, woId, isAdmin) {
    if (items.length === 0) {
      return `<tr><td colspan="10"><div class="empty-state"><p>No items match the selected filters.</p></div></td></tr>`;
    }
    return items.map(p => `
      <tr>
        <td><span class="font-mono csp-style-1fe8667280">${p.punchCode}</span></td>
        <td class="csp-style-c3af507876">${categoryLabel(p.category)}</td>
        <td>
          <div class="csp-style-02a2d333e2">${esc(p.title)}</div>
          ${p.description ? `<div class="csp-style-2b1e502c40">${esc(p.description.slice(0, 80))}${p.description.length > 80 ? '…' : ''}</div>` : ''}
        </td>
        <td>${priorityBadge(p.priority)}</td>
        <td>${statusBadge(p.status)}</td>
        <td class="csp-style-1fe8667280">${userName(p.raisedById)}</td>
        <td class="csp-style-1fe8667280">${p.assignedToId ? userName(p.assignedToId) : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
        <td class="csp-style-1fe8667280">${p.targetDate ? fmtDate(p.targetDate) : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
        <td class="csp-style-1fe8667280">${p.resolvedAt ? fmtDate(p.resolvedAt) : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
        <td>
          <div class="csp-style-a72071ae38">
            <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewPunchList.openUpdateModal('${p.id}')`}">Update</button>
            ${isAdmin && p.status === 'OPEN' ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewPunchList.deleteItem('${p.id}')`}">Delete</button>` : ''}
          </div>
        </td>
      </tr>
    `).join('');
  }

  /* ── Filter punch list ───────────────────────────────────────────────── */

  function filterPunchList(woId) {
    const statusVal = document.getElementById('pl-filter-status')?.value || '';
    const catVal    = document.getElementById('pl-filter-cat')?.value    || '';
    let items = itemsForWO(woId);
    if (statusVal) items = items.filter(p => p.status   === statusVal);
    if (catVal)    items = items.filter(p => p.category === catVal);

    const tbody   = document.getElementById('pl-tbody');
    const isAdmin = Auth.can(['ADMIN']);
    if (tbody) tbody.innerHTML = renderRows(items, woId, isAdmin);
  }

  /* ── Add item modal ──────────────────────────────────────────────────── */

  function openAddModal(woId) {
    const wo = WorkOrders.find(woId);
    if (!wo) { toast('Work order not found', 'danger'); return; }

    Modal.open(`New Punch Item — ${wo.workOrderCode}`, `
      <form id="pl-add-form">
        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="pl-cat" class="form-label">Category *</label>
            <select id="pl-cat" class="form-control" required>
              <option value="">Select category…</option>
              ${CATEGORIES.map(c => `<option value="${c}">${categoryLabel(c)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="pl-priority" class="form-label">Priority *</label>
            <select id="pl-priority" class="form-control" required>
              <option value="">Select priority…</option>
              ${PRIORITIES.map(p => `<option value="${p}">${p}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="form-group">
          <label for="pl-title" class="form-label">Title *</label>
          <input id="pl-title" class="form-control" type="text" placeholder="Brief description of the snag item" required>
        </div>
        <div class="form-group">
          <label for="pl-desc" class="form-label">Description</label>
          <textarea id="pl-desc" class="form-control" rows="3" placeholder="Detailed description of the issue, location, specification reference…"></textarea>
        </div>

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="pl-assign" class="form-label">Assigned To</label>
            <select id="pl-assign" class="form-control">
              ${userOptions(null)}
            </select>
          </div>
          <div class="form-group">
            <label for="pl-target" class="form-label">Target Date</label>
            <input id="pl-target" class="form-control" type="date">
          </div>
        </div>

        <div class="csp-style-93cad0d4e3">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Item</button>
        </div>
      </form>
    `, 'lg');

    document.getElementById('pl-add-form').addEventListener('submit', e => {
      e.preventDefault();
      createItem(woId);
    });
  }

  /* ── Create item ─────────────────────────────────────────────────────── */

  function createItem(woId) {
    const cat      = document.getElementById('pl-cat')?.value;
    const title    = document.getElementById('pl-title')?.value?.trim();
    const priority = document.getElementById('pl-priority')?.value;

    if (!cat || !title || !priority) {
      toast('Category, title and priority are required', 'danger');
      return;
    }

    const u   = Auth.currentUser();
    const iso = nowIso();

    const rec = DB.insert('punchItems', {
      punchCode:      nextPunchCode(),
      workOrderId:    woId,
      category:       cat,
      title,
      description:    document.getElementById('pl-desc')?.value?.trim()   || null,
      raisedById:     u.id,
      raisedAt:       iso,
      assignedToId:   document.getElementById('pl-assign')?.value         || null,
      priority,
      status:         'OPEN',
      targetDate:     document.getElementById('pl-target')?.value         || null,
      resolvedById:   null,
      resolvedAt:     null,
      resolutionNote: null,
      createdAt:      iso,
      updatedAt:      iso,
    });

    DB.audit(u.id, 'PunchList', rec.id, 'CREATE', null, rec);
    Modal.close();
    toast('Punch item added ✓', 'success');
    renderForWorkOrder(woId);
  }

  /* ── Update item modal ───────────────────────────────────────────────── */

  function openUpdateModal(itemId) {
    const p = DB.find('punchItems', itemId);
    if (!p) { toast('Item not found', 'danger'); return; }

    Modal.open(`Update Punch Item — ${p.punchCode}`, `
      <div class="csp-style-08981219f1">
        <div class="csp-style-b0690f7760">${categoryLabel(p.category)}</div>
        <div class="csp-style-eed0f8fb89">${esc(p.title)}</div>
        ${p.description ? `<div class="csp-style-55448f1220">${esc(p.description)}</div>` : ''}
      </div>

      <div class="csp-style-cdbe4cf058">
        <div class="form-group">
          <label for="pl-upd-status" class="form-label">Status *</label>
          <select id="pl-upd-status" class="form-control"
                  data-csp-onchange="${sealDelegatedAction`ViewPunchList._toggleResolutionNote()`}">
            ${STATUSES.map(s => `<option value="${s}" ${p.status === s ? 'selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="pl-upd-priority" class="form-label">Priority *</label>
          <select id="pl-upd-priority" class="form-control">
            ${PRIORITIES.map(pr => `<option value="${pr}" ${p.priority === pr ? 'selected' : ''}>${pr}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="csp-style-cdbe4cf058">
        <div class="form-group">
          <label for="pl-upd-assign" class="form-label">Assigned To</label>
          <select id="pl-upd-assign" class="form-control">
            ${userOptions(p.assignedToId)}
          </select>
        </div>
        <div class="form-group">
          <label for="pl-upd-target" class="form-label">Target Date</label>
          <input id="pl-upd-target" class="form-control" type="date" value="${p.targetDate || ''}">
        </div>
      </div>

      <div class="form-group" id="pl-upd-res-group"
           data-csp-style="display:${['RESOLVED', 'WAIVED'].includes(p.status) ? '' : 'none'}">
        <label for="pl-upd-resolution" class="form-label">Resolution Note / Waiver Justification <span id="pl-upd-res-required">${['RESOLVED', 'WAIVED'].includes(p.status) ? '*' : ''}</span></label>
        <textarea id="pl-upd-resolution" class="form-control" rows="3"
                  placeholder="Describe how this item was resolved, or why it is waived…">${p.resolutionNote || ''}</textarea>
      </div>

      <div class="csp-style-93cad0d4e3">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewPunchList.updateItem('${itemId}')`}">Save Changes</button>
      </div>
    `);
  }

  /* ── Toggle resolution note visibility ───────────────────────────────── */

  function _toggleResolutionNote() {
    const statusEl  = document.getElementById('pl-upd-status');
    const resGroup  = document.getElementById('pl-upd-res-group');
    const reqLabel  = document.getElementById('pl-upd-res-required');
    if (!statusEl || !resGroup) return;
    const isResolved = ['RESOLVED', 'WAIVED'].includes(statusEl.value);
    resGroup.style.display = isResolved ? '' : 'none';
    if (reqLabel) reqLabel.textContent = isResolved ? '*' : '';
  }

  /* ── Update item ─────────────────────────────────────────────────────── */

  function updateItem(itemId) {
    const p = DB.find('punchItems', itemId);
    if (!p) { toast('Item not found', 'danger'); return; }

    const status         = document.getElementById('pl-upd-status')?.value;
    const priority       = document.getElementById('pl-upd-priority')?.value;
    const assignedToId   = document.getElementById('pl-upd-assign')?.value   || null;
    const targetDate     = document.getElementById('pl-upd-target')?.value   || null;
    const resolutionNote = document.getElementById('pl-upd-resolution')?.value?.trim() || null;

    if (!Auth.canDo('manageQuality')) { toast('Permission denied', 'danger'); return; }
    if (!STATUSES.includes(status) || !PRIORITIES.includes(priority)) { toast('Invalid status or priority', 'danger'); return; }
    if (p.status === 'CLOSED' && status !== 'CLOSED') { toast('Closed items cannot be reopened here', 'danger'); return; }
    if (['CLOSED','WAIVED'].includes(status) && status !== p.status && Auth.wrote(p)) {
      toast('A different user must close or waive this item', 'danger'); return;
    }
    if (['RESOLVED', 'WAIVED', 'CLOSED'].includes(status) && !resolutionNote) {
      toast(`${status === 'WAIVED' ? 'Justification' : 'Resolution note'} is required when setting status to ${status}`, 'danger');
      return;
    }

    const u    = Auth.currentUser();
    const prev = { ...p };
    const iso  = nowIso();

    const patch = {
      status,
      priority,
      assignedToId,
      targetDate,
      resolutionNote: resolutionNote || p.resolutionNote,
      updatedAt: iso,
    };

    // Set resolvedBy / resolvedAt when transitioning to RESOLVED
    if (status === 'RESOLVED' && p.status !== 'RESOLVED') {
      patch.resolvedById = u.id;
      patch.resolvedAt   = iso;
    }
    // Clear resolved fields only if moving back to an open state
    if (['OPEN', 'IN_PROGRESS'].includes(status) && p.status === 'RESOLVED') {
      patch.resolvedById = null;
      patch.resolvedAt   = null;
    }
    // Stamp who closed/waived an item that never went through RESOLVED
    if (['CLOSED', 'WAIVED'].includes(status)) {
      if (!p.resolvedById) patch.resolvedById = u.id;
      if (!p.resolvedAt)   patch.resolvedAt   = iso;
    }

    DB.update('punchItems', itemId, patch);
    DB.audit(u.id, 'PunchList', itemId, 'UPDATE', prev, { ...p, ...patch });
    Modal.close();
    toast(`Item → ${status.replace('_', ' ')} ✓`, 'success');
    renderForWorkOrder(p.workOrderId);
  }

  /* ── Delete item ─────────────────────────────────────────────────────── */

  function deleteItem(itemId) {
    if (!Auth.can(['ADMIN'])) { toast('Only Admin can delete punch items', 'danger'); return; }

    const p = DB.find('punchItems', itemId);
    if (!p) { toast('Item not found', 'danger'); return; }
    if (p.status !== 'OPEN') { toast('Only OPEN items can be deleted', 'danger'); return; }

    Modal.confirmDanger('Delete Punch Item', `Delete punch item ${p.punchCode} — "${esc(p.title)}"? This cannot be undone.`, () => {
      const u = Auth.currentUser();
      DB.audit(u.id, 'PunchList', itemId, 'DELETE', p, null);
      DB.delete('punchItems', itemId);
      toast('Punch item deleted', 'success');
      renderForWorkOrder(p.workOrderId);
    });
  }

  /* ── Print punch list ────────────────────────────────────────────────── */

  function printPunchList(woId) {
    const wo = WorkOrders.find(woId);
    if (!wo) { toast('Work order not found', 'danger'); return; }

    const items = itemsForWO(woId);
    const { total, resolved, pct } = progressStats(items);

    const priColor = { HIGH: '#dc2626', MEDIUM: '#d97706', LOW: '#2563eb' };
    const stColor  = {
      OPEN:        '#dc2626',
      IN_PROGRESS: '#d97706',
      RESOLVED:    '#16a34a',
      WAIVED:      '#6b7280',
      CLOSED:      '#6b7280',
    };

    const rows = items.map(p => `
      <tr>
        <td class="csp-style-3d71ff38a7">${p.punchCode}</td>
        <td class="csp-style-6cb285c61d">${categoryLabel(p.category)}</td>
        <td class="csp-style-4b17064b30">
          <div class="csp-style-eed0f8fb89">${esc(p.title)}</div>
          ${p.description ? `<div class="csp-style-7535e58042">${esc(p.description.slice(0, 100))}${p.description.length > 100 ? '…' : ''}</div>` : ''}
        </td>
        <td data-csp-style="font-size:11px; font-weight:700; color:${priColor[p.priority] || '#333'}">${p.priority}</td>
        <td data-csp-style="font-size:11px; font-weight:700; color:${stColor[p.status] || '#333'}">${p.status.replace('_', ' ')}</td>
        <td class="csp-style-11a508128d">${userName(p.assignedToId)}</td>
        <td class="csp-style-11a508128d">${p.targetDate ? fmtDate(p.targetDate) : '—'}</td>
        <td class="csp-style-11a508128d">${p.resolvedAt ? fmtDate(p.resolvedAt) : '—'}</td>
        <td class="csp-style-45a76494e9">${p.resolutionNote || '—'}</td>
      </tr>
    `).join('');

    const progColor = pct === 100 ? '#16a34a' : pct > 50 ? '#d97706' : '#dc2626';

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Punch List — ${wo.workOrderCode}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; font-size: 13px; color: #1a1a1a; padding: 32px; }
    h1 { font-size: 20px; margin-bottom: 4px; }
    .sub { font-size: 12px; color: #555; margin-bottom: 20px; }
    .summary { display: flex; gap: 16px; margin-bottom: 20px; flex-wrap: wrap; }
    .kpi { border: 1px solid #ddd; border-radius: 6px; padding: 10px 14px; min-width: 100px; }
    .kpi-label { font-size: 10px; text-transform: uppercase; color: #888; margin-bottom: 4px; }
    .kpi-value { font-size: 16px; font-weight: 700; }
    .prog-bar { background: #e2e8f0; border-radius: 99px; height: 8px; width: 100%; max-width: 300px; margin: 6px 0 16px; }
    .prog-fill { height: 100%; border-radius: 99px; background: ${progColor}; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { background: #f1f5f9; text-align: left; padding: 7px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; border-bottom: 2px solid #cbd5e1; }
    td { padding: 7px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    .footer { margin-top: 24px; border-top: 1px solid #ccc; padding-top: 10px; font-size: 11px; color: #888; display: flex; justify-content: space-between; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <h1>Pre-Handover Punch List</h1>
  <div class="sub">Work Order: <strong>${wo.workOrderCode}</strong> &nbsp;·&nbsp; Printed: ${new Date().toLocaleString('en-IN')}</div>

  <div class="summary">
    <div class="kpi">
      <div class="kpi-label">Total Items</div>
      <div class="kpi-value">${total}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Resolved</div>
      <div class="kpi-value" data-csp-style="color:${progColor}">${resolved}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Open</div>
      <div class="kpi-value csp-style-2056554381">${items.filter(p => p.status === 'OPEN').length}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">High Priority</div>
      <div class="kpi-value csp-style-2056554381">${items.filter(p => p.priority === 'HIGH').length}</div>
    </div>
  </div>

  <div class="csp-style-4837051a10">Progress: ${resolved}/${total} items (${pct}%)</div>
  <div class="prog-bar"><div class="prog-fill" data-csp-style="width:${pct}%"></div></div>

  ${items.length === 0
    ? `<p class="csp-style-c23241c291">No punch items recorded for this work order.</p>`
    : `<table>
        <thead><tr>
          <th>Code</th>
          <th>Category</th>
          <th>Title / Description</th>
          <th>Priority</th>
          <th>Status</th>
          <th>Assigned To</th>
          <th>Target Date</th>
          <th>Resolved</th>
          <th>Resolution Note</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`}

  <div class="footer">
    <span>Work Order: ${wo.workOrderCode}</span>
    <span>${pct === 100 ? '✅ Punch List Clear' : `${total - resolved} item(s) outstanding`}</span>
    <span>Printed: ${new Date().toLocaleString('en-IN')}</span>
  </div>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) { toast('Popup blocked — please allow popups for this site', 'danger'); return; }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  }

  /* ── Public API ──────────────────────────────────────────────────────── */

  return {
    render,
    openAddModal,
    createItem,
    openUpdateModal,
    updateItem,
    deleteItem,
    filterPunchList,
    printPunchList,
    _toggleResolutionNote,
  };

})();
