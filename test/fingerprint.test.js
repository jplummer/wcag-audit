'use strict';

// Fingerprint and selector handling in run-audit.js. Fingerprints are
// how a later multi-page phase clusters identical violations across
// pages, so their behaviour is load-bearing: merge two distinct defects
// and the occurrence counts lie.

const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeSelector, targetToSelector } = require('../scripts/run-audit.js');

test('targetToSelector joins a flat axe target', () => {
  assert.equal(targetToSelector(['a.skip']), 'a.skip');
});

test('targetToSelector flattens a nested (iframe) axe target', () => {
  // axe expresses "inside this frame, this element" as a nested array.
  assert.equal(
    targetToSelector([['iframe#embed', 'button.play']]),
    'iframe#embed button.play',
  );
});

test('targetToSelector joins multiple target parts', () => {
  assert.equal(
    targetToSelector(['nav.site-menu', 'a.dropdown-toggle']),
    'nav.site-menu a.dropdown-toggle',
  );
});

test('normalizeSelector leaves a class-based selector alone', () => {
  assert.equal(
    normalizeSelector('nav.site-menu > a.dropdown-toggle'),
    'nav.site-menu > a.dropdown-toggle',
  );
});

test('normalizeSelector strips positional pseudo-classes', () => {
  // Two instances of the same component must normalize to one
  // fingerprint — that is the whole point of clustering.
  assert.equal(
    normalizeSelector('ul.nav > li:nth-of-type(2) > a.nav-link'),
    'ul.nav > li > a.nav-link',
  );
  assert.equal(
    normalizeSelector('div:nth-child(3) > p'),
    'div > p',
  );
});

test('two instances of the same component share a fingerprint', () => {
  const a = normalizeSelector('ul.nav > li:nth-of-type(2) > a.nav-link');
  const b = normalizeSelector('ul.nav > li:nth-of-type(7) > a.nav-link');
  assert.equal(a, b);
});

test(
  'two structurally distinct elements do not share a fingerprint',
  {
    todo: 'Known defect: normalizeSelector strips nth-of-type unconditionally, '
      + 'so positionally-distinguished siblings collapse into one cluster with '
      + 'inflated occurrence counts. Fixed by the shared fingerprint function '
      + 'in phase 2 build step 3 (docs/2026-09-08-phase-2-multipage-design.md), '
      + 'which also reconciles this with capture.js fingerprintSelector.',
  },
  () => {
    // Here the nth-of-type IS the only thing telling the two apart: no
    // classes, different list items, genuinely different defects.
    const a = normalizeSelector('li:nth-of-type(3) a');
    const b = normalizeSelector('li:nth-of-type(7) a');
    assert.notEqual(a, b);
  },
);

test('normalizeSelector is idempotent', () => {
  const once = normalizeSelector('ul.nav > li:nth-of-type(2) > a');
  assert.equal(normalizeSelector(once), once);
});
