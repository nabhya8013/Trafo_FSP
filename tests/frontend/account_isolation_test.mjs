// Each account's data on a shared device: parking, crash safety, failure, scope and import.
// Runs in a real browser against real localStorage and IndexedDB; needs no backend.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let playwright;
for (const path of ['playwright-core', process.env.PLAYWRIGHT_MODULE, 'D:/Trafo_Insights/node_modules/playwright-core'].filter(Boolean)) {
  try { playwright = require(path); break; } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
assert(playwright, 'Install playwright-core or set PLAYWRIGHT_MODULE');
const executablePath = [process.env.CHROME_BIN, process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  playwright.chromium.executablePath()].find(p => p && existsSync(p));
assert(executablePath, 'Set CHROME_BIN');
const root = resolve('.');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await playwright.chromium.launch({ executablePath, headless: true });

const A = { id: 'user-a', email: 'a@example.com', display_name: 'A', tenant: { id: 't1' }, role: 'SERVICE_MANAGER', extra_roles: [] };
const B = { ...A, id: 'user-b', email: 'b@example.com', display_name: 'B' };
const ADMIN = { ...A, id: 'user-admin', email: 'admin@example.com', display_name: 'Admin', role: 'ADMIN' };
const FOREIGN = { ...ADMIN, id: 'user-x', email: 'x@example.com', tenant: { id: 't2' } };

const failures = [];
async function check(name, fn) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  try {
    const open = async () => { const page = await context.newPage(); await page.goto(base); await page.evaluate(() => DB.ready()); return page; };
    await fn(await open(), open);
    console.log('ok   ' + name);
  } catch (error) { failures.push(name); console.error('FAIL ' + name + '\n' + error.stack); }
  finally { await context.close(); }
}
const reload = async page => { await page.reload(); await page.evaluate(() => DB.ready()); };
const use = (page, user) => page.evaluate(u => DB._useLiveUser(u).then(row => row.id, e => 'refused: ' + e.code), user);
const add = (page, id, extra = {}) => page.evaluate(async ([id, extra]) => {
  DB.insert('projects', { id, title: id, ...extra });
  await DB.flush();
}, [id, extra]);
const state = page => page.evaluate(async () => {
  await DB.flush();
  return { owner: getStore()._owner?.userId ?? null, projects: DB.all('projects').map(p => p.id),
    queue: DB.all('actionQueue').map(a => `${a.payload.id}:${a.status}`), undo: DB.undoCount() };
});
const parked = page => page.evaluate(() => ParkedStores.list());
const idb = `(() => { const real = IDBObjectStore.prototype.put; let n = 0;
  window.failPutsFrom = first => { IDBObjectStore.prototype.put = function (...a) {
    if (++n >= first) throw new DOMException('full', 'QuotaExceededError'); return real.apply(this, a); }; };
  window.healPuts = () => { IDBObjectStore.prototype.put = real; n = 0; }; })()`;

