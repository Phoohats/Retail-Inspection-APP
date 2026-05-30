# Retail Inspection App - Phase Status

> ⚠️ **HISTORICAL SNAPSHOT (2026-05-03) — SUPERSEDED.**
> This file describes the early local-MVP era when the app was a public-link prototype
> ("Firebase credentials are placeholders", "not yet a Git repository"). All of that is
> now false. Since this snapshot the app shipped **Phase 2.5 multi-tenancy**,
> **Phase 11.1 security hardening** (150/150 rule+CF tests), and **Layer A/B/C
> go-to-market** with self-serve onboarding. It is a live multi-tenant SaaS.
> **Authoritative current status:** the PT Brain Master Note
> (`01-Projects/Retail-Inspection-APP/Retail-Inspection-APP Master Note.md`),
> `docs/THREAT_MODEL.md` (Phase 12 open gaps), and `docs/PROGRESS_LOG.md`.
> Kept for historical accuracy of the build phase only.

Last updated: 2026-05-03 (Phase 5/6/8 implemented)

Legend:

```text
[ ] Pending
[~] In progress
[x] Locally implemented / scaffolded
[!] Needs Firebase live validation
```

## Current Summary

The project has reached Phase 6 local MVP coverage. Phases 5, 6, and 8 have been implemented locally:

- **Phase 5 (Defects):** `defects.html` punch list page with full open→in_fix→fixed→verified/waived workflow, KPIs, filters, waive modal.
- **Phase 6 (Sign-off):** Signature canvas modal in `inspect.html`. Smart button visibility (Submit/Sign Off/Save Draft) based on `workflowStatus`. Local fallback + Cloud Function path.
- **Phase 8 (Dashboard):** Defect KPIs row added, `overallResult` and `unitId` fields corrected throughout.

Firebase credentials are still placeholders, so live Firebase Auth/Rules/Storage/Functions are not yet validated. Release prep files are in place. The folder is not yet initialized as a Git repository.

## Phase Status

### Phase 0 - Foundation Decision

Status: `[x]`

Done:

- Core v3.1 schema accepted as baseline.
- Architecture target confirmed: Firebase Auth + Firestore + Storage + Cloud Functions.
- `docs/CORE_SCHEMA_V3_1.md` created.
- `docs/PHASE_ROADMAP.md` created.

Remaining:

- Confirm actual Firebase project credentials.
- Confirm final role/custom-claim setup.

### Phase 1 - Firebase Foundation

Status: `[~] [!]`

Done:

- `firebase.json` updated with Firestore rules, indexes, Storage rules, and Functions source.
- `firestore.rules` rewritten for v3.1 intent (v3.1 bug fixes applied 2026-05-03):
  - BUG-02 fixed: `workflowStatus` added to `notChangingLockedFields()` — client can no longer bypass cloudFn_submitInspection
  - BUG-05 fixed: `/projectMembers/{memberDocId}` and `/users/{uid}` rules added
  - BUG-06 fixed: `createdBy == callerUid()` enforced on create rules for projects, units, inspections, defects
  - `callerUid()` helper function added
  - `notChangingLockedFields()` helper function added
- `storage.rules` rewritten to block client delete and restrict upload by role.
- `firestore.indexes.json` created with 15 Core v3.1 composite indexes.
- `functions/index.js` bug fixes applied (2026-05-03):
  - BUG-01 fixed: `overallStatus` legacy field removed from cloudFn_submitInspection and cloudFn_overrideResult
  - BUG-03 fixed: `ownerAcceptedResult` enum validation added to cloudFn_signOffInspection
- `functions/` scaffold with all 6 Cloud Functions created.
- `skills/update-program/SKILL.md` installed.
- `versions/` and `modules/` added for controlled backup/staging workflow.
- `tests/phase1-checks.js` added and passing locally for Phase 1 architecture checks.
- GitHub/Firebase release preparation files added.
- `firebase.json` now serves `src/config/firebase.js` intentionally.

Remaining:

- Add real Firebase credentials in `src/config/firebase.js`.
- Enable Firebase Auth.
- Configure custom claims.
- Install Functions dependencies. Current blocker: `npm` is not available in PATH on this machine/session.
- Deploy rules/indexes/functions.
- Live-test Firestore and Storage rules.
- Live-test callable Functions with Firebase Auth custom claims.
- Initialize Git and push to GitHub when ready.

