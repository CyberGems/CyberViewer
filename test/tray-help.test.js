'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  TRAY_HELP_URLS,
  shouldShowTrayPinReminder,
  taskbarSettingsUri,
  taskbarSettingsLaunch
} = require('../lib/tray-help');

const root = path.join(__dirname, '..');
const trayMenuJs = fs.readFileSync(path.join(root, 'js', 'tray-menu.js'), 'utf8');
// Tray strings live in the shared catalogs, not inline in the popup script.
const trayStrings = code => JSON.parse(
  fs.readFileSync(path.join(root, 'i18n', 'locales', `${code}.json`), 'utf8')
).tray;

describe('tray Help view', () => {
  it('lists pin, shortcuts, docs, faq, changelog, website, donate, about and updates in the help view', () => {
    const helpStart = trayMenuJs.indexOf('function renderHelpView()');
    const suiteStart = trayMenuJs.indexOf('function renderSuiteView()');
    assert.ok(helpStart >= 0 && suiteStart > helpStart, 'help view should be present');
    const helpView = trayMenuJs.slice(helpStart, suiteStart);
    assert.match(helpView, /action: 'help-pin'/);
    assert.match(helpView, /action: 'help-shortcuts', icon: 'keyboard', label: t\('shortcuts'\)/);
    assert.match(helpView, /action: 'help-docs'/);
    assert.match(helpView, /action: 'help-faq'/);
    assert.match(helpView, /action: 'help-changelog'/);
    assert.match(helpView, /action: 'help-website'/);
    assert.match(helpView, /action: 'help-donate'/);
    assert.match(helpView, /action: 'about-modal'/);
    assert.match(helpView, /action: 'check-updates'/);
  });

  it('carries the help labels in English and Spanish', () => {
    const en = trayStrings('en');
    const es = trayStrings('es');
    const pairs = [
      ['pin', 'Pin icon to taskbar...', 'Anclar icono en la barra de tareas...'],
      ['shortcuts', 'Keyboard shortcuts', 'Atajos de teclado'],
      ['docs', 'Documentation (Wiki)', 'Documentación (Wiki)'],
      ['faq', 'Frequently Asked Questions', 'Preguntas frecuentes (FAQ)'],
      ['about', 'About CyberViewer...', 'Acerca de CyberViewer...'],
      ['updates', 'Check for updates...', 'Buscar actualizaciones...']
    ];
    for (const [key, english, spanish] of pairs) {
      assert.equal(en[key], english, `English "${key}" label`);
      assert.equal(es[key], spanish, `Spanish "${key}" label`);
    }
  });

  it('exposes only the intended external destinations', () => {
    assert.equal(TRAY_HELP_URLS.docs, 'https://github.com/CyberGems/CyberViewer/wiki');
    assert.equal(TRAY_HELP_URLS.faq, 'https://github.com/CyberGems/CyberViewer/wiki/FAQ');
    assert.equal(TRAY_HELP_URLS.changelog, 'https://github.com/CyberGems/CyberViewer/releases');
    assert.equal(TRAY_HELP_URLS.website, 'https://cybergems.org');
    assert.equal(TRAY_HELP_URLS.donate, 'https://github.com/CyberGems/CyberViewer#%EF%B8%8F-donate');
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
