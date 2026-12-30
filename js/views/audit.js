/**
 * views/audit.js — Audit trail viewer
 */

const ViewAudit = globalThis.ViewAudit = (() => {

  function render() {
    setBreadcrumb([{ label: 'Audit Trail' }]);
    if (!Auth.canDo('viewAudit')) {
      renderMain(`<div class="alert alert-danger">You do not have permission to view the audit trail.</div>`);
      return;
    }

    const entities = [...new Set(AuditTrail.all().map(a => a.entityType).filter(Boolean))].sort();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Audit Trail</div>
          <div class="page-sub">Immutable, append-only activity log</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewAudit.exportCSV()`}">⬇ Export CSV</button>
        </div>
      </div>
      <div class="filter-bar">
        <input type="search" id="audit-search" placeholder="Search entity type…" data-csp-oninput="${sealDelegatedAction`ViewAudit.applyFilter()`}">
        <select id="audit-entity" data-csp-onchange="${sealDelegatedAction`ViewAudit.applyFilter()`}">
          <option value="">All Entities</option>
          ${entities.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join('')}
        </select>
        <select id="audit-action" data-csp-onchange="${sealDelegatedAction`ViewAudit.applyFilter()`}">
          <option value="">All Actions</option>
          ${[...new Set(['CREATE','UPDATE','DELETE', ...AuditTrail.all().map(x => x.action)])].sort().map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('')}
        </select>
      </div>
      <p class="page-sub"><span id="audit-count"></span> records</p>
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>Entity ID</th><th>Details</th>
          </tr></thead>
          <tbody id="audit-tbody"></tbody>
        </table>
      </div>
    `);
    applyFilter();
  }

  function filtered() {
    const q  = (document.getElementById('audit-search')?.value || '').toLowerCase();
    const et = document.getElementById('audit-entity')?.value || '';
    const ac = document.getElementById('audit-action')?.value || '';
    let list = AuditTrail.all();
    if (q)  list = list.filter(a => String(a.entityType || '').toLowerCase().includes(q));
    if (et) list = list.filter(a => a.entityType === et);
    if (ac) list = list.filter(a => a.action === ac);
    return list;
  }

  function applyFilter() {
    const list = filtered();
    renderTable(list);
    const count = document.getElementById('audit-count');
    if (count) count.textContent = String(list.length);
  }

  function renderTable(list) {
    const tbody = document.getElementById('audit-tbody');
    if (!tbody) return;
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><p>No audit records</p></div></td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(a => {
      const actor = Users.find(a.actorId);
      let detail = '';
      if (a.action === 'UPDATE' && a.newState) {
        const changed = Object.keys(a.newState || {}).filter(k => a.previousState && a.previousState[k] !== a.newState[k]);
        detail = changed.slice(0,3).map(k => `<span class="csp-style-9c8bc40d97">${esc(k)}</span>`).join(' ');
      }
      return `<tr>
        <td class="text-sm text-gray-500 csp-style-86abdab991">${fmtDateTime(a.occurredAt)}</td>
        <td class="text-sm">${esc(actor ? actor.fullName : String(a.actorId || '').slice(0,8)+'…')}</td>
        <td>${['CREATE','UPDATE','DELETE'].includes(a.action) ? badge(a.action) : esc(a.action)}</td>
        <td class="text-sm font-medium">${esc(a.entityType)}</td>
        <td class="text-xs text-gray-400 csp-style-72126da263">${esc(String(a.entityId || '').slice(0,12))}…</td>
        <td>${detail}</td>
      </tr>`;
    }).join('');
  }

  function exportCSV() {
    if (!Auth.canDo('viewAudit')) return;
    const list = filtered();
    if (!window.confirm(`Export ${list.length} audit records?`)) return;
    const rows = list.map(a => ({
      occurredAt: a.occurredAt, action: a.action, entityType: a.entityType,
      entityId: a.entityId, actorId: a.actorId,
      actorName: Users.find(a.actorId)?.fullName || ''
    }));
    ExportUtils.csv(rows, ['occurredAt','action','entityType','entityId','actorId','actorName'], 'audit-trail.csv');
  }

  return { render, applyFilter, exportCSV };
})();
