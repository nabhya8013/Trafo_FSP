import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const STOP = Symbol('write');
function setup(file, values = {}, records = {}) {
  const elements = new Map();
  const messages = [];
  const writes = [];
  const element = id => {
    if (!elements.has(id)) {
      const v = values[id];
      elements.set(id, { value: typeof v === 'string' ? v : '', checked: v === true, dataset: {}, style: {}, querySelectorAll: () => [],
        addEventListener(type, fn) { this[type] = fn; } });
    }
    return elements.get(id);
  };
  const find = (table, id) => records[table]?.find(r => r.id === id);
  const write = (...args) => { writes.push(args); throw STOP; };
  const ctx = {
    document: { getElementById: element, querySelector: () => null, querySelectorAll: () => [] },
    DB: { find, all: t => records[t] || [], filter: (t, fn) => (records[t] || []).filter(fn), insert: write, update: write },
    Auth: { can: () => true, canDo: () => true, currentUser: () => ({ id: 'reviewer' }),
      created: () => false, refuseMove: () => false },
    Validate: { required: () => () => null, check: () => ({ valid: true, errors: {} }) },
    WorkOrders: { find: id => find('workOrders', id) },
    Transformers: { all: () => [], find: id => find('transformers', id) },
    toast: msg => messages.push(msg),
    Modal: { close() {}, open() {} },
    Router: { register() {} },
    sealDelegatedAction: () => '',
    Users: { all: () => [] },
    AdminSettings: { feature: () => false },
    esc: v => String(v ?? ''), console,
  };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(new URL('./js/views/' + file + '.js', new URL('../../', import.meta.url)), 'utf8'), ctx);
  return { ctx, element, messages, writes };
}
function invoke(fn) {
  try { fn(); } catch (err) { if (err !== STOP) throw err; }
}
const event = { preventDefault() {} };

test('foundation rejects negative deviations and contradictory pass, accepts valid record', () => {
  const v = { 'fc-transformerId': 't', 'fc-checkType': 'PRE_PLACEMENT', 'fc-checkDate': '2025-01-01',
    'fc-flatnessMm': '-1', 'fc-overallStatus': 'PASS' };
  let h = setup('foundationcheck', v);
  invoke(() => h.ctx.ViewFoundationCheck.save(event));
  assert.equal(h.writes.length, 0);
  h = setup('foundationcheck', { ...v, 'fc-flatnessMm': '2', 'fc-surfaceCondition': 'CRACKED' });
  invoke(() => h.ctx.ViewFoundationCheck.save(event));
  assert.equal(h.writes.length, 0);
  h = setup('foundationcheck', { ...v, 'fc-flatnessMm': '2' });
  invoke(() => h.ctx.ViewFoundationCheck.save(event));
  assert.equal(h.writes[0][0], 'foundationChecks');
});

test('tank rejects invalid humidity and accepts valid measurements', () => {
  const v = { 'tc-f-transformer': 't', 'tc-f-date': '2025-01-01', 'tc-f-type': 'PRE_UNLOADING',
    'tc-f-status': 'PASS', 'tc-f-humidity': '101' };
  let h = setup('tankcheck', v);
  invoke(() => h.ctx.ViewTankCheck.save());
  assert.equal(h.writes.length, 0);
  h = setup('tankcheck', { ...v, 'tc-f-humidity': '65' });
  invoke(() => h.ctx.ViewTankCheck.save());
  assert.equal(h.writes[0][0], 'tankChecks');
});

test('device checks reject reversed pressure dates and contradictory loop result', () => {
  const v = { 'edc-tx': 't', 'edc-date': '2025-01-01', 'edc-pt-start': '2025-02-02',
    'edc-pt-end': '2025-02-01' };
  let h = setup('erectiondevicechecks', v);
  invoke(() => h.ctx.ViewErectionDeviceChecks._save());
  assert.equal(h.writes.length, 0);
  h = setup('erectiondevicechecks', { ...v, 'edc-pt-end': '2025-02-03',
    'edc-mbox-loop-ir': '50', 'edc-mbox-loop-result': 'PASS' });
  invoke(() => h.ctx.ViewErectionDeviceChecks._save());
  assert.equal(h.writes.length, 0);
  h = setup('erectiondevicechecks', { ...v, 'edc-pt-end': '2025-02-03' });
  invoke(() => h.ctx.ViewErectionDeviceChecks._save());
  assert.equal(h.writes[0][0], 'erectionDeviceChecks');
});

