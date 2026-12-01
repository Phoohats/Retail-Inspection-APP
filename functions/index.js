const crypto = require("node:crypto");
const admin = require("firebase-admin");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");

admin.initializeApp();
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
const BUILTFLOW_ORG_ID = "org_builtflow";
const TENANT_ORG_ALIASES = Object.freeze({
  org_anvinest_001: "org_anvinest"
});
const TENANT_CANONICAL_ALIASES = Object.freeze({
  org_anvinest: ["org_anvinest_001"]
});

// 2026-05-30 (Phase 3a) — PromptPay plan catalog (server-side source of truth).
// Amounts are in satang (100 satang = 1 THB).
const PLAN_CATALOG = {
  solo_monthly: { amount: 59000, currency: "thb", cycle: "month", sub: "solo" },
  solo_annual:  { amount: 590000, currency: "thb", cycle: "year",  sub: "solo" },
};

const { defineSecret } = require("firebase-functions/params");
const OMISE_SECRET_KEY = defineSecret("OMISE_SECRET_KEY");

// 2026-05-22 (Phase 11.1 follow-up #4) — Authentication is now required
// for every state-mutating cloudFn_*. The pre-fix `roleFrom()` defaulted
// unauthenticated callers to `"admin"` (a v3.1 public-link-mode leftover
// that Phase 2.5 missed). That let anonymous attackers sign off
// inspections, override results, unlock locked records, and archive
// units. Functions are mutable so this was higher-severity than the
// parallel storage.rules + firestore.rules empty-org claim traps.
//
// assertRole() now enforces:
//   1. request.auth exists (caller is authenticated)
//   2. The token carries a non-empty `organizationId` claim
//   3. The caller's role is in the `allowed` list
// and returns { uid, role, callerOrg } for downstream org-isolation
// checks via assertSameOrg().

function assertRole(request, allowed) {
  const token = assertActiveAuth(request);
  const role = token.role || "viewer";
  const isDev = isPlatformAdminToken(token);

  // 2026-05-22 (Phase A — Developer role) — Developer is a system-level
  // role that bypasses tenant boundaries. The flag is additive: a dev
  // still keeps their `organizationId` + `role` claims (for default
  // operations within their home org), but `developer: true` unlocks
  // cross-tenant access at every rule and CF layer.
  if (!isDev && !allowed.includes(role)) {
    throw new HttpsError("permission-denied", "Insufficient role.");
  }
  const callerOrg = canonicalOrgId(token.organizationId);
  if (!isDev && !callerOrg) {
    throw new HttpsError("permission-denied", "Missing organizationId claim.");
  }
  return { uid: request.auth.uid, role, callerOrg, isDev };
}

function assertActiveAuth(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign in required.");
  }
  const token = request.auth.token || {};
  const expiresAt = Number(token.expiresAt || 0);
  if (Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() >= expiresAt) {
    throw new HttpsError("permission-denied", "User access expired.");
  }
  return token;
}

function isPlatformAdminToken(token = {}) {
  return token.developer === true
    || token.role === "developer"
    || token.organizationId === BUILTFLOW_ORG_ID;
}

// 2026-05-24 (Phase A.3) — best-effort refresh-token revocation.
// MUST be called after every setCustomUserClaims so the next forced
// token refresh picks up the new claims; without this, an existing ID
// token keeps the OLD claim values for up to ~1 hour, letting (e.g.)
// an expired admin self-extend during the stale-token grace window.
// Wrapped in try/catch because firebase-functions-test's mock Auth
// has no revokeRefreshTokens — we don't want unit-tested CF logic to
// fail just because the mock is incomplete. Production Admin SDK
// fully supports it and the warning surfaces in logs if it ever fails.
async function revokeRefreshTokensBestEffort(uid) {
  try {
    await admin.auth().revokeRefreshTokens(uid);
  } catch (e) {
    console.warn("revokeRefreshTokens failed (non-fatal):", e && e.message);
  }
}

function canonicalOrgId(orgId) {
  const clean = String(orgId || "").trim();
  return TENANT_ORG_ALIASES[clean.toLowerCase()] || clean;
}

function orgIdsForScope(orgId) {
  const canonical = canonicalOrgId(orgId);
  const aliases = TENANT_CANONICAL_ALIASES[canonical] || [];
  return [canonical].concat(aliases).filter(Boolean);
}

// Compare the document's organizationId to the caller's claim — call
// this right after loading the target doc to prevent cross-tenant
// mutation. Throws permission-denied on mismatch so the client gets a
// consistent error code regardless of which collection the doc lives in.
// Developer bypass: a caller with `developer: true` can mutate docs
// across any tenant (cross-org admin tooling).
function assertSameOrg(callerOrg, docData, isDev = false) {
  if (isDev) return;
  if (!docData || docData.organizationId !== callerOrg) {
    throw new HttpsError("permission-denied", "Cross-tenant access denied.");
  }
}

function actorName(request, uid) {
  const token = request.auth && request.auth.token ? request.auth.token : {};
  return token.name || token.email || uid;
}

function computeResult(items) {
  if (!Array.isArray(items) || !items.length) {
    throw new HttpsError("failed-precondition", "No checklist items found.");
  }
  if (items.some((item) => item.result === "pending")) {
    throw new HttpsError("failed-precondition", "All checklist items must be reviewed.");
  }
  const fails = items.filter((item) => item.result === "fail");
  if (fails.some((item) => !item.severity)) {
    throw new HttpsError("failed-precondition", "Failed items require severity.");
  }
  const counts = {
    totalItems: items.length,
    passCount: items.filter((item) => item.result === "pass").length,
    failCount: fails.length,
    naCount: items.filter((item) => item.result === "na").length,
    criticalFailCount: fails.filter((item) => item.severity === "critical").length,
    majorFailCount: fails.filter((item) => item.severity === "major").length,
    minorFailCount: fails.filter((item) => item.severity === "minor").length
  };
  const overallResult = counts.criticalFailCount || counts.majorFailCount
    ? "fail"
    : counts.minorFailCount
      ? "conditional_pass"
      : "pass";
  return { counts, overallResult, fails };
}

