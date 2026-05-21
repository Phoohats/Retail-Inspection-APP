// Phase 1 — Re-inspection Core
// Round lifecycle functional checks. Loads src/data modules in a vm context
// (USE_FIREBASE=false → localStorage path), then exercises the public
// surface of round-lifecycle.js end-to-end.
//
// Run: node tests/round-lifecycle-checks.js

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
    getItem(k)     { return store.has(k) ? store.get(k) : null; },
    setItem(k, v)  { store.set(k, String(v)); },
    removeItem(k)  { store.delete(k); },
    clear()        { store.clear(); }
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
    'round-lifecycle.js'
  ].forEach(function (mod) {
    vm.runInContext(
      fs.readFileSync(path.join(root, 'src/data', mod), 'utf8'),
      context,
      { filename: 'src/data/' + mod }
    );
  });
  return context;
}

// ─── Fixture helpers ─────────────────────────────────────────────────
function item(id, result, severity) {
  return {
    id, category: 'cat', name: 'item ' + id,
    result: result || 'pending',
    severity: severity || null,
    note: '', photos: []
  };
}
function defect(id, itemId, inspId, severity, status) {
  return {
    id, inspectionId: inspId, itemId,
    unitId: 'u1', projectId: 'p1',
    severity: severity || 'minor',
    status: status || 'open',
    round: 1,
    description: 'desc-' + id, fixNotes: '',
    photos: [{ url: 'p1.jpg' }]
  };
}

async function buildR1Scenario(ctx, defectSpecs) {
  // defectSpecs: [{ itemId, severity, status }, ...]
  const api = ctx;
  const unitId = 'u1';
  await api.saveInspection({
    id: 'unit-stub'
  }).catch(() => {});  // ignore
  // Persist a unit first
  api.localStorage.setItem(
    'inspect_units_v31',
    JSON.stringify({ [unitId]: {
      id: unitId, projectId: 'p1', projectName: 'P1',
      unitNumber: '101', currentRound: 1, latestInspectionId: 'insp-r1',
      status: 'in_progress'
    }})
  );

  const items = defectSpecs.map(s => item(s.itemId, 'fail', s.severity));
  // Also add a passing item to verify it is NOT carried
  items.push(item('pass-1', 'pass'));

  await api.saveInspection({
    id: 'insp-r1',
    unitId, projectId: 'p1',
    templateId: 't1', templateVersionId: 'tv1',
    round: 1, inspectionType: 'initial',
    workflowStatus: 'signed', isFinal: false,
    items,
    inspectedBy: 'tester', inspectedByUid: 'u-test', inspectedAt: '2026-05-20'
  });

  // Persist defects directly into the local store
  const defects = {};
  defectSpecs.forEach((s, i) => {
    const id = 'defect_insp-r1_' + s.itemId + '_r1';
    defects[id] = defect(id, s.itemId, 'insp-r1', s.severity, s.status);
  });
  api.localStorage.setItem('inspect_defects_v31', JSON.stringify(defects));

  return { unitId, inspectionId: 'insp-r1' };
}

