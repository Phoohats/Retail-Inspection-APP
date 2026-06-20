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
      // 2A — sub-defect point (instance) photos must also reach the PDF imageMap
      // so per-instance rows render their own evidence (was item-level only).
      (item.instances || []).filter(x => x && !x.deletedAt).forEach(inst => {
        (inst.photos || []).forEach(p => {
          const u = p && (p.downloadUrl || p.url);
          if (typeof u === 'string' && /^https?:\/\//i.test(u)) urls.push(u);
        });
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

  // ──────────────────────────────────────────────────────────────────
  // 2026-05-29 — Public QR target.
  //
  // Strategy change: the QR baked into the customer-facing PDF used to
  // point at /inspect.html?public=1, but inspect.html never implemented
  // the public-mode UI — anyone scanning the QR landed on a sign-in
  // wall (false advertising on the landing page).
  //
  // New strategy: QR points DIRECTLY to the PDF itself, hosted on a
  // public-read Firebase Storage path. The customer scans → mobile
  // browser opens the PDF natively → trust signal preserved, zero new
  // UI to build, works offline once downloaded.
  //
  // The Storage path is deterministic so the URL can be baked into the
  // PDF BEFORE the upload completes (chicken-and-egg solved):
  //   reports/{orgId}/{inspectionId}/report-r{round}.pdf
  //
  // Token-less alt=media URL works because storage.rules grants public
  // read on this path when the inspection's publicViewer flag is true.
  // ──────────────────────────────────────────────────────────────────
  function _storageBucket() {
    try {
      if (typeof firebase !== 'undefined' && firebase.app && firebase.app().options) {
        const b = firebase.app().options.storageBucket || '';
        if (b) return b;
      }
    } catch (_) {}
    return '';
  }

  function _publicPdfPath(insp) {
    if (!insp || !insp.id) return '';
    const orgId = insp.organizationId || '';
    const round = Number(insp.round) || 1;
    if (!orgId || !/^org_[a-z0-9_-]{2,32}$/.test(orgId)) return '';
    // P2 #2 (2026-06-20) — use the unguessable capability token as the path
    // segment when present; fall back to insp.id for pre-token (legacy) reports so
    // their already-issued QR codes keep resolving.
    return 'reports/' + orgId + '/' + (insp.reportToken || insp.id) + '/report-r' + round + '.pdf';
  }

  function _publicPdfUrl(insp) {
    const path = _publicPdfPath(insp);
    const bucket = _storageBucket();
    if (!path || !bucket) return '';
    // Only emit the QR URL when the inspection is in a public-shareable
    // state. Drafts must NOT carry a QR that points to a 404 — a poor
    // first impression if a draft PDF accidentally reaches a customer.
    const status = insp && insp.workflowStatus;
    if (status !== 'submitted' && status !== 'signed') return '';
    return 'https://firebasestorage.googleapis.com/v0/b/' + bucket
      + '/o/' + encodeURIComponent(path) + '?alt=media';
  }

  // Legacy public URL kept only for the pre-Storage fallback path
  // (paid-only sign-off where org or bucket happens to be missing).
  function _publicInspectionUrl(insp) {
    return _publicPdfUrl(insp);
  }

  // Upload the rendered PDF blob to the public-read Storage path so the
  // QR baked into the PDF resolves when the customer scans it. Bounded
  // by an outer timeout — if Storage is slow we still hand the local
  // blob back to the caller (download/share works regardless).
  async function _uploadPublicPdf(blob, insp, onProgress) {
    const path = _publicPdfPath(insp);
    if (!path) return { uploaded: false, reason: 'no-public-path' };
    if (typeof firebase === 'undefined' || !firebase.storage) {
      return { uploaded: false, reason: 'storage-unavailable' };
    }
    // Only upload when the inspection has actually reached a publishable
    // state — drafts must not be public.
    // 2026-05-29 — Gate ONLY on workflowStatus. The earlier
    // `if (!insp.publicViewer) return` check caused a 404 bug: signed
    // inspections whose publicViewer field was never persisted (older
    // docs, or sign-off paths that didn't set it) skipped the upload
    // entirely, yet _publicPdfUrl still emitted the QR (it keys off
    // workflowStatus) → QR pointed at a non-existent file. workflowStatus
    // is the single, reliably-written source of truth for "is final".
    const allowed = insp && (insp.workflowStatus === 'submitted' || insp.workflowStatus === 'signed');
    if (!allowed) return { uploaded: false, reason: 'draft-not-public' };

    try {
      onProgress({ stage: 'upload-public-pdf' });
      const ref = firebase.storage().ref(path);
      const uploadPromise = ref.put(blob, {
        contentType: 'application/pdf',
        // No download token needed — storage.rules grants public read on
        // this path by filename pattern (read can't use firestore.get;
        // it fails for unauthenticated callers). customMetadata aids audit.
        customMetadata: {
          inspectionId: insp.id || '',
          round: String(insp.round || 1),
          uploadedAt: new Date().toISOString()
        }
      });
      // Bounded await — iOS LINE WebView has been observed to hang on
      // Firebase Storage uploads. Cap at 12 s; if it hasn't completed
      // by then, let the upload finish in the background so the QR
      // works on a subsequent scan, and surface the slow path to the
      // caller via onProgress.
      const result = await Promise.race([
        uploadPromise.then(snap => ({ ok: true, snap })),
        new Promise(resolve => setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 12000))
      ]);
      if (result.ok) {
        onProgress({ stage: 'upload-public-pdf-done', sizeBytes: blob.size });
        return { uploaded: true };
      }
      // Background continuation — don't lose the upload.
      uploadPromise.catch(e => console.warn('[pdfReport] background upload failed:', e && e.message));
      onProgress({ stage: 'upload-public-pdf-deferred' });
      return { uploaded: false, reason: 'timeout-deferred' };
    } catch (e) {
      console.warn('[pdfReport] public PDF upload error:', (e && e.message) || e);
      onProgress({ stage: 'upload-public-pdf-failed', error: (e && e.message) || String(e) });
      return { uploaded: false, reason: 'error', error: (e && e.message) || String(e) };
    }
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

    // Phase 3d (B3) — bake the unit plan + each defect's pin into a per-item
    // data URL for the PDF "ตำแหน่ง" cell. The plan loads once (compositePlanPin
    // reuses the same 2-layer photo loader, so the CORS/taint path is handled);
    // pins come from getPlanPins(unit.id). Non-fatal — on any failure the report
    // simply renders without the location thumbnails.
    const planPinMap = {};
    try {
      const unitId = unit && (unit.id || unit.unitId);
      // Phase 3d — multi-floor: each pin sits on its own floor plan (pin.floorId).
      // Prefer planFloors[]; fall back to a legacy single planImage as floors[0].
      let floors = (unit && Array.isArray(unit.planFloors)) ? unit.planFloors : [];
      if (!floors.length && unit && unit.planImage && unit.planImage.downloadUrl) {
        floors = [{ floorId: 'f_legacy', label: 'ชั้น 1', downloadUrl: unit.planImage.downloadUrl }];
      }
      if (floors.length && unitId && typeof getPlanPins === 'function') {
        const byFloor = {};
        floors.forEach(function (f) { byFloor[f.floorId] = f; });
        const pins = await getPlanPins(unitId);
        for (const pin of (pins || [])) {
          if (!pin || !pin.itemId) continue;
          // Legacy pin (no floorId) → first floor; a SET-yet-unmatched floorId
          // means that floor was deleted → skip (never bake onto the wrong floor).
          const fl = pin.floorId ? byFloor[pin.floorId] : floors[0];
          if (!fl || !fl.downloadUrl) continue;
          const baked = await root.PdfImages.compositePlanPin(fl.downloadUrl, pin, {
            timeoutMs: opts.imageTimeoutMs || 8000,
            // The location cell renders at ~120pt — a 360px bake is ample and
            // avoids embedding N full-res (~1280px) plan copies (PDF bloat).
            maxImageDimension: 360,
            jpegQuality: opts.jpegQuality || 0.72
          });
          // 2A — key by itemId|instId so item-level AND each sub-defect point
          // (instance) resolve to their own baked thumbnail in their own row.
          if (baked) planPinMap[String(pin.itemId) + '|' + String(pin.instId || '')] = { img: baked, label: fl.label || '' };
        }
      }
    } catch (e) { console.warn('[pdfReport] plan-pin composite skipped:', e && e.message); }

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
      watermark: watermark,
      planPinMap: planPinMap,
      // 2A — the ตำแหน่ง column appears only when this inspection uses plans.
      planEnabled: !!(inspection && inspection.planPinEnabled)
    });

    onProgress({ stage: 'render-pdf' });
    const blob = await _renderToBlob(pdfMake, docDef, renderTimeoutMs);

    // 2026-05-29 — Upload the rendered PDF to the public-read Storage
    // path so the QR baked into the PDF resolves when scanned. Caller
    // can disable via opts.skipPublicUpload (used by tests + admin-only
    // preview prints where no public exposure is desired).
    if (!opts.skipPublicUpload) {
      await _uploadPublicPdf(blob, inspection, onProgress);
    }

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
