'use strict';

// The W3C before/after demo as an oracle.
//
//   npm run test:w3c
//
// w3.org/WAI/demos/bad/ publishes the same page twice: `before/` with
// deliberate defects and `after/` remediated. That gives us a pass path
// and a fail path we did not author, maintained by the people who wrote
// the guidelines. If our tool stops finding the planted defects, or
// starts finding defects in the remediated page, something is wrong with
// us rather than with them.
//
// This suite hits the network, so it lives outside `npm test` and is run
// deliberately. It is also the one suite that can break because someone
// else edited a page — when it fails, check the page before the code.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const CAPTURE = path.join(ROOT, 'scripts', 'capture.js');

const BEFORE_URL = 'https://www.w3.org/WAI/demos/bad/before/home.html';
const AFTER_URL = 'https://www.w3.org/WAI/demos/bad/after/home.html';

// Defects planted in `before/` that the remediation fixes. Each is a
// rule axe implements against a specific criterion, so a regression here
// means our capture stopped seeing something it used to see.
const FIXED_BY_REMEDIATION = [
  'image-alt', // SC 1.1.1
  'color-contrast', // SC 1.4.3
  'link-name', // SC 2.4.4 / 4.1.2
  'html-has-lang', // SC 3.1.1
  'select-name', // SC 4.1.2
  'p-as-heading', // SC 1.3.1, experimental
];

let workDir;
let before;
let after;
let reachable = true;

function runCapture(url, outputDir) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CAPTURE, url, outputDir]);
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.stdout.on('data', () => {});
    child.on('close', (status) => resolve({ status, stderr }));
  });
}

async function captureDemo(url, name) {
  const dir = path.join(workDir, name);
  const result = await runCapture(url, dir);
  if (result.status !== 0) {
    reachable = false;
    return null;
  }
  return JSON.parse(fs.readFileSync(path.join(dir, 'axe.json'), 'utf8'));
}

function violatedRules(axe) {
  return new Set(axe.violations.map((v) => v.id));
}

test.before(async () => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wcag-audit-w3c-'));
  before = await captureDemo(BEFORE_URL, 'before');
  after = await captureDemo(AFTER_URL, 'after');
}, { timeout: 180000 });

test.after(() => {
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

function requireReachable() {
  if (!reachable || !before || !after) {
    assert.fail('could not reach w3.org — this suite needs the network');
  }
}

test('the demo pages are both capturable', () => {
  requireReachable();
  assert.ok(before.violations, 'before/ produced no axe results');
  assert.ok(after.violations, 'after/ produced no axe results');
});

test('the tool finds the defects W3C planted in before/', () => {
  requireReachable();
  const violated = violatedRules(before);
  const missed = FIXED_BY_REMEDIATION.filter((rule) => !violated.has(rule));
  assert.deepEqual(missed, [], 'planted defects our capture no longer reports');
});

test('the tool clears every one of those on the remediated page', () => {
  requireReachable();
  const violated = violatedRules(after);
  const falsePositives = FIXED_BY_REMEDIATION.filter((rule) => violated.has(rule));
  assert.deepEqual(falsePositives, [], 'defects reported on a page W3C remediated');
});

test('the remediated page is unambiguously cleaner', () => {
  requireReachable();
  assert.ok(
    after.violations.length < before.violations.length,
    `after (${after.violations.length}) should violate fewer rules than before (${before.violations.length})`,
  );
});

test('what remains on the remediated page is only what postdates it', () => {
  requireReachable();
  const violated = [...violatedRules(after)].sort();
  // The demo was remediated against WCAG 2.0 AA. color-contrast-enhanced
  // is AAA, target-size is a 2.2 criterion that did not exist when the
  // demo was written, and landmark-one-main and region are axe
  // best-practice rules mapped to no criterion at all — run-audit lists
  // those under unmappedAxeViolations rather than failing a criterion.
  // A new id appearing here is either a real regression in our capture
  // or W3C editing the page; check the page first.
  assert.deepEqual(violated, [
    'color-contrast-enhanced',
    'landmark-one-main',
    'region',
    'target-size',
  ]);
});

test('the AAA rules we force-enable run against both pages', () => {
  requireReachable();
  [before, after].forEach((axe, i) => {
    const executed = new Set([
      ...axe.violations, ...axe.passes, ...axe.incomplete, ...axe.inapplicable,
    ].map((r) => r.id));
    assert.ok(
      executed.has('color-contrast-enhanced'),
      `color-contrast-enhanced did not execute on ${i === 0 ? 'before' : 'after'}/`,
    );
  });
});
