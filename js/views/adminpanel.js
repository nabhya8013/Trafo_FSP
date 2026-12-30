/**
 * adminpanel.js — Complete Admin Panel for TransformerFSP
 *
 * Tabs:
 *  1. Sidebar Manager   — enable/disable sections & items, drag-free reorder via ↑↓ buttons
 *  2. Feature Flags     — boolean toggles + numeric thresholds
 *  3. Module Access     — per-module role override table
 *  4. System Settings   — app name, subtitle, theme accent
 *  5. Data Management   — export, import, selective wipe, factory reset
 *  6. Step Sequence     — lock each lifecycle step until the previous one is complete
 */

const ViewAdminPanel = globalThis.ViewAdminPanel = (() => {

  /* ── Helpers ─────────────────────────────────────────────────────────── */
  const ROLE_LABELS = {
    ADMIN: 'Admin', SERVICE_MANAGER: 'Svc Mgr', PLANT_HEAD: 'Plant Head',
    MANUFACTURER_ENGINEER: 'Mfr Eng', QA_INSPECTOR: 'QA Insp',
    CUSTOMER_REP: 'Cust Rep', THIRD_PARTY_INSPECTOR: '3rd Party',
    SAFETY_OFFICER: 'Safety Off', VIEWER: 'Viewer',
  };
  const ALL_ROLES = Object.keys(ROLE_LABELS);

  const TRANSACTIONAL_TABLES = [
    'workOrders','testRecords','dgaReadings','incidents','defects','oilLog',
    'permitsToWork','lotoRecords','riskAssessments','hotWorkPermits','toolboxTalks',
    'shiftHandovers','dailyReports','visitRecords','attendanceRecords','punchListItems',
    'signatures','auditTrail','actionQueue','notifications','calibrationRecords',
    'weatherLogs','alarmEvents','complaints','tankChecks','foundationChecks',
    'chargingClearances','postChargingChecks','tandpItems','deviations',
    'receiptInspections','vacuumLogs','preCommTests','commissioningChecklists',
    'postCommLogs','tpReadinessChecks','erectionDeviceChecks','transportationLogs',
    'bushingTests','pdTests','dielectricTests','factoryDispatchData',
  ];

  /* ── State ───────────────────────────────────────────────────────────── */
  let _tab = 'sidebar';
  let _sidebarRows = null; // working copy during sidebar editor session

  /* ── Tab definitions ─────────────────────────────────────────────────── */
  const TABS = [
    { id: 'sidebar',   label: '⚙ Sidebar Manager'  },
    { id: 'features',  label: '🚦 Feature Flags'    },
    { id: 'access',    label: '🔐 Module Access'     },
    { id: 'useraccess',label: '👤 User Access'       },
    { id: 'steps',     label: '🔗 Step Sequence'     },
    { id: 'system',    label: '🏷 System Settings'   },
    { id: 'data',      label: '💾 Data Management'   },
  ];

  /* ═══════════════════════════════════════════════════════════════════════
     RENDER ENTRY
  ═══════════════════════════════════════════════════════════════════════ */
  function render(tab) {
    if (tab) _tab = tab;
    setBreadcrumb([{ label: 'Admin Panel' }]);
    renderMain(`
      <div class="csp-style-0f8d0d57b6">
        <div class="page-header csp-style-3ffdc92604">
          <div>
            <h1 class="csp-style-f24e12682f">Admin Panel</h1>
            <p class="csp-style-a9f78e5388">
              Platform-wide configuration — changes take effect immediately
            </p>
          </div>
        </div>

        <!-- Tab bar -->
        <div class="csp-style-fa4787529b">
          ${TABS.map(t => `
            <button data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.switchTab('${t.id}')`}"
              data-csp-style="padding:.6rem 1.1rem;border:none;background:none;cursor:pointer;font-size:.875rem;
                     font-weight:600;white-space:nowrap;border-bottom:3px solid transparent;margin-bottom:-2px;
                     color:${_tab === t.id ? 'var(--indigo-600)' : 'var(--slate-500)'};
                     border-bottom-color:${_tab === t.id ? 'var(--indigo-600)' : 'transparent'};
                     transition:color .15s,border-color .15s">
              ${t.label}
            </button>`).join('')}
        </div>

        <!-- Tab content -->
        <div id="ap-content">
          ${renderTab(_tab)}
        </div>
      </div>
    `);
    if (_tab === 'data') loadParked();
  }

  function switchTab(id) {
    _tab = id;
    _sidebarRows = null; // reset working copy
    render(id);
  }

  function renderTab(id) {
    switch (id) {
      case 'sidebar':  return renderSidebarTab();
      case 'features': return renderFeaturesTab();
      case 'access':   return renderAccessTab();
      case 'useraccess': return renderUserAccessTab();
      case 'steps':    return renderStepsTab();
      case 'system':   return renderSystemTab();
      case 'data':     return renderDataTab();
      default:         return '';
    }
  }

  /* ═══════════════════════════════════════════════════════════════════════
     TAB 1 — SIDEBAR MANAGER
  ═══════════════════════════════════════════════════════════════════════ */
  function getSidebarRows() {
    if (_sidebarRows) return _sidebarRows;
    const cfg  = AdminSettings.get();
    const sc   = cfg.sidebarConfig || {};
    const base = getSidebarBaseItems();

    _sidebarRows = base.map((item, idx) => {
      const id   = item.section || item.href;
      const ov   = sc[id] || {};
      return {
        id,
        item,
        isSection: !!item.section,
        enabled:   ov.enabled !== false,
        order:     ov.order !== undefined ? ov.order : idx * 10,
      };
    });
    _sidebarRows.sort((a, b) => a.order - b.order);
    return _sidebarRows;
  }

  function renderSidebarTab() {
    const rows = getSidebarRows();
    const rowsHtml = rows.map((r, i) => {
      const isFirst = i === 0;
      const isLast  = i === rows.length - 1;
      const rowBg   = r.isSection ? 'var(--indigo-50)' : 'var(--white,#fff)';
      const rowBorder = r.isSection ? '2px solid var(--indigo-200)' : '1px solid var(--slate-100)';

      return `
        <tr data-csp-style="background:${rowBg};border-bottom:${rowBorder}" id="sbrow-${CSS.escape(r.id)}">
          <td class="csp-style-0f99a60b45">
            ${r.isSection
              ? `<span class="csp-style-951b72dbdd">📂</span>`
              : `<label class="toggle-wrap" title="${r.enabled ? 'Disable' : 'Enable'}">
                  <input class="csp-style-6b99de8b69" type="checkbox" ${r.enabled ? 'checked' : ''}
                    data-csp-onchange="${sealDelegatedAction`ViewAdminPanel.sbToggle('${r.id}', this.checked)`}"
                   >
                  <span class="toggle-pill${r.enabled ? ' on' : ''}"></span>
                </label>`}
          </td>
          <td data-csp-style="padding:.5rem .75rem;font-weight:${r.isSection ? '700' : '400'};
                     color:${r.isSection ? 'var(--indigo-700)' : (r.enabled ? 'var(--slate-700)' : 'var(--slate-400)')};
                     font-size:${r.isSection ? '.8rem' : '.875rem'};
                     text-transform:${r.isSection ? 'uppercase' : 'none'};
                     letter-spacing:${r.isSection ? '.05em' : '0'}">
            ${r.isSection
              ? `<span class="csp-style-42e4e7d18d">§</span>${r.item.section}`
              : `<span class="csp-style-30f4859f2a">${r.item.icon}</span>${r.item.label}`}
          </td>
          <td class="csp-style-8bf2887b6d">
            ${r.item.href || ''}
          </td>
          <td class="csp-style-ce835219ab">
            <button class="btn btn-ghost csp-style-efe003d165"
              data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.sbMove('${r.id}', -1)`}" ${isFirst ? 'disabled' : ''} title="Move up">▲</button>
            <button class="btn btn-ghost csp-style-efe003d165"
              data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.sbMove('${r.id}', 1)`}"  ${isLast  ? 'disabled' : ''} title="Move down">▼</button>
            ${!r.isSection ? `
              <button class="btn ${r.enabled ? 'btn-secondary' : 'btn-primary'} csp-style-9b3943466f"
                data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.sbToggle('${r.id}', ${!r.enabled})`}">
                ${r.enabled ? 'Disable' : 'Enable'}
              </button>` : ''}
          </td>
        </tr>`;
    }).join('');

    return `
      <div class="csp-style-70c54dae2e">
        <p class="csp-style-a02c29f31e">
          Reorder or disable sidebar sections and individual items.
          Changes apply to all users on this device after saving.
        </p>
        <div class="csp-style-80cb878caf">
          <button class="btn btn-ghost" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.sbReset()`}">Reset Defaults</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.sbSave()`}">Save Sidebar</button>
        </div>
      </div>

      <div class="table-wrap">
        <table class="csp-style-a55f31db10">
          <thead>
            <tr class="csp-style-793bb18a02">
              <th class="csp-style-016fa71595">On</th>
              <th class="csp-style-f625f6c356">Label</th>
              <th class="csp-style-f625f6c356">Route</th>
              <th class="csp-style-6c469c1c97">Actions</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>

      <style>
        .toggle-pill { display:inline-block;width:32px;height:18px;border-radius:9px;background:var(--slate-300);position:relative;cursor:pointer;transition:background .2s }
        .toggle-pill.on { background:var(--indigo-500) }
        .toggle-pill::after { content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .2s }
        .toggle-pill.on::after { left:16px }
        .toggle-wrap { display:inline-flex;align-items:center }
      </style>`;
  }

  function sbToggle(id, enabled) {
    const rows = getSidebarRows();
    const r = rows.find(x => x.id === id);
    if (r) r.enabled = enabled;
    document.getElementById('ap-content').innerHTML = renderTab('sidebar');
  }

  function sbMove(id, dir) {
    const rows = getSidebarRows();
    const idx  = rows.findIndex(r => r.id === id);
    const swap = idx + dir;
    if (swap < 0 || swap >= rows.length) return;
    // Swap order values
    const tmp       = rows[idx].order;
    rows[idx].order = rows[swap].order;
    rows[swap].order = tmp;
    rows.sort((a, b) => a.order - b.order);
    document.getElementById('ap-content').innerHTML = renderTab('sidebar');
  }

  function sbSave() {
    const rows = getSidebarRows();
    const sidebarConfig = {};
    rows.forEach(r => {
      sidebarConfig[r.id] = { enabled: r.enabled, order: r.order };
    });
    AdminSettings.save({ sidebarConfig });
    App.renderSidebar();
    toast('Sidebar configuration saved', 'success');
  }

  function sbReset() {
    _sidebarRows = null;
    // Set to null (not delete) so Object.assign in save() properly clears the key
    AdminSettings.save({ sidebarConfig: null });
    App.renderSidebar();
    document.getElementById('ap-content').innerHTML = renderTab('sidebar');
    toast('Sidebar reset to defaults', 'success');
  }

  /* ═══════════════════════════════════════════════════════════════════════
     TAB 2 — FEATURE FLAGS
  ═══════════════════════════════════════════════════════════════════════ */
  const FEATURE_DEFS = [
    {
      group: 'Workflow Gates',
      flags: [
        { key: 'vacuumGateEnforcement', label: 'Vacuum Processing Gate',
          desc: 'Block charging clearance until vacuum processing record is complete' },
        { key: 'erectionLogGate', label: 'Erection Log Gate',
          desc: 'Require erection log sign-off before vacuum processing step' },
        { key: 'customerRepScoping', label: 'Customer Rep Scoping',
          desc: 'Limit CUSTOMER_REP users to viewing data for their assigned transformer only' },
      ],
    },
    {
      group: 'Dashboard Panels',
      flags: [
        { key: 'dashboardWarrantyPanel', label: 'Warranty Expiry Panel',
          desc: 'Show transformers with approaching warranty expiry on the dashboard' },
        { key: 'dashboardStoragePanel', label: 'Long Storage Alert Panel',
          desc: 'Show transformers in storage beyond the alert threshold on the dashboard' },
      ],
    },
    {
      group: 'Numeric Thresholds',
      flags: [
        { key: 'warrantyAlertDays', label: 'Warranty Alert (days)',
          desc: 'Days before warranty expiry to show on the dashboard panel', type: 'number', min: 1, max: 365, def: 90 },
        { key: 'longStorageDays', label: 'Long Storage Threshold (days)',
          desc: 'Days in storage after which a transformer appears on the storage alert panel', type: 'number', min: 1, max: 730, def: 90 },
      ],
    },
  ];

  function renderFeaturesTab() {
    const flags = AdminSettings.get().featureFlags || {};
    const DEFS  = AdminSettings.FEATURE_DEFAULTS;

    const groupsHtml = FEATURE_DEFS.map(g => `
      <div class="csp-style-561f378bf0">
        <h3 class="csp-style-037cb473fb">${g.group}</h3>
        <div class="csp-style-f512a73d10">
          ${g.flags.map(f => {
            const isNum = f.type === 'number';
            const val   = flags[f.key] !== undefined ? flags[f.key] : DEFS[f.key];
            return `
              <div class="csp-style-fd607e8d69">
                <div class="csp-style-59eddc679e">
                  <div class="csp-style-cb4e68ebee">${f.label}</div>
                  <div class="csp-style-af042dca9d">${f.desc}</div>
                </div>
                ${isNum ? `
                  <input class="csp-style-9f94ed2dc4" type="number" min="${f.min}" max="${f.max}"
                    value="${val}"
                    data-csp-onchange="${sealDelegatedAction`ViewAdminPanel.saveFeatureNum('${f.key}', this.value)`}"
                   >
                ` : `
                  <label class="toggle-wrap" title="${val ? 'Disable' : 'Enable'}">
                    <input class="csp-style-6b99de8b69" type="checkbox" ${val ? 'checked' : ''}
                      data-csp-onchange="${sealDelegatedAction`ViewAdminPanel.saveFeatureBool('${f.key}', this.checked)`}"
                     >
                    <span class="toggle-pill${val ? ' on' : ''}"></span>
                  </label>
                `}
              </div>`;
          }).join('')}
        </div>
      </div>`).join('');

    return `
      <style>
        .toggle-pill { display:inline-block;width:32px;height:18px;border-radius:9px;background:var(--slate-300);position:relative;cursor:pointer;transition:background .2s }
        .toggle-pill.on { background:var(--indigo-500) }
        .toggle-pill::after { content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .2s }
        .toggle-pill.on::after { left:16px }
        .toggle-wrap { display:inline-flex;align-items:center }
      </style>
      <p class="csp-style-841baaebc0">
        Feature flags are stored locally and affect all users on this device.
        Changes take effect immediately.
      </p>
      ${groupsHtml}`;
  }

  function saveFeatureBool(key, value) {
    const cfg   = AdminSettings.get();
    const flags = Object.assign({}, cfg.featureFlags || {});
    flags[key]  = value;
    AdminSettings.save({ featureFlags: flags });
    document.getElementById('ap-content').innerHTML = renderTab('features');
    toast(`${key} ${value ? 'enabled' : 'disabled'}`, 'success');
  }

  function saveFeatureNum(key, rawValue) {
    const def = FEATURE_DEFS.flatMap(g => g.flags).find(f => f.key === key);
    const num = String(rawValue).trim() === '' ? NaN : Number(rawValue);
    if (isNaN(num)) {
      document.getElementById('ap-content').innerHTML = renderTab('features');
      return;
    }
    const min   = def && def.min !== undefined ? def.min : -Infinity;
    const max   = def && def.max !== undefined ? def.max : Infinity;
    const val   = Math.min(max, Math.max(min, Math.round(num)));
    const cfg   = AdminSettings.get();
    const flags = Object.assign({}, cfg.featureFlags || {});
    flags[key]  = val;
    AdminSettings.save({ featureFlags: flags });
    document.getElementById('ap-content').innerHTML = renderTab('features');
    toast(`${key} set to ${val}`, 'success');
  }

  /* ═══════════════════════════════════════════════════════════════════════
     TAB — STEP SEQUENCE
     Optional rule: each lifecycle step unlocks only after the previous step is
     complete for that transformer. Engine: StepSequence (db.js), enforced in
     DB.insert. Force-unlocks are stored in AdminSettings.stepUnlocks.
  ═══════════════════════════════════════════════════════════════════════ */
  const STEP_STATE = {
    DONE:   { icon: '✓',  label: 'Complete',        bg: 'var(--green-100,#dcfce7)',  fg: 'var(--green-700,#15803d)',  bd: 'var(--green-300,#86efac)' },
    OPEN:   { icon: '→',  label: 'Open',            bg: 'var(--indigo-50,#eef2ff)',  fg: 'var(--indigo-700,#4338ca)', bd: 'var(--indigo-300,#a5b4fc)' },
    FORCED: { icon: '⚡', label: 'Force-unlocked',  bg: 'var(--amber-100,#fef3c7)',  fg: 'var(--amber-700,#b45309)',  bd: 'var(--amber-300,#fcd34d)' },
    LOCKED: { icon: '🔒', label: 'Locked',          bg: 'var(--slate-100,#f1f5f9)',  fg: 'var(--slate-500,#64748b)',  bd: 'var(--slate-200,#e2e8f0)' },
  };

  function renderStepsTab() {
    const on     = StepSequence.enabled();
    const stages = StepSequence.STAGES;
    const trans  = Transformers.all();
    const cfg    = AdminSettings.get();
    const forcedTotal = Object.values(cfg.stepUnlocks || {}).reduce((n, o) => n + Object.keys(o).length, 0);

    const orderList = stages.map((s, i) => `
      <li class="csp-style-51b6805710">
        <span class="csp-style-3d152aee48">${i + 1}</span>
        <span class="csp-style-87574fe39f">${esc(s.label)}</span>
        <span class="csp-style-83ee1d59b4">— complete when: ${esc(s.rule)}</span>
      </li>`).join('');

    const head = stages.map((s, i) =>
      `<th class="csp-style-98de69db2c" title="${esc(s.label)}">${i + 1}</th>`).join('');

    const body = trans.length === 0
      ? `<tr><td class="csp-style-d5c98630ca" colspan="${stages.length + 1}">No transformers yet.</td></tr>`
      : trans.map(t => {
          const cells = StepSequence.status(t.id).map(r => {
            const m = STEP_STATE[r.state];
            const tip = `${r.index + 1}. ${r.stage.label} — ${m.label}${r.override ? ' (' + r.override.reason + ')' : ''}`;
            const clickable = r.state === 'LOCKED' || r.forced;
            return `<td class="csp-style-5d8f6acab8">
              <button ${clickable ? `data-csp-onclick="${r.state === 'LOCKED' ? sealDelegatedAction`ViewAdminPanel.openForceUnlock('${t.id}','${r.stage.id}')` : sealDelegatedAction`ViewAdminPanel.relockStep('${t.id}','${r.stage.id}')`}"` : 'disabled'} title="${esc(tip)}" aria-label="${esc(tip)}"
                data-csp-style="width:2rem;height:1.8rem;border-radius:.35rem;border:1px solid ${m.bd};background:${m.bg};color:${m.fg};
                       font-size:.78rem;font-weight:700;cursor:${clickable ? 'pointer' : 'default'}">${m.icon}</button></td>`;
          }).join('');
          return `<tr class="csp-style-45c0fbaa42">
            <td class="csp-style-03b7ad8235">${esc(t.tagNumber || t.id)}</td>${cells}</tr>`;
        }).join('');

    const legend = Object.values(STEP_STATE).map(m =>
      `<span class="csp-style-de39dd575a">
        <span data-csp-style="display:inline-block;width:1.4rem;text-align:center;border-radius:.3rem;border:1px solid ${m.bd};background:${m.bg};color:${m.fg};font-weight:700">${m.icon}</span>${m.label}</span>`).join('');

    return `
      <style>
        .toggle-pill { display:inline-block;width:32px;height:18px;border-radius:9px;background:var(--slate-300);position:relative;cursor:pointer;transition:background .2s }
        .toggle-pill.on { background:var(--indigo-500) }
        .toggle-pill::after { content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .2s }
        .toggle-pill.on::after { left:16px }
        .toggle-wrap { display:inline-flex;align-items:center }
      </style>

      <div class="csp-style-e4887e3731">
        <div class="csp-style-59eddc679e">
          <div class="csp-style-af4bc26d9e">Sequential Step Lock</div>
          <div class="csp-style-af042dca9d">
            When ON, a transformer's next lifecycle step can only be recorded after the previous step is complete.
            Applies to new records only — existing data and editing are never blocked.
          </div>
        </div>
        <label class="toggle-wrap" title="${on ? 'Turn off' : 'Turn on'}">
          <input class="csp-style-6b99de8b69" type="checkbox" ${on ? 'checked' : ''} aria-label="Sequential Step Lock"
            data-csp-onchange="${sealDelegatedAction`ViewAdminPanel.saveStepLock(this.checked)`}">
          <span class="toggle-pill${on ? ' on' : ''}"></span>
        </label>
      </div>

      ${on ? '' : `<p class="csp-style-4bbee0d2a8">The lock is <strong>OFF</strong> — nothing is blocked. The table below shows where each transformer would stand if it were ON.</p>`}

      <h3 class="csp-style-567e7fc1a6">Transformer progress</h3>
      <p class="csp-style-9a4422f8c8">
        Column numbers match the step order below. Click a 🔒 cell to force-unlock that step for one transformer (reason required, audited);
        click ⚡ to lock it again. ${forcedTotal ? `<strong>${forcedTotal}</strong> step${forcedTotal > 1 ? 's' : ''} currently force-unlocked.` : ''}
      </p>
      <div class="csp-style-759fd7394a">${legend}</div>
      <div class="table-wrap csp-style-a7a7c0ba3b">
        <table class="csp-style-b12542a5f3">
          <thead><tr class="csp-style-793bb18a02">
            <th class="csp-style-6f614c7dc8">Transformer</th>${head}
          </tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>

      <h3 class="csp-style-e304efc82a">Step order &amp; completion rule</h3>
      <ol class="csp-style-99409a76b3">${orderList}</ol>`;
  }

  function saveStepLock(value) {
    const cfg   = AdminSettings.get();
    const flags = Object.assign({}, cfg.featureFlags || {});
    flags.sequentialStepLock = !!value;
    AdminSettings.save({ featureFlags: flags });
    try { DB.audit(Auth.currentUser()?.id, 'AdminSetting', 'sequentialStepLock', 'UPDATE', { enabled: !value }, { enabled: !!value }); } catch (e) {}
    document.getElementById('ap-content').innerHTML = renderTab('steps');
    toast(`Sequential Step Lock ${value ? 'enabled' : 'disabled'}`, 'success');
  }

  function openForceUnlock(tid, stageId) {
    const t = Transformers.find(tid);
    const i = StepSequence.STAGES.findIndex(s => s.id === stageId);
    if (!t || i < 1) return;
    const cur = StepSequence.STAGES[i], prev = StepSequence.STAGES[i - 1];
    Modal.open('Force-unlock step', `
      <div class="csp-style-45d2bbbf1c">
        <div class="alert alert-warning csp-style-248fd4434b"><div>
          <strong>${esc(t.tagNumber || t.id)}</strong>: “${esc(prev.label)}” is not complete, so
          “${esc(cur.label)}” is locked. Unlocking lets users record it anyway; the reason is written to the audit trail.
        </div></div>
        <div class="form-group">
          <label for="ap-su-reason">Reason <span class="csp-style-2cb6eb9ba8">*</span></label>
          <textarea class="csp-style-4ca2d10126" id="ap-su-reason" rows="3"
            placeholder="Why does this step need to proceed out of order?"></textarea>
        </div>
      </div>
      <div class="form-actions">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-warning" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.confirmForceUnlock('${tid}','${stageId}')`}">Force-unlock</button>
      </div>`, 'md');
  }

  function confirmForceUnlock(tid, stageId) {
    if (!Auth.can(['ADMIN'])) { toast('Permission denied', 'error'); return; }
    const reason = (document.getElementById('ap-su-reason')?.value || '').trim();
    if (!reason) { toast('A reason is required', 'error'); return; }
    const r = StepSequence.forceUnlock(tid, stageId, reason, Auth.currentUser()?.id);
    if (!r.ok) { toast(r.error, 'error'); return; }
    Modal.close();
    document.getElementById('ap-content').innerHTML = renderTab('steps');
    toast('Step force-unlocked — recorded in the audit trail', 'warning');
  }

  function relockStep(tid, stageId) {
    if (!Auth.can(['ADMIN'])) { toast('Permission denied', 'error'); return; }
    const r = StepSequence.relock(tid, stageId, Auth.currentUser()?.id);
    if (!r.ok) { toast(r.error, 'error'); return; }
    document.getElementById('ap-content').innerHTML = renderTab('steps');
    toast('Step locked again', 'success');
  }

  /* ═══════════════════════════════════════════════════════════════════════
     TAB 3 — MODULE ACCESS
  ═══════════════════════════════════════════════════════════════════════ */
  function renderAccessTab() {
    const cfg      = AdminSettings.get();
    const mr       = cfg.moduleRoles || {};
    const base     = getSidebarBaseItems().filter(i => i.href);

    const rowsHtml = base.map(item => {
      const effectiveRoles = mr[item.href]
        ? mr[item.href]
        : (item.roles || ALL_ROLES);
      const isOverridden = !!mr[item.href];

      return `
        <tr class="csp-style-45c0fbaa42">
          <td class="csp-style-151509ebf4">
            <span class="csp-style-768fd8947c">${item.icon}</span>${item.label}
          </td>
          <td class="csp-style-5ae154fa38">
            ${item.href}
          </td>
          <td class="csp-style-0ac9a9f403">
            <div class="csp-style-a73ec39146">
              ${ALL_ROLES.map(role => {
                const active = effectiveRoles.includes(role);
                return `
                  <button data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.toggleRole('${item.href}', '${role}')`}"
                    data-csp-style="padding:.2rem .55rem;border-radius:.3rem;border:1px solid;cursor:pointer;font-size:.72rem;font-weight:600;transition:all .15s;
                           background:${active ? 'var(--indigo-100)' : 'transparent'};
                           color:${active ? 'var(--indigo-700)' : 'var(--slate-400)'};
                           border-color:${active ? 'var(--indigo-300)' : 'var(--slate-200)'};
                           opacity:${active ? '1' : '.7'}">
                    ${ROLE_LABELS[role]}
                  </button>`;
              }).join('')}
              ${isOverridden ? `
                <button class="csp-style-3021f1219b" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.resetModuleRoles('${item.href}')`}"
                 >
                  ↺ Reset
                </button>` : ''}
            </div>
          </td>
        </tr>`;
    }).join('');

    return `
      <p class="csp-style-841baaebc0">
        Click role chips to show or hide each module in that role's sidebar.
        Highlighted chips = link shown. Granting a role a module does not override the module's own permission requirement. Changes take effect immediately.
      </p>
      <div class="table-wrap">
        <table class="csp-style-a55f31db10">
          <thead>
            <tr class="csp-style-793bb18a02">
              <th class="csp-style-f227b2b0a4">Module</th>
              <th class="csp-style-69f18dd576">Route</th>
              <th class="csp-style-69f18dd576">Allowed Roles (click to toggle)</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>`;
  }

  function toggleRole(href, role) {
    const cfg = AdminSettings.get();
    const mr  = Object.assign({}, cfg.moduleRoles || {});
    const base = getSidebarBaseItems().find(i => i.href === href);
    const defaultRoles = base ? (base.roles || ALL_ROLES) : ALL_ROLES;
    const current = mr[href] ? [...mr[href]] : [...defaultRoles];

    const idx = current.indexOf(role);
    if (idx === -1) current.push(role); else current.splice(idx, 1);

    mr[href] = current;
    AdminSettings.save({ moduleRoles: mr });
    App.renderSidebar();
    document.getElementById('ap-content').innerHTML = renderTab('access');
    toast(`Role access updated for ${href}`, 'success');
  }

  function resetModuleRoles(href) {
    const cfg = AdminSettings.get();
    const mr  = Object.assign({}, cfg.moduleRoles || {});
    delete mr[href];
    AdminSettings.save({ moduleRoles: mr });
    App.renderSidebar();
    document.getElementById('ap-content').innerHTML = renderTab('access');
    toast('Module roles reset to defaults', 'success');
  }

  /* ═══════════════════════════════════════════════════════════════════════
     TAB — USER ACCESS (v5.1)
     Per-user module visibility on top of role access: an admin can hide any
     module from an individual user. Stored as
     AdminSettings.userModuleHidden = { [userId]: ['/href', …] }.
     Enforced in the sidebar (getEffectiveSidebar) and at the router.
     ADMIN-role users are always exempt.
  ═══════════════════════════════════════════════════════════════════════ */
  let _uaUserId = null;

  function _uaModulesBySection() {
    const sections = [];
    let sec = null;
    getSidebarBaseItems().forEach(item => {
      if (item.section) { sec = { label: item.section, items: [] }; sections.push(sec); }
      else if (sec && item.href && item.href !== '/dashboard') sec.items.push(item);   // dashboard always visible
    });
    return sections.filter(s => s.items.length);
  }

  function renderUserAccessTab() {
    const users = Users.all();
    if (!_uaUserId || !users.find(u => u.id === _uaUserId)) {
      _uaUserId = (users.find(u => u.role !== 'ADMIN') || users[0])?.id || null;
    }
    const user     = users.find(u => u.id === _uaUserId);
    const isAdmin  = user?.role === 'ADMIN';
    const hidden   = (AdminSettings.get().userModuleHidden || {})[_uaUserId] || [];
    const sections = _uaModulesBySection();
    const total    = sections.reduce((n, s) => n + s.items.length, 0);

    return `
      <p class="csp-style-75de8ec4ab">
        Choose a user, then tick which modules that user can see. Unticked modules disappear from
        their sidebar and direct links are blocked. Role access (previous tab) still applies on top.
        <strong>Administrators always see every module.</strong>
      </p>
      <div class="csp-style-a91a33d956">
        <select class="csp-style-bec7b1d583" data-csp-onchange="${sealDelegatedAction`ViewAdminPanel.uaSelectUser(this.value)`}">
          ${users.map(u => `<option value="${u.id}" ${u.id === _uaUserId ? 'selected' : ''}>
            ${esc(u.fullName)} — ${u.role}${u.role === 'ADMIN' ? ' (always full access)' : ''}</option>`).join('')}
        </select>
        ${!isAdmin ? `
          <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.uaSetAll(true)`}">Show all</button>
          <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.uaSetAll(false)`}">Hide all</button>
          <span class="csp-style-1b6d3856ef">
            ${total - hidden.length} of ${total} modules visible</span>` : ''}
      </div>
      ${isAdmin
        ? `<div class="alert alert-info">This user has the ADMIN role — module visibility cannot be restricted.</div>`
        : sections.map(s => `
          <div class="csp-style-1d1116756d">
            <div class="csp-style-e4f7c2c97b">${esc(s.label)}</div>
            <div class="csp-style-8765e7e0d0">
              ${s.items.map(item => `
                <label data-csp-style="display:flex;align-items:center;gap:.45rem;font-size:.82rem;cursor:pointer;
                              padding:.25rem .4rem;border-radius:6px;
                              ${hidden.includes(item.href) ? 'color:var(--slate-500)' : ''}">
                  <input class="csp-style-32a4c4d62d" type="checkbox"
                         ${hidden.includes(item.href) ? '' : 'checked'}
                         data-csp-onchange="${sealDelegatedAction`ViewAdminPanel.uaToggle('${item.href}')`}">
                  ${esc(item.label)}
                </label>`).join('')}
            </div>
          </div>`).join('')}`;
  }

  function uaSelectUser(id) {
    _uaUserId = id;
    document.getElementById('ap-content').innerHTML = renderTab('useraccess');
  }

  function _uaSave(hiddenList) {
    const cfg = AdminSettings.get();
    const map = Object.assign({}, cfg.userModuleHidden || {});
    if (hiddenList.length) map[_uaUserId] = hiddenList;
    else delete map[_uaUserId];
    AdminSettings.save({ userModuleHidden: map });
    App.renderSidebar();   // reflects immediately if the admin edited their own view
  }

  function uaToggle(href) {
    const hidden = [ ...((AdminSettings.get().userModuleHidden || {})[_uaUserId] || []) ];
    const i = hidden.indexOf(href);
    if (i === -1) hidden.push(href); else hidden.splice(i, 1);
    _uaSave(hidden);
    document.getElementById('ap-content').innerHTML = renderTab('useraccess');
    const u = Users.all().find(x => x.id === _uaUserId);
    toast(`${i === -1 ? 'Hidden' : 'Visible'}: ${href} for ${u?.fullName || 'user'}`, 'success');
  }

  function uaSetAll(visible) {
    const all = _uaModulesBySection().flatMap(s => s.items.map(i => i.href));
    _uaSave(visible ? [] : all);
    document.getElementById('ap-content').innerHTML = renderTab('useraccess');
    toast(visible ? 'All modules visible for this user' : 'All modules hidden for this user', 'success');
  }

  /* ═══════════════════════════════════════════════════════════════════════
     TAB 4 — SYSTEM SETTINGS
  ═══════════════════════════════════════════════════════════════════════ */
  function renderSystemTab() {
    const sys = AdminSettings.getSystem();

    return `
      <form class="csp-style-04391f0812" data-csp-onsubmit="${sealDelegatedAction`ViewAdminPanel.saveSystem(event)`}">
        <div class="csp-style-7690b22289">

          <div class="form-group">
            <label class="csp-style-189c187828" for="adminpanel-appName-1">Application Name</label>
            <input class="csp-style-2b4abd1fa0" name="appName" value="${esc(sys.appName)}" maxlength="60"
              id="adminpanel-appName-1">
            <span class="form-hint csp-style-17fb9cec82">
              Shown in the sidebar header and browser tab title.
            </span>
          </div>

          <div class="form-group">
            <label class="csp-style-189c187828" for="adminpanel-appSubtitle-2">Application Subtitle</label>
            <input class="csp-style-2b4abd1fa0" name="appSubtitle" value="${esc(sys.appSubtitle)}" maxlength="80"
              id="adminpanel-appSubtitle-2">
            <span class="form-hint csp-style-17fb9cec82">
              Descriptive tagline shown beneath the app name.
            </span>
          </div>

          <div class="csp-style-7894f2b727">
            <button type="submit" class="btn btn-primary">Save Settings</button>
            <button type="button" class="btn btn-ghost" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.resetSystem()`}">Reset to Defaults</button>
          </div>
        </div>
      </form>`;
  }

  function saveSystem(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const system = {
      appName:    fd.get('appName').trim()    || 'TransformerFSP',
      appSubtitle:fd.get('appSubtitle').trim()|| 'Field Service Platform',
    };
    AdminSettings.save({ system });
    // Update sidebar header branding if present
    const brandEl = document.querySelector('.sidebar-brand-name');
    if (brandEl) brandEl.textContent = system.appName;
    const subEl = document.querySelector('.sidebar-brand-sub');
    if (subEl)   subEl.textContent = system.appSubtitle;
    toast('System settings saved', 'success');
  }

  function resetSystem() {
    Modal.confirmDanger('Reset system settings?',
      'Application name, subtitle and other platform-wide settings return to their defaults.',
      () => _doResetSystem());
  }
  function _doResetSystem() {
    AdminSettings.save({ system: null });
    document.getElementById('ap-content').innerHTML = renderTab('system');
    toast('System settings reset to defaults', 'success');
  }

  /* ═══════════════════════════════════════════════════════════════════════
     TAB 5 — DATA MANAGEMENT
  ═══════════════════════════════════════════════════════════════════════ */
  function renderDataTab() {
    const store = DB._getRaw();
    const tables = DB._tableNames();
    const counts = tables.map(t => ({
      name: t, count: Array.isArray(store[t]) ? store[t].length : 0
    })).sort((a, b) => b.count - a.count);

    const txTableSet = new Set(TRANSACTIONAL_TABLES);
    const txCounts   = counts.filter(c => txTableSet.has(c.name));
    const totalBytes = JSON.stringify(store).length;
    const kb         = (totalBytes / 1024).toFixed(1);

    return `
      <div class="csp-style-abd76dfaf8">

        <!-- Export -->
        <div class="csp-style-114a78b805">
          <h3 class="csp-style-75f9811c8d">Export Data</h3>
          <p class="csp-style-7e53cf9f76">
            Download a full JSON backup of all application data (~${kb} KB).
            Store this file securely — it contains all records.
          </p>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.exportData()`}">
            ⬇ Export JSON Backup
          </button>
        </div>

        <!-- Import -->
        <div class="csp-style-114a78b805">
          <h3 class="csp-style-75f9811c8d">Import Data</h3>
          <p class="csp-style-7e53cf9f76">
            Restore from a previously exported JSON backup.
            <strong class="csp-style-dbe4d2379e">This replaces all current data.</strong>
          </p>
          <label class="btn btn-secondary csp-style-3b6a3a65d8">
            ⬆ Select JSON File
            <input class="csp-style-6b99de8b69" type="file" accept=".json"
              data-csp-onchange="${sealDelegatedAction`ViewAdminPanel.importData(this)`}">
          </label>
        </div>

        <!-- Selective wipe -->
        <div class="csp-style-0c3019a925">
          <h3 class="csp-style-75f9811c8d">
            Clear Transactional Data
          </h3>
          <p class="csp-style-7e53cf9f76">
            Selectively wipe records from individual tables.
            Users, projects and transformers are excluded.
            Click a table name to select it, then confirm.
          </p>
          <div class="csp-style-3c96256f62" id="ap-table-chips">
            ${txCounts.map(c => `
              <button class="csp-style-87a5ad54ab" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.toggleTableChip('${c.name}', this)`}"
                data-selected="false"
               >
                ${esc(c.name)} <span class="csp-style-3a31fa1dca">(${c.count})</span>
              </button>`).join('')}
          </div>
          <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.clearSelected()`}">
            Clear Selected Tables
          </button>
        </div>

        <!-- Other accounts' data -->
        <div class="csp-style-0c3019a925">
          <h3 class="csp-style-75f9811c8d">Data kept for other accounts</h3>
          <p class="csp-style-7e53cf9f76">
            Each account has its own data on this device. When somebody else signs in, the previous
            account's data is set aside here, including changes that were not sent yet. It comes back,
            and is sent, when that person signs in again.
          </p>
          <div id="ap-parked"><em>Loading…</em></div>
        </div>

        <!-- Factory reset -->
        <div class="csp-style-737855f19a">
          <h3 class="csp-style-b493158852">Factory Reset</h3>
          <p class="csp-style-10ebd808b5">
            <strong>Danger zone.</strong> Wipes all of your account's data from this device, including
            changes that were not sent to the server. Admin settings are also cleared. This cannot be
            undone. Records on the server are not deleted. Data kept for other accounts stays.
          </p>
          <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.factoryReset()`}">
            ⚠ Factory Reset — Wipe My Data on This Device
          </button>
        </div>

        <!-- Table record counts -->
        <div class="csp-style-0c3019a925">
          <h3 class="csp-style-e7e6e49144">
            Storage Summary
            <span class="csp-style-ee50366b5c">${kb} KB total</span>
          </h3>
          <div class="csp-style-bed9913510">
            ${counts.map(c => `
              <div class="csp-style-cea39d8483">
                <span class="csp-style-d7ff5ea7cd">${esc(c.name)}</span>
                <span class="csp-style-a7240fb899">${c.count}</span>
              </div>`).join('')}
          </div>
        </div>

      </div>`;
  }

  function exportData() {
    if (!Auth.canDo('manageSettings')) return;
    const data = DB._getRaw();
    const count = Object.values(data).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
    if (!window.confirm(`Export backup containing ${count} records?`)) return;
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const ts   = new Date().toISOString().slice(0,19).replace(/[T:]/g,'-');
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `tfsp-backup-${ts}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Backup exported', 'success');
  }

  function importData(input) {
    const file = input.files[0];
    if (!file) return;
    Modal.confirmDanger(
      'Import Backup',
      `Importing "${file.name}" will replace ALL current data. This cannot be undone. Are you sure?`,
      () => {
        const reader = new FileReader();
        reader.onload = async e => {
          let data;
          try {
            data = JSON.parse(e.target.result);
          } catch(err) {
            toast('Invalid JSON file: ' + err.message, 'danger');
            return;
          }
          if (!data || typeof data !== 'object' || Array.isArray(data) ||
              !Array.isArray(data.users) || !data.users.length || !Array.isArray(data.projects)) {
            toast('File does not look like a Transformer FSP export (missing users or projects table)', 'danger');
            return;
          }
          try { await Backup.snapshot('Pre-import safety snapshot'); } catch (err) {}
          try {
            await DB._setRaw(data);   // v4: wait for backend commit before reload
            toast('Data imported — reloading…', 'success');
            setTimeout(() => location.reload(), 1200);
          } catch(err) {
            toast('Import failed: ' + err.message, 'danger');
          }
        };
        reader.readAsText(file);
      },
      'Import & Replace'
    );
    input.value = '';
  }

  const _selectedTables = new Set();

  function toggleTableChip(name, btn) {
    if (_selectedTables.has(name)) {
      _selectedTables.delete(name);
      btn.dataset.selected = 'false';
      btn.style.background = 'transparent';
      btn.style.borderColor = 'var(--slate-200)';
      btn.style.color = 'var(--slate-600)';
    } else {
      _selectedTables.add(name);
      btn.dataset.selected = 'true';
      btn.style.background = 'var(--red-100)';
      btn.style.borderColor = 'var(--red-400)';
      btn.style.color = 'var(--red-700)';
    }
  }

  function clearSelected() {
    if (_selectedTables.size === 0) {
      toast('No tables selected', 'warning'); return;
    }
    const names = [..._selectedTables].join(', ');
    Modal.confirmDanger(
      'Clear Tables',
      `This removes all records in these tables from this device: ${names}. Records on the server are not deleted and may be downloaded again.` +
        (_selectedTables.has('actionQueue') && unsentCount() ? ` ${unsentCount()} change(s) waiting to be sent will be lost.` : '') + ' Continue?',
      () => {
        DB._clearTables([..._selectedTables]);
        _selectedTables.clear();
        document.getElementById('ap-content').innerHTML = renderTab('data');
        loadParked();
        toast('Selected tables cleared', 'success');
      },
      'Clear Records'
    );
  }

  function unsentCount() { return DB.filter('actionQueue', a => a.status !== 'DONE').length; }

  function factoryReset() {
    const unsent = unsentCount();
    Modal.confirmDanger(
      'Factory Reset',
      "This permanently deletes all of your account's data and settings on this device and signs you out. " +
        (unsent ? `${unsent} change(s) that were not sent to the server will be lost. ` : '') +
        'Records already on the server are not deleted. Data kept for other accounts stays on this device. There is NO undo.',
      async () => {
        const ended = Auth.logout();
        await DB._wipe();   // v4: clears both localStorage and IndexedDB backends
        localStorage.removeItem('tfsp_admin_settings');
        localStorage.removeItem('tfsp_nav_collapsed');
        toast('Factory reset complete — reloading…', 'success');
        await ended;
        setTimeout(() => location.reload(), 1200);
      },
      '⚠ Factory Reset'
    );
  }

  /* ── Data kept for other accounts ────────────────────────────────────── */
  const fmtWhen = iso => iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

  async function loadParked() {
    const el = document.getElementById('ap-parked');
    if (!el) return;
    let list;
    try { list = await ParkedStores.list(); }
    catch (e) { el.innerHTML = '<em>This browser does not allow access to the stored copies.</em>'; return; }
    if (!list.length) { el.innerHTML = '<em>Nothing is kept for other accounts.</em>'; return; }
    el.innerHTML = `
      <div class="table-wrap"><table>
        <thead><tr><th>Owner</th><th>Set aside</th><th>Last change</th><th>Records</th><th>Unsent changes</th><th></th></tr></thead>
        <tbody>
          ${list.map(p => {
            const preLive = p.kind === 'pre-live';
            // Another organization's data is not this administrator's to read.
            const readable = preLive || p.sameTenant;
            const label = !readable ? 'Account in another organization' : p.label + (p.archived ? ' (earlier access)' : '');
            return `
            <tr>
              <td>${esc(label)}${p.importedAt ? `<br><small>Imported ${esc(fmtWhen(p.importedAt))}</small>` : ''}</td>
              <td>${esc(fmtWhen(p.parkedAt))}</td>
              <td>${esc(fmtWhen(p.lastChange))}</td>
              <td>${Number(p.records)}${preLive ? ` (${Number(p.entered)} not demo)` : ''}</td>
              <td>${Number(p.unsent)}</td>
              <td class="csp-style-54c2afb7ba">
                ${readable ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.parkedDownload('${p.key}')`}">Download a copy</button>` : ''}
                ${preLive ? `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.parkedImport('${p.key}')`}">Import into my account</button>` : ''}
                <button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.parkedDelete('${p.key}', ${Number(p.unsent)})`}">Delete</button>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>`;
  }

  async function parkedDownload(key) {
    try {
      ExportUtils.json(await ParkedStores.copy(key), `tfsp-kept-data-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (e) { toast('Download failed: ' + e.message, 'danger'); }
  }

  function parkedDelete(key, unsent) {
    Modal.confirmDanger('Delete this data?',
      (unsent ? `It contains ${unsent} change(s) that were never sent to the server. ` : '') +
        'The data is removed from this device permanently and cannot be recovered.',
      async () => {
        try { await ParkedStores.remove(key); toast('Data deleted', 'success'); }
        catch (e) { toast('Delete failed: ' + e.message, 'danger'); }
        loadParked();
      });
  }

  const rowLabel = r => String(r.title || r.name || r.tagNumber || r.workOrderCode || r.projectCode || r.serialNumber || r.description || r.id).slice(0, 60);

  async function parkedImport(key) {
    let preview;
    try { preview = await ParkedStores.preview(key); }
    catch (e) { toast('Import is not possible: ' + e.message, 'danger'); return; }
    const count = pick => preview.tables.reduce((n, t) => n + pick(t), 0);
    const changed = count(t => t.changed.length), demo = count(t => t.demo), present = count(t => t.present);
    const rows = preview.tables.filter(t => t.real.length || t.changed.length);
    if (!rows.length) {
      toast(present ? 'These records are already in your account.' : 'There are no records to import, only demo data.', 'default', 6000);
      return;
    }
    const names = list => esc(list.slice(0, 5).map(rowLabel).join(', ')) + (list.length > 5 ? ` and ${list.length - 5} more` : '');
    Modal.open('Import into my account', `
      <p>The records you tick are added to your account and sent to the server under your name.
        ${demo ? `${demo} built-in demo records are left out.` : ''} ${present ? `${present} records are already in your account.` : ''}</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Table</th><th>Entered by people</th><th>Edited demo records</th></tr></thead>
        <tbody>
          ${rows.map(t => `<tr>
            <td><label><input type="checkbox" class="ap-import-table" value="${esc(t.table)}" checked> ${esc(t.table)}</label></td>
            <td>${t.real.length}${t.real.length ? `<br><small>${names(t.real)}</small>` : ''}</td>
            <td>${t.changed.length}${t.changed.length ? `<br><small>${names(t.changed)}</small>` : ''}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
      ${changed ? `<p><label><input type="checkbox" id="ap-import-changed"> Also import the ${changed} edited demo records. Tick this only if they describe real equipment or work.</label></p>` : ''}
      <p class="text-muted">Records that belong to a project, transformer or work order that is not imported are left out. The original data stays on this device until you delete it.</p>
      <div class="csp-style-1bbabd1ac3">
        <button class="btn btn-ghost" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewAdminPanel.parkedRunImport('${key}')`}">Import</button>
      </div>`, 'lg');
  }

  async function parkedRunImport(key) {
    const tables = [...document.querySelectorAll('.ap-import-table:checked')].map(box => box.value);
    const includeChanged = !!document.getElementById('ap-import-changed')?.checked;
    if (!tables.length) { toast('No tables selected', 'warning'); return; }
    Modal.close();
    try {
      const { imported, leftBehind } = await ParkedStores.importPreLive(key, { tables, includeChanged });
      toast(`${imported} record(s) imported and queued for upload.` +
        (leftBehind ? ` ${leftBehind} left out because their project, transformer or work order was not imported.` : ''),
        leftBehind ? 'warning' : 'success', 9000);
    } catch (e) { toast('Import failed: ' + e.message, 'danger'); }
    if (_tab === 'data' && document.getElementById('ap-parked')) render('data');
  }

  /* ── Utility ─────────────────────────────────────────────────────────── */
  function esc(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  }

  /* ── Public API ──────────────────────────────────────────────────────── */
  return {
    render,
    switchTab,
    uaSelectUser, uaToggle, uaSetAll,
    // Sidebar
    sbToggle, sbMove, sbSave, sbReset,
    // Features
    saveFeatureBool, saveFeatureNum,
    // Step sequence
    saveStepLock, openForceUnlock, confirmForceUnlock, relockStep,
    // Access
    toggleRole, resetModuleRoles,
    // System
    saveSystem, resetSystem,
    // Data
    exportData, importData, toggleTableChip, clearSelected, factoryReset,
    parkedDownload, parkedDelete, parkedImport, parkedRunImport,
  };
})();
