'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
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
  const {
    TRAY_PIN_TIP_WIDTH,
    TRAY_PIN_TIP_HEIGHT,
    contrastRatio,
    parseColorChannels,
    withReadableWhiteText
  } = require('../lib/tray-pin-tip');

  const dir = process.env.CV_TRAY_PIN_DIR;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-tray-pin-tip-')) {
    throw new Error('Isolated profile required');
  }
  app.setPath('userData', dir);
  app.on('window-all-closed', () => {});

  const tipHtml = path.join(__dirname, '..', 'tray-pin-tip.html');
  const preload = path.join(__dirname, '..', 'tray-pin-preload.js');
  const bootJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'theme-boot.js'), 'utf8');

  function loadThemeBoot() {
    const win = { location: { search: '' }, localStorage: { getItem: () => null } };
    vm.runInNewContext(bootJs, {
      window: win,
      document: {
        documentElement: {
          setAttribute: () => {},
          style: { setProperty: () => {}, removeProperty: () => {} }
        },
        querySelector: () => null
      },
      RegExp, decodeURIComponent, Number, Math, String, Object, Array, parseInt
    }, { filename: 'theme-boot.js' });
    return win.CVThemeBoot;
  }

  const lum = (color) => {
    const rgb = parseColorChannels(color);
    assert.ok(rgb, `unparseable color: ${color}`);
    return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  };

  const closeRgb = (a, b, tol = 2) => (
    a && b && a.length === 3 && b.length === 3 &&
    a.every((v, i) => Math.abs(v - b[i]) <= tol)
  );

  app.whenReady().then(async () => {
    const boot = loadThemeBoot();
    const white = [255, 255, 255];
    const results = {};

    for (const theme of ['cyberviewer', 'gray', 'light']) {
      const win = new BrowserWindow({
        width: TRAY_PIN_TIP_WIDTH,
        height: TRAY_PIN_TIP_HEIGHT,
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
          const icon = document.querySelector('.title-icon');
          const shell = document.querySelector('.shell');
          const btn = document.getElementById('openSettings');
          const checkBox = document.querySelector('.check-box');
          const checkRow = document.getElementById('dontShowRow');
          const checkInput = document.getElementById('dontShowInput');
          const card = document.querySelector('.card');
          const imgs = [...document.querySelectorAll('.tray-pin-anim-stage img')];
          const restingImg = document.querySelector('.tray-pin-anim-flyout .tray-pin-anim-tile.is-source img');
          const stage = document.querySelector('.tray-pin-anim-stage');
          const sourceTile = document.querySelector('.tray-pin-anim-tile.is-source');
          const dragIcon = document.querySelector('.tray-pin-anim-drag');
          const flyout = document.querySelector('.tray-pin-anim-flyout');
          const sourceCs = sourceTile ? getComputedStyle(sourceTile) : null;
          const dragCs = dragIcon ? getComputedStyle(dragIcon) : null;
          const sourceRect = sourceTile ? sourceTile.getBoundingClientRect() : null;
          const flyoutRect = flyout ? flyout.getBoundingClientRect() : null;
          const shellCs = shell ? getComputedStyle(shell) : null;
          const iconCs = icon ? getComputedStyle(icon) : null;
          return {
            titleText: title ? title.textContent : '',
            titleColor: title ? getComputedStyle(title).color : '',
            cardBg: card ? getComputedStyle(card).backgroundImage : '',
            shellPad: shellCs ? [
              parseFloat(shellCs.paddingTop),
              parseFloat(shellCs.paddingRight),
              parseFloat(shellCs.paddingBottom),
              parseFloat(shellCs.paddingLeft)
            ] : [],
            iconViewBox: icon ? icon.getAttribute('viewBox') : '',
            iconSize: iconCs ? [parseFloat(iconCs.width), parseFloat(iconCs.height)] : [],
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
            hasRestingIconInFlyout: !!restingImg,
            stageReady: stage ? stage.classList.contains('is-ready') : false,
            stageVisible: stage ? getComputedStyle(stage).visibility === 'visible' : false,
            sourceOnTopRow: sourceRect && flyoutRect
              ? (sourceRect.top - flyoutRect.top) < (sourceRect.height + 4)
              : false,
            sourceBg: sourceCs ? sourceCs.backgroundColor : '',
            sourceBorder: sourceCs ? sourceCs.borderTopWidth : '',
            dragBg: dragCs ? dragCs.backgroundColor : '',
            dragBorder: dragCs ? dragCs.borderTopWidth : ''
          };
        })()`);
        if (info.titleText.includes('Mantén CyberViewer') && info.allImgsLoaded && info.stageReady && lastResizedHeight >= 340) {
          break;
        }
      }

      assert.match(info.titleText, /CyberViewer/, `${theme}: title names CyberViewer`);
      assert.ok(info.shellPad.every((pad) => pad >= 44),
        `${theme}: shell padding protects box-shadow (${info.shellPad.join(',')})`);
      assert.equal(info.stageReady, true, `${theme}: animation waits for the decoded icon`);
      assert.equal(info.stageVisible, true, `${theme}: animation stage is visible once ready`);
      assert.ok(info.iconViewBox.startsWith('-120 -120'), `${theme}: icon viewBox prevents border clipping (${info.iconViewBox})`);
      assert.deepEqual(info.iconSize, [24, 24], `${theme}: icon size is 24x24px`);
      assert.equal(info.hasCaret, true, `${theme}: inline caret badge present`);
      assert.equal(info.hasEscChip, false, `${theme}: no Esc chip`);
      assert.equal(info.dontShowVisible, true, `${theme}: don't-show row visible in automatic mode`);
      assert.equal(info.dontShowChecked, true, `${theme}: don't-show checked by default in automatic mode`);
      assert.equal(info.imgCount, 3, `${theme}: all 3 animation icons present`);
      assert.equal(info.allImgsLoaded, true, `${theme}: all 3 animation icons loaded`);
      assert.equal(info.hasRestingIconInFlyout, true, `${theme}: resting icon lives inside flyout`);
      assert.equal(info.sourceOnTopRow, true, `${theme}: resting icon sits in the flyout top row`);
      assert.equal(info.sourceBg, 'rgba(0, 0, 0, 0)', `${theme}: source cell has no highlight background`);
      assert.equal(info.sourceBorder, '0px', `${theme}: source cell has no highlight border`);
      assert.equal(info.dragBg, 'rgba(0, 0, 0, 0)', `${theme}: dragged icon has no tile background`);
      assert.equal(info.dragBorder, '0px', `${theme}: dragged icon has no accent border`);
      assert.ok(lastResizedHeight >= 340, `${theme}: reported card height (${lastResizedHeight})`);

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

      // Lightest accent tints (amber, green, silver) must settle to AA white-ink fills.
      if (theme === 'cyberviewer' || theme === 'light') {
        for (const [name, hex] of [['amber', '#ffae00'], ['green', '#a8ff3e'], ['silver', '#c9c9c9']]) {
          const effective = theme === 'light' ? boot.lightAccentBase(hex) : boot.normalizeAccent(hex);
          const expectedRgb = parseColorChannels(withReadableWhiteText(effective));
          win.webContents.send('tray-pin-tip-state', {
            lang: 'en',
            theme,
            accent: hex,
            automatic: true
          });
          let tintInfo = null;
          for (let attempt = 0; attempt < 30; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 40));
            tintInfo = await win.webContents.executeJavaScript(`(() => {
              const btn = document.getElementById('openSettings');
              const checkBox = document.querySelector('.check-box');
              return {
                btnBg: getComputedStyle(btn).backgroundColor,
                btnColor: getComputedStyle(btn).color,
                checkBg: getComputedStyle(checkBox).backgroundColor,
                checkColor: getComputedStyle(checkBox).color
              };
            })()`);
            if (closeRgb(parseColorChannels(tintInfo.btnBg), expectedRgb) &&
                closeRgb(parseColorChannels(tintInfo.checkBg), expectedRgb)) {
              break;
            }
          }
          assert.equal(tintInfo.btnColor, 'rgb(255, 255, 255)', `${theme}/${name}: white button ink`);
          assert.equal(tintInfo.checkColor, 'rgb(255, 255, 255)', `${theme}/${name}: white checkbox ink`);
          const tBtnRatio = contrastRatio(white, parseColorChannels(tintInfo.btnBg));
          const tCheckRatio = contrastRatio(white, parseColorChannels(tintInfo.checkBg));
          assert.ok(tBtnRatio >= 4.5, `${theme}/${name}: button contrast ${tBtnRatio.toFixed(2)}:1 < 4.5:1 (${tintInfo.btnBg})`);
          assert.ok(tCheckRatio >= 4.5, `${theme}/${name}: checkbox contrast ${tCheckRatio.toFixed(2)}:1 < 4.5:1 (${tintInfo.checkBg})`);
        }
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
        // Verify failed Windows Settings launch displays #errorBanner and resizes taller
        const preErrorHeight = lastResizedHeight;
        ipcMain.handleOnce('tray-pin-tip:open-settings', () => ({ success: false, error: 'simulated' }));
        await win.webContents.executeJavaScript('document.getElementById("openSettings").click()');
        let errState = null;
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 40));
          errState = await win.webContents.executeJavaScript(`(() => {
            const banner = document.getElementById('errorBanner');
            const btn = document.getElementById('openSettings');
            return {
              hidden: banner ? banner.hidden : true,
              text: banner ? banner.textContent.trim() : '',
              btnDisabled: btn ? btn.disabled : true
            };
          })()`);
          if (!errState.hidden && errState.text.length > 0 && !errState.btnDisabled && lastResizedHeight > preErrorHeight) {
            break;
          }
        }
        assert.equal(errState.hidden, false, 'error banner shown when openSettings fails');
        assert.ok(errState.text.length > 0, 'error banner shows localized message');
        assert.equal(errState.btnDisabled, false, 'openSettings button re-enabled after error');
        assert.ok(lastResizedHeight > preErrorHeight, `height grew after error banner (${preErrorHeight} -> ${lastResizedHeight})`);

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

    console.log('PASS standalone tray pin tip polish, light tints, error banner, and Escape dismissal:', JSON.stringify(results));
    app.exit(0);
  }).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}
