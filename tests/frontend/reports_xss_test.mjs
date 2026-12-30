import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';

let printed = '';
const payload = '<img src=x onerror=alert(1)>';
const empty = { all: () => [] };
const context = {
  Auth: { currentUser: () => null },
  Transformers: empty, WorkOrders: empty, CommissioningSteps: empty,
  Projects: empty, TestRecords: empty, PermitsToWork: empty, DGAReadings: empty,
  DB: { all: table => table === 'incidents' ? [{ id: '1', title: payload }] : [] },
  Users: { find: () => null },
  fmtDate: () => '—',
  esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]),
  window: { open: () => ({ document: { write: s => { printed = s; }, close: () => {} }, print: () => {} }) },
  setTimeout: () => {},
};
runInNewContext(readFileSync(new URL('./js/views/reports.js', new URL('../../', import.meta.url)), 'utf8') + '\nViewReports.downloadSafetyReport()', context);
assert.ok(printed.includes('&lt;img src=x onerror=alert(1)&gt;'));
assert.ok(!printed.includes(payload));
console.log('Report HTML escaping: PASS');

const loadContext = {
  Transformers: { find: () => ({ id: '1', tagNumber: payload, mvaRating: payload }) },
  DB: { all: () => [{ transformerId: '1', recordedAt: payload, periodType: payload }] },
  esc: context.esc,
  window: { open: () => ({ document: { write: s => { printed = s; }, close: () => {} } }) }
};
runInNewContext(readFileSync(new URL('./js/views/loadprofile.js', new URL('../../', import.meta.url)), 'utf8') + '\nViewLoadProfile._exportReport("1")', loadContext);
assert.ok(!printed.includes(payload));
assert.ok(printed.includes('&lt;img src=x onerror=alert(1)&gt;'));
console.log('Load profile print escaping: PASS');
