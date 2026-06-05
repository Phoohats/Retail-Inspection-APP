// Storage-rules unit tests — Phase 11.1 follow-up #3.
//
// Verifies the post-Phase-2.5 lockdown of storage.rules: every read /
// write requires an authenticated caller whose organizationId claim
// matches the parent inspection / defect doc's organizationId
// (looked up via firestore.get() inside the storage rule).
//
// Run via: npm run check:rules

import { test, before, after } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import {
  ref, uploadBytes, getBytes, deleteObject,
} from 'firebase/storage';
import {
  asUser, asUserStorage, asGuestStorage,
  seed, getEnv, cleanupEnv, claims,
} from './_harness.mjs';

after(async () => { await cleanupEnv(); });

// Minimal JPEG header bytes — enough for the contentType validator,
// well under the 5 MB cap.
const FAKE_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
]);
const JPEG_META = { contentType: 'image/jpeg' };
const PNG_META  = { contentType: 'image/png' };

const INSP_A = 'insp_orgA_storage';
const INSP_B = 'insp_orgB_storage';
const INSP_ALIAS = 'insp_alias_storage';   // organizationId stored as legacy org_anvinest_001
const DEF_A  = 'def_orgA_storage';
const DEF_B  = 'def_orgB_storage';

const photoPath = (inspectionId) =>
  `inspections/p1/u1/${inspectionId}/item1/photo.jpg`;
const defectPhotoPath = (defectId) =>
  `defects/p1/u1/${defectId}/photo.jpg`;
const sigPath = (inspectionId) =>
  `signatures/p1/u1/${inspectionId}/witness0.png`;

before(async () => {
  // 1. Seed Firestore parent docs — the storage rule does
  //    firestore.get() on these to resolve the org.
  await seed(async (db) => {
    await setDoc(doc(db, `inspections/${INSP_A}`), {
      unitId: 'u1', projectId: 'p1', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: 'orgA', createdBy: 'alice',
    });
    await setDoc(doc(db, `inspections/${INSP_B}`), {
      unitId: 'u2', projectId: 'p2', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: 'orgB', createdBy: 'bob',
    });
    await setDoc(doc(db, `inspections/${INSP_ALIAS}`), {
      unitId: 'u9', projectId: 'p1', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: 'org_anvinest_001', createdBy: 'aliasUser',
    });
    await setDoc(doc(db, `defects/${DEF_A}`), {
      unitId: 'u1', projectId: 'p1', inspectionId: INSP_A, itemId: 'i1',
      severity: 'minor', status: 'open',
      organizationId: 'orgA', createdBy: 'alice',
    });
    await setDoc(doc(db, `defects/${DEF_B}`), {
      unitId: 'u2', projectId: 'p2', inspectionId: INSP_B, itemId: 'i1',
      severity: 'minor', status: 'open',
      organizationId: 'orgB', createdBy: 'bob',
    });
  });

  // 2. Seed Storage objects (rules-bypassed) so read tests have
  //    something to fetch.
  const e = await getEnv();
  await e.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.storage();
    await uploadBytes(ref(s, photoPath(INSP_A)),       FAKE_JPEG, JPEG_META);
    await uploadBytes(ref(s, photoPath(INSP_B)),       FAKE_JPEG, JPEG_META);
    await uploadBytes(ref(s, defectPhotoPath(DEF_A)),  FAKE_JPEG, JPEG_META);
    await uploadBytes(ref(s, defectPhotoPath(DEF_B)),  FAKE_JPEG, JPEG_META);
    await uploadBytes(ref(s, sigPath(INSP_A)),         FAKE_JPEG, PNG_META);
    await uploadBytes(ref(s, photoPath(INSP_ALIAS)),   FAKE_JPEG, JPEG_META);
    // Phase 3a — unit plan images (orgId-in-path)
    await uploadBytes(ref(s, planPath('orgA')),        FAKE_JPEG, JPEG_META);
    await uploadBytes(ref(s, planPath('orgB')),        FAKE_JPEG, JPEG_META);
    // Phase 2B-2 — server-generated xlsx exports (function-written)
    await uploadBytes(ref(s, exportPath('orgA')),      FAKE_JPEG, JPEG_META);
    await uploadBytes(ref(s, exportPath('orgB')),      FAKE_JPEG, JPEG_META);
  });
});

