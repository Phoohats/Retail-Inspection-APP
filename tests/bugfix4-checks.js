'use strict';
// tests/bugfix4-checks.js — regression tests for 4 reported bugs
// Run: node tests/bugfix4-checks.js

const fs   = require('fs');
const path = require('path');
const inspectSrc = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');
const legacyPrintSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'print', 'legacyBrowserPrint.js'), 'utf8');
const src = inspectSrc + '\n' + legacyPrintSrc;

const results = [];
function check(id, cond, passMsg, failMsg) {
  if (cond) results.push({ ok: true,  msg: `PASS: ${id}: ${passMsg}` });
  else       results.push({ ok: false, msg: `FAIL: ${id}: ${failMsg}` });
}

// ─── B1/B2: saveDraft blob URL preservation ───────────────────────────────
const sdIdx = src.indexOf('async function saveDraft(opts = {})');
const sdEnd  = src.indexOf('\nasync function submitCurrentInspection()', sdIdx);
const sdBlock = src.slice(sdIdx, sdEnd);

check('B1-liveMap',    sdBlock.includes('_liveMap'),                       '_liveMap snapshot created before saveInspection',        '_liveMap missing — blob URLs not preserved');
// 2026-05-17: photo-restore logic was extracted into _reapplyLivePhotoMap()
// helper to avoid duplicating it between saveDraft and the new background
// cloud-sync path. Look at the whole file, not just the saveDraft body.
check('B1-restore',    src.includes('orig && !p.downloadUrl'),             'blob URLs restored after saveInspection if missing',     'restore condition not found');
check('B1-byPhotoId',  src.includes('x.photoId === p.photoId'),            'photos matched by photoId (not fragile index)',           'photoId match missing — restoration unreliable');
check('B1-innerHTML',  sdBlock.includes('btn.innerHTML'),                  'btn.innerHTML used (emoji preserved on reset)',           'btn.textContent used — emoji icon will be destroyed on save');
check('B1-noTextCont', !sdBlock.includes("btn.textContent = 'Save Draft'"),'btn.textContent Save Draft not present',                 "btn.textContent 'Save Draft' still present — will destroy emoji");
check('B1-finally',    sdBlock.includes('} finally {'),                    'finally block present in saveDraft',                     'no finally block — button may stay disabled on error');

// ─── B3a: submit-flow finally / button-recovery ────────────────────────────
// The submit flow has moved into the modal handler onSubmitConfirm(). The
// "button never stuck" guarantee is now provided by the operationLock —
// clearOperationLock() runs in `finally` and re-enables every primary button
// via applyLockToButtons(false). We assert the structural equivalent.
const siIdx   = src.indexOf('async function onSubmitConfirm(');
const siEnd   = src.indexOf('\nfunction _resetStepper(', siIdx);
const siBlock = siIdx >= 0 ? src.slice(siIdx, siEnd > siIdx ? siEnd : siIdx + 4000) : '';

check('B3a-finally',    siBlock.includes('} finally {'),                                  'finally block in onSubmitConfirm',                       'no finally — button stuck on success');
check('B3a-reenable',   siBlock.includes('clearOperationLock()'),                         'lock cleared in finally so all buttons re-enable',       'clearOperationLock() missing from finally');
check('B3a-noDup',      (siBlock.match(/clearOperationLock\(\)/g) || []).length === 1,    'clearOperationLock() appears exactly once (in finally)', 'duplicate clearOperationLock() — catch still has manual re-enable');

// ─── B3b: openSignOff passes inspection.id ─────────────────────────────────
// 2026-05-18: submitInspection now accepts an opts arg too, so accept both
// the legacy `submitInspection(inspection.id)` shape and the new
// `submitInspection(inspection.id, { inspectionOverride: inspection })`.
check('B3b-inspId',  src.includes('submitInspection(inspection.id)') || /submitInspection\(inspection\.id,\s*\{\s*inspectionOverride:\s*inspection\s*\}\)/.test(src),    'submitInspection called with inspection.id',   'submitInspection() called without id — Commit always fails in draft');
check('B3b-noBlank', !src.includes('submitInspection && submitInspection().then'), 'no bare submitInspection() without id',    'bare submitInspection() still present');

// ─── B4: legacy print fallback retains iOS-sync vs desktop-async split ────
// Note: printOrShare is now PDF-based (PdfReport.generateInspectionPdfBlob).
// The old window.print() iOS gesture-chain logic moved into _legacyBrowserPrint
// and only fires when pdfmake fails. We still assert it stays correct so a
// future refactor doesn't break the emergency fallback.
const prIdx   = src.indexOf('function _legacyBrowserPrint()');
const prEnd   = src.indexOf('\nfunction _releasePrintLock(', prIdx);
const prBlock = prIdx >= 0 ? src.slice(prIdx, prEnd > prIdx ? prEnd : prIdx + 4000) : '';

const iosIdx  = prBlock.indexOf('if (detect.isIOS)');
const elseIdx = prBlock.indexOf('} else {', iosIdx);
const iosPath    = iosIdx >= 0 ? prBlock.slice(iosIdx, elseIdx > iosIdx ? elseIdx : iosIdx + 2000) : '';
const desktopPath = elseIdx >= 0 ? prBlock.slice(elseIdx) : '';

check('B4-isBranch',    prBlock.includes('if (detect.isIOS)'),                        'iOS branch exists in _legacyBrowserPrint',         'no detect.isIOS branch');
check('B4-iosNoThen',   !iosPath.includes('.then(function()'),                        'iOS path has no Promise .then() before print',     'iOS path uses .then() — gesture chain broken on iOS');
check('B4-iosPrintSync',iosPath.includes('window.print()'),                           'iOS calls window.print() synchronously',           'iOS does not call window.print()');
check('B4-desktopWait', desktopPath.includes('waitForPrintImages(4000)'),             'desktop waits 4s for images',                      'waitForPrintImages(4000) not found in desktop path');
check('B4-desktopThen', /\.then\(function\s*\(/.test(desktopPath),                    'desktop uses .then() after image wait',            'desktop .then() not found');

// ─── SUMMARY ───────────────────────────────────────────────────────────────
const passed = results.filter(r => r.ok).length;
const failed = results.filter(r => !r.ok).length;
results.forEach(r => console.log(r.msg));
console.log(`\n${results.length} checks — ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
