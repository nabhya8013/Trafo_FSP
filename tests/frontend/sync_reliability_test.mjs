// Sync engine against the real js/db.js and a fake server that keeps the real
// server's rules: 50 operations per request, base_version checks, idempotency
// by content hash, status steps, tombstones and parent checks.
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const load = path => readFileSync(new URL(path, new URL('../../', import.meta.url)), 'utf8');
const sources = ['./js/db-seed.js', './js/db.js', './js/record-registry.js', './js/views/sync-payload.js', './js/views/sync.js'].map(load);
const sha = text => createHash('sha256').update(text).digest('hex');
const canonical = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
const httpError = (status, code) => Object.assign(new Error(code || 'HTTP ' + status), { status, code, network: false });
const networkError = () => Object.assign(new Error('unreachable'), { status: 0, code: 'NETWORK', network: true });

const STEPS = { DRAFT: ['ISSUED', 'CLOSED'], ISSUED: ['ACTIVE', 'CLOSED'], ACTIVE: ['SUSPENDED', 'CLOSED'], SUSPENDED: ['CLOSED'] };
const PARENTS = [['projectId', 'project', 'PROJECT_NOT_FOUND'], ['transformerId', 'transformer', 'TRANSFORMER_NOT_FOUND']];
const ENVELOPE = ['id', 'status', 'projectId', 'transformerId', 'createdAt', 'updatedAt', 'version', 'serverVersion'];

class Server {
  rows = new Map(); stored = new Map(); log = []; requests = []; uploads = new Map();
  clock = Date.parse('2026-01-01T00:00:00Z');
  before = null; after = null; pageSize = 100; pulls = [];
  dump(row) { return structuredClone(row); }
  write(row, kind) {
    row.version = (row.version || 0) + 1;
    row.updated_at = new Date(this.clock += 1000).toISOString().replace('Z', '');   // naive, like SQLite
    row.created_at ||= row.updated_at;
    this.log.push({ cursor: this.log.length + 1, entity_type: row.type, entity_id: row.id, kind, version: row.version, data: this.dump(row) });
  }
  /* A change by somebody else, directly on the server. */
  foreign(id, changes, kind = 'update') {
    const row = this.rows.get(id) || { id, type: changes.type, payload: {}, status: changes.status ?? 'DRAFT' };
    this.rows.set(id, row);
    if (kind === 'delete') row.deleted_at = 'x';
    Object.assign(row.payload, changes.payload);
    if (changes.status) row.status = changes.status;
    if (changes.name) row.name = changes.name;
    this.write(row, kind);
  }
  apply(op) {
    const reject = (code, details) => ({ operation_id: op.operation_id, status: 'rejected', error: { code, details } });
    const row = this.rows.get(op.entity_id);
    const d = op.data;
    if (['status', 'name', 'title', 'projectId', 'transformerId'].some(k => d[k] != null && (typeof d[k] !== 'string' || !d[k].trim()))) return reject('INVALID_FIELD');
    if (row?.deleted_at && op.kind !== 'delete') return reject('OUT_OF_SCOPE');
    if (op.kind === 'create' && row) return reject('ALREADY_EXISTS');
    if (op.kind !== 'create' && !row) return reject('UNKNOWN_ENTITY');
    if (row && op.base_version != null && op.base_version !== row.version) return { operation_id: op.operation_id, status: 'conflict', current: this.dump(row) };
    const ok = r => ({ operation_id: op.operation_id, status: 'accepted', server_version: r.version, data: this.dump(r) });
    if (op.kind === 'delete') { if (!row.deleted_at) { row.deleted_at = 'x'; this.write(row, 'delete'); } return ok(row); }
    if (d.forbidden) return reject('FORBIDDEN');
    if (this.refuse && op.kind === 'update') return reject(this.refuse);
    if (d.bad) return reject('INVALID_RECORD', { bad: 'Enter a number.' });
    for (const [field, type, code] of PARENTS) {
      if (d[field] && type !== op.entity_type && this.rows.get(d[field])?.type !== type) return reject(code);
    }
    const status = d.status ?? row?.status ?? (op.entity_type === 'receiptInspections' ? 'UNSET' : 'DRAFT');
    if (op.entity_type === 'permit_to_work') {
      if (!row && status !== 'DRAFT') return reject('INVALID_RECORD', { status: 'Create a draft first.' });
      if (row && status !== row.status && !STEPS[row.status].includes(status)) return reject('INVALID_RECORD', { status: 'This status transition is not permitted.' });
    }
    const target = row || { id: op.entity_id, type: op.entity_type, payload: {} };
    const business = Object.fromEntries(Object.entries(d).filter(([k]) => !ENVELOPE.includes(k)));
    Object.assign(target, { status, payload: { ...target.payload, ...business }, name: d.title || d.name || target.name,
      tag: d.tagNumber || target.tag, project_id: d.projectId ?? target.project_id ?? null, transformer_id: d.transformerId ?? target.transformer_id ?? null });
    this.rows.set(target.id, target);
    this.write(target, op.kind);
    return ok(target);
  }
  async push(operations) {
    operations = JSON.parse(JSON.stringify(operations));
    this.requests.push(operations);
    await this.before?.(operations);
    if (operations.length > 50) throw httpError(422);
    const text = JSON.stringify(operations);
    if (Buffer.byteLength(text) > 10 * 1024 * 1024) throw httpError(413, 'REQUEST_TOO_LARGE');
    assert(!text.includes('data:image'), 'File bytes must never be sent in a sync operation');
    if (operations.some(o => o.entity_id.length > 36)) throw httpError(422);
    if (operations.some(o => o.data.crash)) throw httpError(500, 'INTERNAL_ERROR');
    const results = operations.map(op => {
      const hash = sha(canonical(op)), known = this.stored.get(op.operation_id);
      if (known) return known.hash === hash ? known.result : { operation_id: op.operation_id, status: 'rejected', error: { code: 'IDEMPOTENCY_KEY_REUSE' } };
      const result = this.apply(op);
      this.stored.set(op.operation_id, { hash, result });
      return result;
    });
    await this.after?.(operations);
    return structuredClone({ results });
  }
  async pull(cursor) {
    this.pulls.push(cursor);
    const items = this.log.slice(cursor, cursor + this.pageSize);
    return structuredClone({ items: items.filter(i => !i.hidden), next_cursor: items.at(-1)?.cursor ?? cursor, has_more: items.length === this.pageSize });
  }
}

