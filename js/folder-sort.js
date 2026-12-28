'use strict';

/**
 * Pure folder ordering rules.
 *
 * UMD: browser -> window.CVFolderSort, Node -> module.exports (unit tests and
 * the main process). The renderer sorts the scanned neighbors with these
 * comparators so changing the order never needs a new folder scan.
 *
 * Keys: name (natural, locale aware), modified (mtime), created (birth time),
 * size (bytes) and type (file extension). Direction applies only to the
 * primary criterion; ties for a non-name key fall back to the display name in
 * ascending order, while an explicit name sort reverses the name order.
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

  /** Ascending name comparison, used for explicit name sorts and tie-breaks. */
  function compareName(a, b, collator) {
    const names = collator || createCollator();
    return names.compare(entryName(a), entryName(b));
  }

  /** Ascending comparison of the primary criterion, or 0 on a tie. */
  function comparePrimary(a, b, key, collator) {
    const names = collator || createCollator();
    switch (key) {
      case 'modified':
        return numberOrZero(a && a.mtimeMs) - numberOrZero(b && b.mtimeMs);
      case 'created':
        return numberOrZero(a && a.birthtimeMs) - numberOrZero(b && b.birthtimeMs);
      case 'size':
        return numberOrZero(a && a.size) - numberOrZero(b && b.size);
      case 'type':
        return names.compare(extensionOf(a), extensionOf(b));
      case 'name':
      default:
        return compareName(a, b, names);
    }
  }

  /** Ascending comparison of two entries for one key. */
  function compareEntries(a, b, key, collator) {
    const primary = comparePrimary(a, b, key, collator);
    if (primary !== 0 || key === 'name') return primary;
    return compareName(a, b, collator);
  }

  /**
   * Return a new array ordered by key and direction. Only the primary
   * criterion follows the direction; non-name ties break by name ascending
   * in both directions, and equal entries keep their incoming order, so a
   * stable scan stays stable. `options.toEntry` maps each item to the object
   * carrying name/path/size/mtimeMs/birthtimeMs (identity by default).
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
      const primary = comparePrimary(a.entry, b.entry, sortKey, collator) * sign;
      if (primary !== 0) return primary;
      if (sortKey !== 'name') {
        const tie = compareName(a.entry, b.entry, collator);
        if (tie !== 0) return tie;
      }
      return a.index - b.index;
    });
    return decorated.map(entry => entry.item);
  }

  return { KEYS, DIRS, normalizeKey, normalizeDir, extensionOf, entryName, compareEntries, sortItems };
});
