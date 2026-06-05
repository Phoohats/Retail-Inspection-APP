---
title: "Agent Coordination Workflow"
type: workflow
project: Retail-Inspection-APP
updated: 2026-06-01
status: active
---

# Agent Coordination Workflow

This is the local project workflow for keeping Codex, Claude Code, Gemini CLI, PT Brain, and Graphify aligned.

## Purpose

Prevent agents from working from different assumptions. One current brief, one durable brain, one final gate.

## Operating Loop

```text
1. Codex reads repo + PT Brain + graphify checkpoint
2. Codex updates docs/agent-brief-current.md
3. Codex assigns implementation to Claude Code
4. Claude edits minimal scope + tests
5. Codex assigns verify-only review to Gemini CLI
6. Codex reviews diff + test logs directly
7. Codex reports via chat or P-report
8. Durable lesson goes to PT Brain
```

## Files Of Record

- Current working brief: `docs/agent-brief-current.md`
- Durable project memory: `C:\My Vault\PT Brain\01-Projects\Retail-Inspection-APP\Retail-Inspection-APP Master Note.md`
- Durable multi-agent workflow: `C:\My Vault\PT Brain\08-Personal-Playbooks\Codex Claude Gemini Shared-Brain Coordination Playbook.md`
- Graphify repo map: `graphify-out/GRAPH_REPORT.md`
- Visual report artifacts: `docs/p-report-*.html` (ephemeral; gitignored and hosting-ignored)

## Claude Code Assignment Template

```text
You are the Senior engineer for Retail-Inspection-APP.
Read README.md, CLAUDE.md, and docs/agent-brief-current.md first.
Implement only the requested fix.
Do not refactor unrelated files.
Do not commit or deploy unless explicitly asked.
Run the required tests and report exit codes.
Return files changed, root cause, and remaining risk.
```

## Gemini CLI Verification Template

```text
Act as Junior QA for Retail-Inspection-APP.
VERIFY ONLY; do not edit, commit, or deploy.
Read README.md, CLAUDE.md, and docs/agent-brief-current.md first.
Inspect git diff for the changed files.
Confirm exact assertions requested by Codex.
Run or review required tests and report exit codes.
Flag hallucination risk and anything not actually verified on a real device.
```

## Codex Gate Checklist

- Check `git status --short` before and after.
- Read `git diff` for changed files.
- Verify tests with direct exit codes, not piped output.
- Catch false claims from agents, especially "working tree clean" or "mobile verified" without evidence.
- Use P-report when the user needs a readable browser artifact.
- Ingest only durable lessons into PT Brain, not every temporary report.

## Graphify Usage

Use Graphify for architecture/relationship orientation, not as a replacement for reading the exact diff.

Preferred commands:

```powershell
graphify query "<question>" --budget 1200
graphify explain "<node>"
graphify path "<node A>" "<node B>"
```

Run a full `graphify . --update` only when a feature or architecture change is large enough to change the graph materially.
