/**
 * attachment-sync.js — moves embedded files between records and the server.
 *
 * Records keep photos, signatures and documents as data: URLs. The server gets
 * the record with a marker in place of each file, and the file separately.
 */
globalThis.AttachmentSync = (() => {
  const MARKER = 'tfsp-attachment:sha256:';
  const MARKER_RE = /^tfsp-attachment:sha256:([0-9a-f]{64})$/;
  // A note such as "data: see sheet 3, row 2" is text, not a file.
  const DATA_URL_RE = /^data:([\w.+-]+\/[\w.+-]+)?((?:;[^;,]*)*),/i;
  const EXTENSIONS = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf', 'text/plain': 'txt',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  };

  const codedError = (code, message, extra) => Object.assign(new Error(message), { code }, extra);

  function hasEmbeddedFile(value) {
    if (typeof value === 'string') return value.startsWith('data:');
    return !!value && typeof value === 'object' && Object.values(value).some(hasEmbeddedFile);
  }

  /** Decode a data: URL; null when the text is not one or is damaged. */
  function decode(url) {
    const match = DATA_URL_RE.exec(url);
    if (!match) return null;
    const mime = (match[1] || 'text/plain').toLowerCase();
    const body = url.slice(match[0].length);
    try {
      let bytes;
      if (/;\s*base64\s*$/i.test(match[2])) {
        const binary = atob(body.includes('%') ? decodeURIComponent(body) : body);
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      } else {
        // Percent escapes are raw bytes, not necessarily valid UTF-8 text.
        const encoded = new TextEncoder().encode(body);
        const out = [];
        for (let i = 0; i < encoded.length; i++) {
          const hex = encoded[i] === 37 ? String.fromCharCode(...encoded.slice(i + 1, i + 3)) : '';
          if (/^[0-9a-f]{2}$/i.test(hex)) { out.push(parseInt(hex, 16)); i += 2; } else out.push(encoded[i]);
        }
        bytes = Uint8Array.from(out);
      }
      return { mime: mime === 'image/jpg' ? 'image/jpeg' : mime, bytes };
    } catch (_) { return null; }
  }

  function encode(mime, bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${mime};base64,${btoa(binary)}`;
  }

  async function digest(bytes) {
    if (!globalThis.crypto?.subtle) throw codedError('CRYPTO_UNAVAILABLE', 'Files can only be synchronized over a secure connection');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
  }

  /** The name stored beside the file, else the field it was found in. */
  function filenameFor(parent, path, mime) {
    const stored = [parent?.filename, parent?.fileName, parent?.fileReference, parent?.name]
      .find(name => typeof name === 'string' && /\.[a-z0-9]{1,8}$/i.test(name.trim()));
    const extension = EXTENSIONS[mime];
    let name = stored ? stored.trim().split(/[\\/]/).pop() : path.join('-');
    name = name.replace(/[\u0000-\u001f\u007f:]/g, '');
    if (extension) {
      const suffix = /\.([a-z0-9]{1,8})$/i.exec(name);
      const matches = suffix && (suffix[1].toLowerCase() === extension ||
        (mime === 'image/jpeg' && suffix[1].toLowerCase() === 'jpeg'));
      if (!matches) name = (suffix ? name.slice(0, -suffix[0].length) : name) + `.${extension}`;
    }
    return name.slice(-120) || 'file';
  }

  /** Copy a JSON-like value, replacing each string with the result of visit(). */
  async function mapStrings(value, visit, parent = null, path = []) {
    if (typeof value === 'string') return visit(value, parent, path);
    if (Array.isArray(value)) {
      const out = [];
      for (let i = 0; i < value.length; i++) out.push(await mapStrings(value[i], visit, value, [...path, String(i + 1)]));
      return out;
    }
    if (!value || typeof value !== 'object' || value instanceof Date) return value;
    const entries = [];
    for (const [key, item] of Object.entries(value)) entries.push([key, await mapStrings(item, visit, value, [...path, key])]);
    return Object.fromEntries(entries);
  }

  async function extract(payload) {
    const files = new Map();
    const copy = await mapStrings(payload, async (text, parent, path) => {
      // Damaged or lookalike text stays exactly as it is, so nothing is lost.
      const file = text.startsWith('data:') ? decode(text) : null;
      if (!file) return text;
      const sha256 = await digest(file.bytes);
      if (!files.has(sha256)) files.set(sha256, { sha256, ...file, filename: filenameFor(parent, path, file.mime) });
      return MARKER + sha256;
    });
    return { payload: copy, files: [...files.values()] };
  }

  const ownerType = entityType => (typeof RecordRegistry !== 'undefined' && RecordRegistry[entityType]) || entityType;

  /** Send every file the server does not hold yet. One bad file does not stop the others. */
  async function upload(entityType, entityId, files) {
    let failure = null;
    for (const file of files || []) {
      try {
        const started = await TFSPApi.initAttachment({
          owner_type: ownerType(entityType), owner_id: entityId, filename: file.filename,
          mime_type: file.mime, bytes: file.bytes.length, sha256_hex: file.sha256,
        });
        if (started.state !== 'COMPLETE') {
          await TFSPApi.uploadAttachment(started.id, new Blob([file.bytes], { type: file.mime }), file.filename);
        }
      } catch (error) {
        // A bare fetch failure is a TypeError and has no code of its own.
        const code = error.code || (error instanceof TypeError ? 'NETWORK' : 'UPLOAD_FAILED');
        failure ||= codedError(code, `${file.filename}: ${error.message}`, { filename: file.filename, sha256: file.sha256, cause: error });
        if (code === 'NETWORK' || error.status === 401) break;
      }
    }
    if (failure) throw failure;
  }

  async function hydrate(entityType, entityId, record, localRecord) {
    try {
      const wanted = new Set();
      await mapStrings(record, text => { const m = MARKER_RE.exec(text); if (m) wanted.add(m[1]); return text; });
      if (!wanted.size) return record;

      const found = new Map();
      await mapStrings(localRecord, async text => {
        const file = text.startsWith('data:') ? decode(text) : null;
        if (file) found.set(await digest(file.bytes), text);
        return text;
      });
      const missing = [...wanted].filter(sha256 => !found.has(sha256));
      if (missing.length) {
        try {
          const listed = await TFSPApi.listAttachments(ownerType(entityType), entityId);
          for (const sha256 of missing) {
            const item = listed.find(entry => entry.sha256 === sha256 && entry.available);
            if (!item) continue;
            try {
              const bytes = await TFSPApi.downloadAttachment(item.id);
              if (await digest(bytes) === sha256) found.set(sha256, encode(item.mime_type, bytes));
            } catch (error) { console.warn('Attachment download failed', error); }
          }
        } catch (error) { console.warn('Attachment list unavailable', error); }
      }
      return await mapStrings(record, text => found.get(MARKER_RE.exec(text)?.[1]) ?? text);
    } catch (error) {
      console.warn('Attachments could not be restored', error);
      return record;
    }
  }

  return { hasEmbeddedFile, extract, upload, hydrate };
})();
