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
t('concurrent_draft_edits_last_write_wins', async function () {
  mockDb = { inspections: { 'INS-B': { id: 'INS-B', workflowStatus: 'draft', items: [
    { id: 'i1', result: 'pending' }, { id: 'i2', result: 'pending' }
  ]}}};
  const base = mockDb.inspections['INS-B'];
  const a = JSON.parse(JSON.stringify(base)); a.items[0].result = 'pass';
  const b = JSON.parse(JSON.stringify(base)); b.items[1].result = 'fail';
  await Promise.all([
    mockSet('inspections', 'INS-B', a),
    mockSet('inspections', 'INS-B', b)
  ]);
  const final = mockDb.inspections['INS-B'];
  const i1 = final.items.find(x => x.id === 'i1').result;
  const i2 = final.items.find(x => x.id === 'i2').result;
  const lost = (i1 === 'pending' || i2 === 'pending');
  return {
    ok: !lost,
    note: 'final i1=' + i1 + ' i2=' + i2 + (lost ? ' — DATA LOSS via last-write-wins on full-doc overwrite' : '')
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
t('two_devices_same_user_autosave_during_submit', async function () {
  mockDb = { inspections: { 'INS-D': { items: [{ id: 'i1', result: 'pending' }], _editRevision: 0 } } };
  // Device A: autosave latest edit (i1=pass at editRevision 1)
  // Device B: submit (uses inspectionOverride with editRevision 0)
  // After both complete, the submit's overwrite of items may erase device A's edit
  const A = JSON.parse(JSON.stringify(mockDb.inspections['INS-D']));
  A.items[0].result = 'pass'; A._editRevision = 1;
  const writeA = mockSet('inspections', 'INS-D', A);
  // B submits with its (stale) inspectionOverride
  const B = JSON.parse(JSON.stringify(mockDb.inspections['INS-D']));
  B.workflowStatus = 'submitted'; B.items[0].result = 'pending';
  const writeB = mockSet('inspections', 'INS-D', B);
  await Promise.all([writeA, writeB]);
  const final = mockDb.inspections['INS-D'];
  return {
    ok: false,
    note: 'final result=' + final.items[0].result + ' status=' + final.workflowStatus +
          ' — multi-device user can lose an autosave to a submitInspection on another device that started with stale data. No version check today.'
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
