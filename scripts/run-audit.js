#!/usr/bin/env node
'use strict';

// run-audit.js — orchestrates a capture and produces the run record
// (run.json) that the judgment pass (a Claude skill) and report.js
// consume.
//
// Usage:
//   node scripts/run-audit.js <url> [--property <slug>] [--groups all|content,structure,...] [--levels A,AA,AAA]

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const axeCore = require('axe-core');

const ROOT_DIR = path.join(__dirname, '..');
const ALL_LEVELS = ['A', 'AA', 'AAA'];

// AuditError carries an operator-facing message. fail() throws rather
// than calling process.exit so the pure functions below can be unit
// tested; the CLI entry point at the bottom catches it, prints the
// message, and exits 1 — same behaviour an operator saw before.
class AuditError extends Error {}

function fail(message) {
  throw new AuditError(message);
}

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

// --- argument parsing -------------------------------------------------

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args[0].startsWith('--')) {
    fail('Usage: node scripts/run-audit.js <url> [--property <slug>] [--groups all|content,structure,...] [--levels A,AA,AAA]');
  }
  const url = args[0];
  let property = null;
  let groupsArg = 'all';
  let levelsArg = 'A,AA,AAA';

  for (let i = 1; i < args.length; i += 1) {
    const flag = args[i];
    if (flag === '--property') {
      property = args[i + 1];
      i += 1;
    } else if (flag === '--groups') {
      groupsArg = args[i + 1];
      i += 1;
    } else if (flag === '--levels') {
      levelsArg = args[i + 1];
      i += 1;
    } else {
      fail(`Unknown argument: ${flag}`);
    }
  }

  return { url, property, groupsArg, levelsArg };
}

function slugForUrl(url) {
  let hostname;
  try {
    hostname = new URL(url).hostname;
  } catch (err) {
    fail(`Invalid URL: ${url}`);
  }
  // Hostname only: two different pages on the same host share a
  // property directory, and the same page reached via a different host
  // spelling does not. Pass --property to override.
  return hostname.toLowerCase().replace(/\./g, '-');
}

// --- timestamp ----------------------------------------------------------

function makeTimestamps(now) {
  // ISO-8601, seconds precision, no fractional seconds. The run.json
  // "timestamp" field keeps real colons; the directory name replaces
  // them with dashes to stay filesystem-safe.
  const iso = now.toISOString().replace(/\.\d+Z$/, '');
  const dirSafe = iso.replace(/:/g, '-');
  return { iso, dirSafe };
}

// --- registry loading -----------------------------------------------------

function loadRegistry() {
  const criteriaPath = path.join(ROOT_DIR, 'registry', 'criteria.json');
  const checksMapPath = path.join(ROOT_DIR, 'registry', 'checks-map.json');

  if (!fs.existsSync(criteriaPath) || !fs.existsSync(checksMapPath)) {
    fail('Registry files missing. Run: node registry/fetch-sources.js');
  }

  const criteriaDoc = loadJson(criteriaPath);
  const checksMapDoc = loadJson(checksMapPath);

  // Registry drift: every criterion in criteria.json must have a
  // checks-map entry. Do not guess at a mapping — fail loudly.
  criteriaDoc.criteria.forEach((c) => {
    if (!checksMapDoc.criteria[c.num]) {
      fail(`Registry drift: criterion ${c.num} (${c.handle}) is missing from registry/checks-map.json.`);
    }
  });

  return { criteriaDoc, checksMapDoc };
}

// --- validation -----------------------------------------------------------

function resolveGroups(groupsArg, judgmentGroups) {
  if (groupsArg === 'all') return judgmentGroups.slice();
  const requested = groupsArg.split(',').map((g) => g.trim()).filter(Boolean);
  requested.forEach((g) => {
    if (!judgmentGroups.includes(g)) {
      fail(`Unknown judgment group: '${g}'. Valid groups: ${judgmentGroups.join(', ')}`);
    }
  });
  // Keep canonical judgmentGroups order regardless of the order given.
  return judgmentGroups.filter((g) => requested.includes(g));
}

function resolveLevels(levelsArg) {
  const requested = levelsArg.split(',').map((l) => l.trim()).filter(Boolean);
  requested.forEach((l) => {
    if (!ALL_LEVELS.includes(l)) {
      fail(`Unknown WCAG level: '${l}'. Valid levels: ${ALL_LEVELS.join(', ')}`);
    }
  });
  return requested;
}

// --- axe rule -> ACT rule lookup -------------------------------------------

function buildRuleProcedureLookup() {
  // axe.json result objects don't carry actIds directly (only tags) —
  // axe-core's rule descriptors do. Build ruleId -> procedure string
  // once, up front.
  const lookup = new Map();
  axeCore.getRules().forEach((rule) => {
    const actId = Array.isArray(rule.actIds) && rule.actIds.length > 0 ? rule.actIds[0] : null;
    lookup.set(rule.ruleId, actId ? `act:${actId}` : `axe:${rule.ruleId}`);
  });
  return lookup;
}

