// Phase 3d — plan-pin composite checks for src/print/pdfImages.js.
// _drawPinMarker is DOM-free (takes a 2d-context only), so we behaviorally
// test the coordinate math with a fake ctx — plus static checks that the pin
// flows through the existing canvas/loader pipeline. Run: node tests/pdf-plan-pin-checks.js
'use strict';
const fs = require('fs');
const path = require('path');

// The module is an IIFE that attaches `PdfImages` to globalThis. Requiring it
// runs the IIFE (no DOM touched at load) and populates global.PdfImages.
require('../src/print/pdfImages.js');
const P = global.PdfImages;
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const src = read('src/print/pdfImages.js');
const docDef = read('src/print/pdfDocDef.js');
const report = read('src/print/pdfReport.js');
const defects = read('defects.html');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

// Fake 2d context that records arc() calls + fillStyle assignments.
function fakeCtx() {
  const calls = { arc: [], fills: [], fillStyles: [] };
  return {
    _calls: calls,
    beginPath() {},
    arc(cx, cy, r) { calls.arc.push({ cx, cy, r }); },
    set fillStyle(v) { calls.fillStyles.push(v); },
    get fillStyle() { return calls.fillStyles[calls.fillStyles.length - 1]; },
    fill() { calls.fills.push(1); },
  };
}

ok('exports-present',
  P && typeof P._drawPinMarker === 'function' && typeof P.compositePlanPin === 'function',
  '_drawPinMarker + compositePlanPin exposed');

// ── centre pin maps to centre pixels; draws halo + dot ──
{
  const ctx = fakeCtx();
  const r = P._drawPinMarker(ctx, { x: 0.5, y: 0.5 }, 200, 100);
  const a = ctx._calls.arc;
  ok('centre-pin-coords', r === true && a.length === 2 && a[0].cx === 100 && a[0].cy === 50 && a[1].cx === 100 && a[1].cy === 50,
     'pin (0.5,0.5) on 200x100 → (100,50)');
  ok('halo-then-dot', a[0].r > a[1].r && ctx._calls.fills.length === 2,
     'halo radius > dot radius, two fills (white ring + red dot)');
  ok('dot-is-red', ctx._calls.fillStyles[1] === '#e5484d' && ctx._calls.fillStyles[0] === '#ffffff',
     'solid red dot over white ring (no rgba)');
}

// ── coords clamp to [0,1] so a bad pin never draws off-canvas ──
{
  const ctx = fakeCtx();
  P._drawPinMarker(ctx, { x: 1.5, y: -0.2 }, 200, 100);
  const a = ctx._calls.arc;
  ok('clamp-out-of-range', a.length === 2 && a[0].cx === 200 && a[0].cy === 0,
     'pin (1.5,-0.2) clamped → (200,0)');
}

// ── non-finite / missing inputs are a safe no-op ──
{
  const c1 = fakeCtx(); ok('nan-noop', P._drawPinMarker(c1, { x: NaN, y: 0.5 }, 200, 100) === false && c1._calls.arc.length === 0);
  const c2 = fakeCtx(); ok('missing-pin-noop', P._drawPinMarker(c2, null, 200, 100) === false && c2._calls.arc.length === 0);
  ok('missing-ctx-noop', P._drawPinMarker(null, { x: 0.5, y: 0.5 }, 200, 100) === false);
}

// ── radius scales with the short edge, min 4px ──
{
  const ctx = fakeCtx();
  P._drawPinMarker(ctx, { x: 0.5, y: 0.5 }, 1000, 1000); // 1000*0.035 = 35
  ok('radius-scales', ctx._calls.arc[1].r === 35, 'r = 3.5% of short edge (1000 → 35)');
  const tiny = fakeCtx();
  P._drawPinMarker(tiny, { x: 0.5, y: 0.5 }, 50, 50); // 50*0.035=1.75 → max(4,2)=4
  ok('radius-min', tiny._calls.arc[1].r === 4, 'tiny plan clamps radius to 4px floor');
}

