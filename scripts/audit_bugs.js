'use strict';
// audit_bugs.js — Diagnose print / excel / signpad bugs in the live files

const fs = require('fs');
const path = require('path');
const inspSrc = fs.readFileSync(path.join(__dirname, '..', 'inspect.html'), 'utf8');
const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');

// ── paren-aware fn boundary finder ──────────────────────────────────────
function findFnEnd(src, fnStart) {
  let depth = 0, parenDepth = 0, i = fnStart, fnEnd = -1, inBody = false;
  while (i < src.length) {
    const c = src[i];
    if (!inBody) {
      if (c === '(') parenDepth++;
      else if (c === ')') parenDepth--;
      else if (c === '{' && parenDepth === 0) { inBody = true; depth = 1; }
    } else {
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) { fnEnd = i + 1; break; } }
    }
    i++;
  }
  return fnEnd;
}

function getFnBody(src, name) {
  const idx = src.indexOf('function ' + name + '(');
  if (idx === -1) return null;
  const end = findFnEnd(src, idx);
  return src.slice(idx, end);
}

const issues = [];
const ok = [];

// ════════════════════════════════════════════════════════════════════════
// PRINT BUGS
// ════════════════════════════════════════════════════════════════════════
const bpd = getFnBody(inspSrc, 'buildPrintDoc');
if (!bpd) {
  issues.push('PRINT-1: buildPrintDoc function NOT FOUND in inspect.html');
} else {
  // Must assign innerHTML
  if (!bpd.includes('printDoc') || !bpd.includes('.innerHTML')) {
    issues.push('PRINT-2: buildPrintDoc never assigns .innerHTML to #printDoc — HTML is built but not shown!');
  } else {
    ok.push('PRINT-2: buildPrintDoc assigns innerHTML');
  }
  // Must NOT end early (no orphaned comment at end)
  const trimTail = bpd.trim().slice(-80);
  if (trimTail.includes('same frame)')) {
    issues.push('PRINT-3: buildPrintDoc ends with orphaned comment (RAF block was stripped but innerHTML assign was removed too)');
  }
  // window.print should NOT be inside buildPrintDoc (it's in printOrShare)
  if (bpd.includes('window.print()')) {
    ok.push('PRINT-4: window.print inside buildPrintDoc (OK if intentional)');
  }
}

const por = getFnBody(inspSrc, 'printOrShare');
if (!por) {
  issues.push('PRINT-5: printOrShare NOT FOUND');
} else {
  if (!por.includes('window.print()')) {
    issues.push('PRINT-5: printOrShare does not call window.print()');
  } else {
    ok.push('PRINT-5: printOrShare calls window.print()');
  }
  if (!por.includes('buildPrintDoc()')) {
    issues.push('PRINT-6: printOrShare does not call buildPrintDoc()');
  } else {
    ok.push('PRINT-6: printOrShare calls buildPrintDoc()');
  }
}

// printDoc element in HTML
if (!inspSrc.includes('id="printDoc"') && !inspSrc.includes("id='printDoc'")) {
  issues.push('PRINT-7: #printDoc element missing from HTML');
} else {
  ok.push('PRINT-7: #printDoc element present');
}

// _buildQr helper
if (!inspSrc.includes('function _buildQr(')) {
  issues.push('PRINT-8: _buildQr helper NOT FOUND');
} else {
  ok.push('PRINT-8: _buildQr defined');
}

// print CSS @media print
if (!inspSrc.includes('@media print')) {
  issues.push('PRINT-9: No @media print CSS in inspect.html — content may not show on print');
} else {
  ok.push('PRINT-9: @media print CSS present');
}

// ════════════════════════════════════════════════════════════════════════
// SIGNATURE PAD BUGS
// ════════════════════════════════════════════════════════════════════════
// sigPadOverlay element
if (!inspSrc.includes('id="sigPadOverlay"') && !inspSrc.includes("id='sigPadOverlay'")) {
  issues.push('SIG-1: #sigPadOverlay element MISSING from HTML');
} else {
  ok.push('SIG-1: #sigPadOverlay present');
}

// signOffOverlay
if (!inspSrc.includes('id="signOffOverlay"') && !inspSrc.includes("id='signOffOverlay'")) {
  issues.push('SIG-2: #signOffOverlay element MISSING from HTML');
} else {
  ok.push('SIG-2: #signOffOverlay present');
}

