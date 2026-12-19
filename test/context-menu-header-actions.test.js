'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const appJs = read('js', 'app.js');
const workspaceJs = read('js', 'workspace.js');
const appCss = read('css', 'app.css');

const languages = ['en', 'de', 'es', 'fr', 'it', 'pt'];
const localeUi = code => JSON.parse(read('i18n', 'locales', `${code}.json`)).ui;

const ACTION_KEYS = [
  'ctx_action_copy',
  'ctx_action_favorite',
  'ctx_action_delete',
  'ctx_action_paste',
  'ctx_action_open',
  'ctx_action_pause',
  'ctx_action_resume',
  'ctx_action_stop',
  'ctx_action_close'
];

test('context menu header actions', async (t) => {
  await t.test('the renderer builds a segmented action row under the header', () => {
    assert.match(appJs, /function renderHeaderActions\(actions\) \{/);
    assert.match(appJs, /row\.className = 'menu-header-actions';/);
    assert.match(appJs, /btn\.className = 'menu-header-action';/);
    assert.match(appJs, /label\.className = 'menu-header-action-label';/);
    assert.match(appJs, /icon\.classList\.add\('menu-header-action-icon'\);/);
    assert.match(appJs, /btn\.setAttribute\('aria-label', item\.label\);/);
    assert.match(appJs, /btn\.setAttribute\('aria-pressed', 'true'\);/);
    // Actions behave like entries: the menu closes before the action runs.
    assert.match(appJs, /hideCustomContextMenu\(\);\s*\n\s*item\.action\(\);/);
  });

  await t.test('actions are rendered after the header element', () => {
    const header = appJs.slice(
      appJs.indexOf("if (item.type === 'header') {"),
      appJs.indexOf("if (item.type === 'separator') {")
    );
    const headerAppend = header.indexOf('container.appendChild(hdr);');
    const actionsAppend = header.indexOf('container.appendChild(actions);');
    assert.ok(headerAppend >= 0, 'the header is appended');
    assert.ok(actionsAppend > headerAppend, 'the action row follows the header');
    assert.match(header, /if \(Array\.isArray\(item\.actions\) && item\.actions\.length\) \{/);
  });

  await t.test('keyboard navigation reaches the header actions first', () => {
    assert.match(appJs,
      /function contextMenuNavigableItems\(menu\) \{\s*\n\s*return Array\.from\(menu\.querySelectorAll\('\.menu-header-action:not\(:disabled\), \.menu-item:not\(:disabled\), \.menu-cat\[data-sub\]'\)\)/);
    assert.match(appJs,
      /const firstItem = menu\.querySelector\('\.menu-header-action:not\(:disabled\), \.menu-item:not\(:disabled\), \.menu-cat\[data-sub\]'\);/);
  });

  await t.test('every file menu header offers copy and properties', () => {
    // Image, thumbnail, playable media, slideshow and canvas headers.
    const actionBlocks = appJs.match(/actions: \[\s*\n(?:\s*\{[^\n]*\n)+\s*\]/g) || [];
    assert.ok(actionBlocks.length >= 5, `expected at least 5 header action blocks, found ${actionBlocks.length}`);
    for (const block of actionBlocks) {
      assert.match(block, /ctx_action_copy/, 'header actions include Copy');
      assert.match(block, /menu_props/, 'header actions include Properties');
      const entries = block.match(/\{ id: '/g) || [];
      assert.equal(entries.length, 4, 'each header action row has four items');
    }
  });

  await t.test('the tab context menu has a header with the same four-item shape', () => {
    const start = workspaceJs.indexOf('function contextMenu(id)');
    const menu = workspaceJs.slice(start, workspaceJs.indexOf('function barMenu()', start));
    assert.match(menu, /type: 'header'/);
    assert.match(menu, /actions: \[/);
    assert.match(menu, /label: text\('ctx_action_copy'\)/);
    assert.match(menu, /label: text\('menu_props'\)/);
    assert.match(menu, /label: text\('ctx_action_favorite'\)/);
    assert.match(menu, /label: text\('ctx_action_close'\)/);
  });

  await t.test('action styles use theme tokens only', () => {
    const start = appCss.indexOf('.menu-header-actions {');
    const end = appCss.indexOf('.thumb-item {', start);
    assert.ok(start >= 0 && end > start, 'the action style block exists');
    const block = appCss.slice(start, end);
    for (const selector of [
      '.menu-header-actions {',
      '.menu-header-action {',
      '.menu-header-action-icon {',
      '.menu-header-action-label {',
      '.menu-header-action.is-active {',
      '.menu-header-action.is-danger:hover:not(:disabled) {',
      '.menu-header-action:disabled {'
    ]) {
      assert.ok(block.includes(selector), `missing ${selector}`);
    }
    assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, 'no hardcoded colors');
    assert.match(block, /var\(--cyber-accent-ink\)/);
    assert.match(block, /var\(--cyber-border\)/);
  });

  await t.test('every shipped language translates the short action labels', () => {
    for (const code of languages) {
      const ui = localeUi(code);
      for (const key of ACTION_KEYS) {
        assert.equal(typeof ui[key], 'string', `${code}.${key} must be a string`);
        assert.ok(ui[key].trim().length > 0, `${code}.${key} must not be empty`);
      }
    }
  });
});
