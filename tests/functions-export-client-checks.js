// Phase 2B-2 — static contract for the client "full export" button in
// inspect.html. Run: node tests/functions-export-client-checks.js
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

ok('handler-defined', /async function exportFullInspection\(\)/.test(src));
ok('calls-callable', /httpsCallable\(['"]cloudFn_exportInspectionExcel['"]\)/.test(src));
ok('passes-inspection-id', /fn\(\{\s*inspectionId:\s*inspection\.id\s*\}\)/.test(src));
ok('uses-withTimeout', /withTimeout\([\s\S]{0,80}excel-export/.test(src));
ok('firebase-guard-no-callable-flag',
   /async function exportFullInspection[\s\S]{0,600}USE_FIREBASE && typeof firebase !== ['"]undefined['"] && firebase\.functions/.test(src),
   'export must call the callable whenever Firebase is available');
ok('firebase-guard-excludes-USE_CALLABLE_FUNCTIONS',
   !(/async function exportFullInspection[\s\S]{0,400}USE_CALLABLE_FUNCTIONS\s*&&/.test(src)),
   'REGRESSION: must NOT gate export on USE_CALLABLE_FUNCTIONS (it is false in prod → always fell back to 2A links)');
ok('offline-fallback-to-2A',
   /exportFullInspection[\s\S]{0,1400}exportThisInspection\(\)/.test(src),
   'offline / no-callable path falls back to the quick (links) export');
ok('honest-missing-photos',
   /pendingCount[\s\S]{0,40}skippedPhotos[\s\S]{0,120}ไม่อยู่ในไฟล์/.test(src),
   'must warn when pending/skipped photos are not embedded');
ok('popup-block-fallback',
   /window\.open\([\s\S]{0,120}window\.location\.href = data\.signedUrl/.test(src),
   'window.open blocked → navigate the tab to the signed URL');
ok('menu-has-full-button',
   /onclick="closeHeaderOverflow\(\);exportFullInspection\(\)"/.test(src));
ok('menu-keeps-quick-button',
   /onclick="closeHeaderOverflow\(\);exportThisInspection\(\)"/.test(src),
   '2A quick export kept as fallback option');

console.log('\n=== functions-export-client: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
