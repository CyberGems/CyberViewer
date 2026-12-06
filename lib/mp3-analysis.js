'use strict';

const { spawn } = require('node:child_process');
const os = require('node:os');

function resolveFfmpegBinary(options = {}) {
  return (options.binary || require('ffmpeg-static')).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

function analyzeTrackGain(filePath, signal, options = {}) {
  const binary = resolveFfmpegBinary(options);
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, aborted: true });
      return;
    }
    const child = (options.spawn || spawn)(binary, [
      '-nostdin', '-hide_banner', '-loglevel', 'info', '-threads', '1',
      '-protocol_whitelist', 'file,pipe', '-i', filePath,
      '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-af', 'replaygain', '-f', 'null', '-'
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });

    let stderr = '';
    let settled = false;

    const onAbort = () => {
      try { child.kill(); } catch (_) { /* ignore */ }
      finish({ ok: false, aborted: true });
    };

    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) { /* ignore */ }
      finish({ ok: false, error: 'Analysis timed out' });
    }, options.timeoutMs || 60000);

    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    }

    signal?.addEventListener('abort', onAbort, { once: true });

    child.once('spawn', () => {
      try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) { /* platform policy */ }
    });
    child.stderr.on('data', chunk => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 16384) stderr = stderr.slice(-16384);
    });
    child.once('error', error => finish({ ok: false, error: error.message }));
    child.once('close', () => {
      if (signal?.aborted) {
        finish({ ok: false, aborted: true });
        return;
      }
      const match = /track_gain\s*=\s*([+-]?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);
      if (!match) {
        finish({ ok: false, error: 'Track gain not found in audio stream' });
        return;
      }
      const value = Number(match[1]);
      if (!Number.isFinite(value)) {
        finish({ ok: false, error: 'Invalid track gain value' });
        return;
      }
      const formatted = `${value >= 0 ? '+' : ''}${value.toFixed(2)} dB`;
      finish({ ok: true, trackGain: formatted });
    });
  });
}

/**
 * Estimate tempo (60..200 BPM) from mono PCM samples using onset energy
 * autocorrelation weighted toward common musical tempos (~120 BPM).
 */
function estimateBpmFromPcm(samples, sampleRate = 8000) {
  if (!samples || samples.length < sampleRate * 2 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }

  const frameSize = 256;
  const hopSize = 128;
  const frameCount = Math.floor((samples.length - frameSize) / hopSize) + 1;
  if (frameCount < 32) return null;

  const energies = new Float64Array(frameCount);
  let totalEnergy = 0;
  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    let sum = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = samples[start + i];
      sum += s * s;
    }
    const rms = Math.sqrt(sum / frameSize);
    energies[f] = rms;
    totalEnergy += rms;
  }
  if (totalEnergy / frameCount < 1e-5) return null;

  const onset = new Float64Array(frameCount);
  let onsetMean = 0;
  for (let f = 1; f < frameCount; f++) {
    const diff = Math.log1p(100 * energies[f]) - Math.log1p(100 * energies[f - 1]);
    const val = diff > 0 ? diff : 0;
    onset[f] = val;
    onsetMean += val;
  }
  onsetMean /= frameCount;

  let variance = 0;
  for (let f = 0; f < frameCount; f++) {
    onset[f] -= onsetMean;
    variance += onset[f] * onset[f];
  }
  if (variance <= 1e-9) return null;

  const onsetRate = sampleRate / hopSize;
  const minBpm = 60;
  const maxBpm = 200;
  const minLag = Math.max(1, Math.floor((60 / maxBpm) * onsetRate));
  const maxLag = Math.min(frameCount - 2, Math.ceil((60 / minBpm) * onsetRate));
  if (maxLag <= minLag) return null;

  const corr = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = frameCount - lag;
    for (let i = 0; i < limit; i++) {
      sum += onset[i] * onset[i + lag];
    }
    corr[lag] = sum / limit;
  }

  let bestBpm = null;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * onsetRate) / lag;
    if (bpm < minBpm || bpm > maxBpm) continue;
    // Slight harmonic reinforcement at 2x lag and perceptual Gaussian prior around 120 BPM
    const doubleLag = lag * 2;
    const harmonic = doubleLag <= maxLag ? Math.max(0, corr[doubleLag]) * 0.35 : 0;
    const logDist = Math.log2(bpm / 120);
    const prior = Math.exp(-0.5 * (logDist / 0.55) * (logDist / 0.55));
    const score = (corr[lag] + harmonic) * prior;
    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }

  return bestBpm ? Math.round(bestBpm) : null;
}

function analyzeBpm(filePath, signal, options = {}) {
  const binary = resolveFfmpegBinary(options);
  const sampleRate = 8000;
  const maxSeconds = 90;
  const maxSamples = sampleRate * maxSeconds;

  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, aborted: true });
      return;
    }
    const child = (options.spawn || spawn)(binary, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1',
      '-protocol_whitelist', 'file,pipe', '-i', filePath,
      '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-t', String(maxSeconds), '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1'
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

    const chunks = [];
    let totalBytes = 0;
    const maxBytes = maxSamples * 4;
    let stderr = '';
    let settled = false;

    const onAbort = () => {
      try { child.kill(); } catch (_) { /* ignore */ }
      finish({ ok: false, aborted: true });
    };

    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) { /* ignore */ }
      finish({ ok: false, error: 'BPM analysis timed out' });
    }, options.timeoutMs || 60000);

    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    }

    signal?.addEventListener('abort', onAbort, { once: true });

    child.once('spawn', () => {
      try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) { /* platform policy */ }
    });
    child.stdout.on('data', chunk => {
      if (totalBytes >= maxBytes) return;
      const take = Math.min(chunk.length, maxBytes - totalBytes);
      chunks.push(take === chunk.length ? chunk : chunk.subarray(0, take));
      totalBytes += take;
    });
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk.toString('utf8')).slice(-2048);
    });
    child.once('error', error => finish({ ok: false, error: error.message }));
    child.once('close', () => {
      if (signal?.aborted) {
        finish({ ok: false, aborted: true });
        return;
      }
      const raw = Buffer.concat(chunks);
      const sampleCount = Math.floor(raw.length / 4);
      if (sampleCount < sampleRate * 2) {
        finish({ ok: false, error: stderr || 'Audio too short for BPM detection' });
        return;
      }
      const samples = new Float32Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) {
        samples[i] = raw.readFloatLE(i * 4);
      }
      const bpm = estimateBpmFromPcm(samples, sampleRate);
      if (!bpm) {
        finish({ ok: false, error: 'Could not detect BPM' });
        return;
      }
      finish({ ok: true, bpm: String(bpm) });
    });
  });
}

module.exports = {
  analyzeTrackGain,
  analyzeBpm,
  estimateBpmFromPcm
};
