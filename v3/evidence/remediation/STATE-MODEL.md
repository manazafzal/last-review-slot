# ProofWeave local state model and limits

Pinned baseline feb63796a3f56c76ad255110e76609cb06979136. Synthetic minute slots only, not real work or release authority.

| State/action | Required evidence | Atomic transition and projection |
|---|---|---|
| Reserve | Current case revision/hash, roster hash, calendar revision, current trusted signed approval and unique nonce, live lease, bounded verified plan | SQL reserve row lock, validate fences and unique active slots; append event + pending receipt; active capacity and approval nonce committed together |
| Executing | Active reservation, unexpired lease, matching token and fences, exact signed committed reservation receipt | SQL transition checks active revision/epoch; appends claim; no capacity released or spent |
| Done | Existing claim receipt, matching observed synthetic world/action list, through-slot after actions, live lease | Append terminal event; retain elapsed capacity as spent, release future unused cells; no real effect asserted |
| Cancelled | Active reservation, matching token/fences, valid elapsed cutoff | Same terminal transaction; consumed approval remains immutable |
| Expired | Active reservation, actual lease expiry, matching token/fences, valid cutoff | Terminal event, elapsed spent/future released; unresolved executing revision cannot be admitted again |
| Superseded | Active reservation and next immutable evidence revision, matching fences | Terminal event + case head/revision change; old evidence and receipt remain readable |
| Unknown effect | Executing event followed by cancelled/expired without verified completion | Unresolved execution condition prevents new reserve for same immutable evidence; no automatic retry or downstream dispatch |

Every mutating call either produces no event or commits event and durable pending receipt together. The coordinator only signs a committed event using a distinct auto-commit pool; an unavailable matching key leaves pending state. Red interleaving demonstrates prior lookup → concurrently committed reservation → delayed snapshot yielded STALE_CALENDAR for an identical retry; green performs a second immutable lookup on stale calendar for reserve and transition. This does not bypass signed approval or epoch requirements. Different request hashes conflict.

## Failure points

- Before commit: explicitly roll back a transaction that staged reservation and then a terminal transition; independent projection and count unchanged, no signer called. This is transaction loss simulation, not an OS SIGKILL.
- After commit before signing: defer receipt, instantiate fresh coordinator, two concurrent recovering publishers return the same stored receipt. Wrong rotated key retains pending event.
- After publication before acknowledgement: repeat the identical operation through a new coordinator; stored receipt equals original. Changed request digest conflicts.
- Expired lease and reassignment: old epoch/token cannot close replacement; unresolved synthetic executing revision cannot be automatically reserved.
- Independent signed event replay compares database active, spent, released-through-cutoff, fences, revisions, approval nonces and reservation states; after every controlled contention round, after cancellation, and after the overall lifecycle. Previous immutable source revision checked after supersession.
- SQL locks serialize the single synthetic workshop calendar. Eight measured rounds at each 1, 4, 16 concurrent client count share the same slot and version. One winner per round; others conflict/stale. Round ends with cancellation and audit. Separately measure lock wait using a 2ms hold and direct FOR UPDATE probe, no mutations. Actual mutation SQL elapsed includes lock and work (not a guessed subtraction). Throughput is mixed cycle attempts/sec including verification/cancellation/probe, not a production SLO. Small in-process local benchmark, independent clients not independent hosts, no partitioning claim. Shared host contention and small n make p95 descriptive only.
- Cold cluster created and destroyed per runner. No persistent customer data. Full backup/restore, OS-level process kill, cross-host failure, and independent key service not demonstrated by this suite.

## Reproduction

```sh
# From v3; use installed disposable PostgreSQL 17 location
npm ci --ignore-scripts --no-audit --no-fund
npm test
PG_BIN_DIR=/path/to/17/bin PG_SHARE_DIR=/path/to/17/share npm run test:postgres
# Exact pinned historical source in adjacent last-review-slot
python ../../codex-kit/reference/review-checks/scheduling-check.py ../../last-review-slot
```

The workflow is prepared for Node 22 and PG 16/17; CI has not been executed remotely. Local Node 24.24.0 and actual PostgreSQL 17.12 are recorded. Never apply the synthetic operator workflow to production.
