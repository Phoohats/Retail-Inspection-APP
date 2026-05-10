'use strict';
// ============================================================
//  pdfImages.js
//  Pre-fetch cloud photo URLs and convert to base64 data URLs
//  so pdfmake can embed them directly into the PDF (no network
//  round-trip during print, no iOS gesture-chain issue).
//
//  Public API:
//    fetchImagesAsDataUrls(urls, opts) -> Promise<Map<url, dataUrl|null>>
//      • urls:   string[] of cloud download URLs
//      • opts.timeoutMs:    per-image timeout, default 8000
//      • opts.maxParallel:  cap concurrent fetches, default 4
//
//  Diagnostic (set after each call):
//    window.__pdfFetchLog = [{ url, ok, status, contentType, size, error }, ...]
//
//  MIME normalisation:
//    pdfmake only accepts data: URLs with image/jpeg, image/png, image/jpg.
//    Firebase Storage occasionally returns 'application/octet-stream' or
//    'image/jpg' (no 'e'). We force 'image/jpeg' for any non-PNG response
//    because the bytes themselves are still valid JPEG.
//
//  Behaviour:
//    • A failed/timed-out URL maps to `null` — caller decides
//      whether to render a placeholder or skip the slot.
//    • Already-known data: URLs pass through unchanged.
// ============================================================

(function (root) {
  const DEFAULT_TIMEOUT_MS = 8000;
  const DEFAULT_MAX_PARALLEL = 4;
  const MAX_BLOB_BYTES = 4 * 1024 * 1024; // 4 MB — pdfmake memory cap

  function _isCloudUrl(u) {
    return typeof u === 'string' && /^https?:\/\//i.test(u);
  }

  function _isDataUrl(u) {
    return typeof u === 'string' && u.startsWith('data:');
  }

  // Force a pdfmake-compatible MIME type. Firebase Storage may return
  // application/octet-stream for objects uploaded without explicit Content-Type.
  function _normaliseMime(blobType) {
    if (!blobType) return 'image/jpeg';
    const t = String(blobType).toLowerCase();
    if (t.indexOf('png') !== -1) return 'image/png';
    return 'image/jpeg';
  }

  // Re-encode the blob's bytes into a data URL with a forced MIME so pdfmake
  // sees image/jpeg or image/png regardless of what the server claimed.
  function _blobToDataUrl(blob, mime) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const raw = String(fr.result || '');
        // raw is "data:<server-mime>;base64,<...>" — replace the MIME segment.
        const commaIdx = raw.indexOf(',');
        if (commaIdx < 0) return reject(new Error('invalid FileReader result'));
        resolve('data:' + mime + ';base64,' + raw.slice(commaIdx + 1).split(';base64,').pop());
      };
      fr.onerror = () => reject(fr.error || new Error('FileReader failed'));
      fr.readAsDataURL(blob);
    });
  }

  async function _fetchOne(url, timeoutMs, log) {
    const entry = { url: url, ok: false, status: 0, contentType: '', size: 0, error: '' };
    if (_isDataUrl(url)) {
      entry.ok = true; entry.contentType = 'data-url'; entry.size = url.length;
      log.push(entry);
      return url;
    }
    if (!_isCloudUrl(url)) {
      entry.error = 'not http(s)';
      log.push(entry);
      return null;
    }
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(() => { if (controller) controller.abort(); }, timeoutMs);
    try {
      const res = await fetch(url, controller ? { signal: controller.signal, mode: 'cors' } : { mode: 'cors' });
      entry.status = res.status;
      entry.contentType = res.headers.get('content-type') || '';
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      entry.size = blob.size;
      if (blob.size > MAX_BLOB_BYTES) {
        entry.error = 'oversized';
        console.warn('[pdfImages] skip oversized image:', url, blob.size);
        log.push(entry);
        return null;
      }
      const mime = _normaliseMime(blob.type || entry.contentType);
      const dataUrl = await _blobToDataUrl(blob, mime);
      entry.ok = true;
      entry.contentType = mime;
      log.push(entry);
      return dataUrl;
    } catch (e) {
      entry.error = (e && e.name === 'AbortError') ? 'timeout' : (e && e.message) || String(e);
      console.warn('[pdfImages] fetch failed:', url.slice(0, 80), entry.error);
      log.push(entry);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function _runWithConcurrency(items, worker, max) {
    const out = new Array(items.length);
    let cursor = 0;
    async function next() {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) return;
        out[idx] = await worker(items[idx], idx);
      }
    }
    const lanes = Array.from({ length: Math.min(max, items.length) }, next);
    await Promise.all(lanes);
    return out;
  }

  async function fetchImagesAsDataUrls(urls, opts = {}) {
    const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
    const maxParallel = opts.maxParallel || DEFAULT_MAX_PARALLEL;
    const unique = Array.from(new Set((urls || []).filter(u => typeof u === 'string' && u)));
    const log = [];
    const results = await _runWithConcurrency(
      unique,
      (u) => _fetchOne(u, timeoutMs, log),
      maxParallel
    );
    const map = new Map();
    unique.forEach((u, i) => map.set(u, results[i] || null));
    if (typeof window !== 'undefined') window.__pdfFetchLog = log;
    const okCount = log.filter(x => x.ok).length;
    console.info('[pdfImages] fetched', okCount, '/', log.length, 'images');
    return map;
  }

  root.PdfImages = { fetchImagesAsDataUrls, _isCloudUrl, _isDataUrl, _normaliseMime };
})(typeof window !== 'undefined' ? window : globalThis);
