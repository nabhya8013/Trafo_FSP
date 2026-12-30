import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';

const rows = [];
const records = [];
const pushes = [];
let rejectNext = false;
let nextId = 0;
const syncState = {};
const DB = {
  insert: (_, row) => { const saved = { id: String(rows.length + 1), ...row }; rows.push(saved); return saved; },
  all: () => rows,
  filter: (_, predicate) => rows.filter(predicate),
  update: (_, id, patch) => Object.assign(rows.find(row => row.id === id), patch),
  delete: (_, id) => rows.splice(rows.findIndex(row => row.id === id), 1),
  find: () => null,
  accountReady: () => true,
  accountToken: () => 1,
  assertAccount: () => {},
  deviceId: () => 'device-1',
  syncState: key => syncState[key] ?? null,
  setSyncState: (key, value) => { syncState[key] = value; },
  _applyServerRecord: (table, record, version) => { records.push({ table, record, version }); return true; },
};
const context = {
  DB,
  localStorage: { getItem: () => null, setItem: () => {} },
  location: { hash: '' },
  document: { getElementById: () => null },
  toast: () => {},
  setTimeout: () => 0,
  clearTimeout: () => {},
  uid: () => 'retry-' + ++nextId,
  esc: value => String(value ?? ''),
  sealDelegatedAction: () => 'token',
  renderMain: () => {},
  TFSPApi: { enabled: () => true, url: () => 'http://test', push: async operations => {
    pushes.push(...operations);
    if (rejectNext) return { results: operations.map(p => ({ operation_id: p.operation_id, status: 'rejected', error: { code: 'FORBIDDEN' } })) };
    return { results: [] };
  }, pull: async () => ({
    items: [
      { cursor: 1, entity_type: 'incident', entity_id: 'remote-1', kind: 'create', version: 1,
        data: { payload: { title: 'Project Alpha' } } },
      { cursor: 2, entity_type: 'project', entity_id: 'project-2', kind: 'create', version: 1,
        data: { name: 'Remote name', status: 'ACTIVE', payload: { clientCode: 'P-1' } } },
    ], next_cursor: 2, has_more: false,
  }) },
  setTimeout,
};
runInNewContext(readFileSync(new URL('./js/record-registry.js', new URL('../../', import.meta.url)), 'utf8') +
  readFileSync(new URL('./js/views/sync-payload.js', new URL('../../', import.meta.url)), 'utf8') + '\n' +
  readFileSync(new URL('./js/views/sync.js', new URL('../../', import.meta.url)), 'utf8') + '\nthis.queue = ViewSync;', context);
context.queue.enqueue('projects', 'create', { id: 'project-1', name: 'Project Alpha' });
await context.queue.triggerSync();
assert.equal(rows[0].status, 'FAILED');
assert.equal(rows[0].errorMessage, 'NO_SERVER_ACK');
context.queue.enqueue('projects', 'INSERT', { id: 'project-3', title: 'Project  Two' });
context.queue.enqueue('transformers', 'UPDATE', { id: 'transformer-1', tagNumber: 'TAG-2', version: 3 });
context.queue.enqueue('documents', 'DELETE', { id: 'document-1', version: '1.0', serverVersion: 4 });
context.queue.enqueue('documents', 'unexpected', { id: 'bad-1' });
await context.queue.syncNow();
assert.deepEqual(pushes.map(p => p.kind), ['create', 'create', 'update', 'delete']);
assert.equal(pushes[1].data.name, 'Project  Two');
assert.equal(pushes[2].data.tag, 'TAG-2');
assert.equal(pushes[2].base_version, 3);
assert.equal(pushes[3].base_version, 4);
assert.equal(pushes[3].data.version, '1.0');
assert.equal(pushes[3].data.serverVersion, undefined);
assert.equal(rows.at(-1).errorMessage, 'UNKNOWN_OPERATION');
rejectNext = true;
context.queue.enqueue('documents', 'INSERT', { id: 'retry-document' });
await context.queue.syncNow();
const rejected = rows.at(-1);
assert.equal(rejected.serverRejected, true);
const originalId = rejected.id;
rejectNext = false;
await context.queue.retryFailed();
assert(rejected.operationId);
const retried = pushes.findLast(p => p.entity_id === 'retry-document');
assert.notEqual(retried.operation_id, originalId);
await context.queue.pullFromServer();
assert.equal(records.length, 2);
assert.equal(records[0].record.title, 'Project Alpha');
assert.equal(records[0].record.id, 'remote-1');
assert.equal(records[1].record.name, 'Remote name');
// Device-only tables never enter the queue, and one unknown server type is skipped.
const queued = rows.length;
for (const table of ['auditTrail', 'notifications', 'users']) assert.equal(context.queue.enqueue(table, 'INSERT', { id: 'x' }), null);
assert.equal(rows.length, queued);
context.console = { warn: () => {} };
context.TFSPApi.pull = async cursor => cursor === 0 ? { items: [], next_cursor: 5, has_more: true } : { items: [
  { cursor: 6, entity_type: 'constructor', entity_id: 'u', kind: 'create', version: 1, data: {} },
  { cursor: 7, entity_type: 'tankChecks', entity_id: 'tank-1', kind: 'create', version: 1,
    data: { status: 'UNSET', created_at: '2026-01-02T03:04:05', updated_at: null, payload: { result: 'OK' } } },
], next_cursor: 7, has_more: false };
await context.queue.pullFromServer();
assert.equal(records.length, 3);
assert.equal(records[2].record.createdAt, '2026-01-02T03:04:05.000Z');
assert(!('status' in records[2].record));
