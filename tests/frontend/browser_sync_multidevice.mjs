// Two devices with separate browser profiles against the real API: offline work on A
// must appear correctly on a fresh B, and a real conflict must be the user's choice.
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
  async function device() {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => [origin, api].some(base => route.request().url().startsWith(base + '/'))
      ? route.continue() : route.abort());
    await context.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(origin);
    await page.getByRole('textbox', { name: 'Email Address' }).fill('browser@example.com');
    await page.getByRole('textbox', { name: 'Password' }).fill('BrowserTest-123!');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.locator('#app-shell').waitFor({ state: 'visible' });
    return { context, page };
  }
  const go = (page, hash) => page.evaluate(h => { location.hash = h; }, hash);
  const openRows = page => page.evaluate(() => DB.filter('actionQueue', a => a.status !== 'DONE')
    .map(a => ({ type: a.type, operation: a.operation, status: a.status, error: a.errorMessage, detail: a.errorDetail })));
  async function settled(page, count = 0) {
    let rows;
    for (let i = 0; i < 100; i++) {
      rows = await openRows(page);
      if (rows.length === count && rows.every(r => r.status === 'FAILED')) return rows;
      await sleep(200);
    }
    throw Error('Queue did not settle: ' + JSON.stringify(rows.slice(0, 5)));
  }
  const pageErrors = [];

  /* ── Device A works offline ─────────────────────────────────────── */
  const a = await device();
  await a.page.evaluate(() => LazyViews.preloadAll());
  await go(a.page, '#/projects');
  await a.page.getByRole('button', { name: 'New Project' }).waitFor();
  await a.context.setOffline(true);
  await a.page.getByRole('button', { name: 'New Project' }).click();
  await a.page.getByRole('textbox', { name: 'Project Code *' }).fill('MD-1');
  await a.page.getByRole('textbox', { name: 'Project Title *' }).fill('Offline first');
  await a.page.getByRole('textbox', { name: 'Client Name *' }).fill('Test Client');
  await a.page.getByRole('textbox', { name: 'Substation Name *' }).fill('Test Site');
  await a.page.getByRole('textbox', { name: 'Contracted Date *' }).fill('2026-01-01');
  await a.page.getByRole('textbox', { name: 'Target Date *' }).fill('2026-02-01');
  await a.page.getByRole('combobox', { name: 'Project Manager *' }).selectOption({ label: 'Browser Tester · Service Manager' });
  await a.page.getByRole('button', { name: 'Create Project' }).click();
  await a.page.getByRole('button', { name: 'Table view' }).click();
  for (const title of ['Offline second', 'Offline third']) {
    await a.page.locator('button[title="Edit"]').click();
    await a.page.getByRole('textbox', { name: 'Project Title *' }).fill(title);
    await a.page.getByRole('button', { name: 'Save Changes' }).click();
    await a.page.getByText(title).first().waitFor();
  }
  await a.page.evaluate(() => {
    const project = DB.all('projects')[0];
    Transformers.create({ tagNumber: 'MD-TF-1', serialNumber: 'SN-1', projectId: project.id }, Auth.currentUser().id);
    for (let i = 0; i < 60; i++) DB.insert('contacts', { name: 'Contact ' + i });
  });
  await go(a.page, '#/receiptinspection');
  await a.page.getByRole('button', { name: 'New Inspection' }).click();
  const form = a.page.locator('#modal-body');
  await form.locator('[name="transformerId"]').selectOption({ index: 1 });
  await form.locator('[name="inspectionType"]').selectOption({ index: 1 });
  await form.locator('[name="impactRecorderSerial"]').fill('IR-OFFLINE-7');
  await form.getByRole('button', { name: 'Save Inspection Record' }).click();
  await a.page.locator('#modal-overlay').waitFor({ state: 'hidden' });
  await sleep(1500);                                    // the automatic attempt fails while offline
  const waiting = await openRows(a.page);
  assert.equal(waiting.length, 65);
  assert(waiting.every(r => r.status === 'PENDING'), 'Offline work must wait, not fail');
  await a.context.setOffline(false);                    // the online event starts the sync
  await settled(a.page);
  assert.equal(await a.page.evaluate(() => DB.all('projects')[0].serverVersion), 3);

  /* ── Device B: fresh profile ────────────────────────────────────── */
  const b = await device();
  await go(b.page, '#/projects');
  await b.page.getByText('Offline third').first().waitFor();
  await go(b.page, '#/receiptinspection');
  await b.page.getByRole('cell', { name: /MD-TF-1/ }).first().waitFor();
  const received = await b.page.evaluate(() => {
    const [r] = DB.all('receiptInspections'), [p] = DB.all('projects');
    return { serial: r.impactRecorderSerial, linked: DB.find('transformers', r.transformerId)?.projectId === p.id,
      dates: [r, p].every(x => !isNaN(Date.parse(x.createdAt)) && !isNaN(Date.parse(x.updatedAt))),
      contacts: DB.all('contacts').length, failed: DB.all('actionQueue').length };
  });
  assert.deepEqual(received, { serial: 'IR-OFFLINE-7', linked: true, dates: true, contacts: 60, failed: 0 });
  assert(await b.page.evaluate(() => Auth.created(DB.all('projects')[0]) && Auth.canDelete(DB.all('contacts')[0])),
    'The creator must be recognised on a second device');

  /* ── Both change the project; A decides ─────────────────────────── */
  const edit = (page, patch) => page.evaluate(p => { DB.update('projects', DB.all('projects')[0].id, p); }, patch);
  await edit(b.page, { title: 'Changed on B' });
  await settled(b.page);
  await edit(a.page, { title: 'Changed on A' });
  assert.equal((await settled(a.page, 1))[0].error, 'conflict');
  await go(a.page, '#/sync');
  await a.page.getByText('Someone else changed this record').waitFor();
  await a.page.getByRole('button', { name: 'Keep mine' }).click();
  await settled(a.page);
  await b.page.reload();
  await b.page.waitForFunction(() => DB.all('projects')[0]?.title === 'Changed on A');

  await edit(b.page, { title: 'B again' });
  await settled(b.page);
  await edit(a.page, { title: 'A again' });
  await settled(a.page, 1);
  await a.page.getByRole('button', { name: "Use server's" }).click();
  await a.page.locator('#modal-overlay').getByRole('button', { name: "Use server's" }).click();
  await settled(a.page);
  assert.equal(await a.page.evaluate(() => DB.all('projects')[0].title), 'B again');

  /* ── B changes the project while A has its form open ────────────── */
  await go(a.page, '#/projects');
  await a.page.locator('button[title="Edit"]').click();
  await a.page.getByRole('textbox', { name: 'Project Title *' }).fill('From the open form');
  await edit(b.page, { clientName: 'Client set by B' });
  await settled(b.page);
  await a.page.evaluate(() => ViewSync.refresh());      // what the timer does every few minutes
  await a.page.getByRole('button', { name: 'Save Changes' }).click();
  assert.equal((await settled(a.page, 1))[0].error, 'conflict', 'the form must not undo a change it never showed');
  assert.deepEqual(pageErrors, []);
  console.log('Two devices: offline work, 65 queued changes, double edit and conflict choices: PASS');
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await close(web);
  await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });   // Windows frees the file late
}
