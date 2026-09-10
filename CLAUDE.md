# wcag-audit — agent instructions

Read README.md first for the architecture, and docs/commands.md for how to run anything. The design docs in docs/ are the contract; check them before changing schemas or scope.

## Ground rules

- Every criterion verdict must name its procedure (`act:<id>` or `house:<slug>`) — no improvised checks. If a check isn't in registry/checks-map.json, add it there first.
- The W3C JSON files are the only source for criteria and ACT rule content. Never hand-edit criteria.json or act-rules.json; regenerate with `node registry/fetch-sources.js`.
- checks-map.json IS hand-maintained. When fetch-sources reports upstream changes (new/changed SCs or rules), update the checks map to match and note the change in the report.
- Findings need a `fingerprint` (procedure ID + class-based selector, no nth-child) — a later phase clusters these across pages to spot component-level fixes.
- run.json schema changes require updating the design doc and report.js together.
- Never commit; Jon reviews and approves all commits.

## Verification

- `npm test` first — it's offline and takes under a second. Registry drift, verdict assignment, and report rendering are all covered there, so a red suite tells you what broke before you spend a minute on a capture run. Never edit a test to make it green without establishing that the old assertion was actually wrong.
- Registry: criteria.json has 87 criteria; act-rules.json has 94 rules (37 approved). Re-run reports "no changes" when clean.
- Capture: evidence bundle complete and non-empty; open a screenshot to confirm rendering.
- Audit: on https://www.w3.org/WAI/demos/bad/ the automated verdicts must show failures matching axe's own report.
