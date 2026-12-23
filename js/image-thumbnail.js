'use strict';
// Renders a 160x120 JPEG data URL for a GIF or AVIF loaded over the
// allowlisted cvlocal protocol. The page is a static asset, so the frame
// window can run sandboxed with webSecurity enabled: the only input is the
// URL set by the main process through window.renderImageThumbnail.
window.renderImageThumbnail = url => new Promise(resolve => {
  const img = document.getElementById('src');
  const canvas = document.getElementById('canvas');
  const timer = setTimeout(() => resolve({ ok: false, error: 'Image frame timeout' }), 5000);
  img.onload = () => {
    try {
      const scale = Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const x = Math.floor((canvas.width - w) / 2);
      const y = Math.floor((canvas.height - h) / 2);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, x, y, w, h);
      clearTimeout(timer);
      resolve({ ok: true, dataUrl: canvas.toDataURL('image/jpeg', 0.8) });
    } catch (e) {
      clearTimeout(timer);
      resolve({ ok: false, error: e.message });
    }
  };
  img.onerror = () => {
    clearTimeout(timer);
    resolve({ ok: false, error: 'Image frame failed to load' });
  };
  img.src = url;
});
