# Retail Inspection APP - Agent Entry Point

This project uses a shared-brain workflow across Codex, Claude Code, Gemini CLI, PT Brain, and Graphify.

## Required Reading

Before editing or reviewing, read:

1. `README.md`
2. `CLAUDE.md`
3. `GEMINI.md` when assigning or reviewing Gemini work
4. `docs/agent-brief-current.md`
5. `docs/agent-coordination-workflow.md`
6. `C:\My Vault\PT Brain\01-Projects\Retail-Inspection-APP\Retail-Inspection-APP Master Note.md`

## Role Split

- Codex = reviewer / PM gatekeeper.
- Claude Code = senior implementer.
- Gemini CLI = junior QA / second reviewer.

Codex owns final verification: read the diff, check `git status --short`, run tests, and report what is actually verified.

## Graphify

Use Graphify for architecture orientation when file relationships matter:

```powershell
graphify query "<topic>" --budget 1200
```

Do not use Graphify as a substitute for reading exact changed lines.

## Current Brief

`docs/agent-brief-current.md` is the live handoff. Update it when the active task or risk picture changes.
