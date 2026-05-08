// patch_all_features.js
// Patches inspect.html for all 3 features:
//  1. Sign pad: fix iOS scroll, add third-party witnesses, Thai labels
//  2. Print: sync iOS fix, QR code with timestamp URL
//  3. Excel: already handled in dashboard.html
// Run: node scripts/patch_all_features.js

'use strict';
const fs   = require('fs');
const path = require('path');
const P    = path.join(__dirname, '..', 'inspect.html');
let   src  = fs.readFileSync(P, 'utf8');
let   ok   = true;

function patch(label, find, replace) {
  if (!src.includes(find)) {
    console.warn('[SKIP] ' + label + ' — marker not found');
    ok = false;
    return;
  }
  src = src.replace(find, replace);
  console.log('[OK]   ' + label);
}

// ══════════════════════════════════════════════════════════════════
// 1. CSS — add touch-action & overscroll to sigPadOverlay
// ══════════════════════════════════════════════════════════════════
patch('CSS sigPadOverlay touch-action',
  '#sigPadOverlay{position:fixed;inset:0;z-index:700;background:#fff;display:none;flex-direction:column;width:100vw;height:100vh;height:100dvh;overflow:hidden}',
  '#sigPadOverlay{position:fixed;inset:0;z-index:700;background:#fff;display:none;flex-direction:column;width:100vw;height:100vh;height:100dvh;overflow:hidden;touch-action:none;overscroll-behavior:none}'
);

// Add QR code lib after Firebase SDKs in <head>
patch('Add QR lib to head',
  '<!-- Firebase SDKs -->\n<script src="https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js"></script>',
  '<!-- QR Code generator (tiny, no dependencies) -->\n<script src="https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js"></script>\n<!-- Firebase SDKs -->\n<script src="https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js"></script>'
);

