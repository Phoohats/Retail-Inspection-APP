'use strict';
// Round 1-5 user + engineer review pass (read-only).

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
function R(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const inspect    = R('inspect.html');
const manager    = R('manager.html');
const index      = R('index.html');
const dashboard  = R('dashboard.html');
const defects    = R('defects.html');
const theme      = R('assets/css/anvinest-theme.css');
const branding   = R('assets/js/anvinest-branding.js');
const nav        = R('assets/js/anvinest-nav.js');
const pdfDoc     = R('src/print/pdfDocDef.js');

const findings = [];
function check(id, severity, ok, title, evidence) {
  findings.push({ id, severity, ok, title, evidence: evidence || '' });
}

// ── USER-TESTER LENS ─────────────────────────────────────────────
const PAGES = [
  ['index', index],
  ['inspect', inspect],
  ['dashboard', dashboard],
  ['defects', defects],
  ['manager', manager]
];

for (const [name, html] of PAGES) {
  check(name + '-theme', 'P1',
    /anvinest-theme\.css/.test(html),
    name + '.html loads anvinest-theme.css');
  check(name + '-branding', 'P1',
    /anvinest-branding\.js/.test(html),
    name + '.html loads anvinest-branding.js');
  check(name + '-nav', 'P1',
    /anvinest-nav\.js/.test(html),
    name + '.html loads anvinest-nav.js');
}

// branding loader runs BEFORE nav (apply runs before drawer DOM built)
for (const [name, html] of PAGES) {
  const bIdx = html.indexOf('anvinest-branding.js');
  const nIdx = html.indexOf('anvinest-nav.js');
  check(name + '-loadorder', 'P2',
    bIdx > 0 && nIdx > 0 && bIdx < nIdx,
    name + '.html: branding.js loads BEFORE nav.js',
    bIdx > nIdx ? ('branding at ' + bIdx + ', nav at ' + nIdx) : '');
}

// pdfDocDef fallback story
check('pdfdef-fallback', 'P1',
  /b\.primary\s*\|\|\s*['"]#176A61['"]/.test(pdfDoc),
  'pdfDocDef bakes Anvinest defaults — works even when branding not loaded');

// ── ENGINEER-REVIEWER LENS ────────────────────────────────────────

// Cache key consistency
const inspectKeys = [...new Set((inspect.match(/v=20260519-anvinest-r\d+/g) || []))];
check('cache-uniform', 'P3',
  inspectKeys.length <= 2,
  'cache keys consistent (r1 unchanged + r5 latest)',
  'keys found: ' + inspectKeys.join(', '));

// Excel title — make sure it's not injecting unescaped user input
const xssExcelTitle = /class="title">\s*'\s*\+\s*escapeHtml\(brandName\)/.test(inspect);
check('xss-excel-title-escaped', 'P1',
  xssExcelTitle,
  'Excel title escapes brandName (XSS-safe)');

// Branding _writeLocal wrapped in try/catch
check('branding-write-safe', 'P2',
  /_writeLocal[\s\S]{0,400}try\s*\{/.test(branding),
  '_writeLocal() wrapped in try/catch for quota errors');

// Firestore listener has error handler
check('branding-listener-safe', 'P2',
  /onSnapshot\([\s\S]{0,1500}function\s*\(err\)/.test(branding),
  'onSnapshot has error handler');

// Reset clears both localStorage AND Firestore
check('branding-reset-cleans-both', 'P1',
  /resetBranding[\s\S]{0,500}localStorage\.removeItem[\s\S]{0,400}\.doc\(DOC_ID\)\.delete/.test(branding),
  'reset() clears both localStorage AND deletes Firestore doc');

// Drawer overlay z-index hierarchy
check('drawer-zindex-hierarchy', 'P3',
  /\.anv-drawer-overlay[\s\S]{0,200}z-index:\s*999/.test(theme) &&
  /\.anv-drawer\s*\{[^}]*z-index:\s*1000/.test(theme),
  'overlay z-index 999 < drawer z-index 1000');

// Drawer ESC key handler
check('drawer-esc-key', 'P3',
  /Escape[\s\S]{0,200}setOpen\(false\)/.test(nav),
  'drawer ESC key closes drawer');

// Drawer ARIA wiring
check('drawer-aria', 'P2',
  /aria-controls/.test(nav) && /aria-expanded/.test(nav) && /aria-hidden/.test(nav),
  'hamburger + drawer have full ARIA wiring');

// Save button disable-during-write race protection
check('save-disables-during-write', 'P2',
  /anvSaveBtn[\s\S]{0,500}btn\.disabled\s*=\s*true/.test(manager),
  'Brand Settings save button disables during write');

// 2026-05-19 v3 (user feedback): watermark removed entirely for a
// more premium feel. Test now asserts the watermark IS gone.
check('r5-watermark-removed', 'P3',
  !/background:\s*function/.test(pdfDoc),
  'PDF watermark removed (user feedback — looks more premium without)');

// SVG-vs-raster logo discrimination
check('r5-svg-vs-image-discrim', 'P1',
  /indexOf\(['"]data:image\/svg\+xml['"]\)\s*===\s*0/.test(pdfDoc),
  'pdfDocDef discriminates SVG vs raster logo (uses {svg:} vs {image:})');

// PDF header 3-column layout
check('r5-header-3col', 'P3',
  /width:\s*64[\s\S]{0,400}width:\s*['"]\*['"][\s\S]{0,400}width:\s*['"]auto['"]/.test(pdfDoc),
  'PDF header is 3-column: logo (64) + wordmark (*) + doc# (auto)');

// Real-time cache stay-fresh
check('branding-cache-revalidate', 'P2',
  /onSnapshot\([\s\S]{0,1500}_writeLocal/.test(branding),
  'onSnapshot updates local cache on every push');

// Edit-lock guards retained from earlier round
check('edit-lock-helper', 'P1',
  /_isInspectionEditable\(\)/.test(inspect),
  'edit-lock helper still gates editing post-submit');

// Timeout invariant retained
const sub = Number((inspect.match(/CLOUD_SUBMIT_TIMEOUT_MS\s*=\s*(\d+)/) || [])[1]);
const sig = Number((inspect.match(/CLOUD_SIGNOFF_TIMEOUT_MS\s*=\s*(\d+)/) || [])[1]);
check('timeout-budget', 'P1',
  sub >= 90000 && sig >= 40000,
  'timeout budgets ≥ inner-stack worst-case',
  'submit=' + sub + ', signoff=' + sig);

// Default font on PDF
check('pdf-font-default', 'P2',
  /DEFAULT_FONT\s*=\s*['"]Sarabun['"]/.test(pdfDoc),
  'PDF default font Sarabun (Thai-safe)');

// Mobile responsive — anv-brand-grid stacks on narrow viewport
check('mobile-brand-grid-stacks', 'P3',
  /@media\s*\(max-width:\s*920px\)[\s\S]{0,400}anv-brand-grid[\s\S]{0,200}grid-template-columns:\s*1fr/.test(theme),
  'Brand Settings form stacks on ≤ 920 px (mobile)');

// pdfReport file integrity check — does it still call buildDocDefinition?
const pdfReport = R('src/print/pdfReport.js');
check('pdfReport-uses-docDef', 'P1',
  /PdfDocDef\.buildDocDefinition/.test(pdfReport),
  'pdfReport.js still calls PdfDocDef.buildDocDefinition');

// pdfReport passes inspection + unit + imageMap to docDef
check('pdfReport-imageMap-passed', 'P2',
  /buildDocDefinition\([^,)]+,[^,)]+,\s*[a-zA-Z_$][\w$]*,/.test(pdfReport),
  'pdfReport passes imageMap (photos) to docDef');

// Status pill component for inspectors
check('status-pill-component', 'P3',
  /\.status-pill\.pass/.test(theme) && /\.status-pill\.fail/.test(theme) && /\.status-pill\.pending/.test(theme),
  'status-pill component covers pass/fail/pending');

// Score grade for managers
check('score-grade-component', 'P3',
  /\.score-grade\.A/.test(theme) && /\.score-grade\.F/.test(theme),
  'score-grade component covers A-F');

// Sigpad gold border (from Round 1)
check('sigpad-gold-border', 'P3',
  /#sigPadDrawWrap[\s\S]{0,200}border-color:\s*var\(--anv-gold\)/.test(theme),
  'sigpad has gold border (replaces old red)');

// ── Report ──
const sevOrder = { P1: 0, P2: 1, P3: 2 };
findings.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);

const passCount = findings.filter(f => f.ok).length;
const failCount = findings.length - passCount;
const failsBySev = { P1: 0, P2: 0, P3: 0 };

for (const f of findings) {
  const tag = f.ok ? 'PASS' : 'FAIL';
  const extra = f.evidence ? '  — ' + f.evidence : '';
  console.log('[' + tag + '] ' + f.severity + ' · ' + f.title + extra);
  if (!f.ok) failsBySev[f.severity]++;
}

console.log('');
console.log('=== ' + passCount + '/' + findings.length + ' pass · ' +
  failsBySev.P1 + ' P1 fail · ' +
  failsBySev.P2 + ' P2 fail · ' +
  failsBySev.P3 + ' P3 fail ===');

process.exit(failCount ? 1 : 0);
