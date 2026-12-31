'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bandRanges, centerBandRanges, spectrumHeight, meterDecibels, meterPosition, spectrogramLut } = require('../js/audio-visual-math');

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

test('equalizer band windows tile the spectrum around each centre frequency', () => {
  const centers = [62, 115, 250, 450, 630, 1250, 2700, 5300, 7500, 13000];
  for (const [rate, fft] of [[44100, 2048], [48000, 2048], [96000, 2048]]) {
    const bins = fft / 2, binHz = rate / fft;
    const ranges = centerBandRanges(centers, rate, fft);
    assert.equal(ranges.length, centers.length * 2);
    for (let i = 0; i < centers.length; i++) {
      const start = ranges[i * 2], end = ranges[i * 2 + 1];
      assert.ok(start >= 1 && start < bins, `${rate} band ${i} start ${start}`);
      assert.ok(end > start && end <= bins, `${rate} band ${i} end ${end}`);
      if (i) assert.equal(start, ranges[(i - 1) * 2 + 1], 'adjacent windows tile without a gap or overlap');
      const centerBin = Math.min(bins - 1, Math.max(1, Math.round(centers[i] / binHz)));
      assert.ok(centerBin >= start && centerBin < end,
        `${rate} band ${i} covers its centre bin ${centerBin} in [${start}, ${end})`);
    }
  }
  const out = new Int32Array(centers.length * 2);
  assert.equal(centerBandRanges(centers, 48000, 2048, out), out);
  assert.ok(out[1] > out[0]);
  assert.equal(centerBandRanges([], 48000, 2048).length, 0);
  const single = centerBandRanges([1000], 48000, 2048);
  assert.ok(single[0] >= 1 && single[1] > single[0]);
});

test('meter decibels and positions share the -60..0 dBFS scale', () => {
  assert.equal(meterDecibels(1), 0);
  assert.ok(Math.abs(meterDecibels(.5) + 6.0206) < .001);
  assert.ok(Math.abs(meterDecibels(.1) + 20) < .001);
  assert.equal(meterDecibels(0), -60);
  assert.equal(meterDecibels(NaN), -60);
  assert.equal(meterDecibels(2), 0, 'peaks above full scale clamp to 0 dBFS');
  assert.equal(meterDecibels(.00001, -48), -48);
  assert.equal(meterPosition(-60), 0);
  assert.equal(meterPosition(-30), .5);
  assert.equal(meterPosition(0), 1);
  assert.equal(meterPosition(-90), 0);
  assert.equal(meterPosition(6), 1);
  assert.equal(meterPosition(NaN), 0);
  assert.equal(meterPosition(-24, -48), .5);
  assert.equal(meterPosition(-24, 5), .6, 'a non-negative floor falls back to -60 dBFS');
});

test('spectrogram color table follows the theme palette', () => {
  const dark = spectrogramLut({ hue: 195, gray: false, light: false });
  const light = spectrogramLut({ hue: 195, gray: false, light: true });
  const gray = spectrogramLut({ hue: 195, gray: true, light: false });
  assert.equal(dark.length, 256);
  const channel = (lut, index, shift) => (lut[index] >>> shift) & 255;
  const brightness = (lut, index) => (channel(lut, index, 0) + channel(lut, index, 8) + channel(lut, index, 16)) / 3;
  assert.equal(channel(dark, 0, 24), 0, 'silence stays transparent');
  assert.equal(channel(light, 0, 24), 0, 'silence stays transparent in the light theme');
  assert.equal(channel(gray, 0, 24), 0, 'silence stays transparent in the gray theme');
  for (let i = 1; i < 256; i += 17) {
    assert.ok(channel(dark, i, 24) >= channel(dark, i - 1, 24), 'dark alpha stays monotonic');
    assert.ok(channel(light, i, 24) >= channel(light, i - 1, 24), 'light alpha stays monotonic');
  }
  assert.ok(channel(dark, 255, 24) > 200);
  for (let i = 0; i < 256; i += 15) {
    assert.equal(channel(gray, i, 0), channel(gray, i, 8), 'gray keeps R = G');
    assert.equal(channel(gray, i, 8), channel(gray, i, 16), 'gray keeps G = B');
  }
  assert.ok(brightness(light, 255) < brightness(light, 80), 'light peaks use darker ink');
  assert.ok(brightness(dark, 255) > brightness(dark, 80), 'dark peaks get brighter');
});
