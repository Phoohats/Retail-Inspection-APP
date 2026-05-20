# Phase 1 — Re-inspection Core (Implementation Spec)

> Self-contained spec. A fresh agent should be able to read **only this file**
> + `CLAUDE.md` + `docs/CORE_SCHEMA_V3_1.md` and execute Phase 1 end-to-end.

**Status:** approved (2026-05-20) · ready to implement
**Estimated effort:** ~8–9 hours · 1 commit · 0 breaking changes
**Branch:** `main` (small enough to commit straight)
**Parent task:** Transform Retail-Inspection-APP into Handover & Defect Management Platform (9 phases). Phase 1 is the smallest safe slice.

---

## 1. Goal

Inspector can run **multiple inspection rounds** on the same unit until handover is complete.

User story:
> "Round 1 ตรวจเจอ defect 5 ตัว. ลูกค้าให้ contractor แก้ → กลับมา Round 2.
> ระบบสร้าง Round 2 ให้อัตโนมัติ พร้อม carry-forward เฉพาะ defect ที่ยังไม่ปิด.
> ตรวจซ้ำ → กดผ่าน → Round 3 ถ้ามีค้าง — หรือ **Final** ถ้าหมดแล้ว."

---

## 2. Locked decisions (อ่านจาก user 2026-05-20)

| # | Setting | Value |
|---|---------|-------|
| 1 | Scope | Re-inspection Core only. Defect lifecycle 7-state is Phase 2. |
| 2 | Carry-forward | Auto — every defect where `status ∉ {verified, waived}` carries forward |
| 3 | Final rule | Allow `isFinal=true` only when **every critical AND every major** defect has `status ∈ {verified, waived}`. Minor defects don't block. |
| 4 | "Start Next Round" button | Lives on `inspect.html` (in-room). Dashboard shows round counter per unit (read-only pill). |
| 5 | Carry-forward photos | Empty per round. Tab UI lets user view photos from any prior round. |
| 6 | Round naming | `Round 1` · `Round 2` · `Round 3` · … · `Final` |
| 7 | "Final" semantics | A **state** of inspection (`isFinal=true`), not a separate tab. Tab pill shows `Final` instead of `Round N` when `isFinal=true`. |
| 8 | Don't-touch list | `firestore-finals.js` · `firestore.js` core (timeouts, queue) · `pdfDocDef.js` palette · defect status enum · `functions/index.js` |

---

## 3. Codebase state (already verified — DO NOT re-audit)

Schema v3.1 already provides:
- ✅ `units.currentRound` field
- ✅ `units.latestInspectionId` field
- ✅ `inspections.round` field
- ✅ `inspections.inspectionType: "initial" | "follow_up" | "final"`
- ✅ `inspections.isFinal` field
- ✅ `defects.round` field
- ✅ `defects.previousDefectId` field (referenced — confirm exists in normalizer)
- ✅ `items[].lockedFromPreviousRound` field
- ✅ `getInspectionHistory(unitId)` returns sorted-desc by round
- ✅ Deterministic defect IDs: `defect_<inspId>_<itemId>_r<round>`
- ✅ `cloudFn_submitInspection` boundaries defined (not yet implemented — Phase 7)

Confirm before writing code (5-min audit):
- Read `src/data/firestore.js` `_normalizeInspection` and `_normalizeUnit` to confirm fields exist
- Check existing `inspect.html` references to `round` / `inspectionType` (88 hits — may already partly wire round logic)
- Read `tests/photo-queue-checks.js` to see test-helper conventions

---

## 4. Files to create / modify

### NEW files

#### `src/data/round-lifecycle.js` (~150 lines)

Loaded after `firestore-defects.js` in every HTML page that needs it (`inspect.html`, `dashboard.html`). Exposes globals:

