import { execFileSync } from 'node:child_process';

export async function run({ page, api, assert, record }) {
  const origin = new URL(page.url()).origin;
  const stamp = 'EFX-' + Date.now().toString(36);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const loc = s => page.locator(s);
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  const fill = async fields => {
    for (const [id, value] of Object.entries(fields)) await loc('#' + id).fill(String(value));
  };
  const choose = (id, value) => loc('#' + id).selectOption(value);
  const first = async id => {
    const value = await loc('#' + id + ' option').evaluateAll(os => os.find(o => o.value)?.value);
    assert(value, 'No available option for ' + id);
    await choose(id, value);
  };
  const getItems = async path => {
    const res = await page.request.get(api + '/api/v1/' + path);
    assert(res.ok(), path + ' HTTP ' + res.status());
    return (await res.json()).items;
  };
  const tid = (await getItems('transformers')).find(r => r.payload?.tagNumber === 'P5-T1')?.id;
  const pid = (await getItems('projects')).find(r => r.payload?.projectCode === 'P5-TEST')?.id;
  assert(tid && pid, 'Missing fixture transformer or project');

  async function go(route) {
    await page.goto(origin + '/#/' + route);
    await page.reload();
    await loc('#main-content').waitFor({ state: 'visible' });
  }
  // Read the UI-created record from PostgreSQL after the asynchronous sync queue commits.
  async function snapshot(table) {
    return page.evaluate(t => DB.all(t).map(r => r.id), table);
  }
  async function committed(table, before, verify) {
    let row;
    for (let i = 0; i < 80; i++) {
      row = await page.evaluate(({ t, ids }) => DB.all(t).find(r => !ids.includes(r.id)), { t: table, ids: before });
      if (row) break;
      await sleep(250);
    }
    assert(row, 'No new UI row in ' + table);
    const sql = "import os,psycopg,json,sys; u=os.environ['TFSP_PHASE5_DATABASE_URL'].replace('postgresql+psycopg','postgresql'); c=psycopg.connect(u); r=c.execute('SELECT payload,transformer_id,project_id FROM commissioning_records WHERE id=%s AND deleted_at IS NULL',(sys.argv[1],)).fetchone(); print(json.dumps(({**r[0],**({'transformerId':r[1]} if r[1] else {}),**({'projectId':r[2]} if r[2] else {})}) if r else None)); c.close()";
    let payload;
    for (let i = 0; i < 40; i++) {
      payload = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-c', sql, row.id], { encoding: 'utf8' }));
      if (payload) break;
      await sleep(250);
    }
    assert(payload, 'No PostgreSQL row for ' + table + '/' + row.id);
    verify(payload, row);
    return payload;
  }
  async function save(label, form) {
    await click(label);
    await loc(form).waitFor({ state: 'hidden' });
  }
  async function check(name, ids, fn) {
    try {
      const evidence = await fn();
      await record({ requirementIds: ids, check: name, outcome: 'Partial', evidence });
    } catch (e) {
      await record({ requirementIds: [], check: name, outcome: 'Fail', evidence: String(e.message || e) });
    }
  }
  const eq = (p, expected) => {
    for (const [k, v] of Object.entries(expected)) assert.deepEqual(p[k], v, k);
  };

  await check('DGA sample, gas sum and analysis', ['FVS-0607'], async () => {
    await go('dga');
    await choose('dga-tf-filter', tid);
    const before = await snapshot('dgaReadings');
    await click('Record DGA Sample');
    await choose('dga-transformerId-1', tid);
    await fill({ 'dga-h2-4': 10, 'dga-ch4-5': 20, 'dga-c2h6-6': 30, 'dga-c2h4-7': 40,
      'dga-c2h2-8': 5, 'dga-co-9': 50, 'dga-co2-10': 500, 'dga-labReportNo-19': stamp });
    await fill({ 'dga-h2-4': -1 });
    assert(await loc('#dga-h2-4').evaluate(e => e.validity.rangeUnderflow));
    await click('Save & Analyse');
    assert(await loc('#dga-form').isVisible());
    await fill({ 'dga-h2-4': 10 });
    await save('Save & Analyse', '#dga-form');
    await committed('dgaReadings', before, p => eq(p, { transformerId: tid, tdcg: 155, labReportNo: stamp }));
    await loc('tbody tr').filter({ hasText: '155' }).first().getByRole('button', { name: 'Analyse' }).click();
    assert(await page.getByText('IEEE C57.104-2008 Condition Assessment').isVisible());
    await loc('#modal-close').click();
    return 'Transformer filter, negative gas validation, sample save, PostgreSQL TDCG 155 and analysis display verified. Ratio and Duval rules remain untested.';
  });

  await check('Short circuit event and impedance calculation', ['FVS-0614','FVS-0616','FVS-0617','FVS-0618','FVS-0619','FVS-0620','FVS-0621','FVS-0622','FVS-0623','FVS-0624','FVS-0625','FVS-0626','FVS-0627','FVS-0628','FVS-0629','FVS-0638'], async () => {
    await go('shortcircuit');
    const before = await snapshot('shortCircuitRecords');
    await click('+ New Record');
    await choose('sc-trf', tid);
    await choose('sc-type', 'PHASE_TO_PHASE');
    await fill({ 'sc-no': stamp, 'sc-date': '2025-02-03T10:00', 'sc-sysvolt': 132, 'sc-ikA': 20,
      'sc-ipk': 50, 'sc-dur': 150, 'sc-shots': 2, 'sc-xr': 14, 'sc-zb': 10, 'sc-za': 10.1,
      'sc-z0b': 9, 'sc-z0a': 9.1, 'sc-obs': stamp });
    await loc('#sc-za').press('Tab');
    assert((await loc('#sc-dz-result').innerText()).includes('1.000%'));
    await first('sc-by');
    await save('Save Record', '#sc-form');
    await committed('shortCircuitRecords', before, p => eq(p, { transformerId: tid, recordNo: stamp,
      faultType: 'PHASE_TO_PHASE', systemVoltageKV: 132, faultCurrentKA: 20, peakCurrentKA: 50,
      durationMs: 150, numberOfShots: 2, xrRatio: 14, impedanceBeforePct: 10, impedanceAfterPct: 10.1,
      z0BeforePct: 9, z0AfterPct: 9.1, observations: stamp }));
    return 'Saved phase-to-phase event; checked ΔZ preview and committed electrical values. Inspection checklist and work-order rules remain untested.';
  });

  await check('Health index assessment and preview', ['FVS-0655','FVS-0657','FVS-0658','FVS-0659','FVS-0660','FVS-0661','FVS-0663'], async () => {
    await go('healthindex/' + tid);
    const before = await snapshot('healthSnapshots');
    await click('+ New Assessment');
    await fill({ 'hi-ir': 8, 'hi-date': '2025-02-04', 'hi-rec': stamp });
    await choose('hi-visual', 'MINOR_ISSUES');
    await choose('hi-load', 'WITHIN_RATING');
    const preview = parseInt(await loc('#hi-preview').innerText(), 10);
    assert(Number.isFinite(preview));
    await save('Save Assessment', '#hi-assess-form');
    await committed('healthSnapshots', before, p => {
      eq(p, { transformerId: tid, snapshotDate: '2025-02-04', recommendation: stamp, computedScore: preview });
      assert.equal(p.scoreBreakdown.insulationResistance.score, 15);
      assert.equal(p.scoreBreakdown.visualInspection.score, 7);
    });
    return 'Saved manual IR, visual and load inputs; preview matched committed score and component breakdown. Automatic source data and work-order integration not verified.';
  });

  await check('Insulation life preview and assessment', ['FVS-0664','FVS-0666','FVS-0667','FVS-0668','FVS-0669','FVS-0670','FVS-0671','FVS-0672','FVS-0673','FVS-0674','FVS-0675','FVS-0678'], async () => {
    await go('insulationaging/' + tid);
    const before = await snapshot('insulationAssessments');
    await click('+ New Assessment');
    await choose('ins-transformer', tid);
    await fill({ 'ins-date': '2025-02-05', 'ins-comm': '2020-02-05', 'ins-age': 5, 'ins-design': 40,
      'ins-dp': 800, 'ins-furan': 100, 'ins-moisture': 0.5, 'ins-hs': 98, 'ins-load': 0.8,
      'insulationaging-notes-4': stamp });
    await choose('insulationaging-coolingType-1', 'ONAN');
    assert((await loc('#ins-prev-faa').innerText()).includes('1'));
    await save('Save Assessment', '#ins-form');
    await committed('insulationAssessments', before, p => eq(p, { transformerId: tid, designLifeYears: 40,
      commissioningDate: '2020-02-05', currentAgeYears: 5, assessedDate: '2025-02-05', degreeOfPolymerization: 800, furanContentPpb: 100, moisturePercent: 0.5, hotspotTempC: 98,
      avgLoadFactor: 0.8, coolingType: 'ONAN', notes: stamp }));
    return 'Saved insulation inputs and checked live aging-factor preview. Derived life and penalties need independent boundary cases.';
  });

  await check('OLTC configuration and operation count log', ['FVS-0680','FVS-0681','FVS-0682','FVS-0683','FVS-0684','FVS-0686','FVS-0687','FVS-0689','FVS-0690','FVS-0691','FVS-0692','FVS-0693','FVS-0694','FVS-0697'], async () => {
    await go('tapchanger/' + tid);
    const settings = await snapshot('oltcSettings');
    await click('Configure OLTC');
    await fill({ 'os-make': 'Test Make', 'os-model': 'Test Model', 'os-reg-range': 10, 'os-num-taps': 17,
      'os-nominal-tap': 9, 'os-maint-interval': 50000, 'os-last-maint-date': '2024-01-01',
      'os-last-maint-count': 1000 });
    await save('Save Settings', '#oltc-settings-form');
    await committed('oltcSettings', settings, p => eq(p, { transformerId: tid, make: 'Test Make',
      model: 'Test Model', voltageRegRange: 10, numTaps: 17, nominalTapPosition: 9, lastMaintenanceAt: '2024-01-01' }));
    const before = await snapshot('oltcLog');
    await click('+ Log Entry');
    await choose('oe-type', 'CONTACT_WEAR_CHECK');
    const wearVisible = await loc('#oe-wear-fields').isVisible();
    if (!wearVisible) {
      await record({ requirementIds: ['FVS-0685'], check: 'OLTC contact wear conditional visibility',
        outcome: 'Fail', evidence: 'CONTACT_WEAR_CHECK leaves #oe-wear-fields hidden. Its CSS class sets display:none and the handler resets inline display to an empty string.' });
    }
    await choose('oe-type', 'OPERATION_COUNT');
    await fill({ 'oe-date': '2025-02-06', 'oe-tap-position': 9, 'oe-op-count': 1200,
      'oe-finding': stamp, 'oe-action-taken': stamp });
    await first('oe-performer');
    await save('Save Entry', '#oltc-add-form');
    await committed('oltcLog', before, p => eq(p, { transformerId: tid, entryType: 'OPERATION_COUNT',
      logDate: '2025-02-06', tapPosition: 9, operationCount: 1200 }));
    return 'Saved OLTC settings and an operation-count log with performer; verified PostgreSQL values. Maintenance threshold rules remain untested.';
  });

  await check('Noise measurement and result', ['FVS-0729','FVS-0730','FVS-0733','FVS-0734','FVS-0735','FVS-0736','FVS-0737','FVS-0738','FVS-0739','FVS-0740'], async () => {
    await go('noisevib/' + tid);
    const before = await snapshot('noiseVibRecords');
    await click('+ New Measurement');
    await first('nvr-measurer');
    await first('nvr-type');
    await first('nvr-load');
    await fill({ 'nvr-date': '2025-02-07', 'nvr-location': stamp, 'nvr-value': 65, 'nvr-bg': 45,
      'nvr-limit': 70, 'nvr-temp': 30, 'nvr-humidity': 60, 'nvr-notes': stamp });
    await save('Save Measurement', '#nvr-add-form');
    await committed('noiseVibRecords', before, p => eq(p, { transformerId: tid, measurementDate: '2025-02-07',
      location: stamp, valueDb: 65, backgroundNoiseDb: 45, limitDb: 70, result: 'PASS', ambientTempC: 30, humidity: 60, notes: stamp }));
    return 'Saved measurement with background, limit, load and environmental inputs. Standard selection and boundary classification remain untested.';
  });

  await check('Load profile calculations and reading', ['FVS-0741','FVS-0742','FVS-0743','FVS-0744','FVS-0745','FVS-0747','FVS-0748','FVS-0749','FVS-0750','FVS-0751','FVS-0752','FVS-0753','FVS-0754'], async () => {
    await go('loadprofile/' + tid);
    const before = await snapshot('loadReadings');
    await click('+ Add Reading');
    await fill({ 'lr-date': '2025-02-08T10:00', 'lr-rated': 10, 'lr-mw': 6, 'lr-mvar': 8,
      'lr-hvkv': 132, 'lr-lvkv': 33, 'lr-hva': 45, 'lr-lva': 175, 'lr-amb': 30,
      'lr-oil': 55, 'lr-wdg': 65, 'lr-notes': stamp });
    assert.equal(Number(await loc('#lr-mva').inputValue()), 10);
    assert.equal(Number(await loc('#lr-pf').inputValue()), 0.6);
    assert.equal(Number(await loc('#lr-loadpct').inputValue()), 100);
    await save('Save Reading', '#lr-mw');
    await committed('loadReadings', before, p => eq(p, { transformerId: tid, mw: 6, mvar: 8,
      mva: 10, powerFactor: 0.6, loadPercent: 100, hvVoltageKv: 132, lvVoltageKv: 33, hvCurrentA: 45, lvCurrentA: 175, ambientTempC: 30, oilTempC: 55, windingTempC: 65, notes: stamp }));
    return 'Checked live 6 MW / 8 MVAR calculation of 10 MVA, PF 0.6 and 100% load; verified saved reading in PostgreSQL. Aggregation remains untested.';
  });

  await check('Energy meter reading and range validation', ['FVS-0756','FVS-0757','FVS-0758','FVS-0759','FVS-0762','FVS-0763','FVS-0764','FVS-0765','FVS-0766','FVS-0767','FVS-0768','FVS-0769','FVS-0770'], async () => {
    await go('energymeter/' + tid);
    const before = await snapshot('meterReadings');
    await click('+ Log Reading');
    await fill({ 'em-date': '2025-02-09', 'em-meter': stamp, 'em-kwh': 12000, 'em-kvar': 4000,
      'em-vr': 110, 'em-vy': 111, 'em-vb': 112, 'em-ir': 10, 'em-iy': 11, 'em-ib': 12,
      'em-pf': 1.1, 'em-freq': 50, 'em-notes': stamp });
    assert(await loc('#em-pf').evaluate(e => e.validity.rangeOverflow));
    await click('Save Reading');
    assert(await loc('#em-add-form').isVisible());
    await fill({ 'em-pf': 0.95 });
    await save('Save Reading', '#em-add-form');
    await committed('meterReadings', before, p => eq(p, { transformerId: tid, meterNumber: stamp,
      readingDate: '2025-02-09', activeEnergyKwh: 12000, voltageR: 110, voltageY: 111, voltageB: 112, currentR: 10, currentY: 11, currentB: 12, powerFactor: 0.95, frequency: 50 }));
    return 'Rejected PF above 1 and saved meter reading with phase values; PostgreSQL confirmed key values. Export energy and kVAh fields were unavailable in this form.';
  });

  await check('Thermal inspection delta and follow-up', ['FVS-0771','FVS-0773','FVS-0774','FVS-0776','FVS-0777','FVS-0778','FVS-0779','FVS-0780','FVS-0781','FVS-0782','FVS-0783','FVS-0784'], async () => {
    await go('thermal/' + tid);
    const before = await snapshot('thermalRecords');
    await click('+ New Inspection');
    await first('thr-inspector');
    await first('thr-component');
    await fill({ 'thr-date': '2025-02-10', 'thr-load': 75, 'thr-hotspot': 85, 'thr-ambient': 30,
      'thr-emissivity': 0.95, 'thr-imgref': stamp + '.jpg', 'thr-finding': stamp,
      'thr-recommendation': 'Inspect connection' });
    assert((await loc('#thr-delta-val').innerText()).includes('55'));
    await loc('#thr-action-required').check();
    await save('Save Inspection', '#thr-add-form');
    await committed('thermalRecords', before, p => eq(p, { transformerId: tid, inspectionDate: '2025-02-10',
      hotspotTempC: 85, ambientTempC: 30, deltaTempC: 55, emissivity: 0.95, loadAtTimePercent: 75, imageReference: stamp + '.jpg', finding: stamp, recommendation: 'Inspect connection', actionRequired: true }));
    return 'Saved inspection with follow-up checked and verified 55°C delta. Camera model is absent from this form.';
  });

  await check('Weather conditions and suitability', ['FVS-0785','FVS-0786','FVS-0787','FVS-0788','FVS-0789','FVS-0790','FVS-0791','FVS-0793'], async () => {
    await go('weatherlog/' + pid);
    const before = await snapshot('weatherLogs');
    await click('Log Reading');
    await choose('weatherlog-conditions-1', 'THUNDERSTORM');
    await choose('weatherlog-windDirection-6', 'NE');
    await fill({ 'weatherlog-recordedAt-2': '2025-02-11T10:00', 'weatherlog-tempC-3': 30,
      'weatherlog-humidity-4': 90, 'weatherlog-windSpeedKmh-5': 45,
      'weatherlog-rainfall-7': 12, 'weatherlog-notes-9': stamp });
    await save('Save Reading', '#weather-add-form');
    await committed('weatherLogs', before, p => eq(p, { projectId: pid, conditions: 'THUNDERSTORM',
      tempC: 30, humidity: 90, windSpeedKmh: 45, windDirection: 'NE', rainfall: 12, notes: stamp, suitableForWork: false, suitableForEnergization: false }));
    return 'Thunderstorm reading committed with work and energization unsuitable. Lightning count is absent from this form.';
  });

  await check('Performance test loss calculation', ['FVS-0794','FVS-0795','FVS-0796','FVS-0797','FVS-0798','FVS-0799','FVS-0800','FVS-0801','FVS-0802','FVS-0803','FVS-0804','FVS-0808','FVS-0809','FVS-0810','FVS-0812','FVS-0813'], async () => {
    await go('performancereport/' + tid);
    const before = await snapshot('performanceTests');
    await click('+ Add Test');
    await choose('prf-tf', tid);
    await first('performancereport-testCategory-2');
    await first('performancereport-testLocation-3');
    await first('performancereport-testedById-5');
    await fill({ 'performancereport-testDate-4': '2025-02-12', 'prf-nll': 10, 'prf-ll': 40,
      'prf-imp-m': 10, 'prf-imp-s': 10, 'performancereport-noLoadCurrent_pct-9': 0.3,
      'performancereport-topOilTempRise_K-10': 45, 'performancereport-avgWindingTempRise_K-11': 55,
      'performancereport-ambientTemp_C-13': 30, 'performancereport-notes-15': stamp });
    assert.equal(Number(await loc('#prf-tl').inputValue()), 50);
    await first('performancereport-result-14');
    await save('Save Test Record', '#prf-form');
    await committed('performanceTests', before, p => eq(p, { transformerId: tid, noLoadLoss_kW: 10,
      loadLoss_kW: 40, totalLoss_kW: 50, impedance_pct_measured: 10, impedance_pct_specified: 10, noLoadCurrent_pct: 0.3, topOilTempRise_K: 45, avgWindingTempRise_K: 55, ambientTemp_C: 30, notes: stamp }));
    return 'Verified automatic total loss and committed performance record. Efficiency requires a rated transformer; load factor, auxiliary loss and hot-spot fields are absent.';
  });
}
