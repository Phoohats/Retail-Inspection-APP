# AI Learning Summary Skill

Use this skill when asked to summarize what the user and AI learned from using AI over a week, month, quarter, or year.

This skill is intentionally portable. Any AI agent can follow it.

## Purpose

Create a reflective learning summary from project progress, user decisions, AI assistance, mistakes, improvements, and emerging working patterns.

This is not only a task report. It should capture:

- what the user learned
- what the AI helped clarify
- what engineering/product decisions improved
- what mistakes or rework happened
- what process should change next
- what reusable knowledge should be carried forward

## Required Input Sources

Read these first if available:

```text
docs/PROGRESS_LOG.md
docs/PHASE_STATUS.md
docs/CORE_SCHEMA_V3_1.md
docs/learning/AI_LEARNING_LOG.md
docs/learning/WEEKLY_SUMMARIES.md
docs/learning/MONTHLY_SUMMARIES.md
docs/learning/YEARLY_SUMMARIES.md
```

If this is used outside this project, read the equivalent progress logs, decisions, chat notes, commits, or project docs.

## Summary Cadences

### Weekly

Focus:

- what happened this week
- what was learned through hands-on work
- what blockers appeared
- what changed in how user and AI collaborate
- what should happen next week

Output to:

```text
docs/learning/WEEKLY_SUMMARIES.md
```

### Monthly

Focus:

- larger patterns
- repeated mistakes
- architecture/product decisions
- how requirements evolved
- what capabilities improved
- what should be standardized

Output to:

```text
docs/learning/MONTHLY_SUMMARIES.md
```

### Yearly

Focus:

- major transformation
- highest-value AI workflows
- durable lessons
- decision-making improvements
- skill growth
- strategic direction for next year

Output to:

```text
docs/learning/YEARLY_SUMMARIES.md
```

## Required Summary Format

Use this structure:

```text
## YYYY-MM-DD - [Weekly|Monthly|Yearly] AI Learning Summary

Period:
- Start:
- End:

What We Worked On:
- ...

What The User Learned:
- ...

What The AI Helped Clarify:
- ...

Engineering / Product Lessons:
- ...

Workflow Lessons:
- ...

Mistakes, Rework, or Risks:
- ...

Useful Prompts / Patterns:
- ...

Decisions To Carry Forward:
- ...

Next Period Focus:
- ...
```

## Required Tone

Write clearly and honestly. Be practical, not fluffy. Preserve both technical learning and human workflow learning.

Good:

```text
- We learned that schema design should be reviewed before asking AI to write code, because wrong Firestore structure is expensive to unwind.
```

Bad:

```text
- AI made everything faster.
```

## Update Rules

After generating a learning summary:

1. Append it to the correct cadence file.
2. Add or update raw notes in `docs/learning/AI_LEARNING_LOG.md` if new lessons were discovered.
3. Add a short entry to `docs/PROGRESS_LOG.md` saying the learning summary was created.

## Suggested Trigger Prompts

Weekly:

```text
Use the AI Learning Summary Skill and create this week's summary.
```

Monthly:

```text
Use the AI Learning Summary Skill and summarize this month: what I learned, what AI helped with, mistakes, and next focus.
```

Yearly:

```text
Use the AI Learning Summary Skill and create a yearly reflection from all logs and summaries.
```

## Do Not

- Do not invent achievements that are not in logs.
- Do not hide failures or rework.
- Do not summarize only code. Include collaboration and decision lessons.
- Do not overwrite previous summaries; append new entries.