try {
  for (const backend of ['ls', 'idb']) {
    await check(`${backend}: data, queue and undo stay with their account`, async page => {
      if (backend === 'idb') {
        await page.evaluate(() => { getStore(); return _switchToIDB(JSON.stringify(_storeCache)); });
        assert.equal(await page.evaluate(() => DB.backend()), 'idb');
      }
      assert.equal(await use(page, A), 'user-a');
      await add(page, 'project-a');
      await page.evaluate(() => { localStorage.setItem('tfsp_last_sync', 'A-sync'); localStorage.setItem('tfsp_recent_searches', '["A"]');
        sessionStorage.setItem('tfsp_draft_x', 'A-draft'); DB.setSyncState('cursor', 7); });
      const token = await page.evaluate(() => DB.accountToken());
      assert.equal(await use(page, B), 'user-b');
      assert.deepEqual(await state(page), { owner: 'user-b', projects: [], queue: [], undo: 0 });
      assert.deepEqual(await page.evaluate(() => [localStorage.getItem('tfsp_last_sync'), localStorage.getItem('tfsp_recent_searches'),
        sessionStorage.getItem('tfsp_draft_x'), DB.syncState('cursor')]), [null, null, null, null]);
      assert.equal(await page.evaluate(t => { try { DB.assertAccount(t); return 'no error'; } catch (e) { return e.code; } }, token), 'ACCOUNT_CHANGED');
      assert(!(await page.evaluate(() => localStorage.getItem('tfsp_v2') || '')).includes('project-a'));
      const kept = await parked(page);
      assert.deepEqual(kept.map(p => [p.userId, p.records, p.unsent]), [['user-a', 1, 1]]);
      assert(!JSON.stringify(kept).includes('project-a'), 'the list must not carry contents');
      assert.deepEqual(await page.evaluate(() => ParkedStores.notices()),
        ['Unsent changes from another account are kept on this device and will upload when they sign in.']);
      await add(page, 'project-b');
      await reload(page);
      assert.deepEqual((await state(page)).projects, ['project-b']);
      await use(page, A);
      const back = await state(page);
      assert.deepEqual(back.projects, ['project-a']);
      assert.equal(back.queue.length, 1);
      assert(back.queue[0].startsWith('project-a:'));
      assert.deepEqual(await page.evaluate(() => [localStorage.getItem('tfsp_last_sync'), sessionStorage.getItem('tfsp_draft_x'), DB.syncState('cursor')]),
        ['A-sync', 'A-draft', 7]);
      assert.deepEqual((await parked(page)).map(p => p.userId), ['user-b']);
      // Signing in again as the same person changes nothing.
      await use(page, A);
      assert.deepEqual((await state(page)).projects, ['project-a']);
    });

    // Every IndexedDB write of the change fails in turn; then the page is reloaded.
    await check(`${backend}: a change cut off at any step loses and mixes nothing`, async page => {
      if (backend === 'idb') await page.evaluate(() => { getStore(); return _switchToIDB(JSON.stringify(_storeCache)); });
      await use(page, B); await add(page, 'project-b');
      await use(page, A); await add(page, 'project-a');
      let refused = 0;
      for (let step = 1; step <= 4; step++) {
        await page.evaluate(idb);
        await page.evaluate(n => failPutsFrom(n), step);
        const result = await use(page, B);
        await reload(page);
        const now = await state(page);
        if (result === 'user-b') assert.deepEqual([now.owner, now.projects], ['user-b', ['project-b']]);
        else { refused++; assert.equal(result, 'refused: PARK_FAILED'); assert.deepEqual([now.owner, now.projects], ['user-a', ['project-a']]); }
        await use(page, B);
        assert.deepEqual((await state(page)).projects, ['project-b']);
        await use(page, A);
        const back = await state(page);
        assert.deepEqual(back.projects, ['project-a']);
        assert.equal(back.queue.length, 1);
      }
      assert(refused >= 1);
    });
  }

  for (const backend of ['ls', 'idb']) {
    await check(`${backend}: closing the page in the middle of a change is safe`, async page => {
      if (backend === 'idb') await page.evaluate(() => { getStore(); return _switchToIDB(JSON.stringify(_storeCache)); });
      await use(page, B); await add(page, 'project-b');
      await use(page, A); await add(page, 'project-a');
      const seen = new Set();
      let step = 0;
      for (let cut = true; cut;) {
        step++;
        // From the step-th IndexedDB transaction on, nothing is written and nothing answers: the page is gone.
        const loaded = page.waitForEvent('load');
        await page.evaluate(([user, n]) => {
          const real = IDBDatabase.prototype.transaction;
          let count = 0;
          IDBDatabase.prototype.transaction = function (...args) {
            if (++count < n) return real.apply(this, args);
            if (count === n) { sessionStorage.setItem('cut', '1'); location.reload(); }
            return { objectStore: () => new Proxy({}, { get: () => () => ({}) }), abort() {} };
          };
          DB._useLiveUser(user).then(() => location.reload(), () => location.reload());
        }, [B, step]).catch(() => {});
        await loaded;
        await page.evaluate(() => DB.ready());
        cut = await page.evaluate(() => { const was = !!sessionStorage.getItem('cut'); sessionStorage.removeItem('cut'); return was; });
        const now = await state(page);
        seen.add(now.owner);
        assert.deepEqual(now.projects, [now.owner === 'user-b' ? 'project-b' : 'project-a']);
        await use(page, B);
        assert.deepEqual((await state(page)).projects, ['project-b']);
        await use(page, A);
        const back = await state(page);
        assert.deepEqual([back.projects, back.queue.length], [['project-a'], 1]);
      }
      assert(step > 4, `only ${step} steps were cut`);
      assert.deepEqual([...seen].sort(), ['user-a', 'user-b']);
    });
  }

  await check('sign-in is refused when the current data cannot be stored', async page => {
    await use(page, A); await add(page, 'project-a');
    await page.addInitScript(() => { IDBFactory.prototype.open = () => { throw new DOMException('denied', 'SecurityError'); }; });
    await reload(page);
    await state(page);
    const before = await page.evaluate(async () => { await DB.flush(); return localStorage.getItem('tfsp_v2'); });
    assert.equal(await use(page, B), 'refused: PARK_FAILED');
    assert.equal(await page.evaluate(() => localStorage.getItem('tfsp_v2')), before);
    assert.deepEqual((await state(page)).projects, ['project-a']);
  });

  await check('a new device without IndexedDB can still be used', async page => {
    await page.addInitScript(() => { IDBFactory.prototype.open = () => { throw new DOMException('denied', 'SecurityError'); }; });
    await reload(page);
    assert.equal(await use(page, A), 'user-a');
    assert.deepEqual((await state(page)).projects, []);
  });

  await check('another tab cannot write its account into the new store', async (page, open) => {
    await use(page, A); await add(page, 'project-a');
    const other = await open();
    // The first tab goes on working after the second one was opened.
    await add(page, 'project-a2');
    await page.evaluate(() => { window.marker = true; DB.insert('projects', { id: 'late-a', title: 'late' }); });
    assert.equal(await use(other, B), 'user-b');
    await page.waitForFunction(() => !window.marker && typeof DB !== 'undefined');   // the first tab reloaded itself
    await page.evaluate(() => DB.ready());
    assert.deepEqual([(await state(page)).owner, (await state(page)).projects], ['user-b', []]);
    await use(other, A);
    assert.deepEqual((await state(other)).projects.sort(), ['late-a', 'project-a', 'project-a2']);
  });

  await check('narrower access hides rows but keeps unsent work', async page => {
    const rep = { ...A, role: 'CUSTOMER_REP', assigned_transformer_id: 'tx-1' };
    await use(page, rep);
    await page.evaluate(async () => {
      DB._applyServerRecord('transformers', { id: 'tx-1', tagNumber: 'T1' }, 1);
      DB.insert('complaints', { id: 'mine', transformerId: 'tx-1' });
      await DB.flush();
    });
    assert.equal(await page.evaluate(() => Users.find('user-a').assignedTransformerId), 'tx-1');
    await use(page, rep);
    assert.equal(await page.evaluate(() => DB.all('transformers').length), 1, 'same access keeps the store');
    await use(page, { ...rep, assigned_transformer_id: 'tx-2' });
    assert.deepEqual(await page.evaluate(() => [DB.all('transformers').length, DB.all('complaints').map(r => r.id), DB.all('actionQueue').map(a => a.payload.id)]),
      [0, ['mine'], ['mine']]);
    const kept = await parked(page);
    assert.deepEqual(kept.map(p => [p.archived, p.records, p.unsent]), [[true, 2, 0]]);
    assert.deepEqual(await page.evaluate(() => ParkedStores.notices()), []);
    // Another organization is another account: nothing travels, nothing is lost.
    await use(page, { ...rep, tenant: { id: 't2' }, assigned_transformer_id: null });
    assert.deepEqual((await state(page)).queue, []);
    assert((await parked(page)).some(p => p.tenantId === 't1' && p.unsent === 1));
  });

  await check('earlier offline data survives the first live sign-in and can be imported', async page => {
    await page.evaluate(async () => {
      const demo = DB.all('projects')[0], tx = DB.all('transformers')[0];
      window.demoIds = [demo.id, tx.id];
      DB.insert('projects', { id: 'own-project', title: 'Own <img src=x onerror=alert(1)>', managerId: DB.all('users')[0].id });
      DB.insert('transformers', { id: 'own-tx', tagNumber: 'OWN', projectId: 'own-project' });
      DB.insert('dgaReadings', { id: 'on-own', transformerId: 'own-tx' });
      DB.insert('dgaReadings', { id: 'on-demo', transformerId: tx.id });
      DB.update('projects', demo.id, { title: 'Edited demo' });
      DB.update('users', DB.all('users')[0].id, { email: 'admin@example.com' });
      await DB.flush();
    });
    await use(page, B);
    assert.deepEqual((await state(page)).projects, []);
    assert.match((await page.evaluate(() => ParkedStores.notices())).join(), /before live sign-in/);
    assert.match(await page.evaluate(() => ParkedStores.copy('tfsp_parked:pre-live').then(() => 'read', e => e.message)), /organization/);
    await use(page, ADMIN);
    const [entry] = (await parked(page)).filter(p => p.kind === 'pre-live');
    assert.equal(entry.entered, 5);
    const copy = await page.evaluate(k => ParkedStores.copy(k), entry.key);
    assert(copy.users.length && !JSON.stringify(copy).includes('passwordHash') && !JSON.stringify(copy).includes('admin123'));
    await page.evaluate(u => { sessionStorage.setItem('tfsp_session', JSON.stringify({ userId: u, live: true, loginAt: now(), lastActiveAt: now() }));
      ViewSync.syncNow = async () => ({ processed: 0, failed: 0 }); location.hash = '#/adminpanel'; Router.dispatch(); }, ADMIN.id);
    await page.getByRole('button', { name: 'Data Management' }).click();
    await page.getByRole('button', { name: 'Import into my account' }).click();
    const dialog = page.locator('#modal-box');
    await dialog.getByText('Own <img src=x onerror=alert(1)>').waitFor();
    assert.equal(await dialog.locator('img').count(), 0);
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await page.getByText('3 record(s) imported').waitFor();
    const after = await page.evaluate(() => ({ projects: DB.all('projects').map(p => [p.id, p.managerId]), tx: DB.all('transformers').map(t => t.id),
      dga: DB.all('dgaReadings').map(r => r.id), queue: DB.all('actionQueue').map(a => [a.type, a.payload.id, a.operation]) }));
    assert.deepEqual(after, { projects: [['own-project', 'user-admin']], tx: ['own-tx'], dga: ['on-own'],
      queue: [['projects', 'own-project', 'INSERT'], ['transformers', 'own-tx', 'INSERT'], ['dgaReadings', 'on-own', 'INSERT']] });
    assert.equal((await page.evaluate(k => ParkedStores.importPreLive(k), entry.key)).imported, 0, 'a second import adds nothing');
    // Factory reset clears this account only; deleting kept data is a separate step.
    await page.evaluate(() => DB._wipe());
    assert((await parked(page)).some(p => p.kind === 'pre-live'));
    await use(page, ADMIN);
    await page.evaluate(k => ParkedStores.remove(k), entry.key);
    assert(!(await parked(page)).some(p => p.kind === 'pre-live'));
  });

  await check('an administrator of another organization cannot read kept data', async page => {
    await use(page, A); await add(page, 'project-a');
    await page.evaluate(() => Backup.snapshot('A snapshot'));
    await use(page, FOREIGN);
    const [entry] = await parked(page);
    assert.equal(entry.sameTenant, false);
    assert.match(await page.evaluate(k => ParkedStores.copy(k).then(() => 'read', e => e.message), entry.key), /organization/);
    assert.deepEqual(await page.evaluate(() => Backup.list()), []);
  });

  await check('the untouched demo data is not kept, and the device id is stable', async page => {
    const id = await page.evaluate(() => localStorage.getItem('tfsp_device_id'));
    assert.match(id, /^[0-9a-f-]{36}$/);
    await use(page, A);
    assert.deepEqual(await parked(page), []);
    await reload(page);
    assert.equal(await page.evaluate(() => DB.deviceId()), id);
  });

  await check('a store left behind by a failed IndexedDB start is recovered', async page => {
    await page.evaluate(() => { getStore(); return _switchToIDB(JSON.stringify(_storeCache)); });
    await use(page, A); await add(page, 'project-a');
    await page.evaluate(() => localStorage.setItem('tfsp_v2_backend', 'ls'));   // what boot does when IndexedDB fails
    await reload(page);
    assert.notEqual((await state(page)).owner, 'user-a');
    await use(page, A);
    assert.deepEqual((await state(page)).projects, ['project-a']);
  });
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
if (failures.length) { console.error(`${failures.length} failed`); process.exitCode = 1; }
else console.log('Account isolation: PASS');
