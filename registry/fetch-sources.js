#!/usr/bin/env node
// Fetches the two W3C WCAG 2.2 data sources, normalizes them, and writes
// registry/criteria.json and registry/act-rules.json. On rerun, diffs
// against the existing files and prints a human-readable change summary.
//
// Usage: node registry/fetch-sources.js
// No dependencies — Node built-in fetch and fs only.

'use strict';

const fs = require('fs');
const path = require('path');

const CRITERIA_SOURCE_URL = 'https://www.w3.org/WAI/WCAG22/wcag.json';
const ACT_RULES_SOURCE_URL = 'https://raw.githubusercontent.com/w3c/wcag-act-rules/main/wcag-mapping.json';

// Both sources are W3C documents under the W3C Document License, which
// lets software carry portions of a specification as long as each copy
// links the original and includes W3C's copyright notice. The notice is
// written into each output file so it travels with the data.
const W3C_LICENSE_URL = 'https://www.w3.org/copyright/document-license-2023/';
const CRITERIA_NOTICE =
  'Copyright © 2020-2024 World Wide Web Consortium. This software or document includes material copied from or derived from Web Content Accessibility Guidelines (WCAG) 2.2, W3C Recommendation, https://www.w3.org/TR/WCAG22/.';
// The ACT rules are revised continuously and carry no fixed publication
// year, so the notice uses the year the copy was fetched.
const actRulesNotice = (fetchedAt) =>
  `Copyright © ${fetchedAt.slice(0, 4)} World Wide Web Consortium. This software or document includes material copied from or derived from the ACT Rules for WCAG, https://www.w3.org/WAI/standards-guidelines/act/rules/.`;

const REGISTRY_DIR = path.join(__dirname);
const CRITERIA_OUTPUT_PATH = path.join(REGISTRY_DIR, 'criteria.json');
const ACT_RULES_OUTPUT_PATH = path.join(REGISTRY_DIR, 'act-rules.json');

const EXPECTED_CRITERIA_COUNT = 87;
const EXPECTED_RULES_COUNT = 94;
const EXPECTED_APPROVED_COUNT = 37;

// ---------------------------------------------------------------------------
// HTML helpers
// ---------------------------------------------------------------------------

const HTML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

// Strips tags, decodes common entities, and collapses whitespace to produce
// plain text suitable for JSON string values.
const stripHtml = (html) => {
  if (!html) return '';
  const withoutTags = String(html).replace(/<[^>]*>/g, ' ');
  const decoded = withoutTags.replace(/&amp;|&lt;|&gt;|&quot;|&#39;|&nbsp;/g, (match) => HTML_ENTITIES[match]);
  return decoded.replace(/\s+/g, ' ').trim();
};

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

// Fetches a URL and parses it as JSON, throwing a descriptive error on any
// failure so the caller can report it and exit without touching output files.
const fetchJson = async (url) => {
  let response;
  try {
    response = await fetch(url);
  } catch (err) {
    throw new Error(`Failed to fetch ${url}: ${err.message}`);
  }
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  }
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`Failed to parse JSON from ${url}: ${err.message}`);
  }
};

// ---------------------------------------------------------------------------
// Criteria normalization
// ---------------------------------------------------------------------------

// Maps a top-level techniques key (sufficient/advisory/failure, possibly with
// suffixes like "sufficientNote") to one of the three canonical buckets.
const classifyTechniquesKey = (key) => {
  const lower = key.toLowerCase();
  if (lower.startsWith('failure')) return 'failure';
  if (lower.startsWith('advisory')) return 'advisory';
  return 'sufficient';
};

// Builds the canonical WCAG 2.2 techniques page URL for a technique id/technology.
const techniqueUrl = (technology, id) => `https://www.w3.org/WAI/WCAG22/Techniques/${technology}/${id}`;

// Recursively walks a techniques node (situation heading, technique, or group)
// and any nested technique containers (techniques/groups/using/and), emitting
// one flat entry per node in document order. Nodes with an `id` are actual
// techniques (code + url); nodes without one are prose/situation headings
// (code: null, url: null).
const walkTechniqueNode = (node, out) => {
  if (node.title !== undefined) {
    // Only leaf technique nodes carry a `technology` alongside `id`; group
    // nodes also have an `id` but it's a slug, not a technique code.
    const isTechnique = Boolean(node.id && node.technology);
    const code = isTechnique ? node.id : null;
    const url = isTechnique ? techniqueUrl(node.technology, node.id) : null;
    out.push({ code, title: stripHtml(node.title), url });
  }
  for (const containerKey of ['techniques', 'groups', 'using', 'and']) {
    const children = node[containerKey];
    if (Array.isArray(children)) {
      for (const child of children) walkTechniqueNode(child, out);
    }
  }
};

