'use strict';

// buildCriterionEntry is where axe results become verdicts. Its rules
// encode the project's central claim — that a clean axe result is never a
// pass — so each branch gets a test with canned inputs. No browser, no
// network.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildCriterionEntry } = require('../scripts/run-audit.js');

const ALL_GROUPS = ['content', 'structure', 'keyboard', 'forms', 'visual', 'media', 'behavior'];

function makeCtx(overrides = {}) {
  return {
    levels: ['A', 'AA', 'AAA'],
    groups: ALL_GROUPS,
    violationsByRule: new Map(),
    incompleteByRule: new Map(),
    ruleProcedureLookup: new Map([['image-alt', 'act:23a2a8']]),
    experimentalRuleIds: [],
    ...overrides,
  };
}

const CRITERION = { num: '1.1.1', handle: 'Non-text Content', level: 'A' };

const CHECKS_ENTRY = {
  method: 'partial',
  judgmentGroup: 'content',
  axeRules: ['image-alt'],
};

function imageAltViolation() {
  return {
    id: 'image-alt',
    help: 'Images must have alternative text',
    helpUrl: 'https://dequeuniversity.com/rules/axe/4.12/image-alt',
    nodes: [
      {
        target: ['img.logo'],
        failureSummary: 'Fix any of the following:\nElement does not have an alt attribute',
      },
    ],
  };
}

test('an obsolete criterion is always not-applicable', () => {
  const entry = buildCriterionEntry(
    { num: '4.1.1', handle: 'Parsing (Obsolete and removed)', level: '' },
    { method: 'obsolete', judgmentGroup: null, axeRules: [] },
    makeCtx(),
  );
  assert.equal(entry.verdict, 'not-applicable');
  assert.match(entry.notes, /Removed from WCAG 2\.2/);
  assert.deepEqual(entry.findings, []);
});

test('a criterion outside the requested levels is not-checked', () => {
  const entry = buildCriterionEntry(
    { num: '1.4.6', handle: 'Contrast (Enhanced)', level: 'AAA' },
    { method: 'partial', judgmentGroup: 'visual', axeRules: [] },
    makeCtx({ levels: ['A', 'AA'] }),
  );
  assert.equal(entry.verdict, 'not-checked');
  assert.equal(entry.notes, 'excluded by --levels');
});

test('a matching axe violation produces a fail with high confidence', () => {
  const entry = buildCriterionEntry(
    CRITERION,
    CHECKS_ENTRY,
    makeCtx({ violationsByRule: new Map([['image-alt', imageAltViolation()]]) }),
  );
  assert.equal(entry.verdict, 'fail');
  assert.equal(entry.confidence, 'high');
  assert.equal(entry.procedure, 'act:23a2a8');
  assert.equal(entry.findings.length, 1);
});

test('a finding records selector, fingerprint, evidence, and a W3C-citable remedy ref', () => {
  const entry = buildCriterionEntry(
    CRITERION,
    CHECKS_ENTRY,
    makeCtx({ violationsByRule: new Map([['image-alt', imageAltViolation()]]) }),
  );
  const finding = entry.findings[0];
  assert.equal(finding.selector, 'img.logo');
  assert.equal(finding.fingerprint, 'act:23a2a8|img.logo');
  assert.equal(finding.evidence, 'evidence/axe.json');
  assert.equal(finding.axeRule, 'image-alt');
  assert.ok(finding.remedyRefs.length > 0);
});

test('a finding description drops axe\'s "Fix any of the following:" header', () => {
  const entry = buildCriterionEntry(
    CRITERION,
    CHECKS_ENTRY,
    makeCtx({ violationsByRule: new Map([['image-alt', imageAltViolation()]]) }),
  );
  const { description } = entry.findings[0];
  assert.doesNotMatch(description, /Fix any of the following/);
  assert.match(description, /does not have an alt attribute/);
});

test('a fail sourced from an experimental axe rule is downgraded to medium', () => {
  // axe tags some rules experimental because they false-positive more
  // often. The report must not present those at the same confidence as
  // stable rules.
  const violation = { ...imageAltViolation(), id: 'p-as-heading', help: 'Bold text should not be used instead of headings' };
  const entry = buildCriterionEntry(
    { num: '1.3.1', handle: 'Info and Relationships', level: 'A' },
    { method: 'partial', judgmentGroup: 'structure', axeRules: ['p-as-heading'] },
    makeCtx({
      violationsByRule: new Map([['p-as-heading', violation]]),
      experimentalRuleIds: ['p-as-heading'],
    }),
  );
  assert.equal(entry.verdict, 'fail');
  assert.equal(entry.confidence, 'medium');
  assert.match(entry.notes, /experimental rule/);
});

test('a clean axe result is never a pass — it goes to the judgment pass', () => {
  // The project's central rule: axe silence only means axe silence.
  const entry = buildCriterionEntry(CRITERION, CHECKS_ENTRY, makeCtx());
  assert.equal(entry.verdict, 'pending-judgment');
  assert.notEqual(entry.verdict, 'pass');
  assert.equal(entry.procedure, null);
});

test('a criterion whose judgment group was skipped is not-checked', () => {
  const entry = buildCriterionEntry(
    CRITERION,
    CHECKS_ENTRY,
    makeCtx({ groups: ['keyboard'] }),
  );
  assert.equal(entry.verdict, 'not-checked');
  assert.match(entry.notes, /judgment group 'content' not run/);
});

test('axe incomplete results are attached for the judgment pass to resolve', () => {
  const incomplete = new Map([[
    'color-contrast',
    {
      id: 'color-contrast',
      help: 'Elements must meet minimum contrast ratio thresholds',
      nodes: [{ target: ['p.tagline'] }],
    },
  ]]);
  const entry = buildCriterionEntry(
    { num: '1.4.3', handle: 'Contrast (Minimum)', level: 'AA' },
    { method: 'partial', judgmentGroup: 'visual', axeRules: ['color-contrast'] },
    makeCtx({ incompleteByRule: incomplete }),
  );
  assert.equal(entry.verdict, 'pending-judgment');
  assert.equal(entry.axeIncomplete.length, 1);
  assert.equal(entry.axeIncomplete[0].selector, 'p.tagline');
  assert.equal(entry.axeIncomplete[0].axeRule, 'color-contrast');
});

test('incomplete results are attached even when the criterion also fails', () => {
  const entry = buildCriterionEntry(
    CRITERION,
    CHECKS_ENTRY,
    makeCtx({
      violationsByRule: new Map([['image-alt', imageAltViolation()]]),
      incompleteByRule: new Map([[
        'image-alt',
        { id: 'image-alt', help: 'Images must have alternative text', nodes: [{ target: ['img.hero'] }] },
      ]]),
    }),
  );
  assert.equal(entry.verdict, 'fail');
  assert.equal(entry.axeIncomplete.length, 1);
});

test('every entry carries the shape report.js and the skill expect', () => {
  const entry = buildCriterionEntry(CRITERION, CHECKS_ENTRY, makeCtx());
  assert.deepEqual(Object.keys(entry).sort(), [
    'axeIncomplete',
    'confidence',
    'findings',
    'handle',
    'judgmentGroup',
    'level',
    'method',
    'notes',
    'num',
    'procedure',
    'verdict',
  ]);
});
