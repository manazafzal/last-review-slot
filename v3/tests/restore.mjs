// Signed local normal workflow, logical backup and verified restore.
// Only use via run-restore.sh on freshly created synthetic data.
import assert from 'node:assert/strict';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { statSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { Coordinator, conflictHash } from '../engine/coordinator.mjs';
import { baseCase } from '../engine/fixtures.mjs';
import { hash } from '../engine/solver.mjs';
import { signEnvelope, POLICY } from '../engine/signatures.mjs';
import { verifyHistory } from '../engine/audit.mjs';
const schema = 'portfolio_v3_proof';
const adminUrl = new URL(process.env.PROOF_ADMIN);
const operatorUrl = new URL(process.env.PROOF_OPERATOR);
const work = realpathSync(process.env.PROOF_RESTORE_WORK);
assert.ok(work.startsWith('/tmp/proof-restore.'));
for (const url of [adminUrl, operatorUrl]) {
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/proof_fixture');
  assert.equal(url.port, adminUrl.port);
}
const admin = new pg.Pool({ connectionString: adminUrl.href });
const operator = new pg.Pool({ connectionString: operatorUrl.href });
const receiptKey = generateKeyPairSync('ed25519');
const reviewerKey = generateKeyPairSync('ed25519');
const wall = Math.floor(Date.now() / 1000);
const window = { notBefore: wall - 60, notAfter: wall + 3600, revokedAt: null };
const trust = {
  reviewerKeys: new Map([['alice', {
    keyId: 'reviewer-restoration-fixture', publicKey: reviewerKey.publicKey,
    ...window, snapshotVersion: 'reviewer-restore-v1', drafts: ['a', 'b', 'c'],
  }]]),
  receiptKey: {
    keyId: 'receipt-restoration-fixture', ...receiptKey, ...window, snapshotVersion: 'receipt-restore-v1',
  },
};
const ctl = new Coordinator(operator, trust);
const c = baseCase('restore-fixture');
const tables = [
  'calendar', 'case_revisions', 'case_head', 'reservations', 'active_slots',
  'slot_epochs', 'spent_slots', 'events', 'receipt_outbox', 'consumed_approvals', 'curated',
];
async function snapshot(pool) {
  const result = {};
  for (const name of tables) {
    // Names are fixed local schema identifiers, not interpolated external input.
    result[name] = (await pool.query(`SELECT * FROM ${schema}.${name} t ORDER BY to_jsonb(t)::text`)).rows;
  }
  return result;
}
async function audit(pool) {
  const p = await snapshot(pool);
  const rows = (await pool.query(
    `SELECT e.*,o.receipt FROM ${schema}.events e JOIN ${schema}.receipt_outbox o USING(operation_id) ORDER BY sequence`,
  )).rows;
  const heads = (await pool.query(
    `SELECT h.case_id,h.revision,r.evidence_hash FROM ${schema}.case_head h JOIN ${schema}.case_revisions r USING(case_id,revision)`,
  )).rows;
  const proof = verifyHistory(rows, {
    ...p.calendar[0], active: p.active_slots, spent: p.spent_slots, epochs: p.slot_epochs,
    outbox: p.receipt_outbox, reservations: p.reservations, consumed: p.consumed_approvals, heads,
  }, trust.receiptKey.keyId, receiptKey.publicKey);
  assert.ok(proof.ok, JSON.stringify(proof));
  return proof;
}
let restored;
let restoredOperator;
try {
  assert.equal((await admin.query(`SELECT count(*)::int AS n FROM ${schema}.events`)).rows[0].n, 0);
  await admin.query(`INSERT INTO ${schema}.case_revisions(case_id,revision,evidence_hash,payload) VALUES($1,$2,$3,$4)`,
    [c.caseId, c.revision, hash(c), c]);
  await admin.query(`INSERT INTO ${schema}.case_head VALUES($1,$2)`, [c.caseId, c.revision]);
  const s = await ctl.snapshot(c.caseId);
  const approval = signEnvelope('approval', {
    scope: 'synthetic-review-authorization', caseId: c.caseId, revision: c.revision, draft: 'a',
    reviewerId: 'alice', evidenceHash: hash(c), rosterHash: hash(c.reviewers), policyVersion: POLICY,
    calendarRevision: s.calendarRevision, conflictHash: conflictHash(s), nonce: randomUUID(),
    expiresAt: s.now + 60,
  }, 'reviewer-restoration-fixture', reviewerKey.privateKey, {
    issuedAt: s.now, snapshotVersion: trust.reviewerKeys.get('alice').snapshotVersion,
  });
  const reserved = await ctl.reserve({
    operationId: randomUUID(), caseId: c.caseId, revision: c.revision, evidenceHash: hash(c),
    expectedCalendar: s.calendarRevision, leaseSeconds: 60, approvals: [approval],
  });
  assert.equal(reserved.payload.kind, 'RESERVED');
  const afterReserve = await ctl.snapshot(c.caseId);
  const terminal = await ctl.transition({
    operationId: randomUUID(), caseId: c.caseId, reservationId: reserved.payload.reservationId,
    expectedCalendar: afterReserve.calendarRevision, kind: 'CANCELLED', newCase: null, observation: null,
    leaseToken: reserved.payload.leaseToken, fences: reserved.payload.fences, throughSlot: afterReserve.elapsedThrough,
  });
  assert.equal(terminal.payload.kind, 'CANCELLED');
  const before = await snapshot(admin);
  const beforeAudit = await audit(admin);
  assert.equal(beforeAudit.events, 2);
  const file = join(work, 'backup.dump');
  const args = ['-h', '127.0.0.1', '-p', adminUrl.port, '-U', 'proof_admin'];
  const start = performance.now();
  execFileSync(join(process.env.PG_BIN_DIR, 'pg_dump'), [...args, '-d', 'proof_fixture', '-Fc', '-f', file], {
    timeout: 30_000,
  });
  await admin.query('CREATE DATABASE proof_restored');
  execFileSync(join(process.env.PG_BIN_DIR, 'pg_restore'), [...args, '-d', 'proof_restored', '--exit-on-error', file], {
    timeout: 30_000,
  });
  const recoveryMs = performance.now() - start;
  adminUrl.pathname = '/proof_restored'; operatorUrl.pathname = '/proof_restored';
  restored = new pg.Pool({ connectionString: adminUrl.href });
  restoredOperator = new pg.Pool({ connectionString: operatorUrl.href });
  const after = await snapshot(restored);
  assert.deepEqual(after, before, 'All eleven tables must restore exactly');
  assert.deepEqual(await audit(restored), beforeAudit, 'Signed history and projection must independently verify');
  const restoredScope = await new Coordinator(restoredOperator, trust).snapshot(c.caseId);
  assert.equal(restoredScope.calendarRevision, afterReserve.calendarRevision + 1);
  console.log(JSON.stringify({
    status: 'PASS', postgres: (await restored.query('SELECT version()')).rows[0].version,
    tablesCompared: tables.length, signedEventsVerified: beforeAudit.events,
    reservations: beforeAudit.reservations, activeSlots: beforeAudit.active,
    backupBytes: statSync(file).size, observedBackupRestoreMs: Math.round(recoveryMs * 1000) / 1000,
    scope: 'One disposable native PostgreSQL cluster, synthetic reserve/cancel, logical backup/restore; not hosted DR or SLA.',
  }));
} finally {
  await Promise.all([admin.end(), operator.end(), restored?.end(), restoredOperator?.end()].filter(Boolean));
}
