// Legacy browser print fallback module for inspect.html. Kept as a classic script so inline onclick handlers can call printOrShare().
// Dependencies are resolved at click time from inspect.html globals: inspection, currentUnit, CHECKLIST_TEMPLATE, collectMeta, photoSrc, escapeHtml, isLocked, showToast.

// Single in-flight guard for window.print(). iOS Safari shows "This website
// has been blocked from automatically printing" when print() is called more
// than once in a short window — exactly what happens when an impatient user
// double/triple taps the Print button. The lock + visual disable prevents
// stacking calls; the second tap inside the window opens the browser modal
// instead, which gives the user a real path forward.
var _printInFlight = false;
var _printLastTapAt = 0;
var _offeredBrowserFallback = false;

// Reliable iOS-in-app detection: real iOS Safari sets BOTH `Safari/` AND
// `Version/` in its UA. WKWebView-hosted apps (LINE, FB, IG, Messenger,
// Telegram, X, TikTok, WeChat — all of them) drop `Safari/` and most drop
// `Version/`. So `iOS && !(Safari && Version)` catches in-app webviews
// without needing to enumerate every app's UA token.
function _detectIOSInApp() {
  var ua = navigator.userAgent || '';
  var isIOS = /iPhone|iPad|iPod/i.test(ua);
  if (!isIOS) return { isIOS: false, isInApp: false };
  var hasSafari = /Safari\//.test(ua);
  var hasVersion = /Version\/[\d.]+/.test(ua);
  var realSafari = hasSafari && hasVersion;
  return { isIOS: true, isInApp: !realSafari, ua: ua };
}

