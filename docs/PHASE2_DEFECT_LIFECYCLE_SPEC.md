# Phase 2 — Defect Lifecycle 7-state (Implementation Spec)

> Self-contained spec. A fresh agent should be able to read **only this file**
> + `CLAUDE.md` + `docs/CORE_SCHEMA_V3_1.md` + `docs/PHASE1_REINSPECTION_SPEC.md`
> and execute Phase 2 end-to-end.

**Status:** approved (2026-05-20) · ready to implement
**Estimated effort:** ~3–4 days · 1 commit · 0 breaking changes (additive + lazy migration)
**Branch:** `main`
**Parent task:** Transform Retail-Inspection-APP into Handover & Defect Management Platform. Phase 2 = defect work-item lifecycle, blocked Phase 3 (contractor assign) + Phase 4 (manager KPIs) + Phase 5 (contractor perf) until done.

**Prerequisite:** Phase 1 shipped (commit `443e30a`) — multi-round + carry-forward + Force-Not-Pass (ADR-001 `e598c59`).

---

## 1. Goal

Make defects behave like real work items, not static notes. Today defects have 5 states (`open` / `in_fix` / `fixed` / `verified` / `waived`) — that conflates contractor activity (`in_fix`, `fixed`) with inspector verdict (`verified`, `waived`) and gives no place for "contractor refused this defect" or "manager accepted with condition".

After Phase 2, a defect flows through 7 explicit states that map cleanly to who-does-what:

```
open                        ← created from a failed checklist item
 ↓
assigned                    ← manager picks contractor + due date
 ↓
in_progress                 ← contractor starts work
 ↓
fixed_pending_recheck       ← contractor uploads after-photos, awaits inspector
 ↓                       ↘
closed                      ← inspector verifies fix OK
                          rejected   ← inspector rejects fix → back to assigned
                            ↓
                          accepted_with_condition  ← manager closes despite open issue
                                                    (mandatory reason ≥ 10 chars)
```

User story:
> "Round 1 ตรวจเจอ defect ผนังลอก critical. Manager assign ให้ contractor X พร้อม due 7 วัน. Contractor เข้าทำงาน mark in_progress. ทำเสร็จ ถ่ายรูป mark fixed_pending_recheck. Inspector recheck — ผ่าน → closed. ถ้าไม่ผ่าน → rejected → กลับไป assigned + contractor ทำใหม่. ถ้า manager เห็นว่าซ่อมไม่ได้แต่ลูกค้ายอม → accepted_with_condition พร้อม reason."

---

## 2. Locked decisions (อ่านจาก user 2026-05-20)

| # | Setting | Value |
|---|---------|-------|
| 1 | State enum | `open` / `assigned` / `in_progress` / `fixed_pending_recheck` / `closed` / `rejected` / `accepted_with_condition` (7 states, ตามที่เสนอ) |
| 2 | Read-side shim mapping (legacy 5-state → 7-state) | `open → open` · `in_fix → in_progress` · `fixed → pending_recheck` *(stored as `fixed_pending_recheck`)* · `verified → closed` · `waived → closed` |
| 3 | `statusHistory` | Array embedded in the defect doc (`defects.statusHistory[]`). Each entry: `{ status, changedAt, changedBy, reason }` |
| 4 | Migration strategy | **Lazy + read shim** — no backfill script. Old docs keep their 5-state value at rest; the read path normalises to 7-state. New writes use 7-state. After 90 days of clean reads, dead `in_fix`/`fixed`/`verified`/`waived` writes are blocked at the data layer |
| 5 | `accepted_with_condition` reason | **Mandatory ≥ 10 characters**. Modal blocks confirm until reason length ≥ 10 |
| 6 | Phase 2.5 (org isolation) | **Sprint แยก** หลัง Phase 2 ship. Phase 2 stays single-tenant; org isolation handled separately before customer #2 onboarding (within 30 days) |
| 7 | Carry-forward semantics | A defect carries forward to the next round only if its **normalized** status ∉ `{closed, accepted_with_condition}`. (Was `{verified, waived}` in Phase 1 — same semantics under the new names.) |
| 8 | `rejected` → re-assign | Inspector rejects a fix → defect status goes back to `assigned` (NOT `open`) — the contractor binding is preserved so they can try again |
| 9 | Don't-touch list | `src/data/firestore.js` core · `firestore-finals.js` · `pdfDocDef.js` palette · `functions/index.js` · `round-lifecycle.js` core API · existing `defects.severity` enum (`critical`/`major`/`minor`) |

---

## 3. Codebase state (already verified — DO NOT re-audit)

