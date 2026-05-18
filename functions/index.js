const crypto = require("node:crypto");
const admin = require("firebase-admin");
const { onCall, HttpsError } = require("firebase-functions/v2/https");

admin.initializeApp();
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
const PUBLIC_USER_ID = "public-link-user";

function roleFrom(request) {
  if (!request.auth) return "admin";
  return request.auth && request.auth.token && request.auth.token.role
    ? request.auth.token.role
    : "viewer";
}

function assertRole(request, allowed) {
  const role = roleFrom(request);
  if (!allowed.includes(role)) throw new HttpsError("permission-denied", "Insufficient role.");
  return { uid: request.auth ? request.auth.uid : PUBLIC_USER_ID, role };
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
  const { uid } = assertRole(request, ["admin", "manager", "inspector"]);
  const inspectionId = request.data && request.data.inspectionId;
  if (!inspectionId) throw new HttpsError("invalid-argument", "inspectionId is required.");

  const inspRef = db.collection("inspections").doc(inspectionId);
  let resultPayload = null;

  await db.runTransaction(async (tx) => {
    const inspSnap = await tx.get(inspRef);
    if (!inspSnap.exists) throw new HttpsError("not-found", "Inspection not found.");
    const inspection = { id: inspSnap.id, ...inspSnap.data() };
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

exports.cloudFn_signOffInspection = onCall(async (request) => {
  const { uid } = assertRole(request, ["admin", "manager"]);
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
  const { uid } = assertRole(request, ["admin", "manager"]);
  const { inspectionId, newResult, reason } = request.data || {};
  if (!inspectionId || !newResult || !reason || reason.length < 10) {
    throw new HttpsError("invalid-argument", "inspectionId, newResult, and reason are required.");
  }
  const inspRef = db.collection("inspections").doc(inspectionId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(inspRef);
    if (!snap.exists) throw new HttpsError("not-found", "Inspection not found.");
    const before = snap.data();
    const auditRef = db.collection("auditLogs").doc();
    tx.set(auditRef, {
      targetType: "inspection",
      targetId: inspectionId,
      action: "override_result",
      before: { overallResult: before.overallResult, overallResultSource: before.overallResultSource },
      after: { overallResult: newResult, overallResultSource: "manager_override" },
      reason,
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
  const { uid } = assertRole(request, ["admin", "manager"]);
  const { defectId, reason } = request.data || {};
  if (!defectId || !reason || reason.length < 10) throw new HttpsError("invalid-argument", "defectId and reason are required.");
  const ref = db.collection("defects").doc(defectId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Defect not found.");
    const before = snap.data();
    tx.set(db.collection("auditLogs").doc(), {
      targetType: "defect",
      targetId: defectId,
      action: "waive_defect",
      before: { status: before.status },
      after: { status: "waived" },
      reason,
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
  const { uid } = assertRole(request, ["admin", "manager"]);
  const { unitId, reason } = request.data || {};
  if (!unitId || !reason || reason.length < 10) throw new HttpsError("invalid-argument", "unitId and reason are required.");
  const ref = db.collection("units").doc(unitId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Unit not found.");
    tx.set(db.collection("auditLogs").doc(), {
      targetType: "unit",
      targetId: unitId,
      action: "archive_unit",
      before: { isArchived: snap.data().isArchived || false },
      after: { isArchived: true },
      reason,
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
  const { uid } = assertRole(request, ["admin"]);
  const { inspectionId, reason } = request.data || {};
  if (!inspectionId || !reason || reason.length < 20) throw new HttpsError("invalid-argument", "inspectionId and a detailed reason are required.");
  const ref = db.collection("inspections").doc(inspectionId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Inspection not found.");
    tx.set(db.collection("auditLogs").doc(), {
      targetType: "inspection",
      targetId: inspectionId,
      action: "unlock_inspection",
      before: { isFinal: true, workflowStatus: snap.data().workflowStatus },
      after: { isFinal: false, workflowStatus: "submitted" },
      reason,
      performedBy: uid,
      performedAt: FieldValue.serverTimestamp()
    });
    tx.update(ref, {
      isFinal: false,
      lockedAt: null,
      lockedBy: null,
      workflowStatus: "submitted",
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, inspectionId };
});
