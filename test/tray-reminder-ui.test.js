'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const tip = require('../lib/tray-pin-tip');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const tipHtml = fs.readFileSync(path.join(root, 'tray-pin-tip.html'), 'utf8');
const tipPreload = fs.readFileSync(path.join(root, 'tray-pin-preload.js'), 'utf8');
const tipJs = fs.readFileSync(path.join(root, 'js', 'tray-pin-tip.js'), 'utf8');
const tipCss = fs.readFileSync(path.join(root, 'css', 'tray-pin-tip.css'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
const bootJs = fs.readFileSync(path.join(root, 'js', 'theme-boot.js'), 'utf8');

function loadThemeBoot() {
  const properties = new Map();
  const win = {
    location: { search: '' },
    localStorage: { getItem: () => null }
  };
  const sandbox = {
    window: win,
    document: {
      documentElement: {
        setAttribute: () => {},
        style: { setProperty: (k, v) => properties.set(k, v), removeProperty: (k) => properties.delete(k) }
      },
      querySelector: () => null
    },
    RegExp,
    decodeURIComponent,
    Number,
    Math,
    String,
    Object,
    Array,
    parseInt
  };
  vm.runInNewContext(bootJs, sandbox, { filename: 'theme-boot.js' });
  return win.CVThemeBoot;
}

describe('tray pin tip pure helpers', () => {
  it('remembers dismissal only for automatic tips when checked and not already seen', () => {
    assert.equal(tip.shouldRememberDismissal(true, true, false), true);
    assert.equal(tip.shouldRememberDismissal(true, false, false), false);
    assert.equal(tip.shouldRememberDismissal(false, true, false), false);
    assert.equal(tip.shouldRememberDismissal(true, true, true), false);
  });

  it('computes and clamps bottom-right work-area bounds', () => {
    assert.equal(tip.resolvePinTipHeight('abc'), tip.TRAY_PIN_TIP_HEIGHT);
    assert.equal(tip.resolvePinTipHeight(290.6), 291);
    assert.equal(tip.clampPinTipHeight(120, 900), tip.TRAY_PIN_TIP_MIN_HEIGHT);
    assert.equal(tip.clampPinTipHeight(999, 500), 500 - tip.TRAY_PIN_TIP_WORK_AREA_SLACK);

    const bounds = tip.computeTrayPinTipBounds({ x: 100, y: 50, width: 1920, height: 1040 }, 400);
    assert.deepEqual(bounds, {
      x: 100 + 1920 - tip.TRAY_PIN_TIP_WIDTH - tip.TRAY_PIN_TIP_MARGIN + tip.TRAY_PIN_TIP_PAD_X,
      y: 50 + 1040 - 400 - tip.TRAY_PIN_TIP_MARGIN + tip.TRAY_PIN_TIP_PAD_BOTTOM,
      width: tip.TRAY_PIN_TIP_WIDTH,
      height: 400
    });
    assert.equal(tip.TRAY_PIN_TIP_MARGIN, 0);
    assert.equal(tip.TRAY_PIN_TIP_PAD_X, 44);
    assert.equal(tip.TRAY_PIN_TIP_PAD_Y, 88);
  });

  it('picks tray center anchor first, then cursor, then null', () => {
    assert.deepEqual(tip.pickTrayPinTipAnchor({ x: 10, y: 20, width: 30, height: 40 }, { x: 1, y: 2 }), { x: 25, y: 40 });
    assert.deepEqual(tip.pickTrayPinTipAnchor({ x: 0, y: 0, width: 0, height: 0 }, { x: 500, y: 600 }), { x: 500, y: 600 });
    assert.equal(tip.pickTrayPinTipAnchor(null, null), null);
  });

  it('keeps #ffffff text at >= 4.5:1 across all 3 themes and all 10 tints', () => {
    const boot = loadThemeBoot();
    const tints = [
      '#00d4ff', '#4d8dff', '#b967ff', '#e467a6', '#ffadbb',
      '#ff5757', '#d67c5c', '#ffae00', '#a8ff3e', '#c9c9c9'
    ];
    const white = [255, 255, 255];
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      for (const accent of tints) {
        const effective = theme === 'light' ? boot.lightAccentBase(accent) : boot.normalizeAccent(accent);
        const fill = tip.withReadableWhiteText(effective);
        assert.match(fill, /^#[0-9a-f]{6}$/i, `invalid fill for ${theme}/${accent}: ${fill}`);
        const ratio = tip.contrastRatio(white, tip.parseColorChannels(fill));
        assert.ok(ratio >= 4.5, `${theme}/${accent} (${effective} -> ${fill}) contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
      }
    }
    assert.equal(tip.withReadableWhiteText('invalid'), '#0e7490');
  });
});

describe('standalone tray pin tip window architecture', () => {
  it('removes the integrated modal from CyberViewer.html and css/app.css', () => {
    assert.doesNotMatch(html, /id="modal-tray-pin"/);
    assert.doesNotMatch(html, /tray-pin-hero/);
    assert.doesNotMatch(html, /tray-pin-steps/);
    assert.doesNotMatch(css, /\.tray-pin-modal-box\s*\{/);
    assert.doesNotMatch(css, /\.tray-pin-anim-stage\s*\{/);
  });

  it('ships the suite-standard standalone window without hero box, steps or Esc chip', () => {
    assert.match(tipHtml, /<script src="js\/theme-boot\.js"><\/script>\s*<link rel="stylesheet" href="css\/tray-pin-tip\.css">/);
    for (const id of ['title', 'close', 'body', 'bodyPrefix', 'bodySuffix', 'errorBanner', 'dontShowRow', 'dontShowInput', 'dontShowText', 'gotIt', 'openSettings']) {
      assert.match(tipHtml, new RegExp(`id="${id}"`), `missing #${id} in tray-pin-tip.html`);
    }
    assert.match(tipHtml, /class="title-icon" viewBox="-120 -120 12358 12356" width="24" height="24"/);
    assert.match(tipCss, /\.shell\s*\{[\s\S]*?padding:\s*44px;/);
    assert.match(tipCss, /\.title-icon\s*\{[\s\S]*?width:\s*24px;[\s\S]*?height:\s*24px;[\s\S]*?overflow:\s*visible;/);
    assert.match(tipHtml, /class="caret-badge"/);
    assert.match(tipHtml, /class="tray-pin-anim-stage"/);
    assert.match(tipHtml, /class="tray-pin-anim-tile is-source">\s*<img src="assets\/icon\.png"/);
    assert.doesNotMatch(tipHtml, /tray-pin-hero|tray-pin-steps|btn-key-hint|>Esc</);
    assert.match(tipPreload, /exposeInMainWorld\('trayPinTip'/);
    assert.match(tipJs, /Escape/);
  });

  it('themes all three appearances with white ink on the primary button and checked checkbox', () => {
    assert.match(tipCss, /^:root \{/m);
    assert.match(tipCss, /html\[data-theme='gray'\] \{/);
    assert.match(tipCss, /html\[data-theme='light'\] \{/);
    assert.match(tipCss, /\.btn-accent\s*\{[\s\S]*?background:\s*var\(--pin-primary-fill,[\s\S]*?color:\s*#ffffff;/);
    assert.match(tipCss, /\.check-input:checked \+ \.check-box\s*\{[\s\S]*?background:\s*var\(--pin-primary-fill,[\s\S]*?color:\s*#ffffff;/);
    assert.match(tipCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.tray-pin-anim-flyout/);
    assert.match(tipCss, /\.tray-pin-anim-stage:not\(\.is-ready\)\s*\{\s*visibility:\s*hidden;/);
    assert.match(tipCss, /\.tray-pin-anim-stage:not\(\.is-ready\)\s*\*\s*\{\s*animation-play-state:\s*paused;/);
    assert.match(tipJs, /warmAnimationIcon\(\);/);
    assert.match(tipCss, /\.tray-pin-anim-tile\.is-source\s*\{[^}]*background:\s*transparent;/);
    assert.doesNotMatch(tipCss, /\.tray-pin-anim-drag\s*\{[^}]*background:/);
  });

  it('keeps both action buttons on one row with suite icons and dismiss on the right', () => {
    assert.equal(tip.TRAY_PIN_TIP_CARD_WIDTH, 380);
    assert.match(tipCss, /\.card\s*\{[^}]*width:\s*380px;/);
    assert.match(tipCss, /\.actions\s*\{[^}]*flex-wrap:\s*nowrap;/);
    assert.match(tipCss, /\.btn\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/);
    assert.match(tipCss, /\.btn-icon\s*\{[^}]*width:\s*12px;[^}]*height:\s*12px;/);
    const settingsIndex = tipHtml.indexOf('id="openSettings"');
    const gotItIndex = tipHtml.indexOf('id="gotIt"');
    assert.ok(settingsIndex > -1 && gotItIndex > settingsIndex);
    const settingsMarkup = tipHtml.slice(settingsIndex, tipHtml.indexOf('id="openSettingsLabel"'));
    assert.match(settingsMarkup, /class="btn btn-ghost"/);
    assert.match(settingsMarkup, /class="btn-icon"/);
    assert.match(settingsMarkup, /<circle cx="12" cy="12" r="3"/);
    assert.doesNotMatch(settingsMarkup, /M18 13v6/);
    const gotItMarkup = tipHtml.slice(gotItIndex, tipHtml.indexOf('id="gotItLabel"'));
    assert.match(gotItMarkup, /class="btn btn-accent"/);
    assert.match(gotItMarkup, /class="btn-icon"/);
    assert.match(gotItMarkup, /M7 10v12/);
    assert.match(tipJs, /const gotItLabel = document\.getElementById\('gotItLabel'\);/);
    assert.match(tipJs, /gotItLabel\.textContent = t\('pinTipGotIt'\);/);
    assert.match(tipJs, /openSettingsLabel\.textContent = t\('pinTipOpenSettings'\);/);
  });

  it('fades the slot highlight out fully before it collapses', () => {
    const keyframes = tipCss.slice(tipCss.indexOf('@keyframes trayPinSlotGlow'));
    assert.match(keyframes, /^@keyframes trayPinSlotGlow\s*\{\s*0%,\s*35%\s*\{[^}]*border-color:\s*transparent;[^}]*opacity:\s*0;/);
    assert.match(keyframes, /93%\s*\{\s*width:\s*24px;[^}]*opacity:\s*0;/);
    assert.match(keyframes, /97%,\s*100%\s*\{[^}]*width:\s*0;[^}]*border-color:\s*transparent;[^}]*opacity:\s*0;/);
  });

  it('wires lifecycle, sandboxed preload, IPC, and renderer delegation cleanly', () => {
    assert.match(mainJs, /function showTrayPinTip\(/);
    assert.match(mainJs, /sandbox:\s*true/);
    assert.match(mainJs, /loadTrayMenuDocument\(tipWin,\s*path\.join\(__dirname,\s*'tray-pin-tip\.html'\)/);
    assert.match(mainJs, /if \(action === 'help-pin'\)\s*\{\s*showTrayPinTip\(\{ automatic: false \}\);\s*return;\s*\}/);
    assert.match(mainJs, /refreshTrayPinTip\(\);/);
    assert.match(mainJs, /w !== trayPinTipWin/);
    assert.match(preloadJs, /showTrayPinTip:/);
    assert.match(preloadJs, /onTrayPinTipDismissed:/);
    assert.match(appJs, /function openTrayPinReminder\(\{ automatic = false \} = \{\}\)/);
    assert.match(appJs, /window\.electronAPI\.showTrayPinTip\(\{ automatic: !!automatic \}\)/);
    assert.match(appJs, /function scheduleInitialTrayPinReminder\(\)\s*\{\s*if \(isTrayPinReminderDismissed\(\)\) return;/);
    assert.match(appJs, /function maybeShowPendingTrayPinReminder\(\)/);
    assert.match(appJs, /if \(\(!onboardingReplay \|\| \(nextTray && !prevTray\)\) && !isTrayPinReminderDismissed\(\)\)/);
    assert.match(appJs, /hasSeenTrayPinTip === true/);
    assert.match(appJs, /applySettings\(\);\s*await window\.CVWorkspace\.restore\(\);\s*scheduleInitialTrayPinReminder\(\);/);
    assert.match(appJs, /else maybeShowPendingTrayPinReminder\(\);/);
  });
});

describe('title bar and welcome banner visuals', () => {
  it('keeps the branding icon colored and adds a subtle hover glow', () => {
    assert.match(css, /\.logo-img\s*\{[\s\S]*?filter: none;/);
    assert.match(css, /\.logo:hover \.logo-img,[\s\S]*?filter: drop-shadow\(0 0 5px/);
  });

  it('uses the lucide Settings gear icon (same as CyberNotes) and removes duplicate welcome branding', () => {
    assert.match(html, /<svg class="win-ico titlebar-config-glyph"[\s\S]*?M12\.22 2h-\.44[\s\S]*?<circle cx="12" cy="12" r="3"\/><\/svg>/);
    assert.match(html, /<svg class="config-header-icon titlebar-config-glyph"[\s\S]*?M12\.22 2h-\.44[\s\S]*?<circle cx="12" cy="12" r="3"\/><\/svg>/);
    assert.doesNotMatch(html, /class="win-ico titlebar-config-glyph"[^>]*>&#9881;/);
    assert.doesNotMatch(html, /class="config-header-icon titlebar-config-glyph"[^>]*>&#9881;/);
    assert.doesNotMatch(html, /drop-brand/);
  });

  it('colors the Help donation icon with the danger accent', () => {
    assert.match(css, /\.menu-item\[data-action="help-donate"\] > \.menu-ico\s*\{[\s\S]*?color: var\(--cyber-accent2\)/);
  });
});
