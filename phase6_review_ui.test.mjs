import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

function setup(view, record) {
  const elements = new Map(), writes = [], stop = Symbol();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: '', dataset: {}, addEventListener() {} });
    return elements.get(id);
  };
  const ctx = {
    document: { getElementById: element },
    Auth: { currentUser: () => ({ id: 'qa' }), can: roles => roles.includes('QA_INSPECTOR'),
      canDo: () => false, wrote: () => false, created: () => false, canDelete: () => false },
    DB: { find: () => record, all: () => [], update: (...args) => { writes.push(args); throw stop; } },
    Projects: { all: () => [] }, WorkOrders: { all: () => [] }, Router: { register() {} },
    Modal: { open() {} }, sealDelegatedAction: () => '', esc: x => String(x ?? ''),
    toast: msg => { throw Error(msg); }, console,
    FormData: class { get(key) { return key === 'status' ? 'REVIEWED' : ''; } }
  };
  vm.runInNewContext(fs.readFileSync(new URL('./js/views/' + view + '.js', import.meta.url), 'utf8'), ctx);
  return { ctx, element, writes, stop };
}

test('QA records a document review as the signed-in user', async () => {
  const record = { id: 'doc', docCode: 'D1', status: 'UNDER_REVIEW', preparedById: 'author' };
  const { ctx, element, writes, stop } = setup('documents', record);
  element('doc-f-title').value = 'Procedure';
  element('doc-f-status').value = 'UNDER_REVIEW';
  ctx.ViewDocuments.openEditModal(record.id);
  element('doc-f-status').value = 'REVIEWED';
  try { await ctx.ViewDocuments.updateDocument(record.id); } catch (error) { if (error !== stop) throw error; }
  assert.equal(writes[0][2].status, 'REVIEWED');
  assert.equal(writes[0][2].reviewedById, 'qa');
});

test('QA records a protection review as the signed-in user', () => {
  const record = { id: 'reg', status: 'PENDING REVIEW', preparedById: 'author' };
  const { ctx, writes, stop } = setup('protectionsettings', record);
  try { ctx.ViewProtectionSettings.submitApproval({ preventDefault() {}, target: {} }, record.id); }
  catch (error) { if (error !== stop) throw error; }
  assert.equal(writes[0][2].status, 'REVIEWED');
  assert.equal(writes[0][2].reviewedById, 'qa');
});
