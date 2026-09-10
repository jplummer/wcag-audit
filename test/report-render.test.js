'use strict';

// report.js rendering. The golden file is the whole report for a fixture
// run record covering all six verdicts; the tests below it pin the
// behaviours that matter independently of layout, so a deliberate
// wording change means regenerating one file rather than rewriting a
// dozen assertions.
//
// To regenerate after an intentional change:
//   node -e "const{renderReport}=require('./scripts/report.js');\
//   require('fs').writeFileSync('test/golden/report-all-verdicts.md',\
//   renderReport(require('./test/fixtures/run-all-verdicts.json')))"
// Then read the diff before committing it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  ReportError, VERDICT_ORDER, countByVerdict, linkTextFor, renderReport, validateVerdicts,
} = require('../scripts/report.js');

const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'run-all-verdicts.json');
const GOLDEN_PATH = path.join(__dirname, 'golden', 'report-all-verdicts.md');

function loadFixture() {
  return JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
}

test('rendering a run record matches the golden report', () => {
  const actual = renderReport(loadFixture());
  const expected = fs.readFileSync(GOLDEN_PATH, 'utf8');
  assert.equal(actual, expected);
});

test('the fixture exercises every verdict in the vocabulary', () => {
  // Otherwise the golden file silently stops covering a branch.
  const counts = countByVerdict(loadFixture().criteria);
  VERDICT_ORDER.forEach((verdict) => {
    assert.ok(counts[verdict] > 0, `fixture has no '${verdict}' criterion`);
  });
});

test('an unknown verdict is a contract violation, not a silent pass-through', () => {
  const run = loadFixture();
  run.criteria[0].verdict = 'probably-fine';
  assert.throws(() => validateVerdicts(run), ReportError);
});

test('pending judgment is called out as an incomplete report', () => {
  const report = renderReport(loadFixture());
  assert.match(report, /this report is incomplete/);
});

test('a fully judged run carries no incompleteness warning', () => {
  const run = loadFixture();
  run.criteria = run.criteria.filter((c) => c.verdict !== 'pending-judgment');
  assert.doesNotMatch(renderReport(run), /this report is incomplete/);
});

test('every failure renders its procedure, so no verdict is unattributed', () => {
  const run = loadFixture();
  const report = renderReport(run);
  run.criteria
    .filter((c) => c.verdict === 'fail')
    .forEach((c) => {
      assert.match(report, new RegExp(`Procedure: ${c.procedure.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    });
});

test('findings render selector, evidence, remedy, and fingerprint', () => {
  const report = renderReport(loadFixture());
  assert.match(report, /Selector: `img\.logo`/);
  assert.match(report, /Evidence: evidence\/axe\.json/);
  assert.match(report, /Remedy: Images must have alternative text/);
  assert.match(report, /Fingerprint: `act:23a2a8\|img\.logo`/);
});

test('an experimental-rule failure carries its confidence caveat into the report', () => {
  const report = renderReport(loadFixture());
  assert.match(report, /confidence: medium/);
  assert.match(report, /experimental rule/);
});

test('needs-review criteria render the note saying what a human must check', () => {
  const report = renderReport(loadFixture());
  assert.match(report, /## Needs review/);
  assert.match(report, /box-shadow focus indicator on \.card-link/);
});

test('unmapped axe violations are reported rather than dropped', () => {
  const report = renderReport(loadFixture());
  assert.match(report, /## Unmapped automated findings/);
  assert.match(report, /landmark-one-main/);
});

test('sections are omitted entirely when they have no criteria', () => {
  const run = loadFixture();
  run.criteria = run.criteria.filter((c) => c.verdict === 'pass');
  run.unmappedAxeViolations = [];
  const report = renderReport(run);
  assert.doesNotMatch(report, /## Failures/);
  assert.doesNotMatch(report, /## Needs review/);
  assert.doesNotMatch(report, /## Unmapped automated findings/);
  assert.match(report, /## Passed/);
});

test('criteria sort numerically, not lexically', () => {
  const run = loadFixture();
  run.criteria = [
    { num: '1.4.10', handle: 'Reflow', level: 'AA', verdict: 'pass', procedure: 'house:reflow', confidence: 'high', findings: [], axeIncomplete: [] },
    { num: '1.4.3', handle: 'Contrast (Minimum)', level: 'AA', verdict: 'pass', procedure: 'act:afw4f7', confidence: 'high', findings: [], axeIncomplete: [] },
  ];
  run.unmappedAxeViolations = [];
  const report = renderReport(run);
  assert.ok(
    report.indexOf('| 1.4.3 |') < report.indexOf('| 1.4.10 |'),
    '1.4.3 should sort before 1.4.10',
  );
});

test('the run record timestamp is printed verbatim, not reparsed', () => {
  // run.json timestamps carry no timezone offset. Printing the string as
  // recorded avoids inventing one.
  assert.match(renderReport(loadFixture()), /captured 2026-09-08T17:53:07/);
});

test('tool versions are reported so a run is reproducible', () => {
  const report = renderReport(loadFixture());
  assert.match(report, /axe-core: 4\.12\.1/);
  assert.match(report, /registryDate: /);
});

test('linkTextFor names a technique by its last path segment', () => {
  assert.equal(linkTextFor('https://www.w3.org/WAI/WCAG22/Techniques/html/H37'), 'H37');
  assert.equal(linkTextFor('https://www.w3.org/'), 'www.w3.org');
  assert.equal(linkTextFor('not a url'), 'not a url');
});
