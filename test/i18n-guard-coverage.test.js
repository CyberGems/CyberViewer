'use strict';

/**
 * The guard must fail when it finds nothing to check.
 *
 * A catalog with no keys, or a source scan that matches nothing, passes every
 * per-key comparison because there is nothing to compare: the run exits 0 and
 * reports "covers all 0 referenced keys", which looks like a clean pass. These
 * assertions run the real guards against a broken copy of their input, so the
 * false-green case stays closed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const i18nGuard = path.join(root, 'scripts', 'check-i18n.js');

/** Run a guard, returning its exit code and combined output. */
function runGuard(script, cwd = root) {
  try {
    const stdout = execFileSync(process.execPath, [script], { cwd, encoding: 'utf8', stdio: 'pipe' });
    return { status: 0, output: stdout };
  } catch (error) {
    return { status: error.status ?? 1, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

describe('i18n guard refuses an empty check', () => {
  it('passes against the real project', () => {
    const { status, output } = runGuard(i18nGuard);
    assert.equal(status, 0, output);
    assert.match(output, /i18n:check passed \(6 languages/);
  });

  it('fails when the reference catalog has no keys', () => {
    // Copy the project shape the guard needs, with an emptied en.json.
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-empty-catalog-'));
    try {
      const scripts = path.join(work, 'scripts');
      const locales = path.join(work, 'i18n', 'locales');
      fs.mkdirSync(scripts, { recursive: true });
      fs.mkdirSync(locales, { recursive: true });
      for (const file of ['check-i18n.js', 'lib/failure-summary.js']) {
        const from = path.join(root, 'scripts', file);
        const to = path.join(scripts, file);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      }
      for (const file of fs.readdirSync(path.join(root, 'i18n'))) {
        const from = path.join(root, 'i18n', file);
        if (fs.statSync(from).isFile()) fs.copyFileSync(from, path.join(work, 'i18n', file));
      }
      const empty = JSON.stringify({ ui: {}, menu: {}, tray: {} }, null, 2) + '\n';
      for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
        fs.writeFileSync(path.join(locales, `${code}.json`), empty);
      }
      fs.writeFileSync(path.join(work, 'CyberViewer.html'), '<html><body></body></html>');

      const { status, output } = runGuard(path.join(scripts, 'check-i18n.js'), work);
      assert.equal(status, 1, `expected a failure, got ${status}: ${output}`);
      assert.match(output, /Empty catalog/);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
});
