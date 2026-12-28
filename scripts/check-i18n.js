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
  return [...String(value).matchAll(/\{([\p{L}\p{N}_]+)\}/gu)].map(match => match[1]).sort().join(',');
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

const MARKUP_FILES = [
  { file: 'CyberViewer.html', namespace: 'ui' },
  { file: 'tray-menu.html', namespace: 'tray' },
  { file: 'tray-pin-tip.html', namespace: 'tray' }
];

/** Keys referenced by the static markup, with the namespace each file reads. */
function markupKeys() {
  const keys = [];
  const pattern = /data-i18n(?:-title|-aria|-tooltip|-tt|-alt|-placeholder)?="([^"]+)"/g;
  for (const { file, namespace } of MARKUP_FILES) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    const html = fs.readFileSync(full, 'utf8');
    for (const match of html.matchAll(pattern)) keys.push({ file, namespace, key: match[1] });
  }
  return keys;
}

/** Numbers used as language-neutral limits or units are allowed to be empty. */
function isEmpty(value) {
  return value == null || (typeof value === 'string' && value.trim() === '');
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
  for (const { file, namespace, key } of markupKeys()) {
    const referenceMap = reference[namespace] || {};
    if (!(key in referenceMap)) {
      report('Markup keys', `${file}: data-i18n key "${key}" is not in ${DEFAULT_LANGUAGE}.${namespace}`);
    }
  }

  // The generated artifacts must match the source locales; a stale ui.json
  // would make the app and the tests disagree about what ships.
  const expectedUi = {};
  const expectedMenu = {};
  const expectedTray = {};
  for (const code of CODES) {
    expectedUi[code] = catalog[code].ui;
    expectedMenu[code] = catalog[code].menu;
    expectedTray[code] = catalog[code].tray;
  }
  const jsArtifact = (data, globalName) =>
    '/* Auto-generated from i18n/locales/ — run: npm run i18n:sync */\n' +
    `window.${globalName} = ` + JSON.stringify(data) + ';\n';
  const generated = [
    ['i18n/ui.json', JSON.stringify(expectedUi, null, 2) + '\n'],
    ['i18n/ui.js', jsArtifact(expectedUi, 'CV_I18N')],
    ['i18n/menu.json', JSON.stringify(expectedMenu, null, 2) + '\n'],
    ['i18n/tray.js', jsArtifact(expectedTray, 'CV_I18N_TRAY')]
  ];
  for (const [file, expected] of generated) {
    const actual = fs.readFileSync(path.join(root, file), 'utf8');
    if (actual !== expected) report('Generated artifacts', `${file}: out of date, run npm run i18n:sync`);
  }

  for (const problem of inlineAttributeProblems()) report('Inline UI strings', problem);

  for (const problem of inlineLanguageMapProblems()) report('Inline language maps', problem);

  for (const code of CODES) {
    for (const { key, rule, hint, value } of typographyProblems(code, catalog[code])) {
      report('Typography', `${code}: ${key} [${rule}] ${JSON.stringify(value)} - ${hint}`);
    }
  }

  for (const problem of inlineTextProblems()) report('Inline markup text', problem);

  for (const problem of pluralProblems(reference)) {
    report(problem.category, problem.message);
  }

  for (const problem of unrecognizedKeys()) {
    report('Unrecognized keys', problem);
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
/**
 * Typographic defects the automatic translation passes left behind. They pass
 * every key and placeholder check and only show up when the interface is read
 * in the app, so each one is spelled out as a rule scoped to its language.
 *
 * Italian: a space after an elision ("un' istanza", "l' elenco"), or an ASCII
 * "e'" standing in for "è". Ported from CyberFiles' guard.
 */
const TYPOGRAPHY_RULES = [
  {
    codes: ['it'],
    rule: 'space after an apostrophe',
    // Only elided particles take an apostrophe directly before a word. The
    // list is explicit because a bare match also hits the apocope "un po' e",
    // which is correct Italian.
    re: /\b(?:l|un|una|uno|all|dall|nell|sull|coll|dell|quest|quell|anch|dov|com|n|m|t|s|c|v|gl)' [A-Za-zÀ-ÿ]/i,
    hint: "Italian elides without a space: un'istanza, All'avvio."
  },
  {
    codes: ['it'],
    rule: 'ASCII "e\'" for "è"',
    re: /\b[EAea]'(?=\s|$|[.,;:!?])/,
    hint: 'Write è (or the correct accented vowel), not an apostrophe.'
  }
];

/** The sort menu's two labels, identical in every shipped language. */
const SORT_LABELS = { quickAccessSortName: 'A–Z', quickAccessSortNameDescending: 'Z–A' };

/** Every typographic defect in one catalog, as {key, rule, hint, value}. */
function typographyProblems(code, catalog) {
  const problems = [];
  for (const namespace of NAMESPACES) {
    for (const [key, value] of Object.entries(catalog[namespace] || {})) {
      if (typeof value !== 'string') continue;
      for (const rule of TYPOGRAPHY_RULES) {
        if (!rule.codes.includes(code)) continue;
        if (rule.re.test(value)) {
          problems.push({ key: `${namespace}.${key}`, rule: rule.rule, hint: rule.hint, value });
        }
      }
      if (key in SORT_LABELS && value !== SORT_LABELS[key]) {
        // The separator is an en dash, not a hyphen: `A-Z` reads as a range
        // of three characters next to the app's typography, so it is
        // reported separately instead of as a garbage label.
        const ascii = /^[A-Za-z]-[A-Za-z]$/.test(value);
        problems.push({
          key: `${namespace}.${key}`,
          rule: ascii ? 'ASCII hyphen in a sort label' : 'corrupted sort label',
          hint: ascii
            ? `Use an en dash: ${SORT_LABELS[key]}, not ${value}.`
            : `The sort buttons read ${SORT_LABELS[key]} in every language.`,
          value
        });
      }
    }
  }
  return problems;
}

function inlineAttributeProblems() {
  const problems = [];
  const tagPattern = /<[a-zA-Z][^>]*>/g;
  const attributePattern = /\b(title|aria-label|placeholder|alt)="([^"]*)"/g;
  // updateLanguage only rewrites an attribute from its own paired hook, so a
  // tag needs the matching hook, not just any data-i18n-* attribute.
  const hooks = {
    'aria-label': 'data-i18n-aria',
    title: 'data-i18n-title',
    placeholder: 'data-i18n-placeholder',
    alt: 'data-i18n-alt'
  };
  for (const { file } of MARKUP_FILES) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    const html = fs.readFileSync(full, 'utf8');
    for (const tagMatch of html.matchAll(tagPattern)) {
      const tag = tagMatch[0];
      for (const match of tag.matchAll(attributePattern)) {
        const [, attribute, value] = match;
        if (value === '') continue; // decorative alt=""
        if (!/[A-Za-zÀ-ÿ]/.test(value)) continue; // "-", "+", "1:1"
        const hook = hooks[attribute];
        if (new RegExp(`(?:^|\\s)${hook}="[^"]*"`).test(tag)) continue;
        // A shortcut or URL sample carries no words; a sentence does.
        if (attribute === 'placeholder' && !/\s/.test(value)) continue;
        // Product names are not translated on purpose.
        if (/^(CyberViewer|CyberGems)( Logo)?$/.test(value)) continue;
        problems.push(`${file}: ${attribute}="${value}" needs ${hook} on the same tag`);
      }
    }
  }
  return problems;
}

