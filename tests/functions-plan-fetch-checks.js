// Phase 3d (R4) — fetchPlanPinImages mock tests (no Storage/sharp needed).
// Proves the Excel plan-pin bake MATCHES the PDF behaviour + degrades safely:
//  - one floor shared by many pins is downloaded ONCE (cache bounds Storage)
//  - a deleted floor (set-yet-unmatched floorId) is skipped, never wrong-floor
//  - a legacy pin (floorId='') falls back to floors[0]
//  - oversized / gzip / metadata-less plans fail CLOSED (no download)
//  - the marker is a white halo + solid red dot (#e5484d, no rgba), clamped
// Run: node tests/functions-plan-fetch-checks.js
'use strict';
const PF = require('../functions/inspectionPlanFetch.js');
const { fetchPlanPinImages, _floorForPin, _markerSvg, _pkey, PLAN_CAPS } = PF;

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' — ' + detail : '')); }
}

// Fake bucket — records getMetadata()/download() per path.
function fakeBucket(files) {
  const calls = { getMetadata: [], download: [] };
  return {
    calls: calls,
    file(path) {
      const f = files[path] || {};
      return {
        async getMetadata() {
          calls.getMetadata.push(path);
          if (f.metaThrows) throw new Error('metadata unavailable');
          return [{ size: f.size, contentEncoding: f.contentEncoding }];
        },
        async download() {
          calls.download.push(path);
          if (f.downloadThrows) throw new Error('download failed');
          const n = f.bytes != null ? f.bytes : (Number(f.size) || 0);
          return [Buffer.alloc(n)];
        },
      };
    },
  };
}
// Fake sharp — chainable; toBuffer({resolveWithObject}) returns dims so the
// composite SVG can be sized; the composited toBuffer() returns the final jpeg.
const fakeSharp = () => {
  const chain = {
    rotate: () => chain, resize: () => chain, jpeg: () => chain, composite: () => chain,
    toBuffer: async (opts) => (opts && opts.resolveWithObject)
      ? { data: Buffer.from('base-jpeg'), info: { width: 200, height: 100 } }
      : Buffer.from('baked-jpeg-with-pin'),
  };
  return chain;
};

// Convenience: an item-level point (instId='') for itemId.
const pt = (itemId, instId) => ({ itemId: itemId, instId: instId || '' });
const pin = (itemId, floorId, x, y, instId) => ({ itemId: itemId, instId: instId || '', floorId: floorId || '', x: x == null ? 0.5 : x, y: y == null ? 0.5 : y });
const floor = (floorId, storagePath, label) => ({ floorId: floorId, storagePath: storagePath, label: label || floorId, downloadUrl: 'https://x/' + floorId });

