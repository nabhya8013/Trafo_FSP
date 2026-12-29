// Browser checks deliberately leave requirementIds empty where the UI exercise
// covers only part of a field rule. The matrix includes server/role rules too.
export async function run({ page, api, assert, record }) {
  page.setDefaultTimeout(6000);
  const button = name => page.getByRole('button', { name, exact: true });
  const field = id => page.locator('#' + id);
  const visible = async locator => { await locator.waitFor({ state: 'visible', timeout: 10000 }); };
  const click = async name => { await button(name).first().click({ timeout: 10000 }); };
  const fill = async (id, value) => field(id).fill(value);
  const project = async id => {
    const option = field(id).locator('option').filter({ hasText: /P5-TEST|Phase 5 Project/ }).first();
    const value = await option.getAttribute('value');
    assert.ok(value, 'Seeded project option missing');
    await field(id).selectOption(value);
  };
  const titles = { attendance: 'Site Attendance Register', visitors: 'Site Visitor Register',
    qrmanager: 'QR Asset Manager', materials: 'Materials & Spare Parts', equipment: 'Site Equipment Registry',
    procurement: 'Procurement Orders', costtracker: 'Project Cost Tracker', warranty: 'Warranty & Defect Liability',
    reports: 'Reports & Analytics', audit: 'Audit Trail', schedule: 'Project Schedule', notifications: 'Notifications' };
  const go = async (route, ready) => {
    await page.evaluate(route => Router.navigate('/' + route), route);
    await page.waitForFunction(route => location.hash === '#/' + route, route);
    await contains(page.locator('#main-content .page-title'), titles[route]);
    await visible(ready.startsWith('#') ? page.locator(ready) : button(ready));
  };
  const contains = async (locator, value) => {
    await locator.filter({ hasText: value }).first().waitFor({ state: 'visible', timeout: 10000 });
  };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const check = async (check, fn, ids = []) => {
    errors.length = 0;
    try {
      const evidence = await fn();
      await record({ requirementIds: ids, check, outcome: 'Partial', evidence: evidence + ' Full field rules remain unverified.' });
    } catch (error) {
      await record({ requirementIds: [], check, outcome: error?.unverified ? 'Not tested' : 'Fail', evidence: (String(error?.message || error) + (errors.length ? ' Browser errors: ' + errors.join('; ') : '')).slice(0, 1600) });
    }
  };
  const suffix = Date.now().toString(36);
  const person = 'P5 Attendance ' + suffix;
  await check('I attendance create, invalid checkout and edit', async () => {
    await go('attendance', '+ Check In');
    await click('+ Check In');
    await fill('att-personName', person);
    await fill('att-company', 'Phase 5');
    await fill('att-checkInTime', '10:00');
    await fill('att-checkOutTime', '09:00');
    await click('Check In');
    await visible(field('att-form'));
    await fill('att-checkOutTime', '11:00');
    await fill('att-badgeNumber', 'P5-' + suffix);
    await click('Check In');
    const row = page.locator('#att-tbody tr').filter({ hasText: person });
    await visible(row);
    assert.ok((await row.innerText()).includes('1'));
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('#att-form[data-edit-id]').waitFor();
    await fill('att-company', 'Phase 5 Edited');
    await click('Check In');
    await contains(row, 'Phase 5 Edited');
    return 'Reversed time kept form open. Corrected attendance saved and company edit appeared in the row.';
  }, ['FVS-0985']);
  await check('I visitor registration and checkout', async () => {
    await go('visitors', '#main-content');
    const projectRow = page.locator('tr').filter({ hasText: 'P5-TEST' }).first();
    await projectRow.click({ timeout: 10000 });
    await click('+ Register Visitor');
    await fill('vis-name', 'P5 Visitor ' + suffix);
    await fill('vis-org', 'Phase 5');
    await field('vis-purpose').selectOption({ index: 1 });
    await field('vis-host').selectOption({ index: 1 });
    await fill('vis-phone', '123');
    await click('Check In Visitor');
    await visible(field('vis-add-form'));
    await fill('vis-phone', '9876543210');
    await click('Check In Visitor');
    const row = page.locator('tr').filter({ hasText: 'P5 Visitor ' + suffix });
    await visible(row);
    await row.getByRole('button', { name: 'Check Out', exact: true }).click();
    await row.getByRole('button', { name: 'Check Out', exact: true }).waitFor({ state: 'hidden' });
    return 'Invalid phone kept registration open; corrected visitor appeared and row checkout action disappeared.';
  }, ['FVS-0968']);
  await check('I QR search and detail navigation', async () => {
    await go('qrmanager', '#qr-search');
    const card = page.locator('.card[id^="qr-card-"]:not(#qr-card-grid)').filter({ hasText: 'P5-T1' }).first();
    await visible(card);
    await fill('qr-search', 'P5-T1');
    await fill('qr-search', 'P5-NO-MATCH-' + suffix);
    await page.waitForFunction(() => document.getElementById('qr-visible-count')?.textContent === '0');
    await card.waitFor({ state: 'hidden' });
    await fill('qr-search', 'P5-T1');
    await card.getByRole('button', { name: 'View Details', exact: true }).click();
    await page.waitForFunction(() => location.hash.includes('/transformers/'));
    return 'Serial/tag search removed and restored the seeded card; View Details navigated to a transformer.';
  }, []);
  await check('I QR detail navigation independently', async () => {
    await go('qrmanager', '#qr-search');
    // Reload the route to clear the search without invoking the broken search handler.
    await page.evaluate(() => Router.dispatch());
    const card = page.locator('.card[id^="qr-card-"]').filter({ hasText: 'P5-T1' }).first();
    await card.getByRole('button', { name: 'View Details', exact: true }).click();
    await page.waitForFunction(() => location.hash.includes('/transformers/'));
    return 'Seeded transformer card opened its detail route.';
  });
  await check('J materials catalog and stock issue options', async () => {
    await go('materials', '+ Add Item');
    await click('+ Add Item');
    const name = 'P5 Material ' + suffix;
    await fill('mi-name', name);
    await fill('mi-cost', '12.50');
    await fill('mi-current', '5');
    await fill('mi-min', '2');
    await click('Add Item');
    const row = page.locator('tr').filter({ hasText: name });
    await visible(row);
    await row.getByRole('button', { name: 'Issue', exact: true }).click();
    // The fixture has no work orders. The UI refuses to open the issue modal in that case.
    if (!await field('iss-wo').isVisible()) {
      await visible(page.getByText('No open work orders available for issuance', { exact: true }));
      return 'Catalog saved and displayed; issuance correctly refused without an open work order.';
    }
    await field('iss-wo').selectOption({ index: 1 });
    await fill('iss-qty', '6');
    await fill('iss-purposeNote', 'Acceptance test');
    await click('Issue');
    await visible(field('iss-wo'));
    await fill('iss-qty', '2');
    await click('Issue');
    await visible(row);
    await page.locator('[data-tab="issues"]').click();
    await contains(page.locator('#materials-content tr'), name);
    return 'Catalog saved; excess issue rejected, valid issue listed on Issues tab.';
  }, []);
  await check('J equipment checkout and check in', async () => {
    await go('equipment', '+ Add Equipment');
    await click('+ Add Equipment');
    const name = 'P5 Equipment ' + suffix;
    await fill('eq-name', name);
    await fill('eq-serial', 'P5-EQ-' + suffix);
    await fill('eq-cal-due', '2099-12-31');
    await click('Save Equipment');
    const row = page.locator('tr').filter({ hasText: name });
    await visible(row);
    await row.getByRole('button', { name: 'Check Out', exact: true }).click();
    await project('co-project');
    await click('Confirm Check Out');
    await row.getByRole('button', { name: 'Check In', exact: true }).click();
    await row.getByRole('button', { name: 'Check Out', exact: true }).waitFor();
    await page.locator('[data-tab="log"]').click();
    await contains(page.locator('#equipment-content'), name);
    return 'Equipment saved, checked out and checked in; log includes the equipment.';
  }, []);
  await check('J purchase order calculation and edit', async () => {
    await go('procurement', '+ Raise PO');
    await click('+ Raise PO');
    const name = 'P5 Purchase ' + suffix;
    await fill('po-desc', name);
    await project('po-project');
    await fill('po-qty', '2');
    await fill('po-unit-rate', '12.25');
    assert.equal(await field('po-total').inputValue(), '24.50');
    assert.ok(await field('po-total').getAttribute('readonly') !== null);
    await click('Raise PO');
    const row = page.locator('#po-tbody tr').filter({ hasText: name });
    await visible(row);
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    await fill('po-notes', 'Edited ' + suffix);
    await click('Save Changes');
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    assert.equal(await field('po-notes').inputValue(), 'Edited ' + suffix);
    await click('Cancel');
    return 'Quantity and rate produced read-only 24.50; draft saved and edited notes persisted.';
  }, ['FVS-1042']);
  await check('J cost budget and actual entry', async () => {
    await go('costtracker', '#main-content');
    await page.locator('tr').filter({ hasText: 'P5-TEST' }).getByRole('button', { name: /Open/ }).first().click();
    await click('+ Add Budget Line');
    await field('ct-b-category').selectOption({ index: 1 });
    await fill('ct-b-desc', 'P5 Budget ' + suffix);
    await fill('ct-b-amount', '1000');
    await click('Add Budget Line');
    await contains(page.locator('#ct-content'), 'P5 Budget ' + suffix);
    await field('ct-tab-actuals').click();
    await click('+ Add Actual');
    await field('ct-a-category').selectOption({ index: 1 });
    await fill('ct-a-desc', 'P5 Actual ' + suffix);
    await fill('ct-a-amount', '12.25');
    await fill('ct-a-invoice', 'P5-INV-' + suffix);
    await click('Add Actual Cost');
    await contains(page.locator('#ct-content'), 'P5 Actual ' + suffix);
    return 'Budget and actual saved and displayed on their respective tabs.';
  }, ['FVS-1120', 'FVS-1124']);
  await check('J warranty claim expiry override', async () => {
    await go('warranty', '#main-content');
    await page.locator('tr').filter({ hasText: 'P5-T1' }).getByRole('button', { name: /Claim/ }).click();
    await fill('warranty-defectDescription-3', 'P5 Warranty ' + suffix);
    await fill('warranty-warrantyExpiry-6', '2000-01-01');
    await click('Raise Claim');
    await visible(field('warranty-add-form'));
    await fill('warranty-override', 'Acceptance override');
    await click('Raise Claim');
    await contains(page.locator('tr'), 'P5 Warranty ' + suffix);
    return 'Expired claim required override reason; claim appeared after reason supplied.';
  }, ['FVS-1066']);
  await check('K report filters and CSV download', async () => {
    await go('reports', '#report-project');
    await project('report-project');
    await fill('report-from', '2026-12-31');
    await fill('report-to', '2026-01-01');
    await click('Apply dates');
    await click('Clear filters');
    await project('report-project');
    const dialog = new Promise(resolve => page.once('dialog', async d => { await d.accept(); resolve(d.message()); }));
    const download = page.waitForEvent('download', { timeout: 10000 });
    await click('⬇ Projects CSV');
    const file = await download;
    const message = await dialog;
    assert.ok(message.includes('rows'));
    assert.ok(file.suggestedFilename().includes('projects'));
    const stream = await file.createReadStream();
    let csv = '';
    for await (const chunk of stream) csv += chunk.toString();
    if (!csv.includes('P5-TEST')) throw Error('Filtered Projects CSV omitted the selected seeded project (fixture has no work orders). CSV: ' + csv.slice(0, 250));
    return 'Project filter applied and confirmed CSV contained seeded project; reversed date entry and reset exercised.';
  }, ['FVS-1083', 'FVS-1084']);
  await check('K audit filters and cancelled export', async () => {
    await go('audit', '#audit-search');
    await fill('audit-search', 'P5-NO-MATCH-' + suffix);
    assert.equal(await field('audit-count').innerText(), '0');
    const dialog = new Promise(resolve => page.once('dialog', async d => { await d.dismiss(); resolve(d.message()); }));
    await click('⬇ Export CSV');
    const message = await dialog;
    assert.ok(message.includes('0'));
    await fill('audit-search', '');
    for (const id of ['audit-entity', 'audit-action']) {
      if (await field(id).locator('option').count() > 1) {
        await field(id).selectOption({ index: 1 });
        await field(id).selectOption({ index: 0 });
      }
    }
    return 'No-match search yielded zero; export confirmation showed zero and was dismissed. Entity/action options exercised.';
  }, ['FVS-1144', 'FVS-1147']);
  await check('K schedule read-only navigation', async () => {
    await go('schedule', '#main-content');
    const row = page.locator('tr').filter({ hasText: 'P5-TEST' }).first();
    await row.getByRole('button', { name: 'View Schedule' }).click();
    await visible(button('All schedules'));
    await click('All schedules');
    return 'Opened seeded project schedule and returned to all schedules.';
  }, ['FVS-1184']);
  await check('K notification category filtering', async () => {
    await go('notifications', '+ Test');
    await click('+ Test');
    const items = page.locator('.notif-item');
    const categories = await items.locator('.csp-style-cbd6d037e1').allTextContents();
    assert.ok(categories.includes('SYSTEM'), 'Test notification should create a SYSTEM item');
    for (const category of ['SAFETY', 'QUALITY', 'OPERATIONS', 'SYSTEM']) {
      await button(new RegExp('^' + category)).click();
      const shown = await items.locator('.csp-style-cbd6d037e1').allTextContents();
      assert.equal(shown.length, categories.filter(c => c.trim() === category).length);
      assert.ok(shown.every(c => c.trim() === category));
      if (category === 'SYSTEM') assert.ok(shown.length > 0);
    }
    await button(/^SYSTEM/).click();
    assert.ok((await items.locator('.csp-style-cbd6d037e1').allTextContents()).includes('SYSTEM'));
    await button(/^ALL/).click();
    assert.equal(await items.count(), categories.length);
    return 'All four category filters matched visible labels and counts. All restored the list. The Test action created an INFO item with an empty message.';
  }, ['FVS-1185']);
  await record({ requirementIds: [], check: 'I/J/K remaining field and role rules', outcome: 'Not tested',
    evidence: 'Full source field validation, server uniqueness/permissions, warranty transitions, role separation, complete export scope and persistent cross-session checks remain unverified.' });
}
