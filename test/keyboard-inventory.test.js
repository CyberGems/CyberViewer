'use strict';

// Static layer of the Keyboard Everywhere pilot (see ../SUITE-KEYBOARD.md).
//
// This is an inventory and drift guard, not behavioral evidence: it proves
// the documented local shortcuts still exist at their dispatch sites in
// js/app.js and js/workspace.js, that no new same-line two-modifier local
// chord sneaks in, and that the main-process global hotkey registration
// wiring is present. Behavior (navigation, zoom/rotate, modal trap and
// restore, Escape layers) is exercised against the real Electron app in
// tests/e2e/keyboard.spec.js.
//
// Suite scope rule: local shortcuts use one modifier; two modifiers are
// reserved for system-wide hotkeys, except chords Windows or a platform
// convention fixes for that exact action. The three exemptions below are
// anchored so they cannot silently multiply; each names its convention.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const appSource = read('js/app.js');
const workspaceSource = read('js/workspace.js');
const mainSource = read('main.js');

const LOCAL_SHORTCUTS = [
  { chord: 'Escape (layered)', scope: 'app.js global handler', file: 'app', anchors: ["if (e.key === 'Escape' || e.key === 'Esc')", 'hideCustomContextMenu(true)', 'closeShortcutsPopover()', 'configSearchHasQuery()', 'clearConfigSearch();'] },
  { chord: 'Ctrl+L', scope: 'YouTube dialog', file: 'app', anchors: ["window.CVYouTube.openDialog()"] },
  { chord: 'Alt+M', scope: 'main menu', file: 'app', anchors: ["case 'm': e.preventDefault(); $('btn-menu').click(); return;"] },
  { chord: 'F1', scope: 'about', file: 'app', anchors: ["if (e.key === 'F1') { e.preventDefault(); $('btn-about').click(); return; }"] },
  { chord: '?', scope: 'shortcuts popover', file: 'app', anchors: ["setShortcutsPopoverOpen($('shortcuts-popover').hidden)"] },
  { chord: 'Ctrl+Z / Ctrl+Y', scope: 'image history undo/redo', file: 'app', anchors: ["key === 'z' || key === 'y'", "moveImageHistory(redo ? 'redo' : 'undo')"] },
  { chord: 'Space (video)', scope: 'play/pause', file: 'app', anchors: ['window.CVVideo.toggle()'] },
  { chord: 'ArrowLeft/Right (video)', scope: 'seek 5s', file: 'app', anchors: ['window.CVVideo.seekBy'] },
  { chord: 'M (video)', scope: 'mute', file: 'app', anchors: ['window.CVVideo.toggleMute()'] },
  { chord: '</> (video)', scope: 'playback rate', file: 'app', anchors: ['cyclePlaybackRate'] },
  { chord: 'Ctrl+O', scope: 'open file dialog', file: 'app', anchors: ['openImageDialog()'] },
  { chord: 'Alt+O', scope: 'open folder dialog', file: 'app', anchors: ['openFolderDialog()'] },
  { chord: 'Ctrl+F', scope: 'fullscreen', file: 'app', anchors: ['toggleFullscreen()'] },
  { chord: 'Ctrl+F (Settings)', scope: 'settings search field', file: 'app', anchors: ['focusConfigSearch();', 'isConfigHotkeyCapturing()'] },
  { chord: 'Ctrl+S', scope: 'save as dialog', file: 'app', anchors: ['showSaveAsDialog()'] },
  { chord: 'Ctrl+P', scope: 'print export modal', file: 'app', anchors: ['openPrintExportModal()'] },
  { chord: 'Ctrl+C', scope: 'copy image', file: 'app', anchors: ['copyToClipboard()'] },
  { chord: 'Ctrl+V', scope: 'paste image', file: 'app', anchors: ['pasteFromClipboard()'] },
  { chord: 'Ctrl+,', scope: 'config (settings)', file: 'app', anchors: ['openConfig()'] },
  { chord: 'Space / ArrowRight / ArrowDown', scope: 'next image (or slideshow advance)', file: 'app', anchors: ["case 'arrowright': case 'arrowdown':"] },
  { chord: 'ArrowLeft / ArrowUp / Backspace', scope: 'previous image', file: 'app', anchors: ["case 'arrowleft':  case 'arrowup':   case 'backspace':"] },
  { chord: 'Q / E', scope: 'rotate', file: 'app', anchors: ['rotate(-90)', 'rotate(90)'] },
  { chord: 'C / R / J', scope: 'crop / resize / adjust dialogs', file: 'app', anchors: ["const btn = $('btn-crop');", "const btn = $('btn-resize');", "const btn = $('btn-adjust');"] },
  { chord: 'H (Shift = vertical)', scope: 'flip', file: 'app', anchors: ["flipImage(e.shiftKey ? 'v' : 'h')"] },
  { chord: 'G / Enter', scope: 'fullscreen', file: 'app', anchors: ['toggleFullscreen()'] },
  { chord: 'S', scope: 'slideshow play/pause', file: 'app', anchors: ['toggleSlideshowPlay()'] },
  { chord: 'F', scope: 'favorite', file: 'app', anchors: ['toggleFavorite()'] },
  { chord: 'Delete', scope: 'trash current image (confirm dialog)', file: 'app', anchors: ['trashCurrentImage()'] },
  { chord: '+/= and -', scope: 'zoom in/out', file: 'app', anchors: ['zoomAt(150', 'zoomAt(-150'] },
  { chord: 'Ctrl+Tab / Ctrl+Shift+Tab', scope: 'cycle workspace tabs', file: 'workspace', anchors: ['cycle(event.shiftKey ? -1 : 1)'] },
  { chord: 'Ctrl+T', scope: 'open the welcome screen in a new tab', file: 'workspace', anchors: ['openWelcomeTab()'] },
  { chord: 'Ctrl+K', scope: 'toggle the tab switcher', file: 'workspace', anchors: ['toggleTabSwitcher()'] },
  { chord: 'Ctrl+W', scope: 'close workspace tab', file: 'workspace', anchors: ['closeImage()'] },
];

