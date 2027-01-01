# ProofWeave

How can a team reserve limited human-review capacity for AI-assisted work without double-booking reviewers or releasing drafts that still need correction?

## From alerts to reviewer slots

A classifier can find a case that the team lacks time to review. I tested the [historical classifier replay](https://github.com/manazafzal/frontier-enterprise-ai/tree/main/studies/alert-triage) against this repository’s scheduling engine. The solver receives only case IDs and predictions. Labels are used after scheduling to score the result.

| Simulated reviewers | Flags scheduled | Flags waiting | True alerts scheduled | Missed by classifier |
|---|---:|---:|---:|---:|
| One | 150/189 | 39 | 142/180 | 1 |
| Two | 189/189 | 0 | 179/180 | 1 |

Each window contains four messages in recorded file order. Each reviewer has two early slots and two later slots. The planner reserves one possible correction for every admitted flag. There is no carry-over between windows. This stress test assumes equal priority and synthetic timing. It makes no claim about response times or actual human decisions.

[Open the scheduler](https://manazafzal.com.au/experiment/) · [Read the adapter](v3/engine/triage-capacity.mjs) · [Inspect the results](v3/triage-capacity.json)

```sh
node --test v3/tests/triage-capacity.test.mjs
node v3/engine/triage-capacity.mjs ../frontier-enterprise-ai/studies/alert-triage/replay.json
```

## Verification

**1,400 recorded scenarios** — [automated operator-style verification and public workload evidence](v3/evidence/scenario-campaign/REPORT.md). ProofWeave is one of the six featured systems in the wider portfolio; the repository is now named `proofweave`; former `last-review-slot` links resolve to this same repository.

## Reviewer-capacity assurance · bounded corrective scheduling

**Current implementation: [ProofWeave v3](v3/README.md)**. The v3 system models independent reviewer capacity and uncertain correction obligations. It uses a real disposable PostgreSQL-tested fenced reservation lifecycle, signed approvals, transactional outbox and exact seeded scheduling oracle. [Local evidence](v3/evidence/) · [Public workbench](https://manazafzal.com.au/experiment/).

The public free staging endpoint recomputes three signed, synthetic scenarios from PostgreSQL; no operator mutations, customer data or real actions are exposed. The current public portfolio represents ProofWeave as a standalone research system. Prior versions remain in Git history.

[Complete portfolio index: six featured systems and eight supporting studies](https://github.com/manazafzal/frontier-enterprise-ai/blob/main/PORTFOLIO.md)

[Enterprise Control Contract and architecture overview](https://github.com/manazafzal/frontier-enterprise-ai/tree/main/controls)

## Reproduce

Follow the [v3 implementation and local test instructions](v3/README.md) and [1,400-case scenario report](v3/evidence/scenario-campaign/REPORT.md). The source release uses bounded fixtures and a seeded exact scheduling oracle; no customer deployment or external actions are claimed.
