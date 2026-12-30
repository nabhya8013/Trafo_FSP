import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('project-only report retains and exports a project with no work orders', () => {
  const projects = [
    { id: 'p1', projectCode: 'P-001', title: 'New project', status: 'ACTIVE' },
    { id: 'p2', projectCode: 'P-002', title: 'Other project', status: 'ACTIVE' },
  ];
  const fields = { 'report-project': { value: 'p1' } };
  const exports = [];
  let html = '';
  let printed = '';
  const empty = { all: () => [] };
  const context = {
    Auth: { currentUser: () => ({ role: 'ADMIN' }) },
    Projects: { all: () => projects },
    Transformers: { ...empty, find: () => null },
    WorkOrders: empty, CommissioningSteps: empty, TestRecords: empty,
    PermitsToWork: empty, DGAReadings: empty,
    DB: { all: () => [] },
    document: { getElementById: id => fields[id] || null },
    window: {
      confirm: () => true,
      open: () => ({ document: { write: s => { printed = s; }, close: () => {} }, print: () => {} }),
    },
    setTimeout: () => {},
    renderMain: s => { html = s; },
    setBreadcrumb: () => {},
    sealDelegatedAction: () => '',
    esc: v => String(v ?? ''),
    badge: v => String(v ?? ''),
    fmtDate: () => '—',
    toast: () => {},
    ExportUtils: {
      csv: (rows, headers, filename) => {
        exports.push({ filename, csv: context.csvText(rows, headers) });
      },
    },
  };
  const read = path => readFileSync(new URL(path, new URL('../../', import.meta.url)), 'utf8');
  const csvContext = {};
  runInNewContext(read('./js/utils.js') + '\nthis.csvText = ExportUtils.csvText;', csvContext);
  context.csvText = csvContext.csvText;
  runInNewContext(read('./js/views/reports.js'), context);

  context.ViewReports.applyFilters();
  assert.match(html, /New project/);
  context.ViewReports.exportProjectsCSV();
  assert.equal(exports[0].filename, 'projects.csv');
  assert.match(exports[0].csv, /\r\np1,P-001,New project,/);
  assert.doesNotMatch(exports[0].csv, /p2|Other project/);

  context.ViewReports.exportWorkOrdersCSV();
  assert.equal(exports[1].filename, 'workorders.csv');
  assert.equal(exports[1].csv.split('\r\n').length, 1);

  context.ViewReports.downloadProjectReport('p1');
  assert.match(printed, /Project Report — New project/);
  printed = '';
  context.ViewReports.downloadProjectReport('p2');
  assert.equal(printed, '');

  context.ViewReports.clearFilters();
  context.ViewReports.exportProjectsCSV();
  assert.match(exports[2].csv, /p2,P-002,Other project,/);
});