/* Same contract as js/attachment-sync.js. */
function fakeAttachments(server) {
  const walk = (v, fn) => typeof v === 'string' ? fn(v) : Array.isArray(v) ? v.map(x => walk(x, fn))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, fn)])) : v;
  return {
    fail: null, calls: 0,
    async extract(payload) {
      const files = new Map();
      const out = walk(payload, s => {
        if (!s.startsWith('data:')) return s;
        files.set(sha(s), { sha256: sha(s), mime: 'image/png', bytes: s, filename: 'f.png' });
        return 'tfsp-attachment:sha256:' + sha(s);
      });
      return { payload: out, files: [...files.values()] };
    },
    async upload(type, id, files) {
      this.calls++;
      if (this.fail) throw this.fail;
      assert(server.rows.has(id), 'The record must exist before its files');
      files.forEach(f => server.uploads.set(f.sha256, f.bytes));
    },
    async hydrate(type, id, record, local) {
      const mine = new Map();
      walk(local || {}, s => { if (s.startsWith('data:')) mine.set('tfsp-attachment:sha256:' + sha(s), s); return s; });
      return walk(record, s => mine.get(s) ?? (s.startsWith('tfsp-attachment:') ? server.uploads.get(s.slice(23)) ?? s : s));
    },
  };
}

/* js/db.js takes locks of its own; only the sync lock is under test here. */
const syncLock = grant => ({ request: (name, ...rest) => name === 'tfsp-sync' ? grant(rest.at(-1)) : rest.at(-1)({}) });

async function device(server, { storage = new Map(), attachments = null, locks, timers } = {}) {
  const localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) };
  const warnings = [];
  const context = createContext({
    window: { addEventListener() {} }, document: { addEventListener() {}, getElementById: () => null, visibilityState: 'visible' },
    localStorage, location: { hash: '' }, crypto: { randomUUID }, TextEncoder, navigator: { locks },
    console: { ...console, warn: (...a) => warnings.push(a) }, setTimeout: (f, ms) => timers ? timers.push({ f, ms }) : 0, clearTimeout(id) { if (timers && id) timers[id - 1] = null; },
    toast() {}, esc: v => String(v ?? ''), renderMain(html) { context.html = html; }, setBreadcrumb() {}, sealDelegatedAction: (s, ...a) => s.raw.join('|') + a,
    TFSPApi: { enabled: () => true, url: () => 'http://test', push: ops => server.push(ops), pull: c => server.pull(c) },
    AttachmentSync: attachments || undefined,
  });
  sources.forEach(source => runInContext(source, context));
  runInContext('Object.assign(globalThis, { DB, ViewSync });', context);
  const { DB, ViewSync } = context;
  await DB._useLiveUser({ id: 'me', email: 'me@example.com', tenant: { id: 't' }, role: 'SERVICE_MANAGER' });
  runInContext('onMutation((op, table, id, data) => ViewSync.enqueue(table, op, data ? { id, ...data } : { id }));', context);
  const queue = () => [...DB.all('actionQueue')];     // an array of this realm, for deepEqual
  const open = () => queue().filter(a => a.status !== 'DONE');
  return { DB, sync: ViewSync, queue, open, storage, warnings, context,
    reload: async options => { await DB.flush(); return device(server, { storage, attachments, ...options }); } };
}

const tests = [];
const test = (name, run) => tests.push([name, run]);
const plain = v => JSON.parse(JSON.stringify(v));

test('120 queued changes go in requests of at most 50', async () => {
  const server = new Server(), a = await device(server);
  for (let i = 0; i < 120; i++) a.DB.insert('receiptInspections', { notes: 'n' + i });
  const result = await a.sync.syncNow();
  assert.deepEqual(plain(result), { processed: 120, failed: 0 });
  assert.deepEqual(server.requests.map(r => r.length), [50, 50, 20]);
  assert.equal(server.rows.size, 120);
  assert(a.DB.all('receiptInspections').every(r => r.serverVersion === 1));
});

test('requests also stay below the body limit', async () => {
  const server = new Server(), a = await device(server);
  for (let i = 0; i < 8; i++) a.DB.insert('receiptInspections', { notes: 'x'.repeat(3 * 1024 * 1024) });
  await a.sync.syncNow();
  assert.equal(server.rows.size, 8);
  assert(server.requests.every(r => JSON.stringify(r).length < 10 * 1024 * 1024));
});

test('two offline edits of a synced record are both accepted', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'One' });
  await a.sync.syncNow();
  a.DB.update('projects', p.id, { title: 'Two' });
  a.DB.update('projects', p.id, { title: 'Three', region: 'North' });
  assert.equal((await a.sync.syncNow()).failed, 0);
  assert.deepEqual(server.log.map(l => [l.version, l.data.name]), [[1, 'One'], [2, 'Two'], [3, 'Three']]);
  assert.equal(a.DB.find('projects', p.id).serverVersion, 3);
});

test('create and status steps queued offline arrive one by one, in order', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('permitsToWork', { status: 'DRAFT' });
  a.DB.update('permitsToWork', p.id, { status: 'ISSUED' });
  a.DB.update('permitsToWork', p.id, { status: 'ACTIVE' });
  assert.equal((await a.sync.syncNow()).processed, 3);
  assert.deepEqual(server.log.map(l => l.data.status), ['DRAFT', 'ISSUED', 'ACTIVE']);
});

test('the local version is current even if the pull after a push fails', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'One' });
  server.pull = async () => { throw networkError(); };
  await a.sync.syncNow();
  assert.equal(a.DB.find('projects', p.id).serverVersion, 1);
  a.DB.update('projects', p.id, { title: 'Two' });
  assert.equal((await a.sync.syncNow()).failed, 0);
  assert.equal(server.rows.get(p.id).name, 'Two');
});

async function conflicted() {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'One', region: 'North' });
  await a.sync.syncNow();
  server.foreign(p.id, { name: 'Theirs', payload: { title: 'Theirs' } });
  a.DB.update('projects', p.id, { region: 'South' });
  a.DB.update('projects', p.id, { region: 'West' });
  await a.sync.syncNow();
  return { server, a, p };
}

test('a foreign change is a conflict and later edits wait', async () => {
  const { server, a, p } = await conflicted();
  assert.equal(server.rows.get(p.id).version, 2);
  assert.deepEqual(a.open().map(q => [q.status, q.errorMessage]), [['FAILED', 'conflict'], ['PENDING', null]]);
  assert.deepEqual(plain(a.open()[0].conflictFields).sort(), ['region', 'title']);
  await a.sync.pullFromServer();
  assert.equal(a.DB.find('projects', p.id).region, 'West', 'pull must not overwrite waiting edits');
  a.sync.render();
  assert(a.context.html.includes('Someone else changed this record') && a.context.html.includes('keepMine') && a.context.html.includes('useServer'));
  assert(a.context.html.includes('Waiting for an earlier change'));
  const sent = server.requests.length;
  await a.sync.retryFailed();
  assert.equal(server.requests.length, sent, 'a plain retry cannot solve a conflict');
});

