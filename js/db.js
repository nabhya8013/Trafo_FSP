/**
 * db.js — LocalStorage data layer for Transformer FSP
 * Mimics the Prisma schema entities with full CRUD + audit trail
 */

const DB_KEY = 'tfsp_v2';

/* ── Helpers ──────────────────────────────────────────────────────────── */
function uid() {
  return crypto.randomUUID ? crypto.randomUUID() :
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
}

function now() { return new Date().toISOString(); }

/* ── Root store ──────────────────────────────────────────────────────── */
/*
 * v3 storage engine:
 *  - In-memory read cache: the store JSON blob is parsed once per session.
 *  - Debounced persistence: rapid successive mutations coalesce into a single
 *    write (150 ms), flushed synchronously on beforeunload / tab-hide.
 *
 * v4 storage engine:
 *  - IndexedDB failover: localStorage caps at ~5–10 MB. When a write fails
 *    with a quota error — or the serialized store crosses ~4.5 MB — the
 *    database is transparently migrated to IndexedDB ('tfsp_primary') and all
 *    future persistence goes there. A marker in localStorage
 *    ('tfsp_v2_backend' = 'idb') routes the next boot to IndexedDB.
 *  - DB.ready() resolves once the store is loaded from whichever backend is
 *    active; app bootstrap awaits it before the first render.
 */
const BACKEND_KEY     = 'tfsp_v2_backend';        // 'ls' (default) | 'idb'
const IDB_SWITCH_BYTES = 4.5 * 1024 * 1024;       // migrate before quota pain
const OWNER_KEY       = 'tfsp_v2_owner';          // account the active store belongs to (see Account stores)

function _lsGet(key)      { try { return localStorage.getItem(key) ?? null; } catch (e) { return null; } }
function _lsSet(key, val) { try { localStorage.setItem(key, val); return true; } catch (e) { return false; } }
function _lsRemove(key)   { try { localStorage.removeItem(key); } catch (e) {} }

let _storeCache = null;
let _saveTimer  = null;
let _dirty      = false;
let _backend    = (() => { try { return localStorage.getItem(BACKEND_KEY) === 'idb' ? 'idb' : 'ls'; } catch(e) { return 'ls'; } })();
let _idbLoaded  = _backend !== 'idb';   // ls backend needs no async load
let _idbWriteChain = Promise.resolve(); // serializes IDB writes
let _activeOwner   = 'pre-live';        // owner this tab loaded; another tab may have changed it since
let _persistFailed = false;             // the cache is newer than storage because a write failed

/* Minimal key-value IndexedDB wrapper for the primary store
   (separate DB from the 'tfsp_backups' snapshot engine). */
const _PrimaryIDB = (() => {
  const NAME = 'tfsp_primary', STORE = 'kv';
  let _db = null;
  function open() {
    return new Promise((resolve, reject) => {
      if (_db) return resolve(_db);
      const rq = indexedDB.open(NAME, 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
      rq.onsuccess = () => {
        _db = rq.result;
        _db.onclose = () => { _db = null; };
        _db.onversionchange = () => { _db.close(); _db = null; };
        resolve(_db);
      };
      rq.onerror   = () => reject(rq.error);
    });
  }
  /* Run `work(objectStore, done)` in one transaction; resolves with the value
     passed to done() once the transaction has committed. A full disk aborts the
     transaction without an error event, so onabort must be handled too. */
  async function run(mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      let result;
      const tx = db.transaction(STORE, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
      tx.oncomplete = () => resolve(result);
      tx.onerror    = () => reject(tx.error);
      tx.onabort    = () => reject(tx.error || new Error('Transaction aborted'));
      try { work(tx.objectStore(STORE), value => { result = value; }); }
      catch (e) { try { tx.abort(); } catch (err) {} reject(e); }
    });
  }
  function get(key) {
    return run('readonly', (kv, done) => { kv.get(key).onsuccess = e => done(e.target.result); });
  }
  function set(key, val) { return run('readwrite', kv => { kv.put(val, key); }); }
  function remove(key)   { return run('readwrite', kv => { kv.delete(key); }); }
  /* Write the active store together with its owner. Resolves 'other' without
     writing when the store belongs to somebody else by now, and 'changed' when
     its content is no longer `expect`. */
  function putActive(json, owner, { force = false, expect } = {}) {
    return run('readwrite', (kv, done) => {
      const write = () => { kv.put(json, DB_KEY); kv.put(owner, OWNER_KEY); done('ok'); };
      kv.get(OWNER_KEY).onsuccess = e => {
        const held = e.target.result;
        if (!force && held && held !== owner) return done('other');
        if (expect === undefined) return write();
        kv.get(DB_KEY).onsuccess = e2 => ((e2.target.result ?? null) === expect ? write() : done('changed'));
      };
    });
  }
  return { get, set, remove, run, putActive };
})();

/* Set when stored data existed but could not be read. Boot continues against an
   empty store, which otherwise renders as a perfectly normal *empty* app — the
   user cannot tell "my records are gone" from "no records yet". */
let _loadFault = null;
function loadFault() { return _loadFault; }

function loadStore() {
  if (_storeCache) return _storeCache;
  let raw = null;
  try {
    raw = localStorage.getItem(DB_KEY);
    if (raw) {
      _storeCache = JSON.parse(raw);
      _activeOwner = _ownerKey(_ownerOf(_storeCache));
      if (_lsGet(OWNER_KEY) !== _activeOwner) _lsSet(OWNER_KEY, _activeOwner);
      return _storeCache;
    }
  } catch(e) {
    console.error('TFSP: stored data could not be parsed', e);
    _loadFault = 'CORRUPT';
    // A second copy often exceeds the localStorage quota; keep it in IndexedDB then.
    const spare = DB_KEY + '_corrupt_' + Date.now();
    if (raw && !_lsSet(spare, raw)) _PrimaryIDB.set(spare, raw).catch(() => {});
  }
  return null;
}

function _persistToIDBResult(json, force = false) {
  let ok = false;
  const owner = _activeOwner;
  _idbWriteChain = _idbWriteChain
    .then(() => _PrimaryIDB.putActive(json, owner, { force }))
    .then(result => (result === 'other' ? _divertWrite(owner, json) : true))
    .then(saved => { ok = saved; _persistFailed = !saved; })
    .catch(e => {
      _persistFailed = true;
      _dirty = true;               // try again with the next change or on leaving the page
      console.error('TFSP: IndexedDB persist failed', e);
      if (typeof toast === 'function') toast('Failed to save data — export a backup now.', 'danger', 8000);
    });
  return _idbWriteChain.then(() => ok);
}

function _persistToIDB(json) {
  return _persistToIDBResult(json).then(() => undefined);
}

function _switchToIDB(json) {
  _backend = 'idb';
  console.warn('TFSP: database migrated from localStorage to IndexedDB');
  const done = _persistToIDBResult(json, true).then(ok => {
    if (ok) {
      // Route the next boot to IndexedDB and free the localStorage copy only
      // after the IDB write has committed.
      try { localStorage.setItem(BACKEND_KEY, 'idb'); } catch(e) {}
      try { localStorage.removeItem(DB_KEY); } catch(e) {}
    } else {
      _backend = 'ls';
      try { localStorage.removeItem(BACKEND_KEY); } catch(e) {}
    }
  });
  if (typeof toast === 'function') toast('Database moved to IndexedDB for higher capacity.', 'default', 5000);
  return done;
}

function _flushStore() {
  if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
  if (!_dirty || !_storeCache) return;
  _dirty = false;
  const json = JSON.stringify(_storeCache);
  if (_backend === 'ls') {
    // Another tab may have handed the store to another account, or moved it.
    const held = _lsGet(OWNER_KEY);
    if (held && held !== _activeOwner) return _divertWrite(_activeOwner, json);
    if (_lsGet(BACKEND_KEY) === 'idb') _backend = 'idb';
  }
  if (_backend === 'idb') return _persistToIDB(json);
  if (json.length > IDB_SWITCH_BYTES) return _switchToIDB(json);
  try {
    localStorage.setItem(DB_KEY, json);
    _persistFailed = false;
  } catch(e) {
    // Quota exceeded — fail over to IndexedDB instead of losing the write.
    console.warn('TFSP: localStorage quota hit — switching to IndexedDB', e);
    return _switchToIDB(json);
  }
}

function saveStore(store) {
  _storeCache = store;
  _dirty = true;
  if (!_saveTimer) _saveTimer = setTimeout(_flushStore, 150);
}

window.addEventListener('beforeunload', _flushStore);
window.addEventListener('pagehide', _flushStore);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') _flushStore();
});

/* v4: boot-time load. On the localStorage backend this is synchronous and
   ready resolves immediately; on IndexedDB the blob is fetched async and the
   app bootstrap awaits DB.ready() before the first render. */
let _readyResolve;
const _readyPromise = new Promise(r => { _readyResolve = r; });
(function _initBackend() {
  if (_backend !== 'idb') { _readyResolve(); return; }
  _PrimaryIDB.get(DB_KEY).then(raw => {
    if (raw) {
      try {
        _storeCache = JSON.parse(raw);
        _activeOwner = _ownerKey(_ownerOf(_storeCache));
        _PrimaryIDB.run('readwrite', kv => {   // stores written before owners were recorded
          kv.get(OWNER_KEY).onsuccess = ev => { if (!ev.target.result) kv.put(_activeOwner, OWNER_KEY); };
        }).catch(() => {});
      }
      catch(e) {
        console.error('TFSP: corrupt IDB store', e);
        _loadFault = 'CORRUPT';
        _PrimaryIDB.set(DB_KEY + '_corrupt_' + Date.now(), raw).catch(() => {});
      }
    }
    _idbLoaded = true;
    _readyResolve();
  }).catch(e => {
    console.error('TFSP: IndexedDB load failed — falling back to localStorage backend', e);
    _loadFault = 'BACKEND_SWITCH';   // a *different* store — records may look missing
    _backend = 'ls';
    try { localStorage.setItem(BACKEND_KEY, 'ls'); } catch(err) {}
    _idbLoaded = true;
    _readyResolve();
  });
})();

const _NEW_TABLES = ['tankChecks','foundationChecks','chargingClearances','postChargingChecks','tandpItems','deviations','attendanceRecords','receiptInspections','vacuumLogs','preCommTests','commissioningChecklists','postCommLogs','tpReadinessChecks','erectionDeviceChecks','transportationLogs','complaints','bushingTests','pdTests','dielectricTests','alarmEvents','alarmConfigs','factoryDispatchData','errorLog'];

/* Field-level forward-migration: ensures existing records have null stubs for new fields.
   Each entry: { table, fields: { fieldName: defaultValue } } */
const _FIELD_MIGRATIONS = [
  { table: 'projects', fields: {
    contractType: null, description: null, clientContactPerson: null, voltageClass: null,
    region: null, siteAddress: null, mobilisationDate: null, completionDate: null,
    contractNumber: null, sapProjectId: null, budget: null, safetyOfficerId: null,
    scopeTransformerCount: null, warrantyMonths: null, dlpMonths: null, notes: null,
  }},
  { table: 'transformers', fields: {
    manufacturer: null, countryOfOrigin: null, designStandard: null, insulationClass: null,
    impedancePercent: null, noLoadLossesKw: null, loadLossesKw: null, temperatureRise: null,
    hvBIL: null, lvBIL: null, tapChangerType: 'NONE', tapMin: null, tapMax: null,
    tapNominal: null, tapStepCount: null, totalWeightKg: null, conservatorCapacity: null,
    dimensions: null, factoryTestDate: null, dispatchDate: null, arrivalDate: null,
    erectionDate: null, energizationDate: null, handoverDate: null, warrantyExpiryDate: null,
    notes: null,
    // R1 review (Section 01): application type, tertiary level, multi-ratings, transit/foundation dates
    applicationType: null, kvTertiary: null, tertiaryCurrentA: null,
    mvaRatingsMulti: null, impedancesMulti: null,
    transitDurationDays: null, foundationPlacementDate: null,
  }},
  { table: 'workOrders', fields: {
    priority: 'MEDIUM', plannedStartDate: null, dueDate: null, estimatedHours: null,
    riskLevel: 'LOW', workInstructions: null,
    // R1 review (Section 01): planned vs actual tracking
    standardDurationDays: null, varianceReason: null,
  }},
  { table: 'dgaReadings', fields: {
    oilTempC: null, ambientTempC: null, oilLevelPct: null, tankPressureKpa: null,
    loadPct: null, lab: null, labReportNo: null, sampledByName: null, notes: null,
  }},
  { table: 'incidents', fields: {
    immediateAction: null, rootCausePreliminary: null, correctiveActionsRequired: null,
    witnesses: null, firstAidAdministered: false, propertyDamage: false,
    propertyDamageValue: null, investigationTargetDate: null, lostTimeDays: null,
  }},
  { table: 'defects', fields: {
    category: null, defectSource: null, location: null, correctiveAction: null,
    dueDate: null, costEstimate: null,
  }},
  { table: 'oilLog', fields: {
    dielectricStrengthKv: null, flashPointC: null, viscosityCst40: null, colorAstm: null,
    pourPointC: null, dissolvedOxygenPpm: null, tdgPercent: null, furanPpb: null,
    oilCondition: null,
    // Oil receipt reception fields (Rev 2)
    receptionMethod: null, vehicleNumber: null, arrivalDatetime: null,
    drumsTankersCount: null, leakageCheck: null, preDrainBdvKv: null,
    preDrainMoisturePpm: null, ceaAcceptance: null,
    // Oil receipt quality fields — Acidity, IFT, Tan-delta (Rev 3, per IS 335 / IEC 60296)
    rcptAcidityMgKoh: null, rcptIfTension: null, rcptTanDelta: null,
  }},
  { table: 'erectionDeviceChecks', fields: {
    // New fields: check stage, MBox cabling checks (Rev 2)
    checkStage: 'ERECTION',
    mboxMake: null, mboxTBCount: null, mboxLoopIrMOhm: null, mboxLoopIrResult: null, mboxChecks: null,
  }},
  { table: 'vacuumLogs', fields: {
    // New fields: hold duration, OLTC equalization, dry air repressurization (Rev 2)
    holdDurationHrs: null,
    oltcModel: null, oltcOilVolumeL: null, oltcBdvPreKv: null, oltcBdvPostKv: null,
  }},
  { table: 'permitsToWork', fields: {
    workDescription: null, isolationPointsText: null, electricalIsolationConfirmed: false,
    mechanicalIsolationConfirmed: false, ppeRequired: null, riskLevel: 'LOW',
    safetyObserverRequired: false, safetyObserverName: null, rescuePlanBriefed: false,
  }},
  { table: 'testRecords', fields: {
    testInstrument: null, instrumentSerial: null, calibrationDate: null, ambientTempC: null,
    humidityPct: null, testVoltageKv: null, testFrequencyHz: null, witnessedBy: null,
    standardRef: null, retestRequired: false, testNotes: null,
    // v5 testing upgrade: auto-evaluation, IR correction/PI, calibration guard
    autoVerdict: null, verdictOverridden: false, oilTempC: null,
    correctedValue20C: null, ir10minValue: null, polarizationIndex: null,
    calibrationExpiredAtTest: false,
  }},
  { table: 'contacts', fields: {
    designation: null, department: null, mobile: null, alternatePhone: null,
    availability: null, certifications: null, address: null,
    emergencyContactName: null, emergencyContactPhone: null,
  }},
  { table: 'users', fields: {
    // CUSTOMER_REP scoping: transformer they are assigned to (Rev 2)
    assignedTransformerId: null,
  }},
];

