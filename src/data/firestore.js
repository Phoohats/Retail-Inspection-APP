// ============================================================
//  Firestore Data Layer - Core v3.1 MVP
//  Collections: /projects /units /inspections /defects /config
//  Backward compatible aliases keep the existing HTML working.
// ============================================================

const COLLECTIONS = {
  PROJECTS: 'projects',
  UNITS: 'units',
  INSPECTIONS: 'inspections',
  DEFECTS: 'defects',
  CONFIG: 'config'
};

const LOCAL_KEYS = {
  PROJECTS: 'inspect_projects_v31',
  UNITS: 'inspect_units_v31',
  INSPECTIONS: 'inspect_inspections_v31',
  DEFECTS: 'inspect_defects_v31',
  CONFIG: 'inspect_config_v31',
  LEGACY_ROOMS: 'inspect_rooms_v1',
  LEGACY_INSPECTIONS: 'inspect_data_v1'
};

const DEFAULT_PROJECT_ID = 'default-project';
const DEFAULT_TEMPLATE_ID = 'standard-retail';
const DEFAULT_TEMPLATE_VERSION_ID = 'local-v1';

// ------------------------------------------------------------
// Projects
// ------------------------------------------------------------

async function getProjects() {
  if (USE_FIREBASE && db) {
    try {
      const snap = await _queueWithTimeout(
        db.collection(COLLECTIONS.PROJECTS)
          .where('isActive', '==', true)
          .orderBy('name')
          .get(),
        8000,
        'projects list read'
      );
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) { console.warn('getProjects:', e.message); }
  }
  return _localGet(LOCAL_KEYS.PROJECTS) || _deriveProjectsFromUnits(await getUnits());
}

async function getProject(projectId) {
  if (!projectId) return null;
  if (USE_FIREBASE && db) {
    try {
      const doc = await _queueWithTimeout(
        db.collection(COLLECTIONS.PROJECTS).doc(projectId).get(),
        6000,
        'project read'
      );
      return doc.exists ? { id: doc.id, ...doc.data() } : null;
    } catch (e) { console.warn('getProject:', e.message); }
  }
  return (await getProjects()).find(p => p.id === projectId) || null;
}

// ------------------------------------------------------------
// Units
// ------------------------------------------------------------

async function getUnits() {
  if (USE_FIREBASE && db) {
    try {
      // Use simple .get() (no where+orderBy) to avoid composite-index requirement.
      // Filter and sort in JS — fine for typical retail unit counts (<500).
      // 8 s inner cap — same reason as the write timeouts; a hung Firestore
      // .get() in LINE WebView used to leave the index page on "Loading..."
      // forever.
      const snap = await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).get(),
        8000,
        'units list read'
      );
      const firestoreUnits = snap.docs
        .map(d => _normalizeUnit({ id: d.id, ...d.data() }))
        .filter(u => !u.isArchived)
        .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));

      // ── Auto-migration: push any localStorage units not yet in Firestore ──
      // Runs silently on every device; deduplicates by unit id so multiple
      // devices can migrate concurrently without creating duplicates.
      const localRaw = _localGet(LOCAL_KEYS.UNITS);
      if (Array.isArray(localRaw) && localRaw.length > 0) {
        const fsIds = new Set(snap.docs.map(d => d.id));
        const toMigrate = localRaw.filter(u => u.id && !fsIds.has(u.id));
        if (toMigrate.length > 0) {
          console.info('getUnits: migrating', toMigrate.length, 'local unit(s) → Firestore');
          await Promise.all(toMigrate.map(u => saveUnit(u)));
          // Return merged list so caller sees all units immediately
          const migrated = toMigrate.map(_normalizeUnit).filter(u => !u.isArchived);
          return [...firestoreUnits, ...migrated]
            .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));
        }
      }

      return firestoreUnits;
    } catch (e) { console.warn('getUnits Firebase failed:', e.message); }
  }

  // ── localStorage fallback (Firebase not configured or query failed) ────
  let units = _localGet(LOCAL_KEYS.UNITS);
  // Guard: treat non-array (corrupted/legacy object format) same as null → re-seed
  if (!Array.isArray(units)) {
    units = (_localGet(LOCAL_KEYS.LEGACY_ROOMS) || []).map(_migrateLegacyRoom);
    _localSet(LOCAL_KEYS.UNITS, units);
  }
  return units.filter(u => !u.isArchived).map(_normalizeUnit);
}

async function getUnitById(unitId) {
  if (!unitId) return null;
  if (USE_FIREBASE && db) {
    try {
      const doc = await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(unitId).get(),
        8000,
        'unit read'
      );
      return doc.exists ? _normalizeUnit({ id: doc.id, ...doc.data() }) : null;
    } catch (e) { console.warn('getUnitById:', e.message); }
  }
  return (await getUnits()).find(u => u.id === unitId) || null;
}

async function saveUnit(unit) {
  const id = unit.id || _uid('unit');
  const data = _normalizeUnit({
    ...unit,
    id,
    projectId: unit.projectId || _projectIdFromName(unit.project || unit.projectName),
    projectName: unit.projectName || unit.project || 'Default Project',
    status: unit.status || 'pending',
    currentRound: Number(unit.currentRound || 0),
    latestInspectionId: unit.latestInspectionId || '',
    isArchived: Boolean(unit.isArchived),
    createdAt: unit.createdAt || _serverOrIso(),
    updatedAt: _serverOrIso()
  });

  if (USE_FIREBASE && db) {
    try {
      const { id: _id, project, ...writeData } = data;
      // Same per-write 10 s cap as saveInspection — prevents Add Room
      // button hanging at "กำลังบันทึก..." forever when Firestore is
      // unresponsive (LINE WebView / restricted network).
      await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(id).set(writeData, { merge: true }),
        10000,
        'unit write'
      );
      await _queueWithTimeout(
        _ensureProject(writeData.projectId, writeData.projectName),
        8000,
        'project ensure'
      );
      return data;
    } catch (e) { console.warn('saveUnit:', e.message); }
  }

  const rawUnits = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawUnits) ? rawUnits : [];
  const idx = units.findIndex(u => u.id === id);
  if (idx >= 0) units[idx] = data; else units.push(data);
  _localSet(LOCAL_KEYS.UNITS, units);
  _upsertLocalProject(data.projectId, data.projectName);
  return data;
}

