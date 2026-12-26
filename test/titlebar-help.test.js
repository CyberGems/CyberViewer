'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
const ui = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');

function mainMenuMarkup() {
  const start = html.indexOf('<div id="main-menu"');
  const end = html.indexOf('<button class="win-btn', start);
  assert.ok(start >= 0 && end > start, 'main menu markup should be present');
  return html.slice(start, end);
}

function helpMarkup() {
  const menu = mainMenuMarkup();
  const start = menu.indexOf('data-i18n="menu_help"');
  const end = menu.indexOf('data-action="quit"', start);
  assert.ok(start >= 0 && end > start, 'Help flyout markup should be present');
  return menu.slice(start, end);
}

describe('title bar Help menu', () => {
  const expectedPairs = [
    ['help-shortcuts', 'menu_help_shortcuts'],
    ['help-docs', 'menu_help_docs'],
    ['help-faq', 'menu_help_faq'],
    ['help-changelog', 'menu_help_changelog'],
    ['help-report-issue', 'menu_help_report_issue'],
    ['help-copy-diagnostics', 'about_copy_diagnostics'],
    ['help-star', 'github_star'],
    ['help-website', 'menu_help_website'],
    ['help-donate', 'menu_help_donate'],
    ['show-tray-pin-reminder', 'menu_help_pin'],
    ['check-updates', 'menu_help_check_updates'],
    ['about', 'menu_help_about']
  ];

  it('keeps every Help label translated in all six shipped languages', () => {
    const languages = ['en', 'es', 'de', 'fr', 'it', 'pt'];
    for (const lang of languages) {
      for (const [, key] of expectedPairs) {
        assert.equal(typeof ui[lang][key], 'string', `${lang} missing ${key}`);
        assert.ok(ui[lang][key].trim().length > 0, `${lang} empty ${key}`);
      }
    }
    const en = ui.en;
    assert.equal(en.menu_help_shortcuts, 'Keyboard shortcuts');
    assert.equal(en.menu_help_docs, 'Online documentation');
    assert.equal(en.menu_help_faq, 'FAQ');
    assert.equal(en.menu_help_changelog, 'Changelog');
    assert.equal(en.menu_help_report_issue, 'Report an issue');
    assert.equal(en.about_copy_diagnostics, 'Copy diagnostic info');
    assert.equal(en.menu_help_website, 'Official website');
    assert.equal(en.menu_help_pin, 'Keep visible in tray...');
    assert.equal(en.menu_help_check_updates, 'Check for updates...');
    assert.equal(en.menu_help_about, 'About CyberViewer...');
    const es = ui.es;
    assert.equal(es.menu_help_docs, 'Documentación online');
    assert.equal(es.menu_help_changelog, 'Registro de cambios');
    assert.equal(es.menu_help_report_issue, 'Reportar un problema');
    assert.equal(es.menu_help_pin, 'Mantener visible en la bandeja...');
  });

  it('uses the suite Help order, separators, icons and layer actions', () => {
    const help = helpMarkup();
    const pairs = [...help.matchAll(/<button class="menu-item" data-action="([^"]+)"[^>]*><span class="menu-label" data-i18n="([^"]+)">/g)]
      .map((m) => [m[1], m[2]]);
    assert.deepEqual(pairs, expectedPairs);
    assert.ok(help.includes('class="menu-sub menu-help-sub"'), 'Help flyout uses unclipped menu-help-sub surface');
    assert.match(help, /data-action="show-tray-pin-reminder"[^>]*data-tray-only/);
    assert.match(help, /class="menu-divider" data-tray-only/);
    assert.match(appJs, /menu_help_website: 'gem'/);
    assert.doesNotMatch(appJs, /menu_help_website: 'globe'/);
    assert.match(appJs, /case 'help-shortcuts':\s*setShortcutsPopoverOpen\(true\);/);
    assert.match(appJs, /case 'help-report-issue':\s*openTitlebarHelpLink\('issues'\);/);
    assert.match(appJs, /case 'help-copy-diagnostics':/);
    assert.match(appJs, /window\.electronAPI\.copyDiagnostics/);
    assert.ok(appJs.includes("issues: 'https://github.com/CyberGems/CyberViewer/issues'"));
    assert.ok(appJs.includes("changelog: 'https://github.com/CyberGems/CyberViewer/blob/main/CHANGELOG.md'"));
    assert.match(css, /\.menu-help-sub\s*\{[^}]*width:\s*max-content;[^}]*max-width:\s*none;/);
    assert.match(css, /\.menu-help-sub \.menu-label\s*\{[^}]*overflow:\s*visible;[^}]*text-overflow:\s*clip;/);
  });

  it('keeps Configuration as a dedicated accessible title-bar control', () => {
    const menu = mainMenuMarkup();
    assert.doesNotMatch(menu, /data-action="preferences"/);
    const config = html.indexOf('id="btn-config"');
    const burger = html.indexOf('<div class="menu-wrap">');
    assert.ok(config >= 0 && config < burger, 'Configuration should be beside the burger');
    assert.match(html, /id="btn-config"[^>]*data-i18n-aria="config"/);
    assert.match(html, /id="btn-menu"[^>]*aria-haspopup="true"[^>]*aria-expanded="false"/);
  });

  it('keeps the active filename in the window title bar and reserves its banner for fullscreen', () => {
    assert.match(html, /<div id="titlebar-filename"[^>]*role="heading" aria-level="1"/);
    assert.doesNotMatch(html, /id="top-hints"/);
    assert.match(css, /body:not\(\.ghost-mode\) #viewer-filename\s*\{\s*display:\s*none !important;/);
    assert.match(css, /body\.ghost-mode \.titlebar-filename\s*\{\s*display:\s*none;/);
    assert.match(html, /id="titlebar-filename"[^>]*data-empty="true"[^>]*>[\s\S]*class="titlebar-filename-base"[\s\S]*class="titlebar-filename-extension"/);
    assert.match(css, /\.titlebar-filename-base\s*\{[\s\S]*?text-overflow:\s*ellipsis;/);
    assert.match(css, /\.titlebar-filename-extension\s*\{[\s\S]*?flex:\s*0 0 auto;/);
    assert.match(css, /\.titlebar-filename-extension\s*\{[\s\S]*?color:\s*color-mix\([\s\S]*?opacity:\s*0\.78;/);
    assert.match(appJs, /function syncFilenameDisplays\(image = state\.images\[state\.current\]\)/);
    assert.match(appJs, /splitFilenameExtension\(name\)/);
    assert.match(css, /\.titlebar-filename\s*\{[^}]*-webkit-app-region:\s*drag !important;/);
    // The card always carries the full path of the active file: a name that
    // does not fit reads complete without opening Properties.
    assert.match(appJs, /titlebarFilename\.dataset\.fullPath = filePath \|\| name \|\| ''/);
    assert.match(appJs, /const label = title\.dataset\.fullPath \|\| title\.dataset\.fullName \|\| ''/);
    assert.match(appJs, /setCyberTooltip\(title, label\)/);
    assert.match(appJs, /getPointerInWindow\(\)/);
    assert.match(css, /\.titlebar-filename\.cyber-tooltip::after\s*\{\s*content:\s*none;/);
    assert.doesNotMatch(appJs, /filename\.addEventListener\('pointerdown'|electronAPI\.dragTitle/);
  });

  it('uses distinct fullscreen and slideshow icon silhouettes', () => {
    const fs = html.match(/id="btn-fs-hud"[\s\S]*?<\/button>/);
    const slideshow = html.match(/id="btn-slideshow"[\s\S]*?<\/button>/);
    assert.ok(fs && slideshow, 'fullscreen and slideshow buttons should be present');
    assert.match(fs[0], /data-i18n-aria="fs_title"[\s\S]*?M9 4H4v5M4 4l5 5M15 4h5v5M20 4l-5 5M4 15v5h5M4 20l5-5M15 20h5v-5M20 20l-5-5/);
    assert.match(slideshow[0], /data-i18n-aria="ss_title"[\s\S]*?<path d="M6 8H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1"\/>[\s\S]*?<rect x="6" y="5" width="15" height="15" rx="2"\/>[\s\S]*?M12 10v5l4-2\.5-4-2\.5z/);
    assert.match(appJs, /menu_slideshow: 'presentation'/);
    assert.match(appJs, /'presentation': '<rect x="6" y="5"/);
    assert.match(appJs, /'fullscreen': '<path d="M9 4H4v5M4 4l5 5/);
  });

  it('provides the shortcut guide from a compact title-bar button', () => {
    assert.match(html, /id="btn-shortcuts"[^>]*aria-controls="shortcuts-popover"/);
    assert.match(html, /id="shortcuts-popover"[^>]*role="dialog"/);
    assert.match(appJs, /function setShortcutsPopoverOpen\(open\)/);
    assert.match(appJs, /if \(closeShortcutsPopover\(\)\)/);
    for (const lang of ['en', 'es']) {
      assert.equal(typeof ui[lang].shortcuts_title, 'string');
      assert.ok(ui[lang].shortcuts_title.trim().length > 0);
    }
  });

  it('opens the shortcut guide from the tray Help menu even when the title-bar button is hidden', () => {
    assert.match(appJs, /const next = !!open;\s*popover\.hidden = !next;/);
    assert.match(mainJs, /if \(action === 'help-shortcuts'\) \{\s*showFromTray\(\);\s*if \(win && !win\.isDestroyed\(\)\) win\.webContents\.send\('menu-action', \{ action: 'show-shortcuts' \}\);\s*return;\s*\}/);
    assert.match(appJs, /case 'show-shortcuts':\s*setShortcutsPopoverOpen\(true\);\s*break;/);
  });

  it('suppresses shortcuts button tooltip when open and provides an expanded 2-column shortcuts cheat sheet', () => {
    // Tooltip suppression when open (titlebar tooltip card guard, CyberNotes style)
    assert.match(appJs, /function ttSuppressedWhileOpen\(el\)[\s\S]*?btn-shortcuts[\s\S]*?shortcuts-popover/);
    assert.match(appJs, /function ttShow\(el\)\s*\{\s*if \(restorePointerPending\) return;\s*if \(Date\.now\(\) < ttRestoreSuppressUntil\) return;[\s\S]*?if \(ttSuppressedWhileOpen\(el\)\) return;/);
    // Every portaled tooltip honors the "disable all tooltips" setting.
    assert.match(appJs, /if \(document\.body\.classList\.contains\('no-tooltips'\)\) return;/);
    assert.match(appJs, /button\.classList\.toggle\('open',\s*next\);[\s\S]*?gridImage\.hidden = video;\s*gridVideo\.hidden = !video;\s*\}\s*button\.blur\(\);/);

    // 2-column grid structure in HTML & CSS
    assert.match(html, /class="shortcuts-grid"[\s\S]*?class="shortcuts-col"[\s\S]*?data-i18n="shortcuts_sec_view"[\s\S]*?data-i18n="shortcuts_sec_edit"/);
    assert.match(css, /\.shortcuts-grid\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*1fr 1fr;/);
    assert.match(css, /\.shortcuts-grid\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
    assert.match(appJs, /document\.body\.appendChild\(shortcutsPopover\);/);
    assert.match(css, /\.shortcuts-popover\s*\{[\s\S]*?right:\s*clamp\(12px,\s*calc\(100vw - 672px\),\s*138px\);[\s\S]*?width:\s*min\(660px,\s*calc\(100vw - 24px\)\);[\s\S]*?max-height:\s*calc\(100vh - 66px\);[\s\S]*?-webkit-backdrop-filter:\s*blur\(26px\) saturate\(145%\);[\s\S]*?backdrop-filter:\s*blur\(26px\) saturate\(145%\);/);
    assert.doesNotMatch(css, /\.shortcuts-popover\s*\{[^}]*scrollbar-width:\s*thin;/);
    assert.match(css, /\.shortcuts-popover::-webkit-scrollbar\s*\{[\s\S]*?width:\s*6px;/);
    assert.match(css, /\.shortcuts-popover::-webkit-scrollbar-thumb\s*\{[\s\S]*?rgba\(var\(--cyber-accent-rgb\),\s*0\.35\);/);
    assert.match(css, /\.shortcuts-list dd\s*\{[\s\S]*?white-space:\s*normal;/);
    assert.doesNotMatch(css, /\.shortcuts-list dd\s*\{[^}]*text-overflow:\s*ellipsis;/);

    // Header mode indicator and audited per-mode sheets
    assert.match(html, /id="shortcuts-popover-mode"[^>]*data-i18n="shortcuts_mode_image"/);
    assert.match(appJs, /const modeKey = !video \? 'shortcuts_mode_image' : \(audio \? 'shortcuts_mode_audio' : 'shortcuts_mode_video'\);/);
    const imgGrid = html.slice(html.indexOf('id="shortcuts-grid-image"'), html.indexOf('id="shortcuts-grid-video"'));
    const vidGrid = html.slice(html.indexOf('id="shortcuts-grid-video"'), html.indexOf('</section>', html.indexOf('id="shortcuts-grid-video"')));
    assert.doesNotMatch(imgGrid, /video-shortcuts/);
    assert.equal((vidGrid.match(/class="shortcuts-col"/g) || []).length, 2, 'video/audio shortcuts sheet uses 2 balanced columns');
    assert.match(vidGrid, /<kbd>P<\/kbd><\/dt><dd data-i18n="shortcuts_props"/);
    assert.doesNotMatch(vidGrid, /<kbd>Ctrl<\/kbd><kbd>I<\/kbd>/);
    assert.match(vidGrid, /data-i18n="shortcuts_sec_tabs"/);
    assert.match(vidGrid, /data-i18n="shortcuts_show_folder"/);
    assert.match(vidGrid, /data-i18n="shortcuts_mp3_save_tags"/);

    // Key combinations present
    const expectedKeys = [
      '<kbd>B</kbd>', '<kbd>A</kbd>', '<kbd>S</kbd>', '<kbd>Ctrl</kbd><kbd>O</kbd>',
      '<kbd>Alt</kbd><kbd>O</kbd>',
      '<kbd>F</kbd>', '<kbd>Q</kbd><kbd>E</kbd>', '<kbd>H</kbd>',
      '<kbd>C</kbd>', '<kbd>R</kbd>', '<kbd>J</kbd>', '<kbd>Ctrl</kbd><kbd>C</kbd>',
      '<kbd>Ctrl</kbd><kbd>V</kbd>', '<kbd>Del</kbd>', '<kbd>Esc</kbd>'
    ];
    for (const key of expectedKeys) {
      assert.ok(html.includes(key), `shortcuts popover should contain ${key}`);
    }

    // Bilingual localization for all added keys
    const i18nKeys = [
      'shortcuts_sec_view', 'shortcuts_sec_edit', 'shortcuts_1_1', 'shortcuts_slideshow',
      'shortcuts_rotate', 'shortcuts_flip', 'shortcuts_adjust', 'shortcuts_copy',
      'shortcuts_paste', 'shortcuts_favorite', 'shortcuts_delete', 'shortcuts_close', 'menu_open_folder',
      'shortcuts_props', 'shortcuts_about', 'shortcuts_help', 'shortcuts_config',
      'shortcuts_menu', 'shortcuts_min', 'shortcuts_max', 'shortcuts_close_window',
      'titlebar_about'
    ];
    for (const lang of ['en', 'es']) {
      for (const key of i18nKeys) {
        assert.equal(typeof ui[lang][key], 'string', `${lang}.${key} should be defined`);
        assert.ok(ui[lang][key].trim().length > 0);
      }
    }
  });

  it('filters the shortcut guide with a search field and clears the query before closing', () => {
    const searchStart = html.indexOf('id="shortcuts-search-input"');
    const gridStart = html.indexOf('id="shortcuts-grid-image"');
    const clearStart = html.indexOf('id="shortcuts-search-clear"');
    const emptyStart = html.indexOf('id="shortcuts-search-empty"');
    assert.ok(searchStart > html.indexOf('id="shortcuts-popover"') && clearStart > searchStart && emptyStart > clearStart && gridStart > emptyStart);
    assert.match(html, /id="shortcuts-search-input"[^>]*data-i18n-placeholder="shortcuts_search_placeholder"[^>]*data-i18n-aria="shortcuts_search_placeholder"/);
    assert.match(html, /id="shortcuts-search-clear"[^>]*data-i18n-aria="shortcuts_search_clear"[^>]*hidden/);
    assert.match(html, /id="shortcuts-search-empty"[^>]*role="status"[^>]*aria-live="polite"[^>]*hidden/);
    assert.ok(html.indexOf('js/settings-search.js') < html.indexOf('js/shortcuts-search.js'));
    assert.ok(html.indexOf('js/shortcuts-search.js') < html.indexOf('js/app.js'));
    assert.match(appJs, /function applyShortcutsSearch\(\)/);
    assert.match(appJs, /window\.CVShortcutsSearch/);
    assert.match(appJs, /shortcutsSearchInput\.addEventListener\('input', applyShortcutsSearch\)/);
    assert.match(appJs, /if \(!\$\('shortcuts-popover'\)\?\.hidden && shortcutsSearchHasQuery\(\)\)[\s\S]*?clearShortcutsSearch\(\);/);
    const searchCss = css.slice(css.indexOf('  .shortcuts-search {'), css.indexOf('  .shortcuts-sub {'));
    assert.ok(searchCss.length > 0);
    assert.doesNotMatch(searchCss, /#[0-9a-fA-F]{3,8}/);
    assert.doesNotMatch(searchCss, /rgba?\(\s*\d/);
    for (const token of ['var(--cyber-accent-rgb)', 'var(--cyber-accent)', 'var(--cyber-muted)', 'var(--cyber-text)', 'var(--cyber-tint-rgb)']) {
      assert.ok(searchCss.includes(token), `shortcut search CSS should use ${token}`);
    }
    assert.match(css, /\.shortcuts-search-clear\[hidden\],[\s\S]*?\.shortcuts-list > div\[hidden\][\s\S]*?display:\s*none;/);
    const keys = ['shortcuts_search_placeholder', 'shortcuts_search_clear', 'shortcuts_search_empty'];
    for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      for (const key of keys) {
        assert.equal(typeof ui[code][key], 'string', `${code}.${key} should exist`);
        assert.ok(ui[code][key].trim().length > 0, `${code}.${key} should not be empty`);
        if (code !== 'en') assert.notEqual(ui[code][key], ui.en[key], `${code}.${key} must be translated`);
      }
    }
  });

  it('announces the folder shortcut that js/app.js handles', () => {
    assert.match(html, /data-action="open-folder"[\s\S]*?menu-shortcut">Alt\+O<\/span>/);
    assert.doesNotMatch(html, /Ctrl\+&#8679;F/);
    assert.match(html, /<kbd>Alt<\/kbd><kbd>O<\/kbd>[\s\S]*?data-i18n="menu_open_folder"/);
    assert.match(appJs, /if \(e\.altKey && !isCtrl && !e\.shiftKey && e\.key\.toLowerCase\(\) === 'o'\)/);
  });

  it('uses CyberViewer destinations and the existing external-link bridge', () => {
    const urls = [
      'https://github.com/CyberGems/CyberViewer/wiki',
      'https://github.com/CyberGems/CyberViewer/wiki/FAQ',
      'https://github.com/CyberGems/CyberViewer/releases',
      'https://cybergems.org',
      'https://github.com/CyberGems/CyberViewer#%EF%B8%8F-donate'
    ];
    for (const url of urls) assert.ok(appJs.includes(url), `missing URL: ${url}`);
    assert.match(appJs, /window\.electronAPI\.openExternal\(url\)/);
  });

  it('uses localized glass for menus without affecting the viewer surface', () => {
    assert.match(css, /\.menu-panel,\s*\.menu-sub\s*\{[\s\S]*?background:\s*[\s\S]*?border-color:[\s\S]*?box-shadow:/);
    assert.match(css, /\.menu-panel,[\s\S]*?\.menu-sub[\s\S]*?-webkit-backdrop-filter:\s*blur\(26px\) saturate\(145%\);[\s\S]*?backdrop-filter:\s*blur\(26px\) saturate\(145%\);/);
    assert.match(css, /@supports\s+not\s+\(\(backdrop-filter:\s*blur\(1px\)\)\s+or\s+\(-webkit-backdrop-filter:\s*blur\(1px\)\)\)/);
  });

  it('portals the burger menu out of the composited titlebar for reliable blur', () => {
    assert.match(appJs, /document\.body\.appendChild\(panel\);/);
    assert.match(appJs, /panel\.classList\.add\('main-menu-portal'\);/);
    assert.match(appJs, /!panel\.contains\(e\.target\)\s*&&\s*!btn\.contains\(e\.target\)/);
    assert.match(css, /\.menu-panel\.main-menu-portal\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?right:\s*auto;/);
  });

  it('unifies right-side titlebar controls and refines separator line thickness', () => {
    assert.match(html, /id="btn-shortcuts"[^>]*>[\s\S]*?<svg class="win-ico"/);
    assert.match(html, /id="win-min"[^>]*>[\s\S]*?<svg class="win-ico"/);
    assert.match(html, /id="win-max"[^>]*>[\s\S]*?<svg class="win-ico"/);
    assert.match(html, /id="win-close"[^>]*>[\s\S]*?<svg class="win-ico"/);
    assert.match(css, /\.win-ico\s*\{\s*width:\s*15px;\s*height:\s*15px;/);
    assert.match(css, /\.menu-ico\s*\{\s*width:\s*15px;\s*height:\s*15px;/);
    assert.match(css, /\.titlebar-config-glyph\s*\{[\s\S]*?width:\s*15px;\s*height:\s*15px;/);

    // The titlebar separator is a crisp 1px hairline: solid accent, no edge
    // fade and no glow, so it reads as a fine line on every theme.
    assert.match(css, /#topbar::after\s*\{[^}]*background:\s*rgba\(var\(--cyber-accent-rgb\),\s*0\.22\);[^}]*\}/);
    assert.doesNotMatch(css, /#topbar::after\s*\{[^}]*box-shadow:/);
    assert.match(css, /body:not\(\.window-maximized\)::after\s*\{[\s\S]*?box-shadow:\s*0 -1px 2px rgba\(var\(--cyber-accent-rgb\),\s*0\.15\);/);
  });

  it('separates the app controls from the window controls with a neutral crisp divider', () => {
    // The divider sits between the app/action buttons and the window controls
    assert.match(html, /class="win-sep" aria-hidden="true"><\/div>\s*<button class="win-btn" id="win-min"/);
    assert.match(css, /\.win-sep\s*\{[^}]*width:\s*1px;[^}]*height:\s*20px;[^}]*background:\s*var\(--cyber-border\);[^}]*\}/);
  });

  it('clears the stuck hover highlight on the minimize button after window restore', () => {
    // main process notifies the renderer on restore (minimize → taskbar) and
    // show (minimize → tray), the two paths that leave :hover stuck
    assert.match(mainJs, /win\.on\('restore', \(\) => \{[\s\S]*?webContents\.send\('window-restore'\)/);
    assert.match(mainJs, /win\.on\('show', \(\) => \{[\s\S]*?webContents\.send\('window-restore'\)/);
    // preload bridge
    assert.match(preload, /onWindowRestore:\s*\(cb\)\s*=>\s*ipcRenderer\.on\('window-restore',\s*\(\)\s*=>\s*cb\(\)\)/);
    assert.match(mainJs, /screenX: pointer\.x,\s*screenY: pointer\.y/);
    assert.match(appJs, /onWindowRestore\(\(\) => \{[\s\S]*?beginRestorePointerGuard\(\)/);
    assert.match(appJs, /function ttShow\(el\)\s*\{\s*if \(restorePointerPending\) return;/);
    assert.match(appJs, /Math\.abs\(pointer\.screenX - restorePointerAnchor\.screenX\) < 2/);
    assert.match(css, /body\.restore-pointer-pending #win-min:hover\s*\{[^}]*background:\s*none;/);
  });

  it('mirrors the CyberNotes title bar: hotkeys on every control with tooltip badges', () => {
    // Hotkey wiring in the global keydown handler
    assert.match(appJs, /case 'm': e\.preventDefault\(\); \$\('btn-menu'\)\.click\(\); return;/);
    assert.match(appJs, /if \(updateBtn && updateBtn\.style\.display !== 'none'\) updateBtn\.click\(\);/);
    // Window controls use the Windows gestures (Win+Down / Win+Up), so the
    // title bar no longer defines Alt+N or Alt+X handlers.
    assert.doesNotMatch(appJs, /case 'n':/);
    assert.doesNotMatch(appJs, /case 'x':/);
    assert.match(appJs, /if \(e\.key === 'F4'\) \{ e\.preventDefault\(\); if \(isElectron\) window\.electronAPI\.close\(\); return; \}/);
    assert.match(appJs, /if \(e\.key === 'F1'\) \{ e\.preventDefault\(\); \$\('btn-about'\)\.click\(\); return; \}/);
    assert.match(appJs, /if \(e\.key === '\?'\) \{ e\.preventDefault\(\); setShortcutsPopoverOpen\(\$\('shortcuts-popover'\)\.hidden\); return; \}/);

    // Titlebar controls with portaled tooltips carry a hotkey badge.
    // The update button has none: its Alt+U shortcut never existed, and F1
    // opens the same About dialog the button opens.
    const badges = [
      ['logo-trigger', 'F1'],
      ['btn-shortcuts', '?'], ['btn-config', 'Ctrl+,'], ['btn-menu', 'Alt+M'],
      ['btn-about', 'F1'], ['win-min', 'Win+↓'], ['win-max', 'Win+↑'], ['win-close', 'Alt+F4']
    ];
    for (const [id, kbd] of badges) {
      const escaped = kbd.replace(/[+,?]/g, m => '\\' + m);
      assert.match(html, new RegExp(`id="${id}"[^>]*data-tooltip-kbd="${escaped}"`), `${id} should badge ${kbd}`);
    }

    // Minimize drops its badge while maximized, because Win+Down restores then.
    assert.match(appJs, /delete minBtn\.dataset\.tooltipKbd;/);
    assert.match(appJs, /minBtn\.dataset\.tooltipKbd = 'Win\+↓';/);

    // Tooltip card renders each key token as its own <kbd> chip (CyberNotes naming)
    assert.match(appJs, /function ttRenderKbd\(kbdText\)/);
    assert.match(appJs, /kbd\.className = 'tooltip-shortcut-key';/);
    assert.match(css, /#titlebar-tooltip \.tooltip-shortcut-key\s*\{[\s\S]*?font-size:\s*9px;/);
    assert.match(css, /#titlebar-tooltip\.is-visible\s*\{[\s\S]*?opacity:\s*1;/);
  });

  it('swaps the burger for a lucide More (...) icon like CyberNotes', () => {
    const menu = html.match(/id="btn-menu"[\s\S]*?<\/button>/);
    assert.ok(menu, 'menu button markup should be present');
    // lucide MoreHorizontal: three horizontal dots
    assert.match(menu[0], /<svg class="menu-ico"[^>]*><circle cx="5" cy="12" r="1"\/><circle cx="12" cy="12" r="1"\/><circle cx="19" cy="12" r="1"\/><\/svg>/);
    assert.doesNotMatch(menu[0], /M4 7h16/);
    assert.match(html, /id="btn-menu"[^>]*data-i18n-tt="menu"[^>]*data-tooltip-kbd="Alt\+M"/);
  });

  it('replaces the titlebar Properties button with the Favorites view toggle', () => {
    assert.doesNotMatch(html, /id="titlebar-properties-btn"/);
    assert.doesNotMatch(appJs, /titlebar-properties-btn/);
    const toggle = html.match(/<button[^>]*id="btn-toggle-favs"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(toggle, 'the Favorites toggle should be present');
    assert.match(toggle[0], /class="win-btn titlebar-favs-toggle"/);
    assert.match(toggle[0], /data-i18n-tt="sidebar_show_favorites"/);
    assert.match(toggle[0], /data-i18n-aria="aria_show_favs"/);
    assert.match(toggle[0], /aria-pressed="false"/);
    assert.match(toggle[0], /<svg class="win-ico"[\s\S]*m12 3 2\.8 5\.7/);
    const toggleIndex = html.indexOf('id="btn-toggle-favs"');
    const shortcutsIndex = html.indexOf('id="btn-shortcuts"');
    assert.ok(toggleIndex > html.indexOf('id="titlebar-update-btn"') && toggleIndex < shortcutsIndex);
    const sidebar = html.slice(html.indexOf('<div id="sidebar">'), html.indexOf('<div id="sidebar-scroll">'));
    assert.doesNotMatch(sidebar, /id="btn-toggle-favs"/);
    assert.match(appJs, /\['logo-trigger', 'titlebar-update-btn', 'btn-toggle-favs', 'btn-shortcuts'/);
    assert.match(appJs, /CVI18n\.t\(showing \? 'sidebar_show_full_gallery' : 'sidebar_show_favorites'\)/);
    assert.match(appJs, /btn\.classList\.toggle\('active', showing\)/);
    assert.match(appJs, /\$\('btn-toggle-favs'\)\.addEventListener\('click', toggleFavoritesView\)/);
    assert.match(css, /\.win-btn\.titlebar-favs-toggle\.active\s*\{[\s\S]*?color: var\(--cyber-star-ink\);[\s\S]*?background: rgba\(var\(--cyber-star-rgb\), 0\.14\);/);
    assert.match(css, /\.win-btn\.titlebar-favs-toggle\.active \.win-ico \{ fill: currentColor; \}/);
    assert.doesNotMatch(css, /#sidebar-folder #btn-toggle-favs/);
  });

  it('provides CyberPaste-style square titlebar update button and removes obsolete burger badge', () => {
    // Titlebar markup placement: icon-only square button preceding the shortcuts button
    const updateBtnIdx = html.indexOf('id="titlebar-update-btn"');
    const shortcutsIdx = html.indexOf('id="btn-shortcuts"');
    assert.ok(updateBtnIdx > 0, 'titlebar-update-btn must be present in CyberViewer.html');
    assert.ok(shortcutsIdx > updateBtnIdx, 'titlebar-update-btn must precede shortcuts button');
    const updateBtn = html.match(/id="titlebar-update-btn"[\s\S]*?<\/button>/);
    assert.ok(updateBtn, 'titlebar-update-btn markup should be present');
    assert.match(updateBtn[0], /<svg viewBox="0 0 24 24"[\s\S]*?<line x1="12" y1="5" x2="12" y2="19"[\s\S]*?<polyline points="19 12 12 19 5 12"/);
    assert.doesNotMatch(updateBtn[0], /titlebar-update-label|titlebar-update-icon/);

    // Square update button keeps its accent fill without a border or glow.
    assert.match(css, /\.titlebar-update-btn\s*\{[\s\S]*?height:\s*32px;[\s\S]*?width:\s*32px;[\s\S]*?border-radius:\s*var\(--radius-md\);/);
    const updateButtonStyle = css.match(/\.titlebar-update-btn\s*\{([^}]*)\}/)[1];
    const updateHoverStyle = css.match(/\.titlebar-update-btn:hover,\s*\.titlebar-update-btn:focus-visible\s*\{([^}]*)\}/)[1];
    assert.match(updateButtonStyle, /border:\s*0;/);
    assert.match(updateButtonStyle, /background:\s*rgba\(var\(--cyber-accent-rgb\),\s*0\.1\);/);
    assert.doesNotMatch(updateButtonStyle + updateHoverStyle, /box-shadow|border-color/);
    assert.match(css, /\.titlebar-update-btn svg\s*\{[^}]*transform-origin:\s*center;/);
    assert.match(css, /\.titlebar-update-btn:active\s*\{[\s\S]*?transform:\s*scale\(0\.95\);/);
    // Soft, relaxed motion-safe pulse (3.5s ease-in-out), no badges, no per-state recolor
    assert.match(css, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.titlebar-update-btn\s*\{[^}]*?animation:\s*titlebar-update-pulse 3\.5s ease-in-out infinite;/);
    assert.match(css, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.titlebar-update-btn\s*\{[^}]*\}\s*\.titlebar-update-btn svg\s*\{[^}]*transition:\s*transform 0\.2s ease;[^}]*\}\s*\.titlebar-update-btn:hover svg,\s*\.titlebar-update-btn:focus-visible svg\s*\{\s*transform:\s*scale\(1\.1\);/);
    assert.doesNotMatch(css, /\.titlebar-update-btn:hover svg\s*\{[^}]*translateY/);
    assert.match(css, /@keyframes titlebar-update-pulse\s*\{\s*0%,\s*100%\s*\{\s*opacity:\s*1;\s*\}\s*50%\s*\{\s*opacity:\s*0\.5;\s*\}\s*\}/);
    assert.doesNotMatch(css, /\.titlebar-update-btn\.ready\s*\{/);
    assert.doesNotMatch(css, /\.titlebar-update-label-wrap\s*\{/);
    assert.doesNotMatch(css, /\.update-menu-badge\s*\{/);

    // Icon-only button: the standalone label key is gone from both locales
    assert.equal(ui.en.titlebar_update_btn, undefined);
    assert.equal(ui.es.titlebar_update_btn, undefined);

    // The titlebar and Alt+U reopen the same pending notice.
    assert.match(appJs, /function syncTitleBarUpdateButton\(\)/);
    assert.match(appJs, /const pending = pendingUpdate\(\);\s*button\.style\.display = pending \? 'inline-flex' : 'none';/);
    assert.match(appJs, /titlebarUpdateBtn\.addEventListener\('click',[\s\S]*?openUpdatePopup\(e.currentTarget\);/);
    assert.match(appJs, /case 'u':\s*\{[\s\S]*?\$\('titlebar-update-btn'\)[\s\S]*?updateBtn.click\(\);/);
  });

  it('opens the notice on a manual check while keeping the result in About', () => {
    assert.match(appJs, /checkResult = 'available';\s*manualVersion = result.version;[\s\S]*?openUpdatePopup\(/);
    assert.match(appJs, /id="about-btn-update"[\s\S]*?id="about-update-status"/);
    assert.doesNotMatch(appJs, /id="about-(?:update-banner|update-details|update-progress|release-notes|auto-update-toggle)"/);
  });

  it('provides a dismissible main-window update popup with per-version skip', () => {
    assert.match(appJs, /updatePopupEl\.id = 'update-popup';/);
    assert.match(appJs, /dismissedStage = popupStage\(\);/);
    assert.match(appJs, /app\.updateNotify = \{ \.\.\.app\.updateNotify, skippedVersion: version \};/);
    assert.match(appJs, /notify\.skippedVersion = null;/);
    assert.match(appJs, /window\.electronAPI\.onUpdateStatus\(\(status\) => \{\s*receivedLiveStatus = true;\s*applyUpdateStatus\(status\);/);
    assert.match(css, /#update-popup\s*\{[^}]*position: fixed;[^}]*right: 14px;[^}]*bottom: 48px;/);
    assert.match(css, /#update-popup\.visible\s*\{\s*display: flex;/);
    assert.match(appJs, /button\('release', t.update_view_github\) \+ button\('skip', t.about_skip_version\)[\s\S]*?button\('dismiss', t.update_later\)[\s\S]*?button\('download'/);
    assert.match(appJs, /button\('dismiss', t.update_background\) \+ button\('cancel', t.update_cancel/);
  });
});
