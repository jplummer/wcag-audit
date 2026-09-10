#!/usr/bin/env node
'use strict';

// report.js — renders a markdown report from a run record (run.json).
// Pure renderer: no network, no Playwright, no axe. Reads run.json from
// the given run dir and writes report.md next to it.
//
// Usage:
//   node scripts/report.js <run-dir>

const fs = require('fs');
const path = require('path');

const VERDICT_ORDER = [
  'fail',
  'needs-review',
  'pass',
  'not-applicable',
  'pending-judgment',
  'not-checked',
];

// ReportError carries an operator-facing message. fail() throws rather
// than calling process.exit so renderReport and its helpers can be unit
// tested; the CLI entry point at the bottom catches it, prints the
// message, and exits 1 — same behaviour an operator saw before.
class ReportError extends Error {}

function fail(message) {
  throw new ReportError(message);
}

function loadRun(runDir) {
  const runPath = path.join(runDir, 'run.json');
  if (!fs.existsSync(runPath)) {
    fail(`report.js: no run.json found at ${runPath}`);
  }
  let raw;
  try {
    raw = fs.readFileSync(runPath, 'utf8');
  } catch (err) {
    fail(`report.js: could not read ${runPath}: ${err.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    fail(`report.js: ${runPath} is not valid JSON: ${err.message}`);
  }
  return undefined; // unreachable, keeps linters happy
}

function validateVerdicts(run) {
  run.criteria.forEach((c) => {
    if (!VERDICT_ORDER.includes(c.verdict)) {
      fail(`report.js: criterion ${c.num} has unknown verdict '${c.verdict}' — contract violation`);
    }
  });
}

// --- small rendering helpers -------------------------------------------

function linkTextFor(url) {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length > 0) return segments[segments.length - 1];
    return parsed.hostname;
  } catch (err) {
    return url;
  }
}

function renderRefs(refs) {
  if (!refs || refs.length === 0) return '';
  return refs.map((url) => `[${linkTextFor(url)}](${url})`).join(', ');
}

function countByVerdict(criteria) {
  const counts = {};
  criteria.forEach((c) => {
    counts[c.verdict] = (counts[c.verdict] || 0) + 1;
  });
  return counts;
}

// --- section renderers ---------------------------------------------------

function renderSummary(run, counts) {
  const lines = [];
  lines.push('## Summary');
  lines.push('| Verdict | Count |');
  lines.push('| --- | --- |');
  VERDICT_ORDER.forEach((v) => {
    if (counts[v]) lines.push(`| ${v} | ${counts[v]} |`);
  });
  lines.push('');

  const totalFindings = run.criteria.reduce((sum, c) => sum + (c.findings ? c.findings.length : 0), 0);
  const criteriaWithFindings = run.criteria.filter((c) => c.findings && c.findings.length > 0).length;
  lines.push(
    `${totalFindings} ${totalFindings === 1 ? 'finding' : 'findings'} across `
    + `${criteriaWithFindings} ${criteriaWithFindings === 1 ? 'criterion' : 'criteria'}.`,
  );

  const pendingCount = counts['pending-judgment'] || 0;
  if (pendingCount > 0) {
    lines.push('');
    lines.push(
      pendingCount === 1
        ? '⚠ 1 criterion awaits judgment evaluation — this report is incomplete.'
        : `⚠ ${pendingCount} criteria await judgment evaluation — this report is incomplete.`,
    );
  }

  return lines.join('\n');
}

function renderFailures(failures) {
  if (failures.length === 0) return null;
  const lines = ['## Failures'];
  failures
    .slice()
    .sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
    .forEach((c) => {
      lines.push('');
      lines.push(`### ${c.num} ${c.handle} (Level ${c.level})`);
      lines.push(`Procedure: ${c.procedure} · confidence: ${c.confidence}`);
      if (c.notes) lines.push(c.notes);
      (c.findings || []).forEach((f) => {
        lines.push('');
        lines.push(`- **${f.description}**`);
        lines.push(`  - Selector: \`${f.selector}\``);
        lines.push(`  - Evidence: ${f.evidence}`);
        lines.push(`  - Remedy: ${f.remedy}`);
        lines.push(`  - References: ${renderRefs(f.remedyRefs)}`);
        lines.push(`  - Fingerprint: \`${f.fingerprint}\``);
      });
    });
  return lines.join('\n');
}

function renderNeedsReview(criteria) {
  if (criteria.length === 0) return null;
  const lines = ['## Needs review'];
  criteria.forEach((c) => {
    lines.push('');
    lines.push(`### ${c.num} ${c.handle} (Level ${c.level})`);
    lines.push(`Procedure: ${c.procedure}`);
    if (c.notes) lines.push(c.notes);
  });
  return lines.join('\n');
}

