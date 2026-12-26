'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  TRAY_HELP_URLS,
  formatDiagnosticInfo,
  shouldShowTrayPinReminder,
  taskbarSettingsUri,
  taskbarSettingsLaunch
} = require('../lib/tray-help');
const root = path.join(__dirname, '..');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const trayCss = fs.readFileSync(path.join(root, 'css', 'tray-menu.css'), 'utf8');
const trayMenuJs = fs.readFileSync(path.join(root, 'js', 'tray-menu.js'), 'utf8');
// Tray strings live in the shared catalogs, not inline in the popup script.
const trayStrings = code => JSON.parse(
  fs.readFileSync(path.join(root, 'i18n', 'locales', `${code}.json`), 'utf8')
).tray;

const LANGUAGES = ['en', 'es', 'de', 'fr', 'it', 'pt'];

const HELP_TOKENS = [
  ['help-shortcuts', 'shortcuts', 'keyboard'],
  ['help-docs', 'docs', 'book'],
  ['help-faq', 'faq', 'faq'],
  ['help-changelog', 'changelog', 'tag'],
  ['help-report-issue', 'reportIssue', 'bug'],
  ['help-copy-diagnostics', 'copyDiagnostics', 'clipboardCopy'],
  'sep',
  ['help-star', 'star', 'star'],
  ['help-website', 'website', 'diamond'],
  ['help-donate', 'donate', 'heart'],
  'sep',
  ['help-pin', 'pin', 'pin'],
  'sep',
  ['check-updates', 'updates', 'update'],
  ['about-modal', 'about', 'about']
];

const EXPECTED_LABELS = {
  en: { shortcuts: 'Keyboard shortcuts', docs: 'Online documentation', faq: 'FAQ', changelog: 'Changelog', reportIssue: 'Report an issue', copyDiagnostics: 'Copy diagnostic info', star: 'Star on GitHub', website: 'Official website', donate: 'Donate', pin: 'Keep visible in tray...', updates: 'Check for updates...', about: 'About CyberViewer...' },
  es: { shortcuts: 'Atajos de teclado', docs: 'Documentación online', faq: 'Preguntas frecuentes', changelog: 'Registro de cambios', reportIssue: 'Reportar un problema', copyDiagnostics: 'Copiar info de diagnóstico', star: 'Dar una estrella en GitHub', website: 'Sitio web oficial', donate: 'Donar', pin: 'Mantener visible en la bandeja...', updates: 'Buscar actualizaciones...', about: 'Acerca de CyberViewer...' },
  de: { shortcuts: 'Tastaturkürzel', docs: 'Online-Dokumentation', faq: 'FAQ', changelog: 'Änderungsprotokoll', reportIssue: 'Ein Problem melden', copyDiagnostics: 'Diagnoseinformationen kopieren', star: 'Auf GitHub mit Stern markieren', website: 'Offizielle Website', donate: 'Spenden', pin: 'Im Infobereich sichtbar halten...', updates: 'Nach Updates suchen...', about: 'Über CyberViewer...' },
  fr: { shortcuts: 'Raccourcis clavier', docs: 'Documentation en ligne', faq: 'FAQ', changelog: 'Journal des modifications', reportIssue: 'Signaler un problème', copyDiagnostics: 'Copier les informations de diagnostic', star: 'Ajouter une étoile sur GitHub', website: 'Site officiel', donate: 'Faire un don', pin: 'Garder visible dans la zone de notification...', updates: 'Rechercher des mises à jour...', about: 'À propos de CyberViewer...' },
  it: { shortcuts: 'Scorciatoie da tastiera', docs: 'Documentazione online', faq: 'FAQ', changelog: 'Registro modifiche', reportIssue: 'Segnala un problema', copyDiagnostics: 'Copia informazioni diagnostiche', star: 'Aggiungi una stella su GitHub', website: 'Sito ufficiale', donate: 'Dona', pin: "Mantieni visibile nell'area di notifica...", updates: 'Controlla aggiornamenti...', about: 'Informazioni su CyberViewer...' },
  pt: { shortcuts: 'Atalhos de teclado', docs: 'Documentação online', faq: 'Perguntas frequentes', changelog: 'Registro de alterações', reportIssue: 'Relatar um problema', copyDiagnostics: 'Copiar informações de diagnóstico', star: 'Dar uma estrela no GitHub', website: 'Site oficial', donate: 'Doar', pin: 'Manter visível na bandeja do sistema...', updates: 'Verificar atualizações...', about: 'Sobre o CyberViewer...' }
};