test('inventory rejects duplicate codes and reversed calibration dates', () => {
  const v = { 'tp-itemCode': 'AB-1', 'tp-itemName': 'Meter', 'tp-cat': 'MEASURING_INSTRUMENT',
    'tp-status': 'AVAILABLE', 'tp-requiresCalibration': true,
    'tp-lastCalibratedDate': '2025-03-01', 'tp-calibrationExpiryDate': '2025-02-01' };
  let h = setup('tandinventory', v);
  invoke(() => h.ctx.ViewTandPInventory.save(event));
  assert.equal(h.writes.length, 0);
  h = setup('tandinventory', { ...v, 'tp-calibrationExpiryDate': '2025-04-01' },
    { tandpItems: [{ id: 'old', itemCode: 'ab-1' }] });
  invoke(() => h.ctx.ViewTandPInventory.save(event));
  assert.equal(h.writes.length, 0);
  h = setup('tandinventory', { ...v, 'tp-calibrationExpiryDate': '2025-04-01' });
  invoke(() => h.ctx.ViewTandPInventory.save(event));
  assert.equal(h.writes[0][0], 'tandpItems');
});

test('T&P and pre-commissioning require parent and date', () => {
  for (const [file, api] of [['tpchecks','ViewTPChecks'], ['precommtests','ViewPreCommTests']]) {
    const h = setup(file);
    const actual = h.ctx[api] || Object.values(h.ctx).find(v => typeof v?._save === 'function');
    assert.ok(actual);
    invoke(() => actual._save());
    assert.equal(h.writes.length, 0);
    assert.ok(h.messages.length);
  }
});

test('bushing results respect thresholds and incomplete rows', () => {
  const h = setup('bushingtest');
  const b = h.ctx.ViewBushingTest;
  assert.equal(b.bushingResult(0.4, 5), 'PASS');
  assert.equal(b.bushingResult(0.7, 10), 'CAUTION');
  assert.equal(b.bushingResult(0.71, 0), 'FAIL');
  assert.equal(b.bushingResult(null, -11), 'FAIL');
  assert.equal(b.bushingResult(null, null), null);
  assert.equal(b.overallResult([{ result: 'PASS' }, { result: null }]), null);
  assert.equal(b.overallResult([{ result: 'FAIL' }, { result: null }]), 'FAIL');
});

test('charging issue requires all checks, independent reviewer and non-final status', () => {
  const c = { id: 'c', status: 'DRAFT', createdById: 'author', transformerId: 't' };
  const h = setup('chargingclearance', {}, { chargingClearances: [c] });
  invoke(() => h.ctx.ViewChargingClearance.issueNow('c'));
  assert.equal(h.writes.length, 0);
  const keys = ['tankChecksDone','foundationChecksDone','nitrogenRelieved','calibrationValid','preCommDone',
    'relaySettingsDone','protectionDone','checklistDone','earthingConnected','fireProtectionReady',
    'oilFilledVerified','buchholzPrimed','coolerConnected','oltcOilFilled','scadaReady','ptwIssued',
    'siteIsolated','signaturesVerified'];
  keys.forEach(k => { c[k] = true; });
  c.createdById = 'reviewer';
  invoke(() => h.ctx.ViewChargingClearance.issueNow('c'));
  assert.equal(h.writes.length, 0);
  c.createdById = 'author';
  c.status = 'REVOKED';
  invoke(() => h.ctx.ViewChargingClearance.issueNow('c'));
  assert.equal(h.writes.length, 0);
  c.status = 'PENDING';
  invoke(() => h.ctx.ViewChargingClearance.issueNow('c'));
  assert.equal(h.writes[0][2].status, 'ISSUED');
});

test('charging save cannot forge final status or edit a final record', () => {
  const v = { 'cc-clearanceNumber': 'CC-1', 'cc-transformerId': 't', 'cc-status': 'ISSUED' };
  let h = setup('chargingclearance', v);
  invoke(() => h.ctx.ViewChargingClearance.save(event));
  assert.equal(h.writes.length, 0);
  h = setup('chargingclearance', { ...v, 'cc-status': 'DRAFT' },
    { chargingClearances: [{ id: 'c', status: 'ISSUED' }] });
  h.element('cc-form').dataset.editId = 'c';
  invoke(() => h.ctx.ViewChargingClearance.save(event));
  assert.equal(h.writes.length, 0);
});