// ══════════════════════════════════════════════════════════════════
// 2. Rebuild sign-off overlay HTML
//    Strategy: find start+end by div depth, replace entire block
// ══════════════════════════════════════════════════════════════════
(function rebuildSignOffOverlay() {
  const MARKER = '<div class="confirm-overlay" id="signOffOverlay">';
  const start = src.indexOf(MARKER);
  if (start === -1) { console.warn('[SKIP] signOffOverlay not found'); ok = false; return; }

  let depth = 0, i = start, end = -1;
  while (i < src.length) {
    if (src.slice(i, i + 4) === '<div') depth++;
    else if (src.slice(i, i + 6) === '</div>') { depth--; if (depth === 0) { end = i + 6; break; } }
    i++;
  }
  if (end === -1) { console.warn('[SKIP] signOffOverlay closing tag not found'); ok = false; return; }

  const NEW_OVERLAY =
'<div class="confirm-overlay" id="signOffOverlay">\n' +
'  <div class="confirm-box" id="signOffBox" style="max-width:500px;text-align:left;max-height:92vh;overflow-y:auto">\n' +
'    <h3 style="margin-bottom:4px">\u{1F91D} ลงนามรับมอบห้อง</h3>\n' +
'    <p style="font-size:12px;color:var(--text-muted);margin-bottom:14px">ทั้งสองฝ่ายลงนามยืนยันร่วมกัน — เมื่อยืนยันแล้วจะล็อกเอกสาร</p>\n' +
'\n' +
'    <!-- »» ผู้ส่งมอบ (Staff) -->\n' +
'    <div class="sig-card" style="margin-bottom:14px">\n' +
'      <label class="form-label" style="font-size:12px;font-weight:700;color:#1e3a8a">\u{1F477} ผู้ส่งมอบ / พนักงาน *</label>\n' +
'      <input class="form-input" id="soStaffName" placeholder="ชื่อ-นามสกุล ผู้ส่งมอบ / ผู้ตรวจ" style="margin-bottom:8px">\n' +
'      <button class="btn btn-outline" style="width:100%;justify-content:center" onclick="openSigPad(\'staff\')">✏️ แตะเพื่อเซ็นชื่อผู้ส่งมอบ</button>\n' +
'      <div id="staffSigPreviewWrap" class="sig-preview-wrap">\n' +
'        <img id="staffSigPreview" src="" alt="ลายเซ็นผู้ส่งมอบ">\n' +
'        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="clearSignatureAndPreview(\'staff\')">\u{1F5D1}️ ลบลายเซ็น</button>\n' +
'      </div>\n' +
'      <span id="staffSigStatus" class="sig-status"></span>\n' +
'    </div>\n' +
'\n' +
'    <!-- »» ผู้รับมอบ (Owner) -->\n' +
'    <div class="sig-card" style="margin-bottom:14px">\n' +
'      <label class="form-label" style="font-size:12px;font-weight:700;color:#1e3a8a">\u{1F3E0} ผู้รับมอบ / เจ้าของ *</label>\n' +
'      <input class="form-input" id="soOwnerName" placeholder="ชื่อ-นามสกุล ผู้รับมอบ" style="margin-bottom:8px">\n' +
'      <div style="margin-bottom:8px">\n' +
'        <label class="form-label" style="font-size:11px">ผลที่ยอมรับ *</label>\n' +
'        <select class="form-select" id="soAcceptedResult">\n' +
'          <option value="">— เลือกผลที่ยอมรับ —</option>\n' +
'          <option value="pass">✅ ผ่าน — รับมอบห้องปกติ</option>\n' +
'          <option value="conditional_pass">⚠️ ผ่านมีเงื่อนไข — รับโดยมีเงื่อนไข</option>\n' +
'          <option value="fail">❌ ไม่ผ่าน (บันทึกปัญหา)</option>\n' +
'        </select>\n' +
'      </div>\n' +
'      <button id="sigSignBtn" class="btn btn-outline" style="width:100%;justify-content:center" onclick="openSigPad(\'owner\')">✏️ แตะเพื่อเซ็นชื่อผู้รับมอบ</button>\n' +
'      <div id="sigPreviewWrap" class="sig-preview-wrap">\n' +
'        <img id="sigPreview" src="" alt="ลายเซ็นผู้รับมอบ">\n' +
'        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="clearSignatureAndPreview(\'owner\')">\u{1F5D1}️ ลบลายเซ็น</button>\n' +
'      </div>\n' +
'      <span id="sigStatus" class="sig-status"></span>\n' +
'    </div>\n' +
'\n' +
'    <!-- »» ผู้ตรวจสอบร่วม (Third Party) -->\n' +
'    <div style="margin-bottom:14px">\n' +
'      <label class="form-label" style="font-size:12px;font-weight:700;color:#1e3a8a">\u{1F50D} ผู้ตรวจสอบร่วม (Third Party) — ไม่บังคับ</label>\n' +
'      <div id="witnessListContainer"></div>\n' +
'      <button class="btn btn-outline btn-sm" onclick="addWitness()" style="width:100%;margin-top:8px;border-style:dashed">+ เพิ่มผู้ตรวจสอบร่วม</button>\n' +
'    </div>\n' +
'\n' +
'    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap">\n' +
'      <button class="btn btn-outline btn-sm" onclick="closeSignOff()">ยกเลิก</button>\n' +
'      <button class="btn btn-success" id="signOffConfirmBtn" onclick="confirmSignOff()">\u{1F91D} ยืนยันการรับมอบ</button>\n' +
'    </div>\n' +
'  </div>\n' +
'</div>';

  src = src.slice(0, start) + NEW_OVERLAY + src.slice(end);
  console.log('[OK]   sign-off overlay rebuilt (Thai + third party)');
})();

