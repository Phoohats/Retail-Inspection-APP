---
name: review-debug-code
description: >
  Reusable workflow for reviewing, smoke-testing, debugging, and reporting
  code issues across projects. Use whenever the user asks for a code
  review, asks "ทำไม X พัง / why does X fail", reports a regression,
  asks for a debug pass, or runs commands like /code-review /debug
  /update-program /architecture /test-strategy. Handles BOTH
  report-only mode ("ยังไม่ต้องแก้", "review only", "report first")
  and implementation mode ("debug + fix", "implement", "approve",
  "ship it"). Specially aware of Firebase / mobile / iOS-WebView /
  PDF / share-flow gotchas. Trigger on: code review, debug, smoke
  test, regression, bug report, /code-review, /debug, /architecture,
  /tech-debt, /test-strategy, /update-program, "Review and fix",
  "Review only", "หา root cause", "ตรวจสอบ".
---

# Review + Debug Code

A safe two-mode workflow for reviewing and fixing code in any project.
Encodes lessons from real Firebase / mobile / PDF debugging sessions.

---

## 0. Mode detection (first thing, every invocation)

Pick ONE of:

- **Report-only** if the user wrote any of:
  *"review only"*, *"ยังไม่ต้องแก้"*, *"don't edit"*, *"report first"*,
  *"plan first"*, *"verify findings"*, *"is it true"*.
  → No edits, no commit, no deploy, no file changes.
- **Debug + fix** if the user wrote any of:
  *"fix"*, *"debug and fix"*, *"implement"*, *"approve"*, *"ship"*,
  *"ลงมือ"*, *"แก้เลย"*, *"deploy"*, *"/update-program"*.
  → Edits allowed; backup first; commit/deploy only if asked.
- **Unclear** → ask the user once before touching anything.

---

## 1. Orient (≤ 2 minutes)

- Read the project's own docs first: `README`, `CLAUDE.md` /
  `AGENTS.md`, architecture notes, recent changelog.
- Run `git log --oneline -10` and `git status` so you know what
  was deployed last and what is uncommitted.
- If the user pointed at specific files/findings, read those first.
- Identify the runtime: web vs mobile vs CLI vs Cloud Function.

---

## 2. Review-only workflow

1. Reproduce the user's claim (logs, screenshots, repro steps,
   or run a smoke test if practical).
2. For each finding, classify **P1 / P2 / P3**.
3. Cite **file:line** for every code-level finding.
4. Note what evidence the finding is based on
   (curl, browser smoke, screenshot, log, regex, code read).
5. Distinguish "confirmed" vs "false positive" vs "needs more
   evidence" vs "already fixed".
6. End with a recommended fix plan, but do **not** edit yet.

Report-only must NOT: write/edit files, run `git add`, run
`git commit`, run `firebase deploy`, run any destructive command.

---

## 3. Debug + fix workflow

Apply only AFTER the user approves the plan from Phase 2.

1. **Backup first.** zip the files you'll touch into
   `versions/preFix_<topic>_<YYYYMMDD>.zip`.
2. Make the **smallest scoped fix**. Don't refactor unrelated flows.
3. **Don't revert user changes** unless they explicitly asked.
4. Run the project's existing tests:
   - `npm run check:syntax`
   - `npm run check`
   - `npm run check:release` if it exists
   - any `tests/<feature>-checks.js` near the change
5. If frontend/UI/mobile: run a **rendered smoke test** — local
   HTTP server + module-load sandbox + actual API contract assertion
   (font selection, lock release, etc.). **Static regex tests alone
   do not prove mobile/PDF behavior.**
6. Report what passed and what is still risky.
7. Commit / push / deploy **only** if explicitly asked. Stage only
   the files you actually changed; never `git add -A` unless told.

---

## 4. User-tester lens (always run this for UI/mobile work)

Walk through the actual feature like a real user. Check:

- Does the button do something visible within 1 second?
- Does it stay disabled while in flight, and re-enable on success
  AND on cancel AND on error AND on timeout?
- Is there a visible loading / progress state?
- Mobile sticky bar / floating action — is the right primary action
  visible for the current workflow state?
- iPhone Safari, iPhone in-app browser (LINE, FB, IG, Messenger),
  Android Chrome — does the feature work in each? Don't assume
  Safari and WKWebView behave the same.
- Touch select state on Pass/Fail/N/A buttons (iOS overrides green).
- Signature pad: scroll lock, gesture chain to `window.print()`,
  toBlob timeout, button reset.
- Save / Submit / Commit overlap: can a user double-tap to fire
  two writes? Can autosave race a manual submit?
- PDF / share / download: did a real PDF blob open in the user's
  app, or did the share sheet receive only a URL string?
- Evidence photos: do thumbnails appear after Save? After reload?
  After delete-and-retake?

---

## 5. Engineer-reviewer lens (always run for code changes)

