import { readRecord } from './postgres.mjs';

export async function run({ page, api, assert, record }) {
  const rows = table => page.evaluate(t => DB.all(t), table);
  const tx = (await rows('transformers')).find(t => t.tagNumber === 'P5-T1');
  if (!tx) {
    await record({ requirementIds: [], check: 'A/B extra', outcome: 'Not tested', evidence: 'Seed transformer missing.' });
    return;
  }
  const go = async route => {
    const url = new URL(page.url());
    url.searchParams.set('visit', String(Date.now()));
    url.hash = '#' + route;
    await page.goto(url.href);
    await page.locator('#app-shell').waitFor();
    await page.locator('.page-title').first().waitFor();
  };
  const button = (scope, name) => scope.getByRole('button', { name }).first().click();
  const fill = (selector, value) => page.locator(selector).fill(String(value));
  const select = (selector, value) => page.locator(selector).selectOption(value);
  const options = selector => page.locator(selector + ' option').evaluateAll(es => es.map(e => e.value));
  const sleep = () => new Promise(resolve => setTimeout(resolve, 100));
  const saved = async (table, predicate) => {
    for (let i = 0; i < 80; i++) {
      const row = (await rows(table)).find(predicate);
      if (row) {
        const pending = await page.evaluate(({ table, id }) =>
          DB.filter('actionQueue', q => q.type === table && q.payload?.id === id && q.status !== 'DONE').length,
        { table, id: row.id });
        if (!pending) return row;
      }
      await sleep();
    }
    throw Error('No synchronized ' + table + ' record');
  };
  // Read the actual PostgreSQL row after the browser queue has drained.
  const readback = async row => {
    assert.match(row.id, /^[0-9a-f-]{36}$/i);
    return readRecord(row.id).payload;
  };
  const verify = async (table, predicate, fields) => {
    const row = await saved(table, predicate);
    const payload = await readback(row);
    // Sync stores the application's fields in the record payload.
    for (const [key, value] of Object.entries(fields)) {
      assert.deepEqual(row[key], value, 'Browser ' + key);
      assert.deepEqual(payload[key], value, 'PostgreSQL ' + key);
    }
    return row;
  };
  const failure = async (check, error) => record({ requirementIds: [], check, outcome: 'Fail',
    evidence: String(error.message || error) + ' | ' + page.url() });
  const suffix = Date.now().toString(36);
  const dt = new Date(Date.now() - 86400000).toISOString().slice(0, 10) + 'T10:00';
  const modes = [
    ['MULTIMODAL_SEA', ['PRE_LOADING','LEG_ROAD_TO_PORT','LEG_SHIP_LOADING','LEG_AT_SEA','LEG_PORT_UNLOADING','LEG_ROAD_TO_SITE','AT_DESTINATION','AFTER_UNLOADING']],
    ['MULTIMODAL_RAIL', ['PRE_LOADING','LEG_ROAD_TO_RAIL','LEG_RAIL','LEG_ROAD_TO_PORT','LEG_SHIP_LOADING','LEG_AT_SEA','LEG_PORT_UNLOADING','LEG_ROAD_TO_SITE','AT_DESTINATION','AFTER_UNLOADING']],
    ['AIR', ['PRE_LOADING','LEG_ROAD_TO_AIRPORT','LEG_AIR','LEG_AIRPORT_TO_SITE','AT_DESTINATION','AFTER_UNLOADING']],
    ['ROAD', ['PRE_LOADING','IN_TRANSIT','AT_DESTINATION','AFTER_UNLOADING']]
  ];
  const labels = {
    PRE_LOADING: 'Pre-Loading (Factory)', IN_TRANSIT: 'In Transit (Road)',
    LEG_ROAD_TO_PORT: 'Leg 1 — Road to Port', LEG_SHIP_LOADING: 'Leg 2 — Ship Loading at Port',
    LEG_AT_SEA: 'Leg 3 — In Transit (Sea)', LEG_PORT_UNLOADING: 'Leg 4 — Port Unloading',
    LEG_ROAD_TO_SITE: 'Leg 5 — Road to Final Site', LEG_ROAD_TO_RAIL: 'Leg 1 — Road to Rail Head',
    LEG_RAIL: 'Leg 2 — Rail Transit', LEG_ROAD_TO_AIRPORT: 'Leg 1 — Road to Airport',
    LEG_AIR: 'Leg 2 — Air Transit', LEG_AIRPORT_TO_SITE: 'Leg 3 — Airport to Site',
    AT_DESTINATION: 'Arrival at Site (Pre-Unload)', AFTER_UNLOADING: 'After Unloading & Placement'
  };
  const transportEvidence = [];
  for (const [mode, phases] of modes) {
    try {
      await go('/transportationlog/' + tx.id);
      const card = phase => page.locator('.card.csp-style-b8658a5072').filter({ hasText: labels[phase] });
      if (mode === modes[0][0]) await button(page, 'Configure Transport');
      else await button(card('PRE_LOADING'), 'Edit');
      await page.locator('#tl-form').waitFor();
      await select('#tl-transport-type', mode);
      await fill('#tl-dt', dt);
      await fill('#tl-by', 'Phase 5 inspector');
      await fill('#tl-notes', suffix + '-' + mode);
      await select('#tl-status', 'COMPLETED');
      if (mode === 'MULTIMODAL_SEA') {
        await fill('#tl-dp-initial', '-20');
        await fill('#tl-dp-accept', '-25');
        await button(page.locator('#tl-form'), /Save Entry|Update Entry/);
        assert(await page.locator('#tl-form').isVisible(), 'Excess dew point must block completion');
        await fill('#tl-dp-initial', '-35');
      }
      await button(page.locator('#tl-form'), /Save Entry|Update Entry/);
      const pre = await verify('transportationLogs', r => r.transformerId === tx.id && r.phase === 'PRE_LOADING' && r.notes === suffix + '-' + mode,
        { phase: 'PRE_LOADING', transportType: mode, performedBy: 'Phase 5 inspector' });
      await page.locator('#tl-form').waitFor({ state: 'hidden' });
      for (const phase of phases.slice(1)) {
        await button(card(phase), /\+ Log|Edit/);
        await page.locator('#tl-form').waitFor();
        await fill('#tl-dt', dt);
        await fill('#tl-by', 'Phase 5 inspector');
        const note = suffix + '-' + mode + '-' + phase;
        await fill('#tl-notes', note);
        await select('#tl-status', 'COMPLETED');
        const details = {};
        for (const input of await page.locator('#tl-form input[id^="tl-specific-"]').all()) {
          const key = (await input.getAttribute('id')).replace('tl-specific-', '');
          details[key] = 'REF-' + key;
          await input.fill(details[key]);
        }
        if (await page.locator('#tl-leg-shock').count()) {
          await fill('#tl-leg-shock', '1.2');
          await fill('#tl-leg-tilt', '2');
          await select('#tl-leg-review', 'ACCEPTABLE');
          await fill('#tl-leg-ref', 'PHOTO-' + suffix);
        }
        if (await page.locator('#tl-tank-psi').count()) {
          await fill('#tl-tank-psi', '4');
          await fill('#tl-amb-temp', '28');
          await fill('#tl-odo', '100');
        }
        await button(page.locator('#tl-form'), /Save Entry|Update Entry/);
        const fields = { phase, performedBy: 'Phase 5 inspector' };
        if (Object.keys(details).length) fields.legDetails = details;
        const row = await verify('transportationLogs', r => r.transformerId === tx.id && r.notes === note, fields);
        transportEvidence.push(mode + '/' + phase + ' ' + row.id);
        await page.locator('#tl-form').waitFor({ state: 'hidden' });
      }
      transportEvidence.push(mode + '/PRE_LOADING ' + pre.id);
    } catch (error) { await failure('Transport ' + mode, error); }
  }
  if (transportEvidence.length) await record({ requirementIds: ['FVS-0163'], check: 'Transport phase form saves', outcome: 'Partial',
    evidence: 'PostgreSQL verified phase, performer and available leg details. Mode verified on pre-loading; shared phases were edited across modes. ' +
      transportEvidence.join('; ') + '. Full field rules and all invalid cases remain unverified.' });

  const types = ['OIL_RECEIPT','SAMPLE','FILTRATION','TOP_UP','DRAIN','REPLACEMENT',
    'DEGASSING','DEHYDRATION','RECONDITIONING','REGENERATION','HOT_OIL_CIRCULATION'];
  const oilEvidence = [];
  for (const type of types) {
    try {
      await go('/oillog/' + tx.id);
      await button(page, /Log Entry|Log First Entry/);
      const form = page.locator('#oillog-add-form');
      await form.waitFor();
      assert.deepEqual(await options('#ol-entry-type'), types);
      await select('#ol-entry-type', type);
      await fill('[name="recordedAt"]', dt);
      const note = suffix + '-oil-' + type;
      await fill('[name="notes"]', note);
      let fields = { entryType: type };
      if (type === 'OIL_RECEIPT') {
        await select('#ol-recv-method', 'DRUMS');
        await fill('[name="vehicleNumber"]', 'DRUM-' + suffix);
        await fill('[name="arrivalDatetime"]', dt);
        await fill('[name="receiptVolumeLitres"]', '1000');
        await fill('[name="drumsTankersCount"]', '5');
        await select('[name="leakageCheck"]', 'FAIL');
        await fill('[name="receiptBdvShots"]', '60,70');
        await fill('[name="preDrainMoisturePpm"]', '10');
        await fill('[name="receiptBdvShots"]', '60,999');
        await button(form, 'Save Entry');
        assert(await form.isVisible(), 'Out-of-range BDV shot must block save');
        await fill('[name="receiptBdvShots"]', '60,70');
        fields = { ...fields, volumeLitres: 1000, preDrainBdvKv: 65, ceaAcceptance: 'CONDITIONAL' };
      } else if (type === 'SAMPLE') {
        await fill('[name="bdvKv"]', '65');
        await fill('[name="moisturePpm"]', '12');
        fields = { ...fields, bdvKv: 65, moisturePpm: 12 };
      } else {
        await fill('#ol-volume-field [name="volumeLitres"]', '100');
        await fill('#ol-plant', 'PLANT-' + suffix);
        await fill('#ol-operation-temp', '55');
        fields = { ...fields, volumeLitres: 100, plantReference: 'PLANT-' + suffix, oilTemperatureC: 55 };
      }
      await button(form, 'Save Entry');
      const row = await verify('oilLog', r => r.notes === note && r.entryType === type, fields);
      oilEvidence.push(type + ' ' + row.id);
    } catch (error) { await failure('Oil entry ' + type, error); }
  }
  if (oilEvidence.length) await record({ requirementIds: ['FVS-0223'], check: 'Oil entry type forms', outcome: 'Partial',
    evidence: 'Browser selection and PostgreSQL field readback: ' + oilEvidence.join('; ') +
      '. Full validation rules remain unverified.' });
}
