import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let playwright;
for (const candidate of ['playwright-core', process.env.PLAYWRIGHT_MODULE,
  'D:/Trafo_Insights/node_modules/playwright-core'].filter(Boolean)) {
  try { playwright = require(candidate); break; }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
assert(playwright, 'Set PLAYWRIGHT_MODULE to playwright-core');
const executablePath = [process.env.CHROME_BIN, process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  playwright.chromium.executablePath()].find(p => p && existsSync(p));
assert(executablePath, 'Set CHROMIUM_PATH');
const root = resolve('.');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const payload = '<img src=x onerror="window.__xss=1"><svg onload="window.__xss=1">probe</svg>';
const cases = [
  { source: 'pdtest', table: 'pdTests', field: 'observations', view: 'ViewPDTest', action: 'render', arg: { id: 'qa-xss' } },
  { source: 'healthindex', table: 'healthSnapshots', field: 'recommendation', view: 'ViewHealthIndex', action: 'render', arg: 'qa-tf' },
  { source: 'tapchanger', table: 'oltcLog', field: 'finding', view: 'ViewTapChanger', action: 'render', arg: 'qa-tf' },
  { source: 'energymeter', table: 'meterReadings', field: 'notes', view: 'ViewEnergyMeter', action: 'render', arg: 'qa-tf' },
  { source: 'riskassessment', table: 'riskAssessments', field: 'hazard', view: 'ViewRiskAssessment', action: 'renderDetail', arg: 'qa-xss', nested: 'hazards' },
  { source: 'incidents', table: 'incidents', field: 'title', view: 'ViewIncidents', action: 'render' },
  { source: 'complaints', table: 'complaints', field: 'title', view: 'ViewComplaints', action: 'render', arg: 'qa-xss' },
  { source: 'defects', table: 'defects', field: 'title', view: 'ViewDefects', action: 'render', arg: 'qa-wo' },
  { source: 'punchlist', table: 'punchItems', field: 'title', view: 'ViewPunchList', action: 'render', arg: 'qa-wo' },
  { source: 'photolog', table: 'photoLog', field: 'title', view: 'ViewPhotoLog', action: 'render', arg: 'qa-project' },
  { source: 'deviation', table: 'deviations', field: 'description', view: 'ViewDeviation', action: 'renderDetail', arg: 'qa-xss' },
  { source: 'alarmmanager', table: 'alarmConfigs', field: 'unit', view: 'ViewAlarmManager', action: 'render', arg: 'qa-tf' },
  { source: 'tandinventory', table: 'tandpItems', field: 'itemName', view: 'ViewTandPInventory', action: 'render' },
  { source: 'spareparts', table: 'spareParts', field: 'name', view: 'ViewSpareParts', action: 'render' },
  { source: 'materials', table: 'materialCatalog', field: 'name', view: 'ViewMaterials', action: 'render' },
  { source: 'procurement', table: 'procurementOrders', field: 'title', view: 'ViewProcurement', action: 'render', arg: 'qa-project' },
  { source: 'equipment', table: 'siteEquipment', field: 'name', view: 'ViewEquipment', action: 'render' },
  { source: 'warranty', table: 'warrantyClaims', field: 'defectDescription', view: 'ViewWarranty', action: 'render', arg: 'qa-tf' },
  { source: 'substation', table: 'substationBays', field: 'bayName', view: 'ViewSubstation', action: 'render', arg: 'qa-project' },
  { source: 'dailyreport', table: 'dailyReports', field: 'supervisorName', view: 'ViewDailyReport', action: 'render', arg: 'qa-project' },
  { source: 'milestones', table: 'milestones', field: 'title', view: 'ViewMilestones', action: 'render', arg: 'qa-project' },
  { source: 'training', table: 'trainingCourses', field: 'name', view: 'ViewTraining', action: 'render', arg: 'courses' },
  { source: 'postcommissioninglog', table: 'postCommLogs', field: 'notes', view: 'ViewPostCommissioningLog', action: 'render', arg: 'qa-tf' },
  { source: 'postcommissioninglog', table: 'postCommLogs', field: 'recordedBy', view: 'ViewPostCommissioningLog', action: 'render', arg: 'qa-tf' },
  { source: 'energymeter', table: 'meterReadings', field: 'meterNumber', view: 'ViewEnergyMeter', action: 'render', arg: 'qa-tf' },
  { source: 'tapchanger', table: 'oltcSettings', field: 'make', view: 'ViewTapChanger', action: 'render', arg: 'qa-tf' },
  { source: 'tandinventory', table: 'tandpItems', field: 'notes', view: 'ViewTandPInventory', action: 'renderDetail', arg: 'qa-xss' },
  { source: 'vacuumprocessing', table: 'vacuumLogs', field: 'notes', view: 'ViewVacuumProcessing', action: 'openDetail', arg: 'qa-xss' },
];
let browser;
try {
  browser = await playwright.chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => route.request().url().startsWith(base + '/')
    ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(base);
  await page.evaluate(() => DB.ready());
  for (const status of ['PENDING', 'FAILED', 'PROCESSING']) {
    const label = await page.evaluate(status => {
      const original = DB.filter;
      try {
        DB.filter = (table, predicate) => table === 'actionQueue'
          ? [{ status }].filter(predicate) : original.call(DB, table, predicate);
        _updateSyncBadge();
        return document.querySelector('#sync-indicator span')?.textContent;
      } finally {
        DB.filter = original;
        _updateSyncBadge();
      }
    }, status);
    assert.notEqual(label, 'Saved', `Sync indicator must show ${status}`);
    console.log(`sync indicator ${status}: ${label}`);
  }
  for (const { source } of cases) await page.addScriptTag({ url: `${base}/js/views/${source}.js` });
  for (const test of cases) {
    const result = await page.evaluate(({ test, payload }) => {
      const originalAll = DB.all;
      const originalFind = DB.find;
      const originalFilter = DB.filter;
      const originalRender = window.renderMain;
      const originalCrumbs = window.setBreadcrumb;
      const originalModal = Modal.open;
      const mainContent = document.getElementById('main-content');
      const previousMain = mainContent.innerHTML;
      const host = document.createElement('div');
      document.body.append(host);
      const record = { id: 'qa-xss', transformerId: 'qa-tf', workOrderId: 'qa-wo', projectId: 'qa-project',
        processType: 'VACUUM_INITIAL', status: 'DRAFT', title: 'QA', createdAt: '2025-01-01',
        readingDate: '2025-01-01', snapshotDate: '2025-01-01', alarmType: 'OIL_TEMPERATURE',
        likelihood: 1, severity: 1, residualLikelihood: 1, residualSeverity: 1,
        [test.field]: payload };
      if (test.nested) record[test.nested] = [{ id: 'hazard-qa', activity: 'QA', hazard: payload,
        likelihood: 1, severity: 1, residualLikelihood: 1, residualSeverity: 1 }];
      window.__xss = 0;
      try {
        const transformer = originalAll.call(DB, 'transformers')[0];
        const workOrder = originalAll.call(DB, 'workOrders')[0];
        const project = originalAll.call(DB, 'projects')[0];
        if (transformer) record.transformerId = transformer.id;
        if (workOrder) record.workOrderId = workOrder.id;
        if (project) record.projectId = project.id;
        DB.all = function (table) { return table === test.table ? [record] : originalAll.call(DB, table); };
        DB.find = function (table, id) { return table === test.table && id === record.id ? record : originalFind.call(DB, table, id); };
        DB.filter = function (table, predicate) { return table === test.table ? [record].filter(predicate) : originalFilter.call(DB, table, predicate); };
        window.renderMain = html => { host.innerHTML = html; };
        window.setBreadcrumb = () => {};
        Modal.open = (title, html) => { host.innerHTML = html; };
        const arg = test.arg === 'qa-tf' ? record.transformerId
          : test.arg === 'qa-wo' ? record.workOrderId
            : test.arg === 'qa-project' ? record.projectId : test.arg;
        window[test.view][test.action](arg);
        if (test.source === 'pdtest') window.ViewPDTest._switchTab(record.id, 'obs');
        if (test.source === 'alarmmanager') window.ViewAlarmManager.switchTab('config', record.transformerId);
        const output = test.source === 'postcommissioninglog' ? mainContent : host;
        return { visible: output.textContent.includes(payload), injected: !!output.querySelector('img[src="x"],svg[onload]'), executed: !!window.__xss };
      } finally {
        DB.all = originalAll;
        DB.find = originalFind;
        DB.filter = originalFilter;
        window.renderMain = originalRender;
        window.setBreadcrumb = originalCrumbs;
        Modal.open = originalModal;
        mainContent.innerHTML = previousMain;
        host.remove();
      }
    }, { test, payload });
    assert(result.visible && !result.injected && !result.executed, `${test.table}.${test.field} ${JSON.stringify(result)}`);
    console.log(`${test.table}.${test.field}: PASS`);
  }
  const override = await page.evaluate(async () => {
    const record = { id: 'qa-vacuum', transformerId: 'qa-tf', processType: 'VACUUM_INITIAL',
      vacuumLeakRate: 160, leakRatePass: false, version: 9, serverVersion: 2, status: 'DRAFT' };
    const prior = { find: DB.find, filter: DB.filter, apply: DB._applyServerRecord,
      can: Auth.can, push: TFSPApi.push, open: Modal.open, close: Modal.close,
      toast: window.toast };
    const host = document.createElement('div'); document.body.append(host);
    let submitted;
    try {
      DB.find = (table, id) => table === 'vacuumLogs' && id === record.id ? record : prior.find.call(DB, table, id);
      DB.filter = (table, predicate) => table === 'actionQueue' ? [] : prior.filter.call(DB, table, predicate);
      DB._applyServerRecord = (table, row, version) => { Object.assign(record, row, { serverVersion: version }); return true; };
      Auth.can = roles => roles.includes('QA_INSPECTOR') || prior.can.call(Auth, roles);
      TFSPApi.push = async operations => {
        submitted = operations[0];
        return { results: [{ status: 'accepted', server_version: 3,
          data: { id: record.id, status: 'DRAFT', payload: { ...record,
            resultOverride: { ...operations[0].data.payload.resultOverride, actorId: 'reviewer', timestamp: '2025-01-01T00:00:00Z' } } } }] };
      };
      Modal.open = (title, html) => { host.innerHTML = html; };
      Modal.close = () => {};
      window.toast = () => {};
      Auth.can = () => false;
      ViewVacuumProcessing.openResultOverride(record.id);
      const denied = !host.querySelector('#vp-override-result');
      Auth.can = roles => roles.includes('QA_INSPECTOR');
      ViewVacuumProcessing.openResultOverride(record.id);
      const formShown = !!host.querySelector('#vp-override-result, #vp-override-reason');
      host.querySelector('#vp-override-result').value = 'PASS';
      host.querySelector('#vp-override-reason').value = 'short';
      await ViewVacuumProcessing.submitResultOverride(record.id);
      const shortReasonBlocked = !submitted;
      host.querySelector('#vp-override-reason').value = 'Reviewed against independent pressure log';
      await ViewVacuumProcessing.submitResultOverride(record.id);
      return { denied, formShown, shortReasonBlocked, submitted, result: record.resultOverride?.result,
        reason: record.resultOverride?.reason, serverVersion: record.serverVersion };
    } finally {
      DB.find = prior.find; DB.filter = prior.filter; DB._applyServerRecord = prior.apply;
      Auth.can = prior.can; TFSPApi.push = prior.push; Modal.open = prior.open;
      Modal.close = prior.close; window.toast = prior.toast; host.remove();
    }
  });
  assert(override.denied && override.formShown && override.shortReasonBlocked
    && override.submitted?.base_version === 2 && override.result === true
    && override.serverVersion === 3 && override.reason === 'Reviewed against independent pressure log');
  console.log('vacuum result override UI and audited sync submission: PASS');
  const syncContracts = await page.evaluate(async () => {
    const previous = { filter: DB.filter, update: DB.update, remove: DB._applyServerDelete,
      push: TFSPApi.push, pull: TFSPApi.pull };
    const actions = [];
    const sent = [];
    let removed = false;
    try {
      DB.filter = (table, predicate) => table === 'actionQueue'
        ? actions.filter(predicate) : previous.filter.call(DB, table, predicate);
      DB.update = (table, id, patch) => {
        if (table === 'actionQueue') Object.assign(actions.find(a => a.id === id), patch);
        else previous.update.call(DB, table, id, patch);
      };
      DB._applyServerDelete = () => { removed = true; return true; };
      TFSPApi.push = async operations => {
        sent.push(operations[0]);
        return { results: [{ operation_id: operations[0].operation_id,
          status: 'rejected', error: { code: 'TEST_ONLY' } }] };
      };
      for (const [type, version, serverVersion] of [
        ['documents', '1.0', 2], ['documents', '1.0', undefined], ['incidents', 3, undefined]]) {
        actions.length = 0;
        actions.push({ id: crypto.randomUUID(), type, operation: 'UPDATE', status: 'PENDING',
          payload: { id: crypto.randomUUID(), version, serverVersion } });
        await ViewSync.syncNow();
      }
      actions.length = 0;
      actions.push({ id: 'queue-tombstone', type: 'projects', operation: 'UPDATE',
        status: 'PENDING', payload: { id: 'project-tombstone' } });
      TFSPApi.pull = async () => ({ items: [{ entity_type: 'project', entity_id: 'project-tombstone',
        kind: 'delete', version: 4, data: {} }], next_cursor: 1, has_more: false });
      await ViewSync.pullFromServer();
      return { sent, conflictStatus: actions[0].status,
        conflictError: actions[0].errorMessage, removed };
    } finally {
      DB.filter = previous.filter; DB.update = previous.update; DB._applyServerDelete = previous.remove;
      TFSPApi.push = previous.push; TFSPApi.pull = previous.pull;
      _updateSyncBadge();
    }
  });
  assert.equal(syncContracts.sent[0].base_version, 2);
  assert.equal(syncContracts.sent[0].data.version, '1.0');
  assert(!('serverVersion' in syncContracts.sent[0].data));
  assert.equal(syncContracts.sent[1].base_version, null);
  assert.equal(syncContracts.sent[2].base_version, 3);
  assert.equal(syncContracts.conflictStatus, 'FAILED');
  assert.equal(syncContracts.conflictError, 'SERVER_DELETED_CONFLICT');
  assert.equal(syncContracts.removed, false);
  console.log('document revision and pull deletion conflict: PASS');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
