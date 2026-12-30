import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function fixture(view, records = {}, role = 'ADMIN') {
  const data = structuredClone(records);
  const messages = [], audits = [];
  let user = { id: 'u1', role, isActive: true };
  const fields = {};
  const db = {
    all: t => data[t] || [],
    filter: (t, f) => (data[t] || []).filter(f),
    find: (t, id) => (data[t] || []).find(r => r.id === id),
    update: (t, id, patch) => Object.assign(db.find(t, id), patch),
    insert: (t, r) => { const row = { id: 'new-' + (data[t]?.length || 0), ...r }; (data[t] ||= []).push(row); return row; },
    audit: (...args) => audits.push(args)
  };
  const ctx = vm.createContext({
    DB: db, Auth: {
      currentUser: () => user,
      can: roles => !!user && roles.includes(user.role),
      canDo: () => !!user && user.role !== 'VIEWER',
      wrote: r => r?.createdById === user?.id,
      created: r => r?.createdById === user?.id
    },
    document: { getElementById: id => fields[id] || null },
    toast: (...a) => messages.push(a),
    Modal: { close: () => { throw new Error('modal-closed'); }, confirmDanger: (_a, _b, fn) => fn() },
    WorkOrders: { find: id => db.find('workOrders', id), all: () => db.all('workOrders') },
    Projects: { find: id => db.find('projects', id) },
    PermitsToWork: { find: id => db.find('permits', id), update: (id, p) => db.update('permits', id, p) },
    esc: v => String(v ?? ''), sealDelegatedAction: () => '', renderMain: () => {},
    setBreadcrumb: () => {}, CodeSeq: { next: () => 'PL-001' },
    WorkOrdersDummy: {}, console
  });
  vm.runInContext(fs.readFileSync(new URL('./js/views/' + view + '.js', new URL('../../', import.meta.url)), 'utf8'), ctx);
  return { ctx, db, fields, messages, audits, setUser: u => { user = u; },
    field: (id, value, checked = false) => { fields[id] = { value, checked }; } };
}

test('signing checks role, sequence and numeric OTP', () => {
  const f = fixture('signatures', { signatures: [{ id: 's', workOrderId: 'w', currentStep: 0,
    status: 'PENDING', signingChain: [{ role: 'QA_INSPECTOR', status: 'PENDING' }] }] }, 'VIEWER');
  f.field('sign-method', 'OTP'); f.field('sign-otp', 'abcdef');
  f.ctx.ViewSignatures.confirmSign('s', 0);
  assert.equal(f.db.find('signatures', 's').status, 'PENDING');
  f.field('sign-otp', '123456');
  f.ctx.ViewSignatures.confirmSign('s', 0);
  assert.equal(f.db.find('signatures', 's').signingChain[0].status, 'PENDING');
  f.setUser({ id: 'qa', role: 'QA_INSPECTOR' });
  f.ctx.ViewSignatures.confirmSign('s', 1);
  assert.equal(f.db.find('signatures', 's').currentStep, 0);
  assert.throws(() => f.ctx.ViewSignatures.confirmSign('s', 0), /modal-closed/);
  assert.equal(f.db.find('signatures', 's').status, 'COMPLETED');
});

test('shift handover blocks same person and missing incident details', () => {
  const f = fixture('shifthandover', { shiftHandovers: [{ id: 'h', status: 'DRAFT', shiftDate: '2020-01-01',
    handingOverById: 'u1', takingOverById: 'u1', safetyStatus: 'CLEAR' }] });
  f.ctx.ViewShiftHandover.handOver('h');
  assert.equal(f.db.find('shiftHandovers', 'h').status, 'DRAFT');
  Object.assign(f.db.find('shiftHandovers', 'h'), { takingOverById: 'u2', incidentsOccurred: true });
  f.ctx.ViewShiftHandover.handOver('h');
  assert.equal(f.db.find('shiftHandovers', 'h').status, 'DRAFT');
  f.setUser({ id: 'u1', role: 'ADMIN' });
  Object.assign(f.db.find('shiftHandovers', 'h'), { status: 'HANDED_OVER', incidentDetails: 'details' });
  f.ctx.ViewShiftHandover.acknowledge('h');
  assert.equal(f.db.find('shiftHandovers', 'h').status, 'HANDED_OVER');
});

