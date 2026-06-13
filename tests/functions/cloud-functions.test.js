// Cloud Function unit tests — Phase 11.1 follow-up #4.
//
// Targets the three highest-stakes mutating functions:
//   - cloudFn_signOffInspection   (sets isFinal=true, locks the doc)
//   - cloudFn_overrideResult      (rewrites overallResult + audits)
//   - cloudFn_unlockInspection    (unlocks a final inspection)
//
// Plus a regression suite for the Phase 11.1 follow-up #4 auth fix —
// previously `roleFrom()` defaulted unauthenticated callers to `"admin"`
// so any anonymous request could mutate any inspection across tenants.
//
// Run via: npm run check:functions
//
// Setup:
//   - FIRESTORE_EMULATOR_HOST points at the started Firestore emulator
//   - firebase-functions-test wraps each onCall handler so we can drive
//     it with a synthetic `request` (data + auth) and inspect the result
//   - Firestore is seeded via admin SDK (admin path bypasses rules so
//     we can plant arbitrary tenant docs)

// IMPORTANT: env vars must be set BEFORE requiring firebase-admin.
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST
  || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT
  || 'demo-retail-functions-test';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const ftest = require('firebase-functions-test')({
  projectId: process.env.GCLOUD_PROJECT,
});

const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = admin.firestore();

// Late require — functions/index.js calls admin.initializeApp() at top
// level, so it has to be required AFTER our admin is set up to point
// at the emulator. firebase-functions-test handles the singleton dedupe.
const functions = require('../../functions/index.js');
const functionsAdmin = require('../../functions/node_modules/firebase-admin');

after(async () => {
  ftest.cleanup();
});

// Common helpers --------------------------------------------------------

const callerInspectorA   = { uid: 'alice',   token: { role: 'inspector', organizationId: 'orgA' } };
const callerManagerA     = { uid: 'manager', token: { role: 'manager',   organizationId: 'orgA' } };
const callerAdminA       = { uid: 'admin',   token: { role: 'admin',     organizationId: 'orgA' } };
// Phase A — system-level developer flag. Additive; preserves home org.
const callerDeveloperA   = { uid: 'devA',    token: { role: 'admin',     organizationId: 'orgA', developer: true } };
const callerDeveloperBare = { uid: 'devBare', token: { developer: true } };
// 2026-06-13 — platform admin is now the developer CLAIM, not org membership.
// Every legit org_builtflow account carries developer:true (provisioning
// invariant), so this fixture reflects that. A bare {admin, org_builtflow}
// WITHOUT the claim is exercised by the decouple regression test below.
const callerBuiltflowAdmin = { uid: 'builtflowAdmin', token: { role: 'admin', organizationId: 'org_builtflow', developer: true } };
const callerBuiltflowNoDevClaim = { uid: 'bfNoDev', token: { role: 'admin', organizationId: 'org_builtflow' } };
const callerDeveloperRole = { uid: 'developerRole', token: { role: 'developer', organizationId: 'org_builtflow', expiresAt: 0 } };
const callerManagerB     = { uid: 'bob',     token: { role: 'manager',   organizationId: 'orgB' } };
const callerNoOrg        = { uid: 'ghost',   token: { role: 'manager' } };           // pre-fix: passed
const callerAnonymous    = null;                                                       // pre-fix: was treated as admin
const callerWrongRole    = { uid: 'viewer',  token: { role: 'viewer',    organizationId: 'orgA' } };

function makeInspection(id, orgId, overrides = {}) {
  return db.collection('inspections').doc(id).set({
    unitId: 'u1', projectId: 'p1', templateId: 't', templateVersionId: 'tv',
    round: 1, workflowStatus: 'draft', isFinal: false,
    organizationId: orgId, createdBy: 'alice',
    items: [],
    overallResult: 'pending', overallResultSource: 'computed',
    ...overrides,
  });
}

async function expectError(promise, expectedCode) {
  try {
    await promise;
    assert.fail(`Expected error with code "${expectedCode}" but call succeeded`);
  } catch (e) {
    assert.equal(e.code, expectedCode, `expected code ${expectedCode}, got ${e.code} (${e.message})`);
  }
}

// Reset state between tests so prior locks don't leak forward.
beforeEach(async () => {
  const batch = db.batch();
  const cols = ['inspections', 'auditLogs', 'defects'];
  for (const col of cols) {
    const snap = await db.collection(col).limit(500).get();
    snap.docs.forEach((d) => batch.delete(d.ref));
  }
  await batch.commit();
});

// ═══════════════════════════════════════════════════════════════════════
// cloudFn_signOffInspection
// ═══════════════════════════════════════════════════════════════════════

const wrappedSignOff = ftest.wrap(functions.cloudFn_signOffInspection);

test('REGRESSION: anonymous caller cannot sign off inspection', async () => {
  // Pre-fix: roleFrom() returned "admin" so this succeeded silently —
  // any URL holder could lock any inspection across all tenants.
  await makeInspection('insp_pre_anon', 'orgA', { workflowStatus: 'submitted' });
  await expectError(
    wrappedSignOff({
      data: { inspectionId: 'insp_pre_anon', ownerAcceptedResult: 'pass' },
      auth: callerAnonymous,
    }),
    'unauthenticated'
  );
});

test('caller without organizationId claim cannot sign off', async () => {
  await makeInspection('insp_noorg', 'orgA', { workflowStatus: 'submitted' });
  await expectError(
    wrappedSignOff({
      data: { inspectionId: 'insp_noorg', ownerAcceptedResult: 'pass' },
      auth: callerNoOrg,
    }),
    'permission-denied'
  );
});

test('inspector role cannot sign off (manager/admin only)', async () => {
  await makeInspection('insp_role', 'orgA', { workflowStatus: 'submitted' });
  await expectError(
    wrappedSignOff({
      data: { inspectionId: 'insp_role', ownerAcceptedResult: 'pass' },
      auth: callerInspectorA,
    }),
    'permission-denied'
  );
});

test('manager from OTHER org cannot sign off (cross-tenant)', async () => {
  await makeInspection('insp_xtenant', 'orgA', { workflowStatus: 'submitted' });
  await expectError(
    wrappedSignOff({
      data: { inspectionId: 'insp_xtenant', ownerAcceptedResult: 'pass' },
      auth: callerManagerB,
    }),
    'permission-denied'
  );
});

