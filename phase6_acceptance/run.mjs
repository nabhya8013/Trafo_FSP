// Run against one empty, explicitly disposable local PostgreSQL database.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createServer as socketServer } from 'node:net';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, extname, sep, join } from 'node:path';
import assert from 'node:assert/strict';
import { verifyRoles } from './verify_roles.mjs';

const require = createRequire(import.meta.url);
let playwright;
for (const name of ['playwright-core', process.env.PLAYWRIGHT_MODULE].filter(Boolean)) {
  try { playwright = require(name); break; } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
}
assert(playwright, 'Install playwright-core or set PLAYWRIGHT_MODULE');
assert(process.env.TFSP_PHASE6_DATABASE_URL, 'Set TFSP_PHASE6_DATABASE_URL to an empty local phase6_test_ database');
const db = new URL(process.env.TFSP_PHASE6_DATABASE_URL.replace(/^postgresql\+psycopg:/, 'postgresql:'));
assert(db.protocol === 'postgresql:' && !db.search && !db.hash && ['localhost', '127.0.0.1', '[::1]'].includes(db.hostname) && /^\/phase6_test_[a-zA-Z0-9_]+$/.test(db.pathname),
  'Only local phase6_test_ databases are allowed');
const chrome = [process.env.CHROME_BIN, playwright.chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && existsSync(p));
assert(chrome, 'Set CHROME_BIN to a Chromium executable');

const root = resolve('.');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const web = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (!(path === '/' || path === '/index.html' || /^\/(js\/|styles[^/]*\.css$|manifest\.webmanifest$|sw\.js$)/.test(path))) {
      res.writeHead(404).end(); return;
    }
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!file.startsWith(root + sep) || (path.startsWith('/js/') && !file.startsWith(resolve(root, 'js') + sep))
        || path.split('/').some(part => part === '..' || part === '.')) { res.writeHead(403).end(); return; }
    let content = await readFile(file);
    if (path === '/') content = content.toString().replace("connect-src 'self'", "connect-src 'self' " + api);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
const listen = server => new Promise(done => server.listen(0, '127.0.0.1', done));
const close = server => new Promise(done => server.close(done));
const sleep = ms => new Promise(done => setTimeout(done, ms));
await listen(web);
const reservation = socketServer();
await listen(reservation);
const port = reservation.address().port;
await close(reservation);
const api = 'http://127.0.0.1:' + port;
const origin = 'http://127.0.0.1:' + web.address().port;
const temp = await mkdtemp(join(tmpdir(), 'tfsp-phase6-'));
const adminPassword = randomBytes(24).toString('base64url');
const child = spawn(process.env.PYTHON || 'python', ['phase6_browser_fixture.py'], {
  cwd: 'backend', env: { ...process.env, TFSP_PHASE6_PORT: String(port),
    TFSP_PHASE6_STORAGE: join(temp, 'attachments'), TFSP_PHASE6_ADMIN_PASSWORD: adminPassword, FRONTEND_ORIGINS: origin },
  stdio: ['ignore', 'pipe', 'pipe']
});
let output = '';
child.stdout.on('data', c => { output += c; });
child.stderr.on('data', c => { output += c; });
const exited = new Promise(done => child.on('close', done));
child.on('error', e => { output += e.message; });
const evidence = [];
const secrets = new Set([adminPassword, db.password, decodeURIComponent(db.password)].filter(Boolean));
const redact = value => {
  let text = String(value);
  for (const secret of secrets) text = text.split(secret).join('[redacted]');
  return text.replace(/(transformer_fsp_session=|X-CSRF-Token:\s*)[^\s;]+/gi, '$1[redacted]');
};
let browser, failed = false;
const check = async (name, fn) => {
  try { await fn(); evidence.push({ check: name, outcome: 'pass' }); console.log('PASS', name); }
  catch (e) {
    failed = true;
    // Playwright errors can include credentials and request headers.
    evidence.push({ check: name, outcome: 'fail', evidence: redact(e.message) });
    console.error('FAIL', name, evidence.at(-1).evidence);
  }
};
try {
  let ready = false;
  for (let i = 0; i < 300 && child.exitCode === null; i++) {
    try { if ((await fetch(api + '/health/ready')).ok) { ready = true; break; } } catch {}
    await sleep(200);
  }
  assert(ready, 'Disposable API failed to start: ' + output);
  browser = await playwright.chromium.launch({ executablePath: chrome, headless: true });
  const makeContext = async () => {
    const ctx = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true });
    await ctx.route('**/*', route => [origin, api].some(base => route.request().url().startsWith(base + '/'))
      ? route.continue() : route.abort());
    await ctx.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    return ctx;
  };
  const login = async (ctx, email, password) => {
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(origin);
    await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
    await page.getByRole('textbox', { name: 'Password' }).fill(password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.locator('#app-shell').waitFor();
    return page;
  };
  const admin = await makeContext();
  await login(admin, 'bootstrap@phase6.example', adminPassword);
  const roles = ['FIELD_ENGINEER', 'PROJECT_MANAGER', 'SERVICE_MANAGER', 'PLANT_HEAD', 'MANUFACTURER_ENGINEER',
    'QA_INSPECTOR', 'CUSTOMER_REP', 'THIRD_PARTY_INSPECTOR', 'SAFETY_OFFICER', 'VIEWER'];
  const accounts = [{ role: 'ADMIN', email: 'bootstrap@phase6.example', password: adminPassword }];
  const me = await (await admin.request.get(api + '/api/v1/auth/me')).json();
  const projects = await (await admin.request.get(api + '/api/v1/transformers')).json();
  const transformer = projects.items.find(t => t.payload?.tagNumber === 'P6-T1' || t.tag === 'P6-T1');
  assert(transformer, 'Fixture transformer not found');
  for (const role of roles) {
    const email = role.toLowerCase() + '@phase6.example';
    const response = await admin.request.post(api + '/api/v1/admin/users', {
      headers: { 'X-CSRF-Token': me.csrf_token }, data: { email, display_name: role, role }
    });
    assert.equal(response.status(), 201, 'Admin API failed to create ' + role);
    const result = await response.json();
    secrets.add(result.temporary_password);
    if (role === 'CUSTOMER_REP') {
      const assignment = await admin.request.put(api + '/api/v1/admin/users/' + result.user.id + '/assigned-transformer', {
        headers: { 'X-CSRF-Token': me.csrf_token }, data: { transformer_id: transformer.id }
      });
      assert(assignment.ok(), 'Customer transformer assignment failed');
    }
    accounts.push({ role, email, password: result.temporary_password });
  }
  await verifyRoles({ accounts, makeContext, login, api, origin, check, evidence, assert });
  await admin.close();
} catch (e) {
  failed = true;
  evidence.push({ check: 'Fixture setup', outcome: 'fail', evidence: redact(e.message) });
  console.error(redact(e.message));
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await close(web);
  await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  const dir = process.env.TFSP_PHASE6_EVIDENCE_DIR || 'artifacts/phase6';
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'browser-evidence.json'), JSON.stringify({ phase: 6, checks: evidence }, (key, value) => typeof value === 'string' ? redact(value) : value, 2) + '\n');
}
if (failed) process.exitCode = 1;
