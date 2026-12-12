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
    win.destroy(); console.log('PASS a valid tray document loads and a genuine missing-file error is reported');

    // The real popup, rendered with its preload in each appearance, so the
    // theming has visual evidence and not only structural assertions.
    const popup = path.join(__dirname, '..', 'tray-menu.html');
    const sample = {
      version: '1.27.0', lang: 'es', isVisible: true, shortcut: 'Alt+Shift+V',
      showTrayRecents: true, showSuiteRecommendations: true,
      recents: [{ path: 'C:\\Fotos\\muestra uno.png', name: 'muestra uno.png' }], suiteApps: []
    };
    const themes = {};
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      const win = new BrowserWindow({
        width: 336, height: 560, show: true, frame: false,
        webPreferences: {
          preload: path.join(__dirname, '..', 'tray-preload.js'),
          contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
        }
      });
      const errors = [];
      await loadTrayMenuDocument(win, popup, error => errors.push(error), { theme, accent: '#00d4ff' }).done;
      assert.deepEqual(errors, [], `${theme}: the popup loads`);
      win.webContents.send('tray-menu-state', sample);
      win.webContents.send('tray-menu-show');
      const read = () => win.webContents.executeJavaScript(`(() => {
        const card = document.getElementById('card');
        const title = document.querySelector('.head-title');
        const cs = getComputedStyle(card);
        return {
          revealed: !document.getElementById('stage').classList.contains('is-offscreen'),
          titleColor: title ? getComputedStyle(title).color : '',
          cardBg: cs.backgroundImage,
          items: document.querySelectorAll('.item').length
        };
      })()`);
      let state = null;
      for (let attempt = 0; attempt < 60; attempt++) {
        state = await read();
        if (state.revealed && state.items > 0) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.ok(state.revealed, `${theme}: the popup is revealed`);
      assert.ok(state.items > 0, `${theme}: menu entries rendered`);
      const shot = path.join(dir, `tray-${theme}.png`);
      const image = await win.webContents.capturePage();
      fs.writeFileSync(shot, image.toPNG());
      themes[theme] = state;
      win.destroy();
    }
    const luminance = (color) => {
      const [r, g, b] = color.match(/\d+(\.\d+)?/g).map(Number);
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    };
    // Light theme: dark text on a pale card. Dark themes: the reverse.
    assert.ok(luminance(themes.light.titleColor) < 0.5, `light text is dark: ${themes.light.titleColor}`);
    assert.ok(luminance(themes.cyberviewer.titleColor) > 0.6, `dark text is light: ${themes.cyberviewer.titleColor}`);
    assert.ok(luminance(themes.gray.titleColor) > 0.6, `gray text is light: ${themes.gray.titleColor}`);
    assert.ok(themes.light.cardBg.includes('255, 255, 255'), 'the light card is pale');
    assert.ok(!themes.cyberviewer.cardBg.includes('255, 255, 255'), 'the dark card is not pale');
    console.log(`PASS the tray popup renders in all three appearances (${path.join(dir, 'tray-*.png')})`);
    app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}
