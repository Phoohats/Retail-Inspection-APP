# Production Readiness Checklist

Date: 2026-05-03

## A. Source Control

- [ ] `.gitignore` exists.
- [ ] Backup zip files under `versions/` are not staged.
- [ ] `node_modules/` and `functions/node_modules/` are not staged.
- [ ] No service account JSON files are staged.
- [ ] `README.md` explains current mode and local test.
- [ ] `SKILL.md` and `skills/update-program/SKILL.md` are committed for AI handoff.
- [ ] `docs/PROGRESS_LOG.md` is current.

## B. Firebase Config

- [ ] `.firebaserc` has the real Firebase project ID.
- [ ] `src/config/firebase.js` has real Firebase Web config.
- [ ] Firebase Auth is enabled.
- [ ] Firestore is enabled.
- [ ] Storage is enabled.
- [ ] Hosting is enabled.
- [ ] Functions are enabled.

## C. Roles

- [ ] `admin` custom claim tested.
- [ ] `manager` custom claim tested.
- [ ] `inspector` custom claim tested.
- [ ] `viewer` custom claim tested.
- [ ] Users refresh token by signing out/in after role assignment.

## D. Rules

- [ ] Firestore rules deployed.
- [ ] Storage rules deployed.
- [ ] Viewer cannot write.
- [ ] Inspector cannot read PII.
- [ ] Manager can read PII.
- [ ] Client cannot write audit logs.
- [ ] Client cannot delete Storage evidence.

## E. Functions

- [ ] `npm install --prefix functions` completed.
- [ ] `cloudFn_submitInspection` deployed.
- [ ] `cloudFn_signOffInspection` deployed.
- [ ] `cloudFn_overrideResult` deployed.
- [ ] `cloudFn_waiveDefect` deployed.
- [ ] `cloudFn_archiveUnit` deployed.
- [ ] `cloudFn_unlockInspection` deployed.
- [ ] Submit transaction tested with real Firestore.
- [ ] Audit transaction tested with real Firestore.

## F. Local Checks

- [ ] `npm run check:syntax`
- [ ] `npm run check`
- [ ] `npm run check:release`

Equivalent direct commands:

```powershell
node tests/phase1-checks.js
node tests/phase4-local-workflow.js
node tests/release-readiness.js
```

## G. App Smoke Tests

- [ ] `index.html` loads.
- [ ] `inspect.html` loads.
- [ ] `dashboard.html` loads.
- [ ] Create unit.
- [ ] Create draft inspection.
- [ ] Refresh and recover draft.
- [ ] Upload inspection photo.
- [ ] Submit all-pass inspection.
- [ ] Submit minor-fail inspection.
- [ ] Submit major-fail inspection.
- [ ] Defect appears after failed item.
- [ ] Unit status updates.

## H. Go / No-Go

Production can go live only when:

- [ ] No critical blockers remain.
- [ ] Auth roles have been tested.
- [ ] Rules have been tested against real users.
- [ ] Cloud Functions transactions have been tested.
- [ ] Owner PII access has been verified.
- [ ] A rollback plan exists.

