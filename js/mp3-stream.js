/* global MediaSource, AbortController */
'use strict';

// Feed finite byte ranges to a sliding MSE window. Retain a sparse seek index,
// never the entire compressed track or its decoded samples.
window.CVMp3Stream = (() => {
  function inspect(bytes, size, base = 0) {
    let offset = 0;
    if (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) {
      offset = 10 + ((bytes[6] & 127) * 2097152 + (bytes[7] & 127) * 16384 + (bytes[8] & 127) * 128 + (bytes[9] & 127));
    }
    for (let i = offset; i + 40 < bytes.length; i++) {
      if (bytes[i] !== 255 || (bytes[i + 1] & 224) !== 224) continue;
      const version = (bytes[i + 1] >> 3) & 3, layer = (bytes[i + 1] >> 1) & 3;
      const index = bytes[i + 2] >> 4, rateIndex = (bytes[i + 2] >> 2) & 3;
      if (version === 1 || layer !== 1 || !index || index === 15 || rateIndex === 3) continue;
      const rate = [44100, 48000, 32000][rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
      const bitrate = (version === 3 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]
        : [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[index] * 1000;
      const side = version === 3 ? ((bytes[i + 3] >> 6) === 3 ? 17 : 32) : ((bytes[i + 3] >> 6) === 3 ? 9 : 17);
      const xing = i + 4 + side;
      const text = at => String.fromCharCode(...bytes.subarray(at, at + 4));
      const uint = at => new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0);
      if (xing + 12 <= bytes.length && ['Xing', 'Info'].includes(text(xing)) && (uint(xing + 4) & 1)) {
        return { duration: uint(xing + 8) * (version === 3 ? 1152 : 576) / rate, offset: base + i, bitrate, cbr: text(xing) === 'Info' };
      }
      if (i + 54 <= bytes.length && text(i + 36) === 'VBRI') {
        return { duration: uint(i + 50) * (version === 3 ? 1152 : 576) / rate, offset: base + i, bitrate, cbr: false };
      }
      let cbr = true;
      let frame = i;
      for (let n = 0; n < 64 && frame + 4 < bytes.length; n++) {
        if (bytes[frame] !== 255 || (bytes[frame + 1] & 224) !== 224) break;
        if ((bytes[frame + 2] >> 4) !== index) { cbr = false; break; }
        frame += Math.floor((version === 3 ? 144 : 72) * bitrate / rate) + ((bytes[frame + 2] >> 1) & 1);
      }
      return { duration: (size - base - i) * 8 / bitrate, offset: base + i, bitrate, cbr };
    }
    return null;
  }

  const AHEAD = 30;
  const BEHIND = 15;
  const CHUNK = 32768;

  // Observe the decoder clock at each gap, rather than interpolating missing
  // compressed bytes over a duration which no longer includes those bytes.
  async function appendRecovered(bytes, position, gaps, append, endTime) {
    const boundaries = [];
    let offset = 0;
    for (const gap of [...gaps].sort((a, b) => a.position - b.position)) {
      const first = Math.max(offset, Math.min(bytes.length, gap.position - position));
      const end = Math.max(first, Math.min(bytes.length, gap.position + gap.length - position));
      if (end <= first) continue;
      if (first > offset) await append(bytes.subarray(offset, first));
      boundaries.push(endTime());
      await append(bytes.subarray(first, end));
      offset = end;
    }
    if (offset < bytes.length) await append(bytes.subarray(offset));
    return boundaries;
  }

  function open(element, image, url, fail) {
    if (!/\.mp3$/i.test(image.file.name) || !url.startsWith('cvlocal:') ||
        !window.MediaSource?.isTypeSupported('audio/mpeg')) return null;
    image.mp3Streaming = true;
    image.mp3Windowed = true;
    const source = new MediaSource();
    const blob = URL.createObjectURL(source);
    const lifetime = new AbortController();
    let requestController = null;
    let activeRequest = '';
    let requestId = 0;
    let disposed = false;
    let revision = 0;
    let wanted = 0;
    let wake = () => {};
    let buffer;
    let bytesRead = 0;
    let size = 0;
    let cursor = 0;
    let layout = null;
    let prefix = new Uint8Array();
    let prefixOffset = 0;
    let eof = false;
    let failedRanges = 0;
    let idleTimer;
    let pendingGaps = [];
    let notices = [];
    let unscaledGaps = [];
    let lastNotice = -Infinity;
    const notifyPlayback = () => {
      if (element.paused || element.seeking) return;
      const due = notices.some(time => element.currentTime >= time && element.currentTime <= time + 2);
      notices = notices.filter(time => time > element.currentTime);
      if (due && performance.now() - lastNotice > 10000) {
        lastNotice = performance.now();
        window.CVVideo.recoveryNotice();
      }
    };
    element.addEventListener('timeupdate', notifyPlayback, { signal: lifetime.signal });
    const index = [{ byte: 0, time: 0 }];
    let indexSpacing = 2;

    const contains = time => {
      for (let i = 0; i < element.buffered.length; i++) {
        if (time >= element.buffered.start(i) && time < element.buffered.end(i) - .05) return true;
      }
      return false;
    };
    const seek = () => {
      wanted = element.currentTime;
      if (eof && Number.isFinite(element.duration) && wanted >= element.duration-.05) { wake(); return; }
      if (!contains(wanted)) { window.CVAudioWaveform.prioritizeSeek?.(image); notices = []; revision++; activeRequest = ''; requestController?.abort(); }
      wake();
    };
    element.addEventListener('seeking', seek);
    element.addEventListener('timeupdate', () => wake(), { signal: lifetime.signal });
    element.addEventListener('play', () => wake(), { signal: lifetime.signal });

    const wait = (target, event, action) => new Promise((resolve, reject) => {
      const clean = () => {
        target.removeEventListener(event, done); target.removeEventListener('error', error);
        lifetime.signal.removeEventListener('abort', error);
      };
      const done = () => { clean(); resolve(); };
      const error = () => { clean(); reject(new Error('MP3 stream stopped')); };
      target.addEventListener(event, done, { once: true });
      target.addEventListener('error', error, { once: true });
      lifetime.signal.addEventListener('abort', error, { once: true });
      try { action?.(); } catch (error) { clean(); reject(error); }
    });
    const request = async (first, last, method = 'GET') => {
      requestController = new AbortController();
      pendingGaps = [];
      const end = buffer?.buffered.length ? buffer.buffered.end(buffer.buffered.length-1) : element.currentTime;
      const budget = Math.max(1500, Math.min(10000, Math.floor((end-element.currentTime)*500)));
      activeRequest = url + '&incremental=1&window=' + (++requestId) + '&budget=' + budget;
      const response = await fetch(activeRequest, {
        method, signal: requestController.signal,
        ...(method === 'GET' ? { headers: { Range: `bytes=${first}-${last}` } } : {})
      });
      if (!response.ok) throw new TypeError('MP3 range read failed: ' + response.status);
      if (method === 'HEAD') return Number(response.headers.get('content-length'));
      if (response.status !== 206) throw new TypeError('MP3 transport ignored the byte range');
      const bytes = new Uint8Array(await response.arrayBuffer());
      bytesRead += bytes.length;
      return bytes;
    };
    const remove = async (start, end) => {
      if (end > start && buffer.buffered.length) await wait(buffer, 'updateend', () => buffer.remove(start, end));
    };
    const chooseAnchor = time => {
      const target = Math.max(0, time - 2);
      let anchor = index[0];
      for (const entry of index) { if (entry.time > target) break; anchor = entry; }
      // CBR byte positions are proportional to time. VBR uses the sparse index
      // and bounded forward reads instead of pretending its bitrate is constant.
      if (layout?.cbr && target - anchor.time > indexSpacing + .1) {
        const byte = Math.min(size - 1, layout.offset + Math.floor(target * layout.bitrate / 8));
        anchor = { byte, time: (byte - layout.offset) * 8 / layout.bitrate };
      }
      return anchor;
    };
    const pump = async () => {
      try {
        await wait(source, 'sourceopen');
        buffer = source.addSourceBuffer('audio/mpeg');
        size = await request(0, 0, 'HEAD');
        if (!size) throw new Error('Empty MP3');
        // Cover art can be megabytes long. Read its ID3 length, then start at
        // audio instead of downloading the artwork through the playback path.
        for (let tags = 0; tags < 8 && cursor + 10 <= size; tags++) {
          const header = await request(cursor, cursor + 9);
          if (header[0] !== 73 || header[1] !== 68 || header[2] !== 51) break;
          const tagSize = (header[6] & 127) * 2097152 + (header[7] & 127) * 16384 + (header[8] & 127) * 128 + (header[9] & 127);
          cursor += 10 + tagSize;
          if (cursor >= size) throw new Error('ID3 tag exceeds the audio file');
        }
        prefixOffset = cursor;
        index[0].byte = cursor;
        let applied = revision;
        for (;;) {
          if (disposed) break;
          const currentRevision = revision;
          try {
            if (applied !== revision) {
              const anchor = chooseAnchor(wanted);
              if (buffer.buffered.length) await remove(0, buffer.buffered.end(buffer.buffered.length - 1) + 1);
              // Removal reopens an ended source. Reset a partial MPEG frame
              // before changing mode or assigning a new group timestamp.
              buffer.abort();
              buffer.mode = 'sequence';
              buffer.timestampOffset = anchor.time;
              cursor = anchor.byte; eof = false; failedRanges = 0; image.mp3Streaming = true;
              applied = currentRevision;
            }
            const end = buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : 0;
            const cutoff = Math.min(element.currentTime - BEHIND, end - BEHIND);
            if (cutoff > 0 && buffer.buffered.length && buffer.buffered.start(0) < cutoff - 2) {
              await remove(0, cutoff);
            }
            if (!eof && end < element.currentTime + AHEAD) {
              let bytes;
              try {
                bytes = await request(cursor, Math.min(size - 1, cursor + CHUNK - 1));
                failedRanges = 0;
              } catch (error) {
                if (disposed || currentRevision !== revision || !image.loaded || ++failedRanges > 3) throw error;
                // A failed range must not discard its unread remainder. Probe
                // past one small gap before giving up on the readable prefix.
                bytes = new Uint8Array(Math.min(4096, size-cursor));
                pendingGaps.push({ position: cursor, length: bytes.length });
              }
              if (disposed || currentRevision !== revision) continue;
              if (!bytes.length) throw new TypeError('Unexpected end of MP3 range');
              if (!layout && prefix.length < 1024 * 1024) {
                const joined = new Uint8Array(prefix.length + bytes.length);
                joined.set(prefix); joined.set(bytes, prefix.length); prefix = joined;
                layout = inspect(prefix, size, prefixOffset);
                if (layout) prefix = new Uint8Array();
              }
              const segmentStart = buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : buffer.timestampOffset;
              if (!layout && cursor-prefixOffset>1024*1024) throw new Error('No MPEG audio header in probe window');
              const boundaries = await appendRecovered(bytes, cursor, pendingGaps,
                part => wait(buffer, 'updateend', () => buffer.appendBuffer(part)),
                () => buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : buffer.timestampOffset);
              if (disposed || currentRevision !== revision) continue;
              cursor += bytes.length;
              const bufferedEnd = buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : 0;
              for (const time of boundaries) {
                notices.push(time);
                unscaledGaps.push(time);
              }
              pendingGaps = [];
              const duration = layout?.duration || source.duration;
              if (Number.isFinite(duration) && duration > 0) {
                for (const time of unscaledGaps) window.CVAudioWaveform.markSkipped?.(image, time, duration);
                unscaledGaps = [];
                // Hand the discovered duration to the waveform module right
                // away: it seeds the progressive entry and the whole-track
                // decode cache, so the next open does not wait on playback.
                window.CVAudioWaveform.setDuration?.(image, duration);
              }
              window.CVAudioWaveform.offerSegment?.(image, bytes, segmentStart, bufferedEnd, layout?.duration || source.duration);
              if (layout && source.readyState === 'open') source.duration = Math.max(layout.duration, bufferedEnd, element.currentTime);
              if (bufferedEnd >= index[index.length - 1].time + indexSpacing) {
                index.push({ byte: cursor, time: bufferedEnd });
                if (index.length > 8192) {
                  const keep = index.filter((_, i) => i % 2 === 0);
                  index.splice(0, index.length, ...keep); indexSpacing *= 2;
                }
              }
              if (cursor >= size) {
                eof = true;
                source.endOfStream();
                image.mp3Streaming = false;
              }
              continue;
            }
            // Removing old audio reopens an ended MediaSource. Restore EOS so
            // the decoder can finish instead of waiting forever at its tail.
            if (eof && source.readyState === 'open' && !buffer.updating) source.endOfStream();
            await new Promise(resolve => {
              wake = () => { clearTimeout(idleTimer); resolve(); };
              idleTimer = setTimeout(wake, 250);
            });
          } catch (error) {
            if (disposed) break;
            if (currentRevision !== revision) continue;
            const playableEnd = buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length-1) : 0;
            if (playableEnd > 0 && source.readyState === 'open') {
              eof = true;
              source.endOfStream();
              image.mp3Streaming = false;
              continue;
            }
            throw error;
          }
        }
      } catch (error) {
        if (!disposed) {
          console.error('MP3 window playback failed:', error.name, error.message);
          fail(error.name === 'TypeError' ? 'read' : 'decode');
        }
      }
    };
    void pump();
    element.src = blob;
    const dispose = () => {
      disposed = true;
      window.CVVideo.recoveryNotice(true);
      image.mp3Streaming = false;
      image.mp3Windowed = false;
      lifetime.abort(); requestController?.abort();
      element.removeEventListener('seeking', seek);
      wake(); clearTimeout(idleTimer);
      URL.revokeObjectURL(blob);
    };
    dispose.onRead = event => { if (event.type === 'skipped') pendingGaps.push(event); };
    dispose.accepts = requestUrl => !requestUrl || activeRequest === requestUrl;
    dispose.diagnostics = () => ({ bytesRead, size, cursor, indexEntries: index.length, ahead: AHEAD, behind: BEHIND, revision, wanted, eof, sourceState: source.readyState });
    return dispose;
  }
  return { open, appendRecovered, estimateDuration: (bytes, size) => inspect(bytes, size)?.duration || 0 };
})();
