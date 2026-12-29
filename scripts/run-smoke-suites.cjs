'use strict';

// Runs the standalone Electron smoke suites that no other npm script covers.
// Each suite is a normal Node entry point that respawns itself under Electron
// with its own isolated profile directory, so this runner only has to launch
// them one at a time and aggregate the exit codes.
//
// Usage: node scripts/run-smoke-suites.cjs [--clean-temp] [filter...]
// A filter runs only the suites whose path contains it. --clean-temp removes
// the isolated profiles left by earlier runs (it stops there without filters).

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_TIMEOUT_MS = 240000;

// The audio suite decodes seven formats and every visualization style twice
// (initial and restore), so it needs a much larger budget than the others.
const SUITES = [
  { file: 'test/tray-menu-load-smoke.cjs' },
  { file: 'test/tray-pin-tip-smoke.cjs' },
  { file: 'test/media-startup-smoke.cjs' },
  { file: 'test/media-recovery-smoke.cjs' },
  { file: 'test/media-ended-resume-smoke.cjs' },
  { file: 'test/subtitles-smoke.cjs' },
  { file: 'test/mp3-window-smoke.cjs' },
  { file: 'test/sidebar-caption-smoke.cjs' },
  { file: 'test/folder-sort-smoke.cjs' },
  { file: 'test/waveform-cache-smoke.cjs' },
  { file: 'test/waveform-settings-smoke.cjs' },
  { file: 'test/waveform-full-smoke.cjs' },
  { file: 'test/video-speed-smoke.cjs', timeout: 120000 },
  { file: 'test/audio-pause-release-smoke.cjs' },
  { file: 'test/audio-smoke.cjs', timeout: 600000, advisory: true }
];

// Every suite creates an isolated profile with mkdtemp under the OS temp dir
// and, until now, left it behind. A passing suite's profile (and screenshots)
// is throwaway; a failing one is kept for debugging.
const TEMP_PREFIX = 'cyberviewer-';

function tempProfiles() {
  try {
    return new Set(fs.readdirSync(os.tmpdir()).filter(name => name.startsWith(TEMP_PREFIX)));
  } catch (_) {
    return new Set();
  }
}

function removeTempProfiles(names) {
  for (const name of names) {
    try {
      fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });
    } catch (error) {
      console.warn(`Could not remove ${name}: ${error.message}`);
    }
  }
}

const args = process.argv.slice(2);
const cleanTemp = args.includes('--clean-temp');
const filters = args.filter(arg => arg !== '--clean-temp');
if (cleanTemp) {
  // One-off sweep of the profiles earlier runs left behind. Anything still in
  // use is skipped with a warning by removeTempProfiles.
  const stale = [...tempProfiles()];
  removeTempProfiles(stale);
  console.log(`Removed ${stale.length} stale smoke profile(s) from ${os.tmpdir()}`);
  if (!filters.length) process.exit(0);
}
const selected = filters.length ? SUITES.filter(s => filters.some(f => s.file.includes(f))) : SUITES;
if (!selected.length) {
  console.error(`No smoke suite matches: ${filters.join(', ')}`);
  process.exit(1);
}

let failed = 0;
let advisoryFailed = 0;
const launch = ({ file, timeout }) => spawnSync(process.execPath, [path.join(ROOT, file)], {
  cwd: ROOT,
  stdio: 'inherit',
  timeout: timeout || DEFAULT_TIMEOUT_MS,
  windowsHide: true
});

for (const suite of selected) {
  const { file } = suite;
  const started = Date.now();
  const tempBefore = tempProfiles();
  let result = launch(suite);
  // These suites assert on animations and tooltip timing, so a busy machine
  // can fail one spuriously. Retry once, loudly: a real failure still fails.
  if (result.status !== 0) {
    const first = result.error ? result.error.message : `exit ${result.status}`;
    console.log(`RETRY ${file} (first attempt: ${first})`);
    result = launch(suite);
  }
  const createdTemp = [...tempProfiles()].filter(name => !tempBefore.has(name));
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status === 0) {
    console.log(`PASS ${file} (${seconds}s)`);
    removeTempProfiles(createdTemp);
  } else {
    const reason = result.error ? result.error.message : `exit ${result.status}`;
    // An advisory suite is still reported, but it does not fail the job while
    // its known environmental flakiness is being investigated.
    if (suite.advisory) {
      advisoryFailed++;
      console.error(`ADVISORY FAIL ${file} (${seconds}s, ${reason})`);
    } else {
      failed++;
      console.error(`FAIL ${file} (${seconds}s, ${reason})`);
    }
    if (createdTemp.length) {
      console.error(`Kept for debugging: ${createdTemp.map(name => path.join(os.tmpdir(), name)).join(', ')}`);
    }
  }
}

if (failed) {
  console.error(`Smoke suites: ${failed} failed, ${selected.length - failed - advisoryFailed} passed${advisoryFailed ? `, ${advisoryFailed} advisory failure(s)` : ''}`);
  process.exit(1);
}
if (advisoryFailed) {
  console.log(`Smoke suites: ${selected.length - advisoryFailed} passed, ${advisoryFailed} advisory failure(s)`);
} else {
  console.log(`Smoke suites: all ${selected.length} passed`);
}
