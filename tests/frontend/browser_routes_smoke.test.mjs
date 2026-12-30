// Run with node tests/frontend/browser_routes_smoke.test.mjs. Requires playwright-core and Chromium.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const require = createRequire(import.meta.url);
let playwright;
for (const candidate of ['playwright-core', 'playwright', process.env.PLAYWRIGHT_MODULE,
  'D:/Trafo_Insights/node_modules/playwright-core'].filter(Boolean)) {
  try { playwright = require(candidate); break; } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
}
if (!playwright) throw new Error('Install playwright-core or set PLAYWRIGHT_MODULE to its location.');
const executablePath = [process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  playwright.chromium.executablePath()].find(p => p && existsSync(p));
if (!executablePath) throw new Error('Set CHROMIUM_PATH to a Chromium executable.');

const routes = [...readFileSync(resolve(root, 'js/app.js'), 'utf8')
  .matchAll(/Router\.register\('([^']+)'/g)].map(m => m[1]);
const pages = [...new Set(routes.filter(r => !r.includes(':')))];
assert(pages.length > 40, 'Expected broad route registration coverage');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  try {
    if (process.env.PREVIEW_URL) {
      const upstream = await fetch(new URL(req.url, process.env.PREVIEW_URL));
      const headers = Object.fromEntries(upstream.headers);
      delete headers['content-encoding'];
      delete headers['content-length'];
      res.writeHead(upstream.status, headers).end(Buffer.from(await upstream.arrayBuffer()));
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
let passed = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; }
  catch (error) { failures.push(name + ': ' + error.message); }
}
try {
  browser = await playwright.chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  // Keep the test entirely local, including any optional remote integrations.
  await context.route('**/*', route => route.request().url().startsWith(base + '/')
    ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await check('anonymous deep link', async () => {
    await page.goto(base + '/#/users');
    await page.locator('#login-form').waitFor({ state: 'visible' });
    assert(await page.locator('#app-shell').isHidden());
  });
  async function session(role) {
    const id = await page.evaluate(async role => {
      await DB.ready();
      return Users.all().find(u => u.role === role && u.isActive)?.id;
    }, role);
    assert(id, 'Missing seeded ' + role);
    await page.evaluate(id => {
      const now = new Date().toISOString();
      sessionStorage.setItem('tfsp_session', JSON.stringify({ userId: id, loginAt: now, lastActiveAt: now }));
    }, id);
    await page.goto(base + '/#/dashboard');
    await page.locator('#app-shell').waitFor({ state: 'visible' });
  }
  await session('ADMIN');
  await check('delegated dashboard navigation', async () => {
    await page.locator('.quick-action-btn').filter({ hasText: 'DGA Reading' }).click();
    await page.waitForFunction(() => location.hash === '#/dga');
    await page.evaluate(() => Router.navigate('/dashboard'));
    await page.locator('.quick-action-btn').filter({ hasText: 'DGA Reading' }).waitFor();
  });
  await check('delegated navigation sections', async () => {
    const toggle = page.locator('.nav-section-toggle').first();
    const before = await toggle.getAttribute('aria-expanded');
    await toggle.click();
    assert.notEqual(await toggle.getAttribute('aria-expanded'), before);
    await toggle.click();
  });
  for (const route of ['documents', 'training', 'equipment', 'materials']) {
    await check(route + ' tabs', async () => {
      errors.length = 0;
      await page.evaluate(route => Router.navigate('/' + route), route);
      const tabs = page.locator('#main-content [data-tab]');
      const text = () => page.locator('#main-content').innerText();
      await tabs.first().waitFor();
      const before = await text();
      await tabs.last().click();
      assert.notEqual(await text(), before);
      if (await page.locator('.tab-item').count()) assert.match(await tabs.last().getAttribute('class'), /active/);
      await tabs.first().click();
      assert.equal(await text(), before);
      assert.deepEqual(errors, []);
    });
  }
  await check('warranty filter', async () => {
    errors.length = 0;
    await page.evaluate(() => Router.navigate('/warranty/' + DB.all('transformers')[0].id));
    await page.locator('#wty-filter-status').selectOption({ index: 1 });
    assert(await page.locator('#wty-filter-status').inputValue());
    assert.deepEqual(errors, []);
  });
  for (const route of pages) {
    await check(route, async () => {
      errors.length = 0;
      await page.evaluate(route => {
        window.smokeRendered = false;
        window.smokeObserver?.disconnect();
        window.smokeObserver = new MutationObserver(() => { window.smokeRendered = true; });
        window.smokeObserver.observe(document.querySelector('#main-content'), { childList: true, subtree: true });
        location.hash = '/' + route;
      }, route);
      if (route === 'dashboard') await page.evaluate(() => Router.dispatch());
      await page.waitForFunction(route => {
        const main = document.querySelector('#main-content');
        return window.smokeRendered && globalThis.Router?.getCurrent()?.path === '/' + route &&
          main && main.textContent.trim().length > 0 &&
          !main.querySelector('.skeleton');
      }, route, { timeout: 15000 });
      // Allow asynchronous view loading and rendering to settle.
      await page.waitForTimeout(150);
      const content = await page.locator('#main-content').innerText();
      assert(content.trim(), 'Empty main content');
      assert(!/This page could not be displayed|This module could not be loaded|Access Denied/i.test(content), content.slice(0, 180));
      assert.deepEqual(errors, [], 'Uncaught browser errors');
    });
  }
  const details = await page.evaluate(() => [
    ['projects', DB.all('projects')[0]?.id],
    ['transformers', DB.all('transformers')[0]?.id],
    ['workorders', DB.all('workOrders')[0]?.id],
  ]);
  for (const [prefix, id] of details) {
    await check(prefix + ' detail', async () => {
      assert(id, 'Missing seeded record');
      const path = '/' + prefix + '/' + id;
      await page.evaluate(path => {
        window.smokeRendered = false;
        window.smokeObserver?.disconnect();
        window.smokeObserver = new MutationObserver(() => { window.smokeRendered = true; });
        window.smokeObserver.observe(document.querySelector('#main-content'), { childList: true, subtree: true });
        location.hash = path;
      }, path);
      await page.waitForFunction(path => window.smokeRendered && Router.getCurrent()?.path === path &&
        document.querySelector('#main-content')?.textContent.trim(), path, { timeout: 15000 });
      await page.waitForTimeout(150);
      assert(!/This page could not be displayed|This module could not be loaded|Access Denied/i.test(
        await page.locator('#main-content').innerText()));
    });
  }
  await check('unknown route redirects', async () => {
    await page.evaluate(() => { location.hash = '/no-such-smoke-route'; });
    await page.waitForFunction(() => location.hash === '#/dashboard');
  });
  await check('customer denied admin route', async () => {
    await session('CUSTOMER_REP');
    await page.evaluate(() => { location.hash = '/users'; });
    await page.waitForFunction(() => /access denied|permission|authorized/i.test(
      document.querySelector('#main-content')?.textContent || ''));
  });
  await context.close();
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
console.log(`Browser route smoke: ${passed} passed, ${failures.length} failed (${pages.length} registered top-level routes)`);
for (const failure of failures) console.error(failure);
if (failures.length) process.exitCode = 1;
