/**
 * views/schedule.js — Project Schedule / Gantt View
 */

const ViewSchedule = globalThis.ViewSchedule = (() => {

  /* ── Duration defaults by WO type (days) ─────────────────────────── */
  const TYPE_DURATION = {
    ERECTION:          14,
    PRE_COMMISSIONING:  7,
    COMMISSIONING:     10,
    TESTING:            5,
    MAINTENANCE:        3,
    REPAIR:             5,
    INSPECTION:         2,
  };

  /* ── Status colours ──────────────────────────────────────────────── */
  const STATUS_COLOR = {
    DRAFT:            '#cbd5e1',
    ASSIGNED:         '#64748b',
    IN_PROGRESS:      '#3b82f6',
    PENDING_APPROVAL: '#f97316',
    APPROVED:         '#22c55e',
    CLOSED:           '#15803d',
  };

  const STATUS_LABEL = {
    DRAFT:            'Draft',
    ASSIGNED:         'Assigned',
    IN_PROGRESS:      'In Progress',
    PENDING_APPROVAL: 'Pending Approval',
    APPROVED:         'Approved',
    CLOSED:           'Closed',
  };

  /* ── Helpers ──────────────────────────────────────────────────────── */
  function visibleProject(p) {
    const user = Auth.currentUser();
    if (user?.role !== 'CUSTOMER_REP') return true;
    return !!user.assignedTransformerId && Transformers.find(user.assignedTransformerId)?.projectId === p.id;
  }
  function wosByProject(pid) {
    const user = Auth.currentUser();
    return DB.filter('workOrders', w => w.projectId === pid &&
      (user?.role !== 'CUSTOMER_REP' || (!!user.assignedTransformerId && w.transformerId === user.assignedTransformerId)));
  }

  function validDate(value) {
    return value && Number.isFinite(Date.parse(value)) ? new Date(value) : null;
  }
  function safeBadge(status) {
    return Object.hasOwn(STATUS_LABEL, status) ? badge(status) : esc(status || '');
  }
  function durationDays(wo) {
    if (validDate(wo.completedDate) && validDate(wo.scheduledDate)) {
      const diff = (new Date(wo.completedDate) - new Date(wo.scheduledDate)) / 86400000;
      if (diff > 0) return Math.ceil(diff);
    }
    return TYPE_DURATION[wo.type] || 7;
  }

  function fmtShortDate(d) {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function fmtIso(d) {
    return d.toISOString().slice(0, 10);
  }

  /* ── Main entry point ─────────────────────────────────────────────── */
  function render(projectId) {
    if (projectId) {
      renderGantt(projectId);
    } else {
      renderProjectPicker();
    }
  }

  /* ── Project picker table ─────────────────────────────────────────── */
  function renderProjectPicker() {
    setBreadcrumb([{ label: 'Schedule' }]);

    const projects = Projects.all().filter(visibleProject);

    const rows = projects.length === 0
      ? `<tr><td colspan="5"><div class="empty-state"><p>No projects found</p></div></td></tr>`
      : projects.map(p => {
          const wos    = wosByProject(p.id);
          const dates  = wos.map(w => w.scheduledDate).filter(Boolean).sort();
          const minD   = dates[0]  ? new Date(dates[0]).toLocaleDateString()  : '—';
          const maxD   = dates[dates.length - 1] ? new Date(dates[dates.length - 1]).toLocaleDateString() : '—';
          const statusBadge = _projectStatusBadge(p.status);
          return `<tr>
            <td class="csp-style-0b87e9e0af">${esc(p.title)}
              <div class="csp-style-bc3c57b731">${esc(p.projectCode)}</div>
            </td>
            <td>${statusBadge}</td>
            <td class="csp-style-dac4fe6c9b">${wos.length}</td>
            <td class="csp-style-7962ce13f7">${minD === maxD ? minD : `${minD} – ${maxD}`}</td>
            <td>
              <button class="btn btn-primary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewSchedule.render('${p.id}')`}">View Schedule</button>
            </td>
          </tr>`;
        }).join('');

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Project Schedule</div>
          <div class="page-sub">Gantt timeline of work orders per project</div>
        </div>
      </div>
      <div class="card csp-style-2163497481">
        <table class="data-table">
          <thead>
            <tr>
              <th>Project</th>
              <th>Status</th>
              <th class="csp-style-dac4fe6c9b">Work Orders</th>
              <th>Date Range</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `);
  }

  function _projectStatusBadge(status) {
    const map = {
      ACTIVE:    'badge-success',
      COMPLETED: 'badge-info',
      ON_HOLD:   'badge-warning',
      CANCELLED: 'badge-danger',
    };
    const cls = Object.hasOwn(map, status) ? map[status] : 'badge-outline';
    return `<span class="badge ${cls}">${esc((status || '').replace(/_/g, ' '))}</span>`;
  }

  /* ── Gantt render ─────────────────────────────────────────────────── */
  function renderGantt(projectId) {
    const project = Projects.find(projectId);
    if (!project || !visibleProject(project)) {
      toast('Project not found', 'danger');
      renderProjectPicker();
      return;
    }

    setBreadcrumb([
      { label: 'Schedule', href: '/schedule' },
      { label: project.title },
    ]);

    const wos = wosByProject(projectId).sort((a, b) => {
      const da = a.scheduledDate || '';
      const db = b.scheduledDate || '';
      return da.localeCompare(db);
    });

    const dated = wos.filter(w => validDate(w.scheduledDate));
    const ganttSvg = dated.length < 2 ? null : buildGanttSvg(dated);
    const summaryHtml = buildSummaryTable(wos);
    const legendHtml  = buildLegend();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">${esc(project.title)} — Schedule</div>
          <div class="page-sub">${esc(project.substationName || project.clientName || '')} · ${wos.length} work order${wos.length !== 1 ? 's' : ''}</div>
        </div>
        <div class="csp-style-0b44c8adb4">
          <button class="btn btn-primary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewSchedule.render()`}">All schedules</button>
        </div>
      </div>

      ${ganttSvg
        ? `<div class="card csp-style-4973919ed4">
             ${ganttSvg}
           </div>
           <div class="csp-style-16884469a8">${legendHtml}</div>`
        : `<div class="empty-state csp-style-16884469a8">
             <p>At least 2 work orders with scheduled dates are needed to display the Gantt chart.</p>

           </div>`
      }

      <!-- Timeline list -->
      <div class="card csp-style-f8448447b1">
        <div class="csp-style-d2d9b94597">Work Order Timeline</div>
        ${buildTimelineList(wos)}
      </div>

      <div class="card csp-style-2163497481">
        <table class="data-table">
          <thead>
            <tr>
              <th>WO Code</th>
              <th>Type</th>
              <th>Status</th>
              <th>Scheduled</th>
              <th>Est. End</th>
              <th class="csp-style-dac4fe6c9b">Days</th>
            </tr>
          </thead>
          <tbody>${summaryHtml}</tbody>
        </table>
      </div>
    `);
  }

  /* ── Gantt SVG builder ────────────────────────────────────────────── */
  function buildGanttSvg(wos) {
    const today    = new Date();
    today.setHours(0, 0, 0, 0);

    // Compute date range
    const scheduled = wos.map(w => validDate(w.scheduledDate)).filter(Boolean);
    let minDate = scheduled.length ? new Date(Math.min(...scheduled)) : new Date(today.getTime() - 7 * 86400000);
    let maxDate = scheduled.length ? new Date(Math.max(...scheduled)) : new Date(today.getTime() + 60 * 86400000);
    maxDate = new Date(Math.max(maxDate.getTime() + 30 * 86400000,
      ...wos.map(w => validDate(w.scheduledDate).getTime() + durationDays(w) * 86400000)));
    // Ensure today is always visible
    if (today < minDate) minDate = new Date(today.getTime() - 3 * 86400000);
    if (today > maxDate) maxDate = new Date(today.getTime() + 7 * 86400000);

    // Zero out times
    minDate.setHours(0, 0, 0, 0);
    maxDate.setHours(0, 0, 0, 0);

    const totalDays   = Math.ceil((maxDate - minDate) / 86400000) || 1;
    const VIEWBOX_W   = 900;
    const LABEL_W     = 150;
    const CHART_W     = VIEWBOX_W - LABEL_W;
    const ROW_H       = 40;
    const HEADER_H    = 40;
    const numRows     = wos.length;
    const totalH      = HEADER_H + numRows * ROW_H + 20;

    function xOf(date) {
      const days = (date - minDate) / 86400000;
      return LABEL_W + (days / totalDays) * CHART_W;
    }

    let svg = `<svg class="csp-style-1525ccafab" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEWBOX_W} ${totalH}" width="100%">`;

    // Background
    svg += `<rect x="0" y="0" width="${VIEWBOX_W}" height="${totalH}" fill="#fff" rx="4"/>`;

    // Label column background
    svg += `<rect x="0" y="0" width="${LABEL_W}" height="${totalH}" fill="#f8fafc"/>`;
    svg += `<line x1="${LABEL_W}" y1="0" x2="${LABEL_W}" y2="${totalH}" stroke="var(--color-border,#e2e8f0)" stroke-width="1"/>`;

    // Header row background
    svg += `<rect x="0" y="0" width="${VIEWBOX_W}" height="${HEADER_H}" fill="#f1f5f9"/>`;
    svg += `<line x1="0" y1="${HEADER_H}" x2="${VIEWBOX_W}" y2="${HEADER_H}" stroke="var(--color-border,#e2e8f0)" stroke-width="1"/>`;

    // Month / day ticks
    const tickDate = new Date(minDate);
    let lastMonth  = -1;
    while (tickDate <= maxDate) {
      const x = xOf(tickDate);
      if (x >= LABEL_W && x <= VIEWBOX_W) {
        // Day tick (thin)
        svg += `<line x1="${x}" y1="${HEADER_H - 6}" x2="${x}" y2="${totalH}" stroke="#e2e8f0" stroke-width="0.5"/>`;
        // Month label
        if (tickDate.getMonth() !== lastMonth) {
          lastMonth = tickDate.getMonth();
          const monthLabel = tickDate.toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
          svg += `<text x="${x + 3}" y="14" fill="#475569" font-size="10" font-weight="600">${monthLabel}</text>`;
        }
        // Day number every 7 days or first of month
        if (tickDate.getDate() === 1 || tickDate.getDay() === 1) {
          svg += `<text x="${x + 2}" y="${HEADER_H - 4}" fill="#94a3b8" font-size="9">${tickDate.getDate()}</text>`;
        }
      }
      tickDate.setDate(tickDate.getDate() + Math.max(1, Math.ceil(totalDays / 365)));
    }

    // Work order rows
    wos.forEach((wo, i) => {
      const y      = HEADER_H + i * ROW_H;
      const isEven = i % 2 === 0;

      // Row background
      svg += `<rect x="${LABEL_W}" y="${y}" width="${CHART_W}" height="${ROW_H}" fill="${isEven ? '#fff' : '#f8fafc'}"/>`;

      // WO label (truncated to ~20 chars)
      const labelText = (wo.workOrderCode || '').length > 16
        ? wo.workOrderCode.slice(0, 15) + '…'
        : (wo.workOrderCode || '—');
      svg += `<text x="6" y="${y + ROW_H / 2 + 4}" fill="#1e293b" font-size="11" font-weight="500">${_svgEscape(labelText)}</text>`;

      // Type label below code
      const typeText = (wo.type || '').replace(/_/g, ' ');
      svg += `<text x="6" y="${y + ROW_H / 2 + 15}" fill="#94a3b8" font-size="9">${_svgEscape(typeText)}</text>`;

      // Row separator
      svg += `<line x1="0" y1="${y + ROW_H}" x2="${VIEWBOX_W}" y2="${y + ROW_H}" stroke="#e2e8f0" stroke-width="0.5"/>`;

      // Gantt bar
      if (wo.scheduledDate) {
        const startDate = new Date(wo.scheduledDate);
        startDate.setHours(0, 0, 0, 0);
        const days    = durationDays(wo);
        const endDate = new Date(startDate.getTime() + days * 86400000);
        const x1      = Math.max(LABEL_W, xOf(startDate));
        const x2      = Math.min(VIEWBOX_W, xOf(endDate));
        const barW    = Math.max(4, x2 - x1);
        const barY    = y + 8;
        const barH    = ROW_H - 16;
        const color   = Object.hasOwn(STATUS_COLOR, wo.status) ? STATUS_COLOR[wo.status] : STATUS_COLOR.DRAFT;

        svg += `<rect x="${x1}" y="${barY}" width="${barW}" height="${barH}" fill="${color}" rx="3" opacity="0.85"/>`;

        // Status text inside bar if wide enough
        if (barW > 40) {
          const statusText = (wo.status || '').replace(/_/g, ' ');
          svg += `<text x="${x1 + barW / 2}" y="${barY + barH / 2 + 4}" fill="#fff" font-size="9" font-weight="600" text-anchor="middle">${_svgEscape(statusText)}</text>`;
        }
      }
    });

    // Today line (red, on top)
    const todayX = xOf(today);
    if (todayX >= LABEL_W && todayX <= VIEWBOX_W) {
      svg += `<line x1="${todayX}" y1="${HEADER_H}" x2="${todayX}" y2="${totalH - 4}" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="4 2"/>`;
      svg += `<text x="${todayX + 2}" y="${HEADER_H - 4}" fill="#ef4444" font-size="9" font-weight="600">TODAY</text>`;
    }

    svg += `</svg>`;
    return svg;
  }

  function _svgEscape(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ── Legend ───────────────────────────────────────────────────────── */
  function buildLegend() {
    const items = Object.entries(STATUS_COLOR).map(([status, color]) =>
      `<div class="csp-style-3da845e25c">
        <div data-csp-style="width:14px; height:14px; border-radius:3px; background:${color}; flex-shrink:0;"></div>
        <span>${STATUS_LABEL[status] || status}</span>
      </div>`
    ).join('');

    return `<div class="csp-style-c063dc43c9">
      <span class="csp-style-3b0685faac">Legend:</span>
      ${items}
      <div class="csp-style-3da845e25c">
        <div class="csp-style-7d29bf573a"></div>
        <span>Today</span>
      </div>
    </div>`;
  }

  /* ── Timeline list ────────────────────────────────────────────────── */
  function buildTimelineList(wos) {
    if (wos.length === 0) {
      return `<div class="empty-state"><p>No work orders for this project</p></div>`;
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return `<div class="timeline">` + wos.map(wo => {
      const days   = durationDays(wo);
      const startD = validDate(wo.scheduledDate);
      const endD   = startD ? new Date(startD.getTime() + days * 86400000) : null;

      // Determine timeline dot variant
      let dotCls = 'pending';
      if (wo.status === 'CLOSED' || wo.status === 'APPROVED') {
        dotCls = 'done';
      } else if (wo.status === 'IN_PROGRESS') {
        dotCls = 'active';
      } else if (startD && startD <= today && wo.status !== 'CLOSED') {
        dotCls = 'warning';
      }

      return `<div class="timeline-item">
        <div class="timeline-dot ${dotCls}"></div>
        <div class="csp-style-59eddc679e">
          <div class="csp-style-ab13cc92b8">
            <span class="csp-style-db0fc20d83">${esc(wo.workOrderCode || '—')}</span>
            <span class="csp-style-8a42a20d82">${esc((wo.type || '').replace(/_/g, ' '))}</span>
            ${safeBadge(wo.status)}
          </div>
          <div class="csp-style-c520067ed4">
            ${startD ? startD.toLocaleDateString() : '—'} → ${endD ? endD.toLocaleDateString() : '—'}
            &nbsp;·&nbsp; ${days} day${days !== 1 ? 's' : ''}
          </div>
        </div>
      </div>`;
    }).join('') + `</div>`;
  }

  /* ── Summary table ────────────────────────────────────────────────── */
  function buildSummaryTable(wos) {
    if (wos.length === 0) {
      return `<tr><td colspan="6"><div class="empty-state"><p>No work orders for this project</p></div></td></tr>`;
    }

    return wos.map(wo => {
      const days    = durationDays(wo);
      const color   = Object.hasOwn(STATUS_COLOR, wo.status) ? STATUS_COLOR[wo.status] : STATUS_COLOR.DRAFT;
      const startD  = validDate(wo.scheduledDate);
      const endD    = startD ? new Date(startD.getTime() + days * 86400000) : null;
      const statusLabel = (wo.status || '').replace(/_/g, ' ');

      return `<tr>
        <td class="font-mono csp-style-f735daf651">${esc(wo.workOrderCode || '—')}</td>
        <td class="csp-style-7962ce13f7">${esc((wo.type || '').replace(/_/g, ' '))}</td>
        <td>
          <span class="csp-style-22ad1b46d7">
            <span data-csp-style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${color};"></span>
            ${esc(statusLabel)}
          </span>
        </td>
        <td class="csp-style-7962ce13f7">${startD ? startD.toLocaleDateString() : '—'}</td>
        <td class="csp-style-7962ce13f7">${endD ? endD.toLocaleDateString() : '—'}</td>
        <td class="csp-style-26c33df552">${days}</td>
      </tr>`;
    }).join('');
  }

  /* ── Public API ───────────────────────────────────────────────────── */
  return { render };
})();
