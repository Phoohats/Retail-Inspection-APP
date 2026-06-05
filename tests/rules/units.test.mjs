// Firestore-rules unit tests — units collection + pii subcollection
// Phase 11.2 follow-up. Run via: npm run check:rules

import { test, before, after } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
} from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

after(async () => { await cleanupEnv(); });

// Required keys for a valid /units/{id} create per firestore.rules:96-101
const validUnit = (orgId, createdBy = 'inspectorUid') => ({
  projectId: 'p1',
  unitNumber: 'A-101',
  status: 'pending',
  organizationId: orgId,
  createdBy,
});

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'units/unit_orgA'),       validUnit('orgA'));
    await setDoc(doc(db, 'units/unit_orgA_update'),validUnit('orgA'));
    await setDoc(doc(db, 'units/unit_orgA_del1'),  validUnit('orgA'));
    await setDoc(doc(db, 'units/unit_orgA_del2'),  validUnit('orgA'));
    await setDoc(doc(db, 'units/unit_orgB'),       validUnit('orgB', 'inspectorB'));
    // PII subdocs
    await setDoc(doc(db, 'units/unit_orgA/pii/contact'),
      { phone: '0810000000', email: 'a@b.c' });
    await setDoc(doc(db, 'units/unit_orgB/pii/contact'),
      { phone: '0810000001', email: 'b@b.c' });
    // Phase 3a — plan pins. Access is gated on the PARENT UNIT's org, NOT
    // the pin's own organizationId field. The orgB pin below is a
    // MALICIOUS/STALE doc: it lies (organizationId:'orgA') while living
    // under an orgB unit — the rule must still deny an orgA caller.
    await setDoc(doc(db, 'units/unit_orgA/planPins/item_i1__inst_self'),
      { x: 0.4, y: 0.6, itemId: 'i1', organizationId: 'orgA', createdBy: 'inspectorUid' });
    await setDoc(doc(db, 'units/unit_orgB/planPins/item_stale__inst_self'),
      { x: 0.4, y: 0.6, itemId: 'i1', organizationId: 'orgA', createdBy: 'attacker' });
  });
});

// Required keys for a valid plan pin per firestore.rules planPins
const validPin = (orgId, createdBy = 'inspectorUid') => ({
  x: 0.5, y: 0.5, itemId: 'i1', instId: '', organizationId: orgId, createdBy,
});
const PIN = 'units/unit_orgA/planPins';
const PIN_B = 'units/unit_orgB/planPins';

// ─────────────────────── read ───────────────────────

test('guest cannot read unit', async () => {
  const db = await asGuest();
  await assertFails(getDoc(doc(db, 'units/unit_orgA')));
});

test('inspector can read unit in own org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, 'units/unit_orgA')));
});

test('inspector cannot read unit in OTHER org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'units/unit_orgB')));
});

// ─────────────────────── create ───────────────────────

test('inspector can create valid unit', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertSucceeds(setDoc(doc(db, 'units/new_unit_ok'),
    validUnit('orgA', 'inspectorUid')));
});

test('inspector cannot create unit missing required key (unitNumber)', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'units/new_unit_missing'), {
    projectId: 'p1',
    status: 'pending',
    organizationId: 'orgA',
    createdBy: 'inspectorUid',
  }));
});

test('inspector cannot create unit with status != "pending"', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'units/new_unit_bad_status'), {
    ...validUnit('orgA', 'inspectorUid'),
    status: 'active',
  }));
});

test('inspector cannot forge createdBy', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'units/new_unit_forged'),
    validUnit('orgA', 'someoneElse')));
});

test('inspector cannot create unit in another org', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'units/new_unit_crossorg'),
    validUnit('orgB', 'inspectorUid')));
});

test('contractor cannot create unit (isInspector check)', async () => {
  const db = await asUser('cu', claims.contractorA);
  await assertFails(setDoc(doc(db, 'units/new_unit_contractor'),
    validUnit('orgA', 'cu')));
});

// 2026-05-31 — regression for the "Add room — Missing or insufficient
// permissions" failure. Two parts:
//  (a) a role:'developer' token must pass isInspector() (the f8d1cf6 fix —
//      developers impersonating a tenant via the dev switcher can create);
//  (b) the client must send createdBy == auth.uid, NOT the leftover
//      "public-link-user" id (the _currentUid auth-first fix). createdBy
//      != callerUid() must be rejected.
test('role=developer can create a unit (isInspector developer bypass + createdBy==uid)', async () => {
  const db = await asUser('devUser', claims.developerRole);
  await assertSucceeds(setDoc(doc(db, 'units/new_unit_dev'),
    validUnit('orgA', 'devUser')));
});

test('cannot create unit with leftover public-link-user id (createdBy != auth uid)', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertFails(setDoc(doc(db, 'units/new_unit_publiclink'),
    validUnit('orgA', 'public-link-user')));
});

