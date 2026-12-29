import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);
function fixture(view, extra = {}) {
  const elements = {};
  const state = { html: '', downloads: [], prompts: [], allow: true };
  const context = {
    esc: escape, badge: x => escape(x), fmtDate: x => String(x || ''),
    fmtDateTime: x => String(x || ''), setBreadcrumb() {},
    renderMain: html => { state.html = html; },
    sealDelegatedAction: () => 'token',
    toast() {}, setTimeout() {},
    document: { getElementById: id => elements[id], addEventListener() {} },
    window: { confirm: msg => { state.prompts.push(msg); return state.allow; } },
    ExportUtils: {
      csv: (rows, headers, name) => state.downloads.push({ rows, headers, name }),
      json: (data, name) => state.downloads.push({ data, name })
    },
    Auth: { currentUser: () => state.user, canDo: () => state.allowed !== false, can: () => false },
    ...extra
  };
  vm.runInNewContext(readFileSync('js/views/' + view + '.js', 'utf8'), context);
  return { context, elements, state };
}
const plain = x => JSON.parse(JSON.stringify(x));

test('audit combines search, entity and action for display and export', () => {
  const records = [
    { entityType: 'Bushing', action: 'UPDATE', actorId: 'u', entityId: '1' },
    { entityType: 'Bushing', action: 'CREATE', actorId: 'u', entityId: '2' },
    { entityType: 'Project', action: 'UPDATE', actorId: 'u', entityId: '3' },
    { entityType: null, action: 'UPDATE' }
  ];
  const f = fixture('audit', {
    AuditTrail: { all: () => records }, Users: { find: () => ({ fullName: '=Name' }) }
  });
  f.elements['audit-search'] = { value: 'bush' };
  f.elements['audit-entity'] = { value: 'Bushing' };
  f.elements['audit-action'] = { value: 'UPDATE' };
  f.elements['audit-tbody'] = {};
  f.elements['audit-count'] = {};
  f.context.ViewAudit.applyFilter();
  assert.equal(f.elements['audit-count'].textContent, '1');
  f.context.ViewAudit.exportCSV();
  assert.equal(f.state.downloads[0].rows.length, 1);
  assert.equal(f.state.downloads[0].rows[0].actorName, '=Name');
  assert.match(f.state.prompts[0], /1 audit/);
  f.state.allow = false;
  f.context.ViewAudit.exportCSV();
  f.state.allowed = false;
  f.context.ViewAudit.exportCSV();
  assert.equal(f.state.downloads.length, 1);
  f.elements['audit-search'].value = 'missing';
  f.context.ViewAudit.applyFilter();
  assert.equal(f.elements['audit-count'].textContent, '0');
});

function reportFixture() {
  const projects = [{ id: 'p1', title: 'One' }, { id: 'p2', title: 'Two' }];
  const tx = [{ id: 't1', projectId: 'p1' }, { id: 't2', projectId: 'p2' }];
  const wo = [
    { id: 'w1', transformerId: 't1', status: 'CLOSED', scheduledDate: '2026-01-10' },
    { id: 'w2', transformerId: 't2', status: 'OPEN', scheduledDate: '2026-02-10' }
  ];
  const steps = [{ id: 's1', workOrderId: 'w1', status: 'PASSED' }, { id: 's2', workOrderId: 'w2' }];
  const tables = { defects: [{ workOrderId: 'w1' }, { workOrderId: 'w2' }], incidents: [], lotoRecords: [] };
  const store = arr => ({ all: () => arr, find: id => arr.find(x => x.id === id) });
  return fixture('reports', {
    Projects: store(projects), Transformers: store(tx), WorkOrders: store(wo),
    CommissioningSteps: store(steps), TestRecords: store([{ stepId: 's1' }, { stepId: 's2' }]),
    PermitsToWork: store([]), DGAReadings: store([{ transformerId: 't1' }, { transformerId: 't2' }]),
    DB: { all: t => tables[t] || [] }
  });
}
test('reports filter all CSV datasets and KPI scope, reset and reject reversed dates', () => {
  const f = reportFixture();
  for (const [k, value] of Object.entries({ project: 'p1', status: 'CLOSED', from: '2026-01-10', to: '2026-01-10' }))
    f.elements['report-' + k] = { value };
  f.context.ViewReports.applyFilters();
  assert.match(f.state.html, /One/);
  assert.doesNotMatch(f.state.html, /class="font-medium">Two</);
  for (const method of ['exportProjectsCSV','exportWorkOrdersCSV','exportTransformersCSV','exportDefectsCSV','exportDGACSV'])
    f.context.ViewReports[method]();
  assert.equal(f.state.downloads.length, 5);
  for (const d of f.state.downloads) assert.equal(d.rows.length, 1, d.name);
  f.elements['report-from'].value = '2026-03-01';
  f.context.ViewReports.applyFilters();
  f.context.ViewReports.exportWorkOrdersCSV();
  assert.equal(f.state.downloads.at(-1).rows.length, 1);
  f.context.ViewReports.clearFilters();
  f.context.ViewReports.exportWorkOrdersCSV();
  assert.equal(f.state.downloads.at(-1).rows.length, 2);
  f.state.allow = false;
  f.context.ViewReports.exportProjectsCSV();
  assert.equal(f.state.downloads.length, 7);
});
test('customer reports remain limited to assigned transformer after reset', () => {
  const f = reportFixture();
  f.state.user = { role: 'CUSTOMER_REP', assignedTransformerId: 't1' };
  f.context.ViewReports.exportWorkOrdersCSV();
  assert.equal(f.state.downloads[0].rows[0].id, 'w1');
  f.state.user.assignedTransformerId = null;
  f.context.ViewReports.clearFilters();
  f.context.ViewReports.exportWorkOrdersCSV();
  assert.equal(f.state.downloads[1].rows.length, 0);
});