test('manager in same org can sign off submitted inspection', async () => {
  await makeInspection('insp_ok', 'orgA', { workflowStatus: 'submitted' });
  const result = await wrappedSignOff({
    data: { inspectionId: 'insp_ok', ownerAcceptedResult: 'pass' },
    auth: callerManagerA,
  });
  assert.equal(result.success, true);
  const after = (await db.collection('inspections').doc('insp_ok').get()).data();
  assert.equal(after.isFinal, true);
  assert.equal(after.workflowStatus, 'signed');
  assert.equal(after.lockedBy, 'manager');
});

test('cannot sign off draft inspection (must be submitted first)', async () => {
  await makeInspection('insp_draft', 'orgA');
  await expectError(
    wrappedSignOff({
      data: { inspectionId: 'insp_draft', ownerAcceptedResult: 'pass' },
      auth: callerManagerA,
    }),
    'failed-precondition'
  );
});

// ═══════════════════════════════════════════════════════════════════════
// cloudFn_overrideResult
// ═══════════════════════════════════════════════════════════════════════

const wrappedOverride = ftest.wrap(functions.cloudFn_overrideResult);

test('REGRESSION: anonymous caller cannot override result', async () => {
  await makeInspection('insp_or_anon', 'orgA');
  await expectError(
    wrappedOverride({
      data: { inspectionId: 'insp_or_anon', newResult: 'pass', reason: 'attack attempt' },
      auth: callerAnonymous,
    }),
    'unauthenticated'
  );
});

test('manager from OTHER org cannot override result', async () => {
  await makeInspection('insp_or_xtenant', 'orgA');
  await expectError(
    wrappedOverride({
      data: { inspectionId: 'insp_or_xtenant', newResult: 'pass', reason: 'wrong tenant' },
      auth: callerManagerB,
    }),
    'permission-denied'
  );
});

test('manager in same org can override result + audit log stamped with org', async () => {
  await makeInspection('insp_or_ok', 'orgA');
  const result = await wrappedOverride({
    data: { inspectionId: 'insp_or_ok', newResult: 'pass', reason: 'rectified post-walk' },
    auth: callerManagerA,
  });
  assert.equal(result.success, true);
  const after = (await db.collection('inspections').doc('insp_or_ok').get()).data();
  assert.equal(after.overallResult, 'pass');
  assert.equal(after.overallResultSource, 'manager_override');
  // Audit log row exists for this inspection with our org stamped.
  const audit = await db.collection('auditLogs')
    .where('targetId', '==', 'insp_or_ok').get();
  assert.equal(audit.size, 1);
  assert.equal(audit.docs[0].data().organizationId, 'orgA');
});

test('override rejects short reason (< 10 chars)', async () => {
  await makeInspection('insp_or_shortr', 'orgA');
  await expectError(
    wrappedOverride({
      data: { inspectionId: 'insp_or_shortr', newResult: 'pass', reason: 'short' },
      auth: callerManagerA,
    }),
    'invalid-argument'
  );
});

// ═══════════════════════════════════════════════════════════════════════
// cloudFn_unlockInspection
// ═══════════════════════════════════════════════════════════════════════

const wrappedUnlock = ftest.wrap(functions.cloudFn_unlockInspection);
const LONG_REASON = 'Owner has rescinded sign-off due to documentation error.';

test('REGRESSION: anonymous caller cannot unlock inspection', async () => {
  await makeInspection('insp_un_anon', 'orgA', { isFinal: true, workflowStatus: 'signed' });
  await expectError(
    wrappedUnlock({
      data: { inspectionId: 'insp_un_anon', reason: LONG_REASON },
      auth: callerAnonymous,
    }),
    'unauthenticated'
  );
});

test('manager cannot unlock (admin-only)', async () => {
  await makeInspection('insp_un_mgr', 'orgA', { isFinal: true, workflowStatus: 'signed' });
  await expectError(
    wrappedUnlock({
      data: { inspectionId: 'insp_un_mgr', reason: LONG_REASON },
      auth: callerManagerA,
    }),
    'permission-denied'
  );
});

test('admin from OTHER org cannot unlock', async () => {
  await makeInspection('insp_un_xtenant', 'orgA', { isFinal: true, workflowStatus: 'signed' });
  await expectError(
    wrappedUnlock({
      data: { inspectionId: 'insp_un_xtenant', reason: LONG_REASON },
      auth: { uid: 'badAdmin', token: { role: 'admin', organizationId: 'orgB' } },
    }),
    'permission-denied'
  );
});

test('admin in same org can unlock a locked inspection', async () => {
  await makeInspection('insp_un_ok', 'orgA', { isFinal: true, workflowStatus: 'signed' });
  const result = await wrappedUnlock({
    data: { inspectionId: 'insp_un_ok', reason: LONG_REASON },
    auth: callerAdminA,
  });
  assert.equal(result.success, true);
  const after = (await db.collection('inspections').doc('insp_un_ok').get()).data();
  assert.equal(after.isFinal, false);
  assert.equal(after.workflowStatus, 'draft');
  assert.equal(after.lockedBy, null);
});

test('unlock rejects short reason (< 20 chars)', async () => {
  await makeInspection('insp_un_shortr', 'orgA', { isFinal: true, workflowStatus: 'signed' });
  await expectError(
    wrappedUnlock({
      data: { inspectionId: 'insp_un_shortr', reason: 'too short reason' },
      auth: callerAdminA,
    }),
    'invalid-argument'
  );
});

// ═══════════════════════════════════════════════════════════════════════
// Phase A — Developer Console: createTenant + listTenants + listUsers
// (developer-aware filtering of platform owners from per-tenant lists)
// ═══════════════════════════════════════════════════════════════════════

const wrappedCreateTenant = ftest.wrap(functions.cloudFn_createTenant);
const wrappedListTenants  = ftest.wrap(functions.cloudFn_listTenants);
const wrappedListUsers    = ftest.wrap(functions.cloudFn_listUsers);
const wrappedRequestAccess = ftest.wrap(functions.cloudFn_requestAccess);
const wrappedApproveUser = ftest.wrap(functions.cloudFn_approveUser);
const wrappedUpdateUserRole = ftest.wrap(functions.cloudFn_updateUserRole);

// Each tenant test uses its own org id so re-runs are idempotent
// against the beforeEach cleanup (which only touches inspections /
// auditLogs / defects).
async function cleanupTenants(ids) {
  const batch = db.batch();
  for (const id of ids) batch.delete(db.collection('tenants').doc(id));
  await batch.commit();
}

async function cleanupUsers(ids) {
  const batch = db.batch();
  for (const id of ids) batch.delete(db.collection('users').doc(id));
  await batch.commit();
}

// ─── createTenant ──────────────────────────────────────────────────

