// Firestore-rules unit tests — projectMembers collection
// Phase 11.2 follow-up. Run via: npm run check:rules

import { test, before, after } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
} from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

after(async () => { await cleanupEnv(); });

const validMember = (orgId) => ({
  projectId: 'p1',
  uid: 'memberUid',
  role: 'inspector',
  organizationId: orgId,
});

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'projectMembers/pm_orgA'),        validMember('orgA'));
    await setDoc(doc(db, 'projectMembers/pm_orgA_update'), validMember('orgA'));
    await setDoc(doc(db, 'projectMembers/pm_orgB'),        validMember('orgB'));
  });
});

// ─────────────────────── read ───────────────────────

test('guest cannot read project member', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'projectMembers/pm_orgA')));
});

test('inspector can read project member in own org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'projectMembers/pm_orgA')));
});

test('inspector cannot read project member in OTHER org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'projectMembers/pm_orgB')));
});

// ─────────────────────── create / update ───────────────────────

test('manager can create project member in own org', async () => {
  const db = await asUser('managerUid', claims.managerA);
  await assertSucceeds(setDoc(doc(db, 'projectMembers/pm_new'),
    validMember('orgA')));
});

test('inspector (non-manager) cannot create project member', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'projectMembers/pm_inspector'),
    validMember('orgA')));
});

test('manager cannot create project member in another org', async () => {
  const db = await asUser('managerUid', claims.managerA);
  await assertFails(setDoc(doc(db, 'projectMembers/pm_crossorg'),
    validMember('orgB')));
});

test('manager can update project member in own org', async () => {
  const db = await asUser('managerUid', claims.managerA);
  await assertSucceeds(updateDoc(doc(db, 'projectMembers/pm_orgA_update'),
    { role: 'manager' }));
});

// ─────────────────────── delete (always denied) ───────────────────────

test('admin cannot delete project member (allow delete: if false)', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'projectMembers/pm_orgA')));
});
