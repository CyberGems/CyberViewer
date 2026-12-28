'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const trayCss = read('css/tray-menu.css');
const trayHtml = read('tray-menu.html');
const mainJs = read('main.js');

test('the tray document receives the appearance before it paints', () => {
  assert.match(trayHtml, /<script src="js\/theme-boot\.js"><\/script>\s*<link rel="stylesheet" href="css\/tray-menu\.css">/,
    'theme-boot runs before the tray stylesheet');
  assert.match(mainJs, /loadTrayMenuDocument\(menuWin,[\s\S]*?\{ theme: appearanceThemeName\(\), accent: appearanceAccent\(\) \}/);
  assert.match(mainJs, /function appearanceThemeName\(\)/);
  assert.match(mainJs, /function appearanceAccent\(\)/);
});

test('a changed theme drops the cached tray window', () => {
  assert.match(mainJs, /newSettings\.appearanceTheme !== prevAppearance\.theme \|\| newSettings\.accentColor !== prevAppearance\.accent/);
  assert.match(mainJs, /if \(trayMenuWin && !trayMenuWin\.isDestroyed\(\)\) trayMenuWin\.destroy\(\);/);
});

test('the tray palette ships a block for every appearance theme', () => {
  assert.match(trayCss, /^:root \{/m);
  assert.match(trayCss, /html\[data-theme='gray'\] \{/);
  assert.match(trayCss, /html\[data-theme='light'\] \{[\s\S]*?--tint-rgb: 15, 23, 42;/);
  // The light card must be pale and the text dark, not the other way round.
  assert.match(trayCss, /html\[data-theme='light'\] \{[\s\S]*?--text-main: #1f2733;/);
  assert.match(trayCss, /html\[data-theme='light'\] \{[\s\S]*?rgba\(255, 255, 255, 0\.98\)/);
});

test('the gray tray palettes neutralise their status colours', () => {
  const grayMenu = trayCss.match(/html\[data-theme='gray'\] \{([\s\S]*?)\n\}/);
  assert.ok(grayMenu, 'gray tray block not found');
  for (const token of ['--status-ok', '--status-info', '--status-danger', '--status-danger-strong']) {
    const match = grayMenu[1].match(new RegExp(token.replace(/-/g, '\\-') + ':\\s*#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2});', 'i'));
    assert.ok(match, `${token} not defined in the gray tray theme`);
    assert.equal(match[1], match[2], `${token} should be neutral`);
    assert.equal(match[2], match[3], `${token} should be neutral`);
  }
  const tipCss = read('css/tray-pin-tip.css');
  const grayTip = tipCss.match(/html\[data-theme='gray'\] \{([\s\S]*?)\n\}/);
  assert.ok(grayTip, 'gray pin-tip block not found');
  const danger = grayTip[1].match(/--status-danger:\s*#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2});/i);
  assert.ok(danger, '--status-danger not defined in the gray pin-tip theme');
  assert.equal(danger[1], danger[2], '--status-danger should be neutral');
  assert.equal(danger[2], danger[3], '--status-danger should be neutral');
});

test('the tray palette follows the accent and the theme tint', () => {
  assert.match(trayCss, /--accent: var\(--cyber-accent-ink/);
  assert.match(trayCss, /color-scheme: var\(--cyber-color-scheme, dark\)/);
  // Overlays follow the theme tint instead of assuming a dark surface. The
  // only remaining white is the light card surface itself.
  assert.match(trayCss, /background: rgba\(var\(--tint-rgb\), 0\.05\)/);
  assert.match(trayCss, /conic-gradient\(rgba\(var\(--tint-rgb\), 0\.08\)/);
  assert.equal((trayCss.match(/rgba\(255, 255, 255/g) || []).length, 1);
});

test('the tray tooltip bubble follows the theme surface', () => {
  // The bubble used to be hardcoded dark, so light theme drew dark ink on it.
  assert.match(trayCss, /--tooltip-rgb: 2, 6, 17;/);
  assert.match(trayCss, /html\[data-theme='light'\] \{[\s\S]*?--tooltip-rgb: 250, 251, 253;/);
  assert.match(trayCss, /\[data-tooltip\]::after \{[\s\S]*?background: rgba\(var\(--tooltip-rgb\), 0\.97\);/);
  assert.match(trayCss, /\[data-tooltip\]::after \{[\s\S]*?color: var\(--text-main\);/);
  assert.match(trayCss, /\[data-tooltip\]::after \{[\s\S]*?box-shadow: var\(--tooltip-shadow\);/);
  assert.doesNotMatch(trayCss, /\[data-tooltip\]::after \{[\s\S]*?rgba\(2, 6, 17/);
});

test('the tray document carries the shape tokens it uses', () => {
  // It does not load app.css, so the scale has to be declared here too.
  assert.match(trayCss, /--radius-sm: 6px;/);
  assert.match(trayCss, /--radius-md: 8px;/);
  assert.match(trayCss, /--disabled-opacity: 0\.38;/);
});
