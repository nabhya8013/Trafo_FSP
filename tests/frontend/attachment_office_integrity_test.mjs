import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';
import assert from 'node:assert/strict';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const office = [
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
];
const stored = new Map();
let corrupt = false;
const api = {
  async initAttachment(p) {
    const id = p.sha256_hex;
    if (stored.has(id)) return { id, state: 'COMPLETE' };
    return { id, state: 'PENDING' };
  },
  async uploadAttachment(id, blob, filename) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    assert.equal(hash(bytes), id);
    stored.set(id, { bytes, filename, mime_type: blob.type, sha256: id, id, available: true });
    return { state: 'COMPLETE' };
  },
  async listAttachments() { return [...stored.values()]; },
  async downloadAttachment(id) { return corrupt ? new Uint8Array([0]) : stored.get(id).bytes; },
};
const context = { TFSPApi: api, crypto: webcrypto, atob, btoa, TextEncoder, Blob, console: { warn() {} } };
runInNewContext(readFileSync(new URL('./js/attachment-sync.js', new URL('../../', import.meta.url)), 'utf8'), context);
const sync = context.AttachmentSync;
for (const [mime, ext] of office) {
  const bytes = Buffer.from(`test-${ext}`);
  const url = `data:${mime};base64,${bytes.toString('base64')}`;
  const extracted = await sync.extract({ document: url, named: { filename: 'C:\\files\\report.wrong', data: url } });
  assert.equal(extracted.files.length, 1);
  assert.equal(extracted.files[0].filename, `document.${ext}`);
  const named = await sync.extract({ filename: 'C:\\files\\report.wrong', data: url });
  assert.equal(named.files[0].filename, `report.${ext}`);
  await sync.upload('photoLog', 'r1', named.files);
  const restored = await sync.hydrate('photoLog', 'r1', extracted.payload, null);
  assert.equal(restored.document, url);
  assert.equal(restored.named.data, url);
  corrupt = true;
  const damaged = await sync.hydrate('photoLog', 'r1', extracted.payload, null);
  assert.equal(damaged.document, `tfsp-attachment:sha256:${hash(bytes)}`);
  corrupt = false;
}
console.log('Office attachment integrity: PASS');
