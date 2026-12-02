/* global OfflineAudioContext */
'use strict';

// Waveform for the audio seek bar. Windowed MP3 uses bytes already read by
// playback; the other formats retain the bounded full-file decode fallback.
// Both paths keep only small peak arrays after analysis.
//
// Decoding waits until the duration is known, and long tracks are skipped on
// purpose: decoding an hour of audio still allocates a large buffer, and a
// missing waveform is better than a stalled UI. The plain range stays usable
// either way.
window.CVAudioWaveform = (() => {
  const canvas = document.getElementById('audio-track-waveform');
  const ctx = canvas ? canvas.getContext('2d') : null;
  // Peak resolution kept per track. Well above the bar's pixel width, so
  // resizing the window never re-decodes the file.
  const BUCKETS = 1500;
  // Peak memory of a full decode is the Float32 PCM at 8 kHz, about 110 MB per
  // hour, and it is released as soon as the 6 KB peak array exists. Above this
  // cap the file is skipped: a three-hour audiobook would stall for a shape a
  // few hundred pixels wide, and the plain bar stays perfectly usable.
  //
  // FLAC, Ogg/Opus and MP4 still need container headers for a full decode.
  // MP3 segment analysis below never fetches data or waits in the media pump.
  const MAX_DECODE_BYTES = 160 * 1024 * 1024;
  const MAX_CACHE = 8;
  const cache = new Map();
  let peaks = null;
  let file = null;
  let image = null;
  let token = 0;
  let started = false;
  let progress = 0;
  let shape = null;
  let damageShape = null;
  let shapeKey = '';
  let ready = false;
  let known = null;
  let skipped = null;
  let segmentQueue = [];
  let decodingSegment = false;
  let segmentTimer = null;
  let segmentIdle = false;
  let segmentCount = 0;
  let segmentBytes = 0;
  let displayDuration = 0;
  let referenceDuration = 0;
  const progressive = new Map();

  function progressiveEntry(track, duration = 0) {
    // A path opened from the command line initially has size 0. Resolving its
    // size later must not split the waveform and its damage into two entries.
    const key = `${track.file.path}|${track.file.lastModified || 0}`;
    const size = track.file.size || 0;
    let entry = progressive.get(key);
    if (entry && size && entry.size && size !== entry.size) {
      progressive.delete(key); entry = null;
    }
    if (!entry) {
      if (!duration) return null;
      entry = { peaks: new Float32Array(BUCKETS), known: new Uint8Array(BUCKETS), skipped: new Uint8Array(BUCKETS), duration, size };
      progressive.set(key, entry);
      while (progressive.size > MAX_CACHE) progressive.delete(progressive.keys().next().value);
    }
    if (size) entry.size = size;
    return entry;
  }

  function markSkipped(track, time, duration) {
    if (image !== track || !track.mp3Windowed || !Number.isFinite(time) || time < 0 || !Number.isFinite(duration) || duration <= 0) return;
    const entry = progressiveEntry(track, duration);
    const bucket = Math.min(BUCKETS - 1, Math.floor(time/entry.duration*BUCKETS));
    if (entry.skipped[bucket]) return;
    entry.skipped[bucket] = 1;
    peaks = entry.peaks; known = entry.known; skipped = entry.skipped; referenceDuration = entry.duration;
    ready = true;
    document.body.classList.add('waveform-ready');
    shape = null; build(); paint();
  }

  function prioritizeSeek(track) {
    if (image !== track) return;
    token++;
    segmentQueue = [];
    if (segmentTimer) {
      if (segmentIdle) window.cancelIdleCallback(segmentTimer); else clearTimeout(segmentTimer);
      segmentTimer = null;
    }
  }
  function offerSegment(track, bytes, start, end, duration) {
    if (image !== track || !track.mp3Windowed || !Number.isFinite(duration) || duration <= 0 || end <= start) return;
    const entry = progressiveEntry(track, duration);
    // Only bytes already read by playback enter this bounded, low-priority queue.
    if (segmentQueue.length >= 48) segmentQueue.shift();
    segmentQueue.push({ bytes: bytes.slice(), start, end, duration: entry.duration, entry, token });
    scheduleSegment();
  }
  function scheduleSegment() {
    if (decodingSegment || segmentTimer || !segmentQueue.length) return;
    if (!image?.loaded || window.CVVideo?.element.seeking) {
      segmentIdle = false;
      segmentTimer = setTimeout(() => { segmentTimer = null; scheduleSegment(); }, 150);
      return;
    }
    const run = async () => {
      segmentTimer = null;
      if (!image?.loaded || window.CVVideo?.element.seeking) { scheduleSegment(); return; }
      const job = segmentQueue.shift();
      if (!job || job.token !== token) { scheduleSegment(); return; }
      decodingSegment = true;
      try {
        const offline = new OfflineAudioContext(1, 1, 8000);
        const decoded = await offline.decodeAudioData(job.bytes.buffer);
        if (job.token !== token) return;
        const pcm = decoded.getChannelData(0);
        const from = Math.max(0, Math.floor(job.start/job.duration*BUCKETS));
        const to = Math.min(BUCKETS, Math.ceil(job.end/job.duration*BUCKETS));
        for (let bucket = from; bucket < to; bucket++) {
          const a = Math.max(0, Math.floor((bucket*job.duration/BUCKETS-job.start)/(job.end-job.start)*pcm.length));
          const b = Math.min(pcm.length, Math.ceil(((bucket+1)*job.duration/BUCKETS-job.start)/(job.end-job.start)*pcm.length));
          let peak = 0;
          for (let sample = a; sample < b; sample++) peak = Math.max(peak, Math.abs(pcm[sample]));
          job.entry.peaks[bucket] = Math.max(job.entry.peaks[bucket], peak);
          job.entry.known[bucket] = 1;
        }
        peaks = job.entry.peaks; known = job.entry.known; skipped = job.entry.skipped; referenceDuration = job.entry.duration;
        ready = true; segmentCount++; segmentBytes += job.bytes.length;
        document.body.classList.add('waveform-ready');
        shape = null; build(); paint();
      } catch (_) {
        // A partial MPEG frame may not decode independently. Leave that region
        // unknown; waveform analysis must never fail or retry media playback.
      } finally { decodingSegment = false; scheduleSegment(); }
    };
    segmentIdle = !!window.requestIdleCallback;
    segmentTimer = window.requestIdleCallback ? window.requestIdleCallback(run, { timeout: 1500 }) : setTimeout(run, 100);
  }

  const keyOf = value => `${value.path}|${value.size}|${value.lastModified || 0}`;

  function remember(key, value) {
    cache.set(key, value);
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  }

  // Reduce a decoded buffer to BUCKETS peak values. Peak (not RMS) matches what
  // audio editors draw: the transients that define the shape of a track.
  function reduce(samples, channels) {
    const buckets = new Float32Array(BUCKETS);
    const per = samples / BUCKETS;
    let max = 0;
    for (let i = 0; i < BUCKETS; i++) {
      const start = Math.floor(i * per);
      const end = Math.min(samples, Math.max(start + 1, Math.floor((i + 1) * per)));
      let peak = 0;
      for (let j = start; j < end; j++) {
        const value = Math.abs(channels[j]);
        if (value > peak) peak = value;
      }
      buckets[i] = peak;
      if (peak > max) max = peak;
    }
    // Normalize so a quiet master still fills the bar.
    if (max > 0) for (let i = 0; i < BUCKETS; i++) buckets[i] /= max;
    return buckets;
  }

  async function decode(target) {
    const url = window.CVMedia.mediaUrl(target.path);
    if (!url) return null;
    const response = await fetch(url);
    if (!response.ok) throw new Error('waveform fetch failed: ' + response.status);
    // 8 kHz is the lowest practical rate for a few hundred pixel columns and it
    // resamples on decode, so the buffer stays small even for long tracks.
    const offline = new OfflineAudioContext(1, 1, 8000);
    const buffer = await offline.decodeAudioData(await response.arrayBuffer());
    return reduce(buffer.length, buffer.getChannelData(0));
  }

  function measure() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return `${w}x${h}`;
  }

  function accentRgb() {
    const css = getComputedStyle(document.documentElement);
    return (css.getPropertyValue('--cyber-accent-rgb').match(/[\d.]+/g) || [0, 212, 255]).map(Number);
  }

  // Build one offscreen silhouette; each progress update then costs a couple of
  // clipped blits instead of redrawing a thousand columns.
  function build() {
    if (!peaks) return;
    const key = measure() + '|' + (document.documentElement.dataset.theme || '') + '|' + displayDuration;
    if (shape && shapeKey === key) return;
    const w = canvas.width, h = canvas.height, mid = h / 2;
    const amplitude = h * .46;
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const octx = off.getContext('2d');
    const [r, g, b] = accentRgb();
    // Half a pixel of floor keeps silent gaps readable as a thin line.
    const ratio = known && referenceDuration && displayDuration ? displayDuration/referenceDuration : 1;
    const at = x => peaks[Math.min(BUCKETS - 1, Math.floor(x / w * BUCKETS * ratio))] * amplitude;
    octx.beginPath();
    octx.moveTo(.5, mid - Math.max(.5, at(0)));
    for (let x = 1; x < w; x++) octx.lineTo(x + .5, mid - Math.max(.5, at(x)));
    for (let x = w - 1; x >= 0; x--) octx.lineTo(x + .5, mid + Math.max(.5, at(x)));
    octx.closePath();
    octx.fillStyle = `rgba(${r}, ${g}, ${b}, 1)`;
    octx.fill();
    if (known) {
      for (let i = 0; i < BUCKETS;) {
        if (known[i]) { i++; continue; }
        const first = i;
        while (i < BUCKETS && !known[i]) i++;
        octx.clearRect(first/BUCKETS/ratio*w, 0, (i-first)/BUCKETS/ratio*w, h);
      }
    }
    shape = off;
    damageShape = null;
    if (skipped?.some(value => value)) {
      const damage = document.createElement('canvas');
      damage.width = w; damage.height = h;
      const dctx = damage.getContext('2d');
      const pixel = w/Math.max(1, canvas.getBoundingClientRect().width);
      const color = getComputedStyle(document.documentElement).getPropertyValue('--cyber-danger-ink').trim();
      // Missing MPEG bytes have no duration on the recovered timeline. Show
      // their boundaries, with a minimum visible width rather than invented PCM.
      for (let i = 0; i < BUCKETS;) {
        if (!skipped[i]) { i++; continue; }
        const first = i;
        while (i < BUCKETS && skipped[i]) i++;
        const x = first/BUCKETS/ratio*w;
        if (x >= w) break;
        const width = Math.max(4*pixel, (i-first)/BUCKETS/ratio*w);
        const left = Math.min(x, Math.max(0, w-width));
        dctx.save();
        dctx.beginPath(); dctx.rect(left, 0, width, h); dctx.clip();
        dctx.fillStyle = color; dctx.globalAlpha = .2; dctx.fillRect(left, 0, width, h);
        dctx.globalAlpha = .9; dctx.strokeStyle = color; dctx.lineWidth = pixel;
        dctx.beginPath();
        for (let at = left-h; at < left+width; at += 5*pixel) {
          dctx.moveTo(at, h); dctx.lineTo(at+h, 0);
        }
        dctx.stroke();
        dctx.fillRect(left, 0, pixel, h);
        dctx.fillRect(left+width-pixel, 0, pixel, h);
        dctx.restore();
      }
      damageShape = damage;
    }
    shapeKey = key;
  }

  function paint() {
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!shape) return;
    // The unplayed part stays dim so the shape reads as structure, not as
    // progress; the played part is a clipped copy of the same silhouette.
    ctx.globalAlpha = .3;
    ctx.drawImage(shape, 0, 0);
    ctx.globalAlpha = 1;
    const at = Math.round(w * Math.min(1, Math.max(0, progress)));
    if (at > 0) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, at, h); ctx.clip();
      ctx.drawImage(shape, 0, 0);
      ctx.restore();
    }
    // Damage remains legible before and after the playhead, including gray themes.
    if (damageShape) ctx.drawImage(damageShape, 0, 0);
    // A thin playhead replaces the hidden native thumb at the exact position.
    const width = Math.max(1, Math.round(w / Math.max(1, canvas.getBoundingClientRect().width)));
    ctx.fillStyle = '#f5fbff';
    ctx.fillRect(Math.min(w - width, Math.max(0, at - width / 2)), 0, width, h);
  }

  function reset() {
    if (segmentTimer) {
      if (segmentIdle) window.cancelIdleCallback(segmentTimer); else clearTimeout(segmentTimer);
    }
    segmentTimer = null; segmentQueue = []; known = null; skipped = null; damageShape = null;
    segmentCount = 0; segmentBytes = 0; displayDuration = 0; referenceDuration = 0;
    peaks = null; shape = null; shapeKey = ''; ready = false; progress = 0; started = false;
    document.body.classList.remove('waveform-ready');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  async function load(target) {
    const current = ++token;
    started = true;
    if (target.size > MAX_DECODE_BYTES) return;
    const key = keyOf(target);
    let result = cache.get(key);
    if (!result) {
      try {
        result = await decode(target);
      } catch (error) {
        // A missing waveform must never break playback: the plain range stays.
        console.warn('Audio waveform unavailable:', error.message);
        return;
      }
      if (current !== token || file !== target) return;
      if (result) remember(key, result);
    }
    if (!result) return;
    peaks = result;
    ready = true;
    document.body.classList.add('waveform-ready');
    build();
    paint();
  }

  // The player calls this on every timeline sync, so decoding starts as soon as
  // the duration is known and never blocks the attach.
  function setProgress(current, duration) {
    if (!started && file && !image?.mp3Streaming && !image?.mp3Windowed && duration > 0) void load(file);
    if (!ready) return;
    if (displayDuration !== duration) { displayDuration = duration; shape = null; build(); }
    const next = duration > 0 ? current / duration : 0;
    if (Math.abs(next - progress) < .0005) return;
    progress = next;
    paint();
  }

  function attach(next) {
    reset();
    token++;
    image = next;
    file = next?.file && window.CVFormats.isAudio(next) ? next.file : null;
    if (!file) started = true;
    const entry = file && progressiveEntry(next);
    if (entry) {
      peaks = entry.peaks; known = entry.known; skipped = entry.skipped; referenceDuration = entry.duration; ready = true;
      document.body.classList.add('waveform-ready'); build(); paint();
    }
  }

  function initialize() {
    if (!canvas) return;
    // Theme switches change the accent; window size changes the pixel width.
    new ResizeObserver(() => { if (!ready) return; shape = null; build(); paint(); }).observe(canvas);
    new MutationObserver(() => { if (!ready) return; shape = null; build(); paint(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] });
  }

  return { initialize, attach, setProgress, offerSegment, markSkipped, prioritizeSeek, diagnostics: () => ({segments:segmentCount,bytes:segmentBytes,queued:segmentQueue.length,known:known?known.reduce((a,b)=>a+b,0):0,skipped:skipped?skipped.reduce((a,b)=>a+b,0):0}) };
})();
