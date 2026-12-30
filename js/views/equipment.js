/**
 * views/equipment.js — Site Equipment Registry
 * Tracks test instruments, tools, vehicles, and safety gear.
 * Two tables: `siteEquipment` (equipment master) and `equipmentLog` (activity log).
 */

const ViewEquipment = globalThis.ViewEquipment = (() => {

  const CATEGORIES = [
    'TEST_INSTRUMENT', 'POWER_TOOL', 'HAND_TOOL',
    'SAFETY_GEAR', 'VEHICLE', 'LIFTING_GEAR', 'MEASURING_INSTRUMENT',
  ];

  const CATEGORY_LABELS = {
    TEST_INSTRUMENT:      'Test Instrument',
    POWER_TOOL:           'Power Tool',
    HAND_TOOL:            'Hand Tool',
    SAFETY_GEAR:          'Safety Gear',
    VEHICLE:              'Vehicle',
    LIFTING_GEAR:         'Lifting Gear',
    MEASURING_INSTRUMENT: 'Measuring Instrument',
  };

  const STATUSES = ['AVAILABLE', 'IN_USE', 'UNDER_MAINTENANCE', 'RETIRED', 'LOST'];

  const STATUS_BADGE = {
    AVAILABLE:         'badge-success',
    IN_USE:            'badge-primary',
    UNDER_MAINTENANCE: 'badge-warning',
    RETIRED:           'badge-secondary',
    LOST:              'badge-danger',
  };

  const LOG_ACTIONS = ['CHECKOUT', 'CHECKIN', 'MAINTENANCE', 'RETURN_TO_SERVICE', 'RETIRE'];

  /* ── State ────────────────────────────────────────────────────────────── */
  let _activeTab = 'list';

  /* ── Helpers ──────────────────────────────────────────────────────────── */
  function nowIso()   { return new Date().toISOString(); }
  function todayStr() { return new Date().toISOString().slice(0, 10); }

  function localFmtDate(str) {
    if (!str) return '—';
    return new Date(str).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  function nextEquipmentCode() {
    const all = DB.all('siteEquipment');
    const max = Math.max(0, ...all.map(e => parseInt(String(e.equipCode || '').replace(/\D/g, ''), 10) || 0));
    return `EQP-${String(max + 1).padStart(3, '0')}`;
  }

  function allEquipment() {
    // Sort defensively: one record missing the code must not take the view down.
    return DB.all('siteEquipment').sort((a, b) =>
      String(a.equipCode || '').localeCompare(String(b.equipCode || ''))
    );
  }

  function allLogs() {
    return DB.all('equipmentLog').sort((a, b) =>
      String(b.timestamp || '').localeCompare(String(a.timestamp || ''))
    );
  }

  function calibrationClass(dateStr) {
    if (!dateStr) return '';
    const due  = new Date(dateStr);
    const now  = new Date();
    const diff = (due - now) / (1000 * 60 * 60 * 24);
    if (diff < 0)  return 'overdue';
    if (diff <= 30) return 'due-soon';
    return '';
  }

  function userName(userId) {
    if (!userId) return '—';
    const u = DB.find('users', userId);
    return u ? (u.fullName || u.email) : userId;
  }

  function projectName(projectId) {
    if (!projectId) return '—';
    const p = Projects.all().find(x => x.id === projectId);
    return p ? (p.title || p.projectCode || projectId) : projectId;
  }

  /* ── Main render ──────────────────────────────────────────────────────── */
  function render() {
    _activeTab = _activeTab || 'list';
    setBreadcrumb([{ label: 'Equipment Registry' }]);

    const equipment = allEquipment();
    const canManage = Auth.can(['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER']);

    const total       = equipment.length;
    const available   = equipment.filter(e => e.status === 'AVAILABLE').length;
    const inUse       = equipment.filter(e => e.status === 'IN_USE').length;
    const maintenance = equipment.filter(e => e.status === 'UNDER_MAINTENANCE').length;

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Site Equipment Registry</div>
          <div class="page-sub">Test instruments, tools, vehicles and safety gear</div>
        </div>
        <div class="csp-style-80cb878caf">
          ${_activeTab === 'list' && canManage
            ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewEquipment.openAddModal()`}">+ Add Equipment</button>`
            : ''}
        </div>
      </div>

      <div class="csp-style-d6d75f3c05">
        <div class="card csp-style-8bb7a6d340">
          <div class="csp-style-2e62f17f77">Total</div>
          <div class="csp-style-d520173452">${total}</div>
        </div>
        <div class="card" data-csp-style="padding:.75rem 1rem;${available > 0 ? 'border-color:#10b981' : ''}">
          <div class="csp-style-2e62f17f77">Available</div>
          <div class="csp-style-190d36c145">${available}</div>
        </div>
        <div class="card csp-style-8bb7a6d340">
          <div class="csp-style-2e62f17f77">In Use</div>
          <div class="csp-style-515a6e4176">${inUse}</div>
        </div>
        <div class="card" data-csp-style="padding:.75rem 1rem;${maintenance > 0 ? 'border-color:#f59e0b' : ''}">
          <div class="csp-style-2e62f17f77">Maintenance</div>
          <div class="csp-style-2d5d142d00">${maintenance}</div>
        </div>
      </div>

      <div class="csp-style-2e663a95e3">
        <button data-tab="list" data-csp-onclick="${sealDelegatedAction`ViewEquipment.switchTab('list')`}"
          data-csp-style="padding:.5rem 1.25rem;border:none;background:none;cursor:pointer;font-weight:600;font-size:.9rem;
                 border-bottom:${_activeTab === 'list' ? '2px solid var(--color-primary);color:var(--color-primary);margin-bottom:-2px' : '2px solid transparent;color:var(--color-text-muted)'}">
          Equipment List
        </button>
        <button data-tab="log" data-csp-onclick="${sealDelegatedAction`ViewEquipment.switchTab('log')`}"
          data-csp-style="padding:.5rem 1.25rem;border:none;background:none;cursor:pointer;font-weight:600;font-size:.9rem;
                 border-bottom:${_activeTab === 'log' ? '2px solid var(--color-primary);color:var(--color-primary);margin-bottom:-2px' : '2px solid transparent;color:var(--color-text-muted)'}">
          Equipment Log
        </button>
      </div>

      <div id="equipment-content">
        ${_activeTab === 'list' ? renderListContent(equipment, canManage) : renderLogContent(allLogs())}
      </div>
    `);
  }

  /* ── Tab switch ───────────────────────────────────────────────────────── */
  function switchTab(tab) {
    _activeTab = tab;
    const el = document.getElementById('equipment-content');
    if (!el) { render(); return; }

    const tabs = document.querySelectorAll('button[data-tab]');
    tabs.forEach(btn => {
      const t = btn.dataset.tab;
      btn.style.borderBottom = t === tab ? '2px solid var(--color-primary)' : '2px solid transparent';
      btn.style.color        = t === tab ? 'var(--color-primary)' : 'var(--color-text-muted)';
      btn.style.marginBottom = t === tab ? '-2px' : '0';
    });

    const canManage = Auth.can(['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER']);
    el.innerHTML = tab === 'list'
      ? renderListContent(allEquipment(), canManage)
      : renderLogContent(allLogs());
  }

  /* ── Equipment list content ───────────────────────────────────────────── */
  function renderListContent(equipment, canManage) {
    const rows = equipment.length === 0
      ? `<tr><td colspan="10"><div class="empty-state"><p>No equipment registered.</p>
           ${canManage ? `<button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewEquipment.openAddModal()`}">+ Add First Equipment</button>` : ''}
         </div></td></tr>`
      : equipment.map(eq => {
          const calClass = calibrationClass(eq.calibrationDue);
          const calStyle = calClass === 'overdue' ? 'color:#ef4444;font-weight:600'
                         : calClass === 'due-soon' ? 'color:#f59e0b;font-weight:600'
                         : '';
          const calIcon  = calClass === 'overdue' ? ' <span class="csp-style-b0eb59c131" title="Calibration overdue">&#9888;</span>'
                         : calClass === 'due-soon' ? ' <span class="csp-style-6a6a237e2c" title="Calibration due soon">&#9888;</span>'
                         : '';
          return `<tr>
            <td class="font-mono csp-style-a726b01e4d">${eq.equipCode}</td>
            <td>
              <strong>${esc(eq.name)}</strong>
              ${eq.make || eq.model ? `<div class="csp-style-2e62f17f77">${[eq.make, eq.model].filter(Boolean).join(' / ')}</div>` : ''}
            </td>
            <td class="csp-style-a726b01e4d">${CATEGORY_LABELS[eq.category] || eq.category}</td>
            <td class="csp-style-1f055d24db">${eq.serialNo || '—'}</td>
            <td>
              <span class="badge ${STATUS_BADGE[eq.status] || 'badge-secondary'} csp-style-652db75ef3">
                ${eq.status.replace(/_/g, ' ')}
              </span>
            </td>
            <td data-csp-style="font-size:.8rem;${calStyle}">
              ${localFmtDate(eq.calibrationDue)}${calIcon}
            </td>
            <td class="csp-style-a726b01e4d">${eq.operatorId ? userName(eq.operatorId) : '—'}</td>
            <td class="csp-style-a726b01e4d">${eq.projectId ? projectName(eq.projectId) : '—'}</td>
            <td>
              <div class="csp-style-7555b7c290">
                ${canManage && eq.status === 'AVAILABLE'
                  ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewEquipment.openCheckoutModal('${eq.id}')`}">Check Out</button>`
                  : ''}
                ${canManage && eq.status === 'IN_USE'
                  ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewEquipment.checkin('${eq.id}')`}">Check In</button>`
                  : ''}
                ${canManage && !['RETIRED', 'LOST'].includes(eq.status)
                  ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewEquipment.openMaintenanceModal('${eq.id}')`}" title="Log maintenance">Maint.</button>`
                  : ''}
                ${canManage && eq.status === 'UNDER_MAINTENANCE'
                  ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewEquipment.returnToService('${eq.id}')`}">Return to Service</button>`
                  : ''}
                ${canManage && !['RETIRED', 'LOST'].includes(eq.status)
                  ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewEquipment.retireEquipment('${eq.id}', 'RETIRED')`}">Retire</button>
                     <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewEquipment.retireEquipment('${eq.id}', 'LOST')`}">Mark Lost</button>`
                  : ''}
              </div>
            </td>
            <td>
              ${Auth.can(['ADMIN'])
                ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewEquipment.deleteEquipment('${eq.id}')`}" title="Delete">&#x2715;</button>`
                : ''}
            </td>
          </tr>`;
        }).join('');

    return `
      <div class="card csp-style-b9e7e46305">
        <div class="csp-style-0ddf068bfb">
          <table class="data-table">
            <thead><tr>
              <th>Code</th><th>Equipment</th><th>Category</th><th>Serial No.</th>
              <th>Status</th><th>Calibration Due</th><th>Assigned To</th><th>Project</th>
              <th>Actions</th><th></th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  /* ── Equipment log content ────────────────────────────────────────────── */
  function renderLogContent(logs) {
    const rows = logs.length === 0
      ? `<tr><td colspan="6"><div class="empty-state"><p>No log entries yet.</p></div></td></tr>`
      : logs.map(entry => {
          const eq = DB.find('siteEquipment', entry.equipmentId);
          const actionBadge = {
            CHECKOUT:    'badge-primary',
            CHECKIN:     'badge-success',
            MAINTENANCE: 'badge-warning',
            RETURN_TO_SERVICE: 'badge-success',
            RETIRE:      'badge-secondary',
          }[entry.action] || 'badge-secondary';
          return `<tr>
            <td class="csp-style-1f055d24db">${entry.timestamp ? entry.timestamp.slice(0, 16).replace('T', ' ') : '—'}</td>
            <td>
              ${eq
                ? `<span class="font-mono csp-style-a726b01e4d">${eq.equipCode}</span>
                   <span class="csp-style-d889c6da12">${esc(eq.name)}</span>`
                : `<span class="csp-style-e5242a0e2c">—</span>`}
            </td>
            <td><span class="badge ${actionBadge} csp-style-652db75ef3">${entry.action}</span></td>
            <td class="csp-style-a726b01e4d">${userName(entry.byId)}</td>
            <td class="csp-style-a726b01e4d">${entry.projectId ? projectName(entry.projectId) : '—'}</td>
            <td class="csp-style-2bd591c0b1">${esc(entry.notes || '—')}</td>
          </tr>`;
        }).join('');

    return `
      <div class="card csp-style-b9e7e46305">
        <div class="csp-style-0ddf068bfb">
          <table class="data-table">
            <thead><tr>
              <th>Timestamp</th><th>Equipment</th><th>Action</th>
              <th>By</th><th>Project</th><th>Notes</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  /* ── Add equipment modal ──────────────────────────────────────────────── */
  function openAddModal() {
    const catOptions = CATEGORIES.map(c =>
      `<option value="${c}">${CATEGORY_LABELS[c] || c}</option>`
    ).join('');

    Modal.open('Add Equipment', `
      <div class="csp-style-a0e5339fa7">
        <div class="form-group csp-style-068a8ddc17">
          <label for="eq-name" class="form-label">Equipment Name *</label>
          <input id="eq-name" class="form-control" placeholder="e.g. Megger DLRO 10X Micro-ohmmeter">
        </div>
        <div class="form-group">
          <label for="eq-category" class="form-label">Category *</label>
          <select id="eq-category" class="form-control">${catOptions}</select>
        </div>
        <div class="form-group">
          <label for="eq-make" class="form-label">Make</label>
          <input id="eq-make" class="form-control" placeholder="e.g. Megger">
        </div>
        <div class="form-group">
          <label for="eq-model" class="form-label">Model</label>
          <input id="eq-model" class="form-control" placeholder="e.g. DLRO 10X">
        </div>
        <div class="form-group">
          <label for="eq-serial" class="form-label">Serial Number</label>
          <input id="eq-serial" class="form-control" placeholder="e.g. SN-123456">
        </div>
        <div class="form-group">
          <label for="eq-cal-due" class="form-label">Calibration Due Date</label>
          <input id="eq-cal-due" type="date" class="form-control">
        </div>
        <div class="form-group">
          <label for="eq-purchase" class="form-label">Purchase Date</label>
          <input id="eq-purchase" type="date" class="form-control">
        </div>
        <div class="form-group csp-style-068a8ddc17">
          <label for="eq-notes" class="form-label">Notes</label>
          <textarea id="eq-notes" class="form-control" rows="2" placeholder="Any additional details..."></textarea>
        </div>
      </div>
      <div class="csp-style-10b611db3c">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewEquipment.saveEquipment()`}">Save Equipment</button>
      </div>
    `, 'md');
  }

  function saveEquipment() {
    const name = document.getElementById('eq-name')?.value.trim();
    if (!name) { toast('Equipment name is required', 'error'); return; }

    const user = Auth.currentUser();
    const serial = document.getElementById('eq-serial')?.value.trim() || '';
    const purchase = document.getElementById('eq-purchase')?.value || '';
    const cal = document.getElementById('eq-cal-due')?.value || '';
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    if (name.length < 2 || name.length > 150 || (serial && (serial.length < 2 || serial.length > 60))) {
      toast('Check equipment name and serial number length', 'error'); return;
    }
    if ((purchase && (purchase < '1950-01-01' || purchase > tomorrow)) ||
      (cal && (cal < '1950-01-01' || (purchase && cal <= purchase)))) {
      toast('Check purchase and calibration dates', 'error'); return;
    }
    if (serial && DB.all('siteEquipment').some(e => String(e.serialNo || '').toLowerCase() === serial.toLowerCase())) {
      toast('Serial number already exists', 'error'); return;
    }
    const code = nextEquipmentCode();

    const record = {
      equipCode:     code,
      name,
      category:          document.getElementById('eq-category')?.value || 'HAND_TOOL',
      make:              document.getElementById('eq-make')?.value.trim() || '',
      model:             document.getElementById('eq-model')?.value.trim() || '',
      serialNo:          document.getElementById('eq-serial')?.value.trim() || '',
      calibrationDue:    document.getElementById('eq-cal-due')?.value || '',
      purchaseDate:      document.getElementById('eq-purchase')?.value || '',
      notes:             document.getElementById('eq-notes')?.value.trim() || '',
      status:            'AVAILABLE',
      operatorId:      null,
      projectId: null,
    };

    DB.insert('siteEquipment', record);
    DB.audit(user?.id, 'siteEquipment', code, 'CREATE', null, record);
    Modal.close();
    toast(`${code} added`, 'success');
    render();
  }

  /* ── Check-out modal ──────────────────────────────────────────────────── */
  function openCheckoutModal(equipmentId) {
    const eq = DB.find('siteEquipment', equipmentId);
    if (!eq) return;

    const projects = Projects.all();
    const projOptions = projects.map(p =>
      `<option value="${p.id}">${esc(p.title || p.projectCode || "Project")}</option>`
    ).join('');

    Modal.open(`Check Out — ${eq.equipCode}`, `
      <p class="csp-style-ec52cb2616">
        <strong>${esc(eq.name)}</strong> (${CATEGORY_LABELS[eq.category] || eq.category})
      </p>
      <div class="csp-style-a0e5339fa7">
        <div class="form-group csp-style-068a8ddc17">
          <label for="co-project" class="form-label">Project *</label>
          <select id="co-project" class="form-control">
            <option value="">— Select Project —</option>
            ${projOptions}
          </select>
        </div>
        <div class="form-group csp-style-068a8ddc17">
          <label for="co-notes" class="form-label">Notes</label>
          <textarea id="co-notes" class="form-control" rows="2" placeholder="Reason / purpose..."></textarea>
        </div>
      </div>
      <div class="csp-style-10b611db3c">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewEquipment.confirmCheckout('${eq.id}')`}">Confirm Check Out</button>
      </div>
    `, 'sm');
  }

  function confirmCheckout(equipmentId) {
    const eq        = DB.find('siteEquipment', equipmentId);
    const projectId = document.getElementById('co-project')?.value;
    const notes     = document.getElementById('co-notes')?.value.trim() || '';
    const user      = Auth.currentUser();

    if (!eq || eq.status !== 'AVAILABLE') { toast('Equipment is not available', 'error'); return; }
    if (eq.calibrationDue && eq.calibrationDue < new Date().toISOString().slice(0, 10)) {
      toast('Calibration has expired. Log maintenance before checkout.', 'error'); return;
    }
    if (!projectId || !Projects.find(projectId)) { toast('Please select an existing project', 'error'); return; }

    const prev = { ...eq };
    DB.update('siteEquipment', equipmentId, {
      status:            'IN_USE',
      operatorId:      user?.id || null,
      projectId: projectId,
    });

    DB.insert('equipmentLog', {
      equipmentId,
      action:    'CHECKOUT',
      byId:      user?.id || null,
      projectId,
      notes,
      timestamp: nowIso(),
    });
    DB.audit(user?.id, 'siteEquipment', equipmentId, 'CHECKOUT', prev, { status: 'IN_USE' });

    Modal.close();
    toast(`${eq.equipCode} checked out`, 'success');
    render();
  }

  /* ── Check-in ─────────────────────────────────────────────────────────── */
  function checkin(equipmentId) {
    const eq   = DB.find('siteEquipment', equipmentId);
    const user = Auth.currentUser();
    if (!eq) return;

    const prev = { ...eq };
    DB.update('siteEquipment', equipmentId, {
      status:            'AVAILABLE',
      operatorId:      null,
      projectId: null,
    });

    DB.insert('equipmentLog', {
      equipmentId,
      action:    'CHECKIN',
      byId:      user?.id || null,
      projectId: eq.projectId || null,
      notes:     '',
      timestamp: nowIso(),
    });
    DB.audit(user?.id, 'siteEquipment', equipmentId, 'CHECKIN', prev, { status: 'AVAILABLE' });

    toast(`${eq.equipCode} checked in`, 'success');
    render();
  }

  /* ── Maintenance modal ────────────────────────────────────────────────── */
  function openMaintenanceModal(equipmentId) {
    const eq = DB.find('siteEquipment', equipmentId);
    if (!eq) return;

    Modal.open(`Log Maintenance — ${eq.equipCode}`, `
      <p class="csp-style-ec52cb2616">
        <strong>${esc(eq.name)}</strong>
      </p>
      <div class="form-group">
        <label for="maint-cal" class="form-label">New Calibration Due Date</label>
        <input id="maint-cal" type="date" class="form-control" value="${eq.calibrationDue || ''}">
      </div>
      <div class="form-group">
        <label for="maint-notes" class="form-label">Notes *</label>
        <textarea id="maint-notes" class="form-control" rows="3" placeholder="Describe maintenance performed..."></textarea>
      </div>
      <div class="csp-style-10b611db3c">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-warning" data-csp-onclick="${sealDelegatedAction`ViewEquipment.saveMaintenance('${eq.id}')`}">Log Maintenance</button>
      </div>
    `, 'sm');
  }

  function saveMaintenance(equipmentId) {
    const eq    = DB.find('siteEquipment', equipmentId);
    const notes = document.getElementById('maint-notes')?.value.trim();
    const cal   = document.getElementById('maint-cal')?.value || '';
    const user  = Auth.currentUser();

    if (!notes) { toast('Notes are required', 'error'); return; }

    const prev = { ...eq };
    const patch = { status: 'UNDER_MAINTENANCE' };
    if (cal) patch.calibrationDue = cal;
    DB.update('siteEquipment', equipmentId, patch);

    DB.insert('equipmentLog', {
      equipmentId,
      action:    'MAINTENANCE',
      byId:      user?.id || null,
      projectId: eq.projectId || null,
      notes,
      timestamp: nowIso(),
    });
    DB.audit(user?.id, 'siteEquipment', equipmentId, 'MAINTENANCE', prev, patch);

    Modal.close();
    toast(`${eq.equipCode} marked for maintenance`, 'success');
    render();
  }

  /* ── Return to service / retire ───────────────────────────────────────── */
  function returnToService(equipmentId) {
    const eq   = DB.find('siteEquipment', equipmentId);
    const user = Auth.currentUser();
    if (!eq || eq.status !== 'UNDER_MAINTENANCE') return;

    const prev  = { ...eq };
    const patch = { status: 'AVAILABLE', operatorId: null, projectId: null };
    DB.update('siteEquipment', equipmentId, patch);

    DB.insert('equipmentLog', {
      equipmentId,
      action:    'RETURN_TO_SERVICE',
      byId:      user?.id || null,
      projectId: eq.projectId || null,
      notes:     '',
      timestamp: nowIso(),
    });
    DB.audit(user?.id, 'siteEquipment', equipmentId, 'RETURN_TO_SERVICE', prev, patch);

    toast(`${eq.equipCode} returned to service`, 'success');
    render();
  }

  function retireEquipment(equipmentId, newStatus) {
    const eq = DB.find('siteEquipment', equipmentId);
    if (!eq || !['RETIRED', 'LOST'].includes(newStatus) || ['RETIRED', 'LOST'].includes(eq.status)) return;
    const label = newStatus === 'LOST' ? 'Mark Lost' : 'Retire';
    Modal.confirmDanger(`${label} Equipment`, `${label}: ${eq.equipCode} — ${eq.name}?`, () => {
      const user  = Auth.currentUser();
      const prev  = { ...eq };
      const patch = { status: newStatus, operatorId: null, projectId: null };
      DB.update('siteEquipment', equipmentId, patch);

      DB.insert('equipmentLog', {
        equipmentId,
        action:    'RETIRE',
        byId:      user?.id || null,
        projectId: eq.projectId || null,
        notes:     newStatus === 'LOST' ? 'Marked as lost' : 'Retired from service',
        timestamp: nowIso(),
      });
      DB.audit(user?.id, 'siteEquipment', equipmentId, 'RETIRE', prev, patch);

      toast(`${eq.equipCode} ${newStatus === 'LOST' ? 'marked as lost' : 'retired'}`, 'success');
      render();
    });
  }

  /* ── Delete ───────────────────────────────────────────────────────────── */
  function deleteEquipment(equipmentId) {
    const eq = DB.find('siteEquipment', equipmentId);
    if (!eq) return;
    Modal.confirmDanger('Delete Equipment', `Delete ${eq.equipCode} — ${eq.name}? This cannot be undone.`, () => {
      const user = Auth.currentUser();
      DB.delete('siteEquipment', equipmentId);
      DB.audit(user?.id, 'siteEquipment', equipmentId, 'DELETE', eq, null);
      toast(`${eq.equipCode} deleted`, 'success');
      render();
    });
  }

  return {
    render,
    switchTab,
    openAddModal,
    saveEquipment,
    openCheckoutModal,
    confirmCheckout,
    checkin,
    openMaintenanceModal,
    saveMaintenance,
    returnToService,
    retireEquipment,
    deleteEquipment,
  };

})();
