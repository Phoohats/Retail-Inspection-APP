# Weekly AI Learning Summaries

## 2026-05-03 - Weekly AI Learning Summary

Period:

- Start: 2026-05-03
- End: 2026-05-03

What We Worked On:

- Reviewed the inspection app concept and current Apps Script prototype.
- Compared Firebase vs Apps Script.
- Iterated schema blueprints from v1.0 to v3.1.
- Started implementing Core v3.1 in the local project folder.
- Created handoff docs and progress tracking rules.

What The User Learned:

- Firebase should be the core database/backend for this app, while Apps Script/Sheets are better as export or prototype tools.
- Reliable inspection workflows need draft/autosave, permanent photo storage, defects, audit logs, role control, and sign-off locking.
- Asking AI to design schema before coding reduces expensive rework.

What The AI Helped Clarify:

- Why `units` should replace `rooms` as the core concept.
- Why `handoverStage` and `inspectionType` are different dimensions.
- Why submit/sign-off should be Cloud Functions.
- Why `storagePath` should be source of truth for photos.

Engineering / Product Lessons:

- Checklist items can be embedded in inspection docs for MVP to reduce autosave writes.
- Failed items should be duplicated into `defects` for reporting and punch-list tracking.
- Signed inspections should become immutable legal records.
- Hard delete is risky for handover evidence.

Workflow Lessons:

- AI collaboration works better when every phase has exit criteria.
- A project-level `SKILL.md` helps future AI agents avoid repeating old mistakes.
- Progress logs are essential for continuity.

Mistakes, Rework, or Risks:

- The original prototype text encoding made targeted HTML patching difficult.
- Some existing pages still use old variable names like `allRooms`.
- Firebase live validation is still pending.

Useful Prompts / Patterns:

- "Review this schema before writing code."
- "Return risks and missing business requirements first."
- "Do not write code until the architecture is confirmed."

Decisions To Carry Forward:

- Core Schema v3.1 is the current baseline.
- MVP should focus on Phase 1-4 before dashboard/PDF.
- Every AI/dev session must update progress logs.

Next Period Focus:

- Add Firebase credentials.
- Configure Auth/custom claims.
- Deploy/test rules and Cloud Functions.
- Migrate dashboard naming to `units`.
