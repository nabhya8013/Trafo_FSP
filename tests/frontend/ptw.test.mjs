import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./js/views/ptw.js', new URL('../../', import.meta.url)), 'utf8');

function setup(load) {
  const result = {};
  const ctx = {
    TFSPApi: { listPtwAssignees: load },
    Users: { all: () => [{ id: 'self', role: 'ADMIN' }], find: () => undefined },
    WorkOrders: { all: () => [], find: () => undefined },
    PermitsToWork: { all: () => [], find: () => ({ id: 'p', status: 'DRAFT', issuedToId: 'engineer' }) },
    Modal: { open: (_, html) => { result.html = html; } },
    document: { getElementById: () => ({ addEventListener() {} }) },
    toast: message => { result.error = message; },
    sealDelegatedAction: () => '',
    iconShield: () => '',
    esc: value => value, roleLabel: value => value, now: () => '2026-01-01'
  };
  runInNewContext(source, ctx);
  return { view: ctx.ViewPTW, result };
}

test('create and edit use the server directory even with only the signed-in local user', async () => {
  const { view, result } = setup(async () => ({ items: [
    { id: 'engineer', fullName: 'Engineer', role: 'MANUFACTURER_ENGINEER' }
  ] }));
  await view.openCreate(null);
  assert.match(result.html, /value="engineer"/);
  await view.openEdit('p');
  assert.match(result.html, /value="engineer" selected/);
});

test('directory failures do not open a misleading empty form', async () => {
  const { view, result } = setup(async () => { throw Error('offline'); });
  await view.openCreate(null);
  assert.equal(result.html, undefined);
  assert.match(result.error, /Could not load/);
});
