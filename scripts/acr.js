#!/usr/bin/env node
'use strict';

// acr.js — renders a run record as an Accessibility Conformance Report
// in the shape of VPAT 2.5Rev, WCAG edition.
//
// The honesty problem this file exists to handle: a VPAT has four
// conformance terms, and "we could not tell" is not one of them. A run
// record routinely contains criteria we deferred, skipped, or never
// judged. Silently rendering those as anything at all would turn an
// audit into a false claim, so they are marked Not Evaluated, counted,
// and stated at the top of the report. A report with any of those is
// labelled a draft.
//
// Usage:
//   node scripts/acr.js <run-dir> [--meta <file>] [--out <file>]

const fs = require('fs');
const path = require('path');

class AcrError extends Error {}

function fail(message) {
  throw new AcrError(message);
}

// The four terms VPAT 2.5Rev defines, plus the one we had to add.
const CONFORMANCE = {
  supports: 'Supports',
  partial: 'Partially Supports',
  doesNot: 'Does Not Support',
  notApplicable: 'Not Applicable',
  notEvaluated: 'Not Evaluated',
};

const LEVEL_TABLES = [
  { level: 'A', heading: 'Table 1: Success Criteria, Level A' },
  { level: 'AA', heading: 'Table 2: Success Criteria, Level AA' },
  { level: 'AAA', heading: 'Table 3: Success Criteria, Level AAA' },
];

// Verdict to conformance term. Deliberately conservative in one place:
// a failing criterion maps to Does Not Support rather than Partially
// Supports, because a run record does not track which instances of a
// criterion conformed. Overstating a failure is the safer error for the
// reader of a conformance claim; understating one is not.
const VERDICT_MAP = {
  pass: CONFORMANCE.supports,
  fail: CONFORMANCE.doesNot,
  'not-applicable': CONFORMANCE.notApplicable,
  'needs-review': CONFORMANCE.notEvaluated,
  'pending-judgment': CONFORMANCE.notEvaluated,
  'not-checked': CONFORMANCE.notEvaluated,
};

const UNEVALUATED_REASON = {
  'needs-review': 'Evidence available to this audit could not settle the criterion.',
  'pending-judgment': 'The judgment pass has not been run for this criterion.',
  'not-checked': 'Excluded from this run by the requested levels or judgment groups.',
};

function conformanceFor(criterion) {
  const term = VERDICT_MAP[criterion.verdict];
  if (!term) fail(`Criterion ${criterion.num} has unmappable verdict '${criterion.verdict}'.`);
  return term;
}

// --- remarks ----------------------------------------------------------------

// A VPAT remark is prose a procurement officer reads, not a defect
// dump. axe descriptions carry their whole failure summary — every
// alternative that would have satisfied the rule — which is useful in
// the audit report and unreadable here. Keep the leading statement of
// what is wrong, group findings that say the same thing, and name a few
// elements as examples.
function kindOf(description) {
  return String(description || '').split(':')[0].trim();
}

function summarizeFindings(findings) {
  const byKind = new Map();
  findings.forEach((f) => {
    const kind = kindOf(f.description) || 'Issue';
    if (!byKind.has(kind)) byKind.set(kind, []);
    byKind.get(kind).push(f.selector);
  });

  const total = `${findings.length} issue${findings.length === 1 ? '' : 's'} found.`;
  const sentences = [...byKind.entries()].map(([kind, selectors]) => {
    const shown = selectors.slice(0, 3).filter(Boolean);
    const suffix = selectors.length > shown.length
      ? `, and ${selectors.length - shown.length} more`
      : '';
    const where = shown.length > 0 ? ` (${shown.join(', ')}${suffix})` : '';
    const count = selectors.length > 1 ? ` ×${selectors.length}` : '';
    return `${kind}${count}${where}.`;
  });

  return [total, ...sentences].join(' ');
}

function remarksFor(criterion) {
  const parts = [];

  if (VERDICT_MAP[criterion.verdict] === CONFORMANCE.notEvaluated) {
    parts.push(UNEVALUATED_REASON[criterion.verdict]);
    if (criterion.notes) parts.push(criterion.notes);
    return parts.join(' ');
  }

  if (criterion.notes) parts.push(criterion.notes);

  const findings = criterion.findings || [];
  if (findings.length > 0) {
    parts.push(summarizeFindings(findings));
  }

  // The audit trail back to an authoritative procedure is the thing this
  // tool has that a hand-written VPAT usually does not.
  if (criterion.procedure) {
    parts.push(`Evaluated by procedure ${criterion.procedure}.`);
  }
  if (criterion.confidence === 'medium') {
    parts.push('Recorded at medium confidence; verify by hand before relying on it.');
  }

  return parts.join(' ') || 'No issues found against the procedure named for this criterion.';
}

// --- assembly ---------------------------------------------------------------