let _migrationsDone = false;
function getStore() {
  let s = loadStore();
  if (!s) {
    // v4: on the IndexedDB backend, never seed before the async load finishes —
    // it would shadow the real database. Serve a transient store instead
    // (bootstrap awaits DB.ready() before rendering, so this is a safety net).
    if (_backend === 'idb' && !_idbLoaded) return buildInitialStore();
    s = buildInitialStore(); _migrateStore(s);
    _activeOwner = PRE_LIVE;
    if (_backend === 'ls') _lsSet(OWNER_KEY, _activeOwner);
    saveStore(s); _migrationsDone = true; return s;
  }
  if (_migrationsDone) return s;   // v3: migrations run once per session, not per call
  _migrationsDone = true;
  if (_migrateStore(s)) saveStore(s);
  return s;
}

function _migrateStore(s) {
  // Forward-migration: add any missing tables introduced in Rev 1 spec
  let migrated = false;
  _NEW_TABLES.forEach(t => { if (!s[t]) { s[t] = []; migrated = true; } });
  // v3: recycle bin table for soft-delete recovery
  if (!s.recycleBin) { s.recycleBin = []; migrated = true; }
  // Forward-migration: patch missing fields onto existing records
  _FIELD_MIGRATIONS.forEach(({ table, fields }) => {
    if (!s[table]) return;
    s[table].forEach(rec => {
      Object.entries(fields).forEach(([k, def]) => {
        if (!(k in rec)) { rec[k] = def; migrated = true; }
      });
    });
  });
  // ── v5.3 schema reconciliation ────────────────────────────────────────
  // Four modules were authored against a different field vocabulary than the
  // one seeded here. The views have been aligned to the schema names; these
  // steps supply the fields the views legitimately need but the schema never
  // had, and normalise enum values that predate the current vocabulary.
  if (_reconcileSchema(s)) migrated = true;

  return migrated;
}

/* ── Seed → view vocabulary aliases ─────────────────────────────────────────
   About 35 stores were seeded in a different vocabulary from the one their view
   writes and reads: defects seeded `reportedAt`/`reportedById` while the view
   uses `foundAt`/`foundById`; punch items seeded `severity`/`dueDate` while the
   view reads `priority`/`targetDate`; and so on. Records a user creates through
   the forms were always correct (the forms write the view's names) — only the
   seeded demo records, and devices that stored them, showed blanks, the text
   "undefined", or crashed.

   Each entry maps  viewField : seedField  (or a function of the record).
   Strictly additive: the original field is never removed, a value is only
   written when the view's field is absent, and a mapping is skipped when the
   source is also absent. So it is idempotent and safe to run on every load. */
const _SEED_ALIASES = (() => {
  const byId = (s, table, id) => (s[table] || []).find(r => r.id === id) || null;
  const level = n => n <= 4 ? 'LOW' : n <= 9 ? 'MEDIUM' : n <= 14 ? 'HIGH' : 'CRITICAL';   // = riskassessment.js riskLevel()
  // Same PREFIX-NNN shape the views' own generators produce. A year segment here
  // would make their parseInt(code.replace('PREFIX-','')) read the year as the sequence.
  const codeFor = (prefix, rec, i) => `${prefix}-${String(i + 1).padStart(3, '0')}`;
  return {
    alarmConfigs:    { alarmType: r => ({ OIL_TEMP: 'TEMP_HIGH', WINDING_TEMP: 'TEMP_HIGH', OIL_MOISTURE: 'MOISTURE_HIGH' })[r.parameter],
                       threshold: 'warningThreshold', isEnabled: 'isActive' },
    alarmEvents:     { raisedAt: 'triggeredAt',
                       severity: r => ['INFO', 'WARNING', 'CRITICAL'].includes(r.alarmType) ? r.alarmType : undefined },
    cableTests:      { testCode: (r, s, i) => codeFor('CBT', r, i), cableId: 'cableTag',
                       voltage_kV: 'testVoltageKV', result: 'resultStatus',
                       transformerId: (r, s) => (byId(s, 'workOrders', r.workOrderId) || {}).transformerId },
    costActuals:     { transactionDate: 'billDate' },
    costBudgets:     { budgetedAmount: 'budgetAmount' },
    defects:         { foundAt: 'reportedAt', foundById: 'reportedById' },
    dgaReadings:     { recordedAt: 'sampledAt' },
    dielectricTests: { testCode: (r, s, i) => codeFor('HVT', r, i), crestVoltage_kVp: 'crestVoltageKVp', shots: 'numberOfShots',
                       testVoltage_kVrms: 'appliedVoltageKVrms', duration_s: 'testDurationS',
                       ambientTemp_C: 'ambientTempC', oilTemp_C: 'oilTempC', frontTime_us: 'frontTimeUs', tailTime_us: 'tailTimeUs' },
    documents:       { docType: 'category', revision: 'version', issueDate: 'uploadedAt' },
    equipmentLog:    { timestamp: 'logDate', action: 'activityType', byId: 'operatedById',
                       projectId: (r, s) => (byId(s, 'siteEquipment', r.equipmentId) || {}).projectId },
    erectionLogs:    { logDate: 'activityDate', logCode: (r, s, i) => codeFor('ERL', r, i) },
    failureReports:  { reportedDate: 'failureDate', reportCode: 'reportNo', reportedById: 'detectedById' },
    handoverReports: { generatedDate: 'createdAt' },
    healthSnapshots: {
      computedScore: 'overallScore', snapshotDate: 'calculatedAt',
      riskLevel: r => ({ EXCELLENT: 'LOW', GOOD: 'LOW', FAIR: 'MEDIUM', POOR: 'HIGH', CRITICAL: 'CRITICAL' })[String(r.condition || '').toUpperCase()],
      // The view renders { component: { score, weight, details } }, where "weight"
      // is the maximum for that component (shown as "score / max").
      scoreBreakdown: r => {
        const c = { dissolvedGas: r.drScore, oil: r.oilScore, electrical: r.electricalScore,
                    thermal: r.thermalScore, mechanical: r.mechanicalScore };
        const out = {};
        Object.entries(c).forEach(([k, v]) => { if (v != null) out[k] = { score: v, weight: 100, details: 'Recorded sub-score' }; });
        return Object.keys(out).length ? out : undefined;
      },
    },
    hotWorkPermits:  { hwpCode: (r, s, i) => codeFor('HWP', r, i), workType: 'hotWorkType', issuedById: 'authorizedById',
                       fireWatcherId: 'fireWatchPersonId', requestedById: 'issuedToId' },
    dailyReports:    { reportCode: (r, s, i) => codeFor('DPR', r, i), progressPct: 'progress' },
    shiftHandovers:  { handoverCode: (r, s, i) => codeFor('SHO', r, i), handingOverById: 'outgoingEngineer',
                       takingOverById: 'incomingEngineer', outstandingWork: 'workPending' },
    photoLog:        { photoCode: (r, s, i) => codeFor('PHO', r, i), title: 'caption' },
    instruments:     { calibrationDueDate: 'calibrationDueAt', serialNumber: 'serialNo',
                       lastCalibratedAt: 'calibratedAt', calibrationCertRef: 'calibrationCert' },
    insulationAssessments: { assessedDate: 'assessmentDate', degreeOfPolymerization: 'dpValue',
                       furanContentPpb: 'furanPpb', estimatedRemainingLifeYears: 'estimatedRlifeYrs',
                       assessmentCode: (r, s, i) => codeFor('INS', r, i) },
    loadReadings:    { recordedAt: 'readingTime', loadPercent: 'loadPct' },
    loadingCalculations: { K: 'loadFactorPu', theta_a: 'ambientTempC', mvaRating: 'mva', hours: 'operatingHours',
                       deltaTheta_or: 'ratedTopOilRiseDegC', deltaTheta_hr: 'ratedWindingGradientDegC',
                       H: 'hotSpotFactor', R: 'ratioR', tauO: 'oilTimeconstantMin', calcDate: 'createdAt' },
    transformers:    { totalWeightKg: 'weightKg' },
    lotoRecords:     { notes: 'description' },
    meterReadings:   { activeEnergyKwh: 'kwhImport', reactiveEnergyKvar: 'kvarh', powerFactor: 'pf',
                       voltageR: 'voltageL1', voltageY: 'voltageL2', voltageB: 'voltageL3', currentR: 'currentL1',
                       meterNumber: 'meterTag',
                       readingType: r => (Number(r.kwhImport) === 0 && /pre-energ/i.test(r.notes || '')) ? 'PRE_COMMISSIONING' : 'PERIODIC' },
    milestones:      { completedAt: 'completedDate', actualDate: 'completedDate', plannedDate: 'dueDate' },
    noiseVibRecords: { valueDb: 'noiseLevelDB', recCode: (r, s, i) => codeFor('NVR', r, i) },
    oilQualityTests: { bdvAvgKv: 'bdvAvgKV', waterPpm: 'waterContentPpm', tanMgkohG: 'tan_mgKOHg',
                       tanDelta90: 'tanDelta90C', iftMnM: 'iftMNm', pcbMgkg: 'pcbMgKg' },
    oilTreatmentLogs:{ logCode: (r, s, i) => codeFor('OTL', r, i), finalBDV_kV: 'bdvAfterKV', finalMoisture_ppm: 'moistureAfterPpm',
                       initialBDV_kV: 'bdvBeforeKV', initMois: 'moistureBeforePpm' },
    oltcLog:         { tapPosition: 'toPosition', entryType: 'operationType', performedById: 'operatedById' },
    oltcSettings:    { nominalTapPosition: 'nominalPosition', maintenanceIntervalOps: 'maxOpsBeforeService' },
    pdTests:         { testCode: (r, s, i) => codeFor('PDT', r, i), result: 'resultStatus', pdiv_kV: 'pdivKV', testVoltageUm_kV: 'umKV',
                       pdAtUm_pC: 'pdAtUmSqrt3Pc', pdAt15Um_pC: 'pdAt15UmPc' },
    performanceTests:{ result: 'resultStatus', testCode: (r, s, i) => codeFor('PRT', r, i) },
    permitsToWork:   { ptwNumber: 'permitNumber' },
    protectionSettings: (() => {
      const g  = (sec, k) => r => (r[sec] || {})[k];
      const oc = (side, k) => r => ((r.overCurrent5051 || {})[side] || {})[k];
      return {
        regCode: 'regNo', approvedDate: 'approvedAt', datePrepared: 'createdAt',
        ctRatioHV: g('differential87T', 'ctRatioHV'), ctRatioLV: g('differential87T', 'ctRatioLV'),
        iNomA: g('differential87T', 'nominalCurrentA'), iDiffMinPct: g('differential87T', 'minPickupPct'),
        slope1Pct: g('differential87T', 'slope1Pct'), slope2Pct: g('differential87T', 'slope2Pct'),
        ibp1Pu: g('differential87T', 'bpI1Pu'), ibp2Pu: g('differential87T', 'bpI2Pu'),
        inrush2ndHarmPct: g('differential87T', 'inrush2ndHarPct'), inrush5thHarmPct: g('differential87T', 'inrush5thHarPct'),
        iDiffHsPu: g('differential87T', 'highSetPu'), tripTimeMs: g('differential87T', 'tripTimeMs'),
        refCtRatio: g('ref64', 'ctRatio'), refPickupPct: g('ref64', 'pickupPct'),
        refDelayMs: g('ref64', 'timeDelayMs'), refRstabOhm: g('ref64', 'stabResistOhm'),
        hvCtRatio: oc('hv', 'ctRatio'), hvOcPickupA: oc('hv', 'phasePickupA'), hvTms: oc('hv', 'tms'),
        hvCurveShape: oc('hv', 'curve'), hvInstPickupA: oc('hv', 'instantPickupA'), hvInstDelayMs: oc('hv', 'instantDelayMs'),
        lvCtRatio: oc('lv', 'ctRatio'), lvOcPickupA: oc('lv', 'phasePickupA'), lvTms: oc('lv', 'tms'),
        lvCurveShape: oc('lv', 'curve'), lvInstPickupA: oc('lv', 'instantPickupA'), lvInstDelayMs: oc('lv', 'instantDelayMs'),
        otiAlarmC: g('tempAlarms', 'otiAlarmC'), otiTripC: g('tempAlarms', 'otiTripC'),
        wtiAlarmC: g('tempAlarms', 'wtiAlarmC'), wtiTripC: g('tempAlarms', 'wtiTripC'),
        buchholzSurgeMps: g('tempAlarms', 'buchholzSurgeMps'), prdTripKpa: g('tempAlarms', 'prdTripKPa'),
        oilLevelAlarmPct: g('tempAlarms', 'oilLevelAlarmPct'),
        ov59PickupPct: g('voltageFrequency', 'ov59PickupPct'), ov59DelayS: g('voltageFrequency', 'ov59DelayS'),
        uv27PickupPct: g('voltageFrequency', 'uv27PickupPct'), uv27DelayS: g('voltageFrequency', 'uv27DelayS'),
        of81oPickupHz: g('voltageFrequency', 'of81PickupHz'), of81oDelayS: g('voltageFrequency', 'of81DelayS'),
        uf81uPickupHz: g('voltageFrequency', 'uf81PickupHz'), uf81uDelayS: g('voltageFrequency', 'uf81DelayS'),
      };
    })(),
    // A punch item's title is the short heading before the first separator of its
    // description; the seed stored only the description.
    punchItems:      { priority: 'severity', targetDate: 'dueDate',
                       title: r => r.description ? String(r.description).split(/ — |\. /)[0].slice(0, 80) : undefined },
    relayTests:      { overallResult: 'testStatus', testCode: (r, s, i) => codeFor('RLY', r, i) },
    riskAssessments: { raCode: 'raNumber', conductedAt: 'createdAt',
                       overallRiskLevel: r => (r.hazards && r.hazards.length)
                         ? level(Math.max(...r.hazards.map(h => Number(h.riskRating) || 0))) : undefined },
    spareParts:      { partNumber: 'partNo' },
    sparePartsTransactions: { transactionDate: r => r.issuedAt || r.receivedAt,
                       referenceType: r => r.workOrderId ? 'WORK_ORDER' : (r.poRef ? 'PURCHASE_ORDER' : undefined),
                       referenceId: r => r.workOrderId || r.poRef },
    testRecords:     { workOrderId: (r, s) => (byId(s, 'commissioningSteps', r.stepId) || {}).workOrderId },
    thermalRecords:  { hotspotTempC: 'maxHotspotC', deltaTempC: 'deltaT', inspectedById: 'performedById',
                       component: 'hotspotLocation', recCode: (r, s, i) => codeFor('THR', r, i) },
    toolboxTalks:    { talkDate: 'date', tbtCode: (r, s, i) => codeFor('TBT', r, i) },
    trainingCourses: { name: 'title', validityMonths: 'expiryMonths' },
    trainingRecords: { expiresAt: 'expiryDate', completedAt: 'trainingDate' },
    visitors:        { checkInAt: 'entryTime', checkOutAt: 'exitTime', visitCode: (r, s, i) => codeFor('VIS', r, i),
                       purposeOfVisit: 'purpose', vehicleNumber: 'vehicleNo', inductionDone: 'inductionCompleted',
                       hostUserId: 'escortedById', securityBadgeNumber: 'badgeNo' },
    warrantyClaims:  { claimCode: 'claimNo', raisedDate: 'claimDate', defectDescription: 'description', defectCategory: 'claimType',
                       dlpEndDate: 'warrantyExpiryDate', estimatedCostINR: 'claimedAmount' },
    weatherLogs:     { recordedAt: 'logDate', logCode: (r, s, i) => codeFor('WTH', r, i) },
    workCertificates:{ certCode: 'certNo', certType: 'type', issueDate: r => r.approvedAt || r.createdAt },
    // Seeded work orders predate the completedDate stamp that workorders.js
    // writes on completion; a finished order's last update is the best available.
    workOrders:      { completedDate: r => ['COMPLETED', 'APPROVED', 'CLOSED'].includes(r.status) ? r.updatedAt : undefined },
  };
})();