test('REGRESSION: anonymous caller cannot create tenant', async () => {
  await expectError(
    wrappedCreateTenant({
      data: { orgId: 'org_anon_attack', name: 'Bad Org' },
      auth: callerAnonymous,
    }),
    'unauthenticated'
  );
});

test('admin (non-developer) cannot create tenant', async () => {
  await expectError(
    wrappedCreateTenant({
      data: { orgId: 'org_admin_attempt', name: 'Admin Org' },
      auth: callerAdminA,
    }),
    'permission-denied'
  );
});

test('developer can create tenant with all fields', async () => {
  const orgId = 'org_dev_create_full';
  try {
    const res = await wrappedCreateTenant({
      data: {
        orgId,
        name: 'New Corp Ltd',
        package: 'pro',
        defaultRole: 'manager',
        contactEmail: 'admin@newcorp.example',
        maxUsers: { inspector: 100, manager: 10, admin: 5 },
      },
      auth: callerDeveloperA,
    });
    assert.equal(res.ok, true);
    assert.equal(res.orgId, orgId);
    const doc = (await db.collection('tenants').doc(orgId).get()).data();
    assert.equal(doc.name, 'New Corp Ltd');
    assert.equal(doc.package, 'pro');
    assert.equal(doc.defaultRole, 'manager');
    assert.equal(doc.maxUsers.inspector, 100);
    assert.equal(doc.contactEmail, 'admin@newcorp.example');
  } finally {
    await cleanupTenants([orgId]);
  }
});

test('developer can create tenant with defaults (only orgId + name)', async () => {
  const orgId = 'org_dev_minimal';
  try {
    const res = await wrappedCreateTenant({
      data: { orgId, name: 'Minimal Corp' },
      auth: callerDeveloperA,
    });
    assert.equal(res.ok, true);
    const doc = (await db.collection('tenants').doc(orgId).get()).data();
    assert.equal(doc.package, 'starter');         // default
    assert.equal(doc.defaultRole, 'inspector');   // default
    assert.equal(doc.maxUsers.inspector, 50);     // default
  } finally {
    await cleanupTenants([orgId]);
  }
});

test('createTenant rejects malformed orgId', async () => {
  // Must match /^org_[a-z0-9_-]{2,32}$/
  await expectError(
    wrappedCreateTenant({
      data: { orgId: 'NewCorp', name: 'Bad ID' },  // no org_ prefix, uppercase
      auth: callerDeveloperA,
    }),
    'invalid-argument'
  );
});

test('createTenant rejects invalid package', async () => {
  await expectError(
    wrappedCreateTenant({
      data: { orgId: 'org_bad_pkg', name: 'X', package: 'platinum' },
      auth: callerDeveloperA,
    }),
    'invalid-argument'
  );
});

test('createTenant rejects developer as tenant defaultRole', async () => {
  await expectError(
    wrappedCreateTenant({
      data: { orgId: 'org_bad_default_role', name: 'X', defaultRole: 'developer' },
      auth: callerDeveloperA,
    }),
    'invalid-argument'
  );
});

test('createTenant rejects existing orgId (idempotency guard)', async () => {
  const orgId = 'org_dev_dup';
  try {
    await wrappedCreateTenant({
      data: { orgId, name: 'First' },
      auth: callerDeveloperA,
    });
    await expectError(
      wrappedCreateTenant({
        data: { orgId, name: 'Second' },
        auth: callerDeveloperA,
      }),
      'already-exists'
    );
  } finally {
    await cleanupTenants([orgId]);
  }
});

// ─── listTenants ──────────────────────────────────────────────────

test('REGRESSION: anonymous caller cannot list tenants', async () => {
  await expectError(
    wrappedListTenants({ data: {}, auth: callerAnonymous }),
    'unauthenticated'
  );
});

test('admin (non-developer) cannot list tenants', async () => {
  await expectError(
    wrappedListTenants({ data: {}, auth: callerAdminA }),
    'permission-denied'
  );
});

test('Builtflow admin can list tenants without developer flag', async () => {
  const orgId = 'org_builtflow_list_test';
  try {
    await wrappedCreateTenant({
      data: { orgId, name: 'Builtflow Visible Tenant' },
      auth: callerDeveloperA,
    });
    const res = await wrappedListTenants({ data: {}, auth: callerBuiltflowAdmin });
    assert.equal(res.ok, true);
    assert.ok(res.tenants.some((t) => t.orgId === orgId));
  } finally {
    await cleanupTenants([orgId]);
  }
});

test('developer can list tenants — returns array of sanitised entries', async () => {
  const seedIds = ['org_listtest_a', 'org_listtest_b'];
  try {
    for (const id of seedIds) {
      await wrappedCreateTenant({
        data: { orgId: id, name: 'Seeded ' + id },
        auth: callerDeveloperA,
      });
    }
    const res = await wrappedListTenants({ data: {}, auth: callerDeveloperA });
    assert.equal(res.ok, true);
    const ids = res.tenants.map(t => t.orgId);
    seedIds.forEach(id => assert.ok(ids.includes(id), 'missing ' + id));
    // Verify sanitised payload shape
    const sample = res.tenants.find(t => t.orgId === seedIds[0]);
    assert.equal(typeof sample.name, 'string');
    assert.equal(typeof sample.package, 'string');
    assert.equal(typeof sample.createdAt, 'number');  // coerced to millis
  } finally {
    await cleanupTenants(seedIds);
  }
});

// ─── listUsers — developer-aware filtering ────────────────────────

test('listUsers — admin sees own-org members only', async () => {
  // Seed two users: one orgA, one orgB
  await db.collection('users').doc('lu_alice').set({
    email: 'alice@orgA.test', organizationId: 'orgA',
    role: 'inspector', pendingApproval: false,
  });
  await db.collection('users').doc('lu_bob').set({
    email: 'bob@orgB.test', organizationId: 'orgB',
    role: 'inspector', pendingApproval: false,
  });
  try {
    const res = await wrappedListUsers({ data: {}, auth: callerAdminA });
    const activeUids = res.active.map(u => u.uid);
    assert.ok(activeUids.includes('lu_alice'),  'orgA admin should see own-org member');
    assert.ok(!activeUids.includes('lu_bob'),    'orgA admin should NOT see orgB member');
    assert.equal(res.isDev, false);
  } finally {
    const batch = db.batch();
    batch.delete(db.collection('users').doc('lu_alice'));
    batch.delete(db.collection('users').doc('lu_bob'));
    await batch.commit();
  }
});

