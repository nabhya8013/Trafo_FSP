/**
 * views/alarmmanager.js — Alarm & Alert Manager
 *
 * Configure alarm thresholds per transformer and view/acknowledge alarm events.
 *
 * Tables:
 *   alarmConfigs  — threshold configuration per transformer / alarm type
 *   alarmEvents   — triggered alarm events
 *
 * alarmEvents fields:
 *   id, transformerId, alarmType, severity, value, threshold, unit, message,
 *   status (ACTIVE|ACKNOWLEDGED|RESOLVED), raisedAt, acknowledgedById,
 *   acknowledgedAt, resolvedAt, notes
 *
 * alarmConfigs fields:
 *   id, transformerId, alarmType, threshold, unit, isEnabled, notifyRoles[]
 *
 * Alarm types:
 *   DGA_HIGH | TEMP_HIGH | TEMP_CRITICAL | MOISTURE_HIGH | VIBRATION_HIGH |
 *   OIL_LEVEL_LOW | OLTC_FAULT | PROTECTION_TRIP | SENSOR_FAULT
 *
 * Severity:
 *   INFO | WARNING | CRITICAL
 *
 * Public API:
 *   render(transformerId?)           — fleet overview or per-transformer tabs
 *   switchTab(tab, transformerId)    — swap active tab without full re-render
 *   acknowledge(eventId)             — mark ACTIVE → ACKNOWLEDGED
 *   resolve(eventId)                 — mark ACKNOWLEDGED → RESOLVED
 *   openConfigModal(transformerId, configId?)  — add or edit a config
 *   deleteConfig(configId)           — ADMIN only
 *   toggleConfig(configId)           — flip isEnabled
 *   seedDemoAlarms()                 — insert demo alarm events (idempotent)
 */