/* Signing-chain steps are nested inside each signature record, so the flat
   table above cannot express them. The view's step model is
   { role, label, icon, status, signedAt, signedById, method }; the seeded steps
   carried { role, userId, name, status, signedAt, otp }. */
const _CHAIN_ROLE_META = {
  MANUFACTURER_ENGINEER: { label: 'Manufacturer Engineer',    icon: '🔧' },
  QA_INSPECTOR:          { label: 'QA Inspector',             icon: '🔍' },
  CUSTOMER_REP:          { label: 'Customer Representative',  icon: '🏢' },
  THIRD_PARTY_INSPECTOR: { label: 'Third-Party Inspector',    icon: '⚖️' },
};
function _aliasSigningChains(s) {
  let changed = false;
  (s.signatures || []).forEach(sig => {
    (sig.signingChain || []).forEach(step => {
      const meta = _CHAIN_ROLE_META[step.role] || {};
      const put = (k, v) => { if (step[k] === undefined && v !== undefined) { step[k] = v; changed = true; } };
      put('label', meta.label || step.name);
      put('icon', meta.icon);
      put('signedById', step.userId !== undefined ? step.userId : undefined);
      put('method', step.status === 'SIGNED' ? (step.otp ? 'OTP' : 'SIGNATURE') : undefined);
    });
  });
  return changed;
}

/* Seeded toolbox talks store attendees as user-id strings and keyPoints /
   actionItems as arrays; the view reads attendees as { name, organisation,
   signature } objects and the two lists as newline-separated strings. */
function _normaliseToolboxTalks(s) {
  let changed = false;
  (s.toolboxTalks || []).forEach(t => {
    if (!t || typeof t !== 'object') return;
    if (Array.isArray(t.attendees) && t.attendees.some(a => typeof a === 'string')) {
      t.attendees = t.attendees.map(a => {
        if (typeof a !== 'string') return a;
        const u = (s.users || []).find(x => x.id === a);
        return { name: u ? u.fullName : 'Unknown', organisation: u ? (u.department || '') : '', signature: 'SIGNED' };
      });
      changed = true;
    }
    ['keyPoints', 'actionItems'].forEach(k => {
      if (Array.isArray(t[k])) { t[k] = t[k].join('\n'); changed = true; }
    });
  });
  return changed;
}

function _applySeedAliases(s) {
  let changed = _aliasSigningChains(s);
  if (_normaliseToolboxTalks(s)) changed = true;
  Object.entries(_SEED_ALIASES).forEach(([table, map]) => {
    (s[table] || []).forEach((rec, i) => {
      if (!rec || typeof rec !== 'object') return;
      Object.entries(map).forEach(([dst, src]) => {
        if (rec[dst] !== undefined) return;                       // never overwrite
        let v;
        try { v = typeof src === 'function' ? src(rec, s, i) : rec[src]; } catch (e) { v = undefined; }
        if (v === undefined) return;                              // nothing to copy from
        rec[dst] = v; changed = true;
      });
    });
  });
  return changed;
}

/* Returns true when anything changed. Every step is idempotent. */
function _reconcileSchema(s) {
  let changed = false;
  const put = (rec, key, val) => {
    if (!(key in rec) || rec[key] === undefined) { rec[key] = val; changed = true; }
  };

  // Materials: the view tracks stock levels and links issues to catalogue rows
  // by record id. Neither concept existed in the seed.
  (s.materialCatalog || []).forEach(m => {
    put(m, 'name',            m.description || m.materialCode || '');
    put(m, 'currentStockQty', 0);
    put(m, 'minStockQty',     0);
  });
  (s.materialIssues || []).forEach(iss => {
    if (!iss.catalogId) {
      const hit = (s.materialCatalog || []).find(m => m.materialCode === iss.materialCode);
      if (hit) { iss.catalogId = hit.id; changed = true; }
    }
    put(iss, 'returnedQty', 0);
  });

  // Procurement: the view shows a line category and an invoice reference.
  (s.procurementOrders || []).forEach(po => {
    put(po, 'category',   'GENERAL');
    put(po, 'invoiceRef', null);
  });

  // Equipment: calibration tracking, plus enum values that predate the
  // current status/category vocabulary.
  const EQ_STATUS   = { ACTIVE: 'AVAILABLE', INACTIVE: 'RETIRED', MAINTENANCE: 'UNDER_MAINTENANCE' };
  const EQ_CATEGORY = { LIFTING: 'LIFTING_GEAR', OIL: 'POWER_TOOL', TESTING: 'TEST_INSTRUMENT',
                        MEASURING: 'MEASURING_INSTRUMENT', SAFETY: 'SAFETY_GEAR' };
  (s.siteEquipment || []).forEach(eq => {
    put(eq, 'calibrationDue', eq.insuranceExpiry || null);
    if (EQ_STATUS[eq.status])     { eq.status   = EQ_STATUS[eq.status];     changed = true; }
    if (EQ_CATEGORY[eq.category]) { eq.category = EQ_CATEGORY[eq.category]; changed = true; }
  });

  // Documents carry an external file reference; handover reports are revised;
  // spare parts need a short name and a unit of issue. None were seeded.
  (s.documents || []).forEach(d => put(d, 'fileReference', null));
  (s.handoverReports || []).forEach(r => put(r, 'revision', 1));
  (s.spareParts || []).forEach(sp => {
    put(sp, 'name', sp.description || sp.partCode || '');
    put(sp, 'unit', 'nos');
  });

  // Oil log: the seed used a different vocabulary (logType / performedAt /
  // quantity / reason / performedById) from the four modules that read the
  // store and the create form that writes it (entryType / recordedAt /
  // volumeLitres / notes / operatorId). Records the user creates were always
  // correct; only the seeded demo entries were off, and opening a transformer's
  // oil log crashed on them. Idempotent: skips anything already migrated.
  const OIL_TYPE = { TOPPING_UP: 'TOP_UP', TOP_UP: 'TOP_UP' };
  (s.oilLog || []).forEach(o => {
    if (o.entryType === undefined && o.logType !== undefined) {
      o.entryType = OIL_TYPE[o.logType] || o.logType; changed = true;
    }
    if (o.recordedAt === undefined) { o.recordedAt = o.performedAt || o.createdAt || null; changed = true; }
    if (o.volumeLitres === undefined) {
      o.volumeLitres = (o.quantity != null && /^l/i.test(o.unit || '')) ? o.quantity : null; changed = true;
    }
    if (o.operatorId === undefined) { o.operatorId = o.performedById || null; changed = true; }
    if (o.notes === undefined)      { o.notes      = o.reason || null;        changed = true; }
  });

  if (_applySeedAliases(s)) changed = true;

  // Alarm events: the seed stored the severity in alarmType and used a CLOSED
  // status; the view expects a real alarm type, a severity and RESOLVED.
  const CFG_TYPE = { OIL_TEMP: 'TEMP_HIGH', WINDING_TEMP: 'TEMP_HIGH', OIL_MOISTURE: 'MOISTURE_HIGH' };
  (s.alarmEvents || []).forEach(e => {
    if (['INFO', 'WARNING', 'CRITICAL'].includes(e.alarmType)) {
      if (!e.severity) e.severity = e.alarmType;
      const cfg = (s.alarmConfigs || []).find(c => c.id === e.alarmConfigId);
      e.alarmType = (cfg && CFG_TYPE[cfg.parameter]) || 'SENSOR_FAULT';
      changed = true;
    }
    if (e.status === 'CLOSED') {
      e.status = 'RESOLVED';
      if (!e.resolvedAt) e.resolvedAt = e.acknowledgedAt || e.triggeredAt || null;
      changed = true;
    }
  });

  // Incidents: the view records a location, the injured person's name and a
  // closure timestamp; the seed carried none of them.
  (s.incidents || []).forEach(inc => {
    put(inc, 'location',          null);
    put(inc, 'injuredPersonName', null);
    put(inc, 'closedAt',          null);
  });

  return changed;
}

/* ── Mutation hook (for sync queue) ───────────────────────────────────── */
const _mutationHooks = [];
function onMutation(fn) { _mutationHooks.push(fn); }
function _fireMutation(op, table, id, data) {
  // Skip internal tables to avoid infinite loops
  const SKIP = new Set(['actionQueue','auditTrail','notifications','sensorReadings','errorLog']);
  if (SKIP.has(table)) return;
  _mutationHooks.forEach(fn => { try { fn(op, table, id, data); } catch(e) {} });
}

/* ── Undo journal (v3) ────────────────────────────────────────────────── */
/* In-memory ring buffer of the last 50 mutations in this session.
   DB.undoLast() reverses the most recent one (Ctrl+Z in the UI). */
const _undo = { stack: [], MAX: 50, suspended: false };
function _journal(entry) {
  if (_undo.suspended) return;
  const SKIP = new Set(['actionQueue','auditTrail','notifications','sensorReadings','recycleBin','errorLog']);
  if (SKIP.has(entry.table)) return;
  _undo.stack.push({ ...entry, at: now() });
  if (_undo.stack.length > _undo.MAX) _undo.stack.shift();
}

/* ── Recycle bin (v3) ─────────────────────────────────────────────────── */
const _BIN_SKIP = new Set(['actionQueue','auditTrail','notifications','sensorReadings','recycleBin','errorLog']);
const BIN_MAX_ENTRIES = 300;
const BIN_MAX_RECORD_BYTES = 500 * 1024; // very large records (embedded photos) skip the bin

