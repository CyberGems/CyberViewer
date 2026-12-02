'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');

describe('tray reminder presentation', () => {
  it('keeps the no-repeat choice exclusive to automatic reminders', () => {
    assert.match(appJs, /function openTrayPinReminder\(\{ automatic = false \} = \{\}\)/);
    assert.match(appJs, /checkboxRow\.hidden = !automatic/);
    assert.match(appJs, /if \(isAutomaticTrayPinReminder\(\) && checkbox && checkbox\.checked\) rememberTrayPinReminder\(\);/);
    assert.match(appJs, /openTrayPinReminder\(\{ automatic: true \}\)/);
    assert.match(html, /id="tray-pin-check-row" data-tray-auto-only/);
  });

  it('schedules the first automatic reminder when the app starts with tray enabled', () => {
    assert.match(appJs, /function scheduleInitialTrayPinReminder\(\)/);
    assert.match(appJs, /if \(!isCloseToTrayEnabled\(\) \|\| isTrayPinReminderDismissed\(\)\) return;/);
    assert.match(appJs, /applySettings\(\);\s*await window\.CVWorkspace\.restore\(\);\s*scheduleInitialTrayPinReminder\(\);/);
    assert.match(appJs, /else maybeShowPendingTrayPinReminder\(\);/);
  });

  it('injects the animated tray-pin stage into the reminder modal with reduced-motion fallback', () => {
    assert.match(appJs, /function ensureTrayPinAnimationStage\(modal\)/);
    assert.match(appJs, /ensureTrayPinAnimationStage\(modal\);\s*openModal\('modal-tray-pin'\)/);
    assert.match(css, /\.tray-pin-anim-stage\s*\{/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.tray-pin-anim-flyout/);
  });
});

describe('title bar and welcome banner visuals', () => {
  it('keeps the branding icon colored and adds a subtle hover glow', () => {
    assert.match(css, /\.logo-img\s*\{[\s\S]*?filter: none;/);
    assert.match(css, /\.logo:hover \.logo-img,[\s\S]*?filter: drop-shadow\(0 0 5px/);
  });

  it('uses the lucide Settings gear icon (same as CyberNotes) and removes duplicate welcome branding', () => {
    // Title-bar Config button and modal header share the same lucide Settings glyph
    assert.match(html, /<svg class="win-ico titlebar-config-glyph"[\s\S]*?M12\.22 2h-\.44[\s\S]*?<circle cx="12" cy="12" r="3"\/><\/svg>/);
    assert.match(html, /<svg class="config-header-icon titlebar-config-glyph"[\s\S]*?M12\.22 2h-\.44[\s\S]*?<circle cx="12" cy="12" r="3"\/><\/svg>/);
    // The old unicode gear glyph is gone from both Config spots
    assert.doesNotMatch(html, /class="win-ico titlebar-config-glyph"[^>]*>&#9881;/);
    assert.doesNotMatch(html, /class="config-header-icon titlebar-config-glyph"[^>]*>&#9881;/);
    assert.doesNotMatch(html, /drop-brand/);
  });

  it('colors the Help donation icon with the danger accent', () => {
    assert.match(css, /\.menu-item\[data-action="help-donate"\] > \.menu-ico\s*\{[\s\S]*?color: var\(--cyber-accent2\)/);
  });
});
