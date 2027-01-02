'use strict';
/* global AbortController, AbortSignal */

const {
  app, BrowserWindow, shell, ipcMain, screen, Tray, Menu,
  protocol, nativeImage, clipboard, dialog, globalShortcut, ClipboardItem, net
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { execFile, spawn } = require('child_process');
// Main-window IPC is the only privileged surface: reject invoke calls from any
// other webContents (tray popup, pin tip, isolated YouTube player, helpers).
// The two pin-tip invokes keep their own sender check inside the handler.
const PIN_TIP_INVOKE_CHANNELS = new Set(['tray-pin-tip:dismiss', 'tray-pin-tip:open-settings']);
const electronHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => electronHandle(channel, (event, ...args) => {
  if (!PIN_TIP_INVOKE_CHANNELS.has(channel) && !isMainRenderer(event)) return null;
  return listener(event, ...args);
});
const { createGitHubStarAction } = require('./lib/github-star');
const starRepository = createGitHubStarAction(() => shell.openExternal('https://github.com/CyberGems/CyberViewer'));
ipcMain.handle('github:star', () => starRepository());
const { formatTrayTooltip } = require('./lib/tray-tooltip');
const { loadTrayMenuDocument } = require('./lib/tray-menu-load');
const {
  TRAY_PIN_TIP_HEIGHT,
  computeTrayPinTipBounds,
  pickTrayPinTipAnchor,
  resolvePinTipHeight,
  shouldRememberDismissal
} = require('./lib/tray-pin-tip');
const { DEFAULT_HOTKEY, resolveToggleHotkey } = require('./lib/hotkey');
const { isPortableDataBuild, portableExecutableFile, portableUserDataPath } = require('./lib/portable-data');
const FolderSort = require('./js/folder-sort.js');

// Dev isolation: automated verification runs must never touch the user's saved
// session/settings. Launching with --cv-dev-session redirects userData into a
// sandbox folder, so pastes, tab changes and settings made during tests stay
// there and vanish when the folder is wiped.
if (process.env.CV_E2E_USER_DATA) {
  const e2eUserData = path.resolve(process.env.CV_E2E_USER_DATA);
  fs.mkdirSync(e2eUserData, { recursive: true });
  app.setPath('userData', e2eUserData);
  app.setName('CyberViewer E2E');
} else if (process.argv.includes('--cv-dev-session')) {
  app.setPath('userData', path.join(app.getPath('userData'), 'dev'));
} else if (isPortableDataBuild()) {
  const portableData = portableUserDataPath();
  try {
    fs.mkdirSync(portableData, { recursive: true });
    fs.accessSync(portableData, fs.constants.W_OK);
    app.setPath('userData', portableData);
  } catch (error) {
    // An unwritable stick must not leave the app without settings/session:
    // keep Electron's default userData instead of pointing at a dead folder.
    console.error('[PORTABLE] Portable data directory unusable; using default userData:', error);
  }
}

const {
  cleanFsPath, toMediaUrl, createPathAllowlist, MEDIA_EXTS, IMAGE_EXTS,
  isExistingMediaFile, isVideoPath, isAudioPath
} = require('./lib/paths');
const { createMediaResponse } = require('./lib/media-protocol');
const { cancelMediaReads } = require('./lib/media-read-pool');
const { clearThumbCache, evictThumbCache, thumbCacheStats } = require('./lib/thumb-cache');
const { AudioWaveformCache } = require('./lib/audio-waveform-cache');
const { analyzeWaveform } = require('./lib/waveform-analysis');
const { readMp3Tags, writeMp3Tags, MAX_COVER_BYTES } = require('./lib/mp3-tags');
const { discoverSubtitleInfo } = require('./lib/subtitles');
const { analyzeTrackGain, analyzeBpm } = require('./lib/mp3-analysis');
let waveformAnalysis = null;
let mp3GainAnalysis = null;
let mp3BpmAnalysis = null;
app.on('before-quit', () => {
  waveformAnalysis?.controller.abort();
  mp3GainAnalysis?.controller.abort();
  mp3BpmAnalysis?.controller.abort();
});
const { clampWindowBounds, MIN_W, MIN_H, nextBoundsAttempt, boundsMatch, provisionalBoundsForMaximize } = require('./lib/window-bounds');
const { initUpdater, setAutoCheckEnabled, isPortableBuild } = require('./lib/updater');
const { buildBackup, parseBackup, pickSettings, sanitizeFavorites } = require('./lib/settings-backup');
const autoBackup = require('./lib/auto-backup');
const { SessionStore } = require('./lib/session-store');
const { YouTubePlayer } = require('./lib/youtube-player');
const { createIpcCountersFromEnv } = require('./lib/test-hooks');
const {
  TRAY_HELP_URLS, formatDiagnosticInfo, taskbarSettingsLaunch
} = require('./lib/tray-help');
const CVMedia = require('./js/media-helpers');
const { parse: parseYouTubeSource } = require('./js/youtube-source');
const { createYouTubeMetadataService } = require('./lib/youtube-metadata');
const youtubeMetadata = createYouTubeMetadataService({ fetchImpl: (url, init) => net.fetch(url, init) });
const {
  recentThumbEntryKey, recentThumbPath, youtubeThumbnailUrl, pruneRecentThumbs
} = require('./lib/recent-thumbs');

// Test-only instrumentation. It stays inert unless CV_TEST_IPC_COUNTERS names
// a file, which only the desktop E2E sets: it lets the test prove that one
// gesture produced exactly one persistence call instead of inferring it from
// the final file contents.
const ipcCounters = createIpcCountersFromEnv();

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cvlocal',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
      bypassCSP: false
    }
  }
]);

const settingsPath = path.join(app.getPath('userData'), 'settings.json');
const sessionStore = new SessionStore(app.getPath('userData'));
const audioWaveformCache = new AudioWaveformCache(path.join(app.getPath('userData'), 'waveform_cache'));
audioWaveformCache.maxEntries = Infinity;

function cacheLimit(settings, key, fallback) {
  const value = settings?.[key];
  return Number.isInteger(value) && value >= 1 && value <= 4096 ? value : fallback;
}

async function applyCacheLimits() {
  const settings = loadSettings().app;
  audioWaveformCache.maxBytes = cacheLimit(settings, 'waveformCacheLimitMiB', 16) * 1024 * 1024;
  await audioWaveformCache.flush();
  try { await audioWaveformCache.evict(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  evictThumbCache(thumbCachePath, { maxFiles: Infinity, maxBytes: cacheLimit(settings, 'thumbnailCacheLimitMiB', 200) * 1024 * 1024 });
}
const menuI18n = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'i18n', 'menu.json'), 'utf8')
);

// ── Window lifecycle diagnostics ─────────────────────────────────────
// Symptom under investigation: when the app auto-starts with Windows
// (login item "--startup"), the window created hidden during early boot
// can present a black frame when it is later shown, until the app is
// relaunched. A BrowserWindow created before DWM/Explorer compositing is
// fully up may never receive a proper first frame. This small timeline
// log (<app logs>/cyberviewer-window.log) pins the exact breakpoint so
// the boot path can be analyzed per machine. Internal only, no UI text.
const WINDOW_DIAG_FILE = 'cyberviewer-window.log';

function diagWindow(event, extra) {
  try {
    const entry = {
      t: new Date().toISOString(),
      pid: process.pid,
      event,
      ...(extra || {})
    };
    const file = path.join(app.getPath('logs'), WINDOW_DIAG_FILE);
    let lines = [];
    try {
      lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    } catch (_) { /* first run */ }
    lines.push(JSON.stringify(entry));
    fs.writeFileSync(file, lines.slice(-120).join('\n') + '\n');
  } catch (_) { /* diagnostics must never break the app */ }
}

function diagGpuStatus() {
  try {
    const s = app.getGPUFeatureStatus();
    return {
      compositing: s['gpu_compositing'],
      rasterization: s['gpu_rasterization'],
      canvas2d: s['2d_canvas'],
      webgl: s['webgl']
    };
  } catch (_) {
    return null;
  }
}

// A window that was created hidden during early boot can otherwise end up
// presenting only its background color (black #080a0e) when first shown.
// Requesting a fresh renderer frame after the window becomes visible is
// cheap and resolves most of those cases.
function nudgeCompositorFrame() {
  if (!win || win.isDestroyed()) return;
  try {
    win.webContents.invalidate();
    diagWindow('compositor-nudge');
  } catch (_) { /* ignore */ }
}


const pathAllowlist = createPathAllowlist([__dirname]);

// The language registry is shared with the renderer, so 'auto' and the list of
// shipped codes have exactly one definition.
const languages = require('./i18n/languages');

/** System locale, used when the setting is 'auto' and as the last resort. */
function getSystemLang() {
  try {
    return app.getLocale() || '';
  } catch (_) {
    return '';
  }
}

/** Stored setting, normalized to the code the UI should render. */
function getUiLang() {
  try {
    const s = loadSettings();
    return languages.resolveLanguage(s.app && s.app.language, getSystemLang());
  } catch (_) {
    return languages.resolveLanguage(null, getSystemLang());
  }
}

function tMenu(key, lang) {
  const l = languages.normalize(lang) || getUiLang();
  const pack = menuI18n[l] || menuI18n[languages.DEFAULT_LANGUAGE] || {};
  const fallback = menuI18n[languages.DEFAULT_LANGUAGE] || {};
  return pack[key] != null ? pack[key] : (fallback[key] != null ? fallback[key] : key);
}

function normalizeModalOverlayOpacity(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return 84;
  if (typeof value === 'string' && value.trim() === '') return 84;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(40, Math.min(95, Math.round(number))) : 84;
}

const LIVE_SETTINGS_LIST_LIMIT = 10;
const LIVE_SETTINGS_PATH_LIMIT = 4096;

/**
 * Sanitize an app-settings blob at the IPC boundary. pickSettings validates
 * durable preferences (also used by backups); the live-only lists and paths
 * below never travel in backups but the renderer still persists them.
 */
function sanitizeAppSettings(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) return {};
  const out = pickSettings(src);
  const cleanList = (list, allowUrl) => {
    if (!Array.isArray(list)) return undefined;
    const seen = new Set();
    const result = [];
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const value = item.trim();
      if (!value || value.length > LIVE_SETTINGS_PATH_LIMIT || value.includes('\0')) continue;
      if (!path.isAbsolute(value) && !(allowUrl && parseYouTubeSource(value))) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(value);
      if (result.length >= LIVE_SETTINGS_LIST_LIMIT) break;
    }
    return result;
  };
  const recentFiles = cleanList(src.recentFiles, true);
  if (recentFiles) out.recentFiles = recentFiles;
  const recentFolders = cleanList(src.recentFolders, false);
  if (recentFolders) out.recentFolders = recentFolders;
  if (src.recentLabels && typeof src.recentLabels === 'object' && !Array.isArray(src.recentLabels)) {
    const allowedKeys = recentFiles ? new Set(recentFiles) : null;
    const labels = {};
    for (const [key, value] of Object.entries(src.recentLabels)) {
      if (typeof value !== 'string' || key.length > LIVE_SETTINGS_PATH_LIMIT) continue;
      if (allowedKeys && !allowedKeys.has(key)) continue;
      const label = value.trim().replace(/\s+/g, ' ').slice(0, 200);
      if (label) labels[key] = label;
    }
    out.recentLabels = labels;
  }
  if (Array.isArray(src.favorites)) out.favorites = sanitizeFavorites(src.favorites);
  if (typeof src.lastOpenDir === 'string' && src.lastOpenDir) {
    const dir = src.lastOpenDir.trim();
    if (dir && dir.length <= LIVE_SETTINGS_PATH_LIMIT && !dir.includes('\0') && path.isAbsolute(dir)) {
      out.lastOpenDir = dir;
    }
  }
  if (out.autoBackup && out.autoBackup.customPath && !path.isAbsolute(out.autoBackup.customPath)) {
    out.autoBackup = { ...out.autoBackup, customPath: '' };
  }
  return out;
}

function loadSettings() {
  // The main file is authoritative, but a damaged one must not silently reset
  // every setting: fall back to the last valid copy saved beside it.
  for (const file of [settingsPath, settingsPath + '.bak']) {
    try {
      if (!fs.existsSync(file)) continue;
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || typeof data !== 'object') throw new Error('Invalid settings payload');
      if (!data.window || typeof data.window !== 'object') {
        data.window = { width: 1280, height: 800, maximized: true };
      }
      if (data && data.app) {
        if (data.app.checkUpdatesOnStartup === undefined) {
          data.app.checkUpdatesOnStartup = data.app.manualUpdateOnly === undefined
            ? true
            : !data.app.manualUpdateOnly;
        }
        if (!data.app.updateNotify || typeof data.app.updateNotify !== 'object') {
          data.app.updateNotify = {
            lastNotifiedAvailable: null,
            lastNotifiedDownloaded: null
          };
        }
        if (data.app.toolbarOpen === undefined) data.app.toolbarOpen = true;
        if (data.app.bannerAutoHide === undefined) data.app.bannerAutoHide = (data.app.hudAutoHide !== undefined ? data.app.hudAutoHide : true);
        if (data.app.hudAutoHideDelay === undefined) data.app.hudAutoHideDelay = 2000;
        if (data.app.disableTooltips === undefined) data.app.disableTooltips = false;
        if (data.app.showShortcutGuide === undefined) data.app.showShortcutGuide = true;
        // One-time migration: 'checker-dark' was the factory default rather
        // than an explicit choice, so legacy installs move to the theme
        // following auto mode. The marker keeps later explicit dark picks.
        if (data.app.alphaBackground === 'checker-dark' && data.app.alphaBgMigrated !== true) {
          data.app.alphaBackground = 'auto';
          data.app.alphaBgMigrated = true;
        }
        if (data.app.alphaBackground === undefined) data.app.alphaBackground = 'auto';
        if (data.app.imageOutline === undefined) data.app.imageOutline = false;
        if (data.app.subtitleTextSize === undefined) data.app.subtitleTextSize = 'medium';
        if (data.app.subtitleTextColor === undefined) data.app.subtitleTextColor = 'white';
        if (data.app.subtitleBackgroundOpacity === undefined) data.app.subtitleBackgroundOpacity = 72;
        data.app.modalOverlayOpacity = normalizeModalOverlayOpacity(data.app.modalOverlayOpacity);
        if (!Array.isArray(data.app.recentFiles)) data.app.recentFiles = [];
        if (!Array.isArray(data.app.recentFolders)) data.app.recentFolders = [];
        if (!data.app.recentLabels || typeof data.app.recentLabels !== 'object' || Array.isArray(data.app.recentLabels)) {
          data.app.recentLabels = {};
        }
        if (data.app.slideshowIntervalMs === undefined) data.app.slideshowIntervalMs = 3000;
        if (data.app.slideshowLoop === undefined) data.app.slideshowLoop = true;
        if (data.app.slideshowEnterFullscreen === undefined) data.app.slideshowEnterFullscreen = true;
        delete data.app.allowMultipleInstances;
        if (data.app.restoreSession === undefined) data.app.restoreSession = false;
        if (data.app.showFileName === undefined) data.app.showFileName = true;
        if (data.app.animateGifs === undefined) data.app.animateGifs = true;
        if (data.app.compactSidebarCards === undefined) data.app.compactSidebarCards = false;
        if (typeof data.app.videoAutoplay !== 'boolean') data.app.videoAutoplay = true;
        if (typeof data.app.mediaAutoAdvance !== 'boolean') data.app.mediaAutoAdvance = true;
        if (typeof data.app.keepMediaPausedOnTabReturn !== 'boolean') data.app.keepMediaPausedOnTabReturn = true;
        if (typeof data.app.showTabMediaIcons !== 'boolean') data.app.showTabMediaIcons = true;
        if (typeof data.app.reuseOpenPath !== 'boolean') data.app.reuseOpenPath = false;
        if (!['new-tab', 'replace'].includes(data.app.centerDropAction)) data.app.centerDropAction = 'new-tab';
        if (typeof data.app.mediaSiblingsNewTab !== 'boolean') data.app.mediaSiblingsNewTab = false;
        if (data.app.videoLoop === undefined) data.app.videoLoop = false;
        if (!Number.isFinite(data.app.videoVolume)) data.app.videoVolume = 1;
        if (data.app.videoMuted === undefined) data.app.videoMuted = false;
        if (data.app.closeChoiceMade === undefined) data.app.closeChoiceMade = false;
        if (typeof data.app.hasSeenTrayPinTip !== 'boolean') data.app.hasSeenTrayPinTip = false;
        // Existing profiles predate the onboarding wizard and must never see it automatically.
        if (data.app.onboardingDone === undefined) data.app.onboardingDone = true;
        if (data.app.showSuiteRecommendations === undefined) data.app.showSuiteRecommendations = true;
        if (data.app.dblClickAction === undefined) data.app.dblClickAction = 'fullscreen';
        data.app.folderSortBy = FolderSort.normalizeKey(data.app.folderSortBy);
        data.app.folderSortDir = FolderSort.normalizeDir(data.app.folderSortDir);
        if (data.app.toggleHotkey === undefined || data.app.toggleHotkey === '') {
          data.app.toggleHotkey = DEFAULT_HOTKEY;
        }
        data.app = sanitizeAppSettings(data.app);
      }
      return data;
    } catch (e) {
      console.error(`Error loading settings from ${file}:`, e);
    }
  }
  return {
    window: { width: 1280, height: 800, maximized: true },
    app: {
      closeToTray: false,
      closeImageOnTray: true,
      closeChoiceMade: false,
      hasSeenTrayPinTip: false,
      trayRecentImages: true,
      showSuiteRecommendations: true,
      startMinimized: false,
      autoStart: false,
      accentColor: '#00d4ff',
      appearanceTheme: 'cyberviewer',
      modalOverlayOpacity: 84,
      sidebarOpen: false,
      sidebarStatePerTab: true,
      statusbarVisible: true,
      preferredDisplayId: 'auto',
      language: 'en',
      contextMenuEnabled: false,
      toggleHotkey: DEFAULT_HOTKEY,
      checkUpdatesOnStartup: true,
      updateNotify: {
        lastNotifiedAvailable: null,
        lastNotifiedDownloaded: null
      },
      toolbarOpen: true,
      bannerAutoHide: true,
      hudAutoHideDelay: 2000,
      disableTooltips: false,
      showShortcutGuide: true,
      alphaBackground: 'auto',
      imageOutline: false,
      subtitleTextSize: 'medium',
      subtitleTextColor: 'white',
      subtitleBackgroundOpacity: 72,
      recentFiles: [],
      recentFolders: [],
      recentLabels: {},
      slideshowIntervalMs: 3000,
      slideshowLoop: true,
      slideshowEnterFullscreen: true,
      restoreSession: false,
      videoAutoplay: true,
      mediaAutoAdvance: true,
      keepMediaPausedOnTabReturn: true,
      showTabMediaIcons: true,
      reuseOpenPath: false,
      centerDropAction: 'new-tab',
      mediaSiblingsNewTab: false,
      showFileName: true,
      animateGifs: true,
      compactSidebarCards: false,
      folderSortBy: 'name',
      folderSortDir: 'asc',
      dblClickAction: 'fullscreen',
      navZoomMode: 'reset',
      onboardingDone: false
    }
  };
}

function saveSettings(data) {
  try {
    const current = loadSettings();
    const merged = {
      window: { ...current.window, ...(data.window || {}) },
      app: { ...current.app, ...(data.app || {}) }
    };
    merged.app.modalOverlayOpacity = normalizeModalOverlayOpacity(merged.app.modalOverlayOpacity);
    // Write a sibling file and rename it into place: a crash mid-write must
    // never leave settings.json unparsable. The previous valid copy stays
    // beside it as .bak for loadSettings to recover from.
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    const tmpPath = settingsPath + '.tmp';
    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify(merged, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      if (fs.existsSync(settingsPath)) {
        JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
        fs.copyFileSync(settingsPath, settingsPath + '.bak');
      }
    } catch (_) { /* a damaged previous file is not worth backing up */ }
    fs.renameSync(tmpPath, settingsPath);
  } catch (e) {
    console.error('Error saving settings:', e);
  }
}

function getFilePathFromArgs(args) {
  for (let arg of args) {
    arg = arg.replace(/^"(.*)"$/, '$1');
    if (MEDIA_EXTS.has(path.extname(arg).toLowerCase())) {
      try {
        if (isExistingMediaFile(arg)) {
          const resolved = path.resolve(arg);
          pathAllowlist.allow(resolved);
          return resolved;
        }
      } catch (_) { /* ignore */ }
    }
  }
  return null;
}

function resolveAllowedPath(rawPath) {
  const abs = cleanFsPath(rawPath);
  return pathAllowlist.assertAllowed(abs);
}

function resolveExistingMediaPath(rawPath, { imagesOnly = false } = {}) {
  const abs = resolveAllowedPath(rawPath);
  if (!isExistingMediaFile(abs)) {
    const err = new Error('Path is not an existing media file');
    err.code = 'PATH_NOT_ALLOWED';
    throw err;
  }
  if (imagesOnly && !IMAGE_EXTS.has(path.extname(abs).toLowerCase())) {
    const err = new Error('Path is not an image file');
    err.code = 'PATH_NOT_ALLOWED';
    throw err;
  }
  return abs;
}

function registerMediaProtocol() {
  protocol.handle('cvlocal', async (request) => {
    try {
      return await createMediaResponse(request, pathAllowlist, event => {
        if (win && !win.isDestroyed()) win.webContents.send('media-read', event);
      });
    } catch (e) {
      console.error('cvlocal protocol error:', e.message);
      return new Response('Bad Request', { status: 400 });
    }
  });
}

let win;
let youtubePlayer;
let tray = null;
let isQuitting = false;
// True while the Alt key is down. Windows turns Alt+F4 into a native close
// before the F4 keydown reaches the webview, so the close handler needs it to
// tell an explicit quit from the X.
let altHeld = false;
// True between an explicit user quit request (tray Exit, first-close dialog)
// and the moment the window actually closes.
let quitRequested = false;
// Set once the renderer acknowledged the close via 'workspace-close-ready'.
let quitCloseReadyReceived = false;
let quitWatchdog = null;
let quitRevealTimer = null;
// True while the window settles after show(): the mixed-DPI crossing applies
// its inflated suggested rect shortly after that, so persistence is suppressed
// and any mismatched resize is corrected back to the startup bounds.
let boundsSettling = false;