function _binCapture(s, table, record) {
  if (_undo.suspended) return;
  if (_BIN_SKIP.has(table)) return;
  try { if (JSON.stringify(record).length > BIN_MAX_RECORD_BYTES) return; } catch(e) { return; }
  if (!s.recycleBin) s.recycleBin = [];
  s.recycleBin.push({ id: uid(), table, record, deletedAt: now() });
  while (s.recycleBin.length > BIN_MAX_ENTRIES) s.recycleBin.shift();
}

/* ── Sequential step lock (Admin Panel → Step Sequence) ───────────────────
   Optional workflow rule: a lifecycle step can only be recorded for a
   transformer once the previous step is complete for that transformer.
   OFF by default (feature flag `sequentialStepLock`).

   Enforced centrally in DB.insert so no module can bypass it. Only NEW
   records are checked — editing or viewing existing data is never blocked.
   An administrator can force-unlock one step of one transformer with a
   mandatory reason (stored in AdminSettings.stepUnlocks and audited). */
class StepLockedError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = 'StepLockedError';
    this.stepLock = true;          // lets the global error handler stay quiet
    this.detail = detail || null;
  }
}

const StepSequence = (() => {
  const has = (table, tid, pred) =>
    DB.all(table).some(r => r.transformerId === tid && (!pred || pred(r)));

  /* Order = the sidebar's lifecycle order. `writes` = the tables whose NEW
     records are gated behind the previous step; `done` = when this step
     counts as complete for a transformer. */
  const STAGES = [
    { id: 'dispatch',   label: 'Factory Dispatch Data',          href: '/dispatchdata',
      rule: 'A dispatch data record exists',
      writes: [{ table: 'factoryDispatchData' }],
      done: tid => has('factoryDispatchData', tid) },
    { id: 'transport',  label: 'Transport Log',                  href: '/transportationlog',
      rule: 'A transport log entry exists',
      writes: [{ table: 'transportationLogs' }],
      done: tid => has('transportationLogs', tid) },
    { id: 'receipt',    label: 'Main Tank Receipt Inspection',   href: '/receiptinspection',
      rule: 'A receipt inspection exists',
      writes: [{ table: 'receiptInspections' }],
      done: tid => has('receiptInspections', tid) },
    { id: 'oilreceipt', label: 'Oil Receipt at Site',            href: '/oillog',
      rule: 'An Oil Log entry of type OIL_RECEIPT exists',
      writes: [{ table: 'oilLog', match: d => d.entryType === 'OIL_RECEIPT' }],
      done: tid => has('oilLog', tid, r => r.entryType === 'OIL_RECEIPT') },
    { id: 'foundation', label: 'Foundation Checks',              href: '/foundation-checks',
      rule: 'A foundation check exists',
      writes: [{ table: 'foundationChecks' }],
      done: tid => has('foundationChecks', tid) },
    { id: 'tandp',      label: 'T&P Checks for ETC Activities',  href: '/tpchecks',
      rule: 'A T&P readiness check exists',
      writes: [{ table: 'tpReadinessChecks' }],
      done: tid => has('tpReadinessChecks', tid) },
    { id: 'tank',       label: 'Main Tank Internal Checks',      href: '/tank-checks',
      rule: 'A tank check exists',
      writes: [{ table: 'tankChecks' }],
      done: tid => has('tankChecks', tid) },
    { id: 'preerect',   label: 'Pre-Erection Tests & Checks',    href: '/bushingtest',
      rule: 'A bushing test AND a device IR check both exist',
      writes: [{ table: 'bushingTests' }, { table: 'erectionDeviceChecks' }],
      done: tid => has('bushingTests', tid) && has('erectionDeviceChecks', tid) },
    { id: 'erection',   label: 'Erection Log',                   href: '/erectionlog',
      rule: 'An erection log entry exists',
      writes: [{ table: 'erectionLogs' }],
      done: tid => has('erectionLogs', tid) },
    { id: 'vacuum',     label: 'Vacuum Processing',              href: '/vacuumprocessing',
      rule: 'Dry Air Repressurization (the last vacuum step) is logged as PASS or COMPLETED',
      writes: [{ table: 'vacuumLogs' }],
      done: tid => has('vacuumLogs', tid, r => r.processType === 'DRY_AIR_REPRESSURIZE' && (r.status === 'PASS' || r.status === 'COMPLETED')) },
    { id: 'precomm',    label: 'Pre-Commissioning Tests',        href: '/precommtests',
      rule: 'A pre-commissioning test record exists',
      writes: [{ table: 'preCommTests' }],
      done: tid => has('preCommTests', tid) },
    { id: 'commcheck',  label: 'Commissioning Checklist',        href: '/commissioningchecklist',
      rule: 'A commissioning checklist exists',
      writes: [{ table: 'commissioningChecklists' }],
      done: tid => has('commissioningChecklists', tid) },
    { id: 'charging',   label: 'Charging Clearance',             href: '/charging-clearances',
      rule: 'A charging clearance has been ISSUED',
      writes: [{ table: 'chargingClearances' }],
      done: tid => has('chargingClearances', tid, r => r.status === 'ISSUED') },
    { id: 'postcharge', label: 'Post-Charging Checks & HV Tests', href: '/post-charging',
      rule: 'A post-charging check exists',
      writes: [{ table: 'postChargingChecks' }],
      done: tid => has('postChargingChecks', tid) },
    { id: 'postcomm',   label: 'Post-Commissioning Log',         href: '/postcommissioninglog',
      rule: 'A post-commissioning log entry exists',
      writes: [{ table: 'postCommLogs' }],
      done: tid => has('postCommLogs', tid) },
  ];

  function enabled() {
    try { return typeof AdminSettings !== 'undefined' && AdminSettings.feature('sequentialStepLock') === true; }
    catch (e) { return false; }
  }
  function overrides() {
    try { return (AdminSettings.get().stepUnlocks) || {}; } catch (e) { return {}; }
  }
  function stageIndexFor(table, data) {
    return STAGES.findIndex(s => s.writes.some(w => w.table === table && (!w.match || w.match(data || {}))));
  }
  /** Can a NEW record be recorded for step `idx` of transformer `tid`? */
  function isOpen(idx, tid) {
    if (idx <= 0) return true;
    if ((overrides()[tid] || {})[STAGES[idx].id]) return true;
    return STAGES[idx - 1].done(tid);
  }
  /** Per-step state for one transformer: DONE | OPEN | FORCED | LOCKED. */
  function status(tid) {
    const ov = overrides()[tid] || {};
    let prevDone = true;
    return STAGES.map((stage, index) => {
      const done = stage.done(tid);
      const forced = !!ov[stage.id];
      const open = index === 0 || prevDone || forced;
      const state = done ? 'DONE' : (!open ? 'LOCKED' : (forced && !prevDone ? 'FORCED' : 'OPEN'));
      prevDone = done;
      return { stage, index, done, open, forced, override: ov[stage.id] || null, state };
    });
  }
  /** Called by DB.insert. Throws StepLockedError when the lock is on and the previous step is incomplete. */
  function assertAllowed(table, data) {
    if (!data || !data.transformerId || !enabled()) return;
    const idx = stageIndexFor(table, data);
    if (idx <= 0 || isOpen(idx, data.transformerId)) return;
    let tag = data.transformerId;
    try { const t = DB.find('transformers', data.transformerId); if (t && t.tagNumber) tag = t.tagNumber; } catch (e) {}
    const msg = `Step locked — complete “${STAGES[idx - 1].label}” for ${tag} before recording “${STAGES[idx].label}”.`;
    if (typeof toast === 'function') { try { toast(msg, 'warning', 6000); } catch (e) {} }
    throw new StepLockedError(msg, { table, transformerId: data.transformerId, step: STAGES[idx].id, requires: STAGES[idx - 1].id });
  }
  function _stage(id) { return STAGES.find(s => s.id === id) || null; }

  /** Admin: open one step of one transformer without completing the previous one. Reason is mandatory. */
  function forceUnlock(tid, stageId, reason, actorId) {
    const stage = _stage(stageId);
    const why = String(reason || '').trim();
    if (!stage || STAGES.indexOf(stage) === 0) return { ok: false, error: 'Unknown or always-open step' };
    if (!why) return { ok: false, error: 'A reason is required' };
    const all = Object.assign({}, overrides());
    all[tid] = Object.assign({}, all[tid] || {}, { [stageId]: { reason: why, by: actorId || null, at: new Date().toISOString() } });
    AdminSettings.save({ stepUnlocks: all });
    DB.audit(actorId, 'StepSequence', tid, 'GATE_OVERRIDE', { step: stageId, locked: true }, { step: stageId, reason: why });
    return { ok: true };
  }
  /** Admin: remove a force-unlock so the step is gated by the previous step again. */
  function relock(tid, stageId, actorId) {
    const all = Object.assign({}, overrides());
    if (!all[tid] || !all[tid][stageId]) return { ok: false, error: 'Not force-unlocked' };
    const rest = Object.assign({}, all[tid]); delete rest[stageId];
    if (Object.keys(rest).length) all[tid] = rest; else delete all[tid];
    AdminSettings.save({ stepUnlocks: all });
    DB.audit(actorId, 'StepSequence', tid, 'GATE_RELOCK', { step: stageId, locked: false }, { step: stageId, locked: true });
    return { ok: true };
  }

  return { STAGES, enabled, isOpen, status, assertAllowed, forceUnlock, relock };
})();

/* ── Account stores ───────────────────────────────────────────────────────
   The device holds one ACTIVE store (localStorage or IndexedDB, as above) and
   any number of PARKED stores in IndexedDB, one per account that has used it.
   Signing in as somebody else parks the active store and brings back the
   account's own one, so nobody sees, uploads or erases another person's work.

   Order of every change of account, so that a reload at any point is safe:
     1. write the parked copy and read it back           (active store untouched)
     2. replace the active store in one atomic step, only if nobody changed it
     3. drop the parked copy that has just become active
   A crash after 1 or 2 leaves a duplicate parked copy, never a missing one. The
   active store always wins over a parked copy with the same owner. The owner is
   recorded inside the store itself (`_owner`), so it cannot drift from the data. */
const PARK_PREFIX    = 'tfsp_parked:';
const PRE_LIVE       = 'pre-live';
const SERVER_KEY     = 'tfsp_server_account';   // account the server cookie belongs to
const SIDE_OWNER_KEY = 'tfsp_side_owner';
const DEVICE_KEY     = 'tfsp_device_id';
const ADMIN_KEY      = 'tfsp_admin_settings';
/* Per-account state that other modules keep beside the store. */
const SIDE_KEYS      = ['tfsp_last_sync', 'tfsp_notif_seen', 'tfsp_recent_searches', 'tfsp_nav_recent', 'tfsp_nav_pinned'];
const DRAFT_PREFIX   = 'tfsp_draft_';
const VIEW_PREFIXES  = ['tfsp_filter_', 'tfsp_page_'];
const _DEVICE_ONLY   = new Set(['users', 'auditTrail', 'actionQueue', 'notifications', 'errorLog', 'recycleBin', 'sensorReadings']);

const PARK_FLAG      = 'tfsp_has_parked';       // tells "none parked" from "cannot look"

let _generation = 0;   // changes whenever a different store becomes active
let _switching  = 0;   // > 0 from before a sign-in request until its store is ready

/* The device id is part of the server's idempotency key: random, but stable. */
let _deviceIdMem = null;
function _deviceId() {
  const known = _lsGet(DEVICE_KEY) || _deviceIdMem;
  if (known) return known;
  _deviceIdMem = uid();
  _lsSet(DEVICE_KEY, _deviceIdMem);
  return _deviceIdMem;
}
_deviceId();

/** The live account a store belongs to, or null for data from before live sign-in. */
function _ownerOf(store) {
  if (store?._owner?.userId) return store._owner;
  const users = Array.isArray(store?.users) ? store.users : [];
  // Stores written before `_owner` existed: one live user, without a password.
  const live = users.find(u => u?.tenantId) || (users.length === 1 && users[0]?.id && users[0].passwordHash === undefined ? users[0] : null);
  return live ? { tenantId: live.tenantId || null, userId: live.id, email: live.email, role: live.role,
    extraRoles: live.extraRoles || [], assignedTransformerId: live.assignedTransformerId ?? null } : null;
}
function _ownerKey(owner) { return owner ? `acct:${owner.tenantId || '?'}:${owner.userId}` : PRE_LIVE; }

function _emptyStore() {
  const s = buildInitialStore();
  Object.keys(s).forEach(table => { s[table] = []; });
  _migrateStore(s);
  return s;
}

/* Demo rows have random ids but otherwise fixed content, so a row that matches a
   freshly built one apart from its ids is certainly demo data. A demo row that
   was edited no longer matches; it is recognised by its creation time, which is
   a whole minute (records people create carry milliseconds). */
let _demoRows = null;
function _fingerprint(value) {
  const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;
  return JSON.stringify(sorted(value)).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '#');
}
function _rowOrigin(table, row) {
  if (row?.createdAt && !/:00\.000Z$/.test(row.createdAt)) return 'real';
  if (!_demoRows) {
    const demo = buildInitialStore();
    _migrateStore(demo);
    _demoRows = new Set(Object.entries(JSON.parse(JSON.stringify(demo)))
      .flatMap(([name, rows]) => rows.map(r => name + _fingerprint(r))));
  }
  return _demoRows.has(table + _fingerprint(row)) ? 'demo' : 'changed';
}
/** True only for the untouched demo dataset, which is not worth keeping. */
function _isPristineDemo(store) {
  return Object.entries(store).every(([table, rows]) => !Array.isArray(rows) || rows.every(r => _rowOrigin(table, r) === 'demo'));
}

