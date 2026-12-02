'use strict';

/**
 * i18n guard: fail when a shipped locale is out of sync with the reference.
 *
 * Checks, per namespace (`ui`, `menu`, `tray`) and per locale:
 *   - missing keys        present in English, absent in the locale
 *   - orphaned keys       present in the locale, absent in English
 *   - placeholder drift   the same `{name}` set on both sides
 *   - empty values        a key that resolves to an empty string
 *
 * It also verifies that every generated artifact matches the source locales and
 * that every `data-i18n*` key in the HTML exists, so the checks catch a key
 * pulled from the markup but left behind in the catalogs.
 *
 * Usage: npm run i18n:check
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const localesDir = path.join(root, 'i18n', 'locales');
const { CODES, DEFAULT_LANGUAGE } = require(path.join(root, 'i18n', 'languages'));
const NAMESPACES = ['ui', 'menu', 'tray'];

/** `{name}` placeholders in a string, sorted and joined for comparison. */
function placeholders(value) {
  return [...String(value).matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort().join(',');
}

function readLocales() {
  const catalog = {};
  for (const code of CODES) {
    const file = path.join(localesDir, `${code}.json`);
    if (!fs.existsSync(file)) {
      throw new Error(`Missing locale file: ${path.relative(root, file)}`);
    }
    catalog[code] = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  return catalog;
}

/** Keys referenced by the static markup. */
function markupKeys() {
  const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
  const keys = new Set();
  const pattern = /data-i18n(?:-title|-aria|-tooltip|-tt|-alt)?="([^"]+)"/g;
  for (const match of html.matchAll(pattern)) keys.add(match[1]);
  return keys;
}

/** Numbers used as language-neutral limits or units are allowed to be empty. */
function isEmpty(value) {
  return value === '' || value == null;
}

/**
 * Per-category failure counts, shared contract with the suite's other
 * localization guards (CyberPaste's `printFailureSummary`, CyberSnap's
 * `Test-Localization.ps1`). The detail lines stay as they are; the run ends
 * with one aligned block so a reviewer reads the same shape in every repo.
 */
const failures = new Map();

function recordFailure(category, count = 1) {
  if (count <= 0) return;
  failures.set(category, (failures.get(category) ?? 0) + count);
}

function printFailureSummary() {
  if (failures.size === 0) return;
  const total = [...failures.values()].reduce((sum, count) => sum + count, 0);
  console.error(`\nLocalization: ${total} problem(s) found:`);
  for (const [category, count] of [...failures.entries()].sort((a, b) => b[1] - a[1])) {
    console.error(`  ${category.padEnd(32)} ${count}`);
  }
}

function main() {
  const problems = [];
  const categoryOf = [];
  const report = (category, message) => {
    problems.push(message);
    categoryOf.push(category);
  };
  const catalog = readLocales();
  const reference = catalog[DEFAULT_LANGUAGE];

  for (const namespace of NAMESPACES) {
    const referenceMap = reference[namespace];
    if (!referenceMap) {
      report('Missing namespaces', `locale ${DEFAULT_LANGUAGE}: missing "${namespace}" namespace`);
      continue;
    }

    for (const code of CODES) {
      if (code === DEFAULT_LANGUAGE) continue;
      const map = catalog[code][namespace];
      if (!map) {
        report('Missing namespaces', `locale ${code}: missing "${namespace}" namespace`);
        continue;
      }

      for (const [key, value] of Object.entries(referenceMap)) {
        if (!(key in map)) {
          report('Missing keys', `${namespace}.${key}: missing in ${code}`);
          continue;
        }
        if (placeholders(value) !== placeholders(map[key])) {
          report('Placeholder mismatches', `${namespace}.${key}: placeholder mismatch in ${code} (${placeholders(value)} vs ${placeholders(map[key])})`);
        }
        if (isEmpty(map[key])) {
          report('Empty values', `${namespace}.${key}: empty value in ${code}`);
        }
      }

      for (const key of Object.keys(map)) {
        if (!(key in referenceMap)) {
          report('Orphaned keys', `${namespace}.${key}: orphaned in ${code} (not in ${DEFAULT_LANGUAGE})`);
        }
      }
    }

    for (const [key, value] of Object.entries(referenceMap)) {
      if (isEmpty(value)) report('Empty values', `${namespace}.${key}: empty value in ${DEFAULT_LANGUAGE}`);
    }
  }

  // Every key the markup asks for must exist in the reference locale.
  const uiKeys = reference.ui || {};
  for (const key of markupKeys()) {
    if (!(key in uiKeys)) report('Markup keys', `markup: data-i18n key "${key}" is not in ${DEFAULT_LANGUAGE}.ui`);
  }

  // The generated artifacts must match the source locales; a stale ui.json
  // would make the app and the tests disagree about what ships.
  const expectedUi = {};
  const expectedMenu = {};
  for (const code of CODES) {
    expectedUi[code] = catalog[code].ui;
    expectedMenu[code] = catalog[code].menu;
  }
  const generated = [
    ['i18n/ui.json', JSON.stringify(expectedUi, null, 2) + '\n'],
    ['i18n/menu.json', JSON.stringify(expectedMenu, null, 2) + '\n']
  ];
  for (const [file, expected] of generated) {
    const actual = fs.readFileSync(path.join(root, file), 'utf8');
    if (actual !== expected) report('Generated artifacts', `${file}: out of date, run npm run i18n:sync`);
  }

  for (const problem of inlineAttributeProblems()) report('Inline UI strings', problem);

  if (problems.length) {
    console.error(`i18n:check failed with ${problems.length} problem(s):`);
    problems.forEach((problem, index) => {
      console.error(`  - ${problem}`);
      recordFailure(categoryOf[index]);
    });
    printFailureSummary();
    process.exitCode = 1;
    return;
  }

  const totals = NAMESPACES.map(namespace => `${namespace} ${Object.keys(reference[namespace] || {}).length}`).join(', ');
  console.log(`i18n:check passed (${CODES.length} languages: ${totals})`);
}

/**
 * Accessible names and tooltips written as literals in the markup.
 *
 * `updateLanguage` only rewrites an attribute that carries `data-i18n-aria`
 * (or title/tooltip), so an `aria-label="..."` without that hook keeps its
 * literal text in every language. That is how a German user ended up hearing
 * Spanish. Symbols ("-", "+", "1:1") carry no words and are allowed.
 */
function inlineAttributeProblems() {
  const problems = [];
  const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
  const tagPattern = /<[a-zA-Z][^>]*>/g;
  const attributePattern = /\b(title|aria-label|placeholder|alt)="([^"]*)"/g;
  // The runtime rewrites an attribute when the element carries the matching
  // hook, so accept any of them on the same tag.
  for (const tagMatch of html.matchAll(tagPattern)) {
    const tag = tagMatch[0];
    for (const match of tag.matchAll(attributePattern)) {
      const [, attribute, value] = match;
      if (value === '') continue; // decorative alt=""
      if (!/[A-Za-zÀ-ÿ]/.test(value)) continue; // "-", "+", "1:1"
      if (/data-i18n-(?:aria|title|tooltip|alt)=/.test(tag)) continue;
      // A shortcut or URL sample carries no words; a sentence does.
      if (attribute === 'placeholder' && !/\s/.test(value)) continue;
      // Product names are not translated on purpose.
      if (/^(CyberViewer|CyberGems)( Logo)?$/.test(value)) continue;
      problems.push(`CyberViewer.html: ${attribute}="${value}" has no data-i18n hook`);
    }
  }
  return problems;
}

main();
