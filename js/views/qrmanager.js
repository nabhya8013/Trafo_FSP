/**
 * views/qrmanager.js — QR Asset Manager
 *
 * Generate, display, and print QR asset labels for transformer assets.
 * Works entirely from the existing transformers data — no new DB table needed.
 *
 * Each transformer's qrCodePayload field (e.g. "TRF:ABB-2025-TRF-001") is used
 * as the byte-mode QR payload.
 *
 * Public API:
 *   render()                       — card grid of all transformers
 *   printLabel(transformerId)      — opens print window for a single label
 *   copyPayload(transformerId)     — copies payload to clipboard, toasts
 *   filterByStatus(status)         — live-filters the card grid by status
 *   exportAllLabels()              — print window with all transformer labels
 *   _applySearch()                 — internal, exposed for inline oninput
 */

const ViewQRManager = globalThis.ViewQRManager = (() => {

  /* ── QR payload resolver ─────────────────────────────────────────────── */
  function resolvePayload(t) {
    // Prefer the dedicated qrCodePayload field; fall back to a generated string
    if (t.qrCodePayload && t.qrCodePayload.trim()) return t.qrCodePayload;
    const proj = t.projectId ? Projects.find(t.projectId) : null;
    const sub  = proj ? proj.substationName : 'UNKNOWN';
    return `TRF:${t.tagNumber}|S:${t.serialNumber}|MVA:${t.mvaRating}|${sub}`;
  }

  // QR Code Model 2, byte mode, error correction L, versions 1–5.
  // These versions each use one Reed–Solomon block.
  function _buildMatrix(payload) {
    const bytes = new TextEncoder().encode(String(payload));
    const capacities = [19, 34, 55, 80, 108];
    const eccLengths = [7, 10, 15, 20, 26];
    const version = capacities.findIndex(n => bytes.length + 2 <= n) + 1;
    if (!version) return null;
    const capacity = capacities[version - 1];
    const bits = [];
    const append = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    append(4, 4);
    append(bytes.length, 8);
    bytes.forEach(b => append(b, 8));
    append(0, Math.min(4, capacity * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((v, b) => v * 2 + b, 0));
    for (let i = 0; data.length < capacity; i++) data.push(i % 2 ? 0x11 : 0xec);
    function multiply(x, y) {
      let z = 0;
      for (let i = 7; i >= 0; i--) {
        z = (z << 1) ^ ((z >>> 7) * 0x11d);
        z ^= ((y >>> i) & 1) * x;
      }
      return z;
    }
    const degree = eccLengths[version - 1];
    let generator = [1], root = 1;
    for (let i = 0; i < degree; i++) {
      const next = Array(generator.length + 1).fill(0);
      generator.forEach((v, j) => { next[j] ^= v; next[j + 1] ^= multiply(v, root); });
      generator = next;
      root = multiply(root, 2);
    }
    const remainder = Array(degree).fill(0);
    data.forEach(b => {
      const factor = b ^ remainder.shift();
      remainder.push(0);
      for (let i = 0; i < degree; i++) remainder[i] ^= multiply(generator[i + 1], factor);
    });
    const words = data.concat(remainder);
    const size = 17 + version * 4;
    const matrix = Array.from({ length: size }, () => Array(size).fill(null));
    const put = (x, y, v) => { if (x >= 0 && y >= 0 && x < size && y < size) matrix[y][x] = v ? 1 : 0; };
    for (let i = 0; i < size; i++) { put(6, i, i % 2 === 0); put(i, 6, i % 2 === 0); }
    function finder(cx, cy) {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        put(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
    }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    if (version > 1) {
      const c = size - 7;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
        put(c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    // Format bits for L / mask 0, including the fixed dark module.
    const format = 0x77c4;
    const bit = i => (format >>> i) & 1;
    for (let i = 0; i <= 5; i++) put(8, i, bit(i));
    put(8, 7, bit(6)); put(8, 8, bit(7)); put(7, 8, bit(8));
    for (let i = 9; i < 15; i++) put(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) put(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) put(8, size - 15 + i, bit(i));
    put(8, size - 8, 1);
    let pos = 0, upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < size; v++) {
        const y = upward ? size - 1 - v : v;
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          if (matrix[y][x] !== null) continue;
          const value = pos < words.length * 8 ? (words[pos >>> 3] >>> (7 - (pos & 7))) & 1 : 0;
          matrix[y][x] = value ^ ((x + y) % 2 === 0 ? 1 : 0);
          pos++;
        }
      }
      upward = !upward;
    }
    return matrix;
  }

  /* ── Build SVG QR-like pattern (display or print) ────────────────────── */
  function buildQrSvg(payload, size, displayPx) {
    size      = size      || 21;
    displayPx = displayPx || 200;

    const matrix    = _buildMatrix(payload);
    if (!matrix) return '<span>Payload exceeds QR capacity</span>';
    size = matrix.length;
    const quiet     = 4;
    const totalCells = size + quiet * 2;
    const cellPx    = displayPx / totalCells;
    const totalPx   = displayPx;

    let cells = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (matrix[r][c]) {
          const x = ((c + quiet) * cellPx).toFixed(2);
          const y = ((r + quiet) * cellPx).toFixed(2);
          const w = (cellPx + 0.5).toFixed(2); // slight overlap prevents gaps at fractional sizes
          cells += `<rect x="${x}" y="${y}" width="${w}" height="${w}" fill="#111"/>`;
        }
      }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" ` +
      `width="${totalPx}" height="${totalPx}" ` +
      `viewBox="0 0 ${totalPx} ${totalPx}" ` +
      `style="display:block;shape-rendering:crispEdges;">` +
      `<rect width="${totalPx}" height="${totalPx}" fill="#fff"/>` +
      cells +
      `</svg>`;
  }

  /* ── Status badge ────────────────────────────────────────────────────── */
  function _statusBadge(status) {
    const map = {
      ENERGIZED:          'badge-success',
      COMMISSIONING:      'badge-info',
      PRE_COMMISSIONING:  'badge-info',
      ERECTION:           'badge-warning',
      RECEIVED:           'badge-warning',
      IN_TRANSIT:         'badge-outline',
      HANDED_OVER:        'badge-success',
    };
    const cls = map[status] || 'badge-outline';
    return `<span class="badge ${cls}">${(status || '—').replace(/_/g, ' ')}</span>`;
  }

  /* ── Render a single transformer card ───────────────────────────────── */
  function _renderCard(t) {
    const proj    = t.projectId ? Projects.find(t.projectId) : null;
    const sub     = proj ? proj.substationName : '—';
    const payload = resolvePayload(t);
    const qrSvg   = buildQrSvg(payload, 21, 200);

    return `
      <div class="card csp-style-c61b909033" id="qr-card-${t.id}"

           data-tag="${esc((t.tagNumber || '').toLowerCase())}"
           data-serial="${esc((t.serialNumber || '').toLowerCase())}"
           data-sub="${esc((sub || '').toLowerCase())}"
           data-proj="${esc((proj?.projectCode || '').toLowerCase())}"
           data-status="${t.status || ''}">

        <!-- QR pattern -->
        <div class="csp-style-e2a84d3a95">
          ${qrSvg}
        </div>

        <!-- Asset info -->
        <div>
          <div class="csp-style-a39ed2e3e0">${esc(t.tagNumber)}</div>
          <div
               class="font-mono csp-style-569b12466a">${esc(t.serialNumber)}</div>
        </div>

        <div class="csp-style-5e5bfe9a44">
          ${_statusBadge(t.status)}
          <span class="badge badge-outline">${t.mvaRating} MVA</span>
          <span class="badge badge-outline">${t.kvPrimary || '—'}/${t.kvSecondary || '—'} kV</span>
        </div>

        <div class="csp-style-728711384f">
          <span class="csp-style-be39d6e21a">Substation:</span> ${esc(sub)}
          ${proj ? `<span class="csp-style-13a6b082c3">· ${esc(proj.projectCode)}</span>` : ''}
        </div>

        <div class="csp-style-4b88b12b3c">
          ${esc(payload)}
        </div>

        <!-- Actions -->
        <div class="csp-style-98fa6f542e">
          <button class="btn btn-sm btn-primary"
                  data-csp-onclick="${sealDelegatedAction`ViewQRManager.printLabel('${t.id}')`}">Print Label</button>
          <button class="btn btn-sm btn-outline"
                  data-csp-onclick="${sealDelegatedAction`ViewQRManager.copyPayload('${t.id}')`}">Copy Payload</button>
          <button class="btn btn-sm btn-outline"
                  data-csp-onclick="${sealDelegatedAction`Router.navigate('/projects/${t.projectId}/transformers/${t.id}')`}">View Details</button>
        </div>
      </div>`;
  }

  /* ── Active filter state ─────────────────────────────────────────────── */
  let _activeStatus  = '';
  let _activeProject = '';

  /* ── Live filter / search ────────────────────────────────────────────── */
  function _applySearch() {
    const q    = (document.getElementById('qr-search')?.value || '').toLowerCase().trim();
    const stat = _activeStatus;
    const proj = _activeProject;

    let visible = 0;
    document.querySelectorAll('.card[id^="qr-card-"]').forEach(card => {
      const matchSearch = !q
        || card.dataset.tag.includes(q)
        || card.dataset.serial.includes(q)
        || card.dataset.sub.includes(q)
        || card.dataset.proj.includes(q);
      const matchStatus  = !stat || card.dataset.status === stat;
      const matchProject = !proj || card.dataset.proj === proj;
      const show = matchSearch && matchStatus && matchProject;
      card.style.display = show ? '' : 'none';
      if (show) visible++;
    });

    const countEl = document.getElementById('qr-visible-count');
    if (countEl) countEl.textContent = visible;
  }

  /* ── Status filter (public) ──────────────────────────────────────────── */
  function filterByStatus(status) {
    _activeStatus = status;
    document.querySelectorAll('[data-qr-status-filter]').forEach(btn => {
      const active = btn.dataset.qrStatusFilter === status;
      btn.style.background  = active ? 'var(--color-primary)' : '';
      btn.style.color       = active ? '#fff' : '';
      btn.style.borderColor = active ? 'var(--color-primary)' : '';
    });
    _applySearch();
  }

  /* ── Project filter (public) ─────────────────────────────────────────── */
  function filterByProject(projectCode) {
    _activeProject = projectCode.toLowerCase();
    _applySearch();
  }

  /* ── Main render ─────────────────────────────────────────────────────── */
  function render() {
    _activeStatus  = '';
    _activeProject = '';
    setBreadcrumb([{ label: 'QR Asset Manager' }]);

    const transformers = Transformers.all();

    if (transformers.length === 0) {
      renderMain(`
        <div class="page-header">
          <div>
            <h2 class="page-title">QR Asset Manager</h2>
            <p class="page-sub">Generate and print asset labels for transformers (labels encode the printed payload as a scannable QR code)</p>
          </div>
        </div>
        <div class="empty-state">
          <p>No transformers found. Add transformers via a project to generate asset labels.</p>
        </div>
      `);
      return;
    }

    const statuses = [...new Set(transformers.map(t => t.status).filter(Boolean))].sort();
    const projects = Projects.all();

    renderMain(`
      <div class="page-header">
        <div>
          <h2 class="page-title">QR Asset Manager</h2>
          <p class="page-sub">
            <span id="qr-visible-count">${transformers.length}</span> of
            ${transformers.length} transformer labels
          </p>
        </div>
        <div class="csp-style-01d87f70c7">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewQRManager.exportAllLabels()`}">
            &#x1F5B6; Print All Labels
          </button>
        </div>
      </div>

      <!-- Search & filter bar -->
      <div class="card csp-style-411eeb20f7">
        <input
          type="search"
          id="qr-search"
          class="form-control csp-style-d90bed4a18"
          placeholder="Search tag, serial, substation, project…"

          data-csp-oninput="${sealDelegatedAction`ViewQRManager._applySearch()`}"
        />

        <!-- Project filter -->
        ${projects.length > 1 ? `
          <select class="form-control csp-style-c4edf41a8f"
                  data-csp-onchange="${sealDelegatedAction`ViewQRManager.filterByProject(this.value)`}">
            <option value="">All Projects</option>
            ${projects.map(p => `<option value="${p.projectCode.toLowerCase()}">${p.projectCode}</option>`).join('')}
          </select>
        ` : ''}

        <!-- Status filter pills -->
        <div class="csp-style-035123bf3e">
          <button class="btn btn-sm btn-outline csp-style-2864b70525" data-qr-status-filter=""
                  data-csp-onclick="${sealDelegatedAction`ViewQRManager.filterByStatus('')`}"
                 >
            All
          </button>
          ${statuses.map(s => `
            <button class="btn btn-sm btn-outline" data-qr-status-filter="${s}"
                    data-csp-onclick="${sealDelegatedAction`ViewQRManager.filterByStatus('${s}')`}">
              ${s.replace(/_/g, ' ')}
            </button>`).join('')}
        </div>
      </div>

      <!-- Card grid -->
      <div class="csp-style-b3a7f1fe1a" id="qr-card-grid"
          >
        ${transformers.map(t => _renderCard(t)).join('')}
      </div>

      <!-- Print styles injected into head once -->
      <style id="qr-print-styles">
        @media print {
          .sidebar, .topbar, .page-header, #qr-search,
          [data-qr-status-filter], .btn { display: none !important; }
          #qr-card-grid { grid-template-columns: repeat(3, 1fr) !important; gap: 4mm !important; }
          .card { break-inside: avoid; border: 1px solid #ccc !important; }
        }
      </style>
    `);
  }

  /* ── Build label HTML block (shared by print functions) ─────────────── */
  function _buildLabelBlock(t) {
    const proj    = t.projectId ? Projects.find(t.projectId) : null;
    const sub     = proj ? proj.substationName : '—';
    const payload = resolvePayload(t);
    // Print size: 35mm × 35mm → at 96dpi, 35mm ≈ 132px; use explicit mm in SVG viewBox
    const qrSvg = buildQrSvg(payload, 21, 132);

    return `
      <div class="label">
        <div class="label-qr">${qrSvg}</div>
        <div class="label-body">
          <div class="label-tag">${esc(t.tagNumber)}</div>
          <div class="label-row"><span class="label-key">Serial:</span> ${esc(t.serialNumber)}</div>
          <div class="label-row"><span class="label-key">MVA:</span> ${t.mvaRating} | ${t.kvPrimary || '—'}/${t.kvSecondary || '—'} kV</div>
          <div class="label-row"><span class="label-key">Sub:</span> ${esc(sub)}</div>
          ${proj ? `<div class="label-row"><span class="label-key">Proj:</span> ${esc(proj.projectCode)}</div>` : ''}
          <div class="label-payload">${esc(payload)}</div>
          <div class="label-brand">&#9608;&#9608;&#9608; TRANSFORMER FSP &#9608;&#9608;&#9608;</div>
        </div>
      </div>`;
  }

  /* ── Print shell document ────────────────────────────────────────────── */
  function _printShell(bodyHtml) {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Transformer Asset Labels — TFSP</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: system-ui, Arial, sans-serif; font-size: 11px;
           background: #fff; color: #111; }
    .page { display: flex; flex-wrap: wrap; gap: 6mm; padding: 10mm; }
    .label {
      width: 90mm; min-height: 45mm;
      border: 1.5px solid #333;
      border-radius: 3px;
      display: flex;
      align-items: stretch;
      overflow: hidden;
      page-break-inside: avoid;
    }
    .label-qr {
      padding: 3mm;
      background: #fff;
      border-right: 1px solid #ccc;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .label-qr svg { width: 35mm; height: 35mm; }
    .label-body {
      padding: 3mm 3.5mm 2.5mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      flex: 1;
      overflow: hidden;
    }
    .label-tag   { font-size: 13px; font-weight: 800; letter-spacing: .04em;
                   color: #000; margin-bottom: 2px; font-family: monospace; }
    .label-row   { font-size: 9px; line-height: 1.5; color: #333; }
    .label-key   { font-weight: 600; }
    .label-payload { font-size: 7.5px; color: #666; font-family: monospace;
                     word-break: break-all; margin-top: 2px; line-height: 1.3; }
    .label-brand { margin-top: 3px; font-size: 7.5px; font-weight: 700;
                   letter-spacing: .07em; color: #555; text-align: center;
                   border-top: 1px solid #ddd; padding-top: 2px; }
    @media print {
      body  { margin: 0; }
      .page { padding: 5mm; }
    }
  </style>
</head>
<body>${bodyHtml}</body>
</html>`;
  }

  /* ── Print label — single transformer ───────────────────────────────── */
  function printLabel(transformerId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }

    if (!_buildMatrix(resolvePayload(t))) { toast('Payload exceeds QR capacity', 'danger'); return; }
    const win = window.open('', '_blank', 'width=540,height=420');
    if (!win) { toast('Popup blocked — please allow popups for this site', 'danger'); return; }

    win.document.write(_printShell(`<div class="page">${_buildLabelBlock(t)}</div>`));
    win.document.close();
    win.focus();
    win.print();
  }

  /* ── Export all labels ───────────────────────────────────────────────── */
  function exportAllLabels() {
    const transformers = Transformers.all();
    if (transformers.length === 0) { toast('No transformers to print', 'danger'); return; }

    if (transformers.some(t => !_buildMatrix(resolvePayload(t)))) { toast('A payload exceeds QR capacity', 'danger'); return; }
    const labelsHtml = transformers.map(t => _buildLabelBlock(t)).join('');

    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) { toast('Popup blocked — please allow popups for this site', 'danger'); return; }

    win.document.write(_printShell(`<div class="page">${labelsHtml}</div>`));
    win.document.close();
    win.focus();
    win.print();
  }

  /* ── Copy payload to clipboard ───────────────────────────────────────── */
  function copyPayload(transformerId) {
    const t = Transformers.find(transformerId);
    if (!t) { toast('Transformer not found', 'danger'); return; }
    const payload = resolvePayload(t);

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(payload)
        .then(() => toast('Label payload copied to clipboard', 'success'))
        .catch(() => _fallbackCopy(payload));
    } else {
      _fallbackCopy(payload);
    }
  }

  function _fallbackCopy(text) {
    prompt('Copy this label payload:', text);
  }

  /* ── Public API ──────────────────────────────────────────────────────── */
  return {
    render,
    buildQrSvg,
    buildQrMatrix: _buildMatrix,
    printLabel,
    copyPayload,
    filterByStatus,
    filterByProject,
    exportAllLabels,
    _applySearch,
  };
})();
