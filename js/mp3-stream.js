/* global MediaSource, AbortController */
'use strict';

// Feed MP3 frames directly to MSE instead of asking the file demuxer to probe
// distant bytes before the first sample. Keep the native path for large files:
// retaining their full seekable audio would exceed the MSE audio buffer quota.
window.CVMp3Stream = (() => {
  function duration(bytes, size) {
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
        return uint(xing + 8) * (version === 3 ? 1152 : 576) / rate;
      }
      if (i + 54 <= bytes.length && text(i + 36) === 'VBRI') return uint(i + 50) * 1152 / rate;
      return (size - i) * 8 / bitrate;
    }
    return 0;
  }

  function open(element, image, url, fail, complete) {
    if (!/\.mp3$/i.test(image.file.name) || !url.startsWith('cvlocal:') ||
        image.file.size > 8 * 1024 * 1024 ||
        !window.MediaSource?.isTypeSupported('audio/mpeg')) return null;
    image.mp3Streaming = true;
    const source = new MediaSource();
    const blob = URL.createObjectURL(source);
    const controller = new AbortController();
    let disposed = false;
    let reader;
    const wait = (target, event) => new Promise((resolve, reject) => {
      const done = () => { clean(); resolve(); };
      const error = () => { clean(); reject(new Error('MP3 stream stopped')); };
      const clean = () => {
        target.removeEventListener(event, done); target.removeEventListener('error', error);
        controller.signal.removeEventListener('abort', error);
      };
      target.addEventListener(event, done, { once: true }); target.addEventListener('error', error, { once: true });
      controller.signal.addEventListener('abort', error, { once: true });
    });
    const pump = async () => {
      try {
        await wait(source, 'sourceopen');
        const buffer = source.addSourceBuffer('audio/mpeg');
        const response = await fetch(url + '&incremental=1', { signal: controller.signal });
        if (!response.ok) { fail('read'); return; }
        const size = Number(response.headers.get('content-length'));
        if (!size || size > 8 * 1024 * 1024) {
          controller.abort();
          image.mp3Streaming = false;
          element.src = url; element.load();
          return;
        }
        reader = response.body.getReader();
        let estimate = 0;
        let prefix = new Uint8Array();
        for (;;) {
          const { value, done } = await reader.read();
          if (done || disposed) break;
          if (!estimate && prefix.length < 1024 * 1024) {
            const joined = new Uint8Array(prefix.length + value.length);
            joined.set(prefix); joined.set(value, prefix.length); prefix = joined;
            estimate = duration(prefix, size);
          }
          const updated = wait(buffer, 'updateend');
          try { buffer.appendBuffer(value); } catch (error) {
            controller.abort(); await updated.catch(() => {}); throw error;
          }
          await updated;
          if (estimate && source.readyState === 'open' && source.duration !== estimate) source.duration = Math.max(estimate, buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : 0);
        }
        if (!disposed && source.readyState === 'open') { source.endOfStream(); image.mp3Streaming = false; complete(); }
      } catch (error) {
        if (!disposed) fail(error.name === 'TypeError' ? 'read' : 'decode');
      }
    };
    void pump();
    element.src = blob;
    return () => {
      disposed = true;
      image.mp3Streaming = false;
      controller.abort();
      void reader?.cancel().catch(() => {});
      URL.revokeObjectURL(blob);
    };
  }
  return { open, estimateDuration: duration };
})();