const SOURCES = { app: appSource, workspace: workspaceSource };

test('every documented local shortcut still exists at its dispatch site', () => {
  const missing = [];
  for (const shortcut of LOCAL_SHORTCUTS) {
    for (const anchor of shortcut.anchors) {
      if (!SOURCES[shortcut.file].includes(anchor)) {
        missing.push(`${shortcut.chord} (${shortcut.scope}): missing anchor ${JSON.stringify(anchor)}`);
      }
    }
  }
  assert.deepEqual(missing, [], `shortcut inventory drift:\n${missing.join('\n')}`);
});

test('exempt two-modifier chords stay exactly the anchored conventions', () => {
  const exemptions = [
    { chord: 'Ctrl+Shift+T', why: 'platform convention: reopen closed tab', source: workspaceSource, anchor: "(event.shiftKey && event.key.toLowerCase() === 't')" },
    { chord: 'Ctrl+Shift+Z', why: 'platform convention: redo', source: appSource, anchor: "const redo = key === 'y' || e.shiftKey;" },
    { chord: 'Ctrl+Shift+I', why: 'platform convention: DevTools', source: appSource, anchor: 'window.electronAPI.openDevTools()' },
  ];
  for (const exemption of exemptions) {
    assert.ok(exemption.source.includes(exemption.anchor),
      `${exemption.chord} (${exemption.why}) anchor moved: ${JSON.stringify(exemption.anchor)}`);
  }
});

test('Ctrl+Shift+W is not accepted as a close-tab chord', () => {
  const start = workspaceSource.indexOf("document.addEventListener('keydown', event => {");
  assert.ok(start >= 0, 'workspace tab keydown handler moved');
  const chunk = workspaceSource.slice(start, start + 2000);
  assert.match(chunk, /const isReopen = \(event\.shiftKey && event\.key\.toLowerCase\(\) === 't'\);/);
  assert.match(chunk, /if \(event\.shiftKey && !isReopen && key !== 'tab'\) return;/);
  assert.doesNotMatch(chunk, /event\.shiftKey && !isReopen && key !== 'w'/);
});

test('no same-line two-modifier local chord beyond negated guards', () => {
  // Same-line scan after stripping negated guards (!e.shiftKey and
  // friends): the handlers in this codebase write their chord conditions
  // on one line. The exempt chords above are multi-line or computed, which
  // is why they are anchored separately; this scan alone is a guard
  // against new violations, not a proof.
  const files = [
    ...fs.readdirSync(path.join(root, 'js')).filter(name => name.endsWith('.js')).map(name => path.join('js', name)),
    'main.js',
  ];
  const violations = [];
  for (const relative of files) {
    const lines = read(relative).split(/\r?\n/);
    lines.forEach((line, index) => {
      const normalized = line.replace(/!(e|event)\.(shiftKey|ctrlKey|metaKey|altKey)/g, '');
      if (/shiftKey/.test(normalized) && /(ctrlKey|metaKey)/.test(normalized)) {
        violations.push(`${relative}:${index + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(violations, [], `possible two-modifier local chords (suite scope rule):\n${violations.join('\n')}`);
});

test('modal focus trap and opener restore stay wired in app.js', () => {
  for (const anchor of ['modalFocusables(el)', 'modalStack.push({', 'opener.focus({ preventScroll: true })', "document.body.classList.contains('modal-open')"]) {
    assert.ok(appSource.includes(anchor), `missing modal focus anchor ${JSON.stringify(anchor)}`);
  }
});

test('global toggle hotkey registers and unregisters in the main process', () => {
  assert.ok(mainSource.includes('globalShortcut.register(acc'), 'main.js global-shortcut registration site moved');
  assert.ok(mainSource.includes('globalShortcut.unregisterAll()'), 'main.js must release the global hotkey on quit/reconfigure');
});
