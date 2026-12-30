/** Additional C/D browser cases. Each case records only the source rows it exercises. */
import { readRecord } from './postgres.mjs';

export async function run({ page, api, assert, record }) {
  const loc = s => page.locator(s);
  const fill = (s,v) => loc(s).fill(v);
  const select = (s,v) => loc(s).selectOption(v);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const route = async path => {
    const url = new URL(page.url());
    url.hash = '/' + path;
    await page.goto(url.href);
  };
  const toast = text => page.getByText(text, { exact: false }).first().waitFor({ state: 'visible' });
  const tid = await page.evaluate(() => DB.all('transformers').find(t => t.tagNumber === 'P5-T1')?.id);
  assert(tid, 'Seed transformer missing');
  const stamp = () => 'P5 extra ' + Date.now();
  // Wait for sync, then independently read the committed PostgreSQL payload.
  async function readback(type, fields) {
    await page.waitForFunction(({type,fields}) => {
      const row = DB.all(type).find(r => Object.entries(fields).every(([k,v]) => r[k] === v));
      return row && !DB.filter('actionQueue', q => q.type === type && q.payload?.id === row.id && q.status !== 'DONE').length;
    }, {type,fields}, {timeout:20000});
    const id = await page.evaluate(({type,fields}) =>
      DB.all(type).find(r => Object.entries(fields).every(([k,v]) => r[k] === v)).id, {type,fields});
    assert.match(id, /^[a-zA-Z0-9_-]+$/);
    const stored = readRecord(id);
    const payload = {...stored.payload, transformerId:stored.transformerId, projectId:stored.projectId};
    for (const [key,value] of Object.entries(fields)) assert.deepEqual(payload[key], value, 'PostgreSQL ' + key);
    return payload;
  }
  async function test(ids, check, fn) {
    try {
      await fn();
      record({requirementIds:ids, check, outcome:'Partial',
        evidence:'Named browser scenarios verified with PostgreSQL payload readback. Other source rules remain unverified.'});
    } catch (error) {
      record({requirementIds:ids, check, outcome:'Fail', evidence:String(error.stack || error)});
      await page.reload();
      await loc('#app-shell').waitFor({state:'visible'});
    }
  }

  await test(['FVS-0279','FVS-0280','FVS-0281','FVS-0282'],
    'T&P rejects reversed transfer dates and negative readings', async () => {
    await route('tpchecks/' + tid);
    await click('+ New Check');
    await fill('#tpc-tank-cap','-10');
    await click('Save Readiness Check');
    await toast('T&P capacities and oil readings must be finite and non-negative');
    await fill('#tpc-tank-cap','5000');
    await select('#tpc-sel-tank-silica_breather','NOT_OK');
    await fill('#tpc-remark-tank-silica_breather','Sample observation');
    await select('#tpa-avail-dry_air_gen','YES');
    await fill('#tpa-make-dry_air_gen','Sample generator');
    await fill('#tpa-serial-dry_air_gen','GEN-01');
    await fill('#tpa-calib-dry_air_gen','2027-01-01');
    await fill('#ot-start-0','2026-01-02');
    await fill('#ot-end-0','2026-01-01');
    await click('Save Readiness Check');
    await toast('Storage tank fill end date cannot precede its start date');
    await fill('#ot-end-0','2026-01-03');
    await fill('#ot-bdv-0','65');
    await fill('#ot-ppm-0','4');
    const note = stamp();
    await fill('#tpc-remarks',note);
    await click('Save Readiness Check');
    const row = await readback('tpReadinessChecks',{transformerId:tid, remarks:note,oilTankCapacity:5000});
    assert.equal(row.oilTransfers[0].startDate,'2026-01-02');
    assert.equal(row.oilTransfers[0].endDate,'2026-01-03');
    assert.equal(row.oilTransfers[0].bdv,65);
    assert.equal(row.oilTransfers[0].ppm,4);
    assert.equal(row.checks.silica_breather,'NOT_OK');
    assert.equal(row.checks.silica_breather_remark,'Sample observation');
    assert.deepEqual(row.tpAvailability.dry_air_gen,{available:'YES',make:'Sample generator',serial:'GEN-01',calibDate:'2027-01-01'});
  });

  await test(['FVS-0273','FVS-0283','FVS-0284','FVS-0285','FVS-0286'],
    'T&P sampled checklist and availability values persist', async () => {
    // Repeat the sample independently so these source rows have their own evidence.
    await route('tpchecks/' + tid);
    await click('+ New Check');
    await select('#tpc-sel-tank-silica_breather','NOT_OK');
    await fill('#tpc-remark-tank-silica_breather','Sample observation');
    await select('#tpa-avail-dry_air_gen','YES');
    await fill('#tpa-make-dry_air_gen','Sample generator');
    await fill('#tpa-serial-dry_air_gen','GEN-01');
    await fill('#tpa-calib-dry_air_gen','2027-01-01');
    const note = stamp();
    await fill('#tpc-remarks',note);
    await click('Save Readiness Check');
    const row = await readback('tpReadinessChecks',{transformerId:tid,remarks:note});
    assert.equal(row.checks.silica_breather,'NOT_OK');
    assert.equal(row.checks.silica_breather_remark,'Sample observation');
    assert.deepEqual(row.tpAvailability.dry_air_gen,{available:'YES',make:'Sample generator',serial:'GEN-01',calibDate:'2027-01-01'});
  });

  await test(['FVS-0324','FVS-0329','FVS-0330'],
    'Device IR and loop pass contradiction, pressure chronology', async () => {
    await route('erectiondevicechecks/' + tid);
    await click('+ New Check');
    await fill('#edc-rh','101');
    await click('Save Device Check');
    await toast('Check exposure, pressure, IR and humidity values');
    await fill('#edc-rh','55');
    await fill('#edc-pt-start','2026-01-02');
    await fill('#edc-pt-end','2026-01-01');
    await click('Save Device Check');
    await toast('End dates must be on or after their start dates');
    await fill('#edc-pt-end','2026-01-03');
    await fill('#edc-mbox-loop-ir','50');
    await select('#edc-mbox-loop-result','PASS');
    await click('Save Device Check');
    await toast('Loop IR below 100 MΩ cannot be marked Pass');
    await fill('#edc-mbox-loop-ir','200');
    await fill('#edc-ir-br','220');
    await select('#edc-ir-result-br','PASS');
    const note = stamp();
    await fill('#edc-remarks',note);
    await click('Save Device Check');
    const row = await readback('erectionDeviceChecks',{transformerId:tid,remarks:note,mboxLoopIrMOhm:200,rh:55});
    assert.equal(row.deviceChecks.br.irValue,220);
    assert.equal(row.deviceChecks.br.irResult,'PASS');
  });

  await test(['FVS-0306','FVS-0307','FVS-0308','FVS-0309','FVS-0310','FVS-0311','FVS-0312','FVS-0313','FVS-0314','FVS-0315','FVS-0316'],
    'Bushing assessment derives results for two rows', async () => {
    await route('bushingtest');
    await click('+ New Assessment');
    await select('#bt-transformer',tid);
    await fill('#bt-instrument','P5 meter');
    await select('#bt-testvoltage','2');
    await fill('#bt-ambtemp','30');
    await fill('#bt-oiltemp','40');
    await fill('#bt-bushing-count','2');
    await click('Generate Rows');
    const rows = loc('.bt-bushing-row');
    while (await rows.count() > 2) await rows.last().getByRole('button',{name:'Remove',exact:true}).click();
    assert.equal(await rows.count(),2);
    for (let i=0;i<2;i++) {
      const row = rows.nth(i);
      await row.locator('.bt-b-tag').fill('HV-' + (i+1));
      await row.locator('.bt-b-kv').fill('220');
      await row.locator('.bt-b-fc1').fill('250');
      await row.locator('.bt-b-mc1').fill(i ? '280' : '255');
      await row.locator('.bt-b-ftd1').fill('0.25');
      await row.locator('.bt-b-mtd1').fill(i ? '0.8' : '0.3');
    }
    const note = stamp();
    await fill('#bt-notes',note);
    await click('Save Assessment');
    const row = await readback('bushingTests',{transformerId:tid,notes:note,overallResult:'FAIL',ambientTemp:30,oilTemp:40,instrument:'P5 meter'});
    assert.equal(row.bushings.length,2);
    assert.equal(row.bushings[0].result,'PASS');
    assert.equal(row.bushings[1].result,'FAIL');
    assert.equal(row.bushings[0].deltaC1Pct,2);
    assert.equal(row.testVoltage,2);
    assert.equal(row.bushings[0].voltageClass,220);
    assert.equal(row.bushings[0].factoryC1,250);
    assert.equal(row.bushings[0].measuredC1,255);
    assert.equal(row.bushings[0].factoryTanDeltaC1,0.25);
    assert.equal(row.bushings[0].measuredTanDeltaC1,0.3);
  });

  await test(['FVS-0360','FVS-0361','FVS-0362','FVS-0363','FVS-0369','FVS-0372','FVS-0373'],
    'Inventory rejects reversed calibration and duplicate code', async () => {
    await route('tandp-inventory');
    await click('+ Add Item');
    const code = 'P5-IR-' + Date.now();
    await fill('#tp-itemCode',code);
    await fill('#tp-itemName','Phase 5 IR meter');
    await select('#tp-cat','MEASURING_INSTRUMENT');
    await select('#tp-status','AVAILABLE');
    const project = await loc('#tp-projectId option').filter({hasText:'Phase 5 Project'}).getAttribute('value');
    await select('#tp-projectId',project);
    await loc('#tp-requiresCalibration').check();
    await fill('#tp-lastCalibratedDate','2025-03-01');
    await fill('#tp-calibrationExpiryDate','2025-02-01');
    await click('Save Item');
    await toast('Calibration due date cannot precede the last calibration');
    await fill('#tp-calibrationExpiryDate','2027-03-01');
    await click('Save Item');
    await readback('tandpItems',{itemCode:code,itemName:'Phase 5 IR meter',requiresCalibration:true,lastCalibratedDate:'2025-03-01',calibrationExpiryDate:'2027-03-01'});
    await click('+ Add Item');
    await fill('#tp-itemCode',code.toLowerCase());
    await fill('#tp-itemName','Duplicate meter');
    await select('#tp-cat','MEASURING_INSTRUMENT');
    await select('#tp-status','AVAILABLE');
    await click('Save Item');
    await toast('Item code already exists');
    await click('Cancel');
  });

  await test(['FVS-0344','FVS-0346','FVS-0347','FVS-0349','FVS-0352','FVS-0354'],
    'Erection log override, progress and delay validation', async () => {
    await route('erectionlog/' + tid);
    await click('+ Add Log');
    if (await loc('#erl-gate-reason').isVisible()) {
      await click('Proceed with Override →');
      await toast('Override reason is required');
      await fill('#erl-gate-reason','Isolated browser acceptance fixture');
      await click('Proceed with Override →');
    }
    const note = stamp();
    await fill('#erl-desc',note);
    await fill('#erl-pct','101');
    await click('Save Log');
    await toast('Completion % must be 0–100');
    await fill('#erl-pct','50');
    await fill('#erl-delay','-1');
    await click('Save Log');
    await toast('Delay hours must be 0 or more');
    await fill('#erl-delay','1');
    await fill('#erl-crew','3');
    await click('Save Log');
    await readback('erectionLogs',{transformerId:tid,activityDescription:note,completionPercent:50,delayHours:1,crewSize:3});
  });

  await test([], 'Commissioning checklist blocks finalisation with pending items and saves draft', async () => {
    await route('commissioningchecklist/' + tid);
    await click('+ New Checklist');
    await click('Save & Finalise');
    await toast('Cannot finalise:');
    const first = loc('.cc-status-sel').first();
    assert(await first.isVisible());
    await first.selectOption('OK');
    const note = stamp();
    await fill('#ccl-remarks',note);
    await click('Save Draft');
    const row = await readback('commissioningChecklists',{transformerId:tid,remarks:note,finalised:false});
    assert(Object.values(row.checks).includes('OK'));
    assert(Object.values(row.checks).includes('PENDING'));
  });
}
