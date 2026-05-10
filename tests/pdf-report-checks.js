'use strict';
// Static contract checks for src/print/* modules.
// We can't run pdfmake under Node (DOM dependency) so these checks
// verify that each module exposes the right public API and that
// inspect.html wires them up correctly.

const fs = require('fs');
const path = require('path');

function read(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
const fonts = read('src/print/pdfFonts.js');
const images = read('src/print/pdfImages.js');
const docDef = read('src/print/pdfDocDef.js');
const report = read('src/print/pdfReport.js');
const share = read('src/print/pdfShare.js');
const inspect = read('inspect.html');

const results = [];
function check(id, cond, msg) { results.push({ id, ok: Boolean(cond), msg }); }

// pdfFonts.js — public API + lazy-load contract
check('fonts-loadPdfMake', /function loadPdfMake\(\)/.test(fonts), 'pdfFonts exposes loadPdfMake');
check('fonts-singleton', /_loadPromise\s*=\s*null/.test(fonts), 'pdfFonts caches the load promise');
check('fonts-cdn', fonts.includes('cdnjs.cloudflare.com/ajax/libs/pdfmake'), 'pdfFonts uses pdfmake CDN');
check('fonts-namespace', fonts.includes('root.PdfFonts'), 'pdfFonts attaches to window.PdfFonts');

// Sarabun Thai font registration — Roboto alone renders Thai as boxes,
// so we MUST embed Sarabun (or fall back loudly).
check('fonts-sarabun-cdn', fonts.includes('Sarabun-Regular.ttf') && fonts.includes('Sarabun-Bold.ttf'), 'pdfFonts fetches Sarabun TTF from CDN');
check('fonts-sarabun-vfs', /pdfMake\.vfs\['Sarabun-Regular\.ttf'\]\s*=/.test(fonts), 'pdfFonts injects Sarabun into pdfMake.vfs');
check('fonts-sarabun-default', /Sarabun:\s*\{[\s\S]{0,200}normal:\s*'Sarabun-Regular\.ttf'/.test(fonts), 'pdfFonts registers Sarabun as default font family');
check('fonts-base64-chunked', /CHUNK\s*=\s*0x8000/.test(fonts), 'pdfFonts uses chunked base64 conversion to avoid call-stack overflow on large TTFs');
check('fonts-graceful-fallback', /\.catch[\s\S]{0,200}Roboto/.test(fonts) || /Sarabun fetch failed[\s\S]{0,400}Roboto/.test(fonts), 'pdfFonts falls back to Roboto if Sarabun fetch fails');
check('fonts-status-flag', fonts.includes('__pdfFontStatus') && fonts.includes('getFontStatus'), 'pdfFonts exposes font status for QA diagnostics');

// pdfImages.js — fetch contract
check('images-public', /function fetchImagesAsDataUrls\(/.test(images), 'pdfImages exposes fetchImagesAsDataUrls');
check('images-timeout', images.includes('AbortController') || images.includes('timeoutMs'), 'pdfImages uses fetch timeout');
check('images-concurrency', /_runWithConcurrency/.test(images), 'pdfImages caps concurrency');
check('images-data-url', images.includes('readAsDataURL'), 'pdfImages converts blob → data URL');
check('images-namespace', images.includes('root.PdfImages'), 'pdfImages attaches to window.PdfImages');

// MIME normalisation — Firebase Storage may return application/octet-stream
// or image/jpg (no 'e'); pdfmake only accepts image/jpeg or image/png.
check('images-mime-normalise', /function _normaliseMime\(/.test(images) && /'image\/jpeg'/.test(images), 'pdfImages forces pdfmake-compatible MIME');
check('images-fetch-log', images.includes('__pdfFetchLog'), 'pdfImages exposes per-image fetch log to window.__pdfFetchLog');
check('images-cors-mode', /mode:\s*'cors'/.test(images), 'pdfImages uses cors mode explicitly');

// Layer 2 fallback: <img crossorigin> + canvas.toDataURL when fetch fails
// (common in iOS WKWebView / LINE in-app browser)
check('images-img-fallback-fn', /_imageElementToDataUrl/.test(images), 'pdfImages has <img crossorigin> + canvas fallback');
check('images-img-crossorigin', /img\.crossOrigin\s*=\s*'anonymous'/.test(images), 'fallback sets img.crossOrigin = anonymous so canvas isn\'t tainted');
check('images-img-canvas-toDataURL', /canvas\.toDataURL\('image\/jpeg'/.test(images), 'fallback exports via canvas.toDataURL with pdfmake-compatible MIME');
check('images-fallback-source-tag', images.includes("entry.source = 'img-canvas'") && images.includes("entry.source = 'fetch'"), 'fetch log records which layer succeeded (fetch | img-canvas)');

// Diagnose helper — for users in LINE webview / iOS who can't open DevTools
check('report-diagnose', /function diagnose\(inspection\)/.test(report) && /Probe URL/.test(report), 'pdfReport exposes diagnose(inspection) for in-app testing');
check('inspect-diagnose-button', inspect.includes('id="diagPrintBtn"') && inspect.includes('diagnosePrintIssues'), 'inspect.html has 🔍 ตรวจ Print button wired to diagnose helper');

// pdfDocDef.js — pure builder
check('docDef-public', /function buildDocDefinition\(/.test(docDef), 'pdfDocDef exposes buildDocDefinition');
check('docDef-no-window', !/window\./.test(docDef), 'pdfDocDef has no window.* access (pure)');
check('docDef-pending-placeholder', docDef.includes('upload\\npending') || docDef.includes('upload\npending'), 'pdfDocDef renders pending-photo placeholder');
check('docDef-namespace', docDef.includes('root.PdfDocDef'), 'pdfDocDef attaches to window.PdfDocDef');
check('docDef-sarabun-default', /DEFAULT_FONT\s*=\s*'Sarabun'/.test(docDef), 'pdfDocDef defaults to Sarabun font');
check('docDef-default-style-uses-font', /defaultStyle:\s*\{\s*font:\s*fontFamily/.test(docDef), 'pdfDocDef defaultStyle uses configured font family');
check('docDef-photo-grid-rows', /columns:\s*\[a,\s*b\]/.test(docDef), 'pdfDocDef wraps photos into 2-per-row grid to fit cell width');

// pdfReport.js — orchestrator wiring
check('report-public', /function generateInspectionPdfBlob\(/.test(report), 'pdfReport exposes generateInspectionPdfBlob');
check('report-uses-fonts', report.includes('PdfFonts.loadPdfMake') || report.includes('root.PdfFonts'), 'pdfReport uses PdfFonts');
check('report-uses-images', report.includes('PdfImages.fetchImagesAsDataUrls') || report.includes('root.PdfImages'), 'pdfReport uses PdfImages');
check('report-uses-docDef', report.includes('PdfDocDef.buildDocDefinition') || report.includes('root.PdfDocDef'), 'pdfReport uses PdfDocDef');
check('report-getBlob', report.includes('getBlob('), 'pdfReport calls pdfmake getBlob');
check('report-filename', /function suggestedPdfFilename\(/.test(report), 'pdfReport exposes suggestedPdfFilename');
check('report-namespace', report.includes('root.PdfReport'), 'pdfReport attaches to window.PdfReport');

// pdfShare.js — share/download contract
check('share-public', /function sharePdfBlob\(/.test(share), 'pdfShare exposes sharePdfBlob');
check('share-canShare', share.includes('navigator.canShare'), 'pdfShare uses navigator.canShare for files');
check('share-download', share.includes('createObjectURL'), 'pdfShare downloads via objectURL anchor');
check('share-outcomes', /shared/.test(share) && /downloaded/.test(share) && /opened/.test(share), 'pdfShare reports outcome shared|downloaded|opened');
check('share-namespace', share.includes('root.PdfShare'), 'pdfShare attaches to window.PdfShare');

// inspect.html wiring
check('inspect-script-fonts', inspect.includes('src/print/pdfFonts.js'), 'inspect.html loads pdfFonts');
check('inspect-script-images', inspect.includes('src/print/pdfImages.js'), 'inspect.html loads pdfImages');
check('inspect-script-docDef', inspect.includes('src/print/pdfDocDef.js'), 'inspect.html loads pdfDocDef');
check('inspect-script-report', inspect.includes('src/print/pdfReport.js'), 'inspect.html loads pdfReport');
check('inspect-script-share', inspect.includes('src/print/pdfShare.js'), 'inspect.html loads pdfShare');

// Readiness guard — kills the P1 collectMeta null-deref
check('inspect-readiness-guard', /async function printOrShare\(\)[\s\S]{0,400}!inspection\s*\|\|\s*!currentUnit/.test(inspect), 'printOrShare guards against null inspection/currentUnit (P1 fix)');

// Uses the new modules
check('inspect-calls-generate', inspect.includes('PdfReport.generateInspectionPdfBlob'), 'printOrShare calls PdfReport.generateInspectionPdfBlob');
check('inspect-calls-share', inspect.includes('PdfShare.sharePdfBlob'), 'printOrShare calls PdfShare.sharePdfBlob');

// Legacy fallback retained so a pdfmake outage doesn't break print entirely
check('inspect-legacy-fallback', inspect.includes('_legacyBrowserPrint'), 'printOrShare keeps a legacy fallback path');

let failed = 0;
for (const r of results) {
  if (!r.ok) failed += 1;
  console.log((r.ok ? 'PASS' : 'FAIL') + ': ' + r.id + ': ' + r.msg);
}
console.log('\n' + results.length + ' checks - ' + (results.length - failed) + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
