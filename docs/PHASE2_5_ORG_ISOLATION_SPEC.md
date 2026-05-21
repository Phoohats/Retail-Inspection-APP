# Phase 2.5 — Multi-tenancy + Audit Baseline (Implementation Spec)

> Self-contained spec. A fresh agent should be able to read **only this file**
> + `CLAUDE.md` + `docs/CORE_SCHEMA_V3_1.md` + `docs/PHASE1_REINSPECTION_SPEC.md`
> + `docs/PHASE2_DEFECT_LIFECYCLE_SPEC.md` and execute Phase 2.5 end-to-end.

**Status:** approved (2026-05-21) · ready to implement
**Estimated effort:** ~2–3 days · 1-2 commits · 1 schema-additive migration
**Branch:** `main`
**Parent task:** Block customer #2 onboarding (within 30 days). Phase 2.5 is the security/isolation baseline that must ship before any non-Anvinest tenant touches prod.

**Prerequisites:**
- Phase 1 shipped (`443e30a`) — multi-round + carry-forward
- Phase 2 shipped (`4b2880c`) — 7-state defect lifecycle
- ADR-001 shipped (`e598c59`) — force-not-pass flow

---

## 1. Goal

Today the app runs single-tenant (only Anvinest). Customer #2 = data leak risk until **every** Firestore read/write is gated by `organizationId`. Phase 2.5 closes that gap:

