'use strict';

// Capture integration tests. These drive a real browser against local
// fixture pages, so they are slower than the unit suite and live behind
// their own script:
//
//   npm run test:capture
//
// No network: the fixture pages are served from loopback on an ephemeral
// port, which also means these tests don't break when a public page is
// edited.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const { startFixtureServer } = require('../helpers/server.js');
const { inspectPng } = require('../helpers/png.js');

const ROOT = path.join(__dirname, '..', '..');
const CAPTURE = path.join(ROOT, 'scripts', 'capture.js');

// Every file capture.js promises to write. The names are binding: the
// checks map and the skill both reference them.
const EVIDENCE_FILES = [
  'axe.json',
  'dom.html',
  'page-meta.json',
  'pointer-targets.json',
  'screenshot-320w.png',
  'screenshot-desktop.png',
  'screenshot-full.png',
  'screenshot-textspacing.png',
  'screenshot-zoom200.png',
  'tab-order.json',
];

let server;
let workDir;
const bundles = {};

// The fixture server runs in this process, so capture.js must be spawned
// asynchronously — a synchronous spawn blocks the event loop that would
// serve the page, and capture times out waiting for a reply from us.
function runCapture(url, outputDir) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CAPTURE, url, outputDir], { encoding: 'utf8' });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.stdout.on('data', () => {});
    child.on('close', (status) => resolve({ status, stderr }));
  });
}

async function capture(page) {
  const outputDir = path.join(workDir, page.replace('.html', ''));
  const result = await runCapture(server.url(page), outputDir);
  assert.equal(result.status, 0, `capture.js failed for ${page}:\n${result.stderr}`);
  return {
    dir: outputDir,
    json: (name) => JSON.parse(fs.readFileSync(path.join(outputDir, name), 'utf8')),
    png: (name) => inspectPng(fs.readFileSync(path.join(outputDir, name))),
    text: (name) => fs.readFileSync(path.join(outputDir, name), 'utf8'),
  };
}

test.before(async () => {
  server = await startFixtureServer();
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wcag-audit-capture-'));
  bundles.defects = await capture('defects.html');
  bundles.clean = await capture('clean.html');
  bundles.blank = await capture('blank.html');
});