(async function main() {
  // ── 1. Basic: one floor + one pin → one baked thumbnail w/ floor label ──
  {
    const b = fakeBucket({ 'plan/f1.jpg': { size: 200 * 1024 } });
    const r = await fetchPlanPinImages({
      points: [pt('s01')], pins: [pin('s01', 'f1')], floors: [floor('f1', 'plan/f1.jpg', 'ชั้น 35')],
      bucket: b, sharp: fakeSharp,
    });
    const key = _pkey('s01', '');
    ok('basic-baked', r.baked === 1 && r.planImages[key] && r.planImages[key].extension === 'jpeg');
    ok('basic-label', r.planImages[key].label === 'ชั้น 35', 'carries the floor label for the cell text');
    ok('basic-downloaded-once', b.calls.download.length === 1);
  }

  // ── 2. Many pins on ONE floor → floor downloaded ONCE (cache) ──
  {
    const b = fakeBucket({ 'plan/f1.jpg': { size: 200 * 1024 } });
    const r = await fetchPlanPinImages({
      points: [pt('s01'), pt('s02'), pt('w03')],
      pins: [pin('s01', 'f1'), pin('s02', 'f1'), pin('w03', 'f1')],
      floors: [floor('f1', 'plan/f1.jpg')], bucket: b, sharp: fakeSharp,
    });
    ok('shared-floor-baked-all', r.baked === 3, 'all three pins baked');
    ok('shared-floor-downloaded-once', b.calls.download.length === 1,
       'one floor shared by 3 pins is downloaded ONCE — Storage bounded by #floors, not #pins');
  }

  // ── 3. Deleted floor: pin.floorId set but not among floors → skipped, no wrong-floor ──
  {
    const b = fakeBucket({ 'plan/f1.jpg': { size: 200 * 1024 } });
    const r = await fetchPlanPinImages({
      points: [pt('s01')], pins: [pin('s01', 'f_deleted')], floors: [floor('f1', 'plan/f1.jpg')],
      bucket: b, sharp: fakeSharp,
    });
    ok('deleted-floor-skipped', r.baked === 0 && r.skipped === 1 && !r.planImages[_pkey('s01', '')],
       'a set-yet-unmatched floorId is the deleted-floor case → no thumbnail (never floors[0])');
    ok('deleted-floor-no-download', b.calls.download.length === 0);
  }

  // ── 4. Legacy pin (floorId='') → falls back to floors[0] ──
  {
    const b = fakeBucket({ 'plan/legacy.jpg': { size: 200 * 1024 } });
    const r = await fetchPlanPinImages({
      points: [pt('s01')], pins: [pin('s01', '')], floors: [floor('f_legacy', 'plan/legacy.jpg', 'ชั้น 1')],
      bucket: b, sharp: fakeSharp,
    });
    ok('legacy-pin-uses-first-floor', r.baked === 1 && r.planImages[_pkey('s01', '')].label === 'ชั้น 1');
  }

  // ── 5. Floor missing storagePath → cannot bake server-side → skip, no download ──
  {
    const b = fakeBucket({});
    const r = await fetchPlanPinImages({
      points: [pt('s01')], pins: [pin('s01', 'f1')], floors: [{ floorId: 'f1', label: 'x', downloadUrl: 'https://x' }],
      bucket: b, sharp: fakeSharp,
    });
    ok('no-storagepath-skipped', r.baked === 0 && r.skipped === 1 && b.calls.download.length === 0);
  }

  // ── 6. Oversized plan → skipped from metadata, never downloaded ──
  {
    const b = fakeBucket({ 'plan/big.jpg': { size: PLAN_CAPS.maxPlanBytes + 1 } });
    const r = await fetchPlanPinImages({
      points: [pt('s01')], pins: [pin('s01', 'f1')], floors: [floor('f1', 'plan/big.jpg')],
      bucket: b, sharp: fakeSharp,
    });
    ok('oversized-plan-skipped', r.baked === 0 && r.skipped === 1);
    ok('oversized-plan-no-download', b.calls.download.length === 0,
       'oversized plan stays in Storage — not pulled into the 512MiB function');
  }

  // ── 7. gzip plan → fail CLOSED (auto-decompress would defeat the size bound) ──
  {
    const b = fakeBucket({ 'plan/z.jpg': { size: 1024, contentEncoding: 'gzip' } });
    const r = await fetchPlanPinImages({
      points: [pt('s01')], pins: [pin('s01', 'f1')], floors: [floor('f1', 'plan/z.jpg')],
      bucket: b, sharp: fakeSharp,
    });
    ok('gzip-plan-skipped', r.baked === 0 && r.skipped === 1 && b.calls.download.length === 0);
  }

  // ── 8. Metadata unavailable → fail closed (skip, no download) ──
  {
    const b = fakeBucket({ 'plan/x.jpg': { metaThrows: true } });
    const r = await fetchPlanPinImages({
      points: [pt('s01')], pins: [pin('s01', 'f1')], floors: [floor('f1', 'plan/x.jpg')],
      bucket: b, sharp: fakeSharp,
    });
    ok('meta-unavailable-skipped', r.baked === 0 && r.skipped === 1 && b.calls.download.length === 0);
  }

  // ── 9. No pins / no floors → empty result, zero Storage work ──
  {
    const b = fakeBucket({ 'plan/f1.jpg': { size: 200 * 1024 } });
    const r1 = await fetchPlanPinImages({ points: [pt('s01')], pins: [], floors: [floor('f1', 'plan/f1.jpg')], bucket: b, sharp: fakeSharp });
    const r2 = await fetchPlanPinImages({ points: [pt('s01')], pins: [pin('s01', 'f1')], floors: [], bucket: b, sharp: fakeSharp });
    ok('no-pins-empty', r1.baked === 0 && Object.keys(r1.planImages).length === 0);
    ok('no-floors-empty', r2.baked === 0 && Object.keys(r2.planImages).length === 0);
    ok('no-pins-no-storage', b.calls.download.length === 0 && b.calls.getMetadata.length === 0);
  }

  // ── 10. Point with no matching pin → no thumbnail (Pass items / unpinned Fails) ──
  {
    const b = fakeBucket({ 'plan/f1.jpg': { size: 200 * 1024 } });
    const r = await fetchPlanPinImages({
      points: [pt('s01'), pt('s99')], pins: [pin('s01', 'f1')], floors: [floor('f1', 'plan/f1.jpg')],
      bucket: b, sharp: fakeSharp,
    });
    ok('unpinned-point-no-thumb', r.baked === 1 && !r.planImages[_pkey('s99', '')] && r.planImages[_pkey('s01', '')]);
  }

  // ── 11. maxFloors cap bounds downloads ──
  {
    const files = {}; const floors = []; const pins = []; const points = [];
    for (let i = 0; i < 5; i++) {
      files['plan/f' + i] = { size: 100 * 1024 };
      floors.push(floor('f' + i, 'plan/f' + i));
      pins.push(pin('item' + i, 'f' + i));
      points.push(pt('item' + i));
    }
    const b = fakeBucket(files);
    const r = await fetchPlanPinImages({ points, pins, floors, bucket: b, sharp: fakeSharp, caps: { maxFloors: 2, maxPlanBytes: 8 * 1024 * 1024, maxDim: 360 } });
    ok('maxfloors-cap', b.calls.download.length === 2 && r.baked === 2 && r.skipped === 3,
       'only 2 distinct floors downloaded; the rest skipped — downloads=' + b.calls.download.length);
  }

  // ── 12. _floorForPin unit (matches defects.html / pdfReport guard) ──
  {
    const floors = [floor('f1', 'a'), floor('f2', 'b')];
    const byFloor = { f1: floors[0], f2: floors[1] };
    ok('floorforpin-match', _floorForPin(floors, byFloor, { floorId: 'f2' }) === floors[1]);
    ok('floorforpin-legacy-first', _floorForPin(floors, byFloor, { floorId: '' }) === floors[0]);
    ok('floorforpin-deleted-null', _floorForPin(floors, byFloor, { floorId: 'gone' }) === null,
       'set-yet-unmatched floorId → null (never silently floors[0])');
  }

  // ── 13. _markerSvg: white halo + solid red dot, halo > dot, coords clamp ──
  {
    const svg = _markerSvg(200, 100, 0.5, 0.5);
    ok('marker-red-dot', svg.indexOf('#e5484d') !== -1 && svg.indexOf('rgba') === -1, 'solid red dot, no rgba');
    ok('marker-white-halo', svg.indexOf('#ffffff') !== -1, 'white halo ring under the dot');
    ok('marker-centred', svg.indexOf('cx="100"') !== -1 && svg.indexOf('cy="50"') !== -1, '(0.5,0.5) on 200x100 → (100,50)');
    const clamped = _markerSvg(200, 100, 1.5, -0.2);
    ok('marker-clamped', clamped.indexOf('cx="200"') !== -1 && clamped.indexOf('cy="0"') !== -1, 'out-of-range pin clamps to edge');
  }

  console.log('\n=== functions-plan-fetch: ' + pass + ' passed, ' + fail + ' failed ===');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