// ─────────────────────── update ───────────────────────

test('inspector can update unit in own org', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(updateDoc(doc(db, 'units/unit_orgA_update'),
    { status: 'active' }));
});

test('inspector cannot change organizationId (tenant jump)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, 'units/unit_orgA_update'),
    { organizationId: 'orgB' }));
});

test('inspector from other org cannot update unit', async () => {
  const db = await asUser('mallory', claims.inspectorB);
  await assertFails(updateDoc(doc(db, 'units/unit_orgA_update'),
    { status: 'active' }));
});

// ─────────────────────── delete ───────────────────────

test('inspector cannot delete unit (admin-only)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(deleteDoc(doc(db, 'units/unit_orgA_del1')));
});

test('admin can hard-delete unit in own org', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertSucceeds(deleteDoc(doc(db, 'units/unit_orgA_del1')));
});

test('admin cannot hard-delete unit in OTHER org', async () => {
  const db = await asUser('admin1', claims.adminA);
  await assertFails(deleteDoc(doc(db, 'units/unit_orgB')));
});

// ─────────────────────── pii subcollection ───────────────────────
// firestore.rules:106-111 — manager-only, gated through the PARENT
// unit's organizationId (extra get() per request). Inspectors must NOT
// see PII even in their own org.

test('inspector cannot read unit PII (manager-only)', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'units/unit_orgA/pii/contact')));
});

test('manager can read unit PII in own org', async () => {
  const db = await asUser('alice', claims.managerA);
  await assertSucceeds(getDoc(doc(db, 'units/unit_orgA/pii/contact')));
});

test('manager from OTHER org cannot read unit PII', async () => {
  const db = await asUser('bob', { organizationId: 'orgB', role: 'manager' });
  await assertFails(getDoc(doc(db, 'units/unit_orgA/pii/contact')));
});

// ─────────────────────── planPins subcollection (Phase 3a) ───────────────
// Access is gated on the PARENT UNIT's org via get() (NOT the pin's own
// organizationId field — Codex NO-GO fix). A cross-org caller cannot touch
// pins under another tenant's unit even by forging/lying about the child's
// organizationId. Pins are UI annotations → inspector+ may HARD-delete.
const STALE = PIN_B + '/item_stale__inst_self';   // lives under unit_orgB, lies org:'orgA'

test('inspector CAN create a plan pin under own-org unit', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertSucceeds(setDoc(doc(db, PIN + '/item_i2__inst_self'),
    validPin('orgA', 'inspectorUid')));
});

test('inspector cannot forge createdBy on a pin', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertFails(setDoc(doc(db, PIN + '/item_i3__inst_self'),
    validPin('orgA', 'someoneElse')));
});

// Codex #1 — path pollution: orgA caller cannot create a pin under an orgB
// unit EVEN by setting payload.organizationId to their own org.
test('inspector CANNOT create a pin under another org unit (even with own-org payload)', async () => {
  const db = await asUser('inspectorUid', claims.inspectorA);
  await assertFails(setDoc(doc(db, PIN_B + '/item_pollute__inst_self'),
    validPin('orgA', 'inspectorUid')));   // org='orgA' but parent unit is orgB
});

test('contractor cannot create a pin (isInspector check)', async () => {
  const db = await asUser('cu', claims.contractorA);
  await assertFails(setDoc(doc(db, PIN + '/item_i4__inst_self'),
    validPin('orgA', 'cu')));
});

test('inspector can read a pin under own-org unit', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(getDoc(doc(db, PIN + '/item_i1__inst_self')));
});

// Codex #2 — stale/malicious child doc says org='orgA' but lives under an
// orgB unit; the orgA caller must still be denied read/update/delete.
test('inspector CANNOT read a cross-org pin even if child doc lies org=own', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, STALE)));
});

test('inspector CANNOT update a cross-org pin even if child doc lies org=own', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(updateDoc(doc(db, STALE), { x: 0.1 }));
});

test('inspector CANNOT delete a cross-org pin even if child doc lies org=own', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(deleteDoc(doc(db, STALE)));
});

test('inspector can update a pin under own-org unit', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(updateDoc(doc(db, PIN + '/item_i1__inst_self'), { x: 0.9, y: 0.1 }));
});

// Codex #4 — developer keeps cross-org access (isDeveloper bypass in sameOrg).
test('developer CAN create a pin under another org unit (isDeveloper bypass)', async () => {
  const db = await asUser('devUser', claims.developerRole);
  await assertSucceeds(setDoc(doc(db, PIN_B + '/item_dev__inst_self'),
    validPin('orgB', 'devUser')));
});

test('inspector CAN hard-delete a pin under own-org unit (annotation)', async () => {
  // Last — removes the own-org pin used by the read/update tests above.
  const db = await asUser('alice', claims.inspectorA);
  await assertSucceeds(deleteDoc(doc(db, PIN + '/item_i1__inst_self')));
});