function renderPassed(criteria) {
  if (criteria.length === 0) return null;
  const lines = ['## Passed', '', '| Num | Handle | Level | Procedure | Confidence |', '| --- | --- | --- | --- | --- |'];
  criteria
    .slice()
    .sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
    .forEach((c) => {
      lines.push(`| ${c.num} | ${c.handle} | ${c.level} | ${c.procedure} | ${c.confidence} |`);
    });
  return lines.join('\n');
}

function renderNotApplicable(criteria) {
  if (criteria.length === 0) return null;
  const lines = ['## Not applicable', '', '| Num | Handle | Level | Reason |', '| --- | --- | --- | --- |'];
  criteria
    .slice()
    .sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
    .forEach((c) => {
      lines.push(`| ${c.num} | ${c.handle} | ${c.level} | ${c.notes || ''} |`);
    });
  return lines.join('\n');
}

function renderNotCheckedPending(criteria) {
  if (criteria.length === 0) return null;
  const lines = ['## Not checked / pending', '', '| Num | Handle | Verdict | Reason |', '| --- | --- | --- | --- |'];
  criteria
    .slice()
    .sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
    .forEach((c) => {
      lines.push(`| ${c.num} | ${c.handle} | ${c.verdict} | ${c.notes || ''} |`);
    });
  return lines.join('\n');
}

function renderUnmapped(run) {
  const rules = run.unmappedAxeViolations || [];
  if (rules.length === 0) return null;
  const lines = [
    '## Unmapped automated findings',
    '',
    'axe-core flagged these outside the WCAG criteria map (best-practice rules):',
  ];
  rules.forEach((r) => {
    lines.push('');
    lines.push(`- **${r.axeRule}**: ${r.help} (${r.nodes} node${r.nodes === 1 ? '' : 's'})`);
  });
  return lines.join('\n');
}

function renderRunDetails(run) {
  const lines = ['## Run details'];
  const tv = run.toolVersions || {};
  Object.keys(tv).forEach((key) => {
    lines.push(`- ${key}: ${tv[key]}`);
  });
  lines.push(`- Evidence dir: ${run.evidenceDir}`);
  return lines.join('\n');
}

// --- main -----------------------------------------------------------------

// renderReport is the whole report as a string: pure, no filesystem, so
// it can be golden-file tested against a canned run record.
function renderReport(run) {
  validateVerdicts(run);

  const counts = countByVerdict(run.criteria);

  const failures = run.criteria.filter((c) => c.verdict === 'fail');
  const needsReview = run.criteria.filter((c) => c.verdict === 'needs-review');
  const passed = run.criteria.filter((c) => c.verdict === 'pass');
  const notApplicable = run.criteria.filter((c) => c.verdict === 'not-applicable');
  const notCheckedPending = run.criteria.filter(
    (c) => c.verdict === 'not-checked' || c.verdict === 'pending-judgment',
  );

  const header = [
    `# WCAG 2.2 audit — ${run.property}`,
    `${run.url} · captured ${run.timestamp} · levels ${run.levels.join(', ')} · groups run: ${run.judgmentGroupsRun.join(', ')}`,
  ].join('\n');

  const sections = [
    header,
    renderSummary(run, counts),
    renderFailures(failures),
    renderNeedsReview(needsReview),
    renderPassed(passed),
    renderNotApplicable(notApplicable),
    renderNotCheckedPending(notCheckedPending),
    renderUnmapped(run),
    renderRunDetails(run),
  ].filter(Boolean);

  return `${sections.join('\n\n')}\n`;
}

function main(argv) {
  const runDir = argv[2];
  if (!runDir) {
    fail('report.js: missing required <run-dir> argument\nUsage: node scripts/report.js <run-dir>');
  }
  if (!fs.existsSync(runDir) || !fs.statSync(runDir).isDirectory()) {
    fail(`report.js: run dir does not exist: ${runDir}`);
  }

  const run = loadRun(runDir);
  const report = renderReport(run);

  const reportPath = path.join(runDir, 'report.md');
  fs.writeFileSync(reportPath, report, 'utf8');

  process.stdout.write(`${reportPath}\n`);
  const counts = countByVerdict(run.criteria);
  const countLine = VERDICT_ORDER
    .filter((v) => counts[v])
    .map((v) => `${v}: ${counts[v]}`)
    .join(', ');
  process.stdout.write(`${countLine}\n`);
}

// --- exports / CLI entry ----------------------------------------------------

module.exports = {
  ReportError,
  VERDICT_ORDER,
  countByVerdict,
  linkTextFor,
  renderRefs,
  renderReport,
  validateVerdicts,
};

if (require.main === module) {
  try {
    main(process.argv);
  } catch (err) {
    if (err instanceof ReportError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
}
