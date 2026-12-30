/**
 * app.js — Main application bootstrap for Transformer FSP
 */

/* ── Toast ────────────────────────────────────────────────────────────── */
function toast(msg, type = 'default', duration = 3200) {
  const tc = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const icons = { success: '✓', error: '✕', danger: '✕', warning: '⚠', default: '●' };
  const icon = document.createElement('em');
  icon.className = 'toast-icon-pill';
  icon.textContent = icons[type] || '●';
  const text = document.createElement('span');
  text.style.flex = '1';
  text.textContent = String(msg ?? '');
  const close = document.createElement('button');
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '✕';
  close.style.cssText = "background:none;border:none;cursor:pointer;opacity:.4;font-size:.875rem;padding:0;color:inherit;flex-shrink:0;transition:opacity .15s";
  close.addEventListener('mouseenter', () => { close.style.opacity = '.8'; });
  close.addEventListener('mouseleave', () => { close.style.opacity = '.4'; });
  close.addEventListener('click', () => el.remove());
  el.append(icon, text, close);
  el.style.cursor = 'default';
  tc.appendChild(el);
  const timer = setTimeout(() => {
    el.style.animation = 'toastOut .28s ease forwards';
    setTimeout(() => el.remove(), 280);
  }, duration);
  el.addEventListener('click', () => { clearTimeout(timer); el.remove(); });
}

