# tests

Use this folder for project tests.

Recommended future tests:

- Firestore rules tests
- Storage rules tests
- Cloud Function transaction tests
- data layer local fallback tests
- inspection workflow smoke tests

Minimum MVP tests:

- all-pass submit
- minor-fail submit
- major/critical fail submit
- pending item submit blocked
- signed inspection locked

Current local checks:

```text
node tests/phase1-checks.js
node tests/phase4-local-workflow.js
node tests/release-readiness.js
node tests/mobile-ui-readiness.js
node tests/add-room-regression.js
```
