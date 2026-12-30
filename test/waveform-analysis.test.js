'use strict';
/* global AbortController */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { PeakAccumulator, analyzeWaveform } = require('../lib/waveform-analysis');

test('streaming peaks survive unaligned pipe chunks and wrong duration without growing memory', () => {
  const frames = 8000, channels = 2;
  const pcm = Buffer.alloc(frames * channels * 4);
  for (let i = 0; i < frames; i++) {
    pcm.writeFloatLE(i > 6000 ? .9 : .1, i * channels * 4);
    pcm.writeFloatLE(i > 6000 ? -.2 : -.05, i * channels * 4 + 4);
  }
  const peaks = new PeakAccumulator(.001);
  for (let i = 0; i < pcm.length; i += 317) {
    peaks.push(pcm.subarray(i, i + 317));
    assert.ok(peaks.tail.length <= 7);
    assert.equal(peaks.peaks.length, 1500);
  }
  const result = peaks.snapshot(true);
  assert.equal(result.duration, 1);
  assert.equal(result.kind, 'full');
  assert.ok(result.peaks[1499] > result.peaks[0] * 5);
  assert.ok(Math.abs(Math.max(...result.peaks) - .9 * 65535) <= 2);
  assert.ok(result.peaks[0] < 10000, 'quiet section keeps its absolute scale');
});

test('peaks keep the loudest channel instead of cancelling anti-phase stereo', () => {
  const frames = 8000, pcm = Buffer.alloc(frames * 8);
  for (let i = 0; i < frames; i++) {
    pcm.writeFloatLE(.7, i * 8);
    pcm.writeFloatLE(-.7, i * 8 + 4);
  }
  const peaks = new PeakAccumulator(.5);
  peaks.push(pcm);
  assert.ok(Math.abs(Math.max(...peaks.snapshot(true).peaks) - .7 * 65535) <= 2);
});

test('a right-only channel still produces peaks', () => {
  const frames = 8000, pcm = Buffer.alloc(frames * 8);
  for (let i = 0; i < frames; i++) pcm.writeFloatLE(.4, i * 8 + 4);
  const peaks = new PeakAccumulator(.5);
  peaks.push(pcm);
  assert.ok(Math.abs(Math.max(...peaks.snapshot(true).peaks) - .4 * 65535) <= 2);
});

test('background analysis requests stereo frames and keeps both channels', async () => {
  const { EventEmitter } = require('node:events');
  const { PassThrough } = require('node:stream');
  let args = null;
  const spawn = (binary, commandArgs) => {
    args = commandArgs;
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kill = () => {};
    process.nextTick(() => {
      const pcm = Buffer.alloc(8000 * 8);
      for (let i = 0; i < 8000; i++) { pcm.writeFloatLE(.6, i * 8); pcm.writeFloatLE(-.6, i * 8 + 4); }
      child.stdout.write(pcm);
      child.emit('close', 0);
    });
    return child;
  };
  const result = await analyzeWaveform('stereo.mp3', 1, () => {}, undefined, { spawn });
  assert.deepEqual(args.slice(args.indexOf('-ac'), args.indexOf('-ac') + 2), ['-ac', '2']);
  assert.equal(result.complete, true);
  assert.ok(Math.abs(Math.max(...result.snapshot.peaks) - .6 * 65535) <= 2);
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

test('an input read failure stays partial even when the decoder exits successfully', async () => {
  const { EventEmitter } = require('node:events');
  const { PassThrough } = require('node:stream');
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kill = () => {};
    process.nextTick(() => {
      child.stdout.write(Buffer.alloc(8000 * 8));
      child.stderr.write('Error during demuxing: Input/output error');
      child.emit('close', 0);
    });
    return child;
  };
  const result = await analyzeWaveform('damaged.mp3', 120, () => {}, undefined, { spawn });
  assert.equal(result.complete, false);
  assert.equal(result.snapshot.kind, 'progressive');
  assert.equal(result.snapshot.duration, 120);
  assert.ok(result.snapshot.known.some(value => value === 0));
});
