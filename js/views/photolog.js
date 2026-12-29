/**
 * views/photolog.js — Site Photo Log
 *
 * Site photo register with offline image attachments.
 * Photos are tracked by project and optionally linked to work orders
 * and commissioning steps. Legacy records use placeholder thumbnails.
 *
 * Table: photoLog
 * Fields: id, photoCode, projectId, workOrderId, category, title,
 *         description, takenById, takenAt, filename, photoUrl, location,
 *         gpsCoords, tags, isKeyPhoto, linkedStepId, createdAt, updatedAt
 */

const ViewPhotoLog = globalThis.ViewPhotoLog = (() => {

  /* ── Constants ──────────────────────────────────────────────────────── */

  const CATEGORIES = [
    'BEFORE_WORK', 'DURING_WORK', 'AFTER_WORK', 'DEFECT',
    'SAFETY_VIOLATION', 'EQUIPMENT', 'INSTALLATION', 'TEST_SETUP',
    'MILESTONE', 'INCIDENT', 'SAMPLE', 'OTHER',
  ];

  const CATEGORY_ICONS = {
    BEFORE_WORK:      '📸',
    DURING_WORK:      '🎬',
    AFTER_WORK:       '✅',
    DEFECT:           '⚠️',
    SAFETY_VIOLATION: '🚫',
    EQUIPMENT:        '🔧',
    INSTALLATION:     '🏗',
    TEST_SETUP:       '🔬',
    MILESTONE:        '🏁',
    INCIDENT:         '🚨',
    SAMPLE:           '🧪',
    OTHER:            '📷',
  };

  const CATEGORY_GRADIENTS = {
    BEFORE_WORK:      'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
    DURING_WORK:      'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)',
    AFTER_WORK:       'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)',
    DEFECT:           'linear-gradient(135deg, #fa709a 0%, #fee140 100%)',
    SAFETY_VIOLATION: 'linear-gradient(135deg, #f77062 0%, #fe5196 100%)',
    EQUIPMENT:        'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)',
    INSTALLATION:     'linear-gradient(135deg, #30cfd0 0%, #330867 100%)',
    TEST_SETUP:       'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)',
    MILESTONE:        'linear-gradient(135deg, #fccb90 0%, #d57eeb 100%)',
    INCIDENT:         'linear-gradient(135deg, #ff0844 0%, #ffb199 100%)',
    SAMPLE:           'linear-gradient(135deg, #5ee7df 0%, #b490ca 100%)',
    OTHER:            'linear-gradient(135deg, #89f7fe 0%, #66a6ff 100%)',
  };

  const CATEGORY_LABELS = {
    BEFORE_WORK:      'Before Work',
    DURING_WORK:      'During Work',
    AFTER_WORK:       'After Work',
    DEFECT:           'Defect',
    SAFETY_VIOLATION: 'Safety Violation',
    EQUIPMENT:        'Equipment',
    INSTALLATION:     'Installation',
    TEST_SETUP:       'Test Setup',
    MILESTONE:        'Milestone',
    INCIDENT:         'Incident',
    SAMPLE:           'Sample',
    OTHER:            'Other',
  };

  /* ── State ──────────────────────────────────────────────────────────── */

  let _currentProjectId  = null;
  let _currentTab        = 'gallery';
  let _currentCategory   = '';

  /* ── Helpers ────────────────────────────────────────────────────────── */

  function nowIso() { return new Date().toISOString(); }

  function nowLocalValue() {
    return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }

  function fmtDate(str) {
    if (!str) return '—';
    return new Date(str).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  }

  function fmtDateTime(str) {
    if (!str) return '—';
    return new Date(str).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function photosForProject(projectId) {
    return DB.filter('photoLog', p => p.projectId === projectId)
      .sort((a, b) => String(b.takenAt || '').localeCompare(String(a.takenAt || '')));
  }

  function nextPhotoCode() {
    const all  = DB.all('photoLog');
    const nums = all
      .map(p => parseInt((p.photoCode || '').replace('PHO-', ''), 10))
      .filter(n => !isNaN(n));
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return 'PHO-' + String(next).padStart(3, '0');
  }

  function userName(userId) {
    if (!userId) return '—';
    const u = DB.find('users', userId);
    return u ? u.fullName : '—';
  }

  function canLog() { return Auth.canDo('accessOperations'); }

  function canModify(photo) {
    if (!canLog()) return false;
    const u = Auth.currentUser();
    return Auth.can(['ADMIN']) || (!!u && photo.takenById === u.id);
  }

  function photoCategoryBadge(cat) {
    return `<span class="badge badge-info csp-style-dbd68c1058">${CATEGORY_ICONS[cat] || ''} ${CATEGORY_LABELS[cat] || cat}</span>`;
  }

  /* ── Simulated photo placeholder ────────────────────────────────────── */

  function photoThumb(photo, size) {
    const w = size || 160;
    const h = Math.round(w * 0.75);
    if (/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(photo.photoUrl || '')) {
      return `<img src="${esc(photo.photoUrl)}" alt="Site photo" width="${w}" height="${h}" class="csp-style-b5622e66f5">`;
    }
    const grad = CATEGORY_GRADIENTS[photo.category] || CATEGORY_GRADIENTS.OTHER;
    const icon = CATEGORY_ICONS[photo.category] || '📷';
    return `
      <div data-csp-style="
        width:${w}px; height:${h}px;
        background:${grad};
        border-radius:6px;
        display:flex; align-items:center; justify-content:center;
        position:relative; overflow:hidden; flex-shrink:0;
      ">
        <span data-csp-style="font-size:${Math.round(w * 0.22)}px; opacity:.85">${icon}</span>
        <span class="csp-style-278332a57e">${photo.photoCode}</span>
        ${photo.isKeyPhoto ? `<span class="csp-style-654ee7be4b" title="Key Photo">⭐</span>` : ''}
      </div>`;
  }

  /* ── Render entry point ─────────────────────────────────────────────── */

  function render(projectId) {
    if (projectId) {
      _currentProjectId = projectId;
      _currentTab       = 'gallery';
      _currentCategory  = '';
      renderForProject(projectId);
      return;
    }
    _currentProjectId = null;
    renderPicker();
  }

  /* ── Project picker ─────────────────────────────────────────────────── */

  function renderPicker() {
    setBreadcrumb([{ label: 'Photo Log' }]);

    const projects = Projects.all().sort((a, b) => String(a.projectCode || '').localeCompare(String(b.projectCode || '')));

    const cardsHtml = projects.length === 0
      ? `<div class="empty-state"><p>No projects found. Create a project first.</p></div>`
      : `<div class="csp-style-27d552f6d6">
           ${projects.map(proj => {
             const photos   = photosForProject(proj.id);
             const keyCount = photos.filter(p => p.isKeyPhoto).length;
             const latest   = photos[0];
             const cats     = [...new Set(photos.map(p => p.category))].slice(0, 4);
             return `
               <div class="card csp-style-acf6422a29"
                    data-csp-onmouseenter="${sealDelegatedAction`this.style.boxShadow='0 4px 16px rgba(0,0,0,.1)'`}"
                    data-csp-onmouseleave="${sealDelegatedAction`this.style.boxShadow=''`}"
                    data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.render('${proj.id}')`}">
                 <div class="csp-style-4e47a227b8">
                   <div class="csp-style-4344f01b68">
                     <div class="csp-style-436bc161f1">${proj.projectCode}</div>
                     <span class="badge badge-info csp-style-902bf62f6d">${photos.length} photos</span>
                   </div>
                   <div class="csp-style-472a72eae8">${esc(proj.title)}</div>
                   <div class="csp-style-8aa2d00409">${esc(proj.clientName || '')}</div>
                   <div class="csp-style-714dabd020">
                     ${cats.map(c => `<span class="csp-style-6cb285c61d" title="${CATEGORY_LABELS[c] || c}">${CATEGORY_ICONS[c]}</span>`).join('')}
                     ${cats.length === 0 ? `<span class="csp-style-34a7545a24">No photos yet</span>` : ''}
                   </div>
                 </div>
                 <div class="csp-style-9b4bf8b6d4">
                   <span>${keyCount > 0 ? `⭐ ${keyCount} key photo${keyCount > 1 ? 's' : ''}` : 'No key photos'}</span>
                   <span>${latest ? fmtDate(latest.takenAt) : 'No photos'}</span>
                 </div>
               </div>`;
           }).join('')}
         </div>`;

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Site Photo Log</div>
          <div class="page-sub">Photo metadata register across all projects</div>
        </div>
      </div>
      ${cardsHtml}
    `);
  }

  /* ── Per-project view ───────────────────────────────────────────────── */

  function renderForProject(projectId) {
    const proj = Projects.find(projectId);
    if (!proj) { toast('Project not found', 'danger'); render(); return; }

    const allPhotos = photosForProject(projectId);
    const photos    = _currentCategory
      ? allPhotos.filter(p => p.category === _currentCategory)
      : allPhotos;

    setBreadcrumb([
      { label: 'Photo Log', href: '/photolog' },
      { label: proj.projectCode },
    ]);

    const catFilterOptions = CATEGORIES.map(c =>
      `<option value="${c}" ${_currentCategory === c ? 'selected' : ''}>${CATEGORY_ICONS[c] || "📷"} ${CATEGORY_LABELS[c] || c}</option>`
    ).join('');

    const tabBar = `
      <div class="csp-style-da0106e25b">
        <button data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.switchTab('gallery')`}"
          data-csp-style="padding:.5rem 1.1rem; border:none; background:none; cursor:pointer; font-size:.9rem;
                 font-weight:${_currentTab === 'gallery' ? '700' : '400'};
                 color:${_currentTab === 'gallery' ? 'var(--color-primary)' : 'var(--color-text-muted)'};
                 border-bottom:${_currentTab === 'gallery' ? '2px solid var(--color-primary)' : '2px solid transparent'};
                 margin-bottom:-2px">
          📷 Gallery
        </button>
        <button data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.switchTab('list')`}"
          data-csp-style="padding:.5rem 1.1rem; border:none; background:none; cursor:pointer; font-size:.9rem;
                 font-weight:${_currentTab === 'list' ? '700' : '400'};
                 color:${_currentTab === 'list' ? 'var(--color-primary)' : 'var(--color-text-muted)'};
                 border-bottom:${_currentTab === 'list' ? '2px solid var(--color-primary)' : '2px solid transparent'};
                 margin-bottom:-2px">
          ☰ List
        </button>
        <div class="csp-style-97445a8d93"></div>
        <select class="form-control csp-style-5c43036a53"
                data-csp-onchange="${sealDelegatedAction`ViewPhotoLog.filterByCategory(this.value)`}">
          <option value="">All Categories</option>
          ${catFilterOptions}
        </select>
      </div>`;

    const keyPhotos = allPhotos.filter(p => p.isKeyPhoto).length;

    renderMain(`
      <div class="page-header">
        <div>
          <div class="page-title">Photo Log — ${proj.projectCode}</div>
          <div class="page-sub">${allPhotos.length} photo${allPhotos.length !== 1 ? 's' : ''} · ${keyPhotos} key · ${esc(proj.clientName || proj.title)}</div>
        </div>
        <div class="csp-style-e3065d76ff">
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.render()`}">← All Projects</button>
          <button class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.exportPhotoRegister('${projectId}')`}">🖨 Export Register</button>
          ${canLog() ? `<button class="btn btn-primary"  data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.openAddModal('${projectId}')`}">+ Log Photo</button>` : ''}
        </div>
      </div>

      ${tabBar}

      <div id="photolog-content">
        ${_currentTab === 'gallery' ? renderGallery(photos, projectId) : renderList(photos, projectId)}
      </div>
    `);
  }

  /* ── Gallery view ───────────────────────────────────────────────────── */

  function renderGallery(photos, projectId) {
    if (photos.length === 0) {
      return `<div class="empty-state">
        <p>${_currentCategory ? `No photos in category "${CATEGORY_LABELS[_currentCategory] || _currentCategory}"` : 'No photos logged for this project yet.'}</p>
        ${!_currentCategory && canLog() ? `<button class="btn btn-primary csp-style-8c40c9a553"
            data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.openAddModal('${projectId}')`}">+ Log First Photo</button>` : ''}
      </div>`;
    }

    return `<div class="csp-style-ae59686b19">
      ${photos.map(photo => {
        const taker = userName(photo.takenById);
        return `
          <div class="card csp-style-e415539bb3">
            <div class="csp-style-b23ed52c91">
              ${photoThumb(photo, 160)}
            </div>
            <div class="csp-style-781df441ab">
              <div class="csp-style-a31c4c2703" title="${esc(photo.title)}">${esc(photo.title)}</div>
              <div class="csp-style-efb36b0030">${fmtDate(photo.takenAt)} · ${taker}</div>
              <div class="csp-style-e9520ddd6e">${photoCategoryBadge(photo.category)}${photo.isKeyPhoto ? ' <span class="csp-style-a726b01e4d">⭐</span>' : ''}</div>
              <div class="csp-style-5079165275">
                ${canModify(photo) ? `<button class="btn btn-sm btn-outline csp-style-97445a8d93"
                        data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.openEditModal('${photo.id}')`}">Edit</button>
                <button class="btn btn-sm btn-outline csp-style-ba4541f3d8"
                        data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.toggleKeyPhoto('${photo.id}')`}" title="${photo.isKeyPhoto ? 'Remove from key photos' : 'Mark as key photo'}">⭐</button>` : ''}
                <button class="btn btn-sm btn-danger csp-style-6aaddbb908"
                        data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.deletePhoto('${photo.id}')`}" title="Delete">✕</button>
              </div>
            </div>
          </div>`;
      }).join('')}
    </div>`;
  }

  /* ── List view ──────────────────────────────────────────────────────── */

  function renderList(photos, projectId) {
    if (photos.length === 0) {
      return `<div class="empty-state">
        <p>${_currentCategory ? `No photos in category "${CATEGORY_LABELS[_currentCategory] || _currentCategory}"` : 'No photos logged for this project yet.'}</p>
        ${!_currentCategory && canLog() ? `<button class="btn btn-primary csp-style-8c40c9a553"
            data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.openAddModal('${projectId}')`}">+ Log First Photo</button>` : ''}
      </div>`;
    }

    const rows = photos.map(photo => {
      const wo = photo.workOrderId ? WorkOrders.find(photo.workOrderId) : null;
      return `<tr>
        <td class="font-mono csp-style-40d845e0ec">${photo.photoCode}</td>
        <td class="csp-style-b5622e66f5">${photoThumb(photo, 48)}</td>
        <td>
          <div class="csp-style-7ab503eb12">${esc(photo.title)}</div>
          ${photo.description ? `<div class="csp-style-cb8554d396">${esc(photo.description.slice(0, 60))}${photo.description.length > 60 ? '…' : ''}</div>` : ''}
        </td>
        <td>${photoCategoryBadge(photo.category)}</td>
        <td class="csp-style-40d845e0ec">${fmtDateTime(photo.takenAt)}</td>
        <td class="csp-style-1fe8667280">${userName(photo.takenById)}</td>
        <td class="csp-style-1fe8667280">${photo.location ? esc(photo.location) : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
        <td class="csp-style-34a7545a24">${esc(photo.gpsCoords || '—')}</td>
        <td class="csp-style-f63147b2ed">${wo ? `<span class="font-mono">${wo.workOrderCode}</span>` : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
        <td class="csp-style-f63147b2ed">${photo.tags ? photo.tags.split(',').map(t => t.trim()).filter(Boolean).map(t => `<span class="badge badge-outline csp-style-9f1ae31cf7">${esc(t)}</span>`).join('') : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
        <td class="csp-style-91a87015f4">${photo.isKeyPhoto ? '⭐' : '<span class="csp-style-e5242a0e2c">—</span>'}</td>
        <td>
          <div class="csp-style-08ace1914f">
            ${canModify(photo) ? `<button class="btn btn-sm btn-outline" data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.openEditModal('${photo.id}')`}">Edit</button>` : ''}
            <button class="btn btn-sm btn-danger"  data-csp-onclick="${sealDelegatedAction`ViewPhotoLog.deletePhoto('${photo.id}')`}">Delete</button>
          </div>
        </td>
      </tr>`;
    }).join('');

    return `<div class="card csp-style-811b697b85">
      <table class="data-table">
        <thead><tr>
          <th>Code</th>
          <th>Preview</th>
          <th>Title</th>
          <th>Category</th>
          <th>Taken At</th>
          <th>By</th>
          <th>Location</th>
          <th>GPS</th>
          <th>Work Order</th>
          <th>Tags</th>
          <th>Key</th>
          <th>Actions</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  /* ── Switch tab ─────────────────────────────────────────────────────── */

  function switchTab(tab) {
    _currentTab = tab;
    if (_currentProjectId) renderForProject(_currentProjectId);
  }

  /* ── Filter by category ─────────────────────────────────────────────── */

  function filterByCategory(cat) {
    _currentCategory = cat;
    if (!_currentProjectId) return;
    const proj   = Projects.find(_currentProjectId);
    if (!proj) return;
    const photos = photosForProject(_currentProjectId)
      .filter(p => !cat || p.category === cat);
    const el = document.getElementById('photolog-content');
    if (el) {
      el.innerHTML = _currentTab === 'gallery'
        ? renderGallery(photos, _currentProjectId)
        : renderList(photos, _currentProjectId);
    }
  }

  /* ── Add photo modal ────────────────────────────────────────────────── */

  function openAddModal(projectId) {
    if (!canLog()) { toast('You do not have permission to log photos', 'danger'); return; }
    const proj = Projects.find(projectId);
    if (!proj) { toast('Project not found', 'danger'); return; }

    const workOrders = WorkOrders.all().filter(wo => wo.projectId === projectId);
    const u = Auth.currentUser();

    Modal.open('Log Site Photo', `
      <form id="photolog-add-form">
        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="phl-category" class="form-label">Category *</label>
            <select id="phl-category" class="form-control" required>
              <option value="">Select category…</option>
              ${CATEGORIES.map(c => `<option value="${c}">${CATEGORY_ICONS[c] || "📷"} ${CATEGORY_LABELS[c] || c}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="phl-taken-at" class="form-label">Date & Time Taken *</label>
            <input id="phl-taken-at" class="form-control" type="datetime-local" required value="${nowLocalValue()}">
          </div>
        </div>

        <div class="form-group">
          <label for="phl-title" class="form-label">Title *</label>
          <input id="phl-title" class="form-control" type="text" placeholder="Short descriptive title for the photo" required>
        </div>
        <div class="form-group">
          <label for="phl-description" class="form-label">Description</label>
          <textarea id="phl-description" class="form-control" rows="2"
                    placeholder="What does this photo show? Any relevant context…"></textarea>
        </div>

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="phl-file" class="form-label">Photo file *</label>
            <input id="phl-file" class="form-control" type="file" accept="image/jpeg,image/png,image/webp" required>
            <small>JPEG, PNG or WebP, up to ${Attachments.MAX_BYTES / 1024 / 1024} MB.</small>
          </div>
          <div class="form-group">
            <label for="phl-location" class="form-label">Location on Site</label>
            <input id="phl-location" class="form-control" type="text" placeholder="e.g. HV Bushing Bay, Panel Room">
          </div>
        </div>

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="phl-gps" class="form-label">GPS Coordinates <span class="csp-style-7442299eeb">(optional)</span></label>
            <input id="phl-gps" class="form-control" type="text" placeholder='e.g. 12.9716° N, 77.5946° E'>
          </div>
          <div class="form-group">
            <label for="phl-tags" class="form-label">Tags <span class="csp-style-7442299eeb">(comma-separated)</span></label>
            <input id="phl-tags" class="form-control" type="text" placeholder="e.g. bushing, HV, pre-oil">
          </div>
        </div>

        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="phl-wo-id" class="form-label">Work Order <span class="csp-style-7442299eeb">(optional)</span></label>
            <select id="phl-wo-id" class="form-control"
                    data-csp-onchange="${sealDelegatedAction`ViewPhotoLog._onWOChange()`}">
              <option value="">— Not linked to a WO —</option>
              ${workOrders.map(wo => `<option value="${wo.id}">${wo.workOrderCode} (${wo.type.replace(/_/g, ' ')})</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="phl-step-id" class="form-label">Linked Step <span class="csp-style-7442299eeb">(optional)</span></label>
            <select id="phl-step-id" class="form-control">
              <option value="">— Select a work order first —</option>
            </select>
          </div>
        </div>

        <div class="form-group">
          <label class="csp-style-625641f327">
            <input class="csp-style-cf55c53026" id="phl-key-photo" type="checkbox">
            <span>⭐ Mark as Key Photo <span class="csp-style-fa2f079220">(important/milestone photo)</span></span>
          </label>
        </div>

        <div class="csp-style-93cad0d4e3">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Log Photo</button>
        </div>
      </form>
    `, 'lg');

    document.getElementById('photolog-add-form').addEventListener('submit', e => {
      e.preventDefault();
      saveWithPhoto('photolog-add-form', () => createPhoto(projectId));
    });
  }

  /* ── Populate step select when WO changes ───────────────────────────── */

  function _onWOChange() {
    const woId   = document.getElementById('phl-wo-id')?.value;
    const stepEl = document.getElementById('phl-step-id');
    if (!stepEl) return;

    if (!woId) {
      stepEl.innerHTML = '<option value="">— Select a work order first —</option>';
      return;
    }

    let steps = [];
    try { steps = CommissioningSteps.byWorkOrder(woId) || []; }
    catch (_) { steps = []; }

    if (steps.length === 0) {
      stepEl.innerHTML = '<option value="">No steps for this work order</option>';
    } else {
      stepEl.innerHTML = `<option value="">— Not linked to a step —</option>` +
        steps.map(s => `<option value="${s.id || s.stepCode}">${s.stepCode} — ${esc(s.title)}</option>`).join('');
    }
  }

  /* ── Create photo entry ─────────────────────────────────────────────── */

  async function readPhoto(inputId, required = false) {
    const file = document.getElementById(inputId)?.files?.[0];
    if (!file) {
      if (required) throw new Error('Select a photo file');
      return null;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      throw new Error('Select a JPEG, PNG or WebP image');
    }
    return Attachments.read(file);
  }

  async function saveWithPhoto(formId, save) {
    const form = document.getElementById(formId);
    const button = form?.querySelector('[type="submit"]');
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try { await save(); }
    catch (error) { toast(error.message || 'Photo could not be read', 'danger'); }
    finally { if (button) button.disabled = false; }
  }

  async function createPhoto(projectId) {
    const title    = document.getElementById('phl-title')?.value?.trim();
    const category = document.getElementById('phl-category')?.value;
    const takenAt  = document.getElementById('phl-taken-at')?.value;

    if (!title || !category || !takenAt) {
      toast('Category, title and date/time are required', 'danger');
      return;
    }

    const u   = Auth.currentUser();
    const iso = nowIso();

    const attachment = await readPhoto('phl-file', true);
    const rec = DB.insert('photoLog', {
      photoCode:    nextPhotoCode(),
      projectId,
      workOrderId:  document.getElementById('phl-wo-id')?.value   || null,
      category,
      title,
      description:  document.getElementById('phl-description')?.value?.trim() || null,
      takenById:    u.id,
      takenAt:      new Date(takenAt).toISOString(),
      filename:     attachment.name,
      photoUrl:     attachment.dataUrl,
      location:     document.getElementById('phl-location')?.value?.trim()     || null,
      gpsCoords:    document.getElementById('phl-gps')?.value?.trim()          || null,
      tags:         document.getElementById('phl-tags')?.value?.trim()         || null,
      isKeyPhoto:   document.getElementById('phl-key-photo')?.checked          || false,
      linkedStepId: document.getElementById('phl-step-id')?.value              || null,
      createdAt:    iso,
      updatedAt:    iso,
    });

    DB.audit(u.id, 'PhotoLog', rec.id, 'CREATE', null, rec);
    Modal.close();
    toast('Photo logged ✓', 'success');
    renderForProject(projectId);
  }

  /* ── Edit photo modal ───────────────────────────────────────────────── */

  function openEditModal(id) {
    const photo = DB.find('photoLog', id);
    if (!photo) { toast('Photo record not found', 'danger'); return; }
    if (!canModify(photo)) { toast('You can only edit your own photos (or be an Admin)', 'danger'); return; }

    const workOrders = WorkOrders.all().filter(wo => wo.projectId === photo.projectId);

    let stepsOptions = '<option value="">— No steps —</option>';
    if (photo.workOrderId) {
      try {
        const steps = CommissioningSteps.byWorkOrder(photo.workOrderId) || [];
        stepsOptions = `<option value="">— Not linked to a step —</option>` +
          steps.map(s => `<option value="${s.id || s.stepCode}" ${photo.linkedStepId === (s.id || s.stepCode) ? 'selected' : ''}>${s.stepCode} — ${esc(s.title)}</option>`).join('');
      } catch (_) { /* no steps available */ }
    }

    const takenAtLocal = photo.takenAt
      ? new Date(new Date(photo.takenAt).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : nowLocalValue();

    Modal.open(`Edit Photo — ${photo.photoCode}`, `
      <form id="photolog-edit-form">
        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="phl-edit-category" class="form-label">Category *</label>
            <select id="phl-edit-category" class="form-control" required>
              ${CATEGORIES.map(c => `<option value="${c}" ${photo.category === c ? 'selected' : ''}>${CATEGORY_ICONS[c] || "📷"} ${CATEGORY_LABELS[c] || c}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="phl-edit-taken-at" class="form-label">Date & Time Taken *</label>
            <input id="phl-edit-taken-at" class="form-control" type="datetime-local" required value="${takenAtLocal}">
          </div>
        </div>
        <div class="form-group">
          <label for="phl-edit-title" class="form-label">Title *</label>
          <input id="phl-edit-title" class="form-control" type="text" required value="${esc(photo.title || '')}">
        </div>
        <div class="form-group">
          <label for="phl-edit-description" class="form-label">Description</label>
          <textarea id="phl-edit-description" class="form-control" rows="2">${esc(photo.description || '')}</textarea>
        </div>
        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="phl-edit-file" class="form-label">Replace photo (optional)</label>
            <input id="phl-edit-file" class="form-control" type="file" accept="image/jpeg,image/png,image/webp">
            <small>Current file ${esc(photo.filename || 'None')}. JPEG, PNG or WebP, up to ${Attachments.MAX_BYTES / 1024 / 1024} MB.</small>
          </div>
          <div class="form-group">
            <label for="phl-edit-location" class="form-label">Location on Site</label>
            <input id="phl-edit-location" class="form-control" type="text" value="${esc(photo.location || '')}">
          </div>
        </div>
        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="phl-edit-gps" class="form-label">GPS Coordinates</label>
            <input id="phl-edit-gps" class="form-control" type="text" value="${esc(photo.gpsCoords || '')}">
          </div>
          <div class="form-group">
            <label for="phl-edit-tags" class="form-label">Tags</label>
            <input id="phl-edit-tags" class="form-control" type="text" value="${esc(photo.tags || '')}">
          </div>
        </div>
        <div class="csp-style-cdbe4cf058">
          <div class="form-group">
            <label for="phl-edit-wo-id" class="form-label">Work Order</label>
            <select id="phl-edit-wo-id" class="form-control"
                    data-csp-onchange="${sealDelegatedAction`ViewPhotoLog._onEditWOChange('${id}')`}">
              <option value="">— Not linked —</option>
              ${workOrders.map(wo => `<option value="${wo.id}" ${photo.workOrderId === wo.id ? 'selected' : ''}>${wo.workOrderCode} (${wo.type.replace(/_/g, ' ')})</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="phl-edit-step-id" class="form-label">Linked Step</label>
            <select id="phl-edit-step-id" class="form-control">${stepsOptions}</select>
          </div>
        </div>
        <div class="form-group">
          <label class="csp-style-625641f327">
            <input class="csp-style-cf55c53026" id="phl-edit-key-photo" type="checkbox"
                   ${photo.isKeyPhoto ? 'checked' : ''}>
            <span>⭐ Key Photo</span>
          </label>
        </div>
        <div class="csp-style-93cad0d4e3">
          <button type="button" class="btn btn-outline" data-csp-onclick="${sealDelegatedAction`Modal.close()`}">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Changes</button>
        </div>
      </form>
    `, 'lg');

    document.getElementById('photolog-edit-form').addEventListener('submit', e => {
      e.preventDefault();
      saveWithPhoto('photolog-edit-form', () => updatePhoto(id));
    });
  }

  /* ── Step select for edit modal ─────────────────────────────────────── */

  function _onEditWOChange(photoId) {
    const woId   = document.getElementById('phl-edit-wo-id')?.value;
    const stepEl = document.getElementById('phl-edit-step-id');
    if (!stepEl) return;

    if (!woId) {
      stepEl.innerHTML = '<option value="">— Select a work order first —</option>';
      return;
    }

    let steps = [];
    try { steps = CommissioningSteps.byWorkOrder(woId) || []; }
    catch (_) { steps = []; }

    if (steps.length === 0) {
      stepEl.innerHTML = '<option value="">No steps for this work order</option>';
    } else {
      stepEl.innerHTML = `<option value="">— Not linked to a step —</option>` +
        steps.map(s => `<option value="${s.id || s.stepCode}">${s.stepCode} — ${esc(s.title)}</option>`).join('');
    }
  }

  /* ── Update photo ───────────────────────────────────────────────────── */

  async function updatePhoto(id) {
    const photo = DB.find('photoLog', id);
    if (!photo) { toast('Photo record not found', 'danger'); return; }
    if (!canModify(photo)) { toast('You can only edit your own photos (or be an Admin)', 'danger'); return; }

    const title    = document.getElementById('phl-edit-title')?.value?.trim();
    const category = document.getElementById('phl-edit-category')?.value;
    const takenAt  = document.getElementById('phl-edit-taken-at')?.value;

    if (!title || !category || !takenAt) {
      toast('Category, title and date/time are required', 'danger');
      return;
    }

    const u    = Auth.currentUser();
    const prev = { ...photo };
    const iso  = nowIso();

    const attachment = await readPhoto('phl-edit-file');
    const patch = {
      category,
      title,
      description:  document.getElementById('phl-edit-description')?.value?.trim() || null,
      takenAt:      new Date(takenAt).toISOString(),
      ...(attachment ? { filename: attachment.name, photoUrl: attachment.dataUrl } : {}),
      location:     document.getElementById('phl-edit-location')?.value?.trim()     || null,
      gpsCoords:    document.getElementById('phl-edit-gps')?.value?.trim()          || null,
      tags:         document.getElementById('phl-edit-tags')?.value?.trim()         || null,
      isKeyPhoto:   document.getElementById('phl-edit-key-photo')?.checked          || false,
      workOrderId:  document.getElementById('phl-edit-wo-id')?.value               || null,
      linkedStepId: document.getElementById('phl-edit-step-id')?.value             || null,
      updatedAt:    iso,
    };

    DB.update('photoLog', id, patch);
    DB.audit(u.id, 'PhotoLog', id, 'UPDATE', prev, { ...photo, ...patch });
    Modal.close();
    toast('Photo updated ✓', 'success');
    renderForProject(photo.projectId);
  }

  /* ── Delete photo ───────────────────────────────────────────────────── */

  function deletePhoto(id) {
    const photo = DB.find('photoLog', id);
    if (!photo) { toast('Photo record not found', 'danger'); return; }

    const u = Auth.currentUser();
    const isOwn   = photo.takenById === u.id;
    const isAdmin = Auth.can(['ADMIN']);

    if (!isOwn && !isAdmin) {
      toast('You can only delete your own photos (or be an Admin)', 'danger');
      return;
    }

    Modal.confirmDanger('Delete Photo', `Delete photo ${photo.photoCode} — "${esc(photo.title)}"? This cannot be undone.`, () => {
      DB.audit(u.id, 'PhotoLog', id, 'DELETE', photo, null);
      DB.delete('photoLog', id);
      toast('Photo deleted', 'success');
      renderForProject(photo.projectId);
    });
  }

  /* ── Toggle key photo ───────────────────────────────────────────────── */

  function toggleKeyPhoto(id) {
    const photo = DB.find('photoLog', id);
    if (!photo) { toast('Photo record not found', 'danger'); return; }
    if (!canModify(photo)) { toast('You can only edit your own photos (or be an Admin)', 'danger'); return; }

    const u       = Auth.currentUser();
    const newFlag = !photo.isKeyPhoto;
    DB.update('photoLog', id, { isKeyPhoto: newFlag, updatedAt: nowIso() });
    DB.audit(u.id, 'PhotoLog', id, 'UPDATE', { isKeyPhoto: photo.isKeyPhoto }, { isKeyPhoto: newFlag });
    toast(newFlag ? 'Marked as key photo ⭐' : 'Removed from key photos', 'success');
    renderForProject(photo.projectId);
  }

  /* ── Export photo register (print) ─────────────────────────────────── */

  function exportPhotoRegister(projectId) {
    const proj   = Projects.find(projectId);
    if (!proj) { toast('Project not found', 'danger'); return; }

    const photos = photosForProject(projectId);

    const rows = photos.map(photo => {
      const grad = CATEGORY_GRADIENTS[photo.category] || CATEGORY_GRADIENTS.OTHER;
      const icon = CATEGORY_ICONS[photo.category] || '📷';
      const wo   = photo.workOrderId ? WorkOrders.find(photo.workOrderId) : null;
      const tags = photo.tags
        ? photo.tags.split(',').map(t => t.trim()).filter(Boolean).join(', ')
        : '—';
      return `<tr>
        <td class="csp-style-3d71ff38a7">${photo.photoCode}</td>
        <td>
          <div data-csp-style="
            width:52px; height:39px; border-radius:4px;
            background:${grad};
            display:flex; align-items:center; justify-content:center;
            font-size:18px; flex-shrink:0;
          ">${icon}</div>
        </td>
        <td>
          <div class="csp-style-64eafc9f22">${esc(photo.title)}${photo.isKeyPhoto ? ' ⭐' : ''}</div>
          ${photo.description ? `<div class="csp-style-5aca2f1e6b">${esc(photo.description.slice(0, 80))}${photo.description.length > 80 ? '…' : ''}</div>` : ''}
        </td>
        <td class="csp-style-11a508128d">${icon} ${CATEGORY_LABELS[photo.category] || photo.category}</td>
        <td class="csp-style-73e1c92652">${fmtDateTime(photo.takenAt)}</td>
        <td class="csp-style-11a508128d">${userName(photo.takenById)}</td>
        <td class="csp-style-11a508128d">${esc(photo.location || '—')}</td>
        <td class="csp-style-fd7aa849b6">${esc(photo.gpsCoords || '—')}</td>
        <td class="csp-style-11a508128d">${wo ? wo.workOrderCode : '—'}</td>
        <td class="csp-style-339fac6c37">${tags}</td>
      </tr>`;
    }).join('');

    const catSummary = CATEGORIES.map(c => {
      const cnt = photos.filter(p => p.category === c).length;
      return cnt > 0 ? `<div class="kpi"><div class="kpi-label">${CATEGORY_ICONS[c] || "📷"} ${CATEGORY_LABELS[c] || c}</div><div class="kpi-value">${cnt}</div></div>` : '';
    }).join('');

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Photo Register — ${proj.projectCode}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; font-size: 12px; color: #111; padding: 28px; }
    .header { border-bottom: 3px solid #1e3a8a; padding-bottom: 12px; margin-bottom: 16px; }
    h1 { font-size: 18px; color: #1e3a8a; margin-bottom: 4px; }
    .sub { font-size: 11px; color: #666; }
    .summary { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    .kpi { border: 1px solid #dde; border-radius: 5px; padding: 8px 12px; min-width: 90px; }
    .kpi-label { font-size: 10px; color: #888; margin-bottom: 3px; }
    .kpi-value { font-size: 15px; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #eff6ff; text-align: left; padding: 5px 8px; font-size: 10px;
         text-transform: uppercase; letter-spacing: .04em; border-bottom: 2px solid #bcd; }
    td { padding: 6px 8px; border-bottom: 1px solid #eee; vertical-align: middle; }
    tr:nth-child(even) td { background: #f8fafc; }
    .footer { margin-top: 20px; border-top: 1px solid #dde; padding-top: 8px; font-size: 10px; color: #888;
              display: flex; justify-content: space-between; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="header">
    <h1>Site Photo Register — ${proj.projectCode}</h1>
    <div class="sub">${esc(proj.title)} · ${esc(proj.clientName || '')} · ${photos.length} total photos · Key photos: ${photos.filter(p => p.isKeyPhoto).length} · Generated: ${new Date().toLocaleString('en-IN')}</div>
  </div>

  <div class="summary">
    <div class="kpi">
      <div class="kpi-label">Total Photos</div>
      <div class="kpi-value">${photos.length}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">⭐ Key Photos</div>
      <div class="kpi-value">${photos.filter(p => p.isKeyPhoto).length}</div>
    </div>
    ${catSummary}
  </div>

  ${photos.length === 0
    ? `<p class="csp-style-c23241c291">No photos recorded for this project.</p>`
    : `<table>
        <thead><tr>
          <th>Code</th>
          <th>Preview</th>
          <th>Title / Description</th>
          <th>Category</th>
          <th>Date Taken</th>
          <th>Taken By</th>
          <th>Location</th>
          <th>GPS</th>
          <th>Work Order</th>
          <th>Tags</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`}

  <div class="footer">
    <span>Project: ${proj.projectCode} · ${esc(proj.title)}</span>
    <span>Transformer Field Service Platform · IEC 60076 / IS 2026</span>
    <span>Printed: ${new Date().toLocaleString('en-IN')}</span>
  </div>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) { toast('Popup blocked — please allow popups for this site', 'danger'); return; }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 600);
  }

  /* ── Public API ─────────────────────────────────────────────────────── */

  return {
    render,
    switchTab,
    filterByCategory,
    openAddModal,
    createPhoto,
    openEditModal,
    updatePhoto,
    deletePhoto,
    toggleKeyPhoto,
    exportPhotoRegister,
    _onWOChange,
    _onEditWOChange,
  };

})();
