# Retail Inspection App

Retail Unit / Room Handover Inspection app for Ananda Retail.

Current baseline: Core Schema v3.1.

Start here:

```text
SKILL.md
docs/CORE_SCHEMA_V3_1.md
docs/PHASE_ROADMAP.md
docs/PHASE_STATUS.md
docs/PROGRESS_LOG.md
docs/PROJECT_STRUCTURE.md
```

## Current Mode

The app currently runs in localStorage fallback mode until Firebase credentials are added in:

```text
src/config/firebase.js
```

Core local flow already exists:

- Units data layer.
- Draft inspection with embedded checklist items.
- Autosave.
- Photo path convention (projectId/unitId/inspectionId/itemId/photoId).
- Submit computation (pass / conditional_pass / fail).
- Defect creation with linkedDefectId on failed items.
- Defect punch list page (`defects.html`) — open/in_fix/fixed/verified/waived workflow.
- Sign-off with signature canvas (`inspect.html` — submitted state).
- Dashboard with unit KPIs + defect KPIs (`dashboard.html`).

Cloud Functions are scaffolded but not deployed yet.

## Local Smoke Test

Use any local HTTP server. Example:

```powershell
python -m http.server 4175 --bind 127.0.0.1 --directory .
```

Then open:

```text
http://127.0.0.1:4175/index.html
```

## Checks

After Node/npm is available:

```powershell
npm run check:syntax
npm run check
npm run check:release
```

Direct Node checks that work without npm scripts:

```powershell
node tests/phase1-checks.js
node tests/phase4-local-workflow.js
node tests/release-readiness.js
```

## GitHub / Firebase

Read before upload/deploy:

```text
docs/GITHUB_FIREBASE_DEPLOYMENT.md
docs/PRODUCTION_READINESS_CHECKLIST.md
docs/RELEASE_REPORT.md
```

## Important

Do not hard-delete inspection data. Do not use `rooms` as a new source of truth. Read `SKILL.md` before making changes.
