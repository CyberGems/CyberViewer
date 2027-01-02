'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  FORMAT,
  FORMAT_VERSION,
  pickSettings,
  sanitizeFavorites,
  buildBackup,
  parseBackup,
  applyBackup
} = require('../lib/settings-backup');
const VisualSettings = require('../js/audio-visual-settings');

const appJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');

/** Return the top-level property names of the object literal returned by a function. */
function returnedObjectKeys(source, functionName) {
  const start = source.indexOf(`function ${functionName}()`);
  assert.ok(start >= 0, `${functionName} should exist in js/app.js`);
  const marker = source.indexOf('return {', start);
  assert.ok(marker >= 0, `${functionName} should return an object literal`);
  const open = source.indexOf('{', marker);

  let depth = 0;
  let quote = null;
  let end = -1;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '/' && source[i + 1] === '/') {
      const newline = source.indexOf('\n', i + 2);
      i = newline < 0 ? source.length : newline;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      i = close < 0 ? source.length : close + 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  assert.ok(end > open, `${functionName} object literal should close`);

  const inner = source.slice(open + 1, end);
  const keys = [];
  const pushKey = (chunk) => {
    const match = chunk.trim().match(/^([A-Za-z_$][\w$]*)\s*:/);
    if (match) keys.push(match[1]);
  };
  let partStart = 0;
  depth = 0;
  quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '/' && inner[i + 1] === '/') {
      const newline = inner.indexOf('\n', i + 2);
      i = newline < 0 ? inner.length : newline;
      continue;
    }
    if (ch === '/' && inner[i + 1] === '*') {
      const close = inner.indexOf('*/', i + 2);
      i = close < 0 ? inner.length : close + 1;
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') depth += 1;
    else if (ch === '}' || ch === ']' || ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) {
      pushKey(inner.slice(partStart, i));
      partStart = i + 1;
    }
  }
  pushKey(inner.slice(partStart));
  return keys;
}

// One valid sample per live settings key collected by collectConfigSettings or
// getFactoryAppSettings. If a new key appears there, the parity test fails
// until it is supported by pickSettings and gets a sample here.
const LIVE_SAMPLE_VALUES = {
  sidebarOpen: true,
  sidebarStatePerTab: true,
  statusbarVisible: true,
  closeToTray: true,
  closeChoiceMade: true,
  closeImageOnTray: true,
  trayRecentImages: true,
  showSuiteRecommendations: true,
  autoStart: true,
  startMinimized: true,
  contextMenuEnabled: true,
  restoreSession: true,
  animateGifs: true,
  autoSaveRotation: true,
  compactSidebarCards: true,
  showWelcomeRecents: true,
  videoAutoplay: true,
  mediaAutoAdvance: true,
  videoLoop: true,
  videoMuted: true,
  mediaSiblingsNewTab: true,
  keepMediaPausedOnTabReturn: true,
  showTabMediaIcons: true,
  tabsOpenNextToCurrent: true,
  reuseOpenPath: true,
  tabsCancelPendingEdits: true,
  showFileName: true,
  bannerAutoHide: true,
  navAutoHide: true,
  showShortcutGuide: true,
  disableTooltips: true,
  imageOutline: true,
  subtitleTextSize: 'large',
  subtitleTextColor: 'yellow',
  subtitleBackgroundOpacity: 60,
  slideshowLoop: true,
  slideshowEnterFullscreen: true,
  checkUpdatesOnStartup: true,
  toolbarOpen: true,
  onboardingDone: true,
  alphaBgMigrated: true,
  preferredDisplayId: 'display-2',
  language: 'es',
  accentColor: '#ff2d78',
  appearanceTheme: 'light',
  centerDropAction: 'replace',
  folderSortBy: 'modified',
  folderSortDir: 'desc',
  toggleHotkey: 'Ctrl+Alt+V',
  hudAutoHideDelay: 2500,
  alphaBackground: 'auto',
  modalOverlayOpacity: 72,
  dblClickAction: 'fit',
  navZoomMode: 'keep',
  slideshowIntervalMs: 5000,
  thumbnailCacheLimitMiB: 256,
  waveformCacheLimitMiB: 32,
  videoVolume: 0.35,
  updateNotify: {
    lastNotifiedAvailable: '9.9.9',
    lastNotifiedDownloaded: '9.9.8',
    skippedVersion: '9.9.7'
  },
  autoBackup: {
    enabled: false,
    frequency: 'weekly',
    maxBackups: 3,
    customPath: 'C:\\CyberViewerBackups',
    lastBackupTime: 1700000000000
  },
  audioEqualizer: {
    enabled: true,
    preset: 'vocal',
    preamp: -2,
    gains: [-2, -1, 0, 2, 4, 5, 3, 1, 0, -1],
    customPresets: [],
    spectrumLayers: { pre: true, post: true }
  },
  audioVisualizer: {
    style: 'spiral',
    settings: {
      spectrum: { peaks: 'hide' },
      spectrogram: { speed: 'fast' },
      waveform: { gain: 'high' },
      envelope: { height: 'tall' },
      meter: { hold: 'long' },
      radial: { orbits: 'hide' },
      particles: { links: 'hide' },
      aurora: { layers: '2' },
      tunnel: { speed: 'slow' },
      terrain: { rows: '5' },
      helix: { amplitude: 'low' },
      spiral: { style: 'quad' },
      grid: { resolution: 'fine' },
      prism: { spread: 'wide' }
    }
  }
};

