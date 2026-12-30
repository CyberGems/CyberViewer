'use strict';

const { spawn } = require('node:child_process');
const os = require('node:os');
const { BUCKETS } = require('./audio-waveform-cache');
const RATE = 8000;

// Only this fixed peak vector and at most one trailing PCM frame survive a
// pipe chunk. Even an inaccurate container duration cannot grow the vector.
class PeakAccumulator {
  constructor(duration, channels = 2) {
    this.duration = duration;
    this.channels = Math.max(1, channels);
    this.frameBytes = this.channels * 4;
    this.width = Math.max(1, duration * RATE / BUCKETS);
    this.peaks = new Float32Array(BUCKETS);
    this.samples = 0;
    this.tail = Buffer.alloc(0);
  }
  push(chunk) {
    const bytes = this.tail.length ? Buffer.concat([this.tail, chunk]) : chunk;
    const frameBytes = this.frameBytes;
    const end = bytes.length - bytes.length % frameBytes;
    for (let at = 0; at < end; at += frameBytes) {
      while (this.samples / this.width >= BUCKETS) {
        for (let i = 0; i < BUCKETS / 2; i++) this.peaks[i] = Math.max(this.peaks[i * 2], this.peaks[i * 2 + 1]);
        this.peaks.fill(0, BUCKETS / 2); this.width *= 2;
      }
      const bucket = Math.floor(this.samples++ / this.width);
      // Peaks keep the loudest channel so stereo content in anti-phase or
      // isolated to one side still draws the same shape as the audio heard.
      let peak = 0;
      for (let channel = 0; channel < this.channels; channel++) {
        const value = bytes.readFloatLE(at + channel * 4);
        if (Number.isFinite(value) && Math.abs(value) > peak) peak = Math.abs(value);
      }
      if (peak > this.peaks[bucket]) this.peaks[bucket] = peak;
    }
    this.tail = Buffer.from(bytes.subarray(end));
  }
  snapshot(complete = false) {
    const duration = complete ? this.samples / RATE : Math.max(this.duration, this.samples / RATE);
    const span = duration * RATE / BUCKETS;
    const peaks = Array(BUCKETS).fill(0), known = Array(BUCKETS).fill(0);
    for (let i = 0; i < BUCKETS; i++) {
      const end = Math.min(BUCKETS, Math.ceil((i + 1) * span / this.width));
      for (let j = Math.floor(i * span / this.width); j < end; j++) peaks[i] = Math.max(peaks[i], this.peaks[j]);
      known[i] = Number(complete || (i + 1) * span <= this.samples);
    }
    // Peaks stay in absolute amplitude so progressive playback segments and
    // background analysis share one scale; the renderer normalizes for height.
    for (let i = 0; i < BUCKETS; i++) peaks[i] = Math.round(Math.max(0, Math.min(1, peaks[i])) * 65535);
    return { kind: complete ? 'full' : 'progressive', duration, peaks,
      ...(complete ? {} : { known, skipped: Array(BUCKETS).fill(0) }) };
  }
}

function analyzeWaveform(file, duration, onProgress, signal, options = {}) {
  if (!Number.isFinite(duration) || duration <= 0) return Promise.reject(new Error('Invalid audio duration'));
  const binary = (options.binary || require('ffmpeg-static')).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(Object.assign(new Error('Analysis cancelled'), { name: 'AbortError' })); return; }
    const accumulator = new PeakAccumulator(duration);
    // Keep left and right separate instead of downmixing to mono: anti-phase
    // stereo would cancel and a right-only peak would halve.
    const child = (options.spawn || spawn)(binary, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1',
      '-protocol_whitelist', 'file,pipe', '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-threads', '1', '-ac', '2', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let lastProgress = 0, stderr = '', timer;
    const abort = () => child.kill();
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => child.kill(), options.idleTimeout || 15000); };
    signal?.addEventListener('abort', abort, { once: true });
    child.once('spawn', () => {
      try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) { /* platform policy */ }
    });
    child.stdout.on('data', chunk => {
      arm(); accumulator.push(chunk);
      if (Date.now() - lastProgress > 500) { lastProgress = Date.now(); onProgress(accumulator.snapshot()); }
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2048); });
    child.once('error', error => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(error); });
    child.once('close', code => {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (signal?.aborted) { reject(Object.assign(new Error('Analysis cancelled'), { name: 'AbortError' })); return; }
      if (!accumulator.samples) { reject(new Error(stderr || 'No audio samples decoded')); return; }
      // FFmpeg can exit successfully after an input I/O failure when it has
      // already produced a playable prefix. Do not stretch that prefix into a
      // supposedly complete waveform over the unreadable remainder.
      const inputFailed = /input\/output error|error during demuxing|error opening input|error reading|permission denied|no such file|i\/o error/i.test(stderr);
      const complete = code === 0 && !inputFailed;
      resolve({ snapshot: accumulator.snapshot(complete), complete });
    });
    arm();
  });
}

module.exports = { PeakAccumulator, analyzeWaveform };
