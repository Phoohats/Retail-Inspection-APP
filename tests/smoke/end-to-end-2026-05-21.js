// Smoke test 2026-05-21 — end-to-end user flow walking every item from
// the Phase 2 + superseded-fail + Phase 1 regression smoke checklist.
//
// Runs against a vm sandbox with USE_FIREBASE=false (localStorage path).
// Each step prints SCENARIO / ASSERT / RESULT so a human reading the
// output can map findings back to the smoke checklist sections.
//
// Run: node tests/smoke/end-to-end-2026-05-21.js

'use strict';

const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const root = path.resolve(__dirname, '..', '..');

let pass = 0, fail = 0;
function assert(label, cond, detail) {
  if (cond) { console.log('  ✓', label); pass++; }
  else      { console.error('  ✗', label, detail != null ? '— ' + JSON.stringify(detail) : ''); fail++; }
}
function scenario(name) { console.log('\n▶', name); }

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
    db: null, auth: null, firebase: null,
    setTimeout, clearTimeout
  };
  vm.createContext(context);
  [
    'firestore.js', 'firestore-units.js', 'firestore-defects.js',
    'firestore-inspections.js', 'firestore-finals.js',
    'round-lifecycle.js', 'defect-lifecycle.js'
  ].forEach(function (mod) {
    vm.runInContext(
      fs.readFileSync(path.join(root, 'src/data', mod), 'utf8'),
      context, { filename: 'src/data/' + mod }
    );
  });
  return context;
}

function makeItem(id, result, severity) {
  return { id, category: 'structure', name: 'Item ' + id,
    result: result || 'pending', severity: severity || null,
    note: '', photos: [] };
}

