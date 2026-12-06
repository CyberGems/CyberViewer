const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const trayMenuJs = fs.readFileSync(path.join(root, 'js', 'tray-menu.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const locales = path.join(root, 'i18n', 'locales');

function readDefaultHotkey() {
  const match = mainJs.match(/const DEFAULT_TOGGLE_HOTKEY = '([^']+)'/);
  assert.ok(match, 'main.js must declare DEFAULT_TOGGLE_HOTKEY');
  return match[1];
}

describe('global toggle hotkey announcements', () => {
  it('declares one default in the main process', () => {
    const chord = readDefaultHotkey();
    assert.match(chord, /^(?:Ctrl|Alt|Shift|Win)(?:\+(?:Ctrl|Alt|Shift|Win))*\+[A-Za-z0-9]$/);
  });

  it('does not keep a second default in the tray menu', () => {
    // renderView only runs from the IPC handler, so a literal here could only
    // drift from the real value without ever being painted.
    assert.doesNotMatch(
      trayMenuJs,
      /^\s*shortcut: '[^']+'/m,
      'js/tray-menu.js must start with an empty shortcut and read the value from the main process'
    );
  });

  it('lists the global chord on the shortcut sheet', () => {
    const chord = readDefaultHotkey();
    const parts = chord.split('+');
    const row = parts.map((part) => `<kbd>${part}</kbd>`).join('');
    assert.ok(
      html.includes(row),
      `the shortcut sheet must show ${chord} as ${row}`
    );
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
    // buildTrayMenuState sends resolveToggleHotkey(...), so the value the menu
    // prints and the value the sheet lists cannot drift apart.
    assert.match(trayMenuJs, /currentState\.shortcut/);
    assert.match(mainJs, /shortcut: resolveToggleHotkey\(/);
  });
});
