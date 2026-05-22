# Retail-Inspection-APP — Threat Model

**Last review**: 2026-05-22 (Phase 11.1 follow-up series — three v3.1
public-link-mode leftovers patched + deployed + regression-tested).
**Next review**: when Phase 3 (contractor flow) lands OR within 90
days, whichever first.

This is a 1-pager. It exists to make the "what are we actually
protecting and against whom" decisions explicit, so the next dev
who touches `firestore.rules` / `storage.rules` / `functions/index.js`
can see what's load-bearing vs. what's accepted-risk.

For the audit process that produced this doc, see [Multi-tenant
Migration Audit Checklist](https://wiki/Multi-tenant%20Migration%20Audit%20Checklist)
in the personal vault.

---

## Assets (what we protect)

| Asset | Where stored | Why it matters |
|---|---|---|
| Inspection records | Firestore `/inspections/{}` | Legal handover document — once `isFinal: true` it's the source of truth for ownership transfer |
| Defect records (punch list) | Firestore `/defects/{}` | Live work-order list. Cross-tenant leak would reveal a competitor's QC trail |
| Audit logs (manager actions) | Firestore `/auditLogs/{}` | Compliance trail for Force-Pass / Override / Unlock / Archive — leak would expose internal control history |
| Evidence photos | Cloud Storage `inspections/...`, `defects/...` | Site-condition images, sometimes with faces of contractors / residents |
| Signatures | Cloud Storage `signatures/...` | Legal authentication artifact — forgery enables fraudulent sign-off |
| User PII | Firestore `units/{}/pii/{}` (owner contact) | Owner phone/email per unit; manager-only by design |
| Custom claims | Firebase Auth (server-side) | `organizationId` + `role` + `expiresAt`. Compromise = full tenant access |

## Adversaries

| Adversary | Capability | Mitigated by |
|---|---|---|
| **Anonymous URL holder** | Can curl any public endpoint, can guess docIDs | Firestore rules require auth; Storage rules require auth + org claim; Functions reject unauthenticated callers (Phase 11.1 follow-up #4) |
| **Signed-in user from another tenant** | Has valid auth + their own org claim | `sameOrg()` rule helper + `assertSameOrg()` function helper. Per-resource org check on every mutating CF (Phase 11.1 follow-up #4) |
| **Signed-in user with expired session** | Valid auth, valid org claim, but `expiresAt < now` | `isAuthed()` helper compares `request.time.toMillis() < expiresAt`. Lifetime sessions = `expiresAt: 0` |
| **Signed-in user with no claim yet** | Auth verified, but Cloud Function hasn't approved them yet — claim still empty | `callerOrg() != ''` guard (Phase 11.1 ship). Users in this state can only read their own pending-approval doc |
| **Signed-in user with revoked claim** | Was a real user, now should be locked out | Admin revokes via `cloudFn_revokeUserAccess` — sets `expiresAt` to a past millis. Next token refresh fails `isAuthed()` |
| **Insider with stale claims** | Was admin in orgA, now reassigned to orgB but token hasn't refreshed | Mitigated by `expiresAt` window — short windows force re-issue. NOT fully mitigated; insider with 1-hour-fresh token has 1 hour |
| **Compromised client (modded mobile / browser console)** | Can send arbitrary HTTPS to Firebase services with the user's real token | Server-side rules enforce role + org + workflow guards. Client cannot self-promote. App Check (deferred, see Open Gaps) would close the "forged SDK" surface |
| **Compromised Cloud Function deploy** | Adversary with project access redeploys functions with backdoor | Out of scope — assumed Firebase project access is trusted. Mitigated operationally by 2FA on Google account, audit-log of `gcloud` activity |
| **Lost laptop / unattended browser** | Live session still authenticated | `expiresAt` window per session; idle-timeout in the app (not yet implemented — Open Gap) |
| **Storage URL leak (download URL pasted in chat)** | Cloud Storage download URLs were public-by-token pre-Phase-11.1 follow-up #3 | Storage rules now require auth + org claim + parent-doc org match. Pre-existing download URLs still work for tokens cached in Storage's CDN until the token rotates (90d default). Documented as accepted residual risk; mitigation = manual key rotation if needed |

## Trust boundaries

```
   anonymous user
        │
        ▼
   ┌──── Firebase Auth ────┐        ← server-side. Custom claims set
   │ (token issued)         │          ONLY by cloudFn_approveUser /
   └────────────┬───────────┘          cloudFn_updateUserRole. Clients
                │                      cannot self-elevate.
                ▼
   ┌── Firestore rules / Storage rules / Cloud Functions ──┐
   │ - require auth                                         │
   │ - require organizationId claim                         │
   │ - per-resource sameOrg() / assertSameOrg() check       │
   └────────────────────────────┬───────────────────────────┘
                                ▼
                       tenant data, photos
```

Every external arrow into the tenant-data region passes through one of
the three rule/helper layers. The Phase 11.1 follow-up series closed
all three.

## Current mitigations (per asset × adversary)

The 150 regression tests in `tests/rules/` + `tests/functions/` + the
13-probe smoke in `scripts/verify-rules-live.sh` collectively prove
the mitigations work for the named adversaries. For each cell of the
matrix above, the corresponding regression test exists.

For ongoing assurance:

1. Run `npm run check:all` before every rule / function edit.
2. Run `npm run verify:rules:live` after every `deploy:rules` /
   `deploy:functions`.
3. Re-deploy = run live smoke. Always.

## Accepted residual risks

| Risk | Why accepted | Revisit |
|---|---|---|
| Signed Storage download URLs are valid for 90d after auth lockdown | Storage CDN caches per-token; full purge requires manual `gsutil` operation. Risk = an old leaked URL still works for ~90d. | At next quarterly audit OR if a known leak occurs |
| `checklistTemplates` collection is cross-tenant readable | Templates are intentionally shared — Anvinest defines, all tenants consume. Tested explicitly | If white-label tenants ever need private templates |
| `request.auth.token.role` claim might be stale up to 1h | Firebase token TTL = 1h. Revocations propagate on next refresh | When idle-timeout feature ships (see Open Gaps) |
| No rate-limit on callable functions | Auth required (Phase 11.1 follow-up #4) so abuse vector is authenticated-only. Per-tenant abuse is contained by the rule layer | Phase 12 — see Open Gaps |
| No idle-timeout on web sessions | Browser tabs left open at 3am still authenticated until token TTL or explicit logout | Phase 12 — see Open Gaps |

## Open gaps (tracked)

| Gap | Severity | Phase target |
|---|---|---|
| No monitoring / alerting on auth failures | Medium — we won't notice a brute-force on `cloudFn_approveUser` | Phase 12.1 |
| No rate-limit on callable functions (only auth gate) | Medium — authenticated user could abuse a function loop | Phase 12.3 |
| No idle-session timeout in UI | Low — token TTL provides bounded exposure (1h) | Phase 12.4 |
| App Check not enforced | Low — would close the "forged SDK" surface; currently relies on Firebase Auth signature alone | Phase 12.5 |
| `units/{}/pii` subcollection has no read-frequency audit | Low — managers can read silently; no log of who read what when | Phase 12.6 |
| Photo binary retry queue without server-side rate-limit | Low — Firebase Storage has implicit upload limits | Phase 11.3 |

## How this doc gets updated

- **Every Phase that changes a rule / helper / claim** → update the
  Adversaries + Mitigations tables in the same commit as the code
  change.
- **Every quarterly review** → re-walk the Adversaries column, ask
  "is this still all of them?", and update Accepted Risks.
- **Every breaking incident** → add the missing adversary + the
  failure-library page to the Cross-references at the bottom.

## Cross-references

- [docs/PROGRESS_LOG.md](PROGRESS_LOG.md) — full session-by-session
  history of the multi-tenant migration.
- [docs/ARCHITECTURE.md](ARCHITECTURE.md) — system structure.
- Personal-vault failure pages (for the Phase 11.1 series):
  - `Failure - Firestore CEL missing custom claim silently rejects`
  - `Failure - Firestore empty-string org claim bypass`
  - `Failure - Storage rules stuck in public-link mode after multi-tenant migration`
  - `Failure - Cloud Functions roleFrom defaults unauth to admin`
- Personal-vault playbook:
  - `Multi-tenant Migration Audit Checklist` — process this doc came from
