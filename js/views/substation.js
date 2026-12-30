/**
 * views/substation.js — Substation Bay & Equipment Register
 *
 * Registers all bays, switchgear, and primary equipment in the substation
 * for each project. Includes a text-based SVG single-line diagram showing
 * bays as vertical columns with bus bars, breaker symbols, and transformer
 * symbols, colour-coded by status.
 *
 * Table: substationBays
 * Fields: id, bayId, projectId, bayType, voltageLevel_kV, bayName,
 *   busbarSystem, status, linkedTransformerId, equipmentList (JSON),
 *   installationDate, notes, createdAt, updatedAt
 */

const ViewSubstation = globalThis.ViewSubstation = (() => {

  /* ── Constants ──────────────────────────────────────────────────────── */

  const BAY_TYPES = [
    'TRANSFORMER_BAY', 'LINE_BAY', 'BUS_COUPLER', 'CAPACITOR_BANK',
    'REACTOR_BAY', 'CONTROL_ROOM', 'METERING',
  ];

  const BAY_TYPE_LABELS = {
    TRANSFORMER_BAY: 'Transformer Bay',
    LINE_BAY:        'Line Bay',
    BUS_COUPLER:     'Bus Coupler',
    CAPACITOR_BANK:  'Capacitor Bank',
    REACTOR_BAY:     'Reactor Bay',
    CONTROL_ROOM:    'Control Room',
    METERING:        'Metering',
  };

  const BAY_STATUSES = ['ENERGIZED', 'DE_ENERGIZED', 'UNDER_CONSTRUCTION', 'PLANNED'];

  const STATUS_COLOR = {
    ENERGIZED:          '#22c55e',
    DE_ENERGIZED:       '#9ca3af',
    UNDER_CONSTRUCTION: '#f59e0b',
    PLANNED:            '#3b82f6',
  };

  const STATUS_BADGE_CLS = {
    ENERGIZED:          'badge-success',
    DE_ENERGIZED:       'badge-outline',
    UNDER_CONSTRUCTION: 'badge-warning',
    PLANNED:            'badge-info',
  };

  const BUSBAR_SYSTEMS = ['SINGLE', 'DOUBLE', '1.5_BREAKER'];

  const EQUIPMENT_TYPES = [
    'CIRCUIT_BREAKER', 'DISCONNECTOR', 'EARTH_SWITCH', 'CURRENT_TRANSFORMER',
    'VOLTAGE_TRANSFORMER', 'SURGE_ARRESTER', 'BUSBAR', 'CABLE', 'INSTRUMENT_PANEL',
  ];

  const EQUIP_LABELS = {
    CIRCUIT_BREAKER:      'Circuit Breaker',
    DISCONNECTOR:         'Disconnector',
    EARTH_SWITCH:         'Earth Switch',
    CURRENT_TRANSFORMER:  'Current Transformer',
    VOLTAGE_TRANSFORMER:  'Voltage Transformer',
    SURGE_ARRESTER:       'Surge Arrester',
    BUSBAR:               'Busbar',
    CABLE:                'Cable',
    INSTRUMENT_PANEL:     'Instrument Panel',
  };

  /* ── Pure helpers ────────────────────────────────────────────────────── */

  function _fmtDate(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return isNaN(d) ? dateStr : d.toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  function _today() {
    return new Date().toISOString().slice(0, 10);
  }

  function _nextCode() {
    const all  = DB.all('substationBays');
    const nums = all
      .map(b => parseInt((b.bayId || '').replace('BAY-', ''), 10))
      .filter(n => !isNaN(n));
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return 'BAY-' + String(next).padStart(3, '0');
  }

  const _SEED_BAY_TYPES    = { TRANSFORMER: 'TRANSFORMER_BAY' };
  const _SEED_BAY_STATUSES = { COMMISSIONED: 'ENERGIZED', COMMISSIONING: 'UNDER_CONSTRUCTION' };
  const _SEED_BAY_EQUIP    = [['cbTag', 'CIRCUIT_BREAKER'], ['ds1Tag', 'DISCONNECTOR'], ['ds2Tag', 'DISCONNECTOR'], ['earthSwitchTag', 'EARTH_SWITCH']];

  function _normaliseBays() {
    DB.all('substationBays').forEach(b => {
      const patch = {};
      if (b.bayType && !BAY_TYPES.includes(b.bayType) && _SEED_BAY_TYPES[b.bayType]) patch.bayType = _SEED_BAY_TYPES[b.bayType];
      if (b.status && !BAY_STATUSES.includes(b.status) && _SEED_BAY_STATUSES[b.status]) patch.status = _SEED_BAY_STATUSES[b.status];
      if (b.voltageLevel_kV == null && b.voltageKV != null) patch.voltageLevel_kV = b.voltageKV;
      if (!b.linkedTransformerId && b.transformerId) patch.linkedTransformerId = b.transformerId;
      if (!b.equipmentList && _SEED_BAY_EQUIP.some(([k]) => b[k])) {
        patch.equipmentList = _SEED_BAY_EQUIP.filter(([k]) => b[k])
          .map(([k, type]) => ({ tag: b[k], type, make: '', rating: '', status: '' }));
      }
      if (Object.keys(patch).length) DB.update('substationBays', b.id, patch);
    });
  }

  function _allBays() {
    _normaliseBays();
    return DB.all('substationBays')
      .sort((a, b) => (a.bayId || '').localeCompare(b.bayId || ''));
  }

  function _baysByProject(pid) {
    return _allBays().filter(b => b.projectId === pid);
  }

  function _parseEquipment(bay) {
    if (!bay.equipmentList) return [];
    if (Array.isArray(bay.equipmentList)) return bay.equipmentList;
    try { return JSON.parse(bay.equipmentList); } catch { return []; }
  }

  function _statusBadge(status) {
    const cls = STATUS_BADGE_CLS[status] || 'badge-outline';
    return `<span class="badge ${cls}">${(status || '').replace(/_/g, ' ')}</span>`;
  }

  function _userName(userId) {
    if (!userId) return '—';
    const u = DB.all('users').find(u => u.id === userId);
    return u ? u.fullName : '—';
  }

  /* ── SVG Single-Line Diagram ─────────────────────────────────────────── */

  function _buildSingleLineDiagram(bays) {
    if (bays.length === 0) {
      return `<div class="csp-style-1955140acb">
        No bays registered. Add bays to generate diagram.
      </div>`;
    }

    const COL_W   = 90;
    const SVG_H   = 260;
    const BUS_Y   = 60;         // main busbar Y position
    const BUS2_Y  = 90;         // second busbar (double bus)
    const BRK_H   = 14;
    const BRK_W   = 20;
    const TF_SIZE = 22;

    const svgW = Math.max(bays.length * COL_W + 60, 400);

    // Column positions
    const cols = bays.map((b, i) => ({ bay: b, cx: 50 + i * COL_W + COL_W / 2 }));

    // Determine if any bay uses double bus
    const hasDouble = bays.some(b => b.busbarSystem === 'DOUBLE' || b.busbarSystem === '1.5_BREAKER');

    let elements = '';

    // --- Bus bar horizontal lines ---
    const busX1 = 40;
    const busX2 = svgW - 20;

    elements += `
      <!-- Main busbar -->
      <line x1="${busX1}" y1="${BUS_Y}" x2="${busX2}" y2="${BUS_Y}"
        stroke="#1e3a5f" stroke-width="4" stroke-linecap="round"/>
      <text x="${busX1 - 4}" y="${BUS_Y + 4}" text-anchor="end" font-size="9"
        fill="var(--color-text-muted)">BB1</text>
    `;
    if (hasDouble) {
      elements += `
        <!-- Second busbar -->
        <line x1="${busX1}" y1="${BUS2_Y}" x2="${busX2}" y2="${BUS2_Y}"
          stroke="#1e3a5f" stroke-width="3" stroke-dasharray="8,4" stroke-linecap="round"/>
        <text x="${busX1 - 4}" y="${BUS2_Y + 4}" text-anchor="end" font-size="9"
          fill="var(--color-text-muted)">BB2</text>
      `;
    }

    // --- Per-bay column elements ---
    cols.forEach(({ bay, cx }) => {
      const color     = STATUS_COLOR[bay.status] || '#9ca3af';
      const isTf      = bay.bayType === 'TRANSFORMER_BAY';
      const isCoupler = bay.bayType === 'BUS_COUPLER';
      const busY      = bay.busbarSystem === 'DOUBLE' ? BUS2_Y : BUS_Y;

      // Vertical feeder line from bus down
      const lineTop  = busY;
      const lineBot  = SVG_H - 50;
      elements += `
        <line x1="${cx}" y1="${lineTop}" x2="${cx}" y2="${lineBot}"
          stroke="${color}" stroke-width="2"/>
      `;

      // Disconnector symbol (short horizontal stub) just below bus
      const discY = busY + 16;
      elements += `
        <line x1="${cx - 10}" y1="${discY}" x2="${cx + 10}" y2="${discY}"
          stroke="${color}" stroke-width="2"/>
        <line x1="${cx}" y1="${discY}" x2="${cx + 14}" y2="${discY - 8}"
          stroke="${color}" stroke-width="1.5"/>
      `;

      // Circuit breaker rectangle
      const brkY = discY + 22;
      elements += `
        <rect x="${cx - BRK_W / 2}" y="${brkY}" width="${BRK_W}" height="${BRK_H}"
          fill="${bay.status === 'ENERGIZED' ? color : 'none'}"
          stroke="${color}" stroke-width="1.5" rx="2"/>
      `;

      // Transformer symbol (two concentric circles) or capacitor or reactor
      const symY = brkY + BRK_H + 28;
      if (isTf) {
        // Primary circle
        elements += `
          <circle cx="${cx}" cy="${symY}" r="${TF_SIZE / 2 + 2}"
            fill="none" stroke="${color}" stroke-width="2"/>
          <!-- T label -->
          <text x="${cx}" y="${symY + 4}" text-anchor="middle"
            font-size="10" font-weight="700" fill="${color}">T</text>
        `;
      } else if (bay.bayType === 'CAPACITOR_BANK') {
        // Capacitor symbol (two parallel lines)
        elements += `
          <line x1="${cx - 10}" y1="${symY - 4}" x2="${cx + 10}" y2="${symY - 4}"
            stroke="${color}" stroke-width="3"/>
          <line x1="${cx - 10}" y1="${symY + 4}" x2="${cx + 10}" y2="${symY + 4}"
            stroke="${color}" stroke-width="3"/>
        `;
      } else if (bay.bayType === 'REACTOR_BAY') {
        // Inductor symbol (3 bumps)
        const ry = symY;
        elements += `
          <path d="M${cx - 14},${ry} a7,7 0 1,1 14,0 a7,7 0 1,1 14,0"
            fill="none" stroke="${color}" stroke-width="2"/>
        `;
      } else if (isCoupler) {
        // Bus coupler — just a vertical double line
        elements += `
          <line x1="${cx - 3}" y1="${symY - 12}" x2="${cx - 3}" y2="${symY + 12}"
            stroke="${color}" stroke-width="3"/>
          <line x1="${cx + 3}" y1="${symY - 12}" x2="${cx + 3}" y2="${symY + 12}"
            stroke="${color}" stroke-width="3"/>
        `;
      } else {
        // Generic feeder arrow (triangle)
        elements += `
          <polygon points="${cx},${symY + 10} ${cx - 8},${symY - 8} ${cx + 8},${symY - 8}"
            fill="none" stroke="${color}" stroke-width="1.5"/>
        `;
      }

      // Bay label
      elements += `
        <text x="${cx}" y="${SVG_H - 28}" text-anchor="middle"
          font-size="9" font-weight="600" fill="var(--color-text)">${esc(bay.bayId)}</text>
        <text x="${cx}" y="${SVG_H - 16}" text-anchor="middle"
          font-size="8" fill="var(--color-text-muted)"
          >${esc((bay.bayName || '').slice(0, 10))}${(bay.bayName || '').length > 10 ? '…' : ''}</text>
        <text x="${cx}" y="${SVG_H - 5}" text-anchor="middle"
          font-size="8" fill="${color}">${bay.voltageLevel_kV ? bay.voltageLevel_kV + ' kV' : ''}</text>
      `;
    });

    // Legend
    const lgX = svgW - 180;
    const lgY = 8;
    const legendItems = [
      { color: STATUS_COLOR.ENERGIZED,          label: 'Energized' },
      { color: STATUS_COLOR.PLANNED,            label: 'Planned' },
      { color: STATUS_COLOR.UNDER_CONSTRUCTION, label: 'Under Construction' },
      { color: STATUS_COLOR.DE_ENERGIZED,       label: 'De-Energized' },
    ];
    const legendSvg = legendItems.map((li, i) => `
      <rect x="${lgX}" y="${lgY + i * 14}" width="10" height="8"
        fill="${li.color}" rx="2"/>
      <text x="${lgX + 14}" y="${lgY + i * 14 + 7.5}" font-size="8.5"
        fill="var(--color-text-muted)">${li.label}</text>
    `).join('');

    return `
      <svg class="csp-style-50e9cbf6d9" viewBox="0 0 ${svgW} ${SVG_H}" width="${svgW}" height="${SVG_H}"
       >
        <!-- Background -->
        <rect width="${svgW}" height="${SVG_H}" fill="var(--color-bg-secondary)" rx="6"/>
        ${elements}
        ${legendSvg}
        <!-- Title -->
        <text x="14" y="20" font-size="10" font-weight="700"
          fill="var(--color-text)">SUBSTATION SINGLE-LINE DIAGRAM</text>
      </svg>
    `;
  }

  /* ── Equipment summary ───────────────────────────────────────────────── */

  function _buildEquipmentSummary(bays) {
    let total = 0, energized = 0, deenergized = 0;
    bays.forEach(b => {
      const equip = _parseEquipment(b);
      total       += equip.length;
      energized   += equip.filter(e => e.status === 'ENERGIZED').length;
      deenergized += equip.filter(e => e.status === 'DE_ENERGIZED').length;
    });
    const other = total - energized - deenergized;
    return `
      <div class="csp-style-fe007c36d1">
        <div class="card csp-style-5c6860ae02">
          <div class="csp-style-8e17883fbd">${total}</div>
          <div class="csp-style-8afb2c84c8">Total Equipment</div>
        </div>
        <div class="card csp-style-5c6860ae02">
          <div class="csp-style-46833262ac">${energized}</div>
          <div class="csp-style-8afb2c84c8">Energized</div>
        </div>
        <div class="card csp-style-5c6860ae02">
          <div class="csp-style-1f9b0b9805">${deenergized}</div>
          <div class="csp-style-8afb2c84c8">De-Energized</div>
        </div>
        <div class="card csp-style-5c6860ae02">
          <div class="csp-style-34eea4a20d">${other}</div>
          <div class="csp-style-8afb2c84c8">Other Status</div>
        </div>
        <div class="card csp-style-5c6860ae02">
          <div class="csp-style-46833262ac">
            ${bays.filter(b => b.status === 'ENERGIZED').length}
          </div>
          <div class="csp-style-8afb2c84c8">Energized Bays</div>
        </div>
        <div class="card csp-style-5c6860ae02">
          <div class="csp-style-b9e8532f5d">${bays.length}</div>
          <div class="csp-style-8afb2c84c8">Total Bays</div>
        </div>
      </div>
    `;
  }

  /* ── Equipment register (expandable per bay) ────────────────────────── */

  function _buildEquipmentRegister(bays) {
    if (bays.length === 0) return '';
    return `
      <div class="card csp-style-561f378bf0">
        <div class="card-header"><h3>Equipment Register</h3></div>
        <div class="card-body csp-style-41d7d7e25b">
          ${bays.map(b => {
            const equip = _parseEquipment(b);
            const eRows = equip.length === 0
              ? '<tr><td class="csp-style-a6b5bd791a" colspan="5">No equipment listed</td></tr>'
              : equip.map(e => `
                <tr>
                  <td class="font-mono csp-style-a726b01e4d">${e.tag || '—'}</td>
                  <td class="csp-style-1fe8667280">${EQUIP_LABELS[e.type] || e.type || '—'}</td>
                  <td class="csp-style-1fe8667280">${e.make || '—'}</td>
                  <td class="csp-style-1fe8667280">${e.rating || '—'}</td>
                  <td>${_statusBadge(e.status || '')}</td>
                </tr>
              `).join('');
            return `
              <details class="csp-style-09fffb5594">
                <summary class="csp-style-15ae1489f7">
                  <span class="csp-style-eed0f8fb89">${b.bayId}</span>
                  <span class="csp-style-98638e6a11">
                    ${esc(b.bayName || BAY_TYPE_LABELS[b.bayType] || b.bayType)}
                  </span>
                  ${_statusBadge(b.status)}
                  <span class="csp-style-0d5b477759">
                    ${equip.length} item${equip.length !== 1 ? 's' : ''}
                  </span>
                </summary>
                <div class="csp-style-0ddf068bfb">
                  <table class="data-table csp-style-1169661891">
                    <thead><tr>
                      <th>Tag</th><th>Type</th><th>Make</th><th>Rating</th><th>Status</th>
                    </tr></thead>
                    <tbody>${eRows}</tbody>
                  </table>
                </div>
              </details>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  /* ── Render entry point ──────────────────────────────────────────────── */

  function render(projectId) {
    if (projectId) {
      _renderForProject(projectId);
    } else {
      _renderPicker();
    }
  }

  /* ── Picker ──────────────────────────────────────────────────────────── */

  function _renderPicker() {
    setBreadcrumb([{ label: 'Substation Register' }]);

    const projects = Projects.all();
    const allBays  = _allBays();

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Substation Bay &amp; Equipment Register</div>
          <div class="page-sub">Bay register, single-line diagram, and equipment inventory per project</div>
        </div>
      </div>

      ${projects.length === 0
        ? `<div class="card"><div class="card-body">
            <div class="empty-state"><p>No projects found. Create a project first.</p></div>
           </div></div>`
        : `<div class="card csp-style-b9e7e46305">
            <table class="data-table">
              <thead><tr>
                <th>Project</th>
                <th>Code</th>
                <th>Bays</th>
                <th>Energized</th>
                <th>Under Construction</th>
                <th>Planned</th>
                <th>Last Updated</th>
                <th>Actions</th>
              </tr></thead>
              <tbody>
                ${projects.map(p => {
                  const bays       = allBays.filter(b => b.projectId === p.id);
                  const energized  = bays.filter(b => b.status === 'ENERGIZED').length;
                  const underConst = bays.filter(b => b.status === 'UNDER_CONSTRUCTION').length;
                  const planned    = bays.filter(b => b.status === 'PLANNED').length;
                  const latest     = bays.sort((a, b) =>
                    (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0] || null;
                  return `<tr>
                    <td class="font-medium csp-style-d760798ee1"
                        data-csp-onclick="${sealDelegatedAction`ViewSubstation.render('${p.id}')`}">${(p.title || p.projectCode || "Project")}</td>
                    <td class="font-mono csp-style-1fe8667280">${p.projectCode || '—'}</td>
                    <td class="csp-style-91a87015f4">
                      ${bays.length > 0
                        ? `<span class="font-medium">${bays.length}</span>`
                        : `<span class="csp-style-e5242a0e2c">0</span>`}
                    </td>
                    <td class="csp-style-91a87015f4">
                      ${energized > 0
                        ? `<span class="badge badge-success">${energized}</span>`
                        : `<span class="csp-style-e5242a0e2c">—</span>`}
                    </td>
                    <td class="csp-style-91a87015f4">
                      ${underConst > 0
                        ? `<span class="badge badge-warning">${underConst}</span>`
                        : `<span class="csp-style-e5242a0e2c">—</span>`}
                    </td>
                    <td class="csp-style-91a87015f4">
                      ${planned > 0
                        ? `<span class="badge badge-info">${planned}</span>`
                        : `<span class="csp-style-e5242a0e2c">—</span>`}
                    </td>
                    <td class="csp-style-9bcd21d223">
                      ${latest ? _fmtDate(latest.updatedAt) : '<span class="csp-style-e5242a0e2c">—</span>'}
                    </td>
                    <td>
                      <div class="csp-style-5600189ee1">
                        <button class="btn btn-sm btn-outline"
                          data-csp-onclick="${sealDelegatedAction`ViewSubstation.render('${p.id}')`}">View</button>
                        <button class="btn btn-sm btn-primary"
                          data-csp-onclick="${sealDelegatedAction`ViewSubstation.openAddModal('${p.id}')`}">+ Add Bay</button>
                      </div>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`}
    `);
  }

  /* ── Detail view for a single project ───────────────────────────────── */

  function _renderForProject(projectId) {
    const p = Projects.all().find(p => p.id === projectId);
    if (!p) { toast('Project not found', 'danger'); return; }

    const bays    = _baysByProject(projectId);
    const isAdmin = Auth.can(['ADMIN']);

    setBreadcrumb([
      { label: 'Substation Register', href: '/substation' },
      { label: (p.title || p.projectCode || "Project") },
    ]);

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Substation — ${(p.title || p.projectCode || "Project")}</div>
          <div class="page-sub">${p.projectCode || ''} · ${bays.length} bay${bays.length !== 1 ? 's' : ''} registered</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewSubstation.render()`}">← All Projects</button>
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewSubstation.printRegister('${p.id}')`}">Print Register</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewSubstation.openAddModal('${p.id}')`}">+ Add Bay</button>
        </div>
      </div>

      ${_buildEquipmentSummary(bays)}

      <!-- Single-line diagram -->
      <div class="card csp-style-561f378bf0">
        <div class="card-header">
          <h3>Single-Line Diagram</h3>
          <span class="csp-style-1f055d24db">Schematic — not to scale</span>
        </div>
        <div class="card-body csp-style-3c409baa37">
          ${_buildSingleLineDiagram(bays)}
        </div>
      </div>

      <!-- Bay list table -->
      <div class="card csp-style-561f378bf0">
        <div class="card-header"><h3>Bay List (${bays.length})</h3></div>
        ${bays.length === 0
          ? `<div class="card-body">
              <div class="empty-state">
                <p>No bays registered for this project yet.</p>
                <button class="btn btn-primary csp-style-2239d6d55d"
                  data-csp-onclick="${sealDelegatedAction`ViewSubstation.openAddModal('${p.id}')`}">+ Add First Bay</button>
              </div>
             </div>`
          : `<div class="csp-style-0ddf068bfb">
              <table class="data-table">
                <thead><tr>
                  <th>Bay Code</th><th>Name</th><th>Type</th>
                  <th>Voltage (kV)</th><th>Busbar</th><th>Status</th>
                  <th>Linked Transformer</th><th>Equipment</th>
                  <th>Install Date</th><th>Actions</th>
                </tr></thead>
                <tbody>
                  ${bays.map(b => {
                    const equip  = _parseEquipment(b);
                    const linked = b.linkedTransformerId ? Transformers.find(b.linkedTransformerId) : null;
                    return `<tr>
                      <td class="font-mono font-medium">${b.bayId}</td>
                      <td>${esc(b.bayName || '—')}</td>
                      <td class="csp-style-1fe8667280">${BAY_TYPE_LABELS[b.bayType] || b.bayType}</td>
                      <td class="csp-style-91a87015f4">${b.voltageLevel_kV != null ? b.voltageLevel_kV : '—'}</td>
                      <td class="csp-style-a726b01e4d">${(b.busbarSystem || '').replace(/_/g, ' ')}</td>
                      <td>${_statusBadge(b.status)}</td>
                      <td class="csp-style-1fe8667280">
                        ${linked
                          ? `<a class="csp-style-1e83a9d81d" href="#" data-csp-onclick="${sealDelegatedAction`Router.navigate('/projects/${linked.projectId}/transformers/${linked.id}');return false`}"
                              >${linked.tagNumber}</a>`
                          : '<span class="csp-style-e5242a0e2c">—</span>'}
                      </td>
                      <td class="csp-style-91a87015f4">
                        ${equip.length > 0
                          ? `<span class="badge badge-outline">${equip.length}</span>`
                          : `<span class="csp-style-e5242a0e2c">0</span>`}
                      </td>
                      <td class="csp-style-9bcd21d223">${_fmtDate(b.installationDate)}</td>
                      <td>
                        <div class="csp-style-3345829959">
                          <button class="btn btn-sm btn-outline"
                            data-csp-onclick="${sealDelegatedAction`ViewSubstation.openEditModal('${b.id}')`}">Edit</button>
                          ${isAdmin
                            ? `<button class="btn btn-sm btn-danger"
                                 data-csp-onclick="${sealDelegatedAction`ViewSubstation.deleteBay('${b.id}','${p.id}')`}">Del</button>`
                            : ''}
                        </div>
                      </td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
             </div>`}
      </div>

      ${_buildEquipmentRegister(bays)}
    `);
  }

  /* ── Bay form helpers ────────────────────────────────────────────────── */

  function _equipmentRowHtml(e, idx) {
    return `
      <tr class="csp-style-1fe8667280" id="eq-row-${idx}">
        <td><input class="csp-style-581be415aa" type="text" name="eq_tag_${idx}" value="${e.tag || ''}"
          placeholder="e.g. CB-01"></td>
        <td>
          <select name="eq_type_${idx}">
            ${EQUIPMENT_TYPES.map(t =>
              `<option value="${t}" ${e.type === t ? 'selected' : ''}>${EQUIP_LABELS[t]}</option>`
            ).join('')}
          </select>
        </td>
        <td><input class="csp-style-581be415aa" type="text" name="eq_make_${idx}" value="${e.make || ''}"
          placeholder="e.g. ABB"></td>
        <td><input class="csp-style-581be415aa" type="text" name="eq_rating_${idx}" value="${e.rating || ''}"
          placeholder="e.g. 245kV"></td>
        <td>
          <select name="eq_status_${idx}">
            ${['ENERGIZED','DE_ENERGIZED','UNDER_CONSTRUCTION','PLANNED','DECOMMISSIONED'].map(s =>
              `<option ${e.status === s ? 'selected' : ''}>${s}</option>`
            ).join('')}
          </select>
        </td>
        <td>
          <button type="button" class="btn btn-sm btn-danger"
            data-csp-onclick="${sealDelegatedAction`document.getElementById('eq-row-${idx}').remove()`}">✕</button>
        </td>
      </tr>
    `;
  }

  function _addEquipmentRow() {
    const tbody = document.getElementById('eq-tbody');
    if (!tbody) return;
    const idx = Date.now();
    const tr  = document.createElement('tr');
    tr.id     = `eq-row-${idx}`;
    tr.style.fontSize = '.82rem';
    tr.innerHTML = `
      <td><input class="csp-style-581be415aa" type="text" name="eq_tag_${idx}" placeholder="e.g. CB-01"></td>
      <td>
        <select name="eq_type_${idx}">
          ${EQUIPMENT_TYPES.map(t => `<option value="${t}">${EQUIP_LABELS[t]}</option>`).join('')}
        </select>
      </td>
      <td><input class="csp-style-581be415aa" type="text" name="eq_make_${idx}" placeholder="e.g. ABB"></td>
      <td><input class="csp-style-581be415aa" type="text" name="eq_rating_${idx}" placeholder="e.g. 245kV"></td>
      <td>
        <select name="eq_status_${idx}">
          <option>PLANNED</option>
          <option>UNDER_CONSTRUCTION</option>
          <option>ENERGIZED</option>
          <option>DE_ENERGIZED</option>
          <option>DECOMMISSIONED</option>
        </select>
      </td>
      <td>
        <button type="button" class="btn btn-sm btn-danger"
          data-csp-onclick="${sealDelegatedAction`document.getElementById('eq-row-${idx}').remove()`}">✕</button>
      </td>
    `;
    tbody.appendChild(tr);
  }

  function _collectEquipmentFromForm() {
    const tbody = document.getElementById('eq-tbody');
    if (!tbody) return [];
    const rows = tbody.querySelectorAll('tr[id^="eq-row-"]');
    const items = [];
    rows.forEach(row => {
      const id = row.id.replace('eq-row-', '');
      const tag    = (row.querySelector(`[name="eq_tag_${id}"]`)?.value || '').trim();
      const type   = row.querySelector(`[name="eq_type_${id}"]`)?.value || '';
      const make   = (row.querySelector(`[name="eq_make_${id}"]`)?.value || '').trim();
      const rating = (row.querySelector(`[name="eq_rating_${id}"]`)?.value || '').trim();
      const status = row.querySelector(`[name="eq_status_${id}"]`)?.value || '';
      if (tag || type) items.push({ tag, type, make, rating, status });
    });
    return items;
  }

  function _bayFormHtml(bay, projectId, transformers) {
    const equip = bay ? _parseEquipment(bay) : [];
    return `
      <form class="csp-style-87f8513957" id="sub-bay-form">
        <div class="form-row">
          <div class="form-group">
            <label for="substation-bayName-1">Bay Name *</label>
            <input type="text" name="bayName" required
              value="${esc(bay ? bay.bayName || '' : '')}" placeholder="e.g. TR-1 Bay" id="substation-bayName-1">
          </div>
          <div class="form-group">
            <label for="substation-bayType-2">Bay Type *</label>
            <select name="bayType" required id="substation-bayType-2">
              ${bay && bay.bayType && !BAY_TYPES.includes(bay.bayType) ? `<option value="${bay.bayType}" selected>${bay.bayType}</option>` : ''}
              ${BAY_TYPES.map(t =>
                `<option value="${t}" ${bay && bay.bayType === t ? 'selected' : ''}>
                  ${BAY_TYPE_LABELS[t]}
                </option>`
              ).join('')}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="substation-voltageLevel_kV-3">Voltage Level (kV) *</label>
            <input type="number" name="voltageLevel_kV" required step="any"
              value="${bay ? bay.voltageLevel_kV || '' : ''}" placeholder="e.g. 132" id="substation-voltageLevel_kV-3">
          </div>
          <div class="form-group">
            <label for="substation-busbarSystem-4">Busbar System</label>
            <select name="busbarSystem" id="substation-busbarSystem-4">
              ${BUSBAR_SYSTEMS.map(s =>
                `<option ${bay && bay.busbarSystem === s ? 'selected' : ''}>${s}</option>`
              ).join('')}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="substation-status-5">Status *</label>
            <select name="status" required id="substation-status-5">
              ${bay && bay.status && !BAY_STATUSES.includes(bay.status) ? `<option selected>${bay.status}</option>` : ''}
              ${BAY_STATUSES.map(s =>
                `<option ${bay && bay.status === s ? 'selected' : ''}>${s}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="substation-installationDate-6">Installation Date</label>
            <input type="date" name="installationDate"
              value="${bay ? bay.installationDate || '' : ''}" id="substation-installationDate-6">
          </div>
        </div>
        <div class="form-group">
          <label for="substation-linkedTransformerId-7">Link to Transformer</label>
          <select name="linkedTransformerId" id="substation-linkedTransformerId-7">
            <option value="">None</option>
            ${transformers.map(t =>
              `<option value="${t.id}" ${bay && bay.linkedTransformerId === t.id ? 'selected' : ''}>
                ${t.tagNumber} (${t.serialNumber})
              </option>`
            ).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="substation-notes-8">Notes</label>
          <textarea name="notes" rows="2"
            placeholder="Protection, earthing, metering details…" id="substation-notes-8">${bay ? bay.notes || '' : ''}</textarea>
        </div>

        <hr class="csp-style-be9af60f7b">
        <div class="csp-style-ef150f7245">
          <span class="csp-style-913e82693d">Equipment List</span>
          <button type="button" class="btn btn-sm btn-outline"
            data-csp-onclick="${sealDelegatedAction`ViewSubstation._addEquipmentRow()`}">+ Add Equipment</button>
        </div>
        <div class="csp-style-0ddf068bfb">
          <table class="data-table csp-style-04ffae98db">
            <thead><tr>
              <th>Tag</th><th>Type</th><th>Make</th><th>Rating</th><th>Status</th><th></th>
            </tr></thead>
            <tbody id="eq-tbody">
              ${equip.map((e, i) => _equipmentRowHtml(e, i)).join('')}
            </tbody>
          </table>
        </div>

        <div class="form-actions csp-style-2239d6d55d">
          <button type="button" class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">
            ${bay ? 'Save Changes' : 'Add Bay'}
          </button>
        </div>
      </form>
    `;
  }

  /* ── Add modal ───────────────────────────────────────────────────────── */

  function openAddModal(projectId) {
    const transformers = Transformers.all();
    Modal.open('Add Substation Bay', _bayFormHtml(null, projectId, transformers), 'lg');
    document.getElementById('sub-bay-form').addEventListener('submit', e => {
      e.preventDefault();
      createBay(new FormData(e.target), projectId);
    });
  }

  /* ── Edit modal ──────────────────────────────────────────────────────── */

  function openEditModal(bayId) {
    const bay          = _allBays().find(b => b.id === bayId);
    if (!bay) { toast('Bay not found', 'danger'); return; }
    const transformers = Transformers.all();
    Modal.open(`Edit Bay — ${esc(bay.bayId)}`, _bayFormHtml(bay, bay.projectId, transformers), 'lg');
    document.getElementById('sub-bay-form').addEventListener('submit', e => {
      e.preventDefault();
      updateBay(bayId, new FormData(e.target), bay.projectId);
    });
  }

  function validateBay(formData, projectId, currentId, equipment) {
    const name = String(formData.get('bayName') || '').trim();
    const rawVoltage = formData.get('voltageLevel_kV');
    const voltage = Number(rawVoltage);
    const date = formData.get('installationDate');
    const transformerId = formData.get('linkedTransformerId');
    const transformer = transformerId ? Transformers.find(transformerId) : null;
    if (!Projects.find(projectId) || name.length < 2 || name.length > 150) {
      toast('Select an existing project and enter a bay name', 'danger'); return false;
    }
    if (rawVoltage && (!Number.isFinite(voltage) || voltage <= 0)) {
      toast('Voltage must be a positive number', 'danger'); return false;
    }
    if (date && (date < '1950-01-01' || date > new Date(Date.now() + 86400000).toISOString().slice(0, 10))) {
      toast('Enter a valid installation date', 'danger'); return false;
    }
    if (transformerId && (!transformer || transformer.projectId !== projectId)) {
      toast('Linked transformer must belong to this project', 'danger'); return false;
    }
    const tags = equipment.map(e => String(e.tag || '').trim().toLowerCase());
    if (equipment.some(e => !e.type || !e.tag) || new Set(tags).size !== tags.length) {
      toast('Each equipment row needs a unique tag and a type', 'danger'); return false;
    }
    const otherTags = DB.all('substationBays').filter(b => b.projectId === projectId && b.id !== currentId)
      .flatMap(b => _parseEquipment(b).map(e => String(e.tag || '').trim().toLowerCase()));
    if (tags.some(tag => otherTags.includes(tag))) {
      toast('Equipment tags must be unique within the project', 'danger'); return false;
    }
    return true;
  }

  function saveBay(formData, projectId, bayId = null) {
    const prev = bayId ? _allBays().find(b => b.id === bayId) : null;
    if (bayId && !prev) return;
    const parentId = prev ? prev.projectId : projectId;
    const equipment = _collectEquipmentFromForm();
    if (!validateBay(formData, parentId, bayId, equipment)) return;

    const fields = {
      bayName: String(formData.get('bayName')).trim(),
      bayType: formData.get('bayType'),
      voltageLevel_kV: Number(formData.get('voltageLevel_kV')) || null,
      busbarSystem: formData.get('busbarSystem'),
      status: formData.get('status'),
      linkedTransformerId: formData.get('linkedTransformerId') || null,
      installationDate: formData.get('installationDate') || null,
      equipmentList: equipment,
      notes: formData.get('notes') || null,
      updatedAt: now(),
    };
    const actor = Auth.currentUser();
    if (prev) {
      DB.update('substationBays', bayId, fields);
      DB.audit(actor.id, 'substationBays', bayId, 'UPDATE', prev, fields);
    } else {
      const record = { id: uid(), bayId: _nextCode(), projectId: parentId, ...fields, createdAt: now() };
      DB.insert('substationBays', record);
      DB.audit(actor.id, 'substationBays', record.id, 'CREATE', null, record);
    }
    Modal.close();
    toast(prev ? 'Bay updated' : 'Bay added', 'success');
    render(parentId);
  }

  function createBay(formData, projectId) {
    saveBay(formData, projectId);
  }

  function updateBay(bayId, formData, projectId) {
    saveBay(formData, projectId, bayId);
  }

  /* ── Delete ──────────────────────────────────────────────────────────── */

  function deleteBay(bayId, projectId) {
    if (!Auth.can(['ADMIN'])) { toast('Admin only', 'danger'); return; }
    Modal.confirmDanger('Delete Bay', 'Delete this bay and all its equipment data? This cannot be undone.', () => {
      const u    = Auth.currentUser();
      const prev = _allBays().find(b => b.id === bayId);
      DB.delete('substationBays', bayId);
      DB.audit(u.id, 'substationBays', bayId, 'DELETE', prev, null);
      toast('Bay deleted', 'success');
      render(projectId);
    });
  }

  /* ── Print register ──────────────────────────────────────────────────── */

  function printRegister(projectId) {
    const p = Projects.all().find(p => p.id === projectId);
    if (!p) { toast('Project not found', 'danger'); return; }
    const bays = _baysByProject(projectId);

    const bayRows = bays.map(b => {
      const equip = _parseEquipment(b);
      const linked = b.linkedTransformerId ? Transformers.find(b.linkedTransformerId) : null;
      return `
        <tr>
          <td>${esc(b.bayId)}</td>
          <td>${esc(b.bayName || '—')}</td>
          <td>${esc(BAY_TYPE_LABELS[b.bayType] || b.bayType)}</td>
          <td>${b.voltageLevel_kV != null ? b.voltageLevel_kV + ' kV' : '—'}</td>
          <td>${esc((b.busbarSystem || '').replace(/_/g, ' '))}</td>
          <td>${esc((b.status || '').replace(/_/g, ' '))}</td>
          <td>${esc(linked ? linked.tagNumber : '—')}</td>
          <td>${equip.length}</td>
          <td>${_fmtDate(b.installationDate)}</td>
        </tr>
        ${equip.length > 0 ? `
        <tr class="csp-style-98e919ff6d">
          <td class="csp-style-0d08a47bda" colspan="9">
            <table class="csp-style-7f42493594">
              <thead>
                <tr class="csp-style-21dd861468">
                  <th class="csp-style-ab45a90338">Tag</th>
                  <th class="csp-style-ab45a90338">Type</th>
                  <th class="csp-style-ab45a90338">Make</th>
                  <th class="csp-style-ab45a90338">Rating</th>
                  <th class="csp-style-ab45a90338">Status</th>
                </tr>
              </thead>
              <tbody>
                ${equip.map(e => `
                  <tr>
                    <td class="csp-style-ab45a90338">${esc(e.tag || '—')}</td>
                    <td class="csp-style-ab45a90338">${esc(EQUIP_LABELS[e.type] || e.type || '—')}</td>
                    <td class="csp-style-ab45a90338">${esc(e.make || '—')}</td>
                    <td class="csp-style-ab45a90338">${esc(e.rating || '—')}</td>
                    <td class="csp-style-ab45a90338">${esc((e.status || '').replace(/_/g,' '))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </td>
        </tr>` : ''}
      `;
    }).join('');

    const win = window.open('', '_blank');
    // A blocked pop-up returned null and the next line threw, so the button
    // appeared to do nothing at all. Tell the user what happened.
    if (!win) { toast('Pop-up blocked — please allow pop-ups for this site and try again', 'warning'); return; }
    win.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Substation Equipment Register — ${esc((p.title || p.projectCode || "Project"))}</title>
        <style>
          body  { font-family: Arial, sans-serif; font-size: 10pt; margin: 1.5cm; color: #111; }
          h1    { font-size: 13pt; margin-bottom: .2em; }
          h2    { font-size: 11pt; border-bottom: 1px solid #999; padding-bottom: .3em; margin-top: 1.5em; }
          .meta { display: grid; grid-template-columns: 1fr 1fr; gap: .4em 2em; margin: .8em 0; font-size: 9.5pt; }
          .meta span { color: #555; }
          table { border-collapse: collapse; width: 100%; margin-top: .5em; font-size: 9pt; }
          th, td { border: 1px solid #ccc; padding: 4px 8px; }
          th { background: #f0f0f0; font-weight: 600; }
          .footer { margin-top: 2em; font-size: 8.5pt; color: #777; border-top: 1px solid #ddd; padding-top: .5em; }
          @page { size: A4 portrait; margin: 1.5cm; }
        </style>
      </head>
      <body>
        <h1>Substation Equipment Register</h1>
        <div class="meta">
          <div><span>Project:</span> <strong>${esc((p.title || p.projectCode || "Project"))}</strong></div>
          <div><span>Code:</span> ${esc(p.projectCode || '—')}</div>
          <div><span>Total Bays:</span> ${bays.length}</div>
          <div><span>Energized:</span> ${bays.filter(b => b.status === 'ENERGIZED').length}</div>
          <div><span>Print Date:</span> ${new Date().toLocaleDateString('en-IN', { dateStyle: 'long' })}</div>
        </div>
        <h2>Bay Register &amp; Equipment</h2>
        <table>
          <thead><tr>
            <th>Bay Code</th><th>Name</th><th>Type</th><th>Voltage</th>
            <th>Busbar</th><th>Status</th><th>Transformer</th><th>Equip.</th><th>Install Date</th>
          </tr></thead>
          <tbody>${bayRows || '<tr><td class="csp-style-91a87015f4" colspan="9">No bays registered</td></tr>'}</tbody>
        </table>
        <div class="footer">
          Printed from Transformer FSP · ${new Date().toISOString().slice(0,19).replace('T',' ')}
        </div>
      </body>
      </html>
    `);
    win.document.close();
    win.print();
  }

  /* ── Public API ──────────────────────────────────────────────────────── */

  return {
    render,
    openAddModal,
    createBay,
    openEditModal,
    updateBay,
    deleteBay,
    printRegister,
    _addEquipmentRow,
  };

})();
