'use strict';

/**
 * Pure settings search normalizer and matcher.
 *
 * UMD: browser -> window.CVSettingsSearch, Node -> module.exports (unit tests).
 * The DOM wiring lives in js/app.js; this module keeps the matching rules
 * (accent folding, token AND, duplicate removal and field coverage) testable
 * without a browser.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CVSettingsSearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function normalize(value) {
    return String(value == null ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokenize(query) {
    const seen = new Set();
    const tokens = [];
    for (const token of normalize(query).split(' ')) {
      if (!token || seen.has(token)) continue;
      seen.add(token);
      tokens.push(token);
    }
    return tokens;
  }

  function entryText(entry) {
    const fields = [
      entry && entry.label,
      entry && entry.description,
      entry && entry.section,
      entry && entry.tabLabel,
      entry && entry.extra
    ];
    if (Array.isArray(entry && entry.options)) fields.push(...entry.options);
    else if (entry && entry.options) fields.push(entry.options);
    return normalize(fields.filter(Boolean).join(' '));
  }

  function matches(entry, query) {
    const tokens = tokenize(query);
    if (!tokens.length) return false;
    const text = entryText(entry);
    return tokens.every(token => text.includes(token));
  }

  function search(entries, query) {
    if (!tokenize(query).length) return [];
    const list = Array.isArray(entries) ? entries : [];
    return list.filter(entry => matches(entry, query));
  }

  return { normalize, tokenize, entryText, matches, search };
});