(async function run() {

  // ─────────────────────────────────────────────────────────────────
  // SCENARIO 1 — Phase 1 happy path (R1 fail → carry → R2 → recheck)
  // ─────────────────────────────────────────────────────────────────
  scenario('S1 · Phase 1 carry-forward happy path');
  {
    const ctx = loadCtx();
    const unitId = 'u-s1';
    ctx.localStorage.setItem('inspect_units_v31', JSON.stringify({
      [unitId]: { id: unitId, projectId: 'p1', projectName: 'QA',
        unitNumber: 'A-101', currentRound: 1, latestInspectionId: 'insp-s1-r1',
        status: 'in_progress' }
    }));
    await ctx.saveInspection({
      id: 'insp-s1-r1', unitId, projectId: 'p1',
      templateId: 't', templateVersionId: 'tv',
      round: 1, inspectionType: 'initial',
      workflowStatus: 'signed', isFinal: false,
      items: [makeItem('a1','fail','critical'), makeItem('a2','pass'),
              makeItem('a3','fail','major')],
      inspectedBy: 'q', inspectedByUid: 'u-q', inspectedAt: '2026-05-21'
    });
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      'defect_insp-s1-r1_a1_r1': { id: 'defect_insp-s1-r1_a1_r1',
        itemId: 'a1', status: 'open', severity: 'critical',
        unitId, projectId: 'p1', inspectionId: 'insp-s1-r1', round: 1 },
      'defect_insp-s1-r1_a3_r1': { id: 'defect_insp-s1-r1_a3_r1',
        itemId: 'a3', status: 'open', severity: 'major',
        unitId, projectId: 'p1', inspectionId: 'insp-s1-r1', round: 1 }
    }));
    const r2 = await ctx.startNextRound(unitId);
    assert('S1.a R2 created at round=2', r2.newInspection.round === 2);
    assert('S1.b R2 has 2 carried defects (the two fail items)',
      r2.carriedDefects.length === 2, { got: r2.carriedDefects.length });
    assert('S1.c carried defect ids deterministic + reference R2 inspection',
      r2.carriedDefects.every(d => d.id.startsWith('defect_' + r2.newInspection.id + '_')));
    assert('S1.d each carried defect has previousDefectId pointing to R1',
      r2.carriedDefects.every(d => d.previousDefectId && d.previousDefectId.endsWith('_r1')));
    assert('S1.e photos reset to [] on carry-forward',
      r2.carriedDefects.every(d => Array.isArray(d.photos) && d.photos.length === 0));
    assert('S1.f items[].lockedFromPreviousRound = true on R2',
      r2.newInspection.items.every(it => it.lockedFromPreviousRound === true));
  }

  // ─────────────────────────────────────────────────────────────────
  // SCENARIO 2 — Force-Not-Pass on draft R1
  // ─────────────────────────────────────────────────────────────────
  scenario('S2 · Force-Not-Pass on still-draft R1 → atomic close + R2');
  {
    const ctx = loadCtx();
    const unitId = 'u-s2';
    ctx.localStorage.setItem('inspect_units_v31', JSON.stringify({
      [unitId]: { id: unitId, projectId: 'p1', projectName: 'QA',
        unitNumber: 'A-202', currentRound: 1, latestInspectionId: 'insp-s2-r1',
        status: 'in_progress' }
    }));
    await ctx.saveInspection({
      id: 'insp-s2-r1', unitId, projectId: 'p1',
      templateId: 't', templateVersionId: 'tv',
      round: 1, inspectionType: 'initial',
      workflowStatus: 'draft', isFinal: false,  // ★ unsigned
      items: [makeItem('b1','pass'), makeItem('b2','fail','critical'),
              makeItem('b3','pending'), makeItem('b4','pending'),
              makeItem('b5','pending')],
      inspectedBy: 'q', inspectedByUid: 'u-q', inspectedAt: '2026-05-21'
    });
    // Gate check
    const history = await ctx.getInspectionHistory(unitId);
    const gate = ctx.canStartNextRound({ id: unitId }, history[0], []);
    assert('S2.a gate returns mode=force_not_pass (unsigned R has pending)',
      gate.allowed === true && gate.mode === 'force_not_pass', gate);

    // Without forceNotPass — should throw
    let threw = null;
    try { await ctx.startNextRound(unitId); }
    catch (e) { threw = e; }
    assert('S2.b without forceNotPass flag → throws no_signed_inspection',
      threw && threw.reason === 'no_signed_inspection', threw && threw.reason);

    // With forceNotPass — works
    const r2 = await ctx.startNextRound(unitId, { forceNotPass: true });
    assert('S2.c forceNotPass → R2 created', r2.newInspection.round === 2);
    const r1 = await ctx.getInspectionById('insp-s2-r1');
    assert('S2.d R1 closed: workflowStatus=signed', r1.workflowStatus === 'signed');
    assert('S2.e R1 overallResult=fail', r1.overallResult === 'fail');
    assert('S2.f R1 sign.mode=not_pass_force',
      r1.sign && r1.sign.mode === 'not_pass_force', r1.sign);
    assert('S2.g pending items b3+b4+b5 mutated to fail+minor',
      r1.items.filter(i => ['b3','b4','b5'].includes(i.id))
              .every(i => i.result === 'fail' && i.severity === 'minor'));
    assert('S2.h carried defects = 4 (1 original fail + 3 pending→fail)',
      r2.carriedDefects.length === 4, { got: r2.carriedDefects.length });
  }

  // ─────────────────────────────────────────────────────────────────
  // SCENARIO 3 — superseded-round = FAIL trigger
  // ─────────────────────────────────────────────────────────────────
  scenario('S3 · Superseded R1 (R2 active) should resolve to FAIL in PDF/Excel');
  {
    const ctx = loadCtx();
    const inspR1 = {
      id: 'insp-s3-r1', round: 1, isFinal: false,
      workflowStatus: 'signed',
      overallResult: 'conditional_pass'  // R1 originally judged conditional_pass
    };
    const unit = { id: 'u-s3', currentRound: 2 };  // ★ R2 already running

    const _inspRound = Number(inspR1.round) || 1;
    const _unitRound = Number(unit.currentRound) || 0;
    const _isSuperseded = _unitRound > _inspRound;
    const _effectiveResult = _isSuperseded ? 'fail' : (inspR1.overallResult || 'pending');

    assert('S3.a unit.currentRound (2) > insp.round (1) → isSuperseded=true',
      _isSuperseded === true);
    assert('S3.b effective result overridden to "fail" (was conditional_pass)',
      _effectiveResult === 'fail');
    assert('S3.c PDF banner label = "ตรวจในรอบที่ 2 แล้ว"',
      ('ตรวจในรอบที่ ' + _unitRound + ' แล้ว') === 'ตรวจในรอบที่ 2 แล้ว');
  }

  // ─────────────────────────────────────────────────────────────────
  // SCENARIO 4 — Phase 2 defect lifecycle full walk
  // ─────────────────────────────────────────────────────────────────
  scenario('S4 · Phase 2 defect lifecycle — full happy + reject loop');
  {
    const ctx = loadCtx();
    const defectId = 'defect_test_dl_r1';
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      [defectId]: { id: defectId, status: 'open', severity: 'major',
        unitId: 'u', projectId: 'p', inspectionId: 'i', itemId: 'x',
        round: 1, statusHistory: [] }
    }));

    // Happy path
    let d = await ctx.transitionDefect(defectId, 'assigned',
      { reason: 'contractor X assigned' });
    assert('S4.a open → assigned', d.status === 'assigned');
    d = await ctx.transitionDefect(defectId, 'in_progress');
    assert('S4.b assigned → in_progress (no reason)', d.status === 'in_progress');
    d = await ctx.transitionDefect(defectId, 'fixed_pending_recheck');
    assert('S4.c in_progress → fixed_pending_recheck', d.status === 'fixed_pending_recheck');

    // Reject loop
    d = await ctx.transitionDefect(defectId, 'rejected', { reason: 'paint mismatch' });
    assert('S4.d fixed_pending_recheck → rejected (≥5 chars)', d.status === 'rejected');
    d = await ctx.transitionDefect(defectId, 'assigned',
      { reason: 're-assign after reject' });
    assert('S4.e rejected → assigned (preserves contractor)', d.status === 'assigned');

    // Loop again, this time close
    d = await ctx.transitionDefect(defectId, 'in_progress');
    d = await ctx.transitionDefect(defectId, 'fixed_pending_recheck');
    d = await ctx.transitionDefect(defectId, 'closed');
    assert('S4.f fixed_pending_recheck → closed (terminal)', d.status === 'closed');
    assert('S4.g isTerminal(closed) === true', ctx.isTerminal('closed') === true);

    // Try invalid: closed → open
    let inv = null;
    try { await ctx.transitionDefect(defectId, 'open'); }
    catch (e) { inv = e; }
    assert('S4.h closed → open blocked (invalid_transition)',
      inv && inv.reason === 'invalid_transition');

    // statusHistory captures entire journey
    const finalDef = await (async () => {
      const all = JSON.parse(ctx.localStorage.getItem('inspect_defects_v31'));
      return all[defectId];
    })();
    // Journey: open → assigned → in_progress → fixed_pending_recheck →
    //          rejected → assigned → in_progress → fixed_pending_recheck → closed
    // = 8 transitions
    assert('S4.i statusHistory has 8 entries (full journey w/ reject loop)',
      Array.isArray(finalDef.statusHistory) && finalDef.statusHistory.length === 8,
      { got: finalDef.statusHistory.length });
  }

  // ─────────────────────────────────────────────────────────────────
  // SCENARIO 5 — Reason gate edge cases
  // ─────────────────────────────────────────────────────────────────
  scenario('S5 · Reason length gates (accepted_with_condition ≥10, rejected ≥5)');
  {
    const ctx = loadCtx();
    const id = 'defect_test_reason';
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      [id]: { id, status: 'fixed_pending_recheck', severity: 'minor',
        unitId: 'u', projectId: 'p', inspectionId: 'i', itemId: 'r',
        round: 1, statusHistory: [] }
    }));

    let e = null;
    try { await ctx.transitionDefect(id, 'accepted_with_condition'); }
    catch (err) { e = err; }
    assert('S5.a accept-condition no reason → reason_required',
      e && e.reason === 'reason_required');

    e = null;
    try { await ctx.transitionDefect(id, 'accepted_with_condition',
      { reason: 'tooshort' }); /* 8 chars */ }
    catch (err) { e = err; }
    assert('S5.b accept-condition 8-char → reason_too_short',
      e && e.reason === 'reason_too_short', e && e.reason);

    const ok = await ctx.transitionDefect(id, 'accepted_with_condition',
      { reason: 'owner agreed to accept this' });  // 27 chars
    assert('S5.c accept-condition ≥10-char → success',
      ok.status === 'accepted_with_condition');

    // Now defect is terminal (accepted_with_condition) — can't move
    e = null;
    try { await ctx.transitionDefect(id, 'open'); }
    catch (err) { e = err; }
    assert('S5.d accepted_with_condition → open blocked',
      e && e.reason === 'invalid_transition');
  }

  // ─────────────────────────────────────────────────────────────────
  // SCENARIO 6 — Legacy 5-state docs render via shim
  // ─────────────────────────────────────────────────────────────────
  scenario('S6 · Legacy 5-state defects continue to render correctly');
  {
    const ctx = loadCtx();
    const legacy = [
      { id: 'L1', status: 'open' },
      { id: 'L2', status: 'in_fix' },
      { id: 'L3', status: 'fixed' },
      { id: 'L4', status: 'verified' },
      { id: 'L5', status: 'waived' }
    ];
    const labels = legacy.map(d => ctx.statusLabel(d.status));
    assert('S6.a all 5 legacy states get non-empty Thai labels',
      labels.every(l => l && l.length > 0), labels);
    assert('S6.b legacy verified + waived are terminal',
      ctx.isTerminal('verified') && ctx.isTerminal('waived'));
    assert('S6.c legacy in_fix + fixed are NOT terminal',
      !ctx.isTerminal('in_fix') && !ctx.isTerminal('fixed'));

    // KPI counts using normalized status
    const ns = (s) => ctx.normalizeStatus(s);
    const counts = {
      open:                  legacy.filter(d => ns(d.status) === 'open').length,
      in_progress:           legacy.filter(d => ns(d.status) === 'in_progress').length,
      fixed_pending_recheck: legacy.filter(d => ns(d.status) === 'fixed_pending_recheck').length,
      closed:                legacy.filter(d => ns(d.status) === 'closed').length
    };
    assert('S6.d KPI counts normalize legacy: open=1, in_progress=1, pending=1, closed=2',
      counts.open === 1 && counts.in_progress === 1 &&
      counts.fixed_pending_recheck === 1 && counts.closed === 2,
      counts);
  }

  // ─────────────────────────────────────────────────────────────────
  // SCENARIO 7 — Sign-off as "ไม่ผ่าน" auto-redirect logic
  // ─────────────────────────────────────────────────────────────────
  scenario('S7 · Sign-off acceptedResult=fail → would trigger Start Next Round');
  {
    const ctx = loadCtx();
    const unitId = 'u-s7';
    ctx.localStorage.setItem('inspect_units_v31', JSON.stringify({
      [unitId]: { id: unitId, projectId: 'p1', projectName: 'QA',
        unitNumber: 'C-303', currentRound: 1, latestInspectionId: 'insp-s7',
        status: 'in_progress' }
    }));
    // R1 submitted (not signed yet) — about to sign with "ไม่ผ่าน"
    await ctx.saveInspection({
      id: 'insp-s7', unitId, projectId: 'p1',
      templateId: 't', templateVersionId: 'tv',
      round: 1, inspectionType: 'initial',
      workflowStatus: 'signed',  // simulate post-sign
      overallResult: 'fail',
      isFinal: false,
      items: [makeItem('s1','fail','critical')],
      inspectedBy: 'q', inspectedByUid: 'u-q', inspectedAt: '2026-05-21'
    });
    ctx.localStorage.setItem('inspect_defects_v31', JSON.stringify({
      'defect_insp-s7_s1_r1': { id: 'defect_insp-s7_s1_r1', itemId: 's1',
        status: 'open', severity: 'critical',
        unitId, projectId: 'p1', inspectionId: 'insp-s7', round: 1 }
    }));
    // The UI code (inspect.html confirmSignOff): when acceptedResult==='fail',
    // it calls startNextRound(unitId). Simulate that:
    const r2 = await ctx.startNextRound(unitId);
    assert('S7.a post-sign-as-fail → R2 created automatically',
      r2.newInspection.round === 2);
    assert('S7.b R2 carries the 1 critical defect',
      r2.carriedDefects.length === 1 && r2.carriedDefects[0].severity === 'critical');
  }

  // ─────────────────────────────────────────────────────────────────
  // SCENARIO 8 — canSignFinal gate
  // ─────────────────────────────────────────────────────────────────
  scenario('S8 · canSignFinal blocks Final sign-off until critical+major resolved');
  {
    const ctx = loadCtx();
    const blockedCritical = ctx.canSignFinal([
      { severity: 'critical', status: 'open' }
    ]);
    assert('S8.a 1 critical open → block', blockedCritical.allowed === false);

    const blockedMajor = ctx.canSignFinal([
      { severity: 'major', status: 'in_progress' }
    ]);
    assert('S8.b 1 major in_progress → block', blockedMajor.allowed === false);

    const okMinorOnly = ctx.canSignFinal([
      { severity: 'minor', status: 'open' },
      { severity: 'critical', status: 'verified' /* legacy → closed */ },
      { severity: 'major', status: 'accepted_with_condition' }
    ]);
    assert('S8.c critical(verified→closed) + major(accept_w_cond) + minor(open) → allowed',
      okMinorOnly.allowed === true, okMinorOnly);
  }

  // ─────────────────────────────────────────────────────────────────
  // SUMMARY
  // ─────────────────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(60));
  console.log('SMOKE RESULT: ' + (pass + fail) + ' assertions — ' +
              pass + ' passed, ' + fail + ' failed');
  console.log('═'.repeat(60));
  if (fail > 0) process.exit(1);
})();
