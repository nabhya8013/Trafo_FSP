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
let api;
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
api = 'http://127.0.0.1:' + apiPort;
const temp = await mkdtemp(join(tmpdir(), 'tfsp-controls-'));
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
  const errors = [];
  async function device(email) {
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true });
    await context.route('**/*', route => [origin, api].some(base => route.request().url().startsWith(base + '/'))
      ? route.continue() : route.abort());
    await context.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
    await page.getByRole('textbox', { name: 'Password' }).fill('BrowserTest-123!');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    try { await page.locator('#app-shell').waitFor({ state: 'visible', timeout: 5000 }); }
    catch (error) { throw new Error(`${email}: ${await page.locator('body').innerText()} API: ${output}`, { cause: error }); }
    await page.evaluate(() => LazyViews.preloadAll());
    return page;
  }
  async function synced(page, step) {
    let rows;
    for (let i = 0; i < 100; i++) {
      rows = await page.evaluate(() => DB.filter('actionQueue', a => a.status !== 'DONE')
        .map(a => ({ type: a.type, status: a.status, error: a.errorMessage, detail: a.errorDetail })));
      if (!rows.length || rows.some(r => r.status === 'FAILED')) break;
      await sleep(200);
    }
    assert.deepEqual(rows, [], step);
  }
  const pull = page => page.evaluate(() => ViewSync.pullFromServer());
  const author = await device('browser@example.com');
  const reviewer = await device('second@example.com');
  const approver = await device('admin@example.com');
  const actors = {
    author: await author.evaluate(() => Auth.currentUser().id),
    reviewer: await reviewer.evaluate(() => Auth.currentUser().id),
    approver: await approver.evaluate(() => Auth.currentUser().id),
  };
  assert.equal(new Set(Object.values(actors)).size, 3);
  const ids = await author.evaluate(() => {
    const me = Auth.currentUser().id;
    const project = Projects.create({ projectCode: 'CTL-1', title: 'Control coverage', clientName: 'Client' }, me);
    const transformer = Transformers.create({ tagNumber: 'CTL-TF', serialNumber: 'CTL-SN', projectId: project.id }, me);
    const settings = DB.insert('protectionSettings', { regCode: 'CTL-PS', transformerId: transformer.id,
      preparedById: me, createdBy: me, datePrepared: '2026-01-02', status: 'PENDING REVIEW' });
    DB.audit(me, 'protectionSettings', settings.id, 'CREATE', null, settings);
    return { settings: settings.id };
  });
  await synced(author, 'settings creation');
  await author.evaluate(() => { ViewDocuments.render(); ViewDocuments.openAddModal(); });
  await author.locator('#doc-f-file').setInputFiles({ name: 'controls.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nControls') });
  ids.document = await author.evaluate(async () => {
    const title = document.getElementById('doc-f-title');
    title.value = 'Control procedure';
    const status = document.getElementById('doc-f-status');
    status.value = 'UNDER_REVIEW';
    assertEdit(status.value === 'UNDER_REVIEW');
    await ViewDocuments.createDocument();
    return DB.all('documents').find(d => d.title === 'Control procedure').id;
    function assertEdit(ok) { if (!ok) throw Error('UNDER_REVIEW not offered'); }
  });
  await synced(author, 'document creation');

  async function documentStep(page, status, expected) {
    const result = await page.evaluate(({ id, status }) => {
      ViewDocuments.render();
      ViewDocuments.openEditModal(id);
      const select = document.getElementById('doc-f-status');
      const offered = [...select.options].map(o => o.value);
      if (!offered.includes(status)) throw Error(`Document status ${status} not offered: ${offered}`);
      select.value = status;
      document.getElementById('doc-form').requestSubmit();
      const row = DB.find('documents', id);
      return { status: row.status, reviewedById: row.reviewedById, approvedById: row.approvedById };
    }, { id: ids.document, status });
    assert.equal(result.status, expected);
    await synced(page, 'document ' + status);
    return result;
  }
  async function settingsStep(page, status, expected) {
    const result = await page.evaluate(({ id, status }) => {
      ViewProtectionSettings.render({ id });
      ViewProtectionSettings.openApproveModal(id);
      const select = document.getElementById('protectionsettings-status-59');
      const offered = [...select.options].map(o => o.value);
      if (!offered.includes(status)) throw Error(`Settings status ${status} not offered: ${offered}`);
      select.value = status;
      document.getElementById('ps-approve-form').requestSubmit();
      const row = DB.find('protectionSettings', id);
      return { status: row.status, reviewedById: row.reviewedById, approvedById: row.approvedById };
    }, { id: ids.settings, status });
    assert.equal(result.status, expected);
    await synced(page, 'settings ' + status);
    return result;
  }
  await pull(reviewer);
  assert.equal((await documentStep(reviewer, 'REVIEWED', 'REVIEWED')).reviewedById, actors.reviewer);
  assert.equal((await settingsStep(reviewer, 'REVIEWED', 'REVIEWED')).reviewedById, actors.reviewer);
  await pull(author);
  assert.equal((await documentStep(author, 'UNDER_REVIEW', 'UNDER_REVIEW')).reviewedById, null);
  assert.equal((await settingsStep(author, 'PENDING REVIEW', 'PENDING REVIEW')).reviewedById, null);
  await pull(reviewer);
  assert.equal((await documentStep(reviewer, 'REVIEWED', 'REVIEWED')).reviewedById, actors.reviewer);
  assert.equal((await settingsStep(reviewer, 'REVIEWED', 'REVIEWED')).reviewedById, actors.reviewer);
  await pull(approver);
  assert.equal((await documentStep(approver, 'APPROVED', 'APPROVED')).approvedById, actors.approver);
  assert.equal((await settingsStep(approver, 'APPROVED', 'APPROVED')).approvedById, actors.approver);
  await pull(author);
  const persisted = await author.evaluate(({ document: doc, settings }) => ({
    doc: DB.find('documents', doc), settings: DB.find('protectionSettings', settings),
  }), ids);
  for (const row of [persisted.doc, persisted.settings]) {
    assert.equal(row.status, 'APPROVED');
    assert.equal(row.reviewedById, actors.reviewer);
    assert.equal(row.approvedById, actors.approver);
  }

  // AuditTrail is device-local; this verifies the visible filter and CSV bytes on the reviewer's device.
  await reviewer.evaluate(() => {
    ViewAudit.render();
    const entity = document.getElementById('audit-entity');
    entity.value = 'Document';
    entity.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const visible = await reviewer.locator('#audit-count').textContent();
  assert.equal(visible, '2');
  reviewer.once('dialog', dialog => dialog.accept());
  const downloadPromise = reviewer.waitForEvent('download');
  await reviewer.getByRole('button', { name: /Export CSV/ }).click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), 'audit-trail.csv');
  const stream = await download.createReadStream();
  let csv = '';
  for await (const chunk of stream) csv += chunk.toString();
  assert(csv.includes(actors.reviewer) && csv.includes(ids.document));
  assert(!csv.includes(ids.settings), 'entity filter must exclude settings');
  assert.equal(csv.trim().split(/\r?\n/).length, 3, 'header plus two document review rows');
  assert.deepEqual(errors, []);
  console.log('Phase 6 document/settings controls and filtered audit CSV: PASS');
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await close(web);
  await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}
