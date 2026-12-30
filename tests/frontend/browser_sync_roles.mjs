// Real API and js/attachment-sync.js: photos travel between devices byte for byte,
// a customer representative follows the scope, permits take one step per operation,
// and signing in as somebody else during a request mixes nothing up.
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
    TFSP_BROWSER_TEST_PORT: String(apiPort), FRONTEND_ORIGINS: origin,
    UPLOAD_DIR: join(temp, 'uploads') }, stdio: ['ignore', 'pipe', 'pipe'],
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
  async function signIn(page, email) {
    await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
    await page.getByRole('textbox', { name: 'Password' }).fill('BrowserTest-123!');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.locator('#app-shell').waitFor({ state: 'visible' });
  }
  async function device(email = 'browser@example.com') {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => [origin, api].some(base => route.request().url().startsWith(base + '/'))
      ? route.continue() : route.abort());
    await context.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(origin);
    await signIn(page, email);
    return { context, page };
  }
  const pageErrors = [];
  const openRows = page => page.evaluate(() => DB.filter('actionQueue', a => a.status !== 'DONE')
    .map(a => ({ type: a.type, operation: a.operation, status: a.status, error: a.errorMessage, detail: a.errorDetail })));
  async function settled(page, count = 0) {
    let rows;
    for (let i = 0; i < 100; i++) {
      rows = await openRows(page);
      if (rows.length === count) return rows;
      await sleep(200);
    }
    throw Error('Queue did not settle: ' + JSON.stringify(rows.slice(0, 5)));
  }
  const refresh = page => page.evaluate(() => ViewSync.refresh());
  const find = (page, table, id) => page.evaluate(([t, i]) => DB.find(t, i) ?? null, [table, id]);
  const change = (page, table, id, values) => page.evaluate(([t, i, v]) => { DB.update(t, i, v); }, [table, id, values]);

  /* ── Photos: device A to device B ───────────────────────────────── */
  const a = await device();
  const made = await a.page.evaluate(async () => {
    const image = (mime, color) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 48 });
      const draw = canvas.getContext('2d');
      draw.fillStyle = color; draw.fillRect(0, 0, 64, 48); draw.fillStyle = 'white'; draw.fillText('QA', 8, 20);
      return canvas.toDataURL(mime);
    };
    const photos = [image('image/png', 'navy'), image('image/jpeg', 'maroon')];
    const project = DB.insert('projects', { title: 'Scope', projectCode: 'SC-1', status: 'ACTIVE' });
    const [one, two] = ['T-ONE', 'T-TWO'].map(tagNumber =>
      DB.insert('transformers', { tagNumber, serialNumber: tagNumber, projectId: project.id }));
    const doc = DB.insert('documents', { title: 'With photos', status: 'DRAFT', projectId: project.id, transformerId: one.id,
      pages: [{ image: photos[0], filename: 'plate.png' }, { image: photos[1] }] });
    return { photos, project: project.id, one: one.id, two: two.id, doc: doc.id };
  });
  assert(made.photos[0].startsWith('data:image/png;') && made.photos[1].startsWith('data:image/jpeg;'));
  await settled(a.page);
  const b = await device();
  await b.page.waitForFunction(([id, photos]) => {
    const pages = DB.find('documents', id)?.pages;
    return pages?.[0].image === photos[0] && pages?.[1].image === photos[1];
  }, [made.doc, made.photos]);
  assert.deepEqual((await find(a.page, 'documents', made.doc)).pages.map(p => p.image), made.photos);
  assert(!(await b.page.evaluate(() => JSON.stringify(DB.all('actionQueue')))).includes('data:image'));

  /* ── A customer representative follows the scope ────────────────── */
  const admin = await device('admin@example.com');
  const status = await admin.page.evaluate(async ([base, transformer]) => {
    const { csrf_token } = await (await fetch(base + '/api/v1/auth/me', { credentials: 'include' })).json();
    const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf_token };
    const send = (method, path, body) => fetch(base + path, { method, headers, credentials: 'include', body: JSON.stringify(body) });
    // More hidden changes than the server looks through for one page: the first page is empty.
    for (let n = 0; n < 24; n++) {
      const reply = await send('POST', '/api/v1/sync/push', { operations: Array.from({ length: 50 }, (_, i) => ({ operation_id: crypto.randomUUID(),
        device_id: 'bulk', entity_type: 'contacts', entity_id: crypto.randomUUID(), kind: 'create', data: { name: `Hidden ${n}-${i}` } })) });
      if (!reply.ok) return 'push ' + reply.status;
    }
    const users = await (await fetch(base + '/api/v1/admin/users?limit=100', { credentials: 'include' })).json();
    const rep = (users.items || users.users || users).find(u => u.email === 'rep@example.com');
    return (await send('PUT', `/api/v1/admin/users/${rep.id}/assigned-transformer`, { transformer_id: transformer })).status;
  }, [api, made.one]);
  assert.equal(status, 200);
  const late = await a.page.evaluate(({ project, one, two }) => ['shared', 'elsewhere'].map((title, i) =>
    DB.insert('documents', { title, status: 'DRAFT', projectId: project, transformerId: i ? two : one }).id), made);
  await settled(a.page);
  const rep = await device('rep@example.com');
  await rep.page.waitForFunction(id => DB.find('documents', id), late[0]);
  assert.deepEqual(await rep.page.evaluate(() => DB.all('documents').map(d => d.title).sort()), ['With photos', 'shared']);
  assert.deepEqual(await rep.page.evaluate(() => [DB.all('transformers').map(t => t.tagNumber), DB.all('projects').map(p => p.title), DB.all('contacts').length]),
    [['T-ONE'], ['Scope'], 0]);
  await rep.page.waitForFunction(([id, photo]) => DB.find('documents', id)?.pages?.[0].image === photo, [made.doc, made.photos[0]]);
  const empty = await rep.page.evaluate(async () => { const page = await TFSPApi.pull(await firstHidden()); return [page.items.length, page.has_more];
    async function firstHidden() { let c = 0, page; do { page = await TFSPApi.pull(c); if (!page.items.length) return c; c = page.next_cursor; } while (page.has_more); return c; } });
  assert.deepEqual(empty, [0, true], 'the server did send an empty page in the middle');

  await change(a.page, 'documents', late[0], { transformerId: made.two, description: 'moved away' });
  await settled(a.page);
  await refresh(rep.page);
  assert.equal(await find(rep.page, 'documents', late[0]), null, 'the record left the scope');
  await change(a.page, 'documents', late[0], { transformerId: made.one, description: 'back again' });
  await settled(a.page);
  await refresh(rep.page);
  assert.equal((await find(rep.page, 'documents', late[0]))?.description, 'back again');
  await rep.page.reload();
  await rep.page.locator('#app-shell').waitFor({ state: 'visible' });
  await rep.page.waitForFunction(id => DB.find('documents', id)?.description === 'back again', late[0]);
  assert.deepEqual(await openRows(rep.page), []);

  /* ── Permits: every status step is its own operation, in order ──── */
  const safety = await device('safety@example.com');
  const draft = page => page.evaluate(() => DB.insert('permitsToWork', { title: 'Bushing work', hazardType: ['HV'], status: 'DRAFT' }).id);
  const permit = await draft(safety.page);
  await settled(safety.page);
  await refresh(admin.page);
  await admin.context.setOffline(true);
  await change(admin.page, 'permitsToWork', permit, { status: 'ISSUED' });
  await change(admin.page, 'permitsToWork', permit, { status: 'ACTIVE' });
  assert.deepEqual((await openRows(admin.page)).map(q => q.operation), ['UPDATE', 'UPDATE']);
  await admin.context.setOffline(false);
  await settled(admin.page);
  await refresh(safety.page);
  assert.deepEqual(await safety.page.evaluate(id => { const p = DB.find('permitsToWork', id); return [p.status, p.serverVersion]; }, permit), ['ACTIVE', 3]);

  // One person cannot do all of it: the draft arrives, the refused step is shown and the later one waits.
  await safety.context.setOffline(true);
  const own = await draft(safety.page);
  await change(safety.page, 'permitsToWork', own, { status: 'ISSUED' });
  await change(safety.page, 'permitsToWork', own, { status: 'ACTIVE' });
  await safety.context.setOffline(false);
  await safety.page.waitForFunction(() => DB.filter('actionQueue', q => q.status === 'FAILED').length === 1);
  await refresh(safety.page);
  const refused = await openRows(safety.page);
  assert.deepEqual(refused.map(q => [q.status, q.error]), [['FAILED', 'INVALID_RECORD'], ['PENDING', null]]);
  assert.match(refused[0].detail, /creator cannot approve/);
  await refresh(admin.page);
  assert.equal((await find(admin.page, 'permitsToWork', own)).status, 'DRAFT');
  await safety.page.evaluate(() => { location.hash = '#/sync'; });
  await safety.page.getByText(/creator cannot approve/).first().waitFor();
  await safety.page.getByRole('button', { name: "Use server's" }).click();
  await safety.page.locator('#modal-overlay').getByRole('button', { name: "Use server's" }).click();
  await settled(safety.page);
  assert.equal((await find(safety.page, 'permitsToWork', own)).status, 'DRAFT');

  /* ── Somebody else signs in while a request is on its way ───────── */
  let release, reached;
  const held = new Promise(resolve => { release = resolve; }), arrived = new Promise(resolve => { reached = resolve; });
  await a.context.route(api + '/api/v1/sync/push', async route => {
    const response = await route.fetch();                // the server has saved it
    reached();
    await held;
    await route.fulfill({ response }).catch(() => {});
  }, { times: 1 });
  const cut = await a.page.evaluate(project => DB.insert('documents', { title: 'Cut off', status: 'DRAFT', projectId: project }).id, made.project);
  await arrived;
  await a.page.evaluate(() => Auth.logout());
  await a.page.reload();
  release();
  await signIn(a.page, 'second@example.com');
  await a.page.waitForFunction(id => DB.find('documents', id), cut);      // arrives by the normal pull
  assert.deepEqual(await openRows(a.page), []);
  await a.page.evaluate(() => Auth.logout());
  await a.page.reload();
  await signIn(a.page, 'browser@example.com');
  await a.page.waitForFunction(() => !DB.filter('actionQueue', q => q.status !== 'DONE').length);
  assert.equal((await find(a.page, 'documents', cut)).serverVersion, 1, 'recognised as already saved');

  assert.deepEqual(pageErrors, []);
  console.log('Photos between devices, customer scope, permit steps and account change: PASS');
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await close(web);
  await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });   // Windows frees the file late
}
