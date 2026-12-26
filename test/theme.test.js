'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const bootJs = fs.readFileSync(path.join(root, 'js', 'theme-boot.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const backup = fs.readFileSync(path.join(root, 'lib', 'settings-backup.js'), 'utf8');
const i18n = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));
const { CODES } = require(path.join(root, 'i18n', 'languages'));

const THEME_KEYS = [
  'cfg_theme_section',
  'cfg_theme_section_desc',
  'cfg_theme_cyberviewer_name',
  'cfg_theme_gray_name',
  'cfg_theme_light_name',
  'accent_color',
  'accent_desc'
];

const MODAL_OPACITY_KEYS = [
  'cfg_modal_overlay_opacity',
  'cfg_modal_overlay_opacity_desc'
];

function runThemeBoot({ search = '', stored = {} } = {}) {
  const properties = new Map();
  const attributes = new Map();
  const root = {
    style: {
      setProperty: (name, value) => properties.set(name, value),
      removeProperty: name => properties.delete(name)
    },
    setAttribute: (name, value) => attributes.set(name, value)
  };
  const meta = { setAttribute: () => {} };
  const context = {
    window: {
      location: { search },
      localStorage: { getItem: key => stored[key] || '' }
    },
    document: {
      documentElement: root,
      querySelector: selector => selector === 'meta[name="color-scheme"]' ? meta : null
    }
  };
  vm.runInNewContext(bootJs, context);
  return { properties, attributes };
}

