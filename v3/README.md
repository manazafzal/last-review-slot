# ProofWeave v3 — independently executable reviewer-capacity study

**Current research implementation:** the v3 directory is the operator coordinator, solver and PostgreSQL ledger. The earlier root `integration/coordinator.py` and its one-desk exact solver remain a historical finite model; they are not the v3 lifecycle implementation. This is synthetic reviewer planning, not real invoice processing, a compliance decision, customer approval, production service or claim that five hosted systems are integrated.

## Why the new version

Four expected-red tests against the earlier actual coordinator are recorded in `evidence/legacy-red.txt`: there was no completion/release lifecycle, revised evidence could not supersede a staged case, the local native adapter accepted a caller boolean, and a scalar SHA-256 receipt was not an authenticating signature. In v3 the database tracks immutable case revisions, a single monotonically advancing workshop calendar and append-only canonical events. Its mutable state is a projection: reservations, active reviewer/slot locks, elapsed spent slots, per-slot fencing epochs and consumed approval nonces.

## Architecture and safety boundary

- Exact bounded scheduler: up to 4 drafts, 3 reviewers, 8 integer slots and 8 explicitly declared correction worlds; skills, absences, authority, deadlines and existing commitments. Chooses largest feasible subset, then priority and deterministic ID tie-break. Prefix actions must be identical until the reveal. Mandatory initial reviews are intentionally stricter than the old optional speculative preparation problem; do not compare old 432-case counts to v3. Independent verifier checks all branches; independent obligation-assignment enumeration compared 1,000 seeded small cases. Search has node/time bounds and SQL verifies the wall-clock planning deadline and version under its calendar row lock; a timeout holds rather than attempts unsafe work.
- Approval is Ed25519, keyed to a trusted registered reviewer/key/scope, case, revision, exact evidence hash, policy, roster hash, calendar revision, conflict snapshot hash, expiry and nonce. Approval authorizes a draft for this workshop, not an external act. Consumes reviewer/key/nonce identity in the same reservation transaction; a fresh calendar requires a fresh signed approval. Direct raw booleans are denied. No caller-supplied key is trusted.
- Canonical signing domain is deliberately restricted to printable ASCII UTF-8, safe nonnegative or negative **integer** values except negative zero, booleans, null, dense arrays and plain objects. Sorted keys and exact byte round-trip distinguish malformed UTF-8, duplicate/reordered keys, whitespace, noncanonical numbers; arbitrary Unicode/floats are not accepted. Domain, exact payload byte count, key ID, issuance time and key registry version are signed. `verifyHistoricalEnvelope` distinguishes valid-at-signing historical keys from invalid-at-signing. This is not a general RFC 8785 implementation nor full PKI.
- PostgreSQL atomic admission uses a calendar row lock, immutable source hash/revision, approval/lease validity, unique active reservation, unique reviewer+slot and monotone slot epoch. Lease token is **not authentication**. An independently claimed EXECUTING event must precede synthetic DONE; stale or expired holders cannot claim/complete reassigned slots. Cancellation, expiry and supersession release only future unused capacity; past slots are retained in spent history. Synthetic DONE requires an explicitly observed world and actions matching the reserved branch, but no actual human or external work is asserted. A terminal unknown execution cannot re-run the same evidence revision automatically. Old approvals do not authorize new revisions.
- Transactional outbox: event and pending issuance row commit together. The trusted operator uses a distinct auto-commit publication pool, observes committed canonical event, atomically claims signing timestamp/key registry metadata, signs deterministic Ed25519 bytes then idempotently publishes. Concurrent publishers return identical persisted receipt. Exact operation retry returns prior receipt; another request hash for the same operation ID conflicts. Bounded recovery enumerates pending operations after lost acknowledgement/restart. Uncommitted event cannot be seen by publisher, so no signed receipt escapes a rollback. Hash chain uses canonical event hashes, independent of delayed signatures. Signing-key rotation of a still-pending event is deliberately HOLD until trusted operator resolves it; no automatic re-signing with another identity.
- SQL mutation functions are **trusted operator process only**, granted solely to a separately provisioned dedicated execution role. SQL validates canonical commitment fields, fencing state and atomic constraints but does not itself perform Ed25519. The operator verifies trusted key identities and signatures before using the restricted functions and independently verifies returned signed receipts. No public authentication or production IAM claim. The public Edge function is strictly fixed read-only curated scenarios via the anonymous key and one narrow public SELECT RPC into an isolated private schema. All tables use RLS, private schema is not exposed, no public mutation grants, no anonymous operator account. The hosted migration grants no operator runtime unless the dedicated role already exists. No paid calls/models, no arbitrary URLs, no customer data, no side effects.
- Independent event replay verifies signatures, canonical event chain, operation/nonce uniqueness, fence epochs, active/spent/terminal projection and case-head evidence. Discrete elapsed slot cutoff is trusted workshop simulation time, not a real scheduling wall clock. Approval expiry and reservation lease expiry are separate, the latter prevents post-expiry claim/DONE. Real operation reconciliation and production identity, key rotation/storage, disaster recovery, independent human review and load/SLA evaluation remain outside scope.

