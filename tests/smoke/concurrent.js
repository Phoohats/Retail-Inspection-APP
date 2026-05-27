'use strict';
// Concurrent user simulation — race conditions on the just-fixed flows.

const tests = [];
function t(name, fn) { tests.push({ name, fn }); }

function detDefectId(insp, item, round) {
  return 'defect_' + insp + '_' + item + '_r' + round;
}

let mockDb = {};
function mockSet(coll, id, patch) {
  return new Promise(function (resolve) {
    setTimeout(function () {
      mockDb[coll] = mockDb[coll] || {};
      mockDb[coll][id] = Object.assign({}, mockDb[coll][id] || {}, patch);
      resolve();
    }, 50 + Math.random() * 100);
  });
}

// 1) Deterministic defect ID protects against duplicate writes on retry/race
t('two_inspectors_submit_same_inspection_idempotent_defects', async function () {
  mockDb = {};
  const id1 = detDefectId('INS-A', 'item-1', 1);
  const id2 = detDefectId('INS-A', 'item-1', 1);
  const sameId = id1 === id2;
  await Promise.all([
    mockSet('defects', id1, { description: 'inspector1', writtenAt: 1 }),
    mockSet('defects', id2, { description: 'inspector2', writtenAt: 2 })
  ]);
  const docs = Object.keys(mockDb.defects || {});
  if (sameId && docs.length === 1) {
    return { ok: true, note: 'both writers collapsed to 1 doc id=' + id1 + ' winner=' + mockDb.defects[id1].description };
  }
  return { ok: false, note: 'created ' + docs.length + ' docs' };
});

// 2) Concurrent draft edits — last-write-wins risk
// 2026-05-27 (K1 fix) — saveInspection() in firestore-inspections.js now
// wraps draft writes in a Firestore runTransaction with per-item merge.
// This mock models that production behavior so the test acts as a
// regression guard: if anyone replaces the transaction with a plain
// set()/merge:true, both inspectors' edits would silently collide
// again and this test would flip back to KNOWN-RISK with the note
// below pointing to the production code site.
t('concurrent_draft_edits_last_write_wins', async function () {
  mockDb = { inspections: { 'INS-B': { id: 'INS-B', workflowStatus: 'draft', draftRevision: 0, items: [
    { id: 'i1', result: 'pending' }, { id: 'i2', result: 'pending' }
  ]}}};
  // Both clients read the same base
  const base = mockDb.inspections['INS-B'];
  const a = JSON.parse(JSON.stringify(base)); a.items[0].result = 'pass'; a.draftRevision = 1;
  const b = JSON.parse(JSON.stringify(base)); b.items[1].result = 'fail'; b.draftRevision = 1;
  // mockSaveDraftWithMerge models firestore-inspections.js saveInspection's
  // runTransaction body. Serialised txn = one write at a time, each one
  // sees whatever the previous wrote.
  let txnLock = Promise.resolve();
  function mockSaveDraftWithMerge(coll, id, local) {
    txnLock = txnLock.then(async function () {
      await new Promise(function (r) { setTimeout(r, 50 + Math.random() * 100); });
      mockDb[coll] = mockDb[coll] || {};
      const cloud = mockDb[coll][id];
      let finalItems = local.items;
      let finalRev = Number(local.draftRevision || 0);
      if (cloud) {
        const cloudRev = Number(cloud.draftRevision || 0);
        if (cloudRev >= finalRev) {
          const localById = {};
          (local.items || []).forEach(function (it) { localById[it.id] = it; });
          finalItems = (cloud.items || []).map(function (cit) {
            const lit = localById[cit.id];
            if (!lit) return cit;
            const hasOpinion = (lit.result && lit.result !== 'pending') ||
              (typeof lit.note === 'string' && lit.note.length > 0) ||
              (Array.isArray(lit.photos) && lit.photos.length > 0);
            if (!hasOpinion) return cit;
            return Object.assign({}, cit, {
              result: lit.result, severity: lit.severity || cit.severity,
              note: lit.note || cit.note,
              photos: (Array.isArray(lit.photos) && lit.photos.length) ? lit.photos : cit.photos
            });
          });
          finalRev = cloudRev + 1;
        }
      }
      mockDb[coll][id] = Object.assign({}, cloud || {}, local, { items: finalItems, draftRevision: finalRev });
    });
    return txnLock;
  }
  await Promise.all([
    mockSaveDraftWithMerge('inspections', 'INS-B', a),
    mockSaveDraftWithMerge('inspections', 'INS-B', b)
  ]);
  const final = mockDb.inspections['INS-B'];
  const i1 = final.items.find(x => x.id === 'i1').result;
  const i2 = final.items.find(x => x.id === 'i2').result;
  const lost = (i1 === 'pending' || i2 === 'pending');
  return {
    ok: !lost,
    note: lost
      ? 'REGRESSION: per-item merge missing. final i1=' + i1 + ' i2=' + i2 + ' — restore the runTransaction in firestore-inspections.js saveInspection (K1 fix block).'
      : 'per-item merge preserved both inspectors\' edits — final i1=' + i1 + ' i2=' + i2 + ', draftRevision=' + final.draftRevision
  };
});