// Phase 3a — plan image path: plans/{orgId}/{projectId}/{unitId}/{file}
const planPath = (orgId) => `plans/${orgId}/p1/u1/plan.jpg`;
// Phase 2B-2 — export path: exports/{orgId}/{inspectionId}/{file}
const exportPath = (orgId) => `exports/${orgId}/insp1/inspection-r1.xlsx`;

// ─────────────────── inspection photo reads ───────────────────

test('guest cannot read inspection photo (pre-fix: public link mode)', async () => {
  const s = await asGuestStorage();
  await assertFails(getBytes(ref(s, photoPath(INSP_A))));
});

test('inspector can read inspection photo in own org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertSucceeds(getBytes(ref(s, photoPath(INSP_A))));
});

test('inspector cannot read inspection photo in OTHER org (the big leak)', async () => {
  // Pre-fix: this succeeded — any signed-in OR unsigned caller with the
  // URL could download cross-tenant photos. The lockdown closes it.
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(getBytes(ref(s, photoPath(INSP_B))));
});

test('REGRESSION: no-claim caller cannot read inspection photo', async () => {
  // The Phase 11.1 empty-org trap on the storage side.
  const s = await asUserStorage('ghost', claims.noOrg);
  await assertFails(getBytes(ref(s, photoPath(INSP_A))));
});

// ─────────────────── inspection photo writes ───────────────────

test('inspector can upload photo to own-org inspection', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  const path = `inspections/p1/u1/${INSP_A}/item2/new.jpg`;
  await assertSucceeds(uploadBytes(ref(s, path), FAKE_JPEG, JPEG_META));
});

test('inspector cannot upload photo to OTHER-org inspection', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  const path = `inspections/p2/u2/${INSP_B}/item1/sneak.jpg`;
  await assertFails(uploadBytes(ref(s, path), FAKE_JPEG, JPEG_META));
});

// 2026-06-04 (Phase 3b review — scrutinize): the firestore.get-based photo gate
// must canonicalize BOTH sides. An inspection doc stored under the legacy
// `org_anvinest_001` org must grant its own `_001` caller. With callerOrg()
// canonicalized but the doc org left raw, this read would (wrongly) DENY — the
// one-sided-canonicalization regression this test locks out.
test('legacy-alias inspector CAN read own inspection photo (canonicalize both sides)', async () => {
  const s = await asUserStorage('aliasUser', { organizationId: 'org_anvinest_001', role: 'inspector' });
  await assertSucceeds(getBytes(ref(s, photoPath(INSP_ALIAS))));
});

test('contractor cannot upload evidence photo (Phase 3 will widen)', async () => {
  const s = await asUserStorage('cu', claims.contractorA);
  const path = `inspections/p1/u1/${INSP_A}/item3/contractor.jpg`;
  await assertFails(uploadBytes(ref(s, path), FAKE_JPEG, JPEG_META));
});

// 2026-06-03 — developer (role:'developer', NOT admin/manager/inspector) must be
// able to upload evidence (incl. cross-org via the dev bypass). Without the
// canWriteEvidence developer bypass this 403'd → photos stuck "Upload pending".
test('developer can upload evidence photo (even cross-org)', async () => {
  const s = await asUserStorage('devUser', claims.developerRole);
  const path = `inspections/p2/u2/${INSP_B}/item9/dev.jpg`;
  await assertSucceeds(uploadBytes(ref(s, path), FAKE_JPEG, JPEG_META));
});

// 2026-06-03 (follow-up #2) — storage isAuthed() must mirror firestore's
// expiresAt honour. Pre-fix storage ignored expiresAt, so an EXPIRED token
// could still write to Storage while Firestore rejected it (gate drift).
test('EXPIRED inspector token cannot upload photo (expiresAt honoured)', async () => {
  const s = await asUserStorage('alice', claims.expiredInspectorA);
  const path = `inspections/p1/u1/${INSP_A}/itemExp/expired.jpg`;
  await assertFails(uploadBytes(ref(s, path), FAKE_JPEG, JPEG_META));
});

