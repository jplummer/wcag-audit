'use strict';

// ACR generation. The risk this file guards against is not a formatting
// bug — it's the report saying something about conformance that the
// audit didn't establish.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  AcrError, CONFORMANCE, conformanceFor, remarksFor, renderAcr, evaluationMethods,
} = require('../scripts/acr.js');

function criterion(over = {}) {
  return {
    num: '1.1.1',
    handle: 'Non-text Content',
    level: 'A',
    verdict: 'pass',
    procedure: 'act:23a2a8',
    confidence: 'high',
    notes: null,
    findings: [],
    axeIncomplete: [],
    ...over,
  };
}

function run(criteria, over = {}) {
  return {
    property: 'fixture-property',
    url: 'https://fixture.example/page.html',
    timestamp: '2026-09-08T17:53:07',
    levels: ['A', 'AA', 'AAA'],
    judgmentGroupsRun: ['content', 'structure', 'keyboard', 'forms', 'visual', 'media', 'behavior'],
    toolVersions: { 'axe-core': '4.12.1', playwright: '1.61.1', registryDate: '2026-07-02' },
    criteria,
    ...over,
  };
}

// --- the verdict mapping ----------------------------------------------------

test('a pass is Supports', () => {
  assert.equal(conformanceFor(criterion({ verdict: 'pass' })), CONFORMANCE.supports);
});

test('a fail is Does Not Support', () => {
  assert.equal(conformanceFor(criterion({ verdict: 'fail' })), CONFORMANCE.doesNot);
});

test('not-applicable is Not Applicable', () => {
  assert.equal(conformanceFor(criterion({ verdict: 'not-applicable' })), CONFORMANCE.notApplicable);
});

test('nothing the audit could not settle is ever rendered as a conformance claim', () => {
  // The whole point. needs-review, pending-judgment and not-checked all
  // mean "we do not know", and none of them may become Supports.
  ['needs-review', 'pending-judgment', 'not-checked'].forEach((verdict) => {
    const term = conformanceFor(criterion({ verdict }));
    assert.equal(term, CONFORMANCE.notEvaluated);
    assert.notEqual(term, CONFORMANCE.supports);
    assert.notEqual(term, CONFORMANCE.notApplicable);
  });
});

test('an unknown verdict is an error rather than a guess', () => {
  assert.throws(() => conformanceFor(criterion({ verdict: 'probably-fine' })), AcrError);
});

// --- remarks ----------------------------------------------------------------

test('a remark names the procedure that produced the verdict', () => {
  assert.match(remarksFor(criterion({ verdict: 'pass' })), /act:23a2a8/);
});

test('a passing criterion with no findings says so rather than sitting blank', () => {
  const remark = remarksFor(criterion({ verdict: 'pass', procedure: null }));
  assert.match(remark, /No issues found/);
});

test('medium-confidence verdicts carry the caveat into the report', () => {
  const remark = remarksFor(criterion({ verdict: 'fail', confidence: 'medium' }));
  assert.match(remark, /verify by hand/);
});

test('repeated findings of one kind are grouped rather than listed one by one', () => {
  const findings = Array.from({ length: 33 }, (_, i) => ({
    description: 'Images must have alternative text: Element does not have an alt attribute',
    selector: `img.n${i}`,
  }));
  const remark = remarksFor(criterion({ verdict: 'fail', findings }));
  assert.match(remark, /33 issues found/);
  assert.match(remark, /Images must have alternative text ×33/);
  assert.match(remark, /and 30 more/);
  // The axe failure summary must not be dumped into a VPAT remark.
  assert.doesNotMatch(remark, /aria-labelledby attribute does not exist/);
});

test('an unevaluated criterion explains why, and does not describe findings', () => {
  const remark = remarksFor(criterion({
    verdict: 'needs-review',
    notes: 'Contrast could not be measured for the box-shadow indicator.',
  }));
  assert.match(remark, /could not settle/);
  assert.match(remark, /box-shadow indicator/);
});

test('a skipped criterion says it was excluded rather than implying it passed', () => {
  const remark = remarksFor(criterion({ verdict: 'not-checked' }));
  assert.match(remark, /Excluded from this run/);
});

// --- the document -----------------------------------------------------------

test('a complete run produces a report with no draft warning', () => {
  const doc = renderAcr(run([
    criterion({ num: '1.1.1', verdict: 'pass' }),
    criterion({ num: '1.4.3', level: 'AA', verdict: 'fail' }),
    criterion({ num: '1.4.6', level: 'AAA', verdict: 'not-applicable' }),
  ]));
  assert.doesNotMatch(doc, /DRAFT/);
  assert.doesNotMatch(doc, /not a conformance claim/);
});

