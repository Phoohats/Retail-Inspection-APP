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

## 2026-05-17 - Signature Export and Save/Submit Lessons

Context:

- The inspection app had several signature shapes over time: current nested `inspection.sign.*`, older top-level signature fields, and witness arrays.
- Print/PDF and Excel needed to show the same signatures.
- Save Draft could time out on Firestore ACK and then retry another cloud write, leaving the UI stuck or reporting failure.
- Browser automation showed a difference between Web Share and download fallback behavior.

Lessons:

- Centralize schema compatibility readers. For signatures, `src/print/signatureAdapter.js` is now the source for staff, owner, witness, and legacy fallback extraction.
- Export paths should share the same signature resolver. If PDF and Excel each parse inspection signatures independently, they will drift again.
- Draft recovery should use a true local fallback after cloud timeout. Retrying another Firebase write after a timeout can reproduce the same stall.
- Headless Chrome can auto-cancel `navigator.share()` even when `navigator.canShare({ files })` returns true. Test PDF generation separately from Web Share UI behavior.
- PDF image/signature rendering from Firebase Storage depends on Storage CORS for the current origin. Local test ports not listed in `storage.cors.json` can produce fetch failures even when live Hosting works.

Carry forward:

- When changing signature schema, update `signatureAdapter.js` and its runtime/static tests first.
- When testing PDF, record both: blob generation success and delivery path (`shared`, `downloaded`, `opened`, or `cancelled`).
- Keep local test origins aligned with `storage.cors.json`, or use the live Hosting origin for image/signature PDF validation.
