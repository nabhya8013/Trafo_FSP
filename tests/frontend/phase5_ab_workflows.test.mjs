import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function harness(file, symbol) {
  const tables = new Map([['transformers', [{id:'tx', tagNumber:'T1', serialNumber:'S1', kvPrimary:132}]],
    ['workOrders', [{id:'wo', transformerId:'tx'}]]]);
  const elements = new Map();
  elements.set('main-content', {innerHTML:''});
  const messages = [];
  let modal = '';
  const rows = name => { if (!tables.has(name)) tables.set(name, []); return tables.get(name); };
  const DB = {
    all: rows, find: (name,id) => rows(name).find(r => r.id === id),
    filter: (name,fn) => rows(name).filter(fn),
    insert: (name,data) => { const r = {...data,id:'id'+(rows(name).length+1)}; rows(name).push(r); return r; },
    update: (name,id,data) => Object.assign(rows(name).find(r => r.id === id),data),
    audit() {}, delete() {}
  };
  const document = {
    getElementById: id => elements.get(id) || null,
    querySelectorAll: () => []
  };
  const ctx = {
    DB, document, window: {}, location: {hash:''}, console, Date, setTimeout: () => {},
    Auth: { canDo: () => true, can: () => true, currentUser: () => ({id:'user'}), refuseDelete: () => false, canDelete: () => true },
    Transformers: { find: id => DB.find('transformers',id), all: () => rows('transformers') },
    WorkOrders: { byTransformer: () => [] }, Users: { all: () => [], find: () => null },
    Projects: { find: () => null }, Print: { btn: () => '' },
    badge: () => '', iconPlus: () => '', iconTrash: () => '',
    fmtDate: v => v, fmtDateTime: v => v,
    Modal: { open: (_,html) => { modal = html; }, close() {} },
    toast: (...args) => messages.push(args), now: () => new Date().toISOString(),
    esc: v => String(v ?? ''), sealDelegatedAction: () => '',
    setBreadcrumb() {}, renderMain() {}, Router: { register() {}, navigate() {} },
    FormData: class { constructor(data) { this.data = data?.data || data || {}; } get(k) { return this.data[k] ?? null; } }
  };
  const source = readFileSync(new URL('./js/views/'+file+'.js', new URL('../../', import.meta.url)),'utf8');
  const view = runInNewContext(source+'\n'+symbol,ctx);
  return {view,DB,ctx,elements,messages, get modal() { return modal; }};
}

{
  const h = harness('transportationlog','ViewTransportationLog');
  const phases = ['PRE_LOADING','LEG_ROAD_TO_PORT','LEG_SHIP_LOADING','LEG_AT_SEA',
    'LEG_PORT_UNLOADING','LEG_ROAD_TO_SITE','AT_DESTINATION','AFTER_UNLOADING',
    'IN_TRANSIT','LEG_ROAD_TO_RAIL','LEG_RAIL','LEG_ROAD_TO_AIRPORT','LEG_AIR','LEG_AIRPORT_TO_SITE'];
  for (const phase of phases) {
    h.view.openPhaseForm('tx',phase,'');
    assert.match(h.modal,/tl-form/);
    if (!['PRE_LOADING','AFTER_UNLOADING'].includes(phase)) assert.match(h.modal,/tl-leg-shock/);
  }
  const original = h.DB.insert('transportationLogs',{transformerId:'tx',phase:'PRE_LOADING',
    transportType:'MULTIMODAL_SEA',dryAirPressurePsi:5,shockRecorderSerial:'SR1'});
  const leg = h.DB.insert('transportationLogs',{transformerId:'tx',phase:'LEG_AT_SEA',
    transportType:'MULTIMODAL_SEA',tankPressurePsi:4,legDetails:{vessel:'V1'}});
  for (const [id,value] of Object.entries({'tl-tx':'tx','tl-dt':'2026-01-01T10:00','tl-status':'COMPLETED',
    'tl-notes':'checked','tl-tank-psi':'4','tl-specific-vessel':'V2'})) h.elements.set(id,{value});
  h.view._save(leg.id,'LEG_AT_SEA');
  assert.equal(leg.tankPressurePsi,4);
  assert.equal(leg.legDetails.vessel,'V2');
  assert.equal(leg.transportType,'MULTIMODAL_SEA');
  assert.equal(original.shockRecorderSerial,'SR1');
  assert.equal(original.dryAirPressurePsi,5);
  h.view._save(leg.id,'PRE_LOADING');
  assert.equal(leg.phase,'LEG_AT_SEA');
}

