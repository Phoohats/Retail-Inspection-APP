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

after(async () => {
  ftest.cleanup();
});

// Common helpers --------------------------------------------------------

const callerInspectorA   = { uid: 'alice',   token: { role: 'inspector', organizationId: 'orgA' } };
const callerManagerA     = { uid: 'manager', token: { role: 'manager',   organizationId: 'orgA' } };
const callerAdminA       = { uid: 'admin',   token: { role: 'admin',     organizationId: 'orgA' } };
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
