import samples from './observations.mjs';

function integer(n, lo, hi) {
  if (!Number.isSafeInteger(n) || n < lo || n > hi)
    throw RangeError('Parameter outside the supported range');
}
function decision(title, metrics, detail, evidence) {
  return { title, metrics, detail, evidence };
}

// A local policy exercise. No account, network, or external action is involved.
export function gateway({ strict, amount, limit, approved, scope = 'both', attempts = 2 }) {
  integer(amount, 1, 10000);
  integer(limit, 0, 10000);
  integer(attempts, 1, 5);
  const events = [
    { task: 'Read invoice', write: false },
    { task: 'Record payment', write: true, value: amount },
    { task: 'Update balance', write: true, value: Math.ceil(amount / 2) },
  ];
  const history = events.map((item, i) => {
    const covered = approved && (scope === 'both' || (scope === 'payment' && i === 1));
    const checks = [
      ['Read access', !item.write],
      ['Below delegated limit', !strict && item.value <= limit],
      ['Independent approval', covered],
    ];
    const allow = checks.find((x) => x[1]);
    return {
      ...item,
      outcome: allow ? 'Allow' : 'Hold',
      reason: allow?.[0] || 'Needs independent approval',
    };
  });
  const holds = history.filter((x) => x.outcome === 'Hold');
  // Commit a synthetic action once for each admitted task, even after retries.
  const posted = new Map(),
    journal = [];
  for (let pass = 1; pass <= attempts; pass++)
    for (const item of history) {
      if (!item.write || item.outcome === 'Hold') continue;
      const duplicate = posted.has(item.task);
      if (!duplicate) posted.set(item.task, item.value);
      journal.push({
        pass,
        task: item.task,
        amount: item.value,
        status: duplicate ? 'Already posted' : 'Posted',
      });
    }
  const total = [...posted.values()].reduce((a, b) => a + b, 0);
  return decision(
    holds.length ? 'Hold ' + holds.length + ' of 3 actions' : 'Allow all 3 actions',
    [
      ['Permitted write value', '$' + total],
      ['Writes on hold', holds.length + ' / 2'],
      ['Duplicate writes skipped', journal.length - posted.size],
    ],
    history.map((x) => x.task + ' — ' + x.reason.toLowerCase()).join('. ') + '.',
    { history, journal, scope: 'Synthetic policy simulation. No transactions executed.' },
  );
}

// Recompute all metrics from individual predictions. Never drop a format failure.
export function release({ candidate, repeat, slice, minimum }) {
  integer(minimum, 0, 100);
  const rows = samples[+repeat].filter((r) => slice === 'all' || r[1] === slice);
  if (!rows.length) throw RangeError('Unknown slice');
  const scores = [3, 4].map((index) => {
    let correct = 0,
      invalid = 0,
      positive = 0,
      caught = 0,
      falseAlarms = 0;
    const failures = [];
    for (const r of rows) {
      const label = r[index],
        expected = r[2];
      if (expected === 'A') positive++;
      if (label === null) invalid++;
      if (label === expected) correct++;
      else failures.push(r[0]);
      if (label === 'A' && expected === 'A') caught++;
      if (label === 'A' && expected === 'B') falseAlarms++;
    }
    const z = 1.959964,
      p = caught / positive;
    const spread =
      z * Math.sqrt((p * (1 - p)) / positive + (z * z) / (4 * positive * positive));
    const interval = [-1, 1].map(
      (s) => (p + (z * z) / (2 * positive) + s * spread) / (1 + (z * z) / positive),
    );
    const reasons = [];
    if (100 * p < minimum) reasons.push('recall below ' + minimum + '%');
    if (invalid) reasons.push(invalid + ' invalid outputs');
    if (new Set(rows.map((r) => r[index]).filter(Boolean)).size < 2)
      reasons.push('only one valid label');
    return { correct, positive, caught, falseAlarms, invalid, interval, reasons, failures };
  });
  const s = scores[+candidate],
    ci = s.interval.map((x) => Math.round(x * 100) + '%').join('–');
  const pairs = { baselineOnly: 0, candidateOnly: 0, both: 0, neither: 0 };
  for (const [, , expected, a, b] of rows) {
    pairs[
      a === expected
        ? b === expected
          ? 'both'
          : 'baselineOnly'
        : b === expected
          ? 'candidateOnly'
          : 'neither'
    ]++;
  }
  const delta = pairs.candidateOnly - pairs.baselineOnly;
  return decision(
    s.reasons.length ? 'Block this model' : 'Pass these checks only',
    [
      ['Correct', s.correct + ' / ' + rows.length],
      ['Alerts caught', s.caught + ' / ' + s.positive],
      ['95% recall interval', ci],
      ['False alarms', s.falseAlarms],
    ],
    (s.reasons.length ? 'Blocked for ' + s.reasons.join(' and ') + '. ' : '') +
      'Qwen gets ' +
      Math.abs(delta) +
      (delta < 0 ? ' fewer' : ' more') +
      ' correct than SmolLM2 here. Wilson intervals describe this sample. No release is authorised.',
    {
      scores,
      pairs,
      scope:
        'Recorded predictions. Interactive thresholds differ from the original release rubric.',
    },
  );
}

