// patch_signpad_thirdparty.js
// Patches inspect.html:
//  A. Fix sig pad scroll on iOS (lock signOffOverlay scroll while pad open)
//  B. Rebuild sign-off overlay with Thai labels + third-party witness section
//  C. Add thirdPartySigs state + openSigPad/confirmSigPad/confirmSignOff updates
// Run: node scripts/patch_signpad_thirdparty.js

'use strict';
const fs = require('fs');
const path = require('path');
const P = path.join(__dirname, '..', 'inspect.html');
let src = fs.readFileSync(P, 'utf8');

// ── A. Add touch-action:none to #sigPadOverlay CSS ───────────────────────
src = src.replace(
  '#sigPadOverlay{position:fixed;inset:0;z-index:700;background:#fff;display:none;flex-direction:column;width:100vw;height:100vh;height:100dvh;overflow:hidden}',
  '#sigPadOverlay{position:fixed;inset:0;z-index:700;background:#fff;display:none;flex-direction:column;width:100vw;height:100vh;height:100dvh;overflow:hidden;touch-action:none;overscroll-behavior:none}'
);
console.log('A. sigPadOverlay CSS patched');

// ── B. Rebuild sign-off overlay HTML ─────────────────────────────────────
const OLD_SIGNOFF_OVERLAY = `<div class="confirm-overlay" id="signOffOverlay">
  <div class="confirm-box" style="max-width:480px;text-align:left;max-height:92vh;overflow-y:auto">
    <h3 style="margin-bottom:4px">🤝 Handover Commitment</h3>
    <p style="font-size:12px;color:var(--text-muted);margin-bottom:14px">Both parties confirm the handover result together. This action finalizes the record.</p>

    <div class="form-grid">
      <div class="form-group full">
        <label class="form-label">Staff Name (Inspector) *</label>
        <input class="form-input" id="soStaffName" placeholder="ชื่อ-นามสกุล ผู้ตรวจ">
      </div>
      <div class="form-group full">
        <label class="form-label">Owner / Receiver Name *</label>
        <input class="form-input" id="soOwnerName" placeholder="ชื่อเจ้าของ / ผู้รับมอบ">
      </div>
      <div class="form-group full">
        <label class="form-label">Owner Accepted Result *</label>
        <select class="form-select" id="soAcceptedResult">
          <option value="">— เลือกผลที่ยอมรับ —</option>
          <option value="pass">✅ Pass — รับมอบห้องปกติ</option>
          <option value="conditional_pass">⚠️ Conditional Pass — รับโดยมีเงื่อนไข</option>
          <option value="fail">❌ Fail (noted) — บันทึกปัญหา</option>
        </select>
      </div>
    </div>

    <div class="sig-card">
      <label class="form-label">Sender / Staff Signature *</label>
      <button class="btn btn-outline" style="width:100%;justify-content:center" onclick="openSigPad('staff')">Tap to sign sender</button>
      <div id="staffSigPreviewWrap" class="sig-preview-wrap">
        <img id="staffSigPreview" src="" alt="Sender signature preview">
        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="clearSignatureAndPreview('staff')">Delete signature</button>
      </div>
      <span id="staffSigStatus" class="sig-status"></span>
    </div>

    <!-- Signature area — opens full-screen pad -->
    <div style="margin:14px 0">
      <label class="form-label" style="margin-bottom:6px;display:block">ลายเซ็นผู้รับมอบ (Owner Signature) *</label>
      <button id="sigSignBtn" onclick="openSigPad('owner')">
        ✏️ แตะที่นี่เพื่อเซ็นชื่อ
      </button>
      <div id="sigPreviewWrap">
        <img id="sigPreview" src="" alt="Signature preview">
        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="clearSignatureAndPreview()">🗑️ ลบลายเซ็น</button>
      </div>
      <span id="sigStatus" style="font-size:11px;color:var(--text-muted);display:block;margin-top:4px"></span>
    </div>

    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap">
      <button class="btn btn-outline btn-sm" onclick="closeSignOff()">Cancel</button>
      <button class="btn btn-success" id="signOffConfirmBtn" onclick="confirmSignOff()">🤝 Confirm Handover</button>
    </div>
  </div>
</div>`;

