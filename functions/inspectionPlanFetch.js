// ============================================================
//  Phase 3d (R4) — server-side plan-pin bake for the Excel export.
//
//  The PDF report already bakes each defect's pin onto its floor plan
//  (src/print/pdfReport.js → PdfImages.compositePlanPin). The server Excel
//  export must MATCH: every Fail point that has a pin shows the same
//  plan-with-pin thumbnail in the "ตำแหน่งบนแบบ" column. This module is the
//  bake loop — like inspectionPhotoFetch, all impure deps (Storage `bucket`,
//  `sharp`) are INJECTED so the whole thing is unit-testable with fakes.
//
//  Coordinate convention matches the inspect overlay / defects overlay / PDF
//  bake: pin {x,y} normalised 0–1, top-left origin, y-down. The marker is a
//  white halo + solid red dot (#e5484d, NO rgba — same as _drawPinMarker),
//  radius = 3.5% of the short edge (min 6px).
//
//  Workload safety (a hostile/huge unit must not OOM the 512MiB function):
//   • Each floor plan is downloaded + downscaled ONCE and cached (bounded by
//     #floors, not #pins) — many pins on one floor reuse the same base.
//   • Pre-download size gate from object metadata; FAIL-CLOSED if the size is
//     unknowable or the object is compressed (gzip auto-decompress defeats the
//     stored-size bound — same gzip-bomb guard as the photo loop).
//   • A floor whose plan fails to load is skipped (counted) — never fatal.
// ============================================================
'use strict';

const { isUnsafeContentEncoding } = require('./inspectionExportAccess');

// Conservative caps for the plan bake (separate from the photo caps).
const PLAN_CAPS = {
  maxFloors: 24,                       // hard ceiling on distinct floor plans we download
  maxPlanBytes: 8 * 1024 * 1024,       // skip a single plan original larger than this
  maxDim: 360,                         // downscale long edge → ~120pt cell, matches PDF bake
};

function _clamp01(n) { const v = Number(n); return v < 0 ? 0 : (v > 1 ? 1 : (Number.isFinite(v) ? v : 0)); }
function _pkey(itemId, instId) { return String(itemId || '') + '|' + String(instId || ''); }

// Resolve which floor a pin sits on. A legacy pin (no floorId) falls back to
// the first floor; a SET-yet-unmatched floorId means that floor was deleted →
// return null so we never bake the pin onto the WRONG floor (matches
// defects.html _floorForPin and pdfReport's byFloor guard).
function _floorForPin(floors, byFloor, pin) {
  const fid = (pin && pin.floorId) || '';
  if (fid) return byFloor[fid] || null;
  return floors[0] || null;
}

// Build the SVG marker overlay (sized to the resized plan WxH).
function _markerSvg(w, h, x, y) {
  const r = Math.max(6, Math.round(Math.min(w, h) * 0.035));
  const halo = r + Math.max(2, Math.round(r * 0.45));
  const cx = Math.round(_clamp01(x) * w);
  const cy = Math.round(_clamp01(y) * h);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">'
    + '<circle cx="' + cx + '" cy="' + cy + '" r="' + halo + '" fill="#ffffff"/>'
    + '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#e5484d"/>'
    + '</svg>';
}

