import { randomUUID } from 'node:crypto';

// Browser-only acceptance. The caller supplies an authenticated admin page.
// Each successful write uses a unique marker so its own row can be identified.
export async function run({ page, api, assert, record }) {
  const marker = 'P5-EF-' + randomUUID().slice(0, 8);
  const base = page.url().split('#')[0];
  const loc = s => page.locator(s);
  const button = name => page.getByRole('button', { name, exact: true });
  const go = async route => {
    const target = base + '#/' + route;
    if (page.url() === target) await page.reload();
    else await page.goto(target);
    await page.locator('#main-content').waitFor({ state: 'visible' });
  };
  const selectSeed = async selector => {
    const select = loc(selector);
    await select.waitFor({ state: 'visible' });
    const value = await select.locator('option').evaluateAll(options =>
      options.find(o => (o.textContent || '').includes('P5-T1'))?.value);
    if (!value) throw new Error('Fixture transformer P5-T1 unavailable in ' + selector);
    await select.selectOption(value);
    return value;
  };
  const save = async (name, form) => {
    await button(name).click();
    await loc(form).waitFor({ state: 'hidden', timeout: 12000 });
  };
  const report = async (check, ids, fn) => {
    try {
      const evidence = await fn();
      await record({ requirementIds: ids, check, outcome: 'Partial',
        evidence: ids.length ? evidence : 'Partial browser evidence. ' + evidence });
    } catch (error) {
      await record({ requirementIds: [], check, outcome: 'Fail', evidence: String(error.message || error) });
      // Clear any open dialog before the next independent case.
      await page.reload().catch(() => {});
    }
  };
  const partial = async (check, evidence) => record({
    requirementIds: [], check, outcome: 'Not tested', evidence
  });
  const field = async (selector, value) => loc(selector).fill(String(value));
  const choose = async (selector, value) => loc(selector).selectOption(value);

  await report('Post-charging create, edit and validation', ['FVS-0606'], async () => {
    await go('post-charging');
    await button('+ New Check').click();
    const tid = await selectSeed('#pc-transformerId');
    await field('#pc-hvVoltageKv', 132);
    await field('#pc-loadPct', 201);
    assert.equal(await loc('#pc-loadPct').evaluate(e => e.validity.rangeOverflow), true);
    await button('Save Check').click();
    assert.equal(await loc('#pc-form').isVisible(), true);
    await field('#pc-loadPct', 75);
    await field('#pc-oilTempC', 55);
    await loc('#pc-buchholzAlarm').check();
    await choose('#pc-overallStatus', 'OBSERVATION');
    await field('#pc-notes', marker);
    await save('Save Check', '#pc-form');
    await go('post-charging');
    const row = loc('#pc-tbody tr').filter({ hasText: '132' }).filter({ hasText: '75' }).first();
    await row.waitFor({ state: 'visible' });
    await row.getByRole('button', { name: 'View', exact: true }).click();
    await button('Edit').click();
    await loc('#pc-form').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !!document.querySelector('#pc-form')?.dataset.editId);
    assert.equal(await loc('#pc-buchholzAlarm').isChecked(), true);
    assert.equal(await loc('#pc-loadPct').inputValue(), '75');
    await field('#pc-notes', marker + '-edited');
    await save('Save Check', '#pc-form');
    await page.reload();
    await go('post-charging');
    await loc('#pc-tbody tr').filter({ hasText:'132' }).filter({ hasText:'75' }).first().getByRole('button', { name:'View' }).click();
    await page.getByText(marker + '-edited', { exact:true }).waitFor({ state:'visible' });
    return 'Created P5-T1 check, rejected load 201 via form validation, saved Buchholz/voltage/load/oil and edited notes; reloaded edited detail. Other field rules remain unverified.';
  });

  await report('Post-charging type and status filters', ['FVS-0604', 'FVS-0605'], async () => {
    await go('post-charging');
    await loc('#pc-type').waitFor({ state: 'visible' });
    // Check each displayed row against both selected filters, including a reset.
    const types = await loc('#pc-type option').evaluateAll(os => os.map(o => ({ value:o.value, text:o.textContent.trim() })).filter(o => o.value));
    assert.ok(types.length);
    const type = types.find(t => t.value === 'POST_CHARGING');
    assert.ok(type);
    await choose('#pc-type', type.value);
    await choose('#pc-status', 'OBSERVATION');
    const rows = await loc('#pc-tbody tr').allTextContents();
    assert.ok(rows.some(r => r.includes('132') && r.includes('75')), 'Created check missing from combined filter');
    for (const row of rows.filter(r => !r.includes('No records found'))) {
      assert.ok(row.includes(type.text), 'Unexpected check type: ' + row);
      assert.ok(row.includes('OBSERVATION'), 'Unexpected status: ' + row);
    }
    await choose('#pc-type', 'POST_LOADING');
    assert.equal((await loc('#pc-tbody tr').allTextContents()).some(r => r.includes('132') && r.includes('75')), false);
    await choose('#pc-type', 'POST_CHARGING');
    await choose('#pc-status', 'PASS');
    assert.equal((await loc('#pc-tbody tr').allTextContents()).some(r => r.includes('132') && r.includes('75')), false);
    await choose('#pc-status', '');
    await choose('#pc-type', '');
    return 'Selected ' + type.text + ' and Observation, checked displayed rows, then reset both filters. Combined filter checked on current data.';
  });

  await report('Post-commissioning log type switching and edit', ['FVS-0699'], async () => {
    await go('postcommissioninglog');
    const card = loc('.card.card-hover').filter({ hasText: 'P5-T1' }).first();
    await card.waitFor({ state: 'visible' });
    await card.click();
    await button('+ Add Entry').click();
    const sections = {
      COMMISSIONING_EVENT:'commissioning', OTI_WTI_READING:'temp', DGA_SAMPLE:'dga',
      NOISE_CHECK:'noise', LOADING_EVENT:'loading', WARRANTY_MILESTONE:'warranty', ROUTINE_CHECK:'routine'
    };
    for (const [type, section] of Object.entries(sections)) {
      await choose('#pcl-type', type);
      for (const candidate of Object.values(sections)) {
        assert.equal(await loc('#pcl-sec-' + candidate).isVisible(), candidate === section, type + ' section visibility: ' + candidate);
      }
    }
    // Only this switching rule is fully covered by the source row.
    await field('#pcl-by', marker);
    await field('#pcl-notes', marker);
    await save('Save Entry', '#pcl-type');
    const row = loc('tr').filter({ hasText: marker }).first();
    await row.waitFor({ state:'visible' });
    await row.getByRole('button', { name:'Edit', exact:true }).click();
    assert.equal(await loc('#pcl-notes').inputValue(), marker);
    await field('#pcl-notes', marker + '-edited');
    await save('Update', '#pcl-type');
    await page.reload();
    await loc('tr').filter({ hasText: marker + '-edited' }).first().waitFor({ state:'visible' });
    return 'Routine entry saved and edited; all seven sections switched. Other field rules remain unverified.';
  });

  await report('Post-commissioning temperature validation', ['FVS-0704', 'FVS-0705', 'FVS-0706', 'FVS-0707'], async () => {
    await go('postcommissioninglog');
    await loc('.card.card-hover').filter({ hasText:'P5-T1' }).first().click();
    await button('+ Add Entry').click();
    await choose('#pcl-type', 'OTI_WTI_READING');
    assert.ok(await loc('#pcl-sec-temp').isVisible(), 'Temperature section did not become visible');
    await field('#pcl-load-pct', 151);
    assert.equal(await loc('#pcl-load-pct').evaluate(e => e.validity.rangeOverflow), true);
    await button('Save Entry').click();
    assert.equal(await loc('#pcl-type').isVisible(), true);
    await field('#pcl-load-pct', 80);
    await field('#pcl-oil-temp', 50);
    await field('#pcl-wdg-temp', 60);
    await field('#pcl-amb-temp', 30);
    await field('#pcl-by', marker);
    await field('#pcl-notes', marker + '-temperature');
    await save('Save Entry', '#pcl-type');
    await loc('tr').filter({ hasText: 'Oil: 50' }).first().waitFor({ state:'visible' });
    return 'Rejected 151% and saved a 50/60/30 temperature reading at 80% load. Rating agreement and warning rules not established.';
  });

  await report('Post-commissioning DGA calculation and negative readings', ['FVS-0719', 'FVS-0720', 'FVS-0721', 'FVS-0722', 'FVS-0723', 'FVS-0724', 'FVS-0725', 'FVS-0726'], async () => {
    await go('postcommissioninglog');
    await loc('.card.card-hover').filter({ hasText:'P5-T1' }).first().click();
    await button('+ Add Entry').click();
    await choose('#pcl-type', 'DGA_SAMPLE');
    assert.ok(await loc('#pcl-sec-dga').isVisible(), 'DGA section did not become visible');
    const gases = ['h2','ch4','c2h6','c2h4','c2h2','co','co2'];
    for (const gas of gases) await field('#pcl-dga-' + gas, 10);
    await field('#pcl-dga-h2', -1);
    await button('Save Entry').click();
    assert.equal(await loc('#pcl-type').isVisible(), true);
    await field('#pcl-dga-h2', 10);
    assert.equal(await loc('#pcl-dga-tdcg').inputValue(), '60');
    await field('#pcl-dga-report-no', marker);
    await field('#pcl-notes', marker + '-dga');
    await save('Save Entry', '#pcl-type');
    await loc('tr').filter({ hasText:'DGA Oil Sample' }).first().waitFor({ state:'visible' });
    return 'Negative gas kept the form open; six combustible gases summed to 60 excluding CO2. Saved DGA sample. Rate-of-rise and diagnostic classification not verified.';
  });

  await report('Post-commissioning warranty date and loading warning', [], async () => {
    await go('postcommissioninglog');
    await loc('.card.card-hover').filter({ hasText:'P5-T1' }).first().click();
    await button('+ Add Entry').click();
    await choose('#pcl-type', 'WARRANTY_MILESTONE');
    // Change after the type handler attaches its listeners.
    assert.ok(await loc('#pcl-sec-warranty').isVisible(), 'Warranty section did not become visible');
    await loc('#pcl-wm-start').waitFor({ state:'visible' });
    await field('#pcl-wm-start', '2025-01-31');
    await field('#pcl-wm-months', 1);
    await loc('#pcl-wm-months').press('Tab');
    await page.waitForFunction(() => document.querySelector('#pcl-wm-expiry')?.value === '2025-02-28');
    await field('#pcl-notes', marker + '-warranty');
    await save('Save Entry', '#pcl-type');
    await button('+ Add Entry').click();
    await choose('#pcl-type', 'LOADING_EVENT');
    await field('#pcl-ld-hrs', 12);
    let dismissed = false;
    const dismiss = async dialog => { dismissed = true; await dialog.dismiss(); };
    page.once('dialog', dismiss);
    try { await button('Save Entry').click(); }
    finally { page.removeListener('dialog', dismiss); }
    assert.equal(dismissed, true);
    assert.equal(await loc('#pcl-type').isVisible(), true);
    await button('Cancel').click();
    return 'January 31 plus one month computed February 28; dismissed the under-24-hour loading warning and form remained open.';
  });

  await report('Dielectric form and type/result filters', ['FVS-0610', 'FVS-0612', 'FVS-0613'], async () => {
    await go('dielectrictest');
    await button('+ New HV Test').first().click();
    await selectSeed('#hvt-tf-sel');
    await choose('#hvt-type-sel', 'ACWT');
    await field('#dielectrictest-testVoltage_kVrms-6', 140);
    await choose('#hvt-result-sel', 'WITHSTAND');
    await field('#dielectrictest-notes-23', marker);
    await save('Save HV Test', '#hvt-add-form');
    await choose('#hvt-filter-type', 'ACWT');
    await choose('#hvt-filter-result', 'PASS');
    const rows = loc('table tbody tr');
    await rows.first().waitFor({ state:'visible' });
    for (const row of await rows.all()) {
      const cells = await row.locator('td').allTextContents();
      assert.ok(cells[2]?.includes('ACWT'));
      assert.ok(cells[5]?.includes('PASS'));
    }
    await choose('#hvt-filter-result', '');
    await choose('#hvt-filter-type', '');
    return 'Saved AC withstand and checked type/result filtered rows. Full grouped create-field rules and transformer filter still require independent coverage.';
  });

  await report('Partial discharge form and calculated verdict', ['FVS-0648', 'FVS-0650'], async () => {
    await go('pdtest');
    await button('+ New PD Test').first().click();
    await selectSeed('#pdt-tf-sel');
    await field('#pdtest-pdAtUm_pC-6', 10);
    await field('#pdtest-pdAt15Um_pC-7', 20);
    await field('#pdtest-observations-12', marker);
    assert.ok((await loc('#pdt-result-preview').innerText()).length > 0);
    await save('Save PD Test', '#pdt-add-form');
    return 'Saved PD levels and observations with a result preview. Voltage bounds, PDIV/PDEV relationship and output encoding remain unverified.';
  });

  await report('Cable test conditional fields and save', ['FVS-0438'], async () => {
    await go('cabletests');
    const row = loc('tr').filter({ hasText:'P5-T1' }).first();
    await row.getByRole('button', { name:'Add Test' }).click();
    await choose('#cbt-type-sel', 'PARTIAL_DISCHARGE');
    assert.equal(await loc('#cbt-grp-pd').isVisible(), true);
    await choose('#cbt-type-sel', 'INSULATION_RESISTANCE');
    assert.equal(await loc('#cbt-grp-ir').isVisible(), true);
    await field('#cabletests-cableId-2', marker);
    await field('#cabletests-insResistance_GOhm-11', 5);
    await choose('#cabletests-result-15', 'PASS');
    await loc('#cabletests-testedById-17').selectOption({ index:1 });
    await save('Save Test', '#cbt-add-form');
    return 'Switched PD and insulation resistance fields and saved an IR test. Derived PI, duplicate and result rules remain unverified.';
  });

  await partial('Remaining diagnostics and post-commissioning field rules',
    'Not tested exhaustively. Relay and bushing measurements, calibration, approvals, DGA analysis and rate-of-rise, field bounds and cross-field rules require dedicated source-linked cases. Partial smoke checks are not field passes.');
}
