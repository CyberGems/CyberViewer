'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const app = read('js/app.js');
const selects = read('js/config-selects.js');

function between(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0, `missing marker ${JSON.stringify(startMarker)}`);
  assert.ok(end > start, `missing end marker ${JSON.stringify(endMarker)}`);
  return source.slice(start, end);
}

const escapeHandler = between(app, "if (e.key === 'Escape' || e.key === 'Esc') {", "if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's'");
const openConfigSource = between(app, 'function openConfig() {', 'function setActiveConfigTab(tabId) {');
const modalSource = between(app, 'function canTakeFocus(node)', 'function requestClosePropertiesModal()');
const aboutSource = between(app, 'async function openAbout() {', "overlay.addEventListener('click', e => { if (e.target === overlay) closeAbout(); });");

describe('Settings keyboard focus and layered Escape', () => {
  it('opens Settings with focus on the search field in one step', () => {
    assert.match(app, /function openModal\(id, \{ focus = null \} = \{\}\) \{/);
    assert.match(openConfigSource, /openModal\('modal-config', \{ focus: configSearchInput\(\) \}\);/);
    assert.doesNotMatch(openConfigSource, /setTimeout\(\(\) => \{[\s\S]*?focusConfigSearch/);
  });

  it('returns focus to a usable opener and falls back to the title-bar gear', () => {
    assert.match(modalSource, /function canTakeFocus\(node\) \{[\s\S]*?checkVisibility/);
    assert.match(modalSource, /active === document\.body[\s\S]*?el\.contains\(active\)/);
    assert.match(modalSource, /const fallback = id === 'modal-config' \? \$\('btn-config'\) : null;/);
    assert.match(modalSource, /if \(canTakeFocus\(opener\)\) \{[\s\S]*?opener\.focus\(\{ preventScroll: true \}\)[\s\S]*?\} else if \(canTakeFocus\(fallback\)\) \{[\s\S]*?fallback\.focus\(\{ preventScroll: true \}\)/);
  });

  it('closes one layer at a time: menu, select popup, dialog, About, search, then Settings', () => {
    const ctxIndex = escapeHandler.indexOf("$('custom-ctx-menu')?.classList.contains('open')");
    const selectIndex = escapeHandler.indexOf('window.CVConfigSelects?.isOpen?.()');
    const confirmIndex = escapeHandler.indexOf("$('modal-cyber-confirm')?.classList.contains('active')");
    const aboutIndex = escapeHandler.indexOf("$('about-overlay')?.classList.contains('active')");
    const searchIndex = escapeHandler.indexOf('configSearchHasQuery() && !isConfigHotkeyCapturing()');
    const closeIndex = escapeHandler.indexOf("closeModal('modal-config');");
    assert.ok(ctxIndex >= 0 && selectIndex > ctxIndex, 'select popup closes right after the context menu');
    assert.ok(confirmIndex > selectIndex && aboutIndex > confirmIndex, 'confirm and About close before Settings');
    assert.ok(searchIndex > aboutIndex && closeIndex > searchIndex, 'search clears before the panel closes');
    assert.match(escapeHandler, /if \(window\.CVConfigSelects\?\.isOpen\?\.\(\)\) \{[\s\S]*?window\.CVConfigSelects\.close\(true\);/);
    assert.match(escapeHandler, /if \(\$\('about-overlay'\)\?\.classList\.contains\('active'\)\) \{[\s\S]*?window\.closeAbout\?\.\(\);/);
  });

  it('exposes the select popup state so Escape can close it from any focused node', () => {
    assert.match(selects, /isOpen: \(\) => !!opened/);
    assert.match(selects, /function close\(restoreFocus = false\) \{[\s\S]*?if \(restoreFocus\) trigger\.focus\(\);/);
  });

  it('moves focus into About and gives it back on close', () => {
    assert.match(aboutSource, /aboutOpener = document\.activeElement instanceof HTMLElement \? document\.activeElement : null/);
    assert.match(aboutSource, /overlay\.classList\.add\('active'\);[\s\S]*?#about-close-btn'\);[\s\S]*?closeBtn\.focus\(\{ preventScroll: true \}\)/);
    assert.match(aboutSource, /function closeAbout\(restoreFocus = true\) \{[\s\S]*?if \(!restoreFocus\) return;[\s\S]*?canTakeFocus\(opener\) \? opener : \(canTakeFocus\(fallback\) \? fallback : null\)/);
    assert.match(app, /window\.closeAbout = closeAbout;/);
  });
});
