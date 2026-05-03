# AI Update Protocol

This file defines how every AI agent or developer should keep the project state current.

## Required Reading Order

Before making code changes, read:

1. `SKILL.md`
2. `docs/CORE_SCHEMA_V3_1.md`
3. `docs/PHASE_ROADMAP.md`
4. `docs/PHASE_STATUS.md`
5. `docs/PROGRESS_LOG.md`

## Required Update Points

Update documentation whenever:

- A file is changed.
- A test is run.
- A phase starts.
- A phase completes.
- A schema decision changes.
- A known risk is discovered.
- A workaround is added.

## Files To Update

### docs/PROGRESS_LOG.md

Append every meaningful work session.

### docs/PHASE_STATUS.md

Update checkboxes and notes when phase progress changes.

### docs/CORE_SCHEMA_V3_1.md

Update only if schema changes are intentional and approved.

If a schema change is major, create a new file:

```text
docs/CORE_SCHEMA_V3_2.md
```

and update `SKILL.md` to point to the new baseline.

## Testing Log Requirements

Always record:

- Command or manual test performed.
- Result.
- Any failure.
- Whether the failure blocks development.

Example:

```text
Tested:
- node --check src/data/firestore.js: pass
- local logic all-pass submit: pass
- browser smoke test index/inspect/dashboard: pass
```

## Risk Log Requirements

If a risk remains, write it explicitly:

```text
Risks/Notes:
- Firebase credentials are still placeholders, so production auth/rules were not live-tested.
- Cloud Functions are scaffolded but dependencies are not installed yet.
```

## Do Not Hide Partial Work

If work is incomplete, say exactly what is incomplete.

Bad:

```text
Everything done.
```

Good:

```text
Phase 3 local fallback is working. Phase 4 Cloud Function submit exists as scaffold but is not deployed or integration-tested against Firebase.
```
