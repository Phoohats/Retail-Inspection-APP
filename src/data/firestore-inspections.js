// ============================================================
//  Inspections — createInspectionId / saveInspection / getInspection* / computeInspectionResult
//  Extracted from src/data/firestore.js on 2026-05-19 as part of
//  Phase 2 module split. All globals (constants, helpers, normalizers,
//  COLLECTIONS, LOCAL_KEYS, db, _queueWithTimeout, _now, _uid,
//  _localGet/_localSet, _currentUid, _serverOrIso, _appendAuditLog,
//  _normalizeInspection/_normalizeUnit, USE_FIREBASE, etc.) are
//  defined in firestore.js — load AFTER firestore.js.
// ============================================================

// Inspections
// ------------------------------------------------------------

function createInspectionId() {
  if (USE_FIREBASE && db) return db.collection(COLLECTIONS.INSPECTIONS).doc().id;
  return _uid('insp');
}

// When a draft is (re)opened, the cloud copy is read fresh — but a local-first
// save bumps draftRevision in localStorage IMMEDIATELY while the cloud write is
// fire-and-forget. If the user navigates away before that sync lands, the cloud
// doc is one or more revisions behind the localStorage copy. Returning the
// cloud doc then DISCARDS unsynced local work — most visibly a just-attached
// pending photo, which vanishes on reopen ("ภาพหายตอนกดเข้ามาใหม่").
//
// Prefer the LOCAL copy only when it is strictly newer (higher draftRevision).
// Cloud wins on a tie (canonical), when it is ahead (another device advanced
// the draft), and ALWAYS when it has reached a terminal state — an unsynced
// local draft must never resurrect over a submitted/signed cloud inspection.
function _preferFresherInspection(cloud, local) {
  if (!cloud) return local || null;
  if (!local) return cloud;
  const cloudTerminal = cloud.workflowStatus && cloud.workflowStatus !== 'draft';
  if (cloudTerminal) return cloud;
  const localRev = Number(local.draftRevision || 0);
  const cloudRev = Number(cloud.draftRevision || 0);
  return localRev > cloudRev ? local : cloud;
}

async function getInspection(unitId) {
  const history = await getInspectionHistory(unitId);
  const top = history[0] || null;
  if (!top || !top.id) return top;
  // Reconcile the latest cloud inspection with its local copy so unsynced
  // local edits (e.g. a pending photo) are not lost on reopen.
  let local = null;
  try {
    const all = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
    local = all[top.id] ? _normalizeInspection(all[top.id]) : null;
  } catch (e) { /* localStorage unavailable — use cloud */ }
  return _preferFresherInspection(top, local);
}

async function getInspectionHistory(unitId) {
  if (USE_FIREBASE && db) {
    try {
      if (typeof _awaitAuthSettled === 'function') await _awaitAuthSettled();
      let orgId = (typeof _currentOrgId === 'function' ? _currentOrgId() : '') || '';
      if (!orgId && typeof _refreshCurrentOrgId === 'function') {
        try { orgId = await _refreshCurrentOrgId() || ''; } catch (_) {}
      }
      let q = db.collection(COLLECTIONS.INSPECTIONS).where('unitId', '==', unitId);
      if (orgId) q = q.where('organizationId', '==', orgId);
      const snap = await _queueWithTimeout(
        q.orderBy('round', 'desc').get(),
        8000,
        'inspection history read'
      );
      // Exclude duplicate drafts that were consolidated into a canonical one
      // (supersededBy set). The create-failure window left some units with
      // several round-1 drafts; a one-time merge tagged the extras supersededBy
      // so getInspection() loads the complete canonical (with its planPin +
      // photos) instead of a fragmented dupe, and the round pills don't repeat.
      // 2026-06-16.
      return snap.docs
        .filter(d => !(d.data() && d.data().supersededBy))
        .map(d => _normalizeInspection({ id: d.id, ...d.data() }));
    } catch (e) { console.warn('getInspectionHistory:', e.message); }
  }

  const all = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
  const legacy = _localGet(LOCAL_KEYS.LEGACY_INSPECTIONS) || {};
  const rows = Object.values(all).filter(i => (i.unitId === unitId || i.roomId === unitId) && !i.supersededBy);
  if (!rows.length && legacy[unitId]) rows.push(_migrateLegacyInspection(legacy[unitId], unitId));
  return rows.map(_normalizeInspection).sort((a, b) => (b.round || 0) - (a.round || 0));
}

