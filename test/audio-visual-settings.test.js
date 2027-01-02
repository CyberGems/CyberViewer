'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const VisualSettings = require('../js/audio-visual-settings.js');
const languages = require('../i18n/languages.js');

const root = path.join(__dirname, '..');

describe('visualization settings schema', () => {
  it('lists every visual style in picker order plus off', () => {
    assert.deepEqual(VisualSettings.styles, [
      'spectrum', 'spectrogram', 'waveform', 'envelope', 'meter', 'radial',
      'particles', 'aurora', 'tunnel', 'terrain', 'helix', 'spiral', 'grid', 'prism', 'off'
    ]);
    assert.deepEqual(VisualSettings.controlsFor('off'), []);
  });

  it('returns independent defaults for every style', () => {
    const a = VisualSettings.defaults();
    const b = VisualSettings.defaults();
    assert.equal(a.style, 'spectrum');
    assert.deepEqual(Object.keys(a.settings), [
      'spectrum', 'spectrogram', 'waveform', 'envelope', 'meter', 'radial',
      'particles', 'aurora', 'tunnel', 'terrain', 'helix', 'spiral', 'grid', 'prism'
    ]);
    assert.deepEqual(a, b);
    a.settings.spectrum.peaks = 'hide';
    assert.equal(b.settings.spectrum.peaks, 'show');
  });

  it('defines the control and valid values for each style', () => {
    const expected = {
      spectrum: ['peaks', 'show', ['show', 'hide']],
      spectrogram: ['speed', 'normal', ['slow', 'normal', 'fast']],
      waveform: ['gain', 'normal', ['low', 'normal', 'high']],
      envelope: ['height', 'normal', ['compact', 'normal', 'tall']],
      meter: ['hold', 'normal', ['short', 'normal', 'long']],
      radial: ['orbits', 'show', ['show', 'hide']],
      particles: ['links', 'show', ['show', 'hide']],
      aurora: ['layers', '3', ['1', '2', '3']],
      tunnel: ['speed', 'normal', ['slow', 'normal', 'fast']],
      terrain: ['rows', '7', ['3', '5', '7']],
      helix: ['amplitude', 'normal', ['low', 'normal', 'high']],
      spiral: ['style', 'trio', ['calm', 'duo', 'trio', 'quad']],
      grid: ['resolution', 'normal', ['coarse', 'normal', 'fine']],
      prism: ['spread', 'normal', ['narrow', 'normal', 'wide']]
    };
    for (const style of VisualSettings.styles) {
      const controls = VisualSettings.controlsFor(style);
      if (style === 'off') {
        assert.equal(controls.length, 0);
        continue;
      }
      assert.equal(controls.length, 1, style);
      const [key, fallback, values] = expected[style];
      assert.equal(controls[0].key, key);
      assert.equal(controls[0].fallback, fallback);
      assert.deepEqual(controls[0].values, values);
      assert.ok(controls[0].label, `${style} label key`);
      for (const value of values) assert.ok(controls[0].labels[value], `${style}.${key}.${value} label`);
      assert.deepEqual(VisualSettings.defaults().settings[style], { [key]: fallback });
    }
  });

  it('normalizes valid settings and falls back per style and control', () => {
    const input = {
      style: 'spiral',
      settings: {
        spectrum: { peaks: 'hide' },
        spectrogram: { speed: 'fast' },
        waveform: { gain: 'high' },
        envelope: { height: 'tall' },
        meter: { hold: 'long' },
        radial: { orbits: 'hide' },
        particles: { links: 'hide' },
        aurora: { layers: 2 },
        tunnel: { speed: 'slow' },
        terrain: { rows: 5 },
        helix: { amplitude: 'low' },
        spiral: { style: 'quad', extra: true },
        grid: { resolution: 'fine' },
        prism: { spread: 'wide' },
        ignored: { value: 'x' }
      }
    };
    const normalized = VisualSettings.normalize(input);
    assert.equal(normalized.style, 'spiral');
    assert.equal(normalized.settings.spectrum.peaks, 'hide');
    assert.equal(normalized.settings.aurora.layers, '2');
    assert.equal(normalized.settings.terrain.rows, '5');
    assert.equal(normalized.settings.spiral.style, 'quad');
    assert.equal(normalized.settings.ignored, undefined);
    assert.equal(normalized.settings.spiral.extra, undefined);

    assert.deepEqual(VisualSettings.normalize(undefined), VisualSettings.defaults());
    assert.deepEqual(VisualSettings.normalize(null), VisualSettings.defaults());
    assert.deepEqual(VisualSettings.normalize([]), VisualSettings.defaults());
    assert.deepEqual(VisualSettings.normalize({ style: 'nope', settings: [] }), VisualSettings.defaults());
    const bad = VisualSettings.normalize({
      style: 'spiral',
      settings: {
        spectrum: { peaks: 'yes' },
        spectrogram: { speed: 123 },
        waveform: ['bad'],
        spiral: { style: 'many' }
      }
    });
    assert.equal(bad.style, 'spiral');
    assert.equal(bad.settings.spectrum.peaks, 'show');
    assert.equal(bad.settings.spectrogram.speed, 'normal');
    assert.equal(bad.settings.waveform.gain, 'normal');
    assert.equal(bad.settings.spiral.style, 'trio');
  });

  it('defines complete built-in profiles and derives the active profile', () => {
    assert.deepEqual(VisualSettings.profiles.map(profile => profile.id), ['balanced', 'sober', 'energetic']);
    const byId = Object.fromEntries(VisualSettings.profiles.map(profile => [profile.id, profile]));
    assert.equal(byId.balanced.style, 'spectrum');
    assert.equal(byId.sober.style, 'waveform');
    assert.equal(byId.energetic.style, 'prism');
    assert.equal(byId.sober.settings.waveform.gain, 'low');
    assert.equal(byId.sober.settings.spiral.style, 'calm');
    assert.equal(byId.energetic.settings.waveform.gain, 'high');
    assert.equal(byId.energetic.settings.spiral.style, 'quad');
    assert.equal(byId.energetic.settings.grid.resolution, 'fine');
    assert.deepEqual(byId.balanced.settings, VisualSettings.defaults().settings);
    for (const profile of VisualSettings.profiles) {
      assert.ok(profile.label);
      assert.ok(VisualSettings.styles.includes(profile.style));
      assert.notEqual(profile.style, 'off');
      assert.deepEqual(Object.keys(profile.settings), Object.keys(VisualSettings.defaults().settings));
      for (const style of Object.keys(profile.settings)) {
        assert.deepEqual(Object.keys(profile.settings[style]),
          VisualSettings.controlsFor(style).map(control => control.key));
      }
      const normalized = VisualSettings.normalize({ style: profile.style, settings: profile.settings });
      assert.deepEqual(normalized, { style: profile.style, settings: profile.settings });
      assert.equal(VisualSettings.profileFor(normalized), profile.id);
    }
    assert.equal(VisualSettings.profileFor(VisualSettings.defaults()), 'balanced');
    const edited = VisualSettings.defaults();
    edited.settings.spectrum.peaks = 'hide';
    assert.equal(VisualSettings.profileFor(edited), 'custom');
    assert.equal(VisualSettings.profileFor({ style: 'waveform', settings: {} }), 'custom');
  });

  it('has real translations for every control label and option in six locales', () => {
    const required = new Set();
    for (const style of VisualSettings.styles) {
      for (const control of VisualSettings.controlsFor(style)) {
        required.add(control.label);
        for (const value of control.values) required.add(control.labels[value]);
      }
    }
    for (const profile of VisualSettings.profiles) required.add(profile.label);
    required.add('audio_visual_profile');
    required.add('audio_visual_profile_custom');
    required.add('audio_visual_reset_all');
    required.add('audio_visual_prev');
    required.add('audio_visual_next');
    required.add('audio_visual_panel');
    required.add('audio_visual_panel_hint');
    required.add('audio_visual_panel_scope');
    required.add('audio_visual_style');
    required.add('audio_visual_reset');
    required.add('audio_visual_close');
    required.add('audio_visual_none');
    assert.equal(languages.CODES.length, 6);
    for (const code of languages.CODES) {
      const catalog = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'locales', `${code}.json`), 'utf8'));
      for (const key of required) {
        assert.equal(typeof catalog.ui[key], 'string', `${code} missing ${key}`);
        assert.ok(catalog.ui[key].trim().length > 0, `${code} empty ${key}`);
        assert.ok(!catalog.ui[key].includes('{'), `${code} unexpected placeholder in ${key}`);
      }
    }
  });
});
