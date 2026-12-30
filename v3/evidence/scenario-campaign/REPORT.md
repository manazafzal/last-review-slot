# ProofWeave broad scenario campaign

**Scope:** local deterministic test campaign for a bounded reviewer-capacity model. Synthetic workloads and public code-review metadata are distinct. No actual human participant, external operation, field staffing schedule, production uptime, customer data or operational effect was measured.

## What ran

| Test family | Cases | Final result |
| --- | ---: | ---: |
| Synthetic human-style scheduler scenario families | 1,200 | 1,200 correct |
| Retrospective Wikimedia Gerrit workload batches | 200 | 200 correct |
| Additional synthetic revision/withdrawal/cancellation controls | 1,200 | 1,200 correct |
| Existing and new named Node test groups | 29 | 29 passed |
| Native PostgreSQL lifecycle suite + contention probe | actual database | passed |
| Actual Chromium browser workflows | 1440×900, 390×844 | passed |

The 1,400 primary cases are not a claim of 1,400 hands-on human sessions. There were 1,200 distinct generated constraint shapes, and 200 non-overlapping batches of four public review records (199 normalized shapes after discretization). Separately, every synthetic input underwent an independently checked perturbation; these are controls, not added to the advertised primary count. The same two exact solvers (engine and separately packaged edge copy) matched on every primary case. All outcomes were checked using a separate review-assignment enumerator and maximum bipartite matching for correction cells, plus an independently coded plan scan.

12 synthetic families: urgent finance backlog, sick specialist, pending approval, pre-existing commitments, single-reviewer contention, legal handoff, double correction, correlated rework, late information, priority triage, staggered shifts, revised workload. The seeded generator rejects duplicate normalized constraint inputs. `cases.jsonl.gz` records all inputs, expected/actual admissions, branches, held drafts, reservation union, revision-control inputs, and outcomes. A HOLD matching the oracle is correct behavior, not an approval failure.

## Real data methodology

The frozen snapshot `gerrit-review-workload.json` contains 800 unique real MediaWiki core changes, collected from [Wikimedia Gerrit](https://www.mediawiki.org/wiki/Gerrit) via its documented [changes API](https://gerrit-review.googlesource.com/Documentation/rest-api-changes.html). Eight public read-only pages sampled merged and abandoned changes with update-date filters for 2023 and 2024; some changes were created earlier (first record created in 2012). This is a historical convenience sample, not representative or prospective. Query URLs, hashes, record count and retrieval timestamp are preserved in the manifest. Only public change IDs, status, creation/update/submission times, revision timestamps/count and numeric change/comment counts were retained; no names, content, source changes, credentials or comment text.

Before evaluating candidate output, the deterministic adapter sorted by creation date and grouped four unique changes per case. These groups are hypothetical queued workloads, not actual concurrent reviewers, staffing or project SLA. Log2-compressed elapsed time proxies a review deadline; actual patchset count minus one proxies up to two corrective units; 207 source records exceeded that cap. Patchsets can include rebases and self-edits, so the proxy is not an actual human correction count. Change size and discussion volume choose synthetic skills. Staffing profiles, authority, initial commitments, hypothetical worlds, priorities and reveal times are assumptions. An abandoned change can represent a simulated HOLD only; this does not establish historical denied approval. Full source and transformed inputs, observed/expected outputs, and provenance hashes are in `gerrit-cases.jsonl.gz`.

First run: 193/200 exact oracle matches. Seven candidate executions safely returned SEARCH_BUDGET, yielding HOLD even though the independent oracle proved three drafts feasible. Original report, per-case evidence and original rejection reasons are retained. The revised four-draft search checks necessary total and skill-specific correction-capacity bounds before branching, without increasing the search/time budget. Final run: 200/200 and all three historical signed fixture result hashes unchanged. The three-draft trace is deliberately preserved for existing evidence compatibility.

## Other red/green repairs

- A damaged/incomplete exported plan crashed the verifier rather than returning a controlled invalid-plan result. Now noncanonical and malformed plans fail with an explicit structural outcome, before sorting events.
- An unreadable registry from the database caused the read-only HTTP handler to reject unexpectedly. Registry membership is checked explicitly; malformed responses now return controlled HTTP 503/withheld.
- Canonical encoding did not consistently enforce dense arrays with no extra own properties. The corrected check rejects malformed arrays in both engine and edge packaging.

See `red.log`, `green.log`, `gerrit-red-*`, `unit-regression.log`, and `native-postgres.log`. Native PostgreSQL 17.12 regression includes rollback, signed outbox recovery, concurrent admissions, stale worker fencing, cancellation, supersession, and read-only three-fixture SQL/RPC. It is actual disposable local database execution, not hosted staging verification. Desktop/mobile Chromium rechecks stale selected-case responses, a correct case, a mismatched case, and a simulated outage through the browser; no page errors. Recorded stack traces have only the local workspace prefix shortened.

## Reproduce locally

From `v3/` with Node 22+:

```sh
npm ci --ignore-scripts
npm test
PROOFWEAVE_CAMPAIGN_OUTPUT=/tmp/proofweave-scenarios npm run test:campaign
PG_BIN_DIR=/path/to/postgres/bin PG_SHARE_DIR=/path/to/postgres/share npm run test:postgres
```

The campaign uses the frozen numeric source snapshot and generates local evidence files (timings and checksums will vary); it uses no network. The separate `tests/fetch-gerrit-workload.py` documents the original public collection and can obtain a **new** snapshot; never run it to claim reproducing the original snapshot hash. The older red artifacts are preserved. Counts do not establish actual user acceptance, full generality beyond four drafts/three reviewers/eight calendar slots/eight worlds, or enterprise production readiness.