test('Keep mine re-bases the whole chain', async () => {
  const { server, a, p } = await conflicted();
  await a.sync.keepMine(a.open()[0].id);
  assert.equal(a.open().length, 0);
  assert.equal(server.rows.get(p.id).payload.region, 'West');
  assert.equal(server.rows.get(p.id).version, 4);
  a.DB.update('projects', p.id, { region: 'East' });
  assert.equal((await a.sync.syncNow()).failed, 0);
});

test('Keep mine still detects a change made after the decision', async () => {
  const { server, a, p } = await conflicted();
  server.foreign(p.id, { name: 'Again', payload: { title: 'Again' } });
  await a.sync.keepMine(a.open()[0].id);
  assert.equal(server.rows.get(p.id).name, 'Again');
  assert.equal(a.open()[0].errorMessage, 'conflict');
});

test("Use server's drops my edits and shows the server record", async () => {
  const { server, a, p } = await conflicted();
  const id = a.open()[0].id;
  const pull = server.pull;
  server.pull = async () => { throw networkError(); };
  await a.sync.useServer(id);
  assert.equal(a.open().length, 2, 'nothing is dropped while the server is unreachable');
  server.pull = pull;
  await a.sync.useServer(id);
  assert.equal(a.open().length, 0);
  assert.equal(a.DB.find('projects', p.id).title, 'Theirs');
  assert.equal(a.DB.find('projects', p.id).region, 'North');
  assert.equal(a.DB.find('projects', p.id).serverVersion, 2);
});

test('a lost first edit never lets the second overwrite somebody else', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'One' });
  await a.sync.syncNow();
  a.DB.update('projects', p.id, { title: 'Two' });
  a.DB.update('projects', p.id, { title: 'Three' });
  server.foreign(p.id, { name: 'Theirs', payload: { title: 'Theirs' } });   // version 2 = the guess for "Three"
  await a.sync.syncNow();
  assert.equal(server.rows.get(p.id).name, 'Theirs');
});

test('one rejected record does not affect the others', async () => {
  const server = new Server(), a = await device(server);
  a.DB.insert('receiptInspections', { notes: 'a' });
  const bad = a.DB.insert('receiptInspections', { notes: 'b', forbidden: true });
  a.DB.update('receiptInspections', bad.id, { notes: 'b2' });
  a.DB.insert('receiptInspections', { notes: 'c' });
  assert.deepEqual(plain(await a.sync.syncNow()), { processed: 2, failed: 1 });
  assert.deepEqual(a.open().map(q => [q.status, q.errorMessage]), [['FAILED', 'FORBIDDEN'], ['PENDING', null]]);
});

test('a refused request is split until only the bad operation fails', async () => {
  for (const poison of [{ id: 'x'.repeat(40) }, { crash: true }]) {
    const server = new Server(), a = await device(server);
    for (let i = 0; i < 60; i++) a.DB.insert('receiptInspections', { notes: 'n' + i, ...(i === 17 ? poison : {}) });
    const result = await a.sync.syncNow();
    if (poison.crash) {                                  // a 500 is tried three times before it counts as a failure
      for (let n = 0; n < 2; n++) result.failed += (await a.sync.syncNow()).failed;
    }
    assert.deepEqual(plain(result), { processed: 59, failed: 1 });
    assert.equal(server.rows.size, 59);
  }
});

test('a failing second request leaves the first one done and the rest queued', async () => {
  const server = new Server(), a = await device(server);
  for (let i = 0; i < 120; i++) a.DB.insert('receiptInspections', { notes: 'n' + i });
  server.before = () => { if (server.requests.length === 2) throw networkError(); };
  const result = await a.sync.syncNow();
  assert.equal(result.stopped, 'NETWORK');
  assert.equal(result.processed, 50);
  assert.equal(a.open().length, 70);
  assert(a.open().every(q => q.status === 'PENDING'));
  await a.sync.syncNow();
  assert.equal(server.rows.size, 120);
  assert.equal(server.log.length, 120);
});

test('an unclear timeout is resent with the same id and content', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'One' });
  server.after = () => { server.after = null; throw networkError(); };       // saved, answer lost
  await a.sync.syncNow();
  a.DB.update('projects', p.id, { title: 'Two' });
  assert.equal((await a.sync.syncNow()).failed, 0);
  assert.deepEqual(server.requests[0], server.requests[1]);
  assert.deepEqual(server.log.map(l => l.version), [1, 2]);
});

test('reload in the middle of a sync continues without duplicates', async () => {
  const server = new Server();
  let a = await device(server);
  const p = a.DB.insert('projects', { title: 'One' });
  a.DB.update('projects', p.id, { title: 'Two' });
  server.after = () => new Promise(() => {});          // the page dies while waiting
  a.sync.syncNow();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(a.queue()[0].status, 'PROCESSING');
  server.after = null;
  a = await a.reload();
  a.sync.prepareQueue();
  assert.equal(a.queue()[0].status, 'PENDING');
  assert.equal((await a.sync.syncNow()).failed, 0);
  assert.deepEqual(server.log.map(l => l.data.name), ['One', 'Two']);
});

test('an edit made while its record is being sent is not lost', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'One' });
  server.before = () => { server.before = null; a.DB.update('projects', p.id, { title: 'Two' }); };
  await a.sync.syncNow();
  assert.equal(server.rows.get(p.id).name, 'Two');
  assert.equal(a.open().length, 0);
});

test('calls at the same time share one run; an edit during the final pull is still sent', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'One' });
  const pull = server.pull;
  let second;
  server.pull = async c => {
    if (!second) { a.DB.update('projects', p.id, { title: 'Two' }); second = a.sync.syncNow(); }
    return pull.call(server, c);
  };
  await Promise.all([a.sync.syncNow(), a.sync.syncNow()]);
  await second;
  assert.equal(server.requests.length, 2);
  assert.equal(server.rows.get(p.id).name, 'Two');
});

test('a second tab does not sync while the first holds the lock', async () => {
  const server = new Server();
  const a = await device(server, { locks: syncLock(async run => run(null)) });
  a.DB.insert('projects', { title: 'One' });
  assert.equal((await a.sync.syncNow()).stopped, 'OTHER_TAB');
  assert.equal(a.open()[0].status, 'PENDING');
  const copy = await a.reload({ locks: undefined });      // two tabs with the same queue
  const other = await a.reload({ locks: undefined });
  await copy.sync.syncNow();
  assert.equal((await other.sync.syncNow()).failed, 0);
  assert.equal(server.log.length, 1);
});

