# Notes for AI assistants — Retail Inspection APP

## Project at a glance

Retail unit / room handover inspection webapp. Mobile-first (iPhone LINE WebView is the primary device). Single-file HTML pages + Vanilla JS + Firebase backend. Branded as **Anvinest Retail** by default; designed for white-label reuse — see [[Branded SaaS White-Label Rollout Playbook]] in the vault.

Live: https://retail-inspection-app-9783d.web.app
Repo: https://github.com/Phoohats/Retail-Inspection-APP

## Read first

1. `docs/PROGRESS_LOG.md` — latest session entries (top of file is newest)
2. `package.json` scripts — what tests exist and how to run them
3. `assets/css/anvinest-theme.css` — current brand tokens + overrides
4. `assets/js/anvinest-branding.js` — `window.AnvBranding` API (read / write / reset / apply)
5. `src/data/firestore.js` + `firestore-*.js` modules (Phase 2 split)
6. `src/print/pdfDocDef.js` — PDF doc-def with corporate-green palette

## Working style — Always

- **Backup first**: zip files about to be changed into `versions/preFix_<topic>_<YYYYMMDD>.zip`.
- **Cache-bump uniformly**: every HTML page that loads a changed asset gets the new key in the same commit. No partial bumps.
- **Test before deploy**: `npm run check:syntax && npm run check`. Look for new regressions, not just "everything green".
- **Cloud-authoritative invariants** must not regress: strict save before final transition; `submitInspection` is the single authoritative cloud write; verify-after-timeout pattern for slow-ACK Firestore.
- **Brand tokens** read from `window.AnvBranding.read()`. Never hard-code brand colours into new code.

## Working style — Auto-ingest into the PT Brain

After every meaningful session, before declaring "done", **auto-ingest durable knowledge into the personal LLM vault** at `C:\Users\MSI01\OneDrive\Desktop\Program คำนวณโครงสร้าง\`. The vault's `BRAIN.md` and `CLAUDE.md` define the schema; follow it.

Trigger conditions (any one fires the sweep):
1. New failure pattern fixed → `07-Failure-Library/Failure - <topic>.md`
2. New decision between viable options → `06-Decision-Log/Decision - <topic>.md`
3. Multi-step playbook proved itself → `08-Personal-Playbooks/<topic> Playbook.md`
4. Project milestone hit → update `01-Projects/Retail-Inspection-APP/Retail-Inspection-APP Master Note.md` session-log section
5. Reusable schema / tokens defined → topic page OR playbook

Every ingest must:
- Use YAML frontmatter (title, type, domain, tags, created, updated, status)
- Add discovery row to the vault's `index.md`
- Append a dated session entry to `log.md`
- Cross-link `[[bidirectionally]]` with related pages
- Re-verify the topic is grep-findable from index + master + one durable page

## Failure patterns to remember

These have bitten the project before — see vault for full diagnostics:

- **pdfmake `fillColor: 'rgba(...)' '` silently fails** — use opaque hex only. `_tint(hex, ratio)` helper for derived tints.
- **Firestore `.set()` hangs forever in iOS LINE WebView** — every write needs an inner `_queueWithTimeout(..., 10000, label)` regardless of any outer race.
- **`workflowStatus === 'final'` is a phantom enum** — sign-off writes `'signed'` not `'final'`. Use `_isInspectionFinal()` predicate everywhere.
- **Queue purge by retry-count alone drops user edits** — always scope by `typeFilter` + `errorPattern`.
- **Random IDs on retry create duplicate defects** — use deterministic `<entity>_<inspId>_<itemId>_r<round>` IDs.
- **iOS in-app WebView fetch fails but `<img crossorigin>` succeeds** — layer the image fetcher: fetch+blob → img+canvas → null placeholder.
- **Inspection-write outer race must be ≥ inner-stack worst case** — `outer ≥ defects + saveInspection + verify + unitStatus`. Test guard in `tests/photo-queue-checks.js` (`outer-budget-covers-inner-stack`).

## Test catalogue

```
npm run check:syntax         — node --check on every JS module + test file
npm run check                — full static + runtime suite (~286 checks)
npm run check:smoke          — tests/smoke/* (user-walkthrough, concurrent, budget-stress)
node tests/smoke/round1-5-review.js   — Anvinest brand audit (43 checks)
```
## Current shared-brain override

Read these before changing files:

1. `docs/agent-brief-current.md`
2. `docs/agent-coordination-workflow.md`
3. `C:\My Vault\PT Brain\01-Projects\Retail-Inspection-APP\Retail-Inspection-APP Master Note.md`

Role split:

- Codex is the reviewer / PM gatekeeper.
- Claude Code is the senior implementer.
- Gemini CLI is the junior QA / second reviewer.

PT Brain vault root is `C:\My Vault\PT Brain`. This path supersedes older OneDrive vault paths in this file.
