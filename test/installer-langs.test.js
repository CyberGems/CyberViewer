'use strict';

/**
 * Guard the installer language coverage.
 *
 * The NSIS installer loads every language in `installerLanguages` and renders
 * its custom page in the resolved one. A missing `LangString` for a loaded
 * language aborts the build late, inside makensis, so these assertions pin the
 * checks that catch it earlier. The real project files are validated too, so a
 * broken translation layout fails the suite instead of a release build.
 */
const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const { CODES } = require(path.join(root, 'i18n', 'languages'));
const { analyze } = require(path.join(root, 'scripts', 'check-installer-langs'));
const langs = require('app-builder-lib/out/util/langs');

const read = name => fs.readFileSync(path.join(root, name), 'utf8');
// The repository checks out NSIS files with CRLF on Windows; the checks are
// line-ending agnostic, so normalize before building variants.
const nsh = read(path.join('build', 'installer.nsh')).replace(/\r\n/g, '\n');
const configured = JSON.parse(read('package.json')).build.nsis.installerLanguages;

/** Current project inputs, with optional overrides for a single test. */
function run(overrides = {}) {
  return analyze({
    configured,
    shippedCodes: CODES,
    nsh,
    langs,
    ...overrides
  });
}

/** A minimal script with one message translated for the given LCIDs. */
function scriptFor(name, lcids) {
  const lines = lcids.map(lcid => `LangString ${name} ${lcid} "text ${lcid}"`);
  return lines.join('\n') + `\n\n${lines[0].replace('LangString', '; uses')}\n$(CV_Title)\n`;
}

describe('installer language coverage', () => {
  it('passes for the project as it stands', () => {
    const { problems } = run();
    assert.deepEqual(problems, []);
  });

  it('loads every UI language the app ships', () => {
    assert.deepEqual(configured, CODES);
  });

  it('resolves each configured code to the LCID electron-builder uses', () => {
    const { expectedLcids } = run();
    assert.deepEqual([...expectedLcids.entries()].sort(), [
      ['1031', 'de_DE'],
      ['1033', 'en_US'],
      ['1036', 'fr_FR'],
      ['1040', 'it_IT'],
      ['1046', 'pt_BR'],
      ['3082', 'es_ES']
    ]);
  });

  it('fails when a message is missing a translation', () => {
    const { problems } = run({
      nsh: nsh.replace(/^LangString CV_VideoViewerCheckbox 1046 .*\n/m, '')
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /CV_VideoViewerCheckbox has no pt_BR translation \(LCID 1046\)/);
  });

  it('fails when a message is translated for a language the installer does not load', () => {
    const { problems } = run({ nsh: nsh + '\nLangString CV_DefaultViewerTitle 1034 "Stray"\n' });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /LCID 1034, which installerLanguages does not load/);
  });

  it('fails when a message is referenced but never defined', () => {
    const { problems } = run({ nsh: nsh.replace(/^LangString CV_AudioViewerCheckbox .*\n/gm, '') });
    assert.ok(problems.some(problem => /CV_AudioViewerCheckbox is referenced but never defined/.test(problem)));
  });

  it('fails when a message is defined but never referenced', () => {
    const lcids = ['1033', '3082', '1031', '1036', '1040', '1046'];
    const extra = lcids.map(lcid => `LangString CV_Unused ${lcid} "text"`).join('\n');
    const { problems } = run({ nsh: nsh + '\n' + extra + '\n' });
    assert.ok(problems.some(problem => /CV_Unused is defined but never referenced/.test(problem)));
  });

  it('fails when the same message is defined twice for one language', () => {
    const { problems } = run({
      nsh: nsh + '\nLangString CV_DefaultViewerTitle 1033 "Duplicate"\n'
    });
    assert.ok(problems.some(problem => /CV_DefaultViewerTitle is defined twice for LCID 1033/.test(problem)));
  });

  it('fails when the installer configuration names an unsupported language', () => {
    const { problems } = run({ configured: [...configured, 'ja'] });
    assert.ok(problems.some(problem => /"ja" is not a shipped UI language/.test(problem)));
  });

  it('accepts a script whose messages cover every loaded language', () => {
    const lcids = ['1033', '3082', '1031', '1036', '1040', '1046'];
    const { problems } = run({ nsh: scriptFor('CV_Title', lcids) });
    assert.deepEqual(problems, []);
  });
});