test('create then delete before syncing sends nothing, and undo brings it back', async () => {
  const server = new Server(), a = await device(server);
  const r = a.DB.insert('receiptInspections', { notes: 'a' });
  a.DB.delete('receiptInspections', r.id);
  assert.equal(a.open().length, 0);
  a.DB.undoLast();
  await a.sync.syncNow();
  assert.equal(server.rows.get(r.id).payload.notes, 'a');
});

test('undo works before and after syncing', async () => {
  const server = new Server(), a = await device(server);
  const r = a.DB.insert('receiptInspections', { notes: 'a' });
  await a.sync.syncNow();
  a.DB.delete('receiptInspections', r.id);
  a.DB.undoLast();
  assert.equal(a.open().length, 0, 'an unsent delete is simply taken back');
  a.DB.update('receiptInspections', r.id, { notes: 'b' });
  await a.sync.syncNow();
  a.DB.undoLast();                                      // restores a row with an old serverVersion
  assert.equal((await a.sync.syncNow()).failed, 0);
  assert.equal(server.rows.get(r.id).payload.notes, 'a');
  assert.equal(a.DB.find('receiptInspections', r.id).serverVersion, 3);
  a.DB.undoLast();                                      // undo of the create, after it was synced
  assert.equal(a.open()[0].baseVersion, 3);
  await a.sync.syncNow();
  assert(server.rows.get(r.id).deleted_at);
});

test('undo over a foreign change is a conflict, not an overwrite', async () => {
  const server = new Server(), a = await device(server);
  const r = a.DB.insert('receiptInspections', { notes: 'a' });
  await a.sync.syncNow();
  a.DB.update('receiptInspections', r.id, { notes: 'b' });
  await a.sync.syncNow();
  server.foreign(r.id, { payload: { notes: 'theirs' } });
  await a.sync.pullFromServer();
  a.DB.undoLast();
  await a.sync.syncNow();
  assert.equal(server.rows.get(r.id).payload.notes, 'theirs');
  assert.equal(a.open()[0].errorMessage, 'conflict');
});

test('children wait for a rejected parent and follow once it is corrected', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'P', bad: true });
  const t = a.DB.insert('transformers', { tagNumber: 'T1', projectId: p.id });
  const r = a.DB.insert('receiptInspections', { transformerId: t.id });
  await a.sync.syncNow();
  assert.deepEqual(a.open().map(q => q.status), ['FAILED', 'PENDING', 'PENDING']);
  a.sync.render();
  assert(a.context.html.includes('Waiting for its project or transformer') && a.context.html.includes('bad: Enter a number.'));
  a.DB.update('projects', p.id, { bad: false });          // replaces the refused snapshot
  assert.equal((await a.sync.syncNow()).failed, 0);
  assert.equal(server.rows.get(r.id).transformer_id, t.id);
  assert.equal(a.open().length, 0);
});

test('a child of a transformer waits for its queued move to another project', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'P' });
  const t = a.DB.insert('transformers', { tagNumber: 'T1' });
  a.DB.update('transformers', t.id, { projectId: p.id });
  const r = a.DB.insert('receiptInspections', { transformerId: t.id, projectId: p.id });
  await a.sync.syncNow();
  const order = server.log.map(l => l.entity_id);
  assert(order.indexOf(r.id) > order.lastIndexOf(t.id));
});

test('a record deleted on the server can be saved as a new one', async () => {
  const server = new Server(), a = await device(server);
  const r = a.DB.insert('receiptInspections', { notes: 'a' });
  await a.sync.syncNow();
  server.foreign(r.id, {}, 'delete');
  a.DB.update('receiptInspections', r.id, { notes: 'mine' });
  await a.sync.pullFromServer();
  assert.equal(a.open()[0].errorMessage, 'SERVER_DELETED_CONFLICT');
  await a.sync.keepMine(a.open()[0].id);
  const [copy] = a.DB.all('receiptInspections');
  assert.notEqual(copy.id, r.id);
  assert.equal(server.rows.get(copy.id).payload.notes, 'mine');
});

const photo = c => 'data:image/png;base64,' + c.repeat(200000);

test('photos: no bytes in the queue, uploaded after the record, DONE only then', async () => {
  const server = new Server(), attachments = fakeAttachments(server), a = await device(server, { attachments });
  const r = a.DB.insert('receiptInspections', { photos: [{ url: photo('A') }, { url: photo('B') }] });
  assert(JSON.stringify(a.queue()).length < 5000);
  attachments.fail = networkError();
  await a.sync.syncNow();
  assert.equal(a.open().length, 1);
  assert.equal(server.log.length, 1);
  attachments.fail = null;
  await a.sync.syncNow();
  assert.equal(server.requests.length, 1, 'the accepted record is not sent again');
  assert.equal(server.uploads.size, 2);
  assert.equal(a.open().length, 0);
  assert.equal(a.DB.find('receiptInspections', r.id).photos[0].url, photo('A'), 'the local photo stays');
  const b = await device(server, { attachments });
  await b.sync.pullFromServer();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(b.DB.find('receiptInspections', r.id).photos[1].url, photo('B'));
});

test('a note that begins with "data:" is text, not a file', async () => {
  const server = new Server(), a = await device(server);
  const r = a.DB.insert('receiptInspections', { notes: 'data: see logbook' });
  await a.sync.syncNow();
  assert.equal(server.rows.get(r.id).payload.notes, 'data: see logbook');
});

test('photos: an edit that removes the first photo keeps the second one right', async () => {
  const server = new Server(), attachments = fakeAttachments(server), a = await device(server, { attachments });
  const r = a.DB.insert('receiptInspections', { photos: [photo('A'), photo('B')] });
  a.DB.update('receiptInspections', r.id, { photos: [photo('B')] });
  await a.sync.syncNow();
  const marker = 'tfsp-attachment:sha256:' + sha(photo('B'));
  assert.deepEqual(server.log.map(l => l.data.payload.photos), [[null, marker], [marker]]);
  assert.equal(a.open().length, 0);
});

test('photos: a file the server refuses is reported and retried without the record', async () => {
  const server = new Server(), attachments = fakeAttachments(server), a = await device(server, { attachments });
  a.DB.insert('receiptInspections', { photos: [photo('A')] });
  attachments.fail = Object.assign(new Error('too large'), { code: 'FILE_TOO_LARGE' });
  assert.equal((await a.sync.syncNow()).failed, 1);
  assert.equal(a.open()[0].errorMessage, 'FILE_TOO_LARGE');
  attachments.fail = null;
  await a.sync.retryFailed();
  assert.equal(server.requests.length, 1);
  assert.equal(a.open().length, 0);
});

