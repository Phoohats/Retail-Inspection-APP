// ============================================================
//  Firestore Data Layer - Core v3.1 MVP (post-Phase-2 split)
//
//  2026-05-19: split into 4 modules for context-budget readability.
//  This file now holds ONLY constants, projects, config, audit log,
//  queue, normalizers, and shared utilities. Functions moved to:
//    - firestore-units.js        (units CRUD + watchUnits)
//    - firestore-inspections.js  (saveInspection / read / compute)
//    - firestore-defects.js      (defects CRUD)
//    - firestore-finals.js       (submit / signOff / override / unlock)
//
//  Load order in HTML must be: firestore.js → units → defects →
//  inspections → finals  (each layer depends on previous globals)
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
      if (typeof _awaitAuthSettled === 'function') await _awaitAuthSettled();
      // 2026-05-22 — Phase 2.5: org filter required for rule analyzer.
      let orgId = _currentOrgId() || '';
      if (!orgId) { try { orgId = await _refreshCurrentOrgId() || ''; } catch (_) {} }
      let q = db.collection(COLLECTIONS.PROJECTS).where('isActive', '==', true);
      if (orgId) q = q.where('organizationId', '==', orgId);
      const snap = await _queueWithTimeout(
        q.orderBy('name').get(),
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



async function getAuditLogs(limitCount = 50) {
  if (USE_FIREBASE && db) {
    try {
      // 2026-05-22 — Phase 2.5: org filter required.
      let orgId = _currentOrgId() || '';
      if (!orgId) { try { orgId = await _refreshCurrentOrgId() || ''; } catch (_) {} }
      let q = db.collection('auditLogs');
      if (orgId) q = q.where('organizationId', '==', orgId);
      const snap = await q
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
const LOCAL_STORAGE_QUOTA_TOAST_COOLDOWN_MS = 15000;
let _lastLocalStorageQuotaToastAt = 0;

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

// Classify a Firestore rejection as a permission-denied / insufficient-
// permissions failure. On this app a permission-denied during a cloud write
// is almost always a STALE Firebase ID token: the rules gate on the token's
// uid/organizationId claim (createdBy == request.auth.uid, creatingInOwnOrg()),
// not on client state, so a token cached from before a claims change (or just
// gone stale on a cold WebView restore) fails the rule even though the account
// is fine server-side. Callers use this to decide whether to force-refresh the
// token and retry once. Mirrors _isPermissionDenied in src/ui/room-modal.js —
// kept as a separate definition here because room-modal.js only loads on
// index.html, while saveInspection/createDefectFromItem run on inspect.html.
// 2026-06-16.
function _isPermissionDeniedError(e) {
  if (!e) return false;
  const code = String(e.code || '').toLowerCase();
  const msg  = String(e.message || '').toLowerCase();
  return code.indexOf('permission-denied') !== -1
    || msg.indexOf('insufficient permissions') !== -1
    || msg.indexOf('missing or insufficient') !== -1;
}

function enqueuePendingWrite(operation) {
  let queue = _localGet(QUEUE_KEY) || [];
  queue.push({ ...operation, enqueuedAt: _now(), retries: 0 });
  queue = _compactPendingQueue(queue);
  _localSet(QUEUE_KEY, queue);
}

function _compactPendingQueue(queue) {
  if (!Array.isArray(queue) || !queue.length) return [];
  const latestDraftByInspection = new Map();
  queue.forEach(function(op) {
    if (!op || typeof op !== 'object') return;
    if (op.type === 'inspection_draft' && op.inspectionId) {
      const prev = latestDraftByInspection.get(op.inspectionId);
      const prevRev = Number(prev && prev.draftRevision || 0);
      const nextRev = Number(op.draftRevision || 0);
      const prevTime = String(prev && (prev.clientUpdatedAt || prev.enqueuedAt) || '');
      const nextTime = String(op.clientUpdatedAt || op.enqueuedAt || '');
      if (!prev || nextRev > prevRev || (nextRev === prevRev && nextTime >= prevTime)) {
        latestDraftByInspection.set(op.inspectionId, op);
      }
      return;
    }
  });

  const result = [];
  const emittedDrafts = new Set();
  function emitLatestDraft(inspectionId) {
    if (!inspectionId || emittedDrafts.has(inspectionId)) return;
    const draft = latestDraftByInspection.get(inspectionId);
    if (!draft) return;
    result.push(draft);
    emittedDrafts.add(inspectionId);
  }

  queue.forEach(function(op) {
    if (!op || typeof op !== 'object') return;
    if (op.type === 'inspection_draft' && op.inspectionId) {
      if (latestDraftByInspection.get(op.inspectionId) === op) emitLatestDraft(op.inspectionId);
      return;
    }
    if (op.type === 'photo_retry' && op.inspectionId) emitLatestDraft(op.inspectionId);
    result.push(op);
  });
  latestDraftByInspection.forEach(function(_, inspectionId) {
    emitLatestDraft(inspectionId);
  });
  return result;
}

// 2026-06-16 — Heal a stale createdBy / organizationId on a QUEUED write before
// replaying it. Two failure modes a queue op can carry:
//   (1) createdBy="public-link-user" — captured before the auth-first
//       currentUid() fix; fails the create rule (createdBy == auth.uid).
//   (2) organizationId="" — captured on a cold open before the org claim
//       hydrated; fails creatingInOwnOrg() for a NON-developer
//       ('' != callerOrg()) → permission-denied loop, _markAuthBlocked, and
//       the photo_retry that needs the inspection to exist never unblocks.
// The replay path writes raw op.data (no _normalizeInspection), so without this
// heal the op stays stuck forever. We ONLY rewrite the sentinel uid and ONLY
// fill an EMPTY org from the signed-in caller's own claim — a real uid / real
// org is left untouched, so this can never move a doc into another tenant.
function _healQueuedCreatedBy(data) {
  if (!data || typeof data !== 'object') return data;
  var sentinel = (typeof PUBLIC_USER_ID !== 'undefined' && PUBLIC_USER_ID) || 'public-link-user';
  var out = data;
  if (out.createdBy === sentinel || out.createdBy === 'public-link-user') {
    var uid = _currentUid();
    if (uid && uid !== sentinel && uid !== 'public-link-user') {
      out = Object.assign({}, out, { createdBy: uid });
    }
  }
  if (!out.organizationId) {
    var org = _currentOrgId();
    if (org) out = Object.assign({}, out, { organizationId: org });
  }
  return out;
}

async function processPendingQueue() {
  if (!USE_FIREBASE || !db) return { processed: 0, failed: 0 };
  const queue = _localGet(QUEUE_KEY) || [];
  if (!queue.length) return { processed: 0, failed: 0 };

  let processed = 0, failed = 0;
  const remaining = [];

  for (const op of queue) {
    try {
      if (op.type === 'set' || op.type === 'update') {
        await db.collection(op.collection).doc(op.docId).set(_healQueuedCreatedBy(op.data), { merge: true });
      } else if (op.type === 'defect_status') {
        await db.collection(COLLECTIONS.DEFECTS).doc(op.defectId).set(_healQueuedCreatedBy(op.data), { merge: true });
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
            // orgId-in-path replay (2026-06-16): use the org stamped on the op at
            // enqueue; uploadPhoto falls back to _currentOrgId() if absent.
            orgId: op.orgId || (typeof _currentOrgId === 'function' ? (_currentOrgId() || '') : ''),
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
        const _applyUpload = photo => {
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
        };
        const nextItems = items.map(item => {
          if (item.id !== op.itemId) return item;
          let next = item;
          // Phase 1 — per-point photos: target the SPECIFIC instance the op names
          // (op.instId), so we don't scan/patch unrelated arrays. Item-level
          // photos (no instId) patch item.photos.
          if (op.instId && Array.isArray(item.instances)) {
            next = {
              ...next,
              instances: item.instances.map(inst =>
                (inst.id === op.instId && Array.isArray(inst.photos))
                  ? { ...inst, photos: inst.photos.map(_applyUpload) }
                  : inst)
            };
          } else if (Array.isArray(item.photos)) {
            next = { ...next, photos: item.photos.map(_applyUpload) };
          }
          // Fallback for legacy ops (no instId) or a stale instId: photoId is
          // globally unique, so a full scan is safe and guarantees the
          // placeholder gets patched rather than throwing "not found".
          if (!patched) {
            if (Array.isArray(next.photos)) next = { ...next, photos: next.photos.map(_applyUpload) };
            if (Array.isArray(next.instances)) {
              next = { ...next, instances: next.instances.map(inst =>
                Array.isArray(inst.photos) ? { ...inst, photos: inst.photos.map(_applyUpload) } : inst) };
            }
          }
          return next;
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
          // Heal a poisoned createdBy/empty-org before replay — the
          // inspection_draft path writes raw op.data (no _normalizeInspection),
          // so a queued empty-org create would otherwise loop forever. 2026-06-16.
          const writeNow = Object.assign({}, _healQueuedCreatedBy(op.data), {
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
// Private helpers
// ------------------------------------------------------------

function _normalizeUnit(unit) {
  const projectName = unit.projectName || unit.project || 'Default Project';
  const projectId = unit.projectId || _projectIdFromName(projectName);
  return {
    id: unit.id,
    // Phase 2.5 — every doc carries the tenant's organizationId. Default
    // to the current caller's claim so new docs are stamped automatically.
    organizationId: unit.organizationId || _currentOrgId() || '',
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
    updatedAt: unit.updatedAt || _now(),
    // Phase 3b — preserve the per-unit plan image reference through the
    // normalizer whitelist (see PT Brain: "Normalize whitelist drops nested
    // feature state"). planImage is the legacy SINGLE-plan field; planFloors is
    // the Phase 3d multi-floor array. Keep both: planImage for read-compat,
    // planFloors as the canonical source (migrated from planImage for old units).
    planImage: unit.planImage || null,
    planFloors: _migratePlanFloors(unit)
  };
}

// Phase 3d — multi-floor plans. A unit can have several floor plans, each with
// a USER-EDITABLE label (e.g. "ชั้น 35" for a condo — must not auto-start at 1).
// Old units carry a single `planImage`; migrate it to planFloors[0] so they keep
// working while new units write the array directly.
function _migratePlanFloors(unit) {
  if (Array.isArray(unit.planFloors) && unit.planFloors.length) return unit.planFloors;
  if (unit.planImage && (unit.planImage.downloadUrl || unit.planImage.storagePath)) {
    return [Object.assign({ floorId: 'f_legacy', label: 'ชั้น 1', order: 1 }, unit.planImage)];
  }
  return [];
}

function _normalizeInspection(insp) {
  const unitId = insp.unitId || insp.roomId;
  const items = (insp.items || []).map(_normalizeItem);
  const createdAt = insp.createdAt || _now();
  return {
    id: insp.id || null,
    // Phase 2.5 — tenant scope
    organizationId: insp.organizationId || _currentOrgId() || '',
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
    // Phase 3d — per-inspection toggle for the plan + pin feature. Off by
    // default so inspections that don't use floor plans stay clean; the
    // inspector turns it on to attach plans and pin defects.
    planPinEnabled: Boolean(insp.planPinEnabled),
    lockedAt: insp.lockedAt || null,
    lockedBy: insp.lockedBy || '',
    inspectedBy: insp.inspectedBy || '',
    inspectedByUid: (insp.inspectedByUid && insp.inspectedByUid !== 'public-link-user') ? insp.inspectedByUid : _currentUid(),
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
    // 2026-05-22 — Contractor / person responsible for fixing defects
    // raised by this inspection. Captured on inspect.html as
    // "Repair Assignee" and shown on the PDF report header as
    // "Responsible for Rectification".
    repairAssignee: insp.repairAssignee || '',
    publicViewer: insp.publicViewer === true || insp.workflowStatus === 'submitted' || insp.workflowStatus === 'signed',
    publicViewerEnabledAt: insp.publicViewerEnabledAt || ((insp.workflowStatus === 'submitted' || insp.workflowStatus === 'signed') ? (insp.submittedAt || insp.lockedAt || createdAt) : null),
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
    // Heal drafts stamped with the public-link sentinel before currentUid() was
    // fixed (2026-06-16): the create rule needs createdBy == auth.uid, so a
    // leftover "public-link-user" must be replaced with the real signed-in uid,
    // not preserved — otherwise an already-created local draft stays un-saveable.
    createdBy: (insp.createdBy && insp.createdBy !== 'public-link-user') ? insp.createdBy : _currentUid(),
    updatedBy: (insp.updatedBy && insp.updatedBy !== 'public-link-user') ? insp.updatedBy : _currentUid(),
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
    // P0 2026-11-14 — keep null: autosave used to turn an unchosen severity
    // into 'minor' 3 s after Fail was tapped (why all 137 live defects were minor).
    severity: result === 'fail' ? (item.severity || null) : null,
    note: item.note || '',
    linkedDefectId: item.linkedDefectId || null,
    lockedFromPreviousRound: Boolean(item.lockedFromPreviousRound),
    photos: (item.photos || []).map(_normalizePhoto),
    // Defect sub-instances (Model B — extra points #2,#3…). Must survive
    // every save/load cycle or sub-point notes/results vanish. Soft-deleted
    // ones (deletedAt set) are kept for audit, never hard-dropped here.
    instances: (item.instances || []).map(_normalizeInstance),
    // Custom-item fields — must be preserved through save/load cycles
    isCustom:        Boolean(item.isCustom),
    forcedPass:      Boolean(item.forcedPass),
    forcePassReason: item.forcePassReason || null,
    forcePassBy:     item.forcePassBy     || null
  };
}

// Normalize a single defect sub-instance. Preserves the deterministic id,
// grouping/sequence metadata, the per-point result/note and (when present)
// severity/status, plus the soft-delete tombstone. Stores no binary data.
function _normalizeInstance(inst) {
  inst = inst || {};
  const result = inst.result || inst.status || 'fail';
  const out = {
    id: inst.id || null,
    groupKey: inst.groupKey || '',
    inspId: inst.inspId || '',
    itemId: inst.itemId || '',
    round: Number(inst.round || 1),
    seq: Number(inst.seq || 0),
    result,
    note: inst.note || '',
    // Phase 1 (2026-06-03) — per-point photos. Reuse _normalizePhoto so the
    // same rules apply: only https cloud URLs persisted, blob/base64 stripped,
    // photoId + pendingUpload kept so hydratePendingPhotoPreviews can restore
    // the local preview on reload.
    photos: (inst.photos || []).map(_normalizePhoto),
    deletedAt: inst.deletedAt != null ? inst.deletedAt : null
  };
  // severity / status are optional on an instance — preserve only when the
  // caller actually set them (don't fabricate a value the UI never wrote).
  if (inst.severity != null) out.severity = inst.severity;
  if (inst.status != null) out.status = inst.status;
  return out;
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
        organizationId: _currentOrgId(),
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

// P0 2026-11-14 — dates arrive in several shapes: ISO strings, Firestore
// Timestamps, plain {seconds,nanoseconds} objects (cached/JSON copies of a
// Timestamp), Date objects and epoch millis. `new Date(timestampObject)` gives
// Invalid Date, which showed as "NaN" in the year filter and "Invalid Date" on
// the dashboard. anvToDate() reads every shape and returns a Date or null.
function anvToDate(value) {
  if (value === null || value === undefined || value === '') return null;
  let d = null;
  if (value instanceof Date) d = value;
  else if (typeof value.toDate === 'function') { try { d = value.toDate(); } catch (_) { d = null; } }
  else if (typeof value === 'number') d = new Date(value);
  else if (typeof value === 'string') d = new Date(value);
  else if (typeof value === 'object') {
    const sec = (typeof value.seconds === 'number') ? value.seconds
      : (typeof value._seconds === 'number') ? value._seconds : null;
    if (sec !== null) {
      const ns = Number(value.nanoseconds || value._nanoseconds || 0);
      d = new Date(sec * 1000 + Math.floor(ns / 1e6));
    }
  }
  return (d && !isNaN(d.getTime())) ? d : null;
}
if (typeof window !== 'undefined') window.anvToDate = anvToDate;

function _toIso(value) {
  if (!value) return _now();
  if (typeof value === 'string') return value;
  const d = anvToDate(value);
  return d ? d.toISOString() : _now();
}

function _currentUid() {
  // AUTH-FIRST. A signed-in user's real Firebase uid is the identity the
  // Firestore rules enforce (units/inspections/defects create require
  // `request.resource.data.createdBy == request.auth.uid`). PUBLIC_USER_ID is
  // ONLY a fallback for genuine no-auth local/offline use — it must NEVER be
  // returned for a user who is actually authenticated.
  // Bug history: returning PUBLIC_USER_ID first made authenticated unit-create
  // send createdBy="public-link-user" != auth.uid → permission-denied (the
  // "Add room — Missing or insufficient permissions" failure). The app is now
  // auth/multi-tenant mode, not public-link mode.
  if (auth && auth.currentUser && auth.currentUser.uid) return auth.currentUser.uid;
  if (typeof PUBLIC_USER_ID !== 'undefined' && PUBLIC_USER_ID) return PUBLIC_USER_ID;
  return 'local-user';
}

// Phase 2.5 (2026-05-22) — read organizationId from the signed-in
// user's Firebase Auth custom claims. Falls back to the LOCAL_ORG_ID
// constant (cached after first read) so single-tenant rendering keeps
// working before the claim is set. Returns '' when no auth + no cache
// — callers that need a real value must surface the error to the user
// (Phase 7 will tighten this further).
let _cachedOrgId = '';
const TENANT_ORG_ALIASES = {
  org_anvinest_001: 'org_anvinest'
};

function _canonicalOrgId(orgId) {
  const clean = String(orgId || '').trim();
  return TENANT_ORG_ALIASES[clean.toLowerCase()] || clean;
}

function _isDeveloperUser() {
  if (typeof window === 'undefined') return false;
  const authCache = window.__anvAuth || {};
  const claims = window.__anvAuthClaims || {};
  return authCache.developer === true
    || claims.developer === true
    || authCache.role === 'developer'
    || claims.role === 'developer'
    || authCache.organizationId === 'org_builtflow'
    || claims.organizationId === 'org_builtflow';
}

function _developerOrgOverride() {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  if (!_isDeveloperUser()) return '';
  const override = window.localStorage.getItem('inspect_dev_active_org_id') || '';
  return /^org_[a-z0-9_-]{2,32}$/.test(override) ? _canonicalOrgId(override) : '';
}

function _currentOrgId() {
  const devOverride = _developerOrgOverride();
  if (devOverride) return devOverride;
  if (_cachedOrgId) return _cachedOrgId;
  try {
    if (auth && auth.currentUser) {
      // Synchronous cache via the last decoded token if we have it.
      const ru = auth.currentUser;
      const claims = (ru && ru.stsTokenManager && ru.stsTokenManager.claims) ||
                     (ru && ru.reloadUserInfo && ru.reloadUserInfo.customAttributes
                       ? JSON.parse(ru.reloadUserInfo.customAttributes)
                       : null);
      if (claims && claims.organizationId) {
        _cachedOrgId = _canonicalOrgId(claims.organizationId);
        return _cachedOrgId;
      }
    }
  } catch (_) { /* swallow */ }
  // Local fallback for single-tenant + offline mode
  if (typeof window !== 'undefined' && window.localStorage) {
    const cached = window.localStorage.getItem('inspect_current_org_id');
    if (cached) { _cachedOrgId = _canonicalOrgId(cached); return _cachedOrgId; }
  }
  return '';
}

// 2026-05-22 — Wait for Firebase Auth to restore its session from
// IndexedDB before resolving. On cold-open of inspect.html, the page
// init runs queries before `auth.currentUser` is populated → Firestore
// rules reject as unauthenticated. This helper bridges that gap by
// resolving on the first `onAuthStateChanged` fire (or after a 3 s
// safety timeout so a permanently signed-out user doesn't hang forever).
let _authSettledPromise = null;
function _awaitAuthSettled() {
  if (_authSettledPromise) return _authSettledPromise;
  _authSettledPromise = new Promise(function (resolve) {
    if (!auth || typeof auth.onAuthStateChanged !== 'function') return resolve();
    let done = false;
    const unsub = auth.onAuthStateChanged(function (u) {
      if (done) return;
      done = true;
      try { unsub(); } catch (_) {}
      resolve(u);
    });
    // Safety net — if auth never settles (offline, blocked, etc.), don't
    // block forever. 3 s is generous; real restore is < 500 ms.
    setTimeout(function () {
      if (done) return;
      done = true;
      try { unsub(); } catch (_) {}
      resolve(null);
    }, 3000);
  });
  return _authSettledPromise;
}

// 2026-11-14 (P0 speed) — ONE token read per page, shared by every caller.
// Before: anvinest-auth.js and _refreshCurrentOrgId() each forced a token
// refresh (getIdTokenResult(true)) on every page load = two network round
// trips (~0.3-0.6 s) before any data. Now: read the cached token; force a
// refresh only when it lacks organizationId/role (the cold-WebView race the
// 2026-06-16 fix was for) or is older than 10 minutes (so role / expiry
// changes made by an admin still reach the user within 10 minutes).
// Concurrent callers on the same page share one promise.
function _anvTokenResult(user) {
  var w = (typeof window !== 'undefined') ? window : {};
  if (!user || typeof user.getIdTokenResult !== 'function') return Promise.resolve(null);
  if (w.__anvTokenP && w.__anvTokenUid === user.uid) return w.__anvTokenP;
  w.__anvTokenUid = user.uid;
  var p = (async function () {
    var MAX_AGE_MS = 10 * 60 * 1000;
    var res = null;
    try { res = await user.getIdTokenResult(false); } catch (_) { res = null; }
    var c = (res && res.claims) || {};
    var issued = res ? (Date.parse(res.issuedAtTime) || 0) : 0;
    if (!res || !c.organizationId || !c.role || (Date.now() - issued) > MAX_AGE_MS) {
      try { res = await user.getIdTokenResult(true); }
      catch (e) { if (!res) throw e; /* offline: keep the cached token */ }
    }
    return res;
  })();
  w.__anvTokenP = p;
  p.then(function (r) {
    // Never keep a result without org/role for the page's lifetime: the next
    // caller should try a fresh read (the old per-call forced behaviour).
    var cc = (r && r.claims) || {};
    if ((!cc.organizationId || !cc.role) && w.__anvTokenP === p) w.__anvTokenP = null;
  }, function () { if (w.__anvTokenP === p) w.__anvTokenP = null; });
  return p;
}
// Call after a forced getIdToken(true) elsewhere so the next read is fresh.
function _anvTokenInvalidate() {
  if (typeof window !== 'undefined') window.__anvTokenP = null;
}
if (typeof window !== 'undefined') {
  window.__anvTokenResult = _anvTokenResult;
  window.__anvTokenInvalidate = _anvTokenInvalidate;
}

// Async refresher — call once after sign-in to get the latest claim.
async function _refreshCurrentOrgId() {
  try {
    // Wait for auth restoration first — critical on cold page opens.
    await _awaitAuthSettled();
    const devOverride = _developerOrgOverride();
    if (devOverride) {
      _cachedOrgId = devOverride;
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('inspect_current_org_id', devOverride);
      }
      return devOverride;
    }
    if (auth && auth.currentUser && typeof auth.currentUser.getIdTokenResult === 'function') {
      // force-refresh (true): on a cold WebView restore the cached token can
      // briefly lack the organizationId custom claim; a non-forced read then
      // returns no org → _currentOrgId() = '' → empty-org write denied. Forcing
      // a fresh decode closes that cold-restore race for every writer that
      // relies on the primed org (inspection + defect creates). 2026-06-16.
      // P0 2026-11-14: shared + cached; still forces when the org claim is missing.
      const res = await _anvTokenResult(auth.currentUser);
      const orgId = _canonicalOrgId(res && res.claims && res.claims.organizationId);
      if (orgId) {
        _cachedOrgId = orgId;
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem('inspect_current_org_id', orgId);
        }
        return orgId;
      }
    }
  } catch (_) { /* swallow */ }
  return _currentOrgId();
}

function _today() { return new Date().toISOString().split('T')[0]; }
function _now() { return new Date().toISOString(); }
function _uid(prefix = 'id') { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
function _localGet(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function _isLocalStorageQuotaError(e) {
  return !!e && (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}
function _stringifyLocalValue(key, val, compact = false) {
  const next = compact ? _compactLocalValueForStorage(key, val) : val;
  return JSON.stringify(next);
}
function _pruneLocalCachePayload(val) {
  let clone;
  try { clone = JSON.parse(JSON.stringify(val)); }
  catch (_) { return val; }
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    ['dataUrl', 'localUrl', 'objectUrl', 'blobUrl', 'previewUrl'].forEach(function(k) {
      if (typeof node[k] === 'string' && node[k].length > 512) {
        node[k] = '';
        node.localCachePruned = true;
      }
    });
    Object.keys(node).forEach(function(k) { walk(node[k]); });
  }
  walk(clone);
  return clone;
}
function _compactLocalValueForStorage(key, val) {
  if (key === QUEUE_KEY) return _compactPendingQueue(val || []);
  if (key !== LOCAL_KEYS.INSPECTIONS || !val || Array.isArray(val) || typeof val !== 'object') return val;

  const pruned = _pruneLocalCachePayload(val);
  const rows = Object.entries(pruned).sort(function(a, b) {
    const ax = a[1] || {};
    const bx = b[1] || {};
    return String(bx.clientUpdatedAt || bx.updatedAt || bx.createdAt || '')
      .localeCompare(String(ax.clientUpdatedAt || ax.updatedAt || ax.createdAt || ''));
  });
  if (rows.length <= 12) return pruned;

  const keep = {};
  let kept = 0;
  rows.forEach(function(pair) {
    const item = pair[1] || {};
    const status = item.workflowStatus || 'draft';
    const active = status === 'draft' || status === 'submitted' || item.isFinal !== true;
    if ((active || kept < 12) && kept < 20) {
      keep[pair[0]] = item;
      kept++;
    }
  });
  return keep;
}
function _runLocalStorageQuotaCleanup(targetKey) {
  const details = {
    targetKey,
    queueBefore: 0,
    queueAfter: 0,
    removedLegacy: [],
    trimmedAudit: false,
    trimmedInspectionCache: false
  };
  try {
    const queue = _localGet(QUEUE_KEY) || [];
    details.queueBefore = queue.length;
    const compacted = _compactPendingQueue(queue);
    details.queueAfter = compacted.length;
    if (compacted.length !== queue.length) {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(compacted));
    }
  } catch (_) { /* best effort */ }

  try {
    const audits = _localGet('inspect_audit_logs') || [];
    if (Array.isArray(audits) && audits.length > 50) {
      localStorage.setItem('inspect_audit_logs', JSON.stringify(audits.slice(0, 50)));
      details.trimmedAudit = true;
    }
  } catch (_) { /* best effort */ }

  try {
    const inspections = _localGet(LOCAL_KEYS.INSPECTIONS);
    if (inspections && targetKey !== LOCAL_KEYS.INSPECTIONS) {
      const before = JSON.stringify(inspections);
      const compactedInspections = _compactLocalValueForStorage(LOCAL_KEYS.INSPECTIONS, inspections);
      const after = JSON.stringify(compactedInspections);
      if (after.length < before.length) {
        localStorage.setItem(LOCAL_KEYS.INSPECTIONS, after);
        details.trimmedInspectionCache = true;
      }
    }
  } catch (_) { /* best effort */ }

  try {
    if (targetKey === LOCAL_KEYS.INSPECTIONS || _localGet(LOCAL_KEYS.INSPECTIONS)) {
      localStorage.removeItem(LOCAL_KEYS.LEGACY_INSPECTIONS);
      details.removedLegacy.push(LOCAL_KEYS.LEGACY_INSPECTIONS);
    }
    if (targetKey === LOCAL_KEYS.UNITS || _localGet(LOCAL_KEYS.UNITS)) {
      localStorage.removeItem(LOCAL_KEYS.LEGACY_ROOMS);
      details.removedLegacy.push(LOCAL_KEYS.LEGACY_ROOMS);
    }
  } catch (_) { /* best effort */ }

  if (typeof window !== 'undefined') {
    window.__lastLocalStorageCleanup = details;
  }
  return details;
}
function _showLocalStorageQuotaToast(key, e) {
  if (typeof window === 'undefined') return;
  window.__lastLocalStorageError = {
    code: 'localStorage/quota',
    key,
    message: e && e.message ? String(e.message) : 'localStorage quota exceeded',
    at: _now(),
    cleanup: window.__lastLocalStorageCleanup || null
  };
  const now = Date.now();
  if (now - _lastLocalStorageQuotaToastAt < LOCAL_STORAGE_QUOTA_TOAST_COOLDOWN_MS) return;
  _lastLocalStorageQuotaToastAt = now;
  if (window.showToast) {
    window.showToast('พื้นที่จัดเก็บในเครื่องใกล้เต็ม — ระบบบีบ cache แล้ว กด Retry sync หรือเปิด Safari/Chrome ถ้ายังค้าง', 'default');
  }
}
function _localSet(key, val) {
  const firstVal = key === QUEUE_KEY ? _compactPendingQueue(val || []) : val;
  try {
    localStorage.setItem(key, _stringifyLocalValue(key, firstVal));
    return true;
  } catch (e) {
    console.error('localStorage write failed:', key, e);
    if (_isLocalStorageQuotaError(e)) {
      _runLocalStorageQuotaCleanup(key);
      try {
        localStorage.setItem(key, _stringifyLocalValue(key, firstVal, true));
        if (typeof window !== 'undefined') window.__lastLocalStorageError = null;
        return true;
      } catch (retryError) {
        console.error('localStorage retry after cleanup failed:', key, retryError);
        _showLocalStorageQuotaToast(key, retryError);
        return false;
      }
    }
    if (typeof window !== 'undefined') {
      window.__lastLocalStorageError = {
        code: 'localStorage/error',
        key,
        message: e && e.message ? String(e.message) : String(e),
        at: _now()
      };
    }
    return false;
  }
}
