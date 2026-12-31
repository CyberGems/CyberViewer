'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const html = read('CyberViewer.html');
const ui = read('js/audio-equalizer.js');
const engine = read('js/audio-engine.js');
const styles = read('css/video.css');
const player = read('js/video-player.js');
const app = read('js/app.js');
const i18n = JSON.parse(read('i18n/ui.json'));
const bundled = read('i18n/ui.js');

describe('audio equalizer interface', () => {
  it('loads the shared engine and equalizer before the visualizer', () => {
    assert.ok(html.indexOf('js/audio-engine.js') < html.indexOf('js/audio-equalizer.js'));
    assert.ok(html.indexOf('js/audio-visual-math.js') < html.indexOf('js/audio-equalizer.js'));
    assert.ok(html.indexOf('js/audio-equalizer.js') < html.indexOf('js/audio-visualizer.js'));
    assert.match(html, /id="audio-equalizer-toggle"[^>]*aria-controls="audio-equalizer-panel"/);
    assert.match(html, /id="audio-equalizer-panel"[^>]*role="dialog"/);
    assert.match(ui, /window\.CVAudioEngine\.bands\.forEach/);
    assert.match(ui, /input\.min = '-12'; input\.max = '12'; input\.step = '1'/);
  });

  it('ships every equalizer string in English, Spanish and the bundle', () => {
    const keys = [
      'audio_equalizer', 'audio_equalizer_hint', 'audio_equalizer_on', 'audio_equalizer_off',
      'audio_equalizer_preset', 'audio_equalizer_custom', 'audio_equalizer_flat',
      'audio_equalizer_bass_boost', 'audio_equalizer_vocal', 'audio_equalizer_electronic',
      'audio_equalizer_acoustic', 'audio_equalizer_night', 'audio_equalizer_preamp',
      'audio_equalizer_reset', 'audio_equalizer_close', 'audio_equalizer_band', 'audio_equalizer_scope',
      'audio_equalizer_save_preset', 'audio_equalizer_rename_preset', 'audio_equalizer_delete_preset',
      'audio_equalizer_preset_name', 'audio_equalizer_new_preset', 'audio_equalizer_name_required',
      'audio_equalizer_name_exists', 'audio_equalizer_preset_limit', 'audio_equalizer_delete_confirm',
      'audio_equalizer_spectrum_layers', 'audio_equalizer_spectrum_pre', 'audio_equalizer_spectrum_post'
    ];
    for (const key of keys) {
      assert.ok(i18n.en[key], `English missing ${key}`);
      assert.ok(i18n.es[key], `Spanish missing ${key}`);
      assert.ok(bundled.includes(`"${key}":`), `Bundle missing ${key}`);
    }
  });

  it('uses theme tokens and keeps the panel clear of transport auto-hide', () => {
    for (const token of ['--cyber-menu-text', '--cyber-muted', '--cyber-accent-ink', '--cyber-accent-rgb', '--cyber-panel']) {
      assert.ok(styles.includes(token), `Missing theme token ${token}`);
    }
    assert.match(styles, /#audio-equalizer-panel:not\(\[hidden\]\)/);
    assert.match(styles, /html\[data-theme='light'\] #audio-equalizer-power/);
    assert.match(styles, /#audio-equalizer-toggle:disabled:hover \{ background: transparent; color: inherit; \}/);
    assert.match(styles, /\.video-sound\.audio-unavailable #video-mute svg \{ opacity: \.38; \}/);
    assert.match(app, /'video-next', 'video-loop', 'video-auto-advance', 'audio-equalizer-toggle'/);
    assert.match(player, /window\.CVAudioEqualizer\.isOpen\(\)/);
    assert.match(player, /#audio-equalizer-toggle, #audio-equalizer-panel/);
    assert.match(player, /window\.CVAudioEqualizer\.setOpen\(false\)/);
  });

  it('offers saved custom presets with rename and delete controls', () => {
    assert.match(html, /id="audio-equalizer-save-preset"/);
    assert.match(html, /id="audio-equalizer-rename-preset"[^>]*disabled/);
    assert.match(html, /id="audio-equalizer-delete-preset"[^>]*disabled/);
    assert.match(html, /id="audio-equalizer-preset-name"[^>]*maxlength="48"/);
    assert.match(html, /id="audio-equalizer-preset-editor"[^>]*hidden/);
    assert.match(ui, /option\.dataset\.customPreset = 'true'/);
    assert.match(ui, /window\.CVAudioEngine\.saveCustomPreset\(name\)/);
    assert.match(ui, /window\.CVAudioEngine\.renameCustomPreset\(editing\.id, name\)/);
    assert.match(ui, /window\.CVAudioEngine\.deleteCustomPreset\(editing\.id\)/);
    assert.match(ui, /mode !== 'rename' \|\| item\.id !== editing\.id/);
    assert.match(ui, /presetLabel\(settings\)/);
    assert.match(ui, /window\.ttBind\(renamePreset\)/);
  });

  it('draws pre-EQ and post-EQ live spectra behind the curve only while open and playing', () => {
    assert.match(html, /id="audio-equalizer-spectrum"[^>]*fill="url\(#audio-equalizer-spectrum-fill\)"/);
    assert.match(html, /<linearGradient id="audio-equalizer-spectrum-fill"[\s\S]*?--cyber-accent[\s\S]*?--cyber-accent2/);
    assert.ok(html.indexOf('id="audio-equalizer-spectrum-pre"') < html.indexOf('id="audio-equalizer-spectrum"'),
      'the pre-EQ spectrum group sits behind the post-EQ spectrum');
    assert.ok(html.indexOf('id="audio-equalizer-spectrum"') < html.indexOf('id="audio-equalizer-area"'),
      'the spectrum groups sit behind the curve area');
    assert.match(styles, /\.audio-equalizer-spectrum,\s*\.audio-equalizer-spectrum-pre \{ pointer-events: none; \}/);
    assert.match(styles, /\.audio-equalizer-spectrum\.is-hidden,\s*\.audio-equalizer-spectrum-pre\.is-hidden \{ display: none; \}/);
    assert.match(styles, /\.audio-equalizer-spectrum-pre rect \{ fill: rgba\(var\(--cyber-tint-rgb\), 0\.14\); \}/);
    assert.match(styles, /#audio-equalizer-panel\[data-enabled="false"\] \.audio-equalizer-spectrum,\s*#audio-equalizer-panel\[data-enabled="false"\] \.audio-equalizer-spectrum-pre \{ opacity: \.55; \}/);
    assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s*\.audio-equalizer-spectrum,\s*\.audio-equalizer-spectrum-pre \{ display: none; \}\s*\.audio-equalizer-spectrum-layers \{ display: none; \}/);
    assert.match(styles, /#audio-equalizer-panel \.audio-equalizer-layer\[aria-pressed="false"\] \{ opacity: \.62; \}/);
    assert.match(styles, /\.audio-equalizer-layer-swatch-post \{\s*background: linear-gradient\(to top, var\(--cyber-accent\), var\(--cyber-accent2\)\);/);
    assert.match(html, /class="audio-equalizer-spectrum-layers" role="group" aria-label="Capas del espectro" data-i18n-aria="audio_equalizer_spectrum_layers"/);
    assert.match(html, /class="audio-equalizer-layer" data-spectrum-layer="pre" aria-pressed="true"/);
    assert.match(html, /class="audio-equalizer-layer" data-spectrum-layer="post" aria-pressed="true"/);
    assert.match(html, /data-i18n="audio_equalizer_spectrum_pre">Pre-EQ</);
    assert.match(html, /data-i18n="audio_equalizer_spectrum_post">Post-EQ</);
    assert.match(ui, /const spectrumLayers = \{ pre: true, post: true \};/);
    assert.match(ui, /const spectrumLayerButtons = \[\.\.\.panel\.querySelectorAll\('\[data-spectrum-layer\]'\)\];/);
    assert.match(ui, /button\.setAttribute\('aria-pressed', String\(spectrumLayers\[layer\] === true\)\);/);
    assert.match(ui, /spectrumPreHost\?\.classList\.toggle\('is-hidden', !spectrumLayers\.pre\);/);
    assert.match(ui, /spectrumHost\?\.classList\.toggle\('is-hidden', !spectrumLayers\.post\);/);
    assert.match(ui, /if \(!spectrumLayers\.pre\) spectrumPreLevels\.fill\(0\);/);
    assert.match(ui, /if \(!spectrumLayers\.post\) spectrumLevels\.fill\(0\);/);
    assert.match(ui, /if \(spectrumLayers\.post\) spectrumAnalyser\.getByteFrequencyData\(spectrumFrequencies\);/);
    assert.match(ui, /if \(spectrumLayers\.pre\) spectrumPreAnalyser\.getByteFrequencyData\(spectrumPreFrequencies\);/);
    assert.match(ui, /if \(spectrumLayers\.post\) updateSpectrumLevels\(spectrumLevels, spectrumFrequencies, rise, fall\);/);
    assert.match(ui, /if \(spectrumLayers\.pre\) updateSpectrumLevels\(spectrumPreLevels, spectrumPreFrequencies, rise, fall\);/);
    assert.match(ui, /if \(!spectrumLayers\.pre && !spectrumLayers\.post\) return false;/);
    assert.match(ui, /spectrumLayers\[layer\] = !spectrumLayers\[layer\];\s*applySpectrumLayers\(\);/);
    assert.match(engine, /preamp\.connect\(preAnalyser\);\s*let previous = preAnalyser;/);
    assert.match(engine, /getPreAnalyser: \(\) => preAnalyser/);
    assert.match(ui, /getElementById\('audio-equalizer-spectrum'\)/);
    assert.match(ui, /getElementById\('audio-equalizer-spectrum-pre'\)/);
    assert.match(ui, /preBar\.setAttribute\('x', String\(50 \+ index \* 100 - 42\)\)/);
    assert.match(ui, /bar\.setAttribute\('x', String\(50 \+ index \* 100 - 32\)\)/);
    assert.match(ui, /const preAnalyser = window\.CVAudioEngine\.getPreAnalyser\?\.\(\) \|\| analyser;/);
    assert.match(ui, /window\.CVAudioVisualMath\.centerBandRanges\(\s*window\.CVAudioEngine\.bands, analyser\.context\.sampleRate, analyser\.fftSize\)/);
    assert.match(ui, /spectrumAnalyser\.getByteFrequencyData\(spectrumFrequencies\);/);
    assert.match(ui, /spectrumPreAnalyser\.getByteFrequencyData\(spectrumPreFrequencies\);/);
    assert.match(ui, /updateSpectrumLevels\(spectrumLevels, spectrumFrequencies, rise, fall\);/);
    assert.match(ui, /updateSpectrumLevels\(spectrumPreLevels, spectrumPreFrequencies, rise, fall\);/);
    assert.match(ui, /if \(!opened \|\| reducedMotion\.matches \|\| document\.hidden/);
    assert.match(ui, /if \(!spectrumActive\(\)\)/);
    assert.match(ui, /!media\.paused && !media\.ended/);
    assert.match(ui, /now - spectrumLast >= 1000 \/ 30/);
    assert.match(ui, /requestAnimationFrame\(tickSpectrum\)/);
    assert.match(ui, /cancelAnimationFrame\(spectrumFrame\)/);
    assert.match(ui, /window\.CVAudioEngine\.prepare\(\)\.then\(\(\) => \{ if \(opened\) syncSpectrum\(\); \}\)/);
    assert.match(ui, /\['play', 'playing', 'pause', 'ended', 'emptied'\]\.forEach/);
    assert.match(ui, /reducedMotion\.addEventListener\('change', syncSpectrum\)/);
  });

  it('ships the spectrum layer labels with real translations in every shipped locale', () => {
    for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      const catalog = JSON.parse(read(`i18n/locales/${code}.json`));
      for (const key of ['audio_equalizer_spectrum_layers', 'audio_equalizer_spectrum_pre', 'audio_equalizer_spectrum_post']) {
        assert.ok(typeof catalog.ui[key] === 'string' && catalog.ui[key].trim(), `${code} missing ${key}`);
      }
    }
  });

  it('persists defaults, live changes and factory resets through app settings', () => {
    assert.equal((app.match(/audioEqualizer: window\.CVAudioEngine\.defaults\(\)/g) || []).length, 2);
    assert.match(app, /window\.CVAudioEqualizer\.initialize\(\)/);
    assert.match(app, /window\.CVAudioEqualizer\.localize\(\)/);
    assert.match(app, /window\.CVAudioEqualizer\.applySettings\(s\.audioEqualizer\)/);
    assert.match(ui, /state\.settings\.app\.audioEqualizer = \{\s*\.\.\.window\.CVAudioEngine\.snapshot\(\),\s*spectrumLayers: \{ pre: spectrumLayers\.pre, post: spectrumLayers\.post \}\s*\};/);
    assert.match(ui, /spectrumLayers\.pre = layers\?\.pre !== false;/);
    assert.match(ui, /spectrumLayers\.post = layers\?\.post !== false;/);
    assert.match(ui, /state\.settings\.app\.audioEqualizer\.spectrumLayers = \{ pre: spectrumLayers\.pre, post: spectrumLayers\.post \};/);
    assert.match(ui, /spectrumLayers\[layer\] = !spectrumLayers\[layer\];\s*applySpectrumLayers\(\);\s*syncSpectrumLayersSetting\(\);\s*scheduleSave\(\);/);
    assert.match(ui, /window\.electronAPI\?\.saveSettings\(state\.settings\.app\)/);
  });
});