test('listUsers — developer sees cross-tenant members', async () => {
  await db.collection('users').doc('lu_alice2').set({
    email: 'alice@orgA.test', organizationId: 'orgA',
    role: 'inspector', pendingApproval: false,
  });
  await db.collection('users').doc('lu_bob2').set({
    email: 'bob@orgB.test', organizationId: 'orgB',
    role: 'inspector', pendingApproval: false,
  });
  try {
    const res = await wrappedListUsers({ data: {}, auth: callerDeveloperA });
    const uids = res.active.map(u => u.uid);
    assert.ok(uids.includes('lu_alice2'), 'dev should see orgA member');
    assert.ok(uids.includes('lu_bob2'),    'dev should see orgB member (cross-tenant)');
    assert.equal(res.isDev, true);
  } finally {
    const batch = db.batch();
    batch.delete(db.collection('users').doc('lu_alice2'));
    batch.delete(db.collection('users').doc('lu_bob2'));
    await batch.commit();
  }
});

// ─── Magic URL onboarding — signup approval path ─────────────────────

test('requestAccess stamps pendingOrgId and tenant admin sees pending signup', async () => {
  const orgId = 'org_signup_flow';
  const uid = 'signup_pending_user';
  try {
    await wrappedCreateTenant({
      data: { orgId, name: 'Signup Flow Tenant' },
      auth: callerDeveloperA,
    });
    const res = await wrappedRequestAccess({
      data: {
        email: 'new.user@example.test',
        displayName: 'New User',
        requestedOrgId: orgId,
      },
      auth: {
        uid,
        token: {
          email: 'new.user@example.test',
          email_verified: true,
          name: 'New User',
          firebase: { sign_in_provider: 'password' },
        },
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.pendingOrgId, orgId);

    const userDoc = (await db.collection('users').doc(uid).get()).data();
    assert.equal(userDoc.pendingApproval, true);
    assert.equal(userDoc.pendingOrgId, orgId);

    const adminRes = await wrappedListUsers({
      data: {},
      auth: { uid: 'signup_admin', token: { role: 'admin', organizationId: orgId } },
    });
    assert.ok(
      adminRes.pending.some(u => u.uid === uid && u.pendingOrgId === orgId),
      'tenant admin should see the pending signup from the magic URL'
    );
  } finally {
    await cleanupUsers([uid]);
    await cleanupTenants([orgId]);
  }
});

// 2026-06-03 (follow-up #4) — REGRESSION for the TDZ bug in approveUser.
// cloudFn_approveUser referenced `role` at the org-scope line BEFORE its
// `let role` declaration further down → ReferenceError on EVERY call, so
// approving a pending user always threw 'internal'. There was previously
// NO test that actually invoked wrappedApproveUser, so it stayed latent.
// This test drives the happy path: a tenant admin approving a pending
// signup must succeed and write the role/org claim + clear pendingApproval.
test('REGRESSION: tenant admin can approve a pending user (no TDZ throw)', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  const orgId = 'org_approve_regression';
  const uid = 'approve_pending_user';
  let writtenClaims = null;
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => ({
      getUser: async () => ({ uid, customClaims: {} }),
      setCustomUserClaims: async (_uid, claims) => { writtenClaims = { uid: _uid, claims }; },
      revokeRefreshTokens: async () => {},
    }),
  });
  try {
    await db.collection('tenants').doc(orgId).set({ name: 'Approve Regression Co.', defaultRole: 'inspector' });
    await db.collection('users').doc(uid).set({
      email: 'pending@example.test',
      pendingApproval: true,
      pendingOrgId: orgId,
    });
    const res = await wrappedApproveUser({
      data: { uid, role: 'inspector' },
      auth: { uid: 'approve_admin', token: { role: 'admin', organizationId: orgId } },
    });
    assert.equal(res.ok, true);
    assert.equal(res.uid, uid);
    // Proves execution reached setCustomUserClaims (line ~999) — i.e. it did
    // NOT die at the org-scope line. Pre-fix this whole call threw 'internal'.
    assert.ok(writtenClaims, 'setCustomUserClaims must run on successful approval');
    assert.equal(writtenClaims.claims.role, 'inspector');
    assert.equal(writtenClaims.claims.organizationId, orgId);
    const userDoc = (await db.collection('users').doc(uid).get()).data();
    assert.equal(userDoc.pendingApproval, false);
    assert.equal(userDoc.role, 'inspector');
    assert.equal(userDoc.organizationId, orgId);
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
    await cleanupUsers([uid]);
    await cleanupTenants([orgId]);
  }
});

test('requestAccess canonicalizes legacy Anvinest tenant alias', async () => {
  const uid = 'signup_anvinest_alias_user';
  try {
    await db.collection('tenants').doc('org_anvinest_001').set({
      name: 'Anvinest Co.,Ltd',
      defaultRole: 'inspector',
    });
    const res = await wrappedRequestAccess({
      data: {
        email: 'alias.user@example.test',
        displayName: 'Alias User',
        requestedOrgId: 'org_anvinest_001',
      },
      auth: {
        uid,
        token: {
          email: 'alias.user@example.test',
          email_verified: true,
          name: 'Alias User',
          firebase: { sign_in_provider: 'password' },
        },
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.pendingOrgId, 'org_anvinest');
    const userDoc = (await db.collection('users').doc(uid).get()).data();
    assert.equal(userDoc.pendingOrgId, 'org_anvinest');

    const adminRes = await wrappedListUsers({
      data: {},
      auth: { uid: 'anv_alias_admin', token: { role: 'admin', organizationId: 'org_anvinest_001' } },
    });
    assert.ok(
      adminRes.pending.some(u => u.uid === uid && u.pendingOrgId === 'org_anvinest'),
      'alias tenant admin should see canonical Anvinest pending signup'
    );
  } finally {
    await cleanupUsers([uid]);
    await cleanupTenants(['org_anvinest_001']);
  }
});

test('requestAccess blocks unverified email/password users from approval queue', async () => {
  await expectError(
    wrappedRequestAccess({
      data: { email: 'unverified@example.test' },
      auth: {
        uid: 'signup_unverified_user',
        token: {
          email: 'unverified@example.test',
          email_verified: false,
          firebase: { sign_in_provider: 'password' },
        },
      },
    }),
    'failed-precondition'
  );
});

test('REGRESSION: expired admin claim cannot update user rights', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  let claimsWriteAttempted = false;
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => {
    return {
      getUser: async () => ({
        uid: 'target_expired_guard',
        customClaims: { organizationId: 'orgA', role: 'inspector', expiresAt: Date.now() + 86400000 },
      }),
      setCustomUserClaims: async () => {
        claimsWriteAttempted = true;
      },
    };
    },
  });
  try {
    await expectError(
      wrappedUpdateUserRole({
        data: { uid: 'target_expired_guard', role: 'admin', expiresAt: Date.now() + 86400000 },
        auth: {
          uid: 'expired_admin',
          token: { role: 'admin', organizationId: 'orgA', expiresAt: Date.now() - 1000 },
        },
      }),
      'permission-denied'
    );
    assert.equal(claimsWriteAttempted, false, 'expired caller must be blocked before setCustomUserClaims');
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
  }
});