// signOffBtn visibility — should be shown somewhere
if (!inspSrc.includes('signOffBtn') ) {
  issues.push('SIG-3: signOffBtn NOT referenced');
} else {
  ok.push('SIG-3: signOffBtn referenced');
}

// openSignOff function
if (!inspSrc.includes('function openSignOff(')) {
  issues.push('SIG-4: openSignOff NOT DEFINED');
} else {
  ok.push('SIG-4: openSignOff defined');
}

// openSigPad function
if (!inspSrc.includes('function openSigPad(')) {
  issues.push('SIG-5: openSigPad NOT DEFINED');
} else {
  ok.push('SIG-5: openSigPad defined');
}

// confirmSignOff function
if (!inspSrc.includes('function confirmSignOff(') && !inspSrc.includes('async function confirmSignOff(')) {
  issues.push('SIG-6: confirmSignOff NOT DEFINED');
} else {
  ok.push('SIG-6: confirmSignOff defined');
}

// sigPadOverlay CSS touch-action
if (!inspSrc.includes('touch-action')) {
  issues.push('SIG-7: touch-action CSS missing — signature pad will scroll page on iOS');
} else {
  ok.push('SIG-7: touch-action CSS present');
}

// signOffBox overflow freeze in lockSigPadScroll
const lockFn = getFnBody(inspSrc, 'lockSigPadScroll');
if (!lockFn || !lockFn.includes('signOffBox')) {
  issues.push('SIG-8: lockSigPadScroll does NOT freeze signOffBox.overflow — overlay scrolls during signing');
} else {
  ok.push('SIG-8: lockSigPadScroll freezes signOffBox');
}

// initSigPad function
if (!inspSrc.includes('function initSigPad(')) {
  issues.push('SIG-9: initSigPad NOT DEFINED');
} else {
  ok.push('SIG-9: initSigPad defined');
}

// ════════════════════════════════════════════════════════════════════════
// EXCEL EXPORT BUGS
// ════════════════════════════════════════════════════════════════════════
// exportExcel in dashboard.html
if (!dashSrc.includes('function exportExcel(')) {
  issues.push('XLS-1: exportExcel NOT DEFINED in dashboard.html');
} else {
  ok.push('XLS-1: exportExcel defined in dashboard.html');
}

// Export button in dashboard bottom-nav
if (!dashSrc.includes('exportExcel()')) {
  issues.push('XLS-2: No button calling exportExcel() in dashboard.html');
} else {
  ok.push('XLS-2: exportExcel() called from button');
}

// inspect.html — is there any export in inspect page?
if (inspSrc.includes('exportExcel') || inspSrc.includes('function export')) {
  ok.push('XLS-3: inspect.html has export reference');
} else {
  issues.push('XLS-3: inspect.html has NO export function — export only in dashboard, not per-inspection');
}

// SheetJS / xlsx library
const hasSheetJS = dashSrc.includes('xlsx') || dashSrc.includes('SheetJS') || dashSrc.includes('XLSX');
const hasBlobExport = dashSrc.includes('Blob') && dashSrc.includes('vnd.ms-excel');
if (!hasSheetJS && !hasBlobExport) {
  issues.push('XLS-4: dashboard.html has no Excel export mechanism (no SheetJS, no Blob download)');
} else {
  ok.push('XLS-4: Excel export mechanism present (' + (hasSheetJS ? 'SheetJS' : 'HTML-Blob') + ')');
}

// filter-awareness
const xfn = getFnBody(dashSrc, 'exportExcel');
if (xfn) {
  if (!xfn.includes('_fInspections')) issues.push('XLS-5: exportExcel ignores _fInspections filter');
  else ok.push('XLS-5: exportExcel uses _fInspections');
  if (!xfn.includes('allInspections')) issues.push('XLS-6: exportExcel does not reference allInspections');
  else ok.push('XLS-6: exportExcel references allInspections');
}

// ════════════════════════════════════════════════════════════════════════
// SUMMARY
// ════════════════════════════════════════════════════════════════════════
console.log('\n══════ BUG AUDIT RESULTS ══════');
console.log('\n✅ OK (' + ok.length + '):');
ok.forEach(m => console.log('  ' + m));
console.log('\n❌ ISSUES (' + issues.length + '):');
issues.forEach(m => console.log('  ' + m));
console.log('\n');
