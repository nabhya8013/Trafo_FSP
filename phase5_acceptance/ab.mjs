// Browser-driven A/B checks. Read the application's local store only to verify
// what the forms saved. All mutations go through the rendered forms.
export async function run({ page, api, assert, record }) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const rows = table => page.evaluate(name => DB.all(name), table);
  const check = (condition, message) => assert.ok(condition, message);
  const go = async route => {
    const url = new URL(page.url());
    url.hash = '#' + route;
    await page.goto(url.href);
    await page.locator('#app-shell').waitFor({ state: 'visible' });
  };
  const click = async (scope, name) => scope.getByRole('button', { name }).first().click();
  const form = id => page.locator('#' + id);
  const fill = async (selector, value) => page.locator(selector).fill(String(value));
  const select = async (selector, value) => page.locator(selector).selectOption(value);
  const options = selector => page.locator(selector + ' option').evaluateAll(els => els.map(e => e.value));
  const saved = async (table, predicate) => {
    for (let i = 0; i < 60; i++) {
      const found = (await rows(table)).find(predicate);
      if (found) {
        const pending = await page.evaluate(({ table, id }) =>
          DB.filter('actionQueue', q => q.type === table && q.payload?.id === id && q.status !== 'DONE').length,
          { table, id: found.id });
        if (!pending) return found;
      }
      await sleep(100);
    }
    throw Error('No matching saved ' + table);
  };
  const report = async (checkName, requirementIds, fn) => {
    try {
      const evidence = await fn();
      await record({ requirementIds, check: checkName, outcome: 'Partial',
        evidence: 'Partial browser evidence only. ' + evidence });
    } catch (error) {
      await record({ requirementIds: [], check: checkName, outcome: 'Fail',
        evidence: String(error.message || error) + ' | URL: ' + page.url() +
          ' | Screen: ' + (await page.locator('#main-content').innerText().catch(() => '')).slice(0, 250) });
      // Close any outstanding dialog before the next independent screen.
    }
  };
  const tx = (await rows('transformers')).find(t => t.tagNumber === 'P5-T1');
  if (!tx) {
    await record({ requirementIds: [], check: 'A/B browser workflows', outcome: 'Not tested',
      evidence: 'Seeded P5-T1 transformer unavailable.' });
    return;
  }
  const suffix = Date.now().toString(36);
  const ref = 'P5-' + suffix;
  const today = new Date().toISOString().slice(0, 10);
  const dt = today + 'T10:00';

  await report('Dispatch create, edit and en-route reading',
    ['FVS-0098','FVS-0104','FVS-0117','FVS-0118','FVS-0122','FVS-0125','FVS-0127'], async () => {
    await go('/dispatchdata');
    await click(page, /Add Record/);
    const f = form('fdd-form');
    await f.waitFor();
    await select('#fdd-tx', tx.id);
    await fill('#fdd-refno', ref);
    await fill('#fdd-dispdate', today);
    await fill('#fdd-factory-sr', 'FACT-' + suffix);
    await fill('#fdd-pres', '5');
    await fill('#fdd-dp', '-35');
    await fill('#fdd-lengthM', '8');
    await select('#fdd-transport-type', 'MULTI_MODAL');
    check(await page.locator('#fdd-mode-chain').isVisible(), 'Multimodal chain visible');
    const chains = (await options('#fdd-mode-chain')).filter(Boolean);
    check(chains.length, 'Mode chains offered');
    await select('#fdd-mode-chain', chains[0]);
    await click(f, /Add Reading/);
    const row = f.locator('.fdd-er-row').first();
    await row.locator('.er-dt').fill(dt);
    await row.locator('.er-day').fill('20');
    await row.locator('.er-cum').fill('100');
    await row.locator('.er-press').fill('4');
    await row.locator('.er-photo').fill('PHOTO-1');
    await click(f, 'Save Record');
    const r = await saved('factoryDispatchData', x => x.dispatchRefNo === ref);
    check(r.transformerId === tx.id && r.internalPressurePsi === 5 &&
      Math.abs(r.dryAirPressureKpa - 5 * 6.894757293) < 0.0001, 'Pressure conversion');
    check(r.enrouteReadings?.[0]?.pressurePsi === 4 &&
      r.enrouteReadings[0].distanceCumKm === 100 && r.enrouteReadings[0].photoRef === 'PHOTO-1', 'Reading retained');
    const tr = page.locator('tr').filter({ hasText: ref });
    await click(tr, /Edit/);
    await fill('#fdd-notes', 'Updated dispatch');
    await click(form('fdd-form'), 'Save Changes');
    const edited = await saved('factoryDispatchData', x => x.id === r.id && x.notes === 'Updated dispatch');
    check(edited.enrouteReadings?.[0]?.photoRef === 'PHOTO-1', 'Edit preserves reading');
    return 'Created and edited ' + ref + ', checked pressure conversion and retained en-route evidence.';
  });

  await report('Transport configuration and transit phase',
    ['FVS-0128','FVS-0129','FVS-0130','FVS-0131','FVS-0146'], async () => {
    await go('/transportationlog/' + tx.id);
    await click(page, 'Configure Transport');
    const f = form('tl-form');
    await f.waitFor();
    await select('#tl-transport-type', 'ROAD');
    await fill('#tl-dt', dt);
    await fill('#tl-by', 'Browser Inspector');
    await fill('#tl-location', 'Factory');
    await fill('#tl-da-psi', '5');
    await fill('#tl-dp-initial', '-35');
    await fill('#tl-dp-accept', '-25');
    await select('#tl-status', 'COMPLETED');
    await click(f, /Save Entry/);
    const pre = await saved('transportationLogs', x => x.transformerId === tx.id && x.phase === 'PRE_LOADING');
    check(pre.transportType === 'ROAD' && pre.status === 'COMPLETED' && pre.dryAirPressurePsi === 5, 'Preloading saved');
    await click(page, /Transit Reading/);
    await form('tl-form').waitFor();
    await fill('#tl-tank-psi', '4');
    await fill('#tl-amb-temp', '28');
    await fill('#tl-odo', '100');
    await click(form('tl-form'), /Save Entry/);
    const transit = await saved('transportationLogs', x => x.transformerId === tx.id && x.phase === 'IN_TRANSIT');
    check(transit.tankPressurePsi === 4 && transit.distanceCoveredKm === 100, 'Transit readings saved');
    return 'Road pre-loading and transit readings saved. Other mode and phase rules remain unverified.';
  });

  await report('Receipt inspection validation and edit',
    ['FVS-0166','FVS-0170','FVS-0171','FVS-0193','FVS-0206'], async () => {
    await go('/receiptinspection/' + tx.id);
    await click(page, 'New Record');
    const f = form('ri-form');
    await f.waitFor();
    assert.deepEqual(await options('[name="inspectionType"]'),
      ['ON_ARRIVAL', 'PRE_ERECTION', 'MONTHLY_MONITORING', 'DAILY_PRESSURE']);
    for (const type of await options('[name="inspectionType"]')) {
      await select('[name="inspectionType"]', type);
      check(await page.locator('[name="inspectionType"]').inputValue() === type, 'Inspection type selectable');
    }
    await select('[name="inspectionType"]', 'ON_ARRIVAL');
    await fill('[name="inspectionDate"]', today);
    await fill('[name="ambientTempC"]', '30');
    await fill('[name="dewPointC"]', '40');
    await click(f, 'Save Inspection Record');
    check(await f.isVisible(), 'Dew point above ambient rejected');
    await fill('[name="dewPointC"]', '-55');
    await select('[name="check-tankPaint"]', 'FAIL');
    await fill('[name="notes"]', ref);
    await click(f, 'Save Inspection Record');
    const r = await saved('receiptInspections', x => x.notes === ref);
    check(r.transformerId === tx.id && r.overallStatus === 'FAIL' && r.dewPointC === -55, 'Failed checklist retained');
    const tr = page.locator('tr').filter({ hasText: /On Arrival at Site/ }).first();
    await click(tr, 'View');
    await click(page.locator('#modal-overlay'), 'Edit');
    await f.waitFor();
    check(await page.locator('[name="inspectionType"]').inputValue() === 'ON_ARRIVAL', 'Current type retained in edit');
    assert.deepEqual(await options('[name="inspectionType"]'),
      ['ON_ARRIVAL', 'PRE_ERECTION', 'MONTHLY_MONITORING', 'DAILY_PRESSURE']);
    await fill('[name="notes"]', ref + '-edit');
    await click(f, 'Save Inspection Record');
    const edited = await saved('receiptInspections', x => x.id === r.id && x.notes === ref + '-edit');
    check(edited.overallStatus === 'FAIL', 'Failure preserved on edit');
    await record({ requirementIds: ['FVS-0165'], check: 'Receipt inspection type options and edit',
      outcome: 'Partial', evidence: 'All four defined inspection types selectable. ON_ARRIVAL saved and retained in edit with all options available.' });
    return 'Rejected impossible dew point, saved failed accessory and edited notes.';
  });

  await report('Oil receipt and assessment',
    ['FVS-0208','FVS-0209','FVS-0210','FVS-0211','FVS-0212','FVS-0213','FVS-0214','FVS-0218'], async () => {
    await go('/oillog/' + tx.id);
    await click(page, /Log Entry|Log First Entry/);
    const f = form('oillog-add-form');
    await f.waitFor();
    await select('#ol-entry-type', 'OIL_RECEIPT');
    await select('#ol-recv-method', 'DRUMS');
    await fill('[name="vehicleNumber"]', 'DRUM-' + suffix);
    await fill('[name="arrivalDatetime"]', dt);
    await fill('[name="receiptVolumeLitres"]', '1000');
    await fill('[name="drumsTankersCount"]', '5');
    await select('[name="leakageCheck"]', 'FAIL');
    await fill('[name="receiptBdvShots"]', '60,70');
    await fill('[name="preDrainMoisturePpm"]', '10');
    await fill('[name="notes"]', ref);
    await click(f, 'Save Entry');
    const r = await saved('oilLog', x => x.notes === ref && x.entryType === 'OIL_RECEIPT');
    check(r.volumeLitres === 1000 && r.preDrainBdvKv === 65 &&
      r.ceaAcceptance === 'CONDITIONAL' && r.receptionMethod === 'DRUMS', 'Oil receipt assessment');
    return 'Saved drum receipt with two BDV shots and failed leakage; checked average and conditional decision.';
  });

  await report('Oil quality date and duplicate validation',
    ['FVS-0226','FVS-0227','FVS-0229','FVS-0230','FVS-0236','FVS-0238'], async () => {
    await go('/oilquality');
    await click(page, /New Oil Quality Report/);
    const f = form('oq-form');
    await f.waitFor();
    await select('#oq-tf-select', tx.id);
    await fill('[name="reportNo"]', ref);
    await fill('[name="sampleDate"]', today);
    await fill('[name="receivedDate"]', '2020-01-01');
    await click(f, 'Save Report');
    check(await f.isVisible(), 'Out-of-order dates rejected');
    await fill('[name="receivedDate"]', today);
    await select('#oq-source', 'MAIN_TANK');
    await fill('[name="bdvAvgKv"]', '65');
    await fill('[name="waterPpm"]', '12');
    await fill('#oq-bdvShots', '60,70');
    await click(f, 'Save Report');
    const r = await saved('oilQualityTests', x => x.reportNo === ref);
    check(r.transformerId === tx.id && r.sampleSource === 'MAIN_TANK' &&
      r.bdvShots?.length === 2 && r.waterPpm === 12, 'Quality report saved');
    await go('/oilquality');
    await click(page, /New Oil Quality Report/);
    await f.waitFor();
    await select('#oq-tf-select', tx.id);
    await fill('[name="reportNo"]', ref.toLowerCase());
    await click(f, 'Save Report');
    check(await f.isVisible(), 'Duplicate report number rejected');
    await click(f, 'Cancel');
    return 'Saved report, rejected reversed dates and case-insensitive duplicate.';
  });

  await report('Oil treatment completion and independent witness',
    ['FVS-0376','FVS-0377','FVS-0378','FVS-0379','FVS-0381','FVS-0383','FVS-0391','FVS-0392'], async () => {
    await go('/oiltreatment/' + tx.id);
    await click(page, /Log Session|Log First Session/);
    const f = form('otl-add-form');
    await f.waitFor();
    await select('[name="treatment_type"]', 'FILTRATION');
    await select('[name="status"]', 'COMPLETED');
    await fill('[name="startTime"]', today + 'T00:00');
    await fill('[name="endTime"]', today + 'T01:00');
    const users = (await options('[name="operatorId"]')).filter(Boolean);
    check(users.length, 'Operator available');
    await select('[name="operatorId"]', users[0]);
    await select('#otl-witness', users[0]);
    await fill('[name="finalBDV_kV"]', '65');
    await fill('[name="finalMoisture_ppm"]', '8');
    await fill('[name="notes"]', ref);
    await click(f, 'Save Log');
    check(await f.isVisible(), 'Same operator and witness rejected');
    await select('#otl-witness', '');
    await click(f, 'Save Log');
    const r = await saved('oilTreatmentLogs', x => x.notes === ref);
    check(r.status === 'COMPLETED' && r.finalBDV_kV === 65 &&
      r.finalMoisture_ppm === 8 && r.duration_hrs === 1, 'Treatment readings and duration');
    return 'Rejected self-witness and saved completed filtration with calculated duration.';
  });
}
