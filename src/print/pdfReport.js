'use strict';
// ============================================================
//  pdfReport.js
//  High-level orchestrator that turns an inspection + unit into
//  a downloadable PDF blob:
//    1. Lazy-load pdfmake (PdfFonts.loadPdfMake)
//    2. Pre-fetch cloud photos as base64 (PdfImages.fetchImagesAsDataUrls)
//    3. Build doc-definition (PdfDocDef.buildDocDefinition)
//    4. pdfmake.createPdf().getBlob()
//
//  Public API:
//    generateInspectionPdfBlob(inspection, unit, opts) -> Promise<Blob>
//      • opts.imageTimeoutMs:   per-photo fetch timeout (default 8 s)
//      • opts.maxParallelImages: cap concurrent fetches (default 4)
//      • opts.onProgress:       callback({stage, ...}) for UI ticks
//
//  Failure modes:
//    • pdfmake load throws — let caller fall back to legacy print()
//    • image fetch fails — placeholder rendered, PDF still generated
//    • pdfmake getBlob throws — caller surfaces error
// ============================================================

(function (root) {

  function _allCloudPhotoUrls(insp) {
    const urls = [];
    const items = (insp && insp.items) || [];
    items.forEach(item => {
      (item.photos || []).forEach(p => {
        const u = p && (p.downloadUrl || p.url);
        if (typeof u === 'string' && /^https?:\/\//i.test(u)) urls.push(u);
      });
    });
    // Signatures (cloud-stored ones)
    const sigOwner = (insp.signatures && insp.signatures.owner) || insp.ownerSignature || '';
    const sigStaff = (insp.signatures && insp.signatures.staff) || insp.staffSignature || '';
    [sigOwner, sigStaff].forEach(s => {
      if (typeof s === 'string' && /^https?:\/\//i.test(s)) urls.push(s);
    });
    return urls;
  }

  function _addLocalSignatures(insp, imageMap) {
    // Signature data: URLs are sometimes saved as base64 dataUrl in the
    // inspection (sigSignatureDataUrl). Pass them straight through so
    // pdfDocDef can resolve them via imageMap.
    const sigOwner = (insp.signatures && insp.signatures.owner) || insp.ownerSignature || '';
    const sigStaff = (insp.signatures && insp.signatures.staff) || insp.staffSignature || '';
    [sigOwner, sigStaff].forEach(s => {
      if (typeof s === 'string' && s.startsWith('data:')) imageMap.set(s, s);
    });
  }

  async function generateInspectionPdfBlob(inspection, unit, opts = {}) {
    if (!inspection) throw new Error('inspection is required');
    if (!root.PdfFonts || !root.PdfImages || !root.PdfDocDef) {
      throw new Error('print modules not loaded — check script tags order');
    }
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};

    onProgress({ stage: 'load-pdfmake' });
    const pdfMake = await root.PdfFonts.loadPdfMake();

    onProgress({ stage: 'fetch-images' });
    const cloudUrls = _allCloudPhotoUrls(inspection);
    const imageMap = await root.PdfImages.fetchImagesAsDataUrls(cloudUrls, {
      timeoutMs: opts.imageTimeoutMs || 8000,
      maxParallel: opts.maxParallelImages || 4
    });
    _addLocalSignatures(inspection, imageMap);

    const fetched = Array.from(imageMap.values()).filter(Boolean).length;
    const failed = cloudUrls.length - fetched;
    onProgress({
      stage: 'fetch-images-done',
      fetched, failed, total: cloudUrls.length,
      // Pass-through the per-image log for UI diagnostics (window.__pdfFetchLog)
      log: (typeof window !== 'undefined') ? window.__pdfFetchLog : null
    });

    onProgress({ stage: 'build-doc' });
    const docDef = root.PdfDocDef.buildDocDefinition(inspection, unit, imageMap, {});

    onProgress({ stage: 'render-pdf' });
    const blob = await new Promise((resolve, reject) => {
      try {
        const pdfDocGen = pdfMake.createPdf(docDef);
        pdfDocGen.getBlob((b) => {
          if (b) resolve(b);
          else reject(new Error('pdfmake produced empty blob'));
        });
      } catch (e) {
        reject(e);
      }
    });

    onProgress({ stage: 'done', sizeBytes: blob.size });
    return blob;
  }

  function suggestedPdfFilename(inspection, unit) {
    const u = unit || {};
    const insp = inspection || {};
    const unitNo = String(u.unitNumber || u.unitName || 'unit').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
    const date = (insp.inspectedAt || new Date().toISOString().slice(0, 10)).slice(0, 10);
    return 'inspection_' + unitNo + '_' + date + '.pdf';
  }

  // Diagnostic helper exposed to window — call via DevTools Console OR
  // bind to a UI button to debug "images failed to load" issues without
  // leaving the in-app browser. Returns a human-readable summary.
  async function diagnose(inspection) {
    if (!inspection) return 'no inspection in scope';
    if (!root.PdfImages) return 'PdfImages module not loaded';
    const urls = _allCloudPhotoUrls(inspection);
    if (!urls.length) return 'no cloud photo URLs found in this inspection';
    const sampleUrl = urls[0];
    const map = await root.PdfImages.fetchImagesAsDataUrls([sampleUrl], { timeoutMs: 8000 });
    const log = (typeof window !== 'undefined') ? (window.__pdfFetchLog || []) : [];
    const entry = log[0] || {};
    const result = map.get(sampleUrl);
    return [
      'PDF DIAGNOSE',
      '─────────────────',
      'Total cloud URLs in inspection: ' + urls.length,
      'Probe URL: ' + sampleUrl.slice(0, 96) + (sampleUrl.length > 96 ? '...' : ''),
      'Fetch result: ' + (result ? 'OK (' + (result.length / 1024).toFixed(1) + ' KB dataUrl)' : 'FAILED'),
      'Source: ' + (entry.source || 'n/a'),
      'HTTP: ' + (entry.status || 'n/a'),
      'Content-Type: ' + (entry.contentType || 'n/a'),
      'Error: ' + (entry.error || '(none)'),
      'Font status: ' + (root.PdfFonts && root.PdfFonts.getFontStatus ? root.PdfFonts.getFontStatus() : 'unknown')
    ].join('\n');
  }

  root.PdfReport = { generateInspectionPdfBlob, suggestedPdfFilename, diagnose };
})(typeof window !== 'undefined' ? window : globalThis);
