/**
 * auth.js — Session management & permission matrix for Transformer FSP
 *
 * v3 upgrade:
 *  - Passwords stored as salted PBKDF2-SHA256 hashes (Web Crypto), never plaintext.
 *    Legacy plaintext credentials are upgraded transparently on first successful login.
 *  - Brute-force guard: 5 failed attempts per account locks login for 60 seconds.
 *  - Sessions carry lastActiveAt and renew on activity (sliding 8h idle window);
 *    "remember me" sessions expire after 30 days absolute.
 */

const Auth = (() => {
  const KEY      = 'tfsp_session';
  const PERM_KEY = 'tfsp_session_persist';
  const GUARD_KEY = 'tfsp_login_guard';
  const SESSION_TTL_MS  = 8 * 60 * 60 * 1000;        // 8h idle window
  const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;  // 30d absolute for "remember me"
  const MAX_FAILS    = 5;
  const LOCK_MS      = 60 * 1000;
  const PBKDF2_ITERS = 100000;

  /* ── Password hashing (Web Crypto PBKDF2-SHA256) ────────────────────── */
  // Stored format: pbkdf2$<iterations>$<saltHex>$<hashHex>
  const _hex = buf => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  const _unhex = hex => new Uint8Array((hex.match(/.{2}/g) || []).map(h => parseInt(h, 16)));

  function cryptoAvailable() {
    return typeof crypto !== 'undefined' && !!crypto.subtle;
  }

  async function _derive(password, saltBytes, iterations) {
    const keyMaterial = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
      keyMaterial, 256);
    return _hex(bits);
  }

  /** Hash a plaintext password into the v3 storage format. */
  async function hashPassword(password) {
    if (!cryptoAvailable()) throw new Error('A secure browser context is required to store passwords');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await _derive(password, salt, PBKDF2_ITERS);
    return `pbkdf2$${PBKDF2_ITERS}$${_hex(salt.buffer)}$${hash}`;
  }

  /** Verify a plaintext password against a stored v3 hash. */
  async function verifyPassword(password, stored) {
    try {
      const [scheme, iters, saltHex, hashHex] = String(stored).split('$');
      if (scheme !== 'pbkdf2' || !cryptoAvailable()) return false;
      const computed = await _derive(password, _unhex(saltHex), parseInt(iters, 10));
      return computed === hashHex;
    } catch (e) { return false; }
  }

  function isHashed(stored) { return String(stored || '').startsWith('pbkdf2$'); }

  /** Set a user's password (hashes before storing). */
  async function setPassword(userId, newPassword, actorId) {
    const hashed = await hashPassword(newPassword);
    Users.update(userId, { passwordHash: hashed }, actorId || userId);
    return true;
  }

  /* ── Brute-force guard ──────────────────────────────────────────────── */
  function _guard() {
    try { return JSON.parse(localStorage.getItem(GUARD_KEY)) || {}; } catch (e) { return {}; }
  }
  function _guardSave(g) { try { localStorage.setItem(GUARD_KEY, JSON.stringify(g)); } catch (e) {} }
  function _guardCheck(email) {
    const g = _guard()[email];
    if (g && g.lockedUntil && Date.now() < g.lockedUntil) {
      return Math.ceil((g.lockedUntil - Date.now()) / 1000);
    }
    return 0;
  }
  function _guardFail(email) {
    const g = _guard();
    const e = g[email] = g[email] || { fails: 0, lockedUntil: 0 };
    e.fails += 1;
    if (e.fails >= MAX_FAILS) { e.lockedUntil = Date.now() + LOCK_MS; e.fails = 0; }
    _guardSave(g);
    return e.lockedUntil > Date.now() ? Math.ceil((e.lockedUntil - Date.now()) / 1000) : 0;
  }
  function _guardClear(email) {
    const g = _guard();
    if (g[email]) { delete g[email]; _guardSave(g); }
  }

  /* ── All defined roles ──────────────────────────────────────────────── */
  const ALL_ROLES = [
    'ADMIN', 'PROJECT_MANAGER', 'SERVICE_MANAGER', 'PLANT_HEAD', 'MANUFACTURER_ENGINEER',
    'QA_INSPECTOR', 'CUSTOMER_REP', 'THIRD_PARTY_INSPECTOR',
    'SAFETY_OFFICER', 'VIEWER',
  ];

  /* ── Comprehensive permission matrix ────────────────────────────────── */
  /*
   * Each key maps to the roles that are ALLOWED to perform that action.
   * Routes and views reference these keys so permission logic lives here.
   */
  const PERMS = {
    // ── System Administration ─────────────────────────────────────────
    manageUsers:      ['ADMIN'],
    manageSettings:   ['ADMIN'],
    manageTemplates:  ['ADMIN'],
    manageSync:       ['ADMIN'],
    viewSync:         [...ALL_ROLES],
    viewAudit:        ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD'],

    // ── Project & Work Execution ──────────────────────────────────────
    manageProjects:     ['ADMIN', 'PROJECT_MANAGER', 'SERVICE_MANAGER', 'PLANT_HEAD'],
    manageTransformers: ['ADMIN', 'PROJECT_MANAGER', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER'],
    createWorkOrder:    ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER'],
    approveWorkOrder:   ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD'],
    updateStep:         ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR'],

    // ── Testing & Diagnostics ─────────────────────────────────────────
    // accessTesting: Engineers + QA + Third-Party. Core technical work.
    accessTesting:    ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'THIRD_PARTY_INSPECTOR'],
    addTestRecord:    ['ADMIN', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'THIRD_PARTY_INSPECTOR'],
    manageHealthIndex:['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR'],
    manageOilOps:     ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR'],

    // ── Quality & Defects ─────────────────────────────────────────────
    manageDefects:    ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR'],
    manageQuality:    ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR'],
    accessSignatures: ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'CUSTOMER_REP', 'THIRD_PARTY_INSPECTOR', 'PROJECT_MANAGER', 'PLANT_HEAD'],

    // ── Safety & Compliance ───────────────────────────────────────────
    accessPTW:        ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'SAFETY_OFFICER'],
    issuePTW:         ['ADMIN', 'SAFETY_OFFICER'],
    manageLOTO:       ['ADMIN', 'SAFETY_OFFICER', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER'],
    manageSafety:     ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'SAFETY_OFFICER'],
    accessSafety:     ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'SAFETY_OFFICER'],

    // ── Field Operations ──────────────────────────────────────────────
    manageOperations: ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER'],
    accessOperations: ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'SAFETY_OFFICER'],

    // ── Asset & Resource Management ───────────────────────────────────
    manageAssets:     ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER'],
    manageProcurement:['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD'],
    manageCosts:      ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD'],
    accessAssets:     ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'THIRD_PARTY_INSPECTOR'],

    // ── Reports & Handover ────────────────────────────────────────────
    viewReports:   ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR',
                    'CUSTOMER_REP', 'THIRD_PARTY_INSPECTOR', 'SAFETY_OFFICER', 'VIEWER'],
    viewHandover:  ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD', 'CUSTOMER_REP', 'QA_INSPECTOR'],
    manageReports: ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'THIRD_PARTY_INSPECTOR'],

    // ── Complaints ────────────────────────────────────────────────────
    // Any authenticated user may submit and view their own complaints.
    submitComplaint:   ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR',
                        'CUSTOMER_REP', 'THIRD_PARTY_INSPECTOR', 'SAFETY_OFFICER', 'VIEWER'],
    // Handlers who can acknowledge, review, escalate or reassign.
    manageComplaints:  ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD', 'QA_INSPECTOR', 'SAFETY_OFFICER', 'MANUFACTURER_ENGINEER'],
    // Senior oversight — see every complaint regardless of assignee.
    viewAllComplaints: ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD'],
    // Roles that can formally resolve, reject or close a complaint.
    resolveComplaints: ['ADMIN', 'SERVICE_MANAGER', 'PLANT_HEAD', 'QA_INSPECTOR', 'SAFETY_OFFICER', 'MANUFACTURER_ENGINEER'],

    // ── Dispatch & Factory Data ───────────────────────────────────────
    manageDispatchData: ['ADMIN', 'SERVICE_MANAGER', 'QA_INSPECTOR'],
    // Factory dispatch data is admin-level restricted per documentation
    viewDispatchData:   ['ADMIN', 'SERVICE_MANAGER', 'QA_INSPECTOR'],

    // ── Override/Authority ────────────────────────────────────────────
    // Can approve gate bypasses, dept-head overrides on erection/vacuum gates
    gateOverride:       ['ADMIN', 'PLANT_HEAD'],
  };

  /* ── Human-readable labels for UI ───────────────────────────────────── */
  const PERM_LABELS = {
    manageUsers:      'Manage Users & Accounts',
    manageSettings:   'System Settings',
    manageTemplates:  'Form Templates',
    manageSync:       'Data Sync',
    viewSync:         'View Sync Queue',
    viewAudit:        'View Audit Trail',
    manageProjects:   'Create / Edit Projects',
    manageTransformers:'Register / Edit Transformers',
    createWorkOrder:  'Create Work Orders',
    approveWorkOrder: 'Approve / Close Work Orders',
    updateStep:       'Execute WO Steps',
    accessTesting:    'Access Testing & Diagnostics',
    addTestRecord:    'Add Test Records',
    manageHealthIndex:'Health Index Assessments',
    manageOilOps:     'Oil Treatment & Quality',
    manageDefects:    'Defects / NCR Management',
    manageQuality:    'Quality Sign-off & Signatures',
    accessSignatures: 'Sign-off Chain Access',
    accessPTW:        'View Permits to Work',
    issuePTW:         'Issue / Close PTWs',
    manageLOTO:       'LOTO Procedures',
    manageSafety:     'Safety Management (Hot Work, Toolbox, etc.)',
    accessSafety:     'Access Safety & Incident Modules',
    manageOperations: 'Daily Reports, Shift Handover, Schedule',
    accessOperations: 'Access Field Operations Modules',
    manageAssets:     'Equipment, Spares & Materials',
    manageProcurement:'Procurement & Purchase Orders',
    manageCosts:      'Cost Tracker & Budgets',
    accessAssets:     'View Asset & Resource Modules',
    viewReports:      'View Reports & Analytics',
    viewHandover:     'Handover Reports & Work Certificates',
    manageReports:    'Performance & Technical Reports',
    submitComplaint:   'Submit Complaints',
    manageComplaints:  'Manage & Process Complaints',
    viewAllComplaints: 'View All Complaints',
    resolveComplaints: 'Resolve / Reject Complaints',
  };

  /* ── Session helpers ─────────────────────────────────────────────────── */
  async function login(email, password, remember = false, otp = '') {
    if (!cryptoAvailable()) return { ok: false, error: 'Open the app over HTTPS or localhost to sign in.' };
    const normEmail = email.trim().toLowerCase();
    if (typeof TFSPApi !== 'undefined' && TFSPApi.enabled()) {
      // From the moment the server answers, its cookie is the new person's while
      // the store may still be the previous one's: nothing may sync in between.
      const release = DB._holdSync();
      const before = DB.accountToken();
      let signedIn = false, reload = false;
      try {
        const remote = await TFSPApi.login(normEmail, password, otp);
        signedIn = true;
        DB._setServerAccount(remote);
        const user = await DB._useLiveUser(remote);
        const session = { userId: user.id, tenantId: user.tenantId, loginAt: now(), lastActiveAt: now(), remember, live: true };
        (remember ? localStorage : sessionStorage).setItem(remember ? PERM_KEY : KEY, JSON.stringify(session));
        if (remember) sessionStorage.removeItem(KEY); else localStorage.removeItem(PERM_KEY);
        // Somebody worked in this page before: start it afresh, so no timer,
        // request or half-filled view of theirs lives on. Sync stays on hold.
        reload = _pageUsed && DB.accountToken() !== before;
        return { ok: true, user, reload };
      } catch (error) {
        if (signedIn) {
          try { await TFSPApi.logout(); } catch (e) { console.error('TFSP: server session could not be ended', e); }
          DB._setServerAccount(null);
        }
        return { ok: false, code: error.code || null, error: error.message || 'Live sign-in failed.' };
      } finally {
        if (!reload) release();
      }
    }
    const lockSecs = _guardCheck(normEmail);
    if (lockSecs) return { ok: false, error: `Too many failed attempts. Try again in ${lockSecs}s.` };

    const user = Users.byEmail(normEmail);
    if (!user) { _guardFail(normEmail); return { ok: false, error: 'No account found with that email.' }; }
    if (!user.isActive) return { ok: false, error: 'Account is deactivated. Contact your administrator.' };

    let valid;
    if (isHashed(user.passwordHash)) {
      valid = await verifyPassword(password, user.passwordHash);
    } else {
      // Legacy plaintext credential — compare directly, then upgrade to a hash.
      valid = user.passwordHash === password;
      if (valid && cryptoAvailable()) {
        const upgraded = await hashPassword(password);
        Users.update(user.id, { passwordHash: upgraded }, user.id);
      }
    }
    if (!valid) {
      const locked = _guardFail(normEmail);
      return { ok: false, error: locked ? `Incorrect password. Account locked for ${locked}s.` : 'Incorrect password.' };
    }

    _guardClear(normEmail);
    const session = { userId: user.id, loginAt: now(), lastActiveAt: now(), remember };
    try {
      if (remember) {
        localStorage.setItem(PERM_KEY, JSON.stringify(session));
      } else {
        sessionStorage.setItem(KEY, JSON.stringify(session));
        localStorage.removeItem(PERM_KEY);
      }
    } catch (e) {
      console.error('TFSP: session could not be stored', e);
      return { ok: false, error: 'Browser storage is unavailable; cannot keep you signed in.' };
    }
    Users.update(user.id, { lastLoginAt: now() }, user.id);
    return { ok: true, user };
  }

  /* The local session ends at once. The promise settles when the server session
     has ended too, or after 3s: reloading earlier would cut that request off. */
  function logout() {
    let ended = Promise.resolve();
    // If another tab has signed somebody else in, the server session is theirs.
    let ours = true;
    try { ours = DB.accountReady(); } catch (e) {}
    if (ours && typeof TFSPApi !== 'undefined' && TFSPApi.enabled()) {
      ended = Promise.race([TFSPApi.logout().catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
      try { DB._setServerAccount(null); } catch (e) {}
    }
    _endLocalSession();
    return ended;
  }

  function _endLocalSession() {
    // Must never throw: the click handler's remaining steps (clearing the
    // screen, returning to login) used to be skipped entirely if storage was
    // unavailable, leaving the user apparently still signed in.
    try { sessionStorage.removeItem(KEY); } catch (e) { console.error('TFSP: session clear failed', e); }
    try { localStorage.removeItem(PERM_KEY); } catch (e) { console.error('TFSP: persistent session clear failed', e); }
    _lastTouch = 0;   // so a stale sliding-renewal timestamp cannot rewrite a session
  }

  let _lastTouch = 0;
  function _touchSession(s, persistent) {
    // Sliding renewal — write back at most once per minute to avoid storage churn.
    if (Date.now() - _lastTouch < 60 * 1000) return;
    _lastTouch = Date.now();
    s.lastActiveAt = now();
    try {
      (persistent ? localStorage : sessionStorage).setItem(persistent ? PERM_KEY : KEY, JSON.stringify(s));
    } catch (e) {}
  }

  function getSession() {
    try {
      const perm = localStorage.getItem(PERM_KEY);
      if (perm) {
        const s = JSON.parse(perm);
        if (s.loginAt && (Date.now() - new Date(s.loginAt).getTime()) > REMEMBER_TTL_MS) {
          localStorage.removeItem(PERM_KEY);
          return null;
        }
        _touchSession(s, true);
        return s;
      }
      const raw = sessionStorage.getItem(KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      const ref = s.lastActiveAt || s.loginAt;
      if (ref && (Date.now() - new Date(ref).getTime()) > SESSION_TTL_MS) {
        sessionStorage.removeItem(KEY);
        return null;
      }
      _touchSession(s, false);
      return s;
    } catch(e) { return null; }
  }

  let _pageUsed = false;   // somebody was signed in at some point since this page loaded
  function _validSession() {
    const s = getSession();
    if (!s) return null;
    const user = Users.find(s.userId);
    // The store belongs to another account now (signed in from another tab, or
    // reset). Only this tab's session ends; the server session is not ours to end.
    if (!user || (s.tenantId && s.tenantId !== user.tenantId)) { _endLocalSession(); return null; }
    if (user.isActive === false) { logout(); return null; }
    _pageUsed = true;
    return { session: s, user };
  }

  function isAuthenticated() { return !!_validSession(); }

  function currentUser() {
    const v = _validSession();
    return v ? v.user : null;
  }

  /* ── Permission checks ───────────────────────────────────────────────── */
  function can(roles) {
    const u = currentUser();
    if (!u) return false;
    if (!roles || roles.length === 0) return true;
    return roles.includes(u.role) || (u.extraRoles || []).some(role => role !== 'ADMIN' && roles.includes(role));
  }

  function canDo(perm) {
    if (!perm) return true;           // null = public to all authenticated users
    return can(PERMS[perm] || []);
  }

  /* ── Whose record is it ─────────────────────────────────────────────── */
  /* The server lets only the creator or an administrator delete a record, and
     never lets an author approve their own. Screens ask here first: a refused
     change would stay on the device as a failed item. A creator this device
     cannot recognise counts as somebody else. */
  function _did(rec, test) {
    const u = currentUser();
    return !!(u && rec) && DB.filter('auditTrail', a => a.entityId === rec.id && a.actorId === u.id).some(test);
  }

  function created(rec) {
    const u = currentUser();
    if (!u || !rec) return false;
    return !rec.serverVersion || [rec.createdById, rec.createdBy, rec.created_by].includes(u.id)
      || _did(rec, a => a.action === 'CREATE');
  }

  /** Created the record or changed its content; a plain status step does not count. */
  function wrote(rec) {
    return created(rec) || _did(rec, a => a.previousState && a.newState
      && (a.newState.status ?? a.previousState.status) === a.previousState.status);
  }

  function canDelete(rec) { return can(['ADMIN']) || created(rec); }

  /** True, with a message, when the server would refuse the delete. */
  function refuseDelete(rec) {
    if (!rec || canDelete(rec)) return false;
    toast('Only the person who created this record or an administrator can delete it', 'error');
    return true;
  }

  /** True, with a message, when a colleague's log would move to another transformer. */
  function refuseMove(rec, transformerId) {
    if (!rec || (rec.transformerId || null) === (transformerId || null) || canDelete(rec)) return false;
    toast('Only the person who created this record or an administrator can move it to another transformer', 'error');
    return true;
  }

  /* ── Public helpers for other modules ───────────────────────────────── */
  /** Returns the allowed role array for a named permission. */
  function roles(perm) { return PERMS[perm] || ALL_ROLES; }

  /** Returns every defined permission key with its label and allowed roles. */
  function allPerms() {
    return Object.entries(PERM_LABELS).map(([key, label]) => ({
      key, label, roles: PERMS[key] || [],
    }));
  }

  /** Returns all role strings. */
  function allRoles() { return [...ALL_ROLES]; }

  /** Returns permissions the current user holds. */
  function myPerms() {
    const u = currentUser();
    if (!u) return [];
    return Object.keys(PERMS).filter(k => can(PERMS[k] || []));
  }

  return {
    login, logout, isAuthenticated, currentUser, getSession,
    can, canDo, created, wrote, canDelete, refuseDelete, refuseMove,
    roles, allPerms, allRoles, myPerms,
    hashPassword, verifyPassword, setPassword, isHashed,
  };
})();