function armQuitWatchdog() {
  if (quitWatchdog) clearTimeout(quitWatchdog);
  quitWatchdog = setTimeout(() => {
    quitWatchdog = null;
    if (!win || win.isDestroyed()) return;
    // The renderer close chain did not complete (discard dialog dismissed,
    // session flush failed). Fall back to normal close semantics so the app
    // stays closable through the regular paths.
    isQuitting = false;
    quitRequested = false;
  }, 4000);
}

// The renderer prevented the close to run its chain (session flush, discard
// confirmation). A healthy chain acknowledges within milliseconds and the
// window must stay hidden; only if it needs the user (discard dialog) or
// failed (flush error toast) does the window have to appear, so reveal it
// after a short grace period instead of unconditionally.
function armQuitReveal() {
  if (quitRevealTimer) clearTimeout(quitRevealTimer);
  quitRevealTimer = setTimeout(() => {
    quitRevealTimer = null;
    if (!win || win.isDestroyed()) return;
    if (quitCloseReadyReceived) return;

    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  }, 300);
}

function clearQuitTimers() {
  if (quitWatchdog) { clearTimeout(quitWatchdog); quitWatchdog = null; }
  if (quitRevealTimer) { clearTimeout(quitRevealTimer); quitRevealTimer = null; }
}

// Every app.quit() must actually quit. electron-updater's quitAndInstall and
// OS-driven shutdowns fire before-quit, and without this flag the tray/close
// handlers would hijack the quit into hide-to-tray, leaving the old binary
// locked under the NSIS uninstaller ("Fallo al desinstalar archivos antiguos").
let waveformQuitFlush = null;
let waveformQuitResuming = false;
app.on('before-quit', event => {
  isQuitting = true;
  quitRequested = true;
  if (trayMenuPrewarmTimer) { clearTimeout(trayMenuPrewarmTimer); trayMenuPrewarmTimer = null; }
  trayMenuLoad?.cancel();
  const resuming = waveformQuitResuming;
  waveformQuitResuming = false;
  if (!resuming && audioWaveformCache.pending) {
    event.preventDefault();
    waveformQuitFlush ||= audioWaveformCache.flush()
      .catch(error => console.warn('Waveform cache shutdown write failed:', error.message))
      .finally(() => { waveformQuitFlush = null; waveformQuitResuming = true; app.quit(); });
  }
});

const initialFilePaths = process.argv.map(arg => getFilePathFromArgs([arg])).filter(Boolean);
const initialFilePath = initialFilePaths[0] || null;
const instanceHasInitialFile = !!initialFilePath;
let workspaceReady = false;
let workspaceCloseApproved = false;
const pendingOpenPaths = [...initialFilePaths];
// One resident process owns all tabs, the tray, and the session file.
function forwardOpenPaths(paths) {
  pendingOpenPaths.push(...paths);
  if (!workspaceReady || !win || win.isDestroyed()) return;
  const unique = [...new Set(pendingOpenPaths.splice(0))];
  if (unique.length) win.webContents.send('open-file', unique);
}

function resolveStartupBounds(settings) {
  const raw = settings.window && settings.window.bounds;
  const clamped = clampWindowBounds(raw, {
    displays: screen.getAllDisplays(),
    primary: screen.getPrimaryDisplay(),
    preferredDisplayId: settings.app && settings.app.preferredDisplayId,
    // A normal close should reopen centered on the last/selected monitor.
    // Maximized windows keep their native maximized restore behavior.
    center: settings.window && settings.window.maximized === false
  });
  const inflated = !!(
    raw &&
    Number.isFinite(raw.width) &&
    Number.isFinite(raw.height) &&
    (raw.width > clamped.width + 32 || raw.height > clamped.height + 32)
  );
  // Companion of the window-persist diagnostic: what came in from settings,
  // what we clamped it to, and on which display (scale + work area).
  try {
    const display = screen.getAllDisplays().find((d) => String(d.id) === String(clamped.displayId));
    diagWindow('startup-bounds', {
      raw: raw || null,
      clamped: { x: clamped.x, y: clamped.y, width: clamped.width, height: clamped.height },
      displayId: clamped.displayId,
      scaleFactor: display && display.scaleFactor,
      workArea: display && display.workArea,
      maximized: settings.window && settings.window.maximized
    });
  } catch (_) { /* ignore */ }
  return { ...clamped, inflated };
}

let lastPersistDiagSig = '';

/**
 * Applies bounds and corrects the mixed-DPI size inflation Windows produces
 * when a window is placed on a display with a different scale factor than the
 * one it was created on. A single setBounds can come back up to 20% larger,
 * which pushes the window off-center and past the work area edge.
 *
 * Returns the bounds the window actually has afterwards.
 */
function applyBoundsExact(target, want, area, maxPasses = 4) {
  if (!target || target.isDestroyed()) return want;
  let request = { ...want };
  try {
    target.setBounds(request);
    for (let pass = 0; pass < maxPasses; pass++) {
      const got = target.getBounds();
      if (boundsMatch(want, got)) break;
      request = nextBoundsAttempt(want, got, area);
      target.setBounds(request);
    }
  } catch (_) { /* ignore */ }
  return target.isDestroyed() ? want : target.getBounds();
}

function persistWindowState() {
  if (!win || win.isDestroyed()) return;
  try {
    // Do not persist exclusive-fullscreen metrics as normal window bounds
    if (typeof win.isFullScreen === 'function' && win.isFullScreen()) return;

    // During the post-show settle window the live size may be the mixed-DPI
    // inflated suggestion; never let it become the saved one.
    if (boundsSettling) return;

    const isMax = win.isMaximized();
    // Live bounds identify the monitor even while maximized
    const live = win.getBounds();
    const liveDisplay =
      (typeof screen.getDisplayMatching === 'function' && screen.getDisplayMatching(live)) ||
      screen.getDisplayNearestPoint({
        x: Math.round(live.x + live.width / 2),
        y: Math.round(live.y + live.height / 2)
      });

    // getNormalBounds avoids DPI-inflated maximized metrics on Windows
    const raw = typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : live;
    const clamped = clampWindowBounds(raw, {
      displays: screen.getAllDisplays(),
      primary: screen.getPrimaryDisplay(),
      preferredDisplayId: loadSettings().app.preferredDisplayId,
      savedDisplayId: liveDisplay && liveDisplay.id
    });
    // Diagnose the reported "window reopens wider than the screen" cycle:
    // log what was saved, against which display, so growth can be traced to
    // either the save side or the restore side. Deduped per identical state.
    try {
      const sig = JSON.stringify([
        clamped.x, clamped.y, clamped.width, clamped.height,
        liveDisplay && liveDisplay.id, liveDisplay && liveDisplay.scaleFactor, isMax
      ]);
      if (sig !== lastPersistDiagSig) {
        lastPersistDiagSig = sig;
        diagWindow('window-persist', {
          saved: { x: clamped.x, y: clamped.y, width: clamped.width, height: clamped.height },
          displayId: (liveDisplay && liveDisplay.id) || clamped.displayId,
          scaleFactor: liveDisplay && liveDisplay.scaleFactor,
          workArea: liveDisplay && liveDisplay.workArea,
          maximized: isMax
        });
      }
    } catch (_) { /* ignore */ }
    saveSettings({
      window: {
        maximized: isMax,
        bounds: {
          x: clamped.x,
          y: clamped.y,
          width: clamped.width,
          height: clamped.height,
          displayId: (liveDisplay && liveDisplay.id) || clamped.displayId
        }
      }
    });
  } catch (e) {
    console.error('Error persisting window state:', e);
  }
}

function createWindow() {
  const settings = loadSettings();
  const startup = resolveStartupBounds(settings);
  // Frame colour matches the saved appearance theme so the window does not flash
  // dark before the renderer paints. Kept in sync with js/theme-boot.js.
  const themeName = ['cyberviewer', 'gray', 'light'].includes(settings.app && settings.app.appearanceTheme)
    ? settings.app.appearanceTheme
    : 'cyberviewer';
  const frameColor = themeName === 'light' ? '#eef1f6' : (themeName === 'gray' ? '#0d0d0d' : '#080a0e');
  diagWindow('window-creating', { startup: !!startup });
  // Prefer maximized when previously maximized, first-run, or saved size was DPI-inflated
  const startMaximized =
    settings.window.maximized === true ||
    settings.window.maximized == null ||
    startup.inflated;

  win = new BrowserWindow({
    x: startup.x,
    y: startup.y,
    width: startup.width,
    height: startup.height,
    minWidth: MIN_W,
    minHeight: MIN_H,
    title: 'CyberViewer',
    backgroundColor: frameColor,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    frame: false,
    titleBarStyle: 'hidden',
    // Native rounded corners only on Windows 11 (build >= 22000). No effect on Win10.
    roundedCorners: true,
    thickFrame: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      spellcheck: false,
      enableWebSQL: false,
      webSecurity: true
    }
  });

  youtubePlayer = new YouTubePlayer(win);
  try {
    win.setBackgroundColor(frameColor);
  } catch (_) { /* ignore */ }

  // Debounce persistence — move/resize fire often and mixed-DPI getBounds is noisy
  let persistTimer = null;
  const schedulePersist = () => {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      if (!win || win.isDestroyed()) return;
      if (win.isMaximized()) return;
      if (typeof win.isFullScreen === 'function' && win.isFullScreen()) return;
      persistWindowState();
    }, 400);
  };
  win.on('move', schedulePersist);
  win.on('resize', schedulePersist);

  let shown = false;
  const revealWindow = () => {
    if (shown || !win || win.isDestroyed()) return;
    shown = true;

    const isStartupLaunch = process.argv.includes('--startup');
    const shouldStartMinimized = settings.app.autoStart && isStartupLaunch;
    diagWindow('reveal', { isStartupLaunch, shouldStartMinimized });

    if (shouldStartMinimized) {
      if (!tray) createTray();
      diagWindow('startup-minimized-to-tray');
      return;
    }

    // Last-resort flash mitigation: show at opacity 0, settle layout, then fade in
    try { win.setOpacity(0); } catch (_) { /* ignore */ }

    // Place on the resolved startup display (keeps last-used monitor).
    // Corrected against the real result: Windows inflates the size when the
    // target display has a different scale factor than the one the window was
    // created on, which would leave it off-center and too large.
    const startupWant = {
      x: startup.x,
      y: startup.y,
      width: startup.width,
      height: startup.height
    };
    const startupArea =
      (screen.getDisplayNearestPoint({
        x: startup.x + Math.floor(startup.width / 2),
        y: startup.y + Math.floor(startup.height / 2)
      }) || {}).workArea;

    try {
      applyBoundsExact(win, startupWant, startupArea);
    } catch (_) { /* ignore */ }

    win.show();

    if (startMaximized) {
      boundsSettling = false;
      try {
        // Nudge onto the target display before maximize if needed
        const target =
          screen.getDisplayNearestPoint({
            x: startup.x + Math.floor(startup.width / 2),
            y: startup.y + Math.floor(startup.height / 2)
          });
        const cur = win.getBounds();
        const curDisp =
          (typeof screen.getDisplayMatching === 'function' && screen.getDisplayMatching(cur)) ||
          screen.getDisplayNearestPoint({
            x: Math.round(cur.x + cur.width / 2),
            y: Math.round(cur.y + cur.height / 2)
          });
        if (target && curDisp && target.id !== curDisp.id) {
          const wa = target.workArea || target.bounds;
          applyBoundsExact(win, provisionalBoundsForMaximize(startup, wa), wa);
        }
        if (!win.isMaximized()) win.maximize();
      } catch (_) { /* ignore */ }
    } else {
      // The mixed-DPI rescale can land AFTER the timed corrections: the log
      // shows the crossing applying its inflated suggested rect (width x1.2,
      // the 1.5/1.25 ratio) ~250ms after show, which the debounced persist
      // then saved as the new normal size. While the window settles, any
      // resize that does not match the startup target is corrected back and
      // persistence stays suppressed, so the inflated size is never saved.
      boundsSettling = true;
      const reassertStartupBounds = () => {
        try {
          if (!win || win.isDestroyed() || win.isMaximized()) return;
          if (!boundsMatch(startupWant, win.getBounds())) {
            const fixed = applyBoundsExact(win, startupWant, startupArea);
            diagWindow('reveal-bounds-reassert', { fixed });
          }
        } catch (_) { /* ignore */ }
      };
      const settleHandler = () => reassertStartupBounds();
      win.on('resize', settleHandler);
      reassertStartupBounds();
      // Second pass after the fade tick: the deferred rescale lands within the
      // first frames after show(), never later.
      setTimeout(reassertStartupBounds, 64);
      setTimeout(() => {
        boundsSettling = false;
        if (win && !win.isDestroyed()) win.removeListener('resize', settleHandler);
      }, 2500);
    }

    const fadeIn = () => {
      if (!win || win.isDestroyed()) return;
      try { win.setOpacity(1); } catch (_) { /* ignore */ }
    };
    // Two ticks: let Chromium/DWM composite the dark frame before becoming visible
    setTimeout(fadeIn, 32);
  };

  // Register before loadURL to avoid missing a fast ui-ready
  const onUiReady = (event) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    ipcMain.removeListener('ui-ready', onUiReady);
    diagWindow('ui-ready');
    revealWindow();
  };
  ipcMain.on('ui-ready', onUiReady);
  win.once('ready-to-show', () => {
    diagWindow('ready-to-show');
    // Fallback if renderer never acks
    setTimeout(() => revealWindow(), 1500);
  });
  win.on('closed', () => {
    ipcMain.removeListener('ui-ready', onUiReady);
  });

  const htmlPath = path.join(__dirname, 'CyberViewer.html');
  // theme-boot.js reads these to paint the first frame in the saved theme.
  const bootParams = new URLSearchParams({
    theme: themeName,
    accent: (settings.app && /^#[0-9A-Fa-f]{6}$/.test(settings.app.accentColor || ''))
      ? settings.app.accentColor
      : '#00d4ff',
    modalOpacity: normalizeModalOverlayOpacity(settings.app && settings.app.modalOverlayOpacity)
  });
  const loadUrl = !app.isPackaged
    ? pathToFileURL(htmlPath).href + '?v=' + Date.now() + '&' + bootParams.toString()
    : pathToFileURL(htmlPath).href + '?' + bootParams.toString();
  // The reveal waits for the first paint, and ready-to-show only fires when
  // that paint lands. A paint that never lands (a stale GPU cache of another
  // build of the app is enough) would leave the window invisible forever,
  // so once the load settles the reveal is forced after a grace period; a
  // late paint fills the window in.
  win.loadURL(loadUrl).catch((error) => {
    diagWindow('load-error', { message: String((error && error.message) || error) });
  }).then(() => {
    setTimeout(() => {
      if (win && !win.isDestroyed() && !win.isVisible()) {
        diagWindow('reveal-anyway');
        revealWindow();
      }
    }, 3000);
  });

  win.on('close', (event) => {
    // Alt+F4 arrives as a native close before its keydown: while Alt is held
    // the close is an explicit quit, not the X, so it skips the close-choice
    // dialog and lets the renderer's close chain run.
    if (altHeld && !isQuitting) {
      isQuitting = true;
      quitRequested = true;
      quitCloseReadyReceived = false;
    }
    if (!isQuitting) {
      const s = loadSettings().app;
      // Ask once unless the user already chose a closing behavior.
      if (!s.closeChoiceMade && !s.closeToTray) {
        event.preventDefault();
        // Make sure the window is visible so the dialog can be read
        if (win.isMinimized()) win.restore();
        if (!win.isVisible()) win.show();
        win.focus();
        try { win.webContents.send('confirm-first-close'); } catch (_) { /* ignore */ }
        return false;
      }
      if (s.closeToTray) {
        event.preventDefault();
        hideToTray();
        return false;
      }
    }
    clearQuitTimers();
    persistWindowState();
  });
  // Electron cancels a close when the renderer's beforeunload handler requests
  // confirmation. Only its explicit acknowledgement may retry the close.
  win.webContents.on('will-prevent-unload', () => {

    if (win.isDestroyed()) return;
    if (quitRequested) {
      // The user explicitly asked to quit (tray Exit, first-close dialog). The
      // renderer's beforeunload started its close chain (session flush, discard
      // confirmation) and re-requests the quit via 'workspace-close-ready'. The
      // prevention notice can arrive after that retry already started, so
      // cancelling the quit here would kill it in flight and leave the app
      // running with the window restored. Keep the quit alive and keep the
      // window hidden; a discard dialog (or a failed flush) reveals it via
      // armQuitReveal, a healthy chain closes without ever showing anything.
      if (quitCloseReadyReceived) return;
      armQuitWatchdog();
      armQuitReveal();
      return;
    }
    isQuitting = false;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  });

  win.on('show', () => {
    try { diagWindow('window-shown', { maximized: win.isMaximized() }); } catch (_) { /* ignore */ }
    // Chromium keeps :hover on the button clicked to minimize until the cursor
    // moves again; tell the renderer to re-hit-test on restore/show.
    try { win.webContents.send('window-restore'); } catch (_) { /* ignore */ }
    updateCustomTrayMenuState();
  });
  win.on('hide', () => updateCustomTrayMenuState());
  win.on('minimize', () => updateCustomTrayMenuState());
  win.on('restore', () => {
    try { win.webContents.send('window-restore'); } catch (_) { /* ignore */ }
    updateCustomTrayMenuState();
  });
  win.on('blur', () => {
    if (win && !win.isDestroyed()) win.webContents.send('window-blur');
  });

  win.on('maximize', () => {
    win.webContents.send('win-state', 'maximized');
    persistWindowState();
  });
  win.on('unmaximize', () => {
    // Ignore transient unmaximize while entering exclusive fullscreen
    if (typeof win.isFullScreen === 'function' && win.isFullScreen()) return;
    win.webContents.send('win-state', 'normal');
    // Re-clamp after unmaximize — Windows/DPI often restores oversized bounds
    setTimeout(() => {
      if (!win || win.isDestroyed() || win.isMaximized()) return;
      if (typeof win.isFullScreen === 'function' && win.isFullScreen()) return;
      try {
        const raw = win.getBounds();
        const clamped = clampWindowBounds(raw, {
          displays: screen.getAllDisplays(),
          primary: screen.getPrimaryDisplay(),
          preferredDisplayId: loadSettings().app.preferredDisplayId
        });
        if (raw.width > clamped.width + 8 || raw.height > clamped.height + 8) {
          const area = (screen.getDisplayMatching(raw) || screen.getPrimaryDisplay()).workArea;
          applyBoundsExact(
            win,
            { x: clamped.x, y: clamped.y, width: clamped.width, height: clamped.height },
            area
          );
        }
      } catch (_) { /* ignore */ }
      persistWindowState();
    }, 0);
  });

  // OS exclusive fullscreen ↔ renderer immersive (ghost) UI
  win.on('enter-full-screen', () => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send('fullscreen-changed', true);
  });
  win.on('leave-full-screen', () => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send('fullscreen-changed', false);
    // Restore maximize glyph after exclusive fullscreen ends
    try {
      win.webContents.send('win-state', win.isMaximized() ? 'maximized' : 'normal');
    } catch (_) { /* ignore */ }
    persistWindowState();
  });

  // Only web links reach the system browser: the url comes from the
  // renderer, so any other scheme is dropped, and navigation itself is
  // blocked so a remote page can never mount with this preload attached.
  lockWindowNavigation(win);
}

/**
 * The suite-standard window never navigates and never opens windows: a web
 * link leaves through the user's browser and anything else is dropped.
 * Without this, a compromised renderer could mount a remote page with the
 * preload attached.
 */
function lockWindowNavigation(win) {
  const openWebLink = (url) => {
    try {
      const target = new URL(url);
      if (target.protocol === 'https:' || target.protocol === 'http:') {
        void shell.openExternal(target.toString());
      }
    } catch (_) { /* ignore anything that is not a URL */ }
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openWebLink(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openWebLink(url);
  });
}

// Helper windows only show local static assets; they never navigate or open
// child windows, so any attempt is denied outright.
function lockAuxiliaryWindow(target) {
  if (!target || target.isDestroyed()) return;
  target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  target.webContents.on('will-navigate', (event) => event.preventDefault());
}

function hideToTray() {
  if (!win || win.isDestroyed()) return;
  persistWindowState();
  // Release decoded pixels while preserving tabs and pending rotations.
  try {
    const s = (loadSettings().app) || {};
    if (s.closeImageOnTray !== false && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send('suspend-workspace');
    }
  } catch (_) { /* ignore */ }
  if (win.isVisible()) win.hide();
  updateCustomTrayMenuState();
}

function showFromTray() {
  if (!win || win.isDestroyed()) return;
  diagWindow('show-from-tray');
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
  // The window was created hidden at login; ask the compositor for a fresh
  // frame once visible in case DWM never presented the boot-time frame.
  setTimeout(nudgeCompositorFrame, 200);
  updateCustomTrayMenuState();
}

function isWindowShown() {
  return !!(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
}

// Windows may emit a normal click around the same right-click that opens the
// tray context menu. Defer the click and cancel it when the right-click wins.
let trayRightClickSeq = 0;
let lastTrayRightClickAt = 0;
let trayClickTimer = null;

function resolveOpenTaskbarSettingsExe() {
  const candidates = [
    // Packaged extraResources (outside asar — required to spawn).
    path.join(process.resourcesPath || '', 'open-taskbar-settings.exe'),
    // Development copy kept beside the helper source.
    path.join(__dirname, 'electron', 'open-taskbar-settings.exe'),
    path.join(app.getAppPath(), 'electron', 'open-taskbar-settings.exe'),
    path.join(__dirname, 'open-taskbar-settings.exe')
  ];
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate);
    } catch (_) {
      return false;
    }
  }) || null;
}