test('any unevaluated criterion makes the whole document a draft', () => {
  const doc = renderAcr(run([
    criterion({ num: '1.1.1', verdict: 'pass' }),
    criterion({ num: '1.4.3', level: 'AA', verdict: 'needs-review' }),
  ]));
  assert.match(doc, /DRAFT — INCOMPLETE/);
  assert.match(doc, /This report is not a conformance claim/);
  assert.match(doc, /1 of 2 success criteria were not evaluated/);
});

test('unevaluated criteria are listed out so they can be worked through', () => {
  const doc = renderAcr(run([
    criterion({ num: '2.4.5', handle: 'Multiple Ways', level: 'AA', verdict: 'needs-review' }),
  ]));
  assert.match(doc, /## Criteria not evaluated|### Criteria not evaluated/);
  assert.match(doc, /2\.4\.5 Multiple Ways/);
});

test('the report states its single-page scope instead of implying product coverage', () => {
  const doc = renderAcr(run([criterion()]));
  assert.match(doc, /covers a single page/);
  assert.match(doc, /conformance claim for a whole product cannot be made/);
});

test('a dialed-down run says which judgment groups were skipped', () => {
  const doc = renderAcr(run([criterion()], { judgmentGroupsRun: ['keyboard'] }));
  assert.match(doc, /only these judgment groups: keyboard/);
});

test('the terms table flags Not Evaluated as outside the standard', () => {
  const doc = renderAcr(run([criterion({ verdict: 'needs-review' })]));
  assert.match(doc, /\*\*Not a VPAT 2\.5 term\.\*\*/);
});

test('the report explains why Partially Supports is never used', () => {
  const doc = renderAcr(run([criterion()]));
  assert.match(doc, /does not use Partially Supports/);
});

test('criteria are split into the three level tables', () => {
  const doc = renderAcr(run([
    criterion({ num: '1.1.1', level: 'A' }),
    criterion({ num: '1.4.3', level: 'AA' }),
    criterion({ num: '1.4.6', level: 'AAA' }),
  ]));
  assert.match(doc, /Table 1: Success Criteria, Level A/);
  assert.match(doc, /Table 2: Success Criteria, Level AA/);
  assert.match(doc, /Table 3: Success Criteria, Level AAA/);
});

test('a level with no criteria gets no empty table', () => {
  const doc = renderAcr(run([criterion({ num: '1.1.1', level: 'A' })]));
  assert.doesNotMatch(doc, /Table 3: Success Criteria, Level AAA/);
});

test('evaluation methods record the tool versions that produced the verdicts', () => {
  const methods = evaluationMethods(run([criterion()]));
  assert.match(methods, /axe-core 4\.12\.1/);
  assert.match(methods, /Playwright 1\.61\.1/);
  assert.match(methods, /clean automated result is never recorded as conformance/);
});

test('supplied metadata overrides the defaults derived from the run', () => {
  const doc = renderAcr(run([criterion()]), {
    meta: {
      productName: 'CityLights Portal',
      productVersion: '3.1',
      contact: 'access@example.com',
      productDescription: 'A municipal information portal.',
    },
  });
  assert.match(doc, /CityLights Portal 3\.1/);
  assert.match(doc, /access@example\.com/);
  assert.match(doc, /municipal information portal/);
});

test('pipes in a remark cannot break the table', () => {
  const doc = renderAcr(run([
    criterion({ verdict: 'fail', findings: [{ description: 'Bad | markup', selector: 'a|b' }] }),
  ]));
  doc.split('\n')
    .filter((line) => line.startsWith('| [1.1.1'))
    .forEach((line) => {
      const cells = line.split(/(?<!\\)\|/).filter((s) => s.trim());
      assert.equal(cells.length, 3, `row split into ${cells.length} cells: ${line}`);
    });
});

test('criterion rows link to the W3C Understanding document when the registry is loaded', () => {
  const registry = new Map([['1.1.1', {
    num: '1.1.1',
    understandingUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-content',
  }]]);
  const doc = renderAcr(run([criterion()]), { registry });
  assert.match(doc, /\[1\.1\.1 Non-text Content\]\(https:\/\/www\.w3\.org\/WAI\/WCAG22\/Understanding\/non-text-content\)/);
});
