# wcag-audit

A repeatable WCAG 2.2 audit routine for web properties. Runs against a single public page and produces both a findings report and a VPAT-shaped Accessibility Conformance Report; whole-site crawling and cross-run statistics come later. Every verdict traces back to a W3C source: an ACT rule where one exists, a house procedure citing the Understanding doc where one doesn't.

## How it works

Three layers:

1. **Registry** (`registry/`) — the W3C data. `fetch-sources.js` pulls the official machine-readable WCAG 2.2 criteria and ACT rules, normalizes them, and diffs on re-run so the registry stays current. `checks-map.json` assigns each of the 87 success criteria an evaluation method: `partial` (axe-core catches some failures but a clean result is never a pass) or `judgment` (manual procedure only). No criterion is treated as fully automatable — axe silence only means axe silence.
2. **Capture** (`scripts/`) — deterministic evidence. `capture.js` loads the page in Playwright, runs axe-core, and writes an evidence bundle (DOM, screenshots at several widths and zooms, tab-order trace, page metadata). `run-audit.js` builds the run record and fills automated verdicts.
3. **Judgment** (`.claude/skills/wcag-audit/`) — Claude evaluates the remaining criteria in groups (content, structure, keyboard, forms, visual, media, behavior) following the procedure named in the checks map, then `report.js` renders the markdown report.

## Running an audit

In a Claude Code session in this repo:

```
/wcag-audit https://example.com/
```

Or the pieces by hand:

```
node registry/fetch-sources.js          # refresh W3C data, report changes
node scripts/run-audit.js <url>         # capture + automated verdicts
node scripts/report.js <run-dir>        # render report from run.json
```

To turn a completed run into an Accessibility Conformance Report in VPAT 2.5Rev shape:

```
node scripts/acr.js <run-dir>
```

Criteria the audit couldn't settle are marked Not Evaluated rather than given a conformance term they haven't earned, and any report containing one is labelled a draft and exits non-zero. A single-page audit can't support a product-level claim, and the report says so.

Every command, its flags, what it writes, and how to tell it worked: [docs/commands.md](docs/commands.md).

Run records accumulate in `reports/<property-slug>/runs/<timestamp>/` — that history is the basis for later statistics and differential reporting. `reports/` is gitignored; it's local output, not checked-in source.

The property slug comes from the hostname unless you pass `--property`. Two pages on one host share a property directory, which is usually what you want; pass `--property` when auditing a distinct property that happens to live on a shared host (the W3C demo pages under `w3.org`, for instance).

## Testing

```
npm test
```

Offline and fast: no network, no browser, no new dependencies (`node:test` and `node:assert` are built in). Three things are covered.

Registry invariants check that the W3C data and the hand-maintained checks map haven't drifted apart — 87 criteria, 94 ACT rules, every procedure ref resolving, every axe rule id real, every evidence file declared. A failure here means running `node registry/fetch-sources.js`, reading what changed, and updating `checks-map.json` to match.

Verdict assignment covers each branch of `buildCriterionEntry` against canned axe results, including the rule that gives the tool its credibility: a clean axe result becomes `pending-judgment`, never `pass`.

Report rendering is a golden-file comparison against `test/golden/report-all-verdicts.md`, rendered from a fixture run record that exercises all six verdicts. After an intentional wording change, regenerate it with the command in the header of `test/report-render.test.js` and read the diff before committing.

Two slower suites run on demand rather than in that loop.

```
npm run test:capture    # ~15s, drives a browser against local fixture pages
npm run test:w3c        # ~15s, needs the network
npm run test:all        # all three
```

`test:capture` serves three fixture pages from loopback — one with planted defects, one clean control, one deliberately blank — and runs the real capture against them. It checks the things a browser is needed to check: that every emitted selector resolves to exactly one element, that sibling links distinguished only by position get distinct selectors, that the pointer-target inventory sees a `span[role=button]` the tab walk cannot, that measured border contrast catches a near-white boundary on white, and that screenshots actually rendered. That last one compares distinct byte values in the decompressed PNG against the blank control, because a blank white page also writes a valid, non-empty file.

`test:w3c` uses W3C's own before/after demo as an oracle. The same page is published twice, defective and remediated, by the people who wrote the guidelines. Our tool should find every planted defect in `before/` and none of them in `after/`. What remains on the remediated page is `color-contrast-enhanced` (AAA), `target-size` (a 2.2 criterion postdating the demo), and two axe best-practice rules mapped to no criterion. This is the one suite that can fail because someone else edited a page: check the page before the code.

### Scoring the judgment pass

The judgment pass is an LLM, so it can't be asserted on. It can be scored:

```
node scripts/eval-judgment.js <run-dir> test/fixtures/gold/defects.json
```

Gold-standard verdicts for a page live in `test/fixtures/gold/`, each with the reasoning behind it. The scorer keeps the error types apart, because they aren't equally bad. A false pass puts a conformance claim behind something broken, and it's the only outcome that exits non-zero. A false fail wastes remediation effort. A deferral — `needs-review` where the gold decided — is a miss but not a lie, and the skill explicitly prefers it to a wrong verdict, so the scorer doesn't punish it as one. Overreach is the opposite: deciding where the evidence doesn't support a decision.

Two honest limits. The gold file for `defects.html` was written by whoever planted the defects, so it records intent rather than independent review; it's marked `provisional` until someone checks it. And a judgment pass run by a session that has read the gold file scores itself, which measures nothing. To date the scorer has only been run against the automated layer, where it agrees with gold on all four criteria axe decided.

## Authoritative sources

| Source | Role |
|---|---|
| [WCAG 2.2 machine-readable data](https://www.w3.org/WAI/WCAG22/wcag.json) | Criteria registry (87 SCs, all levels, with techniques) |
| [ACT rules mapping](https://raw.githubusercontent.com/w3c/wcag-act-rules/main/wcag-mapping.json) | Formal test procedures (94 rules covering 39 SCs) |
| [ACT Rules Format 1.1](https://www.w3.org/TR/act-rules-format/) | Shape of our house procedures for uncovered SCs |
| [Understanding WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/) | Judgment guidance per criterion |
| [Techniques for WCAG 2.2](https://www.w3.org/WAI/WCAG22/Techniques/) | Remedy citations in findings |
| [ARIA APG](https://www.w3.org/WAI/ARIA/apg/) | Remedy patterns for interactive components |
| [WCAG-EM 2.0](https://www.w3.org/TR/WCAG-EM/) (W3C Group Note, 23 July 2026) | Methodology for the whole-site phase |
| [VPAT 2.5Rev](https://www.itic.org/policy/accessibility/vpat) | Shape of the Accessibility Conformance Report |

Docs: [plan](plan.md) (where things stand and what's next), [phase 1 design](docs/2026-07-02-wcag-audit-design.md) (including what's deliberately out of scope), [phase 2 whole-site design](docs/2026-09-08-phase-2-multipage-design.md), and [commands](docs/commands.md).

## License

The code is ISC – see [LICENSE](LICENSE).

`registry/criteria.json` and `registry/act-rules.json` hold material copied from W3C documents, which stays under the [W3C Document License](https://www.w3.org/copyright/document-license-2023/). Each file carries its own copy of the notice:

- Copyright © 2020-2024 World Wide Web Consortium. This software includes material copied from or derived from [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/), W3C Recommendation.
- Copyright © 2026 World Wide Web Consortium. This software includes material copied from or derived from the [ACT Rules for WCAG](https://www.w3.org/WAI/standards-guidelines/act/rules/).

W3C does not endorse this project.