test('schedule tolerates missing dates and escapes stored values', () => {
  const payload = '<img src=x onerror=alert(1)>';
  const orders = [
    { workOrderCode: payload, type: payload, status: payload, scheduledDate: 'bad' },
    { workOrderCode: 'A', scheduledDate: '2026-01-01' },
    { workOrderCode: 'B', scheduledDate: '2026-02-01' }
  ].map(x => ({ ...x, projectId: 'p' }));
  const f = fixture('schedule', {
    Projects: { find: () => ({ id: 'p', title: payload, clientName: payload }) },
    DB: { filter: () => orders }
  });
  f.context.ViewSchedule.render('p');
  assert.match(f.state.html, /<svg/);
  assert.ok(!f.state.html.includes(payload));
  assert.ok(!f.state.html.includes('NaN'));
});

test('backup export checks permission and confirms record count', () => {
  const f = fixture('datatools', { DB: { _getRaw: () => ({ users: [1], projects: [1, 2] }), all: () => [{ a: 1 }] } });
  f.context.ViewDataTools.exportJSON();
  assert.match(f.state.prompts[0], /3 records/);
  f.state.allowed = false;
  f.context.ViewDataTools.exportJSON();
  f.context.ViewDataTools.exportCSV();
  assert.equal(f.state.downloads.length, 1);
  const a = fixture('adminpanel', { DB: { _getRaw: () => ({ users: [1] }) } });
  a.state.allowed = false;
  a.context.ViewAdminPanel.exportData();
  assert.equal(a.state.prompts.length, 0);
});

test('notification categories, safe messages, deduplication and account seen keys', () => {
  const data = {
    notifications: [{ id: 'n1', type: 'INFO', message: '<img onerror=x>', link: 'javascript:alert(1)', createdAt: '2026-01-01' }],
    materialCatalog: [{ id: 'm1', materialCode: 'M1', minStockQty: 3, currentStockQty: 2 }],
    instruments: [{ id: 'i1', instrumentCode: 'I1', calibrationDueDate: '2000-01-01' }]
  };
  const storage = new Map();
  const db = {
    all: t => data[t] || [],
    insert: (t, r) => { const row = { ...r, id: 'n' + (data[t].length + 1) }; data[t].push(row); return row; },
    update: (t, id, patch) => Object.assign(data[t].find(r => r.id === id), patch),
    delete: (t, id) => { data[t] = data[t].filter(r => r.id !== id); }
  };
  const empty = { all: () => [], find: () => null };
  const f = fixture('notifications', {
    DB: db, CommissioningSteps: empty, WorkOrders: empty, PermitsToWork: empty,
    DGAReadings: empty, Transformers: empty,
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) }
  });
  f.state.user = { id: 'alice' };
  f.context.Notifications.seedFromState();
  f.context.Notifications.seedFromState();
  assert.equal(data.notifications.length, 3);
  assert.ok(storage.has('tfsp_notif_seen_alice'));
  f.context.Notifications.drawPage('QUALITY');
  assert.match(f.state.html, /Calibration due/);
  assert.doesNotMatch(f.state.html, /Low stock/);
  f.context.Notifications.drawPage('SYSTEM');
  assert.match(f.state.html, /&lt;img onerror=x&gt;/);
  assert.doesNotMatch(f.state.html, /javascript:/);
  f.context.Notifications.markAllRead();
  assert.equal(f.context.Notifications.unread().length, 0);
  f.state.user = { id: 'bob' };
  data.notifications = [];
  f.context.Notifications.seedFromState();
  assert.equal(data.notifications.length, 2);
  assert.ok(storage.has('tfsp_notif_seen_bob'));
});

test('table export respects permission, cancellation and serializes nested values', () => {
  const f = fixture('datatools', { DB: { all: () => [{ id: 'a', detail: { x: 1 } }] } });
  f.elements['dt-csv-table'] = { value: 'projects' };
  f.state.allow = false;
  f.context.ViewDataTools.exportCSV();
  assert.equal(f.state.downloads.length, 0);
  f.state.allow = true;
  f.context.ViewDataTools.exportCSV();
  assert.equal(f.state.downloads[0].rows[0].detail, '{"x":1}');
  f.state.allowed = false;
  f.context.ViewDataTools.exportCSV();
  assert.equal(f.state.downloads.length, 1);
});

test('customer schedule cannot open another project', () => {
  const projects = [{ id: 'p1', title: 'One' }, { id: 'p2', title: 'Secret' }];
  const f = fixture('schedule', {
    Projects: { all: () => projects, find: id => projects.find(p => p.id === id) },
    Transformers: { find: () => ({ projectId: 'p1' }) },
    DB: { filter: () => [] }
  });
  f.state.user = { role: 'CUSTOMER_REP', assignedTransformerId: 't1' };
  f.context.ViewSchedule.render();
  assert.match(f.state.html, /One/);
  assert.doesNotMatch(f.state.html, /Secret/);
  f.context.ViewSchedule.render('p2');
  assert.doesNotMatch(f.state.html, /Secret/);
});
