'use strict';
// audit_bugs2.js — Deep-dive: missing helpers, CSS, HTML element IDs

const fs = require('fs');
const path = require('path');
const inspSrc = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');
const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');

const issues = [];
const ok = [];

function check(cond, id, passMsg, failMsg) {
  if (cond) ok.push(id + ': ' + passMsg);
  else issues.push(id + ': ' + failMsg);
}

// ══════════════════════════════════════════════════════
// PRINT — helper functions referenced in buildPrintDoc
// ══════════════════════════════════════════════════════
const printHelpers = [
  'collectMeta', 'escapeHtml', 'resultPrintClass', 'resultPrintLabel',
  'printPhotoStrip', 'printDateValue', '_buildQr', 'showToast'
];
printHelpers.forEach(fn => {
  check(
    inspSrc.includes('function ' + fn + '('),
    'HELPER-' + fn,
    fn + ' defined',
    fn + ' MISSING — buildPrintDoc will throw ReferenceError'
  );
});

// printPhotoStrip specifically
if (inspSrc.includes('function printPhotoStrip(')) {
  const start = inspSrc.indexOf('function printPhotoStrip(');
  const end = inspSrc.indexOf('}', start);
  const body = inspSrc.slice(start, end + 1);
  check(body.length < 2000, 'PHOTO-STRIP', 'printPhotoStrip looks normal', 'printPhotoStrip unusually large');
}

// ── @media print CSS ──────────────────────────────────
check(inspSrc.includes('#printDoc'), 'CSS-PRINTDOC', '#printDoc referenced in CSS/HTML',
      '#printDoc NOT found — print layout broken');

// Check that @media print shows printDoc and hides app
const mediaPrint = inspSrc.slice(inspSrc.indexOf('@media print'));
const firstBrace = mediaPrint.indexOf('{');
const endBrace = mediaPrint.indexOf('@media', firstBrace); // next @media
const printBlock = mediaPrint.slice(0, endBrace === -1 ? 3000 : endBrace);
check(printBlock.includes('#printDoc'), 'CSS-PRINT-SHOW', '#printDoc shown in @media print',
      '#printDoc NOT shown in @media print — printed page will be blank');
check(printBlock.includes('display:none') || printBlock.includes('display: none'),
      'CSS-PRINT-HIDE', 'Some elements hidden in @media print',
      'No elements hidden in @media print — app UI will print instead of report');

// ── SIGN-OFF HTML element IDs ─────────────────────────
const signOffEls = [
  'soStaffName', 'soOwnerName', 'soAcceptedResult',
  'staffSigPreview', 'staffSigPreviewWrap', 'staffSigStatus',
  'sigPreview', 'sigPreviewWrap', 'sigStatus',
  'signOffConfirmBtn', 'signOffBox', 'sigPadOverlay',
  'sigPadCanvas', 'sigPadHeader'
];
signOffEls.forEach(id => {
  check(inspSrc.includes('id="' + id + '"') || inspSrc.includes("id='" + id + "'"),
        'EL-' + id, id + ' element found', id + ' ELEMENT MISSING in HTML');
});

// ── sig-pad CSS ───────────────────────────────────────
check(inspSrc.includes('#sigPadOverlay') && inspSrc.includes('position:fixed'),
      'CSS-SIGPAD', '#sigPadOverlay has position:fixed', '#sigPadOverlay position:fixed missing');

// openSigPad calls lockSigPadScroll
check(inspSrc.includes('lockSigPadScroll()'), 'SIG-LOCK', 'lockSigPadScroll() called', 'lockSigPadScroll() never called');

// confirmSigPad calls unlockSigPadScroll
check(inspSrc.includes('unlockSigPadScroll()'), 'SIG-UNLOCK', 'unlockSigPadScroll() called', 'unlockSigPadScroll() never called');

// ── Excel export in inspect.html ─────────────────────
check(inspSrc.includes('exportThisInspection') || inspSrc.includes('exportExcel'),
      'XLS-INSPECT', 'Export button/fn present in inspect.html', 'NO EXPORT in inspect.html — users cannot export from inspection screen');

// Export button visible in inspect.html bottom-nav or toolbar?
check(inspSrc.includes('📥') || inspSrc.includes('Export') || inspSrc.includes('export'),
      'XLS-BTN', 'Export reference in inspect.html', 'No export button in inspect.html');

// ── Dashboard export — SheetJS vs HTML blob ─────────
check(dashSrc.includes('vnd.ms-excel') || dashSrc.includes('application/vnd'),
      'XLS-MIME', 'Excel MIME type correct', 'Excel MIME wrong — file won\'t open as Excel');

// allInspections defined in dashboard
check(dashSrc.includes('allInspections') && dashSrc.includes('allRooms'),
      'XLS-DATA', 'allInspections + allRooms defined in dashboard', 'Missing data variables in dashboard');

// exportExcel uses escapeHtml
check(dashSrc.includes('escapeHtml'), 'XLS-ESC', 'escapeHtml used in dashboard',
      'escapeHtml not used in dashboard — XSS risk in export');

// excelDateValue helper
check(dashSrc.includes('function excelDateValue') || dashSrc.includes('excelDateValue'),
      'XLS-DATE', 'excelDateValue defined/used', 'excelDateValue MISSING — date cells broken');

// excelPhotoLink helper
check(dashSrc.includes('function excelPhotoLink') || dashSrc.includes('excelPhotoLink'),
      'XLS-PHOTO', 'excelPhotoLink defined/used', 'excelPhotoLink MISSING — photo links broken');

// ── SUMMARY ──────────────────────────────────────────
console.log('\n══════ DEEP BUG AUDIT ══════');
console.log('\n✅ OK (' + ok.length + '):');
ok.forEach(m => console.log('  ' + m));
console.log('\n❌ ISSUES (' + issues.length + '):');
issues.forEach(m => console.log('  ' + m));