## Run and evidence

Node 22+ with `npm install` (exact pg dependency); Python3 for historical red tests. `npm test` executes seeded oracle, exact signed-byte/key lifecycle and bounded fixed public API tests. `PG_BIN_DIR=/path/to/postgres/bin PG_SHARE_DIR=/path/to/share npm run test:postgres` creates and destroys a local disposable PostgreSQL cluster with restricted operator and anon roles, both migrations, actual concurrency, rollback, outbox crash/recovery, fence and stage transitions. It never accesses hosted database URLs.

- `python -B tests/legacy_red.py /path/to/original/last-review-slot` should FAIL four tests (historical negative control).
- `evidence/postgres-protocol.log`: real PG 17.12 14 groups before public seed; atomic/receipt lifecycle.
- `evidence/postgres-seeded.log`: same migration plus actual curated SQL seed and anon RPC recompute, final.
- `evidence/oracle-and-signature.log`: 1,000 finite synthetic exact oracle cases, seed 329076, all matched, 602 admissions, max 89 search nodes; multi-reviewer 3/3, absent reviewer 1/3; strict canonical and historical key tests.
- `evidence/public-api.log`: fixed endpoint case list and all 3 exact result/receipt hashes, malformed/unknown/POST/origin/DB-down/corrupt evidence rejected. This is a local handler transport test, not hosted user traffic.

## Broad scenario campaign

[Campaign report and reproducible evidence](evidence/scenario-campaign/REPORT.md): 1,400 primary scenarios (1,200 unique generated constraint cases plus 200 retrospective batches derived from 800 public Wikimedia Gerrit review records, with synthetic staffing/authority). All passed the independent exact oracle after four defect/utility corrections. 1,200 extra revision controls and engine/edge parity are reported separately. This is model/workload evidence, not human participation or field outcomes.

## Free hosting staging

Only after local verification, apply `db/001_proofweave.sql` then frozen `db/002_curated_fixtures.sql` to an explicitly authorized staging project with reserved `portfolio_v3_proof` namespace (do not overwrite any existing schema). Deploy the content of `supabase/functions/proofweave-v3/` as `proofweave-v3` using the project's own `SUPABASE_URL` and `SUPABASE_ANON_KEY` environment variables. Public function can be unauthenticated because it serves only a named fixed read-only study list and bounded curated computation; no public write paths. Do not create or grant the trusted operator role on hosting until a separate authenticated/operator deployment is reviewed.

