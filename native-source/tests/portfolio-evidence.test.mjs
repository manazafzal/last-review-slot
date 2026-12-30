// Recompute the numbers quoted on the portfolio from individual recorded labels.
// Keep the original sample and the recovery repeat separate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function load(path) {
  const file = new URL('../evidence/' + path, import.meta.url);
  return JSON.parse(readFileSync(file, 'utf8')).cases;
}
const first = load('phase4/model-benchmark/results.json');
const repeat = load('fresh-release-gate-repeat/repeat-results.json');

function tally(rows, arm) {
  let correct = 0,
    caught = 0,
    invalid = 0,
    falseAlarms = 0;
  for (const row of rows) {
    const label = row[arm].label;
    assert.ok(['A', 'B'].includes(row.expected), row.id);
    assert.ok(['A', 'B', null].includes(label), row.id);
    assert.equal(row[arm].correct, label === row.expected, row.id);
    if (label === row.expected) correct++;
    if (label === null) invalid++;
    if (label === 'A' && row.expected === 'A') caught++;
    if (label === 'A' && row.expected === 'B') falseAlarms++;
  }
  return { correct, caught, invalid, falseAlarms };
}

test('Portfolio benchmark samples have distinct case IDs and known denominators', () => {
  assert.equal(first.length, 120);
  assert.equal(repeat.length, 240);
  const ids = [...first, ...repeat].map((row) => row.id);
  assert.ok(ids.every((id) => typeof id === 'string' && id.length > 0));
  assert.equal(new Set(ids).size, ids.length);
  for (const rows of [first, repeat]) {
    assert.equal(rows.filter((row) => row.expected === 'A').length, rows.length / 2);
  }
});

test('Original 120 cases include invalid answers in accuracy and missed alerts', () => {
  assert.deepEqual(tally(first, 'baseline'), {
    correct: 55,
    caught: 55,
    invalid: 17,
    falseAlarms: 48,
  });
  assert.deepEqual(tally(first, 'candidate'), {
    correct: 70,
    caught: 20,
    invalid: 0,
    falseAlarms: 10,
  });
});

test('Recovery repeat uses the 240 recorded cases and preserves the comparator failure', () => {
  assert.deepEqual(tally(repeat, 'baseline'), {
    correct: 111,
    caught: 111,
    invalid: 22,
    falseAlarms: 107,
  });
  assert.deepEqual(tally(repeat, 'candidate'), {
    correct: 155,
    caught: 42,
    invalid: 0,
    falseAlarms: 7,
  });
});
