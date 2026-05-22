// Firestore-rules unit tests — auditLogs collection — Phase 11.1 follow-up
//
// /auditLogs/{logId} is the highest-stakes tenant collection: a
// cross-tenant read would leak the entire compliance trail. Test the
// full matrix of: who can read, who cannot, and that NO client can
// write (writes flow only through cloudFn_appendAuditLog).
//
// Run via: npm run check:rules

import { test, before, after } from 'node:test';
import {
  assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

after(async () => { await cleanupEnv(); });

before(async () => {
  await seed(async (db) => {
    // One audit log per tenant — exact shape used by cloudFn_appendAuditLog
    // (action / actor / target / at / organizationId).
    await setDoc(doc(db, 'auditLogs/log_orgA'), {
      action: 'inspection.lock',
      actor: 'alice',
      target: 'inspections/insp_orgA',
      at: Date.now(),
      organizationId: 'orgA',
    });
    await setDoc(doc(db, 'auditLogs/log_orgB'), {
      action: 'inspection.lock',
      actor: 'mallory',
      target: 'inspections/insp_orgB',
      at: Date.now(),
      organizationId: 'orgB',
    });
  });
});

// ─────────────────────────── read ───────────────────────────

test('guest cannot read audit log', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'auditLogs/log_orgA')));
});

test('inspector (non-manager) cannot read audit log in own org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'auditLogs/log_orgA')));
});

test('manager can read audit log in own org', async () => {
  const db = await asUser('alice', claims.managerA);
  await assertSucceeds(getDoc(doc(db, 'auditLogs/log_orgA')));
});

test('admin can read audit log in own org', async () => {
  const db = await asUser('alice', claims.adminA);
  await assertSucceeds(getDoc(doc(db, 'auditLogs/log_orgA')));
});

test('manager from OTHER org cannot read audit log (worst-case leak)', async () => {
  // The blast radius this test guards: a cross-tenant audit-log read
  // would expose every action ever taken in another company's account.
  const db = await asUser('mallory', claims.inspectorB); // promote to manager below
  await assertFails(getDoc(doc(db, 'auditLogs/log_orgA')));

  const dbB = await asUser('bob', { organizationId: 'orgB', role: 'manager' });
  await assertFails(getDoc(doc(dbB, 'auditLogs/log_orgA')));
});

test('admin from OTHER org cannot read audit log', async () => {
  const db = await asUser('carol', claims.adminB);
  await assertFails(getDoc(doc(db, 'auditLogs/log_orgA')));
});

test('REGRESSION: no-claim caller cannot read audit log', async () => {
  // Phase 11.1 finding — pre-fix sameOrg() treated '' == '' as a match.
  const db = await asUser('ghost', claims.noOrg);
  await assertFails(getDoc(doc(db, 'auditLogs/log_orgA')));
});

// ─────────────────────────── write (always deny) ───────────────────────────

test('no client can create audit log (cloud-function only)', async () => {
  const db = await asUser('alice', claims.adminA);
  await assertFails(setDoc(doc(db, 'auditLogs/new_log'), {
    action: 'inspection.lock',
    actor: 'alice',
    target: 'inspections/insp_orgA',
    at: Date.now(),
    organizationId: 'orgA',
  }));
});

test('no client can update audit log (immutable trail)', async () => {
  const db = await asUser('alice', claims.adminA);
  await assertFails(updateDoc(doc(db, 'auditLogs/log_orgA'), { action: 'tampered' }));
});

test('no client can delete audit log (immutable trail)', async () => {
  const db = await asUser('alice', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'auditLogs/log_orgA')));
});
