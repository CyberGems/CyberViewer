'use strict';

/**
 * Pure shortcuts-guide search matcher.
 *
 * Reuses the settings search normalizer (accent folding, case folding and
 * unique token splitting) so the shortcut guide and the settings search behave
 * the same way. UMD: browser -> window.CVShortcutsSearch, Node -> module.exports.
 */
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const base = isNode ? require('./settings-search') : (root && root.CVSettingsSearch);
  const api = factory(base);
  if (isNode) module.exports = api;
  else root.CVShortcutsSearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (base) {
  function normalize(value) {
    if (base && typeof base.normalize === 'function') return base.normalize(value);
    return String(value == null ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokenize(query) {
    if (base && typeof base.tokenize === 'function') return base.tokenize(query);
    const seen = new Set();
    const tokens = [];
    for (const token of normalize(query).split(' ')) {
      if (!token || seen.has(token)) continue;
      seen.add(token);
      tokens.push(token);
    }
    return tokens;
  }

  function matches(text, query) {
    const tokens = tokenize(query);
    if (!tokens.length) return true;
    const haystack = normalize(text);
    return tokens.every(token => haystack.includes(token));
  }

  return { normalize, tokenize, matches };
});
