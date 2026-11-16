// ============================================================
//  storagePathGuard — VERIFY-001 (2026-11-16, revised after review).
//
//  The Excel export reads photo and plan files with the ADMIN SDK
//  (bucket.file(path)), which ignores storage.rules. The paths come from the
//  inspection / unit documents, which any inspector of the org can write. So
//  without a check, someone could put ANOTHER company's file path into an
//  item and pull that photo into their own export.
//
//  The rule mirrors storage.rules exactly: a member may read every file of
//  their own org, nothing else. Room ids are NOT used: inspection.unitId is
//  written by the client, so a room check protects nothing (independent
//  review, 16 Nov) and wrongly refused plans of rooms opened by unit number.
//
//  Paths the app writes (src/data/storage.js):
//    inspections/{orgId}/{projectId}/{unitId}/{inspectionId}/{itemId}/{file}
//    inspections/{projectId}/{unitId}/{inspectionId}/{itemId}/{file}   (legacy, no org)
//    plans/{orgId}/{projectId}/{unitId}/{file}
//  Legacy photo paths carry no org, so (like storage.rules'
//  inspectionInCallerOrg) they pass only when their inspectionId is an
//  inspection doc of the same org. The caller looks those docs up and passes
//  the ids as ctx.legacyInspectionIds.
// ============================================================
'use strict';

function _parts(path) {
  if (typeof path !== 'string' || !path || path.length > 600) return null;
  if (path.charAt(0) === '/' || path.indexOf('\\') !== -1) return null;
  const parts = path.split('/');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || p === '.' || p === '..' || p !== p.trim()) return null;
  }
  return parts;
}

function _sameOrg(seg, ctx) {
  const canon = typeof ctx.canonicalize === 'function' ? ctx.canonicalize : function (x) { return x; };
  return canon(seg) === ctx.orgId;
}

// ctx: { orgId (canonical), canonicalize(org), legacyInspectionIds: Set|array }
function isAllowedPhotoPath(path, ctx) {
  const parts = _parts(path);
  if (!parts || !ctx || !ctx.orgId || parts[0] !== 'inspections') return false;
  if (parts.length === 7) return _sameOrg(parts[1], ctx);        // inspections/org/project/unit/insp/item/file
  if (parts.length === 6) {                                      // legacy inspections/project/unit/insp/item/file
    const ok = ctx.legacyInspectionIds;
    if (!ok) return false;
    return typeof ok.has === 'function' ? ok.has(parts[3]) : ok.indexOf(parts[3]) !== -1;
  }
  return false;
}

// Legacy (6-segment) photo paths whose inspection doc the caller must check.
function legacyInspectionIdsOf(paths) {
  const out = new Set();
  (paths || []).forEach(function (p) {
    const parts = _parts(p);
    if (parts && parts[0] === 'inspections' && parts.length === 6) out.add(parts[3]);
  });
  return out;
}

function isAllowedPlanPath(path, ctx) {
  const parts = _parts(path);
  if (!parts || !ctx || !ctx.orgId) return false;
  if (parts[0] !== 'plans' || parts.length !== 5) return false;   // plans/org/project/unit/file
  return _sameOrg(parts[1], ctx);
}

module.exports = {
  isAllowedPhotoPath: isAllowedPhotoPath,
  isAllowedPlanPath: isAllowedPlanPath,
  legacyInspectionIdsOf: legacyInspectionIdsOf
};
