import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const source = name => fs.readFileSync(new URL('./js/views/' + name + '.js', new URL('../../', import.meta.url)), 'utf8');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function setup(name, initial = {}, fields = {}) {
  const tables = structuredClone(initial), messages = [], audits = [];
  const rows = t => tables[t] ||= [];
  const DB = {
    all: t => [...rows(t)], find: (t,id) => rows(t).find(r => r.id === id),
    filter: (t,f) => rows(t).filter(f),
    insert(t,r) { const row = {...r, id: r.id || 'new-' + rows(t).length}; rows(t).push(row); return row; },
    update(t,id,p) { const r = this.find(t,id); if (!r) throw Error('Missing ' + id); Object.assign(r,p); return r; },
    delete(t,id) { tables[t] = rows(t).filter(r => r.id !== id); },
    audit(...args) { audits.push(args); }
  };
  const elements = Object.fromEntries(Object.entries(fields).map(([id,value]) => [id,{value,checked:false,style:{},dataset:{}}]));
  const document = { getElementById: id => elements[id] || null, querySelectorAll: () => [] };
  let user = {id:'u1',role:'ADMIN'};
  const Auth = {currentUser:()=>user, can: roles=>roles.includes(user.role), wrote:r=>r.createdById === user.id || r.raisedById === user.id};
  const Projects = {all:()=>DB.all('projects'),find:id=>DB.find('projects',id)};
  const Transformers = {all:()=>DB.all('transformers'),find:id=>DB.find('transformers',id)};
  const ctx = { DB, Auth, Projects, Transformers, document, TextEncoder, Date, Number, Math, console,
    esc, toast:(...a)=>messages.push(a), Modal:{close(){},open(){},confirmDanger(){}},
    renderMain(){}, setBreadcrumb(){}, sealDelegatedAction:()=>'', setTimeout(){},
    Validate:{check:()=>({valid:true,errors:[]}),required:()=>()=>{},showErrors(){}},
    WorkOrders:{all:()=>DB.all('workOrders'),find:id=>DB.find('workOrders',id)},
    Fmt:{date:v=>String(v || '')}, Paginator:{paginate: a=>({items:a}),renderBar:()=>'',resetPage(){}}
  };
  vm.createContext(ctx); vm.runInContext(source(name),ctx);
  const names = {attendance:'ViewAttendance',costtracker:'ViewCostTracker',procurement:'ViewProcurement',
    equipment:'ViewEquipment',materials:'ViewMaterials',spareparts:'ViewSpareParts',warranty:'ViewWarranty',
    qrmanager:'ViewQRManager',signatures:'ViewSignatures',alarmmanager:'ViewAlarmManager',
    substation:'ViewSubstation',visitors:'ViewVisitors',shifthandover:'ViewShiftHandover'};
  return {view:ctx[names[name]], ctx, DB, tables, messages, audits, elements, setUser:u=>{user=u;}};
}