async function openTaskbarIconSettings() {
  const helperPath = resolveOpenTaskbarSettingsExe();
  const launch = taskbarSettingsLaunch(process.platform, !!helperPath);
  if (process.platform === 'win32') {
    if (launch.method === 'native') {
      try {
        const child = spawn(helperPath, [], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        });
        child.once('error', (error) => {
          console.warn('Taskbar settings helper failed; opening Windows Settings:', error.message);
          void shell.openExternal(launch.uri);
        });
        child.unref();
        return { success: true, method: 'native' };
      } catch (error) {
        console.warn('Taskbar settings helper unavailable; using Windows Settings:', error.message);
      }
    }
  }

  await shell.openExternal(launch.uri);
  return { success: true, method: 'uri' };
}

function openTrayHelpUrl(key) {
  const url = TRAY_HELP_URLS[key];
  if (url) void shell.openExternal(url);
}

// =====================================
// CUSTOM TRAY MENU WINDOW (SUITE STANDARD)
// =====================================
// The tray icon itself only toggles the main window on left click. Right click
// opens a frameless HTML popup anchored to the icon bounds, following the
// CyberLauncher pattern used across the suite. Menu state is pushed over
// 'tray-menu-state' and items report back through 'tray-menu-action'.

// One-line descriptions for the tray's suite flyout. Every shipped language is
// listed: the map used to hold es and en only, and the lookup fell through to
// the app name, so German, French, Italian and Portuguese showed no description.
// `scripts/check-i18n.js` fails a literal `{ es, en }` pair for that reason, so
// this table cannot shrink back to two languages unnoticed.
const SUITE_SHORT_DESCS = {
  cyberclock: {
    en: 'Desktop Clock', es: 'Reloj de escritorio', de: 'Desktop-Uhr',
    fr: 'Horloge de bureau', it: 'Orologio da scrivania', pt: 'Relógio de área de trabalho'
  },
  cyberfeeds: {
    en: 'RSS Reader', es: 'Lector RSS', de: 'RSS-Leser',
    fr: 'Lecteur RSS', it: 'Lettore RSS', pt: 'Leitor RSS'
  },
  cyberlauncher: {
    en: 'App Launcher', es: 'Lanzador de apps', de: 'App-Launcher',
    fr: 'Lanceur d’applications', it: 'Launcher di app', pt: 'Launcher de aplicativos'
  },
  cybermanager: {
    en: 'Task Manager', es: 'Administrador de tareas', de: 'Task-Manager',
    fr: 'Gestionnaire de tâches', it: 'Gestore attività', pt: 'Gerenciador de tarefas'
  },
  cybernotes: {
    en: 'Note Taking', es: 'Notas', de: 'Notizen',
    fr: 'Prise de notes', it: 'Note', pt: 'Anotações'
  },
  cyberpaste: {
    en: 'Clipboard Manager', es: 'Portapapeles', de: 'Zwischenablage',
    fr: 'Presse-papiers', it: 'Appunti', pt: 'Área de transferência'
  },
  cyberpdf: {
    en: 'PDF Reader', es: 'Lector de PDF', de: 'PDF-Reader',
    fr: 'Lecteur PDF', it: 'Lettore PDF', pt: 'Leitor de PDF'
  },
  cybersnap: {
    en: 'Screen Capture', es: 'Captura de pantalla', de: 'Bildschirmaufnahme',
    fr: 'Capture d’écran', it: 'Cattura schermo', pt: 'Captura de tela'
  },
  cybertray: {
    en: 'Shortcut Manager', es: 'Accesos directos', de: 'Tastenkurzbefehle',
    fr: 'Gestionnaire de raccourcis', it: 'Gestore scorciatoie', pt: 'Gerenciador de atalhos'
  },
  cyberwall: {
    en: 'App Firewall', es: 'Firewall por aplicación', de: 'App-Firewall',
    fr: 'Pare-feu applicatif', it: 'Firewall applicazioni', pt: 'Firewall de aplicativos'
  }
};

function getSuiteAppsList(lang) {
  try {
    const dataPath = path.join(__dirname, 'assets', 'suite', 'suite.json');
    if (fs.existsSync(dataPath)) {
      const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
      if (data && Array.isArray(data.apps)) {
        return data.apps.map((a) => ({
          slug: a.slug,
          name: a.name,
          desc: (SUITE_SHORT_DESCS[a.slug] && SUITE_SHORT_DESCS[a.slug][lang])
            || (a.tagline && a.tagline[lang])
            || a.name,
          site: a.site || `https://cybergems.org/apps/${a.slug}/`
        }));
      }
    }
  } catch (_) { /* fall back to the built-in list */ }
  return Object.entries(SUITE_SHORT_DESCS).map(([slug, descObj]) => ({
    slug,
    name: slug.charAt(0).toUpperCase() + slug.slice(1),
    desc: descObj[lang] || descObj.en,
    site: `https://cybergems.org/apps/${slug}/`
  }));
}

let trayMenuWin = null;
let trayMenuLoaded = false;
let trayMenuPrewarmTimer = null;
let trayMenuLoad = null;
let trayMenuAnchor = null;
let trayMenuHideTimer = null;
let trayMenuShowPending = false;
let trayMenuShowFallback = null;
let trayMenuPendingGeo = null;
let trayMenuLastShown = 0;
let trayMenuOpen = false;
const TRAY_MENU_CARD_WIDTH = 292;
const TRAY_MENU_FLYOUT_WIDTH = 360;
const TRAY_MENU_FLYOUT_GAP = 4;
const TRAY_MENU_FLYOUT_SPAN = TRAY_MENU_FLYOUT_GAP + TRAY_MENU_FLYOUT_WIDTH;
const TRAY_MENU_SHADOW_PAD = 24;
const TRAY_MENU_WINDOW_WIDTH = TRAY_MENU_CARD_WIDTH + TRAY_MENU_FLYOUT_SPAN + 2 * TRAY_MENU_SHADOW_PAD;
const TRAY_MENU_EST_HEIGHT = 550;
let lastTrayMenuHeight = 550;
let mainViewHeight = 550;
let trayMenuFlyoutSide = 'left';
let trayMenuVerticalAlign = 'bottom';

function buildTrayMenuState(resetView) {
  const settings = loadSettings();
  const s = settings.app || {};
  const lang = getUiLang();
  const recentFiles = Array.isArray(s.recentFiles) ? s.recentFiles : [];
  const recents = [];
  // The tray list is image-only; YouTube links belong to the in-app recent panel.
  for (const filePath of recentFiles.filter((p) => typeof p === 'string' && p && !parseYouTubeSource(p)).slice(0, 10)) {
    const entry = { name: path.basename(filePath) || filePath, path: filePath };
    // Image entries get a real thumbnail; the popup window may read the file
    // over cvlocal, so the same allowance the viewer itself uses is required.
    if (IMAGE_EXTS.has(path.extname(filePath).toLowerCase())) {
      try {
        pathAllowlist.allowMediaFile(filePath);
        entry.thumb = toMediaUrl(filePath);
      } catch (_) { /* no thumbnail without a valid media path */ }
    }
    recents.push(entry);
  }
  return {
    version: app.getVersion(),
    dev: !app.isPackaged,
    lang,
    isVisible: isWindowShown(),
    shortcut: resolveToggleHotkey(s.toggleHotkey),
    showTrayRecents: s.trayRecentImages !== false,
    showSuiteRecommendations: s.showSuiteRecommendations !== false,
    recents,
    suiteApps: getSuiteAppsList(lang),
    flyoutSide: trayMenuFlyoutSide,
    verticalAlign: trayMenuVerticalAlign,
    resetView: Boolean(resetView)
  };
}

function trayMenuGeometry(iconBounds, _windowW, windowH) {
  let b = (iconBounds && typeof iconBounds.x === 'number')
    ? { x: iconBounds.x, y: iconBounds.y, width: iconBounds.width || 0, height: iconBounds.height || 0 }
    : null;
  if (!b) {
    let p = null;
    try { p = screen.getCursorScreenPoint(); } catch (_) { p = { x: 0, y: 0 }; }
    b = { x: p.x, y: p.y, width: 0, height: 0 };
  }
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  let display;
  try { display = screen.getDisplayNearestPoint({ x: cx, y: cy }); }
  catch (_) { display = screen.getPrimaryDisplay(); }
  const work = (display && display.workArea) || { x: 0, y: 0, width: TRAY_MENU_WINDOW_WIDTH, height: windowH };

  const gap = 4;
  const pad = TRAY_MENU_SHADOW_PAD;
  const cardW = TRAY_MENU_CARD_WIDTH;
  const cardH = windowH - 2 * pad;

  let cardX;
  let cardY;
  let verticalAlign = 'bottom';
  const dLeft = cx - work.x;
  const dRight = (work.x + work.width) - cx;
  const dTop = cy - work.y;
  const dBottom = (work.y + work.height) - cy;

  if (dBottom <= dLeft && dBottom <= dRight && dBottom <= dTop) {
    cardX = cx - cardW / 2;
    cardY = b.y - gap - cardH;
    verticalAlign = 'bottom';
  } else if (dTop <= dLeft && dTop <= dRight) {
    cardX = cx - cardW / 2;
    cardY = b.y + b.height + gap;
    verticalAlign = 'top';
  } else if (dLeft <= dRight) {
    cardX = b.x + b.width + gap;
    cardY = cy - cardH / 2;
    verticalAlign = 'bottom';
  } else {
    cardX = b.x - gap - cardW;
    cardY = cy - cardH / 2;
    verticalAlign = 'bottom';
  }

  cardX = Math.min(Math.max(cardX, work.x + 4), work.x + work.width - cardW - 4);
  cardY = Math.min(Math.max(cardY, work.y + 4), work.y + work.height - cardH - 4);

  const spaceLeft = cardX - work.x;
  const spaceRight = (work.x + work.width) - (cardX + cardW);
  const preferLeft = cx >= work.x + work.width / 2;
  const flyoutSide = preferLeft
    ? ((spaceLeft >= TRAY_MENU_FLYOUT_SPAN || spaceLeft >= spaceRight) ? 'left' : 'right')
    : ((spaceRight >= TRAY_MENU_FLYOUT_SPAN || spaceRight >= spaceLeft) ? 'right' : 'left');

  const mainWindowX = cardX - pad;
  const rawWindowX = flyoutSide === 'left' ? mainWindowX - TRAY_MENU_FLYOUT_SPAN : mainWindowX;
  const minWindowX = work.x - pad;
  const maxWindowX = Math.max(minWindowX, work.x + work.width + pad - TRAY_MENU_WINDOW_WIDTH);
  const windowX = Math.min(Math.max(rawWindowX, minWindowX), maxWindowX);
  const minWindowY = work.y - pad;
  const maxWindowY = Math.max(minWindowY, work.y + work.height + pad - windowH);
  const windowY = Math.min(Math.max(cardY - pad, minWindowY), maxWindowY);

  trayMenuFlyoutSide = flyoutSide;
  trayMenuVerticalAlign = verticalAlign;

  return { x: Math.round(windowX), y: Math.round(windowY), width: Math.round(TRAY_MENU_WINDOW_WIDTH), height: Math.round(windowH) };
}

// The tray popup is its own document, so it needs the same appearance inputs
// the main window gets: theme and accent, resolved once here.
function appearanceThemeName() {
  const settings = loadSettings();
  const theme = settings.app && settings.app.appearanceTheme;
  return ['cyberviewer', 'gray', 'light'].includes(theme) ? theme : 'cyberviewer';
}

function appearanceAccent() {
  const settings = loadSettings();
  const accent = settings.app && settings.app.accentColor;
  return /^#[0-9a-fA-F]{6}$/.test(accent || '') ? accent : '#00d4ff';
}

function ensureTrayMenuWin() {
  if (trayMenuWin && !trayMenuWin.isDestroyed()) return trayMenuWin;

  trayMenuLoaded = false;
  const windowW = TRAY_MENU_WINDOW_WIDTH;
  const menuWin = new BrowserWindow({
    width: windowW,
    height: TRAY_MENU_EST_HEIGHT,
    show: false,
    frame: false,
    thickFrame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'tray-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  trayMenuWin = menuWin;

  menuWin.setAlwaysOnTop(true, 'pop-up-menu');
  lockWindowNavigation(menuWin);
  const loading = loadTrayMenuDocument(menuWin, path.join(__dirname, 'tray-menu.html'), error => {
    console.error('[TRAY] the tray menu failed to load:', error);
  }, { theme: appearanceThemeName(), accent: appearanceAccent() });
  trayMenuLoad = loading;
  void loading.done.then(() => { if (trayMenuLoad === loading) trayMenuLoad = null; });

  // A dead tray renderer leaves no dead menu: the window is dropped and the
  // next opening rebuilds it.
  menuWin.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    console.error('[TRAY] tray menu renderer gone:', details.reason);
    if (!menuWin.isDestroyed()) menuWin.destroy();
  });

  menuWin.on('blur', () => {
    if (trayMenuHideTimer) return;
    if (Date.now() - trayMenuLastShown < 250) return;
    trayMenuHideTimer = setTimeout(() => {
      trayMenuHideTimer = null;
      hideCustomTrayMenu();
    }, 120);
  });

  menuWin.on('closed', () => {
    if (trayMenuWin === menuWin) {
      trayMenuWin = null;
      trayMenuLoaded = false;
      trayMenuOpen = false;
    }
  });

  menuWin.webContents.on('preload-error', (_e, pPath, error) => {
    console.error('[TRAY-PRELOAD-ERROR]', pPath, error);
  });

  menuWin.webContents.once('did-finish-load', () => {
    if (trayMenuWin !== menuWin || menuWin.isDestroyed()) return;
    trayMenuLoaded = true;
    menuWin.webContents.send('tray-menu-state', { ...buildTrayMenuState(true), prepareReveal: trayMenuShowPending });
  });

  return menuWin;
}

function schedulePrewarmTrayMenuWin() {
  if (trayMenuPrewarmTimer) { clearTimeout(trayMenuPrewarmTimer); trayMenuPrewarmTimer = null; }
  if (isQuitting || !tray || tray.isDestroyed()) return;
  trayMenuPrewarmTimer = setTimeout(() => {
    trayMenuPrewarmTimer = null;
    if (isQuitting || !tray || tray.isDestroyed() || trayMenuWin) return;
    try { ensureTrayMenuWin(); } catch (_) { /* ignore */ }
  }, 80);
}

function resolveTrayAnchor(eventBounds) {
  let cursor = null;
  try { cursor = screen.getCursorScreenPoint(); } catch (_) { cursor = null; }
  const nearCursor = (r) => {
    if (!cursor) return true;
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    return Math.abs(cx - cursor.x) <= 80 && Math.abs(cy - cursor.y) <= 80;
  };
  if (eventBounds && typeof eventBounds.x === 'number' && (eventBounds.width || eventBounds.height)) {
    const r = { x: eventBounds.x, y: eventBounds.y, width: eventBounds.width || 0, height: eventBounds.height || 0 };
    if (nearCursor(r)) return r;
  }
  try {
    const tb = tray && tray.getBounds();
    if (tb && typeof tb.x === 'number' && (tb.width > 0 || tb.height > 0)) {
      const r = { x: tb.x, y: tb.y, width: tb.width, height: tb.height };
      if (nearCursor(r)) return r;
    }
  } catch (_) { /* ignore */ }
  return cursor ? { x: cursor.x, y: cursor.y, width: 0, height: 0 } : { x: 0, y: 0, width: 0, height: 0 };
}

function boundsClose(a, b, tol = 2) {
  return (
    Math.abs(a.x - b.x) <= tol &&
    Math.abs(a.y - b.y) <= tol &&
    Math.abs(a.width - b.width) <= tol &&
    Math.abs(a.height - b.height) <= tol
  );
}

function applyTrayBounds(win, geo) {
  try {
    const before = win.getBounds();
    if (boundsClose(before, geo)) return;
    win.setBounds(geo, false);
    const after = win.getBounds();
    if (!boundsClose(after, geo)) {
      win.setBounds(geo, false);
    }
  } catch (_) { /* ignore */ }
}

function revealTrayMenuWin() {
  if (!trayMenuWin || trayMenuWin.isDestroyed()) return;
  if (trayMenuShowFallback) { clearTimeout(trayMenuShowFallback); trayMenuShowFallback = null; }
  trayMenuShowPending = false;
  if (trayMenuPendingGeo) {
    applyTrayBounds(trayMenuWin, trayMenuPendingGeo);
  }
  trayMenuLastShown = Date.now();
  if (!trayMenuWin.isVisible()) {
    trayMenuWin.show();
  }
  trayMenuWin.focus();
  try {
    trayMenuWin.webContents.send('tray-menu-show');
  } catch (_) { /* ignore */ }
}

function showCustomTrayMenu(eventBounds) {
  if (!tray || tray.isDestroyed()) return;
  if (trayMenuHideTimer) { clearTimeout(trayMenuHideTimer); trayMenuHideTimer = null; }
  if (trayMenuPrewarmTimer) { clearTimeout(trayMenuPrewarmTimer); trayMenuPrewarmTimer = null; }
  if (trayMenuShowFallback) { clearTimeout(trayMenuShowFallback); trayMenuShowFallback = null; }

  // Never reuse a previously shown/hidden BrowserWindow: Chromium on Windows
  // suspends Viz while hidden and retains/evicts stale DirectComposition frames
  // across hide->show, causing 2nd-click flicker and cross-monitor side jumps.
  if (trayMenuWin && !trayMenuWin.isDestroyed() && trayMenuWin.isVisible()) {
    const stale = trayMenuWin;
    trayMenuWin = null;
    trayMenuLoaded = false;
    try { stale.destroy(); } catch (_) { /* ignore */ }
  }

  trayMenuAnchor = resolveTrayAnchor(eventBounds);
  const windowW = TRAY_MENU_WINDOW_WIDTH;
  const initialH = mainViewHeight || lastTrayMenuHeight || TRAY_MENU_EST_HEIGHT;
  const geo = trayMenuGeometry(trayMenuAnchor, windowW, initialH);

  const w = ensureTrayMenuWin();
  if (!w || w.isDestroyed()) return;

  trayMenuOpen = true;
  applyTrayBounds(w, geo);
  trayMenuPendingGeo = geo;

  trayMenuShowPending = true;
  trayMenuShowFallback = setTimeout(() => {
    trayMenuShowFallback = null;
    if (trayMenuShowPending) revealTrayMenuWin();
  }, 450);

  if (trayMenuLoaded) {
    w.webContents.send('tray-menu-state', { ...buildTrayMenuState(true), prepareReveal: true });
  }
}

function hideCustomTrayMenu() {
  if (trayMenuHideTimer) { clearTimeout(trayMenuHideTimer); trayMenuHideTimer = null; }
  if (trayMenuShowFallback) { clearTimeout(trayMenuShowFallback); trayMenuShowFallback = null; }
  if (trayMenuPrewarmTimer) { clearTimeout(trayMenuPrewarmTimer); trayMenuPrewarmTimer = null; }
  trayMenuShowPending = false;
  trayMenuPendingGeo = null;
  trayMenuOpen = false;
  const menuWin = trayMenuWin;
  trayMenuWin = null;
  trayMenuLoaded = false;
  if (menuWin && !menuWin.isDestroyed()) {
    try { menuWin.destroy(); } catch (_) { /* ignore */ }
  }
  schedulePrewarmTrayMenuWin();
}

function updateCustomTrayMenuState() {
  if (trayMenuWin && !trayMenuWin.isDestroyed()) {
    trayMenuWin.webContents.send('tray-menu-state', buildTrayMenuState(false));
  }
}

// Tooltip depends on the toggle hotkey, state on visibility/language/recents;
// both refresh together whenever settings may have changed either.
function refreshTrayMenu() {
  if (!tray) return;
  tray.setToolTip(formatTrayTooltip(resolveToggleHotkey(loadSettings().app && loadSettings().app.toggleHotkey)));
  updateCustomTrayMenuState();
}

function clearRecentFilesFromMain() {
  const current = loadSettings();
  const appSettings = { ...(current.app || {}), recentFiles: [], recentLabels: {} };
  saveSettings({ app: appSettings });
  syncRecentThumbEntries([]);
  updateCustomTrayMenuState();
  if (win && !win.isDestroyed()) {
    win.webContents.send('recent-files-cleared');
  }
}

function createTray() {
  if (tray) return;
  tray = new Tray(path.join(__dirname, 'assets', app.isPackaged ? 'icon.ico' : 'icon-dev.ico'));
  tray.setToolTip(formatTrayTooltip(resolveToggleHotkey(loadSettings().app && loadSettings().app.toggleHotkey)));
  try {
    ensureTrayMenuWin();
  } catch (err) {
    console.warn('[TRAY] Failed to prewarm tray menu window:', err && err.message);
  }

  if (process.platform === 'win32') {
    tray.on('right-click', (_event, bounds) => {
      trayRightClickSeq += 1;
      lastTrayRightClickAt = Date.now();
      if (trayMenuOpen && trayMenuWin && !trayMenuWin.isDestroyed() && trayMenuWin.isVisible()) {
        hideCustomTrayMenu();
      } else {
        showCustomTrayMenu(bounds);
      }
    });
  }

  tray.on('click', () => {
    // If the popup is open, closing it is the whole action; do not also toggle
    // the main window underneath.
    const menuWasOpen = trayMenuOpen;
    hideCustomTrayMenu();
    if (process.platform === 'win32') {
      const clickSeq = trayRightClickSeq;
      if (trayClickTimer) clearTimeout(trayClickTimer);
      trayClickTimer = setTimeout(() => {
        trayClickTimer = null;
        // A right-click can arrive before or after this deferred click.
        // Ignore both orderings so opening the menu cannot also toggle the
        // main window underneath it.
        if (menuWasOpen) return;
        if (trayRightClickSeq !== clickSeq || Date.now() - lastTrayRightClickAt < 400) return;
        if (trayMenuOpen) return;
        if (!win || win.isDestroyed()) return;
        if (isWindowShown()) hideToTray();
        else showFromTray();
      }, 120);
      return;
    }
    if (menuWasOpen) return;
    if (!win || win.isDestroyed()) return;
    if (isWindowShown()) hideToTray();
    else showFromTray();
  });

  tray.on('double-click', () => {
    hideCustomTrayMenu();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  });
}