Schema v3.1 already provides:
- ✅ `defects.status` field (5-state enum)
- ✅ `defects.round` + `defects.previousDefectId` (Phase 1)
- ✅ Deterministic id `defect_<inspId>_<itemId>_r<N>` (Phase 1)
- ✅ `createDefectFromItem`, `getDefects`, `updateDefectStatus` in `src/data/firestore-defects.js`
- ✅ `carryForwardOpenDefects` (Phase 1) — uses status filter `{verified, waived}` for terminal
- ✅ `round-lifecycle.js` `canStartNextRound` / `canSignFinal` filter on `{verified, waived}` too

Confirm before writing code (5-min audit):
- Read `defects.html` to find existing `advanceStatus()` + `waive` flow (Phase 5 of old roadmap)
- Read `src/data/firestore-defects.js` for `updateDefectStatus` signature + audit log emission
- Check `tests/round-lifecycle-checks.js` filter on `{verified, waived}` (Phase 1 carry-forward tests) — these will use the shim, no test changes needed

---

## 4. Files to create / modify

### NEW files

#### `src/data/defect-lifecycle.js` (~180 lines)

Loaded after `firestore-defects.js` in every HTML page that touches defects (`inspect.html`, `defects.html`, `dashboard.html`, `manager.html`). Exposes globals:

```js
// 5-state legacy → 7-state shim. Use on every defect read, BEFORE any
// UI rendering or business logic that branches on status.
const LEGACY_STATUS_MAP = Object.freeze({
  open:     'open',
  in_fix:   'in_progress',
  fixed:    'fixed_pending_recheck',
  verified: 'closed',
  waived:   'closed'
});

const STATUS_7 = Object.freeze([
  'open', 'assigned', 'in_progress', 'fixed_pending_recheck',
  'closed', 'rejected', 'accepted_with_condition'
]);

const TERMINAL_STATES = Object.freeze(new Set(['closed', 'accepted_with_condition']));

function normalizeStatus(rawStatus) {
  if (!rawStatus) return 'open';
  if (STATUS_7.includes(rawStatus)) return rawStatus;
  return LEGACY_STATUS_MAP[rawStatus] || 'open';
}

function isTerminal(rawStatus) {
  return TERMINAL_STATES.has(normalizeStatus(rawStatus));
}

// Allowed transitions for the 7-state machine.
// undefined target = blocked. Used by canTransition() + UI gating.
const TRANSITIONS = Object.freeze({
  open:                  ['assigned', 'rejected'],
  assigned:              ['in_progress', 'rejected'],
  in_progress:           ['fixed_pending_recheck', 'rejected'],
  fixed_pending_recheck: ['closed', 'rejected', 'accepted_with_condition'],
  closed:                [],                        // terminal
  rejected:              ['assigned'],              // re-assign after rejection
  accepted_with_condition: []                       // terminal
});

function canTransition(fromStatus, toStatus) {
  const from = normalizeStatus(fromStatus);
  const allowed = TRANSITIONS[from] || [];
  return allowed.includes(toStatus);
}

// Apply a transition + append to statusHistory. Validates reason rules.
// opts.reason — mandatory for accepted_with_condition (≥ 10 chars) and
// rejected (≥ 5 chars). Optional otherwise.
async function transitionDefect(defectId, toStatus, opts = {}) {
  // 1. Load current defect
  // 2. const from = normalizeStatus(defect.status)
  // 3. if (!canTransition(from, toStatus)) throw {reason: 'invalid_transition'}
  // 4. Validate reason length per state
  // 5. Build history entry: { status: toStatus, changedAt, changedBy, reason }
  // 6. updateDefectStatus(defectId, toStatus, {
  //      statusHistory: firestore.FieldValue.arrayUnion(entry),  // OR plain concat in local mode
  //      priorStatus: from
  //    })
  // 7. _appendAuditLog('defect_status_changed', { defectId, from, to: toStatus, reason })
  // 8. Return updated defect
}

function statusLabel(status) {
  // Thai labels for UI
  const labels = {
    open:                    'เปิดเรื่อง',
    assigned:                'มอบหมายแล้ว',
    in_progress:             'กำลังแก้ไข',
    fixed_pending_recheck:   'รอตรวจซ้ำ',
    closed:                  'ปิดเรื่อง',
    rejected:                'ถูกตีกลับ',
    accepted_with_condition: 'รับโดยมีเงื่อนไข'
  };
  return labels[normalizeStatus(status)] || status;
}

function statusBadgeColor(status) {
  // For chips / pills in defects.html + dashboard.html
  const palette = {
    open:                    { bg: '#fee2e2', fg: '#991b1b' },
    assigned:                { bg: '#dbeafe', fg: '#1e40af' },
    in_progress:             { bg: '#fef3c7', fg: '#92400e' },
    fixed_pending_recheck:   { bg: '#e0e7ff', fg: '#3730a3' },
    closed:                  { bg: '#dcfce7', fg: '#15803d' },
    rejected:                { bg: '#fce7f3', fg: '#9f1239' },
    accepted_with_condition: { bg: '#f3e8ff', fg: '#6b21a8' }
  };
  return palette[normalizeStatus(status)] || palette.open;
}
```

