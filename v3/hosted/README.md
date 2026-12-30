## Verified free staging (2026-12-30)

ProofWeave uses the read-only proof module in a single Supabase Edge Function named `portfolio-v3`, with a curated anonymous RPC and isolated `portfolio_v3_proof` schema. The hosted module verifies Ed25519 using native Web Crypto (the hosted runtime rejected the initial Node crypto implementation; no validation was weakened). Actual hosted results: multi-review 3/3, reviewer-absent 1/3, capacity-conflict 2/3; every signed fixture recomputed to the persisted hash. Local lifecycle/real PostgreSQL tests remain the evidence for private mutations, fencing and outbox recovery. The public site does not expose operator credentials or permit real actions. Free-tier availability and latency are not enterprise SLAs.

The `portfolio-v3` folder here is the first immutable staged module snapshot; later modules can be added without changing this evidence. The browser verification module is in `ui/`.