describe('pickSettings', () => {
  it('keeps known booleans and drops junk', () => {
    const out = pickSettings({
      closeToTray: true,
      imageOutline: true,
      videoAutoplay: false,
      keepMediaPausedOnTabReturn: true,
      showTabMediaIcons: false,
      centerDropAction: 'replace',
      language: 'es',
      accentColor: '#FF2D78',
      modalOverlayOpacity: 72,
      extra: 'nope',
      hudAutoHideDelay: 2500
    });
    assert.equal(out.closeToTray, true);
    assert.equal(out.imageOutline, true);
    assert.equal(out.videoAutoplay, false);
    assert.equal(out.keepMediaPausedOnTabReturn, true);
    assert.equal(out.showTabMediaIcons, false);
    assert.equal(out.centerDropAction, 'replace');
    assert.equal(out.language, 'es');
    assert.equal(out.accentColor, '#ff2d78');
    assert.equal(out.modalOverlayOpacity, 72);
    assert.equal(out.hudAutoHideDelay, 2500);
    assert.equal(out.extra, undefined);
  });

  it('sanitizes modal backdrop opacity and rejects invalid values', () => {
    assert.equal(pickSettings({ modalOverlayOpacity: 40 }).modalOverlayOpacity, 40);
    assert.equal(pickSettings({ modalOverlayOpacity: 95 }).modalOverlayOpacity, 95);
    assert.equal(pickSettings({ modalOverlayOpacity: 72.6 }).modalOverlayOpacity, 73);
    assert.equal(pickSettings({ modalOverlayOpacity: '84' }).modalOverlayOpacity, 84);
    for (const value of [undefined, null, '', ' ', 'invalid', NaN, Infinity, 39, 96, true, {}, [], [84]]) {
      assert.equal(pickSettings({ modalOverlayOpacity: value }).modalOverlayOpacity, undefined);
    }
  });

  it('sanitizes and keeps the audio equalizer', () => {
    const out = pickSettings({
      audioEqualizer: {
        enabled: true,
        preset: 'bass_boost',
        preamp: 99,
        gains: [7, '6', -30, NaN, 4, 5, 6, 7, 8, 9, 10],
        extra: 'drop'
      }
    });
    assert.deepEqual(out.audioEqualizer, {
      enabled: true,
      preset: 'bass_boost',
      preamp: 12,
      gains: [7, 6, -12, 0, 4, 5, 6, 7, 8, 9],
      customPresets: [],
      spectrumLayers: { pre: true, post: true }
    });
    assert.deepEqual(pickSettings({
      audioEqualizer: { spectrumLayers: { pre: false, post: 'nope', extra: true } }
    }).audioEqualizer.spectrumLayers, { pre: false, post: true });
    assert.deepEqual(pickSettings({
      audioEqualizer: { spectrumLayers: ['bad'] }
    }).audioEqualizer.spectrumLayers, { pre: true, post: true });
    assert.equal(pickSettings({ audioEqualizer: [] }).audioEqualizer, undefined);
    assert.equal(pickSettings({ audioEqualizer: { preset: 'unknown' } }).audioEqualizer.preset, 'flat');
  });

  it('keeps sanitized custom equalizer presets and their selection', () => {
    const customPresets = [
      { id: 'custom_saved', name: '  Saved   Mix ', preamp: 99, gains: [7, '5', -20], extra: true },
      { id: 'custom_saved', name: 'Duplicate id', preamp: 1, gains: [] },
      { id: 'custom_other', name: 'saved mix', preamp: 1, gains: [] },
      { id: '../bad', name: 'Bad id', preamp: 1, gains: [] },
      { id: 'custom_empty', name: ' ', preamp: 1, gains: [] }
    ];
    const out = pickSettings({
      audioEqualizer: { enabled: true, preset: 'custom_saved', customPresets }
    });
    assert.equal(out.audioEqualizer.preset, 'custom_saved');
    assert.equal(out.audioEqualizer.preamp, 12);
    assert.deepEqual(out.audioEqualizer.gains, [7, 5, -12, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(out.audioEqualizer.customPresets, [{
      id: 'custom_saved',
      name: 'Saved Mix',
      preamp: 12,
      gains: [7, 5, -12, 0, 0, 0, 0, 0, 0, 0]
    }]);
    assert.equal(pickSettings({
      audioEqualizer: { preset: 'custom_missing', customPresets: [] }
    }).audioEqualizer.preset, 'flat');
    assert.equal(pickSettings({
      audioEqualizer: {
        customPresets: Array.from({ length: 55 }, (_, index) => ({
          id: `custom_${index}`, name: `Preset ${index}`, preamp: 0, gains: []
        }))
      }
    }).audioEqualizer.customPresets.length, 50);
  });

  it('sanitizes and keeps the visualization settings', () => {
    const out = pickSettings({
      audioVisualizer: {
        style: 'spiral',
        settings: {
          spectrum: { peaks: 'hide', extra: 'drop' },
          spectrogram: { speed: 'fast' },
          waveform: { gain: 'loud' },
          envelope: { height: 'tall' },
          meter: { hold: 'long' },
          radial: { orbits: 'hide' },
          particles: { links: 'hide' },
          aurora: { layers: 2 },
          tunnel: { speed: 'slow' },
          terrain: { rows: 5 },
          helix: { amplitude: 'low' },
          spiral: { style: 'quad' },
          grid: { resolution: 'fine' },
          prism: { spread: 'wide' }
        }
      }
    });
    assert.deepEqual(out.audioVisualizer, {
      style: 'spiral',
      settings: {
        spectrum: { peaks: 'hide' },
        spectrogram: { speed: 'fast' },
        waveform: { gain: 'normal' },
        envelope: { height: 'tall' },
        meter: { hold: 'long' },
        radial: { orbits: 'hide' },
        particles: { links: 'hide' },
        aurora: { layers: '2' },
        tunnel: { speed: 'slow' },
        terrain: { rows: '5' },
        helix: { amplitude: 'low' },
        spiral: { style: 'quad' },
        grid: { resolution: 'fine' },
        prism: { spread: 'wide' }
      }
    });
    assert.equal(pickSettings({ audioVisualizer: 'bad' }).audioVisualizer, undefined);
    assert.equal(pickSettings({ audioVisualizer: [] }).audioVisualizer, undefined);
    assert.deepEqual(pickSettings({
      audioVisualizer: { style: 'unknown', settings: { spectrum: { peaks: 'maybe' }, spiral: ['bad'] } }
    }).audioVisualizer, {
      style: 'spectrum',
      settings: {
        spectrum: { peaks: 'show' },
        spectrogram: { speed: 'normal' },
        waveform: { gain: 'normal' },
        envelope: { height: 'normal' },
        meter: { hold: 'normal' },
        radial: { orbits: 'show' },
        particles: { links: 'show' },
        aurora: { layers: '3' },
        tunnel: { speed: 'normal' },
        terrain: { rows: '7' },
        helix: { amplitude: 'normal' },
        spiral: { style: 'trio' },
        grid: { resolution: 'normal' },
        prism: { spread: 'normal' }
      }
    });
  });

  it('keeps every built-in visualization profile through backup sanitization', () => {
    for (const profile of VisualSettings.profiles) {
      const picked = pickSettings({
        audioVisualizer: {
          profile: 'ignored-derived-state',
          style: profile.style,
          settings: profile.settings
        }
      }).audioVisualizer;
      assert.equal(picked.profile, undefined);
      assert.equal(VisualSettings.profileFor(picked), profile.id);
      assert.deepEqual(picked, { style: profile.style, settings: profile.settings });
    }
  });

  it('rejects invalid enums and colors', () => {
    const out = pickSettings({
      // 'fr' is a shipped language now, so use a code that will never be one.
      language: 'ja',
      accentColor: 'cyan',
      navZoomMode: 'zoom-forever',
      centerDropAction: 'delete-all',
      slideshowIntervalMs: 1234
    });
    assert.deepEqual(out, {});
  });

  it('keeps live media, tab and onboarding preferences', () => {
    const out = pickSettings({
      mediaAutoAdvance: false,
      showWelcomeRecents: false,
      mediaSiblingsNewTab: true,
      videoLoop: true,
      videoMuted: true,
      tabsOpenNextToCurrent: false,
      reuseOpenPath: true,
      tabsCancelPendingEdits: false,
      autoSaveRotation: true,
      onboardingDone: true,
      hasSeenTrayPinTip: true,
      alphaBgMigrated: true
    });
    assert.deepEqual(out, {
      mediaAutoAdvance: false,
      showWelcomeRecents: false,
      mediaSiblingsNewTab: true,
      videoLoop: true,
      videoMuted: true,
      tabsOpenNextToCurrent: false,
      reuseOpenPath: true,
      tabsCancelPendingEdits: false,
      autoSaveRotation: true,
      onboardingDone: true,
      hasSeenTrayPinTip: true,
      alphaBgMigrated: true
    });
    assert.deepEqual(pickSettings({
      mediaAutoAdvance: 'yes',
      showWelcomeRecents: 0,
      videoLoop: 'true',
      autoSaveRotation: 1,
      onboardingDone: null
    }), {});
  });

  it('accepts the auto alpha background mode', () => {
    for (const value of ['auto', 'checker-dark', 'checker-light', 'solid']) {
      assert.equal(pickSettings({ alphaBackground: value }).alphaBackground, value);
    }
    assert.equal(pickSettings({ alphaBackground: 'checker' }).alphaBackground, undefined);
  });

  it('validates subtitle appearance settings', () => {
    for (const value of ['small', 'medium', 'large', 'xlarge']) {
      assert.equal(pickSettings({ subtitleTextSize: value }).subtitleTextSize, value);
    }
    for (const value of ['white', 'yellow', 'cyan']) {
      assert.equal(pickSettings({ subtitleTextColor: value }).subtitleTextColor, value);
    }
    assert.equal(pickSettings({ subtitleBackgroundOpacity: 0 }).subtitleBackgroundOpacity, 0);
    assert.equal(pickSettings({ subtitleBackgroundOpacity: 65.4 }).subtitleBackgroundOpacity, 65);
    assert.equal(pickSettings({ subtitleBackgroundOpacity: 120 }).subtitleBackgroundOpacity, 100);
    assert.equal(pickSettings({ subtitleBackgroundOpacity: -5 }).subtitleBackgroundOpacity, 0);
    for (const value of [undefined, null, '', '50', NaN, Infinity, true, {}, []]) {
      assert.equal(pickSettings({ subtitleBackgroundOpacity: value }).subtitleBackgroundOpacity, undefined);
    }
    assert.deepEqual(pickSettings({
      subtitleTextSize: 'gigantic',
      subtitleTextColor: 'purple'
    }), {});
  });

  it('validates video volume range and type', () => {
    assert.equal(pickSettings({ videoVolume: 0 }).videoVolume, 0);
    assert.equal(pickSettings({ videoVolume: 0.35 }).videoVolume, 0.35);
    assert.equal(pickSettings({ videoVolume: 1 }).videoVolume, 1);
    for (const value of [undefined, null, '', '0.5', -0.01, 1.01, NaN, Infinity, true, {}, [], [0.5]]) {
      assert.equal(pickSettings({ videoVolume: value }).videoVolume, undefined);
    }
  });

  it('sanitizes update notification markers', () => {
    assert.deepEqual(pickSettings({
      updateNotify: {
        lastNotifiedAvailable: ' 9.9.9 ',
        lastNotifiedDownloaded: null,
        skippedVersion: '9.9.8',
        injected: 'drop'
      }
    }).updateNotify, {
      lastNotifiedAvailable: '9.9.9',
      lastNotifiedDownloaded: null,
      skippedVersion: '9.9.8'
    });
    assert.equal(pickSettings({ updateNotify: [] }).updateNotify, undefined);
    assert.equal(pickSettings({ updateNotify: { injected: true } }).updateNotify, undefined);
  });
});

describe('sanitizeFavorites', () => {
  it('trims, dedupes case-insensitively, and drops empties', () => {
    const out = sanitizeFavorites([
      ' C:\\a.jpg ',
      'c:\\A.jpg',
      '',
      12,
      'D:\\b.png'
    ]);
    assert.deepEqual(out, ['C:\\a.jpg', 'D:\\b.png']);
  });
});

describe('buildBackup / parseBackup', () => {
  it('round-trips settings and favorites', () => {
    const backup = buildBackup({
      closeToTray: true,
      videoAutoplay: false,
      keepMediaPausedOnTabReturn: true,
      showTabMediaIcons: false,
      language: 'en',
      accentColor: '#00d4ff',
      modalOverlayOpacity: 68,
      audioEqualizer: {
        enabled: true, preset: 'vocal', preamp: -2, gains: [-2, -1, 0, 2, 4, 5, 3, 1, 0, -1],
        customPresets: [{ id: 'custom_roundtrip', name: 'Round trip', preamp: 4, gains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }],
        spectrumLayers: { pre: false, post: true }
      },
      audioVisualizer: LIVE_SAMPLE_VALUES.audioVisualizer,
      favorites: ['C:\\pics\\one.png', 'C:\\pics\\two.jpg'],
      recentFiles: ['C:\\ignore-me.png'],
      updateNotify: { lastNotifiedAvailable: '9.9.9' }
    }, { appVersion: '1.11.1', exportedAt: '2026-08-21T00:00:00.000Z' });

    assert.equal(backup.format, FORMAT);
    assert.equal(backup.version, FORMAT_VERSION);
    assert.equal(backup.appVersion, '1.11.1');
    assert.equal(backup.settings.closeToTray, true);
    assert.equal(backup.settings.showTabMediaIcons, false);
    assert.equal(backup.settings.modalOverlayOpacity, 68);
    assert.equal(backup.settings.recentFiles, undefined);
    assert.deepEqual(backup.favorites, ['C:\\pics\\one.png', 'C:\\pics\\two.jpg']);

    const parsed = parseBackup(JSON.stringify(backup));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.settings.closeToTray, true);
    assert.equal(parsed.settings.videoAutoplay, false);
    assert.equal(parsed.settings.keepMediaPausedOnTabReturn, true);
    assert.equal(parsed.settings.modalOverlayOpacity, 68);
    assert.equal(parsed.settings.audioEqualizer.preset, 'vocal');
    assert.deepEqual(parsed.settings.audioEqualizer.gains, [-2, -1, 0, 2, 4, 5, 3, 1, 0, -1]);
    assert.deepEqual(parsed.settings.audioEqualizer.customPresets, [{
      id: 'custom_roundtrip', name: 'Round trip', preamp: 4, gains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    }]);
    assert.deepEqual(parsed.settings.audioEqualizer.spectrumLayers, { pre: false, post: true });
    assert.deepEqual(parsed.settings.audioVisualizer, LIVE_SAMPLE_VALUES.audioVisualizer);
    assert.equal(parsed.favorites.length, 2);
  });

  it('accepts a raw settings.json dump', () => {
    const parsed = parseBackup({
      window: { width: 800 },
      app: {
        language: 'es',
        favorites: ['E:\\fav.gif']
      }
    });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.settings.language, 'es');
    assert.deepEqual(parsed.favorites, ['E:\\fav.gif']);
  });

  it('rejects invalid JSON and empty payloads', () => {
    assert.equal(parseBackup('{').ok, false);
    assert.equal(parseBackup('{').error, 'INVALID_JSON');
    assert.equal(parseBackup([]).ok, false);
    assert.equal(parseBackup({ format: FORMAT, version: 1, settings: {}, favorites: [] }).error, 'EMPTY_BACKUP');
  });

  it('rejects backups from unsupported future format versions', () => {
    const current = {
      format: FORMAT,
      version: FORMAT_VERSION,
      settings: { closeToTray: true },
      favorites: []
    };
    assert.equal(parseBackup(current).ok, true);
    for (const version of [FORMAT_VERSION + 1, 99]) {
      const parsed = parseBackup({ ...current, version });
      assert.equal(parsed.ok, false, `version ${version} should be rejected`);
      assert.equal(parsed.error, 'UNSUPPORTED_VERSION');
    }
  });

  it('round-trips every live key collected by the settings UI and factory defaults', () => {
    const sourceKeys = [...new Set([
      ...returnedObjectKeys(appJs, 'collectConfigSettings'),
      ...returnedObjectKeys(appJs, 'getFactoryAppSettings')
    ])];
    assert.ok(sourceKeys.length >= 45, `expected many live keys, got ${sourceKeys.length}`);
    for (const key of [
      'mediaAutoAdvance', 'showWelcomeRecents', 'mediaSiblingsNewTab', 'videoLoop',
      'videoMuted', 'tabsOpenNextToCurrent', 'tabsCancelPendingEdits', 'autoSaveRotation',
      'videoVolume', 'reuseOpenPath', 'onboardingDone'
    ]) {
      assert.ok(sourceKeys.includes(key), `${key} should still be live in js/app.js`);
    }
    const missingSamples = sourceKeys.filter(key =>
      !Object.prototype.hasOwnProperty.call(LIVE_SAMPLE_VALUES, key));
    assert.deepEqual(missingSamples, [],
      `live keys need pickSettings support and a sample: ${missingSamples.join(', ')}`);

    const input = {};
    for (const key of sourceKeys) input[key] = LIVE_SAMPLE_VALUES[key];

    const backup = buildBackup(input);
    const dropped = sourceKeys.filter(key => !(key in backup.settings));
    assert.deepEqual(dropped, [], `buildBackup dropped live keys: ${dropped.join(', ')}`);

    const parsed = parseBackup(JSON.stringify(backup));
    assert.equal(parsed.ok, true);
    for (const key of sourceKeys) {
      assert.deepEqual(backup.settings[key], LIVE_SAMPLE_VALUES[key], `buildBackup changed ${key}`);
      assert.deepEqual(parsed.settings[key], LIVE_SAMPLE_VALUES[key], `parseBackup lost ${key}`);
    }
    assert.deepEqual(Object.keys(parsed.settings).sort(), sourceKeys.slice().sort());
  });
});

describe('applyBackup', () => {
  it('replaces favorites and merges settings, keeping recents', () => {
    const applied = applyBackup({
      language: 'en',
      closeToTray: false,
      favorites: ['old.png'],
      recentFiles: ['keep.jpg']
    }, parseBackup({
      format: FORMAT,
      version: 1,
      settings: { language: 'es', closeToTray: true, modalOverlayOpacity: 61 },
      favorites: ['new.png']
    }));
    assert.equal(applied.ok, true);
    assert.equal(applied.app.language, 'es');
    assert.equal(applied.app.closeToTray, true);
    assert.equal(applied.app.modalOverlayOpacity, 61);
    assert.deepEqual(applied.app.favorites, ['new.png']);
    assert.deepEqual(applied.app.recentFiles, ['keep.jpg']);
  });
});
