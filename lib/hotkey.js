'use strict';

/**
 * Single source of truth for the global show/hide hotkey.
 *
 * The main process requires this module; the renderer loads it as a plain
 * script that exposes `window.CVHotkey`. The tray popup used to keep its own
 * copy of the default, and Settings repeated it in three previews, so a change
 * needed four edits and could drift without any surface noticing.
 *
 * `DISABLED` is the stored value that means "no global shortcut at all", which
 * is different from an empty setting: empty falls back to the default.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CVHotkey = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /** Chord registered when the setting is missing or empty. */
  const DEFAULT_HOTKEY = 'Alt+Shift+V';

  /** Stored value that turns the global shortcut off. */
  const DISABLED = 'disabled';

  /** True when the stored value means the shortcut is off on purpose. */
  function isDisabled(value) {
    return value === DISABLED;
  }

  /**
   * The chord to register for a stored setting.
   *
   * Returns '' when the shortcut is disabled, because the caller unregisters
   * instead of registering; an empty or missing setting resolves to the
   * default, which is what a fresh install registers.
   */
  function resolveToggleHotkey(value) {
    if (isDisabled(value)) return '';
    const trimmed = value == null ? '' : String(value).trim();
    return trimmed || DEFAULT_HOTKEY;
  }

  return {
    DEFAULT_HOTKEY,
    DISABLED,
    isDisabled,
    resolve: resolveToggleHotkey,
    isToggleHotkeyDisabled: isDisabled,
    resolveToggleHotkey
  };
});