test('developer can manually move an active user into another tenant bucket', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  const orgId = 'org_manual_bucket';
  const uid = 'manual_bucket_user';
  let writtenClaims = null;
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => {
    return {
      getUser: async () => ({
        uid,
        customClaims: { organizationId: 'orgA', role: 'inspector', expiresAt: Date.now() + 86400000 },
      }),
      setCustomUserClaims: async (_uid, claims) => {
        writtenClaims = { uid: _uid, claims };
      },
    };
    },
  });
  try {
    await db.collection('tenants').doc(orgId).set({ name: 'Manual Bucket Co.' });
    await db.collection('users').doc(uid).set({
      email: 'bucket@example.test',
      organizationId: 'orgA',
      role: 'inspector',
      pendingApproval: false,
    });
    const res = await wrappedUpdateUserRole({
      data: { uid, organizationId: orgId, role: 'manager', expiresAt: Date.now() + 86400000 },
      auth: callerDeveloperA,
    });
    assert.equal(res.ok, true);
    assert.equal(res.organizationId, orgId);
    assert.equal(writtenClaims.uid, uid);
    assert.equal(writtenClaims.claims.organizationId, orgId);
    assert.equal(writtenClaims.claims.role, 'manager');
    const userDoc = (await db.collection('users').doc(uid).get()).data();
    assert.equal(userDoc.organizationId, orgId);
    assert.equal(userDoc.role, 'manager');
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
    await cleanupUsers([uid]);
    await cleanupTenants([orgId]);
  }
});

test('developer moving user to Anvinest alias writes canonical Anvinest claim', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  const uid = 'manual_anvinest_alias_user';
  let writtenClaims = null;
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => ({
      getUser: async () => ({
        uid,
        customClaims: { organizationId: 'orgA', role: 'inspector', expiresAt: Date.now() + 86400000 },
      }),
      setCustomUserClaims: async (_uid, claims) => {
        writtenClaims = { uid: _uid, claims };
      },
    }),
  });
  try {
    await db.collection('tenants').doc('org_anvinest_001').set({ name: 'Anvinest Co.,Ltd.' });
    await db.collection('users').doc(uid).set({
      email: 'anvinest-alias@example.test',
      organizationId: 'orgA',
      role: 'inspector',
      pendingApproval: false,
    });
    const res = await wrappedUpdateUserRole({
      data: { uid, organizationId: 'org_anvinest_001', role: 'manager', expiresAt: Date.now() + 86400000 },
      auth: callerDeveloperA,
    });
    assert.equal(res.ok, true);
    assert.equal(res.organizationId, 'org_anvinest');
    assert.equal(writtenClaims.claims.organizationId, 'org_anvinest');
    const userDoc = (await db.collection('users').doc(uid).get()).data();
    assert.equal(userDoc.organizationId, 'org_anvinest');
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
    await cleanupUsers([uid]);
    await cleanupTenants(['org_anvinest_001']);
  }
});

test('non-platform admin cannot assign Developer role', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  const uid = 'blocked_developer_role';
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => ({
      getUser: async () => ({
        uid,
        customClaims: { organizationId: 'orgA', role: 'inspector', expiresAt: Date.now() + 86400000 },
      }),
      setCustomUserClaims: async () => {
        assert.fail('setCustomUserClaims must not run for blocked developer-role assignment');
      },
    }),
  });
  try {
    await db.collection('users').doc(uid).set({
      email: 'blocked-dev@example.test',
      organizationId: 'orgA',
      role: 'inspector',
      pendingApproval: false,
    });
    await db.collection('tenants').doc('org_builtflow').set({ name: 'Builtflow Co.,Ltd.' });
    await expectError(
      wrappedUpdateUserRole({
        data: { uid, role: 'developer', expiresAt: Date.now() + 86400000 },
        auth: callerAdminA,
      }),
      'permission-denied'
    );
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
    await cleanupUsers([uid]);
  }
});

test('platform admin assigning Developer role forces Builtflow + lifetime + developer claim', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  const uid = 'developer_lifetime_user';
  let writtenClaims = null;
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => ({
      getUser: async () => ({
        uid,
        customClaims: { organizationId: 'orgA', role: 'inspector', expiresAt: Date.now() + 86400000 },
      }),
      setCustomUserClaims: async (_uid, claims) => {
        writtenClaims = { uid: _uid, claims };
      },
    }),
  });
  try {
    await db.collection('tenants').doc('org_builtflow').set({ name: 'Builtflow Co.,Ltd.' });
    await db.collection('users').doc(uid).set({
      email: 'dev-lifetime@example.test',
      organizationId: 'orgA',
      role: 'inspector',
      pendingApproval: false,
    });
    const res = await wrappedUpdateUserRole({
      data: { uid, organizationId: 'orgA', role: 'developer', expiresAt: Date.now() + 86400000 },
      auth: callerBuiltflowAdmin,
    });
    assert.equal(res.ok, true);
    assert.equal(res.organizationId, 'org_builtflow');
    assert.equal(res.role, 'developer');
    assert.equal(res.expiresAt, 0);
    assert.deepEqual(writtenClaims.claims, {
      organizationId: 'org_builtflow',
      role: 'developer',
      expiresAt: 0,
      developer: true,
    });
    const userDoc = (await db.collection('users').doc(uid).get()).data();
    assert.equal(userDoc.organizationId, 'org_builtflow');
    assert.equal(userDoc.role, 'developer');
    assert.equal(userDoc.expiresAt, 0);
    assert.equal(userDoc.developer, true);
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
    await cleanupUsers([uid]);
    await cleanupTenants(['org_builtflow']);
  }
});

// ═══════════════════════════════════════════════════════════════════════
// 2026-06-07 — A non-developer must NEVER land in the PLATFORM org. A self-serve
// signup approved by a developer with no explicit tenant must get its OWN fresh
// org (B); resolveManagedAccess rejects any non-dev → org_builtflow (C).
// ═══════════════════════════════════════════════════════════════════════

