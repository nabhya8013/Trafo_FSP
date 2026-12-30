import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const storage = new Map();
const records = [
  { id: '1', workOrderId: 'a', defectCode: 'D-1', severity: 'CRITICAL', status: 'OPEN' },
  { id: '2', workOrderId: 'a', defectCode: 'D-2', severity: 'CRITICAL', status: 'CLOSED' },
  { id: '3', workOrderId: 'a', defectCode: 'D-3', severity: 'MINOR', status: 'OPEN' },
  { id: '4', workOrderId: 'b', defectCode: 'D-4', severity: 'CRITICAL', status: 'OPEN' },
];
let exported;
let message;
const context = vm.createContext({
  sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  DB: { filter: (_, predicate) => records.filter(predicate) },
  WorkOrders: { find: id => ({ workOrderCode: id }) },
  Users: { find: () => null },
  ExportUtils: { csv: (rows, headers, filename) => { exported = { rows, headers, filename }; } },
  toast: text => { message = text; },
});
const utils = readFileSync(new URL('./js/utils.js', new URL('../../', import.meta.url)), 'utf8');
const start = utils.indexOf('const FilterChips =');
const end = utils.indexOf('const Print =', start);
assert.ok(start >= 0 && end > start);
vm.runInContext(utils.slice(start, end), context);
vm.runInContext(readFileSync(new URL('./js/views/defects.js', new URL('../../', import.meta.url)), 'utf8'), context);

context.ViewDefects.exportCsv('a');
assert.deepEqual(Array.from(exported.rows, row => row.code), ['D-1', 'D-2', 'D-3']);
assert.equal(exported.filename, 'defects_a.csv');

context.FilterChips.set('defects_a', { severity: ['CRITICAL'], status: ['OPEN'] });
context.ViewDefects.exportCsv('a');
assert.deepEqual(Array.from(exported.rows, row => row.code), ['D-1']);

context.FilterChips.set('defects_a', { severity: ['MINOR'], status: ['CLOSED'] });
exported = undefined;
context.ViewDefects.exportCsv('a');
assert.equal(exported, undefined);
assert.equal(message, 'No defects to export');
console.log('Defect CSV filter tests passed');