test.after(async () => {
  if (server) await server.close();
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

// --- the bundle itself ------------------------------------------------------

test('capture writes every promised evidence file', () => {
  const written = fs.readdirSync(bundles.defects.dir).sort();
  assert.deepEqual(written, EVIDENCE_FILES);
});

test('no evidence file is empty', () => {
  EVIDENCE_FILES.forEach((name) => {
    const { size } = fs.statSync(path.join(bundles.defects.dir, name));
    assert.ok(size > 0, `${name} is empty`);
  });
});

test('capture fails loudly on an unreachable page rather than writing a half bundle', async () => {
  const outputDir = path.join(workDir, 'missing-page');
  const result = await runCapture(server.url('does-not-exist.html'), outputDir);
  // A 404 that still renders HTML is a judgement call for capture.js;
  // what must not happen is a silent success with no evidence.
  if (result.status === 0) {
    const written = fs.readdirSync(outputDir).sort();
    assert.deepEqual(written, EVIDENCE_FILES, 'capture reported success but the bundle is incomplete');
  }
});

// --- screenshots actually rendered ------------------------------------------

test('the desktop screenshot matches the declared 1280x800 viewport', () => {
  const png = bundles.defects.png('screenshot-desktop.png');
  assert.equal(png.width, 1280);
  assert.equal(png.height, 800);
});

test('a rendered page produces a screenshot with real visual variety', () => {
  // The check a file-size assertion cannot make: a blank white page also
  // writes a valid, non-empty PNG.
  const content = bundles.defects.png('screenshot-desktop.png');
  const blank = bundles.blank.png('screenshot-desktop.png');
  assert.ok(
    content.distinctBytes > blank.distinctBytes * 2,
    `content page (${content.distinctBytes} distinct bytes) should be far richer than blank (${blank.distinctBytes})`,
  );
});

test('the blank control really is blank, so the comparison above means something', () => {
  const blank = bundles.blank.png('screenshot-desktop.png');
  assert.ok(blank.distinctBytes < 32, `blank page has ${blank.distinctBytes} distinct bytes`);
});

test('the reflow screenshot is taken at 320px wide when content fits', () => {
  // clean.html is responsive, so a full-page shot at a 320 viewport is
  // 320 wide. A wider image means the content overflowed horizontally —
  // which is the SC 1.4.10 signal, not a capture bug.
  assert.equal(bundles.clean.png('screenshot-320w.png').width, 320);
});

test('the full-page screenshot is taller than the viewport shot', () => {
  const full = bundles.defects.png('screenshot-full.png');
  const desktop = bundles.defects.png('screenshot-desktop.png');
  assert.ok(full.height >= desktop.height);
});

// --- selectors --------------------------------------------------------------

test('every selector capture emits resolves to exactly one element', async () => {
  // The defect that prompted this: two different links both emitted as
  // `a:nth-of-type(1)`. A selector that matches two elements cannot
  // identify a finding, and fingerprints are built on top of it.
  const trace = bundles.defects.json('tab-order.json');
  const targets = bundles.defects.json('pointer-targets.json');

  const selectors = [
    ...trace.steps.map((s) => s.selector),
    ...(Array.isArray(targets) ? targets : targets.targets).map((t) => t.selector),
  ].filter(Boolean);

  assert.ok(selectors.length > 0, 'no selectors to check');

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(server.url('defects.html'));
    const counts = await page.evaluate(
      (list) => list.map((sel) => {
        try {
          return document.querySelectorAll(sel).length;
        } catch (err) {
          return -1;
        }
      }),
      selectors,
    );
    const bad = selectors
      .map((sel, i) => ({ sel, count: counts[i] }))
      .filter((x) => x.count !== 1);
    assert.deepEqual(bad, [], 'selectors that do not resolve to exactly one element');
  } finally {
    await browser.close();
  }
});

test('sibling links distinguished only by position get distinct selectors', () => {
  // defects.html has three <a> in <li> with no classes or ids — the
  // exact shape a tag:nth-of-type fallback collides on.
  const trace = bundles.defects.json('tab-order.json');
  const navLinks = trace.steps.filter((s) => ['One', 'Two', 'Three'].includes((s.name || '').trim()));
  assert.equal(navLinks.length, 3, 'expected the three positional nav links in the trace');
  const selectors = navLinks.map((s) => s.selector);
  assert.equal(new Set(selectors).size, 3, `collided: ${selectors.join(' | ')}`);
});

test('fingerprint selectors carry no positional pseudo-classes', () => {
  // Fingerprints must survive the same component appearing elsewhere on
  // another page, so nth-child/nth-of-type has no place in them.
  const trace = bundles.defects.json('tab-order.json');
  trace.steps.forEach((step) => {
    if (!step.fingerprintSelector) return;
    assert.doesNotMatch(
      step.fingerprintSelector,
      /:nth-(child|of-type)\(/,
      `fingerprintSelector '${step.fingerprintSelector}' is positional`,
    );
  });
});

// --- tab order --------------------------------------------------------------

test('the tab-order trace finds the focusable elements in document order', () => {
  const trace = bundles.defects.json('tab-order.json');
  const names = trace.steps.map((s) => (s.name || '').trim());
  const oneAt = names.indexOf('One');
  const threeAt = names.indexOf('Three');
  assert.ok(oneAt >= 0 && threeAt > oneAt, `nav links out of order: ${names.join(' | ')}`);
  assert.ok(names.some((n) => /Search/i.test(n)), 'submit button missing from the trace');
});

test('each trace step records the geometry and focus data judgment relies on', () => {
  const trace = bundles.defects.json('tab-order.json');
  assert.ok(trace.steps.length > 0);
  trace.steps.forEach((step) => {
    assert.ok(step.boundingBox, `step ${step.step} has no boundingBox`);
    assert.equal(typeof step.focusVisible, 'boolean', `step ${step.step} focusVisible not boolean`);
    assert.equal(typeof step.obscured, 'boolean', `step ${step.step} obscured not boolean`);
  });
});

// --- pointer targets --------------------------------------------------------

function pointerTargets(bundle) {
  const doc = bundle.json('pointer-targets.json');
  return Array.isArray(doc) ? doc : doc.targets;
}

function findTarget(bundle, className) {
  // Class names live in fingerprintSelector; `selector` is a unique
  // nth-child chain, deliberately positional.
  return pointerTargets(bundle).find((t) => (t.fingerprintSelector || '').includes(className));
}

test('the pointer-target inventory finds targets a tab walk cannot see', () => {
  // .fake-button is a span[role=button] with no tabindex: reachable by
  // pointer, invisible to a keyboard walk. Target size applies to it
  // anyway, which is the whole reason this inventory exists.
  const fake = findTarget(bundles.defects, 'fake-button');
  assert.ok(fake, 'the non-focusable pointer target is missing from the inventory');
  assert.equal(fake.tabbable, false);
  assert.ok(fake.boundingBox.width > 0 && fake.boundingBox.height > 0);

  const trace = bundles.defects.json('tab-order.json');
  const inTrace = trace.steps.some((s) => (s.fingerprintSelector || '').includes('fake-button'));
  assert.equal(inTrace, false, 'a keyboard walk should not reach this element — that was the gap');
});

test('the inventory records geometry for the undersized target', () => {
  const tiny = findTarget(bundles.defects, 'tiny-target');
  assert.ok(tiny, 'undersized button missing from the inventory');
  assert.ok(
    tiny.boundingBox.width < 24 && tiny.boundingBox.height < 24,
    `expected a sub-24px target, got ${tiny.boundingBox.width}x${tiny.boundingBox.height}`,
  );
});

test('the inventory measures a faint component boundary for SC 1.4.11', () => {
  // .bordered is a near-white border on white: a real non-text contrast
  // failure, and one no axe rule reports.
  const faint = findTarget(bundles.defects, 'bordered');
  assert.ok(faint && faint.border, 'no border measurement for the faintly bordered field');
  assert.ok(
    faint.border.contrastRatio < 3,
    `expected a sub-3:1 boundary, measured ${faint.border.contrastRatio}`,
  );
  assert.equal(faint.border.backgroundAssumed, false, 'a real background was found, so this is measured not guessed');
});

// --- axe --------------------------------------------------------------------

test('axe finds the planted defects', () => {
  const axe = bundles.defects.json('axe.json');
  const violated = new Set(axe.violations.map((v) => v.id));
  ['image-alt', 'color-contrast'].forEach((rule) => {
    assert.ok(violated.has(rule), `expected an ${rule} violation; got ${[...violated].join(', ')}`);
  });
});

test('axe finds none of those on the control page', () => {
  const axe = bundles.clean.json('axe.json');
  const violated = new Set(axe.violations.map((v) => v.id));
  ['image-alt', 'color-contrast', 'label'].forEach((rule) => {
    assert.ok(!violated.has(rule), `control page should not violate ${rule}`);
  });
});

test('the AAA and experimental rules capture force-enables actually run', () => {
  // axe ships these disabled; if the force-enable regresses, they vanish
  // silently and criteria like 1.4.6 can never resolve.
  const axe = bundles.defects.json('axe.json');
  const executed = new Set([
    ...axe.violations, ...axe.passes, ...axe.incomplete, ...axe.inapplicable,
  ].map((r) => r.id));

  ['color-contrast-enhanced', 'target-size'].forEach((rule) => {
    assert.ok(executed.has(rule), `${rule} did not execute`);
  });
  assert.ok(Array.isArray(axe.experimentalRuleIds) && axe.experimentalRuleIds.length > 0);
});

test('axe passes the 18px target under its spacing exception, so geometry still matters', () => {
  // Worth pinning because it is counter-intuitive and it justifies the
  // pointer-target inventory: axe's target-size rule implements SC 2.5.8
  // including the spacing exception, so an 18px button sitting alone in
  // a paragraph passes. SC 2.5.5 (AAA, 44px) has no such exception and
  // no axe rule at all, so the judgment pass must read the geometry
  // itself. If axe ever starts failing this, the hint for 2.5.5/2.5.8
  // needs revisiting.
  const axe = bundles.defects.json('axe.json');
  const passed = (axe.passes || []).find((r) => r.id === 'target-size');
  assert.ok(passed, 'target-size did not run or did not pass');
  const passedTargets = passed.nodes.map((n) => n.target.join(' '));
  assert.ok(
    passedTargets.some((t) => t.includes('tiny-target')),
    `expected the 18px button among target-size passes: ${passedTargets.join(', ')}`,
  );

  const tiny = findTarget(bundles.defects, 'tiny-target');
  assert.ok(tiny.boundingBox.height < 44, 'the same target is under the AAA bar');
});

// --- page metadata ----------------------------------------------------------

test('page metadata records the title, language, and outline', () => {
  const meta = bundles.defects.json('page-meta.json');
  assert.equal(meta.lang, 'en');
  assert.match(meta.title, /planted defects/i);
  assert.ok(Array.isArray(meta.headings) && meta.headings.length > 0);
});

test('the serialized DOM is the rendered DOM, not the source', () => {
  const dom = bundles.defects.text('dom.html');
  assert.match(dom, /<!DOCTYPE html>/i);
  assert.match(dom, /fake-button/);
});
