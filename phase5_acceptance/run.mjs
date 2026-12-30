// Real browser acceptance against a newly initialized, disposable PostgreSQL DB.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createServer as socketServer } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, extname, sep, join } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const groups = ['ab', 'cd', 'ef', 'gh', 'ijk', 'crosscutting', 'ab_extra', 'cd_extra', 'gh_extra', 'ef_extra', 'rows_ab', 'rows_cd', 'rows_ef', 'rows_gh', 'rows_ijk', 'boundaries', 'form_inventory'];
// Each workflow gets its own disposable database and API process. This avoids
// earlier workflow saves changing the initial state of later browser tests.
if (!process.argv.includes('--group') && !process.argv.includes('--smoke')) {
  const result = spawnSync(process.env.PYTHON || 'python', ['phase5_acceptance/run_all.py', ...groups], { stdio: 'inherit', env: process.env });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
let playwright;
for (const path of ['playwright-core', process.env.PLAYWRIGHT_MODULE].filter(Boolean)) {
  try { playwright = require(path); break; } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
assert(playwright, 'Install playwright-core or set PLAYWRIGHT_MODULE');
const chrome = [process.env.CHROME_BIN, '/usr/bin/google-chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', playwright.chromium.executablePath()].find(p => p && existsSync(p));
assert(chrome, 'Set CHROME_BIN to a Chromium executable');
assert(process.env.TFSP_PHASE5_DATABASE_URL, 'Set TFSP_PHASE5_DATABASE_URL to an empty disposable phase5_test_ database');
const root = resolve('.');
const validIds = new Set([...readFileSync('requirements/requirements_matrix.csv', 'utf8').matchAll(/^((?:FVS)-\d{4}),/gm)].map(m => m[1]));
const chosen = process.argv.includes('--smoke') ? [] :
  process.argv.includes('--group') ? [process.argv[process.argv.indexOf('--group') + 1]] : groups;
assert(chosen.every(g => groups.includes(g)), 'Unknown group');
const evidence = [];
let group = 'setup';
function record(entry) {
  assert(Array.isArray(entry.requirementIds), 'requirementIds must be an array');
  assert(entry.requirementIds.every(id => validIds.has(id)), 'Unknown requirement ID');
  assert(['Pass', 'Fail', 'Partial', 'Not tested'].includes(entry.outcome), 'Unknown outcome');
  assert(typeof entry.check === 'string' && typeof entry.evidence === 'string', 'Missing evidence');
  // Playwright errors can include request headers. Never persist session tokens.
  const redact = value => value
    .replace(/(transformer_fsp_session=)[^\s;"'\\]+/gi, '$1[redacted]')
    .replace(/(authorization:\s*(?:bearer\s+)?)[^\s"'\\]+/gi, '$1[redacted]');
  evidence.push({ ...entry, check: redact(entry.check), evidence: redact(entry.evidence),
    outcome: { Pass: 'pass', Fail: 'fail', Partial: 'partial', 'Not tested': 'skip' }[entry.outcome], group });
  if (entry.outcome === 'Fail') failed = true;
  console.log(group + ': ' + entry.outcome + ' — ' + entry.check);
}
async function verifyFreshBrowser(page, api, origin) {
  const saved = await page.evaluate(() => {
    const records = [];
    for (const [table, type] of Object.entries(RecordRegistry)) {
      if (['project', 'transformer'].includes(type)) continue;
      for (const row of DB.all(table)) records.push({ table, type, id: row.id });
    }
    return records;
  });
  if (!saved.length) return;
  const fresh = await page.context().browser().newContext({ serviceWorkers: 'block' });
  try {
    await fresh.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const other = await fresh.newPage();
    await other.goto(origin);
    await other.getByRole('textbox', { name: 'Email Address' }).fill('admin@phase5.example');
    await other.getByRole('textbox', { name: 'Password' }).fill('Phase5Browser-123!');
    await other.getByRole('button', { name: 'Sign In', exact: true }).click();
    await other.locator('#app-shell').waitFor();
    for (const row of saved) {
      const response = await fresh.request.get(api + '/api/v1/records/' + row.type + '/' + row.id);
      assert(response.ok(), 'Server did not retain ' + row.type + '/' + row.id);
      await other.waitForFunction(({ table, id }) => !!DB.find(table, id), row, { timeout: 20000 });
    }
    record({ requirementIds: [], check: 'Fresh-browser retrieval',
      outcome: 'Partial', evidence: 'Server GET and a separate authenticated browser recovered ' + saved.length + ' saved record(s).' });
  } finally { await fresh.close(); }
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const listen = server => new Promise(done => server.listen(0, '127.0.0.1', done));
const close = server => new Promise(done => server.close(done));
const sleep = ms => new Promise(done => setTimeout(done, ms));
const web = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    let content = await readFile(file);
    if (path === '/') content = content.toString().replace("connect-src 'self'", "connect-src 'self' " + api);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(content);
  } catch { res.writeHead(404).end(); }
});
await listen(web);
const reservation = socketServer();
await listen(reservation);
const apiPort = reservation.address().port;
await close(reservation);
const api = 'http://127.0.0.1:' + apiPort;
const origin = 'http://127.0.0.1:' + web.address().port;
const temp = await mkdtemp(join(tmpdir(), 'tfsp-phase5-browser-'));
const child = spawn(process.env.PYTHON || 'python', ['phase5_browser_fixture.py'], {
  cwd: 'backend', env: { ...process.env, TFSP_PHASE5_PORT: String(apiPort),
    TFSP_PHASE5_STORAGE: join(temp, 'attachments'), FRONTEND_ORIGINS: origin },
  stdio: ['ignore', 'pipe', 'pipe']
});
let output = '';
child.stdout.on('data', c => { output += c; });
child.stderr.on('data', c => { output += c; });
const exited = new Promise(done => child.on('exit', done));
let browser;
let failed = false;
try {
  let ready = false;
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) break;
    try { if ((await fetch(api + '/health/ready')).ok) { ready = true; break; } } catch {}
    await sleep(200);
  }
  assert(ready, 'PostgreSQL fixture failed to start: ' + output);
  browser = await playwright.chromium.launch({ executablePath: chrome, headless: true });
  for (const current of chosen.length ? chosen : ['smoke']) {
    group = current;
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true });
    await context.route('**/*', route => [origin, api].some(base => route.request().url().startsWith(base + '/'))
      ? route.continue() : route.abort());
    await context.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.setDefaultNavigationTimeout(15000);
    try {
      await page.goto(origin);
      await page.getByRole('textbox', { name: 'Email Address' }).fill('admin@phase5.example');
      await page.getByRole('textbox', { name: 'Password' }).fill('Phase5Browser-123!');
      await page.getByRole('button', { name: 'Sign In', exact: true }).click();
      await page.locator('#app-shell').waitFor();
      await page.waitForFunction(() => typeof DB !== 'undefined' && DB.all('projects').some(p => p.projectCode === 'P5-TEST'));
      if (current !== 'smoke') {
        const module = await import('./' + current + '.mjs');
        await module.run({ page, api, assert, record });
        await verifyFreshBrowser(page, api, origin);
      }
      console.log(current + ': execution finished');
    } catch (error) {
      failed = true;
      record({ requirementIds: [], check: 'Group execution', outcome: 'Fail', evidence: String(error.message) });
      console.error(current + ': ' + error.stack);
    } finally { await context.close(); }
  }
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await close(web);
  await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  const outputDir = process.env.TFSP_PHASE5_EVIDENCE_DIR || 'artifacts/phase5';
  await mkdir(outputDir, { recursive: true });
  await writeFile(join(outputDir, 'browser-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  const linked = evidence.filter(item => item.requirementIds.length);
  await writeFile(join(outputDir, 'browser-evidence.jsonl'), linked.map(item => JSON.stringify(item)).join('\n') + (linked.length ? '\n' : ''));
}
if (failed) process.exitCode = 1;
