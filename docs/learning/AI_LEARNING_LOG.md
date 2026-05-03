# AI Learning Log

Use this file for raw learning notes from working with AI.

Add notes whenever an important lesson appears. Weekly/monthly/yearly summaries should synthesize this file, not replace it.

## 2026-05-03 - Initial Lessons

Context:

- The project started as an Apps Script / Google Sheet prototype.
- The user wanted a reliable app where inspection data and photos do not disappear.
- Multiple schema revisions were reviewed before coding.

Lessons:

- Schema-first review is valuable before asking AI to generate code.
- Firebase is a better fit than Apps Script for this app because photos, defects, audit trails, roles, and offline behavior matter.
- The difference between `handoverStage` and `inspectionType` must be explicit, otherwise workflow reporting becomes confusing.
- Submit and sign-off should be trusted server-side actions, not direct client writes.
- AI output should be reviewed in layers: architecture first, schema second, implementation third.
- Progress logs are necessary because AI sessions can lose context or be handed to another model.

Reusable prompt pattern:

```text
Review this blueprint before writing code. Identify schema risks, workflow gaps, security risks, and migration risks. Do not write implementation code yet.
```

Carry forward:

- Maintain `SKILL.md`, `PHASE_STATUS.md`, and `PROGRESS_LOG.md`.
- Do not let AI skip documentation updates after file changes.
