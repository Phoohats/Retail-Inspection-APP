// ============================================================
//  Phase 2B-2 — PURE export model. Firestore inspection doc → the
//  row/point model the xlsx builder consumes. No Firebase, no network,
//  no ExcelJS — just data shaping, so it is unit-testable in node.
//
//  Mirrors the Phase 2A client loop (src/export/inspectionExcel.js):
//  one row per defect point — item = point "1", then each VISIBLE
//  (non-soft-deleted) sub-instance = "2", "3", … Each point lists its
//  photo refs {photoId, storagePath, pendingUpload}; the orchestrator
//  (the callable) downloads the non-pending ones and counts the rest.
// ============================================================
'use strict';

function _visibleInstances(instances) {
  return (instances || [])
    .filter(function (x) { return x && !x.deletedAt; })
    .slice()
    .sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
}

function _photoRefs(photos) {
  return (photos || []).map(function (p) {
    p = p || {};
    var storagePath = p.storagePath || p.path || '';
    return {
      photoId: p.photoId || '',
      storagePath: storagePath,
      // Pending = not yet durable in Storage (no path, or flagged). The
      // server can only embed photos that already live in Storage.
      pendingUpload: Boolean(p.pendingUpload || !storagePath),
    };
  }).filter(function (r) { return r.photoId; });
}

// inspection = the Firestore inspection doc (items[] with instances[]/photos[])
// → { points: [{ no, category, name, pointNo, result, severity, note,
//                forcePass, photos:[{photoId, storagePath, pendingUpload}] }],
//     pendingCount }
function buildExportModel(inspection) {
  inspection = inspection || {};
  var items = inspection.items || [];
  var points = [];
  var pendingCount = 0;
  var no = 0;

  function pushPoint(item, pointNo, instId, result, severity, note, forcePass, photos) {
    no++;
    var refs = _photoRefs(photos);
    refs.forEach(function (r) { if (r.pendingUpload) pendingCount++; });
    points.push({
      no: no,
      category: item.category || '',
      name: item.name || '',
      pointNo: pointNo,
      // itemId/instId let the orchestrator match a plan pin to this point
      // (pins are keyed by itemId + instId; placement is item-level, instId='').
      itemId: item.id || '',
      instId: instId || '',
      result: result || 'pending',
      severity: severity || '',
      note: note || '',
      forcePass: forcePass || '',
      photos: refs,
    });
  }

  items.forEach(function (item) {
    item = item || {};
    pushPoint(item, '1', '',
      item.result || item.status || 'pending', item.severity, item.note,
      item.forcedPass ? (item.forcePassReason || 'Force pass') : '', item.photos);
    _visibleInstances(item.instances).forEach(function (inst, i) {
      // instId MUST equal the field the pin was saved under: inspect.html's
      // savePlanPin uses inst.id (instances carry `id`, never `instId`). Use
      // inst.id directly so the Excel plan-pin match can never silently diverge.
      pushPoint(item, String(i + 2), (inst.id || ''),
        inst.result || 'fail', inst.severity, inst.note, '', inst.photos);
    });
  });

  return { points: points, pendingCount: pendingCount };
}

module.exports = { buildExportModel: buildExportModel };
