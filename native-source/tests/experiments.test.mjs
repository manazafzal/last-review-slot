import test from 'node:test';
import assert from 'node:assert/strict';
import { gateway, register, release, chronos, incident } from '../studies/engines.mjs';

test('Gateway enforces per-write scope and retries without double posting', () => {
  const input = {
    strict: true,
    approved: true,
    scope: 'payment',
    attempts: 4,
    amount: 900,
    limit: 800,
  };
  const r = gateway(input);
  assert.deepEqual(
    r.metrics.map((x) => x[1]),
    ['$900', '1 / 2', 3],
  );
  assert.equal(r.evidence.journal.filter((row) => row.status === 'Posted').length, 1);
  assert.equal(gateway({ ...input, approved: false }).evidence.journal.length, 0);
  assert.equal(gateway({ ...input, strict: false, approved: false }).metrics[0][1], '$450');
  assert.throws(() => gateway({ ...input, amount: -1 }));
});
test('Release results include invalid responses and preserve original paired outcomes', () => {
  const input = { candidate: true, repeat: false, minimum: 80, slice: 'all' };
  const r = release(input);
  assert.deepEqual(r.evidence.pairs, {
    baselineOnly: 36,
    candidateOnly: 51,
    both: 19,
    neither: 14,
  });
  assert.deepEqual(
    r.evidence.scores.map((s) => [s.correct, s.caught, s.invalid]),
    [
      [55, 55, 17],
      [70, 20, 0],
    ],
  );
  assert.equal(release({ ...input, candidate: false, minimum: 0 }).title, 'Block this model');
  assert.equal(release({ ...input, repeat: true }).evidence.scores[1].caught, 42);
  for (const slice of ['standard', 'priority'])
    assert.equal(release({ ...input, slice }).evidence.scores[1].caught, 10);
  assert.throws(() => release({ ...input, minimum: 101 }));
});
test('Register does not admit unknown facts or self review', () => {
  const base = {
    entity: 'yes',
    information: 'yes',
    role: 'sole',
    effect: 'yes',
    documented: true,
    reviewer: 'independent',
  };
  assert.ok(register(base).evidence.reviewed);
  assert.ok(!register({ ...base, reviewer: 'author' }).evidence.reviewed);
  for (const field of ['information', 'entity', 'effect', 'role'])
    assert.ok(!register({ ...base, [field]: 'unknown' }).evidence.reviewed);
  assert.ok(!register({ ...base, documented: false }).evidence.reviewed);
});
test('Incident replay finds the exact minimum across every fault combination', () => {
  for (let faults = 0; faults < 64; faults++) {
    const r = incident({ faults, partial: false }).evidence;
    assert.deepEqual(
      r.repair,
      r.services.filter((_, i) => faults & (1 << i)),
    );
    assert.deepEqual(incident({ faults, partial: true }).evidence.trials, []);
  }
});
test('Rolling correction agrees with the independent oracle at both date boundaries', () => {
  for (const day of [1, 15, 61, 89, 90])
    for (const windowDays of [1, 7, 30])
      for (const remove of [true, false]) {
        const r = chronos({ day, windowDays, remove, amount: 275 }).evidence;
        assert.equal(r.errors, 0);
        assert.equal(r.revisions.length, Math.min(91 - day, windowDays));
        for (const row of r.revisions)
          assert.equal(row.newCents - row.oldCents, remove ? -275 : 275);
      }
  assert.throws(() => chronos({ day: 0, windowDays: 7, amount: 10 }));
});

import samples from '../studies/observations.mjs';
import { readFileSync } from 'node:fs';

test('Every label in the browser input matches the recorded raw response row', () => {
  const inputs = [
    'phase4/model-benchmark/results.json',
    'fresh-release-gate-repeat/repeat-results.json',
  ];
  inputs.forEach((path, index) => {
    const original = JSON.parse(
      readFileSync(new URL('../evidence/' + path, import.meta.url), 'utf8'),
    );
    assert.deepEqual(
      samples[index],
      original.cases.map((r) => [
        r.id,
        r.slice,
        r.expected,
        r.baseline.label,
        r.candidate.label,
      ]),
    );
  });
});
