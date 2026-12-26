const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const trayMenuJs = fs.readFileSync(path.join(root, 'js', 'tray-menu.js'), 'utf8');
const trayPreloadJs = fs.readFileSync(path.join(root, 'tray-preload.js'), 'utf8');
const trayMenuHtml = fs.readFileSync(path.join(root, 'tray-menu.html'), 'utf8');
const trayMenuCss = fs.readFileSync(path.join(root, 'css', 'tray-menu.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const trayTooltipJs = fs.readFileSync(path.join(root, 'lib', 'tray-tooltip.js'), 'utf8');
const uiI18n = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));
const suite = JSON.parse(fs.readFileSync(path.join(root, 'assets', 'suite', 'suite.json'), 'utf8'));

describe('suite-standard tray popup wiring', () => {
  it('keeps the full suite channel contract in the preload bridge', () => {
    for (const channel of [
      'tray-menu-state', 'tray-menu-show', 'tray-menu-reset', 'tray-menu-action',
      'tray-menu-ready', 'tray-menu-hide', 'tray-menu-request-state'
    ]) {
      assert.ok(trayPreloadJs.includes(`'${channel}'`), `missing channel ${channel}`);
    }
    for (const method of ['onState', 'onShow', 'onReset', 'action', 'ready', 'hide', 'requestState']) {
      assert.ok(trayPreloadJs.includes(`${method}:`), `missing bridge method ${method}`);
    }
  });

  it('renders the main card and side-by-side flyouts for recents, help, and suite', () => {
    for (const id of ['flyoutRecents', 'flyoutHelp', 'flyoutSuite']) {
      assert.match(trayMenuHtml, new RegExp(`id="${id}"`));
    }
    assert.match(trayMenuJs, /localAction: 'recents'/);
    assert.match(trayMenuJs, /localAction: 'help'/);
    assert.match(trayMenuJs, /localAction: 'suite'/);
    assert.match(trayMenuJs, /function resetToMain\(\)/);
  });

  it('dispatches every popup action in main.js', () => {
    for (const action of [
      'quit', 'show', 'hide', 'open-file', 'settings', 'about-modal', 'check-updates',
      'help-pin', 'help-shortcuts', 'help-docs', 'help-faq', 'help-changelog', 'help-website', 'help-donate',
      'help-report-issue', 'help-copy-diagnostics',
      'suite-app', 'suite-view-all', 'suite-home', 'open-recent', 'clear-recent'
    ]) {
      assert.match(mainJs, new RegExp(`action === '${action}'`), `missing action ${action}`);
    }
  });

  it('loads the popup window frameless, transparent, and prewarmed from createTray', () => {
    assert.match(mainJs, /function ensureTrayMenuWin\(\)/);
    assert.match(mainJs, /loadTrayMenuDocument\(menuWin, path\.join\(__dirname, 'tray-menu\.html'\)/);
    assert.match(mainJs, /trayMenuLoad\?\.cancel\(\)/);
    assert.match(mainJs, /preload: path\.join\(__dirname, 'tray-preload\.js'\)/);
    const createTrayStart = mainJs.indexOf('function createTray()');
    const hotkeyStart = mainJs.indexOf('Global toggle hotkey', createTrayStart);
    assert.ok(createTrayStart >= 0 && hotkeyStart > createTrayStart);
    const createTray = mainJs.slice(createTrayStart, hotkeyStart);
    assert.match(createTray, /ensureTrayMenuWin\(\)/);
    assert.match(createTray, /showCustomTrayMenu\(bounds\)/);
  });

  it('serves recent image thumbnails through the cvlocal protocol', () => {
    assert.match(trayMenuHtml, /img-src[^"]*cvlocal:/);
    assert.match(mainJs, /toMediaUrl\(filePath\)/);
  });

  it('ships the complete suite data with icons for every app', () => {
    assert.equal(suite.count, 10);
    assert.equal(Array.isArray(suite.apps) && suite.apps.length, 10);
    for (const app of suite.apps) {
      assert.ok(app.slug && app.site, `app ${app.slug} missing site`);
      assert.ok(
        fs.existsSync(path.join(root, 'assets', 'suite', `${app.slug}.png`)),
        `missing icon for ${app.slug}`
      );
    }
  });

  it('excludes CyberViewer itself from the suite view items', () => {
    assert.match(trayMenuJs, /slug !== 'cyberviewer'/);
  });

  it('formats the tooltip as brand plus toggle shortcut', () => {
    assert.match(mainJs, /require\('\.\/lib\/tray-tooltip'\)/);
    assert.match(trayTooltipJs, /function formatTrayTooltip\(/);
    assert.match(trayTooltipJs, /CyberViewer · \$\{clean\}/);
  });

  it('gates suite suggestions behind showSuiteRecommendations in tray and About', () => {
    assert.match(mainJs, /showSuiteRecommendations: s\.showSuiteRecommendations !== false/);
    assert.match(trayMenuJs, /showSuiteRecommendations !== false/);
    assert.match(appJs, /showSuiteRecommendations !== false/);
    assert.ok(html.includes('id="cfg-suite-recs"'));
    assert.match(html, /data-i18n="suite_recommendations"/);
    assert.ok(uiI18n.en.suite_recommendations);
    assert.ok(uiI18n.es.suite_recommendations);
    assert.ok(uiI18n.en.suite_recommendations_desc);
    assert.ok(uiI18n.es.suite_recommendations_desc);
  });

  it('shows the three most recent files in the main card and folds the rest into the flyout', () => {
    assert.match(trayMenuJs, /const MAIN_RECENTS_LIMIT = 3;/);
    assert.match(trayMenuJs, /recents\.slice\(0, MAIN_RECENTS_LIMIT\)/);
    assert.match(trayMenuJs, /if \(recents\.length > MAIN_RECENTS_LIMIT\)/);
    assert.match(trayMenuJs, /recents\.length <= MAIN_RECENTS_LIMIT/);
    assert.match(trayMenuJs, /recents\.length > MAIN_RECENTS_LIMIT\) \? measureCardHeight/);
  });

  it('renders app-style tooltip bubbles instead of native titles', () => {
    assert.doesNotMatch(trayMenuJs, /btn\.title =/);
    assert.match(trayMenuJs, /dataset\.tooltip = def\.title/);
    assert.match(trayMenuJs, /headEl\.dataset\.tooltip = t\('about'\)/);
    assert.match(trayMenuCss, /\[data-tooltip\]::after/);
    assert.match(trayMenuCss, /\.head\[data-tooltip\]::after/);
  });

  it('keeps the exit icon red on hover instead of the accent color', () => {
    assert.match(trayMenuCss, /\.item\.item-danger:hover \.item-ico\s*\{[\s\S]*?color:\s*var\(--status-danger-strong\)/);
  });

  it('colors the donate heart red and uses the diamond for the website link', () => {
    assert.match(trayMenuCss, /\.item\.item-donate:hover \.item-ico\s*\{[\s\S]*?color:\s*var\(--status-danger-strong\)/);
    const helpStart = trayMenuJs.indexOf('function renderHelpView()');
    const suiteStart = trayMenuJs.indexOf('function renderSuiteView()');
    assert.ok(helpStart >= 0 && suiteStart > helpStart);
    const helpView = trayMenuJs.slice(helpStart, suiteStart);
    assert.match(helpView, /action: 'help-donate', icon: 'heart', label: t\('donate'\), donate: true/);
    assert.match(helpView, /action: 'help-website', icon: 'diamond'/);
    assert.doesNotMatch(trayMenuJs, /icon: 'globe'/);
  });

  it('backs recent thumbnails with a checkerboard plate and border', () => {
    assert.match(trayMenuCss, /\.item-img\s*\{[\s\S]*?background-image: conic-gradient/);
    assert.match(trayMenuCss, /\.item-img\s*\{[\s\S]*?background-clip: padding-box/);
    assert.match(trayMenuCss, /\.item-img\s*\{[\s\S]*?border: 1px solid/);
  });

  it('does not count the tray popup as an app window on window-all-closed', () => {
    const start = mainJs.indexOf("app.on('window-all-closed'");
    assert.ok(start >= 0);
    const handler = mainJs.slice(start, mainJs.indexOf('});', start));
    assert.match(handler, /w !== trayMenuWin/);
  });
});
