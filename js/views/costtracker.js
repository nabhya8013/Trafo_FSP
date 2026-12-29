/**
 * views/costtracker.js — Project Cost Tracker
 *
 * Tracks budget vs actual spend per project across configurable cost categories.
 * Two tables: costBudgets (planned budget lines) and costActuals (real transactions).
 * Includes inline SVG horizontal bar chart for budget utilisation per category.
 *
 * Tables:
 *   costBudgets  — id, projectId, category, description, budgetedAmount, currency, createdAt, updatedAt
 *   costActuals  — id, projectId, budgetId, category, description, amount, invoiceRef, vendorName,
 *                  transactionDate, approvedById, status, workOrderId, createdAt, updatedAt
 */

const ViewCostTracker = globalThis.ViewCostTracker = (() => {

  const CATEGORIES = [
    'LABOUR', 'MATERIALS', 'TRAVEL', 'EQUIPMENT_HIRE',
    'SUBCONTRACT', 'TESTING', 'MISCELLANEOUS',
  ];

  const CATEGORY_ICONS = {
    LABOUR:          '👷',
    MATERIALS:       '📦',
    TRAVEL:          '✈️',
    EQUIPMENT_HIRE:  '🏗',
    SUBCONTRACT:     '🤝',
    TESTING:         '🔬',
    MISCELLANEOUS:   '💰',
  };

  const CURRENCIES = ['INR'];

  const ACTUAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];

  /* ── State ───────────────────────────────────────────────────────────── */
  let _activeTab      = 'budgets';
  let _activeProject  = null;

  /* ── Helpers ─────────────────────────────────────────────────────────── */

  function nowIso()   { return new Date().toISOString(); }
  function todayStr() { return new Date().toISOString().slice(0, 10); }

  function fmtDate(str) {
    if (!str) return '—';
    return new Date(str).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  /**
   * Format number as Indian Rupee: ₹X,XX,XXX
   */
  function formatINR(amount) {
    if (amount == null || isNaN(amount)) return '₹0';
    const n = Number(amount);
    const abs = Math.abs(n);
    const str = abs.toFixed(2);
    const [intPart, decPart] = str.split('.');
    // Indian grouping: last 3 digits, then groups of 2
    let result = intPart;
    if (intPart.length > 3) {
      const last3  = intPart.slice(-3);
      const rest   = intPart.slice(0, -3);
      const groups = [];
      let i = rest.length;
      while (i > 0) { groups.unshift(rest.slice(Math.max(0, i - 2), i)); i -= 2; }
      result = groups.join(',') + ',' + last3;
    }
    return (n < 0 ? '−' : '') + '₹' + result + '.' + decPart;
  }

  function userName(userId) {
    if (!userId) return '—';
    const u = DB.find('users', userId);
    return u ? u.fullName : '—';
  }

  function budgetsForProject(projectId) {
    return DB.filter('costBudgets', b => b.projectId === projectId)
      .sort((a, b) => (a.category || '').localeCompare(b.category || ''));
  }

  function actualsForProject(projectId) {
    return DB.filter('costActuals', a => a.projectId === projectId)
      .sort((a, b) => (b.transactionDate || '').localeCompare(a.transactionDate || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  function totalBudget(projectId) {
    return budgetsForProject(projectId).reduce((s, b) => s + Number(b.budgetedAmount || 0), 0);
  }

  function totalSpent(projectId) {
    return actualsForProject(projectId)
      .filter(a => a.status !== 'REJECTED')
      .reduce((s, a) => s + Number(a.amount || 0), 0);
  }

  function actualsByCategory(projectId) {
    const actuals = actualsForProject(projectId).filter(a => a.status !== 'REJECTED');
    const map = {};
    CATEGORIES.forEach(c => { map[c] = 0; });
    actuals.forEach(a => { map[a.category] = (map[a.category] || 0) + Number(a.amount || 0); });
    return map;
  }

  // A cost without a status has not been approved yet; the server reads it the same way.
  function _isPending(a) { return (a.status || 'PENDING') === 'PENDING'; }

  function statusBadge(status) {
    const map = {
      PENDING:  '<span class="badge badge-warning">PENDING</span>',
      APPROVED: '<span class="badge badge-success">APPROVED</span>',
      REJECTED: '<span class="badge badge-danger">REJECTED</span>',
    };
    return map[status || 'PENDING'] || `<span class="badge badge-outline">${status}</span>`;
  }

  function categoryOptions(selectedCat) {
    return CATEGORIES.map(c =>
      `<option value="${c}" ${c === selectedCat ? 'selected' : ''}>${CATEGORY_ICONS[c] || ''} ${c.replace(/_/g, ' ')}</option>`
    ).join('');
  }

  function miniProgressBar(spent, budget) {
    if (!budget || budget <= 0) return '<div class="csp-style-30ad236aa2">No budget set</div>';
    const pct = Math.min(100, (spent / budget) * 100);
    const over = spent > budget;
    const color = over ? 'var(--color-danger)' : 'var(--color-success)';
    return `<div class="csp-style-7ba7146faf">
      <div class="csp-style-c34528371d">
        <div data-csp-style="background:${color}; width:${pct.toFixed(1)}%; height:100%; border-radius:99px;"></div>
      </div>
      <span data-csp-style="font-size:.72rem; color:${color}; white-space:nowrap">${pct.toFixed(0)}%</span>
    </div>`;
  }

  /* ── SVG horizontal bar chart ────────────────────────────────────────── */

  function renderBudgetChart(projectId) {
    const budgets  = budgetsForProject(projectId);
    const actMap   = actualsByCategory(projectId);

    // Build per-category data (only categories with budget OR actuals)
    const chartCats = [...new Set([...CATEGORIES, ...budgets.map(b => b.category), ...Object.keys(actMap)])].filter(Boolean);
    const rows = chartCats
      .map(cat => {
        const budgeted = budgets.filter(b => b.category === cat).reduce((s, b) => s + Number(b.budgetedAmount || 0), 0);
        const actual   = actMap[cat] || 0;
        return { cat, budgeted, actual };
      })
      .filter(r => r.budgeted > 0 || r.actual > 0);

    if (rows.length === 0) {
      return `<div class="empty-state csp-style-3c17124a0f"><p>Add budget lines or actual costs to see chart.</p></div>`;
    }

    const ROW_H   = 32;
    const LABEL_W = 120;
    const BAR_W   = 280;
    const PAD_L   = 8;
    const PAD_TOP = 10;
    const height  = rows.length * ROW_H + PAD_TOP + 10;
    const maxVal  = Math.max(...rows.map(r => Math.max(r.budgeted, r.actual)), 1);

    const bars = rows.map((r, i) => {
      const y       = PAD_TOP + i * ROW_H;
      const budPx   = (r.budgeted / maxVal) * BAR_W;
      const actPx   = Math.min((r.actual / maxVal) * BAR_W, BAR_W);
      const over    = r.actual > r.budgeted && r.budgeted > 0;
      const barColor= over ? '#ef4444' : '#22c55e';
      const pctLbl  = r.budgeted > 0 ? ((r.actual / r.budgeted) * 100).toFixed(0) + '%' : 'No budget';
      const icon    = CATEGORY_ICONS[r.cat] || '';
      const label   = r.cat.replace(/_/g, ' ');

      return `
        <!-- Label -->
        <text x="${LABEL_W - 6}" y="${y + ROW_H / 2 + 4}" text-anchor="end" font-size="11" fill="#555" font-family="Arial,sans-serif">${icon} ${label}</text>
        <!-- Budget background bar -->
        ${r.budgeted > 0 ? `<rect x="${LABEL_W + PAD_L}" y="${y + 8}" width="${budPx.toFixed(1)}" height="14" rx="3" fill="#e2e8f0"/>` : ''}
        <!-- Actual fill bar -->
        ${r.actual > 0 ? `<rect x="${LABEL_W + PAD_L}" y="${y + 8}" width="${actPx.toFixed(1)}" height="14" rx="3" fill="${barColor}" opacity="0.85"/>` : ''}
        <!-- % label at end -->
        <text x="${LABEL_W + PAD_L + Math.max(budPx, actPx) + 6}" y="${y + ROW_H / 2 + 4}" font-size="10" fill="${over ? '#ef4444' : '#555'}" font-family="Arial,sans-serif">${pctLbl}</text>
      `;
    }).join('');

    return `
      <div class="card csp-style-6b5989617d">
        <div class="csp-style-f638fc3063">Budget Utilisation by Category</div>
        <svg class="csp-style-d0a3e12bcb" viewBox="0 0 500 ${height}" width="100%">
          ${bars}
        </svg>
        <div class="csp-style-4fb2fe8c12">
          <span><span class="csp-style-d28ad7ee2c"></span>Budgeted</span>
          <span><span class="csp-style-44e18039f6"></span>Actual (under)</span>
          <span><span class="csp-style-6862975930"></span>Actual (over)</span>
        </div>
      </div>`;
  }

  /* ── Public: render ──────────────────────────────────────────────────── */

  function render(projectId) {
    if (projectId) { renderForProject(projectId); return; }
    renderPicker();
  }

  /* ── Project picker ──────────────────────────────────────────────────── */

  function renderPicker() {
    setBreadcrumb([{ label: 'Cost Tracker' }]);
    const projects = Projects.all();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Project Cost Tracker</div>
          <div class="page-sub">Budget vs actual spend — select a project to view its cost dashboard</div>
        </div>
      </div>

      ${projects.length === 0
        ? `<div class="empty-state"><p>No projects found. Create a project first.</p></div>`
        : `<div class="card csp-style-811b697b85">
            <table class="data-table">
              <thead><tr>
                <th>Project</th>
                <th>Client</th>
                <th class="csp-style-54c2afb7ba">Total Budget</th>
                <th class="csp-style-54c2afb7ba">Total Spent</th>
                <th class="csp-style-54c2afb7ba">Remaining</th>
                <th class="csp-style-651945a073">Utilisation</th>
                <th>Actions</th>
              </tr></thead>
              <tbody>
                ${projects.map(p => {
                  const budget    = totalBudget(p.id);
                  const spent     = totalSpent(p.id);
                  const remaining = budget - spent;
                  const over      = spent > budget && budget > 0;
                  return `<tr>
                    <td>
                      <div class="csp-style-1e5fd36772"
                           data-csp-onclick="${sealDelegatedAction`ViewCostTracker.render('${p.id}')`}">${p.projectCode}</div>
                      <div class="csp-style-9bddc2db7a">${esc(p.title)}</div>
                    </td>
                    <td class="csp-style-9bcd21d223">${esc(p.clientName || '—')}</td>
                    <td class="csp-style-ca030b4b6e">${formatINR(budget)}</td>
                    <td data-csp-style="text-align:right; font-size:.85rem; font-family:monospace; color:${over ? 'var(--color-danger)' : 'inherit'}">${formatINR(spent)}</td>
                    <td data-csp-style="text-align:right; font-size:.85rem; font-family:monospace; color:${remaining < 0 ? 'var(--color-danger)' : 'var(--color-success)'}">${formatINR(remaining)}</td>
                    <td class="csp-style-651945a073">${miniProgressBar(spent, budget)}</td>
                    <td>
                      <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.render('${p.id}')`}">Open →</button>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
    `);
  }

  /* ── Project cost dashboard ──────────────────────────────────────────── */

  function renderForProject(projectId) {
    _activeProject = projectId;
    const project = Projects.find(projectId);
    if (!project) { toast('Project not found', 'danger'); render(); return; }

    const budget    = totalBudget(projectId);
    const spent     = totalSpent(projectId);
    const remaining = budget - spent;
    const variancePct = budget > 0 ? ((spent / budget) * 100).toFixed(1) : null;
    const over      = spent > budget && budget > 0;

    setBreadcrumb([
      { label: 'Cost Tracker', href: '/costtracker' },
      { label: project.projectCode },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Cost Tracker — ${project.projectCode}</div>
          <div class="page-sub">${esc(project.title)}${project.clientName ? ' · ' + project.clientName : ''}${project.substationName ? ' · ' + project.substationName : ''}</div>
        </div>
        <div class="csp-style-dd5596e165">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.render()`}">← All Projects</button>
        </div>
      </div>

      <!-- KPI bar -->
      <div class="csp-style-81606f457e">
        <div class="card csp-style-ea111ff5eb">
          <div class="csp-style-1b7cd68a01">Total Budget</div>
          <div class="csp-style-bce67f84c5">${formatINR(budget)}</div>
        </div>
        <div class="card csp-style-ea111ff5eb">
          <div class="csp-style-1b7cd68a01">Total Spent</div>
          <div data-csp-style="font-size:1.2rem; font-weight:700; font-family:monospace; color:${over ? 'var(--color-danger)' : 'inherit'}">${formatINR(spent)}</div>
        </div>
        <div class="card csp-style-ea111ff5eb">
          <div class="csp-style-1b7cd68a01">Remaining</div>
          <div data-csp-style="font-size:1.2rem; font-weight:700; font-family:monospace; color:${remaining < 0 ? 'var(--color-danger)' : 'var(--color-success)'}">${formatINR(remaining)}</div>
        </div>
        <div class="card csp-style-ea111ff5eb">
          <div class="csp-style-1b7cd68a01">Variance</div>
          <div data-csp-style="font-size:1.2rem; font-weight:700; color:${over ? 'var(--color-danger)' : 'var(--color-success)'}">
            ${variancePct !== null ? variancePct + '% used' : '—'}
            ${over ? ' ⚠ Over' : ''}
          </div>
        </div>
      </div>

      <!-- Tab bar -->
      <div class="csp-style-ee7c4f69e8">
        <button id="ct-tab-budgets" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.switchTab('budgets')`}"
          data-csp-style="padding:.5rem 1.25rem; border:none; background:none; cursor:pointer; font-weight:600; font-size:.9rem;
                 border-bottom:${_activeTab === 'budgets' ? '2px solid var(--color-primary); color:var(--color-primary); margin-bottom:-2px' : '2px solid transparent; color:var(--color-text-muted)'}">
          Budget Lines
        </button>
        <button id="ct-tab-actuals" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.switchTab('actuals')`}"
          data-csp-style="padding:.5rem 1.25rem; border:none; background:none; cursor:pointer; font-weight:600; font-size:.9rem;
                 border-bottom:${_activeTab === 'actuals' ? '2px solid var(--color-primary); color:var(--color-primary); margin-bottom:-2px' : '2px solid transparent; color:var(--color-text-muted)'}">
          Actual Costs
        </button>
      </div>

      <div id="ct-content">
        ${_activeTab === 'budgets' ? renderBudgetsTab(projectId) : renderActualsTab(projectId)}
      </div>
    `);
  }

  /* ── Tab switch ──────────────────────────────────────────────────────── */

  function switchTab(tab) {
    _activeTab = tab;
    const el = document.getElementById('ct-content');
    if (!el || !_activeProject) { render(_activeProject); return; }

    // Update tab button styles
    ['budgets', 'actuals'].forEach(t => {
      const btn = document.getElementById('ct-tab-' + t);
      if (!btn) return;
      const active = t === tab;
      btn.style.borderBottom = active ? '2px solid var(--color-primary)' : '2px solid transparent';
      btn.style.color        = active ? 'var(--color-primary)' : 'var(--color-text-muted)';
      btn.style.marginBottom = active ? '-2px' : '0';
    });

    el.innerHTML = tab === 'budgets'
      ? renderBudgetsTab(_activeProject)
      : renderActualsTab(_activeProject);
  }

  /* ── Budget lines tab ────────────────────────────────────────────────── */

  function renderBudgetsTab(projectId) {
    const budgets = budgetsForProject(projectId);
    const canManage = Auth.can(['ADMIN', 'SERVICE_MANAGER']);

    const perLine = {};
    const firstOfCat = {};
    budgets.forEach(b => { perLine[b.id] = 0; if (!(b.category in firstOfCat)) firstOfCat[b.category] = b.id; });
    let unallocated = 0;
    actualsForProject(projectId).filter(a => a.status !== 'REJECTED').forEach(a => {
      const amt = Number(a.amount || 0);
      if (a.budgetId && a.budgetId in perLine) perLine[a.budgetId] += amt;
      else if (a.category in firstOfCat) perLine[firstOfCat[a.category]] += amt;
      else unallocated += amt;
    });

    let grandBudget = 0;
    let grandActual = unallocated;

    const rows = budgets.length === 0
      ? `<tr><td colspan="7"><div class="empty-state csp-style-0c936fa08a">
           <p>No budget lines yet.</p>
           ${canManage ? `<button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.openAddBudgetModal('${projectId}')`}">+ Add First Budget Line</button>` : ''}
         </div></td></tr>`
      : budgets.map(b => {
          const actualTotal = perLine[b.id] || 0;
          const variance    = Number(b.budgetedAmount) - actualTotal;
          const over        = variance < 0;
          grandBudget += Number(b.budgetedAmount);
          grandActual += actualTotal;
          return `<tr>
            <td>${CATEGORY_ICONS[b.category] || ''} <span class="csp-style-9bcd21d223">${b.category.replace(/_/g, ' ')}</span></td>
            <td class="csp-style-9bcd21d223">${esc(b.description || '—')}</td>
            <td class="csp-style-ce3c86f462">${formatINR(b.budgetedAmount)}</td>
            <td class="csp-style-ce3c86f462">${formatINR(actualTotal)}</td>
            <td data-csp-style="text-align:right; font-family:monospace; font-size:.85rem; color:${over ? 'var(--color-danger)' : 'var(--color-success)'}">
              ${over ? '−' : ''}${formatINR(Math.abs(variance))}
            </td>
            <td>
              ${over
                ? `<span class="badge badge-danger">Over by ${formatINR(Math.abs(variance))}</span>`
                : `<span class="badge badge-success">Within budget</span>`}
            </td>
            <td class="csp-style-3b1c34f325">${b.currency || 'INR'}</td>
          </tr>`;
        }).join('');

    const totalVariance = grandBudget - grandActual;
    const totalOver     = totalVariance < 0;

    return `
      ${renderBudgetChart(projectId)}
      <div class="card csp-style-811b697b85">
        <div class="csp-style-17c794a2b3">
          <div class="csp-style-d3068dc22e">Budget Lines</div>
          ${canManage ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.openAddBudgetModal('${projectId}')`}">+ Add Budget Line</button>` : ''}
        </div>
        <table class="data-table">
          <thead><tr>
            <th>Category</th>
            <th>Description</th>
            <th class="csp-style-54c2afb7ba">Budgeted</th>
            <th class="csp-style-54c2afb7ba">Actual (non-rejected)</th>
            <th class="csp-style-54c2afb7ba">Variance</th>
            <th>Status</th>
            <th>Currency</th>
          </tr></thead>
          <tbody>
            ${rows}
            ${budgets.length > 0 && unallocated > 0 ? `<tr>
              <td class="csp-style-b7e1ac2bcf" colspan="2">Unallocated (no matching budget line)</td>
              <td class="csp-style-ce3c86f462">${formatINR(0)}</td>
              <td class="csp-style-ce3c86f462">${formatINR(unallocated)}</td>
              <td class="csp-style-5d90247044">−${formatINR(unallocated)}</td>
              <td colspan="2"></td>
            </tr>` : ''}
            ${budgets.length > 0 ? `<tr class="csp-style-0594a5d240">
              <td class="csp-style-9bcd21d223" colspan="2">Total</td>
              <td class="csp-style-ce3c86f462">${formatINR(grandBudget)}</td>
              <td class="csp-style-ce3c86f462">${formatINR(grandActual)}</td>
              <td data-csp-style="text-align:right; font-family:monospace; font-size:.85rem; color:${totalOver ? 'var(--color-danger)' : 'var(--color-success)'}">
                ${totalOver ? '−' : ''}${formatINR(Math.abs(totalVariance))}
              </td>
              <td colspan="2"></td>
            </tr>` : ''}
          </tbody>
        </table>
      </div>`;
  }

  /* ── Actuals tab ─────────────────────────────────────────────────────── */

  function renderActualsTab(projectId) {
    const actuals    = actualsForProject(projectId);
    const wos        = DB.filter('workOrders', w => w.projectId === projectId);
    const canApprove = Auth.can(['ADMIN', 'SERVICE_MANAGER']);
    const isAdmin    = Auth.can(['ADMIN']);

    const rows = actuals.length === 0
      ? `<tr><td colspan="9"><div class="empty-state csp-style-0c936fa08a">
           <p>No actual costs recorded yet.</p>
           <button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.openAddActualModal('${projectId}')`}">+ Add First Actual Cost</button>
         </div></td></tr>`
      : actuals.map(a => {
          const wo = a.workOrderId ? wos.find(w => w.id === a.workOrderId) : null;
          return `<tr>
            <td class="csp-style-1fe8667280">${fmtDate(a.transactionDate)}</td>
            <td>${CATEGORY_ICONS[a.category] || ''} <span class="csp-style-1fe8667280">${a.category.replace(/_/g, ' ')}</span></td>
            <td class="csp-style-9bcd21d223">${esc(a.description || '—')}</td>
            <td class="csp-style-d2d5b32453">${formatINR(a.amount)}</td>
            <td class="csp-style-34a7545a24">${a.invoiceRef || '—'}</td>
            <td class="csp-style-f63147b2ed">${esc(a.vendorName || '—')}</td>
            <td class="csp-style-f63147b2ed">${wo ? `<span class="badge badge-info csp-style-652db75ef3">${wo.workOrderCode}</span>` : '—'}</td>
            <td>${statusBadge(a.status)}
              ${a.approvedById ? `<div class="csp-style-c83ba77d34">${userName(a.approvedById)}</div>` : ''}
            </td>
            <td>
              <div class="csp-style-5079165275">
                ${canApprove && _isPending(a) && !Auth.wrote(a) ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.approveActual('${a.id}')`}">Approve</button>` : ''}
                ${canApprove && _isPending(a) ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.rejectActual('${a.id}')`}">Reject</button>` : ''}
                ${isAdmin && _isPending(a) ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.deleteActual('${a.id}')`}">✕</button>` : ''}
              </div>
            </td>
          </tr>`;
        }).join('');

    return `
      <div class="card csp-style-811b697b85">
        <div class="csp-style-17c794a2b3">
          <div class="csp-style-d3068dc22e">Actual Costs</div>
          <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewCostTracker.openAddActualModal('${projectId}')`}">+ Add Actual</button>
        </div>
        <table class="data-table">
          <thead><tr>
            <th>Date</th>
            <th>Category</th>
            <th>Description</th>
            <th class="csp-style-54c2afb7ba">Amount</th>
            <th>Invoice Ref</th>
            <th>Vendor</th>
            <th>Work Order</th>
            <th>Status</th>
            <th>Actions</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  /* ── Add budget modal ────────────────────────────────────────────────── */

  function openAddBudgetModal(projectId) {
    const project = Projects.find(projectId);
    if (!project) { toast('Project not found', 'danger'); return; }

    const currencyOptions = CURRENCIES.map(c =>
      `<option value="${c}" ${c === 'INR' ? 'selected' : ''}>${c}</option>`
    ).join('');

    Modal.open(`Add Budget Line — ${project.projectCode}`, `
      <form id="ct-budget-form" data-csp-onsubmit="${sealDelegatedAction`event.preventDefault(); ViewCostTracker.createBudget('${projectId}')`}">
        <div class="form-group">
          <label for="ct-b-category" class="form-label">Category *</label>
          <select id="ct-b-category" class="form-control" required>
            <option value="">Select category…</option>
            ${categoryOptions(null)}
          </select>
        </div>
        <div class="form-group">
          <label for="ct-b-desc" class="form-label">Description</label>
          <input id="ct-b-desc" type="text" class="form-control" placeholder="e.g. Site labour for installation phase">
        </div>
        <div class="csp-style-15c94d6283">
          <div class="form-group">
            <label for="ct-b-amount" class="form-label">Budgeted Amount *</label>
            <input id="ct-b-amount" type="number" min="0" step="0.01" class="form-control" placeholder="0.00" required>
          </div>
          <div class="form-group">
            <label for="ct-b-currency" class="form-label">Currency</label>
            <select id="ct-b-currency" class="form-control">${currencyOptions}</select>
          </div>
        </div>
        <div class="csp-style-93cad0d4e3">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Budget Line</button>
        </div>
      </form>
    `, 'sm');
  }

  /* ── Create budget ───────────────────────────────────────────────────── */

  function createBudget(projectId) {
    const category = document.getElementById('ct-b-category')?.value;
    const desc     = document.getElementById('ct-b-desc')?.value?.trim() || null;
    const amount   = parseFloat(document.getElementById('ct-b-amount')?.value);
    const currency = document.getElementById('ct-b-currency')?.value || 'INR';

    if (!category) { toast('Please select a category', 'error'); return; }
    if (!Number.isFinite(amount) || amount < 0) { toast('Please enter a valid budgeted amount', 'error'); return; }

    const u = Auth.currentUser();
    const now = nowIso();
    const newBudget = {
      projectId,
      category,
      description:     desc,
      budgetedAmount:  amount,
      currency,
      createdAt:       now,
      updatedAt:       now,
    };

    DB.insert('costBudgets', newBudget);
    DB.audit(u.id, 'CostBudget', projectId, 'CREATE', null, newBudget);
    toast('Budget line added ✓', 'success');
    Modal.close();
    _activeTab = 'budgets';
    renderForProject(projectId);
  }

  /* ── Add actual modal ────────────────────────────────────────────────── */

  function openAddActualModal(projectId) {
    const project  = Projects.find(projectId);
    if (!project) { toast('Project not found', 'danger'); return; }

    const budgets = budgetsForProject(projectId);
    const budgetOptions = `<option value="">— Not linked to budget line —</option>` +
      budgets.map(b =>
        `<option value="${b.id}">${CATEGORY_ICONS[b.category] || ''} ${b.category.replace(/_/g,' ')} — ${esc(b.description || formatINR(b.budgetedAmount))}</option>`
      ).join('');

    const wos = DB.filter('workOrders', w => w.projectId === projectId);
    const woOptions = `<option value="">— None —</option>` +
      wos.map(w => `<option value="${w.id}">${w.workOrderCode}</option>`).join('');

    Modal.open(`Add Actual Cost — ${project.projectCode}`, `
      <form id="ct-actual-form" data-csp-onsubmit="${sealDelegatedAction`event.preventDefault(); ViewCostTracker.createActual('${projectId}')`}">
        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="ct-a-category" class="form-label">Category *</label>
            <select id="ct-a-category" class="form-control" required>
              <option value="">Select category…</option>
              ${categoryOptions(null)}
            </select>
          </div>
          <div class="form-group">
            <label for="ct-a-date" class="form-label">Transaction Date *</label>
            <input id="ct-a-date" type="date" class="form-control" value="${todayStr()}" required>
          </div>
        </div>
        <div class="form-group">
          <label for="ct-a-desc" class="form-label">Description *</label>
          <input id="ct-a-desc" type="text" class="form-control" placeholder="Brief description of what was purchased or spent" required>
        </div>
        <div class="form-group">
          <label for="ct-a-amount" class="form-label">Amount (₹) *</label>
          <input id="ct-a-amount" type="number" min="0" step="0.01" class="form-control" placeholder="0.00" required>
        </div>
        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="ct-a-invoice" class="form-label">Invoice / Reference No.</label>
            <input id="ct-a-invoice" type="text" class="form-control" placeholder="e.g. INV-2024-0042">
          </div>
          <div class="form-group">
            <label for="ct-a-vendor" class="form-label">Vendor / Supplier</label>
            <input id="ct-a-vendor" type="text" class="form-control" placeholder="e.g. Siemens India">
          </div>
        </div>
        <div class="form-group">
          <label for="ct-a-budget" class="form-label">Linked Budget Line (optional)</label>
          <select id="ct-a-budget" class="form-control">${budgetOptions}</select>
        </div>
        <div class="form-group">
          <label for="ct-a-wo" class="form-label">Work Order (optional)</label>
          <select id="ct-a-wo" class="form-control">${woOptions}</select>
        </div>
        <div class="csp-style-93cad0d4e3">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Actual Cost</button>
        </div>
      </form>
    `, 'md');
  }

  /* ── Create actual ───────────────────────────────────────────────────── */

  function createActual(projectId) {
    const category = document.getElementById('ct-a-category')?.value;
    const date     = document.getElementById('ct-a-date')?.value;
    const desc     = document.getElementById('ct-a-desc')?.value?.trim();
    const amount   = parseFloat(document.getElementById('ct-a-amount')?.value);
    const invoice  = document.getElementById('ct-a-invoice')?.value?.trim() || null;
    const vendor   = document.getElementById('ct-a-vendor')?.value?.trim() || null;
    const budgetId = document.getElementById('ct-a-budget')?.value || null;
    const woId     = document.getElementById('ct-a-wo')?.value || null;

    if (!category) { toast('Please select a category', 'error'); return; }
    if (!date)     { toast('Please enter a transaction date', 'error'); return; }
    if (!desc)     { toast('Please enter a description', 'error'); return; }
    if (!Number.isFinite(amount) || amount < 0) { toast('Please enter a valid amount', 'error'); return; }

    const parsed = new Date(date + 'T00:00:00Z');
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date || date < '1950-01-01' || date > tomorrow) {
      toast('Enter a valid actual transaction date', 'error'); return;
    }
    const budget = budgetId ? DB.find('costBudgets', budgetId) : null;
    const wo = woId ? DB.find('workOrders', woId) : null;
    if (budgetId && (!budget || budget.projectId !== projectId || budget.category !== category)) {
      toast('Budget line must match the project and category', 'error'); return;
    }
    if (woId && (!wo || wo.projectId !== projectId)) { toast('Work order must belong to the project', 'error'); return; }
    if (invoice && (!/^[A-Za-z0-9][A-Za-z0-9/_-]{1,49}$/.test(invoice) ||
      DB.filter('costActuals', a => a.projectId === projectId && String(a.invoiceRef || '').toLowerCase() === invoice.toLowerCase()).length)) {
      toast('Enter a valid, unique invoice number for this project', 'error'); return;
    }

    const u = Auth.currentUser();
    const now = nowIso();
    const newActual = {
      projectId,
      budgetId,
      category,
      description:     desc,
      amount,
      invoiceRef:      invoice,
      vendorName:      vendor,
      transactionDate: date,
      approvedById:    null,
      status:          'PENDING',
      workOrderId:     woId,
      createdAt:       now,
      updatedAt:       now,
    };

    const rec = DB.insert('costActuals', newActual);
    DB.audit(u.id, 'CostActual', rec.id, 'CREATE', null, newActual);
    toast('Actual cost recorded ✓', 'success');
    Modal.close();
    _activeTab = 'actuals';
    renderForProject(projectId);
  }

  /* ── Approve actual ──────────────────────────────────────────────────── */

  function approveActual(id) {
    if (!Auth.can(['ADMIN', 'SERVICE_MANAGER'])) {
      toast('Only Admin or HQ Manager can approve costs', 'danger');
      return;
    }
    const a = DB.find('costActuals', id);
    if (!a) { toast('Record not found', 'danger'); return; }
    if (!_isPending(a)) { toast('Only PENDING actuals can be approved', 'danger'); return; }
    if (Auth.wrote(a)) { toast('Someone other than the author must approve this', 'error'); return; }

    const u = Auth.currentUser();
    const prev = { ...a };
    const patch = { status: 'APPROVED', approvedById: u.id, updatedAt: nowIso() };
    DB.update('costActuals', id, patch);
    DB.audit(u.id, 'CostActual', id, 'APPROVE', prev, { ...a, ...patch });
    toast('Cost approved ✓', 'success');
    _activeTab = 'actuals';
    renderForProject(a.projectId);
  }

  /* ── Reject actual ───────────────────────────────────────────────────── */

  function rejectActual(id) {
    if (!Auth.can(['ADMIN', 'SERVICE_MANAGER'])) {
      toast('Only Admin or HQ Manager can reject costs', 'danger');
      return;
    }
    const a = DB.find('costActuals', id);
    if (!a) { toast('Record not found', 'danger'); return; }
    if (!_isPending(a)) { toast('Only PENDING actuals can be rejected', 'danger'); return; }

    const u = Auth.currentUser();
    const prev = { ...a };
    const patch = { status: 'REJECTED', approvedById: u.id, updatedAt: nowIso() };
    DB.update('costActuals', id, patch);
    DB.audit(u.id, 'CostActual', id, 'REJECT', prev, { ...a, ...patch });
    toast('Cost rejected', 'success');
    _activeTab = 'actuals';
    renderForProject(a.projectId);
  }

  /* ── Delete actual ───────────────────────────────────────────────────── */

  function deleteActual(id) {
    if (!Auth.can(['ADMIN'])) {
      toast('Only Admin can delete cost records', 'danger');
      return;
    }
    const a = DB.find('costActuals', id);
    if (!a) { toast('Record not found', 'danger'); return; }
    if (!_isPending(a)) {
      toast('Only PENDING actuals can be deleted', 'danger');
      return;
    }

    Modal.open('Delete Actual Cost', `
      <div class="alert alert-danger csp-style-363cdaa22c">
        <strong>This action cannot be undone.</strong>
      </div>
      <p class="csp-style-e9520ddd6e">Description: <strong>${esc(a.description)}</strong></p>
      <p>Amount: <strong>${formatINR(a.amount)}</strong></p>
      <div class="csp-style-042a0f64b6">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewCostTracker._confirmDelete('${id}')`}">Delete</button>
      </div>
    `, 'sm');
  }

  function _confirmDelete(id) {
    const a = DB.find('costActuals', id);
    if (!a) { Modal.close(); return; }
    const u = Auth.currentUser();
    DB.audit(u.id, 'CostActual', id, 'DELETE', a, null);
    DB.delete('costActuals', id);
    toast('Actual cost deleted', 'success');
    Modal.close();
    _activeTab = 'actuals';
    renderForProject(a.projectId);
  }

  /* ── Public API ──────────────────────────────────────────────────────── */

  return {
    render,
    switchTab,
    openAddBudgetModal,
    createBudget,
    openAddActualModal,
    createActual,
    approveActual,
    rejectActual,
    deleteActual,
    _confirmDelete,
    formatINR,
  };
})();
