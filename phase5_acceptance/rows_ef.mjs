import { readRecord } from './postgres.mjs';
import { randomUUID } from 'node:crypto';

// UI-driven option and measurement-shape checks. Each save is read from PostgreSQL.
export async function run({ page, api, assert, record }) {
  const marker = 'ROWS-EF-' + randomUUID().slice(0, 8);
  const base = page.url().split('#')[0];
  const loc = s => page.locator(s);
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  const choose = (id, value) => loc('#' + id).selectOption(value);
  const fill = async fields => {
    for (const [id, value] of Object.entries(fields)) await loc('#' + id).fill(String(value));
  };
  const go = async route => {
    await page.goto(base + '#/' + route);
    await page.reload();
    await loc('#main-content').waitFor();
  };
  const options = id => loc('#' + id + ' option').evaluateAll(os => os.map(o => o.value));
  const seed = async id => {
    const value = await loc('#' + id + ' option').evaluateAll(os => os.find(o => o.textContent.includes('P5-T1'))?.value);
    assert.ok(value, 'Missing transformer in ' + id);
    await choose(id, value);
    return value;
  };
  async function committed(type, predicate) {
    for (let n = 0; n < 100; n++) {
      for (let offset = 0; ; offset += 100) {
        const response = await page.request.get(api + '/api/v1/records/' + type + '?offset=' + offset);
        assert.ok(response.ok(), type + ' HTTP ' + response.status());
        const body = await response.json();
        const row = body.items.find(r => predicate(r.payload));
        if (row) {
          const db = readRecord(row.id);
          assert.deepEqual(db.payload, row.payload);
          return db;
        }
        if (!body.next_cursor) break;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw Error('PostgreSQL readback timed out for ' + type);
  }
  async function check(name, fn) {
    try {
      const evidence = await fn();
      const ids = { 'Cable test type groups and stored measurement shapes': ['FVS-0438'], 'Dielectric option groups and impulse shape': ['FVS-0613'], 'Post-commissioning type sections and DGA shape': ['FVS-0699'] };
      await record({ requirementIds: ids[name] || [], check: name, outcome: 'Partial', evidence });
    } catch (error) {
      await record({ requirementIds: [], check: name, outcome: 'Fail', evidence: String(error.message || error) });
      await page.reload().catch(() => {});
    }
  }
  await check('Cable test type groups and stored measurement shapes', async () => {
    await go('cabletests');
    const open = async () => {
      const row = loc('tr').filter({ hasText: 'P5-T1' }).first();
      await row.getByRole('button', { name: 'Add Test' }).click();
    };
    await open();
    const expected = {
      HIPOT_AC: ['hipot'], HIPOT_DC: ['hipot'], PARTIAL_DISCHARGE: ['pd'],
      INSULATION_RESISTANCE: ['ir'], TAN_DELTA: ['td'], CAPACITANCE: ['cap'], SHEATH_TEST: ['hipot','ir']
    };
    const types = await options('cbt-type-sel');
    assert.deepEqual([...types].sort(), Object.keys(expected).sort());
    for (const type of types) {
      await choose('cbt-type-sel', type);
      for (const group of ['hipot','pd','ir','td','cap']) {
        assert.equal(await loc('#cbt-grp-' + group).isVisible(), expected[type].includes(group), type + '/' + group);
      }
    }
    await choose('cbt-type-sel', 'PARTIAL_DISCHARGE');
    const testedBy = (await options('cabletests-testedById-17')).find(Boolean);
    assert.ok(testedBy);
    await choose('cabletests-testedById-17', testedBy);
    await choose('cabletests-result-15', 'PASS');
    await fill({ 'cabletests-cableId-2': marker, 'cabletests-pdLevel_pC-8': 12,
      'cabletests-pdInception_kV-9': 110, 'cabletests-pdExtinction_kV-10': 95 });
    await click('Save Test');
    await loc('#cbt-add-form').waitFor({ state: 'hidden' });
    const { payload } = await committed('cableTests', p => p.cableId === marker);
    assert.equal(payload.testType, 'PARTIAL_DISCHARGE');
    assert.equal(payload.pdLevel_pC, 12);
    assert.equal(payload.pdInception_kV, 110);
    assert.equal(payload.pdExtinction_kV, 95);
    await go('cabletests');
    await loc('tr').filter({ hasText: 'P5-T1' }).first().getByRole('button', { name: 'Add Test' }).click();
    await choose('cbt-type-sel', 'INSULATION_RESISTANCE');
    await choose('cabletests-testedById-17', testedBy);
    await choose('cabletests-result-15', 'MARGINAL');
    await fill({ 'cabletests-cableId-2': marker + '-IR', 'cabletests-insResistance_GOhm-11': 5.2 });
    await click('Save Test');
    await loc('#cbt-add-form').waitFor({ state: 'hidden' });
    const ir = (await committed('cableTests', p => p.cableId === marker + '-IR')).payload;
    assert.equal(ir.testType, 'INSULATION_RESISTANCE');
    assert.equal(ir.result, 'MARGINAL');
    assert.equal(ir.insResistance_GOhm, 5.2);
    assert.equal(ir.pdLevel_pC, null);
    assert.equal(ir.transformerId, payload.transformerId);
    return 'Checked seven type groups and two separate PostgreSQL cable rows with distinct PD and IR measurements. Other type saves and validation remain untested.';
  });

  await check('Dielectric option groups and impulse shape', async () => {
    await go('dielectrictest');
    await click('+ New HV Test');
    await seed('hvt-tf-sel');
    const types = await options('hvt-type-sel');
    assert.deepEqual([...types].sort(), ['ACWT','IVWT','LI_FULL','LI_CHOP','SI','PD_IVWT'].sort());
    const groups = { ACWT: 'acwt', IVWT: 'ivwt', PD_IVWT: 'ivwt', LI_FULL: 'li', LI_CHOP: 'li', SI: 'si' };
    for (const type of types) {
      await choose('hvt-type-sel', type);
      for (const group of ['acwt','ivwt','li','si']) {
        assert.equal(await loc('#hvt-' + group + '-fields').isVisible(), (groups[type] === group || (group === 'acwt' && ['IVWT','PD_IVWT'].includes(type))), type + '/' + group);
      }
    }
    await choose('hvt-type-sel', 'LI_CHOP');
    await choose('dielectrictest-choppedWave-15', 'true');
    await fill({ 'dielectrictest-crestVoltage_kVp-11': 650, 'dielectrictest-choppingTime_us-16': 3,
      'dielectrictest-notes-23': marker });
    await choose('hvt-result-sel', 'WITHSTAND');
    await click('Save HV Test');
    await loc('#hvt-add-form').waitFor({ state: 'hidden' });
    const { payload } = await committed('dielectricTests', p => p.notes === marker);
    assert.equal(payload.testType, 'LI_CHOP');
    assert.equal(payload.crestVoltage_kVp, 650);
    assert.equal(payload.choppingTime_us, 3);
    assert.equal(payload.choppedWave, true);
    return 'Checked six dielectric type groups and PostgreSQL chopped impulse fields. Other type saves remain untested.';
  });

  await check('Post-commissioning type sections and DGA shape', async () => {
    await go('postcommissioninglog');
    await loc('.card.card-hover').filter({ hasText: 'P5-T1' }).first().click();
    await click('+ Add Entry');
    const sections = { COMMISSIONING_EVENT: 'commissioning', OTI_WTI_READING: 'temp',
      DGA_SAMPLE: 'dga', NOISE_CHECK: 'noise', LOADING_EVENT: 'loading',
      WARRANTY_MILESTONE: 'warranty', ROUTINE_CHECK: 'routine' };
    assert.deepEqual([...(await options('pcl-type')).filter(Boolean)].sort(), Object.keys(sections).sort());
    for (const [type, section] of Object.entries(sections)) {
      await choose('pcl-type', type);
      for (const candidate of Object.values(sections)) {
        assert.equal(await loc('#pcl-sec-' + candidate).isVisible(), candidate === section, type + '/' + candidate);
      }
    }
    await choose('pcl-type', 'DGA_SAMPLE');
    await fill({ 'pcl-dga-h2': 10, 'pcl-dga-ch4': 20, 'pcl-dga-c2h6': 30,
      'pcl-dga-c2h4': 40, 'pcl-dga-c2h2': 5, 'pcl-dga-co': 50, 'pcl-dga-co2': 500,
      'pcl-dga-report-no': marker, 'pcl-notes': marker });
    assert.equal(await loc('#pcl-dga-tdcg').inputValue(), '155');
    await click('Save Entry');
    await loc('#pcl-type').waitFor({ state: 'hidden' });
    const { payload } = await committed('postCommLogs', p => p.notes === marker && p.logType === 'DGA_SAMPLE');
    assert.equal(payload.dgaTDCG, 155);
    assert.equal(payload.dgaCO2, 500);
    assert.equal(payload.dgaLabReportNo, marker);
    return 'Checked seven log sections and committed DGA gas values and TDCG. Other section saves remain untested.';
  });
}
