'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const appJs = read('js/app.js');
const mainJs = read('main.js');
const workspaceJs = read('js/workspace.js');
const youtubePlayer = read('js/youtube-player.js');
const videoPlayer = read('js/video-player.js');
const preloadJs = read('preload.js');
const html = read('CyberViewer.html');
const mediaProtocol = read('lib/media-protocol.js');
const appCss = read('css/app.css');
const ui = JSON.parse(read('i18n/ui.json'));

describe('recent media entries', () => {
  it('uses a single Recent heading in every shipped language', () => {
    assert.equal(ui.en.menu_recent, 'Recent');
    assert.equal(ui.es.menu_recent, 'Recientes');
    for (const lang of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      assert.ok(ui[lang].menu_recent);
      assert.ok(ui[lang].welcome_recent_collapse);
      assert.ok(ui[lang].welcome_recent_expand);
      assert.match(ui[lang].welcome_recent_collapse, /recent|recient|zuletzt|récen|recent|recent/i);
    }
    assert.equal(ui.en.menu_recent_empty, 'No recent items');
    assert.equal(ui.es.menu_recent_empty, 'Sin elementos recientes');
    assert.match(html, /id="welcome-recents-title" data-i18n="menu_recent">Recientes<\/h2>/);
  });

  it('stores YouTube videos and playlists with canonical links and titles', () => {
    assert.match(appJs, /function recentIsYouTube\(entry\) \{/);
    assert.match(appJs, /function recentEntryKey\(entry\) \{/);
    assert.match(appJs, /function getRecentLabels\(\) \{/);
    assert.match(appJs, /function recentEntryName\(entry\) \{/);
    assert.match(appJs, /function recentEntryIcon\(entry\) \{/);
    assert.match(appJs, /const youtube = recentIsYouTube\(filePath\);/);
    assert.match(appJs, /window\.CVYouTubeSource\.copyUrl\(filePath\)/);
    assert.match(appJs, /app\.recentLabels = nextLabels;/);
    assert.match(appJs, /CVI18n\.t\(source\?\.playlistId \? 'props_youtube_playlist' : 'props_youtube_video'\)/);
    assert.match(appJs, /function recentEntryIcon\(entry\) \{\s*if \(recentIsYouTube\(entry\)\) return 'youtube';/);
    assert.match(appJs, /iconWrap\.dataset\.mediaType = iconName;/);
    assert.match(appJs, /nameNode\.textContent = recentEntryName\(entryPath\);/);
    assert.match(appJs, /const name = opts\.isFolder \? fileNameFromPath\(entryPath\) : recentEntryName\(entryPath\);/);
    assert.match(appJs, /if \(recentIsYouTube\(filePath\)\) \{\s*if \(window\.CVYouTube && typeof window\.CVYouTube\.openUrl === 'function'\)/);
    assert.match(appJs, /app\.recentLabels = \{\};/);
    assert.match(appJs, /delete labels\[entry\];/);
  });

  it('records YouTube links only after playback starts and only once per tab', () => {
    assert.match(youtubePlayer, /if \(value\.state === 1 && !owner\.recentRecorded\) \{/);
    assert.match(youtubePlayer, /const url = window\.CVYouTubeSource\.copyUrl\(owner\);/);
    assert.match(youtubePlayer, /const playlist = isPlaylist\(\);/);
    assert.match(youtubePlayer, /const label = playlist \? '' : \(value\.title \|\| ''\);/);
    assert.match(youtubePlayer, /owner\.recentRecorded = true;/);
    assert.match(youtubePlayer, /window\.pushRecentFile\(url, label \? \{ label \} : undefined\)/);
    assert.match(youtubePlayer, /window\.electronAPI\.youtube\.metadata\(url\)/);
    assert.match(youtubePlayer, /window\.setRecentLabel\(url, meta\.title\)/);
    assert.match(appJs, /function setRecentLabel\(filePath, label\) \{/);
    assert.match(appJs, /const entry = getRecentFiles\(\)\.find\(/);
    assert.match(appJs, /labels\[entry\] = cleaned;/);
    assert.match(preloadJs, /metadata: value => ipcRenderer\.invoke\('youtube:metadata', value\)/);
    assert.match(mainJs, /ipcMain\.handle\('youtube:metadata', async \(event, value\) => \{/);
    assert.match(mainJs, /const source = parseYouTubeSource\(typeof value === 'string' \? value : value\?\.url\);/);
    assert.match(mainJs, /const metadata = await youtubeMetadata\.get\(source\);/);
    assert.doesNotMatch(youtubePlayer, /pushRecentFile[^;]*value\.error/);
  });

  it('records local media only after a successful play call', () => {
    const play = videoPlayer.slice(videoPlayer.indexOf('async function play()'), videoPlayer.indexOf('function toggle()'));
    assert.match(play, /await element\.play\(\);\s*if \(token === generation\) \{/);
    assert.match(play, /if \(!owner\.recentRecorded && owner\.file\?\.path && typeof window\.pushRecentFile === 'function'\) \{\s*owner\.recentRecorded = true;\s*window\.pushRecentFile\(owner\.file\.path\);/);
  });

  it('keeps YouTube links out of the image-only tray list and clears labels with history', () => {
    assert.match(mainJs, /const \{ parse: parseYouTubeSource \} = require\('\.\/js\/youtube-source'\);/);
    assert.match(mainJs, /recentFiles\.filter\(\(p\) => typeof p === 'string' && p && !parseYouTubeSource\(p\)\)/);
    assert.match(mainJs, /if \(!data\.app\.recentLabels \|\| typeof data\.app\.recentLabels !== 'object' \|\| Array\.isArray\(data\.app\.recentLabels\)\) \{/);
    assert.match(mainJs, /recentFiles: \[\], recentLabels: \{\}/);
  });

  it('hydrates recent thumbnails lazily and prunes stale cache files', () => {
    assert.match(appJs, /function syncRecentThumbCache\(entries\) \{/);
    assert.match(appJs, /window\.electronAPI\.syncRecentThumbs\(entries\)/);
    assert.match(appJs, /function hydrateRecentThumbs\(entries\) \{/);
    assert.match(appJs, /window\.electronAPI\.getRecentThumbnail\(entryPath\)/);
    assert.match(appJs, /!document\.body\.classList\.contains\('empty-state'\) \|\| welcomeRecentsCollapsed/);
    assert.match(appJs, /recentThumbNodes\.set\(recentEntryKey\(entryPath\), iconWrap\)/);
    assert.match(appJs, /function resetRecentThumbnailCache\(\) \{/);
    assert.match(appJs, /resetRecentThumbnailCache\(\);/);
    assert.match(preloadJs, /getRecentThumbnail: \(entry\) => ipcRenderer\.invoke\('get-recent-thumbnail', entry\)/);
    assert.match(preloadJs, /syncRecentThumbs: \(entries\) => ipcRenderer\.invoke\('recent-thumbs:sync', entries\)/);
    assert.match(mainJs, /const recentThumbsPath = path\.join\(app\.getPath\('userData'\), 'recent_thumbs'\);/);
    assert.match(mainJs, /ipcMain\.handle\('recent-thumbs:sync'/);
    assert.match(mainJs, /ipcMain\.handle\('get-recent-thumbnail'/);
    assert.match(mainJs, /pruneRecentThumbs\(recentThumbsPath, \[\]\)/);
    assert.match(mainJs, /syncRecentThumbEntries\(startupSettings\.app && startupSettings\.app\.recentFiles\)/);
    assert.match(mainJs, /pathAllowlist\.allow\(recentThumbsPath\)/);
    assert.ok(mediaProtocol.includes('thumb_cache|recent_thumbs'));
    assert.match(appCss, /\.welcome-recents-thumb \{[^}]*object-fit: cover;/);
    assert.match(appCss, /\.welcome-recents-item-icon\.has-thumb svg \{ display: none; \}/);
  });

  it('restores global sidebar state after Home when per-tab state is disabled', () => {
    assert.match(workspaceJs, /let sidebarBeforeWelcome = null;/);
    assert.match(workspaceJs, /if \(!isWelcome\(model\.active\) && !sidebarBeforeWelcome\) sidebarBeforeWelcome = \{ open: !!state\.sidebarOpen \};/);
    assert.match(workspaceJs, /else if \(sidebarBeforeWelcome && typeof setSidebarOpen === 'function' &&\s*sidebarBeforeWelcome\.open !== !!state\.sidebarOpen\) \{\s*setSidebarOpen\(sidebarBeforeWelcome\.open, \{ persist: false, scan: false \}\);/);
    assert.match(workspaceJs, /sidebarBeforeWelcome = null;/);
    assert.match(appJs, /if \(open && window\.CVWorkspace\?\.model\?\.active\?\.welcome\) open = false;/);
  });
});
