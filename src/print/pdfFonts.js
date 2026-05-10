'use strict';
// ============================================================
//  pdfFonts.js
//  Lazy-loads pdfmake from CDN AND registers Sarabun for Thai
//  glyph rendering. Without this, the bundled vfs_fonts.js only
//  ships Roboto which renders Thai characters as missing-glyph
//  boxes (□□□).
//
//  Why Sarabun (not CordiaUPC)?
//    CordiaUPC is a proprietary Microsoft font; embedding for
//    redistribution requires a commercial license. Sarabun is
//    free (OFL), designed by the same foundry as TH Sarabun New
//    (Thai government standard), and is already loaded as the
//    screen UI font — so the PDF visually matches the app.
//
//  Public API:
//    loadPdfMake()   -> Promise<pdfMake>   (singleton, idempotent)
//
//  Loading strategy:
//    1. Inject pdfmake.min.js + vfs_fonts.js (~290 KB total)
//    2. Fetch Sarabun-Regular.ttf + Sarabun-Bold.ttf from jsdelivr
//       (~70 KB each), convert to base64, inject into pdfMake.vfs
//    3. Set pdfMake.fonts.Sarabun as the default
//
//  Failure modes:
//    Sarabun fetch fails → register Roboto as default. PDF still
//    generates but Thai will render as boxes. We deliberately do
//    NOT throw so a CDN outage doesn't take down PDF entirely.
// ============================================================

(function (root) {
  const PDFMAKE_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/pdfmake.min.js';
  const VFS_FONTS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/vfs_fonts.min.js';
  // Cadson Demak's official Sarabun repo on GitHub — the foundry that
  // designed both Sarabun and TH Sarabun New. CORS-friendly via jsdelivr.
  const SARABUN_REGULAR_TTF = 'https://cdn.jsdelivr.net/gh/cadsondemak/Sarabun@master/fonts/Sarabun/ttf/Sarabun-Regular.ttf';
  const SARABUN_BOLD_TTF = 'https://cdn.jsdelivr.net/gh/cadsondemak/Sarabun@master/fonts/Sarabun/ttf/Sarabun-Bold.ttf';
  const LOAD_TIMEOUT_MS = 20000;
  const FONT_FETCH_TIMEOUT_MS = 15000;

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
      const t = setTimeout(() => reject(new Error('script load timed out: ' + src)), LOAD_TIMEOUT_MS);
      tag.addEventListener('load', () => { clearTimeout(t); tag.dataset.loaded = '1'; resolve(); }, { once: true });
      tag.addEventListener('error', () => { clearTimeout(t); reject(new Error('script load error: ' + src)); }, { once: true });
      document.head.appendChild(tag);
    });
  }

  // Convert ArrayBuffer → base64 without exceeding the call-stack limit
  // that String.fromCharCode(...largeArray) would hit on big TTFs.
  function _arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  async function _fetchTtfAsBase64(url) {
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(() => { if (controller) controller.abort(); }, FONT_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, controller ? { signal: controller.signal } : {});
      if (!res.ok) throw new Error('font HTTP ' + res.status);
      const buf = await res.arrayBuffer();
      if (!buf || buf.byteLength < 1024) throw new Error('font payload too small');
      return _arrayBufferToBase64(buf);
    } finally {
      clearTimeout(timer);
    }
  }

  async function _registerSarabun(pdfMake) {
    try {
      const [reg, bold] = await Promise.all([
        _fetchTtfAsBase64(SARABUN_REGULAR_TTF),
        _fetchTtfAsBase64(SARABUN_BOLD_TTF)
      ]);
      pdfMake.vfs = pdfMake.vfs || {};
      pdfMake.vfs['Sarabun-Regular.ttf'] = reg;
      pdfMake.vfs['Sarabun-Bold.ttf'] = bold;
      pdfMake.fonts = {
        Sarabun: {
          normal: 'Sarabun-Regular.ttf',
          bold: 'Sarabun-Bold.ttf',
          italics: 'Sarabun-Regular.ttf',
          bolditalics: 'Sarabun-Bold.ttf'
        }
      };
      if (typeof window !== 'undefined') window.__pdfFontStatus = 'sarabun';
      console.info('[pdfFonts] Sarabun registered (Thai ready).');
      return true;
    } catch (e) {
      // Graceful fallback — keep Roboto so PDF still generates,
      // but warn loudly because Thai will render as boxes.
      console.warn('[pdfFonts] Sarabun fetch failed, falling back to Roboto. Thai glyphs may be missing:', e && e.message);
      pdfMake.fonts = pdfMake.fonts || {
        Roboto: {
          normal: 'Roboto-Regular.ttf',
          bold: 'Roboto-Medium.ttf',
          italics: 'Roboto-Italic.ttf',
          bolditalics: 'Roboto-MediumItalic.ttf'
        }
      };
      if (typeof window !== 'undefined') window.__pdfFontStatus = 'roboto-fallback';
      return false;
    }
  }

  async function loadPdfMake() {
    if (_loadPromise) return _loadPromise;
    _loadPromise = (async () => {
      // Order matters: pdfmake.min.js defines window.pdfMake; vfs_fonts attaches.
      await _injectScript(PDFMAKE_CDN);
      await _injectScript(VFS_FONTS_CDN);
      if (typeof window.pdfMake === 'undefined' || !window.pdfMake) {
        throw new Error('pdfmake did not initialise after script load');
      }
      await _registerSarabun(window.pdfMake);
      return window.pdfMake;
    })();
    _loadPromise.catch(() => { _loadPromise = null; });
    return _loadPromise;
  }

  // Returns 'sarabun' | 'roboto-fallback' | undefined (not loaded yet).
  function getFontStatus() {
    return (typeof window !== 'undefined') ? window.__pdfFontStatus : undefined;
  }

  root.PdfFonts = { loadPdfMake, getFontStatus };
})(typeof window !== 'undefined' ? window : globalThis);