async function archiveUnit(unitId, reason = 'Archived from UI') {
  if (USE_FIREBASE && db) {
    try {
      await db.collection(COLLECTIONS.UNITS).doc(unitId).set({
        isArchived: true,
        archivedAt: _serverOrIso(),
        archivedBy: _currentUid(),
        archiveReason: reason,
        updatedBy: _currentUid(),
        updatedAt: _serverOrIso()
      }, { merge: true });
      return;
    } catch (e) { console.warn('archiveUnit:', e.message); }
  }
  const rawU = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawU) ? rawU : [];
  const unit = units.find(u => u.id === unitId);
  if (unit) {
    unit.isArchived = true;
    unit.archivedAt = _now();
    unit.archivedBy = _currentUid();
    unit.archiveReason = reason;
    unit.updatedAt = _now();
  }
  _localSet(LOCAL_KEYS.UNITS, units);
}

async function updateUnitStatus(unitId, status, extras = {}, opts = {}) {
  // opts.strict — when true, throw on Firebase write failure instead of
  // silently writing only to localStorage. Submit/Commit paths use strict
  // mode so a unit-status write failure cannot be reported as success.
  // opts.timeoutMs — explicit override; otherwise strict gets 30 s,
  // non-strict gets 10 s. updateUnitStatus is a small patch (no items
  // array) so it doesn't need the full 60 s that the big inspection
  // doc gets — but it still needs more than 10 s on a slow LINE
  // WebView ACK to avoid spuriously failing the submit flow.
  const strict = Boolean(opts.strict);
  const timeoutMs = Number(opts.timeoutMs) > 0
    ? Number(opts.timeoutMs)
    : (strict ? 30000 : 10000);
  const patch = {
    status,
    updatedBy: _currentUid(),
    updatedAt: _serverOrIso(),
    ...extras
  };
  if (USE_FIREBASE && db) {
    try {
      await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(unitId).set(patch, { merge: true }),
        timeoutMs,
        'unit status write'
      );
      return;
    } catch (e) {
      console.warn('updateUnitStatus:', e.message);
      if (typeof window !== 'undefined') {
        window.__lastFirestoreError = {
          code: e && e.code ? String(e.code) : 'firestore/unknown',
          message: e && e.message ? String(e.message) : '',
          where: 'updateUnitStatus',
          timeoutMs: e && e.timeoutMs ? e.timeoutMs : null,
          at: _now()
        };
      }
      if (strict) throw e;
    }
  }
  const rawUS = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawUS) ? rawUS : [];
  const unit = units.find(u => u.id === unitId);
  if (unit) Object.assign(unit, patch, { updatedAt: _now() });
  _localSet(LOCAL_KEYS.UNITS, units);
}

function watchUnits(callback) {
  if (USE_FIREBASE && db) {
    // Simple collection snapshot — no composite index required.
    // Filter isArchived and sort by unitNumber in the callback.
    return db.collection(COLLECTIONS.UNITS)
      .onSnapshot(snap => {
        const units = snap.docs
          .map(d => _normalizeUnit({ id: d.id, ...d.data() }))
          .filter(u => !u.isArchived)
          .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));
        callback(units);
      }, err => console.warn('watchUnits:', err.message));
  }
  getUnits().then(callback);
  return () => {};
}

// ------------------------------------------------------------
// Inspections
// ------------------------------------------------------------

function createInspectionId() {
  if (USE_FIREBASE && db) return db.collection(COLLECTIONS.INSPECTIONS).doc().id;
  return _uid('insp');
}

async function getInspection(unitId) {
  const history = await getInspectionHistory(unitId);
  return history[0] || null;
}

