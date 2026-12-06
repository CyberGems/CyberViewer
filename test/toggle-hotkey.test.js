const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const trayMenuJs = fs.readFileSync(path.join(root, 'js', 'tray-menu.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const trayHtml = fs.readFileSync(path.join(root, 'tray-menu.html'), 'utf8');
const locales = path.join(root, 'i18n', 'locales');
const hotkey = require('../lib/hotkey');

describe('global toggle hotkey single source', () => {
  it('declares the default once, in lib/hotkey.js', () => {
    assert.match(hotkey.DEFAULT_HOTKEY, /^(?:Ctrl|Alt|Shift|Win)(?:\+(?:Ctrl|Alt|Shift|Win))*\+[A-Za-z0-9]$/);
    // The literal may survive only as the renderer's defensive fallback, on the
    // line that binds the module; every other use must go through it.
    const literal = `'${hotkey.DEFAULT_HOTKEY}'`;
    const appLines = appJs.split('\n').filter((line) => line.includes(literal));
    assert.equal(appLines.length, 1, `js/app.js should keep one fallback, found ${appLines.length}`);
    assert.match(appLines[0], /CVHotkey\.DEFAULT_HOTKEY \|\|/, 'the fallback must sit next to the module binding');
    assert.equal(
      mainJs.split(literal).length - 1,
      0,
      'main.js must read the default from lib/hotkey.js'
    );
  });

  it('resolves an empty setting to the default and disabled to nothing', () => {
    assert.equal(hotkey.resolve(''), hotkey.DEFAULT_HOTKEY);
    assert.equal(hotkey.resolve(null), hotkey.DEFAULT_HOTKEY);
    assert.equal(hotkey.resolve('   '), hotkey.DEFAULT_HOTKEY);
    assert.equal(hotkey.resolve('Ctrl+Alt+K'), 'Ctrl+Alt+K');
    assert.equal(hotkey.resolve('disabled'), '');
    assert.equal(hotkey.isDisabled('disabled'), true);
    assert.equal(hotkey.isDisabled(''), false);
  });

  it('loads the module before the scripts that read it', () => {
    for (const [name, markup] of [['CyberViewer.html', html], ['tray-menu.html', trayHtml]]) {
      const moduleIndex = markup.indexOf('lib/hotkey.js');
      assert.ok(moduleIndex >= 0, `${name} must load lib/hotkey.js`);
      const consumer = name === 'CyberViewer.html' ? 'js/app.js' : 'js/tray-menu.js';
      assert.ok(
        moduleIndex < markup.indexOf(consumer),
        `${name} must load lib/hotkey.js before ${consumer}`
      );
    }
  });

  it('does not keep a second default in the tray menu', () => {
    assert.doesNotMatch(trayMenuJs, /^\s*shortcut: '[^']+'/m);
  });

  it('lists the global chord on the shortcut sheet', () => {
    const row = hotkey.DEFAULT_HOTKEY.split('+').map((part) => `<kbd>${part}</kbd>`).join('');
    assert.ok(html.includes(row), `the shortcut sheet must show ${row}`);
  });

  it('translates the sheet label in every shipped language', () => {
    const codes = fs
      .readdirSync(locales)
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.replace(/\.json$/, ''));
    assert.ok(codes.length >= 6, `expected six catalogs, found ${codes.length}`);
    for (const code of codes) {
      const data = JSON.parse(fs.readFileSync(path.join(locales, `${code}.json`), 'utf8'));
      const ui = data.ui || data;
      assert.equal(
        typeof ui.shortcuts_global_hotkey,
        'string',
        `${code}.json must translate shortcuts_global_hotkey`
      );
      assert.ok(ui.shortcuts_global_hotkey.trim().length > 0, `${code}.json must not be empty`);
    }
  });

  it('resolves the tray menu chord from the same default', () => {
    assert.match(trayMenuJs, /currentState\.shortcut/);
    assert.match(mainJs, /shortcut: resolveToggleHotkey\(/);
  });
});