// ══════════════════════════════════════════════════════════════════
// 3. State variables — add thirdPartySigs
// ══════════════════════════════════════════════════════════════════
patch('Add thirdPartySigs state',
  "let sigTarget = 'owner';\nlet ownerSignatureBlob = null;\nlet ownerSignatureDataUrl = '';\nlet staffSignatureBlob = null;\nlet staffSignatureDataUrl = '';",
  "let sigTarget = 'owner';\nlet sigThirdIdx = -1;\nlet ownerSignatureBlob = null;\nlet ownerSignatureDataUrl = '';\nlet staffSignatureBlob = null;\nlet staffSignatureDataUrl = '';\nlet thirdPartySigs = [];"
);

// ══════════════════════════════════════════════════════════════════
// 4. openSigPad — support third party
// ══════════════════════════════════════════════════════════════════
patch('openSigPad support third',
  "function openSigPad(target = 'owner') {\n  sigTarget = target === 'staff' ? 'staff' : 'owner';\n  const title = document.querySelector('#sigPadHeader h3');\n  if (title) title.textContent = sigTarget === 'staff' ? 'Sender / Staff Signature' : 'Receiver / Owner Signature';\n  lockSigPadScroll();\n  document.getElementById('sigPadOverlay').classList.add('active');\n  requestAnimationFrame(initSigPad);\n}",
  "function openSigPad(target, thirdIdx) {\n  if (target === 'staff') { sigTarget = 'staff'; sigThirdIdx = -1; }\n  else if (target === 'third') { sigTarget = 'third'; sigThirdIdx = typeof thirdIdx === 'number' ? thirdIdx : -1; }\n  else { sigTarget = 'owner'; sigThirdIdx = -1; }\n  var titleMap = { staff: 'เซ็นชื่อผู้ส่งมอบ', owner: 'เซ็นชื่อผู้รับมอบ', third: 'เซ็นชื่อผู้ตรวจสอบร่วม' + (typeof thirdIdx==='number' ? ' ('+(thirdIdx+1)+')' : '') };\n  var title = document.querySelector('#sigPadHeader h3');\n  if (title) title.textContent = '✏️ ' + (titleMap[sigTarget] || 'วาดลายเซ็น');\n  lockSigPadScroll();\n  document.getElementById('sigPadOverlay').classList.add('active');\n  requestAnimationFrame(initSigPad);\n}"
);

// ══════════════════════════════════════════════════════════════════
// 5. confirmSigPad dispatch — add third party branch
// ══════════════════════════════════════════════════════════════════
patch('confirmSigPad third party branch',
  "  if (sigTarget === 'staff') {\n    staffSignatureDataUrl = dataUrl;\n    staffSignatureBlob = blob;\n    document.getElementById('staffSigPreview').src = dataUrl;\n    document.getElementById('staffSigPreviewWrap').style.display = 'block';\n    document.getElementById('staffSigStatus').textContent = 'Sender signature captured';\n  } else {\n    ownerSignatureDataUrl = dataUrl;\n    ownerSignatureBlob = blob;\n    sigSignatureDataUrl = dataUrl;\n    sigSignatureBlob = blob;\n    document.getElementById('sigPreview').src = dataUrl;\n    document.getElementById('sigPreviewWrap').style.display = 'block';\n    document.getElementById('sigStatus').textContent = 'Receiver signature captured';\n  }",
  "  if (sigTarget === 'staff') {\n    staffSignatureDataUrl = dataUrl; staffSignatureBlob = blob;\n    document.getElementById('staffSigPreview').src = dataUrl;\n    document.getElementById('staffSigPreviewWrap').style.display = 'block';\n    document.getElementById('staffSigStatus').textContent = 'บันทึกลายเซ็นผู้ส่งมอบแล้ว';\n  } else if (sigTarget === 'third' && sigThirdIdx >= 0) {\n    if (!thirdPartySigs[sigThirdIdx]) thirdPartySigs[sigThirdIdx] = {};\n    thirdPartySigs[sigThirdIdx].dataUrl = dataUrl; thirdPartySigs[sigThirdIdx].blob = blob;\n    var _wp = document.getElementById('witness-preview-wrap-' + sigThirdIdx);\n    var _pi = document.getElementById('witness-preview-' + sigThirdIdx);\n    var _st = document.getElementById('witness-status-' + sigThirdIdx);\n    if (_pi) _pi.src = dataUrl;\n    if (_wp) _wp.style.display = 'block';\n    if (_st) _st.textContent = 'บันทึกลายเซ็นผู้ตรวจสอบร่วมแล้ว';\n  } else {\n    ownerSignatureDataUrl = dataUrl; ownerSignatureBlob = blob;\n    sigSignatureDataUrl = dataUrl; sigSignatureBlob = blob;\n    document.getElementById('sigPreview').src = dataUrl;\n    document.getElementById('sigPreviewWrap').style.display = 'block';\n    document.getElementById('sigStatus').textContent = 'บันทึกลายเซ็นผู้รับมอบแล้ว';\n  }"
);

