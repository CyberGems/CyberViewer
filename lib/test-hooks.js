'use strict';

const fs = require('fs');
const path = require('path');

// Opt-in runtime counters for end-to-end verification.
//
// The desktop E2E needs to prove that one user gesture produced exactly one
// side effect (for example, one tab close writing the session once), without
// patching Electron APIs or the renderer. main.js calls count() on the few
// channels that matter; everything is a no-op unless CV_TEST_IPC_COUNTERS
// names a file, so shipped builds never write this file.
function createIpcCounters(file) {
  const enabled = typeof file === 'string' && file.trim() !== '';
  const target = enabled ? path.resolve(file) : null;
  const counts = new Map();

  function write() {
    if (!enabled) return;
    const snapshot = { startedAt: startedAt, updatedAt: new Date().toISOString(), counts: Object.fromEntries(counts) };
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // Write beside the target and rename, so a reader never sees half a file.
      const temporary = target + '.tmp';
      fs.writeFileSync(temporary, JSON.stringify(snapshot, null, 2));
      fs.renameSync(temporary, target);
    } catch (_) { /* instrumentation must never break the app */ }
  }

  const startedAt = new Date().toISOString();

  return {
    enabled,
    file: target,
    count(channel, value = 1) {
      if (!enabled || typeof channel !== 'string' || !channel) return;
      counts.set(channel, (counts.get(channel) || 0) + value);
      write();
    },
    read() {
      return Object.fromEntries(counts);
    },
    reset() {
      counts.clear();
      write();
    }
  };
}

// The path comes from the environment, so the module can be required before
// app.whenReady() and start counting on the first IPC call.
function createIpcCountersFromEnv(env = process.env) {
  return createIpcCounters(env.CV_TEST_IPC_COUNTERS);
}

module.exports = { createIpcCounters, createIpcCountersFromEnv };
