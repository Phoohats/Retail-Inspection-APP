// Rule tests — cross-cutting org isolation + Phase 2.5 CEL regression.
//
// These are the regression tests for the 8-layer bug fixed in commit
// e847611 (2026-05-22). They guard against:
//   • the killer `expiresAt` CEL trap (missing claim must NOT lock users out)
//   • missing `organizationId` claim silently passing tenant checks
//   • missing `role` claim accidentally granting inspector privileges
//   • cross-org reads/writes (tenant jump)

import { test, before, after } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { asUser, seed, cleanupEnv, claims } from './_harness.mjs';

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'inspections/insp_orgA'), {
      unitId: 'u', projectId: 'p', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: 'orgA', createdBy: 'alice',
    });
    await setDoc(doc(db, 'defects/def_orgB'), {
      unitId: 'u', projectId: 'p', inspectionId: 'i', itemId: 'it',
      severity: 'minor', status: 'open',
      organizationId: 'orgB', createdBy: 'mallory',
    });
    // Doc with organizationId='' — the "null-org" pollution that pre-Phase-11.1
    // rules let no-claim users access. After the fix, even this doc is
    // unreachable from a no-claim caller.
    await setDoc(doc(db, 'inspections/insp_emptyOrg'), {
      unitId: 'u', projectId: 'p', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: '', createdBy: 'ghost',
    });
    await setDoc(doc(db, 'config/branding'), { primary: '#000', organizationId: 'orgA' });
  });
});

after(cleanupEnv);

// ─── expiresAt CEL regression (Phase 2.5 killer bug) ────────────────────
test('REGRESSION: token without expiresAt claim still permits reads (lifetime default)', async () => {
  // The original bug: `token.expiresAt == null` returned false when the
  // claim was missing (because missing != null in CEL), making isAuthed()
  // fail and blocking every legitimately-signed-in admin/inspector.
  const db = await asUser('alice', claims.inspectorA);   // no expiresAt set
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgA')));
});

test('token with expiresAt=0 permits reads (lifetime sentinel)', async () => {
  const db = await asUser('alice', { ...claims.inspectorA, expiresAt: 0 });
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgA')));
});

test('token with expiresAt in the future permits reads', async () => {
  const future = Date.now() + 60_000;
  const db = await asUser('alice', { ...claims.inspectorA, expiresAt: future });
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgA')));
});

test('token with expiresAt in the past blocks reads', async () => {
  const past = Date.now() - 60_000;
  const db = await asUser('alice', { ...claims.inspectorA, expiresAt: past });
  await assertFails(getDoc(doc(db, 'inspections/insp_orgA')));
});

// ─── missing organizationId claim ───────────────────────────────────────
test('signed-in user with NO organizationId claim cannot read tenant docs', async () => {
  // callerOrg() returns '' (default), so sameOrg() compares '' != 'orgA' → deny.
  const db = await asUser('ghost', claims.noOrg);
  await assertFails(getDoc(doc(db, 'inspections/insp_orgA')));
});

test('signed-in user with NO organizationId claim cannot create tenant docs', async () => {
  // Phase 11.1 finding: pre-fix this succeeded because callerOrg()
  // defaults to '' and '' != null was true; the rule now compares
  // against '' so missing-claim writers are rejected.
  const db = await asUser('ghost', claims.noOrg);
  await assertFails(setDoc(doc(db, 'inspections/newInsp_noorg'), {
    unitId: 'u', projectId: 'p', templateId: 't', templateVersionId: 'tv',
    round: 1, workflowStatus: 'draft', isFinal: false,
    organizationId: '', createdBy: 'ghost',
  }));
});

test('signed-in user with NO organizationId claim cannot read empty-org tenant docs', async () => {
  // Counterpart to the create rule: sameOrg() must also reject the
  // ''==='' case so pre-existing null-org pollution stays unreadable.
  const db = await asUser('ghost', claims.noOrg);
  await assertFails(getDoc(doc(db, 'inspections/insp_emptyOrg')));
});

// ─── missing role claim ─────────────────────────────────────────────────
test('signed-in user with NO role claim defaults to viewer (cannot create inspection)', async () => {
  // callerRole() returns 'viewer' (default), so isInspector() is false.
  const db = await asUser('viewer', claims.noRole);
  await assertFails(setDoc(doc(db, 'inspections/newInsp_norole'), {
    unitId: 'u', projectId: 'p', templateId: 't', templateVersionId: 'tv',
    round: 1, workflowStatus: 'draft', isFinal: false,
    organizationId: 'orgA', createdBy: 'viewer',
  }));
});

test('signed-in user with NO role claim CAN still read tenant docs in own org', async () => {
  // sameOrg only needs callerOrg() == doc.organizationId — reads are open
  // to any role inside the tenant.
  const db = await asUser('viewer', claims.noRole);
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgA')));
});

// ─── bare token (no claims at all) ──────────────────────────────────────
test('signed-in user with NO claims cannot read tenant docs', async () => {
  const db = await asUser('bare', claims.bare);
  await assertFails(getDoc(doc(db, 'inspections/insp_orgA')));
});

test('signed-in user with NO claims CAN read system-wide config (branding etc.)', async () => {
  // Branding has `allow read: if isAuthed()` with no org check — system default.
  const db = await asUser('bare', claims.bare);
  await assertSucceeds(getDoc(doc(db, 'config/branding')));
});

// ─── cross-org isolation ────────────────────────────────────────────────
test('orgA member cannot read orgB defect', async () => {
  const db = await asUser('alice', claims.inspectorA);
  await assertFails(getDoc(doc(db, 'defects/def_orgB')));
});

test('orgB admin cannot read orgA inspection', async () => {
  const db = await asUser('madmin', claims.adminB);
  await assertFails(getDoc(doc(db, 'inspections/insp_orgA')));
});

// ─── catch-all deny ─────────────────────────────────────────────────────
test('unmapped collection denies all reads', async () => {
  const db = await asUser('alice', claims.adminA);
  await assertFails(getDoc(doc(db, 'randomCollection/x')));
});
