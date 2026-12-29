/**
 * utils.js — Shared utilities: Paginator, Validate, SortTable, Fmt
 * Loaded after db.js/auth.js, before views.
 */

/* ══════════════════════════════════════════════════════════════════════════
   esc — HTML-escape helper (v4)
   Use for ANY user-supplied string interpolated into innerHTML. Views should
   migrate to this incrementally; new code must use it.
   ══════════════════════════════════════════════════════════════════════════ */
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* A device may not know everyone. Keep the stored person selected in a list of
   users instead of silently replacing or clearing them on the next save. */
function unlistedPerson(id, users) {
  return id && !users.some(u => u.id === id) ? `<option value="${esc(id)}" selected>Another user (keep)</option>` : '';
}

/* ══════════════════════════════════════════════════════════════════════════
   PAGINATOR — reusable pagination helper
   ══════════════════════════════════════════════════════════════════════════ */
const Paginator = globalThis.Paginator = (() => {
  const PAGE_KEY = 'tfsp_page_';

  function getPage(viewKey) {
    return parseInt(sessionStorage.getItem(PAGE_KEY + viewKey) || '1', 10);
  }

  function setPage(viewKey, page) {
    sessionStorage.setItem(PAGE_KEY + viewKey, String(page));
  }

  function resetPage(viewKey) {
    sessionStorage.removeItem(PAGE_KEY + viewKey);
  }

  /**
   * Paginate an array.
   * @param {Array}  items     Full dataset
   * @param {string} viewKey   Unique key per view (stored in sessionStorage)
   * @param {number} pageSize  Records per page (default 20)
   * @returns {{ page, totalPages, totalItems, items, start, end }}
   */
  function paginate(items, viewKey, pageSize = 20) {
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    let page = getPage(viewKey);
    if (page > totalPages) { page = totalPages; setPage(viewKey, page); }
    const start = (page - 1) * pageSize;
    const end   = Math.min(start + pageSize, total);
    return {
      page,
      totalPages,
      totalItems: total,
      items: items.slice(start, end),
      start: start + 1,
      end,
    };
  }

  /**
   * Render a pagination bar HTML string.
   * @param {{ page, totalPages, totalItems, start, end }} state  Result from paginate()
   * @param {string} viewKey     Same key used in paginate()
   * @param {string} onChangeFn  Global JS function name called with (viewKey, page)
   * @returns {string} HTML
   */
  function renderBar(state, viewKey, onChangeFn = 'Paginator.go') {
    if (state.totalPages <= 1) {
      return `<div class="pagination-info">${state.totalItems} record${state.totalItems !== 1 ? 's' : ''}</div>`;
    }
    const { page, totalPages, totalItems, start, end } = state;
    const btn = (p, label, disabled = false, active = false) =>
      `<button class="pg-btn${active ? ' pg-active' : ''}" data-csp-onclick="${sealDelegatedAction`${onChangeFn}('${viewKey}',${p})`}" ${disabled ? 'disabled' : ''}>${label}</button>`;

    // Build page number range (±2 from current)
    const pages = [];
    for (let i = 1; i <= totalPages; i++) {
      if (i === 1 || i === totalPages || (i >= page - 2 && i <= page + 2)) {
        pages.push(i);
      } else if (pages[pages.length - 1] !== '…') {
        pages.push('…');
      }
    }

    const pageBtns = pages.map(p =>
      p === '…' ? `<span class="pg-ellipsis">…</span>` : btn(p, p, false, p === page)
    ).join('');

    return `
      <div class="pagination-bar">
        <span class="pagination-info">Showing ${start}–${end} of ${totalItems}</span>
        <div class="pg-controls">
          ${btn(1, '«', page === 1)}
          ${btn(page - 1, '‹', page === 1)}
          ${pageBtns}
          ${btn(page + 1, '›', page === totalPages)}
          ${btn(totalPages, '»', page === totalPages)}
        </div>
      </div>`;
  }

  /** Called from onclick — updates page and re-renders the view. */
  function go(viewKey, page) {
    setPage(viewKey, page);
    if (typeof _pageHandlers[viewKey] === 'function') _pageHandlers[viewKey](viewKey, page);
    else Router.dispatch();
  }

  const _pageHandlers = {};
  function onPage(viewKey, fn) { _pageHandlers[viewKey] = fn; }

  return { paginate, renderBar, getPage, setPage, resetPage, go, onPage };
})();

