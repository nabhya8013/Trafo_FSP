/**
 * sync.js — Offline action queue viewer + sync engine
 * The action queue stores mutations made offline; sync pushes them to the server.
 *
 * Rules the engine keeps:
 *  - Every edit stays a separate full snapshot. Edits of one record go to the
 *    server strictly in order, at most ONE per record in a request. Two in one
 *    request would need a guessed version for the second, and if the first lost
 *    to somebody else's change that guess could match theirs and overwrite it.
 *  - `baseVersion` is the server version an edit was made on. It moves forward
 *    only through our own accepted edits, so a foreign change always conflicts.
 *  - The operation id is the server's idempotency key and the content is hashed
 *    with it. An unclear outcome (timeout, reload) resends the same id with the
 *    same content; a definite rejection is cached, so a new attempt has a new id.
 *  - Photos are not copied into the queue. A placeholder with a fingerprint is
 *    stored and the bytes are taken from the local record when sending.
 *  - The signed-in account can change during any await. Everything that touches
 *    the store afterwards checks its account token first; interrupted work stays
 *    queued in its own account's store.
 */

const ViewSync = globalThis.ViewSync = (() => {
  function refreshSyncBadge() {
    if (typeof _updateSyncBadge === 'function') _updateSyncBadge();
  }

  const STATUS_COLOR = { PENDING: 'badge-warning', DONE: 'badge-success', FAILED: 'badge-danger', PROCESSING: 'badge-info' };
  const MAX_QUEUE = 500;
  const BATCH_OPERATIONS = 50;              // server limit per request
  const BATCH_BYTES = 8 * 1024 * 1024;      // server limit is 10 MB
  const SERVER_ERROR_TRIES = 3;             // then a repeated HTTP 500 is shown as a failure
  const CURSOR_OVERLAP = 200;               // re-read a little: whole requests of 50 can commit out of order
  const MARKER = 'tfsp-attachment:sha256:';
  const LOCAL_FILE = 'tfsp-local-file:';

  // Rejections of the content itself: a later, corrected snapshot can replace them.
  const CONTENT_REJECTIONS = ['INVALID_RECORD', 'INVALID_FIELD', 'INVALID_PAYLOAD', 'INVALID_OVERRIDE',
    'ENGINEERING_DATA_REJECTED', 'ENGINEERING_REVIEW_REQUIRED', 'RELEASE_GATE_BLOCKED', 'TRANSFORMER_REQUIRED',
    'PROJECT_NOT_FOUND', 'TRANSFORMER_NOT_FOUND', 'PROJECT_TRANSFORMER_MISMATCH', 'REQUEST_TOO_LARGE', 'HTTP_422'];
  const ALREADY_ON_SERVER = ['ALREADY_EXISTS', 'ID_CONFLICT', 'IDEMPOTENCY_KEY_REUSE'];
  const DELETED_ON_SERVER = ['SERVER_DELETED_CONFLICT', 'OUT_OF_SCOPE'];
  const MESSAGES = {
    conflict: 'Someone else changed this record after you opened it. Choose which version to keep.',
    SERVER_DELETED_CONFLICT: 'This record was deleted on the server, or is no longer shared with you, while you were editing it.',
    OUT_OF_SCOPE: 'This record was deleted on the server, or you no longer have access to it.',
    UNKNOWN_ENTITY: 'The server does not have this record.',
    ALREADY_EXISTS: 'The server already has this record.',
    ID_CONFLICT: 'The server already uses this record number.',
    IDEMPOTENCY_KEY_REUSE: 'An earlier version of this change already reached the server.',
    FORBIDDEN: 'Your role is not allowed to make this change.',
    NOT_OWNER: 'Only the person who created this record, or an authorized reviewer, can change it.',
    INVALID_RECORD: 'The server did not accept some values. Correct the record and save it again.',
    INVALID_FIELD: 'A name, tag, status or link is empty, too long or not text. Correct the record and save it again.',
    INVALID_PAYLOAD: 'The record could not be read by the server.',
    INVALID_OVERRIDE: 'The engineering override is not valid.',
    ENGINEERING_DATA_REJECTED: 'Engineering checks rejected this data. Correct the record and save it again.',
    ENGINEERING_REVIEW_REQUIRED: 'Engineering checks need an administrator review before this can be saved.',
    RELEASE_GATE_BLOCKED: 'The transformer data must be accepted before this record can be released.',
    TRANSFORMER_REQUIRED: 'Select a transformer before releasing this record.',
    PROJECT_NOT_FOUND: 'The project of this record is not on the server.',
    TRANSFORMER_NOT_FOUND: 'The transformer of this record is not on the server.',
    PROJECT_TRANSFORMER_MISMATCH: 'The transformer belongs to a different project.',
    FILE_UPLOAD_REQUIRED: 'This record has photos or files that cannot be uploaded by this version of the app yet.',
    FILE_TOO_LARGE: 'A photo or file is too large for the server.',
    UNSUPPORTED_FILE_TYPE: 'The server does not accept this type of file.',
    SERVER_TYPE_UNSUPPORTED: 'The server does not store this kind of record.',
    UNKNOWN_OPERATION: 'This change could not be understood.',
    NO_SERVER_ACK: 'The server did not confirm this change. Retry to send it again.',
    HTTP_422: 'The server did not accept some values. Correct the record and save it again.',
    FILE_READ_FAILED: 'A photo or file of this record could not be read.',
    INTERNAL_ERROR: 'The server had a problem with this change. Retry to send it again.',
    CRYPTO_UNAVAILABLE: 'Photos and files can only be sent when the app is opened over HTTPS.',
    RECORD_LOCKED: 'The record is approved or issued, so it can no longer be changed or deleted.',
    FILE_SIGNATURE_MISMATCH: 'A photo or file is damaged or not the type it claims to be.',
    FILES_NOT_HERE: 'The photos of this change are no longer on this device, so it was not sent.',
    UPLOAD_FAILED: 'The record is saved on the server, but a photo or file could not be uploaded.',
    REQUEST_TOO_LARGE: 'This record is too large for the server.',
    NETWORK: 'The server could not be reached. This will be sent again automatically.',
    AUTH_REQUIRED: 'Your session has expired. Sign out and sign in again to send this change.',
    INVALID_SESSION: 'Your session has expired. Sign out and sign in again to send this change.',
  };

  function onSyncPage() { return /^#\/?sync\/?$/.test(location.hash); }
  function files() { return globalThis.AttachmentSync; }
  function accountChanged(error) { return error?.code === 'ACCOUNT_CHANGED'; }
  function validVersion(v) { return Number.isInteger(v) && v > 0 ? v : null; }

  /* ── Queue row helpers ───────────────────────────────────────────── */
  function operationKind(operation) {
    return ({ INSERT: 'create', CREATE: 'create', UPDATE: 'update', DELETE: 'delete' })[String(operation).toUpperCase()] || null;
  }
  function entityId(a) { return a.payload?.id || a.payload?.entityId || a.id; }
  function recordKey(type, id) { return type + '\n' + id; }
  function patch(action, changes) {
    DB.update('actionQueue', action.id, changes);
    Object.assign(action, changes);
  }
  /* Queued edits of one record the server has not accepted, oldest first. */
  function outstanding(type, id) {
    return DB.filter('actionQueue', a => a.type === type && a.status !== 'DONE' && !a.accepted && entityId(a) === id);
  }

  function operationData(action) {
    const data = { ...(action.payload || {}) };
    delete data.serverVersion;
    if (action.type === 'projects' && data.title != null && data.name == null) data.name = data.title;
    if (action.type === 'transformers' && data.tagNumber != null && data.tag == null) data.tag = data.tagNumber;
    // Empty form fields: the server rejects '' for links and names.
    ['projectId', 'transformerId'].forEach(k => { if (data[k] === '') data[k] = null; });
    ['status', 'name', 'title', 'tag', 'tagNumber'].forEach(k => { if (data[k] === '') delete data[k]; });
    return data;
  }
  function baseVersion(action) {
    if (action.baseVersion !== undefined) return action.baseVersion;
    // Queue rows written before baseVersion existed.
    const payload = action.payload || {};
    if (validVersion(payload.serverVersion)) return payload.serverVersion;
    if (action.type !== 'documents' && validVersion(payload.version)) return payload.version;
    return null;
  }

  /* base version -> version after our own accepted edit, per record. Needed when
     a snapshot older than the last sync comes back (undo restores the old row). */
  const _own = new Map();
  let _ownToken = null;
  function ownSteps() {
    if (_ownToken !== DB.accountToken()) { _own.clear(); _ownToken = DB.accountToken(); }
    return _own;
  }
  function rememberOwn(key, from, to) {
    if (from === to) return;
    const own = ownSteps();
    if (!own.has(key)) own.set(key, new Map());
    own.get(key).set(from, to);
  }
  function advance(key, version) {
    const steps = ownSteps().get(key);
    const seen = new Set();
    while (steps?.has(version) && !seen.has(version)) { seen.add(version); version = steps.get(version); }
    return version;
  }
  /* Move this record's version from `from` to `to` for the waiting edits and the local row. */
  function moveVersion(type, id, from, to, exceptId) {
    rememberOwn(recordKey(type, id), from, to);
    outstanding(type, id).forEach(a => {
      if (a.id !== exceptId && baseVersion(a) === from) patch(a, { baseVersion: to });
    });
    const local = DB.find(type, id);
    if (local && (validVersion(local.serverVersion) || 0) < to) DB._applyServerRecord(type, { id }, to);
  }

  const { someString, hasEmbeddedFile, hasPlaceholder, hasMarker, slimPayload, restoreFiles, isDataUrl, fingerprint } = SyncPayload;

  function pruneQueue() {
    const all = DB.all('actionQueue');
    if (all.length <= MAX_QUEUE) return;
    all.filter(a => a.status === 'DONE')
      .sort((a, b) => String(a.clientTimestamp || '').localeCompare(String(b.clientTimestamp || '')))
      .slice(0, all.length - MAX_QUEUE)
      .forEach(a => DB.delete('actionQueue', a.id));
  }

  /* ── Enqueue a mutation ──────────────────────────────────────────── */
  /* True when the server certainly does not have this record yet. */
  function isUnsentCreate(a) {
    return !!a && operationKind(a.operation) === 'create' && (a.attempted === false
      || (a.status === 'FAILED' && a.serverRejected === true && !ALREADY_ON_SERVER.includes(a.errorMessage)));
  }

  /* A snapshot whose content was refused can never be accepted. The next full
     snapshot contains the same edits plus the correction, so it takes over the
     position — unless a status step would be skipped. */
  function supersedeRejected(type, id) {
    let [head, next] = outstanding(type, id);
    while (head && next && head.status === 'FAILED' && head.serverRejected
      && CONTENT_REJECTIONS.includes(head.errorMessage)) {
      const deleting = operationKind(next.operation) === 'delete';
      if (!deleting && head.payload?.status !== next.payload?.status) return;
      patch(next, { baseVersion: baseVersion(head),
        ...(!deleting && operationKind(head.operation) === 'create' ? { operation: 'INSERT' } : {}) });
      DB.delete('actionQueue', head.id);
      [head, next] = outstanding(type, id);
    }
  }

  /* Saving a refused record again is the correction the message asks for. When a
     status step already waits behind the refused snapshot, that snapshot must still
     go first: give it, and those behind it, the values corrected since. */
  function correctRejected(type, id, queued) {
    const open = outstanding(type, id).filter(a => a.id !== queued.id);
    const head = open[0], fix = {};
    if (!head || head.status !== 'FAILED' || !head.serverRejected || !CONTENT_REJECTIONS.includes(head.errorMessage)) return;
    [...open, queued].forEach(({ payload }, i, rows) => {
      const before = rows[i - 1]?.payload;
      if (before) Object.keys(payload).forEach(k => {
        if (!['status', 'updatedAt', 'serverVersion'].includes(k) && JSON.stringify(payload[k]) !== JSON.stringify(before[k])
          && (before.status === payload.status || before[k] != null)) fix[k] = queued.payload[k] ?? null;   // not what a step itself adds
      });
    });
    if (!Object.keys(fix).length) return;
    open.filter(a => a === head || a.attempted === false).forEach(a => patch(a, { payload: { ...a.payload, ...fix } }));
    patch(head, { status: 'PENDING', operationId: uid(), attempted: false, serverRejected: false, errorMessage: null, errorDetail: null });
  }

  function enqueue(entityType, operation, payload) {
    if (RecordLocalOnly.includes(entityType)) return null;
    const kind = operationKind(operation);
    const source = (kind === 'delete' ? null : DB.find(entityType, payload?.id)) || payload;
    const id = source?.id;
    const slim = slimPayload(source);
    // JSON drops undefined and the server keeps fields that are not sent, so clear them explicitly.
    if (kind === 'update') Object.keys(slim).forEach(k => { if (slim[k] === undefined && k !== 'status') slim[k] = null; });
    const key = recordKey(entityType, id);
    const open = id ? outstanding(entityType, id) : [];
    let base = advance(key, validVersion(source?.serverVersion));

    if (kind === 'delete' && open.length
      && (isUnsentCreate(open[0]) || open[0].errorMessage === 'SERVER_DELETED_CONFLICT')) {
      // Nothing on the server to delete: drop the record's queued edits instead.
      open.forEach(a => DB.delete('actionQueue', a.id));
      refreshSyncBadge();
      return null;
    }
    const last = open.at(-1);
    if (kind === 'create' && last && operationKind(last.operation) === 'delete'
      && (last.attempted === false || (last.status === 'FAILED' && last.serverRejected))) {
      // Undo of a delete the server never applied: take the delete back.
      base = baseVersion(last);
      DB.delete('actionQueue', last.id);
      if (base && DB.find(entityType, id)) DB._applyServerRecord(entityType, { id }, base);
      if (JSON.stringify({ ...slim, serverVersion: 0 }) === JSON.stringify({ ...last.payload, serverVersion: 0 })) {
        refreshSyncBadge();
        return null;
      }
      operation = 'UPDATE';
    } else if (kind === 'update' && base && DB.find(entityType, id)?.serverVersion !== base) {
      DB._applyServerRecord(entityType, { id }, base);    // undo put an old version back
    }

    if (operationKind(operation) === 'create') base = null;
    else if (base === null) base = open.length ? baseVersion(open.at(-1)) : undefined;   // undefined: see baseVersion()
    const queued = DB.insert('actionQueue', {
      type:            entityType,
      operation,
      payload:         slim,
      ...(base !== undefined ? { baseVersion: base } : {}),
      status:          'PENDING',
      attempted:       false,
      retryCount:      0,
      clientTimestamp: new Date().toISOString(),
      errorMessage:    null,
    });
    if (id) supersedeRejected(entityType, id);
    if (id && kind === 'update') correctRejected(entityType, id, queued);
    refreshSyncBadge();
    return queued;
  }

  /* Repair rows left by a closed tab or an older version. Safe to repeat. */
  function prepareQueue() {
    DB.filter('actionQueue', a => RecordLocalOnly.includes(a.type)).forEach(a => DB.delete('actionQueue', a.id));
    // Only the tab holding the sync lock processes rows, so these are leftovers.
    // The outcome is unknown: keep the id, the server recognises a repeat.
    DB.filter('actionQueue', a => a.status === 'PROCESSING').forEach(a => patch(a, { status: 'PENDING' }));
    DB.filter('actionQueue', a => a.status === 'FAILED').forEach(a => {
      const code = String(a.errorMessage || '');
      const neverSent = (code === 'SERVER_TYPE_UNSUPPORTED' && RecordRegistry[a.type])
        || (code === 'FILE_UPLOAD_REQUIRED' && files());
      // Older versions marked network and HTTP failures FAILED with free text.
      const oldTransport = a.attempted === undefined && a.serverRejected === undefined
        && code !== 'conflict' && !/^[A-Z_]+$/.test(code);
      const id = entityId(a);
      if (a.attempted === undefined && operationKind(a.operation) === 'update') {
        const rows = DB.filter('actionQueue', b => b.type === a.type && entityId(b) === id);
        if (rows.slice(rows.findIndex(b => b.id === a.id) + 1).some(b => b.status === 'DONE')) {
          DB.delete('actionQueue', a.id);   // a newer full snapshot was already accepted
          return;
        }
      }
      if (!neverSent && !oldTransport) return;
      const changes = { status: 'PENDING', errorMessage: null };
      if (neverSent && !a.accepted) changes.attempted = false;
      if (neverSent && a.attempted === undefined) {
        const relink = (v, local) => {
          if (v === '[omitted]') return typeof local === 'string' && isDataUrl(local) ? fingerprint(local) : null;
          if (!v || typeof v !== 'object') return v;
          if (Array.isArray(v)) return v.map((x, i) => relink(x, local?.[i]));
          return Object.fromEntries(Object.keys(v).map(k => [k, relink(v[k], local?.[k])]));
        };
        changes.payload = slimPayload(relink(a.payload, DB.find(a.type, id)));
      }
      patch(a, changes);
    });
    refreshSyncBadge();
  }

  /* ── Pull ────────────────────────────────────────────────────────── */
  /* Newest state per record. Older versions in the log are never applied, so a
     screen cannot show, or an edit start from, a state that is already history. */
  async function fetchChanges(from, token) {
    const latest = new Map();
    let cursor = from, more = true, error = null;
    try {
      while (more) {
        const page = await TFSPApi.pull(cursor);
        DB.assertAccount(token);
        for (const item of page.items || []) {
          const key = item.entity_type + '\n' + item.entity_id;
          // Pages follow the log, but a project can be sent again beside its transformer.
          if (latest.get(key)?.version > item.version) continue;
          latest.delete(key);
          latest.set(key, item);
        }
        // A page can be empty (records you may not see) and still have more after it.
        more = !!page.has_more && page.next_cursor > cursor;
        if (page.next_cursor > cursor) cursor = page.next_cursor;
      }
    } catch (e) { error = e; }
    DB.assertAccount(token);
    return { latest, cursor, error };
  }

  function isoTime(value) {
    if (!value) return null;
    const text = String(value);
    const date = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(text) ? text : text + 'Z');
    return isNaN(date) ? null : date.toISOString();
  }

  function toLocalRecord(table, item, local) {
    const row = item.data || {};
    const record = { ...(row.payload || {}), id: item.entity_id, status: row.status };
    if (row.created_by) record.created_by = row.created_by;   // Auth.created() on another device
    if (table === 'projects') {
      record.name = row.name;
      record.title = record.title ?? row.name;
    } else if (table === 'transformers') {
      record.tagNumber = row.tag;
      record.projectId = row.project_id;
    } else {
      record.projectId = row.project_id;
      record.transformerId = row.transformer_id;
    }
    if (record.status === RecordUnsetStatus) delete record.status;
    // Views sort with createdAt.localeCompare, so it must always be a string.
    record.createdAt = isoTime(row.created_at) || local?.createdAt || isoTime(row.updated_at) || new Date().toISOString();
    record.updatedAt = isoTime(row.updated_at) || record.createdAt;
    return record;
  }

  const _downloads = [];
  let _downloading = null;
  /* Fetch photos after the records are on screen; a slow link must not hold up sign-in. */
  function downloadFiles() {
    _downloading = _downloading || (async () => {
      while (_downloads.length) {
        const { table, id, type, token } = _downloads.shift();
        if (!DB.accountReady(token)) continue;
        const before = DB.find(table, id);
        if (!before || !hasMarker(before) || outstanding(table, id).length) continue;
        const record = await files().hydrate(type, id, before, before);
        if (!DB.accountReady(token)) continue;
        const local = DB.find(table, id);
        if (local && local.serverVersion === before.serverVersion && local.updatedAt === before.updatedAt
          && !outstanding(table, id).length) DB._applyServerRecord(table, record, before.serverVersion);
      }
    })().catch(error => console.warn('File download failed', error)).finally(() => { _downloading = null; });
    return _downloading;
  }

  /* A record can arrive before the other device has finished uploading its photos. */
  function queueMissingFiles(token) {
    if (!files()) return;
    const queued = new Set(_downloads.map(d => recordKey(d.table, d.id)));
    Object.keys(RecordRegistry).forEach(table => DB.filter(table, row => hasMarker(row) && !queued.has(recordKey(table, row.id)))
      .forEach(({ id }) => _downloads.push({ table, id, type: RecordRegistry[table], token })));
  }

  /* A form holds the values it was opened with. If the record moved on underneath,
     saving would put those old values over somebody else's change without a conflict. */
  function formOpen() {
    const overlay = document.getElementById('modal-overlay');
    return !!overlay && !overlay.classList.contains('hidden');
  }

  /* Returns 'applied', 'skipped' (local edits waiting, or a form is open) or 'same'. */
  async function applyItem(item, token, replace) {
    if (!Object.prototype.hasOwnProperty.call(RecordRegistryReverse, item.entity_type)) {
      console.warn('Ignored unknown server record type', item.entity_type);
      return 'same';
    }
    const table = RecordRegistryReverse[item.entity_type];
    const id = item.entity_id;
    if (item.kind === 'delete') {
      // Also sent when a record leaves this user's scope. It can come back with a
      // higher version, so an older delete says nothing about the current row.
      if (!replace && DB.find(table, id)?.serverVersion > item.version) return 'same';
      const open = outstanding(table, id);
      if (operationKind(open.at(-1)?.operation) === 'delete') open.forEach(a => DB.delete('actionQueue', a.id));
      else if (open.length) {
        // A request in flight gets its own answer first; the next pull returns here.
        open.filter(a => a.status !== 'PROCESSING').forEach(a => patch(a, {
          status: 'FAILED', errorMessage: 'SERVER_DELETED_CONFLICT', serverRejected: true }));
        refreshSyncBadge();
        return 'skipped';
      }
      if (!replace && DB.find(table, id) && formOpen()) return 'skipped';
      return DB._applyServerDelete(table, id, item.version) ? 'applied' : 'same';
    }
    if (outstanding(table, id).length) return 'skipped';
    let local = DB.find(table, id);
    if (!replace && local?.serverVersion > item.version) return 'same';
    if (!replace && local && local.serverVersion !== item.version && formOpen()) return 'skipped';
    let record = toLocalRecord(table, item, local);
    if (hasMarker(record)) {
      // Hashing photos is slow, so look first whether anything beside them is new.
      if (!replace && local?.serverVersion === item.version && hasEmbeddedFile(local) && !hasMarker(local)
        && Object.keys(record).every(k => ['createdAt', 'updatedAt'].includes(k) || hasMarker(record[k])
          || JSON.stringify(record[k] ?? null) === JSON.stringify(local[k] ?? null))) return 'same';
      if (hasEmbeddedFile(local)) {
        if (!files()) return 'same';        // never trade a local photo for a reference
        record = await files().hydrate(item.entity_type, id, record, local);
        DB.assertAccount(token);
        local = DB.find(table, id);         // the user may have edited meanwhile
        if (outstanding(table, id).length) return 'skipped';
        if (!replace && local?.serverVersion > item.version) return 'same';
      }
      if (files() && hasMarker(record)) _downloads.push({ table, id, type: item.entity_type, token });
    }
    if (replace && local) DB._applyServerDelete(table, id, item.version);
    return DB._applyServerRecord(table, record, item.version) ? 'applied' : 'same';
  }

  /* Full by default (sign-in, start): also picks up records that became visible
     to this user. { full: false } continues from the last position. */
  async function pullFromServer(options) {
    if (typeof TFSPApi === 'undefined' || !TFSPApi.enabled() || !DB.accountReady()) return 0;
    try { return await pull(DB.accountToken(), options); }
    catch (error) { if (accountChanged(error)) return 0; throw error; }   // nothing went wrong; the other account pulls for itself
  }

  async function pull(token, { full = true } = {}) {
    const { latest, cursor, error } = await fetchChanges(full ? 0 : Math.max(0, (DB.syncState('cursor') || 0) - CURSOR_OVERLAP), token);
    let count = 0, resume = cursor;
    for (const item of latest.values()) {
      let outcome = 'skipped';
      try { outcome = await applyItem(item, token); }
      catch (e) {
        if (accountChanged(e)) throw e;
        console.warn('Server record could not be applied', item.entity_type, item.entity_id, e);
      }
      if (outcome === 'applied') count++;
      if (outcome === 'skipped' && Number.isInteger(item.cursor)) resume = Math.min(resume, item.cursor - 1);
    }
    DB.setSyncState('cursor', resume);
    queueMissingFiles(token);
    if (_downloads.length) downloadFiles();
    if (error) throw error;
    return count;
  }

  /* ── Push ────────────────────────────────────────────────────────── */
  function parentState(a, seen, creates) {
    if (operationKind(a.operation) === 'delete') return 'ready';
    let state = 'ready';
    for (const [type, id] of [['projects', a.payload?.projectId], ['transformers', a.payload?.transformerId]]) {
      if (!id || type === a.type) continue;
      const parent = seen.get(recordKey(type, id));
      const later = !parent && creates.get(recordKey(type, id));     // corrected and queued again after its children
      if (later) { if (later.status === 'FAILED') return 'blocked'; state = 'waiting'; }
      if (!parent) continue;
      if (parent.create && parent.blocked) return 'blocked';
      if (parent.create || (parent.live && !parent.blocked)) state = 'waiting';
    }
    return state;
  }

  /* The next edits that may go now, in queue order: the oldest open edit of each
     record, once the project/transformer edits queued before it are through. */
  function nextBatch(attempted, waiting) {
    const seen = new Map();
    const batch = [];
    const open = DB.filter('actionQueue', x => x.status !== 'DONE' && !x.accepted);
    const creates = new Map(open.filter(a => operationKind(a.operation) === 'create').map(a => [recordKey(a.type, entityId(a)), a]));
    for (const a of open) {
      const key = recordKey(a.type, entityId(a));
      const rec = seen.get(key) || { first: true, blocked: false, create: false, live: false };
      seen.set(key, rec);
      const parents = parentState(a, seen, creates);
      const send = rec.first && a.status === 'PENDING' && !attempted.has(a.id) && parents === 'ready'
        && batch.length < BATCH_OPERATIONS;
      if (a.status === 'FAILED' || parents === 'blocked') rec.blocked = true;
      if (send) batch.push(a);
      else {
        if (a.status === 'PENDING' && rec.blocked) waiting?.set(a.id, rec.first ? 'parent' : 'earlier');
        if (operationKind(a.operation) === 'create') rec.create = true;
        rec.live = true;
      }
      rec.first = false;
    }
    return batch;
  }

  function byteLength(value) {
    const text = JSON.stringify(value);
    return typeof TextEncoder === 'function' ? new TextEncoder().encode(text).length : text.length * 3;
  }

  function fail(ctx, a, code, extra) {
    patch(a, { status: 'FAILED', retryCount: (a.retryCount || 0) + 1, errorMessage: code, errorDetail: null, ...extra });
    ctx.failed++;
    ctx.report(a);
  }

  /* Build the wire operations; stops at the size limit and leaves the rest for the next request. */
  async function buildOperations(ctx, batch) {
    const rows = [];
    let bytes = 0;
    for (const a of batch) {
      if (!RecordRegistry[a.type] || !operationKind(a.operation)) {
        ctx.attempted.add(a.id);
        fail(ctx, a, RecordRegistry[a.type] ? 'UNKNOWN_OPERATION' : 'SERVER_TYPE_UNSUPPORTED');
        continue;
      }
      if (hasPlaceholder(a.payload)) {
        const local = operationKind(a.operation) === 'delete' ? null : DB.find(a.type, entityId(a));
        if (!local && !outstanding(a.type, entityId(a)).some(x => operationKind(x.operation) === 'delete')) {
          // Sending now would erase the photos on the server.
          ctx.attempted.add(a.id);
          fail(ctx, a, 'FILES_NOT_HERE', { serverRejected: true });
          continue;
        }
        if (local && !files()) { ctx.attempted.add(a.id); fail(ctx, a, 'FILE_UPLOAD_REQUIRED'); continue; }
        try {
          const payload = restoreFiles(a.payload, local);
          const extracted = hasEmbeddedFile(payload) ? await files().extract(payload) : { payload, files: [] };
          DB.assertAccount(ctx.token);
          ctx.files.set(a.id, extracted.files);
          patch(a, { payload: extracted.payload });   // fixed from here on, so a resend is identical
          ctx.flush = true;
        } catch (e) {
          if (accountChanged(e)) throw e;
          DB.assertAccount(ctx.token);
          ctx.attempted.add(a.id);
          fail(ctx, a, e.code || 'FILE_READ_FAILED', { errorDetail: e.message || null });
          continue;
        }
      }
      const op = {
        // The device id is part of the idempotency key. Rows from older versions were sent as 'browser'.
        operation_id: a.operationId || a.id, device_id: a.deviceId || (a.attempted === undefined ? 'browser' : DB.deviceId()),
        entity_type: RecordRegistry[a.type], entity_id: entityId(a),
        kind: operationKind(a.operation), base_version: baseVersion(a), data: operationData(a),
      };
      const size = byteLength(op);
      if (rows.length && bytes + size > BATCH_BYTES) break;
      bytes += size;
      rows.push({ a, op });
    }
    return rows;
  }

  function errorDetail(details) {
    if (!details || typeof details !== 'object') return null;
    const lines = Array.isArray(details.findings)
      ? details.findings.map(f => f.message)
      : Object.entries(details).filter(([, v]) => typeof v === 'string').map(([k, v]) => k === 'schema' ? v : `${k}: ${v}`);
    return lines.filter(Boolean).join(' ').slice(0, 500) || null;
  }

  /* Names of my fields that differ from the server's current row. */
  function differences(op, current) {
    const theirs = { ...(current.payload || {}),
      status: current.status === RecordUnsetStatus ? null : current.status, name: current.name, tag: current.tag,
      projectId: current.project_id, transformerId: current.transformer_id };
    const ignore = ['id', 'createdAt', 'updatedAt', 'version', 'serverVersion',
      ...({ project: ['name'], transformer: ['tag'] }[op.entity_type] || [])];   // copies of title / tagNumber
    const plain = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
    return Object.keys(op.data).filter(k => !(ignore.includes(k) && (k !== 'version' || op.entity_type !== 'documents'))
      && plain(op.data[k] ?? null) !== plain(theirs[k] ?? null));
  }

  function settle(ctx, a, op, version) {
    const type = a.type, id = entityId(a), from = baseVersion(a);
    const upload = op.kind !== 'delete' && hasMarker(a.payload);
    patch(a, { status: upload ? 'PENDING' : 'DONE', accepted: true, errorMessage: null, errorDetail: null, serverRejected: false });
    if (op.kind === 'delete') rememberOwn(recordKey(type, id), from, version);
    else moveVersion(type, id, from, version, a.id);
    ctx.accepted++;
    ctx.serverErrors = 0;
    if (!upload) { ctx.processed++; ctx.report(a); }
  }

  function parentCreateWaiting(a) {
    return [['projects', a.payload?.projectId], ['transformers', a.payload?.transformerId]].some(([type, id]) =>
      id && outstanding(type, id).some(p => operationKind(p.operation) === 'create'));
  }

  function handleResult(ctx, a, op, r) {
    const code = r?.error?.code || r?.status || 'NO_SERVER_ACK';
    if (r?.status === 'accepted' || (op.kind === 'delete' && code === 'UNKNOWN_ENTITY')) {   // already gone
      settle(ctx, a, op, validVersion(r.server_version) || (op.kind === 'create' ? 1 : (op.base_version || 0) + 1));
    } else if (r?.status === 'conflict') {
      const fields = r.current ? differences(op, r.current) : [];
      // The server already holds exactly this content, so there is nothing to decide.
      if (r.current && op.kind === 'update' && !fields.length && !r.current.deleted_at) settle(ctx, a, op, r.current.version);
      else fail(ctx, a, 'conflict', { serverRejected: true, conflictVersion: r.current?.version ?? null,
        conflictFields: fields.slice(0, 8), conflictAt: r.current?.updated_at || null });
    } else if (['PROJECT_NOT_FOUND', 'TRANSFORMER_NOT_FOUND'].includes(code) && parentCreateWaiting(a)) {
      // Not this record's fault: it goes again, as a new operation, after its parent.
      patch(a, { status: 'PENDING', attempted: false, operationId: uid(), errorMessage: null, errorDetail: null });
    } else {
      fail(ctx, a, code, { serverRejected: r?.status === 'rejected', errorDetail: errorDetail(r?.error?.details) });
      supersedeRejected(a.type, entityId(a));
    }
  }

  async function pushRows(ctx, rows) {
    // Reading files and earlier requests take time: skip edits that were dropped or
    // re-based meanwhile. If still queued they are picked again with their new state.
    rows = rows.filter(({ a, op }) => DB.filter('actionQueue', q => q.id === a.id && q.status === 'PENDING'
      && (q.operationId || q.id) === op.operation_id && baseVersion(q) === op.base_version).length);
    if (!rows.length) return;
    rows.forEach(({ a, op }) => { ctx.attempted.add(a.id); patch(a, { status: 'PROCESSING', attempted: true, deviceId: op.device_id }); });
    refreshSyncBadge();
    let result;
    try {
      if (ctx.flush) { ctx.flush = false; await DB.flush?.(); DB.assertAccount(ctx.token); }
      result = await TFSPApi.push(rows.map(r => r.op));
      DB.assertAccount(ctx.token);
    } catch (e) {
      if (accountChanged(e)) throw e;
      DB.assertAccount(ctx.token);
      const code = e.code || (e.status ? `HTTP_${e.status}` : 'NETWORK');
      if (e.status === 500) ctx.serverErrors++;
      const isolate = [400, 413, 422, 500].includes(e.status) && ctx.serverErrors < 8;
      if (isolate && e.status === 500 && rows.length === 1 && (rows[0].a.serverErrors || 0) + 1 < SERVER_ERROR_TRIES) {
        // Often passes by itself (a busy database, a restart): try again shortly.
        patch(rows[0].a, { status: 'PENDING', serverErrors: (rows[0].a.serverErrors || 0) + 1, errorMessage: code, errorDetail: null });
        ctx.retry = true;
        return;
      }
      if (isolate && rows.length === 1) {
        // A 500 may have happened after the save, so only that one keeps its id.
        fail(ctx, rows[0].a, code, { serverRejected: e.status !== 500, errorDetail: e.message || null });
        supersedeRejected(rows[0].a.type, entityId(rows[0].a));
        return;
      }
      // Nothing is decided about these edits: they stay queued with the same id.
      rows.forEach(({ a }) => patch(a, { status: 'PENDING',
        errorMessage: isolate ? null : code, errorDetail: isolate ? null : e.message || null }));
      if (isolate) {
        // One bad operation refuses the whole request; halve it to find the culprit.
        const half = Math.ceil(rows.length / 2);
        await pushRows(ctx, rows.slice(0, half));
        if (!ctx.stop) await pushRows(ctx, rows.slice(half));
        return;
      }
      ctx.stop = code;
      ctx.retry = isTransient(e);
      rows.forEach(({ a }) => patch(a, { retryCount: (a.retryCount || 0) + 1 }));
      return;
    }
    const responses = new Map((result?.results || []).map(r => [r.operation_id, r]));
    rows.forEach(({ a, op }) => { handleResult(ctx, a, op, responses.get(op.operation_id)); refreshSyncBadge(); });
  }

  function isTransient(e, code = e.code) {
    const status = e.status || e.cause?.status || 0;      // an upload error wraps the original one
    return !!e.network || code === 'NETWORK' || (!status && !code) || status === 408 || status === 429 || status >= 500;
  }

  /* Files of records the server accepted. Only the upload is repeated on failure. */
  async function uploadFiles(ctx) {
    for (const a of DB.filter('actionQueue', x => x.accepted && x.status === 'PENDING')) {
      const local = DB.find(a.type, entityId(a));
      try {
        let list = ctx.files.get(a.id);
        if (!list && hasEmbeddedFile(local)) {
          if (!files()) { fail(ctx, a, 'FILE_UPLOAD_REQUIRED'); continue; }
          list = (await files().extract(local)).files.filter(f => someString(a.payload, s => s === MARKER + f.sha256));
        }
        DB.assertAccount(ctx.token);
        if (list?.length) await files().upload(RecordRegistry[a.type], entityId(a), list);
        DB.assertAccount(ctx.token);
        patch(a, { status: 'DONE', errorMessage: null, errorDetail: null });
        ctx.processed++;
        ctx.report(a);
      } catch (e) {
        if (accountChanged(e)) throw e;
        DB.assertAccount(ctx.token);
        const code = e.code || (e.status ? `HTTP_${e.status}` : 'UPLOAD_FAILED');
        const signedOut = (e.status || e.cause?.status) === 401;
        if (!signedOut && !isTransient(e, code)) { fail(ctx, a, code, { serverRejected: false, errorDetail: e.message || null }); continue; }
        patch(a, { errorMessage: code, errorDetail: e.message || null, retryCount: (a.retryCount || 0) + 1 });
        ctx.stop = code;
        ctx.retry = !signedOut;
        return;
      }
    }
  }

  async function syncPass(onProgress) {
    const token = DB.accountToken();
    if (!DB.accountReady(token)) return { processed: 0, failed: 0, stop: 'ACCOUNT_CHANGED' };
    prepareQueue();
    const total = DB.filter('actionQueue', a => a.status === 'PENDING').length;
    const ctx = { processed: 0, failed: 0, accepted: 0, stop: null, retry: false, serverErrors: 0, token, attempted: new Set(), files: new Map(),
      report(a) { refreshSyncBadge(); onProgress?.({ action: a, processed: ctx.processed, total }); } };
    try {
      while (!ctx.stop) {
        const batch = nextBatch(ctx.attempted);
        if (!batch.length) break;
        const rows = await buildOperations(ctx, batch);
        if (rows.length) await pushRows(ctx, rows);
      }
      if (!ctx.stop) await uploadFiles(ctx);
      refreshSyncBadge();
      if (ctx.accepted || ctx.processed) {
        DB.setSyncState('lastSync', new Date().toISOString());
        try { await pull(token, { full: false }); }
        catch (error) { if (accountChanged(error)) throw error; console.warn('Server pull failed after accepted push', error); }
      }
      pruneQueue();
    } catch (error) {
      if (!accountChanged(error)) throw error;
      ctx.stop = 'ACCOUNT_CHANGED';
      // A sign-in that did not go through leaves this store active: put its rows back
      // in line. Otherwise they are in the parked store, which does that when it returns.
      ctx.retry = DB.accountToken() === token;
      if (ctx.retry) prepareQueue();
    }
    return ctx;
  }

  /* One sync at a time: callers in this tab share the run, other tabs hold the lock. */
  let _inflight = null, _wanted = false;
  function syncNow(onProgress) {
    if (typeof TFSPApi === 'undefined' || !TFSPApi.enabled()) return Promise.resolve({ processed: 0, failed: 0 });
    if (!DB.accountReady()) return Promise.resolve({ processed: 0, failed: 0, stopped: 'ACCOUNT_CHANGED' });
    _wanted = true;
    if (!_inflight) _inflight = drain(onProgress);
    return _inflight;
  }

  async function drain(onProgress) {
    const locks = globalThis.navigator?.locks;
    const result = { processed: 0, failed: 0 };
    let retry = false;
    try {
      // A call during a pass asks for one more. Releasing the lock takes time too, so
      // `_wanted` is read after it, in the same step that clears _inflight: a call
      // either gets another pass here or starts its own run, and is never swallowed.
      while (_wanted) {
        _wanted = false;
        const pass = locks
          ? await locks.request('tfsp-sync', { ifAvailable: true }, lock => lock ? syncPass(onProgress) : { processed: 0, failed: 0, stop: 'OTHER_TAB', retry: true })
          : await syncPass(onProgress);
        result.processed += pass.processed;
        result.failed += pass.failed;
        retry = !!pass.retry;
        if (pass.stop) result.stopped = pass.stop; else delete result.stopped;
        if (pass.stop && !(pass.stop === 'ACCOUNT_CHANGED' && DB.accountReady())) break;
      }
    } finally {
      _inflight = null;
      planRetry(retry, result.stopped);
    }
    // The queue page has no form, so it can follow a sync that ran in the background.
    if (onSyncPage() && document.getElementById('sync-queue-body')) drawPage();
    return result;
  }

  /* Nobody may be editing any more, so waiting work must not depend on the next edit. */
  let _retryTimer = null, _retries = 0;
  function planRetry(needed, reason) {
    clearTimeout(_retryTimer);
    if (!needed) { _retries = 0; return; }
    const delay = reason === 'OTHER_TAB' ? 5000 : Math.min(5 * 60 * 1000, 5000 * 3 ** _retries++);
    _retryTimer = setTimeout(() => syncNow().catch(e => console.warn('Automatic sync failed', e)), delay);
  }

  /* Background refresh: send what is waiting, then fetch what others changed.
     Never redraws the page, so a form being filled in is not disturbed. */
  async function refresh() {
    const result = await syncNow();
    if (!result.processed && !result.stopped) await pullFromServer({ full: false });
    return result;
  }

  /* ── Retry failed actions ────────────────────────────────────────── */
  function needsDecision(a) {
    return a.errorMessage === 'SERVER_DELETED_CONFLICT' || (a.errorMessage === 'conflict' && a.conflictVersion != null);
  }
  function retryFailed() {
    DB.filter('actionQueue', a => a.status === 'FAILED').forEach(a => supersedeRejected(a.type, entityId(a)));
    const failed = DB.filter('actionQueue', a => a.status === 'FAILED' && !needsDecision(a)
      && !(a.errorMessage === 'FILE_UPLOAD_REQUIRED' && !files()));
    failed.forEach(a => {
      // A definite rejection is cached by the server. A new attempt needs a
      // fresh id, while an ambiguous network failure must retain its id.
      const legacyRejection = a.serverRejected === undefined &&
        ['UNKNOWN_ENTITY', 'FORBIDDEN', 'OUT_OF_SCOPE', 'ALREADY_EXISTS', 'conflict'].includes(a.errorMessage);
      patch(a, { status: 'PENDING', errorMessage: null, errorDetail: null, serverRejected: false, serverErrors: 0,
        ...((a.serverRejected || legacyRejection) ? { operationId: uid(), attempted: false } : {}) });
    });
    refreshSyncBadge();
    return failed.length;
  }

  /* ── Resolve one rejected change ─────────────────────────────────── */
  async function serverItem(a) {
    const { latest, error } = await fetchChanges(0, DB.accountToken());
    if (error) throw error;
    return latest.get(RecordRegistry[a.type] + '\n' + entityId(a)) || null;
  }
  function failedRow(rowId) { return DB.filter('actionQueue', a => a.id === rowId && a.status === 'FAILED' && !a.accepted)[0]; }
  function canCopy(a) { return !['projects', 'transformers'].includes(a.type) && !!DB.find(a.type, entityId(a)); }

  /* Send my version on top of the server's current one. If the record changes
     again before it arrives, that is a new conflict, not a silent overwrite. */
  async function resolveMine(rowId) {
    let a = failedRow(rowId);
    if (!a) return false;
    const id = entityId(a);
    if (DELETED_ON_SERVER.includes(a.errorMessage)) {
      // The server never revives a deleted id, so the work continues as a new record.
      if (!canCopy(a)) return false;
      const { id: _id, serverVersion, ...copy } = DB.find(a.type, id);
      DB.insert(a.type, copy);                 // may refuse (step lock); then nothing is lost
      outstanding(a.type, id).forEach(x => DB.delete('actionQueue', x.id));
      DB._applyServerDelete(a.type, id);
      return true;
    }
    let version = a.errorMessage === 'conflict' ? a.conflictVersion : null, operation = a.operation;
    if (version == null) {
      const item = await serverItem(a);
      a = failedRow(rowId);
      if (!a) return false;
      if (item?.kind === 'delete') {
        patch(a, { errorMessage: 'SERVER_DELETED_CONFLICT', serverRejected: true });
        return false;
      }
      version = item ? item.version : null;
      if (operationKind(operation) !== 'delete') operation = item ? 'UPDATE' : 'INSERT';
    }
    if (version != null) moveVersion(a.type, id, baseVersion(a), version, a.id);
    patch(a, { status: 'PENDING', operation, baseVersion: version, operationId: uid(), attempted: false,
      serverRejected: false, errorMessage: null, errorDetail: null });
    refreshSyncBadge();
    return true;
  }

  /* Drop my waiting edits of this record and show what the server has. */
  async function resolveServer(rowId) {
    const a = failedRow(rowId);
    if (!a) return false;
    const item = await serverItem(a);        // fails before anything is dropped
    const id = entityId(a);
    outstanding(a.type, id).forEach(x => DB.delete('actionQueue', x.id));
    ownSteps().delete(recordKey(a.type, id));
    if (item && item.kind !== 'delete') await applyItem(item, DB.accountToken(), true);
    else DB._applyServerDelete(a.type, id);
    if (_downloads.length) downloadFiles();
    refreshSyncBadge();
    return true;
  }

  /* ── Clear completed actions ─────────────────────────────────────── */
  function clearDone() {
    const done = DB.filter('actionQueue', a => a.status === 'DONE');
    done.forEach(a => DB.delete('actionQueue', a.id));
    return done.length;
  }

  /* ── Summary stats ───────────────────────────────────────────────── */
  function stats() {
    const all = DB.all('actionQueue');
    return {
      total:      all.length,
      pending:    all.filter(a => a.status === 'PENDING').length,
      done:       all.filter(a => a.status === 'DONE').length,
      failed:     all.filter(a => a.status === 'FAILED').length,
      processing: all.filter(a => a.status === 'PROCESSING').length,
    };
  }

  /* ── Render ──────────────────────────────────────────────────────── */
  function render() {
    setBreadcrumb([{ label: 'Sync Queue' }]);
    if (!_inflight) prepareQueue();
    drawPage();
  }

  function messageFor(a) {
    const code = a.errorMessage;
    if (!code) return a.accepted && a.status === 'PENDING' ? 'Saved on the server. Photos and files are still to be uploaded.' : '';
    let text = MESSAGES[code] || (/^[A-Z_0-9]+$/.test(code) ? `The server could not process this change (${code}).` : code);
    if (code === 'conflict' && a.conflictFields?.length) text += ` Different: ${a.conflictFields.join(', ')}.`;
    if (a.errorDetail && !['NETWORK', 'conflict'].includes(code) && a.errorDetail !== text) text += ` ${a.errorDetail}`;
    return text;
  }

  function actionButtons(a) {
    if (a.status !== 'FAILED' || a.accepted || (!a.serverRejected && a.errorMessage !== 'conflict')) return '';
    const deleted = DELETED_ON_SERVER.includes(a.errorMessage);
    const mine = deleted ? canCopy(a)
      : ['conflict', 'UNKNOWN_ENTITY', ...ALREADY_ON_SERVER].includes(a.errorMessage);
    return `
      ${mine ? `<button class="btn btn-outline btn-xs" data-csp-onclick="${sealDelegatedAction`ViewSync.keepMine('${a.id}')`}">${deleted ? 'Save mine as new record' : 'Keep mine'}</button>` : ''}
      <button class="btn btn-outline btn-xs" data-csp-onclick="${sealDelegatedAction`ViewSync.useServer('${a.id}')`}">Use server's</button>`;
  }

  function recordName(p) {
    const name = p && (p.title || p.name || p.tagNumber || p.projectCode || p.workOrderCode || p.documentTitle);
    return typeof name === 'string' ? name.slice(0, 60) : '';
  }

  function queueRowsHtml() {
    const queue  = DB.all('actionQueue').slice().sort((a,b) => String(b.clientTimestamp || '').localeCompare(String(a.clientTimestamp || '')));
    const waiting = new Map();
    nextBatch(new Set(), waiting);

    return queue.length === 0
      ? `<tr><td colspan="5" class="text-center text-muted csp-style-42aa6d9c6f">No queued actions</td></tr>`
      : queue.map(a => {
          const message = messageFor(a) || ({ earlier: 'Waiting for an earlier change to this record.',
            parent: 'Waiting for its project or transformer to be saved on the server.' })[waiting.get(a.id)] || '';
          return `
          <tr>
            <td><span class="badge badge-outline">${esc(a.type)}</span> ${esc(recordName(a.payload))}</td>
            <td>${esc(a.operation)}</td>
            <td><span class="badge ${STATUS_COLOR[a.status] || 'badge-outline'}">${esc(a.status)}</span></td>
            <td class="text-muted csp-style-0da13144de">${a.retryCount > 0 ? `Retried ${Number(a.retryCount)}×` : '—'}</td>
            <td class="text-muted csp-style-0da13144de">${new Date(a.clientTimestamp).toLocaleString('en-IN', {dateStyle:'short',timeStyle:'short'})}</td>
          </tr>
          ${message ? `<tr><td class="${a.status === 'FAILED' ? 'csp-style-b39f22065a' : 'text-muted csp-style-0da13144de'}" colspan="5">${esc(message)} ${actionButtons(a)}</td></tr>` : ''}
        `; }).join('');
  }

  function drawPage() {
    const s      = stats();
    const lastSync = DB.syncState('lastSync');
    const rows   = queueRowsHtml();

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Offline Sync Queue</h2>
          <p class="page-sub">${lastSync ? `Last sync: ${new Date(lastSync).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'})}` : 'Never synced'}</p>
        </div>
        <div class="csp-style-dd5596e165">
          ${s.failed > 0 ? `<button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewSync.retryFailed()`}">🔄 Retry Failed (${s.failed})</button>` : ''}
          ${s.done > 0   ? `<button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewSync.clearDone()`}">🗑 Clear Done (${s.done})</button>` : ''}
          <button class="btn btn-primary" id="sync-btn" data-csp-onclick="${sealDelegatedAction`ViewSync.triggerSync()`}" ${(_inflight || s.pending === 0) ? 'disabled' : ''}>
            ↑ Sync Now ${s.pending > 0 ? `(${s.pending})` : ''}
          </button>
        </div>
      </div>

      <div class="card csp-style-363cdaa22c">
        <h3 class="csp-style-d462248a40">Server synchronization</h3>
        <p class="text-muted">Synchronization uses your current FSP sign-in. Sign out and sign in again if your session has expired.</p>
        <div id="sync-api-status" class="text-muted csp-style-b310ca1dcf" role="status"></div>
      </div>

      <div class="stats-row csp-style-363cdaa22c">
        <div class="stat-card"><div class="stat-value">${s.total}</div><div class="stat-label">Total</div></div>
        <div class="stat-card"><div class="stat-value text-warning">${s.pending}</div><div class="stat-label">Pending</div></div>
        <div class="stat-card"><div class="stat-value">${s.processing}</div><div class="stat-label">Processing</div></div>
        <div class="stat-card"><div class="stat-value text-success">${s.done}</div><div class="stat-label">Synced</div></div>
        <div class="stat-card"><div class="stat-value text-danger">${s.failed}</div><div class="stat-label">Failed</div></div>
      </div>

      <div class="card csp-style-811b697b85">
        <table class="data-table">
          <thead>
            <tr>
              <th>Entity</th><th>Operation</th><th>Status</th><th>Retries</th><th>Timestamp</th>
            </tr>
          </thead>
          <tbody id="sync-queue-body">${rows}</tbody>
        </table>
      </div>

      <div id="sync-progress" class="hidden csp-style-2239d6d55d">
        <div class="progress-bar-wrap">
          <div id="sync-progress-bar" class="progress-bar csp-style-d2fba0f353"></div>
        </div>
        <div id="sync-progress-text" class="text-muted csp-style-d665b6a0c6"></div>
      </div>
    `);
    const status = document.getElementById('sync-api-status');
    if (status) status.textContent = TFSPApi.enabled() ? `Connected mode enabled: ${TFSPApi.url()}` : 'Offline mode: queued changes stay in this browser.';
  }

  const STOP_MESSAGES = {
    NETWORK: 'The server could not be reached. Your changes are kept and will be sent automatically.',
    ACCOUNT_CHANGED: 'Sync is paused while the signed-in account changes. Your changes are kept.',
    OTHER_TAB: 'Another tab of this app is syncing right now.',
    AUTH_REQUIRED: MESSAGES.AUTH_REQUIRED, INVALID_SESSION: MESSAGES.INVALID_SESSION,
  };

  async function triggerSync() {
    if (_inflight) return;
    const btn = document.getElementById('sync-btn');
    if (btn) btn.disabled = true;

    const prog = document.getElementById('sync-progress');
    if (prog) prog.classList.remove('hidden');

    const total = Math.max(1, stats().pending);
    let done = 0;

    let result;
    try {
      result = await syncNow(({ action }) => {
        done = Math.min(total, done + 1);
        if (!onSyncPage()) return;
        const pct = Math.round((done / total) * 100);
        const bar  = document.getElementById('sync-progress-bar');
        const txt  = document.getElementById('sync-progress-text');
        const body = document.getElementById('sync-queue-body');
        if (bar) bar.style.width = `${pct}%`;
        if (txt) txt.textContent = `Processing ${action.type} ${action.operation}… (${done}/${total})`;
        if (body) body.innerHTML = queueRowsHtml();
      });
    } catch (error) {
      console.error('Sync failed', error);
      result = { processed: 0, failed: 0, stopped: 'ERROR' };
    }

    if (result.stopped) toast(STOP_MESSAGES[result.stopped] || 'Sync stopped before all changes were sent. They are kept and will be sent again.', 'warning', 6000);
    else toast(`Sync complete: ${result.processed} processed, ${result.failed} failed`, result.failed ? 'warning' : 'success');
    if (onSyncPage()) drawPage();
  }

  async function retryFailedAction() {
    const n = retryFailed();
    toast(`${n} action(s) re-queued`, 'info');
    drawPage();
    if (n) await triggerSync();
  }

  async function decide(resolve, rowId, message) {
    let changed = false;
    try {
      changed = await resolve(rowId);
      toast(changed ? message : 'This change was already updated. Check the list again.', changed ? 'success' : 'warning');
    } catch (error) {
      toast(`Nothing was changed: ${error.message || 'the server could not be reached.'}`, 'danger', 6000);
    }
    if (onSyncPage()) drawPage();
    if (changed) await triggerSync();
  }
  function keepMine(rowId) { return decide(resolveMine, rowId, 'Your version will be sent.'); }
  function useServer(rowId) {
    const go = () => decide(resolveServer, rowId, "The server's version is now shown.");
    if (typeof Modal === 'undefined') return go();
    Modal.confirmDanger("Use server's version", 'Your unsent changes to this record on this device will be discarded.', go, "Use server's");
  }

  function clearDoneAction() {
    const n = clearDone();
    toast(`${n} completed action(s) cleared`, 'success');
    drawPage();
  }

  return { render, triggerSync, retryFailed: retryFailedAction, clearDone: clearDoneAction, enqueue, pullFromServer, syncNow,
    keepMine, useServer, refresh, prepareQueue };
})();
