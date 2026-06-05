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
  const DEFAULT_MAX_IMAGE_DIMENSION = 1280;
  const DEFAULT_JPEG_QUALITY = 0.72;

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
        const commaIdx = raw.indexOf(',');
        if (commaIdx < 0) return reject(new Error('invalid FileReader result'));
        resolve('data:' + mime + ';base64,' + raw.slice(commaIdx + 1).split(';base64,').pop());
      };
      fr.onerror = () => reject(fr.error || new Error('FileReader failed'));
      fr.readAsDataURL(blob);
    });
  }

  function _scaleSize(width, height, maxDimension) {
    const w = Math.max(1, Number(width) || 1);
    const h = Math.max(1, Number(height) || 1);
    const max = Math.max(256, Number(maxDimension) || DEFAULT_MAX_IMAGE_DIMENSION);
    const ratio = Math.min(1, max / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * ratio)), height: Math.max(1, Math.round(h * ratio)) };
  }

  function _jpegQuality(opts) {
    const q = Number(opts && opts.jpegQuality);
    if (!isFinite(q) || q <= 0 || q > 1) return DEFAULT_JPEG_QUALITY;
    return Math.max(0.45, Math.min(0.9, q));
  }

  // Phase 3d — draw a defect-location pin at a normalised (0–1) position on an
  // already-drawn canvas context. PURE w.r.t. the DOM: takes a 2d context only
  // (no document), so the coordinate math is unit-testable with a fake ctx.
  // No-op (returns false) if the pin is missing or its coords are non-finite;
  // coords are clamped to [0,1] so a bad pin can never draw off-canvas.
  function _drawPinMarker(ctx, pin, w, h, opts) {
    if (!ctx || !pin || typeof ctx.beginPath !== 'function') return false;
    const nx = Number(pin.x), ny = Number(pin.y);
    if (!isFinite(nx) || !isFinite(ny)) return false;
    const cx = Math.max(0, Math.min(1, nx)) * w;
    const cy = Math.max(0, Math.min(1, ny)) * h;
    const r = Math.max(4, Math.round(Math.min(w, h) * 0.035)); // ~3.5% of short edge
    const o = opts || {};
    // White halo first (contrast on any plan colour), then the red dot. Solid
    // hex, not rgba — keeps parity with the project's pdfmake colour rules.
    ctx.beginPath(); ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = o.pinRing || '#ffffff'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = o.pinColor || '#e5484d'; ctx.fill();
    return true;
  }

  function _canvasToCompressedDataUrl(source, width, height, opts) {
    if (typeof document === 'undefined' || !document.createElement) throw new Error('canvas unavailable');
    const size = _scaleSize(width, height, opts && opts.maxImageDimension);
    const canvas = document.createElement('canvas');
    if (!canvas || typeof canvas.getContext !== 'function' || typeof canvas.toDataURL !== 'function') {
      throw new Error('canvas unavailable');
    }
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.drawImage !== 'function') throw new Error('canvas context unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(source, 0, 0, size.width, size.height);
    // Phase 3d — overlay a defect pin on the scaled canvas (screen + PDF share
    // this composite step, so the pin renders identically in both).
    if (opts && opts.pin) _drawPinMarker(ctx, opts.pin, size.width, size.height, opts);
    return canvas.toDataURL('image/jpeg', _jpegQuality(opts));
  }

  function _loadBlobImage(blob) {
    return new Promise((resolve, reject) => {
      if (typeof Image === 'undefined' || !root.URL || typeof root.URL.createObjectURL !== 'function') {
        return reject(new Error('blob image loader unavailable'));
      }
      const url = root.URL.createObjectURL(blob);
      const img = new Image();
      img.onload = function () { root.URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { root.URL.revokeObjectURL(url); reject(new Error('blob image load failed')); };
      img.src = url;
    });
  }

  async function _blobToOptimizedDataUrl(blob, mime, opts) {
    // A pinned plan MUST go through the canvas path (the small-PNG fast path
    // skips canvas → the pin would never be drawn).
    if (mime === 'image/png' && blob && blob.size > 0 && blob.size < 384 * 1024
        && !(opts && opts.forceCompressPng) && !(opts && opts.pin)) {
      return _blobToDataUrl(blob, mime);
    }
    try {
      let source = null;
      let close = null;
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob);
        source = bitmap;
        close = () => { if (bitmap && typeof bitmap.close === 'function') bitmap.close(); };
      } else {
        source = await _loadBlobImage(blob);
      }
      const width = source.width || source.naturalWidth || DEFAULT_MAX_IMAGE_DIMENSION;
      const height = source.height || source.naturalHeight || DEFAULT_MAX_IMAGE_DIMENSION;
      const dataUrl = _canvasToCompressedDataUrl(source, width, height, opts || {});
      if (close) close();
      return dataUrl;
    } catch (e) {
      console.warn('[pdfImages] image compression fallback:', (e && e.message) || e);
      return _blobToDataUrl(blob, mime);
    }
  }
  // Layer 2 fallback: <img crossorigin="anonymous"> + canvas.toDataURL.
  // Different network code path in WebKit/WKWebView — sometimes works when
  // fetch() rejects with a generic "Load failed" because <img> requests
  // don't trigger CORS preflight.
  //
  // IMPORTANT — this layer cannot bypass missing CORS. Canvas readback
  // requires the GET response to carry Access-Control-Allow-Origin for
  // our origin. If the bucket has no CORS policy at all, BOTH layers
  // will fail and the operator must run the gcloud CORS update command
  // (see docs/STORAGE_CORS_SETUP.md). This layer's role is narrow:
  // recover from "fetch() rejected but CORS is otherwise fine" cases
  // common in third-party iOS in-app browsers (LINE, FB, IG).
  function _imageElementToDataUrl(url, timeoutMs, opts) {
    return new Promise((resolve, reject) => {
      if (typeof Image === 'undefined' || typeof document === 'undefined') {
        return reject(new Error('Image/canvas unavailable'));
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        img.src = '';
        reject(new Error('img timeout'));
      }, timeoutMs);
      img.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          const w = img.naturalWidth || img.width || 1;
          const h = img.naturalHeight || img.height || 1;
          resolve(_canvasToCompressedDataUrl(img, w, h, opts || {}));
        } catch (e) {
          reject(new Error('canvas tainted: ' + (e && e.message ? e.message : e)));
        }
      };
      img.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(new Error('img load error'));
      };
      img.src = url;
    });
  }

  async function _fetchOne(url, timeoutMs, log, opts) {
    const entry = { url: url, ok: false, status: 0, contentType: '', size: 0, error: '', source: '' };
    if (_isDataUrl(url)) {
      entry.ok = true; entry.contentType = 'data-url'; entry.size = url.length; entry.source = 'data-url';
      log.push(entry);
      return url;
    }
    if (!_isCloudUrl(url)) {
      entry.error = 'not http(s)';
      log.push(entry);
      return null;
    }
    // ── Layer 1: fetch + blob ──────────────────────────────────────────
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
      const dataUrl = await _blobToOptimizedDataUrl(blob, mime, opts || {});
      entry.ok = true;
      entry.contentType = mime;
      entry.source = 'fetch';
      entry.dataUrlSize = dataUrl.length;
      log.push(entry);
      return dataUrl;
    } catch (e) {
      entry.error = (e && e.name === 'AbortError') ? 'timeout' : (e && e.message) || String(e);
      console.warn('[pdfImages] fetch failed:', url.slice(0, 80), entry.error);
    } finally {
      clearTimeout(timer);
    }
    // ── Layer 2: <img crossorigin> + canvas fallback ───────────────────
    // Triggered for "Load failed" / TypeError fetch failures common in
    // iOS WKWebView (LINE in-app browser), where <img> requests pass
    // CORS but fetch() does not. Canvas readback still requires the
    // server to send Access-Control-Allow-Origin in the response.
    let fallbackDataUrl = null;
    try {
      fallbackDataUrl = await _imageElementToDataUrl(url, timeoutMs, opts || {});
      entry.ok = true;
      entry.error = ''; // clear fetch error since fallback succeeded
      entry.source = 'img-canvas';
      entry.size = fallbackDataUrl.length;
      console.info('[pdfImages] recovered via <img> fallback:', url.slice(0, 80));
    } catch (e2) {
      entry.error = entry.error + ' / img: ' + ((e2 && e2.message) || String(e2));
      console.warn('[pdfImages] <img> fallback also failed:', entry.error);
    }
    log.push(entry);
    return fallbackDataUrl; // null if both layers failed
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
      (u) => _fetchOne(u, timeoutMs, log, opts),
      maxParallel
    );
    const map = new Map();
    unique.forEach((u, i) => map.set(u, results[i] || null));
    if (typeof window !== 'undefined') window.__pdfFetchLog = log;
    const okCount = log.filter(x => x.ok).length;
    console.info('[pdfImages] fetched', okCount, '/', log.length, 'images');
    return map;
  }

  // Phase 3d — load a unit's plan image and bake one defect pin onto it,
  // returning a jpeg data URL usable on-screen AND by pdfmake. Reuses the same
  // proven 2-layer loader as photos (fetch→blob, then <img crossorigin>→canvas)
  // so the known iOS LINE WebView CORS/taint path is already handled. Call once
  // per defect with that defect's pin; the browser caches the plan after the
  // first fetch. Returns null if the plan can't be loaded (caller renders a
  // plain/empty cell).
  async function compositePlanPin(planUrl, pin, opts = {}) {
    if (!planUrl) return null;
    const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
    const merged = Object.assign({}, opts, { pin: pin || null });
    // A data: URL plan would short-circuit _fetchOne (returned as-is, bypassing
    // the canvas) so the pin would never be baked in. When a pin is requested,
    // route a data: URL straight through the <img>+canvas path so the pin gets
    // drawn (an <img> loads a data: URL same-origin → toDataURL not tainted).
    if (pin && _isDataUrl(planUrl)) {
      try { return await _imageElementToDataUrl(planUrl, timeoutMs, merged); }
      catch (e) { return null; }
    }
    const log = [];
    const dataUrl = await _fetchOne(planUrl, timeoutMs, log, merged);
    if (typeof window !== 'undefined') window.__pdfPlanPinLog = log;
    return dataUrl || null;
  }

  root.PdfImages = {
    fetchImagesAsDataUrls, compositePlanPin,
    _isCloudUrl, _isDataUrl, _normaliseMime, _scaleSize, _blobToOptimizedDataUrl, _drawPinMarker,
  };
})(typeof window !== 'undefined' ? window : globalThis);
