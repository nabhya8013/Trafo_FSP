import { readRecord } from './postgres.mjs';

export async function run({ page, api, assert, record }) {
  const stamp = Date.now().toString(36);
  const field = id => page.locator('#' + id);
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  const fill = async values => {
    for (const [id, value] of Object.entries(values)) await field(id).fill(value);
  };
  const go = async route => {
    await page.evaluate(r => Router.navigate('/' + r), route);
    await page.waitForFunction(r => location.hash === '#/' + r, route);
    await field('app-shell').waitFor();
  };
  const list = async type => {
    const rows = [];
    for (let offset = 0; ; offset += 100) {
      const response = await page.request.get(api + '/api/v1/records/' + type + '?offset=' + offset);
      assert(response.ok(), type + ' HTTP ' + response.status());
      const body = await response.json();
      rows.push(...body.items);
      if (!body.next_cursor) return rows;
    }
  };
  const persisted = async (type, predicate) => {
    for (let i = 0; i < 80; i++) {
      const row = (await list(type)).find(r => predicate(r.payload));
      if (row) {
        const db = readRecord(row.id);
        assert.deepEqual(db.payload, row.payload);
        return { ...db.payload, projectId: db.projectId, status: row.status, id: row.id };
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw Error('PostgreSQL readback timed out for ' + type);
  };
  const check = async (name, fn) => {
    try {
      const evidence = await fn();
      await record({ requirementIds: [], check: name, outcome: 'Partial', evidence });
    } catch (error) {
      await record({ requirementIds: [], check: name, outcome: 'Fail', evidence: String(error.message).slice(0, 1600) });
      if (await field('modal-overlay').isVisible()) await field('modal-close').click();
    }
  };

  await check('I attendance distinct row shapes', async () => {
    await go('attendance');
    const names = ['Rows worker ' + stamp, 'Rows visitor ' + stamp];
    for (let i = 0; i < names.length; i++) {
      await click('+ Check In');
      await fill({ 'att-personName': names[i], 'att-company': 'Rows company',
        'att-checkInTime': '09:00', 'att-checkOutTime': i ? '10:30' : '11:00',
        'att-badgeNumber': 'R' + stamp + '-' + i });
      const options = await field('att-role-sel').locator('option').evaluateAll(opts => opts.map(o => o.value).filter(Boolean));
      assert(options.length >= 2);
      await field('att-role-sel').selectOption(options[i]);
      await click('Check In');
      const row = await persisted('attendanceRecords', p => p?.personName === names[i]);
      assert.equal(row.role, options[i]);
      assert.equal(row.hoursOnSite, i ? 1.5 : 2);
      assert.equal(row.badgeNumber, 'R' + stamp + '-' + i);
      assert.equal(row.checkOutTime, i ? '10:30' : '11:00');
    }
    return 'Two separate attendance objects retained selected roles, badges, times and calculated hours in PostgreSQL. Full validation and permissions remain unverified.';
  });

  await check('J budget-linked actual option and row shapes', async () => {
    const response = await page.request.get(api + '/api/v1/projects');
    assert(response.ok());
    const project = (await response.json()).items.find(p => p.payload?.projectCode === 'P5-TEST');
    assert(project);
    await go('costtracker');
    await page.locator('tr').filter({ hasText: 'P5-TEST' }).getByRole('button', { name: /Open/ }).first().click();
    const budgets = [];
    for (const [category, amount] of [['LABOUR', '1000'], ['TESTING', '2000']]) {
      await click('+ Add Budget Line');
      await field('ct-b-category').selectOption(category);
      await fill({ 'ct-b-desc': category + ' ' + stamp, 'ct-b-amount': amount });
      await click('Add Budget Line');
      const budget = await persisted('costBudgets', p => p?.description === category + ' ' + stamp);
      assert.equal(budget.projectId, project.id);
      assert.equal(budget.category, category);
      assert.equal(budget.budgetedAmount, Number(amount));
      budgets.push(budget);
    }
    await field('ct-tab-actuals').click();
    await click('+ Add Actual');
    const options = await field('ct-a-budget').locator('option').evaluateAll(opts => opts.map(o => o.value));
    for (const budget of budgets) assert(options.includes(budget.id));
    const budget = budgets[1];
    await field('ct-a-category').selectOption('LABOUR');
    await field('ct-a-budget').selectOption(budget.id);
    await fill({ 'ct-a-desc': 'Actual ' + stamp, 'ct-a-amount': '12.25', 'ct-a-invoice': 'INV-' + stamp });
    await click('Add Actual Cost');
    await field('ct-actual-form').waitFor({ state: 'visible' });
    await field('ct-a-category').selectOption(budget.category);
    await click('Add Actual Cost');
    const actual = await persisted('costActuals', p => p?.description === 'Actual ' + stamp);
    assert.equal(actual.projectId, project.id);
    assert.equal(actual.budgetId, budget.id);
    assert.equal(actual.category, 'TESTING');
    assert.equal(actual.amount, 12.25);
    assert.equal(actual.invoiceRef, 'INV-' + stamp);
    assert.equal(actual.status, 'PENDING');
    return 'Two budget options and a linked actual retained their distinct shapes in PostgreSQL. Category mismatch kept the form open. Approval remains unverified.';
  });

  await check('K filtered project CSV content', async () => {
    await go('reports');
    const response = await page.request.get(api + '/api/v1/projects');
    assert(response.ok());
    const project = (await response.json()).items.find(p => p.payload?.projectCode === 'P5-TEST');
    assert(project);
    await field('report-project').selectOption(project.id);
    const dialog = new Promise(resolve => page.once('dialog', async d => { await d.accept(); resolve(d.message()); }));
    const pending = page.waitForEvent('download');
    await click('⬇ Projects CSV');
    const download = await pending;
    const message = await dialog;
    assert.equal(download.suggestedFilename(), 'projects.csv');
    assert.equal(message, 'Export 1 rows?');
    let csv = '';
    for await (const chunk of await download.createReadStream()) csv += chunk.toString();
    const lines = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    assert.equal(lines.length, 2);
    assert(lines[0].includes('projectCode'));
    assert(lines[1].includes('P5-TEST'));
    assert(lines[1].includes('Phase 5 Project'));
    return 'Project-filtered CSV contained the seeded project and one data row, matching the confirmation count. Other exports and date scopes remain unverified.';
  });
}
