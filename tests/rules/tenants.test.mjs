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

// 2026-05-28 — Widened from admin-only to same-org-authed. Every
// signed-in member needs to read the tenant's subscription field so
// the PDF watermark + expiry banner can render correctly. The doc
// holds package + maxUsers + subscription only — no cross-tenant
// secrets. Write/list stays developer-only.
test('inspector can read own org tenant doc', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'tenants/orgA')));
});

test('manager can read own org tenant doc', async () => {
  const db = await asUser('mgrA', claims.managerA);
  await assertSucceeds(getDoc(doc(db, 'tenants/orgA')));
});

test('contractor can read own org tenant doc', async () => {
  const db = await asUser('contA', claims.contractorA);
  await assertSucceeds(getDoc(doc(db, 'tenants/orgA')));
});

test('admin can read own org tenant doc', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertSucceeds(getDoc(doc(db, 'tenants/orgA')));
});

test('inspector cannot read FOREIGN org tenant doc', async () => {
  // Cross-tenant isolation still holds.
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'tenants/orgB')));
});

test('admin cannot read FOREIGN org tenant doc', async () => {
  // Other tenants' billing info still platform-private to outsiders.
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

// ── promptPayId is PLATFORM-only (2026-06-07) — admins cannot set/change it ──
// Subscription-billing PromptPay must never be tenant-controlled (else a customer
// could point the "pay BuildFlow" renewal QR at their own account). Rule allows an
// admin to write branding ONLY when the doc has no promptPayId or it is unchanged.

test('admin CANNOT introduce promptPayId on own tenant branding', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(setDoc(doc(db, 'tenants/orgA/config/branding'), {
    companyNameEn: 'Org A', primary: '#2C7D7B', promptPayId: '0812345678',
  }));
});

test('admin CAN still edit branding when promptPayId is unchanged (legit edit)', async () => {
  // developer seeds a platform-set promptPayId on the tenant doc
  const devDb = await asUser('devUser', claims.developerA);
  await assertSucceeds(setDoc(doc(devDb, 'tenants/orgA/config/branding'),
    { promptPayId: '0800000000' }, { merge: true }));
  // admin edits a colour via merge — promptPayId untouched → allowed
  const db = await asUser('admin1', claims.adminA);
  await assertSucceeds(setDoc(doc(db, 'tenants/orgA/config/branding'),
    { primary: '#123456' }, { merge: true }));
});

test('admin CANNOT change an existing promptPayId', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(setDoc(doc(db, 'tenants/orgA/config/branding'),
    { promptPayId: '0999999999' }, { merge: true }));
});

test('developer CAN set/change promptPayId on tenant branding', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(setDoc(doc(db, 'tenants/orgA/config/branding'),
    { promptPayId: '0123456789' }, { merge: true }));
});
