/**
 * datatools.js — Data & Backup module (v3)
 *
 * Admin tooling for the local datastore:
 *  - Storage overview (per-table record counts and sizes)
 *  - IndexedDB snapshots: create / restore / download / delete (10 retained, 1 auto/day)
 *  - Recycle bin: restore or permanently purge deleted records
 *  - Session undo history (Ctrl+Z also works globally)
 *  - Full JSON export / import and per-table CSV export
 */
const ViewDataTools = globalThis.ViewDataTools = (() => {

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c =>
      ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  }

  function fmtBytes(n) {
    if (n > 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
    if (n > 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
  }

  /* A human label for a record in the recycle bin. */
  function recordLabel(rec) {
    if (!rec) return '—';
    return rec.title || rec.name || rec.serialNumber || rec.tagNumber || rec.code
        || rec.docCode || rec.email || rec.description || rec.id || '—';
  }

  /* ── Main render ────────────────────────────────────────────────────── */
  function render() {
    setBreadcrumb([{ label: 'Administration' }, { label: 'Data & Backup' }]);
    const stats = DB.stats();
    const bin = DB.binAll();
    const topTables = stats.tables.filter(t => t.count > 0).slice(0, 8);
    const maxBytes = Math.max(1, ...topTables.map(t => t.bytes));

    renderMain(`
      <div class="page-header">
        <div>
          <h2>Data &amp; Backup</h2>
          <p class="page-sub">Local datastore health, snapshots, recovery and export tools</p>
        </div>
        <div class="csp-style-80cb878caf">
          <button class="btn btn-secondary" data-csp-onclick="${sealDelegatedAction`ViewDataTools.exportJSON()`}">Export JSON</button>
          <button class="btn btn-primary" data-csp-onclick="${sealDelegatedAction`ViewDataTools.createSnapshot()`}">Create Snapshot</button>
        </div>
      </div>

      <div class="grid-2 csp-style-ecfa8f42c5">

        <!-- Storage overview -->
        <div class="card csp-style-ea111ff5eb">
          <h3 class="csp-style-b03c3d6deb">Storage Overview</h3>
          <p class="page-sub csp-style-28951462f7">
            ${stats.totalRecords.toLocaleString()} records ·
            ${fmtBytes(stats.totalBytes)} in localStorage ·
            ${stats.tables.length} tables
          </p>
          ${topTables.map(t => `
            <div class="csp-style-58e7792df6">
              <span class="csp-style-ecbdbb6813">${esc(t.table)}</span>
              <div class="csp-style-27eb2aaf22">
                <div data-csp-style="width:${Math.max(2, Math.round(t.bytes / maxBytes * 100))}%;height:100%;background:var(--brand-600,#4f46e5)"></div>
              </div>
              <span class="csp-style-4cc1c3f51c">${t.count} · ${fmtBytes(t.bytes)}</span>
            </div>`).join('')}
          <div class="csp-style-94e6234b54">
            <select id="dt-csv-table" class="form-select csp-style-27af8985f8">
              ${stats.tables.filter(t => t.count > 0).map(t => `<option value="${esc(t.table)}">${esc(t.table)} (${t.count})</option>`).join('')}
            </select>
            <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDataTools.exportCSV()`}">Export table as CSV</button>
          </div>
        </div>

        <!-- Undo -->
        <div class="card csp-style-ea111ff5eb">
          <h3 class="csp-style-b03c3d6deb">Session Undo</h3>
          <p class="page-sub csp-style-28951462f7">
            ${DB.undoCount()} reversible change${DB.undoCount() === 1 ? '' : 's'} recorded this session.
            Press <kbd>Ctrl</kbd>+<kbd>Z</kbd> anywhere to undo the most recent one.
          </p>
          <button class="btn btn-secondary" ${DB.undoCount() ? '' : 'disabled'} data-csp-onclick="${sealDelegatedAction`ViewDataTools.undoLast()`}">Undo last change</button>
        </div>

        <!-- Snapshots -->
        <div class="card csp-style-f63d6da618">
          <h3 class="csp-style-b03c3d6deb">Snapshots</h3>
          <p class="page-sub csp-style-28951462f7">
            Point-in-time copies of the entire database, stored in IndexedDB.
            One automatic snapshot per day; the newest ${Backup.MAX_SNAPSHOTS} are retained.
          </p>
          <div id="dt-snapshots"><em class="csp-style-eee182bf80">Loading snapshots…</em></div>
        </div>

        <!-- Recycle bin -->
        <div class="card csp-style-f63d6da618">
          <div class="csp-style-13313b1a3a">
            <h3 class="csp-style-1169661891">Recycle Bin <span class="csp-style-0833501433">(${bin.length})</span></h3>
            ${bin.length ? `<button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDataTools.emptyBin()`}">Empty bin</button>` : ''}
          </div>
          <p class="page-sub csp-style-2e11b77e72">Deleted records are kept here (most recent 300) and can be restored.</p>
          ${bin.length ? `
          <div class="table-wrap"><table>
            <thead><tr><th>Record</th><th>Table</th><th>Deleted</th><th class="csp-style-28c0f6ec6e"></th></tr></thead>
            <tbody>
              ${bin.slice(0, 50).map(b => `
                <tr>
                  <td>${esc(recordLabel(b.record))}</td>
                  <td><code>${esc(b.table)}</code></td>
                  <td>${Fmt.relative(b.deletedAt)}</td>
                  <td class="csp-style-54c2afb7ba">
                    <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDataTools.restoreBin('${b.id}')`}">Restore</button>
                    <button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDataTools.purgeBin('${b.id}')`}">Purge</button>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table></div>
          ${bin.length > 50 ? `<p class="page-sub csp-style-b310ca1dcf">Showing newest 50 of ${bin.length}.</p>` : ''}`
          : `<em class="csp-style-eee182bf80">Bin is empty.</em>`}
        </div>

        <!-- Import -->
        <div class="card csp-style-f63d6da618">
          <h3 class="csp-style-b03c3d6deb">Import Database</h3>
          <p class="page-sub csp-style-28951462f7">
            Replace the entire local database with a previously exported JSON file.
            A safety snapshot is taken automatically before the import is applied.
          </p>
          <input class="csp-style-a726b01e4d" type="file" id="dt-import-file" accept=".json,application/json" />
          <button class="btn btn-danger csp-style-10664d47b1" data-csp-onclick="${sealDelegatedAction`ViewDataTools.importJSON()`}">Import &amp; replace</button>
        </div>
      </div>
    `);

    loadSnapshots();
  }

  /* ── Snapshots ──────────────────────────────────────────────────────── */
  async function loadSnapshots() {
    const el = document.getElementById('dt-snapshots');
    if (!el) return;
    try {
      const list = await Backup.list();
      if (!list.length) { el.innerHTML = '<em class="csp-style-eee182bf80">No snapshots yet.</em>'; return; }
      el.innerHTML = `
        <div class="table-wrap"><table>
          <thead><tr><th>Label</th><th>Taken</th><th>Records</th><th>Size</th><th class="csp-style-45d1f59d3e"></th></tr></thead>
          <tbody>
            ${list.map(s => `
              <tr>
                <td>${esc(s.label)} ${s.auto ? '<span class="badge csp-style-7171988908">auto</span>' : ''}</td>
                <td title="${esc(s.at)}">${Fmt.relative(s.at)}</td>
                <td>${(s.records || 0).toLocaleString()}</td>
                <td>${fmtBytes(s.bytes || 0)}</td>
                <td class="csp-style-54c2afb7ba">
                  <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDataTools.downloadSnapshot('${s.id}')`}">Download</button>
                  <button class="btn btn-secondary btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDataTools.restoreSnapshot('${s.id}')`}">Restore</button>
                  <button class="btn btn-danger btn-sm" data-csp-onclick="${sealDelegatedAction`ViewDataTools.deleteSnapshot('${s.id}')`}">Delete</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table></div>`;
    } catch (e) {
      el.innerHTML = '<em class="csp-style-eee182bf80">Snapshots unavailable (IndexedDB blocked in this browser).</em>';
    }
  }

  async function createSnapshot() {
    try {
      const s = await Backup.snapshot('Manual snapshot');
      toast(`Snapshot created (${fmtBytes(s.bytes)})`, 'success');
      loadSnapshots();
    } catch (e) { toast('Snapshot failed: ' + e.message, 'danger'); }
  }

  function restoreSnapshot(id) {
    Modal.confirmDanger(
      'Restore snapshot?',
      'The current database will be replaced by this snapshot and the app will reload. Changes made after the snapshot was taken will be lost.',
      async () => {
        try { await Backup.restore(id); }
        catch (e) { toast('Restore failed: ' + e.message, 'danger'); }
      });
  }

  function deleteSnapshot(id) {
    Modal.confirmDanger('Delete this backup?',
      'The snapshot is removed permanently. If it is the only copy of a working dataset, it cannot be recovered.',
      async () => {
        await Backup.remove(id);
        toast('Snapshot deleted', 'success');
        loadSnapshots();
      });
  }

  async function downloadSnapshot(id) {
    const rec = await Backup.get(id);
    if (!rec) { toast('Snapshot not found', 'danger'); return; }
    ExportUtils.json(JSON.parse(rec.data), `tfsp-snapshot-${rec.at.slice(0, 10)}.json`);
  }

  /* ── Undo ───────────────────────────────────────────────────────────── */
  function undoLast() {
    const msg = DB.undoLast();
    if (msg) { toast(msg, 'success'); Router.dispatch(); }
    else toast('Nothing to undo', 'warning');
  }

  /* ── Recycle bin ────────────────────────────────────────────────────── */
  function restoreBin(id) {
    if (DB.binRestore(id)) { toast('Record restored', 'success'); render(); }
    else toast('Restore failed', 'danger');
  }

  function purgeBin(id) {
    // Purge sits directly beside Restore in the same cell; a one-pixel miss
    // used to destroy a recovered record with no confirmation at all.
    Modal.confirmDanger('Permanently delete this record?',
      'This removes the record from the recycle bin for good. It cannot be restored afterwards.',
      () => {
        DB.binPurge(id);
        toast('Record permanently deleted', 'success');
        render();
      });
  }

  function emptyBin() {
    Modal.confirmDanger('Empty recycle bin?',
      'All records in the bin will be permanently deleted. This cannot be undone.',
      () => { DB.binPurge(); toast('Recycle bin emptied', 'success'); render(); });
  }

  /* ── Export / import ────────────────────────────────────────────────── */
  function exportJSON() {
    if (!Auth.canDo('manageSync')) return;
    const data = DB._getRaw();
    const count = Object.values(data).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
    if (!window.confirm(`Export backup containing ${count} records?`)) return;
    ExportUtils.json(data, `tfsp-export-${new Date().toISOString().slice(0, 10)}.json`);
    toast('Database exported', 'success');
  }

  function exportCSV() {
    if (!Auth.canDo('manageSync')) return;
    const table = document.getElementById('dt-csv-table')?.value;
    if (!table) return;
    const rows = DB.all(table);
    if (!rows.length) { toast('Table is empty', 'warning'); return; }
    if (!window.confirm(`Export ${rows.length} rows?`)) return;
    const headers = [...new Set(rows.flatMap(r => Object.keys(r)))];
    const flat = rows.map(r => Object.fromEntries(headers.map(h => {
      const v = r[h];
      return [h, (v !== null && typeof v === 'object') ? JSON.stringify(v) : v];
    })));
    ExportUtils.csv(flat, headers, `tfsp-${table}-${new Date().toISOString().slice(0, 10)}.csv`);
  }

  function importJSON() {
    const file = document.getElementById('dt-import-file')?.files?.[0];
    if (!file) { toast('Choose a JSON file first', 'warning'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      let data;
      try { data = JSON.parse(reader.result); } catch (e) { toast('Invalid JSON file', 'danger'); return; }
      if (!data || typeof data !== 'object' || !Array.isArray(data.users)) {
        toast('File does not look like a Transformer FSP export (missing users table)', 'danger');
        return;
      }
      Modal.confirmDanger('Replace entire database?',
        'The current database will be replaced by the imported file and the app will reload. A safety snapshot of the current data is taken first.',
        async () => {
          try { await Backup.snapshot('Pre-import safety snapshot'); } catch (e) {}
          try {
            await DB._setRaw(data);   // v4: wait for backend commit before reload
            location.reload();
          } catch (err) {
            toast('Import failed: ' + err.message, 'danger');
          }
        });
    };
    reader.readAsText(file);
  }

  /* ── Global Ctrl+Z undo hotkey ──────────────────────────────────────── */
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.shiftKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (typeof Auth === 'undefined' || !Auth.isAuthenticated()) return;
    if (!DB.undoCount()) return;
    e.preventDefault();
    undoLast();
  });

  return {
    render,
    createSnapshot, restoreSnapshot, deleteSnapshot, downloadSnapshot,
    undoLast, restoreBin, purgeBin, emptyBin,
    exportJSON, exportCSV, importJSON,
  };
})();