const ViewAlarmManager = globalThis.ViewAlarmManager = (() => {

  /* ── Alarm type metadata ─────────────────────────────────────────────── */
  const ALARM_META = {
    DGA_HIGH:        { label: 'DGA High',          unit: 'ppm',  icon: '&#x1F9EA;', defaultThreshold: 720,   severity: 'WARNING'  },
    TEMP_HIGH:       { label: 'Temperature High',  unit: '°C',   icon: '&#x1F321;', defaultThreshold: 85,    severity: 'WARNING'  },
    TEMP_CRITICAL:   { label: 'Temperature Critical','unit': '°C', icon: '&#x1F321;', defaultThreshold: 105,   severity: 'CRITICAL' },
    MOISTURE_HIGH:   { label: 'Moisture High',     unit: 'ppm',  icon: '&#x1F4A7;', defaultThreshold: 30,    severity: 'WARNING'  },
    VIBRATION_HIGH:  { label: 'Vibration High',    unit: 'mm/s', icon: '&#x1F4F3;', defaultThreshold: 4,     severity: 'WARNING'  },
    OIL_LEVEL_LOW:   { label: 'Oil Level Low',     unit: '%',    icon: '&#x1F6E2;', defaultThreshold: 65,    severity: 'WARNING'  },
    OLTC_FAULT:      { label: 'OLTC Fault',        unit: '',     icon: '&#x26A0;',  defaultThreshold: 1,     severity: 'CRITICAL' },
    PROTECTION_TRIP: { label: 'Protection Trip',   unit: '',     icon: '&#x26A1;',  defaultThreshold: 1,     severity: 'CRITICAL' },
    SENSOR_FAULT:    { label: 'Sensor Fault',      unit: '',     icon: '&#x1F527;', defaultThreshold: 1,     severity: 'INFO'     },
  };

  const ALARM_TYPES = Object.keys(ALARM_META);

  /* ── Severity styling ────────────────────────────────────────────────── */
  const SEV_BORDER = { INFO: '#3b82f6', WARNING: '#f59e0b', CRITICAL: '#ef4444' };
  const SEV_BADGE  = { INFO: 'badge-info', WARNING: 'badge-warning', CRITICAL: 'badge-danger' };
  const SEV_BG     = { INFO: 'rgba(59,130,246,.07)', WARNING: 'rgba(245,158,11,.07)', CRITICAL: 'rgba(239,68,68,.07)' };

  /* ── Status badge text ───────────────────────────────────────────────── */
  const STATUS_BADGE = {
    ACTIVE:       '<span class="badge badge-danger">ACTIVE</span>',
    ACKNOWLEDGED: '<span class="badge badge-warning">ACKNOWLEDGED</span>',
    RESOLVED:     '<span class="badge badge-success">RESOLVED</span>',
  };

  /* ── Tab state ───────────────────────────────────────────────────────── */
  let _currentTab  = 'active';
  let _historyPage = 1;
  const PAGE_SIZE  = 25;

  /* ── Data helpers ────────────────────────────────────────────────────── */
  function _eventsFor(tid) {
    const all = DB.all('alarmEvents');
    return (tid ? all.filter(e => e.transformerId === tid) : all)
      .sort((a, b) => (b.triggeredAt || b.createdAt || '').localeCompare(a.triggeredAt || a.createdAt || ''));
  }

  function _activeFor(tid) {
    return _eventsFor(tid).filter(e => e.status === 'ACTIVE');
  }

  function _configsFor(tid) {
    return DB.all('alarmConfigs').filter(c => c.transformerId === tid)
      .sort((a, b) => String(a.alarmType || '').localeCompare(String(b.alarmType || '')));
  }

  /* ── Seed demo alarms (idempotent — only inserts if none exist) ────── */
  function seedDemoAlarms() {
    const existing = DB.all('alarmEvents');
    if (existing.length > 0) return; // already seeded

    const transformers = Transformers.all();
    if (transformers.length === 0) return;

    const ts = now;
    const seeds = [
      {
        alarmType: 'DGA_HIGH',
        severity:  'WARNING',
        value:     843,
        threshold: 720,
        unit:      'ppm',
        message:   'Total dissolved gas concentration exceeded warning threshold.',
        status:    'ACTIVE',
      },
      {
        alarmType: 'TEMP_CRITICAL',
        severity:  'CRITICAL',
        value:     108.4,
        threshold: 105,
        unit:      '°C',
        message:   'Winding temperature exceeded critical limit. Immediate inspection required.',
        status:    'ACTIVE',
      },
      {
        alarmType: 'MOISTURE_HIGH',
        severity:  'WARNING',
        value:     34.2,
        threshold: 30,
        unit:      'ppm',
        message:   'Oil moisture content above threshold. Schedule oil treatment.',
        status:    'ACKNOWLEDGED',
        acknowledgedAt: new Date(Date.now() - 3600000).toISOString(),
        notes:     'Noted by maintenance team. Oil filtration scheduled.',
      },
      {
        alarmType: 'PROTECTION_TRIP',
        severity:  'CRITICAL',
        value:     1,
        threshold: 1,
        unit:      '',
        message:   'Buchholz relay tripped. Gas accumulation detected in conservator.',
        status:    'RESOLVED',
        acknowledgedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
        resolvedAt:     new Date(Date.now() - 86400000).toISOString(),
        notes:     'Relay reset after inspection. False trip due to oil topping up.',
      },
    ];

    seeds.forEach((seed, i) => {
      const t = transformers[i % transformers.length];
      const raisedAt = new Date(Date.now() - (seeds.length - i) * 3600000 * 4).toISOString();
      DB.insert('alarmEvents', {
        transformerId:    t.id,
        alarmType:        seed.alarmType,
        severity:         seed.severity,
        value:            seed.value,
        threshold:        seed.threshold,
        unit:             seed.unit,
        message:          seed.message,
        status:           seed.status,
        raisedAt,
        acknowledgedById: null,
        acknowledgedAt:   seed.acknowledgedAt || null,
        resolvedAt:       seed.resolvedAt     || null,
        notes:            seed.notes          || null,
      });
    });
  }

  /* ── Inject bell-pulse CSS (once) ───────────────────────────────────── */
  function _injectBellCss() {
    if (document.getElementById('alarm-bell-css')) return;
    const style = document.createElement('style');
    style.id = 'alarm-bell-css';
    style.textContent = `
      @keyframes bell-pulse {
        0%   { transform: rotate(0deg);   opacity: 1;    }
        10%  { transform: rotate(15deg);  }
        20%  { transform: rotate(-12deg); }
        30%  { transform: rotate(10deg);  }
        40%  { transform: rotate(-8deg);  }
        50%  { transform: rotate(6deg);   }
        60%  { transform: rotate(0deg);   opacity: 1;    }
        80%  { opacity: .45; }
        100% { transform: rotate(0deg);   opacity: 1;    }
      }
      .alarm-bell-pulse {
        display: inline-block;
        animation: bell-pulse 1.8s ease-in-out infinite;
        transform-origin: 50% 0%;
        font-size: 1.4rem;
        margin-right: .35rem;
        color: #ef4444;
        filter: drop-shadow(0 0 4px rgba(239,68,68,.6));
      }
      .alarm-bell-idle {
        display: inline-block;
        font-size: 1.4rem;
        margin-right: .35rem;
        color: var(--color-text-muted);
        opacity: .5;
      }
    `;
    document.head.appendChild(style);
  }

  /* ── Stats bar HTML ──────────────────────────────────────────────────── */
  function _statsBar(transformerId) {
    const all        = _eventsFor(transformerId);
    const active     = all.filter(e => e.status === 'ACTIVE');
    const criticals  = active.filter(e => e.severity === 'CRITICAL');
    const acked      = all.filter(e => e.status === 'ACKNOWLEDGED');
    const hasCrit    = criticals.length > 0;

    return `
      <div class="csp-style-1570d78728">
        <div class="card csp-style-40e54f21ed">
          <span class="${hasCrit ? 'alarm-bell-pulse' : 'alarm-bell-idle'}">&#x1F514;</span>
          <div>
            <div data-csp-style="font-size:1.625rem; font-weight:800; line-height:1;
                        color:${hasCrit ? '#ef4444' : active.length ? '#f59e0b' : 'var(--color-text)'};">
              ${active.length}
            </div>
            <div class="csp-style-6958f7ebb6">Active Alarms</div>
          </div>
        </div>
        <div class="card csp-style-40e54f21ed">
          <span class="csp-style-362aad8a6f">&#x26A0;</span>
          <div>
            <div data-csp-style="font-size:1.625rem; font-weight:800; line-height:1;
                        color:${criticals.length > 0 ? '#ef4444' : 'var(--color-text)'};">
              ${criticals.length}
            </div>
            <div class="csp-style-6958f7ebb6">Critical</div>
          </div>
        </div>
        <div class="card csp-style-40e54f21ed">
          <span class="csp-style-362aad8a6f">&#x2713;</span>
          <div>
            <div class="csp-style-eb14210c60">${acked.length}</div>
            <div class="csp-style-6958f7ebb6">Acknowledged</div>
          </div>
        </div>
        <div class="card csp-style-40e54f21ed">
          <span class="csp-style-362aad8a6f">&#x1F4CA;</span>
          <div>
            <div class="csp-style-eb14210c60">${all.length}</div>
            <div class="csp-style-6958f7ebb6">Total Events</div>
          </div>
        </div>
      </div>`;
  }

  /* ── Tab button HTML ─────────────────────────────────────────────────── */
  function _tabBtn(tab, labelHtml, transformerId) {
    const active = _currentTab === tab;
    return `<button
      data-csp-style="padding:.5rem 1.125rem; font-size:.875rem;
             font-weight:${active ? '600' : '500'};
             background: none; border: none; cursor: pointer;
             border-bottom: ${active ? '2px solid var(--color-primary)' : '2px solid transparent'};
             color: ${active ? 'var(--color-primary)' : 'var(--color-text-muted)'};
             margin-bottom: -2px;"
      data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.switchTab('${tab}','${transformerId}')`}"
    >${labelHtml}</button>`;
  }

  /* ════════════════════════════════════════════════════════════════════════
     RENDER ENTRY POINTS
  ════════════════════════════════════════════════════════════════════════ */

  function render(transformerId) {
    _injectBellCss();

    if (transformerId) {
      _currentTab  = 'active';
      _historyPage = 1;
      _renderForTransformer(transformerId);
    } else {
      _renderFleetOverview();
    }
  }

  /* ── Fleet overview ──────────────────────────────────────────────────── */
  function _renderFleetOverview() {
    setBreadcrumb([{ label: 'Alarm Manager' }]);
    const transformers = Transformers.all();

    if (transformers.length === 0) {
      renderMain(`
        <div class="page-header">
          <div>
            <h2 class="page-title">Alarm Manager</h2>
            <p class="page-sub">Alarm threshold configuration and event management</p>
          </div>
        </div>
        <div class="empty-state"><p>No transformers found.</p></div>
      `);
      return;
    }

    const allActive = DB.all('alarmEvents').filter(e => e.status === 'ACTIVE');
    const hasCrit   = allActive.some(e => e.severity === 'CRITICAL');

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title csp-style-cc3b1e5cc1">
            <span class="${hasCrit ? 'alarm-bell-pulse' : 'alarm-bell-idle'}">&#x1F514;</span>
            Alarm Manager
          </h2>
          <p class="page-sub">Fleet-wide alarm events and configuration</p>
        </div>
      </div>

      ${_statsBar(null)}

      <div class="card csp-style-2163497481">
        <table class="data-table">
          <thead>
            <tr>
              <th>Transformer</th>
              <th>Project / Substation</th>
              <th class="csp-style-dac4fe6c9b">Active</th>
              <th class="csp-style-dac4fe6c9b">Acked</th>
              <th>Worst Severity</th>
              <th>Last Raised</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${transformers.map(t => {
              const proj    = t.projectId ? Projects.find(t.projectId) : null;
              const sub     = proj ? proj.substationName : '—';
              const active  = _activeFor(t.id);
              const acked   = _eventsFor(t.id).filter(e => e.status === 'ACKNOWLEDGED');
              const recent  = _eventsFor(t.id)[0] || null;
              const hasCritT = active.some(e => e.severity === 'CRITICAL');
              const hasWarnT = active.some(e => e.severity === 'WARNING');
              const worstSev = hasCritT ? 'CRITICAL' : hasWarnT ? 'WARNING' : null;

              return `<tr>
                <td>
                  <div class="csp-style-8ae9cd037f"
                       data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.render('${t.id}')`}">
                    ${t.tagNumber}
                  </div>
                  <div
                       class="font-mono csp-style-bb05161593">${t.serialNumber}</div>
                </td>
                <td class="csp-style-9d56aaf28c">
                  ${sub}${proj ? ` <span class="csp-style-7330f2a294">· ${proj.projectCode}</span>` : ''}
                </td>
                <td class="csp-style-dac4fe6c9b">
                  ${active.length > 0
                    ? `<span class="badge badge-danger">${active.length}</span>`
                    : `<span class="csp-style-e5242a0e2c">0</span>`}
                </td>
                <td class="csp-style-dac4fe6c9b">
                  ${acked.length > 0
                    ? `<span class="badge badge-warning">${acked.length}</span>`
                    : `<span class="csp-style-e5242a0e2c">0</span>`}
                </td>
                <td>
                  ${worstSev
                    ? `<span class="badge ${SEV_BADGE[worstSev]}">${worstSev}</span>`
                    : `<span class="csp-style-e5242a0e2c">—</span>`}
                </td>
                <td class="csp-style-f6909f80c2">
                  ${recent ? fmtDateTime(recent.raisedAt) : `<span class="csp-style-e5242a0e2c">—</span>`}
                </td>
                <td>
                  <button class="btn btn-sm btn-outline"
                          data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.render('${t.id}')`}">View</button>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `);
  }

  /* ── Per-transformer tabbed view ─────────────────────────────────────── */
  function _renderForTransformer(transformerId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); _renderFleetOverview(); return; }

    const proj   = t.projectId ? Projects.find(t.projectId) : null;
    const active = _activeFor(transformerId);

    setBreadcrumb([
      { label: 'Alarm Manager', href: '/alarmmanager' },
      { label: t.tagNumber },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Alarms — ${t.tagNumber}</h2>
          <p class="page-sub">
            ${t.serialNumber} · ${t.mvaRating} MVA${proj ? ` · ${proj.substationName}` : ''}
          </p>
        </div>
        <div class="csp-style-cd2bb5f98c">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.render()`}">
            &#8592; Fleet View
          </button>
          <button class="btn btn-outline"
                  data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.openConfigModal('${transformerId}')`}">
            + Add Config
          </button>
          ${active.length > 0 ? `
            <button class="btn btn-danger"
                    data-csp-onclick="${sealDelegatedAction`ViewAlarmManager._promptAckAll('${transformerId}')`}">
              Acknowledge All (${active.length})
            </button>` : ''}
        </div>
      </div>

      ${_statsBar(transformerId)}

      <!-- Tabs -->
      <div class="csp-style-e8f4f0c352">
        ${_tabBtn('active',
          `Active Alarms${active.length > 0
            ? ` <span class="badge badge-danger csp-style-68967240ab">${active.length}</span>`
            : ''}`,
          transformerId)}
        ${_tabBtn('history', 'Alarm History', transformerId)}
        ${_tabBtn('config',  'Alarm Config',  transformerId)}
      </div>

      <div id="alarm-tab-content">
        ${_renderTab(_currentTab, transformerId)}
      </div>
    `);
  }

  /* ── Tab switcher (public) ───────────────────────────────────────────── */
  function switchTab(tab, transformerId) {
    _currentTab  = tab;
    _historyPage = 1;
    _renderForTransformer(transformerId);
  }

  /* ── Tab content dispatcher ──────────────────────────────────────────── */
  function _renderTab(tab, transformerId) {
    if (tab === 'active')  return _renderActiveTab(transformerId);
    if (tab === 'history') return _renderHistoryTab(transformerId);
    if (tab === 'config')  return _renderConfigTab(transformerId);
    return '';
  }

  /* ════════════════════════════════════════════════════════════════════════
     TAB: ACTIVE ALARMS
  ════════════════════════════════════════════════════════════════════════ */

  function _renderActiveTab(transformerId) {
    const alarms = _activeFor(transformerId);

    if (alarms.length === 0) {
      return `<div class="empty-state">
        <p>No active alarms for this transformer.</p>
        <p class="csp-style-0f2339615b">
          All alarms are acknowledged or resolved, or no thresholds have been breached.
        </p>
      </div>`;
    }

    return alarms.map(e => {
      const meta     = ALARM_META[e.alarmType] || { label: e.alarmType, icon: '&#x26A0;', unit: '' };
      const border   = SEV_BORDER[e.severity]  || '#888';
      const bg       = SEV_BG[e.severity]      || 'var(--color-bg-alt)';
      const unit     = e.unit !== undefined ? e.unit : (meta.unit || '');

      return `
        <div data-csp-style="border-left:4px solid ${border}; border-radius:6px;
                    background:${bg}; padding:1rem; margin-bottom:.75rem;">
          <div class="csp-style-13ce9e87cc">
            <div class="csp-style-f3053798ea">
              <span class="csp-style-da71aab0cc">${meta.icon}</span>
              <strong>${meta.label}</strong>
              <span class="badge ${SEV_BADGE[e.severity] || 'badge-outline'} csp-style-68967240ab">
                ${e.severity}
              </span>
              ${STATUS_BADGE.ACTIVE}
            </div>
            <span class="csp-style-015d2ef4e1">
              ${fmtDateTime(e.raisedAt)}
            </span>
          </div>

          ${e.message ? `
            <div class="csp-style-9befa72077">
              ${e.message}
            </div>` : ''}

          ${(e.value !== null && e.value !== undefined && e.threshold) ? `
            <div class="csp-style-1f61c8cdaf">
              Measured: <strong data-csp-style="color:${border};">${e.value}${unit ? ' ' + unit : ''}</strong>
              — Threshold: <strong>${e.threshold}${unit ? ' ' + unit : ''}</strong>
            </div>` : ''}

          <div class="csp-style-31ccb66493">
            <input class="csp-style-c95dfba992" type="text"
                   id="ack-note-${e.id}"
                   placeholder="Acknowledgement note (optional)"
                  />
            <button class="btn btn-sm btn-primary"
                    data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.acknowledge('${e.id}')`}">
              &#10003; Acknowledge
            </button>
            <button class="btn btn-sm btn-outline"
                    data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.resolve('${e.id}')`}">
              &#10003;&#10003; Resolve
            </button>
          </div>
        </div>`;
    }).join('');
  }

  /* ════════════════════════════════════════════════════════════════════════
     TAB: ALARM HISTORY
  ════════════════════════════════════════════════════════════════════════ */

  function _renderHistoryTab(transformerId) {
    const all    = _eventsFor(transformerId);
    const closed = all.filter(e => e.status === 'ACKNOWLEDGED' || e.status === 'RESOLVED');

    if (closed.length === 0) {
      return `<div class="empty-state"><p>No historical alarm events yet.</p></div>`;
    }

    const totalPages = Math.max(1, Math.ceil(closed.length / PAGE_SIZE));
    _historyPage     = Math.min(_historyPage, totalPages);
    const offset     = (_historyPage - 1) * PAGE_SIZE;
    const page       = closed.slice(offset, offset + PAGE_SIZE);

    const pager = totalPages > 1 ? `
      <div class="csp-style-fa1c3d5852">
        <button class="btn btn-sm btn-outline"
                ${_historyPage <= 1 ? 'disabled' : ''}
                data-csp-onclick="${sealDelegatedAction`ViewAlarmManager._histPage('${transformerId}', ${_historyPage - 1})`}">
          &larr; Prev
        </button>
        <span class="csp-style-0912494fd9">
          Page ${_historyPage} of ${totalPages}
        </span>
        <button class="btn btn-sm btn-outline"
                ${_historyPage >= totalPages ? 'disabled' : ''}
                data-csp-onclick="${sealDelegatedAction`ViewAlarmManager._histPage('${transformerId}', ${_historyPage + 1})`}">
          Next &rarr;
        </button>
      </div>` : '';

    return `
      <div class="card csp-style-2163497481">
        <table class="data-table">
          <thead>
            <tr>
              <th>Alarm Type</th>
              <th>Severity</th>
              <th>Status</th>
              <th>Value / Threshold</th>
              <th>Raised</th>
              <th>Acknowledged</th>
              <th>Resolved</th>
              <th>Notes</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${page.map(e => {
              const meta = ALARM_META[e.alarmType] || { label: e.alarmType, icon: '&#x26A0;', unit: '' };
              const unit = e.unit !== undefined ? e.unit : (meta.unit || '');

              return `<tr>
                <td>
                  <span class="csp-style-32ea9d3d42">${meta.icon}</span>
                  <span class="csp-style-1374140f75">${meta.label}</span>
                </td>
                <td>
                  <span class="badge ${SEV_BADGE[e.severity] || 'badge-outline'}">${e.severity}</span>
                </td>
                <td>${STATUS_BADGE[e.status] || e.status}</td>
                <td class="csp-style-f6909f80c2">
                  ${e.value !== null && e.value !== undefined
                    ? `<strong>${e.value}</strong>${unit ? ' ' + unit : ''} / ${e.threshold}${unit ? ' ' + unit : ''}`
                    : '<span class="csp-style-e5242a0e2c">—</span>'}
                </td>
                <td class="csp-style-f6909f80c2">${fmtDateTime(e.raisedAt)}</td>
                <td class="csp-style-f6909f80c2">
                  ${e.acknowledgedAt ? fmtDateTime(e.acknowledgedAt) : '<span class="csp-style-e5242a0e2c">—</span>'}
                </td>
                <td class="csp-style-f6909f80c2">
                  ${e.resolvedAt ? fmtDateTime(e.resolvedAt) : '<span class="csp-style-e5242a0e2c">—</span>'}
                </td>
                <td class="csp-style-8b3d542418">
                  ${esc(e.notes || '—')}
                </td>
                <td>
                  ${e.status === 'ACKNOWLEDGED' ? `<button class="btn btn-sm btn-outline"
                          data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.resolve('${e.id}')`}">&#10003;&#10003; Resolve</button>` : ''}
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${pager}`;
  }

  /* ── History pager (public, called from inline onclick) ──────────────── */
  function _histPage(transformerId, page) {
    _historyPage = page;
    const el = document.getElementById('alarm-tab-content');
    if (el) el.innerHTML = _renderHistoryTab(transformerId);
  }

  /* ════════════════════════════════════════════════════════════════════════
     TAB: ALARM CONFIG
  ════════════════════════════════════════════════════════════════════════ */

  function _renderConfigTab(transformerId) {
    const configs  = _configsFor(transformerId);
    const canAdmin = Auth.can(['ADMIN']);

    return `
      <div class="csp-style-1069787e41">
        <button class="btn btn-sm btn-primary"
                data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.openConfigModal('${transformerId}')`}">
          + Add Config
        </button>
      </div>

      ${configs.length === 0
        ? `<div class="empty-state">
             <p>No alarm configurations for this transformer.</p>
             <button class="btn btn-primary csp-style-03e223056b"
                     data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.openConfigModal('${transformerId}')`}">
               + Add First Config
             </button>
           </div>`
        : `<div class="card csp-style-2163497481">
             <table class="data-table">
               <thead>
                 <tr>
                   <th>Alarm Type</th>
                   <th>Threshold</th>
                   <th>Unit</th>
                   <th>Default Severity</th>
                   <th>Notify Roles</th>
                   <th>Enabled</th>
                   <th>Actions</th>
                 </tr>
               </thead>
               <tbody>
                 ${configs.map(c => {
                   const meta = ALARM_META[c.alarmType] || { label: c.alarmType, icon: '&#x26A0;', severity: 'WARNING' };
                   return `<tr>
                     <td>
                       <span class="csp-style-32ea9d3d42">${meta.icon}</span>
                       <span class="csp-style-be39d6e21a">${meta.label}</span>
                     </td>
                     <td class="csp-style-0b87e9e0af">${c.threshold}</td>
                     <td class="csp-style-f6909f80c2">${esc(c.unit || '—')}</td>
                     <td>
                       <span class="badge ${SEV_BADGE[meta.severity] || 'badge-outline'}">
                         ${meta.severity}
                       </span>
                     </td>
                     <td class="csp-style-b8aeedb644">
                       ${(c.notifyRoles || []).length > 0
                         ? c.notifyRoles.join(', ')
                         : '<span class="csp-style-e5242a0e2c">—</span>'}
                     </td>
                     <td>
                       <label class="csp-style-8f3cc4dee8">
                         <input class="csp-style-63d058f849" type="checkbox"
                                ${c.isEnabled ? 'checked' : ''}
                                data-csp-onchange="${sealDelegatedAction`ViewAlarmManager.toggleConfig('${c.id}')`}"
                               />
                         <span class="csp-style-f6909f80c2">${c.isEnabled ? 'Active' : 'Paused'}</span>
                       </label>
                     </td>
                     <td>
                       <div class="csp-style-035123bf3e">
                         <button class="btn btn-sm btn-outline"
                                 data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.openConfigModal('${transformerId}','${c.id}')`}">
                           Edit
                         </button>
                         ${canAdmin ? `
                           <button class="btn btn-sm btn-danger"
                                   data-csp-onclick="${sealDelegatedAction`ViewAlarmManager.deleteConfig('${c.id}')`}">
                             Delete
                           </button>` : ''}
                       </div>
                     </td>
                   </tr>`;
                 }).join('')}
               </tbody>
             </table>
           </div>`}
    `;
  }

  /* ════════════════════════════════════════════════════════════════════════
     CONFIG MODAL
  ════════════════════════════════════════════════════════════════════════ */

  function openConfigModal(transformerId, configId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }

    const existing = configId ? DB.find('alarmConfigs', configId) : null;
    const v        = existing || {};
    const isEdit   = !!existing;
    const firstType = ALARM_TYPES[0];
    const firstMeta = ALARM_META[v.alarmType || firstType];

    const typeOptions = ALARM_TYPES.map(type => {
      const m = ALARM_META[type];
      return `<option value="${type}" ${(v.alarmType === type) ? 'selected' : ''}>
        ${m.icon} ${m.label}
      </option>`;
    }).join('');

    const roleOptions = ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'SAFETY_OFFICER'].map(role => `
      <label class="csp-style-352b3dd61b">
        <input class="csp-style-63d058f849" type="checkbox" value="${role}"
               ${(v.notifyRoles || []).includes(role) ? 'checked' : ''}
               name="notifyRole"/>
        ${role}
      </label>`).join('');

    Modal.open(
      `${isEdit ? 'Edit' : 'Add'} Alarm Config — ${t.tagNumber}`,
      `
        <form id="alarm-config-form" data-csp-onsubmit="${sealDelegatedAction`ViewAlarmManager._saveConfig(event,'${transformerId}',${configId || null})`}">
          <div class="form-group">
            <label for="ac-type" class="form-label">Alarm Type *</label>
            <select id="ac-type" name="alarmType" class="form-control" required
                    data-csp-onchange="${sealDelegatedAction`ViewAlarmManager._fillConfigDefaults()`}">
              ${typeOptions}
            </select>
          </div>

          <div class="csp-style-de52b21370">
            <div class="form-group">
              <label for="ac-threshold" class="form-label">Threshold *</label>
              <input id="ac-threshold" name="threshold" type="number" step="any"
                     class="form-control" required
                     value="${v.threshold !== undefined ? v.threshold : firstMeta.defaultThreshold}"
                     placeholder="${firstMeta.defaultThreshold}"/>
            </div>
            <div class="form-group">
              <label for="ac-unit" class="form-label">Unit</label>
              <input id="ac-unit" name="unit" class="form-control"
                     value="${v.unit !== undefined ? v.unit : firstMeta.unit}"
                     placeholder="e.g. °C, ppm"/>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Notify Roles</label>
            <div class="csp-style-aece62ae5d">
              ${roleOptions}
            </div>
          </div>

          <div class="form-group">
            <label class="csp-style-d8b5b8e4f8">
              <input class="csp-style-63d058f849" id="ac-enabled" type="checkbox"
                     ${v.isEnabled !== false ? 'checked' : ''}/>
              Enable this alarm config immediately
            </label>
          </div>

          <div class="csp-style-a515b617fa">
            <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
            <button type="submit" class="btn btn-primary">
              ${isEdit ? 'Save Changes' : 'Add Config'}
            </button>
          </div>
        </form>`,
      'lg'
    );
  }

  /* ── Fill config defaults when alarm type changes ────────────────────── */
  function _fillConfigDefaults() {
    const type = document.getElementById('ac-type')?.value;
    if (!type) return;
    const meta = ALARM_META[type];
    if (!meta) return;
    const tEl = document.getElementById('ac-threshold');
    const uEl = document.getElementById('ac-unit');
    if (tEl) tEl.value = meta.defaultThreshold;
    if (uEl) uEl.value = meta.unit;
  }

  /* ── Save config (add or edit) ───────────────────────────────────────── */
  function _saveConfig(event, transformerId, configId) {
    event.preventDefault();
    const u = Auth.currentUser();

    const alarmType = document.getElementById('ac-type')?.value;
    if (!alarmType) { toast('Select an alarm type', 'danger'); return; }

    const rawThreshold = document.getElementById('ac-threshold')?.value;
    const threshold = Number(rawThreshold);
    if (rawThreshold == null || rawThreshold === '' || !Number.isFinite(threshold) || threshold < 0 || !ALARM_META[alarmType]) {
      toast('Enter a valid non-negative threshold and alarm type', 'danger'); return;
    }
    const unit        = (document.getElementById('ac-unit')?.value || '').trim();
    const isEnabled   = document.getElementById('ac-enabled')?.checked !== false;
    const notifyRoles = Array.from(
      document.querySelectorAll('input[name="notifyRole"]:checked')
    ).map(el => el.value);

    const ts = now();

    if (configId) {
      const prev = DB.find('alarmConfigs', configId);
      if (!prev) { toast('Config not found', 'danger'); return; }
      const patch = { alarmType, threshold, unit, isEnabled, notifyRoles, updatedAt: ts };
      DB.update('alarmConfigs', configId, patch);
      DB.audit(u.id, 'AlarmConfig', configId, 'UPDATE', prev, { ...prev, ...patch });
      toast('Alarm config updated', 'success');
    } else {
      const rec = DB.insert('alarmConfigs', {
        transformerId, alarmType, threshold, unit, isEnabled, notifyRoles,
        createdAt: ts, updatedAt: ts,
      });
      DB.audit(u.id, 'AlarmConfig', rec.id, 'CREATE', null, rec);
      toast('Alarm config added', 'success');
    }

    Modal.close();
    _currentTab = 'config';
    _renderForTransformer(transformerId);
  }

  /* ── Toggle config enabled ───────────────────────────────────────────── */
  function toggleConfig(configId) {
    const c = DB.find('alarmConfigs', configId);
    if (!c) { toast('Config not found', 'danger'); return; }
    const u       = Auth.currentUser();
    const prev    = { ...c };
    const updated = DB.update('alarmConfigs', configId, { isEnabled: !c.isEnabled });
    DB.audit(u.id, 'AlarmConfig', configId, 'TOGGLE', prev, updated);
    toast(updated.isEnabled ? 'Alarm config enabled' : 'Alarm config paused', 'success');
    _currentTab = 'config';
    _renderForTransformer(c.transformerId);
  }

  /* ── Delete config ───────────────────────────────────────────────────── */
  function deleteConfig(configId) {
    if (!Auth.can(['ADMIN'])) { toast('Only admins can delete alarm configs', 'danger'); return; }
    const c = DB.find('alarmConfigs', configId);
    if (!c) { toast('Config not found', 'danger'); return; }
    const meta = ALARM_META[c.alarmType] || { label: c.alarmType };
    Modal.confirmDanger('Delete Alarm Config', `Delete "${meta.label}" alarm config? This cannot be undone.`, () => {
      const u = Auth.currentUser();
      DB.audit(u.id, 'AlarmConfig', configId, 'DELETE', c, null);
      DB.delete('alarmConfigs', configId);
      toast('Alarm config deleted', 'success');
      _currentTab = 'config';
      _renderForTransformer(c.transformerId);
    });
  }

  /* ════════════════════════════════════════════════════════════════════════
     ACKNOWLEDGE / RESOLVE
  ════════════════════════════════════════════════════════════════════════ */

  function acknowledge(eventId) {
    const e = DB.find('alarmEvents', eventId);
    if (!e) { toast('Alarm event not found', 'danger'); return; }
    if (e.status !== 'ACTIVE') { toast('Alarm is not active', 'danger'); return; }

    const note = (document.getElementById(`ack-note-${eventId}`)?.value || '').trim() || null;
    const u    = Auth.currentUser();
    const ts   = now();
    const prev = { ...e };

    const updated = DB.update('alarmEvents', eventId, {
      status:           'ACKNOWLEDGED',
      acknowledgedById: u.id,
      acknowledgedAt:   ts,
      notes:            note,
    });

    DB.audit(u.id, 'AlarmEvent', eventId, 'ACKNOWLEDGE', prev, updated);
    toast('Alarm acknowledged', 'success');
    _renderForTransformer(e.transformerId);
  }

  function resolve(eventId) {
    const e = DB.find('alarmEvents', eventId);
    if (!e) { toast('Alarm event not found', 'danger'); return; }
    if (e.status === 'RESOLVED') { toast('Alarm already resolved', 'danger'); return; }

    const note = (document.getElementById(`ack-note-${eventId}`)?.value || '').trim() || null;
    const u    = Auth.currentUser();
    const ts   = now();
    const prev = { ...e };

    const updated = DB.update('alarmEvents', eventId, {
      status:           'RESOLVED',
      acknowledgedById: e.acknowledgedById || u.id,
      acknowledgedAt:   e.acknowledgedAt   || ts,
      resolvedAt:       ts,
      notes:            note || e.notes,
    });

    DB.audit(u.id, 'AlarmEvent', eventId, 'RESOLVE', prev, updated);
    toast('Alarm resolved', 'success');
    _renderForTransformer(e.transformerId);
  }

  /* ── Bulk acknowledge — prompt modal ─────────────────────────────────── */
  function _promptAckAll(transformerId) {
    const active = _activeFor(transformerId);
    if (active.length === 0) { toast('No active alarms to acknowledge', 'danger'); return; }

    Modal.open('Acknowledge All Active Alarms', `
      <p class="csp-style-6a9f11570f">
        Acknowledging <strong>${active.length}</strong>
        active alarm${active.length !== 1 ? 's' : ''}.
        Add an optional note:
      </p>
      <div class="form-group">
        <label for="ack-all-note" class="form-label">Note (optional)</label>
        <textarea id="ack-all-note" class="form-control" rows="3"
                  placeholder="Reason for bulk acknowledgement…"></textarea>
      </div>
      <div class="csp-style-a515b617fa">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger"
                data-csp-onclick="${sealDelegatedAction`ViewAlarmManager._doAckAll('${transformerId}')`}">
          Acknowledge All
        </button>
      </div>
    `);
  }

  function _doAckAll(transformerId) {
    const note   = (document.getElementById('ack-all-note')?.value || '').trim() || null;
    const u      = Auth.currentUser();
    const ts     = now();
    const active = _activeFor(transformerId);

    active.forEach(e => {
      const prev    = { ...e };
      const updated = DB.update('alarmEvents', e.id, {
        status:           'ACKNOWLEDGED',
        acknowledgedById: u.id,
        acknowledgedAt:   ts,
        notes:            note,
      });
      DB.audit(u.id, 'AlarmEvent', e.id, 'ACKNOWLEDGE', prev, updated);
    });

    Modal.close();
    toast(`${active.length} alarm${active.length !== 1 ? 's' : ''} acknowledged`, 'success');
    _renderForTransformer(transformerId);
  }

  /* ── Public API ──────────────────────────────────────────────────────── */
  return {
    render,
    switchTab,
    acknowledge,
    resolve,
    openConfigModal,
    deleteConfig,
    toggleConfig,
    seedDemoAlarms,
    // internal helpers exposed for inline onclick
    _fillConfigDefaults,
    _saveConfig,
    _doAckAll,
    _promptAckAll,
    _histPage,
  };
})();