GET `/functions/v1/proofweave-v3` → list, pinned public key record. GET `?fixture=multi-review`, `reviewer-absent`, or `capacity-conflict` → actual persisted signed fixture retrieved through fixed PostgREST RPC, verified pinned key, canonical case hash, full independent plan scan, new server-side solver execution, exact result hash comparison, `VERIFIED_SERVER_COMPUTE`. Result fields: `fixture, database, match, caseHash, storedResultHash, computedResultHash, receiptHash, computeMs, storedReceipt, publicKey, serverResult, signedEvidenceHashes, scope`. The public receipt purpose is **fixture** (offline signed frozen evidence), distinct from private operator lifecycle **receipt**. It proves exact synthetic record integrity, not independently verified customer approval. Fail closed (503) on paused DB, corrupt signature/hash or mismatch; no browser-only success claim. Free hosting may pause or throttle; no production SLA.

The curated key was produced by `engine/build-curated.mjs` and only its public bytes/fingerprint are saved. Re-running that script changes the curated key and receipts; never re-run during normal deployment. Use the frozen SQL seed + pinned public key. No private key is present in source or seeds. Local operator tests generate ephemeral research keys; persistent production signing keys require managed rotation and trusted provisioning.

## Legacy migration boundary

No automatic conversion of old SQLite reservations. Reconcile all old commitments first using their history, treat unfinished and uncertain effects conservatively, register a new immutable synthetic revision with verified case and reviewer roster; issue fresh signed authorizations for the new conflict/calendar version. Neither v1 scalar hashes nor boolean flags become trusted v3 approvals. Existing historical finite oracle remains reproducible independently. This repository has never handled real customer approvals in these tests.


### Deterministic search versus request availability

The authoritative exact solver is `engine/solver.mjs`. Run `npm run solver:sync` after changing it; the hosted and Supabase deployment copies are generated byte-for-byte. `npm test` first checks this parity and fails on drift. The Lab staging solver has a separate release lifecycle. Its vendored source must match the pinned reviewed release by SHA-256, and signed curated fixtures must be replayed before updating the pin. Do not hand-edit the vendored copy.

Completed decisions are deterministic for the same input, traversal and search-node budget. A verified capacity/authority HOLD has a complete plan and is distinct from `COMPUTE_WITHHELD` with `SEARCH_BUDGET` (node limit) or `TIME_BUDGET` (wall deadline). Neither withheld result admits any draft or supplies a reservation plan. The 2 s local limit (750 ms curated endpoint) remains a cooperative availability safeguard, not an assertion that a slower machine found an infeasible schedule. Wall exhaustion during explanations also withholds; deterministic explanation-node exhaustion retains a verified plan with an explicit unknown explanation. Hosted recomputation continues to return HTTP 503 when no plan exists. The database deadline independently prevents late commits.

### Opt-in bounded correction tail capacity

The local trusted intake helper `engine/tail-capacity.mjs` can compile an explicit joint upper-bound correction world before immutable case registration and approval. It uses the existing exact branch verifier and fenced reservation union rather than a probabilistic heuristic. Missing or unsupported bounds withhold computation, and existing signed public fixtures remain unchanged. See [the control contract, eight named tests and evidence](evidence/control-uplift/TAIL-CAPACITY.md).

### Local logical recovery drill

With local PostgreSQL binaries and their share directory configured using
PG_BIN_DIR and PG_SHARE_DIR, run:

    npm ci
    bash tests/run-restore.sh

The test creates a fresh disposable loopback PostgreSQL cluster. It signs a
synthetic reservation and cancellation through the normal Coordinator,
compares all eleven tables before and after a pg_dump/pg_restore into a new
database, re-verifies every signed event against the retained ephemeral
public key and reconstructs the projection, and reads the restored state
through the normal operator Coordinator. The backup and temporary databases
are destroyed afterwards. No hosted service, real reviewer, customer
data, production key, or actual external action is involved.

The measured sample is recorded in evidence/restore-drill.json. Backup size
and timing vary by runtime. This verifies logical recovery of a synthetic
workflow within one disposable cluster, not cross-host failover, hosted
backup scheduling, capacity under load or a recovery SLA.
