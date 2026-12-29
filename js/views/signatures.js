/**
 * signatures.js — Multi-party digital signing chain
 * Chain: Manufacturer Engineer → QA Inspector → Customer Rep → Third-Party Inspector
 */

const ViewSignatures = globalThis.ViewSignatures = (() => {

  const CHAIN_ROLES = [
    { role: 'MANUFACTURER_ENGINEER', label: 'Manufacturer Engineer', icon: '🔧' },
    { role: 'QA_INSPECTOR',          label: 'QA Inspector',          icon: '🔍' },
    { role: 'CUSTOMER_REP',          label: 'Customer Representative',icon: '🏢' },
    { role: 'SERVICE_MANAGER', label: 'Commissioning Lead', icon: '✓' },
    { role: 'PROJECT_MANAGER', label: 'Project Manager', icon: '✓' },
    { role: 'PLANT_HEAD', label: 'Handover Authority', icon: '✓' },
  ];

  /* ── Ensure signature record exists for a work order ─────────────── */
  function ensureSignatureRecord(woId) {
    let rec = DB.filter('signatures', s => s.workOrderId === woId)[0];
    if (!rec) {
      rec = DB.insert('signatures', {
        workOrderId: woId,
        signingChain: CHAIN_ROLES.map(r => ({ ...r, status: 'PENDING', signedAt: null, signedById: null, method: null })),
        currentStep: 0,
        status: 'PENDING',
        events: [],
      });
    }
    return rec;
  }

  /* ── Render the signing chain for a work order ───────────────────── */
  function render(woId) {
    if (!woId) { renderPicker(); return; }
    const wo  = WorkOrders.find(woId);
    if (!wo) { renderMain(`<div class="empty-state">Work order not found.</div>`); return; }

    const sig = ensureSignatureRecord(woId);
    const u   = Auth.currentUser();

    setBreadcrumb([
      { label: 'Work Orders', href: '/workorders' },
      { label: wo.workOrderCode, href: `/workorders/${woId}` },
      { label: 'Signatures' },
    ]);

    const chainHtml = sig.signingChain.map((step, i) => {
      const signed   = step.status === 'SIGNED';
      const isCurrent = i === sig.currentStep && sig.status !== 'COMPLETED';
      const canSign  = isCurrent && !!u && Auth.can([step.role]);
      const stateClass = signed ? 'chain-signed' : isCurrent ? 'chain-current' : 'chain-pending';

      return `
        <div class="chain-step ${stateClass}">
          <div class="chain-step-num">
            ${signed ? '✓' : i + 1}
          </div>
          <div class="chain-step-body">
            <div class="chain-step-title">${esc(step.icon)} ${esc(step.label)}</div>
            ${signed ? `
              <div class="chain-step-meta">
                Signed by <strong>${esc(DB.find('users', step.signedById)?.fullName ?? '—')}</strong>
                via ${esc(step.method)} · ${fmtDateTime(step.signedAt)}
              </div>` : isCurrent ? `
              <div class="chain-step-meta text-blue">Awaiting signature</div>` : `
              <div class="chain-step-meta text-muted">Waiting for previous step</div>`
            }
          </div>
          ${canSign ? `
            <button class="btn btn-sm btn-primary" data-csp-onclick="${sealDelegatedAction`ViewSignatures.openSignModal('${sig.id}', ${i})`}">
              Sign Now
            </button>` : ''}
        </div>`;
    }).join('');

    const allDone = sig.status === 'COMPLETED';

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Signing Chain</h2>
          <p class="page-sub">${wo.workOrderCode} · ${allDone ? '✅ All signatures collected' : `Step ${sig.currentStep + 1} of ${sig.signingChain.length} pending`}</p>
        </div>
        ${allDone ? `<button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewSignatures.printReport('${woId}')`}">🖨 Print Report</button>` : ''}
      </div>

      <div class="card">
        <div class="signing-chain">${chainHtml}</div>
      </div>

      ${allDone ? `
        <div class="card csp-style-ed274d750b">
          <div class="csp-style-cca31025d7">
            <div class="csp-style-13fa269638">✅</div>
            <div class="csp-style-342dc52bca">All signatures collected</div>
            <div class="csp-style-12e78fe27f">
              This commissioning report is fully signed and compliant.
            </div>
            <button class="btn btn-primary csp-style-2239d6d55d" data-csp-onclick="${sealDelegatedAction`ViewSignatures.printReport('${woId}')`}">
              🖨 Print / Save as PDF
            </button>
          </div>
        </div>` : ''}
    `);
  }

  /* ── Work order picker (when no WO ID provided) ─────────────────── */
  function renderPicker() {
    setBreadcrumb([{ label: 'Signatures' }]);
    const wos = WorkOrders.all();
    const rows = wos.length === 0
      ? `<tr><td colspan="4" class="text-center text-muted csp-style-42aa6d9c6f">No work orders</td></tr>`
      : wos.map(w => {
          const sig = DB.filter('signatures', s => s.workOrderId === w.id)[0];
          const status = sig?.status ?? 'NOT STARTED';
          return `<tr>
            <td class="font-mono">${w.workOrderCode}</td>
            <td>${w.type.replace(/_/g,' ')}</td>
            <td><span class="badge ${status==='COMPLETED'?'badge-success':status==='PENDING'?'badge-warning':'badge-outline'}">${status}</span></td>
            <td><button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`Router.navigate('/signatures/${w.id}')`}">Open →</button></td>
          </tr>`;
        }).join('');

    renderMain(`
      <div class="page-header"><h2 class="page-title">Signatures</h2></div>
      <div class="card csp-style-811b697b85">
        <table class="data-table">
          <thead><tr><th>Code</th><th>Type</th><th>Chain Status</th><th></th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`);
  }

  /* ── Sign modal ──────────────────────────────────────────────────── */
  function openSignModal(sigId, stepIndex) {
    Modal.open('Sign Commissioning Report', `
      <div class="form-group">
        <label for="sign-method" class="form-label">Signing Method</label>
        <select id="sign-method" class="form-control">
          <option value="OTP">OTP (One-Time Password)</option>
          <option value="DSC">DSC (Digital Signature Certificate)</option>
          <option value="AADHAAR">Aadhaar eSign</option>
        </select>
      </div>
      <div id="otp-section" class="form-group">
        <label for="sign-otp" class="form-label">OTP Code <span class="text-muted">(demo: any 6 digits)</span></label>
        <input type="text" id="sign-otp" class="form-control" maxlength="6" placeholder="123456" />
      </div>
      <div class="form-group">
        <label class="form-label">Declaration</label>
        <div class="alert alert-info csp-style-67102e336d">
          I hereby confirm that the commissioning activities described in this report have been
          performed in accordance with IEC 60076 / IS 2026 standards and the results recorded are
          accurate to the best of my knowledge.
        </div>
      </div>
      <div class="csp-style-93cad0d4e3">
        <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewSignatures.confirmSign('${sigId}', ${stepIndex})`}">
          ✍ Confirm Signature
        </button>
      </div>
    `, 'sm');

    document.getElementById('sign-method').addEventListener('change', e => {
      document.getElementById('otp-section').style.display = e.target.value === 'OTP' ? '' : 'none';
    });
  }

  /* ── Confirm sign ────────────────────────────────────────────────── */
  function confirmSign(sigId, stepIndex) {
    const method = document.getElementById('sign-method')?.value;
    if (method === 'OTP') {
      const otp = document.getElementById('sign-otp')?.value;
      if (!/^\d{6}$/.test(otp || '')) { toast('Enter a 6-digit OTP', 'error'); return; }
    }

    const sig = DB.find('signatures', sigId);
    if (!sig) return;
    if (stepIndex !== sig.currentStep) { toast('Not your turn in the signing chain', 'error'); return; }

    const u = Auth.currentUser();
    const step = sig.signingChain[stepIndex];
    if (!u || !step || sig.status === 'COMPLETED' || step.status !== 'PENDING' || !Auth.can([step.role])) {
      toast('You are not authorised to sign this step', 'danger'); return;
    }
    if (!['OTP', 'DSC', 'AADHAAR'].includes(method)) { toast('Select a signing method', 'danger'); return; }
    const chain = [...sig.signingChain];
    chain[stepIndex] = { ...chain[stepIndex], status: 'SIGNED', signedById: u.id, signedAt: now(), method };

    const nextStep   = stepIndex + 1;
    const allDone    = nextStep >= chain.length;
    const newStatus  = allDone ? 'COMPLETED' : 'PENDING';
    const events     = [...(sig.events || []), { sequence: stepIndex, signedById: u.id, method, signedAt: now() }];

    DB.update('signatures', sigId, { signingChain: chain, currentStep: nextStep, status: newStatus, events });
    DB.audit(u.id, 'Signature', sigId, 'SIGN', null, { step: stepIndex, method });

    Modal.close();
    toast('Signature recorded ✓', 'success');
    render(sig.workOrderId);
  }

  /* ── Print report ────────────────────────────────────────────────── */
  function printReport(woId) {
    const wo  = WorkOrders.find(woId);
    const sig = DB.filter('signatures', s => s.workOrderId === woId)[0];
    const steps = CommissioningSteps.byWorkOrder(woId);
    const t   = Transformers.find(wo?.transformerId);

    const stepRows = steps.map(s => `
      <tr>
        <td>${s.stepCode}</td>
        <td>${esc(s.title)}</td>
        <td data-csp-style="color:${s.status==='PASSED'?'green':s.status==='FAILED'?'red':s.status==='WAIVED'?'#b45309':'gray'}">${s.status}</td>
        <td>${s.completedAt ? fmtDate(s.completedAt) : '—'}</td>
        <td>${esc(s.notes || '—')}</td>
      </tr>`).join('');

    const sigRows = (sig?.signingChain || []).filter(s => s.status === 'SIGNED').map(s => `
      <tr>
        <td>${esc(s.label)}</td>
        <td>${esc(DB.find('users', s.signedById)?.fullName ?? '—')}</td>
        <td>${esc(s.method)}</td>
        <td>${s.signedAt ? fmtDateTime(s.signedAt) : '—'}</td>
      </tr>`).join('');

    const html = `<!DOCTYPE html><html><head>
      <title>Commissioning Report — ${wo?.workOrderCode}</title>
      <style>
        body{font-family:Arial,sans-serif;font-size:12px;color:#111;padding:20mm}
        h1{color:#1e3a8a;font-size:18px;border-bottom:2px solid #1e3a8a;padding-bottom:6px}
        h2{color:#1e3a8a;font-size:14px;margin-top:20px;border-bottom:1px solid #ddd;padding-bottom:3px}
        table{width:100%;border-collapse:collapse;margin-top:8px}
        th{background:#eff6ff;text-align:left;padding:5px 8px;font-size:11px}
        td{padding:4px 8px;border-bottom:1px solid #eee}
        .meta{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin:12px 0}
        .meta-item{background:#f9fafb;padding:8px;border-radius:4px}
        .meta-item label{font-size:10px;color:#666;display:block;margin-bottom:2px}
        .meta-item span{font-weight:600}
        footer{margin-top:30px;font-size:10px;color:#888;text-align:center;border-top:1px solid #ddd;padding-top:8px}
        @media print{body{padding:0}}
      </style>
    </head><body>
      <h1>Transformer Commissioning Report</h1>
      <div class="meta">
        <div class="meta-item"><label>Work Order</label><span>${wo?.workOrderCode ?? '—'}</span></div>
        <div class="meta-item"><label>Transformer Tag</label><span>${t?.tagNumber ?? '—'}</span></div>
        <div class="meta-item"><label>Serial No.</label><span>${t?.serialNumber ?? '—'}</span></div>
        <div class="meta-item"><label>MVA Rating</label><span>${t?.mvaRating ?? '—'} MVA</span></div>
        <div class="meta-item"><label>Vector Group</label><span>${t?.vectorGroup ?? '—'}</span></div>
        <div class="meta-item"><label>Status</label><span>${sig?.status ?? '—'}</span></div>
      </div>
      <h2>Commissioning Steps</h2>
      <table><thead><tr><th>Code</th><th>Title</th><th>Status</th><th>Completed</th><th>Notes</th></tr></thead>
      <tbody>${stepRows || '<tr><td colspan="5">No steps</td></tr>'}</tbody></table>
      <h2>Digital Signatures</h2>
      <table><thead><tr><th>Role</th><th>Signatory</th><th>Method</th><th>Date</th></tr></thead>
      <tbody>${sigRows || '<tr><td colspan="4">No signatures yet</td></tr>'}</tbody></table>
      <footer>Generated ${new Date().toLocaleString('en-IN')} · TransformerFSP · IEC 60076 / IS 2026 Compliant</footer>
    </body></html>`;

    const w = window.open('', '_blank');
    // A blocked pop-up returned null and the next line threw, so the button
    // appeared to do nothing at all. Tell the user what happened.
    if (!w) { toast('Pop-up blocked — please allow pop-ups for this site and try again', 'warning'); return; }
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 500);
  }

  /* ── Utility ─────────────────────────────────────────────────────── */
  function fmtDate(d) { return d ? new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '—'; }
  function fmtDateTime(d) { return d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'; }
  function now() { return new Date().toISOString(); }

  return { render, openSignModal, confirmSign, printReport };
})();
