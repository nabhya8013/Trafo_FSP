 // Screen-driven acceptance. All writes use the application's dialogs.
export async function run({ page, api, assert, record }) {
  page.setDefaultTimeout(8000);
  const origin = new URL(page.url()).origin;
  const stamp = Date.now().toString(36);
  const contexts = [];
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const go = async (p, route) => {
    if (await p.locator('#modal-overlay:not(.hidden)').count()) await p.locator('#modal-close').click();
    await p.evaluate(route => { location.hash = route; }, route);
    await p.waitForFunction(route => location.hash === '#' + route, route);
    await p.locator('#app-shell').waitFor();
  };
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const click = (p, name) => button(p, name).click();
  const fill = async (p, fields) => {
    for (const [id, value] of Object.entries(fields)) await p.locator('#' + id).fill(value);
  };
  const select = (p, id, value) => p.locator('#' + id).selectOption(value);
  const message = async (p, pattern) => p.getByText(pattern).first().waitFor({ timeout: 5000 });
  async function rows(p, type) {
    const result = [];
    for (let offset = 0; ; offset += 100) {
      const response = await p.request.get(api + '/api/v1/records/' + type + '?offset=' + offset);
      assert(response.ok(), 'List ' + type + ': ' + response.status());
      const body = await response.json();
      result.push(...body.items);
      if (!body.next_cursor) return result;
    }
  }
  async function saved(p, type, predicate) {
    for (let i = 0; i < 80; i++) {
      const item = (await rows(p, type)).find(predicate);
      if (item) return item;
      await sleep(250);
    }
    throw Error('Server readback timed out for ' + type + ': ' + JSON.stringify((await rows(p, type)).map(r => ({id:r.id,status:r.status}))) + ' queue=' + JSON.stringify(await p.evaluate(() => DB.all('actionQueue').map(a => ({type:a.type,status:a.status,error:a.errorMessage,detail:a.errorDetail})))));
  }
  async function role(name, route) {
    const context = await page.context().browser().newContext({ serviceWorkers: 'block' });
    contexts.push(context);
    await context.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const p = await context.newPage();
    p.on('response', async response => {
      if (response.url().startsWith(api) && response.status() >= 400) {
        console.error('GH role HTTP', name, response.status(), (await response.text()).slice(0, 1500));
      }
    });
    p.setDefaultTimeout(8000);
    await p.goto(origin);
    await p.getByRole('textbox', { name: 'Email Address' }).fill(name + '@phase5.example');
    await p.getByRole('textbox', { name: 'Password' }).fill('Phase5Browser-123!');
    await click(p, 'Sign In');
    await p.locator('#app-shell').waitFor();
    await p.waitForFunction(() => typeof DB !== 'undefined' && DB.all('projects').some(x => x.projectCode === 'P5-TEST'));
    await go(p, route);
    return p;
  }
  async function check(name, ids, fn) {
    try {
      const evidence = await fn();
      record({ requirementIds: ids, check: name, outcome: 'Partial', evidence });
    } catch (error) {
      record({ requirementIds: [], check: name, outcome: 'Fail', evidence: String(error.message) });
      if (await page.locator('#modal-overlay:not(.hidden)').count()) await page.locator('#modal-close').click();
    }
  }
  const projectResponse = await page.request.get(api + '/api/v1/projects');
  assert(projectResponse.ok(), 'Cannot read seeded projects');
  const project = (await projectResponse.json()).items.find(p => p.payload?.projectCode === 'P5-TEST');
  const trResponse = await page.request.get(api + '/api/v1/transformers');
  assert(trResponse.ok(), 'Cannot read seeded transformers');
  const transformer = (await trResponse.json()).items.find(t => t.payload?.tagNumber === 'P5-T1');
  assert(project && transformer, 'Missing Phase 5 fixture');
  const pid = project.id;
  let wo;
  try {
    // Prepare a linked work order through the same UI used by operators.
    await go(page, '/workorders');
    await click(page, 'New Work Order');
    const code = 'GH-' + stamp;
    await fill(page, { 'workorders-workOrderCode-1': code,
      'workorders-scheduledDate-6': new Date().toISOString().slice(0, 10) });
    await select(page, 'wo-form-project', pid);
    await select(page, 'wo-form-transformer', transformer.id);
    const assignee = page.locator('#workorders-assignedToId-3');
    const options = await assignee.locator('option').evaluateAll(els => els.map(e => e.value).filter(Boolean));
    if (options.length) await assignee.selectOption(options[0]);
    await click(page, 'Create Work Order');
    wo = await saved(page, 'workOrders', r => r.payload?.workOrderCode === code);

    let handedOver;
    await check('Shift handover distinct people and incident details', ['FVS-0961'], async () => {
      await go(page, '/shifthandover/' + pid);
      await click(page, '+ New Handover');
      const me = await page.locator('#sho-handing-over').inputValue();
      await select(page, 'sho-safety', 'CAUTION');
      await select(page, 'sho-taking-over', me);
      await click(page, 'Save Handover');
      await message(page, /Handing over and taking over must be different users/i);
      await select(page, 'sho-taking-over', '');
      await page.locator('#sho-incidents').check();
      await page.locator('#sho-incident-details-wrap').waitFor({ state: 'visible' });
      await click(page, 'Save Handover');
      await message(page, /Please provide incident details/i);
      await fill(page, { 'sho-incident-details': 'Inspection observation ' + stamp,
        'sho-notes': 'Shift ' + stamp, 'sho-manpower': '3' });
      await select(page, 'sho-safety', 'CAUTION');
      await click(page, 'Save Handover');
      const row = await saved(page, 'shiftHandovers', r => r.payload?.notes === 'Shift ' + stamp);
      assert.equal(row.payload.incidentsOccurred, true);
      assert.equal(row.payload.incidentDetails, 'Inspection observation ' + stamp);


      // The timeline exposes editing, including the conditional incident fields.
      const card = page.locator('.card').filter({ hasText: row.payload.handoverCode }).last();
      await card.getByRole('button', { name: 'Edit', exact: true }).click();
      await fill(page, { 'sho-e-notes': 'Edited shift ' + stamp });
      await click(page, 'Save Changes');
      await saved(page, 'shiftHandovers', r => r.payload?.notes === 'Edited shift ' + stamp);
      await card.getByRole('button', { name: 'Hand Over', exact: true }).click();
      await saved(page, 'shiftHandovers', r => r.id === row.id && r.status === 'HANDED_OVER');
      assert.equal(await card.getByRole('button', { name: 'Acknowledge', exact: true }).count(), 0);
      handedOver = row;
      return 'Same-person selection and missing incident details blocked. Saved, edited and handed over with server readback.';
    });

    await check('Independent shift acknowledgment persists', [], async () => {
      assert(handedOver, 'Handover prerequisite failed');
      const row = handedOver;
      const colleague = await role('service_manager', '/shifthandover/' + pid);
      const otherCard = colleague.locator('.card').filter({ hasText: row.payload.handoverCode }).last();
      await otherCard.getByRole('button', { name: 'Acknowledge', exact: true }).click();
      const acknowledged = await saved(colleague, 'shiftHandovers', r => r.id === row.id && r.status === 'ACKNOWLEDGED');
      assert(acknowledged.payload.takingOverById);
      assert(acknowledged.payload.acknowledgedAt, 'Acknowledgment timestamp missing');
      assert.equal(acknowledged.payload.incidentDetails, 'Inspection observation ' + stamp);
      return 'Independent acknowledgment and incident details verified on the server.';
    });

    await check('Handover report required title', ['FVS-0815'], async () => {
      await go(page, '/handoverreport/' + pid);
      await click(page, '+ New Report');
      await fill(page, { 'hdr-title': '   ' });
      await click(page, 'Create Report');
      await message(page, /Report title is required/i);
      await fill(page, { 'hdr-title': 'Handover ' + stamp, 'hdr-custrep': 'Customer',
        'hdr-mfrrep': 'Manufacturer', 'hdr-tpirep': 'Inspector', 'hdr-remarks': 'Review pending' });
      await click(page, 'Create Report');
      const row = await saved(page, 'handoverReports', r => r.payload?.reportTitle === 'Handover ' + stamp);
      assert.equal(row.status, 'DRAFT');
      const card = page.locator('.card').filter({ hasText: 'Handover ' + stamp }).last();
      await card.getByRole('button', { name: 'Edit', exact: true }).click();
      await fill(page, { 'hdr-remarks': 'Edited ' + stamp });
      await click(page, 'Save Changes');
      await saved(page, 'handoverReports', r => r.id === row.id && r.payload?.remarks === 'Edited ' + stamp);
      await card.getByRole('button', { name: 'Generate Preview', exact: true }).click();
      await page.getByText('Handover ' + stamp, { exact: true }).first().waitFor();
      return 'Whitespace-only title rejected, valid title saved and edited with server readback. Preview opened.';
    });

    await check('Report finalization prerequisites and independence', [], async () => {
      await go(page, '/handoverreport/' + pid);
      const card = page.locator('.card').filter({ hasText: 'Handover ' + stamp }).last();
      await card.getByRole('button', { name: 'Mark as Final', exact: true }).click();
      await message(page, /different user must approve|O&M checklist incomplete/i);
      await card.getByRole('button', { name: 'Mark as Final', exact: true }).waitFor();
      return 'Creator cannot finalize own draft. Complete checklist, critical-defect and six-role approval paths remain unverified.';
    });

    await check('Risk assessment required title', ['FVS-0825'], async () => {
      await go(page, '/riskassessment/' + wo.id);
      await click(page, '+ New Risk Assessment');
      await fill(page, { 'ra-title': '   ' });
      await click(page, 'Create RA');
      await message(page, /Title is required/i);
      await fill(page, { 'ra-title': 'Risk ' + stamp, 'ra-scope': 'Site inspection' });
      await click(page, 'Create RA');
      const row = await saved(page, 'riskAssessments', r => r.payload?.title === 'Risk ' + stamp);
      await click(page, '+ Add Hazard');
      await fill(page, { 'hz-activity': 'Inspection', 'hz-hazard': 'Trip hazard',
        'hz-consequences': 'Minor injury', 'hz-controls': 'Clear walkway', 'hz-responsible': 'Site lead' });
      await select(page, 'hz-likelihood', '3');
      await select(page, 'hz-severity', '3');
      await select(page, 'hz-res-likelihood', '1');
      await select(page, 'hz-res-severity', '2');
      await click(page, 'Add Hazard');
      await saved(page, 'riskAssessments', r => r.id === row.id && r.payload?.hazards?.[0]?.initialRisk === 9 &&
        r.payload?.hazards?.[0]?.residualRisk === 2);
      return 'Blank title rejected, title saved, hazard scores 9 and 2 persisted.';
    });

    await check('Risk independent approval', [], async () => {
      const row = await saved(page, 'riskAssessments', r => r.payload?.title === 'Risk ' + stamp);
      await go(page, '/riskassessment/detail/' + row.id);
      assert.equal(await button(page, 'Approve RA').count(), 0, 'Author must not be offered approval');
      const reviewer = await role('safety_officer', '/riskassessment/detail/' + row.id);
      // The current UI additionally restricts approval to Admin or Service Manager.
      if (await button(reviewer, 'Approve RA').count()) {
        await click(reviewer, 'Approve RA');
        await message(reviewer, /permissions|Permission denied/i);
      }
      const manager = await role('service_manager', '/riskassessment/detail/' + row.id);
      await click(manager, 'Approve RA');
      await saved(manager, 'riskAssessments', r => r.id === row.id && r.status === 'APPROVED');
      return 'Author approval blocked; independent service manager approval persisted.';
    });

    await check('Hot work checklist failed item creates linked punch', [], async () => {
      await go(page, '/hotwork/' + pid);
      await click(page, '+ New Hot Work Permit');
      await fill(page, { 'hwp-location': 'Bay ' + stamp, 'hwp-desc': 'Controlled site work' });
      const watch = page.locator('#hwp-firewatch');
      const choices = await watch.locator('option').evaluateAll(els => els.map(e => e.value).filter(Boolean));
      assert(choices.length, 'No fire watcher available');
      await watch.selectOption(choices[0]);
      for (let i = 0; i < 11; i++) {
        assert.equal(await page.locator('#hwp-prec-' + i).inputValue(), '');
        await select(page, 'hwp-prec-' + i, i === 3 ? 'NOT_OK' : 'OK');
      }
      await click(page, 'Create Hot Work Permit');
      const permit = await saved(page, 'hotWorkPermits', r => r.payload?.location === 'Bay ' + stamp);
      assert.equal(permit.status, 'DRAFT');
      const punch = await saved(page, 'punchItems', r => r.payload?.hotWorkPermitId === permit.id);
      assert.equal(punch.status, 'OPEN');
      assert.equal(punch.payload.checklistIndex, 3);
      return 'All 11 checks initially unreviewed; failed gas-test check generated linked open punch and draft permit.';
    });

    await check('Incident closure cannot skip investigation', [], async () => {
      await go(page, '/incidents');
      await click(page, '+ Log Incident');
      await select(page, 'inc-type', 'NEAR_MISS');
      await fill(page, { 'inc-title': 'Near miss ' + stamp, 'inc-desc': 'Walkway obstruction' });
      await select(page, 'inc-severity', 'HIGH');
      await select(page, 'inc-proj', pid);
      // The current form compares a date-time to a date-only string, rejecting today.
      const yesterday = new Date(Date.now() - 86400000);
      const localYesterday = new Date(yesterday.getTime() - yesterday.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      await fill(page, { 'inc-date': localYesterday });
      await click(page, 'Log Incident');
      const row = await saved(page, 'incident', r => r.payload?.title === 'Near miss ' + stamp);
      const tr = page.locator('tr').filter({ hasText: 'Near miss ' + stamp });
      await tr.getByRole('button', { name: /Update/ }).click();
      await select(page, 'upd-status', 'CLOSED');
      await click(page, 'Save Update');
      await message(page, /Complete investigation and corrective action/i);
      assert.equal((await saved(page, 'incident', r => r.id === row.id)).status, 'OPEN');
      await select(page, 'upd-status', 'UNDER_INVESTIGATION');
      await click(page, 'Save Update');
      await saved(page, 'incident', r => r.id === row.id && r.status === 'UNDER_INVESTIGATION');
      return 'Direct closure blocked and investigation transition persisted.';
    });

    await check('PTW status filters and permit creation', [], async () => {
      await go(page, '/ptw');
      await select(page, 'ptw-status', 'DRAFT');
      assert.equal(await page.locator('#ptw-status').inputValue(), 'DRAFT');
      return 'Draft status filter selected. Permit creation and approval remain unverified.';
    });
  } finally {
    for (const context of contexts) await context.close();
  }
}
