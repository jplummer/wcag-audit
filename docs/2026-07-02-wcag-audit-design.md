# WCAG audit routine — design and phase 1 plan

## Context

Jon wants a repeatable routine for WCAG compliance audits of web properties: run it against a page (later a whole site), get a verdict on every success criterion, keep run history per property, and eventually generate VPATs and violation-with-remedy reports plus statistics over time. Not a product — a tool he runs himself, interactively at first, headless later.

Decisions made in brainstorming:
- **Coverage:** full — automated checks (axe-core) for the deterministic criteria, Claude judgment for the rest, with the judgment layer configurable so a run can be dialed down to a subset ("build 1 with 3 in mind").
- **Standard:** WCAG 2.2, all levels (A/AA/AAA). Registry is versioned so WCAG 3 and differential reporting can be added later.
- **Invocation:** both interactive and headless, interactive first — so deterministic work lives in scripts and a skill orchestrates them.
- **Architecture:** project repo + scripts + orchestration skill.
- **Authority:** ground every layer in W3C sources — nothing authoritative missed. The full source inventory is below.

## Authoritative sources and the role each plays

All verified reachable and machine-readable where claimed:

| Source | What it is | Role here |
|---|---|---|
| [WCAG 2.2 machine-readable data](https://www.w3.org/WAI/WCAG22/wcag.json) | Official W3C JSON: all 87 success criteria with number, name, level, versions, normative text, and per-SC sufficient/advisory/failure techniques | The criteria registry. Re-fetch + diff = staying current |
| [ACT rules mapping](https://raw.githubusercontent.com/w3c/wcag-act-rules/main/wcag-mapping.json) (w3c/wcag-act-rules) | 94 formal test rules (37 approved, 57 proposed) mapped to SCs, with rule type, input aspects, applicability and expectations; covers 39 of the 87 SCs | The test procedures. Where an ACT rule exists, both the automated layer and Claude's judgment follow it instead of improvised checks |
| [ACT Rules Format 1.1](https://www.w3.org/TR/act-rules-format/) | The spec defining how a test rule is written (applicability, expectations, assumptions) | The schema for our own check definitions — SCs with no ACT rule get a house procedure written in the same shape, clearly marked non-W3C |
| [Understanding WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/) | Per-SC intent, benefits, and examples | Judgment guidance for the 48 SCs without ACT rules; linked per criterion in the registry |
| [Techniques for WCAG 2.2](https://www.w3.org/WAI/WCAG22/Techniques/) | Per-SC sufficient techniques and documented failures | Primary remedy source — every finding cites the technique(s) that fix it. Already embedded in wcag.json |
| [ARIA APG](https://www.w3.org/WAI/ARIA/apg/) | Authoritative widget patterns (correct roles, states, keyboard behavior) | Remedy source for interactive-component findings (custom widgets, keyboard, name/role/value) |
| [WCAG-EM](https://www.w3.org/TR/WCAG-EM/) + [WAI evaluation guidance](https://www.w3.org/WAI/standards-guidelines/evaluation/) | W3C methodology for evaluating whole websites: scope, explore, sample, evaluate, report | The methodology for the later whole-site phase (page sampling, aggregation, report structure). Its report data format (used by the WCAG-EM Report Tool) informs our run-record schema so a future export is straightforward |
| EARL | W3C's machine-readable evaluation result format | Optional later export target for interoperability; run.json fields chosen so mapping is mechanical |
| [ATAG 2.0](https://www.w3.org/WAI/standards-guidelines/atag/) | Guidelines for authoring tools | Applies only when the audited property is an authoring tool (CMS, editor). Out of phase 1; registry layout leaves room for an ATAG module later |
| [WCAG 3 drafts](https://www.w3.org/WAI/standards-guidelines/wcag/) | Successor standard, still a working draft | Not ingested yet (unstable); registry is keyed by standard+version so it slots in alongside 2.2 when useful |

## Architecture

New project at `~/Projects/wcag-audit` (git repo):

```
wcag-audit/
  README.md                 — purpose, how to run, how to add a property, source inventory
  CLAUDE.md                 — agent instructions for working in this repo
  docs/                     — design docs and specs; this plan lands here as 2026-07-02-wcag-audit-design.md at scaffold time, and future specs live here too
  package.json              — playwright, @axe-core/playwright
  registry/
    fetch-sources.js        — fetch wcag.json + wcag-mapping.json → normalize → criteria.json, act-rules.json; diff against previous and report changes
    criteria.json           — normalized registry (committed): num, id, handle, level, versions, plain-text requirement, Understanding/Techniques links
    act-rules.json          — normalized ACT rules (committed): id, name, SC mapping, rule type, input aspects, applicability/expectations text, approved vs. proposed
    checks-map.json         — per-criterion evaluation plan: method (automated | partial | judgment), axe rule IDs, ACT rule IDs, judgment group, and — for SCs with no ACT rule — a house procedure in ACT format citing its Understanding doc
  scripts/
    capture.js              — Playwright: load URL, run axe-core, write evidence bundle
    run-audit.js            — create a run record: one entry per criterion, automated verdicts filled from axe results via checks-map
    report.js               — run record → markdown report (pass / fail / needs-review by criterion, findings with remedies citing Techniques/APG)
  reports/                  — gitignored; run output lives here, not committed
    <property-slug>/runs/<timestamp>/
      run.json              — the run record (schema below)
      evidence/             — axe.json, dom.html, screenshots, tab-order.json, page-meta.json
  .claude/skills/wcag-audit/SKILL.md   — orchestration skill (interactive driver)
```

Later additions (out of scope for phase 1, but the layout leaves room): `scripts/vpat.js`, `scripts/stats.js`, WCAG-EM-based crawler/sampler for whole-site audits, auth support, EARL export, ATAG module, WCAG 3 registry, headless judgment runner using the API.

## The three layers

**1. Registry (ingestion).** `fetch-sources.js` pulls both W3C JSON files, flattens them, strips HTML from normative text, and records source dates. Re-running diffs old vs. new and prints what changed — that's the "keep up to date" mechanism, and it also catches ACT rules moving from proposed to approved. `checks-map.json` is then built per criterion (note: during authoring, the planned `automated` tier was dropped — no criterion's clean axe result is trustworthy as a pass, so the map uses `partial`/`judgment`/`obsolete` and axe results only ever produce fail verdicts automatically):
- `automated` — an approved ACT rule exists and axe-core implements it (axe tags rules with SC and ACT rule IDs); a clean result is trustworthy
- `partial` — automation catches some failures but can't confirm a pass (e.g., 1.1.1: axe finds missing alt text; only judgment can call bad alt text). Gets both an automated pass and a judgment pass
- `judgment` — manual-only. If an ACT rule exists (many manual ones do), Claude follows its applicability/expectations verbatim; for the ~48 SCs with no ACT rule, a house procedure written in ACT Rules Format style, citing the Understanding doc
Each `partial`/`judgment` criterion is assigned a judgment group (see layer 3).

**2. Capture + automated verdicts (scripts).** `capture.js` loads the page in Playwright and writes the evidence bundle:
- axe-core full results
- serialized rendered DOM
- full-page screenshot, plus viewport screenshots at desktop width, 320 px width (SC 1.4.10 reflow), and 200% zoom (SC 1.4.4)
- text-spacing override screenshot (SC 1.4.12)
- tab-order trace: sequentially focus every focusable element, record its selector/name/role and whether a focus indicator is visible (SC 2.4.3, 2.4.7)
- page metadata: title, `lang`, viewport meta, headings/landmarks outline

`run-audit.js` builds `run.json` with one entry per criterion and fills verdicts for `automated` criteria from axe results. Everything else starts as `pending-judgment`.

Run record schema (`run.json`):
```json
{
  "property": "example-com",
  "url": "https://example.com/",
  "timestamp": "2026-07-05T...",
  "wcagVersion": "2.2",
  "levels": ["A", "AA", "AAA"],
  "judgmentGroupsRun": ["content", "structure", "keyboard", "forms", "visual", "media", "behavior"],
  "toolVersions": { "axe-core": "x.y.z", "registryDate": "...", "actRulesDate": "..." },
  "criteria": [
    {
      "num": "1.1.1",
      "level": "A",
      "verdict": "pass | fail | needs-review | not-applicable | not-checked",
      "method": "partial | judgment | obsolete",
      "procedure": "act:5f99a7 | house:page-title-descriptive",
      "confidence": "high | medium | low",
      "findings": [
        { "description": "...", "selector": "...", "fingerprint": "act:5f99a7|nav.site-menu>a.dropdown-toggle", "evidence": "evidence/screenshot-3.png", "remedy": "...", "remedyRefs": ["https://www.w3.org/WAI/WCAG22/Techniques/html/H37", "https://www.w3.org/WAI/ARIA/apg/patterns/..."] }
      ]
    }
  ]
}
```
The `procedure` field records which ACT rule or house procedure produced the verdict — that's the audit trail back to the authoritative source. The `fingerprint` field (procedure ID + normalized selector, class-based rather than nth-child so it's stable across pages) exists so a later multi-page phase can cluster identical violations: the same fingerprint appearing across many pages means the fix belongs in a component or pattern library, not in per-page cleanup. Single-page runs just carry the field. Verdict vocabulary maps cleanly onto VPAT conformance terms later (pass → Supports, etc.), and the field set is chosen so an EARL or WCAG-EM Report Tool export is mechanical. `not-checked` records criteria whose judgment group was skipped in a dialed-down run — the "3 in mind" part.

**3. Judgment pass (skill).** `.claude/skills/wcag-audit/SKILL.md` defines the interactive flow: run the scripts, then evaluate `pending-judgment` criteria in groups (one pass per group over shared evidence, not 87 separate evaluations — keeps token cost sane):
- `content` — alt text quality, link purpose, page title, language of parts (DOM + screenshots)
- `structure` — headings, landmarks, info-and-relationships, meaningful sequence (outline + DOM)
- `keyboard` — focus order sensible, visible focus, no traps, bypass blocks (tab-order trace + focus screenshots)
- `forms` — labels, instructions, error identification/suggestion (DOM + screenshots; error states best-effort on a static pass)
- `visual` — reflow, text spacing, zoom, use of color, contrast edge cases axe flagged as needs-review (the special screenshots)
- `media` — audio/video alternatives, captions, audio description, audio control (added during checks-map authoring; 1.2.x didn't fit the original five groups)
- `behavior` — timing, flashing, animation, pointer gestures and cancellation, motion actuation (added during checks-map authoring)

For each criterion the skill points Claude at the procedure from checks-map (ACT rule or house procedure) rather than letting it improvise. Each judgment verdict carries a confidence marker; low-confidence verdicts render as `needs-review` in the report. The run config (CLI flag or skill argument) selects which groups run; default is all.

`report.js` renders `run.json` to markdown: summary counts, then criteria grouped by verdict, findings with selectors, remedies, and W3C citations.

## Phase 1 build order

1. **Scaffold repo** — `~/Projects/wcag-audit`, git init, package.json, Playwright + axe-core installed, README and CLAUDE.md stubs including the source inventory, and `docs/` seeded with this design doc.
2. **Registry** — `fetch-sources.js`; generate and commit `criteria.json` (verify 87 criteria) and `act-rules.json` (verify 94 rules, 37 approved); spot-check against the W3C quick reference and ACT rules pages.
3. **Checks map** — classify all 87 criteria using ACT rules + axe metadata as the authority; write house procedures (ACT-format) for SCs lacking rules. The most careful piece of work in the phase.
4. **Capture** — `capture.js` against a known public page; confirm the evidence bundle is complete and screenshots/tab-trace are usable.
5. **Run record** — `run-audit.js` producing `run.json` with automated verdicts filled and procedures recorded.
6. **Skill** — SKILL.md orchestration + judgment groups; run a full audit end-to-end on one public page.
7. **Report** — `report.js` markdown output: the pass/fail list Jon asked for as the first deliverable.

Each step is verifiable on its own before moving on. Test pages: W3C's before/after demo site (w3.org/WAI/demos/bad/) so both pass and fail paths get exercised, plus one real page of Jon's choosing (jonplummer.com is a natural candidate).

## Execution strategy (cost control)

Jon wants coding outsourced to cheaper models where sensible. Split:
- **Sonnet subagents** implement the mechanical, well-specified scripts — steps 2, 4, 5, and 7 (`fetch-sources.js`, `capture.js`, `run-audit.js`, `report.js`). Each gets a self-contained spec with the file layout, schema, and verification command, and each deliverable is verified by running it before acceptance.
- **Fable directly** handles step 3 (checks-map classification and house procedures — judgment-heavy), step 6 (SKILL.md), task specification, and review of subagent output.
- Batch tasks into whole-script chunks; per-function subagent dispatch wastes the startup cost.

## Verification

- `node registry/fetch-sources.js` → `criteria.json` has 87 criteria and `act-rules.json` has 94 rules; re-running reports "no changes"; spot-check three criteria (one per level) and two ACT rules against the W3C pages.
- `node scripts/capture.js <url>` → evidence bundle present and non-empty; open screenshots to confirm they rendered.
- `node scripts/run-audit.js <url>` on the W3C "bad" demo page → automated criteria show fails that match axe's own report, each citing its ACT rule.
- Full interactive audit via the skill on one page → every one of the 87 criteria has a verdict other than `pending-judgment`; report renders with remedy citations; a second run on the same page produces a second run directory (history works).
- Deliberately dial down (`--groups keyboard`) → skipped criteria show `not-checked`, proving the configurable tier.

## Out of scope for phase 1 (recorded for later)

Whole-site crawling with WCAG-EM sampling and aggregation, authenticated pages, VPAT 2.5 generation, statistics/differential reporting across runs, cross-page violation clustering by fingerprint (same element + same violation across pages → flag as a component/pattern-library fix, the high-leverage remediation), EARL export, ATAG module for authoring tools, WCAG 3 registry, headless/scheduled runner with API-driven judgment.
