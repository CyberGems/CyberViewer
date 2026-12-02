'use strict';

/**
 * Installer guard: keep `installerLanguages` and the custom NSIS strings aligned.
 *
 * electron-builder compiles the installer with every configured language loaded
 * and always passes `-WX` to makensis. A `LangString` that is missing for one of
 * those language table IDs is only a warning there, so makensis turns it into an
 * abort: the build fails late, after packaging. This check catches it up front.
 *
 * It verifies:
 *   - every `$(CV_*)` message referenced by build/installer.nsh has a LangString
 *   - each message covers exactly the LCIDs derived from `installerLanguages`
 *   - no LangString exists for a language the installer does not load
 *   - each configured code is one this project ships and NSIS can name
 *
 * The LCID for each code comes from electron-builder's own tables, so a change in
 * how it normalizes a code cannot silently desynchronize this check.
 *
 * Usage: npm run installer:check
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

/** Codes electron-builder knows, and the LCID it resolves them to. */
function electronBuilderLanguages() {
  try {
    return require('app-builder-lib/out/util/langs');
  } catch (error) {
    console.error('installer:check needs app-builder-lib installed (npm install)');
    throw error;
  }
}

/**
 * Resolve configured codes into the LCIDs the installer will load.
 * `langs` is electron-builder's module, injected so tests can use real tables.
 */
function resolveLanguages(configured, shippedCodes, langs) {
  const problems = [];
  const resolved = new Map();
  const shipped = new Set(shippedCodes);
  for (const code of configured) {
    if (!shipped.has(code)) {
      problems.push(`installerLanguages: "${code}" is not a shipped UI language (${shippedCodes.join(', ')})`);
      continue;
    }
    // Codes may arrive regional ("pt-BR"); electron-builder normalizes them.
    const withRegion = langs.toLangWithRegion(String(code).replace('-', '_'));
    const lcid = langs.lcid[withRegion];
    if (lcid == null) {
      problems.push(`installerLanguages: electron-builder has no LCID for "${code}" (${withRegion})`);
      continue;
    }
    // `createAddLangsMacro` maps pt_BR to PortugueseBR and es_ES to
    // SpanishInternational; every other code needs a name in its table.
    if (langs.langIdToName[code] == null && code !== 'pt' && code !== 'es') {
      problems.push(`installerLanguages: NSIS has no language name for "${code}"`);
      continue;
    }
    resolved.set(code, { lcid: String(lcid), withRegion });
  }
  return { problems, resolved };
}

/** Cross-check the `$(CV_*)` messages and LangString entries in an NSIS script. */
function checkScript(nsh, expectedLcids) {
  const problems = [];

  // Messages the custom page asks for, e.g. $(CV_DefaultViewerTitle).
  const referenced = new Set([...nsh.matchAll(/\$\((CV_[A-Za-z0-9_]+)\)/g)].map(match => match[1]));
  if (referenced.size === 0) problems.push('build/installer.nsh: no $(CV_*) message is referenced');

  // LangString CV_Name <lcid> "<text>" entries, grouped by message name.
  const defined = new Map();
  for (const match of nsh.matchAll(/^LangString\s+(CV_[A-Za-z0-9_]+)\s+(\d+)\s/gm)) {
    const [, name, lcid] = match;
    if (!defined.has(name)) defined.set(name, new Set());
    defined.get(name).add(lcid);
  }

  for (const name of referenced) {
    const lcids = defined.get(name);
    if (!lcids) {
      problems.push(`build/installer.nsh: ${name} is referenced but never defined`);
      continue;
    }
    for (const [lcid, withRegion] of expectedLcids) {
      if (!lcids.has(lcid)) {
        problems.push(`build/installer.nsh: ${name} has no ${withRegion} translation (LCID ${lcid})`);
      }
    }
    for (const lcid of lcids) {
      if (!expectedLcids.has(lcid)) {
        problems.push(`build/installer.nsh: ${name} defines LCID ${lcid}, which installerLanguages does not load`);
      }
    }
  }

  for (const [name, lcids] of defined) {
    if (!referenced.has(name)) {
      problems.push(`build/installer.nsh: ${name} is defined but never referenced`);
      continue;
    }
    // A duplicated LangString for the same LCID is a silent edit conflict.
    const pattern = new RegExp(`^LangString\\s+${name}\\s+(\\d+)\\s`, 'gm');
    const seen = new Set();
    for (const match of nsh.matchAll(pattern)) {
      if (seen.has(match[1])) problems.push(`build/installer.nsh: ${name} is defined twice for LCID ${match[1]}`);
      seen.add(match[1]);
    }
  }

  return problems;
}

/** Full analysis over in-memory inputs; used by the CLI and the tests. */
function analyze({ configured, shippedCodes, nsh, langs }) {
  const { problems, resolved } = resolveLanguages(configured, shippedCodes, langs);
  const expectedLcids = new Map([...resolved.values()].map(entry => [entry.lcid, entry.withRegion]));
  return { problems: problems.concat(checkScript(nsh, expectedLcids)), resolved, expectedLcids };
}

function configuredLanguages() {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const nsis = pkg.build && pkg.build.nsis;
  const configured = nsis && nsis.installerLanguages;
  if (!Array.isArray(configured) || configured.length === 0) {
    throw new Error('package.json: build.nsis.installerLanguages is missing or empty');
  }
  return configured;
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
  const { CODES } = require(path.join(root, 'i18n', 'languages'));
  const { problems, resolved, expectedLcids } = analyze({
    configured: configuredLanguages(),
    shippedCodes: CODES,
    nsh: fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8'),
    langs: electronBuilderLanguages()
  });

  if (problems.length) {
    console.error(`installer:check failed with ${problems.length} problem(s):`);
    for (const problem of problems) {
      console.error(`  - ${problem}`);
      if (/installerLanguages:/.test(problem)) recordFailure('Installer language drift');
      else if (/is referenced but never defined/.test(problem)) recordFailure('Missing translations');
      else if (/has no .* translation/.test(problem)) recordFailure('Missing translations');
      else if (/defines LCID .* does not load/.test(problem)) recordFailure('Unloaded languages');
      else if (/is defined but never referenced/.test(problem)) recordFailure('Unused messages');
      else if (/is defined twice/.test(problem)) recordFailure('Duplicate definitions');
      else if (/no \$\(CV_\*\) message is referenced/.test(problem)) recordFailure('Missing messages');
      else recordFailure('Other');
    }
    printFailureSummary();
    process.exitCode = 1;
    return;
  }

  const described = [...expectedLcids.entries()].map(([lcid, withRegion]) => `${withRegion} (${lcid})`).join(', ');
  console.log(`installer:check passed (${resolved.size} languages: ${described})`);
}

module.exports = { analyze, checkScript, resolveLanguages };

if (require.main === module) main();
