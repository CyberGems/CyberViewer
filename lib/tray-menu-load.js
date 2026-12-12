'use strict';

// Closing or replacing a cold tray window cancels navigation. Chromium can
// report that cancellation as ERR_ABORTED or ERR_FAILED on Windows; neither
// should be treated as a document failure after an explicit cancellation.
function loadTrayMenuDocument(window, file, report, query = null) {
  let cancelled = false, settled = false;
  const cancel = () => {
    cancelled = true;
    if (!settled && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.stop();
  };
  window.once('close', cancel);
  window.once('closed', cancel);
  const done = window.loadFile(file, query ? { query } : undefined).then(() => !cancelled, error => {
    const cancellation = cancelled && (error.errno === -3 || error.errno === -2 ||
      error.code === 'ERR_ABORTED' || error.code === 'ERR_FAILED');
    if (!cancellation) report(error);
    return false;
  }).finally(() => {
    settled = true;
    window.removeListener('close', cancel);
    window.removeListener('closed', cancel);
  });
  return { cancel, done };
}

module.exports = { loadTrayMenuDocument };
