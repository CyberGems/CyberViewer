'use strict';

/**
 * Pure geometry, dismissal and contrast helpers for the standalone tray pin
 * tip window. Shared by main.js (CommonJS), the tip renderer (global
 * `CVTrayPinTip`) and the unit tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CVTrayPinTip = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // 380 px fits the widest locale pair of action buttons on one row.
  const TRAY_PIN_TIP_CARD_WIDTH = 380;
  // 44px transparent bleed per side so the card shadow fades out inside the
  // window instead of being clipped (matches the .shell padding in CSS).
  const TRAY_PIN_TIP_PAD_X = 44;
  const TRAY_PIN_TIP_PAD_TOP = 44;
  const TRAY_PIN_TIP_PAD_BOTTOM = 44;
  const TRAY_PIN_TIP_PAD_Y = TRAY_PIN_TIP_PAD_TOP + TRAY_PIN_TIP_PAD_BOTTOM;
  const TRAY_PIN_TIP_WIDTH = TRAY_PIN_TIP_CARD_WIDTH + TRAY_PIN_TIP_PAD_X * 2;
  const TRAY_PIN_TIP_HEIGHT = 448;
  const TRAY_PIN_TIP_MARGIN = 0;
  const TRAY_PIN_TIP_MIN_HEIGHT = 340;
  const TRAY_PIN_TIP_WORK_AREA_SLACK = 16;

  /** "Do not show again" applies only to automatic reminders, and only once. */
  function shouldRememberDismissal(automatic, dontShow, alreadyDismissed) {
    return Boolean(automatic && dontShow === true && !alreadyDismissed);
  }

  /** Renderer reports the card height; invalid values fall back to default. */
  function resolvePinTipHeight(requested) {
    return Math.round(Number(requested) || TRAY_PIN_TIP_HEIGHT);
  }

  /** Clamps height between the minimum and the work area minus bottom slack. */
  function clampPinTipHeight(height, workAreaHeight) {
    const rounded = Math.round(Number(height) || TRAY_PIN_TIP_HEIGHT);
    const max = Math.max(TRAY_PIN_TIP_MIN_HEIGHT, workAreaHeight - TRAY_PIN_TIP_WORK_AREA_SLACK);
    return Math.min(Math.max(rounded, TRAY_PIN_TIP_MIN_HEIGHT), max);
  }

  /** Center of the tray icon rect, or the cursor position when unavailable. */
  function pickTrayPinTipAnchor(trayBounds, cursor) {
    if (trayBounds && (trayBounds.width > 0 || trayBounds.height > 0)) {
      return {
        x: trayBounds.x + trayBounds.width / 2,
        y: trayBounds.y + trayBounds.height / 2
      };
    }
    if (cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
      return { x: cursor.x, y: cursor.y };
    }
    return null;
  }

  /** Bottom-right placement inside the tray display work area. */
  function computeTrayPinTipBounds(workArea, height = TRAY_PIN_TIP_HEIGHT) {
    const clampedH = clampPinTipHeight(height, workArea.height);
    return {
      // Offset by the bleed so the card itself sits at the work area edge.
      x: Math.round(workArea.x + workArea.width - TRAY_PIN_TIP_WIDTH - TRAY_PIN_TIP_MARGIN + TRAY_PIN_TIP_PAD_X),
      y: Math.round(workArea.y + workArea.height - clampedH - TRAY_PIN_TIP_MARGIN + TRAY_PIN_TIP_PAD_BOTTOM),
      width: TRAY_PIN_TIP_WIDTH,
      height: clampedH
    };
  }

  /** Parse `#rrggbb`, `#rgb` or `rgb()/rgba()` into `[r, g, b]`. */
  function parseColorChannels(color) {
    const value = String(color || '').trim();
    const fullHex = value.match(/^#([0-9a-f]{6})$/i);
    if (fullHex) {
      return [0, 2, 4].map((index) => parseInt(fullHex[1].slice(index, index + 2), 16));
    }
    const shortHex = value.match(/^#([0-9a-f]{3})$/i);
    if (shortHex) {
      return [0, 1, 2].map((index) => parseInt(shortHex[1][index] + shortHex[1][index], 16));
    }
    const rgbMatch = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgbMatch) {
      return rgbMatch.slice(1, 4).map((channel) => Math.max(0, Math.min(255, Number(channel))));
    }
    return null;
  }

  /** WCAG 2.1 relative luminance for an `[r, g, b]` tuple (0..255). */
  function relativeLuminance(rgb) {
    const linear = rgb.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  }

  /** WCAG contrast ratio between two `[r, g, b]` tuples. */
  function contrastRatio(rgbA, rgbB) {
    const la = relativeLuminance(rgbA);
    const lb = relativeLuminance(rgbB);
    const high = Math.max(la, lb);
    const low = Math.min(la, lb);
    return (high + 0.05) / (low + 0.05);
  }

  /**
   * Preserve the accent hue, darkening only as far as `#ffffff` foreground
   * labels and checkmarks require to meet the 4.5:1 WCAG AA floor.
   */
  function withReadableWhiteText(color, fallback = '#0e7490') {
    const channels = parseColorChannels(color);
    if (!channels) return fallback;
    const white = [255, 255, 255];
    for (let step = 100; step >= 0; step -= 1) {
      const rgb = channels.map((channel) => Math.round((channel * step) / 100));
      if (contrastRatio(white, rgb) >= 4.5) {
        return '#' + rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('');
      }
    }
    return '#000000';
  }

  return {
    TRAY_PIN_TIP_CARD_WIDTH,
    TRAY_PIN_TIP_PAD_X,
    TRAY_PIN_TIP_PAD_TOP,
    TRAY_PIN_TIP_PAD_BOTTOM,
    TRAY_PIN_TIP_PAD_Y,
    TRAY_PIN_TIP_WIDTH,
    TRAY_PIN_TIP_HEIGHT,
    TRAY_PIN_TIP_MARGIN,
    TRAY_PIN_TIP_MIN_HEIGHT,
    TRAY_PIN_TIP_WORK_AREA_SLACK,
    shouldRememberDismissal,
    resolvePinTipHeight,
    clampPinTipHeight,
    pickTrayPinTipAnchor,
    computeTrayPinTipBounds,
    parseColorChannels,
    relativeLuminance,
    contrastRatio,
    withReadableWhiteText
  };
});