// ══════════════════════════════════════════════════════════════════
// 6. lockSigPadScroll — also freeze signOffBox
// ══════════════════════════════════════════════════════════════════
patch('lockSigPadScroll freeze overlay',
  "function lockSigPadScroll() {\n  sigPadScrollY = window.scrollY || document.documentElement.scrollTop || 0;\n  document.body.style.top = `-${sigPadScrollY}px`;\n  document.body.classList.add('sig-pad-open');\n  document.addEventListener('touchmove', preventSigPadScroll, { passive: false });\n}\n\nfunction unlockSigPadScroll() {\n  document.removeEventListener('touchmove', preventSigPadScroll);\n  document.body.classList.remove('sig-pad-open');\n  document.body.style.top = '';\n  if (sigPadScrollY) window.scrollTo(0, sigPadScrollY);\n}",
  "function lockSigPadScroll() {\n  sigPadScrollY = window.scrollY || document.documentElement.scrollTop || 0;\n  document.body.style.top = '-' + sigPadScrollY + 'px';\n  document.body.classList.add('sig-pad-open');\n  var _soBox = document.getElementById('signOffBox');\n  if (_soBox) _soBox.style.overflow = 'hidden';\n  document.addEventListener('touchmove', preventSigPadScroll, { passive: false });\n}\n\nfunction unlockSigPadScroll() {\n  document.removeEventListener('touchmove', preventSigPadScroll);\n  document.body.classList.remove('sig-pad-open');\n  document.body.style.top = '';\n  var _soBox = document.getElementById('signOffBox');\n  if (_soBox) _soBox.style.overflow = '';\n  if (sigPadScrollY) window.scrollTo(0, sigPadScrollY);\n}"
);