function procedureForRule(lookup, ruleId) {
  return lookup.get(ruleId) || `axe:${ruleId}`;
}

// --- selector / fingerprint helpers ----------------------------------------

function targetToSelector(target) {
  return target.map((t) => (Array.isArray(t) ? t.join(' ') : t)).join(' ');
}

function normalizeSelector(selector) {
  return selector.replace(/:nth-(?:child|of-type)\(\d+\)/g, '');
}

// --- verdict assignment -----------------------------------------------------

function buildCriterionEntry(criterion, checksMapEntry, ctx) {
  const {
    levels, groups, violationsByRule, incompleteByRule, ruleProcedureLookup, experimentalRuleIds,
  } = ctx;

  const entry = {
    num: criterion.num,
    handle: criterion.handle,
    level: criterion.level,
    method: checksMapEntry.method,
    judgmentGroup: checksMapEntry.judgmentGroup,
    verdict: null,
    procedure: null,
    confidence: null,
    notes: null,
    findings: [],
    axeIncomplete: [],
  };

  // Rule 1: obsolete criteria are always not-applicable.
  if (checksMapEntry.method === 'obsolete') {
    entry.verdict = 'not-applicable';
    entry.notes = 'Removed from WCAG 2.2; always satisfied per W3C.';
    return entry;
  }

  // Rule 2: level excluded by --levels.
  if (!levels.includes(criterion.level)) {
    entry.verdict = 'not-checked';
    entry.notes = 'excluded by --levels';
    // axeIncomplete is still attached below for every criterion.
    attachIncomplete(entry, checksMapEntry, incompleteByRule);
    return entry;
  }

  // Rule 3: axe violations matching this criterion's axeRules.
  const axeRules = checksMapEntry.axeRules || [];
  const matchingViolations = axeRules
    .map((ruleId) => violationsByRule.get(ruleId))
    .filter(Boolean);

  if (matchingViolations.length > 0) {
    entry.verdict = 'fail';
    entry.procedure = procedureForRule(ruleProcedureLookup, matchingViolations[0].id);

    // axe-core's own 'experimental' tag flags rules it considers less
    // battle-tested / more prone to false positives (see capture.js's
    // EXPERIMENTAL_RULES comment). Findings sourced only from those
    // rules are marked medium confidence rather than high, so the
    // report doesn't silently over-trust them.
    const usesExperimentalRule = matchingViolations.some(
      (v) => (experimentalRuleIds || []).includes(v.id),
    );
    entry.confidence = usesExperimentalRule ? 'medium' : 'high';
    if (usesExperimentalRule) {
      entry.notes = 'Includes findings from an axe experimental rule (higher false-positive rate per axe-core); verify by hand.';
    }

    matchingViolations.forEach((violation) => {
      const procedure = procedureForRule(ruleProcedureLookup, violation.id);
      violation.nodes.forEach((node) => {
        const selector = targetToSelector(node.target);
        // Skip axe's "Fix any/all of the following:" header lines — the detail lines carry the substance
        const summaryDetail = (node.failureSummary || '')
          .split('\n')
          .filter((line) => line.trim() && !/^Fix (any|all) of the following:$/.test(line.trim()))
          .join('; ');
        entry.findings.push({
          description: summaryDetail ? `${violation.help}: ${summaryDetail}` : violation.help,
          selector,
          fingerprint: `${procedure}|${normalizeSelector(selector)}`,
          evidence: 'evidence/axe.json',
          remedy: violation.help,
          remedyRefs: [violation.helpUrl],
          axeRule: violation.id,
        });
      });
    });

    attachIncomplete(entry, checksMapEntry, incompleteByRule);
    return entry;
  }

  // Rule 4: judgment group selected to run.
  if (groups.includes(checksMapEntry.judgmentGroup)) {
    entry.verdict = 'pending-judgment';
    attachIncomplete(entry, checksMapEntry, incompleteByRule);
    return entry;
  }

  // Rule 5: judgment group not run this pass.
  entry.verdict = 'not-checked';
  entry.notes = `judgment group '${checksMapEntry.judgmentGroup}' not run`;
  attachIncomplete(entry, checksMapEntry, incompleteByRule);
  return entry;
}

function attachIncomplete(entry, checksMapEntry, incompleteByRule) {
  const axeRules = checksMapEntry.axeRules || [];
  axeRules.forEach((ruleId) => {
    const incompleteResult = incompleteByRule.get(ruleId);
    if (!incompleteResult) return;
    incompleteResult.nodes.forEach((node) => {
      entry.axeIncomplete.push({
        axeRule: ruleId,
        description: incompleteResult.help,
        selector: targetToSelector(node.target),
      });
    });
  });
}

// --- summary printing ---------------------------------------------------

