// ============================================================
//  Round Lifecycle — Phase 1 (2026-05-20)
//  Re-inspection rounds + carry-forward orchestration.
//
//  Browser globals; loaded AFTER firestore-defects.js and
//  firestore-inspections.js (depends on getInspectionHistory,
//  getDefects, saveInspection, updateUnitStatus, createInspectionId,
//  carryForwardOpenDefects, _buildCarriedItems).
//
//  Public API:
//    canStartNextRound(unit, latestInspection, defects)
//      → { allowed, reason?, nextRound? }
//    canSignFinal(defects)
//      → { allowed, blockingDefects }
//    getRoundSummary(inspection, defects)
//      → { round, isFinal, totalItems, passCount, failCount,
//          openDefectCount, criticalOpenCount }
//    roundLabel(round, isFinal)  → "Round N" | "Final"
//    startNextRound(unitId)
//      → { newInspection, carriedDefects }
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
  if (latestInspection.workflowStatus !== 'signed') {
    return { allowed: false, reason: 'no_signed_inspection' };
  }
  const open = (defects || []).filter(d =>
    d && d.status !== 'verified' && d.status !== 'waived'
  );
  if (open.length === 0) {
    return { allowed: false, reason: 'no_open_defects' };
  }
  const nextRound = (Number(latestInspection.round) || 1) + 1;
  return { allowed: true, nextRound };
}

function canSignFinal(defects) {
  const blocking = (defects || []).filter(d => {
    if (!d) return false;
    if (d.severity !== 'critical' && d.severity !== 'major') return false;
    return d.status !== 'verified' && d.status !== 'waived';
  });
  return { allowed: blocking.length === 0, blockingDefects: blocking };
}

function getRoundSummary(inspection, defects) {
  const items = (inspection && inspection.items) || [];
  const passCount = items.filter(i => (i.result || i.status) === 'pass').length;
  const failCount = items.filter(i => (i.result || i.status) === 'fail').length;
  const openDefects = (defects || []).filter(d =>
    d && d.status !== 'verified' && d.status !== 'waived'
  );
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

async function startNextRound(unitId) {
  // 1. Load history + current defects
  const history = await getInspectionHistory(unitId);
  const prev = history[0];
  if (!prev) throw new Error('startNextRound: no previous inspection for unit ' + unitId);

  const prevDefects = await getDefects({ inspectionId: prev.id });

  // 2. Guard
  const gate = canStartNextRound({ id: unitId }, prev, prevDefects);
  if (!gate.allowed) {
    const err = new Error('startNextRound blocked: ' + gate.reason);
    err.reason = gate.reason;
    throw err;
  }

  // 3. Allocate new inspection id, build carried items
  const newInspId = createInspectionId();
  const newRound = gate.nextRound;
  const carriedItems = _buildCarriedItems(prev, prevDefects, newInspId, newRound);

  // 4. Write new inspection draft (strict — cloud must ack)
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

  // 5. Carry forward defect docs (creates new deterministic ids that
  //    match what _buildCarriedItems already wrote into linkedDefectId).
  const carriedDefects = await carryForwardOpenDefects(prev.id, newInspId, newRound, prevDefects);

  // 6. Bump unit pointer to the new round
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
