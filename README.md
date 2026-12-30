# ProofWeave

**[1,400-case operator scenario assurance and public workload evidence](v3/evidence/scenario-campaign/REPORT.md)**
## Reviewer-capacity assurance · bounded corrective scheduling

**Current implementation: [ProofWeave v3](v3/README.md)**. The v3 system models independent reviewer capacity and uncertain correction obligations. It uses a real disposable PostgreSQL-tested fenced reservation lifecycle, signed approvals, transactional outbox and exact seeded scheduling oracle. [Local evidence](v3/evidence/) · [Public workbench](https://manazafzal.com.au/experiment/).

The public free staging endpoint recomputes three signed, synthetic scenarios from PostgreSQL; no operator mutations, customer data or real actions are exposed. The previous five-study adapter pipeline is retained below as historical research, not the current standalone product or an integration of five hosted products.

[Complete portfolio index: six featured systems and eight supporting studies](https://github.com/manazafzal/frontier-enterprise-ai/blob/main/PORTFOLIO.md)

<details>
<summary><strong>Historical v1 reference (retained)</strong></summary>

## Historical v1 reference (retained)

ProofWeave builds on five independent studies in a bounded decision-recovery workflow. The local pipeline invokes a pinned snapshot of the published Agent Gateway code and uses separately implemented adapters for the other four study roles; it does not integrate five hosted products. The browser workbench runs only the scheduling model. The interactive research application is available at [manazafzal.com.au/experiment/](https://manazafzal.com.au/experiment/). The repository URL retains the original working name, Last Review Slot.

This local continuation implements a single synthetic source-to-decision pipeline using a read-only snapshot of the published five-study code plus separately implemented invoice-specific adapters. It is not a claim that the previous private Codex Task 04 files were recovered. Those links remained unavailable; the original five study repositories and CV are preserved. The public portfolio now links to the independent research application. There are no customer records, model calls, network service, real invoices, payments or external actions.

### Architecture

1. **DataChronos extension:** effective/recorded time, versioned event folding, predicate/negative-read evidence, source revision binding, independent SQLite full reconstruction. Omissions and missing provenance hold the case. A same-amount change can alter approval basis.
2. **Decision Register extension:** version-bound versus amount-bound approval; typed conditional review obligations, role, owner, deadline, outstanding status and reason. A planned review is not recorded as a real approval.
3. **Agent Gateway:** subprocess adapter invokes the exact published JavaScript study for simulation-only scoped authority, validates request and output. An unavailable or invalid result blocks the case; no real action is executed.
4. **Correction Planner:** exact small one-desk reviewer scheduling, optional guaranteed early signal, deterministic ties, distinct pre/post notice branches. SQLite BEGIN IMMEDIATE binds the evidence version, calendar revision, roster revision, immutable case and operation receipt to conservative capacity reservations. Existing commitments remain fixed. A conditional plan is reserved by the union of potential slots, which is deliberately conservative. Signal planning with pre-existing reservations falls back to no hint. Lost acknowledgements can retry by operation ID. No general optimality claimed beyond the small unit-slot model.
5. **Incident Atlas extension:** independently enumerated minimal incompatible scenario sets and proper-subset witnesses; hypothetical notice/deadline alternatives are identified, not applied. These witnesses concern the empty-calendar fixture, not a claim of diagnosis of external systems.
6. **Release Gate extension:** a separate event-history scanner validates source/receipt binding, chronological ordering, actual fixture slot occupancy, authority, reviews, deadline, branch non-anticipation and result closure. Original Banking77 recorded model evaluation remains independent and unchanged. No field service floor or real reviewer data: production release is insufficient evidence.

### Run without paid APIs or hosting

Python 3.10+ and Node.js 22+ (tested Node 24.24.0, Python 3.12). No package installation, model weights, APIs or database server required.

```sh
python3 -B run.py
python3 -B research/task05_reference.py
python3 -B research/task05_replay.py
python3 -B integration/evidence_adapter.py
python3 -B -m unittest discover -s integration -p 'test_*.py' -v
python3 -B integration/pipeline.py
node --test native-source/tests/experiments.test.mjs native-source/tests/portfolio-evidence.test.mjs
```

### Verified results

- Original embedded kit: 432 finite cases, 3,456 candidate subsets, 4,320 inequality checks, 2,916 signal checks.
- New event verification: 1,296 independent optimal-admission checks, 3,888 synthetic scenario traces, 12 negative controls including rehashed semantic errors.
- Bitemporal adapter: 126 independently rebuilt comparisons, including negative reads, changed basis at equal total, moved records, missing scope and provenance.
- 18 coordinator/integration test groups passed (including actual concurrent SQLite reservations, lost acknowledgement/retry, stale roster/evidence, adapter outage, semantic receipt tamper, missing provenance and denial).
- Nine original published source test groups passed unmodified. Source hashes in `native-source/SOURCE.sha256`; snapshot files' Git blob hashes in `native-source/GIT-BLOBS.txt`.
- Eight end-to-end local presets: no hint 2/3, guaranteed early answer 3/3, manual query 2/3, missing hint 2/3, late hint 2/3, joint correction 2/3, denied B gives A/C, missing evidence stages none. See `integration/pipeline-results.json` and `integration/pipeline-summary.json`.

### Limits and release criteria

The reference model is one reviewer, up to three drafts, four unit-time slots, explicit complete worlds and synthetic reliable signal. No claim of operational staffing performance or global novelty. No hosted tenant IAM, distributed concurrency, durable external effects, general solver, independent field pilot, actual model extraction on invoices or real customer validation. Hash chains detect modification but are not independently signed receipts. A larger solver and preregistered workload from consented, de-identified operational data are necessary before any scaling or field claims. The public browser application is a static, deterministic research workbench; the transactional Python/SQLite integration remains local and is not deployed as a production service.

### Browser application
`web-experiment/` is a separate interactive client-side implementation of the finite scheduling model, not the transactional Python service. It runs the algorithm and verifies every declared branch in the browser; no personal data or external actions. `node --test web-experiment/test.mjs` runs seven tests and reproduces the Python grid counts. Served on a static HTTP origin, open `web-experiment/index.html`. The raw paired traces and integrated pipeline traces are regenerated locally by the test commands; compact summary files are preserved here to avoid duplicating multi-megabyte generated output.

</details>
