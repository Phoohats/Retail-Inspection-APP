'use strict';
// ============================================================
//  pdfShare.js
//  Hand the generated PDF blob to the platform — Web Share API
//  with a real File attachment when supported, otherwise download
//  the file (desktop) or open it in a new tab (older mobile).
//
//  Public API:
//    sharePdfBlob(blob, filename) -> Promise<{ outcome, error? }>
//      outcome: 'shared' | 'downloaded' | 'opened' | 'cancelled' | 'error'
//
//  Strategy:
//    1. navigator.canShare({ files }) === true → navigator.share with file
//       (iOS Safari 16+, Android Chrome — opens native share sheet
//        and accepts the PDF directly into LINE / email / Drive).
//    2. Desktop / older mobile → trigger anchor download.
//    3. If even download blocked (some webviews) → open blob URL in
//       a new tab so the user can long-press → save.
// ============================================================

(function (root) {

  function _canShareFiles(file) {
    try {
      return typeof navigator !== 'undefined'
        && typeof navigator.canShare === 'function'
        && navigator.canShare({ files: [file] });
    } catch (e) {
      return false;
    }
  }

  function _downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'inspection.pdf';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return true;
    } catch (e) {
      console.warn('[pdfShare] download click failed:', e.message);
      return false;
    } finally {
      // Revoke after a short delay so the browser has time to start the download.
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }

  function _openBlobInNewTab(blob) {
    try {
      const url = URL.createObjectURL(blob);
      const win = window.open(url, '_blank');
      if (!win) return false;
      // Don't revoke immediately — the new tab is still loading the URL.
      setTimeout(() => URL.revokeObjectURL(url), 120000);
      return true;
    } catch (e) {
      console.warn('[pdfShare] window.open failed:', e.message);
      return false;
    }
  }

  async function sharePdfBlob(blob, filename) {
    const safeName = filename || 'inspection.pdf';
    const file = (typeof File === 'function')
      ? new File([blob], safeName, { type: 'application/pdf' })
      : null;

    // 1. Native share with file attachment — best UX, works in LINE webview
    //    on iOS 16+ and Android Chrome.
    if (file && _canShareFiles(file)) {
      try {
        await navigator.share({
          files: [file],
          title: 'รายงานการตรวจรับมอบห้อง',
          text: 'Inspection Report'
        });
        return { outcome: 'shared' };
      } catch (e) {
        // AbortError = user dismissed — treat as cancelled, not error.
        if (e && (e.name === 'AbortError' || /cancel/i.test(e.message || ''))) {
          return { outcome: 'cancelled' };
        }
        // Otherwise fall through to download.
        console.warn('[pdfShare] navigator.share failed, falling back:', e.message || e);
      }
    }

    // 2. Anchor download — desktop Chrome/Firefox/Edge + Android.
    if (_downloadBlob(blob, safeName)) {
      return { outcome: 'downloaded' };
    }

    // 3. Last resort — open in a new tab.
    if (_openBlobInNewTab(blob)) {
      return { outcome: 'opened' };
    }

    return { outcome: 'error', error: new Error('All share/download paths failed') };
  }

  root.PdfShare = { sharePdfBlob };
})(typeof window !== 'undefined' ? window : globalThis);