describe('tray Help view', () => {
  it('matches the suite order, separators and icons (SUITE-TRAY-HELP.md)', () => {
    const helpStart = trayMenuJs.indexOf('function renderHelpView()');
    const suiteStart = trayMenuJs.indexOf('function renderSuiteView()');
    assert.ok(helpStart >= 0 && suiteStart > helpStart, 'help view should be present');
    const helpView = trayMenuJs.slice(helpStart, suiteStart);
    const tokens = [...helpView.matchAll(/makeItem\(\{([^}]*)\}\)|makeSeparator\(\)/g)].map((match) => {
      if (!match[1]) return 'sep';
      const body = match[1];
      const action = body.slice(body.indexOf("action: '") + 9).split("'")[0];
      const labelKey = body.slice(body.indexOf("label: t('") + 10).split("'")[0];
      const icon = body.slice(body.indexOf("icon: '") + 7).split("'")[0];
      return [action, labelKey, icon];
    });
    assert.deepEqual(tokens, HELP_TOKENS);
  });

  it('ships the exact English/Spanish labels and complete non-English translations', () => {
    for (const code of LANGUAGES) {
      const catalog = trayStrings(code);
      const expected = { ...EXPECTED_LABELS.en, ...EXPECTED_LABELS[code] };
      for (const [, key] of HELP_TOKENS.filter((t) => t !== 'sep')) {
        assert.equal(typeof catalog[key], 'string', `${code} missing tray.${key}`);
        assert.ok(catalog[key].trim() && !/[\r\n]/.test(catalog[key]), `${code} bad tray.${key}`);
        assert.equal(catalog[key], expected[key], `${code} tray.${key}`);
      }
      if (code !== 'en') {
        for (const key of ['docs', 'website', 'reportIssue', 'pin', 'changelog']) {
          assert.notEqual(catalog[key], trayStrings('en')[key], `${code} tray.${key} copies English`);
        }
      }
    }
  });

  it('points Help destinations at the standard repository resources', () => {
    assert.deepEqual(TRAY_HELP_URLS, {
      docs: 'https://github.com/CyberGems/CyberViewer/wiki',
      faq: 'https://github.com/CyberGems/CyberViewer/wiki/FAQ',
      changelog: 'https://github.com/CyberGems/CyberViewer/blob/main/CHANGELOG.md',
      issues: 'https://github.com/CyberGems/CyberViewer/issues',
      website: 'https://cybergems.org',
      donate: 'https://github.com/CyberGems/CyberViewer#%EF%B8%8F-donate'
    });
  });

  it('wires report-issue and copy-diagnostics through main and preload', () => {
    assert.match(mainJs, /if \(action === 'help-report-issue'\) \{ openTrayHelpUrl\('issues'\); return; \}/);
    assert.match(mainJs, /if \(action === 'help-copy-diagnostics'\) \{\s*clipboard\.writeText\(formatDiagnosticInfo\(getDiagnosticsSnapshot\(\), getUiLang\(\)\)\);/);
    assert.match(mainJs, /ipcMain\.handle\('copy-diagnostics'/);
    assert.match(preloadJs, /copyDiagnostics: \(\) => ipcRenderer\.invoke\('copy-diagnostics'\)/);
    assert.equal(formatDiagnosticInfo({
      app: '1.29.0', electron: '45.0.0', chrome: '140.0.0', node: '24.0.0',
      platform: 'win32', osRelease: '10.0.26100', arch: 'x64', portable: false
    }, 'es'), 'CyberViewer 1.29.0\nElectron: 45.0.0\nChrome: 140.0.0\nNode: 24.0.0\nOS: Windows 10.0.26100 (x64)\nPortable: No\nLocale: es');
  });

  it('sizes the Help flyout to its content without ellipsizing labels', () => {
    const labelRule = /\.item-label\s*\{[^}]*\}/.exec(trayCss)?.[0] ?? '';
    assert.ok(labelRule.includes('white-space: nowrap'));
    assert.match(trayCss, /#flyoutHelp \.item-label\s*\{[^}]*overflow:\s*visible;[^}]*text-overflow:\s*clip;/);
    const flyoutWidth = Number(/const TRAY_MENU_FLYOUT_WIDTH = (\d+)/.exec(mainJs)?.[1]);
    const cssFlyoutWidth = Number(/\.flyout\s*\{[^}]*width:\s*(\d+)px/.exec(trayCss)?.[1]);
    const cssSlotWidth = Number(/\.flyout-slot\s*\{[^}]*width:\s*(\d+)px/.exec(trayCss)?.[1]);
    assert.ok(flyoutWidth >= 360, 'tray flyout slot must fit long translations');
    assert.equal(cssFlyoutWidth, flyoutWidth, 'CSS .flyout width matches main window slot width');
    assert.equal(cssSlotWidth, flyoutWidth, 'CSS .flyout-slot width matches main window slot width');
  });
});

describe('tray visibility reminder', () => {
  it('shows only on a false-to-true transition when not dismissed', () => {
    assert.equal(shouldShowTrayPinReminder(false, true, false), true);
    assert.equal(shouldShowTrayPinReminder(true, true, false), false);
    assert.equal(shouldShowTrayPinReminder(false, false, false), false);
    assert.equal(shouldShowTrayPinReminder(false, true, true), false);
  });

  it('uses the safe Windows Settings fallback URI', () => {
    assert.equal(taskbarSettingsUri(), 'ms-settings:taskbar');
    assert.deepEqual(taskbarSettingsLaunch('win32', false), {
      method: 'uri',
      uri: 'ms-settings:taskbar'
    });
    assert.deepEqual(taskbarSettingsLaunch('win32', true), {
      method: 'native',
      uri: 'ms-settings:taskbar'
    });
  });
});