const NEW_SIGNOFF_OVERLAY = `<div class="confirm-overlay" id="signOffOverlay">
  <div class="confirm-box" style="max-width:500px;text-align:left;max-height:92vh;overflow-y:auto" id="signOffBox">
    <h3 style="margin-bottom:4px">🤝 ลงนามรับมอบห้อง</h3>
    <p style="font-size:12px;color:var(--text-muted);margin-bottom:14px">ทั้งสองฝ่ายลงนามยืนยันการส่งมอบร่วมกัน — เมื่อยืนยันแล้วจะล็อกเอกสาร</p>

    <!-- ── ผู้ส่งมอบ (Staff) ──────────────────── -->
    <div class="sig-card" style="margin-bottom:14px">
      <label class="form-label" style="font-size:12px;font-weight:700;color:#1e3a8a">👷 ผู้ส่งมอบ / พนักงาน *</label>
      <input class="form-input" id="soStaffName" placeholder="ชื่อ-นามสกุล ผู้ส่งมอบ / ผู้ตรวจ" style="margin-bottom:8px">
      <button class="btn btn-outline" style="width:100%;justify-content:center" onclick="openSigPad('staff')">✏️ แตะเพื่อเซ็นชื่อผู้ส่งมอบ</button>
      <div id="staffSigPreviewWrap" class="sig-preview-wrap">
        <img id="staffSigPreview" src="" alt="ลายเซ็นผู้ส่งมอบ">
        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="clearSignatureAndPreview('staff')">🗑️ ลบลายเซ็น</button>
      </div>
      <span id="staffSigStatus" class="sig-status"></span>
    </div>

    <!-- ── ผู้รับมอบ (Owner) ──────────────────── -->
    <div class="sig-card" style="margin-bottom:14px">
      <label class="form-label" style="font-size:12px;font-weight:700;color:#1e3a8a">🏠 ผู้รับมอบ / เจ้าของ *</label>
      <input class="form-input" id="soOwnerName" placeholder="ชื่อ-นามสกุล ผู้รับมอบ / เจ้าของ" style="margin-bottom:8px">
      <div style="margin-bottom:8px">
        <label class="form-label" style="font-size:11px">ผลที่ยอมรับ *</label>
        <select class="form-select" id="soAcceptedResult">
          <option value="">— เลือกผลที่ยอมรับ —</option>
          <option value="pass">✅ ผ่าน — รับมอบห้องปกติ</option>
          <option value="conditional_pass">⚠️ ผ่านมีเงื่อนไข — รับโดยมีเงื่อนไข</option>
          <option value="fail">❌ ไม่ผ่าน (บันทึกปัญหา)</option>
        </select>
      </div>
      <button id="sigSignBtn" class="btn btn-outline" style="width:100%;justify-content:center" onclick="openSigPad('owner')">✏️ แตะเพื่อเซ็นชื่อผู้รับมอบ</button>
      <div id="sigPreviewWrap" class="sig-preview-wrap">
        <img id="sigPreview" src="" alt="ลายเซ็นผู้รับมอบ">
        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="clearSignatureAndPreview('owner')">🗑️ ลบลายเซ็น</button>
      </div>
      <span id="sigStatus" class="sig-status"></span>
    </div>

    <!-- ── ผู้ตรวจสอบร่วม (Third Party Witnesses) ─── -->
    <div style="margin-bottom:14px">
      <label class="form-label" style="font-size:12px;font-weight:700;color:#1e3a8a">🔍 ผู้ตรวจสอบร่วม (Third Party) — ไม่บังคับ</label>
      <div id="witnessListContainer"></div>
      <button class="btn btn-outline btn-sm" onclick="addWitness()" style="width:100%;margin-top:8px;border-style:dashed">+ เพิ่มผู้ตรวจสอบร่วม</button>
    </div>

    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap">
      <button class="btn btn-outline btn-sm" onclick="closeSignOff()">ยกเลิก</button>
      <button class="btn btn-success" id="signOffConfirmBtn" onclick="confirmSignOff()">🤝 ยืนยันการรับมอบ</button>
    </div>
  </div>
</div>`;

if (src.includes(OLD_SIGNOFF_OVERLAY)) {
  src = src.replace(OLD_SIGNOFF_OVERLAY, NEW_SIGNOFF_OVERLAY);
  console.log('B. sign-off overlay HTML rebuilt');
} else {
  console.warn('B. sign-off overlay: exact match not found — trying index search');
  const start = src.indexOf('<div class="confirm-overlay" id="signOffOverlay">');
  if (start !== -1) {
    // Find the end of the overlay by counting div depth
    let depth = 0, i = start, end = -1;
    while (i < src.length) {
      if (src.slice(i, i + 4) === '<div') depth++;
      else if (src.slice(i, i + 6) === '</div>') { depth--; if (depth === 0) { end = i + 6; break; } }
      i++;
    }
    if (end !== -1) {
      src = src.slice(0, start) + NEW_SIGNOFF_OVERLAY + src.slice(end);
      console.log('B. sign-off overlay rebuilt via index search');
    }
  }
}