test('non-expired (future expiresAt) inspector CAN still upload', async () => {
  // Guards against over-tightening: a valid unexpired token must pass.
  const s = await asUserStorage('alice', claims.futureInspectorA);
  const path = `inspections/p1/u1/${INSP_A}/itemFut/future.jpg`;
  await assertSucceeds(uploadBytes(ref(s, path), FAKE_JPEG, JPEG_META));
});

// 2026-06-03 (follow-up #2b — Codex review of #2) — the READ path short-circuits
// on isDeveloper(), which previously ignored expiresAt. So an EXPIRED developer
// could still READ cross-org photos while Firestore (isDeveloper = isAuthed && …)
// denied them. isDeveloper() now carries notExpired() → expired dev is denied
// on read AND write, matching firestore semantics.
test('EXPIRED developer CANNOT read cross-org photo (isDeveloper honours expiresAt)', async () => {
  const s = await asUserStorage('devExpired', claims.expiredDeveloper);
  await assertFails(getBytes(ref(s, photoPath(INSP_A))));
});

test('EXPIRED developer CANNOT upload photo', async () => {
  const s = await asUserStorage('devExpired', claims.expiredDeveloper);
  const path = `inspections/p1/u1/${INSP_A}/itemDevExp/devexp.jpg`;
  await assertFails(uploadBytes(ref(s, path), FAKE_JPEG, JPEG_META));
});

test('non-expired developer CAN still read cross-org photo (no over-tighten)', async () => {
  // Guards the live case: developers carry expiresAt=0 (lifetime) and must keep
  // their cross-tenant read bypass. INSP_B is orgB; this dev is org_builtflow.
  const s = await asUserStorage('devUser', claims.developerRole);
  await assertSucceeds(getBytes(ref(s, photoPath(INSP_B))));
});

// ─────────────────── unit plan images (Phase 3a) ───────────────────
// plans/{orgId}/{projectId}/{unitId}/{file} — tenant isolation via the
// orgId path segment (NO firestore.get), write = inspector+ / developer.

test('inspector can upload a plan image to own org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertSucceeds(uploadBytes(ref(s, 'plans/orgA/p1/u2/plan.jpg'), FAKE_JPEG, JPEG_META));
});

test('inspector cannot upload a plan image to OTHER org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(uploadBytes(ref(s, 'plans/orgB/p2/u2/sneak.jpg'), FAKE_JPEG, JPEG_META));
});

test('inspector can read a plan image in own org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertSucceeds(getBytes(ref(s, planPath('orgA'))));
});

test('inspector cannot read a plan image in OTHER org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(getBytes(ref(s, planPath('orgB'))));
});

test('guest cannot read a plan image', async () => {
  const s = await asGuestStorage();
  await assertFails(getBytes(ref(s, planPath('orgA'))));
});

test('contractor cannot upload a plan image', async () => {
  const s = await asUserStorage('cu', claims.contractorA);
  await assertFails(uploadBytes(ref(s, 'plans/orgA/p1/u3/plan.jpg'), FAKE_JPEG, JPEG_META));
});

test('EXPIRED inspector cannot upload a plan image', async () => {
  const s = await asUserStorage('alice', claims.expiredInspectorA);
  await assertFails(uploadBytes(ref(s, 'plans/orgA/p1/u4/plan.jpg'), FAKE_JPEG, JPEG_META));
});

test('non-image rejected on plan path (validImage)', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(uploadBytes(ref(s, 'plans/orgA/p1/u5/notes.txt'),
    new Uint8Array([1, 2, 3]), { contentType: 'text/plain' }));
});

// 2026-06-04 (Phase 3b review — Agent B BLOCKER 2): storage callerOrg() now
// canonicalizes the legacy `org_anvinest_001` alias to `org_anvinest`, mirroring
// firestore.rules. A user still on the legacy claim builds the plan path from
// the canonical org (via _currentOrgId()), so the upload MUST succeed. Pre-fix
// it was DENIED (org_anvinest != org_anvinest_001) → Firestore doc said a plan
// existed but Storage had no file (gate-drift / canonicalize-both-sides).
test('legacy-alias inspector CAN upload a plan to the canonical-org path', async () => {
  const s = await asUserStorage('aliasUser', { organizationId: 'org_anvinest_001', role: 'inspector' });
  await assertSucceeds(uploadBytes(ref(s, 'plans/org_anvinest/p1/u9/plan.jpg'), FAKE_JPEG, JPEG_META));
});

