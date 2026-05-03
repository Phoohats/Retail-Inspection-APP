# Update Program Skill

Use this skill when an AI agent or developer changes this project or any other software project that needs controlled, traceable implementation.

This skill was adapted from `Retail-MOM-DashBroad/Update Program.md` and installed into this project on 2026-05-03.

## Core Principle

Build in layers, test before merging, and keep enough backups to roll back safely.

```text
TL1 = Module-level work and isolated checks
TL2 = Integration checks between changed modules
TL3 = Full-system/pre-merge verification
Main = stable working branch/folder/page set
```

## Three Iron Rules

1. Create a backup before every meaningful code or configuration change.
2. Do not treat Main as complete until TL3 passes.
3. Keep at least three recent backups for rollback.

For small documentation-only edits, a logged progress entry is enough. For code, Firebase rules, Cloud Functions, schema, hosting config, or app workflow changes, create a backup under `versions/` first.

## Phase Workflow

### Phase 0 - Orient and Plan

- Read `SKILL.md`, this file, `docs/PHASE_STATUS.md`, and `docs/PROGRESS_LOG.md`.
- Identify the current phase.
- Define the module or files being changed.
- Decide what TL1/TL2/TL3 tests are appropriate.

### Phase 1 - Backup

- Create a timestamped backup in `versions/`.
- Name it clearly:

```text
versions/retail-inspection_YYYYMMDD_HHMM_reason.zip
```

- Never overwrite all backups.
- Keep at least the latest three backups.

### Phase 2 - Build Module (TL1)

- Work on the smallest practical module.
- Keep changes scoped.
- Run syntax checks for changed JS/rules/config files.
- Record what changed.

### Phase 3 - Integration Test (TL2)

- Test data flow between modules.
- For this project, examples:
  - HTML page -> data layer -> localStorage/Firebase
  - inspection submit -> defect creation -> unit status update
  - storage helper -> inspection item photo schema
  - callable function -> audit log transaction

### Phase 4 - Full System Test (TL3)

- Run the project-level smoke/architecture checks.
- Serve the app locally when frontend behavior changed.
- For Firebase work, deploy to a test Firebase project before production.
- Do not call the phase complete if credentials/deploy/live validation are still missing.

### Phase 5 - Merge Back to Main

- Only merge or mark complete after TL3 passes.
- Update `docs/PHASE_STATUS.md`.
- Append a clear entry to `docs/PROGRESS_LOG.md`.

### Phase 6 - Cleanup

- Remove temporary files that are not part of the architecture.
- Keep backups under `versions/`.
- Keep test scripts, docs, and skills because they help future agents continue safely.

## Rollback Procedure

If a change breaks the app:

1. Stop editing.
2. Identify the last known-good backup in `versions/`.
3. Compare changed files.
4. Restore only the broken files, not unrelated user work.
5. Log the rollback in `docs/PROGRESS_LOG.md`.

## Required Progress Log

Every session that changes files must append to `docs/PROGRESS_LOG.md`:

```text
## YYYY-MM-DD HH:mm - Agent/Developer Name

Phase: ...
Changed:
- ...

Tested:
- ...

Remaining:
- ...

Risks/Notes:
- ...

Next recommended step:
- ...
```

## Weekly / Monthly / Yearly Learning Summary

When asked for a learning summary:

- Read `docs/learning/AI_LEARNING_LOG.md`.
- Summarize what the human and AI learned.
- Separate technical lessons, workflow lessons, and decision lessons.
- Save outputs to:
  - `docs/learning/WEEKLY_SUMMARIES.md`
  - `docs/learning/MONTHLY_SUMMARIES.md`
  - `docs/learning/YEARLY_SUMMARIES.md`

