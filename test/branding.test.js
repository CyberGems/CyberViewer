'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const bootJs = fs.readFileSync(path.join(root, 'js', 'theme-boot.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
const trayJs = fs.readFileSync(path.join(root, 'js', 'tray-menu.js'), 'utf8');
const trayCss = fs.readFileSync(path.join(root, 'css', 'tray-menu.css'), 'utf8');
const trayPinHtml = fs.readFileSync(path.join(root, 'tray-pin-tip.html'), 'utf8');

const TINT_HEX = {
  cyan: '#00d4ff',
  blue: '#4d8dff',
  violet: '#b967ff',
  pink: '#e467a6',
  rose: '#ffadbb',
  red: '#ff5757',
  coral: '#d67c5c',
  amber: '#ffae00',
  green: '#a8ff3e',
  silver: '#c9c9c9'
};

function runThemeBoot({ search = '', stored = {} } = {}) {
  const properties = new Map();
  const attributes = new Map();
  const metaAttrs = new Map();
  const rootEl = {
    setAttribute: (name, value) => attributes.set(name, String(value)),
    style: {
      setProperty: (name, value) => properties.set(name, String(value)),
      removeProperty: (name) => properties.delete(name)
    }
  };
  const win = {
    location: { search },
    localStorage: {
      getItem: (key) => (Object.prototype.hasOwnProperty.call(stored, key) ? stored[key] : null)
    }
  };
  const sandbox = {
    window: win,
    document: {
      documentElement: rootEl,
      querySelector: () => ({ setAttribute: (name, value) => metaAttrs.set(name, String(value)) })
    },
    RegExp,
    decodeURIComponent,
    Number,
    Math,
    String,
    Object,
    Array,
    parseInt
  };
  vm.runInNewContext(bootJs, sandbox, { filename: 'theme-boot.js' });
  return { properties, attributes, metaAttrs, api: win.CVThemeBoot };
}

function isHex(value) {
  return /^#[0-9a-f]{6}$/i.test(value);
}

function isMonochrome(hex) {
  const clean = hex.replace('#', '');
  return clean.slice(0, 2) === clean.slice(2, 4) && clean.slice(2, 4) === clean.slice(4, 6);
}

describe('adaptive branding palettes', () => {
  it('ships all 3 themes x 10 tints with monochrome gray/silver', () => {
    const { api } = runThemeBoot();
    assert.ok(api && api.BRAND_ICON_PALETTES);

    const themes = ['cyberviewer', 'gray', 'light'];
    const tints = Object.keys(TINT_HEX);
    assert.equal(tints.length, 10);

    for (const theme of themes) {
      assert.ok(api.BRAND_ICON_PALETTES[theme], `missing theme palette: ${theme}`);
      for (const tint of tints) {
        const entry = api.BRAND_ICON_PALETTES[theme][tint];
        assert.ok(entry, `missing palette ${theme}/${tint}`);
        for (const key of ['base', 'mid', 'bright', 'tab', 'line']) {
          assert.ok(isHex(entry[key]), `invalid hex for ${theme}/${tint}.${key}: ${entry[key]}`);
        }
        assert.equal(api.accentToTintId(TINT_HEX[tint]), tint);
      }
    }

    const graySilver = api.BRAND_ICON_PALETTES.gray.silver;
    for (const key of ['base', 'mid', 'bright', 'tab', 'line']) {
      assert.ok(isMonochrome(graySilver[key]), `gray/silver.${key} must stay monochrome: ${graySilver[key]}`);
    }
  });

  it('applies all --brand-* tokens and --brand-glow-rgb on boot and handles legacy aliases', () => {
    const cyanBoot = runThemeBoot({ search: '?theme=cyberviewer&accent=%2300d4ff' });
    assert.equal(cyanBoot.properties.get('--brand-base'), '#11161f');
    assert.equal(cyanBoot.properties.get('--brand-mid'), '#249bb3');
    assert.equal(cyanBoot.properties.get('--brand-bright'), '#5fd4e8');
    assert.equal(cyanBoot.properties.get('--brand-tab'), '#7bc6d4');
    assert.equal(cyanBoot.properties.get('--brand-line'), '#e6e8ec');
    assert.equal(cyanBoot.properties.get('--brand-glow-rgb'), '95, 212, 232');

    // Legacy pink #ff2d78 resolves to canonical pink #e467a6
    const aliasBoot = runThemeBoot({ search: '?theme=light&accent=%23ff2d78' });
    assert.equal(aliasBoot.properties.get('--brand-base'), '#241821');
    assert.equal(aliasBoot.properties.get('--brand-mid'), '#b0487c');
    assert.equal(aliasBoot.properties.get('--brand-bright'), '#bd4d85');
    assert.equal(aliasBoot.properties.get('--brand-tab'), '#d689b0');
    assert.equal(aliasBoot.properties.get('--brand-line'), '#f8f0f5');
    assert.equal(aliasBoot.properties.get('--brand-glow-rgb'), '189, 77, 133');

    // Runtime helper applies gray/silver monochrome palette
    const runtimeProps = new Map();
    const fakeRoot = { style: { setProperty: (k, v) => runtimeProps.set(k, v) } };
    cyanBoot.api.applyBrandTokens(fakeRoot, '#c9c9c9', 'gray');
    assert.equal(runtimeProps.get('--brand-base'), '#1c1c1c');
    assert.equal(runtimeProps.get('--brand-bright'), '#c2c2c2');
    assert.equal(runtimeProps.get('--brand-glow-rgb'), '194, 194, 194');
  });

  it('wires runtime brand token updates in app.js', () => {
    assert.match(appJs, /CV_THEME_BOOT\.applyBrandTokens\(root,\s*accent,\s*t\);/);
  });
});