// ── Print / Share (real PDF via pdfmake) ─────────────────────────────────
// The thin orchestrator. Heavy lifting lives in the src/print/ modules:
//   PdfReport.generateInspectionPdfBlob  → builds the Blob
//   PdfShare.sharePdfBlob                → Web Share / download / open
// Legacy buildPrintDoc()+window.print() stays in this file ONLY as the
// emergency fallback if pdfmake itself fails to load.
async function printOrShare() {
  // P1 readiness guard — Print button stays clickable in DOM before
  // init() finishes loading the inspection. Without this, collectMeta()
  // throws "Cannot set properties of null (setting 'handoverStage')".
  if (!inspection || !currentUnit) {
    showToast('ยังโหลดข้อมูลไม่เสร็จ — รอสักครู่แล้วลองใหม่', 'default');
    return;
  }

  // Optional pre-print sync warning (cloud-only photos that haven't synced
  // will appear as 'upload pending' in the PDF; IndexedDB embed is Phase 2).
  var pendingCount = _countPendingPhotos();
  if (pendingCount > 0) {
    var ok = confirm(
      'ยังมี ' + pendingCount + ' ภาพที่ยังอัปโหลดไม่เสร็จ\n' +
      'PDF จะแสดง "upload pending" แทนภาพเหล่านั้น\n\n' +
      'กด OK เพื่อสร้าง PDF ตอนนี้ หรือ Cancel เพื่อรอ Retry sync ก่อน'
    );
    if (!ok) return;
  }

  // Re-entry guard — same lock used by the legacy print path so a second
  // tap during PDF generation does nothing.
  if (_printInFlight) {
    showToast('กำลังสร้าง PDF — รอสักครู่', 'default');
    return;
  }
  _printInFlight = true;
  _setPrintButtonsBusy(true);
  showToast('กำลังสร้าง PDF...', 'default');

  try {
    // PdfReport handles: lazy-load pdfmake → fetch images → build doc → blob.
    // Outer race-with-timeout: even if generateInspectionPdfBlob's own
    // internal renderTimeout fails to fire (e.g. a thrown sync error
    // doesn't reject the promise the way we expect), this 60-second
    // sentinel guarantees the finally block runs and the UI lock releases.
    var pdfPromise = PdfReport.generateInspectionPdfBlob(inspection, currentUnit, {
      imageTimeoutMs: 8000,
      maxParallelImages: 4,
      renderTimeoutMs: 45000,
      onProgress: function (ev) {
        if (ev.stage === 'fetch-images-done' && ev.total > 0) {
          if (ev.fetched === 0) {
            // ALL images failed — be explicit. PDF will show
            // "image unavailable" placeholders (cloud-fetch-failed),
            // NOT "upload pending" (which means truly no cloud URL).
            // Almost always Firebase Storage bucket CORS is missing.
            var firstFail0 = (ev.log || []).find(function (x) { return !x.ok; });
            var why0 = firstFail0 ? (' [' + (firstFail0.error || ('HTTP ' + firstFail0.status)) + ']') : '';
            showToast('ภาพในรายงาน ' + ev.total + ' ภาพโหลดไม่ได้' + why0 +
                      ' — PDF จะใช้ "image unavailable" แทน. ต้องตั้งค่า CORS ของ Firebase Storage Bucket', 'error');
          } else if (ev.failed > 0) {
            var firstFail = (ev.log || []).find(function (x) { return !x.ok; });
            var why = firstFail ? (' (' + (firstFail.error || ('HTTP ' + firstFail.status)) + ')') : '';
            showToast('โหลดภาพ ' + ev.fetched + '/' + ev.total +
                      ' — ' + ev.failed + ' ภาพล้มเหลว' + why, 'error');
          } else {
            var imgRecovered = (ev.log || []).filter(function (x) { return x.source === 'img-canvas'; }).length;
            var msg = 'โหลดภาพแล้ว ' + ev.fetched + '/' + ev.total + ' ภาพ';
            if (imgRecovered > 0) msg += ' (' + imgRecovered + ' ผ่าน img fallback)';
            showToast(msg, 'default');
          }
        } else if (ev.stage === 'build-doc' && ev.fontFamily === 'Roboto') {
          // Sarabun load failed → Thai will render as boxes. Tell user.
          showToast('โหลดฟอนต์ Sarabun ไม่ได้ — PDF อาจแสดงภาษาไทยเป็น □□□', 'error');
        }
        // 2026-05-29 — Surface the public-PDF upload result so the QR
        // status is never silent. Without this the user can't tell
        // whether a QR scan will resolve or 404.
        else if (ev.stage === 'upload-public-pdf') {
          showToast('กำลังอัปโหลดรายงานออนไลน์ (สำหรับ QR)...', 'default');
        } else if (ev.stage === 'upload-public-pdf-done') {
          showToast('✓ รายงานออนไลน์พร้อม — สแกน QR เปิดดูได้เลย', 'success');
        } else if (ev.stage === 'upload-public-pdf-deferred') {
          showToast('อัปโหลดรายงานออนไลน์ช้า — กำลังทำต่อเบื้องหลัง, QR อาจใช้ได้ในอีกสักครู่', 'default');
        } else if (ev.stage === 'upload-public-pdf-failed') {
          showToast('⚠ อัปโหลดรายงานออนไลน์ล้มเหลว — QR จะยังเปิดไม่ได้' +
                    (ev.error ? ' (' + ev.error + ')' : ''), 'error');
        }
      }
    });
    var outerTimeout = new Promise(function (_, reject) {
      setTimeout(function () { reject(new Error('PDF generation timed out')); }, 60000);
    });
    var blob = await Promise.race([pdfPromise, outerTimeout]);
    var filename = PdfReport.suggestedPdfFilename(inspection, currentUnit);

    // PdfShare picks the best path: Web Share API with file (iOS 16+/Android),
    // anchor download (desktop), or new-tab fallback.
    var result = await PdfShare.sharePdfBlob(blob, filename);
    if (result.outcome === 'shared')      showToast('ส่ง PDF สำเร็จ', 'success');
    else if (result.outcome === 'downloaded') showToast('ดาวน์โหลด PDF สำเร็จ', 'success');
    else if (result.outcome === 'opened')     showToast('เปิด PDF ในแท็บใหม่ — กดค้างเพื่อบันทึก', 'success');
    else if (result.outcome === 'cancelled')  { /* user dismissed share sheet */ }
    else                                      throw (result.error || new Error('share failed'));
  } catch (e) {
    console.warn('[printOrShare] PDF path failed:', e && e.message);
    showToast('PDF ล้มเหลว — สลับไปใช้ print เบราว์เซอร์', 'error');
    // Fallback: legacy browser print path. Kept verbatim so a pdfmake outage
    // (CDN block, OOM, etc.) still leaves a working print option.
    _legacyBrowserPrint();
  } finally {
    _printInFlight = false;
    _setPrintButtonsBusy(false);
  }
}