// ══════════════════════════════════════════════════════════════════
// 7. Inject addWitness/removeWitness/clearWitnessSig/resetWitnesses
//    Uses data-widx attribute to avoid quote-in-quote issues
// ══════════════════════════════════════════════════════════════════
const WITNESS_BLOCK = `
// ── Third-party witness management ───────────────────────────
function addWitness() {
  var idx = thirdPartySigs.length;
  thirdPartySigs.push({ name: '', dataUrl: '', blob: null });
  var c = document.getElementById('witnessListContainer');
  if (!c) return;
  var card = document.createElement('div');
  card.className = 'sig-card';
  card.id = 'witness-card-' + idx;
  card.style.cssText = 'margin-bottom:10px';
  // Use data-widx to avoid quote-in-quote problems with onclick
  card.innerHTML = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">' +
    '<input class="form-input" id="witness-name-' + idx + '" placeholder="ชื่อ-นามสกุล ผู้ตรวจสอบร่วม ' + (idx+1) + '" style="flex:1">' +
    '<button class="btn btn-ghost btn-sm" data-widx="' + idx + '" onclick="removeWitness(+this.dataset.widx)" title="ลบ">✕</button></div>' +
    '<button class="btn btn-outline" style="width:100%;justify-content:center" data-widx="' + idx + '" onclick="openSigPad(\'third\',+this.dataset.widx)">✏️ เซ็นชื่อผู้ตรวจสอบร่วม ' + (idx+1) + '</button>' +
    '<div id="witness-preview-wrap-' + idx + '" class="sig-preview-wrap" style="display:none">' +
    '<img id="witness-preview-' + idx + '" src="" alt="ลายเซ็น">' +
    '<button class="btn btn-ghost btn-sm" style="margin-top:6px" data-widx="' + idx + '" onclick="clearWitnessSig(+this.dataset.widx)">\u{1F5D1}️ ลบลายเซ็น</button></div>' +
    '<span id="witness-status-' + idx + '" class="sig-status"></span>';
  // sync name on input
  card.querySelector('input').addEventListener('input', function() { thirdPartySigs[idx].name = this.value; });
  c.appendChild(card);
}

function removeWitness(idx) {
  var card = document.getElementById('witness-card-' + idx);
  if (card) card.remove();
  thirdPartySigs[idx] = null;
}

function clearWitnessSig(idx) {
  if (thirdPartySigs[idx]) { thirdPartySigs[idx].dataUrl = ''; thirdPartySigs[idx].blob = null; }
  var wp = document.getElementById('witness-preview-wrap-' + idx);
  var pi = document.getElementById('witness-preview-' + idx);
  var st = document.getElementById('witness-status-' + idx);
  if (pi) pi.src = '';
  if (wp) wp.style.display = 'none';
  if (st) st.textContent = '';
}

function resetWitnesses() {
  thirdPartySigs = [];
  var c = document.getElementById('witnessListContainer');
  if (c) c.innerHTML = '';
}
`;
// Inject before lockSigPadScroll
const LOCK_ANCHOR = '\nlet sigPadScrollY = 0;';
if (src.includes(LOCK_ANCHOR)) {
  src = src.replace(LOCK_ANCHOR, WITNESS_BLOCK + LOCK_ANCHOR);
  console.log('[OK]   addWitness/removeWitness/clearWitnessSig injected');
} else {
  console.warn('[SKIP] LOCK_ANCHOR not found for witness injection');
  ok = false;
}

// ══════════════════════════════════════════════════════════════════
// 8. openSignOff — reset witnesses on open
// ══════════════════════════════════════════════════════════════════
patch('openSignOff reset witnesses',
  "document.getElementById('signOffOverlay').classList.add('active');",
  "resetWitnesses();\n  document.getElementById('signOffOverlay').classList.add('active');"
);

// ══════════════════════════════════════════════════════════════════
// 9. confirmSignOff — include third party sigs + Thai toasts
// ══════════════════════════════════════════════════════════════════
patch('confirmSignOff Thai toast staff name',
  "if (!staffName) return showToast('Staff name is required', 'error');",
  "if (!staffName) return showToast('กรุณากรอกชื่อผู้ส่งมอบ', 'error');"
);
patch('confirmSignOff Thai toast owner name',
  "if (!ownerName) return showToast('Receiver name is required', 'error');",
  "if (!ownerName) return showToast('กรุณากรอกชื่อผู้รับมอบ', 'error');"
);
patch('confirmSignOff Thai toast accepted result',
  "if (!acceptedResult) return showToast('Owner accepted result is required', 'error');",
  "if (!acceptedResult) return showToast('กรุณาเลือกผลที่ผู้รับมอบยอมรับ', 'error');"
);
patch('confirmSignOff Thai toast staff sig',
  "if (!staffSignatureBlob) return showToast('Please capture sender signature first', 'error');",
  "if (!staffSignatureBlob) return showToast('กรุณาเซ็นชื่อผู้ส่งมอบก่อน', 'error');"
);
patch('confirmSignOff Thai toast owner sig',
  "if (!ownerSignatureBlob) return showToast('Please capture receiver signature first', 'error');",
  "if (!ownerSignatureBlob) return showToast('กรุณาเซ็นชื่อผู้รับมอบก่อน', 'error');"
);
patch('confirmSignOff btn signing',
  "btn.textContent = 'Signing...';",
  "btn.textContent = 'กำลังบันทึก...';"
);
patch('confirmSignOff success toast',
  "showToast('Inspection signed off and locked', 'success');",
  "showToast('ลงนามรับมอบเรียบร้อย — เอกสารถูกล็อก', 'success');"
);
patch('confirmSignOff btn reset',
  "btn.textContent = 'Confirm Handover';",
  "btn.textContent = 'ยืนยันการรับมอบ';"
);

