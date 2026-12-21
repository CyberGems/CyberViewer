'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
const ui = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));
const { CODES } = require(path.join(root, 'i18n', 'languages'));

describe('first-run onboarding wizard', () => {
  it('migrates legacy profiles to onboardingDone=true and defaults fresh profiles to false', () => {
    assert.match(mainJs, /if \(data\.app\.onboardingDone === undefined\) data\.app\.onboardingDone = true;/);
    assert.match(mainJs, /navZoomMode:\s*'reset',\s*\n\s*onboardingDone:\s*false/);
    assert.match(appJs, /closeToTray:\s*false,\s*\n\s*closeChoiceMade:\s*false,\s*\n\s*onboardingDone:\s*true,/);
  });

  it('provides all three steps, appearance previews, Windows options, and Settings replay control', () => {
    assert.match(html, /id="modal-onboarding"[^>]*aria-labelledby="onboarding-title"/);
    assert.match(html, /data-onboarding-step="1"/);
    assert.match(html, /data-onboarding-step="2"/);
    assert.match(html, /data-onboarding-step="3"/);
    assert.match(html, /id="onboarding-lang-grid"/);
    assert.match(html, /id="onboarding-theme-grid"[\s\S]*?data-theme-opt="cyberviewer"[\s\S]*?data-theme-opt="gray"[\s\S]*?data-theme-opt="light"/);
    assert.match(html, /id="onboarding-accent-grid"/);
    assert.match(html, /id="ob-close-tray"/);
    assert.match(html, /id="ob-context-menu"/);
    assert.match(html, /id="ob-restore-session"/);
    assert.match(html, /id="btn-onboarding-default-apps"/);
    assert.match(html, /id="btn-open-onboarding"/);
    assert.match(css, /\.onboarding-box\s*\{/);
  });

  it('ships complete onboarding and Settings trigger copy in all 6 languages', () => {
    const keys = [
      'onboarding_dialog_aria',
      'onboarding_step_welcome',
      'onboarding_step_system',
      'onboarding_step_ready',
      'onboarding_welcome_title',
      'onboarding_welcome_sub',
      'onboarding_language_legend',
      'cfg_theme_section',
      'cfg_theme_section_desc',
      'accent_color',
      'accent_desc',
      'onboarding_system_title',
      'onboarding_system_sub',
      'onboarding_tray_title',
      'onboarding_tray_desc',
      'onboarding_context_title',
      'onboarding_context_desc',
      'onboarding_session_title',
      'onboarding_session_desc',
      'onboarding_default_apps_title',
      'onboarding_default_apps_desc',
      'onboarding_default_apps_btn',
      'onboarding_ready_title',
      'onboarding_ready_sub',
      'onboarding_tip_open',
      'onboarding_tip_browse',
      'onboarding_tip_fullscreen',
      'onboarding_tip_toggle',
      'onboarding_ready_hint',
      'onboarding_skip',
      'onboarding_back',
      'onboarding_next',
      'onboarding_finish',
      'cfg_welcome_guide',
      'cfg_welcome_guide_desc',
      'cfg_welcome_guide_btn'
    ];
    for (const code of CODES) {
      assert.ok(ui[code], `locale ${code} should exist in ui.json`);
      for (const key of keys) {
        assert.equal(typeof ui[code][key], 'string', `${code}.${key} should be a string`);
        assert.ok(ui[code][key].trim().length > 0, `${code}.${key} should not be empty`);
      }
    }
  });

  it('defers automatic tray-pin reminder until onboarding closes', () => {
    assert.match(appJs, /if \(isOnboardingActive\(\) \|\| shouldAutoOpenOnboarding\(\)\) return;/);
    assert.match(appJs, /appSettings\.onboardingDone = true;/);
    assert.match(appJs, /if \(shouldAutoOpenOnboarding\(\)\) \{\s*\n\s*openOnboarding\(\{ replay: false \}\);\s*\n\s*\}/);
  });
});