```js
// Returns { allowed: boolean, reason?: string, nextRound?: number }
function canStartNextRound(unit, latestInspection, defects) { ... }

// Returns { allowed: boolean, blockingDefects: Defect[] }
// "critical + major must be verified/waived" — minors don't block
function canSignFinal(defects) { ... }

// Returns { round, status, isFinal, totalItems, passCount, failCount,
//           openDefectCount, criticalOpenCount }
function getRoundSummary(inspection, defects) { ... }

// Returns { newInspection, carriedDefects }
// Side effects: writes new inspection doc, new defect docs, updates unit
async function startNextRound(unitId) {
  // 1. Read prev = (await getInspectionHistory(unitId))[0]
  // 2. Guard: canStartNextRound — throw if not allowed
  // 3. Read prevDefects = await getDefects({inspectionId: prev.id})
  // 4. Build carriedItems = prev.items where item is fail
  //    AND its defect (matched by id) has status !∈ {verified, waived}
  //    For each: photos=[], lockedFromPreviousRound=true, linkedDefectId=NEW id
  // 5. newInspId = createInspectionId()
  // 6. saveInspection({
  //      id: newInspId, unitId, projectId: prev.projectId,
  //      templateId: prev.templateId, templateVersionId: prev.templateVersionId,
  //      round: (prev.round || 1) + 1,
  //      inspectionType: 'follow_up',
  //      workflowStatus: 'draft', isFinal: false,
  //      items: carriedItems,
  //      // counts recomputed on submit
  //    }, { strict: true, timeoutMs: 30000 })
  // 7. await carryForwardOpenDefects(prev.id, newInspId, prev.round + 1, prevDefects)
  // 8. await updateUnitStatus(unitId, 'in_progress', {
  //      currentRound: prev.round + 1, latestInspectionId: newInspId
  //    }, { strict: true })
  // 9. return { newInspection, carriedDefects }
}

// Resolve display label given round number + isFinal flag
function roundLabel(round, isFinal) {
  // (round=1, isFinal=false) → "Round 1"
  // (round=3, isFinal=true) → "Final"
  // (round=2, isFinal=true) → "Final" (manager force-closed early)
  return isFinal ? 'Final' : `Round ${round || 1}`;
}
```

#### `tests/round-lifecycle-checks.js` (~30 assertions)

Static `node tests/round-lifecycle-checks.js`. Pattern from `tests/photo-queue-checks.js`. Coverage:

```
=== Phase 1.1: Carry-forward correctness ===
✓ R1 signed with 3 critical-fail defects (all open) → startNextRound returns R2 with 3 carried items
✓ R1 signed with 2 verified + 1 open critical → R2 has only 1 carried
✓ R1 signed with 1 waived + 2 open → R2 has 2 carried (waived NOT carried)
✓ Carried defect id format matches /^defect_<newInspId>_<itemId>_r2$/
✓ Carried defect has previousDefectId === prev defect id
✓ Carried defect photos = [] (empty per spec)
✓ Carried defect inherits severity from prev
✓ items[].lockedFromPreviousRound === true on carried items
✓ items[].linkedDefectId points to new R2 defect id (not R1)

=== Phase 1.2: Guards (canStartNextRound) ===
✓ Returns { allowed:false, reason:'no_signed_inspection' } if latestInsp.workflowStatus !== 'signed'
✓ Returns { allowed:false, reason:'no_open_defects' } if all defects verified/waived
✓ Returns { allowed:false, reason:'already_final' } if latestInsp.isFinal === true
✓ Returns { allowed:true, nextRound: 2 } when R1 signed + ≥1 open defect

=== Phase 1.3: Final rule (canSignFinal — strict: critical + major) ===
✓ canSignFinal(all-critical-verified, all-major-verified) → { allowed:true }
✓ canSignFinal(1 critical open) → { allowed:false, blockingDefects.length === 1 }
✓ canSignFinal(1 major open) → { allowed:false } (per locked decision #3)
✓ canSignFinal(1 minor open, all critical+major verified) → { allowed:true } (minors don't block)
✓ canSignFinal(1 critical waived) → { allowed:true } (waived counts as resolved)

=== Phase 1.4: Round labelling ===
✓ roundLabel(1, false) === 'Round 1'
✓ roundLabel(2, false) === 'Round 2'
✓ roundLabel(3, true)  === 'Final'
✓ roundLabel(2, true)  === 'Final' (force-final case)
✓ roundLabel(undefined, false) === 'Round 1' (fallback)

=== Phase 1.5: Backward compatibility ===
✓ Existing inspection without round field → treated as round=1
✓ Existing defect without previousDefectId → renders fine (undefined OK)
✓ getInspectionHistory unchanged for old data (no round → sorts to bottom = round 0)
✓ Old inspections without inspectionType still load (treat missing as 'initial')

=== Phase 1.6: getRoundSummary ===
✓ Returns correct counts from items + defects
✓ Returns isFinal flag passed through from inspection doc
✓ Handles empty items array gracefully
```

