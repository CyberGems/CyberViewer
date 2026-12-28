'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const html = read('CyberViewer.html');
const workspace = read('js/workspace.js');
const appJs = read('js/app.js');
const tabsCss = read('css/tabs.css');
const appCss = read('css/app.css');
const ui = JSON.parse(read('i18n/ui.json'));

describe('tab bar ui', () => {
  it('offers localized media icons for image, video, audio and YouTube tabs', () => {
    for (const lang of ['en', 'es']) {
      assert.ok(ui[lang].tabs_media_icons);
      assert.ok(ui[lang].tabs_media_icons_desc);
    }
    assert.match(html, /id="cfg-tab-media-icons"/);
    assert.match(workspace, /CVYouTubeSource\.isYouTube\(tab\.image\)/);
    assert.match(workspace, /CVFormats\.isAudio\(tab\.image\)/);
    assert.match(workspace, /CVFormats\.isVideo\(tab\.image\)/);
    assert.match(workspace, /mediaIcon\.hidden = state\.settings\.app\.showTabMediaIcons === false/);
    assert.match(tabsCss, /\.image-tab-media-icon\[hidden\] \{ display: none; \}/);
    assert.match(workspace, /title\.append\(icon, nameNode\)/);
    assert.match(workspace, /icon\.append\(iconSvg\(mediaType\)\)/);
    assert.match(tabsCss, /\.tab-switcher-item-icon\[hidden\] \{ display: none; \}/);
  });
  it('marks the Favorites tab with a themed star that follows its view source', () => {
    assert.match(workspace, /function mediaTypeForTab\(tab\) \{\s*if \(isWelcome\(tab\)\) return 'flag';\s*if \(tab\.source === 'favorites'\) return 'star';/);
    assert.match(workspace, /mediaIcon\.hidden = state\.settings\.app\.showTabMediaIcons === false && mediaType !== 'star';/);
    assert.match(workspace, /icon\.hidden = state\.settings\.app\.showTabMediaIcons === false && mediaType !== 'star';/);
    assert.match(workspace, /icon: tab\.source === 'favorites' \? 'star' : 'file'/);
    assert.match(tabsCss, /\.image-tab-media-icon\[data-media-type='star'\] \{ color: var\(--cyber-star-ink\); \}/);
    assert.match(tabsCss, /\.image-tab-media-icon\[data-media-type='star'\] \.menu-ico \{ fill: currentColor; \}/);
    assert.match(tabsCss, /\.image-tab-shell\.active \.image-tab-media-icon\[data-media-type='star'\] \{ color: var\(--cyber-star-ink\); \}/);
    assert.match(tabsCss, /\.tab-switcher-item-icon\[data-media-type='star'\] \{ color: var\(--cyber-star-ink\); \}/);
    assert.match(tabsCss, /\.tab-switcher-item\.active \.tab-switcher-item-icon\[data-media-type='star'\] \{ color: var\(--cyber-star-ink\); \}/);
  });
  it('closes the sidebar on Home without overwriting the outgoing tab state', () => {
    assert.match(workspace, /if \(isWelcome\(tab\)\) \{\s*capture\(\);[\s\S]*?setSidebarOpen\(false, \{ persist: false, scan: false \}\);/);
  });
  it('renders the full tab path and each state on its own icon row', () => {
    assert.equal(ui.en.tabs_also_open, 'Duplicate tab');
    assert.equal(ui.es.tabs_also_open, 'Pestaña duplicada');
    assert.match(appJs, /function setCyberTooltipRows\(el, rows\)/);
    assert.match(appJs, /function ttRenderRows\(rows\)/);
    assert.match(appJs, /label\.textContent = row\.text;/);
    assert.match(appJs, /ttCard\.classList\.toggle\('is-rich'/);
    assert.match(workspace, /const rows = \[\{ icon: tab\.source === 'favorites' \? 'star' : 'file', text: tab\.image\.file\.path \|\| tab\.image\.file\.name \}\];/);
    assert.match(workspace, /if \(duplicate\) rows\.push\(\{ icon: 'tab-duplicate', text: text\('tabs_also_open'\) \}\);/);
    assert.match(workspace, /if \(sidebarOpen\) rows\.push\(\{ icon: 'sidebar-dot', text: text\('tabs_sidebar_open'\) \}\);/);
    assert.match(workspace, /setCyberTooltipRows\(button, rows\);/);
    assert.match(workspace, /button === document\.activeElement \|\| button\.matches\(':hover'\)\) prepareTooltip\(button\);/);
    assert.match(appCss, /#titlebar-tooltip \.tt-rows/);
    assert.match(appCss, /#titlebar-tooltip \.tt-row-icon \.menu-ico/);
    assert.match(appCss, /#titlebar-tooltip \.tt-row-dot/);
  });
  it('marks only tabs whose sidebar is open and updates the marker immediately', () => {
    for (const lang of ['en', 'es']) assert.ok(ui[lang].tabs_sidebar_open);
    assert.match(tabsCss, /\.image-tab-shell\.sidebar-open \.image-tab-sidebar-open \{ display: block; \}/);
    assert.match(workspace, /const sidebarOpen = !isWelcome\(tab\) && sidebarStatePerTab\(\) && tab\.sidebarOpen === true;/);
    assert.match(workspace, /shell\.classList\.toggle\('sidebar-open', sidebarOpen\);/);
    assert.match(appJs, /if \(tab\) tab\.sidebarOpen = state\.sidebarOpen;\s*window\.CVWorkspace\?\.render\?\.\(\);/);
  });
  it('opens new tabs next to the current one by default, with an end-of-list setting', () => {
    // Default placement: right after the active tab. Drops with an explicit
    // position (insertAt) keep it; explicit Open also repositions reused tabs.
    assert.match(html, /id="cfg-tabs-open-next"[^>]*checked/);
    assert.match(workspace, /state\.settings\.app\.tabsOpenNextToCurrent !== false/);
    assert.match(workspace, /const repositionReused = options\.repositionReused === true;/);
    assert.match(workspace, /else if \(nextToCurrent && \(fresh \|\| repositionReused\)\) \{/);
    // New tabs are placed with a single reorder instead of one move per file.
    assert.match(workspace, /rest\.splice\(base, 0, \.\.\.pending\);/);
    assert.match(workspace, /model\.moveTo\(tab\.id, base \+ placed\);/);
    assert.match(appJs, /\{ repositionReused: true \}/);
    assert.match(appJs, /\$\('cfg-tabs-open-next'\)\.checked = s\.tabsOpenNextToCurrent !== false;/);
    assert.match(appJs, /tabsOpenNextToCurrent: \$\('cfg-tabs-open-next'\)\.checked,/);
    for (const lang of ['en', 'es']) {
      assert.ok(typeof ui[lang].tabs_open_next === 'string' && ui[lang].tabs_open_next.length > 0);
      assert.ok(typeof ui[lang].tabs_open_next_desc === 'string' && ui[lang].tabs_open_next_desc.length > 0);
    }
  });
  it('creates another tab for repeated opens by default, with an optional reuse setting', () => {
    for (const lang of ['en', 'es']) {
      assert.ok(ui[lang].tabs_reuse_open);
      assert.ok(ui[lang].tabs_reuse_open_desc);
    }
    const control = html.match(/<input[^>]*id="cfg-tabs-reuse-open"[^>]*>/)?.[0];
    assert.ok(control, 'the reuse setting is present');
    assert.doesNotMatch(control, /\bchecked\b/, 'reusing an existing tab is off by default');
    assert.match(workspace, /const reusePath = options\.reusePath \?\? \(state\.settings\.app\.reuseOpenPath === true\);/);
    assert.match(workspace, /model\.open\(imageForFile\(file, \{ reusePath \}\), \{[\s\S]*?reusePath\s*\}/);
    assert.match(appJs, /\$\('cfg-tabs-reuse-open'\)\.checked = s\.reuseOpenPath === true;/);
    assert.match(appJs, /reuseOpenPath: \$\('cfg-tabs-reuse-open'\)\.checked,/);
  });
  it('reveals a close button per switcher row on hover', () => {
    // Row is a shell (open button + close button) so the X never nests inside
    // an interactive element; closing reuses the same closeTabs confirm flow
    // as the strip tabs.
    assert.match(workspace, /const open = document\.createElement\('button'\);\s*\n\s*open\.type = 'button'; open\.className = 'tab-switcher-item-open';/);
    assert.match(workspace, /close\.className = 'tab-switcher-item-close';/);
    assert.match(workspace, /close\.setAttribute\('aria-label', text\('tabs_close_named'\)\.replace\('\{name\}', name\)\)/);
    assert.match(workspace, /close\.addEventListener\('click', event => \{ event\.stopPropagation\(\); closeTabs\(\[tab\.id\]\); \}\)/);
    assert.match(tabsCss, /\.tab-switcher-item:hover \.tab-switcher-item-close, \.tab-switcher-item-close:focus-visible \{ opacity: \.6; \}/);
    for (const lang of ['en', 'es']) assert.ok(ui[lang].tabs_close_named.includes('{name}'));
  });
  it('hides the shared tooltip before opening a context menu', () => {
    assert.match(appJs, /function showCustomContextMenu\(e, type, data\) \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*ttHide\(\);/);
  });
  it('omits tooltips that only restate visible modal actions', () => {
    for (const id of ['props-close-btn', 'preset-pct25', 'preset-pct50', 'preset-pct200']) {
      const tag = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0];
      assert.ok(tag, id);
      assert.doesNotMatch(tag, /data-i18n-title=|data-tooltip=|title=/, id);
    }
    for (const modal of ['modal-resize', 'modal-adjust']) {
      const tag = html.match(new RegExp(`<button[^>]*class="top-btn btn-cancel modal-cancel-btn"[^>]*data-close-modal="${modal}"[^>]*>`))?.[0];
      assert.ok(tag, modal);
      assert.doesNotMatch(tag, /data-i18n-title=|data-tooltip=|title=/, modal);
    }
  });
  it('localizes the viewer drop choice and tab insertion cue in both languages', () => {
    for (const lang of ['en', 'es']) {
      for (const key of ['drop_center_action', 'drop_center_action_desc', 'drop_center_new_tab', 'drop_center_replace']) {
        assert.ok(ui[lang][key], `${lang}.${key}`);
      }
    }
    assert.match(html, /id="cfg-drop-center-action"/);
    assert.match(html, /id="tab-file-drop-marker"/);
    assert.match(html, /id="drag-overlay-label"/);
  });
  it('wires the plus button to a welcome tab and the empty strip to dblclick and context menu', () => {
    // The old wiring clicked a non-existent #btn-open node, so the button did nothing.
    assert.doesNotMatch(workspace, /\$\('btn-open'\)\.click\(\)/);
    assert.match(workspace, /image-tabs-open'\)\.addEventListener\('click', \(\) => void openWelcomeTab\(\)\)/);
    assert.match(workspace, /tabBar\.addEventListener\('dblclick', \(event\) => \{\s*if \(\(event\.target === tabBar \|\| event\.target === tabList\)/);
    assert.match(workspace, /tabBar\.addEventListener\('contextmenu', \(event\) => \{\s*if \(event\.target === tabBar \|\| event\.target === tabList\) showCustomContextMenu\(event, 'tab-bar', \{\}\)/);
  });

  it('gives the new-tab and tab-list buttons hotkeys shown in their tooltips', () => {
    for (const key of ['tabs_new', 'tabs_welcome', 'tabs_welcome_sub', 'tabs_list_tip']) {
      for (const lang of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
        assert.ok(typeof ui[lang][key] === 'string' && ui[lang][key].length > 0, `${lang}.${key}`);
      }
    }
    assert.equal(ui.en.tabs_welcome, 'Home');
    assert.equal(ui.es.tabs_welcome, 'Inicio');
    const plus = html.match(/<button[^>]*id="image-tabs-open"[^>]*>/)?.[0];
    assert.ok(plus, 'the plus button is present');
    assert.match(plus, /data-i18n-tt="tabs_new"/);
    assert.match(plus, /data-tooltip-kbd="Ctrl\+T"/);
    assert.match(plus, /aria-keyshortcuts="Control\+T"/);
    const list = html.match(/<button[^>]*id="image-tabs-list-btn"[^>]*>/)?.[0];
    assert.ok(list, 'the tab list button is present');
    assert.match(list, /data-i18n-tt="tabs_list_tip"/);
    assert.match(list, /data-tooltip-kbd="Ctrl\+K"/);
    assert.match(list, /aria-keyshortcuts="Control\+K"/);
    assert.match(list, /aria-expanded="false"/);
    assert.match(workspace, /ttBind\(\$\('image-tabs-open'\)\)/);
    assert.match(workspace, /ttBind\(\$\('image-tabs-list-btn'\)\)/);
    assert.match(html, /<dt><kbd>Ctrl<\/kbd><kbd>T<\/kbd><\/dt><dd data-i18n="tabs_new">/);
    assert.match(html, /<dt><kbd>Ctrl<\/kbd><kbd>K<\/kbd><\/dt><dd data-i18n="tabs_list_tip">/);
    assert.match(workspace, /text\('tabs_list', \{ count: model\.tabs\.length \}\)/);
  });

  it('opens a welcome tab for Ctrl+T and toggles the tab list with Ctrl+K', () => {
    assert.match(workspace, /async function openWelcomeTab\(\) \{/);
    assert.match(workspace, /model\.openWelcome\(\{ activate: false \}\)/);
    assert.match(workspace, /function toggleTabSwitcher\(\) \{/);
    assert.match(workspace, /const isReopen = \(event\.shiftKey && event\.key\.toLowerCase\(\) === 't'\);/);
    assert.match(workspace, /void openWelcomeTab\(\)\.then\(tab => \{ if \(tab\) \$\(tab\.id\)\?\.focus\(\); \}\);/);
    assert.match(workspace, /if \(!blocked && \(event\.ctrlKey \|\| event\.metaKey\) && key === 'k'\) \{[\s\S]*?toggleTabSwitcher\(\);/);
    // Opening files into a welcome tab replaces the placeholder in place.
    assert.match(workspace, /isWelcome\(model\.active\)\) \{\s*const welcome = model\.active;\s*const index = model\.tabs\.indexOf\(welcome\);\s*model\.close\(welcome\.id, \{ remember: false \}\);/);
    // The switcher keeps arrow/Home/End navigation on the tab rows.
    assert.match(workspace, /querySelectorAll\('\.tab-switcher-item-open'\)/);
    assert.match(tabsCss, /\.tab-bar-nav-btn:focus-visible/);
  });

  it('builds a tab-bar menu with a header, find tab and reopen', () => {
    assert.match(workspace, /function barMenu\(\) \{/);
    assert.match(workspace, /barMenu, clearPreloads/);
    assert.match(appJs, /if \(type === 'tab-bar'\) return window\.CVWorkspace\.barMenu\(\);/);
    // Actions moved into the menu header; the list no longer repeats them.
    assert.match(workspace, /type: 'header',[\s\S]*?actions: \[[\s\S]*?id: 'new'[\s\S]*?id: 'close-all'/);
    assert.doesNotMatch(workspace, /\{ label: text\('tabs_new'\), shortcut: 'Ctrl\+T'/);
    assert.match(workspace, /\{ label: text\('tabs_list_tip'\), shortcut: 'Ctrl\+K', icon: 'search', enabled: model\.tabs\.length > 0, action: toggleTabSwitcher \}/);
    assert.match(workspace, /\{ label: text\('tabs_reopen'\), shortcut: 'Ctrl\+Shift\+T', icon: 'restore', enabled: model\.closed\.length > 0, action: reopen \}/);
    assert.match(appJs, /'search': '<circle cx="11" cy="11" r="7"\/><path d="m21 21-4\.3-4\.3"\/>'/);
  });

  it('adds a favorite toggle for file tabs to the tab context menu', () => {
    assert.match(workspace, /const filePath = tab\?\.image\?\.file\?\.path \|\| null;/);
    assert.match(workspace, /label: text\('ctx_action_favorite'\)[\s\S]*?active: favorite/);
    assert.match(workspace, /window\.toggleFavoritePath && window\.toggleFavoritePath\(filePath\)/);
  });

  it('adds copy name, show in Explorer and close-left actions to the tab context menu', () => {
    assert.match(workspace, /label: text\('menu_copy_file_name'\), icon: 'file', action: copyTabName/);
    assert.match(workspace, /window\.copyFileName\(localPath\)/);
    // Copy path lives in the header action strip now.
    assert.match(workspace, /icon: 'copy',[\s\S]*?action: copyTabPath/);
    assert.match(workspace, /label: text\('menu_show'\), icon: 'folder-open', action: \(\) => window\.electronAPI\?\.showItemInFolder\?\.\(localPath\)/);
    assert.match(workspace, /label: text\('tabs_close_left'\), icon: 'x', enabled: index > 0,/);
    assert.match(workspace, /closeTabs\(model\.tabs\.slice\(0, index\)\.map\(tab => tab\.id\)\)/);
    for (const lang of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      assert.ok(ui[lang].tabs_close_left, `${lang}.tabs_close_left`);
      assert.ok(ui[lang].menu_copy_file_name, `${lang}.menu_copy_file_name`);
    }
    assert.equal(ui.en.tabs_close_left, 'Close tabs to the left');
    assert.equal(ui.es.tabs_close_left, 'Cerrar pestañas a la izquierda');
  });

  it('offers a collapsible recent-files list beside the welcome card', () => {
    for (const key of ['welcome_recent_collapse', 'welcome_recent_expand']) {
      for (const lang of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
        assert.ok(typeof ui[lang][key] === 'string' && ui[lang][key].length > 0, `${lang}.${key}`);
      }
    }
    assert.match(html, /<aside id="welcome-recents" class="welcome-recents"[^>]*hidden>/);
    assert.match(html, /id="btn-welcome-recents-collapse"[^>]*data-i18n-aria="welcome_recent_collapse"[^>]*data-i18n-tt="welcome_recent_collapse"/);
    assert.match(html, /id="btn-welcome-recents-expand"[^>]*data-i18n-aria="welcome_recent_expand"[^>]*data-i18n-tt="welcome_recent_expand"/);
    assert.match(html, /<ul class="welcome-recents-list" id="welcome-recents-list"><\/ul>/);
    assert.match(appJs, /function renderWelcomeRecents\(\) \{/);
    assert.match(appJs, /function setWelcomeRecentsCollapsed\(collapsed\) \{/);
    assert.match(appJs, /window\.localStorage\.setItem\('cv_welcome_recents_collapsed', String\(welcomeRecentsCollapsed\)\)/);
    assert.match(appJs, /ttBind\(button\);\s*setCyberTooltipWhenTruncated\(button, entryPath, pathNode, \{ portaled: true \}\)/);
    assert.match(appJs, /\$\('btn-welcome-recents-collapse'\)\.addEventListener\('click', \(\) => \{[\s\S]*?setWelcomeRecentsCollapsed\(true\);[\s\S]*?\$\('btn-welcome-recents-expand'\)\?\.focus\(\);/);
    assert.match(appJs, /\$\('btn-welcome-recents-expand'\)\.addEventListener\('click', \(\) => \{[\s\S]*?setWelcomeRecentsCollapsed\(false\);[\s\S]*?\$\('btn-welcome-recents-collapse'\)\?\.focus\(\);/);
    assert.match(appCss, /#drop-zone \{[^}]*flex-direction: row;[^}]*\}/);
    assert.match(appCss, /\.welcome-recents\[hidden\], \.welcome-recents-expand\[hidden\] \{ display: none !important; \}/);
    assert.match(appCss, /\.welcome-recents-expand \{[^}]*position: absolute;[^}]*right: 18px;[^}]*top: 50%;[^}]*translate: 0 -50%;/);
    assert.doesNotMatch(appCss, /\.welcome-recents-expand \{[^}]*transform: translateY\(-50%\);/);
    assert.match(appCss, /\.welcome-recents-list \{[^}]*overflow-x: hidden;[^}]*overflow-y: auto;/);
    assert.match(appCss, /\.welcome-recents-item \{[^}]*max-width: 100%;[^}]*min-width: 0;/);
    assert.doesNotMatch(html, /id="welcome-recents"[^>]*role="dialog"/);

    // Recents / Closed tabs, their independent clear rows and the optional panel.
    assert.match(html, /data-recents-tab="files"/);
    assert.match(html, /data-recents-tab="closed"/);
    assert.match(html, /id="cfg-welcome-recents"/);
    assert.match(appJs, /function welcomeRecentsClearItem\(kind, onClear\) \{/);
    assert.match(appJs, /welcomeRecentsPendingClear === kind/);
    assert.match(appJs, /iconSvg\('trash'\)/);
    assert.match(appJs, /CVI18n\.t\('welcome_recents_clear_confirm'\)/);
    // The render signature includes the language, so labels follow a switch.
    assert.match(appJs, /const signature = \[\s*[\s\S]*?CVI18n\.language\(\),/);
    assert.match(appJs, /showWelcomeRecents: !!\(\$\('cfg-welcome-recents'\) && \$\('cfg-welcome-recents'\)\.checked\)/);
    assert.match(appJs, /if \(state\.settings\?\.app\?\.showWelcomeRecents === false\) \{/);
    assert.match(appCss, /\.welcome-recents-clear-confirm \{/);
    assert.match(appCss, /\.welcome-recents-clear-icon \{/);
    for (const key of ['welcome_recents_files', 'welcome_recents_closed', 'welcome_recents_closed_empty',
      'welcome_recents_clear', 'welcome_recents_clear_confirm', 'cfg_welcome_recents', 'cfg_welcome_recents_desc']) {
      for (const lang of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
        assert.ok(typeof ui[lang][key] === 'string' && ui[lang][key].length > 0, `${lang}.${key}`);
      }
    }
  });

  it('keeps the new-tab button with the tabs until it would be clipped', () => {
    // The button starts inside the scrollable list, right after the tabs.
    assert.match(html, /<div id="image-tab-list" role="tablist">[\s\S]*?id="image-tabs-open"[\s\S]*?<\/div>/);
    // Placement is decided against the inline layout, so it cannot oscillate.
    assert.match(workspace, /const addWidth = addBtn \? addBtn\.getBoundingClientRect\(\)\.width \+ 4 : 0;/);
    assert.match(workspace, /const fitsInline = !list\.clientWidth \|\| listRect\.right - contentRight >= addWidth;/);
    assert.match(workspace, /if \(!fitsInline && inlineAdd\) \$\('image-tabs'\)\.insertBefore\(addBtn, \$\('image-tabs-list-btn'\)\);/);
    assert.match(workspace, /else if \(fitsInline && !inlineAdd\) list\.appendChild\(addBtn\);/);
    // The tab map and the drag midpoints only consider real tab shells.
    assert.match(workspace, /\.filter\(node => node\.classList\.contains\('image-tab-shell'\)\)/);
    assert.match(tabsCss, /#image-tab-list > #image-tabs-open \{[\s\S]*?margin-left: 4px;/);
  });

  it('documents the keyboard context menu in the shortcut guide', () => {
    assert.match(html, /<kbd>Shift<\/kbd><kbd>F10<\/kbd><span>\/<\/span><span data-i18n="key_menu">/);
    for (const lang of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      assert.ok(ui[lang].shortcuts_context_menu, `${lang}.shortcuts_context_menu`);
      assert.ok(ui[lang].key_menu, `${lang}.key_menu`);
    }
  });

  it('shows edge navigation and fade only while the strip overflows toward that side', () => {
    assert.match(html, /id="image-tabs-scroll-left"/);
    assert.match(html, /id="image-tabs-scroll-right"/);
    assert.match(workspace, /function syncTabOverflow\(\) \{/);
    assert.match(workspace, /const maxScroll = Math\.max\(0, list\.scrollWidth - list\.clientWidth\);/);
    assert.match(workspace, /const overflowing = maxScroll > 1;/);
    assert.match(workspace, /const atStart = list\.scrollLeft <= 1;/);
    assert.match(workspace, /const atEnd = list\.scrollLeft >= maxScroll - 1;/);
    assert.match(workspace, /list\.classList\.toggle\('tab-fade-left', overflowing && !atStart\);/);
    assert.match(workspace, /list\.classList\.toggle\('tab-fade-right', overflowing && !atEnd\);/);
    assert.match(workspace, /tabList\.addEventListener\('scroll', syncTabOverflow, \{ passive: true \}\)/);
    assert.match(tabsCss, /\.tab-bar-nav-btn\[hidden\] \{ display: none; \}/);
    assert.match(tabsCss, /#image-tab-list\.tab-fade-left \{[\s\S]*?mask-image: linear-gradient\(to right, transparent 0, #000 30px\);/);
    assert.match(tabsCss, /#image-tab-list\.tab-fade-right \{[\s\S]*?mask-image: linear-gradient\(to left, transparent 0, #000 30px\);/);
    assert.match(tabsCss, /#image-tab-list\.tab-fade-left\.tab-fade-right \{[\s\S]*?calc\(100% - 30px\)/);
  });

  it('scrolls the tab strip smoothly with normalized wheel deltas', () => {
    assert.doesNotMatch(workspace, /list\.scrollLeft \+= event\.deltaY \|\| event\.deltaX/);
    assert.match(workspace, /if \(event\.ctrlKey \|\| list\.scrollWidth <= list\.clientWidth\) \{ stopTabWheelScroll\(\); return; \}/);
    assert.match(workspace, /const delta = Math\.abs\(event\.deltaX\) > Math\.abs\(event\.deltaY\) \? event\.deltaX : event\.deltaY;/);
    assert.match(workspace, /const scale = event\.deltaMode === 1 \? 40 : event\.deltaMode === 2 \? list\.clientWidth : 1;/);
    assert.match(workspace, /if \(!tabWheelRaf\) tabWheelRaf = requestAnimationFrame\(stepTabWheelScroll\);/);
    assert.match(workspace, /stopTabWheelScroll\(\);\s*tabList\.scrollBy\(\{ left: direction \* tabList\.clientWidth \* 0\.75, behavior: 'smooth' \}\);/);
  });
  it('closes duplicate local tabs from the switcher and each tab menu', () => {
    for (const lang of ['en', 'es']) assert.ok(ui[lang].tabs_close_duplicates);
    assert.match(html, /id="tab-switcher-close-duplicates"/);
    assert.match(html, /class="tab-switcher-actions"/);
    assert.match(tabsCss, /\.tab-switcher-actions \{ display: flex; gap: 4px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var\(--cyber-border\); \}/);
    assert.match(workspace, /function duplicateTabsToClose\(\) \{/);
    assert.match(workspace, /if \(tabs\.length < 2\) continue;\s*ids\.push\(tabs\[0\]\.id\);/);
    assert.doesNotMatch(workspace, /const keep = tabs\.includes\(model\.active\)/);
    assert.match(workspace, /\{ label: text\('tabs_close_duplicates'\), icon: 'tab-duplicate', enabled: duplicates\.length > 0,/);
    assert.match(workspace, /\$\('tab-switcher-close-duplicates'\)\.disabled = duplicateTabsToClose\(\)\.length === 0;/);
    assert.match(workspace, /\$\('tab-switcher-close-duplicates'\)\.addEventListener\('click', \(\) => \{[\s\S]*?closeTabs\(duplicateTabsToClose\(\)\);/);
    assert.match(workspace, /duplicateIcon\.append\(cachedMediaIcon\('tab-duplicate'\)\);/);
    assert.match(appJs, /'tab-duplicate': '<path d="M7\.5 19H4\.5A2\.5 2\.5 0 0 1 2 16\.5v-9A2\.5 2\.5 0 0 1 4\.5 5H7\.5"\/><rect x="10" y="5" width="12" height="14" rx="2\.5" fill="currentColor"\/>'/);
    assert.match(html, /id="tab-switcher-close-duplicates"[\s\S]*?<path d="M7\.5 19H4\.5A2\.5 2\.5 0 0 1 2 16\.5v-9A2\.5 2\.5 0 0 1 4\.5 5H7\.5"\/><rect x="10" y="5" width="12" height="14" rx="2\.5" fill="currentColor"\/>/);
    assert.doesNotMatch(workspace, /tabs_close_duplicates'\), icon: 'copy'/);
  });

  it('gives the switcher a header with count and a close-all footer', () => {
    for (const lang of ['en', 'es']) {
      for (const key of ['tabs_close_all_confirm_other', 'tabs_close_all_confirm_one', 'tabs_close_all_confirm_action']) {
        assert.ok(ui[lang][key], `${lang}.${key}`);
      }
    }
    assert.match(html, /id="tab-switcher-close-all"/);
    assert.match(html, /id="tab-switcher-close-confirm"/);
    assert.match(html, /id="tab-switcher-close-cancel"/);
    assert.match(html, /id="tab-switcher-close-confirm-btn"/);
    assert.match(html, /id="tab-switcher-count"/);
    assert.match(workspace, /\$\('tab-switcher-count'\)\.textContent = model\.tabs\.length;/);
    assert.match(workspace, /\$\('tab-switcher-close-all'\)\.disabled = !model\.tabs\.length;/);
    assert.match(workspace, /\$\('tab-switcher-close-all'\)\.addEventListener\('click', \(\) => \{\s*setCloseAllConfirmation\(true, true\);/);
    assert.match(workspace, /\$\('tab-switcher-close-confirm-btn'\)\.addEventListener\('click', \(\) => \{[\s\S]*?closeTabs\(model\.tabs\.map\(tab => tab\.id\)\);/);
    assert.match(tabsCss, /\.tab-switcher-head \{/);
    assert.match(tabsCss, /\.tab-switcher-close-all \{/);
    assert.match(tabsCss, /#tab-switcher-list::-webkit-scrollbar \{ width: 6px; \}/);
    assert.match(tabsCss, /#tab-switcher-list::-webkit-scrollbar-button \{ display: none; \}/);
  });

  it('localizes the modal helper lines in both languages', () => {
    for (const lang of ['en', 'es']) {
      for (const key of ['config_intro', 'props_intro', 'resize_intro', 'adjust_intro', 'print_export_intro']) {
        assert.ok(ui[lang][key], `${lang}.${key}`);
        assert.match(html, new RegExp(`data-i18n="${key}"`));
      }
    }
  });

  it('styles the plus button as a square bordered action like the suite', () => {
    assert.match(tabsCss, /\.tab-bar-button\s*\{[^}]*width: 28px;[^}]*height: 28px;/);
    assert.match(html, /id="image-tabs-open"[\s\S]*?<path d="M12 5v14"\/><path d="M5 12h14"\/>/);
  });

  it('drags tabs with a pointer ghost clamped to the strip instead of native DnD', () => {
    // Native drag and drop let the OS ghost wander across the whole interface.
    assert.doesNotMatch(workspace, /shell\.draggable = true/);
    assert.doesNotMatch(workspace, /cyberviewer-tab/);
    assert.match(workspace, /const TAB_DRAG_THRESHOLD = 6;/);
    assert.match(workspace, /function bindTabDrag\(\) \{/);
    assert.match(workspace, /bindTabDrag\(\);/);
    assert.match(workspace, /model\.moveTo\(drag\.id, drag\.originIndex\);/);
    assert.match(tabsCss, /\.image-tab-ghost \{/);
    assert.match(tabsCss, /body\.tab-drag-active \{ user-select: none; \}/);
  });

  it('wraps the tab filter in the suite search field with icon and underline', () => {
    assert.match(html, /<div class="tab-search-field">\s*<span class="tab-search-icon" aria-hidden="true">[\s\S]*?<\/span>\s*<input id="tab-search"[^>]*>\s*<span class="search-underline" aria-hidden="true"><\/span>\s*<\/div>/);
    assert.match(tabsCss, /\.tab-search-field:focus-within \{[\s\S]*?box-shadow:/);
    assert.match(tabsCss, /\.tab-search-field:focus-within \.tab-search-icon \{ color: var\(--cyber-accent\); \}/);
    assert.match(tabsCss, /#tab-search \{[\s\S]*?outline: none;[\s\S]*?caret-color: var\(--cyber-accent\);/);
    assert.doesNotMatch(tabsCss, /#tab-search:focus \{ outline:/);
    assert.match(appCss, /\.tab-search-field:focus-within \.search-underline/);
  });
});