- Root cause, not just symptom. Trace the failing call up the stack.
- Async state: where does a promise get awaited? Where does a
  rejection get swallowed? Is `finally` reached on every path?
- Locks: is there a global guard against overlapping writes
  (e.g. `operationLock`, `_printInFlight`)? Does it release on
  every exit path including timeout?
- Data model: does each field have a single writer? Is there a
  `'final'` value the UI checks for that the backend never writes?
- Storage vs database: are big blobs (base64, image bytes) at
  risk of going into Firestore docs (1 MiB limit)? Is the photo
  cloud-durable, or only in IndexedDB / blob URL?
- Queues: do retry entries have stable ids? Do orphan entries
  get auto-dropped? Can a purge accidentally drop unrelated jobs?
- Tests: does the existing suite actually exercise the failing
  path? If not, add a regression test BEFORE shipping the fix.
- Security / rules: Public Link Mode is fine for online testing
  but never for production-grade auth.
- Idempotency: can a retry create duplicate records? Use stable
  content-addressed IDs (`<entity>_<inspId>_<itemId>_r<round>`).

---

## 6. Firebase / mobile / PDF special checklist

Skim every relevant item — finding even one of these unaddressed
is usually a P1.

### Firebase / Firestore / Storage
- [ ] Firestore writes never include base64 photo bytes
- [ ] Firestore document size estimated < 700 KB after normalize
- [ ] Storage rules deployed (`npm run deploy:rules` or equivalent)
- [ ] Storage bucket actually initialized in console
  (Blaze plan required since 2024-10)
- [ ] Public Link Mode rules match the `USE_CALLABLE_FUNCTIONS`
      flag — no orphan client-write paths
- [ ] No silent localStorage fallback during a final-state
      transition (submit / sign-off / lock)
- [ ] `saveX(opts.strict = true)` rethrows on Firebase failure for
      one-shot writes; non-strict only for offline drafts

### Offline queue / IndexedDB
- [ ] Pending photos have stable `photoId` matching cache + queue
- [ ] Orphan `photo_retry` (`Pending photo placeholder not found`)
      auto-drops after N retries with IDB blob cleanup
- [ ] Queue purge helper is **scoped** by type + error pattern,
      not just retry count (otherwise it eats user edits)
- [ ] Delete-pending photo also removes the IndexedDB blob

### Mobile UX / iOS / WebView
- [ ] iOS print uses synchronous `window.print()` after double-RAF;
      no Promise `.then()` between gesture and print
- [ ] In-app webview detection by UA feature (Safari + Version
      tokens absent on iOS = WKWebView host), not by app-name
      enumeration
- [ ] `window.print()` is debounced — second tap inside 6 s opens
      the browser-share fallback instead of triggering iOS
      "blocked from automatically printing"
- [ ] Sticky primary action label tracks `workflowStatus` AND
      `isFinal` AND `allDone`. Test all four corners
- [ ] Sign-off writes both `workflowStatus: 'signed'` and
      `isFinal: true`. Every UI guard recognises both via a
      single `_isInspectionFinal()` predicate

### PDF / Print / Share
- [ ] PDF generation is in modules (fonts, images, docDef, report,
      share) each < 300 lines for context-budget readability
- [ ] Image fetch is layered: `fetch+blob` → `<img crossorigin>+canvas`
      → null placeholder. Layer 2 cannot bypass missing CORS —
      **canvas readback also needs `Access-Control-Allow-Origin`**
- [ ] Storage CORS deployed (`storage.cors.json` + `gcloud
      storage buckets update ...`). Fetch from web app origin
      against `firebasestorage.googleapis.com` requires it for
      cross-origin blob reading
- [ ] pdfmake doc-def font name **matches the actually registered
      font**. If Sarabun TTF fetch failed and fallback is Roboto,
      docDef must say `font: 'Roboto'`, not `font: 'Sarabun'`.
      Mismatch causes pdfmake to throw deep in render, hanging
      the UI lock forever
- [ ] `pdfmake.createPdf(...).getBlob(cb)` is wrapped in a hard
      timeout — pdfmake on iOS has been observed to never call
      back when the doc-def is malformed
- [ ] Outer race in `printOrShare` ensures `_printInFlight` clears
      even if every inner timeout fails
- [ ] Honest user feedback: 0/N image fetch success means
      "PDF will contain placeholders, not real photos" — say
      that, don't say "successfully loaded"
- [ ] Diagnostic helper writes to its own log slot
      (`__pdfDiagnoseLog`) so it doesn't clobber the main run's
      `__pdfFetchLog`. Snapshot `__lastPdfFetchLog` before any
      probe runs
- [ ] Bundle TTF fonts in `assets/fonts/` for same-origin loading;
      keep CDN as Layer 2 fallback. Saves CDN-block + URL-typo risk