// In-app diagnostic — for users in LINE webview / iOS where DevTools
// is unavailable. Runs a single-image fetch test and shows the result
// in a native alert so the user can screenshot + share with support.
async function diagnosePrintIssues() {
  if (!inspection) {
    alert('ยังโหลดข้อมูลไม่เสร็จ — ลองใหม่');
    return;
  }
  if (typeof PdfReport === 'undefined' || !PdfReport.diagnose) {
    alert('PDF module ยังไม่โหลด — ลอง hard refresh');
    return;
  }
  try {
    const summary = await PdfReport.diagnose(inspection);
    alert(summary);
  } catch (e) {
    alert('Diagnose failed: ' + (e && e.message ? e.message : e));
  }
}

// Legacy fallback — old window.print() path, used only when pdfmake fails.
function _legacyBrowserPrint() {
  if (!inspection || !currentUnit) return;
  var detect = _detectIOSInApp();
  if (detect.isInApp) { _showOpenInBrowserModal(); return; }
  buildPrintDoc();
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      if (detect.isIOS) {
        try { window.print(); } catch (e) { _showOpenInBrowserModal(); return; }
        setTimeout(function () {
          var pd = document.getElementById('printDoc');
          if (pd) pd.innerHTML = '';
        }, 6000);
      } else {
        waitForPrintImages(4000).then(function () {
          window.print();
          setTimeout(function () {
            var pd = document.getElementById('printDoc');
            if (pd) pd.innerHTML = '';
          }, 3000);
        });
      }
    });
  });
}

function _releasePrintLock() {
  _printInFlight = false;
  _setPrintButtonsBusy(false);
}

function _setPrintButtonsBusy(busy) {
  // Both header Print and sticky Print/PDF point to printOrShare. Disable
  // them visually so impatient users don't double-tap and trip iOS's
  // anti-automatic-print protection.
  var headerPrints = document.querySelectorAll('button[onclick="printOrShare()"]');
  for (var i = 0; i < headerPrints.length; i++) {
    headerPrints[i].disabled = !!busy;
    if (busy) headerPrints[i].dataset.printBusy = '1';
    else delete headerPrints[i].dataset.printBusy;
  }
  // Sticky primary button when its action is 'print'
  var sticky = document.getElementById('stickyPrimaryBtn');
  if (sticky && sticky.dataset.action === 'print') {
    sticky.disabled = !!busy || isLocked();
  }
}

function _maybeOfferBrowserFallback() {
  if (_offeredBrowserFallback) return;
  _offeredBrowserFallback = true;
  // Heuristic only — many iOS Safari versions don't expose a print-dialog
  // signal. Non-blocking nudge — user can also re-tap Print which will now
  // route to the open-in-browser modal because of the 6 s debounce.
  showToast('ถ้าหน้าต่าง Print ไม่ขึ้น แตะปุ่ม Print อีกครั้ง — จะเปิดเบราว์เซอร์ให้', 'default');
}