test('handover finalization reports incomplete prerequisites', () => {
  const f = fixture('handoverreport', { handoverReports: [{ id: 'r', projectId: 'p', status: 'DRAFT',
    omManualChecklist: [{ checked: false }] }], workOrders: [{ id: 'w', projectId: 'p' }],
    defects: [{ workOrderId: 'w', severity: 'CRITICAL', status: 'OPEN' }] });
  f.ctx.ViewHandoverReport.updateStatus('r', 'FINAL', 'p');
  assert.equal(f.db.find('handoverReports', 'r').status, 'DRAFT');
  assert.match(f.messages.at(-1)[0], /checklist incomplete.*critical defects.*signing chains incomplete/);
  f.ctx.ViewHandoverReport.updateStatus('r', 'SIGNED', 'p');
  assert.equal(f.db.find('handoverReports', 'r').status, 'DRAFT');
});

test('permit activation rejects future and invalid validity windows', () => {
  const f = fixture('ptw', { permits: [{ id: 'p', status: 'ISSUED', workDescription: 'inspection',
    issuedToId: 'u2', validFrom: '2999-01-01', validTo: '2999-01-02' }] });
  f.ctx.ViewPTW.updateStatus('p', 'ACTIVE');
  assert.equal(f.db.find('permits', 'p').status, 'ISSUED');
  Object.assign(f.db.find('permits', 'p'), { validFrom: 'invalid' });
  f.ctx.ViewPTW.updateStatus('p', 'ACTIVE');
  assert.equal(f.db.find('permits', 'p').status, 'ISSUED');
});

test('incident and defect closure require evidence and separate closer', () => {
  const i = fixture('incidents', { incidents: [{ id: 'i', status: 'OPEN', severity: 'HIGH' }] });
  i.field('upd-status', 'CLOSED'); i.field('upd-severity', 'HIGH');
  i.field('upd-root', ''); i.field('upd-actions', 'fixed');
  i.ctx.ViewIncidents.updateIncident('i');
  assert.equal(i.db.find('incidents', 'i').status, 'OPEN');
  const d = fixture('defects', { defects: [{ id: 'd', status: 'RESOLVED', foundById: 'u1' }] });
  d.field('defect-upd-status', 'CLOSED'); d.field('defect-upd-assignee', '');
  d.field('defect-upd-rootcause', 'cause'); d.field('defect-upd-resolution', 'fixed');
  d.ctx.ViewDefects.updateDefect('d');
  assert.equal(d.db.find('defects', 'd').status, 'RESOLVED');
});

test('punch closure and complaint resolution reject missing authorization', () => {
  const p = fixture('punchlist', { punchItems: [{ id: 'p', status: 'OPEN', createdById: 'u1' }] });
  p.field('pl-upd-status', 'CLOSED'); p.field('pl-upd-priority', 'HIGH');
  p.field('pl-upd-assign', ''); p.field('pl-upd-target', ''); p.field('pl-upd-resolution', 'fixed');
  p.ctx.ViewPunchList.updateItem('p');
  assert.equal(p.db.find('punchItems', 'p').status, 'OPEN');
  const c = fixture('complaints', { complaints: [{ id: 'c', status: 'UNDER_REVIEW' }] }, 'VIEWER');
  c.field('res-text', 'fixed');
  c.ctx.ViewComplaints._doResolve('c');
  assert.equal(c.db.find('complaints', 'c').status, 'UNDER_REVIEW');
});

test('risk approval and LOTO removal enforce permissions', () => {
  const r = fixture('riskassessment', { riskAssessments: [{ id: 'r', status: 'DRAFT', hazards: [{}] }] }, 'VIEWER');
  r.ctx.ViewRiskAssessment.approveRA('r');
  assert.equal(r.db.find('riskAssessments', 'r').status, 'DRAFT');
  const l = fixture('loto', { lotoRecords: [{ id: 'l', removedAt: null }] }, 'VIEWER');
  l.ctx.ViewLOTO.doRemove('l');
  assert.equal(l.db.find('lotoRecords', 'l').removedAt, null);
});