/* ══════════════════════════════════════════════════════════════════════════
   VALIDATE — lightweight form validation helper
   ══════════════════════════════════════════════════════════════════════════ */
const Validate = (() => {
  /** Run rules against a plain object. Returns { valid, errors } */
  function check(data, rules) {
    const errors = {};
    for (const [field, fns] of Object.entries(rules)) {
      for (const fn of fns) {
        const msg = fn(data[field], data);
        if (msg) { errors[field] = msg; break; }
      }
    }
    return { valid: Object.keys(errors).length === 0, errors };
  }

  /* ── Built-in rule factories ────────────────────────────────────── */
  const required = (label = 'This field') => v =>
    (!v && v !== 0) || (typeof v === 'string' && !v.trim()) ? `${label} is required.` : null;

  const minLen = (n, label = 'Value') => v =>
    v && v.length < n ? `${label} must be at least ${n} characters.` : null;

  const maxLen = (n, label = 'Value') => v =>
    v && v.length > n ? `${label} must be ${n} characters or fewer.` : null;

  const email = (label = 'Email') => v =>
    v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? `${label} must be a valid email address.` : null;

  const numeric = (label = 'Value') => v =>
    v !== '' && v !== null && v !== undefined && isNaN(Number(v)) ? `${label} must be a number.` : null;

  const min = (n, label = 'Value') => v =>
    v !== '' && v !== null && Number(v) < n ? `${label} must be ≥ ${n}.` : null;

  const max = (n, label = 'Value') => v =>
    v !== '' && v !== null && Number(v) > n ? `${label} must be ≤ ${n}.` : null;

  const oneOf = (choices, label = 'Value') => v =>
    v && !choices.includes(v) ? `${label} must be one of: ${choices.join(', ')}.` : null;

  /**
   * Display errors next to form fields.
   * Expects elements with data-field="fieldName" or id matching fieldName.
   * Adds/removes .field-error class and sibling .field-error-msg span.
   */
  function showErrors(errors, formEl) {
    // Clear previous
    (formEl || document).querySelectorAll('.field-error-msg').forEach(el => el.remove());
    (formEl || document).querySelectorAll('.field-error').forEach(el => el.classList.remove('field-error'));

    let unmatched = null;
    for (const [field, msg] of Object.entries(errors)) {
      const scope = formEl || document;
      const input = scope.querySelector(`[data-field="${field}"], #${field}, [name="${field}"]`)
        || scope.querySelector(`[id$="-${field}"]`);
      if (!input) { if (unmatched === null) unmatched = msg; continue; }
      input.classList.add('field-error');
      const span = document.createElement('span');
      span.className = 'field-error-msg';
      span.textContent = msg;
      input.parentNode.insertBefore(span, input.nextSibling);
    }

    // Focus first errored field
    const first = (formEl || document).querySelector('.field-error');
    if (first) first.focus();
    if (unmatched !== null) toast(unmatched, 'error');
  }

  return { check, showErrors, required, minLen, maxLen, email, numeric, min, max, oneOf };
})();

/* ══════════════════════════════════════════════════════════════════════════
   SORT TABLE — sortable column state manager
   ══════════════════════════════════════════════════════════════════════════ */
