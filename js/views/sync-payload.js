/* File placeholders for queued sync payloads. */
const SyncPayload = (() => {
  const MARKER = 'tfsp-attachment:sha256:';
  const LOCAL_FILE = 'tfsp-local-file:';
  function mapStrings(v, fn) {
    if (typeof v === 'string') return fn(v);
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(x => mapStrings(x, fn));
    const out = {};
    Object.keys(v).forEach(k => { out[k] = mapStrings(v[k], fn); });
    return out;
  }
  function someString(v, test) {
    if (typeof v === 'string') return test(v);
    return !!v && typeof v === 'object' && Object.values(v).some(x => someString(x, test));
  }
  const isDataUrl = s => /^data:([\w.+-]+\/[\w.+-]+)?(;[^;,]*)*,/i.test(s);   // not a note that begins "data: …"
  const hasEmbeddedFile = v => someString(v, isDataUrl);
  const hasPlaceholder = v => someString(v, s => s.startsWith(LOCAL_FILE));
  const hasMarker = v => someString(v, s => s.startsWith(MARKER));

  /* Cheap synchronous content fingerprint (not a security hash). */
  function fingerprint(s) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    return LOCAL_FILE + s.length + ':' + (a >>> 0).toString(16) + (b >>> 0).toString(16);
  }
  function slimPayload(record) {
    const slim = mapStrings(record, s => isDataUrl(s) ? fingerprint(s) : s);
    if (slim && typeof slim === 'object') delete slim.passwordHash;
    return slim;
  }
  /* Put the bytes back from the current local record. A photo that was replaced
     or removed since has no bytes left; the later edit carries the final state. */
  function restoreFiles(payload, local) {
    const found = new Map();
    someString(local, s => { if (isDataUrl(s)) found.set(fingerprint(s), s); return false; });
    return mapStrings(payload, s => s.startsWith(LOCAL_FILE) ? (found.get(s) ?? null) : s);
  }

  return { someString, hasEmbeddedFile, hasPlaceholder, hasMarker, slimPayload, restoreFiles, isDataUrl, fingerprint };
})();
