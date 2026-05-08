'use strict';
// fix_4bugs.js — fixes for 4 reported bugs
// Bugs fixed:
//   B1: saveDraft overwrites in-memory blob URLs + corrupts button innerHTML
//   B2: Print PDF shows no photos (same root cause as B1 + iOS gesture broken)
//   B3a: submitCurrentInspection has no finally → button stuck on success
//   B3b: openSignOff calls submitInspection() without inspection.id argument
//   B4: printOrShare Promise.then() breaks iOS gesture → print silently fails
//
// Run: node scripts/fix_4bugs.js

const fs   = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const INSP = path.join(root, 'inspect.html');

let src = fs.readFileSync(INSP, 'utf8');
let applied = 0;

function patch(label, needle, replacement) {
  if (!src.includes(needle)) {
    console.error('FAIL — needle not found: ' + label);
    console.error('       First 80 chars: ' + needle.slice(0, 80));
    process.exit(1);
  }
  src = src.replace(needle, replacement);
  applied++;
  console.log('OK  [' + applied + '] ' + label);
}

// ════════════════════════════════════════════════════════════════════════════
// B1 + B2 (root): saveDraft — preserve in-memory blob URLs after Firestore
//   normalisation strips them; also fix button innerHTML (emoji lost on reset)
// ════════════════════════════════════════════════════════════════════════════
patch(
  'B1/B2 saveDraft: blob URL preservation + innerHTML button reset',

  `async function saveDraft() {
  collectMeta();
  const btn = document.getElementById('saveDraftBtn');
  btn.disabled = true;
  btn.textContent = 'Saving...';
  document.getElementById('saveState').textContent = 'Saving...';
  try {
    inspection = await saveInspection(inspection);
    document.getElementById('saveState').textContent = 'Saved ' + new Date().toLocaleTimeString();
    showToast('Draft saved', 'success');
  } catch (e) {
    document.getElementById('saveState').textContent = 'Save failed';
    showToast('Save failed: ' + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save Draft';
  }
}`,

  `async function saveDraft() {
  collectMeta();
  const btn = document.getElementById('saveDraftBtn');
  btn.disabled = true;
  btn.innerHTML = '\u{1F4BE}<span class="btn-lbl"> Saving…</span>';
  document.getElementById('saveState').textContent = 'Saving...';
  // Snapshot transient (blob:) photo URLs before saveInspection/_normalizePhoto strips them.
  // After write, re-apply so the current session continues to show photo thumbnails.
  const _liveMap = {};
  (inspection.items || []).forEach(function(item) {
    if (Array.isArray(item.photos)) {
      _liveMap[item.id] = item.photos.map(function(p) { return Object.assign({}, p); });
    }
  });
  try {
    inspection = await saveInspection(inspection);
    // Restore blob/localUrl for photos that are still pendingUpload (no cloud URL yet)
    (inspection.items || []).forEach(function(item) {
      var origList = _liveMap[item.id] || [];
      (item.photos || []).forEach(function(p) {
        var orig = origList.find(function(x) { return x.photoId === p.photoId; });
        if (orig && !p.downloadUrl && (orig.downloadUrl || orig.localUrl || orig.previewUrl)) {
          p.downloadUrl = orig.downloadUrl || orig.localUrl || orig.previewUrl || '';
          p.url         = p.downloadUrl;
          p.localUrl    = orig.localUrl  || orig.downloadUrl || '';
          p.previewUrl  = orig.previewUrl || '';
        }
      });
    });
    document.getElementById('saveState').textContent = 'Saved ' + new Date().toLocaleTimeString();
    showToast('Draft saved', 'success');
  } catch (e) {
    document.getElementById('saveState').textContent = 'Save failed';
    showToast('Save failed: ' + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '\u{1F4BE}<span class="btn-lbl"> Save</span>';
  }
}`
);