test('QR byte-mode matrices match independent Python qrcode L/mask 0 fixtures', () => {
  const {view} = setup('qrmanager');
  const fixtures = [
    ['TRF:ABB-2025-TRF-001','92b8ade812ff5b1c7ba53220c8b1c84772a74bb0d608f7a08f86dc1f24566adb'],
    ['x'.repeat(32),'c7d20020cad45b39f6993ea1e6bdcd774ce6e7527b3e0ee294260c0f11e327a1'],
    ['x'.repeat(53),'52b52f525cd7443a16d4eae5b2048abc0779f3a9f34be7bba16c3030035b0a73'],
    ['x'.repeat(78),'58a85205399833c6244116072f838bc46cfbd41d8e33bbcb74b8764214e26982'],
    ['x'.repeat(106),'36c90a95675915b05f17cb265e3052e1683eb3441c2fbb7add158029d041316a'],
    ['TRF:à¤­à¤µà¤¨','a101f873905468e1099f202664e1114640940f4e3255fd21dce7978f4a32ba50']
  ];
  for (const [payload,hash] of fixtures) {
    const matrix = view.buildQrMatrix(payload);
    assert.equal(createHash('sha256').update(Buffer.from(matrix.flat())).digest('hex'),hash);
    assert.match(view.buildQrSvg(payload), /<svg/);
  }
  assert.equal(view.buildQrMatrix('x'.repeat(107)),null);
});
test('cost actual rejects mismatched budget, foreign work order, duplicate invoice and future date', () => {
  const f = {'ct-a-category':'LABOUR','ct-a-date':'2020-01-01','ct-a-desc':'Labour',
    'ct-a-amount':'12','ct-a-invoice':'INV-01','ct-a-vendor':'Vendor','ct-a-budget':'b','ct-a-wo':'w'};
  const h=setup('costtracker',{costBudgets:[{id:'b',projectId:'p',category:'TRAVEL'}],
    workOrders:[{id:'w',projectId:'other'}],costActuals:[{id:'a',projectId:'p',invoiceRef:'inv-01'}]},f);
  h.view.createActual('p'); assert.equal(h.tables.costActuals.length,1);
  h.tables.costBudgets[0].category='LABOUR';
  h.view.createActual('p'); assert.equal(h.tables.costActuals.length,1);
  h.tables.workOrders[0].projectId='p';
  h.view.createActual('p'); assert.equal(h.tables.costActuals.length,1);
  h.elements['ct-a-invoice'].value='INV-02'; h.elements['ct-a-date'].value='2999-01-01';
  h.view.createActual('p'); assert.equal(h.tables.costActuals.length,1);
});
test('procurement derives total and rejects unauthorized or self approval', () => {
  const h=setup('procurement',{projects:[{id:'p'}],procurementOrders:[{id:'po',status:'RAISED',raisedById:'u1'}]},
    {'po-desc':'Oil','po-project':'p','po-qty':'2','po-unit-rate':'12.25','po-total':'999'});
  h.view.advance('po','APPROVED'); assert.equal(h.tables.procurementOrders[0].status,'RAISED');
  h.setUser({id:'u2',role:'VIEWER'}); h.view.advance('po','APPROVED');
  assert.equal(h.tables.procurementOrders[0].status,'RAISED');
  // Stop before rendering while checking the persisted derived amount.
  h.DB.all = t => t === 'projects' ? [{id:'p'}] : [...(h.tables[t] || [])];
  h.setUser({id:'u2',role:'ADMIN'});
  h.view.savePO('');
  assert.equal(h.tables.procurementOrders[1].totalAmount,24.5);
  assert.equal(h.tables.procurementOrders[1].status,'DRAFT');
});
test('procurement rejects zero quantity and preserves a zero rate', () => {
  const h=setup('procurement',{projects:[{id:'p'}]},
    {'po-desc':'Oil','po-project':'p','po-qty':'0','po-unit-rate':'12.25','po-total':'0'});
  h.view.savePO('');
  assert.equal((h.tables.procurementOrders || []).length,0);
  h.elements['po-qty'].value='2';
  h.view.savePO('');
  const row=h.tables.procurementOrders[0];
  assert.equal(row.qty,2);
  assert.equal(row.unitRate,12.25);
  assert.equal(row.totalAmount,24.5);
  let modal='';
  h.ctx.Modal.open=(_,html)=>{modal=html;};
  h.view.openEditModal(row.id);
  assert.match(modal,/id="po-qty"[^>]*value="2"/);
  h.elements['po-qty'].value='2';
  h.elements['po-unit-rate'].value='0';
  h.view.savePO(row.id);
  assert.equal(row.qty,2);
  assert.equal(row.unitRate,0);
  assert.equal(row.totalAmount,0);
  h.view.openEditModal(row.id);
  assert.match(modal,/id="po-unit-rate"[^>]*value="0"/);
  assert.match(modal,/id="po-total"[^>]*value="0"/);
  h.elements['po-qty'].value='';
  h.elements['po-unit-rate'].value='';
  h.view.savePO(row.id);
  assert.equal(row.qty,null);
  assert.equal(row.unitRate,null);
  assert.equal(row.totalAmount,null);
});

test('equipment cannot check out when expired or already in use', () => {
  const h=setup('equipment',{projects:[{id:'p'}],siteEquipment:[{id:'e',status:'AVAILABLE',calibrationDue:'2000-01-01'}]},
    {'co-project':'p','co-notes':''});
  h.view.confirmCheckout('e'); assert.equal(h.tables.siteEquipment[0].status,'AVAILABLE');
  h.tables.siteEquipment[0].calibrationDue='2999-01-01'; h.tables.siteEquipment[0].status='IN_USE';
  h.view.confirmCheckout('e'); assert.equal(h.tables.siteEquipment[0].status,'IN_USE');
  assert.equal(h.tables.equipmentLog,undefined);
});
test('materials rejects excess issue and orphan return', () => {
  const h=setup('materials',{materialCatalog:[{id:'m',currentStockQty:2}],materialIssues:[{id:'i',catalogId:'missing',quantityIssued:3,returnedQty:0}]},
    {'iss-wo':'w','iss-qty':'3','iss-purposeNote':'Test','iss-notes':'','ret-qty':'1','ret-notes':''});
  h.view.issueItem('m'); h.view.returnItem('i');
  assert.equal(h.tables.materialCatalog[0].currentStockQty,2);
  assert.equal(h.tables.materialIssues[0].returnedQty,0);
});
test('warranty requires an override reason for an expired claim', () => {
  const h=setup('warranty',{transformers:[{id:'t',projectId:'p'}]});
  const fd=new Map([['raisedDate','2020-01-02'],['warrantyExpiry','2020-01-01'],['defectDescription','Leak']]);
  h.view.createClaim('t',fd); assert.equal(h.tables.warrantyClaims,undefined);
});
test('alarm threshold rejects nonfinite and negative values', () => {
  const h=setup('alarmmanager',{}, {'ac-type':'TEMP_HIGH','ac-threshold':'Infinity','ac-unit':'Â°C'});
  h.view._saveConfig({preventDefault(){}},'t'); assert.equal(h.tables.alarmConfigs,undefined);
  h.elements['ac-threshold'].value='-1';
  h.view._saveConfig({preventDefault(){}},'t'); assert.equal(h.tables.alarmConfigs,undefined);
});
test('owned views parse without loading shared browser globals', () => {
  for (const name of ['signatures','defects','punchlist','photolog','shifthandover','visitors','attendance','deviation','alarmmanager',
    'spareparts','materials','procurement','equipment','qrmanager','warranty','substation','costtracker']) {
    assert.doesNotThrow(()=>new vm.Script(source(name)),name);
  }
});

