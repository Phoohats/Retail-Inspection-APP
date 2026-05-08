'use strict';
// tests/bugfix4-checks.js — regression tests for 4 reported bugs
// Run: node tests/bugfix4-checks.js

const fs   = require('fs');
const path = require('path');
const src  = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');

const results = [];
function check(id, cond, passMsg, failMsg) {
  if (cond) results.push({ ok: true,  msg: `PASS: ${id}: ${passMsg}` });
  else       results.push({ ok: false, msg: `FAIL: ${id}: ${failMsg}` });
}

// ─── B1/B2: saveDraft blob URL preservation ───────────────────────────────
const sdIdx = src.indexOf('async function saveDraft()');
const sdEnd  = src.indexOf('\nasync function submitCurrentInspection()', sdIdx);
const sdBlock = src.slice(sdIdx, sdEnd);

check('B1-liveMap',    sdBlock.includes('_liveMap'),                       '_liveMap snapshot created before saveInspection',        '_liveMap missing — blob URLs not preserved');
check('B1-restore',    sdBlock.includes('orig && !p.downloadUrl'),         'blob URLs restored after saveInspection if missing',     'restore condition not found');
check('B1-byPhotoId',  sdBlock.includes('x.photoId === p.photoId'),        'photos matched by photoId (not fragile index)',           'photoId match missing — restoration unreliable');
check('B1-innerHTML',  sdBlock.includes('btn.innerHTML'),                  'btn.innerHTML used (emoji preserved on reset)',           'btn.textContent used — emoji icon will be destroyed on save');
check('B1-noTextCont', !sdBlock.includes("btn.textContent = 'Save Draft'"),'btn.textContent Save Draft not present',                 "btn.textContent 'Save Draft' still present — will destroy emoji");
check('B1-finally',    sdBlock.includes('} finally {'),                    'finally block present in saveDraft',                     'no finally block — button may stay disabled on error');

// ─── B3a: submitCurrentInspection finally block ────────────────────────────
const siIdx   = src.indexOf('async function submitCurrentInspection()');
const siEnd   = src.indexOf('\nfunction findItem(', siIdx);
const siBlock = src.slice(siIdx, siEnd);

check('B3a-finally',    siBlock.includes('} finally {'),                              'finally block in submitCurrentInspection',               'no finally — button stuck on success');
check('B3a-reenable',   siBlock.includes('btn.disabled = false'),                     'btn re-enabled in finally',                             'btn.disabled = false missing');
check('B3a-noDup',      (siBlock.match(/btn\.disabled = false/g) || []).length === 1, 'btn.disabled = false appears exactly once (in finally)', 'duplicate btn.disabled = false — catch still has manual re-enable');

// ─── B3b: openSignOff passes inspection.id ─────────────────────────────────
check('B3b-inspId',  src.includes('submitInspection(inspection.id)') || src.includes("submitInspection(inspection.id), 15000, 'submit before commit'"),    'submitInspection called with inspection.id',   'submitInspection() called without id — Commit always fails in draft');
check('B3b-noBlank', !src.includes('submitInspection && submitInspection().then'), 'no bare submitInspection() without id',    'bare submitInspection() still present');

// ─── B4: printOrShare iOS sync vs desktop async ────────────────────────────
const prIdx   = src.indexOf('function printOrShare()');
const prEnd   = src.indexOf('\nfunction isMobilePrintDevice()', prIdx);
const prBlock = src.slice(prIdx, prEnd);

const iosIdx  = prBlock.indexOf('if (_isIOS)');
const elseIdx = prBlock.indexOf('} else {', iosIdx);
const iosPath    = prBlock.slice(iosIdx, elseIdx);
const desktopPath = prBlock.slice(elseIdx);

check('B4-isBranch',    prBlock.includes('if (_isIOS)'),                              'iOS branch exists in printOrShare',             'no _isIOS branch');
check('B4-iosNoThen',   !iosPath.includes('.then(function()'),                        'iOS path has no Promise .then() before print',  'iOS path uses .then() — gesture chain broken on iOS');
check('B4-iosPrintSync',iosPath.includes('window.print()'),                           'iOS calls window.print() synchronously',         'iOS does not call window.print()');
check('B4-desktopWait', desktopPath.includes('waitForPrintImages(4000)'),             'desktop waits 4s for images',                   'waitForPrintImages(4000) not found in desktop path');
check('B4-desktopThen', desktopPath.includes('.then(function()'),                     'desktop uses .then() after image wait',         'desktop .then() not found');

// ─── SUMMARY ───────────────────────────────────────────────────────────────
const passed = results.filter(r => r.ok).length;
const failed = results.filter(r => !r.ok).length;
results.forEach(r => console.log(r.msg));
console.log(`\n${results.length} checks — ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
