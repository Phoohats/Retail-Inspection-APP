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
  // Same-origin TTFs (bundled in repo) — primary source so a jsdelivr
  // outage or LINE WebView CDN block cannot leave us with no Thai font.
  // CDN URLs kept as Layer 2 fallback in case the static asset routing
  // ever breaks. Earlier path (`/fonts/Sarabun/ttf/`) was wrong — the
  // actual cadsondemak repo lays out files directly under `/fonts/`.
  const SARABUN_REGULAR_LOCAL = 'assets/fonts/Sarabun-Regular.ttf';
  const SARABUN_BOLD_LOCAL    = 'assets/fonts/Sarabun-Bold.ttf';
  const SARABUN_REGULAR_CDN   = 'https://cdn.jsdelivr.net/gh/cadsondemak/Sarabun@master/fonts/Sarabun-Regular.ttf';
  const SARABUN_BOLD_CDN      = 'https://cdn.jsdelivr.net/gh/cadsondemak/Sarabun@master/fonts/Sarabun-Bold.ttf';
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

  // TTF/OTF magic-number guard. Firebase Hosting's catch-all SPA rewrite
  // returns index.html (HTTP 200, text/html, ~24 KB) for any path it
  // doesn't recognise — including a missed/typoed font path. Without
  // these checks, we'd register HTML bytes as 'Sarabun-Regular.ttf' in
  // pdfMake.vfs, then pdfmake throws deep in PDFKit on render and the
  // UI lock can hang. Validate explicitly:
  //   1. Reject HTML content-type up front.
  //   2. Reject if size is implausibly small.
  //   3. Reject if leading bytes aren't a real font signature.
  //      TTF  = 0x00010000          (TrueType)
  //      OTF  = 0x4F54544F ("OTTO") (PostScript-flavoured OpenType)
  //      TTC  = 0x74746366 ("ttcf") (font collection — not used here)
  // Only valid TTF/OTF passes through. SPA-shell HTML, JSON 404 bodies,
  // and any other unexpected response throws and the caller falls
  // through to the next URL in the chain.
  function _isValidFontMagic(buf) {
    if (!buf || buf.byteLength < 4) return false;
    const v = new DataView(buf);
    const magic = v.getUint32(0, false);
    return magic === 0x00010000   // TTF
        || magic === 0x4F54544F   // OTF "OTTO"
        || magic === 0x74727565;  // older Mac TrueType "true"
  }

  async function _fetchTtfAsBase64(url) {
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(() => { if (controller) controller.abort(); }, FONT_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, controller ? { signal: controller.signal } : {});
      if (!res.ok) throw new Error('font HTTP ' + res.status);
      // Refuse HTML masquerading as a font (the SPA-rewrite trap).
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.startsWith('text/') || ct.indexOf('html') !== -1) {
        throw new Error('font fetch returned non-binary content-type: ' + ct);
      }
      const buf = await res.arrayBuffer();
      if (!buf || buf.byteLength < 1024) {
        throw new Error('font payload too small (' + (buf ? buf.byteLength : 0) + ' bytes)');
      }
      if (!_isValidFontMagic(buf)) {
        const v = new DataView(buf);
        const magic = v.getUint32(0, false).toString(16);
        throw new Error('not a TTF/OTF (magic=0x' + magic + ', size=' + buf.byteLength + ')');
      }
      return _arrayBufferToBase64(buf);
    } finally {
      clearTimeout(timer);
    }
  }

  // Try same-origin bundled TTF first; fall back to jsdelivr CDN if the
  // static asset isn't there (e.g. local dev without `assets/fonts/`).
  async function _fetchSarabunPair() {
    try {
      const [reg, bold] = await Promise.all([
        _fetchTtfAsBase64(SARABUN_REGULAR_LOCAL),
        _fetchTtfAsBase64(SARABUN_BOLD_LOCAL)
      ]);
      console.info('[pdfFonts] Sarabun loaded from same-origin assets.');
      return { reg, bold, source: 'local' };
    } catch (e1) {
      console.warn('[pdfFonts] same-origin Sarabun unavailable, trying CDN:', e1.message);
      const [reg, bold] = await Promise.all([
        _fetchTtfAsBase64(SARABUN_REGULAR_CDN),
        _fetchTtfAsBase64(SARABUN_BOLD_CDN)
      ]);
      console.info('[pdfFonts] Sarabun loaded from jsdelivr CDN.');
      return { reg, bold, source: 'cdn' };
    }
  }

  async function _registerSarabun(pdfMake) {
    try {
      const { reg, bold, source } = await _fetchSarabunPair();
      pdfMake.vfs = pdfMake.vfs || {};
      pdfMake.vfs['Sarabun-Regular.ttf'] = reg;
      pdfMake.vfs['Sarabun-Bold.ttf'] = bold;
      // Register BOTH Sarabun and Roboto — pdfDocDef may select either
      // depending on font status, and Roboto is needed by vfs_fonts.js
      // metadata anyway. Belt-and-suspenders: pdfmake throws if any
      // referenced font name is missing from this map.
      pdfMake.fonts = {
        Sarabun: {
          normal: 'Sarabun-Regular.ttf',
          bold: 'Sarabun-Bold.ttf',
          italics: 'Sarabun-Regular.ttf',
          bolditalics: 'Sarabun-Bold.ttf'
        },
        Roboto: {
          normal: 'Roboto-Regular.ttf',
          bold: 'Roboto-Medium.ttf',
          italics: 'Roboto-Italic.ttf',
          bolditalics: 'Roboto-MediumItalic.ttf'
        }
      };
      if (typeof window !== 'undefined') window.__pdfFontStatus = 'sarabun-' + source;
      console.info('[pdfFonts] Sarabun + Roboto registered. Default = Sarabun.');
      return true;
    } catch (e) {
      // Graceful fallback — register ONLY Roboto so pdfmake doesn't throw
      // when a docDef references Sarabun. Caller must consult
      // getFontStatus() === 'roboto-fallback' and pass fontFamily:'Roboto'
      // to the doc-definition builder.
      console.warn('[pdfFonts] Sarabun fetch failed (both local + CDN). Falling back to Roboto. Thai glyphs will be missing:', e && e.message);
      pdfMake.fonts = {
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