function _describeStore(store) {
  const owner = _ownerOf(store);
  let records = 0, entered = 0, lastChange = null;
  Object.entries(store).forEach(([table, rows]) => {
    if (!Array.isArray(rows) || _DEVICE_ONLY.has(table)) return;
    records += rows.length;
    rows.forEach(r => {
      if (!owner && _rowOrigin(table, r) !== 'demo') entered++;
      if (r?.updatedAt && (!lastChange || r.updatedAt > lastChange)) lastChange = r.updatedAt;
    });
  });
  return { kind: owner ? 'account' : PRE_LIVE, tenantId: owner?.tenantId || null, userId: owner?.userId || null,
    label: owner ? owner.email || owner.userId : 'Data from before live sign-in',
    records, entered, lastChange, unsent: (store.actionQueue || []).filter(a => a.status !== 'DONE').length };
}

function _parkingError() {
  return Object.assign(new Error('Sign-in was stopped because the data already on this device could not be stored safely. ' +
    'Nothing was deleted. Free up storage space or leave private browsing, then try again.'), { code: 'PARK_FAILED' });
}

/* Write a store to its parked place and read it back. Data from before live
   sign-in has no account to tell copies apart, so an earlier copy is kept. */
async function _parkRaw(ownerKey, raw, extra = {}) {
  const store = JSON.parse(raw);
  const record = { ..._describeStore(store), ...extra, parkedAt: now(), json: raw };
  let key = PARK_PREFIX + ownerKey;
  await _PrimaryIDB.run('readwrite', kv => {
    kv.get(key).onsuccess = e => {
      const held = e.target.result;
      if (ownerKey === PRE_LIVE && held && held.json !== raw) key += '~' + Date.now();
      kv.put({ ...record, key }, key);
    };
  });
  if ((await _PrimaryIDB.get(key))?.json !== raw) throw new Error('Parked copy does not match');
  _lsSet(PARK_FLAG, '1');
  return key;
}

/* Another tab gave the active store to somebody else. This tab's writes belong
   with its own account, which now lives in the parked copy. */
function _divertWrite(ownerKey, raw) {
  if (ownerKey === PRE_LIVE && _isPristineDemo(JSON.parse(raw))) return Promise.resolve(true);
  return _parkRaw(ownerKey, raw).then(() => true, e => {
    console.error('TFSP: could not keep changes from the previous account', e);
    if (typeof toast === 'function') toast('Failed to save data — export a backup now.', 'danger', 8000);
    return false;
  });
}

window.addEventListener('storage', async e => {
  if (e.key !== OWNER_KEY || !e.newValue || !_storeCache || e.newValue === _activeOwner || _switching) return;
  _generation++;
  try { await _flushStore(); } catch (err) {}
  location.reload();
});

/* When IndexedDB fails to open, boot falls back to localStorage and leaves the
   real store behind. Once it opens again, keep that store as a parked copy. */
async function _rescueStrandedStore() {
  if (_backend !== 'ls') return;
  const raw = await _PrimaryIDB.get(DB_KEY).catch(() => null);
  if (!raw) return;
  let store = null;
  try { store = JSON.parse(raw); } catch (e) {}
  if (!store) await _PrimaryIDB.set(DB_KEY + '_corrupt_' + Date.now(), raw);
  else if (!_isPristineDemo(store)) {
    const key = _ownerKey(_ownerOf(store));
    const held = await _PrimaryIDB.get(PARK_PREFIX + key);
    const active = getStore(), owner = _ownerOf(active);
    if (owner && _ownerKey(owner) === key) {
      // This account kept working without it: bring its unsent changes back.
      const lost = _carryUnsent(store, owner);
      await _parkRaw(`${key}~recovered-${Date.now()}`, raw, { archived: true, carried: lost.actionQueue.length, unsent: 0 });
      Object.entries(lost).forEach(([table, rows]) => {
        const have = new Set((active[table] = active[table] || []).map(r => r.id));
        active[table].push(...rows.filter(r => !have.has(r.id)));
      });
      saveStore(active);
    } else {
      await _parkRaw(held && held.json !== raw ? `${key}~recovered-${Date.now()}` : key, raw);
    }
  }
  await _PrimaryIDB.run('readwrite', kv => { kv.delete(DB_KEY); kv.delete(OWNER_KEY); });
}

/* What storage holds now. The cache may be older: another tab may have been
   working in this store while this one sat on the sign-in screen. */
async function _readActive() {
  getStore();
  await _flushStore();
  await _idbWriteChain;
  if (_lsGet(BACKEND_KEY) === 'idb') _backend = 'idb';
  const disk = (_backend === 'idb' ? await _PrimaryIDB.get(DB_KEY) : _lsGet(DB_KEY)) ?? null;
  if (disk && !_persistFailed) {
    try { return { disk, raw: disk, store: JSON.parse(disk) }; } catch (e) {}
  }
  const raw = JSON.stringify(_storeCache);
  return { disk, raw, store: JSON.parse(raw) };
}

/* Replace the active store if it is still `disk`. `commit` runs together with
   the write. Returns false when another tab changed the store meanwhile. */
async function _swapActive(disk, json, ownerKey, commit) {
  if (_backend === 'ls') {
    if (_lsGet(DB_KEY) !== disk) return false;
    if (json.length <= IDB_SWITCH_BYTES) {
      const held = _lsGet(OWNER_KEY);
      if (_lsSet(OWNER_KEY, ownerKey) && _lsSet(DB_KEY, json)) { commit(); return true; }
      if (held) _lsSet(OWNER_KEY, held); else _lsRemove(OWNER_KEY);
    }
    await _PrimaryIDB.putActive(json, ownerKey, { force: true });
    if (_lsGet(DB_KEY) !== disk || !_lsSet(BACKEND_KEY, 'idb')) {
      await _PrimaryIDB.run('readwrite', kv => { kv.delete(DB_KEY); kv.delete(OWNER_KEY); });
      if (_lsGet(DB_KEY) !== disk) return false;
      throw new Error('Storage backend could not be switched');
    }
    _backend = 'idb';
    commit();
    _lsRemove(DB_KEY);
    _lsSet(OWNER_KEY, ownerKey);
    return true;
  }
  if (await _PrimaryIDB.putActive(json, ownerKey, { force: true, expect: disk }) !== 'ok') return false;
  commit();
  _lsSet(OWNER_KEY, ownerKey);
  return true;
}

/* ── Per-account state beside the store ── */
function _sessionKeys(prefixes) {
  try { return Object.keys(sessionStorage).filter(k => prefixes.some(p => k.startsWith(p))); } catch (e) { return []; }
}
function _captureSide(ownerKey) {
  const holder = _lsGet(SIDE_OWNER_KEY);
  if (holder && holder !== ownerKey) return null;
  const side = { local: {}, drafts: {} };
  SIDE_KEYS.forEach(k => { const v = _lsGet(k); if (v !== null) side.local[k] = v; });
  _sessionKeys([DRAFT_PREFIX]).forEach(k => { side.drafts[k] = sessionStorage.getItem(k); });
  return side;
}
function _applySide(ownerKey, side, adopt) {
  const holder = _lsGet(SIDE_OWNER_KEY);
  if (holder === ownerKey || (!holder && adopt)) { _lsSet(SIDE_OWNER_KEY, ownerKey); return; }
  SIDE_KEYS.forEach(_lsRemove);
  _sessionKeys([DRAFT_PREFIX, ...VIEW_PREFIXES]).forEach(k => sessionStorage.removeItem(k));
  Object.entries(side?.local || {}).forEach(([k, v]) => _lsSet(k, v));
  try { Object.entries(side?.drafts || {}).forEach(([k, v]) => sessionStorage.setItem(k, v)); } catch (e) {}
  _lsSet(SIDE_OWNER_KEY, ownerKey);
}
/* Admin settings apply to everyone on the device, but not across organizations. */
function _swapAdminSettings(from, to) {
  if (!from?.tenantId || from.tenantId === to.tenantId) return;
  const current = _lsGet(ADMIN_KEY);
  if (current !== null && !_lsSet(`${ADMIN_KEY}@${from.tenantId}`, current)) return;
  const own = _lsGet(`${ADMIN_KEY}@${to.tenantId}`);
  if (own === null) _lsRemove(ADMIN_KEY); else _lsSet(ADMIN_KEY, own);
}

/* ── Changing account ── */
function _liveOwner(user) {
  return { tenantId: user.tenant?.id || null, tenantName: user.tenant?.name || null, userId: user.id, email: user.email,
    role: user.role, extraRoles: user.extra_roles || [], assignedTransformerId: user.assigned_transformer_id ?? null };
}
const _rolesOf = owner => [owner.role, ...(owner.extraRoles || [])].filter(Boolean);
function _scopeNarrowed(before, after) {
  const roles = _rolesOf(after);
  return (before.assignedTransformerId ?? null) !== after.assignedTransformerId ||
    (!roles.includes('ADMIN') && _rolesOf(before).some(r => !roles.includes(r)));
}

/* New store after access was narrowed: unsent work travels, together with the
   rows it concerns where the account may still see them. The rest is re-pulled. */
function _carryUnsent(store, owner) {
  const next = _emptyStore();
  next.actionQueue = (store.actionQueue || []).filter(a => a.status !== 'DONE');
  const limited = _rolesOf(owner).every(r => r === 'CUSTOMER_REP');
  next.actionQueue.forEach(a => {
    const row = (store[a.type] || []).find(r => r.id === a.payload?.id);
    if (!row || !Array.isArray(next[a.type]) || next[a.type].some(r => r.id === row.id)) return;
    const own = ['INSERT', 'CREATE'].includes(String(a.operation).toUpperCase());
    const assigned = owner.assignedTransformerId &&
      (a.type === 'transformers' ? row.id : row.transformerId) === owner.assignedTransformerId;
    if (!limited || own || assigned) next[a.type].push(row);
  });
  return next;
}

/* Work cut off by a sign-out or a lost connection goes back in line. The
   operation id is unchanged, so the server ignores anything it already has.
   Rejections and conflicts are left for the person to look at. */
function _requeueInterrupted(store) {
  (store.actionQueue || []).forEach(a => {
    const cutOff = a.status === 'PROCESSING' || (a.status === 'FAILED' && !a.serverRejected &&
      /^(ACCOUNT_CHANGED|NETWORK|NO_SERVER_ACK|UNAUTHENTICATED|Failed to fetch|Load failed|NetworkError|Server sync unavailable|API 5\d\d|The signed-in account changed)/i.test(a.errorMessage || ''));
    if (cutOff) { a.status = 'PENDING'; a.errorMessage = null; }
  });
}

function _stampOwner(store, owner, user) {
  store._owner = owner;
  store.users = [{ id: user.id, email: user.email, fullName: user.display_name || user.email,
    tenantId: owner.tenantId, role: owner.role, extraRoles: owner.extraRoles,
    assignedTransformerId: owner.assignedTransformerId, isActive: true, createdAt: now(), updatedAt: now() }];
}

async function _loadParked(ownerKey) {
  const held = await _PrimaryIDB.get(PARK_PREFIX + ownerKey);
  if (!held) return null;
  let store = null;
  try { store = JSON.parse(held.json); } catch (e) {}
  if (store && _ownerKey(_ownerOf(store)) === ownerKey) return { store, side: held.side, key: held.key };
  // Unreadable: keep it out of the way of the next parked copy, and say so.
  await _PrimaryIDB.run('readwrite', kv => { kv.put(held, `tfsp_parked_corrupt:${ownerKey}:${Date.now()}`); kv.delete(PARK_PREFIX + ownerKey); });
  _loadFault = 'CORRUPT';
  return null;
}

async function _activateAccount(user) {
  const target = _liveOwner(user), targetKey = _ownerKey(target);
  try {
    await _rescueStrandedStore();
    for (let attempt = 0; attempt < 5; attempt++) {
      const { disk, raw, store } = await _readActive();
      const owner = _ownerOf(store), ownerKey = _ownerKey(owner);
      const same = !!owner && owner.userId === target.userId && (!owner.tenantId || owner.tenantId === target.tenantId);
      const narrowed = same && _scopeNarrowed(owner, target);
      let next = store, side = null, usedKey = null;
      if (narrowed) {
        next = _carryUnsent(store, target);
        await _parkRaw(`${ownerKey}~scope-${Date.now()}`, raw, { archived: true, carried: next.actionQueue.length, unsent: 0 });
      } else if (!same) {
        // Untouched demo data needs no copy, so a new device can always be used.
        if (owner || !_isPristineDemo(store)) await _parkRaw(ownerKey, raw, { side: _captureSide(ownerKey) });
        const own = await _loadParked(targetKey)
          .then(found => found || _loadParked(`acct:?:${target.userId}`))
          .catch(e => { if (owner || _lsGet(PARK_FLAG) || _loadFault) throw e; return null; });
        next = own?.store || _emptyStore();
        side = own?.side;
        usedKey = own?.key;
        const before = own && _ownerOf(next);
        if (before && _scopeNarrowed(before, target)) {
          const full = JSON.stringify(next);
          next = _carryUnsent(next, target);
          await _parkRaw(`${targetKey}~scope-${Date.now()}`, full, { archived: true, carried: next.actionQueue.length, unsent: 0 });
        }
      }
      _migrateStore(next);
      // More access than before: earlier pulls skipped rows that are now visible.
      const before = _ownerOf(next);
      if (before && _rolesOf(target).some(r => !_rolesOf(before).includes(r))) delete next._sync;
      _requeueInterrupted(next);
      _stampOwner(next, target, user);
      const swapped = await _swapActive(disk, JSON.stringify(next), targetKey, () => {
        if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
        // A late change by the previous account goes to its parked copy.
        if (_dirty && !same) _divertWrite(ownerKey, JSON.stringify(_storeCache));
        _dirty = false;
        _persistFailed = false;
        _storeCache = next;
        _migrationsDone = true;
        _activeOwner = targetKey;
        if (!same || narrowed) { _undo.stack.length = 0; _generation++; }
        if (!same) _swapAdminSettings(owner, target);
        _applySide(targetKey, side, same);
      });
      if (!swapped) continue;
      if (usedKey) await _PrimaryIDB.remove(usedKey).catch(() => {});
      return next.users[0];
    }
    throw new Error('The store kept changing in another tab');
  } catch (e) {
    console.error('TFSP: account change stopped', e);
    throw _parkingError();
  }
}

