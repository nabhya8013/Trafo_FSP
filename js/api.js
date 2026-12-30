/* Live backend bridge. The Cloudflare UI authenticates against Render. */
const TFSPApi = (() => {
  const base = () => {
    // Never let a deployed Pages build inherit an old localhost override from
    // a previous offline test. Local overrides remain available on localhost.
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      try { return localStorage.getItem('tfsp_api_url') || 'http://127.0.0.1:8001'; } catch (_) { return 'http://127.0.0.1:8001'; }
    }
    return 'https://transformer-fsp-api.onrender.com';
  };
  const enabled = () => true;
  let csrf = null;
  /* status: HTTP status, code: server error code, network: no answer at all (the request may still have arrived). */
  function apiError(message, fields) { return Object.assign(new Error(message), { status: 0, code: null, network: false }, fields); }
  function errorText(detail, status) {
    if (Array.isArray(detail)) return detail.map(d => [(d.loc || []).filter(x => x !== 'body').join('.'), d.msg].filter(Boolean).join(': ')).join('; ') || `API ${status}`;
    return detail?.message || (typeof detail === 'string' && detail) || detail?.code || `API ${status}`;
  }
  const timeLimit = ms => ({ signal: globalThis.AbortSignal?.timeout?.(ms) });
  async function request(path, options = {}, retried = false) {
    const token = DB.accountToken();
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (csrf) headers['X-CSRF-Token'] = csrf;
    let res, data;
    try {
      res = await fetch(base() + path, { credentials: 'include', ...options, headers });
      data = res.status === 204 ? {} : await res.json().catch(error => { if (res.ok) throw error; return {}; });
    } catch (cause) {
      throw apiError('The server could not be reached. Check your connection and try again.', { network: true, code: 'NETWORK', cause });
    }
    if (res.ok) return data;
    if (res.status === 403 && data.detail?.code === 'CSRF_REQUIRED' && csrf && !retried) {
      csrf = null;                       // signed in again in another tab or in the account portal
      await ensureSession();
      DB.assertAccount(token);           // perhaps as somebody else: never repeat this in their name
      return request(path, options, true);
    }
    throw apiError(errorText(data.detail, res.status), { status: res.status, code: data.detail?.code || null, details: data.detail?.details });
  }
  async function login(email, password, otp) { const data = await request('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ email, password, ...(otp ? { otp } : {}) }) }); csrf = data.csrf_token; return data; }
  async function ensureSession() { if (!csrf) { const data = await request('/api/v1/auth/me'); csrf = data.csrf_token; if (data.id && data.tenant) DB._setServerAccount(data); return data; } return null; }
  async function logout() { await ensureSession(); DB._setServerAccount(null); const data = await request('/api/v1/auth/logout', { method: 'POST' }); csrf = null; return data; }
  async function ready() { const res = await fetch(base() + '/health/ready', { credentials: 'include' }); return res.json(); }
  // Sync only while the server session and the local store are the same account's.
  async function forAccount(work) { const token = DB.accountToken(); DB.assertAccount(token); const data = await work(() => DB.assertAccount(token)); DB.assertAccount(token); return data; }
  async function push(operations) { return forAccount(async check => { await ensureSession(); check(); return request('/api/v1/sync/push', { method: 'POST', body: JSON.stringify({ operations }), ...timeLimit(120000) }); }); }
  async function pull(cursor = 0) { return forAccount(async check => { await ensureSession(); check(); return request(`/api/v1/sync/pull?cursor=${encodeURIComponent(cursor)}`, { method: 'GET', ...timeLimit(120000) }); }); }
  /* Files: multipart in, binary out, so these cannot use request(). Errors carry a .code. */
  async function fileRequest(path, options = {}, retried = false) {
    const token = DB.accountToken();
    let res;
    try { res = await fetch(base() + path, { credentials: 'include', ...options, headers: csrf ? { 'X-CSRF-Token': csrf } : {} }); }
    catch (cause) { throw Object.assign(new Error('The server could not be reached'), { code: 'NETWORK', cause }); }
    if (res.ok) return res;
    const { detail } = await res.json().catch(() => ({}));
    if (res.status === 403 && detail?.code === 'CSRF_REQUIRED' && csrf && !retried) {
      csrf = null;
      await ensureSession();
      DB.assertAccount(token);
      return fileRequest(path, options, true);
    }
    throw Object.assign(new Error(detail?.message || `API ${res.status}`), { status: res.status,
      code: detail?.code || ([502, 503, 504].includes(res.status) ? 'NETWORK' : `HTTP_${res.status}`) });
  }
  async function initAttachment(params) { return forAccount(async check => { await ensureSession(); check(); return (await fileRequest(`/api/v1/attachments/init?${new URLSearchParams(params)}`, { method: 'POST' })).json(); }); }
  async function uploadAttachment(id, blob, filename) { return forAccount(async check => { await ensureSession(); check(); const body = new FormData(); body.append('file', blob, filename); return (await fileRequest(`/api/v1/attachments/${encodeURIComponent(id)}/upload`, { method: 'POST', body })).json(); }); }
  async function listAttachments(ownerType, ownerId) { return forAccount(async check => { await ensureSession(); check(); return (await (await fileRequest(`/api/v1/attachments?${new URLSearchParams({ owner_type: ownerType, owner_id: ownerId })}`)).json()).items || []; }); }
  async function downloadAttachment(id) { return forAccount(async check => { await ensureSession(); check(); return new Uint8Array(await (await fileRequest(`/api/v1/attachments/${encodeURIComponent(id)}/download`)).arrayBuffer()); }); }
  async function listUsers() { return request('/api/v1/admin/users'); }
  async function listPtwAssignees() { return forAccount(async check => { await ensureSession(); check(); return request('/api/v1/ptw/assignees'); }); }
  async function updateUserRole(id, role) { await ensureSession(); return request(`/api/v1/admin/users/${encodeURIComponent(id)}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }); }
  async function updateUserExtraRoles(id, role, roles) { await ensureSession(); return request(`/api/v1/admin/users/${encodeURIComponent(id)}/extra-roles`, { method: 'PUT', body: JSON.stringify({ role, roles }) }); }
  async function updateUserAssignedTransformer(id, transformerId) { await ensureSession(); return request(`/api/v1/admin/users/${encodeURIComponent(id)}/assigned-transformer`, { method: 'PUT', body: JSON.stringify({ transformer_id: transformerId || null }) }); }
  function url() { return base(); }
  return { enabled, login, ensureSession, logout, ready, push, pull, initAttachment, uploadAttachment, listAttachments, downloadAttachment, listUsers, listPtwAssignees, updateUserRole, updateUserExtraRoles, updateUserAssignedTransformer, url, setEnabled: v => localStorage.setItem('tfsp_api_enabled', String(v)), setUrl: v => localStorage.setItem('tfsp_api_url', v) };
})();