/* ── Modal ────────────────────────────────────────────────────────────── */
const Modal = globalThis.Modal = {
  /** Set true by any input event inside the modal body (see wiring below). */
  _dirty: false,

  open(title, bodyHtml, size = '') {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = bodyHtml;
    document.getElementById('modal-overlay').classList.remove('hidden');
    const box = document.getElementById('modal-box');
    box.classList.remove('modal-lg', 'modal-xl');
    if (size === 'lg' || size === 'xl') box.classList.add('modal-lg');
    if (size === 'xl') box.classList.add('modal-xl');
    Modal._dirty = false;
    // Remember what opened the dialog so focus can be handed back on close.
    Modal._returnTo = document.activeElement;
    // Background is inert while the dialog is up — otherwise Tab walks the
    // 85-item sidebar behind the overlay.
    document.getElementById('app-shell')?.setAttribute('aria-hidden', 'true');
    // UX: focus the first editable field so keyboard entry can start immediately
    setTimeout(() => {
      // Somebody quick is already typing: moving the focus now would put the rest
      // of their text into another field.
      if (document.getElementById('modal-body').contains(document.activeElement)) return;
      const el = document.querySelector(
        '#modal-body input:not([type="hidden"]):not([disabled]):not([readonly]), #modal-body select:not([disabled]), #modal-body textarea:not([disabled])');
      // confirmDanger() renders no input at all — focus the box itself so focus
      // never stays behind the overlay.
      if (el) { try { el.focus({ preventScroll: false }); } catch (e) {} }
      else { try { document.getElementById('modal-box').focus(); } catch (e) {} }
    }, 90);
  },
  close() {
    Modal._dirty = false;
    document.getElementById('modal-overlay').classList.add('hidden');
    document.getElementById('app-shell')?.removeAttribute('aria-hidden');
    const back = Modal._returnTo;
    Modal._returnTo = null;
    if (back && document.contains(back)) { try { back.focus(); } catch (e) {} }
  },
  /** Keep Tab inside the dialog while it is open. */
  _trapFocus(e) {
    if (e.key !== 'Tab') return;
    const box = document.getElementById('modal-box');
    if (!box || document.getElementById('modal-overlay').classList.contains('hidden')) return;
    const f = [...box.querySelectorAll(
      'a[href],button:not([disabled]),input:not([type="hidden"]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
    )].filter(el => el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  },
  /** Close triggered by Esc / backdrop / ✕ — guards against losing unsaved form input.
      Programmatic Modal.close() (e.g. after a successful save) is never guarded. */
  requestClose() {
    if (Modal._dirty && document.querySelector('#modal-body .form-group')) {
      if (!window.confirm('Discard unsaved changes in this form?')) return;
    }
    Modal.close();
  },
  setBody(html) { document.getElementById('modal-body').innerHTML = html; },
  /** Pending callback for confirmDanger */
  _cb: null,
  _runCb() { const cb = Modal._cb; Modal._cb = null; Modal.close(); cb && cb(); },
  /**
   * Show a styled danger-confirmation dialog.
   * @param {string}   title        — Modal header text
   * @param {string}   message      — Body message (HTML-safe plain text)
   * @param {Function} onConfirm    — Callback executed on confirmation
   * @param {string}   [confirmLabel='Delete'] — Confirm button label
   */
  confirmDanger(title, message, onConfirm, confirmLabel = 'Delete') {
    Modal._cb = onConfirm;
    Modal.open(title, `
      <p class="csp-style-96772088ef">${esc(message)}</p>
      <div class="csp-style-1bbabd1ac3">
        <button class="btn btn-ghost" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
        <button class="btn btn-danger" data-csp-onclick="${sealDelegatedAction`Modal._runCb()`}">${esc(confirmLabel)}</button>
      </div>
    `);
  },
};

/* ── Double-submit guard ──────────────────────────────────────────────────
   105 save handlers across the views are plain inline onclick calls with no
   protection; a double tap on a slow tablet writes the record twice. Guarding
   each one individually would mean touching 61 files, so intercept at the
   dialog instead: the first click is allowed through, and the button is locked
   until the dialog closes (success) or the window lapses (validation failed,
   dialog still open). Capture phase runs before the inline handler. */
(function _installDoubleSubmitGuard() {
  const WINDOW_MS = 1500;
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) return;
  overlay.addEventListener('click', (e) => {
    const btn = e.target.closest('button.btn-primary, button.btn-danger, button.btn-success');
    if (!btn || !overlay.contains(btn)) return;
    if (btn.dataset.busy === '1') {          // second click — swallow it
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    btn.dataset.busy = '1';
    // Disable after the inline handler has run, not before it.
    setTimeout(() => { btn.disabled = true; }, 0);
    const release = () => {
      delete btn.dataset.busy;
      btn.disabled = false;
    };
    btn._releaseTimer = setTimeout(release, WINDOW_MS);
  }, true);
})();

/* ── Breadcrumb ───────────────────────────────────────────────────────── */
function setBreadcrumb(crumbs) {
  // crumbs: [{label, href?}]
  // v4: labels are HTML-escaped — they often carry record names (user input).
  const bc = document.getElementById('breadcrumb');
  bc.innerHTML = crumbs.map((c, i) => {
    const last = i === crumbs.length - 1;
    const label = esc(c.label);
    if (last) return `<span class="bc-active">${label}</span>`;
    const click = c.href ? `Router.navigate(${esc(JSON.stringify(c.href))})` : '';
    return `<span class="bc-link" ${c.href ? `data-csp-onclick="${sealDelegatedAction`Router.navigate('${c.href}')`}"` : ''}>${label}</span><span class="bc-sep">›</span>`;
  }).join('');
}

/* ── Sidebar base items (function to defer icon-ref resolution) ───────── */
function getSidebarBaseItems() {
  return [
    // ── OVERVIEW ─────────────────────────────────────────────────────
    { section: 'Overview' },
    { label: 'Dashboard',    href: '/dashboard',   icon: iconDashboard(),  roles: null },
    { label: 'Projects',     href: '/projects',    icon: iconFolder(),     roles: null },
    { label: 'Transformers', href: '/transformers',icon: iconTransformer(),roles: null },
    { label: 'Work Orders',  href: '/workorders',  icon: iconWorkOrder(),  roles: null },

    // ── 0. FACTORY DISPATCH DATA ────────────────────────────────────────
    { section: 'Factory Dispatch' },
    { label: 'Dispatch Data',    href: '/dispatchdata',         icon: iconTransportLog(), roles: ['ADMIN','SERVICE_MANAGER','QA_INSPECTOR'] },

    // ── 1. TRANSPORT LOG ────────────────────────────────────────────────
    { section: 'Transport Log' },
    { label: 'Transport Log',    href: '/transportationlog',    icon: iconTransportLog(), roles: null },

    // ── 2. MAIN TANK RECEIPT INSPECTION ─────────────────────────────────
    { section: 'Main Tank Receipt Inspection' },
    { label: 'Receipt Insp.',    href: '/receiptinspection',    icon: iconReceiptInsp(),  roles: null },

    // ── 3. OIL RECEIPT AT SITE ──────────────────────────────────────────
    { section: 'Oil Receipt at Site' },
    { label: 'Oil Log',          href: '/oillog',               icon: iconOil(),          roles: null },
    { label: 'Oil Quality',      href: '/oilquality',           icon: iconOilQuality(),   roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    // R1 review (Section 05): DGA is NOT performed at the oil-receipt stage —
    // moved to Post-Charging Checks & HV Tests below.

    // ── 4. FOUNDATION CHECKS ────────────────────────────────────────────
    { section: 'Foundation Checks' },
    { label: 'Foundation Chk',   href: '/foundation-checks',    icon: iconFoundation(),   roles: null },

    // ── 5. T&P CHECKS FOR ETC ACTIVITIES ────────────────────────────────
    { section: 'T&P Checks for ETC Activities' },
    { label: 'T&P Checks',       href: '/tpchecks',             icon: iconTPCheck(),      roles: null },
    { label: 'T&P Inventory',    href: '/tandp-inventory',      icon: iconTools(),        roles: null },
    { label: 'Oil Treatment',    href: '/oiltreatment',         icon: iconOilTreat(),     roles: null },

    // ── 6. MAIN TANK INTERNAL CHECKS ────────────────────────────────────
    { section: 'Main Tank Internal Checks' },
    { label: 'Tank Checks',      href: '/tank-checks',          icon: iconTankCheck(),    roles: null },

    // ── 7. PRE-ERECTION TESTS & CHECKS ──────────────────────────────────
    { section: 'Pre-Erection Tests & Checks' },
    { label: 'Bushing Tests',    href: '/bushingtest',          icon: iconBushing(),      roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    { label: 'Device IR Chk',    href: '/erectiondevicechecks', icon: iconDeviceIR(),     roles: null },

    // ── 8. ERECTION LOG ─────────────────────────────────────────────────
    { section: 'Erection Log' },
    { label: 'Erection Log',     href: '/erectionlog',          icon: iconErection(),     roles: null },

    // ── 9. VACUUM PROCESSING ────────────────────────────────────────────
    { section: 'Vacuum Processing' },
    { label: 'Vacuum Proc.',     href: '/vacuumprocessing',     icon: iconVacuumProc(),   roles: null },

    // ── 10. PRE-COMMISSIONING TESTS ──────────────────────────────────────
    { section: 'Pre-Commissioning Tests' },
    { label: 'Pre-Comm Tests',   href: '/precommtests',          icon: iconPreCommTest(), roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    { label: 'Cable Tests',      href: '/cabletests',           icon: iconCableTest(),    roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    { label: 'Relay Tests',      href: '/relaytest',             icon: iconRelayTest(),   roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    { label: 'Protection Stgs.', href: '/protectionsettings',    icon: iconProtection(),  roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    { label: 'Loading Guide',    href: '/loadingguide',          icon: iconLoadingGuide(),roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },
    { label: 'Efficiency Calc',  href: '/efficiencycalc',        icon: iconEfficiency(),  roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },
    { label: 'Calibration',      href: '/calibration',           icon: iconCalib(),       roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },

    // ── 11. COMMISSIONING CHECKLIST ─────────────────────────────────────
    { section: 'Commissioning Checklist' },
    { label: 'Comm Checklist',   href: '/commissioningchecklist',icon: iconCommCheck(),   roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },

    // ── 12. CHARGING CLEARANCE ──────────────────────────────────────────
    { section: 'Charging Clearance' },
    { label: 'Charging Gate',    href: '/charging-clearances',  icon: iconCharging(),     roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },

    // ── 13. POST-CHARGING CHECKS & HV TESTS ─────────────────────────────
    { section: 'Post-Charging Checks & HV Tests' },
    { label: 'Post-Charging',    href: '/post-charging',        icon: iconPostCharge(),   roles: null },
    { label: 'DGA Analysis',     href: '/dga',                  icon: iconChart(),        roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },   // R1 review: relocated from Oil Receipt
    { label: 'Short Circuit',    href: '/shortcircuit',         icon: iconShortCircuit(), roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    { label: 'Partial Discharge',href: '/pdtest',               icon: iconPD(),           roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    { label: 'Dielectric Tests', href: '/dielectrictest',       icon: iconDielectric(),   roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR','THIRD_PARTY_INSPECTOR'] },
    { label: 'Health Index',     href: '/healthindex',          icon: iconHealth(),       roles: null },
    { label: 'Insulation Life',  href: '/insulationaging',      icon: iconInsulation(),   roles: null },
    { label: 'Tap Changer',      href: '/tapchanger',           icon: iconTapChanger(),   roles: null },

    // ── 16. POST-COMMISSIONING LOG ───────────────────────────────────────
    { section: 'Post-Commissioning Log' },
    { label: 'Post-Comm Log',    href: '/postcommissioninglog', icon: iconPostComm(),     roles: null },
    { label: 'Noise/Vib',        href: '/noisevib',              icon: iconNoiseVib(),    roles: null },
    { label: 'Load Profile',     href: '/loadprofile',          icon: iconLoadProfile(),  roles: null },
    { label: 'Energy Meter',     href: '/energymeter',          icon: iconEnergy(),       roles: null },
    { label: 'Thermal Img',      href: '/thermal',              icon: iconThermal(),      roles: null },
    { label: 'Weather Log',      href: '/weatherlog',           icon: iconWeather(),      roles: null },
    { label: 'Performance',      href: '/performancereport',    icon: iconPerformance(),  roles: null },
    { label: 'Handover Rpt',     href: '/handoverreport',       icon: iconHandover(),     roles: ['ADMIN','SERVICE_MANAGER','PLANT_HEAD'] },

    // ── SAFETY & PERMITS ─────────────────────────────────────────────
    { section: 'Safety & Permits' },
    { label: 'Permits (PTW)', href: '/ptw',            icon: iconShield(),    roles: ['ADMIN','SAFETY_OFFICER','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },
    { label: 'Risk Assess.',  href: '/riskassessment', icon: iconRisk(),      roles: ['ADMIN','SAFETY_OFFICER','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },
    { label: 'Hot Work',      href: '/hotwork',        icon: iconHotWork(),   roles: ['ADMIN','SAFETY_OFFICER','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },
    { label: 'LOTO',          href: '/loto',           icon: iconLock(),      roles: ['ADMIN','SAFETY_OFFICER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },
    { label: 'Incidents',     href: '/incidents',      icon: iconIncident(),  roles: ['ADMIN','SAFETY_OFFICER','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },
    { label: 'Toolbox Talk',  href: '/toolboxtalk',    icon: iconTBT(),       roles: ['ADMIN','SAFETY_OFFICER','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },
    { label: 'Env Gates',     href: '/envgates',       icon: iconGate(),      roles: null },

    // ── COMPLAINTS ────────────────────────────────────────────────────
    { section: 'Complaints' },
    { label: 'Complaints',    href: '/complaints',     icon: iconComplaint(), roles: null },

    // ── SITE OPERATIONS ───────────────────────────────────────────────
    { section: 'Site Operations' },
    { label: 'Signatures',    href: '/signatures',     icon: iconSign(),      roles: null },
    { label: 'Defects',       href: '/defects',        icon: iconDefect(),    roles: null },
    { label: 'Punch List',    href: '/punchlist',      icon: iconPunch(),     roles: null },
    { label: 'Photo Log',     href: '/photolog',       icon: iconPhoto(),     roles: null },
    { label: 'Shift Handover',href: '/shifthandover',  icon: iconShift(),     roles: null },
    { label: 'Visitors',      href: '/visitors',       icon: iconVisitor(),   roles: null },
    { label: 'Attendance',    href: '/attendance',     icon: iconAttend(),    roles: null },
    { label: 'Deviations',    href: '/deviations',     icon: iconDeviation(), roles: null },
    { label: 'Alarms',        href: '/alarmmanager',   icon: iconAlarm(),     roles: null },

    // ── ASSETS & RESOURCES ───────────────────────────────────────────
    { section: 'Assets & Resources' },
    { label: 'Spare Parts',    href: '/spareparts',      icon: iconSpares(),      roles: null },
    { label: 'Materials',      href: '/materials',       icon: iconMaterial(),    roles: null },
    { label: 'Procurement',    href: '/procurement',     icon: iconProcurement(), roles: ['ADMIN','SERVICE_MANAGER','PLANT_HEAD'] },
    { label: 'Equipment',      href: '/equipment',       icon: iconEquipment(),   roles: null },
    { label: 'QR Manager',     href: '/qrmanager',       icon: iconQR(),          roles: null },
    { label: 'Warranty',       href: '/warranty',        icon: iconWarranty(),    roles: null },
    { label: 'Substation',     href: '/substation',      icon: iconSubstation(),  roles: null },

    // ── REPORTING & ANALYTICS ─────────────────────────────────────────
    { section: 'Reporting & Analytics' },
    { label: 'Reports',       href: '/reports',          icon: iconReport(),     roles: null },
    { label: 'Daily Reports', href: '/dailyreport',      icon: iconDiary(),      roles: null },
    { label: 'Milestones',    href: '/milestones',       icon: iconMilestone(),  roles: null },
    { label: 'WCC',           href: '/workcertificate',  icon: iconCertificate(),roles: null },
    { label: 'Cost Tracker',  href: '/costtracker',      icon: iconCost(),       roles: ['ADMIN','SERVICE_MANAGER','PLANT_HEAD'] },
    { label: 'Failure RCA',   href: '/failureanalysis',  icon: iconRCA(),        roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER','QA_INSPECTOR'] },

    // ── ADMINISTRATION ────────────────────────────────────────────────
    { section: 'Administration' },
    { label: 'Users',         href: '/users',           icon: iconUsers(),       roles: ['ADMIN', 'SERVICE_MANAGER'] },
    { label: 'Audit Trail',   href: '/audit',           icon: iconAudit(),       roles: ['ADMIN','SERVICE_MANAGER','PLANT_HEAD','SAFETY_OFFICER'] },
    { label: 'Templates',     href: '/templates',       icon: iconTemplate(),    roles: ['ADMIN','SERVICE_MANAGER','MANUFACTURER_ENGINEER'] },
    { label: 'Documents',     href: '/documents',       icon: iconDocument(),    roles: null },
    { label: 'Training',      href: '/training',        icon: iconTraining(),    roles: ['ADMIN','SERVICE_MANAGER','SAFETY_OFFICER'] },
    { label: 'Contacts',      href: '/contacts',        icon: iconContact(),     roles: null },
    { label: 'Schedule',      href: '/schedule',        icon: iconSchedule(),    roles: null },
    { label: 'Notifications', href: '/notifications',   icon: iconBell(),        roles: null },
    { label: 'Sync Queue',    href: '/sync',            icon: iconSync(),        roles: null },
    { label: 'Settings',      href: '/settings',        icon: iconSettings(),    roles: null },
    { label: 'Admin Panel',   href: '/adminpanel',      icon: iconAdminPanel(),  roles: ['ADMIN'] },
    { label: 'Data & Backup', href: '/datatools',       icon: iconSync(),        roles: ['ADMIN'] },
  ];
}

/* ── Admin Settings — persisted configuration ─────────────────────────── */
const AdminSettings = (() => {
  const KEY = 'tfsp_admin_settings';

  const FEATURE_DEFAULTS = {
    vacuumGateEnforcement:   true,
    erectionLogGate:         true,
    customerRepScoping:      true,
    dashboardWarrantyPanel:  true,
    dashboardStoragePanel:   true,
    warrantyAlertDays:       90,
    longStorageDays:         90,
    sequentialStepLock:      false,   // Admin Panel → Step Sequence
  };

  function get() {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : {};
    } catch(e) { return {}; }
  }

  function save(patch) {
    const updated = Object.assign({}, get(), patch);
    // Null values mean "remove this key"
    Object.keys(updated).forEach(k => { if (updated[k] === null && k in patch) delete updated[k]; });
    localStorage.setItem(KEY, JSON.stringify(updated));
    return updated;
  }

  function feature(key) {
    const flags = get().featureFlags || {};
    return key in flags ? flags[key] : (FEATURE_DEFAULTS[key] !== undefined ? FEATURE_DEFAULTS[key] : true);
  }

  function featureNum(key, def) {
    const flags = get().featureFlags || {};
    const val = flags[key];
    return (val !== undefined && val !== null) ? Number(val) : def;
  }

  function getSystem() {
    return Object.assign(
      { appName: 'TransformerFSP', appSubtitle: 'Field Service Platform' },
      get().system || {}
    );
  }

  function getEffectiveSidebar() {
    const cfg   = get();
    const base  = getSidebarBaseItems();
    const sc    = cfg.sidebarConfig  || {};
    const mr    = cfg.moduleRoles    || {};

    const withMeta = base.map((item, idx) => {
      const id  = item.section || item.href;
      const ov  = sc[id] || {};
      return {
        item,
        enabled: ov.enabled !== false,
        order:   ov.order !== undefined ? ov.order : idx * 10,
      };
    });

    withMeta.sort((a, b) => a.order - b.order);

    let items = withMeta
      .filter(e => e.enabled)
      .map(e => {
        const item = e.item;
        if (item.href && mr[item.href]) return Object.assign({}, item, { roles: mr[item.href] });
        return item;
      });

    // v5.1: per-user module visibility (Admin Panel → User Access).
    // ADMIN-role users are always exempt.
    try {
      const me = Auth.currentUser();
      if (me && me.role !== 'ADMIN') {
        const hidden = (cfg.userModuleHidden || {})[me.id] || [];
        if (hidden.length) items = items.filter(item => !(item.href && hidden.includes(item.href)));
      }
    } catch (e) {}

    return items;
  }

  return { get, save, feature, featureNum, getSystem, getEffectiveSidebar, FEATURE_DEFAULTS, KEY };
})();

/* ── Screen toggling ──────────────────────────────────────────────────── */
const App = globalThis.App = {
  showLogin() {
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('app-shell').classList.add('hidden');
  },
  _navSig: null,
  _sidebarSig() {
    try {
      const u = Auth.currentUser();
      if (!u) return null;
      const cfg = AdminSettings.get();
      return [u.id, u.role, JSON.stringify([cfg.sidebarConfig, cfg.moduleRoles, (cfg.userModuleHidden || {})[u.id]])].join('|');
    } catch (e) { return null; }
  },
  showShell() {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');
    const navEl = document.getElementById('sidebar-nav');
    const navSig = App._sidebarSig();
    if (!navSig || !navEl || !navEl.querySelector('.nav-item') || App._navSig !== navSig) App.renderSidebar();
    App.renderUserChip();
    Notifications.seedFromState();
    Notifications.updateBadge();
    _updateSyncBadge();
    App.showLoadFault();
  },

  /** Send what this account left unsent last time, and say what else is kept here. */
  async afterSignIn() {
    if (DB.filter('actionQueue', a => a.status === 'PENDING').length) ViewSync.syncNow().catch(() => {});
    try { (await ParkedStores.notices()).forEach(text => toast(text, 'default', 10000)); }
    catch (e) { console.warn('TFSP: parked data could not be checked', e); }
  },

  /** A database that failed to load renders as a normal *empty* app — every
      list shows its ordinary empty state. Nothing distinguishes "my records are
      gone" from "no records yet", so say so, and keep saying it. */
  showLoadFault() {
    let fault = null;
    try { fault = DB.loadFault && DB.loadFault(); } catch (e) {}
    const existing = document.getElementById('db-fault-bar');
    if (!fault) { existing?.remove(); return; }
    if (existing) return;
    const msg = fault === 'CORRUPT'
      ? 'Saved data on this device could not be read. Records already entered may not be shown.'
      : 'Local storage was switched after a failure. Records already entered may not be shown.';
    const bar = document.createElement('div');
    bar.id = 'db-fault-bar';
    bar.className = 'db-fault-bar';
    bar.setAttribute('role', 'alert');
    bar.innerHTML = `<strong>Data could not be loaded.</strong> ${esc(msg)}
      Do not enter new records until this is resolved &mdash;
      <a href="#/datatools">restore from a backup</a>.`;
    document.getElementById('app-shell')?.prepend(bar);
  },

  /* ── Access Denied page ─────────────────────────────────────────────── */
  showAccessDenied(perm) {
    const me = Auth.currentUser();
    const allowed = Auth.roles(perm);
    const roleLabels = {
      ADMIN: 'Administrator', SERVICE_MANAGER: 'Service Manager', PLANT_HEAD: 'Plant Head',
      MANUFACTURER_ENGINEER: 'Manufacturer Engineer', QA_INSPECTOR: 'QA Inspector',
      CUSTOMER_REP: 'Customer Representative', THIRD_PARTY_INSPECTOR: 'Third-Party Inspector',
      SAFETY_OFFICER: 'Safety Officer', VIEWER: 'Viewer',
    };
    const permLabels = Auth.allPerms().find(p => p.key === perm);
    const permLabel  = permLabels ? permLabels.label : perm;
    const roleChips  = allowed.map(r =>
      `<span class="badge csp-style-49c32aa398">${roleLabels[r] || r}</span>`
    ).join(' ');

    renderMain(`
      <div class="csp-style-4e66830c3a">
        <div class="csp-style-94eebaa0f4">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="var(--red-500)" stroke-width="1.8">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
        </div>
        <h2 class="csp-style-6b20053aac">Access Restricted</h2>
        <p class="csp-style-d3016c663e">
          Your current role — <strong>${roleLabels[me?.role] || me?.role || 'Unknown'}</strong> — does not have permission to access
          <strong>${permLabel}</strong>.
        </p>
        <div class="csp-style-be099df8f2">
          <p class="csp-style-1bf7159b38">Roles that can access this section</p>
          <div class="csp-style-b5990eaa84">${roleChips}</div>
        </div>
        <div class="csp-style-958ce99303">
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`Router.navigate('/dashboard',true);Router.dispatch()`}">
            Go to Dashboard
          </button>
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`history.back()`}">Go Back</button>
        </div>
        <p class="csp-style-38af302c6a">
          Need access? Contact your system administrator to update your role.
        </p>
      </div>
    `);
    setBreadcrumb([{ label: 'Access Restricted' }]);
  },

  /* ── Sidebar ──────────────────────────────────────────────────────── */
  renderSidebar() {
    const u = Auth.currentUser();
    const hash = location.hash || '#/dashboard';

    const navItems = AdminSettings.getEffectiveSidebar();

    // Build section groups (filter by role)
    const sections = [];
    let sec = null;
    navItems.forEach(item => {
      if (item.section) {
        sec = { label: item.section, key: item.section.replace(/[\s&/]+/g,'_').toLowerCase(), items: [] };
        sections.push(sec);
      } else if (sec) {
        if ((!item.roles || Auth.can(item.roles)) && Auth.canDo(Router.permFor(item.href))) sec.items.push(item);
      }
    });

    // ── Pinned + Recent ───────────────────────────────────────────────
    // 85 modules is far more than anyone uses in a day. These two synthetic
    // sections put the handful that matter at the top. Both draw only from
    // `sections`, so role filtering and admin visibility still apply.
    const byHref = new Map();
    sections.forEach(s => s.items.forEach(i => byHref.set(i.href, i)));

    const pinned = App.navPinned().filter(h => byHref.has(h));
    const recent = App.navRecent().filter(h => byHref.has(h) && !pinned.includes(h));

    if (recent.length) {
      sections.unshift({ label: 'Recent', key: 'recent', synthetic: true,
                         items: recent.map(h => byHref.get(h)) });
    }
    if (pinned.length) {
      sections.unshift({ label: 'Pinned', key: 'pinned', synthetic: true,
                         items: pinned.map(h => byHref.get(h)) });
    }

    const collapsed = App.navCollapseState();
    // Sections start collapsed (see NAV_DEFAULT_OPEN); the one holding the
    // current route opens so the user always sees where they are.
    const activeKey = (sections.find(s => s.items.some(i => hash === '#' + i.href)) || {}).key;
    const chevron = (open) => `<svg class="nav-chevron${open?' open':''}" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;

    // Workflow step metadata — step number + accent colour
    // Keys are generated by: section.replace(/[\s&/]+/g,'_').toLowerCase()
    const SECTION_META = {
      'factory_dispatch':                   { step: 0,  color: '#94a3b8' },
      'transport_log':                      { step: 1,  color: '#38bdf8' },
      'main_tank_receipt_inspection':       { step: 2,  color: '#34d399' },
      'oil_receipt_at_site':                { step: 3,  color: '#fbbf24' },
      'foundation_checks':                  { step: 4,  color: '#fb923c' },
      't_p_checks_for_etc_activities':      { step: 5,  color: '#60a5fa' },
      'main_tank_internal_checks':          { step: 6,  color: '#f87171' },
      'pre-erection_tests_checks':          { step: 7,  color: '#a78bfa' },
      'erection_log':                       { step: 8,  color: '#c084fc' },
      'vacuum_processing':                  { step: 9,  color: '#2dd4bf' },
      'pre-commissioning_tests':            { step: 10, color: '#818cf8' },
      'commissioning_checklist':            { step: 11, color: '#22d3ee' },
      'charging_clearance':                 { step: 12, color: '#e879f9' },
      'post-charging_checks_hv_tests':      { step: 13, color: '#facc15' },
      'post-commissioning_log':             { step: 14, color: '#86efac' },
    };

    const nav = document.getElementById('sidebar-nav');
    const prevFocus = document.activeElement;
    const prevSearch = document.getElementById('nav-search-input');
    const keepSearch = prevSearch ? prevSearch.value : '';
    const keepSearchFocus = !!prevSearch && prevFocus === prevSearch;
    const keepHref = (prevFocus && prevFocus.tagName === 'A' && nav.contains(prevFocus)) ? prevFocus.getAttribute('href') : null;
    const keepPin  = (prevFocus && prevFocus.classList && prevFocus.classList.contains('nav-pin') && nav.contains(prevFocus)) ? prevFocus.getAttribute('onclick') : null;
    nav.innerHTML = `
      <div class="nav-search-wrap">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input type="text" class="nav-search" id="nav-search-input" placeholder="Search menu…" autocomplete="off" spellcheck="false">
      </div>
      <div class="nav-tools">
        <button type="button" data-csp-onclick="${sealDelegatedAction`App.setAllNavSections(true)`}" title="Open every workflow section">Expand all</button>
        <button type="button" data-csp-onclick="${sealDelegatedAction`App.setAllNavSections(false)`}" title="Close every workflow section">Collapse all</button>
      </div>
      ${sections.map(s => {
        if (!s.items.length) return '';
        const isOpen = App.isNavSectionOpen(s.key, collapsed, activeKey);
        const meta = SECTION_META[s.key];
        const stepClass = meta ? ' nav-section-step' : '';
        // Themes re-declare --step-N (a light nav needs darker accents); the
        // literal stays as the fallback so the default theme is unaffected.
        const stepColor = meta ? `var(--step-${meta.step}, ${meta.color})` : '';
        const colorAttr = meta ? ` data-csp-style="--sec-color:${stepColor}"` : '';
        const badge = meta
          ? `<span class="nav-step-badge" data-csp-style="background:${stepColor}">${meta.step}</span>`
          : '';
        const divider = s.key === 'safety_permits' ? '<div class="nav-divider"></div>' : '';
        // Semantics: the toggle is a <button> and each destination a real
        // <a href="#/…"> so the nav is reachable by keyboard and screen reader.
        // The router is hash-based, so the href navigates on its own.
        const panelId = `nav-sec-${s.key}`;
        return `${divider}
          <button type="button" class="nav-section-toggle${stepClass}" data-sec="${s.key}"
                  aria-expanded="${isOpen}" aria-controls="${panelId}"
                  data-csp-onclick="${sealDelegatedAction`App.toggleNavSection('${s.key}')`}"${colorAttr}>
            <span class="nav-section-label">${badge}${s.label}</span>
            ${chevron(isOpen)}
          </button>
          <div id="${panelId}" class="nav-section-items${isOpen ? '' : ' nav-section-closed'}${meta ? ' nav-section-items-step' : ''}"${colorAttr}>
            ${s.items.map(item => {
              const isActive = hash === '#' + item.href;
              const isPinned = pinned.includes(item.href);
              const lbl = esc(item.label);
              // The pin button cannot live inside the <a> (interactive content
              // may not nest), so the row is a wrapper holding both.
              // title= also gives icon-only mode its only label.
              return `<div class="nav-row${isActive ? ' active' : ''}">
                <a href="#${item.href}" class="nav-item${isActive ? ' active' : ''}" title="${lbl}"${isActive ? ' aria-current="page"' : ''}>
                  <span class="nav-icon" aria-hidden="true">${item.icon}</span>
                  <span class="nav-label">${lbl}</span>
                </a>
                <button type="button" class="nav-pin${isPinned ? ' pinned' : ''}"
                        aria-pressed="${isPinned}"
                        aria-label="${isPinned ? 'Unpin' : 'Pin'} ${lbl}"
                        title="${isPinned ? 'Unpin from top' : 'Pin to top'}"
                        data-csp-onclick="${sealDelegatedAction`App.toggleNavPin('${item.href}')`}">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="${isPinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                </button>
              </div>`;
            }).join('')}
          </div>`;
      }).join('')}`;

    const inp = document.getElementById('nav-search-input');
    if (inp) inp.addEventListener('input', e => App.filterNav(e.target.value.trim().toLowerCase()));
    if (inp && keepSearch.trim()) { inp.value = keepSearch; App.filterNav(keepSearch.trim().toLowerCase()); }
    try {
      if (keepSearchFocus && inp) inp.focus({ preventScroll: true });
      else if (keepHref) {
        const a = [...nav.querySelectorAll('a.nav-item')].find(x => x.getAttribute('href') === keepHref);
        if (a) a.focus({ preventScroll: true });
      } else if (keepPin) {
        const b = [...nav.querySelectorAll('.nav-pin')].find(x => x.getAttribute('onclick') === keepPin);
        if (b) b.focus({ preventScroll: true });
      }
    } catch (e) {}
    App._navSig = App._sidebarSig();

    // UX: keep the active item visible in the (long) workflow nav
    const active = nav.querySelector('.nav-item.active');
    if (active) { try { active.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  },

  /* ── Nav collapse state ─────────────────────────────────────────────
   * v2 semantics: the stored map is explicit — true = closed, false = open,
   * absent = fall back to NAV_DEFAULT_OPEN (plus the active section). v1
   * treated "absent" as open, which made every section open by default in a
   * 22-section nav. Migrating keeps the true/false the user actually toggled
   * and lets untouched sections adopt the new collapsed default.
   */
  NAV_COLLAPSE_KEY: 'tfsp_nav_collapsed',
  NAV_DEFAULT_OPEN: ['pinned', 'recent', 'overview'],

  /* ── Pinned / recent modules ────────────────────────────────────────
   * With 85 modules behind 22 collapsed sections, reaching a routine one
   * costs a search or two clicks every time. Pins are explicit; Recent is
   * automatic. Both are per-browser, like the collapse state.
   */
  NAV_PIN_KEY: 'tfsp_nav_pinned',
  NAV_RECENT_KEY: 'tfsp_nav_recent',
  NAV_RECENT_MAX: 5,

  navPinned() {
    try {
      const v = JSON.parse(localStorage.getItem(App.NAV_PIN_KEY) || '[]');
      return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
    } catch (e) { return []; }
  },

  toggleNavPin(href) {
    const list = App.navPinned();
    const i = list.indexOf(href);
    if (i === -1) list.push(href); else list.splice(i, 1);
    try { localStorage.setItem(App.NAV_PIN_KEY, JSON.stringify(list)); } catch (e) {}
    App.renderSidebar();
    if (typeof toast === 'function') {
      toast(i === -1 ? 'Pinned to top of menu' : 'Unpinned', 'success', 1600);
    }
  },

  navRecent() {
    try {
      const v = JSON.parse(localStorage.getItem(App.NAV_RECENT_KEY) || '[]');
      return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
    } catch (e) { return []; }
  },

  /** Record a visit. Called on navigation; re-renders only when the list moves. */
  noteVisit(href) {
    if (!href) return;
    if (!getSidebarBaseItems().some(i => i.href === href)) return;
    const list = App.navRecent();
    if (list[0] === href) return;              // already top — nothing to redraw
    const next = [href, ...list.filter(h => h !== href)].slice(0, App.NAV_RECENT_MAX);
    try { localStorage.setItem(App.NAV_RECENT_KEY, JSON.stringify(next)); } catch (e) {}
    return true;
  },

  navCollapseState() {
    let map;
    try { map = JSON.parse(localStorage.getItem(App.NAV_COLLAPSE_KEY) || '{}'); }
    catch (e) { map = {}; }
    if (!map || typeof map !== 'object') map = {};
    if (map.__v !== 2) {
      const migrated = { __v: 2 };
      Object.keys(map).forEach(k => {
        if (k !== '__v' && typeof map[k] === 'boolean') migrated[k] = map[k];
      });
      map = migrated;
      localStorage.setItem(App.NAV_COLLAPSE_KEY, JSON.stringify(map));
    }
    return map;
  },

  isNavSectionOpen(key, map, activeKey) {
    if (typeof map[key] === 'boolean') return !map[key];
    return key === activeKey || App.NAV_DEFAULT_OPEN.includes(key);
  },

  /** UX: open or close every workflow section at once. */
  setAllNavSections(open) {
    // Write both directions explicitly — under v2 an absent key means
    // "use the default", which for Expand all would leave sections closed.
    const collapsed = { __v: 2 };
    AdminSettings.getEffectiveSidebar().forEach(item => {
      if (item.section) collapsed[item.section.replace(/[\s&/]+/g, '_').toLowerCase()] = !open;
    });
    localStorage.setItem(App.NAV_COLLAPSE_KEY, JSON.stringify(collapsed));
    App.renderSidebar();
  },

  updateNavActive() {
    const hash = location.hash || '#/dashboard';
    document.querySelectorAll('#sidebar-nav .nav-item').forEach(el => {
      // Items are <a href="#/route"> now — read the href rather than parsing onclick.
      const isActive = el.getAttribute('href') === hash;
      el.classList.toggle('active', isActive);
      el.parentElement?.classList.toggle('active', isActive);
      if (isActive) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    // Record the visit; redraw only when Recent actually reorders, so normal
    // navigation doesn't rebuild the nav on every hop.
    if (App.noteVisit(hash.replace(/^#/, ''))) App.renderSidebar();
    // Auto-expand section containing the active item
    document.querySelectorAll('#sidebar-nav .nav-section-items').forEach(sec => {
      if (sec.querySelector('.nav-item.active')) {
        sec.classList.remove('nav-section-closed');
        const toggle = sec.previousElementSibling;
        if (toggle && toggle.classList.contains('nav-section-toggle')) {
          toggle.setAttribute('aria-expanded', 'true');
        }
      }
    });
  },

  toggleNavSection(key) {
    const collapsed = App.navCollapseState();
    // Flip the *rendered* state, not the raw map — an absent key means
    // "default", so `!collapsed[key]` would mis-toggle a defaulted section.
    const body = document.querySelector(`.nav-section-toggle[data-sec="${key}"] + .nav-section-items`);
    const isOpen = body ? !body.classList.contains('nav-section-closed') : false;
    collapsed[key] = isOpen;
    localStorage.setItem(App.NAV_COLLAPSE_KEY, JSON.stringify(collapsed));
    if (!body) return;
    body.classList.toggle('nav-section-closed', isOpen);
    const toggle = body.previousElementSibling;
    toggle?.setAttribute('aria-expanded', String(!isOpen));
    toggle?.querySelector('.nav-chevron')?.classList.toggle('open', !isOpen);
  },

  filterNav(q) {
    if (!q) { App.renderSidebar(); return; }
    // When filtering: expand all sections, show matching items only
    document.querySelectorAll('#sidebar-nav .nav-section-items').forEach(s => s.classList.remove('nav-section-closed'));
    // Hide the whole row, not just the link — the row also holds the pin button.
    document.querySelectorAll('#sidebar-nav .nav-row').forEach(row => {
      const label = (row.querySelector('.nav-label')?.textContent || '').toLowerCase();
      row.style.display = label.includes(q) ? '' : 'none';
    });
    // Hide empty section headers
    document.querySelectorAll('#sidebar-nav .nav-section-toggle').forEach(toggle => {
      const body = toggle.nextElementSibling;
      const hasVisible = body && [...body.querySelectorAll('.nav-row')].some(el => el.style.display !== 'none');
      toggle.style.display = hasVisible ? '' : 'none';
    });
  },

  renderUserChip() {
    const u = Auth.currentUser();
    if (!u) return;
    const initials = u.fullName.split(' ').map(n => n[0]).slice(0,2).join('').toUpperCase();
    // v4: fullName is user-supplied — escape before injecting into the shell.
    document.getElementById('user-chip').innerHTML = `
      <div class="user-avatar">${esc(initials)}</div>
      <div class="user-info">
        <div class="user-name">${esc(u.fullName)}</div>
        <div class="user-role">${roleLabel(u.role)}</div>
      </div>`;
    // Topbar avatar
    const ta = document.getElementById('topbar-avatar');
    if (ta) {
      ta.textContent = initials;
      ta.title = `${u.fullName} — ${roleLabel(u.role)}`;
    }
  },
};

/* ── SVG Icons ────────────────────────────────────────────────────────── */
const svgAttr = 'width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
function iconDashboard()   { return `<svg ${svgAttr}><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>`; }
function iconFolder()      { return `<svg ${svgAttr}><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>`; }
function iconTransformer() { return `<svg ${svgAttr}><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v2"/><line x1="12" y1="12" x2="12" y2="16"/><line x1="10" y1="14" x2="14" y2="14"/></svg>`; }
function iconWorkOrder()   { return `<svg ${svgAttr}><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`; }
function iconShield()      { return `<svg ${svgAttr}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`; }
function iconChart()       { return `<svg ${svgAttr}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`; }
function iconUsers()       { return `<svg ${svgAttr}><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></svg>`; }
function iconAudit()       { return `<svg ${svgAttr}><path d="M12 22s-8-4.5-8-11.8A8 8 0 0112 2a8 8 0 018 8.2c0 7.3-8 11.8-8 11.8z"/><circle cx="12" cy="10" r="3"/></svg>`; }
function iconPlus()        { return `<svg ${svgAttr}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`; }
function iconEdit()        { return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`; }
function iconTrash()       { return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>`; }
function iconEye()         { return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`; }
function iconCheck()       { return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>`; }
function iconSign()        { return `<svg ${svgAttr}><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`; }

function iconSync()        { return `<svg ${svgAttr}><polyline points="1 4 1 10 7 10"/><polyline points="23 20 23 14 17 14"/><path d="M20.49 9A9 9 0 005.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 013.51 15"/></svg>`; }
function iconSettings()    { return `<svg ${svgAttr}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>`; }
function iconGate()      { return `<svg ${svgAttr}><path d="M12 22s-8-4.5-8-11.8A8 8 0 0112 2a8 8 0 018 8.2c0 7.3-8 11.8-8 11.8z"/><circle cx="12" cy="10" r="3"/></svg>`; }
function iconLock()      { return `<svg ${svgAttr}><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>`; }
function iconReport()    { return `<svg ${svgAttr}><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="10" y1="9" x2="8" y2="9"/></svg>`; }
function iconTemplate()  { return `<svg ${svgAttr}><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="3" y1="9" x2="21" y2="9"/></svg>`; }
function iconBell()      { return `<svg ${svgAttr}><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>`; }
function iconDefect()    { return `<svg ${svgAttr}><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`; }
function iconIncident()  { return `<svg ${svgAttr}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`; }
function iconOil()       { return `<svg ${svgAttr}><path d="M12 2v6l3 3-3 3v4a7 7 0 01-7-7c0-3.87 3.13-7 7-7z"/><path d="M12 2v6l-3 3 3 3v4a7 7 0 007-7c0-3.87-3.13-7-7-7z"/></svg>`; }
function iconCalib()     { return `<svg ${svgAttr}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/><circle cx="22" cy="5" r="3" fill="currentColor" stroke="none" opacity=".4"/></svg>`; }
function iconContact()   { return `<svg ${svgAttr}><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="23" y1="11" x2="17" y2="11"/><line x1="20" y1="8" x2="20" y2="14"/></svg>`; }
function iconSchedule()  { return `<svg ${svgAttr}><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="14" x2="16" y2="14"/></svg>`; }
function iconRisk()      { return `<svg ${svgAttr}><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><circle cx="12" cy="17" r=".5" fill="currentColor"/></svg>`; }
function iconPunch()     { return `<svg ${svgAttr}><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>`; }
function iconMaterial()  { return `<svg ${svgAttr}><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/></svg>`; }
function iconDiary()     { return `<svg ${svgAttr}><path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z"/><path d="M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z"/></svg>`; }
function iconDocument()  { return `<svg ${svgAttr}><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="12" y2="17"/></svg>`; }
function iconTraining()  { return `<svg ${svgAttr}><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>`; }
function iconHotWork()   { return `<svg ${svgAttr}><path d="M8.5 14.5A2.5 2.5 0 0011 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 01-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 002.5 2.5z"/></svg>`; }
function iconTBT()       { return `<svg ${svgAttr}><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/></svg>`; }
function iconShift()     { return `<svg ${svgAttr}><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/></svg>`; }
function iconVisitor()   { return `<svg ${svgAttr}><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>`; }
function iconMilestone() { return `<svg ${svgAttr}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`; }
function iconCost()        { return `<svg ${svgAttr}><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/></svg>`; }
function iconTapChanger()  { return `<svg ${svgAttr}><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>`; }
function iconThermal()     { return `<svg ${svgAttr}><path d="M14 14.76V3.5a2.5 2.5 0 00-5 0v11.26a4.5 4.5 0 105 0z"/></svg>`; }
function iconEnergy()      { return `<svg ${svgAttr}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`; }
function iconHealth()      { return `<svg ${svgAttr}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`; }
function iconPhoto()       { return `<svg ${svgAttr}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`; }
function iconCertificate() { return `<svg ${svgAttr}><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11"/></svg>`; }
function iconRelayTest()  { return `<svg ${svgAttr}><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.22 4.22l2.12 2.12M17.66 17.66l2.12 2.12M2 12h3M19 12h3M4.22 19.78l2.12-2.12M17.66 6.34l2.12-2.12"/></svg>`; }
function iconNoiseVib()   { return `<svg ${svgAttr}><path d="M2 12h2l3-8 4 16 3-8 2 4h6"/></svg>`; }
function iconEquipment()  { return `<svg ${svgAttr}><path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/></svg>`; }
function iconProcurement(){ return `<svg ${svgAttr}><path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 01-8 0"/></svg>`; }
function iconQR()         { return `<svg ${svgAttr}><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="16" y="3" width="5" height="5" rx="1"/><rect x="3" y="16" width="5" height="5" rx="1"/><path d="M21 16h-3v3m0-6h-3v3M16 21h2m-8-2v2m0-5v-1m5 0v1"/></svg>`; }
function iconAlarm()      { return `<svg ${svgAttr}><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/><line x1="12" y1="2" x2="12" y2="4"/></svg>`; }
function iconRCA()        { return `<svg ${svgAttr}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/><path d="M9 9l6 6M15 9l-6 6"/></svg>`; }
function iconInsulation() { return `<svg ${svgAttr}><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>`; }
function iconSpares()     { return `<svg ${svgAttr}><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93l-2.83 2.83M4.93 4.93l2.83 2.83M19.07 19.07l-2.83-2.83M4.93 19.07l2.83-2.83M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>`; }
function iconLoadProfile(){ return `<svg ${svgAttr}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/><line x1="6" y1="20" x2="18" y2="20"/></svg>`; }
function iconWeather()    { return `<svg ${svgAttr}><path d="M17.5 19H9a7 7 0 113.75-12.97A5.5 5.5 0 1117.5 19z"/></svg>`; }
function iconWarranty()    { return `<svg ${svgAttr}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>`; }
function iconCableTest()   { return `<svg ${svgAttr}><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/><path d="M9 15l2 2 4-4"/></svg>`; }
function iconOilTreat()    { return `<svg ${svgAttr}><path d="M12 2v6l3 3-3 3v4"/><path d="M9 5H5v14h14V5h-4"/><circle cx="12" cy="14" r="2"/></svg>`; }
function iconErection()    { return `<svg ${svgAttr}><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/><line x1="3" y1="20" x2="21" y2="20"/></svg>`; }
function iconTransportLog(){ return `<svg ${svgAttr}><rect x="1" y="3" width="15" height="13" rx="1"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`; }
function iconReceiptInsp() { return `<svg ${svgAttr}><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>`; }
function iconVacuumProc()  { return `<svg ${svgAttr}><circle cx="12" cy="12" r="10"/><path d="M8 12h8M12 8v8"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>`; }
function iconTPCheck()     { return `<svg ${svgAttr}><path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/></svg>`; }
function iconDeviceIR()    { return `<svg ${svgAttr}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`; }
function iconPreCommTest() { return `<svg ${svgAttr}><path d="M9 3H5a2 2 0 00-2 2v4m6-6h10a2 2 0 012 2v4M9 3v11m0 0h10m-10 0a2 2 0 002 2h6a2 2 0 002-2M9 14H5a2 2 0 01-2-2V5"/><polyline points="17 8 12 13 9.5 10.5"/></svg>`; }
function iconCommCheck()   { return `<svg ${svgAttr}><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`; }
function iconPostComm()    { return `<svg ${svgAttr}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/><path d="M16 12a4 4 0 11-8 0"/></svg>`; }
function iconHandover()    { return `<svg ${svgAttr}><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M9 15h6M9 11h6M9 18h4"/></svg>`; }
function iconPerformance() { return `<svg ${svgAttr}><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>`; }
function iconSubstation()  { return `<svg ${svgAttr}><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/><line x1="7" y1="8" x2="7" y2="13"/><line x1="12" y1="6" x2="12" y2="13"/><line x1="17" y1="8" x2="17" y2="13"/></svg>`; }
function iconTankCheck()   { return `<svg ${svgAttr}><path d="M2 7h20v13a2 2 0 01-2 2H4a2 2 0 01-2-2V7z"/><path d="M6 7V4a2 2 0 012-2h8a2 2 0 012 2v3"/><polyline points="9 12 11 14 15 10"/></svg>`; }
function iconFoundation()  { return `<svg ${svgAttr}><rect x="2" y="16" width="20" height="4" rx="1"/><line x1="6" y1="16" x2="6" y2="10"/><line x1="12" y1="16" x2="12" y2="8"/><line x1="18" y1="16" x2="18" y2="10"/><line x1="4" y1="10" x2="8" y2="10"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="16" y1="10" x2="20" y2="10"/></svg>`; }
function iconCharging()    { return `<svg ${svgAttr}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/><polyline points="9 12 11 14 15 10" stroke-width="1.5"/></svg>`; }
function iconPostCharge()  { return `<svg ${svgAttr}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/><line x1="2" y1="20" x2="22" y2="20" opacity=".5"/></svg>`; }
function iconTools()       { return `<svg ${svgAttr}><path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/></svg>`; }
function iconDeviation()   { return `<svg ${svgAttr}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/><line x1="6" y1="2" x2="18" y2="22" stroke-width="1.5" opacity=".5"/></svg>`; }
function iconAttend()      { return `<svg ${svgAttr}><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/><line x1="20" y1="16" x2="20" y2="21"/><line x1="23" y1="18.5" x2="17" y2="18.5"/></svg>`; }
function iconComplaint()   { return `<svg ${svgAttr}><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`; }
// Standards Testing icons
function iconPD()          { return `<svg ${svgAttr}><circle cx="12" cy="12" r="2"/><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4"/><path d="M8 12a4 4 0 004-4"/></svg>`; }
function iconDielectric()  { return `<svg ${svgAttr}><path d="M13 2l-2 6h6l-7 14"/><path d="M5 12h3M16 12h3"/></svg>`; }
function iconBushing()     { return `<svg ${svgAttr}><rect x="9" y="2" width="6" height="10" rx="1"/><path d="M9 8h6M12 12v10M9 22h6"/><circle cx="12" cy="18" r="2" fill="none"/></svg>`; }
function iconShortCircuit(){ return `<svg ${svgAttr}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/><line x1="3" y1="3" x2="21" y2="21" stroke-width="1.5" opacity=".4"/></svg>`; }
function iconLoadingGuide(){ return `<svg ${svgAttr}><path d="M14 14.76V3.5a2.5 2.5 0 00-5 0v11.26a4.5 4.5 0 105 0z"/><line x1="5" y1="8" x2="8" y2="8"/><line x1="5" y1="12" x2="8" y2="12"/></svg>`; }
function iconOilQuality()  { return `<svg ${svgAttr}><path d="M12 2C6.48 2 4 7 4 12c0 4.42 3.58 8 8 8s8-3.58 8-8c0-5-2.48-10-8-10z"/><polyline points="9 12 11 14 15 10"/></svg>`; }
function iconProtection()  { return `<svg ${svgAttr}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`; }
function iconEfficiency()  { return `<svg ${svgAttr}><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><line x1="7" y1="21" x2="7" y2="18"/><line x1="12" y1="21" x2="12" y2="15"/><line x1="17" y1="21" x2="17" y2="12"/></svg>`; }
function iconAdminPanel()  { return `<svg ${svgAttr}><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/><circle cx="19" cy="19" r="3"/><line x1="19" y1="16" x2="19" y2="22"/><line x1="16" y1="19" x2="22" y2="19"/></svg>`; }

/* ══════════════════════════════════════════════════════════════════════════
   UNDO — show a toast with an Undo button after destructive actions.
   Usage:
     Undo.offer('3 defects deleted', () => DB.restore(snapshot));
   ══════════════════════════════════════════════════════════════════════════ */
const Undo = (() => {
  function offer(msg, undoFn, duration = 6000) {
    const tc = document.getElementById('toast-container');
    if (!tc) { if (typeof undoFn === 'function') { /* no-op */ } return; }
    const el = document.createElement('div');
    el.className = 'toast toast-default toast-undo';
    el.innerHTML = `
      <em class="toast-icon-pill">↶</em>
      <span class="csp-style-97445a8d93">${msg}</span>
      <button class="undo-btn" type="button">Undo</button>
      <button class="undo-close" type="button" aria-label="Dismiss">✕</button>`;
    tc.appendChild(el);
    let used = false;
    const close = () => { if (el.isConnected) { el.style.animation = 'toastOut .28s ease forwards'; setTimeout(() => el.remove(), 280); } };
    const timer = setTimeout(close, duration);
    el.querySelector('.undo-btn').addEventListener('click', () => {
      if (used) return; used = true;
      clearTimeout(timer);
      try { undoFn && undoFn(); toast('Restored', 'success'); }
      catch (e) { toast('Undo failed: ' + (e.message || e), 'danger'); }
      close();
    });
    el.querySelector('.undo-close').addEventListener('click', () => { clearTimeout(timer); close(); });
  }
  return { offer };
})();

/* ── Render main content ──────────────────────────────────────────────── */
function renderMain(html) {
  const mc = document.getElementById('main-content');
  // Show top progress bar
  const pp = document.getElementById('page-progress');
  if (pp) { pp.classList.add('running'); setTimeout(() => pp.classList.remove('running'), 400); }
  mc.innerHTML = html;
  // Trigger page-enter animation
  mc.classList.remove('page-entering');
  void mc.offsetWidth; // force reflow
  mc.classList.add('page-entering');
  App.updateNavActive();
  // Scroll to top on navigation
  mc.scrollTop = 0;
}

/* ── Loading skeleton helper ───────────────────────────────────────────── */
function renderSkeleton(rows = 5, cols = 4) {
  const headerCols = Array.from({ length: cols }, () =>
    `<th><div class="skeleton skeleton-text" data-csp-style="width:${50 + Math.random()*40}%"></div></th>`
  ).join('');
  const bodyRows = Array.from({ length: rows }, () => {
    const cells = Array.from({ length: cols }, () =>
      `<td><div class="skeleton skeleton-text" data-csp-style="width:${40 + Math.random()*50}%"></div></td>`
    ).join('');
    return `<tr>${cells}</tr>`;
  }).join('');
  return `
    <div class="page-header csp-style-3ffdc92604">
      <div><div class="skeleton skeleton-title"></div></div>
      <div class="skeleton skeleton-btn"></div>
    </div>
    <div class="table-wrap">
      <table><thead><tr>${headerCols}</tr></thead><tbody>${bodyRows}</tbody></table>
    </div>`;
}

/* ── Routes ── (path, handler, permission-key | null = any authenticated) ── */
// ── Core ─────────────────────────────────────────────────────────────────────
Router.register('dashboard',                      ()          => ViewDashboard.render());
Router.register('projects',                       ()          => ViewProjects.render());
Router.register('projects/:id',                   ({id})      => ViewProjects.renderDetail(id));
Router.register('transformers',                   ()          => ViewTransformers.renderAll());
Router.register('transformers/:id',               ({id})      => ViewTransformers.renderDetail(id));
Router.register('projects/:pid/transformers/:id', ({pid,id})  => ViewTransformers.renderDetail(id, pid));
Router.register('workorders',                     ()          => ViewWorkOrders.renderAll());
Router.register('workorders/:id',                 ({id})      => ViewWorkOrders.renderDetail(id));
Router.register('workorders/:id/steps/:sid',      ({id,sid})  => ViewCommissioning.renderStep(id, sid),    'updateStep');
Router.register('notifications',                  ()          => ViewNotifications.render());
Router.register('documents',                      ()          => ViewDocuments.render());
Router.register('contacts',                       ()          => ViewContacts.render());
Router.register('contacts/:pid',                  ({pid})     => ViewContacts.render(pid));
Router.register('schedule',                       ()          => ViewSchedule.render());
Router.register('schedule/:pid',                  ({pid})     => ViewSchedule.render(pid));
Router.register('milestones',                     ()          => ViewMilestones.render());
Router.register('milestones/:pid',                ({pid})     => ViewMilestones.render(pid));
Router.register('photolog',                       ()          => ViewPhotoLog.render());
Router.register('photolog/:pid',                  ({pid})     => ViewPhotoLog.render(pid));
Router.register('loadingguide',                   ()          => ViewLoadingGuide.render());

// ── Administration ────────────────────────────────────────────────────────────
Router.register('users',                          ()          => ViewUsers.render(),                        'manageUsers');
Router.register('settings',                       ()          => ViewSettings.render(),                     'manageSettings');
Router.register('templates',                      ()          => ViewTemplates.render(),                    'manageTemplates');
Router.register('sync',                           ()          => ViewSync.render(),                         'viewSync');
Router.register('audit',                          ()          => ViewAudit.render(),                        'viewAudit');
Router.register('adminpanel',                     ()          => ViewAdminPanel.render(),                   'manageSettings');
Router.register('datatools',                      ()          => ViewDataTools.render(),                    'manageSync');

// ── Testing & Diagnostics ─────────────────────────────────────────────────────
Router.register('dga',                            ()          => ViewDGA.render(),                          'accessTesting');
Router.register('dga/:tid',                       ({tid})     => ViewDGA.render(tid),                       'accessTesting');
Router.register('healthindex',                    ()          => ViewHealthIndex.render(),                  'manageHealthIndex');
Router.register('healthindex/:tid',               ({tid})     => ViewHealthIndex.render(tid),               'manageHealthIndex');
Router.register('insulationaging',                ()          => ViewInsulationAging.render(),              'accessTesting');
Router.register('insulationaging/:tid',           ({tid})     => ViewInsulationAging.render(tid),           'accessTesting');
Router.register('cabletests',                     ()          => ViewCableTests.render(),                   'accessTesting');
Router.register('cabletests/:tid',                ({tid})     => ViewCableTests.render(tid),                'accessTesting');
Router.register('tapchanger',                     ()          => ViewTapChanger.render(),                   'accessTesting');
Router.register('tapchanger/:tid',                ({tid})     => ViewTapChanger.render(tid),                'accessTesting');
Router.register('relaytest',                      ()          => ViewRelayTest.render(),                    'accessTesting');
Router.register('relaytest/:woid',                ({woid})    => { const wo = DB.find('workOrders', woid); ViewRelayTest.render(wo ? wo.transformerId : woid); }, 'accessTesting');
Router.register('thermal',                        ()          => ViewThermal.render(),                      'accessTesting');
Router.register('thermal/:tid',                   ({tid})     => ViewThermal.render(tid),                   'accessTesting');
Router.register('noisevib',                       ()          => ViewNoiseVib.render(),                     'accessTesting');
Router.register('noisevib/:tid',                  ({tid})     => ViewNoiseVib.render(tid),                  'accessTesting');
Router.register('energymeter',                    ()          => ViewEnergyMeter.render(),                  'accessTesting');
Router.register('energymeter/:tid',               ({tid})     => ViewEnergyMeter.render(tid),               'accessTesting');
Router.register('loadprofile',                    ()          => ViewLoadProfile.render(),                  'accessTesting');
Router.register('loadprofile/:tid',               ({tid})     => ViewLoadProfile.render(tid),               'accessTesting');
Router.register('shortcircuit',                   ()          => ViewShortCircuit.render(),                 'accessTesting');
Router.register('shortcircuit/:id',               ({id})      => ViewShortCircuit.render({id}),             'accessTesting');
Router.register('protectionsettings',             ()          => ViewProtectionSettings.render(),           'accessTesting');
Router.register('protectionsettings/:id',         ({id})      => ViewProtectionSettings.render({id}),       'accessTesting');
Router.register('bushingtest',                    ()          => ViewBushingTest.render(),                  'accessTesting');
Router.register('bushingtest/:id',                ({id})      => ViewBushingTest.render({id}),              'accessTesting');
Router.register('pdtest',                         ()          => ViewPDTest.render(),                       'accessTesting');
Router.register('pdtest/:id',                     ({id})      => ViewPDTest.render({id}),                   'accessTesting');
Router.register('dielectrictest',                 ()          => ViewDielectricTest.render(),               'accessTesting');
Router.register('dielectrictest/:id',             ({id})      => ViewDielectricTest.render({id}),           'accessTesting');
Router.register('efficiencycalc',                 ()          => ViewEfficiencyCalc.render(),               'accessTesting');
Router.register('failureanalysis',                ()          => ViewFailureAnalysis.render(),              'manageHealthIndex');
Router.register('failureanalysis/:tid',           ({tid})     => ViewFailureAnalysis.render(tid),           'manageHealthIndex');

// ── Oil Operations ────────────────────────────────────────────────────────────
Router.register('oillog',                         ()          => ViewOilLog.render());
Router.register('oillog/:tid',                    ({tid})     => ViewOilLog.render(tid));
Router.register('oilquality',                     ()          => ViewOilQuality.render(),                   'manageOilOps');
Router.register('oilquality/:id',                 ({id})      => ViewOilQuality.render({id}),               'manageOilOps');
Router.register('oiltreatment',                   ()          => ViewOilTreatment.render(),                 'manageOilOps');
Router.register('oiltreatment/:tid',              ({tid})     => ViewOilTreatment.render(tid),              'manageOilOps');

// ── Complaints ────────────────────────────────────────────────────────────────
Router.register('complaints',                     ()          => ViewComplaints.render());
Router.register('complaints/:id',                 ({id})      => ViewComplaints.renderDetail(id));

// ── Quality & Defects ─────────────────────────────────────────────────────────
Router.register('defects',                        ()          => ViewDefects.render(),                      'manageDefects');
Router.register('defects/:woid',                  ({woid})    => ViewDefects.render(woid),                  'manageDefects');
Router.register('punchlist',                      ()          => ViewPunchList.render(),                    'manageQuality');
Router.register('punchlist/:woid',                ({woid})    => ViewPunchList.render(woid),                'manageQuality');
Router.register('deviations',                     ()          => ViewDeviation.render(),                    'manageDefects');
Router.register('deviations/:woid',               ({woid})    => ViewDeviation.renderForWorkOrder(woid),    'manageDefects');
Router.register('envgates',                       ()          => ViewEnvGates.render(),                     'accessSafety');
Router.register('signatures',                     ()          => ViewSignatures.render(null),               'accessSignatures');
Router.register('signatures/:woid',               ({woid})    => ViewSignatures.render(woid),               'accessSignatures');

// ── Safety & Compliance ───────────────────────────────────────────────────────
Router.register('ptw',                            ()          => ViewPTW.render(),                          'accessPTW');
Router.register('ptw/:woid',                      ({woid})    => ViewPTW.renderForWorkOrder(woid),          'accessPTW');
Router.register('loto',                           ()          => ViewLOTO.render(),                         'manageLOTO');
Router.register('loto/:permitId',                 ({permitId}) => ViewLOTO.render(permitId),                'manageLOTO');
Router.register('incidents',                      ()          => ViewIncidents.render(),                    'accessSafety');
Router.register('riskassessment',                 ()          => ViewRiskAssessment.render(),               'accessSafety');
Router.register('riskassessment/:woid',           ({woid})    => ViewRiskAssessment.render(woid),           'accessSafety');
Router.register('riskassessment/detail/:id',      ({id})      => ViewRiskAssessment.renderDetail(id),       'accessSafety');
Router.register('hotwork',                        ()          => ViewHotWork.render(),                      'manageSafety');
Router.register('hotwork/:pid',                   ({pid})     => ViewHotWork.render(pid),                   'manageSafety');
Router.register('toolboxtalk',                    ()          => ViewToolboxTalk.render(),                  'manageSafety');
Router.register('toolboxtalk/:pid',               ({pid})     => ViewToolboxTalk.render(pid),               'manageSafety');
Router.register('toolboxtalk/view/:id',           ({id})      => ViewToolboxTalk.renderDetail(id),          'manageSafety');
Router.register('attendance',                     ()          => ViewAttendance.render(),                   'manageSafety');
Router.register('visitors',                       ()          => ViewVisitors.render(),                     'manageSafety');
Router.register('visitors/:pid',                  ({pid})     => ViewVisitors.render(pid),                  'manageSafety');
Router.register('training',                       ()          => ViewTraining.render(),                     'manageSafety');

// ── Field Operations ──────────────────────────────────────────────────────────
Router.register('dailyreport',                    ()          => ViewDailyReport.render(),                  'manageOperations');
Router.register('dailyreport/:pid',               ({pid})     => ViewDailyReport.render(pid),               'manageOperations');
Router.register('dailyreport/view/:id',           ({id})      => ViewDailyReport.renderDetail(id),          'manageOperations');
Router.register('shifthandover',                  ()          => ViewShiftHandover.render(),                'manageOperations');
Router.register('shifthandover/:pid',             ({pid})     => ViewShiftHandover.render(pid),             'manageOperations');
Router.register('shifthandover/view/:id',         ({id})      => ViewShiftHandover.renderDetail(id),        'manageOperations');
Router.register('weatherlog',                     ()          => ViewWeatherLog.render(),                   'accessOperations');
Router.register('weatherlog/:pid',                ({pid})     => ViewWeatherLog.render(pid),                'accessOperations');
Router.register('alarmmanager',                   ()          => ViewAlarmManager.render(),                 'accessOperations');
Router.register('alarmmanager/:tid',              ({tid})     => ViewAlarmManager.render(tid),              'accessOperations');
Router.register('qrmanager',                      ()          => ViewQRManager.render(),                    'manageOperations');
Router.register('substation',                     ()          => ViewSubstation.render(),                   'manageOperations');
Router.register('substation/:pid',                ({pid})     => ViewSubstation.render(pid),                'manageOperations');

// ── Asset & Resource Management ───────────────────────────────────────────────
Router.register('equipment',                      ()          => ViewEquipment.render(),                    'accessAssets');
Router.register('calibration',                    ()          => ViewCalibration.render(),                  'accessAssets');
Router.register('spareparts',                     ()          => ViewSpareParts.render(),                   'manageAssets');
Router.register('spareparts/:tid',                ({tid})     => ViewSpareParts.render(tid),                'manageAssets');
Router.register('materials',                      ()          => ViewMaterials.render(),                    'manageAssets');
Router.register('tandp-inventory',                ()          => ViewTandPInventory.render(),               'manageAssets');
Router.register('warranty',                       ()          => ViewWarranty.render(),                     'manageAssets');
Router.register('warranty/:tid',                  ({tid})     => ViewWarranty.render(tid),                  'manageAssets');
Router.register('procurement',                    ()          => ViewProcurement.render(),                  'manageProcurement');
Router.register('procurement/:pid',               ({pid})     => ViewProcurement.render(pid),               'manageProcurement');
Router.register('costtracker',                    ()          => ViewCostTracker.render(),                  'manageCosts');
Router.register('costtracker/:pid',               ({pid})     => ViewCostTracker.render(pid),               'manageCosts');

// ── Reports & Handover ────────────────────────────────────────────────────────
Router.register('reports',                        ()          => ViewReports.render(),                      'viewReports');
Router.register('performancereport',              ()          => ViewPerformanceReport.render(),            'manageReports');
Router.register('performancereport/:tid',         ({tid})     => ViewPerformanceReport.render(tid),         'manageReports');
Router.register('handoverreport',                 ()          => ViewHandoverReport.render(),               'viewHandover');
Router.register('handoverreport/:pid',            ({pid})     => ViewHandoverReport.render(pid),            'viewHandover');
Router.register('workcertificate',                ()          => ViewWorkCertificate.render(),              'viewHandover');
Router.register('workcertificate/:woid',          ({woid})    => ViewWorkCertificate.render(woid),          'viewHandover');

// ── Factory Dispatch Data ─────────────────────────────────────────────────────
Router.register('dispatchdata',                   ()          => ViewDispatchData.render(),                'viewDispatchData');
Router.register('dispatchdata/:tid',              ({tid})     => ViewDispatchData.render(tid),             'viewDispatchData');

// ── Commissioning Phase Workflows ─────────────────────────────────────────────
Router.register('transportationlog',              ()          => ViewTransportationLog.render());
Router.register('transportationlog/:tid',         ({tid})     => ViewTransportationLog.render(tid));
Router.register('receiptinspection',              ()          => ViewReceiptInspection.render());
Router.register('receiptinspection/:tid',         ({tid})     => ViewReceiptInspection.render(tid));
Router.register('foundation-checks',              ()          => ViewFoundationCheck.render());
Router.register('foundation-checks/:tid',         ({tid})     => ViewFoundationCheck.renderForTransformer(tid));
Router.register('tank-checks',                    ()          => ViewTankCheck.render());
Router.register('tank-checks/:tid',               ({tid})     => ViewTankCheck.render(tid));
Router.register('erectionlog',                    ()          => ViewErectionLog.render(),                  'manageTransformers');
Router.register('erectionlog/:tid',               ({tid})     => ViewErectionLog.render(tid),               'manageTransformers');
Router.register('erectiondevicechecks',           ()          => ViewErectionDeviceChecks.render(),         'accessTesting');
Router.register('erectiondevicechecks/:tid',      ({tid})     => ViewErectionDeviceChecks.render(tid),      'accessTesting');
Router.register('vacuumprocessing',               ()          => ViewVacuumProcessing.render(),             'accessTesting');
Router.register('vacuumprocessing/:tid',          ({tid})     => ViewVacuumProcessing.render(tid),          'accessTesting');
Router.register('precommtests',                   ()          => ViewPreCommTests.render(),                 'accessTesting');
Router.register('precommtests/:tid',              ({tid})     => ViewPreCommTests.render(tid),              'accessTesting');
Router.register('commissioningchecklist',         ()          => ViewCommissioningChecklist.render(),       'accessTesting');
Router.register('commissioningchecklist/:tid',    ({tid})     => ViewCommissioningChecklist.render(tid),    'accessTesting');
Router.register('tpchecks',                       ()          => ViewTPChecks.render(),                     'accessTesting');
Router.register('tpchecks/:tid',                  ({tid})     => ViewTPChecks.render(tid),                  'accessTesting');
Router.register('postcommissioninglog',           ()          => ViewPostCommissioningLog.render(),         'accessTesting');
Router.register('postcommissioninglog/:tid',      ({tid})     => ViewPostCommissioningLog.render(tid),      'accessTesting');
Router.register('charging-clearances',            ()          => ViewChargingClearance.render(),            'accessSafety');
Router.register('charging-clearances/:tid',       ({tid})     => ViewChargingClearance.renderForTransformer(tid), 'accessSafety');
Router.register('post-charging',                  ()          => ViewPostCharging.render(),                 'accessTesting');
Router.register('post-charging/:tid',             ({tid})     => ViewPostCharging.renderForTransformer(tid),'accessTesting');

/* ── Login form ───────────────────────────────────────────────────────── */
document.getElementById('login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const email    = document.getElementById('login-email').value;
  const pass     = document.getElementById('login-password').value;
  const remember = document.getElementById('login-remember')?.checked ?? false;
  const err      = document.getElementById('login-error');
  const otpGroup = document.getElementById('login-otp-group');
  const otp      = document.getElementById('login-otp');
  const btn      = e.target.querySelector('button[type="submit"]');
  btn.disabled = true; btn.textContent = 'Signing in…';
  const result = await Auth.login(email, pass, remember, otp.value.trim());   // v3: async (PBKDF2 verify)
  btn.disabled = false; btn.textContent = 'Sign In';
  if (result.ok) {
    err.classList.add('hidden');
    otp.value = ''; otp.required = false; otpGroup.classList.add('hidden');
    if (result.reload) {
      try { sessionStorage.setItem('tfsp_just_signed_in', '1'); } catch (e) {}
      history.replaceState(null, '', location.pathname + location.search + '#/dashboard');
      location.reload();
      return;
    }
    let syncError = null;
    try { await ViewSync.pullFromServer(); }
    catch (error) { syncError = error.message || 'Server records could not be loaded.'; }
    Router.navigate('/dashboard', true);
    Router.dispatch();
    if (syncError) toast(`Server records could not be loaded: ${syncError}`, 'danger', 7000);
    _scheduleSync(0);
    App.afterSignIn();
  } else {
    err.textContent = result.error;
    err.classList.remove('hidden');
    // Two-step login: the server asks for the code only once the password is right.
    const needsCode = result.code === 'MFA_REQUIRED';
    if (needsCode && otpGroup.classList.contains('hidden')) err.textContent = 'Enter the 6-digit code from your authenticator app.';
    otp.value = ''; otp.required = needsCode; otpGroup.classList.toggle('hidden', !needsCode);
    (needsCode ? otp : document.getElementById('login-password')).focus();
  }
});

// Demo account buttons — fill credentials and auto-submit
document.querySelectorAll('.demo-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.getElementById('login-email').value    = btn.dataset.email;
    document.getElementById('login-password').value = btn.dataset.pass;
    document.getElementById('login-form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
  });
});

// Logout
document.getElementById('logout-btn').addEventListener('click', async () => {
  // Order matters. Clear the session first, then wipe what is on screen, then
  // reload. Hiding #app-shell is not enough on its own: it only sets
  // display:none, so the previous user's rendered records — and their name in
  // the footer — stay in the DOM for whoever picks the tablet up next.
  let ended;
  try { ended = Auth.logout(); } catch (e) { console.error('TFSP: logout failed', e); }
  try {
    ['main-content', 'user-chip', 'breadcrumb', 'sidebar-nav'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = '';
    });
    document.getElementById('db-fault-bar')?.remove();
    Modal.close();
    // The reload below would wipe whatever the next person has typed by then.
    document.getElementById('login-form').classList.add('hidden');
    App.showLogin();
  } catch (e) { console.error('TFSP: logout cleanup failed', e); }
  await ended;
  // Full reload drops any in-memory state a view still holds. Data lives in
  // storage, so nothing is lost by it.
  try {
    location.replace(location.pathname + location.search);
  } catch (e) {
    location.hash = '';
    location.reload();
  }
});

// Modal close — Esc / backdrop / ✕ go through the unsaved-changes guard
document.getElementById('modal-close').addEventListener('click', () => Modal.requestClose());
document.getElementById('modal-overlay').addEventListener('click', e => {
  if (e.target.id === 'modal-overlay') Modal.requestClose();
});
// Any user edit inside the modal marks the form dirty
document.getElementById('modal-body').addEventListener('input', () => { Modal._dirty = true; });

// Sidebar toggle — desktop: icon-only collapse | mobile: overlay
document.getElementById('sidebar-toggle').addEventListener('click', () => {
  const sidebar = document.getElementById('sidebar');
  const isMobile = window.innerWidth <= 768;
  if (isMobile) {
    sidebar.classList.toggle('mobile-open');
    // Create / remove backdrop
    let bd = document.getElementById('sidebar-backdrop');
    if (sidebar.classList.contains('mobile-open')) {
      if (!bd) {
        bd = document.createElement('div');
        bd.id = 'sidebar-backdrop';
        bd.className = 'sidebar-backdrop active';
        bd.addEventListener('click', () => {
          sidebar.classList.remove('mobile-open');
          bd.remove();
        });
        document.body.appendChild(bd);
      }
    } else {
      bd?.remove();
    }
  } else if (window.innerWidth <= 1024) {
    // Tablet band: the rail is the default, so the toggle expands it.
    sidebar.classList.toggle('expanded');
  } else {
    sidebar.classList.toggle('collapsed');
  }
});

// Reconcile sidebar state across breakpoints. Without this, rotating a tablet
// with the drawer open left an orphaned .mobile-open and a stale backdrop that
// the next toggle stacked .collapsed on top of.
(() => {
  const mqMobile = window.matchMedia('(max-width: 768px)');
  const mqTablet = window.matchMedia('(min-width: 769px) and (max-width: 1024px)');
  const reconcile = () => {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    if (!mqMobile.matches) {
      sidebar.classList.remove('mobile-open');
      document.getElementById('sidebar-backdrop')?.remove();
    }
    // .collapsed is a desktop-only concept; .expanded is tablet-only.
    if (mqTablet.matches) sidebar.classList.remove('collapsed');
    else sidebar.classList.remove('expanded');
  };
  try {
    mqMobile.addEventListener('change', reconcile);
    mqTablet.addEventListener('change', reconcile);
  } catch (e) { /* older browsers: state simply persists as before */ }
})();
// Close mobile sidebar on navigation.
// Driven by hashchange rather than by wrapping Router.navigate: nav items are
// real <a href="#/…"> links (for keyboard access), so they change the hash
// without going through navigate(). This also closes the drawer on Back/Forward.
window.addEventListener('hashchange', () => {
  if (window.innerWidth > 768) return;
  document.getElementById('sidebar')?.classList.remove('mobile-open');
  document.getElementById('sidebar-backdrop')?.remove();
});

// Keyboard shortcuts
document.addEventListener('keydown', e => {
  const inInput = ['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName);

  // Keep Tab inside an open dialog.
  Modal._trapFocus(e);

  // Ctrl+/ or Ctrl+B → focus nav search
  if ((e.ctrlKey || e.metaKey) && (e.key === '/' || e.key === 'b')) {
    e.preventDefault();
    const inp = document.getElementById('nav-search-input');
    if (inp) { inp.focus(); inp.select(); }
  }
  // Escape → clear nav search or close modal (guarded against unsaved edits)
  if (e.key === 'Escape') {
    const inp = document.getElementById('nav-search-input');
    if (inp && inp.value) { inp.value = ''; App.renderSidebar(); return; }
    Modal.requestClose();
  }
  // ? → keyboard shortcuts help (not in input fields)
  if (e.key === '?' && !inInput && !e.ctrlKey && !e.metaKey) {
    App.showShortcuts();
  }
  // Alt+D/W/T/P → quick navigation
  if (e.altKey && !inInput) {
    const navMap = { d: '/dashboard', w: '/workorders', t: '/transformers', p: '/projects' };
    const dest = navMap[e.key.toLowerCase()];
    if (dest) { e.preventDefault(); Router.navigate(dest); }
  }
});

/* ── FormValidator ────────────────────────────────────────────────────── */
/**
 * Client-side form validation utility.
 *
 * Usage:  if (!FormValidator.validate('#my-form')) return;
 *
 * data-* attributes on <input|select|textarea>:
 *   data-required            — must not be empty
 *   data-email               — must be valid email
 *   data-min-length="N"      — min chars
 *   data-max-length="N"      — max chars
 *   data-min="N"             — min numeric value
 *   data-max="N"             — max numeric value
 *   data-pattern="regex"     — must match
 *   data-pattern-msg="..."   — custom pattern error message
 *   data-match="#selector"   — must equal another field
 *   data-label="..."         — field name used in error messages
 *
 * Markup: wrap each field in <div class="form-group">
 *   and add <span class="form-error"></span> inside.
 */
const FormValidator = {
  validate(formOrSelector) {
    const form = typeof formOrSelector === 'string'
      ? document.querySelector(formOrSelector) : formOrSelector;
    if (!form) return true;
    FormValidator.clearErrors(form);
    const ATTRS = [
      'data-required','data-email','data-min','data-max',
      'data-min-length','data-max-length','data-pattern','data-match',
    ];
    const sel = ['input','select','textarea'].flatMap(t =>
      ATTRS.map(a => `${t}[${a}]`)
    ).join(',');
    let firstErr = null, allOk = true;
    form.querySelectorAll(sel).forEach(f => {
      const val = f.value.trim();
      const lbl = f.dataset.label || f.getAttribute('name') || f.id || 'Field';
      let err = '';
      if      (f.hasAttribute('data-required') && !val)
                err = `${lbl} is required.`;
      else if (f.hasAttribute('data-email') && val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val))
                err = `${lbl} must be a valid email address.`;
      else if (f.dataset.minLength && val.length < +f.dataset.minLength)
                err = `${lbl} must be at least ${f.dataset.minLength} characters.`;
      else if (f.dataset.maxLength && val.length > +f.dataset.maxLength)
                err = `${lbl} must not exceed ${f.dataset.maxLength} characters.`;
      else if (f.dataset.min !== undefined && f.dataset.min !== '' && val !== '' && +val < +f.dataset.min)
                err = `${lbl} must be at least ${f.dataset.min}.`;
      else if (f.dataset.max !== undefined && f.dataset.max !== '' && val !== '' && +val > +f.dataset.max)
                err = `${lbl} must not exceed ${f.dataset.max}.`;
      else if (f.dataset.pattern && val && !new RegExp(f.dataset.pattern).test(val))
                err = f.dataset.patternMsg || `${lbl} format is invalid.`;
      else if (f.dataset.match) {
        const other = form.querySelector(f.dataset.match);
        if (other && val !== other.value.trim()) err = `${lbl} does not match.`;
      }
      if (err) {
        FormValidator._markError(f, err);
        if (!firstErr) firstErr = f;
        allOk = false;
      } else if (val) {
        FormValidator._markOk(f);
      }
    });
    if (firstErr) { try { firstErr.focus(); } catch(e){} }
    return allOk;
  },
  clearErrors(formOrSelector) {
    const form = typeof formOrSelector === 'string'
      ? document.querySelector(formOrSelector) : formOrSelector;
    if (!form) return;
    form.querySelectorAll('.form-group.is-error,.form-group.is-success')
        .forEach(g => g.classList.remove('is-error','is-success'));
    form.querySelectorAll('.form-error').forEach(el => { el.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach(el => {
      el.removeAttribute('aria-invalid');
      el.removeAttribute('aria-describedby');
    });
  },
  _markError(field, msg) {
    const g = field.closest('.form-group');
    if (!g) return;
    g.classList.add('is-error'); g.classList.remove('is-success');
    // No view renders a .form-error span, so this used to discard every
    // message and leave a red border as the only (colour-only) signal.
    // Create it on demand and wire it up for assistive tech.
    let e = g.querySelector('.form-error');
    if (!e) {
      e = document.createElement('span');
      e.className = 'form-error';
      e.id = 'err-' + (field.id || field.name || Math.random().toString(36).slice(2, 8));
      g.appendChild(e);
    }
    e.textContent = msg;
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', e.id);
  },
  _markOk(field) {
    const g = field.closest('.form-group');
    if (!g) return;
    g.classList.remove('is-error'); g.classList.add('is-success');
    const e = g.querySelector('.form-error');
    if (e) e.textContent = '';
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
  },
};

/* ── Network online / offline status bar ─────────────────────────────── */
function _syncQueueCount() {
  try { return DB.filter('actionQueue', a => a.status === 'PENDING').length; } catch(e) { return 0; }
}
function _syncFailedCount() {
  try { return DB.filter('actionQueue', a => a.status === 'FAILED').length; } catch(e) { return 0; }
}
function _syncProcessingCount() {
  try { return DB.filter('actionQueue', a => a.status === 'PROCESSING').length; } catch(e) { return 0; }
}
function _updateSyncBadge() {
  const ind = document.getElementById('sync-indicator');
  if (!ind) return;
  const q = _syncQueueCount();
  const failed = _syncFailedCount();
  const processing = _syncProcessingCount();
  // Failed actions used to be invisible here: the badge counted only PENDING,
  // so an action moving to FAILED made the number go *down* and a failure was
  // indistinguishable from a successful sync.
  const total = q + failed + processing;
  ind.title = failed > 0
    ? `${failed} change${failed > 1 ? 's' : ''} failed to sync — open Sync Queue`
    : (processing > 0 ? `${processing} change${processing > 1 ? 's' : ''} syncing`
      : q > 0 ? `${q} change${q > 1 ? 's' : ''} waiting to sync` : 'All changes saved locally');
  ind.classList.toggle('has-failed', failed > 0);
  const label = ind.querySelector('span');
  if (label) label.textContent = failed ? 'Sync failed' : processing ? 'Syncing' : q ? 'Pending sync' : 'Saved';
  ind.setAttribute('aria-label', 'Open Sync Queue. ' + ind.title);
  let sr = ind.querySelector('.sr-only');
  if (!sr) { sr = document.createElement('span'); sr.className = 'sr-only'; ind.appendChild(sr); }
  sr.textContent = ind.title;   // title alone is never announced
  let badge = ind.querySelector('.sync-count');
  if (total > 0) {
    if (!badge) { badge = document.createElement('span'); badge.className = 'sync-count'; ind.appendChild(badge); }
    badge.textContent = total > 99 ? '99+' : total;
  } else if (badge) {
    badge.remove();
  }
}
function _setNetwork(online) {
  const bar = document.getElementById('network-bar');
  if (!bar) return;
  clearTimeout(bar._hideTimer);
  clearInterval(bar._offlineInterval);
  if (online) {
    const q = _syncQueueCount() + _syncFailedCount() + _syncProcessingCount();
    // A sync starts by itself when the connection returns and this bar is drawn
    // again when it ends. Until then the data is only on the tablet, so say how
    // much is still waiting and link to it.
    bar.innerHTML = q > 0
      ? `<span>✓ Back online — ${q} change${q > 1 ? 's' : ''} waiting to sync. <a href="#/sync">Open Sync Queue</a></span>`
      : `<span>✓ Back online — all changes synced.</span>`;
    bar.className = 'network-bar online';
    bar.style.display = '';
    // Keep a pending queue on screen: it is an action the user still has to take.
    if (q === 0) bar._hideTimer = setTimeout(() => { bar.style.display = 'none'; }, 4500);
  } else {
    const _refreshBar = () => {
      const q = _syncQueueCount();
      const qTxt = q > 0 ? ` · ${q} change${q > 1 ? 's' : ''} queued` : '';
      bar.innerHTML = `<span>⚠ Offline — changes saved locally${qTxt}.</span>`;
    };
    _refreshBar();
    bar.className = 'network-bar offline';
    bar.style.display = '';
    bar._offlineInterval = setInterval(() => {
      if (navigator.onLine) { clearInterval(bar._offlineInterval); return; }
      _refreshBar();
    }, 30000);
  }
  _updateSyncBadge();
}
window.addEventListener('online',  () => _setNetwork(true));
window.addEventListener('offline', () => _setNetwork(false));
if (!navigator.onLine) _setNetwork(false);

/* ── PWA Install prompt ───────────────────────────────────────────────── */
let _installPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  _installPrompt = e;
  const bar = document.getElementById('pwa-install-bar');
  if (bar) bar.style.display = 'flex';
});
App.installPWA = function() {
  if (!_installPrompt) return;
  _installPrompt.prompt();
  _installPrompt.userChoice.then(() => {
    _installPrompt = null;
    const bar = document.getElementById('pwa-install-bar');
    if (bar) bar.style.display = 'none';
  });
};

/* ── Keyboard shortcuts dialog ────────────────────────────────────────── */
App.showShortcuts = function() {
  Modal.open('Keyboard Shortcuts', `
    <table class="shortcuts-table">
      <tbody>
        <tr class="shortcuts-section-head"><td colspan="2">Navigation</td></tr>
        <tr><td><kbd>Alt</kbd>+<kbd>D</kbd></td><td>Dashboard</td></tr>
        <tr><td><kbd>Alt</kbd>+<kbd>W</kbd></td><td>Work Orders</td></tr>
        <tr><td><kbd>Alt</kbd>+<kbd>T</kbd></td><td>Transformers</td></tr>
        <tr><td><kbd>Alt</kbd>+<kbd>P</kbd></td><td>Projects</td></tr>
        <tr class="shortcuts-section-head"><td colspan="2">Search</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>K</kbd></td><td>Open global search</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>B</kbd></td><td>Focus sidebar search</td></tr>
        <tr class="shortcuts-section-head"><td colspan="2">General</td></tr>
        <tr><td><kbd>Esc</kbd></td><td>Close modal / clear search</td></tr>
        <tr><td><kbd>?</kbd></td><td>Show this shortcuts dialog</td></tr>
      </tbody>
    </table>`);
};

/* ── Wire sync queue to DB mutations ──────────────────────────────────── */
function _scheduleSync(delay = 500) {
  clearTimeout(window._tfspAutoSync);
  window._tfspAutoSync = setTimeout(async () => {
    try { await ViewSync.syncNow(); }        // plans its own retry when it could not finish
    catch (e) { console.warn('Automatic sync failed', e); }
  }, delay);
}
/* Send waiting changes and fetch other people's. Only for a live, signed-in user. */
async function _backgroundSync() {
  if (!navigator.onLine || !Auth.isAuthenticated() || !Auth.currentUser()?.tenantId) return;
  try { await ViewSync.refresh(); } catch (e) { console.warn('Background sync failed', e); }
}
window.addEventListener('online', async () => { await _backgroundSync(); if (navigator.onLine) _setNetwork(true); });
setInterval(() => { if (document.visibilityState === 'visible') _backgroundSync(); }, 5 * 60 * 1000);

onMutation((op, table, id, data) => {
  if (RecordLocalOnly.includes(table)) return;      // stays on this device
  try {
    ViewSync.enqueue(table, op, data ? { id, ...data } : { id });
  } catch(e) { console.error('TFSP: change could not be queued for sync', e); }
  // The badge previously refreshed only on a network change, so saving a record
  // never updated the pending count the user was looking at.
  try { _updateSyncBadge(); } catch(e) {}
  if (typeof TFSPApi !== 'undefined' && TFSPApi.enabled()) _scheduleSync();
});

/* ── v5: standards-driven alerting ────────────────────────────────────────
   New DGA samples and oil tests are auto-screened by the standards engine;
   breaches raise a notification and an on-screen alert immediately. */
onMutation((op, table, id, data) => {
  if (op !== 'INSERT' || !data) return;
  try {
    if (table === 'dgaReadings') {
      const std = TransformerStandards.classifyDGA(data);
      if (std.condition >= 3) {
        const tx = Transformers.find(data.transformerId);
        Notifications.add('INFO',
          `DGA Condition ${std.condition} on ${tx?.tagNumber || 'unit'} — ${std.drivers.join(', ')} elevated, TDCG ${std.tdcg} ppm. IEEE C57.104: shorten sampling, plan investigation.`,
          data.transformerId, 'Transformer', '/dga');
        Notifications.updateBadge();
        toast(`⚠ DGA Condition ${std.condition} — ${std.drivers.join(', ')} elevated on ${tx?.tagNumber || 'unit'}`, 'danger', 7000);
      }
    }
    if (table === 'oilQualityTests') {
      const tx = Transformers.find(data.transformerId);
      const a = TransformerStandards.assessOil({
        bdvKv: parseFloat(data.bdvAvgKv), waterPpm: parseFloat(data.waterPpm),
        acidity: parseFloat(data.tanMgkohG), ddf90: parseFloat(data.tanDelta90),
      }, tx ? parseFloat(tx.kvPrimary) : null);
      if (a.overall === 'POOR') {
        Notifications.add('INFO',
          `Oil quality POOR on ${tx?.tagNumber || 'unit'} (IEC 60422 Cat. ${a.category}) — ${Object.values(a.params).filter(p => p.status === 'POOR').map(p => p.label).join(', ')} out of limits. Recondition/reclaim review required.`,
          data.transformerId, 'Transformer', '/oilquality');
        Notifications.updateBadge();
        toast(`⚠ Oil POOR on ${tx?.tagNumber || 'unit'} — IEC 60422 action required`, 'danger', 7000);
      }
    }
  } catch (e) { /* alerting must never break a save */ }
});

/* ── v5: global error telemetry ───────────────────────────────────────────
   Uncaught errors are captured to the errorLog table (newest 100) so field
   incidents are diagnosable after the fact from Data & Backup. */
(function initErrorTelemetry() {
  let _logging = false;                      // re-entrancy guard
  function logError(message, source) {
    if (_logging) return;
    _logging = true;
    try {
      const rec = { message: String(message).slice(0, 400), source: String(source || '').slice(0, 200),
                    at: new Date().toISOString(), user: (Auth.currentUser()?.email) || null };
      DB.insert('errorLog', rec);
      const all = DB.all('errorLog');
      if (all.length > 100) {
        all.sort((a, b) => (a.at || '').localeCompare(b.at || ''))
           .slice(0, all.length - 100).forEach(r => DB.delete('errorLog', r.id));
      }
    } catch (e) {} finally { _logging = false; }
  }
  // A StepLockedError is an expected business rule (already shown to the user as a toast), not a fault.
  window.addEventListener('error', e => {
    if (e.error && e.error.stepLock) { e.preventDefault(); return; }
    logError(e.message, (e.filename || '') + ':' + (e.lineno || ''));
  });
  window.addEventListener('unhandledrejection', e => {
    if (e.reason && e.reason.stepLock) { e.preventDefault(); return; }
    logError(e.reason && e.reason.message ? e.reason.message : String(e.reason), 'unhandled promise');
  });
})();

/* ── Sync indicator pulse when saving ────────────────────────────────── */
(function patchDBforIndicator() {
  const origSave = saveStore;
  // We can't easily patch saveStore from here, so we use the mutation hook
  onMutation(() => {
    const ind = document.getElementById('sync-indicator');
    if (!ind) return;
    ind.classList.add('syncing');
    clearTimeout(ind._t);
    ind._t = setTimeout(() => ind.classList.remove('syncing'), 800);
  });
})();

/* ── Init ─────────────────────────────────────────────────────────────── */
(async function init() {
  await DB.ready();   // v4: on the IndexedDB backend the store loads async
  if (Auth.isAuthenticated()) {
    let pullError = null;
    ViewSync.prepareQueue();
    if (Auth.currentUser()?.tenantId) {
      try { await ViewSync.pullFromServer(); }
      catch (error) { pullError = error.message || 'Server records could not be loaded.'; }
    }
    App.showShell();
    if (!location.hash || location.hash === '#') {
      Router.navigate('/dashboard', true);
    }
    Router.dispatch();
    if (pullError) toast(`Server records could not be loaded: ${pullError}`, 'danger', 7000);
    if (Auth.currentUser()?.tenantId) _scheduleSync(0);   // changes left from the last visit
    let justSignedIn = false;
    try { justSignedIn = !!sessionStorage.getItem('tfsp_just_signed_in'); sessionStorage.removeItem('tfsp_just_signed_in'); } catch (e) {}
    if (justSignedIn) App.afterSignIn();
  } else {
    App.showLogin();
  }
  // v4: background-preload the remaining lazy view modules after first paint
  // so cross-view calls and full offline behaviour match the eager-load era.
  if (typeof LazyViews !== 'undefined') {
    setTimeout(() => { LazyViews.preloadAll(); }, 1200);
  }
})();
