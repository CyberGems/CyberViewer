'use strict';

/**
 * Guard the shared i18n architecture.
 *
 * These assertions are structural, not string-by-string: they fail when a module
 * starts reading a raw catalog again, when a language branch reappears, or when
 * the catalog sources drift from the generated artifacts.
 */
const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

const languages = require(path.join(root, 'i18n', 'languages'));
const i18n = require(path.join(root, 'js', 'i18n'));

const RENDERER_MODULES = [
  'js/app.js',
  'js/workspace.js',
  'js/video-player.js',
  'js/youtube-player.js',
  'js/audio-visualizer.js',
  'js/audio-equalizer.js',
  'js/config-selects.js'
];

describe('language registry', () => {
  it('lists every shipped language once, with a native name and an Intl tag', () => {
    assert.ok(languages.CODES.length >= 2);
    assert.equal(new Set(languages.CODES).size, languages.CODES.length);
    for (const language of languages.LANGUAGES) {
      assert.match(language.code, /^[a-z]{2}$/);
      assert.ok(language.nativeName.length > 0);
      assert.ok(language.intlLocale.length > 0);
      assert.ok(language.htmlLang.length > 0);
    }
    assert.ok(languages.CODES.includes(languages.DEFAULT_LANGUAGE));
  });

  it('resolves auto, regional tags and unknown values to a shipped code', () => {
    assert.equal(languages.resolveLanguage('auto', 'es-MX'), 'es');
    assert.equal(languages.resolveLanguage('auto', 'ja-JP'), languages.DEFAULT_LANGUAGE);
    assert.equal(languages.resolveLanguage('es-419', 'en-US'), 'es');
    assert.equal(languages.resolveLanguage('ja', 'es-ES'), 'es', 'unsupported codes fall back to the system language');
    assert.equal(languages.resolveLanguage('', ''), languages.DEFAULT_LANGUAGE);
    assert.equal(languages.resolveLanguage(null, null), languages.DEFAULT_LANGUAGE);
  });

  it('validates stored settings without accepting unknown languages', () => {
    assert.equal(languages.isValidSetting('auto'), true);
    for (const code of languages.CODES) assert.equal(languages.isValidSetting(code), true);
    assert.equal(languages.isValidSetting('ja'), false);
    assert.equal(languages.isValidSetting(''), false);
    assert.equal(languages.isValidSetting(null), false);
  });
});