test('hot work cannot issue with failed or absent safety checks', () => {
  const h = fixture('hotwork', { hotWorkPermits: [{ id: 'h', status: 'DRAFT', requestedById: 'other',
    safetyChecklist: [{ result: 'NOT_OK' }] }] }, 'SAFETY_OFFICER');
  h.ctx.ViewHotWork.issueHWP('h');
  assert.equal(h.db.find('hotWorkPermits', 'h').status, 'DRAFT');
});

test('legacy signing chains retain prior signatures without automatic mutation', () => {
  const f = fixture('signatures', { workOrders: [{ id: 'w', workOrderCode: 'WO' }],
    signatures: [{ id: 's', workOrderId: 'w', status: 'COMPLETED', currentStep: 4,
      signingChain: [{ role: 'MANUFACTURER_ENGINEER', label: 'Manufacturer', status: 'SIGNED' }] }] });
  f.ctx.ViewSignatures.render('w');
  const s = f.db.find('signatures', 's');
  assert.equal(s.signingChain[0].status, 'SIGNED');
  assert.equal(s.signingChain.length, 1);
  assert.equal(s.currentStep, 4); assert.equal(s.status, 'COMPLETED');
});

test('hot work failed checks create linked punch items without issuing the permit', () => {
  const f = fixture('hotwork');
  for (const [id, value] of Object.entries({
    'hwp-type': 'WELDING', 'hwp-location': 'Bay 1', 'hwp-desc': 'Inspection',
    'hwp-from': '2020-01-01T10:00', 'hwp-to': '2020-01-01T12:00', 'hwp-firewatch': 'u2'
  })) f.field(id, value);
  for (let n = 0; n < 11; n++) f.field('hwp-prec-' + n, n === 2 ? 'NOT_OK' : 'OK');
  f.ctx.toast = () => { throw new Error('saved'); };
  assert.throws(() => f.ctx.ViewHotWork.createHWP('p'), /saved/);
  const permit = f.db.all('hotWorkPermits')[0];
  const punch = f.db.all('punchItems')[0];
  assert.equal(permit.status, 'DRAFT'); assert.equal(permit.safetyChecklist.length, 11);
  assert.equal(punch.hotWorkPermitId, permit.id); assert.equal(punch.projectId, 'p');
  assert.equal(punch.status, 'OPEN');
});

test('complete handover can advance with independent reviewer', () => {
  const f = fixture('handoverreport', { handoverReports: [{ id: 'r', projectId: 'p', status: 'DRAFT',
    generatedById: 'author', omManualChecklist: [{ checked: true }] }],
    workOrders: [{ id: 'w', projectId: 'p' }],
    signatures: [{ workOrderId: 'w', status: 'COMPLETED',
      signingChain: ['MANUFACTURER_ENGINEER','QA_INSPECTOR','CUSTOMER_REP','SERVICE_MANAGER',
        'PROJECT_MANAGER','PLANT_HEAD'].map(role => ({ role, status: 'SIGNED' })) }] });
  f.ctx.toast = () => { throw new Error('saved'); };
  assert.throws(() => f.ctx.ViewHandoverReport.updateStatus('r', 'FINAL', 'p'), /saved/);
  assert.equal(f.db.find('handoverReports', 'r').status, 'FINAL');
});

test('incident cannot skip investigation; evidenced closure succeeds', () => {
  const f = fixture('incidents', { incidents: [{ id: 'i', status: 'OPEN', severity: 'HIGH' }] });
  f.field('upd-status', 'CLOSED'); f.field('upd-severity', 'HIGH');
  f.field('upd-root', 'Cause'); f.field('upd-actions', 'Actions');
  f.ctx.ViewIncidents.updateIncident('i');
  assert.equal(f.db.find('incidents', 'i').status, 'OPEN');
  f.db.find('incidents', 'i').status = 'CORRECTIVE_ACTION';
  assert.throws(() => f.ctx.ViewIncidents.updateIncident('i'), /modal-closed/);
  assert.equal(f.db.find('incidents', 'i').status, 'CLOSED');
});