describe('adaptive branding surfaces and fixed-cyan exclusions', () => {
  it('uses sanitized inline SVGs with unique clipPath IDs in CyberViewer.html', () => {
    const expectedIds = [
      'cyberviewer-titlebar-clip',
      'cyberviewer-onboarding-brand-clip',
      'cyberviewer-onboarding-hero-clip',
      'cyberviewer-config-footer-clip'
    ];
    for (const id of expectedIds) {
      const idMatches = html.match(new RegExp(`id="${id}"`, 'g')) || [];
      assert.equal(idMatches.length, 1, `expected exactly one clipPath id="${id}"`);
      const urlMatches = html.match(new RegExp(`url\\(#${id}\\)`, 'g')) || [];
      assert.equal(urlMatches.length, 1, `expected exactly one url(#${id}) reference`);
    }

    const allIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    const seen = new Set();
    const dupes = new Set();
    for (const id of allIds) {
      if (seen.has(id)) dupes.add(id);
      seen.add(id);
    }
    assert.equal(dupes.size, 0, `duplicate IDs found in CyberViewer.html: ${[...dupes].join(', ')}`);

    for (const token of ['--brand-base', '--brand-mid', '--brand-bright', '--brand-tab', '--brand-line']) {
      assert.ok(html.includes(`var(${token}`), `missing ${token} in CyberViewer.html`);
    }
  });

  it('adapts About modal and tray menu header SVGs and wordmarks', () => {
    assert.match(appJs, /<svg class="about-logo"[\s\S]*?id="cyberviewer-about-clip"/);
    assert.match(appJs, /clip-path="url\(#cyberviewer-about-clip\)"/);
    assert.match(appJs, /var\(--brand-tab, #7bc6d4\)" fill-rule="nonzero"/);

    assert.match(trayJs, /createBrandLogoSvg\('cyberviewer-tray-clip'\)/);
    assert.match(trayJs, /head-title-prefix/);
    assert.match(trayJs, /head-title-accent/);
    assert.doesNotMatch(trayCss, /grayscale\(0\.5\)/);
    assert.match(trayCss, /--brand-wordmark-suffix:\s*color-mix\(in srgb, var\(--brand-bright\) 55%, var\(--text-main\)\);/);
    assert.match(appCss, /--brand-wordmark-suffix:\s*color-mix\(in srgb, var\(--brand-bright\) 55%, var\(--cyber-menu-text\)\);/);
  });

  it('keeps fixed official cyan assets untouched', () => {
    // Standalone tray-pin tip keeps its adaptive header clip and all 3 fixed assets/icon.png references
    assert.equal((trayPinHtml.match(/id="cyberviewer-tray-pin-clip"/g) || []).length, 1);
    assert.equal((trayPinHtml.match(/url\(#cyberviewer-tray-pin-clip\)/g) || []).length, 1);
    for (const token of ['--brand-base', '--brand-mid', '--brand-bright', '--brand-tab', '--brand-line']) {
      assert.ok(trayPinHtml.includes(`var(${token}`), `missing ${token} in tray-pin-tip.html`);
    }
    const iconMatches = trayPinHtml.match(/assets\/icon\.png/g) || [];
    assert.equal(iconMatches.length, 3, 'tray-pin animation must retain all 3 fixed assets/icon.png references');

    // Suite showcases stay fixed cyan
    assert.match(appJs, /assets\/suite\/\$\{app\.slug\}\.png/);
    assert.match(trayJs, /assets\/cybergems-logo\.svg/);
    assert.match(trayJs, /assets\/suite\/\$\{app\.slug\}\.png/);
  });
});
