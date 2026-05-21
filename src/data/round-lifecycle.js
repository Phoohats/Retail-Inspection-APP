// ============================================================
//  Round Lifecycle — Phase 1 (2026-05-20)
//  Re-inspection rounds + carry-forward orchestration.
//
//  Browser globals; loaded AFTER firestore-defects.js and
//  firestore-inspections.js (depends on getInspectionHistory,
//  getDefects, saveInspection, updateUnitStatus, createInspectionId,
//  carryForwardOpenDefects, _buildCarriedItems, createDefectFromItem).
//
//  Public API:
//    canStartNextRound(unit, latestInspection, defects)
//      → { allowed, reason?, mode?, nextRound?, ...stats }
//    canSignFinal(defects)
//      → { allowed, blockingDefects }
//    getRoundSummary(inspection, defects)
//      → { round, isFinal, totalItems, passCount, failCount,
//          openDefectCount, criticalOpenCount }
//    roundLabel(round, isFinal)  → "Round N" | "Final"
//    startNextRound(unitId, opts?)
//      opts.forceNotPass — force-close prev round as "Not Pass" if not yet signed
//      → { newInspection, carriedDefects }
//
//  Update 2026-05-20 (ADR-001): canStartNextRound now returns
//  { allowed:true, mode:'force_not_pass' } when latest round is draft
//  but has incomplete work (pending or fail items). startNextRound
//  accepts opts.forceNotPass to close the prev round atomically with
//  sign.mode='not_pass_force' before carrying forward.
// ============================================================

function roundLabel(round, isFinal) {
  if (isFinal) return 'Final';
  const n = Number(round) > 0 ? Number(round) : 1;
  return 'Round ' + n;
}

function canStartNextRound(unit, latestInspection, defects) {
  if (!latestInspection) {
    return { allowed: false, reason: 'no_inspection' };
  }
  if (latestInspection.isFinal === true) {
    return { allowed: false, reason: 'already_final' };
  }
  const nextRound = (Number(latestInspection.round) || 1) + 1;

  if (latestInspection.workflowStatus === 'signed') {
    // Normal flow: must have at least one non-terminal defect to carry.
    // Phase 2: use isTerminal() so 7-state + legacy 5-state both work.
    const open = (defects || []).filter(d => {
      if (!d) return false;
      if (typeof isTerminal === 'function') return !isTerminal(d.status);
      return d.status !== 'verified' && d.status !== 'waived';
    });
    if (open.length === 0) {
      return { allowed: false, reason: 'no_open_defects' };
    }
    return { allowed: true, mode: 'normal', nextRound };
  }

  // Force-not-pass flow: round still draft/submitted. Allow as long as
  // there is work that would carry forward (any fail or pending item).
  const items = latestInspection.items || [];
  const passCount    = items.filter(i => (i.result || i.status) === 'pass').length;
  const failCount    = items.filter(i => (i.result || i.status) === 'fail').length;
  const naCount      = items.filter(i => (i.result || i.status) === 'na').length;
  const pendingCount = items.filter(i => {
    const r = i.result || i.status || 'pending';
    return r !== 'pass' && r !== 'fail' && r !== 'na';
  }).length;

  if (failCount === 0 && pendingCount === 0) {
    // Every item already pass/na — Round 1 is effectively complete.
    // Inspector should submit + sign R1 normally, not force-not-pass.
    return { allowed: false, reason: 'all_items_pass' };
  }

  return {
    allowed: true,
    mode: 'force_not_pass',
    nextRound,
    totalCount: items.length,
    passCount,
    failCount,
    naCount,
    pendingCount
  };
}

function canSignFinal(defects) {
  const blocking = (defects || []).filter(d => {
    if (!d) return false;
    if (d.severity !== 'critical' && d.severity !== 'major') return false;
    // Phase 2: blocking = still-open (non-terminal). Uses isTerminal()
    // so the legacy 5-state shim + new accepted_with_condition both
    // count as "resolved" correctly.
    if (typeof isTerminal === 'function') return !isTerminal(d.status);
    return d.status !== 'verified' && d.status !== 'waived';
  });
  return { allowed: blocking.length === 0, blockingDefects: blocking };
}

function getRoundSummary(inspection, defects) {
  const items = (inspection && inspection.items) || [];
  const passCount = items.filter(i => (i.result || i.status) === 'pass').length;
  const failCount = items.filter(i => (i.result || i.status) === 'fail').length;
  const openDefects = (defects || []).filter(d => {
    if (!d) return false;
    if (typeof isTerminal === 'function') return !isTerminal(d.status);
    return d.status !== 'verified' && d.status !== 'waived';
  });
  const criticalOpen = openDefects.filter(d => d.severity === 'critical');
  return {
    round: Number((inspection && inspection.round) || 1),
    status: inspection && inspection.workflowStatus,
    isFinal: Boolean(inspection && inspection.isFinal),
    totalItems: items.length,
    passCount,
    failCount,
    openDefectCount: openDefects.length,
    criticalOpenCount: criticalOpen.length
  };
}

