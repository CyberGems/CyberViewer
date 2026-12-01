'use strict';

/**
 * Single source of truth for the languages the UI can render.
 *
 * The main process requires this module; the renderer loads it as a plain
 * script that exposes `window.CVI18nLanguages`. Everything that needs to know
 * which codes exist, what to call them, or how to normalize a system locale
 * reads it here, so adding a language is one entry plus its locale file.
 *
 * `code` is the bare ISO 639-1 code used as the locale file name and as the
 * stored setting value. `intlLocale` is the BCP 47 tag handed to Intl/Date so
 * dates and numbers follow the language's own conventions.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CVI18nLanguages = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /** Stored value that means "follow the operating system language". */
  const AUTO = 'auto';

  /** Language used when the setting is missing, unknown or unsupported. */
  const DEFAULT_LANGUAGE = 'en';

  const LANGUAGES = [
    { code: 'en', nativeName: 'English', htmlLang: 'en', intlLocale: 'en-US' },
    { code: 'es', nativeName: 'Español', htmlLang: 'es', intlLocale: 'es-ES' },
    { code: 'de', nativeName: 'Deutsch', htmlLang: 'de', intlLocale: 'de-DE' },
    { code: 'fr', nativeName: 'Français', htmlLang: 'fr', intlLocale: 'fr-FR' },
    { code: 'it', nativeName: 'Italiano', htmlLang: 'it', intlLocale: 'it-IT' },
    // Brazilian Portuguese, matching the suite's `pt` convention.
    { code: 'pt', nativeName: 'Português (Brasil)', htmlLang: 'pt-BR', intlLocale: 'pt-BR' }
  ];

  const CODES = LANGUAGES.map((language) => language.code);
  const BY_CODE = new Map(LANGUAGES.map((language) => [language.code, language]));

  /** Bare lowercase language subtag, with the region dropped ("es-419" → "es"). */
  function baseCode(value) {
    if (typeof value !== 'string') return '';
    return value.trim().toLowerCase().split(/[-_]/)[0];
  }

  /** True when `value` names a language the UI ships translations for. */
  function isSupported(value) {
    return BY_CODE.has(baseCode(value));
  }

  /** Supported bare code for `value`, or '' when it is not one of ours. */
  function normalize(value) {
    const base = baseCode(value);
    return BY_CODE.has(base) ? base : '';
  }

  /**
   * Resolve a stored setting (a code or AUTO) into a supported bare code.
   * `systemLanguage` is used for AUTO and as the last resort, so the caller
   * passes `navigator.language` or `app.getLocale()`.
   */
  function resolveLanguage(value, systemLanguage) {
    if (value === AUTO || value == null || value === '') {
      return normalize(systemLanguage) || DEFAULT_LANGUAGE;
    }
    return normalize(value) || normalize(systemLanguage) || DEFAULT_LANGUAGE;
  }

  /** Entry for a code, or the default entry when the code is unknown. */
  function languageInfo(value) {
    return BY_CODE.get(normalize(value)) || BY_CODE.get(DEFAULT_LANGUAGE);
  }

  /** BCP 47 tag for Intl and Date formatting. */
  function intlLocale(value) {
    return languageInfo(value).intlLocale;
  }

  /** Value for the <html lang> attribute. */
  function htmlLang(value) {
    return languageInfo(value).htmlLang;
  }

  /** Native name shown in the language picker ("English", "Español"). */
  function nativeName(value) {
    return languageInfo(value).nativeName;
  }

  /**
   * True when `value` may be written to settings. AUTO is valid, and so is any
   * shipped code; regional tags are accepted because older builds and imported
   * backups may carry them.
   */
  function isValidSetting(value) {
    if (value === AUTO) return true;
    return isSupported(value);
  }

  return {
    AUTO,
    DEFAULT_LANGUAGE,
    LANGUAGES,
    CODES,
    baseCode,
    isSupported,
    normalize,
    resolveLanguage,
    languageInfo,
    intlLocale,
    htmlLang,
    nativeName,
    isValidSetting
  };
});