// ─── Run all phases ──────────────────────────────────────────────────
(async function run() {
  // ── Phase 1.1: Carry-forward correctness ──────────────────────────
  {
    const ctx = loadCtx();
    const { unitId } = await buildR1Scenario(ctx, [
      { itemId: 'i1', severity: 'critical', status: 'open' },
      { itemId: 'i2', severity: 'critical', status: 'open' },
      { itemId: 'i3', severity: 'critical', status: 'open' }
    ]);
    const result = await ctx.startNextRound(unitId);
    check('1.1 R1+3 open critical → R2 carried 3 items',
      result.newInspection && result.newInspection.items.length === 3 && result.carriedDefects.length === 3,
      'got items=' + (result.newInspection && result.newInspection.items.length) + ' defects=' + result.carriedDefects.length);
    check('1.1 R2 round number = 2', result.newInspection.round === 2);
    check('1.1 R2 inspectionType = follow_up', result.newInspection.inspectionType === 'follow_up');
    check('1.1 R2 workflowStatus = draft', result.newInspection.workflowStatus === 'draft');
    check('1.1 R2 isFinal = false', result.newInspection.isFinal === false);
  }

  {
    const ctx = loadCtx();
    const { unitId } = await buildR1Scenario(ctx, [
      { itemId: 'i1', severity: 'critical', status: 'verified' },
      { itemId: 'i2', severity: 'critical', status: 'verified' },
      { itemId: 'i3', severity: 'critical', status: 'open' }
    ]);
    const result = await ctx.startNextRound(unitId);
    check('1.1 2 verified + 1 open → only 1 carried',
      result.carriedDefects.length === 1 && result.newInspection.items.length === 1);
  }

  {
    const ctx = loadCtx();
    const { unitId } = await buildR1Scenario(ctx, [
      { itemId: 'i1', severity: 'major', status: 'waived' },
      { itemId: 'i2', severity: 'critical', status: 'open' },
      { itemId: 'i3', severity: 'major', status: 'open' }
    ]);
    const result = await ctx.startNextRound(unitId);
    check('1.1 1 waived + 2 open → 2 carried (waived NOT carried)',
      result.carriedDefects.length === 2 && result.newInspection.items.length === 2);
  }

  {
    const ctx = loadCtx();
    const { unitId } = await buildR1Scenario(ctx, [
      { itemId: 'i1', severity: 'critical', status: 'open' }
    ]);
    const result = await ctx.startNextRound(unitId);
    const d = result.carriedDefects[0];
    const newInspId = result.newInspection.id;
    check('1.1 carried defect id matches deterministic format',
      d.id === 'defect_' + newInspId + '_i1_r2',
      'got ' + d.id);
    check('1.1 carried defect previousDefectId points to R1 defect',
      d.previousDefectId === 'defect_insp-r1_i1_r1', 'got ' + d.previousDefectId);
    check('1.1 carried defect photos = []',
      Array.isArray(d.photos) && d.photos.length === 0);
    check('1.1 carried defect inherits severity',
      d.severity === 'critical');

    const it = result.newInspection.items[0];
    check('1.1 items[].lockedFromPreviousRound === true',
      it.lockedFromPreviousRound === true);
    check('1.1 items[].linkedDefectId points to new R2 defect',
      it.linkedDefectId === d.id, 'item.linkedDefectId=' + it.linkedDefectId);
  }

  // ── Phase 1.2: Guards (canStartNextRound) ─────────────────────────
  {
    const ctx = loadCtx();
    // ADR-001 (2026-05-20): unsigned round + has work → force_not_pass allowed
    const draftInsp = {
      id: 'i', workflowStatus: 'draft', isFinal: false, round: 1,
      items: [
        { id: 'i1', result: 'pending' },
        { id: 'i2', result: 'fail', severity: 'minor' }
      ]
    };
    const r = ctx.canStartNextRound({ id: 'u1' }, draftInsp, []);
    check('1.2 unsigned + has pending/fail → mode=force_not_pass',
      r.allowed === true && r.mode === 'force_not_pass' && r.nextRound === 2,
      JSON.stringify(r));
  }
  {
    const ctx = loadCtx();
    // Unsigned + all items pass → not allowed (inspector should submit normally)
    const draftInsp = {
      id: 'i', workflowStatus: 'draft', isFinal: false, round: 1,
      items: [{ id: 'i1', result: 'pass' }, { id: 'i2', result: 'na' }]
    };
    const r = ctx.canStartNextRound({ id: 'u1' }, draftInsp, []);
    check('1.2 unsigned + all pass/na → blocked (all_items_pass)',
      r.allowed === false && r.reason === 'all_items_pass',
      JSON.stringify(r));
  }
  {
    const ctx = loadCtx();
    const signed = { id: 'i', workflowStatus: 'signed', isFinal: false, round: 1 };
    const all = [
      { id: 'd1', status: 'verified' }, { id: 'd2', status: 'waived' }
    ];
    const r = ctx.canStartNextRound({ id: 'u1' }, signed, all);
    check('1.2 all verified/waived → no_open_defects',
      r.allowed === false && r.reason === 'no_open_defects', JSON.stringify(r));
  }
  {
    const ctx = loadCtx();
    const finalInsp = { id: 'i', workflowStatus: 'signed', isFinal: true, round: 3 };
    const r = ctx.canStartNextRound({ id: 'u1' }, finalInsp,
      [{ id: 'd1', status: 'open' }]);
    check('1.2 isFinal=true → already_final',
      r.allowed === false && r.reason === 'already_final', JSON.stringify(r));
  }
  {
    const ctx = loadCtx();
    const signed = { id: 'i', workflowStatus: 'signed', isFinal: false, round: 1 };
    const r = ctx.canStartNextRound({ id: 'u1' }, signed,
      [{ id: 'd1', status: 'open' }]);
    check('1.2 signed + ≥1 open → allowed mode=normal nextRound=2',
      r.allowed === true && r.mode === 'normal' && r.nextRound === 2,
      JSON.stringify(r));
  }

  // ── Phase 1.7: Force-not-pass flow (ADR-001) ─────────────────────
  {
    const ctx = loadCtx();
    const unitId = 'u-fnp';
    // Seed unit
    ctx.localStorage.setItem('inspect_units_v31', JSON.stringify({
      [unitId]: {
        id: unitId, projectId: 'p1', projectName: 'P1',
        unitNumber: '999', currentRound: 1, latestInspectionId: 'insp-r1-fnp',
        status: 'in_progress'
      }
    }));
    // Seed R1 as DRAFT (not signed) with mixed items
    await ctx.saveInspection({
      id: 'insp-r1-fnp',
      unitId, projectId: 'p1',
      templateId: 't1', templateVersionId: 'tv1',
      round: 1, inspectionType: 'initial',
      workflowStatus: 'draft', isFinal: false,
      items: [
        item('p1', 'pass'),
        item('f1', 'fail', 'critical'),
        item('pd1', 'pending'),
        item('pd2', 'pending')
      ],
      inspectedBy: 'tester', inspectedByUid: 'u-test', inspectedAt: '2026-05-20'
    });

    // Try without forceNotPass → should fail
    let caught = null;
    try { await ctx.startNextRound(unitId); }
    catch (e) { caught = e; }
    check('1.7 unsigned + no forceNotPass → throws no_signed_inspection',
      caught && caught.reason === 'no_signed_inspection',
      caught && caught.reason);

    // Now with forceNotPass → R1 gets force-closed + R2 created
    const result = await ctx.startNextRound(unitId, { forceNotPass: true });
    check('1.7 forceNotPass → R2 created',
      result.newInspection && result.newInspection.round === 2);
    check('1.7 forceNotPass → 3 items carried (1 original fail + 2 pending→fail)',
      result.carriedDefects.length === 3,
      'got ' + result.carriedDefects.length);

    // Verify R1 in store: workflowStatus=signed, overallResult=fail, sign.mode=not_pass_force
    const updatedR1 = await ctx.getInspectionById('insp-r1-fnp');
    check('1.7 R1 workflowStatus → signed',
      updatedR1.workflowStatus === 'signed', updatedR1.workflowStatus);
    check('1.7 R1 overallResult → fail',
      updatedR1.overallResult === 'fail', updatedR1.overallResult);
    check('1.7 R1 sign.mode → not_pass_force',
      updatedR1.sign && updatedR1.sign.mode === 'not_pass_force',
      JSON.stringify(updatedR1.sign));
    check('1.7 R1 pending items got mutated → fail + severity=minor',
      updatedR1.items.filter(i => i.id === 'pd1' && i.result === 'fail' && i.severity === 'minor').length === 1);
  }
  {
    const ctx = loadCtx();
    // Signed round + forceNotPass=true should still work (no-op on prev close, normal flow)
    const unitId = 'u-fnp2';
    ctx.localStorage.setItem('inspect_units_v31', JSON.stringify({
      [unitId]: { id: unitId, projectId: 'p1', projectName: 'P1',
        unitNumber: '888', currentRound: 1, latestInspectionId: 'insp-fnp2',
        status: 'in_progress' }
    }));
    await ctx.saveInspection({
      id: 'insp-fnp2', unitId, projectId: 'p1',
      templateId: 't1', templateVersionId: 'tv1',
      round: 1, inspectionType: 'initial',
      workflowStatus: 'signed', isFinal: false,
      items: [item('x1', 'fail', 'critical')],
      inspectedBy: 't', inspectedByUid: 'u', inspectedAt: '2026-05-20'
    });
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      'defect_insp-fnp2_x1_r1': defect('defect_insp-fnp2_x1_r1', 'x1', 'insp-fnp2', 'critical', 'open')
    }));
    const result = await ctx.startNextRound(unitId, { forceNotPass: true });
    check('1.7 signed + forceNotPass=true → still works (normal carry-forward)',
      result.newInspection.round === 2 && result.carriedDefects.length === 1);
  }

  // ── Phase 1.3: Final rule (canSignFinal) ──────────────────────────
  {
    const ctx = loadCtx();
    const r = ctx.canSignFinal([
      { severity: 'critical', status: 'verified' },
      { severity: 'major',    status: 'verified' }
    ]);
    check('1.3 all critical+major verified → allowed', r.allowed === true);
  }
  {
    const ctx = loadCtx();
    const r = ctx.canSignFinal([{ severity: 'critical', status: 'open' }]);
    check('1.3 1 critical open → blocked',
      r.allowed === false && r.blockingDefects.length === 1);
  }
  {
    const ctx = loadCtx();
    const r = ctx.canSignFinal([{ severity: 'major', status: 'open' }]);
    check('1.3 1 major open → blocked (decision #3)', r.allowed === false);
  }
  {
    const ctx = loadCtx();
    const r = ctx.canSignFinal([
      { severity: 'critical', status: 'verified' },
      { severity: 'major',    status: 'verified' },
      { severity: 'minor',    status: 'open' }
    ]);
    check('1.3 1 minor open (criticals+majors clean) → allowed',
      r.allowed === true, JSON.stringify(r));
  }
  {
    const ctx = loadCtx();
    const r = ctx.canSignFinal([{ severity: 'critical', status: 'waived' }]);
    check('1.3 critical waived → allowed (waived counts as resolved)',
      r.allowed === true);
  }

  // ── Phase 1.4: Round labelling ────────────────────────────────────
  {
    const ctx = loadCtx();
    check('1.4 roundLabel(1,false) → Round 1', ctx.roundLabel(1, false) === 'Round 1');
    check('1.4 roundLabel(2,false) → Round 2', ctx.roundLabel(2, false) === 'Round 2');
    check('1.4 roundLabel(3,true)  → Final',   ctx.roundLabel(3, true)  === 'Final');
    check('1.4 roundLabel(2,true)  → Final (force-final)',
      ctx.roundLabel(2, true) === 'Final');
    check('1.4 roundLabel(undefined,false) → Round 1 (fallback)',
      ctx.roundLabel(undefined, false) === 'Round 1');
  }

  // ── Phase 1.5: Backward compatibility ─────────────────────────────
  {
    const ctx = loadCtx();
    const normalized = ctx._normalizeInspection({ id: 'x', unitId: 'u', items: [] });
    check('1.5 inspection without round → defaults to 1', normalized.round === 1);
    check('1.5 inspection without inspectionType → initial',
      normalized.inspectionType === 'initial');
  }
  {
    const ctx = loadCtx();
    // Defect without previousDefectId renders fine — round-lifecycle does
    // not require it to be present on existing defects.
    const r = ctx.canStartNextRound(
      { id: 'u' },
      { id: 'i', workflowStatus: 'signed', isFinal: false, round: 1 },
      [{ id: 'd1', status: 'open' /* no previousDefectId */ }]
    );
    check('1.5 defect without previousDefectId → no crash',
      r.allowed === true);
  }
  {
    const ctx = loadCtx();
    // Legacy local insp without round field
    ctx.localStorage.setItem('inspect_inspections_v31',
      JSON.stringify({ 'old-1': { id: 'old-1', unitId: 'u9', items: [] } }));
    const hist = await ctx.getInspectionHistory('u9');
    check('1.5 getInspectionHistory normalizes legacy → round=1',
      hist.length === 1 && hist[0].round === 1);
  }

  // ── Phase 1.6: getRoundSummary ────────────────────────────────────
  {
    const ctx = loadCtx();
    const insp = {
      round: 2, isFinal: false,
      items: [
        { id: 'i1', result: 'pass' },
        { id: 'i2', result: 'fail', severity: 'critical' },
        { id: 'i3', result: 'fail', severity: 'minor' }
      ]
    };
    const defects = [
      { id: 'd1', itemId: 'i2', severity: 'critical', status: 'open' },
      { id: 'd2', itemId: 'i3', severity: 'minor', status: 'verified' }
    ];
    const s = ctx.getRoundSummary(insp, defects);
    check('1.6 getRoundSummary counts items',
      s.totalItems === 3 && s.passCount === 1 && s.failCount === 2,
      JSON.stringify(s));
    check('1.6 getRoundSummary tracks openDefectCount + criticalOpen',
      s.openDefectCount === 1 && s.criticalOpenCount === 1, JSON.stringify(s));
  }
  {
    const ctx = loadCtx();
    const s = ctx.getRoundSummary({ round: 3, isFinal: true, items: [] }, []);
    check('1.6 getRoundSummary handles empty items + isFinal',
      s.isFinal === true && s.totalItems === 0);
  }

  // ── Summary ───────────────────────────────────────────────────────
  console.log('\n' + (pass + fail) + ' checks — ' + pass + ' passed, ' + fail + ' failed');
  if (fail > 0) process.exit(1);
})();
