'use strict';

/**
 * Theme bootstrap.
 *
 * Runs in <head>, before the stylesheets and the app bundle, so the very first
 * paint already uses the saved theme instead of flashing the dark default and
 * then repainting. main.js passes the saved theme and accent on the load URL;
 * the localStorage mirror covers reloads where the query is absent.
 *
 * Only the tokens that JS owns inline (the accent family and modal opacity)
 * and the early background are set here. Everything else comes from the theme
 * blocks in app.css, keyed off the data-theme attribute set below.
 */
(function () {
  const THEMES = ['cyberviewer', 'gray', 'light'];
  const BASE = { cyberviewer: '#080a0e', gray: '#0d0d0d', light: '#eef1f6' };

  function readParam(name) {
    try {
      const match = new RegExp('[?&]' + name + '=([^&]+)').exec(window.location.search);
      return match ? decodeURIComponent(match[1]) : '';
    } catch (_) { return ''; }
  }

  function readStored(key) {
    try { return window.localStorage.getItem(key) || ''; } catch (_) { return ''; }
  }

  // Accent values stored by the earlier nine-colour set. Pink and red were
  // repainted and mint was retired when the set was standardized to ten, so
  // each old hex resolves to the canonical swatch that inherited it
  // (SUITE-TINTS.md). Anything else that is not a hex falls back to cyan.
  const ACCENT_ALIASES = {
    '#ff2d78': '#e467a6',
    '#ff5c6c': '#ff5757',
    '#45e0c0': '#a8ff3e'
  };

  function normalizeAccent(value) {
    const key = String(value || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(key)) return '#00d4ff';
    return ACCENT_ALIASES[key] || key;
  }

  let theme = readParam('theme') || readStored('cv_theme');
  if (THEMES.indexOf(theme) === -1) theme = 'cyberviewer';

  const accent = normalizeAccent(readParam('accent') || readStored('cv_accent'));

  const storedOpacity = readParam('modalOpacity') || readStored('cv_modal_overlay_opacity');
  const parsedOpacity = Number(storedOpacity);
  const modalOpacity = storedOpacity.trim() !== '' && Number.isFinite(parsedOpacity)
    ? Math.max(40, Math.min(95, Math.round(parsedOpacity)))
    : 84;
  const overlayAlpha = modalOpacity / 100;

  function hexToRgb(hex) {
    return {
      r: parseInt(hex.slice(1, 3), 16),
      g: parseInt(hex.slice(3, 5), 16),
      b: parseInt(hex.slice(5, 7), 16)
    };
  }

  function rgbString(hex) {
    const c = hexToRgb(hex);
    return c.r + ', ' + c.g + ', ' + c.b;
  }

  function relativeLuminance(hex) {
    const c = hexToRgb(hex);
    const channel = (value) => {
      const s = value / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
  }

  function contrastRatio(a, b) {
    const la = relativeLuminance(a);
    const lb = relativeLuminance(b);
    const high = Math.max(la, lb);
    const low = Math.min(la, lb);
    return (high + 0.05) / (low + 0.05);
  }

  // The neon accents have almost no contrast as text on a light surface, so the
  // light theme draws accent *text* with a per-accent ink tuned for pale
  // surfaces, and hover fills with a slightly darker bright. Fills, borders and
  // the swatch chip keep the vivid accent. Unknown accents fall back to the old
  // uniform darken.
  function darken(hex, factor) {
    const h = String(hex || '').replace('#', '');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return hex;
    const c = hexToRgb(h);
    const ch = (v) => Math.max(0, Math.min(255, Math.round(v * factor)));
    return '#' + [ch(c.r), ch(c.g), ch(c.b)]
      .map((v) => ('0' + v.toString(16)).slice(-2))
      .join('');
  }

  // Light-theme tones per accent swatch (the data-color values in
  // CyberViewer.html). Hues reuse the semantic colours already tuned in the
  // light theme block of app.css (accent2/3, danger, star, brand-accent).
  // The cyan base follows the CyberNotes light palette: the neon #00d4ff reads
  // washed out on pale surfaces, so the light theme uses its deeper cyan for
  // fills, borders and glows while the ink keeps text contrast.
  const LIGHT_ACCENT_BASE = {
    '#00d4ff': '#0088a3',
    '#ff2d78': '#f40057',
    '#a8ff3e': '#4c8b00',
    '#ffae00': '#a67100',
    '#b967ff': '#aa45ff',
    '#4d8dff': '#2574ff',
    '#ff5c6c': '#f80018',
    '#45e0c0': '#178c74',
    '#c9c9c9': '#5b6472',
    '#e467a6': '#c32373',
    '#ffadbb': '#8a424f',
    '#ff5757': '#e60000',
    '#d67c5c': '#b7522e'
  };
  const LIGHT_ACCENT_BASE_RGB = {
    '#00d4ff': '0, 136, 163',
    '#ff2d78': '244, 0, 87',
    '#a8ff3e': '76, 139, 0',
    '#ffae00': '166, 113, 0',
    '#b967ff': '170, 69, 255',
    '#4d8dff': '37, 116, 255',
    '#ff5c6c': '248, 0, 24',
    '#45e0c0': '23, 140, 116',
    '#c9c9c9': '91, 100, 114',
    '#e467a6': '195, 35, 115',
    '#ffadbb': '138, 66, 79',
    '#ff5757': '230, 0, 0',
    '#d67c5c': '183, 82, 46'
  };
  // Resolve a swatch key from either the saved accent or a light base already
  // applied to a preview, so theme switches keep the same tuned tones.
  function lightAccentKey(value) {
    const key = normalizeAccent(value);
    if (LIGHT_ACCENT_BASE[key]) return key;
    const baseKey = Object.keys(LIGHT_ACCENT_BASE).find(k => LIGHT_ACCENT_BASE[k] === key);
    return baseKey ? normalizeAccent(baseKey) : key;
  }
  const LIGHT_ACCENT_INK = {
    '#00d4ff': '#0e7490',
    '#ff2d78': '#c01a58',
    '#a8ff3e': '#3d6f00',
    '#ffae00': '#a84c08',
    '#b967ff': '#7c3aed',
    '#4d8dff': '#1d4ed8',
    '#ff5c6c': '#c81e1e',
    '#45e0c0': '#0f766e',
    '#c9c9c9': '#475569',
    '#e467a6': '#931a57',
    '#ffadbb': '#70303d',
    '#ff5757': '#ad0000',
    '#d67c5c': '#8b3e23'
  };
  const LIGHT_ACCENT_BRIGHT = {
    '#00d4ff': '#00798b',
    '#ff2d78': '#d9004e',
    '#a8ff3e': '#437b00',
    '#ffae00': '#936400',
    '#b967ff': '#9a24ff',
    '#4d8dff': '#045eff',
    '#ff5c6c': '#dc0016',
    '#45e0c0': '#157b66',
    '#c9c9c9': '#4b5563',
    '#e467a6': '#a91e64',
    '#ffadbb': '#7b3441',
    '#ff5757': '#c70000',
    '#d67c5c': '#9f4728'
  };

  // Label ink on a solid light-theme accent fill. The deepened bases keep the
  // dark ink on cyan, blue, violet, amber and green; pink, rose, red, coral and
  // silver are dark enough that white ink is the readable side. Pick whichever
  // clears the 4.5:1 floor (SUITE-TINTS.md).
  function lightAccentOn(value) {
    const base = LIGHT_ACCENT_BASE[lightAccentKey(value)] || normalizeAccent(value);
    return contrastRatio('#061018', base) >= contrastRatio('#ffffff', base) ? '#061018' : '#ffffff';
  }

  const root = document.documentElement;
  root.setAttribute('data-theme', theme);

  const accentKey = accent.toLowerCase();
  const lightBase = theme === 'light' ? (LIGHT_ACCENT_BASE[accentKey] || accent) : accent;
  root.style.setProperty('--cyber-accent', lightBase);
  root.style.setProperty('--cyber-accent-rgb',
    theme === 'light' ? (LIGHT_ACCENT_BASE_RGB[accentKey] || rgbString(lightBase)) : rgbString(accent));
  if (theme === 'light') {
    root.style.setProperty('--cyber-accent-ink', LIGHT_ACCENT_INK[accentKey] || darken(accent, 0.62));
    root.style.setProperty('--cyber-accent-bright', LIGHT_ACCENT_BRIGHT[accentKey] || darken(accent, 0.62));
    root.style.setProperty('--cyber-on-accent', lightAccentOn(accentKey));
  } else {
    root.style.setProperty('--cyber-accent-ink', accent);
  }

  // Paint the frame and modal backdrops before the stylesheets land.
  root.style.setProperty('--cyber-black', BASE[theme] || BASE.cyberviewer);
  root.style.setProperty('--cyber-color-scheme', theme === 'light' ? 'light' : 'dark');
  root.style.setProperty('--cyber-modal-overlay-opacity', String(overlayAlpha));
  root.style.setProperty('--cyber-modal-settings-opacity', (overlayAlpha * 0.70 / 0.84).toFixed(4));
  root.style.setProperty('--cyber-modal-soft-opacity', (overlayAlpha * 0.55 / 0.84).toFixed(4));

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? 'light' : 'dark');

  // app.js applies the same tones at runtime (theme switching, accent previews);
  // it reads them from here so the tables exist only once.
  window.CVThemeBoot = {
    normalizeAccent,
    lightAccentBase: accent => LIGHT_ACCENT_BASE[lightAccentKey(accent)] || normalizeAccent(accent),
    lightAccentBaseRgb: accent => {
      const key = lightAccentKey(accent);
      return LIGHT_ACCENT_BASE_RGB[key] || rgbString(LIGHT_ACCENT_BASE[key] || normalizeAccent(accent));
    },
    lightAccentInk: accent => LIGHT_ACCENT_INK[lightAccentKey(accent)] || darken(normalizeAccent(accent), 0.62),
    lightAccentBright: accent => LIGHT_ACCENT_BRIGHT[lightAccentKey(accent)] || darken(normalizeAccent(accent), 0.62),
    lightAccentOn
  };
})();
