// Firestore-rules unit tests — tenants collection (Phase B 2026-05-22)
//
// /tenants/{orgId} holds per-tenant metadata used by cloudFn_approveUser
// for default-role auto-fill. Access policy:
//   - get:    developer OR admin within their own org
//   - list:   developer only
//   - write:  developer only (admins cannot self-modify their tier)
//   - delete: nobody
//
// Run via: npm run check:rules

import { test, before, after } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs,
} from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

after(async () => { await cleanupEnv(); });

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'tenants/orgA'), {
      name: 'Anvinest Retail',
      package: 'starter',
      defaultRole: 'inspector',
      maxUsers: { inspector: 50, manager: 5, admin: 2 },
    });
    await setDoc(doc(db, 'tenants/orgB'), {
      name: 'OrgB Co.',
      package: 'pro',
      defaultRole: 'inspector',
      maxUsers: { inspector: 100, manager: 10, admin: 5 },
    });
  });
});

// ─────────────────────── get (single-doc read) ───────────────────────

test('guest cannot read tenant doc', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'tenants/orgA')));
});

test('inspector cannot read tenant doc (admin-only within org)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'tenants/orgA')));
});

test('admin can read own org tenant doc', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertSucceeds(getDoc(doc(db, 'tenants/orgA')));
});

test('admin cannot read FOREIGN org tenant doc', async () => {
  // Other tenants' billing info is platform-private.
  const db = await asUser('admin1', claims.adminA);
  await assertFails(getDoc(doc(db, 'tenants/orgB')));
});

test('developer can read any tenant doc', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(getDoc(doc(db, 'tenants/orgA')));
  await assertSucceeds(getDoc(doc(db, 'tenants/orgB')));
});

// ─────────────────────── list (collection query) ───────────────────────

test('admin cannot list tenants (would expose other orgs)', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(getDocs(collection(db, 'tenants')));
});

test('developer can list tenants', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(getDocs(collection(db, 'tenants')));
});

// ─────────────────────── write ───────────────────────

test('admin cannot edit own tenant doc (developer-only)', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(updateDoc(doc(db, 'tenants/orgA'), { package: 'enterprise' }));
});

test('developer can update tenant package', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(updateDoc(doc(db, 'tenants/orgA'), {
    package: 'pro',
    defaultRole: 'inspector',
  }));
});

test('developer can create a new tenant', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(setDoc(doc(db, 'tenants/orgC_new'), {
    name: 'OrgC New',
    package: 'starter',
    defaultRole: 'inspector',
  }));
});

test('developer cannot delete a tenant (allow delete: if false)', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertFails(deleteDoc(doc(db, 'tenants/orgA')));
});

// ───────────────────── tenant-scoped branding ─────────────────────

test('admin can read and write own tenant branding', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertSucceeds(setDoc(doc(db, 'tenants/orgA/config/branding'), {
    companyNameEn: 'Org A',
    primary: '#2C7D7B',
  }));
  await assertSucceeds(getDoc(doc(db, 'tenants/orgA/config/branding')));
});

test('admin cannot read or write foreign tenant branding', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(getDoc(doc(db, 'tenants/orgB/config/branding')));
  await assertFails(setDoc(doc(db, 'tenants/orgB/config/branding'), {
    companyNameEn: 'Org B',
  }));
});

test('developer can read and write any tenant branding', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(setDoc(doc(db, 'tenants/orgB/config/branding'), {
    companyNameEn: 'Org B',
    primary: '#0D1D3D',
  }));
  await assertSucceeds(getDoc(doc(db, 'tenants/orgB/config/branding')));
});
