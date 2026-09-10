---
name: wcag-audit
description: Run a full WCAG 2.2 audit of a public page — automated axe checks plus judgment evaluation of every remaining success criterion, producing a run record and markdown report. Use when asked to audit a page or site for accessibility/WCAG compliance.
---

# WCAG page audit

Audit one public page against all 87 WCAG 2.2 success criteria. Scripts do the deterministic work; you do the judgment work, criterion by criterion, following the procedure the checks map names — never an improvised check.

Don't use the session task tracker (TaskCreate/TaskUpdate) for this workflow — `run.json` is the source of truth for progress; a separate tracker just duplicates it and stalls mid-run on some models.

Usage: `/wcag-audit <url> [--groups content,structure,...] [--levels A,AA]`

## Phase 1: capture and automated verdicts

```
node scripts/run-audit.js <url> [--property <slug>] [--groups all] [--levels A,AA,AAA]
```

This captures the evidence bundle and writes `reports/<property>/runs/<timestamp>/run.json` with one entry per criterion. Automated (axe) failures are already recorded as `fail` with findings; findings sourced from an axe `experimental`-tagged rule (see `evidence/axe.json`'s `experimentalRuleIds` list) are automatically downgraded to `confidence: medium` with a note, since axe itself documents those rules as more prone to false positives — treat them as a strong hint, not a settled fail. Note the run directory it prints; everything below happens there.

If the script errors, stop and show the user the error — do not improvise a capture.

## Phase 2: judgment passes

Read `run.json`. Criteria with verdict `pending-judgment` are yours. Work group by group (one pass per group over shared evidence — never one evidence-load per criterion). For each group in `judgmentGroupsRun`, load only that group's evidence:

| Group | Load |
|---|---|
| content | dom.html, screenshot-full.png, page-meta.json |
| structure | dom.html, page-meta.json, screenshot-full.png |
| keyboard | tab-order.json, screenshot-full.png |
| forms | dom.html, screenshot-full.png |
| visual | screenshot-full.png, screenshot-320w.png, screenshot-zoom200.png, screenshot-textspacing.png, axe.json (incomplete entries), pointer-targets.json (target size, component-boundary contrast), tab-order.json (focus-indicator contrast) |
| media | dom.html |
| behavior | dom.html, screenshot-full.png |

dom.html can be large: read it in slices or grep for the elements the group's criteria concern (imgs and alt for content; form controls and labels for forms; handlers, animation, and media elements for media/behavior).

For each pending criterion in the group:

1. Look up its entry in `registry/checks-map.json`: the `procedureRefs`, `house` procedure, and `hint` tell you what to check and against what evidence. For `act:<id>` refs, `registry/act-rules.json` has the rule's description; the hint operationalizes it against our evidence bundle.
2. Decide the verdict:
   - `not-applicable` — the procedure's applicability doesn't hold (no video for captions, no forms for labels). Say why in a note.
   - `pass` — you checked the applicable content and it conforms.
   - `fail` — record one finding per distinct problem (see finding rules below).
   - `needs-review` — evidence can't settle it (behavioral checks a static capture can't exercise, contrast you can't measure, cross-page criteria). Always include a note saying what a human should check. If your confidence in a pass/fail would be low, use `needs-review` instead — a wrong verdict is worse than an honest deferral.
3. Set `confidence`: `high` (clear evidence), `medium` (judgment call, decent evidence). There is no low — that's `needs-review`.
4. Record `procedure` as the ref you actually followed (e.g. `act:oj04fd` or `house:focus-order`).

Finding rules (schema matches existing axe findings in run.json):
- `description` — what is wrong, concretely, naming the element.
- `selector` — CSS selector for the element.
- `fingerprint` — `<procedure>|<normalized selector>`: strip nth-child/nth-of-type, prefer class/id-based selectors, so the same component on another page produces the same fingerprint.
- `evidence` — the evidence file that shows it (e.g. `evidence/screenshot-full.png`).
- `remedy` — how to fix it, in plain language.
- `remedyRefs` — W3C citations: technique URLs from `registry/criteria.json` for this criterion, and the ARIA APG pattern URL (https://www.w3.org/WAI/ARIA/apg/patterns/) when the fix is a widget-semantics fix.

Update `run.json` as you complete each group (edit the file directly). Criteria in groups not listed in `judgmentGroupsRun` stay `not-checked` — leave them alone.

Also review the criterion-level `axeIncomplete` entries where present (axe couldn't decide); resolve them into your verdict for that criterion.

## Phase 3: report

```
node scripts/report.js reports/<property>/runs/<timestamp>
```

Then give the user the summary: counts by verdict, the failed criteria with their worst findings, and where the full report and run record live. If any criteria are `needs-review`, list what a human should verify by hand.

## Rules

- Every verdict names its procedure. If a criterion has no checks-map entry, stop — the registry is out of date; run `node registry/fetch-sources.js`, report what changed, and ask before proceeding.
- Never mark `pass` because axe found nothing — axe silence only means axe silence; `partial` and `judgment` criteria need your evaluation.
- Never re-run capture to "fix" evidence; if evidence is unusable (blank screenshots, empty trace), report it and stop.
- Don't inflate confidence. The report's credibility is the product.
