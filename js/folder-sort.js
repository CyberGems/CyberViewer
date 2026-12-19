'use strict';

/**
 * Pure folder ordering rules.
 *
 * UMD: browser -> window.CVFolderSort, Node -> module.exports (unit tests and
 * the main process). The renderer sorts the scanned neighbors with these
 * comparators so changing the order never needs a new folder scan.
 *
 * Keys: name (natural, locale aware), modified (mtime), created (birth time),
 * size (bytes) and type (file extension). Ties fall back to the display name.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CVFolderSort = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const KEYS = ['name', 'modified', 'created', 'size', 'type'];
  const DIRS = ['asc', 'desc'];

  function normalizeKey(value) {
    return KEYS.includes(value) ? value : 'name';
  }

  function normalizeDir(value) {
    return value === 'desc' ? 'desc' : 'asc';
  }

  function basename(filePath) {
    const parts = String(filePath == null ? '' : filePath).split(/[\\/]/);
    return parts[parts.length - 1] || '';
  }

  function entryName(entry) {
    if (!entry) return '';
    return entry.name || basename(entry.path);
  }

  /** Lowercase extension without the dot, or '' when the name has none. */
  function extensionOf(entry) {
    const name = entryName(entry);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  }

  function numberOrZero(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function createCollator(locale) {
    return new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  }

  /** Ascending comparison of two entries for one key. */
  function compareEntries(a, b, key, collator) {
    const names = collator || createCollator();
    const byName = () => names.compare(entryName(a), entryName(b));
    let primary = 0;
    switch (key) {
      case 'modified':
        primary = numberOrZero(a && a.mtimeMs) - numberOrZero(b && b.mtimeMs);
        break;
      case 'created':
        primary = numberOrZero(a && a.birthtimeMs) - numberOrZero(b && b.birthtimeMs);
        break;
      case 'size':
        primary = numberOrZero(a && a.size) - numberOrZero(b && b.size);
        break;
      case 'type':
        primary = names.compare(extensionOf(a), extensionOf(b));
        break;
      case 'name':
      default:
        return byName();
    }
    return primary !== 0 ? primary : byName();
  }

  /**
   * Return a new array ordered by key and direction. Equal entries keep their
   * incoming order, so a stable scan stays stable. `options.toEntry` maps each
   * item to the object carrying name/path/size/mtimeMs/birthtimeMs (identity
   * by default).
   */
  function sortItems(items, key, dir, options) {
    if (!Array.isArray(items)) return [];
    if (items.length < 2) return items.slice();
    const opts = options || {};
    const sortKey = normalizeKey(key);
    const sign = normalizeDir(dir) === 'desc' ? -1 : 1;
    const collator = opts.collator || createCollator(opts.locale);
    const toEntry = typeof opts.toEntry === 'function' ? opts.toEntry : item => item;
    const decorated = items.map((item, index) => ({ item, index, entry: toEntry(item) || {} }));
    decorated.sort((a, b) => {
      const result = compareEntries(a.entry, b.entry, sortKey, collator);
      if (result !== 0) return result * sign;
      return a.index - b.index;
    });
    return decorated.map(entry => entry.item);
  }

  return { KEYS, DIRS, normalizeKey, normalizeDir, extensionOf, entryName, compareEntries, sortItems };
});
