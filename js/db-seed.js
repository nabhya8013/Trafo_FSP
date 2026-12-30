/* Demo seed data used by db.js. */
/* ── Seed Data ─────────────────────────────────────────────────────────── */
function buildInitialStore() {
  const adminId     = uid();
  const hqId        = uid();
  const plantHeadId = uid();
  const engId       = uid();
  const qaId        = uid();
  const safetyId    = uid();
  const custId      = uid();

  const proj1Id  = uid();
  const proj2Id  = uid();
  const proj3Id  = uid();
  const proj4Id  = uid();

  const t1Id = uid();
  const t2Id = uid();
  const t3Id = uid();

  const wo1Id = uid();
  const wo2Id = uid();
  const wo3Id = uid();

  const step1Id = uid();
  const step2Id = uid();
  const step3Id = uid();
  const step4Id = uid();
  const step5Id = uid();
  const step6Id = uid();

  const ptw1Id    = uid();
  const ptw2Id    = uid();
  const loto1Id   = uid();
  const sig1Id    = uid();
  const contact1Id= uid();
  const contact2Id= uid();
  const contact3Id= uid();
  const alarm1Id  = uid();
  const alarm2Id  = uid();
  const alarm3Id  = uid();
  const spare1Id  = uid();
  const spare2Id  = uid();
  const spare3Id  = uid();
  const course1Id = uid();
  const course2Id = uid();
  const subBay1Id = uid();
  const subBay2Id = uid();
  const equip1Id  = uid();
  const equip2Id  = uid();
  const equip3Id  = uid();
  const proc1Id   = uid();
  const proc2Id   = uid();
  const defect1Id = uid();
  const defect2Id = uid();
  const milestone1Id = uid();
  const milestone2Id = uid();
  const milestone3Id = uid();
  const risk1Id   = uid();
  const wc1Id     = uid();
  const tbt1Id    = uid();

  // ── fixed date helpers (relative to seed baseline 2025-04-01)
  const d = (y,m,dy,h=8,mi=0) => new Date(y,m-1,dy,h,mi).toISOString();

  const s = {
    /* ── Users ─────────────────────────────────────────────── */
    users: [
      { id:adminId,     email:'admin@tfsp.com',    passwordHash:'admin123', fullName:'Aravind Sharma',  role:'ADMIN',                 employeeCode:'EMP001', phone:'+91-9876543210', isActive:true, competencyLevel:'L4', department:'Management',  createdAt:d(2024,1,1), updatedAt:d(2024,1,1) },
      { id:hqId,        email:'hq@tfsp.com',       passwordHash:'hq1234',   fullName:'Priya Nair',       role:'SERVICE_MANAGER',        employeeCode:'EMP002', phone:'+91-9876543211', isActive:true, competencyLevel:'L3', department:'Projects',    createdAt:d(2024,1,1), updatedAt:d(2024,1,1) },
      { id:plantHeadId, email:'plant@tfsp.com',    passwordHash:'plant123', fullName:'Ramesh Iyer',      role:'PLANT_HEAD',             employeeCode:'EMP007', phone:'+91-9876543220', isActive:true, competencyLevel:'L3', department:'Operations',  createdAt:d(2024,1,1), updatedAt:d(2024,1,1) },
      { id:engId,       email:'eng@tfsp.com',       passwordHash:'eng123',   fullName:'Rajesh Kumar',     role:'MANUFACTURER_ENGINEER', employeeCode:'EMP003', phone:'+91-9876543212', isActive:true, competencyLevel:'L2', department:'Engineering', createdAt:d(2024,1,1), updatedAt:d(2024,1,1) },
      { id:qaId,        email:'qa@tfsp.com',        passwordHash:'qa1234',   fullName:'Sneha Patel',      role:'QA_INSPECTOR',          employeeCode:'EMP004', phone:'+91-9876543213', isActive:true, competencyLevel:'L2', department:'Quality',     createdAt:d(2024,1,1), updatedAt:d(2024,1,1) },
      { id:safetyId,    email:'safety@tfsp.com',    passwordHash:'safe123',  fullName:'Mohan Das',        role:'SAFETY_OFFICER',        employeeCode:'EMP005', phone:'+91-9876543214', isActive:true, competencyLevel:'L2', department:'HSE',         createdAt:d(2024,1,1), updatedAt:d(2024,1,1) },
      { id:custId,      email:'customer@tfsp.com',  passwordHash:'cust123',  fullName:'Vijay Reddy',      role:'CUSTOMER_REP',          employeeCode:'EMP006', phone:'+91-9876543215', isActive:true, competencyLevel:'L1', department:'Client',      assignedTransformerId:t1Id, createdAt:d(2024,1,1), updatedAt:d(2024,1,1) },
    ],

    /* ── Projects ───────────────────────────────────────────── */
    projects: [
      { id:proj1Id, projectCode:'PRJ-2025-001', title:'PGCIL Substation Upgrade — Pune',      status:'ACTIVE',     clientName:'PGCIL',  substationName:'Pune 400kV GIS Substation', latitude:18.5204, longitude:73.8567, stateCode:'MH', contractedDate:d(2025,1,15), targetDate:d(2025,12,31), managerId:hqId, sapProjectId:'SAP-7821', budget:45000000, createdAt:d(2025,1,15), updatedAt:d(2025,3,10) },
      { id:proj2Id, projectCode:'PRJ-2025-002', title:'NTPC 220kV Auto-Transformer Install',  status:'ACTIVE',     clientName:'NTPC',   substationName:'Sipat 220kV Switchyard',    latitude:22.0880, longitude:82.1726, stateCode:'CT', contractedDate:d(2025,3,1),  targetDate:d(2025,9,30),  managerId:hqId, sapProjectId:'SAP-7835', budget:28000000, createdAt:d(2025,3,1),  updatedAt:d(2025,3,20) },
      { id:proj3Id, projectCode:'PRJ-2025-003', title:'BESCOM Grid Modernisation — Bangalore',status:'DRAFT',      clientName:'BESCOM', substationName:'Hoskote 110kV Substation',  latitude:13.0690, longitude:77.7990, stateCode:'KA', contractedDate:d(2025,6,1),  targetDate:d(2026,3,31),  managerId:hqId, budget:18000000, createdAt:d(2025,5,1),  updatedAt:d(2025,5,1)  },
      { id:proj4Id, projectCode:'PRJ-2024-009', title:'TPDDL EHV Transformer Replacement',    status:'COMPLETED',  clientName:'TPDDL',  substationName:'Rithala 66kV SS',           latitude:28.7041, longitude:77.1025, stateCode:'DL', contractedDate:d(2024,2,1),  targetDate:d(2024,11,30), managerId:hqId, budget:12000000, createdAt:d(2024,2,1),  updatedAt:d(2024,12,5) },
    ],

    /* ── Transformers ───────────────────────────────────────── */
    transformers: [
      { id:t1Id, projectId:proj1Id, serialNumber:'ABB-2025-TRF-001', tagNumber:'T1-PNQ-001', mvaRating:315, kvPrimary:400, kvSecondary:220, vectorGroup:'YNd11', coolingType:'OFAF', oilVolumeLitres:52000, manufacturerId:engId, status:'PRE_COMMISSIONING', qrCodePayload:'TRF:ABB-2025-TRF-001', make:'ABB', yearOfMfr:2024, weightKg:185000, createdAt:d(2025,2,1), updatedAt:d(2025,3,28) },
      { id:t2Id, projectId:proj1Id, serialNumber:'ABB-2025-TRF-002', tagNumber:'T2-PNQ-001', mvaRating:315, kvPrimary:400, kvSecondary:220, vectorGroup:'YNd11', coolingType:'OFAF', oilVolumeLitres:52000, manufacturerId:engId, status:'COMMISSIONING',    qrCodePayload:'TRF:ABB-2025-TRF-002', make:'ABB', yearOfMfr:2024, weightKg:185000, createdAt:d(2025,2,1), updatedAt:d(2025,4,10) },
      { id:t3Id, projectId:proj2Id, serialNumber:'TRF-2025-ATR-001',  tagNumber:'AT1-SIP-001', mvaRating:160, kvPrimary:220, kvSecondary:132, vectorGroup:'YNa0',  coolingType:'ONAN', oilVolumeLitres:28000, manufacturerId:engId, status:'RECEIVED',        qrCodePayload:'TRF:TRF-2025-ATR-001',  make:'',  yearOfMfr:2025, weightKg:92000,  createdAt:d(2025,3,5), updatedAt:d(2025,3,25) },
    ],

    /* ── Work Orders ────────────────────────────────────────── */
    workOrders: [
      { id:wo1Id, projectId:proj1Id, transformerId:t1Id, workOrderCode:'WO-2025-001-PC', type:'PRE_COMMISSIONING', status:'IN_PROGRESS',  assignedToId:engId, scheduledDate:d(2025,4,1),  sapOrderId:'SAPO-10021', priority:'HIGH',   createdAt:d(2025,3,20), updatedAt:d(2025,4,2)  },
      { id:wo2Id, projectId:proj1Id, transformerId:t2Id, workOrderCode:'WO-2025-002-CO', type:'COMMISSIONING',     status:'ASSIGNED',     assignedToId:engId, scheduledDate:d(2025,5,15), priority:'HIGH',   createdAt:d(2025,4,1),  updatedAt:d(2025,4,1)  },
      { id:wo3Id, projectId:proj2Id, transformerId:t3Id, workOrderCode:'WO-2025-003-ER', type:'ERECTION',          status:'DRAFT',        assignedToId:engId, scheduledDate:d(2025,6,1),  priority:'MEDIUM', createdAt:d(2025,3,25), updatedAt:d(2025,3,25) },
    ],

    /* ── Commissioning Steps ────────────────────────────────── */
    commissioningSteps: [
      { id:step1Id, workOrderId:wo1Id, stepCode:'PC-001', title:'Oil Sampling & BDV Test',        description:'Collect oil sample from main tank; perform Breakdown Voltage test. Min 60kV.',         sequence:1, isMandatory:true, status:'PASSED',      standardRef:'IEC 60156',    assignedToId:qaId,  startedAt:d(2025,4,2), completedAt:d(2025,4,2,14), notes:'BDV 74kV avg. Pass.', createdAt:d(2025,3,20), updatedAt:d(2025,4,2) },
      { id:step2Id, workOrderId:wo1Id, stepCode:'PC-002', title:'Insulation Resistance (IR) Test', description:'Measure IR of HV-LV, HV-E and LV-E at 5kV Megger for 60s.',                          sequence:2, isMandatory:true, status:'PASSED',      standardRef:'IEC 60076',    assignedToId:qaId,  startedAt:d(2025,4,3), completedAt:d(2025,4,3,12), notes:'All >100GΩ. Pass.', createdAt:d(2025,3,20), updatedAt:d(2025,4,3) },
      { id:step3Id, workOrderId:wo1Id, stepCode:'PC-003', title:'Tan Delta & Capacitance Test',   description:'Power factor (tan delta) test on HV and LV windings at rated voltage.',                 sequence:3, isMandatory:true, status:'IN_PROGRESS', standardRef:'IEC 60270',    assignedToId:engId, startedAt:d(2025,4,4), notes:'',                   createdAt:d(2025,3,20), updatedAt:d(2025,4,4) },
      { id:step4Id, workOrderId:wo1Id, stepCode:'PC-004', title:'Turns Ratio & Polarity (TTR)',   description:'Verify turns ratio on all tap positions; check polarity with TTR instrument.',          sequence:4, isMandatory:true, status:'PENDING',     standardRef:'IEC 60076',    assignedToId:engId, createdAt:d(2025,3,20), updatedAt:d(2025,3,20) },
      { id:step5Id, workOrderId:wo1Id, stepCode:'PC-005', title:'SFRA Baseline Measurement',      description:'Sweep Frequency Response Analysis to fingerprint transformer windings.',                 sequence:5, isMandatory:true, status:'PENDING',     standardRef:'IEC 60076-18', assignedToId:engId, createdAt:d(2025,3,20), updatedAt:d(2025,3,20) },
      { id:step6Id, workOrderId:wo1Id, stepCode:'PC-006', title:'Final Inspection & Sign-off',    description:'Visual check of fittings, Buchholz relay, breather, conservator. Sign certificate.',    sequence:6, isMandatory:true, status:'PENDING',     standardRef:'Internal',     assignedToId:qaId,  createdAt:d(2025,3,20), updatedAt:d(2025,3,20) },
      { id:uid(),   workOrderId:wo2Id, stepCode:'CO-001', title:'OLTC Operation Test',             description:'Test OLTC through full 33-position range under no-load. Verify stepping and timing.',   sequence:1, isMandatory:true, status:'PENDING',     standardRef:'IEC 60214',    assignedToId:engId, createdAt:d(2025,4,1), updatedAt:d(2025,4,1) },
      { id:uid(),   workOrderId:wo2Id, stepCode:'CO-002', title:'Protection Relay Coordination',   description:'Verify differential, REF, OTI, WTI, Buchholz relay settings.',                        sequence:2, isMandatory:true, status:'PENDING',     standardRef:'IEC 60255',    assignedToId:engId, createdAt:d(2025,4,1), updatedAt:d(2025,4,1) },
      { id:uid(),   workOrderId:wo3Id, stepCode:'ER-001', title:'Foundation Level Check',          description:'Verify civil foundation levels within ±3mm. Check anchor bolt positions.',              sequence:1, isMandatory:true, status:'PENDING',     standardRef:'IS 1893',      assignedToId:engId, createdAt:d(2025,3,25), updatedAt:d(2025,3,25) },
    ],

    /* ── Checklist Items ────────────────────────────────────── */
    checklistItems: [
      { id:uid(), stepId:step1Id, itemCode:'CHK-01', description:'Oil sampling valve accessible & clean',        response:'YES',  isBlocking:true,  respondedById:qaId, respondedAt:d(2025,4,2,9),  photoUrls:[], observation:'',            createdAt:d(2025,3,20), updatedAt:d(2025,4,2) },
      { id:uid(), stepId:step1Id, itemCode:'CHK-02', description:'Sample bottle clean and dry',                   response:'YES',  isBlocking:true,  respondedById:qaId, respondedAt:d(2025,4,2,9),  photoUrls:[], observation:'',            createdAt:d(2025,3,20), updatedAt:d(2025,4,2) },
      { id:uid(), stepId:step1Id, itemCode:'CHK-03', description:'Ambient temp 25°C ± 5°C',                      response:'YES',  isBlocking:false, respondedById:qaId, respondedAt:d(2025,4,2,9),  photoUrls:[], observation:'27°C ambient', createdAt:d(2025,3,20), updatedAt:d(2025,4,2) },
      { id:uid(), stepId:step3Id, itemCode:'CHK-04', description:'Instrument calibration certificate current',    response:null,   isBlocking:true,  photoUrls:[], createdAt:d(2025,3,20), updatedAt:d(2025,3,20) },
      { id:uid(), stepId:step3Id, itemCode:'CHK-05', description:'All LV terminals short-circuited',              response:null,   isBlocking:true,  photoUrls:[], createdAt:d(2025,3,20), updatedAt:d(2025,3,20) },
      { id:uid(), stepId:step2Id, itemCode:'CHK-06', description:'Test voltage 5kV applied for ≥60s',             response:'YES',  isBlocking:true,  respondedById:qaId, respondedAt:d(2025,4,3,10), photoUrls:[], observation:'',            createdAt:d(2025,3,20), updatedAt:d(2025,4,3) },
    ],

    /* ── Test Records ───────────────────────────────────────── */
    testRecords: [
      { id:uid(), stepId:step1Id, testType:'BDV',  conductedById:qaId,  conductedAt:d(2025,4,2,10), rawDataJson:{ readings:[74,72,76,73,75], unit:'kV', standard:'IEC 60156', instrument:'BAUR DTA 100C' }, resultStatus:'PASS', standardLimit:60,  measuredValue:74,  unit:'kV',  attachmentUrls:[], createdAt:d(2025,4,2) },
      { id:uid(), stepId:step2Id, testType:'IR',   conductedById:qaId,  conductedAt:d(2025,4,3,11), rawDataJson:{ HV_LV:'182GΩ', HV_E:'154GΩ', LV_E:'201GΩ', voltage:'5kV', duration:'60s', PI:1.8 },    resultStatus:'PASS', standardLimit:100, measuredValue:154, unit:'GΩ',  attachmentUrls:[], createdAt:d(2025,4,3) },
      { id:uid(), stepId:step1Id, testType:'WTR',  conductedById:qaId,  conductedAt:d(2025,4,2,12), rawDataJson:{ value:8.2, unit:'ppm', method:'Karl Fischer', instrument:'Mettler-Toledo V30' },        resultStatus:'PASS', standardLimit:15,  measuredValue:8.2, unit:'ppm', attachmentUrls:[], createdAt:d(2025,4,2) },
    ],

    /* ── DGA Readings ───────────────────────────────────────── */
    dgaReadings: [
      { id:uid(), transformerId:t1Id, h2:45, ch4:12, c2h6:8, c2h4:6,  c2h2:0.5, co:210, co2:1850, o2:18500, n2:62000, tdcg:281.5, sampledAt:d(2025,4,1),  sampleMethod:'ONLINE', lab:'ERDA Vadodara',    sampledById:engId, createdAt:d(2025,4,1),  updatedAt:d(2025,4,1)  },
      { id:uid(), transformerId:t1Id, h2:52, ch4:15, c2h6:9, c2h4:8,  c2h2:1.2, co:230, co2:1920, o2:18200, n2:61500, tdcg:315.2, sampledAt:d(2025,4,15), sampleMethod:'ONLINE', lab:'ERDA Vadodara',    sampledById:engId, createdAt:d(2025,4,15), updatedAt:d(2025,4,15) },
      { id:uid(), transformerId:t2Id, h2:8,  ch4:4,  c2h6:2, c2h4:1,  c2h2:0,   co:80,  co2:700,  o2:19000, n2:63000, tdcg:95,    sampledAt:d(2025,4,5),  sampleMethod:'MANUAL', lab:'CPRI Bangalore',   sampledById:qaId,  createdAt:d(2025,4,5),  updatedAt:d(2025,4,5)  },
      { id:uid(), transformerId:t3Id, h2:5,  ch4:3,  c2h6:1, c2h4:0.5,c2h2:0,   co:45,  co2:420,  o2:19500, n2:64000, tdcg:54.5,  sampledAt:d(2025,3,28), sampleMethod:'MANUAL', lab:'NABL Lab Chennai',  sampledById:qaId,  createdAt:d(2025,3,28), updatedAt:d(2025,3,28) },
    ],

    /* ── Permits to Work ────────────────────────────────────── */
    permitsToWork: [
      { id:ptw1Id, workOrderId:wo1Id, permitNumber:'PTW-2025-001', title:'HV Bushing Inspection — T1', hazardType:['ELECTRICAL','HV','HEIGHT'], precautions:['De-energize 400kV bay','Apply earths at 3 points','Barricade 5m radius','No lone working'], isolationPoints:{ Bay1:'Open & Locked', EB1:'Engaged', CT1:'Shorted' }, authorizedById:safetyId, issuedToId:engId, validFrom:d(2025,4,4,8), validTo:d(2025,4,4,17), status:'CLOSED',    riskLevel:'HIGH',   createdAt:d(2025,4,3), updatedAt:d(2025,4,4) },
      { id:ptw2Id, workOrderId:wo1Id, permitNumber:'PTW-2025-002', title:'Oil Sampling Under Load',    hazardType:['ELECTRICAL','CHEMICAL'],    precautions:['Wear PPE Class-0 gloves','Use insulated sampling kit','No smoking in 10m'], isolationPoints:{}, authorizedById:safetyId, issuedToId:engId, validFrom:d(2025,4,15,9), validTo:d(2025,4,15,13), status:'ACTIVE',  riskLevel:'MEDIUM', createdAt:d(2025,4,14), updatedAt:d(2025,4,15) },
    ],

    /* ── LOTO Records ───────────────────────────────────────── */
    lotoRecords: [
      { id:loto1Id, permitId:ptw1Id, workOrderId:wo1Id, equipmentTag:'CB-400kV-BAY1', lockoutType:'ELECTRICAL', description:'400kV incomer CB opened and locked', taggedById:safetyId, taggedAt:d(2025,4,4,7,30), removedById:safetyId, removedAt:d(2025,4,4,17,10), status:'REMOVED', lockSerialNo:'LK-2025-001', createdAt:d(2025,4,4), updatedAt:d(2025,4,4) },
      { id:uid(),   permitId:ptw1Id, workOrderId:wo1Id, equipmentTag:'DS-400kV-EB1',  lockoutType:'ELECTRICAL', description:'Earthing switch EB1 closed and locked',  taggedById:safetyId, taggedAt:d(2025,4,4,7,45), removedById:safetyId, removedAt:d(2025,4,4,17,5),  status:'REMOVED', lockSerialNo:'LK-2025-002', createdAt:d(2025,4,4), updatedAt:d(2025,4,4) },
      { id:uid(),   permitId:ptw2Id, workOrderId:wo1Id, equipmentTag:'SV-OIL-T1-BOT', lockoutType:'MECHANICAL', description:'Bottom oil valve locked open for sampling', taggedById:safetyId, taggedAt:d(2025,4,15,9,0), status:'ACTIVE', lockSerialNo:'LK-2025-003', createdAt:d(2025,4,15), updatedAt:d(2025,4,15) },
    ],

    /* ── Signatures ─────────────────────────────────────────── */
    signatures: [
      { id:sig1Id, workOrderId:wo1Id, documentTitle:'Pre-Commissioning Report — T1-PNQ-001', signingChain:[
          { role:'MANUFACTURER_ENGINEER', userId:engId,    name:'Rajesh Kumar',  status:'SIGNED',   signedAt:d(2025,4,5,16), otp:'562891' },
          { role:'QA_INSPECTOR',          userId:qaId,     name:'Sneha Patel',   status:'SIGNED',   signedAt:d(2025,4,6,10), otp:'334712' },
          { role:'CUSTOMER_REP',          userId:custId,   name:'Vijay Reddy',   status:'PENDING',  signedAt:null },
          { role:'THIRD_PARTY_INSPECTOR', userId:null,     name:'TPI — RITES',   status:'AWAITING', signedAt:null },
        ], currentStep:2, status:'IN_PROGRESS', createdAt:d(2025,4,5), updatedAt:d(2025,4,6) },
    ],

    /* ── Environmental Gates ────────────────────────────────── */
    envGates: [
      { id:uid(), stepId:step3Id, workOrderId:wo1Id, gateType:'AMBIENT_TEMP',    thresholdMin:15, thresholdMax:40, unit:'°C',    currentValue:27, isCleared:true,  clearedAt:d(2025,4,4,8), createdAt:d(2025,3,20), updatedAt:d(2025,4,4) },
      { id:uid(), stepId:step3Id, workOrderId:wo1Id, gateType:'HUMIDITY',        thresholdMin:0,  thresholdMax:65, unit:'%RH',   currentValue:58, isCleared:true,  clearedAt:d(2025,4,4,8), createdAt:d(2025,3,20), updatedAt:d(2025,4,4) },
      { id:uid(), stepId:step4Id, workOrderId:wo1Id, gateType:'WIND_SPEED',      thresholdMin:0,  thresholdMax:30, unit:'km/h',  currentValue:12, isCleared:true,  clearedAt:d(2025,4,5,7), createdAt:d(2025,3,20), updatedAt:d(2025,4,5) },
    ],

    /* ── Sensor Readings ────────────────────────────────────── */
    sensorReadings: [
      { id:uid(), transformerId:t1Id, sensorType:'OIL_TEMP',    value:52.4, unit:'°C',  quality:'GOOD', alertTriggered:false, recordedAt:d(2025,4,15,8,0),  createdAt:d(2025,4,15) },
      { id:uid(), transformerId:t1Id, sensorType:'OIL_TEMP',    value:55.1, unit:'°C',  quality:'GOOD', alertTriggered:false, recordedAt:d(2025,4,15,12,0), createdAt:d(2025,4,15) },
      { id:uid(), transformerId:t1Id, sensorType:'WINDING_TEMP',value:68.3, unit:'°C',  quality:'GOOD', alertTriggered:false, recordedAt:d(2025,4,15,8,0),  createdAt:d(2025,4,15) },
      { id:uid(), transformerId:t1Id, sensorType:'OIL_MOISTURE', value:8.2, unit:'ppm', quality:'GOOD', alertTriggered:false, recordedAt:d(2025,4,15,8,0),  createdAt:d(2025,4,15) },
      { id:uid(), transformerId:t2Id, sensorType:'OIL_TEMP',    value:48.6, unit:'°C',  quality:'GOOD', alertTriggered:false, recordedAt:d(2025,4,15,8,0),  createdAt:d(2025,4,15) },
      { id:uid(), transformerId:t2Id, sensorType:'WINDING_TEMP',value:61.2, unit:'°C',  quality:'GOOD', alertTriggered:false, recordedAt:d(2025,4,15,8,0),  createdAt:d(2025,4,15) },
      { id:uid(), transformerId:t1Id, sensorType:'OIL_LEVEL',   value:87,   unit:'%',   quality:'GOOD', alertTriggered:false, recordedAt:d(2025,4,15,8,0),  createdAt:d(2025,4,15) },
      { id:uid(), transformerId:t1Id, sensorType:'LOAD_CURRENT', value:412, unit:'A',   quality:'GOOD', alertTriggered:false, recordedAt:d(2025,4,15,12,0), createdAt:d(2025,4,15) },
    ],

    /* ── Defects ────────────────────────────────────────────── */
    defects: [
      { id:defect1Id, workOrderId:wo1Id, transformerId:t1Id, projectId:proj1Id, defectCode:'DEF-2025-001', title:'Buchholz relay float stuck', description:'Buchholz relay float found stuck in intermediate position during inspection. Does not trip at simulated gas injection.', severity:'HIGH',   status:'OPEN',     category:'PROTECTION', reportedById:engId, reportedAt:d(2025,4,3,15), assignedToId:engId, dueDate:d(2025,4,10), photoUrls:[], createdAt:d(2025,4,3), updatedAt:d(2025,4,3) },
      { id:defect2Id, workOrderId:wo1Id, transformerId:t1Id, projectId:proj1Id, defectCode:'DEF-2025-002', title:'Oil seepage at bottom valve flange', description:'Minor oil seepage observed at DN50 bottom drain valve flange. Estimated 2–3 drops/min. Requires gasket replacement.', severity:'MEDIUM', status:'RESOLVED', category:'SEALING',    reportedById:qaId,  reportedAt:d(2025,4,2,11), assignedToId:engId, dueDate:d(2025,4,7),  resolvedAt:d(2025,4,6), resolution:'Replaced PTFE gasket. No further seepage.', createdAt:d(2025,4,2), updatedAt:d(2025,4,6) },
      { id:uid(),     workOrderId:wo2Id, transformerId:t2Id, projectId:proj1Id, defectCode:'DEF-2025-003', title:'OLTC drive motor intermittent fault', description:'OLTC drive motor trips on thermal protection during rapid cycling. Motor winding temperature exceeds 130°C.', severity:'HIGH',   status:'OPEN',     category:'MECHANICAL', reportedById:engId, reportedAt:d(2025,4,12), assignedToId:engId, dueDate:d(2025,4,20), photoUrls:[], createdAt:d(2025,4,12), updatedAt:d(2025,4,12) },
    ],

    /* ── Oil Log ────────────────────────────────────────────── */
    oilLog: [
      { id:uid(), transformerId:t1Id, workOrderId:wo1Id, entryType:'TOP_UP',     volumeLitres:350,   oilGrade:'IEC 60296 Class II', notes:'Post-assembly oil settling loss', operatorId:engId, recordedAt:d(2025,3,30), bdvBeforeKV:null, bdvAfterKV:74, createdAt:d(2025,3,30), updatedAt:d(2025,3,30) },
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, entryType:'FILTRATION', volumeLitres:52000, oilGrade:'IEC 60296 Class II', notes:'Pre-commissioning oil purification run', operatorId:engId, recordedAt:d(2025,4,8), bdvBeforeKV:58, bdvAfterKV:76, createdAt:d(2025,4,8), updatedAt:d(2025,4,8) },
    ],

    /* ── Instruments / Calibration ──────────────────────────── */
    instruments: [
      { id:uid(), instrumentCode:'INST-001', name:'BAUR DTA 100C BDV Tester',          model:'DTA 100C',   make:'BAUR',         serialNo:'DTA-88321', calibratedAt:d(2025,1,10), calibrationDueAt:d(2026,1,10), calibrationCert:'NABL/2025/001', assignedToId:engId, projectId:proj1Id, status:'ACTIVE', createdAt:d(2025,1,10), updatedAt:d(2025,1,10) },
      { id:uid(), instrumentCode:'INST-002', name:'Megger MIT1025 Insulation Tester',  model:'MIT1025',    make:'Megger',       serialNo:'MG-44291',  calibratedAt:d(2025,2,5),  calibrationDueAt:d(2026,2,5),  calibrationCert:'NABL/2025/007', assignedToId:engId, projectId:proj1Id, status:'ACTIVE', createdAt:d(2025,2,5),  updatedAt:d(2025,2,5)  },
      { id:uid(), instrumentCode:'INST-003', name:'Doble M4000 Tan Delta Analyser',    model:'M4000',      make:'Doble',        serialNo:'DB-09812',  calibratedAt:d(2025,1,20), calibrationDueAt:d(2026,1,20), calibrationCert:'NABL/2025/012', assignedToId:engId, projectId:proj1Id, status:'ACTIVE', createdAt:d(2025,1,20), updatedAt:d(2025,1,20) },
      { id:uid(), instrumentCode:'INST-004', name:'Omicron CPC 100 Multi-Function',    model:'CPC 100',    make:'Omicron',      serialNo:'OM-19922',  calibratedAt:d(2025,3,1),  calibrationDueAt:d(2026,3,1),  calibrationCert:'NABL/2025/021', assignedToId:engId, projectId:proj1Id, status:'ACTIVE', createdAt:d(2025,3,1),  updatedAt:d(2025,3,1)  },
    ],

    /* ── Incidents ──────────────────────────────────────────── */
    incidents: [
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, incidentNo:'INC-2025-001', title:'Minor oil spill during sampling', type:'ENVIRONMENTAL', severity:'LOW',    description:'Approx 2L transformer oil spilled on concrete plinth during sampling. Contained with absorbent granules. No injury.', reportedById:safetyId, reportedAt:d(2025,4,2,11,30), injuredPersonnel:[], rootCause:'Improper valve closure technique', correctionAction:'Toolbox talk conducted. Closed-loop sampling kit mandated.',    status:'CLOSED',  createdAt:d(2025,4,2), updatedAt:d(2025,4,5) },
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, incidentNo:'INC-2025-002', title:'Near miss — scaffolding plank unsecured', type:'SAFETY', severity:'MEDIUM', description:'Worker observed standing on unsecured scaffolding plank at 4m height. Plank was not tied at both ends. No injury. Immediate stop-work issued.', reportedById:safetyId, reportedAt:d(2025,4,7,9,0), injuredPersonnel:[], rootCause:'Supervisor not present at erection of scaffolding', correctionAction:'Mandatory safety officer sign-off before working at height >2m', status:'CLOSED',  createdAt:d(2025,4,7), updatedAt:d(2025,4,9) },
    ],

    /* ── Contacts ───────────────────────────────────────────── */
    contacts: [
      { id:contact1Id, projectId:proj1Id, fullName:'Suresh Menon',     organisation:'PGCIL',                  designation:'EIC (Electrical)',      email:'s.menon@pgcil.in',        phone:'+91-9811223344', role:'CUSTOMER_EIC',    isOnSite:true,  arrivalDate:d(2025,3,25), createdAt:d(2025,1,20), updatedAt:d(2025,3,25) },
      { id:contact2Id, projectId:proj1Id, fullName:'Kavitha Rao',       organisation:'RITES Ltd',              designation:'TPI — Lead Inspector',  email:'k.rao@rites.com',          phone:'+91-9722334455', role:'TPI',             isOnSite:true,  arrivalDate:d(2025,4,1),  createdAt:d(2025,2,10), updatedAt:d(2025,4,1)  },
      { id:contact3Id, projectId:proj2Id, fullName:'Anil Srivastava',   organisation:'NTPC Limited',           designation:'GM (E&C)',              email:'a.srivastava@ntpc.co.in',  phone:'+91-9988776655', role:'CUSTOMER_EIC',    isOnSite:false, createdAt:d(2025,3,5),  updatedAt:d(2025,3,5)  },
      { id:uid(),      projectId:proj1Id, fullName:'Dr. P. Krishnaswamy',organisation:'ABB India Ltd',         designation:'Service Manager',       email:'p.krishnaswamy@in.abb.com',phone:'+91-9765432100', role:'MANUFACTURER_REP',isOnSite:false, createdAt:d(2025,1,15), updatedAt:d(2025,1,15) },
    ],

    /* ── Notifications ──────────────────────────────────────── */
    notifications: [
      { id:uid(), userId:engId,    type:'STEP_ASSIGNED',   title:'Step PC-003 assigned to you',        message:'Tan Delta & Capacitance Test on WO-2025-001-PC is now assigned to you.', entityType:'CommissioningStep', entityId:step3Id, isRead:false, createdAt:d(2025,4,4,8)  },
      { id:uid(), userId:qaId,     type:'SIGN_REQUESTED',  title:'Signature requested on PC Report',   message:'Please review and sign the Pre-Commissioning Report for T1-PNQ-001.',       entityType:'Signature',         entityId:sig1Id,  isRead:false, createdAt:d(2025,4,6,10) },
      { id:uid(), userId:safetyId, type:'PTW_EXPIRING',    title:'PTW-2025-002 expires in 2 hours',    message:'Permit PTW-2025-002 for T1 oil sampling expires at 13:00 today.',           entityType:'PermitToWork',      entityId:ptw2Id,  isRead:false, createdAt:d(2025,4,15,11)},
      { id:uid(), userId:hqId,     type:'DEFECT_HIGH',     title:'High severity defect raised',        message:'DEF-2025-001: Buchholz relay float stuck on T1-PNQ-001. Immediate attention required.', entityType:'Defect', entityId:defect1Id, isRead:true, createdAt:d(2025,4,3,15) },
      { id:uid(), userId:engId,    type:'DGA_ALERT',       title:'DGA TDCG increased 12% on T1',       message:'TDCG rose from 281.5 to 315.2 ppm. Monitor closely.',                      entityType:'Transformer',       entityId:t1Id,    isRead:false, createdAt:d(2025,4,15,8) },
    ],

    /* ── Risk Assessments ───────────────────────────────────── */
    riskAssessments: [
      { id:risk1Id, projectId:proj1Id, workOrderId:wo1Id, raNumber:'RA-2025-001', title:'HV Transformer Pre-Commissioning Activities', preparedById:safetyId, reviewedById:hqId, approvedById:hqId, status:'APPROVED', approvedAt:d(2025,3,28), validUntil:d(2025,12,31),
        hazards:[
          { id:'H1', description:'Contact with energised HV bushing', likelihood:2, severity:5, riskRating:10, controls:['Maintain 3m exclusion zone','Use PPE Class-4 gloves','Prove dead with voltage indicator'] },
          { id:'H2', description:'Oil fire/explosion',                 likelihood:1, severity:5, riskRating:5,  controls:['No ignition sources','Fire extinguisher on standby','No smoking within 15m'] },
          { id:'H3', description:'Fall from height on transformer tank',likelihood:2, severity:4, riskRating:8,  controls:['Fitted walkways and handrails only','Full body harness >2m','Buddy system'] },
        ], createdAt:d(2025,3,25), updatedAt:d(2025,3,28) },
    ],

    /* ── Material Catalog ───────────────────────────────────── */
    materialCatalog: [
      { id:uid(), materialCode:'MAT-OIL-001',   description:'Transformer Oil IEC 60296 Class II (new)',    category:'OIL',           unit:'litres', unitCost:95,    make:'Apar Industries',  createdAt:d(2025,1,1), updatedAt:d(2025,1,1) },
      { id:uid(), materialCode:'MAT-GASKET-001', description:'PTFE Spiral Wound Gasket DN50 PN16',          category:'SEALING',       unit:'nos',   unitCost:380,   make:'Flexitallic',      createdAt:d(2025,1,1), updatedAt:d(2025,1,1) },
      { id:uid(), materialCode:'MAT-SILICA-001', description:'Silica Gel Breather Granules (Blue)',         category:'MAINTENANCE',   unit:'kg',    unitCost:220,   make:'Clariant',         createdAt:d(2025,1,1), updatedAt:d(2025,1,1) },
      { id:uid(), materialCode:'MAT-FUSE-001',   description:'HRC Fuse 63A 11kV (HV side)',                 category:'PROTECTION',    unit:'nos',   unitCost:1200,  make:'L&T',              createdAt:d(2025,1,1), updatedAt:d(2025,1,1) },
    ],

    /* ── Material Issues ────────────────────────────────────── */
    materialIssues: [
      { id:uid(), workOrderId:wo1Id, projectId:proj1Id, materialCode:'MAT-OIL-001',   description:'Transformer Oil IEC 60296 Class II', quantityIssued:350, unit:'litres', issuedById:engId, issuedAt:d(2025,3,30), purposeNote:'Topping up after assembly oil settling', createdAt:d(2025,3,30), updatedAt:d(2025,3,30) },
      { id:uid(), workOrderId:wo1Id, projectId:proj1Id, materialCode:'MAT-GASKET-001', description:'PTFE Gasket DN50',                   quantityIssued:2,   unit:'nos',   issuedById:engId, issuedAt:d(2025,4,5),  purposeNote:'Replacement of leaking bottom valve gasket', createdAt:d(2025,4,5), updatedAt:d(2025,4,5) },
    ],

    /* ── Daily Reports ──────────────────────────────────────── */
    dailyReports: [
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, reportDate:d(2025,4,2), reportNo:'DR-2025-001-082', preparedById:engId, weatherCondition:'Sunny, 31°C', manpowerCount:8, activitiesCompleted:['Oil sampling completed','BDV test — 5 readings','Insulation resistance test HV-E','Water content test'], activitiesPlanned:['Tan delta test','SFRA baseline'], issuesRaised:'Minor oil seep at bottom valve corrected', progress:25, createdAt:d(2025,4,2,17), updatedAt:d(2025,4,2) },
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, reportDate:d(2025,4,3), reportNo:'DR-2025-001-083', preparedById:engId, weatherCondition:'Partly cloudy, 29°C', manpowerCount:8, activitiesCompleted:['Megger IR test completed','All 3 winding combinations tested','Results recorded'], activitiesPlanned:['Tan delta test','Turns ratio test'], issuesRaised:'None', progress:38, createdAt:d(2025,4,3,17), updatedAt:d(2025,4,3) },
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, reportDate:d(2025,4,4), reportNo:'DR-2025-001-084', preparedById:engId, weatherCondition:'Overcast, 27°C', manpowerCount:10, activitiesCompleted:['Tan delta test started','Doble M4000 set up','HV winding tan delta complete'], activitiesPlanned:['LV winding tan delta','Turns ratio full range'], issuesRaised:'Ambient humidity 68% — exceeded limit; test paused for 1 hour', progress:48, createdAt:d(2025,4,4,17), updatedAt:d(2025,4,4) },
    ],

    /* ── Punch List ─────────────────────────────────────────── */
    punchItems: [
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, transformerId:t1Id, punchCode:'PL-2025-001', description:'Buchholz relay cover not painted — bare metal exposed', category:'COSMETIC',  severity:'LOW',    status:'OPEN',     raisedById:qaId,  raisedAt:d(2025,4,3), dueDate:d(2025,4,20), responsibleParty:'ABB India', photoUrls:[], createdAt:d(2025,4,3), updatedAt:d(2025,4,3) },
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, transformerId:t1Id, punchCode:'PL-2025-002', description:'Rating plate nameplate — vector group diagram missing',   category:'DOCUMENTATION', severity:'MEDIUM', status:'CLOSED',   raisedById:qaId,  raisedAt:d(2025,4,3), dueDate:d(2025,4,12), resolvedAt:d(2025,4,10), responsibleParty:'ABB India', resolution:'New nameplate affixed.', createdAt:d(2025,4,3), updatedAt:d(2025,4,10) },
      { id:uid(), projectId:proj1Id, workOrderId:wo2Id, transformerId:t2Id, punchCode:'PL-2025-003', description:'OLTC motor heater not functional — terminal box cold',    category:'ELECTRICAL', severity:'HIGH',   status:'OPEN',     raisedById:engId, raisedAt:d(2025,4,12), dueDate:d(2025,4,18), responsibleParty:'ABB India', photoUrls:[], createdAt:d(2025,4,12), updatedAt:d(2025,4,12) },
    ],

    /* ── Documents ──────────────────────────────────────────── */
    documents: [
      { id:uid(), projectId:proj1Id, transformerId:t1Id, docCode:'DOC-2025-001', title:'Factory Acceptance Test (FAT) Report — T1-PNQ-001', category:'TEST_REPORT',   fileType:'PDF', fileSize:4200000, uploadedById:engId, uploadedAt:d(2025,2,15), version:'1.0', status:'APPROVED', approvedById:qaId, approvedAt:d(2025,2,20), tags:['FAT','Test Report','ABB'], createdAt:d(2025,2,15), updatedAt:d(2025,2,20) },
      { id:uid(), projectId:proj1Id, transformerId:t1Id, docCode:'DOC-2025-002', title:'Transformer Test Certificate IEC 60076',                category:'CERTIFICATE',  fileType:'PDF', fileSize:2800000, uploadedById:engId, uploadedAt:d(2025,2,15), version:'1.0', status:'APPROVED', approvedById:qaId, approvedAt:d(2025,2,18), tags:['Certificate','IEC 60076'], createdAt:d(2025,2,15), updatedAt:d(2025,2,18) },
      { id:uid(), projectId:proj1Id, docCode:'DOC-2025-003', title:'Pre-Commissioning Procedure Rev 3',                       category:'PROCEDURE',    fileType:'PDF', fileSize:1500000, uploadedById:hqId,  uploadedAt:d(2025,3,1),  version:'3.0', status:'APPROVED', approvedById:hqId,  approvedAt:d(2025,3,5),  tags:['Procedure','Commissioning'], createdAt:d(2025,3,1), updatedAt:d(2025,3,5) },
      { id:uid(), projectId:proj1Id, docCode:'DOC-2025-004', title:'Single Line Diagram — Pune 400kV GIS',                   category:'DRAWING',      fileType:'DWG', fileSize:8500000, uploadedById:hqId,  uploadedAt:d(2025,1,20), version:'2.1', status:'APPROVED', approvedById:hqId,  approvedAt:d(2025,1,22), tags:['SLD','Drawing','400kV'], createdAt:d(2025,1,20), updatedAt:d(2025,1,22) },
    ],

    /* ── Training ───────────────────────────────────────────── */
    trainingCourses: [
      { id:course1Id, courseCode:'TRG-001', title:'EHV Transformer Pre-Commissioning Safety',       category:'SAFETY',      durationHours:8,  mandatory:true,  expiryMonths:12, conductedById:safetyId, createdAt:d(2025,1,5), updatedAt:d(2025,1,5) },
      { id:course2Id, courseCode:'TRG-002', title:'IEC 60076 Transformer Testing Techniques',       category:'TECHNICAL',   durationHours:16, mandatory:true,  expiryMonths:24, conductedById:engId,    createdAt:d(2025,1,5), updatedAt:d(2025,1,5) },
      { id:uid(),     courseCode:'TRG-003', title:'Permit to Work System & LOTO Procedures',        category:'SAFETY',      durationHours:4,  mandatory:true,  expiryMonths:12, conductedById:safetyId, createdAt:d(2025,1,5), updatedAt:d(2025,1,5) },
      { id:uid(),     courseCode:'TRG-004', title:'DGA Analysis & Rogers Ratio Interpretation',     category:'TECHNICAL',   durationHours:8,  mandatory:false, expiryMonths:36, conductedById:engId,    createdAt:d(2025,1,5), updatedAt:d(2025,1,5) },
    ],

    trainingRecords: [
      { id:uid(), courseId:course1Id, userId:engId,    trainingDate:d(2025,2,5),  score:92, status:'PASSED', certificateNo:'CERT-TRG-001-ENG', expiryDate:d(2026,2,5),  trainedById:safetyId, createdAt:d(2025,2,5), updatedAt:d(2025,2,5) },
      { id:uid(), courseId:course1Id, userId:qaId,     trainingDate:d(2025,2,5),  score:88, status:'PASSED', certificateNo:'CERT-TRG-001-QA',  expiryDate:d(2026,2,5),  trainedById:safetyId, createdAt:d(2025,2,5), updatedAt:d(2025,2,5) },
      { id:uid(), courseId:course2Id, userId:engId,    trainingDate:d(2025,2,12), score:95, status:'PASSED', certificateNo:'CERT-TRG-002-ENG', expiryDate:d(2027,2,12), trainedById:engId,    createdAt:d(2025,2,12), updatedAt:d(2025,2,12) },
      { id:uid(), courseId:course2Id, userId:qaId,     trainingDate:d(2025,2,12), score:91, status:'PASSED', certificateNo:'CERT-TRG-002-QA',  expiryDate:d(2027,2,12), trainedById:engId,    createdAt:d(2025,2,12), updatedAt:d(2025,2,12) },
    ],

    /* ── Shift Handovers ────────────────────────────────────── */
    shiftHandovers: [
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, shiftDate:d(2025,4,4), shiftType:'DAY', outgoingEngineer:engId, incomingEngineer:engId, workCompleted:'Tan delta test HV winding completed. Doble M4000 set up and calibrated.', workPending:'LV winding tan delta remaining. TTR test planned tomorrow.', safetyObservations:'Safety perimeter tape re-checked at shift change.', openDefects:[defect1Id], handoverTime:d(2025,4,4,18), acknowledgedAt:d(2025,4,4,18,15), status:'ACKNOWLEDGED', createdAt:d(2025,4,4,18), updatedAt:d(2025,4,4,18,15) },
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, shiftDate:d(2025,4,5), shiftType:'DAY', outgoingEngineer:engId, incomingEngineer:engId, workCompleted:'LV winding tan delta complete. All readings within limits. TTR check all 33 tap positions started.', workPending:'TTR check 7 positions remaining. SFRA baseline measurement scheduled.', safetyObservations:'No incidents.', openDefects:[defect1Id], handoverTime:d(2025,4,5,18), acknowledgedAt:d(2025,4,5,18,10), status:'ACKNOWLEDGED', createdAt:d(2025,4,5,18), updatedAt:d(2025,4,5,18,10) },
    ],

    /* ── Cost Budgets & Actuals ──────────────────────────────── */
    costBudgets: [
      { id:uid(), projectId:proj1Id, category:'MANPOWER',    description:'Field engineering manpower (12 months)', budgetAmount:8400000,  currency:'INR', periodStart:d(2025,1,15), periodEnd:d(2025,12,31), createdAt:d(2025,1,15), updatedAt:d(2025,1,15) },
      { id:uid(), projectId:proj1Id, category:'EQUIPMENT',   description:'Test equipment hire & calibration',       budgetAmount:1200000,  currency:'INR', periodStart:d(2025,1,15), periodEnd:d(2025,12,31), createdAt:d(2025,1,15), updatedAt:d(2025,1,15) },
      { id:uid(), projectId:proj1Id, category:'CONSUMABLES', description:'Oils, gaskets, consumables',              budgetAmount:480000,   currency:'INR', periodStart:d(2025,1,15), periodEnd:d(2025,12,31), createdAt:d(2025,1,15), updatedAt:d(2025,1,15) },
      { id:uid(), projectId:proj2Id, category:'MANPOWER',    description:'Field engineering manpower (7 months)',   budgetAmount:4900000,  currency:'INR', periodStart:d(2025,3,1),  periodEnd:d(2025,9,30),  createdAt:d(2025,3,1),  updatedAt:d(2025,3,1)  },
    ],

    costActuals: [
      { id:uid(), projectId:proj1Id, category:'MANPOWER',    description:'April 2025 manpower cost',  amount:700000, currency:'INR', billDate:d(2025,4,30), poNumber:'PO-MAN-001', approvedById:hqId, createdAt:d(2025,4,30), updatedAt:d(2025,4,30) },
      { id:uid(), projectId:proj1Id, category:'EQUIPMENT',   description:'Doble M4000 hire — April',  amount:85000,  currency:'INR', billDate:d(2025,4,30), poNumber:'PO-EQP-001', approvedById:hqId, createdAt:d(2025,4,30), updatedAt:d(2025,4,30) },
      { id:uid(), projectId:proj1Id, category:'CONSUMABLES', description:'Oil topping up — 350L',     amount:33250,  currency:'INR', billDate:d(2025,3,30), poNumber:'PO-CON-001', approvedById:hqId, createdAt:d(2025,3,30), updatedAt:d(2025,3,30) },
    ],

    /* ── Milestones ─────────────────────────────────────────── */
    milestones: [
      { id:milestone1Id, projectId:proj1Id, milestoneCode:'MS-001', title:'Transformer Arrival at Site',          dueDate:d(2025,2,28), completedDate:d(2025,3,2),  status:'COMPLETED', linkedPaymentPct:15, responsibleId:hqId,  createdAt:d(2025,1,20), updatedAt:d(2025,3,2)  },
      { id:milestone2Id, projectId:proj1Id, milestoneCode:'MS-002', title:'Pre-Commissioning Tests Complete',     dueDate:d(2025,4,30), completedDate:null,          status:'IN_PROGRESS',linkedPaymentPct:20, responsibleId:engId, createdAt:d(2025,1,20), updatedAt:d(2025,4,1)  },
      { id:milestone3Id, projectId:proj1Id, milestoneCode:'MS-003', title:'Commissioning & Energisation',         dueDate:d(2025,7,31), completedDate:null,          status:'NOT_STARTED',linkedPaymentPct:30, responsibleId:engId, createdAt:d(2025,1,20), updatedAt:d(2025,1,20) },
      { id:uid(),        projectId:proj1Id, milestoneCode:'MS-004', title:'Provisional Acceptance Certificate',   dueDate:d(2025,9,30), completedDate:null,          status:'NOT_STARTED',linkedPaymentPct:25, responsibleId:hqId,  createdAt:d(2025,1,20), updatedAt:d(2025,1,20) },
      { id:uid(),        projectId:proj2Id, milestoneCode:'MS-P2-001', title:'Auto-Transformer Installation Complete',dueDate:d(2025,6,30), completedDate:null,          status:'NOT_STARTED',linkedPaymentPct:25, responsibleId:engId, createdAt:d(2025,3,5),  updatedAt:d(2025,3,5)  },
    ],

    /* ── Hot Work Permits ───────────────────────────────────── */
    hotWorkPermits: [
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, permitNo:'HWP-2025-001', title:'Welding of earth bus bracket', location:'T1 transformer plinth, north side', hotWorkType:'WELDING', fireWatchRequired:true, fireWatchPersonId:safetyId, authorizedById:safetyId, issuedToId:engId, validFrom:d(2025,3,28,9), validTo:d(2025,3,28,17), precautions:['Fire extinguisher 2m','Welding screen','Remove oil-soaked materials','Continuous fire watch for 1hr post work'], status:'CLOSED', createdAt:d(2025,3,27), updatedAt:d(2025,3,28,18) },
    ],

    /* ── Visitors ───────────────────────────────────────────── */
    visitors: [
      { id:uid(), projectId:proj1Id, visitorName:'Suresh Menon',     organisation:'PGCIL',         designation:'EIC',              purpose:'Witness pre-commissioning tests', vehicleNo:'MH12-AB-1234', inductionCompleted:true, inductionById:safetyId, entryTime:d(2025,4,3,9), exitTime:d(2025,4,3,17,30), escortedById:engId, badgeNo:'VIS-001', createdAt:d(2025,4,3), updatedAt:d(2025,4,3) },
      { id:uid(), projectId:proj1Id, visitorName:'Kavitha Rao',      organisation:'RITES Ltd',     designation:'TPI Inspector',    purpose:'TPI inspection — pre-commissioning', vehicleNo:'MH14-CD-5678', inductionCompleted:true, inductionById:safetyId, entryTime:d(2025,4,4,8,30), exitTime:d(2025,4,4,18), escortedById:qaId, badgeNo:'VIS-002', createdAt:d(2025,4,4), updatedAt:d(2025,4,4) },
      { id:uid(), projectId:proj1Id, visitorName:'Rajan Pillai',     organisation:'ABB HQ',        designation:'Product Specialist',purpose:'Technical review of Tan Delta results', vehicleNo:'MH01-EF-9012', inductionCompleted:true, inductionById:safetyId, entryTime:d(2025,4,5,10), exitTime:d(2025,4,5,16), escortedById:engId, badgeNo:'VIS-003', createdAt:d(2025,4,5), updatedAt:d(2025,4,5) },
    ],

    /* ── Toolbox Talks ──────────────────────────────────────── */
    toolboxTalks: [
      { id:tbt1Id, projectId:proj1Id, workOrderId:wo1Id, tbtNo:'TBT-2025-001', topic:'Oil Spill Prevention & Response', conductedById:safetyId, date:d(2025,4,2,7,30), duration:20, attendees:[engId, qaId], keyPoints:['Always close valves before disconnecting hoses','Absorbent granules at sampling station','Spill response — contain, report, record'], actionItems:['Sampling kit to include drip tray'], status:'COMPLETED', createdAt:d(2025,4,2,7,30), updatedAt:d(2025,4,2) },
      { id:uid(),  projectId:proj1Id, workOrderId:wo1Id, tbtNo:'TBT-2025-002', topic:'Working at Height — Scaffolding Safety', conductedById:safetyId, date:d(2025,4,7,7,30), duration:25, attendees:[engId, qaId], keyPoints:['All planks to be tied at both ends','Full body harness mandatory above 2m','Supervisor sign-off before work starts'], actionItems:['Safety officer to inspect scaffolding before each shift'], status:'COMPLETED', createdAt:d(2025,4,7,7,30), updatedAt:d(2025,4,7) },
      { id:uid(),  projectId:proj1Id, tbtNo:'TBT-2025-003', topic:'PTW System Awareness Refresher', conductedById:safetyId, date:d(2025,4,14,7,30), duration:15, attendees:[engId, qaId], keyPoints:['No work to start without valid PTW','PTW must be physically present at work location','Any scope change needs re-issue of PTW'], actionItems:[], status:'COMPLETED', createdAt:d(2025,4,14), updatedAt:d(2025,4,14) },
    ],

    /* ── Health Index ───────────────────────────────────────── */
    healthSnapshots: [
      { id:uid(), transformerId:t1Id, calculatedAt:d(2025,4,15), overallScore:72, drScore:88, oilScore:76, electricalScore:82, thermalScore:65, mechanicalScore:70, condition:'GOOD', scoringMethod:'IEC_62272', calculatedById:engId, notes:'TDCG slightly elevated — monitor monthly', createdAt:d(2025,4,15), updatedAt:d(2025,4,15) },
      { id:uid(), transformerId:t2Id, calculatedAt:d(2025,4,10), overallScore:91, drScore:95, oilScore:92, electricalScore:93, thermalScore:88, mechanicalScore:90, condition:'EXCELLENT', scoringMethod:'IEC_62272', calculatedById:engId, notes:'All parameters within healthy range', createdAt:d(2025,4,10), updatedAt:d(2025,4,10) },
    ],

    /* ── Energy Meter Readings ──────────────────────────────── */
    meterReadings: [
      { id:uid(), transformerId:t1Id, meterTag:'EM-T1-HV', readingDate:d(2025,4,1), kwhImport:0,      kwhExport:0,     kvarh:0,     pf:0,    voltageL1:399.8, voltageL2:400.2, voltageL3:400.1, currentL1:0,   notes:'Pre-energisation', recordedById:engId, createdAt:d(2025,4,1) },
      { id:uid(), transformerId:t2Id, meterTag:'EM-T2-HV', readingDate:d(2025,4,10), kwhImport:18420, kwhExport:0,     kvarh:2210,  pf:0.97, voltageL1:399.5, voltageL2:400.0, voltageL3:399.8, currentL1:412, notes:'Normal operation', recordedById:engId, createdAt:d(2025,4,10) },
      { id:uid(), transformerId:t2Id, meterTag:'EM-T2-HV', readingDate:d(2025,4,15), kwhImport:27850, kwhExport:0,     kvarh:3380,  pf:0.97, voltageL1:400.1, voltageL2:399.9, voltageL3:400.3, currentL1:418, notes:'Normal operation', recordedById:engId, createdAt:d(2025,4,15) },
    ],

    /* ── Thermal Records ────────────────────────────────────── */
    thermalRecords: [
      { id:uid(), transformerId:t1Id, workOrderId:wo1Id, inspectionDate:d(2025,4,6), performedById:qaId, cameraModel:'FLIR T860', ambientTempC:29, maxHotspotC:52, hotspotLocation:'HV bushing A-phase terminal', referencePointC:28, deltaT:24, finding:'NORMAL', recommendation:'No action required. Continue monitoring.', imageCount:12, createdAt:d(2025,4,6), updatedAt:d(2025,4,6) },
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, inspectionDate:d(2025,4,13), performedById:qaId, cameraModel:'FLIR T860', ambientTempC:31, maxHotspotC:48, hotspotLocation:'OLTC drive mechanism housing', referencePointC:30, deltaT:18, finding:'NORMAL', recommendation:'No action required.', imageCount:8, createdAt:d(2025,4,13), updatedAt:d(2025,4,13) },
    ],

    /* ── OLTC Log & Settings ────────────────────────────────── */
    oltcLog: [
      { id:uid(), transformerId:t1Id, logDate:d(2025,4,5,10,30), operationType:'MANUAL_TEST', fromPosition:1,  toPosition:17, operationCount:16, motorCurrentA:4.2, timingMs:850, operatedById:engId, notes:'Full range test — forward', createdAt:d(2025,4,5) },
      { id:uid(), transformerId:t1Id, logDate:d(2025,4,5,11,15), operationType:'MANUAL_TEST', fromPosition:17, toPosition:1,  operationCount:16, motorCurrentA:4.1, timingMs:860, operatedById:engId, notes:'Full range test — reverse', createdAt:d(2025,4,5) },
      { id:uid(), transformerId:t2Id, logDate:d(2025,4,12,14,0), operationType:'AUTO',        fromPosition:10, toPosition:11, operationCount:1,  motorCurrentA:4.3, timingMs:840, operatedById:null,  notes:'Auto voltage regulation', createdAt:d(2025,4,12) },
    ],

    oltcSettings: [
      { id:uid(), transformerId:t1Id, nominalPosition:10, bandwidthPct:1.5, timeDelayS:30, maxOpsBeforeService:50000, currentOpCount:32, nextServiceDue:d(2026,4,1), make:'MR',  model:'OILTAP M', serialNo:'MR-20921', createdAt:d(2025,2,1), updatedAt:d(2025,4,5) },
      { id:uid(), transformerId:t2Id, nominalPosition:10, bandwidthPct:1.5, timeDelayS:30, maxOpsBeforeService:50000, currentOpCount:8,  nextServiceDue:d(2026,4,1), make:'ABB', model:'UCG',       serialNo:'UC-88211', createdAt:d(2025,2,1), updatedAt:d(2025,4,12) },
    ],

    /* ── Work Certificates ──────────────────────────────────── */
    workCertificates: [
      { id:wc1Id, workOrderId:wo1Id, projectId:proj1Id, transformerId:t1Id, certNo:'WCC-2025-001', title:'Pre-Commissioning Test Certificate — T1-PNQ-001', type:'PRE_COMMISSIONING', preparedById:engId, reviewedById:qaId, approvedById:hqId, approvedAt:d(2025,4,10), signedByManufacturer:true, signedByQA:true, signedByCustomer:false, signedByTPI:false, status:'PARTIALLY_SIGNED', validUntil:d(2025,12,31), createdAt:d(2025,4,8), updatedAt:d(2025,4,10) },
    ],

    /* ── Photo Log ──────────────────────────────────────────── */
    photoLog: [
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, transformerId:t1Id, stepId:step1Id, caption:'BDV test setup — BAUR DTA 100C connected to HV bushing sample valve', photoUrl:'photo_bdv_001.jpg', takenById:engId, takenAt:d(2025,4,2,10,30), category:'TEST_SETUP',   gpsLat:18.5204, gpsLng:73.8567, createdAt:d(2025,4,2) },
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, transformerId:t1Id, stepId:step1Id, caption:'Oil sample bottle with label — serial T1-PNQ-001-S001',              photoUrl:'photo_oil_001.jpg', takenById:qaId,  takenAt:d(2025,4,2,9,45),  category:'SAMPLE',        gpsLat:18.5204, gpsLng:73.8567, createdAt:d(2025,4,2) },
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, transformerId:t1Id, caption:'Buchholz relay — float stuck in intermediate position (Defect DEF-2025-001)',        photoUrl:'photo_defect_001.jpg', takenById:engId, takenAt:d(2025,4,3,15,20), category:'DEFECT', gpsLat:18.5204, gpsLng:73.8567, createdAt:d(2025,4,3) },
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, transformerId:t1Id, stepId:step2Id, caption:'Megger MIT1025 IR test — HV-LV configuration',                       photoUrl:'photo_ir_001.jpg',  takenById:engId, takenAt:d(2025,4,3,11,0),  category:'TEST_SETUP',    gpsLat:18.5204, gpsLng:73.8567, createdAt:d(2025,4,3) },
    ],

    /* ── Relay Tests ────────────────────────────────────────── */
    relayTests: [
      { id:uid(), projectId:proj1Id, workOrderId:wo2Id, transformerId:t2Id, relayTag:'R1-DIFF-87T', relayType:'DIFFERENTIAL_87T', make:'Siemens', model:'7UT86', testDate:d(2025,4,12), testedById:engId, pickupCurrentA:0.21, tripTimeMs:18, testStatus:'PASS', standardRef:'IEC 60255-151', notes:'Pickup and trip time within spec.', createdAt:d(2025,4,12), updatedAt:d(2025,4,12) },
      { id:uid(), projectId:proj1Id, workOrderId:wo2Id, transformerId:t2Id, relayTag:'R2-REF-64',  relayType:'REF_64',          make:'Siemens', model:'7SJ82', testDate:d(2025,4,12), testedById:engId, pickupCurrentA:0.05, tripTimeMs:35, testStatus:'PASS', standardRef:'IEC 60255-151', notes:'Restricted earth fault — pass.', createdAt:d(2025,4,12), updatedAt:d(2025,4,12) },
    ],

    /* ── Noise / Vibration Records ──────────────────────────── */
    noiseVibRecords: [
      { id:uid(), transformerId:t1Id, workOrderId:wo1Id, measurementDate:d(2025,4,6), measuredById:engId, noiseLevelDB:62.4, vibrationMms:0.8, measurementPoint:'1m from transformer tank wall, A-phase side', loadMVA:0, frequency:50, ambientNoiseLevelDB:38, instrument:'Brüel & Kjær 2270', standardRef:'IEC 60076-10', status:'PASS', createdAt:d(2025,4,6), updatedAt:d(2025,4,6) },
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, measurementDate:d(2025,4,13), measuredById:engId, noiseLevelDB:59.8, vibrationMms:0.6, measurementPoint:'1m from transformer tank wall', loadMVA:180, frequency:50, ambientNoiseLevelDB:36, instrument:'Brüel & Kjær 2270', standardRef:'IEC 60076-10', status:'PASS', createdAt:d(2025,4,13), updatedAt:d(2025,4,13) },
    ],

    /* ── Site Equipment ─────────────────────────────────────── */
    siteEquipment: [
      { id:equip1Id, equipCode:'EQP-001', name:'50T Mobile Crane',           category:'LIFTING',   make:'Liebherr', model:'LTM 1050-3.1', serialNo:'LH-50T-992', plateCapacity:'50T', status:'ACTIVE', projectId:proj1Id, mobilisedAt:d(2025,3,20), demobilisedAt:null, operatorId:engId, insuranceExpiry:d(2026,1,1), createdAt:d(2025,3,20), updatedAt:d(2025,3,20) },
      { id:equip2Id, equipCode:'EQP-002', name:'Oil Filtration Machine',      category:'OIL',      make:'Hering', model:'VFD 300/16',   serialNo:'HG-OFM-441', plateCapacity:'3000 L/hr', status:'ACTIVE', projectId:proj1Id, mobilisedAt:d(2025,3,25), demobilisedAt:null, operatorId:engId, insuranceExpiry:d(2025,12,31), createdAt:d(2025,3,25), updatedAt:d(2025,3,25) },
      { id:equip3Id, equipCode:'EQP-003', name:'110kV Test Transformer Set',  category:'TESTING',  make:'Haefely', model:'HV-110',       serialNo:'HV-110-2201', plateCapacity:'110kV / 5kVA', status:'ACTIVE', projectId:proj1Id, mobilisedAt:d(2025,4,1), demobilisedAt:null, operatorId:engId, insuranceExpiry:d(2026,3,31), createdAt:d(2025,4,1), updatedAt:d(2025,4,1) },
    ],

    equipmentLog: [
      { id:uid(), equipmentId:equip1Id, logDate:d(2025,3,22), activityType:'LIFT', description:'First transformer T1 lifted from low-bed trailer to plinth', operatedById:engId, supervisedById:hqId, hoursUsed:4, notes:'Lift completed without incident. All rigging certified.', createdAt:d(2025,3,22) },
      { id:uid(), equipmentId:equip2Id, logDate:d(2025,4,8),  activityType:'FILTRATION', description:'Pre-commissioning oil filtration run — T2 tank 52000L', operatedById:engId, supervisedById:engId, hoursUsed:18, notes:'BDV improved from 58kV to 76kV after filtration.', createdAt:d(2025,4,8) },
    ],

    /* ── Procurement Orders ─────────────────────────────────── */
    procurementOrders: [
      { id:proc1Id, projectId:proj1Id, poNumber:'PO-2025-001', title:'Transformer Oil — 1000L top-up stock', supplierName:'Apar Industries Ltd', supplierContact:'orders@apar.com', totalAmount:95000, currency:'INR', orderDate:d(2025,3,10), requiredDate:d(2025,3,28), deliveredDate:d(2025,3,26), status:'DELIVERED', approvedById:hqId, items:[{ description:'IEC 60296 Class II oil', qty:1000, unit:'litres', unitPrice:95 }], createdAt:d(2025,3,10), updatedAt:d(2025,3,26) },
      { id:proc2Id, projectId:proj1Id, poNumber:'PO-2025-002', title:'Replacement Buchholz Relay — T1',     supplierName:'ABB India Ltd',        supplierContact:'spares@in.abb.com', totalAmount:185000, currency:'INR', orderDate:d(2025,4,5), requiredDate:d(2025,4,20), deliveredDate:null, status:'ORDERED', approvedById:hqId, items:[{ description:'Buchholz Relay 25/50 DN flange', qty:1, unit:'nos', unitPrice:185000 }], createdAt:d(2025,4,5), updatedAt:d(2025,4,5) },
    ],

    /* ── Alarm Configs & Events ──────────────────────────────── */
    alarmConfigs: [
      { id:alarm1Id, transformerId:t1Id, alarmName:'High Oil Temperature',   parameter:'OIL_TEMP',     warningThreshold:75, tripThreshold:90, unit:'°C',  isActive:true, notifyUserIds:[engId, hqId], createdAt:d(2025,2,1), updatedAt:d(2025,2,1) },
      { id:alarm2Id, transformerId:t1Id, alarmName:'High Winding Temperature',parameter:'WINDING_TEMP', warningThreshold:100,tripThreshold:120,unit:'°C',  isActive:true, notifyUserIds:[engId, hqId], createdAt:d(2025,2,1), updatedAt:d(2025,2,1) },
      { id:alarm3Id, transformerId:t1Id, alarmName:'High Oil Moisture',       parameter:'OIL_MOISTURE',warningThreshold:12, tripThreshold:20,  unit:'ppm', isActive:true, notifyUserIds:[engId, qaId], createdAt:d(2025,2,1), updatedAt:d(2025,2,1) },
      { id:uid(),    transformerId:t2Id, alarmName:'High Oil Temperature',    parameter:'OIL_TEMP',     warningThreshold:75, tripThreshold:90, unit:'°C',  isActive:true, notifyUserIds:[engId, hqId], createdAt:d(2025,2,1), updatedAt:d(2025,2,1) },
    ],

    alarmEvents: [
      { id:uid(), alarmConfigId:alarm1Id, transformerId:t1Id, alarmType:'WARNING', value:76.2, threshold:75, triggeredAt:d(2025,3,15,14,22), acknowledgedById:engId, acknowledgedAt:d(2025,3,15,14,35), notes:'Ambient temp 38°C — normalised after evening cooling', status:'ACKNOWLEDGED', createdAt:d(2025,3,15) },
      { id:uid(), alarmConfigId:alarm3Id, transformerId:t1Id, alarmType:'WARNING', value:13.5, threshold:12, triggeredAt:d(2025,4,2,8,0),   acknowledgedById:engId, acknowledgedAt:d(2025,4,2,8,20),  notes:'Oil sampling confirmed 8.2ppm after test — sensor calibration checked', status:'CLOSED', createdAt:d(2025,4,2) },
    ],

    /* ── Failure Reports ────────────────────────────────────── */
    failureReports: [
      { id:uid(), transformerId:t1Id, projectId:proj1Id, reportNo:'FR-2025-001', title:'Buchholz relay float failure — T1-PNQ-001', failureDate:d(2025,4,3), detectedById:engId, failureMode:'MECHANICAL_FAILURE', component:'Buchholz Relay', subComponent:'Float mechanism', severity:'HIGH', rcaMethod:'5-WHY', rcaSummary:'Float spindle corroded due to moisture ingress through relay vent. Root cause: relay vent not protected during open storage at manufacturer yard (6 months). Corrective action: all relays to be stored sealed and inspected before installation.', correctiveActions:['Replace Buchholz relay','Issue storage standard for relay spares','Inspect second relay T2'], status:'OPEN', createdAt:d(2025,4,3), updatedAt:d(2025,4,5) },
    ],

    /* ── Insulation Aging Assessments ───────────────────────── */
    insulationAssessments: [
      { id:uid(), transformerId:t1Id, assessmentDate:d(2025,4,3), assessedById:engId, dpValue:980, irValue:154, tan_delta:0.0082, furanPpb:28, insulationClass:'A', agingFactor:1.0, estimatedRlifeYrs:35, recommendation:'Good condition. Continue scheduled monitoring every 2 years.', createdAt:d(2025,4,3), updatedAt:d(2025,4,3) },
      { id:uid(), transformerId:t2Id, assessmentDate:d(2025,4,10), assessedById:engId, dpValue:995, irValue:182, tan_delta:0.0065, furanPpb:12, insulationClass:'A', agingFactor:1.0, estimatedRlifeYrs:38, recommendation:'Excellent condition. Standard monitoring.', createdAt:d(2025,4,10), updatedAt:d(2025,4,10) },
    ],

    /* ── Spare Parts ────────────────────────────────────────── */
    spareParts: [
      { id:spare1Id, partCode:'SP-001', description:'Buchholz Relay 25/50 DN flange, double float', category:'PROTECTION', make:'EMB', partNo:'BF80.2-DN',  unitCost:175000, stockQty:1, minStock:1, location:'Site Store — Shelf A1', projectId:proj1Id, createdAt:d(2025,3,1), updatedAt:d(2025,4,5) },
      { id:spare2Id, partCode:'SP-002', description:'PTFE Spiral Wound Gasket DN50 PN16',            category:'SEALING',    make:'Flexitallic', partNo:'SWG-DN50', unitCost:380, stockQty:10, minStock:5, location:'Site Store — Shelf B2', projectId:proj1Id, createdAt:d(2025,3,1), updatedAt:d(2025,3,1) },
      { id:spare3Id, partCode:'SP-003', description:'Silica Gel Breather 5kg — self-indicating',      category:'MAINTENANCE',make:'Clariant', partNo:'SGB-5KG', unitCost:850, stockQty:4,  minStock:2, location:'Site Store — Shelf B3', projectId:proj1Id, createdAt:d(2025,3,1), updatedAt:d(2025,3,1) },
    ],

    sparePartsTransactions: [
      { id:uid(), partId:spare2Id, transactionType:'ISSUE',    quantity:2, projectId:proj1Id, workOrderId:wo1Id, issuedById:engId, issuedAt:d(2025,4,5), notes:'Bottom valve gasket replacement — DEF-2025-002', createdAt:d(2025,4,5) },
      { id:uid(), partId:spare3Id, transactionType:'ISSUE',    quantity:1, projectId:proj1Id, workOrderId:wo1Id, issuedById:engId, issuedAt:d(2025,4,8), notes:'Breather gel replacement — annual maintenance', createdAt:d(2025,4,8) },
      { id:uid(), partId:spare1Id, transactionType:'RECEIPT',  quantity:1, projectId:proj1Id, supplierId:'ABB India', receivedById:engId, receivedAt:d(2025,4,20), poRef:'PO-2025-002', notes:'Replacement relay received — pending installation', createdAt:d(2025,4,20) },
    ],

    /* ── Load Profile ───────────────────────────────────────── */
    loadReadings: [
      { id:uid(), transformerId:t2Id, readingTime:d(2025,4,10,0,0),  loadMVA:185, loadPct:59, pf:0.97, frequencyHz:50.01, hvVoltKV:400.1, lvVoltKV:220.2, recordedById:engId, createdAt:d(2025,4,10) },
      { id:uid(), transformerId:t2Id, readingTime:d(2025,4,10,6,0),  loadMVA:220, loadPct:70, pf:0.96, frequencyHz:49.99, hvVoltKV:400.0, lvVoltKV:220.0, recordedById:engId, createdAt:d(2025,4,10) },
      { id:uid(), transformerId:t2Id, readingTime:d(2025,4,10,12,0), loadMVA:280, loadPct:89, pf:0.95, frequencyHz:50.00, hvVoltKV:399.8, lvVoltKV:219.8, recordedById:engId, createdAt:d(2025,4,10) },
      { id:uid(), transformerId:t2Id, readingTime:d(2025,4,10,18,0), loadMVA:295, loadPct:94, pf:0.96, frequencyHz:49.98, hvVoltKV:399.6, lvVoltKV:219.5, recordedById:engId, createdAt:d(2025,4,10) },
    ],

    /* ── Weather Log ────────────────────────────────────────── */
    weatherLogs: [
      { id:uid(), projectId:proj1Id, logDate:d(2025,4,2),  tempC:31, humidity:62, windSpeedKmh:8,  windDirection:'SW', rainfall:0,   conditions:'Sunny',         recordedById:engId, createdAt:d(2025,4,2)  },
      { id:uid(), projectId:proj1Id, logDate:d(2025,4,3),  tempC:29, humidity:65, windSpeedKmh:12, windDirection:'W',  rainfall:0,   conditions:'Partly cloudy', recordedById:engId, createdAt:d(2025,4,3)  },
      { id:uid(), projectId:proj1Id, logDate:d(2025,4,4),  tempC:27, humidity:70, windSpeedKmh:18, windDirection:'SW', rainfall:2.4, conditions:'Overcast',      recordedById:engId, createdAt:d(2025,4,4)  },
      { id:uid(), projectId:proj1Id, logDate:d(2025,4,5),  tempC:30, humidity:58, windSpeedKmh:10, windDirection:'W',  rainfall:0,   conditions:'Clear',         recordedById:engId, createdAt:d(2025,4,5)  },
      { id:uid(), projectId:proj1Id, logDate:d(2025,4,15), tempC:33, humidity:55, windSpeedKmh:6,  windDirection:'NW', rainfall:0,   conditions:'Sunny, hot',    recordedById:engId, createdAt:d(2025,4,15) },
    ],

    /* ── Warranty Claims ────────────────────────────────────── */
    warrantyClaims: [
      { id:uid(), transformerId:t1Id, projectId:proj1Id, claimNo:'WC-2025-001', title:'Buchholz relay float failure — manufacturing defect', description:'Buchholz relay float found corroded due to inadequate sealing at manufacture. Float spindle seized. Unit non-functional on arrival.', claimType:'MANUFACTURING_DEFECT', claimedAmount:185000, currency:'INR', claimDate:d(2025,4,5), supplierRef:'ABB India Ltd', warrantyExpiryDate:d(2027,2,28), status:'SUBMITTED', submittedById:hqId, createdAt:d(2025,4,5), updatedAt:d(2025,4,5) },
    ],

    /* ── Cable Tests ────────────────────────────────────────── */
    cableTests: [
      { id:uid(), projectId:proj1Id, workOrderId:wo1Id, cableTag:'CAB-HV-001', cableType:'XLPE 400kV', cableRoute:'T1 HV terminal to 400kV GIS Bay-1', conductorCrossSection:630, voltageRatingKV:400, testType:'HV_WITHSTAND', testVoltageKV:520, testDurationMin:60, leakageCurrentUa:12, resultStatus:'PASS', testedById:engId, testDate:d(2025,4,9), standardRef:'IEC 60840', createdAt:d(2025,4,9), updatedAt:d(2025,4,9) },
    ],

    /* ── Oil Treatment Logs ─────────────────────────────────── */
    oilTreatmentLogs: [
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, treatmentDate:d(2025,4,8), treatmentType:'HOT_OIL_CIRCULATION', machineId:equip2Id, durationHours:18, oilVolumeLitres:52000, oilTempC:65, vacuumMbar:0.5, flowRateLph:3000, bdvBeforeKV:58, bdvAfterKV:76, moistureBeforePpm:14, moistureAfterPpm:6, operatorId:engId, supervisorId:engId, status:'COMPLETED', createdAt:d(2025,4,8), updatedAt:d(2025,4,8) },
    ],

    /* ── Erection Log ───────────────────────────────────────── */
    erectionLogs: [
      { id:uid(), transformerId:t1Id, workOrderId:wo3Id, projectId:proj1Id, activityDate:d(2025,3,20), activity:'FOUNDATION_CIVIL_CHECK', description:'Foundation level survey — all 4 corners within ±1.5mm. Anchor bolts verified.', performedById:engId, supervisedById:hqId, status:'COMPLETED', attachmentUrls:[], createdAt:d(2025,3,20), updatedAt:d(2025,3,20) },
      { id:uid(), transformerId:t1Id, workOrderId:wo3Id, projectId:proj1Id, activityDate:d(2025,3,22), activity:'MAIN_TANK_PLACEMENT',    description:'315MVA main tank lifted off low-bed and placed on foundation. 50T crane used. Settling bolts tightened to 250Nm.', performedById:engId, supervisedById:hqId, status:'COMPLETED', attachmentUrls:[], createdAt:d(2025,3,22), updatedAt:d(2025,3,22) },
      { id:uid(), transformerId:t1Id, workOrderId:wo3Id, projectId:proj1Id, activityDate:d(2025,3,25), activity:'BUSHING_INSTALLATION',  description:'HV bushings 400kV A/B/C installed. Torque verified. All 4 tap changer connectors fitted.', performedById:engId, supervisedById:hqId, status:'COMPLETED', attachmentUrls:[], createdAt:d(2025,3,25), updatedAt:d(2025,3,25) },
      { id:uid(), transformerId:t1Id, workOrderId:wo3Id, projectId:proj1Id, activityDate:d(2025,3,28), activity:'OIL_FILLING',            description:'Oil filling commenced from storage tanker. 52000L IEC 60296 Class II oil charged under vacuum. Final vacuum <0.5 mbar.', performedById:engId, supervisedById:hqId, status:'COMPLETED', attachmentUrls:[], createdAt:d(2025,3,28), updatedAt:d(2025,3,28) },
    ],

    /* ── Handover Reports ───────────────────────────────────── */
    handoverReports: [
      { id:uid(), projectId:proj4Id, transformerId:null, reportNo:'HOR-2024-001', title:'Final Handover Report — TPDDL Rithala 66kV Replacement', preparedById:hqId, reviewedById:adminId, customerSignatoryName:'Mr Anand Kapoor, GM-Electrical, TPDDL', customerSignedAt:d(2024,12,5), pacDate:d(2024,12,5), dlpMonths:12, dlpEndDate:d(2025,12,5), outstandingPunchItems:0, status:'SIGNED', createdAt:d(2024,12,1), updatedAt:d(2024,12,5) },
    ],

    /* ── Performance Tests ──────────────────────────────────── */
    performanceTests: [
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, projectId:proj1Id, testDate:d(2025,4,14), testType:'LOAD_LOSS',      conductedById:engId, loadKW:690, noLoadKW:85, impedancePct:12.1, measuredTempC:75, referenceTemp:75, resultStatus:'PASS', standardRef:'IEC 60076-1', notes:'Load loss within 5% of guaranteed value.', createdAt:d(2025,4,14) },
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, projectId:proj1Id, testDate:d(2025,4,14), testType:'NO_LOAD_LOSS',   conductedById:engId, loadKW:null, noLoadKW:82, impedancePct:null, measuredTempC:25, referenceTemp:75, resultStatus:'PASS', standardRef:'IEC 60076-1', notes:'No-load loss within guaranteed value.', createdAt:d(2025,4,14) },
    ],

    /* ── Substation Bays ────────────────────────────────────── */
    substationBays: [
      { id:subBay1Id, projectId:proj1Id, bayId:'BAY-01', bayName:'400kV Bus-1 T1 Transformer Bay', bayType:'TRANSFORMER',  voltageKV:400, status:'COMMISSIONED', transformerId:t1Id, cbTag:'CB-400-BAY01', ds1Tag:'DS-400-BAY01-L', ds2Tag:'DS-400-BAY01-R', earthSwitchTag:'ES-400-BAY01', ctRatio:'400/1A', ptRatio:'400kV/√3 / 110V/√3', createdAt:d(2025,1,20), updatedAt:d(2025,4,10) },
      { id:subBay2Id, projectId:proj1Id, bayId:'BAY-02', bayName:'400kV Bus-1 T2 Transformer Bay', bayType:'TRANSFORMER',  voltageKV:400, status:'COMMISSIONING', transformerId:t2Id, cbTag:'CB-400-BAY02', ds1Tag:'DS-400-BAY02-L', ds2Tag:'DS-400-BAY02-R', earthSwitchTag:'ES-400-BAY02', ctRatio:'400/1A', ptRatio:'400kV/√3 / 110V/√3', createdAt:d(2025,1,20), updatedAt:d(2025,4,1) },
      { id:uid(),     projectId:proj1Id, bayId:'BAY-03', bayName:'220kV Bus T1 Secondary Bay',     bayType:'BUS_COUPLER',  voltageKV:220, status:'COMMISSIONED', transformerId:t1Id, cbTag:'BC-220-BAY03', createdAt:d(2025,1,20), updatedAt:d(2025,4,10) },
    ],

    /* ── Partial Discharge Tests (IEC 60270 / IEC 60076-3) ──── */
    pdTests: [
      { id:uid(), transformerId:t1Id, workOrderId:wo1Id, projectId:proj1Id, testNo:'PDT-2025-001',
        testDate:d(2025,4,7), standard:'IEC 60270', instrument:'Omicron MPD 600', testCircuit:'DIRECT',
        backgroundNoisePc:2.5,
        umKV:400, testVoltageUmSqrt3KV:231, pdAtUmSqrt3Pc:45,
        testVoltage15UmKV:346, pdAt15UmPc:180,
        pdivKV:220, pdevKV:195,
        oilTempC:45, conductedById:qaId,
        resultStatus:'PASS', // 45pC < 100pC limit
        notes:'PD levels well within IEC 60076-3 limits. PDIV healthy at 220kV.', createdAt:d(2025,4,7), updatedAt:d(2025,4,7) },
    ],

    /* ── Dielectric Tests (IEC 60076-3) ─────────────────────── */
    dielectricTests: [
      { id:uid(), transformerId:t1Id, workOrderId:wo1Id, projectId:proj1Id, testNo:'DT-2025-001',
        testDate:d(2025,4,8), testType:'ACWT', standard:'IEC 60076-3',
        instrument:'Haefely HV-110 Test Set', ambientTempC:28, oilTempC:46,
        appliedVoltageKVrms:570, testDurationS:60,
        result:'WITHSTAND', resultStatus:'PASS',
        notes:'Applied voltage test 570kVrms / 60s — full withstand. No disruptive discharge.',
        conductedById:qaId, createdAt:d(2025,4,8), updatedAt:d(2025,4,8) },
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, projectId:proj1Id, testNo:'DT-2025-002',
        testDate:d(2025,4,13), testType:'LI_FULL', standard:'IEC 60076-3',
        instrument:'Haefely PSURGE 2000', ambientTempC:30, oilTempC:48,
        crestVoltageKVp:1300, frontTimeUs:1.2, tailTimeUs:50, numberOfShots:3,
        result:'WITHSTAND', resultStatus:'PASS',
        notes:'Lightning impulse 1300kVp — 3 positive shots. All withstood.',
        conductedById:qaId, createdAt:d(2025,4,13), updatedAt:d(2025,4,13) },
    ],

    /* ── Bushing Tests (IEC 60137) ───────────────────────────── */
    bushingTests: [
      { id:uid(), transformerId:t1Id, workOrderId:wo1Id, projectId:proj1Id, testNo:'BT-2025-001',
        assessmentDate:d(2025,4,6), standard:'IEC 60137',
        instrument:'Doble M4000', testVoltageKV:10, ambientTempC:28, oilTempC:45,
        bushings:[
          { tag:'HV-A', type:'HV', voltageClassKV:400, bushingType:'OIP', factoryC1pF:582, measuredC1pF:585, factoryTanD1Pct:0.28, measuredTanD1Pct:0.31, factoryC2pF:null, measuredC2pF:null, deltaC1Pct:0.52, result:'PASS' },
          { tag:'HV-B', type:'HV', voltageClassKV:400, bushingType:'OIP', factoryC1pF:580, measuredC1pF:582, factoryTanD1Pct:0.27, measuredTanD1Pct:0.30, factoryC2pF:null, measuredC2pF:null, deltaC1Pct:0.34, result:'PASS' },
          { tag:'HV-C', type:'HV', voltageClassKV:400, bushingType:'OIP', factoryC1pF:579, measuredC1pF:581, factoryTanD1Pct:0.29, measuredTanD1Pct:0.32, factoryC2pF:null, measuredC2pF:null, deltaC1Pct:0.35, result:'PASS' },
          { tag:'LV-a', type:'LV', voltageClassKV:220, bushingType:'OIP', factoryC1pF:920, measuredC1pF:924, factoryTanD1Pct:0.22, measuredTanD1Pct:0.24, deltaC1Pct:0.43, result:'PASS' },
        ],
        overallResult:'PASS', notes:'All bushings within IEC 60137 alarm levels. Max tan δ 0.32% < 0.40% limit.',
        conductedById:qaId, createdAt:d(2025,4,6), updatedAt:d(2025,4,6) },
    ],

    /* ── Short Circuit Records (IEC 60076-5) ─────────────────── */
    shortCircuitRecords: [],

    /* ── Loading Guide Calculations (IEC 60076-7) ───────────── */
    loadingCalculations: [
      { id:uid(), transformerId:t2Id, calculatedById:engId,
        mva:315, coolingType:'OFAF', ratedTopOilRiseDegC:40, ratedWindingGradientDegC:23,
        hotSpotFactor:1.3, ratioR:6.0, oilTimeconstantMin:90,
        ambientTempC:35, loadFactorPu:0.89, operatingHours:24,
        emergencyEnabled:false,
        // Results
        topOilRiseDegC:37.8, topOilTempC:72.8, hotspotTempC:97.5,
        agingFactor:0.97, lolPuHrs:23.3,
        assessment:'NORMAL', standardRef:'IEC 60076-7',
        createdAt:d(2025,4,10), updatedAt:d(2025,4,10) },
    ],

    /* ── Oil Quality Tests (IEC 60296 / IEC 60422) ───────────── */
    oilQualityTests: [
      { id:uid(), transformerId:t1Id, workOrderId:wo1Id, projectId:proj1Id,
        reportNo:'OQ-2025-001', sampleDate:d(2025,4,2), labName:'ERDA Vadodara', sampleMethod:'BOTTOM', receivedDate:d(2025,4,4),
        appearance:'CLEAR', colorASTM:'L0.5', densityKgM3:862, viscosity40C:9.8,
        flashPointC:148, pourPointC:-42,
        bdvAvgKV:74, waterContentPpm:8.2, tanDelta90C:0.00048,
        tan_mgKOHg:0.008, iftMNm:38.2, inhibitorPct:0.22, pcbMgKg:0, furanUgL:28,
        overallResult:'SATISFACTORY',
        notes:'All parameters excellent. New oil quality. IEC 60296 Class II compliant.',
        conductedById:qaId, createdAt:d(2025,4,4), updatedAt:d(2025,4,4) },
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, projectId:proj1Id,
        reportNo:'OQ-2025-002', sampleDate:d(2025,4,8), labName:'CPRI Bangalore', sampleMethod:'BOTTOM', receivedDate:d(2025,4,10),
        appearance:'CLEAR', colorASTM:'L0.5', densityKgM3:858, viscosity40C:9.2,
        flashPointC:150, pourPointC:-44,
        bdvAvgKV:76, waterContentPpm:6.1, tanDelta90C:0.00038,
        tan_mgKOHg:0.006, iftMNm:40.1, inhibitorPct:0.23, pcbMgKg:0, furanUgL:12,
        overallResult:'SATISFACTORY',
        notes:'Post-filtration oil. All values excellent.',
        conductedById:qaId, createdAt:d(2025,4,10), updatedAt:d(2025,4,10) },
    ],

    /* ── Protection Settings Register (IEC 60255) ────────────── */
    protectionSettings: [
      { id:uid(), transformerId:t2Id, workOrderId:wo2Id, projectId:proj1Id,
        regNo:'PSR-2025-001', revisionNo:'Rev.01',
        relayMake:'Siemens', relayModel:'7UT86', relaySerialNo:'SIE-7UT-20218', firmwareVersion:'V4.83',
        preparedById:engId, reviewedById:qaId, approvedById:hqId,
        approvedAt:d(2025,4,14), status:'APPROVED', standardRef:'IEC 60255-151',
        differential87T:{
          ctRatioHV:'400/1A', ctRatioLV:'800/1A', nominalCurrentA:455,
          minPickupPct:25, slope1Pct:30, slope2Pct:60, bpI1Pu:1.5, bpI2Pu:4.0,
          inrush2ndHarPct:15, inrush5thHarPct:35, highSetPu:8.0, tripTimeMs:18
        },
        ref64:{
          ctRatio:'1200/1A', pickupPct:10, timeDelayMs:20, stabResistOhm:150
        },
        overCurrent5051:{
          hv:{ ctRatio:'400/1A', phasePickupA:550, tms:0.3, curve:'STANDARD_INVERSE', instantPickupA:5000, instantDelayMs:50 },
          lv:{ ctRatio:'800/1A', phasePickupA:1100, tms:0.2, curve:'STANDARD_INVERSE', instantPickupA:10000, instantDelayMs:50 }
        },
        tempAlarms:{
          otiAlarmC:85, otiTripC:95, wtiAlarmC:100, wtiTripC:115,
          buchholzSurgeMps:0.9, prdTripKPa:70, oilLevelAlarmPct:30
        },
        voltageFrequency:{
          ov59PickupPct:110, ov59DelayS:1.0,
          uv27PickupPct:85,  uv27DelayS:2.0,
          of81PickupHz:50.5, of81DelayS:0.5,
          uf81PickupHz:49.5, uf81DelayS:0.5
        },
        createdAt:d(2025,4,12), updatedAt:d(2025,4,14) },
    ],

    /* ── Efficiency Calculations (IEC 60076-1) ───────────────── */
    efficiencyCalcs: [
      { id:uid(), transformerId:t1Id, mva:315, noLoadW:57000, loadLossW:860000,
        powerFactor:0.9, impedancePct:12.0, source:'FACTORY_TEST',
        notes:'From FAT test certificate — ABB India, Feb 2025',
        calculatedById:engId, createdAt:d(2025,4,3), updatedAt:d(2025,4,3) },
      { id:uid(), transformerId:t2Id, mva:315, noLoadW:57000, loadLossW:860000,
        powerFactor:0.9, impedancePct:12.0, source:'FACTORY_TEST',
        notes:'From FAT test certificate — ABB India, Feb 2025',
        calculatedById:engId, createdAt:d(2025,4,8), updatedAt:d(2025,4,8) },
    ],

    /* ── Audit Trail ────────────────────────────────────────── */
    auditTrail: [],

    /* ── Offline Queue ──────────────────────────────────────── */
    actionQueue: [],

    /* ── Field Service Commissioning (Rev 1 spec) ───────────── */
    tankChecks: [],
    foundationChecks: [],
    chargingClearances: [],
    postChargingChecks: [],
    tandpItems: [],
    deviations: [],
    attendanceRecords: [],
  };

  // Seed audit trail
  [
    { entityType:'Project',           entityId:proj1Id,  action:'CREATE', actorId:adminId,  previousState:null,                    newState:{ projectCode:'PRJ-2025-001', title:'PGCIL Substation Upgrade' }, occurredAt:d(2025,1,15) },
    { entityType:'Project',           entityId:proj2Id,  action:'CREATE', actorId:adminId,  previousState:null,                    newState:{ projectCode:'PRJ-2025-002', title:'NTPC 220kV Auto-Transformer' }, occurredAt:d(2025,3,1) },
    { entityType:'Transformer',       entityId:t1Id,     action:'CREATE', actorId:engId,    previousState:null,                    newState:{ serialNumber:'ABB-2025-TRF-001' }, occurredAt:d(2025,2,1) },
    { entityType:'WorkOrder',         entityId:wo1Id,    action:'CREATE', actorId:hqId,     previousState:null,                    newState:{ workOrderCode:'WO-2025-001-PC', status:'DRAFT' }, occurredAt:d(2025,3,20) },
    { entityType:'WorkOrder',         entityId:wo1Id,    action:'UPDATE', actorId:hqId,     previousState:{ status:'DRAFT' },      newState:{ status:'IN_PROGRESS' }, occurredAt:d(2025,4,1) },
    { entityType:'CommissioningStep', entityId:step1Id,  action:'UPDATE', actorId:qaId,     previousState:{ status:'IN_PROGRESS'},  newState:{ status:'PASSED' }, occurredAt:d(2025,4,2,14) },
    { entityType:'CommissioningStep', entityId:step2Id,  action:'UPDATE', actorId:qaId,     previousState:{ status:'IN_PROGRESS'},  newState:{ status:'PASSED' }, occurredAt:d(2025,4,3,12) },
    { entityType:'PermitToWork',      entityId:ptw1Id,   action:'CREATE', actorId:safetyId, previousState:null,                    newState:{ permitNumber:'PTW-2025-001', status:'ACTIVE' }, occurredAt:d(2025,4,3) },
    { entityType:'PermitToWork',      entityId:ptw1Id,   action:'UPDATE', actorId:safetyId, previousState:{ status:'ACTIVE' },     newState:{ status:'CLOSED' }, occurredAt:d(2025,4,4,17,30) },
    { entityType:'Defect',            entityId:defect1Id,action:'CREATE', actorId:engId,    previousState:null,                    newState:{ defectCode:'DEF-2025-001', severity:'HIGH' }, occurredAt:d(2025,4,3,15) },
    { entityType:'Defect',            entityId:defect2Id,action:'UPDATE', actorId:engId,    previousState:{ status:'OPEN' },       newState:{ status:'RESOLVED' }, occurredAt:d(2025,4,6) },
    { entityType:'Milestone',         entityId:milestone1Id, action:'UPDATE', actorId:hqId, previousState:{ status:'IN_PROGRESS'},  newState:{ status:'COMPLETED', completedDate:d(2025,3,2) }, occurredAt:d(2025,3,2) },
  ].forEach(e => s.auditTrail.push({ id:uid(), ...e, ipAddress:'127.0.0.1', createdAt:e.occurredAt }));

  return s;
}

