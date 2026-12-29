/**
 * foundationcheck.js — Foundation Inspection Checks
 * Covers: pre-placement flatness/rail checks and pre-cooler installation checks.
 * Source: Service Software Development Rev 1 spec.
 */

const ViewFoundationCheck = globalThis.ViewFoundationCheck = (() => {

  const CHECK_TYPES = [
    { value: 'PRE_PLACEMENT',       label: 'Pre-Placement Check',       seq: 1 },
    { value: 'PRE_COOLER_ERECTION', label: 'Pre-Cooler Installation Check', seq: 2 },
  ];

  const PLACEMENT_TYPES = [
    { value: 'FIXED',  label: 'Fixed (No Rollers)' },
    { value: 'ROLLER', label: 'Roller-Based'        },
  ];

  const STATUS_MAP = {
    PASS: 'badge-green', FAIL: 'badge-red', PENDING: 'badge-yellow', OBSERVATION: 'badge-orange',
  };

  function typeMeta(v)  { return CHECK_TYPES.find(t => t.value === v) || { label: v }; }
  function statusBadge(s) { return `<span class="badge ${STATUS_MAP[s] || 'badge-gray'}">${s}</span>`; }

  /* ── Domain helpers ──────────────────────────────────────────── */
  const FoundationChecks = {
    all()             { return DB.all('foundationChecks').sort((a,b) => String(b.checkDate || '').localeCompare(String(a.checkDate || ''))); },
    find(id)          { return DB.find('foundationChecks', id); },
    byTransformer(tid){ return DB.filter('foundationChecks', c => c.transformerId === tid); },
    byWorkOrder(woid) { return DB.filter('foundationChecks', c => c.workOrderId === woid); },
    create(data, actor){ const r = DB.insert('foundationChecks', data); DB.audit(actor,'FoundationCheck',r.id,'CREATE',null,r); return r; },
    update(id,patch,actor){ const p=DB.find('foundationChecks',id); const r=DB.update('foundationChecks',id,patch); DB.audit(actor,'FoundationCheck',id,'UPDATE',p,r); return r; },
    delete(id,actor){ const p=DB.find('foundationChecks',id); DB.audit(actor,'FoundationCheck',id,'DELETE',p,null); return DB.delete('foundationChecks',id); },
  };

  /* ── Render main list ────────────────────────────────────────── */
  function render(transformerId) {
    if (transformerId) { renderForTransformer(transformerId); return; }
    renderPicker();
  }

  function renderPicker() {
    setBreadcrumb([{ label: 'Foundation Checks' }]);
    const allChecks = FoundationChecks.all();

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Foundation Checks</h2>
          <div class="page-sub">Foundation flatness, rail alignment, and erection prerequisites</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck.openAdd()`}">+ New Check</button>
        </div>
      </div>

      <!-- Summary cards -->
      <div class="csp-style-35b4eda306">
        ${CHECK_TYPES.map(type => {
          const cnt   = allChecks.filter(c => c.checkType === type.value).length;
          const fails = allChecks.filter(c => c.checkType === type.value && c.overallStatus === 'FAIL').length;
          return `<div class="stat-card">
            <div class="stat-label">${type.label}</div>
            <div class="stat-value">${cnt}</div>
            ${fails > 0 ? `<span class="badge badge-red">${fails} failed</span>` : `<span class="badge badge-green">All OK</span>`}
          </div>`;
        }).join('')}
      </div>

      <!-- Filter bar -->
      <div class="filter-bar">
        <input class="csp-style-5af557a50a" type="search" id="fc-search" placeholder="Search transformer or location…"
          data-csp-oninput="${sealDelegatedAction`ViewFoundationCheck.applyFilter()`}">
        <select id="fc-type" data-csp-onchange="${sealDelegatedAction`ViewFoundationCheck.applyFilter()`}">
          <option value="">All Check Types</option>
          ${CHECK_TYPES.map(t => `<option value="${t.value}">${t.label}</option>`).join('')}
        </select>
        <select id="fc-status" data-csp-onchange="${sealDelegatedAction`ViewFoundationCheck.applyFilter()`}">
          <option value="">All Statuses</option>
          <option value="PASS">Pass</option>
          <option value="FAIL">Fail</option>
          <option value="OBSERVATION">Observation</option>
          <option value="PENDING">Pending</option>
        </select>
      </div>

      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr>
              <th>Date</th>
              <th>Transformer</th>
              <th>Check Type</th>
              <th>Placement</th>
              <th>Flatness (mm)</th>
              <th>Rail Align (mm)</th>
              <th>Status</th>
              <th>Checked By</th>
              <th></th>
            </tr></thead>
            <tbody id="fc-tbody"><tr><td colspan="9" class="text-center text-muted">Loading…</td></tr></tbody>
          </table>
        </div>
        <div id="fc-pagination"></div>
      </div>`);

    applyFilter();
  }

  function renderForTransformer(tid) {
    const t = Transformers.find(tid);
    if (!t) { renderMain('<div class="alert alert-danger">Transformer not found.</div>'); return; }
    setBreadcrumb([{ label: 'Transformers', href: '/transformers' }, { label: t.tagNumber, href: `/transformers/${tid}` }, { label: 'Foundation Checks' }]);
    const checks = FoundationChecks.byTransformer(tid);
    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Foundation Checks — ${t.tagNumber}</h2>
          <div class="page-sub">${checks.length} record${checks.length !== 1 ? 's' : ''}</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck.openAdd('${tid}')`}">+ New Check</button>
        </div>
      </div>
      <div class="card csp-style-b9e7e46305">
        <div class="table-wrap csp-style-1169661891">
          <table>
            <thead><tr>
              <th>Date</th><th>Check Type</th><th>Placement</th>
              <th>Flatness (mm)</th><th>Rail Align (mm)</th><th>Level (mm)</th>
              <th>Status</th><th></th>
            </tr></thead>
            <tbody>
              ${checks.length === 0 ? '<tr><td colspan="8" class="text-center text-muted">No records yet.</td></tr>' :
                checks.map(c => `<tr>
                  <td>${fmtDate(c.checkDate)}</td>
                  <td>${typeMeta(c.checkType).label}</td>
                  <td>${PLACEMENT_TYPES.find(p=>p.value===c.placementType)?.label || c.placementType || '—'}</td>
                  <td>${c.flatnessMm ?? '—'}</td>
                  <td>${c.railAlignMm ?? '—'}</td>
                  <td>${c.railLevelMm ?? '—'}</td>
                  <td>${statusBadge(c.overallStatus)}</td>
                  <td><button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck.renderDetail('${c.id}')`}">View</button></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`);
  }

  /* ── Detail view ─────────────────────────────────────────────── */
  function renderDetail(id) {
    const c = FoundationChecks.find(id);
    if (!c) { toast('Record not found.', 'error'); return; }
    const t = Transformers.find(c.transformerId);
    setBreadcrumb([
      { label: 'Foundation Checks', href: '/foundation-checks' },
      { label: `${typeMeta(c.checkType).label} — ${fmtDate(c.checkDate)}` },
    ]);
    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">${typeMeta(c.checkType).label}</h2>
          <div class="page-sub">${t?.tagNumber || '—'} · ${fmtDate(c.checkDate)}</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck.openEdit('${id}')`}">Edit</button>
          ${Auth.canDelete(c) ? `<button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck.confirmDelete('${id}')`}">Delete</button>` : ''}
        </div>
      </div>

      <div class="csp-style-f1117a4a4f">
        <!-- Overview -->
        <div class="card">
          <div class="card-header"><h3 class="card-title">Overview</h3></div>
          <div class="card-body">
            ${kv('Check Type',    typeMeta(c.checkType).label)}
            ${kv('Transformer',   t?.tagNumber || '—')}
            ${kv('Check Date',    fmtDate(c.checkDate))}
            ${kv('Placement Type', PLACEMENT_TYPES.find(p=>p.value===c.placementType)?.label || '—')}
            ${kv('Overall Status', statusBadge(c.overallStatus))}
            ${kv('Checked By',   c.checkedBy || '—')}
          </div>
        </div>

        <!-- Measurements -->
        <div class="card">
          <div class="card-header"><h3 class="card-title">Measurements</h3></div>
          <div class="card-body">
            ${kv('Foundation Flatness',  c.flatnessMm != null ? c.flatnessMm + ' mm' : '—')}
            ${kv('Rail Alignment',       c.railAlignMm != null ? c.railAlignMm + ' mm' : '—')}
            ${kv('Grouting Strength', c.groutingStrengthMpa != null ? c.groutingStrengthMpa + ' MPa' : '—')}
            ${kv('Rail Level',           c.railLevelMm != null ? c.railLevelMm + ' mm' : '—')}
            ${kv('Surface Condition',    c.surfaceCondition || '—')}
            ${kv('Drain Pit Clear',      c.drainPitClear != null ? (c.drainPitClear ? 'Yes' : 'No') : '—')}
            ${kv('Anchor Bolts OK',      c.anchorBoltsOk != null ? (c.anchorBoltsOk ? 'Yes' : 'No') : '—')}
          </div>
        </div>

        <!-- Earthing & Civil -->
        <div class="card">
          <div class="card-header"><h3 class="card-title">Civil & Earthing</h3></div>
          <div class="card-body">
            ${kv('Earthing Connected', c.earthingConnected != null ? (c.earthingConnected ? 'Yes' : 'No') : '—')}
            ${kv('Earth Pit Ready',        c.earthPitReady != null ? (c.earthPitReady ? 'Yes' : 'No') : '—')}
            ${kv('Cable Trench Clear',     c.cableTrenchClear != null ? (c.cableTrenchClear ? 'Yes' : 'No') : '—')}
            ${kv('Firewall Erected',       c.firewallErected != null ? (c.firewallErected ? 'Yes' : 'No') : '—')}
            ${kv('Oil Containment Ready',  c.oilContainmentReady != null ? (c.oilContainmentReady ? 'Yes' : 'No') : '—')}
          </div>
        </div>

        <!-- Notes -->
        <div class="card">
          <div class="card-header"><h3 class="card-title">Notes &amp; Observations</h3></div>
          <div class="card-body">
            <p class="csp-style-5fac2a3318">${esc(c.notes || 'No notes.')}</p>
          </div>
        </div>
      </div>`);
  }

  function kv(label, val) {
    return `<div class="csp-style-2a762785d8">
      <span class="csp-style-3dd4e0791a">${label}</span>
      <span class="csp-style-f8277db2d1">${val}</span>
    </div>`;
  }

  /* ── Add / Edit modal ────────────────────────────────────────── */
  function openAdd(transformerId) {
    const tid  = transformerId || Transformers.all()[0]?.id;
    const wos  = tid ? _loadWOs(tid) : [];
    const tOpts = Transformers.all().map(t => `<option value="${t.id}" ${t.id===tid?'selected':''}>${t.tagNumber} — ${t.serialNumber}</option>`).join('');

    Modal.open('New Foundation Check', `
      <form class="csp-style-02c5db5b66" id="fc-form" data-csp-onsubmit="${sealDelegatedAction`ViewFoundationCheck.save(event)`}">

        <div class="form-group csp-style-5a3d0da718">
          <label for="fc-transformerId">Transformer *</label>
          <select id="fc-transformerId" required data-csp-onchange="${sealDelegatedAction`ViewFoundationCheck._loadWOs(this.value)`}">${tOpts}</select>
        </div>
        <div class="form-group">
          <label for="fc-workOrderId">Work Order</label>
          <select id="fc-workOrderId">
            <option value="">— none —</option>
            ${wos.map(w=>`<option value="${w.id}">${w.workOrderCode}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="fc-checkType">Check Type *</label>
          <select id="fc-checkType" required>
            ${CHECK_TYPES.map(t=>`<option value="${t.value}">${t.label}</option>`).join('')}
          </select>
        </div>

        <div class="form-group">
          <label for="fc-checkDate">Check Date *</label>
          <input type="date" id="fc-checkDate" required value="${new Date().toISOString().slice(0,10)}">
        </div>
        <div class="form-group">
          <label for="fc-placementType">Placement Type</label>
          <select id="fc-placementType">
            ${PLACEMENT_TYPES.map(p=>`<option value="${p.value}">${p.label}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="fc-checkedBy">Checked By</label>
          <input type="text" id="fc-checkedBy" placeholder="Engineer name">
        </div>

        <div class="csp-style-068a8ddc17"><div class="form-section-title">Foundation Measurements</div></div>

        <div class="form-group">
          <label for="fc-flatnessMm">Foundation Flatness (mm)</label>
          <input type="number" id="fc-flatnessMm" step="0.1" placeholder="max deviation from level">
        </div>
        <div class="form-group">
          <label for="fc-railAlignMm">Rail Alignment (mm)</label>
          <input type="number" id="fc-railAlignMm" step="0.1" placeholder="roller-based only">
        </div>
        <div class="form-group">
          <label for="fc-railLevelMm">Rail Level (mm)</label>
          <input type="number" id="fc-railLevelMm" step="0.1" placeholder="roller-based only">
        </div>

        <div class="form-group">
          <label for="fc-groutingStrengthMpa">Grouting Strength (MPa)</label>
          <input type="number" id="fc-groutingStrengthMpa" min="0" max="80" step="0.1">
        </div>

        <div class="form-group">
          <label for="fc-surfaceCondition">Surface Condition</label>
          <select id="fc-surfaceCondition">
            <option value="">— select —</option>
            <option value="DRY_CLEAN">Dry &amp; Clean</option>
            <option value="DAMP">Damp</option>
            <option value="WET">Wet</option>
            <option value="CRACKED">Cracked / Damaged</option>
          </select>
        </div>
        <div class="form-group csp-style-17ce5c39e7">
          <label class="csp-style-b471e2adb0">
            <input type="checkbox" id="fc-drainPitClear"> Drain Pit Clear
          </label>
          <label class="csp-style-b471e2adb0">
            <input type="checkbox" id="fc-anchorBoltsOk"> Anchor Bolts OK
          </label>
        </div>

        <div class="csp-style-068a8ddc17"><div class="form-section-title">Civil &amp; Earthing</div></div>

        <div class="csp-style-3788870d35">
          <label class="csp-style-b471e2adb0">
            <input type="checkbox" id="fc-earthingConnected"> Earthing Connected
          </label>
          <label class="csp-style-b471e2adb0">
            <input type="checkbox" id="fc-earthPitReady"> Earth Pit Ready
          </label>
          <label class="csp-style-b471e2adb0">
            <input type="checkbox" id="fc-cableTrenchClear"> Cable Trench Clear
          </label>
          <label class="csp-style-b471e2adb0">
            <input type="checkbox" id="fc-firewallErected"> Firewall Erected
          </label>
          <label class="csp-style-b471e2adb0">
            <input type="checkbox" id="fc-oilContainmentReady"> Oil Containment Ready
          </label>
        </div>

        <div class="csp-style-068a8ddc17"><div class="form-section-title">Access Road &amp; Placement (R1 review)</div></div>
        <div class="csp-style-06633e014a">
          Inspect the access road from the main road to the substation for smooth movement of the equipment to the
          foundation. Unloading and placement onto the foundation is typically a manual process in Indian conditions;
          practice varies by region.
        </div>
        <div class="form-group">
          <label for="fc-accessRoadCondition">Access Road Condition</label>
          <select id="fc-accessRoadCondition">
            <option value="">— Not inspected —</option>
            <option value="OK">OK — Clear for Equipment Movement</option>
            <option value="RESTRICTED">Restricted — Improvement Needed</option>
            <option value="BLOCKED">Blocked / Not Passable</option>
          </select>
        </div>
        <div class="form-group csp-style-4256e12c80">
          <label for="fc-placementMethod">Unloading &amp; Placement Method</label>
          <select id="fc-placementMethod">
            <option value="">— Select —</option>
            <option value="MANUAL_JACKING">Manual — Jacking &amp; Skidding (Indian practice)</option>
            <option value="CRANE">Crane Lift</option>
            <option value="SPMT">SPMT / Hydraulic Platform</option>
            <option value="ROLLERS">Rollers / Rail Skidding</option>
            <option value="OTHER">Other (regional practice — note below)</option>
          </select>
        </div>

        <div class="form-group csp-style-068a8ddc17">
          <label for="fc-overallStatus">Overall Status *</label>
          <select id="fc-overallStatus" required>
            <option value="PENDING">Pending</option>
            <option value="PASS">Pass</option>
            <option value="OBSERVATION">Observation</option>
            <option value="FAIL">Fail</option>
          </select>
        </div>

        <div class="form-group csp-style-068a8ddc17">
          <label for="fc-notes">Notes / Observations</label>
          <textarea id="fc-notes" rows="3" placeholder="Any observations or remediation actions…"></textarea>
        </div>

        <div class="csp-style-51c655c573">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Check</button>
        </div>
      </form>`);
  }

  function openEdit(id) {
    const c = FoundationChecks.find(id);
    if (!c) { toast('Record not found.', 'error'); return; }
    openAdd(c.transformerId);
    // pre-fill after modal renders
    setTimeout(() => {
      ['transformerId','workOrderId','checkType','checkDate','placementType','checkedBy',
       'flatnessMm','railAlignMm','railLevelMm','groutingStrengthMpa','surfaceCondition','overallStatus','notes',
       'accessRoadCondition','placementMethod'].forEach(f => {
        const el = document.getElementById('fc-'+f);
        if (el) el.value = c[f] ?? '';
      });
      ['drainPitClear','anchorBoltsOk','earthingConnected','earthPitReady','cableTrenchClear','firewallErected','oilContainmentReady'].forEach(f => {
        const el = document.getElementById('fc-'+f);
        if (el) el.checked = !!c[f];
      });
      const form = document.getElementById('fc-form');
      if (form) form.dataset.editId = id;
    }, 50);
  }

  function save(e) {
    e.preventDefault();
    if (!Auth.canDo('accessTesting')) { toast('Insufficient permissions', 'danger'); return; }
    const editId = document.getElementById('fc-form')?.dataset?.editId;
    const actor  = Auth.currentUser()?.id || 'system';
    const num = id => { const v = document.getElementById(id)?.value; if (v === '' || v == null) return null; const n = parseFloat(v); return isNaN(n) ? null : n; };

    const data = {
      transformerId:      document.getElementById('fc-transformerId')?.value,
      workOrderId:        document.getElementById('fc-workOrderId')?.value || null,
      checkType:          document.getElementById('fc-checkType')?.value,
      checkDate:          document.getElementById('fc-checkDate')?.value,
      placementType:      document.getElementById('fc-placementType')?.value,
      checkedBy:          document.getElementById('fc-checkedBy')?.value.trim(),
      flatnessMm:         num('fc-flatnessMm'),
      railAlignMm:        num('fc-railAlignMm'),
      railLevelMm:        num('fc-railLevelMm'),
      groutingStrengthMpa: num('fc-groutingStrengthMpa'),
      earthingConnected:  document.getElementById('fc-earthingConnected')?.checked,
      surfaceCondition:   document.getElementById('fc-surfaceCondition')?.value || null,
      drainPitClear:      document.getElementById('fc-drainPitClear')?.checked,
      anchorBoltsOk:      document.getElementById('fc-anchorBoltsOk')?.checked,
      earthPitReady:      document.getElementById('fc-earthPitReady')?.checked,
      cableTrenchClear:   document.getElementById('fc-cableTrenchClear')?.checked,
      firewallErected:    document.getElementById('fc-firewallErected')?.checked,
      oilContainmentReady: document.getElementById('fc-oilContainmentReady')?.checked,
      // R1 review (Section 06 R2): access road + placement method
      accessRoadCondition: document.getElementById('fc-accessRoadCondition')?.value || null,
      placementMethod:     document.getElementById('fc-placementMethod')?.value || null,
      overallStatus:      document.getElementById('fc-overallStatus')?.value,
      notes:              document.getElementById('fc-notes')?.value.trim(),
    };

    if ([data.flatnessMm, data.railAlignMm, data.railLevelMm].some(v => v != null && (!Number.isFinite(v) || v < 0))) {
      toast('Deviation measurements must be finite, non-negative magnitudes.', 'error'); return;
    }
    if (data.groutingStrengthMpa != null && (!Number.isFinite(data.groutingStrengthMpa) || data.groutingStrengthMpa < 0 || data.groutingStrengthMpa > 80)) {
      toast('Grouting strength must be between 0 and 80 MPa.', 'error'); return;
    }
    if (data.overallStatus === 'PASS' && (['WET', 'CRACKED'].includes(data.surfaceCondition) || data.accessRoadCondition === 'BLOCKED')) {
      toast('A wet or damaged surface or blocked access road cannot be recorded as Pass.', 'error'); return;
    }
    if (data.workOrderId && WorkOrders.find(data.workOrderId)?.transformerId !== data.transformerId) {
      toast('Work order must belong to the selected transformer.', 'error'); return;
    }
    if (editId && Auth.refuseMove(FoundationChecks.find(editId), data.transformerId)) return;
    const { valid, errors } = Validate.check(data, {
      transformerId: [Validate.required('Transformer')],
      checkType:     [Validate.required('Check Type')],
      checkDate:     [Validate.required('Check Date')],
    });
    if (!valid) { Validate.showErrors(errors, document.getElementById('fc-form')); return; }

    if (editId) { FoundationChecks.update(editId, data, actor); toast('Foundation check updated.', 'success'); }
    else        { FoundationChecks.create(data, actor);         toast('Foundation check saved.',   'success'); }

    Modal.close();
    _refresh();
  }

  function _refresh() {
    const m = (location.hash || '').match(/foundation-checks\/([^/?#]+)/);
    if (m) renderForTransformer(decodeURIComponent(m[1]));
    else renderPicker();
  }

  function applyFilter(resetPage = false) {
    if (resetPage) Paginator.resetPage('foundchecks');
    const q       = (document.getElementById('fc-search')?.value || '').toLowerCase().trim();
    const typeVal = document.getElementById('fc-type')?.value  || '';
    const statVal = document.getElementById('fc-status')?.value || '';

    let list = FoundationChecks.all();
    if (q) {
      list = list.filter(c => {
        const t = Transformers.find(c.transformerId);
        return [t?.tagNumber||'', t?.serialNumber||''].some(f => f.toLowerCase().includes(q));
      });
    }
    if (typeVal) list = list.filter(c => c.checkType === typeVal);
    if (statVal) list = list.filter(c => c.overallStatus === statVal);

    list = list.sort((a,b) => String(b.checkDate || '').localeCompare(String(a.checkDate || '')));
    const page = Paginator.paginate(list, 'foundchecks');
    renderTable(page.items);

    const pag = document.getElementById('fc-pagination');
    if (pag) pag.innerHTML = Paginator.renderBar(page, 'foundchecks');
  }

  function renderTable(list) {
    const tbody = document.getElementById('fc-tbody');
    if (!tbody) return;
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="text-center text-muted">No foundation checks found.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map(c => {
      const t = Transformers.find(c.transformerId);
      return `<tr>
        <td>${fmtDate(c.checkDate)}</td>
        <td>${t?.tagNumber || '—'}</td>
        <td>${typeMeta(c.checkType).label}</td>
        <td>${PLACEMENT_TYPES.find(p=>p.value===c.placementType)?.label || c.placementType || '—'}</td>
        <td>${c.flatnessMm != null ? c.flatnessMm + ' mm' : '—'}</td>
        <td>${c.railAlignMm != null ? c.railAlignMm + ' mm' : '—'}</td>
        <td>${statusBadge(c.overallStatus)}</td>
        <td>${esc(c.checkedBy || '—')}</td>
        <td class="csp-style-86abdab991">
          <button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck.renderDetail('${c.id}')`}">View</button>
          <button class="btn btn-xs btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck.openEdit('${c.id}')`}">Edit</button>
          ${Auth.canDelete(c) ? `<button class="btn btn-xs btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck.confirmDelete('${c.id}')`}">Del</button>` : ''}
        </td>
      </tr>`;
    }).join('');
  }

  function confirmDelete(id) {
    const c = FoundationChecks.find(id);
    if (!c || Auth.refuseDelete(c)) return;
    Modal.open('Confirm Delete', `
      <p>Delete foundation check <strong>${typeMeta(c.checkType).label}</strong> on <strong>${fmtDate(c.checkDate)}</strong>?</p>
      <p class="text-muted csp-style-097602c1e9">This action cannot be undone.</p>
      <div class="csp-style-b28325de19">
        <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger"    data-csp-onclick="${sealDelegatedAction`ViewFoundationCheck._doDelete('${id}')`}">Delete</button>
      </div>`);
  }

  function _doDelete(id) {
    if (!Auth.canDo('accessTesting')) { toast('Insufficient permissions', 'danger'); return; }
    const actor = Auth.currentUser()?.id || 'system';
    FoundationChecks.delete(id, actor);
    Modal.close();
    toast('Foundation check deleted.', 'success');
    _refresh();
  }

  function _loadWOs(transformerId) {
    const wos = transformerId ? WorkOrders.all().filter(w => w.transformerId === transformerId) : [];
    const sel = document.getElementById('fc-workOrderId');
    if (sel) {
      sel.innerHTML = '<option value="">— none —</option>' + wos.map(w=>`<option value="${w.id}">${w.workOrderCode}</option>`).join('');
    }
    return wos;
  }

  return { render, renderDetail, renderPicker, renderForTransformer, openAdd, openEdit, save, applyFilter, confirmDelete, _doDelete, _loadWOs };
})();
