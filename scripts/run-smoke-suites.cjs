'use strict';

// Runs the standalone Electron smoke suites that no other npm script covers.
// Each suite is a normal Node entry point that respawns itself under Electron
// with its own isolated profile directory, so this runner only has to launch
// them one at a time and aggregate the exit codes.
//
// Usage: node scripts/run-smoke-suites.cjs [filter...]
// A filter runs only the suites whose path contains it.

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_TIMEOUT_MS = 240000;

// The audio suite decodes seven formats and every visualization style twice
// (initial and restore), so it needs a much larger budget than the others.
const SUITES = [
  { file: 'test/tray-menu-load-smoke.cjs' },
  { file: 'test/media-startup-smoke.cjs' },
  { file: 'test/media-recovery-smoke.cjs' },
  { file: 'test/media-ended-resume-smoke.cjs' },
  { file: 'test/mp3-window-smoke.cjs' },
  { file: 'test/sidebar-caption-smoke.cjs' },
  { file: 'test/waveform-cache-smoke.cjs' },
  { file: 'test/waveform-settings-smoke.cjs' },
  { file: 'test/waveform-full-smoke.cjs' },
  { file: 'test/video-speed-smoke.cjs', timeout: 120000 },
  { file: 'test/audio-smoke.cjs', timeout: 600000 },
  { file: 'scripts/test-youtube.cjs', timeout: 480000 }
];

const filters = process.argv.slice(2);
const selected = filters.length ? SUITES.filter(s => filters.some(f => s.file.includes(f))) : SUITES;
if (!selected.length) {
  console.error(`No smoke suite matches: ${filters.join(', ')}`);
  process.exit(1);
}

let failed = 0;
const launch = ({ file, timeout }) => spawnSync(process.execPath, [path.join(ROOT, file)], {
  cwd: ROOT,
  stdio: 'inherit',
  timeout: timeout || DEFAULT_TIMEOUT_MS,
  windowsHide: true
});

for (const suite of selected) {
  const { file } = suite;
  const started = Date.now();
  let result = launch(suite);
  // These suites assert on animations and tooltip timing, so a busy machine
  // can fail one spuriously. Retry once, loudly: a real failure still fails.
  if (result.status !== 0) {
    const first = result.error ? result.error.message : `exit ${result.status}`;
    console.log(`RETRY ${file} (first attempt: ${first})`);
    result = launch(suite);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status === 0) {
    console.log(`PASS ${file} (${seconds}s)`);
  } else {
    failed++;
    const reason = result.error ? result.error.message : `exit ${result.status}`;
    console.error(`FAIL ${file} (${seconds}s, ${reason})`);
  }
}

if (failed) {
  console.error(`Smoke suites: ${failed} failed, ${selected.length - failed} passed`);
  process.exit(1);
}
console.log(`Smoke suites: all ${selected.length} passed`);