function printSummary(runDir, run) {
  const counts = { fail: 0, 'pending-judgment': 0, 'not-checked': 0, 'not-applicable': 0 };
  let totalFindings = 0;
  const failedCriteria = [];

  run.criteria.forEach((c) => {
    if (Object.prototype.hasOwnProperty.call(counts, c.verdict)) {
      counts[c.verdict] += 1;
    }
    totalFindings += c.findings.length;
    if (c.verdict === 'fail') {
      failedCriteria.push({ num: c.num, count: c.findings.length });
    }
  });

  process.stdout.write(`\nRun dir: ${runDir}\n`);
  process.stdout.write('\n--- verdict summary ---\n');
  process.stdout.write(`fail:              ${counts.fail}\n`);
  process.stdout.write(`pending-judgment:  ${counts['pending-judgment']}\n`);
  process.stdout.write(`not-checked:       ${counts['not-checked']}\n`);
  process.stdout.write(`not-applicable:    ${counts['not-applicable']}\n`);
  process.stdout.write(`total findings:    ${totalFindings}\n`);
  if (run.unmappedAxeViolations.length > 0) {
    process.stdout.write(`unmapped axe violations: ${run.unmappedAxeViolations.length}\n`);
  }
  if (failedCriteria.length > 0) {
    process.stdout.write('\nfailed criteria:\n');
    failedCriteria.forEach((f) => {
      process.stdout.write(`  ${f.num}: ${f.count} finding(s)\n`);
    });
  }
  process.stdout.write('\n');
}

// --- main -----------------------------------------------------------------

function main() {
  const { url, property: propertyArg, groupsArg, levelsArg } = parseArgs(process.argv);
  const property = propertyArg || slugForUrl(url);

  const { criteriaDoc, checksMapDoc } = loadRegistry();
  const judgmentGroups = checksMapDoc.judgmentGroups;

  const groups = resolveGroups(groupsArg, judgmentGroups);
  const levels = resolveLevels(levelsArg);

  const { iso, dirSafe } = makeTimestamps(new Date());
  const runDir = path.join(ROOT_DIR, 'reports', property, 'runs', dirSafe);
  const evidenceDir = path.join(runDir, 'evidence');

  fs.mkdirSync(runDir, { recursive: true });

  // Spawn capture.js; inherit stdio so its progress (it's slow: multiple
  // screenshots plus a full tab-order trace) is visible.
  const capturePath = path.join(__dirname, 'capture.js');
  const result = spawnSync(process.execPath, [capturePath, url, evidenceDir], { stdio: 'inherit' });

  if (result.status !== 0 || result.error) {
    fs.rmSync(runDir, { recursive: true, force: true });
    fail(`capture.js failed for ${url} (exit code ${result.status}). Run dir removed.`);
  }

  const axeJson = loadJson(path.join(evidenceDir, 'axe.json'));
  const pageMeta = loadJson(path.join(evidenceDir, 'page-meta.json'));

  const ruleProcedureLookup = buildRuleProcedureLookup();

  const violationsByRule = new Map();
  (axeJson.violations || []).forEach((v) => violationsByRule.set(v.id, v));

  const incompleteByRule = new Map();
  (axeJson.incomplete || []).forEach((v) => incompleteByRule.set(v.id, v));

  // Every axe rule referenced anywhere in checks-map, across all
  // criteria — used to spot violations that map to nothing (best-
  // practice rules, or rules our registry doesn't track).
  const allMappedRules = new Set();
  Object.values(checksMapDoc.criteria).forEach((entry) => {
    (entry.axeRules || []).forEach((r) => allMappedRules.add(r));
  });

  const unmappedAxeViolations = (axeJson.violations || [])
    .filter((v) => !allMappedRules.has(v.id))
    .map((v) => ({ axeRule: v.id, help: v.help, nodes: v.nodes.length }));

  const criteria = criteriaDoc.criteria.map((c) => {
    const checksMapEntry = checksMapDoc.criteria[c.num];
    return buildCriterionEntry(c, checksMapEntry, {
      levels,
      groups,
      violationsByRule,
      incompleteByRule,
      ruleProcedureLookup,
      experimentalRuleIds: axeJson.experimentalRuleIds,
    });
  });

  const run = {
    property,
    url: pageMeta.url,
    requestedUrl: url,
    timestamp: iso,
    wcagVersion: '2.2',
    levels,
    judgmentGroupsRun: groups,
    toolVersions: {
      'axe-core': axeJson.testEngine ? axeJson.testEngine.version : null,
      playwright: pageMeta.toolVersions ? pageMeta.toolVersions.playwright : null,
      registryDate: criteriaDoc.fetchedAt,
      checksMapAxeVersion: checksMapDoc.axeCoreVersion,
    },
    evidenceDir: 'evidence',
    unmappedAxeViolations,
    criteria,
  };

  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run, null, 2));

  printSummary(runDir, run);
}

// --- exports / CLI entry ----------------------------------------------------

module.exports = {
  AuditError,
  buildCriterionEntry,
  attachIncomplete,
  buildRuleProcedureLookup,
  procedureForRule,
  makeTimestamps,
  normalizeSelector,
  parseArgs,
  resolveGroups,
  resolveLevels,
  slugForUrl,
  targetToSelector,
};

if (require.main === module) {
  try {
    main();
  } catch (err) {
    if (err instanceof AuditError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
}