const SortTable = globalThis.SortTable = (() => {
  const state = {};  // { [viewKey]: { col, dir } }

  function getSort(viewKey) {
    return state[viewKey] || { col: null, dir: 'asc' };
  }

  function setSort(viewKey, col) {
    const cur = getSort(viewKey);
    if (cur.col === col) {
      state[viewKey] = { col, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
    } else {
      state[viewKey] = { col, dir: 'asc' };
    }
    Router.dispatch();
  }

  /** Sort an array by a key, respecting current sort state. */
  function sort(items, viewKey, defaultCol = null) {
    const { col, dir } = getSort(viewKey);
    const activeCol = col || defaultCol;
    if (!activeCol) return items;
    return [...items].sort((a, b) => {
      const av = a[activeCol] ?? '';
      const bv = b[activeCol] ?? '';
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv), undefined, { numeric: true });
      return dir === 'asc' ? cmp : -cmp;
    });
  }

  /** Render a sortable <th> header cell. */
  function th(viewKey, col, label, onSortFn = 'SortTable.setSort') {
    const { col: cur, dir } = getSort(viewKey);
    const active = cur === col;
    const arrow  = active ? (dir === 'asc' ? ' ↑' : ' ↓') : '';
    return `<th class="sort-th${active ? ' sort-active' : ''}"
      data-csp-onclick="${sealDelegatedAction`${onSortFn}('${viewKey}','${col}')`}"
      title="Sort by ${label}">${label}${arrow}</th>`;
  }

  return { getSort, setSort, sort, th };
})();

/* ══════════════════════════════════════════════════════════════════════════
   FMT — formatting helpers
   ══════════════════════════════════════════════════════════════════════════ */