### Save → Submit → Commit
- [ ] Submit and Commit use an **app modal stepper**, not native
      `confirm()`: Saving draft → Submitting → Refreshing → Done
- [ ] Modal can show `❌ failed` per step + Retry button
- [ ] Pending-photo warning shown before Submit if any photo lacks
      a cloud URL; "Retry sync first" affordance offered
- [ ] Strict cloud save before final transition; no silent
      localStorage fallback masking a failed cloud write

---

## 7. Verification commands

Always run these (or the project's equivalent) before reporting
"all green":

```bash
npm run check:syntax
npm run check
npm run check:release          # if exists
node tests/<feature>-checks.js # static contract
node tests/<feature>-runtime.js # vm-sandbox runtime contract
# Local rendered smoke
node -e "
  const http=require('http'),fs=require('fs'),path=require('path');
  /* serve repo on a local port and HEAD-check the artifacts the
     changed feature needs (modules, fonts, html, json) */
"
# Live (only if deployed already)
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' \
  https://<your-app>/inspect.html
```

For Firebase Storage CORS verification (after `npm run deploy:cors`):

```bash
gcloud storage buckets describe gs://<bucket> \
  --format='value(cors_config)'
```

For browser-side verification (paste in DevTools console):

```javascript
fetch('<real photo URL>').then(r=>r.blob()).then(b=>console.log('OK', b.size, b.type)).catch(e=>console.error('FAIL', e.message));
```

---

## 8. Report format

Always end with this shape (omit empty sections):

```markdown
## Findings
| # | Risk | Title | Status |
|---|------|-------|--------|
| 1 | P1   | <short title> | Confirmed |
| 2 | P2   | ...           | False positive |
| 3 | P3   | ...           | Already fixed |

## User Tester View
- What I clicked / saw / waited for
- Where the flow broke from a non-engineer's perspective

## Engineer View
- Root cause with file:line
- Why the symptom maps to that cause
- What invariant was violated

## Checks Run
- npm run check:syntax → PASS
- npm run check (8 suites) → PASS
- HTTP smoke (5 pages + 2 fonts) → PASS
- Real runtime: docDef font selection → PASS
- Manual: tested on iPhone Safari / iPhone LINE / Android Chrome → ...

## Remaining Risk
- Real-device QA still required for X
- Operator must run `npm run deploy:cors` before image embed works
- pdfmake CDN dependency means Print fails offline
```

---

## 9. Safety rules (never violate)

- Never `git add -A` or `git add .` without listing the files first.
- Never `git push --force` to `main` / `master`.
- Never `firebase deploy` from a dirty working tree unless asked.
- Never silently delete user-modified files. Back up first.
- Never claim "fixed" without running tests AND a smoke test where
  practical.
- Never claim "CORS works" based on `curl` alone. Browser-side
  verification is required for cross-origin behavior.
- Never claim "image fetch works" based on a single probe. The
  full PDF run can have parallelism / timing issues a probe can't see.
- Never overwrite the main fetch log with a diagnostic probe log.
- IndexedDB / blob preview is **not cloud-durable evidence** — only
  a successful Storage upload is. Say so when reporting status.
- Public Link Mode is acceptable for online testing only —
  call out explicitly if a project still uses it in a context that
  smells like production.

---

## Common pitfalls already encoded as failure patterns

- **Phantom enum values** — UI checks `=== 'final'` but backend
  writes `'signed'` → state recognition silently fails forever.
  Fix: single `_isInspectionFinal()` predicate.
- **Bulk purge by retry-count alone** — drops legitimate user
  edits caught in the same retry bucket. Fix: scoped purge with
  `typeFilter` + `errorPattern` + return both purged AND kept counts.
- **Random IDs on retry** — partial success leaves orphan
  duplicates. Fix: deterministic
  `<entity>_<inspId>_<itemId>_r<round>` content-addressed IDs.
- **Silent localStorage fallback on submit** — backend write fails,
  client looks successful, dashboard shows stale data. Fix: strict
  mode that rethrows on cloud failure.
- **iOS in-app browser fetch fails but `<img>` works** — different
  WebKit network code paths. Both still need bucket CORS, but the
  `<img>+canvas` layer recovers some webview-specific blocks.
- **pdfmake font mismatch** — registered Roboto, doc-def asked for
  Sarabun, render throws async, UI lock stuck. Fix: pass the
  actually-registered font into doc-def.
- **`window.print()` auto-block on iOS** — multiple taps trigger
  Safari's "blocked from automatically printing". Fix: 6 s debounce;
  second tap opens browser-share fallback instead.
- **CDN URL typos at runtime** — silently 404s with Roboto fallback,
  Thai renders as boxes. Fix: bundle font in `assets/` for
  same-origin first; CDN is Layer 2.

When you see one of these patterns, name it and link to the
project's failure-library page if one exists.