// Extracts the {sufficient, advisory, failure} technique lists for a success criterion.
const extractTechniques = (rawTechniques) => {
  const result = { sufficient: [], advisory: [], failure: [] };
  if (!rawTechniques) return result;
  for (const key of Object.keys(rawTechniques)) {
    const bucket = classifyTechniquesKey(key);
    const items = rawTechniques[key];
    if (!Array.isArray(items)) continue;
    for (const item of items) walkTechniqueNode(item, result[bucket]);
  }
  return result;
};

// Flattens the SC's `details` structure (lists of {handle, text} or similar)
// into plain text, falling back to the SC's `content` HTML if details is empty.
const flattenDetailsText = (sc) => {
  const parts = [];
  const walkDetails = (node) => {
    if (node == null) return;
    if (Array.isArray(node)) {
      node.forEach(walkDetails);
      return;
    }
    if (typeof node === 'object') {
      if (node.handle) parts.push(stripHtml(node.handle));
      if (node.text) parts.push(stripHtml(node.text));
      if (node.items) walkDetails(node.items);
    }
  };
  if (sc.details) walkDetails(sc.details);
  if (parts.length > 0) return parts.join(' — ');
  return stripHtml(sc.content);
};

// Splits a "1.10.1"-style num into numeric parts for correct sort order
// (so 1.10.1 sorts after 1.2.1, not between 1.1.x and 1.2.x lexically).
const numToSortKey = (num) => num.split('.').map((part) => parseInt(part, 10));

