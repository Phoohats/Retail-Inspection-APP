// Phase 2 — Defect Lifecycle 7-state
// Functional checks for src/data/defect-lifecycle.js. Loads in a vm
// sandbox (USE_FIREBASE=false → localStorage path) and exercises both
// the pure helpers and the transitionDefect orchestration.
//
// Run: node tests/defect-lifecycle-checks.js

'use strict';

const assert = require('assert');
const fs     = require('fs');
const path   = require('path');
const vm     = require('vm');

const root = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
function check(label, condition, detail) {
  if (condition) { console.log('PASS:', label); pass++; }
  else           { console.error('FAIL:', label, detail != null ? '— ' + detail : ''); fail++; }
}

function createLocalStorage() {
  const store = new Map();
  return {
    getItem(k)    { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear()       { store.clear(); }
  };
}

function loadCtx() {
  const context = {
    console,
    window: {},
    localStorage: createLocalStorage(),
    USE_FIREBASE: false,
    db: null,
    auth: null,
    firebase: null,
    setTimeout,
    clearTimeout
  };
  vm.createContext(context);
  [
    'firestore.js',
    'firestore-units.js',
    'firestore-defects.js',
    'firestore-inspections.js',
    'firestore-finals.js',
    'round-lifecycle.js',
    'defect-lifecycle.js'
  ].forEach(function (mod) {
    vm.runInContext(
      fs.readFileSync(path.join(root, 'src/data', mod), 'utf8'),
      context,
      { filename: 'src/data/' + mod }
    );
  });
  return context;
}

(async function run() {
  // ── Phase 2.1: Read-side shim ─────────────────────────────────────
  {
    const ctx = loadCtx();
    check('2.1 normalizeStatus(open) === open',
      ctx.normalizeStatus('open') === 'open');
    check('2.1 normalizeStatus(in_fix) === in_progress',
      ctx.normalizeStatus('in_fix') === 'in_progress');
    check('2.1 normalizeStatus(fixed) === fixed_pending_recheck',
      ctx.normalizeStatus('fixed') === 'fixed_pending_recheck');
    check('2.1 normalizeStatus(verified) === closed',
      ctx.normalizeStatus('verified') === 'closed');
    check('2.1 normalizeStatus(waived) === closed',
      ctx.normalizeStatus('waived') === 'closed');
    check('2.1 normalizeStatus(assigned) passes through 7-state value',
      ctx.normalizeStatus('assigned') === 'assigned');
    check('2.1 normalizeStatus(undefined) === open (default)',
      ctx.normalizeStatus(undefined) === 'open');
    check('2.1 normalizeStatus(garbage) === open (defensive)',
      ctx.normalizeStatus('garbage_value') === 'open');
  }

  // ── Phase 2.2: Terminal predicate ─────────────────────────────────
  {
    const ctx = loadCtx();
    check('2.2 isTerminal(verified) === true (legacy → closed)',
      ctx.isTerminal('verified') === true);
    check('2.2 isTerminal(waived) === true (legacy → closed)',
      ctx.isTerminal('waived') === true);
    check('2.2 isTerminal(closed) === true',
      ctx.isTerminal('closed') === true);
    check('2.2 isTerminal(accepted_with_condition) === true',
      ctx.isTerminal('accepted_with_condition') === true);
    check('2.2 isTerminal(open) === false',
      ctx.isTerminal('open') === false);
    check('2.2 isTerminal(fixed_pending_recheck) === false',
      ctx.isTerminal('fixed_pending_recheck') === false);
  }

  // ── Phase 2.3: Allowed transitions ────────────────────────────────
  {
    const ctx = loadCtx();
    check('2.3 open → assigned allowed',
      ctx.canTransition('open', 'assigned') === true);
    check('2.3 assigned → in_progress allowed',
      ctx.canTransition('assigned', 'in_progress') === true);
    check('2.3 in_progress → fixed_pending_recheck allowed',
      ctx.canTransition('in_progress', 'fixed_pending_recheck') === true);
    check('2.3 fixed_pending_recheck → closed allowed',
      ctx.canTransition('fixed_pending_recheck', 'closed') === true);
    check('2.3 fixed_pending_recheck → rejected allowed',
      ctx.canTransition('fixed_pending_recheck', 'rejected') === true);
    check('2.3 fixed_pending_recheck → accepted_with_condition allowed',
      ctx.canTransition('fixed_pending_recheck', 'accepted_with_condition') === true);
    check('2.3 rejected → assigned allowed (preserve contractor)',
      ctx.canTransition('rejected', 'assigned') === true);
    check('2.3 closed → open blocked (terminal)',
      ctx.canTransition('closed', 'open') === false);
    check('2.3 accepted_with_condition → open blocked (terminal)',
      ctx.canTransition('accepted_with_condition', 'open') === false);
    check('2.3 open → closed blocked (must go through workflow)',
      ctx.canTransition('open', 'closed') === false);
    check('2.3 in_progress → closed blocked (must go through pending_recheck)',
      ctx.canTransition('in_progress', 'closed') === false);
    check('2.3 in_fix (legacy) → fixed_pending_recheck allowed (shim)',
      ctx.canTransition('in_fix', 'fixed_pending_recheck') === true);
  }

  // ── Phase 2.4: transitionDefect orchestration ─────────────────────
  {
    const ctx = loadCtx();
    // Seed a defect
    const defectId = 'defect_test_i1_r1';
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      [defectId]: {
        id: defectId, status: 'open', severity: 'minor',
        unitId: 'u1', projectId: 'p1', inspectionId: 'insp1',
        itemId: 'i1', round: 1,
        statusHistory: []
      }
    }));

    const updated = await ctx.transitionDefect(defectId, 'assigned',
      { reason: 'mocked assign by manager' });
    check('2.4 open → assigned writes statusHistory entry',
      Array.isArray(updated.statusHistory) && updated.statusHistory.length === 1,
      JSON.stringify(updated.statusHistory));
    check('2.4 statusHistory entry has changedBy + changedAt',
      updated.statusHistory[0].changedBy != null && updated.statusHistory[0].changedAt != null);
    check('2.4 priorStatus captured on transition',
      updated.priorStatus === 'open', 'got ' + updated.priorStatus);
  }
  {
    const ctx = loadCtx();
    const defectId = 'defect_test_x1_r1';
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      [defectId]: { id: defectId, status: 'fixed_pending_recheck',
        severity: 'minor', unitId: 'u1', projectId: 'p1',
        inspectionId: 'i1', itemId: 'x1', round: 1, statusHistory: [] }
    }));
    let caught = null;
    try { await ctx.transitionDefect(defectId, 'accepted_with_condition'); }
    catch (e) { caught = e; }
    check('2.4 accepted_with_condition no reason → reason_required',
      caught && caught.reason === 'reason_required', caught && caught.reason);

    caught = null;
    try { await ctx.transitionDefect(defectId, 'accepted_with_condition',
      { reason: 'short' }); }
    catch (e) { caught = e; }
    check('2.4 accepted_with_condition 5-char reason → reason_too_short',
      caught && caught.reason === 'reason_too_short', caught && caught.reason);

    const ok = await ctx.transitionDefect(defectId, 'accepted_with_condition',
      { reason: 'agreed minor cosmetic accepted by owner' });
    check('2.4 accepted_with_condition ≥10-char reason succeeds',
      ok && ok.status === 'accepted_with_condition');
  }
  {
    const ctx = loadCtx();
    const defectId = 'defect_test_r1_r1';
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      [defectId]: { id: defectId, status: 'fixed_pending_recheck',
        severity: 'major', unitId: 'u1', projectId: 'p1',
        inspectionId: 'i1', itemId: 'r1', round: 1, statusHistory: [] }
    }));
    let caught = null;
    try { await ctx.transitionDefect(defectId, 'rejected'); }
    catch (e) { caught = e; }
    check('2.4 rejected no reason → reason_required',
      caught && caught.reason === 'reason_required');

    caught = null;
    try { await ctx.transitionDefect(defectId, 'rejected', { reason: 'bad' }); }
    catch (e) { caught = e; }
    check('2.4 rejected 3-char reason → reason_too_short',
      caught && caught.reason === 'reason_too_short');

    const ok = await ctx.transitionDefect(defectId, 'rejected',
      { reason: 'paint not matching' });
    check('2.4 rejected ≥5-char reason succeeds',
      ok && ok.status === 'rejected');
  }
  {
    const ctx = loadCtx();
    const defectId = 'defect_inv_r1';
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      [defectId]: { id: defectId, status: 'closed',
        severity: 'minor', unitId: 'u1', projectId: 'p1',
        inspectionId: 'i1', itemId: 'inv', round: 1, statusHistory: [] }
    }));
    let caught = null;
    try { await ctx.transitionDefect(defectId, 'open'); }
    catch (e) { caught = e; }
    check('2.4 invalid transition (closed → open) → invalid_transition',
      caught && caught.reason === 'invalid_transition', caught && caught.reason);
  }

  // ── Phase 2.5: Carry-forward parity (regression with Phase 1) ─────
  // Phase 1's carry-forward continues to filter terminal defects correctly
  // under the new isTerminal() — covering legacy + new states.
  {
    const ctx = loadCtx();
    const unitId = 'u-cf';
    ctx.localStorage.setItem('inspect_units_v31', JSON.stringify({
      [unitId]: { id: unitId, projectId: 'p1', projectName: 'P1',
        unitNumber: '1', currentRound: 1, latestInspectionId: 'insp-cf',
        status: 'in_progress' }
    }));
    await ctx.saveInspection({
      id: 'insp-cf', unitId, projectId: 'p1',
      templateId: 't', templateVersionId: 'tv',
      round: 1, inspectionType: 'initial',
      workflowStatus: 'signed', isFinal: false,
      items: [
        { id: 'a', category: 'c', name: 'A', result: 'fail', severity: 'minor', photos: [] },
        { id: 'b', category: 'c', name: 'B', result: 'fail', severity: 'minor', photos: [] },
        { id: 'c', category: 'c', name: 'C', result: 'fail', severity: 'minor', photos: [] },
        { id: 'd', category: 'c', name: 'D', result: 'fail', severity: 'minor', photos: [] },
        { id: 'e', category: 'c', name: 'E', result: 'fail', severity: 'minor', photos: [] }
      ],
      inspectedBy: 't', inspectedByUid: 'u', inspectedAt: '2026-05-21'
    });
    // Mix of legacy + new terminal/non-terminal states
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      'defect_insp-cf_a_r1': { id: 'defect_insp-cf_a_r1', itemId: 'a',
        status: 'verified', /* legacy → closed → terminal */
        severity: 'minor', unitId, projectId: 'p1', inspectionId: 'insp-cf', round: 1 },
      'defect_insp-cf_b_r1': { id: 'defect_insp-cf_b_r1', itemId: 'b',
        status: 'waived', /* legacy → closed → terminal */
        severity: 'minor', unitId, projectId: 'p1', inspectionId: 'insp-cf', round: 1 },
      'defect_insp-cf_c_r1': { id: 'defect_insp-cf_c_r1', itemId: 'c',
        status: 'in_fix', /* legacy → in_progress → not terminal */
        severity: 'minor', unitId, projectId: 'p1', inspectionId: 'insp-cf', round: 1 },
      'defect_insp-cf_d_r1': { id: 'defect_insp-cf_d_r1', itemId: 'd',
        status: 'fixed', /* legacy → pending_recheck → not terminal */
        severity: 'minor', unitId, projectId: 'p1', inspectionId: 'insp-cf', round: 1 },
      'defect_insp-cf_e_r1': { id: 'defect_insp-cf_e_r1', itemId: 'e',
        status: 'accepted_with_condition', /* new terminal */
        severity: 'minor', unitId, projectId: 'p1', inspectionId: 'insp-cf', round: 1 }
    }));
    const result = await ctx.startNextRound(unitId);
    check('2.5 carry-forward filters legacy verified + waived (terminal)',
      result.carriedDefects.filter(d => d.itemId === 'a' || d.itemId === 'b').length === 0);
    check('2.5 carry-forward keeps legacy in_fix → in_progress (not terminal)',
      result.carriedDefects.some(d => d.itemId === 'c'));
    check('2.5 carry-forward keeps legacy fixed → pending_recheck (not terminal)',
      result.carriedDefects.some(d => d.itemId === 'd'));
    check('2.5 carry-forward filters new accepted_with_condition (terminal)',
      result.carriedDefects.filter(d => d.itemId === 'e').length === 0);
    check('2.5 total carry count = 2 (c, d) out of 5 source defects',
      result.carriedDefects.length === 2,
      'got ' + result.carriedDefects.length + ': ' + result.carriedDefects.map(d => d.itemId).join(','));
  }

  // ── Phase 2.6: canSignFinal parity (regression) ───────────────────
  {
    const ctx = loadCtx();
    // legacy in_fix critical → should block
    const r1 = ctx.canSignFinal([{ severity: 'critical', status: 'in_fix' }]);
    check('2.6 canSignFinal blocks on critical in_fix (legacy → in_progress)',
      r1.allowed === false);

    // All critical+major terminal (mix of legacy + new)
    const r2 = ctx.canSignFinal([
      { severity: 'critical', status: 'verified' },           // legacy → closed
      { severity: 'major', status: 'accepted_with_condition' } // new terminal
    ]);
    check('2.6 canSignFinal allows when critical+major all terminal',
      r2.allowed === true);
  }

  // ── Phase 2.7: statusLabel + statusBadgeColor ─────────────────────
  {
    const ctx = loadCtx();
    const allStates = ['open', 'assigned', 'in_progress', 'fixed_pending_recheck',
                       'closed', 'rejected', 'accepted_with_condition'];
    const labels = allStates.map(s => ctx.statusLabel(s));
    check('2.7 all 7 states have non-empty Thai label',
      labels.every(l => l && l.length > 0 && /[฀-๿]/.test(l)),
      labels.join(', '));
    check('2.7 legacy in_fix renders as กำลังแก้ไข (via shim)',
      ctx.statusLabel('in_fix') === 'กำลังแก้ไข');
    const colors = allStates.map(s => ctx.statusBadgeColor(s));
    const uniqueColors = new Set(colors.map(c => c.bg + '|' + c.fg));
    check('2.7 all 7 states have unique badge color pair',
      uniqueColors.size === 7, 'got ' + uniqueColors.size + ' unique');
  }

  // ── Summary ───────────────────────────────────────────────────────
  console.log('\n' + (pass + fail) + ' checks — ' + pass + ' passed, ' + fail + ' failed');
  if (fail > 0) process.exit(1);
})();
