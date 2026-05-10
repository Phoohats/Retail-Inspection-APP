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
//  Behaviour:
//    • A failed/timed-out URL maps to `null` — caller decides
//      whether to render a placeholder or skip the slot.
//    • Already-known data: URLs pass through unchanged.
//    • Empty / pending photos (no https:// URL) are filtered
//      out by the caller (see pdfReport.js).
// ============================================================

(function (root) {
  const DEFAULT_TIMEOUT_MS = 8000;
  const DEFAULT_MAX_PARALLEL = 4;

  function _isCloudUrl(u) {
    return typeof u === 'string' && /^https?:\/\//i.test(u);
  }

  function _isDataUrl(u) {
    return typeof u === 'string' && u.startsWith('data:');
  }

  async function _fetchOne(url, timeoutMs) {
    if (_isDataUrl(url)) return url;
    if (!_isCloudUrl(url)) return null;
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(() => { if (controller) controller.abort(); }, timeoutMs);
    try {
      const res = await fetch(url, controller ? { signal: controller.signal, mode: 'cors' } : { mode: 'cors' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      // Reject very large blobs early (PDF size + memory)
      if (blob.size > 4 * 1024 * 1024) {
        console.warn('[pdfImages] skip oversized image:', url, blob.size);
        return null;
      }
      return await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => reject(fr.error || new Error('FileReader failed'));
        fr.readAsDataURL(blob);
      });
    } catch (e) {
      console.warn('[pdfImages] fetch failed:', url.slice(0, 60), e.message || e);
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
    const results = await _runWithConcurrency(
      unique,
      (u) => _fetchOne(u, timeoutMs),
      maxParallel
    );
    const map = new Map();
    unique.forEach((u, i) => map.set(u, results[i] || null));
    return map;
  }

  root.PdfImages = { fetchImagesAsDataUrls, _isCloudUrl, _isDataUrl };
})(typeof window !== 'undefined' ? window : globalThis);
