# WCAG 2.2 audit — fixture-property
https://fixture.example/page.html · captured 2026-09-08T17:53:07 · levels A, AA, AAA · groups run: content, structure, visual

## Summary
| Verdict | Count |
| --- | --- |
| fail | 2 |
| needs-review | 1 |
| pass | 2 |
| not-applicable | 2 |
| pending-judgment | 1 |
| not-checked | 1 |

2 findings across 2 criteria.

⚠ 1 criterion awaits judgment evaluation — this report is incomplete.

## Failures

### 1.1.1 Non-text Content (Level A)
Procedure: act:23a2a8 · confidence: high

- **Images must have alternative text: Element does not have an alt attribute**
  - Selector: `img.logo`
  - Evidence: evidence/axe.json
  - Remedy: Images must have alternative text
  - References: [H37](https://www.w3.org/WAI/WCAG22/Techniques/html/H37)
  - Fingerprint: `act:23a2a8|img.logo`

### 1.3.1 Info and Relationships (Level A)
Procedure: axe:p-as-heading · confidence: medium
Includes findings from an axe experimental rule (higher false-positive rate per axe-core); verify by hand.

- **Bold text should not be used instead of headings**
  - Selector: `div.intro > p > b`
  - Evidence: evidence/axe.json
  - Remedy: Use a heading element instead of bold text
  - References: [H42](https://www.w3.org/WAI/WCAG22/Techniques/html/H42)
  - Fingerprint: `axe:p-as-heading|div.intro > p > b`

## Needs review

### 1.4.11 Non-text Contrast (Level AA)
Procedure: house:non-text-contrast
Component boundaries and outline-based focus indicators measured and adequate. A human must check the box-shadow focus indicator on .card-link, which computed style cannot resolve.

## Passed

| Num | Handle | Level | Procedure | Confidence |
| --- | --- | --- | --- | --- |
| 1.4.3 | Contrast (Minimum) | AA | act:afw4f7 | medium |
| 2.4.2 | Page Titled | A | act:c4a8a4 | high |

## Not applicable

| Num | Handle | Level | Reason |
| --- | --- | --- | --- |
| 1.2.4 | Captions (Live) | AA | No live streaming media on the page. |
| 4.1.1 | Parsing (Obsolete and removed) |  | Removed from WCAG 2.2; always satisfied per W3C. |

## Not checked / pending

| Num | Handle | Verdict | Reason |
| --- | --- | --- | --- |
| 2.1.1 | Keyboard | not-checked | judgment group 'keyboard' not run |
| 3.3.1 | Error Identification | pending-judgment |  |

## Unmapped automated findings

axe-core flagged these outside the WCAG criteria map (best-practice rules):

- **landmark-one-main**: Document should have one main landmark (1 node)

## Run details
- axe-core: 4.12.1
- playwright: 1.61.1
- registryDate: 2026-07-02T00:00:00Z
- checksMapAxeVersion: 4.12.1
- Evidence dir: evidence
