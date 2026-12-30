import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';

const source = name => readFileSync(new URL(name, new URL('../../', import.meta.url)), 'utf8');
const sha = bytes => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const marker = bytes => 'tfsp-attachment:sha256:' + sha(bytes);
// Values made inside the vm have foreign prototypes, so compare them as JSON.
const same = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);

const calls = [];
let api = {};
const TFSPApi = Object.fromEntries(['initAttachment', 'uploadAttachment', 'listAttachments', 'downloadAttachment']
  .map(name => [name, async (...args) => { calls.push([name, ...args]); return api[name](...args); }]));
const context = { TFSPApi, crypto, atob, btoa, TextEncoder, Blob, TypeError, console: { warn: () => {} } };
runInNewContext(source('./js/record-registry.js') + source('./js/attachment-sync.js'), context);
const { AttachmentSync } = context;

const png = Uint8Array.from([137, 80, 78, 71, 0, 255, 200]);
const pngUrl = 'data:image/png;base64,' + Buffer.from(png).toString('base64');

// Extract: nested shapes, de-duplication, both encodings, sensible filenames.
{
  const record = { id: 'r1', count: 3, none: null, note: 'data: see sheet 3, row 2',
    photos: [{ name: 'C:\\site\\tank.png', type: 'image/png', dataUrl: pngUrl }, pngUrl],
    approval: { signature: 'data:text/plain;charset=utf-8,caf%C3%A9%20%FF' }, damaged: 'data:image/png;base64,***' };
  const before = JSON.stringify(record);
  assert.equal(AttachmentSync.hasEmbeddedFile(record), true);
  assert.equal(AttachmentSync.hasEmbeddedFile({ a: [null, 'text', { b: 1 }] }), false);
  const { payload, files } = await AttachmentSync.extract(record);
  const text = Buffer.concat([Buffer.from('café '), Buffer.from([255])]);
  same(payload, { ...record,
    photos: [{ name: 'C:\\site\\tank.png', type: 'image/png', dataUrl: marker(png) }, marker(png)],
    approval: { signature: marker(text) } });
  assert.equal(JSON.stringify(record), before, 'the source record must not change');
  same(files.map(f => [f.sha256, f.mime, f.filename]), [
    [sha(png), 'image/png', 'tank.png'], [sha(text), 'text/plain', 'approval-signature.txt']]);
  assert.deepEqual(Buffer.from(files[0].bytes), Buffer.from(png));
  same((await AttachmentSync.extract({ a: 'data:image/jpg;base64,/9j/' })).files.map(f => [f.mime, f.filename]), [['image/jpeg', 'a.jpg']]);
}

const files = [{ sha256: sha(png), mime: 'image/png', bytes: png, filename: 'tank.png' },
  { sha256: 'b'.repeat(64), mime: 'image/png', bytes: png, filename: 'second.png' }];

// Upload: server type name, and nothing is sent twice.
{
  api = { initAttachment: async p => ({ id: 'att-' + p.filename, state: p.filename === 'tank.png' ? 'COMPLETE' : 'PENDING' }),
    uploadAttachment: async () => ({ state: 'COMPLETE' }) };
  await AttachmentSync.upload('permitsToWork', 'r1', files);
  assert.deepEqual(calls.map(c => c[0]), ['initAttachment', 'initAttachment', 'uploadAttachment']);
  same(calls[0][1], { owner_type: 'permit_to_work', owner_id: 'r1', filename: 'tank.png', mime_type: 'image/png', bytes: 7, sha256_hex: sha(png) });
  assert.equal(calls[2][1], 'att-second.png');
}

// Upload errors: the code survives, the file is named, and other files still go.
{
  calls.length = 0;
  api.initAttachment = async p => {
    if (p.filename === 'tank.png') throw Object.assign(new Error('Attachment exceeds configured limit'), { code: 'FILE_TOO_LARGE' });
    return { id: 'x', state: 'PENDING' };
  };
  await assert.rejects(AttachmentSync.upload('photoLog', 'r1', files), e => e.code === 'FILE_TOO_LARGE' && e.message.includes('tank.png'));
  assert.equal(calls.filter(c => c[0] === 'uploadAttachment').length, 1);
  calls.length = 0;
  api.initAttachment = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(AttachmentSync.upload('photoLog', 'r1', files), { code: 'NETWORK' });
  assert.equal(calls.length, 1, 'stop at once when offline');
}

