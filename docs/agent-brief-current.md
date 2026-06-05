---
title: "Retail Inspection APP Agent Brief"
type: agent-brief
project: Retail-Inspection-APP
updated: 2026-06-01
status: active
---

# Retail Inspection APP Agent Brief

Use this file as the shared context handoff before asking Codex, Claude Code, or Gemini CLI to work on this project.

## Roles

| Agent | Role | Can edit? | Main job |
|---|---|---:|---|
| Codex | Reviewer / PM gatekeeper | Yes, when user asks | Read PT Brain + repo, write brief, assign work, review diff, run gate checks, produce P-report |
| Claude Code | Senior implementer | Yes, when explicitly assigned | Make minimal scoped fixes, update tests, report exact files and commands |
| Gemini CLI | Junior QA / second reviewer | No by default | Verify diff, run or inspect tests, challenge assumptions, report risk |

## Required Reading Order

1. `README.md`
2. `CLAUDE.md`
3. `docs/agent-brief-current.md` (this file)
4. `docs/PROGRESS_LOG.md` latest entries
5. PT Brain durable notes:
   - `C:\My Vault\PT Brain\01-Projects\Retail-Inspection-APP\Retail-Inspection-APP Master Note.md`
   - `C:\My Vault\PT Brain\08-Personal-Playbooks\Codex Claude Gemini Shared-Brain Coordination Playbook.md`
   - `C:\My Vault\PT Brain\07-Failure-Library\Failure - Normalize whitelist drops nested feature state.md`

## Current Status Snapshot

- Date: 2026-06-01 Asia/Bangkok.
- App: Retail unit handover inspection app, Vanilla JS + Firebase, multi-tenant auth.
- Live project: `retail-inspection-app-9783d`.
- Current branch has uncommitted Claude fix for defect sub-instance persistence:
  - `src/data/firestore.js`
  - `tests/defect-instances-checks.js`
- This patch is not committed and not deployed.
- Latest gate checks run by Codex after Claude/Gemini:
  - `npm run check:syntax` exit `0`
  - `node tests/defect-instances-checks.js` exit `0` with `31 passed, 0 failed`
  - `npm run check:checklist` exit `0`
  - `npm run check` exit `0`

## Current Bug/Fix Context

Bug: defect sub-instance note disappeared after adding/deleting extra defect points.

Root cause:

```text
inspect.html saveDraft()
-> saveInspection()
-> _normalizeInspection()
-> _normalizeItem()
-> old _normalizeItem omitted item.instances
-> instances/note/result/seq/deletedAt disappeared
```

Claude patch:

- Adds `_normalizeInstance(inst)` in `src/data/firestore.js`.
- Preserves `instances: (item.instances || []).map(_normalizeInstance)` in `_normalizeItem()`.
- Adds regression checks in `tests/defect-instances-checks.js`.

Important: `＋ เพิ่มจุด` is intentionally fail-only for now:

```js
${result === 'fail' ? renderDefectPoints(item) : ''}
```

Do not change this behavior unless the user explicitly opens a new feature request.

## Graphify Checkpoint

Existing repo graph:

- `graphify-out/GRAPH_REPORT.md`
- 2026-05-30 graph: 166 files, ~614,550 words, 1,708 nodes, 2,499 edges.
- Hubs include:
  - Defect Lifecycle & Audit Core
  - Inspection Autosave & Sign-off
  - Checklist Template & Submit Flow
  - Photo Queue & Print Checks
  - Source Files & Test Map

Latest orientation query run by Codex:

```powershell
graphify query "Retail Inspection agent coordination defect instances autosave firestore normalize" --budget 1200
```

Result pointed at autosave/firestore/test communities, especially `tests/smoke/concurrent.js`, `tests/code-quality-checks.js`, and reliability checks. Use Graphify query/path/explain before broad multi-file exploration when a graph answer is likely useful.

## Agent Assignment Protocol

### Codex -> Claude prompt must include

- Objective and exact scope.
- Files likely involved.
- Non-goals.
- Required tests and exit-code reporting.
- "Do not commit/deploy unless explicitly asked."

### Codex -> Gemini prompt must include

- "VERIFY ONLY; do not edit, commit, or deploy."
- Files changed.
- Exact assertions to inspect.
- Tests to run or review.
- Known areas where Gemini may hallucinate; Codex must still verify `git status` and diff.

### Codex gate after Claude/Gemini

1. `git diff -- <changed files>`
2. `git status --short`
3. Run targeted tests.
4. Run full check when change touches shared behavior.
5. Produce short chat report or P-report.
6. Ingest durable lesson into PT Brain when it is reusable.

## Safety Rules

- Never silently localStorage-fallback a rejected cloud write.
- Auth/multi-tenant mode is active; a public-link identity constant must never outrank real `auth.currentUser.uid`.
- Do not hard-delete legal inspection data.
- Do not deploy reports or temporary handoff HTML.
- Cache-bump all 5 app pages when a shared versioned runtime asset changes.
- Static regex tests do not prove mobile/PDF behavior.

## Current Recommended Next Step

Before deploy:

1. User or QA runs real-device smoke on iPhone Safari/LINE WebView:
   - fail an item
   - add point #2
   - type note
   - add point #3
   - delete point #3
   - confirm point #2 note remains
2. If accepted, commit only:
   - `src/data/firestore.js`
   - `tests/defect-instances-checks.js`
3. Deploy Hosting only if shared JS cache key has been bumped or deployment is otherwise required.
