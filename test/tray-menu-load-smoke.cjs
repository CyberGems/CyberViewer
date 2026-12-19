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
  const { app, BrowserWindow, ipcMain } = require('electron');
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
        width: 636, height: 560, show: true, frame: false,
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
        const tip = document.querySelector('.item[data-tooltip]');
        const tipStyle = tip ? getComputedStyle(tip, '::after') : null;
        return {
          revealed: !document.getElementById('stage').classList.contains('is-offscreen'),
          titleColor: title ? getComputedStyle(title).color : '',
          cardBg: cs.backgroundImage,
          tooltipBg: tipStyle ? tipStyle.backgroundColor : '',
          tooltipColor: tipStyle ? tipStyle.color : '',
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
    // Tooltip bubbles follow the theme too: dark ink on a pale bubble in light,
    // the reverse on both dark appearances.
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      assert.ok(themes[theme].tooltipBg && themes[theme].tooltipColor, `${theme}: tooltip bubble resolves its colors`);
    }
    assert.ok(luminance(themes.light.tooltipBg) > 0.7, `light tooltip surface is pale: ${themes.light.tooltipBg}`);
    assert.ok(luminance(themes.light.tooltipColor) < 0.5, `light tooltip ink is dark: ${themes.light.tooltipColor}`);
    for (const theme of ['cyberviewer', 'gray']) {
      assert.ok(luminance(themes[theme].tooltipBg) < 0.2, `${theme} tooltip surface is dark: ${themes[theme].tooltipBg}`);
      assert.ok(luminance(themes[theme].tooltipColor) > 0.6, `${theme} tooltip ink is light: ${themes[theme].tooltipColor}`);
    }
    console.log(`PASS the tray popup renders in all three appearances (${path.join(dir, 'tray-*.png')})`);

    // The flyouts and the empty recent list are separate render paths: capture
    // them too, in the light appearance where a wrong palette is most visible.
    const popupWin = new BrowserWindow({
      width: 636, height: 560, show: true, frame: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'tray-preload.js'),
        contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
      }
    });
    await loadTrayMenuDocument(popupWin, popup, error => { throw error; }, { theme: 'light', accent: '#00d4ff' }).done;
    const settle = async () => { await new Promise(resolve => setTimeout(resolve, 400)); };
    // capturePage can return the previous frame: discard one capture right
    // after a state change and keep the next one.
    const shoot = async (file) => {
      await popupWin.webContents.capturePage();
      await settle();
      fs.writeFileSync(path.join(dir, file), (await popupWin.webContents.capturePage()).toPNG());
    };
    popupWin.webContents.send('tray-menu-state', { ...sample, recents: [] });
    popupWin.webContents.send('tray-menu-show');
    await settle();
    // The main card lists only the three most recent files; the rest stay in
    // the flyout behind the view-all row.
    const manyRecents = Array.from({ length: 6 }, (_, i) => ({
      path: `C:\\Fotos\\reciente ${i + 1}.png`, name: `reciente ${i + 1}.png`
    }));
    popupWin.webContents.send('tray-menu-state', { ...sample, recents: manyRecents });
    await settle();
    const limited = await popupWin.webContents.executeJavaScript(`(() => {
      const labels = [...document.querySelectorAll('#group .item-label')].map(el => el.textContent);
      return { recents: labels.filter(label => label.startsWith('reciente ')), labels };
    })()`);
    assert.deepEqual(limited.recents, ['reciente 1.png', 'reciente 2.png', 'reciente 3.png'],
      'the main card shows only the three most recent files: ' + JSON.stringify(limited.labels));
    assert.ok(limited.labels.some(label => label.includes('Ver todos (6)')),
      'the view-all row remains for the remaining recents: ' + JSON.stringify(limited.labels));
    popupWin.webContents.send('tray-menu-state', { ...sample, recents: [] });
    await settle();
    const empty = await popupWin.webContents.executeJavaScript(`(() => ({
      visible: !document.getElementById('stage').classList.contains('is-offscreen'),
      recents: document.querySelectorAll('#flyoutRecents .item').length,
      labels: [...document.querySelectorAll('.item-label')].map(el => el.textContent)
    }))()`);
    assert.ok(empty.visible, 'the popup with no recents is revealed');
    assert.ok(!empty.labels.some(label => label === 'muestra uno.png'), 'the empty state drops the old recent entry');
    await shoot('tray-empty.png');

    for (const flyout of ['help', 'suite']) {
      await popupWin.webContents.executeJavaScript(`document.querySelector('[data-flyout-trigger="${flyout}"]').click()`);
      const read = () => popupWin.webContents.executeJavaScript(`(() => {
        const el = document.getElementById('${flyout === 'help' ? 'flyoutHelp' : 'flyoutSuite'}');
        return { hidden: el.getAttribute('aria-hidden'), items: el.querySelectorAll('.item').length };
      })()`);
      let opened = await read();
      // The switch runs on a short timer: poll instead of trusting one read.
      for (let attempt = 0; attempt < 20 && opened.hidden !== 'false'; attempt++) {
        await settle();
        opened = await read();
      }
      assert.equal(opened.hidden, 'false', `${flyout}: the flyout is announced as open`);
      assert.ok(opened.items > 0, `${flyout}: the flyout has entries`);
      await shoot(`tray-${flyout}.png`);
      if (flyout === 'help') {
        const shortcutAction = new Promise(resolve => ipcMain.once('tray-menu-action', (_event, action) => resolve(action)));
        const clicked = await popupWin.webContents.executeJavaScript(`(() => {
          const item = [...document.querySelectorAll('#flyoutHelp button.item')]
            .find(button => button.textContent.includes('Atajos de teclado'));
          if (!item) return false;
          item.click();
          return true;
        })()`);
        assert.equal(clicked, true, 'the Help flyout renders the localized Keyboard shortcuts item');
        assert.equal(await shortcutAction, 'help-shortcuts');
      }
    }
    popupWin.destroy();
    console.log(`PASS the tray popup renders its flyouts and empty state too (${path.join(dir, 'tray-*.png')})`);
    app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}