const compareNums = (a, b) => {
  const partsA = numToSortKey(a);
  const partsB = numToSortKey(b);
  const length = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (partsA[i] || 0) - (partsB[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

// Transforms the raw wcag.json payload into the flat, sorted criteria array
// described in the registry ingestion brief.
const normalizeCriteria = (raw) => {
  const criteria = [];
  for (const principle of raw.principles || []) {
    for (const guideline of principle.guidelines || []) {
      for (const sc of guideline.successcriteria || []) {
        criteria.push({
          num: sc.num,
          id: sc.id,
          handle: sc.handle,
          level: sc.level,
          versions: sc.versions || [],
          principle: principle.handle,
          guideline: guideline.handle,
          requirement: stripHtml(sc.title),
          detailsText: flattenDetailsText(sc),
          understandingUrl: `https://www.w3.org/WAI/WCAG22/Understanding/${sc.id}`,
          techniques: extractTechniques(sc.techniques),
        });
      }
    }
  }
  criteria.sort((a, b) => compareNums(a.num, b.num));
  return criteria;
};

// ---------------------------------------------------------------------------
// ACT rules normalization
// ---------------------------------------------------------------------------

const SC_NUM_KEY_PATTERN = /^wcag2\d:(\d+\.\d+\.\d+)$/;

// Extracts and dedupes the WCAG success criterion numbers referenced by a
// rule's accessibility_requirements keys (e.g. "wcag21:4.1.2" -> "4.1.2").
const extractScNums = (accessibilityRequirements) => {
  const nums = new Set();
  for (const key of Object.keys(accessibilityRequirements || {})) {
    const match = key.match(SC_NUM_KEY_PATTERN);
    if (match) nums.add(match[1]);
  }
  return [...nums].sort(compareNums);
};

const ruleStatus = (rule) => {
  if (rule.deprecated) return 'deprecated';
  if (rule.proposed === true) return 'proposed';
  return 'approved';
};

// Transforms the raw wcag-mapping.json payload into the flat, sorted rules
// array described in the registry ingestion brief.
const normalizeActRules = (raw) => {
  const rules = (raw['act-rules'] || []).map((rule) => {
    const frontmatter = rule.frontmatter || {};
    return {
      id: frontmatter.id,
      name: frontmatter.name,
      url: `https://www.w3.org${rule.permalink}`,
      ruleType: frontmatter.rule_type,
      description: stripHtml(frontmatter.description).trim(),
      successCriteria: rule.successCriteria || [],
      scNums: extractScNums(frontmatter.accessibility_requirements),
      inputAspects: frontmatter.input_aspects || [],
      status: ruleStatus(rule),
    };
  });
  rules.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return rules;
};

// ---------------------------------------------------------------------------
// Diffing
// ---------------------------------------------------------------------------

// Shallow-ish deep equality check good enough for diffing normalized JSON records.
const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Compares two lists of records by key, printing which were added, removed,
// or changed (and which top-level fields changed). Returns true if identical.
const diffRecords = (label, oldRecords, newRecords, keyField) => {
  const oldByKey = new Map(oldRecords.map((r) => [r[keyField], r]));
  const newByKey = new Map(newRecords.map((r) => [r[keyField], r]));

  const added = [...newByKey.keys()].filter((k) => !oldByKey.has(k));
  const removed = [...oldByKey.keys()].filter((k) => !newByKey.has(k));
  const changed = [];

  for (const [key, newRecord] of newByKey) {
    const oldRecord = oldByKey.get(key);
    if (!oldRecord) continue;
    const changedFields = Object.keys(newRecord).filter((field) => !deepEqual(newRecord[field], oldRecord[field]));
    if (changedFields.length > 0) changed.push({ key, changedFields });
  }

  if (added.length === 0 && removed.length === 0 && changed.length === 0) {
    return true;
  }

  console.log(`${label}:`);
  if (added.length > 0) console.log(`  added: ${added.join(', ')}`);
  if (removed.length > 0) console.log(`  removed: ${removed.join(', ')}`);
  for (const { key, changedFields } of changed) {
    console.log(`  changed: ${key} (${changedFields.join(', ')})`);
  }
  return false;
};

// Loads an existing JSON output file, returning null if it doesn't exist.
const loadExisting = (filePath) => {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const main = async () => {
  const fetchedAt = new Date().toISOString();

  let rawCriteria;
  let rawActRules;
  try {
    [rawCriteria, rawActRules] = await Promise.all([
      fetchJson(CRITERIA_SOURCE_URL),
      fetchJson(ACT_RULES_SOURCE_URL),
    ]);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
    return;
  }

  const criteria = normalizeCriteria(rawCriteria);
  const rules = normalizeActRules(rawActRules);

  const criteriaOutput = {
    source: CRITERIA_SOURCE_URL,
    fetchedAt,
    license: W3C_LICENSE_URL,
    notice: CRITERIA_NOTICE,
    wcagVersion: '2.2',
    criteria,
  };
  const actRulesOutput = {
    source: ACT_RULES_SOURCE_URL,
    fetchedAt,
    license: W3C_LICENSE_URL,
    notice: '',
    rules,
  };

  const existingCriteria = loadExisting(CRITERIA_OUTPUT_PATH);
  const existingActRules = loadExisting(ACT_RULES_OUTPUT_PATH);

  if (existingCriteria) {
    const unchanged = diffRecords('criteria.json', existingCriteria.criteria, criteria, 'num');
    if (unchanged) {
      console.log('criteria.json: no changes');
      // Keep the committed file byte-stable when content is unchanged
      criteriaOutput.fetchedAt = existingCriteria.fetchedAt || fetchedAt;
    }
  } else {
    console.log(`criteria.json: first run, writing ${criteria.length} criteria`);
  }

  if (existingActRules) {
    const unchanged = diffRecords('act-rules.json', existingActRules.rules, rules, 'id');
    if (unchanged) {
      console.log('act-rules.json: no changes');
      actRulesOutput.fetchedAt = existingActRules.fetchedAt || fetchedAt;
    }
  } else {
    console.log(`act-rules.json: first run, writing ${rules.length} rules`);
  }

  // Set after the fetchedAt decision above so an unchanged file stays byte-stable.
  actRulesOutput.notice = actRulesNotice(actRulesOutput.fetchedAt);

  fs.writeFileSync(CRITERIA_OUTPUT_PATH, `${JSON.stringify(criteriaOutput, null, 2)}\n`);
  fs.writeFileSync(ACT_RULES_OUTPUT_PATH, `${JSON.stringify(actRulesOutput, null, 2)}\n`);

  // Final summary counts.
  const levelCounts = criteria.reduce((acc, sc) => {
    acc[sc.level] = (acc[sc.level] || 0) + 1;
    return acc;
  }, {});
  console.log(`\nCriteria total: ${criteria.length} (A: ${levelCounts.A || 0}, AA: ${levelCounts.AA || 0}, AAA: ${levelCounts.AAA || 0})`);
  if (criteria.length !== EXPECTED_CRITERIA_COUNT) {
    console.warn(`WARNING: expected ${EXPECTED_CRITERIA_COUNT} criteria, got ${criteria.length}`);
  }

  const statusCounts = rules.reduce((acc, rule) => {
    acc[rule.status] = (acc[rule.status] || 0) + 1;
    return acc;
  }, {});
  console.log(`Rules total: ${rules.length} (approved: ${statusCounts.approved || 0}, proposed: ${statusCounts.proposed || 0}, deprecated: ${statusCounts.deprecated || 0})`);
  if (rules.length !== EXPECTED_RULES_COUNT) {
    console.warn(`WARNING: expected ${EXPECTED_RULES_COUNT} rules, got ${rules.length}`);
  }
  if ((statusCounts.approved || 0) !== EXPECTED_APPROVED_COUNT) {
    console.warn(`WARNING: expected ${EXPECTED_APPROVED_COUNT} approved rules, got ${statusCounts.approved || 0}`);
  }
};

main();