Wire into `package.json` `check` script.

---

### MODIFIED files

#### `src/data/firestore-defects.js` (+~40 lines)

Add **only** new function — don't touch existing. Place at bottom:

```js
async function carryForwardOpenDefects(prevInspId, newInspId, newRound, prevDefects) {
  // For each prev defect where status ∉ {verified, waived}:
  //   - newDefectId = `defect_${newInspId}_${itemId}_r${newRound}`
  //   - Build defect doc:
  //       { id: newDefectId, unitId, projectId, inspectionId: newInspId,
  //         round: newRound, itemId, category, name, severity,
  //         status: 'open',
  //         description: prev.description, fixNotes: prev.fixNotes,
  //         assignedTo: prev.assignedTo, dueDate: prev.dueDate,
  //         photos: [],              ← empty per locked decision #5
  //         previousDefectId: prev.id,
  //         createdBy/At, updatedBy/At }
  //   - Write via _queueWithTimeout(db.collection(DEFECTS).doc(newDefectId).set(...), 15000, 'carry defect')
  //   - Throw on failure (no silent fallback — submit-style strict)
  // Returns Defect[] (newly created)
}
```

#### `src/data/firestore-inspections.js` (+~30 lines)

Add helper, don't touch existing functions:

```js
// Internal — used by round-lifecycle.startNextRound
function _buildCarriedItems(prevInspection, prevDefects) {
  const carryable = new Set(
    prevDefects
      .filter(d => d.status !== 'verified' && d.status !== 'waived')
      .map(d => d.itemId)
  );
  return (prevInspection.items || [])
    .filter(it => carryable.has(it.id))
    .map(it => ({
      id: it.id,
      category: it.category,
      name: it.name,
      result: 'pending',          // ← reset — must re-inspect
      severity: it.severity,
      note: '',
      linkedDefectId: '',         // ← will be filled after defect creation in startNextRound
      lockedFromPreviousRound: true,
      photos: []                  // ← empty per locked decision #5
    }));
}
```

#### `inspect.html` (+~250 lines)

Add — don't refactor unrelated bits:

1. **Round tab strip** below sticky header:
   ```html
   <div id="roundTabs" class="round-tabs" role="tablist" aria-label="Inspection rounds">
     <!-- populated by renderRoundTabs() -->
   </div>
   ```
   CSS: horizontal scroll on mobile, pills with brand colors, current round = filled, others = outline.
   Per-tab pill content: `Round N` / `Final`, mini date, status icon (✅ signed · 🟡 draft · 🔵 submitted)

2. **`renderRoundTabs(unitId, currentInspId)`** function:
   - Calls `getInspectionHistory(unitId)`
   - Renders pill per inspection, asc by round
   - Click → reload page with `?inspId=<that round>`
   - Active = current `?inspId` param

3. **"➕ Start Next Round" button** in inspect header (next to existing action buttons):
   - Visible only when `canStartNextRound(unit, latestInsp, defects).allowed === true`
   - On click: confirm dialog → `await startNextRound(unitId)` → redirect to new inspId
   - Disabled with tooltip showing `reason` when not allowed

4. **Per-item "🔄 Carried from Round N" badge** when `item.lockedFromPreviousRound === true`:
   - Inline pill in item row header
   - Subtle brand-tinted background