/* One change of account at a time, across tabs where the browser supports it. */
let _switchChain = Promise.resolve();
function _withSwitchLock(fn) {
  const locks = typeof navigator !== 'undefined' && navigator.locks;
  const run = _switchChain.then(() => locks ? locks.request('tfsp-account-switch', fn) : fn());
  _switchChain = run.catch(() => {});
  return run;
}

/* ── Parked stores: listing, copies, import ───────────────────────────────── */
function _withoutPasswords(v) {
  if (Array.isArray(v)) return v.map(_withoutPasswords);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !/^password(hash)?$/i.test(k)).map(([k, x]) => [k, _withoutPasswords(x)]));
}

const ParkedStores = {
  /** Every parked store except a leftover copy of the active one. Never returns contents. */
  async list() {
    const mine = _ownerOf(getStore());
    const held = await _PrimaryIDB.run('readonly', (kv, done) => {
      kv.getAll(IDBKeyRange.bound(PARK_PREFIX, PARK_PREFIX + '\uffff')).onsuccess = e => done(e.target.result);
    });
    return held.filter(p => p.kind === PRE_LIVE || p.key !== PARK_PREFIX + _activeOwner)
      .map(({ json, side, ...p }) => ({ ...p, bytes: json.length, mine: !!mine && p.userId === mine.userId,
        sameTenant: !!mine?.tenantId && p.tenantId === mine.tenantId }))
      .sort((a, b) => b.parkedAt.localeCompare(a.parkedAt));
  },

  /* Contents are for administrators of the same organization, or for data that
     has no organization yet. */
  async _open(key) {
    const me = _ownerOf(getStore());
    const held = await _PrimaryIDB.get(key);
    if (!held) throw new Error('This copy is no longer on the device');
    if (me?.role !== 'ADMIN' || (held.kind !== PRE_LIVE && held.tenantId !== me.tenantId)) throw new Error('This copy belongs to another organization');
    return { held, store: JSON.parse(held.json) };
  },

  /** A readable copy without password hashes. */
  async copy(key) { return _withoutPasswords((await ParkedStores._open(key)).store); },

  async remove(key) {
    if (!key.startsWith(PARK_PREFIX) || _ownerOf(getStore())?.role !== 'ADMIN') throw new Error('Not allowed');
    await _PrimaryIDB.remove(key);
  },

  /** What an import would bring in: rows per table, split by origin. */
  async preview(key) {
    const { held, store } = await ParkedStores._open(key);
    if (held.kind !== PRE_LIVE) throw new Error('Only data from before live sign-in can be imported');
    const synced = typeof RecordRegistry !== 'undefined' ? RecordRegistry : store;
    // Parents first, so the server knows a project before its transformers.
    const first = ['projects', 'transformers', 'workOrders', 'commissioningSteps', 'checklistItems'];
    const names = [...first, ...Object.keys(store).filter(t => !first.includes(t))]
      .filter(t => Array.isArray(store[t]) && !_DEVICE_ONLY.has(t) && t in synced);
    const active = getStore();
    const tables = names.map(table => {
      const out = { table, real: [], changed: [], demo: 0, present: 0 };
      const have = new Set((active[table] || []).map(r => r.id));
      store[table].forEach(row => {
        const origin = _rowOrigin(table, row);
        if (origin === 'demo') out.demo++;
        else if (have.has(row.id)) out.present++;
        else out[origin].push(row);
      });
      return out;
    }).filter(t => t.real.length || t.changed.length || t.demo || t.present);
    return { held, store, tables };
  },

  /**
   * Add records from before live sign-in to the signed-in account and queue each
   * one as a new operation. The parked copy stays until it is deleted.
   * A record whose project, transformer, work order or step is not coming along
   * (demo data, usually) is left behind: the server could not place it.
   */
  async importPreLive(key, { tables, includeChanged = false } = {}) {
    const generation = _generation;
    const { held, store, tables: found } = await ParkedStores.preview(key);
    if (generation !== _generation) throw new Error('The signed-in account changed');
    const active = getStore();
    let chosen = found.filter(t => !tables || tables.includes(t.table))
      .flatMap(t => [...t.real, ...(includeChanged ? t.changed : [])].map(row => ({ table: t.table, row })));
    const asked = chosen.length;
    const parents = { projectId: 'projects', transformerId: 'transformers', workOrderId: 'workOrders', stepId: 'commissioningSteps' };
    for (let before = -1; before !== chosen.length;) {
      before = chosen.length;
      const coming = new Set(chosen.map(c => c.row.id));
      chosen = chosen.filter(({ row }) => Object.entries(parents).every(([field, table]) =>
        !row[field] || coming.has(row[field]) || (active[table] || []).some(r => r.id === row[field]) ||
        !(store[table] || []).some(r => r.id === row[field])));
    }
    // The person's own earlier local account becomes their live one.
    const me = _ownerOf(active);
    const mine = new Set((store.users || []).filter(u => u.email && u.email.toLowerCase() === String(me.email).toLowerCase()).map(u => u.id));
    const adopt = v => typeof v === 'string' ? (mine.has(v) ? me.userId : v) : Array.isArray(v) ? v.map(adopt)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, adopt(x)])) : v;
    let imported = 0;
    chosen.forEach(({ table, row }) => {
      const { serverVersion, ...record } = adopt(row);
      if (DB.restore(table, record)) imported++;
    });
    await _flushStore();
    if (!_persistFailed) {
      const { json, ...meta } = held;
      await _PrimaryIDB.run('readwrite', kv => { kv.put({ ...meta, importedAt: now(), importedBy: me.email, json }, key); }).catch(() => {});
    }
    return { imported, leftBehind: asked - chosen.length };
  },

  /** What to tell the person who just signed in, without naming anybody. */
  async notices() {
    const parked = await ParkedStores.list();
    const waiting = parked.filter(p => p.kind !== PRE_LIVE && p.unsent > 0);
    const out = [];
    if (waiting.some(p => !p.mine)) out.push('Unsent changes from another account are kept on this device and will upload when they sign in.');
    if (waiting.some(p => p.mine)) out.push('Some of your earlier unsent changes are kept on this device and were not uploaded. An administrator can find them in the Admin Panel under Data Management.');
    if (parked.some(p => p.kind === PRE_LIVE && p.entered > 0 && !p.importedAt)) {
      out.push('Records entered before live sign-in are kept on this device. An administrator can import them in the Admin Panel under Data Management.');
    }
    return out;
  },
};

/* ── Generic CRUD ─────────────────────────────────────────────────────── */
const DB = {
  /** 'CORRUPT' | 'BACKEND_SWITCH' | null — see loadStore(). */
  loadFault()         { return loadFault(); },
  all(table)          { return getStore()[table] || []; },
  find(table, id)     { return DB.all(table).find(r => r.id === id) || null; },
  filter(table, pred) { return DB.all(table).filter(pred); },

  insert(table, data) {
    StepSequence.assertAllowed(table, data);   // no-op unless Admin Panel → Step Sequence is ON
    const s = getStore();
    if (!s[table]) s[table] = [];
    const rec = { id: uid(), createdAt: now(), updatedAt: now(), ...data };
    s[table].push(rec);
    _journal({ op: 'INSERT', table, id: rec.id });
    saveStore(s);
    _fireMutation('INSERT', table, rec.id, rec);
    return rec;
  },

  update(table, id, patch) {
    const s = getStore();
    const idx = (s[table] || []).findIndex(r => r.id === id);
    if (idx === -1) return null;
    _journal({ op: 'UPDATE', table, id, before: JSON.parse(JSON.stringify(s[table][idx])) });
    s[table][idx] = { ...s[table][idx], ...patch, updatedAt: now() };
    saveStore(s);
    _fireMutation('UPDATE', table, id, patch);
    return s[table][idx];
  },

  delete(table, id) {
    const s = getStore();
    const victim = (s[table] || []).find(r => r.id === id);
    if (!victim) return false;
    _binCapture(s, table, victim);
    _journal({ op: 'DELETE', table, id, before: JSON.parse(JSON.stringify(victim)) });
    s[table] = s[table].filter(r => r.id !== id);
    saveStore(s);
    _fireMutation('DELETE', table, id, victim);
    return true;
  },

  /* ── Undo (v3) ──────────────────────────────────────────────────────── */
  undoCount() { return _undo.stack.length; },

  /** Reverse the most recent mutation. Returns a description, or null. */
  undoLast() {
    const e = _undo.stack.pop();
    if (!e) return null;
    _undo.suspended = true;
    try {
      const s = getStore();
      if (e.op === 'INSERT') {
        s[e.table] = (s[e.table] || []).filter(r => r.id !== e.id);
        saveStore(s);
        _fireMutation('DELETE', e.table, e.id, null);
        return `Removed new record from ${e.table}`;
      }
      if (e.op === 'UPDATE') {
        const idx = (s[e.table] || []).findIndex(r => r.id === e.id);
        // Fields the change added: the server only drops them when they are sent as empty.
        if (idx !== -1) Object.keys(s[e.table][idx]).forEach(k => { if (!(k in e.before) && k !== 'serverVersion') e.before[k] = undefined; });
        if (idx !== -1) { s[e.table][idx] = e.before; saveStore(s); _fireMutation('UPDATE', e.table, e.id, e.before); }
        return `Reverted change in ${e.table}`;
      }
      if (e.op === 'DELETE') {
        if (!s[e.table]) s[e.table] = [];
        if (!s[e.table].some(r => r.id === e.id)) s[e.table].push(e.before);
        // Drop the matching recycle-bin entry so it isn't restorable twice.
        s.recycleBin = (s.recycleBin || []).filter(b => !(b.table === e.table && b.record && b.record.id === e.id));
        saveStore(s);
        _fireMutation('INSERT', e.table, e.id, e.before);
        return `Restored deleted record to ${e.table}`;
      }
      return null;
    } finally { _undo.suspended = false; }
  },

  /* ── Recycle bin API (v3) ───────────────────────────────────────────── */
  binAll() { return [...(getStore().recycleBin || [])].reverse(); },

  binRestore(binId) {
    const s = getStore();
    const entry = (s.recycleBin || []).find(b => b.id === binId);
    if (!entry) return false;
    if (!s[entry.table]) s[entry.table] = [];
    if (!s[entry.table].some(r => r.id === entry.record.id)) s[entry.table].push(entry.record);
    s.recycleBin = s.recycleBin.filter(b => b.id !== binId);
    saveStore(s);
    _fireMutation('INSERT', entry.table, entry.record.id, entry.record);
    return true;
  },

  binPurge(binId = null) {
    const s = getStore();
    s.recycleBin = binId ? (s.recycleBin || []).filter(b => b.id !== binId) : [];
    saveStore(s);
  },

  /* ── Storage stats (v3) ─────────────────────────────────────────────── */
  stats() {
    const s = getStore();
    const tables = DB._tableNames().map(t => ({
      table: t,
      count: s[t].length,
      bytes: (() => { try { return JSON.stringify(s[t]).length; } catch(e) { return 0; } })(),
    })).sort((a, b) => b.bytes - a.bytes);
    return {
      tables,
      totalRecords: tables.reduce((n, t) => n + t.count, 0),
      totalBytes:   tables.reduce((n, t) => n + t.bytes, 0),
    };
  },

  /** Force the debounced write to disk immediately (used before exports).
      Returns a promise on the IndexedDB backend; undefined on localStorage. */
  flush() { return _flushStore(); },

  /** v4: resolves once the store is loaded from the active backend. */
  ready() { return _readyPromise; },

  /** v4: which persistence backend is active — 'ls' or 'idb'. */
  backend() { return _backend; },

  /**
   * Re-insert a previously deleted record preserving its original id and
   * timestamps. Used by Undo.offer() toasts; no-op if an id collision occurs.
   */
  restore(table, record) {
    if (!record || !record.id) return null;
    const s = getStore();
    if (!s[table]) s[table] = [];
    if (s[table].some(r => r.id === record.id)) return null;
    s[table].push(record);
    saveStore(s);
    _fireMutation('INSERT', table, record.id, record);
    return record;
  },

  /* Audit trail helper */
  audit(actorId, entityType, entityId, action, prev, next) {
    DB.insert('auditTrail', {
      entityType, entityId, action, actorId,
      previousState: prev || null,
      newState: next || null,
      ipAddress: '127.0.0.1',
      occurredAt: now(),
    });
  },

  /* ── Admin data management helpers ─────────────────────────────────── */
  /** Return the raw store object (for export). */
  _getRaw() { _flushStore(); return getStore(); },

  /** Overwrite the entire store (for import). Caller reloads the page.
      v4: async-safe — returns a promise that resolves once the new store has
      been committed to the active backend (await it before location.reload). */
  _setRaw(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        !Array.isArray(data.users) || data.users.length === 0 || !Array.isArray(data.projects)) {
      throw new Error('Not a valid Transformer FSP database (missing users/projects tables)');
    }
    // On a live account only the records are replaced. The account stays, and a
    // queue exported by somebody else is not sent in this person's name.
    const current = loadStore(), owner = _ownerOf(current);
    if (owner) {
      const own = _ownerKey(owner) === _ownerKey(_ownerOf(data));
      data = { ...data, users: current.users, _owner: owner, actionQueue: own && data.actionQueue || [] };
      delete data._sync;
    }
    if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
    _activeOwner = _ownerKey(_ownerOf(data));
    if (_backend === 'ls') _lsSet(OWNER_KEY, _activeOwner);
    _undo.stack.length = 0;      // would undo changes to records that are gone
    _storeCache = data;
    _migrationsDone = false;     // re-run forward migrations on imported data
    _dirty = true;
    if (_backend === 'idb') {
      _dirty = false;
      return _persistToIDBResult(JSON.stringify(data), true).then(() => undefined);
    }
    return Promise.resolve(_flushStore());
  },

  /** v4: wipe the active store from every backend (factory reset).
      Resolves when both localStorage and IndexedDB copies are gone. Work that
      other accounts have parked on this device is not touched. */
  async _wipe() {
    const mine = PARK_PREFIX + _activeOwner;
    if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
    _dirty = false;
    await _idbWriteChain;        // a write still under way would bring it back
    _storeCache = null;
    _migrationsDone = false;
    _undo.stack.length = 0;
    _generation++;
    [DB_KEY, BACKEND_KEY, OWNER_KEY, SIDE_OWNER_KEY, ...SIDE_KEYS].forEach(_lsRemove);
    _backend = 'ls';
    try {
      await _PrimaryIDB.run('readwrite', kv => {
        kv.delete(DB_KEY);
        kv.delete(OWNER_KEY);
        if (mine !== PARK_PREFIX + PRE_LIVE) kv.delete(mine);   // leftover copy of the same store
      });
    } catch(e) {}
  },

  /**
   * Clear only transactional tables, keeping users, projects & transformers.
   * @param {string[]} tableNames — array of table names to wipe
   */
  _clearTables(tableNames) {
    const s = getStore();
    tableNames.forEach(t => { if (t in s) s[t] = []; });
    saveStore(s);
  },

  /**
   * Make the signed-in live account's own store the active one, parking whatever
   * store was active before. Resolves with the local user row; rejects, with
   * everything as it was, when the previous store could not be parked.
   */
  async _useLiveUser(user) {
    if (!user?.id) throw new Error('Sign-in returned no account.');
    await _readyPromise;
    _switching++;
    try { return await _withSwitchLock(() => _activateAccount(user)); }
    finally { _switching--; }
  },

  /** Hold all sync traffic while a sign-in is under way. Call the returned function to release it. */
  _holdSync() {
    let held = true;
    _switching++;
    return () => { if (held) { held = false; _switching--; } };
  },

  /** Remember which account the server cookie belongs to (null after sign-out). */
  _setServerAccount(user) {
    if (user) _lsSet(SERVER_KEY, _ownerKey(_liveOwner(user))); else _lsRemove(SERVER_KEY);
  },

  /**
   * Guard for anything that talks to the server and awaits. Take a token before
   * the first await and pass it to assertAccount() after each one; it throws an
   * error with code ACCOUNT_CHANGED once the active store or the server session
   * is no longer the same person's.
   */
  accountToken() { getStore(); return _generation; },
  accountReady(token = _generation) {
    const server = _lsGet(SERVER_KEY);
    return !_switching && token === _generation && (!server || server === _ownerKey(_ownerOf(getStore())));
  },
  assertAccount(token) {
    if (!DB.accountReady(token)) throw Object.assign(new Error('The signed-in account changed'), { code: 'ACCOUNT_CHANGED' });
  },

  /** Sync bookkeeping (for example a pull cursor) that must travel with the store. */
  syncState(key)          { return getStore()._sync?.[key] ?? null; },
  setSyncState(key, value) { const s = getStore(); s._sync = { ...s._sync, [key]: value }; saveStore(s); },

  /** Random id of this browser, part of the server's idempotency key. */
  deviceId() { return _deviceId(); },

  /** Apply an acknowledged server row without creating an outgoing mutation. */
  _applyServerRecord(table, record, version) {
    if (!record?.id || !Array.isArray(getStore()[table])) return false;
    const s = getStore();
    const idx = s[table].findIndex(row => row.id === record.id);
    // Server concurrency metadata must not overwrite a document's business
    // revision (also called `version` in the field specification).
    const next = { ...(idx < 0 ? {} : s[table][idx]), ...record, serverVersion: version };
    if (idx < 0) s[table].push(next); else s[table][idx] = next;
    saveStore(s);
    return true;
  },

  /** Apply a server tombstone without enqueueing a second delete operation. */
  _applyServerDelete(table, id, version) {
    if (!id || !Array.isArray(getStore()[table])) return false;
    const s = getStore();
    const idx = s[table].findIndex(row => row.id === id);
    if (idx < 0) return false;
    s[table].splice(idx, 1);
    saveStore(s);
    return true;
  },

  /** Return list of all table names in the store. */
  _tableNames() { return Object.entries(getStore()).filter(([, rows]) => Array.isArray(rows)).map(([t]) => t); },
};

