'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.send('win-minimize'),
  maximize: () => ipcRenderer.send('win-maximize'),
  close: () => ipcRenderer.send('win-close'),
  setFullScreen: (flag) => ipcRenderer.invoke('win-set-fullscreen', !!flag),
  isFullScreen: () => ipcRenderer.invoke('win-is-fullscreen'),
  youtube: {
    open: (id, value, bounds) => ipcRenderer.invoke('youtube:open', id, value, bounds),
    resize: (id, bounds) => ipcRenderer.send('youtube:resize', id, bounds),
    resizeNow: (id, bounds) => ipcRenderer.sendSync('youtube:resize', id, bounds),
    command: (id, value) => ipcRenderer.send('youtube:command', id, value),
    close: id => ipcRenderer.send('youtube:close', id),
    metadata: value => ipcRenderer.invoke('youtube:metadata', value),
    onState: callback => {
      const handler = (_event, value) => callback(value);
      ipcRenderer.on('youtube:state', handler);
      return () => ipcRenderer.removeListener('youtube:state', handler);
    }
  },
  onWinState: (cb) => ipcRenderer.on('win-state', (_, state) => cb(state)),
  onFullscreenChanged: (cb) => {
    const handler = (_, isFs) => cb(!!isFs);
    ipcRenderer.on('fullscreen-changed', handler);
    return () => ipcRenderer.removeListener('fullscreen-changed', handler);
  },

  getSettings: () => ipcRenderer.invoke('get-settings'),
  getFileAssociations: () => ipcRenderer.invoke('get-file-associations'),
  openDefaultAppsSettings: () => ipcRenderer.invoke('open-default-apps-settings'),
  getVersion: () => ipcRenderer.invoke('get-version'),
  getDiagnostics: () => ipcRenderer.invoke('get-diagnostics'),
  copyDiagnostics: () => ipcRenderer.invoke('copy-diagnostics'),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  clearThumbnailCache: () => ipcRenderer.invoke('clear-thumbnail-cache'),
  thumbnailCacheStats: () => ipcRenderer.invoke('thumbnail-cache:stats'),
  openTaskbarSettings: () => ipcRenderer.invoke('open-taskbar-settings'),
  showTrayPinTip: (options) => ipcRenderer.invoke('tray-pin-tip:show', options || {}),
  onTrayPinTipDismissed: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('tray-pin-tip-dismissed', handler);
    return () => ipcRenderer.removeListener('tray-pin-tip-dismissed', handler);
  },
  saveSettings: (settings) => ipcRenderer.send('save-settings', settings),
  exportSettingsBackup: (settings) => ipcRenderer.invoke('settings:export-backup', settings),
  importSettingsBackup: () => ipcRenderer.invoke('settings:import-backup'),

  autoBackupDir: () => ipcRenderer.invoke('auto-backup:dir'),
  autoBackupList: () => ipcRenderer.invoke('auto-backup:list'),
  autoBackupRun: () => ipcRenderer.invoke('auto-backup:run'),
  autoBackupPickFolder: () => ipcRenderer.invoke('auto-backup:pick-folder'),
  autoBackupOpenFolder: () => ipcRenderer.invoke('auto-backup:open-folder'),
  autoBackupRestore: (filePath) => ipcRenderer.invoke('auto-backup:restore', filePath),
  autoBackupDelete: (filePath) => ipcRenderer.invoke('auto-backup:delete', filePath),

  showNativeTabMenu: items => ipcRenderer.invoke('tabs:native-context-menu', items),
  openDevTools: () => ipcRenderer.send('win-devtools'),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (e, path) => cb(path)),
  pathForFile: (file) => webUtils.getPathForFile(file),
  workspaceReady: () => ipcRenderer.send('workspace-ready'),
  finishWorkspaceClose: () => ipcRenderer.send('workspace-close-ready'),
  onSuspendWorkspace: (cb) => ipcRenderer.on('suspend-workspace', () => cb()),
  loadSession: () => ipcRenderer.invoke('session:load'),
  saveSession: (snapshot) => ipcRenderer.invoke('session:save', snapshot),
  saveSessionDraft: (base64) => ipcRenderer.invoke('session:save-draft', base64),
  clearSession: () => ipcRenderer.invoke('session:clear'),
  onWindowBlur: (cb) => ipcRenderer.on('window-blur', () => cb()),
  onWindowRestore: (cb) => ipcRenderer.on('window-restore', () => cb()),
  getPointerInWindow: () => ipcRenderer.invoke('win-pointer-position'),
  onConfirmFirstClose: (cb) => ipcRenderer.on('confirm-first-close', () => cb()),
  respondFirstClose: (action, remember) => ipcRenderer.invoke('first-close-choice', action, !!remember),
  scanFolder: (path) => ipcRenderer.invoke('scan-folder', path),
  getThumbnail: (path, opts) => ipcRenderer.invoke('get-thumbnail', path, opts || {}),
  getRecentThumbnail: (entry) => ipcRenderer.invoke('get-recent-thumbnail', entry),
  syncRecentThumbs: (entries) => ipcRenderer.invoke('recent-thumbs:sync', entries),
  onMediaRead: callback => {
    const handler = (_event, value) => callback(value);
    ipcRenderer.on('media-read', handler);
    return () => ipcRenderer.removeListener('media-read', handler);
  },
  toMediaUrl: (path) => ipcRenderer.invoke('to-media-url', path),
  registerPaths: (paths) => ipcRenderer.invoke('register-paths', paths),
  getDefaultSaveDir: () => ipcRenderer.invoke('get-default-save-dir'),
  onMenuAction: (cb) => ipcRenderer.on('menu-action', (e, data) => cb(data)),
  getMonitors: () => ipcRenderer.invoke('get-monitors'),
  openFile: () => ipcRenderer.invoke('open-file-dialog'),
  openFolder: () => ipcRenderer.invoke('open-folder-dialog'),
  openFolderPath: (dirPath) => ipcRenderer.invoke('open-folder-path', dirPath),
  saveImage: (data) => ipcRenderer.invoke('save-image', data),
  exportImageToPdf: (data) => ipcRenderer.invoke('export-image-pdf', data),
  printImage: (data) => ipcRenderer.invoke('print-image', data),
  copyImage: (path) => ipcRenderer.send('copy-image', path),
  copyImageBuffer: (base64) => ipcRenderer.send('copy-image-buffer', base64),
  readClipboardImage: () => ipcRenderer.invoke('clipboard:read-image'),
  readClipboardText: () => ipcRenderer.invoke('clipboard:read-text'),
  probeClipboard: () => ipcRenderer.invoke('clipboard:probe'),
  moveToTrash: (path) => ipcRenderer.invoke('move-to-trash', path),
  setWallpaper: (path, style) => ipcRenderer.invoke('set-wallpaper', path, style),
  setWallpaperFromData: (data, ext, style) => ipcRenderer.invoke('set-wallpaper-data', data, ext, style),
  onOpenSettings: (cb) => ipcRenderer.on('open-settings', () => cb()),
  onRecentFilesCleared: (cb) => ipcRenderer.on('recent-files-cleared', () => cb()),
  showItemInFolder: (path) => ipcRenderer.send('show-item-in-folder', path),
  openContainingFolder: (path) => ipcRenderer.invoke('open-containing-folder', path),
  openNativeProperties: (path) => ipcRenderer.send('open-native-properties', path),
  getFileInfo: (path) => ipcRenderer.invoke('get-file-info', path),
    analyzeWaveform: (path, duration, requestId) => ipcRenderer.invoke('waveform:analyze', path, duration, requestId),
    cancelWaveformAnalysis: requestId => ipcRenderer.send('waveform:cancel', requestId),
    onWaveformProgress: callback => {
      const handler = (_event, value) => callback(value);
      ipcRenderer.on('waveform:progress', handler);
      return () => ipcRenderer.removeListener('waveform:progress', handler);
    },
    openWaveformCache: path => ipcRenderer.invoke('waveform-cache:open', path),
  saveWaveformCache: (id, snapshot, generation) => ipcRenderer.invoke('waveform-cache:save', id, snapshot, generation),
  waveformCacheStats: () => ipcRenderer.invoke('waveform-cache:stats'),
  clearWaveformCache: () => ipcRenderer.invoke('waveform-cache:clear'),
  onWaveformCacheCleared: callback => {
    const handler = () => callback();
    ipcRenderer.on('waveform-cache-cleared', handler);
    return () => ipcRenderer.removeListener('waveform-cache-cleared', handler);
  },
  getSubtitles: (path) => ipcRenderer.invoke('get-subtitles', path),
  getVideoAudioCodec: (path) => ipcRenderer.invoke('get-video-audio-codec', path),
  primeVideoPreview: () => ipcRenderer.send('prime-video-preview'),
  getVideoPreviewFrame: (path, time) => ipcRenderer.invoke('get-video-preview-frame', path, time),
  getAudioTags: (path) => ipcRenderer.invoke('get-audio-tags', path),
  readMp3Tags: (path) => ipcRenderer.invoke('mp3-tags:read', path),
  writeMp3Tags: (path, payload) => ipcRenderer.invoke('mp3-tags:write', path, payload),
  pickMp3Cover: () => ipcRenderer.invoke('mp3-tags:pick-cover'),
  prepareMp3Cover: (payload) => ipcRenderer.invoke('mp3-tags:prepare-cover', payload),
  saveMp3Cover: (payload) => ipcRenderer.invoke('mp3-tags:save-cover', payload),
  analyzeMp3Gain: (path) => ipcRenderer.invoke('mp3-tags:analyze-gain', path),
  analyzeMp3Bpm: (path) => ipcRenderer.invoke('mp3-tags:analyze-bpm', path),
  validatePaths: (paths) => ipcRenderer.invoke('validate-paths', paths),
  showSaveDialog: (options) => ipcRenderer.invoke('show-save-dialog', options),
  registerContextMenu: (enable, lang) => ipcRenderer.invoke('register-context-menu', enable, lang),
  uiReady: () => ipcRenderer.send('ui-ready'),

  // Updates (electron-updater) — download/install always user-requested
  getUpdateInfo: () => ipcRenderer.invoke('update:get-info'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: (version) => ipcRenderer.invoke('update:download', version),
  cancelUpdateDownload: (version) => ipcRenderer.invoke('update:cancel-download', version),
  installUpdate: (version) => ipcRenderer.invoke('update:install', version),
  openReleasesPage: () => ipcRenderer.invoke('update:open-releases'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  starRepository: () => ipcRenderer.invoke('github:star'),
  getUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  onUpdateStatus: (cb) => {
    const handler = (_, status) => cb(status);
    ipcRenderer.on('update:status', handler);
    return () => ipcRenderer.removeListener('update:status', handler);
  },
  checkUpdates: () => ipcRenderer.invoke('update:check')
});