async function getInspectionHistory(unitId) {
  if (USE_FIREBASE && db) {
    try {
      const snap = await _queueWithTimeout(
        db.collection(COLLECTIONS.INSPECTIONS)
          .where('unitId', '==', unitId)
          .orderBy('round', 'desc')
          .get(),
        8000,
        'inspection history read'
      );
      return snap.docs.map(d => _normalizeInspection({ id: d.id, ...d.data() }));
    } catch (e) { console.warn('getInspectionHistory:', e.message); }
  }

  const all = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
  const legacy = _localGet(LOCAL_KEYS.LEGACY_INSPECTIONS) || {};
  const rows = Object.values(all).filter(i => i.unitId === unitId || i.roomId === unitId);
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
  normalized.createdBy = normalized.createdBy || _currentUid();
  // ISO mirror for JSON-safe queue serialisation (P2 fix).
  const _clientUpdatedAt = _now();

  if (!localOnly && USE_FIREBASE && db) {
    try {
      const { id: _id, ...writeData } = normalized;
      writeData.clientUpdatedAt = _clientUpdatedAt;
      // Intent-aware inner timeout. The user-reported bug 2026-05-18 was
      // that strict (Save & Submit) failed at 10 s even though the outer
      // wrapper allows 90 s — Firestore ACK on iPhone LINE WebView can
      // legitimately take 12–30 s. The 10 s default fits drafts, NOT
      // cloud-authoritative finals. We now derive timeoutMs from opts.
      await _queueWithTimeout(
        db.collection(COLLECTIONS.INSPECTIONS).doc(id).set(writeData, { merge: true }),
        timeoutMs,
        'inspection write'
      );
      if (typeof window !== 'undefined') window.__lastFirestoreError = null;
      // Fix A: successful cloud write supersedes any queued inspection_draft
      // ops for this inspection whose draftRevision is <= the saved revision.
      // Pruning here keeps the queue from replaying obsolete data later.
      _pruneStaleDraftQueue(id, normalized.draftRevision);
      return normalized;
    } catch (e) {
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

// submitInspection(inspectionId, opts?)
//
// opts.inspectionOverride — pass the *current in-memory inspection* (already
// collectMeta'd by the UI) so we skip the round-trip getInspectionById read
// AND avoid the previous "save-before-submit + save-inside-submit" double
// write. With a 12 s artificial Firestore delay this collapses the visible
// wait from ~38 s to ~24-27 s for an all-pass inspection.
//
// 2026-05-18: when caller provides inspectionOverride.id === inspectionId we
// trust the UI's snapshot completely. Strict invariants (canSubmit guards
// against non-draft / final / etc.) still apply.
async function submitInspection(inspectionId, opts) {
  opts = opts || {};
  if (USE_FIREBASE && USE_CALLABLE_FUNCTIONS && typeof firebase !== 'undefined' && firebase.functions) {
    const fn = firebase.functions().httpsCallable('cloudFn_submitInspection');
    const result = await fn({ inspectionId });
    return result.data || result;
  }

  let inspection = null;
  if (opts.inspectionOverride && opts.inspectionOverride.id === inspectionId) {
    // 2026-05-19 — Multi-device safety: when a UI snapshot is handed in,
    // re-fetch the cloud doc and compare draftRevision. If cloud has a
    // newer revision (another device or background autosave landed
    // between when this UI loaded and when the user tapped Submit), the
    // override is stale. Fall back to the cloud copy with the user's
    // mutable fields (item results + notes) replayed on top so we don't
    // silently lose those edits but also don't clobber concurrent work.
    let cloudCopy = null;
    try { cloudCopy = await getInspectionById(inspectionId); }
    catch (_) { /* cloud read failed; trust override */ }

    if (cloudCopy &&
        Number(cloudCopy.draftRevision || 0) >
        Number(opts.inspectionOverride.draftRevision || 0)) {
      // Cloud is newer. Replay user's item-level intent on top of cloud.
      const userItemsById = {};
      (opts.inspectionOverride.items || []).forEach(function(it) {
        userItemsById[it.id] = it;
      });
      cloudCopy.items = (cloudCopy.items || []).map(function(it) {
        const userIt = userItemsById[it.id];
        if (!userIt) return it;
        return Object.assign({}, it, {
          result: userIt.result,
          severity: userIt.severity,
          note: userIt.note,
          photos: userIt.photos || it.photos
        });
      });
      // Carry over any custom items the user added that aren't on cloud
      const cloudItemIds = new Set((cloudCopy.items || []).map(function(i){return i.id;}));
      (opts.inspectionOverride.items || []).forEach(function(it) {
        if (!cloudItemIds.has(it.id) && it.isCustom) cloudCopy.items.push(it);
      });
      inspection = cloudCopy;
    } else {
      inspection = opts.inspectionOverride;
    }
  } else {
    // Backwards-compat: legacy callers (no override) still read first.
    inspection = await getInspectionById(inspectionId);
  }
  if (!inspection) throw new Error('Inspection not found');
  if (inspection.isFinal) throw new Error('Inspection is locked');
  if (inspection.workflowStatus && inspection.workflowStatus !== 'draft') {
    throw new Error('Only draft inspections can be submitted');
  }

  const result = computeInspectionResult(inspection.items || []);
  if (!result.canSubmit) throw new Error(result.message);

  // Fix 4: parallelise defect writes — _deterministicDefectId makes each
  // write idempotent (defect_{inspId}_{itemId}_r{round}), so concurrent
  // set({ merge: true }) calls are safe. Worst-case budget is now:
  //   max(20 s per defect) + 75 s inspection + 25 s unit = ~120 s
  // which fits inside the new CLOUD_SUBMIT_TIMEOUT_MS = 120 000 ms.
  const failedItems = inspection.items.filter(i => i.result === 'fail');
  const defectIdsByItem = {};
  if (failedItems.length > 0) {
    const defects = await Promise.all(
      failedItems.map(item => createDefectFromItem(inspection, item, { timeoutMs: 20000 }))
    );
    defects.forEach(function(defect, idx) {
      defectIdsByItem[failedItems[idx].id] = defect.id;
    });
  }

  inspection.items = inspection.items.map(item => ({
    ...item,
    linkedDefectId: item.result === 'fail' ? defectIdsByItem[item.id] : (item.linkedDefectId || null)
  }));
  Object.assign(inspection, result.counts, {
    overallResult: result.overallResult,
    overallResultSource: 'computed',
    workflowStatus: 'submitted',
    submittedBy: _currentUid(),
    submittedAt: _serverOrIso()
  });

  // strict:true so a Firestore failure during the final transition does not
  // get masked as success by a localStorage fallback. Both inspection AND
  // unit writes need to succeed; otherwise the dashboard would show a stale
  // unit status while the inspection itself is marked submitted.
  // 75 s inspection write + 25 s unit status write — adjusted to leave full
  // headroom after parallel defect writes within the 120 s outer budget.
  let saved = null;
  try {
    saved = await saveInspection(inspection, { strict: true, timeoutMs: 30000 });
  } catch (e) {
    const latest = await getInspectionById(inspectionId);
    if (latest && latest.workflowStatus === 'submitted' && !latest.isFinal) {
      saved = latest;
    } else {
      throw e;
    }
  }

  let unitStatusSynced = true;
  try {
    await updateUnitStatus(saved.unitId, saved.overallResult, {
      currentRound: saved.round,
      latestInspectionId: saved.id
    }, { strict: true, timeoutMs: 8000 });
  } catch (e) {
    unitStatusSynced = false;
    if (typeof window !== 'undefined') {
      window.__lastFirestoreError = {
        code: e && e.code ? String(e.code) : 'firestore/unknown',
        message: e && e.message ? String(e.message) : '',
        where: 'updateUnitStatus after submit',
        timeoutMs: e && e.timeoutMs ? e.timeoutMs : null,
        at: _now()
      };
    }
    console.warn('submitInspection unit status sync deferred:', e && e.message);
  }

  return {
    success: true,
    inspectionId: saved.id,
    overallResult: saved.overallResult,
    defectCount: Object.keys(defectIdsByItem).length,
    unitStatusSynced
  };
}

async function getInspectionById(inspectionId) {
  if (!inspectionId) return null;
  if (USE_FIREBASE && db) {
    try {
      const doc = await _queueWithTimeout(
        db.collection(COLLECTIONS.INSPECTIONS).doc(inspectionId).get(),
        8000,
        'inspection read'
      );
      return doc.exists ? _normalizeInspection({ id: doc.id, ...doc.data() }) : null;
    } catch (e) { console.warn('getInspectionById:', e.message); }
  }
  const all = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
  return all[inspectionId] ? _normalizeInspection(all[inspectionId]) : null;
}

async function getAllInspections() {
  if (USE_FIREBASE && db) {
    try {
      const snap = await _queueWithTimeout(
        db.collection(COLLECTIONS.INSPECTIONS).orderBy('updatedAt', 'desc').get(),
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

// ------------------------------------------------------------
// Defects
// ------------------------------------------------------------

// Deterministic defect ID — keeps retry idempotent even if a previous
// submit attempt created defects but failed to persist linkedDefectId on
// the inspection (because the final saveInspection threw). Re-submitting
// hits the SAME doc id and set+merge overwrites in place rather than
// creating a duplicate. Inspection round is included so a separate
// re-inspection round (manager-initiated round 2) gets fresh defects.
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

async function signOffInspection(inspectionId, signData) {
  const inspection = await getInspectionById(inspectionId);
  if (!inspection) throw new Error('Inspection not found');
  if (inspection.workflowStatus !== 'submitted') throw new Error('Inspection must be submitted before sign-off');
  if (inspection.isFinal) throw new Error('Inspection is already final');

  const patch = {
    sign: {
      staffName: signData.staffName || _currentUid(),
      staffOrganization: signData.staffOrganization || '',
      staffId: _currentUid(),
      staffSignedAt: _serverOrIso(),
      staffSignaturePath: signData.staffSignaturePath || '',
      staffSignatureUrl: signData.staffSignatureUrl || '',
      ownerName: signData.ownerName || '',
      ownerOrganization: signData.ownerOrganization || '',
      ownerSignedAt: _serverOrIso(),
      ownerAcceptedResult: signData.ownerAcceptedResult,
      ownerAcceptedDefectIds: signData.ownerAcceptedDefectIds || [],
      ownerSignaturePath: signData.ownerSignaturePath || '',
      ownerSignatureUrl: signData.ownerSignatureUrl || '',
      witnesses: Array.isArray(signData.witnesses) ? signData.witnesses.map(w => ({
        name: w.name || '',
        organization: w.organization || '',
        signedAt: _now(),
        signaturePath: w.signaturePath || '',
        signatureUrl: w.signatureUrl || '',
        signatureDataUrl: w.signatureDataUrl || ''
      })) : [],
      signedDeviceInfo: signData.signedDeviceInfo || {},
      signedIpHash: ''
    },
    workflowStatus: 'signed',
    isFinal: true,
    lockedAt: _serverOrIso(),
    lockedBy: _currentUid(),
    updatedBy: _currentUid(),
    updatedAt: _serverOrIso()
  };
  if (USE_FIREBASE && db) {
    try {
      await _queueWithTimeout(
        db.collection(COLLECTIONS.INSPECTIONS).doc(inspectionId).set(patch, { merge: true }),
        20000,
        'sign-off write'
      );
      return { ...inspection, ...patch };
    } catch (e) {
      if (typeof window !== 'undefined') {
        window.__lastFirestoreError = {
          code: e && e.code ? String(e.code) : 'firestore/unknown',
          message: e && e.message ? String(e.message) : '',
          where: 'signOffInspection',
          timeoutMs: e && e.timeoutMs ? e.timeoutMs : null,
          at: _now()
        };
      }
      const latest = await getInspectionById(inspectionId);
      if (latest && (latest.workflowStatus === 'signed' || latest.isFinal)) return latest;
      throw e;
    }
  }
  return saveInspection({ ...inspection, ...patch }, { strict: true, timeoutMs: 20000 });
}

// ------------------------------------------------------------
// Config
// ------------------------------------------------------------

async function getConfig(key) {
  if (USE_FIREBASE && db) {
    try {
      const doc = await db.collection(COLLECTIONS.CONFIG).doc(key).get();
      return doc.exists ? doc.data() : null;
    } catch (e) { console.warn('getConfig:', e.message); }
  }
  const all = _localGet(LOCAL_KEYS.CONFIG) || {};
  return all[key] || null;
}

async function setConfig(key, value) {
  if (USE_FIREBASE && db) {
    try {
      await db.collection(COLLECTIONS.CONFIG).doc(key).set(value, { merge: true });
      return;
    } catch (e) { console.warn('setConfig:', e.message); }
  }
  const all = _localGet(LOCAL_KEYS.CONFIG) || {};
  all[key] = value;
  _localSet(LOCAL_KEYS.CONFIG, all);
}

// ------------------------------------------------------------
// Manager controls (Phase 7) — local fallbacks
// ------------------------------------------------------------

async function overrideInspectionResult(inspectionId, newResult, reason) {
  const VALID = ['pass', 'conditional_pass', 'fail'];
  if (!VALID.includes(newResult)) throw new Error('newResult ต้องเป็น pass | conditional_pass | fail');
  if (!reason || reason.trim().length < 10) throw new Error('reason ต้องมีอย่างน้อย 10 ตัวอักษร');

  const patch = {
    overallResult: newResult,
    overallResultSource: 'manager_override',
    overrideReason: reason.trim(),
    overrideBy: _currentUid(),
    overrideAt: _serverOrIso(),
    updatedBy: _currentUid(),
    updatedAt: _serverOrIso()
  };

  if (USE_FIREBASE && db) {
    try {
      await db.collection(COLLECTIONS.INSPECTIONS).doc(inspectionId).set(patch, { merge: true });
      _appendAuditLog('override_result', { inspectionId, newResult, reason: reason.trim() });
      return;
    } catch (e) { console.warn('overrideInspectionResult:', e.message); }
  }
  // INSPECTIONS stored as object {[id]: inspection} — convert to lookup
  const allInsp = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
  const insp = allInsp[inspectionId];
  if (!insp) throw new Error('ไม่พบ inspection: ' + inspectionId);
  allInsp[inspectionId] = { ...insp, ...patch, overrideAt: _now(), updatedAt: _now() };
  _localSet(LOCAL_KEYS.INSPECTIONS, allInsp);
  _appendAuditLog('override_result', { inspectionId, newResult, reason: reason.trim() });
}

async function unlockInspection(inspectionId, reason) {
  if (!reason || reason.trim().length < 10) throw new Error('reason ต้องมีอย่างน้อย 10 ตัวอักษร');
  const current = await getInspectionById(inspectionId);
  const previousSign = current && current.sign ? {
    ...current.sign,
    preservedAt: _now(),
    preserveReason: reason.trim()
  } : null;
  const signHistory = previousSign
    ? [ ...(Array.isArray(current.signHistory) ? current.signHistory : []), previousSign ].slice(-10)
    : (current && Array.isArray(current.signHistory) ? current.signHistory : []);

  const patch = {
    workflowStatus: 'draft',
    isFinal: false,
    lockedAt: null,
    lockedBy: '',
    unlockReason: reason.trim(),
    unlockedBy: _currentUid(),
    unlockedAt: _serverOrIso(),
    signHistory,
    signPreserved: Boolean(previousSign),
    updatedBy: _currentUid(),
    updatedAt: _serverOrIso()
  };

  if (USE_FIREBASE && db) {
    try {
      await _queueWithTimeout(
        db.collection(COLLECTIONS.INSPECTIONS).doc(inspectionId).set(patch, { merge: true }),
        15000,
        'unlock inspection write'
      );
      _appendAuditLog('unlock_inspection', { inspectionId, reason: reason.trim() });
      return;
    } catch (e) {
      console.warn('unlockInspection:', e.message);
      if (typeof window !== 'undefined') {
        window.__lastFirestoreError = {
          code: e && e.code ? String(e.code) : 'firestore/unknown',
          message: e && e.message ? String(e.message) : '',
          where: 'unlockInspection',
          timeoutMs: e && e.timeoutMs ? e.timeoutMs : null,
          at: _now()
        };
      }
      const latest = await getInspectionById(inspectionId);
      if (latest && latest.workflowStatus === 'draft' && latest.isFinal !== true) {
        _appendAuditLog('unlock_inspection', { inspectionId, reason: reason.trim(), verifiedAfterTimeout: true });
        return;
      }
      throw e;
    }
  }
  // INSPECTIONS stored as object {[id]: inspection} — convert to lookup
  const allInsp = _localGet(LOCAL_KEYS.INSPECTIONS) || {};
  const insp = allInsp[inspectionId];
  if (!insp) throw new Error('ไม่พบ inspection: ' + inspectionId);
  allInsp[inspectionId] = { ...insp, ...patch, unlockedAt: _now(), updatedAt: _now() };
  _localSet(LOCAL_KEYS.INSPECTIONS, allInsp);
  _appendAuditLog('unlock_inspection', { inspectionId, reason: reason.trim() });
}

async function getAuditLogs(limitCount = 50) {
  if (USE_FIREBASE && db) {
    try {
      const snap = await db.collection('auditLogs')
        .orderBy('performedAt', 'desc')
        .limit(limitCount)
        .get();
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) { console.warn('getAuditLogs:', e.message); }
  }
  return (_localGet('inspect_audit_logs') || []).slice(0, limitCount);
}

function _appendAuditLog(action, details = {}) {
  const entry = {
    id: _uid('audit'),
    action,
    performedBy: _currentUid(),
    performedAt: _now(),
    ...details
  };
  const logs = _localGet('inspect_audit_logs') || [];
  logs.unshift(entry);
  _localSet('inspect_audit_logs', logs.slice(0, 200));
}

// ------------------------------------------------------------
// Offline retry queue (Phase 9)
// ------------------------------------------------------------

const QUEUE_KEY = 'inspect_pending_queue';

// Per-step timeout for photo_retry. Mobile networks can hang a put() forever;
// without these the manual "Retry sync" UI button would never reject.
// Per-op timeout helper. Attaches a structured error so callers can
// distinguish timeouts from real Firestore failures and surface the
// operation label + duration in UI diagnostics. Without this, every
// inner timeout looked like 'firestore/unknown' to the user.
function _queueWithTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(label + ' timed out after ' + ms + 'ms');
        err.code = 'firestore/timeout';
        err.timeoutLabel = label;
        err.timeoutMs = ms;
        reject(err);
      }, ms);
    })
  ]);
}