function escapePipes(text) {
  return String(text == null ? '' : text)
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim();
}

function criterionLabel(criterion, registry) {
  const entry = registry.get(criterion.num);
  const name = `${criterion.num} ${criterion.handle}`;
  return entry && entry.understandingUrl ? `[${name}](${entry.understandingUrl})` : name;
}

function summarize(criteria) {
  const counts = {};
  criteria.forEach((c) => {
    const term = conformanceFor(c);
    counts[term] = (counts[term] || 0) + 1;
  });
  return counts;
}

function renderAcr(run, options = {}) {
  const meta = options.meta || {};
  const registry = options.registry || new Map();

  const evaluated = run.criteria.filter((c) => VERDICT_MAP[c.verdict] !== CONFORMANCE.notEvaluated);
  const unevaluated = run.criteria.filter((c) => VERDICT_MAP[c.verdict] === CONFORMANCE.notEvaluated);
  const isDraft = unevaluated.length > 0;

  const lines = [];
  const productName = meta.productName || run.property;

  lines.push(`# Accessibility Conformance Report${isDraft ? ' (DRAFT — INCOMPLETE)' : ''}`);
  lines.push('');
  lines.push('Based on VPAT® Version 2.5Rev, WCAG edition');
  lines.push('');

  if (isDraft) {
    lines.push(`> **This report is not a conformance claim.** ${unevaluated.length} of ${run.criteria.length} success criteria were not evaluated, and are marked Not Evaluated below. A conformance claim requires every applicable criterion to carry one of the four VPAT terms. Resolve the Not Evaluated rows before this document is shown to anyone as a statement about the product.`);
    lines.push('');
  }

  // --- report information ---
  lines.push('## Report Information');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('| --- | --- |');
  lines.push(`| Name of Product/Version | ${escapePipes(productName)}${meta.productVersion ? ` ${escapePipes(meta.productVersion)}` : ''} |`);
  lines.push(`| Report Date | ${escapePipes(meta.reportDate || run.timestamp)} |`);
  lines.push(`| Product Description | ${escapePipes(meta.productDescription || `Web content at ${run.url}`)} |`);
  lines.push(`| Contact Information | ${escapePipes(meta.contact || 'Not supplied')} |`);
  lines.push(`| Notes | ${escapePipes(meta.notes || 'Generated from a single-page automated and judgment-based audit; see Scope below.')} |`);
  lines.push(`| Evaluation Methods Used | ${escapePipes(evaluationMethods(run))} |`);
  lines.push('');

  // --- scope, stated plainly ---
  lines.push('## Scope of this evaluation');
  lines.push('');
  lines.push(`This report covers a single page, ${run.url}, captured ${run.timestamp}. It does not cover the rest of the property, and a conformance claim for a whole product cannot be made from it. WCAG-EM sampling across a representative set of pages is the method that would support a product-level claim.`);
  lines.push('');
  if (run.judgmentGroupsRun && run.judgmentGroupsRun.length < 7) {
    lines.push(`This run evaluated only these judgment groups: ${run.judgmentGroupsRun.join(', ')}. Criteria belonging to the others were not examined.`);
    lines.push('');
  }

  // --- standards ---
  lines.push('## Applicable Standards/Guidelines');
  lines.push('');
  lines.push('| Standard/Guideline | Included In Report |');
  lines.push('| --- | --- |');
  const levels = run.levels || [];
  lines.push(`| Web Content Accessibility Guidelines 2.2 | Level A (Yes) Level AA (${levels.includes('AA') ? 'Yes' : 'No'}) Level AAA (${levels.includes('AAA') ? 'Yes' : 'No'}) |`);
  lines.push('');

  // --- terms ---
  lines.push('## Terms');
  lines.push('');
  lines.push('| Term | Definition |');
  lines.push('| --- | --- |');
  lines.push('| Supports | The functionality of the product has at least one method that meets the criterion without known defects, or meets it with equivalent facilitation. |');
  lines.push('| Partially Supports | Some functionality of the product does not meet the criterion. |');
  lines.push('| Does Not Support | The majority of product functionality does not meet the criterion. |');
  lines.push('| Not Applicable | The criterion is not relevant to the product. |');
  lines.push('| Not Evaluated | **Not a VPAT 2.5 term.** Used here for criteria this audit could not settle, because recording one of the four terms above would state a conclusion the evidence does not support. Every use is explained in the Remarks column. |');
  lines.push('');
  lines.push('This report does not use Partially Supports. A run record identifies which criteria failed but not which instances of a criterion conformed, so a failing criterion is recorded as Does Not Support. That overstates severity in some cases; understating it would be the worse error in a conformance claim.');
  lines.push('');

  // --- the tables ---
  lines.push('## WCAG 2.2 Report');
  lines.push('');

  LEVEL_TABLES.forEach(({ level, heading }) => {
    const rows = run.criteria.filter((c) => c.level === level);
    if (rows.length === 0) return;
    lines.push(`### ${heading}`);
    lines.push('');
    lines.push('| Criteria | Conformance Level | Remarks and Explanations |');
    lines.push('| --- | --- | --- |');
    rows
      .slice()
      .sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
      .forEach((c) => {
        lines.push(`| ${criterionLabel(c, registry)} | ${conformanceFor(c)} | ${escapePipes(remarksFor(c))} |`);
      });
    lines.push('');
  });

  // --- what is missing ---
  const counts = summarize(run.criteria);
  lines.push('## Summary');
  lines.push('');
  lines.push('| Conformance Level | Count |');
  lines.push('| --- | --- |');
  Object.values(CONFORMANCE).forEach((term) => {
    if (counts[term]) lines.push(`| ${term} | ${counts[term]} |`);
  });
  lines.push('');
  lines.push(`${evaluated.length} of ${run.criteria.length} criteria carry a VPAT conformance term.`);
  lines.push('');

  if (isDraft) {
    lines.push('### Criteria not evaluated');
    lines.push('');
    lines.push('Each of these needs resolving before the document is a conformance claim.');
    lines.push('');
    lines.push('| Criteria | Level | Why not evaluated |');
    lines.push('| --- | --- | --- |');
    unevaluated
      .slice()
      .sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
      .forEach((c) => {
        // The criterion's own note says what a human should check;
        // prefer it over the generic category reason.
        const why = c.notes ? `${UNEVALUATED_REASON[c.verdict]} ${c.notes}` : UNEVALUATED_REASON[c.verdict];
        lines.push(`| ${c.num} ${c.handle} | ${c.level || '—'} | ${escapePipes(why)} |`);
      });
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

function evaluationMethods(run) {
  const tv = run.toolVersions || {};
  const bits = [
    'Automated testing with axe-core driven through Playwright, followed by a criterion-by-criterion judgment evaluation against the procedure named for each criterion (an ACT rule where one exists, otherwise a documented house procedure citing the W3C Understanding document).',
    tv['axe-core'] ? `axe-core ${tv['axe-core']}.` : null,
    tv.playwright ? `Playwright ${tv.playwright}.` : null,
    tv.registryDate ? `WCAG registry fetched ${tv.registryDate}.` : null,
    'A clean automated result is never recorded as conformance on its own.',
  ].filter(Boolean);
  return bits.join(' ');
}

// --- CLI --------------------------------------------------------------------

function loadRegistry() {
  const criteriaPath = path.join(__dirname, '..', 'registry', 'criteria.json');
  if (!fs.existsSync(criteriaPath)) return new Map();
  const doc = JSON.parse(fs.readFileSync(criteriaPath, 'utf8'));
  return new Map(doc.criteria.map((c) => [c.num, c]));
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args[0].startsWith('--')) {
    fail('Usage: node scripts/acr.js <run-dir> [--meta <file>] [--out <file>]');
  }
  const parsed = { runDir: args[0], metaPath: null, outPath: null };
  for (let i = 1; i < args.length; i += 1) {
    if (args[i] === '--meta') { parsed.metaPath = args[i + 1]; i += 1; } else if (args[i] === '--out') { parsed.outPath = args[i + 1]; i += 1; } else fail(`Unknown argument: ${args[i]}`);
  }
  return parsed;
}

function main(argv) {
  const { runDir, metaPath, outPath } = parseArgs(argv);

  const runPath = path.join(runDir, 'run.json');
  if (!fs.existsSync(runPath)) fail(`No run.json at ${runPath}`);
  const run = JSON.parse(fs.readFileSync(runPath, 'utf8'));

  let meta = {};
  if (metaPath) {
    if (!fs.existsSync(metaPath)) fail(`No metadata file at ${metaPath}`);
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  }

  const acr = renderAcr(run, { meta, registry: loadRegistry() });
  const target = outPath || path.join(runDir, 'acr.md');
  fs.writeFileSync(target, acr, 'utf8');

  const unevaluated = run.criteria.filter((c) => VERDICT_MAP[c.verdict] === CONFORMANCE.notEvaluated);
  process.stdout.write(`${target}\n`);
  if (unevaluated.length > 0) {
    process.stdout.write(
      `DRAFT: ${unevaluated.length} of ${run.criteria.length} criteria are Not Evaluated. `
      + 'This is not a conformance claim until they are resolved.\n',
    );
    return 1;
  }
  process.stdout.write('All criteria carry a VPAT conformance term.\n');
  return 0;
}

module.exports = {
  AcrError, CONFORMANCE, VERDICT_MAP, conformanceFor, remarksFor, renderAcr, evaluationMethods,
};

if (require.main === module) {
  try {
    process.exit(main(process.argv));
  } catch (err) {
    if (err instanceof AcrError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(2);
    }
    throw err;
  }
}