test('commissioning cannot pass with an unresolved blocking observation', () => {
  const h = setup('commissioning', { 'step-new-status': 'PASSED' }, {
    commissioningSteps: [{ id: 's', workOrderId: 'w' }],
    checklistItems: [{ id: 'i', stepId: 's', isBlocking: true, response: 'OBSERVATION' }]
  });
  h.ctx.CommissioningSteps = { find: id => ({ id, workOrderId: 'w' }) };
  h.ctx.ChecklistItems = { byStep: () => [{ isBlocking: true, response: 'OBSERVATION' }] };
  invoke(() => h.ctx.ViewCommissioning.saveStatusUpdate('s', 'w'));
  assert.equal(h.writes.length, 0);
  assert.ok(h.messages.some(m => m.includes('Cannot pass')));
});

test('vacuum sessions reject reversed times and incomplete completion', () => {
  function run(fields) {
    const h = setup('vacuumprocessing');
    h.ctx.FormData = class { get(k) { return fields[k] ?? null; } };
    h.ctx.ViewVacuumProcessing.openAdd('t');
    invoke(() => h.element('vp-form').submit(event));
    return h;
  }
  const base = { transformerId: 't', processType: 'VACUUM_INITIAL', status: 'COMPLETED',
    startTime: '2025-01-02T10:00', endTime: '2025-01-02T09:00' };
  assert.equal(run(base).writes.length, 0);
  assert.equal(run({ ...base, endTime: '' }).writes.length, 0);
  assert.equal(run({ ...base, endTime: '2025-01-02T11:00', relativeHumidity: '101' }).writes.length, 0);
  assert.equal(run({ ...base, endTime: '2025-01-02T11:00' }).writes[0][0], 'vacuumLogs');
});

test('commissioning checklist cannot finalise with pending items', () => {
  const h = setup('commissioningchecklist', { 'ccl-tx': 't', 'ccl-date': '2025-01-01' });
  invoke(() => h.ctx.ViewCommissioningChecklist._saveChecklist(null, true));
  assert.equal(h.writes.length, 0);
  assert.ok(h.messages.some(m => m.includes('Cannot finalise')));
});

test('erection log rejects invalid progress and negative delay', () => {
  const v = { 'erl-logDate': '2025-01-01', 'erl-desc': 'Inspection', 'erl-category': 'ASSEMBLY',
    'erl-pct': '101', 'erl-delay': '-1' };
  let h = setup('erectionlog', v);
  invoke(() => h.ctx.ViewErectionLog.createLog('t', 'p'));
  assert.equal(h.writes.length, 0);
  h = setup('erectionlog', { ...v, 'erl-pct': '50' });
  invoke(() => h.ctx.ViewErectionLog.createLog('t', 'p'));
  assert.equal(h.writes.length, 0);
});

test('vacuum prerequisites are scoped to the requested transformer', () => {
  const h = setup('vacuumprocessing', {}, { foundationChecks: [{ transformerId: 'other' }] });
  const checks = h.ctx.ViewVacuumProcessing.checkVacuumPrerequisites('t');
  assert.equal(checks.length, 10);
  assert.equal(checks.find(c => c.label === 'Foundation Checks').ok, false);
});



test('T&P rejects reversed transfer dates and negative oil readings', () => {
  const base = { 'tpc-tx': 't', 'tpc-date': '2025-01-01',
    'ot-start-0': '2025-02-02', 'ot-end-0': '2025-02-01' };
  let h = setup('tpchecks', base);
  invoke(() => h.ctx.ViewTPChecks._save());
  assert.equal(h.writes.length, 0);
  h = setup('tpchecks', { ...base, 'ot-end-0': '2025-02-03', 'ot-ppm-0': '-1' });
  invoke(() => h.ctx.ViewTPChecks._save());
  assert.equal(h.writes.length, 0);
  h = setup('tpchecks', { ...base, 'ot-end-0': '2025-02-03', 'ot-ppm-0': '1' });
  invoke(() => h.ctx.ViewTPChecks._save());
  assert.equal(h.writes[0][0], 'tpReadinessChecks');
});

test('pre-commissioning rejects humidity and vector mismatch marked pass', () => {
  const base = { 'pct-tx': 't', 'pct-type': 'VECTOR_GROUP', 'pct-date': '2025-01-01', 'pct-result': 'PASS' };
  let h = setup('precommtests', { ...base, 'pct-humidity': '101' });
  invoke(() => h.ctx.ViewPreCommTests._save());
  assert.equal(h.writes.length, 0);
  h = setup('precommtests', { ...base, 'pct-vg-match': 'NO' });
  invoke(() => h.ctx.ViewPreCommTests._save());
  assert.equal(h.writes.length, 0);
  h = setup('precommtests', { ...base, 'pct-humidity': '50', 'pct-vg-match': 'YES' });
  invoke(() => h.ctx.ViewPreCommTests._save());
  assert.equal(h.writes[0][0], 'preCommTests');
});