// IPC for the custom tray menu window.
ipcMain.on('tray-menu-action', (event, action, payload) => {
  if (!trayMenuWin || trayMenuWin.isDestroyed() || event.sender !== trayMenuWin.webContents) return;
  hideCustomTrayMenu();

  if (action === 'quit') {
    isQuitting = true;
    quitRequested = true;
    quitCloseReadyReceived = false;
    app.quit();
    return;
  }
  if (action === 'show') {
    showFromTray();
    return;
  }
  if (action === 'hide') {
    hideToTray();
    return;
  }
  if (action === 'open-file') {
    showFromTray();
    void openMediaFileDialog().then((filePaths) => {
      if (win && !win.isDestroyed() && Array.isArray(filePaths)) {
        for (const filePath of filePaths) {
          win.webContents.send('open-file', filePath);
        }
      }
    }).catch(() => { /* dialog errors are non-fatal */ });
    return;
  }
  if (action === 'settings') {
    showFromTray();
    if (win && !win.isDestroyed()) win.webContents.send('open-settings');
    return;
  }
  if (action === 'about-modal') {
    showFromTray();
    if (win && !win.isDestroyed()) win.webContents.send('menu-action', { action: 'show-about' });
    return;
  }
  if (action === 'check-updates') {
    showFromTray();
    if (win && !win.isDestroyed()) win.webContents.send('menu-action', { action: 'check-updates' });
    return;
  }
  if (action === 'help-pin') {
    showTrayPinTip({ automatic: false });
    return;
  }
  if (action === 'help-shortcuts') {
    showFromTray();
    if (win && !win.isDestroyed()) win.webContents.send('menu-action', { action: 'show-shortcuts' });
    return;
  }
  if (action === 'help-star') { void starRepository().catch(console.error); return; }
  if (action === 'help-report-issue') { openTrayHelpUrl('issues'); return; }
  if (action === 'help-copy-diagnostics') {
    clipboard.writeText(formatDiagnosticInfo(getDiagnosticsSnapshot(), getUiLang()));
    return;
  }
  if (action === 'help-docs') { openTrayHelpUrl('docs'); return; }
  if (action === 'help-faq') { openTrayHelpUrl('faq'); return; }
  if (action === 'help-changelog') { openTrayHelpUrl('changelog'); return; }
  if (action === 'help-website') { openTrayHelpUrl('website'); return; }
  if (action === 'help-donate') { openTrayHelpUrl('donate'); return; }
  if (action === 'suite-app' && payload && payload.site) {
    // The payload crosses the sandbox, so it is not trusted: only web URLs
    // reach the system browser.
    try {
      const site = new URL(String(payload.site));
      if (site.protocol === 'https:' || site.protocol === 'http:') {
        void shell.openExternal(site.toString());
      }
    } catch (_) { /* anything that is not a URL is dropped */ }
    return;
  }
  if (action === 'suite-view-all') {
    void shell.openExternal('https://cybergems.org/#apps');
    return;
  }
  if (action === 'suite-home') {
    void shell.openExternal('https://cybergems.org');
    return;
  }
  if (action === 'open-recent' && payload && payload.path) {
    showFromTray();
    if (win && !win.isDestroyed()) {
      try {
        pathAllowlist.allowMediaFile(payload.path);
      } catch (_) { /* ignore */ }
      win.webContents.send('open-file', payload.path);
    }
    return;
  }
  if (action === 'clear-recent') {
    clearRecentFilesFromMain();
    return;
  }
});

ipcMain.on('tray-menu-hide', (event) => {
  if (!trayMenuWin || trayMenuWin.isDestroyed() || event.sender !== trayMenuWin.webContents) return;
  hideCustomTrayMenu();
});

ipcMain.on('tray-menu-ready', (event, rect) => {
  if (!trayMenuWin || trayMenuWin.isDestroyed() || event.sender !== trayMenuWin.webContents) return;
  if (rect && rect.height) {
    const windowW = TRAY_MENU_WINDOW_WIDTH;
    const isMain = rect.view === 'main' || !rect.view;
    const desiredH = isMain
      ? Math.min(Math.max(rect.height, 350), 750)
      : Math.min(Math.max(rect.height, mainViewHeight), 750);
    if (isMain) {
      mainViewHeight = desiredH;
      lastTrayMenuHeight = desiredH;
    }
    if (trayMenuAnchor) {
      const geo = trayMenuGeometry(trayMenuAnchor, windowW, desiredH);
      trayMenuPendingGeo = geo;
      if (trayMenuShowPending && rect.prepared) {
        revealTrayMenuWin();
        return;
      }
      if (trayMenuWin.isVisible()) {
        applyTrayBounds(trayMenuWin, geo);
      }
    }
  } else if (trayMenuShowPending && rect && rect.prepared) {
    revealTrayMenuWin();
  }
});

ipcMain.on('tray-menu-request-state', (event) => {
  if (!trayMenuWin || trayMenuWin.isDestroyed() || event.sender !== trayMenuWin.webContents) return;
  event.reply('tray-menu-state', buildTrayMenuState(false));
});

// ── Global toggle hotkey ─────────────────────────────────────────────
// When the user sets an accelerator (e.g. "Alt+Shift+V") we register it globally
// so CyberViewer can be shown/hidden from anywhere. "disabled" (or a resolved
// empty value) unregisters the shortcut. Missing/blank settings use Alt+Shift+V.
function applyToggleHotkey(accelerator) {
  try { globalShortcut.unregisterAll(); } catch (_) { /* not registered yet */ }
  const acc = resolveToggleHotkey(accelerator);
  if (!acc) return { success: true }; // disabled by design
  try {
    globalShortcut.register(acc, () => {
      if (!win || win.isDestroyed()) return;
      if (isWindowShown()) hideToTray();
      else showFromTray();
    });
    if (!globalShortcut.isRegistered(acc)) {
      return { success: false, error: 'accelerator-in-use' };
    }
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message || 'invalid-accelerator' };
  }
}

app.on('will-quit', () => {
  try { globalShortcut.unregisterAll(); } catch (_) { /* nothing registered */ }
  destroyTrayPinTipWin();
  destroyVideoPreviewWindow();
});

// ── Standalone tray pin tip window ───────────────────────────────────
let trayPinTipWin = null;
let trayPinTipLoad = null;
let trayPinTipShowPending = false;
let trayPinTipShowFallback = null;
let trayPinTipAutomatic = false;
let trayPinTipLastHeight = TRAY_PIN_TIP_HEIGHT;

function trayPinTipWorkArea() {
  let trayBounds = null;
  try { trayBounds = tray && !tray.isDestroyed() ? tray.getBounds() : null; } catch (_) { trayBounds = null; }
  let cursor = null;
  try { cursor = screen.getCursorScreenPoint(); } catch (_) { cursor = null; }
  const anchor = pickTrayPinTipAnchor(trayBounds, cursor);
  try {
    const display = anchor ? screen.getDisplayNearestPoint(anchor) : screen.getPrimaryDisplay();
    return display.workArea;
  } catch (_) {
    return screen.getPrimaryDisplay().workArea;
  }
}

function buildTrayPinTipState() {
  return {
    lang: getUiLang(),
    theme: appearanceThemeName(),
    accent: appearanceAccent(),
    automatic: trayPinTipAutomatic
  };
}

// The 44 px transparent bleed only carries the card shadow. Electron hit-tests
// the whole window, so the bleed would block the tray icons below the card.
// Watch the cursor while the tip is visible: inside the card the tip takes the
// mouse, outside clicks pass through to the windows below.
const PIN_TIP_BLEED = 44;
let pinTipHoverTimer = null;
let pinTipInteractive = false;

function stopPinTipHoverWatch() {
  if (pinTipHoverTimer) { clearInterval(pinTipHoverTimer); pinTipHoverTimer = null; }
  pinTipInteractive = false;
}

function updatePinTipHover() {
  const win = trayPinTipWin;
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  const b = win.getBounds();
  const p = screen.getCursorScreenPoint();
  const inside =
    p.x >= b.x + PIN_TIP_BLEED && p.x <= b.x + b.width - PIN_TIP_BLEED &&
    p.y >= b.y + PIN_TIP_BLEED && p.y <= b.y + b.height - PIN_TIP_BLEED;
  if (inside === pinTipInteractive) return;
  pinTipInteractive = inside;
  win.setIgnoreMouseEvents(!inside, { forward: true });
}

function startPinTipHoverWatch(win) {
  const target = win || trayPinTipWin;
  if (!target || target.isDestroyed()) return;
  pinTipInteractive = false;
  target.setIgnoreMouseEvents(true, { forward: true });
  if (!pinTipHoverTimer) pinTipHoverTimer = setInterval(updatePinTipHover, 60);
}

function destroyTrayPinTipWin() {
  stopPinTipHoverWatch();
  if (trayPinTipShowFallback) { clearTimeout(trayPinTipShowFallback); trayPinTipShowFallback = null; }
  if (trayPinTipLoad) {
    try { trayPinTipLoad.cancel(); } catch (_) { /* ignore */ }
    trayPinTipLoad = null;
  }
  trayPinTipShowPending = false;
  const tipWin = trayPinTipWin;
  trayPinTipWin = null;
  if (tipWin && !tipWin.isDestroyed()) {
    try { tipWin.destroy(); } catch (_) { /* ignore */ }
  }
}

function revealTrayPinTipWin(height) {
  if (!trayPinTipWin || trayPinTipWin.isDestroyed()) return;
  if (trayPinTipShowFallback) { clearTimeout(trayPinTipShowFallback); trayPinTipShowFallback = null; }
  trayPinTipShowPending = false;
  const geo = computeTrayPinTipBounds(trayPinTipWorkArea(), height);
  applyTrayBounds(trayPinTipWin, geo);
  if (!trayPinTipWin.isVisible()) {
    startPinTipHoverWatch(trayPinTipWin);
    trayPinTipWin.showInactive();
  }
}

function showTrayPinTip({ automatic = false } = {}) {
  const isAuto = Boolean(automatic);
  if (isAuto) {
    const current = loadSettings();
    if (current.app && current.app.hasSeenTrayPinTip === true) return;
  }

  trayPinTipAutomatic = isAuto;
  destroyTrayPinTipWin();

  const initialBounds = computeTrayPinTipBounds(trayPinTipWorkArea(), trayPinTipLastHeight);
  const tipWin = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    x: initialBounds.x,
    y: initialBounds.y,
    show: false,
    frame: false,
    thickFrame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'tray-pin-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  trayPinTipWin = tipWin;
  tipWin.setIgnoreMouseEvents(true, { forward: true });

  tipWin.setAlwaysOnTop(true, 'pop-up-menu');
  lockWindowNavigation(tipWin);
  applyTrayBounds(tipWin, initialBounds);

  const loading = loadTrayMenuDocument(tipWin, path.join(__dirname, 'tray-pin-tip.html'), error => {
    console.error('[PIN-TIP] the tray pin tip failed to load:', error);
  }, { theme: appearanceThemeName(), accent: appearanceAccent() });
  trayPinTipLoad = loading;
  void loading.done.then(() => { if (trayPinTipLoad === loading) trayPinTipLoad = null; });

  tipWin.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    console.error('[PIN-TIP] tray pin tip renderer gone:', details.reason);
    if (!tipWin.isDestroyed()) tipWin.destroy();
  });

  tipWin.on('closed', () => {
    if (trayPinTipWin === tipWin) {
      stopPinTipHoverWatch();
      trayPinTipWin = null;
      trayPinTipShowPending = false;
    }
  });

  tipWin.webContents.once('did-finish-load', () => {
    if (trayPinTipWin !== tipWin || tipWin.isDestroyed()) return;
    tipWin.webContents.send('tray-pin-tip-state', buildTrayPinTipState());
  });

  trayPinTipShowPending = true;
  trayPinTipShowFallback = setTimeout(() => {
    trayPinTipShowFallback = null;
    if (trayPinTipShowPending) revealTrayPinTipWin(trayPinTipLastHeight);
  }, 450);
}

function refreshTrayPinTip() {
  if (!trayPinTipWin || trayPinTipWin.isDestroyed()) return;
  trayPinTipWin.webContents.send('tray-pin-tip-state', buildTrayPinTipState());
}

function persistTrayPinTipDismissal(dontShow) {
  const current = loadSettings();
  const alreadyDismissed = Boolean(current.app && current.app.hasSeenTrayPinTip);
  if (!shouldRememberDismissal(trayPinTipAutomatic, dontShow, alreadyDismissed)) return;
  saveSettings({ app: { ...(current.app || {}), hasSeenTrayPinTip: true } });
  if (win && !win.isDestroyed()) {
    win.webContents.send('tray-pin-tip-dismissed');
  }
}

ipcMain.handle('tray-pin-tip:show', (_event, options) => {
  showTrayPinTip({ automatic: Boolean(options && options.automatic) });
  return true;
});

ipcMain.on('tray-pin-tip:request-state', (event) => {
  if (!trayPinTipWin || trayPinTipWin.isDestroyed() || event.sender !== trayPinTipWin.webContents) return;
  event.reply('tray-pin-tip-state', buildTrayPinTipState());
});

ipcMain.on('tray-pin-tip:resize', (event, height) => {
  if (!trayPinTipWin || trayPinTipWin.isDestroyed() || event.sender !== trayPinTipWin.webContents) return;
  const resolved = resolvePinTipHeight(height);
  trayPinTipLastHeight = resolved;
  if (trayPinTipShowPending) {
    revealTrayPinTipWin(resolved);
    return;
  }
  applyTrayBounds(trayPinTipWin, computeTrayPinTipBounds(trayPinTipWorkArea(), resolved));
});

ipcMain.handle('tray-pin-tip:dismiss', (event, dontShow) => {
  if (!trayPinTipWin || trayPinTipWin.isDestroyed() || event.sender !== trayPinTipWin.webContents) return false;
  persistTrayPinTipDismissal(dontShow);
  destroyTrayPinTipWin();
  return true;
});

ipcMain.handle('tray-pin-tip:open-settings', async (event, dontShow) => {
  if (!trayPinTipWin || trayPinTipWin.isDestroyed() || event.sender !== trayPinTipWin.webContents) {
    return { success: false };
  }
  persistTrayPinTipDismissal(dontShow);
  try {
    const result = await openTaskbarIconSettings();
    if (result && result.success === false) return result;
    destroyTrayPinTipWin();
    return result || { success: true };
  } catch (error) {
    console.error('Failed to open Windows tray icon settings:', error);
    return { success: false, error: error && error.message ? error.message : String(error) };
  }
});

ipcMain.handle('open-taskbar-settings', async () => {
  try {
    return await openTaskbarIconSettings();
  } catch (error) {
    console.error('Failed to open Windows tray icon settings:', error);
    return { success: false, error: error && error.message ? error.message : String(error) };
  }
});

