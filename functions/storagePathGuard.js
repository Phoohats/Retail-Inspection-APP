// ============================================================
//  storagePathGuard — VERIFY-001 (2026-11-16).
//
//  The Excel export reads photo and plan files with the ADMIN SDK
//  (bucket.file(path)), which ignores storage.rules. The paths come from the
//  inspection / unit documents, which any inspector of the org can write. So
//  without a check, someone could put ANOTHER company's file path into an
//  item and pull that photo into their own export. These pure functions say
//  which paths an export for (orgId, unitId) may read.
//
//  Paths the app writes (src/data/storage.js):
//    inspections/{orgId}/{projectId}/{unitId}/{inspectionId}/{itemId}/{file}
//    inspections/{projectId}/{unitId}/{inspectionId}/{itemId}/{file}   (legacy, no org)
//    plans/{orgId}/{projectId}/{unitId}/{file}
//  Photos carried over from an earlier round of the same room keep their old
//  inspectionId, so the check is "same org + same room", not "same inspection".
// ============================================================
'use strict';

function _parts(path) {
  if (typeof path !== 'string' || !path || path.length > 600) return null;
  if (path.charAt(0) === '/' || path.indexOf('\\') !== -1) return null;
  const parts = path.split('/');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || p === '.' || p === '..') return null;
  }
  return parts;
}

// The room's ids as they can appear in a path (unitId and roomId aliases,
// plus the plan uploader's sanitized form).
function _unitIds(ctx) {
  const ids = [].concat(ctx.unitIds || [], ctx.unitId || []).filter(Boolean).map(String);
  const out = {};
  ids.forEach(function (id) { out[id] = true; out[id.replace(/[^A-Za-z0-9_-]/g, '_')] = true; });
  return out;
}

// ctx: { orgId (canonical), unitIds: [unitId, roomId], canonicalize(org) }
function isAllowedPhotoPath(path, ctx) {
  const parts = _parts(path);
  if (!parts || !ctx || !ctx.orgId) return false;
  const units = _unitIds(ctx);
  if (!Object.keys(units).length) return false;
  if (parts[0] !== 'inspections') return false;
  const canon = typeof ctx.canonicalize === 'function' ? ctx.canonicalize : function (x) { return x; };
  if (parts.length === 7) {            // inspections/org/project/unit/insp/item/file
    return canon(parts[1]) === ctx.orgId && units[parts[3]] === true;
  }
  if (parts.length === 6) {            // legacy inspections/project/unit/insp/item/file
    return units[parts[2]] === true;
  }
  return false;
}

function isAllowedPlanPath(path, ctx) {
  const parts = _parts(path);
  if (!parts || !ctx || !ctx.orgId) return false;
  if (parts[0] !== 'plans' || parts.length !== 5) return false;   // plans/org/project/unit/file
  const canon = typeof ctx.canonicalize === 'function' ? ctx.canonicalize : function (x) { return x; };
  if (canon(parts[1]) !== ctx.orgId) return false;
  const units = _unitIds(ctx);
  return Object.keys(units).length > 0 && units[parts[3]] === true;
}

module.exports = { isAllowedPhotoPath: isAllowedPhotoPath, isAllowedPlanPath: isAllowedPlanPath };
