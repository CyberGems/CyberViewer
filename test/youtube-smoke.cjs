'use strict';
// Live integration test: requires internet and public, embeddable YouTube items.
// Use the documented IFrame API example as a stable playback fixture.
// Hosted CI may still require an authorized runner when YouTube asks for sign-in.
// https://developers.google.com/youtube/iframe_api_reference
const { app, BrowserWindow, webContents, nativeImage, session, Menu, dialog, shell } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const dir = process.env.CV_YOUTUBE_TEST_DIR, phase = process.env.CV_YOUTUBE_TEST_PHASE;
if (!dir || !path.basename(dir).startsWith('cyberviewer-youtube-test-')) throw new Error('Isolated profile required');
app.setPath('userData', dir); app.setName('CyberViewer YouTube Test'); process.argv.push('--startup');
if (phase === 'initial') fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ app: {
  language: 'es', videoAutoplay: false, restoreSession: true, closeChoiceMade: true, closeToTray: false,
  checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false, autoBackup: { enabled: false }
}, window: { width: 1100, height: 800, maximized: false } }));
if (phase === 'restore' && fs.existsSync(path.join(dir, 'skip-wall.marker'))) {
  // The interact phase skipped on a YouTube wall: without playback there is
  // no restored session to assert, and booting the app only races teardown.
  console.warn('SKIP: interact phase skipped on a YouTube wall; restore phase not applicable.');
  process.exit(0);
}
require('../main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let diagnostics = async () => ({});
async function waitFor(callback, description, timeout = 35000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await callback()) return; await delay(100); }
  throw new Error('Timed out: ' + description);
}
app.whenReady().then(async () => {
  let win;
  await waitFor(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'main window');
  const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()');
  const child = () => webContents.getAllWebContents().find(w => w.getURL().endsWith('/assets/youtube-player.html'));
  const info = () => evaluate('return window.CVYouTube.info;');
  const capturePlayer = async file => {
    const contents = child();
    assert.ok(contents, 'The YouTube renderer exists before capture');
    const view = win.contentView.children.find(item => item.webContents === contents);
    await waitFor(() => view?.getVisible(), 'visible YouTube view before capture');
    // A new WebContentsView can report ready metadata before its compositor
    // has submitted a surface. Wait for a rendered frame before capturing it.
    await contents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    fs.writeFileSync(path.join(dir, file), (await contents.capturePage()).toPNG());
  };
  const reports = new Map();
  require('electron').ipcMain.on('youtube:state', (event, value) => {
    const { ready, state, videoId, index, count, error } = value;
    reports.set(event.sender.id, { ready, state, videoId, index, count, error });
  });
  diagnostics = async () => {
    console.error('Last player reports:', child()?.id, [...reports]);
    try { if (child()) await capturePlayer('failure-player.png'); }
    catch (error) { console.error('Player capture failed:', error.message); }
    if (child()) for (const f of child().mainFrame.frames) console.error('Player frame:', f.url, await f.executeJavaScript("({fullscreen:document.fullscreenElement?.tagName,fullscreenId:document.fullscreenElement?.id,visibility:document.visibilityState,videoPaused:document.querySelector('video')?.paused,playerText:document.body.innerText.slice(-3000),buttons:[...document.querySelectorAll('button')].map(el=>({label:el.getAttribute('aria-label'),class:el.className})).slice(-40)})"));
    return evaluate(`const image=$('props-youtube-thumbnail');
      return {info:window.CVYouTube.info,status:$('youtube-status').textContent,hidden:document.hidden,
        modals:[...document.querySelectorAll('.modal-overlay.active')].map(el=>el.id),
        preview:{kind:$('modal-properties').dataset.previewKind,src:image.currentSrc,hidden:image.hidden,
          complete:image.complete,width:image.naturalWidth,height:image.naturalHeight,
          youtubeFallback:$('props-youtube-preview').hidden,videoFallback:$('props-video-preview').hidden}};`);
  };
  const loaded = () => waitFor(async () => (await info())?.videoId, 'YouTube video ready');
  await waitFor(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace ready');
  if (process.env.CV_YOUTUBE_PREVIEW_ONLY === '1') {
    await evaluate(`state.youtubeVideoId='';
      state.images=[{file:{path:'https://www.youtube.com/watch?v=3eyBqyXmI24',name:'YouTube preview sample'},w:16,h:9}];
      state.current=0;state.currentIdx=0;syncEmptyState();await showPropertiesPanel();`);
    await waitFor(() => evaluate(`const modal=$('modal-properties'),image=$('props-youtube-thumbnail');
      return modal.classList.contains('active') && modal.dataset.previewKind==='youtube' && !image.hidden &&
        image.complete && image.naturalWidth>=240 && $('props-youtube-preview').hidden && $('props-video-preview').hidden;`),
    'sample YouTube thumbnail displays without either fallback');
    const samplePreview = await evaluate(`const image=$('props-youtube-thumbnail'),stage=$('props-preview-stage').getBoundingClientRect(),rect=image.getBoundingClientRect();
      return {width:image.naturalWidth,height:image.naturalHeight,src:image.currentSrc,
        backgroundImage:getComputedStyle($('props-preview-stage')).backgroundImage,
        fit:getComputedStyle(image).objectFit,stageWidth:stage.width,stageHeight:stage.height,
        imageWidth:rect.width,imageHeight:rect.height};`);
    assert.equal(samplePreview.backgroundImage, 'none');
    assert.equal(samplePreview.fit, 'contain');
    assert.ok(samplePreview.imageWidth >= samplePreview.stageWidth - 4);
    assert.ok(samplePreview.imageHeight >= samplePreview.stageHeight - 4);
    await evaluate(`return await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve,150))));`);
    fs.writeFileSync(path.join(dir, 'youtube-sample-preview.png'), (await win.webContents.capturePage()).toPNG());
    console.log(`PASS YouTube thumbnail loads and displays (${samplePreview.width}×${samplePreview.height}): ${samplePreview.src}`);
    app.exit(0);
    return;
  }
  if (phase === 'restore') {
    await loaded();
    await waitFor(async () => Math.abs((await info()).time - 12) < 1, 'restored YouTube playback time');
    assert.equal(await evaluate('return state.settings.app.videoAutoplay;'), true, 'The autoplay preference stays enabled');
    assert.equal((await info()).videoId, 'M7lc1UVf-VE');
    assert.equal((await info()).state, 5);
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 2);
    const buildMenu = Menu.buildFromTemplate;
    const nativeMenus = [];
    try {
      Menu.buildFromTemplate = items => {
        nativeMenus.push(items);
        return { popup: ({ callback }) => { if (nativeMenus.length === 2) items[0].click(); callback(); } };
      };
      await evaluate("$('image-tab-list').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));");
      await waitFor(() => nativeMenus.length === 1, 'native tab-strip menu opens');
      await evaluate("$('image-tab-list').querySelector('.image-tab-shell.active').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));");
      await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 1;'), 'native tab menu closes selected tab');
    } finally { Menu.buildFromTemplate = buildMenu; }
    assert.equal(nativeMenus[0][0].label, 'Abrir imágenes, videos o audio');
    assert.equal(nativeMenus[1][0].label, 'Cerrar pestaña');
    for (const menu of nativeMenus) for (const item of menu) {
      if (item.type === 'separator') continue;
      assert.ok(item.icon && !item.icon.isEmpty(), `Native icon for ${item.label}`);
      assert.deepEqual(item.icon.getSize(), { width: 16, height: 16 });
      assert.ok(item.icon.toBitmap().some((byte, index) => index % 4 === 3 && byte > 0),
        `Native icon has visible pixels for ${item.label}`);
    }
    assert.equal(await evaluate("return $('custom-ctx-menu').classList.contains('open');"), false);
    console.log('PASS restart restores YouTube position without playing despite autoplay being enabled');
  } else {
    await evaluate("window.CVYouTube.openDialog(); $('youtube-url').value='https://evil.test/watch?v=M7lc1UVf-VE'; $('youtube-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));");
    assert.equal(await evaluate("return !$('youtube-url-error').hidden && window.CVWorkspace.model.tabs.length===0;"), true);
    await evaluate("$('youtube-url').value='https://youtu.be/M7lc1UVf-VE?t=12'; $('youtube-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));");
    await waitFor(() => evaluate("return !$('youtube-panel').hidden;"), 'YouTube dock visible');
    for (const theme of ['gray', 'light', 'cyberviewer']) {
      const result = await evaluate(`
        document.documentElement.dataset.theme = '${theme}';
        $('video-more').click();
        const dock = $('youtube-footer'), menu = $('video-menu').getBoundingClientRect();
        const visible = menu.width > 0 && menu.top >= 0 && menu.bottom <= dock.getBoundingClientRect().top;
        const fits = dock.scrollWidth <= dock.clientWidth && dock.offsetHeight <= 54;
        window.CVVideo.closeMenu(true);
        return { visible, fits, focus: document.activeElement === $('video-more') };
      `);
      assert.deepEqual(result, { visible: true, fits: true, focus: true }, theme);
    }
    console.log('PASS YouTube dock, menu bounds and keyboard focus in all themes');
    await loaded();
    assert.equal(await evaluate("return $('audio-equalizer-toggle').disabled && $('audio-equalizer-panel').hidden;"),true,'The local DSP equalizer stays unavailable inside YouTube');
    await evaluate('openPropertiesForCurrent();');
    await waitFor(() => evaluate(`const modal=$('modal-properties'), image=$('props-youtube-thumbnail');
      const stage=$('props-preview-stage').getBoundingClientRect(), rect=image.getBoundingClientRect();
      return modal.classList.contains('active') && modal.dataset.previewKind==='youtube' && !image.hidden &&
        image.complete && image.naturalWidth>=240 && $('props-youtube-preview').hidden &&
        $('props-video-preview').hidden &&
        getComputedStyle($('props-preview-stage')).backgroundImage==='none' &&
        getComputedStyle(image).objectFit==='contain' && rect.width>=stage.width-4 && rect.height>=stage.height-4;`),
    'YouTube thumbnail fills the preview area');
    fs.writeFileSync(path.join(dir, 'youtube-properties-thumbnail.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("closeModal('modal-properties');");
    await waitFor(() => evaluate("return !$('modal-properties').classList.contains('active');"), 'Properties closes');
    await evaluate('openPropertiesForCurrent();');
    await waitFor(() => evaluate("return !$('props-youtube-thumbnail').hidden && $('props-youtube-thumbnail').naturalWidth>=240;"),
      'cached YouTube thumbnail is shown again');
    await evaluate("closeModal('modal-properties');");
    const playerFrame = () => child()?.mainFrame.frames.find(frame =>
      /^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\//.test(frame.url));
    await waitFor(playerFrame, 'YouTube embed frame');
    const embed = playerFrame();
    assert.equal(await embed.executeJavaScript("typeof window.__cyberviewerFileDragBridge === 'undefined'"), true);
    assert.equal(await embed.executeJavaScript("typeof window.__cyberviewerFullscreenInstalled === 'undefined'"), true);
    const dragResult = await embed.executeJavaScript(`(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['test'], 'sample.png', { type: 'image/png' }));
      return !document.body.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    })()`);
    assert.equal(dragResult, false, 'YouTube keeps its native drag behavior');
    assert.equal(await child().executeJavaScript(`[...document.body.children].some(el =>
      el.style.zIndex === '2147483647' || el.getAttribute('aria-hidden') === 'true' && el.style.position === 'fixed')`), false,
    'no file-drop shield exists over the embed');
    assert.equal(await evaluate(`return (() => {
      $('app').classList.add('drag-over-viewer');
      const display = getComputedStyle($('drag-overlay')).display;
      $('app').classList.remove('drag-over-viewer');
      return display;
    })()`), 'none', 'the viewer drop overlay stays hidden over YouTube');
    assert.equal(await evaluate("return $('youtube-previous').offsetWidth;"), 0);
    await evaluate("$('video-more').click();");
    assert.equal(await evaluate("return $('video-menu').offsetWidth > 0 && $('video-sibling-tabs').offsetWidth === 0 && $('youtube-copy-list').offsetWidth === 0;"), true);
    assert.equal(await evaluate("return $('youtube-import').querySelector('span').textContent;"), 'Abrir archivo local...');
    await evaluate("window.CVVideo.closeMenu(true);");
    await evaluate("Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async url => { window.__copiedYouTubeLink = url; } }); $('youtube-copy').click();");
    await waitFor(() => evaluate("return window.__copiedYouTubeLink === 'https://www.youtube.com/watch?v=M7lc1UVf-VE';"), 'standalone video link copied');
    const titleParts = await evaluate(`const image = state.images[state.current], previous = image.file.name;
      image.file.name = '¡Kimi K3.1 Pro ya está aquí!'; syncFilenameDisplays(image);
      const parts = { base: $('titlebar-filename').querySelector('.titlebar-filename-base').textContent,
        extension: $('titlebar-filename').querySelector('.titlebar-filename-extension').textContent };
      image.file.name = previous; syncFilenameDisplays(image); return parts;`);
    assert.deepEqual(titleParts, { base: '¡Kimi K3.1 Pro ya está aquí!', extension: '' }, 'YouTube title is not parsed as a local filename');
    await waitFor(async () => Math.abs((await info()).time - 12) < 1, 'start time from URL');
    assert.equal(await child().executeJavaScript('typeof window.electronAPI'), 'undefined');
    assert.equal(child().getLastWebPreferences().sandbox, true);
    assert.equal(child().getLastWebPreferences().nodeIntegration, false);
    assert.equal(await evaluate("return $('btn-rot-l').disabled && $('btn-copy').disabled;"), true);
    await evaluate("window.CVYouTube.command('mute');");
    await waitFor(async () => (await info())?.muted, 'mute acknowledged by YouTube');
    await evaluate("window.CVYouTube.command('toggle');");
    try {
      await waitFor(async () => (await info())?.state === 1 || await evaluate("return $('youtube-status').textContent.includes('Pulsa');"), 'play or documented autoplay block');
    } catch (err) {
      // YouTube answers datacenter runners with a sign-in/bot wall or an
      // embed-restriction notice; the app already falls back to the poster,
      // so document the skip instead of failing the integration test.
      const wall = /no eres un bot|Sign in to confirm|no permite reproducirse/i;
      const hostStatus = await evaluate("return $('youtube-status').textContent;").catch(() => '');
      if (wall.test(hostStatus)) {
        console.warn('SKIP: YouTube embed restriction on runner; app fallback engaged.');
        fs.writeFileSync(path.join(dir, 'skip-wall.marker'), 'youtube wall');
        // app.exit leaves no teardown for pending player promises to race.
        app.exit(0);
        return;
      }
      for (const f of child().mainFrame.frames) {
        const text = await f.executeJavaScript('document.body ? document.body.innerText : ""').catch(() => '');
        if (wall.test(text)) {
          console.warn('SKIP: YouTube sign-in/bot wall on runner; app fallback engaged.');
          fs.writeFileSync(path.join(dir, 'skip-wall.marker'), 'youtube wall');
          app.exit(0);
          return;
        }
      }
      throw err;
    }
    if ((await info()).state !== 1) {
      win.show(); win.focus(); child().focus();
      await waitFor(() => win.isFocused(), 'focused player window');
      // Exercise YouTube's own Play button with a trusted user gesture. Native
      // screen coordinates vary with the desktop's per-monitor DPI scaling.
      const frame = child().mainFrame.frames.find(f => f.url.startsWith('https://www.youtube-nocookie.com/'));
      assert.ok(frame, 'Official player iframe exists');
      const play = '.ytp-large-play-button, .ytp-play-button, .ytmCuedOverlayPlayButton';
      await waitFor(() => frame.executeJavaScript('!!document.querySelector(' + JSON.stringify(play) + ')'), 'official Play button ready');
      await frame.executeJavaScript('document.querySelector(' + JSON.stringify(play) + ').click()', true);
    }
    await waitFor(async () => { const value = await info(); return [1, 3].includes(value.state) && value.time > 12.5; }, 'actual YouTube playback', 45000);
    const playingFrame = child().mainFrame.frames.find(f => f.url.startsWith('https://www.youtube-nocookie.com/'));
    assert.equal(await playingFrame.executeJavaScript("(()=>{const video=document.querySelector('video');return !!video && !video.paused && video.getVideoPlaybackQuality().totalVideoFrames>0})()"), true, 'YouTube actually decodes video frames');
    await evaluate("window.CVYouTube.command('pause');");
    await waitFor(async () => (await info()).state === 2, 'YouTube pause');
    const pausedTime = (await info()).time;
    const openExternal = shell.openExternal;
    const opened = [];
    shell.openExternal = async url => { opened.push(url); };
    try {
      await evaluate("$('youtube-browser').click();");
      await waitFor(() => opened.length === 1, 'current video opens externally');
    } finally { shell.openExternal = openExternal; }
    const external = new URL(opened[0]);
    assert.equal(external.hostname, 'www.youtube.com');
    assert.equal(external.pathname, '/watch');
    assert.equal(external.searchParams.get('v'), 'M7lc1UVf-VE');
    assert.equal(external.searchParams.get('t'), Math.floor(pausedTime) + 's');
    assert.ok(pausedTime >= 12, 'External link keeps the actual playback position');
    console.log('PASS valid/invalid link dialog, URL timestamp, isolated permissions, decoded playback, pause and external video action');
    const view = win.contentView.children.find(v => v.webContents === child());
    await waitFor(() => view.getVisible(), 'visible player before capture');
    win.show(); win.focus();
    await capturePlayer('youtube-player.png');
    const uncovered = () => waitFor(() => view.getVisible(), 'native YouTube view is visible');
    await evaluate("window.CVYouTube.command('toggle');");
    await waitFor(async () => { const value = await info(); return value.state === 1 && value.time > 12.5; }, 'playback before overlay checks', 45000);
    await waitFor(() => evaluate("const poster=$('youtube-poster'); return poster.complete && poster.naturalWidth>=240;"), 'YouTube poster thumbnail loads');
    await evaluate("$('btn-menu').click();");
    assert.equal(view.getVisible(), false, 'Native view is hidden under the titlebar menu before paint');
    assert.equal(view.getVisible(), false, 'YouTube view is hidden without an explicit pause');
    assert.equal(await evaluate("return !$('youtube-poster').hidden && getComputedStyle($('youtube-poster')).objectFit==='contain';"),
      true, 'The current thumbnail replaces the black surface under the titlebar menu');
    await waitFor(() => evaluate("return $('main-menu').classList.contains('open') && getComputedStyle($('main-menu')).opacity==='1';"), 'titlebar menu finishes opening');
    await evaluate("return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));");
    fs.writeFileSync(path.join(dir, 'youtube-menu-poster.png'), (await win.webContents.capturePage()).toPNG());
    const menuTime = (await info()).time;
    await waitFor(async () => { const value = await info(); return [1, 3].includes(value.state) && value.time > menuTime + 0.5; },
      'YouTube keeps playing while the titlebar menu is open', 7000);
    await evaluate("$('btn-menu').click();");
    await uncovered();
    await evaluate("$('btn-config').click();");
    assert.equal(view.getVisible(), false, 'Native view is hidden behind Settings before paint');
    assert.equal(await evaluate("return $('modal-config').classList.contains('active');"), true);
    win.show(); win.focus();
    await evaluate("applyModalOverlayOpacity(84);");
    const previousTheme = await evaluate("return document.documentElement.getAttribute('data-theme');");
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate(`applyAppearanceTheme(${JSON.stringify(theme)}, '#00d4ff');`);
      assert.equal(view.getVisible(), false, `Native view stays hidden behind Settings in the ${theme} theme`);
      assert.equal(await evaluate("return !$('youtube-poster').hidden && $('youtube-poster').naturalWidth>=240;"),
        true, `The YouTube thumbnail remains visible behind Settings in the ${theme} theme`);
      assert.equal(await evaluate("return Number(getComputedStyle($('modal-config')).backgroundColor.match(/([\\d.]+)\\)$/)[1]);"),
        0.70, `The Settings backdrop keeps its lighter opacity in the ${theme} theme`);
      await delay(300);
      fs.writeFileSync(path.join(dir, `youtube-settings-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate(`applyAppearanceTheme(${JSON.stringify(previousTheme)}, '#00d4ff');
      setActiveConfigTab('appearance');
      $('cfg-modal-overlay-opacity').value = '60';
      $('cfg-modal-overlay-opacity').dispatchEvent(new Event('input', { bubbles: true }));`);
    await waitFor(() => evaluate("return state.settings.app.modalOverlayOpacity === 60;"), 'custom opacity saves behind YouTube');
    assert.equal(await evaluate("return Number(getComputedStyle($('modal-config')).backgroundColor.match(/([\\d.]+)\\)$/)[1]);"),
      0.50, 'The Settings backdrop follows the custom opacity while YouTube stays hidden');
    assert.equal(await evaluate("return !$('youtube-poster').hidden && $('youtube-poster').naturalWidth>=240;"), true,
      'The YouTube thumbnail remains visible behind the customized Settings backdrop');
    await delay(300);
    fs.writeFileSync(path.join(dir, 'youtube-settings-custom-opacity.png'), (await win.webContents.capturePage()).toPNG());
    const settingsTime = (await info()).time;
    await waitFor(async () => { const value = await info(); return [1, 3].includes(value.state) && value.time > settingsTime + 0.5; },
      'YouTube keeps playing while Settings is open', 7000);
    await evaluate(`$('cfg-modal-overlay-opacity').value = '84';
      $('cfg-modal-overlay-opacity').dispatchEvent(new Event('input', { bubbles: true }));`);
    await waitFor(() => evaluate("return state.settings.app.modalOverlayOpacity === 84;"), 'default opacity restored after YouTube check');
    await evaluate("closeModal('modal-config');");
    await uncovered();
    await evaluate("state.settings.app.checkUpdatesOnStartup = true;");
    win.webContents.send('update:status', { state: 'available', version: '99.0.0-test', releaseBody: '' });
    await waitFor(() => !view.getVisible(), 'native YouTube view hides under the update notice');
    assert.equal(await evaluate("return $('update-popup').classList.contains('visible');"), true);
    assert.equal(await evaluate("return !$('youtube-poster').hidden && $('youtube-poster').naturalWidth>=240;"), true,
      'The current thumbnail remains visible behind the update notice');
    win.show(); win.focus();
    const updateTheme = await evaluate("return document.documentElement.getAttribute('data-theme');");
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate(`applyAppearanceTheme(${JSON.stringify(theme)}, '#00d4ff');`);
      await waitFor(() => !view.getVisible(), `native YouTube view stays hidden under the update notice in the ${theme} theme`);
      assert.equal(await evaluate("return $('update-popup').classList.contains('visible') && !$('youtube-poster').hidden && $('youtube-poster').naturalWidth>=240;"),
        true, `The update notice and thumbnail remain visible in the ${theme} theme`);
      await evaluate("return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));");
      fs.writeFileSync(path.join(dir, `youtube-update-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate(`applyAppearanceTheme(${JSON.stringify(updateTheme)}, '#00d4ff');`);
    const updateTime = (await info()).time;
    await waitFor(async () => { const value = await info(); return [1, 3].includes(value.state) && value.time > updateTime + 0.5; },
      'YouTube keeps playing while the update notice is open', 7000);
    await evaluate("document.querySelector('#update-popup [data-popup-action=\"dismiss\"]').click();");
    await uncovered();
    win.webContents.send('update:status', { state: 'idle' });
    await evaluate("state.settings.app.checkUpdatesOnStartup = false;");
    await evaluate("window.CVYouTube.command('pause');");
    await waitFor(async () => (await info()).state === 2, 'YouTube pause after overlay checks');
    console.log('PASS titlebar menu, Settings and update notice hide YouTube before paint without interrupting playback');
    const officialFrame = child().mainFrame.frames.find(f => f.url.startsWith('https://www.youtube-nocookie.com/'));
    await officialFrame.executeJavaScript("document.querySelector('.ytmA11yStylesHiddenButton')?.click()", true);
    const fullscreen = '.ytp-fullscreen-button, button.fullscreen-icon, button[aria-label*="pantalla completa" i], button[aria-label*="full screen" i], button[aria-label*="fullscreen" i]';
    const playerFullscreen = () => officialFrame.executeJavaScript('!!document.fullscreenElement');
    // YouTube's own fullscreen control goes through a user-activation race
    // with synthetic clicks, so one click is not always enough: retry while
    // the expected state has not settled instead of failing on the first try.
    const clickOfficialFullscreen = async (expected, description) => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        await waitFor(() => officialFrame.executeJavaScript('!!document.querySelector(' + JSON.stringify(fullscreen) + ')'), 'official fullscreen button ready');
        await officialFrame.executeJavaScript('document.querySelector(' + JSON.stringify(fullscreen) + ').click()', true);
        try {
          await waitFor(expected, description, 8000);
          return;
        } catch (error) {
          if (attempt === 3) throw error;
          console.log(`RETRY official fullscreen click (${description}, attempt ${attempt})`);
          await delay(500);
        }
      }
    };
    const escapePlayer = async () => {
      win.show(); win.focus(); child().focus();
      child().sendInputEvent({ type: 'keyDown', keyCode: 'ESC' });
      child().sendInputEvent({ type: 'keyUp', keyCode: 'ESC' });
    };
    await clickOfficialFullscreen(async () => win.isFullScreen() && await playerFullscreen(), 'official YouTube fullscreen control');
    await waitFor(() => evaluate("return state.isGhost && getComputedStyle($('youtube-footer')).display==='none';"), 'fullscreen without CyberViewer overlays');
    await clickOfficialFullscreen(async () => !win.isFullScreen() && !(await playerFullscreen()), 'official YouTube button exits fullscreen');
    await evaluate("$('youtube-fullscreen').click();");
    await waitFor(() => win.isFullScreen(), 'CyberViewer fullscreen');
    assert.equal(await playerFullscreen(), false, 'app fullscreen does not modify the embed');
    await clickOfficialFullscreen(playerFullscreen, 'YouTube can enter its native fullscreen inside app fullscreen');
    await clickOfficialFullscreen(async () => !win.isFullScreen() && !(await playerFullscreen()), 'leaving YouTube fullscreen also leaves app fullscreen');
    await evaluate("$('youtube-fullscreen').click();");
    await waitFor(() => win.isFullScreen(), 'CyberViewer fullscreen before Escape');
    await escapePlayer();
    await waitFor(() => !win.isFullScreen(), 'Escape exits app fullscreen');
    await clickOfficialFullscreen(async () => win.isFullScreen() && await playerFullscreen(), 'YouTube fullscreen before Escape');
    await escapePlayer();
    await waitFor(() => !win.isFullScreen(), 'Escape reaches native YouTube fullscreen');
    await waitFor(() => officialFrame.executeJavaScript('!document.fullscreenElement'), 'YouTube handles its own Escape exit');
    await evaluate(`$('btn-menu').click();
      const category = [...document.querySelectorAll('#main-menu .menu-cat[data-sub]')]
        .find(item => item.querySelector('[data-action="open-youtube"]'));
      category.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));`);
    await waitFor(() => evaluate("return document.querySelectorAll('.menu-sub.submenu-portal-open').length > 0;"), 'File submenu opens');
    await evaluate(`document.querySelector('.menu-sub.submenu-portal-open [data-action="open-youtube"]').click();`);
    await waitFor(() => evaluate("return $('modal-youtube').classList.contains('active') && document.activeElement.id==='youtube-url';"), 'YouTube dialog opens from the real menu action');
    assert.equal(view.getVisible(), false, 'Native view is hidden behind the YouTube dialog before paint');
    assert.equal(await evaluate("return !$('main-menu').classList.contains('open') && document.querySelectorAll('.menu-sub.submenu-portal-open').length === 0;"),
      true, 'Opening the YouTube dialog dismisses the titlebar menu and its submenus');
    await evaluate("document.querySelector('#modal-youtube [data-close-modal]').click();");
    await waitFor(() => evaluate("return !$('modal-youtube').classList.contains('active');"), 'YouTube dialog cancels');
    await delay(350);
    await evaluate(`const category = [...document.querySelectorAll('#main-menu .menu-cat[data-sub]')]
      .find(item => item.querySelector('[data-action="open-youtube"]'));
      category.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      category.focus();`);
    assert.equal(await evaluate("return !$('main-menu').classList.contains('open') && document.querySelectorAll('.menu-sub.submenu-portal-open').length === 0;"),
      true, 'Hover and focus cannot reopen a submenu after the dialog is cancelled');
    await uncovered();
    const firstId = await evaluate('return window.CVWorkspace.model.activeId;');
    const png = nativeImage.createFromBitmap(Buffer.alloc(80*60*4,255),{width:80,height:60}).toPNG();
    const image = path.join(dir,'still.png'); fs.writeFileSync(image,png);
    const showOpenDialog = dialog.showOpenDialog;
    let pickerOptions;
    dialog.showOpenDialog = async (_win, options) => { pickerOptions = options; return { canceled: false, filePaths: [image] }; };
    try {
      await evaluate("$('video-more').click(); $('youtube-import').click();");
      await waitFor(() => evaluate("return window.CVWorkspace.model.active?.image.file.name === 'still.png';"), 'local media action opens the selected file');
    } finally { dialog.showOpenDialog = showOpenDialog; }
    assert.deepEqual(pickerOptions.properties, ['openFile', 'multiSelections']);
    assert.ok(pickerOptions.filters.some(filter => filter.extensions.includes('png')));
    await waitFor(() => !child(), 'YouTube renderer closes after local media opens');
    assert.equal(await evaluate("return !$('btn-rot-l').disabled && !window.CVYouTube.active();"), true);
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId],{discard:true,remember:false});');
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(firstId) + ');'); await loaded();
    await evaluate('return await window.CVWorkspace.openYouTube(' + JSON.stringify(process.env.CV_YOUTUBE_PLAYLIST || 'https://www.youtube.com/playlist?list=UU_x5XG1OV2P6uZZ5FSM9Ttw') + ');');
    await waitFor(async () => (await info())?.count > 1, 'complete playlist loaded');
    const playlistUrl = await evaluate('return window.CVYouTubeSource.copyUrl(state.images[state.current]);');
    const expectedListId = new URL(playlistUrl).searchParams.get('list');
    await evaluate("window.__copiedYouTubeLink = ''; $('youtube-copy').click();");
    await waitFor(() => evaluate('return window.__copiedYouTubeLink === ' + JSON.stringify(playlistUrl) + ';'), 'playlist link copied from footer');
    assert.equal(await evaluate("return $('youtube-copy').textContent;"), 'Copiar enlace de playlist');
    assert.ok(await evaluate("return $('youtube-previous').offsetWidth > 0 && $('youtube-position').textContent.length > 0;"));
    await evaluate("$('youtube-loop').click(); $('video-more').click();");
    assert.equal(await evaluate("return $('youtube-repeat').getAttribute('aria-checked');"), 'true');
    await evaluate("$('youtube-repeat').click(); window.CVVideo.closeMenu();");
    assert.equal(await evaluate("return $('youtube-loop').getAttribute('aria-pressed');"), 'false');
    await evaluate("$('video-more').click();");
    await delay(250);
    fs.writeFileSync(path.join(dir, 'youtube-dock.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("window.CVVideo.closeMenu();");
    const currentVideo = (await info()).videoId;
    await evaluate("$('video-more').click(); $('youtube-copy-current').click();");
    await waitFor(() => evaluate('return window.__copiedYouTubeLink === ' + JSON.stringify('https://www.youtube.com/watch?v=' + currentVideo) + ';'), 'current video copied separately');
    for (const target of ['youtube-footer', 'statusbar']) {
      assert.equal(await evaluate(`return $('${target}').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 700 }));`),
        false, `${target} context menu is prevented`);
      assert.equal(await evaluate("return $('custom-ctx-menu').classList.contains('open');"), false,
        `${target} does not show a menu over the native player`);
    }
    await evaluate("delete navigator.clipboard.writeText;");
    await evaluate("window.CVYouTube.command('mute'); window.CVYouTube.command('next');");
    await waitFor(async () => (await info())?.index === 1 && (await info())?.state === 1, 'next playlist video');
    const second = (await info()).videoId;
    const listId = await evaluate('return window.CVWorkspace.model.activeId;');
    await evaluate('state.settings.app.videoAutoplay=false; state.settings.app.keepMediaPausedOnTabReturn=true; await window.electronAPI.saveSettings(state.settings.app);');
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(firstId) + ');'); await loaded();
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(listId) + ');');
    await waitFor(async () => (await info())?.videoId === second && (await info())?.state === 1,
      'playing playlist resumes on tab return with new-media autoplay off');
    await evaluate('state.settings.app.videoAutoplay=true; await window.electronAPI.saveSettings(state.settings.app);');
    await evaluate("window.CVYouTube.command('pause');");
    await waitFor(async () => (await info()).state === 2, 'playlist paused');
    const playlistOpened = [];
    shell.openExternal = async url => { playlistOpened.push(url); };
    try {
      await evaluate("$('youtube-browser').click();");
      await waitFor(() => playlistOpened.length === 1, 'current playlist video opens externally');
    } finally { shell.openExternal = openExternal; }
    const playlistExternal = new URL(playlistOpened[0]);
    assert.equal(playlistExternal.searchParams.get('v'), second);
    assert.equal(playlistExternal.searchParams.get('list'), expectedListId);
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(firstId) + ');'); await loaded();
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(listId) + ');');
    await waitFor(async () => (await info())?.videoId === second && (await info())?.index === 1, 'playlist selection across tab switches');
    assert.equal((await info()).state, 5, 'Optional pause is preserved across YouTube tabs');
    await evaluate("$('video-remember-state').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dir,'settings.json'),'utf8')).app.keepMediaPausedOnTabReturn === false, 'remember-state chip saved off');
    await evaluate("$('video-remember-state').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dir,'settings.json'),'utf8')).app.keepMediaPausedOnTabReturn === true, 'remember-state chip saved on');
    await evaluate('state.settings.app.videoAutoplay=false; state.settings.app.keepMediaPausedOnTabReturn=false; await window.electronAPI.saveSettings(state.settings.app);');
    assert.equal(webContents.getAllWebContents().filter(w => w.getURL().endsWith('/assets/youtube-player.html')).length, 1, 'Only one YouTube renderer stays active');
    console.log('PASS native and app fullscreen with Escape, modal layering, local media action, full playlist, external links and retained playback');
    await capturePlayer('youtube-playlist.png');
    await evaluate('await window.CVWorkspace.openYouTube("https://youtu.be/M7lc1UVf-VE?t=12");');
    await loaded(); await waitFor(async () => Math.abs((await info()).time - 12) < 1, 'final saved YouTube time');
    await evaluate('window.CVWorkspace.capture(); await window.CVWorkspace.flush(); window.CVWorkspace.suspend(); await window.CVWorkspace.flush();');
    await waitFor(() => !child(), 'suspend releases YouTube renderer');
    console.log('PASS session saves and tray suspension destroys the online player without embed bridges or overlays');
    // Real network failure must stay actionable without touching the normal session.
    await session.fromPartition('youtube-player').clearCache();
    const onlineSession = session.fromPartition('youtube-player');
    onlineSession.webRequest.onBeforeRequest({ urls: ['https://*/*'] }, (_details, callback) => callback({ cancel: true }));
    await evaluate('window.CVWorkspace.resume();');
    await waitFor(() => evaluate("return !$('youtube-retry').hidden && $('youtube-status').textContent.includes('YouTube');"), 'offline error with retry', 40000);
    onlineSession.webRequest.onBeforeRequest(null);
    await evaluate("$('youtube-retry').click();");
    await loaded();
    await waitFor(async () => (await info())?.state === 5, 'retry reconnects to YouTube');
    await evaluate('state.settings.app.videoAutoplay=true; await window.electronAPI.saveSettings(state.settings.app); await window.CVWorkspace.flush();');
    console.log('PASS network loading failure, actionable error and successful retry');
  }
  app.exit(0);
}).catch(async error => { console.error(error); try { console.error('Diagnostics:', await diagnostics()); } catch (_) { /* Keep the original failure. */ } app.exit(1); });
setTimeout(() => { console.error('YouTube smoke timeout'); app.exit(2); }, 260000);
