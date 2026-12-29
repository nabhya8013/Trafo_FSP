import { readRecord } from './postgres.mjs';

// All mutations go through the rendered forms. The database is read independently
// after sync so array order, keys, types and omitted blank rows are observable.
export async function run({ page, assert, record }) {
  // Offset this browser workload from the other concurrently running groups.
  await new Promise(resolve => setTimeout(resolve, 90_000));
  const loc = selector => page.locator(selector);
  const fill = (selector, value) => loc(selector).fill(String(value));
  const select = (selector, value) => loc(selector).selectOption(value);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const route = async path => {
    const url = new URL(page.url());
    url.hash = '/' + path;
    await page.goto(url.href);
  };
  const tid = await page.evaluate(() => DB.all('transformers').find(t => t.tagNumber === 'P5-T1')?.id);
  assert(tid, 'Missing seeded transformer');
  const stamp = () => 'P5 rows ' + Date.now();
  async function stored(type, fields) {
    await page.waitForFunction(({ type, fields }) => {
      const row = DB.all(type).find(r => Object.entries(fields).every(([k, v]) => r[k] === v));
      return row && !DB.filter('actionQueue', q => q.type === type && q.payload?.id === row.id && q.status !== 'DONE').length;
    }, { type, fields }, { timeout: 20000 });
    const id = await page.evaluate(({ type, fields }) =>
      DB.all(type).find(r => Object.entries(fields).every(([k, v]) => r[k] === v)).id, { type, fields });
    const db = readRecord(id);
    const payload = { ...db.payload, transformerId: db.transformerId };
    for (const [key, value] of Object.entries(fields)) assert.deepEqual(payload[key], value);
    return payload;
  }
  async function check(ids, name, fn) {
    try {
      await fn();
      record({ requirementIds: ids, check: name, outcome: 'Partial',
        evidence: 'Chromium form entry and PostgreSQL payload shape verified for the sampled rows. Remaining cases are unverified.' });
    } catch (error) {
      record({ requirementIds: [], check: name, outcome: 'Fail', evidence: String(error.stack || error).slice(0, 1800) });
      await page.reload();
      await loc('#app-shell').waitFor();
    }
  }

  await check(['FVS-0279','FVS-0280','FVS-0281','FVS-0282'], 'T&P four transfer slots retain distinct values', async () => {
    await route('tpchecks/' + tid);
    await click('+ New Check');
    for (const i of [0, 2]) {
      await fill('#ot-cap-' + i, 10 + i);
      await fill('#ot-start-' + i, '2026-01-0' + (i + 1));
      await fill('#ot-end-' + i, '2026-01-0' + (i + 2));
      await fill('#ot-bdv-' + i, 60 + i);
      await fill('#ot-ppm-' + i, 3 + i);
    }
    const note = stamp();
    await fill('#tpc-remarks', note);
    await click('Save Readiness Check');
    const row = await stored('tpReadinessChecks', { transformerId: tid, remarks: note });
    assert.deepEqual(row.oilTransfers, [0,1,2,3].map(i => ({
      tank: 'Tank-' + (i + 1), capacity: i % 2 === 0 ? 10 + i : null,
      startDate: i % 2 === 0 ? '2026-01-0' + (i + 1) : null,
      endDate: i % 2 === 0 ? '2026-01-0' + (i + 2) : null,
      bdv: i % 2 === 0 ? 60 + i : null, ppm: i % 2 === 0 ? 3 + i : null
    })));
  });

  await check(['FVS-0310','FVS-0311','FVS-0312','FVS-0313','FVS-0314','FVS-0315','FVS-0316'],
    'Bushing generated rows preserve order and computed results', async () => {
    await route('bushingtest');
    await click('+ New Assessment');
    await select('#bt-transformer', tid);
    await fill('#bt-bushing-count', 2);
    await click('Generate Rows');
    const rows = loc('.bt-bushing-row');
    while (await rows.count() > 2) await rows.last().getByRole('button', { name: 'Remove', exact: true }).click();
    assert.equal(await rows.count(), 2);
    for (let i = 0; i < 2; i++) {
      const row = rows.nth(i);
      for (const [selector, value] of Object.entries({
        '.bt-b-tag': 'HV-' + (i + 1), '.bt-b-kv': 220, '.bt-b-fc1': 250,
        '.bt-b-mc1': i ? 280 : 255, '.bt-b-ftd1': 0.25, '.bt-b-mtd1': i ? 0.8 : 0.3
      })) await row.locator(selector).fill(String(value));
    }
    const note = stamp();
    await fill('#bt-notes', note);
    await click('Save Assessment');
    const row = await stored('bushingTests', { transformerId: tid, notes: note });
    assert.equal(row.bushings.length, 2);
    for (let i = 0; i < 2; i++) {
      const b = row.bushings[i];
      assert.equal(b.tag, 'HV-' + (i + 1));
      assert.equal(b.voltageClass, 220);
      assert.equal(b.factoryC1, 250);
      assert.equal(b.measuredC1, i ? 280 : 255);
      assert.equal(b.deltaC1Pct, i ? 12 : 2);
      assert.equal(b.factoryTanDeltaC1, 0.25);
      assert.equal(b.measuredTanDeltaC1, i ? 0.8 : 0.3);
      assert.equal(b.result, i ? 'FAIL' : 'PASS');
    }
  });

  await check(['FVS-0324','FVS-0336','FVS-0337','FVS-0338'], 'Device atmospheric and exposure row shapes', async () => {
    await route('erectiondevicechecks/' + tid);
    await click('+ New Check');
    for (const i of [0, 2]) {
      await fill('#edc-atm-date-' + i, '2026-01-0' + (i + 1));
      await fill('#edc-atm-rh-' + i, 50 + i);
      await fill('#edc-atm-dewpt-' + i, 12 + i);
      await select('#edc-atm-wx-' + i, i ? 'CLOUDY' : 'SUNNY');
      await fill('#edc-exp-date-' + i, '2026-01-0' + (i + 1));
      await fill('#edc-exp-desc-' + i, 'Work ' + i);
      await fill('#edc-exp-hrs-' + i, 2 + i);
    }
    const note = stamp();
    await fill('#edc-remarks', note);
    await click('Save Device Check');
    const row = await stored('erectionDeviceChecks', { transformerId: tid, remarks: note });
    assert.equal(row.atmosphericLog.length, 2);
    assert.equal(row.exposureLog.length, 2);
    for (const [j, i] of [0, 2].entries()) {
      assert.deepEqual(row.exposureLog[j], { date: '2026-01-0' + (i + 1), description: 'Work ' + i, exposureHrs: 2 + i });
      assert.equal(row.atmosphericLog[j].rh, 50 + i);
      assert.equal(row.atmosphericLog[j].dewPointC, 12 + i);
      assert.equal(row.atmosphericLog[j].weather, i ? 'CLOUDY' : 'SUNNY');
    }
  });

  await check(['FVS-0436'], 'Pre-commissioning bushing voltage grid retains separate keys', async () => {
    await route('precommtests/' + tid);
    // The measurement format requires a completed pre-erection bushing test.
    await loc('.card').filter({ hasText: 'Bushing Pre-Erection Test' })
      .getByRole('button', { name: '+ Add', exact: true }).click();
    await loc('#pct-type').waitFor({ state: 'visible' });
    await select('#pct-result', 'PASS');
    const prerequisite = stamp() + ' prerequisite';
    await fill('#pct-remarks', prerequisite);
    await click('Save Test Record');
    await stored('preCommTests', { transformerId: tid, testType: 'BUSHING_PRE_ERECT', remarks: prerequisite });
    await route('precommtests/' + tid);
    await loc('.card').filter({ hasText: 'Bushing Capacitance & Tan Delta Test Format' })
      .getByRole('button', { name: '+ Add', exact: true }).click();
    await loc('#pct-type').waitFor({ state: 'visible' });
    assert.equal(await loc('#pct-type').inputValue(), 'BUSHING_CAP_TANDELTA');
    await select('#pct-result', 'PASS');
    await fill('#pct-bctd-b1-slno', 'B-001');
    await fill('#pct-bctd-b3-slno', 'B-003');
    for (const [b, kv, cap, td] of [[1,2,250,0.25],[1,10,255,0.3],[3,5,310,0.4]]) {
      await fill('#pct-bctd-b' + b + '-' + kv + 'kv-cap', cap);
      await fill('#pct-bctd-b' + b + '-' + kv + 'kv-td', td);
    }
    const note = stamp();
    await fill('#pct-remarks', note);
    await click('Save Test Record');
    const row = await stored('preCommTests', { transformerId: tid, testType: 'BUSHING_CAP_TANDELTA', remarks: note });
    const raw = JSON.parse(row.rawData);
    assert.equal(raw['pct-bctd-b1-slno'], 'B-001');
    assert.equal(raw['pct-bctd-b3-slno'], 'B-003');
    for (const [key, value] of Object.entries({
      'pct-bctd-b1-2kv-cap': '250', 'pct-bctd-b1-2kv-td': '0.25',
      'pct-bctd-b1-10kv-cap': '255', 'pct-bctd-b1-10kv-td': '0.3',
      'pct-bctd-b3-5kv-cap': '310', 'pct-bctd-b3-5kv-td': '0.4'
    })) assert.equal(raw[key], value);
    assert.equal(raw['pct-bctd-b2-2kv-cap'], undefined);
  });
}
