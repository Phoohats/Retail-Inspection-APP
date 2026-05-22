// Rule tests — /defects/{defectId}
// See firestore.rules lines 130-147.

import { test, before, after } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

function newDefect(uid, org = 'orgA') {
  return {
    unitId: 'unitX',
    projectId: 'projX',
    inspectionId: 'inspX',
    itemId: 'itemX',
    severity: 'minor',
    status: 'open',
    organizationId: org,
    createdBy: uid,
  };
}

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'defects/def_orgA'), {
      ...newDefect('alice', 'orgA'),
      isArchived: false,
    });
    await setDoc(doc(db, 'defects/def_orgB'), {
      ...newDefect('mallory', 'orgB'),
      isArchived: false,
    });
  });
});

after(cleanupEnv);

// ─── read ───────────────────────────────────────────────────────────────
test('guest cannot read defect', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'defects/def_orgA')));
});

test('member can read defect in own org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'defects/def_orgA')));
});

test('member cannot read defect in other org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'defects/def_orgB')));
});

// ─── create ─────────────────────────────────────────────────────────────
test('contractor cannot create defect (Phase 3 will widen)', async () => {
  const db = await asUser('con', claims.contractorA);
  await assertFails(setDoc(doc(db, 'defects/newDef1'), newDefect('con', 'orgA')));
});

test('inspector can create valid defect', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(setDoc(doc(db, 'defects/newDef2'), newDefect('alice', 'orgA')));
});

test('inspector cannot create defect with invalid status', async () => {
  const db = await asUser('alice', claims.inspectorA);
  const bad = { ...newDefect('alice', 'orgA'), status: 'closed' };
  await assertFails(setDoc(doc(db, 'defects/newDef3'), bad));
});

test('inspector cannot create defect missing required field', async () => {
  const db = await asUser('alice', claims.inspectorA);
  const bad = newDefect('alice', 'orgA');
  delete bad.severity;
  await assertFails(setDoc(doc(db, 'defects/newDef4'), bad));
});

test('inspector cannot create defect in other org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'defects/newDef5'), newDefect('alice', 'orgB')));
});

// ─── update ─────────────────────────────────────────────────────────────
test('inspector can update defect status', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(updateDoc(doc(db, 'defects/def_orgA'), { status: 'in_progress' }));
});

test('inspector cannot change organizationId (tenant-jump)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'defects/def_orgA'), { organizationId: 'orgB' }));
});

test('inspector cannot set isArchived from client (archive guard)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'defects/def_orgA'), { isArchived: true }));
});

test('inspector cannot set archivedBy from client', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'defects/def_orgA'), { archivedBy: 'alice' }));
});

test('cross-org update denied', async () => {
  const db = await asUser('mallory', claims.inspectorB);
  await assertFails(updateDoc(doc(db, 'defects/def_orgA'), { status: 'in_progress' }));
});

// ─── delete ─────────────────────────────────────────────────────────────
test('no client can delete defect', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'defects/def_orgA')));
});
