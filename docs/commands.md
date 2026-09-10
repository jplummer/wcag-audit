# Commands

Everything runnable in this repo, what it writes, and how to tell it worked. For why the tool is built this way, read the README and the design docs alongside this file.

## Setup, once per machine

```
npm install
npx playwright install chromium
```

`npm install` pulls three dependencies: playwright, axe-core, and the axe/playwright bridge. The second command downloads the browser binary Playwright drives, which npm install does not do on its own. Node 21 or newer, because the test scripts pass a glob to `node --test`.

## The usual path

In a Claude Code session in this repo:

```
/wcag-audit https://example.com/
/wcag-audit https://example.com/ --groups keyboard,forms
/wcag-audit https://example.com/ --levels A,AA
```

The skill runs the capture, works through the judgment criteria group by group, renders the report, and tells you where everything landed. That's the whole audit in one command, and it's the only path that produces verdicts for all 87 criteria — the scripts alone can only ever produce automated failures.

Everything below is the same machinery driven by hand, which is what you want when you're debugging a stage, re-rendering a report, or refreshing the registry.

## Refreshing the W3C data

```
node registry/fetch-sources.js
```

Fetches the official WCAG 2.2 criteria and the ACT rules mapping, normalizes both, and rewrites `registry/criteria.json` and `registry/act-rules.json`. Takes no arguments.

On a clean re-run it prints `criteria.json: no changes` and `act-rules.json: no changes`, then a summary that should read 87 criteria (31 A, 24 AA, 31 AAA) and 94 rules (37 approved, 50 proposed, 7 deprecated). Anything else means W3C published a change, and the printed diff names what moved — a new criterion, a changed requirement, or a rule graduating from proposed to approved.

When it reports a change, `registry/checks-map.json` needs a matching hand edit, because that file is the one piece of the registry we maintain ourselves. `npm test` will tell you what no longer lines up. Never hand-edit the two generated files.

## Auditing a page

```
node scripts/run-audit.js <url>
node scripts/run-audit.js <url> --property <slug> --groups keyboard --levels A,AA
```

Captures the evidence and writes the run record. Flags, all optional:

`--property <slug>` sets the directory the run lands in. It defaults to the hostname with dots turned to dashes, so two pages on one host share a property's history. Pass it explicitly when auditing something that shares a host with other properties — the W3C demo pages are the standing example, since `www-w3-org` would otherwise collect them alongside anything else on that domain.

`--groups` limits which judgment groups run; the default is all seven. The groups are content, structure, keyboard, forms, visual, media, and behavior. Criteria in groups you skip come back `not-checked` with a note saying why, which is the difference between "we looked and it was fine" and "we didn't look."

`--levels` limits conformance levels, default `A,AA,AAA`. Excluded criteria also come back `not-checked`.

It prints the run directory and a verdict summary. Every criterion starts as `fail` (axe found something), `pending-judgment` (yours to evaluate), `not-checked` (skipped), or `not-applicable` (the one obsolete criterion). A clean axe result never produces a pass — that's the tool's central rule, and it's why a run with zero fails is not a clean bill of health until the judgment pass has run.

If capture fails, the run directory is deleted rather than left half-written, and the error is printed. Don't re-run capture to "fix" bad evidence; work out why it was bad.

## Capturing evidence on its own

```
node scripts/capture.js <url> <output-dir>
```

Both arguments are required. Writes ten files into the output directory: `axe.json`, `dom.html`, `page-meta.json`, `pointer-targets.json`, `tab-order.json`, and five screenshots (desktop, full page, 320px wide for reflow, 200% zoom, and text-spacing override).

Useful when you want the evidence without a run record — comparing two captures of the same page, or checking whether a rendering problem is capture's fault. It fails on any response outside 2xx and 3xx, so a 404 is an error rather than an audit of an error page.

## Rendering a report

```
node scripts/report.js <run-dir>
```

Reads `run.json` from the run directory and writes `report.md` next to it, then prints the path and the verdict counts. Pure rendering: no network, no browser. Safe to re-run any time, and the thing to run after you've edited verdicts into `run.json` by hand.

A report rendered before the judgment pass finishes says so, in a line naming how many criteria are still waiting.

## Producing an Accessibility Conformance Report

```
node scripts/acr.js <run-dir>
node scripts/acr.js <run-dir> --meta acr-meta.json --out ~/Desktop/citylights-acr.md
```

