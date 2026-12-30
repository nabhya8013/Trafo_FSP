/**
 * attendance.js — Site Attendance Register
 * Check-in / check-out per engineer per day. Tracks hours on-site.
 * Source: Service Software Development Rev 1 spec.
 */

const ViewAttendance = globalThis.ViewAttendance = (() => {

  const ROLES_ON_SITE = [
    'Site Engineer', 'Senior Engineer', 'QA Inspector', 'Safety Officer',
    'Commissioning Engineer', 'Subcontractor', 'Visitor', 'Client Representative', 'Other',
  ];

  const _localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

  /* ── Domain helpers ──────────────────────────────────────────── */
  const AttendanceRecords = {
    all()         { return DB.all('attendanceRecords').sort((a,b) => String(b.date || '').localeCompare(String(a.date || ''))); },
    find(id)      { return DB.find('attendanceRecords', id); },
    byDate(date)  { return DB.filter('attendanceRecords', r => r.date === date); },
    byProject(pid){ return DB.filter('attendanceRecords', r => r.projectId === pid); },
    today()       { return AttendanceRecords.byDate(_localDate()); },
    create(data,actor){ const r=DB.insert('attendanceRecords',data); DB.audit(actor,'Attendance',r.id,'CREATE',null,r); return r; },
    update(id,patch,actor){ const p=DB.find('attendanceRecords',id); const r=DB.update('attendanceRecords',id,patch); DB.audit(actor,'Attendance',id,'UPDATE',p,r); return r; },
    delete(id,actor){ const p=DB.find('attendanceRecords',id); DB.audit(actor,'Attendance',id,'DELETE',p,null); return DB.delete('attendanceRecords',id); },
    checkout(id,time,actor){
      const r = DB.find('attendanceRecords',id);
      if (!r) return null;
      const prev  = { ...r };
      const days  = r.date ? Math.max(0, Math.round((new Date(_localDate() + 'T00:00:00') - new Date(r.date + 'T00:00:00')) / 86400000)) : 0;
      const hours = r.checkInTime && time ? _calcHours(r.checkInTime, time, days) : null;
      const updated = DB.update('attendanceRecords',id,{checkOutTime:time, hoursOnSite:hours});
      DB.audit(actor,'Attendance',id,'UPDATE',prev,updated);
      return updated;
    },
  };

  function _validActualDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const d = new Date(value + 'T00:00:00Z');
    return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === value && value >= '1950-01-01';
  }

  function _calcHours(inTime, outTime, extraDays = 0) {
    try {
      const [ih, im] = inTime.split(':').map(Number);
      const [oh, om] = outTime.split(':').map(Number);
      const mins = (oh * 60 + om) - (ih * 60 + im) + extraDays * 1440;
      return mins > 0 ? Math.round(mins / 6) / 10 : null; // hours to 1dp
    } catch { return null; }
  }

  /* ── Render ──────────────────────────────────────────────────── */
  function render(projectId) {
    setBreadcrumb([{ label: 'Site Attendance' }]);
    const today     = _localDate();
    const todayRecs = AttendanceRecords.byDate(today);
    const allRecs   = AttendanceRecords.all();
    const presentNow = todayRecs.filter(r => r.checkInTime && !r.checkOutTime).length;

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Site Attendance Register</h2>
          <div class="page-sub">Engineer check-in/out and daily headcount</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewAttendance.openAdd()`}">+ Check In</button>
        </div>
      </div>

      <!-- Today summary -->
      <div class="stats-grid csp-style-561f378bf0">
        <div class="stat-card">
          <div class="stat-label">On Site Now</div>
          <div class="stat-value csp-style-7238926958">${presentNow}</div>
          <div class="stat-sub">Checked in today, not yet out</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Today Total</div>
          <div class="stat-value">${todayRecs.length}</div>
          <div class="stat-sub">${today}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Total Records</div>
          <div class="stat-value">${allRecs.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Avg Hours/Day</div>
          <div class="stat-value">${_avgHours(allRecs)}</div>
        </div>
      </div>

      <!-- Filter bar -->
      <div class="filter-bar">
        <input class="csp-style-47b618fc66" type="search" id="att-search" placeholder="Search name, company…"
          data-csp-oninput="${sealDelegatedAction`ViewAttendance.applyFilter()`}">
        <input type="date" id="att-date" value="${today}" data-csp-onchange="${sealDelegatedAction`ViewAttendance.applyFilter()`}">
        <select id="att-role" data-csp-onchange="${sealDelegatedAction`ViewAttendance.applyFilter()`}">
          <option value="">All Roles</option>
          ${ROLES_ON_SITE.map(r=>`<option value="${r}">${r}</option>`).join('')}
        </select>
        <label class="csp-style-05974a898d">
          <input type="checkbox" id="att-on-site" data-csp-onchange="${sealDelegatedAction`ViewAttendance.applyFilter()`}"> On site only
        </label>
      </div>

      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr>
              <th>Date</th>
              <th>Name</th>
              <th>Company</th>
              <th>Role</th>
              <th>Check In</th>
              <th>Check Out</th>
              <th>Hours</th>
              <th>Status</th>
              <th></th>
            </tr></thead>
            <tbody id="att-tbody"><tr><td colspan="9" class="text-center text-muted">Loading…</td></tr></tbody>
          </table>
        </div>
        <div id="att-pagination"></div>
      </div>`);

    applyFilter();
  }

  function _avgHours(records) {
    const withHours = records.filter(r => r.hoursOnSite);
    if (!withHours.length) return '—';
    const avg = withHours.reduce((s,r) => s + (r.hoursOnSite||0), 0) / withHours.length;
    return avg.toFixed(1);
  }

  /* ── Add modal ───────────────────────────────────────────────── */
  function openAdd() {
    const today = _localDate();
    const now   = new Date().toTimeString().slice(0,5);
    const projects = DB.all('projects');

    Modal.open('Site Check-In', `
      <form class="csp-style-f1117a4a4f" id="att-form" data-csp-onsubmit="${sealDelegatedAction`ViewAttendance.save(event)`}">
        <div class="form-group">
          <label for="att-personName">Name *</label>
          <input type="text" id="att-personName" required placeholder="Full name">
        </div>
        <div class="form-group">
          <label for="att-company">Company / Organisation</label>
          <input type="text" id="att-company" placeholder="Employer or contractor name">
        </div>
        <div class="form-group">
          <label for="att-role-sel">Role on Site *</label>
          <select id="att-role-sel" required>
            ${ROLES_ON_SITE.map(r=>`<option value="${r}">${r}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="att-projectId">Project</label>
          <select id="att-projectId">
            <option value="">— none —</option>
            ${projects.map(p=>`<option value="${esc(p.id)}">${esc(p.title)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="att-date-in">Date *</label>
          <input type="date" id="att-date-in" required value="${today}">
        </div>
        <div class="form-group">
          <label for="att-checkInTime">Check-In Time *</label>
          <input type="time" id="att-checkInTime" required value="${now}">
        </div>
        <div class="form-group">
          <label for="att-checkOutTime">Check-Out Time</label>
          <input type="time" id="att-checkOutTime" placeholder="Leave blank if still on site">
        </div>
        <div class="form-group">
          <label for="att-badgeNumber">Badge / ID Number</label>
          <input type="text" id="att-badgeNumber" placeholder="Site badge or ID">
        </div>
        <div class="form-group csp-style-068a8ddc17">
          <label for="att-notes">Notes / Purpose</label>
          <textarea id="att-notes" rows="2" placeholder="e.g. Attending relay test, safety induction…"></textarea>
        </div>
        <div class="csp-style-51c655c573">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Check In</button>
        </div>
      </form>`);
  }

  function openEdit(id) {
    const r = AttendanceRecords.find(id);
    if (!r) return;
    openAdd();
    setTimeout(() => {
      document.getElementById('att-personName').value  = r.personName || '';
      document.getElementById('att-company').value     = r.company || '';
      document.getElementById('att-role-sel').value    = r.role || ROLES_ON_SITE[0];
      document.getElementById('att-projectId').value   = r.projectId || '';
      document.getElementById('att-date-in').value     = r.date || '';
      document.getElementById('att-checkInTime').value = r.checkInTime || '';
      document.getElementById('att-checkOutTime').value= r.checkOutTime || '';
      document.getElementById('att-badgeNumber').value = r.badgeNumber || '';
      document.getElementById('att-notes').value       = r.notes || '';
      const form = document.getElementById('att-form');
      if (form) form.dataset.editId = id;
    }, 50);
  }

  function save(e) {
    e.preventDefault();
    const editId = document.getElementById('att-form')?.dataset?.editId;
    const actor  = Auth.currentUser()?.id || 'system';

    const inTime  = document.getElementById('att-checkInTime')?.value;
    const outTime = document.getElementById('att-checkOutTime')?.value || null;

    const data = {
      personName:   document.getElementById('att-personName')?.value.trim(),
      company:      document.getElementById('att-company')?.value.trim() || null,
      role:         document.getElementById('att-role-sel')?.value,
      projectId:    document.getElementById('att-projectId')?.value || null,
      date:         document.getElementById('att-date-in')?.value,
      checkInTime:  inTime,
      checkOutTime: outTime,
      hoursOnSite:  outTime ? _calcHours(inTime, outTime) : null,
      badgeNumber:  document.getElementById('att-badgeNumber')?.value.trim() || null,
      notes:        document.getElementById('att-notes')?.value.trim() || null,
    };

    const { valid, errors } = Validate.check(data, {
      personName:  [Validate.required('Name')],
      role:        [Validate.required('Role')],
      date:        [Validate.required('Date')],
      checkInTime: [Validate.required('Check-In Time')],
    });
    if (!valid) { Validate.showErrors(errors, document.getElementById('att-form')); return; }

    if (!_validActualDate(data.date) || data.date > _localDate()) { toast('Enter a valid date no later than today', 'error'); return; }
    if (outTime && (outTime <= inTime || data.hoursOnSite == null)) { toast('Check-out must be after check-in on the same day', 'error'); return; }
    if (data.badgeNumber && (!/^[A-Za-z0-9][A-Za-z0-9/_-]{1,49}$/.test(data.badgeNumber) ||
      AttendanceRecords.all().some(r => r.id !== editId && String(r.badgeNumber || '').toLowerCase() === data.badgeNumber.toLowerCase()))) {
      toast('Enter a valid, unique badge number', 'error'); return;
    }
    if (data.projectId && !DB.find('projects', data.projectId)) { toast('Select an existing project', 'error'); return; }

    if (editId) { AttendanceRecords.update(editId, data, actor); toast('Record updated.', 'success'); }
    else        { AttendanceRecords.create(data, actor);          toast('Checked in.', 'success'); }

    Modal.close();
    render();
  }

  function quickCheckout(id) {
    const actor  = Auth.currentUser()?.id || 'system';
    const now    = new Date().toTimeString().slice(0,5);
    const record = AttendanceRecords.find(id);
    if (!record || record.checkOutTime) return;
    if (record.date >= _localDate() && now <= record.checkInTime) {
      toast('Check-out must be after check-in', 'error'); return;
    }
    AttendanceRecords.checkout(id, now, actor);
    toast('Checked out.', 'success');
    render();
  }

  function applyFilter(resetPage = false) {
    if (resetPage) Paginator.resetPage('attendance');
    const q       = (document.getElementById('att-search')?.value || '').toLowerCase().trim();
    const dateVal = document.getElementById('att-date')?.value || '';
    const roleVal = document.getElementById('att-role')?.value || '';
    const onSite  = document.getElementById('att-on-site')?.checked;

    let list = AttendanceRecords.all();
    if (q)       list = list.filter(r => [r.personName||'',r.company||''].some(f=>f.toLowerCase().includes(q)));
    if (dateVal) list = list.filter(r => r.date === dateVal);
    if (roleVal) list = list.filter(r => r.role === roleVal);
    if (onSite)  list = list.filter(r => r.checkInTime && !r.checkOutTime);

    list = list.sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')));
    const page = Paginator.paginate(list, 'attendance');

    const tbody = document.getElementById('att-tbody');
    if (!tbody) return;
    if (page.items.length === 0) { tbody.innerHTML = '<tr><td colspan="9" class="text-center text-muted">No records found.</td></tr>'; return; }

    tbody.innerHTML = page.items.map(r => {
      const onSiteNow = r.checkInTime && !r.checkOutTime;
      return `<tr>
        <td>${Fmt.date(r.date)}</td>
        <td>${esc(r.personName)}</td>
        <td>${esc(r.company||'—')}</td>
        <td>${esc(r.role||'—')}</td>
        <td>${r.checkInTime||'—'}</td>
        <td>${r.checkOutTime||'—'}</td>
        <td>${r.hoursOnSite != null ? r.hoursOnSite + ' h' : '—'}</td>
        <td>${onSiteNow ? '<span class="badge badge-green">On Site</span>' : '<span class="badge badge-gray">Left</span>'}</td>
        <td class="csp-style-86abdab991">
          ${onSiteNow ? `<button class="btn btn-xs btn-primary" data-csp-onclick="${sealDelegatedAction`ViewAttendance.quickCheckout('${r.id}')`}">Check Out</button>` : ''}
          <button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewAttendance.openEdit('${r.id}')`}">Edit</button>
          ${Auth.canDelete(r) ? `<button class="btn btn-xs btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewAttendance.confirmDelete('${r.id}')`}">Del</button>` : ''}
        </td>
      </tr>`;
    }).join('');

    const pag = document.getElementById('att-pagination');
    if (pag) pag.innerHTML = Paginator.renderBar(page, 'attendance', 'ViewAttendance.goPage');
  }

  function goPage(key, p) {
    Paginator.setPage(key, p);
    applyFilter();
  }

  function confirmDelete(id) {
    const r = AttendanceRecords.find(id);
    if (!r || Auth.refuseDelete(r)) return;
    Modal.open('Confirm Delete', `
      <p>Delete attendance record for <strong>${esc(r.personName)}</strong> on <strong>${Fmt.date(r.date)}</strong>?</p>
      <div class="csp-style-b28325de19">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewAttendance._doDelete('${id}')`}">Delete</button>
      </div>`);
  }

  function _doDelete(id) {
    AttendanceRecords.delete(id, Auth.currentUser()?.id||'system');
    Modal.close();
    toast('Record deleted.', 'success');
    render();
  }

  return { render, openAdd, openEdit, save, quickCheckout, applyFilter, goPage, confirmDelete, _doDelete };
})();
