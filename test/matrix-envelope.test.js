'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MatrixEnvelope } = require('../js/matrix-envelope');
const frame = (db, cutoff = 6000, rate = 48000) => Float32Array.from({ length: 512 }, (_, i) => i * rate / 1024 < cutoff ? db : -Infinity);
function advance(model, data, seconds, fps = 30, rate = 48000) {
  for (let i = 0; i < seconds * fps; i++) model.update(data, rate, 1 / fps);
}

test('dense music retains headroom instead of pinning most Matrix columns high', () => {
  const model = new MatrixEnvelope(); advance(model, frame(-36), 3);
  assert.ok(Math.max(...model.levels) < .7);
  assert.ok(Math.min(...model.levels) > .2);
});

test('the rightmost column responds to the usable treble of a low-pass track', () => {
  const model = new MatrixEnvelope(); advance(model, frame(-52), 2);
  const quiet = model.at(1); advance(model, frame(-25), 1);
  assert.ok(model.at(1) > quiet + .25, JSON.stringify({ quiet, loud: model.at(1) }));
  assert.equal(model.at(1), model.levels[63]);
  assert.ok(model.upperHz < 6000);
});

test('strong accents can still reach the upper rows without permanently compressing the range', () => {
  const model = new MatrixEnvelope(); advance(model, frame(-36), 1);
  const moderate = model.at(.5); advance(model, frame(-4), 1);
  assert.ok(model.at(.5) > .95);
  advance(model, frame(-36), 1);
  assert.ok(Math.abs(model.at(.5) - moderate) < .01);
});

test('attack and release are continuous and settle into silence without invented motion', () => {
  const model = new MatrixEnvelope(); advance(model, frame(-50), 1);
  let last = model.at(.5), largest = 0;
  for (let i = 0; i < 30; i++) {
    model.update(frame(i < 10 ? -12 : -Infinity), 48000, 1 / 30);
    largest = Math.max(largest, Math.abs(model.at(.5) - last)); last = model.at(.5);
  }
  assert.ok(largest < .3, 'no single-frame jump: ' + largest);
  advance(model, frame(-Infinity), 3);
  assert.ok(Math.max(...model.levels) < .001);
  assert.ok(Math.max(...model.peaks) < .001);
});

test('Matrix smoothing is stable across frame rates and resets between tracks', () => {
  const slow = new MatrixEnvelope(), fast = new MatrixEnvelope();
  advance(slow, frame(-25), .2, 30); advance(fast, frame(-25), .2, 60);
  assert.ok(Math.abs(slow.at(.5) - fast.at(.5)) < .001);
  slow.reset(); assert.equal(slow.at(1), 0); assert.equal(slow.upperHz, 0);
});