// Hydrate: local copy first, then download; anything unavailable keeps its marker.
{
  calls.length = 0;
  const other = Buffer.from('%PDF-other');
  const lost = 'c'.repeat(64), broken = 'd'.repeat(64), altered = 'e'.repeat(64);
  const record = { a: marker(png), b: [marker(other)], c: 'tfsp-attachment:sha256:' + lost,
    d: 'tfsp-attachment:sha256:' + broken, e: 'tfsp-attachment:sha256:' + altered, f: 'plain' };
  api.listAttachments = async () => [
    { id: 'other', sha256: sha(other), mime_type: 'application/pdf', available: true },
    { id: 'lost', sha256: lost, mime_type: 'image/png', available: false },
    { id: 'broken', sha256: broken, mime_type: 'image/png', available: true },
    { id: 'altered', sha256: altered, mime_type: 'image/png', available: true }];
  api.downloadAttachment = async id => { if (id === 'broken') throw new Error('500'); return new Uint8Array(other); };
  const result = await AttachmentSync.hydrate('permitsToWork', 'r1', record, { old: { photo: pngUrl } });
  same(result, { ...record, a: pngUrl, b: ['data:application/pdf;base64,' + other.toString('base64')] });
  same(calls.map(c => c.slice(1)), [['permit_to_work', 'r1'], ['other'], ['broken'], ['altered']]);

  calls.length = 0;
  same(await AttachmentSync.hydrate('photoLog', 'r1', { a: marker(png) }, { a: pngUrl }), { a: pngUrl });
  const plain = { a: 1 };
  assert.equal(await AttachmentSync.hydrate('photoLog', 'r1', plain, null), plain);
  assert.equal(calls.length, 0, 'no request when nothing is missing');

  api.listAttachments = async () => { throw new Error('offline'); };
  same(await AttachmentSync.hydrate('photoLog', 'r1', { a: marker(png), b: marker(other) }, { a: pngUrl }), { a: pngUrl, b: marker(other) });
}

// The API client: credentials, CSRF, no JSON content type on multipart, error codes.
{
  const requests = [];
  let respond, account = 1;
  const ctx = { location: { hostname: 'localhost' }, localStorage: { getItem: () => 'http://api.test', setItem: () => {} },
    URLSearchParams, FormData, Uint8Array,
    DB: { accountToken: () => account, _setServerAccount: () => {},
      assertAccount: token => { if (token !== account) throw Object.assign(new Error('changed'), { code: 'ACCOUNT_CHANGED' }); } },
    fetch: async (url, options) => { requests.push({ url, options }); return url.endsWith('/auth/me')
      ? Response.json({ csrf_token: 'token' }) : respond(); } };
  runInNewContext(source('./js/api.js') + '\nthis.api = TFSPApi;', ctx);
  respond = () => Response.json({ id: 'a1', state: 'COMPLETE' });
  await ctx.api.uploadAttachment('a1', new Blob([png], { type: 'image/png' }), 'tank.png');
  const { url, options } = requests.at(-1);
  assert.equal(url, 'http://api.test/api/v1/attachments/a1/upload');
  assert.equal(options.credentials, 'include');
  same(options.headers, { 'X-CSRF-Token': 'token' });
  assert.equal(options.body.get('file').name, 'tank.png');
  respond = () => Response.json({ detail: { code: 'UNSUPPORTED_FILE_TYPE', message: 'no' } }, { status: 422 });
  await assert.rejects(ctx.api.initAttachment({}), { code: 'UNSUPPORTED_FILE_TYPE', status: 422 });
  respond = () => new Response('<html>', { status: 502 });
  await assert.rejects(ctx.api.listAttachments('project', 'p'), { code: 'NETWORK' });
  respond = () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(ctx.api.downloadAttachment('a1'), { code: 'NETWORK' });
  // Somebody else signs in while a file is on its way: it must not reach their store.
  respond = () => { account++; return new Response(png); };
  await assert.rejects(ctx.api.downloadAttachment('a1'), { code: 'ACCOUNT_CHANGED' });
}
console.log('Attachment sync: PASS');