exports.cloudFn_submitInspection = onCall(async (request) => {
  const { uid, callerOrg, isDev } = assertRole(request, ["admin", "manager", "inspector"]);
  const inspectionId = request.data && request.data.inspectionId;
  if (!inspectionId) throw new HttpsError("invalid-argument", "inspectionId is required.");

  const inspRef = db.collection("inspections").doc(inspectionId);
  let resultPayload = null;

  await db.runTransaction(async (tx) => {
    const inspSnap = await tx.get(inspRef);
    if (!inspSnap.exists) throw new HttpsError("not-found", "Inspection not found.");
    const inspection = { id: inspSnap.id, ...inspSnap.data() };
    assertSameOrg(callerOrg, inspection, isDev);
    if (inspection.isFinal) throw new HttpsError("failed-precondition", "Inspection is locked.");
    if (inspection.workflowStatus !== "draft") throw new HttpsError("failed-precondition", "Only draft inspections can be submitted.");

    const { counts, overallResult, fails } = computeResult(inspection.items || []);
    const items = [...inspection.items];
    const defectCount = fails.length;

    fails.forEach((item) => {
      const defectRef = db.collection("defects").doc();
      const defect = {
        unitId: inspection.unitId,
        projectId: inspection.projectId,
        inspectionId,
        round: inspection.round || 1,
        itemId: item.id,
        category: item.category || "",
        name: item.name || "",
        severity: item.severity,
        status: "open",
        description: item.note || "",
        assignedTo: "",
        dueDate: "",
        fixNotes: "",
        photos: item.photos || [],
        isArchived: false,
        organizationId: callerOrg,
        createdBy: uid,
        updatedBy: uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      };
      tx.set(defectRef, defect);
      const idx = items.findIndex((candidate) => candidate.id === item.id);
      if (idx >= 0) items[idx] = { ...items[idx], linkedDefectId: defectRef.id };
    });

    tx.update(inspRef, {
      ...counts,
      items,
      overallResult,
      overallResultSource: "computed",
      workflowStatus: "submitted",
      submittedBy: uid,
      submittedAt: FieldValue.serverTimestamp(),
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp()
    });

    tx.set(db.collection("units").doc(inspection.unitId), {
      status: overallResult,
      currentRound: inspection.round || 1,
      latestInspectionId: inspectionId,
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    resultPayload = { success: true, inspectionId, overallResult, defectCount };
  });

  return resultPayload;
});

// 2026-05-30 (Phase 3a) — Create a PromptPay charge via Omise.
// Admin-only. The webhook handler (senior-owned) will update the
// tenant subscription once the user pays.
exports.cloudFn_createPromptPayCharge = onCall({ secrets: [OMISE_SECRET_KEY] }, async (request) => {
  const { callerOrg } = assertRole(request, ["admin"]);
  const planId = request.data && request.data.planId;
  const plan = PLAN_CATALOG[planId];
  if (!plan) {
    throw new HttpsError("invalid-argument", "Unknown plan");
  }

  // Omise client init (using the secret from request.secrets)
  const omise = require("omise")({
    secretKey: OMISE_SECRET_KEY.value(),
    omiseVersion: "2019-05-29"
  });

  try {
    const charge = await omise.charges.create({
      amount: plan.amount, // anti-tamper: server-side amount ONLY
      currency: plan.currency,
      source: { type: "promptpay" },
      metadata: {
        orgId: callerOrg,
        planId: planId
      }
    });

    return {
      chargeId: charge.id,
      amount: plan.amount,
      qrImage: charge.source && charge.source.scannable_code && charge.source.scannable_code.image
               && charge.source.scannable_code.image.download_uri
    };
  } catch (e) {
    console.error("[billing] Omise charge creation failed:", e && e.message);
    // Do NOT leak the provider's raw message to the client.
    throw new HttpsError("internal", "Payment provider error.");
  }
});

// 2026-05-30 (Phase 3a · SENIOR-OWNED) — Omise/Opn webhook.
// PromptPay charges confirm asynchronously: client shows the QR, the bank
// notifies Omise, Omise POSTs charge.complete here. We DO NOT trust the
// payload — we re-GET the charge with the secret key (authoritative), then
// extend the tenant subscription. Idempotent via tenants/{orgId}/payments/{chargeId}.
// Register this function's URL in the Opn dashboard → Webhooks.
const CYCLE_MS = { month: 30 * 24 * 60 * 60 * 1000, year: 365 * 24 * 60 * 60 * 1000 };
exports.cloudFn_omiseWebhook = onRequest({ secrets: [OMISE_SECRET_KEY] }, async (req, res) => {
  try {
    const event = req.body || {};
    const chargeId = event && event.data && event.data.id;
    if (!chargeId || typeof chargeId !== "string" || chargeId.indexOf("chrg") !== 0) {
      res.status(400).send("bad event");
      return;
    }
    // Re-GET the charge — authoritative. Never trust the webhook body alone.
    const omise = require("omise")({ secretKey: OMISE_SECRET_KEY.value(), omiseVersion: "2019-05-29" });
    const charge = await omise.charges.retrieve(chargeId);
    if (!charge || charge.status !== "successful") {
      res.status(200).send("ignored (not successful)"); // ack, no-op
      return;
    }
    const meta = charge.metadata || {};
    const orgId = canonicalOrgId(meta.orgId || "");
    const planId = meta.planId || "";
    const plan = PLAN_CATALOG[planId];
    if (!orgId || !plan) {
      res.status(200).send("ignored (no orgId/plan in metadata)");
      return;
    }
    const tenantSnap = await getTenantSnapshotForOrg(orgId);
    if (!tenantSnap) {
      res.status(200).send("ignored (tenant not found)");
      return;
    }
    const tenantRef = tenantSnap.ref;
    const payRef = tenantRef.collection("payments").doc(chargeId);

    // Idempotency: this charge already extended the subscription → no-op.
    const already = await payRef.get();
    if (already.exists && already.data() && already.data().processed) {
      res.status(200).send("already processed");
      return;
    }

    const now = Date.now();
    const cur = Number((tenantSnap.data() || {}).subscriptionExpiresAt || 0);
    const base = cur > now ? cur : now; // stack onto remaining time if still active
    const newExpiry = base + (CYCLE_MS[plan.cycle] || CYCLE_MS.month);

    await tenantRef.set({
      subscription: plan.sub,
      subscriptionExpiresAt: newExpiry,
      paymentStatus: "active",
      lastChargeId: chargeId,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    await payRef.set({
      processed: true,
      chargeId: chargeId,
      orgId: orgId,
      planId: planId,
      amount: plan.amount,
      currency: plan.currency,
      method: "promptpay",
      paidAt: FieldValue.serverTimestamp()
    }, { merge: true });

    res.status(200).send("ok");
  } catch (e) {
    console.error("[billing] omise webhook error:", e && e.message);
    // 500 so Omise retries on a transient error rather than silently dropping a paid charge.
    res.status(500).send("error");
  }
});

exports.cloudFn_signOffInspection = onCall(async (request) => {
  const { uid, callerOrg, isDev } = assertRole(request, ["admin", "manager"]);
  const {
    inspectionId,
    staffName = "",
    staffOrganization = "",
    staffSignaturePath = "",
    staffSignatureUrl = "",
    ownerName: ownerNameInput = "",
    ownerOrganization = "",
    ownerSignaturePath = "",
    ownerSignatureUrl = "",
    ownerAcceptedResult,
    ownerAcceptedDefectIds = [],
    witnesses = [],
    signedDeviceInfo = {}
  } = request.data || {};
  if (!inspectionId) throw new HttpsError("invalid-argument", "inspectionId is required.");
  const VALID_RESULTS = ["pass", "conditional_pass", "fail"];
  if (!ownerAcceptedResult || !VALID_RESULTS.includes(ownerAcceptedResult)) {
    throw new HttpsError("invalid-argument", "ownerAcceptedResult must be pass, conditional_pass, or fail.");
  }

  const inspRef = db.collection("inspections").doc(inspectionId);
  await db.runTransaction(async (tx) => {
    const inspSnap = await tx.get(inspRef);
    if (!inspSnap.exists) throw new HttpsError("not-found", "Inspection not found.");
    const inspection = inspSnap.data();
    assertSameOrg(callerOrg, inspection, isDev);
    if (inspection.workflowStatus !== "submitted") throw new HttpsError("failed-precondition", "Inspection must be submitted before sign-off.");
    if (inspection.isFinal) throw new HttpsError("failed-precondition", "Inspection is already final.");

    const ownerRef = db.collection("units").doc(inspection.unitId).collection("pii").doc("owner");
    const ownerSnap = await tx.get(ownerRef);
    const ownerName = ownerNameInput || (ownerSnap.exists ? (ownerSnap.data().ownerName || "") : "");
    const ip = request.rawRequest && request.rawRequest.ip ? request.rawRequest.ip : "";
    const signedIpHash = crypto.createHash("sha256").update(ip).digest("hex");

    tx.update(inspRef, {
      sign: {
        staffName: staffName || actorName(request, uid),
        staffOrganization,
        staffId: uid,
        staffSignedAt: FieldValue.serverTimestamp(),
        staffSignaturePath,
        staffSignatureUrl,
        ownerName,
        ownerOrganization,
        ownerSignedAt: FieldValue.serverTimestamp(),
        ownerAcceptedResult,
        ownerAcceptedDefectIds,
        ownerSignaturePath,
        ownerSignatureUrl,
        witnesses: Array.isArray(witnesses) ? witnesses.map((w) => ({
          name: w.name || "",
          organization: w.organization || "",
          signedAt: new Date().toISOString(),
          signaturePath: w.signaturePath || "",
          signatureUrl: w.signatureUrl || "",
          signatureDataUrl: w.signatureDataUrl || ""
        })) : [],
        signedDeviceInfo,
        signedIpHash
      },
      workflowStatus: "signed",
      isFinal: true,
      lockedAt: FieldValue.serverTimestamp(),
      lockedBy: uid,
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp()
    });
  });

  return { success: true, inspectionId };
});

exports.cloudFn_overrideResult = onCall(async (request) => {
  const { uid, callerOrg, isDev } = assertRole(request, ["admin", "manager"]);
  const { inspectionId, newResult, reason } = request.data || {};
  if (!inspectionId || !newResult || !reason || reason.length < 10) {
    throw new HttpsError("invalid-argument", "inspectionId, newResult, and reason are required.");
  }
  const inspRef = db.collection("inspections").doc(inspectionId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(inspRef);
    if (!snap.exists) throw new HttpsError("not-found", "Inspection not found.");
    const before = snap.data();
    assertSameOrg(callerOrg, before, isDev);
    const auditRef = db.collection("auditLogs").doc();
    tx.set(auditRef, {
      targetType: "inspection",
      targetId: inspectionId,
      action: "override_result",
      before: { overallResult: before.overallResult, overallResultSource: before.overallResultSource },
      after: { overallResult: newResult, overallResultSource: "manager_override" },
      reason,
      organizationId: callerOrg,
      performedBy: uid,
      performedAt: FieldValue.serverTimestamp()
    });
    tx.update(inspRef, {
      overallResult: newResult,
      overallResultSource: "manager_override",
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, inspectionId };
});

exports.cloudFn_waiveDefect = onCall(async (request) => {
  const { uid, callerOrg, isDev } = assertRole(request, ["admin", "manager"]);
  const { defectId, reason } = request.data || {};
  if (!defectId || !reason || reason.length < 10) throw new HttpsError("invalid-argument", "defectId and reason are required.");
  const ref = db.collection("defects").doc(defectId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Defect not found.");
    const before = snap.data();
    assertSameOrg(callerOrg, before, isDev);
    tx.set(db.collection("auditLogs").doc(), {
      targetType: "defect",
      targetId: defectId,
      action: "waive_defect",
      before: { status: before.status },
      after: { status: "waived" },
      reason,
      organizationId: callerOrg,
      performedBy: uid,
      performedAt: FieldValue.serverTimestamp()
    });
    tx.update(ref, {
      status: "waived",
      waivedBy: uid,
      waivedAt: FieldValue.serverTimestamp(),
      waivedReason: reason,
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, defectId };
});

exports.cloudFn_archiveUnit = onCall(async (request) => {
  const { uid, callerOrg, isDev } = assertRole(request, ["admin", "manager"]);
  const { unitId, reason } = request.data || {};
  if (!unitId || !reason || reason.length < 10) throw new HttpsError("invalid-argument", "unitId and reason are required.");
  const ref = db.collection("units").doc(unitId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Unit not found.");
    const before = snap.data();
    assertSameOrg(callerOrg, before, isDev);
    tx.set(db.collection("auditLogs").doc(), {
      targetType: "unit",
      targetId: unitId,
      action: "archive_unit",
      before: { isArchived: before.isArchived || false },
      after: { isArchived: true },
      reason,
      organizationId: callerOrg,
      performedBy: uid,
      performedAt: FieldValue.serverTimestamp()
    });
    tx.update(ref, {
      isArchived: true,
      archivedBy: uid,
      archivedAt: FieldValue.serverTimestamp(),
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, unitId };
});

exports.cloudFn_unlockInspection = onCall(async (request) => {
  const { uid, callerOrg, isDev } = assertRole(request, ["admin"]);
  const { inspectionId, reason } = request.data || {};
  if (!inspectionId || !reason || reason.length < 20) throw new HttpsError("invalid-argument", "inspectionId and a detailed reason are required.");
  const ref = db.collection("inspections").doc(inspectionId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Inspection not found.");
    const before = snap.data();
    assertSameOrg(callerOrg, before, isDev);
    tx.set(db.collection("auditLogs").doc(), {
      targetType: "inspection",
      targetId: inspectionId,
      action: "unlock_inspection",
      before: { isFinal: true, workflowStatus: before.workflowStatus },
      after: { isFinal: false, workflowStatus: "draft" },
      reason,
      organizationId: callerOrg,
      performedBy: uid,
      performedAt: FieldValue.serverTimestamp()
    });
    tx.update(ref, {
      isFinal: false,
      lockedAt: null,
      lockedBy: null,
      workflowStatus: "draft",
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, inspectionId };
});

// ────────────────────────────────────────────────────────────────
// Phase 2.5 (2026-05-22) — write-only audit log + admin claim setter
// ────────────────────────────────────────────────────────────────

const ALLOWED_AUDIT_EVENTS = [
  "inspection_created", "inspection_submitted", "inspection_signed",
  "round_created", "defect_created", "defect_status_changed",
  "force_pass_used", "inspection_unlocked", "inspection_force_closed_not_pass",
  "unit_archived", "sign_off_executed", "pdf_generated"
];

const ALLOWED_ROLES = ["developer", "admin", "manager", "inspector", "contractor", "viewer"];
const ORG_ID_REGEX  = /^org_[a-z0-9_-]{2,32}$/;

// Write-only audit log entry point. Clients cannot create auditLogs docs
// directly (Firestore rule blocks it); they go through this function so
// the actor + organizationId are stamped from the verified auth token.
exports.cloudFn_appendAuditLog = onCall(async (request) => {
  const token = assertActiveAuth(request);
  const organizationId = token.organizationId;
  if (!organizationId) {
    throw new HttpsError("permission-denied", "Missing organizationId claim.");
  }
  const data = request.data || {};
  if (!ALLOWED_AUDIT_EVENTS.includes(data.event_type)) {
    throw new HttpsError("invalid-argument", "Unknown event_type.");
  }
  await db.collection("auditLogs").add({
    organizationId,
    event_type:    data.event_type,
    actor_user_id: request.auth.uid,
    actor_role:    token.role || "viewer",
    project_id:    data.project_id    || null,
    room_id:       data.room_id       || null,
    inspection_id: data.inspection_id || null,
    defect_id:     data.defect_id     || null,
    old_value:     data.old_value     || null,
    new_value:     data.new_value     || null,
    reason:        data.reason        || "",
    created_at:    FieldValue.serverTimestamp()
  });
  return { ok: true };
});

// ────────────────────────────────────────────────────────────────
// Phase 2.5+ (2026-05-22) — Self-serve onboarding + admin user mgmt
// ────────────────────────────────────────────────────────────────

// Called by client on first sign-in when no claims exist. Records the
// request in users/{uid} with pendingApproval=true so admins can see
// + approve via manager.html. Server-stamps email/uid/timestamp from
// the verified token — client cannot fabricate identity.
exports.cloudFn_requestAccess = onCall(async (request) => {
  const token = assertActiveAuth(request);
  const uid = request.auth.uid;
  // If already approved (has claims), no-op
  if (token.organizationId && token.role) {
    return { ok: true, alreadyApproved: true };
  }
  // 2026-05-22 (Phase C) — Email/password users must verify their
  // address before requesting access. Google users carry
  // `email_verified=true` from Google's identity layer and bypass
  // this check; the only path that can reach here unverified is the
  // password provider where the user hasn't clicked the verification
  // link yet. Block requestAccess so admins don't see noisy pending
  // requests from accounts the email-owner never confirmed.
  const firebaseClaim = token.firebase || {};
  const providerId = firebaseClaim.sign_in_provider || "";
  if (providerId === "password" && token.email_verified !== true) {
    throw new HttpsError("failed-precondition",
      "Please verify your email address before requesting access.");
  }
  // 2026-05-22 (Phase A.2) — Magic-URL onboarding. The client may
  // carry a `requestedOrgId` from a `?org=org_xxx` URL the tenant
  // admin distributed to their team. Validate against the tenants
  // collection so a malicious payload can't manufacture a fake org
  // pending row. The value lands on the user doc as `pendingOrgId`;
  // cloudFn_approveUser then honours it as the default org.
  let pendingOrgId = "";
  const requestedOrgId = canonicalOrgId((request.data && request.data.requestedOrgId) || "");
  if (requestedOrgId) {
    if (!ORG_ID_REGEX.test(requestedOrgId)) {
      throw new HttpsError("invalid-argument",
        "requestedOrgId is malformed.");
    }
    if (await tenantExistsForOrg(requestedOrgId)) {
      pendingOrgId = requestedOrgId;
    }
    // Silently drop unknown org ids — don't leak which tenants
    // exist via error messages. Admin sees no pendingOrgId, devs
    // assign manually.
  }
  const email = token.email || (request.data && request.data.email) || "";
  const displayName = token.name || (request.data && request.data.displayName) || "";
  // Idempotent: merge so repeated sign-ins don't reset the request time
  const ref = db.collection("users").doc(uid);
  const existing = await ref.get();
  await ref.set({
    uid,
    email,
    displayName,
    pendingApproval: existing.exists && existing.data().pendingApproval === false
      ? false
      : true,
    requestedAt: existing.exists
      ? existing.data().requestedAt || FieldValue.serverTimestamp()
      : FieldValue.serverTimestamp(),
    lastSeenAt: FieldValue.serverTimestamp(),
    organizationId: existing.exists ? existing.data().organizationId || "" : "",
    role: existing.exists ? existing.data().role || "" : "",
    // 2026-05-22 (Phase A.2) — Magic-URL onboarding marker. Empty
    // string when the user signed up without an `?org=` param.
    // Preserved across re-signins (merge only sets when supplied);
    // a fresh `?org=` value overrides a stale one.
    pendingOrgId: pendingOrgId || (existing.exists ? existing.data().pendingOrgId || "" : "")
  }, { merge: true });
  return { ok: true, uid, pendingOrgId };
});

// ────────────────────────────────────────────────────────────────────
// cloudFn_selfProvision (2026-05-29, Layer C — self-serve onboarding)
//
// A brand-new user (no org claim, NOT arriving via a ?org= magic link)
// provisions their OWN tenant and becomes its admin, with immediate
// access — no admin approval step. Entry-point tier:
//   tier 'trial' → subscription 'trial_solo', access + sub expire in 30d,
//                  NO watermark (came from the landing "ทดลองใช้" CTA).
//   tier 'free'  → subscription 'free', lifetime (expiresAt = 0),
//                  watermark on (direct web signup). Admin can upgrade.
//
// Joining an EXISTING tenant (?org=) is still admin-gated via
// cloudFn_requestAccess — self-provision ONLY ever creates a NEW org, so
// nobody can self-join Anvinest / another company's data.
//
// Abuse posture (growth stage): one org per verified email; email
// verification required; trial is TTL-bound (30d); free is watermarked.
// ────────────────────────────────────────────────────────────────────
// P1.1 toggle — self-serve TRIAL (30-day no-watermark). false = trial requires
// admin grant (anti-farm); free tier always self-serves.
// 2026-06-20 (Phase 1): flipped to true — the 30-day trial now self-provisions
// instantly (no admin approval). Cheap abuse brakes shipped alongside: a
// disposable-email blocklist that DOWNGRADES to free (never hard-denies) + forensic
// fields (signupIp/emailDomain) stamped on the tenant so a farm wave is detectable
// + revocable retroactively. Velocity caps + App Check = Phase 2. Reinstate the
// admin-gate by flipping this back to false (the gate block below is kept).
const SELF_SERVE_TRIAL_ENABLED = true;

// Throwaway / disposable email domains. A self-serve TRIAL from one of these is
// silently downgraded to the watermarked free tier (kills the cheapest "แตก email"
// farm vector without locking anyone out). Lowercase, exact-domain match.
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.info", "10minutemail.com",
  "temp-mail.org", "tempmail.com", "tempmailo.com", "yopmail.com", "getnada.com",
  "throwawaymail.com", "trashmail.com", "sharklasers.com", "dispostable.com",
  "mailnesia.com", "maildrop.cc", "fakeinbox.com", "mohmal.com", "moakt.com",
  "mintemail.com", "emailondeck.com"
]);

exports.cloudFn_selfProvision = onCall(async (request) => {
  const token = assertActiveAuth(request);
  const uid = request.auth.uid;

  // Idempotent — already has a tenant claim → no-op.
  if (token.organizationId && token.role) {
    return { ok: true, alreadyProvisioned: true, organizationId: canonicalOrgId(token.organizationId) };
  }

  // Email/password users must verify first. Google carries email_verified.
  const firebaseClaim = token.firebase || {};
  const providerId = firebaseClaim.sign_in_provider || "";
  if (providerId === "password" && token.email_verified !== true) {
    throw new HttpsError("failed-precondition",
      "Please verify your email address before continuing.");
  }

  // Magic-link (?org=) path JOINS an existing tenant — that is admin-gated.
  // Defer to requestAccess; never self-provision into someone else's org.
  const requestedOrgId = canonicalOrgId((request.data && request.data.requestedOrgId) || "");
  if (requestedOrgId) {
    return { ok: false, reason: "join-existing-needs-approval", requestedOrgId };
  }

  // One self-provisioned org per user (race/idempotency guard).
  const userRef = db.collection("users").doc(uid);
  const userSnap = await userRef.get();
  if (userSnap.exists && userSnap.data().organizationId) {
    return { ok: true, alreadyProvisioned: true, organizationId: userSnap.data().organizationId };
  }

  // ─── Tier resolution ───
  let tier = (request.data && request.data.tier === "trial") ? "trial" : "free";

  // P1.1 (2026-06-07) — Free self-serve is OPEN (watermarked, lifetime = low
  // abuse value; preserves the instant-signup funnel). The 30-day no-watermark
  // TRIAL is the farmable tier (serial "แตก email" abuse to keep getting 30d
  // premium) → it requires an admin grant, NOT self-serve. Flip
  // SELF_SERVE_TRIAL_ENABLED to true only after self-serve trial abuse controls
  // ship (phone OTP / device-overlap / disposable-email block). Already-
  // provisioned users return above (unaffected). The client treats a gated
  // trial as a wait-for-admin (pending) state.
  if (tier === "trial" && !SELF_SERVE_TRIAL_ENABLED) {
    return { ok: false, reason: "trial-needs-approval", needsAdminApproval: true };
  }

  // 2026-06-20 (Phase 1 abuse brake) — a disposable-email TRIAL is downgraded to
  // the watermarked free tier (never hard-deny: a legit user always gets in). The
  // farm incentive dies because a throwaway email now buys only watermarked-free.
  const _emailDomain = ((token.email || "").split("@")[1] || "").toLowerCase();
  const _signupIp = (request.rawRequest && request.rawRequest.ip) || "";
  if (tier === "trial" && DISPOSABLE_EMAIL_DOMAINS.has(_emailDomain)) {
    tier = "free";
  }

  const now = Date.now();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  let subscription, subscriptionExpiresAt, claimExpiresAt;
  if (tier === "trial") {
    subscription = "trial_solo";
    subscriptionExpiresAt = now + THIRTY_DAYS_MS;
    claimExpiresAt = now + THIRTY_DAYS_MS; // access TTL = trial window
  } else {
    subscription = "free";
    subscriptionExpiresAt = 0;             // lifetime (per landing "ตลอดชีพ")
    claimExpiresAt = 0;                     // lifetime access, watermarked
  }

  // ─── Allocate a unique orgId: org_<random8> ───
  const crypto = require("crypto");
  let orgId = "";
  for (let i = 0; i < 6; i++) {
    const candidate = "org_" + crypto.randomBytes(6).toString("hex").slice(0, 8);
    if (!ORG_ID_REGEX.test(candidate)) continue;
    // eslint-disable-next-line no-await-in-loop
    const exists = await db.collection("tenants").doc(candidate).get();
    if (!exists.exists) { orgId = candidate; break; }
  }
  if (!orgId) {
    throw new HttpsError("internal", "Could not allocate a tenant id — please retry.");
  }

  const email = token.email || (request.data && request.data.email) || "";
  const displayName = token.name || (request.data && request.data.displayName) || "";
  const tenantName = (displayName || (email ? email.split("@")[0] : "") || "องค์กรของฉัน").slice(0, 60);

  // ─── Create the tenant doc (self-provisioned solo) ───
  await db.collection("tenants").doc(orgId).set({
    name: tenantName,
    package: "starter",
    defaultRole: "inspector",
    maxUsers: { inspector: 5, manager: 1, admin: 1 },
    contactEmail: email,
    subscription,
    subscriptionExpiresAt,
    signupTier: tier,
    selfProvisioned: true,
    trialStartedAt: tier === "trial" ? FieldValue.serverTimestamp() : null,
    // Forensic provenance (2026-06-20) — write-only; lets a farm wave be detected +
    // revoked retroactively. NOT used for any access decision.
    signupIp: _signupIp,
    emailDomain: _emailDomain,
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });

  // ─── Claims: the user is ADMIN of their own new org ───
  // NOTE: do NOT revokeRefreshTokens here. Unlike approveUser (which
  // edits OTHER users and must invalidate their stale tokens), this user
  // is provisioning THEMSELVES — revoking would break their live session.
  // The new claims are strictly additive (no prior privilege to revoke),
  // and the client picks them up via getIdToken(true) right after.
  const claims = { organizationId: orgId, role: "admin", expiresAt: claimExpiresAt };
  await admin.auth().setCustomUserClaims(uid, claims);

  // ─── Mirror to users/{uid} ───
  await userRef.set({
    uid, email, displayName,
    organizationId: orgId,
    role: "admin",
    expiresAt: claimExpiresAt,
    pendingApproval: false,
    selfProvisioned: true,
    signupTier: tier,
    pendingOrgId: "",
    approvedBy: "self",
    approvedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  return { ok: true, organizationId: orgId, role: "admin", tier, subscription, expiresAt: claimExpiresAt };
});

// ────────────────────────────────────────────────────────────────────
// P2 — Device limit (2026-06-07). Cap each user account at MAX_DEVICES
// concurrently-registered devices; DENY the 4th (do not evict). The
// registry lives as a map on users/{uid}.devices keyed by a stable
// client-generated deviceId. Enforced in a single-doc TRANSACTION so two
// simultaneous first-logins can't both slip past the cap to 4.
//
// Scope / honest limits:
//   • Developers / platform admins are EXEMPT (multi-device admin tooling).
//   • Pending users (no org+role claim) have no app access yet → no-op.
//   • This is an anti-account-sharing policy, NOT a hard security boundary:
//     Firebase still issues a valid ID token on the 4th device (a callable
//     cannot block token minting — that needs an Identity-Platform blocking
//     function). The client refuses to open the app and the count here is
//     the source of truth. Adequate for casual >3-device sharing.
// ────────────────────────────────────────────────────────────────────
const MAX_DEVICES = 3;
const DEVICE_ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/;

function _sanitizeDevices(devices) {
  return Object.keys(devices || {}).map((id) => {
    const d = devices[id] || {};
    return {
      deviceId: id,
      label: d.label || "อุปกรณ์",
      ua: d.ua || "",
      firstSeenAt: Number(d.firstSeenAt || 0),
      lastSeenAt: Number(d.lastSeenAt || 0)
    };
  }).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

// Called by the client right after a user with a real org claim signs in.
// Returns { allowed: true } to proceed, or { allowed: false, reason:
// "device-limit", devices: [...] } so the client can show the block screen
// with a self-service "remove a device" affordance.
exports.cloudFn_registerDevice = onCall(async (request) => {
  const token = assertActiveAuth(request);
  const uid = request.auth.uid;

  // Developers / platform admins bypass the cap entirely.
  if (isPlatformAdminToken(token)) {
    return { ok: true, allowed: true, exempt: true };
  }
  // No org+role yet (pending / onboarding) → nothing to gate.
  if (!token.organizationId || !token.role) {
    return { ok: true, allowed: true, pending: true };
  }

  const deviceId = String((request.data && request.data.deviceId) || "").trim();
  if (!DEVICE_ID_REGEX.test(deviceId)) {
    throw new HttpsError("invalid-argument", "Bad deviceId.");
  }
  const label = String((request.data && request.data.label) || "").slice(0, 80);
  const ua = String((request.data && request.data.ua) || "").slice(0, 200);

  const userRef = db.collection("users").doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const data = snap.exists ? snap.data() : {};
    const devices = (data && data.devices && typeof data.devices === "object")
      ? Object.assign({}, data.devices) : {};
    const now = Date.now();

    // Known device → refresh lastSeen, always allowed (idempotent re-login).
    if (devices[deviceId]) {
      devices[deviceId] = Object.assign({}, devices[deviceId], {
        lastSeenAt: now,
        label: devices[deviceId].label || label || "อุปกรณ์",
        ua: ua || devices[deviceId].ua || ""
      });
      tx.set(userRef, { devices }, { merge: true });
      return { ok: true, allowed: true, known: true,
        deviceCount: Object.keys(devices).length, max: MAX_DEVICES };
    }

    // New device + already at cap → DENY (do not add). Return the registered
    // devices so the block screen can offer a self-service removal.
    const count = Object.keys(devices).length;
    if (count >= MAX_DEVICES) {
      return { ok: true, allowed: false, reason: "device-limit",
        deviceCount: count, max: MAX_DEVICES, devices: _sanitizeDevices(devices) };
    }

    // New device with a free slot → register + allow.
    devices[deviceId] = { label: label || "อุปกรณ์", ua, firstSeenAt: now, lastSeenAt: now };
    tx.set(userRef, { devices }, { merge: true });
    return { ok: true, allowed: true, added: true,
      deviceCount: Object.keys(devices).length, max: MAX_DEVICES };
  });
});

// List the CALLER'S OWN registered devices (for the block screen + a future
// account-settings panel). Self-scope only — no cross-user read here.
exports.cloudFn_listDevices = onCall(async (request) => {
  assertActiveAuth(request);
  const uid = request.auth.uid;
  const snap = await db.collection("users").doc(uid).get();
  const data = snap.exists ? snap.data() : {};
  return { ok: true, devices: _sanitizeDevices(data.devices || {}), max: MAX_DEVICES };
});

// Remove one of the CALLER'S OWN devices to free a slot. Self-scope only.
exports.cloudFn_removeDevice = onCall(async (request) => {
  assertActiveAuth(request);
  const uid = request.auth.uid;
  const deviceId = String((request.data && request.data.deviceId) || "").trim();
  if (!DEVICE_ID_REGEX.test(deviceId)) {
    throw new HttpsError("invalid-argument", "Bad deviceId.");
  }
  const userRef = db.collection("users").doc(uid);
  await userRef.set(
    { devices: { [deviceId]: FieldValue.delete() } },
    { merge: true }
  );
  const snap = await userRef.get();
  const data = snap.exists ? snap.data() : {};
  return { ok: true, removed: true, deviceCount: Object.keys(data.devices || {}).length };
});

// Helper — validate + normalise expiresAt input.
//   0 / null / undefined → 0 (lifetime)
//   number > 0 (millis since epoch) → must be in the future
function normalizeExpiresAt(value) {
  if (value == null || value === 0 || value === "0") return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new HttpsError("invalid-argument", "expiresAt must be a non-negative number (millis) or 0 for lifetime.");
  }
  if (n > 0 && n < Date.now()) {
    throw new HttpsError("invalid-argument", "expiresAt is in the past.");
  }
  return n;
}

async function tenantExistsForOrg(organizationId) {
  const ids = orgIdsForScope(organizationId);
  for (const id of ids) {
    const tenantSnap = await db.collection("tenants").doc(id).get();
    if (tenantSnap.exists) return true;
  }
  return false;
}

async function assertTenantExists(organizationId) {
  if (!(await tenantExistsForOrg(organizationId))) {
    throw new HttpsError("failed-precondition", "Selected tenant does not exist.");
  }
  return canonicalOrgId(organizationId);
}

async function getTenantSnapshotForOrg(organizationId) {
  const ids = orgIdsForScope(organizationId);
  for (const id of ids) {
    const tenantSnap = await db.collection("tenants").doc(id).get();
    if (tenantSnap.exists) return tenantSnap;
  }
  return null;
}

function normalizeManagedRole(role) {
  return String(role || "").trim().toLowerCase();
}

function resolveManagedAccess({ requestedRole, requestedExpiresAt, requestedOrganizationId, currentOrganizationId, isPlatformAdmin }) {
  const role = normalizeManagedRole(requestedRole);
  if (!ALLOWED_ROLES.includes(role)) {
    throw new HttpsError("invalid-argument", "Bad role.");
  }
  let organizationId = canonicalOrgId(requestedOrganizationId || currentOrganizationId || "");
  let expiresAt = normalizeExpiresAt(requestedExpiresAt);
  const developerRole = role === "developer";

  if (developerRole) {
    if (!isPlatformAdmin) {
      throw new HttpsError("permission-denied", "Developer role is restricted to Builtflow platform admins.");
    }
    organizationId = BUILTFLOW_ORG_ID;
    expiresAt = 0;
  } else if (expiresAt === 0 && !isPlatformAdmin) {
    throw new HttpsError("permission-denied",
      "Lifetime access (expiresAt=0) is restricted to Builtflow platform admins.");
  }

  // 2026-06-07 (SECURITY) — only a developer-role account may belong to the
  // PLATFORM org. org_builtflow membership grants platform-admin everywhere
  // (isDeveloper() in firestore.rules + isPlatformAdminToken in functions), so a
  // customer placed there would get cross-tenant god-mode + their data would mix
  // with the platform. Reject any non-developer assignment to org_builtflow.
  // Guards every claim-setting path: approveUser, updateUserRole, adminSetUserClaims.
  if (!developerRole && organizationId === BUILTFLOW_ORG_ID) {
    throw new HttpsError("permission-denied",
      "Only developer accounts may belong to the platform org (org_builtflow).");
  }

  const claims = { organizationId, role, expiresAt };
  if (developerRole) claims.developer = true;
  return { organizationId, role, expiresAt, claims, developerRole };
}

// 2026-06-07 — allocate a fresh org_<random8> + create its tenant doc. Used when
// a developer approves a brand-new self-serve signup that isn't joining an
// existing tenant: the customer gets THEIR OWN org, never the platform
// org_builtflow. NOTE: mirrors the inline allocator in cloudFn_selfProvision's
// free path (kept separate so the live free flow stays untouched) — keep the
// org_<random8> + tenant-shape in sync if either changes.
async function _allocateNewTenant({ name, contactEmail, signupTier, createdBy }) {
  const crypto = require("crypto");
  let orgId = "";
  for (let i = 0; i < 6; i++) {
    const candidate = "org_" + crypto.randomBytes(6).toString("hex").slice(0, 8);
    if (!ORG_ID_REGEX.test(candidate)) continue;
    // eslint-disable-next-line no-await-in-loop
    const exists = await db.collection("tenants").doc(candidate).get();
    if (!exists.exists) { orgId = candidate; break; }
  }
  if (!orgId) throw new HttpsError("internal", "Could not allocate a tenant id — please retry.");
  await db.collection("tenants").doc(orgId).set({
    name: String(name || "องค์กรของฉัน").slice(0, 60),
    package: "starter",
    defaultRole: "inspector",
    maxUsers: { inspector: 5, manager: 1, admin: 1 },
    contactEmail: contactEmail || "",
    subscription: "free",
    subscriptionExpiresAt: 0,
    signupTier: signupTier || "trial",
    selfProvisioned: true,
    trialStartedAt: signupTier === "trial" ? FieldValue.serverTimestamp() : null,
    createdBy: createdBy || "",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });
  return orgId;
}

// Approve a pending request OR change role of an existing user. Sets
// custom claims (organizationId, role, expiresAt) + mirrors to
// users/{uid}.
//
// 2026-05-22 (Phase A) — Three policy changes:
//   1. Admin-scope: admin can only approve users INTO their own org.
//      The previous `request.data.organizationId || adminOrg` allowed a
//      compromised admin in orgA to plant users into orgB. Now the
//      org is forced to adminOrg. Developers can still specify any org.
//   2. Lifetime gate: only developer-flagged callers may grant
//      expiresAt === 0 (lifetime access). Admins must set a real
//      future-dated expiry — keeps revocation reachable via TTL.
//   3. Package default: if the request doesn't specify a `role`,
//      we read `tenants/{org}.defaultRole` to auto-fill. Falls back to
//      "viewer" if no tenant doc exists. (Phase B prep.)
exports.cloudFn_approveUser = onCall(async (request) => {
  const token = assertActiveAuth(request);
  const isDev = isPlatformAdminToken(token);
  const callerRole = token.role;
  if (!isDev && callerRole !== "admin") {
    throw new HttpsError("permission-denied", "Admin only.");
  }
  const adminOrg = canonicalOrgId(token.organizationId);
  if (!isDev && !adminOrg) {
    throw new HttpsError("permission-denied", "Admin missing organizationId.");
  }

  const { uid } = request.data || {};
  if (!uid) throw new HttpsError("invalid-argument", "uid required.");

  // 2026-05-22 (Phase A.2) — Magic-URL pendingOrgId honour. When an
  // admin approves a user who arrived via `?org=org_xxx` URL, the
  // tenant has already been pre-selected. The admin doesn't need
  // (and can't) supply organizationId — it MUST equal adminOrg
  // anyway (cross-tenant blocked above), so we lift it from the
  // user doc when available.
  let pendingOrgId = "", _pendingEmail = "", _pendingName = "";
  try {
    const userSnap = await db.collection("users").doc(uid).get();
    if (userSnap.exists) {
      const ud = userSnap.data() || {};
      pendingOrgId = canonicalOrgId(ud.pendingOrgId || "");
      _pendingEmail = ud.email || "";
      _pendingName = ud.displayName || "";
    }
  } catch (_) { /* non-fatal — fall back to adminOrg */ }

  // ─── Org scope: admins forced to own org; devs may specify any ───
  // NOTE: use request.data.role here, NOT the resolved `role` var — that is
  // declared with `let` further down (TDZ). Referencing `role` before its
  // declaration threw ReferenceError on every call (approveUser was broken).
  const requestedOrganizationId = isDev && request.data.role !== "developer"
    ? canonicalOrgId(request.data.organizationId || "")
    : "";
  if (requestedOrganizationId) {
    if (!ORG_ID_REGEX.test(requestedOrganizationId)) {
      throw new HttpsError("invalid-argument", "Bad organizationId.");
    }
    await assertTenantExists(requestedOrganizationId);
  }
  let organizationId = isDev
    ? (requestedOrganizationId || pendingOrgId || adminOrg || "")
    : (pendingOrgId || adminOrg);
  if (!organizationId || !ORG_ID_REGEX.test(organizationId)) {
    throw new HttpsError("invalid-argument", "Bad organizationId.");
  }
  // 2026-06-07 (SECURITY/B) — a developer approving a brand-NEW self-serve signup
  // with NO explicit tenant and NO magic-link org must give the customer their
  // OWN fresh org — NOT fall through to the approver's org (= org_builtflow = the
  // PLATFORM org). Dropping a customer in org_builtflow would grant them
  // platform-admin god-mode (isDeveloper/isPlatformAdminToken) + mix their data.
  // Mirrors the free self-serve path (cloudFn_selfProvision allocates org_<rand>).
  const wantsDeveloper = request.data.role === "developer";
  if (isDev && !wantsDeveloper && organizationId === BUILTFLOW_ORG_ID
      && !requestedOrganizationId && !pendingOrgId) {
    organizationId = await _allocateNewTenant({
      name: _pendingName || (_pendingEmail ? _pendingEmail.split("@")[0] : ""),
      contactEmail: _pendingEmail,
      signupTier: "trial",
      createdBy: uid
    });
  }
  // Belt-and-braces: even for devs, if the user requested a specific
  // org via magic URL and an admin (not dev) is approving, the org
  // must match adminOrg. Already enforced by the listUsers filter +
  // the `pendingOrgId || adminOrg` collapse — extra guard below.
  if (!isDev && pendingOrgId && pendingOrgId !== adminOrg) {
    throw new HttpsError("permission-denied",
      "Pending request belongs to a different tenant.");
  }

  // ─── Role: explicit, else fall back to tenants/{org}.defaultRole ───
  let role = request.data.role;
  if (!role) {
    try {
      const tenantSnap = await getTenantSnapshotForOrg(organizationId);
      role = tenantSnap && tenantSnap.exists ? (tenantSnap.data().defaultRole || "viewer") : "viewer";
    } catch (_e) {
      role = "viewer";
    }
  }
  if (!ALLOWED_ROLES.includes(role)) {
    throw new HttpsError("invalid-argument", "Bad role.");
  }

  // ─── Trial default (2026-05-28) — if admin approves without
  //     specifying expiresAt, default to NOW + 30 days. This makes the
  //     /pricing.html "ฟรี 30 วัน" promise real on the backend.
  //     Developers retain the option to grant lifetime (expiresAt=0)
  //     explicitly. Tenant admins always get a 30-day default unless
  //     they override with a specific future timestamp.
  const TRIAL_DEFAULT_MS = 30 * 24 * 60 * 60 * 1000;  // 30 days
  let effectiveExpiresAt = request.data.expiresAt;
  if (role !== "developer" && (effectiveExpiresAt === undefined || effectiveExpiresAt === null)) {
    effectiveExpiresAt = Date.now() + TRIAL_DEFAULT_MS;
  }

  // ─── Lifetime gate: only developer can grant expiresAt=0 ───
  const access = resolveManagedAccess({
    requestedRole: role,
    requestedExpiresAt: effectiveExpiresAt,
    requestedOrganizationId: role === "developer" ? BUILTFLOW_ORG_ID : organizationId,
    currentOrganizationId: organizationId,
    isPlatformAdmin: isDev
  });
  organizationId = access.organizationId;
  await assertTenantExists(organizationId);

  // ─── Trial subscription auto-set (2026-05-28) — when approving a
  //     user into a tenant that has no subscription field yet, mark
  //     it as trial_solo with subscriptionExpiresAt matching the
  //     user's expiresAt. This unlocks the watermark-free PDF + clean
  //     UX during the 30-day trial. Lifetime grants get subscription
  //     left blank for developer to manage manually.
  if (access.expiresAt > 0 && role !== "developer") {
    try {
      const tenantSnap = await getTenantSnapshotForOrg(organizationId);
      const tenantData = tenantSnap && tenantSnap.exists ? tenantSnap.data() : {};
      const currentSub = String(tenantData.subscription || "").trim();
      if (!currentSub || currentSub === "free") {
        await tenantSnap.ref.set({
          subscription: "trial_solo",
          subscriptionExpiresAt: access.expiresAt,
          trialStartedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
      }
    } catch (_e) { /* non-fatal — approval still succeeds */ }
  }

  await admin.auth().setCustomUserClaims(uid, access.claims);
  // 2026-05-24 (Phase A.3) — close the stale-token escalation window:
  // after changing custom claims, also revoke the user's refresh tokens
  // so the next forced refresh picks up the new claims. Without this,
  // an existing ID token keeps the OLD claim values for up to its
  // remaining lifetime (Firebase default ~1 hour from issuance), which
  // let an admin whose expiry was just set to past still self-extend
  // via cloudFn_updateUserRole during the grace window.
  await revokeRefreshTokensBestEffort(uid);
  await db.collection("users").doc(uid).set({
    organizationId, role: access.role, expiresAt: access.expiresAt,
    developer: access.developerRole ? true : FieldValue.delete(),
    pendingApproval: false,
    pendingOrgId: "",  // ← Phase A.2: clear the Magic-URL marker once approved
    // 2026-12-01: giving access again also ends an earlier removal (LINE invite
    // issuer check and LINE sign-in both read users/{uid}.revoked).
    revoked: false, revokedAt: FieldValue.delete(), revokedBy: FieldValue.delete(), revokedReason: FieldValue.delete(),
    approvedBy: request.auth.uid,
    approvedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  return { ok: true, uid, claims: access.claims };
});

// Admin-only — change role and/or expiry of an existing user.
// If expiresAt key is absent from the request, the existing value is
// preserved. Pass expiresAt=0 explicitly to extend to lifetime.
exports.cloudFn_updateUserRole = onCall(async (request) => {
  const callerToken = assertActiveAuth(request);
  const isDev = isPlatformAdminToken(callerToken);
  if (!isDev && callerToken.role !== "admin") {
    throw new HttpsError("permission-denied", "Admin only.");
  }
  const { uid } = request.data || {};
  const role = normalizeManagedRole(request.data && request.data.role);
  if (!uid) throw new HttpsError("invalid-argument", "uid required.");
  // 2026-05-24 (Phase A.3) — Self-edit guard. Even with a fresh token,
  // an admin must not be able to grant themselves new privileges or
  // extend their own expiry — the natural separation-of-duties model
  // for tenant admins. Developer (platform admin) is exempted so the
  // bootstrap path (a lone dev managing their own org) still works.
  if (!isDev && uid === request.auth.uid) {
    throw new HttpsError("permission-denied",
      "Cannot edit your own role or expiry — ask another admin.");
  }
  if (!ALLOWED_ROLES.includes(role)) {
    throw new HttpsError("invalid-argument", "Bad role.");
  }
  const existing = await admin.auth().getUser(uid);
  const claims = existing.customClaims || {};
  if (!claims.organizationId) {
    throw new HttpsError("failed-precondition", "User has no organizationId yet — use approveUser instead.");
  }
  // Admin scope: admin can only update users in their own org.
  const callerOrg = canonicalOrgId(callerToken.organizationId);
  if (!isDev && canonicalOrgId(claims.organizationId) !== callerOrg) {
    throw new HttpsError("permission-denied",
      "Cross-tenant role updates require developer.");
  }
  const requestedOrganizationId = isDev ? canonicalOrgId(request.data.organizationId || "") : "";
  let organizationId = canonicalOrgId(claims.organizationId);
  if (requestedOrganizationId && requestedOrganizationId !== claims.organizationId) {
    if (!ORG_ID_REGEX.test(requestedOrganizationId)) {
      throw new HttpsError("invalid-argument", "Bad organizationId.");
    }
    await assertTenantExists(requestedOrganizationId);
    organizationId = requestedOrganizationId;
  }
  const requestedExpiresAt = ("expiresAt" in (request.data || {}))
    ? request.data.expiresAt
    : Number(claims.expiresAt || 0);
  const access = resolveManagedAccess({
    requestedRole: role,
    requestedExpiresAt,
    requestedOrganizationId: role === "developer" ? BUILTFLOW_ORG_ID : organizationId,
    currentOrganizationId: organizationId,
    isPlatformAdmin: isDev
  });
  await assertTenantExists(access.organizationId);

  // Preserve the developer flag (admin can't strip it; only another dev
  // can revoke developer via a separate path).
  const newClaims = access.claims;
  if (claims.developer === true && !isDev) newClaims.developer = true;
  if (claims.developer === true && role !== "developer" && isDev) delete newClaims.developer;

  await admin.auth().setCustomUserClaims(uid, newClaims);
  // 2026-05-24 (Phase A.3) — see cloudFn_approveUser; same rationale.
  await revokeRefreshTokensBestEffort(uid);
  await db.collection("users").doc(uid).set({
    organizationId: access.organizationId,
    role: access.role,
    expiresAt: access.expiresAt,
    developer: access.developerRole ? true : FieldValue.delete(),
    // 2026-12-01: giving access again also ends an earlier removal (LINE invite
    // issuer check and LINE sign-in both read users/{uid}.revoked).
    revoked: false, revokedAt: FieldValue.delete(), revokedBy: FieldValue.delete(), revokedReason: FieldValue.delete(),
    updatedBy: request.auth.uid,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  return { ok: true, uid, organizationId: access.organizationId, role: access.role, expiresAt: access.expiresAt };
});

// Admin-only — revoke access. Clears claims + marks revoked. The
// users/{uid} doc is kept (not deleted) for audit history.
exports.cloudFn_revokeUserAccess = onCall(async (request) => {
  const token = assertActiveAuth(request);
  const isDev = isPlatformAdminToken(token);
  if (!isDev && token.role !== "admin") {
    throw new HttpsError("permission-denied", "Admin only.");
  }
  const callerOrg = canonicalOrgId(token.organizationId);
  if (!isDev && !callerOrg) {
    throw new HttpsError("permission-denied", "Admin missing organizationId.");
  }
  const { uid, reason } = request.data || {};
  if (!uid) throw new HttpsError("invalid-argument", "uid required.");
  const userSnap = await db.collection("users").doc(uid).get();
  const userDoc = userSnap.exists ? (userSnap.data() || {}) : {};
  const targetOrg = canonicalOrgId(userDoc.organizationId || userDoc.pendingOrgId || "");
  if (!isDev && (!targetOrg || targetOrg !== callerOrg)) {
    throw new HttpsError("permission-denied", "Cross-tenant revoke requires developer.");
  }
  await admin.auth().setCustomUserClaims(uid, null);
  // 2026-05-24 (Phase A.3) — Revoke happens IMMEDIATELY now. Without
  // revokeRefreshTokens, a revoked user's existing ID token kept
  // working until natural refresh (~1 hour max), letting them call
  // any function as their old self in the interim.
  await revokeRefreshTokensBestEffort(uid);
  await db.collection("users").doc(uid).set({
    role: "",
    organizationId: "",
    pendingApproval: false,
    revoked: true,
    revokedBy: request.auth.uid,
    revokedAt: FieldValue.serverTimestamp(),
    revokedReason: reason || ""
  }, { merge: true });
  return { ok: true, uid };
});

// Admin-only — list pending + active users for the manager.html panel.
//
// Phase 2.5+ (2026-05-22): the client used to run two direct Firestore
// queries against /users — `where('pendingApproval','==',true)` and
// `where('organizationId','==',callerOrg)`. The rule split into
// allow get/list kept failing the list query with "Missing or insufficient
// permissions" even with a fresh ID token containing role=admin.
// Rather than fight the static analyzer further, we move the queries
// server-side. Admin SDK bypasses rules entirely and we sanitise the
// payload before returning to the client (no internal-only fields leak).
exports.cloudFn_listUsers = onCall(async (request) => {
  // 2026-05-22 (Phase A) — Developer can list cross-tenant.
  const token = assertActiveAuth(request);
  const isDev = isPlatformAdminToken(token);
  if (!isDev && token.role !== "admin") {
    throw new HttpsError("permission-denied", "Admin only.");
  }
  const adminOrg = canonicalOrgId(token.organizationId);
  if (!isDev && !adminOrg) {
    throw new HttpsError("permission-denied", "Admin missing organizationId.");
  }

  function _sanitize(uid, d) {
    return {
      uid,
      email: d.email || "",
      displayName: d.displayName || "",
      role: d.role || "",
      organizationId: d.organizationId || "",
      pendingOrgId: d.pendingOrgId || "",  // ← Phase A.2 Magic URL marker
      expiresAt: Number(d.expiresAt || 0),
      signupTier: d.signupTier || "",
      selfProvisioned: d.selfProvisioned === true,
      requestedAt: d.requestedAt && d.requestedAt.toMillis ? d.requestedAt.toMillis() : null,
      lastSeenAt: d.lastSeenAt && d.lastSeenAt.toMillis ? d.lastSeenAt.toMillis() : null,
      pendingApproval: d.pendingApproval === true,
      revoked: d.revoked === true
    };
  }

  // Run both queries in parallel. Either can fail; surface the error
  // for that bucket separately so the UI can still render the other.
  // Developer: list ALL users across all tenants. Admin: limit to own org.
  const adminOrgScope = orgIdsForScope(adminOrg);
  const activeQuery = isDev
    ? db.collection("users")
    : db.collection("users").where("organizationId", "in", adminOrgScope);
  const [pendingRes, activeRes] = await Promise.allSettled([
    db.collection("users").where("pendingApproval", "==", true).get(),
    activeQuery.get()
  ]);

  const pending = [];
  const active  = [];
  if (pendingRes.status === "fulfilled") {
    pendingRes.value.docs.forEach((doc) => {
      const d = doc.data();
      const sanitised = _sanitize(doc.id, d);
      // 2026-05-22 (Phase A.2) — Magic-URL scoping. For admins, hide
      // pending requests that targeted a DIFFERENT tenant (the user
      // hit the wrong magic link or had stale localStorage). Also
      // hide pending with NO pendingOrgId at all — those are
      // generic signups that only a developer should triage.
      // Developer callers see everything regardless.
      if (!isDev) {
        if (!sanitised.pendingOrgId) return;
        if (canonicalOrgId(sanitised.pendingOrgId) !== adminOrg) return;
      }
      pending.push(sanitised);
    });
  }
  if (activeRes.status === "fulfilled") {
    activeRes.value.docs.forEach((doc) => {
      const d = doc.data();
      if (d.revoked === true) return; // hide revoked from active list
      active.push(_sanitize(doc.id, d));
    });
  }

  // 2026-05-22 (Phase A.1) — Enrich each entry with the developer
  // flag from Firebase Auth custom claims (not stored on the user
  // doc). Then HIDE developer accounts from non-developer callers
  // — tenant admins shouldn't see / be able to mutate the platform
  // owner. Developer callers see them with a flag so the UI can
  // render a 🛡️ badge + disable the role controls.
  const allUids = [...new Set([...active.map(u => u.uid), ...pending.map(u => u.uid)])];
  const claimsByUid = new Map();
  if (allUids.length > 0) {
    try {
      const records = await admin.auth().getUsers(
        allUids.map((uid) => ({ uid }))
      );
      (records.users || []).forEach((u) => {
        claimsByUid.set(u.uid, u.customClaims || {});
      });
    } catch (e) {
      // Non-fatal — fall back to no enrichment. Behaviour matches the
      // pre-2026-05-22 listUsers (no badge, no hiding).
      console.warn("getUsers enrichment failed:", e && e.message);
    }
  }
  function enrich(u) {
    const claimSet = claimsByUid.get(u.uid) || {};
    return {
      ...u,
      developer: claimSet.developer === true || claimSet.role === "developer" || u.role === "developer"
    };
  }
  const enrichedActive  = active.map(enrich);
  const enrichedPending = pending.map(enrich);
  const visibleActive  = isDev
    ? enrichedActive
    : enrichedActive.filter((u) => !u.developer);
  const visiblePending = isDev
    ? enrichedPending
    : enrichedPending.filter((u) => !u.developer);

  return {
    ok: true,
    pending: visiblePending,
    active: visibleActive,
    callerOrg: adminOrg || "",
    isDev,
    serverTimeMs: Date.now()
  };
});

// ────────────────────────────────────────────────────────────────
// Phase A — Developer Console (2026-05-22)
// Tenant provisioning + cross-tenant queries. All restricted to
// callers carrying `developer: true` — admins cannot self-promote
// their own tier or onboard a new tenant.
// ────────────────────────────────────────────────────────────────

// Developer-only — create a new tenant. The first admin then signs
// up via the normal email/Google flow and the developer approves them
// into this org via the existing cloudFn_approveUser path.
exports.cloudFn_createTenant = onCall(async (request) => {
  const token = assertActiveAuth(request);
  if (!isPlatformAdminToken(token)) {
    throw new HttpsError("permission-denied", "Developer only.");
  }
  const d = request.data || {};
  const orgId = String(d.orgId || "").trim();
  const name  = String(d.name  || "").trim();
  if (!orgId || !ORG_ID_REGEX.test(orgId)) {
    throw new HttpsError("invalid-argument", "orgId must match /^org_[a-z0-9_-]{2,32}$/");
  }
  if (!name) throw new HttpsError("invalid-argument", "Tenant name is required.");
  const pkg = String(d.package || "starter").trim();
  if (!["starter", "pro", "enterprise"].includes(pkg)) {
    throw new HttpsError("invalid-argument", "Bad package.");
  }
  const defaultRole = String(d.defaultRole || "inspector").trim();
  if (!ALLOWED_ROLES.includes(defaultRole)) {
    throw new HttpsError("invalid-argument", "Bad defaultRole.");
  }
  if (defaultRole === "developer") {
    throw new HttpsError("invalid-argument", "Tenant defaultRole cannot be developer.");
  }
  const max = d.maxUsers || {};
  const maxUsers = {
    inspector: Math.max(0, Number(max.inspector) || 50),
    manager:   Math.max(0, Number(max.manager)   || 5),
    admin:     Math.max(0, Number(max.admin)     || 2),
  };
  const contactEmail = String(d.contactEmail || "").trim();

  const ref = db.collection("tenants").doc(orgId);
  const existing = await ref.get();
  if (existing.exists) {
    throw new HttpsError("already-exists",
      "Tenant " + orgId + " already exists. Use a different orgId.");
  }
  await ref.set({
    name, package: pkg, defaultRole, maxUsers, contactEmail,
    createdBy: request.auth.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { ok: true, orgId, name, package: pkg };
});

// Developer-only — list every tenant for the Developer Console UI.
// Sanitised payload — no internal timestamps that callers might cache
// to the wrong type.
exports.cloudFn_listTenants = onCall(async (request) => {
  const token = assertActiveAuth(request);
  if (!isPlatformAdminToken(token)) {
    throw new HttpsError("permission-denied", "Developer only.");
  }
  const snap = await db.collection("tenants").get();
  const byOrg = new Map();
  snap.docs.forEach((doc) => {
    const d = doc.data() || {};
    const orgId = canonicalOrgId(doc.id);
    const entry = {
      orgId,
      sourceOrgId: doc.id,
      aliasOrgIds: orgIdsForScope(orgId).filter((id) => id !== orgId),
      name: d.name || "",
      package: d.package || "starter",
      defaultRole: d.defaultRole || "inspector",
      maxUsers: d.maxUsers || {},
      contactEmail: d.contactEmail || "",
      createdAt: d.createdAt && d.createdAt.toMillis ? d.createdAt.toMillis() : null,
      updatedAt: d.updatedAt && d.updatedAt.toMillis ? d.updatedAt.toMillis() : null,
      // Self-serve signup metadata (Layer C) — lets the developer console
      // surface "new trial signups" without a separate query. Additive only.
      selfProvisioned: d.selfProvisioned === true,
      signupTier: d.signupTier || (d.subscription === "trial_solo" ? "trial" : (d.subscription === "free" ? "free" : "")),
      subscription: d.subscription || "",
      subscriptionExpiresAt: typeof d.subscriptionExpiresAt === "number" ? d.subscriptionExpiresAt : null,
      trialStartedAt: d.trialStartedAt && d.trialStartedAt.toMillis ? d.trialStartedAt.toMillis() : null,
    };
    const existing = byOrg.get(orgId);
    if (!existing || doc.id === orgId) byOrg.set(orgId, entry);
  });
  const tenants = Array.from(byOrg.values());
  return { ok: true, tenants };
});

// Admin-only claim setter. Bootstrap: first admin gets claims set via
// Firebase Console (Auth → user → custom claims). After that, only an
// existing admin can promote / re-org / demote other users.
exports.adminSetUserClaims = onCall(async (request) => {
  const token = assertActiveAuth(request);
  const isPlatformAdmin = isPlatformAdminToken(token);
  if (!isPlatformAdmin && token.role !== "admin") {
    throw new HttpsError("permission-denied", "Admin only.");
  }
  let { uid, organizationId, role } = request.data || {};
  if (!uid || typeof uid !== "string") {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  role = normalizeManagedRole(role);
  if (role === "developer") organizationId = BUILTFLOW_ORG_ID;
  else organizationId = canonicalOrgId(organizationId);
  if (!ORG_ID_REGEX.test(organizationId || "")) {
    throw new HttpsError("invalid-argument", "Bad organizationId.");
  }
  if (!isPlatformAdmin && organizationId !== token.organizationId) {
    throw new HttpsError("permission-denied", "Cross-tenant claim changes require Builtflow platform admin.");
  }
  if (!ALLOWED_ROLES.includes(role)) {
    throw new HttpsError("invalid-argument", "Bad role.");
  }
  await assertTenantExists(organizationId);
  const requestedExpiresAt = request.data && "expiresAt" in request.data
    ? request.data.expiresAt
    : (role === "developer" ? 0 : Date.now() + 365 * 24 * 60 * 60 * 1000);
  const access = resolveManagedAccess({
    requestedRole: role,
    requestedExpiresAt,
    requestedOrganizationId: organizationId,
    currentOrganizationId: organizationId,
    isPlatformAdmin
  });
  await admin.auth().setCustomUserClaims(uid, access.claims);
  // 2026-05-24 (Phase A.3) — see cloudFn_approveUser; same rationale.
  await revokeRefreshTokensBestEffort(uid);
  // Mirror into users/{uid} for UI display + future "live" role lookups.
  await db.collection("users").doc(uid).set({
    organizationId: access.organizationId,
    role: access.role,
    expiresAt: access.expiresAt,
    developer: access.developerRole ? true : FieldValue.delete(),
    // 2026-12-01: giving access again also ends an earlier removal (LINE invite
    // issuer check and LINE sign-in both read users/{uid}.revoked).
    revoked: false, revokedAt: FieldValue.delete(), revokedBy: FieldValue.delete(), revokedReason: FieldValue.delete(),
    updatedBy: request.auth.uid,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  return { ok: true, claims: access.claims };
});

// ── LINE sign-in (plan 2.1 D2, 2026-11-17) ─────────────────────────────
// A LIFF page inside LINE sends liff.getIDToken(); LINE verifies it for OUR
// LINE Login channel; the user gets a Firebase custom token for uid
// "line:<LINE user id>". New people join with a one-time invite code.
// Logic + tests: ./lineSignIn.js, tests/functions-line-signin-checks.js.
// Needs before deploy: LINE_LOGIN_CHANNEL_ID (params/.env), and the
// function's service account must have "Service Account Token Creator".
const { defineString } = require("firebase-functions/params");
const LINE_LOGIN_CHANNEL_ID = defineString("LINE_LOGIN_CHANNEL_ID", { default: "" });
const lineAuth = require("./lineSignIn");
const LINE_INVITES = "lineInvites"; // doc id = sha256 of the code; functions-only (no client rule)

exports.cloudFn_lineSignIn = onCall(async (request) => {
  const data = request.data || {};
  const result = await lineAuth.lineSignIn({ idToken: data.idToken, inviteCode: data.inviteCode }, {
    now: Date.now(),
    verify: (idToken) => lineAuth.verifyLineIdToken({ idToken, channelId: LINE_LOGIN_CHANNEL_ID.value(), fetch: fetch }),
    getUser: async (uid) => {
      const s = await db.collection("users").doc(uid).get();
      return s.exists ? s.data() : null;
    },
    redeemInvite: (hash, uid, now) => db.runTransaction(async (tx) => {
      const ref = db.collection(LINE_INVITES).doc(hash);
      const snap = await tx.get(ref);
      const inv = snap.exists ? snap.data() : null;
      const chk = lineAuth.checkInvite(inv, now, uid);
      if (!chk.ok) return chk;
      // M2 (2026-12-01): the issuer must still be allowed to issue this invite
      // right now (not removed, same org, role still allows it, not expired).
      const issuerSnap = inv.createdBy ? await tx.get(db.collection("users").doc(inv.createdBy)) : null;
      let issuerClaims = null;
      try { issuerClaims = inv.createdBy ? ((await admin.auth().getUser(inv.createdBy)).customClaims || {}) : null; } catch (e) {
        if (e && e.code === "auth/user-not-found") issuerClaims = null; else throw e; // temporary → caller answers "unavailable"
      }
      const issuer = issuerClaims ? { claims: issuerClaims, revoked: !!(issuerSnap && issuerSnap.exists && issuerSnap.data().revoked === true) } : null;
      const iss = lineAuth.checkIssuer(issuer, inv, now,
        { canonicalize: canonicalOrgId, platformOrg: BUILTFLOW_ORG_ID, isPlatformAdmin: isPlatformAdminToken });
      if (!iss.ok) return iss;
      tx.update(ref, { usedBy: uid, usedAt: FieldValue.serverTimestamp(), reserved: true });
      return { ok: true, invite: inv };
    }),
    provision: async (uid, inv, profile, inviteHash) => {
      // Same gate as approveUser: no non-developer in the platform org, lifetime
      // access only if a developer issued the invite.
      const access = resolveManagedAccess({
        requestedRole: inv.role,
        requestedExpiresAt: inv.accessExpiresAt,
        requestedOrganizationId: inv.organizationId,
        currentOrganizationId: inv.organizationId,
        isPlatformAdmin: inv.createdByDeveloper === true
      });
      await assertTenantExists(access.organizationId);
      try { await admin.auth().getUser(uid); } catch (e) {
        await admin.auth().createUser({ uid: uid, displayName: profile.name || undefined });
      }
      await admin.auth().setCustomUserClaims(uid, access.claims);
      // One batch: the user doc (M3: clears an earlier removal) and the invite
      // marked done (M4: nobody, not even this user, can replay it later).
      const batch = db.batch();
      batch.set(db.collection("users").doc(uid), {
        organizationId: access.organizationId, role: access.role, expiresAt: access.expiresAt,
        displayName: profile.name || "", provider: "line",
        pendingApproval: false, invitedBy: inv.createdBy || "",
        revoked: false, revokedAt: FieldValue.delete(), revokedBy: FieldValue.delete(), revokedReason: FieldValue.delete(),
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      batch.update(db.collection(LINE_INVITES).doc(inviteHash), { done: true, doneAt: FieldValue.serverTimestamp() });
      await batch.commit();
    },
    createCustomToken: (uid) => admin.auth().createCustomToken(uid),
  });
  if (result.status === "error") {
    throw new HttpsError(result.code === "failed-precondition" ? "failed-precondition"
      : result.code === "unavailable" ? "unavailable" : "unauthenticated", result.reason);
  }
  return result; // { status: ok | needs_invite | invite_invalid, reason?, token? }
});

exports.cloudFn_createLineInvite = onCall(async (request) => {
  const token = assertActiveAuth(request);
  const data = request.data || {};
  const plan = lineAuth.planInvite(token, { role: data.role, organizationId: data.organizationId },
    { canonicalize: canonicalOrgId, platformOrg: BUILTFLOW_ORG_ID });
  if (!plan.ok) throw new HttpsError(plan.code, plan.reason);
  await assertTenantExists(plan.organizationId);
  const isDev = token.developer === true || token.role === "developer";
  const days = Math.min(14, Math.max(1, Number(data.validDays) || 7));
  const TRIAL_DEFAULT_MS = 30 * 24 * 60 * 60 * 1000; // same default as approveUser
  const accessExpiresAt = (isDev && data.accessExpiresAt !== undefined) ? Number(data.accessExpiresAt) : Date.now() + TRIAL_DEFAULT_MS;
  for (let i = 0; i < 5; i++) {
    const code = lineAuth.newInviteCode();
    const ref = db.collection(LINE_INVITES).doc(lineAuth.hashInviteCode(code));
    try {
      await ref.create({
        organizationId: plan.organizationId, role: plan.role, accessExpiresAt: accessExpiresAt,
        expiresAt: Date.now() + days * 24 * 60 * 60 * 1000, createdBy: request.auth.uid,
        createdByDeveloper: isDev, usedBy: null, createdAt: FieldValue.serverTimestamp()
      });
      return { ok: true, code: code, validDays: days, role: plan.role, organizationId: plan.organizationId };
    } catch (e) { /* hash collision (create() fails if it exists) → try another code */ }
  }
  throw new HttpsError("internal", "Could not create an invite code. Try again.");
});

// LINE Messaging API webhook (v1: FAQ/pricing auto-reply) — implemented in ./line.js
const line = require("./line");
// 2026-06-09 — developer-only LIVE config for the LINE chatbot (persona /
// temperature / model / memory). functions/line.js reads platform/botConfig and
// merges over code defaults — so the owner tunes tone + creativity in Manager
// WITHOUT a redeploy. action: get | set.
exports.cloudFn_setBotConfig = onCall(async (request) => {
  const token = assertActiveAuth(request);
  if (!isPlatformAdminToken(token)) {
    throw new HttpsError("permission-denied", "Developer only.");
  }
  const ref = db.doc("platform/botConfig");
  const action = (request.data && request.data.action) || "get";
  if (action === "get") {
    const snap = await ref.get();
    return { ok: true, config: snap.exists ? snap.data() : {} };
  }
  if (action === "set") {
    const d = request.data || {};
    const patch = {};
    if (typeof d.systemPrompt === "string") patch.systemPrompt = d.systemPrompt.slice(0, 4000);
    if (d.temperature != null) {
      const t = Number(d.temperature);
      if (!Number.isFinite(t) || t < 0 || t > 2) throw new HttpsError("invalid-argument", "temperature must be 0–2.");
      patch.temperature = t;
    }
    if (typeof d.model === "string" && d.model.trim()) patch.model = d.model.trim().slice(0, 60);
    if (d.maxOutputTokens != null) {
      const m = Number(d.maxOutputTokens);
      if (!Number.isFinite(m) || m <= 0 || m > 2048) throw new HttpsError("invalid-argument", "maxOutputTokens must be 1–2048.");
      patch.maxOutputTokens = Math.floor(m);
    }
    if (d.memoryTurns != null) {
      const n = Number(d.memoryTurns);
      if (!Number.isFinite(n) || n < 0 || n > 20) throw new HttpsError("invalid-argument", "memoryTurns must be 0–20.");
      patch.memoryTurns = Math.floor(n);
    }
    if (typeof d.enabled === "boolean") patch.enabled = d.enabled;
    patch.updatedAt = FieldValue.serverTimestamp();
    patch.updatedBy = request.auth.uid;
    await ref.set(patch, { merge: true });
    return { ok: true, config: patch };
  }
  throw new HttpsError("invalid-argument", "Bad action (get|set).");
});

exports.cloudFn_lineWebhook = line.cloudFn_lineWebhook;

// 2026-05-31 (Layer C Phase 2) — Notify the platform owner via LINE push when a
// customer self-provisions a new tenant (trial/free signup). Target userIds live
// in Firestore `platform/notifications.ownerLineUserIds` — set by an admin only
// (signup data is customer PII; NEVER self-serve). Unset → logs + no-ops.
// Best-effort: a push failure never blocks the signup (trigger is post-write).
const { onDocumentCreated } = require("firebase-functions/v2/firestore");

exports.cloudFn_onTenantCreated = onDocumentCreated(
  { document: "tenants/{orgId}", secrets: [line.LINE_CHANNEL_ACCESS_TOKEN] },
  async (event) => {
    try {
      const snap = event.data;
      const d = (snap && snap.data()) || {};
      if (d.selfProvisioned !== true) return; // only self-serve signups, not admin-created tenants
      if (d.signupNotifiedAt) return;         // dedupe guard — already alerted (defensive vs retry / re-create)
      const orgId = canonicalOrgId(event.params.orgId);

      let targets = [];
      try {
        const cfg = await db.doc("platform/notifications").get();
        const arr = cfg.exists && cfg.data() && cfg.data().ownerLineUserIds;
        if (Array.isArray(arr)) targets = arr.filter(function (x) { return typeof x === "string" && x; });
      } catch (e) {
        console.error("[signup-notify] read config failed", e && e.message);
      }
      if (!targets.length) {
        console.warn("[signup-notify] no ownerLineUserIds configured — skipping push for", orgId);
        return;
      }

      const tier = d.subscription === "trial_solo" ? "ทดลองใช้ (Trial 30 วัน)"
                 : d.subscription === "free" ? "ฟรี (Free)"
                 : (d.subscription || "—");
      const text =
        "🆕 มีลูกค้าสมัครใหม่!\n\n" +
        "ชื่อ: " + (d.name || "—") + "\n" +
        "อีเมล: " + (d.contactEmail || "—") + "\n" +
        "แพ็กเกจ: " + tier + "\n" +
        "Org ID: " + orgId + "\n\n" +
        "ดูรายละเอียดที่ Manager → Developer Console";

      await Promise.all(targets.map(function (uid) {
        return line.linePush(uid, [{ type: "text", text: text }]);
      }));
      // dedupe stamp — mark notified AFTER a successful push so a failed push can still retry later.
      // (merge-update does NOT re-trigger onDocumentCreated, which only fires on create.)
      try { await snap.ref.set({ signupNotifiedAt: FieldValue.serverTimestamp() }, { merge: true }); }
      catch (e) { console.error("[signup-notify] stamp failed", e && e.message); }
      console.log("[signup-notify] pushed signup alert for", orgId, "to", targets.length, "target(s)");
    } catch (e) {
      console.error("[signup-notify] error", e && e.message);
    }
  }
);

// 2026-06-07 — Notify the platform owner when a NEW self-serve signup is WAITING
// for approval (the gated 30-day trial). Flow: cloudFn_selfProvision returns
// trial-needs-approval → the client calls cloudFn_requestAccess which CREATES the
// pending users/{uid} doc. onTenantCreated never fires for a gated trial (no
// tenant is created), so without this the customer sits in pending limbo and the
// owner is unaware. onDocumentCreated fires ONLY on the first create →
// re-sign-ins (merge-updates) don't re-alert (auto-dedup).
exports.cloudFn_onPendingSignup = onDocumentCreated(
  { document: "users/{uid}", secrets: [line.LINE_CHANNEL_ACCESS_TOKEN] },
  async (event) => {
    try {
      const snap = event.data;
      const d = (snap && snap.data()) || {};
      // Only a brand-new SELF-SERVE pending signup:
      //   • pendingApproval === true (waiting for a human)
      //   • no organizationId        (not already provisioned — e.g. free signup)
      //   • no pendingOrgId          (magic-link joins are approved by the tenant's
      //                               OWN admin, not the platform owner — skip)
      if (d.pendingApproval !== true) return;
      if (d.organizationId) return;
      if (d.pendingOrgId) return;

      let targets = [];
      try {
        const cfg = await db.doc("platform/notifications").get();
        const arr = cfg.exists && cfg.data() && cfg.data().ownerLineUserIds;
        if (Array.isArray(arr)) targets = arr.filter(function (x) { return typeof x === "string" && x; });
      } catch (e) {
        console.error("[pending-notify] read config failed", e && e.message);
      }
      if (!targets.length) {
        console.warn("[pending-notify] no ownerLineUserIds configured — skipping trial-pending push");
        return;
      }

      const who = d.displayName || (d.email ? String(d.email).split("@")[0] : "ลูกค้าใหม่");
      const text =
        "🆕 มีลูกค้าขอทดลองใช้ 30 วัน — รออนุมัติ\n\n" +
        "ชื่อ: " + who + "\n" +
        "อีเมล: " + (d.email || "—") + "\n\n" +
        "เปิด Manager → จัดการ User → อนุมัติได้เลยครับ";

      await Promise.all(targets.map(function (uid) {
        return line.linePush(uid, [{ type: "text", text: text }]);
      }));
      console.log("[pending-notify] pushed trial-pending alert to", targets.length, "target(s)");
    } catch (e) {
      console.error("[pending-notify] error", e && e.message);
    }
  }
);

// 2026-05-31 (Layer C Phase 2 · Wave C) — developer-only management of the LINE
// signup-notification targets (platform/notifications.ownerLineUserIds). Replaces
// the set-owner-line-id.js script for day-to-day add/remove + a test push. Targets
// are PII-adjacent (they receive customer name/email) → isPlatformAdminToken ONLY.
// Actions: list | add | remove | test.
exports.cloudFn_setSignupNotifyTargets = onCall(
  { secrets: [line.LINE_CHANNEL_ACCESS_TOKEN] },
  async (request) => {
    const token = assertActiveAuth(request);
    if (!isPlatformAdminToken(token)) {
      throw new HttpsError("permission-denied", "Developer only.");
    }
    const ref = db.doc("platform/notifications");
    const action = (request.data && request.data.action) || "list";
    const uid = ((request.data && request.data.userId) || "").trim();
    const LINE_ID = /^U[0-9a-f]{32}$/i;

    if (action === "add") {
      if (!LINE_ID.test(uid)) throw new HttpsError("invalid-argument", "Invalid LINE userId (expect U + 32 hex).");
      await ref.set({ ownerLineUserIds: FieldValue.arrayUnion(uid), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    } else if (action === "remove") {
      if (!uid) throw new HttpsError("invalid-argument", "userId required.");
      await ref.set({ ownerLineUserIds: FieldValue.arrayRemove(uid), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    } else if (action === "test") {
      if (!LINE_ID.test(uid)) throw new HttpsError("invalid-argument", "Invalid LINE userId.");
      await line.linePush(uid, [{ type: "text", text: "✅ ทดสอบแจ้งเตือนสมัครใหม่ — PiChang Inspect\nถ้าเห็นข้อความนี้ = userId นี้รับ push ได้ปกติ" }]);
    } else if (action !== "list") {
      throw new HttpsError("invalid-argument", "Unknown action.");
    }

    const snap = await ref.get();
    const targets = (snap.exists && snap.data() && snap.data().ownerLineUserIds) || [];
    return { ok: true, targets: targets.filter(function (x) { return typeof x === "string" && x; }) };
  }
);

// 2026-06-12 — In-app Help/Support: a signed-in customer types the issue inside
// the app and it lands in the platform owner's LINE (same ownerLineUserIds
// pipeline as the signup alerts). Deliberately NOT assertActiveAuth — an
// EXPIRED customer is exactly who needs to reach support. The report is
// persisted to supportReports FIRST (admin-SDK only; no client rules exist for
// it) so nothing is lost if the LINE push fails. Throttle: 1 report / 60 s per
// uid via supportThrottle/{uid} to keep a stuck retry-loop from spamming LINE.
exports.cloudFn_reportIssue = onCall(
  { secrets: [line.LINE_CHANNEL_ACCESS_TOKEN] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");
    const token = request.auth.token || {};
    const uid = request.auth.uid;

    const message = String((request.data && request.data.message) || "").trim();
    const page = String((request.data && request.data.page) || "").slice(0, 80);
    if (message.length < 5) throw new HttpsError("invalid-argument", "กรุณาพิมพ์รายละเอียดอย่างน้อย 5 ตัวอักษร");
    if (message.length > 1000) throw new HttpsError("invalid-argument", "ข้อความยาวเกิน 1,000 ตัวอักษร");

    const thRef = db.doc("supportThrottle/" + uid);
    const th = await thRef.get();
    const last = (th.exists && th.data().lastAt && typeof th.data().lastAt.toMillis === "function")
      ? th.data().lastAt.toMillis() : 0;
    if (Date.now() - last < 60 * 1000) {
      throw new HttpsError("resource-exhausted", "ส่งถี่เกินไป — รอสักครู่แล้วลองอีกครั้ง");
    }
    await thRef.set({ lastAt: FieldValue.serverTimestamp() }, { merge: true });

    const report = {
      uid,
      email: token.email || null,
      organizationId: token.organizationId || null,
      role: token.role || null,
      page,
      message,
      createdAt: FieldValue.serverTimestamp(),
    };
    const doc = await db.collection("supportReports").add(report);

    let delivered = 0;
    try {
      const cfg = await db.doc("platform/notifications").get();
      const targets = ((cfg.exists && cfg.data() && cfg.data().ownerLineUserIds) || [])
        .filter(function (x) { return typeof x === "string" && x; });
      if (targets.length) {
        const text =
          "🐞 แจ้งปัญหาจากในแอป\n\n" +
          "องค์กร: " + (report.organizationId || "—") + "\n" +
          "ผู้ใช้: " + (report.email || uid) + "\n" +
          "หน้า: " + (page || "—") + "\n\n" +
          message;
        await Promise.all(targets.map(function (to) {
          return line.linePush(to, [{ type: "text", text: text }]);
        }));
        delivered = targets.length;
      } else {
        console.warn("[report-issue] no ownerLineUserIds configured — report saved only");
      }
    } catch (e) {
      console.error("[report-issue] LINE push failed (report is saved)", e && e.message);
    }
    return { ok: true, id: doc.id, delivered };
  }
);

// Phase 3d (R4) — resolve a unit's plan floors + pins for the Excel bake.
// Mirrors getUnitById's docId→unitNumber fallback so the planPins subcollection
// (stored under the RESOLVED unit DOC id) is read from the right place, and the
// legacy single-planImage migration (defects.html / pdfReport) so old units
// still get a floors[0]. → { floors, pins }.
async function loadUnitPlanData(db, inspection) {
  const empty = { floors: [], pins: [] };
  const unitId = (inspection && (inspection.unitId || inspection.roomId)) || "";
  if (!unitId) return empty;

  let unitDoc = await db.collection("units").doc(unitId).get();
  if (!unitDoc.exists) {
    // The inspection may reference a human unitNumber, not the docId.
    const org = (inspection && inspection.organizationId) || "";
    let q = db.collection("units").where("unitNumber", "==", unitId);
    if (org) q = q.where("organizationId", "==", org);
    const snap = await q.limit(1).get();
    if (snap.empty) return empty;
    unitDoc = snap.docs[0];
  }
  const unit = unitDoc.data() || {};

  let floors = Array.isArray(unit.planFloors) ? unit.planFloors : [];
  if (!floors.length && unit.planImage && unit.planImage.downloadUrl) {
    floors = [Object.assign({ floorId: "f_legacy", label: "ชั้น 1", order: 1 }, unit.planImage)];
  }
  if (!floors.length) return empty;

  const pinsSnap = await db.collection("units").doc(unitDoc.id).collection("planPins").get();
  const pins = pinsSnap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
  return { floors: floors, pins: pins };
}

// ════════════════════════════════════════════════════════════════════
// cloudFn_exportInspectionExcel (Phase 2B-2) — server-side .xlsx with
// EMBEDDED photos. Impure orchestrator: auth → Firestore read → Storage
// download → sharp resize/convert → pure builder → upload → signed URL.
//
// LAZY-LOAD (Codex review): exceljs + sharp are required INSIDE the
// handler, not at module top level — Firebase evaluates this whole file
// on every function's cold start, so a top-level require of these heavy
// deps would tax signOff/approveUser/line/etc. The pure builder + model
// keep the testable core out of this impure path.
// ════════════════════════════════════════════════════════════════════
exports.cloudFn_exportInspectionExcel = onCall(
  { memory: "512MiB", timeoutSeconds: 120 },
  async (request) => {
    const token = assertActiveAuth(request);
    const isDev = isPlatformAdminToken(token);
    const { inspectionId } = request.data || {};
    if (!inspectionId) {
      throw new HttpsError("invalid-argument", "inspectionId required.");
    }

    const snap = await db.collection("inspections").doc(inspectionId).get();
    if (!snap.exists) throw new HttpsError("not-found", "Inspection not found.");
    const inspection = snap.data();

    // Tenant + role gate (pure, unit-tested). Canonicalizes BOTH the token
    // org and the doc org (legacy alias org_anvinest_001 vs org_anvinest is
    // the same tenant). Export = evidence photos + full detail → restricted
    // to developer OR same-org admin/manager/inspector (viewer/contractor
    // denied). canonicalOrg is what we key the export path on.
    const { resolveExportAccess, EXPORT_CAPS } = require("./inspectionExportAccess");
    const access = resolveExportAccess({
      tokenOrg: token.organizationId,
      tokenRole: token.role,
      isDeveloper: isDev,
      inspectionOrg: inspection.organizationId,
      canonicalize: canonicalOrgId,
    });
    if (!access.allowed) {
      throw new HttpsError(access.code || "permission-denied",
        access.reason || "Export not allowed.");
    }
    const orgId = access.canonicalOrg;

    // Lazy — only the export path pays the heavy require cost.
    const { buildExportModel } = require("./inspectionExportModel");
    const { buildInspectionWorkbook } = require("./inspectionXlsx");
    const sharp = require("sharp");

    const model = buildExportModel(inspection);

    // Download + downscale every NON-pending photo to a jpeg buffer. The loop
    // lives in inspectionPhotoFetch so its workload caps + pre-download size
    // gate are unit-testable with a fake bucket/sharp (see
    // tests/functions-photo-fetch-checks.js): an oversized photo must be
    // skipped from metadata WITHOUT ever calling download(). Caps protect the
    // 512MiB function; exceeding any cap SKIPS the extra photo gracefully
    // (counted), never fails the export — same degrade-graceful rule as HEIC.
    const bucket = admin.storage().bucket();
    // VERIFY-001 (2026-11-16) — the admin SDK ignores storage.rules, and these
    // paths come from documents inspectors can write: only read files of THIS
    // org (same rule as storage.rules). Legacy paths without an org pass only
    // when their inspection doc belongs to this org (inspectionInCallerOrg).
    const { isAllowedPhotoPath, isAllowedPlanPath, legacyInspectionIdsOf } = require("./storagePathGuard");
    const legacyInspectionIds = new Set();
    {
      const allPaths = [];
      (model.points || []).forEach((pt) => (pt.photos || []).forEach((ph) => { if (ph && ph.storagePath) allPaths.push(ph.storagePath); }));
      const ids = Array.from(legacyInspectionIdsOf(allPaths)).slice(0, 50);
      for (const id of ids) {
        try {
          const d = id === inspectionId ? snap : await db.collection("inspections").doc(id).get();
          if (d.exists && canonicalOrgId((d.data() || {}).organizationId) === orgId) legacyInspectionIds.add(id);
        } catch (e) { console.warn("export: legacy photo org check failed", id, e && e.message); }
      }
    }
    const pathCtx = { orgId: orgId, canonicalize: canonicalOrgId, legacyInspectionIds: legacyInspectionIds };
    const { fetchPhotoBuffers } = require("./inspectionPhotoFetch");
    const { images, skippedPhotos, capHit } = await fetchPhotoBuffers({
      points: model.points,
      bucket: bucket,
      sharp: sharp,
      caps: EXPORT_CAPS,
      onWarn: (photoId, msg) => console.warn("export: skip photo", photoId, msg),
      isAllowedPath: (p) => isAllowedPhotoPath(p, pathCtx),
    });

    // Phase 3d (R4) — bake each Fail point's plan pin onto its floor plan so the
    // Excel "ตำแหน่งบนแบบ" column MATCHES the PDF report. Reads the unit's
    // planFloors[] + planPins subcollection with the admin SDK; the bake loop
    // (caps + pre-download size gate) lives in inspectionPlanFetch so it is
    // unit-testable with a fake bucket/sharp. Non-fatal: the export still
    // renders without thumbnails if anything here fails.
    const { fetchPlanPinImages, _pkey } = require("./inspectionPlanFetch");
    let planImages = {};
    try {
      const planData = await loadUnitPlanData(db, inspection);
      if (planData.floors.length && planData.pins.length) {
        const res = await fetchPlanPinImages({
          points: model.points,
          floors: planData.floors,
          pins: planData.pins,
          bucket: bucket,
          sharp: sharp,
          onWarn: (id, msg) => console.warn("export: skip plan", id, msg),
          isAllowedPath: (p) => isAllowedPlanPath(p, pathCtx),
        });
        planImages = res.planImages;
      }
    } catch (e) {
      console.warn("export: plan-pin bake skipped", e && e.message);
    }

    // Shape model points → builder points (photoIds that actually embedded;
    // planKey matches a baked plan thumbnail to its row).
    const builderPoints = model.points.map((p) => ({
      no: p.no, category: p.category, name: p.name, pointNo: p.pointNo,
      result: p.result, severity: p.severity, note: p.note, forcePass: p.forcePass,
      photoIds: (p.photos || []).map((r) => r.photoId).filter((id) => images[id]),
      planKey: _pkey(p.itemId, p.instId),
    }));

    // Brand logo (2026-06-07) — embed the tenant's custom logo at the sheet top,
    // rendered to a CONTAINED png via sharp (fit:'inside' preserves aspect ratio →
    // square AND rectangular logos, no stretch; also rasterises SVG). Only fires
    // when the tenant uploaded a real data-URL logo (org built-in defaults are a
    // relative path / absent → no logo). Non-fatal: export proceeds without it.
    let logo = null;
    try {
      const brandSnap = await db.collection("tenants").doc(orgId)
        .collection("config").doc("branding").get();
      const logoDataUrl = brandSnap.exists ? (brandSnap.data() || {}).logoDataUrl : "";
      const m = typeof logoDataUrl === "string" ? logoDataUrl.match(/^data:[^,]*,(.*)$/) : null;
      if (m) {
        const isB64 = /;base64/i.test(logoDataUrl.split(",")[0]);
        const buf = isB64 ? Buffer.from(m[1], "base64")
                          : Buffer.from(decodeURIComponent(m[1]), "utf8");
        const out = await sharp(buf)
          .resize(150, 44, { fit: "inside", withoutEnlargement: true })
          .png()
          .toBuffer({ resolveWithObject: true });
        logo = { buffer: out.data, extension: "png", width: out.info.width, height: out.info.height };
      }
    } catch (e) {
      console.warn("export: logo skipped", e && e.message);
    }

    const xlsxBuffer = await buildInspectionWorkbook({
      sheetName: "Inspection",
      points: builderPoints,
      images,
      planImages,
      logo,
      // The "ตำแหน่งบนแบบ" column is shown only when the inspection uses plans.
      planEnabled: !!inspection.planPinEnabled,
    });

    // Photos that could not be embedded (pending upload, download/decode
    // failed, or skipped by a workload cap).
    const embedded = Object.keys(images).length;
    let totalReal = 0;
    model.points.forEach((p) => (p.photos || []).forEach((r) => { if (!r.pendingUpload) totalReal++; }));
    const pendingCount = model.pendingCount + Math.max(0, totalReal - embedded);

    const warnings = [];
    if (capHit) {
      warnings.push("Some photos were skipped because the export size limit was reached.");
    }

    const round = inspection.round || 1;
    // orgId = the CANONICAL org from the access gate (path stays stable even
    // for legacy alias docs).
    const outPath = `exports/${orgId}/${inspectionId}/inspection-r${round}.xlsx`;
    const file = bucket.file(outPath);
    await file.save(xlsxBuffer, {
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      resumable: false,
      metadata: { cacheControl: "private, max-age=0" },
    });

    // Short-lived signed URL. NOTE (deploy): the runtime service account
    // needs roles/iam.serviceAccountTokenCreator for getSignedUrl to sign.
    const [signedUrl] = await file.getSignedUrl({
      action: "read",
      expires: Date.now() + 30 * 60 * 1000,   // 30 min
    });

    return {
      ok: true,
      signedUrl,
      fileName: `inspection-r${round}.xlsx`,
      pointCount: builderPoints.length,
      embeddedPhotos: embedded,
      skippedPhotos,
      pendingCount,
      warnings,
    };
  }
);
