'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-tray-load-'));
  const env = { ...process.env, CV_TRAY_LOAD_DIR: dir }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true });
  child.on('exit', code => process.exit(code ?? 1));
} else {
  const { app, BrowserWindow } = require('electron');
  const { loadTrayMenuDocument } = require('../lib/tray-menu-load');
  const dir = process.env.CV_TRAY_LOAD_DIR;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-tray-load-')) throw Error('Isolated profile required');
  app.setPath('userData', dir); app.on('window-all-closed', () => {});
  const file = path.join(dir, 'popup.html'); fs.writeFileSync(file, '<!doctype html><title>Tray load fixture</title>');
  app.whenReady().then(async () => {
    for (const explicit of [false, true]) {
      const errors = [], win = new BrowserWindow({ show: false });
      const loading = loadTrayMenuDocument(win, file, error => errors.push(error));
      if (explicit) loading.cancel();
      win.destroy();
      assert.equal(await loading.done, false); assert.deepEqual(errors, []);
    }
    console.log('PASS cold-window replacement and quit cancel real Electron navigation without false load errors');
    const errors = [], win = new BrowserWindow({ show: false });
    assert.equal(await loadTrayMenuDocument(win, file, error => errors.push(error)).done, true);
    assert.equal(await loadTrayMenuDocument(win, path.join(dir, 'missing.html'), error => errors.push(error)).done, false);
    assert.equal(errors.length, 1, 'A real missing document must still be reported');
    win.destroy(); console.log('PASS a valid tray document loads and a genuine missing-file error is reported'); app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}
