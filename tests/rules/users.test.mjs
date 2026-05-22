// Rule tests — /users/{uid}
// See firestore.rules lines 165-188.

import { test, before, after, beforeEach } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { asUser, asGuest, seed, clearAll, cleanupEnv, claims } from './_harness.mjs';

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'users/alice'),   { organizationId: 'orgA', role: 'inspector' });
    await setDoc(doc(db, 'users/bob'),     { organizationId: 'orgA', role: 'manager'   });
    await setDoc(doc(db, 'users/charlie'), { organizationId: 'orgB', role: 'inspector' });
    await setDoc(doc(db, 'users/pending'), { pendingApproval: true });
  });
});

after(cleanupEnv);

test('guest cannot read any user profile', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'users/alice')));
});

test('user can read own profile (even without org claim)', async () => {
  const db = await asUser('alice', claims.bare);
  await assertSucceeds(getDoc(doc(db, 'users/alice')));
});

test('inspector cannot read another user profile in same org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'users/bob')));
});

test('manager (non-admin) cannot read another user profile', async () => {
  const db = await asUser('bob', claims.managerA);
  await assertFails(getDoc(doc(db, 'users/alice')));
});

test('admin can read user profile in own org', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertSucceeds(getDoc(doc(db, 'users/alice')));
});

test('admin cannot read user profile in DIFFERENT org', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertFails(getDoc(doc(db, 'users/charlie')));
});

test('admin can read pendingApproval user (no org yet)', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertSucceeds(getDoc(doc(db, 'users/pending')));
});

test('inspector cannot list /users collection', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDocs(collection(db, 'users')));
});

test('admin can list /users collection', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertSucceeds(getDocs(collection(db, 'users')));
});

test('no client can create /users/{uid} (cloud-functions only)', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertFails(setDoc(doc(db, 'users/newGuy'), { organizationId: 'orgA', role: 'inspector' }));
});

test('no client can update /users/{uid}', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertFails(updateDoc(doc(db, 'users/alice'), { role: 'admin' }));
});

test('no client can delete /users/{uid}', async () => {
  const db = await asUser('adminUid', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'users/alice')));
});
