/* global OfflineAudioContext, AbortController */
'use strict';

// Full-track analysis streams PCM in a background process and retains only
// peak vectors. Playback-derived segments remain available during analysis.
window.CVAudioWaveform = (() => {
  const canvas = document.getElementById('audio-track-waveform');
  const ctx = canvas ? canvas.getContext('2d') : null;
  const BUCKETS = 1500;
  const MAX_CACHE = 8;
  const cache = new Map();
  let waveAbort = null;
  let fullReady = false;
  let segmentToken = 0;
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
  let activeEntry = null;
  let diskBinding = null;
  let restored = false;
  let cacheEpoch = 0;

  const entryData = entry => ({ kind: 'progressive', duration: entry.duration,
    peaks: Array.from(entry.peaks, value => Math.round(Math.min(1, value)*65535)),
    known: Array.from(entry.known), skipped: Array.from(entry.skipped), damage: [...entry.damage] });

  function mergeEntry(entry, saved) {
    if (!saved || !Number.isFinite(saved.duration) || saved.duration <= 0) return false;
    if (!entry.duration) entry.duration = saved.duration;
    for (const time of saved.damage || []) if (!entry.damage.some(value => Math.abs(time - value) < .001) && entry.damage.length < 4096) entry.damage.push(time);
    entry.damage.sort((a, b) => a - b);
    for (const time of entry.damage) entry.skipped[Math.min(BUCKETS - 1, Math.floor(time / entry.duration * BUCKETS))] = 1;
    if (saved.kind !== 'progressive') return false;
    const ratio = saved.duration/entry.duration;
    for (let i = 0; i < BUCKETS; i++) {
      const first = Math.floor(i*ratio), end = Math.min(BUCKETS, Math.ceil((i+1)*ratio));
      if (first >= BUCKETS) break;
      for (let bucket = first; bucket < end; bucket++) {
        entry.peaks[bucket] = Math.max(entry.peaks[bucket], saved.peaks[i]/65535);
        entry.known[bucket] |= saved.known[i];
        entry.skipped[bucket] |= saved.skipped[i];
      }
    }
    return true;
  }

  function rememberProgressive(binding, entry) {
    if (!binding?.record || binding.epoch !== cacheEpoch) return;
    progressive.delete(binding.record.id);
    progressive.set(binding.record.id, entry);
    while (progressive.size > MAX_CACHE) progressive.delete(progressive.keys().next().value);
  }

  function persist(binding, snapshot) {
    if (!binding || !window.electronAPI?.saveWaveformCache) return;
    binding.latest = snapshot;
    if (binding.saving) return;
    binding.saving = true;
    void (async () => {
      const record = await binding.promise;
      if (!record) return;
      while (binding.latest) {
        const latest = binding.latest; binding.latest = null;
        const accepted = await window.electronAPI.saveWaveformCache(record.id, latest, record.generation);
        if (accepted === null) return; // A manual clear invalidated this binding.
        if (!accepted) throw new Error('Waveform cache rejected snapshot');
      }
    })().catch(error => console.warn('Waveform cache save unavailable:', error.message))
      .finally(() => { binding.saving = false; });
  }

  function restore(track) {
    const binding = { promise: null, record: null, latest: null, saving: false, epoch: cacheEpoch };
    diskBinding = binding;
    const entry = activeEntry;
    binding.promise = Promise.resolve(window.electronAPI?.openWaveformCache?.(track.file.path))
      .catch(error => { console.warn('Waveform cache unavailable:', error.message); return null; })
      .then(record => {
        if (binding.epoch !== cacheEpoch) return null;
        binding.record = record;
        if (record && entry) {
          const memory = progressive.get(record.id);
          const fromMemory = mergeEntry(entry, memory && entryData(memory));
          const fromDisk = mergeEntry(entry, record.snapshot);
          rememberProgressive(binding, entry);
          if ((fromMemory || fromDisk) && diskBinding === binding && !fullReady) {
            restored = true;
            peaks = entry.peaks; known = entry.known; skipped = entry.skipped; referenceDuration = entry.duration;
            ready = true; shape = null;
            document.body.classList.add('waveform-ready'); build(); paint();
          }
        }
        return record;
      });
  }

  function progressiveEntry(track, duration = 0) {
    if (image !== track || !activeEntry) return null;
    if (!activeEntry.duration) activeEntry.duration = duration;
    rememberProgressive(diskBinding, activeEntry);
    return activeEntry;
  }

  // The streamer reports the layout duration as soon as it finds the MPEG
  // header, long before setProgress carries one through playback. Recording
  // it seeds the progressive entry and the disk cache, so a restored snapshot
  // can carry a duration into the whole-track decode.
  function setDuration(track, duration) {
    if (image !== track || !Number.isFinite(duration) || duration <= 0) return;
    if (activeEntry && !activeEntry.duration) {
      activeEntry.duration = duration;
      rememberProgressive(diskBinding, activeEntry);
    }
    maybeLoad(duration);
  }

  function markSkipped(track, time, duration) {
    if (image !== track || !track.mp3Windowed || !Number.isFinite(time) || time < 0 || !Number.isFinite(duration) || duration <= 0) return;
    const entry = progressiveEntry(track, duration);
    const bucket = Math.min(BUCKETS - 1, Math.floor(time/entry.duration*BUCKETS));
    if (entry.damage.some(value => Math.abs(value - time) < .001) || entry.damage.length >= 4096) return;
    entry.damage.push(time); entry.damage.sort((a, b) => a - b);
    entry.skipped[bucket] = 1;
    if (!fullReady) { peaks = entry.peaks; known = entry.known; }
    skipped = entry.skipped; referenceDuration = entry.duration;
    ready = true;
    document.body.classList.add('waveform-ready');
    shape = null; build(); paint();
    persist(diskBinding, entryData(entry));
  }

  function prioritizeSeek(track) {
    if (image !== track) return;
    segmentToken++;
    segmentQueue = [];
    if (segmentTimer) {
      if (segmentIdle) window.cancelIdleCallback(segmentTimer); else clearTimeout(segmentTimer);
      segmentTimer = null;
    }
  }
  function offerSegment(track, bytes, start, end, duration) {
    if (image !== track || !track.mp3Windowed || !Number.isFinite(duration) || duration <= 0 || end <= start) return;
    // Keep playback-derived peaks available if the whole-file decoder fails.
    if (fullReady) return;
    const entry = progressiveEntry(track, duration);
    // Only bytes already read by playback enter this bounded, low-priority queue.
    if (segmentQueue.length >= 48) segmentQueue.shift();
    segmentQueue.push({ bytes: bytes.slice(), start, end, duration: entry.duration, entry, token: segmentToken });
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
      if (!job || job.token !== segmentToken) { scheduleSegment(); return; }
      decodingSegment = true;
      try {
        const offline = new OfflineAudioContext(1, 1, 8000);
        const decoded = await offline.decodeAudioData(job.bytes.buffer);
        if (job.token !== segmentToken) return;
        // Use the loudest channel so a right-only peak or anti-phase stereo is
        // not lost; the background analysis keeps the same maximum.
        const channelCount = Math.max(1, decoded.numberOfChannels || 1);
        const channels = Array.from({ length: channelCount }, (_, channel) => decoded.getChannelData(channel));
        const from = Math.max(0, Math.floor(job.start/job.duration*BUCKETS));
        const to = Math.min(BUCKETS, Math.ceil(job.end/job.duration*BUCKETS));
        for (let bucket = from; bucket < to; bucket++) {
          const a = Math.max(0, Math.floor((bucket*job.duration/BUCKETS-job.start)/(job.end-job.start)*decoded.length));
          const b = Math.min(decoded.length, Math.ceil(((bucket+1)*job.duration/BUCKETS-job.start)/(job.end-job.start)*decoded.length));
          let peak = 0;
          for (const pcm of channels) {
            for (let sample = a; sample < b; sample++) peak = Math.max(peak, Math.abs(pcm[sample]));
          }
          job.entry.peaks[bucket] = Math.max(job.entry.peaks[bucket], peak);
          job.entry.known[bucket] = 1;
        }
        peaks = job.entry.peaks; known = job.entry.known; skipped = job.entry.skipped; referenceDuration = job.entry.duration;
        ready = true; segmentCount++; segmentBytes += job.bytes.length;
        document.body.classList.add('waveform-ready');
        shape = null; build(); paint();
        persist(diskBinding, entryData(job.entry));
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

  async function decode(target, signal, duration, onProgress) {
    const requestId = `${token}:${cacheEpoch}`;
    const unsubscribe = window.electronAPI.onWaveformProgress(event => {
      if (event.requestId === requestId && !signal.aborted) onProgress(event.snapshot);
    });
    const abort = () => window.electronAPI.cancelWaveformAnalysis(requestId);
    signal.addEventListener('abort', abort, { once: true });
    try {
      const result = await window.electronAPI.analyzeWaveform(target.path, duration, requestId);
      if (!signal.aborted && result?.snapshot && !result.complete) onProgress(result.snapshot);
      return result;
    }
    finally { unsubscribe(); signal.removeEventListener('abort', abort); }
  }

  function measure() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return `${w}x${h}`;
  }

  // The accent ink, not the vivid accent: on the light theme's pale transport
  // the neon tone all but disappears. In the dark themes both are the same.
  function accentRgb() {
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue('--cyber-accent-ink').trim();
    const hex = ink.match(/^#([0-9a-fA-F]{6})$/);
    if (hex) {
      const n = parseInt(hex[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    return (css.getPropertyValue('--cyber-accent-rgb').match(/[\d.]+/g) || [0, 212, 255]).map(Number);
  }
  function accentInk() {
    const [r, g, b] = accentRgb();
    return `rgb(${r}, ${g}, ${b})`;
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
    // Peaks store absolute amplitude; scale for display against the loudest
    // known bucket so full and progressive shapes share one readable height.
    let maxPeak = 0;
    for (let i = 0; i < BUCKETS; i++) if (!known || known[i]) maxPeak = Math.max(maxPeak, peaks[i]);
    const gain = maxPeak > 0 ? 1 / maxPeak : 0;
    // Half a pixel of floor keeps silent gaps readable as a thin line.
    const ratio = known && referenceDuration && displayDuration ? displayDuration/referenceDuration : 1;
    const at = x => Math.min(1, peaks[Math.min(BUCKETS - 1, Math.floor(x / w * BUCKETS * ratio))] * gain) * amplitude;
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
    if (activeEntry?.damage.length) {
      const damage = document.createElement('canvas');
      damage.width = w; damage.height = h;
      const dctx = damage.getContext('2d');
      const pixel = w/Math.max(1, canvas.getBoundingClientRect().width);
      const color = getComputedStyle(document.documentElement).getPropertyValue('--cyber-danger-ink').trim();
      // Exact decoder boundaries use the same clock as the playhead. The
      // minimum visible width does not invent a duration for the lost bytes.
      for (const time of activeEntry.damage) {
        const x = time / (displayDuration || referenceDuration || 1) * w;
        if (x >= w) break;
        const width = 4 * pixel;
        const left = Math.min(x, Math.max(0, w - width));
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
    ctx.fillStyle = accentInk();
    ctx.fillRect(Math.min(w - width, Math.max(0, at - width / 2)), 0, width, h);
  }

  function reset() {
    if (segmentTimer) {
      if (segmentIdle) window.cancelIdleCallback(segmentTimer); else clearTimeout(segmentTimer);
    }
    segmentTimer = null; segmentQueue = []; known = null; skipped = null; damageShape = null;
    segmentCount = 0; segmentBytes = 0; displayDuration = 0; referenceDuration = 0;
    fullReady = false; segmentToken++;
    waveAbort?.abort(); waveAbort = null;
    activeEntry = null; diskBinding = null; restored = false;
    peaks = null; shape = null; shapeKey = ''; ready = false; progress = 0; started = false;
    document.body.classList.remove('waveform-ready');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  async function load(target, duration) {
    const current = token;
    const binding = diskBinding;
    started = true;
    const controller = new AbortController();
    waveAbort = controller;
    const record = await binding?.promise;
    if (current !== token || file !== target) return;
    const key = record?.id || keyOf(target);
    let result = cache.get(key);
    if (!result && record?.snapshot?.kind === 'full') {
      result = Float32Array.from(record.snapshot.peaks, value => value/65535);
      remember(key, result);
      restored = true;
    }
    if (!result) {
      try {
        if (/\.mp3$/i.test(target.name)) await new Promise(resolve => setTimeout(resolve, 1200));
        if (current !== token || file !== target) return;
        const analysis = await decode(target, controller.signal, duration, snapshot => {
          if (current !== token || file !== target || fullReady) return;
          if (activeEntry) {
            mergeEntry(activeEntry, snapshot);
            peaks = activeEntry.peaks; known = activeEntry.known;
            skipped = activeEntry.skipped; referenceDuration = activeEntry.duration;
            persist(binding, entryData(activeEntry));
          } else {
            peaks = Float32Array.from(snapshot.peaks, value => value / 65535);
            known = Uint8Array.from(snapshot.known); referenceDuration = snapshot.duration;
            persist(binding, snapshot);
          }
          ready = true; shape = null;
          document.body.classList.add('waveform-ready'); build(); paint();
        });
        if (!analysis?.complete) return;
        result = Float32Array.from(analysis.snapshot.peaks, value => value / 65535);
        duration = analysis.snapshot.duration;
      } catch (error) {
        // A missing waveform must never break playback: the plain range stays.
        console.warn('Audio waveform unavailable:', error.message);
        return;
      }
      if (current !== token || file !== target) return;
      if (result) {
        remember(key, result);
        persist(binding, {kind:'full',duration,peaks:Array.from(result, value => Math.round(value*65535))});
      }
    }
    if (!result) return;
    peaks = result; known = null; fullReady = true;
    if (activeEntry) skipped = activeEntry.skipped;
    prioritizeSeek(image);
    shape = null;
    ready = true;
    document.body.classList.add('waveform-ready');
    build();
    paint();
  }

  // Start exactly one full decode per attachment, once a usable duration is
  // known. A seek only invalidates segment jobs, never this whole-track job.
  function maybeLoad(duration) {
    if (started || !file || !Number.isFinite(duration) || duration <= 0) return;
    void load(file, duration);
  }

  function setProgress(current, duration) {
    maybeLoad(duration);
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
    if (file?.path) {
      if (/\.mp3$/i.test(file.name)) activeEntry = { peaks: new Float32Array(BUCKETS), known: new Uint8Array(BUCKETS), skipped: new Uint8Array(BUCKETS), duration: 0, damage: [] };
      restore(next);
    }
  }

  function initialize() {
    if (!canvas) return;
    window.electronAPI?.onWaveformCacheCleared?.(() => {
      const track = image;
      cacheEpoch++; cache.clear(); progressive.clear(); token++; reset();
      image = track;
      file = track?.file && window.CVFormats.isAudio(track) ? track.file : null;
      // Clearing cache must not seek, reload media or trigger a full-file scan.
      started = true;
      if (file?.path && track.mp3Windowed) {
        activeEntry = { peaks: new Float32Array(BUCKETS), known: new Uint8Array(BUCKETS), skipped: new Uint8Array(BUCKETS), duration: 0, damage: [] };
        restore(track);
      }
    });
    // Theme switches change the accent; window size changes the pixel width.
    new ResizeObserver(() => { if (!ready) return; shape = null; build(); paint(); }).observe(canvas);
    new MutationObserver(() => { if (!ready) return; shape = null; build(); paint(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] });
  }

  function damageAt(time, tolerance = 0) {
    const duration = displayDuration || referenceDuration;
    if (!duration) return null;
    const pixels = Math.max(1, canvas?.getBoundingClientRect().width || 1);
    const at = time / duration * pixels, padding = tolerance / duration * pixels;
    return activeEntry?.damage.find(value => {
      const left = Math.min(value / duration * pixels, Math.max(0, pixels - 4));
      return at >= left - padding && at <= left + 4 + padding;
    }) ?? null;
  }

  return { damageAt, initialize, attach, setProgress, setDuration, offerSegment, markSkipped, prioritizeSeek, diagnostics: () => ({damage:[...(activeEntry?.damage || [])],full:fullReady,segments:segmentCount,bytes:segmentBytes,queued:segmentQueue.length,known:known?known.reduce((a,b)=>a+b,0):0,skipped:skipped?skipped.reduce((a,b)=>a+b,0):0,restored}) };
})();
