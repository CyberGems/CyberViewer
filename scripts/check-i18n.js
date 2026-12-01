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

function main() {
  const problems = [];
  const catalog = readLocales();
  const reference = catalog[DEFAULT_LANGUAGE];

  for (const namespace of NAMESPACES) {
    const referenceMap = reference[namespace];
    if (!referenceMap) {
      problems.push(`locale ${DEFAULT_LANGUAGE}: missing "${namespace}" namespace`);
      continue;
    }

    for (const code of CODES) {
      if (code === DEFAULT_LANGUAGE) continue;
      const map = catalog[code][namespace];
      if (!map) {
        problems.push(`locale ${code}: missing "${namespace}" namespace`);
        continue;
      }

      for (const [key, value] of Object.entries(referenceMap)) {
        if (!(key in map)) {
          problems.push(`${namespace}.${key}: missing in ${code}`);
          continue;
        }
        if (placeholders(value) !== placeholders(map[key])) {
          problems.push(`${namespace}.${key}: placeholder mismatch in ${code} (${placeholders(value)} vs ${placeholders(map[key])})`);
        }
        if (isEmpty(map[key])) {
          problems.push(`${namespace}.${key}: empty value in ${code}`);
        }
      }

      for (const key of Object.keys(map)) {
        if (!(key in referenceMap)) {
          problems.push(`${namespace}.${key}: orphaned in ${code} (not in ${DEFAULT_LANGUAGE})`);
        }
      }
    }

    for (const [key, value] of Object.entries(referenceMap)) {
      if (isEmpty(value)) problems.push(`${namespace}.${key}: empty value in ${DEFAULT_LANGUAGE}`);
    }
  }

  // Every key the markup asks for must exist in the reference locale.
  const uiKeys = reference.ui || {};
  for (const key of markupKeys()) {
    if (!(key in uiKeys)) problems.push(`markup: data-i18n key "${key}" is not in ${DEFAULT_LANGUAGE}.ui`);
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
    if (actual !== expected) problems.push(`${file}: out of date, run npm run i18n:sync`);
  }

  if (problems.length) {
    console.error(`i18n:check failed with ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
    return;
  }

  const totals = NAMESPACES.map(namespace => `${namespace} ${Object.keys(reference[namespace] || {}).length}`).join(', ');
  console.log(`i18n:check passed (${CODES.length} languages: ${totals})`);
}

main();
