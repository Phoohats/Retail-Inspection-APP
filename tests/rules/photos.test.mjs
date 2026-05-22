// Firestore-rules unit tests — photos collection
// Phase 11.2 follow-up. Run via: npm run check:rules
//
// /photos/{photoId} is read-only from clients — write paths flow through
// cloudFn_uploadPhotoMetadata after the binary lands in Cloud Storage.
// Important: this collection holds POINTERS to Storage objects + their
// inspection/defect linkage; the binary security is handled by
// storage.rules separately. These tests cover the Firestore side only.

import { test, before, after } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
} from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

after(async () => { await cleanupEnv(); });

const validPhoto = (orgId) => ({
  inspectionId: 'insp_x',
  itemId: 'item_y',
  storagePath: `orgs/${orgId}/photos/x.jpg`,
  uploadedBy: 'alice',
  uploadedAt: Date.now(),
  organizationId: orgId,
});

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'photos/photo_orgA'), validPhoto('orgA'));
    await setDoc(doc(db, 'photos/photo_orgB'), validPhoto('orgB'));
  });
});

// ─────────────────────── read ───────────────────────

test('guest cannot read photo metadata', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'photos/photo_orgA')));
});

test('inspector can read photo metadata in own org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'photos/photo_orgA')));
});

test('inspector cannot read photo metadata in OTHER org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'photos/photo_orgB')));
});

test('REGRESSION: no-claim caller cannot read photo metadata', async () => {
  // Phase 11.1 empty-org trap regression coverage for the photos collection.
  const db = await asUser('ghost', claims.noOrg);
  await assertFails(getDoc(doc(db, 'photos/photo_orgA')));
});

// ─────────────────────── write (always denied from clients) ───────────────────────

test('no client can create photo metadata (cloud-function only)', async () => {
  const db = await asUser('alice', claims.adminA);
  await assertFails(setDoc(doc(db, 'photos/photo_new'), validPhoto('orgA')));
});

test('no client can update photo metadata', async () => {
  const db = await asUser('alice', claims.adminA);
  await assertFails(updateDoc(doc(db, 'photos/photo_orgA'),
    { uploadedBy: 'tampered' }));
});

test('no client can delete photo metadata', async () => {
  const db = await asUser('alice', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'photos/photo_orgA')));
});
