'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');

// A modifier must be spelled out (Ctrl, Shift, Alt, Win/Cmd, CapsLock). Glyphs
// such as ⇧ or ⌘ read like part of the key that follows them, so shortcut
// surfaces reject them in both literal and entity form (&#8679; and friends).
const MODIFIER_GLYPHS = ['\u21E7', '\u2318', '\u2325', '\u2303', '\u21EA', '\u2387'];

function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

function sliceBetween(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} should be present`);
  const end = text.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} should follow ${startMarker}`);
  return text.slice(start, end);
}

const mainMenu = sliceBetween(html, '<div id="main-menu"', '<button class="win-btn');
const shortcutsSheet = sliceBetween(html, '<section id="shortcuts-popover"', '<button type="button" class="win-btn" id="btn-config"');

function assertNoModifierGlyphs(labels, surface) {
  for (const label of labels) {
    const text = decodeEntities(label).trim();
    for (const glyph of MODIFIER_GLYPHS) {
      const code = 'U+' + glyph.codePointAt(0).toString(16).toUpperCase();
      assert.ok(
        !text.includes(glyph),
        `${surface} must spell modifiers out, found ${code} in "${text}"`
      );
    }
  }
}

describe('shortcut modifier labels', () => {
  it('spells modifiers out in every main-menu shortcut', () => {
    const labels = [...mainMenu.matchAll(/<span class="menu-shortcut">([^<]*)<\/span>/g)].map(m => m[1]);
    assert.ok(labels.length > 0, 'main menu should declare shortcuts');
    assertNoModifierGlyphs(labels, 'the main menu');
  });

  it('spells modifiers out in every shortcut-sheet key combo', () => {
    const combos = [...shortcutsSheet.matchAll(/<dt>([\s\S]*?)<\/dt>/g)].map(m => m[1]);
    assert.ok(combos.length > 0, 'shortcut sheet should declare key combos');
    assertNoModifierGlyphs(combos, 'the shortcut sheet');
  });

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
