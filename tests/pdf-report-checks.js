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
const sigAdapter = read('src/print/signatureAdapter.js');
const docDef = read('src/print/pdfDocDef.js');
const report = read('src/print/pdfReport.js');
const share = read('src/print/pdfShare.js');
const inspect = read('inspect.html');
const legacyPrint = read('src/print/legacyBrowserPrint.js');
const excelExport = read('src/export/inspectionExcel.js');
const inspectRuntime = inspect + '\n' + legacyPrint;
const inspectAndExcel = inspectRuntime + '\n' + excelExport;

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
check('images-downscale-before-dataurl', /DEFAULT_MAX_IMAGE_DIMENSION/.test(images) && /_blobToOptimizedDataUrl/.test(images) && /canvas\.toDataURL\('image\/jpeg'/.test(images), 'pdfImages downscales/compresses images before embedding in pdfmake');
check('images-fetch-options-for-compression', /maxImageDimension/.test(images) && /jpegQuality/.test(images), 'pdfImages accepts maxImageDimension + jpegQuality options');

// Layer 2 fallback: <img crossorigin> + canvas.toDataURL when fetch fails
// (common in iOS WKWebView / LINE in-app browser)
check('images-img-fallback-fn', /_imageElementToDataUrl/.test(images), 'pdfImages has <img crossorigin> + canvas fallback');
check('images-img-crossorigin', /img\.crossOrigin\s*=\s*'anonymous'/.test(images), 'fallback sets img.crossOrigin = anonymous so canvas isn\'t tainted');
check('images-img-canvas-toDataURL', /canvas\.toDataURL\('image\/jpeg'/.test(images), 'fallback exports via canvas.toDataURL with pdfmake-compatible MIME');
check('images-fallback-source-tag', images.includes("entry.source = 'img-canvas'") && images.includes("entry.source = 'fetch'"), 'fetch log records which layer succeeded (fetch | img-canvas)');

// Diagnose helper — for users in LINE webview / iOS who can't open DevTools
check('report-diagnose', /function diagnose\(inspection\)/.test(report) && /This probe \(single image\)/.test(report), 'pdfReport exposes diagnose(inspection) for in-app testing');

// Bug 2 (Codex 2026-05-17) — PDF signature embed must use the real field
// names written by the sign-off code, not the legacy guesses
check('sig-adapter-public', sigAdapter.includes('root.InspectionSignatures') && sigAdapter.includes('function collect('), 'signatureAdapter exposes InspectionSignatures.collect');
check('sig-adapter-current-schema', sigAdapter.includes("insp.sign") && sigAdapter.includes("sign[role + 'SignatureUrl']"), 'signatureAdapter reads nested inspection.sign.* schema');
check('sig-adapter-witnesses', sigAdapter.includes('sign.witnesses') && sigAdapter.includes('thirdPartySignatures'), 'signatureAdapter reads current and legacy witness schemas');
check('sig-adapter-organizations', sigAdapter.includes("role + 'Organization'") && sigAdapter.includes('w && w.organization'), 'signatureAdapter reads signer organization/company fields');
check('sig-uses-ownerSignatureUrl', report.includes('ownerSignatureUrl'), 'pdfReport keeps ownerSignatureUrl fallback');
check('sig-uses-staffSignatureUrl', report.includes('staffSignatureUrl'), 'pdfReport keeps staffSignatureUrl fallback');
check('sig-uses-dataUrl-fallback', report.includes('ownerSignatureDataUrl') && report.includes('staffSignatureDataUrl'), 'pdfReport falls back to *SignatureDataUrl when Storage upload failed');
check('sig-report-uses-adapter', report.includes('InspectionSignatures.values'), 'pdfReport uses shared signature adapter');
check('sig-thirdparty-collected', /thirdPartySignatures/.test(report) && /signatureUrl/.test(report), 'pdfReport fallback collects third-party witness signatures');
check('sig-docDef-uses-resolver', /_resolveSignature\(insp,\s*'(owner|staff)'\)/.test(docDef), 'pdfDocDef uses _resolveSignature() helper for both roles');
check('sig-docDef-uses-adapter', docDef.includes('InspectionSignatures.collect'), 'pdfDocDef uses shared signature adapter');
check('sig-docDef-empty-state', /\(ยังไม่ลงนาม\)/.test(docDef), 'pdfDocDef shows "ยังไม่ลงนาม" placeholder when signature missing');
check('sig-docDef-fit-box', /fit:\s*\[120,\s*50\]/.test(docDef), 'pdfDocDef sizes signature image inside compact 120x50 fit box');
check('sig-docDef-organization-line', docDef.includes('organization') && /fontSize:\s*8/.test(docDef), 'pdfDocDef prints signer organization under the name');
check('inspect-diagnose-button', inspect.includes('id="diagPrintBtn"') && inspect.includes('diagnosePrintIssues'), 'inspect.html has 🔍 ตรวจ Print button wired to diagnose helper');
check('inspect-loads-signature-adapter', inspect.includes('src/print/signatureAdapter.js'), 'inspect.html loads signatureAdapter before PDF modules');
check('inspect-excel-signature-section',
  /function excelSignatureRows\(\)/.test(inspectAndExcel) && (inspectAndExcel.includes('ลายเซ็น / Signatures') || inspectAndExcel.includes('Signatures')),
  'Excel export includes signature section');
check('inspect-excel-signature-org-column',
  (inspectAndExcel.includes('<th>หน่วยงาน</th>') || /<th>[^<]*Organization[^<]*<\/th>/i.test(inspectAndExcel)) && /sig\.organization/.test(inspectAndExcel),
  'Excel export includes signer organization column');
check('inspect-excel-professional-layout',
  /class="meta-table"/.test(inspectAndExcel) && /class="summary"/.test(inspectAndExcel) && /class="brand-line"/.test(inspectAndExcel),
  'Excel export uses structured meta, summary, and brand header sections');
check('docDef-brand-template-footer',
  /footerText/.test(docDef) && /_templateText/.test(docDef) && /renderTemplate/.test(docDef),
  'PDF footer uses tenant template rendering instead of hard-coded brand text');

// ── Codex review fixes ──────────────────────────────────────────────────
// Finding 1: pdfReport must pass actual registered font to docDef so a
// Sarabun load failure doesn't make pdfmake throw on "Sarabun bold not defined"
check('report-pickFontFamily', /function _pickFontFamily\(\)/.test(report) && /'Sarabun'/.test(report) && /'Roboto'/.test(report), 'pdfReport reads font status to pick actual registered font (Codex Finding 1)');
check('report-passes-fontFamily', /buildDocDefinition\(inspection,\s*unit,\s*imageMap,\s*\{\s*fontFamily/.test(report), 'pdfReport passes fontFamily to buildDocDefinition');
check('report-waits-branding', /_waitForBrandingReady/.test(report) && /load-branding/.test(report), 'pdfReport waits for branding before building the PDF');
check('report-resolves-logo-url', /_resolveLogoDataUrl/.test(report) && /data:image\/svg\+xml;utf8/.test(report), 'pdfReport resolves tenant logo URL/SVG into an embeddable data URL');
check('report-passes-branding-public-url', /branding:\s*branding/.test(report) && /publicUrl:\s*publicUrl/.test(report), 'pdfReport passes branding snapshot + public QR URL into pdfDocDef');

// Finding 1: render must have hard timeout so UI lock can release
check('report-renderToBlob-timeout', /_renderToBlob[\s\S]{0,800}setTimeout[\s\S]{0,200}timeoutMs/.test(report), 'pdfReport wraps getBlob in a hard timeout (Codex Finding 1)');
check('report-getBlob-checks-size', /blob\.size\s*>\s*0/.test(report), 'pdfReport rejects on empty blob');

// inspect.html outer timeout race + correct button release
check('inspect-outer-timeout', /Promise\.race\(\[pdfPromise,\s*outerTimeout\]\)/.test(inspectRuntime), 'printOrShare has outer timeout race (Codex Finding 1)');
check('inspect-zero-images-explicit-msg', inspectRuntime.includes('PDF จะใช้ "upload pending" แทน') || inspectRuntime.includes('โหลดไม่ได้'), 'printOrShare reports honest 0/N image failure (Codex Finding 2)');
check('inspect-roboto-fallback-warns', /fontFamily\s*===\s*'Roboto'/.test(inspectRuntime) && /Sarabun ไม่ได้/.test(inspectRuntime), 'printOrShare warns when Roboto fallback active');

// Finding 2: storage.cors.json must exist + npm scripts wired
const corsPath = path.join(__dirname, '..', 'storage.cors.json');
const pkgPath  = path.join(__dirname, '..', 'package.json');
check('cors-config-exists', fs.existsSync(corsPath), 'storage.cors.json exists at repo root (Codex Finding 2)');
if (fs.existsSync(corsPath)) {
  const cors = JSON.parse(fs.readFileSync(corsPath, 'utf8'));
  check('cors-includes-web-app-origin', Array.isArray(cors) && cors[0] && Array.isArray(cors[0].origin) && cors[0].origin.includes('https://retail-inspection-app-9783d.web.app'), 'CORS allows live web.app origin');
  check('cors-includes-localhost-127', Array.isArray(cors) && cors[0] && Array.isArray(cors[0].origin) && cors[0].origin.includes('http://127.0.0.1:5000'), 'CORS allows http://127.0.0.1:5000 (Codex spec)');
  check('cors-allows-get-head', Array.isArray(cors) && cors[0] && Array.isArray(cors[0].method) && cors[0].method.includes('GET') && cors[0].method.includes('HEAD'), 'CORS allows GET + HEAD methods');
  check('cors-allows-options', Array.isArray(cors) && cors[0] && Array.isArray(cors[0].method) && cors[0].method.includes('OPTIONS'), 'CORS allows OPTIONS preflight method');
  check('cors-exposes-acao-header', Array.isArray(cors) && cors[0] && Array.isArray(cors[0].responseHeader) && cors[0].responseHeader.includes('Access-Control-Allow-Origin'), 'CORS responseHeader includes Access-Control-Allow-Origin');
}
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
check('pkg-deploy-cors-script', pkg.scripts && pkg.scripts['deploy:cors'] && pkg.scripts['deploy:cors'].includes('storage.cors.json'), 'package.json has deploy:cors script wired');
check('pkg-verify-cors-script', pkg.scripts && pkg.scripts['verify:cors'], 'package.json has verify:cors script');

// Hosting must NOT bundle the cors config
const fbjsonPath = path.join(__dirname, '..', 'firebase.json');
const fbjson = JSON.parse(fs.readFileSync(fbjsonPath, 'utf8'));
check('hosting-ignores-cors-json', fbjson.hosting && Array.isArray(fbjson.hosting.ignore) && fbjson.hosting.ignore.includes('storage.cors.json'), 'firebase.json hosting ignores storage.cors.json');

// Finding 3: pdfReport snapshots full PDF log to __lastPdfFetchLog before
// diagnose can clobber the live one
check('report-snapshot-log', /window\.__lastPdfFetchLog\s*=\s*window\.__pdfFetchLog\.slice\(\)/.test(report), 'pdfReport snapshots full fetch log to __lastPdfFetchLog (Codex Finding 3)');
check('report-diagnose-uses-separate-log', /window\.__pdfDiagnoseLog/.test(report), 'diagnose() writes to __pdfDiagnoseLog (does not clobber __pdfFetchLog)');
check('report-diagnose-shows-both', /Last full PDF run/.test(report), 'diagnose() summary includes the previous full-run result');
check('report-suggest-next-step', /_suggestNextStep/.test(report) && /storage\.cors\.json/.test(report), 'diagnose() includes a plain-language next-step hint');
check('report-extracts-bucket', /_extractBucketFromUrl/.test(report) && /\\\/v0\\\/b\\\//.test(report), 'diagnose() extracts bucket name from probe URL for the gcloud command');
check('report-shows-origin', /Origin:\s*'\s*\+\s*origin/.test(report) || /Origin:\s*'\s*\+\s*\(/.test(report) || report.indexOf("'Origin: ' + origin") !== -1, 'diagnose() shows current page origin');

// Bundled Sarabun TTF for offline / CDN-block resilience
const localTtf = path.join(__dirname, '..', 'assets', 'fonts', 'Sarabun-Regular.ttf');
check('sarabun-bundled-locally', fs.existsSync(localTtf), 'assets/fonts/Sarabun-Regular.ttf bundled in repo');
check('fonts-tries-local-first', /SARABUN_REGULAR_LOCAL\s*=\s*'assets\/fonts/.test(fonts) && /_fetchSarabunPair/.test(fonts), 'pdfFonts tries same-origin TTF first, falls back to CDN');
check('fonts-registers-roboto-too', /pdfMake\.fonts\s*=\s*\{[\s\S]{0,400}Sarabun:[\s\S]{0,400}Roboto:/.test(fonts), 'pdfFonts registers BOTH Sarabun and Roboto on success so docDef can pick either');

// Fix A (preventive) — guard against Firebase Hosting SPA-rewrite returning
// HTML for a missing font path. Without these checks HTML bytes would land
// in pdfMake.vfs as a "TTF" and pdfmake would throw at render time.
check('fonts-magic-helper', /function _isValidFontMagic\(/.test(fonts), '_isValidFontMagic helper exists');
check('fonts-magic-ttf', /0x00010000/.test(fonts), 'TTF magic 0x00010000 recognised');
check('fonts-magic-otf', /0x4F54544F/.test(fonts), 'OTF magic 0x4F54544F (OTTO) recognised');
check('fonts-rejects-html-mime', /content-type[\s\S]{0,200}text\/[\s\S]{0,200}throw/i.test(fonts), 'fetch rejects text/html content-type');
check('fonts-validates-magic-on-fetch', /_isValidFontMagic\(buf\)[\s\S]{0,300}throw/.test(fonts), 'fetch validates magic bytes before encoding');

// pdfDocDef.js — pure builder
check('docDef-public', /function buildDocDefinition\(/.test(docDef), 'pdfDocDef exposes buildDocDefinition');
// 2026-06-16 — a DRAFT has no public QR (report uploaded only on Submit/Sign).
// Render a clear placeholder instead of a silent empty slot (which read as
// "the QR disappeared / app broken").
check('docDef-qr-draft-placeholder',
  /_qrBlock\(publicUrl, brand, insp\.workflowStatus\)/.test(docDef)
    && /QR สำหรับลูกค้า\/ผู้รับเหมาจะปรากฏหลังกด Submit/.test(docDef),
  'pdfDocDef shows an explicit "QR appears after Submit/Sign" placeholder on drafts instead of an empty slot');
check('docDef-no-window', !/window\./.test(docDef), 'pdfDocDef has no window.* access (pure)');
check('docDef-pending-placeholder', docDef.includes('รูปยังอัปโหลดไม่เสร็จ'), 'pdfDocDef renders pending-photo placeholder');
// Distinct placeholder for cloud-fetch-failed (e.g. CORS missing) so users
// don't see "upload pending" for photos that DO have a cloud URL but
// just couldn't be downloaded into the PDF.
check('docDef-cors-failed-placeholder', docDef.includes('ดาวน์โหลดรูปไม่ได้'), 'pdfDocDef renders distinct "image unavailable" placeholder for cloud-fetch failures');
check('docDef-distinguishes-fetch-failed', /imageMap\.has\(cloudUrl\)\s*&&\s*imageMap\.get\(cloudUrl\)\s*==\s*null/.test(docDef), 'pdfDocDef checks map.has() + null to distinguish fetch-failed from no-url');
check('docDef-namespace', docDef.includes('root.PdfDocDef'), 'pdfDocDef attaches to window.PdfDocDef');
check('docDef-sarabun-default', /DEFAULT_FONT\s*=\s*'Sarabun'/.test(docDef), 'pdfDocDef defaults to Sarabun font');
check('docDef-default-style-uses-font', /defaultStyle:\s*\{\s*font:\s*fontFamily/.test(docDef), 'pdfDocDef defaultStyle uses configured font family');
check('docDef-photo-grid-rows', /function _photoTileRows\(/.test(docDef) && /columns: cols, columnGap: TILE_GAP/.test(docDef), 'pdfDocDef lays photos out as rows of same-size tiles');
check('docDef-qr-centered', /function _qrBlock/.test(docDef) && /qr:\s*String\(url\)/.test(docDef) && /alignment:\s*'center'/.test(docDef), 'pdfDocDef renders centered QR block when publicUrl is provided');
check('docDef-accepts-branding-override', /function _brand\(override\)/.test(docDef) && /_brand\(opts\.branding \|\| opts\.brand\)/.test(docDef), 'pdfDocDef accepts a branding snapshot from pdfReport');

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
check('inspect-script-signatures', inspect.includes('src/print/signatureAdapter.js'), 'inspect.html loads signatureAdapter');
check('inspect-script-docDef', inspect.includes('src/print/pdfDocDef.js'), 'inspect.html loads pdfDocDef');
check('inspect-script-report', inspect.includes('src/print/pdfReport.js'), 'inspect.html loads pdfReport');
check('inspect-script-share', inspect.includes('src/print/pdfShare.js'), 'inspect.html loads pdfShare');
check('inspect-script-legacy-print', inspect.includes('src/print/legacyBrowserPrint.js'), 'inspect.html loads extracted legacy browser print module');
check('inspect-loads-excel-export', inspect.includes('src/export/inspectionExcel.js'), 'inspect.html loads extracted Excel export module');

// Readiness guard — kills the P1 collectMeta null-deref
check('inspect-readiness-guard', /async function printOrShare\(\)[\s\S]{0,400}!inspection\s*\|\|\s*!currentUnit/.test(inspectRuntime), 'printOrShare guards against null inspection/currentUnit (P1 fix)');

// Uses the new modules
check('inspect-calls-generate', inspectRuntime.includes('PdfReport.generateInspectionPdfBlob'), 'printOrShare calls PdfReport.generateInspectionPdfBlob');
check('inspect-calls-share', inspectRuntime.includes('PdfShare.sharePdfBlob'), 'printOrShare calls PdfShare.sharePdfBlob');

// Legacy fallback retained so a pdfmake outage doesn't break print entirely
check('inspect-legacy-fallback', inspectRuntime.includes('_legacyBrowserPrint'), 'printOrShare keeps a legacy fallback path');

// 2026-06-07 — customer logo must CONTAIN (preserve aspect ratio), not stretch.
// pdfmake distorts when both width AND height are set; `fit:[w,h]` preserves ratio.
check('logo-fit-no-distort',
  /_logoNode[\s\S]{0,600}fit: \[w, h\]/.test(docDef) && !/width: w, height: h, fit/.test(docDef),
  '_logoNode uses fit:[w,h] only (no width+height) so square & rectangular logos are not stretched');

// ── 2026-11-15 — Evidence photos left the items table ────────────────
// Photos used to be 52×39 pt inside a 120 pt column (portrait ≈1 cm wide).
// They now print as same-size tiles in a defects section. Parse the real
// constants and assert the tile row fits the A4 content width, photos keep
// their aspect ratio, and the items table only carries a narrow ref column.
(function () {
  const num = (re) => { const m = docDef.match(re); return m ? Number(m[1]) : NaN; };
  const PAGE_W = num(/const PAGE_W\s*=\s*([\d.]+)/);
  const MX     = num(/const PAGE_MX\s*=\s*(\d+)/);
  const COLS   = num(/const TILE_COLS\s*=\s*(\d+)/);
  const GAP    = num(/const TILE_GAP\s*=\s*(\d+)/);
  const W = Math.floor((PAGE_W - 2 * MX - GAP * (COLS - 1)) / COLS);
  check('docDef-photo-consts-present', [PAGE_W, MX, COLS, GAP].every(Number.isFinite),
    'pdfDocDef defines PAGE_W / PAGE_MX / TILE_COLS / TILE_GAP');
  check('docDef-tile-row-fits-page', Number.isFinite(W) && (COLS * W + GAP * (COLS - 1)) <= (PAGE_W - 2 * MX),
    'TILE_COLS × TILE_W + gaps must fit the A4 content width');
  check('docDef-tiles-big-enough', W >= 150,
    'evidence tiles are at least 150 pt wide (old cells were 52 pt)');
  check('docDef-page-margin-matches', /pageMargins:\s*\[PAGE_MX|pageMargins:\s*\[32,/.test(docDef) && MX === 32,
    'PAGE_MX matches the doc pageMargins');
  check('docDef-widths-use-ref-col', /widths:\s*planEnabled\s*\?\s*\[[^\]]*REF_COL_W\]\s*:\s*\[[^\]]*REF_COL_W\]/.test(docDef),
    'items table ends with the narrow REF_COL_W "รูป" column (no photos inside the table)');
  check('docDef-no-stale-80x60-photo', !/image:\s*cached,\s*width:\s*80,\s*height:\s*60/.test(docDef),
    'the old 80×60 photo cell is gone');
  check('docDef-photo-cell-uses-fit', /image:\s*cached,\s*fit:\s*\[TILE_W,\s*TILE_MAX_H\]/.test(docDef),
    'cached photo uses fit:[TILE_W, TILE_MAX_H] (aspect-preserving, full column width), not width+height');
  check('docDef-portrait-tile-3x4', /TILE_MAX_H\s*=\s*Math\.round\(TILE_W\s*\*\s*4\s*\/\s*3\)/.test(docDef),
    'portrait phone photos get a 3:4 box (owner 2026-11-15: thin strips between grey bars)');
  check('docDef-defects-before-table', docDef.indexOf('_evidenceSection(evidence, imageMap)') !== -1
      && docDef.indexOf('_evidenceSection(evidence, imageMap)') < docDef.indexOf('// ── Items table ──'),
    'the defects-with-photos section prints before the full items table');
})();

let failed = 0;
for (const r of results) {
  if (!r.ok) failed += 1;
  console.log((r.ok ? 'PASS' : 'FAIL') + ': ' + r.id + ': ' + r.msg);
}
console.log('\n' + results.length + ' checks - ' + (results.length - failed) + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
