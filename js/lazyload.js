/**
 * lazyload.js — v4 on-demand view module loader
 *
 * v3 and earlier loaded all ~85 view scripts eagerly in index.html (~2 MB of
 * JS parsed before first paint). v4 loads only the core at boot; view modules
 * are injected per-route when first navigated to, and the remainder is
 * preloaded in the background after the first render so cross-view calls and
 * offline behaviour are unchanged within a couple of seconds of boot.
 *
 * Notes:
 *  - Top-level `const ViewX = …` in classic scripts creates a global lexical
 *    binding, NOT a window property — so "is it loaded" is tracked here in a
 *    Set rather than probed via window[name].
 *  - DEPS captures render-time cross-view references (statically extracted);
 *    cycles (commissioning↔workorders↔testrecords, settings↔reports) are
 *    handled by the visited-set walk.
 */

const LazyViews = (() => {
  /* View global → file base name under js/views/ */
  const FILE_OF = {
    ViewAdminPanel:'adminpanel', ViewAlarmManager:'alarmmanager', ViewAttendance:'attendance',
    ViewAudit:'audit', ViewBushingTest:'bushingtest', ViewCableTests:'cabletests',
    ViewCalibration:'calibration', ViewChargingClearance:'chargingclearance',
    ViewCommissioning:'commissioning', ViewCommissioningChecklist:'commissioningchecklist',
    ViewComplaints:'complaints', ViewContacts:'contacts', ViewCostTracker:'costtracker',
    ViewDailyReport:'dailyreport', ViewDashboard:'dashboard', ViewDataTools:'datatools',
    ViewDefects:'defects', ViewDeviation:'deviation', ViewDGA:'dga',
    ViewDielectricTest:'dielectrictest', ViewDispatchData:'dispatchdata', ViewDocuments:'documents',
    ViewEfficiencyCalc:'efficiencycalc', ViewEnergyMeter:'energymeter', ViewEnvGates:'envgates',
    ViewEquipment:'equipment', ViewErectionDeviceChecks:'erectiondevicechecks',
    ViewErectionLog:'erectionlog', ViewFailureAnalysis:'failureanalysis',
    ViewFoundationCheck:'foundationcheck', ViewHandoverReport:'handoverreport',
    ViewHealthIndex:'healthindex', ViewHotWork:'hotwork', ViewIncidents:'incidents',
    ViewInsulationAging:'insulationaging', ViewLoadingGuide:'loadingguide',
    ViewLoadProfile:'loadprofile', ViewLOTO:'loto', ViewMaterials:'materials',
    ViewMilestones:'milestones', ViewNoiseVib:'noisevib', ViewOilLog:'oillog',
    ViewOilQuality:'oilquality', ViewOilTreatment:'oiltreatment', ViewPDTest:'pdtest',
    ViewPerformanceReport:'performancereport', ViewPhotoLog:'photolog',
    ViewPostCharging:'postcharging', ViewPostCommissioningLog:'postcommissioninglog',
    ViewPreCommTests:'precommtests', ViewProcurement:'procurement', ViewProjects:'projects',
    ViewProtectionSettings:'protectionsettings', ViewPTW:'ptw', ViewPunchList:'punchlist',
    ViewQRManager:'qrmanager', ViewReceiptInspection:'receiptinspection',
    ViewRelayTest:'relaytest', ViewReports:'reports', ViewRiskAssessment:'riskassessment',
    ViewSchedule:'schedule', ViewSettings:'settings', ViewShiftHandover:'shifthandover',
    ViewShortCircuit:'shortcircuit', ViewSignatures:'signatures', ViewSpareParts:'spareparts',
    ViewSubstation:'substation', ViewTandPInventory:'tandinventory', ViewTankCheck:'tankcheck',
    ViewTapChanger:'tapchanger', ViewTemplates:'templates', ViewTestRecords:'testrecords',
    ViewThermal:'thermal', ViewToolboxTalk:'toolboxtalk', ViewTPChecks:'tpchecks',
    ViewTraining:'training', ViewTransformers:'transformers',
    ViewTransportationLog:'transportationlog', ViewUsers:'users',
    ViewVacuumProcessing:'vacuumprocessing', ViewVisitors:'visitors', ViewWarranty:'warranty',
    ViewWeatherLog:'weatherlog', ViewWorkCertificate:'workcertificate', ViewWorkOrders:'workorders',
    /* Eager (loaded in index.html) — mapped so handler scans resolve them as already-present */
    ViewSync:'sync', Notifications:'notifications', ViewNotifications:'notifications',
    GlobalSearch:'search',
  };

  /* Render-time cross-view dependencies (file base → file bases it calls into) */
  const DEPS = {
    commissioning: ['testrecords', 'workorders'],
    complaints:    ['workorders'],
    reports:       ['settings'],
    settings:      ['reports'],
    substation:    ['transformers'],
    testrecords:   ['commissioning'],
    transformers:  ['workorders'],
    workorders:    ['commissioning'],
  };

  /* Everything the app can lazily load */
  const MANIFEST = [...new Set(Object.values(FILE_OF))];

  const ASSET_V = '48';  // bump with each release — busts browser/SW caches
  const _loaded   = new Set(['sync', 'notifications', 'search']); // eager in index.html
  const _inflight = new Map();   // file base → Promise

  function _inject(file) {
    if (_loaded.has(file)) return Promise.resolve();
    if (_inflight.has(file)) return _inflight.get(file);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'js/views/' + file + '.js?v=' + ASSET_V;
      s.onload  = () => { _loaded.add(file); resolve(); };
      s.onerror = () => { _inflight.delete(file); s.remove(); reject(new Error('Failed to load view: ' + file)); };
      document.head.appendChild(s);
    });
    _inflight.set(file, p);
    return p;
  }

  /** Expand a set of files with their transitive deps, minus what's loaded. */
  function _closure(files) {
    const out = new Set();
    const visit = f => {
      if (_loaded.has(f) || out.has(f)) return;
      out.add(f);
      (DEPS[f] || []).forEach(visit);
    };
    files.forEach(visit);
    return [...out];
  }

  /** Files a route handler needs that aren't loaded yet (scans its source). */
  function missingForHandler(fn) {
    const globals = fn.toString().match(/\b(?:View[A-Z]\w*|GlobalSearch|Notifications)\b/g) || [];
    const files = globals.map(g => FILE_OF[g]).filter(Boolean);
    return _closure(files);
  }

  /** Load the given file bases (plus deps) in parallel. */
  function load(files) {
    return Promise.all(_closure(files).map(_inject));
  }

  /** Background-load every remaining view in small chunks (post-boot). */
  async function preloadAll() {
    const rest = MANIFEST.filter(f => !_loaded.has(f));
    for (let i = 0; i < rest.length; i += 8) {
      await Promise.allSettled(rest.slice(i, i + 8).map(_inject));
      await new Promise(r => setTimeout(r, 40));  // yield so the UI stays responsive
    }
  }

  function isLoaded(file) { return _loaded.has(file); }
  function stats() { return { loaded: _loaded.size, total: MANIFEST.length }; }

  return { missingForHandler, load, preloadAll, isLoaded, stats, MANIFEST };
})();