test('queues from older versions are repaired', async () => {
  const server = new Server(), attachments = fakeAttachments(server), a = await device(server, { attachments });
  const old = (type, payload, errorMessage, extra) => a.DB.insert('actionQueue', { type, operation: 'INSERT', status: 'FAILED', payload, errorMessage, ...extra });
  old('auditTrail', { id: 'x1' }, 'SERVER_TYPE_UNSUPPORTED');
  old('notifications', { id: 'x2' }, 'SERVER_TYPE_UNSUPPORTED');
  old('users', { id: 'x3' }, 'SERVER_TYPE_UNSUPPORTED', { status: 'PENDING' });
  old('receiptInspections', { id: 'r1', notes: 'n' }, 'SERVER_TYPE_UNSUPPORTED');
  a.DB._applyServerRecord('receiptInspections', { id: 'r2', photos: [photo('A')] }, undefined);
  old('receiptInspections', { id: 'r2', photos: ['[omitted]'] }, 'FILE_UPLOAD_REQUIRED');
  old('documents', { id: 'd1' }, '[object Object]');
  old('documents', { id: 'd2' }, 'FORBIDDEN');
  await a.sync.syncNow();
  assert.deepEqual([...server.rows.keys()].sort(), ['d1', 'r1', 'r2']);
  assert.equal(server.uploads.size, 1);
  assert.deepEqual(a.open().map(q => q.payload.id), ['d2']);
  a.DB.insert('users', { email: 'x' });
  assert.equal(a.open().length, 1, 'local-only tables are never queued');
});

test('pruning only drops finished rows', async () => {
  const server = new Server(), a = await device(server);
  for (let i = 0; i < 520; i++) a.DB.insert('receiptInspections', { notes: 'n', ...(i < 510 ? { forbidden: true } : {}) });
  await a.sync.syncNow();
  assert.equal(a.queue().length, 510);
  assert(a.queue().every(q => q.status === 'FAILED'));
});

test('pull: empty pages, unknown types, UNSET, timestamps, fresh browser', async () => {
  const server = new Server(), a = await device(server), b = await device(server);
  a.DB.insert('receiptInspections', { notes: 'r' });
  a.DB.insert('projects', { title: 'P1' });
  a.DB.insert('projects', { title: 'P2' });
  await a.sync.syncNow();
  server.foreign('future', { type: 'somethingNew', payload: {} });
  server.foreign('portal', { type: 'project', name: 'From portal' });
  server.log.slice(0, 1).forEach(i => { server.log.unshift({ ...i, hidden: true }, { ...i, hidden: true }); });
  server.log.forEach((item, i) => { item.cursor = i + 1; });
  server.pageSize = 2;                                   // the first page is empty
  await b.sync.pullFromServer();
  assert.equal(b.warnings.length, 1);
  const [r] = b.DB.all('receiptInspections');
  assert(!('status' in r));
  const projects = [...b.DB.all('projects')].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  assert.deepEqual(projects.map(p => p.title), ['From portal', 'P2', 'P1']);
  assert.match(projects[0].createdAt, /^2026-01-01T00:00:\d\d\.000Z$/);
});

test('pull never steps a record back through its history', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('projects', { title: 'v1' });
  await a.sync.syncNow();
  for (const title of ['v2', 'v3']) { a.DB.update('projects', p.id, { title }); await a.sync.syncNow(); }
  server.pageSize = 1;
  const seen = [];
  const apply = a.DB._applyServerRecord;
  a.DB._applyServerRecord = (t, r, v) => { seen.push(v); return apply.call(a.DB, t, r, v); };
  await a.sync.pullFromServer();
  assert.deepEqual(seen, [3]);
});

const pause = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms));

test('an edit made while the sync lock is being released is still sent', async () => {
  const server = new Server();
  let releasing = null;
  const locks = syncLock(async run => { const result = await run({}); await releasing?.(); return result; });
  const a = await device(server, { locks });
  const p = a.DB.insert('projects', { title: 'One' });
  let second;
  releasing = async () => {
    releasing = null;
    a.DB.update('projects', p.id, { title: 'Two' });
    second = a.sync.syncNow();
    await pause();
  };
  await a.sync.syncNow();
  await second;
  assert.equal(server.rows.get(p.id).name, 'Two');
  assert.equal(a.open().length, 0);
});

test('waiting work is retried without another edit', async () => {
  const runTimer = async timers => { const [due] = timers.splice(0).filter(t => t?.ms >= 5000); assert(due, 'a retry must be planned'); due.f(); await pause(); };
  for (const error of [networkError(), httpError(503), httpError(500, 'INTERNAL_ERROR')]) {
    const server = new Server(), timers = [], a = await device(server, { timers });
    a.DB.insert('projects', { title: 'One' });
    timers.length = 0;
    server.before = () => { server.before = null; throw error; };
    assert.equal((await a.sync.syncNow()).failed, 0);
    assert.equal(a.open()[0].status, 'PENDING');
    await runTimer(timers);
    assert.equal(server.log.length, 1);
    assert.equal(timers.filter(t => t?.ms >= 5000).length, 0, 'nothing is planned once the queue is empty');
  }
  const server = new Server(), timers = [];
  let busy = true;
  const a = await device(server, { timers, locks: syncLock(async run => run(busy ? null : {})) });
  a.DB.insert('projects', { title: 'One' });
  timers.length = 0;
  await a.sync.syncNow();
  busy = false;
  await runTimer(timers);
  assert.equal(server.log.length, 1);
});

/* Another person signs in: their store becomes the active one (as in js/db.js). */
function switchAccount(a) {
  runInContext('globalThis.previous = _storeCache; _storeCache = _emptyStore(); _generation++;', a.context);
  a.DB.insert('contacts', { name: 'of the other person' });
  a.DB.setSyncState('cursor', 7);
  const other = () => runInContext('JSON.stringify(_storeCache)', a.context);
  const before = other();
  return () => {
    assert.equal(other(), before, 'the store of the other person is untouched');
    runInContext('_requeueInterrupted(previous); _storeCache = previous; _generation++;', a.context);
  };
}

