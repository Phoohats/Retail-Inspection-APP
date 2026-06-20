// Rule tests — /inspections/{inspectionId}
// See firestore.rules lines 108-127.

import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, runTransaction } from 'firebase/firestore';
import { asUser, asGuest, seed, clearAll, cleanupEnv, claims } from './_harness.mjs';

// A valid draft inspection payload — every test that does `create` starts
// from a copy of this and mutates one field.
function draft(uid, org = 'orgA') {
  return {
    unitId: 'unitX',
    projectId: 'projX',
    templateId: 'tplX',
    templateVersionId: 'tplX_v1',
    round: 1,
    workflowStatus: 'draft',
    isFinal: false,
    organizationId: org,
    createdBy: uid,
  };
}

before(async () => {
  await seed(async (db) => {
    // Each mutating test uses its own seeded doc so writes don't leak
    // state into the next test. (An earlier draft had a single
    // insp_orgA — the lock test would set lockedAt/lockedBy on it, then
    // the "lock-without-lockedAt" test that ran next would see those
    // fields still present and incorrectly pass the rule check.)
    await setDoc(doc(db, 'inspections/insp_orgA'),       draft('inspectorUid', 'orgA'));
    await setDoc(doc(db, 'inspections/insp_orgA_lock1'), draft('inspectorUid', 'orgA'));
    await setDoc(doc(db, 'inspections/insp_orgA_lock2'), draft('inspectorUid', 'orgA'));
    await setDoc(doc(db, 'inspections/insp_orgB'),       draft('otherInspector', 'orgB'));
    // P2 #1 (2026-06-20) workflowStatus-transition tests — one doc each.
    await setDoc(doc(db, 'inspections/insp_orgA_upd'),    draft('inspectorUid', 'orgA'));
    await setDoc(doc(db, 'inspections/insp_orgA_submit'), draft('inspectorUid', 'orgA'));
    await setDoc(doc(db, 'inspections/insp_orgA_badst'),  draft('inspectorUid', 'orgA'));
    await setDoc(doc(db, 'inspections/insp_orgA_forge'),  draft('inspectorUid', 'orgA'));
    await setDoc(doc(db, 'inspections/insp_orgA_fnp'),    draft('inspectorUid', 'orgA'));
  });
});

after(cleanupEnv);

// ─── read ───────────────────────────────────────────────────────────────
test('guest cannot read inspection', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'inspections/insp_orgA')));
});

test('member can read inspection in own org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgA')));
});

test('member cannot read inspection in OTHER org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'inspections/insp_orgB')));
});

// ─── regression: non-existent-doc read + draft-create via transaction ─────
// 2026-06-16 (nipatacompany): the `get` rule was not null-safe. For a
// NON-developer token, reading a missing doc evaluated sameOrg(null) → CEL
// error → permission-denied (a developer was masked because sameOrg short-
// circuits on isDeveloper() before touching resource.data). This denied
// (a) reads of not-yet-synced inspections and (b) the draft-save
// runTransaction's txn.get() of a brand-new doc → the whole create
// transaction failed → a non-dev org admin could never create an inspection.
test('non-dev can READ a non-existent inspection (returns null, not permission-denied)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'inspections/does_not_exist_nipata')));
});

test('non-dev can create a draft via a get-then-set transaction on a NEW doc', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(runTransaction(db, async (txn) => {
    const ref = doc(db, 'inspections/txn_new_nipata');
    await txn.get(ref);                                 // pre-read of a non-existent doc (the bug)
    txn.set(ref, draft('alice', 'orgA'), { merge: true });
  }));
});

// Isolation guard — the null-safe fix must NOT let a non-dev read another
// org's EXISTING inspection (resource is non-null there → sameOrg still gates).
test('non-dev still cannot read an EXISTING other-org inspection (fix kept isolation)', async () => {
  const db = await asUser('mallory', claims.inspectorB);
  await assertFails(getDoc(doc(db, 'inspections/insp_orgA')));
});