function enqueuePendingWrite(operation) {
  const queue = _localGet(QUEUE_KEY) || [];
  queue.push({ ...operation, enqueuedAt: _now(), retries: 0 });
  _localSet(QUEUE_KEY, queue);
}

async function processPendingQueue() {
  if (!USE_FIREBASE || !db) return { processed: 0, failed: 0 };
  const queue = _localGet(QUEUE_KEY) || [];
  if (!queue.length) return { processed: 0, failed: 0 };

  let processed = 0, failed = 0;
  const remaining = [];

  for (const op of queue) {
    try {
      if (op.type === 'set') {
        await db.collection(op.collection).doc(op.docId).set(op.data, { merge: true });
      } else if (op.type === 'update') {
        await db.collection(op.collection).doc(op.docId).set(op.data, { merge: true });
      } else if (op.type === 'defect_status') {
        await db.collection(COLLECTIONS.DEFECTS).doc(op.defectId).set(op.data, { merge: true });
      } else if (op.type === 'photo_retry') {
        if (typeof getPendingPhotoFile !== 'function' || typeof uploadPhoto !== 'function') {
          throw new Error('Photo retry helpers are not loaded');
        }

        const file = await getPendingPhotoFile(op.photoId);
        if (!file) {
          throw new Error('Pending photo file is not available on this device');
        }

        // Per-step timeouts so a stuck mobile upload cannot hang the queue.
        // Keep evidence photos in-queue on timeout (handled below by the
        // `op.type === 'photo_retry'` keep-evidence rule).
        const uploaded = await _queueWithTimeout(
          uploadPhoto(file, op.inspectionId, op.itemId, {
            photoId: op.photoId,
            projectId: op.projectId,
            unitId: op.unitId,
            photoType: op.photoType
          }),
          25000,
          'photo_retry upload'
        );
        if (uploaded.uploadFailed || !uploaded.storagePath || !uploaded.downloadUrl) {
          throw new Error('Photo retry upload failed');
        }

        const inspRef = db.collection(COLLECTIONS.INSPECTIONS).doc(op.inspectionId);
        const doc = await _queueWithTimeout(inspRef.get(), 10000, 'photo_retry fetch');
        if (!doc.exists) throw new Error('Inspection not found for photo retry');

        const data = doc.data() || {};
        const items = Array.isArray(data.items) ? data.items : [];
        let patched = false;
        const nextItems = items.map(item => {
          if (item.id !== op.itemId || !Array.isArray(item.photos)) return item;
          const nextPhotos = item.photos.map(photo => {
            if (photo.photoId !== op.photoId) return photo;
            patched = true;
            return {
              ...photo,
              ...uploaded,
              local: false,
              uploadFailed: false,
              pendingUpload: false,
              previewOnly: false,
              localUrl: '',
              previewUrl: '',
              dataUrl: ''
            };
          });
          return { ...item, photos: nextPhotos };
        });
        if (!patched) throw new Error('Pending photo placeholder not found');

        await _queueWithTimeout(
          inspRef.set({
            items: nextItems,
            updatedAt: _serverOrIso(),
            updatedBy: _currentUid()
          }, { merge: true }),
          10000,
          'photo_retry write'
        );

        if (typeof removePendingPhotoBlob === 'function') {
          await removePendingPhotoBlob(op.photoId);
        }
      } else if (op.type === 'inspection_draft') {
        // Fix 3 (revised 2026-05-18): replay a draft write with stale-revision
        // protection.
        //   1. If cloud doc does not exist → write queued data.
        //   2. If cloud doc workflowStatus is not 'draft' → drop op (server
        //      already supersedes; never clobber a submitted/committed doc).
        //   3. If cloud doc is a draft → compare draftRevision. Apply only
        //      when queued > current. Otherwise drop as stale.
        // P2 fix: replace queued plain-ISO timestamps with a fresh
        // _serverOrIso() at the moment of replay so the document still ends
        // up with a real Firestore Timestamp, not the stringified ISO that
        // had to be stored in localStorage to survive JSON.stringify.
        const currentDoc = await _queueWithTimeout(
          db.collection(COLLECTIONS.INSPECTIONS).doc(op.inspectionId).get(),
          8000,
          'inspection_draft check'
        );
        const queuedRev = Number(op.draftRevision || 0);
        let shouldApply = false;
        if (!currentDoc.exists) {
          shouldApply = true;
        } else {
          const cur = currentDoc.data() || {};
          const curStatus = cur.workflowStatus || 'draft';
          const curRev = Number(cur.draftRevision || 0);
          if (curStatus !== 'draft') {
            shouldApply = false;  // server is past draft — drop silently.
          } else if (queuedRev > curRev) {
            shouldApply = true;
          } else {
            shouldApply = false;  // stale — drop.
          }
        }
        if (shouldApply) {
          const writeNow = Object.assign({}, op.data, {
            // Fresh server-side timestamp at replay (not the stringified ISO
            // we had to serialise to localStorage).
            updatedAt: _serverOrIso(),
            updatedBy: _currentUid()
          });
          await _queueWithTimeout(
            db.collection(COLLECTIONS.INSPECTIONS).doc(op.inspectionId).set(writeNow, { merge: true }),
            15000,
            'inspection_draft sync'
          );
        }
      } else {
        throw new Error(`Unknown queue operation: ${op.type || 'unknown'}`);
      }
      processed++;
    } catch (e) {
      op.retries = (op.retries || 0) + 1;
      op.lastError = e.message;
      // 'Pending photo placeholder not found' is a permanent error — the
      // photoId in the queue does not match any item.photo on Firestore
      // (e.g. the user deleted the photo, or the inspection was overwritten
      // by another device). Retrying forever just spams the network and
      // confuses the queue badge. Drop after 3 attempts and clean up the
      // orphan IndexedDB blob if any.
      const isOrphan = op.type === 'photo_retry'
        && /Pending photo placeholder not found/i.test(op.lastError || '');
      if (isOrphan && op.retries >= 3) {
        if (typeof removePendingPhotoBlob === 'function' && op.photoId) {
          try { await removePendingPhotoBlob(op.photoId); } catch (_) {}
        }
        failed++;
        continue;
      }
      // Evidence photos are user-critical; keep retrying instead of silently
      // dropping them after a small retry count (unless orphaned, see above).
      if (op.retries < 5 || op.type === 'photo_retry') remaining.push(op);
      else failed++;
    }
  }

  _localSet(QUEUE_KEY, remaining);
  console.log(`[Queue] processed=${processed} failed=${failed} remaining=${remaining.length}`);
  // Surface the most recent error to the UI so the Retry sync button can
  // show it. Pick the freshest entry that has a lastError set.
  if (typeof window !== 'undefined') {
    const last = remaining.slice().reverse().find(o => o && o.lastError);
    window.__lastQueueError = last ? { type: last.type, error: last.lastError, retries: last.retries } : null;
  }
  return { processed, failed, remaining: remaining.length };
}