test('an account change during any request leaves both stores intact', async () => {
  for (const stage of ['push', 'refused push', 'pull', 'extract', 'upload', 'refused upload', 'hydrate', 'download']) {
    const server = new Server(), attachments = fakeAttachments(server), a = await device(server, { attachments });
    let back = null;
    const change = () => { if (!back) { back = switchAccount(a); server.before = server.after = null; } };
    const wrap = (name, fail) => { const run = attachments[name]; attachments[name] = async function (...args) {
      const result = await run.apply(this, args); const first = !back; change(); if (fail && first) throw networkError(); return result; }; };
    const r = a.DB.insert('receiptInspections', { photos: [photo('A')] });
    if (stage === 'push') server.after = change;
    if (stage === 'refused push') server.after = () => { change(); throw networkError(); };
    if (stage === 'extract') wrap('extract');
    if (stage.endsWith('upload')) wrap('upload', stage === 'refused upload');
    const pull = server.pull;
    if (stage === 'pull') server.pull = async function (c) { const page = await pull.call(this, c); change(); return page; };
    if (['hydrate', 'download'].includes(stage)) {
      await a.sync.syncNow();
      if (stage === 'download') a.DB._applyServerDelete('receiptInspections', r.id);
      server.foreign(r.id, { payload: { notes: 'theirs' } });
      wrap('hydrate');
      await a.sync.pullFromServer();
    } else {
      const result = await a.sync.syncNow();
      assert.equal(result.failed, 0, stage);
    }
    await pause();
    assert(back, stage + ' was reached');
    back();
    assert(a.queue().every(q => ['PENDING', 'DONE'].includes(q.status)), stage + ': no change is shown as failed');
    await a.sync.syncNow();
    await a.sync.pullFromServer();
    await pause();
    assert.equal(a.open().length, 0, stage);
    assert.equal(server.log.filter(l => l.kind === 'create').length, 1, stage + ': sent once');
    assert.equal(server.uploads.size, 1, stage);
    assert.equal(a.DB.find('receiptInspections', r.id).photos[0], photo('A'), stage);
  }
});

test('nothing is sent or fetched while the account is changing', async () => {
  const server = new Server(), a = await device(server);
  a.DB.insert('projects', { title: 'One' });
  runInContext('_switching++', a.context);
  assert.equal((await a.sync.syncNow()).stopped, 'ACCOUNT_CHANGED');
  assert.equal(await a.sync.pullFromServer(), 0);
  assert.equal(server.requests.length + server.pulls.length, 0);
  assert.equal(a.open()[0].status, 'PENDING');
});

test('the pull position belongs to the account and survives a reload', async () => {
  const server = new Server();
  let a = await device(server);
  for (let i = 0; i < 240; i++) server.foreign('c' + i, { type: 'contacts', payload: {} });
  await a.sync.pullFromServer();
  a = await a.reload();
  server.pulls.length = 0;
  await a.sync.pullFromServer({ full: false });
  assert.equal(server.pulls[0], 40);
  switchAccount(a);
  a.DB.setSyncState('cursor', null);
  server.pulls.length = 0;
  await a.sync.pullFromServer({ full: false });
  assert.equal(server.pulls[0], 0);
  assert.equal(a.DB.all('contacts').length, 241);
});

test('the device id is stable per operation', async () => {
  const server = new Server(), a = await device(server);
  a.DB.insert('projects', { title: 'New' });
  a.DB.insert('actionQueue', { type: 'projects', operation: 'INSERT', status: 'PENDING', payload: { id: 'old', title: 'Queued by an older version' } });
  server.after = () => { server.after = null; throw networkError(); };
  await a.sync.syncNow();
  await a.sync.syncNow();
  assert.deepEqual(server.requests[0].map(o => o.device_id), [a.DB.deviceId(), 'browser']);
  assert.deepEqual(server.requests[1], server.requests[0]);
});

test('a record that left the scope is dropped, and returns with a higher version', async () => {
  const server = new Server(), b = await device(server);
  server.foreign('r', { type: 'receiptInspections', payload: { notes: 'v1' } });
  await b.sync.pullFromServer();
  const scoped = (version, kind, data = { id: 'r', version }) =>
    server.log.push({ cursor: server.log.length + 1, entity_type: 'receiptInspections', entity_id: 'r', kind, version, data });
  scoped(2, 'delete');
  await b.sync.pullFromServer({ full: false });
  assert.equal(b.DB.find('receiptInspections', 'r') ?? null, null);
  scoped(3, 'update', { payload: { notes: 'v3' } });
  await b.sync.pullFromServer({ full: false });
  assert.equal(b.DB.find('receiptInspections', 'r').notes, 'v3');
  scoped(2, 'delete');                                    // older news, sent again beside something else
  await b.sync.pullFromServer({ full: false });
  assert.equal(b.DB.find('receiptInspections', 'r')?.notes, 'v3');
  const fresh = await device(server);
  await fresh.sync.pullFromServer();
  assert.equal(fresh.DB.find('receiptInspections', 'r')?.notes, 'v3');
});

test('work carried into a narrower scope keeps its order, versions and photos', async () => {
  const server = new Server(), attachments = fakeAttachments(server), a = await device(server, { attachments });
  const p = a.DB.insert('projects', { title: 'One' });
  const r = a.DB.insert('receiptInspections', { notes: 'x', transformerId: null });
  await a.sync.syncNow();
  a.DB.update('projects', p.id, { title: 'Two' });
  a.DB.update('projects', p.id, { title: 'Three' });
  const mine = a.DB.insert('receiptInspections', { photos: [photo('M')] });
  a.DB.update('receiptInspections', r.id, { photos: [photo('A')] });
  runInContext(`_storeCache = _carryUnsent(_storeCache, { role: 'CUSTOMER_REP', extraRoles: [], assignedTransformerId: 'T' }); _generation++;`, a.context);
  assert.equal(a.DB.find('receiptInspections', r.id) ?? null, null, 'db.js keeps only the queue row of this one');
  await a.sync.syncNow();
  assert.deepEqual(server.log.filter(l => l.entity_id === p.id).map(l => [l.version, l.data.name]), [[1, 'One'], [2, 'Two'], [3, 'Three']]);
  assert(server.uploads.has(sha(photo('M'))) && server.rows.has(mine.id));
  assert.deepEqual(a.open().map(q => [q.payload.id, q.status, q.errorMessage]), [[r.id, 'FAILED', 'FILES_NOT_HERE']]);
  assert.equal(server.rows.get(r.id).version, 1, 'photos are not replaced by nothing');
});

test('a refused step stays visible and nothing of that record runs ahead of it', async () => {
  for (const code of ['NOT_OWNER', 'RECORD_LOCKED', 'INVALID_RECORD', 'FORBIDDEN']) {
    const server = new Server(), timers = [], a = await device(server, { timers });
    const p = a.DB.insert('permitsToWork', { title: 'Permit', status: 'DRAFT' });
    await a.sync.syncNow();
    a.DB.update('permitsToWork', p.id, { status: 'ISSUED' });
    a.DB.update('permitsToWork', p.id, { status: 'ACTIVE' });
    a.DB.delete('permitsToWork', p.id);
    const other = a.DB.insert('projects', { title: 'Other' });
    timers.length = 0;
    server.refuse = code;
    for (let i = 0; i < 3; i++) await a.sync.syncNow();
    assert.deepEqual(a.open().map(q => [q.status, q.errorMessage]), [['FAILED', code], ['PENDING', null], ['PENDING', null]]);
    assert.deepEqual(server.requests.flat().filter(o => o.entity_id === p.id).map(o => o.kind), ['create', 'update'], code + ' is not repeated');
    assert.equal(timers.filter(t => t?.ms >= 5000).length, 0);
    assert.equal(server.rows.get(p.id).status, 'DRAFT');
    assert(server.rows.has(other.id), 'other records go on');
  }
});