function _showOpenInBrowserModal() {
  var url = location.href;
  var msg = 'หน้านี้เปิดใน LINE/in-app browser ซึ่งบล็อก window.print()\n\n' +
            'วิธีพิมพ์ PDF:\n' +
            '1. ก็อปลิงก์นี้ → 2. เปิดใน Safari/Chrome → 3. กด Print/Share → Save to Files\n\n' +
            url;
  // Try Web Share API first (preferred on iOS — opens native share sheet)
  if (navigator.share) {
    try {
      navigator.share({
        title: 'Retail Inspection Report',
        text: 'รายงานการตรวจรับมอบห้อง',
        url: url
      }).catch(function() {
        _copyAndShowFallback(url, msg);
      });
      return;
    } catch (e) {
      _copyAndShowFallback(url, msg);
      return;
    }
  }
  _copyAndShowFallback(url, msg);
}

function _copyAndShowFallback(url, msg) {
  // Best-effort clipboard copy; fall back to alert if not available.
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(function() {
      alert('ก็อปลิงก์เรียบร้อย — เปิดใน Safari/Chrome แล้ววางใน address bar\n\n' + url);
    }).catch(function() {
      alert(msg);
    });
  } else {
    alert(msg);
  }
}

function isMobilePrintDevice() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || window.innerWidth <= 760;
}

function resultPrintLabel(result) {
  return result === 'pass' ? 'PASS'
    : result === 'fail' ? 'FAIL'
    : result === 'na' ? 'N/A'
    : result === 'conditional_pass' ? 'CONDITIONAL PASS'
    : 'PENDING';
}

function resultPrintClass(result) {
  return result === 'pass' ? 'pd-result-pass'
    : result === 'fail' ? 'pd-result-fail'
    : result === 'na' ? 'pd-result-na'
    : 'pd-result-pend';
}

function printDateValue(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.split('T')[0];
  if (value.toDate && typeof value.toDate === 'function') return value.toDate().toISOString().split('T')[0];
  if (value.seconds) return new Date(value.seconds * 1000).toISOString().split('T')[0];
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString().split('T')[0];
}

function printPhotoStrip(item) {
  const photos = item.photos || [];
  if (!photos.length) return '<span style="color:#999">No photo</span>';
  const imgs = photos.map((p, idx) => {
    const src = photoSrc(p);
    if (!src) {
      return `<div class="pd-photo-card" style="color:#b45309">Photo ${idx + 1}<br>upload pending</div>`;
    }
    const link = p.storagePath || p.path || p.downloadUrl || p.url || '';
    return `
      <div class="pd-photo-card">
        <img src="${escapeHtml(src)}" alt="photo ${idx + 1}">
        ${link ? `<div>${escapeHtml(String(link).slice(0, 70))}</div>` : ''}
      </div>`;
  }).join('');
  return `<div class="pd-photo-row">${imgs}</div>`;
}

function waitForPrintImages(timeoutMs = 1800) {
  const imgs = Array.from(document.querySelectorAll('#printDoc img'));
  if (!imgs.length) return Promise.resolve();
  return new Promise(resolve => {
    let done = false;
    let remaining = imgs.length;
    const finishOne = () => {
      remaining -= 1;
      if (!done && remaining <= 0) {
        done = true;
        resolve();
      }
    };
    setTimeout(() => {
      if (!done) {
        done = true;
        resolve();
      }
    }, timeoutMs);
    imgs.forEach(img => {
      if (img.complete) finishOne();
      else {
        img.onload = finishOne;
        img.onerror = finishOne;
      }
    });
  });
}

