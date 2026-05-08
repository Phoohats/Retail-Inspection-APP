#!/usr/bin/env python3
# fix_4bugs.py — apply all 4 bug fixes to inspect.html
# Run: python scripts/fix_4bugs.py

import os, sys

ROOT = os.path.join(os.path.dirname(__file__), '..')
INSP = os.path.join(ROOT, 'inspect.html')

src = open(INSP, encoding='utf-8').read()
applied = 0

def patch(label, needle, replacement):
    global src, applied
    if needle not in src:
        print(f'FAIL — needle not found: {label}')
        print(f'       First 80 chars: {needle[:80]}')
        sys.exit(1)
    src = src.replace(needle, replacement, 1)
    applied += 1
    print(f'OK  [{applied}] {label}')

# ══════════════════════════════════════════════════════════════════
# B1 + B2 root: saveDraft — preserve blob URLs after Firestore save
#   + fix btn.textContent → btn.innerHTML (emoji was destroyed)
# ══════════════════════════════════════════════════════════════════
OLD_SAVEDRAFT = """async function saveDraft() {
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
}"""

NEW_SAVEDRAFT = """async function saveDraft() {
  collectMeta();
  const btn = document.getElementById('saveDraftBtn');
  btn.disabled = true;
  btn.innerHTML = '\U0001F4BE<span class="btn-lbl"> Saving…</span>';
  document.getElementById('saveState').textContent = 'Saving...';
  // Snapshot in-memory photo URLs (blob:/localUrl) before saveInspection()
  // calls _normalizePhoto() which strips them for Firestore safety.
  // After write completes we restore them so thumbnails keep showing.
  const _liveMap = {};
  (inspection.items || []).forEach(function(item) {
    if (Array.isArray(item.photos)) {
      _liveMap[item.id] = item.photos.map(function(p) { return Object.assign({}, p); });
    }
  });
  try {
    inspection = await saveInspection(inspection);
    // Re-apply transient preview URLs for photos that have no cloud URL yet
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
    btn.innerHTML = '\U0001F4BE<span class="btn-lbl"> Save</span>';
  }
}"""

patch('B1/B2 saveDraft: blob URL preservation + innerHTML emoji restore', OLD_SAVEDRAFT, NEW_SAVEDRAFT)

# ══════════════════════════════════════════════════════════════════
# B3a: submitCurrentInspection — add finally so btn never stays stuck
# ══════════════════════════════════════════════════════════════════
OLD_SUBMIT_CATCH = """  } catch (e) {
    showToast('Submit failed: ' + e.message, 'error');
    btn.disabled = false;
    btn.textContent = 'Submit';
  }
}

function findItem(itemId) {"""

NEW_SUBMIT_CATCH = """  } catch (e) {
    showToast('Submit failed: ' + e.message, 'error');
  } finally {
    // Always re-enable; updateProgress() hides the button when workflowStatus != draft
    btn.disabled = false;
    btn.textContent = 'Submit';
  }
}

function findItem(itemId) {"""

patch('B3a submitCurrentInspection: finally block (button never stuck)', OLD_SUBMIT_CATCH, NEW_SUBMIT_CATCH)

# ══════════════════════════════════════════════════════════════════
# B3b: openSignOff — submitInspection() called without inspection.id
# ══════════════════════════════════════════════════════════════════
OLD_SIGN_SUBMIT = 'submitInspection && submitInspection().then(function() { _openSignOffDialog(); })'
NEW_SIGN_SUBMIT = 'submitInspection && submitInspection(inspection.id).then(function() { _openSignOffDialog(); })'

patch('B3b openSignOff: pass inspection.id to submitInspection()', OLD_SIGN_SUBMIT, NEW_SIGN_SUBMIT)

# ══════════════════════════════════════════════════════════════════
# B4: printOrShare — iOS must NOT use Promise.then() (breaks gesture)
# ══════════════════════════════════════════════════════════════════
OLD_PRINT = """function printOrShare() {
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
}"""

NEW_PRINT = """function printOrShare() {
  buildPrintDoc();
  // Double RAF keeps us in the iOS gesture window for window.print().
  var _isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  requestAnimationFrame(function() {
    requestAnimationFrame(function() {
      if (_isIOS) {
        // iOS Safari suppresses window.print() when called from a Promise .then()
        // because the async callback is outside the synchronous gesture chain.
        // Print immediately after the double-RAF repaint — no image-wait here.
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
}"""

patch('B4 printOrShare: iOS sync path (no Promise.then), desktop waits 4s', OLD_PRINT, NEW_PRINT)

# ══════════════════════════════════════════════════════════════════
# VERSION BUMP
# ══════════════════════════════════════════════════════════════════
OLD_VER = 'v=20260508-ui-fix'
NEW_VER = 'v=20260508-bugfix4'
count = src.count(OLD_VER)
src = src.replace(OLD_VER, NEW_VER)
print(f'OK  [v] version bump: {count} occurrence(s) -> {NEW_VER}')

# ══════════════════════════════════════════════════════════════════
# SAVE
# ══════════════════════════════════════════════════════════════════
open(INSP, 'w', encoding='utf-8').write(src)
print(f'\ninspect.html saved — {len(src)} bytes, {applied} patches applied')
