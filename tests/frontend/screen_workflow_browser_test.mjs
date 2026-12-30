// Work done on the screens by an author, a colleague and an administrator must all be accepted by the API.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createServer as createSocketServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, extname, sep, join } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let playwright;
for (const path of ['playwright-core', process.env.PLAYWRIGHT_MODULE, 'D:/Trafo_Insights/node_modules/playwright-core'].filter(Boolean)) {
  try { playwright = require(path); break; } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
assert(playwright, 'Install playwright-core or set PLAYWRIGHT_MODULE');
const executablePath = [process.env.CHROME_BIN, process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  playwright.chromium.executablePath()].find(p => p && existsSync(p));
assert(executablePath, 'Set CHROME_BIN');
const root = resolve('.');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const web = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    let content = await readFile(file);
    if (pathname === '/') content = content.toString().replace("connect-src 'self'", "connect-src 'self' " + api);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const close = server => new Promise(resolve => server.close(resolve));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
await listen(web);
const reservation = createSocketServer();
await listen(reservation);
const apiPort = reservation.address().port;
await close(reservation);
const origin = 'http://127.0.0.1:' + web.address().port;
const api = 'http://127.0.0.1:' + apiPort;
const temp = await mkdtemp(join(tmpdir(), 'tfsp-browser-'));
const child = spawn(process.env.PYTHON || 'python', ['browser_sync_fixture.py'], {
  cwd: 'backend', env: { ...process.env, TFSP_BROWSER_TEST_DB: join(temp, 'browser-test.sqlite'),
    TFSP_BROWSER_TEST_PORT: String(apiPort), FRONTEND_ORIGINS: origin }, stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', chunk => { output += chunk; });
child.stderr.on('data', chunk => { output += chunk; });
const exited = new Promise(resolve => child.on('exit', resolve));
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(api + '/health/ready')).ok) { ready = true; break; } } catch {}
    await sleep(200);
  }
  assert(ready, 'Fixture failed to start: ' + output);
  browser = await playwright.chromium.launch({ executablePath, headless: true });
  async function device(email) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => [origin, api].some(base => route.request().url().startsWith(base + '/'))
      ? route.continue() : route.abort());
    await context.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(origin);
    await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
    await page.getByRole('textbox', { name: 'Password' }).fill('BrowserTest-123!');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.locator('#app-shell').waitFor({ state: 'visible' });
    await page.evaluate(() => LazyViews.preloadAll());
    // Fill only what the form lets the user change, and only with what it offers.
    await page.evaluate(() => {
      window.fill = values => Object.entries(values).forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (!el || el.disabled) throw Error('Not editable: ' + id);
        el.value = value;
        if (el.value !== value) throw Error(id + ' does not offer ' + value);
      });
      window.submit = id => document.getElementById(id).requestSubmit();
      window.choices = id => [...document.getElementById(id).options].map(o => o.value);
      window.shown = text => document.getElementById('app-shell').textContent.includes(text);
      window.modalOpen = () => !document.getElementById('modal-overlay').classList.contains('hidden');
      window.must = (ok, text) => { if (!ok) throw Error(text); };
    });
    return page;
  }
  const pageErrors = [];
  /* Everything saved so far must reach the server; a refusal is lost work. */
  async function synced(page, step) {
    let rows;
    for (let i = 0; i < 100; i++) {
      rows = await page.evaluate(() => DB.filter('actionQueue', a => a.status !== 'DONE')
        .map(a => ({ type: a.type, operation: a.operation, status: a.status, error: a.errorMessage, detail: a.errorDetail })));
      if (!rows.length || rows.some(r => r.status === 'FAILED')) break;
      await sleep(200);
    }
    assert.deepEqual(rows, [], step);
  }
  const pull = page => page.evaluate(() => ViewSync.pullFromServer());

  /* ── The author prepares records on the screens ─────────────────── */
  const author = await device('browser@example.com');
  const second = await device('second@example.com');
  const secondId = await second.evaluate(() => Auth.currentUser().id);
  const ids = await author.evaluate(secondId => {
    const me = Auth.currentUser().id;
    const p = Projects.create({ projectCode: 'WF-1', title: 'Workflow', clientName: 'Client' }, me);
    const t = Transformers.create({ tagNumber: 'WF-TF', serialNumber: 'WF-SN', projectId: p.id }, me);
    const wo = WorkOrders.create({ workOrderCode: 'WO-WF-1', type: 'ERECTION', projectId: p.id, transformerId: t.id,
      assignedToId: me, scheduledDate: '2026-01-05T00:00:00.000Z', createdById: me }, me);
    const ra = DB.insert('riskAssessments', { raCode: 'RA-1', title: 'Lifting', workOrderId: wo.id, status: 'DRAFT',
      hazards: [{ id: 'h1', activity: 'Lift', hazard: 'Load', likelihood: 2, severity: 2 }] });
    DB.audit(me, 'RiskAssessment', ra.id, 'CREATE', null, ra);
    const ps = DB.insert('protectionSettings', { regCode: 'PS-1', transformerId: t.id, preparedById: me, createdBy: me,
      datePrepared: '2026-01-02', status: 'PENDING REVIEW' });
    // As the pre-commissioning screen adds it; that screen writes no audit entry.
    const test = DB.insert('preCommTests', { createdById: me, transformerId: t.id, testType: 'IR_PI_WINDING', testDate: '2026-01-05',
      overallResult: 'PENDING', rawData: {} });
    const add = (type, entity, data) => { const rec = DB.insert(type, data); DB.audit(me, entity, rec.id, 'CREATE', null, rec); return rec.id; };
    const base = { projectId: p.id, transformerId: t.id, workOrderId: wo.id };
    const day = add('dailyReports', 'DailyReport', { ...base, reportCode: 'DPR-1', reportDate: '2026-01-05', status: 'DRAFT', preparedById: me });
    const cert = add('workCertificates', 'WorkCertificate', { ...base, certCode: 'WC-1', title: 'Erection', status: 'DRAFT' });
    const dev = add('deviations', 'Deviation', { ...base, deviationNumber: 'DEV-1', severity: 'MAJOR', description: 'Gasket', status: 'OPEN',
      reportedById: me, reportedAt: '2026-01-05T00:00:00.000Z' });
    const course = add('trainingCourses', 'TrainingCourse', { name: 'Work at height', code: 'TRG-1', validityMonths: 12 });
    const trained = add('trainingRecords', 'TrainingRecord', { userId: secondId, courseId: course, completedAt: '2025-01-05', status: 'VALID' });
    const clearance = add('chargingClearances', 'ChargingClearance', { clearanceNumber: 'CC-1', transformerId: t.id, workOrderId: wo.id,
      status: 'PENDING', ...Object.fromEntries(['preCommDone', 'relaySettingsDone', 'protectionDone', 'checklistDone',
        'earthingConnected', 'fireProtectionReady', 'oilFilledVerified', 'buchholzPrimed', 'coolerConnected',
        'oltcOilFilled', 'scadaReady', 'ptwIssued', 'signaturesVerified'].map(key => [key, true])) });
    return { p: p.id, t: t.id, wo: wo.id, ra: ra.id, ps: ps.id, test: test.id, author: me, day, cert, dev, course, trained, clearance, secondId };
  }, secondId);
  await synced(author, 'new records');

  await author.evaluate(() => {
    ViewDocuments.render();
    ViewDocuments.openAddModal();
  });
  await author.locator('#doc-f-file').setInputFiles({ name: 'method.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nTest document') });
  const doc = await author.evaluate(async () => {
    const offered = choices('doc-f-status');
    const preparer = document.getElementById('doc-f-preparer');
    must(preparer.disabled && preparer.value === Auth.currentUser().id, 'preparer is the signed-in user');
    fill({ 'doc-f-title': 'Method statement', 'doc-f-status': 'UNDER_REVIEW' });
    await ViewDocuments.createDocument();
    const rec = DB.all('documents')[0];
    ViewDocuments.openEditModal(rec.id);
    return { id: rec.id, offered, own: choices('doc-f-status') };
  });
  assert.deepEqual(doc.offered, ['DRAFT', 'UNDER_REVIEW'], 'a document cannot be registered as APPROVED');
  assert(!doc.own.includes('APPROVED'), 'an author is not offered their own approval');

  const made = await author.evaluate(({ p, wo, ra, day, cert, dev }) => {
    Modal.close();
    ViewDailyReport.submitReport(day);
    ViewDailyReport.approveReport(day);
    must(DB.find('dailyReports', day).status === 'SUBMITTED', 'own daily report');
    ViewWorkCertificate.issueCertificate(cert);
    ViewDeviation.renderDetail(dev);
    ViewDeviation._submit(dev);
    ViewDeviation._approveModal(dev);
    ViewDeviation._doApprove(dev);
    must(DB.find('deviations', dev).status === 'PENDING_APPROVAL', 'own deviation');
    Modal.close();
    ViewCostTracker.render(p);
    ViewCostTracker.openAddActualModal(p);
    fill({ 'ct-a-category': choices('ct-a-category').find(Boolean), 'ct-a-desc': 'Crane hire', 'ct-a-amount': '1000' });
    ViewCostTracker.createActual(p);
    const cost = DB.all('costActuals')[0].id;
    ViewCostTracker.approveActual(cost);
    ViewProcurement.render();
    ViewProcurement.openAddModal();
    fill({ 'po-desc': 'Oil', 'po-project': p, 'po-total': '5000' });
    ViewProcurement.savePO('');
    const po = DB.all('procurementOrders')[0].id;
    ViewProcurement.advance(po, 'RAISED');
    const ownPo = shown('Mark Approved');
    ViewProcurement.advance(po, 'APPROVED');
    ['ASSIGNED', 'IN_PROGRESS', 'PENDING_APPROVAL', 'APPROVED'].forEach(s => ViewWorkOrders.transition(wo, s));
    ViewRiskAssessment.renderDetail(ra);
    const ownRa = shown('Approve RA');
    ViewRiskAssessment.approveRA(ra);
    DB._applyServerRecord('users', { id: 'outsider', fullName: 'Cannot Open', role: 'VIEWER', isActive: true }, 1);
    DB._applyServerRecord('users', { id: 'shift-lead', fullName: 'Shift Lead', role: 'SERVICE_MANAGER', isActive: true }, 1);
    ViewShiftHandover.render(p);
    ViewShiftHandover.openAddModal(p);
    const takers = choices('sho-taking-over');
    Modal.close();
    return { cost, po, ownPo, ownRa, takers, statuses: [DB.find('costActuals', cost).status,
      DB.find('procurementOrders', po).status, WorkOrders.find(wo).status, DB.find('riskAssessments', ra).status] };
  }, ids);
  assert.deepEqual([made.ownPo, made.ownRa], [false, false], 'authors are not offered their own approvals');
  assert.deepEqual(made.statuses, ['PENDING', 'RAISED', 'PENDING_APPROVAL', 'DRAFT']);
  assert(!made.takers.includes('outsider') && made.takers.includes('shift-lead'), 'only people who can open the page take over a shift');
  await synced(author, 'author screens');

  /* ── A colleague with the same role finishes the work ───────────── */
  await pull(second);
  await second.evaluate(({ doc, cost, po, wo, ra, test, ps, t, author, day, dev, course, trained, clearance }) => {
    const me = Auth.currentUser().id;
    ViewDailyReport.approveReport(day);
    must(DB.find('dailyReports', day).status === 'APPROVED', 'daily report');
    ViewDeviation.renderDetail(dev);
    ViewDeviation._approveModal(dev);
    ViewDeviation._doApprove(dev);
    must(DB.find('deviations', dev).status === 'APPROVED', 'deviation');
    // Renewing a certificate a colleague recorded replaces it in place; deleting it is not theirs to do.
    ViewTraining.render();
    ViewTraining.openAddRecordModal(me, course);
    fill({ 'rec-f-completed': '2026-01-04' });
    ViewTraining.createRecord(me, course);
    must(DB.find('trainingRecords', trained).completedAt === '2026-01-04', 'training renewed');
    // A colleague ticks the last check of a clearance somebody else opened.
    ViewChargingClearance.openEdit(clearance);
  }, { ...ids, ...made, doc: doc.id });
  await sleep(200);                                     // the clearance form fills itself after opening
  await second.evaluate(({ doc, cost, po, wo, ra, test, ps, t, author, clearance }) => {
    const me = Auth.currentUser().id;
    must(document.getElementById('cc-transformerId').disabled, 'clearance identity is fixed');
    document.getElementById('cc-siteIsolated').checked = true;
    submit('cc-form');
    must(DB.find('chargingClearances', clearance).siteIsolated && DB.find('chargingClearances', clearance).workOrderId === wo, 'clearance check');
    // Changing the content together with the approval is stopped on the screen.
    ViewDocuments.render();
    ViewDocuments.openEditModal(doc);
    fill({ 'doc-f-title': 'Rewritten', 'doc-f-status': 'REVIEWED' });
    submit('doc-form');
    must(DB.find('documents', doc).title === 'Method statement', 'content changed with approval');
    ViewDocuments.openEditModal(doc);
    must(document.getElementById('doc-f-reviewer').readOnly, 'reviewer is read-only');
    fill({ 'doc-f-status': 'REVIEWED' });
    submit('doc-form');
    must(DB.find('documents', doc).status === 'REVIEWED' && DB.find('documents', doc).reviewedById === me, 'document review');
    ViewCostTracker.approveActual(cost);
    ViewProcurement.advance(po, 'APPROVED');
    ViewProcurement.openEditModal(po);
    must(document.getElementById('po-total').disabled && !document.getElementById('po-invoice').disabled, 'approved PO is fixed');
    fill({ 'po-invoice': 'INV-7' });
    ViewProcurement.savePO(po);
    must(DB.find('procurementOrders', po).invoiceRef === 'INV-7', 'invoice stays open');
    ViewWorkOrders.openEdit(wo);
    must(document.querySelector('#wo-form [name="type"]').disabled, 'a colleague only plans');
    document.querySelector('#wo-form [name="notes"]').value = 'Crane at 9';
    submit('wo-form');
    must(WorkOrders.find(wo).notes === 'Crane at 9' && WorkOrders.find(wo).workOrderCode === 'WO-WF-1', 'planning edit');
    // This device does not know the assignee; saving must not clear them.
    must(!Users.find(author) && WorkOrders.find(wo).assignedToId === author, 'assignee kept');
    ViewWorkOrders.transition(wo, 'APPROVED');
    ViewWorkOrders.openEdit(wo);
    must(WorkOrders.find(wo).status === 'APPROVED' && !modalOpen(), 'approved work order is not editable');
    ViewWorkOrders.confirmDelete(wo);
    ViewRiskAssessment.approveRA(ra);
    // The next shift completes a colleague's test, but cannot delete it.
    ViewPreCommTests.render(t);
    ViewPreCommTests.openEdit(test);
    fill({ 'pct-result': 'PASS', 'pct-remarks': 'Completed by night shift' });
    ViewPreCommTests._save(test);
    must(DB.find('preCommTests', test).overallResult === 'PASS', 'test completed');
    must(!Auth.canDelete(DB.find('preCommTests', test)), 'a colleague cannot delete it');
    ViewProtectionSettings.render({ id: ps });
    ViewProtectionSettings.openApproveModal(ps);
    must(!choices('protectionsettings-status-59').includes('APPROVED'), 'managers do not approve protection settings');
    fill({ 'protectionsettings-status-59': 'REVIEWED' });
    submit('ps-approve-form');
    must(DB.find('protectionSettings', ps).reviewedById === me, 'settings review');
    Modal.close();
  }, { ...ids, ...made, doc: doc.id });
  await synced(second, 'colleague screens');

  const admin = await device('admin@example.com');
  await pull(admin);
  await admin.evaluate(doc => {
    ViewDocuments.render();
    ViewDocuments.openEditModal(doc);
    fill({ 'doc-f-status': 'APPROVED' });
    submit('doc-form');
    must(DB.find('documents', doc).status === 'APPROVED' && DB.find('documents', doc).approvedById === Auth.currentUser().id, 'document approval');
  }, doc.id);
  await synced(admin, 'document approval');
  await pull(second);

  /* ── A new revision starts over as a draft ──────────────────────── */
  const revision = await second.evaluate(doc => {
    ViewDocuments.render();
    ViewDocuments.openEditModal(doc);
    fill({ 'doc-f-title': 'Unrevised change' });
    submit('doc-form');
    const kept = DB.find('documents', doc).title;
    fill({ 'doc-f-revision': 'B' });
    submit('doc-form');
    const next = DB.all('documents').find(d => d.revision === 'B');
    return { kept, old: DB.find('documents', doc).status, status: next.status, approvedById: next.approvedById, reviewedById: next.reviewedById };
  }, doc.id);
  assert.deepEqual(revision, { kept: 'Method statement', old: 'SUPERSEDED', status: 'DRAFT', approvedById: null, reviewedById: null });
  await synced(second, 'new revision');

  /* ── The administrator approves settings; approved work is kept ─── */
  await pull(admin);
  const kept = await admin.evaluate(({ ps, ra, wo, p, t, cert, clearance }) => {
    ViewWorkCertificate.acceptCertificate(cert);
    must(DB.find('workCertificates', cert).status === 'ACCEPTED', 'certificate');
    ViewChargingClearance.renderDetail(clearance);
    ViewChargingClearance.issueNow(clearance);
    must(DB.find('chargingClearances', clearance).status === 'ISSUED' && Transformers.find(t).energizationDate, 'clearance');
    ViewProtectionSettings.render({ id: ps });
    ViewProtectionSettings.openApproveModal(ps);
    fill({ 'protectionsettings-status-59': 'APPROVED' });
    submit('ps-approve-form');
    ViewRiskAssessment.deleteRA(ra);
    const raAsked = modalOpen();
    ViewWorkOrders.confirmDelete(wo);
    must(!modalOpen(), 'an approved work order cannot be deleted');
    DB._applyServerRecord('costActuals', { id: 'old-cost', projectId: p, category: 'LABOUR', description: 'Before statuses',
      amount: 5, transactionDate: '2026-01-01' }, 1);
    ViewCostTracker.render(p);
    ViewCostTracker.switchTab('actuals', p);
    const row = [...document.querySelectorAll('tr')].find(r => r.textContent.includes('Before statuses'));
    return { ps: DB.find('protectionSettings', ps), me: Auth.currentUser().id, raAsked, cost: row?.textContent,
      ra: !!DB.find('riskAssessments', ra), wo: !!WorkOrders.find(wo) };
  }, ids);
  assert.equal(kept.ps.status, 'APPROVED');
  assert.equal(kept.ps.approvedById, kept.me);
  assert.notEqual(kept.ps.reviewedById, ids.author);
  assert.equal(kept.raAsked, false, 'an approved risk assessment cannot be deleted');
  assert(kept.ra && kept.wo);
  assert.match(kept.cost || '', /PENDING/, 'a cost without a status is not approved');
  await synced(admin, 'administrator screens');
  assert.deepEqual(pageErrors, []);
  console.log('Screens offer only what the server accepts, for authors, colleagues and administrators: PASS');
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await close(web);
  await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}