// ── IPC ──
ipcMain.on('win-minimize', (event) => { if (isMainRenderer(event)) win.minimize(); });
ipcMain.on('win-maximize', (event) => {
  if (!isMainRenderer(event) || !win || win.isDestroyed()) return;
  // Leave exclusive fullscreen before toggle maximize/restore
  if (typeof win.isFullScreen === 'function' && win.isFullScreen()) {
    win.setFullScreen(false);
  }
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('win-close', (event) => { if (isMainRenderer(event)) win.close(); });
ipcMain.on('workspace-ready', event => {
  if (!win || event.sender !== win.webContents) return;
  workspaceReady = true;
  forwardOpenPaths([]);
});
// Retry the quit a few times. The renderer's beforeunload prevention can abort
// the quit cycle that is in flight even after the renderer acknowledged the
// close (workspace-close-ready). By the time it acknowledged, the renderer had
// already allowed unload, so a fresh quit started once the prevention notice
// was processed goes through cleanly.
function scheduleQuitRetry(attempt = 0) {
  if (!win || win.isDestroyed()) return;
  app.quit();
  if (attempt >= 5) return;
  setTimeout(() => {
    if (win && !win.isDestroyed()) scheduleQuitRetry(attempt + 1);
  }, 250);
}

ipcMain.on('workspace-close-ready', event => {
  if (!win || event.sender !== win.webContents || workspaceCloseApproved) return;
  workspaceCloseApproved = true;
  quitCloseReadyReceived = true;
  if (quitRevealTimer) { clearTimeout(quitRevealTimer); quitRevealTimer = null; }
  isQuitting = true;
  quitRequested = true;
  scheduleQuitRetry();
});
ipcMain.handle('session:load', () => {
  const hasPendingOpen = pendingOpenPaths.length > 0;
  const forceSidebarClosed = !instanceHasInitialFile;
  ipcCounters.count('session:load');
  if (!loadSettings().app.restoreSession) return { ok: true, session: { version: 1, activeId: null, tabs: [] }, hasPendingOpen, forceSidebarClosed };
  const result = sessionStore.read();
  result.session.tabs = result.session.tabs.map(tab => {
    // Inactive paths are validated only when activated. An offline network
    // folder must not stall restoration of every other tab.
    const draftPath = tab.draftId ? sessionStore.draftPath(tab.draftId) : null;
    if (draftPath) pathAllowlist.allow(draftPath);
    return { ...tab, draftPath };
  });
  return { ...result, hasPendingOpen, forceSidebarClosed };
});
ipcMain.handle('session:save', (_event, snapshot) => {
  ipcCounters.count('session:save');
  if (!loadSettings().app.restoreSession) return { ok: false, error: 'SESSION_DISABLED' };
  try { sessionStore.write(snapshot); return { ok: true }; }
  catch (error) { console.error('Unable to save session:', error); return { ok: false, error: error.message }; }
});
ipcMain.handle('session:save-draft', (_event, base64) => {
  ipcCounters.count('session:save-draft');
  if (!loadSettings().app.restoreSession) return { ok: false, error: 'SESSION_DISABLED' };
  try { return { ok: true, id: sessionStore.saveDraft(base64) }; }
  catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('session:clear', () => {
  ipcCounters.count('session:clear');
  try { sessionStore.clear(); return { ok: true }; }
  catch (error) { return { ok: false, error: error.message }; }
});

// ── First-close choice (CyberNotes pattern) ──
// The renderer asks after the window's close event was intercepted. "remember"
// persists the choice (closeChoiceMade + closeToTray) so future closes act
// silently; without it the dialog asks again on the next close.
ipcMain.handle('first-close-choice', (_e, action, remember) => {
  if (action !== 'tray' && action !== 'quit') return false;
  if (remember) {
    const app = Object.assign({}, loadSettings().app, {
      closeChoiceMade: true,
      closeToTray: action === 'tray'
    });
    saveSettings({ app });
  }

  if (action === 'tray') {
    // Hiding needs the tray icon to exist so the window can be brought back
    if (!tray) createTray();
    hideToTray();
    return true;
  }
  isQuitting = true;
  quitRequested = true;
  quitCloseReadyReceived = false;
  app.quit();
  return true;
});
ipcMain.on('win-devtools', (event) => {
  if (!isMainRenderer(event)) return;
  // DevTools only outside packaged builds
  if (!app.isPackaged && win && !win.isDestroyed()) {
    win.webContents.openDevTools();
  }
});

ipcMain.handle('youtube:open', async (event, id, value, bounds) => {
  if (!youtubePlayer?.accepts(event)) return { ok: false };
  try { return { ok: await youtubePlayer.open(id, value, bounds) }; }
  catch (_) { return { ok: false }; }
});
ipcMain.on('youtube:resize', (event, id, bounds) => {
  if (!youtubePlayer?.accepts(event)) { event.returnValue = false; return; }
  event.returnValue = youtubePlayer.resize(id, bounds);
});
ipcMain.on('youtube:command', (event, id, value) => { if (youtubePlayer?.accepts(event)) youtubePlayer.command(id, value); });
ipcMain.on('youtube:close', (event, id) => { if (youtubePlayer?.accepts(event)) youtubePlayer.close(id); });
ipcMain.on('youtube:state', (event, value) => youtubePlayer?.report(event, value));

ipcMain.handle('youtube:metadata', async (event, value) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame) return { ok: false };
  const source = parseYouTubeSource(typeof value === 'string' ? value : value?.url);
  if (!source) return { ok: false };
  const metadata = await youtubeMetadata.get(source);
  if (!metadata) return { ok: false };
  return { ok: true, title: metadata.title, thumbnailUrl: metadata.thumbnailUrl || '' };
});

ipcMain.handle('tabs:native-context-menu', (event, items) => {
  if (!youtubePlayer?.accepts(event) || !Array.isArray(items) ||
    items.length < 1 || items.length > 12) return null;
  const win = BrowserWindow.fromWebContents(event.sender);
  const validItem = item => {
    if (!item) return false;
    if (item.type === 'separator') return true;
    if (item.type !== 'normal' || typeof item.label !== 'string' || !item.label || item.label.length > 160) return false;
    if (item.shortcut !== undefined && !['Ctrl+W', 'Ctrl+Shift+T', 'Ctrl+O', 'Alt+O'].includes(item.shortcut)) return false;
    return item.icon == null || (typeof item.icon === 'string' && item.icon.length <= 12000 &&
      /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.icon));
  };
  if (!win || !items.every(validItem)) return null;
  return new Promise(resolve => {
    let selected = null;
    const template = items.map((item, index) => item.type === 'separator' ? { type: 'separator' } : {
      label: item.label, enabled: item.enabled !== false,
      accelerator: item.shortcut, registerAccelerator: false,
      icon: item.icon ? nativeImage.createFromDataURL(item.icon) : undefined,
      click: () => { selected = index; }
    });
    Menu.buildFromTemplate(template).popup({ window: win, callback: () => resolve(selected) });
  });
});

ipcMain.handle('win-set-fullscreen', (event, flag) => {
  if (!win || win.isDestroyed()) return false;
  const want = !!flag;
  try {
    if (win.isFullScreen() === want) return want;
    win.setFullScreen(want);
    return win.isFullScreen();
  } catch (e) {
    console.error('setFullScreen failed:', e);
    return false;
  }
});

ipcMain.handle('win-is-fullscreen', () => {
  if (!win || win.isDestroyed()) return false;
  try {
    return !!win.isFullScreen();
  } catch (_) {
    return false;
  }
});

ipcMain.handle('win-pointer-position', (event) => {
  const target = BrowserWindow.fromWebContents(event.sender);
  if (!target || target !== win || target.isDestroyed()) return null;
  const pointer = screen.getCursorScreenPoint();
  const content = target.getContentBounds();
  return {
    x: pointer.x - content.x,
    y: pointer.y - content.y,
    screenX: pointer.x,
    screenY: pointer.y,
    visible: target.isVisible() && !target.isMinimized(),
    focused: target.isFocused() && target.isVisible() && !target.isMinimized()
  };
});

function getLastOpenDirectory() {
  const settings = loadSettings();
  const dir = settings.app && settings.app.lastOpenDir;
  if (typeof dir !== 'string' || !dir) return '';
  try {
    return fs.statSync(dir).isDirectory() ? dir : '';
  } catch (_) {
    return '';
  }
}

function rememberOpenDirectory(dirPath) {
  if (typeof dirPath !== 'string' || !dirPath) return;
  try {
    if (!fs.statSync(dirPath).isDirectory()) return;
  } catch (_) {
    return;
  }
  saveSettings({ app: { lastOpenDir: dirPath } });
}

// Shared by the renderer's open dialog IPC and the tray "Open file..." item.
// Returns the selected media paths, or null when the dialog was canceled.
async function openMediaFileDialog() {
  const lang = getUiLang();
  const options = {
    title: tMenu('dialog_open_title', lang),
    filters: [
      {
        name: tMenu('dialog_open_filter_media', lang),
        extensions: [...MEDIA_EXTS].map(ext => ext.slice(1))
      },
      { name: tMenu('dialog_open_filter_all', lang), extensions: ['*'] }
    ],
    properties: ['openFile', 'multiSelections']
  };
  const lastDir = getLastOpenDirectory();
  if (lastDir) options.defaultPath = lastDir;
  const result = await dialog.showOpenDialog(win, options);
  if (result.canceled || !result.filePaths.length) return null;
  for (const filePath of result.filePaths) pathAllowlist.allowMediaFile(filePath);
  rememberOpenDirectory(path.dirname(result.filePaths[0]));
  return result.filePaths;
}

ipcMain.handle('open-file-dialog', async () => {
  return openMediaFileDialog();
});

/**
 * Resolve first image in a directory (natural sort) and allowlist it.
 * @param {string} dirPath
 * @returns {Promise<{ok:boolean, path?:string, dir?:string, count?:number, empty?:boolean, error?:string}>}
 */
async function resolveFirstImageInDir(dirPath) {
  try {
    const dir = path.resolve(dirPath);
    let st;
    try {
      st = await fs.promises.stat(dir);
    } catch (_) {
      return { ok: false, error: 'NOT_FOUND' };
    }
    if (!st.isDirectory()) return { ok: false, error: 'NOT_DIR' };

    const files = await fs.promises.readdir(dir);
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const imageNames = files
      .filter((f) => MEDIA_EXTS.has(path.extname(f).toLowerCase()))
      .sort((a, b) => collator.compare(a, b));

    if (!imageNames.length) {
      return { ok: false, empty: true, dir };
    }

    for (const name of imageNames) {
      const fullPath = path.resolve(dir, name);
      try {
        const fst = await fs.promises.stat(fullPath);
        if (!fst.isFile()) continue;
        const allowed = pathAllowlist.allowMediaFile(fullPath);
        if (!allowed) continue;
        return { ok: true, path: allowed, dir, count: imageNames.length };
      } catch (_) { /* skip */ }
    }
    return { ok: false, empty: true, dir };
  } catch (e) {
    console.error('resolveFirstImageInDir failed:', e);
    return { ok: false, error: e.message || 'OPEN_FOLDER_FAILED' };
  }
}

/**
 * Pick a folder, find the first image (natural sort), allowlist it, return its path.
 * Renderer then uses existing scan-folder from that image.
 */
ipcMain.handle('open-folder-dialog', async () => {
  const lang = getUiLang();
  const options = {
    title: tMenu('dialog_open_folder_title', lang),
    properties: ['openDirectory']
  };
  const lastDir = getLastOpenDirectory();
  if (lastDir) options.defaultPath = lastDir;
  const result = await dialog.showOpenDialog(win, options);
  if (result.canceled || !result.filePaths.length) {
    return { ok: false, canceled: true };
  }
  rememberOpenDirectory(result.filePaths[0]);
  return resolveFirstImageInDir(result.filePaths[0]);
});

/** Open a known folder path (recent folders) without a dialog. */
ipcMain.handle('open-folder-path', async (event, dirPath) => {
  if (!dirPath || typeof dirPath !== 'string') {
    return { ok: false, error: 'BAD_PATH' };
  }
  // This handler exists for the recent-folders list, so only those paths are
  // accepted: an arbitrary path from the renderer would enumerate any folder.
  const recentFolders = loadSettings().app.recentFolders;
  const known = Array.isArray(recentFolders) && recentFolders.some(item => sameFsPath(item, dirPath));
  if (!known) {
    return { ok: false, error: 'BAD_PATH' };
  }
  return resolveFirstImageInDir(dirPath);
});

// ── File association status (read-only) ──
// Windows 8+ protects the per-extension UserChoice hash, so an app cannot SET
// defaults programmatically; it can only read what the user chose and hand
// them to the right Settings page. Resolution order: the FileExts UserChoice
// wins over the legacy Classes default value written by the installer.
const FILE_ASSOCIATION_TYPES = [
  { ext: '.jpg', progid: 'CyberViewer.jpg', group: 'image' },
  { ext: '.jpeg', progid: 'CyberViewer.jpg', group: 'image' },
  { ext: '.png', progid: 'CyberViewer.png', group: 'image' },
  { ext: '.gif', progid: 'CyberViewer.gif', group: 'image' },
  { ext: '.webp', progid: 'CyberViewer.webp', group: 'image' },
  { ext: '.bmp', progid: 'CyberViewer.bmp', group: 'image' },
  { ext: '.tif', progid: 'CyberViewer.tiff', group: 'image' },
  { ext: '.tiff', progid: 'CyberViewer.tiff', group: 'image' },
  { ext: '.ico', progid: 'CyberViewer.ico', group: 'image' },
  { ext: '.avif', progid: 'CyberViewer.avif', group: 'image' },
  { ext: '.mp4', progid: 'CyberViewer.video', group: 'video' },
  { ext: '.m4v', progid: 'CyberViewer.video', group: 'video' },
  { ext: '.webm', progid: 'CyberViewer.video', group: 'video' },
  { ext: '.mov', progid: 'CyberViewer.video', group: 'video' },
  { ext: '.mkv', progid: 'CyberViewer.video', group: 'video' },
  { ext: '.mp3', progid: 'CyberViewer.audio', group: 'audio' },
  { ext: '.wav', progid: 'CyberViewer.audio', group: 'audio' },
  { ext: '.flac', progid: 'CyberViewer.audio', group: 'audio' },
  { ext: '.ogg', progid: 'CyberViewer.audio', group: 'audio' },
  { ext: '.oga', progid: 'CyberViewer.audio', group: 'audio' },
  { ext: '.opus', progid: 'CyberViewer.audio', group: 'audio' },
  { ext: '.aac', progid: 'CyberViewer.audio', group: 'audio' },
  { ext: '.m4a', progid: 'CyberViewer.audio', group: 'audio' }
];

function regQueryStringValue(key, valueName) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    const args = valueName === '' ? ['query', key, '/ve'] : ['query', key, '/v', valueName];
    execFile('reg', args, { windowsHide: true }, (error, stdout) => {
      if (error || !stdout) return resolve(null);
      const match = stdout.match(/REG(?:_SZ|_EXPAND_SZ)\s+(\S.*)$/m);
      resolve(match ? match[1].trim() : null);
    });
  });
}

ipcMain.handle('get-file-associations', async () => {
  return Promise.all(FILE_ASSOCIATION_TYPES.map(async ({ ext, progid, group }) => {
    const [userChoice, classDefault] = await Promise.all([
      regQueryStringValue(`HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${ext}`, 'ProgId'),
      regQueryStringValue(`HKCU\\Software\\Classes\\${ext}`, '')
    ]);
    const current = userChoice || classDefault || '';
    return {
      ext,
      group,
      status: current === progid ? 'default' : (current ? 'other' : 'unset'),
      current
    };
  }));
});

ipcMain.handle('get-settings', () => {
  const settings = loadSettings();
  // Manual launch (opened from the icon/shortcut without a file argument) always
  // starts with the sidebar closed, ignoring the state persisted from the previous
  // session. Instances launched to open an image keep their own startup behavior.
  if (!instanceHasInitialFile && settings.app) {
    settings.app.sidebarOpen = false;
  }
  return settings;
});
ipcMain.handle('get-version', () => app.getVersion());
// Diagnostics snapshot for the About modal's copy button (CyberFeeds pattern)
function getDiagnosticsSnapshot() {
  return {
    app: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    osType: os.type(),
    portable: isPortableBuild()
  };
}
ipcMain.handle('get-diagnostics', () => getDiagnosticsSnapshot());
ipcMain.handle('copy-diagnostics', () => {
  clipboard.writeText(formatDiagnosticInfo(getDiagnosticsSnapshot(), getUiLang()));
  return true;
});
ipcMain.handle('open-data-folder', async () => {
  try {
    const dataPath = app.getPath('userData');
    const error = await shell.openPath(dataPath);
    return error ? { ok: false, error } : { ok: true, path: dataPath };
  } catch (e) {
    console.error('Error abriendo la carpeta de datos:', e);
    return { ok: false, error: e.message || 'OPEN_DATA_FOLDER_FAILED' };
  }
});
ipcMain.handle('show-save-dialog', async (event, options) => {
  const result = await dialog.showSaveDialog(win, options);
  if (!result.canceled && result.filePath) {
    // Grant only the chosen destination, never every sibling in its folder.
    pathAllowlist.allowFile(result.filePath);
    if (!path.extname(result.filePath)) pathAllowlist.allowFile(result.filePath + '.png');
  }
  return result;
});

const SETTINGS_BACKUP_MAX_BYTES = 2 * 1024 * 1024;