// Add witness upload + include in signData (before signData block)
patch('confirmSignOff add witness upload',
  '    const signData = {\n      staffName,\n      ownerName,\n      ownerAcceptedResult: acceptedResult,',
  '    // Upload witness signatures\n    const witnessResults = [];\n    for (var _wi = 0; _wi < thirdPartySigs.length; _wi++) {\n      var _tw = thirdPartySigs[_wi];\n      if (!_tw || !_tw.blob) continue;\n      var _wName = (document.getElementById(\'witness-name-\' + _wi) || {}).value || _tw.name || (\'Witness \' + (_wi+1));\n      var _wSig = await uploadSignatureSafe(_tw.blob, _tw.dataUrl, \'witness\' + _wi);\n      witnessResults.push({ name: _wName, signatureUrl: _wSig.downloadUrl || _wSig.url || _tw.dataUrl, signaturePath: _wSig.storagePath || \'\' });\n    }\n    const signData = {\n      staffName,\n      ownerName,\n      ownerAcceptedResult: acceptedResult,'
);
patch('confirmSignOff add witnesses to signData',
  '      ownerAcceptedDefectIds: [],',
  '      ownerAcceptedDefectIds: [],\n      witnesses: witnessResults,'
);

// ══════════════════════════════════════════════════════════════════
// 10. Fix printOrShare — sync call for iOS (no async gesture break)
//     Split into buildPrintDoc() (sync) + printOrShare() (calls window.print directly)
// ══════════════════════════════════════════════════════════════════
patch('printOrShare sync fix',
  'function printOrShare() {\n  showAllCatsForPrint({ immediatePrint: isMobilePrintDevice() });\n}',
  'function printOrShare() {\n  // Build print document synchronously so window.print() stays in the gesture chain on iOS\n  buildPrintDoc();\n  if (isMobilePrintDevice()) {\n    // Direct call — no async gap, iOS Safari keeps gesture context\n    window.print();\n    setTimeout(function() { var d=document.getElementById(\'printDoc\'); if(d) d.innerHTML=\'\'; }, 3000);\n    if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {\n      setTimeout(function() { showToast(\'กด Share → Print หรือ Save to Files เพื่อบันทึก PDF\', \'success\'); }, 800); }\n  } else {\n    waitForPrintImages().then(function() {\n      window.print();\n      setTimeout(function() { var d=document.getElementById(\'printDoc\'); if(d) d.innerHTML=\'\'; }, 2000);\n    });\n  }\n}'
);

// ══════════════════════════════════════════════════════════════════
// 11. Rename showAllCatsForPrint → buildPrintDoc (sync)
//     Replace async keyword, add QR code + third party sigs
// ══════════════════════════════════════════════════════════════════
patch('rename showAllCatsForPrint to buildPrintDoc',
  'async function showAllCatsForPrint(options = {}) {\n  collectMeta();',
  'function buildPrintDoc() {\n  collectMeta();'
);

