# Phase 4 Local MVP Report

Date: 2026-05-03 15:40

## Result

Phase 1-4 local MVP foundation is implemented and tested.

This means the app can be developed and verified locally through the core handover inspection flow:

```text
Unit master data
  -> Draft inspection
  -> Embedded checklist items
  -> Submit validation
  -> Computed overallResult
  -> Defect creation
  -> linkedDefectId on failed items
  -> Unit status/latestInspectionId update
```

Firebase production validation is still pending because real credentials, Auth/custom claims, npm/Functions dependencies, and deployment are not available in this session.

## Update Program Status

```text
TL1 - Module checks: passed
TL2 - Integration workflow checks: passed
TL3 - Local app smoke checks: passed
Main - Local MVP can continue from Phase 5 after Firebase blockers are handled or while staying in local mode
```

Backup created before this work:

```text
versions/retail-inspection_20260503_153840_before_phase4_local_mvp.zip
```

## Phase Coverage

### Phase 1 - Firebase Foundation

Local/scaffold status: passed.

Covered:

- Firebase config files exist.
- Firestore rules exist.
- Storage rules exist.
- Firestore indexes contain Core v3.1 targets.
- Cloud Functions source exists.
- Hosting ignores development-only folders.
- Update Program skill is installed.

Still pending:

- Real Firebase credentials.
- Firebase Auth.
- Custom claims.
- npm/Firebase CLI availability.
- Functions dependency install.
- Deploy and live rule/function tests.

### Phase 2 - Master Data

Local foundation status: passed.

Covered:

- `units` is source of truth.
- Legacy `rooms` aliases are compatibility only.
- Unit creation stores local v3.1 fields.
- Project metadata can be created/derived from unit data.
- Archive behavior replaces hard delete.

Still pending:

- Full project CRUD UI.
- Manager/admin PII UI.
- Firestore live validation.

### Phase 3 - Draft Inspection

Local foundation status: passed.

Covered:

- Pre-allocated inspection IDs exist.
- Draft inspections save with embedded checklist items.
- `handoverStage`, `inspectionType`, template IDs, inspector fields, and item arrays are present.
- Autosave path uses one parent inspection document.

Still pending:

- Live Firebase Storage upload validation.
- Upload retry/unsynced photo reliability work.

### Phase 4 - Submit Engine

Local foundation status: passed.

Covered:

- Pending checklist items block submit.
- All pass/na computes `pass`.
- Minor-only fails compute `conditional_pass`.
- Major/critical fails compute `fail`.
- Failed items create `defects`.
- Failed items receive `linkedDefectId`.
- Unit status/currentRound/latestInspectionId updates after submit.
- `cloudFn_submitInspection` scaffold exists for production hardening.

Still pending:

- Install Functions dependencies.
- Deploy callable function.
- Switch production client submit path to callable function when Functions SDK is configured.
- Live transaction validation.

## Tests Run

```text
node --check tests/phase4-local-workflow.js
node tests/phase4-local-workflow.js
node tests/phase1-checks.js
node --check functions/index.js
node --check src/data/firestore.js
node --check src/data/storage.js
node --check src/data/checklist-template.js
curl -I http://127.0.0.1:4175/index.html
curl -I http://127.0.0.1:4175/inspect.html
curl -I http://127.0.0.1:4175/dashboard.html
```

Outcome:

- All Node syntax checks passed.
- Phase 1 architecture checks passed.
- Phase 2-4 local workflow checks passed.
- Local HTTP smoke checks returned `200 OK` for all three main pages.

## Important Blockers

1. `npm` is not available in PATH in this session, so `npm install --prefix functions` cannot run yet.
2. Firebase credentials are still placeholders in `src/config/firebase.js`.
3. Firebase Auth/custom claims are not configured.
4. Firestore rules, Storage rules, indexes, and Functions have not been deployed/live-tested.

## Recommended Next Step

Proceed to Phase 5 only if continuing local product features is acceptable.

For production readiness, first finish the Firebase live path:

```text
Install/enable npm + Firebase CLI
  -> add Firebase credentials
  -> enable Auth
  -> set admin/manager/inspector/viewer custom claims
  -> install Functions dependencies
  -> deploy rules/indexes/storage/functions
  -> live-test submitInspection transaction
```