/* ── Domain helpers ───────────────────────────────────────────────────── */
const Projects = {
  all()          { return DB.all('projects').sort((a,b) => b.createdAt.localeCompare(a.createdAt)); },
  find(id)       { return DB.find('projects', id); },
  create(data, actorId) {
    const p = DB.insert('projects', { ...data, status: data.status || 'DRAFT' });
    DB.audit(actorId, 'Project', p.id, 'CREATE', null, p);
    return p;
  },
  update(id, patch, actorId) {
    const prev = DB.find('projects', id);
    const p = DB.update('projects', id, patch);
    DB.audit(actorId, 'Project', id, 'UPDATE', prev, p);
    return p;
  },
  delete(id, actorId) {
    const prev = DB.find('projects', id);
    DB.audit(actorId, 'Project', id, 'DELETE', prev, null);
    return DB.delete('projects', id);
  },
};

const Transformers = {
  all()                { return DB.all('transformers'); },
  find(id)             { return DB.find('transformers', id); },
  byProject(projectId) { return DB.filter('transformers', t => t.projectId === projectId); },
  create(data, actorId) {
    const t = DB.insert('transformers', { ...data, status: data.status || 'IN_TRANSIT' });
    DB.audit(actorId, 'Transformer', t.id, 'CREATE', null, t);
    return t;
  },
  update(id, patch, actorId) {
    const prev = DB.find('transformers', id);
    const t = DB.update('transformers', id, patch);
    DB.audit(actorId, 'Transformer', id, 'UPDATE', prev, t);
    return t;
  },
  delete(id, actorId) {
    const prev = DB.find('transformers', id);
    DB.audit(actorId, 'Transformer', id, 'DELETE', prev, null);
    return DB.delete('transformers', id);
  },
};

const WorkOrders = {
  all()                    { return DB.all('workOrders'); },
  find(id)                 { return DB.find('workOrders', id); },
  byTransformer(tId)       { return DB.filter('workOrders', w => w.transformerId === tId); },
  create(data, actorId) {
    const wo = DB.insert('workOrders', { ...data, status: data.status || 'DRAFT' });
    DB.audit(actorId, 'WorkOrder', wo.id, 'CREATE', null, wo);
    return wo;
  },
  update(id, patch, actorId) {
    const prev = DB.find('workOrders', id);
    const wo = DB.update('workOrders', id, patch);
    DB.audit(actorId, 'WorkOrder', id, 'UPDATE', prev, wo);
    return wo;
  },
  delete(id, actorId) {
    const prev = DB.find('workOrders', id);
    DB.audit(actorId, 'WorkOrder', id, 'DELETE', prev, null);
    return DB.delete('workOrders', id);
  },
};

const CommissioningSteps = {
  all()              { return DB.all('commissioningSteps'); },
  find(id)           { return DB.find('commissioningSteps', id); },
  byWorkOrder(woId)  { return DB.filter('commissioningSteps', s => s.workOrderId === woId)
                              .sort((a,b) => a.sequence - b.sequence); },
  create(data, actorId) {
    const s = DB.insert('commissioningSteps', { ...data, status: data.status || 'PENDING' });
    DB.audit(actorId, 'CommissioningStep', s.id, 'CREATE', null, s);
    return s;
  },
  update(id, patch, actorId) {
    const prev = DB.find('commissioningSteps', id);
    const s = DB.update('commissioningSteps', id, patch);
    DB.audit(actorId, 'CommissioningStep', id, 'UPDATE', prev, s);
    return s;
  },
};

const TestRecords = {
  all()          { return DB.all('testRecords'); },
  find(id)       { return DB.find('testRecords', id); },
  byStep(stepId) { return DB.filter('testRecords', r => r.stepId === stepId)
                          .sort((a,b) => b.conductedAt.localeCompare(a.conductedAt)); },
  create(data, actorId) {
    const r = DB.insert('testRecords', data);
    DB.audit(actorId, 'TestRecord', r.id, 'CREATE', null, r);
    return r;
  },
};

const ChecklistItems = {
  byStep(stepId) { return DB.filter('checklistItems', c => c.stepId === stepId); },
  update(id, patch, actorId) {
    const prev = DB.find('checklistItems', id);
    const c = DB.update('checklistItems', id, patch);
    DB.audit(actorId, 'ChecklistItem', id, 'UPDATE', prev, c);
    return c;
  },
};

function _scrubUser(u) {
  return u && u.passwordHash !== undefined ? { ...u, passwordHash: '[redacted]' } : u;
}

const Users = {
  all()        { return DB.all('users'); },
  find(id)     { return DB.find('users', id); },
  byEmail(e)   { return DB.filter('users', u => u.email === e)[0] || null; },
  create(data, actorId) {
    const u = DB.insert('users', { ...data, isActive: true });
    if (actorId) DB.audit(actorId, 'User', u.id, 'CREATE', null, _scrubUser(u));
    return u;
  },
  update(id, patch, actorId) {
    const prev = DB.find('users', id);
    const u = DB.update('users', id, patch);
    if (actorId) DB.audit(actorId, 'User', id, 'UPDATE', _scrubUser(prev), _scrubUser(u));
    return u;
  },
  delete(id, actorId) {
    const prev = DB.find('users', id);
    if (actorId) DB.audit(actorId, 'User', id, 'DELETE', _scrubUser(prev), null);
    return DB.delete('users', id);
  },
};

const AuditTrail = {
  all()   { return DB.all('auditTrail').sort((a,b) => b.occurredAt.localeCompare(a.occurredAt)); },
  byEntity(type, id) {
    return DB.filter('auditTrail', r => r.entityType === type && r.entityId === id)
             .sort((a,b) => b.occurredAt.localeCompare(a.occurredAt));
  },
};

const DGAReadings = {
  all()              { return DB.all('dgaReadings'); },
  byTransformer(tId) { return DB.filter('dgaReadings', r => r.transformerId === tId)
                               .sort((a,b) => b.sampledAt.localeCompare(a.sampledAt)); },
  create(data, actorId) {
    const r = DB.insert('dgaReadings', data);
    DB.audit(actorId, 'DGAReading', r.id, 'CREATE', null, r);
    return r;
  },
};

const PermitsToWork = {
  all()          { return DB.all('permitsToWork'); },
  find(id)       { return DB.find('permitsToWork', id); },
  byWorkOrder(woId) { return DB.filter('permitsToWork', p => p.workOrderId === woId); },
  create(data, actorId) {
    const p = DB.insert('permitsToWork', { ...data, status: data.status || 'DRAFT' });
    DB.audit(actorId, 'PermitToWork', p.id, 'CREATE', null, p);
    return p;
  },
  update(id, patch, actorId) {
    const prev = DB.find('permitsToWork', id);
    const p = DB.update('permitsToWork', id, patch);
    DB.audit(actorId, 'PermitToWork', id, 'UPDATE', prev, p);
    return p;
  },
};

/* ── Activity Sequence Validation Engine ─────────────────────────────────
 *
 * Defines prerequisites between pre-commissioning test types and checks
 * whether a given test can be performed on a transformer.
 *
 * Each rule has:
 *   testType  — the test being attempted
 *   requires  — array of test types that must already be PASS/MARGINAL
 *   soft      — if true, emit a warning but do not block; if false, block
 *
 * Usage:
 *   const { blocked, missing, warnings } = SequenceValidator.check(txId, 'CONDENSER_BUSHING');
 * ─────────────────────────────────────────────────────────────────────── */
