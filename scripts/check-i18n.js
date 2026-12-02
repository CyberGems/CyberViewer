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
const { createFailureSummary } = require(path.join(__dirname, 'lib', 'failure-summary'));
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
 * localization guards. See scripts/lib/failure-summary.js for the format.
 */
const summary = createFailureSummary();

function main() {
  const problems = [];
  const categoryOf = [];
  const report = (category, message) => {
    problems.push(message);
    categoryOf.push(category);
  };
  const catalog = readLocales();
  const reference = catalog[DEFAULT_LANGUAGE];

  // A catalog with no keys at all passes every comparison below, because there
  // is nothing to compare. That is a broken read (wrong path, empty file
  // parsed as an object), not a clean run, so fail before iterating.
  const referenceKeys = NAMESPACES.reduce((sum, namespace) => sum + Object.keys(reference[namespace] || {}).length, 0);
  if (referenceKeys === 0) {
    report('Empty catalog', `locale ${DEFAULT_LANGUAGE}: no key in any namespace (${NAMESPACES.join(', ')})`);
  }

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

  for (const problem of pluralProblems(reference)) {
    report(problem.category, problem.message);
  }

  if (problems.length) {
    console.error(`i18n:check failed with ${problems.length} problem(s):`);
    problems.forEach((problem, index) => {
      console.error(`  - ${problem}`);
      summary.record(categoryOf[index]);
    });
    summary.print();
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

/**
 * Counted strings and plural categories.
 *
 * `t(key, { count })` resolves through `Intl.PluralRules`, so a counted value
 * with no family falls back to itself at every count ("1 backups"), and a family
 * that misses a category the language selects renders the wrong form. Both used
 * to depend on a hand-written `count === 1` branch and nothing checked them.
 *
 * A bare key whose name ends in a plural-looking suffix is reported too: the
 * engine reads `_one` as a counted form, so `tray_pin_step_one` (the first step
 * of an instruction) made `{ count: 2 }` resolve to a key that does not exist.
 */
const PLURAL_SUFFIX_RE = /_(zero|one|two|few|many|other)$/;
const COUNTED_RE = /\{\{?\s*(count|n)\s*\}?\}/;

function pluralProblems(reference) {
  const problems = [];
  const report = (category, message) => problems.push({ category, message });

  for (const namespace of NAMESPACES) {
    const map = reference[namespace];
    if (!map) continue;

    const families = new Set();
    for (const key of Object.keys(map)) {
      const match = PLURAL_SUFFIX_RE.exec(key);
      if (match) families.add(key.slice(0, -match[0].length));
    }

    // A counted string needs a family; the bare key alone cannot pluralize.
    for (const [key, value] of Object.entries(map)) {
      if (typeof value !== 'string' || !COUNTED_RE.test(value)) continue;
      if (PLURAL_SUFFIX_RE.test(key)) continue;
      if (families.has(key)) continue;
      report(
        'Counted strings without a family',
        `${namespace}.${key}: "${value}" is counted but has no _one/_other form`
      );
    }

    // Each family must cover the categories its language can select.
    const byLocale = readLocales();
    for (const code of CODES) {
      let rules;
      try {
        rules = new Intl.PluralRules(code);
      } catch (_) {
        continue;
      }
      const reachable = new Set();
      for (const sample of [0, 1, 2, 5, 1000000, 2000000]) reachable.add(rules.select(sample));
      const localeMap = byLocale[code] ? byLocale[code][namespace] : null;
      if (!localeMap) continue;
      for (const family of families) {
        // The engine falls back to `_other`, then to `_many`, then to the bare
        // key. A category that lands on `_other` is therefore covered; what the
        // check has to catch is a family with neither, which would render the
        // key itself once a count is passed.
        const hasOther = localeMap[`${family}_other`] !== undefined;
        const hasMany = localeMap[`${family}_many`] !== undefined;
        if (!hasOther && !hasMany) {
          report(
            'Plural categories',
            `${namespace}.${family}: no _other form in ${code}, so a count renders the key`
          );
          continue;
        }
        for (const category of reachable) {
          if (category === 'other' || category === 'many') continue;
          if (localeMap[`${family}_${category}`] === undefined && !hasOther) {
            report(
              'Plural categories',
              `${namespace}.${family}_${category}: missing in ${code} (the language selects it)`
            );
          }
        }
      }
    }
  }

  return problems;
}

main();
