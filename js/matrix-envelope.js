'use strict';

// Matrix uses unclipped FFT decibels instead of the shared byte-band maxima.
// The fixed vectors and time-based envelopes keep it independent of frame rate.
(function (root) {
  const shared = typeof module === 'object' && module.exports
    ? require('./audio-visual-math.js')
    : root.CVAudioVisualMath;
  class MatrixEnvelope {
    constructor() {
      this.levels = new Float32Array(64);
      this.peaks = new Float32Array(64);
      this.ranges = new Int32Array(64 * 2);
      this.upperHz = 0;
    }
    reset() { this.levels.fill(0); this.peaks.fill(0); this.upperHz = 0; }
    update(frequencies, sampleRate, delta) {
      const binHz = sampleRate / (frequencies.length * 2);
      let strongest = -Infinity;
      for (let i = 1; i < frequencies.length; i++) strongest = Math.max(strongest, frequencies[i]);
      if (strongest > -70) {
        let last = 1;
        const threshold = Math.max(-80, strongest - 50);
        for (let i = 1; i < frequencies.length; i++) if (frequencies[i] > threshold) last = i;
        // Stay inside the track's usable spectrum, including low-pass MP3s.
        // The edge moves slowly, so musical transients do not shift columns.
        const target = Math.max(600, Math.min(12000, sampleRate * .42, (last + .5) * binHz * .92));
        this.upperHz = this.upperHz ? this.upperHz + (target - this.upperHz) * (1 - Math.exp(-delta / 1.5)) : target;
      }
      const upperHz = this.upperHz || Math.min(12000, sampleRate * .42);
      const ranges = shared.bandRanges(sampleRate, frequencies.length * 2, this.levels.length, 60, upperHz, this.ranges);
      for (let i = 0; i < this.levels.length; i++) {
        const start = ranges[i * 2], end = ranges[i * 2 + 1];
        let power = 0;
        for (let bin = start; bin < end; bin++) if (Number.isFinite(frequencies[bin])) power += 10 ** (frequencies[bin] / 10);
        const db = power ? 10 * Math.log10(power / Math.max(1, end - start)) : -Infinity;
        // Leave headroom for accents instead of lifting every quiet band. A
        // gentle treble tilt makes real high-frequency changes readable.
        const normalized = Math.max(0, Math.min(1, (db + 75 + 8 * i / 63) / 67));
        const target = normalized ** 1.5;
        const previous = this.levels[i];
        this.levels[i] += (target - previous) * (1 - Math.exp(-delta / (target > previous ? .075 : .16)));
        this.peaks[i] = Math.max(this.levels[i], this.peaks[i] - delta * .7);
      }
    }
    at(fraction, peaks = false) {
      const values = peaks ? this.peaks : this.levels;
      const position = Math.max(0, Math.min(1, fraction)) * (values.length - 1);
      const first = Math.floor(position), last = Math.min(values.length - 1, first + 1);
      return values[first] + (values[last] - values[first]) * (position - first);
    }
  }
  if (typeof module === 'object' && module.exports) module.exports = { MatrixEnvelope };
  else root.CVMatrixEnvelope = MatrixEnvelope;
})(typeof window !== 'undefined' ? window : globalThis);
