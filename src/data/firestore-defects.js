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
  // 2026-05-22 — Resolve organizationId with an awaited refresh as a
  // last resort. On iOS LINE WebView the synchronous helper can return
  // '' because Firebase SDK doesn't expose claims on stsTokenManager
  // until the token is force-refreshed. Without the await, the Phase
  // 2.5 rule `creatingInOwnOrg()` rejects every new defect with
  // "Missing or insufficient permissions" even for valid admins.
  let orgId = inspection.organizationId
    || (typeof _currentOrgId === 'function' ? _currentOrgId() : '') || '';
  if (!orgId && typeof _refreshCurrentOrgId === 'function') {
    try { orgId = await _refreshCurrentOrgId() || ''; } catch (_) { /* swallow */ }
  }
  if (!orgId && USE_FIREBASE && db) {
    const err = new Error('Cannot create defect: organizationId is empty. Please sign in again.');
    err.code = 'missing-org';
    throw err;
  }
  // Phase 2B(c) — embed each visible sub-defect point (instance) so the punch
  // list (defects.html) can render per-instance rows + their plan pins WITHOUT
  // multiplying defect docs (dashboard counts stay per-item). subPoint.instId is
  // the instance .id the plan pin was saved under (savePlanPin uses inst.id).
  const _vis = (typeof visibleInstances === 'function')
    ? visibleInstances(item.instances || [])
    : (item.instances || []).filter(function (x) { return x && !x.deletedAt; });
  const subPoints = _vis.map(function (inst) {
    return {
      instId: inst.id || '',
      note: inst.note || '',
      severity: inst.severity || '',
      photos: inst.photos || []
    };
  });

  const data = {
    id,
    organizationId: orgId,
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
    assignedTo: inspection.repairAssignee || item.repairAssignee || '',
    repairAssignee: inspection.repairAssignee || item.repairAssignee || '',
    dueDate: '',
    fixNotes: '',
    photos: item.photos || [],
    subPoints: subPoints,   // per-instance location detail (see above)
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
      // Self-heal: a permission-denied on a defect create is almost always a
      // STALE ID token (the Phase 2.5 creatingInOwnOrg() rule gates on the
      // organizationId claim). Force a fresh claim and retry the write ONCE
      // before throwing — mirrors saveRoomForm() / saveInspection() self-heal.
      // 2026-06-16.
      if (_isPermissionDeniedError(e) && auth && auth.currentUser && auth.currentUser.getIdToken) {
        try {
          await auth.currentUser.getIdToken(true);
          await _queueWithTimeout(
            db.collection(COLLECTIONS.DEFECTS).doc(id).set(writeData, { merge: true }),
            timeoutMs,
            'defect write retry'
          );
          return data;
        } catch (e2) { e = e2; }
      }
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
      if (typeof _awaitAuthSettled === 'function') await _awaitAuthSettled();
      // 2026-05-22 — Phase 2.5 rules require org filter for collection
      // queries; without this, rule analyzer rejects the query and the
      // defects page sits empty even when data exists. Await refresh
      // on cold cache.
      let orgId = (typeof _currentOrgId === 'function' ? _currentOrgId() : '') || '';
      if (!orgId && typeof _refreshCurrentOrgId === 'function') {
        try { orgId = await _refreshCurrentOrgId() || ''; } catch (_) { /* swallow */ }
      }
      let q = db.collection(COLLECTIONS.DEFECTS);
      if (orgId) q = q.where('organizationId', '==', orgId);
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

// ============================================================
//  Phase 1 (2026-05-20) — Re-inspection carry-forward
//  Creates new defect docs for the next round, one per still-open
//  prev-round defect. Empty photos per locked decision #5.
//  Strict-style: throws on Firebase write failure. No silent fallback.
// ============================================================
async function carryForwardOpenDefects(prevInspId, newInspId, newRound, prevDefects) {
  const carried = [];
  const localAll = _localGet(LOCAL_KEYS.DEFECTS) || {};
  for (const prev of (prevDefects || [])) {
    const status = prev.status || 'open';
    // Phase 2 (2026-05-21): use isTerminal() from defect-lifecycle.js
    // to honour 7-state + legacy 5-state via shim. Falls back to the
    // original hard-coded check if defect-lifecycle.js hasn't loaded.
    if (typeof isTerminal === 'function') {
      if (isTerminal(status)) continue;
    } else {
      if (status === 'verified' || status === 'waived') continue;
    }
    const newId = `defect_${newInspId}_${prev.itemId}_r${newRound}`;
    const data = {
      id: newId,
      // Phase 2.5 — carry organizationId from source defect
      organizationId: prev.organizationId
        || (typeof _currentOrgId === 'function' ? _currentOrgId() : '') || '',
      unitId: prev.unitId,
      projectId: prev.projectId,
      inspectionId: newInspId,
      round: newRound,
      itemId: prev.itemId,
      category: prev.category || '',
      name: prev.name || '',
      severity: prev.severity || 'minor',
      status: 'open',
      description: prev.description || '',
      assignedTo: prev.assignedTo || '',
      dueDate: prev.dueDate || '',
      fixNotes: prev.fixNotes || '',
      photos: [],                       // empty per locked decision #5
      // Phase 2B(c) — carry the open defect's sub-locations forward (instId +
      // note keep the punch-list pins visible across rounds; photos emptied to
      // match the item-level photos:[] decision — inspector re-documents).
      subPoints: (prev.subPoints || []).map(function (sp) {
        return { instId: sp.instId || '', note: sp.note || '', severity: sp.severity || '', photos: [] };
      }),
      previousDefectId: prev.id,
      isArchived: false,
      createdBy: _currentUid(),
      updatedBy: _currentUid(),
      createdAt: _serverOrIso(),
      updatedAt: _serverOrIso()
    };
    if (USE_FIREBASE && db) {
      const { id: _id, ...writeData } = data;
      try {
        await _queueWithTimeout(
          db.collection(COLLECTIONS.DEFECTS).doc(newId).set(writeData, { merge: true }),
          15000,
          'carry defect'
        );
      } catch (e) {
        if (typeof window !== 'undefined') {
          window.__lastFirestoreError = {
            code: e && e.code ? String(e.code) : 'firestore/unknown',
            message: e && e.message ? String(e.message) : '',
            where: 'carryForwardOpenDefects',
            at: _now()
          };
        }
        throw e;
      }
    } else {
      localAll[newId] = { ...data, createdAt: _now(), updatedAt: _now() };
    }
    carried.push(data);
  }
  if (!USE_FIREBASE || !db) _localSet(LOCAL_KEYS.DEFECTS, localAll);
  return carried;
}