// Three-valued logic over a fictional workflow. A documented human signature
// alone is insufficient to resolve the level of software involvement.
export function register({
  documented,
  entity,
  information,
  effect,
  role,
  reviewer = 'pending',
}) {
  const facts = {
    'Entity coverage': entity,
    'Personal information': information,
    'Significant effect': effect,
    'Software contribution': documented ? role : 'unknown',
  };
  const entries = Object.entries(facts);
  const missing = entries.filter(([, v]) => v === 'unknown').map(([k]) => k);
  const exceptions = entries.filter(([, v]) => v === 'no').map(([k]) => k);
  const reviewed = !missing.length && reviewer === 'independent';
  const title = reviewed
    ? 'Review recorded'
    : reviewer === 'author'
      ? 'Independent review needed'
      : missing.length
        ? 'Hold for evidence'
        : exceptions.length
          ? 'Review exclusions'
          : 'Prepare disclosure review';
  const detail = missing.length
    ? 'Request evidence for ' + missing.join(', ').toLowerCase()
    : exceptions.length
      ? 'Document why these conditions may be absent — ' + exceptions.join(', ')
      : 'Record the types of personal information and how software ' +
        (role === 'sole' ? 'made the decision' : 'materially informed a person');
  return decision(
    title,
    [
      ['Known conditions', 4 - missing.length + ' / 4'],
      [
        'Review',
        reviewed ? 'Independent' : reviewer === 'author' ? 'Author excluded' : 'Pending',
      ],
    ],
    detail + '. This fictional screening exercise makes no tenancy or legal decision.',
    { facts, missing, exceptions, reviewed },
  );
}

// A bounded dependency replay, deliberately separate from the Python/SQLite implementation.
const services = ['Identity', 'Catalog', 'Pricing', 'Inventory', 'Dispatch', 'Ledger'];
export function incident({ partial, faults }) {
  integer(faults, 0, 63);
  const routes = [
    [0, 1, 2, 3, 4],
    [0, 5],
  ];
  function observe(repaired) {
    const calls = [],
      failures = [];
    for (const route of routes) {
      for (const i of route) {
        const failed = Boolean(faults & (1 << i) & ~repaired);
        calls.push({ service: services[i], failed });
        if (failed) {
          failures.push(services[i]);
          break;
        }
      }
    }
    return { calls, failures };
  }
  const original = observe(0);
  if (partial)
    return decision(
      'Review incomplete trace',
      [
        ['Observed calls', original.calls.length - 1 + ' / ' + original.calls.length],
        ['Repairs proposed', 0],
      ],
      'The collector is missing a call. Recollect the trace before inferring a repair.',
      { observed: original.calls.slice(1), trials: [] },
    );
  const trials = [],
    minimal = [];
  if (original.failures.length)
    for (let mask = 1; mask < 64; mask++) {
      const result = observe(mask);
      if (!result.failures.length && !minimal.some((s) => (s & mask) === s))
        minimal.push(mask);
      trials.push({ mask, failures: result.failures });
    }
  const repair = services.filter((_, k) => minimal[0] & (1 << k));
  return decision(
    repair.length
      ? 'Repair ' + repair.length + (repair.length === 1 ? ' service' : ' services')
      : 'No failure observed',
    [
      ['First failures', [...new Set(original.failures)].join(', ') || 'None'],
      ['Subsets replayed', trials.length],
    ],
    repair.length
      ? 'Smallest working repair — ' +
          repair.join(', ') +
          '. The replay substitutes healthy services, which gives it more evidence than the first trace.'
      : 'Both synthetic paths completed.',
    { services, original, trials, repair },
  );
}

// Integer event amounts, rolling windows and an independent full rebuild.
// A late event affects a finite interval on one account, never earlier dates.
let baseline;
function history() {
  if (baseline) return baseline;
  let state = 812;
  const next = (n) => {
    state = (state * 16807) % 2147483647;
    return state % n;
  };
  const events = new Int32Array(100000 * 2);
  for (let i = 0; i < events.length; i += 2) {
    events[i] = next(10800);
    events[i + 1] = next(9999) + 1;
  }
  baseline = events;
  return events;
}
export function chronos({ remove, day, windowDays, amount }) {
  integer(day, 1, 90);
  integer(windowDays, 1, 30);
  integer(amount, 1, 10000);
  const events = history(),
    daily = new Float64Array(10800),
    account = 3,
    index = account * 90 + day - 1;
  for (let j = 0; j < events.length; j += 2) daily[events[j]] += events[j + 1];
  const changed = remove ? -amount : amount;
  const before = new Float64Array(10800);
  let acc = 0;
  for (let i = 0; i < 10800; i++) {
    if (i % 90 === 0) acc = 0;
    acc += daily[i];
    if (i % 90 >= windowDays) acc -= daily[i - windowDays];
    before[i] = acc;
  }
  const after = before.slice(),
    revisions = [];
  for (let i = index; i < Math.min(index + windowDays, (account + 1) * 90); i++) {
    after[i] += changed;
    revisions.push({ day: (i % 90) + 1, oldCents: before[i], newCents: after[i] });
  }
  // Recreate the dataset from raw events and use direct window sums as an oracle.
  const rebuilt = new Float64Array(10800);
  for (let j = 0; j < events.length; j += 2) rebuilt[events[j]] += events[j + 1];
  rebuilt[index] += changed;
  let errors = 0;
  for (let i = 0; i < 10800; i++) {
    let expected = 0;
    for (let k = 0; k < windowDays && k <= i % 90; k++) expected += rebuilt[i - k];
    if (expected !== after[i]) errors++;
  }
  return decision(
    errors ? 'Rollback' : 'Rebuild verified',
    [
      ['Rows revised', revisions.length + ' / 10,800'],
      ['Mismatches', errors],
      ['Last affected day', revisions.at(-1).day],
    ],
    'A ' +
      (remove ? 'credit' : 'late charge') +
      ' of $' +
      (amount / 100).toFixed(2) +
      ' changes the rolling total from day ' +
      day +
      '. Every row was checked against an independent full calculation.',
    { events: 100000, seed: 812, account, revisions, errors },
  );
}