// ════════════════════════════════════════════════════════════════════════════
// B3a: submitCurrentInspection — add finally so button never stays stuck
// ════════════════════════════════════════════════════════════════════════════
patch(
  'B3a submitCurrentInspection: add finally block, remove catch re-enable',

  `  try {
    inspection = await saveInspection(inspection);
    const res = await submitInspection(inspection.id);
    // Reload inspection to get server-written workflowStatus + counts
    const refreshed = await getInspectionById(inspection.id);
    if (refreshed) inspection = refreshed;
    updateProgress();
    const defectMsg = res.defectCount > 0 ? \` · \${res.defectCount} defect(s) created\` : '';
    showToast(\`Submitted: \${res.overallResult}\${defectMsg}\`, 'success');
    // Stay on page so manager can sign off immediately
  } catch (e) {
    showToast('Submit failed: ' + e.message, 'error');
    btn.disabled = false;
    btn.textContent = 'Submit';
  }
}`,

  `  try {
    inspection = await saveInspection(inspection);
    const res = await submitInspection(inspection.id);
    // Reload inspection to get server-written workflowStatus + counts
    const refreshed = await getInspectionById(inspection.id);
    if (refreshed) inspection = refreshed;
    updateProgress();
    const defectMsg = res.defectCount > 0 ? \` · \${res.defectCount} defect(s) created\` : '';
    showToast(\`Submitted: \${res.overallResult}\${defectMsg}\`, 'success');
    // Stay on page so manager can sign off immediately
  } catch (e) {
    showToast('Submit failed: ' + e.message, 'error');
  } finally {
    // Always re-enable; updateProgress() hides the button once workflowStatus != draft
    btn.disabled = false;
    btn.textContent = 'Submit';
  }
}`
);

// ════════════════════════════════════════════════════════════════════════════
// B3b: openSignOff — submitInspection called without inspection.id
// ════════════════════════════════════════════════════════════════════════════
patch(
  'B3b openSignOff: pass inspection.id to submitInspection()',
  'submitInspection && submitInspection().then(function() { _openSignOffDialog(); })',
  'submitInspection && submitInspection(inspection.id).then(function() { _openSignOffDialog(); })'
);

// ════════════════════════════════════════════════════════════════════════════
// B4: printOrShare — iOS path must NOT use Promise.then() (breaks gesture chain)
// ════════════════════════════════════════════════════════════════════════════
patch(
  'B4 printOrShare: iOS synchronous print path, desktop waits for images (4 s)',

  `function printOrShare() {
  buildPrintDoc();
  // Double RAF keeps us inside the user-gesture window required by iOS print.
  // After paint, waitForPrintImages() waits up to 2 s for evidence photos
  // (Firebase Storage / data-url) to finish loading before the dialog opens.
  var _isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  requestAnimationFrame(function() {
    requestAnimationFrame(function() {
      waitForPrintImages(2000).then(function() {
        if (_isIOS) {
          showToast('กด Share → Save to Files หรือ Print เพื่อบันทึก PDF', 'success');
        }
        window.print();
        setTimeout(function() {
          var pd = document.getElementById('printDoc');
          if (pd) pd.innerHTML = '';
        }, 3000);
      });
    });
  });
}`,

  `function printOrShare() {
  buildPrintDoc();
  // Double RAF keeps us inside the iOS user-gesture window for window.print().
  var _isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  requestAnimationFrame(function() {
    requestAnimationFrame(function() {
      if (_isIOS) {
        // iOS Safari suppresses window.print() if called from a Promise .then()
        // because that breaks the synchronous gesture chain. Print immediately
        // after the double-RAF repaint — do NOT wait for images here.
        showToast('กด Share → Save to Files หรือ Print เพื่อบันทึก PDF', 'success');
        window.print();
        setTimeout(function() {
          var pd = document.getElementById('printDoc');
          if (pd) pd.innerHTML = '';
        }, 3000);
      } else {
        // Desktop / Android: wait up to 4 s for Firebase Storage CDN images.
        waitForPrintImages(4000).then(function() {
          window.print();
          setTimeout(function() {
            var pd = document.getElementById('printDoc');
            if (pd) pd.innerHTML = '';
          }, 3000);
        });
      }
    });
  });
}`
);

// ════════════════════════════════════════════════════════════════════════════
// VERSION BUMP
// ════════════════════════════════════════════════════════════════════════════
const OLD_VER = 'v=20260508-ui-fix';
const NEW_VER = 'v=20260508-bugfix4';
let vCount = 0;
while (src.includes(OLD_VER)) { src = src.replace(OLD_VER, NEW_VER); vCount++; }
if (vCount) console.log('OK  [v] version bump: ' + vCount + ' occurrence(s) -> ' + NEW_VER);

// ════════════════════════════════════════════════════════════════════════════
// SAVE
// ════════════════════════════════════════════════════════════════════════════
fs.writeFileSync(INSP, src, 'utf8');
console.log('\ninspect.html saved — size: ' + src.length + ' bytes');
console.log('Patches applied: ' + applied);