Renders the run record as an ACR in the shape of VPAT 2.5Rev, WCAG edition: report information, evaluation methods, scope, the terms table, and the three success-criteria tables at Levels A, AA, and AAA. Writes `acr.md` into the run directory unless `--out` says otherwise — worth using, since `reports/` is gitignored and a demo artifact usually wants to live somewhere else.

`--meta <file>` supplies the fields a run record doesn't know. All optional:

```json
{
  "productName": "CityLights Portal",
  "productVersion": "3.1",
  "productDescription": "A municipal information portal.",
  "contact": "access@example.com",
  "reportDate": "2026-09-08",
  "notes": "Evaluated against the pre-remediation build."
}
```

Verdicts map onto VPAT terms directly: pass to Supports, fail to Does Not Support, not-applicable to Not Applicable. Two things are worth knowing before anyone reads the output as a conformance claim.

Anything the audit couldn't settle — `needs-review`, `pending-judgment`, `not-checked` — is marked **Not Evaluated**, which is not one of VPAT's four terms. The document says so in its own terms table. The alternative would be recording a conclusion the evidence doesn't support, which is the one thing an ACR must never do. Any report containing one is titled DRAFT, carries a banner saying it is not a conformance claim, lists every unevaluated criterion with the specific reason, and exits 1. A complete report exits 0. That exit code is the thing to check in a script.

**Partially Supports is never used.** A run record identifies which criteria failed but not which instances of a criterion conformed, so a failure becomes Does Not Support. That overstates severity in some cases. Understating it would be the worse error, so the report explains the choice rather than hiding it.

One more limit, stated in the document itself: this is a single-page audit, so it cannot support a product-level conformance claim. That needs WCAG-EM sampling across a representative page set, which is phase 2. Run the generator against the W3C demo audit and the gap list makes the case on its own — four of its five unevaluated criteria are cross-page ones no single page can settle.

## Scoring a judgment pass

```
node scripts/eval-judgment.js <run-dir> <gold-file>
node scripts/eval-judgment.js <run-dir> <gold-file> --json
```

Compares the verdicts in a run record against known-correct verdicts and prints a scorecard: agreement rate, a count per error type, and every disagreement with both the gold reasoning and the run's own note side by side. `--json` emits the same thing as data.

Gold files live in `test/fixtures/gold/`. Today there is one, for the local fixture page:

```
node scripts/eval-judgment.js reports/<property>/runs/<timestamp> test/fixtures/gold/defects.json
```

It exits 1 only on a false pass — a criterion the gold says fails that the run called a pass. That's the one error that makes a report actively misleading, so it's the one that fails the command. False fails, deferrals, and overreach are all reported without failing, because they cost time or coverage rather than correctness.

Scoring only means something if the judgment pass hasn't seen the gold file.

## Tests

```
npm test          # 92 tests, offline, under a second
npm run test:capture   # 22 tests, drives a browser, ~15s
npm run test:w3c       # 6 tests, needs the network, ~15s
npm run test:all       # all three in order
```

`npm test` is the loop to run constantly. It covers registry drift, verdict assignment, argument handling, fingerprints, report rendering, and the eval scorer. One test is marked `todo` on purpose: it states the correct behaviour for a known fingerprint defect that gets fixed in phase 2, so it will start passing when someone fixes it.

`npm run test:capture` serves fixture pages from loopback and runs the real capture against them. It's the only suite that can catch a capture regression.

`npm run test:w3c` audits W3C's before/after demo pair. It's the one suite that can fail because someone else edited a page, so when it goes red, look at the page before you look at the code.

A failure in the registry tests almost always means run `node registry/fetch-sources.js` and reconcile `checks-map.json`. Never edit a test to make it green without first establishing that the old assertion was wrong.

## Where output goes

Run records accumulate at `reports/<property-slug>/runs/<timestamp>/`, each holding `run.json`, `report.md`, and an `evidence/` directory. The whole `reports/` tree is gitignored — it's local output, not source. That history is what a later phase will use for statistics and differential reporting, so there's no reason to prune it.

## When something goes wrong

A capture that times out or returns nothing usually means the page needs longer than the load timeout, or it's behind auth. Authenticated pages aren't supported yet.

A criterion with no checks-map entry stops a run outright. That means the registry is ahead of the checks map: run `node registry/fetch-sources.js`, read the diff, and update `checks-map.json`.

Screenshots that look blank are a real capture failure, not a cosmetic one. `test/helpers/png.js` has the check the capture suite uses if you want to confirm it programmatically rather than by eye.

Nothing here commits. Jon reviews and approves every commit.
