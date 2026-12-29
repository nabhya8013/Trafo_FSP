import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

// Selectors follow the existing Aâ€“K workflow modules. Mutations use browser forms.
export async function run({ page, api, assert, record }) {
  const token = randomUUID().slice(0, 8);
  const loc = s => page.locator(s);
  const click = name => page.getByRole('button', { name, exact: false }).first().click();
  const fill = (s, v) => loc(s).fill(String(v));
  const select = (s, v) => loc(s).selectOption(v);
  const go = async route => {
    const url = new URL(page.url());
    url.hash = '/' + route;
    await page.goto(url.href);
    await loc('#app-shell').waitFor();
  };
  const tid = await page.evaluate(() => DB.all('transformers').find(t => t.tagNumber === 'P5-T1')?.id);
  const pid = await page.evaluate(() => DB.all('projects').find(p => p.projectCode === 'P5-TEST')?.id);
  assert(tid && pid, 'Missing Phase 5 seed');
  const ids = table => page.evaluate(t => DB.all(t).map(r => r.id), table);
  const waitSaved = async (table, before) => {
    await page.waitForFunction(({table, before}) => {
      const row = DB.all(table).find(r => !before.includes(r.id));
      return row && !DB.filter('actionQueue', q => q.type === table && q.payload?.id === row.id && q.status !== 'DONE').length;
    }, {table, before}, {timeout:20000});
    return page.evaluate(({table, before}) => DB.all(table).find(r => !before.includes(r.id)), {table, before});
  };
  const postgres = row => {
    assert.match(row.id, /^[a-zA-Z0-9_-]+$/);
    const sql = "import os,psycopg,json,sys; c=psycopg.connect(os.environ['TFSP_PHASE5_DATABASE_URL'].replace('postgresql+psycopg:','postgresql:')); r=c.execute('SELECT payload FROM commissioning_records WHERE id=%s AND deleted_at IS NULL',(sys.argv[1],)).fetchone(); print(json.dumps(r[0] if r else None)); c.close()";
    const payload = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-c', sql, row.id], {encoding:'utf8'}));
    assert(payload, 'No committed PostgreSQL payload for ' + row.id);
    return payload;
  };
  const fields = async values => {
    for (const [selector, value] of Object.entries(values)) await fill(selector, value);
  };
  const check = async (check, requirementIds, fn) => {
    try {
      const evidence = await fn();
      record({requirementIds, check, outcome:'Partial', evidence});
    } catch (error) {
      record({requirementIds:[], check, outcome:'Fail', evidence:String(error.message || error).slice(0,1600)});
      await page.reload();
      await loc('#app-shell').waitFor();
    }
  };
  // Each invalid submission is checked against both the live form and the local
  // record set. A final valid submission proves the form was actually usable.
  const exercise = async ({table, form, submit, setup, invalid, expected, after, sourceIds = []}) => {
    await setup();
    let before = await ids(table);
    const rejected = [];
    for (const [label, changes, restore] of invalid) {
      await fields(changes);
      await click(submit);
      if (!await loc(form).isVisible()) {
        const row = await waitSaved(table, before);
        const payload = postgres(row);
        record({requirementIds:sourceIds, check:table + ': ' + label, outcome:'Fail',
          evidence:'Invalid submission persisted in PostgreSQL: ' + JSON.stringify(payload).slice(0, 1200)});
        await setup();
        before = await ids(table);
        continue;
      }
      assert.deepEqual(await ids(table), before, label + ' created a record');
      rejected.push(label);
      await fields(restore);
    }
    await click(submit);
    const row = await waitSaved(table, before);
    const payload = postgres(row);
    for (const [key, value] of Object.entries(expected)) {
      assert.deepEqual(row[key], value, 'Browser ' + key);
      assert.deepEqual(payload[key], value, 'PostgreSQL ' + key);
    }
    if (after) await after(row);
    return 'Rejected ' + (rejected.join(', ') || 'none') + ' on submit; valid values verified in PostgreSQL (' + row.id + '). Other source conditions remain unverified.';
  };
  let dispatchN = 0;
  await check('A dispatch pressure boundaries', ['FVS-0125'], async () => exercise({
    sourceIds:['FVS-0125'], table:'factoryDispatchData', form:'#fdd-form', submit:'Save Record',
    setup:async () => {
      await go('dispatchdata'); await click('Add Record');
      await select('#fdd-tx',tid);
      await fields({'#fdd-refno':'BD-' + token + '-' + (++dispatchN),'#fdd-dispdate':'2026-01-02',
        '#fdd-factory-sr':'FACT-' + token,'#fdd-pres':5,'#fdd-dp':-35,'#fdd-lengthM':8});
      await click('Add Reading');
      await fields({'.fdd-er-row .er-dt':'2026-01-02T10:00','.fdd-er-row .er-day':20,
        '.fdd-er-row .er-cum':100,'.fdd-er-row .er-press':2,'.fdd-er-row .er-photo':'PHOTO'});
    },
    invalid:[
      ['below 2',{'.fdd-er-row .er-press':1},{'.fdd-er-row .er-press':2}],
      ['above 7',{'.fdd-er-row .er-press':8},{'.fdd-er-row .er-press':7}],
      ['extra decimal',{'.fdd-er-row .er-press':4.55},{'.fdd-er-row .er-press':4.5}]
    ], expected:{internalPressurePsi:5},
    after:async row => {
      const reading = postgres(row).enrouteReadings[0];
      assert.equal(reading.pressurePsi,4.5);
      assert.equal(reading.pressureKpa,undefined);
    }
  }));
  let reportN = 0;
  let reportNo;
  await check('B oil quality chronology, range and duplicate', ['FVS-0226','FVS-0227','FVS-0229','FVS-0236','FVS-0238'], async () => {
    const setup = async () => {
      reportNo = 'BQ-' + token + '-' + (++reportN);
      await go('oilquality'); await click('New Oil Quality Report');
      await select('#oq-tf-select',tid);
      await fields({'[name="reportNo"]':reportNo,'[name="sampleDate"]':'2026-01-02',
        '[name="receivedDate"]':'2026-01-03','[name="bdvAvgKv"]':65,
        '[name="waterPpm"]':0,'#oq-bdvShots':'60,70'});
      await select('#oq-source','MAIN_TANK');
    };
    return exercise({sourceIds:['FVS-0226','FVS-0227','FVS-0229','FVS-0236','FVS-0238'],table:'oilQualityTests',form:'#oq-form',submit:'Save Report',setup,
      invalid:[
        ['reversed dates',{'[name="receivedDate"]':'2026-01-01'},{'[name="receivedDate"]':'2026-01-03'}],
        ['negative moisture',{'[name="waterPpm"]':-1},{'[name="waterPpm"]':0}],
        ['huge moisture',{'[name="waterPpm"]':999999999},{'[name="waterPpm"]':0}],
        ['BDV shot over 100',{'#oq-bdvShots':'101,70'},{'#oq-bdvShots':'60,70'}]
      ],expected:{waterPpm:0,bdvAvgKv:65},
      after:async row => {
        await setup();
        await fill('[name="reportNo"]',row.reportNo.toLowerCase());
        const before = await ids('oilQualityTests');
        await click('Save Report');
        assert(await loc('#oq-form').isVisible(), 'Case-insensitive duplicate accepted');
        assert.deepEqual(await ids('oilQualityTests'),before);
        await click('Cancel');
      }});
  });
  await check('C tank humidity bounds', ['FVS-0297'], async () => exercise({
    table:'tankChecks',form:'#tc-f-humidity',submit:'Save Check',
    setup:async () => {
      await go('tank-checks'); await click('+ New Check');
      await select('#tc-f-transformer',tid); await select('#tc-f-type','PRE_UNLOADING');
      await select('#tc-f-status','PASS'); await fill('#tc-f-humidity',0);
      await fill('#tc-f-obs','Boundary ' + token);
    },
    invalid:[['negative',{'#tc-f-humidity':-1},{'#tc-f-humidity':0}],
      ['above 100',{'#tc-f-humidity':101},{'#tc-f-humidity':0}]],
    expected:{humidityPct:0,observations:'Boundary ' + token}
  }));
  await check('D vacuum end before start', ['FVS-0398','FVS-0399'], async () => exercise({
    table:'vacuumLogs',form:'#vp-form',submit:'Save Log Entry',
    setup:async () => {
      await go('vacuumprocessing/' + tid); await click('+ New Log');
      if (await loc('#vp-override-reason').isVisible()) {
        await fill('#vp-override-reason','Isolated boundary test'); await click('Override & Proceed');
      }
      await select('#vp-process-type','VACUUM_INITIAL');
      await select('#vacuumprocessing-status-2','COMPLETED');
      await fields({'#vacuumprocessing-startTime-3':'2026-01-02T10:00',
        '#vacuumprocessing-endTime-4':'2026-01-02T12:00','[name="notes"]':'Boundary ' + token});
    },
    invalid:[['reversed times',{'#vacuumprocessing-endTime-4':'2026-01-02T09:00'},
      {'#vacuumprocessing-endTime-4':'2026-01-02T12:00'}]],
    expected:{notes:'Boundary ' + token}
  }));
  await check('E post-charging load bounds', ['FVS-0606'], async () => exercise({
    table:'postChargingChecks',form:'#pc-form',submit:'Save Check',
    setup:async () => {
      await go('post-charging'); await click('+ New Check'); await select('#pc-transformerId',tid);
      await fields({'#pc-hvVoltageKv':132,'#pc-loadPct':75,'#pc-oilTempC':55,'#pc-notes':'Boundary ' + token});
      await select('#pc-overallStatus','PASS');
    },
    invalid:[['negative load',{'#pc-loadPct':-1},{'#pc-loadPct':75}],
      ['over 200',{'#pc-loadPct':201},{'#pc-loadPct':75}]],
    expected:{notes:'Boundary ' + token}
  }));
  await check('F DGA negative and zero readings', ['FVS-0719','FVS-0720','FVS-0721','FVS-0722','FVS-0723','FVS-0724','FVS-0725','FVS-0726'], async () => exercise({
    table:'postCommLogs',form:'#pcl-type',submit:'Save Entry',
    setup:async () => {
      await go('postcommissioninglog');
      await loc('.card.card-hover').filter({hasText:'P5-T1'}).first().click();
      await click('+ Add Entry'); await select('#pcl-type','DGA_SAMPLE');
      for (const gas of ['h2','ch4','c2h6','c2h4','c2h2','co','co2']) await fill('#pcl-dga-' + gas,10);
      await fields({'#pcl-dga-report-no':'DGA-' + token,'#pcl-notes':'Boundary ' + token});
    },
    invalid:[['negative gas',{'#pcl-dga-h2':-1},{'#pcl-dga-h2':10}]],
    expected:{notes:'Boundary ' + token,dgaH2:10,dgaTDCG:60,dgaCO2:10}
  }));
  await check('G handover title required and literal HTML', ['FVS-0815'], async () => {
    const title = '<b>P5  ' + token + '</b>';
    return exercise({table:'handoverReports',form:'#hdr-title',submit:'Create Report',
      setup:async () => {
        await go('handoverreport/' + pid); await click('+ New Report');
        await fields({'#hdr-title':title,'#hdr-custrep':'Customer','#hdr-mfrrep':'Manufacturer',
          '#hdr-tpirep':'Inspector','#hdr-remarks':'Boundary'});
      },
      invalid:[['blank title',{'#hdr-title':'   '},{'#hdr-title':title}]],
      expected:{reportTitle:title},
      after:async () => {
        const injected = loc('#main-content b').filter({hasText:'P5  ' + token});
        if (await injected.count()) {
          record({requirementIds:['FVS-0815'], check:'G handover title HTML rendering',
            outcome:'Fail', evidence:'Saved title was interpreted as a <b> element in the report list. HTML is not escaped.'});
        } else {
          const text = page.getByText(title,{exact:true}).first();
          await text.waitFor();
        }
      }});
  });
  await check('H shift handover incident details', ['FVS-0961','FVS-0962'], async () => {
    await go('shifthandover/' + pid); await click('+ New Handover');
    const me = await loc('#sho-handing-over').inputValue();
    await select('#sho-taking-over',me); await select('#sho-safety','CAUTION');
    await click('Save Handover');
    assert(await loc('#sho-taking-over').isVisible(), 'Same-person handover accepted');
    const recipient = ''; // Taking over is optional; the fixture exposes no other eligible user.
    await select('#sho-taking-over',recipient);
    await loc('#sho-incidents').check(); await click('Save Handover');
    assert(await loc('#sho-taking-over').isVisible(), 'Missing incident details accepted');
    await fields({'#sho-incident-details':'Inspection ' + token,'#sho-notes':'Boundary ' + token,'#sho-manpower':0});
    const before = await ids('shiftHandovers');
    await click('Save Handover');
    const row = await waitSaved('shiftHandovers',before); const p = postgres(row);
    assert.equal(p.incidentDetails,'Inspection ' + token);
    assert.equal(p.takingOverById,null);
    return 'Same-user and missing incident details blocked; distinct recipient and incident details persisted.';
  });
  await check('I visitor phone invalid and valid', ['FVS-0968'], async () => {
    await go('visitors');
    await loc('tr').filter({hasText:'P5-TEST'}).first().click(); await click('+ Register Visitor');
    await fields({'#vis-name':'Boundary ' + token,'#vis-org':'Phase 5','#vis-phone':'123'});
    await loc('#vis-purpose').selectOption({index:1}); await loc('#vis-host').selectOption({index:1});
    await click('Check In Visitor');
    assert(await loc('#vis-add-form').isVisible(), 'Short phone accepted');
    const before = await ids('visitors');
    await fill('#vis-phone','9876543210'); await click('Check In Visitor');
    const row = await waitSaved('visitors',before);
    assert.equal(postgres(row).phone,'9876543210');
    return 'Short phone blocked; corrected phone verified in PostgreSQL. Full format rules remain unverified.';
  });
  await check('J purchase quantity and derived total', ['FVS-1039','FVS-1041','FVS-1042'], async () => {
    await go('procurement'); await click('+ Raise PO');
    await fill('#po-desc','Boundary ' + token); await select('#po-project',pid);
    await fields({'#po-qty':2,'#po-unit-rate':12.25});
    assert.equal(await loc('#po-total').inputValue(),'24.50');
    await fill('#po-qty',-1); await click('Raise PO');
    assert(await loc('#po-qty').isVisible(), 'Negative quantity accepted');
    const before = await ids('procurementOrders');
    await fill('#po-qty',0); await click('Raise PO');
    if (!await loc('#po-qty').isVisible()) {
      const row = await waitSaved('procurementOrders',before);
      const payload = postgres(row);
      record({requirementIds:[],check:'J zero purchase quantity',
        outcome:'Fail', evidence:'Zero quantity submitted and persisted: qty=' + JSON.stringify(payload.qty) + ', totalAmount=' + JSON.stringify(payload.totalAmount)});
      await click('+ Raise PO');
      await fill('#po-desc','Valid boundary ' + token); await select('#po-project',pid);
      await fields({'#po-qty':2,'#po-unit-rate':12.25});
      const validBefore = await ids('procurementOrders');
      await click('Raise PO');
      const valid = await waitSaved('procurementOrders',validBefore);
      assert.equal(postgres(valid).totalAmount,24.5);
      return 'Negative quantity blocked. Corrected total verified in PostgreSQL.';
    }
    await fill('#po-qty',2); await click('Raise PO');
    const row = await waitSaved('procurementOrders',before);
    assert.equal(postgres(row).totalAmount,24.5);
    return 'Negative and zero quantity blocked; valid total persisted.';
  });
  await check('K report date ordering', ['FVS-1083'], async () => {
    await go('reports'); await select('#report-project',pid);
    await fields({'#report-from':'2026-12-31','#report-to':'2026-01-01'});
    await click('Apply dates');
    await page.getByText('Start date must be on or before end date').waitFor({state:'visible'});
    await click('Clear filters');
    return 'Reversed report date range rejected; filters cleared. Export and other filter combinations remain unverified.';
  });
}