### Phase 2 - Master Data

Status: `[x] local foundation, [~] UI expansion, [!] Firebase live validation needed`

Done:

- Data layer now uses `units` as source of truth.
- Backward-compatible aliases keep existing `getRooms/saveRoom/deleteRoom` calls working.
- `deleteRoom` now maps to archive behavior instead of hard delete.
- Project derivation from units exists in local fallback.
- `saveUnit()` creates/derives project metadata locally.
- `tests/phase4-local-workflow.js` verifies unit creation and project lookup.

Remaining:

- Build full project CRUD UI.
- Build PII sub-document UI for manager/admin.
- Build checklist template version UI/seed workflow.
- Live-test unit/project writes against Firebase rules.

### Phase 3 - Draft Inspection

Status: `[x] local fallback, [!] Firebase live validation needed`

Done:

- `inspect.html` rebuilt for Core v3.1.
- Draft inspection pre-allocates inspectionId.
- Checklist items are embedded in inspection document.
- Autosave writes one inspection document.
- handoverStage and inspectionType are captured on inspection.
- Severity selector appears for fail items.
- Photo upload uses path with projectId/unitId/inspectionId/itemId/photoId.
- `tests/phase4-local-workflow.js` verifies draft creation keeps embedded checklist items.

Remaining:

- Live-test Firebase Storage upload after credentials.
- Add upload retry queue and unsynced photo indicator in later reliability phase.

### Phase 4 - Submit Engine

Status: `[x] local fallback + Cloud Function scaffold, [!] Firebase live validation needed`

Done:

- Local `submitInspection()` computes trusted result in data layer for fallback mode.
- Failed items create `defects`.
- Failed items receive `linkedDefectId`.
- Unit status/currentRound/latestInspectionId update after submit.
- `cloudFn_submitInspection` scaffold created in `functions/index.js`.
- `tests/phase4-local-workflow.js` verifies:
  - pending items are blocked
  - all pass/na submits as `pass`
  - minor-only fail submits as `conditional_pass`
  - major fail submits as `fail`
  - defects are queryable and linked back to failed items
  - unit status/latestInspectionId update after submit

Remaining:

- Install Functions dependencies. Current blocker: `npm` is not available in PATH on this machine/session.
- Deploy `cloudFn_submitInspection`.
- Change client to call callable function when Firebase Functions SDK is configured.
- Live-test transaction behavior.

### Phase 5 - Defect / Punch List

Status: `[x] local UI, [!] Firebase live validation needed`

Done:

- `defects` data model exists in data layer.
- Defects are created on submit.
- `defects.html` punch list page built:
  - KPI row: total, open, in_fix, fixed, verified, overdue
  - Filter bar: search, severity, status, project
  - Defect cards with status flow: open→in_fix→fixed→verified + waive path
  - Waive modal with reason (min 10 chars)
  - `advanceStatus()` calls `updateDefectStatus()` (Firebase merge + localStorage fallback)
  - URL params: `?unitId=` or `?projectId=` for pre-filtering
- `updateDefectStatus()` added to `src/data/firestore.js`.

Remaining:

- Build follow-up round workflow (reinspection linking).
- Live-test defect writes/reads against Firebase rules.

### Phase 6 - Sign-Off & Lock

Status: `[x] local UI, [!] Firebase live validation needed`

Done:

- Sign-off schema documented.
- `cloudFn_signOffInspection` scaffold created.
- Storage helper has `uploadSignature()`.
- Sign-off overlay modal with signature canvas built in `inspect.html`:
  - Mouse + touch drawing support
  - Staff name, owner name, ownerAcceptedResult select
  - Uploads signature blob via `uploadSignature()`, calls `cloudFn_signOffInspection` or local fallback
- Smart button visibility: Submit (draft only), Sign Off (submitted only), Save Draft (draft only).
- `signOffInspection()` added to `src/data/firestore.js` (local fallback).

Remaining:

- Deploy and live-test `cloudFn_signOffInspection` Cloud Function.
- Live-test signature upload to Firebase Storage.
- Enforce final lock with deployed live rules.

### Phase 7 - Manager Controls & Audit

Status: `[x] local UI, [!] Firebase live validation needed`

Done:

- Cloud Function scaffolds exist:
  - `cloudFn_overrideResult`
  - `cloudFn_waiveDefect`
  - `cloudFn_archiveUnit`
  - `cloudFn_unlockInspection`
