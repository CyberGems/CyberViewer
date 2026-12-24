'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-tray-pin-tip-'));
  const env = { ...process.env, CV_TRAY_PIN_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename], {
    env,
    stdio: 'inherit',
    windowsHide: true
  });
  child.on('exit', (code) => process.exit(code ?? 1));
} else {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const { loadTrayMenuDocument } = require('../lib/tray-menu-load');
  const { contrastRatio, parseColorChannels } = require('../lib/tray-pin-tip');

  const dir = process.env.CV_TRAY_PIN_DIR;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-tray-pin-tip-')) {
    throw new Error('Isolated profile required');
  }
  app.setPath('userData', dir);
  app.on('window-all-closed', () => {});

  const tipHtml = path.join(__dirname, '..', 'tray-pin-tip.html');
  const preload = path.join(__dirname, '..', 'tray-pin-preload.js');

  const lum = (color) => {
    const rgb = parseColorChannels(color);
    assert.ok(rgb, `unparseable color: ${color}`);
    return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  };

  app.whenReady().then(async () => {
    const results = {};

    for (const theme of ['cyberviewer', 'gray', 'light']) {
      const win = new BrowserWindow({
        width: 380,
        height: 360,
        show: true,
        frame: false,
        transparent: true,
        webPreferences: {
          preload,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false
        }
      });

      const errors = [];
      let lastResizedHeight = 0;
      const onResize = (event, height) => {
        if (event.sender === win.webContents) lastResizedHeight = height;
      };
      ipcMain.on('tray-pin-tip:resize', onResize);

      await loadTrayMenuDocument(win, tipHtml, (err) => errors.push(err), {
        theme,
        accent: '#00d4ff'
      }).done;
      assert.deepEqual(errors, [], `${theme}: tray pin tip loaded cleanly`);

      win.webContents.send('tray-pin-tip-state', {
        lang: 'es',
        theme,
        accent: '#00d4ff',
        automatic: true
      });
      // Wait for the state update and its ResizeObserver/rAF height report.
      let info = null;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        info = await win.webContents.executeJavaScript(`(() => {
          const title = document.getElementById('title');
          const btn = document.getElementById('openSettings');
          const checkBox = document.querySelector('.check-box');
          const checkRow = document.getElementById('dontShowRow');
          const checkInput = document.getElementById('dontShowInput');
          const card = document.querySelector('.card');
          const imgs = [...document.querySelectorAll('.tray-pin-anim-stage img')];
          const restingImg = document.querySelector('.tray-pin-anim-flyout .tray-pin-anim-tile.is-source img');
          return {
            titleText: title ? title.textContent : '',
            titleColor: title ? getComputedStyle(title).color : '',
            cardBg: card ? getComputedStyle(card).backgroundImage : '',
            btnBg: btn ? getComputedStyle(btn).backgroundColor : '',
            btnColor: btn ? getComputedStyle(btn).color : '',
            checkBg: checkBox ? getComputedStyle(checkBox).backgroundColor : '',
            checkColor: checkBox ? getComputedStyle(checkBox).color : '',
            hasCaret: !!document.querySelector('.caret-badge'),
            hasEscChip: !!document.querySelector('.btn-key-hint'),
            dontShowVisible: checkRow ? !checkRow.hidden : false,
            dontShowChecked: checkInput ? checkInput.checked : false,
            imgCount: imgs.length,
            allImgsLoaded: imgs.every((img) => img.complete && img.naturalWidth > 0),
            hasRestingIconInFlyout: !!restingImg
          };
        })()`);
        if (info.titleText.includes('Mantén CyberViewer') && info.allImgsLoaded && lastResizedHeight >= 240) {
          break;
        }
      }

      assert.match(info.titleText, /CyberViewer/, `${theme}: title names CyberViewer`);
      assert.equal(info.hasCaret, true, `${theme}: inline caret badge present`);
      assert.equal(info.hasEscChip, false, `${theme}: no Esc chip`);
      assert.equal(info.dontShowVisible, true, `${theme}: don't-show row visible in automatic mode`);
      assert.equal(info.dontShowChecked, true, `${theme}: don't-show checked by default in automatic mode`);
      assert.equal(info.imgCount, 3, `${theme}: all 3 animation icons present`);
      assert.equal(info.allImgsLoaded, true, `${theme}: all 3 animation icons loaded`);
      assert.equal(info.hasRestingIconInFlyout, true, `${theme}: resting icon lives inside flyout`);
      assert.ok(lastResizedHeight >= 240, `${theme}: reported card height (${lastResizedHeight})`);

      const white = [255, 255, 255];
      assert.equal(info.btnColor, 'rgb(255, 255, 255)', `${theme}: primary button uses white text`);
      assert.equal(info.checkColor, 'rgb(255, 255, 255)', `${theme}: checked checkbox uses white ink`);
      const btnRatio = contrastRatio(white, parseColorChannels(info.btnBg));
      const checkRatio = contrastRatio(white, parseColorChannels(info.checkBg));
      assert.ok(btnRatio >= 4.5, `${theme}: button contrast ${btnRatio.toFixed(2)}:1 < 4.5:1 (${info.btnBg})`);
      assert.ok(checkRatio >= 4.5, `${theme}: checkbox contrast ${checkRatio.toFixed(2)}:1 < 4.5:1 (${info.checkBg})`);

      if (theme === 'light') {
        assert.ok(lum(info.titleColor) < 0.45, `light title ink should be dark: ${info.titleColor}`);
        assert.ok(info.cardBg.includes('255, 255, 255'), 'light card surface should be pale');
      } else {
        assert.ok(lum(info.titleColor) > 0.6, `${theme} title ink should be light: ${info.titleColor}`);
        assert.ok(!info.cardBg.includes('255, 255, 255'), `${theme} card surface should be dark`);
      }

      // Manual mode hides the "don't show again" row
      win.webContents.send('tray-pin-tip-state', {
        lang: 'en',
        theme,
        accent: '#00d4ff',
        automatic: false
      });
      await new Promise((resolve) => setTimeout(resolve, 120));
      const manualHidden = await win.webContents.executeJavaScript(
        'document.getElementById("dontShowRow").hidden === true'
      );
      assert.equal(manualHidden, true, `${theme}: don't-show row hidden in manual mode`);

      if (theme === 'cyberviewer') {
        // Verify Escape invokes tray-pin-tip:dismiss
        const dismissedPromise = new Promise((resolve) => {
          ipcMain.handleOnce('tray-pin-tip:dismiss', (_event, dontShow) => {
            resolve({ called: true, dontShow });
            return true;
          });
        });
        await win.webContents.executeJavaScript(
          'document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))'
        );
        const dismissed = await dismissedPromise;
        assert.deepEqual(dismissed, { called: true, dontShow: false });
      }

      ipcMain.removeListener('tray-pin-tip:resize', onResize);
      results[theme] = { btnRatio: Number(btnRatio.toFixed(2)), checkRatio: Number(checkRatio.toFixed(2)), height: lastResizedHeight };
      win.destroy();
    }

    console.log('PASS standalone tray pin tip renders across all 3 themes with AA white ink and Escape dismissal:', JSON.stringify(results));
    app.exit(0);
  }).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}
