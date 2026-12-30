// Run with: node tests/frontend/phase8_export_load.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
let playwright;
for (const candidate of ['playwright-core', 'playwright', process.env.PLAYWRIGHT_MODULE,
  'D:/Trafo_Insights/node_modules/playwright-core'].filter(Boolean)) {
  try { playwright = require(candidate); break; } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
}
if (!playwright) throw new Error('Install playwright-core or set PLAYWRIGHT_MODULE.');
const executablePath = [process.env.CHROME_BIN, process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  playwright.chromium.executablePath()].find(path => path && existsSync(path));
if (!executablePath) throw new Error('Set CHROMIUM_PATH to a Chromium executable.');

const utils = readFileSync(new URL('./js/utils.js', new URL('../../', import.meta.url)), 'utf8');
const section = (start, end) => {
  const from = utils.indexOf(start), to = utils.indexOf(end, from);
  assert(from >= 0 && to > from, `${start} section missing`);
  return utils.slice(from, to);
};
const script = section('const ExportUtils =', 'const CodeSeq =') + '\n' +
  section('const FilterChips =', 'const Print =') + '\n' +
  readFileSync(new URL('./js/views/defects.js', new URL('../../', import.meta.url)), 'utf8');
const browser = await playwright.chromium.launch({ executablePath, headless: true,
  args: ['--enable-precise-memory-info'] });
try {
  const page = await browser.newPage({ acceptDownloads: false });
  await page.route('http://benchmark.local/', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Export benchmark</title>',
  }));
  await page.goto('http://benchmark.local/');
  await page.evaluate(() => {
    window.Router = { dispatch() {} };
    window.Paginator = { resetPage() {} };
    window.DB = { filter: () => [] };
    window.WorkOrders = { find: id => ({ workOrderCode: id }) };
    window.Users = { find: () => null };
    window.toast = () => {};
    window.sessionStorage.clear();
    window.sealDelegatedAction = () => '';
  });
  await page.addScriptTag({ content: script });
  const results = await page.evaluate(async () => {
    const sizes = [1000, 5000];
    const results = [];
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    const blobs = [];
    URL.createObjectURL = blob => { blobs.push(blob); return `blob:benchmark-${blobs.length}`; };
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = function () { this.remove(); };
    const heap = () => performance.memory?.usedJSHeapSize ?? null;
    const measure = (name, size, fn) => {
      const before = heap(), start = performance.now(), prior = blobs.length;
      const count = fn();
      const ms = performance.now() - start;
      const bytes = blobs.slice(prior).reduce((sum, blob) => sum + blob.size, 0);
      results.push({ name, size, count, ms: +ms.toFixed(2), bytes,
        heapDelta: before === null ? null : heap() - before });
    };
    try {
      for (const size of sizes) {
        const rows = Array.from({ length: size }, (_, i) => ({
          id: String(i), workOrderId: 'W1', defectCode: `D-${i}`,
          title: `Defect ${i}, check`, severity: i % 2 ? 'CRITICAL' : 'MINOR',
          status: i % 3 ? 'OPEN' : 'CLOSED', description: `Reading ${i} Ω`,
        }));
        DB.filter = (_, predicate) => rows.filter(predicate);
        FilterChips.set('bench', { severity: ['CRITICAL'], status: ['OPEN'] });
        let selected;
        measure('filter', size, () => {
          selected = FilterChips.apply('bench', rows, { severity: [], status: [] });
          return selected.length;
        });
        const expected = rows.filter(r => r.severity === 'CRITICAL' && r.status === 'OPEN').length;
        if (selected.length !== expected) throw Error('Filter result mismatch');
        measure('csv', size, () => { ExportUtils.csv(selected,
          ['id', 'title', 'severity', 'status', 'description'], 'bench.csv'); return selected.length; });
        measure('json', size, () => { ExportUtils.json(selected, 'bench.json'); return selected.length; });
        FilterChips.set('defects_W1', { severity: ['CRITICAL'], status: ['OPEN'] });
        measure('defectCsv', size, () => { ViewDefects.exportCsv('W1'); return expected; });
      }
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      HTMLAnchorElement.prototype.click = originalClick;
    }
    return results;
  });
  for (const row of results) {
    assert(row.count > 0 && row.count <= row.size, row.name);
    assert(Number.isFinite(row.ms) && row.ms >= 0, row.name);
    if (row.name !== 'filter') assert(row.bytes > 0, row.name);
    console.log(`${row.name.padEnd(10)} n=${row.size} selected=${row.count} ` +
      `ms=${row.ms} bytes=${row.bytes} heapDelta=${row.heapDelta ?? 'unavailable'}`);
  }
} finally {
  await browser.close();
}
