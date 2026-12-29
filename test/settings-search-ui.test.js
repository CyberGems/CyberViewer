'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const html = read('CyberViewer.html');
const css = read('css/app.css');
const app = read('js/app.js');
const checker = read('scripts/check-i18n.js');
const { CODES } = require(path.join(root, 'i18n', 'languages'));
const ui = JSON.parse(read('i18n/ui.json'));

const SEARCH_KEYS = [
  'cfg_search_placeholder',
  'cfg_search_clear',
  'cfg_search_count_one',
  'cfg_search_count_other',
  'cfg_search_empty'
];

function configMarkup() {
  const start = html.indexOf('<div id="modal-config"');
  const end = html.indexOf('<!-- MODAL: RESIZE -->', start);
  assert.ok(start >= 0 && end > start, 'configuration modal should be present');
  return html.slice(start, end);
}

describe('Settings search surface', () => {
  it('places a pinned search field with clear button and live status in the settings navigation', () => {
    const config = configMarkup();
    const asideStart = config.indexOf('<aside class="config-nav"');
    const navItemsStart = config.indexOf('<div class="config-nav-items"', asideStart);
    const searchStart = config.indexOf('id="cfg-search"', asideStart);
    const statusStart = config.indexOf('id="cfg-search-status"', asideStart);
    assert.ok(asideStart >= 0 && navItemsStart > asideStart);
    assert.ok(searchStart > asideStart && searchStart < navItemsStart, 'search field belongs above the scrolling nav items');
    assert.ok(statusStart > searchStart && statusStart < navItemsStart, 'result count stays pinned under the field');
    assert.match(config, /<input type="search" id="cfg-search" class="config-search-input" placeholder="Search settings…" data-i18n-placeholder="cfg_search_placeholder" data-i18n-aria="cfg_search_placeholder" aria-label="Search settings…"/);
    assert.match(config, /id="cfg-search-clear"[^>]*data-i18n-aria="cfg_search_clear"[^>]*aria-label="Clear search" hidden/);
    assert.match(config, /id="cfg-search-clear"[\s\S]*?<span class="search-underline" aria-hidden="true"><\/span>\s*<\/div>/);
    assert.match(config, /id="cfg-search-status"[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden/);
    assert.match(config, /id="cfg-search-empty"[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden/);
    assert.match(config, /id="cfg-search-empty"[\s\S]*?<p data-i18n="cfg_search_empty">No settings match your search\.<\/p>/);
    const contentStart = config.indexOf('<div class="config-content">');
    const emptyStart = config.indexOf('id="cfg-search-empty"');
    const generalStart = config.indexOf('data-config-panel="general"');
    assert.ok(contentStart >= 0 && emptyStart > contentStart && emptyStart < generalStart, 'no-results message lives in the content area');
  });

  it('loads the pure helper before app.js', () => {
    assert.ok(html.includes('<script src="js/settings-search.js"></script>'));
    assert.ok(html.indexOf('js/settings-search.js') < html.indexOf('js/app.js'));
  });

  it('ships real search translations in every language and plural forms', () => {
    for (const code of CODES) {
      const map = ui[code];
      assert.ok(map, `missing ui catalog for ${code}`);
      for (const key of SEARCH_KEYS) {
        assert.equal(typeof map[key], 'string', `${code}.${key} should exist`);
        assert.ok(map[key].trim().length > 0, `${code}.${key} should not be empty`);
      }
      if (code !== 'en') {
        assert.notEqual(map.cfg_search_placeholder, ui.en.cfg_search_placeholder, `${code} placeholder must be translated`);
        assert.notEqual(map.cfg_search_clear, ui.en.cfg_search_clear, `${code} clear label must be translated`);
        assert.notEqual(map.cfg_search_empty, ui.en.cfg_search_empty, `${code} empty message must be translated`);
      }
    }
  });

  it('wires updateLanguage to localize placeholder and re-query active search', () => {
    assert.match(app, /document\.querySelectorAll\('\[data-i18n-placeholder\]'\)/);
    assert.match(app, /el\.setAttribute\('placeholder', pack\[key\]\)/);
    assert.match(app, /function updateLanguage[\s\S]*?refreshConfigSearch\(\);[\s\S]*?\n\}/);
    assert.match(checker, /'aria-label': 'data-i18n-aria'/);
    assert.match(checker, /title: 'data-i18n-title'/);
    assert.match(checker, /placeholder: 'data-i18n-placeholder'/);
    assert.match(checker, /alt: 'data-i18n-alt'/);
  });
});

describe('Settings search behavior guards', () => {
  it('builds entries from localized labels, descriptions, sections, tabs and options without dynamic data', () => {
    assert.match(app, /const CONFIG_SEARCH_DYNAMIC_EXCLUDE = \[[\s\S]*?'#cfg-file-assoc'[\s\S]*?'#cfg-autobackup-path'[\s\S]*?'#cfg-autobackup-list'/);
    assert.match(app, /function collectConfigSearchEntries\(modal\)/);
    assert.match(app, /function buildConfigSearchEntry\(target, panel, tabLabel, sectionLabel\)/);
    assert.match(app, /CVI18n\.t\('cfg_search_count', \{ count: matches\.length \}\)/);
    assert.match(app, /status\.textContent = CVI18n\.t\('cfg_search_count'/);
    assert.match(app, /window\.CVSettingsSearch\.search\(entries, input\.value\)/);
    const copyFn = app.slice(app.indexOf('function collectConfigSearchCopy'), app.indexOf('function collectConfigSearchOptions'));
    assert.doesNotMatch(copyFn, /\.value\b/, 'collector must never read a control current value');
    assert.match(copyFn, /querySelectorAll\('\[data-i18n\], \[data-i18n-aria\], \[data-i18n-tt\]/);
  });

  it('filters across every tab in place and restores the previous tab and scroll on clear', () => {
    assert.match(app, /configSearchState\.previousTab = currentConfigTab\(\)/);
    assert.match(app, /configSearchState\.previousScroll = content \? content\.scrollTop : 0/);
    assert.match(app, /setActiveConfigTab\(restoreTab \? restoreTo : currentConfigTab\(\)\)/);
    assert.match(app, /content\.scrollTop = restoreScroll \? restoreScrollTop : 0/);
    assert.match(app, /modal\.querySelectorAll\('\.config-search-hidden'\)\.forEach\(el => el\.classList\.remove\('config-search-hidden'\)\)/);
    assert.match(app, /panel\.hidden = !panelMatches/);
    assert.match(app, /heading\.textContent = configSearchPanelLabel\(modal, panel\)/);
    assert.match(app, /if \(configSearchState\.active\) refreshConfigSearch\(\);[\s\S]*?\n\}/);
  });

  it('focuses the search field on open and with Ctrl+F, and layers Escape before closing', () => {
    assert.match(app, /function focusConfigSearch\(\{ select = true \} = \{\}\)[\s\S]*?input\.select\(\)/);
    assert.match(app, /openModal\('modal-config', \{ focus: configSearchInput\(\) \}\);/);
    assert.match(app, /e\.key\.toLowerCase\(\) === 'f'[\s\S]*?topModal\(\) === \$\('modal-config'\)[\s\S]*?!isConfigHotkeyCapturing\(\)[\s\S]*?focusConfigSearch\(\)/);
    assert.match(app, /if \(\$\('modal-config'\)\?\.classList\.contains\('active'\) && topModal\(\) === \$\('modal-config'\) &&[\s\S]*?configSearchHasQuery\(\)[\s\S]*?clearConfigSearch\(\);/);
    assert.match(app, /configSearchHasQuery\(\) && !isConfigHotkeyCapturing\(\)\)[\s\S]*?clearConfigSearch\(\);[\s\S]*?closeModal\('modal-config'\);/);
  });

  it('gives the settings tabs one roving tab stop and labels each panel by its tab', () => {
    const config = configMarkup();
    assert.match(config, /id="config-tab-btn-general"[^>]*data-config-tab="general"[^>]*aria-controls="config-tab-general"[^>]*tabindex="0"/);
    for (const id of ['appearance', 'interface', 'slideshow', 'system', 'backup']) {
      assert.match(config, new RegExp(`id="config-tab-btn-${id}"[^>]*tabindex="-1"`));
    }
    for (const id of ['general', 'appearance', 'interface', 'slideshow', 'system', 'backup']) {
      assert.match(config, new RegExp(`id="config-tab-${id}"[^>]*aria-labelledby="config-tab-btn-${id}"`));
    }
    assert.match(app, /btn\.setAttribute\('aria-selected', active \? 'true' : 'false'\);\s*btn\.tabIndex = active \? 0 : -1;/);
  });

  it('reveals clipped settings tabs on hover with the suite tab contract', () => {
    assert.match(app, /function bindConfigNavHoverReveal\(\)/);
    assert.match(app, /computeClippedTabScrollDelta\(\s*button\.getBoundingClientRect\(\),\s*list\.getBoundingClientRect\(\)\s*\)/);
    assert.match(app, /TAB_HOVER_REVEAL_MS/);
    assert.match(app, /prefers-reduced-motion: reduce/);
  });

  it('uses the shared editable context menu for the search input', () => {
    assert.match(app, /const EDITABLE_INPUT_TYPES = new Set\(\[[\s\S]*?'search'/);
    assert.match(app, /void showEditableContextMenu\(e, editable\)/);
    assert.match(css, /#modal-config \.config-search-input/);
  });

  it('styles search controls from theme tokens in every theme', () => {
    const start = css.indexOf('  #modal-config .config-search {');
    const end = css.indexOf('  .modal-header-icon {', start);
    assert.ok(start >= 0 && end > start, 'search CSS block should exist');
    const block = css.slice(start, end);
    assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, 'search CSS must not hardcode hex colors');
    assert.doesNotMatch(block, /rgba?\(\s*\d/, 'search CSS must use theme token RGB channels');
    for (const token of ['var(--cyber-border)', 'var(--cyber-text)', 'var(--preview-accent)', 'var(--cyber-tint-rgb)', 'var(--preview-accent-rgb)']) {
      assert.ok(block.includes(token), `search CSS should use ${token}`);
    }
    assert.match(css, /#modal-config \.config-search:focus-within\s*\{[\s\S]*?box-shadow:/);
    assert.match(css, /#modal-config \.config-search:focus-within \.config-search-icon\s*\{[\s\S]*?var\(--preview-accent\)/);
    assert.match(css, /\.config-search:focus-within \.search-underline,[\s\S]*?opacity:\s*1;[\s\S]*?scaleX\(1\)/);
    assert.match(css, /#modal-config \.config-search-hidden\s*\{[\s\S]*?display:\s*none !important;/);
    assert.match(css, /#modal-config\.config-searching \.config-tab-panel:not\(\.config-search-hidden\)\s*\{[\s\S]*?display:\s*block;/);
    assert.match(css, /#modal-config \.config-search-empty\[hidden\]/);
  });
});