1. Add `organizationId` field to every collection (one-shot backfill — no lazy shim this time, see §2 decision #2)
2. Deploy Firestore security rules that enforce `request.auth.token.organizationId == doc.organizationId` for every read + write
3. Deploy `cloudFn_appendAuditLog` so audit entries can no longer be fabricated by malicious clients
4. Add role check to 3 destructive ops (`forcePass`, `unlockInspection`, sign-off-by-manager)
5. Users authenticate with `organizationId` + `role` baked into their Firebase Auth custom claims

After Phase 2.5, a tenant cannot read or write any document outside their `organizationId`. Customer #2 onboarding becomes a 1-step admin operation (create their org, create their users, set claims) instead of a refactor.

---

## 2. Locked decisions (อ่านจาก user 2026-05-21)

| # | Setting | Value |
|---|---|---|
| 1 | `organizationId` format | **Human-readable slug** — lowercase, no spaces, prefix `org_`. e.g. `org_anvinest`, `org_sansiri`. Must be unique at onboarding (admin checks). |
| 2 | Backfill strategy | **One-shot script** — `scripts/migrate-add-orgid.js`. Runs once before deploying rules. Every existing doc (units, inspections, defects, auditLogs, projects) gets `organizationId='org_anvinest'`. Rules deploy AFTER backfill completes. |
| 3 | Multi-org user support | **1 user = 1 org** at Phase 2.5. `users/{uid}.organizationId` is a single string. Anvinest staff who later need access to a second tenant get a second account. Multi-org sketch deferred to Phase 7. |
| 4 | Cloud Function scope | **Only `cloudFn_appendAuditLog` deploys live.** Submit/sign/override/unlock continue to use client-side writes (gated by Firestore rules). Phase 7 promotes the rest to server-authoritative. |
| 5 | Role storage | **Firebase Auth custom claims** — `request.auth.token.role` + `request.auth.token.organizationId`. Set via admin Cloud Function (`adminSetUserClaims`, see §4). Rules read claims directly — no extra Firestore reads. Token refresh limitation accepted (max 1-hour stale; admin endpoint can force refresh). |
| 6 | Deploy scope | **Rules + Cloud Fn live, end-to-end.** Phase 2.5 commits, runs backfill, deploys rules + functions, then verifies live. No half-shipped state. |
| 7 | Roles enum | `admin` · `manager` · `inspector` · `contractor` · `viewer` (5 roles). Custom claims default to `viewer` if missing. |
| 8 | Destructive-op role gates | `forcePass` → `inspector+manager+admin` · `unlockInspection` → `manager+admin` · `archiveUnit` → `manager+admin` · sign-off (existing) → `inspector+manager+admin`. Enforced in Firestore rules **and** in UI (button visibility) so users don't see options they can't use. |
| 9 | Don't-touch list | `src/print/pdfDocDef.js` palette · `defects.severity` enum · `round-lifecycle.js` public API · `defect-lifecycle.js` public API · existing 7-state shim |

---

## 3. Codebase state (already verified — DO NOT re-audit)

Schema additions needed (per Core v3.1 doc but not yet applied):
- ✅ `users` collection exists (skeleton from Phase 1 of old roadmap)
- ✅ `projectMembers` collection exists (skeleton)
- ⚠️ `firestore.rules` is in repo (`firestore.rules`) but **not deployed live** — current `firebase.json` references it. Must `firebase deploy --only firestore:rules`
- ⚠️ `functions/index.js` has 6 scaffolded Cloud Functions but **not deployed live** — `firebase functions:list` returns empty
- ⚠️ Custom claims are not currently set on any user — `firebase.auth().currentUser.getIdTokenResult().claims` returns `{}`

Confirm before writing code (10-min audit):
- Read `firestore.rules` head — does it use `callerUid()` helper? Confirm v3.1 BUG-02/05/06 fixes applied
- Read `functions/index.js` — list the existing function names + signatures
- Read `firebase.json` — confirm functions source path, hosting settings
- Check `package.json` in `functions/` directory — what dependencies declared
- Inspect production data volume: `getInspectionHistory` from existing prod, count of inspections + defects

---

## 4. Files to create / modify

### NEW files

#### `scripts/migrate-add-orgid.js` (~80 lines)

One-shot Node.js script. Run via `node scripts/migrate-add-orgid.js --org=org_anvinest --dry-run` first, then drop `--dry-run` to write.

```js
// Reads service-account JSON from env. Reads every doc in:
//   - units
//   - inspections  
//   - defects
//   - auditLogs
//   - projects
//   - projectMembers
//
// For each doc:
//   if (doc.organizationId) skip (already migrated)
//   else update doc.organizationId = argOrgId
//
// Batches of 400 per write. Reports progress every 1,000 docs.
// Final summary: total updated / skipped / failed.
//
// Safety: --dry-run prints intended changes, no writes.
// Safety: refuses to run unless argOrgId matches /^org_[a-z0-9_-]{2,32}$/.
```

#### `functions/index.js` — extend with `cloudFn_appendAuditLog`

```js
exports.cloudFn_appendAuditLog = functions.https.onCall(async (data, context) => {
  // Auth check
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'sign in required');
  const orgId = context.auth.token.organizationId;
  if (!orgId) throw new functions.https.HttpsError('permission-denied', 'missing organizationId claim');
  
  // Whitelist event types — client cannot fabricate arbitrary events
  const ALLOWED_EVENTS = [
    'inspection_created', 'inspection_submitted', 'inspection_signed',
    'round_created', 'defect_created', 'defect_status_changed',
    'force_pass_used', 'inspection_unlocked', 'inspection_force_closed_not_pass',
    'unit_archived', 'sign_off_executed', 'pdf_generated'
  ];
  if (!ALLOWED_EVENTS.includes(data.event_type)) {
    throw new functions.https.HttpsError('invalid-argument', 'unknown event_type');
  }
  
  // Write the log entry with server timestamp + injected actor
  await admin.firestore().collection('auditLogs').add({
    organizationId: orgId,
    event_type: data.event_type,
    actor_user_id: context.auth.uid,
    actor_role: context.auth.token.role || 'viewer',
    project_id: data.project_id || null,
    room_id: data.room_id || null,
    inspection_id: data.inspection_id || null,
    defect_id: data.defect_id || null,
    old_value: data.old_value || null,
    new_value: data.new_value || null,
    reason: data.reason || '',
    created_at: admin.firestore.FieldValue.serverTimestamp()
  });
  return { ok: true };
});
```

#### `functions/index.js` — admin endpoint `adminSetUserClaims`

```js
exports.adminSetUserClaims = functions.https.onCall(async (data, context) => {
  // Bootstrapping: first admin set via Firebase console manually.
  // After that, only existing admins can set claims.
  if (!context.auth || context.auth.token.role !== 'admin') {
    throw new functions.https.HttpsError('permission-denied', 'admin only');
  }
  const { uid, organizationId, role } = data;
  if (!/^org_[a-z0-9_-]{2,32}$/.test(organizationId)) {
    throw new functions.https.HttpsError('invalid-argument', 'bad organizationId');
  }
  if (!['admin','manager','inspector','contractor','viewer'].includes(role)) {
    throw new functions.https.HttpsError('invalid-argument', 'bad role');
  }
  await admin.auth().setCustomUserClaims(uid, { organizationId, role });
  return { ok: true, claims: { organizationId, role } };
});
```

#### `tests/org-isolation-checks.js` (~30 assertions)

Loads `firestore.rules` content + parses via regex to confirm every collection rule has an organizationId check. Coverage:

```
=== Phase 2.5.1: Rules — every collection enforces orgId ===
✓ units rule has organizationId == request.auth.token.organizationId
✓ inspections rule has organizationId match
✓ defects rule has organizationId match
✓ auditLogs rule has organizationId match (read only — write via cloudFn)
✓ projects rule has organizationId match
✓ users/{uid} rule restricts to caller's uid

=== Phase 2.5.2: Rules — role gates on destructive ops ===
✓ forcePass write requires role in (inspector, manager, admin)
✓ unlock write requires role in (manager, admin)
✓ archive write requires role in (manager, admin)
✓ sign-off write requires authenticated user

=== Phase 2.5.3: Schema additive ===
✓ _normalizeInspection sets organizationId default
✓ _normalizeUnit sets organizationId default
✓ saveInspection writes organizationId
✓ updateUnitStatus preserves organizationId

=== Phase 2.5.4: Cloud Functions ===
✓ cloudFn_appendAuditLog rejects unauthenticated
✓ cloudFn_appendAuditLog rejects unknown event_type
✓ cloudFn_appendAuditLog injects organizationId from claims (not from data)
✓ adminSetUserClaims rejects non-admin caller
✓ adminSetUserClaims validates orgId regex

=== Phase 2.5.5: Migration script ===
✓ migrate-add-orgid.js refuses bad orgId pattern
✓ --dry-run prints but doesn't write
✓ idempotent — running twice doesn't duplicate

=== Phase 2.5.6: UI role gates ===
✓ inspect.html hides forcePassBtn if role not in (inspector, manager, admin)
✓ inspect.html hides unlockEditBtn if role not in (manager, admin)
✓ manager.html hides archive form if role not in (manager, admin)
```

### MODIFIED files

#### `firestore.rules` — full rewrite of every collection rule

```rules
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function callerUid() { return request.auth.uid; }
    function callerOrg() { return request.auth.token.organizationId; }
    function callerRole() { return request.auth.token.role; }
    function isAuthed() { return request.auth != null; }
    function isAdmin() { return callerRole() == 'admin'; }
    function isManager() { return callerRole() == 'manager' || isAdmin(); }
    function sameOrg(doc) { return callerOrg() == doc.organizationId; }

    match /units/{unitId} {
      allow read:   if isAuthed() && sameOrg(resource.data);
      allow create: if isAuthed() && callerOrg() == request.resource.data.organizationId
                                  && request.resource.data.createdBy == callerUid();
      allow update: if isAuthed() && sameOrg(resource.data)
                                  && sameOrg(request.resource.data)  // can't transfer org
                                  && (isManager() || request.resource.data.createdBy == callerUid());
      allow delete: if isAdmin() && sameOrg(resource.data);
      // PII subcollection — managers only
      match /pii/{piiDoc} {
        allow read, write: if isManager() && sameOrg(get(/databases/$(database)/documents/units/$(unitId)).data);
      }
    }

    match /inspections/{inspId} { /* same shape — orgId match + role gate on certain writes */ }
    match /defects/{defectId}    { /* same shape */ }
    match /projects/{projId}     { /* same shape */ }
    match /projectMembers/{id}   { /* same shape */ }

    match /auditLogs/{logId} {
      allow read:   if isAuthed() && sameOrg(resource.data);
      allow create: if false; // only cloudFn_appendAuditLog
      allow update, delete: if false; // immutable
    }

    match /users/{uid} {
      // Users can read their own doc; admin can read any in same org
      allow read: if isAuthed() && (callerUid() == uid || (isAdmin() && sameOrg(resource.data)));
      // Claims are set by adminSetUserClaims, not by users themselves
      allow write: if false;
    }
  }
}
```

#### `src/data/firestore.js` (additive)

- `_normalizeUnit`: add `organizationId: unit.organizationId || ''` (default empty — backfill fills)
- `_normalizeInspection`: add `organizationId: insp.organizationId || ''`
- New helper `_currentOrgId()` reads `firebase.auth().currentUser.getIdTokenResult().claims.organizationId` (cached). Used by `saveInspection`, `saveUnit`, `createDefectFromItem` to populate `organizationId` on every new write.

#### `src/data/firestore-defects.js`

- `createDefectFromItem`: read `inspection.organizationId` + inject into new defect docs
- `carryForwardOpenDefects`: preserve `organizationId` from source defects

#### `src/data/firestore-inspections.js`

- `saveInspection`: enforce `organizationId` is present on the doc before write — fail fast if missing

#### `inspect.html`, `manager.html`, `defects.html`

- Hide / show role-gated buttons based on `currentClaims().role`. New helper `currentRole()` returns the cached role.
- Show "no permission" toast if a role-gated button is clicked but rule rejects.

#### `functions/package.json`

- Confirm dependencies (`firebase-admin`, `firebase-functions`). `npm install` in `functions/` directory once.

#### `package.json` (top-level)

- Add `tests/org-isolation-checks.js` to `check` + `check:syntax` scripts.
- Add new scripts: `migrate:orgid:dry`, `migrate:orgid:run`, `deploy:rules-and-fn`.

#### Cache key bump
`v=20260521-superseded-fail` → `v=20260522-org-isolation` across all 5 HTML pages.

---

## 5. ❌ DO NOT touch (locked decision #9)

| File | Why |
|---|---|
| `src/print/pdfDocDef.js` palette | Corporate green `cfa7f35` — Phase 6 territory |
| `defects.severity` enum | `critical/major/minor` stays — Phase 4 territory if reshape needed |
| `round-lifecycle.js` core API | `canStartNextRound`, `canSignFinal`, `startNextRound` signatures unchanged |
| `defect-lifecycle.js` core API | Same — `transitionDefect`, `isTerminal`, etc. unchanged |
| Existing 7-state shim (Phase 2) | Don't expand the shim — defer to Phase 4 |
| `inspect.html` core inspection flow | Force-Not-Pass, sign-off, autosave untouched |

If you need to touch any of these, **stop and ask** — likely scope creep.

---

## 6. Test plan

### Existing tests must continue to pass
- All 366+ assertions from Phase 1 + 2 + earlier tests

### New tests
- `tests/org-isolation-checks.js` (~30 assertions per §4)

### Manual smoke (live emulator + prod)
1. Set claims on test user via `adminSetUserClaims` — confirm token has `organizationId=org_anvinest` + `role=inspector`
2. Open inspect.html as inspector — create new inspection → confirm doc has `organizationId='org_anvinest'`
3. Try to query units with a fake `organizationId` — confirm rules reject
4. Force pass as inspector → works (in allowed roles)
5. Try unlock as inspector → blocked by rule + UI button hidden
6. Sign as inspector → works
7. `cloudFn_appendAuditLog` from console with fake `organizationId` in data — confirm function injects real one from claims, ignores forged
8. Migration script: run `--dry-run` on snapshot of prod → confirm output
9. iOS LINE WebView smoke (cache propagation)

---

## 7. Verification gate (must pass before commit)

```
✅ npm run check:syntax                        ← parses
✅ npm run check                               ← 366+ + 30 = 396+ pass
✅ firestore.rules linted (firebase emulators:start --only firestore)
✅ Migration script --dry-run produces clean output (no errors)
✅ Migration script run against staging copy of prod → all docs get organizationId
✅ Firebase rules deploy successfully (firebase deploy --only firestore:rules)
✅ Cloud Functions deploy successfully (npm install in functions/ first)
✅ Browser smoke per §6
✅ iOS LINE WebView smoke
✅ Verify no regression in Phase 1 + Phase 2 features
```

---

## 8. Execution order

```
0. backup → git stash or zip versions/preFix_org-isolation_20260522.zip
   git status clean check

1. Write tests/org-isolation-checks.js  ← failing first
   Run: node tests/org-isolation-checks.js  (expect red — rules + script + fn missing)

2. Write scripts/migrate-add-orgid.js
   Test on a local sandbox with --dry-run

3. Rewrite firestore.rules with orgId enforcement + role gates
   Lint locally via firebase emulators:start

4. Add cloudFn_appendAuditLog + adminSetUserClaims to functions/index.js
   Don't deploy yet — local test only

5. Update src/data/firestore.js _normalize helpers + _currentOrgId helper
   Add organizationId write path to saveInspection / saveUnit / createDefectFromItem
   Re-run round-lifecycle + defect-lifecycle tests → must still pass 43/43 + 46/46

6. Update inspect.html / manager.html / defects.html — role-gated button visibility
   Run npm run check:syntax

7. Cache-key bump v=20260522-org-isolation

8. Test via Firebase local emulator end-to-end
   - Create test user with claims via emulator UI
   - Walk Phase 1 flow → confirm orgId present everywhere

9. ★ One-shot migration on PROD
   - Backup Firestore export first (firebase firestore:export)
   - Run: node scripts/migrate-add-orgid.js --org=org_anvinest --dry-run
   - Inspect output
   - Run for real: drop --dry-run
   - Verify random sample of docs

10. Deploy rules + functions
    - cd functions/ && npm install
    - cd .. && firebase deploy --only firestore:rules,functions

11. Bootstrap first admin via Firebase console
    - Manually call adminSetUserClaims via Functions tester
    - Set yourself as { organizationId: 'org_anvinest', role: 'admin' }

12. Verify live URL — every feature still works under new rules

13. docs/PROGRESS_LOG.md prepend entry

14. Commit:
    git add -A (specific files only — exclude .claude/, CLAUDE.md, mockups/)
    git commit -m "feat(phase2.5): org isolation + audit baseline + role gates"

15. Deploy hosting: npm run deploy:hosting

16. Update PT Brain:
    - Master Note Session Log
    - log.md
    - Failure-library if any incidents
    - index.md date bump
```

---

## 9. Known risks (for PROGRESS_LOG)

- 🔴 **Migration script error on prod** = data corruption. Mitigation: Firestore export first; `--dry-run` always required; idempotent so re-running is safe.
- 🔴 **Rules deploy failure mid-rollout** = either nobody can read (rules too strict) or nobody is protected (rules too loose). Mitigation: rule unit-test via emulator first; deploy in low-traffic window; have rollback rules file ready.
- 🟡 **Custom claims stale up to 1 hour** = role changes don't take effect immediately. Mitigation: `adminSetUserClaims` also writes to `users/{uid}` doc; client checks doc for "live" role; rules use claims (fast path). Phase 7 adds force-token-refresh.
- 🟡 **iOS LINE WebView cache** = old cache key may serve stale JS that writes without orgId. Mitigation: aggressive cache-bump + existing refresh banner.
- 🟡 **Functions cold start** = first call to `cloudFn_appendAuditLog` after deploy takes 3-8s. Mitigation: client UI doesn't block on audit write — fire-and-forget pattern.
- 🟢 **No breaking change to existing data shape** — orgId is additive.
- 🟢 **Phase 1 + Phase 2 contracts honoured** — carry-forward, force-not-pass, 7-state lifecycle all keep working.

---

## 10. After Phase 2.5 ships — next step

**Customer #2 onboarding (~5-7 days):**
- Admin creates `org_<customer2>` via Firebase console (Firestore doc + claim bootstrap)
- Admin onboards customer #2 users via `adminSetUserClaims`
- Verify isolation: log in as customer #2 user → cannot see Anvinest data
- Customer-specific brand settings + units imported

**Phase 3 (UI scale for 1,000+ units)** — Floor chips + Search + Pinned (per ADR-003)

**Phase 7 (full RBAC)** — server-authoritative writes for submit/sign/override/unlock; multi-org user support; token force-refresh; full audit log UI