- `auditLogs` rule denies client writes.
- `manager.html` built:
  - KPI row: submitted count, final count, override count, audit log count
  - Submitted inspections list with Override button
  - Final inspections list with Override + Unlock buttons
  - Archive Unit form
  - Audit logs list (Firebase mode) or empty state (local mode)
  - Override modal: new result dropdown + reason (min 10 chars), calls `cloudFn_overrideResult` or local fallback
  - Unlock modal: reason field, calls `cloudFn_unlockInspection` or local fallback
- `overrideInspectionResult()` added to `src/data/firestore.js` (local fallback, appends audit log)
- `unlockInspection()` added to `src/data/firestore.js` (resets workflowStatus to draft)
- `getAuditLogs()` added to `src/data/firestore.js`
- `_appendAuditLog()` private helper writes to `inspect_audit_logs` localStorage key
- Manager link added to bottom nav on `index.html` and `dashboard.html`
- `tests/phase7-manager-checks.js` added

Remaining:

- Deploy and live-test `cloudFn_overrideResult` and `cloudFn_unlockInspection`.
- Live-test audit log transactions.

### Phase 8 - Dashboard & Reports

Status: `[x] v3.1 fields updated, defect KPIs added, [!] Firebase live validation + PDF pending`

Done:

- Existing dashboard loads and reads compatibility aliases.
- Dashboard has smartphone KPI/chart/recent-list responsive rules.
- Defect KPIs row added: open defects, in_fix, overdue (pulls from `allDefects`).
- `renderRecentList()` uses `overallResult` (not `overallStatus`) and `unitId` (not `roomId`).
- `⚠️ Defects` button in header links to `defects.html`.
- `loadData()` loads defects in parallel via `getDefects()`.

Remaining:

- Add PDF/report flow.
- Live-test dashboard with real Firebase data.

### Cross-Phase - Smartphone UI

Status: `[x] responsive foundation, [!] real-device visual QA recommended`

Done:

- Shared CSS updated for mobile header wrapping, touch targets, safe-area bottom padding, full-width actions, bottom-sheet modals, and table horizontal scrolling.
- `index.html` filter bar and confirm dialog adapt to smartphone screens.
- `inspect.html` tabs, checklist item actions, photo thumbs, and sticky save/progress bar adapt to smartphone screens.
- `dashboard.html` KPI grid, chart cards, and recent list adapt to smartphone screens.
- `tests/mobile-ui-readiness.js` added and passing.

Remaining:

- Test on real iOS/Android devices after Firebase config is added.
- Consider replacing mojibake Thai strings in legacy HTML with clean UTF-8 Thai in a dedicated content cleanup pass.

### Phase 9 - Offline & Reliability

Status: `[x] retry queue + unsynced indicator, conflict handling pending`

Done:

- `enqueuePendingWrite(operation)` — queues failed writes to `inspect_pending_queue` in localStorage
- `processPendingQueue()` — retries queued ops when Firebase is available; drops ops after 5 retries
- `getPendingQueueCount()` — returns count of pending items
- `inspect.html` unsynced badge — shows 🔴 N unsynced in status bar when queue is non-empty
- `inspect.html` online/offline event listeners — shows offline toast, auto-processes queue on reconnect
- Failed photo uploads are enqueued with type `photo_retry` for later retry

Remaining:

- Full photo binary retry (currently stores metadata only; re-upload requires user action).
- Conflict handling for simultaneous edits.
- Service Worker / background sync (Phase 9 stretch goal).

### Phase 10 - Hardening & Migration

Status: `[~] migration script + phase7 test added`

Done:

- `scripts/migrate-from-sheets.js` — browser-console and Node.js dry-run migration helper
  - Maps legacy room/inspection JSON (Google Sheets export format) to Core v3.1 shape
  - Handles Thai status strings (ผ่าน→pass, ไม่ผ่าน→fail, รอตรวจ→pending)
  - Merges into existing localStorage without overwriting unrelated units
  - Node.js dry-run self-test included
- `tests/phase7-manager-checks.js` — 36-check structural test for Phase 7 + Phase 9

Remaining:

- Add Firestore rule unit tests (`tests/firestore-rules.test.js` via Firebase Emulator).
- Add Cloud Function unit tests.
- Production deployment checklist walk-through.
