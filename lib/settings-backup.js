'use strict';

const { pickAutoBackupSettings } = require('./auto-backup');
const languages = require('../i18n/languages');
const FolderSort = require('../js/folder-sort.js');
const VisualSettings = require('../js/audio-visual-settings.js');

/** True when an imported backup carries a language this build can render. */
function isValidLanguage(value) {
  return typeof value === 'string' && languages.isValidSetting(value);
}

const FORMAT = 'cyberviewer-settings';
const FORMAT_VERSION = 1;
const MAX_FAVORITES = 2000;
const MAX_PATH_LEN = 4096;

const SLIDESHOW_INTERVALS = [2000, 3000, 5000, 10000];
const ALPHA_BG = new Set(['auto', 'checker-dark', 'checker-light', 'solid']);
const DBL_CLICK = new Set(['fullscreen', 'toggle-zoom', 'fit', 'original', 'none']);
const NAV_ZOOM = new Set(['reset', 'keep']);
const DROP_CENTER_ACTION = new Set(['new-tab', 'replace']);
const APPEARANCE_THEMES = new Set(['cyberviewer', 'gray', 'light']);
const SUBTITLE_SIZES = new Set(['small', 'medium', 'large', 'xlarge']);
const SUBTITLE_COLORS = new Set(['white', 'yellow', 'cyan']);
const EQ_PRESETS = new Set(['flat', 'bass_boost', 'vocal', 'electronic', 'acoustic', 'night', 'custom']);
const EQ_CUSTOM_ID = /^custom_[a-z0-9_-]{1,64}$/;
const MAX_EQ_CUSTOM_PRESETS = 50;

const BOOLEAN_KEYS = [
  'sidebarOpen',
  'sidebarStatePerTab',
  'statusbarVisible',
  'closeToTray',
  'closeChoiceMade',
  'closeImageOnTray',
  'trayRecentImages',
  'showSuiteRecommendations',
  'autoStart',
  'startMinimized',
  'contextMenuEnabled',
  'restoreSession',
  'animateGifs',
  'autoSaveRotation',
  'compactSidebarCards',
  'showWelcomeRecents',
  'videoAutoplay',
  'mediaAutoAdvance',
  'videoLoop',
  'videoMuted',
  'mediaSiblingsNewTab',
  'keepMediaPausedOnTabReturn',
  'showTabMediaIcons',
  'tabsOpenNextToCurrent',
  'reuseOpenPath',
  'tabsCancelPendingEdits',
  'showFileName',
  'bannerAutoHide',
  'navAutoHide',
  'showTopHints',
  'showShortcutGuide',
  'disableTooltips',
  'imageOutline',
  'slideshowLoop',
  'slideshowEnterFullscreen',
  'checkUpdatesOnStartup',
  'toolbarOpen',
  'onboardingDone',
  'hasSeenTrayPinTip',
  'alphaBgMigrated'
];

function asBool(value) {
  return typeof value === 'boolean' ? value : undefined;
}

function eqGain(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(-12, Math.min(12, Math.round(number))) : 0;
}

function pickCustomEqualizerPresets(value) {
  if (!Array.isArray(value)) return [];
  const ids = new Set();
  const names = new Set();
  const out = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (typeof item.id !== 'string' || !EQ_CUSTOM_ID.test(item.id) || ids.has(item.id)) continue;
    const name = typeof item.name === 'string'
      ? item.name.trim().replace(/\s+/g, ' ').slice(0, 48)
      : '';
    const nameKey = name.toLocaleLowerCase();
    if (!name || names.has(nameKey)) continue;
    ids.add(item.id);
    names.add(nameKey);
    out.push({
      id: item.id,
      name,
      preamp: eqGain(item.preamp),
      gains: Array.from({ length: 10 }, (_, index) => eqGain(Array.isArray(item.gains) ? item.gains[index] : 0))
    });
    if (out.length >= MAX_EQ_CUSTOM_PRESETS) break;
  }
  return out;
}