// ── C. Add third-party state variables ───────────────────────────────────
const OLD_SIG_STATE = `let sigTarget = 'owner';
let ownerSignatureBlob = null;
let ownerSignatureDataUrl = '';
let staffSignatureBlob = null;
let staffSignatureDataUrl = '';`;

const NEW_SIG_STATE = `let sigTarget = 'owner';
let sigThirdIdx = -1;            // index into thirdPartySigs when signing third party
let ownerSignatureBlob = null;
let ownerSignatureDataUrl = '';
let staffSignatureBlob = null;
let staffSignatureDataUrl = '';
let thirdPartySigs = [];          // [{name, dataUrl, blob}] — dynamic witnesses`;

src = src.replace(OLD_SIG_STATE, NEW_SIG_STATE);
console.log('C. third-party state variables added');

// ── D. Update openSigPad to support 'third' target ───────────────────────
const OLD_OPEN_SIG = `function openSigPad(target = 'owner') {
  sigTarget = target === 'staff' ? 'staff' : 'owner';
  const title = document.querySelector('#sigPadHeader h3');
  if (title) title.textContent = sigTarget === 'staff' ? 'Sender / Staff Signature' : 'Receiver / Owner Signature';
  lockSigPadScroll();
  document.getElementById('sigPadOverlay').classList.add('active');
  requestAnimationFrame(initSigPad);
}`;

const NEW_OPEN_SIG = `function openSigPad(target, thirdIdx) {
  if (target === 'staff') { sigTarget = 'staff'; sigThirdIdx = -1; }
  else if (target === 'third' && typeof thirdIdx === 'number') { sigTarget = 'third'; sigThirdIdx = thirdIdx; }
  else { sigTarget = 'owner'; sigThirdIdx = -1; }

  const titleMap = {
    staff: 'เซ็นชื่อผู้ส่งมอบ / พนักงาน',
    owner: 'เซ็นชื่อผู้รับมอบ / เจ้าของ',
    third: 'เซ็นชื่อผู้ตรวจสอบร่วม' + (sigThirdIdx >= 0 ? ' (' + (sigThirdIdx + 1) + ')' : '')
  };
  const title = document.querySelector('#sigPadHeader h3');
  if (title) title.textContent = '✏️ ' + (titleMap[sigTarget] || 'วาดลายเซ็น');
  lockSigPadScroll();
  document.getElementById('sigPadOverlay').classList.add('active');
  requestAnimationFrame(initSigPad);
}`;

src = src.replace(OLD_OPEN_SIG, NEW_OPEN_SIG);
console.log('D. openSigPad updated for third party');

// ── E. Update confirmSigPad to handle 'third' target ─────────────────────
const OLD_CONFIRM_SIG_DISPATCH = `  if (sigTarget === 'staff') {
    staffSignatureDataUrl = dataUrl;
    staffSignatureBlob = blob;
    document.getElementById('staffSigPreview').src = dataUrl;
    document.getElementById('staffSigPreviewWrap').style.display = 'block';
    document.getElementById('staffSigStatus').textContent = 'Sender signature captured';
  } else {
    ownerSignatureDataUrl = dataUrl;
    ownerSignatureBlob = blob;
    sigSignatureDataUrl = dataUrl;
    sigSignatureBlob = blob;
    document.getElementById('sigPreview').src = dataUrl;
    document.getElementById('sigPreviewWrap').style.display = 'block';
    document.getElementById('sigStatus').textContent = 'Receiver signature captured';
  }`;

const NEW_CONFIRM_SIG_DISPATCH = `  if (sigTarget === 'staff') {
    staffSignatureDataUrl = dataUrl;
    staffSignatureBlob = blob;
    document.getElementById('staffSigPreview').src = dataUrl;
    document.getElementById('staffSigPreviewWrap').style.display = 'block';
    document.getElementById('staffSigStatus').textContent = 'บันทึกลายเซ็นผู้ส่งมอบแล้ว';
  } else if (sigTarget === 'third' && sigThirdIdx >= 0) {
    if (!thirdPartySigs[sigThirdIdx]) thirdPartySigs[sigThirdIdx] = {};
    thirdPartySigs[sigThirdIdx].dataUrl = dataUrl;
    thirdPartySigs[sigThirdIdx].blob = blob;
    var wp = document.getElementById('witness-preview-wrap-' + sigThirdIdx);
    var pi = document.getElementById('witness-preview-' + sigThirdIdx);
    var st = document.getElementById('witness-status-' + sigThirdIdx);
    if (pi) pi.src = dataUrl;
    if (wp) wp.style.display = 'block';
    if (st) st.textContent = 'บันทึกลายเซ็นผู้ตรวจสอบร่วมแล้ว';
  } else {
    ownerSignatureDataUrl = dataUrl;
    ownerSignatureBlob = blob;
    sigSignatureDataUrl = dataUrl;
    sigSignatureBlob = blob;
    document.getElementById('sigPreview').src = dataUrl;
    document.getElementById('sigPreviewWrap').style.display = 'block';
    document.getElementById('sigStatus').textContent = 'บันทึกลายเซ็นผู้รับมอบแล้ว';
  }`;

