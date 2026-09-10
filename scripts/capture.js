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

// axe-core excludes two kinds of rules from a plain `.analyze()` call:
// rules tagged 'experimental' or 'deprecated' (Audit._init sets
// tagExclude = ['experimental', 'deprecated']), and five specific rules
// shipped with `enabled: false` in their metadata regardless of tag
// (color-contrast-enhanced, target-size, identical-links-same-purpose,
// meta-refresh-no-exceptions, audio-caption — mostly AAA rules disabled
// by default so they don't duplicate/conflict with their AA sibling).
// This tool claims all three levels, so we enable the ones that map to
// real WCAG 2.2 criteria. Passing `options.rules[id].enabled = true`
// force-enables a rule regardless of tagExclude (axe checks per-rule
// options before tag matching) without disturbing any other rule's
// default state.
const AAA_AND_DISABLED_BY_DEFAULT_RULES = {
  'color-contrast-enhanced': { enabled: true }, // SC 1.4.6 Contrast (Enhanced), AAA
  'identical-links-same-purpose': { enabled: true }, // SC 2.4.9 Link Purpose (Link Only), AAA
  'meta-refresh-no-exceptions': { enabled: true }, // SC 2.2.4 Interruptions / 3.2.5 Change on Request, AAA
  'target-size': { enabled: true }, // SC 2.5.8 Target Size (Minimum), AA — disabled by default upstream
  // audio-caption deliberately NOT enabled: axe-core also tags it
  // 'deprecated' (superseded by more specific caption rules).
};

// 'experimental' tagged rules axe ships enabled (enabled !== false in
// metadata) but excludes from default runs via tagExclude. These map to
// real criteria and are worth the coverage, but axe's own docs describe
// experimental rules as less battle-tested / more prone to false
// positives, so their results are marked distinctly below
// (axeResults.experimentalRuleIds) rather than trusted at the same
// confidence as stable rules.
const EXPERIMENTAL_RULES = {
  'css-orientation-lock': { enabled: true }, // SC 1.3.4 Orientation
  'focus-order-semantics': { enabled: true }, // SC 2.4.3 Focus Order
  'hidden-content': { enabled: true }, // informational, not itself an SC
  'label-content-name-mismatch': { enabled: true }, // SC 2.5.3 Label in Name
  'p-as-heading': { enabled: true }, // SC 1.3.1 Info and Relationships
  'table-fake-caption': { enabled: true }, // SC 1.3.1 Info and Relationships
  'td-has-header': { enabled: true }, // SC 1.3.1 Info and Relationships
};

const AXE_RULE_OPTIONS = { rules: { ...AAA_AND_DISABLED_BY_DEFAULT_RULES, ...EXPERIMENTAL_RULES } };
const EXPERIMENTAL_RULE_IDS = Object.keys(EXPERIMENTAL_RULES);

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