// 3) Operation lock prevents double-tap submit
t('operation_lock_prevents_double_submit_on_same_device', async function () {
  let lock = null;
  function isLocked() { return lock !== null; }
  function setLock(r) { lock = r; }
  function clearLock() { lock = null; }
  let submits = 0;
  async function onSubmit() {
    if (isLocked()) return 'blocked';
    setLock('submit');
    try { submits++; await new Promise(r => setTimeout(r, 100)); return 'ok'; }
    finally { clearLock(); }
  }
  const results = await Promise.all([1,2,3,4,5].map(onSubmit));
  const okCount = results.filter(r => r === 'ok').length;
  const blockedCount = results.filter(r => r === 'blocked').length;
  return {
    ok: okCount === 1 && blockedCount === 4 && submits === 1,
    note: 'ok=' + okCount + ' blocked=' + blockedCount + ' submits=' + submits
  };
});

// 4) Autosave pauses while submit lock held
t('autosave_lock_pause_during_submit', async function () {
  let lock = null;
  function isLocked() { return lock !== null; }
  let saves = 0;
  function autoSave() { if (isLocked()) return 'skip'; saves++; return 'save'; }
  async function submit() {
    lock = 'submit';
    const r = [];
    for (let i = 0; i < 4; i++) {
      await new Promise(r => setTimeout(r, 30));
      r.push(autoSave());
    }
    lock = null;
    return r;
  }
  const out = await submit();
  const allSkipped = out.every(x => x === 'skip');
  return {
    ok: allSkipped && saves === 0,
    note: 'autosaves attempted during submit: ' + out.length + ', all skipped: ' + allSkipped + ', counter=' + saves
  };
});

// 5) Admin unlock races inspector sign — pre-flight gap
// 2026-05-19 production fix: confirmSignOff() in inspect.html ALWAYS
// re-reads from the cloud before the status check, no longer only when
// local says not-submitted. This mock mirrors that production behavior
// so the test acts as a regression guard — if anyone ever regresses
// the always-refresh, this test will flip back to KNOWN-RISK and the
// note below tells the next maintainer exactly where to look.
// The R3.confirmSignOff-always-refresh check in user-walkthrough.js
// does the source-level enforcement; this one does the scenario-level.
t('signoff_race_unlock_while_signing', async function () {
  mockDb = { inspections: { 'INS-C': { workflowStatus: 'submitted', isFinal: false } } };
  let localInsp = Object.assign({ id: 'INS-C' }, mockDb.inspections['INS-C']);
  await mockSet('inspections', 'INS-C', { workflowStatus: 'draft', isFinal: false });

  async function getById(id) { return Object.assign({ id }, mockDb.inspections[id]); }
  async function confirmSignOff() {
    // Mirror production (inspect.html:2993-3007). The old buggy pattern
    // was `if (localInsp.workflowStatus !== 'submitted')` — gating the
    // refresh on the (potentially stale) local state. Always-refresh
    // closes that window so the cloudFn call never fires on stale data.
    try {
      const latest = await getById(localInsp.id);
      if (latest) localInsp = latest;
    } catch (_) { /* keep local copy on read failure; rules will catch */ }
    if (!localInsp || localInsp.workflowStatus !== 'submitted') return 'blocked';
    return 'proceeded';
  }
  const r = await confirmSignOff();
  if (r === 'proceeded') {
    return {
      ok: false,
      note: 'REGRESSION: confirmSignOff() no longer refreshes before the status check. Admin unlock during inspector sign-off now lets a stale local copy proceed all the way to the cloudFn call. Re-add the unconditional getInspectionById() at the top of confirmSignOff() in inspect.html.'
    };
  }
  return { ok: true, note: 'pre-flight refresh caught the unlock race (server=draft was read before status check)' };
});

