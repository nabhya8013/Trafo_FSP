// Two people sharing one tablet, through the normal screens, against a disposable API.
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
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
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
const listen = server => new Promise(done => server.listen(0, '127.0.0.1', done));
const close = server => new Promise(done => server.close(done));
const sleep = ms => new Promise(done => setTimeout(done, ms));
await listen(web);
const reservation = createSocketServer();
await listen(reservation);
const apiPort = reservation.address().port;
await close(reservation);
const origin = 'http://127.0.0.1:' + web.address().port;
const api = 'http://127.0.0.1:' + apiPort;
const temp = await mkdtemp(join(tmpdir(), 'tfsp-switch-'));
const child = spawn(process.env.PYTHON || 'python', ['browser_sync_fixture.py'], {
  cwd: 'backend', env: { ...process.env, TFSP_BROWSER_TEST_DB: join(temp, 'browser-test.sqlite'),
    TFSP_BROWSER_TEST_PORT: String(apiPort), FRONTEND_ORIGINS: origin }, stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', chunk => { output += chunk; });
child.stderr.on('data', chunk => { output += chunk; });
const exited = new Promise(done => child.on('exit', done));
const A = 'browser@example.com', B = 'second@example.com';
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) {
    try { ready = (await fetch(api + '/health/ready')).ok; } catch {}
    if (!ready) await sleep(200);
  }
  assert(ready, 'Fixture failed to start: ' + output);
  browser = await playwright.chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  let offline = false;
  const pushes = [];   // [account the browser store belonged to, entity ids]
  await context.route('**/*', async route => {
    const url = route.request().url();
    if (offline && url.startsWith(api + '/api/v1/sync/')) return route.abort();
    if (![origin, api].some(base => url.startsWith(base + '/'))) return route.abort();
    if (url.endsWith('/sync/push') && route.request().method() === 'POST') pushes.push(route.request().postDataJSON().operations.map(o => o.entity_id));
    return route.continue();
  });
  await context.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
  const page = await context.newPage();
  const signIn = async email => {
    await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
    await page.getByRole('textbox', { name: 'Password' }).fill('BrowserTest-123!');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  };
  const signedIn = () => page.locator('#app-shell').waitFor({ state: 'visible' });
  const signOut = async () => {
    await page.locator('#logout-btn').click();
    await page.locator('#login-form').waitFor({ state: 'visible' });
    assert.equal((await context.cookies(api)).length, 0, 'the server session outlived the sign-out');
  };
  const remote = () => page.evaluate(async url => (await (await fetch(url + '/api/v1/projects', { credentials: 'include' })).json()).items?.map(p => p.id), api);

  // 1. Work entered on this device before live sign-in survives the first sign-in.
  await page.goto(origin);
  await page.evaluate(async () => { await DB.ready(); DB.insert('projects', { id: 'offline-project', title: 'Before live' }); await DB.flush(); });
  await signIn(A);
  await signedIn();
  await page.getByText('Records entered before live sign-in are kept on this device.').waitFor();
  assert.equal(await page.evaluate(() => DB.all('projects').length), 0);

  // 2. A creates a project while the server cannot be reached.
  offline = true;
  const id = await page.evaluate(async () => {
    const row = Projects.create({ projectCode: 'SHARED-1', title: 'Made by A', status: 'ACTIVE' }, Auth.currentUser().id);
    await DB.flush();
    return row.id;
  });
  await sleep(1200);   // the automatic sync runs and fails
  await signOut();
  offline = false;

  // 3. B sees and sends none of it.
  await signIn(B);
  await signedIn();
  await page.getByText('Unsent changes from another account are kept on this device and will upload when they sign in.').waitFor();
  assert.deepEqual(await page.evaluate(() => [Auth.currentUser().email, DB.all('projects').length, DB.all('actionQueue').length]), [B, 0, 0]);
  assert(!(await page.locator('body').innerText()).includes('Made by A'));
  await page.evaluate(() => { Projects.create({ projectCode: 'SHARED-2', title: 'Made by B', status: 'ACTIVE' }, Auth.currentUser().id); });
  for (let i = 0; i < 60 && !(await remote())?.length; i++) await sleep(200);
  assert.equal((await remote()).length, 1);
  assert(!pushes.flat().includes(id), 'work of A was sent in the name of B');
  await signOut();

  // 4. A comes back: the project is still there and is sent without further action.
  await signIn(A);
  await signedIn();
  assert.equal(await page.evaluate(x => DB.find('projects', x)?.title, id), 'Made by A');
  for (let i = 0; i < 60 && !(await remote())?.includes(id); i++) await sleep(200);
  assert((await remote()).includes(id), 'the project did not reach the server');
  const creator = await page.evaluate(async ([url, x]) => (await (await fetch(url + '/api/v1/projects/' + x, { credentials: 'include' })).json()).created_by, [api, id]);
  assert.equal(creator, await page.evaluate(() => Auth.currentUser().id));

  // 4b. Another organization's account signs in to the account portal in the same
  //     browser, which replaces the session cookie behind the open app.
  const portal = await context.newPage();
  await portal.goto(api + '/portal');
  const portalApi = (path, csrf, body) => portal.evaluate(async ([path, csrf, body]) => (await fetch('/api/v1/' + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(body) })).json(), [path, csrf, body]);
  const other = await portalApi('auth/login', '', { email: 'other@example.com', password: 'BrowserTest-123!' });
  await portalApi('projects', other.csrf_token, { name: 'Foreign project', payload: { projectCode: 'F-1' } });
  assert.equal((await remote()).length, 1);
  const swapped = await page.evaluate(async () => {
    const row = Projects.create({ projectCode: 'SHARED-5', title: 'After the portal' }, Auth.currentUser().id);
    await ViewSync.refresh();
    await DB.flush();
    return row.id;
  });
  assert(!(await remote()).includes(swapped), 'work of A was saved in the name of the portal account');
  await page.reload();
  await signedIn();
  await page.evaluate(() => ViewSync.refresh());
  assert(!(await page.evaluate(() => DB.all('projects').map(p => p.name || p.title))).includes('Foreign project'), 'records of another organization reached the store of A');
  await page.locator('#logout-btn').click();
  await page.locator('#login-form').waitFor({ state: 'visible' });
  await portalApi('auth/logout', other.csrf_token);
  await portal.close();
  await signIn(A);
  await signedIn();
  for (let i = 0; i < 60 && !(await remote())?.includes(swapped); i++) await sleep(200);
  assert((await remote()).includes(swapped), 'the work of A was not sent after signing in again');
  await page.evaluate(() => ViewSync.syncNow());       // a pass still running would send the next record as A

  // 5. A's session runs out without a reload and B signs in on the same page while
  //    A's automatic sync is still due: it must not go out with B's session.
  const late = await page.evaluate(async () => {
    const row = Projects.create({ projectCode: 'SHARED-3', title: 'Late work of A' }, Auth.currentUser().id);
    clearTimeout(window._tfspAutoSync);
    sessionStorage.removeItem('tfsp_session');
    App.showLogin();
    const login = TFSPApi.login;
    TFSPApi.login = async (...args) => { const r = await login(...args); await ViewSync.syncNow().catch(() => {}); return r; };
    return row.id;
  });
  pushes.length = 0;
  await signIn(B);
  await page.waitForFunction(email => typeof Auth !== 'undefined' && Auth.currentUser()?.email === email, B);
  await signedIn();
  await sleep(1000);
  assert(!pushes.flat().includes(late), 'work of A was sent in the name of B');
  assert.equal(await page.evaluate(x => DB.find('projects', x), late), null);
  await signOut();

  // 6. If the data of A cannot be set aside, B is turned away and nothing changes.
  await signIn(A);
  await signedIn();
  offline = true;
  const kept = await page.evaluate(async () => { const r = Projects.create({ projectCode: 'SHARED-4', title: 'Keep me' }, Auth.currentUser().id); await DB.flush(); return r.id; });
  await signOut();
  offline = false;
  await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
  await signIn(B);
  await page.getByText('Nothing was deleted.').waitFor();
  assert(await page.locator('#app-shell').isHidden());
  assert.equal(await page.evaluate(async url => (await fetch(url + '/api/v1/auth/me', { credentials: 'include' })).status, api), 401, 'the server session of B was not ended');
  assert.equal(await page.evaluate(x => DB.find('projects', x)?.title, kept), 'Keep me');
  await page.reload();
  await signIn(A);
  await signedIn();
  for (let i = 0; i < 60 && !(await remote())?.includes(kept); i++) await sleep(200);
  assert((await remote()).includes(kept));
  assert((await remote()).includes(late));
  for (const x of [swapped, late, kept]) {
    assert.equal(await page.evaluate(async ([url, x]) => (await (await fetch(url + '/api/v1/projects/' + x, { credentials: 'include' })).json()).created_by, [api, x]), creator);
  }
  console.log('Account switch on a shared device: PASS');
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await close(web);
  await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}