5. **Final state UI**:
   - When `inspection.isFinal === true`, header shows `Final ✅` instead of `Round N`
   - Sign-off button text changes to "Sign Final Handover" (still same flow underneath)
   - Pre-sign-off, check `canSignFinal(defects)` — block with reason if not allowed

#### `dashboard.html` (+~20 lines — minimal)

Per locked decision #4, add round count pill to unit card:

```js
// In renderUnitCard:
const roundPill = unit.currentRound > 0
  ? `<span class="pill pill-round">${roundLabel(unit.currentRound, unit.status === 'pass' && unit.isFinal)}</span>`
  : `<span class="pill pill-round pill-muted">Not started</span>`;
```

#### `docs/PROGRESS_LOG.md` (prepend entry)

Standard format following existing entries. Include: scope, files changed, test counts, known risks, next step.

#### `package.json`

Add `tests/round-lifecycle-checks.js` to both `check` and `check:syntax` scripts.

#### Cache key bump

In every HTML page that loads changed assets, bump `?v=...` to `v=20260520-phase1-rounds`.

---

### ❌ DO NOT touch (locked decision #8)

| File | Why |
|---|---|
| `src/data/firestore-finals.js` | Sign-off lock invariant — Phase 7 territory |
| `src/data/firestore.js` core (`_queueWithTimeout`, `draftRevision`, queue) | Cloud-authoritative invariants. Adding to it is OK; modifying existing is NOT. |
| `src/print/pdfDocDef.js` | Corporate green palette `cfa7f35` — Phase 6 will add multi-round PDF |
| Defect status enum (`open\|in_fix\|fixed\|verified\|waived`) | Phase 2 migration |
| `functions/index.js` | Cloud Functions — Phase 7 |

If you find yourself needing to touch any of these, **stop and ask user** — likely scope creep.

---

## 5. Data flow diagram

```
User on inspect.html (R1, signed, with 5 open defects)
   ↓
   Clicks "➕ Start Next Round"
   ↓
   confirm dialog → confirms
   ↓
startNextRound(unitId):
   │
   ├─ getInspectionHistory(unitId)
   │      → [R1 (signed)]
   │
   ├─ canStartNextRound(unit, R1, defects)
   │      → { allowed: true, nextRound: 2 }
   │
   ├─ getDefects({inspectionId: R1.id})
   │      → [d1, d2, d3, d4, d5]  (assume all status='open')
   │
   ├─ _buildCarriedItems(R1, defects)
   │      → carriedItems[5]
   │           each: result='pending', photos=[],
   │                 lockedFromPreviousRound=true
   │
   ├─ newInspId = createInspectionId()
   │
   ├─ saveInspection({
   │      id: newInspId, round: 2,
   │      inspectionType: 'follow_up',
   │      workflowStatus: 'draft', isFinal: false,
   │      items: carriedItems, …
   │    }, { strict: true, timeoutMs: 30000 })
   │      → R2 doc written
   │
   ├─ carryForwardOpenDefects(R1.id, newInspId, 2, defects)
   │      → 5 new defect docs:
   │           defect_<newInspId>_<itemId>_r2
   │           each linked previousDefectId = R1 defect id
   │           each photos=[]
   │
   ├─ updateUnitStatus(unitId, 'in_progress', {
   │      currentRound: 2,
   │      latestInspectionId: newInspId
   │    }, { strict: true })
   │
   └─ return { newInspection: R2, carriedDefects: [...5] }
   ↓
window.location = `inspect.html?inspId=${R2.id}&unitId=${unitId}`
   ↓
Page reloads — tab strip now shows [Round 1 ✅] [Round 2 🟡 (current)]
Items show "🔄 Carried from Round 1" badges
```

---

## 6. Rollback plan

Single commit → trivial revert.

Feature-flag escape hatch:
```js
// In inspect.html top of <script>:
if (localStorage.getItem('__pt_disable_round_tabs__') === '1') {
  document.getElementById('roundTabs').style.display = 'none';
  document.getElementById('btn-start-next-round').style.display = 'none';
}
```