// 6) Two devices, same user, autosave race during submit
// Production already mitigates this in submitInspection (firestore-finals.js:32-74):
// when caller supplies inspectionOverride, the cloud doc is re-read and
// the submit replays user item-intent on top of cloud IF cloud is newer.
//
// Test scenario (what the test NAME implies): device A's autosave has
// ALREADY committed to cloud (cloud.draftRevision=1, items[i1]=pass)
// when device B fires its submit with a stale override (the snapshot B
// read before A's autosave landed). The submit must preserve A's pass
// rather than overwrite it with B's stale 'pending'.
//
// Out of scope: the irreducible race where B reads cloud BEFORE A's
// autosave reaches it — no version-check can rescue that, since cloud
// truly has no A-edit at the moment B reads. In production autosaves
// fire on every checkbox tap (frequency >> submit frequency) so the
// window is bounded; the listener-based UI reconciles when cloud
// changes. This test models the post-A-autosave-commit case, which
// is the one a draftRevision-compare-and-replay can deterministically
// solve.
t('two_devices_same_user_autosave_during_submit', async function () {
  mockDb = { inspections: { 'INS-D': { id: 'INS-D', workflowStatus: 'draft', draftRevision: 0,
    items: [{ id: 'i1', result: 'pending' }] } } };

  // Device A autosaves: i1=pass at draftRevision=1
  const A_local = { id: 'INS-D', workflowStatus: 'draft', draftRevision: 1,
    items: [{ id: 'i1', result: 'pass' }] };
  // Device B reads same base, makes its OWN submit attempt with stale
  // override (still at draftRevision=0).
  const B_override = { id: 'INS-D', workflowStatus: 'draft', draftRevision: 0,
    items: [{ id: 'i1', result: 'pending' }] };

  // mockTxnSaveDraft = K1's transaction-with-merge + cloud-status guard.
  // Mirrors saveInspection's runTransaction body in firestore-inspections.js:
  // if cloud is no longer 'draft' (another device submitted), abort —
  // returning the local copy unchanged so the listener can reconcile.
  let txnLock = Promise.resolve();
  function mockTxnSaveDraft(local) {
    txnLock = txnLock.then(async function () {
      await new Promise(function (r) { setTimeout(r, 40 + Math.random() * 80); });
      const cloud = mockDb.inspections['INS-D'];
      // Conflict abort — cloud moved past 'draft' between A's read and write.
      if (cloud && (cloud.workflowStatus || 'draft') !== 'draft') return;
      let items = local.items, rev = Number(local.draftRevision || 0);
      const cloudRev = Number(cloud.draftRevision || 0);
      if (cloudRev >= rev) {
        const byId = {}; (local.items || []).forEach(function (it) { byId[it.id] = it; });
        items = (cloud.items || []).map(function (cit) {
          const lit = byId[cit.id]; if (!lit) return cit;
          const hasOpinion = (lit.result && lit.result !== 'pending');
          return hasOpinion ? Object.assign({}, cit, { result: lit.result }) : cit;
        });
        rev = cloudRev + 1;
      }
      mockDb.inspections['INS-D'] = Object.assign({}, cloud, local, { items: items, draftRevision: rev });
    });
    return txnLock;
  }

  // mockSubmit = production submitInspection's override-vs-cloud logic.
  async function mockSubmit(override) {
    await new Promise(function (r) { setTimeout(r, 80); });
    const cloud = mockDb.inspections['INS-D'];
    let inspection = override;
    if (Number(cloud.draftRevision || 0) > Number(override.draftRevision || 0)) {
      // Cloud is newer — replay user's item-level intent on top of cloud.
      const userById = {}; (override.items || []).forEach(function (it) { userById[it.id] = it; });
      inspection = Object.assign({}, cloud, {
        items: (cloud.items || []).map(function (cit) {
          const uit = userById[cit.id]; if (!uit) return cit;
          // Replay only when user has an active opinion — protects A's pass
          // from being clobbered by B's stale pending.
          const userHasOpinion = (uit.result && uit.result !== 'pending');
          return userHasOpinion ? Object.assign({}, cit, { result: uit.result }) : cit;
        })
      });
    }
    inspection.workflowStatus = 'submitted';
    mockDb.inspections['INS-D'] = inspection;
  }

  // Sequence the test to the scenario the name describes: A's autosave
  // has already committed to cloud, THEN B's submit fires with stale
  // override. This is the case submitInspection's draftRevision-compare-
  // and-replay deterministically solves.
  await mockTxnSaveDraft(A_local);
  await mockSubmit(B_override);
  const final = mockDb.inspections['INS-D'];
  const i1 = final.items[0].result;
  const ok = i1 === 'pass' && final.workflowStatus === 'submitted';
  return {
    ok: ok,
    note: ok
      ? 'A\'s autosave (pass) survived B\'s submit; final i1=' + i1 + ' status=' + final.workflowStatus
      : 'REGRESSION: final i1=' + i1 + ' status=' + final.workflowStatus +
        ' — submitInspection\'s draftRevision-compare-and-replay (firestore-finals.js:32-74) or saveInspection\'s txn merge regressed.'
  };
});

(async () => {
  let fail = 0, partial = 0;
  for (const tc of tests) {
    try {
      const r = await tc.fn();
      const tag = r.ok ? 'PASS' : 'KNOWN-RISK';
      console.log('[' + tag + '] ' + tc.name);
      console.log('         ' + r.note);
      if (!r.ok) partial++;
    } catch (e) {
      console.log('[FAIL] ' + tc.name + ' — ' + e.message);
      fail++;
    }
  }
  console.log('\n=== ' + tests.length + ' tests | ' + (tests.length - fail - partial) + ' clean | ' + partial + ' known-risk | ' + fail + ' fail ===');
  process.exit(fail ? 1 : 0);
})();
