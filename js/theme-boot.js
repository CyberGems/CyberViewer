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

  // Suite-standard calibrated brand icon palettes copied from
  // _Branding/palette.json (global defaults keyed by theme and tint id).
  const ACCENT_TINT_IDS = {
    '#00d4ff': 'cyan',
    '#4d8dff': 'blue',
    '#b967ff': 'violet',
    '#e467a6': 'pink',
    '#ffadbb': 'rose',
    '#ff5757': 'red',
    '#d67c5c': 'coral',
    '#ffae00': 'amber',
    '#a8ff3e': 'green',
    '#c9c9c9': 'silver'
  };

  const BRAND_ICON_PALETTES = {
    cyberviewer: {
      cyan:   { base: '#11161f', mid: '#249bb3', bright: '#5fd4e8', tab: '#7bc6d4', line: '#e6e8ec' },
      blue:   { base: '#11161f', mid: '#4b83d6', bright: '#7caef5', tab: '#9fc2f5', line: '#e6e8ec' },
      violet: { base: '#11161f', mid: '#8c6dc7', bright: '#b89ced', tab: '#cab5f2', line: '#e6e8ec' },
      pink:   { base: '#11161f', mid: '#c45b8f', bright: '#e88cb8', tab: '#f0b0ce', line: '#e6e8ec' },
      rose:   { base: '#11161f', mid: '#c2526b', bright: '#e88298', tab: '#f0a8b8', line: '#e6e8ec' },
      red:    { base: '#11161f', mid: '#c45454', bright: '#eb8383', tab: '#f2a8a8', line: '#e6e8ec' },
      coral:  { base: '#11161f', mid: '#c76d50', bright: '#eb977a', tab: '#f2b8a2', line: '#e6e8ec' },
      amber:  { base: '#11161f', mid: '#bf8b38', bright: '#e5b865', tab: '#edd093', line: '#e6e8ec' },
      green:  { base: '#11161f', mid: '#439c68', bright: '#76cc98', tab: '#9fd9b6', line: '#e6e8ec' },
      silver: { base: '#11161f', mid: '#87919e', bright: '#bcc5d1', tab: '#d2d8e0', line: '#e6e8ec' }
    },
    gray: {
      cyan:   { base: '#1c1c20', mid: '#249bb3', bright: '#5fd4e8', tab: '#7bc6d4', line: '#e2e2e6' },
      blue:   { base: '#1c1c20', mid: '#4b83d6', bright: '#7caef5', tab: '#9fc2f5', line: '#e2e2e6' },
      violet: { base: '#1c1c20', mid: '#8c6dc7', bright: '#b89ced', tab: '#cab5f2', line: '#e2e2e6' },
      pink:   { base: '#1c1c20', mid: '#c45b8f', bright: '#e88cb8', tab: '#f0b0ce', line: '#e2e2e6' },
      rose:   { base: '#1c1c20', mid: '#c2526b', bright: '#e88298', tab: '#f0a8b8', line: '#e2e2e6' },
      red:    { base: '#1c1c20', mid: '#c45454', bright: '#eb8383', tab: '#f2a8a8', line: '#e2e2e6' },
      coral:  { base: '#1c1c20', mid: '#c76d50', bright: '#eb977a', tab: '#f2b8a2', line: '#e2e2e6' },
      amber:  { base: '#1c1c20', mid: '#bf8b38', bright: '#e5b865', tab: '#edd093', line: '#e2e2e6' },
      green:  { base: '#1c1c20', mid: '#439c68', bright: '#76cc98', tab: '#9fd9b6', line: '#e2e2e6' },
      silver: { base: '#1c1c1c', mid: '#8e8e8e', bright: '#c2c2c2', tab: '#d6d6d6', line: '#e2e2e2' }
    },
    light: {
      cyan:   { base: '#1a2430', mid: '#1f8499', bright: '#1993ad', tab: '#5cb3c4', line: '#f0f3f7' },
      blue:   { base: '#19202e', mid: '#3b6fc2', bright: '#3f78d1', tab: '#7fa6e0', line: '#f0f4fa' },
      violet: { base: '#1e1a2b', mid: '#7658b5', bright: '#7e5ec2', tab: '#a892d6', line: '#f4f1fa' },
      pink:   { base: '#241821', mid: '#b0487c', bright: '#bd4d85', tab: '#d689b0', line: '#f8f0f5' },
      rose:   { base: '#24181e', mid: '#b0405a', bright: '#bd4560', tab: '#d68396', line: '#f8f0f3' },
      red:    { base: '#241818', mid: '#b04545', bright: '#bd4a4a', tab: '#d68989', line: '#f8f1f1' },
      coral:  { base: '#211c1e', mid: '#b55b3e', bright: '#c46243', tab: '#d99882', line: '#f5f2f0' },
      amber:  { base: '#241e16', mid: '#a67326', bright: '#b87e28', tab: '#cfa96b', line: '#f8f5ee' },
      green:  { base: '#18241e', mid: '#338556', bright: '#37945e', tab: '#76b891', line: '#f0f7f2' },
      silver: { base: '#1f242c', mid: '#7a8391', bright: '#626c7a', tab: '#a5adb8', line: '#f1f3f6' }
    }
  };

  function accentToTintId(accentHex) {
    return ACCENT_TINT_IDS[normalizeAccent(accentHex)] || 'cyan';
  }

  function brandPalette(accentHex, themeName) {
    const t = THEMES.indexOf(themeName) !== -1 ? themeName : 'cyberviewer';
    const table = BRAND_ICON_PALETTES[t] || BRAND_ICON_PALETTES.cyberviewer;
    return table[accentToTintId(accentHex)] || table.cyan;
  }

  function applyBrandTokens(targetRoot, accentHex, themeName) {
    if (!targetRoot || !targetRoot.style) return null;
    const palette = brandPalette(accentHex, themeName);
    targetRoot.style.setProperty('--brand-base', palette.base);
    targetRoot.style.setProperty('--brand-mid', palette.mid);
    targetRoot.style.setProperty('--brand-bright', palette.bright);
    targetRoot.style.setProperty('--brand-tab', palette.tab);
    targetRoot.style.setProperty('--brand-line', palette.line);
    targetRoot.style.setProperty('--brand-glow-rgb', rgbString(palette.bright));
    return palette;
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
  applyBrandTokens(root, accent, theme);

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
    BRAND_ICON_PALETTES,
    accentToTintId,
    brandPalette,
    applyBrandTokens,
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