// ─── create ─────────────────────────────────────────────────────────────
test('contractor cannot create inspection', async () => {
  const db = await asUser('con', claims.contractorA);
  await assertFails(setDoc(doc(db, 'inspections/newInsp1'), draft('con', 'orgA')));
});

test('inspector can create valid draft inspection', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(setDoc(doc(db, 'inspections/newInsp2'), draft('alice', 'orgA')));
});

test('inspector cannot create inspection missing required field', async () => {
  const db = await asUser('alice', claims.inspectorA);
  const bad = draft('alice', 'orgA');
  delete bad.unitId;
  await assertFails(setDoc(doc(db, 'inspections/newInsp3'), bad));
});

test('inspector cannot create with workflowStatus != draft', async () => {
  const db = await asUser('alice', claims.inspectorA);
  const bad = { ...draft('alice', 'orgA'), workflowStatus: 'signed' };
  await assertFails(setDoc(doc(db, 'inspections/newInsp4'), bad));
});

test('inspector cannot create with isFinal=true', async () => {
  const db = await asUser('alice', claims.inspectorA);
  const bad = { ...draft('alice', 'orgA'), isFinal: true };
  await assertFails(setDoc(doc(db, 'inspections/newInsp5'), bad));
});

test('inspector cannot forge createdBy', async () => {
  const db = await asUser('alice', claims.inspectorA);
  const bad = { ...draft('alice', 'orgA'), createdBy: 'bob' };
  await assertFails(setDoc(doc(db, 'inspections/newInsp6'), bad));
});

test('inspector cannot create in another org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  const bad = draft('alice', 'orgB');
  await assertFails(setDoc(doc(db, 'inspections/newInsp7'), bad));
});

// ─── update ─────────────────────────────────────────────────────────────
test('inspector can update a draft (status stays draft — autosave)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(updateDoc(doc(db, 'inspections/insp_orgA_upd'), { workflowStatus: 'draft', inspectedBy: 'alice' }));
});

test('inspector can submit a draft (draft -> submitted)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(updateDoc(doc(db, 'inspections/insp_orgA_submit'), { workflowStatus: 'submitted' }));
});

// P2 #1 (2026-06-20) — workflowStatus must be a known enum value. (This test used
// to assert an arbitrary 'in_progress' status UPDATE *succeeds* — that was the bug.)
test('inspector CANNOT set an unknown workflowStatus', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'inspections/insp_orgA_badst'), { workflowStatus: 'in_progress' }));
});

// P2 #1 — a clean PASSED signed report cannot be forged straight from draft; it
// must travel draft -> submitted -> signed (submit computes the real result). The
// only legitimate one-step draft -> signed is Force-Not-Pass (sign.mode set).
test('inspector CANNOT forge draft -> signed (skipping submit)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'inspections/insp_orgA_forge'), {
    workflowStatus: 'signed', isFinal: true, lockedAt: Date.now(), lockedBy: 'alice',
  }));
});

test('inspector CAN close draft -> signed via Force-Not-Pass (sign.mode set)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(updateDoc(doc(db, 'inspections/insp_orgA_fnp'), {
    workflowStatus: 'signed', isFinal: true, lockedAt: Date.now(), lockedBy: 'alice',
    sign: { mode: 'not_pass_force' },
  }));
});

test('inspector cannot change organizationId during update (tenant-jump)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'inspections/insp_orgA'), { organizationId: 'orgB' }));
});

test('inspector can lock inspection (isFinal=true) with lockedAt + lockedBy', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(updateDoc(doc(db, 'inspections/insp_orgA_lock1'), {
    isFinal: true,
    lockedAt: Date.now(),
    lockedBy: 'alice',
  }));
});

test('inspector cannot lock inspection without lockedAt + lockedBy', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'inspections/insp_orgA_lock2'), { isFinal: true }));
});

test('member from other org cannot update inspection', async () => {
  const db = await asUser('mallory', claims.inspectorB);
  await assertFails(updateDoc(doc(db, 'inspections/insp_orgA'), { workflowStatus: 'in_progress' }));
});

// ─── delete ─────────────────────────────────────────────────────────────
test('no client can delete inspection (admin included)', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'inspections/insp_orgA')));
});
