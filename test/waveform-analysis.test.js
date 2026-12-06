'use strict';
/* global AbortController */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { PeakAccumulator, analyzeWaveform } = require('../lib/waveform-analysis');

test('streaming peaks survive unaligned pipe chunks and wrong duration without growing memory', () => {
  const pcm = Buffer.alloc(8000 * 4);
  for (let i = 0; i < 8000; i++) pcm.writeFloatLE(i > 6000 ? .9 : .1, i * 4);
  const peaks = new PeakAccumulator(.001);
  for (let i = 0; i < pcm.length; i += 317) {
    peaks.push(pcm.subarray(i, i + 317));
    assert.ok(peaks.tail.length <= 3);
    assert.equal(peaks.peaks.length, 1500);
  }
  const result = peaks.snapshot(true);
  assert.equal(result.duration, 1);
  assert.equal(result.kind, 'full');
  assert.ok(result.peaks[1499] > result.peaks[0] * 5);
  assert.equal(Math.max(...result.peaks), 65535);
});

test('analysis decodes the shipped containers through the native bounded pipe', async () => {
  for (const name of ['tone.flac', 'tone.ogg', 'voice.opus', 'tone.aac', 'tone.m4a']) {
    const result = await analyzeWaveform(path.join(__dirname, 'fixtures/audio', name), 12, () => {});
    assert.equal(result.complete, true, name);
    assert.ok(result.snapshot.duration > 11 && result.snapshot.duration < 14, name);
    assert.equal(result.snapshot.peaks.length, 1500);
    assert.ok(result.snapshot.peaks.some(value => value > 1000), name);
  }
});

test('cancelled analysis never starts a decoder', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(analyzeWaveform('unused.mp3', 7200, () => {}, controller.signal), { name: 'AbortError' });
});
