import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./js/views/handoverreport.js', new URL('../../', import.meta.url)), 'utf8');
const utils = readFileSync(new URL('./js/utils.js', new URL('../../', import.meta.url)), 'utf8');
const title = '<b title="x">A & B\'s</b></title><img src=x>';
const escaped = '&lt;b title=&quot;x&quot;&gt;A &amp; B&#39;s&lt;/b&gt;&lt;/title&gt;&lt;img src=x&gt;';

function setup() {
  const report = { id: 'r', projectId: 'p', reportNo: 'HOR-1', reportTitle: title,
    revision: 'A', status: 'DRAFT' };
  const project = { id: 'p', projectCode: 'P' };
  const output = {};
  const ctx = {
    DB: { all: table => table === 'handoverReports' ? [report] : [],
      find: table => table === 'handoverReports' ? report : undefined },
    Projects: { find: () => project }, Transformers: { all: () => [] },
    Auth: { can: () => true, canDelete: () => false },
    setBreadcrumb: () => {}, renderMain: html => { output.main = html; },
    sealDelegatedAction: () => '',
    Modal: { open: (_title, html) => { output.modal = html; } },
    window: { open: () => ({ document: {
      write: html => { output.preview = html; }, close: () => {}
    } }) }
  };
  // Load the production escape helper without evaluating unrelated utilities.
  runInNewContext(utils.slice(utils.indexOf('function esc('), utils.indexOf('/* Keep the stored')), ctx);
  runInNewContext(source, ctx);
  return { view: ctx.ViewHandoverReport, output };
}

test('report cards and edit fields escape titles as literal text', () => {
  const { view, output } = setup();
  view.render('p');
  assert.ok(output.main.includes('>' + escaped + '</div>'));
  assert.ok(!output.main.includes(title));
  view.openEditModal('r', 'p');
  assert.ok(output.modal.includes('value="' + escaped + '"'));
  assert.ok(!output.modal.includes(title));
});

test('preview title, heading and footer escape report titles', () => {
  const { view, output } = setup();
  view.generatePreview('r', 'p');
  assert.ok(output.preview.includes('<title>HOR-1 — ' + escaped + '</title>'));
  assert.ok(output.preview.includes('<h1>' + escaped + '</h1>'));
  assert.ok(output.preview.includes('Rev A — ' + escaped + '</span>'));
  assert.ok(!output.preview.includes(title));
});
