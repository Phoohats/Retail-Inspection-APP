// ============================================================
//  Defects — _deterministicDefectId / createDefectFromItem / getDefects / updateDefectStatus
//  Extracted from src/data/firestore.js on 2026-05-19 as part of
//  Phase 2 module split. All globals (constants, helpers, normalizers,
//  COLLECTIONS, LOCAL_KEYS, db, _queueWithTimeout, _now, _uid,
//  _localGet/_localSet, _currentUid, _serverOrIso, _appendAuditLog,
//  _normalizeInspection/_normalizeUnit, USE_FIREBASE, etc.) are
//  defined in firestore.js — load AFTER firestore.js.
// ============================================================

function _deterministicDefectId(inspection, item) {
  const inspId = String(inspection && inspection.id || 'noinsp')
    .replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const itemId = String(item && item.id || 'noitem')
    .replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const round = Number(inspection && inspection.round || 1);
  return `defect_${inspId}_${itemId}_r${round}`;
}

async function createDefectFromItem(inspection, item, opts = {}) {
  // opts.timeoutMs — inner cap for the .set() call. Default 15 s; submit
  // flow passes this through from its own budget when the network is slow.
  // Prefer the existing linkedDefectId for backward compatibility with
  // inspections that already have a non-deterministic defect linked from
  // before this fix. Otherwise compute a deterministic id so retry after
  // partial submit failure cannot create duplicate defect docs.
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000;
  const id = item.linkedDefectId || _deterministicDefectId(inspection, item);
  const data = {
    id,
    unitId: inspection.unitId,
    projectId: inspection.projectId,
    inspectionId: inspection.id,
    round: inspection.round || 1,
    itemId: item.id,
    category: item.category || '',
    name: item.name || '',
    severity: item.severity || 'minor',
    status: 'open',
    description: item.note || '',
    assignedTo: '',
    dueDate: '',
    fixNotes: '',
    photos: item.photos || [],
    isArchived: false,
    createdBy: _currentUid(),
    updatedBy: _currentUid(),
    createdAt: _serverOrIso(),
    updatedAt: _serverOrIso()
  };
  if (USE_FIREBASE && db) {
    // No silent localStorage fallback during submit — if Firebase rejects, we
    // throw so the caller can surface a real error and the user can retry.
    const { id: _id, ...writeData } = data;
    try {
      await _queueWithTimeout(
        db.collection(COLLECTIONS.DEFECTS).doc(id).set(writeData, { merge: true }),
        timeoutMs,
        'defect write'
      );
    } catch (e) {
      if (typeof window !== 'undefined') {
        window.__lastFirestoreError = {
          code: e && e.code ? String(e.code) : 'firestore/unknown',
          message: e && e.message ? String(e.message) : '',
          where: 'createDefectFromItem',
          timeoutMs: e && e.timeoutMs ? e.timeoutMs : null,
          at: _now()
        };
      }
      throw e;
    }
    return data;
  }
  // Firebase not configured — local-only mode is fine for dev.
  const all = _localGet(LOCAL_KEYS.DEFECTS) || {};
  all[id] = { ...data, createdAt: _now(), updatedAt: _now() };
  _localSet(LOCAL_KEYS.DEFECTS, all);
  return all[id];
}

async function getDefects(filters = {}) {
  if (USE_FIREBASE && db) {
    try {
      let q = db.collection(COLLECTIONS.DEFECTS);
      if (filters.unitId) q = q.where('unitId', '==', filters.unitId);
      if (filters.projectId) q = q.where('projectId', '==', filters.projectId);
      if (filters.inspectionId) q = q.where('inspectionId', '==', filters.inspectionId);
      if (filters.status) q = q.where('status', '==', filters.status);
      const snap = await q.get();
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) { console.warn('getDefects:', e.message); }
  }
  let defects = Object.values(_localGet(LOCAL_KEYS.DEFECTS) || {});
  Object.entries(filters).forEach(([key, val]) => {
    if (val) defects = defects.filter(d => d[key] === val);
  });
  return defects;
}

async function updateDefectStatus(defectId, status, extras = {}) {
  const patch = {
    status,
    updatedBy: _currentUid(),
    updatedAt: _serverOrIso(),
    ...extras
  };
  if (USE_FIREBASE && db) {
    try {
      await db.collection(COLLECTIONS.DEFECTS).doc(defectId).set(patch, { merge: true });
      return;
    } catch (e) { console.warn('updateDefectStatus:', e.message); }
  }
  const all = _localGet(LOCAL_KEYS.DEFECTS) || {};
  if (all[defectId]) Object.assign(all[defectId], patch, { updatedAt: _now() });
  _localSet(LOCAL_KEYS.DEFECTS, all);
}
