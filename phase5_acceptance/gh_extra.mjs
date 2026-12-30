import { execFileSync } from 'node:child_process';

export async function run({ page, api, assert, record }) {
  const origin = new URL(page.url()).origin;
  const stamp = Date.now().toString(36);
  const contexts = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const btn = (p, n) => p.getByRole('button', { name: n, exact: true });
  const click = (p, n) => btn(p, n).click();
  const fill = async (p, fields) => { for (const [id, v] of Object.entries(fields)) await p.locator('#' + id).fill(v); };
  const select = (p, id, v) => p.locator('#' + id).selectOption(v);
  const first = async (p, id) => {
    const value = await p.locator('#' + id + ' option').evaluateAll(os => os.find(o => o.value)?.value);
    assert(value, 'No options for ' + id);
    await select(p, id, value);
    return value;
  };
  async function closeDialog(p) {
    if (!await p.locator('#modal-overlay:not(.hidden)').count()) return;
    const acceptDiscard = dialog => dialog.accept();
    p.on('dialog', acceptDiscard);
    try {
      await p.locator('#modal-close').click();
      await p.locator('#modal-overlay').waitFor({ state: 'hidden' });
    } finally { p.off('dialog', acceptDiscard); }
  }
  async function go(p, route) {
    await closeDialog(p);
    if (new URL(p.url()).hash === '#' + route) {
      await p.reload();
      await p.waitForFunction(() => typeof DB !== 'undefined' && !!Auth.currentUser());
      return;
    }
    await p.evaluate(r => { location.hash = r; }, route);
    await p.waitForFunction(r => location.hash === '#' + r, route);
    await p.locator('#app-shell').waitFor();
  }
  async function role(name, route) {
    const ctx = await page.context().browser().newContext({ serviceWorkers: 'block' });
    contexts.push(ctx);
    await ctx.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const p = await ctx.newPage();
    p.setDefaultTimeout(15000);
    await p.goto(origin, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await p.getByRole('textbox', { name: 'Email Address' }).fill(name + '@phase5.example');
    await p.getByRole('textbox', { name: 'Password' }).fill('Phase5Browser-123!');
    await click(p, 'Sign In');
    await p.locator('#app-shell').waitFor();
    await p.waitForFunction(id => typeof DB !== 'undefined' && !!Auth.currentUser() &&
      DB.all('workOrders').some(w => w.id === id), wo.id, { timeout: 45000 });
    await go(p, route);
    return p;
  }
  async function saved(p, type, pred) {
    for (let i = 0; i < 80; i++) {
      const canonical = { permitsToWork: 'permit_to_work', defects: 'defect' }[type] || type;
      const items = [];
      for (let offset = 0; ; offset += 100) {
        const res = await p.request.get(api + '/api/v1/records/' + canonical + '?offset=' + offset);
        assert(res.ok(), type + ' HTTP ' + res.status());
        const body = await res.json();
        items.push(...body.items.map(r => ({ ...r, payload: { ...r.payload, status: r.status } })));
        if (!body.next_cursor) break;
      }
      const row = items.find(pred);
      if (row) {
        // Independent, read-only PostgreSQL verification of the committed record.
        const sql = "import os,psycopg,json,sys; u=os.environ['TFSP_PHASE5_DATABASE_URL'].replace('postgresql+psycopg','postgresql'); c=psycopg.connect(u); r=c.execute('SELECT status,payload FROM commissioning_records WHERE id=%s AND deleted_at IS NULL',(sys.argv[1],)).fetchone(); print(json.dumps(r)); c.close()";
        const db = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-c', sql, row.id], { encoding: 'utf8' }));
        assert(db, 'Missing PostgreSQL record ' + row.id);
        assert.deepEqual({ ...db[1], status: db[0] }, row.payload);
        return row;
      }
      await sleep(250);
    }
    throw Error('PostgreSQL readback timed out: ' + type);
  }
  async function check(name, ids, fn) {
    try {
      const evidence = await fn();
      record({ requirementIds: ids, check: name, outcome: 'Partial', evidence });
    } catch (e) {
      const state = await page.evaluate(() => ({ hash: location.hash, text: document.getElementById('main-content')?.innerText.slice(0, 700) })).catch(() => ({}));
      record({ requirementIds: [], check: name, outcome: 'Fail', evidence: String(e.message) + ' UI: ' + JSON.stringify(state) });
      await closeDialog(page);
    }
  }
  const message = (p, re) => p.getByText(re).first().waitFor({ timeout: 5000 });
  const projects = await (await page.request.get(api + '/api/v1/projects')).json();
  const transformers = await (await page.request.get(api + '/api/v1/transformers')).json();
  const pid = projects.items.find(x => x.payload?.projectCode === 'P5-TEST').id;
  const tid = transformers.items.find(x => x.payload?.tagNumber === 'P5-T1').id;
  let wo;
  try {
    await go(page, '/workorders');
    await click(page, 'New Work Order');
    await fill(page, { 'workorders-workOrderCode-1': 'EX-' + stamp,
      'workorders-scheduledDate-6': new Date().toISOString().slice(0, 10) });
    await select(page, 'wo-form-project', pid);
    await select(page, 'wo-form-transformer', tid);
    await first(page, 'workorders-assignedToId-3');
    await click(page, 'Create Work Order');
    wo = await saved(page, 'workOrders', r => r.payload?.workOrderCode === 'EX-' + stamp);
    await go(page, '/workorders/' + wo.id);
    if (await btn(page, /Assign/).count()) await btn(page, /Assign/).click();
    if (await btn(page, /Start Work/).count()) await btn(page, /Start Work/).click();

    await check('Assign customer representative to fixture transformer', [], async () => {
      await go(page, '/users');
      await fill(page, { 'user-search': 'customer_rep@phase5.example' });
      const row = page.locator('tr').filter({ hasText: 'customer_rep@phase5.example' });
      await row.getByRole('button', { name: 'Manage role' }).click();
      await select(page, 'live-assigned-transformer', tid);
      await page.locator('#save-live-role').click();
      await page.locator('#save-live-role').waitFor({ state: 'hidden' });
      return 'Assigned the disposable customer representative to the fixture transformer through Manage access.';
    });

    await check('Six role signing sequence and OTP validation', ['FVS-0907','FVS-0908','FVS-0909','FVS-0910','FVS-0911','FVS-0912'], async () => {
      await go(page, '/signatures/' + wo.id);
      const roles = ['manufacturer_engineer','qa_inspector','customer_rep','service_manager','project_manager','plant_head'];
      let sig;
      for (let i = 0; i < roles.length; i++) {
        const p = await role(roles[i], '/signatures/' + wo.id);
        await click(p, 'Sign Now');
        await fill(p, { 'sign-otp': 'abc' });
        await btn(p, /Confirm Signature/).click();
        await message(p, /Enter a 6-digit OTP/);
        await fill(p, { 'sign-otp': '123456' });
        await btn(p, /Confirm Signature/).click();
        sig = await saved(p, 'signatures', r => r.payload?.workOrderId === wo.id && r.payload.currentStep === i + 1);
        assert.equal(sig.payload.signingChain[i].status, 'SIGNED');
        await p.context().close();
      }
      assert.equal(sig.payload.status, 'COMPLETED');
      return 'Six independent role sessions signed in sequence with numeric OTP checks. PostgreSQL signature ' + sig.id + '. Demo OTP only.';
    });

    await check('Deviation independent rejection', ['FVS-0998'], async () => {
      await go(page, '/deviations');
      await click(page, '+ Log Deviation');
      await fill(page, { 'dv-description': 'Review ' + stamp, 'dv-rootCause': 'Review finding', 'dv-correctiveAction': 'Review plan' });
      await select(page, 'dv-transformerId', tid);
      await select(page, 'dv-workOrderId', wo.id);
      await click(page, 'Save Deviation');
      const d = await saved(page, 'deviations', r => r.payload?.description === 'Review ' + stamp);
      await page.locator('tr').filter({ hasText: 'Review ' + stamp }).getByRole('button', { name: 'View', exact: true }).click();
      await click(page, 'Submit for Approval');
      await saved(page, 'deviations', r => r.id === d.id && r.payload.status === 'PENDING_APPROVAL');
      assert.equal(await btn(page, 'Approve').count(), 0);
      const manager = await role('service_manager', '/deviations');
      await manager.locator('tr').filter({ hasText: 'Review ' + stamp }).getByRole('button', { name: 'View', exact: true }).click();
      await click(manager, 'Reject');
      await click(manager, 'Reject');
      await message(manager, /Rejection reason is required/);
      await fill(manager, { 'rj-remarks': 'Additional evidence required' });
      await click(manager, 'Reject');
      await saved(manager, 'deviations', r => r.id === d.id && r.payload.status === 'REJECTED');
      assert.equal(await btn(manager, 'Reopen for Resubmission').count(), 0);
      assert.equal(await btn(manager, 'Submit for Approval').count(), 0);
      await go(page, '/deviations');
      await page.locator('tr').filter({ hasText: 'Review ' + stamp })
        .getByRole('button', { name: 'View', exact: true }).click();
      assert.equal(await btn(page, 'Edit').count(), 0);
      assert.equal(await btn(page, 'Submit for Approval').count(), 0);
      await click(page, 'Reopen for Resubmission');
      const reopened = await saved(page, 'deviations', r => r.id === d.id && r.payload.status === 'OPEN');
      assert.equal(reopened.payload.rejectionRemarks, 'Additional evidence required');
      await click(page, 'Edit');
      await page.locator('#dv-correctiveAction').fill('Evidence added ' + stamp);
      await click(page, 'Save Deviation');
      await saved(page, 'deviations', r => r.id === d.id && r.payload.correctiveAction === 'Evidence added ' + stamp);
      await page.locator('tr').filter({ hasText: 'Review ' + stamp }).getByRole('button', { name: 'View', exact: true }).click();
      await click(page, 'Submit for Approval');
      await saved(page, 'deviations', r => r.id === d.id && r.payload.status === 'PENDING_APPROVAL');
      assert.equal(await btn(page, 'Approve').count(), 0);
      await go(manager, '/deviations');
      await manager.locator('tr').filter({ hasText: 'Review ' + stamp }).getByRole('button', { name: 'View', exact: true }).click();
      await click(manager, 'Approve');
      await click(manager, 'Approve');
      await saved(manager, 'deviations', r => r.id === d.id && r.payload.status === 'APPROVED');
      return 'PostgreSQL deviation ' + d.id + ' rejected, reopened, corrected, resubmitted and independently approved. Rejection reason retained.';
    });

    await check('Deviation independent approval', ['FVS-0998'], async () => {
      await go(page, '/deviations');
      await click(page, '+ Log Deviation');
      await fill(page, { 'dv-description': 'Approval ' + stamp, 'dv-rootCause': 'Review finding',
        'dv-correctiveAction': 'Review plan' });
      await select(page, 'dv-transformerId', tid);
      await select(page, 'dv-workOrderId', wo.id);
      await click(page, 'Save Deviation');
      const d = await saved(page, 'deviations', r => r.payload?.description === 'Approval ' + stamp);
      const open = async p => p.locator('tr').filter({ hasText: 'Approval ' + stamp })
        .getByRole('button', { name: 'View', exact: true }).click();
      await open(page);
      await click(page, 'Submit for Approval');
      await saved(page, 'deviations', r => r.id === d.id && r.payload.status === 'PENDING_APPROVAL');
      const p = await role('service_manager', '/deviations');
      await open(p);
      await click(p, 'Approve');
      await fill(p, { 'ap-remarks': 'Independent review complete' });
      await click(p, 'Approve');
      await saved(p, 'deviations', r => r.id === d.id && r.payload.status === 'APPROVED');
      return 'PostgreSQL deviation ' + d.id + ' independently approved after submission.';
    });

    await check('PTW status filter', ['FVS-0823'], async () => {
      await go(page, '/ptw');
      await select(page, 'ptw-status', 'DRAFT');
      assert.equal(await page.locator('#ptw-status').inputValue(), 'DRAFT');
      return 'Draft filter selected in the PTW list. Matching records were not verified.';
    });

    await check('PTW independent issuance and activation', [], async () => {
      await go(page, '/ptw');
      await click(page, 'Issue PTW');
      await select(page, 'ptw-workOrderId-2', wo.id);
      await fill(page, { 'ptw-workDescription-3': 'Site review ' + stamp, 'ptw-precautions-4': 'Site briefing' });
      await page.locator('#ptw-form input[name^="hazard_"]').first().check();
      await first(page, 'ptw-issuedToId-8');
      await btn(page, /Issue Permit/).click();
      const permit = await saved(page, 'permitsToWork', r => r.payload?.workDescription === 'Site review ' + stamp);
      const reviewer = await role('safety_officer', '/ptw');
      const row = reviewer.locator('tr').filter({ hasText: permit.payload.permitNumber });
      await row.getByRole('button', { name: 'Issue', exact: true }).click();
      await saved(reviewer, 'permitsToWork', r => r.id === permit.id && r.payload.status === 'ISSUED');
      await row.getByRole('button', { name: 'Activate', exact: true }).click();
      await saved(reviewer, 'permitsToWork', r => r.id === permit.id && r.payload.status === 'ACTIVE');
      return 'Independent issuance and activation persisted for ' + permit.id;
    });

    await check('Environmental gate blocks step and requires override reason', ['FVS-0891','FVS-0892','FVS-0893'], async () => {
      await go(page, '/workorders/' + wo.id);
      await btn(page, /Add (First )?Step/).first().click();
      await fill(page, { 'commissioning-stepCode-1': 'ENV-' + stamp,
        'commissioning-title-3': 'Environment review ' + stamp,
        'commissioning-description-4': 'Verify recorded site conditions' });
      await click(page, 'Add Step');
      const step = await saved(page, 'commissioningSteps', r => r.payload?.stepCode === 'ENV-' + stamp);
      await go(page, '/envgates');
      await click(page, '+ Add Gate');
      await select(page, 'gate-step', step.id);
      await click(page, 'Add Gate');
      const gate = await saved(page, 'envGates', r => r.payload?.stepId === step.id);
      assert.equal(gate.payload.gateType, 'DEW_POINT');
      assert.equal(gate.payload.thresholdValue, -5);
      await saved(page, 'commissioningSteps', r => r.id === step.id && r.payload.status === 'BLOCKED_BY_ENV');
      const row = page.locator('tr').filter({ hasText: 'Environment review ' + stamp });
      await row.getByRole('button', { name: 'Override Clear' }).click();
      await click(page, 'Override & Clear');
      await message(page, /Enter a reason for the override/);
      await fill(page, { 'gate-override-reason': 'Authorized review of site records' });
      await click(page, 'Override & Clear');
      await saved(page, 'envGates', r => r.id === gate.id && r.payload.isCleared === true);
      await saved(page, 'commissioningSteps', r => r.id === step.id && r.payload.status === 'PENDING');
      return 'PostgreSQL gate ' + gate.id + ' blocked step ' + step.id +
        ', required an override reason and restored its prior status. Sensor-based clearance untested.';
    });

    await check('Toolbox talk with attendees', ['FVS-0879','FVS-0881','FVS-0882','FVS-0883','FVS-0884','FVS-0885','FVS-0886','FVS-0887','FVS-0889','FVS-0890'], async () => {
      await go(page, '/toolboxtalk/' + pid);
      await click(page, '+ New Toolbox Talk');
      await fill(page, { 'tbt-duration': '15', 'tbt-topic': 'Site briefing ' + stamp, 'tbt-location': 'Site office',
        'tbt-keypoints': 'Access arrangements', 'tbt-actions': 'Review attendance', 'tbt-att-name': 'Site attendee', 'tbt-att-org': 'Operations' });
      await first(page, 'tbt-category');
      await first(page, 'tbt-conductor');
      await click(page, '+ Add');
      await click(page, 'Record Toolbox Talk');
      const r = await saved(page, 'toolboxTalks', x => x.payload?.topic === 'Site briefing ' + stamp);
      assert.equal(r.payload.attendees[0].name, 'Site attendee');
      assert.equal(r.payload.attendees[0].organisation, 'Operations');
      assert.equal(r.payload.keyPoints, 'Access arrangements');
      assert.equal(r.payload.actionItems, 'Review attendance');
      return 'PostgreSQL toolbox talk ' + r.id + ' includes attendee and organisation.';
    });

    await check('Punch resolution evidence and independent closure', ['FVS-0930','FVS-0931','FVS-0932','FVS-0936','FVS-0937'], async () => {
      await go(page, '/punchlist/' + wo.id);
      await click(page, '+ Add Item');
      await first(page, 'pl-cat'); await first(page, 'pl-priority');
      await fill(page, { 'pl-title': 'Punch ' + stamp });
      await click(page, 'Add Item');
      const r = await saved(page, 'punchItems', x => x.payload?.title === 'Punch ' + stamp);
      const tr = page.locator('tr').filter({ hasText: 'Punch ' + stamp });
      await tr.getByRole('button', { name: 'Update', exact: true }).click();
      await select(page, 'pl-upd-status', 'RESOLVED');
      await click(page, 'Save Changes');
      await message(page, /Resolution note.*required/i);
      await fill(page, { 'pl-upd-resolution': 'Evidence reviewed' });
      await click(page, 'Save Changes');
      await saved(page, 'punchItems', x => x.id === r.id && x.payload.status === 'RESOLVED');
      const p = await role('service_manager', '/punchlist/' + wo.id);
      await p.locator('tr').filter({ hasText: 'Punch ' + stamp }).getByRole('button', { name: 'Update' }).click();
      await select(p, 'pl-upd-status', 'CLOSED');
      // The existing resolution note is retained. The UI hides it for CLOSED.
      await p.locator('#pl-upd-resolution').waitFor({ state: 'hidden' });
      await click(p, 'Save Changes');
      await saved(p, 'punchItems', x => x.id === r.id && x.payload.status === 'CLOSED');
      return 'PostgreSQL punch ' + r.id + ' resolved with evidence and independently closed.';
    });

    await check('Defect resolution and independent closure', ['FVS-0917','FVS-0919','FVS-0927','FVS-0928'], async () => {
      await go(page, '/defects/' + wo.id);
      await btn(page, /New Defect|Log First Defect/).first().click();
      await select(page, 'defects-severity-1', 'MAJOR');
      await fill(page, { 'defects-title-4': 'Defect ' + stamp });
      await click(page, 'Log Defect');
      const r = await saved(page, 'defects', x => x.payload?.title === 'Defect ' + stamp);
      const tr = page.locator('tr').filter({ hasText: 'Defect ' + stamp });
      await tr.getByRole('button', { name: /Update/ }).click();
      await select(page, 'defect-upd-status', 'RESOLVED');
      await click(page, 'Save Changes');
      await message(page, /Resolution note is required/i);
      await fill(page, { 'defect-upd-resolution': 'Evidence reviewed' });
      await click(page, 'Save Changes');
      await saved(page, 'defects', x => x.id === r.id && x.payload.status === 'RESOLVED');
      const p = await role('service_manager', '/defects/' + wo.id);
      await p.locator('tr').filter({ hasText: 'Defect ' + stamp }).getByRole('button', { name: /Update/ }).click();
      await select(p, 'defect-upd-status', 'CLOSED');
      await fill(p, { 'defect-upd-resolution': 'Independent verification' });
      await click(p, 'Save Changes');
      await saved(p, 'defects', x => x.id === r.id && x.payload.status === 'CLOSED');
      return 'PostgreSQL defect ' + r.id + ' resolved with evidence and independently closed.';
    });

    await check('Complaint review and independent closure', ['FVS-0895','FVS-0896','FVS-0897','FVS-0899','FVS-0900'], async () => {
      await go(page, '/complaints');
      await click(page, '+ Submit Complaint');
      await fill(page, { 'cmp-title': 'Complaint ' + stamp, 'cmp-desc': 'Site feedback' });
      await first(page, 'cmp-cat-f'); await first(page, 'cmp-sev-f');
      await select(page, 'cmp-proj', pid);
      await click(page, 'Submit Complaint');
      const r = await saved(page, 'complaints', x => x.payload?.title === 'Complaint ' + stamp);
      const p = await role('service_manager', '/complaints/' + r.id);
      await btn(p, /Acknowledge/).click();
      await saved(p, 'complaints', x => x.id === r.id && x.payload.status === 'ACKNOWLEDGED');
      await btn(p, /Under Review/).click();
      await fill(p, { 'rev-note': 'Review started' });
      await click(p, 'Mark Under Review');
      await saved(p, 'complaints', x => x.id === r.id && x.payload.status === 'UNDER_REVIEW');
      await btn(p, /Resolve/).click();
      await fill(p, { 'res-text': 'Response provided' });
      await click(p, 'Mark as Resolved');
      await saved(p, 'complaints', x => x.id === r.id && x.payload.status === 'RESOLVED');
      await btn(page, /./).count();
      const closer = await role('admin', '/complaints/' + r.id);
      await btn(closer, /Close/).click();
      await click(closer, 'Close Complaint');
      await saved(closer, 'complaints', x => x.id === r.id && x.payload.status === 'CLOSED');
      return 'PostgreSQL complaint ' + r.id + ' acknowledged, reviewed, resolved and independently closed.';
    });
  } finally {
    for (const ctx of contexts) await ctx.close();
  }
}
