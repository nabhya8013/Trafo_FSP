/**
 * views/riskassessment.js — Job Safety Analysis (JSA) / Risk Assessment
 * Risk assessments are linked per work order and track hazards with a 5×5
 * risk matrix. Supports full lifecycle: DRAFT → APPROVED → ACTIVE → SUPERSEDED.
 */

const ViewRiskAssessment = globalThis.ViewRiskAssessment = (() => {

  const STATUSES = ['DRAFT', 'APPROVED', 'ACTIVE', 'SUPERSEDED'];
  const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

  /* ── Risk matrix helpers ───────────────────────────────────────────── */
  function riskScore(likelihood, severity) {
    const s = Number(likelihood) * Number(severity);
    return Number.isFinite(s) ? s : 0;
  }

  function resScoreOf(h) {
    return riskScore(h.residualLikelihood ?? h.likelihood, h.residualSeverity ?? h.severity);
  }

  function riskLevel(score) {
    return score <= 4 ? 'LOW' : score <= 9 ? 'MEDIUM' : score <= 14 ? 'HIGH' : 'CRITICAL';
  }

  function riskColor(level) {
    return level === 'LOW' ? '#22c55e'
         : level === 'MEDIUM' ? '#f59e0b'
         : level === 'HIGH' ? '#f97316'
         : '#ef4444';
  }

  function riskBadgeStyle(level) {
    const c = riskColor(level);
    return `style="background:${c};color:#fff;padding:.15rem .5rem;border-radius:.25rem;font-size:.75rem;font-weight:600"`;
  }

  function computeOverallRisk(hazards) {
    if (!hazards || hazards.length === 0) return 'LOW';
    const worst = Math.max(...hazards.map(h => resScoreOf(h)));
    return riskLevel(worst);
  }

  function nowISO() { return new Date().toISOString(); }
  function todayDate() { return new Date().toISOString().slice(0, 10); }

  function nextRaCode() {
    return CodeSeq.next(DB.all('riskAssessments'), 'raCode', 'RA');
  }

  function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  /* ── Domain helpers ────────────────────────────────────────────────── */
  function allRAs()       { return DB.all('riskAssessments').sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))); }
  function raByWO(woId)   { return DB.filter('riskAssessments', r => r.workOrderId === woId); }

  function statusBadge(status) {
    const cls = status === 'APPROVED' ? 'badge-success'
              : status === 'ACTIVE'   ? 'badge-info'
              : status === 'SUPERSEDED' ? 'badge-outline'
              : 'badge-warning';
    return `<span class="badge ${cls}">${status}</span>`;
  }

  /* ── Render: work order picker or RA detail ─────────────────────────── */
  function render(woId) {
    if (woId) { renderForWorkOrder(woId); return; }

    setBreadcrumb([{ label: 'Risk Assessments' }]);

    const wos  = WorkOrders.all();
    const allR = allRAs();

    const rows = wos.length === 0
      ? `<tr><td colspan="6"><div class="empty-state"><p>No work orders found.</p></div></td></tr>`
      : wos.map(wo => {
          const ras    = allR.filter(r => r.workOrderId === wo.id);
          const active = ras.find(r => r.status === 'ACTIVE' || r.status === 'APPROVED');
          const level  = active ? active.overallRiskLevel : null;
          const proj   = Projects.find(wo.projectId);
          return `<tr>
            <td class="font-mono">${wo.workOrderCode}</td>
            <td>${proj ? proj.title : '—'}</td>
            <td>${wo.type ? wo.type.replace(/_/g,' ') : '—'}</td>
            <td><span class="badge badge-outline">${wo.status}</span></td>
            <td>${ras.length > 0
              ? `<span ${level ? riskBadgeStyle(level) : ''}>${level || '—'}</span> <span class="badge badge-outline">${ras.length} RA${ras.length>1?'s':''}</span>`
              : '<span class="csp-style-28567b4c91">No RA</span>'
            }</td>
            <td>
              <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.render('${wo.id}')`}">View</button>
            </td>
          </tr>`;
        }).join('');

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Risk Assessments</div>
          <div class="page-sub">Job Safety Analysis (JSA) records per work order</div>
        </div>
      </div>
      <div class="card csp-style-b9e7e46305">
        <table class="data-table">
          <thead><tr>
            <th>Work Order</th><th>Project</th><th>Type</th><th>WO Status</th><th>Risk Level</th><th></th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `);
  }

  /* ── Render: RA list for a single work order ────────────────────────── */
  function renderForWorkOrder(woId) {
    const wo = WorkOrders.find(woId);
    if (!wo) { toast('Work order not found', 'danger'); render(); return; }

    const ras = raByWO(woId).sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    setBreadcrumb([
      { label: 'Work Orders', href: '/workorders' },
      { label: wo.workOrderCode, href: `/workorders/${woId}` },
      { label: 'Risk Assessments' },
    ]);

    const canCreate = Auth.can(['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR']);

    const raRows = ras.length === 0
      ? ''
      : ras.map(ra => `
          <tr>
            <td class="font-mono">${ra.raCode}</td>
            <td>${esc(ra.title)}</td>
            <td>${ra.conductedAt || '—'}</td>
            <td><span ${riskBadgeStyle(ra.overallRiskLevel)}>${ra.overallRiskLevel}</span></td>
            <td>${ra.hazards ? ra.hazards.length : 0}</td>
            <td>${statusBadge(ra.status)}</td>
            <td>
              <button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.renderDetail('${ra.id}')`}">View</button>
            </td>
          </tr>`).join('');

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Risk Assessments — ${wo.workOrderCode}</div>
          <div class="page-sub">JSA / RA records for this work order</div>
        </div>
        <div class="csp-style-80cb878caf">
          ${canCreate ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.openCreateModal('${woId}')`}">+ New Risk Assessment</button>` : ''}
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.render()`}">← All WOs</button>
        </div>
      </div>

      ${ras.length === 0
        ? `<div class="empty-state">
             <p>No risk assessments for this work order.</p>
             ${canCreate ? `<button class="btn btn-primary csp-style-8c40c9a553" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.openCreateModal('${woId}')`}">+ Create Risk Assessment</button>` : ''}
           </div>`
        : (() => {
            const _worstLevel = ras.reduce((worst, ra) => {
              const lvlOrder = ['LOW','MEDIUM','HIGH','CRITICAL'];
              return lvlOrder.indexOf(ra.overallRiskLevel) > lvlOrder.indexOf(worst) ? ra.overallRiskLevel : worst;
            }, 'LOW');
            const _listAccent = _worstLevel === 'CRITICAL' || _worstLevel === 'HIGH' ? 'card-accent-red'
              : _worstLevel === 'MEDIUM' ? 'card-accent-yellow'
              : 'card-accent-brand';
            return `<div class="card ${_listAccent} csp-style-22a267439b">
               <table class="data-table">
                 <thead><tr>
                   <th>RA Code</th><th>Title</th><th>Date</th><th>Overall Risk</th>
                   <th>Hazards</th><th>Status</th><th></th>
                 </tr></thead>
                 <tbody>${raRows}</tbody>
               </table>
             </div>`;
          })()
      }
    `);
  }

  /* ── Render: full RA detail ──────────────────────────────────────────── */
  function renderDetail(raId) {
    const ra = DB.find('riskAssessments', raId);
    if (!ra) { toast('Risk assessment not found', 'danger'); render(); return; }

    const wo = WorkOrders.find(ra.workOrderId);
    const hazards = ra.hazards || [];
    const canApprove = Auth.can(['ADMIN', 'SERVICE_MANAGER']);

    const critCount = hazards.filter(h => riskLevel(resScoreOf(h)) === 'CRITICAL').length;
    const highCount  = hazards.filter(h => riskLevel(resScoreOf(h)) === 'HIGH').length;

    setBreadcrumb([
      { label: 'Work Orders', href: '/workorders' },
      { label: wo ? wo.workOrderCode : 'WO', href: `/workorders/${ra.workOrderId}` },
      { label: 'Risk Assessments', href: `/riskassessment/${ra.workOrderId}` },
      { label: ra.raCode },
    ]);

    const hazardRows = hazards.length === 0
      ? `<tr><td colspan="9"><div class="empty-state csp-style-0c936fa08a">No hazards recorded yet. Add the first hazard below.</div></td></tr>`
      : hazards.map((h, i) => {
          const initScore = riskScore(h.likelihood, h.severity);
          const initLevel = riskLevel(initScore);
          const resScore  = resScoreOf(h);
          const resLevel  = riskLevel(resScore);
          return `<tr>
            <td class="csp-style-28567b4c91">${i+1}</td>
            <td>${esc(h.activity || '—')}</td>
            <td>${esc(h.hazard || '—')}</td>
            <td class="csp-style-a726b01e4d">${esc(h.consequences || '—')}</td>
            <td><span ${riskBadgeStyle(initLevel)}>${initScore} ${initLevel}</span></td>
            <td class="csp-style-16283bb451">${esc(h.controls || '—')}</td>
            <td><span ${riskBadgeStyle(resLevel)}>${resScore} ${resLevel}</span></td>
            <td class="csp-style-a726b01e4d">${esc(h.responsible || '—')}</td>
            <td>
              ${ra.status === 'DRAFT'
                ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.removeHazard('${raId}','${h.id}')`}">✕</button>`
                : ''}
            </td>
          </tr>`;
        }).join('');

    const approvalBar = canApprove && !Auth.wrote(ra) && ra.status === 'DRAFT' && hazards.length > 0 ? `
      <div class="alert alert-warning csp-style-e28308fbe9">
        <span><strong>Awaiting approval.</strong> Review hazards and controls before approving.</span>
        <div class="csp-style-80cb878caf">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.approveRA('${raId}')`}">Approve RA</button>
        </div>
      </div>` : '';

    const activateBar = ra.status === 'APPROVED' && Auth.can(['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER']) ? `
      <div class="alert alert-info csp-style-e28308fbe9">
        <span>This RA is approved. Activate it to begin work.</span>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.activateRA('${raId}')`}">Activate RA</button>
      </div>` : '';

    const _raAccentCls = ra.overallRiskLevel === 'CRITICAL' || ra.overallRiskLevel === 'HIGH' ? 'card-accent-red'
      : ra.overallRiskLevel === 'MEDIUM' ? 'card-accent-yellow'
      : 'card-accent-brand';

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">${ra.raCode} — ${esc(ra.title)}</div>
          <div class="page-sub">${wo ? wo.workOrderCode : ''} · ${ra.conductedAt || ''}</div>
        </div>
        <div class="csp-style-f6f98eee07">
          ${statusBadge(ra.status)}
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.renderForWorkOrder('${ra.workOrderId}')`}">← Back</button>
          ${Auth.can(['ADMIN']) && ra.status === 'DRAFT' ? `<button class="btn btn-sm btn-danger" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.deleteRA('${raId}')`}">Delete</button>` : ''}
        </div>
      </div>

      ${approvalBar}
      ${activateBar}

      <div class="card ${_raAccentCls} csp-style-363cdaa22c">
        <div class="csp-style-a6723c5f06">
          <div>
            <div class="csp-style-d97c68fb66">Overall Risk</div>
            <span class="csp-style-318ba1f7cd" ${riskBadgeStyle(ra.overallRiskLevel)}>${ra.overallRiskLevel}</span>
          </div>
          <div>
            <div class="csp-style-d97c68fb66">Total Hazards</div>
            <div class="csp-style-0a1b87f531">${hazards.length}</div>
          </div>
          <div>
            <div class="csp-style-d97c68fb66">Critical</div>
            <div class="csp-style-f29338b298">${critCount}</div>
          </div>
          <div>
            <div class="csp-style-d97c68fb66">High</div>
            <div class="csp-style-0741d88e35">${highCount}</div>
          </div>
          <div>
            <div class="csp-style-d97c68fb66">Status</div>
            <div class="csp-style-eed0f8fb89">${ra.status}</div>
          </div>
        </div>
        ${ra.scope ? `<div class="csp-style-85b8e8660e">
          <div class="csp-style-d0eeaf0e63">Scope</div>
          <div class="csp-style-d6e47aa9df">${ra.scope}</div>
        </div>` : ''}
      </div>

      <div class="csp-style-e8ed705398">
        <div class="csp-style-1cc0caf164">Hazard Register</div>
        ${ra.status === 'DRAFT'
          ? `<button class="btn btn-primary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.openAddHazardModal('${raId}')`}">+ Add Hazard</button>`
          : ''}
      </div>

      <div class="card csp-style-b9e7e46305">
        <div class="csp-style-0ddf068bfb">
          <table class="data-table">
            <thead><tr>
              <th>#</th>
              <th>Activity</th>
              <th>Hazard</th>
              <th>Consequences</th>
              <th>Initial Risk</th>
              <th>Controls</th>
              <th>Residual Risk</th>
              <th>Responsible</th>
              <th></th>
            </tr></thead>
            <tbody>${hazardRows}</tbody>
          </table>
        </div>
      </div>

      ${ra.approvedById ? `
        <div class="csp-style-56d7f7b580">
          Approved ${ra.approvedAt ? ra.approvedAt.slice(0,10) : ''}
        </div>` : ''}
    `);
  }

  /* ── Create RA modal ────────────────────────────────────────────────── */
  function openCreateModal(woId) {
    const wo = WorkOrders.find(woId);
    if (!wo) { toast('Work order not found', 'danger'); return; }

    Modal.open('New Risk Assessment', `
      <div class="form-group">
        <label class="form-label">Work Order</label>
        <input class="form-control" value="${wo.workOrderCode}" readonly aria-label="Work Order">
      </div>
      <div class="form-group">
        <label for="ra-title" class="form-label">Title *</label>
        <input id="ra-title" class="form-control" placeholder="e.g. Transformer Installation JSA" required>
      </div>
      <div class="form-group">
        <label for="ra-scope" class="form-label">Scope</label>
        <textarea id="ra-scope" class="form-control" rows="3" placeholder="Describe the scope of this risk assessment…"></textarea>
      </div>
      <div class="form-group">
        <label for="ra-date" class="form-label">Conducted Date *</label>
        <input id="ra-date" class="form-control" type="date" value="${todayDate()}" required>
      </div>
      <div class="csp-style-762966ae72">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.createRA('${woId}')`}">Create RA</button>
      </div>
    `, 'md');
  }

  function createRA(woId) {
    const title = document.getElementById('ra-title')?.value?.trim();
    const scope = document.getElementById('ra-scope')?.value?.trim();
    const date  = document.getElementById('ra-date')?.value;

    if (!title) { toast('Title is required', 'danger'); return; }
    if (!date)  { toast('Conducted date is required', 'danger'); return; }

    const u  = Auth.currentUser();
    const now = nowISO();
    const rec = DB.insert('riskAssessments', {
      raCode:           nextRaCode(),
      workOrderId:      woId,
      title,
      scope:            scope || null,
      conductedById:    u.id,
      conductedAt:      date,
      reviewedById:     null,
      reviewedAt:       null,
      status:           'DRAFT',
      hazards:          [],
      overallRiskLevel: 'LOW',
      approvedById:     null,
      approvedAt:       null,
      createdAt:        now,
      updatedAt:        now,
    });

    const id = rec.id;
    DB.audit(u.id, 'RiskAssessment', id, 'CREATE', null, { title, woId });
    Modal.close();
    toast('Risk assessment created', 'success');
    renderDetail(id);
  }

  /* ── Add hazard modal ────────────────────────────────────────────────── */
  function openAddHazardModal(raId) {
    const ra = DB.find('riskAssessments', raId);
    if (!ra) { toast('RA not found', 'danger'); return; }

    const likelihoodOptions = [1,2,3,4,5].map(n =>
      `<option value="${n}">${n}</option>`).join('');

    Modal.open('Add Hazard', `
      <div class="form-group">
        <label for="hz-activity" class="form-label">Activity *</label>
        <input id="hz-activity" class="form-control" placeholder="e.g. HV cable termination">
      </div>
      <div class="form-group">
        <label for="hz-hazard" class="form-label">Hazard *</label>
        <input id="hz-hazard" class="form-control" placeholder="e.g. Electric shock from live conductor">
      </div>
      <div class="form-group">
        <label for="hz-consequences" class="form-label">Consequences *</label>
        <input id="hz-consequences" class="form-control" placeholder="e.g. Fatal injury, equipment damage">
      </div>

      <div class="csp-style-bf2f217d4a">
        <div class="csp-style-633e22d698">Initial Risk (before controls)</div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group csp-style-1169661891">
            <label for="hz-likelihood" class="form-label">Likelihood (1–5) *</label>
            <select id="hz-likelihood" class="form-control" data-csp-oninput="${sealDelegatedAction`ViewRiskAssessment._updatePreview()`}">
              ${likelihoodOptions}
            </select>
          </div>
          <div class="form-group csp-style-1169661891">
            <label for="hz-severity" class="form-label">Severity (1–5) *</label>
            <select id="hz-severity" class="form-control" data-csp-oninput="${sealDelegatedAction`ViewRiskAssessment._updatePreview()`}">
              ${likelihoodOptions}
            </select>
          </div>
        </div>
        <div class="csp-style-00cc35a451">
          Initial risk score: <span class="csp-style-e3ec02ace9" id="risk-preview-init">1 — <span class="csp-style-f918b2a5f3">LOW</span></span>
        </div>
      </div>

      <div class="form-group">
        <label for="hz-controls" class="form-label">Controls *</label>
        <textarea id="hz-controls" class="form-control" rows="3" placeholder="Describe risk control measures…"></textarea>
      </div>

      <div class="csp-style-bf2f217d4a">
        <div class="csp-style-633e22d698">Residual Risk (after controls)</div>
        <div class="csp-style-a0e5339fa7">
          <div class="form-group csp-style-1169661891">
            <label for="hz-res-likelihood" class="form-label">Residual Likelihood (1–5) *</label>
            <select id="hz-res-likelihood" class="form-control" data-csp-oninput="${sealDelegatedAction`ViewRiskAssessment._updatePreview()`}">
              ${likelihoodOptions}
            </select>
          </div>
          <div class="form-group csp-style-1169661891">
            <label for="hz-res-severity" class="form-label">Residual Severity (1–5) *</label>
            <select id="hz-res-severity" class="form-control" data-csp-oninput="${sealDelegatedAction`ViewRiskAssessment._updatePreview()`}">
              ${likelihoodOptions}
            </select>
          </div>
        </div>
        <div class="csp-style-00cc35a451">
          Residual risk score: <span class="csp-style-e3ec02ace9" id="risk-preview">1 — <span class="csp-style-f918b2a5f3">LOW</span></span>
        </div>
      </div>

      <div class="form-group">
        <label for="hz-responsible" class="form-label">Responsible</label>
        <input id="hz-responsible" class="form-control" placeholder="e.g. Lead Engineer">
      </div>

      <div class="csp-style-762966ae72">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewRiskAssessment.addHazard('${raId}')`}">Add Hazard</button>
      </div>
    `, 'lg');
  }

  /* Called via oninput on the selects inside the add-hazard modal */
  function _updatePreview() {
    const l  = Number(document.getElementById('hz-likelihood')?.value || 1);
    const s  = Number(document.getElementById('hz-severity')?.value || 1);
    const rl = Number(document.getElementById('hz-res-likelihood')?.value || 1);
    const rs = Number(document.getElementById('hz-res-severity')?.value || 1);

    const initScore = l * s;
    const initLvl   = riskLevel(initScore);
    const resScore  = rl * rs;
    const resLvl    = riskLevel(resScore);

    const initEl = document.getElementById('risk-preview-init');
    const resEl  = document.getElementById('risk-preview');
    if (initEl) initEl.innerHTML = `${initScore} — <span data-csp-style="color:${riskColor(initLvl)}">${initLvl}</span>`;
    if (resEl)  resEl.innerHTML  = `${resScore} — <span data-csp-style="color:${riskColor(resLvl)}">${resLvl}</span>`;
  }

  function addHazard(raId) {
    const ra = DB.find('riskAssessments', raId);
    if (!ra) { toast('RA not found', 'danger'); return; }

    const activity    = document.getElementById('hz-activity')?.value?.trim();
    const hazard      = document.getElementById('hz-hazard')?.value?.trim();
    const consequences = document.getElementById('hz-consequences')?.value?.trim();
    const likelihood  = Number(document.getElementById('hz-likelihood')?.value || 1);
    const severity    = Number(document.getElementById('hz-severity')?.value || 1);
    const controls    = document.getElementById('hz-controls')?.value?.trim();
    const resLikelihood = Number(document.getElementById('hz-res-likelihood')?.value || 1);
    const resSeverity   = Number(document.getElementById('hz-res-severity')?.value || 1);
    const responsible = document.getElementById('hz-responsible')?.value?.trim();

    if (!activity || !hazard || !consequences || !controls) {
      toast('Fill in all required hazard fields', 'danger');
      return;
    }

    const newHazard = {
      id:                 uuid(),
      activity,
      hazard,
      consequences,
      likelihood,
      severity,
      initialRisk:        riskScore(likelihood, severity),
      controls,
      residualLikelihood: resLikelihood,
      residualSeverity:   resSeverity,
      residualRisk:       riskScore(resLikelihood, resSeverity),
      responsible:        responsible || null,
    };

    const updatedHazards = [...(ra.hazards || []), newHazard];
    const newOverall     = computeOverallRisk(updatedHazards);
    const prev = { hazards: ra.hazards, overallRiskLevel: ra.overallRiskLevel };

    DB.update('riskAssessments', raId, {
      hazards:          updatedHazards,
      overallRiskLevel: newOverall,
      updatedAt:        nowISO(),
    });

    DB.audit(Auth.currentUser().id, 'RiskAssessment', raId, 'ADD_HAZARD', prev, { hazard: newHazard.hazard, overallRiskLevel: newOverall });
    Modal.close();
    toast('Hazard added', 'success');
    renderDetail(raId);
  }

  function removeHazard(raId, hazardId) {
    const ra = DB.find('riskAssessments', raId);
    if (!ra) return;

    Modal.confirmDanger('Remove Hazard', 'Remove this hazard from the risk assessment?', () => {
      const updatedHazards = (ra.hazards || []).filter(h => h.id !== hazardId);
      const newOverall     = computeOverallRisk(updatedHazards);
      const prev = { hazards: ra.hazards, overallRiskLevel: ra.overallRiskLevel };

      DB.update('riskAssessments', raId, {
        hazards:          updatedHazards,
        overallRiskLevel: newOverall,
        updatedAt:        nowISO(),
      });

      DB.audit(Auth.currentUser().id, 'RiskAssessment', raId, 'REMOVE_HAZARD', prev, { overallRiskLevel: newOverall });
      toast('Hazard removed', 'success');
      renderDetail(raId);
    }, 'Remove');
  }

  /* ── Approve ─────────────────────────────────────────────────────────── */
  function approveRA(raId) {
    if (!Auth.can(['ADMIN', 'SERVICE_MANAGER'])) { toast('Insufficient permissions', 'danger'); return; }
    const ra = DB.find('riskAssessments', raId);
    if (!ra) return;
    if (!Auth.can(['ADMIN','SAFETY_OFFICER','SERVICE_MANAGER'])) { toast('Permission denied', 'danger'); return; }
    if (ra.status !== 'DRAFT') { toast('Only DRAFT RAs can be approved', 'danger'); return; }
    if (!(ra.hazards || []).length) { toast('Add at least one hazard before approving', 'danger'); return; }
    if (Auth.wrote(ra)) { toast('Someone other than the author must approve this', 'error'); return; }

    const u = Auth.currentUser();
    const now = nowISO();
    const prev = { status: ra.status };

    DB.update('riskAssessments', raId, {
      status:       'APPROVED',
      approvedById: u.id,
      approvedAt:   now,
      updatedAt:    now,
    });

    DB.audit(u.id, 'RiskAssessment', raId, 'APPROVE', prev, { status: 'APPROVED' });
    toast('Risk assessment approved', 'success');
    renderDetail(raId);
  }

  /* ── Activate ────────────────────────────────────────────────────────── */
  function activateRA(raId) {
    if (!Auth.canDo('manageSafety')) { toast('Permission denied', 'danger'); return; }
    const ra = DB.find('riskAssessments', raId);
    if (!ra) return;
    if (ra.status !== 'APPROVED') { toast('RA must be APPROVED before activating', 'danger'); return; }

    const u   = Auth.currentUser();
    const now = nowISO();
    const prev = { status: ra.status };

    DB.filter('riskAssessments', r => r.workOrderId === ra.workOrderId && r.id !== raId && r.status === 'ACTIVE').forEach(r => {
      DB.update('riskAssessments', r.id, { status: 'SUPERSEDED', updatedAt: now });
      DB.audit(u.id, 'RiskAssessment', r.id, 'SUPERSEDE', { status: 'ACTIVE' }, { status: 'SUPERSEDED' });
    });
    DB.update('riskAssessments', raId, { status: 'ACTIVE', updatedAt: now });
    DB.audit(u.id, 'RiskAssessment', raId, 'ACTIVATE', prev, { status: 'ACTIVE' });
    toast('Risk assessment activated', 'success');
    renderDetail(raId);
  }

  /* ── Delete ──────────────────────────────────────────────────────────── */
  function deleteRA(raId) {
    if (!Auth.can(['ADMIN'])) { toast('Insufficient permissions', 'danger'); return; }
    const ra = DB.find('riskAssessments', raId);
    if (!ra) return;
    if (ra.status !== 'DRAFT') { toast('Only DRAFT risk assessments can be deleted - supersede this one instead', 'danger'); return; }
    Modal.confirmDanger('Delete Risk Assessment', `Delete risk assessment ${ra.raCode}? This cannot be undone.`, () => {
      const woId = ra.workOrderId;
      DB.audit(Auth.currentUser().id, 'RiskAssessment', raId, 'DELETE', ra, null);
      DB.delete('riskAssessments', raId);
      toast(`Deleted ${ra.raCode}`, 'success');
      renderForWorkOrder(woId);
    });
  }

  return {
    render,
    renderForWorkOrder,
    renderDetail,
    openCreateModal,
    createRA,
    openAddHazardModal,
    _updatePreview,
    addHazard,
    removeHazard,
    approveRA,
    activateRA,
    deleteRA,
  };
})();