test('photos: upload errors carry their status in the cause', async () => {
  for (const [status, planned] of [[401, false], [503, true]]) {
    const server = new Server(), attachments = fakeAttachments(server), timers = [], a = await device(server, { attachments, timers });
    a.DB.insert('receiptInspections', { photos: [photo('A')] });
    timers.length = 0;
    attachments.fail = Object.assign(new Error('x'), { code: 'HTTP_' + status, cause: httpError(status) });
    assert.equal((await a.sync.syncNow()).failed, 0);
    assert.equal(a.open()[0].status, 'PENDING');
    assert.equal(timers.some(t => t?.ms >= 5000), planned);
    attachments.fail = null;
    await a.sync.syncNow();
    assert.equal(server.uploads.size, 1);
  }
});

test('photos that arrive on the server late are still fetched', async () => {
  const server = new Server(), attachments = fakeAttachments(server);
  const a = await device(server, { attachments }), b = await device(server, { attachments });
  const r = a.DB.insert('receiptInspections', { photos: [photo('A')] });
  attachments.fail = networkError();
  await a.sync.syncNow();
  await b.sync.pullFromServer();
  await pause();
  assert.match(b.DB.find('receiptInspections', r.id).photos[0], /^tfsp-attachment:/);
  for (let i = 0; i < 60; i++) server.foreign('c' + i, { type: 'contacts', payload: {} });
  await b.sync.pullFromServer({ full: false });
  attachments.fail = null;
  await a.sync.syncNow();
  await b.sync.pullFromServer({ full: false });
  await pause();
  assert.equal(b.DB.find('receiptInspections', r.id).photos[0], photo('A'));
});

test('api.js: readable 422, status and code, network failures', async () => {
  let respond;
  const DB = { accountToken: () => 1, accountReady: () => true, assertAccount() {}, _setServerAccount() {} };
  const context = createContext({ location: { hostname: 'localhost' }, localStorage: { getItem: () => null }, fetch: (...a) => respond(...a), AbortSignal, DB });
  runInContext(load('./js/api.js') + ';globalThis.api = TFSPApi;', context);
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const caught = async () => { try { await context.api.pull(0); } catch (e) { return e; } };
  respond = async () => reply(422, { detail: [{ loc: ['body', 'operations'], msg: 'List should have at most 50 items' }] });
  let e = await caught();
  assert.equal(e.message, 'operations: List should have at most 50 items');
  assert.equal(e.status, 422);
  respond = async () => reply(401, { detail: { code: 'AUTH_REQUIRED', message: 'Login required' } });
  e = await caught();
  assert.deepEqual([e.message, e.status, e.code, e.network], ['Login required', 401, 'AUTH_REQUIRED', false]);
  respond = async () => { throw new TypeError('Failed to fetch'); };
  e = await caught();
  assert.deepEqual([e.status, e.code, e.network], [0, 'NETWORK', true]);
  // A CSRF token replaced by another tab's sign-in is refreshed once.
  let token = 'old', pushes = 0;
  respond = async (url, options) => {
    if (url.endsWith('/auth/me')) return reply(200, { csrf_token: token });
    pushes++;
    return options.headers['X-CSRF-Token'] === 'new' ? reply(200, { results: [] }) : reply(403, { detail: { code: 'CSRF_REQUIRED', message: 'x' } });
  };
  await context.api.ensureSession();
  token = 'new';
  await context.api.push([]);
  assert.equal(pushes, 2);
});

test('a request of 50 that commits after a later one is still pulled', async () => {
  const server = new Server(), b = await device(server);
  for (let i = 0; i < 100; i++) server.foreign('c' + i, { type: 'contacts', payload: {} });
  server.log.slice(0, 50).forEach(item => { item.hidden = true; });
  await b.sync.pullFromServer();
  server.log.forEach(item => { delete item.hidden; });
  await b.sync.pullFromServer({ full: false });
  assert.equal(b.DB.all('contacts').length, 100);
});

test('older versions: a refused edit that was corrected later does not block or overwrite the record', async () => {
  const server = new Server();
  let a = await device(server);
  server.foreign('r1', { type: 'contacts', payload: { n: 1 } });
  await a.sync.pullFromServer();
  const old = { type: 'contacts', operation: 'UPDATE', retryCount: 0 };
  a.DB.insert('actionQueue', { ...old, payload: { id: 'r1', n: 2, bad: true, serverVersion: 1 }, status: 'FAILED', errorMessage: 'INVALID_RECORD', serverRejected: true });
  a.DB.insert('actionQueue', { ...old, payload: { id: 'r1', n: 3, serverVersion: 1 }, status: 'DONE', errorMessage: null });
  server.foreign('r1', { payload: { n: 3 } });
  a = await a.reload();
  a.sync.prepareQueue();
  await a.sync.pullFromServer();
  assert.equal(a.DB.find('contacts', 'r1').n, 3);
  a.DB.update('contacts', 'r1', { n: 4 });
  await a.sync.syncNow();
  assert.equal(a.open().length, 0);
  assert.equal(server.rows.get('r1').payload.n, 4);
});