test('B: dev approving a no-org self-serve signup mints a FRESH org (not org_builtflow)', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  const uid = 'selfserve_pending_user';
  let writtenClaims = null;
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => ({
      getUser: async () => ({ uid, customClaims: {} }),
      setCustomUserClaims: async (_uid, claims) => { writtenClaims = { uid: _uid, claims }; },
      revokeRefreshTokens: async () => {},
    }),
  });
  try {
    await db.collection('tenants').doc('org_builtflow').set({ name: 'Builtflow Co.,Ltd.' });
    await db.collection('users').doc(uid).set({
      email: 'newcust@example.test', displayName: 'New Cust', pendingApproval: true,
    });
    const res = await wrappedApproveUser({
      // no organizationId → pre-fix this fell through to the approver org = org_builtflow
      data: { uid, role: 'inspector' },
      auth: { uid: 'bfDev', token: { role: 'developer', organizationId: 'org_builtflow', expiresAt: 0, developer: true } },
    });
    assert.equal(res.ok, true);
    assert.ok(writtenClaims, 'claims written');
    assert.notEqual(writtenClaims.claims.organizationId, 'org_builtflow', 'must NOT land in the platform org');
    assert.match(writtenClaims.claims.organizationId, /^org_[a-f0-9]{8}$/, 'gets a freshly-allocated org');
    assert.equal(writtenClaims.claims.role, 'inspector');
    const fresh = await db.collection('tenants').doc(writtenClaims.claims.organizationId).get();
    assert.ok(fresh.exists, 'fresh tenant doc created for the customer');
    await db.collection('tenants').doc(writtenClaims.claims.organizationId).delete();
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
    await cleanupUsers([uid]);
    await cleanupTenants(['org_builtflow']);
  }
});

test('C: a non-developer cannot be assigned to org_builtflow (resolveManagedAccess guard)', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  const uid = 'target_builtflow_block';
  let claimsWritten = false;
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => ({
      getUser: async () => ({ uid, customClaims: { organizationId: 'orgA', role: 'inspector', expiresAt: Date.now() + 86400000 } }),
      setCustomUserClaims: async () => { claimsWritten = true; },
      revokeRefreshTokens: async () => {},
    }),
  });
  try {
    await db.collection('tenants').doc('org_builtflow').set({ name: 'Builtflow Co.,Ltd.' });
    await db.collection('users').doc(uid).set({ email: 'x@y.test', organizationId: 'orgA', role: 'inspector', pendingApproval: false });
    await expectError(
      wrappedUpdateUserRole({
        data: { uid, organizationId: 'org_builtflow', role: 'manager', expiresAt: Date.now() + 86400000 },
        auth: callerDeveloperA,
      }),
      'permission-denied'
    );
    assert.equal(claimsWritten, false, 'must reject BEFORE writing claims');
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
    await cleanupUsers([uid]);
    await cleanupTenants(['org_builtflow']);
  }
});

// ═══════════════════════════════════════════════════════════════════════
// Phase A.3 — Expired-user self-escalation regression (2026-05-24)
//
// Two layered fixes:
//   1. Self-edit guard — an admin cannot pass their own uid as the
//      `uid` arg of cloudFn_updateUserRole. Closes the obvious
//      "set my own expiry to 2099" attack even when the caller's
//      token is still fresh server-side.
//   2. revokeRefreshTokens — after every claims change, the user's
//      refresh token is invalidated so the next token-refresh picks
//      up the new claims rather than re-reading the cached payload.
//      Closes the "stale-token grace window" where, after an admin
//      set my expiry to past, my ID token still carried the OLD
//      future expiresAt for up to 1 hour.
// ═══════════════════════════════════════════════════════════════════════

test('admin cannot self-edit role (self-edit guard)', async () => {
  // Admin caller targets their own uid — must be refused. Even if
  // the caller is a fresh admin token, this prevents privilege
  // escalation (extending own expiry, granting own developer flag).
  await expectError(
    wrappedUpdateUserRole({
      data: { uid: 'admin', role: 'admin', expiresAt: Date.now() + 86400000 },
      auth: callerAdminA,
    }),
    'permission-denied'
  );
});

test('admin cannot self-extend expiresAt (self-edit guard variant)', async () => {
  // Same guard catches the specific bug the user reported: an admin
  // whose access just expired tries to bump their own expiresAt to
  // keep using the app.
  await expectError(
    wrappedUpdateUserRole({
      data: { uid: 'admin', expiresAt: Date.now() + 7 * 86400000 },
      auth: callerAdminA,
    }),
    'permission-denied'
  );
});

test('developer CAN self-edit (bootstrap path stays open)', async () => {
  // Platform admin must be able to manage their own row — they're the
  // bootstrap actor for the very first tenant. The guard is keyed on
  // `!isDev`, so developer callers skip it. We mock admin.auth() the
  // same way every other test in this file does (firebase-functions-test
  // doesn't connect to a real Auth emulator, so calling createUser would
  // hit the live Identity Toolkit API).
  const originalAuth = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(functionsAdmin), 'auth');
  let writtenClaims = null;
  Object.defineProperty(functionsAdmin, 'auth', {
    configurable: true,
    value: () => ({
      getUser: async () => ({
        uid: 'devA',
        customClaims: { organizationId: 'orgA', role: 'admin', expiresAt: 0, developer: true },
      }),
      setCustomUserClaims: async (_uid, claims) => {
        writtenClaims = { uid: _uid, claims };
      },
    }),
  });
  try {
    await db.collection('tenants').doc('orgA').set({ name: 'Org A' });
    await db.collection('users').doc('devA').set({
      email: 'dev@platform.test', organizationId: 'orgA',
      role: 'admin', expiresAt: 0, developer: true, pendingApproval: false,
    });
    const res = await wrappedUpdateUserRole({
      data: { uid: 'devA', role: 'admin', expiresAt: 0 },
      auth: callerDeveloperA,
    });
    assert.equal(res.ok, true);
    assert.ok(writtenClaims, 'setCustomUserClaims must run for the developer self-edit');
    assert.equal(writtenClaims.uid, 'devA');
  } finally {
    Object.defineProperty(functionsAdmin, 'auth', originalAuth);
    await cleanupUsers(['devA']);
    await cleanupTenants(['orgA']);
  }
});

