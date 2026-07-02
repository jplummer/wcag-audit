#!/usr/bin/env node
'use strict';

// capture.js — Playwright evidence bundle for a single URL.
//
// Usage: node scripts/capture.js <url> <output-dir>
//
// Loads the URL in headless chromium, runs axe-core, and writes a fixed
// set of evidence files into <output-dir>. File names are binding: they
// are referenced by registry/checks-map.json (evidenceFiles).

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { AxeBuilder } = require('@axe-core/playwright');

const NAV_TIMEOUT_MS = 15000;
const FALLBACK_SETTLE_MS = 3000;
const SETTLE_MS = 1000;
const TAB_CAP = 200;

const TEXT_SPACING_CSS = `
  * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-bottom: 2em !important; }
`;

function log(message) {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function writeJson(outputDir, filename, data) {
  const filePath = path.join(outputDir, filename);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  log(`wrote ${filename}`);
}

async function loadPage(page, url) {
  // Try networkidle first; if it times out, fall back to 'load' + a
  // fixed settle delay rather than failing the whole capture.
  let loadFallback = false;
  let response;
  try {
    response = await page.goto(url, { waitUntil: 'networkidle', timeout: NAV_TIMEOUT_MS });
  } catch (err) {
    loadFallback = true;
    response = await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    await page.waitForTimeout(FALLBACK_SETTLE_MS);
  }
  return { response, loadFallback };
}

async function captureTabOrder(page) {
  // Focus the body, then repeatedly press Tab, recording the newly
  // focused element's accessibility-relevant properties at each stop.
  //
  // Browser-side trace state lives on window.__wcagTabTrace:
  // - firstEl: the first traced element, so "did focus cycle back to the
  //   start" is checked by DOM identity, not by comparing generated
  //   selector strings (nth-of-type selectors are not globally unique).
  // - seen: WeakSet-like Set of every traced element (loop guard).
  // - els: traced elements in order; capturePageMeta reads the first 3
  //   for skip-link detection.
  // - lastFocusIn: target of the most recent focus event, captured at
  //   the document level in the capture phase. Elements with
  //   onfocus="blur()" never show up as document.activeElement by the
  //   time we look — and when the blur happens synchronously inside the
  //   focus handler, Chromium does not fire focusin at all — but the
  //   capture-phase focus event reaches the document listener before
  //   the element's own handler runs, so we still record them.
  await page.evaluate(() => {
    window.__wcagTabTrace = { firstEl: null, seen: new Set(), els: [], lastFocusIn: null };
    document.addEventListener('focus', (event) => {
      const t = event.target;
      if (t && t !== document.body && t !== document.documentElement) {
        window.__wcagTabTrace.lastFocusIn = t;
      }
    }, true);
    if (document.body) document.body.focus();
  });

  const steps = [];
  let cycled = false;
  let capped = false;
  let focusLost = false;
  let consecutiveNoProgress = 0;

  for (let i = 0; i < TAB_CAP; i += 1) {
    await page.keyboard.press('Tab');

    let result;
    try {
      // eslint-disable-next-line no-await-in-loop
      result = await page.evaluate(() => {
        const trace = window.__wcagTabTrace;
        const lastFocusIn = trace.lastFocusIn;
        trace.lastFocusIn = null;

        const cssEscape = (value) => (window.CSS && CSS.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&'));

        const selectorFor = (node) => {
          if (node.id) return `#${cssEscape(node.id)}`;
          const tag = node.tagName.toLowerCase();
          const classes = Array.from(node.classList || [])
            .filter(Boolean)
            .map((c) => `.${cssEscape(c)}`)
            .join('');
          if (classes) return `${tag}${classes}`;
          // Last resort: tag + :nth-of-type among siblings of same tag.
          const parent = node.parentElement;
          if (!parent) return tag;
          const siblings = Array.from(parent.children).filter((n) => n.tagName === node.tagName);
          const idx = siblings.indexOf(node) + 1;
          return `${tag}:nth-of-type(${idx})`;
        };

        const accessibleName = (node) => {
          const ariaLabel = node.getAttribute('aria-label');
          if (ariaLabel) return ariaLabel.trim().slice(0, 80);
          const labelledby = node.getAttribute('aria-labelledby');
          if (labelledby) {
            const text = labelledby
              .split(/\s+/)
              .map((id) => {
                const ref = document.getElementById(id);
                return ref ? ref.textContent : '';
              })
              .join(' ')
              .trim();
            if (text) return text.slice(0, 80);
          }
          const alt = node.getAttribute('alt');
          if (alt) return alt.trim().slice(0, 80);
          const text = (node.textContent || '').trim();
          if (text) return text.slice(0, 80);
          // Fallback: a child image's alt names the element (common for
          // image links: <a><img alt="..."></a>).
          const imgAlt = Array.from(node.querySelectorAll('img[alt]'))
            .map((img) => (img.getAttribute('alt') || '').trim())
            .find(Boolean);
          if (imgAlt) return imgAlt.slice(0, 80);
          return '';
        };

        // Static (focus-independent) description of an element.
        const describe = (node) => {
          const rect = node.getBoundingClientRect();
          return {
            selector: selectorFor(node),
            tag: node.tagName.toLowerCase(),
            role: node.getAttribute('role'),
            name: accessibleName(node),
            text: (node.textContent || '').trim().slice(0, 80),
            boundingBox: {
              x: Math.round(rect.x),
              y: Math.round(rect.y),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
          };
        };

        const el = document.activeElement;
        const focusIsOnPage = el && el !== document.body && el !== document.documentElement;

        if (!focusIsOnPage) {
          // Focus fell back to body/html. If a focusin fired for a new
          // element this press, that element grabbed focus and then lost
          // it (e.g. onfocus="blur()") — record it, without a
          // focused-state style measurement (it cannot hold focus).
          if (lastFocusIn && !trace.seen.has(lastFocusIn)) {
            trace.seen.add(lastFocusIn);
            trace.els.push(lastFocusIn);
            return {
              kind: 'focusLost',
              step: { ...describe(lastFocusIn), focusVisible: null, obscured: false, focusLost: true },
            };
          }
          // No new element reached: either there are no focusables at
          // all, or tabbing is stalled on body.
          return { kind: 'noProgress' };
        }

        if (!trace.firstEl) {
          trace.firstEl = el;
        } else if (el === trace.firstEl) {
          return { kind: 'cycled' };
        } else if (trace.seen.has(el)) {
          // Re-traced a non-first element: loop guard, stop the trace.
          return { kind: 'repeat' };
        }
        trace.seen.add(el);
        trace.els.push(el);

        // focusVisible: compare focused-state computed style against
        // blurred-state computed style for outline/box-shadow/border/bg.
        const styleSnapshot = () => {
          const cs = window.getComputedStyle(el);
          return {
            outlineWidth: cs.outlineWidth,
            outlineStyle: cs.outlineStyle,
            outlineColor: cs.outlineColor,
            boxShadow: cs.boxShadow,
            borderColor: cs.borderColor,
            backgroundColor: cs.backgroundColor,
          };
        };

        const focusedSnapshot = styleSnapshot();
        el.blur();
        const blurredSnapshot = styleSnapshot();
        el.focus({ preventScroll: true });

        const focusVisible = Object.keys(focusedSnapshot).some(
          (key) => focusedSnapshot[key] !== blurredSnapshot[key],
        );

        // obscured: hit-test the element's visual center.
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        const obscured = !(hit === el || el.contains(hit) || (hit && hit.contains(el)));

        return {
          kind: 'step',
          step: { ...describe(el), focusVisible, obscured },
        };
      });
    } catch (err) {
      steps.push({ step: steps.length + 1, error: String(err && err.message ? err.message : err) });
      continue;
    }

    if (result.kind === 'cycled') {
      // Focus returned to the first traced element: full cycle. Do not
      // record the repeat.
      cycled = true;
      break;
    }
    if (result.kind === 'repeat') {
      // Focus landed on an already-traced (non-first) element — stop to
      // avoid retracing, but this is not a clean cycle.
      break;
    }
    if (result.kind === 'noProgress') {
      // Nothing new reached this press and no focusin fired: focus went
      // to browser chrome (normal wrap) or the page has no focusables.
      // Keep tabbing once — the next press usually re-enters the page —
      // but stop after two consecutive stalls.
      consecutiveNoProgress += 1;
      if (consecutiveNoProgress >= 2) break;
      continue;
    }

    consecutiveNoProgress = 0;
    if (result.kind === 'focusLost') {
      // An element took focus and immediately lost it (onfocus blur);
      // recorded, then the trace continues from where it left off.
      focusLost = true;
    }
    steps.push({ step: steps.length + 1, ...result.step });
  }

  if (!cycled && steps.length >= TAB_CAP) {
    capped = true;
  }

  return { steps, cycled, capped, focusLost };
}

async function capturePageMeta(page, axeVersion, loadFallback) {
  const meta = await page.evaluate(() => {
    const cssEscape = (value) => (window.CSS && CSS.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&'));

    const selectorFor = (node) => {
      if (node.id) return `#${cssEscape(node.id)}`;
      const tag = node.tagName.toLowerCase();
      const classes = Array.from(node.classList || [])
        .filter(Boolean)
        .map((c) => `.${cssEscape(c)}`)
        .join('');
      if (classes) return `${tag}${classes}`;
      const parent = node.parentElement;
      if (!parent) return tag;
      const siblings = Array.from(parent.children).filter((n) => n.tagName === node.tagName);
      const idx = siblings.indexOf(node) + 1;
      return `${tag}:nth-of-type(${idx})`;
    };

    const accessibleName = (node) => {
      const ariaLabel = node.getAttribute('aria-label');
      if (ariaLabel) return ariaLabel.trim();
      const labelledby = node.getAttribute('aria-labelledby');
      if (labelledby) {
        const text = labelledby
          .split(/\s+/)
          .map((id) => {
            const ref = document.getElementById(id);
            return ref ? ref.textContent : '';
          })
          .join(' ')
          .trim();
        if (text) return text;
      }
      return null;
    };

    const title = document.title || '';
    const lang = document.documentElement.getAttribute('lang');
    const viewportMetaEl = document.querySelector('meta[name="viewport"]');
    const viewportMeta = viewportMetaEl ? viewportMetaEl.getAttribute('content') : null;

    const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((h) => ({
      level: Number(h.tagName.slice(1)),
      text: (h.textContent || '').trim().slice(0, 200),
      selector: selectorFor(h),
    }));

    const implicitTags = { header: 'banner', nav: 'navigation', main: 'main', footer: 'contentinfo', aside: 'complementary' };
    const explicitRoles = ['banner', 'navigation', 'main', 'contentinfo', 'complementary', 'search', 'region', 'form'];

    const landmarkEls = new Set();
    Object.keys(implicitTags).forEach((tag) => {
      document.querySelectorAll(tag).forEach((el) => landmarkEls.add(el));
    });
    explicitRoles.forEach((role) => {
      document.querySelectorAll(`[role="${role}"]`).forEach((el) => landmarkEls.add(el));
    });

    const landmarks = Array.from(landmarkEls).map((el) => {
      const explicitRole = el.getAttribute('role');
      const role = explicitRole || implicitTags[el.tagName.toLowerCase()];
      return {
        role,
        label: accessibleName(el),
        selector: selectorFor(el),
      };
    });

    // Skip links: same-page anchor links (#...) within the first 3 tab
    // stops (from the tab-order trace run earlier in this session), or
    // whose text matches /skip/i. Falls back to the first 3 anchors in
    // DOM order if no trace data is available.
    const tracedEls = window.__wcagTabTrace && window.__wcagTabTrace.els;
    const firstStops = tracedEls
      ? tracedEls.slice(0, 3)
      : Array.from(document.querySelectorAll('a[href]')).slice(0, 3);
    const skipLinks = [];
    Array.from(document.querySelectorAll('a[href]')).forEach((a) => {
      const href = a.getAttribute('href') || '';
      const text = (a.textContent || '').trim();
      const isSamePageAnchor = href.startsWith('#');
      if (isSamePageAnchor && (firstStops.includes(a) || /skip/i.test(text))) {
        skipLinks.push({ text, href });
      }
    });

    return { title, lang, viewportMeta, headings, landmarks, skipLinks };
  });

  return {
    url: page.url(),
    title: meta.title,
    lang: meta.lang,
    viewportMeta: meta.viewportMeta,
    headings: meta.headings,
    landmarks: meta.landmarks,
    skipLinks: meta.skipLinks,
    capturedAt: new Date().toISOString(),
    toolVersions: {
      playwright: require('playwright/package.json').version,
      'axe-core': axeVersion,
    },
    ...(loadFallback ? { loadFallback: true } : {}),
  };
}

async function main() {
  const [, , url, outputDir] = process.argv;
  if (!url || !outputDir) {
    fail('Usage: node scripts/capture.js <url> <output-dir>');
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  try {
    const { response, loadFallback } = await loadPage(page, url);

    // Throw (not process.exit) so the finally clause still closes the
    // browser; the catch-all at the bottom sets the exit code.
    if (!response) {
      throw new Error(`Navigation to ${url} failed: no response received.`);
    }
    const status = response.status();
    if (status < 200 || status >= 400) {
      throw new Error(`Navigation to ${url} failed: final response status ${status}.`);
    }

    fs.mkdirSync(outputDir, { recursive: true });

    // Let the page settle after networkidle (or after the load fallback,
    // where a longer settle already ran).
    await page.waitForTimeout(SETTLE_MS);

    // 1. axe-core results — default rules, no WCAG tag restriction.
    const axeResults = await new AxeBuilder({ page }).analyze();
    writeJson(outputDir, 'axe.json', axeResults);

    // 2. rendered DOM
    const domHtml = await page.content();
    fs.writeFileSync(path.join(outputDir, 'dom.html'), domHtml);
    log('wrote dom.html');

    // 3. desktop viewport screenshot
    await page.screenshot({ path: path.join(outputDir, 'screenshot-desktop.png') });
    log('wrote screenshot-desktop.png');

    // 4. full-page screenshot at 1280 width
    await page.screenshot({ path: path.join(outputDir, 'screenshot-full.png'), fullPage: true });
    log('wrote screenshot-full.png');

    // 5. reflow test: full-page screenshot at 320w viewport (SC 1.4.10)
    await page.setViewportSize({ width: 320, height: 800 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outputDir, 'screenshot-320w.png'), fullPage: true });
    log('wrote screenshot-320w.png');

    // Restore the standard viewport before subsequent captures.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(300);

    // 6. 200% zoom screenshot. CDP setDeviceMetricsOverride + CSS zoom
    // both approximate real browser zoom; CSS zoom is the simpler,
    // more portable approach and is what we use here (documented per
    // the brief: CSS `zoom` approximates browser zoom, it does not
    // reproduce every UA's native zoom behavior exactly).
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(outputDir, 'screenshot-zoom200.png') });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '';
    });
    log('wrote screenshot-zoom200.png');

    // 7. text-spacing override screenshot (SC 1.4.12)
    const textSpacingStyleTag = await page.addStyleTag({ content: TEXT_SPACING_CSS });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(outputDir, 'screenshot-textspacing.png'), fullPage: true });
    await textSpacingStyleTag.evaluate((el) => el.remove());
    log('wrote screenshot-textspacing.png');

    // 8. tab-order trace (unmodified page, standard viewport)
    const tabOrder = await captureTabOrder(page);
    writeJson(outputDir, 'tab-order.json', {
      url: page.url(),
      steps: tabOrder.steps,
      cycled: tabOrder.cycled,
      capped: tabOrder.capped,
      focusLost: tabOrder.focusLost,
    });

    // 9. page metadata (runs after the tab trace: skip-link detection
    // reads the trace's first tab stops)
    const pageMeta = await capturePageMeta(page, axeResults.testEngine ? axeResults.testEngine.version : null, loadFallback);
    writeJson(outputDir, 'page-meta.json', pageMeta);

    // Console summary
    const violations = axeResults.violations ? axeResults.violations.length : 0;
    const passes = axeResults.passes ? axeResults.passes.length : 0;
    const incomplete = axeResults.incomplete ? axeResults.incomplete.length : 0;
    log('--- summary ---');
    log(`axe: ${violations} violations, ${passes} passes, ${incomplete} incomplete`);
    log(`tab stops: ${tabOrder.steps.length} (cycled=${tabOrder.cycled}, capped=${tabOrder.capped}, focusLost=${tabOrder.focusLost})`);
    log(`headings: ${pageMeta.headings.length}`);
    log(`landmarks: ${pageMeta.landmarks.length}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  process.stderr.write(`capture.js failed: ${err && err.message ? err.message : err}\n`);
  process.exitCode = 1;
});
