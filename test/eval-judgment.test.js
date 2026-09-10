'use strict';

// The judgment scorer. The judgment pass itself can't be unit tested —
// it's an LLM — but the thing that measures it can be, and it needs to
// be, because its whole value is keeping the error types apart.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { EvalError, classify, scoreRun, renderScorecard } = require('../scripts/eval-judgment.js');

const GOLD_PATH = path.join(__dirname, 'fixtures', 'gold', 'defects.json');

function runWith(criteria) {
  return {
    property: 'fixture',
    criteria: criteria.map((c) => ({
      handle: 'Some Criterion', level: 'A', findings: [], notes: null, procedure: 'house:x', ...c,
    })),
  };
}

function goldWith(criteria) {
  return { page: 'test.html', criteria };
}

// --- the classification that carries the whole point ------------------------

test('a matching verdict agrees', () => {
  assert.equal(classify('pass', 'pass'), 'agree');
  assert.equal(classify('fail', 'fail'), 'agree');
  assert.equal(classify('needs-review', 'needs-review'), 'agree');
});

test('claiming a pass where the gold says fail is a false pass', () => {
  assert.equal(classify('fail', 'pass'), 'false-pass');
});

test('claiming a fail where the gold says pass is a false fail', () => {
  assert.equal(classify('pass', 'fail'), 'false-fail');
});

test('deferring where the gold decided is a deferral, not a failure of the same kind', () => {
  assert.equal(classify('fail', 'needs-review'), 'deferral');
  assert.equal(classify('pass', 'needs-review'), 'deferral');
});

test('deciding where the gold says needs-review is overreach', () => {
  assert.equal(classify('needs-review', 'pass'), 'overreach');
  assert.equal(classify('needs-review', 'fail'), 'overreach');
});

test('disagreeing about applicability is its own category', () => {
  assert.equal(classify('not-applicable', 'fail'), 'applicability');
  assert.equal(classify('pass', 'not-applicable'), 'applicability');
});

test('a criterion the judgment pass never reached is not scored against it', () => {
  assert.equal(classify('fail', 'pending-judgment'), 'unjudged');
  assert.equal(classify('fail', 'not-checked'), 'unjudged');
});

// --- scoring ----------------------------------------------------------------

test('a perfect run scores 100% with no false passes', () => {
  const score = scoreRun(
    runWith([{ num: '1.1.1', verdict: 'fail' }, { num: '2.4.2', verdict: 'pass' }]),
    goldWith({ '1.1.1': { verdict: 'fail' }, '2.4.2': { verdict: 'pass' } }),
  );
  assert.equal(score.agreementRate, 1);
  assert.deepEqual(score.falsePasses, []);
});

test('a false pass is surfaced separately from the agreement rate', () => {
  const score = scoreRun(
    runWith([{ num: '1.1.1', verdict: 'pass' }, { num: '2.4.2', verdict: 'pass' }]),
    goldWith({ '1.1.1': { verdict: 'fail' }, '2.4.2': { verdict: 'pass' } }),
  );
  assert.equal(score.agreementRate, 0.5);
  assert.equal(score.falsePasses.length, 1);
  assert.equal(score.falsePasses[0].num, '1.1.1');
});

test('deferrals lower agreement without counting as false passes', () => {
  // The skill tells the judgment pass to prefer needs-review over a
  // wrong verdict. The scorer must not punish that as if it were a lie.
  const score = scoreRun(
    runWith([{ num: '1.1.1', verdict: 'needs-review' }]),
    goldWith({ '1.1.1': { verdict: 'fail' } }),
  );
  assert.equal(score.counts.deferral, 1);
  assert.deepEqual(score.falsePasses, []);
});

test('unjudged criteria are excluded from the rate rather than counted as wrong', () => {
  const score = scoreRun(
    runWith([{ num: '1.1.1', verdict: 'fail' }, { num: '2.4.2', verdict: 'pending-judgment' }]),
    goldWith({ '1.1.1': { verdict: 'fail' }, '2.4.2': { verdict: 'pass' } }),
  );
  assert.equal(score.scoredCriteria, 1);
  assert.equal(score.unscoredCriteria, 1);
  assert.equal(score.agreementRate, 1);
});

test('scoring a run with nothing judged yet reports no rate rather than zero', () => {
  const score = scoreRun(
    runWith([{ num: '1.1.1', verdict: 'pending-judgment' }]),
    goldWith({ '1.1.1': { verdict: 'fail' } }),
  );
  assert.equal(score.agreementRate, null);
  assert.match(renderScorecard(score), /Nothing to score/);
});

test('a gold criterion missing from the run record is an error, not a silent skip', () => {
  assert.throws(
    () => scoreRun(runWith([{ num: '1.1.1', verdict: 'fail' }]), goldWith({ '9.9.9': { verdict: 'fail' } })),
    EvalError,
  );
});

// --- the scorecard ----------------------------------------------------------

test('the scorecard names each disagreement with both sides of the story', () => {
  const score = scoreRun(
    runWith([{ num: '2.5.8', verdict: 'fail', notes: 'button is only 18px' }]),
    goldWith({ '2.5.8': { verdict: 'pass', because: 'the spacing exception applies' } }),
  );
  const card = renderScorecard(score);
  assert.match(card, /2\.5\.8/);
  assert.match(card, /expected pass, got fail/);
  assert.match(card, /gold: the spacing exception applies/);
  assert.match(card, /run:  button is only 18px/);
});

test('the scorecard says plainly when a false pass makes the report wrong', () => {
  const score = scoreRun(
    runWith([{ num: '1.1.1', verdict: 'pass' }]),
    goldWith({ '1.1.1': { verdict: 'fail' } }),
  );
  assert.match(renderScorecard(score), /FAILED: 1 false pass/);
});

// --- the committed gold file ------------------------------------------------

test('the fixture gold file is well formed', () => {
  const gold = JSON.parse(fs.readFileSync(GOLD_PATH, 'utf8'));
  const verdicts = ['pass', 'fail', 'needs-review', 'not-applicable'];
  assert.ok(Object.keys(gold.criteria).length > 0);
  Object.entries(gold.criteria).forEach(([num, entry]) => {
    assert.ok(verdicts.includes(entry.verdict), `${num} has verdict '${entry.verdict}'`);
    assert.ok(entry.because && entry.because.length > 20, `${num} has no real justification`);
  });
});

test('every gold criterion is a real WCAG criterion', () => {
  const gold = JSON.parse(fs.readFileSync(GOLD_PATH, 'utf8'));
  const known = new Set(require('../registry/criteria.json').criteria.map((c) => c.num));
  Object.keys(gold.criteria).forEach((num) => {
    assert.ok(known.has(num), `${num} is not in the registry`);
  });
});

test('the gold file is marked provisional until reviewed', () => {
  // It was authored by whoever planted the defects, so it states intent
  // rather than independent judgment. Saying so is part of the data.
  const gold = JSON.parse(fs.readFileSync(GOLD_PATH, 'utf8'));
  assert.equal(gold.status, 'provisional');
  assert.ok(gold.note.length > 0);
});