// ═══════════════════════════════════════════════════════════════════════
// cloudFn_exportInspectionExcel (Phase 2B-2) — DENIAL paths only.
// The allow path (sharp + getSignedUrl) needs real Storage/IAM, so it is
// covered by the pure tests (functions-export-access-checks.js). These
// denials all throw at the auth/tenant/role gate BEFORE any heavy require,
// so they run cleanly in the firestore-only emulator.
// ═══════════════════════════════════════════════════════════════════════
const wrappedExport = ftest.wrap(functions.cloudFn_exportInspectionExcel);
const callerExpiredA = { uid: 'exp', token: { role: 'inspector', organizationId: 'orgA', expiresAt: 1000 } };

test('export: anonymous caller denied', async () => {
  await expectError(wrappedExport({ data: { inspectionId: 'x' }, auth: callerAnonymous }), 'unauthenticated');
});

test('export: same-org VIEWER denied (role gate)', async () => {
  await makeInspection('insp_exp_viewer', 'orgA', { workflowStatus: 'submitted' });
  await expectError(
    wrappedExport({ data: { inspectionId: 'insp_exp_viewer' }, auth: callerWrongRole }),
    'permission-denied');
});

test('export: cross-org caller denied', async () => {
  await makeInspection('insp_exp_xorg', 'orgA', { workflowStatus: 'submitted' });
  await expectError(
    wrappedExport({ data: { inspectionId: 'insp_exp_xorg' }, auth: callerManagerB }),
    'permission-denied');
});

test('export: expired token denied', async () => {
  await expectError(
    wrappedExport({ data: { inspectionId: 'insp_any' }, auth: callerExpiredA }),
    'permission-denied');
});

test('export: missing inspectionId denied', async () => {
  await expectError(
    wrappedExport({ data: {}, auth: callerInspectorA }), 'invalid-argument');
});

// ═══════════════════════════════════════════════════════════════════════
// P2 — Device limit (2026-06-07). registerDevice / listDevices / removeDevice.
// Drives the real ≤3 cap against the Firestore emulator (the transaction is
// the source of truth). beforeEach only clears inspections/auditLogs/defects,
// so each test cleans its own users/{uid} row.
// ═══════════════════════════════════════════════════════════════════════
const wrappedRegisterDevice = ftest.wrap(functions.cloudFn_registerDevice);
const wrappedListDevices    = ftest.wrap(functions.cloudFn_listDevices);
const wrappedRemoveDevice   = ftest.wrap(functions.cloudFn_removeDevice);

function deviceCaller(uid) {
  return { uid, token: { role: 'inspector', organizationId: 'orgA' } };
}

test('device: first 3 devices allowed, 4th denied (not evicted)', async () => {
  const uid = 'dev_limit_user';
  try {
    for (let i = 1; i <= 3; i++) {
      const r = await wrappedRegisterDevice({
        data: { deviceId: 'device-000' + i + '-aaaa' }, auth: deviceCaller(uid) });
      assert.equal(r.allowed, true, 'device ' + i + ' should be allowed');
      assert.equal(r.deviceCount, i);
    }
    const r4 = await wrappedRegisterDevice({
      data: { deviceId: 'device-0004-aaaa' }, auth: deviceCaller(uid) });
    assert.equal(r4.allowed, false);
    assert.equal(r4.reason, 'device-limit');
    assert.equal(r4.deviceCount, 3);
    assert.equal(r4.devices.length, 3, 'block screen gets the 3 registered devices');
    // The 4th was NOT written — the doc still holds exactly the first 3.
    const doc = (await db.collection('users').doc(uid).get()).data();
    assert.equal(Object.keys(doc.devices).length, 3);
    assert.ok(!doc.devices['device-0004-aaaa'], '4th device must not be stored');
  } finally { await cleanupUsers([uid]); }
});

test('device: re-registering a KNOWN device is always allowed (idempotent)', async () => {
  const uid = 'dev_known_user';
  try {
    await wrappedRegisterDevice({ data: { deviceId: 'device-known-1' }, auth: deviceCaller(uid) });
    await wrappedRegisterDevice({ data: { deviceId: 'device-known-2' }, auth: deviceCaller(uid) });
    await wrappedRegisterDevice({ data: { deviceId: 'device-known-3' }, auth: deviceCaller(uid) });
    // Same device again — even at the cap, a known device passes (re-login).
    const again = await wrappedRegisterDevice({
      data: { deviceId: 'device-known-1' }, auth: deviceCaller(uid) });
    assert.equal(again.allowed, true);
    assert.equal(again.known, true);
    assert.equal(again.deviceCount, 3, 'count unchanged on re-login');
  } finally { await cleanupUsers([uid]); }
});

test('device: removeDevice frees a slot so a new device is allowed', async () => {
  const uid = 'dev_remove_user';
  try {
    for (let i = 1; i <= 3; i++)
      await wrappedRegisterDevice({ data: { deviceId: 'device-rm-00' + i }, auth: deviceCaller(uid) });
    const blocked = await wrappedRegisterDevice({
      data: { deviceId: 'device-rm-004' }, auth: deviceCaller(uid) });
    assert.equal(blocked.allowed, false);
    const rm = await wrappedRemoveDevice({ data: { deviceId: 'device-rm-001' }, auth: deviceCaller(uid) });
    assert.equal(rm.removed, true);
    assert.equal(rm.deviceCount, 2);
    const nowOk = await wrappedRegisterDevice({
      data: { deviceId: 'device-rm-004' }, auth: deviceCaller(uid) });
    assert.equal(nowOk.allowed, true);
    assert.equal(nowOk.deviceCount, 3);
  } finally { await cleanupUsers([uid]); }
});

test('device: developer is exempt from the cap', async () => {
  try {
    for (let i = 1; i <= 5; i++) {
      const r = await wrappedRegisterDevice({
        data: { deviceId: 'device-exempt-' + i }, auth: callerDeveloperA });
      assert.equal(r.allowed, true);
      assert.equal(r.exempt, true);
    }
  } finally { await cleanupUsers(['devA']); }
});

test('device: pending user (no org/role) is a no-op pass', async () => {
  const r = await wrappedRegisterDevice({
    data: { deviceId: 'device-pending-1' }, auth: { uid: 'pending_dev_user', token: {} } });
  assert.equal(r.allowed, true);
  assert.equal(r.pending, true);
});

test('device: rejects malformed deviceId', async () => {
  await expectError(
    wrappedRegisterDevice({ data: { deviceId: 'short' }, auth: deviceCaller('dev_bad_user') }),
    'invalid-argument'
  );
});