describe('Appearance themes', () => {
  it('defines a theme block for gray and light', () => {
    assert.match(css, /html\[data-theme='gray'\]\s*\{/);
    assert.match(css, /html\[data-theme='light'\]\s*\{/);
  });

  it('declares the full token layer in the default :root', () => {
    for (const token of [
      '--cyber-tint-rgb', '--cyber-scrim-rgb', '--cyber-shell-rgb', '--cyber-modal-rgb',
      '--cyber-accent-ink', '--cyber-accent2-ink', '--cyber-star-ink', '--cyber-danger-ink',
      '--cyber-text-on-panel', '--cyber-on-accent', '--cyber-ring', '--cyber-knob',
      '--cyber-modal-overlay-opacity', '--cyber-modal-settings-opacity', '--cyber-modal-soft-opacity',
      '--cyber-color-scheme'
    ]) {
      assert.match(css, new RegExp(token.replace(/-/g, '\\-') + '\\s*:'), `missing ${token}`);
    }
  });

  it('neutralises the accent family in the gray theme', () => {
    const gray = css.match(/html\[data-theme='gray'\]\s*\{([\s\S]*?)\n\}/);
    assert.ok(gray, 'gray block not found');
    const body = gray[1];
    // Every accent-family token resolves to equal RGB channels (pure gray).
    for (const rgb of ['--cyber-accent-rgb', '--cyber-accent2-rgb', '--cyber-accent3-rgb',
      '--cyber-star-rgb', '--cyber-ok-rgb', '--cyber-danger-rgb']) {
      const m = body.match(new RegExp(rgb.replace(/-/g, '\\-') + ':\\s*(\\d+),\\s*(\\d+),\\s*(\\d+);'));
      assert.ok(m, `${rgb} not defined in gray theme`);
      assert.equal(m[1], m[2]);
      assert.equal(m[2], m[3]);
    }
  });

  it('keeps the accent family chromatic in the light theme', () => {
    const light = css.match(/html\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/);
    assert.ok(light, 'light block not found');
    const m = light[1].match(/--cyber-accent2-rgb:\s*(\d+),\s*(\d+),\s*(\d+);/);
    assert.ok(m, 'light accent2 not defined');
    assert.notEqual(m[1], m[3], 'light accent2 should stay coloured');
  });

  it('drives native controls and surfaces from the theme in the light theme', () => {
    const light = css.match(/html\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/);
    assert.match(light[1], /--cyber-color-scheme:\s*light;/);
    // Tint flips to a dark lift so the white-alpha overlays read on a light surface.
    assert.match(light[1], /--cyber-tint-rgb:\s*0,\s*0,\s*0;/);
  });

  it('uses the CyberNotes cyan for the light theme accent', () => {
    const light = css.match(/html\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/);
    assert.match(light[1], /--cyber-accent-bright:\s*#00798b;/);
    assert.match(light[1], /--cyber-brand-accent:\s*#00798b;/);
    assert.match(light[1], /--cyber-logo-glow-rgb:\s*0,\s*136,\s*163;/);

    const boot = runThemeBoot({ search: '?theme=light&accent=%2300d4ff' });
    assert.equal(boot.properties.get('--cyber-accent'), '#0088a3');
    assert.equal(boot.properties.get('--cyber-accent-rgb'), '0, 136, 163');
    assert.equal(boot.properties.get('--cyber-accent-ink'), '#0e7490');
    assert.equal(boot.properties.get('--cyber-accent-bright'), '#00798b');
    assert.equal(boot.properties.get('--cyber-on-accent'), '#061018');

    // Other accents use their own deepened light-theme base.
    const pink = runThemeBoot({ search: '?theme=light&accent=%23e467a6' });
    assert.equal(pink.properties.get('--cyber-accent'), '#c32373');
    assert.equal(pink.properties.get('--cyber-accent-rgb'), '195, 35, 115');
    assert.equal(pink.properties.get('--cyber-accent-ink'), '#931a57');
    assert.equal(pink.properties.get('--cyber-accent-bright'), '#a91e64');
    // The deepened pink needs white labels on solid fills.
    assert.equal(pink.properties.get('--cyber-on-accent'), '#ffffff');
  });

  it('normalizes legacy accent hexes to the canonical ten-tint values', () => {
    const grayPink = runThemeBoot({ search: '?theme=gray&accent=%23ff2d78' });
    assert.equal(grayPink.properties.get('--cyber-accent'), '#e467a6');
    assert.equal(grayPink.properties.get('--cyber-accent-rgb'), '228, 103, 166');

    const lightPink = runThemeBoot({ search: '?theme=light&accent=%23ff2d78' });
    assert.equal(lightPink.properties.get('--cyber-accent'), '#c32373');
    assert.equal(lightPink.properties.get('--cyber-accent-ink'), '#931a57');

    const storedPink = runThemeBoot({ stored: { cv_theme: 'light', cv_accent: '#FF2D78' } });
    assert.equal(storedPink.properties.get('--cyber-accent'), '#c32373');

    const lightRed = runThemeBoot({ search: '?theme=light&accent=%23ff5c6c' });
    assert.equal(lightRed.properties.get('--cyber-accent'), '#e60000');
    assert.equal(lightRed.properties.get('--cyber-accent-ink'), '#ad0000');

    const lightMint = runThemeBoot({ search: '?theme=light&accent=%2345e0c0' });
    assert.equal(lightMint.properties.get('--cyber-accent'), '#4c8b00');
    assert.equal(lightMint.properties.get('--cyber-accent-ink'), '#3d6f00');

    const invalid = runThemeBoot({ search: '?theme=gray&accent=not-a-color' });
    assert.equal(invalid.properties.get('--cyber-accent'), '#00d4ff');

    // The renderer normalizes saved settings on load and persists the canonical hex.
    assert.match(appJs, /function normalizeAccentColor\(value\)/);
    assert.match(appJs, /const canonicalAccent = normalizeAccentColor\(storedAccent\);/);
    assert.match(appJs, /state\.settings\.app\.accentColor = canonicalAccent;/);
    assert.match(appJs, /s\.accentColor = normalizeAccentColor\(s\.accentColor\);/);
  });

  it('paints the welcome CTA with the high-contrast light accent fill', () => {
    assert.match(css, /html\[data-theme='light'\] \.drop-btn \{[^}]*background: var\(--cyber-accent-bright\);[^}]*color: var\(--cyber-on-accent-bright\);/);
    assert.match(css, /html\[data-theme='light'\] \.drop-btn:hover \{[^}]*background: var\(--cyber-accent-ink\);[^}]*color: var\(--cyber-on-accent-bright\);/);
  });

  it('paints the light CTA shortcut badge with the same white ink as its label', () => {
    assert.match(css, /html\[data-theme='light'\] #btn-drop-open \.drop-btn-hint \{[^}]*border-color: color-mix\(in srgb, var\(--cyber-on-accent-bright\) 32%, transparent\);[^}]*background: color-mix\(in srgb, var\(--cyber-on-accent-bright\) 6%, transparent\);[^}]*color: var\(--cyber-on-accent-bright\);/);
  });

  it('uses cool slate surfaces and a softer shadow in the light theme', () => {
    const light = css.match(/html\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/);
    assert.ok(light, 'light block not found');
    assert.match(light[1], /--cyber-config-nav-bg:\s*var\(--cyber-panel-dark\);/);
    assert.match(light[1], /--cyber-config-footer-bg:\s*var\(--cyber-inset\);/);
    assert.match(light[1], /--cyber-welcome-recents-shadow:\s*0 6px 18px rgba\(15, 23, 42, 0\.08\), 0 1px 4px rgba\(15, 23, 42, 0\.05\);/);
    assert.match(css, /\.welcome-recents \{[^}]*box-shadow: var\(--cyber-welcome-recents-shadow\);/);
    assert.match(css, /#modal-config \.config-nav \{[^}]*background: var\(--cyber-config-nav-bg\);/);
    assert.match(css, /#modal-config \.config-brand-footer \{[^}]*background: var\(--cyber-config-footer-bg\);/);
  });

  it('defaults the appearance theme to CyberViewer in renderer and main', () => {
    assert.match(appJs, /appearanceTheme:\s*'cyberviewer'/);
    assert.match(mainJs, /appearanceTheme:\s*'cyberviewer'/);
    assert.match(appJs, /function applyAppearanceTheme\(/);
    assert.match(appJs, /CV_THEMES = \['cyberviewer', 'gray', 'light'\]/);
  });

  it('applies the saved theme before first paint', () => {
    assert.match(html, /<script src="js\/theme-boot\.js"><\/script>/);
    // The bootstrap must run before the stylesheets so the first frame is correct.
    assert.ok(html.indexOf('js/theme-boot.js') < html.indexOf('css/app.css'));
    assert.match(bootJs, /data-theme/);
    assert.match(bootJs, /localStorage/);
  });

  it('passes the theme to the renderer and matches the frame colour', () => {
    assert.match(mainJs, /theme:\s*themeName/);
    assert.match(mainJs, /accent:\s*\(settings\.app/);
    assert.match(mainJs, /frameColor/);
  });

  it('exposes the theme picker in the Appearance tab', () => {
    assert.match(html, /id="cfg-theme-group"/);
    assert.match(html, /data-theme-opt="cyberviewer"/);
    assert.match(html, /data-theme-opt="gray"/);
    assert.match(html, /data-theme-opt="light"/);
    assert.match(html, /id="cfg-accent-row"/);
  });

  it('follows the suite theme picker copy and shares one card with the tint picker', () => {
    const standard = {
      en: { title: 'Interface Theme', helper: 'Toggle between CyberViewer, Gray and Light Theme' },
      es: { title: 'Tema de la interfaz', helper: 'Alterna entre CyberViewer, Gris y Claro' },
      de: { title: 'Oberflächenthema', helper: 'Wechselt zwischen CyberViewer, Grau und Hell' },
      fr: { title: "Thème de l'interface", helper: 'Basculez entre CyberViewer, Gris et Clair' },
      it: { title: "Tema dell'interfaccia", helper: 'Passa tra CyberViewer, Grigio e Chiaro' },
      pt: { title: 'Tema da interface', helper: 'Alterne entre CyberViewer, Cinza e Claro' }
    };
    for (const code of CODES) {
      assert.equal(i18n[code].cfg_theme_section, standard[code].title, `${code} theme title`);
      assert.equal(i18n[code].cfg_theme_section_desc, standard[code].helper, `${code} theme helper`);
      assert.equal(i18n[code].accent_color, {
        en: 'Theme accent color',
        es: 'Color de acento del tema',
        de: 'Akzentfarbe des Themes',
        fr: "Couleur d'accent du thème",
        it: "Colore d'accento del tema",
        pt: 'Cor de destaque do tema'
      }[code], `${code} accent title`);
    }
    // Cards carry only the preview and the theme name, never a description.
    assert.doesNotMatch(html, /theme-card-desc/);
    assert.doesNotMatch(html, /data-i18n="cfg_theme_(cyberviewer|gray|light)_desc"/);
    for (const card of html.matchAll(/<button[^>]*class="theme-card[^"]*"[^>]*>([\s\S]*?)<\/button>/g)) {
      assert.match(card[1], /class="theme-preview /);
      assert.match(card[1], /class="theme-card-name"/);
      assert.equal((card[1].match(/class="theme-card-name"/g) || []).length, 1);
    }
    // Theme and tint share one card in Settings and in onboarding, with the
    // helper directly above the controls.
    const settingsCard = html.match(/id="cfg-appearance-card"[\s\S]*?<\/section>/)[0];
    assert.ok(settingsCard.indexOf('id="cfg-theme-group"') > settingsCard.indexOf('cfg_theme_section_desc'));
    assert.ok(settingsCard.indexOf('id="cfg-accent-grid"') > settingsCard.indexOf('id="cfg-theme-group"'));
    assert.ok(settingsCard.indexOf('id="cfg-accent-grid"') > settingsCard.indexOf('accent_desc'));
    const onboardingCard = html.match(/id="onboarding-appearance-card"[\s\S]*?<\/section>/)[0];
    assert.ok(onboardingCard.indexOf('id="onboarding-theme-grid"') > onboardingCard.indexOf('cfg_theme_section_desc'));
    assert.ok(onboardingCard.indexOf('id="onboarding-accent-grid"') > onboardingCard.indexOf('id="onboarding-theme-grid"'));
    assert.ok(onboardingCard.indexOf('id="onboarding-accent-grid"') > onboardingCard.indexOf('accent_desc'));
    assert.match(css, /#modal-config #cfg-accent-grid \{ justify-content: center;/);
    assert.match(css, /\.onboarding-appearance-card \.onboarding-color-grid \{\s*justify-content: center;/);
  });

  it('paints every theme card preview with the live accent tint', () => {
    assert.match(appJs, /function syncThemePreviewAccents\(/);
    assert.match(appJs, /preview\.style\.setProperty\('--preview-accent'/);
    assert.match(appJs, /syncThemePreviewAccents\(opt\.dataset\.color\)/);
    assert.match(css, /\.theme-preview-rail i\.is-accent \{[^}]*background: var\(--preview-accent, currentColor\)/);
    assert.match(css, /\.theme-preview-body i\.is-accent \{[^}]*background: var\(--preview-accent, currentColor\)/);
  });

  it('renders compact mini-window previews with the theme surfaces', () => {
    assert.equal((html.match(/class="theme-preview-rail"/g) || []).length, 6);
    assert.equal((html.match(/class="theme-preview-body"/g) || []).length, 6);
    assert.match(css, /\.theme-preview \{[^}]*aspect-ratio: 16 \/ 9;/);
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      assert.match(css, new RegExp(`\\.theme-preview-${theme} \\{[^}]*--preview-bg:`));
      assert.match(css, new RegExp(`\\.theme-preview-${theme} \\{[^}]*--preview-rail:`));
      assert.match(css, new RegExp(`\\.theme-preview-${theme} \\{[^}]*--preview-text:`));
      assert.match(css, new RegExp(`\\.theme-preview-${theme} \\{[^}]*--preview-dim:`));
    }
  });

  it('keeps hover feedback off settings rows, sections and card surfaces', () => {
    assert.doesNotMatch(css, /\.config-row:hover/);
    assert.doesNotMatch(css, /#modal-config \.config-section:hover/);
    assert.doesNotMatch(css, /\.theme-card:hover\s*\{[^}]*background:/);
    assert.doesNotMatch(css, /\.theme-card:hover\s*\{[^}]*border-color:/);
    assert.match(css, /\.theme-card:hover \.theme-preview \{\s*border-color: var\(--cyber-muted\);\s*\}/);
  });

  it('persists the theme through settings backup', () => {
    assert.match(backup, /APPEARANCE_THEMES = new Set\(\['cyberviewer', 'gray', 'light'\]\)/);
    assert.match(backup, /out\.appearanceTheme = src\.appearanceTheme/);
  });

  it('ships the theme strings in both languages', () => {
    for (const lang of ['en', 'es']) {
      for (const key of THEME_KEYS) {
        assert.ok(i18n[lang] && i18n[lang][key], `missing ${lang}.${key}`);
      }
    }
  });

  it('honors the selected accent on gray, keeps brand tokens cyan, and ships silver first-class', () => {
    const grayPink = runThemeBoot({ search: '?theme=gray&accent=%23e467a6' });
    assert.equal(grayPink.attributes.get('data-theme'), 'gray');
    assert.equal(grayPink.properties.get('--cyber-accent'), '#e467a6');
    assert.equal(grayPink.properties.get('--cyber-accent-rgb'), '228, 103, 166');
    assert.equal(grayPink.properties.get('--cyber-accent-ink'), '#e467a6');

    const graySilver = runThemeBoot({ search: '?theme=gray&accent=%23c9c9c9' });
    assert.equal(graySilver.properties.get('--cyber-accent'), '#c9c9c9');
    assert.equal(graySilver.properties.get('--cyber-accent-rgb'), '201, 201, 201');
    assert.equal(graySilver.properties.get('--cyber-accent-ink'), '#c9c9c9');

    const lightSilver = runThemeBoot({ search: '?theme=light&accent=%23c9c9c9' });
    assert.equal(lightSilver.properties.get('--cyber-accent'), '#5b6472');
    assert.equal(lightSilver.properties.get('--cyber-accent-rgb'), '91, 100, 114');
    assert.equal(lightSilver.properties.get('--cyber-accent-ink'), '#475569');
    assert.equal(lightSilver.properties.get('--cyber-accent-bright'), '#4b5563');
    // Silver's dark base takes white labels, not the dark ink.
    assert.equal(lightSilver.properties.get('--cyber-on-accent'), '#ffffff');

    // Gray never overrides brand cyan tokens or disables the accent picker.
    const grayBlock = css.match(/html\[data-theme='gray'\]\s*\{([\s\S]*?)\n\}/);
    assert.ok(grayBlock, 'gray block not found');
    assert.doesNotMatch(grayBlock[1], /--cyber-brand-accent:/);
    assert.doesNotMatch(grayBlock[1], /--cyber-logo-glow-rgb:/);
    assert.doesNotMatch(appJs, /is-theme-disabled/);

    // Both pickers put Cyan first and include Silver.
    const obSwatches = [...html.match(/id="onboarding-accent-grid"[\s\S]*?<\/div>/)[0].matchAll(/data-color="([^"]+)"/g)]
      .map((m) => m[1]);
    const cfgSwatches = [...html.match(/id="cfg-accent-row"[\s\S]*?<div class="color-grid"[\s\S]*?<\/div>/)[0].matchAll(/data-color="([^"]+)"/g)]
      .map((m) => m[1]);
    assert.equal(obSwatches[0], '#00d4ff');
    assert.equal(cfgSwatches[0], '#00d4ff');
    assert.ok(obSwatches.includes('#c9c9c9'), 'onboarding includes Silver swatch');
    assert.ok(cfgSwatches.includes('#c9c9c9'), 'settings includes Silver swatch');

    for (const code of CODES) {
      assert.ok(i18n[code] && i18n[code].accent_silver, `missing ${code}.accent_silver`);
    }
  });
});

describe('Modal backdrop opacity', () => {
  it('exposes a bounded percentage slider in Appearance', () => {
    assert.match(html, /id="cfg-modal-overlay-opacity-row"/);
    assert.match(html, /<input type="range" id="cfg-modal-overlay-opacity"[^>]*min="40"[^>]*max="95"[^>]*step="1"[^>]*value="84"/);
    assert.match(html, /<output id="cfg-modal-overlay-opacity-val"[^>]*>84%<\/output>/);
    assert.match(html, /for="cfg-modal-overlay-opacity" data-i18n="cfg_modal_overlay_opacity"/);
  });

  it('defaults to 84 percent in renderer, main process, and factory settings', () => {
    assert.equal((appJs.match(/modalOverlayOpacity:\s*84/g) || []).length, 2);
    assert.match(mainJs, /modalOverlayOpacity:\s*84/);
    assert.match(appJs, /function normalizeModalOverlayOpacity\(value\) \{[\s\S]*?Math\.max\(40, Math\.min\(95, Math\.round\(number\)\)\) : 84;/);
    assert.match(mainJs, /function normalizeModalOverlayOpacity\(value\) \{[\s\S]*?Math\.max\(40, Math\.min\(95, Math\.round\(number\)\)\) : 84;/);
    assert.match(mainJs, /data\.app\.modalOverlayOpacity = normalizeModalOverlayOpacity/);
    assert.match(mainJs, /merged\.app\.modalOverlayOpacity = normalizeModalOverlayOpacity/);
  });

  it('previews immediately, autosaves, and reapplies after restore or reset', () => {
    assert.match(appJs, /function applyModalOverlayOpacity\(value\) \{/);
    assert.match(appJs, /root\.style\.setProperty\('--cyber-modal-overlay-opacity', String\(alpha\)\)/);
    assert.match(appJs, /root\.style\.setProperty\('--cyber-modal-settings-opacity', \(alpha \* 0\.70 \/ 0\.84\)\.toFixed\(4\)\)/);
    assert.match(appJs, /root\.style\.setProperty\('--cyber-modal-soft-opacity', \(alpha \* 0\.55 \/ 0\.84\)\.toFixed\(4\)\)/);
    assert.match(appJs, /window\.localStorage\.setItem\('cv_modal_overlay_opacity', String\(percentage\)\)/);
    assert.match(appJs, /\$\('cfg-modal-overlay-opacity'\)\.addEventListener\('input',[\s\S]*?applyModalOverlayOpacity\(e\.target\.value\);\s*scheduleConfigAutosave\(\);/);
    assert.match(appJs, /modalOverlayOpacity:\s*normalizeModalOverlayOpacity\(\$\('cfg-modal-overlay-opacity'\)/);
    assert.match(appJs, /function applySettings\(\) \{[\s\S]*?applyModalOverlayOpacity\(s\.modalOverlayOpacity\);/);
    assert.match(appJs, /function openConfig\(\) \{[\s\S]*?applyModalOverlayOpacity\(s\.modalOverlayOpacity\);/);
  });

  it('passes the saved value to the pre-paint bootstrap', () => {
    assert.match(mainJs, /modalOpacity:\s*normalizeModalOverlayOpacity\(settings\.app && settings\.app\.modalOverlayOpacity\)/);
    assert.match(bootJs, /readParam\('modalOpacity'\) \|\| readStored\('cv_modal_overlay_opacity'\)/);
    assert.match(bootJs, /--cyber-modal-overlay-opacity/);
    assert.match(bootJs, /--cyber-modal-settings-opacity/);
    assert.match(bootJs, /--cyber-modal-soft-opacity/);
  });

  it('boots with the current defaults and preserves proportional lighter backdrops', () => {
    const defaults = runThemeBoot();
    assert.equal(defaults.properties.get('--cyber-modal-overlay-opacity'), '0.84');
    assert.equal(defaults.properties.get('--cyber-modal-settings-opacity'), '0.7000');
    assert.equal(defaults.properties.get('--cyber-modal-soft-opacity'), '0.5500');

    const customized = runThemeBoot({ search: '?theme=light&modalOpacity=60' });
    assert.equal(customized.attributes.get('data-theme'), 'light');
    assert.equal(customized.properties.get('--cyber-modal-overlay-opacity'), '0.6');
    assert.equal(customized.properties.get('--cyber-modal-settings-opacity'), '0.5000');
    assert.equal(customized.properties.get('--cyber-modal-soft-opacity'), '0.3929');
  });

  it('clamps boot values and falls back safely for invalid input', () => {
    assert.equal(runThemeBoot({ search: '?modalOpacity=5' }).properties.get('--cyber-modal-overlay-opacity'), '0.4');
    assert.equal(runThemeBoot({ search: '?modalOpacity=120' }).properties.get('--cyber-modal-overlay-opacity'), '0.95');
    assert.equal(runThemeBoot({ search: '?modalOpacity=invalid' }).properties.get('--cyber-modal-overlay-opacity'), '0.84');
    assert.equal(runThemeBoot({ stored: { cv_modal_overlay_opacity: '72' } }).properties.get('--cyber-modal-overlay-opacity'), '0.72');
  });

  it('persists the preference through settings backup', () => {
    assert.match(backup, /const opacityValue = src\.modalOverlayOpacity/);
    assert.match(backup, /const overlayOpacity = Number\(opacityValue\)/);
    assert.match(backup, /typeof opacityValue === 'number' \|\| typeof opacityValue === 'string'/);
    assert.match(backup, /if \(n >= 40 && n <= 95\) out\.modalOverlayOpacity = n;/);
  });

  it('ships the control strings in both languages', () => {
    for (const lang of ['en', 'es']) {
      for (const key of MODAL_OPACITY_KEYS) {
        assert.ok(i18n[lang] && i18n[lang][key], `missing ${lang}.${key}`);
      }
    }
  });
});

describe('Settings save footer', () => {
  it('places the save separator and saved pill above the Close button', () => {
    assert.match(html, /class="config-nav-footer"[\s\S]*?class="config-save-separator-pulse"[\s\S]*?class="config-autosave-slot"[\s\S]*?id="config-autosave-state"[\s\S]*?class="config-nav-close"/);
  });

  it('animates the separator and uses a readable saved label with the active accent dot', () => {
    assert.match(css, /#modal-config \.config-nav-footer \{[^}]*border-top: 1px solid var\(--cyber-border\);/);
    assert.match(css, /#modal-config \.config-save-separator-pulse \{[^}]*background: linear-gradient\(90deg, transparent, rgba\(var\(--cyber-accent-rgb\), 0\.85\), transparent\);/);
    assert.match(css, /#modal-config \.config-save-separator-pulse\.is-active \{[^}]*animation: configSavePulse 1\.4s ease-out forwards;/);
    assert.match(css, /@keyframes configSavePulse \{[\s\S]*?25% \{ opacity: 1; \}[\s\S]*?100% \{ opacity: 0; \}[\s\S]*?\}/);
    const pill = css.match(/#modal-config \.config-autosave-pill \{([^}]*)\}/);
    assert.ok(pill, 'saved pill rule not found');
    const size = Number((pill[1].match(/font-size: ([\d.]+)px/) || [])[1]);
    assert.ok(size >= 12, `saved label should be at least 12px, got ${size}`);
    const dot = css.match(/#modal-config \.config-autosave-dot \{([^}]*)\}/);
    assert.ok(dot && /background: var\(--cyber-accent\);/.test(dot[1]), 'saved dot should use the active accent token');
    assert.match(css, /#modal-config \.config-autosave-slot \{[^}]*grid-template-rows: 1fr;/);
    assert.doesNotMatch(css, /#modal-config \.config-autosave-slot[^{]*\{[^}]*grid-template-rows:\s*0fr;/);
    assert.match(css, /#modal-config \.config-autosave-pill \{[^}]*opacity: 0;/);
    assert.match(css, /#modal-config \.config-autosave-slot\.is-visible \.config-autosave-pill \{[^}]*opacity: 1;/);
  });

  it('replays the pulse and hides the saved pill after a short write confirmation', () => {
    assert.match(appJs, /const CONFIG_SAVE_PULSE_MS = 1400;/);
    assert.match(appJs, /const CONFIG_SAVED_VISIBLE_MS = 2200;/);
    assert.match(appJs, /function pulseConfigSaveSeparator\(\) \{[\s\S]*?classList\.remove\('is-active'\)[\s\S]*?void pulse\.offsetWidth[\s\S]*?classList\.add\('is-active'\)/);
    assert.match(appJs, /function setConfigAutosaveState\(saved, \{ visible = true \} = \{\}\) \{[\s\S]*?if \(slot\) slot\.classList\.add\('is-visible'\);[\s\S]*?if \(!saved\) return;[\s\S]*?pulseConfigSaveSeparator\(\);[\s\S]*?CONFIG_SAVED_VISIBLE_MS/);
    assert.match(appJs, /if \(!visible\) \{\s*if \(slot\) slot\.classList\.remove\('is-visible'\);/);
  });

  it('gives the Close button an accent hover instead of the pink accent', () => {
    const rule = css.match(/#modal-config \.config-nav-close:hover,\s*#modal-config \.config-nav-close:focus-visible \{([^}]*)\}/);
    assert.ok(rule, 'Close button hover rule not found');
    assert.match(rule[1], /rgba\(var\(--cyber-accent-rgb\), 0\.1\)/);
    assert.match(rule[1], /border-color: rgba\(var\(--cyber-accent-rgb\), 0\.45\)/);
    assert.doesNotMatch(rule[1], /--cyber-accent2/);
    const glyph = css.match(/#modal-config \.config-nav-close:hover \.config-close-enter,\s*#modal-config \.config-nav-close:focus-visible \.config-close-enter \{([^}]*)\}/);
    assert.ok(glyph && /color: var\(--cyber-accent-ink\);/.test(glyph[1]));
  });
});