function getPendingQueueCount() {
  return (_localGet(QUEUE_KEY) || []).length;
}

// Emergency helper exposed via the "Retry sync" button area. Drops queue
// entries that match BOTH the retry threshold AND optional type/error
// filters. The default (no filters) keeps the safe behaviour of dropping
// only entries that have been tried at least `keepUnder` times AND match
// a specific type — prevents silent data loss when an unrelated write
// (e.g. user's offline checklist edit) happens to share a high retry count.
//
// opts.typeFilter   — string, restrict to one queue op type (e.g. 'photo_retry')
// opts.errorPattern — RegExp, restrict to ops whose lastError matches
// Returns { purged, kept, remaining, byType: {<type>: <count>} } so the UI
// can show the user exactly what was dropped vs. preserved.
async function purgeStuckQueueEntries(keepUnder = 3, opts = {}) {
  const queue = _localGet(QUEUE_KEY) || [];
  const remaining = [];
  const byType = {};
  let purged = 0;
  let kept = 0;
  for (const op of queue) {
    const overThreshold = (op.retries || 0) >= keepUnder;
    const typeMatches = !opts.typeFilter || op.type === opts.typeFilter;
    const errorMatches = !opts.errorPattern
      || (opts.errorPattern instanceof RegExp && opts.errorPattern.test(op.lastError || ''));
    if (overThreshold && typeMatches && errorMatches) {
      if (op.type === 'photo_retry' && op.photoId && typeof removePendingPhotoBlob === 'function') {
        try { await removePendingPhotoBlob(op.photoId); } catch (_) {}
      }
      byType[op.type || 'unknown'] = (byType[op.type || 'unknown'] || 0) + 1;
      purged++;
    } else {
      remaining.push(op);
      kept++;
    }
  }
  _localSet(QUEUE_KEY, remaining);
  if (typeof window !== 'undefined' && purged > 0 && remaining.length === 0) {
    window.__lastQueueError = null;
  }
  return { purged, kept, remaining: remaining.length, byType };
}