src = src.replace(OLD_CONFIRM_SIG_DISPATCH, NEW_CONFIRM_SIG_DISPATCH);
console.log('E. confirmSigPad dispatch updated for third party');

// ── F. Update lockSigPadScroll to also freeze the sign-off overlay ────────
const OLD_LOCK = `function lockSigPadScroll() {
  sigPadScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  document.body.style.top = \`-\${sigPadScrollY}px\`;
  document.body.classList.add('sig-pad-open');
  document.addEventListener('touchmove', preventSigPadScroll, { passive: false });
}

function unlockSigPadScroll() {
  document.removeEventListener('touchmove', preventSigPadScroll);
  document.body.classList.remove('sig-pad-open');
  document.body.style.top = '';
  if (sigPadScrollY) window.scrollTo(0, sigPadScrollY);
}`;

const NEW_LOCK = `function lockSigPadScroll() {
  sigPadScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  document.body.style.top = '-' + sigPadScrollY + 'px';
  document.body.classList.add('sig-pad-open');
  // Also freeze the sign-off form overlay so iOS doesn't scroll it behind the sig pad
  var soBox = document.getElementById('signOffBox');
  if (soBox) soBox.style.overflow = 'hidden';
  document.addEventListener('touchmove', preventSigPadScroll, { passive: false });
}

function unlockSigPadScroll() {
  document.removeEventListener('touchmove', preventSigPadScroll);
  document.body.classList.remove('sig-pad-open');
  document.body.style.top = '';
  // Restore sign-off overlay scroll
  var soBox = document.getElementById('signOffBox');
  if (soBox) soBox.style.overflow = '';
  if (sigPadScrollY) window.scrollTo(0, sigPadScrollY);
}`;

src = src.replace(OLD_LOCK, NEW_LOCK);
console.log('F. lockSigPadScroll updated to freeze overlay behind sig pad');

// ── G. Add addWitness / removeWitness / clearWitnessSig functions ─────────
// Insert after clearSignatureAndPreview function (find its closing brace area)
const WITNESS_FNS = `
// ── Third-party witness management ───────────────────────────────────────
let _witnessCount = 0;

function addWitness() {
  var idx = thirdPartySigs.length;
  thirdPartySigs.push({ name: '', dataUrl: '', blob: null });
  _witnessCount++;
  var container = document.getElementById('witnessListContainer');
  if (!container) return;
  var card = document.createElement('div');
  card.className = 'sig-card';
  card.id = 'witness-card-' + idx;
  card.style.marginBottom = '10px';
  card.innerHTML =
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">' +
      '<input class="form-input" id="witness-name-' + idx + '" placeholder="ชื่อ-นามสกุล ผู้ตรวจสอบร่วม ' + (idx + 1) + '" style="flex:1" oninput="thirdPartySigs[' + idx + '].name=this.value">' +
      '<button class="btn btn-ghost btn-sm" onclick="removeWitness(' + idx + ')" title="ลบ">✕</button>' +
    '</div>' +
    '<button class="btn btn-outline" style="width:100%;justify-content:center" onclick="openSigPad(\'third\',' + idx + ')">✏️ เซ็นชื่อผู้ตรวจสอบร่วม ' + (idx + 1) + '</button>' +
    '<div id="witness-preview-wrap-' + idx + '" class="sig-preview-wrap">' +
      '<img id="witness-preview-' + idx + '" src="" alt="ลายเซ็น">' +
      '<button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="clearWitnessSig(' + idx + ')">🗑️ ลบลายเซ็น</button>' +
    '</div>' +
    '<span id="witness-status-' + idx + '" class="sig-status"></span>';
  container.appendChild(card);
}

function removeWitness(idx) {
  var card = document.getElementById('witness-card-' + idx);
  if (card) card.remove();
  thirdPartySigs[idx] = null; // null = removed (keep array indices stable)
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
  _witnessCount = 0;
  var c = document.getElementById('witnessListContainer');
  if (c) c.innerHTML = '';
}
`;

