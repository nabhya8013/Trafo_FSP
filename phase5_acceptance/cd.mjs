/** Browser checks for C/D. Broad source rows remain unverified unless all their rules are tested. */
export async function run({ page, api, assert, record }) {
  const route = async path => {
    const url = new URL(page.url());
    url.hash = '/' + path;
    await page.goto(url.href);
  };
  const loc = s => page.locator(s);
  const fill = (s, v) => loc(s).fill(v);
  const select = (s, v) => loc(s).selectOption(v);
  const button = name => page.getByRole('button', { name, exact: true });
  const click = name => button(name).click();
  const modal = () => loc('#modal-body');
  const toast = async text => {
    await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout: 8000 });
  };
  // Read-only observation of the application's synced records. All writes use the forms.
  const saved = async (table, fields) => {
    try { await page.waitForFunction(({ table, fields }) => {
      const row = DB.all(table).find(r => Object.entries(fields).every(([k,v]) => r[k] === v));
      if (!row) return false;
      return !DB.filter('actionQueue', q => q.type === table && q.payload?.id === row.id && q.status !== 'DONE').length;
    }, { table, fields }, { timeout: 20000 }); } catch (error) {
      const state = await page.evaluate(table => ({ rows: DB.all(table).slice(-3).map(r => ({ id: r.id, serverVersion: r.serverVersion })), queue: DB.filter('actionQueue', q => q.type === table && q.status !== 'DONE').map(q => ({ status: q.status, error: q.errorMessage, detail: q.errorDetail })) }), table);
      throw Error(error.message + ' ' + JSON.stringify({ fields, state }));
    }
  };
  let tid;
  const requirements = {
    'C foundation create, reject contradictory pass, edit': ['FVS-0253', 'FVS-0256', 'FVS-0261'],
    'C tank humidity validation and edit': ['FVS-0297'],
    'D pre-commissioning vector mismatch and humidity': ['FVS-0425', 'FVS-0430', 'FVS-0436'],
    'D vacuum prerequisite override and session chronology': ['FVS-0398', 'FVS-0399'],
    'D charging clearance cannot issue own incomplete draft': ['FVS-0587']
  };
  const partial = async (check, fn) => {
    try {
      await fn();
      record({ requirementIds: requirements[check] || [], check, outcome: 'Partial',
        evidence: 'Browser actions and assertions in the named check completed and saved records cleared the sync queue. Full field rules and remaining options are unverified.' });
    } catch (error) {
      record({ requirementIds: requirements[check] || [], check, outcome: 'Fail', evidence: String(error.message || error).slice(0, 1200) });
      await page.reload();
      await loc('#app-shell').waitFor({ state: 'visible' });
    }
  };
  await partial('C foundation create, reject contradictory pass, edit', async () => {
    await route('foundation-checks');
    await click('+ New Check');
    const option = loc('#fc-transformerId option').filter({ hasText: 'P5-T1' });
    tid = await option.getAttribute('value');
    assert(tid);
    await select('#fc-transformerId', tid);
    await select('#fc-checkType', 'PRE_PLACEMENT');
    await select('#fc-overallStatus', 'PASS');
    await select('#fc-surfaceCondition', 'CRACKED');
    await click('Save Check');
    await toast('cannot be recorded as Pass');
    assert(await loc('#fc-form').isVisible());
    await select('#fc-surfaceCondition', 'DRY_CLEAN');
    await fill('#fc-flatnessMm', '2');
    const note = 'P5 browser foundation ' + Date.now();
    await fill('#fc-notes', note);
    await click('Save Check');
    await saved('foundationChecks', { transformerId: tid, notes: note, flatnessMm: 2 });
    // Locate the new row by its edit action through the transformer-scoped screen.
    await route('foundation-checks/' + tid);
    await loc('tbody').getByRole('button', { name: 'View', exact: true }).first().click();
    await click('Edit');
    await loc('#fc-form[data-edit-id]').waitFor({ state: 'visible' });
    await fill('#fc-notes', note + ' edited');
    await click('Save Check');
    await saved('foundationChecks', { transformerId: tid, notes: note + ' edited' });
  });
  // Resolve the seeded transformer without relying on a successful foundation save.
  if (!tid) {
    await route('foundation-checks');
    await click('+ New Check');
    tid = await loc('#fc-transformerId option').filter({ hasText: 'P5-T1' }).getAttribute('value');
    await click('Cancel');
  }
  await partial('C tank humidity validation and edit', async () => {
    await route('tank-checks');
    await click('+ New Check');
    await select('#tc-f-transformer', tid);
    await select('#tc-f-type', 'PRE_UNLOADING');
    await select('#tc-f-status', 'PASS');
    await fill('#tc-f-humidity', '101');
    await click('Save Check');
    await toast('Relative humidity must be between 0 and 100%');
    await fill('#tc-f-humidity', '65');
    const note = 'P5 browser tank ' + Date.now();
    await fill('#tc-f-obs', note);
    await click('Save Check');
    await saved('tankChecks', { transformerId: tid, observations: note, humidityPct: 65 });
    await route('tank-checks/' + tid);
    await loc('tbody').getByRole('button', { name: 'View', exact: true }).first().click();
    await click('Edit');
    await loc('#modal-body button.btn-primary[data-edit-id]').waitFor({ state: 'visible' });
    await fill('#tc-f-obs', note + ' edited');
    await click('Save Check');
    await saved('tankChecks', { transformerId: tid, observations: note + ' edited' });
  });
  await partial('D pre-commissioning vector mismatch and humidity', async () => {
    await route('precommtests/' + tid);
    await loc('.card').filter({ hasText: 'Vector Group Verification' }).filter({ has: button('+ Add') }).getByRole('button', { name: '+ Add', exact: true }).click();
    // Sequence controls can prevent opening this type on an incomplete transformer.
    await loc('#pct-type').waitFor({ state: 'visible' });
    assert.equal(await loc('#pct-type').inputValue(), 'VECTOR_GROUP');
    await select('#pct-result', 'PASS');
    await select('#pct-vg-match', 'NO');
    await fill('#pct-humidity', '50');
    await click('Save Test Record');
    await toast('Vector group mismatch cannot be recorded as PASS');
    await select('#pct-vg-match', 'YES');
    await click('Save Test Record');
    await saved('preCommTests', { transformerId: tid, testType: 'VECTOR_GROUP', overallResult: 'PASS' });
  });
  await partial('D vacuum prerequisite override and session chronology', async () => {
    await route('vacuumprocessing/' + tid);
    await click('+ New Log');
    await loc('#vp-override-reason').waitFor({ state: 'visible' });
    await click('Override & Proceed');
    await toast('Override reason is mandatory');
    await fill('#vp-override-reason', 'Phase 5 isolated browser acceptance fixture');
    await click('Override & Proceed');
    await loc('#vp-form').waitFor({ state: 'visible' });
    const options = await loc('#vp-process-type option').evaluateAll(opts => opts.map(o => o.value));
    assert(options.includes('NAS_FILTRATION') && options.includes('OIL_FILLING') && options.includes('VACUUM_FINAL'));
    await select('#vp-process-type', 'VACUUM_INITIAL');
    await select('#vacuumprocessing-status-2', 'COMPLETED');
    await fill('#vacuumprocessing-startTime-3', '2026-01-02T10:00');
    await fill('#vacuumprocessing-endTime-4', '2026-01-02T09:00');
    await click('Save Log Entry');
    await toast('End time must be after start time');
    await fill('#vacuumprocessing-endTime-4', '2026-01-02T12:00');
    const note = 'P5 vacuum ' + Date.now();
    await fill('[name="notes"]', note);
    await click('Save Log Entry');
    await saved('vacuumLogs', { transformerId: tid, processType: 'VACUUM_INITIAL', notes: note });
  });
  await partial('D charging clearance cannot issue own incomplete draft', async () => {
    await route('charging-clearances/' + tid);
    await click('+ New Clearance');
    const num = await loc('#cc-clearanceNumber').inputValue();
    await select('#cc-status', 'PENDING');
    await fill('#cc-notes', 'P5 incomplete clearance');
    await modal().getByRole('button', { name: 'Save', exact: true }).click();
    await saved('chargingClearances', { transformerId: tid, clearanceNumber: num });
    await route('charging-clearances/' + tid);
    await loc('tbody tr').filter({ hasText: num }).getByRole('button', { name: 'View', exact: true }).click();
    // The author must not be offered issuance of their own clearance.
    assert.equal(await button('Issue Clearance').count(), 0);
    await click('Edit');
    await loc('#cc-form[data-edit-id]').waitFor({ state: 'visible' });
    await fill('#cc-notes', 'P5 incomplete clearance edited');
    await modal().getByRole('button', { name: 'Save', exact: true }).click();
    await saved('chargingClearances', { clearanceNumber: num, notes: 'P5 incomplete clearance edited' });
  });
  record({ requirementIds: [], check: 'C/D remaining fields, options and independent approval',
    outcome: 'Not tested', evidence: 'Erection log, device checks, T&P inventory/readiness, bushing rows, commissioning checklist and independent reviewer transitions require dedicated cases. No complete field-rule coverage claimed.' });
}