// opts: { points, floors, pins, bucket, sharp, caps?, onWarn? }
//   points — model.points (each has itemId/instId)
//   floors — unit.planFloors[] (each {floorId, label, storagePath, downloadUrl})
//   pins   — plan pin docs [{itemId, instId, floorId, x, y}]
//   bucket — admin.storage().bucket()-like (bucket.file(path).getMetadata()/.download())
//   sharp  — the sharp factory
// → { planImages: { [pointKey]: { buffer, extension:'jpeg', label } }, baked, skipped }
async function fetchPlanPinImages(opts) {
  opts = opts || {};
  const points = Array.isArray(opts.points) ? opts.points : [];
  const floors = Array.isArray(opts.floors) ? opts.floors : [];
  const pins = Array.isArray(opts.pins) ? opts.pins : [];
  const bucket = opts.bucket;
  const sharp = opts.sharp;
  const caps = opts.caps || PLAN_CAPS;
  const onWarn = typeof opts.onWarn === 'function' ? opts.onWarn : function () {};
  const isAllowedPath = typeof opts.isAllowedPath === 'function' ? opts.isAllowedPath : null;

  const planImages = {};
  let baked = 0, skipped = 0;

  if (!floors.length || !pins.length || !bucket || !sharp) {
    return { planImages, baked, skipped };
  }

  const byFloor = {};
  floors.forEach(function (f) { if (f && f.floorId) byFloor[f.floorId] = f; });

  // Match a point to its pin by itemId + instId (item-level pins use instId='').
  const pinByPoint = {};
  pins.forEach(function (p) {
    if (p && p.itemId) pinByPoint[_pkey(p.itemId, p.instId)] = p;
  });

  // Per-floor base (downloaded + downscaled jpeg) cache — null = known-bad.
  const baseCache = {};
  let floorsDownloaded = 0;

  async function _floorBase(floor) {
    const fid = floor.floorId;
    if (Object.prototype.hasOwnProperty.call(baseCache, fid)) return baseCache[fid];
    if (!floor.storagePath) { baseCache[fid] = null; return null; }     // can't bake without a path
    // VERIFY-001 (2026-11-16) — the plan file must belong to this org + room.
    if (isAllowedPath && !isAllowedPath(floor.storagePath)) { baseCache[fid] = null; onWarn(fid, 'plan path outside this org/room'); return null; }
    if (floorsDownloaded >= caps.maxFloors) { baseCache[fid] = null; return null; }
    try {
      // Pre-download size gate — FAIL-CLOSED on unknowable / compressed size.
      let metaBytes = NaN, encoding;
      try {
        const meta = (await bucket.file(floor.storagePath).getMetadata())[0];
        metaBytes = Number(meta && meta.size);
        encoding = meta && meta.contentEncoding;
      } catch (e) { metaBytes = NaN; }
      if (!Number.isFinite(metaBytes) || metaBytes < 0 || isUnsafeContentEncoding(encoding)
          || metaBytes > caps.maxPlanBytes) {
        baseCache[fid] = null; return null;
      }
      floorsDownloaded++;
      const raw = (await bucket.file(floor.storagePath).download())[0];
      if (!raw || raw.length > caps.maxPlanBytes) { baseCache[fid] = null; return null; }
      const res = await sharp(raw)
        .rotate()                                                        // honour EXIF orientation
        .resize(caps.maxDim, caps.maxDim, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 78 })
        .toBuffer({ resolveWithObject: true });
      const base = { buf: res.data, w: res.info.width, h: res.info.height };
      baseCache[fid] = base;
      return base;
    } catch (e) {
      baseCache[fid] = null;
      onWarn(fid, e && e.message);
      return null;
    }
  }

  for (const pt of points) {
    const pin = pinByPoint[_pkey(pt.itemId, pt.instId)];
    if (!pin) continue;
    const floor = _floorForPin(floors, byFloor, pin);
    if (!floor) { skipped++; continue; }       // deleted floor → no thumbnail (never wrong floor)
    try {
      const base = await _floorBase(floor);
      if (!base) { skipped++; continue; }
      const svg = _markerSvg(base.w, base.h, pin.x, pin.y);
      const buffer = await sharp(base.buf)
        .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
        .jpeg({ quality: 78 })
        .toBuffer();
      planImages[_pkey(pt.itemId, pt.instId)] = {
        buffer: buffer, extension: 'jpeg', label: floor.label || '',
      };
      baked++;
    } catch (e) {
      skipped++;
      onWarn(pt.itemId, e && e.message);
    }
  }

  return { planImages: planImages, baked: baked, skipped: skipped };
}

module.exports = {
  fetchPlanPinImages: fetchPlanPinImages,
  _floorForPin: _floorForPin,
  _markerSvg: _markerSvg,
  _pkey: _pkey,
  PLAN_CAPS: PLAN_CAPS,
};
