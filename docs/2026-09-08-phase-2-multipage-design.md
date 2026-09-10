# Phase 2 — whole-site auditing: design and build plan

## Why phase 2

Phase 1 audits one page and gives every one of the 87 success criteria a verdict. Two things it can't do turn out to matter.

Four criteria came back `needs-review` on the real jonplummer.com run for one reason: a single page can't answer them. 2.4.5 Multiple Ways, 2.4.8 Location, 3.2.3 Consistent Navigation, and 3.2.4 Consistent Identification are all written against a *set of web pages*, which WCAG 2.2 defines as a "collection of web pages that share a common purpose and that are created by the same author, group or organization" ([WCAG 2.2 §Conformance](https://www.w3.org/TR/WCAG22/#dfn-set-of-web-pages)). The run record says so plainly – 3.2.3's note reads "Cross-page criterion; cannot be fully verified from a single page. Nav order recorded here: /about, /now, /portfolio, /wisdom." Those four are concrete acceptance targets for this phase. 3.2.6 Consistent Help is the same shape and comes along for the ride; on jonplummer.com it landed at `not-applicable` because the homepage has no help mechanism, which is exactly the kind of call that a single page shouldn't be making.

The bigger payoff is clustering. The phase 1 design doc named cross-page violation clustering by fingerprint as "the high-leverage remediation" and put the `fingerprint` field in `run.json` for it: procedure ID plus a class-based normalized selector. On a single page that field is dead weight. Across a sample it's the difference between a report that lists 51 findings and a report that says "this one nav component fails 2.4.7 on every page we looked at – fix it once." That's the section of this document with the most room, because it's the reason to build phase 2 at all rather than just running phase 1 five times.

There's also a decision I'm not going to make for Jon: how much judgment to spend. Phase 1's judgment pass reads a whole evidence bundle and evaluates 50 to 80 criteria per page. Multiply that by a 12-page sample and the cost is linear in pages. Three options with honestly different conformance claims are laid out below under [The judgment-cost decision](#the-judgment-cost-decision-jons-call). That decision shapes the build, so it comes before the build.

## Authoritative sources

Phase 1's source inventory carries forward. These are the additions phase 2 leans on, all checked on 2026-09-08:

