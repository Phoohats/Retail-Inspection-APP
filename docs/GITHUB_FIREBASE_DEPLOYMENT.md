# GitHub + Firebase Deployment Guide

Date: 2026-05-03

Use this guide when preparing the Retail Inspection App for GitHub and Firebase.

## Current Release State

Local MVP status:

```text
Phase 1 - Firebase foundation scaffold: local checks passed
Phase 2 - Master data foundation: local workflow passed
Phase 3 - Draft inspection: local workflow passed
Phase 4 - Submit engine: local workflow passed
```

Production blockers:

```text
Firebase credentials are placeholders.
Firebase Auth and custom claims are not configured.
npm is not available in this Codex session, so Functions dependencies are not installed.
Rules/functions/indexes are not deployed or live-tested.
```

## GitHub Preparation

Before pushing:

1. Confirm no real secrets are in the repo.
2. Keep `.gitignore`.
3. Commit source, docs, tests, Firebase config scaffolds, and skills.
4. Do not commit generated backup zip files from `versions/`.
5. Do not commit `node_modules/` or `functions/node_modules/`.

Recommended commands:

```powershell
git init
git status
git add .
git status
git commit -m "Prepare retail inspection Firebase MVP"
git branch -M main
git remote add origin <your-github-repo-url>
git push -u origin main
```

If Git warns about large files, check `versions/` and remove staged zip files:

```powershell
git restore --staged versions/*.zip
```

## Firebase Project Setup

Create or choose a Firebase project.

Enable:

- Firebase Authentication
- Firestore Database
- Firebase Storage
- Firebase Hosting
- Cloud Functions

Recommended Auth provider for internal use:

- Google Sign-In with company domain restriction, or
- Email/password during early testing

## Firebase Config

Update:

```text
src/config/firebase.js
.firebaserc
```

In `src/config/firebase.js`, replace:

```text
YOUR_API_KEY
YOUR_PROJECT.firebaseapp.com
YOUR_PROJECT_ID
YOUR_PROJECT.appspot.com
YOUR_SENDER_ID
YOUR_APP_ID
```

In `.firebaserc`, replace:

```text
YOUR_PROJECT_ID
```

with the Firebase project ID.

Firebase Web config is not a service-account secret. It must be served to the browser. Security must come from Auth, Firestore Rules, Storage Rules, and Cloud Functions validation.

Do not commit service account JSON files.

## Install Tooling

Install Node.js LTS and Firebase CLI on the development machine:

```powershell
node --version
npm --version
npm install -g firebase-tools
firebase login
```

Install Functions dependencies:

```powershell
npm install --prefix functions
```

Run checks:

```powershell
npm run check:syntax
npm run check
npm run check:release
```

## Deploy Order

Use this order for the first test deploy:

```powershell
firebase use <your-firebase-project-id>
firebase deploy --only firestore:rules
firebase deploy --only firestore:indexes
firebase deploy --only storage
firebase deploy --only functions
firebase deploy --only hosting
```

Or after the first successful setup:

```powershell
npm run deploy
```

## Custom Claims

Roles expected by rules/functions:

```text
admin
manager
inspector
viewer
```

Set custom claims from a trusted admin environment using Firebase Admin SDK.

Example pseudo-code:

```js
await admin.auth().setCustomUserClaims(uid, { role: "admin" });
await admin.auth().setCustomUserClaims(uid, { role: "manager" });
await admin.auth().setCustomUserClaims(uid, { role: "inspector" });
await admin.auth().setCustomUserClaims(uid, { role: "viewer" });
```

Users must sign out and sign in again after claims change.

## Required Live Tests

After deploy, test with separate accounts:

- Viewer can read non-PII but cannot write.
- Inspector can create units/inspections but cannot read `units/{id}/pii/owner`.
- Manager can read/write PII.
- Client cannot create `auditLogs`.
- Client cannot delete Storage files.
- Submit inspection via Cloud Function creates defects and updates unit status atomically.
- Signed/final inspection cannot be edited from client.

## Release Notes

Current app uses Vanilla JS root HTML pages:

```text
index.html
inspect.html
dashboard.html
```

Development-only files are excluded from Firebase Hosting in `firebase.json`.

Runtime files that must be hosted:

```text
assets/**
src/data/**
src/config/firebase.js
index.html
inspect.html
dashboard.html
```

