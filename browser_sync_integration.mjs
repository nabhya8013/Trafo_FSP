// Full normal-screen round trip against a disposable local API and database.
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
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => [origin, api].some(base => route.request().url().startsWith(base + '/'))
    ? route.continue() : route.abort());
  await context.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByRole('textbox', { name: 'Email Address' }).fill('browser@example.com');
  await page.getByRole('textbox', { name: 'Password' }).fill('BrowserTest-123!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.locator('#app-shell').waitFor({ state: 'visible' });
  await page.getByRole('link', { name: 'Projects', exact: true }).first().click();
  await page.getByRole('button', { name: 'New Project' }).click();
  await page.getByRole('textbox', { name: 'Project Code *' }).fill('QA-PROJECT');
  await page.getByRole('textbox', { name: 'Project Title *' }).fill('QA  Project');
  await page.getByRole('textbox', { name: 'Client Name *' }).fill('Test Client');
  await page.getByRole('textbox', { name: 'Substation Name *' }).fill('Test  Site');
  await page.getByRole('textbox', { name: 'Contracted Date *' }).fill('2026-01-01');
  await page.getByRole('textbox', { name: 'Target Date *' }).fill('2026-02-01');
  await page.getByRole('combobox', { name: 'Project Manager *' }).selectOption({ label: 'Browser Tester · Service Manager' });
  await page.getByRole('button', { name: 'Create Project' }).click();
  async function findRemote(path, predicate) {
    for (let i = 0; i < 80; i++) {
      const response = await context.request.get(api + '/api/v1/' + path);
      if (response.ok()) {
        const found = (await response.json()).items.find(predicate);
        if (found) return found;
      }
      await sleep(200);
    }
    throw Error('Record did not reach ' + path);
  }
  const project = await findRemote('projects', x => x.payload?.projectCode === 'QA-PROJECT');
  assert.equal(project.payload.title, 'QA  Project');
  assert.equal(project.payload.substationName, 'Test  Site');
  await page.getByRole('button', { name: 'Administration', exact: true }).click();
  await page.getByRole('link', { name: 'Sync Queue', exact: true }).click();
  await page.getByRole('heading', { name: 'Offline Sync Queue' }).waitFor();
  await page.getByRole('link', { name: 'Documents', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('textbox', { name: 'Title *' }).fill('QA  Document <b>literal</b>');
  const fileBytes = Buffer.from('Phase 5 document upload regression\n');
  await page.locator('#doc-f-file').setInputFiles({
    name: 'qa-document.txt', mimeType: 'text/plain', buffer: fileBytes
  });
  await page.getByRole('button', { name: 'Register Document' }).click();
  const document = await findRemote('records/documents', x => x.payload?.title === 'QA  Document <b>literal</b>');
  assert.equal(document.status, 'DRAFT');
  const attachments = await context.request.get(api + '/api/v1/attachments?owner_type=documents&owner_id=' + document.id);
  assert(attachments.ok(), 'Could not list document attachments');
  const uploaded = (await attachments.json()).items.find(a => a.filename === 'qa-document.txt');
  assert(uploaded, 'Document file was not uploaded');
  const downloaded = await context.request.get(api + '/api/v1/attachments/' + uploaded.id + '/download');
  assert(downloaded.ok(), 'Could not download document attachment');
  assert.deepEqual(await downloaded.body(), fileBytes);
  const cell = page.getByRole('cell', { name: /QA Document/ });
  assert.equal(await cell.locator('b').count(), 0);
  await page.reload();
  await page.getByText('QA Document <b>literal</b>', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Projects', exact: true }).first().click();
  await page.getByRole('button', { name: 'Table view' }).click();
  // Opening a dialog focuses its first field a moment later. Somebody who is already
  // typing elsewhere in it must keep the focus, or the text lands in the wrong field.
  const focused = await page.evaluate(async () => {
    Modal.open('Focus', '<input name="first"><input name="second">');
    const first = await new Promise(done => setTimeout(() => done(document.activeElement.name), 200));
    Modal.close();
    Modal.open('Focus', '<input name="first"><input name="second">');
    document.querySelector('#modal-body [name="second"]').focus();
    const second = await new Promise(done => setTimeout(() => done(document.activeElement.name), 200));
    Modal.close();
    return [first, second];
  });
  assert.deepEqual(focused, ['first', 'second']);
  await page.locator('button[title="Edit"]').click();
  await page.getByRole('textbox', { name: 'Project Title *' }).fill('QA  Project Updated');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const updated = await findRemote('projects', x => x.payload?.title === 'QA  Project Updated');
  assert.equal(updated.name, 'QA  Project Updated');
  await page.locator('button[title="Delete"]').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  let deleted = false;
  for (let i = 0; i < 80 && !deleted; i++) {
    const response = await context.request.get(api + '/api/v1/projects');
    deleted = response.ok() && !(await response.json()).items.some(x => x.id === project.id);
    if (!deleted) await sleep(200);
  }
  assert(deleted, 'Project delete did not sync');
  await page.evaluate(async () => {
    DB.insert('actionQueue', { type: 'documents', operation: 'INSERT', status: 'FAILED',
      payload: { id: 'fixture-failed' }, errorMessage: 'FORBIDDEN', clientTimestamp: new Date().toISOString() });
    await DB.flush();
  });
  await page.reload();
  await page.getByRole('link', { name: /Open Sync Queue.*failed to sync/ }).waitFor();
  console.log('Normal-screen authenticated project and document save/sync/pull: PASS');
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await close(web);
  await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });   // Windows frees the file late
}
