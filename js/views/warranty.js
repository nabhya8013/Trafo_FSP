/**
 * views/warranty.js — Warranty & Defect Liability Management
 *
 * Tracks warranty claims and defect liability period (DLP) obligations
 * for transformers. Supports full lifecycle from claim raise to closure.
 *
 * Table: warrantyClaims
 * Fields: id, claimCode, transformerId, projectId, raisedById, raisedDate,
 *         defectDescription, defectCategory, severity, warrantyExpiry,
 *         dlpEndDate, isUnderDLP, status, assignedVendorId,
 *         vendorResponseDate, expectedRepairDate, actualRepairDate,
 *         repairDescription, rootCause, raisedByCustomer, closedById,
 *         closedDate, attachmentNotes, estimatedCostINR, createdAt, updatedAt
 */

const ViewWarranty = globalThis.ViewWarranty = (() => {

  const DEFECT_CATEGORIES = [
    'WINDING', 'BUSHING', 'OIL_LEAK', 'COOLING_SYSTEM', 'OLTC',
    'PROTECTION', 'CONTROL_PANEL', 'CIVIL', 'OTHER',
  ];

  const SEVERITIES = ['CRITICAL', 'MAJOR', 'MINOR'];

  const STATUSES = [
    'SUBMITTED', 'RAISED', 'ACKNOWLEDGED', 'UNDER_REPAIR', 'REPAIRED', 'ACCEPTED', 'REJECTED', 'CLOSED',
  ];

  // Valid FSM transitions
  const TRANSITIONS = {
    SUBMITTED:    ['ACKNOWLEDGED'],
    RAISED:       ['ACKNOWLEDGED'],
    ACKNOWLEDGED: ['UNDER_REPAIR'],
    UNDER_REPAIR: ['REPAIRED'],
    REPAIRED:     ['ACCEPTED', 'REJECTED'],
    ACCEPTED:     ['CLOSED'],
    REJECTED:     ['CLOSED'],
    CLOSED:       [],
  };

  /* ── Badge helpers ───────────────────────────────────────────────────── */
  function sevBadge(sev) {
    const map = { CRITICAL: 'badge-red', MAJOR: 'badge-yellow', MINOR: 'badge-cyan' };
    return `<span class="badge ${map[sev] || 'badge-gray'}">${sev || '—'}</span>`;
  }

  function statusBadge(st) {
    const map = {
      SUBMITTED:    'badge-red',
      RAISED:       'badge-red',
      ACKNOWLEDGED: 'badge-yellow',
      UNDER_REPAIR: 'badge-orange',
      REPAIRED:     'badge-cyan',
      ACCEPTED:     'badge-green',
      REJECTED:     'badge-gray',
      CLOSED:       'badge-gray',
    };
    return `<span class="badge ${map[st] || 'badge-gray'}">${st.replace(/_/g, ' ')}</span>`;
  }

  function dlpBadge(daysLeft) {
    if (daysLeft === null) return `<span class="badge badge-gray">N/A</span>`;
    if (daysLeft < 0)   return `<span class="badge badge-gray">Expired</span>`;
    if (daysLeft < 30)  return `<span class="badge badge-red">${daysLeft}d left</span>`;
    if (daysLeft < 90)  return `<span class="badge badge-yellow">${daysLeft}d left</span>`;
    return                     `<span class="badge badge-green">${daysLeft}d left</span>`;
  }

  function agingStyle(daysOpen) {
    if (daysOpen > 30) return 'background:rgba(239,68,68,.08)';
    if (daysOpen > 7)  return 'background:rgba(245,158,11,.07)';
    return '';
  }

  /* ── Cost formatting (Indian ₹) ──────────────────────────────────────── */
  function fmtINR(val) {
    if (val == null || val === '') return '—';
    return '₹' + Number(val).toLocaleString('en-IN');
  }

  /* ── Date helpers ────────────────────────────────────────────────────── */
  function daysFromNow(isoDate) {
    if (!isoDate) return null;
    const ms = new Date(isoDate).getTime() - Date.now();
    return Math.ceil(ms / (1000 * 3600 * 24));
  }

  function daysOpen(raisedDate) {
    const ms = Date.now() - new Date(raisedDate).getTime();
    return Math.floor(ms / (1000 * 3600 * 24));
  }

  /* ── Data helpers ────────────────────────────────────────────────────── */
  function allClaims()           { return DB.all('warrantyClaims').sort((a, b) => String(b.raisedDate || '').localeCompare(String(a.raisedDate || ''))); }
  function byTransformer(tid)    { return DB.filter('warrantyClaims', c => c.transformerId === tid).sort((a, b) => String(b.raisedDate || '').localeCompare(String(a.raisedDate || ''))); }

  function nextClaimCode() {
    const all = allClaims();
    let num = all.reduce((mx, c) => {
      const m = /^WRN-(\d+)$/.exec(c.claimCode || '');
      return m ? Math.max(mx, parseInt(m[1], 10)) : mx;
    }, 0) + 1;
    const code = n => `WRN-${String(n).padStart(3, '0')}`;
    while (all.some(c => c.claimCode === code(num))) num++;
    return code(num);
  }

  function calcDLP(claim) {
    if (!claim.dlpEndDate) return null;
    return new Date(claim.dlpEndDate).getTime() > Date.now();
  }

  /* ── Filter state ────────────────────────────────────────────────────── */
  let _activeFilters = { status: '', severity: '', category: '' };

  function applyFilters(claims) {
    return claims.filter(c => {
      if (_activeFilters.status   && c.status          !== _activeFilters.status)   return false;
      if (_activeFilters.severity && c.severity        !== _activeFilters.severity) return false;
      if (_activeFilters.category && c.defectCategory  !== _activeFilters.category) return false;
      return true;
    });
  }

  /* ── Render entry point ──────────────────────────────────────────────── */
  function render(transformerId) {
    if (transformerId) { renderForTransformer(transformerId); return; }
    renderPicker();
  }

  /* ── Picker: all transformers + claim summary ────────────────────────── */
  function renderPicker() {
    setBreadcrumb([
      { label: 'Transformers', href: '/transformers' },
      { label: 'Warranty & DLP' },
    ]);

    const transformers = Transformers.all();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Warranty &amp; Defect Liability</div>
          <div class="page-sub">Warranty claim tracking and DLP management across all transformers</div>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Tag</th><th>Serial No.</th><th>Project</th>
            <th class="csp-style-91a87015f4">Total Claims</th>
            <th class="csp-style-91a87015f4">Open Claims</th>
            <th>Latest Claim</th><th>DLP Status</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${transformers.length === 0
              ? `<tr><td colspan="8"><div class="empty-state"><p>No transformers found</p></div></td></tr>`
              : transformers.map(t => {
                  const proj   = Projects.find(t.projectId);
                  const claims = byTransformer(t.id);
                  const open   = claims.filter(c => !['ACCEPTED', 'REJECTED', 'CLOSED'].includes(c.status)).length;
                  const latest = claims[0] || null;

                  // Find the soonest-expiring DLP from active claims
                  const dlpDates = claims.map(c => c.dlpEndDate).filter(Boolean);
                  const nowMs = Date.now();
                  const futureDlp = dlpDates.filter(d => new Date(d).getTime() >= nowMs).sort();
                  const nearestDlp = futureDlp.length
                    ? futureDlp[0]
                    : (dlpDates.length ? dlpDates.slice().sort().pop() : null);
                  const dlpLeft = nearestDlp ? daysFromNow(nearestDlp) : null;

                  return `<tr>
                    <td class="font-medium csp-style-d760798ee1"
                        data-csp-onclick="${sealDelegatedAction`ViewWarranty.render('${t.id}')`}">${t.tagNumber}</td>
                    <td class="text-sm">${t.serialNumber}</td>
                    <td class="text-sm">${proj ? proj.projectCode : '—'}</td>
                    <td class="csp-style-91a87015f4">
                      ${claims.length > 0
                        ? `<span class="font-medium">${claims.length}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td class="csp-style-91a87015f4">
                      ${open > 0
                        ? `<span class="badge badge-red">${open}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td class="text-sm">${latest ? fmtDate(latest.raisedDate) : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                    <td>${dlpBadge(dlpLeft)}</td>
                    <td>
                      <div class="table-action-cell">
                        <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewWarranty.render('${t.id}')`}">${iconEye()} View</button>
                        <button class="btn btn-primary btn-sm"   data-csp-onclick="${sealDelegatedAction`ViewWarranty.openAddModal('${t.id}')`}">${iconPlus()} Claim</button>
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
          </tbody>
        </table>
      </div>
    `);
  }

  /* ── Claims view for a single transformer ────────────────────────────── */
  function renderForTransformer(transformerId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); Router.navigate('/transformers'); return; }

    const proj     = Projects.find(t.projectId);
    const allTrans = byTransformer(transformerId);
    const isAdmin  = Auth.can(['ADMIN']);

    const total       = allTrans.length;
    const openClaims  = allTrans.filter(c => !['ACCEPTED', 'REJECTED', 'CLOSED'].includes(c.status));
    const underRepair = allTrans.filter(c => c.status === 'UNDER_REPAIR').length;
    const closed      = allTrans.filter(c => ['ACCEPTED', 'REJECTED', 'CLOSED'].includes(c.status)).length;

    const filtered = applyFilters(allTrans);

    // Avg resolution time (closed claims only)
    const resolvedWithTime = allTrans
      .filter(c => c.closedDate && c.raisedDate)
      .map(c => Math.floor((new Date(c.closedDate) - new Date(c.raisedDate)) / (1000 * 3600 * 24)));
    const avgResolution = resolvedWithTime.length
      ? Math.round(resolvedWithTime.reduce((a, b) => a + b, 0) / resolvedWithTime.length)
      : null;

    // Total cost
    const totalCost = allTrans.reduce((sum, c) => sum + (parseFloat(c.estimatedCostINR) || 0), 0);

    // Vendor response rate (claims that have a vendorResponseDate / total with vendor assigned)
    const withVendor   = allTrans.filter(c => c.assignedVendorId).length;
    const withResponse = allTrans.filter(c => c.vendorResponseDate).length;
    const vendorRate   = withVendor ? Math.round((withResponse / withVendor) * 100) : null;

    setBreadcrumb([
      { label: 'Transformers', href: '/transformers' },
      { label: t.tagNumber, href: `/projects/${t.projectId}/transformers/${t.id}` },
      { label: 'Warranty &amp; DLP' },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Warranty — ${t.tagNumber}</div>
          <div class="page-sub">${t.serialNumber} · ${proj ? proj.projectCode : ''} · Defect Liability Period Management</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewWarranty.printClaimReport('${t.id}')`}">${typeof iconPrint === 'function' ? iconPrint() : '🖨'} Print Report</button>
          <button class="btn btn-primary"   data-csp-onclick="${sealDelegatedAction`ViewWarranty.openAddModal('${t.id}')`}">${iconPlus()} New Claim</button>
        </div>
      </div>

      <!-- KPI row -->
      <div class="stats-row csp-style-3ffdc92604">
        <div class="stat-card">
          <div class="stat-value">${total}</div>
          <div class="stat-label">Total Claims</div>
        </div>
        <div class="stat-card">
          <div class="stat-value csp-style-2cb6eb9ba8">${openClaims.length}</div>
          <div class="stat-label">Open</div>
        </div>
        <div class="stat-card">
          <div class="stat-value csp-style-30d76ad8f3">${underRepair}</div>
          <div class="stat-label">Under Repair</div>
        </div>
        <div class="stat-card">
          <div class="stat-value csp-style-79c0b3543a">${closed}</div>
          <div class="stat-label">Closed</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${avgResolution !== null ? `${avgResolution} days` : '—'}</div>
          <div class="stat-label">Avg Resolution Time</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${totalCost > 0 ? fmtINR(totalCost) : '—'}</div>
          <div class="stat-label">Total Claim Value</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${vendorRate !== null ? `${vendorRate}%` : '—'}</div>
          <div class="stat-label">Vendor Response Rate</div>
        </div>
      </div>

      <!-- Filters -->
      <div class="card mb-4">
        <div class="card-body csp-style-8bb7a6d340">
          <div class="csp-style-40331baef8">
            <div class="form-group csp-style-ee8e482c82">
              <label class="csp-style-f63147b2ed" for="wty-filter-status">Filter by Status</label>
              <select id="wty-filter-status" data-csp-onchange="${sealDelegatedAction`ViewWarranty._filterChange('${t.id}')`}">
                <option value="">All Statuses</option>
                ${STATUSES.map(s => `<option value="${s}" ${_activeFilters.status === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}
              </select>
            </div>
            <div class="form-group csp-style-305b194240">
              <label class="csp-style-f63147b2ed" for="wty-filter-severity">Filter by Severity</label>
              <select id="wty-filter-severity" data-csp-onchange="${sealDelegatedAction`ViewWarranty._filterChange('${t.id}')`}">
                <option value="">All Severities</option>
                ${SEVERITIES.map(s => `<option value="${s}" ${_activeFilters.severity === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </div>
            <div class="form-group csp-style-65b1b30682">
              <label class="csp-style-f63147b2ed" for="wty-filter-category">Filter by Category</label>
              <select id="wty-filter-category" data-csp-onchange="${sealDelegatedAction`ViewWarranty._filterChange('${t.id}')`}">
                <option value="">All Categories</option>
                ${DEFECT_CATEGORIES.map(c => `<option value="${c}" ${_activeFilters.category === c ? 'selected' : ''}>${c.replace(/_/g, ' ')}</option>`).join('')}
              </select>
            </div>
            <button class="btn btn-secondary btn-sm csp-style-519c04dbbf" data-csp-onclick="${sealDelegatedAction`ViewWarranty._clearFilters('${t.id}')`}"
                   >Clear Filters</button>
          </div>
        </div>
      </div>

      <!-- Claims table -->
      <div class="card">
        <div class="card-header"><h3>Claims (${filtered.length}${filtered.length !== total ? ` of ${total}` : ''})</h3></div>
        ${filtered.length === 0
          ? `<div class="card-body"><div class="empty-state">
               <p>${total === 0 ? 'No warranty claims for this transformer' : 'No claims match the current filters'}</p>
               ${total === 0 ? `<button class="btn btn-primary mt-3" data-csp-onclick="${sealDelegatedAction`ViewWarranty.openAddModal('${t.id}')`}">${iconPlus()} Raise First Claim</button>` : ''}
             </div></div>`
          : `<div class="table-wrap"><table>
               <thead><tr>
                 <th>Code</th><th>Defect Description</th><th>Category</th>
                 <th>Severity</th><th>Status</th><th>DLP</th>
                 <th>Raised</th><th>Age</th><th>Vendor</th>
                 <th>Est. Cost</th><th>Actions</th>
               </tr></thead>
               <tbody>
                 ${filtered.map(c => {
                   const dlpDays    = daysFromNow(c.dlpEndDate);
                   const openDays   = daysOpen(c.raisedDate);
                   const transitions = TRANSITIONS[c.status] || [];
                   return `<tr data-csp-style="${agingStyle(openDays)}">
                     <td class="font-mono text-sm font-medium csp-style-86abdab991">${c.claimCode}</td>
                     <td class="csp-style-a828909e66">
                       <div class="font-medium csp-style-f8f979be6c">${esc(String(c.defectDescription || '—').slice(0, 80))}${String(c.defectDescription || '').length > 80 ? '…' : ''}</div>
                       ${c.raisedByCustomer ? `<span class="badge badge-purple csp-style-1b9285c77d">Customer Raised</span>` : ''}
                     </td>
                     <td class="text-sm">${String(c.defectCategory || '—').replace(/_/g, ' ')}</td>
                     <td>${sevBadge(c.severity)}</td>
                     <td>${statusBadge(c.status)}</td>
                     <td>${dlpBadge(dlpDays)}</td>
                     <td class="text-sm">${fmtDate(c.raisedDate)}</td>
                     <td class="text-sm csp-style-86abdab991">
                       <span data-csp-style="color:${openDays > 30 ? 'var(--color-danger)' : openDays > 7 ? 'var(--color-warning)' : 'inherit'}">
                         ${openDays}d
                       </span>
                     </td>
                     <td class="text-sm">${c.assignedVendorId || '<span class="csp-style-e5242a0e2c">—</span>'}</td>
                     <td class="text-sm">${fmtINR(c.estimatedCostINR)}</td>
                     <td>
                       <div class="table-action-cell">
                         <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewWarranty.openDetailModal('${c.id}')`}">${iconEye()} View</button>
                         ${transitions.length > 0
                           ? transitions.map(next => `<button class="btn btn-primary btn-sm"
                               data-csp-onclick="${sealDelegatedAction`ViewWarranty.updateStatus('${c.id}','${next}','${t.id}')`}">→ ${next.replace(/_/g, ' ')}</button>`).join('')
                           : ''}
                         ${isAdmin ? `<button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewWarranty.deleteClaim('${c.id}','${t.id}')`}">${iconTrash()}</button>` : ''}
                       </div>
                     </td>
                   </tr>`;
                 }).join('')}
               </tbody>
             </table></div>`}
      </div>
    `);
  }

  /* ── Filter handlers ─────────────────────────────────────────────────── */
  function _filterChange(transformerId) {
    _activeFilters.status   = (document.getElementById('wty-filter-status')   || {}).value || '';
    _activeFilters.severity = (document.getElementById('wty-filter-severity') || {}).value || '';
    _activeFilters.category = (document.getElementById('wty-filter-category') || {}).value || '';
    renderForTransformer(transformerId);
  }

  function _clearFilters(transformerId) {
    _activeFilters = { status: '', severity: '', category: '' };
    renderForTransformer(transformerId);
  }

  /* ── Add claim modal ─────────────────────────────────────────────────── */
  function openAddModal(transformerId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }

    const today = new Date().toISOString().slice(0, 10);

    Modal.open('Raise Warranty Claim', `
      <form id="warranty-add-form">
        <div class="form-row">
          <div class="form-group">
            <label for="warranty-defectCategory-1">Defect Category *</label>
            <select name="defectCategory" required id="warranty-defectCategory-1">
              ${DEFECT_CATEGORIES.map(c => `<option value="${c}">${c.replace(/_/g, ' ')}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="warranty-severity-2">Severity *</label>
            <select name="severity" required id="warranty-severity-2">
              ${SEVERITIES.map(s => `<option value="${s}">${s}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="form-group">
          <label for="warranty-defectDescription-3">Defect Description *</label>
          <textarea name="defectDescription" required placeholder="Detailed description of the defect or non-conformance…" rows="3" id="warranty-defectDescription-3"></textarea>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="warranty-raisedDate-4">Raised Date *</label>
            <input name="raisedDate" type="date" required value="${today}" id="warranty-raisedDate-4">
          </div>
          <div class="form-group">
            <label for="warranty-raisedByCustomer-5">Raised By Customer</label>
            <select name="raisedByCustomer" id="warranty-raisedByCustomer-5">
              <option value="false">No — Internal</option>
              <option value="true">Yes — Customer</option>
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="warranty-warrantyExpiry-6">Warranty Expiry Date</label>
            <input name="warrantyExpiry" type="date" id="warranty-warrantyExpiry-6">
          </div>
          <div class="form-group">
            <label for="warranty-dlpEndDate-7">DLP End Date</label>
            <input name="dlpEndDate" type="date" id="warranty-dlpEndDate-7">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="warranty-assignedVendorId-8">Assigned Vendor / Manufacturer</label>
            <input name="assignedVendorId" placeholder="e.g. ABB Ltd., BHEL, Transformer OEM…" id="warranty-assignedVendorId-8">
          </div>
          <div class="form-group">
            <label for="warranty-estimatedCostINR-9">Estimated Cost (₹)</label>
            <input name="estimatedCostINR" type="number" step="1" min="0" placeholder="e.g. 150000" id="warranty-estimatedCostINR-9">
          </div>
        </div>

        <div class="form-group">
          <label for="warranty-attachmentNotes-10">Attachment Notes</label>
          <input name="attachmentNotes" placeholder="List any physical documents, photos, test reports attached…" id="warranty-attachmentNotes-10">
        </div>

        <div class="form-group">
          <label for="warranty-override">Commercial decision / expiry override reason</label>
          <textarea name="overrideReason" id="warranty-override" rows="2"></textarea>
        </div>

        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Raise Claim</button>
        </div>
      </form>
    `);

    document.getElementById('warranty-add-form').addEventListener('submit', e => {
      e.preventDefault();
      createClaim(transformerId, new FormData(e.target));
    });
  }

  /* ── Create claim ────────────────────────────────────────────────────── */
  function createClaim(transformerId, fd) {
    const u = Auth.currentUser();
    const t = Transformers.find(transformerId);
    const raised = fd.get('raisedDate') || new Date().toISOString().slice(0, 10);
    const expiry = fd.get('warrantyExpiry') || '';
    const dlp = fd.get('dlpEndDate') || '';
    const cost = fd.get('estimatedCostINR');
    if (!t || !String(fd.get('defectDescription') || '').trim() ||
      (cost && (!Number.isFinite(Number(cost)) || Number(cost) < 0))) {
      toast('Select a transformer and enter a description and valid cost', 'danger'); return;
    }
    const overrideReason = String(fd.get('overrideReason') || '').trim();
    if (raised > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) {
      toast('Raised date cannot be in the future', 'danger'); return;
    }
    if (((expiry && expiry < raised) || (dlp && dlp < raised)) && !overrideReason) {
      toast('Expired warranty or DLP requires a commercial decision and override reason', 'danger'); return;
    }

    const rec = DB.insert('warrantyClaims', {
      claimCode:          nextClaimCode(),
      transformerId,
      projectId:          t ? t.projectId : null,
      raisedById:         u.id,
      raisedDate:         fd.get('raisedDate') || new Date().toISOString().slice(0, 10),
      defectDescription:  fd.get('defectDescription'),
      defectCategory:     fd.get('defectCategory'),
      severity:           fd.get('severity'),
      warrantyExpiry:     fd.get('warrantyExpiry') || null,
      dlpEndDate:         fd.get('dlpEndDate') || null,
      isUnderDLP:         fd.get('dlpEndDate') ? new Date(fd.get('dlpEndDate')).getTime() > Date.now() : false,
      status:             'RAISED',
      assignedVendorId:   fd.get('assignedVendorId') || null,
      vendorResponseDate: null,
      expectedRepairDate: null,
      actualRepairDate:   null,
      repairDescription:  null,
      rootCause:          null,
      raisedByCustomer:   fd.get('raisedByCustomer') === 'true',
      closedById:         null,
      closedDate:         null,
      attachmentNotes:    fd.get('attachmentNotes') || null,
      overrideReason:     overrideReason || null,
      estimatedCostINR:   fd.get('estimatedCostINR') ? parseFloat(fd.get('estimatedCostINR')) : null,
    });

    DB.audit(u.id, 'WarrantyClaim', rec.id, 'CREATE', null, rec);
    Modal.close();
    toast('Warranty claim raised ✓', 'success');
    renderForTransformer(transformerId);
  }

  /* ── Status transition ───────────────────────────────────────────────── */
  function updateStatus(claimId, newStatus, transformerId) {
    const c = DB.find('warrantyClaims', claimId);
    if (!c) { toast('Claim not found', 'danger'); return; }

    const allowed = TRANSITIONS[c.status] || [];
    if (!allowed.includes(newStatus)) {
      toast(`Cannot transition from ${c.status} to ${newStatus}`, 'danger');
      return;
    }

    const u     = Auth.currentUser();
    const prev  = { ...c };
    const patch = { status: newStatus };

    if (['ACCEPTED', 'REJECTED', 'CLOSED'].includes(newStatus)) {
      patch.closedById  = u.id;
      patch.closedDate  = new Date().toISOString().slice(0, 10);
    }
    if (newStatus === 'REPAIRED') {
      patch.actualRepairDate = new Date().toISOString().slice(0, 10);
    }

    DB.update('warrantyClaims', claimId, patch);
    DB.audit(u.id, 'WarrantyClaim', claimId, 'STATUS_CHANGE', prev, { ...c, ...patch });
    toast(`Claim → ${newStatus.replace(/_/g, ' ')} ✓`, 'success');
    renderForTransformer(transformerId || c.transformerId);
  }

  /* ── Claim detail modal ──────────────────────────────────────────────── */
  function openDetailModal(claimId) {
    const c = DB.find('warrantyClaims', claimId);
    if (!c) { toast('Claim not found', 'danger'); return; }

    const raiser = c.raisedById ? Users.find(c.raisedById) : null;
    const closer = c.closedById ? Users.find(c.closedById) : null;
    const dlpDays = daysFromNow(c.dlpEndDate);
    const t = Transformers.find(c.transformerId);

    Modal.open(`Claim ${c.claimCode}`, `
      <div class="csp-style-fef9856af0">
        ${statusBadge(c.status)} ${sevBadge(c.severity)} ${dlpBadge(dlpDays)}
        ${c.raisedByCustomer ? `<span class="badge badge-purple">Customer Raised</span>` : ''}
      </div>

      <div class="info-grid">
        <div class="info-item"><div class="info-label">Claim Code</div><div class="info-value font-mono">${c.claimCode}</div></div>
        <div class="info-item"><div class="info-label">Transformer</div><div class="info-value">${t ? t.tagNumber : '—'}</div></div>
        <div class="info-item"><div class="info-label">Defect Category</div><div class="info-value">${String(c.defectCategory || '—').replace(/_/g, ' ')}</div></div>
        <div class="info-item"><div class="info-label">Raised Date</div><div class="info-value">${fmtDate(c.raisedDate)}</div></div>
        <div class="info-item"><div class="info-label">Raised By</div><div class="info-value">${raiser ? raiser.fullName : '—'}</div></div>
        <div class="info-item"><div class="info-label">Assigned Vendor</div><div class="info-value">${c.assignedVendorId || '—'}</div></div>
        <div class="info-item"><div class="info-label">Warranty Expiry</div><div class="info-value">${c.warrantyExpiry ? fmtDate(c.warrantyExpiry) : '—'}</div></div>
        <div class="info-item"><div class="info-label">DLP End Date</div><div class="info-value">${c.dlpEndDate ? fmtDate(c.dlpEndDate) : '—'}</div></div>
        <div class="info-item"><div class="info-label">Vendor Response</div><div class="info-value">${c.vendorResponseDate ? fmtDate(c.vendorResponseDate) : '—'}</div></div>
        <div class="info-item"><div class="info-label">Expected Repair</div><div class="info-value">${c.expectedRepairDate ? fmtDate(c.expectedRepairDate) : '—'}</div></div>
        <div class="info-item"><div class="info-label">Actual Repair</div><div class="info-value">${c.actualRepairDate ? fmtDate(c.actualRepairDate) : '—'}</div></div>
        <div class="info-item"><div class="info-label">Estimated Cost</div><div class="info-value">${fmtINR(c.estimatedCostINR)}</div></div>
        ${c.closedDate ? `<div class="info-item"><div class="info-label">Closed Date</div><div class="info-value">${fmtDate(c.closedDate)}</div></div>` : ''}
        ${closer ? `<div class="info-item"><div class="info-label">Closed By</div><div class="info-value">${esc(closer.fullName)}</div></div>` : ''}
      </div>

      <div class="csp-style-2239d6d55d">
        <div class="csp-style-1bc2501ba4">Defect Description</div>
        <div class="csp-style-4b85dbc6ad">${esc(c.defectDescription || '')}</div>
      </div>
      ${c.repairDescription ? `
      <div class="csp-style-6322ad40a6">
        <div class="csp-style-1bc2501ba4">Repair Description</div>
        <div class="csp-style-4b85dbc6ad">${c.repairDescription}</div>
      </div>` : ''}
      ${c.rootCause ? `
      <div class="csp-style-6322ad40a6">
        <div class="csp-style-1bc2501ba4">Root Cause</div>
        <div class="csp-style-4b85dbc6ad">${c.rootCause}</div>
      </div>` : ''}
      ${c.attachmentNotes ? `
      <div class="csp-style-6322ad40a6">
        <div class="csp-style-1bc2501ba4">Attachments / Documents</div>
        <div class="csp-style-d6e47aa9df">${c.attachmentNotes}</div>
      </div>` : ''}

      <div class="form-actions csp-style-b700c0fc47">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Close</button>
      </div>
    `, 'lg');
  }

  /* ── Delete claim ────────────────────────────────────────────────────── */
  function deleteClaim(claimId, transformerId) {
    if (!Auth.can(['ADMIN'])) { toast('Only admins can delete warranty claims', 'danger'); return; }
    const c = DB.find('warrantyClaims', claimId);
    if (!c) { toast('Claim not found', 'danger'); return; }

    Modal.confirmDanger('Delete Warranty Claim', `Delete claim ${c.claimCode}? This cannot be undone.`, () => {
      const u = Auth.currentUser();
      DB.audit(u.id, 'WarrantyClaim', claimId, 'DELETE', c, null);
      DB.delete('warrantyClaims', claimId);
      toast('Claim deleted', 'success');
      renderForTransformer(transformerId || c.transformerId);
    });
  }

  /* ── Print claim report ──────────────────────────────────────────────── */
  function printClaimReport(transformerId) {
    const t      = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }

    const proj   = Projects.find(t.projectId);
    const claims = byTransformer(transformerId);
    const today  = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' });

    const rows = claims.map(c => {
      const raiser = c.raisedById ? Users.find(c.raisedById) : null;
      return `<tr>
        <td>${esc(c.claimCode)}</td>
        <td>${esc(String(c.defectCategory || '—').replace(/_/g, ' '))}</td>
        <td>${esc(c.severity)}</td>
        <td>${esc(c.status.replace(/_/g, ' '))}</td>
        <td>${fmtDate(c.raisedDate)}</td>
        <td>${esc(c.assignedVendorId || '—')}</td>
        <td>${c.actualRepairDate ? fmtDate(c.actualRepairDate) : '—'}</td>
        <td>${fmtINR(c.estimatedCostINR)}</td>
        <td>${esc(raiser ? raiser.fullName : '—')}</td>
      </tr>`;
    }).join('');

    const totalCost = claims.reduce((s, c) => s + (parseFloat(c.estimatedCostINR) || 0), 0);
    const openCount = claims.filter(c => !['ACCEPTED', 'REJECTED', 'CLOSED'].includes(c.status)).length;

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Warranty Claim Report — ${esc(t.tagNumber)}</title>
  <style>
    body { font-family: Arial, sans-serif; font-size: 11pt; color: #111; margin: 2cm; }
    h1   { font-size: 16pt; margin-bottom: .3rem; }
    h2   { font-size: 12pt; color: #555; font-weight: normal; margin-top: 0; }
    .meta { display: flex; gap: 2rem; margin: 1rem 0 1.5rem; font-size: 10pt; }
    .meta div { display: flex; flex-direction: column; }
    .meta .lbl { font-size: 8pt; color: #888; text-transform: uppercase; letter-spacing: .04em; }
    .meta .val { font-weight: bold; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
    th, td { border: 1px solid #ddd; padding: 5px 7px; text-align: left; }
    th { background: #f3f3f3; font-weight: 600; }
    tr:nth-child(even) td { background: #fafafa; }
    .summary { margin-top: 1.5rem; font-size: 10pt; display: flex; gap: 2rem; }
    .footer { margin-top: 2rem; font-size: 9pt; color: #888; border-top: 1px solid #ddd; padding-top: .5rem; }
    @media print { body { margin: 1.5cm; } }
  </style>
</head>
<body>
  <h1>Warranty Claim Report</h1>
  <h2>Transformer ${esc(t.tagNumber)} — ${esc(t.serialNumber)}</h2>
  <div class="meta">
    <div><span class="lbl">Project</span><span class="val">${esc(proj ? proj.projectCode : '—')}</span></div>
    <div><span class="lbl">MVA Rating</span><span class="val">${esc(t.mvaRating)} MVA</span></div>
    <div><span class="lbl">Total Claims</span><span class="val">${claims.length}</span></div>
    <div><span class="lbl">Open Claims</span><span class="val">${openCount}</span></div>
    <div><span class="lbl">Total Claim Value</span><span class="val">${fmtINR(totalCost)}</span></div>
    <div><span class="lbl">Report Date</span><span class="val">${today}</span></div>
  </div>
  <table>
    <thead><tr>
      <th>Claim Code</th><th>Category</th><th>Severity</th><th>Status</th>
      <th>Raised Date</th><th>Vendor</th><th>Repair Date</th>
      <th>Est. Cost (₹)</th><th>Raised By</th>
    </tr></thead>
    <tbody>${rows || '<tr><td class="csp-style-2a60f4d510" colspan="9">No claims recorded</td></tr>'}</tbody>
  </table>
  <div class="footer">
    Generated by Transformer FSP · ${today} · This report is for internal / customer handover purposes only.
  </div>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) { toast('Pop-up blocked — please allow pop-ups to print', 'danger'); return; }
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  }

  return {
    render,
    openAddModal,
    createClaim,
    updateStatus,
    deleteClaim,
    printClaimReport,
    openDetailModal,
    _filterChange,
    _clearFilters,
  };
})();