test('legacy-alias inspector still CANNOT upload a plan to a different org', async () => {
  const s = await asUserStorage('aliasUser', { organizationId: 'org_anvinest_001', role: 'inspector' });
  await assertFails(uploadBytes(ref(s, 'plans/orgB/p1/u9/sneak.jpg'), FAKE_JPEG, JPEG_META));
});

test('developer can upload a plan image cross-org', async () => {
  const s = await asUserStorage('devUser', claims.developerRole);
  await assertSucceeds(uploadBytes(ref(s, 'plans/orgB/p2/u9/dev-plan.jpg'), FAKE_JPEG, JPEG_META));
});

// ─────────────────── inspection xlsx exports (Phase 2B-2) ───────────────
// exports/{orgId}/{inspectionId}/{file} — written ONLY by the Cloud Function
// (admin); clients can read own-org (orgId-in-path) but never write.

test('inspector can read an export in own org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertSucceeds(getBytes(ref(s, exportPath('orgA'))));
});

test('manager can read an export in own org', async () => {
  const s = await asUserStorage('mgr', claims.managerA);
  await assertSucceeds(getBytes(ref(s, exportPath('orgA'))));
});

test('inspector cannot read an export in OTHER org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(getBytes(ref(s, exportPath('orgB'))));
});

// Codex #2 — export holds evidence + full detail → role-gated read.
test('same-org VIEWER cannot read an export (role-gated)', async () => {
  const s = await asUserStorage('v', claims.viewerA);
  await assertFails(getBytes(ref(s, exportPath('orgA'))));
});

test('same-org CONTRACTOR cannot read an export (role-gated)', async () => {
  const s = await asUserStorage('cu', claims.contractorA);
  await assertFails(getBytes(ref(s, exportPath('orgA'))));
});

test('EXPIRED inspector cannot read an export', async () => {
  const s = await asUserStorage('alice', claims.expiredInspectorA);
  await assertFails(getBytes(ref(s, exportPath('orgA'))));
});

test('developer can read an export (cross-org, isDeveloper)', async () => {
  const s = await asUserStorage('devUser', claims.developerRole);
  await assertSucceeds(getBytes(ref(s, exportPath('orgB'))));
});

test('guest cannot read an export', async () => {
  const s = await asGuestStorage();
  await assertFails(getBytes(ref(s, exportPath('orgA'))));
});

test('client (even inspector) CANNOT write an export (function-only)', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(uploadBytes(ref(s, 'exports/orgA/insp2/inspection-r1.xlsx'),
    FAKE_JPEG, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
});

test('developer CANNOT client-write an export either (admin/function only)', async () => {
  const s = await asUserStorage('devUser', claims.developerRole);
  await assertFails(uploadBytes(ref(s, 'exports/orgB/insp3/inspection-r1.xlsx'),
    FAKE_JPEG, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
});

// ─────────────────── defect photo reads ───────────────────

test('inspector can read defect photo in own org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertSucceeds(getBytes(ref(s, defectPhotoPath(DEF_A))));
});

test('inspector cannot read defect photo in OTHER org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(getBytes(ref(s, defectPhotoPath(DEF_B))));
});

// ─────────────────── signatures ───────────────────

test('inspector can read signature in own org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertSucceeds(getBytes(ref(s, sigPath(INSP_A))));
});

test('inspector cannot read signature in OTHER org', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(getBytes(ref(s, sigPath(INSP_B))));
});

// ─────────────────── delete (always denied) ───────────────────

test('admin cannot delete inspection photo (logical-archive only)', async () => {
  const s = await asUserStorage('admin1', claims.adminA);
  await assertFails(deleteObject(ref(s, photoPath(INSP_A))));
});

// ─────────────────── catch-all paths ───────────────────

test('caller cannot read path outside the 4 allowed roots', async () => {
  const s = await asUserStorage('alice', claims.adminA);
  await assertFails(getBytes(ref(s, 'random/path/file.jpg')));
});

// ─────────────────── public PDF report (QR target, 2026-05-29) ───────
// New /reports/{orgId}/{inspectionId}/report-rN.pdf path:
// - public read ONLY when inspection.publicViewer === true
// - write requires same-org membership AND application/pdf content type
// - file name must match /report-r\d+\.pdf$/

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46]);  // %PDF header
const PDF_META = { contentType: 'application/pdf' };