async function installPageHelpers(page) {
  // Shared browser-side helpers, installed once per page load and reused
  // by captureTabOrder, capturePageMeta, and capturePointerTargets so the
  // selector/contrast logic exists in exactly one place. Nothing here
  // survives a navigation — call again after any page.goto.
  await page.evaluate(() => {
    const cssEscape = (value) => (window.CSS && CSS.escape
      ? CSS.escape(value)
      : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&'));

    // Class/id-based selector for one node, no positional (nth-*)
    // component — used as a building block for both selector fields
    // below, not emitted directly (a bare class selector isn't reliably
    // unique; see uniqueSelector/fingerprintSelector).
    const classSelector = (node) => {
      if (node.id) return `#${cssEscape(node.id)}`;
      const tag = node.tagName.toLowerCase();
      const classes = Array.from(node.classList || [])
        .filter(Boolean)
        .map((c) => `.${cssEscape(c)}`)
        .join('');
      return classes ? `${tag}${classes}` : tag;
    };

    // A selector guaranteed to resolve to exactly this node on this
    // page: walks up to the nearest id'd ancestor (or the document
    // root), building an :nth-child chain at each level. Verified by
    // run-audit-time tooling to resolve to exactly one element — do not
    // replace with a class-only selector, which can collide (two navs
    // with the same link classes, etc).
    const uniqueSelector = (node) => {
      const parts = [];
      let el = node;
      while (el && el.nodeType === 1) {
        if (el.id) {
          parts.unshift(`#${cssEscape(el.id)}`);
          break;
        }
        const parent = el.parentElement;
        if (!parent) {
          parts.unshift(el.tagName.toLowerCase());
          break;
        }
        const siblings = Array.from(parent.children);
        const idx = siblings.indexOf(el) + 1;
        parts.unshift(`${el.tagName.toLowerCase()}:nth-child(${idx})`);
        el = parent;
      }
      return parts.join(' > ');
    };

    // A normalized, class/id-based selector with no nth-child — the
    // fingerprint half of the pair. Deliberately NOT guaranteed unique
    // on a single page: two instances of the same component (e.g. two
    // plain <a> nav links) are meant to produce the same fingerprint so
    // a later cross-page phase can cluster them as one fix. Pairs the
    // element with its parent's class selector for a little more
    // specificity than the bare tag, mirroring the
    // `nav.site-menu>a.dropdown-toggle` shape from the design doc.
    const fingerprintSelector = (node) => {
      const self = classSelector(node);
      const parent = node.parentElement;
      if (!parent) return self;
      return `${classSelector(parent)} > ${self}`;
    };

    // --- contrast math (WCAG relative luminance / contrast ratio) ---

    const parseColor = (str) => {
      if (!str) return null;
      const m = str.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const parts = m[1].split(',').map((s) => parseFloat(s.trim()));
      if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null;
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    };

    const relLuminance = (c) => {
      const chan = (v) => {
        const cs = v / 255;
        return cs <= 0.03928 ? cs / 12.92 : ((cs + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * chan(c.r) + 0.7152 * chan(c.g) + 0.0722 * chan(c.b);
    };

    const contrastRatio = (c1, c2) => {
      const l1 = relLuminance(c1);
      const l2 = relLuminance(c2);
      const lighter = Math.max(l1, l2);
      const darker = Math.min(l1, l2);
      return (lighter + 0.05) / (darker + 0.05);
    };

    // Alpha-composite a (possibly translucent) foreground color over an
    // opaque background color.
    const compositeOver = (fg, bg) => ({
      r: fg.a * fg.r + (1 - fg.a) * bg.r,
      g: fg.a * fg.g + (1 - fg.a) * bg.g,
      b: fg.a * fg.b + (1 - fg.a) * bg.b,
    });

    // Walk up from node's parent looking for the first ancestor with an
    // opaque background color. This is an approximation — it doesn't
    // account for background images/gradients, so callers get
    // `assumed: true` when no explicit opaque background was found
    // (defaults to white) and should treat the resulting ratio as a
    // lower-confidence estimate, not a precise measurement.
    const effectiveBackground = (node) => {
      let el = node.parentElement;
      while (el) {
        const bg = parseColor(getComputedStyle(el).backgroundColor);
        if (bg && bg.a > 0.99) return { color: bg, assumed: false };
        el = el.parentElement;
      }
      return { color: { r: 255, g: 255, b: 255, a: 1 }, assumed: true };
    };

    window.__wcagHelpers = {
      cssEscape,
      classSelector,
      uniqueSelector,
      fingerprintSelector,
      parseColor,
      relLuminance,
      contrastRatio,
      compositeOver,
      effectiveBackground,
    };
  });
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

        const { uniqueSelector, fingerprintSelector } = window.__wcagHelpers;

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
            selector: uniqueSelector(node),
            fingerprintSelector: fingerprintSelector(node),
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
              step: {
                ...describe(lastFocusIn), focusVisible: null, obscured: false, focusIndicatorContrast: null, focusLost: true,
              },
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

        // focusIndicatorContrast (SC 1.4.11 non-text contrast, applied
        // to the focus indicator itself): only measured when the
        // visible mechanism is an outline — box-shadow-based indicators
        // can layer multiple colors and aren't reliably parseable from
        // computed style, so those stay null and need a human look.
        let focusIndicatorContrast = null;
        const outlineWidthPx = parseFloat(focusedSnapshot.outlineWidth) || 0;
        if (focusVisible && focusedSnapshot.outlineStyle !== 'none' && outlineWidthPx > 0) {
          const { parseColor, effectiveBackground, compositeOver, contrastRatio } = window.__wcagHelpers;
          const outlineColor = parseColor(focusedSnapshot.outlineColor);
          if (outlineColor && outlineColor.a > 0) {
            const bg = effectiveBackground(el);
            const composited = compositeOver(outlineColor, bg.color);
            focusIndicatorContrast = {
              mechanism: 'outline',
              ratio: Math.round(contrastRatio(composited, bg.color) * 100) / 100,
              backgroundAssumed: bg.assumed,
            };
          }
        }

        return {
          kind: 'step',
          step: { ...describe(el), focusVisible, obscured, focusIndicatorContrast },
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
    const { uniqueSelector: selectorFor } = window.__wcagHelpers;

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

// Pointer-target inventory (SC 2.5.5, 2.5.8, and a slice of 1.4.11):
// the tab-order trace only walks keyboard-focusable elements, but
// target size and component-boundary contrast apply to any pointer
// target, focusable or not (a large fraction of touch/click targets —
// custom checkboxes, non-focusable clickable divs with role=button,
// etc — never appear in a tab trace at all). This is a broader,
// focus-independent sweep over common interactive selectors with
// bounding boxes and, where a visible border exists, a measured
// border-vs-background contrast ratio (see effectiveBackground's
// caveats in installPageHelpers — it's an approximation, not exact).
async function capturePointerTargets(page) {
  return page.evaluate(() => {
    const {
      uniqueSelector, fingerprintSelector, parseColor, effectiveBackground, compositeOver, contrastRatio,
    } = window.__wcagHelpers;

    const SELECTOR = [
      'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea', 'summary', 'label',
      '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]',
      '[role="tab"]', '[role="menuitem"]', '[onclick]', '[tabindex]:not([tabindex="-1"])',
    ].join(', ');

    const seen = new Set();
    const targets = [];

    document.querySelectorAll(SELECTOR).forEach((node) => {
      if (seen.has(node)) return;
      seen.add(node);

      const cs = getComputedStyle(node);
      if (cs.visibility === 'hidden' || cs.display === 'none') return;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      // Component-boundary contrast (SC 1.4.11): only the top border is
      // measured (most controls use a uniform border on all sides;
      // measuring one side keeps this simple and is noted as such).
      let border = null;
      const borderWidth = parseFloat(cs.borderTopWidth) || 0;
      if (borderWidth > 0 && cs.borderTopStyle !== 'none') {
        const borderColor = parseColor(cs.borderTopColor);
        if (borderColor && borderColor.a > 0) {
          const bg = effectiveBackground(node);
          const composited = compositeOver(borderColor, bg.color);
          border = {
            widthPx: Math.round(borderWidth * 10) / 10,
            color: cs.borderTopColor,
            contrastRatio: Math.round(contrastRatio(composited, bg.color) * 100) / 100,
            backgroundAssumed: bg.assumed,
          };
        }
      }

      targets.push({
        selector: uniqueSelector(node),
        fingerprintSelector: fingerprintSelector(node),
        tag: node.tagName.toLowerCase(),
        role: node.getAttribute('role'),
        tabbable: node.tabIndex >= 0,
        boundingBox: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        border,
      });
    });

    return targets;
  });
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

    // Install the shared selector/contrast helpers used by the tab-order
    // trace, page-meta capture, and pointer-target inventory below.
    await installPageHelpers(page);

    // 1. axe-core results — default rules, no WCAG tag restriction, plus
    // the AAA/disabled-by-default and experimental rules enabled above
    // (see AXE_RULE_OPTIONS). experimentalRuleIds is attached so
    // downstream consumers (run-audit.js, the judgment pass) can tell
    // those results apart and not over-trust them.
    const axeResults = await new AxeBuilder({ page }).options(AXE_RULE_OPTIONS).analyze();
    axeResults.experimentalRuleIds = EXPERIMENTAL_RULE_IDS;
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

    // 10. pointer-target inventory (SC 2.5.5, 2.5.8, part of 1.4.11) —
    // broader than the tab-order trace: covers any pointer target,
    // not just keyboard-focusable ones.
    const pointerTargets = await capturePointerTargets(page);
    writeJson(outputDir, 'pointer-targets.json', { url: page.url(), targets: pointerTargets });

    // Console summary
    const violations = axeResults.violations ? axeResults.violations.length : 0;
    const passes = axeResults.passes ? axeResults.passes.length : 0;
    const incomplete = axeResults.incomplete ? axeResults.incomplete.length : 0;
    log('--- summary ---');
    log(`axe: ${violations} violations, ${passes} passes, ${incomplete} incomplete`);
    log(`tab stops: ${tabOrder.steps.length} (cycled=${tabOrder.cycled}, capped=${tabOrder.capped}, focusLost=${tabOrder.focusLost})`);
    log(`headings: ${pageMeta.headings.length}`);
    log(`landmarks: ${pageMeta.landmarks.length}`);
    log(`pointer targets: ${pointerTargets.length}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  process.stderr.write(`capture.js failed: ${err && err.message ? err.message : err}\n`);
  process.exitCode = 1;
});
