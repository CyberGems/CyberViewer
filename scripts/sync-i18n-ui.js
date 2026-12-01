'use strict';

/**
 * Regenerate the runtime catalogs from i18n/locales/<code>.json.
 *
 * Source of truth: one file per language, each with the `ui`, `menu` and `tray`
 * namespaces. This script writes every generated artifact:
 *
 *   i18n/ui.json    { en: {...}, es: {...} }  renderer strings, one flat map per
 *                                             language, read by the app and the
 *                                             existing tests
 *   i18n/ui.js      window.CV_I18N = <ui.json>  the browser-side copy
 *   i18n/menu.json  { en: {...}, es: {...} }  main-process dialogs and menus
 *   i18n/tray.js    window.CV_I18N_TRAY = {...}  the tray popup's own namespace
 *
 * Usage: npm run i18n:sync
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// The registry lives in i18n/ and is plain CommonJS in Node.
const { CODES } = require('../i18n/languages');

const localesDir = path.join(root, 'i18n', 'locales');
const NAMESPACES = ['ui', 'menu'];

/** Read every shipped locale, failing loudly rather than emitting a partial set. */
function readLocales() {
  const catalog = {};
  for (const code of CODES) {
    const file = path.join(localesDir, `${code}.json`);
    if (!fs.existsSync(file)) {
      throw new Error(`Missing locale file: ${path.relative(root, file)}`);
    }
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const namespace of NAMESPACES) {
      if (!parsed[namespace] || typeof parsed[namespace] !== 'object') {
        throw new Error(`${path.relative(root, file)} is missing the "${namespace}" namespace`);
      }
    }
    catalog[code] = parsed;
  }
  return catalog;
}

/** Build { en: {...}, es: {...} } for one namespace. */
function namespaceMaps(catalog, namespace) {
  const maps = {};
  for (const code of CODES) maps[code] = catalog[code][namespace];
  return maps;
}

// No comment header: these files are consumed with JSON.parse by main.js and
// by the test suite, so they must stay valid JSON.
function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function writeJs(filePath, data, globalName) {
  const out =
    '/* Auto-generated from i18n/locales/ — run: npm run i18n:sync */\n' +
    `window.${globalName} = ` + JSON.stringify(data) + ';\n';
  fs.writeFileSync(filePath, out, 'utf8');
}

function main() {
  const catalog = readLocales();
  const uiMaps = namespaceMaps(catalog, 'ui');
  const menuMaps = namespaceMaps(catalog, 'menu');
  const trayMaps = namespaceMaps(catalog, 'tray');

  writeJson(path.join(root, 'i18n', 'ui.json'), uiMaps);
  writeJs(path.join(root, 'i18n', 'ui.js'), uiMaps, 'CV_I18N');
  writeJson(path.join(root, 'i18n', 'menu.json'), menuMaps);
  writeJs(path.join(root, 'i18n', 'tray.js'), trayMaps, 'CV_I18N_TRAY');

  const keys = Object.keys(uiMaps.en || {}).length;
  console.log(`Synced i18n catalogs (${CODES.length} languages, ${keys} ui keys)`);
}

main();