const PUB_INSP   = 'insp_orgA_public_pdf';
const DRAFT_INSP = 'insp_orgA_draft_pdf';
const reportPath = (orgId, inspectionId, round = 1) =>
  `reports/${orgId}/${inspectionId}/report-r${round}.pdf`;

before(async () => {
  await seed(async (db) => {
    await setDoc(doc(db, `inspections/${PUB_INSP}`), {
      unitId: 'u1', projectId: 'p1', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'signed', isFinal: true,
      organizationId: 'orgA', createdBy: 'alice',
      publicViewer: true, publicViewerEnabledAt: new Date().toISOString(),
    });
    await setDoc(doc(db, `inspections/${DRAFT_INSP}`), {
      unitId: 'u3', projectId: 'p1', templateId: 't', templateVersionId: 'tv',
      round: 1, workflowStatus: 'draft', isFinal: false,
      organizationId: 'orgA', createdBy: 'alice',
      publicViewer: false,
    });
  });
  const e = await getEnv();
  await e.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.storage();
    await uploadBytes(ref(s, reportPath('orgA', PUB_INSP)),   PDF_BYTES, PDF_META);
    await uploadBytes(ref(s, reportPath('orgA', DRAFT_INSP)), PDF_BYTES, PDF_META);
  });
});

// NOTE (2026-05-29): NO firestore.get() anywhere in the /reports/ rules.
// Verified in PROD that firestore.get() in this project's Storage rules
// FAILS (denies) for BOTH unauthenticated reads AND authenticated writes
// — it had never actually executed because the photo/signature rules
// short-circuit it behind isDeveloper() and the only real user is a dev.
//
//   READ  = filename-pattern only. Security = the unguessable ~20-char
//           inspectionId in the path (token-equivalent).
//   WRITE = canWriteEvidence() + filename + size + contentType +
//           orgId(path) == callerOrg(). Tenant isolation comes from the
//           token-claim org match, NOT firestore.get. The "only final
//           inspections get a report" guarantee is enforced CLIENT-SIDE
//           (pdfReport._uploadPublicPdf uploads only for submitted/signed)
//           — it cannot be enforced in the rule without a working
//           firestore.get, which this project lacks.
test('guest CAN read public report PDF (the QR scan path — unauthenticated)', async () => {
  const s = await asGuestStorage();
  await assertSucceeds(getBytes(ref(s, reportPath('orgA', PUB_INSP))));
});

test('guest CANNOT read file that does not match report-rN.pdf pattern', async () => {
  const s = await asGuestStorage();
  await assertFails(getBytes(ref(s, `reports/orgA/${PUB_INSP}/sneak.txt`)));
});

test('inspector CAN write report PDF under their OWN org path', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertSucceeds(uploadBytes(ref(s, reportPath('orgA', PUB_INSP)), PDF_BYTES, PDF_META));
});

test('inspector CANNOT write report PDF under ANOTHER org path (tenant isolation)', async () => {
  // Isolation now comes purely from orgId(path) == callerOrg(token).
  // alice is orgA; writing under reports/orgB/... is denied because the
  // path's org segment (orgB) != her token org (orgA). No firestore.get
  // needed — the token claim is the gate.
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(uploadBytes(ref(s, `reports/orgB/${PUB_INSP}/report-r1.pdf`), PDF_BYTES, PDF_META));
});

test('guest (unauthenticated) CANNOT write a report PDF', async () => {
  // canWriteEvidence() requires an authed caller with a write role.
  const s = await asGuestStorage();
  await assertFails(uploadBytes(ref(s, reportPath('orgA', PUB_INSP)), PDF_BYTES, PDF_META));
});

test('inspector CANNOT upload non-PDF to /reports/ (contentType gate)', async () => {
  const s = await asUserStorage('alice', claims.inspectorA);
  await assertFails(uploadBytes(ref(s, reportPath('orgA', PUB_INSP)), FAKE_JPEG, JPEG_META));
});

test('guest CANNOT delete public PDF', async () => {
  const s = await asGuestStorage();
  await assertFails(deleteObject(ref(s, reportPath('orgA', PUB_INSP))));
});