test('QR copy and encoding preserve raw payload while HTML sinks escape it', () => {
  const h = setup('qrmanager', {projects:[{id:'p',projectCode:'P&Q',substationName:'A&B'}],
    transformers:[{id:'t',projectId:'p',tagNumber:'T<&',serialNumber:'S&1',mvaRating:10}]});
  let copied, html = '';
  h.ctx.navigator = {clipboard:{writeText: text => { copied=text; return Promise.resolve(); }}};
  h.ctx.renderMain = value => { html=value; };
  h.view.copyPayload('t');
  assert.equal(copied,'TRF:T<&|S:S&1|MVA:10|A&B');
  h.view.render();
  assert.match(html,/TRF:T&lt;&amp;\|S:S&amp;1\|MVA:10\|A&amp;B/);
  h.tables.transformers[0].qrCodePayload='  X<&é  ';
  h.view.copyPayload('t');
  assert.equal(copied,'  X<&é  ');
  assert.deepEqual(h.view.buildQrMatrix(copied),h.view.buildQrMatrix('  X<&é  '));
});

test('attendance rejects future dates, reversed times and duplicate badges', () => {
  const h=setup('attendance',{attendanceRecords:[{id:'a',badgeNumber:'AB-1'}]},
    {'att-form':'','att-personName':'Site Engineer','att-company':'OEM','att-role-sel':'Site Engineer',
     'att-projectId':'','att-date-in':'2999-01-01','att-checkInTime':'09:00','att-checkOutTime':'08:00',
     'att-badgeNumber':'AB-1','att-notes':''});
  const save=()=>h.view.save({preventDefault(){}});
  save(); h.elements['att-date-in'].value='2020-01-01'; save();
  h.elements['att-checkOutTime'].value='10:00'; save();
  assert.equal(h.tables.attendanceRecords.length,1);
});
test('signature requires the current role and a numeric OTP', () => {
  const h=setup('signatures',{signatures:[{id:'s',currentStep:0,status:'PENDING',
    signingChain:[{role:'QA_INSPECTOR',status:'PENDING'}]}]},
    {'sign-method':'OTP','sign-otp':'abcdef'});
  h.view.confirmSign('s',0); h.elements['sign-otp'].value='123456';
  h.view.confirmSign('s',0);
  assert.equal(h.tables.signatures[0].signingChain[0].status,'PENDING');
});
test('bay rejects foreign transformers and nonpositive voltage', () => {
  const h=setup('substation',{projects:[{id:'p'}],transformers:[{id:'t',projectId:'other'}]});
  const fields=new Map([['bayName','Bay 1'],['voltageLevel_kV','-1'],['linkedTransformerId','t']]);
  h.view.createBay(fields,'p'); fields.set('voltageLevel_kV','33'); h.view.createBay(fields,'p');
  assert.equal(h.tables.substationBays,undefined);
});
test('visitor rejects invalid check-in and unknown host', () => {
  const h=setup('visitors',{projects:[{id:'p'}],users:[{id:'u'}]},
    {'vis-name':'Visitor','vis-org':'OEM','vis-purpose':'AUDIT','vis-host':'unknown','vis-checkin':'2020-01-01T09:00'});
  h.view.createVisitor('p'); h.elements['vis-host'].value='u';
  h.elements['vis-checkin'].value='invalid'; h.view.createVisitor('p');
  assert.equal(h.tables.visitors,undefined);
});
