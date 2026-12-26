'use strict';

// Help link targets shared by the tray menu dispatcher in main.js.
const TRAY_HELP_URLS = Object.freeze({
  docs: 'https://github.com/CyberGems/CyberViewer/wiki',
  faq: 'https://github.com/CyberGems/CyberViewer/wiki/FAQ',
  changelog: 'https://github.com/CyberGems/CyberViewer/blob/main/CHANGELOG.md',
  issues: 'https://github.com/CyberGems/CyberViewer/issues',
  website: 'https://cybergems.org',
  donate: 'https://github.com/CyberGems/CyberViewer#%EF%B8%8F-donate'
});

/** Same plain-text snapshot for the About copy button and both Help menus. */
function formatDiagnosticInfo(d, locale) {
  if (!d) return '';
  const platformLabel = d.platform === 'win32' ? 'Windows'
    : d.platform === 'darwin' ? 'macOS'
      : d.platform === 'linux' ? 'Linux' : d.platform;
  return [
    `CyberViewer ${d.app}${d.portable ? ' (Portable)' : ''}`,
    `Electron: ${d.electron}`,
    `Chrome: ${d.chrome}`,
    `Node: ${d.node}`,
    `OS: ${platformLabel} ${d.osRelease} (${d.arch})`,
    `Portable: ${d.portable ? 'Yes' : 'No'}`,
    `Locale: ${locale || 'en'}`
  ].join('\n');
}

function shouldShowTrayPinReminder(previousCloseToTray, nextCloseToTray, dismissed) {
  return !previousCloseToTray && !!nextCloseToTray && !dismissed;
}

function taskbarSettingsUri() {
  return 'ms-settings:taskbar';
}

function taskbarSettingsLaunch(platform, helperAvailable) {
  return {
    uri: taskbarSettingsUri(),
    method: platform === 'win32' && !!helperAvailable ? 'native' : 'uri'
  };
}

module.exports = {
  TRAY_HELP_URLS,
  formatDiagnosticInfo,
  shouldShowTrayPinReminder,
  taskbarSettingsUri,
  taskbarSettingsLaunch
};