// Insert after the clearSignatureAndPreview closing brace, before lockSigPadScroll
const LOCK_MARKER = '\nlet sigPadScrollY = 0;';
const lockIdx = src.indexOf(LOCK_MARKER);
if (lockIdx !== -1) {
  src = src.slice(0, lockIdx) + WITNESS_FNS + src.slice(lockIdx);
  console.log('G. addWitness/removeWitness/clearWitnessSig added');
} else {
  console.warn('G. Could not find lock marker — witness functions not injected');
}

// ── H. Update openSignOff to reset witnesses ──────────────────────────────
src = src.replace(
  `document.getElementById('signOffOverlay').classList.add('active');`,
  `resetWitnesses();\n  document.getElementById('signOffOverlay').classList.add('active');`
);
console.log('H. openSignOff now resets witnesses on open');

// ── I. Update confirmSignOff to include third-party sigs ─────────────────
const OLD_SIGN_DATA = `    const signData = {
      staffName,
      ownerName,
      ownerAcceptedResult: acceptedResult,
      ownerAcceptedDefectIds: [],
      staffSignaturePath,
      staffSignatureUrl,
      ownerSignaturePath,
      ownerSignatureUrl,
      signedDeviceInfo: {
        userAgent: navigator.userAgent,
        platform: /iPhone|iPad|Android/.test(navigator.userAgent) ? 'Mobile' : 'Desktop',
        screenWidth: screen.width,
        screenHeight: screen.height
      }
    };`;

const NEW_SIGN_DATA = `    // Upload third-party witness signatures
    const witnessResults = [];
    for (var wi = 0; wi < thirdPartySigs.length; wi++) {
      var tw = thirdPartySigs[wi];
      if (!tw || !tw.blob) continue;
      var wName = (document.getElementById('witness-name-' + wi) || {}).value || tw.name || ('Witness ' + (wi + 1));
      var wSig = await uploadSignatureSafe(tw.blob, tw.dataUrl, 'witness' + wi);
      witnessResults.push({ name: wName, signatureUrl: wSig.downloadUrl || wSig.url || tw.dataUrl, signaturePath: wSig.storagePath || '' });
    }

    const signData = {
      staffName,
      ownerName,
      ownerAcceptedResult: acceptedResult,
      ownerAcceptedDefectIds: [],
      staffSignaturePath,
      staffSignatureUrl,
      ownerSignaturePath,
      ownerSignatureUrl,
      witnesses: witnessResults,
      signedDeviceInfo: {
        userAgent: navigator.userAgent,
        platform: /iPhone|iPad|Android/.test(navigator.userAgent) ? 'Mobile' : 'Desktop',
        screenWidth: screen.width,
        screenHeight: screen.height
      }
    };`;

src = src.replace(OLD_SIGN_DATA, NEW_SIGN_DATA);
console.log('I. confirmSignOff updated to upload + include witness signatures');

// ── J. Update toasts in confirmSignOff to Thai ────────────────────────────
src = src.replace("if (!staffName) return showToast('Staff name is required', 'error');",
  "if (!staffName) return showToast('กรุณากรอกชื่อผู้ส่งมอบ', 'error');");
src = src.replace("if (!ownerName) return showToast('Receiver name is required', 'error');",
  "if (!ownerName) return showToast('กรุณากรอกชื่อผู้รับมอบ', 'error');");
src = src.replace("if (!acceptedResult) return showToast('Owner accepted result is required', 'error');",
  "if (!acceptedResult) return showToast('กรุณาเลือกผลที่ผู้รับมอบยอมรับ', 'error');");
src = src.replace("if (!staffSignatureBlob) return showToast('Please capture sender signature first', 'error');",
  "if (!staffSignatureBlob) return showToast('กรุณาเซ็นชื่อผู้ส่งมอบก่อน', 'error');");
src = src.replace("if (!ownerSignatureBlob) return showToast('Please capture receiver signature first', 'error');",
  "if (!ownerSignatureBlob) return showToast('กรุณาเซ็นชื่อผู้รับมอบก่อน', 'error');");
src = src.replace("btn.textContent = 'Signing...';",
  "btn.textContent = 'กำลังบันทึก...';");
src = src.replace("showToast('Inspection signed off and locked', 'success');",
  "showToast('ลงนามรับมอบเรียบร้อย — เอกสารถูกล็อก', 'success');");
src = src.replace("btn.textContent = 'Confirm Handover';",
  "btn.textContent = 'ยืนยันการรับมอบ';");
console.log('J. confirmSignOff toasts localized to Thai');

// ── Write result ──────────────────────────────────────────────────────────
fs.writeFileSync(P, src, 'utf8');
console.log('\nDone. patch_signpad_thirdparty.js complete.');