ipcMain.handle('settings:export-backup', async (_event, appSettings) => {
  const lang = getUiLang();
  const result = await dialog.showSaveDialog(win, {
    title: tMenu('dialog_export_settings_title', lang),
    defaultPath: 'CyberViewer-settings.json',
    filters: [
      { name: tMenu('dialog_settings_filter', lang), extensions: ['json'] },
      { name: tMenu('dialog_save_filter_all', lang), extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    const current = loadSettings();
    const appData = (appSettings && typeof appSettings === 'object')
      ? { ...current.app, ...appSettings }
      : current.app;
    const backup = buildBackup(appData, { appVersion: app.getVersion() });
    fs.writeFileSync(result.filePath, JSON.stringify(backup, null, 2), 'utf8');
    return { ok: true, path: result.filePath };
  } catch (e) {
    return { ok: false, error: e.message || 'WRITE_FAILED' };
  }
});

ipcMain.handle('settings:import-backup', async () => {
  const lang = getUiLang();
  const result = await dialog.showOpenDialog(win, {
    title: tMenu('dialog_import_settings_title', lang),
    filters: [
      { name: tMenu('dialog_settings_filter', lang), extensions: ['json'] },
      { name: tMenu('dialog_open_filter_all', lang), extensions: ['*'] }
    ],
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
  const filePath = result.filePaths[0];
  try {
    const st = await fs.promises.stat(filePath);
    if (!st.isFile() || st.size > SETTINGS_BACKUP_MAX_BYTES) {
      return { ok: false, error: 'INVALID_FILE' };
    }
    const raw = await fs.promises.readFile(filePath, 'utf8');
    const parsed = parseBackup(raw);
    if (!parsed.ok) return parsed;
    return { ok: true, settings: parsed.settings, favorites: parsed.favorites };
  } catch (e) {
    return { ok: false, error: e.message || 'READ_FAILED' };
  }
});

// ── Automatic scheduled backups ──
// Mirrors the CyberFeeds auto-backup model, hardened with the shared, sanitized
// backup format, corruption-flagged listings, and a safety snapshot taken
// before every restore so a restore is always reversible.

const AUTO_BACKUP_MAX_READ_BYTES = 2 * 1024 * 1024;

let autoBackupTimer = null;
let isAutoBackingUp = false;

function getDefaultBackupDirectory() {
  return path.join(app.getPath('userData'), 'backups');
}

/** Custom directory when configured and usable, otherwise the default one. */
function getResolvedBackupDirectory() {
  const settings = loadSettings();
  const custom = autoBackup.pickAutoBackupSettings(settings.app.autoBackup).customPath;
  if (custom) {
    try {
      if (!fs.existsSync(custom)) fs.mkdirSync(custom, { recursive: true });
      return custom;
    } catch (err) {
      console.error('[AutoBackup] Custom backup path unusable, using default:', err);
    }
  }
  const defaultDir = getDefaultBackupDirectory();
  try {
    if (!fs.existsSync(defaultDir)) fs.mkdirSync(defaultDir, { recursive: true });
  } catch (err) {
    console.error('[AutoBackup] Error creating default backup directory:', err);
  }
  return defaultDir;
}

function readBackupEntry(dir, filename) {
  let stats;
  try {
    stats = fs.statSync(path.join(dir, filename));
  } catch (_) {
    return null;
  }
  const info = autoBackup.makeBackupInfo(dir, filename, stats);
  // Flag unreadable/oversized/corrupt files so the UI can disable their restore.
  info.valid = true;
  if (stats.size > AUTO_BACKUP_MAX_READ_BYTES) {
    info.valid = false;
  } else {
    try {
      info.valid = parseBackup(fs.readFileSync(path.join(dir, filename), 'utf-8')).ok;
    } catch (_) {
      info.valid = false;
    }
  }
  return info;
}

async function performAutoBackup(trigger = 'manual', opts = {}) {
  if (isAutoBackingUp) return { ok: false, error: 'Backup in progress' };
  isAutoBackingUp = true;
  try {
    const settings = loadSettings();
    const ab = autoBackup.pickAutoBackupSettings(settings.app.autoBackup);
    const targetDir = getResolvedBackupDirectory();
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

    const filename0 = autoBackup.formatBackupFilename(new Date());
    let finalPath = path.join(targetDir, filename0);
    // Filenames have second resolution: wait for the next second if a backup
    // already owns this name (e.g. a safety snapshot right after a manual run).
    for (let attempt = 0; attempt < 5 && fs.existsSync(finalPath); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      finalPath = path.join(targetDir, autoBackup.formatBackupFilename(new Date()));
    }
    if (fs.existsSync(finalPath)) return { ok: false, error: 'FILENAME_COLLISION' };
    const filename = path.basename(finalPath);
    const tmpPath = path.join(targetDir, `${filename}.tmp`);

    const data = buildBackup(settings.app, { appVersion: app.getVersion() });
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, finalPath);

    const updatedSettings = {
      ...settings,
      app: {
        ...settings.app,
        autoBackup: { ...ab, lastBackupTime: Date.now() }
      }
    };
    saveSettings(updatedSettings);

    // Protected paths (e.g. the file being restored) survive this prune pass.
    const protectedPaths = new Set(Array.isArray(opts.keepPaths) ? opts.keepPaths.filter(Boolean) : []);
    pruneOldBackups(targetDir, ab.maxBackups, protectedPaths);

    console.log(`[AutoBackup] Backup completed (${trigger}): ${finalPath}`);
    return { ok: true, filePath: finalPath };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[AutoBackup] Error performing backup:', errorMsg);
    return { ok: false, error: errorMsg };
  } finally {
    isAutoBackingUp = false;
  }
}

function pruneOldBackups(dir, maxBackups, protectedPaths = new Set()) {
  try {
    if (!fs.existsSync(dir)) return;
    const files = fs.readdirSync(dir).filter(autoBackup.isBackupFilename);
    const entries = files
      .map((file) => {
        try {
          const stats = fs.statSync(path.join(dir, file));
          return autoBackup.makeBackupInfo(dir, file, stats);
        } catch (_) {
          return null;
        }
      })
      .filter(Boolean);
    const sorted = autoBackup.sortBackupsNewestFirst(entries);
    const toPrune = autoBackup.selectBackupsToPrune(sorted, maxBackups)
      .filter((item) => !protectedPaths.has(item.filePath));
    for (const item of toPrune) {
      try {
        fs.unlinkSync(item.filePath);
        console.log(`[AutoBackup] Pruned old backup file: ${item.filename}`);
      } catch (err) {
        console.error(`[AutoBackup] Failed to prune file ${item.filename}:`, err);
      }
    }
  } catch (err) {
    console.error('[AutoBackup] Error during backup pruning:', err);
  }
}

async function checkAndRunScheduledBackup(isStartup = false) {
  const settings = loadSettings();
  const now = Date.now();
  if (!autoBackup.shouldRunBackup(settings.app.autoBackup, now, isStartup)) return;
  await performAutoBackup(isStartup ? 'startup' : 'scheduled');
}

async function listAutoBackups() {
  try {
    const dir = getResolvedBackupDirectory();
    if (!fs.existsSync(dir)) return [];
    const files = fs.readdirSync(dir).filter(autoBackup.isBackupFilename);
    const list = files.map((file) => readBackupEntry(dir, file)).filter(Boolean);
    return autoBackup.sortBackupsNewestFirst(list);
  } catch (err) {
    console.error('[AutoBackup] Failed to list auto backups:', err);
    return [];
  }
}

/**
 * Restore an auto backup file. Before applying anything, a safety snapshot of
 * the current state is written; if that fails the restore is aborted so the
 * operation stays reversible. Returns parsed settings for the renderer to apply
 * through the same path as a manual import.
 */
async function restoreAutoBackup(filePath) {
  try {
    const dir = getResolvedBackupDirectory();
    if (!autoBackup.isPathInside(dir, filePath)) {
      return { ok: false, error: 'OUTSIDE_BACKUP_DIR' };
    }
    const st = await fs.promises.stat(filePath);
    if (!st.isFile() || st.size > AUTO_BACKUP_MAX_READ_BYTES) {
      return { ok: false, error: 'INVALID_FILE' };
    }
    const raw = await fs.promises.readFile(filePath, 'utf-8');
    const parsed = parseBackup(raw);
    if (!parsed.ok) return parsed;

    const safety = await performAutoBackup('pre-restore', { keepPaths: [filePath] });
    if (!safety.ok) return { ok: false, error: 'SAFETY_BACKUP_FAILED' };

    console.log(`[AutoBackup] Restoring backup: ${filePath}`);
    return { ok: true, settings: parsed.settings, favorites: parsed.favorites };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[AutoBackup] Error restoring backup:', msg);
    return { ok: false, error: msg };
  }
}

async function deleteAutoBackup(filePath) {
  try {
    const dir = getResolvedBackupDirectory();
    if (!autoBackup.isPathInside(dir, filePath)) {
      return { ok: false, error: 'OUTSIDE_BACKUP_DIR' };
    }
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[AutoBackup] Error deleting backup:', msg);
    return { ok: false, error: msg };
  }
}

function initAutoBackup() {
  rescheduleAutoBackup();
  // Startup check: give the window time to settle before writing files.
  setTimeout(() => {
    void checkAndRunScheduledBackup(true);
  }, 10000);
}

function rescheduleAutoBackup() {
  if (autoBackupTimer) {
    clearInterval(autoBackupTimer);
    autoBackupTimer = null;
  }
  // Hourly check; the frequency decision itself lives in shouldRunBackup.
  autoBackupTimer = setInterval(() => {
    void checkAndRunScheduledBackup(false);
  }, 60 * 60 * 1000);
}

ipcMain.handle('auto-backup:dir', async () => {
  const settings = loadSettings();
  const ab = autoBackup.pickAutoBackupSettings(settings.app.autoBackup);
  return { ok: true, dir: getResolvedBackupDirectory(), custom: !!ab.customPath };
});

ipcMain.handle('auto-backup:list', async () => {
  const list = await listAutoBackups();
  return { ok: true, backups: list, ...autoBackup.summarizeBackups(list) };
});

ipcMain.handle('auto-backup:run', async () => {
  return performAutoBackup('manual-trigger');
});

ipcMain.handle('auto-backup:pick-folder', async () => {
  const lang = getUiLang();
  const result = await dialog.showOpenDialog(win, {
    title: tMenu('dialog_backup_pick_folder_title', lang),
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
  return { ok: true, path: result.filePaths[0] };
});

ipcMain.handle('auto-backup:open-folder', async () => {
  const dir = getResolvedBackupDirectory();
  const error = await shell.openPath(dir);
  return error ? { ok: false, error } : { ok: true, dir };
});

ipcMain.handle('auto-backup:restore', async (_event, filePath) => {
  return restoreAutoBackup(filePath);
});

ipcMain.handle('auto-backup:delete', async (_event, filePath) => {
  return deleteAutoBackup(filePath);
});

// ── Print / PDF export (Chromium engine, no native deps) ──
// The renderer bakes the current image (rotation) to a PNG data URL, then
// asks the main process to render it in a hidden window and call the native
// print/PrintToPDF path. v1 is single-page fit; never upscales small images.

async function loadPrintWindow(html) {
  const printWin = new BrowserWindow({
    width: 800, height: 600, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
  });
  lockAuxiliaryWindow(printWin);

  // Do not put the whole image-backed HTML into a data: URL. Large photos become
  // huge base64 strings and can exceed Chromium URL limits, causing PDF export to
  // fail before printToPDF runs. A temporary file keeps the navigation URL small.
  const tmpHtmlPath = path.join(
    app.getPath('temp'),
    'cyberviewer-print-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.html'
  );
  try {
    fs.writeFileSync(tmpHtmlPath, html, 'utf8');
    await printWin.loadURL(pathToFileURL(tmpHtmlPath).toString());
    await printWin.webContents.executeJavaScript(`
      Promise.all(Array.from(document.images).map((img) => {
        if (img.complete && img.naturalWidth > 0) return true;
        return new Promise((resolve, reject) => {
          img.onload = () => resolve(true);
          img.onerror = () => reject(new Error('Image failed to load for print/PDF'));
        });
      }))
    `, true);
  } finally {
    try { fs.unlinkSync(tmpHtmlPath); } catch (_) { /* best-effort temp cleanup */ }
  }
  return printWin;
}

ipcMain.handle('export-image-pdf', async (event, { dataUrl, width, height, title, options }) => {
  try {
    if (!dataUrl) return { success: false, error: 'No image data' };

    // The destination always comes from the native dialog, never from the
    // renderer: it decides where a file is overwritten on disk.
    const lang = getUiLang();
    const t = menuI18n[lang] || menuI18n[languages.DEFAULT_LANGUAGE];
    const baseName = (title || 'image').replace(/[\\/:*?"<>|]/g, '_');
    const result = await dialog.showSaveDialog(win, {
      title: t.export_pdf || 'Export PDF',
      defaultPath: baseName + '.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    const targetPath = result.filePath;

    const printOpts = CVMedia.resolveExportOptions(options, width, height, 'pdf');
    const html = CVMedia.bakePrintHtml(dataUrl, width, height, title);
    const printWin = await loadPrintWindow(html);
    let pdfBuffer;
    try {
      pdfBuffer = await printWin.webContents.printToPDF(printOpts);
    } finally {
      if (!printWin.isDestroyed()) printWin.destroy();
    }

    const tmpPath = targetPath + '.cybertmp.' + Date.now();
    fs.writeFileSync(tmpPath, pdfBuffer);
    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
    fs.renameSync(tmpPath, targetPath);
    pathAllowlist.allow(targetPath);
    return { success: true, filePath: targetPath };
  } catch (e) {
    console.error('export-image-pdf error:', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('print-image', async (event, { dataUrl, width, height, title, options }) => {
  try {
    if (!dataUrl) return { success: false, error: 'No image data' };
    const printOpts = CVMedia.resolveExportOptions(options, width, height, 'print');
    const html = CVMedia.bakePrintHtml(dataUrl, width, height, title);
    const printWin = await loadPrintWindow(html);
    const printResult = await new Promise((resolve) => {
      printWin.webContents.print(printOpts, (success, failureReason) => {
        resolve({ success, failureReason });
      });
    });
    if (!printWin.isDestroyed()) printWin.destroy();
    if (!printResult.success && printResult.failureReason && printResult.failureReason !== 'canceled') {
      console.error('print-image failed:', printResult.failureReason);
      return { success: false, error: printResult.failureReason };
    }
    if (win && !win.isDestroyed()) win.focus();
    return { success: true };
  } catch (e) {
    console.error('print-image error:', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-monitors', () => {
  const lang = getUiLang();
  const primaryId = screen.getPrimaryDisplay().id;
  const primaryPrefix = tMenu('monitor_primary', lang);
  const monLabel = tMenu('monitor_label', lang);
  return screen.getAllDisplays().map((d) => ({
    id: d.id,
    label: `${d.id === primaryId ? primaryPrefix : ''}${monLabel.replace('{id}', String(d.id))}`,
    bounds: d.bounds
  }));
});

ipcMain.handle('to-media-url', (event, filePath) => {
  try {
    const abs = resolveAllowedPath(filePath);
    return toMediaUrl(abs);
  } catch (e) {
    return null;
  }
});

/** Register existing supported media files (widens allowlist to their parent dirs). */
ipcMain.handle('register-paths', (event, paths) => {
  try {
    if (!Array.isArray(paths)) return { success: false, registered: [] };
    const registered = [];
    const max = 5000;
    for (let i = 0; i < paths.length && registered.length < max; i++) {
      const p = paths[i];
      if (!p) continue;
      const abs = pathAllowlist.allowMediaFile(p);
      if (abs) registered.push(abs);
    }
    return { success: true, registered, count: registered.length };
  } catch (e) {
    return { success: false, error: e.message, registered: [] };
  }
});

/** Default directory for saving pasted images (no dialog). The directory is
    not allowlisted as a whole: save-image grants the exact target file when it
    writes a new pasted image there. Falls back to app data on error. */
ipcMain.handle('get-default-save-dir', () => {
  try {
    const dir = app.getPath('pictures');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
    return dir;
  } catch (e) {
    return app.getPath('userData');
  }
});

ipcMain.handle('scan-folder', async (event, filePath) => {
  try {
    const absFile = cleanFsPath(filePath);
    // Only scan neighbors of an existing supported media file.
    if (!isExistingMediaFile(absFile)) {
      return [];
    }
    pathAllowlist.allow(absFile);
    const dir = path.dirname(absFile);

    // withFileTypes returns Dirent entries whose isFile() needs no extra stat,
    // so we skip one syscall per directory entry vs the bare-name path.
    const dirents = await fs.promises.readdir(dir, { withFileTypes: true });
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

    const imageDirents = dirents
      .filter((d) => (d.isFile() || d.isSymbolicLink()) && MEDIA_EXTS.has(path.extname(d.name).toLowerCase()))
      .sort((a, b) => collator.compare(a.name, b.name));

    // Stat in parallel for sizes — the old serial await-per-file loop serialized N
    // syscalls on the main event loop; Promise.all fans them out via libuv's pool.
    const results = await Promise.all(imageDirents.map(async (d) => {
      const fullPath = path.resolve(dir, d.name);
      try {
        const stats = await fs.promises.stat(fullPath); // follows symlinks
        if (!stats.isFile()) return null;
        // The renderer orders these neighbors on its own (name, modified,
        // created, size, type), so ship the timestamps with the size.
        return {
          path: fullPath,
          size: stats.size,
          mtimeMs: stats.mtimeMs,
          birthtimeMs: stats.birthtimeMs
        };
      } catch (_) {
        return null; // skip unreadable
      }
    }));
    return results.filter(Boolean);
  } catch (e) {
    console.error('Error escaneando carpeta:', e);
    return [];
  }
});

const thumbCachePath = path.join(app.getPath('userData'), 'thumb_cache');
if (!fs.existsSync(thumbCachePath)) fs.mkdirSync(thumbCachePath, { recursive: true });
const localThumbInFlight = new Map();
let localThumbTmpCounter = 0;
pathAllowlist.allow(thumbCachePath);

// Recent thumbnails live in their own small directory, pruned to the active
// recent entries so old previews can never accumulate beside the main cache.
const recentThumbsPath = path.join(app.getPath('userData'), 'recent_thumbs');
if (!fs.existsSync(recentThumbsPath)) fs.mkdirSync(recentThumbsPath, { recursive: true });
pathAllowlist.allow(recentThumbsPath);
let recentThumbActiveKeys = new Set();
const recentThumbJobs = new Map();

function syncRecentThumbEntries(entries) {
  const list = (Array.isArray(entries) ? entries : [])
    .filter((entry) => typeof entry === 'string' && entry)
    .slice(0, 50);
  recentThumbActiveKeys = new Set(list.map(recentThumbEntryKey).filter(Boolean));
  return pruneRecentThumbs(recentThumbsPath, list);
}

function isMainRenderer(event) {
  return !!(win && !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame);
}

function isKnownRecentEntry(entry) {
  const key = recentThumbEntryKey(entry);
  if (!key) return false;
  if (recentThumbActiveKeys.has(key)) return true;
  const recent = loadSettings().app && loadSettings().app.recentFiles;
  return Array.isArray(recent) && recent.some((item) => recentThumbEntryKey(item) === key);
}

function startRecentThumbJob(key, task) {
  const running = recentThumbJobs.get(key);
  if (running) return running;
  const job = Promise.resolve().then(task).finally(() => {
    if (recentThumbJobs.get(key) === job) recentThumbJobs.delete(key);
  });
  recentThumbJobs.set(key, job);
  return job;
}

async function generateRecentYouTubeThumb(source, cacheFile) {
  const metadata = await youtubeMetadata.get(source);
  const url = youtubeThumbnailUrl(source, metadata);
  if (!url) return false;
  const response = await net.fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response || !response.ok) return false;
  const type = response.headers.get('content-type') || '';
  if (type && !/^image\//i.test(type)) return false;
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > 2 * 1024 * 1024) return false;
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > 2 * 1024 * 1024) return false;
  let image = nativeImage.createFromBuffer(buffer);
  if (image.isEmpty()) return false;
  const { width } = image.getSize();
  if (width > 320) image = image.resize({ width: 320, quality: 'good' });
  const tmpFile = cacheFile + '.tmp';
  await fs.promises.writeFile(tmpFile, image.toJPEG(78));
  try {
    await fs.promises.rename(tmpFile, cacheFile);
  } catch (error) {
    await fs.promises.unlink(tmpFile).catch(() => {});
    throw error;
  }
  return true;
}

ipcMain.handle('recent-thumbs:sync', (event, entries) => {
  if (!isMainRenderer(event) || !Array.isArray(entries)) return { ok: false };
  try { return { ok: true, ...syncRecentThumbEntries(entries) }; }
  catch (error) { return { ok: false, error: error.message || 'RECENT_THUMBS_SYNC_FAILED' }; }
});

ipcMain.handle('get-recent-thumbnail', async (event, entry) => {
  if (!isMainRenderer(event) || typeof entry !== 'string' || entry.length > 4096) return null;
  if (!isKnownRecentEntry(entry)) return null;
  const cacheFile = recentThumbPath(recentThumbsPath, entry);
  if (!cacheFile) return null;
  const key = recentThumbEntryKey(entry);
  return startRecentThumbJob(key, async () => {
    try {
      const source = parseYouTubeSource(entry);
      if (source) {
        const cached = await fs.promises.stat(cacheFile).catch(() => null);
        if (cached && cached.size > 0) return toMediaUrl(cacheFile, Math.floor(cached.mtimeMs));
        if (!await generateRecentYouTubeThumb(source, cacheFile)) return null;
        if (!isKnownRecentEntry(entry)) {
          await fs.promises.unlink(cacheFile).catch(() => {});
          return null;
        }
        const generated = await fs.promises.stat(cacheFile).catch(() => null);
        return generated ? toMediaUrl(cacheFile, Math.floor(generated.mtimeMs)) : null;
      }
      if (!path.isAbsolute(entry)) return null;
      const abs = cleanFsPath(entry);
      if (!pathAllowlist.allowMediaFile(abs)) return null;
      const sourceStat = await fs.promises.stat(abs);
      const cached = await fs.promises.stat(cacheFile).catch(() => null);
      if (cached && cached.size > 0 && cached.mtimeMs >= sourceStat.mtimeMs) {
        return toMediaUrl(cacheFile, Math.floor(cached.mtimeMs));
      }
      const ok = await renderLocalThumb(abs, cacheFile, {
        coverArt: isAudioPath(abs), priority: true, force: true, evict: false
      });
      if (!ok) return null;
      if (!isKnownRecentEntry(entry)) {
        await fs.promises.unlink(cacheFile).catch(() => {});
        return null;
      }
      const generated = await fs.promises.stat(cacheFile).catch(() => null);
      return generated ? toMediaUrl(cacheFile, Math.floor(generated.mtimeMs)) : null;
    } catch (_) {
      return null;
    }
  });
});

ipcMain.handle('thumbnail-cache:stats', async () => {
  try {
    const [mainStats, recentStats] = await Promise.all([
      thumbCacheStats(thumbCachePath), thumbCacheStats(recentThumbsPath)
    ]);
    return { ok: true, bytes: (mainStats.bytes || 0) + (recentStats.bytes || 0) };
  } catch (error) { console.warn('Thumbnail cache size unavailable:', error.message); return { ok: false }; }
});

ipcMain.handle('clear-thumbnail-cache', () => {
  try {
    const mainCache = clearThumbCache(thumbCachePath);
    const recentCache = pruneRecentThumbs(recentThumbsPath, []);
    return {
      ok: true,
      removed: mainCache.removed + recentCache.removed,
      freedBytes: mainCache.freedBytes + recentCache.freedBytes
    };
  } catch (e) {
    console.error('Error limpiando la caché de miniaturas:', e);
    return { ok: false, error: e.message || 'CLEAR_THUMB_CACHE_FAILED' };
  }
});

/**
 * Limit concurrent nativeImage thumb work to avoid CPU spikes on large folders.
 * Priority waiters (current image) jump the queue so the open image is never
 * stuck behind dozens of sibling thumbnails.
 */
const THUMB_CONCURRENCY = 3;
let audioMetadataModulePromise = null;

let evictTimer = null;
function scheduleThumbCacheEviction() {
  if (evictTimer) return;
  evictTimer = setTimeout(() => {
    evictTimer = null;
    try {
      evictThumbCache(thumbCachePath, { maxFiles: Infinity, maxBytes: cacheLimit(loadSettings().app, 'thumbnailCacheLimitMiB', 200) * 1024 * 1024 });
    } catch (_) { }
  }, 250);
}

function createSlotQueue(concurrency) {
  let inFlight = 0;
  /** @type {{ resolve: () => void, priority: boolean }[]} */
  const waiters = [];
  return {
    acquire(priority) {
      if (inFlight < concurrency) {
        inFlight++;
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        const entry = { resolve, priority: !!priority };
        if (entry.priority) {
          // Ahead of the first non-priority waiter (preserve FIFO among priorities)
          let insertAt = 0;
          while (insertAt < waiters.length && waiters[insertAt].priority) {
            insertAt++;
          }
          waiters.splice(insertAt, 0, entry);
        } else {
          waiters.push(entry);
        }
      }).then(() => {
        inFlight++;
      });
    },
    release() {
      inFlight = Math.max(0, inFlight - 1);
      const next = waiters.shift();
      if (next) next.resolve();
    }
  };
}

const thumbSlots = createSlotQueue(THUMB_CONCURRENCY);
// Video thumbnails spawn a hidden BrowserWindow decoder; running only one at a
// time avoids starving hardware decode slots during folder scans or switches.
const videoThumbSlots = createSlotQueue(1);

let videoPreviewWin = null;
let videoPreviewReady = null;
let videoPreviewQueue = Promise.resolve();
let videoPreviewLatest = 0;

function destroyVideoPreviewWindow() {
  videoPreviewLatest++;
  const preview = videoPreviewWin;
  videoPreviewWin = null;
  videoPreviewReady = null;
  if (preview && !preview.isDestroyed()) preview.destroy();
}

async function ensureVideoPreviewWindow() {
  if (videoPreviewWin && !videoPreviewWin.isDestroyed()) {
    if (videoPreviewWin.webContents.isLoading()) await videoPreviewReady;
    return videoPreviewWin;
  }
  const preview = new BrowserWindow({
    width: 160, height: 90, show: false, skipTaskbar: true, focusable: false,
    title: 'CyberViewer Video Preview',
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, backgroundThrottling: false
    }
  });
  videoPreviewWin = preview;
  videoPreviewReady = preview.loadFile(path.join(__dirname, 'assets', 'video-thumbnail.html'));
  preview.webContents.setAudioMuted(true);
  lockAuxiliaryWindow(preview);
  preview.webContents.on('render-process-gone', () => {
    if (videoPreviewWin === preview) { videoPreviewWin = null; videoPreviewReady = null; }
  });
  try { await videoPreviewReady; }
  catch (error) { destroyVideoPreviewWindow(); throw error; }
  return preview;
}

ipcMain.on('prime-video-preview', (event) => {
  if (!isMainRenderer(event)) return;
  ensureVideoPreviewWindow().catch(() => {});
});

ipcMain.handle('get-video-preview-frame', (_event, filePath, time) => {
  const request = ++videoPreviewLatest;
  const run = async () => {
    if (request !== videoPreviewLatest) return { ok: false, stale: true };
    try {
      const abs = resolveAllowedPath(filePath);
      if (!isVideoPath(abs)) return { ok: false };
      const preview = await ensureVideoPreviewWindow();
      if (request !== videoPreviewLatest) return { ok: false, stale: true };
      const dataUrl = await preview.webContents.executeJavaScript(
        `window.captureVideoPreviewFrame(${JSON.stringify(toMediaUrl(abs))},${Number(time) || 0})`, true);
      if (request !== videoPreviewLatest) return { ok: false, stale: true };
      return dataUrl ? { ok: true, dataUrl } : { ok: false };
    } catch (_) {
      destroyVideoPreviewWindow();
      return { ok: false };
    }
  };
  videoPreviewQueue = videoPreviewQueue.then(run, run);
  return videoPreviewQueue;
});

async function renderAudioCoverThumb(filePath) {
  try {
    const metadataModule = await (audioMetadataModulePromise ||= import('music-metadata'));
    const metadata = await metadataModule.parseFile(filePath, {
      duration: false,
      maxMemoryAllocation: 16 * 1024 * 1024
    });
    const picture = metadataModule.selectCover(metadata.common?.picture);
    if (!picture?.data?.length || picture.data.length > 16 * 1024 * 1024) return null;

    let image = nativeImage.createFromBuffer(Buffer.from(picture.data));
    if (image.isEmpty()) return null;
    const { width, height } = image.getSize();
    const longestEdge = Math.max(width, height);
    if (longestEdge > 640) {
      image = width >= height
        ? image.resize({ width: 640, quality: 'good' })
        : image.resize({ height: 640, quality: 'good' });
    }
    return image.toJPEG(84);
  } catch (_) {
    return null;
  }
}

async function renderBrowserImageThumb(abs, cacheFile) {
  // Static asset page, like the video thumbnail: the source image is loaded
  // over the allowlisted cvlocal protocol and the result is read through a
  // single window function. No data: document, no webSecurity/sandbox
  // relaxation, and the image path never enters the page source.
  if (!pathAllowlist.allowMediaFile(abs)) return false;
  const frameWin = new BrowserWindow({
    width: 160,
    height: 120,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  lockAuxiliaryWindow(frameWin);
  try {
    await frameWin.loadFile(path.join(__dirname, 'assets', 'image-thumbnail.html'));
    const result = await frameWin.webContents.executeJavaScript(`window.renderImageThumbnail(${JSON.stringify(toMediaUrl(abs))})`);
    if (!result || !result.ok || !result.dataUrl) return false;
    const base64 = String(result.dataUrl).split(',')[1];
    if (!base64) return false;
    await fs.promises.writeFile(cacheFile, Buffer.from(base64, 'base64'));
    return true;
  } finally {
    if (!frameWin.isDestroyed()) frameWin.destroy();
  }
}

async function renderVideoThumb(abs, cacheFile) {
  const frameWin = new BrowserWindow({
    width: 960, height: 540, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  lockAuxiliaryWindow(frameWin);
  try {
    await frameWin.loadFile(path.join(__dirname, 'assets', 'video-thumbnail.html'));
    const dataUrl = await frameWin.webContents.executeJavaScript(`window.renderVideoThumbnail(${JSON.stringify(toMediaUrl(abs))})`);
    if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,')) return false;
    await fs.promises.writeFile(cacheFile, Buffer.from(dataUrl.split(',')[1], 'base64'));
    return true;
  } finally { if (!frameWin.isDestroyed()) frameWin.destroy(); }
}

async function renderLocalThumb(abs, cacheFile, opts = {}) {
  const isAudio = isAudioPath(abs);
  const wantsAudioCover = isAudio && !!opts.coverArt;
  if (isAudio && !wantsAudioCover) return false;
  const priority = !!opts.priority;
  const ext = path.extname(abs).toLowerCase();
  const isGif = ext === '.gif';
  const isAvif = ext === '.avif';
  const isVideo = isVideoPath(abs);
  const slotQueue = isVideo ? videoThumbSlots : thumbSlots;
  await slotQueue.acquire(priority);
  const tmpFile = `${cacheFile}.${process.pid}.${++localThumbTmpCounter}.tmp`;
  try {
    if (!opts.force && fs.existsSync(cacheFile) && fs.statSync(cacheFile).size > 0) return true;
    try { fs.unlinkSync(tmpFile); } catch (_) { /* no partial file from an earlier crash */ }
    let ok = false;
    if (isVideo) {
      ok = await renderVideoThumb(abs, tmpFile);
    } else if (wantsAudioCover) {
      const cover = await renderAudioCoverThumb(abs);
      if (cover) {
        await fs.promises.writeFile(tmpFile, cover);
        ok = true;
      }
    } else if ((isGif || isAvif) && await renderBrowserImageThumb(abs, tmpFile)) {
      // Browser-decoded formats use a static thumbnail so animated sources
      // do not keep repainting the sidebar. Chromium also provides the AVIF
      // decoder that nativeImage does not guarantee across platforms.
      ok = true;
    } else {
      let thumb = null;
      if (typeof nativeImage.createThumbnailFromPath === 'function') {
        try {
          thumb = await nativeImage.createThumbnailFromPath(abs, { width: 160, height: 100 });
        } catch (_) {
          thumb = null;
        }
      }
      if (!thumb || thumb.isEmpty()) {
        const img = nativeImage.createFromPath(abs);
        if (img.isEmpty()) return false;
        thumb = img.resize({ height: 100, quality: 'good' });
      }
      await fs.promises.writeFile(tmpFile, thumb.toJPEG(80));
      ok = true;
    }
    if (!ok) {
      await fs.promises.unlink(tmpFile).catch(() => {});
      return false;
    }
    try {
      await fs.promises.rename(tmpFile, cacheFile);
    } catch (error) {
      if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
      // Another writer published the cache file first. Keep its result instead
      // of unlinking it, and only retry when the destination is missing/empty.
      const existing = await fs.promises.stat(cacheFile).catch(() => null);
      if (existing && existing.size > 0) {
        await fs.promises.unlink(tmpFile).catch(() => {});
        return true;
      }
      await fs.promises.unlink(cacheFile).catch(() => {});
      await fs.promises.rename(tmpFile, cacheFile);
    }
    if (opts.evict !== false) scheduleThumbCacheEviction();
    return true;
  } catch (_) {
    await fs.promises.unlink(tmpFile).catch(() => {});
    return false;
  } finally {
    slotQueue.release();
  }
}

ipcMain.handle('get-thumbnail', async (event, filePath, opts) => {
  try {
    const abs = resolveExistingMediaPath(filePath);
    const isAudio = isAudioPath(abs);
    const wantsAudioCover = isAudio && !!(opts && opts.coverArt);
    if (isAudio && !wantsAudioCover) return pathToFileURL(path.join(__dirname, 'assets', 'audio-thumbnail.svg')).href;
    const priority = !!(opts && opts.priority);
    const stats = await fs.promises.stat(abs);
    const normalizedPath = abs.toLowerCase();
    const ext = path.extname(abs).toLowerCase();
    const isGif = ext === '.gif';
    const isAvif = ext === '.avif';
    const isVideo = isVideoPath(abs);
    const thumbVersion = wantsAudioCover ? 'audio-cover-v1' : isVideo ? 'video-frame-v2' : isGif ? 'gif-frame-v2' : isAvif ? 'avif-browser-v1' : 'still-v1';
    const hash = crypto.createHash('md5').update(normalizedPath + stats.mtimeMs + stats.size + thumbVersion).digest('hex');
    const cacheFile = path.join(thumbCachePath, `${hash}.jpg`);

    // Cache hits never wait on the generation queue
    const cached = await fs.promises.stat(cacheFile).catch(() => null);
    if (cached && cached.size > 0) {
      return toMediaUrl(cacheFile);
    }

    // Two requests for the same unchanged file share one decoder window and
    // one publish; the second never races the first writer's rename.
    let job = localThumbInFlight.get(cacheFile);
    if (!job) {
      job = renderLocalThumb(abs, cacheFile, { coverArt: wantsAudioCover, priority })
        .finally(() => { if (localThumbInFlight.get(cacheFile) === job) localThumbInFlight.delete(cacheFile); });
      localThumbInFlight.set(cacheFile, job);
    }
    const ok = await job;
    return ok ? toMediaUrl(cacheFile) : null;
  } catch (e) {
    return null;
  }
});

ipcMain.handle('save-image', async (event, { filePath, rotation, buffer, createCopy, copySuffix }) => {
  try {
    if (!filePath) return { success: false, error: 'Ruta no proporcionada' };
    if (typeof filePath !== 'string') return { success: false, error: 'Ruta no proporcionada' };
    const requestedPath = cleanFsPath(filePath);
    if (!IMAGE_EXTS.has(path.extname(requestedPath).toLowerCase())) {
      return { success: false, error: 'Formato de imagen no soportado por el motor nativo' };
    }

    let cleanPath;
    let newPasted = false;
    let newTarget = false;
    try {
      cleanPath = resolveAllowedPath(filePath);
      if (isExistingMediaFile(cleanPath)) {
        // Existing image edits and copies operate on a registered media file.
      } else if (buffer && !fs.existsSync(cleanPath) && pathAllowlist.isFileAllowed(cleanPath)) {
        // Save As picked this exact new destination through the native dialog.
        newTarget = true;
      } else {
        return { success: false, error: 'Ruta no permitida' };
      }
    } catch (e) {
      if (e.code !== 'PATH_NOT_ALLOWED' || !buffer) throw e;
      // Pasted images have no disk path yet: allow a new file only inside the
      // default save folder, and only when it does not overwrite an existing file.
      const defaultDir = app.getPath('pictures');
      const rel = path.relative(defaultDir, requestedPath);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(path.sep)) throw e;
      if (fs.existsSync(requestedPath)) return { success: false, error: 'La imagen ya existe' };
      cleanPath = requestedPath;
      newPasted = true;
    }
    if (isVideoPath(cleanPath) || isAudioPath(cleanPath)) return { success: false, error: tMenu('video_edit_unsupported', getUiLang()) };
    let targetPath = cleanPath;

    if (createCopy) {
      const dir = path.dirname(cleanPath);
      const ext = path.extname(cleanPath);
      const base = path.basename(cleanPath, ext);
      // The suffix is renderer input and lands in a path: keep it a plain
      // filename fragment so it can never escape the source folder.
      const rawSuffix = (typeof copySuffix === 'string' && copySuffix) ? copySuffix : '_resized';
      const suffix = rawSuffix.replace(/[\\/:*?"<>|]/g, '_').replace(/\.{2,}/g, '.') || '_resized';
      let candidate = path.join(dir, `${base}${suffix}${ext}`);
      if (path.dirname(candidate) !== dir) return { success: false, error: 'Invalid copy suffix' };
      let counter = 1;
      while (fs.existsSync(candidate)) {
        counter++;
        candidate = path.join(dir, `${base}${suffix} (${counter})${ext}`);
      }
      targetPath = candidate;
      pathAllowlist.allowFile(targetPath);
    } else if (newPasted || newTarget) {
      pathAllowlist.allowFile(cleanPath);
    }

    let dataToWrite;
    if (buffer) {
      dataToWrite = Buffer.from(buffer, 'base64');
    } else {
      let img = nativeImage.createFromPath(cleanPath);
      if (img.isEmpty()) {
        try {
          const raw = fs.readFileSync(cleanPath);
          img = nativeImage.createFromBuffer(raw);
        } catch (e) {
          return { success: false, error: `No se pudo leer la imagen: ${e.message}` };
        }
      }
      if (img.isEmpty()) {
        return { success: false, error: 'Formato de imagen no soportado por el motor nativo' };
      }
      const times = Math.floor((rotation || 0) / 90);
      for (let i = 0; i < times; i++) img = img.rotate(90);
      const ext = path.extname(targetPath).toLowerCase();
      dataToWrite = (ext === '.png') ? img.toPNG() : img.toJPEG(95);
    }

    const tmpPath = targetPath + '.cybertmp.' + Date.now();
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const dir = path.dirname(targetPath);
        try {
          fs.accessSync(dir, fs.constants.W_OK);
        } catch (e) {
          return { success: false, error: `No hay permisos de escritura en: ${dir}` };
        }

        fs.writeFileSync(tmpPath, dataToWrite);
        if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
        fs.renameSync(tmpPath, targetPath);
        return { success: true, filePath: targetPath };
      } catch (e) {
        console.warn(`Save retry ${attempt + 1} failed:`, e.message);
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) { /* ignore */ }
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    return { success: false, error: 'No se pudo escribir el archivo (archivo en uso o permisos insuficientes)' };
  } catch (e) {
    if (e.code === 'PATH_NOT_ALLOWED') {
      return { success: false, error: 'Ruta no permitida' };
    }
    console.error('save-image error:', e.message);
    return { success: false, error: e.message };
  }
});

// Electron 45 removed clipboard.writeImage for the async web-style API; the
// buffer is normalised to PNG through nativeImage and written as an item.
/* global Blob */
async function writeClipboardImage(buffer) {
  const img = nativeImage.createFromBuffer(buffer);
  if (img.isEmpty()) return false;
  if (typeof clipboard.writeImage === 'function') {
    clipboard.writeImage(img);
    return true;
  }
  const blob = new Blob([img.toPNG()], { type: 'image/png' });
  await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}

ipcMain.on('copy-image', (event, filePath) => {
  if (!isMainRenderer(event)) return;
  try {
    const cleanPath = resolveExistingMediaPath(filePath, { imagesOnly: true });
    fs.readFile(cleanPath, (err, data) => {
      if (err) {
        console.error('Failed to read file for clipboard:', err);
        return;
      }
      writeClipboardImage(data).catch((e) => console.error('Error copying image to clipboard:', e));
    });
  } catch (e) {
    console.error('Error copying image to clipboard:', e);
  }
});

ipcMain.on('copy-image-buffer', (event, base64) => {
  if (!isMainRenderer(event)) return;
  try {
    if (!base64 || typeof base64 !== 'string') return;
    writeClipboardImage(Buffer.from(base64, 'base64')).catch((e) => console.error('Error copying image buffer to clipboard:', e));
  } catch (e) {
    console.error('Error copying image buffer to clipboard:', e);
  }
});

ipcMain.handle('clipboard:read-image', async () => {
  try {
    // Electron < 45: sync nativeImage API. 45+: web-style items with async
    // blobs (readImage/availableFormats were removed).
    if (typeof clipboard.readImage === 'function') {
      const img = clipboard.readImage();
      if (!img || img.isEmpty()) {
        return { ok: false, error: 'NO_IMAGE' };
      }
      const size = img.getSize();
      return {
        ok: true,
        buffer: img.toPNG().toString('base64'),
        width: size.width,
        height: size.height,
        mime: 'image/png'
      };
    }
    const items = await clipboard.read();
    const item = (items || []).find((it) => it && Array.isArray(it.types) && it.types.some((t) => t.startsWith('image/')));
    if (!item) {
      return { ok: false, error: 'NO_IMAGE' };
    }
    const type = item.types.find((t) => t.startsWith('image/'));
    const blob = await item.getType(type);
    const buffer = Buffer.from(await blob.arrayBuffer());
    return {
      ok: true,
      buffer: buffer.toString('base64'),
      width: 0,
      height: 0,
      mime: type
    };
  } catch (e) {
    console.error('Error reading clipboard image:', e);
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle('clipboard:read-text', async () => {
  try {
    return typeof clipboard.readText === 'function' ? String(await clipboard.readText() || '') : '';
  } catch (e) {
    console.error('Error reading clipboard text:', e);
    return '';
  }
});

// Cheap clipboard probe: lets the renderer relabel the Paste affordance when the
// clipboard holds a link rather than an image. Does not read/encode image bytes.
ipcMain.handle('clipboard:probe', async () => {
  try {
    let hasImage = false;
    if (typeof clipboard.readImage === 'function') {
      const img = clipboard.readImage();
      hasImage = !!(img && !img.isEmpty());
    } else {
      // 45+: has() is async and only reports concrete MIME types.
      for (const format of ['image/png', 'image/jpeg']) {
        if (await clipboard.has(format)) {
          hasImage = true;
          break;
        }
      }
    }
    const text = typeof clipboard.readText === 'function'
      ? String((await clipboard.readText()) || '').slice(0, 2048)
      : '';
    return { hasImage, text };
  } catch (e) {
    console.error('Error probing clipboard:', e);
    return { hasImage: false, text: '' };
  }
});

async function trashFile(filePath) {
  const abs = resolveExistingMediaPath(filePath);
  await shell.trashItem(abs);
  return { success: true };
}

ipcMain.handle('move-to-trash', async (event, filePath) => {
  try {
    return await trashFile(filePath);
  } catch (e) {
    console.error('Error moving file to trash:', e);
    return { success: false, error: e.message };
  }
});

ipcMain.on('show-item-in-folder', (event, filePath) => {
  if (!isMainRenderer(event)) return;
  try {
    if (!filePath) return;
    const abs = resolveExistingMediaPath(filePath);
    if (fs.existsSync(abs)) shell.showItemInFolder(abs);
  } catch (e) {
    console.error('Error showing item in folder:', e);
  }
});

ipcMain.handle('open-containing-folder', async (event, filePath) => {
  try {
    if (!filePath) return { success: false, error: 'BAD_PATH' };
    const abs = resolveExistingMediaPath(filePath);
    const dir = path.dirname(abs);
    if (!fs.existsSync(dir)) return { success: false, error: 'FOLDER_NOT_FOUND' };
    const error = await shell.openPath(dir);
    return error ? { success: false, error } : { success: true };
  } catch (e) {
    console.error('Error opening containing folder:', e);
    return { success: false, error: e.message || 'OPEN_FOLDER_FAILED' };
  }
});

let propertiesScriptWritten = false;
function openNativeProperties(rawPath) {
  try {
    const absolutePath = resolveExistingMediaPath(rawPath);
    const folderPath = path.dirname(absolutePath).replace(/\//g, '\\');
    const fileName = path.basename(absolutePath);
    const propsWsfPath = path.join(app.getPath('temp'), 'cyberviewer_properties.wsf');
    const wsfContent = `<?xml version="1.0" encoding="utf-8" ?>
<package>
   <job id="GetProperties">
      <script language="VBScript">
         <![CDATA[
         If WScript.Arguments.Count >= 2 Then
            Set objShell = CreateObject("Shell.Application")
            Set objFolder = objShell.NameSpace(WScript.Arguments(0))
            If Not objFolder Is Nothing Then
               Set objFolderItem = objFolder.ParseName(WScript.Arguments(1))
               If Not objFolderItem Is Nothing Then
                  objFolderItem.InvokeVerb "Properties"
                  WScript.Sleep 1800000
               End If
            End If
         End If
         ]]>
      </script>
   </job>
</package>`;
    if (!propertiesScriptWritten || !fs.existsSync(propsWsfPath)) {
      fs.writeFileSync(propsWsfPath, wsfContent, 'utf-8');
      propertiesScriptWritten = true;
    }
    execFile('wscript.exe', [propsWsfPath, folderPath, fileName]);
  } catch (e) {
    console.error('Error opening file properties via WSF:', e);
  }
}

ipcMain.on('open-native-properties', (event, filePath) => {
  if (!isMainRenderer(event)) return;
  if (filePath) openNativeProperties(filePath);
});

let wallpaperScriptWritten = false;
async function setDesktopWallpaper(filePath, style = 'fill') {
  try {
    if (process.platform !== 'win32') {
      return { success: false, error: 'Platform not supported' };
    }
    const cleanPath = resolveExistingMediaPath(filePath, { imagesOnly: true });
    if (!fs.existsSync(cleanPath)) {
      return { success: false, error: 'File not found' };
    }

    const styleMap = {
      'fill': '10',
      'fit': '6',
      'center': '0',
      'span': '22',
      'stretch': '2'
    };
    const styleCode = styleMap[style] || '10';

    const ext = path.extname(cleanPath).toLowerCase();
    let targetPath = cleanPath;
    if (!['.jpg', '.jpeg', '.png', '.bmp'].includes(ext)) {
      let img = nativeImage.createFromPath(cleanPath);
      if (img.isEmpty()) {
        const raw = fs.readFileSync(cleanPath);
        img = nativeImage.createFromBuffer(raw);
      }
      if (img.isEmpty()) {
        return { success: false, error: 'Unable to process image format' };
      }
      const cachePath = path.join(app.getPath('userData'), 'wallpaper_cache.png');
      fs.writeFileSync(cachePath, img.toPNG());
      targetPath = cachePath;
    }

    const scriptPath = path.join(app.getPath('userData'), 'set_wallpaper.ps1');
    const psScriptContent = `param(
    [Parameter(Mandatory=$true)][string]$ImagePath,
    [string]$Style = "10"
)
$ErrorActionPreference = 'Stop'
Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'WallpaperStyle' -Value $Style
Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'TileWallpaper' -Value '0'
$code = @'
using System;
using System.Runtime.InteropServices;
public class WallpaperHelper {
    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern int SystemParametersInfo(int uAction, int uParam, string lpvParam, int fuWinIni);
}
'@
Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue
[WallpaperHelper]::SystemParametersInfo(0x0014, 0, $ImagePath, 0x01 -bor 0x02)
`;

    if (!wallpaperScriptWritten || !fs.existsSync(scriptPath)) {
      fs.writeFileSync(scriptPath, psScriptContent, 'utf-8');
      wallpaperScriptWritten = true;
    }

    return await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath, targetPath, styleCode],
        { windowsHide: true },
        (err) => {
          if (err) {
            console.error('Failed to set wallpaper:', err);
            resolve({ success: false, error: err.message });
          } else {
            resolve({ success: true });
          }
        }
      );
    });
  } catch (err) {
    console.error('Error setting desktop wallpaper:', err);
    return { success: false, error: err.message };
  }
}

ipcMain.handle('set-wallpaper', (event, filePath, style) => setDesktopWallpaper(filePath, style));

// Set the wallpaper from in-memory image bytes (e.g. an image pasted from the
// clipboard or dropped from a browser, which has no file on disk): the bytes
// are materialized to the wallpaper cache in userData and applied from there,
// reusing setDesktopWallpaper (which converts unsupported formats to PNG).
const WALLPAPER_CACHE_EXTS = ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'gif'];
const WALLPAPER_DATA_MAX_BYTES = 32 * 1024 * 1024;
ipcMain.handle('set-wallpaper-data', (event, dataBase64, ext, style) => {
  const cleanExt = String(ext || '').toLowerCase().replace(/^\./, '');
  if (!WALLPAPER_CACHE_EXTS.includes(cleanExt)) {
    return { success: false, error: 'Unsupported image format' };
  }
  if (typeof dataBase64 !== 'string' || !dataBase64) {
    return { success: false, error: 'Invalid image data' };
  }
  // base64 inflates by ~4/3; reject oversized payloads before decoding
  if (Math.floor((dataBase64.length * 3) / 4) > WALLPAPER_DATA_MAX_BYTES) {
    return { success: false, error: 'Image too large' };
  }
  try {
    const buffer = Buffer.from(dataBase64, 'base64');
    if (!buffer.length) return { success: false, error: 'Invalid image data' };
    const cachePath = path.join(app.getPath('userData'), `wallpaper_cache.${cleanExt}`);
    fs.writeFileSync(cachePath, buffer);
    pathAllowlist.allowFile(cachePath);
    return setDesktopWallpaper(cachePath, style);
  } catch (err) {
    console.error('Error materializing wallpaper image:', err);
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('get-file-info', (event, filePath) => {
  try {
    const stats = fs.statSync(resolveExistingMediaPath(filePath));
    return { size: stats.size, modified: stats.mtimeMs, created: stats.birthtimeMs };
  } catch (e) {
    return null;
  }
});

ipcMain.handle('waveform:analyze', async (event, filePath, duration, requestId) => {
  const allowed = resolveAllowedPath(filePath);
  if (!isAudioPath(allowed) || !Number.isFinite(duration) || duration <= 0 ||
      typeof requestId !== 'string' || requestId.length > 128) return null;
  const previous = waveformAnalysis;
  previous?.controller.abort();
  const job = { controller: new AbortController(), filePath: allowed, sender: event.sender, requestId, done: null };
  waveformAnalysis = job;
  const cancel = () => job.controller.abort();
  event.sender.once('destroyed', cancel);
  job.done = (async () => {
    // A cancelled process must exit before its replacement starts. There is
    // only one background decoder, independent of the playback read pool.
    await previous?.done.catch(() => {});
    if (job.controller.signal.aborted) return null;
    return analyzeWaveform(allowed, duration, snapshot => {
      if (!event.sender.isDestroyed() && waveformAnalysis === job) event.sender.send('waveform:progress', { requestId, snapshot });
    }, job.controller.signal);
  })();
  try { return await job.done; }
  catch (error) { if (error.name !== 'AbortError') console.warn('Waveform analysis unavailable:', error.message); return null; }
  finally {
    event.sender.removeListener('destroyed', cancel);
    if (waveformAnalysis === job) waveformAnalysis = null;
  }
});
ipcMain.on('waveform:cancel', (event, requestId) => {
  if (waveformAnalysis?.sender === event.sender && waveformAnalysis.requestId === requestId) waveformAnalysis.controller.abort();
});

ipcMain.handle('waveform-cache:open', async (_event, filePath) => {
  try {
    const allowed = resolveAllowedPath(filePath);
    return isAudioPath(allowed) ? await audioWaveformCache.open(allowed) : null;
  } catch (error) {
    console.warn('Waveform cache unavailable:', error.message);
    return null;
  }
});
ipcMain.handle('waveform-cache:save', (_event, id, snapshot, generation) => {
  if (generation !== audioWaveformCache.generation || audioWaveformCache.clearing) return null;
  return audioWaveformCache.save(id, snapshot, generation);
});
ipcMain.handle('waveform-cache:stats', async () => {
  try { return { ok: true, ...await audioWaveformCache.stats() }; }
  catch (error) { console.warn('Waveform cache size unavailable:', error.message); return { ok: false }; }
});
ipcMain.handle('waveform-cache:clear', async () => {
  const clearing = audioWaveformCache.clear();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('waveform-cache-cleared');
  }
  try { return { ok: true, ...await clearing }; }
  catch (error) { console.warn('Waveform cache clear failed:', error.message); return { ok: false }; }
});

ipcMain.handle('get-subtitles', async (event, filePath) => {
  if (!isMainRenderer(event) || typeof filePath !== 'string') return { tracks: [], unsupported: [] };
  try {
    const abs = resolveExistingMediaPath(filePath);
    if (!isVideoPath(abs)) return { tracks: [], unsupported: [] };
    return await discoverSubtitleInfo(abs, { includeEmbedded: true });
  } catch (_) {
    return { tracks: [], unsupported: [] };
  }
});

ipcMain.handle('get-video-audio-codec', async (event, filePath) => {
  try {
    const absPath = resolveAllowedPath(filePath);
    if (!isVideoPath(absPath)) return { ok: false, codec: null };

    const metadataModule = await (audioMetadataModulePromise ||= import('music-metadata'));
    const metadata = await metadataModule.parseFile(absPath, {
      duration: false,
      skipCovers: true,
      maxMemoryAllocation: 16 * 1024 * 1024
    });
    const audioTrack = metadata.format.trackInfo?.find(track => track.type === metadataModule.TrackType.audio);
    // Containers that never fill trackInfo (some MP4s) still expose the audio
    // stream through format.sampleRate; video-only files leave both empty.
    const codec = audioTrack?.codecName || audioTrack?.codecId
      || (metadata.format.sampleRate ? (metadata.format.codec || null) : null);
    return { ok: true, codec };
  } catch (_) {
    return { ok: false, codec: null };
  }
});

/**
 * Read-only tag lookup for the audio caption. Playback never waits for this:
 * the renderer keeps showing the file name until the tags arrive, and a failure
 * simply leaves the name in place. Covers are skipped and the parse is capped,
 * so a huge or malformed file cannot stall the main process on our behalf.
 */
ipcMain.handle('get-audio-tags', async (event, filePath) => {
  try {
    const absPath = resolveAllowedPath(filePath);
    if (!isAudioPath(absPath)) return { ok: false };
    const metadataModule = await (audioMetadataModulePromise ||= import('music-metadata'));
    const metadata = await metadataModule.parseFile(absPath, {
      duration: false,
      skipPostHeaders: true,
      maxMemoryAllocation: 24 * 1024 * 1024
    });
    const common = metadata.common || {};
    const clean = (value) => (typeof value === 'string' ? value.trim().slice(0, 300) : '');
    // Cover art travels with the tags in one read instead of a second parse:
    // the canvas shows it beside the title, and the sidebar reuses the already
    // cached thumbnail when its own request runs.
    let cover = '';
    try {
      const picture = metadataModule.selectCover(common.picture);
      if (picture?.data?.length && picture.data.length <= 8 * 1024 * 1024) {
        const mime = /^image\//.test(picture.format || '') ? picture.format : 'image/jpeg';
        cover = `data:${mime};base64,${Buffer.from(picture.data).toString('base64')}`;
      }
    } catch (_) { /* a broken picture block must not hide the text tags */ }
    return {
      ok: true,
      title: clean(common.title),
      artist: clean(common.artist) || clean(common.albumartist),
      album: clean(common.album),
      cover
    };
  } catch (_) {
    return { ok: false };
  }
});

function sameFsPath(a, b) {
  if (!a || !b) return false;
  const resolvedA = path.resolve(String(a));
  const resolvedB = path.resolve(String(b));
  return process.platform === 'win32'
    ? resolvedA.toLowerCase() === resolvedB.toLowerCase()
    : resolvedA === resolvedB;
}

ipcMain.handle('mp3-tags:read', async (_event, filePath) => {
  try {
    const absPath = resolveAllowedPath(filePath);
    if (!/\.mp3$/i.test(absPath) || !isExistingMediaFile(absPath)) {
      return { ok: false, error: 'Not an MP3 file' };
    }
    return await readMp3Tags(absPath);
  } catch (error) {
    console.error('mp3-tags:read failed:', error);
    return { ok: false, errorCode: error.code || '', error: error.message || 'Failed to read MP3 tags' };
  }
});

ipcMain.handle('mp3-tags:write', async (_event, filePath, payload) => {
  try {
    const absPath = resolveAllowedPath(filePath);
    if (!/\.mp3$/i.test(absPath) || !isExistingMediaFile(absPath)) {
      return { ok: false, error: 'Not an MP3 file' };
    }
    if (waveformAnalysis && sameFsPath(waveformAnalysis.filePath, absPath)) {
      const activeWaveform = waveformAnalysis;
      activeWaveform.controller.abort();
      await activeWaveform.done?.catch(() => {});
    }
    await cancelMediaReads(absPath);
    return await writeMp3Tags(absPath, payload || {});
  } catch (error) {
    console.error('mp3-tags:write failed:', error);
    return { ok: false, errorCode: error.code || '', error: error.message || 'Failed to write MP3 tags' };
  }
});

const MAX_COVER_RAW_BYTES = 16 * 1024 * 1024;

function normalizeCoverImageBuffer(raw, extHint = '') {
  if (!Buffer.isBuffer(raw) || !raw.length) {
    return { ok: false, error: 'Empty image file' };
  }
  if (raw.length > MAX_COVER_RAW_BYTES) {
    return { ok: false, error: 'Cover image exceeds size limit' };
  }
  const ext = String(extHint || '').toLowerCase();
  const isPng = raw.length >= 8 && raw[0] === 0x89 && raw[1] === 0x50 && raw[2] === 0x4e && raw[3] === 0x47;
  const isJpeg = raw.length >= 3 && raw[0] === 0xff && raw[1] === 0xd8;

  let mime = '';
  let outBuf = null;
  if (isPng && (!ext || ext === '.png') && raw.length <= MAX_COVER_BYTES) {
    mime = 'image/png';
    outBuf = raw;
  } else if (isJpeg && (!ext || ext === '.jpg' || ext === '.jpeg') && raw.length <= MAX_COVER_BYTES) {
    mime = 'image/jpeg';
    outBuf = raw;
  } else {
    const img = nativeImage.createFromBuffer(raw);
    if (img.isEmpty()) return { ok: false, error: 'Unsupported cover image' };
    mime = 'image/jpeg';
    outBuf = img.toJPEG(90);
  }
  if (!outBuf || !outBuf.length || outBuf.length > MAX_COVER_BYTES) {
    return { ok: false, error: 'Cover image exceeds 10 MB limit' };
  }
  return {
    ok: true,
    mime,
    size: outBuf.length,
    dataUrl: `data:${mime};base64,${outBuf.toString('base64')}`
  };
}

ipcMain.handle('mp3-tags:pick-cover', async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender) || win;
  const lang = getUiLang();
  const result = await dialog.showOpenDialog(owner, {
    title: tMenu('dialog_pick_cover_title', lang),
    filters: [
      { name: tMenu('dialog_pick_cover_filter', lang), extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'tif', 'tiff'] },
      { name: tMenu('dialog_open_filter_all', lang), extensions: ['*'] }
    ],
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths.length) {
    return { ok: false, canceled: true };
  }
  const chosen = result.filePaths[0];
  try {
    const raw = await fs.promises.readFile(chosen);
    return normalizeCoverImageBuffer(raw, path.extname(chosen).toLowerCase());
  } catch (error) {
    console.error('mp3-tags:pick-cover failed:', error);
    return { ok: false, errorCode: error.code || '', error: error.message || 'Failed to read cover image' };
  }
});

ipcMain.handle('mp3-tags:prepare-cover', async (_event, payload = {}) => {
  try {
    const base64 = typeof payload.base64 === 'string' ? payload.base64 : '';
    if (!base64 || base64.length > Math.ceil(MAX_COVER_RAW_BYTES * 1.4)) {
      return { ok: false, error: 'Invalid or oversized cover image' };
    }
    const raw = Buffer.from(base64, 'base64');
    const extHint = typeof payload.name === 'string' ? path.extname(payload.name).toLowerCase() : '';
    return normalizeCoverImageBuffer(raw, extHint);
  } catch (error) {
    console.error('mp3-tags:prepare-cover failed:', error);
    return { ok: false, errorCode: error.code || '', error: error.message || 'Failed to process cover image' };
  }
});

ipcMain.handle('mp3-tags:save-cover', async (event, payload = {}) => {
  try {
    const dataUrl = typeof payload.dataUrl === 'string' ? payload.dataUrl.trim() : '';
    const match = /^data:(image\/(?:jpeg|jpg|png));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
    if (!match) return { ok: false, error: 'Invalid cover image data' };
    const isPng = match[1].toLowerCase() === 'image/png';
    const ext = isPng ? 'png' : 'jpg';
    const outBuf = Buffer.from(match[2], 'base64');
    if (!outBuf.length || outBuf.length > MAX_COVER_BYTES) {
      return { ok: false, error: 'Invalid cover image size' };
    }

    const owner = BrowserWindow.fromWebContents(event.sender) || win;
    const lang = getUiLang();
    const rawBase = typeof payload.defaultName === 'string' ? path.basename(payload.defaultName) : '';
    const safeName = (rawBase.replace(/[<>:"/\\|?*]/g, '_').replace(/\.(?:png|jpe?g)$/i, '') || 'cover') + `.${ext}`;
    const lastDir = getLastOpenDirectory();
    const defaultPath = lastDir ? path.join(lastDir, safeName) : safeName;

    const result = await dialog.showSaveDialog(owner, {
      title: tMenu('dialog_save_cover_title', lang),
      defaultPath,
      filters: [
        { name: isPng ? 'PNG' : 'JPEG', extensions: isPng ? ['png'] : ['jpg', 'jpeg'] },
        { name: tMenu('dialog_save_filter_all', lang), extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    await fs.promises.writeFile(result.filePath, outBuf);
    return { ok: true, path: result.filePath };
  } catch (error) {
    console.error('mp3-tags:save-cover failed:', error);
    return { ok: false, errorCode: error.code || '', error: error.message || 'Failed to save cover image' };
  }
});

ipcMain.handle('mp3-tags:analyze-gain', async (event, filePath) => {
  let absPath;
  try {
    absPath = resolveAllowedPath(filePath);
    if (!/\.mp3$/i.test(absPath) || !isExistingMediaFile(absPath)) {
      return { ok: false, error: 'Not an MP3 file' };
    }
  } catch (error) {
    return { ok: false, error: error.message || 'Invalid path' };
  }
  mp3GainAnalysis?.controller.abort();
  const job = { controller: new AbortController(), sender: event.sender };
  mp3GainAnalysis = job;
  const cancel = () => job.controller.abort();
  event.sender.once('destroyed', cancel);
  try {
    return await analyzeTrackGain(absPath, job.controller.signal);
  } finally {
    event.sender.removeListener('destroyed', cancel);
    if (mp3GainAnalysis === job) mp3GainAnalysis = null;
  }
});

ipcMain.handle('mp3-tags:analyze-bpm', async (event, filePath) => {
  let absPath;
  try {
    absPath = resolveAllowedPath(filePath);
    if (!/\.mp3$/i.test(absPath) || !isExistingMediaFile(absPath)) {
      return { ok: false, error: 'Not an MP3 file' };
    }
  } catch (error) {
    return { ok: false, error: error.message || 'Invalid path' };
  }
  mp3BpmAnalysis?.controller.abort();
  const job = { controller: new AbortController(), sender: event.sender };
  mp3BpmAnalysis = job;
  const cancel = () => job.controller.abort();
  event.sender.once('destroyed', cancel);
  try {
    return await analyzeBpm(absPath, job.controller.signal);
  } finally {
    event.sender.removeListener('destroyed', cancel);
    if (mp3BpmAnalysis === job) mp3BpmAnalysis = null;
  }
});

/**
 * Check which paths still exist as image files.
 * Does NOT expand the allowlist — call register-paths after for paths you will open.
 */
ipcMain.handle('validate-paths', (event, paths) => {
  try {
    if (!Array.isArray(paths)) return [];
    return paths.filter((p) => {
      try {
        return isExistingMediaFile(p);
      } catch (_) {
        return false;
      }
    }).map((p) => {
      try {
        return cleanFsPath(p);
      } catch (_) {
        return p;
      }
    });
  } catch (e) {
    console.error('Error validating paths:', e);
    return [];
  }
});

function runRegCommands(commands) {
  return new Promise((resolve) => {
    if (!commands.length) {
      resolve({ success: true });
      return;
    }
    const runNext = (i) => {
      if (i >= commands.length) {
        resolve({ success: true });
        return;
      }
      const [cmd, ...args] = commands[i];
      execFile(cmd, args, (err) => {
        if (err && cmd === 'reg' && args[0] === 'delete') {
          // ignore missing keys
        } else if (err) {
          console.error('Registry command failed:', err.message);
          resolve({ success: false, error: err.message });
          return;
        }
        runNext(i + 1);
      });
    };
    runNext(0);
  });
}

// ProgIDs that may carry leftover "Open with CyberViewer" captions and icons
// written by older versions. Registration clears them on every pass so
// Explorer shows the plain Open verb; only the per-extension verb is added.
// Images use the electron-builder association names plus the legacy icofile;
// videos are covered by electron-builder's 'Video' and installer.nsh's
// 'CyberViewer.video'.
const CONTEXT_MENU_PROGIDS = [
  'BMP Image', 'GIF Image', 'JPEG Image', 'PNG Image', 'WebP Image', 'TIFF Image', 'icofile',
  'Video', 'CyberViewer.video', 'Audio', 'CyberViewer.audio'
];
// Bookkeeping used to detect registrations that went stale (app updated,
// install path changed, language switched) and re-register on startup.
const CONTEXT_MENU_MARKER_KEY = 'HKCU\\Software\\CyberViewer\\ContextMenu';

function getContextMenuExePath() {
  if (isPortableDataBuild()) return portableExecutableFile() || process.execPath;
  if (app.isPackaged) return process.execPath;
  return path.join(app.getAppPath(), 'dist', 'win-unpacked', 'CyberViewer.exe');
}

function buildContextMenuCommands(enable, lang, exePath) {
  const extensions = [...MEDIA_EXTS];
  const commands = [];

  // Older versions labeled the ProgID Open verb ("Abrir con CyberViewer").
  // Only the per-extension verb is written now, and leftover captions and
  // icons are cleared on every pass so the menu never shows both entries.
  for (const progId of CONTEXT_MENU_PROGIDS) {
    const regPath = `HKCU\\Software\\Classes\\${progId}\\shell\\open`;
    commands.push(['reg', 'delete', regPath, '/ve', '/f']);
    commands.push(['reg', 'delete', regPath, '/v', 'Icon', '/f']);
  }

  if (enable) {
    const label = tMenu('explorer_verb', lang);
    for (const ext of extensions) {
      const regPath = `HKCU\\Software\\Classes\\SystemFileAssociations\\${ext}\\shell\\CyberViewer`;
      commands.push(['reg', 'add', regPath, '/ve', '/d', label, '/f']);
      commands.push(['reg', 'add', regPath, '/v', 'Icon', '/d', exePath, '/f']);
      commands.push(['reg', 'add', `${regPath}\\command`, '/ve', '/d', `"${exePath}" "%1"`, '/f']);
    }
  } else {
    for (const ext of extensions) {
      commands.push(['reg', 'delete', `HKCU\\Software\\Classes\\SystemFileAssociations\\${ext}\\shell\\CyberViewer`, '/f']);
    }
  }
  return commands;
}

function writeContextMenuMarker(exePath, lang) {
  return runRegCommands([
    ['reg', 'add', CONTEXT_MENU_MARKER_KEY, '/v', 'Exe', '/d', exePath, '/f'],
    ['reg', 'add', CONTEXT_MENU_MARKER_KEY, '/v', 'Lang', '/d', lang, '/f'],
    ['reg', 'add', CONTEXT_MENU_MARKER_KEY, '/v', 'Version', '/d', app.getVersion(), '/f']
  ]);
}

function deleteContextMenuMarker() {
  return runRegCommands([['reg', 'delete', CONTEXT_MENU_MARKER_KEY, '/f']]);
}

async function applyContextMenuRegistration(enable, lang) {
  const exePath = getContextMenuExePath();
  if (enable && !fs.existsSync(exePath)) {
    if (!app.isPackaged) return { success: true, skipped: true };
    return { success: false, error: 'No se encontró el ejecutable. Construye la app primero.' };
  }
  const result = await runRegCommands(buildContextMenuCommands(enable, lang, exePath));
  if (result.success) {
    if (enable) {
      const marker = await writeContextMenuMarker(exePath, lang);
      if (!marker.success) console.error('Context menu marker write failed:', marker.error);
    } else {
      await deleteContextMenuMarker();
    }
  }
  return result;
}

ipcMain.handle('register-context-menu', async (event, enable, lang) => {
  try {
    return await applyContextMenuRegistration(!!enable, languages.resolveLanguage(lang, getSystemLang()));
  } catch (e) {
    console.error('Error in register-context-menu handler:', e);
    return { success: false, error: e.message };
  }
});

// Re-register when the stored registration went stale: a previous run from a
// build that no longer exists (dev path), an app update, or a language switch.
// Registrations used to be write-once, so machines that enabled the menu with
// older versions kept missing extensions (videos) and dead icon paths.
async function ensureContextMenuRegistration() {
  if (process.platform !== 'win32') return;
  const settings = loadSettings();
  if (!settings.app || !settings.app.contextMenuEnabled) return;
  const exePath = getContextMenuExePath();
  if (!fs.existsSync(exePath)) return;
  const [markerExe, markerLang, markerVersion] = await Promise.all([
    regQueryStringValue(CONTEXT_MENU_MARKER_KEY, 'Exe'),
    regQueryStringValue(CONTEXT_MENU_MARKER_KEY, 'Lang'),
    regQueryStringValue(CONTEXT_MENU_MARKER_KEY, 'Version')
  ]);
  // The caption is written in the resolved language, so an 'auto' setting that
  // follows a changed system locale re-registers too.
  const lang = languages.resolveLanguage(settings.app.language, getSystemLang());
  if (markerExe === exePath && markerLang === lang && markerVersion === app.getVersion()) return;
  const result = await applyContextMenuRegistration(true, lang);
  if (!result.success) {
    console.error('Context menu re-registration failed:', result.error);
  }
}

ipcMain.on('save-settings', (event, rawSettings) => {
  if (!isMainRenderer(event)) return;
  ipcCounters.count('save-settings');
  const newSettings = sanitizeAppSettings(rawSettings);
  const currentSettings = loadSettings();
  saveSettings({ app: newSettings });
  if (Array.isArray(newSettings.recentFiles)) syncRecentThumbEntries(newSettings.recentFiles);
  void applyCacheLimits().catch(error => console.warn('Cache pruning failed:', error.message));

  // The tray popup is a separate document with its own palette: drop the
  // cached one when the appearance changes so the next opening rebuilds it
  // with the new theme and accent.
  const prevAppearance = { theme: currentSettings.app.appearanceTheme, accent: currentSettings.app.accentColor };
  if (newSettings.appearanceTheme !== prevAppearance.theme || newSettings.accentColor !== prevAppearance.accent) {
    if (trayMenuWin && !trayMenuWin.isDestroyed()) trayMenuWin.destroy();
  }
  refreshTrayPinTip();

  const prevAuto = autoBackup.pickAutoBackupSettings(currentSettings.app.autoBackup);
  const nextAuto = autoBackup.pickAutoBackupSettings(newSettings.autoBackup ?? currentSettings.app.autoBackup);
  if (
    prevAuto.enabled !== nextAuto.enabled ||
    prevAuto.frequency !== nextAuto.frequency ||
    prevAuto.customPath !== nextAuto.customPath
  ) {
    rescheduleAutoBackup();
  }

  if (newSettings.checkUpdatesOnStartup !== undefined) {
    setAutoCheckEnabled(!!newSettings.checkUpdatesOnStartup);
  }

  if (newSettings.autoStart !== undefined) {
    app.setLoginItemSettings({
      openAtLogin: newSettings.autoStart,
      path: portableExecutableFile() || app.getPath('exe'),
      args: ['--startup']
    });
  }

  if (!tray) {
    createTray();
  } else if (tray) {
    // The icon is resident: never destroy it here. Recreating the Tray resets
    // Windows per-icon "always show" pinning, sending the icon back to the
    // overflow area. refreshTrayMenu() refreshes labels (e.g. on language
    // change) without changing the icon identity.
    refreshTrayMenu();
  }

  // (Re)apply the global toggle hotkey whenever the setting may have changed.
  if (newSettings.toggleHotkey !== undefined) {
    applyToggleHotkey(newSettings.toggleHotkey);
  }
});

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine) => {
    forwardOpenPaths(commandLine.map(arg => getFilePathFromArgs([arg])).filter(Boolean));
    if (win) {
      diagWindow('second-instance');
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      setTimeout(nudgeCompositorFrame, 200);
    }
  });

  // A startup failure used to be an unhandled rejection: no window, no
  // message. The cause is shown to the user.
  app.whenReady().then(() => {
    void applyCacheLimits().catch(error => console.warn('Cache pruning failed:', error.message));
    diagWindow('boot', {
      packaged: app.isPackaged,
      startupArg: process.argv.includes('--startup'),
      gpu: diagGpuStatus()
    });
    registerMediaProtocol();
    pathAllowlist.allow(thumbCachePath);
    pathAllowlist.allow(recentThumbsPath);
    scheduleThumbCacheEviction();
    const startupSettings = loadSettings();
    syncRecentThumbEntries(startupSettings.app && startupSettings.app.recentFiles);

    createWindow();
    win.webContents.setBackgroundThrottling(false);

    const settings = loadSettings();
    initUpdater(settings.app);
    createTray();
    applyToggleHotkey(settings.app && settings.app.toggleHotkey);
    initAutoBackup();
    ensureContextMenuRegistration();

    app.on('activate', () => {
      const hasAppWindow = BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w !== trayMenuWin && w !== trayPinTipWin && w !== videoPreviewWin);
      if (!hasAppWindow) createWindow();
    });
  }).catch((error) => {
    // A startup failure used to be an unhandled rejection: no window, no
    // message, a process that looked like a double click that did nothing.
    // The cause is shown to the user.
    const text = error instanceof Error ? error.stack || error.message : String(error);
    console.error('[MAIN] startup failed:', text);
    dialog.showErrorBox('CyberViewer', `CyberViewer no pudo iniciarse / CyberViewer could not start:\n\n${text.slice(0, 600)}`);
    app.exit(1);
  });
}

app.on('window-all-closed', () => {
  // Hidden decoder and tray popup windows are helpers, not app windows: they
  // must not keep the process alive after the main window has really closed.
  destroyTrayPinTipWin();
  destroyVideoPreviewWindow();
  const hasAppWindow = BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w !== trayMenuWin && w !== trayPinTipWin && w !== videoPreviewWin);
  if (!hasAppWindow && process.platform !== 'darwin') app.quit();
});

// Win+Up / Win+Down are Windows gestures: the shell performs them and the key
// never reaches the app. A frameless window can be left out of them, so the
// same action runs here when the key does arrive, instead of doing nothing.
function applyWindowsSnapFallback(win, input) {
  if (input.type !== 'keyDown' || !input.meta) return false;
  if (input.alt || input.control || input.shift) return false;
  if (input.key !== 'Up' && input.key !== 'Down') return false;
  if (win.isDestroyed() || win.isFullScreen()) return false;
  if (!win.isMaximizable() && !win.isMinimizable()) return false;

  if (input.key === 'Up') {
    if (win.isMaximizable() && !win.isMaximized()) win.maximize();
  } else if (win.isMaximized()) {
    win.unmaximize();
  } else if (win.isMinimizable()) {
    win.minimize();
  }
  return true;
}

// Alt+F4 is the close shortcut even when the X is set to hide to the tray.
app.on('browser-window-created', (_event, window) => {
  // Alt+Tab (or any other focus loss) swallows the Alt keyup, so a stale flag
  // would turn a later X click into an explicit quit.
  window.on('blur', () => {
    altHeld = false;
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'Alt') altHeld = input.type !== 'keyUp';
    if (input.type === 'keyDown' && input.alt && input.key === 'F4') {
      event.preventDefault();
      // Mark the quit as user-requested: the renderer's beforeunload prevention
      // would otherwise cancel the quit and leave the window restored.
      isQuitting = true;
      quitRequested = true;
      quitCloseReadyReceived = false;
      app.quit();
      return;
    }
    if (applyWindowsSnapFallback(window, input)) event.preventDefault();
  });
});