{
  const h = harness('oillog','ViewOilLog');
  const types = ['OIL_RECEIPT','SAMPLE','FILTRATION','TOP_UP','DRAIN','REPLACEMENT',
    'DEGASSING','DEHYDRATION','RECONDITIONING','REGENERATION','HOT_OIL_CIRCULATION'];
  const fd = data => new h.ctx.FormData(data);
  for (const entryType of types) {
    await h.view.createEntry('tx',fd({entryType,recordedAt:'2026-01-01T10:00',
      receiptBdvShots:'60, 70',preDrainMoisturePpm:'10',leakageCheck:'PASS',volumeLitres:'20'}));
  }
  const logs = h.DB.all('oilLog');
  assert.equal(logs.length,types.length);
  assert.equal(logs[0].preDrainBdvKv,65);
  assert.equal(logs[0].ceaAcceptance,'ACCEPTED');
  assert.equal(logs[2].volumeLitres,20);
  await h.view.createEntry('tx',fd({entryType:'OIL_RECEIPT',receiptBdvShots:'999'}));
  assert.equal(logs.length,types.length);
  await h.view.createEntry('tx',fd({entryType:'OIL_RECEIPT',preDrainBdvKv:'42',
    preDrainMoisturePpm:'10',leakageCheck:'PASS'}));
  assert.equal(logs.at(-1).ceaAcceptance,'CONDITIONAL');
}

{
  const h = harness('oilquality','ViewOilQuality');
  const submit = data => h.view.submitReport({preventDefault() {}, target:data});
  const base = {transformerId:'tx',reportNo:'OQ-001',sampleDate:'2026-01-01',receivedDate:'2026-01-02'};
  submit({...base,receivedDate:'2025-12-31'});
  assert.equal(h.DB.all('oilQualityTests').length,0);
  submit({...base,bdvAvgKv:'65',waterPpm:'12',resistivity:'20',sampleSource:'MAIN_TANK'});
  assert.equal(h.DB.all('oilQualityTests')[0].sampleSource,'MAIN_TANK');
  submit(base);
  assert.equal(h.DB.all('oilQualityTests').length,1);
}

{
  const h = harness('oiltreatment','ViewOilTreatment');
  const submit = data => h.view.createLog({preventDefault() {},target:data},'tx');
  const base = {treatment_type:'FILTRATION',status:'COMPLETED',operatorId:'a',
    startTime:'2026-01-01T10:00',endTime:'2026-01-01T11:00',finalBDV_kV:'65',finalMoisture_ppm:'8'};
  submit({...base,witnessId:'a'});
  submit({...base,endTime:'2026-01-01T09:00'});
  submit({...base,finalBDV_kV:''});
  assert.equal(h.DB.all('oilTreatmentLogs').length,0);
  submit({...base,witnessId:'b'});
  assert.equal(h.DB.all('oilTreatmentLogs')[0].duration_hrs,1);
  assert.equal(h.DB.all('oilTreatmentLogs')[0].witnessId,'b');
  const session = h.DB.insert('oilTreatmentLogs',{transformerId:'tx',status:'IN_PROGRESS',
    startTime:'2026-01-01T10:00:00Z',initialBDV_kV:40,initialMoisture_ppm:20});
  const handlers = {};
  h.elements.set('otl-complete-form',{addEventListener:(type,fn) => { handlers[type] = fn; }});
  h.view.updateStatus(session.id,'tx');
  assert.equal(session.status,'IN_PROGRESS');
  handlers.submit({preventDefault() {},target:{endTime:'2026-01-01T11:00:00Z',
    finalBDV:'65',finalMoisture:'8',finalColor:'2'}});
  assert.equal(session.status,'COMPLETED');
  assert.equal(session.finalBDV_kV,65);
  assert.equal(session.moistureReduction_pct,60);
}

{
  const h = harness('receiptinspection','ViewReceiptInspection');
  const handlers = {};
  const form = {data:{transformerId:'tx',inspectionType:'ON_ARRIVAL',inspectionDate:'2026-01-01',
    'check-tankPaint':'FAIL'},addEventListener: (type,fn) => { handlers[type] = fn; }};
  h.elements.set('ri-form',form);
  h.view.openAdd('tx');
  assert.match(h.modal,/name="irHvEarth"/);
  assert.match(h.modal,/name="check-tankPaint"/);
  assert.match(h.modal,/name="photographsTaken"/);
  assert.match(h.modal,/readonly/);
  await handlers.submit({preventDefault() {}});
  assert.equal(h.DB.all('receiptInspections')[0].overallStatus,'FAIL');
  form.data = {...form.data,'check-tankPaint':'OK',dewPointC:'40',ambientTempC:'30'};
  await handlers.submit({preventDefault() {}});
  assert.equal(h.DB.all('receiptInspections').length,1);
}

{
  const h = harness('dispatchdata','ViewDispatchData');
  h.view.openAdd();
  for (const id of ['fdd-factory-sr','fdd-dp-date','fdd-lengthM','fdd-pres','fdd-dispdt']) {
    assert.ok(h.modal.includes(id),id);
  }
  const fields = {'fdd-form':{reportValidity:() => true},'fdd-tx':{value:'tx'},
    'fdd-refno':{value:'DSP-001'},'fdd-dispdate':{value:'2026-01-01'},
    'fdd-pres':{value:'5'},'fdd-lengthM':{value:'8'}};
  for (const [id,el] of Object.entries(fields)) h.elements.set(id,el);
  await h.view.save();
  const record = h.DB.all('factoryDispatchData')[0];
  assert.equal(record.internalPressurePsi,5);
  assert.equal(record.dryAirPressureKpa,5 * 6.894757293);
  assert.equal(record.lengthM,8);
}
console.log('Phase 5 AB workflow tests passed');
