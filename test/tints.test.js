'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
const bootJs = fs.readFileSync(path.join(root, 'js', 'theme-boot.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const i18n = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));
const { CODES } = require(path.join(root, 'i18n', 'languages'));

// SUITE-TINTS.md: the canonical ten ids, in order. Cyan is the default and
// silver is the intentional achromatic swatch.
const CANONICAL_IDS = ['cyan', 'blue', 'violet', 'pink', 'rose', 'red', 'coral', 'amber', 'green', 'silver'];
const CHROMATIC_IDS = CANONICAL_IDS.filter((id) => id !== 'silver');
const MIN_CONTRAST = 4.5;
const MIN_DELTA_E = 20;
const MIN_SATURATION = 35;

function hexToRgb(hex) {
  const value = String(hex).replace('#', '');
  return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function hslSaturation(hex) {
  const [r, g, b] = hexToRgb(hex).map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  const lightness = (max + min) / 2;
  return (delta / (1 - Math.abs(2 * lightness - 1))) * 100;
}

function lab(hex) {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function deltaE76(a, b) {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function attr(tag, name) {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match ? match[1] : '';
}

function swatchGrid(gridId) {
  const marker = `id="${gridId}"`;
  const idIndex = html.indexOf(marker);
  assert.notEqual(idIndex, -1, `missing #${gridId}`);
  const openStart = html.lastIndexOf('<div', idIndex);
  const openEnd = html.indexOf('>', idIndex);
  const close = html.indexOf('</div>', openEnd);
  const openTag = html.slice(openStart, openEnd + 1);
  const body = html.slice(openEnd + 1, close);
  const swatches = [...body.matchAll(/<button\b[^>]*>/g)].map((match) => {
    const tag = match[0];
    return {
      tag,
      color: attr(tag, 'data-color').toLowerCase(),
      tooltipKey: attr(tag, 'data-i18n-tt'),
      ariaKey: attr(tag, 'data-i18n-aria'),
      ariaLabel: attr(tag, 'aria-label'),
      role: attr(tag, 'role'),
      checked: attr(tag, 'aria-checked'),
      style: attr(tag, 'style')
    };
  });
  return { openTag, swatches };
}

function themeBlock(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `${selector} block not found in css/app.css`);
  return match[1];
}

function blockHex(block, token) {
  const match = new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
  assert.ok(match, `missing ${token}`);
  return match[1].toLowerCase();
}

function blockRgbHex(block, token) {
  const match = new RegExp(`${token}:\\s*(\\d+),\\s*(\\d+),\\s*(\\d+);`).exec(block);
  assert.ok(match, `missing ${token}`);
  return '#' + [match[1], match[2], match[3]]
    .map((channel) => Number(channel).toString(16).padStart(2, '0'))
    .join('');
}

/** The content surfaces of each face, read from the theme blocks in app.css. */
function faceSurfaces() {
  const dark = themeBlock(':root');
  const gray = themeBlock("html[data-theme='gray']");
  const light = themeBlock("html[data-theme='light']");
  const tokens = [
    '--cyber-black',
    '--cyber-panel',
    '--cyber-panel-dark',
    '--cyber-canvas-solid',
    '--cyber-inset'
  ];
  const lightTokens = tokens.concat(['--cyber-inset-2']);
  return {
    dark: tokens.map((token) => ({ token, hex: blockHex(dark, token) }))
      .concat([{ token: '--cyber-modal-rgb', hex: blockRgbHex(dark, '--cyber-modal-rgb') }]),
    gray: tokens.map((token) => ({ token, hex: blockHex(gray, token) }))
      .concat([{ token: '--cyber-modal-rgb', hex: blockRgbHex(gray, '--cyber-modal-rgb') }]),
    light: lightTokens.map((token) => ({ token, hex: blockHex(light, token) }))
      .concat([{ token: '--cyber-modal-rgb', hex: blockRgbHex(light, '--cyber-modal-rgb') }]),
    grayOnAccent: blockHex(gray, '--cyber-on-accent'),
    darkOnAccent: blockHex(dark, '--cyber-on-accent')
  };
}

function runThemeBoot({ search = '', stored = {} } = {}) {
  const properties = new Map();
  const root = {
    style: {
      setProperty: (name, value) => properties.set(name, value),
      removeProperty: (name) => properties.delete(name)
    },
    setAttribute: () => {}
  };
  const context = {
    window: {
      location: { search },
      localStorage: { getItem: (key) => stored[key] || '' }
    },
    document: {
      documentElement: root,
      querySelector: () => null
    }
  };
  vm.runInNewContext(bootJs, context);
  return { boot: context.window.CVThemeBoot, properties };
}

describe('Accent tint standard', () => {
  const onboarding = swatchGrid('onboarding-accent-grid');
  const settings = swatchGrid('cfg-accent-grid');

  it('lists the canonical ten ids in order in both pickers', () => {
    for (const [name, grid] of [['onboarding', onboarding], ['settings', settings]]) {
      assert.equal(grid.swatches.length, CANONICAL_IDS.length, `${name} swatch count`);
      grid.swatches.forEach((swatch, index) => {
        const id = CANONICAL_IDS[index];
        assert.equal(swatch.ariaKey, `accent_${id}`, `${name} swatch ${index} aria key`);
        assert.equal(swatch.tooltipKey, `accent_${id}`, `${name} swatch ${id} tooltip key`);
        assert.equal(swatch.role, 'radio', `${name} swatch ${id} role`);
        assert.match(swatch.checked, /^(true|false)$/, `${name} swatch ${id} aria-checked`);
        assert.equal(typeof swatch.ariaLabel, 'string');
        assert.ok(swatch.ariaLabel.length > 0, `${name} swatch ${id} accessible name`);
        assert.match(swatch.color, /^#[0-9a-f]{6}$/, `${name} swatch ${id} colour`);
        assert.match(swatch.style, new RegExp(`background:\\s*${swatch.color}`), `${name} swatch ${id} paint`);
      });
    }
    assert.deepEqual(onboarding.swatches.map((s) => s.color), settings.swatches.map((s) => s.color));
    assert.match(onboarding.openTag, /\brole="radiogroup"/);
    assert.match(settings.openTag, /\brole="radiogroup"/);
    assert.match(onboarding.openTag, /data-i18n-aria="accent_color"/);
    assert.match(settings.openTag, /data-i18n-aria="accent_color"/);
  });

  it('labels every tint in every shipped language', () => {
    for (const code of CODES) {
      assert.ok(i18n[code], `missing locale ${code}`);
      for (const id of CANONICAL_IDS) {
        const value = i18n[code][`accent_${id}`];
        assert.equal(typeof value, 'string', `${code}.accent_${id}`);
        assert.ok(value.trim().length > 0, `${code}.accent_${id} is empty`);
      }
      assert.ok(i18n[code].accent_color, `${code}.accent_color`);
      assert.ok(i18n[code].accent_desc, `${code}.accent_desc`);
    }
  });

  it('passes contrast, saturation and pairwise distance on every face', () => {
    const surfaces = faceSurfaces();
    const { boot } = runThemeBoot();
    const darkColors = [];
    const lightColors = [];

    onboarding.swatches.forEach((swatch, index) => {
      const id = CANONICAL_IDS[index];
      const color = swatch.color;
      darkColors.push(color);

      const lightBase = boot.lightAccentBase(color).toLowerCase();
      const lightInk = boot.lightAccentInk(color).toLowerCase();
      const lightBright = boot.lightAccentBright(color).toLowerCase();
      const lightOn = boot.lightAccentOn(color).toLowerCase();
      const lightRgb = boot.lightAccentBaseRgb(color).replace(/\s+/g, '');
      const expectedRgb = hexToRgb(lightBase).join(',');
      assert.equal(lightRgb, expectedRgb, `${id} light RGB triplet`);
      lightColors.push(lightBase);

      assert.match(lightBase, /^#[0-9a-f]{6}$/, `${id} light base`);
      assert.match(lightInk, /^#[0-9a-f]{6}$/, `${id} light ink`);
      assert.match(lightBright, /^#[0-9a-f]{6}$/, `${id} light bright`);
      assert.ok(['#061018', '#ffffff'].includes(lightOn), `${id} light on-accent ink`);

      // Text: the dark and gray faces paint the base accent, the light face
      // paints its deepened ink. Every content surface of that face is checked.
      for (const surface of surfaces.dark) {
        const ratio = contrast(color, surface.hex);
        assert.ok(ratio >= MIN_CONTRAST, `${id} on dark ${surface.token} is ${ratio.toFixed(2)}:1`);
      }
      for (const surface of surfaces.gray) {
        const ratio = contrast(color, surface.hex);
        assert.ok(ratio >= MIN_CONTRAST, `${id} on gray ${surface.token} is ${ratio.toFixed(2)}:1`);
      }
      for (const surface of surfaces.light) {
        const ratio = contrast(lightInk, surface.hex);
        assert.ok(ratio >= MIN_CONTRAST, `${id} ink on light ${surface.token} is ${ratio.toFixed(2)}:1`);
      }

      // Fills: dark and gray use the base with their own on-accent ink; the
      // light face picks dark or white ink per tint and paints the CTA/badge
      // fills with the bright tone under white ink.
      const darkFill = contrast(color, surfaces.darkOnAccent);
      assert.ok(darkFill >= MIN_CONTRAST, `${id} dark fill is ${darkFill.toFixed(2)}:1`);
      const grayFill = contrast(color, surfaces.grayOnAccent);
      assert.ok(grayFill >= MIN_CONTRAST, `${id} gray fill is ${grayFill.toFixed(2)}:1`);
      const lightFill = contrast(lightBase, lightOn);
      assert.ok(lightFill >= MIN_CONTRAST, `${id} light fill is ${lightFill.toFixed(2)}:1`);
      const brightFill = contrast(lightBright, '#ffffff');
      assert.ok(brightFill >= MIN_CONTRAST, `${id} light bright fill is ${brightFill.toFixed(2)}:1`);

      // Chromatic tints stay recognisable; silver is the sole neutral exception.
      if (CHROMATIC_IDS.includes(id)) {
        for (const [face, hex] of [['dark', color], ['light', lightBase], ['light ink', lightInk], ['light bright', lightBright]]) {
          const saturation = hslSaturation(hex);
          assert.ok(saturation >= MIN_SATURATION, `${id} ${face} saturation is ${saturation.toFixed(1)}%`);
        }
      }
    });

    // Any two base colours must be visibly apart on both faces.
    for (const [face, colors] of [['dark', darkColors], ['light', lightColors]]) {
      for (let i = 0; i < colors.length; i += 1) {
        for (let j = i + 1; j < colors.length; j += 1) {
          const distance = deltaE76(colors[i], colors[j]);
          assert.ok(
            distance >= MIN_DELTA_E,
            `${CANONICAL_IDS[i]}/${CANONICAL_IDS[j]} on ${face} are ${distance.toFixed(1)} apart`
          );
        }
      }
    }
  });

  it('wires arrow keys and the shared tooltip system', () => {
    assert.match(appJs, /bindRovingKeys\(\$\('cfg-accent-grid'\), '\.color-opt'\)/);
    assert.match(appJs, /bindRovingKeys\(\$\('onboarding-accent-grid'\), '\.color-opt'\)/);
    assert.match(appJs, /CV_THEME_BOOT\.lightAccentOn\(accent\)/);
    assert.match(appJs, /root\.style\.removeProperty\('--cyber-on-accent'\)/);
    assert.match(css, /\.color-opt\.active\s*\{[^}]*border-color:\s*var\(--cyber-ring\)/);
    assert.match(css, /\.color-opt:focus-visible\s*\{[^}]*outline:/);
  });
});
