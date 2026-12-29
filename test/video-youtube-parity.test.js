'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const html = read('CyberViewer.html');
const player = read('js/video-player.js');
const appJs = read('js/app.js');
const css = read('css/video.css');

describe('video player youtube parity (phase 1)', () => {
  it('adds prev/next video transport buttons driven by folder siblings', () => {
    // Both arrows stay in the bar; without a sibling they render disabled
    // with their own hint instead of disappearing.
    assert.match(html, /<button type="button" id="video-prev">/);
    assert.match(html, /<button type="button" id="video-next">/);
    assert.match(player, /function videoSibling\(direction\) \{/);
    assert.match(player, /window\.CVFormats\.isVideo\(candidate\.file\.path\)/);
    assert.match(player, /function syncSiblings\(\) \{/);
    assert.match(player, /classList\.toggle\('is-disabled', !hasPrev\)/);
    assert.match(player, /\$\('video-prev'\)\.addEventListener\('click', \(\) => openSibling\(-1\)\)/);
  });

  it('adds a persistent same-folder autoplay-next switch for video and audio', () => {
    assert.match(html, /id="video-auto-advance" role="switch" aria-checked="true" aria-disabled="false"/);
    assert.match(html, /class="video-auto-advance-track"/);
    assert.match(player, /const mediaFolderKey = image => \{/);
    assert.match(player, /mediaFolderKey\(candidate\) === folder/);
    assert.match(player, /const autoDisabled = !hasNext \|\| element\.loop;/);
    assert.match(player, /auto\.setAttribute\('aria-disabled', String\(autoDisabled\)\)/);
    assert.match(player, /auto\.setAttribute\('aria-checked', String\(autoEnabled && !element\.loop\)\)/);
    assert.match(player, /media_auto_advance_loop_audio' : 'media_auto_advance_loop_video/);
    assert.match(player, /media_auto_advance_no_audio' : 'media_auto_advance_no_video/);
    assert.match(player, /const navigationPlayback = pendingPlayback\?\.path === mediaPathKey\(image\.file\.path\) \? pendingPlayback.play : null;/);
    assert.match(player, /navigationPlayback \?\? window\.CVMedia\.shouldPlayMediaOnOpen/);
    assert.match(player, /playAfterOpen = !element\.paused && !element\.ended/);
    assert.match(player, /openSibling\(1, \{ playAfterOpen: true \}\)/);
    assert.match(player, /element\.addEventListener\('ended', advanceOnEnded\)/);
    assert.match(player, /const enabled = state\.settings\.app\.mediaAutoAdvance === false;\s*state\.settings\.app\.mediaAutoAdvance = enabled;/);
    assert.match(appJs, /'video-prev', 'video-next', 'video-loop', 'video-auto-advance', 'audio-equalizer-toggle'/);
    assert.match(appJs, /videoAutoplay: true,\s*mediaAutoAdvance: true,/);
    assert.match(read('main.js'), /typeof data\.app\.mediaAutoAdvance !== 'boolean'\) data\.app\.mediaAutoAdvance = true;/);
    assert.match(read('main.js'), /videoAutoplay: true,\s*mediaAutoAdvance: true,/);
    const styles = read('css/app.css');
    assert.match(styles, /--cyber-media-switch-off:/);
    assert.match(styles, /--cyber-media-switch-knob:/);
    assert.match(styles, /--cyber-media-switch-on:/);
    assert.match(css, /#video-auto-advance\[aria-checked="true"\] \.video-auto-advance-track \{ background: var\(--cyber-media-switch-on\); \}/);
    const ui = JSON.parse(read('i18n/ui.json'));
    for (const lang of ['en', 'es']) {
      for (const key of ['media_auto_advance_on', 'media_auto_advance_off', 'media_auto_advance_no_video', 'media_auto_advance_no_audio', 'media_auto_advance_loop_video', 'media_auto_advance_loop_audio']) {
        assert.ok(typeof ui[lang][key] === 'string' && ui[lang][key].trim(), `${lang}.${key} should be defined`);
      }
    }
    assert.match(ui.en.media_auto_advance_on, /next file in this folder/);
    assert.match(ui.es.media_auto_advance_on, /siguiente archivo de esta carpeta/);
  });

  it('pauses on video click with double-click discrimination', () => {
    assert.match(player, /\$\('viewer-wrap'\)\.addEventListener\('click', \(event\) => \{\s*if \(!active\(\) \|\| window\.CVYouTube\.active\(\)\) return;/);
    assert.match(player, /if \(videoClickTimer\) return;\s*videoClickTimer = setTimeout\(\(\) => \{\s*videoClickTimer = null;\s*void toggle\(\);\s*\}, 230\);/);
    assert.match(player, /function handleVideoDblClick\(\) \{\s*if \(videoClickTimer\) \{ clearTimeout\(videoClickTimer\); videoClickTimer = null; \}/);
    assert.match(appJs, /if \(window\.CVVideo\.active\(\)\) \{ window\.CVVideo\.handleVideoDblClick\(\); return; \}/);
    assert.match(player, /return \{ element, active, load, unload, toggle, toggleMute, seekBy, sync, syncTools, localize, initialize, imageActions, reveal, closeMenu, handleVideoDblClick, cyclePlaybackRate, setPlaybackRate, preferences,\s*openTiming:/);
  });

  it('adds a youtube-style speed panel with display, track and presets', () => {
    assert.match(html, /id="video-speed-display"/);
    assert.match(html, /id="video-speed-track" class="video-speed-track" role="slider" tabindex="0"/);
    assert.match(html, /id="video-speed-fill" class="video-speed-fill"/);
    assert.match(html, /id="video-speed-thumb" class="video-speed-thumb"/);
    assert.match(html, /id="video-speed-presets"/);
    assert.match(html, /data-rate="3"/);
    assert.match(player, /\$\('video-speed-display'\)\.textContent = `\$\{rate\.toFixed\(2\)\}×`;/);
    assert.match(player, /\$\('video-speed-fill'\)\.style\.width = `\$\{pct\}%`;/);
    assert.match(player, /\$\('video-speed-thumb'\)\.style\.left = `\$\{pct\}%`;/);
    assert.match(player, /0\.25 \+ Math\.round\(\(ratio \* 2\.75\) \/ 0\.05\) \* 0\.05/);
    assert.match(player, /speedTrack\.setPointerCapture\(event\.pointerId\);/);
    assert.match(player, /bindSpeedStep\(\$\('video-speed-minus'\), -1\);/);
    assert.match(player, /bindSpeedStep\(\$\('video-speed-plus'\), 1\);/);
    assert.match(player, /rate = Math\.max\(0\.25, Math\.min\(3, rate\)\);/);
    assert.match(player, /const SPEEDS = \[0\.25, 0\.5, 0\.75, 1, 1\.25, 1\.5, 1\.75, 2, 3\];/);
    assert.match(player, /function cyclePlaybackRate\(direction\) \{/);
    assert.match(appJs, /key === '>' \|\| key === '<'\) \{ e\.preventDefault\(\); if \(!e\.repeat\) window\.CVVideo\.cyclePlaybackRate\(key === '>' \? 1 : -1\);/);
    assert.match(player, /localStorage\.setItem\('cv_video_rate', String\(rate\)\)/);
  });

  it('keeps Loop in the transport bar as a themed toggle instead of a More menu switch', () => {
    assert.match(html, /<div class="video-actions">[\s\S]*?id="video-loop" aria-pressed="false"/);
    assert.doesNotMatch(html, /id="video-loop" role="switch"/);
    assert.match(player, /\$\('video-loop'\)\.setAttribute\('aria-pressed', String\(element\.loop\)\)/);
    assert.match(css, /#video-loop\[aria-pressed="true"\][\s\S]*?var\(--cyber-accent-ink\)/);
  });

  it('keeps Loop and autoplay-next mutually exclusive', () => {
    assert.match(player, /if \(element\.loop\) state\.settings\.app\.mediaAutoAdvance = false;/);
    assert.match(player, /if \(enabled && element\.loop\) \{\s*element\.loop = false;\s*persistVideoPrefs\(\);/);
    assert.match(player, /if \(element\.loop && prefs\.mediaAutoAdvance !== false\) \{\s*prefs\.mediaAutoAdvance = false;/);
  });

  it('offers local media and official YouTube actions without a player overlay', () => {
    assert.match(html, /id="youtube-import"><span data-i18n="youtube_import"/);
    assert.match(html, /id="youtube-browser" data-i18n-aria="youtube_browser"/);
    assert.match(read('js/youtube-player.js'), /\$\('youtube-import'\)\.addEventListener\('click', \(\) => \{ window\.CVVideo\.closeMenu\(\); void openImageDialog\(\); \}\)/);
    assert.match(read('js/youtube-player.js'), /window\.CVYouTubeSource\.externalUrl\(owner, \{ videoId: info\?\.videoId, time: info\?\.time \}\)/);
    assert.match(read('css/youtube.css'), /body\.youtube-active #drag-overlay \{ display: none !important; \}/);
    const ui = JSON.parse(read('i18n/ui.json'));
    for (const lang of ['en', 'es']) assert.ok(ui[lang].youtube_import.trim());
  });

  it('hides native YouTube before overlays paint without pausing playback', () => {
    const renderer = read('js/youtube-player.js');
    const native = read('lib/youtube-player.js');
    assert.match(renderer, /visible: keepPlaying && !overlay, keepPlaying/);
    assert.match(renderer, /\.modal-overlay\.active, #update-popup\.visible, #main-menu\.open/);
    assert.match(renderer, /\.menu-sub\.submenu-portal-open, #custom-ctx-menu\.open/);
    assert.match(renderer, /new MutationObserver\(\(\) => syncResize\(\)\)/);
    assert.match(renderer, /hideInterfaceMenus\(\);/);
    assert.match(read('preload.js'), /resizeNow: \(id, bounds\) => ipcRenderer\.sendSync\('youtube:resize', id, bounds\)/);
    assert.match(read('main.js'), /event\.returnValue = youtubePlayer\.resize\(id, bounds\);/);
    assert.match(native, /backgroundThrottling: false, disableRendererBackgrounding: true/);
    assert.match(native, /const active = bounds\?\.keepPlaying === true && width >= 200 && height >= 200;/);
    assert.match(native, /const visible = active && bounds\?\.visible === true;/);
    assert.match(native, /this\.view\.setVisible\(visible\);/);
    assert.match(native, /if \(!active\) this\.command\(id, \{ action: 'pause' \}\);/);
    assert.doesNotMatch(native, /if \(!visible\) this\.command|setIgnoreMouseEvents/);
  });

  it('dismisses and defocuses menus before opening dialogs', () => {
    assert.match(appJs, /if \(mainMenu && focused && submenuPortal\.contains\(mainMenu, focused\)\) focused\.blur\(\);/);
    assert.match(appJs, /function openModal\(id(?:, \{ focus = null \} = \{\})?\) \{[\s\S]*?hideInterfaceMenus\(\);\s*el\.classList\.add\('active'\);/);
    assert.match(appJs, /const root = cat\._submenuPortalRoot \|\| cat\.closest\('\.menu-panel'\);\s*if \(!root \|\| !root\.classList\.contains\('open'\) \|\| document\.body\.classList\.contains\('modal-open'\)\) \{/);
  });

  it('shows the current thumbnail while the native YouTube view is hidden', () => {
    const renderer = read('js/youtube-player.js');
    assert.match(html, /<img id="youtube-poster" alt="" aria-hidden="true" decoding="async" hidden>/);
    assert.match(renderer, /function updatePoster\(videoId\) \{/);
    assert.match(renderer, /https:\/\/i\.ytimg\.com\/vi\/\$\{encodeURIComponent\(videoId\)\}\//);
    assert.match(renderer, /const hidden = value\.visible \|\| !value\.keepPlaying \|\| !poster\.complete \|\| !poster\.naturalWidth;\s*if \(poster\.hidden !== hidden\) poster\.hidden = hidden;/);
    assert.match(read('css/youtube.css'), /#youtube-poster \{[^}]*object-fit: contain;[^}]*pointer-events: none;/);
  });

  it('drives every modal backdrop from the configurable opacity tokens', () => {
    const styles = read('css/app.css');
    assert.match(styles, /--cyber-modal-overlay-opacity:\s*0\.84;/);
    assert.match(styles, /--cyber-modal-settings-opacity:\s*0\.70;/);
    assert.match(styles, /--cyber-modal-soft-opacity:\s*0\.55;/);
    assert.match(styles, /\.modal-overlay \{[^}]*background: rgba\(var\(--cyber-shell-deep-rgb\), var\(--cyber-modal-overlay-opacity\)\);/);
    assert.match(styles, /#modal-config \{[^}]*background: rgba\(var\(--cyber-shell-void2-rgb\), var\(--cyber-modal-settings-opacity\)\);/);
    assert.match(styles, /body\.video-active #modal-cyber-confirm \{[^}]*background: rgba\(var\(--cyber-shell-deep-rgb\), var\(--cyber-modal-soft-opacity\)\);/);
    assert.match(styles, /#about-overlay \{[^}]*background: rgba\(var\(--cyber-shell-deep-rgb\), var\(--cyber-modal-soft-opacity\)\);/);
  });

  it('shows a video shortcut sheet when a video is active', () => {
    assert.match(html, /id="shortcuts-grid-image"/);
    assert.match(html, /id="shortcuts-grid-video" hidden/);
    assert.match(html, /data-i18n="shortcuts_sec_playback"/);
    assert.match(html, /data-i18n="video_speed_keys"/);
    assert.match(appJs, /gridImage\.hidden = video;\s*gridVideo\.hidden = !video;/);
  });

  it('shows a seek hover preview with timestamp', () => {
    assert.match(html, /id="video-seek-preview" hidden/);
    assert.match(html, /id="video-preview" muted preload="metadata"/);
    assert.match(player, /video-seek'\)\.addEventListener\('mousemove'/);
    // The preview seeks via fastSeek (nearest keyframe) when available, with
    // an exact-seek fallback for engines without it.
    assert.match(player, /if \(typeof previewVideo\.fastSeek === 'function'\) previewVideo\.fastSeek\(target\);/);
    assert.match(player, /else previewVideo\.currentTime = target;/);
    assert.match(css, /#video-seek-preview \{/);
    assert.match(css, /#video-overlay-flash \{/);
    assert.match(css, /@keyframes video-flash \{/);
    // The speed slider gets its own progress track (the shared seek track rule
    // left it invisible) and the More button keeps its hover while open.
    assert.match(css, /\.video-speed-track \{[^}]*position: relative;[^}]*touch-action: none;/);
    assert.match(css, /\.video-speed-fill \{[^}]*background: var\(--cyber-accent\);/);
    assert.match(css, /\.video-speed-thumb \{[^}]*background: rgb\(var\(--cyber-text-2-rgb\)\);\s*border: 2px solid var\(--cyber-accent\);/);
    assert.match(css, /#video-more\[aria-expanded="true"\], #video-more\[aria-expanded="true"\]:hover \{ background: rgba\(var\(--cyber-tint-rgb\), 0\.12\); \}/);
  });

  it('flashes youtube-style overlay icons on play and holds the pause badge', () => {
    assert.match(player, /const FLASH_PLAY = /);
    assert.match(player, /const FLASH_PAUSE = /);
    assert.match(player, /element\.addEventListener\('play', \(\) => \{ if \(Date\.now\(\) - loadedAt > 400\) flashOverlay\(FLASH_PLAY\); \}\)/);
    assert.match(player, /element\.addEventListener\('pause', \(\) => \{ if \(owner\?\.loaded\) flashOverlay\(FLASH_PAUSE, true\); \}\)/);
    // The play badge stays on screen for a full second, twice the original
    // half-second fade, so the confirmation is easy to catch.
    assert.match(css, /#video-overlay-flash\.run \{ animation: video-flash 1s ease forwards; \}/);
    assert.match(css, /#video-overlay-flash\.held \{ animation: video-flash-hold 0\.3s ease forwards; \}/);
    assert.match(css, /body\.video-idle #video-overlay-flash \{ opacity: 0 !important; \}/);
  });

  it('persists loop, volume and mute across sessions', () => {
    assert.match(player, /function persistVideoPrefs\(\) \{/);
    assert.match(player, /app\.videoLoop = element\.loop;/);
    assert.match(player, /app\.videoMuted = element\.muted;/);
    assert.match(player, /video-loop'\)\.addEventListener\('click', \(\) => \{\s*element\.loop = !element\.loop;\s*if \(element\.loop\) state\.settings\.app\.mediaAutoAdvance = false;\s*persistVideoPrefs\(\);\s*sync\(\);\s*\}\)/);
    assert.match(player, /element\.volume = volume;\s*element\.muted = volume === 0;\s*if \(volume > 0\) lastAudibleVolume = volume;\s*persistVideoPrefs\(\);/);
    assert.match(player, /element\.loop = prefs\.videoLoop === true;/);
    assert.match(player, /element\.muted = prefs\.videoMuted === true;/);
    assert.match(read('main.js'), /data\.app\.videoLoop === undefined/);
    assert.match(read('main.js'), /data\.app\.videoVolume = 1;/);
    assert.match(appJs, /videoLoop: false,\s*videoVolume: 1,\s*videoMuted: false,/);
  });

  it('parks the volume thumb at zero while muted or without audio', () => {
    assert.ok(player.includes('const parked = unavailable || element.muted || element.volume === 0;'));
    assert.ok(player.includes("$('video-volume').value = parked ? '0' : String(element.volume);"));
    assert.ok(player.includes("if (element.volume === 0) element.volume = lastAudibleVolume > 0 ? lastAudibleVolume : 1;"));
    assert.ok(player.includes('if (volume > 0) lastAudibleVolume = volume;'));
  });

  it('delegates speed, volume and mute to the YouTube embed', () => {
    const embed = read('js/youtube-embed.js');
    const native = read('lib/youtube-player.js');
    assert.match(embed, /case 'rate': player\.setPlaybackRate\(/);
    assert.match(embed, /case 'volume':/);
    assert.match(embed, /player\.setVolume\(volume \* 100\)/);
    assert.match(embed, /case 'muted': if \(command\.muted\) player\.mute\(\); else player\.unMute\(\);/);
    assert.match(embed, /if \(Number\.isFinite\(options\.rate\)\) player\.setPlaybackRate\(/);
    assert.match(native, /'toggle', 'pause', 'seek', 'mute', 'muted', 'rate', 'volume', 'next', 'previous', 'loop'/);
    assert.match(native, /rate: Number\.isFinite\(value\.rate\)/);
    assert.match(player, /if \(window\.CVYouTube\.active\(\)\) window\.CVYouTube\.command\('rate', \{ rate \}\);/);
    assert.match(player, /window\.CVYouTube\.command\('muted', \{ muted \}\);/);
    assert.match(player, /window\.CVYouTube\.command\('volume', \{ volume \}\);/);
    assert.match(player, /function preferences\(\) \{/);
    assert.match(read('js/youtube-player.js'), /\.\.\.window\.CVVideo\.preferences\(\),/);
  });

  it('unifies transport tooltip placement and slims the window diagnostics', () => {
    assert.doesNotMatch(html, /id="video-play" class="tooltip-right"/);
    assert.doesNotMatch(html, /id="video-back" class="tooltip-right"/);
    assert.match(html, /id="video-fullscreen" class="tooltip-align-right"/);
    assert.match(html, /id="video-more" class="tooltip-align-right"/);
    // Prev/next join the outlined stroke family of the play triangle
    assert.doesNotMatch(css, /#video-prev svg, #video-next svg \{ fill: currentColor/);
    // window-persist entries carry only the saved facts, and the log cap is 120
    assert.match(read('main.js'), /diagWindow\('window-persist', \{\s*saved:/);
    assert.doesNotMatch(read('main.js'), /diagWindow\('window-persist', \{\s*live:/);
    assert.match(read('main.js'), /lines\.slice\(-120\)\.join\('\\n'\)/);
  });

  it('keeps every More menu row iconized and the confirm overlay readable on video', () => {
    for (const id of ['video-open', 'video-youtube', 'video-properties', 'video-autoplay']) {
      const row = html.match(new RegExp(`id="${id}"[\\s\\S]*?</button>`));
      assert.ok(row && row[0].includes('menu-ico'), `${id} must carry a menu icon`);
    }
    // Speed left the More menu for the transport bar (next to forward), and
    // the audio info row was dropped: the volume control carries the state.
    assert.doesNotMatch(html, /id="video-speed-row"/);
    assert.doesNotMatch(html, /id="video-audio-info"|id="video-audio-note"/);
    assert.match(html, /id="video-speed"[^>]*data-tooltip-kbd="&gt; &lt;"/);
    assert.match(html, /id="video-speed-panel" class="menu-panel"/);
    const ui = JSON.parse(read('i18n/ui.json'));
    for (const lang of ['en', 'es']) {
      for (const key of ['video_audio_info', 'video_audio_available', 'video_audio_pending', 'video_no_audio']) {
        assert.ok(!(key in ui[lang]), `${lang}.${key} should be gone`);
      }
      for (const key of ['video_no_prev', 'video_no_next', 'props_no_audio']) {
        assert.ok(typeof ui[lang][key] === 'string' && ui[lang][key].trim().length > 0, `${lang}.${key} should be defined`);
      }
    }
    assert.match(css, /#video-menu \.menu-ico \{ width: 14px; height: 14px;/);
    // Titlebar filename keeps room for descenders (g, y)
    assert.match(read('css/app.css'), /\.titlebar-filename\s*\{[^}]*font: 600 12px\/1\.3 var\(--font-ui\);/);
    // The confirm overlay keeps the paused frame recognizable in video mode
    assert.match(read('css/app.css'), /body\.video-active #modal-cyber-confirm\s*\{[^}]*backdrop-filter: blur\(3px\);/);
    // The confirm dialog reuses the context menu's trash glyph from the shared
    // catalog instead of duplicating the SVG inside showCyberConfirm().
    assert.match(appJs, /const glyph = icon \|\| \(danger \? 'trash' : 'alert'\);/);
    assert.match(appJs, /const glyphSvg = iconHtml\(glyph\);/);
    assert.match(appJs, /'trash': '<path d="M3 6h18"\/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"\/>[\s\S]*?<path d="M14 11v6"\/>'/);
  });
});