Old single-round inspections continue to work because:
- Round field defaults to 1 in normalizer
- No schema migration required
- Tab strip shows just `[Round 1]` if only one inspection exists
- "Start Next Round" button hidden if not allowed

---

## 7. Verification gate (must pass before commit)

```
✅ npm run check:syntax                        ← all JS modules parse
✅ npm run check                               ← all 286 existing tests + 30 new = 316 pass
✅ Round 1 inspection (existing prod data) loads identically
✅ Sign-off flow on Round 1 unchanged
✅ PDF/Excel of Round 1 byte-identical (no regression in cfa7f35 palette)
✅ Browser smoke (LIVE):
   • Open existing signed R1
   • See [Round 1 ✅] tab pill
   • Click "Start Next Round" — sees R2 created
   • Tab shows [Round 1 ✅] [Round 2 🟡 (current)]
   • Items show carry badges
   • Fix items → submit → sign → tab updates to [R1 ✅] [R2 ✅]
   • If remaining open critical/major → "Start Round 3" button reappears
   • If none → "Sign Final Handover" available
✅ Dashboard unit card shows correct round pill
✅ iOS LINE WebView smoke (the one platform that bit us before)
```

---

## 8. Execution order (TDD-style — fastest to green)

```
0. backup → versions/preFix_round-lifecycle_20260520.zip
   git status clean check

1. Sandbox: modules-dev/round-lifecycle/test.html + fixtures
   (or just write the test file straight — codebase doesn't have a JS sandbox per se)

2. Write tests/round-lifecycle-checks.js  ← ALL 30 assertions, failing first
   Run: node tests/round-lifecycle-checks.js  (expect: red)

3. Implement src/data/round-lifecycle.js
   Run tests until green. Iterate.

4. Implement helpers in firestore-defects.js + firestore-inspections.js
   Re-run tests.

5. Wire script tags into inspect.html + dashboard.html
   Run npm run check:syntax  ← catch parse errors fast

6. Implement UI in inspect.html (tabs + button + badges + final-state)
   Run npm run check  ← full suite

7. Implement dashboard pill in dashboard.html
   Re-run full suite.

8. Cache-key bump everywhere asset references changed (?v=20260520-phase1-rounds)

9. Browser smoke (local emulator first, then deployed)

10. docs/PROGRESS_LOG.md prepend entry

11. Commit:
    git add -A (review with git status first — exclude any debugging files)
    git commit -m "feat(rounds): Phase 1 — re-inspection rounds + carry-forward defects ..."

12. Deploy hosting: npx -y firebase-tools@latest deploy --only hosting

13. Verify live URL with smoke checklist

14. Update PT Brain:
    - 01-Projects/Retail-Inspection-APP/Master Note  ← Session Log entry
    - 08-Personal-Playbooks/Branded SaaS White-Label Rollout Playbook  ← add Phase 1 section
    - log.md  ← dated entry
    - index.md  ← updated date
```

---

## 9. Known risks (for PROGRESS_LOG)

- 🟡 **Cache propagation**: users on old `?v=20260519-corporate-green` won't pick up new JS until they hard-refresh. Tab strip won't render. Acceptable for Phase 1 — refresh banner already exists.
- 🟡 **iOS LINE WebView old cache**: same issue, worse impact (WebView aggressively caches). Test on real device before declaring done.
- 🟡 **Carry-forward race**: if user clicks "Start Next Round" twice fast, could create R2 + R3. Mitigation: disable button + spinner immediately on click + idempotent unit update.
- 🟢 **No data migration needed** — additive schema only.
- 🟢 **Sign-off path untouched** — phase boundary is clean.

---

## 10. After Phase 1 ships — next step

Phase 2 — Defect Lifecycle (7-state migration). Will need:
- Read-side compatibility shim mapping 5→7 states
- Write-side migration on every defect touch
- New defect detail page with state machine UI
- Audit log entry per state transition

Don't start Phase 2 until Phase 1 has ≥ 24 hours of live data with no regressions.
