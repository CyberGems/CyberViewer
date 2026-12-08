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
const TIMEOUT_MS = 240000;

const SUITES = [
  'test/tray-menu-load-smoke.cjs',
  'test/media-startup-smoke.cjs',
  'test/media-recovery-smoke.cjs',
  'test/media-ended-resume-smoke.cjs',
  'test/mp3-window-smoke.cjs',
  'test/sidebar-caption-smoke.cjs',
  'test/waveform-cache-smoke.cjs',
  'test/waveform-settings-smoke.cjs',
  'test/waveform-full-smoke.cjs'
];

const filters = process.argv.slice(2);
const selected = filters.length ? SUITES.filter(file => filters.some(f => file.includes(f))) : SUITES;
if (!selected.length) {
  console.error(`No smoke suite matches: ${filters.join(', ')}`);
  process.exit(1);
}

let failed = 0;
for (const file of selected) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [path.join(ROOT, file)], {
    cwd: ROOT,
    stdio: 'inherit',
    timeout: TIMEOUT_MS,
    windowsHide: true
  });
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