// ── static: the pin flows through the existing canvas + loader pipeline ──
ok('canvas-draws-pin', /if \(opts && opts\.pin\) _drawPinMarker\(ctx,/.test(src),
  '_canvasToCompressedDataUrl overlays the pin after drawImage');
ok('smallpng-forces-canvas', /&& !\(opts && opts\.pin\)\)\s*\{\s*\n\s*return _blobToDataUrl/.test(src),
  'small-PNG fast path is skipped when a pin is set (so the pin is never lost)');
ok('composite-reuses-fetchone', /_fetchOne\(planUrl, timeoutMs, log, merged\)/.test(src),
  'compositePlanPin reuses the proven 2-layer loader (fetch→blob, <img crossorigin>)');

// ── B7 fix: compositePlanPin routes a data: URL through the canvas so the pin bakes ──
ok('b7-dataurl-through-canvas',
  /if \(pin && _isDataUrl\(planUrl\)\)/.test(src) && /_imageElementToDataUrl\(planUrl, timeoutMs, merged\)/.test(src),
  'a data: URL plan with a pin is routed through <img>+canvas (else _fetchOne returns it un-pinned)');

// ── B3 + 2A wiring: PDF embeds the baked plan+pin per POINT (item + instances) ──
ok('b3-docdef-threads-map',
  /function _itemRow\(no, item, imageMap, planPinMap, planEnabled(, ref)?\)/.test(docDef)
  && /function _planCell\(itemId, instId, planPinMap\)/.test(docDef)
  && /function _instanceRow\(item, inst, idx, imageMap, planPinMap, planEnabled(, ref)?\)/.test(docDef)
  && /const planPinMap = opts\.planPinMap \|\| \{\}/.test(docDef),
  'pdfDocDef threads planPinMap → _itemRow + _instanceRow → _planCell(itemId,instId)');
ok('b3-docdef-embeds-plan',
  /const key = String\(itemId \|\| ''\) \+ '\|' \+ String\(instId \|\| ''\)/.test(docDef)
  && /planPinMap\[key\]/.test(docDef)
  && /image: entry\.img, width: 92/.test(docDef) && /push\(\{ text: entry\.label/.test(docDef),
  '_planCell embeds the baked plan image + floor label, keyed by itemId|instId');
// 2A — per-instance sub-rows: each visible instance becomes its own table row
ok('2a-instance-subrows',
  /\(item\.instances \|\| \[\]\)\.filter\(x => x && !x\.deletedAt\)/.test(docDef)
  && /tableBody\.push\(_instanceRow\(item, inst, idx, imageMap, planPinMap, planEnabled(, ref)?\)\)/.test(docDef)
  && /text: 'จุดที่ ' \+ \(idx \+ 2\)/.test(docDef),
  'each visible sub-defect point (instance) renders as its own indented row');
// 2A — the ตำแหน่ง column is conditional on planEnabled (column added only with plans)
ok('fixcol-conditional-column',
  // 2026-06-23 — the photo column literal 120 is now the PHOTO_COL_W constant
  // (cell size is derived from it to stop the 2-up photo overflow). Accept either.
  /widths: planEnabled \? \[18, '\*', \d+, \d+, \d+, 100, (?:120|PHOTO_COL_W|REF_COL_W)\] : \[18, '\*', \d+, \d+, \d+, (?:120|PHOTO_COL_W|REF_COL_W)\]/.test(docDef)
  && /const colCount = planEnabled \? 7 : 6/.test(docDef)
  && /colSpan: c/.test(docDef)
  && /_hCell\('ตำแหน่ง', true\)/.test(docDef),
  'ตำแหน่ง column is conditional on planEnabled (7 col on / 6 col off; colSpan + widths follow)');
ok('b3-report-composites',
  /root\.PdfImages\.compositePlanPin\(fl\.downloadUrl, pin,/.test(report)
  && /planPinMap\[String\(pin\.itemId\) \+ '\|' \+ String\(pin\.instId \|\| ''\)\] = \{ img: baked, label: fl\.label/.test(report)
  && /planPinMap: planPinMap/.test(report),
  'pdfReport composites plan+pins keyed by itemId|instId and passes planPinMap');
// 2A — instance photos reach the imageMap; planEnabled threaded from inspection
ok('2a-report-instance-photos',
  /\(item\.instances \|\| \[\]\)\.filter\(x => x && !x\.deletedAt\)\.forEach\(inst =>/.test(report)
  && /planEnabled: !!\(inspection && inspection\.planPinEnabled\)/.test(report),
  'pdfReport collects instance photos into imageMap + passes planEnabled (column gate)');
ok('b3-report-nonfatal',
  /plan-pin composite skipped/.test(report),
  'plan-pin compositing is non-fatal — the report still renders if it fails');

// ── B2 wiring: defects.html screen item-list (overlay, no canvas) ──
ok('b2-hydrate-exists',
  /async function hydrateDefectPlans\(/.test(defects) && /hydrateDefectPlans\(defects\);/.test(defects),
  'defects.html hydrates each defect cell with its unit plan after render');
ok('b2-match-by-field',
  /p\.itemId === d\.itemId && \(p\.instId \|\| ''\) === inst/.test(defects),
  'pins match defects by itemId/instId field (no planPointKey dependency in defects.html)');
ok('b2-overlay-positioned',
  /left:' \+ x \+ '%;top:' \+ y \+ '%/.test(defects) && /id="dloc-/.test(defects),
  'screen pin is an absolute overlay dot at x%/y% (no canvas → no CORS)');
ok('b2-grouped-cached',
  /_defectPlanCache/.test(defects) && /byUnit\[/.test(defects),
  'plans are loaded grouped + cached by unit (O(units), not O(defects))');

// ── R3 — multi-floor: report picks the plan by pin.floorId + shows floor label ──
ok('b2-floor-aware',
  /function _floorForPin\(/.test(defects) && /unit\.planFloors/.test(defects) && /floor\.downloadUrl/.test(defects),
  'B2 resolves each pin to its floor plan (planFloors + pin.floorId), with legacy planImage fallback');
ok('b2-floor-label', /flLabel = escHtml\(floor\.label/.test(defects),
  'B2 shows the floor label badge on the location thumbnail');
ok('b3-floor-aware',
  /unit\.planFloors/.test(report) && /byFloor\[pin\.floorId\]/.test(report),
  'B3 (pdfReport) bakes each pin onto ITS floor plan (by pin.floorId)');

// ── Team-test fixes (round 2) ──
ok('fix1-img-onerror',
  /function _planImgError\(/.test(defects) && /onerror="_planImgError\(this\)"/.test(defects),
  'fix1: plan <img> has onerror → empty cell (no broken-image + floating pin)');
ok('fix2-pdf-thumbnail',
  /maxImageDimension: 360/.test(report),
  'fix2: plan baked at 360px (not 1280px) for the ~120pt cell — avoids PDF bloat');
ok('fix3-parallel-hydrate',
  /await Promise\.all\(Object\.keys\(byUnit\)\.map/.test(defects),
  'fix3: hydrateDefectPlans loads units in parallel (cache de-dupes)');
ok('fix4-canonical-unitid',
  /getPlanPins\(\(unit && unit\.id\) \|\| unitId\)/.test(defects)
  && /function _pinUnitId\(\)/.test(read('inspect.html'))
  && /savePlanPin\(_pinUnitId\(\)/.test(read('inspect.html')),
  'fix4: pins keyed by resolved unit.id everywhere (write + B2 + B3) — no legacy-link mismatch');

console.log('\n=== pdf-plan-pin: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