test('correcting a refused record also works when a status step already waits behind it', async () => {
  const server = new Server(), a = await device(server);
  const p = a.DB.insert('permitsToWork', { title: 'P', status: 'DRAFT', bad: true });
  a.DB.update('permitsToWork', p.id, { status: 'ISSUED', issuedBy: 'me' });
  await a.sync.syncNow();
  assert.equal(a.open()[0].errorMessage, 'INVALID_RECORD');
  a.DB.update('permitsToWork', p.id, { bad: null });
  await a.sync.syncNow();
  assert.equal(a.open().length, 0);
  const sent = server.log.filter(i => i.entity_id === p.id).map(i => [i.data.status, i.data.payload.issuedBy ?? null]);
  assert.deepEqual(sent, [['DRAFT', null], ['ISSUED', 'me'], ['ISSUED', 'me']], 'the draft goes first and without what issuing added');

  // Everything offline: the correction was queued before the refusal was known.
  const o = a.DB.insert('permitsToWork', { title: 'O', status: 'DRAFT', bad: true });
  a.DB.update('permitsToWork', o.id, { status: 'ISSUED', issuedBy: 'me' });
  a.DB.update('permitsToWork', o.id, { bad: null, location: 'Bay 1' });
  await a.sync.syncNow();
  assert.equal(a.open()[0].errorMessage, 'INVALID_RECORD');
  a.DB.update('permitsToWork', o.id, { title: 'O' });
  await a.sync.syncNow();
  assert.equal(a.open().length, 0);
  assert.deepEqual(server.log.filter(i => i.entity_id === o.id).map(i => [i.data.status, i.data.payload.issuedBy ?? null, i.data.payload.location])[0], ['DRAFT', null, 'Bay 1']);

  // Correction and step in one save.
  const q = a.DB.insert('permitsToWork', { title: 'Q', status: 'DRAFT', bad: true });
  await a.sync.syncNow();
  a.DB.update('permitsToWork', q.id, { status: 'ISSUED', issuedBy: 'me', bad: null });
  await a.sync.syncNow();
  assert.equal(a.open().length, 0);
  assert.deepEqual(server.log.filter(i => i.entity_id === q.id).map(i => [i.data.status, i.data.payload.issuedBy ?? null]), [['DRAFT', null], ['ISSUED', 'me']]);
});

test('a field that is undone or cleared is also cleared on the server', async () => {
  const server = new Server(), a = await device(server);
  const r = a.DB.insert('contacts', { name: 'N', note: 'x' });
  await a.sync.syncNow();
  a.DB.update('contacts', r.id, { remark: 'by mistake' });
  await a.sync.syncNow();
  a.DB.undoLast();
  await a.sync.syncNow();
  assert.equal(server.rows.get(r.id).payload.remark, null);
  assert.equal(a.DB.find('contacts', r.id).remark ?? null, null);
  a.DB.update('contacts', r.id, { note: undefined });
  await a.sync.syncNow();
  assert.equal(server.rows.get(r.id).payload.note, null);
});

test('a record is not replaced underneath an open form', async () => {
  const server = new Server(), a = await device(server);
  let hidden = true;
  a.context.document.getElementById = id => id === 'modal-overlay' ? { classList: { contains: () => hidden } } : null;
  const rows = ['edited', 'deleted'].map(name => a.DB.insert('contacts', { name, phone: '1' }));
  await a.sync.syncNow();
  hidden = false;
  server.foreign(rows[0].id, { payload: { phone: 'theirs' } });
  server.foreign(rows[1].id, {}, 'delete');
  server.foreign('new', { type: 'contacts', payload: {} });
  await a.sync.refresh();
  assert(a.DB.find('contacts', 'new'), 'other records still arrive');
  for (const { id } of rows) assert(a.DB.update('contacts', id, { name: 'mine', phone: '1' }), 'the form can still be saved');
  hidden = true;
  await a.sync.syncNow();
  assert.equal(server.rows.get(rows[0].id).payload.phone, 'theirs');
  assert.deepEqual(a.open().map(q => q.errorMessage), ['conflict', 'OUT_OF_SCOPE']);
  // Closed without saving: the next refresh brings the change.
  const other = a.DB.find('contacts', 'new');
  hidden = false;
  server.foreign('new', { payload: { phone: '2' } });
  await a.sync.refresh();
  assert.equal(a.DB.find('contacts', 'new').serverVersion, other.serverVersion);
  hidden = true;
  await a.sync.refresh();
  assert.equal(a.DB.find('contacts', 'new').phone, '2');
});

test('photos: Keep mine still shows what the server merged in', async () => {
  const server = new Server(), attachments = fakeAttachments(server), a = await device(server, { attachments });
  const r = a.DB.insert('receiptInspections', { photos: [photo('A')], notes: 'a' });
  await a.sync.syncNow();
  server.foreign(r.id, { payload: { remarks: 'theirs' } });
  a.DB.update('receiptInspections', r.id, { notes: 'mine' });
  await a.sync.syncNow();
  await a.sync.keepMine(a.open()[0].id);
  await a.sync.pullFromServer();
  const local = a.DB.find('receiptInspections', r.id);
  assert.deepEqual([local.notes, local.remarks, plain(local.photos)], ['mine', 'theirs', [photo('A')]]);
});

test('api.js: nothing is repeated or stored for another account whose session replaced ours', async () => {
  let cookie = 'A', server = null, handled = [];
  const DB = { accountToken: () => 1, accountReady: () => !server || server === 'A', _setServerAccount(user) { server = user?.id; },
    assertAccount() { if (!DB.accountReady()) throw Object.assign(new Error('x'), { code: 'ACCOUNT_CHANGED' }); } };
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, arrayBuffer: async () => new ArrayBuffer(0) });
  const start = () => {
    const context = createContext({ location: { hostname: 'localhost' }, localStorage: { getItem: () => null }, AbortSignal, URLSearchParams, FormData, Blob, DB,
      fetch: async (url, { headers }) => {
        if (url.endsWith('/auth/me')) return reply(200, { id: cookie[0], tenant: { id: 't' }, csrf_token: cookie });
        if ((headers['X-CSRF-Token'] ?? cookie) !== cookie) return reply(403, { detail: { code: 'CSRF_REQUIRED', message: 'x' } });
        handled.push(cookie);
        return reply(200, { results: [], items: [], id: 'f' });
      } });
    runInContext(load('./js/api.js') + ';globalThis.api = TFSPApi;', context);
    return context.api;
  };
  const calls = { push: api => api.push([]), pull: api => api.pull(0), initAttachment: api => api.initAttachment({}),
    uploadAttachment: api => api.uploadAttachment('f', new Blob([]), 'f'), listAttachments: api => api.listAttachments('o', 'i'), downloadAttachment: api => api.downloadAttachment('f') };
  for (const [name, call] of Object.entries(calls)) {
    for (const reloaded of [false, true]) {
      cookie = 'A'; server = null;
      const api = start();
      if (!reloaded) await call(api);
      handled = [];
      cookie = 'B';                                     // for example signed in through the account portal
      await assert.rejects(call(api), { code: 'ACCOUNT_CHANGED' }, name);
      assert.deepEqual(handled, [], name);
      cookie = 'A2'; server = null;                     // the same person signed in again
      await call(api);
      assert.deepEqual(handled, ['A2'], name);
    }
  }
});

let failures = 0;
for (const [name, run] of tests) {
  try { await run(); console.log('ok   ' + name); }
  catch (error) { failures++; console.log('FAIL ' + name + '\n' + error.stack.split('\n').slice(0, 14).join('\n')); }
}
console.log(`${tests.length - failures}/${tests.length} sync reliability tests passed`);
process.exit(failures ? 1 : 0);