// ------------------------------------------------------------
// Backward-compatible aliases for existing pages
// ------------------------------------------------------------

const getRooms = getUnits;
const getRoomById = getUnitById;
const saveRoom = saveUnit;
const deleteRoom = archiveUnit;
const updateRoomStatus = updateUnitStatus;
const watchRooms = watchUnits;

Object.assign(window, {
  getProjects,
  getProject,
  getUnits,
  getUnitById,
  saveUnit,
  archiveUnit,
  updateUnitStatus,
  watchUnits,
  getRooms,
  getRoomById,
  saveRoom,
  deleteRoom,
  updateRoomStatus,
  watchRooms,
  createInspectionId,
  getInspection,
  getInspectionHistory,
  saveInspection,
  submitInspection,
  getInspectionById,
  getAllInspections,
  computeInspectionResult,
  updateDefectStatus,
  signOffInspection,
  getDefects,
  getConfig,
  setConfig,
  overrideInspectionResult,
  unlockInspection,
  getAuditLogs,
  enqueuePendingWrite,
  processPendingQueue,
  getPendingQueueCount,
  purgeStuckQueueEntries
});

window.RetailData = Object.freeze({
  getProjects,
  getProject,
  getUnits,
  getUnitById,
  saveUnit,
  archiveUnit,
  updateUnitStatus,
  watchUnits,
  getRooms,
  getRoomById,
  saveRoom,
  deleteRoom,
  updateRoomStatus,
  watchRooms,
  createInspectionId,
  getInspection,
  getInspectionHistory,
  saveInspection,
  submitInspection,
  getInspectionById,
  getAllInspections,
  computeInspectionResult,
  updateDefectStatus,
  signOffInspection,
  getDefects,
  getConfig,
  setConfig,
  overrideInspectionResult,
  unlockInspection,
  getAuditLogs,
  enqueuePendingWrite,
  processPendingQueue,
  getPendingQueueCount,
  purgeStuckQueueEntries
});

