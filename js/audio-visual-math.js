'use strict';

// Pure math shared by the audio visualizations. Frequency bands are expressed
// in Hz so every sample rate gets the same musical layout, and spectrum bars
// and their peak caps share one height scale. Kept free of DOM and Web Audio
// references so Node can test the numbers directly.
(function (root) {
  const MIN_HZ = 40;
  const MAX_HZ = 16000;

  // FFT bin ranges for a logarithmic band layout, returned as [start, end)
  // pairs flattened into an Int32Array. Pass `out` to reuse a buffer. Edges
  // above Nyquist or below the floor clamp to the nearest usable bin, and
  // every range covers at least one bin inside `frequencyBinCount`.
  function bandRanges(sampleRate, fftSize, count = 64, minHz = MIN_HZ, maxHz = MAX_HZ, out = null) {
    const bins = Math.max(2, Math.floor(fftSize / 2));
    const binHz = sampleRate / fftSize;
    const top = Math.max(1, Math.min(maxHz, sampleRate / 2));
    const low = Math.max(1, Math.min(minHz, top));
    const ratio = top / low;
    const ranges = out || new Int32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const from = low * Math.pow(ratio, i / count);
      const to = low * Math.pow(ratio, (i + 1) / count);
      const start = Math.max(1, Math.min(bins - 1, Math.floor(from / binHz)));
      const end = Math.max(start + 1, Math.min(bins, Math.ceil(to / binHz)));
      ranges[i * 2] = start;
      ranges[i * 2 + 1] = end;
    }
    return ranges;
  }

  // FFT bin windows for a list of band centre frequencies. Adjacent windows
  // meet at their geometric mean, so non-uniform equalizer bands still tile
  // the spectrum without gaps or overlaps; pass `out` to reuse a buffer.
  function centerBandRanges(centers, sampleRate, fftSize, out = null) {
    const count = centers && typeof centers.length === 'number' ? centers.length : 0;
    const ranges = out || new Int32Array(count * 2);
    if (!count) return ranges;
    const bins = Math.max(2, Math.floor(fftSize / 2));
    const binHz = sampleRate / fftSize;
    const top = Math.max(1, sampleRate / 2);
    const frequency = index => {
      const value = Number(centers[index]);
      return Math.max(1, Math.min(top, Number.isFinite(value) && value > 0 ? value : 1));
    };
    for (let i = 0; i < count; i++) {
      const center = frequency(i);
      const lowerEdge = i === 0
        ? center / (count > 1 ? Math.sqrt(frequency(1) / center) : Math.SQRT2)
        : Math.sqrt(frequency(i - 1) * center);
      const upperEdge = i === count - 1
        ? center * (count > 1 ? Math.sqrt(center / frequency(count - 2)) : Math.SQRT2)
        : Math.sqrt(center * frequency(i + 1));
      const start = Math.max(1, Math.min(bins - 1, Math.round(lowerEdge / binHz)));
      const end = Math.max(start + 1, Math.min(bins, Math.round(upperEdge / binHz)));
      ranges[i * 2] = start;
      ranges[i * 2 + 1] = end;
    }
    return ranges;
  }

  // Vertical scale for the spectrum bars and their cap marks. A small floor
  // keeps silent bands visible, and the same curve lifts both the bar and its
  // cap so the cap always sits above the bar it belongs to.
  function spectrumHeight(value, unit, maxBar) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
    return unit * .005 + Math.pow(clamped, .65) * maxBar;
  }

  const METER_FLOOR_DB = -60;

  // dBFS for a linear amplitude, clamped to the meter floor. Silence and
  // non-finite samples sit at the floor instead of escaping to -Infinity.
  function meterDecibels(value, floorDb = METER_FLOOR_DB) {
    const amplitude = Math.abs(Number.isFinite(value) ? value : 0);
    if (!(amplitude > 1e-6)) return floorDb;
    return Math.max(floorDb, Math.min(0, 20 * Math.log10(amplitude)));
  }

  // Linear 0..1 position on a dBFS scale where the floor maps to 0 and 0 dBFS
  // maps to 1. Used by both the bar width and the matching tick marks.
  function meterPosition(decibels, floorDb = METER_FLOOR_DB) {
    const floor = Number.isFinite(floorDb) && floorDb < 0 ? floorDb : METER_FLOOR_DB;
    const value = Number.isFinite(decibels) ? decibels : floor;
    return Math.max(0, Math.min(1, (value - floor) / -floor));
  }

  function hslToRgb(hue, saturation, lightness) {
    const s = saturation / 100, l = lightness / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const h = ((hue % 360) + 360) % 360;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }

  // 256-entry RGBA lookup for the spectrogram waterfall, packed as little-endian
  // 32-bit pixels ready for ImageData. Silence stays transparent so the themed
  // backdrop shows through; light themes ramp into darkened ink instead of
  // washing out, and gray themes keep the ramp monochrome.
  function spectrogramLut(palette) {
    const hue = Number.isFinite(palette?.hue) ? palette.hue : 195;
    const saturation = palette?.gray ? 0 : 88;
    const light = palette?.light === true;
    const lut = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      const [r, g, b] = light
        ? hslToRgb(hue + t * 18, saturation, 68 - t * 42)
        : hslToRgb(hue + t * 28, saturation, 16 + t * 60);
      const alpha = Math.round(Math.min(1, t * (light ? 1.5 : 1.35)) * 255);
      lut[i] = (alpha << 24) | (b << 16) | (g << 8) | r;
    }
    return lut;
  }

  if (typeof module === 'object' && module.exports) module.exports = {
    bandRanges, centerBandRanges, spectrumHeight, meterDecibels, meterPosition, spectrogramLut
  };
  else root.CVAudioVisualMath = {
    bandRanges, centerBandRanges, spectrumHeight, meterDecibels, meterPosition, spectrogramLut
  };
})(typeof window !== 'undefined' ? window : globalThis);
