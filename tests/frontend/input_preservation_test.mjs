import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

const storage = new Map();
let pushed;
const context = {
  crypto: webcrypto, console, setTimeout: () => 1, clearTimeout: () => {},
  window: { addEventListener() {} }, document: { addEventListener() {}, getElementById: () => null },
  location: { hash: '' },
  localStorage: {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: k => storage.delete(k)
  },
  TFSPApi: {
    enabled: () => true,
    push: async operations => {
      pushed = operations;
      return { results: operations.map(op => ({ operation_id: op.operation_id, status: 'accepted' })) };
    },
    pull: async () => ({ items: [], next_cursor: 0 })
  }
};
const source = ['js/db-seed.js', 'js/db.js', 'js/record-registry.js', 'js/views/sync-payload.js', 'js/views/sync.js']
  .map(path => readFileSync(new URL(path, new URL('../../', import.meta.url)), 'utf8')).join('\n');
runInNewContext(source + '\nthis.db = DB; this.queue = ViewSync;', context);
const { db, queue } = context;
const fields = {
  name: '  North  Grid Ltd  ', title: 'Station  A',
  client: 'Acme  Power', substation: 'East  Yard',
  address: '12  Main Road\nBlock  B', notes: 'Pressure < 10 and > 2',
  rows: [{ label: 'Phase  A', note: 'Check  again' }]
};
const plain = value => JSON.parse(JSON.stringify(value));
db._setRaw({ users: [{ id: 'u' }], projects: [] });
const row = db.insert('projects', { id: 'p', ...fields });
assert.deepEqual(plain(row.rows), fields.rows);
queue.enqueue('projects', 'create', row);
assert.equal((await queue.syncNow()).processed, 1);
for (const key of Object.keys(fields)) {
  assert.deepEqual(plain(pushed[0].data[key]), fields[key], key);
}
db.update('projects', 'p', { notes: 'Updated  note < limit' });
assert.equal(db.find('projects', 'p').notes, 'Updated  note < limit');
db._applyServerRecord('projects', { id: 'p', ...fields }, 2);
for (const key of Object.keys(fields)) {
  assert.deepEqual(plain(db.find('projects', 'p')[key]), fields[key], key);
}
db.flush();
assert.equal(JSON.parse(storage.get('tfsp_v2')).projects[0].notes, fields.notes);
