# Retail Inspection App AI Handoff Skill

Use this skill when working inside this project.

Project path:

```text
D:/Phongsathorn Thongdee/OneDrive/OneDrive - ANANDA DEVELOPMENT PUBLIC COMPANY LIMITED/Desktop/Retail inspection APP
```

## Purpose

This app is a Retail Unit / Room Handover Inspection system for Ananda Retail. The core goal is reliable inspection data that does not disappear: units, checklist results, photos, defects, follow-up rounds, sign-off, and audit logs.

The current baseline is Core Schema v3.1. Read these files before making changes:

```text
docs/CORE_SCHEMA_V3_1.md
docs/PHASE_ROADMAP.md
docs/PROGRESS_LOG.md
docs/AI_UPDATE_PROTOCOL.md
skills/update-program/SKILL.md
```

## Non-Negotiable Rules

1. Use `units` as the core collection, not `rooms`.
   - Existing pages may still have backward-compatible names like `getRooms()` or `roomId`.
   - Do not introduce new `rooms` source-of-truth logic.

2. Do not hard delete legal inspection records.
   - Units, defects, inspections, photos, and audit logs must not be hard-deleted from normal UI.
   - Use archive fields or controlled Cloud Functions.

3. Do not store PII in unit root documents.
   - Owner phone, email, national ID belong in `units/{unitId}/pii/owner`.
   - Only ownerName may be snapshotted into inspection sign-off.

4. Do not write trusted final state from the client.
   - Submit, sign-off, override, waive, archive, and unlock belong in Cloud Functions.
   - Current local fallback has a client-side equivalent only for development.

5. Photos must use pre-allocated inspectionId.
   - No temporary paths like `tmp_{unitId}`.
   - Use `storagePath` as source of truth.
   - `downloadUrl` is cache only.

6. Checklist items are embedded in the inspection document for MVP.
   - This keeps autosave to one document write.
   - Failed items are duplicated into `defects` for queryable punch list tracking.

7. Every change must update progress documentation.
   - Update `docs/PROGRESS_LOG.md`.
   - If the phase status changes, update `docs/PHASE_STATUS.md`.
   - If schema changes, update `docs/CORE_SCHEMA_V3_1.md` or create a new version file.
   - This is mandatory for every AI agent and every work session.
   - Do not finish a response after changing files unless the progress log says what changed, what was tested, what remains, and what risks exist.
   - If work stops midway, log the partial state honestly.

8. Keep project structure intentional.
   - Runtime app code belongs under `src/`, `assets/`, root HTML pages, and Firebase config files.
   - Development-only documentation, skills, tests, scripts, and function source must not be treated as public app assets.
   - If moving files, update script references and `firebase.json` hosting ignore rules.

9. Follow the installed Update Program workflow for meaningful changes.
   - Read `skills/update-program/SKILL.md`.
   - Use TL1/TL2/TL3 thinking: module check, integration check, full-system/pre-merge check.
   - Create a timestamped backup in `versions/` before code, Firebase, schema, hosting, rules, or Cloud Functions changes.
   - Keep at least three recent backups.

## Current Technical Shape

Important files:

```text
index.html
inspect.html
dashboard.html
src/config/firebase.js
src/data/firestore.js
src/data/storage.js
src/data/checklist-template.js
firestore.rules
storage.rules
firestore.indexes.json
functions/index.js
functions/package.json
firebase.json
```

Current mode:

- Firebase config is placeholder by default.
- App runs in localStorage fallback mode until credentials are added.
- Data layer is Firebase-ready.
- Cloud Functions are scaffolded but dependencies are not installed/deployed yet.

## Implementation Order

Follow the phase roadmap. Prefer this order:

1. Finish Phase 1 Firebase foundation.
2. Finish Phase 2 master data.
3. Finish Phase 3 draft inspection.
4. Finish Phase 4 submit engine.
5. Only then work on defects, sign-off, dashboard, PDF, and offline hardening.

## When Editing

Before changes:

- Read `docs/PHASE_STATUS.md`.
- Read `docs/PROGRESS_LOG.md`.
- Identify current phase.
- Check if the change belongs to the current phase.
- Avoid unrelated refactors.

After changes:

- Run syntax checks when possible.
- Smoke-test affected pages.
- Update progress docs.
- Update `docs/PHASE_STATUS.md` if phase scope/status changed.
- Record commands/tests run.
- Record known risks or TODOs.
- Add a short "Next recommended step" when handing off.

## Mandatory Session Logging

At the end of every work session, append to `docs/PROGRESS_LOG.md` using the required format below. This applies even if the work was documentation-only.

Required fields:

- Phase
- Changed
- Tested
- Remaining
- Risks/Notes
- Next recommended step

If no tests were run, explicitly write:

```text
Tested:
- Not run. Reason: ...
```

## Testing Expectations

Minimum checks for data layer changes:

```text
node --check src/data/firestore.js
node --check src/data/storage.js
node --check src/data/checklist-template.js
node --check functions/index.js
```

If normal `node` is blocked, use the bundled Codex Node path if available.

Minimum local logic tests:

- Create unit.
- Create draft inspection.
- Submit all-pass inspection -> result `pass`, no defects.
- Submit inspection with one minor fail -> result `conditional_pass`, one defect, linkedDefectId written.
- Confirm `inspect.html`, `index.html`, `dashboard.html` serve over a local HTTP server.

Phase 1 architecture check:

```text
node tests/phase1-checks.js
```

Phase 2-4 local MVP workflow check:

```text
node tests/phase4-local-workflow.js
```

Release/GitHub/Firebase readiness check:

```text
node tests/release-readiness.js
```

Mobile UI readiness check:

```text
node tests/mobile-ui-readiness.js
```

Add-room regression check:

```text
node tests/add-room-regression.js
```

## Naming Guidelines

Use:

```text
unitId
projectId
inspectionId
handoverStage
inspectionType
overallResult
workflowStatus
linkedDefectId
storagePath
```

Avoid adding new:

```text
roomId as primary source of truth
overallStatus as primary source of truth
deleteRoom hard delete behavior
photo.url as source of truth
```

Compatibility aliases are acceptable while migrating old pages.

## Current MVP Definition

MVP is complete when the app has:

- Login and roles configured.
- Units linked to projects.
- Draft inspection autosaves.
- Photos upload using final inspectionId.
- Submit computes result server-side.
- Defects are created from failed items.
- Unit status updates after submit.

Do not treat dashboard/PDF as MVP blockers.

## Required Progress Update Format

Append entries to `docs/PROGRESS_LOG.md` like:

```text
## YYYY-MM-DD HH:mm - Agent/Developer Name

Phase: Phase X - Name
Changed:
- ...

Tested:
- ...

Remaining:
- ...

Risks/Notes:
- ...

Next recommended step:
- ...
```

Update `docs/PHASE_STATUS.md` when a phase moves from pending to in progress or completed.