function pickAudioEqualizer(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const customPresets = pickCustomEqualizerPresets(value.customPresets);
  const selected = customPresets.find(item => item.id === value.preset);
  const layers = value.spectrumLayers && typeof value.spectrumLayers === 'object' &&
    !Array.isArray(value.spectrumLayers) ? value.spectrumLayers : null;
  return {
    enabled: value.enabled === true,
    preset: EQ_PRESETS.has(value.preset) ? value.preset : selected ? selected.id : 'flat',
    preamp: eqGain(value.preamp ?? selected?.preamp),
    gains: Array.from({ length: 10 }, (_, index) =>
      eqGain(Array.isArray(value.gains) ? value.gains[index] : selected?.gains[index])),
    customPresets,
    spectrumLayers: {
      pre: layers?.pre !== false,
      post: layers?.post !== false
    }
  };
}

function pickAudioVisualizer(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return VisualSettings.normalize(value);
}

/** Keep only the update-notification markers the app reads. */
function pickUpdateNotify(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out = {};
  for (const key of ['lastNotifiedAvailable', 'lastNotifiedDownloaded', 'skippedVersion']) {
    const item = value[key];
    if (item === null) {
      out[key] = null;
    } else if (typeof item === 'string') {
      const version = item.trim().slice(0, 64);
      if (version) out[key] = version;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function pickSettings(src) {
  const out = {};
  if (!src || typeof src !== 'object' || Array.isArray(src)) return out;

  for (const key of BOOLEAN_KEYS) {
    const v = asBool(src[key]);
    if (v !== undefined) out[key] = v;
  }

  // Accept any value the language registry knows: a shipped code, 'auto', or a
  // regional tag from an older build. Unknown values are dropped so an imported
  // backup cannot leave the UI on a language it cannot render.
  if (isValidLanguage(src.language)) out.language = src.language;

  if (APPEARANCE_THEMES.has(src.appearanceTheme)) out.appearanceTheme = src.appearanceTheme;
  if (SUBTITLE_SIZES.has(src.subtitleTextSize)) out.subtitleTextSize = src.subtitleTextSize;
  if (SUBTITLE_COLORS.has(src.subtitleTextColor)) out.subtitleTextColor = src.subtitleTextColor;
  const subtitleOpacity = src.subtitleBackgroundOpacity;
  if (typeof subtitleOpacity === 'number' && Number.isFinite(subtitleOpacity)) {
    out.subtitleBackgroundOpacity = Math.max(0, Math.min(100, Math.round(subtitleOpacity)));
  }
  for (const key of ['thumbnailCacheLimitMiB', 'waveformCacheLimitMiB']) {
    if (Number.isInteger(src[key]) && src[key] >= 1 && src[key] <= 4096) out[key] = src[key];
  }

  if (typeof src.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(src.accentColor)) {
    out.accentColor = src.accentColor.toLowerCase();
  }

  if (src.preferredDisplayId != null && src.preferredDisplayId !== '') {
    const id = String(src.preferredDisplayId).slice(0, 64);
    if (id) out.preferredDisplayId = id;
  }

  if (typeof src.toggleHotkey === 'string') {
    const hk = src.toggleHotkey.trim().slice(0, 80);
    if (hk === 'disabled' || /^[A-Za-z0-9+ ]+$/.test(hk)) out.toggleHotkey = hk;
  }

  const delay = Number(src.hudAutoHideDelay);
  if (Number.isFinite(delay)) {
    const n = Math.round(delay);
    if (n >= 500 && n <= 15000) out.hudAutoHideDelay = n;
  }

  const opacityValue = src.modalOverlayOpacity;
  const overlayOpacity = Number(opacityValue);
  if ((typeof opacityValue === 'number' || typeof opacityValue === 'string') &&
      (typeof opacityValue !== 'string' || opacityValue.trim() !== '') && Number.isFinite(overlayOpacity)) {
    const n = Math.round(overlayOpacity);
    if (n >= 40 && n <= 95) out.modalOverlayOpacity = n;
  }

  const interval = Number(src.slideshowIntervalMs);
  if (SLIDESHOW_INTERVALS.includes(interval)) out.slideshowIntervalMs = interval;

  if (ALPHA_BG.has(src.alphaBackground)) out.alphaBackground = src.alphaBackground;
  if (DBL_CLICK.has(src.dblClickAction)) out.dblClickAction = src.dblClickAction;
  if (NAV_ZOOM.has(src.navZoomMode)) out.navZoomMode = src.navZoomMode;
  if (DROP_CENTER_ACTION.has(src.centerDropAction)) out.centerDropAction = src.centerDropAction;
  if (FolderSort.KEYS.includes(src.folderSortBy)) out.folderSortBy = src.folderSortBy;
  if (FolderSort.DIRS.includes(src.folderSortDir)) out.folderSortDir = src.folderSortDir;

  const equalizer = pickAudioEqualizer(src.audioEqualizer);
  if (equalizer) out.audioEqualizer = equalizer;
  const visualizer = pickAudioVisualizer(src.audioVisualizer);
  if (visualizer) out.audioVisualizer = visualizer;

  if (typeof src.videoVolume === 'number' && Number.isFinite(src.videoVolume) &&
      src.videoVolume >= 0 && src.videoVolume <= 1) {
    out.videoVolume = src.videoVolume;
  }

  const updateNotify = pickUpdateNotify(src.updateNotify);
  if (updateNotify) out.updateNotify = updateNotify;

  if (src.autoBackup !== undefined) {
    out.autoBackup = pickAutoBackupSettings(src.autoBackup);
  }

  return out;
}

function sanitizeFavorites(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const p = item.trim();
    if (!p || p.length > MAX_PATH_LEN || p.includes('\0')) continue;
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= MAX_FAVORITES) break;
  }
  return out;
}

function buildBackup(appSettings, opts) {
  const app = appSettings && typeof appSettings === 'object' ? appSettings : {};
  const settings = pickSettings(app);
  const favorites = sanitizeFavorites(app.favorites);
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    appVersion: (opts && opts.appVersion) || '',
    exportedAt: (opts && opts.exportedAt) || new Date().toISOString(),
    settings,
    favorites
  };
}

