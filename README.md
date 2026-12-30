# ProofWeave

**[1,400-case operator scenario assurance and public workload evidence](v3/evidence/scenario-campaign/REPORT.md)**
## Reviewer-capacity assurance · bounded corrective scheduling

**Current implementation: [ProofWeave v3](v3/README.md)**. The v3 system models independent reviewer capacity and uncertain correction obligations. It uses a real disposable PostgreSQL-tested fenced reservation lifecycle, signed approvals, transactional outbox and exact seeded scheduling oracle. [Local evidence](v3/evidence/) · [Public workbench](https://manazafzal.com.au/experiment/).

The public free staging endpoint recomputes three signed, synthetic scenarios from PostgreSQL; no operator mutations, customer data or real actions are exposed. The current public portfolio represents ProofWeave as a standalone research system. Prior versions remain in Git history.

[Complete portfolio index: six featured systems and eight supporting studies](https://github.com/manazafzal/frontier-enterprise-ai/blob/main/PORTFOLIO.md)

## Reproduce

Follow the [v3 implementation and local test instructions](v3/README.md) and [1,400-case scenario report](v3/evidence/scenario-campaign/REPORT.md). The source release uses bounded fixtures and a seeded exact scheduling oracle; no customer deployment or external actions are claimed.