const SequenceValidator = {

  RULES: [
    /* Insulation baseline must precede advanced insulation tests */
    { testType: 'TAN_DELTA_WINDING',     requires: ['IR_PI_WINDING'],               soft: false },
    { testType: 'TAN_DELTA_BUSHING',     requires: ['IR_PI_WINDING'],               soft: false },

    /* Pre-erection bushing procedure chain */
    { testType: 'CONDENSER_BUSHING',     requires: ['BUSHING_PRE_ERECT'],           soft: false },
    { testType: 'BUSHING_CAP_TANDELTA',  requires: ['BUSHING_PRE_ERECT'],           soft: false },

    /* CT procedure chain */
    { testType: 'CT_TEST_FORMAT',        requires: ['PRE_ERECTION_CT_BUSHING'],     soft: true  },
    { testType: 'CT_PHASE_INJECTION',    requires: ['CT_TEST_FORMAT'],              soft: true  },
    { testType: 'CT_FULL_PROCEDURE',     requires: ['CT_TEST_FORMAT'],              soft: true  },

    /* Oil sampling should precede accessories inspection */
    { testType: 'PRE_ERECT_ACCESSORIES', requires: ['OIL_PREFILT_SAMPLING'],        soft: true  },

    /* SFRA baseline should exist before ratio/impedance tests */
    { testType: 'TURN_RATIO',            requires: ['IR_PI_WINDING'],              soft: true  },
    { testType: 'SHORT_CIRCUIT_IMP',     requires: ['WINDING_RESISTANCE'],         soft: true  },
  ],

  /* Human-readable labels for test types (used in warning messages) */
  _LABELS: {
    IR_PI_WINDING:          'IR & PI — Winding (5 kV)',
    TAN_DELTA_WINDING:      'Tan Delta — Winding',
    TAN_DELTA_BUSHING:      'Tan Delta — Bushing',
    WINDING_RESISTANCE:     'Winding Resistance',
    BUSHING_PRE_ERECT:      'Bushing Pre-Erection Test',
    PRE_ERECTION_CT_BUSHING:'Pre-Erection CT & Bushing',
    CT_TEST_FORMAT:         "CT's Test Format",
    OIL_PREFILT_SAMPLING:   'Oil Pre-Filtration Sampling',
  },

  /**
   * Check whether a test type can proceed for a given transformer.
   *
   * @param {string} transformerId
   * @param {string} testType
   * @returns {{ blocked: boolean, missing: string[], warnings: string[] }}
   *
   * `blocked`  — hard block (mandatory prerequisite missing)
   * `missing`  — labels of missing prerequisite tests
   * `warnings` — labels of soft-prerequisite tests not yet completed
   */
  check(transformerId, testType) {
    const rule = SequenceValidator.RULES.find(r => r.testType === testType);
    if (!rule || !rule.requires.length) return { blocked: false, missing: [], warnings: [] };

    const passedTypes = new Set(
      DB.filter('preCommTests', t =>
        t.transformerId === transformerId &&
        (t.overallResult === 'PASS' || t.overallResult === 'MARGINAL')
      ).map(t => t.testType)
    );

    const notDone = rule.requires.filter(req => !passedTypes.has(req));
    if (!notDone.length) return { blocked: false, missing: [], warnings: [] };

    const labels = notDone.map(t => SequenceValidator._LABELS[t] || t);
    if (rule.soft) {
      return { blocked: false, missing: [], warnings: labels };
    }
    return { blocked: true, missing: labels, warnings: [] };
  },

  /**
   * Returns a textual summary of all completed tests on a transformer,
   * grouped by whether they were PASS, MARGINAL, or FAIL.
   */
  summary(transformerId) {
    const tests = DB.filter('preCommTests', t => t.transformerId === transformerId);
    return {
      passed:   tests.filter(t => t.overallResult === 'PASS').map(t => t.testType),
      marginal: tests.filter(t => t.overallResult === 'MARGINAL').map(t => t.testType),
      failed:   tests.filter(t => t.overallResult === 'FAIL').map(t => t.testType),
    };
  },
};

/* ── Calibration Validator ───────────────────────────────────────────────
 *
 * Validates instrument calibration dates against today.
 * Returns status and days remaining.
 *
 * Usage:
 *   const { status, daysLeft } = CalibrationValidator.check('2026-03-15');
 * ─────────────────────────────────────────────────────────────────────── */
const CalibrationValidator = {
  WARN_DAYS: 30,          // alert window before expiry

  /**
   * @param {string} calDateStr  — ISO date string "YYYY-MM-DD"
   * @returns {{ status: 'VALID'|'DUE_SOON'|'EXPIRED'|'UNKNOWN', daysLeft: number|null }}
   */
  check(calDateStr) {
    if (!calDateStr) return { status: 'UNKNOWN', daysLeft: null };
    const due  = new Date(calDateStr);
    if (isNaN(due.getTime())) return { status: 'UNKNOWN', daysLeft: null };
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    due.setHours(0, 0, 0, 0);
    const daysLeft = Math.ceil((due - today) / 86400000);
    if (daysLeft < 0) return { status: 'EXPIRED',  daysLeft };
    if (daysLeft <= CalibrationValidator.WARN_DAYS) return { status: 'DUE_SOON', daysLeft };
    return { status: 'VALID', daysLeft };
  },
};

/* ── Status helpers ────────────────────────────────────────────────────── */
const STATUS_META = {
  // ProjectStatus
  DRAFT:           { label:'Draft',           cls:'badge-gray' },
  ACTIVE:          { label:'Active',           cls:'badge-blue' },
  ON_HOLD:         { label:'On Hold',          cls:'badge-yellow' },
  COMPLETED:       { label:'Completed',        cls:'badge-green' },
  ARCHIVED:        { label:'Archived',         cls:'badge-gray' },
  // TransformerStatus
  IN_TRANSIT:      { label:'In Transit',       cls:'badge-yellow' },
  RECEIVED:        { label:'Received',         cls:'badge-cyan' },
  ERECTION:        { label:'Installation',      cls:'badge-orange' },
  PRE_COMMISSIONING:{ label:'Pre-Commission',  cls:'badge-purple' },
  COMMISSIONING:   { label:'Commissioning',    cls:'badge-blue' },
  ENERGIZED:       { label:'Energized',        cls:'badge-green' },
  HANDED_OVER:     { label:'Handed Over',      cls:'badge-gray' },
  // WorkOrderStatus
  ASSIGNED:        { label:'Assigned',         cls:'badge-cyan' },
  IN_PROGRESS:     { label:'In Progress',      cls:'badge-blue' },
  PENDING_APPROVAL:{ label:'Pending Approval', cls:'badge-yellow' },
  APPROVED:        { label:'Approved',         cls:'badge-green' },
  REJECTED:        { label:'Rejected',         cls:'badge-red' },
  CLOSED:          { label:'Closed',           cls:'badge-gray' },
  // StepStatus
  PENDING:         { label:'Pending',          cls:'badge-gray' },
  PASSED:          { label:'Passed',           cls:'badge-green' },
  FAILED:          { label:'Failed',           cls:'badge-red' },
  WAIVED:          { label:'Waived',           cls:'badge-yellow' },
  BLOCKED_BY_ENV:  { label:'Env. Blocked',     cls:'badge-orange' },
  // TestResult
  PASS:            { label:'Pass',             cls:'badge-green' },
  FAIL:            { label:'Fail',             cls:'badge-red' },
  MARGINAL:        { label:'Marginal',         cls:'badge-yellow' },
  // PTWStatus
  ISSUED:          { label:'Issued',           cls:'badge-cyan' },
  SUSPENDED:       { label:'Suspended',        cls:'badge-yellow' },
  // WorkOrder types
  ERECTION_TYPE:   { label:'Installation',      cls:'badge-orange' },
  PRE_COMMISSIONING_TYPE: { label:'Pre-Comm',  cls:'badge-purple' },
  COMMISSIONING_TYPE:     { label:'Commissioning', cls:'badge-blue' },
  TESTING:         { label:'Testing',          cls:'badge-cyan' },
  MAINTENANCE:     { label:'Maintenance',      cls:'badge-yellow' },
  REPAIR:          { label:'Repair',           cls:'badge-red' },
  INSPECTION:      { label:'Inspection',       cls:'badge-teal' },
  // Project
  PLANNING:        { label:'Planning',         cls:'badge-purple' },
  SUSPENDED_PROJ:  { label:'Suspended',        cls:'badge-yellow' },
  // General
  OPEN:            { label:'Open',             cls:'badge-blue' },
  RESOLVED:        { label:'Resolved',         cls:'badge-green' },
  OVERDUE:         { label:'Overdue',          cls:'badge-red' },
  SCHEDULED:       { label:'Scheduled',        cls:'badge-cyan' },
  CANCELLED:       { label:'Cancelled',        cls:'badge-gray' },
  NOT_STARTED:     { label:'Not Started',      cls:'badge-gray' },
  HIGH:            { label:'High',             cls:'badge-red' },
  MEDIUM:          { label:'Medium',           cls:'badge-yellow' },
  LOW:             { label:'Low',              cls:'badge-green' },
  CRITICAL:        { label:'Critical',         cls:'badge-red' },
};

function badge(status) {
  const m = STATUS_META[status] || { label: status, cls: 'badge-gray' };
  return `<span class="badge ${m.cls}">${m.label}</span>`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' });
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
}

function roleLabel(role) {
  const map = {
    MANUFACTURER_ENGINEER: 'Mfr. Engineer',
    QA_INSPECTOR:          'QA Inspector',
    CUSTOMER_REP:          'Customer Rep',
    THIRD_PARTY_INSPECTOR: '3rd Party Inspector',
    SERVICE_MANAGER:       'Service Manager',
    PLANT_HEAD:            'Plant Head',
    HQ_MANAGER:            'Service Manager',   // legacy alias – kept for old records
    SAFETY_OFFICER:        'Safety Officer',
    ADMIN:                 'Admin',
    VIEWER:                'Viewer',
  };
  return map[role] || role;
}

/* ── Backup engine (v3) ───────────────────────────────────────────────── */
/*
 * Snapshots of the entire store are kept in IndexedDB ('tfsp_backups'),
 * which has far more headroom than localStorage. One automatic snapshot is
 * taken per calendar day on app start; manual snapshots can be created from
 * the Data & Backup view. The newest MAX_SNAPSHOTS are retained.
 */
const Backup = (() => {
  const IDB_NAME = 'tfsp_backups';
  const STORE    = 'snapshots';
  const MAX_SNAPSHOTS = 10;
  const AUTO_KEY = 'tfsp_last_auto_backup';

  function _open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  }

  function _tx(db, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      const out = fn(store);
      tx.oncomplete = () => resolve(out && out.result !== undefined ? out.result : undefined);
      tx.onerror    = () => reject(tx.error);
    });
  }

  /* Snapshots hold a whole store, so each account sees and prunes only its own.
     Older ones carry no owner; it is read from their content. */
  function _ownerOfSnapshot(rec) {
    if (rec.owner) return rec.owner;
    try { return _ownerKey(_ownerOf(JSON.parse(rec.data))); } catch (e) { return PRE_LIVE; }
  }
  const _own = rec => _ownerOfSnapshot(rec) === _ownerKey(_ownerOf(getStore()));
  const _visible = rec => _own(rec) || _ownerOfSnapshot(rec) === PRE_LIVE;

  async function snapshot(label = 'Manual snapshot', auto = false) {
    _flushStore();
    const data = JSON.stringify(getStore());
    const rec = {
      id: uid(), label, auto,
      owner: _ownerKey(_ownerOf(getStore())),
      at: now(),
      bytes: data.length,
      records: DB.stats().totalRecords,
      data,
    };
    const db = await _open();
    await _tx(db, 'readwrite', s => s.put(rec));
    await _prune(db);
    db.close();
    return { id: rec.id, label: rec.label, at: rec.at, bytes: rec.bytes, records: rec.records, auto };
  }

  async function _prune(db) {
    const all = await _tx(db, 'readonly', s => s.getAll());
    const list = (all || []).filter(_own).sort((a, b) => b.at.localeCompare(a.at));
    if (list.length <= MAX_SNAPSHOTS) return;
    for (const old of list.slice(MAX_SNAPSHOTS)) {
      await _tx(db, 'readwrite', s => s.delete(old.id));
    }
  }

  async function list() {
    const db = await _open();
    const all = await _tx(db, 'readonly', s => s.getAll());
    db.close();
    return (all || [])
      .filter(_visible)
      .sort((a, b) => b.at.localeCompare(a.at))
      .map(rec => ({ id: rec.id, label: _own(rec) ? rec.label : `${rec.label} (before live sign-in)`,
        at: rec.at, bytes: rec.bytes, records: rec.records, auto: rec.auto }));
  }

  async function get(id) {
    const db = await _open();
    const rec = await _tx(db, 'readonly', s => s.get(id));
    db.close();
    return rec && _visible(rec) ? rec : null;
  }

  /** Remove this account's snapshots; other accounts keep theirs. */
  async function removeOwn() {
    const db = await _open();
    for (const rec of (await _tx(db, 'readonly', s => s.getAll()) || []).filter(_own)) {
      await _tx(db, 'readwrite', s => s.delete(rec.id));
    }
    db.close();
  }

  async function remove(id) {
    const db = await _open();
    await _tx(db, 'readwrite', s => s.delete(id));
    db.close();
  }

  /** Replace the live store with a snapshot's contents, then reload. */
  async function restore(id) {
    const rec = await get(id);
    if (!rec) throw new Error('Snapshot not found');
    if (!_own(rec)) throw new Error('This snapshot is from before live sign-in. Download it, or import the earlier records in the Admin Panel under Data Management.');
    await DB._setRaw(JSON.parse(rec.data));   // v4: wait for backend commit before reload
    location.reload();
  }

  /** Once-per-day automatic snapshot, called on app start. */
  async function autoDaily() {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const done = `${today}|${_ownerKey(_ownerOf(getStore()))}`;
      if (localStorage.getItem(AUTO_KEY) === done) return;
      await snapshot(`Auto backup ${today}`, true);
      localStorage.setItem(AUTO_KEY, done);
    } catch (e) { console.warn('TFSP: auto-backup failed', e); }
  }

  return { snapshot, list, get, remove, removeOwn, restore, autoDaily, MAX_SNAPSHOTS };
})();

// Kick off the daily auto-backup shortly after load (idle, non-blocking).
setTimeout(() => { Backup.autoDaily(); }, 4000);