/**
 * Visible text written straight into the markup.
 *
 * A node such as `<span>Guardar</span>` never reaches the catalog, so it keeps
 * that language's word in all six. Ported from CyberClock's guard.
 *
 * Accepted lines, each for a concrete reason:
 *  - `<title>`: fixed window names, not UI copy.
 *  - a node whose `id` a script rewrites at runtime. Every id below is written
 *    by the file named next to it, so a stale exemption can be checked instead
 *    of guessed.
 *  - brand names, shortcut chips and sample values.
 */
const INLINE_TEXT_SKIP = new Set([
  'Cyber', 'Viewer', 'CyberViewer', 'CyberGems',
  'Alt+Shift+V', 'English', 'Español',
  '© 2026 CyberGems',
  'imagen.png'
]);

const RUNTIME_REPLACED_IDS = new Set([
  // js/video-player.js rewrites the screen-reader labels.
  'video-play-label', 'video-mute-label',
  // js/audio-equalizer.js writes the power, preset and status labels.
  'audio-equalizer-power-label', 'audio-equalizer-preset-editor-label',
  'audio-equalizer-preset-confirm-label', 'audio-equalizer-status',
  // js/app.js writes the error banner and the confirm dialog.
  'error-banner-sub', 'confirm-title-text', 'confirm-message', 'confirm-detail',
  // js/i18n.js fills the onboarding hotkey chip.
  'ob-hotkey-kbd'
]);

