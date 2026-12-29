import { readRecord } from './postgres.mjs';

// Browser form interactions and PostgreSQL readback. All evidence is partial.
export async function run({ page, assert, record }) {
  const rows = table => page.evaluate(t => DB.all(t), table);
  const tx = (await rows('transformers')).find(r => r.tagNumber === 'P5-T1');
  assert(tx, 'Seed transformer missing');
  const suffix = Date.now().toString(36);
  const today = new Date().toISOString().slice(0, 10);
  const go = async route => {
    const url = new URL(page.url());
    url.searchParams.set('visit', String(Date.now()));
    url.hash = '#' + route;
    await page.goto(url.href);
    await page.locator('#app-shell').waitFor();
    await page.locator('.page-title').first().waitFor();
  };
  const click = (scope, name) => scope.getByRole('button', { name }).first().click();
  const fill = (selector, value) => page.locator(selector).fill(String(value));
  const select = (selector, value) => page.locator(selector).selectOption(value);
  const options = selector => page.locator(selector + ' option').evaluateAll(es => es.map(e => e.value));
  const saved = async (table, predicate) => {
    for (let i = 0; i < 100; i++) {
      const row = (await rows(table)).find(predicate);
      if (row && !(await page.evaluate(({ table, id }) =>
        DB.filter('actionQueue', q => q.type === table && q.payload?.id === id && q.status !== 'DONE').length,
        { table, id: row.id }))) {
        return { row, payload: readRecord(row.id).payload };
      }
      await page.waitForTimeout(100);
    }
    throw Error('No synchronized ' + table);
  };
  const report = async (check, ids, fn) => {
    try {
      const evidence = await fn();
      record({ requirementIds: ids, check, outcome: 'Partial', evidence });
    } catch (error) {
      record({ requirementIds: [], check, outcome: 'Fail', evidence: String(error.message) });
    }
  };

  await report('Dispatch repeating readings and mode chain', [
    'FVS-0104','FVS-0105','FVS-0122','FVS-0123','FVS-0124','FVS-0125','FVS-0126'
  ], async () => {
    await go('/dispatchdata');
    await click(page, /Add Record/);
    const form = page.locator('#fdd-form');
    await form.waitFor();
    await select('#fdd-tx', tx.id);
    const ref = 'ROWS-' + suffix;
    await fill('#fdd-refno', ref);
    await fill('#fdd-dispdate', today);
    assert.deepEqual(await options('#fdd-transport-type'), ['SINGLE_MODE','MULTI_MODAL']);
    await select('#fdd-transport-type', 'MULTI_MODAL');
    assert(await page.locator('#fdd-mode-chain').isVisible());
    const chains = ['', 'Road → Sea → Road → Destination', 'Road → Sea → Rail → Road → Destination',
      'Road → Air → Road → Destination', 'Other'];
    assert.deepEqual(await options('#fdd-mode-chain'), chains);
    await click(form, 'Save Record');
    assert(await form.isVisible(), 'Missing chain must block save');
    await select('#fdd-mode-chain', chains[2]);
    await select('#fdd-transport-type', 'SINGLE_MODE');
    assert(!(await page.locator('#fdd-mode-chain').isVisible()));
    await select('#fdd-transport-type', 'MULTI_MODAL');
    await select('#fdd-mode-chain', chains[2]);
    for (let i = 0; i < 3; i++) await click(form, /Add Reading/);
    const readings = form.locator('.fdd-er-row');
    assert.equal(await readings.count(), 3);
    for (let i = 0; i < 3; i++) {
      const row = readings.nth(i);
      await row.locator('.er-dt').fill(today + 'T10:00');
      await row.locator('.er-day').fill(String(10 + i));
      await row.locator('.er-cum').fill(String(100 + i));
      await row.locator('.er-press').fill(String(3 + i));
      await row.locator('.er-photo').fill('PHOTO-' + i);
    }
    await readings.nth(1).getByTitle('Remove').click();
    assert.equal(await readings.count(), 2);
    await readings.first().locator('.er-press').fill('8');
    await click(form, 'Save Record');
    assert(await form.isVisible(), 'Out-of-range pressure must block save');
    await readings.first().locator('.er-press').fill('3');
    await click(form, 'Save Record');
    const { row, payload } = await saved('factoryDispatchData', r => r.dispatchRefNo === ref);
    assert.equal(payload.modeChain, chains[2]);
    assert.equal(payload.transportType, 'MULTI_MODAL');
    assert.deepEqual(payload.enrouteReadings.map(r => [r.distanceDayKm,r.distanceCumKm,r.pressurePsi,r.photoRef]),
      [[10,100,3,'PHOTO-0'],[12,102,5,'PHOTO-2']]);
    assert.equal(payload.enrouteReadings[1].pressureKpa, undefined, 'Store PSI once');
    await click(page.locator('tr').filter({ hasText: ref }), /Edit/);
    await form.waitFor();
    assert.equal(await readings.count(), 2);
    assert.equal(await readings.nth(1).locator('.er-photo').inputValue(), 'PHOTO-2');
    return 'PostgreSQL dispatch ' + row.id + ' retained two ordered readings after removal, pressure conversion and route. Edit reopened both. Missing chain and invalid pressure blocked.';
  });

  await report('Receipt accessory option shape and persistence',
    Array.from({ length: 12 }, (_, i) => 'FVS-' + String(193 + i).padStart(4, '0')), async () => {
    await go('/receiptinspection/' + tx.id);
    await click(page, 'New Record');
    const form = page.locator('#ri-form');
    await form.waitFor();
    const keys = ['tankPaint','pressureGauge','oilLevelIndicator','valves','conservator','radiators',
      'bushings','gaskets','earthingPads','liftingLugs','nameplate','leakage'];
    assert.equal(await form.locator('select[name^="check-"]').count(), keys.length);
    const expected = {};
    for (const [i, key] of keys.entries()) {
      const selector = '#ri-check-' + key;
      assert.deepEqual(await options(selector), ['', 'OK','ATTENTION','FAIL','NA']);
      expected[key] = ['OK','ATTENTION','FAIL','NA'][i % 4];
      await select(selector, expected[key]);
    }
    const note = 'Receipt rows ' + suffix;
    await fill('[name="inspectionDate"]', today);
    await fill('[name="notes"]', note);
    await click(form, 'Save Inspection Record');
    const { row, payload } = await saved('receiptInspections', r => r.notes === note);
    assert.deepEqual(payload.accessoryChecks, expected);
    assert.equal(payload.overallStatus, 'FAIL');
    return 'PostgreSQL receipt ' + row.id + ' retained all 12 keyed selections and derived FAIL. Each option inventory checked.';
  });

  await report('Oil quality options and BDV list shape',
    ['FVS-0230','FVS-0231','FVS-0238'], async () => {
    await go('/oilquality');
    await click(page, /New Oil Quality Report/);
    const form = page.locator('#oq-form');
    await form.waitFor();
    await select('#oq-tf-select', tx.id);
    assert.deepEqual(await options('#oq-source'), ['', 'MAIN_TANK','OLTC','CONSERVATOR','TANKER','DRUM','OTHER']);
    assert.deepEqual(await options('[name="appearance"]'), ['', 'CLEAR','CLOUDY','TURBID','SEDIMENT']);
    assert.deepEqual(await options('[name="sampleMethod"]'), ['BOTTOM','MID','TOP','ONLINE']);
    await select('#oq-source', 'OLTC');
    await select('[name="appearance"]', 'CLOUDY');
    await select('[name="sampleMethod"]', 'TOP');
    const ref = 'OQ-ROWS-' + suffix;
    await fill('[name="reportNo"]', ref);
    await fill('[name="sampleDate"]', today);
    await fill('[name="receivedDate"]', today);
    await fill('#oq-bdvShots', '60,101');
    await click(form, 'Save Report');
    assert(await form.isVisible(), 'Invalid BDV shot must block save');
    await fill('#oq-bdvShots', '60, 65, 70');
    await click(form, 'Save Report');
    const { row, payload } = await saved('oilQualityTests', r => r.reportNo === ref);
    assert.deepEqual(payload.bdvShots, [60,65,70]);
    assert.equal(payload.bdvAvgKv, 65);
    assert.equal(payload.sampleSource, 'OLTC');
    assert.equal(payload.appearance, 'CLOUDY');
    assert.equal(payload.sampleMethod, 'TOP');
    return 'PostgreSQL oil quality ' + row.id + ' retained three shots, average and selections. Out-of-range shot blocked.';
  });
}