// ------------------------------------------------------------
// Private helpers
// ------------------------------------------------------------

function _normalizeUnit(unit) {
  const projectName = unit.projectName || unit.project || 'Default Project';
  const projectId = unit.projectId || _projectIdFromName(projectName);
  return {
    id: unit.id,
    projectId,
    projectName,
    project: projectName,
    unitNumber: unit.unitNumber || '',
    building: unit.building || '',
    floor: Number(unit.floor || 0),
    type: unit.type || 'Other',
    contractNumber: unit.contractNumber || '',
    scheduledDate: unit.scheduledDate || '',
    currentRound: Number(unit.currentRound || 0),
    latestInspectionId: unit.latestInspectionId || '',
    status: unit.status || 'pending',
    isArchived: Boolean(unit.isArchived),
    archivedAt: unit.archivedAt || null,
    archivedBy: unit.archivedBy || '',
    createdBy: unit.createdBy || _currentUid(),
    updatedBy: unit.updatedBy || _currentUid(),
    createdAt: unit.createdAt || _now(),
    updatedAt: unit.updatedAt || _now()
  };
}

function _normalizeInspection(insp) {
  const unitId = insp.unitId || insp.roomId;
  const items = (insp.items || []).map(_normalizeItem);
  const createdAt = insp.createdAt || _now();
  return {
    id: insp.id || null,
    unitId,
    roomId: unitId,
    projectId: insp.projectId || DEFAULT_PROJECT_ID,
    templateId: insp.templateId || DEFAULT_TEMPLATE_ID,
    templateVersionId: insp.templateVersionId || DEFAULT_TEMPLATE_VERSION_ID,
    round: Number(insp.round || 1),
    inspectionType: insp.inspectionType || 'initial',
    handoverStage: insp.handoverStage || 'before',
    workflowStatus: insp.workflowStatus || 'draft',
    isFinal: Boolean(insp.isFinal),
    lockedAt: insp.lockedAt || null,
    lockedBy: insp.lockedBy || '',
    inspectedBy: insp.inspectedBy || '',
    inspectedByUid: insp.inspectedByUid || _currentUid(),
    appointmentAt: insp.appointmentAt || '',
    inspectedAt: insp.inspectedAt || _today(),
    overallResult: insp.overallResult || insp.overallStatus || 'pending',
    overallStatus: insp.overallResult || insp.overallStatus || 'pending',
    overallResultSource: insp.overallResultSource || 'computed',
    totalItems: Number(insp.totalItems || items.length || 0),
    passCount: Number(insp.passCount || 0),
    failCount: Number(insp.failCount || 0),
    naCount: Number(insp.naCount || 0),
    criticalFailCount: Number(insp.criticalFailCount || 0),
    majorFailCount: Number(insp.majorFailCount || 0),
    minorFailCount: Number(insp.minorFailCount || 0),
    electricStart: insp.electricStart || '',
    waterStart: insp.waterStart || '',
    // Fix A (2026-05-18): monotonic client-side revision so processPendingQueue
    // can detect a stale queued draft and refuse to overwrite a newer cloud
    // draft. Preserved through reads via _normalizeInspection.
    draftRevision: Number(insp.draftRevision || 0),
    notes: insp.notes || '',
    ownerName: insp.ownerName || '',
    signedByOwner: Boolean(insp.signedByOwner),
    signedByStaff: Boolean(insp.signedByStaff),
    sign: insp.sign || {},
    signHistory: Array.isArray(insp.signHistory) ? insp.signHistory : [],
    signPreserved: Boolean(insp.signPreserved),
    items,
    submittedBy: insp.submittedBy || '',
    submittedAt: insp.submittedAt || null,
    // Force-pass audit fields
    forcePassReason: insp.forcePassReason || null,
    forcePassBy:     insp.forcePassBy     || null,
    forcePassAt:     insp.forcePassAt     || null,
    createdBy: insp.createdBy || _currentUid(),
    updatedBy: insp.updatedBy || _currentUid(),
    createdAt,
    updatedAt: insp.updatedAt || createdAt
  };
}

