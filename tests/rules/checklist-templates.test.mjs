// Firestore-rules unit tests — checklistTemplates + versions
// Phase 11.1 follow-up #3. Run via: npm run check:rules
//
// Templates are SYSTEM-LEVEL: read is `isAuthed()` (any signed-in
// tenant member), writes are `isAdmin()`. There's no org-scoping —
// templates are shared across tenants by design. The /versions/ sub-
// collection is even stricter: create=admin, update=delete=false
// (immutable history).

import { test, before, after } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
} from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

after(async () => { await cleanupEnv(); });

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'checklistTemplates/tmpl_v1'), {
      name: 'Retail unit handover',
      version: 1,
      itemCount: 25,
    });
    await setDoc(doc(db, 'checklistTemplates/tmpl_v1/versions/v1'), {
      version: 1,
      items: [{ id: 'i1', label: 'Door' }],
      publishedAt: Date.now(),
    });
  });
});

// ─────────────────────── read (any signed-in user) ───────────────────────

test('guest cannot read template', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'checklistTemplates/tmpl_v1')));
});

test('inspector can read template', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'checklistTemplates/tmpl_v1')));
});

test('inspector from OTHER org can also read template (system-level)', async () => {
  // Templates are intentionally cross-tenant readable — this is the
  // documented design. Verified here so a future "tighten everything
  // to sameOrg" refactor surfaces this as a deliberate test failure.
  const db = await asUser('bob', claims.inspectorB);
  await assertSucceeds(getDoc(doc(db, 'checklistTemplates/tmpl_v1')));
});

// ─────────────────────── write (admin only) ───────────────────────

test('inspector cannot create template (admin-only)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'checklistTemplates/tmpl_new'),
    { name: 'New', version: 1, itemCount: 5 }));
});

test('manager (non-admin) cannot create template', async () => {
  const db = await asUser('alice', claims.managerA);
  await assertFails(setDoc(doc(db, 'checklistTemplates/tmpl_new'),
    { name: 'New', version: 1, itemCount: 5 }));
});

test('admin can create template', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertSucceeds(setDoc(doc(db, 'checklistTemplates/tmpl_admin_new'),
    { name: 'New', version: 1, itemCount: 5 }));
});

test('admin can update template', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertSucceeds(updateDoc(doc(db, 'checklistTemplates/tmpl_v1'),
    { itemCount: 26 }));
});

test('admin cannot delete template (allow delete: if false)', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'checklistTemplates/tmpl_v1')));
});

// ─────────────────────── versions subcollection (immutable) ───────────────────────

test('inspector can read template version', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'checklistTemplates/tmpl_v1/versions/v1')));
});

test('admin can create new template version', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertSucceeds(setDoc(doc(db, 'checklistTemplates/tmpl_v1/versions/v2'),
    { version: 2, items: [], publishedAt: Date.now() }));
});

test('admin cannot update template version (immutable)', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(updateDoc(doc(db, 'checklistTemplates/tmpl_v1/versions/v1'),
    { version: 99 }));
});

test('admin cannot delete template version (immutable)', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'checklistTemplates/tmpl_v1/versions/v1')));
});
