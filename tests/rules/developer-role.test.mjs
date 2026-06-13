// Firestore-rules unit tests — Developer system role (Phase A 2026-05-22)
//
// Developer is an additive flag (`developer: true`) on the auth token
// that bypasses the per-tenant org check at every Firestore rule that
// uses sameOrg() / creatingInOwnOrg(). The user still carries their
// usual organizationId + role claims for normal in-org operations.
//
// This suite exercises the bypass + the boundaries that survive it.
// Tenants collection rules are tested separately in tenants.test.mjs.
//
// Run via: npm run check:rules

import { test, before, after } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
} from 'firebase/firestore';
import { asUser, asGuest, seed, cleanupEnv, claims } from './_harness.mjs';

after(async () => { await cleanupEnv(); });

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, 'inspections/insp_orgA_dev'), {
      unitId: 'u', projectId: 'p', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: 'orgA', createdBy: 'alice',
    });
    await setDoc(doc(db, 'inspections/insp_orgB_dev'), {
      unitId: 'u', projectId: 'p', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: 'orgB', createdBy: 'mallory',
    });
    await setDoc(doc(db, 'defects/def_orgB_dev'), {
      unitId: 'u', projectId: 'p', inspectionId: 'i', itemId: 'it',
      severity: 'minor', status: 'open',
      organizationId: 'orgB', createdBy: 'mallory',
    });
    await setDoc(doc(db, 'auditLogs/log_orgB_dev'), {
      action: 'inspection.lock', actor: 'mallory',
      target: 'inspections/insp_orgB_dev', at: Date.now(),
      organizationId: 'orgB',
    });
    await setDoc(doc(db, 'users/user_orgB_dev'), {
      uid: 'user_orgB_dev', email: 'someone@orgb.example',
      organizationId: 'orgB', role: 'inspector', pendingApproval: false,
    });
    await setDoc(doc(db, 'inspections/insp_anvinest_canonical'), {
      unitId: 'u', projectId: 'p', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: 'org_anvinest', createdBy: 'anvinest',
    });
    await setDoc(doc(db, 'tenants/org_anvinest/config/branding'), {
      organizationId: 'org_anvinest', companyNameEn: 'Anvinest Co.,Ltd',
    });
  });
});

// ─────────────────────── cross-tenant reads (allow) ───────────────────────

test('developer can read inspection in a foreign org', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgB_dev')));
});

test('Builtflow account (with developer claim) can read inspection in a foreign org', async () => {
  // org_builtflow accounts always carry developer:true (provisioning invariant);
  // it's the CLAIM that grants the cross-tenant read, not the org membership.
  const db = await asUser('builtflowAdmin', claims.builtflowAdmin);
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgB_dev')));
});

test('DECOUPLE: org_builtflow membership WITHOUT developer claim CANNOT cross tenants', async () => {
  // The amplifier fix (2026-06-13): isDeveloper() no longer treats
  // org == org_builtflow as platform admin. A token that is merely
  // {role:'admin', org:'org_builtflow'} (no developer:true / role:developer)
  // must be denied a foreign-org read, same as any other tenant admin.
  const db = await asUser('bfNoDev', claims.builtflowNoDevClaim);
  await assertFails(getDoc(doc(db, 'inspections/insp_orgB_dev')));
});

test('role=developer can read inspection in a foreign org', async () => {
  const db = await asUser('developerRole', claims.developerRole);
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgB_dev')));
});

test('developer can read defect in a foreign org', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(getDoc(doc(db, 'defects/def_orgB_dev')));
});

test('developer can read audit log in a foreign org', async () => {
  // Audit logs are normally manager-only same-org. Developer crosses
  // both boundaries (role + tenant).
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(getDoc(doc(db, 'auditLogs/log_orgB_dev')));
});

test('developer with NO organizationId claim can still read tenant docs', async () => {
  // The "bare" developer profile — only `developer: true`, no org/role.
  // Tests that isDeveloper() short-circuits BEFORE the empty-org guard.
  const db = await asUser('devBare', claims.developerBare);
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgA_dev')));
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_orgB_dev')));
});

// ─────────────────────── cross-tenant writes (allow) ───────────────────────

test('developer can create inspection in a foreign org', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(setDoc(doc(db, 'inspections/insp_dev_crossorg'), {
    unitId: 'u', projectId: 'p', templateId: 't', templateVersionId: 'tv',
    round: 1, workflowStatus: 'draft', isFinal: false,
    organizationId: 'orgB',           // ← target a foreign org
    createdBy: 'devUser',
  }));
});

test('developer can update a foreign-org inspection (override notChangingOrg too)', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(updateDoc(doc(db, 'inspections/insp_orgB_dev'), {
    workflowStatus: 'submitted',
  }));
});

// ─────────────────────── boundaries that stay enforced ───────────────────────

test('developer flag does NOT bypass workflow guards (isFinal lock)', async () => {
  // Even a developer must supply lockedAt + lockedBy when flipping
  // isFinal to true. The rule guard is per-doc semantic, not tenant
  // boundary, so it survives the developer bypass.
  const db = await asUser('devUser', claims.developerA);
  await assertFails(updateDoc(doc(db, 'inspections/insp_orgB_dev'), {
    isFinal: true,           // missing lockedAt + lockedBy
  }));
});

test('developer can lock a foreign-org inspection when guard satisfied', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(updateDoc(doc(db, 'inspections/insp_orgB_dev'), {
    isFinal: true,
    lockedAt: Date.now(),
    lockedBy: 'devUser',
  }));
});

test('developer still cannot delete inspections (allow delete: if false)', async () => {
  // Workflow / immutability rules are absolute — developer bypass
  // doesn't punch through `allow delete: if false`.
  const db = await asUser('devUser', claims.developerA);
  await assertFails(deleteDoc(doc(db, 'inspections/insp_orgA_dev')));
});

test('developer still cannot delete audit logs', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertFails(deleteDoc(doc(db, 'auditLogs/log_orgB_dev')));
});

// ─────────────────────── developer's normal in-org powers ───────────────────────

test('developer also retains in-org admin powers (read any user profile)', async () => {
  const db = await asUser('devUser', claims.developerA);
  await assertSucceeds(getDoc(doc(db, 'users/user_orgB_dev')));
});

test('non-developer cannot read foreign-org inspection even with admin role', async () => {
  // Sanity check that developer bypass is gated by the flag, not by
  // admin role alone. orgA admin should still be blocked from orgB.
  const db = await asUser('alice', claims.adminA);
  await assertFails(getDoc(doc(db, 'inspections/insp_orgB_dev')));
});

test('legacy Anvinest alias claim can read canonical Anvinest data and branding', async () => {
  const db = await asUser('anvAliasAdmin', claims.anvinestAliasAdmin);
  await assertSucceeds(getDoc(doc(db, 'inspections/insp_anvinest_canonical')));
  await assertSucceeds(getDoc(doc(db, 'tenants/org_anvinest/config/branding')));
});
