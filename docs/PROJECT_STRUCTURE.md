# Project Structure

This document explains where files should live as development continues.

## Current Runtime Files

These are served by Firebase Hosting or the local HTTP server:

```text
index.html
inspect.html
dashboard.html
assets/
src/
```

Current HTML pages are still root-level static pages. This keeps the app simple while it is a vanilla JS/PWA project.

## Firebase Files

```text
firebase.json
.firebaserc
firestore.rules
storage.rules
firestore.indexes.json
functions/
```

`functions/` is development/deployment source for Cloud Functions. It must not be served as public hosting content.

## Source Code Layout

```text
src/config/
src/data/
src/domain/
src/services/
src/ui/
src/utils/
```

### src/config

Firebase configuration and runtime flags.

Current file:

```text
src/config/firebase.js
```

### src/data

Data access layer. This layer may talk to Firestore, Storage, or localStorage fallback.

Current files:

```text
src/data/firestore.js
src/data/storage.js
src/data/checklist-template.js
```

### src/domain

Future home for pure business logic:

- result computation
- defect lifecycle rules
- inspection workflow rules
- schema validators

Do not put DOM code here.

### src/services

Future home for app services:

- callable Cloud Function wrappers
- auth/session service
- project membership service
- export/report service

### src/ui

Future home for reusable UI rendering helpers and components if the app remains vanilla JS.

### src/utils

Future home for small utilities:

- date formatting
- id generation
- HTML escaping
- file helpers

## Documentation Layout

```text
docs/
docs/architecture/
docs/learning/
```

Core docs remain at the top of `docs/` so AI agents find them quickly.

Architecture-specific notes belong in:

```text
docs/architecture/
```

Learning and AI-use retrospectives belong in:

```text
docs/learning/
```

## Skills

```text
SKILL.md
skills/ai-learning-summary/SKILL.md
skills/update-program/SKILL.md
```

`SKILL.md` is the project handoff skill. The `skills/` folder contains portable skills that other AI agents can follow.

## Scripts

```text
scripts/
```

Future scripts should go here:

- data migration
- seed templates
- local checks
- export utilities

## Tests

```text
tests/
```

Future tests should go here:

- rules tests
- Cloud Function tests
- data layer tests
- smoke tests

Current checks:

```text
tests/phase1-checks.js
tests/phase4-local-workflow.js
tests/release-readiness.js
```

## Update Program Work Areas

```text
versions/
modules/
```

`versions/` stores timestamped backups before meaningful changes.

`modules/` is reserved for TL1/TL2/TL3 staging when future work is large enough to benefit from isolated module development.

## Hosting Ignore Policy

Because `firebase.json` uses `"public": "."`, development-only folders must be ignored by hosting:

```text
docs
functions
skills
scripts
tests
versions
modules
firestore.rules
storage.rules
firestore.indexes.json
src/config/firebase.js
```

Keep this list updated when adding new non-public folders.

Note: `src/config/firebase.js` is intentionally hosted because the browser needs Firebase Web config at runtime. It must not contain service-account secrets.