#### `tests/defect-lifecycle-checks.js` (~50 assertions)

vm-sandbox pattern same as `round-lifecycle-checks.js`. Coverage outline:

```
=== Phase 2.1: Read-side shim ===
✓ normalizeStatus('open') === 'open'
✓ normalizeStatus('in_fix') === 'in_progress'
✓ normalizeStatus('fixed') === 'fixed_pending_recheck'
✓ normalizeStatus('verified') === 'closed'
✓ normalizeStatus('waived') === 'closed'
✓ normalizeStatus('assigned') === 'assigned'   (new 7-state passes through)
✓ normalizeStatus(undefined) === 'open'        (defensive default)
✓ normalizeStatus('garbage') === 'open'        (unknown → open)

=== Phase 2.2: Terminal predicate ===
✓ isTerminal('verified') === true              (legacy → closed)
✓ isTerminal('waived') === true                (legacy → closed)
✓ isTerminal('closed') === true
✓ isTerminal('accepted_with_condition') === true
✓ isTerminal('open') === false
✓ isTerminal('fixed_pending_recheck') === false

=== Phase 2.3: Allowed transitions ===
✓ canTransition('open', 'assigned') === true
✓ canTransition('assigned', 'in_progress') === true
✓ canTransition('in_progress', 'fixed_pending_recheck') === true
✓ canTransition('fixed_pending_recheck', 'closed') === true
✓ canTransition('fixed_pending_recheck', 'rejected') === true
✓ canTransition('fixed_pending_recheck', 'accepted_with_condition') === true
✓ canTransition('rejected', 'assigned') === true
✓ canTransition('closed', 'open') === false   (terminal)
✓ canTransition('accepted_with_condition', 'open') === false
✓ canTransition('open', 'closed') === false   (must go through workflow)
✓ canTransition('in_progress', 'closed') === false (must go through pending_recheck)
✓ canTransition('in_fix' /* legacy */, 'fixed_pending_recheck') === true  (shim works)

=== Phase 2.4: transitionDefect orchestration ===
✓ open → assigned writes statusHistory entry with {changedBy, changedAt}
✓ accepted_with_condition without reason throws { reason: 'reason_required' }
✓ accepted_with_condition with 9-char reason throws { reason: 'reason_too_short' }
✓ accepted_with_condition with 10-char reason succeeds
✓ rejected with no reason throws { reason: 'reason_required' }
✓ rejected with 5-char reason succeeds
✓ invalid transition (closed → open) throws { reason: 'invalid_transition' }
✓ priorStatus snapshot recorded on transition
✓ audit log entry emitted with event_type='defect_status_changed'

=== Phase 2.5: Carry-forward parity (regression) ===
✓ Phase 1 carry-forward still filters out legacy 'verified' (→ closed → terminal)
✓ Phase 1 carry-forward still filters out legacy 'waived' (→ closed → terminal)
✓ Phase 1 carry-forward keeps 'in_fix' (→ in_progress → not terminal) — carries
✓ Phase 1 carry-forward keeps 'fixed' (→ pending_recheck → not terminal) — carries
✓ Phase 1 carry-forward filters out 'accepted_with_condition' (new terminal)

=== Phase 2.6: canSignFinal parity (regression) ===
✓ canSignFinal blocks on critical 'in_progress' defect (legacy in_fix path)
✓ canSignFinal allows when all critical+major are 'closed' or 'accepted_with_condition'

=== Phase 2.7: statusLabel + statusBadgeColor ===
✓ All 7 states have non-empty Thai label
✓ Legacy 'in_fix' renders as 'กำลังแก้ไข' (via shim)
✓ All 7 states have unique badge color pair
```

Wire into `package.json` `check` + `check:syntax`.

---

### MODIFIED files

#### `src/data/firestore-defects.js` (+~40 lines)

1. **Update `carryForwardOpenDefects`** — replace the inline `{verified, waived}` set with `isTerminal()` call:

```js
async function carryForwardOpenDefects(prevInspId, newInspId, newRound, prevDefects) {
  for (const prev of (prevDefects || [])) {
    if (typeof isTerminal === 'function' && isTerminal(prev.status)) continue;
    // legacy fallback (won't fire once defect-lifecycle.js is loaded)
    if (prev.status === 'verified' || prev.status === 'waived') continue;
    // ... existing carry logic unchanged
  }
}
```

2. **Update `_normalizeDefect`** (if exists) or `getDefects` return shape — every returned defect carries `_normalizedStatus` derived field for UI convenience. Raw `status` field stays unchanged for backward compat.

#### `src/data/round-lifecycle.js` (+~15 lines)

Update `canStartNextRound` + `canSignFinal` to use `isTerminal()` instead of the hard-coded `{verified, waived}` set. Falls back to legacy filter if `defect-lifecycle.js` not loaded (graceful degrade).

#### `defects.html` (~150 lines added — biggest UI change)

Replace existing `advanceStatus()` + linear flow with a **state-machine UI**:

- Defect card shows current `statusLabel()` as a colored pill
- Action buttons appear based on `TRANSITIONS[currentStatus]`:
  - `open` → `[Assign to contractor]` `[Reject]`
  - `assigned` → `[Start work]` `[Reject]`
  - `in_progress` → `[Mark fixed (pending recheck)]` `[Reject]`
  - `fixed_pending_recheck` → `[Verify & close]` `[Reject fix]` `[Accept with condition]`
  - `rejected` → `[Re-assign]`
  - `closed` / `accepted_with_condition` → no actions (terminal pill only)
- Reason modals — generic dialog that opens for `rejected` (≥ 5 char) and `accepted_with_condition` (≥ 10 char)
- Filter bar adds `pending_recheck`, `assigned`, `rejected`, `accepted_with_condition` as filter chips
- KPI cards add `pending_recheck` + `assigned` counters

#### `inspect.html` (+~20 lines)

- Replace remaining hard-coded `{verified, waived}` checks (if any) with `isTerminal()`
- Per-item "🔄 Carried from Round N" badge gains a status pill showing where the defect was when the carry happened

#### `dashboard.html` (+~10 lines)

- Add `pending_recheck` + `assigned` to KPI defect row
- Recent-list pill renders `statusLabel()` for the latest defect status

#### `docs/PROGRESS_LOG.md` (prepend entry)

Standard format. Include: scope, schema additions, files changed, test counts, known risks, next step.

#### `package.json`

Add `tests/defect-lifecycle-checks.js` to both `check` and `check:syntax` scripts.

#### `<script>` tag wiring

`defect-lifecycle.js` loaded after `firestore-defects.js` in 4 HTML pages (inspect / defects / dashboard / manager).

#### Cache key bump
`v=20260520-quick-fixes` → `v=20260521-defect-7state` across all 5 HTML pages.

---

## 5. ❌ DO NOT touch (locked decision #9)

| File | Why |
|---|---|
| `src/data/firestore.js` core (`_queueWithTimeout`, `draftRevision`, queue) | Cloud-authoritative invariants |
| `src/data/firestore-finals.js` | Sign-off lock — Phase 6 territory |
| `src/print/pdfDocDef.js` palette | Corporate green palette `cfa7f35` |
| `src/data/round-lifecycle.js` **core API** (`canStartNextRound`, `canSignFinal`, `startNextRound`) | Only the internal `{verified, waived}` filter switches to `isTerminal()` — public API unchanged |
| `functions/index.js` | Cloud Functions — Phase 7 |
| Existing `defects.severity` enum (`critical/major/minor`) | Phase 4 territory if reshape needed |

If you find yourself needing to touch any of these, **stop and ask user** — likely scope creep.

---

## 6. Test plan

### Existing tests must continue to pass
- `tests/round-lifecycle-checks.js` (43 assertions) — unchanged; uses shim transparently
- `tests/photo-queue-checks.js` (146 assertions) — unchanged
- All other suites — unchanged

### New tests
- `tests/defect-lifecycle-checks.js` (~50 assertions, see §4)

### Manual smoke (live emulator + iOS LINE WebView)
1. Open an existing inspection with legacy `verified` defects → defects render as "ปิดเรื่อง" pill (green)
2. Open one with legacy `in_fix` → renders as "กำลังแก้ไข" (amber)
3. Create new defect → state = `open`. Assign → check transition + history entry written
4. Walk: open → assigned → in_progress → fixed_pending_recheck → closed. Check pill color + label at each step
5. Try invalid transition (`closed` → `open`) → blocked with error toast
6. `accepted_with_condition` modal → blocks confirm until reason ≥ 10 chars
7. `rejected` modal → blocks until reason ≥ 5 chars
8. Carry-forward sanity: round with old `waived` + new `accepted_with_condition` — neither should carry; round with old `fixed` should carry (via shim)

