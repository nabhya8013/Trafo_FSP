/**
 * views/complaints.js — Hierarchy-Based Complaint Reporting, Monitoring & Tracking  v2
 *
 * Hierarchy:
 *   Level 1 → Category-routed role (Engineer / QA / Safety Officer)
 *   Level 2 → HQ Manager
 *   Level 3 → Admin (final escalation)
 *
 * Status FSM:
 *   SUBMITTED → ACKNOWLEDGED → UNDER_REVIEW → [ESCALATED →] IN_RESOLUTION → RESOLVED → CLOSED
 *                                                                           ↘ REJECTED
 *   CLOSED / REJECTED → REOPENED  (submitter or manager, ≤ 30 days after close)
 */

const ViewComplaints = globalThis.ViewComplaints = (() => {

  /* ── Constants ────────────────────────────────────────────────────────── */
  const CATEGORIES = {
    QUALITY:       { label: 'Quality Issue',       color: '#ef4444', bg: '#fee2e2', icon: '🔴' },
    SAFETY:        { label: 'Safety Concern',       color: '#7c3aed', bg: '#f3e8ff', icon: '⚠️'  },
    EQUIPMENT:     { label: 'Equipment Defect',     color: '#f59e0b', bg: '#fef3c7', icon: '🔧' },
    PROCESS:       { label: 'Process Violation',    color: '#0369a1', bg: '#e0f2fe', icon: '📋' },
    PERSONNEL:     { label: 'Personnel Issue',      color: '#6b7280', bg: '#f3f4f6', icon: '👤' },
    ENVIRONMENTAL: { label: 'Environmental Issue',  color: '#10b981', bg: '#d1fae5', icon: '🌿' },
    WORKORDER:     { label: 'Work Order Issue',     color: '#4f46e5', bg: '#eef2ff', icon: '📝' },
    OTHER:         { label: 'Other',                color: '#64748b', bg: '#f1f5f9', icon: '📌' },
  };

  const SEVERITIES = {
    CRITICAL: { label: 'Critical', badgeClass: 'badge-red',    sla: 1,  slaTxt: '24 hrs'  },
    HIGH:     { label: 'High',     badgeClass: 'badge-yellow', sla: 3,  slaTxt: '3 days'  },
    MEDIUM:   { label: 'Medium',   badgeClass: 'badge-blue',   sla: 7,  slaTxt: '7 days'  },
    LOW:      { label: 'Low',      badgeClass: 'badge-gray',   sla: 14, slaTxt: '14 days' },
  };

  const STATUSES = {
    SUBMITTED:     { label: 'Submitted',     badgeClass: 'badge-blue',   step: 1 },
    ACKNOWLEDGED:  { label: 'Acknowledged',  badgeClass: 'badge-cyan',   step: 2 },
    UNDER_REVIEW:  { label: 'Under Review',  badgeClass: 'badge-yellow', step: 3 },
    ESCALATED:     { label: 'Escalated',     badgeClass: 'badge-orange', step: 4 },
    IN_RESOLUTION: { label: 'In Resolution', badgeClass: 'badge-purple', step: 5 },
    RESOLVED:      { label: 'Resolved',      badgeClass: 'badge-green',  step: 6 },
    CLOSED:        { label: 'Closed',        badgeClass: 'badge-gray',   step: 7 },
    REJECTED:      { label: 'Rejected',      badgeClass: 'badge-red',    step: 7 },
    REOPENED:      { label: 'Reopened',      badgeClass: 'badge-blue',   step: 1 },
  };

  // Linear progress steps (excluding terminal branches)
  const STEPPER_STEPS = [
    { key: 'SUBMITTED',     label: 'Submitted'     },
    { key: 'ACKNOWLEDGED',  label: 'Acknowledged'  },
    { key: 'UNDER_REVIEW',  label: 'Under Review'  },
    { key: 'IN_RESOLUTION', label: 'In Resolution' },
    { key: 'RESOLVED',      label: 'Resolved'      },
    { key: 'CLOSED',        label: 'Closed'        },
  ];

  // Category → Level-1 handler role
  const CATEGORY_ROLE = {
    QUALITY:       'QA_INSPECTOR',
    SAFETY:        'SAFETY_OFFICER',
    EQUIPMENT:     'MANUFACTURER_ENGINEER',
    PROCESS:       'QA_INSPECTOR',
    PERSONNEL:     'SERVICE_MANAGER',
    ENVIRONMENTAL: 'SAFETY_OFFICER',
    WORKORDER:     'MANUFACTURER_ENGINEER',
    OTHER:         'SERVICE_MANAGER',
  };

  const ROLE_LABELS = {
    ADMIN:                 'Administrator',
    SERVICE_MANAGER:       'Service Manager',
    HQ_MANAGER:            'Service Manager',   // legacy records
    PLANT_HEAD:            'Plant Head',
    MANUFACTURER_ENGINEER: 'Manufacturer Engineer',
    QA_INSPECTOR:          'QA Inspector',
    CUSTOMER_REP:          'Customer Representative',
    THIRD_PARTY_INSPECTOR: 'Third-Party Inspector',
    SAFETY_OFFICER:        'Safety Officer',
    VIEWER:                'Viewer',
  };

  const TIMELINE_ICONS = {
    SUBMITTED:     '📥', ACKNOWLEDGED: '👁', UNDER_REVIEW: '🔍',
    ESCALATED:     '⬆',  IN_RESOLUTION:'🛠', RESOLVED:     '✅',
    CLOSED:        '🔒', REJECTED:     '✖',  COMMENT:      '💬',
    REASSIGNED:    '↔',  REOPENED:     '🔄', EDITED:       '✏',
  };

  const TIMELINE_COLORS = {
    SUBMITTED:     '#4f46e5', ACKNOWLEDGED: '#0e8875', UNDER_REVIEW: '#f59e0b',
    ESCALATED:     '#ea580c', IN_RESOLUTION:'#7c3aed', RESOLVED:     '#10b981',
    CLOSED:        '#64748b', REJECTED:     '#ef4444', COMMENT:      '#94a3b8',
    REASSIGNED:    '#0369a1', REOPENED:     '#4f46e5', EDITED:       '#64748b',
  };

  /* ── Data helpers ─────────────────────────────────────────────────────── */
  function all() {
    return DB.all('complaints').sort((a, b) => {
      // Priority sort: overdue first → CRITICAL active → then newest
      const aOD = isOverdue(a) ? 0 : 1;
      const bOD = isOverdue(b) ? 0 : 1;
      if (aOD !== bOD) return aOD - bOD;
      const aActive = !['RESOLVED','CLOSED','REJECTED'].includes(a.status);
      const bActive = !['RESOLVED','CLOSED','REJECTED'].includes(b.status);
      if (aActive && bActive) {
        if (a.severity === 'CRITICAL' && b.severity !== 'CRITICAL') return -1;
        if (b.severity === 'CRITICAL' && a.severity !== 'CRITICAL') return 1;
      }
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }

  function find(id) { return DB.find('complaints', id); }

  function nextRef() {
    const year  = new Date().getFullYear();
    const total = DB.all('complaints').length + 1;
    return `CMP-${year}-${String(total).padStart(4, '0')}`;
  }

  function calcDueDate(severity) {
    return new Date(Date.now() + (SEVERITIES[severity]?.sla || 7) * 86400000).toISOString();
  }

  function isOverdue(c) {
    if (!c.dueDate) return false;
    if (['RESOLVED','CLOSED','REJECTED'].includes(c.status)) return false;
    return new Date(c.dueDate) < new Date();
  }

  function daysLeft(c) {
    if (!c.dueDate) return null;
    return Math.ceil((new Date(c.dueDate) - new Date()) / 86400000);
  }

  function slaPercent(c) {
    if (!c.dueDate || !c.createdAt) return null;
    const total   = new Date(c.dueDate) - new Date(c.createdAt);
    const elapsed = Date.now() - new Date(c.createdAt).getTime();
    return Math.min(100, Math.max(0, Math.round(elapsed / total * 100)));
  }

  function resolutionDays(c) {
    if (!c.resolvedAt || !c.createdAt) return null;
    return Math.ceil((new Date(c.resolvedAt) - new Date(c.createdAt)) / 86400000);
  }

  function resolveHandlerRole(category, severity) {
    if (severity === 'CRITICAL' || category === 'PERSONNEL')
      return { level: 2, role: 'SERVICE_MANAGER' };
    return { level: 1, role: CATEGORY_ROLE[category] || 'SERVICE_MANAGER' };
  }

  function escalatedRole(currentLevel) {
    // Level 1 → 2 (Service Manager), Level 2+ → 3 (Admin)
    if (currentLevel >= 2) return { level: 3, role: 'ADMIN' };
    return { level: 2, role: 'SERVICE_MANAGER' };
  }

  function isTerminal(c) {
    return ['RESOLVED','CLOSED','REJECTED'].includes(c.status);
  }

  function canReopen(c, user) {
    if (!isTerminal(c)) return false;
    if (c.status === 'RESOLVED') return false; // must be CLOSED or REJECTED
    // Submitter within 30 days, or manager any time
    const daysSince = (Date.now() - new Date(c.updatedAt || c.createdAt).getTime()) / 86400000;
    if (Auth.canDo('manageComplaints')) return true;
    return c.submittedBy === user?.id && daysSince <= 30;
  }

  /* ── Badge & display helpers ──────────────────────────────────────────── */
  function sevBadge(sev) {
    const s = SEVERITIES[sev] || { label: sev, badgeClass: 'badge-gray' };
    return `<span class="badge ${s.badgeClass}">${s.label}</span>`;
  }
  function statBadge(st) {
    const s = STATUSES[st] || { label: st, badgeClass: 'badge-gray' };
    return `<span class="badge ${s.badgeClass}">${s.label}</span>`;
  }
  function catBadge(cat) {
    const c = CATEGORIES[cat] || { label: cat, color: '#64748b', bg: '#f1f5f9', icon: '📌' };
    return `<span data-csp-style="display:inline-flex;align-items:center;gap:.3rem;padding:.18rem .55rem;
                         border-radius:9999px;background:${c.bg};color:${c.color};
                         font-size:.75rem;font-weight:600">${c.icon} ${c.label}</span>`;
  }
  function overduePill(c) {
    if (isOverdue(c))
      return `<span class="badge badge-red csp-style-7171988908">OVERDUE</span>`;
    const d = daysLeft(c);
    if (d !== null && d <= 1 && !isTerminal(c))
      return `<span class="badge badge-yellow csp-style-7171988908">DUE SOON</span>`;
    return '';
  }
  function userName(id) {
    if (!id) return '—';
    const u = Users.find(id);
    return u ? u.fullName : '(Unknown)';
  }
  function me() { return Auth.currentUser(); }

  /* ── Stats ────────────────────────────────────────────────────────────── */
  function stats(list) {
    const open     = list.filter(c => !isTerminal(c));
    const overdue  = list.filter(c => isOverdue(c));
    const critical = list.filter(c => c.severity === 'CRITICAL' && !isTerminal(c));
    const resolved = list.filter(c => ['RESOLVED','CLOSED'].includes(c.status));
    const escalated= list.filter(c => c.status === 'ESCALATED' || c.currentLevel > 1);
    return { total: list.length, open: open.length, overdue: overdue.length,
             critical: critical.length, resolved: resolved.length, escalated: escalated.length };
  }

  /* ════════════════════════════════════════════════════════════════════════
   * ENTRY
   * ════════════════════════════════════════════════════════════════════════ */
  function render(id) {
    if (id) { renderDetail(id); return; }
    renderList();
  }

  /* ════════════════════════════════════════════════════════════════════════
   * LIST VIEW
   * ════════════════════════════════════════════════════════════════════════ */
  function renderList() {
    setBreadcrumb([{ label: 'Complaints & Escalations' }]);
    const canManage  = Auth.canDo('manageComplaints');
    const canViewAll = Auth.canDo('viewAllComplaints');
    const user       = me();
    const allC       = all();
    const st         = stats(allC);

    // Tab counts
    const countAll      = canViewAll ? allC.length : allC.filter(c => c.submittedBy === user?.id || c.assignedTo === user?.id).length;
    const countMine     = allC.filter(c => c.submittedBy === user?.id).length;
    const countAssigned = allC.filter(c => c.assignedTo === user?.id).length;
    const countResolved = allC.filter(c => ['RESOLVED','CLOSED','REJECTED'].includes(c.status) &&
      (canViewAll || c.submittedBy === user?.id || c.assignedTo === user?.id)).length;

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Complaints &amp; Escalations</div>
          <div class="page-sub">Hierarchy-based complaint routing, escalation, and resolution tracking</div>
        </div>
        <div class="page-actions">
          ${canManage ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewComplaints.renderAnalytics()`}">📊 Analytics</button>` : ''}
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openSubmit()`}">+ Submit Complaint</button>
        </div>
      </div>

      <!-- Stats Row -->
      <div class="csp-style-b16b365864">
        ${[
          ['Total',     st.total,     'var(--indigo-600)', '📋', false],
          ['Open',      st.open,      'var(--amber-600)',  '🔓', false],
          ['Critical',  st.critical,  'var(--red-600)',    '🔴', st.critical > 0],
          ['Overdue',   st.overdue,   'var(--red-500)',    '⏰', st.overdue  > 0],
          ['Escalated', st.escalated, 'var(--orange-500, #f97316)', '⬆', st.escalated > 0],
          ['Resolved',  st.resolved,  'var(--green-600)', '✅', false],
        ].map(([lbl, val, col, ico, urgent]) => `
          <div data-csp-style="background:#fff;border:1px solid ${urgent ? col : 'var(--slate-200)'};
                      border-radius:.5rem;padding:.875rem 1rem;border-left:4px solid ${col};
                      ${urgent ? `box-shadow:0 0 0 1px ${col}22` : ''}">
            <div data-csp-style="font-size:1.5rem;font-weight:800;color:${col};line-height:1">${val}</div>
            <div class="csp-style-5134d1fa3f">${ico} ${lbl}</div>
          </div>`).join('')}
      </div>

      <!-- Tabs with counts -->
      <div class="csp-style-ffb4d2e53c">
        ${[
          ['all',      `All Complaints <span class="csp-style-740ab90caa">${countAll}</span>`,      canViewAll],
          ['mine',     `My Submissions <span class="csp-style-740ab90caa">${countMine}</span>`,     true],
          ['assigned', `Assigned to Me <span class="csp-style-740ab90caa">${countAssigned}</span>`, canManage],
          ['resolved', `Resolved / Closed <span class="csp-style-740ab90caa">${countResolved}</span>`, true],
        ].filter(([,, show]) => show).map(([id, lbl]) => `
          <button class="csp-style-ddf28bf24b" id="ctab-${id}" data-csp-onclick="${sealDelegatedAction`ViewComplaints.switchTab('${id}')`}"
           >
            ${lbl}
          </button>`).join('')}
      </div>

      <!-- Filters -->
      <div class="filter-bar csp-style-363cdaa22c">
        <input class="csp-style-c98d624f6f" type="search" id="cmp-search" placeholder="Search ref, title, description…"
               data-csp-oninput="${sealDelegatedAction`ViewComplaints.applyFilter()`}">
        <select id="cmp-cat" data-csp-onchange="${sealDelegatedAction`ViewComplaints.applyFilter()`}">
          <option value="">All Categories</option>
          ${Object.entries(CATEGORIES).map(([k,v]) => `<option value="${k}">${v.icon} ${v.label}</option>`).join('')}
        </select>
        <select id="cmp-sev" data-csp-onchange="${sealDelegatedAction`ViewComplaints.applyFilter()`}">
          <option value="">All Severities</option>
          ${Object.keys(SEVERITIES).map(k => `<option value="${k}">${SEVERITIES[k].label}</option>`).join('')}
        </select>
        <select id="cmp-status" data-csp-onchange="${sealDelegatedAction`ViewComplaints.applyFilter()`}">
          <option value="">All Statuses</option>
          ${Object.keys(STATUSES).map(k => `<option value="${k}">${STATUSES[k].label}</option>`).join('')}
        </select>
      </div>

      <!-- Table -->
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Category / Title</th>
              <th>Severity</th>
              <th>Status</th>
              <th>Handler</th>
              <th>Due Date</th>
              <th>Level</th>
              <th>Submitted</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="cmp-tbody"></tbody>
        </table>
      </div>
    `);

    const firstTab = document.querySelector('[id^="ctab-"]');
    if (firstTab) {
      _activeTab = firstTab.id.replace('ctab-', '');
      switchTab(_activeTab);
    }
  }

  let _activeTab = 'all';

  function switchTab(tab) {
    _activeTab = tab;
    document.querySelectorAll('[id^="ctab-"]').forEach(el => {
      const active = el.id === `ctab-${tab}`;
      el.style.borderBottomColor = active ? 'var(--indigo-600)' : 'transparent';
      el.style.color             = active ? 'var(--indigo-600)' : 'var(--slate-500)';
    });
    applyFilter();
  }

  function applyFilter() {
    const q    = (document.getElementById('cmp-search')?.value  || '').toLowerCase();
    const cat  = document.getElementById('cmp-cat')?.value    || '';
    const sev  = document.getElementById('cmp-sev')?.value    || '';
    const stat = document.getElementById('cmp-status')?.value || '';
    const user = me();
    let list   = all();

    // Tab scope
    if (_activeTab === 'mine')     list = list.filter(c => c.submittedBy === user?.id);
    if (_activeTab === 'assigned') list = list.filter(c => c.assignedTo  === user?.id);
    if (_activeTab === 'resolved') {
      list = list.filter(c => ['RESOLVED','CLOSED','REJECTED'].includes(c.status));
      if (!Auth.canDo('viewAllComplaints')) {
        list = list.filter(c => c.submittedBy === user?.id || c.assignedTo === user?.id);
      }
    }
    if (_activeTab === 'all' &&!Auth.canDo('viewAllComplaints')) {
      list = list.filter(c => c.submittedBy === user?.id || c.assignedTo === user?.id);
    }

    // Filters
    if (q)    list = list.filter(c => `${esc(c.refCode)} ${esc(c.title)} ${c.description}`.toLowerCase().includes(q));
    if (cat)  list = list.filter(c => c.category === cat);
    if (sev)  list = list.filter(c => c.severity === sev);
    if (stat) list = list.filter(c => c.status   === stat);

    renderTable(list);
  }

  function renderTable(list) {
    const tbody     = document.getElementById('cmp-tbody');
    if (!tbody) return;
    const canManage = Auth.canDo('manageComplaints');
    const canResolve= Auth.canDo('resolveComplaints');
    const user      = me();

    if (!list.length) {
      const emptyMsgs = {
        all:      'No complaints on record.',
        mine:     "You haven't submitted any complaints yet.",
        assigned: 'No complaints are currently assigned to you.',
        resolved: 'No resolved or closed complaints found.',
      };
      tbody.innerHTML = `<tr><td colspan="9">
        <div class="empty-state">
          <p class="csp-style-f15bdb61bd">📭</p>
          <p>${emptyMsgs[_activeTab] || 'No complaints found.'}</p>
        </div>
      </td></tr>`;
      return;
    }

    tbody.innerHTML = list.map(c => {
      const od       = isOverdue(c);
      const dl       = daysLeft(c);
      const isMine   = c.submittedBy === user?.id;
      const isAssign = c.assignedTo  === user?.id;
      const canAct   = canManage || isAssign;
      const active   = !isTerminal(c);

      const dueTxt = c.dueDate
        ? od
          ? `<span class="csp-style-8ca7fa4d0c">${fmtDate(c.dueDate)}</span> ${overduePill(c)}`
          : dl === 0
            ? `<span class="csp-style-2613e2f510">${fmtDate(c.dueDate)}</span> ${overduePill(c)}`
            : fmtDate(c.dueDate)
        : '—';

      const levelDot = `<span data-csp-style="display:inline-flex;align-items:center;justify-content:center;
                          width:22px;height:22px;border-radius:50%;font-size:.72rem;font-weight:700;
                          background:${c.currentLevel===3?'var(--red-500)':c.currentLevel===2?'var(--amber-500)':'var(--indigo-500)'};
                          color:#fff">L${c.currentLevel}</span>`;

      return `<tr data-csp-style="${od ? 'background:#fff5f5' : ''}">
        <td>
          <a class="csp-style-b65b76b91f" data-csp-onclick="${sealDelegatedAction`Router.navigate('/complaints/${c.id}')`}"
            >
            ${esc(c.refCode)}
          </a>
          ${isMine ? '<br><span class="badge badge-blue csp-style-7624689853">Mine</span>' : ''}
        </td>
        <td>
          <div class="csp-style-04b8065d8f">
            ${catBadge(c.category)}
            <span class="csp-style-e64e0e088c">${esc(c.title)}</span>
          </div>
        </td>
        <td>${sevBadge(c.severity)}</td>
        <td>${statBadge(c.status)}</td>
        <td>
          <div class="csp-style-d04bb165c0">
            <div class="csp-style-ad41c27975">${esc(userName(c.assignedTo))}</div>
            <div class="csp-style-f81c029234">${ROLE_LABELS[c.assignedRole] || c.assignedRole || '—'}</div>
          </div>
        </td>
        <td class="csp-style-6faed9d053">${dueTxt}</td>
        <td class="csp-style-91a87015f4">${levelDot}</td>
        <td class="csp-style-90d2d0eb05">
          ${c.anonymous ? '<em class="csp-style-3a31fa1dca">Anon.</em>' : userName(c.submittedBy)}<br>
          <span class="csp-style-3a31fa1dca">${fmtDate(c.createdAt)}</span>
        </td>
        <td>
          <div class="table-action-cell csp-style-b25c3dc65e">
            <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`Router.navigate('/complaints/${c.id}')`}">View</button>
            ${canAct && c.status === 'SUBMITTED'
              ? `<button class="btn btn-primary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewComplaints.acknowledge('${c.id}')`}">Acknowledge</button>`
              : ''}
            ${canAct && c.status === 'ACKNOWLEDGED'
              ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openReview('${c.id}')`}">Review</button>`
              : ''}
            ${canAct && ['UNDER_REVIEW','ESCALATED'].includes(c.status)
              ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openInResolution('${c.id}')`}">In Resolution</button>`
              : ''}
            ${canAct && active && !['SUBMITTED'].includes(c.status) && c.currentLevel < 3
              ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openEscalate('${c.id}')`}">Escalate</button>`
              : ''}
            ${canResolve && ['UNDER_REVIEW','ESCALATED','IN_RESOLUTION'].includes(c.status)
              ? `<button class="btn btn-success btn-sm" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openResolve('${c.id}')`}">Resolve</button>`
              : ''}
          </div>
        </td>
      </tr>`;
    }).join('');
  }

  /* ════════════════════════════════════════════════════════════════════════
   * DETAIL VIEW
   * ════════════════════════════════════════════════════════════════════════ */
  function renderDetail(id) {
    const c = find(id);
    if (!c) { Router.navigate('/complaints', true); Router.dispatch(); return; }
    const viewer = me();
    if (!Auth.canDo('viewAllComplaints') && c.submittedBy !== viewer?.id && c.assignedTo !== viewer?.id) {
      Router.navigate('/complaints', true); Router.dispatch(); return;
    }

    setBreadcrumb([
      { label: 'Complaints', href: '/complaints' },
      { label: c.refCode },
    ]);

    const user       = me();
    const canManage  = Auth.canDo('manageComplaints');
    const canResolve = Auth.canDo('resolveComplaints');
    const isAssigned = c.assignedTo === user?.id;
    const canAct     = canManage || isAssigned;
    const od         = isOverdue(c);
    const dl         = daysLeft(c);
    const active     = !isTerminal(c);
    const proj       = c.projectId     ? (Projects?.find    ? Projects.find(c.projectId)      : null) : null;
    const trf        = c.transformerId ? (Transformers?.find ? Transformers.find(c.transformerId) : null) : null;
    const wo         = c.workOrderId   ? WorkOrders.find(c.workOrderId) : null;

    renderMain(`
      <!-- Header -->
      <div class="page-header">
        <div>
          <div class="csp-style-665ff5d93f">
            <span class="csp-style-b53e316e50">${esc(c.refCode)}</span>
            ${catBadge(c.category)}
            ${sevBadge(c.severity)}
            ${statBadge(c.status)}
            ${od ? `<span class="badge badge-red">OVERDUE</span>` : ''}
          </div>
          <div class="page-title csp-style-4b4bfd433b">${esc(c.title)}</div>
        </div>
        <div class="page-actions csp-style-326ad066e8">
          ${active && c.status === 'SUBMITTED' && canAct
            ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewComplaints.acknowledge('${c.id}')`}">✓ Acknowledge</button>` : ''}
          ${active && c.status === 'ACKNOWLEDGED' && canAct
            ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openReview('${c.id}')`}">🔍 Under Review</button>` : ''}
          ${active && ['UNDER_REVIEW','ESCALATED'].includes(c.status) && canAct
            ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openInResolution('${c.id}')`}">🛠 In Resolution</button>` : ''}
          ${active && !['SUBMITTED'].includes(c.status) && canAct && c.currentLevel < 3
            ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openEscalate('${c.id}')`}">⬆ Escalate</button>` : ''}
          ${active && canResolve && ['UNDER_REVIEW','ESCALATED','IN_RESOLUTION'].includes(c.status)
            ? `<button class="btn btn-success" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openResolve('${c.id}')`}">✅ Resolve</button>` : ''}
          ${active && canManage
            ? `<button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openReject('${c.id}')`}">✖ Reject</button>` : ''}
          ${c.status === 'RESOLVED' && canManage && c.resolvedBy !== user?.id
            ? `<button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openClose('${c.id}')`}">🔒 Close</button>` : ''}
          ${canReopen(c, user)
            ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openReopen('${c.id}')`}">🔄 Reopen</button>` : ''}
          ${c.submittedBy === user?.id && c.status === 'SUBMITTED'
            ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewComplaints.openEdit('${c.id}')`}">✏ Edit</button>` : ''}
        </div>
      </div>

      <!-- Status Stepper -->
      ${statusStepper(c)}

      <div class="csp-style-d3cf425e3f">

        <!-- LEFT COLUMN -->
        <div class="csp-style-7690b22289">

          <!-- Details card -->
          <div class="card">
            <div class="card-header">Complaint Details</div>
            <div class="card-body csp-style-f1117a4a4f">
              ${detailField('Reference', `<span class="csp-style-777e515ddc">${esc(c.refCode)}</span>`)}
              ${detailField('Category', catBadge(c.category))}
              ${detailField('Severity', sevBadge(c.severity))}
              ${detailField('Status', statBadge(c.status))}
              ${detailField('Submitted By', c.anonymous
                ? `<em class="csp-style-3a31fa1dca">Anonymous</em>`
                : `<span class="csp-style-eed0f8fb89">${esc(userName(c.submittedBy))}</span>`)}
              ${detailField('Submitted At', fmtDateTime(c.createdAt))}
              ${detailField('Due Date (SLA)',
                `<span data-csp-style="${od ? 'color:var(--red-600);font-weight:700' : dl !== null && dl <= 2 ? 'color:var(--amber-600);font-weight:600' : ''}">
                  ${c.dueDate ? fmtDate(c.dueDate) : '—'}
                  ${od ? ' <span class="badge badge-red csp-style-7624689853">OVERDUE</span>' : ''}
                  ${!od && dl !== null && dl <= 1 ? ' <span class="badge badge-yellow csp-style-7624689853">DUE SOON</span>' : ''}
                </span>`)}
              ${detailField('Escalation Level',
                `<div class="csp-style-a108786fe9">
                  ${[1,2,3].map(l =>
                    `<div data-csp-style="width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;
                                font-size:.73rem;font-weight:700;
                                background:${c.currentLevel >= l ? (l===3?'var(--red-500)':l===2?'var(--amber-500)':'var(--indigo-500)') : 'var(--slate-200)'};
                                color:${c.currentLevel >= l ? '#fff' : 'var(--slate-400)'}">L${l}</div>
                     ${l < 3 ? '<div class="csp-style-889e29a533"></div>' : ''}`
                  ).join('')}
                </div>`)}
            </div>

            <div class="csp-style-3ee1bf0435">
              <div class="form-label csp-style-4ea99d6525">Description</div>
              <div class="csp-style-25b660c60d">${escHtml(c.description || '—')}</div>
            </div>

            ${proj || trf || wo ? `
            <div class="csp-style-d095428916">
              ${proj ? `<div><span class="csp-style-4d4e1cfdca">Project: </span>
                <a class="csp-style-14cd0877da" data-csp-onclick="${sealDelegatedAction`Router.navigate('/projects/${c.projectId}')`}">${esc(proj.title || proj.projectCode || "Project")}</a></div>` : ''}
              ${trf  ? `<div><span class="csp-style-4d4e1cfdca">Transformer: </span>
                <span class="csp-style-ad41c27975">${esc(trf.tagNumber || trf.serialNumber)}</span></div>` : ''}
              ${wo   ? `<div><span class="csp-style-4d4e1cfdca">Work Order: </span>
                <a class="csp-style-14cd0877da" data-csp-onclick="${sealDelegatedAction`Router.navigate('/workorders/${c.workOrderId}')`}">${esc(wo.workOrderCode || wo.id)}</a></div>` : ''}
            </div>` : ''}

            ${c.resolution ? `
            <div data-csp-style="padding:1rem;border-top:1px solid var(--slate-100);background:${c.status === 'REJECTED' ? 'var(--red-50)' : 'var(--green-50)'}">
              <div data-csp-style="font-size:.7rem;text-transform:uppercase;letter-spacing:.05em;color:${c.status === 'REJECTED' ? 'var(--red-700)' : 'var(--green-700)'};font-weight:700;margin-bottom:.5rem">
                ${c.status === 'REJECTED' ? '✖ Rejection Reason' : '✅ Resolution'}
              </div>
              <div class="csp-style-efb623cc33">${escHtml(c.resolution)}</div>
              <div class="csp-style-92b5d7d98c">
                ${c.status === 'REJECTED' ? 'Rejected' : 'Resolved'} by <strong>${esc(userName(c.resolvedBy))}</strong> · ${fmtDateTime(c.resolvedAt)}
                ${c.status !== 'REJECTED' && resolutionDays(c) !== null ? `· <span class="csp-style-4c73bbec83">${resolutionDays(c)} day${resolutionDays(c)!==1?'s':''} from submission</span>` : ''}
              </div>
            </div>` : ''}
          </div>

          <!-- Activity Timeline -->
          <div class="card">
            <div class="card-header csp-style-69be375296">
              <span>Activity Timeline</span>
              <span class="csp-style-4d4e1cfdca">${(c.timeline||[]).length} event${(c.timeline||[]).length!==1?'s':''}</span>
            </div>
            <div class="card-body csp-style-41d7d7e25b">
              ${timelineHtml(c)}
              ${canAct || c.submittedBy === user?.id ? `
              <div class="csp-style-3ee1bf0435">
                <textarea id="cmt-text" rows="2" class="form-control csp-style-e898a3a0a9"
                  placeholder="Add a comment or update…"></textarea>
                <button class="btn btn-secondary btn-sm"
                  data-csp-onclick="${sealDelegatedAction`ViewComplaints.addComment('${c.id}')`}">Post Comment</button>
              </div>` : ''}
            </div>
          </div>
        </div>

        <!-- RIGHT SIDEBAR -->
        <div class="csp-style-2c54f9d868">

          <!-- Hierarchy -->
          <div class="card">
            <div class="card-header">Escalation Hierarchy</div>
            <div class="card-body csp-style-01e04aaf68">
              ${hierarchyCard(c)}
            </div>
          </div>

          <!-- SLA -->
          <div class="card">
            <div class="card-header">SLA &amp; Timing</div>
            <div class="card-body csp-style-324965894c">
              ${slaCard(c)}
            </div>
          </div>

          <!-- Reassign -->
          ${canManage && active ? `
          <div class="card">
            <div class="card-header">Reassign Handler</div>
            <div class="card-body">
              <div class="form-group csp-style-e9520ddd6e">
                <label for="reassign-user" class="form-label csp-style-a726b01e4d">Assign To</label>
                <select id="reassign-user" class="form-control form-select form-control-sm">
                  <option value="">— Select User —</option>
                  ${Users.all().filter(u => u.isActive && Auth.roles('manageComplaints').includes(u.role)).map(u =>
                    `<option value="${u.id}" ${c.assignedTo === u.id ? 'selected' : ''}>${esc(u.fullName)} · ${ROLE_LABELS[u.role]||u.role}</option>`
                  ).join('')}
                </select>
              </div>
              <button class="btn btn-secondary btn-sm csp-style-0466783d98"
                data-csp-onclick="${sealDelegatedAction`ViewComplaints.reassign('${c.id}')`}">Reassign</button>
            </div>
          </div>` : ''}
        </div>
      </div>
    `);
  }

  function detailField(label, valueHtml) {
    return `<div>
      <div class="csp-style-8df157d25f">${label}</div>
      <div>${valueHtml}</div>
    </div>`;
  }

  function escHtml(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  /* ── Status Stepper ───────────────────────────────────────────────────── */
  function statusStepper(c) {
    const isRejected = c.status === 'REJECTED';
    const isEscalated= c.status === 'ESCALATED';
    const curIdx     = STEPPER_STEPS.findIndex(s => s.key === c.status);
    // ESCALATED and IN_RESOLUTION share position 3
    const activeIdx  = isEscalated ? 3 : (curIdx >= 0 ? curIdx : 0);

    return `
    <div class="csp-style-930e355c0a">
      <div class="csp-style-148cc757bc">
        ${STEPPER_STEPS.map((step, i) => {
          const done   = isRejected ? false : activeIdx > i;
          const active = isRejected ? false : activeIdx === i;
          const dotCol = done ? 'var(--green-500)' : active ? 'var(--indigo-600)' : 'var(--slate-300)';
          const lblCol = done ? 'var(--green-600)' : active ? 'var(--indigo-700)' : 'var(--slate-400)';
          return `
          <div class="csp-style-9942a24953">
            <div class="csp-style-140dd27864">
              <div data-csp-style="width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;
                          background:${dotCol};color:#fff;font-size:.75rem;font-weight:700;flex-shrink:0;
                          ${active ? 'box-shadow:0 0 0 3px var(--indigo-100)' : ''}">
                ${done ? '✓' : i + 1}
              </div>
              <span data-csp-style="font-size:.72rem;font-weight:600;color:${lblCol};text-align:center;line-height:1.2">
                ${step.label}
                ${i === 3 && isEscalated ? '<br><span class="csp-style-aacc87ed37">Escalated</span>' : ''}
              </span>
            </div>
            ${i < STEPPER_STEPS.length - 1 ? `
            <div data-csp-style="flex:1;height:2px;margin-top:13px;
                        background:${done ? 'var(--green-400)' : 'var(--slate-200)'}"></div>` : ''}
          </div>`;
        }).join('')}
        ${isRejected ? `
        <div class="csp-style-7ae89b830f">
          <div class="csp-style-f298a4a215">✖</div>
          <span class="csp-style-90cad6f90f">Rejected</span>
        </div>` : ''}
      </div>
    </div>`;
  }

  /* ── Timeline ─────────────────────────────────────────────────────────── */
  function timelineHtml(c) {
    const tl = [...(c.timeline || [])].reverse();
    if (!tl.length)
      return `<div class="csp-style-53d7b9e7aa">No activity yet.</div>`;

    return `<div class="csp-style-6c05241972">
      ${tl.map((ev, idx) => {
        const col  = TIMELINE_COLORS[ev.action] || '#94a3b8';
        const icon = TIMELINE_ICONS[ev.action]  || '●';
        return `
        <div data-csp-style="display:flex;gap:.75rem;padding-bottom:${idx < tl.length-1 ? '1rem' : '0'}">
          <div class="csp-style-d13e0635f5">
            <div data-csp-style="width:24px;height:24px;border-radius:50%;background:${col}18;
                        display:flex;align-items:center;justify-content:center;flex-shrink:0;
                        font-size:.8rem;border:1px solid ${col}44">${icon}</div>
            ${idx < tl.length-1 ? `<div class="csp-style-bcd9f7ec54"></div>` : ''}
          </div>
          <div class="csp-style-d897c7f68c">
            <div class="csp-style-76e8383245">
              <span data-csp-style="font-weight:700;font-size:.8rem;color:${col}">${ev.action.replace(/_/g,' ')}</span>
              ${ev.toStatus && ev.fromStatus !== ev.toStatus
                ? `<span class="csp-style-7e66ed6993">${ev.fromStatus} → ${ev.toStatus}</span>` : ''}
              ${ev.level ? `<span class="badge badge-gray csp-style-7624689853">L${ev.level}</span>` : ''}
            </div>
            ${ev.note ? `<div class="csp-style-0579c6ba0b">${escHtml(ev.note)}</div>` : ''}
            <div class="csp-style-5913c1a7ff">
              ${c.anonymous && ev.by === c.submittedBy ? 'Anonymous submitter' : userName(ev.by)} · ${fmtDateTime(ev.at)}
            </div>
          </div>
        </div>`;
      }).join('')}
    </div>`;
  }

  /* ── Hierarchy Card ───────────────────────────────────────────────────── */
  function hierarchyCard(c) {
    const levels = [
      { level: 1, role: CATEGORY_ROLE[c.category] || 'SERVICE_MANAGER', label: 'Level 1 — Initial Handler' },
      { level: 2, role: 'SERVICE_MANAGER', label: 'Level 2 — Service Manager' },
      { level: 3, role: 'ADMIN',      label: 'Level 3 — Administrator'  },
    ];
    return levels.map(({ level, role, label }, i) => {
      const active  = c.currentLevel === level;
      const passed  = c.currentLevel  > level;
      const dotCol  = active ? 'var(--indigo-600)' : passed ? 'var(--green-500)' : 'var(--slate-300)';
      return `
      ${i > 0 ? `<div class="csp-style-dfef27dd24"></div>` : ''}
      <div data-csp-style="display:flex;align-items:flex-start;gap:.6rem;
                  padding:.55rem .75rem;border-radius:.375rem;
                  background:${active ? 'var(--indigo-50)' : 'var(--slate-50)'};
                  border:1px solid ${active ? 'var(--indigo-200)' : 'var(--slate-200)'}">
        <div data-csp-style="width:26px;height:26px;border-radius:50%;flex-shrink:0;display:flex;align-items:center;justify-content:center;
                    font-size:.72rem;font-weight:700;background:${dotCol};color:#fff">
          ${passed ? '✓' : level}
        </div>
        <div class="csp-style-59eddc679e">
          <div data-csp-style="font-size:.78rem;font-weight:700;color:${active ? 'var(--indigo-700)' : 'var(--slate-600)'}">${label}</div>
          <div class="csp-style-44597b85a5">${ROLE_LABELS[role] || role}</div>
          ${active && c.assignedTo
            ? `<div class="csp-style-5ca28bda68">▶ ${esc(userName(c.assignedTo))}</div>`
            : active
              ? `<div class="csp-style-b465e5dcd1">Awaiting assignment</div>`
              : ''}
        </div>
        ${active ? `<span class="csp-style-436c35d89f">ACTIVE</span>` : ''}
      </div>`;
    }).join('');
  }

  /* ── SLA Card ─────────────────────────────────────────────────────────── */
  function slaCard(c) {
    const sla  = SEVERITIES[c.severity];
    const od   = isOverdue(c);
    const dl   = daysLeft(c);
    const pct  = slaPercent(c);
    const resDays = resolutionDays(c);
    const barCol   = od ? 'var(--red-500)' : pct !== null && pct > 75 ? 'var(--amber-500)' : 'var(--green-500)';

    return `
      ${!isTerminal(c) && pct !== null ? `
      <div>
        <div class="csp-style-74574ec90b">
          <span class="csp-style-4d4e1cfdca">SLA Usage</span>
          <span data-csp-style="font-size:.75rem;font-weight:700;color:${barCol}">${pct}%${od ? ' (exceeded)' : ''}</span>
        </div>
        <div class="csp-style-1aef7cc848">
          <div data-csp-style="height:6px;border-radius:3px;width:${Math.min(pct,100)}%;background:${barCol};
                      transition:width .3s"></div>
        </div>
      </div>` : ''}
      ${[
        ['SLA Target',      sla?.slaTxt || '—'],
        ['Due Date',        c.dueDate ? `<span data-csp-style="${od ? 'color:var(--red-600);font-weight:700' : ''}">${fmtDate(c.dueDate)}</span>` : '—'],
        ['Days Remaining',  dl === null ? '—' : od
          ? `<span class="csp-style-8ca7fa4d0c">${Math.abs(dl)}d overdue</span>`
          : dl === 0 ? `<span class="csp-style-f85f7cbf96">Due today</span>`
                     : `<span class="csp-style-4c73bbec83">${dl}d left</span>`],
        ['Submitted',       fmtDate(c.createdAt)],
        resDays !== null ? ['Resolution Time', `<span class="csp-style-4c73bbec83">${resDays} day${resDays!==1?'s':''}</span>`] : null,
        c.resolvedAt ? ['Resolved At', `<span class="csp-style-a810f9a939">${fmtDate(c.resolvedAt)}</span>`] : null,
      ].filter(Boolean).map(([lbl, val]) => `
      <div class="csp-style-13313b1a3a">
        <span class="csp-style-937bbd8779">${lbl}</span>
        <span class="csp-style-0d56c72f26">${val}</span>
      </div>`).join('')}`;
  }

  /* ════════════════════════════════════════════════════════════════════════
   * ACTIONS
   * ════════════════════════════════════════════════════════════════════════ */

  function _tlEvent(c, action, note, toStatus, extraPatch) {
    const user = me();
    const ev   = {
      action, by: user?.id, at: now(), note: note || '',
      fromStatus: c.status, toStatus: toStatus || c.status,
      level: (extraPatch?.currentLevel) || c.currentLevel,
    };
    const tl = [...(c.timeline || []), ev];
    return { timeline: tl, status: toStatus || c.status, updatedAt: now(), ...extraPatch };
  }

  function acknowledge(id) {
    if (!Auth.canDo('manageComplaints')) { toast('You do not have permission to process complaints.', 'error'); return; }
    const c = find(id);
    if (!c || c.status !== 'SUBMITTED') return;
    const user = me();
    const patch = _tlEvent(c, 'ACKNOWLEDGED',
      `Acknowledged by ${user?.fullName || 'handler'}. Moving to initial review.`,
      'ACKNOWLEDGED');
    DB.update('complaints', id, patch);
    DB.audit(user?.id, 'Complaint', id, 'ACKNOWLEDGE', c, find(id));
    toast('Complaint acknowledged.', 'success');
    renderDetail(id);
  }

  function openReview(id) {
    const c = find(id);
    if (!c) return;
    Modal.open(`Mark Under Review — ${esc(c.refCode)}`, `
      <div class="csp-style-7baeddd1c3">
        🔍 This marks the complaint as actively under review. The submitter will be notified.
      </div>
      <div class="form-group">
        <label for="rev-note" class="form-label">Review Note <span class="csp-style-937bbd8779">(optional)</span></label>
        <textarea id="rev-note" class="form-control" rows="3"
          placeholder="Describe the initial review findings or next steps…"></textarea>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewComplaints._doReview('${id}')`}">Mark Under Review</button>
      </div>
    `);
  }

  function _doReview(id) {
    if (!Auth.canDo('manageComplaints')) { toast('You do not have permission to process complaints.', 'error'); return; }
    const note = document.getElementById('rev-note')?.value.trim() || 'Complaint is now actively under review.';
    const c    = find(id);
    const user = me();
    const patch = _tlEvent(c, 'UNDER_REVIEW', note, 'UNDER_REVIEW');
    DB.update('complaints', id, patch);
    Modal.close();
    toast('Status updated to Under Review.', 'success');
    renderDetail(id);
  }

  function openInResolution(id) {
    const c = find(id);
    if (!c) return;
    Modal.open(`Mark In Resolution — ${esc(c.refCode)}`, `
      <div class="csp-style-f33314595e">
        🛠 This confirms that active remediation work has begun on this complaint.
      </div>
      <div class="form-group">
        <label for="inres-note" class="form-label">Action Plan <span class="req">*</span></label>
        <textarea id="inres-note" class="form-control" rows="3"
          placeholder="Describe the corrective actions being taken…"></textarea>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary csp-style-7d74d96c5a"
          data-csp-onclick="${sealDelegatedAction`ViewComplaints._doInResolution('${id}')`}">Mark In Resolution</button>
      </div>
    `);
  }

  function _doInResolution(id) {
    if (!Auth.canDo('manageComplaints')) { toast('You do not have permission to process complaints.', 'error'); return; }
    const note = document.getElementById('inres-note')?.value.trim();
    if (!note) { toast('Please describe the action plan.', 'error'); return; }
    const c    = find(id);
    const user = me();
    const patch = _tlEvent(c, 'IN_RESOLUTION', note, 'IN_RESOLUTION');
    DB.update('complaints', id, patch);
    Modal.close();
    toast('Complaint marked as In Resolution.', 'success');
    renderDetail(id);
  }

  function openEscalate(id) {
    const c = find(id);
    if (!c) return;
    if (c.currentLevel >= 3) { toast('Already at maximum escalation level (Admin).', 'error'); return; }
    const next = escalatedRole(c.currentLevel);
    Modal.open(`Escalate Complaint — ${esc(c.refCode)}`, `
      <div class="csp-style-98923a020d">
        <div class="csp-style-f8609327e7">
          ⬆ Escalating to Level ${next.level} — ${ROLE_LABELS[next.role]}
        </div>
        <div class="csp-style-8142cadef3">
          This complaint will be reassigned to the <strong>${ROLE_LABELS[next.role]}</strong>
          escalation chain for immediate senior attention.
        </div>
      </div>
      <div class="form-group">
        <label for="esc-reason" class="form-label">Reason for Escalation <span class="req">*</span></label>
        <textarea id="esc-reason" class="form-control" rows="3"
          placeholder="Describe why this complaint requires escalation — e.g., no response within SLA, safety risk, repeated occurrence…"></textarea>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-warning" data-csp-onclick="${sealDelegatedAction`ViewComplaints._doEscalate('${id}',${next.level},'${next.role}')`}">
          Escalate to Level ${next.level}
        </button>
      </div>
    `);
  }

  function _doEscalate(id, level, role) {
    if (!Auth.canDo('manageComplaints')) { toast('You do not have permission to process complaints.', 'error'); return; }
    const reason = document.getElementById('esc-reason')?.value.trim();
    if (!reason) { toast('Please provide a reason for escalation.', 'error'); return; }
    const c    = find(id);
    const user = me();
    const patch = _tlEvent(c, 'ESCALATED', reason, 'ESCALATED', {
      currentLevel: level, assignedRole: role, assignedTo: null,
      escalatedAt: now(), escalatedBy: user?.id, escalationReason: reason,
    });
    DB.update('complaints', id, patch);
    DB.audit(user?.id, 'Complaint', id, 'ESCALATE', c, find(id));
    Modal.close();
    toast(`Escalated to Level ${level} (${ROLE_LABELS[role]}).`, 'success');
    renderDetail(id);
  }

  function openResolve(id) {
    const c = find(id);
    if (!c) return;
    Modal.open(`Resolve Complaint — ${esc(c.refCode)}`, `
      <div class="form-group">
        <label for="res-text" class="form-label">Resolution Description <span class="req">*</span></label>
        <textarea id="res-text" class="form-control" rows="4"
          placeholder="Describe the actions taken and how this complaint was resolved…"></textarea>
      </div>
      <div class="form-group">
        <label for="res-cause" class="form-label">Root Cause <span class="csp-style-937bbd8779">(optional)</span></label>
        <textarea id="res-cause" class="form-control" rows="2"
          placeholder="What caused this issue?"></textarea>
      </div>
      <div class="form-group">
        <label for="res-prevent" class="form-label">Preventive Actions <span class="csp-style-937bbd8779">(optional)</span></label>
        <textarea id="res-prevent" class="form-control" rows="2"
          placeholder="What steps will prevent recurrence?"></textarea>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-success" data-csp-onclick="${sealDelegatedAction`ViewComplaints._doResolve('${id}')`}">Mark as Resolved</button>
      </div>
    `);
  }

  function _doResolve(id) {
    if (!Auth.canDo('resolveComplaints')) { toast('Permission denied', 'danger'); return; }
    const current = find(id);
    if (!current || !['UNDER_REVIEW','ESCALATED','IN_RESOLUTION'].includes(current.status)) return;
    if (current.submittedBy === me()?.id) { toast('A different user must resolve this complaint', 'danger'); return; }
    const res     = document.getElementById('res-text')?.value.trim();
    const cause   = document.getElementById('res-cause')?.value.trim();
    const prevent = document.getElementById('res-prevent')?.value.trim();
    if (!res) { toast('Please enter a resolution description.', 'error'); return; }
    const c    = find(id);
    const user = me();
    let fullRes = res;
    if (cause)   fullRes += `\n\nRoot Cause:\n${cause}`;
    if (prevent) fullRes += `\n\nPreventive Actions:\n${prevent}`;
    const patch = _tlEvent(c, 'RESOLVED', res, 'RESOLVED', {
      resolution: fullRes, resolvedBy: user?.id, resolvedAt: now(),
    });
    DB.update('complaints', id, patch);
    DB.audit(user?.id, 'Complaint', id, 'RESOLVE', c, find(id));
    Modal.close();
    toast('Complaint marked as Resolved.', 'success');
    renderDetail(id);
  }

  function openReject(id) {
    const c = find(id);
    if (!c) return;
    Modal.open(`Reject Complaint — ${esc(c.refCode)}`, `
      <div class="csp-style-80b90ee8e9">
        ⚠ Rejecting closes this complaint without resolution. Use only for invalid, duplicate, or out-of-scope submissions.
      </div>
      <div class="form-group">
        <label for="rej-reason" class="form-label">Reason for Rejection <span class="req">*</span></label>
        <textarea id="rej-reason" class="form-control" rows="3"
          placeholder="Explain why this complaint is being rejected…"></textarea>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewComplaints._doReject('${id}')`}">Reject Complaint</button>
      </div>
    `);
  }

  function _doReject(id) {
    const reason = document.getElementById('rej-reason')?.value.trim();
    if (!reason) { toast('Please provide a rejection reason.', 'error'); return; }
    const c    = find(id);
    const user = me();
    const patch = _tlEvent(c, 'REJECTED', reason, 'REJECTED', {
      resolution: reason, resolvedBy: user?.id, resolvedAt: now(),
    });
    DB.update('complaints', id, patch);
    DB.audit(user?.id, 'Complaint', id, 'REJECT', c, find(id));
    Modal.close();
    toast('Complaint rejected.', 'default');
    renderDetail(id);
  }

  function openClose(id) {
    const c = find(id);
    if (!c || c.status !== 'RESOLVED') return;
    Modal.open(`Close Complaint — ${esc(c.refCode)}`, `
      <div class="csp-style-0996c5dca6">
        🔒 Closing a resolved complaint is the final action. The submitter will be notified of the closure.
      </div>
      <div class="form-group">
        <label for="close-note" class="form-label">Closing Note <span class="csp-style-937bbd8779">(optional)</span></label>
        <textarea id="close-note" class="form-control" rows="2"
          placeholder="Any final notes or confirmation for the record…"></textarea>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewComplaints._doClose('${id}')`}">Close Complaint</button>
      </div>
    `);
  }

  function _doClose(id) {
    if (!Auth.canDo('manageComplaints')) { toast('Permission denied', 'danger'); return; }
    const current = find(id);
    if (!current || current.status !== 'RESOLVED' || !current.resolution?.trim()) return;
    if (current.resolvedBy === me()?.id) { toast('A different user must confirm closure', 'danger'); return; }
    const note = document.getElementById('close-note')?.value.trim() || 'Complaint closed after resolution confirmed.';
    const c    = find(id);
    const user = me();
    const patch = _tlEvent(c, 'CLOSED', note, 'CLOSED');
    DB.update('complaints', id, patch);
    DB.audit(user?.id, 'Complaint', id, 'CLOSE', c, find(id));
    Modal.close();
    toast('Complaint closed.', 'success');
    renderDetail(id);
  }

  function openReopen(id) {
    const c = find(id);
    if (!c || !canReopen(c, me())) return;
    Modal.open(`Reopen Complaint — ${esc(c.refCode)}`, `
      <div class="csp-style-5fd078017a">
        🔄 Reopening will reset the complaint to <strong>Submitted</strong> status and restart the SLA clock.
      </div>
      <div class="form-group">
        <label for="reopen-reason" class="form-label">Reason for Reopening <span class="req">*</span></label>
        <textarea id="reopen-reason" class="form-control" rows="3"
          placeholder="Explain why this complaint needs to be reopened — e.g., issue recurred, resolution was inadequate…"></textarea>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewComplaints._doReopen('${id}')`}">Reopen Complaint</button>
      </div>
    `);
  }

  function _doReopen(id) {
    if (!find(id) || !canReopen(find(id), me())) { toast('Permission denied', 'danger'); return; }
    const reason = document.getElementById('reopen-reason')?.value.trim();
    if (!reason) { toast('Please provide a reason for reopening.', 'error'); return; }
    const c        = find(id);
    const user     = me();
    const routing  = resolveHandlerRole(c.category, c.severity);
    const newDue   = calcDueDate(c.severity);
    const patch    = _tlEvent(c, 'REOPENED', reason, 'SUBMITTED', {
      currentLevel: routing.level, assignedRole: routing.role, assignedTo: null,
      dueDate: newDue, resolution: null, resolvedBy: null, resolvedAt: null,
    });
    DB.update('complaints', id, patch);
    DB.audit(user?.id, 'Complaint', id, 'REOPEN', c, find(id));
    Modal.close();
    toast(`Complaint ${esc(c.refCode)} reopened. New SLA: ${SEVERITIES[c.severity]?.slaTxt}.`, 'success');
    renderDetail(id);
  }

  function addComment(id) {
    const text = document.getElementById('cmt-text')?.value.trim();
    if (!text) return;
    const c    = find(id);
    const user = me();
    const patch = _tlEvent(c, 'COMMENT', text, c.status);
    DB.update('complaints', id, patch);
    toast('Comment posted.', 'success');
    renderDetail(id);
  }

  function reassign(id) {
    const userId = document.getElementById('reassign-user')?.value;
    if (!userId) { toast('Please select a user to assign.', 'error'); return; }
    const c    = find(id);
    const u    = Users.find(userId);
    if (!u || !Auth.roles('manageComplaints').includes(u.role)) { toast('Selected user cannot handle complaints.', 'error'); return; }
    const user = me();
    const note = `Reassigned to ${u?.fullName || userId} (${ROLE_LABELS[u?.role] || u?.role}).`;
    const patch = _tlEvent(c, 'REASSIGNED', note, c.status, {
      assignedTo: userId, assignedRole: u?.role,
    });
    DB.update('complaints', id, patch);
    DB.audit(user?.id, 'Complaint', id, 'REASSIGN', c, find(id));
    toast('Complaint reassigned.', 'success');
    renderDetail(id);
  }

  /* ════════════════════════════════════════════════════════════════════════
   * SUBMIT / EDIT FORM
   * ════════════════════════════════════════════════════════════════════════ */
  function openSubmit() {
    const projs = (typeof Projects !== 'undefined' && Projects?.all) ? Projects.all() : [];
    const trfms = (typeof Transformers !== 'undefined' && Transformers?.all) ? Transformers.all() : [];
    const wos   = DB.all('workOrders').filter(w => w.status !== 'CLOSED');

    Modal.open('Submit a Complaint', `
      <div class="csp-style-5e54ac875d">
        <div class="form-group">
          <label for="cmp-title" class="form-label">Title <span class="req">*</span></label>
          <input id="cmp-title" class="form-control" type="text"
            placeholder="Brief summary of the complaint" maxlength="120"
            data-csp-oninput="${sealDelegatedAction`document.getElementById('cmp-title-count').textContent=this.value.length`}">
          <div class="csp-style-96cc3c8f42">
            <span id="cmp-title-count">0</span>/120
          </div>
        </div>

        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="cmp-cat-f" class="form-label">Category <span class="req">*</span></label>
            <select id="cmp-cat-f" class="form-control form-select" data-csp-onchange="${sealDelegatedAction`ViewComplaints._updateRouting()`}">
              <option value="">— Select —</option>
              ${Object.entries(CATEGORIES).map(([k,v]) => `<option value="${k}">${v.icon} ${v.label}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="cmp-sev-f" class="form-label">Severity <span class="req">*</span></label>
            <select id="cmp-sev-f" class="form-control form-select" data-csp-onchange="${sealDelegatedAction`ViewComplaints._updateRouting()`}">
              <option value="">— Select —</option>
              ${Object.entries(SEVERITIES).map(([k,v]) =>
                `<option value="${k}">${v.label} — SLA ${v.slaTxt}</option>`).join('')}
            </select>
          </div>
        </div>

        <!-- Routing preview -->
        <div class="csp-style-a9cc80af77" id="cmp-routing-preview">
        </div>

        <div class="form-group">
          <label for="cmp-desc" class="form-label">Description <span class="req">*</span></label>
          <textarea id="cmp-desc" class="form-control" rows="5"
            placeholder="Provide full details — what happened, when, where, who was involved, impact…"></textarea>
        </div>

        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="cmp-proj" class="form-label">Linked Project</label>
            <select id="cmp-proj" class="form-control form-select">
              <option value="">None</option>
              ${projs.map(p => `<option value="${p.id}">${esc(p.title || p.projectCode || "Project")}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="cmp-trf" class="form-label">Linked Transformer</label>
            <select id="cmp-trf" class="form-control form-select">
              <option value="">None</option>
              ${trfms.map(t => `<option value="${t.id}">${esc(t.tagNumber || t.serialNumber)}</option>`).join('')}
            </select>
          </div>
        </div>

        ${wos.length ? `
        <div class="form-group">
          <label for="cmp-wo" class="form-label">Linked Work Order</label>
          <select id="cmp-wo" class="form-control form-select">
            <option value="">None</option>
            ${wos.map(w => `<option value="${w.id}">${esc(w.workOrderCode || w.id)}${w.type ? ' — ' + esc(w.type) : ''}</option>`).join('')}
          </select>
        </div>` : ''}

        <div class="form-group csp-style-ef0b7a1148">
          <label class="csp-style-96324a95de">
            <input class="csp-style-097da83e06" id="cmp-anon" type="checkbox">
            Submit anonymously — your name will not be visible to handlers
          </label>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewComplaints._doSubmit()`}">Submit Complaint</button>
      </div>
    `, 'lg');
  }

  function _updateRouting() {
    const cat     = document.getElementById('cmp-cat-f')?.value;
    const sev     = document.getElementById('cmp-sev-f')?.value;
    const preview = document.getElementById('cmp-routing-preview');
    if (!preview) return;
    if (!cat || !sev) { preview.style.display = 'none'; return; }
    const routing = resolveHandlerRole(cat, sev);
    const slaInfo = SEVERITIES[sev];
    const catInfo = CATEGORIES[cat];
    preview.style.display = 'block';
    preview.innerHTML = `
      <div class="csp-style-a47f13d7f8">
        🎯 Routing Preview
      </div>
      <div>
        This complaint will be routed to <strong>${ROLE_LABELS[routing.role]}</strong>
        at escalation <strong>Level ${routing.level}</strong>.
        SLA deadline: <strong>${slaInfo.slaTxt}</strong> from submission.
      </div>
      ${sev === 'CRITICAL' ? '<div class="csp-style-5b6a64aed2">⚡ CRITICAL severity — escalated directly to HQ Manager.</div>' : ''}
      ${cat === 'PERSONNEL' ? '<div class="csp-style-4e5a4b85a2">👤 Personnel complaints always route to HQ Manager (Level 2).</div>' : ''}
    `;
  }

  function _doSubmit() {
    const title = document.getElementById('cmp-title')?.value.trim();
    const cat   = document.getElementById('cmp-cat-f')?.value;
    const sev   = document.getElementById('cmp-sev-f')?.value;
    const desc  = document.getElementById('cmp-desc')?.value.trim();
    const projId= document.getElementById('cmp-proj')?.value  || null;
    const trfId = document.getElementById('cmp-trf')?.value   || null;
    const woId  = document.getElementById('cmp-wo')?.value    || null;
    const anon  = document.getElementById('cmp-anon')?.checked || false;

    if (!title) { toast('Please enter a title.', 'error');            return; }
    if (!cat)   { toast('Please select a category.', 'error');        return; }
    if (!sev)   { toast('Please select a severity level.', 'error');  return; }
    if (!desc)  { toast('Please enter a description.', 'error');      return; }

    const user    = me();
    const routing = resolveHandlerRole(cat, sev);
    const ref     = nextRef();
    const due     = calcDueDate(sev);

    const rec = DB.insert('complaints', {
      refCode: ref, title, category: cat, severity: sev, description: desc,
      projectId: projId, transformerId: trfId, workOrderId: woId,
      submittedBy: user?.id, anonymous: anon,
      status: 'SUBMITTED', currentLevel: routing.level,
      assignedTo: null, assignedRole: routing.role, dueDate: due,
      resolution: null, resolvedBy: null, resolvedAt: null,
      escalatedAt: null, escalatedBy: null, escalationReason: null,
      timeline: [{
        action: 'SUBMITTED', by: user?.id, at: now(),
        note: `Submitted. Routed to ${ROLE_LABELS[routing.role]} (Level ${routing.level}). SLA: ${SEVERITIES[sev]?.slaTxt}.`,
        fromStatus: 'SUBMITTED', toStatus: 'SUBMITTED', level: routing.level,
      }],
    });

    DB.audit(user?.id, 'Complaint', rec.id, 'CREATE', null, rec);
    Modal.close();
    toast(`Complaint ${ref} submitted successfully.`, 'success');
    Router.navigate(`/complaints/${rec.id}`, true);
    Router.dispatch();
  }

  function openEdit(id) {
    const c     = find(id);
    if (!c || c.status !== 'SUBMITTED') return;
    const projs = (typeof Projects !== 'undefined' && Projects?.all) ? Projects.all().filter(p => p.status === 'ACTIVE') : [];
    const trfms = (typeof Transformers !== 'undefined' && Transformers?.all) ? Transformers.all() : [];

    Modal.open(`Edit Complaint — ${esc(c.refCode)}`, `
      <div class="csp-style-a3f952388e">
        <div class="form-group">
          <label for="edit-title" class="form-label">Title <span class="req">*</span></label>
          <input id="edit-title" class="form-control" value="${escHtml(c.title)}" maxlength="120">
        </div>
        <div class="form-group">
          <label for="edit-cat" class="form-label">Category *</label>
          <select id="edit-cat" class="form-control">${Object.entries(CATEGORIES).map(([key, v]) =>
            `<option value="${key}" ${c.category === key ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
          <label for="edit-sev" class="form-label">Severity *</label>
          <select id="edit-sev" class="form-control">${Object.keys(SEVERITIES).map(key =>
            `<option value="${key}" ${c.severity === key ? 'selected' : ''}>${key}</option>`).join('')}</select>
        </div>
        <div class="form-group">
          <label for="edit-desc" class="form-label">Description <span class="req">*</span></label>
          <textarea id="edit-desc" class="form-control" rows="5">${escHtml(c.description || '')}</textarea>
        </div>
        <div class="csp-style-f1117a4a4f">
          <div class="form-group">
            <label for="edit-proj" class="form-label">Linked Project</label>
            <select id="edit-proj" class="form-control form-select">
              <option value="">None</option>
              ${projs.map(p => `<option value="${p.id}" ${c.projectId===p.id?'selected':''}>${esc(p.title || p.projectCode || "Project")}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="edit-trf" class="form-label">Linked Transformer</label>
            <select id="edit-trf" class="form-control form-select">
              <option value="">None</option>
              ${trfms.map(t => `<option value="${t.id}" ${c.transformerId===t.id?'selected':''}>${esc(t.tagNumber || t.serialNumber)}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewComplaints._doEdit('${id}')`}">Save Changes</button>
      </div>
    `, 'lg');
  }

  function _doEdit(id) {
    const title = document.getElementById('edit-title')?.value.trim();
    const desc  = document.getElementById('edit-desc')?.value.trim();
    const projId= document.getElementById('edit-proj')?.value || null;
    const trfId = document.getElementById('edit-trf')?.value  || null;
    if (!title || !desc) { toast('Title and description are required.', 'error'); return; }
    const c    = find(id);
    const user = me();
    if (!c || c.status !== 'SUBMITTED' || c.submittedBy !== user?.id) { toast('Permission denied', 'danger'); return; }
    const category = document.getElementById('edit-cat')?.value;
    const severity = document.getElementById('edit-sev')?.value;
    if (!CATEGORIES[category] || !SEVERITIES[severity]) { toast('Select category and severity', 'danger'); return; }
    const routing = resolveHandlerRole(category, severity);
    const patch = _tlEvent(c, 'EDITED', 'Complaint details updated by submitter.', c.status, {
      category, severity, dueDate: severity === c.severity ? c.dueDate : calcDueDate(severity),
      currentLevel: routing.level, assignedRole: routing.role,
      title, description: desc, projectId: projId, transformerId: trfId,
    });
    DB.update('complaints', id, patch);
    Modal.close();
    toast('Complaint updated.', 'success');
    renderDetail(id);
  }

  /* ════════════════════════════════════════════════════════════════════════
   * ANALYTICS VIEW
   * ════════════════════════════════════════════════════════════════════════ */
  function renderAnalytics() {
    setBreadcrumb([{ label: 'Complaints', href: '/complaints' }, { label: 'Analytics' }]);
    const allC = all();
    const st   = stats(allC);

    const byCat  = {}, bySev = {}, byStat = {}, byLevel = {};
    allC.forEach(c => {
      byCat[c.category]   = (byCat[c.category]   || 0) + 1;
      bySev[c.severity]   = (bySev[c.severity]   || 0) + 1;
      byStat[c.status]    = (byStat[c.status]     || 0) + 1;
      byLevel[c.currentLevel] = (byLevel[c.currentLevel] || 0) + 1;
    });

    // Monthly trend — last 6 months
    const monthly = {};
    for (let i = 5; i >= 0; i--) {
      const now = new Date();
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthly[`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`] = 0;
    }
    allC.forEach(c => {
      const key = c.createdAt.slice(0, 7);
      if (Object.prototype.hasOwnProperty.call(monthly, key)) monthly[key]++;
    });

    // Avg resolution time
    const resolved   = allC.filter(c => c.resolvedAt && c.createdAt && ['RESOLVED','CLOSED'].includes(c.status));
    const avgDays    = resolved.length
      ? Math.round(resolved.reduce((s,c) => s + (new Date(c.resolvedAt)-new Date(c.createdAt))/86400000, 0) / resolved.length)
      : null;

    // SLA compliance %
    const closedAll  = allC.filter(c => ['RESOLVED','CLOSED'].includes(c.status));
    const onTime     = closedAll.filter(c => !c.dueDate || new Date(c.resolvedAt||c.updatedAt) <= new Date(c.dueDate));
    const slaComp    = closedAll.length ? Math.round(onTime.length / closedAll.length * 100) : null;

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Complaint Analytics</div>
          <div class="page-sub">Aggregated view of complaint trends, routing performance, and SLA compliance</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/complaints')`}">← Back to List</button>
        </div>
      </div>

      <!-- KPI Row -->
      <div class="csp-style-9ecec059b3">
        ${[
          ['Total',       allC.length,                                     'var(--indigo-600)'],
          ['Open',        st.open,                                         'var(--amber-600)'],
          ['Avg. Resolution', avgDays  !== null ? `${avgDays}d` : 'N/A',  'var(--green-600)'],
          ['SLA Compliance',  slaComp !== null ? `${slaComp}%` : 'N/A',   slaComp !== null && slaComp < 70 ? 'var(--red-600)' : 'var(--green-600)'],
          ['Overdue',     st.overdue,  st.overdue > 0 ? 'var(--red-600)' : 'var(--slate-400)'],
        ].map(([l,v,col]) => `
          <div data-csp-style="background:#fff;border:1px solid var(--slate-200);border-radius:.5rem;
                      padding:1rem 1.25rem;border-left:4px solid ${col}">
            <div data-csp-style="font-size:1.8rem;font-weight:800;color:${col};line-height:1">${v}</div>
            <div class="csp-style-5341a3c85a">${l}</div>
          </div>`).join('')}
      </div>

      <div class="csp-style-e5f88d26d4">
        <!-- By Category -->
        ${analyticsBar('By Category',
          Object.entries(byCat).sort((a,b)=>b[1]-a[1]),
          allC.length,
          k => CATEGORIES[k] || { label:k, color:'#64748b', icon:'📌' },
          k => `${(CATEGORIES[k]||{}).icon||''} ${(CATEGORIES[k]||{label:k}).label}`
        )}

        <!-- By Severity -->
        ${analyticsBar('By Severity',
          ['CRITICAL','HIGH','MEDIUM','LOW'].map(k => [k, bySev[k]||0]),
          allC.length,
          k => ({ label: (SEVERITIES[k]||{label:k}).label,
                  color: {CRITICAL:'#ef4444',HIGH:'#f59e0b',MEDIUM:'#3b82f6',LOW:'#64748b'}[k]||'#94a3b8' }),
          k => (SEVERITIES[k]||{label:k}).label
        )}

        <!-- By Status -->
        ${analyticsBar('By Status',
          Object.entries(byStat).sort((a,b)=>b[1]-a[1]),
          allC.length,
          k => ({ label: (STATUSES[k]||{label:k}).label,
                  color: TIMELINE_COLORS[k]||'#94a3b8' }),
          k => (STATUSES[k]||{label:k}).label
        )}
      </div>

      <!-- Escalation Levels & Monthly Trend -->
      <div class="csp-style-72b90200ea">
        <!-- By Level -->
        <div class="card">
          <div class="card-header">By Escalation Level</div>
          <div class="card-body csp-style-1a492fbefe">
            ${[1,2,3].map(l => {
              const v   = byLevel[l] || 0;
              const pct = allC.length ? Math.round(v/allC.length*100) : 0;
              const col = l===3?'var(--red-500)':l===2?'var(--amber-500)':'var(--indigo-500)';
              return `<div>
                <div class="csp-style-74574ec90b">
                  <span class="csp-style-5b2329f216">Level ${l}${l===3?' (Admin)':l===2?' (HQ Manager)':' (Initial)'}</span>
                  <span data-csp-style="font-size:.82rem;font-weight:700;color:${col}">${v}</span>
                </div>
                <div class="csp-style-5203feafdd">
                  <div data-csp-style="height:7px;border-radius:3px;width:${pct}%;background:${col}"></div>
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>

        <!-- Monthly Trend -->
        <div class="card">
          <div class="card-header">Monthly Submissions — Last 6 Months</div>
          <div class="card-body">
            <div class="csp-style-c8d59e01ae">
              ${Object.entries(monthly).map(([month, count]) => {
                const max = Math.max(...Object.values(monthly), 1);
                const h   = Math.round((count/max)*100);
                const mon = new Date(month+'-01').toLocaleString('default',{month:'short'});
                return `
                <div class="csp-style-6728f0cabf">
                  <span class="csp-style-48241a616f">${count||''}</span>
                  <div data-csp-style="width:100%;height:${Math.max(h,4)}px;
                              background:${count>0?'var(--indigo-500)':'var(--slate-100)'};
                              border-radius:3px 3px 0 0;transition:height .3s"></div>
                  <span class="csp-style-7e66ed6993">${mon}</span>
                </div>`;
              }).join('')}
            </div>
          </div>
        </div>
      </div>

      <!-- Overdue table -->
      ${st.overdue > 0 ? `
      <div class="card csp-style-b700c0fc47">
        <div class="card-header csp-style-dbe4d2379e">⏰ Overdue Complaints (${st.overdue})</div>
        <div class="card-body csp-style-41d7d7e25b">
          <table class="csp-style-a55f31db10">
            <thead><tr class="csp-style-a5ec1252bf">
              <th class="csp-style-a6bdac570c">Reference</th>
              <th class="csp-style-a6bdac570c">Title</th>
              <th class="csp-style-723190f921">Severity</th>
              <th class="csp-style-723190f921">Level</th>
              <th class="csp-style-723190f921">Due Date</th>
              <th class="csp-style-723190f921">Days Over</th>
            </tr></thead>
            <tbody>
              ${allC.filter(c => isOverdue(c)).map(c => `
              <tr class="csp-style-3686ab6677">
                <td class="csp-style-5ad18e7f00">
                  <a class="csp-style-b064ba45a0" data-csp-onclick="${sealDelegatedAction`Router.navigate('/complaints/${c.id}')`}"
                    >${esc(c.refCode)}</a>
                </td>
                <td class="csp-style-8d65a1cffd">${escHtml(c.title)}</td>
                <td class="csp-style-c2f5dedd05">${sevBadge(c.severity)}</td>
                <td class="csp-style-c2f5dedd05">
                  <span data-csp-style="font-weight:700;color:${c.currentLevel===3?'var(--red-600)':c.currentLevel===2?'var(--amber-600)':'var(--slate-600)'}">L${c.currentLevel}</span>
                </td>
                <td class="csp-style-1c555189c0">${fmtDate(c.dueDate)}</td>
                <td class="csp-style-260de50040">${Math.abs(daysLeft(c))}d</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>` : ''}
    `);
  }

  function analyticsBar(title, entries, total, metaFn, labelFn) {
    return `
    <div class="card">
      <div class="card-header">${title}</div>
      <div class="card-body csp-style-f7f98df014">
        ${entries.filter(([,v]) => v > 0).map(([k, v]) => {
          const meta = metaFn(k);
          const pct  = total ? Math.round(v/total*100) : 0;
          return `<div>
            <div class="csp-style-9699cf8214">
              <span class="csp-style-9ec598b1fa">${labelFn(k)}</span>
              <span data-csp-style="font-size:.8rem;font-weight:700;color:${meta.color}">${v} <span class="csp-style-cc9cb9c687">(${pct}%)</span></span>
            </div>
            <div class="csp-style-4f162b48ff">
              <div data-csp-style="height:6px;border-radius:3px;width:${pct}%;background:${meta.color}"></div>
            </div>
          </div>`;
        }).join('')}
        ${entries.filter(([,v]) => v > 0).length === 0 ? '<div class="csp-style-9bd0ff80e3">No data</div>' : ''}
      </div>
    </div>`;
  }

  /* ── Public API ───────────────────────────────────────────────────────── */
  return {
    render, renderList, renderDetail, renderAnalytics,
    switchTab, applyFilter,
    acknowledge,
    openReview,    _doReview,
    openInResolution, _doInResolution,
    openEscalate,  _doEscalate,
    openResolve,   _doResolve,
    openReject,    _doReject,
    openClose,     _doClose,
    openReopen,    _doReopen,
    addComment,    reassign,
    openSubmit,    _doSubmit,  _updateRouting,
    openEdit,      _doEdit,
    // data helpers for dashboard widgets
    all, stats, isOverdue,
  };

})();
