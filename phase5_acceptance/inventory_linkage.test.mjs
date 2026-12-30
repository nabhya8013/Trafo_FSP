import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldObservations, linkInventory, parseCsv, readMatrix, routeSections } from './inventory_linkage.mjs';

const field = (label, extra = {}) => ({ id: 'control', visible: true, labels: [label], ...extra });
const matrix = [
  { id: 'FVS-0001', section: 'Dispatch Data', field: 'Transformer' },
  { id: 'FVS-0002', section: 'Receipt Inspection', field: 'Transformer' },
  { id: 'FVS-0003', section: 'Dispatch Data', field: 'Dispatch No.' },
  { id: 'FVS-0004', section: 'Dispatch Data', field: 'Status' },
  { id: 'FVS-0005', section: 'Dispatch Data', field: 'Status' }
];

test('links native and selected-option observations without guessing duplicate names', () => {
  const fields = [{tag:'input',id:'n'}, {tag:'select',name:'status'}, {tag:'select',name:'status'}];
  const native = {results:[{index:0,observations:[{case:'empty',validity:{valueMissing:true}}]}]};
  const dependent = {observations:[{field:'status',option:{value:'A'},actual:{value:'A'}}]};
  assert.deepEqual(fieldObservations(0, fields, native, dependent).native,
    [{case:'empty',validity:{valueMissing:true}}]);
  assert.deepEqual(fieldObservations(1, fields, native, dependent).options, []);
  fields[1].id = 'status1'; dependent.observations[0].field = 'status1';
  assert.deepEqual(fieldObservations(1, fields, native, dependent).options, [{option:'A',actual:'A',
    error:undefined,restoreError:undefined}]);
});

test('CSV handles BOM, quotes, commas and newlines', () => {
  assert.deepEqual(parseCsv('\uFEFFid,name\r\n1,"a,""b""\nc"\r\n'), [
    ['id', 'name'], ['1', 'a,"b"\nc']
  ]);
  assert.throws(() => parseCsv('a,"unterminated'));
});

test('links only exact labels in the explicitly mapped section', () => {
  const result = linkInventory('dispatchdata', [
    field('Transformer'), field('Dispatch No.'), field('dispatch no.'),
    field('Dispatch No'), field('', { id: 'Transformer', name: 'Transformer' }),
    field('Transformer', { visible: false })
  ], matrix);
  assert.deepEqual(result.map(x => x.requirementId),
    ['FVS-0001', 'FVS-0003', null, null, null, null]);
  assert.equal(linkInventory('receiptinspection/{tx}', [field('Transformer')], matrix)[0].requirementId, 'FVS-0002');
  assert.equal(linkInventory('unknown', [field('Transformer')], matrix)[0].reason, 'unmapped route');
});

test('rejects duplicate source rows, repeated controls and competing labels', () => {
  assert.equal(linkInventory('dispatchdata', [field('Status')], matrix)[0].reason, 'ambiguous match');
  assert(linkInventory('dispatchdata', [field('Transformer'), field('Transformer')], matrix)
    .every(x => x.requirementId === null));
  assert.equal(linkInventory('dispatchdata', [field('Transformer', {
    labels: ['Transformer', 'Dispatch No.']
  })], matrix)[0].requirementId, null);
});

test('real matrix contains mapped sections and preserves source IDs', () => {
  const rows = readMatrix();
  for (const section of Object.values(routeSections))
    assert(rows.some(row => row.section === section), 'Missing section: ' + section);
  assert.equal(linkInventory('dispatchdata', [field('Transformer')], rows)[0].requirementId, 'FVS-0097');
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
});