---

## 7. Verification gate (must pass before commit)

```
✅ npm run check:syntax                        ← parses
✅ npm run check                               ← 320+ existing + 50 new = 370+ pass
✅ Old defect data renders correctly (legacy 5-state via shim)
✅ New defect data writes 7-state correctly
✅ Phase 1 carry-forward still works (covered by round-lifecycle-checks 1.1)
✅ PDF/Excel of legacy data byte-identical (no regression in cfa7f35 palette)
✅ Browser smoke per §6
✅ iOS LINE WebView smoke
```

---

## 8. Execution order (TDD-style)

```
0. backup → versions/preFix_defect-lifecycle_20260521.zip (or git stash)
   git status clean check

1. Write tests/defect-lifecycle-checks.js  ← ALL ~50 assertions, failing
   Run: node tests/defect-lifecycle-checks.js  (expect: red — file missing)

2. Implement src/data/defect-lifecycle.js
   Run tests until green. Iterate.

3. Wire script tags into inspect.html, defects.html, dashboard.html, manager.html
   Run npm run check:syntax  ← catch parse errors fast

4. Update firestore-defects.js carryForwardOpenDefects to use isTerminal()
   Re-run round-lifecycle-checks.js (regression — must still pass 43/43)

5. Update round-lifecycle.js canStartNextRound + canSignFinal to use isTerminal()
   Re-run round-lifecycle-checks.js (must still pass 43/43 + handle legacy)

6. Replace defects.html advanceStatus with state-machine UI
   Run full check + manual smoke
   - reason modal block on short reason
   - all 7 transitions selectable when valid
   - invalid transitions hidden / blocked

7. Update inspect.html + dashboard.html for new filter chips + KPI rows

8. Cache-key bump everywhere (v=20260521-defect-7state)

9. Browser smoke per §6 — local emulator first, then deployed

10. docs/PROGRESS_LOG.md prepend entry

11. Commit:
    git add (specific files — exclude .claude/skills/, CLAUDE.md, mockups/)
    git commit -m "feat(defects): Phase 2 — 7-state lifecycle + lazy shim + reason gates"

12. Deploy hosting: npm run deploy:hosting

13. Verify live URL with manual smoke checklist

14. Update PT Brain:
    - 01-Projects/Retail-Inspection-APP/Master Note  ← Session Log entry
    - 08-Personal-Playbooks/Branded SaaS White-Label Rollout Playbook  ← add Phase 2 section if relevant
    - log.md  ← dated entry
    - index.md  ← updated date
```

---

## 9. Known risks (for PROGRESS_LOG)

- 🟡 **Lazy shim drift over time**: old docs never get rewritten to 7-state. If we ever query Firestore directly by `status` field (e.g. a manager report doing `where('status', '==', 'closed')`), we'll miss legacy `verified` / `waived`. Mitigation: every Firestore `where('status', ...)` query must explicitly OR over legacy values, OR we run a one-shot backfill before that query exists. Phase 4 (manager dashboard) is the trigger to revisit.
- 🟡 **statusHistory array unbounded growth**: a defect that gets rejected 20 times = 20 entries × ~150 bytes = 3 KB. Firestore 1 MB doc limit = ~6,500 entries — practically infinite for this domain but document the limit.
- 🟡 **iOS LINE WebView modal stacking**: reason modal opens over the defect detail page — confirm it works on LINE WebView (z-index + back-button behavior).
- 🟢 **No data migration needed** — additive schema + lazy shim.
- 🟢 **Phase 1 contracts untouched** — carry-forward still produces correct results.
- 🟢 **No breaking change to `updateDefectStatus` signature** — new states accepted alongside old.

---

## 10. After Phase 2 ships — next step

**Phase 2.5 — Multi-tenancy + audit baseline (sprint แยก, must do before customer #2)**:
- Add `organizationId` to: units, inspections, defects, auditLogs
- Backfill existing prod data: `org_anvinest`
- Firestore rules: enforce org filter on every read/write
- Cloud Function write-only audit log (deploy live)
- Role check on `forcePass`, `unlockInspection`, `signOff`

**Phase 3 — Contractor master data + secure share link**:
- Requires Phase 2 (`assigned` state must exist) + Phase 2.5 (org isolation)
- Contractor entity collection
- Share link flow (no full Auth)

Don't start Phase 2.5 until Phase 2 has ≥ 24 hours of live data with no regressions.
