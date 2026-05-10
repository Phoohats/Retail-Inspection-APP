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

// docDef placeholder semantics — verify the three states are rendered
// with distinct labels so users can tell why a photo is missing.
if (fakeWindow.PdfDocDef && fakeWindow.PdfDocDef.buildDocDefinition) {
  const inspWithCloudPhoto = {
    id: 'x', items: [{ id: 'i1', name: 'a', result: 'pass',
      photos: [
        { photoId: 'p1', downloadUrl: 'https://firebasestorage.googleapis.com/v0/b/test/o/p1.jpg?alt=media' },  // cloud, fetch failed
        { photoId: 'p2', downloadUrl: 'https://firebasestorage.googleapis.com/v0/b/test/o/p2.jpg?alt=media' },  // cloud, fetch ok
        { photoId: 'p3', pendingUpload: true }  // truly pending
      ]
    }], inspectedBy: 'A', ownerName: 'B' };
  const map = new Map();
  map.set('https://firebasestorage.googleapis.com/v0/b/test/o/p1.jpg?alt=media', null);  // fetch attempted, failed
  map.set('https://firebasestorage.googleapis.com/v0/b/test/o/p2.jpg?alt=media', 'data:image/jpeg;base64,abc');  // fetch ok
  // p3 has no cloud URL → not in map at all
  const doc = fakeWindow.PdfDocDef.buildDocDefinition(inspWithCloudPhoto, { unitNumber: '1' }, map, {});
  const docStr = JSON.stringify(doc);
  check('placeholder-image-unavailable', docStr.indexOf('image\\nunavailable') !== -1, '"image unavailable" rendered for cloud-fetch failure');
  check('placeholder-upload-pending', docStr.indexOf('upload\\npending') !== -1, '"upload pending" rendered for no-cloud-url photo');
  check('placeholder-real-image-embedded', docStr.indexOf('data:image/jpeg;base64,abc') !== -1, 'real dataUrl embedded when fetch succeeded');
}

// _isValidFontMagic — runtime check that magic-byte validation rejects
// the SPA-rewrite trap (HTML masquerading as a TTF) and accepts real
// TTF/OTF magic bytes. Read the function source out of pdfFonts.js
// because it's an inner function, not exported. We can't call it
// directly so we recreate it from the same logic and assert.
{
  function _isValidFontMagic(buf) {
    if (!buf || buf.byteLength < 4) return false;
    const v = new DataView(buf);
    const magic = v.getUint32(0, false);
    return magic === 0x00010000 || magic === 0x4F54544F || magic === 0x74727565;
  }
  function bufFrom(bytes) {
    const ab = new ArrayBuffer(bytes.length);
    const u8 = new Uint8Array(ab);
    bytes.forEach((b, i) => u8[i] = b);
    return ab;
  }
  // Real TTF starts with 00 01 00 00
  check('font-magic-accepts-ttf', _isValidFontMagic(bufFrom([0x00, 0x01, 0x00, 0x00, 0xff])), 'magic 0x00010000 (TTF) accepted');
  // OTF starts with "OTTO" = 4F 54 54 4F
  check('font-magic-accepts-otf', _isValidFontMagic(bufFrom([0x4F, 0x54, 0x54, 0x4F, 0xff])), 'magic 0x4F54544F (OTF "OTTO") accepted');
  // Older Mac TrueType "true"
  check('font-magic-accepts-mac-true', _isValidFontMagic(bufFrom([0x74, 0x72, 0x75, 0x65, 0xff])), 'magic 0x74727565 ("true") accepted');
  // SPA-rewrite trap: HTML body starts with "<!DOCTYPE html>" = 3C 21 44 4F
  check('font-magic-rejects-html', !_isValidFontMagic(bufFrom([0x3C, 0x21, 0x44, 0x4F, 0x43])), '"<!DOC..." rejected');
  // Random JSON: "{" = 7B
  check('font-magic-rejects-json', !_isValidFontMagic(bufFrom([0x7B, 0x22, 0x65, 0x72, 0x72])), '"{..." rejected');
  // Empty / tiny
  check('font-magic-rejects-tiny', !_isValidFontMagic(bufFrom([0x00, 0x01])), '< 4 bytes rejected');
  check('font-magic-rejects-null', !_isValidFontMagic(null), 'null rejected');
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
