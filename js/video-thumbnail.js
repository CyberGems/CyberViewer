'use strict';
window.renderVideoThumbnail = url => new Promise(resolve => {
  const video = document.getElementById('source');
  const maxWidth = 960, maxHeight = 540;
  let settled = false;
  const finish = value => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    video.pause(); video.removeAttribute('src'); video.load();
    resolve(value);
  };
  const timer = setTimeout(() => finish(null), 8000);
  const draw = () => {
    if (settled || !video.videoWidth || video.readyState < 2) return;
    try {
      const canvas = document.getElementById('frame');
      const scale = Math.min(maxWidth / video.videoWidth, maxHeight / video.videoHeight, 1);
      const w = Math.max(1, Math.round(video.videoWidth * scale));
      const h = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(video, 0, 0, w, h);
      finish(canvas.toDataURL('image/jpeg', 0.92));
    } catch (error) { console.warn('Video thumbnail failed:', error); finish(null); }
  };
  const captureFrame = () => {
    if (settled) return;
    // Seeking can finish before a hardware-decoded frame is presented. Wait
    // for a real video frame, then copy it, instead of caching a black canvas.
    video.requestVideoFrameCallback(draw);
    video.play().catch(error => { console.warn('Video thumbnail playback failed:', error); finish(null); });
  };
  // Start seeking only once the first frame has initialized the demuxer. Some
  // Matroska files reject an initial seek during the metadata-only stage.
  video.onloadeddata = () => {
    const position = Number.isFinite(video.duration) ? Math.min(1, video.duration / 10) : 0;
    if (position > 0) { video.onseeked = captureFrame; video.currentTime = position; }
    else captureFrame();
  };
  video.onerror = () => finish(null);
  video.src = url; video.load();
});

const previewVideo = document.getElementById('source');
const previewCanvas = document.getElementById('frame');
let previewCaptureGeneration = 0;

window.captureVideoPreviewFrame = (url, time) => new Promise(resolve => {
  const generation = ++previewCaptureGeneration;
  let settled = false;
  let frameFallback = 0;
  const finish = value => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    clearTimeout(frameFallback);
    previewVideo.onloadeddata = null;
    previewVideo.onseeked = null;
    previewVideo.onerror = null;
    previewVideo.pause();
    resolve(value);
  };
  const timer = setTimeout(() => finish(null), 3000);
  const draw = () => {
    if (settled || generation !== previewCaptureGeneration || !previewVideo.videoWidth || previewVideo.readyState < 2) return;
    try {
      const width = 160, height = 90;
      previewCanvas.width = width; previewCanvas.height = height;
      const ctx = previewCanvas.getContext('2d');
      const scale = Math.max(width / previewVideo.videoWidth, height / previewVideo.videoHeight);
      const sourceWidth = width / scale, sourceHeight = height / scale;
      const sourceX = (previewVideo.videoWidth - sourceWidth) / 2;
      const sourceY = (previewVideo.videoHeight - sourceHeight) / 2;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, height);
      ctx.drawImage(previewVideo, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, width, height);
      finish(previewCanvas.toDataURL('image/jpeg', 0.82));
    } catch (_) { finish(null); }
  };
  const present = () => {
    if (settled) return;
    // After seeked, wait for the decoder to present the frame at the target
    // time. Keep the preview paused: playing it advanced past the requested
    // timestamp while the callback was pending, and a delayed draw captured a
    // frame from later in the video.
    if (typeof previewVideo.requestVideoFrameCallback === 'function') {
      let framePresented = false;
      const requestId = previewVideo.requestVideoFrameCallback(() => {
        framePresented = true;
        draw();
      });
      frameFallback = setTimeout(() => {
        frameFallback = 0;
        if (settled || framePresented) return;
        if (typeof previewVideo.cancelVideoFrameCallback === 'function') {
          previewVideo.cancelVideoFrameCallback(requestId);
        }
        draw();
      }, 300);
    } else draw();
  };
  const seek = () => {
    if (settled || previewVideo.readyState < 2) return;
    const duration = Number.isFinite(previewVideo.duration) ? previewVideo.duration : 0;
    const target = Math.max(0, Math.min(Number(time) || 0, duration ? duration - 0.05 : Infinity));
    if (Math.abs(previewVideo.currentTime - target) > 0.05) {
      previewVideo.onseeked = present;
      previewVideo.currentTime = target;
    } else present();
  };
  const ready = () => { if (!settled && previewVideo.readyState >= 2) seek(); };
  previewVideo.onerror = () => finish(null);
  previewVideo.onseeked = null;
  // Always register onloadeddata before deciding whether to reload: reusing
  // the same src with readyState < 2 previously waited for the 8 s timeout.
  previewVideo.onloadeddata = ready;
  if (previewVideo.getAttribute('src') !== url) {
    previewVideo.src = url;
    previewVideo.load();
  } else if (previewVideo.readyState >= 2) ready();
  else previewVideo.load();
});
