'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createIpcCounters, createIpcCountersFromEnv } = require('../lib/test-hooks');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-test-hooks-'));
}

test('disabled counters write nothing and stay inert', () => {
  const dir = tempDir();
  try {
    const counters = createIpcCounters('');
    counters.count('session:save');
    assert.equal(counters.enabled, false);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('counters accumulate per channel and persist a readable snapshot', () => {
  const dir = tempDir();
  const file = path.join(dir, 'counters.json');
  try {
    const counters = createIpcCounters(file);
    counters.count('session:save');
    counters.count('session:save');
    counters.count('save-settings');
    assert.deepEqual(counters.read(), { 'session:save': 2, 'save-settings': 1 });

    const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(snapshot.counts, { 'session:save': 2, 'save-settings': 1 });
    // A reader must never catch the half-written file.
    assert.equal(fs.existsSync(file + '.tmp'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reset clears the counts and rewrites the snapshot', () => {
  const dir = tempDir();
  const file = path.join(dir, 'counters.json');
  try {
    const counters = createIpcCounters(file);
    counters.count('session:load');
    counters.reset();
    assert.deepEqual(counters.read(), {});
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).counts, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ignores empty or non-string channels', () => {
  const dir = tempDir();
  const file = path.join(dir, 'counters.json');
  try {
    const counters = createIpcCounters(file);
    counters.count('');
    counters.count(null);
    counters.count('session:save', 0);
    counters.count('session:save', 3);
    assert.deepEqual(counters.read(), { 'session:save': 3 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an unwritable target never throws into the app', () => {
  const dir = tempDir();
  try {
    // A directory where the file should be makes the write fail.
    const target = path.join(dir, 'counters.json');
    fs.mkdirSync(target);
    const counters = createIpcCounters(target);
    assert.doesNotThrow(() => counters.count('session:save'));
    assert.deepEqual(counters.read(), { 'session:save': 1 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the environment variable is the only switch', () => {
  assert.equal(createIpcCountersFromEnv({}).enabled, false);
  assert.equal(createIpcCountersFromEnv({ CV_TEST_IPC_COUNTERS: '   ' }).enabled, false);
  const dir = tempDir();
  try {
    const file = path.join(dir, 'counters.json');
    const counters = createIpcCountersFromEnv({ CV_TEST_IPC_COUNTERS: file });
    assert.equal(counters.enabled, true);
    counters.count('session:save');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).counts, { 'session:save': 1 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
