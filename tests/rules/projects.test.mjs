// Firestore-rules unit tests — projects collection
// Phase 11.2 follow-up. Run via: npm run check:rules

import { test, before, after } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
} from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

after(async () => { await cleanupEnv(); });

const validProject = (orgId, createdBy = 'managerUid') => ({
  name: 'Project Alpha',
  organizationId: orgId,
  createdBy,
});

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'projects/proj_orgA'),        validProject('orgA'));
    await setDoc(doc(db, 'projects/proj_orgA_update'), validProject('orgA'));
    await setDoc(doc(db, 'projects/proj_orgB'),        validProject('orgB', 'managerB'));
  });
});

// ─────────────────────── read ───────────────────────

test('guest cannot read project', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'projects/proj_orgA')));
});

test('inspector (non-manager) can read project in own org', async () => {
  // Read gate is just isAuthed + sameOrg — any tenant member sees projects.
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'projects/proj_orgA')));
});

test('inspector cannot read project in OTHER org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'projects/proj_orgB')));
});

// ─────────────────────── create ───────────────────────

test('manager can create project with createdBy=self', async () => {
  const db = await asUser('managerUid', claims.managerA);
  await assertSucceeds(setDoc(doc(db, 'projects/new_ok'),
    validProject('orgA', 'managerUid')));
});

test('inspector (non-manager) cannot create project', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'projects/new_inspector'),
    validProject('orgA', 'alice')));
});

test('manager cannot create project in another org', async () => {
  const db = await asUser('managerUid', claims.managerA);
  await assertFails(setDoc(doc(db, 'projects/new_crossorg'),
    validProject('orgB', 'managerUid')));
});

test('manager cannot forge createdBy', async () => {
  const db = await asUser('managerUid', claims.managerA);
  await assertFails(setDoc(doc(db, 'projects/new_forged'),
    validProject('orgA', 'someoneElse')));
});

// ─────────────────────── update ───────────────────────

test('manager can update project in own org', async () => {
  const db = await asUser('managerUid', claims.managerA);
  await assertSucceeds(updateDoc(doc(db, 'projects/proj_orgA_update'),
    { name: 'Updated Name' }));
});

test('manager cannot change organizationId (tenant jump)', async () => {
  const db = await asUser('managerUid', claims.managerA);
  await assertFails(updateDoc(doc(db, 'projects/proj_orgA_update'),
    { organizationId: 'orgB' }));
});

test('inspector (non-manager) cannot update project', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'projects/proj_orgA_update'),
    { name: 'Hijack' }));
});

// ─────────────────────── delete (always denied) ───────────────────────

test('admin cannot delete project (allow delete: if false)', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'projects/proj_orgA')));
});

// ─── 2026-06-21 regression: brand-new trial org — _ensureProject path ────────
// _ensureProject() does ref.get() before writing. For a brand-new tenant the
// project doc does NOT exist yet → resource==null → old rule:
//   sameOrg(resource.data) → sameOrg(null.data) → CEL null-pointer → DENIED
// before the write even runs.
// Fix A (rules): `resource == null || (isAuthed() && sameOrg(resource.data))`
// Fix B (client): _ensureProject payload now includes organizationId.
// These two tests pin both fixes so the regression can't re-land silently.

const trialAdminClaims = { organizationId: 'orgTrial', role: 'admin', expiresAt: 4102444800000 };

test('trial admin CAN get a non-existent project doc (null-safe rule fix)', async () => {
  const db = await asUser('trialUid', trialAdminClaims);
  // No seed — this doc genuinely does not exist. Old rule → CEL error → denied.
  // New rule → resource==null branch → allowed.
  await assertSucceeds(getDoc(doc(db, 'projects/proj_trial_nonexistent')));
});

test('trial admin CAN create a project in their own org (_ensureProject fix)', async () => {
  const db = await asUser('trialUid', trialAdminClaims);
  await assertSucceeds(setDoc(doc(db, 'projects/proj_trial_new'), {
    name: 'Trial Project',
    organizationId: 'orgTrial',
    createdBy: 'trialUid',
  }));
});
