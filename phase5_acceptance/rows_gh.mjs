import { readRecord } from './postgres.mjs';

export async function run({ page, api, assert, record }) {
  const stamp = Date.now().toString(36);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const fill = async fields => {
    for (const [id, value] of Object.entries(fields)) await page.locator('#' + id).fill(value);
  };
  const select = (id, value) => page.locator('#' + id).selectOption(value);
  const first = async id => {
    const value = await page.locator('#' + id + ' option').evaluateAll(opts => opts.find(o => o.value)?.value);
    assert(value, 'No option for ' + id);
    await select(id, value);
  };
  const go = async route => {
    if (await page.locator('#modal-overlay:not(.hidden)').count()) await page.locator('#modal-close').click();
    await page.evaluate(r => { location.hash = r; }, route);
    await page.waitForFunction(r => location.hash === '#' + r, route);
    await page.locator('#app-shell').waitFor();
  };
  const projectResponse = await page.request.get(api + '/api/v1/projects');
  assert(projectResponse.ok());
  const project = (await projectResponse.json()).items.find(p => p.payload?.projectCode === 'P5-TEST');
  assert(project, 'Missing fixture project');
  async function committed(type, predicate) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const items = [];
      for (let offset = 0; ; offset += 100) {
        const response = await page.request.get(api + '/api/v1/records/' + type + '?offset=' + offset);
        assert(response.ok(), type + ' HTTP ' + response.status());
        const body = await response.json();
        items.push(...body.items);
        if (!body.next_cursor) break;
      }
      const row = items.find(r => predicate(r.payload));
      if (row) {
        const db = readRecord(row.id);
        assert.deepEqual(db.payload, row.payload);
        return { ...db.payload, id: row.id, status: row.status };
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw Error('PostgreSQL readback timed out for ' + type);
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

  await check('Risk assessment preserves multiple hazard objects', [], async () => {
    await go('/workorders');
    await click('New Work Order');
    await fill({ 'workorders-workOrderCode-1': 'ROWS-' + stamp,
      'workorders-scheduledDate-6': new Date().toISOString().slice(0, 10) });
    await select('wo-form-project', project.id);
    await first('wo-form-transformer');
    await first('workorders-assignedToId-3');
    await click('Create Work Order');
    // Work order identity is obtained from the committed record.
    let wo;
    for (let i = 0; i < 80 && !wo; i++) {
      const r = await page.request.get(api + '/api/v1/records/workOrders');
      assert(r.ok());
      wo = (await r.json()).items.find(x => x.payload?.workOrderCode === 'ROWS-' + stamp);
      if (!wo) await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(wo, 'Work order not committed');
    await go('/riskassessment/' + wo.id);
    await click('+ New Risk Assessment');
    await fill({ 'ra-title': 'Rows ' + stamp, 'ra-scope': 'Site inspection' });
    await click('Create RA');
    const ra = await committed('riskAssessments', x => x?.title === 'Rows ' + stamp);
    await go('/riskassessment/detail/' + ra.id);
    for (const [i, activity] of ['Walkway', 'Inspection'].entries()) {
      await click('+ Add Hazard');
      await fill({ 'hz-activity': activity, 'hz-hazard': 'Obstruction ' + i,
        'hz-consequences': 'Minor injury', 'hz-controls': 'Clear access', 'hz-responsible': 'Site lead' });
      for (const [id, value] of Object.entries({ 'hz-likelihood': '3', 'hz-severity': '4',
        'hz-res-likelihood': '1', 'hz-res-severity': '2' })) await select(id, value);
      await click('Add Hazard');
    }
    const p = await committed('riskAssessments', x => x?.title === 'Rows ' + stamp && x.hazards?.length === 2);
    assert.equal(new Set(p.hazards.map(h => h.id)).size, 2);
    for (const [i, h] of p.hazards.entries()) {
      assert(h.id);
      assert.equal(h.activity, ['Walkway', 'Inspection'][i]);
      assert.equal(h.hazard, 'Obstruction ' + i);
      assert.equal(h.initialRisk, 12);
      assert.equal(h.residualRisk, 2);
      assert.equal(h.controls, 'Clear access');
    }
    return 'Two distinct hazard objects and calculated scores persisted in order.';
  });
  await check('Toolbox attendee rows retain order and organisation', ['FVS-0889', 'FVS-0890'], async () => {
    await go('/toolboxtalk/' + project.id);
    await click('+ New Toolbox Talk');
    await fill({ 'tbt-duration': '15', 'tbt-topic': 'Rows ' + stamp, 'tbt-location': 'Site office',
      'tbt-keypoints': 'Access review', 'tbt-actions': 'Review route' });
    await first('tbt-category');
    await first('tbt-conductor');
    for (const [name, org] of [['First attendee', 'Operations'], ['Second attendee', 'Quality'], ['Remove attendee', 'Temporary']]) {
      await fill({ 'tbt-att-name': name, 'tbt-att-org': org });
      await click('+ Add');
    }
    await page.locator('#tbt-attendees-list button').last().click();
    await click('Record Toolbox Talk');
    const p = await committed('toolboxTalks', x => x?.topic === 'Rows ' + stamp);
    assert.deepEqual(p.attendees, [
      { name: 'First attendee', organisation: 'Operations', signature: 'SIGNED' },
      { name: 'Second attendee', organisation: 'Quality', signature: 'SIGNED' }
    ]);
    return 'PostgreSQL retained two ordered attendee objects after removing a third. Signature capture was not verified.';
  });

  await check('Hot work checklist row results', ['FVS-0847','FVS-0848','FVS-0849','FVS-0850','FVS-0851','FVS-0852','FVS-0853','FVS-0854','FVS-0855','FVS-0856','FVS-0857'], async () => {
    await go('/hotwork/' + project.id);
    await click('+ New Hot Work Permit');
    await fill({ 'hwp-location': 'Rows ' + stamp, 'hwp-desc': 'Checklist review' });
    await first('hwp-firewatch');
    for (let i = 0; i < 11; i++) await select('hwp-prec-' + i, i === 3 ? 'NOT_OK' : 'OK');
    await click('Create Hot Work Permit');
    const p = await committed('hotWorkPermits', x => x?.location === 'Rows ' + stamp);
    assert.equal(p.status, 'DRAFT');
    assert.equal(p.safetyChecklist.length, 11);
    for (const [i, row] of p.safetyChecklist.entries()) {
      assert.equal(typeof row.item, 'string');
      assert(row.item.length);
      assert.equal(row.result, i === 3 ? 'NOT_OK' : 'OK');
    }
    assert.equal(new Set(p.safetyChecklist.map(r => r.item)).size, 11);
    return 'PostgreSQL retained 11 distinct checklist items and their selected results. Site verification was not tested.';
  });

  await check('Handover O&M checklist append and toggle', [], async () => {
    await go('/handoverreport/' + project.id);
    await click('+ New Report');
    await fill({ 'hdr-title': 'Rows ' + stamp });
    await click('Create Report');
    const initial = await committed('handoverReports', x => x?.reportTitle === 'Rows ' + stamp);
    const card = page.locator('.card').filter({ hasText: 'Rows ' + stamp }).last();
    await card.getByRole('button', { name: 'Edit', exact: true }).click();
    await fill({ 'hdr-om-new': 'Additional manual ' + stamp });
    await click('Add');
    await page.locator('#hdr-om-list input[type=checkbox]').last().check();
    await click('Save Changes');
    const p = await committed('handoverReports', x => x?.reportTitle === 'Rows ' + stamp &&
      x.omManualChecklist?.some(r => r.item === 'Additional manual ' + stamp && r.checked));
    assert.equal(p.omManualChecklist.length, initial.omManualChecklist.length + 1);
    assert.deepEqual(p.omManualChecklist.slice(0, -1), initial.omManualChecklist);
    return 'PostgreSQL retained the default rows and appended the checked manual. No final approval tested.';
  });
}