describe('renderer runtime', () => {
  it('translates, interpolates and falls back to English', () => {
    i18n.setLanguage('en');
    assert.equal(i18n.language(), 'en');
    assert.equal(i18n.t('toast_path_copied'), 'PATH COPIED');

    i18n.setLanguage('es');
    assert.equal(i18n.t('toast_path_copied'), 'RUTA COPIADA');
    assert.equal(i18n.t('key_that_does_not_exist'), 'key_that_does_not_exist');
    // A missing key in the active language falls back to the reference one.
    assert.equal(typeof i18n.t('toast_path_copied', undefined, 'ui'), 'string');
  });

  it('selects plural families by count and interpolates {count}', () => {
    i18n.setLanguage('en');
    assert.notEqual(i18n.t('tabs_unsaved_rot', { count: 1 }), i18n.t('tabs_unsaved_rot', { count: 3 }));
    assert.match(i18n.t('tabs_close_all_confirm', { count: 4 }), /4/);
  });

  // The close-all confirmation used to pick the `_one` suffix by hand and ask
  // for the bare key otherwise, which the catalog no longer carries, so the
  // label rendered as the raw key. One call has to cover both counts.
  it('resolves the close-all confirmation at any tab count', () => {
    for (const code of ['en', 'es']) {
      i18n.setLanguage(code);
      assert.ok(!i18n.t('tabs_close_all_confirm', { count: 1 }).startsWith('tabs_'), code);
      for (const count of [2, 5, 13]) {
        const label = i18n.t('tabs_close_all_confirm', { count });
        assert.ok(!label.startsWith('tabs_'), `${code} at ${count}`);
        assert.ok(label.includes(String(count)), `${code} at ${count} shows the count`);
      }
    }
  });

  // The category comes from Intl.PluralRules, not from `count === 1`. French and
  // Portuguese treat 0 as `one`, so a binary branch showed the plural at zero.
  it('follows the plural categories of each language', () => {
    i18n.setLanguage('fr');
    const frOne = i18n.t('tabs_unsaved_rot', { count: 1 });
    assert.equal(i18n.t('tabs_unsaved_rot', { count: 0 }), frOne);

    i18n.setLanguage('en');
    assert.notEqual(
      i18n.t('tabs_unsaved_rot', { count: 0 }),
      i18n.t('tabs_unsaved_rot', { count: 1 })
    );

    // Every language resolves a real form at every count, never the key itself.
    for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      i18n.setLanguage(code);
      for (const count of [0, 1, 2, 5, 1000000]) {
        const value = i18n.t('cfg_autobackup_status_count', { count, size: '1 MB' });
        assert.ok(value.length > 0 && !value.startsWith('cfg_'), `${code} at ${count}`);
      }
    }
  });

  // Standalone tray pin tip strings live in the tray namespace in all 6 languages;
  // legacy integrated modal step keys are removed.
  it('provides standalone tray pin tip strings in every shipped locale', () => {
    const keys = [
      'pinTipTitle',
      'pinTipBodyPrefix',
      'pinTipBodySuffix',
      'pinTipDontShow',
      'pinTipGotIt',
      'pinTipOpenSettings',
      'pinTipClose',
      'pinTipOpenError'
    ];
    for (const code of languages.CODES) {
      i18n.setLanguage(code);
      const trayPack = i18n.packFor(code, 'tray');
      for (const key of keys) {
        assert.equal(typeof trayPack[key], 'string', `${code}.tray.${key} missing`);
        assert.ok(trayPack[key].trim().length > 0, `${code}.tray.${key} empty`);
      }
      assert.match(trayPack.pinTipTitle, /CyberViewer/);
    }
    const enUi = i18n.packFor('en', 'ui');
    assert.equal(enUi.tray_pin_step1, undefined);
    assert.equal(enUi.tray_pin_step2, undefined);
    assert.equal(enUi.tray_pin_step_one, undefined);
  });

  it('exposes the tray namespace separately from the renderer catalog', () => {
    i18n.setLanguage('en');
    const tray = i18n.t('recentsTitle', undefined, 'tray');
    assert.ok(tray.length > 0);
    assert.equal(tray, i18n.packFor('en', 'tray').recentsTitle);
    // The renderer catalog does not carry the tray keys.
    assert.equal(i18n.packFor('en', 'ui').recentsTitle, undefined);
  });

  it('formats numbers with the active language locale', () => {
    i18n.setLanguage('es');
    assert.equal(i18n.intlLocale(), 'es-ES');
    assert.equal(i18n.htmlLang(), 'es');
    i18n.setLanguage('en');
    assert.equal(i18n.intlLocale(), 'en-US');
  });
});

describe('catalog sources', () => {
  const localesDir = path.join(root, 'i18n', 'locales');

  it('ships one file per registry language with the same namespaces', () => {
    for (const code of languages.CODES) {
      const file = path.join(localesDir, `${code}.json`);
      assert.ok(fs.existsSync(file), `missing ${code}.json`);
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const namespace of ['ui', 'menu', 'tray']) {
        assert.ok(parsed[namespace] && typeof parsed[namespace] === 'object', `${code} is missing ${namespace}`);
      }
    }
  });

  it('keeps the generated ui.json and menu.json in sync with the sources', () => {
    const ui = JSON.parse(read('i18n/ui.json'));
    const menu = JSON.parse(read('i18n/menu.json'));
    const uiJs = read('i18n/ui.js');
    assert.match(uiJs, /^\/\* Auto-generated from i18n\/locales\//);
    assert.match(uiJs, /window\.CV_I18N = /);
    const parsedUiJs = JSON.parse(uiJs.split('window.CV_I18N = ')[1].replace(/;\s*$/, ''));
    for (const code of languages.CODES) {
      const source = JSON.parse(fs.readFileSync(path.join(localesDir, `${code}.json`), 'utf8'));
      assert.deepEqual(ui[code], source.ui, `ui.json is stale for ${code}`);
      assert.deepEqual(parsedUiJs[code], source.ui, `ui.js is stale for ${code}`);
      assert.deepEqual(menu[code], source.menu, `menu.json is stale for ${code}`);
    }
  });

  it('keeps the generated tray catalog in sync with the sources', () => {
    const generated = read('i18n/tray.js');
    assert.match(generated, /window\.CV_I18N_TRAY = /);
    const serialized = generated.split('window.CV_I18N_TRAY = ')[1].replace(/;\s*$/, '');
    const parsed = JSON.parse(serialized);
    for (const code of languages.CODES) {
      const source = JSON.parse(fs.readFileSync(path.join(localesDir, `${code}.json`), 'utf8'));
      assert.deepEqual(parsed[code], source.tray, `tray.js is stale for ${code}`);
    }
  });
});

