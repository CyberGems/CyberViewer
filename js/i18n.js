'use strict';

/**
 * Shared renderer i18n runtime.
 *
 * Every module that shows UI text goes through this one object, so adding a
 * language is a locale file plus a registry entry, never a new `lang === 'xx'`
 * branch. It owns:
 *
 *   - the active language, resolved from the stored setting (a code or 'auto')
 *   - lookups with the English fallback every module used to repeat
 *   - `{name}` interpolation
 *   - count-aware plural selection from the `_one` / `_many` key families
 *
 * UMD: browser → window.CVI18n, Node → module.exports (for unit tests).
 * The browser loads i18n/languages.js and the catalogs before this script.
 */
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const registry = isNode ? require('../i18n/languages') : root.CVI18nLanguages;

  // Browser: the generated scripts already expose both catalogs. Node: read the
  // source locale files so unit tests exercise the real strings, not stubs.
  let uiCatalog = () => root.CV_I18N || {};
  let trayCatalog = () => root.CV_I18N_TRAY || {};
  if (isNode) {
    const fs = require('fs');
    const path = require('path');
    // eslint-disable-next-line no-undef -- __dirname only exists in this Node branch
    const localesDir = path.join(__dirname, '..', 'i18n', 'locales');
    const read = (namespace) => {
      const maps = {};
      for (const code of registry.CODES) {
        const file = path.join(localesDir, `${code}.json`);
        maps[code] = JSON.parse(fs.readFileSync(file, 'utf8'))[namespace] || {};
      }
      return maps;
    };
    const ui = read('ui');
    const tray = read('tray');
    uiCatalog = () => ui;
    trayCatalog = () => tray;
  }

  const dictionaries = { ui: uiCatalog, tray: trayCatalog };

  const api = factory(registry, dictionaries, root);
  if (isNode) {
    module.exports = api;
  } else {
    root.CVI18n = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (languages, dictionaries, root) {
  const DEFAULT_LANGUAGE = languages ? languages.DEFAULT_LANGUAGE : 'en';

  function systemLanguage() {
    try {
      const nav = root && root.navigator;
      const fromNavigator = (nav && nav.language) || '';
      if (fromNavigator) return fromNavigator;
      // The main process may pass its own answer when navigator is unavailable.
      return (root && root.CV_SYSTEM_LANGUAGE) || '';
    } catch (_) {
      return '';
    }
  }

  // The stored setting can be 'auto', a regional tag from an imported backup, or
  // a code from a build that shipped different languages. It is resolved on every
  // read so a caller never has to normalize it.
  let storedSetting = DEFAULT_LANGUAGE;

  /** Raw map for one namespace, by exact code (no resolution). */
  function table(namespace, code) {
    const get = dictionaries[namespace] || dictionaries.ui;
    const catalog = get();
    return catalog[code] || {};
  }

  function setLanguage(value) {
    storedSetting = (typeof value === 'string' && value) || DEFAULT_LANGUAGE;
    return language();
  }

  /** Active bare code, with 'auto' resolved against the system language. */
  function language() {
    if (!languages) return DEFAULT_LANGUAGE;
    return languages.resolveLanguage(storedSetting, systemLanguage());
  }

  /** Flat string map for the active language, falling back per key to the default one. */
  function pack(namespace) {
    const code = language();
    const active = table(namespace, code);
    if (code === DEFAULT_LANGUAGE) return active;
    const fallback = table(namespace, DEFAULT_LANGUAGE);
    if (!Object.keys(active).length) return fallback;
    return { ...fallback, ...active };
  }

  /** Flat string map for one specific language, for language-neutral lookups. */
  function packFor(code, namespace) {
    return table(namespace, code);
  }

  /** Interpolate `{name}` placeholders; unknown placeholders are left as-is. */
  function interpolate(text, values) {
    if (!values) return String(text);
    return String(text).replace(/\{([\p{L}\p{N}_]+)\}/gu, (match, name) =>
      (values[name] === undefined || values[name] === null ? match : String(values[name])));
  }

  /**
   * Translate `key`.
   *
   * With a numeric `count`, the category `Intl.PluralRules` selects for the
   * active language is preferred, then `_other`, then the bare key. `{count}` is
   * interpolated for the caller, so `t('tabs_open', { count: 3 })` reads "3 tabs
   * open".
   *
   * The category comes from the runtime, not from `count === 1`: Spanish, French,
   * Italian and Portuguese treat 0 as `one`, and add `many` at a million, so a
   * hand-written binary branch reads the wrong form in half the languages.
   */
  function pluralCategory(count) {
    try {
      return new Intl.PluralRules(intlLocale() || DEFAULT_LANGUAGE).select(count);
    } catch (_) {
      return count === 1 ? 'one' : 'other';
    }
  }

  function t(key, values, namespace) {
    const code = language();
    const active = table(namespace, code);
    const fallback = table(namespace, DEFAULT_LANGUAGE);

    let resolvedKey = key;
    if (values && typeof values.count === 'number') {
      const candidates = [`_${pluralCategory(values.count)}`, '_other', '_many'];
      for (const suffix of candidates) {
        if (active[key + suffix] !== undefined || fallback[key + suffix] !== undefined) {
          resolvedKey = key + suffix;
          break;
        }
      }
    }

    if (active[resolvedKey] !== undefined) return interpolate(active[resolvedKey], values);
    if (fallback[resolvedKey] !== undefined) return interpolate(fallback[resolvedKey], values);
    return key;
  }

  /** True when the key resolves in the active language, without a fallback. */
  function has(key, namespace) {
    return table(namespace, language())[key] !== undefined;
  }

  /** Locale-aware tag for Intl and Date formatting. */
  function intlLocale() {
    return languages ? languages.intlLocale(language()) : undefined;
  }

  /** Value for the <html lang> attribute. */
  function htmlLang() {
    return languages ? languages.htmlLang(language()) : DEFAULT_LANGUAGE;
  }

  /** Number formatting that follows the active language, with a safe fallback. */
  function formatNumber(value, options) {
    try {
      return new Intl.NumberFormat(intlLocale(), options).format(value);
    } catch (_) {
      return String(value);
    }
  }

  return {
    setLanguage,
    language,
    pack,
    packFor,
    t,
    has,
    interpolate,
    intlLocale,
    htmlLang,
    formatNumber,
    languages
  };
});
