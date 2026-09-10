'use strict';

// Argument handling and the property slug. The slug decides which
// directory a run's history accumulates in, so getting it wrong splits
// one property's history across two directories.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  AuditError, makeTimestamps, parseArgs, resolveGroups, resolveLevels, slugForUrl,
} = require('../scripts/run-audit.js');

const GROUPS = ['content', 'structure', 'keyboard', 'forms', 'visual', 'media', 'behavior'];

function argv(...args) {
  return ['node', 'run-audit.js', ...args];
}

test('parseArgs takes the url as the first positional argument', () => {
  const parsed = parseArgs(argv('https://example.com/'));
  assert.equal(parsed.url, 'https://example.com/');
  assert.equal(parsed.property, null);
  assert.equal(parsed.groupsArg, 'all');
  assert.equal(parsed.levelsArg, 'A,AA,AAA');
});

test('parseArgs reads --property, --groups, and --levels', () => {
  const parsed = parseArgs(argv(
    'https://example.com/', '--property', 'w3-bad-demo', '--groups', 'keyboard', '--levels', 'A,AA',
  ));
  assert.equal(parsed.property, 'w3-bad-demo');
  assert.equal(parsed.groupsArg, 'keyboard');
  assert.equal(parsed.levelsArg, 'A,AA');
});

test('parseArgs rejects a missing url', () => {
  assert.throws(() => parseArgs(argv()), AuditError);
  assert.throws(() => parseArgs(argv('--groups', 'keyboard')), AuditError);
});

test('parseArgs rejects an unknown flag rather than ignoring it', () => {
  assert.throws(() => parseArgs(argv('https://example.com/', '--verbose')), AuditError);
});

test('slugForUrl derives a filesystem-safe slug from the hostname', () => {
  assert.equal(slugForUrl('https://jonplummer.com/'), 'jonplummer-com');
  assert.equal(slugForUrl('https://WWW.Example.CO.UK/a/b?c=d'), 'www-example-co-uk');
});

test('slugForUrl groups two pages on one host into one property', () => {
  assert.equal(
    slugForUrl('https://www.w3.org/WAI/demos/bad/before/home.html'),
    slugForUrl('https://www.w3.org/WAI/demos/bad/after/home.html'),
  );
});

test('slugForUrl separates the W3C demo from jonplummer.com', () => {
  assert.notEqual(
    slugForUrl('https://www.w3.org/WAI/demos/bad/before/home.html'),
    slugForUrl('https://jonplummer.com/'),
  );
});

test('slugForUrl rejects a malformed url', () => {
  assert.throws(() => slugForUrl('not a url'), AuditError);
});

test('resolveGroups expands "all" to every group', () => {
  assert.deepEqual(resolveGroups('all', GROUPS), GROUPS);
});

test('resolveGroups keeps canonical order regardless of the order given', () => {
  assert.deepEqual(resolveGroups('visual,content', GROUPS), ['content', 'visual']);
});

test('resolveGroups tolerates whitespace', () => {
  assert.deepEqual(resolveGroups(' content , forms ', GROUPS), ['content', 'forms']);
});

test('resolveGroups rejects an unknown group', () => {
  assert.throws(() => resolveGroups('keybored', GROUPS), AuditError);
});

test('resolveLevels parses a level list', () => {
  assert.deepEqual(resolveLevels('A,AA'), ['A', 'AA']);
  assert.deepEqual(resolveLevels('AAA'), ['AAA']);
});

test('resolveLevels rejects an unknown level', () => {
  assert.throws(() => resolveLevels('AAAA'), AuditError);
  assert.throws(() => resolveLevels('a'), AuditError);
});

test('makeTimestamps drops fractional seconds and keeps colons in the record', () => {
  const { iso } = makeTimestamps(new Date('2026-09-08T17:53:07.482Z'));
  assert.equal(iso, '2026-09-08T17:53:07');
});

test('makeTimestamps makes the directory name filesystem-safe', () => {
  const { dirSafe } = makeTimestamps(new Date('2026-09-08T17:53:07.482Z'));
  assert.equal(dirSafe, '2026-09-08T17-53-07');
  assert.doesNotMatch(dirSafe, /:/);
});

test('run.json timestamps carry no timezone offset, so consumers must not assume one', () => {
  // Recorded as a known property, not an endorsement: the ledger flags
  // it, and report.js prints the string verbatim rather than parsing it.
  const { iso } = makeTimestamps(new Date('2026-09-08T17:53:07.482Z'));
  assert.doesNotMatch(iso, /Z$/);
  assert.doesNotMatch(iso, /[+-]\d\d:\d\d$/);
});