function parseBackup(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (_) {
      return { ok: false, error: 'INVALID_JSON' };
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'INVALID_SHAPE' };
  }

  if (data.format === FORMAT) {
    const ver = Number(data.version);
    // Newer format versions may change field semantics, so only accept the
    // versions this build knows how to read.
    if (!Number.isInteger(ver) || ver < 1 || ver > FORMAT_VERSION) {
      return { ok: false, error: 'UNSUPPORTED_VERSION' };
    }
    const settingsSrc = (data.settings && typeof data.settings === 'object')
      ? data.settings
      : (data.app && typeof data.app === 'object' ? data.app : {});
    const settings = pickSettings(settingsSrc);
    const favorites = sanitizeFavorites(
      data.favorites || (settingsSrc && settingsSrc.favorites) || []
    );
    if (!Object.keys(settings).length && !favorites.length) {
      return { ok: false, error: 'EMPTY_BACKUP' };
    }
    return { ok: true, settings, favorites };
  }

  const app = (data.app && typeof data.app === 'object') ? data.app : data;
  const settings = pickSettings(app);
  const favorites = sanitizeFavorites(app.favorites);
  if (!Object.keys(settings).length && !favorites.length) {
    return { ok: false, error: 'EMPTY_BACKUP' };
  }
  return { ok: true, settings, favorites };
}

function applyBackup(currentApp, parsed) {
  const current = currentApp && typeof currentApp === 'object' ? currentApp : {};
  const patch = parsed && parsed.ok ? parsed : parseBackup(parsed);
  if (!patch || !patch.ok) return { ok: false, error: (patch && patch.error) || 'INVALID_SHAPE' };
  return {
    ok: true,
    app: {
      ...current,
      ...patch.settings,
      favorites: patch.favorites
    }
  };
}

module.exports = {
  FORMAT,
  FORMAT_VERSION,
  BOOLEAN_KEYS,
  pickSettings,
  sanitizeFavorites,
  buildBackup,
  parseBackup,
  applyBackup
};