function inlineTextProblems() {
  const problems = [];
  const en = readLocales()[DEFAULT_LANGUAGE];
  const values = new Set();
  for (const namespace of NAMESPACES) {
    for (const value of Object.values(en[namespace] || {})) values.add(String(value));
  }

  for (const file of ['CyberViewer.html', 'tray-menu.html', 'tray-pin-tip.html']) {
    const full = path.join(root, file);
    // The test suite runs this against a throwaway copy holding only the
    // catalog, so a missing file means "nothing to scan here", not a failure.
    if (!fs.existsSync(full)) continue;
    const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
    const reported = new Set();
    let inComment = false;
    let inTitle = false;
    lines.forEach((line, index) => {
      if (/<!--/.test(line)) inComment = true;
      if (/-->/.test(line)) { inComment = false; return; }
      if (inComment) return;
      if (/<title>/.test(line)) inTitle = true;
      if (/<\/title>/.test(line)) { inTitle = false; return; }
      if (inTitle) return;
      if (/data-i18n/.test(line)) return;
      if (/<script|<\/script|<style|<\/style/.test(line)) return;
      for (const match of line.matchAll(/>([^<>]+)</g)) {
        const text = match[1].replace(/&[a-z0-9#]+;/gi, ' ').replace(/\s+/g, ' ').trim();
        if (!text || INLINE_TEXT_SKIP.has(text)) continue;
        if (!/[A-Za-zÀ-ÿ]{3,}/.test(text)) continue;
        if (values.has(text)) continue;
        // Any id on the line that a script rewrites makes this a placeholder.
        // A wrapper id can appear before the text node's own id, so check all.
        const ids = [...line.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
        if (ids.some((id) => RUNTIME_REPLACED_IDS.has(id))) continue;
        if (reported.has(text)) continue;
        reported.add(text);
        problems.push(`${file}:${index + 1}: "${text}" is written in the markup and has no data-i18n`);
      }
    });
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
      for (const sample of [0, 1, 2, 3, 5, 10, 100, 1000, 1000000, 2000000]) reachable.add(rules.select(sample));
      const localeMap = byLocale[code] ? byLocale[code][namespace] : null;
      if (!localeMap) continue;
      for (const family of families) {
        // Every category the language can select needs its own form: the
        // runtime falls back to _other silently, which renders the plural for
        // count === 1 when _one is missing.
        for (const category of reachable) {
          if (localeMap[`${family}_${category}`] === undefined) {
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

/**
 * Catalog keys nothing in the source can reach.
 *
 * This is the check that keeps a translation from outliving its UI. When a
 * label is removed the key usually stays behind, gets translated six times, and
 * nobody notices until someone greps for it. CyberClock had a used-to-be-snooze
 * label (`alarms.notice.snoozeFor`) whose only caller had been deleted.
 *
 * The detection has to stay conservative: a false failure blocks every PR, and
 * the app resolves some keys through constructions no static scan can follow.
 * A key is therefore kept alive when any of these hold:
 *
 *   - the key appears as a whole word anywhere in the source;
 *   - a runtime-built prefix matches it (`'media_error_' + type`);
 *   - its plural base is referenced (`tabs_list` covers `tabs_list_one`).
 *
 * What remains is dead with the current source. `allowUnrecognizedKeys` in
 * `scripts/unused-keys.json` exists for the odd key that a scan genuinely
 * cannot follow; anything listed there has to be justified in a comment.
 */
function unrecognizedKeys() {
  const allowFile = path.join(__dirname, 'unused-keys.json');
  const allowed = fs.existsSync(allowFile) ? JSON.parse(fs.readFileSync(allowFile, 'utf8')) : {};
  const allowList = new Set(allowed.allowUnrecognizedKeys || []);

  const sources = sourceFiles();
  if (!sources.length) {
    // Same invariant as the empty catalog: no source is a broken scan, not a
    // clean tree. Say so instead of reporting every key as dead.
    return ['scan: no source file found; the reference scan cannot be trusted'];
  }
  const corpus = sources.map(file => fs.readFileSync(file, 'utf8')).join('\n');

  // Prefixes built at runtime: 'abc_' + x, `abc_${x}`.
  const prefixes = new Set();
  for (const file of sources) {
    const src = fs.readFileSync(file, 'utf8');
    for (const match of src.matchAll(/(['"])([A-Za-z0-9_.]{2,})\1\s*\+/g)) prefixes.add(match[2]);
    for (const match of src.matchAll(/`([^`\n]*\$\{[^`\n]*)`/g)) {
      const start = match[1].split('${')[0];
      if (start && /^[A-Za-z0-9_.]+$/.test(start)) prefixes.add(start);
    }
  }

  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pluralSuffix = /_(zero|one|two|few|many|other)$/;
  const problems = [];
  for (const namespace of NAMESPACES) {
    for (const key of Object.keys(readLocales()[DEFAULT_LANGUAGE][namespace] || {})) {
      if (allowList.has(key)) continue;
      const whole = new RegExp('(^|[^A-Za-z0-9_])' + escape(key) + '([^A-Za-z0-9_]|$)');
      if (whole.test(corpus)) continue;
      if ([...prefixes].some(prefix => key.startsWith(prefix))) continue;
      if (pluralSuffix.test(key)) {
        const base = key.replace(pluralSuffix, '');
        const baseWhole = new RegExp('(^|[^A-Za-z0-9_])' + escape(base) + '([^A-Za-z0-9_]|$)');
        if (baseWhole.test(corpus)) continue;
        if ([...prefixes].some(prefix => base.startsWith(prefix))) continue;
      }
      problems.push(`${namespace}.${key}: no reference in the source; remove it from every locale or allow it in scripts/unused-keys.json`);
    }
  }
  return problems;
}

/**
 * A description table that lists only some of the shipped languages.
 *
 * `main.js` had one in `SUITE_SHORT_DESCS`: the tray's suite flyout looked the
 * description up by language, so German, French, Italian and Portuguese got
 * undefined and the row showed the app name instead. Three apps in the suite
 * shipped this shape, and in each one the missing languages rendered nothing or
 * fell back.
 *
 * The rule counts languages, it does not match a shape. A correct six-language
 * table still writes `en: '…', es: '…'` on one line, so a pair match would fail
 * the fix along with the bug. Each entry is checked on its own: reading the
 * codes for a whole block passes as soon as one entry names them all, which is
 * exactly how a partial revert slips through.
 */
// A typed table writes `: Record<…>` between the name and the initializer, so
// the annotation is skipped instead of requiring a bare `NAME = {`.
const SUITE_DESC_BLOCK_RE = /\bconst\s+([A-Z_]+)\s*(?::\s*[^=\n]+)?=\s*\{/g;
const ENTRY_HEAD_RE = /([A-Za-z][\w]*)\s*:\s*\{/g;
const LANGUAGE_KEY_RE = /(?:^|[\s{,])([a-z]{2})\s*:\s*['"`]/g;

/** Index of the `}` that closes the `{` at `open`, or -1 when unbalanced. */
function closingBrace(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function inlineLanguageMapProblems() {
  const problems = [];
  for (const file of sourceFiles()) {
    if (!/\.(js|cjs|mjs)$/.test(file) || /(^|[\\/])test[\\/]/.test(file)) continue;
    const relative = path.relative(root, file).split(path.sep).join('/');
    const source = fs.readFileSync(file, 'utf8');
    for (const block of source.matchAll(SUITE_DESC_BLOCK_RE)) {
      const [, name] = block;
      const open = block.index + block[0].length - 1;
      const close = closingBrace(source, open);
      if (close === -1) continue;
      const body = source.slice(open + 1, close);
      for (const entry of body.matchAll(ENTRY_HEAD_RE)) {
        const entryOpen = entry.index + entry[0].length - 1;
        const entryClose = closingBrace(body, entryOpen);
        const entryBody =
          entryClose === -1 ? body.slice(entryOpen + 1) : body.slice(entryOpen + 1, entryClose);
        const present = new Set([...entryBody.matchAll(LANGUAGE_KEY_RE)].map((m) => m[1]));
        // A per-language entry names a shipped code anywhere inside it.
        if (![...present].some((code) => CODES.includes(code))) continue;
        const missing = CODES.filter((code) => !present.has(code));
        if (missing.length === 0) continue;
        const line = source.slice(0, open + 1 + entry.index).split('\n').length;
        problems.push(`${relative}:${line}  ${name}.${entry[1]} lacks ${missing.join(', ')}`);
      }
    }
  }
  return problems;
}

/** The files a catalog key can be read from. Catalogs are excluded on purpose. */
function sourceFiles() {  const files = [];
  const skip = new Set(['node_modules', 'dist', '.git', 'i18n', 'build', 'resources']);
  const entries = ['CyberViewer.html', 'tray-pin-tip.html', 'main.js', 'preload.js', 'tray-preload.js', 'tray-pin-preload.js', 'youtube-preload.js', 'js', 'lib'];
  const walk = (target) => {
    const full = path.join(root, target);
    if (!fs.existsSync(full)) return;
    if (fs.statSync(full).isFile()) { files.push(full); return; }
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      walk(path.join(target, entry.name));
    }
  };
  for (const entry of entries) walk(entry);
  return files.filter(file => /\.(html|js|cjs|mjs)$/.test(file));
}

module.exports = { typographyProblems, TYPOGRAPHY_RULES, SORT_LABELS };

// A test that requires this file gets the helpers without running every check.
if (require.main === module) main();
