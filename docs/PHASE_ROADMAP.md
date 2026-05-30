# Retail Inspection App - Phase Roadmap

> ⚠️ **ORIGINAL BUILD ROADMAP (Phase 0-10) — ALL COMPLETED, SUPERSEDED.**
> This is the original MVP build order (foundation → data → submit → defects →
> sign-off → manager → dashboard → offline → hardening). Every phase here is done.
> The app has since moved through a second roadmap: re-inspection core, defect
> 7-state lifecycle, **Phase 2.5 multi-tenancy**, **Phase 11.1 hardening**, and
> Layer A/B/C billing. **The current forward plan is Phase 12** (security gaps in
> `docs/THREAT_MODEL.md`) + **Billing Phase 2/3** + **contractor flow**.
> See the PT Brain Master Note (`01-Projects/Retail-Inspection-APP/`) for the live state.

This roadmap is the working order for the app. Do not jump to dashboards or PDF before the data foundation is reliable.

## Phase 0 - Foundation Decision

Goal: lock architecture before coding.

Deliverables:

- Confirm Firebase project.
- Confirm roles.
- Confirm project/unit naming.
- Confirm checklist template source.
- Confirm whether app is internal-only or project-member controlled.
- Confirm v3.1 schema as baseline.

Exit criteria:

- Core schema approved.
- No more major schema changes before MVP.

## Phase 1 - Firebase Foundation

Goal: create safe backend foundation.

Build:

- Firebase project setup.
- Firebase Auth.
- Firestore.
- Firebase Storage.
- Firebase Hosting.
- Cloud Functions project.
- `users` collection.
- `projectMembers` collection.
- Firestore rules.
- Storage rules.
- `firestore.indexes.json`.

Exit criteria:

- Viewer cannot write.
- Inspector cannot access PII.
- Manager can access PII.
- Client cannot write auditLogs.
- Client cannot delete Storage files.

## Phase 2 - Master Data

Goal: build the base data structure.

Build:

- Projects CRUD.
- Units CRUD.
- Unit archive instead of delete.
- `units/{unitId}/pii/owner`.
- `checklistTemplates`.
- `checklistTemplates/{templateId}/versions`.

Exit criteria:

- Units are linked to projectId.
- PII is not stored in unit root document.
- Template version can be loaded for inspection creation.

## Phase 3 - Draft Inspection

Goal: create inspection form that saves reliably.

Build:

- Start Inspection flow.
- Select `handoverStage`: `before | after`.
- Select `inspectionType`: `initial | follow_up | final`.
- Pre-allocate inspectionId.
- Snapshot checklist template into inspection.items.
- Draft inspection document.
- Autosave every 3 seconds.
- Photo upload using pre-allocated inspectionId.

Exit criteria:

- Refresh page does not lose draft.
- Photo path uses final inspectionId.
- Autosave writes one inspection document.
- No defect docs created until submit.

## Phase 4 - Submit Engine

Goal: make submitted records trustworthy.

Build:

- `cloudFn_submitInspection`.
- Server-side validation.
- Server-side result computation.
- Server-side defect creation.
- `linkedDefectId` writeback.
- Unit status update.

Exit criteria:

- Client cannot fake final result.
- Pending checklist cannot submit.
- Fail without severity cannot submit.
- Partial submit failure does not leave inconsistent data.

## Phase 5 - Defect / Punch List

Goal: manage failed items across rounds.

Build:

- Defects collection UI.
- Defect status: `open | in_fix | fixed | verified | waived`.
- Defect filters by project/unit/severity/status.
- Follow-up inspection creation.
- `linkedDefectId` on follow-up items.

Exit criteria:

- Round 2 can inspect previous failed items.
- Defect history is not lost.
- Waive action cannot be done directly by inspector.

## Phase 6 - Sign-Off & Lock

Goal: make inspection legally stable after approval.

Build:

- Signature canvas.
- Upload owner signature.
- `cloudFn_signOffInspection`.
- ownerName snapshot from PII.
- ownerAcceptedResult.
- ownerAcceptedDefectIds.
- signedDeviceInfo.
- signedIpHash.
- isFinal lock.

Exit criteria:

- Signed inspection cannot be edited by client.
- Owner phone/email/nationalId are not copied into inspection.
- Signature path is stored.
- Unlock only via admin Cloud Function.

## Phase 7 - Manager Controls & Audit

Goal: handle exceptions safely.

Build:

- `cloudFn_overrideResult`.
- `cloudFn_waiveDefect`.
- `cloudFn_archiveUnit`.
- `cloudFn_unlockInspection`.
- Audit logs viewer.

Exit criteria:

- All sensitive actions create auditLogs.
- auditLogs cannot be edited or deleted.
- Client cannot write auditLogs directly.

## Phase 8 - Dashboard & Reports

Goal: make data useful for management.

Build:

- Dashboard by project.
- Unit status summary.
- Inspection result summary.
- Defect KPIs.
- Overdue defect table.
- handoverStage filter.
- PDF report.
- Export Excel / Google Sheet optional.

Exit criteria:

- Manager can see open/in_fix/overdue defects.
- Report includes photos and signatures.
- Before/After can be filtered separately.

## Phase 9 - Offline & Reliability

Goal: protect field work from data loss.

Build:

- Offline Firestore persistence.
- Upload retry queue.
- Unsynced photo indicator.
- Draft recovery.
- Conflict handling.
- Error logging.

Exit criteria:

- Inspector can continue during weak internet.
- Failed uploads are visible.
- Submit is blocked until required uploads are synced.

## Phase 10 - Hardening & Migration

Goal: prepare for production.

Build:

- Security rule tests.
- Cloud Function tests.
- Data migration from Apps Script/Sheet.
- Performance review.
- Backup/export strategy.
- User training flow.

Exit criteria:

- Existing prototype data migrated or archived.
- Roles tested.
- Rules tested.
- Production deployment ready.

## MVP Scope

MVP includes:

- Phase 1 Firebase Foundation.
- Phase 2 Master Data.
- Phase 3 Draft Inspection.
- Phase 4 Submit Engine.

MVP should not prioritize:

- Advanced dashboard.
- PDF.
- Full offline retry queue.
- Photos index.
- Full audit UI.

Those should come after the core data cannot be lost.
