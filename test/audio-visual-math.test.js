'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bandRanges, spectrumHeight } = require('../js/audio-visual-math');

const duplicates = ranges => {
  let count = 0;
  for (let i = 1; i < ranges.length / 2; i++) {
    if (ranges[i * 2] === ranges[(i - 1) * 2] && ranges[i * 2 + 1] === ranges[(i - 1) * 2 + 1]) count++;
  }
  return count;
};

test('band ranges stay inside the FFT and cover the musical range across sample rates', () => {
  for (const [rate, fft] of [[44100, 1024], [48000, 1024], [44100, 2048], [48000, 2048], [96000, 2048], [16000, 2048]]) {
    const bins = fft / 2;
    const binHz = rate / fft;
    const ranges = bandRanges(rate, fft, 64);
    assert.equal(ranges.length, 128);
    let previous = 0;
    for (let i = 0; i < 64; i++) {
      const start = ranges[i * 2], end = ranges[i * 2 + 1];
      assert.ok(start >= 1 && start < bins, `${rate}/${fft} band ${i} start ${start}`);
      assert.ok(end > start && end <= bins, `${rate}/${fft} band ${i} end ${end}`);
      assert.ok(start >= previous, `${rate}/${fft} band ${i} stays ordered`);
      previous = start;
    }
    const topHz = Math.min(16000, rate / 2);
    const lastHz = (ranges[127] - 1) * binHz;
    assert.ok(lastHz >= topHz - binHz, `${rate}/${fft} reaches the usable top: ${lastHz}/${topHz}`);
    assert.ok(lastHz <= topHz, `${rate}/${fft} does not waste bands above the audible ceiling: ${lastHz}/${topHz}`);
  }
});

test('2048-point analysis separates the low bands instead of repeating one bin', () => {
  const old = bandRanges(48000, 1024, 64);
  const current = bandRanges(48000, 2048, 64);
  assert.ok(duplicates(old) >= 10, 'old 1024 mapping repeated low bins: ' + duplicates(old));
  assert.ok(duplicates(current) <= 4, '2048 mapping keeps low bands distinct: ' + duplicates(current));
  // The first band reads above the previous floor and below the old first band.
  assert.ok(current[0] >= 1 && current[1] <= 3);
});

test('bandRanges reuses a caller buffer', () => {
  const buffer = new Int32Array(128);
  const ranges = bandRanges(48000, 2048, 64, 40, 16000, buffer);
  assert.equal(ranges, buffer);
  assert.ok(buffer[1] > buffer[0]);
});

test('spectrum bars and caps share one height scale', () => {
  const unit = 600, maxBar = 300;
  for (const value of [0, .1, .25, .5, .75, 1]) {
    assert.equal(spectrumHeight(value, unit, maxBar), unit * .005 + Math.pow(value, .65) * maxBar);
  }
  assert.equal(spectrumHeight(-1, unit, maxBar), spectrumHeight(0, unit, maxBar));
  assert.equal(spectrumHeight(2, unit, maxBar), spectrumHeight(1, unit, maxBar));
  assert.equal(spectrumHeight(NaN, unit, maxBar), spectrumHeight(0, unit, maxBar));
  assert.ok(spectrumHeight(.5, unit, maxBar) > unit * .005 + .5 * maxBar,
    'the shared curve lifts mid bands above a linear cap');
});
