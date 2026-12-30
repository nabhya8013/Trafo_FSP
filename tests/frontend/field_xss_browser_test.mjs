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
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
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
let browser;
try {
  browser = await playwright.chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => route.request().url().startsWith(base + '/')
    ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(base);
  await page.evaluate(() => DB.ready());
  for (const file of ['documents', 'tandinventory', 'incidents', 'materials', 'spareparts', 'milestones']) {
    await page.addScriptTag({ url: base + '/js/views/' + file + '.js' });
  }
  const cases = [
    ['documents', 'title', 'ViewDocuments'],
    ['tandpItems', 'itemName', 'ViewTandPInventory'],
    ['incidents', 'title', 'ViewIncidents'],
    ['materialCatalog', 'name', 'ViewMaterials'],
    ['spareParts', 'name', 'ViewSpareParts'],
    ['projects', 'title', 'ViewMilestones'],
  ];
  for (const [table, field, render] of cases) {
    const result = await page.evaluate(({ table, field, render, payload }) => {
      const original = DB.all;
      const previousRender = window.renderMain;
      const previousCrumbs = window.setBreadcrumb;
      const host = document.createElement('div');
      document.body.append(host);
      window.__xss = 0;
      try {
        DB.all = function (name) {
          if (name !== table) return original.call(DB, name);
          return [{ id: 'qa-xss', [field]: payload, title: field === 'title' ? payload : 'QA',
            revision: payload, fileReference: payload,
            status: 'DRAFT', category: 'OTHER', docType: 'OTHER', severity: 'LOW' }];
        };
        window.renderMain = html => { host.innerHTML = html; };
        window.setBreadcrumb = () => {};
        // Resolve only the fixed calls listed in the test cases.
        window[render].render();
        let printSafe = true;
        if (table === 'documents') {
          const open = window.open;
          let html = '';
          try {
            window.open = () => ({ document: { write: value => { html = value; }, close() {} } });
            ViewDocuments.exportRegister();
            const doc = new DOMParser().parseFromString(html, 'text/html');
            printSafe = doc.body.textContent.includes(payload) && !doc.querySelector('img[src="x"],svg[onload]');
          } finally { window.open = open; }
        }
        return { text: host.textContent.includes(payload), injected: !!host.querySelector('img[src="x"],svg[onload]'), executed: !!window.__xss, printSafe };
      } finally {
        DB.all = original;
        window.renderMain = previousRender;
        window.setBreadcrumb = previousCrumbs;
        host.remove();
      }
    }, { table, field, render, payload });
    assert(result.text && !result.injected && !result.executed && result.printSafe, table + ' ' + field + ' ' + JSON.stringify(result));
    console.log(table + '.' + field + ': PASS');
  }

  // Signature chains arrive from other people's devices, the customer's included.
  await page.addScriptTag({ url: base + '/js/views/signatures.js' });
  const chain = await page.evaluate(payload => {
    const saved = [DB.filter, WorkOrders.find, Auth.currentUser, window.renderMain, window.setBreadcrumb, window.open];
    const step = { role: 'CUSTOMER_REP', status: 'SIGNED', icon: payload, label: payload, method: payload, signedAt: '2026-01-01T00:00:00Z' };
    let screen = '', print = '';
    try {
      DB.filter = table => (table === 'signatures' ? [{ id: 's', workOrderId: 'w', status: 'COMPLETED', currentStep: 1, signingChain: [step] }] : []);
      WorkOrders.find = () => ({ id: 'w', workOrderCode: 'WO', type: 'TEST' });
      Auth.currentUser = () => ({ id: 'u', role: 'ADMIN' });
      window.renderMain = html => { screen = html; };
      window.setBreadcrumb = () => {};
      window.open = () => ({ document: { write: value => { print = value; }, close() {} }, print() {} });
      ViewSignatures.render('w');
      ViewSignatures.printReport('w');
    } finally {
      [DB.filter, WorkOrders.find, Auth.currentUser, window.renderMain, window.setBreadcrumb, window.open] = saved;
    }
    return [screen, print].map(html => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return doc.body.textContent.includes(payload) && !doc.querySelector('img[src="x"],svg[onload]');
    });
  }, payload);
  assert.deepEqual(chain, [true, true], 'signature chain fields must be escaped');
  console.log('signatures.signingChain: PASS');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
