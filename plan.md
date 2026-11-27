# wcag-audit – plan

*Read down from the top: where things stand, open tasks, ideas for later, open questions, what's settled, background, then the archive of finished work. New work goes near the top; finished work moves to the bottom.*

## Where this is now

**2026-11-26.** Phase one is built: a single-page audit that gives all 87 WCAG 2.2 success criteria a verdict and produces a findings report and a VPAT 2.5Rev-shaped Accessibility Conformance Report (`scripts/acr.js`, since 2026-09-09). It has been run against the W3C's broken-on-purpose demo page and against jonplummer.com. The offline test suite (`npm test`) covers registry drift, verdict assignment, and report rendering. The last work was 2026-11-20: an ISC license, the package author, and a W3C criteria refresh.

Phase two, whole-site auditing, is designed but not started. The design and build plan is [docs/2026-09-08-phase-2-multipage-design.md](docs/2026-09-08-phase-2-multipage-design.md). Its first step measures what the judgment pass costs per page, because the choice of judgment policy depends on that number.

## Open tasks

- [ ] **Measure phase one's judgment cost** (phase 2 build step 0). Re-run the full audit on jonplummer.com and record token usage per judgment group, then decide the judgment policy (open question 1).
- [ ] **Build phase two**, steps 1–9 in the design doc's [Build order](docs/2026-09-08-phase-2-multipage-design.md#build-order): property config, crawl and inventory, a shared fingerprint function, template signatures and sampling, the site run driver, clustering and rollup, the cross-page criteria, judgment policy, and the site report.
- [ ] **Bring the /sides/ page up to date.** It describes ACR-style output as a later phase, but `scripts/acr.js` has produced one since 2026-09-09. It also says phase one is "still in work."

## For later

From the out-of-scope lists in both design docs:

- Authenticated pages (WCAG-EM 2.e names authentication as a view type, so a client property will need it; phase 3 or a phase 2 addendum is open question 7)
- Statistics and differential reporting across runs, including cross-run cluster diffing
- EARL export as a working feature (the run record is meant to stay mappable)
- Driving complete processes interactively (submitting forms, triggering errors), which WCAG-EM Step 4.2 requires
- Non-HTML resources (PDF, EPUB), multi-origin properties, and crawl politeness beyond a fixed delay
- An ATAG module, a WCAG 3 registry, and a headless or scheduled runner with API-driven judgment

## Open questions

The phase 2 design doc lists seven, under [Open questions for Jon](docs/2026-09-08-phase-2-multipage-design.md#open-questions-for-jon). The first one gates the build:

1. **Judgment cost policy.** Full judgment on every sampled page (A), one judged page per template (B), or judging only pages that diverge from an already-judged one (C). The doc recommends C, with A behind a flag.
2. Cluster promotion threshold.
3. Whether property configs are committed or kept local.
4. How much of WCAG-EM Step 2 a person must confirm.
5. Whether a run should ever expand its own sample.
6. The WCAG-EM Report Tool's import schema, which hasn't been verified.
7. Authentication: phase 3, or an addendum to phase 2.

## Settled

- No criterion counts as fully automatable. A clean axe-core result becomes `pending-judgment`, never `pass` ([README](README.md#testing)).
- Every verdict names its procedure, an ACT rule or a house procedure, and the W3C files are regenerated, never hand-edited ([CLAUDE.md](CLAUDE.md)).
- A single-page audit can't support a product-level claim. An ACR with any Not Evaluated criterion is labelled a draft and exits non-zero.
- Phase two produces a sample-based evaluation and makes no site conformance claim, per WCAG-EM.
- Run output lives in `reports/`, which is gitignored (2026-07-02).
- License: ISC (2026-11-20).

## Background

- [README.md](README.md) – how it works, running an audit, testing
- [docs/commands.md](docs/commands.md) – every command, its flags, and how to tell it worked
- [docs/2026-07-02-wcag-audit-design.md](docs/2026-07-02-wcag-audit-design.md) – phase one design
- [docs/2026-09-08-phase-2-multipage-design.md](docs/2026-09-08-phase-2-multipage-design.md) – phase two design and build plan
- `.superpowers/sdd/progress.md` – the task ledger from phase one's build and the September passes
- Public write-up: [jonplummer.com/sides/wcag-audit](https://jonplummer.com/sides/wcag-audit/)

## Done

- [x] 2026-11-20 – ISC license, package author, W3C criteria refresh (five technique lists changed upstream)
- [x] 2026-09-09 – Accessibility Conformance Report generation (`scripts/acr.js`), and README lines the ACR work made stale corrected
- [x] 2026-09-09 – Every command documented in `docs/commands.md`
- [x] 2026-09-09 – Test suite: registry invariants, pure-function goldens, capture against local fixtures, the W3C demo as an oracle, and scoring for the judgment pass
- [x] 2026-09-09 – Measurement pass for criteria the judgment pass had been deferring (1.4.6, 1.4.11, 2.4.11, 2.4.12, 2.5.5, 2.5.8)
- [x] 2026-09-09 – Phase two design doc
- [x] 2026-07-02 – Phase one: W3C registry ingestion, a checks map for all 87 criteria, capture/run-audit/report scripts, the judgment-pass skill, and the first audit run