function buildPrintDoc() {
  collectMeta();
  const u = currentUnit || {};
  const insp = inspection || {};
  const items = insp.items || [];
  const todayText = new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
  const pass = items.filter(i => (i.result || i.status) === 'pass').length;
  const fail = items.filter(i => (i.result || i.status) === 'fail').length;
  const na = items.filter(i => (i.result || i.status) === 'na').length;
  const pending = items.filter(i => !i.result || (i.result || i.status) === 'pending').length;
  const photoCount = items.reduce((sum, item) => sum + ((item.photos || []).length), 0);
  const sign = insp.sign || {};
  const staffSig = sign.staffSignatureUrl ? `<img src="${escapeHtml(sign.staffSignatureUrl)}" alt="Staff signature">` : '';
  const ownerSig = sign.ownerSignatureUrl ? `<img src="${escapeHtml(sign.ownerSignatureUrl)}" alt="Owner signature">` : '';

  const rows = [];
  let rowNum = 0;
  const allCats = [...CHECKLIST_TEMPLATE, { id: '__custom__', name: 'Custom Items', icon: '' }];
  allCats.forEach(cat => {
    const catItems = cat.id === '__custom__'
      ? items.filter(i => i.isCustom)
      : items.filter(i => i.category === cat.id);
    if (!catItems.length) return;
    rows.push(`<tr class="pd-cat-row"><td colspan="6">${escapeHtml(cat.name)}</td></tr>`);
    catItems.forEach(item => {
      rowNum += 1;
      const result = item.result || item.status || 'pending';
      rows.push(`
        <tr>
          <td style="text-align:center;width:28px">${rowNum}</td>
          <td>
            <strong>${escapeHtml(item.name)}</strong>
            ${item.isCustom ? '<span class="pd-force-pass">CUSTOM</span>' : ''}
            ${item.forcedPass ? `<span class="pd-force-pass">FORCE PASS: ${escapeHtml(item.forcePassBy || '')}</span>` : ''}
          </td>
          <td style="text-align:center;width:82px" class="${resultPrintClass(result)}">${resultPrintLabel(result)}</td>
          <td style="text-align:center;width:70px">${result === 'fail' ? escapeHtml(item.severity || 'minor') : '-'}</td>
          <td>${item.note ? escapeHtml(item.note) : '-'}</td>
          <td style="width:230px">${printPhotoStrip(item)}</td>
        </tr>`);
    });
  });

  // 2026-05-19 Round 5: pull current branding for legacy print
  const brand = (window.AnvBranding && window.AnvBranding.read()) || {
    companyNameEn: 'PiChang Inspect', subtitle: 'by BuildFlow', primary: '#2C7D7B'
  };
  document.getElementById('printDoc').innerHTML = `
    <div class="pd-header" style="border-bottom:3px solid ${brand.primary}">
      <div>
        <div class="pd-company" style="color:${brand.primary};letter-spacing:.22em">${escapeHtml(brand.companyNameEn)}</div>
        <div class="pd-subtitle">${escapeHtml(brand.subtitle)} — Retail Unit Handover / Final Checklist Report</div>
      </div>
      <div class="pd-docno">
        <div>Document No.: <strong>${escapeHtml(insp.id ? insp.id.slice(-8).toUpperCase() : '-')}</strong></div>
        <div>Round: ${escapeHtml(insp.round || 1)}</div>
        <div>Printed: ${todayText}</div>
      </div>
    </div>

    <table class="pd-info-table">
      <tr><td>Unit</td><td>${escapeHtml(u.unitNumber || '-')}</td><td>Project</td><td>${escapeHtml(u.projectName || u.project || '-')}</td></tr>
      <tr><td>Building / Floor</td><td>${escapeHtml((u.building || '-') + ' / ' + (u.floor || '-'))}</td><td>Room Type</td><td>${escapeHtml(u.type || '-')}</td></tr>
      <tr><td>Inspector</td><td>${escapeHtml(insp.inspectedBy || '-')}</td><td>Receiver</td><td>${escapeHtml(insp.ownerName || '-')}</td></tr>
      <tr><td>Inspection Date</td><td>${escapeHtml(printDateValue(insp.inspectedAt) || '-')}</td><td>Appointment</td><td>${escapeHtml(printDateValue(insp.appointmentAt) || '-')}</td></tr>
      <tr><td>Electric Meter</td><td>${escapeHtml(insp.electricStart || '-')}</td><td>Water Meter</td><td>${escapeHtml(insp.waterStart || '-')}</td></tr>
      <tr><td>Overall Result</td><td colspan="3"><strong class="${resultPrintClass(insp.overallResult)}">${resultPrintLabel(insp.overallResult)}</strong></td></tr>
      ${insp.notes ? `<tr><td>Notes</td><td colspan="3">${escapeHtml(insp.notes)}</td></tr>` : ''}
    </table>

    <div class="pd-section-title">Inspection Summary</div>
    <table class="pd-info-table">
      <tr>
        <td>Total Items</td><td>${items.length}</td>
        <td>Photos</td><td>${photoCount}</td>
      </tr>
      <tr>
        <td>PASS</td><td class="pd-result-pass">${pass}</td>
        <td>FAIL</td><td class="pd-result-fail">${fail}</td>
      </tr>
      <tr>
        <td>N/A</td><td class="pd-result-na">${na}</td>
        <td>Pending</td><td class="pd-result-pend">${pending}</td>
      </tr>
    </table>

    <div class="pd-section-title">Item List With Evidence Photos</div>
    <table class="pd-items-table">
      <thead>
        <tr><th>#</th><th>Inspection Item</th><th>Result</th><th>Severity</th><th>Note</th><th>Photos / Links</th></tr>
      </thead>
      <tbody>${rows.join('')}</tbody>
    </table>

    <div class="pd-sign-section">
      <div class="pd-sign-box">
        <div class="pd-sign-title">Sender / Staff</div>
        <div class="pd-sign-image">${staffSig}</div>
        <div class="pd-sign-line"></div>
        <div class="pd-sign-name">Name: ${escapeHtml(sign.staffName || insp.inspectedBy || '')}</div>
        <div class="pd-sign-name">Org: ${escapeHtml(sign.staffOrganization || '')}</div>
        <div class="pd-sign-name">Date: ${escapeHtml(printDateValue(sign.staffSignedAt || sign.ownerSignedAt) || '')}</div>
      </div>
      <div class="pd-sign-box">
        <div class="pd-sign-title">Receiver / Owner</div>
        <div class="pd-sign-image">${ownerSig}</div>
        <div class="pd-sign-line"></div>
        <div class="pd-sign-name">Name: ${escapeHtml(sign.ownerName || insp.ownerName || '')}</div>
        <div class="pd-sign-name">Org: ${escapeHtml(sign.ownerOrganization || '')}</div>
        <div class="pd-sign-name">Accepted Result: ${resultPrintLabel(sign.ownerAcceptedResult || insp.overallResult)}</div>
      </div>
    </div>

    ${sign.witnesses && sign.witnesses.length ? '<div class="pd-section-title">🔍 ผู้ตรวจสอบร่วม (Third Party)</div><div class="pd-sign-section">' + sign.witnesses.map(function(w){ return '<div class="pd-sign-box"><div class="pd-sign-title">' + escapeHtml(w.name||'Witness') + '</div><div class="pd-sign-image">' + (w.signatureUrl ? '<img src="'+escapeHtml(w.signatureUrl)+'" alt="ลายเซ็น">' : '') + '</div><div class="pd-sign-line"></div><div class="pd-sign-name">' + escapeHtml(w.name||'') + '</div><div style="font-size:10px;color:#64748b">' + escapeHtml(w.organization||'') + '</div></div>'; }).join('') + '</div>' : ''}
    <div class="pd-qr-row">${_buildQr(insp)}</div>
    <div class="pd-footer">สร้างด้วย Retail Inspection APP | อ้างอิง: ${escapeHtml(insp.id || '-')} | ลงนาม: ${escapeHtml(printDateValue(sign.ownerSignedAt || sign.staffSignedAt) || '')}</div>`;

  showToast('Preparing print / PDF...');

}
