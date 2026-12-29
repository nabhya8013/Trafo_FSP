/**
 * notifications.js — In-app notification system
 * Features: auto-seed, category filter, mark-all-read, badge auto-update,
 * new types: OVERDUE, DEFECT_CRITICAL, MATERIAL_LOW, CALIBRATION_DUE
 */

const Notifications = globalThis.Notifications = (() => {
  const TYPES = {
    STEP_BLOCKED:       { icon: '🚧', color: 'var(--color-warning)',  label: 'Step Blocked'        },
    STEP_PASSED:        { icon: '✅', color: 'var(--color-success)',  label: 'Step Passed'         },
    STEP_FAILED:        { icon: '❌', color: 'var(--color-danger)',   label: 'Step Failed'         },
    PTW_ISSUED:         { icon: '🦺', color: 'var(--cyan-600)',       label: 'PTW Issued'          },
    GATE_CLEARED:       { icon: '🔓', color: 'var(--color-success)',  label: 'Gate Cleared'        },
    DGA_ALARM:          { icon: '⚠️', color: 'var(--color-danger)',   label: 'DGA Alarm'           },
    SIGNATURE_REQ:      { icon: '✍',  color: 'var(--blue-600)',       label: 'Signature Needed'    },
    WO_COMPLETED:       { icon: '🏁', color: 'var(--color-success)',  label: 'WO Completed'        },
    OVERDUE:            { icon: '⏰', color: 'var(--color-danger)',   label: 'Overdue'             },
    DEFECT_CRITICAL:    { icon: '🔴', color: 'var(--color-danger)',   label: 'Critical Defect'     },
    MATERIAL_LOW:       { icon: '📦', color: 'var(--color-warning)',  label: 'Low Stock'           },
    CALIBRATION_DUE:    { icon: '🔬', color: 'var(--purple-500)',     label: 'Calibration Due'     },
    INFO:               { icon: 'ℹ️', color: 'var(--blue-600)',       label: 'Info'                },
  };

  const CATEGORIES = ['ALL', 'SAFETY', 'QUALITY', 'OPERATIONS', 'SYSTEM'];
  const CAT_MAP = {
    STEP_BLOCKED: 'OPERATIONS', STEP_PASSED: 'QUALITY', STEP_FAILED: 'QUALITY',
    PTW_ISSUED: 'SAFETY', GATE_CLEARED: 'SAFETY', DGA_ALARM: 'QUALITY',
    SIGNATURE_REQ: 'OPERATIONS', WO_COMPLETED: 'OPERATIONS',
    OVERDUE: 'OPERATIONS', DEFECT_CRITICAL: 'QUALITY',
    MATERIAL_LOW: 'OPERATIONS', CALIBRATION_DUE: 'QUALITY', INFO: 'SYSTEM',
  };

  function all()    { return (DB.all('notifications') || []).sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))); }
  let _newIds = new Set();
  function unread() { return all().filter(n => !n.readAt); }

  function add(type, message, entityId, entityType, link) {
    return DB.insert('notifications', {
      type, message,
      entityId:   entityId   || null,
      entityType: entityType || null,
      link:       link       || null,
      readAt:     null,
    });
  }

  function markRead(id)    { DB.update('notifications', id, { readAt: new Date().toISOString() }); updateBadge(); }
  function markAllRead()   { _newIds = new Set(); all().filter(n => !n.readAt).forEach(n => markRead(n.id)); updateBadge(); }
  function deleteNotif(id) { DB.delete('notifications', id); updateBadge(); }
  function clearAll() {
    const n = all().length;
    if (!n) return;
    Modal.confirmDanger('Clear all notifications?',
      `All ${n} notification${n > 1 ? 's' : ''} will be removed. This cannot be undone.`,
      () => {
        all().forEach(x => DB.delete('notifications', x.id));
        updateBadge();
        // Only redraw when the user is actually looking at the page.
        if (location.hash === '#/notifications' && typeof renderPage === 'function') renderPage();
        toast('Notifications cleared', 'success');
      });
  }

  /* ── Auto-generate notifications from current data state ─────────── */
  /* Which conditions have already produced a notification. Seeding used to run
     only when the list was empty, and App.showShell() calls it on every load —
     so "Clear All" never stayed cleared: everything regenerated on the next
     visit. Remembering the condition keys makes clearing stick, while a
     genuinely new failure/overdue/defect still notifies. */
  function seenKey() { return 'tfsp_notif_seen_' + (Auth.currentUser()?.id || 'anonymous'); }
  function _seen() {
    let raw = null;
    try { raw = localStorage.getItem(seenKey()); } catch (e) {}
    if (raw === null) {
      // First run after this change: treat every existing notification as
      // already seen, otherwise upgrading would duplicate all of them.
      return new Set(all().filter(n => n.entityId).map(n => n.type + ':' + n.entityId));
    }
    try { const v = JSON.parse(raw); return new Set(Array.isArray(v) ? v : []); }
    catch (e) { return new Set(); }
  }
  function seedFromState() {
    const seen = _seen();
    const once = (type, msg, entityId, entityType, link) => {
      const key = type + ':' + entityId;
      if (seen.has(key)) return;
      seen.add(key);
      add(type, msg, entityId, entityType, link);
    };

    const user = Auth.currentUser();
    const restricted = user?.role === 'CUSTOMER_REP';
    const tid = restricted ? user.assignedTransformerId : null;
    const woIds = new Set(WorkOrders.all().filter(w => !restricted || (tid && w.transformerId === tid)).map(w => w.id));
    const byWO = r => !restricted || woIds.has(r.workOrderId);
    // Failed / blocked commissioning steps
    const steps = CommissioningSteps.all().filter(byWO);
    steps.filter(s => s.status === 'FAILED').forEach(s => {
      const wo = WorkOrders.find(s.workOrderId);
      once('STEP_FAILED', `Step "${s.title}" failed in ${wo?.workOrderCode ?? ''}`, s.id, 'CommissioningStep', `/workorders/${s.workOrderId}`);
    });
    steps.filter(s => s.status === 'BLOCKED_BY_ENV').forEach(s => {
      const wo = WorkOrders.find(s.workOrderId);
      once('STEP_BLOCKED', `Step "${s.title}" blocked by environment gate`, s.id, 'CommissioningStep', `/workorders/${s.workOrderId}`);
    });

    // Issued PTWs
    PermitsToWork.all().filter(p => byWO(p) && p.status === 'ISSUED').forEach(p => {
      once('PTW_ISSUED', `PTW "${p.permitNumber}" has been issued`, p.id, 'PermitToWork', `/ptw/${p.workOrderId}`);
    });

    // Pending signatures
    DB.all('signatures').filter(s => byWO(s) && s.status === 'PENDING').forEach(s => {
      const wo = WorkOrders.find(s.workOrderId);
      once('SIGNATURE_REQ', `Signature required for ${wo?.workOrderCode ?? 'work order'}`, s.id, 'Signature', `/signatures/${s.workOrderId}`);
    });

    // DGA alarms
    DGAReadings.all().filter(r => !restricted || (tid && r.transformerId === tid)).forEach(r => {
      if ((r.tdcg || 0) > 1000) {
        const t = Transformers.find(r.transformerId);
        once('DGA_ALARM', `High TDCG (${r.tdcg} ppm) on ${t?.tagNumber ?? 'transformer'}`, r.id, 'DGAReading', `/dga/${r.transformerId}`);
      }
    });

    // Overdue work orders
    WorkOrders.all().filter(w => woIds.has(w.id) && w.dueDate && new Date(w.dueDate) < new Date() && !['COMPLETED','APPROVED','CLOSED'].includes(w.status)).forEach(w => {
      once('OVERDUE', `Work Order "${w.workOrderCode}" is past its due date`, w.id, 'WorkOrder', `/workorders/${w.id}`);
    });

    // Critical open defects
    DB.all('defects').filter(d => byWO(d) && d.severity === 'CRITICAL' && d.status === 'OPEN').forEach(d => {
      once('DEFECT_CRITICAL', `Critical defect "${d.title}" (${d.defectCode}) is open`, d.id, 'Defect', `/defects/${d.workOrderId}`);
    });

    DB.all('materialCatalog').filter(r => !restricted && Number(r.minStockQty) > 0 &&
      Number(r.currentStockQty || 0) <= Number(r.minStockQty)).forEach(r => {
      once('MATERIAL_LOW', `Low stock: ${r.materialCode || r.name || 'material'}`, r.id, 'MaterialCatalog', '/materials');
    });
    const limit = new Date();
    limit.setHours(0, 0, 0, 0);
    limit.setDate(limit.getDate() + 30);
    DB.all('instruments').filter(r => !restricted && r.status !== 'OUT_OF_SERVICE' && r.calibrationDueDate &&
      Number.isFinite(Date.parse(r.calibrationDueDate)) && String(r.calibrationDueDate).slice(0, 10) <= limit.toISOString().slice(0, 10)).forEach(r => {
      once('CALIBRATION_DUE', `Calibration due: ${r.instrumentCode || r.name || 'instrument'}`, r.id, 'Instrument', '/calibration');
    });
    try { localStorage.setItem(seenKey(), JSON.stringify([...seen].slice(-500))); } catch (e) {}
    updateBadge();
  }

  /* ── Badge ────────────────────────────────────────────────────────── */
  function updateBadge() {
    const count = unread().length;
    const badge = document.getElementById('notif-badge');
    if (!badge) return;
    badge.textContent = count > 99 ? '99+' : count;
    badge.style.display = count > 0 ? 'flex' : 'none';
  }

  /* ── Page render ──────────────────────────────────────────────────── */
  function renderPage() {
    setBreadcrumb([{ label: 'Notifications' }]);
    const newIds = new Set(unread().map(n => n.id));
    markAllRead();
    _newIds = newIds;
    updateBadge();
    drawPage('ALL');
  }

  function safeLink(link) {
    return typeof link === 'string' && /^\/[a-z0-9-]+(?:\/[a-z0-9_-]+)*$/i.test(link) ? link : '';
  }
  function drawPage(filterCat) {
    filterCat = filterCat || 'ALL';
    let notifs = all();
    if (filterCat !== 'ALL') notifs = notifs.filter(n => (CAT_MAP[n.type] || 'SYSTEM') === filterCat);

    const isNew = n => !n.readAt || _newIds.has(n.id);
    const totalUnread = all().filter(isNew).length;

    const rows = notifs.length === 0
      ? `<div class="empty-state csp-style-fbd1d035e6"><p>No notifications${filterCat!=='ALL' ? ' in this category' : ''}</p></div>`
      : notifs.map(n => {
          const meta = TYPES[n.type] || TYPES.INFO;
          const cat  = CAT_MAP[n.type] || 'SYSTEM';
          return `<div class="notif-item ${isNew(n) ? 'notif-unread' : ''}" ${safeLink(n.link) ? `data-csp-onclick="${sealDelegatedAction`Router.navigate('${n.link}')`}"` : ''}>
            <div class="notif-icon" data-csp-style="color:${meta.color}">${meta.icon}</div>
            <div class="notif-body">
              <div class="csp-style-33b62270c1">
                <span class="notif-label">${meta.label}</span>
                <span class="csp-style-cbd6d037e1">${cat}</span>
                ${isNew(n) ? '<span class="csp-style-a31d7ea3b6"></span>' : ''}
              </div>
              <div class="notif-message">${esc(n.message)}</div>
              <div class="notif-time">${fmtDateTime(n.createdAt)}</div>
            </div>
            <button class="notif-close" data-csp-onclick="${sealDelegatedAction`event.stopPropagation(); Notifications.deleteNotif('${n.id}'); ViewNotifications.refresh('${filterCat}')`}">&times;</button>
          </div>`;
        }).join('');

    const catCounts = {};
    all().forEach(n => {
      const c = CAT_MAP[n.type] || 'SYSTEM';
      catCounts[c] = (catCounts[c] || 0) + 1;
    });

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">Notifications</h2>
          <p class="page-sub">${totalUnread > 0 ? `${totalUnread} unread` : 'All caught up'}</p>
        </div>
        <div class="csp-style-dd5596e165">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Notifications.markAllRead(); ViewNotifications.refresh('${filterCat}')`}">✓ Mark All Read</button>
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Notifications.clearAll(); ViewNotifications.refresh('${filterCat}')`}">🗑 Clear All</button>
          ${Auth.can(['ADMIN']) ? `<button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`Notifications.add('INFO','Test notification ' + new Date().toLocaleTimeString(),'','',''); ViewNotifications.refresh('${filterCat}')`}">+ Test</button>` : ''}
        </div>
      </div>

      <!-- Category tabs -->
      <div class="csp-style-86f659f4d6">
        ${['ALL',...CATEGORIES.filter(c=>c!=='ALL')].map(c => `
          <button class="btn btn-sm ${filterCat===c?'btn-primary':'btn-outline'}"
            data-csp-onclick="${sealDelegatedAction`ViewNotifications.refresh('${c}')`}">
            ${c} ${c==='ALL' ? `(${all().length})` : catCounts[c] ? `(${catCounts[c]})` : ''}
          </button>`).join('')}
      </div>

      <div class="notif-list">${rows}</div>
    `);
  }

  return { all, unread, add, markRead, markAllRead, deleteNotif, clearAll, seedFromState, updateBadge, renderPage, drawPage };
})();

const ViewNotifications = globalThis.ViewNotifications = {
  render()          { Notifications.seedFromState(); Notifications.renderPage(); },
  refresh(cat)      { Notifications.drawPage(cat || 'ALL'); },
};
