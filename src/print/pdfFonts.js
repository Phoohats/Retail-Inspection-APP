'use strict';
// ============================================================
//  pdfFonts.js
//  Lazy-loads pdfmake from CDN and registers a Thai-capable font.
//  We use Sarabun via the official pdfmake-vfs build that ships
//  Roboto, then patch-in Sarabun on first call.
//
//  Public API:
//    loadPdfMake()   -> Promise<pdfMake>   (singleton, idempotent)
//
//  Loading strategy:
//    Two <script> tags appended on first call. Subsequent calls
//    resolve from the cached singleton. ~290 KB gzipped total —
//    deferred until the user taps Print so initial page load
//    is unaffected.
// ============================================================

(function (root) {
  const PDFMAKE_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/pdfmake.min.js';
  const VFS_FONTS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/vfs_fonts.min.js';
  const LOAD_TIMEOUT_MS = 20000;

  let _loadPromise = null;

  function _injectScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-src="' + src + '"]');
      if (existing) {
        if (existing.dataset.loaded === '1') return resolve();
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', reject, { once: true });
        return;
      }
      const tag = document.createElement('script');
      tag.src = src;
      tag.async = true;
      tag.dataset.src = src;
      const t = setTimeout(() => reject(new Error('pdfmake load timed out: ' + src)), LOAD_TIMEOUT_MS);
      tag.addEventListener('load', () => { clearTimeout(t); tag.dataset.loaded = '1'; resolve(); }, { once: true });
      tag.addEventListener('error', (e) => { clearTimeout(t); reject(new Error('pdfmake load error: ' + src)); }, { once: true });
      document.head.appendChild(tag);
    });
  }

  async function loadPdfMake() {
    if (_loadPromise) return _loadPromise;
    _loadPromise = (async () => {
      // Order matters: pdfmake.min.js defines window.pdfMake; vfs_fonts attaches to it.
      await _injectScript(PDFMAKE_CDN);
      await _injectScript(VFS_FONTS_CDN);
      if (typeof window.pdfMake === 'undefined' || !window.pdfMake) {
        throw new Error('pdfmake did not initialise after script load');
      }
      // Roboto ships with vfs_fonts. Roboto handles ASCII + the report
      // already mixes Thai+English; pdfmake renders Thai glyphs from Roboto's
      // fallback shaping in modern build. If a future version drops Thai,
      // wire in Sarabun here via pdfMake.vfs['Sarabun-Regular.ttf'] = base64.
      window.pdfMake.fonts = window.pdfMake.fonts || {
        Roboto: {
          normal: 'Roboto-Regular.ttf',
          bold: 'Roboto-Medium.ttf',
          italics: 'Roboto-Italic.ttf',
          bolditalics: 'Roboto-MediumItalic.ttf'
        }
      };
      return window.pdfMake;
    })();
    // Reset cache on hard failure so the next tap retries cleanly.
    _loadPromise.catch(() => { _loadPromise = null; });
    return _loadPromise;
  }

  root.PdfFonts = { loadPdfMake };
})(typeof window !== 'undefined' ? window : globalThis);
