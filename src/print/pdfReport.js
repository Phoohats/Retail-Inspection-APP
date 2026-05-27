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
//      • opts.imageTimeoutMs:    per-photo fetch timeout (default 8 s)
//      • opts.maxParallelImages: cap concurrent fetches (default 4)
//      • opts.renderTimeoutMs:   pdfmake getBlob hard cap (default 45 s)
//      • opts.onProgress:        callback({stage, ...}) for UI ticks
//
//  Failure modes:
//    • pdfmake load throws — let caller fall back to legacy print()
//    • image fetch fails — placeholder rendered, PDF still generated
//    • pdfmake getBlob throws sync OR never invokes callback — both
//      paths reject within renderTimeoutMs so the UI lock can release
// ============================================================

(function (root) {

  const DEFAULT_RENDER_TIMEOUT_MS = 45000;
  const DEFAULT_BRANDING_TIMEOUT_MS = 2500;

  function _allCloudPhotoUrls(insp) {
    const urls = [];
    const items = (insp && insp.items) || [];
    items.forEach(item => {
      (item.photos || []).forEach(p => {
        const u = p && (p.downloadUrl || p.url);
        if (typeof u === 'string' && /^https?:\/\//i.test(u)) urls.push(u);
      });
    });
    const sigUrls = _collectSignatureValues(insp);
    sigUrls.forEach(s => {
      if (typeof s === 'string' && /^https?:\/\//i.test(s)) urls.push(s);
    });
    return urls;
  }

  function _collectSignatureValues(insp) {
    if (root.InspectionSignatures && typeof root.InspectionSignatures.values === 'function') {
      return root.InspectionSignatures.values(insp);
    }
    const out = [];
    if (!insp) return out;
    const sign = insp.sign || {};
    // Current sign-off shape (nested under sign), plus top-level fallbacks.
    if (sign.ownerSignatureUrl)     out.push(sign.ownerSignatureUrl);
    if (sign.ownerSignatureDataUrl) out.push(sign.ownerSignatureDataUrl);
    if (sign.staffSignatureUrl)     out.push(sign.staffSignatureUrl);
    if (sign.staffSignatureDataUrl) out.push(sign.staffSignatureDataUrl);
    if (Array.isArray(sign.witnesses)) {
      sign.witnesses.forEach(tp => {
        if (!tp) return;
        if (tp.signatureUrl)     out.push(tp.signatureUrl);
        if (tp.signatureDataUrl) out.push(tp.signatureDataUrl);
      });
    }
    if (insp.ownerSignatureUrl)     out.push(insp.ownerSignatureUrl);
    if (insp.ownerSignatureDataUrl) out.push(insp.ownerSignatureDataUrl);
    if (insp.staffSignatureUrl)     out.push(insp.staffSignatureUrl);
    if (insp.staffSignatureDataUrl) out.push(insp.staffSignatureDataUrl);
    // Third-party witnesses (array)
    if (Array.isArray(insp.thirdPartySignatures)) {
      insp.thirdPartySignatures.forEach(tp => {
        if (!tp) return;
        if (tp.signatureUrl)     out.push(tp.signatureUrl);
        if (tp.signatureDataUrl) out.push(tp.signatureDataUrl);
      });
    }
    // Legacy shapes (defensive — older inspections may still have these)
    if (insp.signatures && insp.signatures.owner) out.push(insp.signatures.owner);
    if (insp.signatures && insp.signatures.staff) out.push(insp.signatures.staff);
    if (insp.ownerSignature) out.push(insp.ownerSignature);
    if (insp.staffSignature) out.push(insp.staffSignature);
    return out;
  }

  function _addLocalSignatures(insp, imageMap) {
    // Some sign-offs are saved as base64 dataUrl rather than uploaded to
    // Storage (e.g. when Storage upload failed). Pass those straight
    // through so pdfDocDef can resolve them via imageMap.
    _collectSignatureValues(insp).forEach(s => {
      if (typeof s === 'string' && s.startsWith('data:')) imageMap.set(s, s);
    });
  }


  function _sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  function _readBranding() {
    try { return (root.AnvBranding && typeof root.AnvBranding.read === 'function') ? (root.AnvBranding.read() || {}) : {}; }
    catch (_) { return {}; }
  }

  async function _waitForBrandingReady(timeoutMs) {
    const started = Date.now();
    const limit = Math.max(0, Number(timeoutMs) || DEFAULT_BRANDING_TIMEOUT_MS);
    while (Date.now() - started < limit) {
      const b = _readBranding();
      if (b && (b.logoDataUrl || b.companyNameEn || b.__ready === true)) return b;
      await _sleep(80);
    }
    return _readBranding();
  }

  function _absoluteUrl(url) {
    if (!url || /^data:/i.test(url) || /^https?:\/\//i.test(url)) return url;
    try {
      if (root.location && root.location.href && typeof URL !== 'undefined') return new URL(url, root.location.href).href;
    } catch (_) {}
    return url;
  }

  function _blobToDataUrl(blob, mime) {
    return new Promise((resolve, reject) => {
      if (typeof FileReader === 'undefined') return reject(new Error('FileReader unavailable'));
      const fr = new FileReader();
      fr.onload = () => {
        const raw = String(fr.result || '');
        const commaIdx = raw.indexOf(',');
        if (commaIdx < 0) return reject(new Error('invalid FileReader result'));
        resolve('data:' + (mime || blob.type || 'image/jpeg') + ';base64,' + raw.slice(commaIdx + 1).split(';base64,').pop());
      };
      fr.onerror = () => reject(fr.error || new Error('FileReader failed'));
      fr.readAsDataURL(blob);
    });
  }

  async function _resolveLogoDataUrl(logoUrl, timeoutMs) {
    if (!logoUrl || /^data:/i.test(logoUrl)) return logoUrl || '';
    if (typeof fetch !== 'function') return logoUrl;
    const url = _absoluteUrl(logoUrl);
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(() => { if (controller) controller.abort(); }, Math.max(800, Number(timeoutMs) || 2500));
    try {
      const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (!res || !res.ok) throw new Error('logo HTTP ' + (res && res.status));
      const type = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
      if (/svg/i.test(type) || /\.svg(\?|$)/i.test(url)) {
        const svg = await res.text();
        return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
      }
      const blob = await res.blob();
      return await _blobToDataUrl(blob, blob.type || type || 'image/png');
    } catch (e) {
      console.warn('[pdfReport] logo fetch fallback:', (e && e.message) || e);
      return logoUrl;
    } finally {
      clearTimeout(timer);
    }
  }

  async function _resolveBrandingForPdf(opts) {
    const base = opts.branding || await _waitForBrandingReady(opts.brandingTimeoutMs);
    const brand = Object.assign({}, base || {});
    brand.logoDataUrl = await _resolveLogoDataUrl(brand.logoDataUrl, opts.brandingTimeoutMs || DEFAULT_BRANDING_TIMEOUT_MS);
    return brand;
  }

  function _publicInspectionUrl(insp) {
    if (!insp || !insp.id || !root.location || !root.location.origin) return '';
    const ts = insp.submittedAt || insp.lockedAt || insp.updatedAt || '';
    return root.location.origin + '/inspect.html?inspectionId=' + encodeURIComponent(insp.id)
      + '&public=1&ts=' + encodeURIComponent(String(ts));
  }
  // Picks a font family that pdfmake actually has registered. Without this,
  // a docDef using `font: 'Sarabun'` after a Sarabun fetch failure throws
  // "Font 'Sarabun' in style 'bold' is not defined" deep inside pdfmake —
  // and the throw is async (in PDFKit's font-encoding path) which leaves
  // the UI lock stuck on. Always derive the font name from the live status.
  function _pickFontFamily() {
    const status = (root.PdfFonts && root.PdfFonts.getFontStatus)
      ? root.PdfFonts.getFontStatus()
      : undefined;
    if (typeof status === 'string' && status.indexOf('sarabun') === 0) return 'Sarabun';
    return 'Roboto';
  }

  // Wraps pdfmake's getBlob in a promise + hard timeout. pdfmake on iOS
  // occasionally never calls the callback when the doc-def references a
  // missing font — without this guard the outer printOrShare() finally
  // would never run.
  function _renderToBlob(pdfMake, docDef, timeoutMs) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error('pdfmake getBlob timed out after ' + timeoutMs + ' ms'));
      }, timeoutMs);
      let pdfDocGen;
      try {
        pdfDocGen = pdfMake.createPdf(docDef);
      } catch (e) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        return reject(e);
      }
      try {
        pdfDocGen.getBlob((blob) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (blob && blob.size > 0) resolve(blob);
          else reject(new Error('pdfmake produced empty blob'));
        });
      } catch (e) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(e);
      }
    });
  }

  async function generateInspectionPdfBlob(inspection, unit, opts = {}) {
    if (!inspection) throw new Error('inspection is required');
    if (!root.PdfFonts || !root.PdfImages || !root.PdfDocDef) {
      throw new Error('print modules not loaded — check script tags order');
    }
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const renderTimeoutMs = opts.renderTimeoutMs || DEFAULT_RENDER_TIMEOUT_MS;

    onProgress({ stage: 'load-pdfmake' });
    const pdfMake = await root.PdfFonts.loadPdfMake();

    onProgress({ stage: 'load-branding' });
    const branding = await _resolveBrandingForPdf(opts);

    onProgress({ stage: 'fetch-images' });
    const cloudUrls = _allCloudPhotoUrls(inspection);
    const imageMap = await root.PdfImages.fetchImagesAsDataUrls(cloudUrls, {
      timeoutMs: opts.imageTimeoutMs || 8000,
      maxParallel: opts.maxParallelImages || 4,
      maxImageDimension: opts.maxImageDimension || 1280,
      jpegQuality: opts.jpegQuality || 0.72
    });
    _addLocalSignatures(inspection, imageMap);

    // Snapshot the per-image log into a separate slot BEFORE diagnose() can
    // overwrite the live one. UI/QA reads __lastPdfFetchLog for the most
    // recent full PDF run regardless of subsequent single-image probes.
    if (typeof window !== 'undefined' && window.__pdfFetchLog) {
      window.__lastPdfFetchLog = window.__pdfFetchLog.slice();
    }

    const fetched = Array.from(imageMap.values()).filter(Boolean).length;
    const failed = cloudUrls.length - fetched;
    onProgress({
      stage: 'fetch-images-done',
      fetched, failed, total: cloudUrls.length,
      log: (typeof window !== 'undefined') ? window.__lastPdfFetchLog : null
    });

    // Resolve the actual registered font BEFORE building the doc-def.
    // If Sarabun failed to load, we MUST switch to Roboto here or pdfmake
    // will throw "Font 'Sarabun' in style 'bold' is not defined" deep in
    // its font-encoding path.
    const fontFamily = _pickFontFamily();
    onProgress({ stage: 'build-doc', fontFamily: fontFamily });
    const publicUrl = opts.publicUrl || opts.qrUrl || _publicInspectionUrl(inspection);
    // 2026-05-28 — Free-tier watermark. Read subscription state from the
    // global billing module if available; explicit opts.watermark override
    // wins (used by tests + admin-preview). Defaults to no watermark when
    // billing hasn't initialised so paid users never see it by accident.
    const watermark = (typeof opts.watermark === 'boolean')
      ? opts.watermark
      : (typeof window !== 'undefined' && window.__anvBilling && window.__anvBilling.isFree());
    const docDef = root.PdfDocDef.buildDocDefinition(inspection, unit, imageMap, {
      fontFamily: fontFamily,
      branding: branding,
      publicUrl: publicUrl,
      watermark: watermark
    });

    onProgress({ stage: 'render-pdf' });
    const blob = await _renderToBlob(pdfMake, docDef, renderTimeoutMs);

    onProgress({ stage: 'done', sizeBytes: blob.size, fontFamily: fontFamily });
    return blob;
  }

  function suggestedPdfFilename(inspection, unit) {
    const u = unit || {};
    const insp = inspection || {};
    const unitNo = String(u.unitNumber || u.unitName || 'unit').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
    const date = (insp.inspectedAt || new Date().toISOString().slice(0, 10)).slice(0, 10);
    return 'inspection_' + unitNo + '_' + date + '.pdf';
  }

  // Diagnostic helper. Probes ONE photo URL through the full image-fetch
  // pipeline and returns a multi-line summary. Writes its own log to
  // window.__pdfDiagnoseLog instead of clobbering the main __pdfFetchLog
  // (which is itself snapshotted to __lastPdfFetchLog above).
  async function diagnose(inspection) {
    if (!inspection) return 'no inspection in scope';
    if (!root.PdfImages) return 'PdfImages module not loaded';
    const urls = _allCloudPhotoUrls(inspection);
    if (!urls.length) return 'no cloud photo URLs found in this inspection';
    const sampleUrl = urls[0];
    // Stash the current main log so the probe call can't lose it.
    const beforeMain = (typeof window !== 'undefined') ? window.__pdfFetchLog : null;
    const map = await root.PdfImages.fetchImagesAsDataUrls([sampleUrl], { timeoutMs: 8000 });
    if (typeof window !== 'undefined') {
      // Move the probe log into its own slot, then restore the main log.
      window.__pdfDiagnoseLog = window.__pdfFetchLog ? window.__pdfFetchLog.slice() : [];
      if (beforeMain) window.__pdfFetchLog = beforeMain;
    }
    const probeLog = (typeof window !== 'undefined') ? (window.__pdfDiagnoseLog || []) : [];
    const lastFull = (typeof window !== 'undefined') ? (window.__lastPdfFetchLog || []) : [];
    const entry = probeLog[0] || {};
    const result = map.get(sampleUrl);
    const lastFullOk = lastFull.filter(x => x && x.ok).length;
    const lastFullTotal = lastFull.length;
    // Surface bucket + origin so the user can compare against
    // storage.cors.json without leaving the alert.
    const origin = (typeof window !== 'undefined' && window.location)
      ? window.location.origin : 'unknown';
    const bucket = _extractBucketFromUrl(sampleUrl);
    return [
      'PDF DIAGNOSE',
      '─────────────────',
      'Origin: ' + origin,
      'Storage bucket: ' + bucket,
      'Total cloud URLs in inspection: ' + urls.length,
      'Last full PDF run: ' + lastFullOk + '/' + lastFullTotal + ' images succeeded',
      '',
      'This probe (single image)',
      'URL: ' + sampleUrl.slice(0, 96) + (sampleUrl.length > 96 ? '...' : ''),
      'Result: ' + (result ? 'OK (' + (result.length / 1024).toFixed(1) + ' KB dataUrl)' : 'FAILED'),
      'Source: ' + (entry.source || 'n/a'),
      'HTTP: ' + (entry.status || 'n/a'),
      'Content-Type: ' + (entry.contentType || 'n/a'),
      'Error: ' + (entry.error || '(none)'),
      '',
      'Font status: ' + (root.PdfFonts && root.PdfFonts.getFontStatus ? root.PdfFonts.getFontStatus() : 'unknown'),
      '',
      _suggestNextStep(entry, bucket)
    ].join('\n');
  }

  // Extract gs:// bucket name from a Firebase Storage download URL like
  //   https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<path>?...
  function _extractBucketFromUrl(url) {
    if (typeof url !== 'string') return 'unknown';
    const m = url.match(/\/v0\/b\/([^\/]+)\//);
    return m ? m[1] : 'unknown';
  }

  function _suggestNextStep(entry, bucket) {
    if (!entry) return '';
    const err = String(entry.error || '');
    const b = bucket || '<bucket>';
    if (entry.ok) return 'PDF embed should work. If images still missing, check pdfmake font/render error.';
    if (/Load failed|Failed to fetch/i.test(err) && /img:/i.test(err)) {
      return 'Both fetch + <img> path failed. Firebase Storage CORS missing for this origin.\n' +
             'Operator: open Cloud Shell from console.cloud.google.com and run:\n' +
             '  gcloud storage buckets update gs://' + b + ' \\\n' +
             '    --cors-file=storage.cors.json\n' +
             'See docs/STORAGE_CORS_SETUP.md for details.';
    }
    if (/HTTP 403/i.test(err)) {
      return 'Storage rules denied read. Check storage.rules deployment.';
    }
    if (/HTTP 404/i.test(err)) {
      return 'File missing or token revoked. Photo may have been deleted from bucket.';
    }
    if (/timeout/i.test(err)) {
      return 'Network too slow. Try Wi-Fi or fewer photos.';
    }
    return 'Unknown failure mode. Check window.__lastPdfFetchLog for details.';
  }

  root.PdfReport = { generateInspectionPdfBlob, suggestedPdfFilename, diagnose };
})(typeof window !== 'undefined' ? window : globalThis);