const Fmt = (() => {
  function date(iso) {
    if (!iso) return '—';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
    const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function datetime(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function currency(n, symbol = '$') {
    if (n === null || n === undefined) return '—';
    return symbol + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function number(n, decimals = 0) {
    if (n === null || n === undefined) return '—';
    return Number(n).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }
  function pct(n) {
    if (n === null || n === undefined) return '—';
    return Number(n).toFixed(1) + '%';
  }
  function relative(iso) {
    if (!iso) return '—';
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days}d ago`;
    return date(iso);
  }
  return { date, datetime, currency, number, pct, relative };
})();

/* ══════════════════════════════════════════════════════════════════════════
   EXPORT UTILS — CSV / JSON download helpers
   ══════════════════════════════════════════════════════════════════════════ */
const ExportUtils = (() => {
  /**
   * Download an array of objects as a CSV file.
   * @param {Array<Object>} rows     Data rows
   * @param {string[]}      headers  Column keys (also used as header row labels)
   * @param {string}        filename Output filename
   */
  function csvText(rows, headers) {
    const escape = v => {
      if (v === null || v === undefined) return '';
      let s = String(v);
      if (typeof v === 'string' && (/^[\t\r\n]/.test(s) || /^\s*[=+\-@]/.test(s)) && !(s.trim() !== '' && isFinite(Number(s)))) s = "'" + s;
      return /[,"\r\n]/.test(s)
        ? '"' + s.replace(/"/g, '""') + '"'
        : s;
    };
    const lines = [
      headers.map(escape).join(','),
      ...rows.map(r => headers.map(h => escape(r[h])).join(',')),
    ];
    return lines.join('\r\n');
  }

  function csv(rows, headers, filename = 'export.csv') {
    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csvText(rows, headers)], { type: 'text/csv;charset=utf-8;' });
    _download(blob, filename);
  }

  /**
   * Download a value as a JSON file.
   * @param {*}      data     Anything JSON-serialisable
   * @param {string} filename Output filename
   */
  function json(data, filename = 'export.json') {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    _download(blob, filename);
  }

  function _download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a   = document.createElement('a');
    a.href     = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  return { csv, csvText, json };
})();

/* ══════════════════════════════════════════════════════════════════════════
   FORM DRAFT — session-storage autosave for long forms
   ══════════════════════════════════════════════════════════════════════════ */
const FormDraft = (() => {
  const PREFIX = 'tfsp_draft_';

  /** Serialise all named/id'd inputs in formEl and save to sessionStorage. */
  function save(key, formEl) {
    if (!formEl) return;
    const data = {};
    formEl.querySelectorAll('[name],[id]').forEach(el => {
      const k = el.name || el.id;
      if (!k || el.tagName === 'BUTTON') return;
      data[k] = el.type === 'checkbox' ? el.checked : el.value;
    });
    sessionStorage.setItem(PREFIX + key, JSON.stringify(data));
  }

  /** Restore previously saved draft into form inputs. */
  function restore(key, formEl) {
    if (!formEl) return false;
    const raw = sessionStorage.getItem(PREFIX + key);
    if (!raw) return false;
    try {
      const data = JSON.parse(raw);
      Object.entries(data).forEach(([k, v]) => {
        const el = formEl.querySelector(`[name="${k}"],[id="${k}"]`);
        if (!el) return;
        if (el.type === 'checkbox') el.checked = v;
        else el.value = v;
      });
      return true;
    } catch { return false; }
  }

  /** Remove a single draft. */
  function clear(key) {
    sessionStorage.removeItem(PREFIX + key);
  }

  /** Remove all drafts. */
  function clearAll() {
    Object.keys(sessionStorage)
      .filter(k => k.startsWith(PREFIX))
      .forEach(k => sessionStorage.removeItem(k));
  }

  return { save, restore, clear, clearAll };
})();

/* ══════════════════════════════════════════════════════════════════════════
   DEBOUNCE — delay repeated calls (e.g. search inputs)
   ══════════════════════════════════════════════════════════════════════════ */
function debounce(fn, delay = 300) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   STORAGE INFO — localStorage usage estimator
   ══════════════════════════════════════════════════════════════════════════ */
const StorageInfo = (() => {
  /** Estimated bytes used (string length × 2 for UTF-16). */
  function usedBytes() {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      total += (k.length + (localStorage.getItem(k) || '').length) * 2;
    }
    return total;
  }

  function usedKB() { return Math.round(usedBytes() / 1024 * 10) / 10; }
  function usedMB() { return Math.round(usedBytes() / 1048576 * 100) / 100; }

  /** Rough percentage of the typical 5 MB quota. */
  function capacityPct() { return Math.min(100, Math.round(usedBytes() / 5242880 * 1000) / 10); }

  return { usedKB, usedMB, capacityPct };
})();

/* ── Sequence codes ───────────────────────────────────────────────────────
   Several modules generate their own record codes with
   `parseInt(code.replace(PREFIX, ''))`. That reads the *year* as the sequence
   whenever codes are formatted PREFIX-YYYY-NNN, so INC-2025-001 produced a
   next code of INC-2026. This reads the last numeric group instead and keeps
   whatever format the existing records already use. */
const CodeSeq = (() => {
  /** @param {Array} records @param {string} field @param {string} prefix */
  function next(records, field, prefix) {
    const codes = (records || []).map(r => String(r && r[field] || '')).filter(Boolean);
    const year  = new Date().getFullYear();
    // Year-scoped when existing codes carry a 4-digit year segment.
    const yearly = codes.some(c => /^[A-Za-z]+-\d{4}-\d+$/.test(c));
    const pool   = yearly ? codes.filter(c => c.includes('-' + year + '-')) : codes;
    const nums   = pool
      .map(c => { const m = c.match(/(\d+)(?!.*\d)/); return m ? parseInt(m[1], 10) : NaN; })
      .filter(n => !isNaN(n));
    const seq = (nums.length ? Math.max(...nums) : 0) + 1;
    return yearly
      ? `${prefix}-${year}-${String(seq).padStart(3, '0')}`
      : `${prefix}-${String(seq).padStart(3, '0')}`;
  }
  return { next };
})();

/* ══════════════════════════════════════════════════════════════════════════
   CONFIRM — promise-based confirmation dialog (replaces window.confirm)
   ══════════════════════════════════════════════════════════════════════════ */
const Confirm = (() => {
  function ask(message, opts = {}) {
    const {
      title = 'Please confirm',
      okLabel = 'Confirm',
      cancelLabel = 'Cancel',
      danger = false,
    } = opts;
    return new Promise(resolve => {
      const id = 'confirm-' + Math.random().toString(36).slice(2, 8);
      const overlay = document.createElement('div');
      overlay.className = 'confirm-overlay';
      overlay.innerHTML = `
        <div class="confirm-box" role="alertdialog" aria-labelledby="${id}-t" aria-describedby="${id}-m">
          <h3 id="${id}-t" class="confirm-title">${title}</h3>
          <div id="${id}-m" class="confirm-msg">${message}</div>
          <div class="confirm-actions">
            <button class="btn btn-secondary" data-act="cancel">${cancelLabel}</button>
            <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${okLabel}</button>
          </div>
        </div>`;
      const done = (val) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(val); };
      const onKey = e => {
        if (e.key === 'Escape') done(false);
        if (e.key === 'Enter')  done(true);
      };
      overlay.addEventListener('click', e => {
        if (e.target === overlay) done(false);
        const a = e.target.closest('[data-act]');
        if (a) done(a.dataset.act === 'ok');
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(overlay);
      setTimeout(() => overlay.querySelector('[data-act="ok"]').focus(), 30);
    });
  }
  return { ask };
})();

/* ══════════════════════════════════════════════════════════════════════════
   BULK ACTIONS — stateful row-selection for tables
   ══════════════════════════════════════════════════════════════════════════ */
const BulkActions = globalThis.BulkActions = (() => {
  const state = {}; // { [viewKey]: Set<string> }

  function getSet(viewKey) {
    if (!state[viewKey]) state[viewKey] = new Set();
    return state[viewKey];
  }
  function clear(viewKey) { state[viewKey] = new Set(); }
  function selected(viewKey) { return Array.from(getSet(viewKey)); }
  function count(viewKey) { return getSet(viewKey).size; }
  function isOn(viewKey, id) { return getSet(viewKey).has(id); }

  function toggle(viewKey, id) {
    const s = getSet(viewKey);
    s.has(id) ? s.delete(id) : s.add(id);
    updateToolbar(viewKey);
  }
  function selectAll(viewKey, ids) {
    const s = getSet(viewKey);
    const allOn = ids.every(id => s.has(id));
    if (allOn) ids.forEach(id => s.delete(id));
    else       ids.forEach(id => s.add(id));
    Router.dispatch();
  }

  /** Render a selectable header checkbox. */
  function thCheckbox(viewKey, ids) {
    const s = getSet(viewKey);
    const allOn = ids.length > 0 && ids.every(id => s.has(id));
    return `<th class="csp-style-82b9d861a5"><input type="checkbox" class="bulk-cb"
        ${allOn ? 'checked' : ''}
        data-csp-onclick="${sealDelegatedAction`BulkActions.selectAll('${viewKey}', ${ids})`}"></th>`;
  }
  /** Render a per-row checkbox cell. */
  function tdCheckbox(viewKey, id) {
    const on = isOn(viewKey, id);
    return `<td><input type="checkbox" class="bulk-cb" ${on ? 'checked' : ''}
      data-csp-onclick="${sealDelegatedAction`event.stopPropagation();BulkActions.toggle('${viewKey}','${id}')`}"></td>`;
  }
  /** Floating action toolbar: pass action buttons as HTML. */
  function renderToolbar(viewKey, actionsHtml) {
    const n = count(viewKey);
    return `<div id="bulk-bar-${viewKey}" class="bulk-bar ${n ? 'open' : ''}">
      <span class="bulk-count">${n} selected</span>
      <div class="bulk-actions">${actionsHtml}</div>
      <button class="btn btn-ghost btn-sm" data-csp-onclick="${sealDelegatedAction`BulkActions.clearAndRender('${viewKey}')`}">Clear</button>
    </div>`;
  }
  function updateToolbar(viewKey) {
    const bar = document.getElementById('bulk-bar-' + viewKey);
    if (!bar) return;
    const n = count(viewKey);
    bar.classList.toggle('open', n > 0);
    const lbl = bar.querySelector('.bulk-count');
    if (lbl) lbl.textContent = `${n} selected`;
  }
  function clearAndRender(viewKey) { clear(viewKey); Router.dispatch(); }

  return { toggle, selectAll, selected, count, isOn, clear, clearAndRender,
           thCheckbox, tdCheckbox, renderToolbar };
})();

/* ══════════════════════════════════════════════════════════════════════════
   FILTER CHIPS — stateful filter pills for table views
   ══════════════════════════════════════════════════════════════════════════ */
const FilterChips = globalThis.FilterChips = (() => {
  const PREFIX = 'tfsp_filter_';
  function get(viewKey)        { try { return JSON.parse(sessionStorage.getItem(PREFIX + viewKey) || '{}'); } catch { return {}; } }
  function set(viewKey, state) { sessionStorage.setItem(PREFIX + viewKey, JSON.stringify(state)); }
  function reset(viewKey)      { sessionStorage.removeItem(PREFIX + viewKey); }

  /** Toggle a single chip value for the given facet. */
  function toggle(viewKey, facet, value) {
    const s = get(viewKey);
    s[facet] = s[facet] || [];
    const i = s[facet].indexOf(value);
    if (i >= 0) s[facet].splice(i, 1);
    else        s[facet].push(value);
    if (!s[facet].length) delete s[facet];
    set(viewKey, s);
    Paginator.resetPage(viewKey);
    Router.dispatch();
  }
  /** Apply current state to an array. facets = { fieldName: [allowedValues] } */
  function apply(viewKey, items, facets) {
    const s = get(viewKey);
    return items.filter(it => {
      for (const f of Object.keys(s)) {
        if (!facets[f]) continue;
        if (!s[f].includes(it[f])) return false;
      }
      return true;
    });
  }
  /** Render a chip group for a facet. */
  function renderGroup(viewKey, facet, label, values, labelFn = v => v) {
    const s = get(viewKey);
    const active = s[facet] || [];
    const chips = values.map(v => {
      const on = active.includes(v);
      return `<button class="chip ${on ? 'chip-on' : ''}"
        data-csp-onclick="${sealDelegatedAction`FilterChips.toggle('${viewKey}','${facet}','${v}')`}">${labelFn(v)}</button>`;
    }).join('');
    const clear = active.length
      ? `<button class="chip chip-clear" data-csp-onclick="${sealDelegatedAction`FilterChips.clearFacet('${viewKey}','${facet}')`}">×</button>`
      : '';
    return `<div class="chip-row"><span class="chip-label">${label}:</span>${chips}${clear}</div>`;
  }
  function clearFacet(viewKey, facet) {
    const s = get(viewKey);
    delete s[facet];
    set(viewKey, s);
    Router.dispatch();
  }
  function clearAll(viewKey) { reset(viewKey); Router.dispatch(); }

  return { get, set, reset, toggle, apply, renderGroup, clearFacet, clearAll };
})();

/* ══════════════════════════════════════════════════════════════════════════
   PRINT — open current view in a print-friendly window
   ══════════════════════════════════════════════════════════════════════════ */
const Print = globalThis.Print = (() => {
  /** Open the browser print dialog with the current main content. */
  function current(title) {
    document.body.classList.add('printing');
    const t = document.title;
    if (title) document.title = title;
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.body.classList.remove('printing');
        document.title = t;
      }, 100);
    }, 50);
  }
  /** Render a Print button HTML you can drop into any page-header. */
  function btn(title = 'Print', label = 'Print') {
    const esc = (title || '').replace(/'/g, "\\'");
    return `<button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`Print.current('${esc}')`}">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
      ${label}
    </button>`;
  }
  return { current, btn };
})();

/* ══════════════════════════════════════════════════════════════════════════
   KEY SHORTCUT — global keyboard binding registry
   ══════════════════════════════════════════════════════════════════════════ */
const KeyShortcut = (() => {
  const bindings = new Map(); // 'ctrl+k' -> { fn, desc }
  let installed = false;

  function normalize(combo) {
    return combo.toLowerCase().split('+').map(s => s.trim()).sort().join('+');
  }
  function fromEvent(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('ctrl');
    if (e.shiftKey)              parts.push('shift');
    if (e.altKey)                parts.push('alt');
    const k = (e.key || '').toLowerCase();
    if (!['control','shift','alt','meta'].includes(k)) parts.push(k);
    return parts.sort().join('+');
  }
  function install() {
    if (installed) return;
    installed = true;
    document.addEventListener('keydown', e => {
      // Don't intercept while typing in inputs (except modifier combos)
      const inField = /^(input|textarea|select)$/i.test(e.target.tagName) || e.target.isContentEditable;
      if (inField && !(e.ctrlKey || e.metaKey || e.altKey)) return;
      const combo = fromEvent(e);
      const b = bindings.get(combo);
      if (b) { e.preventDefault(); b.fn(e); }
    });
  }
  function bind(combo, fn, desc = '') {
    install();
    bindings.set(normalize(combo), { fn, desc });
  }
  function unbind(combo) { bindings.delete(normalize(combo)); }
  function list() {
    return Array.from(bindings.entries()).map(([combo, v]) => ({ combo, desc: v.desc }));
  }
  return { bind, unbind, list };
})();

/* ══════════════════════════════════════════════════════════════════════════
   ATTACHMENTS — file-to-base64 helper for offline document storage
   ══════════════════════════════════════════════════════════════════════════ */
const Attachments = (() => {
  const MAX_BYTES = 25 * 1024 * 1024;

  /** Read a File/Blob as data URL. Rejects if oversized. */
  function read(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file'));
      if (file.size > MAX_BYTES) return reject(new Error(`File exceeds ${Math.round(MAX_BYTES/1024/1024)} MB limit`));
      const r = new FileReader();
      r.onload  = () => resolve({ name: file.name, type: file.type, size: file.size, dataUrl: r.result });
      r.onerror = () => reject(r.error || new Error('Read failed'));
      r.readAsDataURL(file);
    });
  }
  /** Bind a file input → callback with the attachment object. */
  function bindInput(inputEl, onAttach) {
    inputEl.addEventListener('change', async () => {
      const files = Array.from(inputEl.files || []);
      for (const f of files) {
        try { onAttach(await read(f)); }
        catch (err) { toast(err.message, 'danger'); }
      }
      inputEl.value = ''; // allow re-selecting same file
    });
  }
  function humanSize(bytes) {
    if (!bytes) return '0 B';
    const u = ['B','KB','MB','GB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return (bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
  }
  return { read, bindInput, humanSize, MAX_BYTES };
})();

/* ══════════════════════════════════════════════════════════════════════════
   GEO — best-effort geolocation for site reports
   ══════════════════════════════════════════════════════════════════════════ */
const Geo = (() => {
  function fix(opts = { timeout: 8000, maximumAge: 30000, enableHighAccuracy: false }) {
    return new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) return reject(new Error('Geolocation unavailable'));
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: new Date().toISOString() }),
        err => reject(err),
        opts
      );
    });
  }
  function format(fix) {
    if (!fix) return '—';
    return `${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)} (±${Math.round(fix.accuracy)} m)`;
  }
  return { fix, format };
})();
