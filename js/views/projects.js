/**
 * views/projects.js — Project list & detail
 */

const ViewProjects = globalThis.ViewProjects = (() => {

  /* ── Constants ──────────────────────────────────────────────────────── */
  const STATUSES = ['DRAFT', 'PLANNING', 'ACTIVE', 'SUSPENDED', 'COMPLETED', 'CLOSED'];
  const isFinished = s => ['CLOSED', 'COMPLETED'].includes(s);

  /* ── State ──────────────────────────────────────────────────────────── */
  let _viewMode = 'grid'; // 'grid' | 'table'

  /* ── Inline SVG icons ───────────────────────────────────────────────── */
  function iconGrid() {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
      <rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>
    </svg>`;
  }

  function iconList() {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/>
      <line x1="8" y1="18" x2="21" y2="18"/>
      <line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/>
      <line x1="3" y1="18" x2="3.01" y2="18"/>
    </svg>`;
  }

  function iconArrow() {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <line x1="5" y1="12" x2="19" y2="12"/>
      <polyline points="12 5 19 12 12 19"/>
    </svg>`;
  }

  function iconCalendar() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
      <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>
      <line x1="3" y1="10" x2="21" y2="10"/>
    </svg>`;
  }

  function iconUser() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/>
      <circle cx="12" cy="7" r="4"/>
    </svg>`;
  }

  function iconZap() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
    </svg>`;
  }

  function iconClipboard() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/>
      <rect x="8" y="2" width="8" height="4" rx="1" ry="1"/>
    </svg>`;
  }

  function iconMapPin() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/>
      <circle cx="12" cy="10" r="3"/>
    </svg>`;
  }

  function iconAlertTriangle() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
      <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
    </svg>`;
  }

  /* ── Helpers ─────────────────────────────────────────────────────────── */

  function wosByProject(pid) {
    return WorkOrders.all().filter(w => w.projectId === pid);
  }

  function projectProgress(pid) {
    const wos = wosByProject(pid);
    if (!wos.length) return { passed: 0, total: 0, pct: 0 };
    let passed = 0, total = 0;
    wos.forEach(wo => {
      const steps = CommissioningSteps.byWorkOrder(wo.id);
      total  += steps.length;
      passed += steps.filter(s => s.status === 'PASSED').length;
    });
    return { passed, total, pct: total ? Math.round((passed / total) * 100) : 0 };
  }

  function isOverdue(iso) {
    if (!iso) return false;
    return new Date(iso) < new Date();
  }

  function statusAccentColor(status) {
    const map = {
      ACTIVE:    'var(--brand-500)',
      PLANNING:  'var(--blue-500, #3b82f6)',
      SUSPENDED: 'var(--yellow-500, #eab308)',
      CLOSED:    'var(--gray-400)',
      COMPLETED: 'var(--gray-400)',
    };
    return map[status] || 'var(--gray-300)';
  }

  /* ── List ────────────────────────────────────────────────────────────── */
  function render() {
    setBreadcrumb([{ label: 'Projects' }]);
    const canManage = Auth.canDo('manageProjects');
    const all       = Projects.all();
    const total     = all.length;
    const active    = all.filter(p => p.status === 'ACTIVE').length;
    const planning  = all.filter(p => p.status === 'PLANNING').length;
    const closed    = all.filter(p => isFinished(p.status)).length;

    renderMain(`
      <!-- Page header -->
      <div class="page-header">
        <div>
          <div class="page-title">Projects
            <span class="csp-style-754c96c972">${total}</span>
          </div>
          <div class="page-sub">Field service projects across all sites</div>
        </div>
        <div class="page-actions">
          ${canManage ? `
            <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewProjects.openCreate()`}">
              ${iconPlus()} New Project
            </button>
          ` : ''}
        </div>
      </div>

      <!-- Stat row -->
      <div class="csp-style-e8d4b62ed0">
        ${statCard('Total', total, 'var(--gray-500)', '📁')}
        ${statCard('Active', active, 'var(--brand-500)', '▶')}
        ${statCard('Planning', planning, '#3b82f6', '◎')}
        ${statCard('Closed', closed, 'var(--gray-400)', '✓')}
      </div>

      <!-- Filter bar + view toggle -->
      <div class="csp-style-cbb6c9c861">
        <div class="filter-bar csp-style-dd21d53e8b">
          <input class="csp-style-97445a8d93" type="search" id="proj-search" placeholder="Search code, title, client…"
            data-csp-oninput="${sealDelegatedAction`ViewProjects.applyFilter()`}">
          <select id="proj-status" data-csp-onchange="${sealDelegatedAction`ViewProjects.applyFilter()`}">
            <option value="">All Statuses</option>
            ${STATUSES.map(s => `<option>${s}</option>`).join('')}
          </select>
        </div>
        <div class="csp-style-7fef302758">
          <button id="btn-view-grid" class="btn btn-sm ${_viewMode === 'grid' ? 'btn-primary' : 'btn-secondary'}"
            data-csp-onclick="${sealDelegatedAction`ViewProjects.setView('grid')`}" title="Grid view">${iconGrid()}</button>
          <button id="btn-view-table" class="btn btn-sm ${_viewMode === 'table' ? 'btn-primary' : 'btn-secondary'}"
            data-csp-onclick="${sealDelegatedAction`ViewProjects.setView('table')`}" title="Table view">${iconList()}</button>
        </div>
      </div>

      <!-- Content area -->
      <div id="proj-content"></div>
    `);
    applyFilter();
  }

  function statCard(label, value, color, icon) {
    return `
      <div class="card csp-style-37bf25ade6">
        <div class="csp-style-eb5fa8fcab">
          <span class="csp-style-3cd3f1353e">${label}</span>
          <span class="csp-style-7e842a0029">${icon}</span>
        </div>
        <div data-csp-style="font-size:1.875rem;font-weight:700;color:${color};line-height:1">${value}</div>
      </div>`;
  }

  function applyFilter() {
    const q  = (document.getElementById('proj-search')?.value || '').toLowerCase();
    const st = document.getElementById('proj-status')?.value || '';
    let list = Projects.all();
    if (q)  list = list.filter(p => (p.projectCode + p.title + p.clientName).toLowerCase().includes(q));
    if (st) list = list.filter(p => p.status === st);
    if (_viewMode === 'grid') renderGrid(list);
    else renderTable(list);
  }

  function setView(mode) {
    _viewMode = mode;
    document.getElementById('btn-view-grid')?.classList.toggle('btn-primary',  mode === 'grid');
    document.getElementById('btn-view-grid')?.classList.toggle('btn-secondary', mode !== 'grid');
    document.getElementById('btn-view-table')?.classList.toggle('btn-primary',  mode === 'table');
    document.getElementById('btn-view-table')?.classList.toggle('btn-secondary', mode !== 'table');
    applyFilter();
  }

  /* ── Grid view ──────────────────────────────────────────────────────── */
  function renderGrid(list) {
    const el = document.getElementById('proj-content');
    if (!el) return;
    if (list.length === 0) {
      el.innerHTML = emptyState('No projects match your filters', 'Try adjusting your search or status filter.');
      return;
    }
    el.innerHTML = `
      <div class="csp-style-221b0c6b2a">
        ${list.map(p => projectCard(p)).join('')}
      </div>`;
  }

  function projectCard(p) {
    const mgr    = Users.find(p.managerId);
    const tCount = Transformers.byProject(p.id).length;
    const wos    = wosByProject(p.id);
    const prog   = projectProgress(p.id);
    const over   = isOverdue(p.targetDate) && !isFinished(p.status);
    const accent = statusAccentColor(p.status);

    const _cardAccent = p.status === 'ACTIVE' ? 'card-accent-green'
      : p.status === 'PLANNING' ? 'card-accent-brand'
      : p.status === 'SUSPENDED' ? 'card-accent-yellow'
      : p.status === 'CLOSED' ? 'card-accent-red'
      : '';
    return `
      <div class="card card-interactive ${_cardAccent} csp-style-0229899b22"
        data-csp-onclick="${sealDelegatedAction`Router.navigate('/projects/${p.id}')`}">

        <!-- Accent bar -->
        <div data-csp-style="height:3px;background:${accent};margin:-0px"></div>

        <div class="csp-style-c10a066862">
          <!-- Top row: code + status badge -->
          <div class="csp-style-e1b932539d">
            <span class="csp-style-d334db4ddd">${esc(p.projectCode)}</span>
            ${badge(p.status)}
          </div>

          <!-- Title -->
          <div class="csp-style-f0ba8c069c">
            ${esc(p.title)}
          </div>

          <!-- Client / substation / state -->
          <div class="csp-style-bb47d889cf">
            <div class="csp-style-332ad71fb6">
              ${iconUser()} <span class="csp-style-02a2d333e2">${esc(p.clientName)}</span>
            </div>
            <div class="csp-style-b43fc490a8">
              ${iconMapPin()} <span>${esc(p.substationName || '—')}${p.stateCode ? ` · <strong>${esc(p.stateCode)}</strong>` : ''}</span>
            </div>
          </div>

          <!-- Inline stats row -->
          <div class="csp-style-e7f0cff40a">
            <div class="csp-style-11139600c5">
              ${iconZap()}
              <span><strong class="csp-style-00597d53b3">${tCount}</strong> transformer${tCount !== 1 ? 's' : ''}</span>
            </div>
            <div class="csp-style-11139600c5">
              ${iconClipboard()}
              <span><strong class="csp-style-00597d53b3">${wos.length}</strong> WO${wos.length !== 1 ? 's' : ''}</span>
            </div>
          </div>

          <!-- Progress bar -->
          <div class="csp-style-ea26caf7f8">
            <div class="csp-style-8177e2d94f">
              <span class="csp-style-bc4e39aebc">Steps passed</span>
              <span data-csp-style="font-size:.75rem;font-weight:600;color:${prog.pct === 100 ? 'var(--green-600,#16a34a)' : 'var(--gray-700)'}">
                ${prog.passed}/${prog.total} &nbsp;(${prog.pct}%)
              </span>
            </div>
            <div class="progress-bar-wrap csp-style-925e0a30d3">
              <div class="progress-bar" data-csp-style="width:${prog.pct}%;background:${prog.pct === 100 ? 'var(--green-500,#22c55e)' : accent}"></div>
            </div>
          </div>

          <!-- Footer: target date + manager -->
          <div class="csp-style-83004b66e1">
            <div data-csp-style="display:flex;align-items:center;gap:.35rem;font-size:.8125rem;
              color:${over ? 'var(--red-600,#dc2626)' : 'var(--gray-500)'}">
              ${over ? iconAlertTriangle() : iconCalendar()}
              <span>${over ? '<strong>Overdue</strong> · ' : ''}${fmtDate(p.targetDate)}</span>
            </div>
            <div class="csp-style-b43fc490a8">
              <div class="avatar avatar-sm">
                ${mgr ? mgr.fullName.split(' ').map(n => n[0]).slice(0,2).join('').toUpperCase() : '?'}
              </div>
              <span>${mgr ? mgr.fullName.split(' ')[0] : '—'}</span>
            </div>
          </div>
        </div>
      </div>`;
  }

  /* ── Table view ──────────────────────────────────────────────────────── */
  function renderTable(list) {
    const el = document.getElementById('proj-content');
    if (!el) return;
    const canManage = Auth.canDo('manageProjects');
    if (list.length === 0) {
      el.innerHTML = emptyState('No projects match your filters', 'Try adjusting your search or status filter.');
      return;
    }
    el.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Code</th>
            <th>Title</th>
            <th>Client</th>
            <th>Status</th>
            <th class="csp-style-91a87015f4">Transformers</th>
            <th class="csp-style-91a87015f4">WOs</th>
            <th>Target Date</th>
            <th>Manager</th>
            <th>Actions</th>
          </tr></thead>
          <tbody>
            ${list.map(p => {
              const mgr    = Users.find(p.managerId);
              const tCount = Transformers.byProject(p.id).length;
              const wCount = wosByProject(p.id).length;
              const over   = isOverdue(p.targetDate) && !isFinished(p.status);
              return `
              <tr>
                <td>
                  <span class="csp-style-1badaecf24"
                data-csp-onclick="${sealDelegatedAction`Router.navigate('/projects/${p.id}')`}">${esc(p.projectCode)}</span>
                </td>
                <td>
                  <span class="csp-style-7ad836319f"
                    data-csp-onclick="${sealDelegatedAction`Router.navigate('/projects/${p.id}')`}">${esc(p.title)}</span>
                  <div class="csp-style-bc4e39aebc">${esc(p.substationName || '')}${p.stateCode ? ' · ' + esc(p.stateCode) : ''}</div>
                </td>
                <td class="csp-style-097602c1e9">${esc(p.clientName)}</td>
                <td>${badge(p.status)}</td>
                <td class="csp-style-2804b072b1">${tCount}</td>
                <td class="csp-style-2804b072b1">${wCount}</td>
                <td>
                  <span data-csp-style="font-size:.875rem;display:flex;align-items:center;gap:.3rem;
                    color:${over ? 'var(--red-600,#dc2626)' : 'var(--gray-700)'}">
                    ${over ? iconAlertTriangle() : ''}
                    ${fmtDate(p.targetDate)}
                  </span>
                </td>
                <td class="csp-style-097602c1e9">${mgr ? esc(mgr.fullName) : '—'}</td>
                <td>
                  <div class="table-action-cell">
                    <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`Router.navigate('/projects/${p.id}')`}">
                      ${iconEye()} View
                    </button>
                    ${canManage ? `
                      <button class="btn btn-secondary btn-sm btn-icon" title="Edit"
                        data-csp-onclick="${sealDelegatedAction`ViewProjects.openEdit('${p.id}')`}">${iconEdit()}</button>
                      ${Auth.canDelete(p) ? `<button class="btn btn-danger btn-sm btn-icon" title="Delete"
                        data-csp-onclick="${sealDelegatedAction`ViewProjects.confirmDelete('${p.id}')`}">${iconTrash()}</button>` : ''}
                    ` : ''}
                  </div>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  }

  /* ── Detail ──────────────────────────────────────────────────────────── */
  function renderDetail(pid) {
    const p = Projects.find(pid);
    if (!p) { toast('Project not found', 'danger'); Router.navigate('/projects'); return; }

    const mgr        = Users.find(p.managerId);
    const transformers = Transformers.byProject(pid);
    const wos        = wosByProject(pid);
    const prog       = projectProgress(pid);
    const canManage  = Auth.canDo('manageProjects');
    const u          = Auth.currentUser();
    const canEdit    = canManage || (u && u.id === p.managerId);

    // Open PTWs (permits to work)
    const woIds      = new Set(wos.map(w => w.id));
    const ptws       = PermitsToWork.all().filter(pt => woIds.has(pt.workOrderId) && ['ISSUED', 'ACTIVE', 'SUSPENDED'].includes(pt.status));

    setBreadcrumb([
      { label: 'Projects', href: '/projects' },
      { label: p.projectCode },
    ]);

    const over = isOverdue(p.targetDate) && !isFinished(p.status);
    const accent = statusAccentColor(p.status);

    renderMain(`
      <!-- Page header -->
      <div class="page-header">
        <div>
          <div class="csp-style-1b9b002db0">
            <span class="csp-style-d06201bb4a">${esc(p.projectCode)}</span>
            ${badge(p.status)}
            ${over ? `<span class="csp-style-dbae3401f1">${iconAlertTriangle()} Overdue</span>` : ''}
          </div>
          <div class="page-title csp-style-b78fb8ab8b">${esc(p.title)}</div>
          <div class="page-sub csp-style-615b9ada2b">
            ${iconUser()} ${esc(p.clientName)}
            &nbsp;·&nbsp;
            ${iconMapPin()} ${esc(p.substationName || '—')}${p.stateCode ? `, ${esc(p.stateCode)}` : ''}
          </div>
        </div>
        <div class="page-actions">
          ${canEdit ? `
            <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewProjects.openEdit('${p.id}')`}">
              ${iconEdit()} Edit Project
            </button>
          ` : ''}
        </div>
      </div>

      <!-- Stats row -->
      <div class="csp-style-e8d4b62ed0">
        ${detailStatCard('Transformers', transformers.length, '#3b82f6', iconZap(), 'stat-brand')}
        ${detailStatCard('Work Orders', wos.length, 'var(--brand-500)', iconClipboard(), 'stat-brand')}
        ${detailStatCard('Steps Passed', prog.passed + ' / ' + prog.total, '#16a34a', '✓', 'stat-green')}
        ${detailStatCard('Open PTWs', ptws.length, ptws.length > 0 ? '#dc2626' : 'var(--gray-400)', iconAlertTriangle(), ptws.length > 0 ? 'stat-red' : '')}
      </div>

      <!-- Header info card -->
      <div class="card csp-style-c4a00b28a5">
        <div data-csp-style="height:3px;background:${accent}"></div>
        <div class="card-body">
          <div class="csp-style-4ac012885c">
            ${infoItem('Client', esc(p.clientName))}
            ${infoItem('Substation', esc(p.substationName || '—'))}
            ${infoItem('State', esc(p.stateCode || '—'))}
            ${infoItem('Manager', mgr ? esc(mgr.fullName) : '—')}
            ${infoItem('Contracted', fmtDate(p.contractedDate))}
            ${infoItem('Target Date', fmtDate(p.targetDate), over ? '#dc2626' : null)}
            ${infoItem('Created', fmtDate(p.createdAt))}
            ${(p.latitude ?? p.lat) != null && (p.longitude ?? p.lng) != null ? infoItem('Coordinates', `${Number(p.latitude ?? p.lat).toFixed(4)}, ${Number(p.longitude ?? p.lng).toFixed(4)}`) : ''}
          </div>
        </div>
      </div>

      <!-- Tab navigation -->
      <div class="csp-style-b58bfe5fc5">
        ${tabBtn('tab-transformers', 'Transformers', transformers.length, true)}
        ${tabBtn('tab-workorders',   'Work Orders',  wos.length,          false)}
        ${tabBtn('tab-timeline',     'Timeline',     null,                false)}
      </div>

      <!-- Tab panels -->
      <div id="tab-transformers" class="tab-panel">
        ${renderTransformersTab(p, transformers, canManage)}
      </div>
      <div id="tab-workorders" class="tab-panel csp-style-6b99de8b69">
        ${renderWorkOrdersTab(p, wos)}
      </div>
      <div id="tab-timeline" class="tab-panel csp-style-6b99de8b69">
        ${renderTimelineTab(p, wos, prog)}
      </div>
    `);
  }

  function detailStatCard(label, value, color, icon, statCls) {
    return `
      <div class="stat-card ${statCls || ''} csp-style-37bf25ade6">
        <div class="csp-style-eb5fa8fcab">
          <span class="csp-style-3cd3f1353e">${label}</span>
          <span data-csp-style="color:${color};opacity:.7;font-size:1rem">${icon}</span>
        </div>
        <div data-csp-style="font-size:1.625rem;font-weight:700;color:${color};line-height:1">${value}</div>
      </div>`;
  }

  function infoItem(label, value, color) {
    return `
      <div>
        <div class="csp-style-0e1402abf0">${label}</div>
        <div data-csp-style="font-size:.875rem;font-weight:500;color:${color || 'var(--gray-800)'};">${value}</div>
      </div>`;
  }

  function tabBtn(id, label, count, active) {
    const countHtml = count !== null
      ? `<span class="tab-count">${count}</span>`
      : '';
    return `
      <button id="tbtn-${id}" data-csp-onclick="${sealDelegatedAction`ViewProjects._switchTab('${id}')`}"
        data-csp-style="padding:.625rem 1rem;font-size:.875rem;font-weight:600;border:none;background:transparent;cursor:pointer;
          border-bottom:2px solid ${active ? 'var(--brand-500)' : 'transparent'};
          color:${active ? 'var(--brand-600)' : 'var(--gray-500)'};
          margin-bottom:-2px;transition:color .15s,border-color .15s">
        ${label}${countHtml}
      </button>`;
  }

  function _switchTab(activeId) {
    const tabs = ['tab-transformers', 'tab-workorders', 'tab-timeline'];
    tabs.forEach(id => {
      const panel = document.getElementById(id);
      const btn   = document.getElementById('tbtn-' + id);
      const isActive = id === activeId;
      if (panel) panel.style.display = isActive ? '' : 'none';
      if (btn) {
        btn.style.borderBottomColor = isActive ? 'var(--brand-500)' : 'transparent';
        btn.style.color = isActive ? 'var(--brand-600)' : 'var(--gray-500)';
      }
    });
  }

  /* ── Transformers tab ───────────────────────────────────────────────── */
  function renderTransformersTab(p, transformers, canManage) {
    if (!transformers.length) {
      return emptyState('No transformers in this project', 'Add a transformer to get started.');
    }
    return `
      <div class="csp-style-cdaa692f9f">
        ${transformers.map(t => transformerCard(t, p)).join('')}
      </div>`;
  }

  function transformerCard(t, p) {
    const woCount = WorkOrders.byTransformer(t.id).length;
    return `
      <div class="card csp-style-6982440012">
        <div data-csp-style="height:2px;background:${statusAccentColor(t.status || 'PLANNING')}"></div>
        <div class="csp-style-9ed593e823">
          <div class="csp-style-2ddc9803a3">
            <div>
              <div class="csp-style-0e37118058">${esc(t.serialNumber || '—')}</div>
              <div class="csp-style-a5af9ba76e">${t.tagNumber ? 'Tag: ' + esc(t.tagNumber) : ''}</div>
            </div>
            ${badge(t.status)}
          </div>
          <div class="csp-style-47a28f1e73">
            ${t.mvaRating ? `<div class="csp-style-8a42a20d82"><strong class="csp-style-00597d53b3">${t.mvaRating}</strong> MVA</div>` : ''}
            ${t.kvPrimary ? `<div class="csp-style-8a42a20d82"><strong class="csp-style-00597d53b3">${t.kvPrimary}/${t.kvSecondary || '?'}</strong> kV</div>` : ''}
            <div class="csp-style-8a42a20d82"><strong class="csp-style-00597d53b3">${woCount}</strong> WO${woCount !== 1 ? 's' : ''}</div>
          </div>
          <button class="btn btn-secondary btn-sm csp-style-b83d360380"
            data-csp-onclick="${sealDelegatedAction`Router.navigate('/projects/${p.id}/transformers/${t.id}')`}">
            View Details ${iconArrow()}
          </button>
        </div>
      </div>`;
  }

  /* ── Work Orders tab ────────────────────────────────────────────────── */
  function renderWorkOrdersTab(p, wos) {
    if (!wos.length) {
      return emptyState('No work orders in this project', 'Work orders will appear here once created.');
    }
    return `
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Code</th><th>Type</th><th>Transformer</th>
            <th>Status</th><th>Progress</th><th>Assignee</th><th>Scheduled</th>
          </tr></thead>
          <tbody>
            ${wos.map(wo => {
              const t    = Transformers.find(wo.transformerId);
              const asgn = Users.find(wo.assignedToId);
              const steps = CommissioningSteps.byWorkOrder(wo.id);
              const done  = steps.filter(s => s.status === 'PASSED').length;
              const pct   = steps.length ? Math.round((done / steps.length) * 100) : 0;
              return `
              <tr class="csp-style-3b6a3a65d8" data-csp-onclick="${sealDelegatedAction`Router.navigate('/workorders/${wo.id}')`}">
                <td><span class="csp-style-f9f9a335f0">${wo.workOrderCode || wo.id.slice(0,8)}</span></td>
                <td><span class="csp-style-d04bb165c0">${wo.type || '—'}</span></td>
                <td class="csp-style-097602c1e9">${t ? t.serialNumber : '—'}</td>
                <td>${badge(wo.status)}</td>
                <td class="csp-style-e79a03c842">
                  <div class="csp-style-615b9ada2b">
                    <div class="progress-bar-wrap csp-style-2d80c52863">
                      <div class="progress-bar" data-csp-style="width:${pct}%"></div>
                    </div>
                    <span class="csp-style-fd03e998f5">${done}/${steps.length}</span>
                  </div>
                </td>
                <td class="csp-style-097602c1e9">${asgn ? asgn.fullName : '—'}</td>
                <td class="csp-style-097602c1e9">${wo.scheduledDate ? fmtDate(wo.scheduledDate) : '—'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  }

  /* ── Timeline tab ───────────────────────────────────────────────────── */
  function renderTimelineTab(p, wos, prog) {
    const startIso = p.contractedDate || p.createdAt;
    const endIso   = p.targetDate;
    const start    = startIso ? new Date(startIso) : null;
    const end      = endIso   ? new Date(endIso)   : null;
    const today    = new Date();

    if (!start || !end) {
      return emptyState('Timeline unavailable', 'Set contracted and target dates to view the timeline.');
    }

    const totalMs   = end - start;
    const elapsed   = today - start;
    const timePct   = Math.max(0, Math.min(100, Math.round((elapsed / totalMs) * 100)));
    const isOver    = today > end && !isFinished(p.status);

    const projTransformers = Transformers.byProject(p.id);
    const energized = projTransformers.some(t => t.status === 'ENERGIZED' || t.energizationDate)
      || wos.some(w => w.type === 'COMMISSIONING' && ['APPROVED','CLOSED'].includes(w.status));
    const handedOver = isFinished(p.status) || !!p.handoverDate || projTransformers.some(t => t.handoverDate);

    // Milestones from WO statuses
    const milestones = [
      { label: 'Contract Signed', date: start,         done: true },
      { label: 'Installation',    date: null,          done: wos.some(w => w.type === 'ERECTION' && ['APPROVED','CLOSED'].includes(w.status)) },
      { label: 'Pre-Comm.',       date: null,          done: wos.some(w => w.type === 'PRE_COMMISSIONING' && ['APPROVED','CLOSED'].includes(w.status)) },
      { label: 'Commissioning',   date: null,          done: wos.some(w => w.type === 'COMMISSIONING' && ['APPROVED','CLOSED'].includes(w.status)) },
      { label: 'Energization',    date: null,          done: energized },
      { label: 'Handover',        date: null,          done: handedOver },
      { label: 'Target Date',     date: end,           done: isFinished(p.status) },
    ];

    const svgW = 680, svgH = 120;
    const barY = 56, barH = 8, padX = 40;
    const barW = svgW - padX * 2;

    // Build milestone SVG dots
    const mCount = milestones.length;
    const dotsHtml = milestones.map((m, i) => {
      const x = padX + (i / (mCount - 1)) * barW;
      const color = m.done ? '#16a34a' : '#d1d5db';
      const labelY = i % 2 === 0 ? barY - 22 : barY + 30;
      const lineY1 = i % 2 === 0 ? barY - 10 : barY + 16;
      const lineY2 = i % 2 === 0 ? barY      : barY + 8;
      return `
        <line x1="${x}" y1="${lineY1}" x2="${x}" y2="${lineY2}" stroke="${color}" stroke-width="1.5" stroke-dasharray="3,2"/>
        <circle cx="${x}" cy="${barY + barH / 2}" r="6" fill="white" stroke="${color}" stroke-width="2.5"/>
        ${m.done ? `<circle cx="${x}" cy="${barY + barH / 2}" r="3" fill="#16a34a"/>` : ''}
        <text x="${x}" y="${labelY}" text-anchor="middle" font-size="10" fill="#6b7280" font-family="system-ui,sans-serif">
          ${m.label}
        </text>
        ${m.date ? `<text x="${x}" y="${labelY + 12}" text-anchor="middle" font-size="9" fill="#9ca3af" font-family="system-ui,sans-serif">
          ${fmtDate(m.date.toISOString())}
        </text>` : ''}
      `;
    }).join('');

    // Current progress marker
    const nowX = padX + (timePct / 100) * barW;
    const nowColor = isOver ? '#dc2626' : '#2563eb';

    return `
      <div class="card">
        <div class="card-header">
          <h3>Project Timeline</h3>
          <div class="csp-style-bbbcfba83d">
            <span class="csp-style-83661f3539">
              ${fmtDate(startIso)} — ${fmtDate(endIso)}
            </span>
            <span data-csp-style="font-size:.8125rem;font-weight:600;
              color:${isOver ? '#dc2626' : 'var(--gray-700)'}">
              ${timePct}% elapsed${isOver ? ' (overdue)' : ''}
            </span>
          </div>
        </div>
        <div class="card-body">
          <svg width="100%" viewBox="0 0 ${svgW} ${svgH}"
            data-csp-style="max-width:${svgW}px;display:block;margin:0 auto;overflow:visible">

            <!-- Track background -->
            <rect x="${padX}" y="${barY}" width="${barW}" height="${barH}"
              rx="4" fill="#f3f4f6"/>

            <!-- Progress fill -->
            <rect x="${padX}" y="${barY}" width="${Math.min(timePct, 100) / 100 * barW}" height="${barH}"
              rx="4" fill="${isOver ? '#fca5a5' : '#bfdbfe'}"/>

            <!-- Completion fill (steps passed) -->
            <rect x="${padX}" y="${barY}" width="${prog.pct / 100 * barW}" height="${barH}"
              rx="4" fill="${prog.pct === 100 ? '#4ade80' : '#3b82f6'}"/>

            <!-- Milestone dots + labels -->
            ${dotsHtml}

            <!-- Today marker -->
            <line x1="${nowX}" y1="${barY - 6}" x2="${nowX}" y2="${barY + barH + 6}"
              stroke="${nowColor}" stroke-width="2" stroke-dasharray="4,3"/>
            <polygon points="${nowX},${barY - 14} ${nowX - 5},${barY - 6} ${nowX + 5},${barY - 6}"
              fill="${nowColor}"/>
            <text x="${nowX}" y="${barY - 18}" text-anchor="middle"
              font-size="9" font-weight="700" fill="${nowColor}" font-family="system-ui,sans-serif">TODAY</text>

          </svg>

          <!-- Legend -->
          <div class="csp-style-43ae91c148">
            <div class="csp-style-b283baaba3">
              <div class="csp-style-50e8b0d166"></div> Steps progress
            </div>
            <div class="csp-style-b283baaba3">
              <div class="csp-style-0c050adb2e"></div> Time elapsed
            </div>
            <div class="csp-style-b283baaba3">
              <div class="csp-style-c0c3170f00"></div> Today
            </div>
            <div class="csp-style-b283baaba3">
              <div class="csp-style-d7b8d77686">
                <div class="csp-style-27728652f2"></div>
              </div> Milestone complete
            </div>
          </div>
        </div>
      </div>

      <!-- Progress detail -->
      <div class="card csp-style-2239d6d55d">
        <div class="card-header"><h3>Completion Summary</h3></div>
        <div class="card-body">
          <div class="csp-style-a6723c5f06">
            ${detailStatCard('Steps Passed', prog.passed, '#16a34a', '✓')}
            ${detailStatCard('Steps Total', prog.total, 'var(--gray-500)', '#')}
            ${detailStatCard('Overall Progress', prog.pct + '%', prog.pct >= 75 ? '#16a34a' : prog.pct >= 40 ? 'var(--brand-500)' : '#dc2626', '◎')}
          </div>
        </div>
      </div>`;
  }

  /* ── Empty state ────────────────────────────────────────────────────── */
  function emptyState(title, sub) {
    return `
      <div class="empty-state">
        <div class="csp-style-319a4f23c1">📁</div>
        <p class="csp-style-ff3956609c">${title}</p>
        <p class="csp-style-3bfd16e902">${sub}</p>
      </div>`;
  }

  /* ── Create / Edit modal ─────────────────────────────────────────────── */
  function validateProject(data, id) {
    if (data.targetDate && data.contractedDate && data.targetDate < data.contractedDate) return 'Target date cannot be before the contracted date';
    if (data.completionDate && data.mobilisationDate && data.completionDate < data.mobilisationDate) return 'Completion date cannot be before the mobilisation date';
    if (Projects.all().some(x => x.projectCode === data.projectCode && x.id !== id)) return `Project code ${data.projectCode} is already in use`;
    return null;
  }

  function openCreate() {
    const managers = Users.all().filter(u => ['SERVICE_MANAGER', 'PROJECT_MANAGER', 'PLANT_HEAD', 'ADMIN'].includes(u.role));
    const safetyOfficers = Users.all().filter(u => ['SAFETY_OFFICER', 'ADMIN'].includes(u.role));
    Modal.open('New Project', formHtml(null, managers, safetyOfficers), 'lg');
    document.getElementById('proj-form').addEventListener('submit', e => {
      e.preventDefault();
      const data = collectForm();
      const err = validateProject(data, null);
      if (err) { toast(err, 'danger'); return; }
      const u = Auth.currentUser();
      Projects.create(data, u.id);
      Modal.close();
      toast('Project created successfully', 'success');
      render();
    });
  }

  function openEdit(id) {
    const p = Projects.find(id);
    if (!p) return toast('Project not found', 'danger');
    const managers = Users.all().filter(u => ['SERVICE_MANAGER', 'PROJECT_MANAGER', 'PLANT_HEAD', 'ADMIN'].includes(u.role));
    const safetyOfficers = Users.all().filter(u => ['SAFETY_OFFICER', 'ADMIN'].includes(u.role));
    if (p.managerId && !managers.some(u => u.id === p.managerId)) {
      const assignedMgr = Users.find(p.managerId);
      if (assignedMgr) managers.push(assignedMgr);
    }
    if (p.safetyOfficerId && !safetyOfficers.some(u => u.id === p.safetyOfficerId)) {
      const assigned = Users.find(p.safetyOfficerId);
      if (assigned) safetyOfficers.push(assigned);
    }
    Modal.open('Edit Project', formHtml(p, managers, safetyOfficers), 'lg');
    document.getElementById('proj-form').addEventListener('submit', e => {
      e.preventDefault();
      const prev = Projects.find(id);
      const data = collectForm();
      const err = validateProject(data, id);
      if (err) { toast(err, 'danger'); return; }
      const u = Auth.currentUser();
      Projects.update(id, data, u.id);
      Modal.close();
      toast('Project updated', 'success');
      if (location.hash.includes(id)) renderDetail(id);
      else render();
    });
  }

  function confirmDelete(id) {
    const p = Projects.find(id);
    if (!p || Auth.refuseDelete(p)) return;
    const tCount = Transformers.byProject(id).length;
    const woCount = wosByProject(id).length;
    if (tCount || woCount) {
      toast(`Reassign or delete ${tCount} transformer(s) / ${woCount} work order(s) first`, 'danger');
      return;
    }
    Modal.confirmDanger('Delete Project', `Delete project "${p.title}" (${p.projectCode})?\n\nThis cannot be undone.`, () => {
      Projects.delete(id, Auth.currentUser().id);
      toast('Project deleted', 'danger');
      render();
    });
  }

  function formHtml(p, managers, safetyOfficers) {
    const v = p || {};
    const CONTRACT_TYPES = ['SUPPLY_ONLY','SUPPLY_AND_INSTALL','EPC','TURNKEY','MAINTENANCE','EMERGENCY_REPAIR','RETROFIT'];
    const VOLTAGE_CLASSES = ['','11kV','33kV','66kV','110kV','132kV','220kV','400kV','500kV','765kV'];
    const REGIONS = ['','North','South','East','West','Central','Northeast','Northwest','Southeast','Southwest'];
    return `
      <form id="proj-form">
        <div class="form-section-title">Project Identity</div>
        <div class="form-row csp-style-cb7c5c70a2">
          <div class="form-group">
            <label for="projects-projectCode-1">Project Code <span class="csp-style-11cc782e61">*</span></label>
            <input class="csp-style-72126da263" name="projectCode" required value="${esc(v.projectCode || '')}"
              placeholder="PRJ-2025-001" id="projects-projectCode-1">
          </div>
          <div class="form-group">
            <label for="projects-status-2">Status</label>
            <select name="status" id="projects-status-2">
              ${STATUSES.map(s => `<option ${v.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="projects-contractType-3">Contract Type</label>
            <select name="contractType" id="projects-contractType-3">
              ${CONTRACT_TYPES.map(c => `<option value="${c}" ${v.contractType === c ? 'selected' : ''}>${c.replace(/_/g,' ')}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label for="projects-title-4">Project Title <span class="csp-style-11cc782e61">*</span></label>
          <input name="title" required value="${esc(v.title || '')}"
            placeholder="e.g. Nashik 220kV Substation Transformer Commissioning" id="projects-title-4">
        </div>
        <div class="form-group">
          <label for="projects-description-5">Description</label>
          <textarea name="description" rows="2" placeholder="Project scope and objectives…" id="projects-description-5">${esc(v.description || '')}</textarea>
        </div>

        <div class="form-section-title">Client &amp; Site</div>
        <div class="form-row">
          <div class="form-group">
            <label for="projects-clientName-6">Client Name <span class="csp-style-11cc782e61">*</span></label>
            <input name="clientName" required value="${esc(v.clientName || '')}" id="projects-clientName-6">
          </div>
          <div class="form-group">
            <label for="projects-clientContactPerson-7">Client Contact Person</label>
            <input name="clientContactPerson" value="${esc(v.clientContactPerson || '')}" placeholder="Name &amp; designation" id="projects-clientContactPerson-7">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="projects-substationName-8">Substation Name <span class="csp-style-11cc782e61">*</span></label>
            <input name="substationName" required value="${esc(v.substationName || '')}" id="projects-substationName-8">
          </div>
          <div class="form-group">
            <label for="projects-voltageClass-9">Voltage Class</label>
            <select name="voltageClass" id="projects-voltageClass-9">
              ${VOLTAGE_CLASSES.map(c => `<option value="${c}" ${v.voltageClass === c ? 'selected' : ''}>${c || '— Select —'}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-row csp-style-93132b66c3">
          <div class="form-group">
            <label for="projects-stateCode-10">State Code</label>
            <input class="csp-style-a484feb8c4" name="stateCode" maxlength="3" value="${esc(v.stateCode || '')}" placeholder="MH"
              id="projects-stateCode-10">
          </div>
          <div class="form-group">
            <label for="projects-region-11">Region</label>
            <select name="region" id="projects-region-11">
              ${REGIONS.map(r => `<option value="${r}" ${v.region === r ? 'selected' : ''}>${r || '— Select —'}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="projects-siteAddress-12">Site Address</label>
            <input name="siteAddress" value="${esc(v.siteAddress || '')}" placeholder="Village, Taluka, District" id="projects-siteAddress-12">
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="projects-lat-13">Latitude</label>
            <input name="latitude" type="number" step="any" value="${v.latitude ?? v.lat ?? ''}" placeholder="18.5204" id="projects-lat-13">
          </div>
          <div class="form-group">
            <label for="projects-lng-14">Longitude</label>
            <input name="longitude" type="number" step="any" value="${v.longitude ?? v.lng ?? ''}" placeholder="73.8567" id="projects-lng-14">
          </div>
        </div>

        <div class="form-section-title">Schedule &amp; Finance</div>
        <div class="form-row csp-style-2d3d5b729e">
          <div class="form-group">
            <label for="projects-contractedDate-15">Contracted Date <span class="csp-style-11cc782e61">*</span></label>
            <input name="contractedDate" type="date" required
              value="${(v.contractedDate || '').slice(0, 10)}" id="projects-contractedDate-15">
          </div>
          <div class="form-group">
            <label for="projects-mobilisationDate-16">Mobilisation Date</label>
            <input name="mobilisationDate" type="date"
              value="${(v.mobilisationDate || '').slice(0, 10)}" id="projects-mobilisationDate-16">
          </div>
          <div class="form-group">
            <label for="projects-targetDate-17">Target Date <span class="csp-style-11cc782e61">*</span></label>
            <input name="targetDate" type="date" required
              value="${(v.targetDate || '').slice(0, 10)}" id="projects-targetDate-17">
          </div>
          <div class="form-group">
            <label for="projects-completionDate-18">Completion Date</label>
            <input name="completionDate" type="date"
              value="${(v.completionDate || '').slice(0, 10)}" id="projects-completionDate-18">
          </div>
        </div>
        <div class="form-row csp-style-cb7c5c70a2">
          <div class="form-group">
            <label for="projects-contractNumber-19">Contract Number</label>
            <input class="csp-style-72126da263" name="contractNumber" value="${esc(v.contractNumber || '')}" placeholder="CNT-2025-001" id="projects-contractNumber-19">
          </div>
          <div class="form-group">
            <label for="projects-sapProjectId-20">SAP Project ID</label>
            <input class="csp-style-72126da263" name="sapProjectId" value="${esc(v.sapProjectId || '')}" placeholder="SAP-PROJ-001" id="projects-sapProjectId-20">
          </div>
          <div class="form-group">
            <label for="projects-budget-21">Budget (₹ Lakhs)</label>
            <input name="budget" type="number" step="any" min="0" value="${v.budget || ''}" placeholder="e.g. 250.5" id="projects-budget-21">
          </div>
        </div>

        <div class="form-section-title">Team</div>
        <div class="form-row">
          <div class="form-group">
            <label for="projects-managerId-22">Project Manager <span class="csp-style-11cc782e61">*</span></label>
            <select name="managerId" required id="projects-managerId-22">
              <option value="">— Select manager —</option>
              ${managers.map(m => `
                <option value="${m.id}" ${v.managerId === m.id ? 'selected' : ''}>
                  ${m.fullName} · ${roleLabel(m.role)}
                </option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="projects-safetyOfficerId-23">Safety Officer</label>
            <select name="safetyOfficerId" id="projects-safetyOfficerId-23">
              <option value="">— None assigned —</option>
              ${safetyOfficers.map(m => `
                <option value="${m.id}" ${v.safetyOfficerId === m.id ? 'selected' : ''}>
                  ${m.fullName} · ${roleLabel(m.role)}
                </option>`).join('')}
            </select>
          </div>
        </div>

        <div class="form-section-title">Additional Details</div>
        <div class="form-row csp-style-cb7c5c70a2">
          <div class="form-group">
            <label for="projects-scopeTransformerCount-24">Scope: No. of Transformers</label>
            <input name="scopeTransformerCount" type="number" min="1" value="${v.scopeTransformerCount || ''}" placeholder="e.g. 4" id="projects-scopeTransformerCount-24">
          </div>
          <div class="form-group">
            <label for="projects-warrantyMonths-25">Warranty (months)</label>
            <input name="warrantyMonths" type="number" min="0" max="66" value="${v.warrantyMonths || ''}" placeholder="default 24, max 66" id="projects-warrantyMonths-25">
          </div>
          <div class="form-group">
            <label for="projects-dlpMonths-26">DLP (months)</label>
            <input name="dlpMonths" type="number" min="0" value="${v.dlpMonths || ''}" placeholder="e.g. 12" id="projects-dlpMonths-26">
          </div>
        </div>
        <div class="form-group">
          <label for="projects-notes-27">Notes</label>
          <textarea name="notes" rows="2" placeholder="Internal notes, special conditions…" id="projects-notes-27">${esc(v.notes || '')}</textarea>
        </div>

        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">
            ${p ? `${iconEdit()} Save Changes` : `${iconPlus()} Create Project`}
          </button>
        </div>
      </form>`;
  }

  function collectForm() {
    const f  = document.getElementById('proj-form');
    const fd = new FormData(f);
    const coord = s => { const x = parseFloat(s); return Number.isFinite(x) ? x : null; };
    return {
      projectCode:          fd.get('projectCode').trim().toUpperCase(),
      title:                fd.get('title').trim(),
      status:               fd.get('status'),
      contractType:         fd.get('contractType') || null,
      description:          fd.get('description').trim() || null,
      clientName:           fd.get('clientName').trim(),
      clientContactPerson:  fd.get('clientContactPerson').trim() || null,
      substationName:       fd.get('substationName').trim(),
      voltageClass:         fd.get('voltageClass') || null,
      stateCode:            (fd.get('stateCode') || '').trim().toUpperCase() || null,
      region:               fd.get('region') || null,
      siteAddress:          fd.get('siteAddress').trim() || null,
      latitude:             coord(fd.get('latitude')),
      longitude:            coord(fd.get('longitude')),
      contractedDate:       fd.get('contractedDate')    ? new Date(fd.get('contractedDate')).toISOString()    : null,
      mobilisationDate:     fd.get('mobilisationDate')  ? new Date(fd.get('mobilisationDate')).toISOString()  : null,
      targetDate:           fd.get('targetDate')        ? new Date(fd.get('targetDate')).toISOString()        : null,
      completionDate:       fd.get('completionDate')    ? new Date(fd.get('completionDate')).toISOString()    : null,
      contractNumber:       fd.get('contractNumber').trim() || null,
      sapProjectId:         fd.get('sapProjectId').trim() || null,
      budget:               parseFloat(fd.get('budget')) || null,
      managerId:            fd.get('managerId') || null,
      safetyOfficerId:      fd.get('safetyOfficerId') || null,
      scopeTransformerCount: parseInt(fd.get('scopeTransformerCount')) || null,
      warrantyMonths:       parseInt(fd.get('warrantyMonths')) || null,
      dlpMonths:            parseInt(fd.get('dlpMonths')) || null,
      notes:                fd.get('notes').trim() || null,
    };
  }

  /* ── Public API ──────────────────────────────────────────────────────── */
  return {
    render,
    renderDetail,
    applyFilter,
    setView,
    openCreate,
    openEdit,
    confirmDelete,
    _switchTab,
  };
})();
