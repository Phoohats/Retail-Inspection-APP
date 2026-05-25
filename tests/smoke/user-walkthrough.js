'use strict';
// User-tester walkthrough: contract-check the 4 reported iPhone bugs
// are addressed end-to-end in the deployed code.

const fs = require('fs');
const inspect = fs.readFileSync('inspect.html', 'utf8');
// 2026-05-19 Phase 2: read all 5 firestore modules as one corpus
const firestore = ['firestore.js','firestore-units.js','firestore-defects.js','firestore-inspections.js','firestore-finals.js']
  .map(f => fs.readFileSync('src/data/' + f, 'utf8'))
  .join('\n\n/* === module boundary === */\n\n');
const firebaseConfig = fs.readFileSync('src/config/firebase.js', 'utf8');

const tests = [];
function t(id, ok, note) { tests.push({ id, ok, note }); }

// ─── Bug 1: Back to Edit hangs ────────────────────────────────────────
t('B1.unlock-has-15s-inner-timeout',
  /unlock inspection write/.test(firestore) && /_queueWithTimeout\([\s\S]{0,200},\s*15000,\s*['"]unlock inspection write/.test(firestore),
  'unlockInspection wraps the .set() in _queueWithTimeout(15s) so the SDK can never hang the UI');

t('B1.unlock-verifies-after-timeout',
  /unlockInspection[\s\S]{0,2500}verifiedAfterTimeout/.test(firestore),
  'unlockInspection re-reads on timeout and accepts success if cloud actually flipped to draft');

t('B1.unlock-lock-released-on-failure',
  /confirmUnlockEdit[\s\S]{0,2000}finally\s*\{[\s\S]{0,200}clearOperationLock\(\)/.test(inspect),
  'confirmUnlockEdit always clears the operation lock in finally — no permanent UI hang');

// ─── Bug 2: Review & Sign stuck at Submitted ──────────────────────────
t('B2.long-polling-for-iphone-line-webview',
  /FIREBASE_WEBVIEW_UA\s*=[\s\S]{0,400}iPhone/.test(firebaseConfig) &&
  /experimentalForceLongPolling:\s*FIREBASE_WEBVIEW_UA/.test(firebaseConfig),
  'firebase.js forces long-polling transport for iPhone/LINE/FB/IG WebView');

t('B2.persistence-skipped-on-iphone',
  /if\s*\(FIREBASE_WEBVIEW_UA\)\s*\{[\s\S]{0,300}else\s*\{\s*db\.enablePersistence/.test(firebaseConfig),
  'firebase.js skips IndexedDB persistence for iPhone (the stuck-state source)');

t('B2.submit-inner-30s-fits-90s-outer',
  /CLOUD_SUBMIT_TIMEOUT_MS\s*=\s*90000/.test(inspect) &&
  /saveInspection\(inspection,\s*\{\s*strict:\s*true,\s*timeoutMs:\s*30000\s*\}\)/.test(firestore),
  'CLOUD_SUBMIT_TIMEOUT_MS=90000 outer, inner saveInspection 30000 → recovery has 60s margin');

t('B2.submit-verifies-after-timeout',
  /catch\s*\(e\)\s*\{\s*const latest = await getInspectionById\(inspectionId\)[\s\S]{0,300}workflowStatus\s*===\s*'submitted'/.test(firestore),
  'submitInspection re-reads on timeout and accepts success if cloud already shows submitted');

t('B2.unit-status-now-best-effort',
  /unitStatusSynced\s*=\s*true[\s\S]{0,800}catch\s*\(e\)\s*\{[\s\S]{0,400}unitStatusSynced\s*=\s*false/.test(firestore),
  'unit-status follow-up is best-effort — its failure does not block submit success');

// ─── Bug 3: Sign pad full-screen drawing area ─────────────────────────
// 2026-05-19: viewport no longer globally blocks zoom (accessibility).
// The sigPad bug is now handled at the canvas/release-strip layer instead.
t('B3.viewport-allows-zoom',
  !/<meta name="viewport"[^>]*user-scalable=no/.test(inspect),
  'viewport meta no longer disables global zoom — accessibility restored');

t('B3.sigPadBody-explicit-height',
  /#sigPadBody\s*\{[^}]*height:\s*calc\(100dvh\s*-\s*132px\)/.test(inspect),
  '#sigPadBody is anchored to viewport-minus-chrome so the canvas cannot bleed past footer');

t('B3.sigPadFooter-zindex-protection',
  /#sigPadFooter\s*\{[^}]*z-index:\s*3[^}]*background:\s*#fff/.test(inspect),
  '#sigPadFooter has z-index:3 and white bg — confirm button always above and opaque');

t('B3.canvas-touch-action-none',
  /#sigPadCanvas\s*\{[^}]*touch-action:\s*none/.test(inspect),
  'canvas captures touch — combined with bounded #sigPadBody, swipes outside the canvas reach the footer');

// ─── Bug 4: Sign-off failed despite signatures saved ──────────────────
t('B4.signoff-uses-small-merge-patch',
  /signOffInspection[\s\S]{0,2000}set\(patch,\s*\{\s*merge:\s*true\s*\}\)/.test(firestore),
  'signOffInspection writes a small merge patch (not full saveInspection) — smaller payload, faster ACK');

t('B4.signoff-inner-20s-fits-40s-outer',
  /CLOUD_SIGNOFF_TIMEOUT_MS\s*=\s*40000/.test(inspect) &&
  /_queueWithTimeout\([\s\S]{0,200},\s*20000,\s*['"]sign-off write['"]/.test(firestore),
  'sign-off outer 40s, inner 20s → 20s margin for verify-after-timeout');

t('B4.signoff-verifies-after-timeout',
  /signOffInspection[\s\S]{0,3000}getInspectionById\(inspectionId\)[\s\S]{0,200}\(latest\.workflowStatus === 'signed'\s*\|\|\s*latest\.isFinal\)/.test(firestore),
  'sign-off re-reads on timeout and accepts success if cloud already shows signed/isFinal');

t('B4.signoff-preflight-refresh-in-confirmSignOff',
  /confirmSignOff[\s\S]{0,800}getInspectionById\(inspection\.id\)[\s\S]{0,200}workflowStatus !== 'submitted'/.test(inspect),
  'confirmSignOff() refreshes from cloud before rejecting — handles stale-local case');

t('B4.signoff-openSignOff-blocks-if-not-submitted',
  /_openSignOffDialog[\s\S]{0,500}workflowStatus !== 'submitted'[\s\S]{0,200}Review & Sign/.test(inspect),
  '_openSignOffDialog blocks open if not submitted — prevents reaching the sign panel in wrong state');

t('B4.signoff-always-returns-to-room-list',
  /Sign-off is a terminal user action/.test(inspect)
    && /setTimeout\(\(\)\s*=>\s*location\.href\s*=\s*'index\.html',\s*1000\)/.test(inspect)
    && !/auto Start Next Round failed/.test(inspect),
  'after a successful sign-off the user returns to index.html instead of staying on the sign-off screen or auto-starting another round');

// ─── 2026-05-19: post-fix invariants ──────────────────────────────────
// Sign pad: viewport unlocked (zoom allowed) + release strip exists
t('R1.viewport-zoom-allowed-again',
  !/maximum-scale=1\.0[^>]*user-scalable=no/.test(inspect),
  'viewport meta no longer blocks pinch-zoom globally — accessibility restored');

t('R1.sigpad-release-strip-exists',
  /id="sigPadReleaseStrip"/.test(inspect) && /#sigPadReleaseStrip\s*\{[^}]*touch-action:\s*pinch-zoom/.test(inspect),
  '#sigPadReleaseStrip provides a 56 px non-draw zone that accepts pinch-zoom');

t('R1.canvas-inside-bounded-drawWrap',
  /id="sigPadDrawWrap"/.test(inspect) &&
  /#sigPadDrawWrap\s*\{[^}]*height:\s*min\(45%,\s*300px\)/.test(inspect),
  'canvas lives inside #sigPadDrawWrap (height capped at 300px / 45% of body) — upper half only, leaving lower half for pinch-zoom');

// Defense in depth: item edits refused when not editable
t('R2.isInspectionEditable-helper',
  /function _isInspectionEditable\(\)/.test(inspect) && /workflowStatus !== 'draft'/.test(inspect),
  'helper _isInspectionEditable() exists and gates on workflowStatus');

t('R2.setResult-guarded',
  /function setResult[\s\S]{0,200}_isInspectionEditable\(\)/.test(inspect),
  'setResult refuses when not editable');

t('R2.handlePhoto-guarded',
  /handlePhoto\(itemId,\s*input\)\s*\{[\s\S]{0,300}_isInspectionEditable\(\)/.test(inspect),
  'handlePhoto refuses when not editable');

t('R2.addCustomItem-guarded',
  /addCustomItem\(\)\s*\{[\s\S]{0,300}_isInspectionEditable\(\)/.test(inspect),
  'addCustomItem refuses when not editable');

// confirmSignOff always refreshes
t('R3.confirmSignOff-always-refresh',
  /confirmSignOff[\s\S]{0,400}if\s*\(inspection\s*&&\s*inspection\.id\)\s*\{[\s\S]{0,200}getInspectionById\(inspection\.id\)/.test(inspect),
  'confirmSignOff refreshes from cloud BEFORE the status check, not only when local says not-submitted');

// submitInspection revision check
t('R4.submitInspection-revision-check',
  /draftRevision[\s\S]{0,400}draftRevision[\s\S]{0,400}Replay user.s item-level intent/.test(firestore) ||
  /draftRevision\s*\|\|\s*0[\s\S]{0,200}draftRevision\s*\|\|\s*0/.test(firestore),
  'submitInspection compares cloud draftRevision vs override to detect multi-device staleness');

// ─── Cross-cutting invariants ─────────────────────────────────────────
t('X.budget-invariant-enforced-by-test',
  /outer-budget-covers-inner-stack/.test(fs.readFileSync('tests/photo-queue-checks.js', 'utf8')),
  'photo-queue-checks.js has the budget invariant test (CI will catch outer < inner regression)');

// Parse the live JS-module cache key out of inspect.html (the most
// recent firestore.js bump) so the test doesn't need updating every
// time we cache-bump.
const _liveKey = (inspect.match(/src\/data\/firestore\.js\?v=(2026[0-9-]+[a-z-]+)/) || [])[1] || 'unknown';
t('X.cache-key-bumped-on-all-pages',
  ['dashboard.html', 'defects.html', 'index.html', 'inspect.html', 'manager.html'].every(f =>
    fs.readFileSync(f, 'utf8').includes('v=' + _liveKey)),
  'all 5 HTML pages share cache key v=' + _liveKey);

t('X.no-stale-cache-keys-remaining',
  ['dashboard.html', 'defects.html', 'index.html', 'inspect.html', 'manager.html'].every(f => {
    const s = fs.readFileSync(f, 'utf8');
    const keys = new Set((s.match(/v=2026[0-9-]+[a-z-]+/g) || []).filter(k => k !== 'v=' + _liveKey && k !== 'v=20260518-bottomnav'));
    return keys.size === 0;
  }),
  'no stale cache keys remain (besides the static bottomnav CSS key which is allowed to lag)');

// ─── Run + report ─────────────────────────────────────────────────────
let fail = 0;
const groups = {
  'B1 — Back to Edit': [],
  'B2 — Review & Sign': [],
  'B3 — Sign pad': [],
  'B4 — Sign-off': [],
  'R — 2026-05-19 fixes (zoom, edit-lock, refresh, revision)': [],
  'X — Cross-cutting': []
};
for (const tc of tests) {
  const key = tc.id.startsWith('B1') ? 'B1 — Back to Edit'
            : tc.id.startsWith('B2') ? 'B2 — Review & Sign'
            : tc.id.startsWith('B3') ? 'B3 — Sign pad'
            : tc.id.startsWith('B4') ? 'B4 — Sign-off'
            : tc.id.startsWith('R') ? 'R — 2026-05-19 fixes (zoom, edit-lock, refresh, revision)'
            : 'X — Cross-cutting';
  groups[key].push(tc);
  if (!tc.ok) fail++;
}
for (const [g, arr] of Object.entries(groups)) {
  const passCount = arr.filter(x => x.ok).length;
  console.log('\n' + g + ' (' + passCount + '/' + arr.length + ')');
  for (const tc of arr) {
    console.log('  [' + (tc.ok ? 'PASS' : 'FAIL') + '] ' + tc.id);
    console.log('         ' + tc.note);
  }
}
console.log('\n=== Walkthrough: ' + (tests.length - fail) + '/' + tests.length + ' contracts hold ===');
process.exit(fail ? 1 : 0);
