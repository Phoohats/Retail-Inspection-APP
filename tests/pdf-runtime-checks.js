'use strict';
// Runtime smoke test for src/print/* modules.
// Loads each module in a vm sandbox with a fake window, then verifies
// the public API contract and a few critical behaviours that static
// regex checks can't see (e.g. that buildDocDefinition actually picks
// the requested font family at runtime).

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const fakeWindow = {};
const sandbox = {
  window: fakeWindow,
  document: { createElement: () => ({}), querySelector: () => null, addEventListener: () => {} },
  navigator: { userAgent: 'node-runtime-smoke' },
  console: console,
  Image: function () {},
  fetch: () => Promise.reject(new Error('fetch not available in node sandbox')),
  AbortController: function () { this.abort = () => {}; this.signal = {}; },
  setTimeout: setTimeout,
  clearTimeout: clearTimeout
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const results = [];
function check(id, ok, msg) { results.push({ id, ok: !!ok, msg }); }

const modules = [
  'src/print/pdfFonts.js',
  'src/print/pdfImages.js',
  'src/print/pdfDocDef.js',
  'src/print/pdfReport.js',
  'src/print/pdfShare.js'
];

for (const m of modules) {
  try {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', m), 'utf8'), sandbox, { filename: m });
    check('load-' + path.basename(m, '.js'), true, m + ' loaded without error');
  } catch (e) {
    check('load-' + path.basename(m, '.js'), false, m + ' threw: ' + e.message);
  }
}

// Public API contract
const apis = {
  'PdfFonts.loadPdfMake':                    fakeWindow.PdfFonts && typeof fakeWindow.PdfFonts.loadPdfMake === 'function',
  'PdfFonts.getFontStatus':                  fakeWindow.PdfFonts && typeof fakeWindow.PdfFonts.getFontStatus === 'function',
  'PdfImages.fetchImagesAsDataUrls':         fakeWindow.PdfImages && typeof fakeWindow.PdfImages.fetchImagesAsDataUrls === 'function',
  'PdfDocDef.buildDocDefinition':            fakeWindow.PdfDocDef && typeof fakeWindow.PdfDocDef.buildDocDefinition === 'function',
  'PdfReport.generateInspectionPdfBlob':     fakeWindow.PdfReport && typeof fakeWindow.PdfReport.generateInspectionPdfBlob === 'function',
  'PdfReport.suggestedPdfFilename':          fakeWindow.PdfReport && typeof fakeWindow.PdfReport.suggestedPdfFilename === 'function',
  'PdfReport.diagnose':                      fakeWindow.PdfReport && typeof fakeWindow.PdfReport.diagnose === 'function',
  'PdfShare.sharePdfBlob':                   fakeWindow.PdfShare && typeof fakeWindow.PdfShare.sharePdfBlob === 'function'
};
for (const k of Object.keys(apis)) {
  check('api-' + k.replace(/[^a-zA-Z]+/g, '-').toLowerCase(), apis[k], k + ' exists on window');
}

// buildDocDefinition must honour opts.fontFamily — guards against the
// regression where docDef hardcoded 'Sarabun' even when only Roboto
// was registered, causing pdfmake to throw "Font not defined" deep
// in the render loop and stranding the UI lock.
if (fakeWindow.PdfDocDef && fakeWindow.PdfDocDef.buildDocDefinition) {
  const insp = { id: 'x', items: [], inspectedBy: 'A', ownerName: 'B' };
  const unit = { unitNumber: '1' };
  const map  = new Map();
  const dDefault = fakeWindow.PdfDocDef.buildDocDefinition(insp, unit, map, {});
  const dSarabun = fakeWindow.PdfDocDef.buildDocDefinition(insp, unit, map, { fontFamily: 'Sarabun' });
  const dRoboto  = fakeWindow.PdfDocDef.buildDocDefinition(insp, unit, map, { fontFamily: 'Roboto' });
  check('font-default-sarabun', dDefault.defaultStyle && dDefault.defaultStyle.font === 'Sarabun', 'no opts → Sarabun default');
  check('font-explicit-sarabun', dSarabun.defaultStyle && dSarabun.defaultStyle.font === 'Sarabun', 'fontFamily=Sarabun honored');
  check('font-explicit-roboto', dRoboto.defaultStyle && dRoboto.defaultStyle.font === 'Roboto', 'fontFamily=Roboto honored (Codex Finding 1)');
}

// Status helpers exist
if (fakeWindow.PdfFonts && fakeWindow.PdfFonts.getFontStatus) {
  // Initial status before loadPdfMake is called — should be undefined
  const status = fakeWindow.PdfFonts.getFontStatus();
  check('font-initial-status', status === undefined || status === null || typeof status === 'string', 'getFontStatus returns sentinel before load');
}

// PdfShare expects a Blob arg — try with a fake to confirm it doesn't blow up synchronously
if (fakeWindow.PdfShare && fakeWindow.PdfShare.sharePdfBlob) {
  // Don't await — just confirm the call doesn't throw synchronously
  try {
    const p = fakeWindow.PdfShare.sharePdfBlob({ size: 100, type: 'application/pdf' }, 'x.pdf');
    check('share-returns-promise', p && typeof p.then === 'function', 'sharePdfBlob returns a promise');
    p.catch(() => {}); // suppress unhandled-rejection noise
  } catch (e) {
    check('share-no-sync-throw', false, 'sharePdfBlob threw synchronously: ' + e.message);
  }
}

// Print summary
let failed = 0;
for (const r of results) {
  if (!r.ok) failed += 1;
  console.log((r.ok ? 'PASS' : 'FAIL') + ': ' + r.id + ': ' + r.msg);
}
console.log('\n' + results.length + ' runtime checks - ' + (results.length - failed) + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
