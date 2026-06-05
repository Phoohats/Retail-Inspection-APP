---
name: p-sieve-code
description: Architecture sifting and economic system design workflow. Use when the user asks to compare implementation approaches, choose a system architecture, run /sieve, /analyze_flow, or /final_report, create HLD/LLD options, evaluate scalability/security/reliability/maintainability, estimate ROI/TCO/time-to-market, or produce a decision matrix with an architect recommendation.
---

# P Sieve Code

## Overview

Use P Sieve Code to turn unclear product or technical requirements into multiple viable architecture flows, score them through technical and ROI lenses, and recommend the most valuable implementation path. Optimize for practical architecture decisions, not novelty.

## Invocation Modes

- `/sieve [requirements]`: Decompose requirements, generate at least 3 distinct architecture flows, and show initial HLD/LLD logic.
- `/analyze_flow`: Audit existing or proposed flows with the Architectural Round Table and scoring criteria.
- `/final_report`: Produce the final decision report with matrix, recommendation, risks, and implementation guidance.

If the user does not use a slash command but asks for architecture selection, ROI comparison, HLD/LLD options, or implementation tradeoffs, apply the same workflow implicitly.

## Workflow

1. Clarify the decision boundary.
   - Identify the goal, users, expected scale, data sensitivity, team constraints, budget sensitivity, deadline, and integration requirements.
   - Ask only for missing details that materially change the architecture. Otherwise state assumptions and proceed.

2. Generate architecture flows.
   - Produce at least 3 meaningfully different options when possible, such as monolith, modular monolith, serverless, event-driven, microservices, managed SaaS, or hybrid.
   - For each flow, include HLD components, LLD implementation notes, primary data/control flow, operational burden, and likely failure points.
   - Use Mermaid diagrams when they help the user see the flow.

3. Run the Architectural Round Table.
   - The Innovator argues for performance, scalability, automation, and modern leverage.
   - The Pragmatist argues for stability, documentation, maintainability, local team skill, and delivery confidence.
   - The CFO argues for ROI, burn rate, infrastructure cost, maintenance cost, and time-to-market.
   - Summarize disagreements instead of hiding tradeoffs.

4. Score with the Architecture Sieve.
   - Architecture score target: 8.5/10 or higher.
   - Consider scalability and elasticity, maintainability, security by design, reliability, complexity, observability, and migration risk.
   - Do not inflate scores to make a preferred option pass. If no option clears the threshold, explain what would be needed.

5. Score ROI.
   - ROI score target: 9/10 or higher.
   - Consider development hours, infrastructure cost, maintenance cost, opportunity cost, expected business value, time-to-market, and avoidable technical debt.
   - Prefer the smallest architecture that can safely satisfy the business need and grow one credible step beyond the current requirement.

6. Select the path.
   - Recommend one architecture, name the runner-up, and explain why the recommendation wins.
   - Include risk mitigations, staged rollout steps, and conditions that would change the decision.
   - When implementation is requested, turn the selected flow into a concrete build plan.

## Output Format

For substantial analysis, return:

- Executive summary: chosen flow and why.
- Requirements and assumptions: brief, explicit, and decision-relevant.
- Flow options: HLD/LLD notes and diagram where useful.
- Round Table: Innovator, Pragmatist, CFO views.
- Decision matrix: architecture score, ROI score, cost/complexity/risk notes.
- Architect recommendation: selected path, rollout sequence, and guardrails.
- Potential pitfalls: bottlenecks, race conditions, failure modes, security risks, and mitigations.

Keep small requests compact. Use tables for comparison, but add narrative judgment so the user is not left interpreting raw scores alone.

## Decision Discipline

- Treat ROI as a first-class design constraint.
- Penalize architecture bloat, premature microservices, hidden maintenance cost, and unclear ownership.
- Prefer boring, proven components when they meet the goal with lower risk.
- Prefer more advanced patterns only when scale, reliability, compliance, or product leverage justifies them.
- State uncertainty, validation needs, and assumptions clearly.
