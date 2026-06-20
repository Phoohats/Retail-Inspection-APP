// ============================================================
//  Finals — submitInspection / signOffInspection / overrideInspectionResult / unlockInspection (Cloud Function migration target)
//  Extracted from src/data/firestore.js on 2026-05-19 as part of
//  Phase 2 module split. All globals (constants, helpers, normalizers,
//  COLLECTIONS, LOCAL_KEYS, db, _queueWithTimeout, _now, _uid,
//  _localGet/_localSet, _currentUid, _serverOrIso, _appendAuditLog,
//  _normalizeInspection/_normalizeUnit, USE_FIREBASE, etc.) are
//  defined in firestore.js — load AFTER firestore.js.
// ============================================================


// _genReportToken — high-entropy capability token used as the {inspectionId}
// segment of the PUBLIC report path (reports/{org}/{token}/report-rN.pdf), so a
// public report URL cannot be guessed/enumerated from the deterministic inspection
// id (insp_<unit>_r<N>). Generated once at submit and reused thereafter so an
// already-printed QR stays valid. Falls back where WebCrypto is unavailable.
function _genReportToken() {
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      var a = crypto.getRandomValues(new Uint8Array(16));
      return Array.from(a).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }
  } catch (_) {}
  return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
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
      const mutableMetaFields = ['inspectionType', 'handoverStage', 'inspectedBy', 'inspectedByUid', 'appointmentAt', 'inspectedAt', 'electricStart', 'waterStart', 'notes', 'ownerName', 'repairAssignee'];
      mutableMetaFields.forEach(function(field) {
        if (Object.prototype.hasOwnProperty.call(opts.inspectionOverride, field)) cloudCopy[field] = opts.inspectionOverride[field];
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
    publicViewer: true,
    publicViewerEnabledAt: inspection.publicViewerEnabledAt || _serverOrIso(),
    // Capability token for the PUBLIC report path (P2 #2, 2026-06-20). Set once at
    // submit; reused on sign-off + every report round so an existing QR stays valid.
    reportToken: inspection.reportToken || _genReportToken(),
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
