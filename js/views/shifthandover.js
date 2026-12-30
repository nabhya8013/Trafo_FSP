/**
 * views/shifthandover.js — End-of-Shift Handover Log
 *
 * Tracks what happened each shift and what is outstanding for the incoming team.
 * Supports DRAFT → HANDED_OVER → ACKNOWLEDGED workflow with full audit trail.
 *
 * Table: shiftHandovers
 * Fields: id, handoverCode, projectId, workOrderId, shiftType, shiftDate,
 *         handingOverById, takingOverById, weatherSummary, workCompleted,
 *         workInProgress, outstandingWork, safetyStatus, isolationsInPlace,
 *         equipmentStatus, incidentsOccurred, incidentDetails, materialsUsed,
 *         manpowerCount, notes, status, acknowledgedAt, createdAt, updatedAt
 */

const ViewShiftHandover = globalThis.ViewShiftHandover = (() => {

  const SHIFT_TYPES = ['DAY', 'NIGHT', 'GENERAL'];

  const SHIFT_ICONS = {
    DAY:     '☀️',
    NIGHT:   '🌙',
    GENERAL: '🔄',
  };

  const SAFETY_STATUSES = ['CLEAR', 'CAUTION', 'HAZARD_PRESENT'];

  const HANDOVER_STATUSES = ['DRAFT', 'HANDED_OVER', 'ACKNOWLEDGED'];

  /* ── Helpers ─────────────────────────────────────────────────────────── */

  function nowIso() { return new Date().toISOString(); }

  function todayStr() { return new Date().toISOString().slice(0, 10); }

  function fmtDate(str) {
    if (!str) return '—';
    return new Date(str).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  function fmtDateTime(str) {
    if (!str) return '—';
    return new Date(str).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function userName(userId) {
    if (!userId) return '—';
    const u = DB.find('users', userId);
    return u ? esc(u.fullName) : '—';
  }

  function nextHandoverCode() {
    const all = DB.all('shiftHandovers');
    const nums = all
      .map(h => parseInt((h.handoverCode || '').replace('SHO-', ''), 10))
      .filter(n => !isNaN(n));
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return 'SHO-' + String(next).padStart(3, '0');
  }

  function safetyBadge(status) {
    const map = {
      CLEAR:           '<span class="badge badge-success">CLEAR</span>',
      CAUTION:         '<span class="badge badge-warning">CAUTION</span>',
      HAZARD_PRESENT:  '<span class="badge badge-danger">HAZARD PRESENT</span>',
    };
    return map[status] || `<span class="badge badge-outline">${status || '—'}</span>`;
  }

  function statusBadge(status) {
    const map = {
      DRAFT:       '<span class="badge badge-outline">DRAFT</span>',
      HANDED_OVER: '<span class="badge badge-warning">HANDED OVER</span>',
      ACKNOWLEDGED:'<span class="badge badge-success">ACKNOWLEDGED</span>',
    };
    return map[status] || `<span class="badge badge-outline">${status || '—'}</span>`;
  }

  function handoversForProject(projectId) {
    return DB.filter('shiftHandovers', h => h.projectId === projectId)
      .sort((a, b) => String(b.shiftDate || '').localeCompare(String(a.shiftDate || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  function woOptions(projectId, selectedId) {
    const wos = DB.filter('workOrders', w => w.projectId === projectId);
    return `<option value="">— None —</option>` +
      wos.map(w => `<option value="${w.id}" ${selectedId === w.id ? 'selected' : ''}>${w.workOrderCode}</option>`).join('');
  }

  /* Only people who can open this page can hand over or take over a shift. */
  function _shiftUsers(selectedId) {
    const allowed = Auth.roles('manageOperations');
    return DB.all('users').filter(u => u.id === selectedId || (u.isActive
      && (allowed.includes(u.role) || (u.extraRoles || []).some(r => r !== 'ADMIN' && allowed.includes(r)))));
  }

  function _canAcknowledge(h) {
    const u = Auth.currentUser();
    if (!u || h.status !== 'HANDED_OVER' || u.id === h.handingOverById) return false;
    if (!h.handingOverById && Auth.wrote(h)) return false;
    return !h.takingOverById || h.takingOverById === u.id;
  }

  function userOptions(selectedId) {
    const users = _shiftUsers(selectedId);
    return `<option value="">— None —</option>` + unlistedPerson(selectedId, users) +
      users.map(u => `<option value="${u.id}" ${u.id === selectedId ? 'selected' : ''}>${esc(u.fullName)}</option>`).join('');
  }

  function section(label, value) {
    if (!value) return '';
    return `<div class="csp-style-363cdaa22c">
      <div class="csp-style-6489488e98">${label}</div>
      <div class="csp-style-f9e147cccf">${esc(value)}</div>
    </div>`;
  }

  /* ── Public: render ──────────────────────────────────────────────────── */

  function render(projectId) {
    if (projectId) { renderForProject(projectId); return; }
    renderPicker();
  }

  /* ── Project picker ──────────────────────────────────────────────────── */

  function renderPicker() {
    setBreadcrumb([{ label: 'Shift Handovers' }]);
    const projects = Projects.all();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Shift Handover Log</div>
          <div class="page-sub">End-of-shift handover records — select a project to view or add handovers</div>
        </div>
      </div>

      ${projects.length === 0
        ? `<div class="empty-state"><p>No projects found. Create a project first.</p></div>`
        : `<div class="card csp-style-811b697b85">
            <table class="data-table">
              <thead><tr>
                <th>Project</th>
                <th>Client</th>
                <th>Status</th>
                <th class="csp-style-91a87015f4">Handovers</th>
                <th class="csp-style-91a87015f4">Pending ACK</th>
                <th>Latest Handover</th>
                <th>Actions</th>
              </tr></thead>
              <tbody>
                ${projects.map(p => {
                  const hlist   = handoversForProject(p.id);
                  const pending = hlist.filter(h => h.status === 'HANDED_OVER').length;
                  const latest  = hlist.length > 0 ? fmtDate(hlist[0].shiftDate) : '—';
                  return `<tr>
                    <td>
                      <div class="csp-style-1e5fd36772"
                           data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.render('${p.id}')`}">${p.projectCode}</div>
                      <div class="csp-style-9bddc2db7a">${esc(p.title)}</div>
                    </td>
                    <td class="csp-style-9bcd21d223">${esc(p.clientName || '—')}</td>
                    <td>${statusBadge(p.status)}</td>
                    <td class="csp-style-0ee3f89e5b">${hlist.length}</td>
                    <td class="csp-style-91a87015f4">
                      ${pending > 0
                        ? `<span class="badge badge-warning">${pending}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td class="csp-style-9bcd21d223">${latest}</td>
                    <td>
                      <div class="csp-style-ea2b78113f">
                        <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.render('${p.id}')`}">Open →</button>
                        <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.openAddModal('${p.id}')`}">+ Handover</button>
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
    `);
  }

  /* ── Timeline for a project ──────────────────────────────────────────── */

  function renderForProject(projectId) {
    const project = Projects.find(projectId);
    if (!project) { toast('Project not found', 'danger'); render(); return; }

    const handovers = handoversForProject(projectId);
    const u = Auth.currentUser();

    setBreadcrumb([
      { label: 'Shift Handovers', href: '/shifthandover' },
      { label: project.projectCode },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Shift Handovers — ${project.projectCode}</div>
          <div class="page-sub">${esc(project.title)}${project.clientName ? ' · ' + project.clientName : ''}${project.substationName ? ' · ' + project.substationName : ''}</div>
        </div>
        <div class="csp-style-dd5596e165">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.render()`}">← All Projects</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.openAddModal('${projectId}')`}">+ New Handover</button>
        </div>
      </div>

      ${handovers.length === 0
        ? `<div class="empty-state">
             <p>No shift handovers recorded for this project yet.</p>
             <button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.openAddModal('${projectId}')`}">+ Create First Handover</button>
           </div>`
        : `<div class="csp-style-875c5d4f57">
             ${handovers.map(h => {
               const isDraft      = h.status === 'DRAFT';
               const shiftIcon    = SHIFT_ICONS[h.shiftType] || '';
               return `<div class="card" data-csp-style="padding:1.25rem; border-left:4px solid ${h.safetyStatus === 'HAZARD_PRESENT' ? 'var(--color-danger)' : h.safetyStatus === 'CAUTION' ? 'var(--color-warning)' : 'var(--color-success)'}">
                 <div class="csp-style-6fb81704d2">
                   <div class="csp-style-eeb8c10b07">
                     <div class="csp-style-0da0f77a02">
                       <span class="csp-style-450d310501">${shiftIcon}</span>
                       <span class="font-mono csp-style-bddea8f8d1">${h.handoverCode || '—'}</span>
                       <span class="csp-style-6c6ece5e79">${fmtDate(h.shiftDate)}</span>
                       <span class="badge badge-outline">${h.shiftType}</span>
                       ${safetyBadge(h.safetyStatus)}
                       ${statusBadge(h.status)}
                     </div>
                     <div class="csp-style-e54c03f6f3">
                       <span>Handing Over: <strong class="csp-style-1c9c449e0e">${userName(h.handingOverById)}</strong></span>
                       ${h.takingOverById ? `<span>Taking Over: <strong class="csp-style-1c9c449e0e">${userName(h.takingOverById)}</strong></span>` : ''}
                       ${h.manpowerCount != null ? `<span>👷 ${h.manpowerCount} workers</span>` : ''}
                       ${h.incidentsOccurred ? `<span class="badge badge-danger csp-style-0da13144de">⚠ Incident Recorded</span>` : ''}
                     </div>
                   </div>
                   <div class="csp-style-1f22dcfea4">
                     <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.renderDetail('${h.id}')`}">View</button>
                     ${isDraft ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.openEditModal('${h.id}')`}">Edit</button>` : ''}
                     ${isDraft ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.handOver('${h.id}')`}">Hand Over</button>` : ''}
                     ${_canAcknowledge(h) ? `<button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.acknowledge('${h.id}')`}">Acknowledge</button>` : ''}
                     <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.printHandover('${h.id}')`}">🖨 Print</button>
                   </div>
                 </div>
               </div>`;
             }).join('')}
           </div>`}
    `);
  }

  /* ── Detail view ─────────────────────────────────────────────────────── */

  function renderDetail(handoverId) {
    const h = DB.find('shiftHandovers', handoverId);
    if (!h) { toast('Handover record not found', 'danger'); render(); return; }

    const project = Projects.find(h.projectId);
    const wo      = h.workOrderId ? WorkOrders.find(h.workOrderId) : null;
    const u       = Auth.currentUser();

    setBreadcrumb([
      { label: 'Shift Handovers', href: '/shifthandover' },
      { label: project ? project.projectCode : h.projectId, href: `/shifthandover/${h.projectId}` },
      { label: h.handoverCode || '—' },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">${SHIFT_ICONS[h.shiftType] || ''} ${h.handoverCode || '—'} —${fmtDate(h.shiftDate)}</div>
          <div class="page-sub">${project ? project.projectCode + ' · ' + project.title : h.projectId}${wo ? ' · WO: ' + wo.workOrderCode : ''}</div>
        </div>
        <div class="csp-style-e3065d76ff">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.render('${h.projectId}')`}">← Back</button>
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.printHandover('${h.id}')`}">🖨 Print</button>
          ${h.status === 'DRAFT' ? `<button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.openEditModal('${h.id}')`}">Edit</button>` : ''}
          ${h.status === 'DRAFT' ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.handOver('${h.id}')`}">Hand Over</button>` : ''}
          ${_canAcknowledge(h) ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewShiftHandover.acknowledge('${h.id}')`}">Acknowledge Handover</button>` : ''}
        </div>
      </div>

      <div class="csp-style-f71b4817d8">
        ${statusBadge(h.status)}
        ${safetyBadge(h.safetyStatus)}
        <span class="badge badge-outline">${SHIFT_ICONS[h.shiftType] || ''} ${h.shiftType}</span>
        ${h.acknowledgedAt ? `<span class="csp-style-bddea8f8d1">Acknowledged ${fmtDateTime(h.acknowledgedAt)}</span>` : ''}
        ${h.incidentsOccurred ? `<span class="badge badge-danger">⚠ Incident Recorded</span>` : ''}
      </div>

      <div class="csp-style-b9d22c4a7a">

        <!-- Left: KPI cards -->
        <div class="csp-style-875c5d4f57">

          <div class="card csp-style-a88071cf58">
            <div class="csp-style-2d9acf363d">Shift Information</div>
            <div class="csp-style-101686131f">
              <div>
                <div class="csp-style-9b85ff3b82">Shift Type</div>
                <div class="csp-style-eed0f8fb89">${SHIFT_ICONS[h.shiftType] || ''} ${h.shiftType}</div>
              </div>
              <div>
                <div class="csp-style-9b85ff3b82">Shift Date</div>
                <div class="csp-style-eed0f8fb89">${fmtDate(h.shiftDate)}</div>
              </div>
              <div>
                <div class="csp-style-9b85ff3b82">Handing Over</div>
                <div class="csp-style-eed0f8fb89">${userName(h.handingOverById)}</div>
              </div>
              <div>
                <div class="csp-style-9b85ff3b82">Taking Over</div>
                <div class="csp-style-eed0f8fb89">${h.takingOverById ? userName(h.takingOverById) : `<span class="csp-style-e5242a0e2c">Not yet assigned</span>`}</div>
              </div>
            </div>
          </div>

          <div class="card csp-style-a88071cf58">
            <div class="csp-style-2d9acf363d">Site Status</div>
            <div class="csp-style-101686131f">
              <div>
                <div class="csp-style-9b85ff3b82">Manpower</div>
                <div class="csp-style-eed0f8fb89">${h.manpowerCount != null ? h.manpowerCount + ' workers' : '—'}</div>
              </div>
              <div>
                <div class="csp-style-9b85ff3b82">Safety Status</div>
                <div>${safetyBadge(h.safetyStatus)}</div>
              </div>
              <div class="csp-style-94a5b4629f">
                <div class="csp-style-9b85ff3b82">Incident Occurred</div>
                <div data-csp-style="font-weight:600; color:${h.incidentsOccurred ? 'var(--color-danger)' : 'var(--color-success)'}">${h.incidentsOccurred ? '⚠ Yes — see details below' : 'No incidents'}</div>
              </div>
            </div>
          </div>

          ${h.weatherSummary ? `<div class="card csp-style-a88071cf58">
            <div class="csp-style-3ecb95ed5b">Weather Summary</div>
            <div class="csp-style-b93b0c46b4">${h.weatherSummary}</div>
          </div>` : ''}

        </div>

        <!-- Right: narrative sections -->
        <div class="card csp-style-a88071cf58">
          ${section('Work Completed This Shift', h.workCompleted)}
          ${section('Work In Progress', h.workInProgress)}
          ${section('Outstanding Work for Next Shift', h.outstandingWork)}
          ${section('Isolations / LOTO In Place', h.isolationsInPlace)}
          ${section('Equipment Status', h.equipmentStatus)}
          ${section('Materials Used', h.materialsUsed)}
          ${h.incidentsOccurred && h.incidentDetails ? `
            <div class="csp-style-58f2d42a62">
              <div class="csp-style-f77598197b">⚠ Incident Details</div>
              <div class="csp-style-6a6f0dc553">${h.incidentDetails}</div>
            </div>` : ''}
          ${section('Additional Notes', h.notes)}
          ${!h.workCompleted && !h.workInProgress && !h.outstandingWork && !h.isolationsInPlace && !h.equipmentStatus && !h.materialsUsed && !h.notes
            ? `<div class="csp-style-3903f1c4d7">No narrative fields recorded.</div>`
            : ''}
        </div>

      </div>
    `);
  }

  /* ── Add modal ───────────────────────────────────────────────────────── */

  function openAddModal(projectId) {
    const project = Projects.find(projectId);
    if (!project) { toast('Project not found', 'danger'); return; }
    const u = Auth.currentUser();

    const shiftTypeOptions = SHIFT_TYPES.map(t =>
      `<option value="${t}">${SHIFT_ICONS[t]} ${t}</option>`
    ).join('');

    const safetyOptions = '<option value="">Select safety status</option>' + SAFETY_STATUSES.map(s =>
      `<option value="${s}">${s.replace(/_/g, ' ')}</option>`
    ).join('');

    Modal.open(`New Shift Handover — ${project.projectCode}`, `
      <form id="sho-add-form" data-csp-onsubmit="${sealDelegatedAction`event.preventDefault(); ViewShiftHandover.createHandover('${projectId}')`}">

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="sho-shift-type" class="form-label">Shift Type *</label>
            <select id="sho-shift-type" class="form-control" required>${shiftTypeOptions}</select>
          </div>
          <div class="form-group">
            <label for="sho-shift-date" class="form-label">Shift Date *</label>
            <input id="sho-shift-date" type="date" class="form-control" value="${todayStr()}" required>
          </div>
        </div>

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="sho-handing-over" class="form-label">Handing Over By *</label>
            <select id="sho-handing-over" class="form-control" required>
              ${_shiftUsers(u.id).map(x =>
                `<option value="${x.id}" ${x.id === u.id ? 'selected' : ''}>${esc(x.fullName)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="sho-taking-over" class="form-label">Taking Over By (optional)</label>
            <select id="sho-taking-over" class="form-control">
              ${userOptions(null)}
            </select>
          </div>
        </div>

        <div class="form-group">
          <label for="sho-wo" class="form-label">Work Order (optional)</label>
          <select id="sho-wo" class="form-control">${woOptions(projectId, null)}</select>
        </div>

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="sho-safety" class="form-label">Safety Status *</label>
            <select id="sho-safety" class="form-control" required>${safetyOptions}</select>
          </div>
          <div class="form-group">
            <label for="sho-manpower" class="form-label">Manpower Count</label>
            <input id="sho-manpower" type="number" min="0" class="form-control" placeholder="e.g. 8">
          </div>
        </div>

        <div class="form-group">
          <label for="sho-weather" class="form-label">Weather Summary</label>
          <input id="sho-weather" type="text" class="form-control" placeholder="e.g. Hot and dry, 38°C, no wind">
        </div>

        <div class="form-group">
          <label for="sho-completed" class="form-label">Work Completed This Shift</label>
          <textarea id="sho-completed" class="form-control" rows="3" placeholder="Summarise what was achieved during this shift…"></textarea>
        </div>

        <div class="form-group">
          <label for="sho-wip" class="form-label">Work In Progress</label>
          <textarea id="sho-wip" class="form-control" rows="2" placeholder="Tasks currently underway and their state…"></textarea>
        </div>

        <div class="form-group">
          <label for="sho-outstanding" class="form-label">Outstanding Work for Next Shift</label>
          <textarea id="sho-outstanding" class="form-control" rows="2" placeholder="What must be picked up by the incoming team…"></textarea>
        </div>

        <div class="form-group">
          <label for="sho-isolations" class="form-label">Isolations / LOTO In Place</label>
          <textarea id="sho-isolations" class="form-control" rows="2" placeholder="List all active lockouts, tags, or isolations…"></textarea>
        </div>

        <div class="form-group">
          <label for="sho-equipment" class="form-label">Equipment Status</label>
          <textarea id="sho-equipment" class="form-control" rows="2" placeholder="Current condition of transformer and associated equipment…"></textarea>
        </div>

        <div class="form-group">
          <label for="sho-materials" class="form-label">Materials Used</label>
          <textarea id="sho-materials" class="form-control" rows="2" placeholder="Materials and consumables consumed this shift…"></textarea>
        </div>

        <div class="form-group">
          <label class="form-label csp-style-45de365fb1">
            <input id="sho-incidents" type="checkbox" data-csp-onchange="${sealDelegatedAction`document.getElementById('sho-incident-details-wrap').style.display=this.checked?'block':'none'`}">
            Incidents occurred this shift
          </label>
        </div>

        <div class="csp-style-6b99de8b69" id="sho-incident-details-wrap">
          <div class="alert alert-danger csp-style-0007a4b3d5">
            <strong>⚠ Incident recorded.</strong> Provide full details below. A separate incident report should also be raised.
          </div>
          <div class="form-group">
            <label for="sho-incident-details" class="form-label">Incident Details *</label>
            <textarea id="sho-incident-details" class="form-control" rows="3" placeholder="Describe what happened, who was involved, and immediate actions taken…"></textarea>
          </div>
        </div>

        <div class="form-group">
          <label for="sho-notes" class="form-label">Additional Notes</label>
          <textarea id="sho-notes" class="form-control" rows="2" placeholder="Any other information for the incoming team…"></textarea>
        </div>

        <div class="csp-style-93cad0d4e3">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Handover</button>
        </div>
      </form>
    `, 'lg');
  }

  /* ── Create handover ─────────────────────────────────────────────────── */

  function createHandover(projectId) {
    const shiftType   = document.getElementById('sho-shift-type')?.value;
    const shiftDate   = document.getElementById('sho-shift-date')?.value;
    const handingById = document.getElementById('sho-handing-over')?.value;
    const takingById  = document.getElementById('sho-taking-over')?.value || null;
    const woId        = document.getElementById('sho-wo')?.value || null;
    const safety      = document.getElementById('sho-safety')?.value;
    const manpower    = parseInt(document.getElementById('sho-manpower')?.value, 10);
    const weather     = document.getElementById('sho-weather')?.value?.trim() || null;
    const completed   = document.getElementById('sho-completed')?.value?.trim() || null;
    const wip         = document.getElementById('sho-wip')?.value?.trim() || null;
    const outstanding = document.getElementById('sho-outstanding')?.value?.trim() || null;
    const isolations  = document.getElementById('sho-isolations')?.value?.trim() || null;
    const equipment   = document.getElementById('sho-equipment')?.value?.trim() || null;
    const materials   = document.getElementById('sho-materials')?.value?.trim() || null;
    const incidents   = document.getElementById('sho-incidents')?.checked || false;
    const incidentDet = document.getElementById('sho-incident-details')?.value?.trim() || null;
    const notes       = document.getElementById('sho-notes')?.value?.trim() || null;

    if (!shiftType || !shiftDate || !handingById || !safety) {
      toast('Please fill in all required fields', 'error');
      return;
    }
    if (takingById && handingById === takingById) {
      toast('Handing over and taking over must be different users', 'danger'); return;
    }
    if (shiftDate > todayStr()) { toast('Shift date cannot be in the future', 'danger'); return; }
    if (!Number.isNaN(manpower) && (manpower < 0 || !Number.isInteger(Number(document.getElementById('sho-manpower')?.value)))) {
      toast('Manpower must be a non-negative whole number', 'danger'); return;
    }
    if (incidents && !incidentDet) {
      toast('Please provide incident details', 'error');
      return;
    }

    const u = Auth.currentUser();
    const now = nowIso();
    const newRecord = {
      handoverCode:      nextHandoverCode(),
      projectId,
      workOrderId:       woId,
      shiftType,
      shiftDate,
      handingOverById:   handingById,
      takingOverById:    takingById,
      weatherSummary:    weather,
      workCompleted:     completed,
      workInProgress:    wip,
      outstandingWork:   outstanding,
      safetyStatus:      safety,
      isolationsInPlace: isolations,
      equipmentStatus:   equipment,
      incidentsOccurred: incidents,
      incidentDetails:   incidents ? incidentDet : null,
      materialsUsed:     materials,
      manpowerCount:     isNaN(manpower) ? null : manpower,
      notes,
      status:            'DRAFT',
      acknowledgedAt:    null,
      createdAt:         now,
      updatedAt:         now,
    };

    const rec = DB.insert('shiftHandovers', newRecord);
    DB.audit(u.id, 'ShiftHandover', rec.id, 'CREATE', null, newRecord);
    toast('Handover logged ✓', 'success');
    Modal.close();
    renderForProject(projectId);
  }

  /* ── Edit modal ──────────────────────────────────────────────────────── */

  function openEditModal(handoverId) {
    const h = DB.find('shiftHandovers', handoverId);
    if (!h) { toast('Handover not found', 'danger'); return; }
    if (h.status !== 'DRAFT') { toast('Only DRAFT handovers can be edited', 'danger'); return; }

    const project = Projects.find(h.projectId);

    const shiftTypeOptions = SHIFT_TYPES.map(t =>
      `<option value="${t}" ${t === h.shiftType ? 'selected' : ''}>${SHIFT_ICONS[t]} ${t}</option>`
    ).join('');

    const safetyOptions = SAFETY_STATUSES.map(s =>
      `<option value="${s}" ${s === h.safetyStatus ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`
    ).join('');

    Modal.open(`Edit Handover — ${h.handoverCode}`, `
      <form id="sho-edit-form" data-csp-onsubmit="${sealDelegatedAction`event.preventDefault(); ViewShiftHandover.updateHandover('${handoverId}')`}">

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="sho-e-shift-type" class="form-label">Shift Type *</label>
            <select id="sho-e-shift-type" class="form-control" required>${shiftTypeOptions}</select>
          </div>
          <div class="form-group">
            <label for="sho-e-shift-date" class="form-label">Shift Date *</label>
            <input id="sho-e-shift-date" type="date" class="form-control" value="${h.shiftDate}" required>
          </div>
        </div>

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="sho-e-handing-over" class="form-label">Handing Over By *</label>
            <select id="sho-e-handing-over" class="form-control" required>
              ${unlistedPerson(h.handingOverById, _shiftUsers(h.handingOverById))}
              ${_shiftUsers(h.handingOverById).map(x =>
                `<option value="${x.id}" ${x.id === h.handingOverById ? 'selected' : ''}>${esc(x.fullName)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="sho-e-taking-over" class="form-label">Taking Over By (optional)</label>
            <select id="sho-e-taking-over" class="form-control">
              ${userOptions(h.takingOverById)}
            </select>
          </div>
        </div>

        <div class="form-group">
          <label for="sho-e-wo" class="form-label">Work Order (optional)</label>
          <select id="sho-e-wo" class="form-control">${woOptions(h.projectId, h.workOrderId)}</select>
        </div>

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="sho-e-safety" class="form-label">Safety Status *</label>
            <select id="sho-e-safety" class="form-control" required>${safetyOptions}</select>
          </div>
          <div class="form-group">
            <label for="sho-e-manpower" class="form-label">Manpower Count</label>
            <input id="sho-e-manpower" type="number" min="0" class="form-control" value="${h.manpowerCount != null ? h.manpowerCount : ''}">
          </div>
        </div>

        <div class="form-group">
          <label for="sho-e-weather" class="form-label">Weather Summary</label>
          <input id="sho-e-weather" type="text" class="form-control" value="${esc(h.weatherSummary || '')}">
        </div>

        <div class="form-group">
          <label for="sho-e-completed" class="form-label">Work Completed This Shift</label>
          <textarea id="sho-e-completed" class="form-control" rows="3">${esc(h.workCompleted || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="sho-e-wip" class="form-label">Work In Progress</label>
          <textarea id="sho-e-wip" class="form-control" rows="2">${esc(h.workInProgress || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="sho-e-outstanding" class="form-label">Outstanding Work for Next Shift</label>
          <textarea id="sho-e-outstanding" class="form-control" rows="2">${esc(h.outstandingWork || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="sho-e-isolations" class="form-label">Isolations / LOTO In Place</label>
          <textarea id="sho-e-isolations" class="form-control" rows="2">${esc(h.isolationsInPlace || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="sho-e-equipment" class="form-label">Equipment Status</label>
          <textarea id="sho-e-equipment" class="form-control" rows="2">${esc(h.equipmentStatus || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="sho-e-materials" class="form-label">Materials Used</label>
          <textarea id="sho-e-materials" class="form-control" rows="2">${esc(h.materialsUsed || '')}</textarea>
        </div>

        <div class="form-group">
          <label class="form-label csp-style-45de365fb1">
            <input id="sho-e-incidents" type="checkbox" ${h.incidentsOccurred ? 'checked' : ''}
              data-csp-onchange="${sealDelegatedAction`document.getElementById('sho-e-incident-wrap').style.display=this.checked?'block':'none'`}">
            Incidents occurred this shift
          </label>
        </div>

        <div id="sho-e-incident-wrap" data-csp-style="display:${h.incidentsOccurred ? 'block' : 'none'}">
          <div class="alert alert-danger csp-style-0007a4b3d5">
            <strong>⚠ Incident recorded.</strong> Provide full details below.
          </div>
          <div class="form-group">
            <label for="sho-e-incident-details" class="form-label">Incident Details *</label>
            <textarea id="sho-e-incident-details" class="form-control" rows="3">${esc(h.incidentDetails || '')}</textarea>
          </div>
        </div>

        <div class="form-group">
          <label for="sho-e-notes" class="form-label">Additional Notes</label>
          <textarea id="sho-e-notes" class="form-control" rows="2">${esc(h.notes || '')}</textarea>
        </div>

        <div class="csp-style-93cad0d4e3">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Changes</button>
        </div>
      </form>
    `, 'lg');
  }

  /* ── Update handover ─────────────────────────────────────────────────── */

  function updateHandover(handoverId) {
    const h = DB.find('shiftHandovers', handoverId);
    if (!h) { toast('Handover not found', 'danger'); return; }
    if (h.status !== 'DRAFT') { toast('Only DRAFT handovers can be edited', 'danger'); return; }

    const incidents = document.getElementById('sho-e-incidents')?.checked || false;
    const incidentDet = document.getElementById('sho-e-incident-details')?.value?.trim() || null;

    if (incidents && !incidentDet) {
      toast('Please provide incident details', 'error');
      return;
    }

    const handing = document.getElementById('sho-e-handing-over')?.value;
    const taking = document.getElementById('sho-e-taking-over')?.value;
    if (taking && handing === taking) { toast('Handing over and taking over must be different users', 'danger'); return; }
    if (document.getElementById('sho-e-shift-date')?.value > todayStr()) { toast('Shift date cannot be in the future', 'danger'); return; }
    const rawManpower = document.getElementById('sho-e-manpower')?.value;
    if (rawManpower && (!/^\d+$/.test(rawManpower) || !Number.isSafeInteger(Number(rawManpower)))) {
      toast('Manpower must be a non-negative whole number', 'danger'); return;
    }
    const manpower = parseInt(rawManpower, 10);
    const u = Auth.currentUser();
    const prev = { ...h };
    const patch = {
      shiftType:         document.getElementById('sho-e-shift-type')?.value,
      shiftDate:         document.getElementById('sho-e-shift-date')?.value,
      handingOverById:   document.getElementById('sho-e-handing-over')?.value,
      takingOverById:    document.getElementById('sho-e-taking-over')?.value || null,
      workOrderId:       document.getElementById('sho-e-wo')?.value || null,
      safetyStatus:      document.getElementById('sho-e-safety')?.value,
      manpowerCount:     isNaN(manpower) ? null : manpower,
      weatherSummary:    document.getElementById('sho-e-weather')?.value?.trim() || null,
      workCompleted:     document.getElementById('sho-e-completed')?.value?.trim() || null,
      workInProgress:    document.getElementById('sho-e-wip')?.value?.trim() || null,
      outstandingWork:   document.getElementById('sho-e-outstanding')?.value?.trim() || null,
      isolationsInPlace: document.getElementById('sho-e-isolations')?.value?.trim() || null,
      equipmentStatus:   document.getElementById('sho-e-equipment')?.value?.trim() || null,
      materialsUsed:     document.getElementById('sho-e-materials')?.value?.trim() || null,
      incidentsOccurred: incidents,
      incidentDetails:   incidents ? incidentDet : null,
      notes:             document.getElementById('sho-e-notes')?.value?.trim() || null,
      updatedAt:         nowIso(),
    };

    DB.update('shiftHandovers', handoverId, patch);
    DB.audit(u.id, 'ShiftHandover', handoverId, 'UPDATE', prev, { ...h, ...patch });
    Modal.close();
    toast('Handover updated ✓', 'success');
    renderForProject(h.projectId);
  }

  /* ── Hand over ───────────────────────────────────────────────────────── */

  function handOver(handoverId) {
    const h = DB.find('shiftHandovers', handoverId);
    if (!h) { toast('Handover not found', 'danger'); return; }
    if (h.status !== 'DRAFT') { toast('Only DRAFT handovers can be handed over', 'danger'); return; }

    if (!h.handingOverById || !h.safetyStatus || !h.shiftDate || h.shiftDate > todayStr() ||
        (h.takingOverById && h.takingOverById === h.handingOverById) ||
        (h.incidentsOccurred && !h.incidentDetails?.trim())) {
      toast('Complete the handover details and select distinct users before handing over', 'danger'); return;
    }
    const u = Auth.currentUser();
    if (!u || !Auth.canDo('manageOperations') || u.id !== h.handingOverById) {
      toast('Only the handing-over user can submit this handover', 'danger'); return;
    }
    const prev = { ...h };
    const patch = { status: 'HANDED_OVER', updatedAt: nowIso() };
    DB.update('shiftHandovers', handoverId, patch);
    DB.audit(u.id, 'ShiftHandover', handoverId, 'HANDOVER', prev, { ...h, ...patch });
    toast('Handover submitted ✓', 'success');
    renderForProject(h.projectId);
  }

  /* ── Acknowledge ─────────────────────────────────────────────────────── */

  function acknowledge(handoverId) {
    const h = DB.find('shiftHandovers', handoverId);
    if (!h) { toast('Handover not found', 'danger'); return; }
    if (h.status !== 'HANDED_OVER') { toast('Only HANDED_OVER handovers can be acknowledged', 'danger'); return; }

    const u = Auth.currentUser();
    if (!u || !Auth.canDo('manageOperations')) { toast('Permission denied', 'danger'); return; }
    if (u.id === h.handingOverById) { toast('You cannot acknowledge your own handover', 'danger'); return; }
    if (h.takingOverById && u.id !== h.takingOverById) { toast('Only the designated taking-over user can acknowledge this handover', 'danger'); return; }
    const now = nowIso();
    const prev = { ...h };
    const patch = {
      status:         'ACKNOWLEDGED',
      takingOverById: h.takingOverById || u.id,
      acknowledgedById: u.id,
      acknowledgedAt: now,
      updatedAt:      now,
    };
    DB.update('shiftHandovers', handoverId, patch);
    DB.audit(u.id, 'ShiftHandover', handoverId, 'ACKNOWLEDGE', prev, { ...h, ...patch });
    toast('Shift acknowledged ✓', 'success');
    renderForProject(h.projectId);
  }

  /* ── Print handover ──────────────────────────────────────────────────── */

  function printHandover(handoverId) {
    const h = DB.find('shiftHandovers', handoverId);
    if (!h) { toast('Handover not found', 'danger'); return; }

    const project = Projects.find(h.projectId);
    const wo      = h.workOrderId ? WorkOrders.find(h.workOrderId) : null;

    function printSection(label, value) {
      if (!value) return '';
      return `<div class="section">
        <div class="section-header">${label}</div>
        <p>${esc(value)}</p>
      </div>`;
    }

    const safetyColor = h.safetyStatus === 'CLEAR' ? '#166534' : h.safetyStatus === 'CAUTION' ? '#92400e' : '#991b1b';
    const safetyBg    = h.safetyStatus === 'CLEAR' ? '#dcfce7' : h.safetyStatus === 'CAUTION' ? '#fef3c7' : '#fee2e2';

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Shift Handover Certificate — ${esc(h.handoverCode || '—')}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; font-size: 13px; color: #1a1a1a; padding: 32px; }
    h1 { font-size: 20px; margin-bottom: 2px; }
    .sub { font-size: 12px; color: #555; margin-bottom: 20px; }
    .header-bar { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1a1a1a; padding-bottom: 12px; margin-bottom: 20px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 11px; font-weight: 600; border: 1px solid transparent; }
    .badge-draft       { background: #f3f4f6; color: #374151; border-color: #d1d5db; }
    .badge-handed-over { background: #fef3c7; color: #92400e; }
    .badge-acknowledged{ background: #dcfce7; color: #166534; }
    .safety-badge { background: ${safetyBg}; color: ${safetyColor}; padding: 4px 12px; border-radius: 6px; font-weight: 700; font-size: 12px; }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; }
    .grid4 { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 12px; margin-bottom: 20px; }
    .kpi-card { border: 1px solid #ddd; border-radius: 6px; padding: 10px; }
    .kpi-label { font-size: 10px; text-transform: uppercase; color: #888; margin-bottom: 3px; letter-spacing: .04em; }
    .kpi-value { font-size: 14px; font-weight: 700; }
    .section-header { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: #444; border-bottom: 1px solid #ccc; padding-bottom: 4px; margin-bottom: 6px; }
    .section { margin-bottom: 16px; }
    .section p { font-size: 13px; line-height: 1.6; white-space: pre-wrap; color: #333; }
    .incident-box { background: #fee2e2; border: 1px solid #fca5a5; border-radius: 6px; padding: 10px; margin-bottom: 16px; }
    .incident-box .section-header { color: #991b1b; border-bottom-color: #fca5a5; }
    .sig-row { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 32px; }
    .sig-box { border-top: 1px solid #999; padding-top: 8px; font-size: 11px; color: #555; }
    .footer { margin-top: 20px; border-top: 1px solid #ccc; padding-top: 10px; font-size: 11px; color: #888; display: flex; justify-content: space-between; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="header-bar">
    <div>
      <h1>Shift Handover Certificate</h1>
      <div class="sub">${esc(project ? project.projectCode + ' — ' + project.title : h.projectId)}${esc(project && project.substationName ? ' · ' + project.substationName : '')}</div>
      <div class="csp-style-29ba4b0e5c">
        <span class="badge badge-${h.status.toLowerCase().replace('_','-')}">${h.status.replace('_',' ')}</span>
        <strong class="csp-style-5e0faad207">${esc(h.handoverCode || '—')}</strong>
        ${wo ? `<span class="csp-style-f1fbd3339b">WO: ${esc(wo.workOrderCode)}</span>` : ''}
      </div>
    </div>
    <div class="csp-style-54c2afb7ba">
      <div class="safety-badge">${String(h.safetyStatus || '—').replace('_',' ')}</div>
      <div class="csp-style-734986868e">Safety Status</div>
    </div>
  </div>

  <div class="grid4">
    <div class="kpi-card">
      <div class="kpi-label">Shift Type</div>
      <div class="kpi-value">${SHIFT_ICONS[h.shiftType] || ''} ${esc(h.shiftType)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Shift Date</div>
      <div class="kpi-value">${fmtDate(h.shiftDate)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Manpower</div>
      <div class="kpi-value">${esc(h.manpowerCount != null ? h.manpowerCount + ' workers' : '—')}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Incidents</div>
      <div class="kpi-value" data-csp-style="color:${h.incidentsOccurred ? '#991b1b' : '#166534'}">${h.incidentsOccurred ? 'YES' : 'None'}</div>
    </div>
  </div>

  <div class="grid2">
    <div class="kpi-card">
      <div class="kpi-label">Handing Over</div>
      <div class="kpi-value">${esc(userName(h.handingOverById))}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Taking Over</div>
      <div class="kpi-value">${h.takingOverById ? userName(h.takingOverById) : '— Not yet assigned —'}</div>
    </div>
  </div>

  ${h.weatherSummary ? printSection('Weather Summary', h.weatherSummary) : ''}
  ${printSection('Work Completed This Shift', h.workCompleted)}
  ${printSection('Work In Progress', h.workInProgress)}
  ${printSection('Outstanding Work for Next Shift', h.outstandingWork)}
  ${printSection('Isolations / LOTO In Place', h.isolationsInPlace)}
  ${printSection('Equipment Status', h.equipmentStatus)}
  ${printSection('Materials Used', h.materialsUsed)}

  ${h.incidentsOccurred && h.incidentDetails ? `
  <div class="incident-box">
    <div class="section-header">⚠ Incident Details</div>
    <p>${esc(h.incidentDetails)}</p>
  </div>` : ''}

  ${printSection('Additional Notes', h.notes)}

  <div class="sig-row">
    <div class="sig-box">
      <strong>${esc(userName(h.handingOverById))}</strong><br>
      Handing Over — ${fmtDate(h.shiftDate)}
    </div>
    <div class="sig-box">
      ${h.takingOverById ? `<strong>${esc(userName(h.takingOverById))}</strong><br>Taking Over — ${h.acknowledgedAt ? fmtDateTime(h.acknowledgedAt) : 'Not yet acknowledged'}` : '<em class="csp-style-8b490eb614">Pending acknowledgement</em>'}
    </div>
  </div>

  <div class="footer">
    <span>${esc(project ? project.projectCode + ' · ' + (project.clientName || '') : '')}</span>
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
    renderDetail,
    openAddModal,
    createHandover,
    openEditModal,
    updateHandover,
    handOver,
    acknowledge,
    printHandover,
  };
})();