async function saveInspection(inspection, opts = {}) {
  // opts.strict (default false) — when true, throw on Firebase write failure
  // instead of silently writing to localStorage. Submit/Commit paths use this
  // so a final state transition cannot be reported as success while the
  // server actually failed. Draft autosave keeps the offline-first behaviour.
  // opts.timeoutMs — explicit per-call inner-timeout override. When absent,
  // strict mode defaults to 60 s (cloud-authoritative final transitions
  // legitimately need cloud ACK time on cellular/LINE WebView) and
  // non-strict mode defaults to 10 s (drafts can fall back to local).
  const strict = Boolean(opts.strict);
  const localOnly = Boolean(opts.localOnly);
  const timeoutMs = Number(opts.timeoutMs) > 0
    ? Number(opts.timeoutMs)
    : (strict ? 60000 : 10000);
  const normalized = _normalizeInspection(inspection);
  const id = normalized.id || createInspectionId();
  normalized.id = id;
  // Fix A (2026-05-18): bump monotonic draftRevision on every draft write.
  // This is the only thing processPendingQueue uses to decide whether a
  // queued op is stale w.r.t. the current cloud doc. Bump for drafts only —
  // submitted/committed transitions preserve the last known revision so the
  // cleanup logic in _pruneStaleDraftQueue still drains older queue entries.
  if (normalized.workflowStatus === 'draft') {
    normalized.draftRevision = Number(inspection.draftRevision || normalized.draftRevision || 0) + 1;
  } else {
    normalized.draftRevision = Number(inspection.draftRevision || normalized.draftRevision || 0);
  }
  normalized.updatedBy = _currentUid();
  normalized.updatedAt = _serverOrIso();
  normalized.createdAt = normalized.createdAt || _serverOrIso();
  // Heal a legacy/invalid createdBy. Drafts created BEFORE the auth-first
  // _currentUid() fix were stamped the public-link sentinel ('public-link-user').
  // That value can never satisfy the inspections-create rule
  // (request.resource.data.createdBy == request.auth.uid), so a never-synced
  // draft carrying it is rejected with "Missing or insufficient permissions"
  // FOREVER (CLOUD_DOC_EXISTS? false → every save is a CREATE). The signed-in
  // user is the legitimate writer of their own draft, so re-stamp with the real
  // uid. `||` alone did NOT fix this — the stale value is truthy and was kept.
  var _legacyUid = (typeof PUBLIC_USER_ID !== 'undefined' && PUBLIC_USER_ID) || 'public-link-user';
  if (!normalized.createdBy || normalized.createdBy === _legacyUid) {
    normalized.createdBy = _currentUid();
  }
  // ISO mirror for JSON-safe queue serialisation (P2 fix).
  const _clientUpdatedAt = _now();

  if (!localOnly && USE_FIREBASE && db) {
    // The cloud write is factored into a closure so a permission-denied — almost
    // always a STALE Firebase ID token whose uid/org claim the create+update
    // rules reject — can force-refresh the token and retry the write ONCE before
    // any offline fallback. Mirrors the add-room self-heal in
    // src/ui/room-modal.js saveRoomForm(). 2026-06-16.
    async function attemptCloudWrite() {
      const { id: _id, ...writeData } = normalized;
      writeData.clientUpdatedAt = _clientUpdatedAt;
      // Intent-aware inner timeout. The user-reported bug 2026-05-18 was
      // that strict (Save & Submit) failed at 10 s even though the outer
      // wrapper allows 90 s — Firestore ACK on iPhone LINE WebView can
      // legitimately take 12–30 s. The 10 s default fits drafts, NOT
      // cloud-authoritative finals. We now derive timeoutMs from opts.
      //
      // 2026-05-27 (K1 fix) — Optimistic-concurrency merge for drafts.
      // Two inspectors editing the same draft used to race: whoever
      // wrote last won, and the OTHER's per-item edits were silently
      // lost because Firestore treats the items[] array as one atomic
      // value (merge:true merges at the top-level field, not inside
      // arrays). We now wrap the draft write in a transaction:
      //   1. Read cloud's current draftRevision.
      //   2. If cloud >= local, another writer landed since we read.
      //      Merge per item: keep cloud's value unless THIS client has
      //      an active opinion on that item (result decided, note
      //      typed, or photo attached). Custom items local has and
      //      cloud doesn't are carried over.
      //   3. Bump draftRevision to max(cloud, local)+1.
      // Non-draft writes (submit, sign-off, override) keep the simple
      // set/merge — those are guarded by their own server-side rules
      // and don't suffer the autosave race.
      const docRef = db.collection(COLLECTIONS.INSPECTIONS).doc(id);
      const isDraftWrite = normalized.workflowStatus === 'draft';
      const txnPromise = isDraftWrite
        ? db.runTransaction(async function (txn) {
            const cloudDoc = await txn.get(docRef);
            let finalData = writeData;
            if (cloudDoc.exists) {
              const cloud = cloudDoc.data() || {};
              // 2026-05-27 — Abort the draft write if cloud has already
              // moved past 'draft'. This guards against an autosave on
              // device A from reverting a submit that landed on device B
              // while A's save was in flight. The error is tagged so the
              // outer catch block knows NOT to enqueue (the queue would
              // just replay the same conflict later).
              const cloudStatus = cloud.workflowStatus || 'draft';
              if (cloudStatus !== 'draft') {
                const err = new Error('Inspection no longer in draft state: ' + cloudStatus);
                err.code = 'inspection/not-draft';
                throw err;
              }
              const cloudRev = Number(cloud.draftRevision || 0);
              const localRev = Number(normalized.draftRevision || 0);
              if (cloudRev >= localRev) {
                const localItemsById = {};
                (normalized.items || []).forEach(function (it) {
                  localItemsById[it.id] = it;
                });
                const mergedItems = (cloud.items || []).map(function (cit) {
                  const lit = localItemsById[cit.id];
                  if (!lit) return cit;
                  const localHasOpinion =
                    (lit.result && lit.result !== 'pending') ||
                    (typeof lit.note === 'string' && lit.note.length > 0) ||
                    (Array.isArray(lit.photos) && lit.photos.length > 0) ||
                    // Defect sub-instances (เพิ่มจุด #2,#3…) count as a local
                    // opinion too — otherwise adding only sub-points (without
                    // touching the main note/result) made this return the cloud
                    // item and DROP the sub-points on cloud-merge.
                    (Array.isArray(lit.instances) && lit.instances.length > 0);
                  if (!localHasOpinion) return cit;
                  return Object.assign({}, cit, {
                    result: lit.result,
                    severity: lit.severity || cit.severity,
                    note: lit.note || cit.note,
                    photos: (Array.isArray(lit.photos) && lit.photos.length)
                      ? lit.photos
                      : cit.photos,
                    // Carry the local sub-instances through the merge. The old
                    // whitelist overlaid only result/severity/note/photos onto
                    // the CLOUD item, so item.instances (sub-point notes) were
                    // silently lost after a background cloud autosync. Local is
                    // authoritative for this item once it has an opinion.
                    instances: Array.isArray(lit.instances) ? lit.instances : cit.instances
                  });
                });
                const cloudItemIds = new Set((cloud.items || []).map(function (i) { return i.id; }));
                (normalized.items || []).forEach(function (it) {
                  if (!cloudItemIds.has(it.id) && it.isCustom) mergedItems.push(it);
                });
                finalData = Object.assign({}, writeData, {
                  items: mergedItems,
                  draftRevision: cloudRev + 1
                });
                normalized.items = mergedItems;
                normalized.draftRevision = cloudRev + 1;
              }
            }
            txn.set(docRef, finalData, { merge: true });
          })
        : docRef.set(writeData, { merge: true });
      await _queueWithTimeout(
        txnPromise,
        timeoutMs,
        'inspection write'
      );
      if (typeof window !== 'undefined') window.__lastFirestoreError = null;
      // Fix A: successful cloud write supersedes any queued inspection_draft
      // ops for this inspection whose draftRevision is <= the saved revision.
      // Pruning here keeps the queue from replaying obsolete data later.
      _pruneStaleDraftQueue(id, normalized.draftRevision);
      return normalized;
    }

    // 2026-06-16 TEMP DIAGNOSTIC (nipatacompany create-denied investigation):
    // snapshot the exact outgoing identity fields the create rule gates on, vs
    // the live client auth state, so a permission-denied's failing field is
    // unambiguous. Silent on success (stashed in window.__lastCreateDiag);
    // logged loudly with the live token claims on the denial path below.
    // REMOVE once the root cause is captured.
    var _createDiag = {
      where: 'saveInspection',
      id: id,
      workflowStatus: normalized.workflowStatus,
      outOrg: normalized.organizationId,
      outCreatedBy: normalized.createdBy,
      resolvedOrg: (typeof _currentOrgId === 'function') ? _currentOrgId() : null,
      resolvedUid: (typeof _currentUid === 'function') ? _currentUid() : null,
      authPresent: !!(typeof auth !== 'undefined' && auth && auth.currentUser),
      authUid: (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null,
      localOrg: (typeof window !== 'undefined' && window.localStorage) ? window.localStorage.getItem('inspect_current_org_id') : null
    };
    if (typeof window !== 'undefined') window.__lastCreateDiag = _createDiag;

    try {
      return await attemptCloudWrite();
    } catch (e) {
      // Self-heal: a permission-denied here is almost always a STALE ID token
      // (the uid/org claim the create+update rules gate on has expired or
      // changed on a cold WebView restore). Force a fresh claim and retry the
      // write ONCE before falling back to the offline queue — mirrors
      // saveRoomForm()'s add-room self-heal. The primary org-stamp fix
      // (commit b065a47) makes this mostly unnecessary, but it keeps one-shot
      // cloud creates symmetric and resilient to any future stale-token race.
      if (_isPermissionDeniedError(e)) {
        try {
          if (auth && auth.currentUser && auth.currentUser.getIdToken) {
            await auth.currentUser.getIdToken(true);
            return await attemptCloudWrite();
          }
        } catch (e2) { e = e2; }
      }
      // 2026-06-16 TEMP DIAGNOSTIC: a permission-denied that SURVIVED the
      // force-refresh retry is the real one. Log the outgoing payload identity
      // vs the LIVE token claims side-by-side so the failing field (empty org,
      // wrong createdBy, missing claim, or absent auth) is unambiguous in the
      // user's console. Only on the denial path → no spam on normal saves.
      // REMOVE once nipatacompany's root cause is captured.
      if (_isPermissionDeniedError(e)) {
        try {
          var _tokenClaims = null;
          if (typeof auth !== 'undefined' && auth && auth.currentUser && auth.currentUser.getIdTokenResult) {
            _tokenClaims = (await auth.currentUser.getIdTokenResult(true)).claims || null;
          }
          console.error('[PiChang][saveInspection][DENIED-DIAG]', JSON.stringify(Object.assign({}, _createDiag, {
            tokenClaims: _tokenClaims,
            errCode: e && e.code ? String(e.code) : null,
            errMsg: e && e.message ? String(e.message) : null
          })));
        } catch (_dx) {
          console.error('[PiChang][saveInspection][DENIED-DIAG] capture failed:', _dx && _dx.message);
        }
      }
      console.warn('saveInspection:', e.message);
      if (typeof window !== 'undefined') {
        window.__lastFirestoreError = {
          code: e && e.code ? String(e.code) : 'firestore/unknown',
          message: e && e.message ? String(e.message) : '',
          where: 'saveInspection',
          timeoutMs: e && e.timeoutMs ? e.timeoutMs : null,
          at: _now()
        };
      }
      if (strict) throw e;
      // 2026-05-27 — Conflict abort: cloud moved past 'draft' (another
      // device submitted/signed while this autosave was in flight).
      // Enqueueing would just replay the same conflict later — the right
      // recovery is for the UI to refresh from cloud, which the listener
      // already handles on the next snapshot. Return the in-memory local
      // copy untouched; the UI will reconcile when watchInspection fires.
      if (e && e.code === 'inspection/not-draft') {
        return normalized;
      }
      // Fix 3: non-strict fallback — enqueue for later cloud sync so the
      // "ระบบจะ sync อัตโนมัติ" promise in the UI is backed by a real queue
      // entry. processPendingQueue will replay this when connectivity returns.
      // P2 fix: scrub Firestore FieldValue.serverTimestamp() sentinels — they
      // don't survive JSON.stringify in localStorage. Store ISO strings here
      // and let processPendingQueue rewrite updatedAt = _serverOrIso() at
      // replay time so the server still gets a real server timestamp.
      const { id: _eid, ...rawQueueData } = normalized;
      const queueData = {
        ...rawQueueData,
        createdAt: typeof rawQueueData.createdAt === 'string'
          ? rawQueueData.createdAt
          : _clientUpdatedAt,
        updatedAt: _clientUpdatedAt,
        clientUpdatedAt: _clientUpdatedAt
      };
      enqueuePendingWrite({
        type: 'inspection_draft',
        inspectionId: id,
        draftRevision: normalized.draftRevision,
        clientUpdatedAt: _clientUpdatedAt,
        data: queueData
      });
    }
  }

  const all = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
  all[id] = { ...normalized, updatedAt: _now(), createdAt: _toIso(normalized.createdAt) };
  _localSet(LOCAL_KEYS.INSPECTIONS, all);
  return all[id];
}

// Fix A (2026-05-18): remove queued inspection_draft ops whose revision is
// already covered by a later successful cloud write. Called from
// saveInspection's cloud-success path. Safe to call when QUEUE_KEY has no
// matching entries (no-op).
function _pruneStaleDraftQueue(inspectionId, savedRevision) {
  try {
    const queue = _localGet(QUEUE_KEY) || [];
    if (!queue.length) return;
    const savedRev = Number(savedRevision || 0);
    const next = queue.filter(function(op) {
      if (!op || op.type !== 'inspection_draft') return true;
      if (op.inspectionId !== inspectionId) return true;
      return Number(op.draftRevision || 0) > savedRev;
    });
    if (next.length !== queue.length) {
      _localSet(QUEUE_KEY, next);
    }
  } catch (e) {
    console.warn('_pruneStaleDraftQueue:', e && e.message);
  }
}

async function getInspectionById(inspectionId) {
  if (!inspectionId) return null;
  // Read the local copy first (cheap) so we can keep unsynced edits if the
  // cloud doc is behind. See _preferFresherInspection.
  let local = null;
  try {
    const all = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
    local = all[inspectionId] ? _normalizeInspection(all[inspectionId]) : null;
  } catch (e) { /* localStorage unavailable */ }
  if (USE_FIREBASE && db) {
    try {
      const doc = await _queueWithTimeout(
        db.collection(COLLECTIONS.INSPECTIONS).doc(inspectionId).get(),
        8000,
        'inspection read'
      );
      const cloud = doc.exists ? _normalizeInspection({ id: doc.id, ...doc.data() }) : null;
      // Prefer local when it has unsynced edits (higher draftRevision) — e.g. a
      // just-attached pending photo whose fire-and-forget cloud write had not
      // landed before the user navigated away. Falls back to local on the catch.
      return _preferFresherInspection(cloud, local);
    } catch (e) { console.warn('getInspectionById:', e.message); }
  }
  return local;
}

async function getAllInspections() {
  if (USE_FIREBASE && db) {
    try {
      if (typeof _awaitAuthSettled === 'function') await _awaitAuthSettled();
      // 2026-05-22 — org filter required by Phase 2.5 rules. Await
      // refresh if cold cache (see getUnits comment).
      let orgId = (typeof _currentOrgId === 'function' ? _currentOrgId() : '') || '';
      if (!orgId && typeof _refreshCurrentOrgId === 'function') {
        try { orgId = await _refreshCurrentOrgId() || ''; } catch (_) { /* swallow */ }
      }
      let q = db.collection(COLLECTIONS.INSPECTIONS);
      if (orgId) q = q.where('organizationId', '==', orgId);
      const snap = await _queueWithTimeout(
        q.orderBy('updatedAt', 'desc').get(),
        10000,
        'inspections list read'
      );
      return snap.docs.map(d => _normalizeInspection({ id: d.id, ...d.data() }));
    } catch (e) { console.warn('getAllInspections:', e.message); }
  }
  const all = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
  const legacy = _localGet(LOCAL_KEYS.LEGACY_INSPECTIONS) || {};
  return Object.values({ ...legacy, ...all }).map(_normalizeInspection);
}

function computeInspectionResult(items) {
  if (!items || !items.length) {
    return { canSubmit: false, message: 'No checklist items found' };
  }
  const pending = items.filter(i => (i.result || i.status) === 'pending');
  if (pending.length) {
    return { canSubmit: false, message: 'Please complete every checklist item before submitting' };
  }
  const failItems = items.filter(i => (i.result || i.status) === 'fail');
  const missingSeverity = failItems.find(i => !i.severity);
  if (missingSeverity) {
    return { canSubmit: false, message: 'Failed items require severity' };
  }

  const counts = {
    totalItems: items.length,
    passCount: items.filter(i => (i.result || i.status) === 'pass').length,
    failCount: failItems.length,
    naCount: items.filter(i => (i.result || i.status) === 'na').length,
    criticalFailCount: failItems.filter(i => i.severity === 'critical').length,
    majorFailCount: failItems.filter(i => i.severity === 'major').length,
    minorFailCount: failItems.filter(i => i.severity === 'minor').length
  };
  const overallResult = counts.criticalFailCount || counts.majorFailCount
    ? 'fail'
    : counts.minorFailCount
      ? 'conditional_pass'
      : 'pass';
  return { canSubmit: true, overallResult, counts };
}

// ============================================================
//  Phase 1 (2026-05-20) — Re-inspection carry-forward (items side)
//  Builds the items[] payload for the next-round inspection draft.
//  Photos reset to []; lockedFromPreviousRound=true; result='pending'.
//  linkedDefectId is filled in by startNextRound after defect docs
//  have been created (deterministic id, so we can compute it here too).
// ============================================================
function _buildCarriedItems(prevInspection, prevDefects, newInspId, newRound) {
  const carryable = new Map(); // itemId → { defect, severity }
  (prevDefects || []).forEach(d => {
    if (d.status !== 'verified' && d.status !== 'waived') {
      carryable.set(d.itemId, d);
    }
  });
  return (prevInspection.items || [])
    .filter(it => carryable.has(it.id))
    .map(it => {
      const prevDefect = carryable.get(it.id);
      const newDefectId = newInspId
        ? `defect_${newInspId}_${it.id}_r${newRound || (prevInspection.round || 1) + 1}`
        : '';
      return {
        id: it.id,
        category: it.category || '',
        name: it.name || '',
        result: 'pending',                                  // reset — must re-inspect
        severity: prevDefect.severity || it.severity || 'minor',
        note: '',
        linkedDefectId: newDefectId,
        lockedFromPreviousRound: true,
        photos: [],                                         // empty per locked decision #5
        isCustom: Boolean(it.isCustom)                      // preserve custom-item flag
      };
    });
}

// Node-only export for unit tests (browser <script> load: `module` is undefined
// so this is skipped). Pure helper, no external globals — safe to require.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { _preferFresherInspection: _preferFresherInspection };
}