describe('no module reads a raw catalog', () => {
  for (const module of RENDERER_MODULES) {
    it(`${module} goes through the shared runtime`, () => {
      const source = read(module);
      assert.doesNotMatch(source, /window\.CV_I18N\b/, 'reads the raw renderer catalog');
      assert.doesNotMatch(source, /\bI18N\[/, 'indexes a raw catalog');
      assert.doesNotMatch(source, /=== *'es'|!== *'es'/, 'branches on the Spanish language code');
    });
  }

  it('does not add hardcoded fallbacks after catalog lookups', () => {
    const lookup = String.raw`(?:CVI18n\.pack\(\)|\b(?:i18nLang|tMenu|pack|t)\b)`;
    const access = String.raw`(?:${lookup}(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+|${lookup}\[[^\]]+\])`;
    const pattern = new RegExp(`${access}\\s*\\|\\|\\s*['"\`]`);
    const files = fs.readdirSync(path.join(root, 'js'))
      .filter(name => name.endsWith('.js'))
      .map(name => path.join('js', name));
    const problems = [];
    for (const file of files) {
      const source = read(file);
      for (const match of source.matchAll(new RegExp(pattern.source, 'g'))) {
        problems.push(`${file}: ${match[0]}`);
      }
    }
    assert.deepEqual(problems, [], `hardcoded i18n fallbacks found:\n${problems.join('\n')}`);
  });

  it('the tray popup uses the shared runtime and owns no inline dictionary', () => {
    const source = read('js/tray-menu.js');
    assert.match(source, /window\.CVI18n\.t\(key, vars, 'tray'\)/);
    assert.doesNotMatch(source, /const I18N = \{/, 'inline dictionary should live in i18n/locales');
    assert.doesNotMatch(source, /currentState\.lang === 'es'/);
  });

  it('the tray pin tip uses the shared runtime and owns no inline dictionary', () => {
    const source = read('js/tray-pin-tip.js');
    assert.match(source, /window\.CVI18n\.t\(key, undefined, 'tray'\)/);
    assert.doesNotMatch(source, /const I18N = \{/, 'inline dictionary should live in i18n/locales');
    assert.doesNotMatch(source, /lang === 'es'/);
  });
});

describe('language setting', () => {
  it('offers an automatic option and builds the picker from the registry', () => {
    const html = read('CyberViewer.html');
    assert.match(html, /<option value="auto"[^>]*data-i18n="language_auto"/, 'the auto option must be present and localized');
    const app = read('js/app.js');
    assert.match(app, /function syncLanguageSelect\(/, 'the picker is populated from the registry');
    assert.match(app, /languages\.LANGUAGES\.map/, 'picker options come from the registry');
    assert.match(app, /language: \$\('cfg-lang'\)\.value \|\| CVI18n\.languages\.AUTO/);
  });

  it('keeps backups limited to languages this build can render', () => {
    const backup = require(path.join(root, 'lib', 'settings-backup'));
    assert.equal(backup.pickSettings({ language: 'en' }).language, 'en');
    assert.equal(backup.pickSettings({ language: 'auto' }).language, 'auto');
    assert.equal(backup.pickSettings({ language: 'ja' }).language, undefined);
    // Every shipped language round-trips, German included.
    for (const code of languages.CODES) {
      assert.equal(backup.pickSettings({ language: code }).language, code);
    }
  });
});

describe('main process', () => {
  it('resolves the language through the shared registry', () => {
    const main = read('main.js');
    assert.match(main, /require\('\.\/i18n\/languages'\)/);
    assert.match(main, /languages\.resolveLanguage\(s\.app && s\.app\.language, getSystemLang\(\)\)/);
    assert.doesNotMatch(main, /lang === 'es'/, 'no language branch should remain');
  });
});
