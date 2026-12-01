'use strict';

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
      customPresets: []
    });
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
        customPresets: [{ id: 'custom_roundtrip', name: 'Round trip', preamp: 4, gains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }]
      },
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