test('device: listDevices returns the caller own devices', async () => {
  const uid = 'dev_list_user';
  try {
    await wrappedRegisterDevice({
      data: { deviceId: 'device-list-1', label: 'Windows · Chrome' }, auth: deviceCaller(uid) });
    const r = await wrappedListDevices({ data: {}, auth: deviceCaller(uid) });
    assert.equal(r.ok, true);
    assert.equal(r.devices.length, 1);
    assert.equal(r.devices[0].deviceId, 'device-list-1');
    assert.equal(r.max, 3);
  } finally { await cleanupUsers([uid]); }
});

test('device: pending user does NOT write a devices entry', async () => {
  const uid = 'pending_no_write_user';
  try {
    const r = await wrappedRegisterDevice({
      data: { deviceId: 'device-pending-2' }, auth: { uid, token: {} } });
    assert.equal(r.pending, true);
    const snap = await db.collection('users').doc(uid).get();
    assert.ok(!snap.exists || !snap.data().devices, 'no devices map should be written for a pending user');
  } finally { await cleanupUsers([uid]); }
});

test('device: removeDevice of a non-existent id is a safe no-op', async () => {
  const uid = 'dev_rm_ghost_user';
  try {
    await wrappedRegisterDevice({ data: { deviceId: 'device-real-1' }, auth: deviceCaller(uid) });
    await wrappedRegisterDevice({ data: { deviceId: 'device-real-2' }, auth: deviceCaller(uid) });
    const rm = await wrappedRemoveDevice({ data: { deviceId: 'device-ghost-999' }, auth: deviceCaller(uid) });
    assert.equal(rm.removed, true);
    assert.equal(rm.deviceCount, 2, 'count unchanged — deleting a missing key is a no-op');
  } finally { await cleanupUsers([uid]); }
});

test('device: self-scope — caller only sees/removes their OWN devices', async () => {
  const alice = 'dev_scope_alice';
  const bob = 'dev_scope_bob';
  try {
    await wrappedRegisterDevice({ data: { deviceId: 'device-alice-1' }, auth: deviceCaller(alice) });
    // Bob lists → sees none of Alice's (uid comes from the token, not data).
    const bobList = await wrappedListDevices({ data: {}, auth: deviceCaller(bob) });
    assert.equal(bobList.devices.length, 0, 'Bob must not see Alice devices');
    // Bob tries to remove Alice's device id → only touches Bob's own (empty) doc.
    await wrappedRemoveDevice({ data: { deviceId: 'device-alice-1' }, auth: deviceCaller(bob) });
    const aliceDoc = (await db.collection('users').doc(alice).get()).data();
    assert.ok(aliceDoc.devices['device-alice-1'], 'Alice device must survive Bob removeDevice');
  } finally { await cleanupUsers([alice, bob]); }
});

// ═══════════════════════════════════════════════════════════════════════
// cloudFn_reportIssue — in-app Help/Support → owner LINE (2026-06-12)
// No ownerLineUserIds doc exists in the emulator → the function takes the
// 'report saved only' path, so no real LINE HTTP call is ever attempted.
// ═══════════════════════════════════════════════════════════════════════

const wrappedReportIssue = ftest.wrap(functions.cloudFn_reportIssue);

async function cleanupSupport(uid) {
  await db.doc('supportThrottle/' + uid).delete().catch(() => {});
  const snap = await db.collection('supportReports').where('uid', '==', uid).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

test('reportIssue: anonymous caller is rejected', async () => {
  await expectError(
    wrappedReportIssue({ data: { message: 'ปุ่มบันทึกกดไม่ได้ครับ' }, auth: callerAnonymous }),
    'unauthenticated');
});

test('reportIssue: EXPIRED user can still report (support must not be gated)', async () => {
  const uid = 'sup_expired';
  const caller = { uid, token: { role: 'admin', organizationId: 'orgA', email: 'x@y.z', expiresAt: 1 } };
  try {
    const res = await wrappedReportIssue({ data: { message: 'ต่ออายุยังไงครับ ระบบล็อก', page: 'index.html' }, auth: caller });
    assert.equal(res.ok, true);
    assert.equal(res.delivered, 0, 'no ownerLineUserIds in emulator → saved only');
    const doc = await db.collection('supportReports').doc(res.id).get();
    assert.equal(doc.data().organizationId, 'orgA');
    assert.equal(doc.data().page, 'index.html');
  } finally { await cleanupSupport(uid); }
});

test('reportIssue: message shorter than 5 chars is rejected', async () => {
  const uid = 'sup_short';
  try {
    await expectError(
      wrappedReportIssue({ data: { message: 'bug' }, auth: { uid, token: { role: 'inspector', organizationId: 'orgA' } } }),
      'invalid-argument');
  } finally { await cleanupSupport(uid); }
});

test('reportIssue: throttled — second report within 60s is rejected, report persists', async () => {
  const uid = 'sup_throttle';
  const caller = { uid, token: { role: 'inspector', organizationId: 'orgA', email: 'a@b.c' } };
  try {
    const first = await wrappedReportIssue({ data: { message: 'รูปไม่อัปโหลดที่ห้อง A-101', page: 'inspect.html' }, auth: caller });
    assert.equal(first.ok, true);
    await expectError(
      wrappedReportIssue({ data: { message: 'ส่งซ้ำทันที ต้องโดนกัน', page: 'inspect.html' }, auth: caller }),
      'resource-exhausted');
    const saved = await db.collection('supportReports').where('uid', '==', uid).get();
    assert.equal(saved.size, 1, 'only the first report is stored');
  } finally { await cleanupSupport(uid); }
});

// ═══════════════════════════════════════════════════════════════════════
// Platform-admin decouple (2026-06-13) — org_builtflow membership ALONE
// must NOT grant platform admin; only the developer claim / role does.
// ═══════════════════════════════════════════════════════════════════════

test('decouple: org_builtflow membership WITHOUT developer claim is NOT platform admin', async () => {
  // listTenants is platform-admin-only. A bare {admin, org_builtflow} token
  // (no developer:true, no role:developer) must be rejected now.
  await expectError(
    wrappedListTenants({ data: {}, auth: callerBuiltflowNoDevClaim }),
    'permission-denied');
});

test('decouple: developer:true claim still grants platform admin', async () => {
  const res = await wrappedListTenants({ data: {}, auth: callerDeveloperBare });
  assert.ok(res && Array.isArray(res.tenants), 'developer:true must still list tenants');
});

test('decouple: role:developer still grants platform admin', async () => {
  const res = await wrappedListTenants({ data: {}, auth: callerDeveloperRole });
  assert.ok(res && Array.isArray(res.tenants), 'role:developer must still list tenants');
});