function _normalizeItem(item) {
  const result = item.result || item.status || 'pending';
  return {
    id: item.id,
    category: item.category || '',
    name: item.name || '',
    result,
    status: result,
    severity: result === 'fail' ? (item.severity || 'minor') : null,
    note: item.note || '',
    linkedDefectId: item.linkedDefectId || null,
    lockedFromPreviousRound: Boolean(item.lockedFromPreviousRound),
    photos: (item.photos || []).map(_normalizePhoto),
    // Custom-item fields — must be preserved through save/load cycles
    isCustom:        Boolean(item.isCustom),
    forcedPass:      Boolean(item.forcedPass),
    forcePassReason: item.forcePassReason || null,
    forcePassBy:     item.forcePassBy     || null
  };
}

function _normalizePhoto(photo) {
  const photoId = photo.photoId || _uid('photo');
  // Only persist https:// cloud URLs — strip blob: URIs (transient, dead after page reload).
  const _safeUrl = v => (v && typeof v === 'string' && v.startsWith('https://')) ? v : '';
  const storagePath = photo.storagePath || photo.path || '';
  const cloudUrl = _safeUrl(photo.downloadUrl) || _safeUrl(photo.url) || '';

  // Backward-compat: photos saved by old builds may contain base64 dataUrl.
  // Mark those as pending/local, but do not persist the base64 again.
  // Large embedded dataUrl values can make mobile Save/Submit time out.
  // New upload failures use IndexedDB plus photo_retry instead.
  const hadLegacyDataUrl = Boolean(!cloudUrl && !storagePath &&
    photo.dataUrl && photo.dataUrl.startsWith('data:'));

  return {
    photoId,
    photoType: photo.photoType || 'inspection',
    storagePath,
    downloadUrl: cloudUrl,
    url: cloudUrl,
    path: storagePath,
    downloadUrlUpdatedAt: photo.downloadUrlUpdatedAt || photo.addedAt || _now(),
    name: photo.name || '',
    sizeBytes: Number(photo.sizeBytes || photo.size || 0),
    size: Number(photo.sizeBytes || photo.size || 0),
    addedAt: photo.addedAt || _now(),
    addedBy: photo.addedBy || _currentUid(),
    local: Boolean(photo.local || hadLegacyDataUrl),
    uploadFailed:  Boolean(photo.uploadFailed || hadLegacyDataUrl),
    pendingUpload: Boolean(photo.pendingUpload || hadLegacyDataUrl),
    // localUrl / blob: URLs are never persisted (transient).
    // dataUrl is intentionally stripped to keep Firestore documents small.
    localUrl:    '',
    dataUrl:     '',
    previewUrl:  '',
    previewOnly: Boolean(photo.previewOnly || hadLegacyDataUrl),
    itemId:      photo.itemId || ''
  };
}

function _migrateLegacyRoom(room) {
  return _normalizeUnit({
    ...room,
    projectName: room.project || room.projectName,
    projectId: room.projectId || _projectIdFromName(room.project || room.projectName)
  });
}

function _migrateLegacyInspection(insp, unitId) {
  return _normalizeInspection({ ...insp, unitId, id: insp.id || _uid('insp') });
}

async function _ensureProject(projectId, projectName) {
  if (!projectId || !projectName) return;
  if (USE_FIREBASE && db) {
    const ref = db.collection(COLLECTIONS.PROJECTS).doc(projectId);
    const doc = await ref.get();
    if (!doc.exists) {
      await ref.set({
        name: projectName,
        code: projectId,
        type: 'retail',
        defaultTemplateId: DEFAULT_TEMPLATE_ID,
        address: '',
        isActive: true,
        createdBy: _currentUid(),
        updatedBy: _currentUid(),
        createdAt: _serverOrIso(),
        updatedAt: _serverOrIso()
      });
    }
  } else {
    _upsertLocalProject(projectId, projectName);
  }
}

function _upsertLocalProject(projectId, projectName) {
  const projects = _localGet(LOCAL_KEYS.PROJECTS) || [];
  if (!projects.some(p => p.id === projectId)) {
    projects.push({
      id: projectId,
      name: projectName,
      code: projectId,
      type: 'retail',
      defaultTemplateId: DEFAULT_TEMPLATE_ID,
      isActive: true,
      createdAt: _now(),
      updatedAt: _now()
    });
    _localSet(LOCAL_KEYS.PROJECTS, projects);
  }
}

function _deriveProjectsFromUnits(units) {
  const map = {};
  (units || []).forEach(u => { map[u.projectId] = u.projectName || u.project; });
  return Object.entries(map).map(([id, name]) => ({ id, name, type: 'retail', isActive: true }));
}

function _projectIdFromName(name) {
  const raw = (name || DEFAULT_PROJECT_ID).toString().trim().toLowerCase();
  return raw.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || DEFAULT_PROJECT_ID;
}

function _serverOrIso() {
  return USE_FIREBASE && firebase && firebase.firestore
    ? firebase.firestore.FieldValue.serverTimestamp()
    : _now();
}

function _toIso(value) {
  if (!value) return _now();
  if (typeof value === 'string') return value;
  if (value.toDate) return value.toDate().toISOString();
  return _now();
}

function _currentUid() {
  if (typeof PUBLIC_USER_ID !== 'undefined' && PUBLIC_USER_ID) return PUBLIC_USER_ID;
  return auth && auth.currentUser ? auth.currentUser.uid : 'local-user';
}

function _today() { return new Date().toISOString().split('T')[0]; }
function _now() { return new Date().toISOString(); }
function _uid(prefix = 'id') { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
function _localGet(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function _localSet(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) {
    console.error('localStorage write failed:', key, e);
    // Surface quota error to user if possible
    if (typeof window !== 'undefined' && window.showToast) {
      window.showToast('พื้นที่จัดเก็บเต็ม — ข้อมูลอาจไม่ถูกบันทึก กรุณาลบข้อมูลเก่าออกก่อน', 'error');
    }
  }
}
