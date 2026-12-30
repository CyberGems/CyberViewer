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

  // Vertical scale for the spectrum bars and their cap marks. A small floor
  // keeps silent bands visible, and the same curve lifts both the bar and its
  // cap so the cap always sits above the bar it belongs to.
  function spectrumHeight(value, unit, maxBar) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
    return unit * .005 + Math.pow(clamped, .65) * maxBar;
  }

  if (typeof module === 'object' && module.exports) module.exports = { bandRanges, spectrumHeight };
  else root.CVAudioVisualMath = { bandRanges, spectrumHeight };
})(typeof window !== 'undefined' ? window : globalThis);
