# Tail correction capacity control

**Implemented for trusted, local synthetic operator intake.** The declared-world-only legacy contract and public signed curated fixtures remain unchanged.

## Decision contract

The operator calls `prepareTailCase(case, {version:'joint-correction-upper-bound-v1', maxCorrections:{draftId:0..2}})` before storing the immutable case and collecting signed approvals. Every draft requires an explicit finite upper bound, not a point estimate or model-confidence score. The adapter adds the joint maximum-demand correction world unless an existing world already exactly covers it. The solver retains every declared world and tests non-anticipatory schedules against the new world. A lower-demand realization has no larger scheduling resource requirement when it shares the same roster, deadlines and skills; it is **not** an automatic completion authorization. The existing DONE workflow accepts only a verified frozen branch observation; undeclared observations need new evidence.

- **Allowed:** preview an admitted subset only if the exact solver and independent branch verifier confirm sufficient union capacity for all obligations, including the joint maximum. The trusted coordinator can then reserve the immutable compiled case with fresh verified approval and current calendar/roster, unexpired lease and per-slot fences.
- **Forbidden:** approval or reservation based on an uncertain, fractional, negative, unsupported, conflicting or undeclared bound; silently discard a scenario to fit a solver budget; treat slow computation as a genuine capacity HOLD. Unknown and unsupported input returns `COMPUTE_WITHHELD`, no compiled case or plan. Genuine insufficient capacity returns verified HOLD or PARTIAL with no reservation for rejected drafts.
- **Evidence:** exact immutable case hash binds the actual correction worlds and their obligations. Reviewer Ed25519 approval is tied to case/evidence and conflicts; committed event receipt binds the branches, holds, fences and lease. The intake preview policy hash is a reproducibility aid, not itself a signed policy artifact. The existing durable coordinator consumes approvals, locks each union slot, records a transactional outbox, and only signs committed events.
- **Bounds:** 1–4 drafts, 1–3 reviewers, 2–8 slots, at most 8 worlds, 0–2 correction tasks per draft; maxima apply jointly. Node budget 1,250,000 and 2-second cooperative wall deadline are distinct fail-closed outcomes. No probability, p95 or full tail-risk coverage claimed.

## Eight named controls

| Case | Expected and observed |
|---|---|
| tail-01 | Two additional correction slots appear in the exact union, with case hash changed. |
| tail-02 | Previously feasible clear scenario becomes verified HOLD under scarce correction capacity. |
| tail-03 | Separate one-at-a-time worlds admitted two drafts; the bounded joint world permits only the higher-priority draft. |
| tail-04 | Missing bound and explicit null withhold; no plan or compiled case. |
| tail-05 | Unsupported, malformed or contradictory bounds are rejected. |
| tail-06 | Eight-world cap never drops existing worlds; an already-present exact joint bound may be reused. |
| tail-07 | Node exhaustion and wall timeout are distinctly reported without admission. |
| tail-08 | Real disposable PostgreSQL: uncompiled approval rejected, fresh signed compiled-case approval admits two tail correction slots with fences; cancellation releases all unspent capacity; event-chain audit remains valid. |

[Recorded local evidence](tail-capacity-evidence.json) identifies the source/input hashes, test outcomes and actual database evidence; named input cases are frozen in the test sources. Reproduce using `npm test` and `npm run test:postgres` under `v3/`; the latter requires disposable PostgreSQL tooling and never connects to hosted data.

**Residual risk:** upper bounds are supplied by a trusted operator, not learned or independently validated forecasts. Joint maxima can be too conservative and reduce useful throughput. A missing higher-correction, absent reviewer, or new deadline beyond the declared bound requires fresh evidence; no automatic reserve/retry for real external effects. The policy digest is not an independent signed regulatory assurance. The preparation API is opt-in for new synthetic cases; legacy direct callers keep declared-world scope, which must not be advertised as tail assurance. The public host still serves only the frozen curated cases; the new control is exercised locally and not a live hosted operation.
