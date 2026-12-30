'use strict';
/* global AbortController */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../js/audio-waveform.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function harness({ snapshot = null, fail = false } = {}) {
  const timers = new Map(), shapes = [], reads = [], saves = [], listeners = {};
  let id = 0;
  const context = () => new Proxy({ clears: [], clearRect(...args) { this.clears.push(args); } }, {
    get: (target, key) => key in target ? target[key] : () => {}
  });
  const canvas = () => {
    const ctx = context();
    return { width: 300, height: 20, getContext: () => ctx,
      getBoundingClientRect: () => ({ width: 300, height: 20 }), ctx };
  };
  const main = canvas();
  const document = { body: { classList: { add() {}, remove() {} } },
    documentElement: { dataset: {} }, getElementById: () => main,
    createElement: () => { const item = canvas(); shapes.push(item); return item; },
    addEventListener: (name, callback) => { listeners[name] = callback; } };
  const window = { devicePixelRatio: 1, CVFormats: { isAudio: () => true },
    CVMedia: { mediaUrl: file => 'cvlocal://media?path=' + file },
    CVVideo: { element: { seeking: false } }, electronAPI: {
      openWaveformCache: async () => ({ id: 'track', generation: 0, snapshot }),
      saveWaveformCache: async (...args) => { saves.push(args); return true; },
      onWaveformCacheCleared: callback => { listeners.clear = callback; },
      onWaveformProgress: callback => { listeners.progress = callback; return () => {}; },
      cancelWaveformAnalysis: requestId => { listeners.cancelled = requestId; },
      analyzeWaveform: async (file, duration, requestId) => {
        reads.push({ file, duration, requestId });
        return fail ? null : { complete: true, snapshot: { kind: 'full', duration, peaks: Array(1500).fill(65535) } };
      }
    } };
  vm.runInNewContext(source, { window, document, console: { warn() {} }, AbortController,
    Float32Array, Uint8Array, setTimeout: (run, ms) => { timers.set(++id, { run, ms }); return id; },
    clearTimeout: key => timers.delete(key),
    ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} },
    getComputedStyle: () => ({ getPropertyValue: () => '0, 212, 255' }),
    fetch: async (url, options) => { reads.push({ url, signal: options.signal });
      if (fail) throw Error('unreadable');
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; },
    OfflineAudioContext: class { async decodeAudioData() {
      return { length: 3000, numberOfChannels: 2,
        getChannelData: channel => channel === 0 ? new Float32Array(3000) : new Float32Array(3000).fill(.4) };
    } }
  });
  const api = window.CVAudioWaveform;
  api.initialize();
  const track = { file: { path: 'track.mp3', name: 'track.mp3', size: 10000 }, mp3Windowed: true, loaded: true };
  const run = async ms => {
    await flush();
    for (const [key, timer] of [...timers]) if (timer.ms === ms) { timers.delete(key); await timer.run(); }
    await flush();
  };
  return { api, track, reads, saves, shapes, listeners, run };
}

test('a partial cached MP3 becomes a complete shape despite seeks and progress updates', async () => {
  const h = harness({ snapshot: { kind: 'progressive', duration: 120,
    peaks: Array(1500).fill(10000), known: Array.from({ length: 1500 }, (_, i) => Number(i < 100)),
    skipped: Array(1500).fill(0) } });
  h.api.attach(h.track);
  await flush();
  assert.equal(h.api.diagnostics().known, 100);
  h.api.setDuration(h.track, 120);
  h.api.setProgress(0, 120);
  h.api.prioritizeSeek(h.track);
  h.api.setProgress(90, 120);
  await h.run(1200);
  assert.equal(h.reads.length, 1);
  assert.equal(h.reads[0].file, h.track.file.path);
  assert.equal(h.api.diagnostics().full, true);
  assert.equal(h.shapes.at(-1).ctx.clears.length, 0, 'full shape has no unknown-region mask');
  assert.equal(h.saves.at(-1)[1].duration, 120);
  h.api.markSkipped(h.track, 95, 120);
  assert.equal(h.api.diagnostics().full, true, 'damage does not replace full peaks with a partial entry');
  assert.equal(h.api.damageAt(95), 95);
  assert.equal(h.api.damageAt(90), null);
  assert.equal(h.api.diagnostics().damage[0], 95);
});

test('failed full MP3 analysis keeps progressive peaks and does not retry every update', async () => {
  const h = harness({ fail: true });
  h.api.attach(h.track); h.api.setDuration(h.track, 120);
  await h.run(1200);
  h.api.offerSegment(h.track, new Uint8Array(100), 0, 10, 120);
  await h.run(100);
  assert.ok(h.api.diagnostics().known > 0);
  for (let i = 0; i < 5; i++) h.api.setProgress(i, 120);
  await h.run(1200);
  assert.equal(h.reads.length, 1);
});

test('cached full MP3 restores without reading and clears the partial rendering mask', async () => {
  const h = harness({ snapshot: { kind: 'full', duration: 120, peaks: Array(1500).fill(30000) } });
  h.api.attach(h.track); h.api.setProgress(0, 120);
  await flush();
  assert.equal(h.api.diagnostics().full, true);
  assert.equal(h.api.diagnostics().restored, true);
  assert.equal(h.reads.length, 0);
  assert.equal(h.shapes.at(-1).ctx.clears.length, 0);
});

test('switching tracks cancels obsolete analysis and cache clearing does not scan again', async () => {
  const h = harness();
  h.api.attach(h.track); h.api.setDuration(h.track, 120);
  await flush();
  h.api.attach(null);
  await h.run(1200);
  assert.equal(h.reads.length, 0);
  assert.equal(h.api.diagnostics().full, false);
  h.api.attach(h.track); h.api.setDuration(h.track, 120);
  await h.run(1200);
  h.listeners.clear(); h.api.setProgress(0, 120);
  await h.run(1200);
  assert.equal(h.reads.length, 1);
  assert.equal(h.api.diagnostics().full, false);
});

test('progressive MP3 segments keep the loudest channel', async () => {
  const h = harness({ fail: true });
  h.api.attach(h.track); h.api.setDuration(h.track, 120);
  await h.run(1200);
  h.api.offerSegment(h.track, new Uint8Array(100), 0, 10, 120);
  await h.run(100);
  const saved = h.saves.at(-1)[1];
  assert.ok(Math.max(...saved.peaks.slice(0, 150)) > 6000,
    'a right-only channel is not dropped by the segment decoder: ' + Math.max(...saved.peaks));
});

test('MP3s above 50 MiB still get a full shape when duration and memory are bounded', async () => {
  const h = harness(); h.track.file.size = 100 * 1024 * 1024;
  h.api.attach(h.track); h.api.setDuration(h.track, 1200);
  await h.run(1200);
  assert.equal(h.reads.length, 1);
  assert.equal(h.api.diagnostics().full, true);
});

test('hour-long MP3s request background analysis as well as playback-derived peaks', async () => {
  const h = harness(); h.track.file.size = 60 * 1024 * 1024;
  h.api.attach(h.track); h.api.setDuration(h.track, 3600);
  h.api.offerSegment(h.track, new Uint8Array(100), 0, 10, 3600);
  await h.run(100); await h.run(1200);
  assert.equal(h.reads.length, 1);
  assert.equal(h.reads[0].duration, 3600);
  assert.equal(h.api.diagnostics().full, true);
});

test('large compressed files have no renderer decode size cap', async () => {
  const h = harness(); h.track.file.size = 161 * 1024 * 1024;
  h.api.attach(h.track); h.api.setDuration(h.track, 120);
  await h.run(1200);
  assert.equal(h.reads.length, 1);
});
