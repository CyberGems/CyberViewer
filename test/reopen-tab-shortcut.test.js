'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');

function sliceBetween(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} should be present`);
  const end = text.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} should follow ${startMarker}`);
  return text.slice(start, end);
}

const mainMenu = sliceBetween(html, '<div id="main-menu"', '<button class="win-btn');
const shortcutsSheet = sliceBetween(html, '<section id="shortcuts-popover"', '<button type="button" class="win-btn" id="btn-config"');

// The reopen-tab chord in the main menu, the same chord in the shortcut
// sheet, and the icon that marks the menu item. Modifier glyphs (⇧, ⌘…) are
// rejected suite-wide by the shared shortcut guard, so nothing here scans for
// them any more.
describe('reopen-tab shortcut', () => {
  it('labels the reopen-tab menu item as Ctrl+Shift+T', () => {
    const item = mainMenu.match(/<button[^>]*data-action="reopen-tab"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(item, 'main menu should offer reopening a closed tab');
    const shortcut = item[0].match(/<span class="menu-shortcut">([^<]*)<\/span>/);
    assert.ok(shortcut, 'the reopen item should show its shortcut');
    assert.equal(shortcut[1].trim(), 'Ctrl+Shift+T');
  });

  it('labels the reopen-tab sheet row as Ctrl+Shift+T', () => {
    const row = shortcutsSheet.match(/<dt>((?:(?!<\/dt>)[\s\S])*?)<\/dt><dd data-i18n="tabs_reopen"/);
    assert.ok(row, 'shortcut sheet should list reopening a closed tab');
    const keys = [...row[1].matchAll(/<kbd>([^<]*)<\/kbd>/g)].map(m => m[1].trim());
    assert.equal(keys.join('+'), 'Ctrl+Shift+T');
  });

  it('gives the reopen-tab menu item a leading icon', () => {
    assert.match(appJs, /tabs_reopen:\s*'restore'/);
    assert.match(appJs, /'restore':\s*'<path/);
  });
});