// Internal: close the prev round as "Not Pass" atomically — mutate
// pending items to fail+minor, save as signed/fail, create defect docs
// for every fail item. Used by startNextRound when opts.forceNotPass.
async function _forceCloseRoundAsNotPass(prev) {
  const mutatedItems = (prev.items || []).map(it => {
    const r = it.result || it.status || 'pending';
    if (r === 'pass' || r === 'fail' || r === 'na') return it;
    // pending → fail with minor severity, default note
    return Object.assign({}, it, {
      result: 'fail',
      status: 'fail',
      severity: 'minor',
      note: it.note || 'ยังไม่ตรวจ — ปิดรอบเป็น Not Pass'
    });
  });

  const uid = (typeof _currentUid === 'function') ? _currentUid() : '';
  const nowIso = (typeof _serverOrIso === 'function') ? _serverOrIso() : new Date().toISOString();

  const signedR1 = await saveInspection(Object.assign({}, prev, {
    items: mutatedItems,
    workflowStatus: 'signed',
    overallResult: 'fail',
    overallStatus: 'fail',
    overallResultSource: 'not_pass_force',
    sign: Object.assign({}, prev.sign || {}, {
      mode: 'not_pass_force',
      signedAt: nowIso,
      signedByUid: uid
    }),
    signedByStaff: true,
    lockedAt: nowIso,
    lockedBy: uid
  }), { strict: true, timeoutMs: 30000 });

  // Create defect docs for every fail item — idempotent thanks to
  // deterministic id `defect_<inspId>_<itemId>_r<N>`.
  const defects = [];
  for (let i = 0; i < mutatedItems.length; i++) {
    const item = mutatedItems[i];
    if ((item.result || item.status) === 'fail') {
      const d = await createDefectFromItem(signedR1, item);
      if (d) defects.push(d);
    }
  }
  return { signedInspection: signedR1, defects };
}

async function startNextRound(unitId, opts) {
  opts = opts || {};
  const forceNotPass = Boolean(opts.forceNotPass);

  // 1. Load history
  const history = await getInspectionHistory(unitId);
  let prev = history[0];
  if (!prev) throw new Error('startNextRound: no previous inspection for unit ' + unitId);
  if (prev.isFinal === true) {
    const err = new Error('startNextRound blocked: already_final');
    err.reason = 'already_final';
    throw err;
  }

  let prevDefects;

  if (prev.workflowStatus === 'signed') {
    // Normal: round already signed. Read defects.
    prevDefects = await getDefects({ inspectionId: prev.id });
    if (!forceNotPass) {
      // Validate gate
      const gate = canStartNextRound({ id: unitId }, prev, prevDefects);
      if (!gate.allowed) {
        const err = new Error('startNextRound blocked: ' + gate.reason);
        err.reason = gate.reason;
        throw err;
      }
    }
  } else {
    // Round still draft/submitted. Force-not-pass only.
    if (!forceNotPass) {
      const err = new Error('startNextRound blocked: no_signed_inspection');
      err.reason = 'no_signed_inspection';
      throw err;
    }
    const closed = await _forceCloseRoundAsNotPass(prev);
    prev = closed.signedInspection;
    prevDefects = closed.defects;
  }

  // 2. Allocate new inspection id, build carried items
  const newInspId = createInspectionId();
  const newRound = (Number(prev.round) || 1) + 1;
  const carriedItems = _buildCarriedItems(prev, prevDefects, newInspId, newRound);

  // 3. Write new inspection draft (strict — cloud must ack)
  const newInspection = await saveInspection({
    id: newInspId,
    unitId,
    projectId: prev.projectId,
    templateId: prev.templateId,
    templateVersionId: prev.templateVersionId,
    round: newRound,
    inspectionType: 'follow_up',
    workflowStatus: 'draft',
    isFinal: false,
    items: carriedItems,
    inspectedBy: prev.inspectedBy || '',
    inspectedByUid: prev.inspectedByUid || '',
    inspectedAt: ''
  }, { strict: true, timeoutMs: 30000 });

  // 4. Carry forward defect docs (creates new deterministic ids that
  //    match what _buildCarriedItems already wrote into linkedDefectId).
  const carriedDefects = await carryForwardOpenDefects(prev.id, newInspId, newRound, prevDefects);

  // 5. Bump unit pointer to the new round
  await updateUnitStatus(unitId, 'in_progress', {
    currentRound: newRound,
    latestInspectionId: newInspId
  }, { strict: true });

  return { newInspection, carriedDefects };
}

// Expose to browser globals so HTML pages can call these directly
// (matches the pattern used by firestore.js and friends).
if (typeof window !== 'undefined') {
  window.roundLabel         = roundLabel;
  window.canStartNextRound  = canStartNextRound;
  window.canSignFinal       = canSignFinal;
  window.getRoundSummary    = getRoundSummary;
  window.startNextRound     = startNextRound;
}