// Remove the old options check and rAF block at end of showAllCatsForPrint
patch('remove old rAF print block',
  "  showToast('Preparing print / PDF...');\n  // Use rAF so browser paints printDoc before print dialog opens\n  // On iOS Safari the print() call must stay in the same call stack\n  // as the user gesture — rAF keeps it close enough (same frame)\n  requestAnimationFrame(() => {\n    if (options.immediatePrint) {\n      // Mobile: print immediately — show hint for iOS users\n      if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {\n        showToast('กด Share → Save to Files หรือ Print เพื่อบันทึก PDF', 'success');\n      }\n      window.print();\n      setTimeout(() => { document.getElementById('printDoc').innerHTML = ''; }, 2000);\n      return;\n    }\n    waitForPrintImages().then(() => {\n      window.print();\n      setTimeout(() => { document.getElementById('printDoc').innerHTML = ''; }, 2000);\n    });\n  });\n}",
  "  showToast('กำลังสร้างเอกสาร...');\n}"
);

// ══════════════════════════════════════════════════════════════════
// 12. Add QR code + third-party sigs to printDoc innerHTML
// ══════════════════════════════════════════════════════════════════
// Add third party sigs to the sign section HTML
patch('printDoc add third party sigs',
  "    <div class=\"pd-footer\">Generated from Retail Inspection APP | Ref: ${escapeHtml(insp.id || '-')}</div>`;",
  // Add third party witness blocks + QR code before footer
  "    \${sign.witnesses && sign.witnesses.length ? '<div class=\"pd-section-title\">\u{1F50D} ผู้ตรวจสอบร่วม (Third Party)</div><div class=\"pd-sign-section\">' + sign.witnesses.map(function(w){ return '<div class=\"pd-sign-box\"><div class=\"pd-sign-title\">' + escapeHtml(w.name||'Witness') + '</div><div class=\"pd-sign-image\">' + (w.signatureUrl ? '<img src=\"'+escapeHtml(w.signatureUrl)+'\" alt=\"ลายเซ็น\">' : '') + '</div><div class=\"pd-sign-line\"></div><div class=\"pd-sign-name\">' + escapeHtml(w.name||'') + '</div></div>'; }).join('') + '</div>' : ''}\n" +
  "    <div class=\"pd-qr-row\">\${_buildQr(insp)}</div>\n" +
  "    <div class=\"pd-footer\">สร้างด้วย Retail Inspection APP | อ้างอิง: \${escapeHtml(insp.id || '-')} | ลงนาม: \${escapeHtml(printDateValue(sign.ownerSignedAt || sign.staffSignedAt) || '')}</div>`;"
);

// ══════════════════════════════════════════════════════════════════
// 13. Add _buildQr helper + QR CSS before printOrShare
// ══════════════════════════════════════════════════════════════════
const QR_HELPER = `
// ── QR Code helper for print document ────────────────────────────
function _buildQr(insp) {
  try {
    var baseUrl = 'https://retail-inspection-app-9783d.web.app/inspect.html';
    var ts = new Date().getTime();
    var url = baseUrl + '?id=' + encodeURIComponent(insp.id || '') + '&t=' + ts;
    var qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    var img = qr.createImgTag(3, 6);
    return '<div style="text-align:center;margin:10px 0">' +
      '<div style="font-size:9pt;color:#555;margin-bottom:4px">\u{1F4F1} สแกน QR เพื่อดูข้อมูลออนไลน์</div>' +
      img +
      '<div style="font-size:8pt;color:#94a3b8;margin-top:4px;word-break:break-all">' + url + '</div></div>';
  } catch(e) {
    return '<div style="font-size:9pt;color:#94a3b8">\u{1F517} ' + (insp.id || '-') + '</div>';
  }
}
`;

patch('inject _buildQr helper',
  'function printOrShare() {',
  QR_HELPER + 'function printOrShare() {'
);

// Add QR CSS to print styles
patch('add QR CSS to printDoc styles',
  '#printDoc .pd-sign-section {',
  '.pd-qr-row { text-align:center; margin: 14px 0 6px; }\n#printDoc .pd-sign-section {'
);

// ══════════════════════════════════════════════════════════════════
// Write result
// ══════════════════════════════════════════════════════════════════
fs.writeFileSync(P, src, 'utf8');
console.log('\n' + (ok ? '[DONE] All patches applied.' : '[WARN] Some patches skipped — check output above.'));
