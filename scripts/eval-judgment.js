#!/usr/bin/env node
'use strict';

// eval-judgment.js — scores a completed run record against gold-standard
// verdicts.
//
// The judgment pass is an LLM, so it can't be asserted on the way a
// parser can. It can be scored. Give it a page whose correct verdicts
// are known, run the judgment pass, and measure the disagreements — with
// the error types kept apart, because they are not equally bad:
//
//   false pass    gold says fail, the run says pass. The dangerous one:
//                 a conformance claim now stands behind something broken.
//   false fail    gold says pass, the run says fail. Wastes someone's
//                 time; does not lie about conformance.
//   deferral      gold is decisive, the run says needs-review. A miss,
//                 not a lie — the skill explicitly prefers this to a
//                 wrong verdict.
//   overreach     gold says needs-review, the run decided anyway.
//                 Confidence the evidence doesn't support.
//   applicability the run and gold disagree about whether the criterion
//                 applies at all.
//
// Usage:
//   node scripts/eval-judgment.js <run-dir> <gold-file>
//   node scripts/eval-judgment.js <run-dir> <gold-file> --json

const fs = require('fs');
const path = require('path');

class EvalError extends Error {}

function fail(message) {
  throw new EvalError(message);
}

const DECISIVE = ['pass', 'fail'];

// Anything the judgment pass never produced is not a judgment error —
// it means the criterion was skipped or is still waiting.
const UNJUDGED = ['pending-judgment', 'not-checked'];

function classify(expected, actual) {
  if (expected === actual) return 'agree';
  if (UNJUDGED.includes(actual)) return 'unjudged';

  const expectedApplies = expected !== 'not-applicable';
  const actualApplies = actual !== 'not-applicable';
  if (expectedApplies !== actualApplies) return 'applicability';

  if (expected === 'fail' && actual === 'pass') return 'false-pass';
  if (expected === 'pass' && actual === 'fail') return 'false-fail';
  if (DECISIVE.includes(expected) && actual === 'needs-review') return 'deferral';
  if (expected === 'needs-review' && DECISIVE.includes(actual)) return 'overreach';
  return 'other';
}

// scoreRun is pure: run record in, scorecard out.
function scoreRun(run, gold) {
  const byNum = new Map(run.criteria.map((c) => [c.num, c]));
  const results = [];

  Object.entries(gold.criteria).forEach(([num, expected]) => {
    const actual = byNum.get(num);
    if (!actual) {
      fail(`Gold file names criterion ${num}, which the run record does not contain.`);
    }
    results.push({
      num,
      handle: actual.handle,
      level: actual.level,
      expected: expected.verdict,
      actual: actual.verdict,
      outcome: classify(expected.verdict, actual.verdict),
      because: expected.because,
      notes: actual.notes,
      procedure: actual.procedure,
    });
  });

  const counts = results.reduce((acc, r) => {
    acc[r.outcome] = (acc[r.outcome] || 0) + 1;
    return acc;
  }, {});

  const scored = results.filter((r) => r.outcome !== 'unjudged');
  const agreed = counts.agree || 0;

  return {
    page: gold.page,
    scoredCriteria: scored.length,
    unscoredCriteria: results.length - scored.length,
    agreementRate: scored.length === 0 ? null : agreed / scored.length,
    counts,
    falsePasses: results.filter((r) => r.outcome === 'false-pass'),
    results,
  };
}

function renderScorecard(score) {
  const lines = [];
  lines.push(`Judgment eval — ${score.page}`);
  lines.push('');

  if (score.scoredCriteria === 0) {
    lines.push('Nothing to score: no gold criterion has a judgment verdict yet.');
    return lines.join('\n');
  }

  const pct = (score.agreementRate * 100).toFixed(1);
  lines.push(`${score.counts.agree || 0} of ${score.scoredCriteria} agree (${pct}%)`);
  if (score.unscoredCriteria > 0) {
    lines.push(`${score.unscoredCriteria} gold criteria not judged in this run.`);
  }
  lines.push('');

  const labels = {
    'false-pass': 'false passes  (conformance claimed for something broken)',
    'false-fail': 'false fails   (wasted remediation effort)',
    deferral: 'deferrals     (honest needs-review where gold decided)',
    overreach: 'overreach     (decided where gold says needs-review)',
    applicability: 'applicability (disagreed on whether it applies)',
    other: 'other',
  };
  Object.entries(labels).forEach(([key, label]) => {
    if (score.counts[key]) lines.push(`  ${score.counts[key]}  ${label}`);
  });

  const disagreements = score.results.filter(
    (r) => r.outcome !== 'agree' && r.outcome !== 'unjudged',
  );
  if (disagreements.length > 0) {
    lines.push('');
    lines.push('Disagreements:');
    disagreements.forEach((r) => {
      lines.push('');
      lines.push(`  ${r.num} ${r.handle} — expected ${r.expected}, got ${r.actual} [${r.outcome}]`);
      if (r.because) lines.push(`    gold: ${r.because}`);
      if (r.notes) lines.push(`    run:  ${r.notes}`);
    });
  }

  lines.push('');
  if (score.falsePasses.length > 0) {
    lines.push(`FAILED: ${score.falsePasses.length} false pass(es). A report claiming conformance here would be wrong.`);
  } else {
    lines.push('No false passes.');
  }

  return lines.join('\n');
}

function main(argv) {
  const [runDir, goldPath] = argv.slice(2);
  if (!runDir || !goldPath) {
    fail('Usage: node scripts/eval-judgment.js <run-dir> <gold-file> [--json]');
  }

  const runPath = path.join(runDir, 'run.json');
  if (!fs.existsSync(runPath)) fail(`No run.json at ${runPath}`);
  if (!fs.existsSync(goldPath)) fail(`No gold file at ${goldPath}`);

  const run = JSON.parse(fs.readFileSync(runPath, 'utf8'));
  const gold = JSON.parse(fs.readFileSync(goldPath, 'utf8'));
  const score = scoreRun(run, gold);

  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(score, null, 2)}\n`);
  } else {
    process.stdout.write(`${renderScorecard(score)}\n`);
  }

  // A false pass is the one outcome that makes the report actively
  // misleading, so it is the one that fails the run.
  return score.falsePasses.length > 0 ? 1 : 0;
}

module.exports = {
  EvalError, classify, scoreRun, renderScorecard,
};

if (require.main === module) {
  try {
    process.exit(main(process.argv));
  } catch (err) {
    if (err instanceof EvalError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
}