| Source | What it is | Role here |
|---|---|---|
| [WCAG-EM 2.0](https://www.w3.org/TR/WCAG-EM/) (W3C Group Note, 23 July 2026) | Five-step methodology: define scope, explore, select a representative sample set, evaluate the sample, report | The whole sampling and reporting spine of this phase. Note the version: the current document at `/TR/WCAG-EM/` is 2.0 and speaks of "views" and "samples" rather than "web pages", with Step 3 split into 3.1 structured, 3.2 random, 3.3 complete processes. Phase 1's README cites WCAG-EM generically and should be updated to name 2.0 |
| [WCAG 2.2 §Conformance](https://www.w3.org/TR/WCAG22/#conformance) | The five conformance requirements, plus the definitions of "web page", "set of web pages", and "complete processes" | Governs how per-page verdicts may and may not roll up. Requirement 2 (full pages) and requirement 3 (complete processes) are why a site verdict can't be an average |
| [EARL 1.0 Schema](https://www.w3.org/TR/EARL10-Schema/) (W3C Working Group Note, 2 February 2017) | Assertion / TestSubject / TestCriterion / TestResult, with outcomes `earl:passed`, `earl:failed`, `earl:cantTell`, `earl:inapplicable`, `earl:untested` | The export target. A site run is a set of assertions whose `subject` is a page URI; our verdict vocabulary already maps one-to-one, so the site record keeps per-page assertions addressable rather than pre-aggregated |
| [WCAG-EM Report Tool](https://www.w3.org/WAI/eval/report-tool/) (version 4.1.0, 11 August 2026) | WAI's guided tool for producing a WCAG-EM report | The report shape we stay mappable to. Its own import/export schema isn't documented on the pages I could reach – see open questions |
| [Understanding 2.4.5](https://www.w3.org/WAI/WCAG22/Understanding/multiple-ways.html), [2.4.8](https://www.w3.org/WAI/WCAG22/Understanding/location.html), [3.2.3](https://www.w3.org/WAI/WCAG22/Understanding/consistent-navigation.html), [3.2.4](https://www.w3.org/WAI/WCAG22/Understanding/consistent-identification.html) | Intent and sufficient techniques for the four cross-page criteria | The evidence definitions in [Settling the four cross-page criteria](#settling-the-four-cross-page-criteria) come straight from these |
| [RFC 9309 Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309.html) | robots.txt parsing and precedence rules | Crawl politeness. Not a W3C source; named so the crawler's behavior traces to a spec rather than to folklore |
| [Sitemaps XML protocol 0.9](https://www.sitemaps.org/protocol.html) | `sitemap.xml` / sitemap index format | URL discovery. Also not W3C – sitemaps.org is an industry convention, and the doc should say so wherever it's relied on |

WCAG-EM is blunt about the limit of what this phase can deliver, and the report has to be equally blunt: "WCAG 2 conformance claims cannot be made for entire websites based upon the evaluation of a selected sub-set of web pages and functionality alone, as it is always possible that there will be unidentified conformance errors on these websites." Phase 2 produces a *sample-based evaluation*, not a site conformance claim.

## Scope and sampling

WCAG-EM Step 1 is operator input; Steps 2 and 3 are derived, with one operator override each. The split matters because everything derived can be recomputed from the crawl without re-capturing pages.

### What the operator configures

A property gets a config file, `properties/<slug>.json`, committed alongside the registry (it's authored, not output):

```json
{
  "property": "jonplummer-com",
  "scope": {
    "startUrls": ["https://jonplummer.com/"],
    "include": ["^https://jonplummer\\.com/"],
    "exclude": ["\\.pdf$", "^https://jonplummer\\.com/tags/"],
    "sameOriginOnly": true
  },
  "conformanceTarget": "AA",
  "levels": ["A", "AA", "AAA"],
  "accessibilitySupportBaseline": "Chromium 141 (headless) + axe-core 4.12.1; no AT tested",
  "crawl": { "maxDepth": 3, "maxPages": 300, "respectRobots": true, "useSitemap": true, "delayMs": 500 },
  "sample": { "structuredTarget": 12, "randomProportion": 0.1, "seed": 20260908 },
  "processes": [
    { "name": "Contact form", "urls": ["/contact/"], "note": "single-page process" }
  ],
  "additionalRequirements": []
}
```

The `include` and `exclude` regexes exist because WCAG-EM Step 1.a asks for exactly that: define scope "unambiguously so that for each view it is unambiguous whether it is within the scope of evaluation or not," using "formalizations including regular expressions and URI listings where possible." `conformanceTarget` is Step 1.b, `accessibilitySupportBaseline` is Step 1.c – and ours is an honest and narrow baseline, because headless Chromium plus axe is not a screen reader. `processes` is the one thing a crawler can't derive: WCAG-EM Step 3.3 requires that all views in a complete process be included, and only a human knows that /cart → /shipping → /payment → /confirm is one activity. WCAG 2.2 conformance requirement 3 makes this non-optional for any process the property has.

### What the tool derives

The crawl produces an inventory; the sampler produces a sample from the inventory. Both are recorded so the sample is reproducible and reviewable.

Discovery starts from `sitemap.xml` (fetched from the origin root and from any `Sitemap:` directive in robots.txt, following sitemap indexes one level) unioned with a breadth-first link crawl from `startUrls`. The crawl is bounded four ways: `maxDepth` link hops from a start URL, `maxPages` total fetches, same-origin unless `sameOriginOnly` is false, and robots.txt `Disallow` rules per RFC 9309. Discovery fetches HTML only – no Playwright, no screenshots – so a 300-page inventory is cheap. Pages excluded by a rule are recorded with the rule that excluded them, so "why isn't /tags/ in here" has an answer in the file.

From the inventory, three things get computed. First, a **template signature** per page: a structural hash over the sorted landmark roles and their labels, the heading-level pattern, the presence of forms, tables, `video`/`audio`, and iframes, and the set of CSS class prefixes on landmark elements. Pages with the same signature are the same template. Second, **link centrality**: pages linked from every other page are the repeated navigation targets, which is WCAG-EM Step 2.a common views. Third, **technologies relied upon** (Step 2.d): script sources, framework fingerprints, embedded PDF/media, WAI-ARIA usage.

The structured sample (Step 3.1) then gets picked to cover all five dimensions WCAG-EM names – common views, essential functionality, sample types, technologies relied upon, and other relevant views – by greedy set cover over the derived facets, always including every start URL and every URL in a declared process. The random sample (Step 3.2) is "10% of the structured sample set", drawn from the inventory minus the structured sample using `sample.seed` so a re-run selects the same pages. A 12-page structured sample gets one or two random pages; WCAG-EM's own worked example is 80 structured plus eight random.

WCAG-EM declines to set a minimum sample size, saying only that "the actual size of the sample set needed to evaluate a digital product depends on many factors" – size, age, complexity, consistency, adherence to development processes, required confidence, and prior findings. So `structuredTarget` is the operator's dial, and the sampler reports what it could not cover at that budget rather than silently dropping a facet. For small properties WCAG-EM says the sampling step can be skipped outright: "If feasible, it is recommended to evaluate the entire digital product." A property whose in-scope inventory is at or below `structuredTarget` gets audited whole, and the record says so.

WCAG-EM Step 4.3 closes the loop: the random sample "should not show new *types* of content not present in the structured sample set," and when it does, evaluators "need to go back to Step 3." Phase 2 automates the detection, not the fix – if a random page's template signature or its findings introduce a facet absent from the structured sample, the run flags `sampleUnderCovered` with the specific facet and tells the operator to raise the target or add a URL. Automatically expanding the sample mid-run would make cost unpredictable, which is the one thing this phase can't afford.

## The site run record

Pages stay in separate files with an index. Concretely:

```
reports/<property>/site-runs/<timestamp>/
  site-run.json        — scope, sample and its rationale, page index, site-level criteria, clusters, rollup
  inventory.json       — every URL discovered, with depth, source, template signature, exclusion reason
  pages/<page-slug>/
    run.json           — byte-for-byte the phase 1 schema, one per sampled page
    evidence/          — the phase 1 evidence bundle, plus nav-signature.json (new)
  report.md            — the site report
```

I considered nesting the 87 criteria of every page inside one document. Separate files win for four reasons. `run-audit.js` and `report.js` already read and write exactly this shape, so a sampled page is a phase 1 run and both scripts keep working unchanged. The judgment pass edits `run.json` in place as it finishes each group – with one nested document, every group on every page rewrites the whole file, and a 12-page site record is a megabyte of JSON being rewritten a hundred times. A crawl that dies on page nine keeps pages one through eight, so a site run is resumable. And EARL wants per-subject assertions anyway: one page's `run.json` is the assertion set for one `earl:TestSubject`, so the export walks the index rather than un-nesting an aggregate.

The cost of the split is that nothing about the site is true in one place, which is what `site-run.json` is for:

```json
{
  "property": "jonplummer-com",
  "siteRunId": "2026-09-08T14-22-01",
  "timestamp": "2026-09-08T14:22:01",
  "wcagVersion": "2.2",
  "conformanceTarget": "AA",
  "levels": ["A", "AA", "AAA"],
  "scope": { "startUrls": ["..."], "include": ["..."], "exclude": ["..."], "sameOriginOnly": true },
  "accessibilitySupportBaseline": "...",
  "toolVersions": { "axe-core": "4.12.1", "playwright": "1.61.1", "registryDate": "...", "wcagEmVersion": "2.0" },
  "explore": {
    "inventoryCount": 41,
    "templateSignatures": [ { "sig": "t1", "count": 22, "example": "/wisdom/some-post/", "facets": ["article"] } ],
    "technologiesReliedUpon": ["HTML", "CSS", "JavaScript"],
    "commonViews": ["/", "/about/", "/now/", "/portfolio/", "/wisdom/"],
    "essentialFunctionality": ["browse writing", "contact"],
    "notes": "Step 2 output; essentialFunctionality is operator-confirmed."
  },
  "sample": {
    "structured": [ { "url": "...", "pageSlug": "home", "facets": ["common-view", "t1"], "reason": "start URL" } ],
    "random": [ { "url": "...", "pageSlug": "wisdom-2019-x", "seed": 20260908 } ],
    "processes": [ { "name": "Contact form", "pageSlugs": ["contact"] } ],
    "skippedSampling": false,
    "sampleUnderCovered": [],
    "uncoveredFacets": []
  },
  "judgment": { "policy": "representative | full | divergence", "judgedPages": ["home", "wisdom-2019-x"], "inheritedFrom": { "about": "home" } },
  "siteCriteria": [
    {
      "num": "3.2.3",
      "level": "AA",
      "scope": "site",
      "verdict": "fail",
      "procedure": "house:consistent-navigation-site",
      "confidence": "high",
      "notes": "...",
      "pagesCompared": ["home", "about", "now", "portfolio"],
      "findings": [ { "description": "...", "fingerprint": "house:consistent-navigation-site|nav.site-nav", "pages": ["about"], "remedy": "...", "remedyRefs": ["https://www.w3.org/WAI/WCAG22/Techniques/general/G61"] } ]
    }
  ],
  "clusters": [ /* see below */ ],
  "rollup": [ { "num": "1.1.1", "verdict": "fail", "pageCounts": { "fail": 3, "pass": 8, "not-applicable": 1 }, "failingPages": ["news", "tickets", "survey"] } ],
  "statement": { "sampleBased": true, "conformanceClaim": null, "text": "..." }
}
```

`siteCriteria` holds verdicts that only exist at site level – the cross-page criteria – and never duplicates a per-page verdict. `rollup` is derived and regenerable from the page records; `clusters` likewise. Both are written into the file rather than computed at render time so the report is reproducible from the record alone, and both carry no information that isn't recomputable, which keeps `cluster.js` safe to re-run after a fingerprint fix.

Mapping to the WCAG-EM Report Tool stays mechanical: Step 1 output is `scope` plus `conformanceTarget` plus `accessibilitySupportBaseline`, Step 2 is `explore`, Step 3 is `sample`, Step 4 is the per-page `run.json` files plus `siteCriteria`, and Step 5 is `report.md` plus `statement`. EARL export walks `sample` for subjects and each page's `criteria` for assertions, with `fingerprint` carried as a pointer rather than as an EARL concept – EARL has no notion of clusters, so clustering is ours to report.

## Fingerprint clustering

This is the part that changes what the report is for.

A phase 1 report is a list of defects on a page. A site report that's just five of those stapled together is worse than useless – it's the same defect described five times with five different selectors, and the reader has to do the deduplication in their head. The BAD demo's before/ tree is the clean illustration: it has five pages that share one template, and the layout images with missing `alt` appear on all five. Phase 1 found 51 findings on one of those pages. Five pages of that is 250 findings and roughly 30 actual bugs. The remediation question isn't "which of these 250 lines do I fix first," it's "which template do I edit."

That's what the `fingerprint` field was for. A fingerprint is `<procedure>|<normalized selector>`: the procedure ID identifies *what* is wrong (`act:23a2a8`, images without alt) and the normalized selector identifies *which component* it's wrong on (`img[src$="border_left_top.gif"]`). Two findings on different pages with the same fingerprint are, by construction, the same defect in the same component. Grouping on it is a `GROUP BY`.

### How clusters are computed

`cluster.js` reads every sampled page's `run.json`, flattens all findings from all criteria, and groups them by exact fingerprint string. Each group becomes a cluster record:

```json
{
  "fingerprint": "act:23a2a8|img[src$=\"border_left_top.gif\"]",
  "procedure": "act:23a2a8",
  "criteria": ["1.1.1"],
  "level": "A",
  "pages": ["home", "news", "tickets", "survey", "template"],
  "occurrences": { "home": 1, "news": 1, "tickets": 1, "survey": 1, "template": 1 },
  "applicablePages": 5,
  "spread": 1.0,
  "templateSignatures": ["t1"],
  "selectorStability": "attribute",
  "verdict": "component-defect",
  "representative": { "page": "home", "findingIndex": 0 },
  "remedy": "...",
  "remedyRefs": ["https://www.w3.org/WAI/WCAG22/Techniques/html/H37"]
}
```

`applicablePages` is the denominator that makes `spread` meaningful: the count of sampled pages where the procedure actually ran and returned a verdict other than `not-applicable` or `not-checked`. A fingerprint on three of three applicable pages is a stronger signal than three of twelve, and without the denominator the two look identical. `templateSignatures` records which templates the cluster appears on, taken from `explore`.

### What makes a cluster credible

A cluster is promoted to `component-defect` when four things hold, and stays a `page-defect` otherwise:

- It appears on at least three sampled pages, or on at least half the applicable pages when the sample has fewer than six applicable pages. Two pages is a coincidence often enough to be worth distrusting; the threshold is a config knob with this as the default.
- Its selector is stable. A selector built from an `id`, a class, or an attribute predicate can identify the same component on another page. A selector that fell back to `:nth-of-type(n)` cannot, and `selectorStability` records which kind it is. Unstable fingerprints are never promoted, and the report says how many findings were held back for that reason rather than hiding them.
- The finding's procedure is identical, not merely its criterion. Two different ACT rules under 1.1.1 are two different defects even on the same element, so clusters never merge across procedures.
- The pages it appears on aren't a single accident of sampling. A cluster confined to one template signature is a template fix; a cluster spanning several signatures is a shared component or a global stylesheet. Both are component defects, and the report labels which, because they land on different people.

Those four together are what separates "fix the component" from "fix the page." A cluster that clears all four is a claim about the codebase; one that fails the stability test is a claim about our selector generator, and should read as such.

### What can go wrong

Fingerprints are only as good as the selectors that feed them, and there are real ways for this to mislead. Utility-class frameworks (Tailwind, CSS modules with hashed names) produce selectors that differ per build or per page, so the same component fingerprints differently on two pages and a real cluster fragments into singletons – under-clustering, which is the safe direction but still a miss. The opposite happens when a generic class is reused for unrelated components: `div.card` failing contrast on nine pages might be nine different cards. The `templateSignatures` and `occurrences` fields exist so a reader can smell that. Shadow DOM and iframes give selectors that don't address a single document, so findings inside them should be marked and excluded from promotion. And a component rendered twice on one page with different content – two search fields, one broken – produces one fingerprint with occurrence count two, which is right for clustering and wrong if the reader wants element-level detail; the representative finding plus per-page occurrence counts is the compromise.

### The dependency I can't paper over

Phase 2's clustering is only as trustworthy as the fingerprints, and today's fingerprints have two problems that are being repaired concurrently in `capture.js`. First, there are two selector generators with different conventions: `capture.js` has its own `selectorFor` (id, else tag+classes, else `tag:nth-of-type(n)`) used for the tab-order trace and page metadata, while axe supplies its own selector chains for automated findings, and `run-audit.js` only post-processes them by stripping `:nth-child()` and `:nth-of-type()` in `normalizeSelector`. Second, that stripping is lossy in a way that matters here: `li:nth-of-type(3) a` and `li:nth-of-type(7) a` both normalize to `li a`, so two distinct defects collapse into one fingerprint and the cluster's occurrence counts are wrong.

So phase 2 needs one canonical fingerprint function, shared by capture, run-audit, and the judgment pass, that returns both a normalized selector and a `selectorStability` label rather than silently discarding positional information. I'm not specifying it here because `capture.js` is being changed as I write this; the build order below makes the shared fingerprint function step 3, with a checkpoint that proves the same component on two pages produces one fingerprint and two distinct siblings produce two. If that checkpoint can't be met on a given property, clustering for that property should report `selectorStability: "positional"` across the board and decline to promote anything – a report that says "we can't cluster this site's selectors reliably" is worth more than a confident wrong grouping.

### How clusters read in the report

The site report leads with clusters, not with pages. Order the component defects by level (A before AA before AAA), then by pages affected, then by occurrence count, and give each one line of remedy with its W3C citation:

> **Component defect · 1.1.1 Non-text Content (A) · 5 of 5 pages**
> `act:23a2a8 | img[src$="border_left_top.gif"]` – layout image with no text alternative, in the page header of template `t1`.
> Appears on: home, news, tickets, survey, template. 5 occurrences.
> Fix once in the header template: mark decorative layout images `alt=""` ([H67](https://www.w3.org/WAI/WCAG22/Techniques/html/H67)). Clears 5 findings.

Then a **page defects** section for spread-of-one findings, grouped by page, in the phase 1 format. Then the criterion rollup. Then, in an appendix, the withheld-for-instability list. A reader who fixes everything in the first section and nothing else should see the finding count drop by the sum of the "clears N findings" numbers, and that's a checkable claim – it's the verification for step 6 below.

One more thing clusters buy, deferred to a later phase but worth designing toward: a fingerprint is stable across *runs* as well as pages, so cluster-to-cluster diffing between two site runs is how "did the fix land, and did it regress" gets answered. Nothing in this schema blocks that; it just isn't phase 2's job.

## Site-level aggregation of verdicts

WCAG 2.2 conformance requirement 2 is that conformance applies to full pages, and requirement 3 extends it to every page in a complete process. Neither admits partial credit. So the rollup rule is worst-verdict-wins over the sampled pages where the criterion was evaluated, on this lattice:

`fail` > `needs-review` > `pass` > `not-applicable` > `not-checked`

A criterion that fails on 1 of 12 pages rolls up to `fail`, and the record keeps the counts – `{"fail": 1, "pass": 11}` – so the report can say "fails 1 of 12 sampled pages (/tickets/)" rather than implying the whole property is broken. That's the honest reading: the sample contains a page that does not conform, therefore the set of pages does not conform, and the scale of the problem is one page's worth. Both facts belong in the report; only the first belongs in the verdict.

`not-applicable` everywhere but one page is the case that trips naive aggregation. If 1.2.2 Captions is `not-applicable` on 11 pages and `fail` on the one page with a video, the site verdict is `fail` with an applicability denominator of one. Presented as "1 of 1 applicable page" rather than "1 of 12 pages," because 11 pages without video say nothing about captions. And a criterion `not-applicable` on every sampled page rolls up to `not-applicable` with a caveat the report must print: absence in the sample isn't absence on the property. That caveat is load-bearing for anything a small sample can easily miss – forms, media, timed content.

`needs-review` propagates upward past `pass` on purpose. If one page's contrast couldn't be measured, the property's contrast verdict is unresolved, and burying that under eleven passes would be the kind of quiet optimism that makes audit reports worthless. `not-checked` only reaches the rollup when a judgment group or level was dialed out, in which case every page has it and the rollup is `not-checked` too.

Site-scope criteria don't participate in the rollup at all – they get one verdict each, computed once from cross-page evidence, and live in `siteCriteria`. Mixing a site verdict into a per-page rollup would double-count it.

Then there's the statement. WCAG-EM Step 5.c allows a conformance statement only when every conformance requirement is met by the samples evaluated, and its own framing note says sample-based evaluation generally doesn't support a claim for the whole product. So `statement.conformanceClaim` is `null` by default and the report's headline is a sample-based evaluation result: target level, sample size and how it was chosen, criteria failing at or below target, and the explicit sentence that unsampled pages may contain defects the sample didn't reach. WCAG-EM also warns that "aggregated scores can be misleading and do not provide sufficient context and information to understand the actual accessibility of a digital product," so phase 2 prints no score, no percentage, and no letter grade. Counts and verdicts only.

## Settling the four cross-page criteria

Each of the four needs a new site-scope house procedure and a new per-page evidence artifact. The artifact is one file, `nav-signature.json`, written by `capture.js` for every sampled page. It's small – an ordered inventory, not a DOM – and one site-level judgment pass can read all 12 of them at once for less than a single page's evidence bundle costs.

`nav-signature.json` per page records, in document order: every landmark with its role, label, and selector; within each landmark, the ordered list of links and controls with accessible name, `href` resolved to a site-relative path, `role`, and `aria-current`; every form with its `action`, `method`, and control names; every same-page anchor; the presence and accessible name of any search field (`input[type=search]`, `role=searchbox`, or a form whose action path contains "search"); and any element matching a help-mechanism heuristic (link text or accessible name matching contact/help/support/FAQ, `role=dialog` chat widgets, `aria-label` containing "chat"). Ordering is what 3.2.3 needs, names are what 3.2.4 needs, and the search/sitemap/help flags are what 2.4.5 and 3.2.6 need.

With that in hand, here's what settles each criterion and what changes in `checks-map.json`.

**2.4.5 Multiple Ways (AA)** – "More than one way is available to locate a web page within a set of web pages except where the web page is the result of, or a step in, a process." The evidence is site-level and singular: count the distinct locating mechanisms available across the sample, against the sufficient techniques – navigation links between pages (G125), a table of contents (G64), a site map (G63), a search function (G161), a list of links to all pages (G126), links to all pages from the home page (G185). At least two must be present. The crawl already knows whether a `sitemap.xml` exists, but that's a machine artifact and G63 means a human-usable site map page, so the check looks for an in-scope page whose title or link text names it a site map or index. Process pages from `config.processes` are excluded from the denominator per the exception. `checks-map.json` gets `scope: "site"`, a rewritten expectation ("at least two distinct locating mechanisms are available from the sampled pages, excluding pages that are steps in a declared process"), and `siteEvidence: ["nav-signature.json", "inventory.json"]`. On jonplummer.com this should come back `fail` rather than `needs-review`: the nav menu is one mechanism, and if the crawl finds no search field and no site-map page, there is no second one.

**2.4.8 Location (AAA)** – "Information about the user's location within a set of web pages is available." Per-page evidence, site-level verdict. For each sampled page below the top level, look for a breadcrumb trail (G65: `nav` with a breadcrumb label, or an ordered list of ancestor links), a current-item indicator in navigation (G128 and ARIA26: `aria-current` on the link matching the page's own path, or a class-based active state with a programmatic equivalent), a site map link (G63), or a stated relationship to a collection (G127). The homepage is exempt in practice – it *is* the location. Verdict `pass` when every non-root sampled page has at least one mechanism, `fail` when some don't, with the failing pages named. `checks-map.json` keeps the per-page evidence list, adds `scope: "site"` and a `rollup: "all-non-root-pages"` note.

**3.2.3 Consistent Navigation (AA)** – "Navigational mechanisms that are repeated on multiple web pages within a set of web pages occur in the same relative order each time they are repeated, unless a change is initiated by the user." This is an order comparison, not an equality comparison, and getting that distinction right is the whole procedure. For each navigation landmark present on two or more sampled pages (matched by role plus label plus selector), take its ordered item list per page, intersect the item sets across pages, and check that the shared items appear in the same relative order on every page – a longest-common-subsequence check, not a diff. A page that omits an item isn't a failure; a page that reorders two shared items is. Findings name the pages and the two items whose order flipped. The user-initiated exception means a documented personalization feature is an operator note, not something the tool can detect, so the procedure records the assumption. `checks-map.json` gets `scope: "site"`, a new procedure `house:consistent-navigation-site` with this expectation, `siteEvidence: ["nav-signature.json"]`, and the existing single-page note is replaced by a pointer to the site procedure. Sufficient technique: [G61](https://www.w3.org/WAI/WCAG22/Techniques/general/G61).

**3.2.4 Consistent Identification (AA)** – "Components that have the same functionality within a set of web pages are identified consistently." Same functionality is the hard part, because the tool has to infer it. Three grouping keys, in order of confidence: identical resolved `href` (two links to the same target are the same function), identical form `action` plus control-name set (two instances of the same form), and identical non-text content – same image `src` or same icon class – used as a control. Within each group, compare accessible names across pages; a mismatch is a finding. The Understanding doc is clear that names may vary contextually as long as the pattern holds ("Go to page 4", "Go to page 5"), so the comparison normalizes trailing digits and reports pattern-consistent variation as a pass. `checks-map.json` gets `scope: "site"`, `house:consistent-identification-site`, and `siteEvidence: ["nav-signature.json"]`. Sufficient technique: [G197](https://www.w3.org/WAI/WCAG22/Techniques/general/G197).

**3.2.6 Consistent Help (A)** – included because it's the same machinery and because a single page shouldn't have been deciding it. Compare the relative position of any detected help mechanism across pages that have one; a page missing help entirely isn't a failure of this criterion, but inconsistent ordering is. Level A, so this one actually affects the target-level result on most properties.

Together these five turn the largest block of unresolvable `needs-review` verdicts in the jonplummer.com run into real verdicts, and they all draw on one cheap evidence file and one cheap judgment pass. That's the best cost-to-verdict ratio in this phase.

## The judgment-cost decision (Jon's call)

Phase 1's judgment pass reads an evidence bundle and evaluates 50 to 80 criteria across seven groups. The jonplummer.com run's bundle is 42 KB of DOM, 368 KB of axe JSON, and five screenshots totalling 8.3 MB, with several groups re-reading the same files. Judging one page plausibly costs on the order of 10<sup>5</sup> tokens. I want to be honest that this is an estimate, not a measurement – nothing in the repo records token usage, which is why measuring it is step 0 of the build order. Whatever the number is, a 12-page sample multiplies it by 12 under the naive approach, and that's the decision.

**Option A – full judgment on every sampled page.** Every page gets the phase 1 treatment. Cost is 12× one page. What it supports: the strongest claim this methodology can make, a genuine WCAG-EM Step 4 evaluation of every sampled page, and complete cluster data because every finding on every page is present. It's also the only option where the random-sample comparison in Step 4.3 works as specified, since that comparison is about findings, not just content types.

**Option B – full judgment on one representative page per template, automated plus fingerprint diff on the rest.** Judge one page per template signature; on the others run capture and axe, compute fingerprints, and mark the judgment criteria as inherited from the judged page of the same template. Cost is roughly (number of templates) × one page, so 3 or 4 rather than 12 on a typical small site. What it supports: a defensible claim about *templates*, and a weaker one about pages. The failure mode is content-dependent criteria – alt text quality, link purpose, heading structure, language of parts, captions – which are properties of the content, not the template. Two blog posts share a template and can have entirely different alt-text quality. So B's per-page verdicts for the content group are inferences, and the record has to label them that way (`inheritedFrom`), which means the report can't honestly print `pass` for them. It can print "not evaluated on this page; the template's representative passed."

**Option C – judge a page only when it diverges from an already-judged page.** Judge the first page of each template, then for every subsequent page compute a divergence score: new axe rule IDs, new fingerprints, new template facets, a materially different heading or landmark structure, presence of content types the judged page lacked (media, forms, tables, iframes), and a text-volume or link-count delta beyond a threshold. Below the threshold, inherit; above it, judge. Cost sits between A and B and is data-dependent, which is both the appeal and the problem – you can't quote a price before the crawl. What it supports: better than B, because a page that differs in any machine-detectable way gets real judgment, and the divergence criteria are recordable so a reader can see what "similar enough" meant. It still can't catch divergence that's invisible to the detector, which is exactly the content-quality case: two pages with identical structure and equally identical bad alt text look convergent, and one with good alt text and one with bad also look convergent.

**My recommendation: C, with A available as a flag and B not built.** The reasoning: B's savings over C are small on the sites this tool will actually run against – a personal site or a small marketing property has three or four templates, so B judges three pages and C judges maybe five – and B buys that small saving by giving up the ability to notice that page seven is unlike anything judged. C is the only option whose inherited verdicts come with a machine-checkable justification attached, which is what makes the report defensible when someone asks why page seven wasn't looked at. And A should stay reachable with `--judgment full` for the run that has to hold up to outside scrutiny, because it's the only one that supports "we evaluated every sampled page."

Two conditions on that recommendation. First, C's divergence detector must be conservative: when in doubt, judge. A false "similar" is a hole in the audit; a false "different" just costs tokens. Second, C must never let an inherited verdict render as `pass`. Add a verdict-adjacent field – `inherited: true` with `inheritedFrom: "<pageSlug>"` – and have `site-report.js` render inherited criteria in their own section, counted separately from evaluated ones. If that makes the report look thinner, it's because it is thinner, and saying so is the product.

This is Jon's decision, not mine. If the answer is A, the build order below is unchanged except that step 7's divergence work drops out and the cost of every site run goes up by roughly 3×. If the answer is B, step 7 gets simpler and the reporting caveats get heavier.

## Invocation

Phase 1's entry points don't change. `/wcag-audit <url>` still audits one page, and `scripts/capture.js`, `run-audit.js`, and `report.js` keep their current signatures – site auditing calls them rather than replacing them.

Four new scripts:

```
node scripts/crawl.js <property-slug>            # discovery → inventory.json
node scripts/sample.js <site-run-dir>            # inventory → sample (WCAG-EM step 3)
node scripts/run-site-audit.js <property-slug>   # crawl + sample + per-page capture and automated verdicts
node scripts/cluster.js <site-run-dir>           # findings → clusters + rollup
node scripts/site-report.js <site-run-dir>       # site-run.json → report.md
```

`run-site-audit.js` is the one an operator calls; it drives the other three and takes `--judgment full|divergence|none`, `--max-pages`, `--sample <n>`, and `--dry-run` (crawl and sample, print the page list, capture nothing). `--dry-run` matters: the sample is the expensive commitment, and reviewing it before spending capture time on it is cheap.

The skill gains a site mode. Given that phase 1's judgment layer is interactive and token-expensive, the site flow has to be explicit about when it's spending:

1. Run `run-site-audit.js --dry-run`, show the operator the inventory summary and the proposed sample with each page's selection reason, and stop for confirmation. This is the one point where a human can cheaply prevent a bad run.
2. Run the captures and automated verdicts for the confirmed sample.
3. Run `cluster.js` and report the clusters *before* any judgment. Automated findings alone already produce useful cluster data, and that's a genuine deliverable for free.
4. Site-level judgment pass: one pass over all pages' `nav-signature.json` files for the five cross-page criteria. Cheap, high value, always run.
5. Per-page judgment according to the chosen policy, page by page, writing each page's `run.json` as it completes so an interrupted run keeps its work. The skill reports its running position ("judged 4 of 6 selected pages") because this is the long part.
6. Re-run `cluster.js` (judgment findings add clusters), then `site-report.js`.

Ordering step 3 before step 5 is deliberate. It means a run that gets abandoned halfway still produced something, and it lets the operator see the cluster shape before deciding whether option A's cost is worth paying on this property.

## Build order

Step 0 comes first because the recommendation above rests on an estimate.

0. **Measure phase 1's judgment cost.** Re-run the full interactive audit on jonplummer.com and record actual token usage per judgment group. *Checkpoint:* a per-group cost table in this doc's margin or a follow-up note, and a decision on the judgment policy question. Everything downstream is cheaper to build once that's known.
1. **Property config and scope.** `properties/<slug>.json` schema, loader, and validation, with configs written for the three test properties. *Checkpoint:* the loader rejects a config with an unanchored `include` regex or a `maxPages` above a sane ceiling, and accepts all three real configs.
2. **Crawl and inventory.** `crawl.js` with sitemap discovery, breadth-first link crawl, robots.txt per RFC 9309, and the four bounds. *Checkpoint:* on `https://www.w3.org/WAI/demos/bad/before/home.html` with depth 2, the inventory contains exactly the five in-scope pages (home, news, tickets, survey, template) and records `../offsite.html` as excluded by the include regex. On `https://jonplummer.com/`, the inventory count matches a hand count of the site's pages. On `https://www.w3.org/WAI/` with `maxPages: 50`, the crawl stops at 50 and says which bound stopped it.
3. **Canonical fingerprint function.** One shared module, used by `capture.js`, `run-audit.js`, and the skill, returning `{selector, normalized, stability}`. Coordinate with whatever is landing in `capture.js` now. *Checkpoint:* the same nav link on two BAD demo pages produces one identical fingerprint; two distinct sibling list items produce two different fingerprints (this is the bug in today's `normalizeSelector`); an element with no id or class reports `stability: "positional"`.
4. **Template signature and sampler.** Signature computation, facet extraction, greedy set cover, seeded random sample at 10%, process inclusion, under-coverage detection. *Checkpoint:* on the BAD demo, all five pages carry the same template signature and the sampler with `structuredTarget: 12` reports `skippedSampling: true` and audits all five. On `https://www.w3.org/WAI/` with `structuredTarget: 12`, the sample covers at least three distinct template signatures, includes the start URL, and re-running with the same seed selects the identical page list.
5. **Site run driver.** `run-site-audit.js` and the `site-run.json` schema; per-page `run.json` files written under `pages/<slug>/` unchanged from phase 1. *Checkpoint:* `node scripts/report.js reports/<prop>/site-runs/<ts>/pages/home` renders a valid phase 1 report from a site run's page record – proof the page schema really didn't change. A run killed after page three leaves three complete page records and a resumable `site-run.json`.
6. **Clustering and rollup.** `cluster.js`, promotion rules, `applicablePages` denominators, stability gating, rollup lattice. *Checkpoint:* on the BAD demo's five pages, the missing-`alt` layout images cluster into single component defects with `pages: 5` and `spread: 1.0`; the sum of the clusters' "clears N findings" counts plus the page-defect count equals the total finding count across all five page records. Rollup shows `fail` for a criterion that fails on one page and passes on four, with correct counts.
7. **Cross-page criteria.** `nav-signature.json` in `capture.js`, the five site-scope house procedures, `checks-map.json` updates with `scope` and `siteEvidence`, and the site-level judgment pass in the skill. *Checkpoint:* on jonplummer.com, 3.2.3 and 3.2.4 return `pass` or `fail` with named pages instead of `needs-review`, and 2.4.5 returns `fail` with the note that only the nav menu was found. On the BAD demo before/ tree, 3.2.3 or 3.2.4 catches at least one real inconsistency (the demo is built to have them); on the after/ tree the same procedures return `pass`. On `https://www.w3.org/WAI/`, 2.4.5 and 2.4.8 return `pass` – it has search, a site map, and breadcrumbs, so a `fail` there means the procedure is wrong.
8. **Judgment policy.** Divergence scoring, `inherited`/`inheritedFrom` fields, `--judgment` flag, skill flow. *Checkpoint:* a 12-page run under `divergence` judges fewer pages than under `full`, every inherited criterion names its source page, and no inherited criterion renders as `pass` in the report.
9. **Site report.** `site-report.js`: clusters first, then page defects, then rollup, then the sample-based-evaluation statement with WCAG-EM's caveat quoted, then the instability appendix. *Checkpoint:* the report names its WCAG-EM version, sample size and method, contains no aggregate score, and prints the "unsampled pages may contain defects" sentence.

Test properties, named: `https://www.w3.org/WAI/demos/bad/before/` for the fail path (five pages, one template, deliberate defects, and two pages – tickets and survey – that are complete processes worth declaring in config), `https://www.w3.org/WAI/demos/bad/after/` for the pass path on the same content, `https://jonplummer.com/` as the real small property and the acceptance target for the four criteria, and `https://www.w3.org/WAI/` as the large property that exercises crawl bounds, sitemap discovery, multiple templates, and the 2.4.5/2.4.8 pass path.

## Verification

Beyond the per-step checkpoints, the phase is done when these hold:

- A full site run on the BAD demo before/ tree produces component-defect clusters whose finding counts reconcile exactly against the sum of the per-page records – nothing double-counted, nothing dropped.
- The same run on after/ produces materially fewer failures on the same criteria, using the same procedures.
- jonplummer.com's four target criteria carry real verdicts with named evidence, and 3.2.6 is decided rather than dismissed as `not-applicable` on the strength of one page.
- Re-running `sample.js` with the same seed and inventory selects the same pages; re-running `cluster.js` on an unchanged site run produces byte-identical clusters.
- `report.js` still renders any single page record out of a site run, unchanged.
- The site report contains no conformance claim and no score, and quotes WCAG-EM on why.
- A deliberately interrupted run resumes without re-capturing completed pages.

## Open questions for Jon

1. **Judgment cost policy.** Options A, B, and C above. My recommendation is C with A behind a flag, but the cost measurement in step 0 could change that – if a page turns out to cost far less than I'm estimating, A becomes the obvious answer and steps 7 and 8 get much simpler.
2. **Cluster promotion threshold.** I've proposed three pages, or half of applicable pages when fewer than six apply. That's a judgment call about false positives versus missed component fixes, and it's the number most likely to need tuning after the first real run.
3. **Where property configs live.** I've put them in `properties/<slug>.json`, committed, because scope definitions are authored artifacts that should be reviewable in git – but they contain URLs for Jon's own properties, and `reports/` is gitignored precisely to keep output out of the repo. If configs should be local-only too, they move under `reports/<property>/config.json` and lose their review trail.
4. **How much of WCAG-EM Step 2 a human must confirm.** The tool can derive common views, template types, and technologies. "Essential functionality" and "other relevant views" (WCAG-EM 2.b and 2.e – help pages, settings, authentication, financial transactions) are judgment about what the property is *for*. I've made them operator-supplied with derived suggestions. The alternative is letting Claude infer them from the crawl, which is cheap but puts a model's guess into the scope definition.
5. **Whether a run should ever auto-expand its sample.** WCAG-EM Step 4.3 says to go back to Step 3 when the random sample reveals new content types. I've made that a flag-and-stop rather than an automatic expansion, to keep cost predictable. Automatic expansion would be more faithful to the methodology.
6. **The WCAG-EM Report Tool's actual import schema.** I couldn't find it documented on `w3.org/WAI/eval/report-tool/` or in the repository README – I verified the tool exists at version 4.1.0 (11 August 2026) and that WCAG-EM Step 5.e recommends EARL, but not the tool's own JSON field names. Someone should read the source in `w3c/wai-wcag-em-report-tool` before we claim the export is mechanical. Until then, "mappable" is a design intention, not a verified fact.
7. **Authentication.** Still out of scope below, but WCAG-EM 2.e explicitly names authentication as a relevant view type, so any real client property will need it. Worth deciding whether that's phase 3 or a phase 2 addendum.

## What stays out of scope

Carried forward from phase 1 and still deferred: authenticated pages, VPAT 2.5 generation, statistics and differential reporting across runs, EARL export as an implemented feature (the schema stays mappable, the exporter isn't written), an ATAG module for authoring tools, a WCAG 3 registry, and a headless or scheduled runner with API-driven judgment.

New to this phase's deferral list:

- **Cross-run cluster diffing.** Fingerprints are stable across runs, so "did the fix land" is answerable, but comparing two site runs is its own reporting problem and belongs with the statistics work.
- **Interactive process traversal.** WCAG-EM Step 4.2 requires checking all interaction in a complete process – submitting forms, triggering error messages, walking a checkout. Phase 2 captures process pages statically and declares them process members; it doesn't drive them. That's a real gap against the methodology and the report must say so per run, not just here.
- **Automatic sample expansion** when the random sample reveals uncovered content types (open question 5).
- **Non-HTML resources.** PDFs, EPUB, and embedded documents are in WCAG-EM's technologies-relied-upon list and are excluded by config regex here.
- **Multi-origin properties.** `sameOriginOnly` can be turned off, but nothing is designed for a property spanning several hosts with different templates.
- **Crawl concurrency and rate tuning beyond a fixed delay.** A 300-page inventory crawl at 500 ms is fine; a 5,000-page one needs real politeness engineering.
- **Automated color and target-size measurement.** Several of jonplummer.com's `needs-review` verdicts (1.4.6, 1.4.11, 2.5.5, 2.5.8) are unresolved because axe's rules didn't execute or nothing measured pixels. Work on this is landing in phase 1 as I write – `capture.js` is gaining a `pointer-targets.json` artifact and the skill now downgrades experimental-rule findings – so phase 2 inherits whatever that produces and adds nothing of its own. If those verdicts are still `needs-review` when phase 2 starts, they will be `needs-review` on every sampled page, and the rollup will say so 12 times.
