/* global OfflineAudioContext, AbortController */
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
  // MP3s play through the sliding-window streamer, which only feeds the bytes
  // playback has read. A background full decode of ordinary MP3s (up to this
  // cap) builds the whole waveform right away; larger files stay progressive,
  // where the PCM of a full decode would compete with playback for memory.
  const MP3_FULL_DECODE_BYTES = 50 * 1024 * 1024;
  const MAX_CACHE = 8;
  const cache = new Map();
  let waveAbort = null;
  let waveDecodePending = false;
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
    known: Array.from(entry.known), skipped: Array.from(entry.skipped) });

  function mergeEntry(entry, saved) {
    if (!saved || saved.kind !== 'progressive' || !Number.isFinite(saved.duration) || saved.duration <= 0) return false;
    if (!entry.duration) entry.duration = saved.duration;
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
          if ((fromMemory || fromDisk) && diskBinding === binding) {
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
    persist(diskBinding, entryData(entry));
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
    // A background whole-file decode is building (or already built) the shape;
    // the progressive queue would only waste idle decodes behind playback.
    if (MP3_FULL_DECODE_BYTES >= track.file?.size) return;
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

  async function decode(target, fromCache) {
    const url = window.CVMedia.mediaUrl(target.path);
    if (!url) return null;
    // The cached whole-file decode must never re-enter the 2-slot media read
    // pool: a full-range read there would supersede the live playback window
    // (readMediaRange drops any job sharing its key). The plain protocol
    // handler streams the file straight from disk, off the pool entirely.
    const response = await fetch(fromCache ? url : url + '&incremental=1&waveform=full', { signal: waveAbort?.signal });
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
    waveDecodePending = false;
    activeEntry = null; diskBinding = null; restored = false;
    peaks = null; shape = null; shapeKey = ''; ready = false; progress = 0; started = false;
    document.body.classList.remove('waveform-ready');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  async function load(target, duration) {
    const current = ++token;
    const binding = diskBinding;
    started = true;
    if (target.size > MAX_DECODE_BYTES) return;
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
        result = await decode(target, true);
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
    peaks = result;
    ready = true;
    document.body.classList.add('waveform-ready');
    build();
    paint();
  }

  // The player calls this on every timeline sync, so decoding starts as soon as
  // the duration is known and never blocks the attach. Windowed MP3s skip it:
  // their whole-track shape comes from the background decode kicked off by
  // attach(), or from the progressive path for big files.
  function setProgress(current, duration) {
    if (!started && file && !image?.mp3Windowed && duration > 0) void load(file, duration);
    // Windowed MP3s may learn the duration only through playback. Hand it to
    // the background decode, but never re-decode one that already succeeded
    // (ready is true then; the pending flag covers the in-flight decode).
    if (image?.mp3Windowed && !ready && !waveDecodePending && duration > 0) {
      waveDecodePending = true;
      void backgroundFullDecode(file, duration, true);
    }
    if (!ready) return;
    if (displayDuration !== duration) { displayDuration = duration; shape = null; build(); }
    const next = duration > 0 ? current / duration : 0;
    if (Math.abs(next - progress) < .0005) return;
    progress = next;
    paint();
  }

  function attach(next) {
    reset();
    const current = ++token;
    waveAbort?.abort();
    waveAbort = null;
    image = next;
    file = next?.file && window.CVFormats.isAudio(next) ? next.file : null;
    if (!file) started = true;
    if (file?.path) {
      if (/\.mp3$/i.test(file.name)) activeEntry = { peaks: new Float32Array(BUCKETS), known: new Uint8Array(BUCKETS), skipped: new Uint8Array(BUCKETS), duration: 0 };
      restore(next);
      // Windowed MP3s under the cap decode the whole track in the background
      // so the waveform appears complete at once. mp3Windowed is set by the
      // streamer when it opens the media element, after attach(), so watch
      // for it instead of reading it once; the cache probe may also carry a
      // duration, and one that only arrives through playback is picked up by
      // setProgress instead.
      void (async () => {
        for (let i = 0; i < 100; i++) {
          if (token !== current || image !== next) return;
          if (next?.mp3Windowed) break;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (!next?.mp3Windowed) return;
        const record = await diskBinding?.promise;
        if (token !== current || image !== next) return;
        const cachedDuration = record?.snapshot?.duration;
        const duration = Number.isFinite(cachedDuration) && cachedDuration > 0 ? cachedDuration : activeEntry?.duration || 0;
        // A full snapshot restores the whole shape immediately; without one,
        // decode the track in the background.
        if (record?.snapshot?.kind === 'full' && Array.isArray(record.snapshot.peaks) && record.snapshot.peaks.length) {
          void load(file, duration);
          return;
        }
        void backgroundFullDecode(file, duration);
      })();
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
        activeEntry = { peaks: new Float32Array(BUCKETS), known: new Uint8Array(BUCKETS), skipped: new Uint8Array(BUCKETS), duration: 0 };
        restore(track);
      }
    });
    // Theme switches change the accent; window size changes the pixel width.
    new ResizeObserver(() => { if (!ready) return; shape = null; build(); paint(); }).observe(canvas);
    new MutationObserver(() => { if (!ready) return; shape = null; build(); paint(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] });
    // A tab switch abandons the in-flight waveform decode: stop its fetch so
    // the old file's bytes are not kept around and its late result cannot
    // paint. attach() bumps the token and aborts directly; this only covers
    // the case where nothing else re-runs attach.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { waveAbort?.abort(); token++; }
    });
  }

  // Windowed MP3s normally build their waveform progressively from the bytes
  // playback reads. Ordinary-sized MP3s instead get one background whole-file
  // decode right away, so the shape appears complete from the start. Larger
  // files keep the progressive path: a full decode's PCM would compete with
  // playback. The fetch is a plain whole-file read (no incremental flag), so
  // it never enters the 2-slot media pool the playback window depends on.
  async function backgroundFullDecode(target, duration, knownDuration = false) {
    if (!target?.path || target.size <= 0 || target.size > MP3_FULL_DECODE_BYTES) return;
    if (knownDuration && activeEntry?.duration) duration = Math.max(duration || 0, activeEntry.duration);
    const current = ++token;
    waveAbort?.abort();
    const controller = new AbortController();
    waveAbort = controller;
    waveDecodePending = true;
    try {
      // Give the playback window the first beat of disk; the decode is a guest.
      await new Promise(resolve => setTimeout(resolve, 1200));
      if (current !== token || file !== target) return;
      const binding = diskBinding;
      const key = keyOf(target);
      let result = cache.get(key);
      if (!result) {
        try {
          result = await decode(target, true);
        } catch (error) {
          // A missing waveform must never break playback: the progressive path
          // and the plain range keep working.
          console.warn('Audio waveform unavailable:', error.message);
          return;
        }
        if (current !== token || file !== target) return;
        if (result) {
          remember(key, result);
          // A duration discovered through playback (setProgress/setDuration) is
          // preferred: it is exact, while a cache-seeded value may be 0.
          const known = Number.isFinite(duration) && duration > 0 ? duration : activeEntry?.duration || 0;
          persist(binding, { kind: 'full', duration: known, peaks: Array.from(result, value => Math.round(value * 65535)) });
        }
      }
      if (!result) return;
      // The progressive path may have marked skipped regions from playback.
      // Keep them visible over the whole-track shape.
      if (activeEntry && skipped && activeEntry.skipped.some(value => value)) {
        for (let i = 0; i < BUCKETS; i++) if (activeEntry.skipped[i]) result[i] = 0;
      }
      peaks = result;
      // Decoding an ordinary MP3 whole means the progressive path is no longer
      // needed: retire it so its idle decodes stop queueing behind playback.
      // Damage marks found meanwhile stay in the entry and build() draws them
      // over the full shape.
      started = true;
      ready = true;
      document.body.classList.add('waveform-ready');
      build();
      paint();
    } finally {
      waveDecodePending = false;
    }
  }

  return { initialize, attach, setProgress, setDuration, offerSegment, markSkipped, prioritizeSeek, diagnostics: () => ({segments:segmentCount,bytes:segmentBytes,queued:segmentQueue.length,known:known?known.reduce((a,b)=>a+b,0):0,skipped:skipped?skipped.reduce((a,b)=>a+b,0):0,restored}) };
})();
