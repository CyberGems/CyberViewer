'use strict';
// Always run with an isolated profile through scripts/test-video.cjs.
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const dataDir = process.env.CV_VIDEO_TEST_DIR;
if (!dataDir || !path.basename(dataDir).startsWith('cyberviewer-video-test-')) throw new Error('Isolated test directory required');
const phase = process.env.CV_VIDEO_TEST_PHASE;
app.setPath('userData', dataDir);
app.setName('CyberViewer Video Test');
process.argv.push('--startup');
if (phase === 'initial') {
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ app: {
    language: 'es', restoreSession: true, closeChoiceMade: true, closeToTray: false,
    checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false,
    autoBackup: { enabled: false }
  }, window: { width: 1100, height: 800, maximized: false } }));
}
require('../main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(callback, description, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await callback()) return; await delay(50); }
  throw new Error('Timed out: ' + description);
}
app.whenReady().then(async () => {
  let win;
  await waitFor(() => (win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().includes('CyberViewer.html'))), 'main window');
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
  const nextPaint = () => evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
  const open = async name => { await evaluate('await openImagePath(' + JSON.stringify(path.join(dataDir,name)) + ');'); };
  const loaded = () => waitFor(() => evaluate('return window.CVWorkspace.ready && !state.transitioning && window.CVVideo.element.readyState >= 2 && window.CVVideo.element.videoWidth === 320;'), 'video ready');
  const openMoreMenu = async () => {
    win.focus();
    await waitFor(() => evaluate('return document.hasFocus();'), 'main window focused');
    await evaluate("if ($('video-menu').hidden) $('video-more').click();");
    await waitFor(() => evaluate("return !$('video-menu').hidden;"), 'More menu open');
  };
  const assertWindowedIdle = async label => {
    await evaluate('state.settings.app.hudAutoHideDelay=200; window.CVVideo.reveal();');
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
    await waitFor(() => evaluate("return document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '0';"), label);
    assert.equal(await evaluate("return $('video-controls').inert && !state.isGhost;"), true, label + ' makes the controls inert');
    await evaluate('state.settings.app.hudAutoHideDelay=2000; window.CVVideo.reveal();');
    await waitFor(() => evaluate("return !document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '1';"), label + ' restores the controls');
  };
  await waitFor(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace ready');
  // Keep pointer input, menu blur handling and CSS transitions deterministic
  // when another desktop window has the OS focus or covers this test window.
  await win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  win.webContents.setBackgroundThrottling(false);
  await evaluate(`window.__testAnimationsSettled = root => [root, ...root.querySelectorAll('*')].every(node => node.getAnimations().every(animation => animation.playState !== 'running'));`);
  if (phase === 'restore') {
    await loaded();
    const restored = await evaluate('return {time:window.CVVideo.element.currentTime, paused:window.CVVideo.element.paused, view:window.CVWorkspace.model.active.view, source:window.CVVideo.element.src};');
    assert.ok(Math.abs(restored.time - 6) < .3, JSON.stringify(restored));
    assert.equal(await evaluate('return state.settings.app.videoAutoplay;'), true, 'The autoplay preference stays enabled');
    assert.equal(await evaluate('return window.CVVideo.element.paused;'), true);
    assert.equal(await evaluate("return getComputedStyle($('kbd-hint')).display === 'none' && getComputedStyle($('statusbar')).display === 'none' && $('canvas-layer').clientHeight === $('viewer-wrap').clientHeight;"), true, 'Video fills the viewer without the image toolbar or footer');
    console.log('PASS restored video tab and playback position, paused');
  } else {
    assert.equal(await evaluate("openConfig(); const enabled = $('cfg-keep-media-paused').checked; closeModal('modal-config'); return enabled;"),
      true, 'Playback state is remembered by default');
    const file = path.join(dataDir,'clip #ñ %.mp4');
    await evaluate('window.CVVideo.element.muted=true;');
    await open(path.basename(file)); await loaded();
    const originalVideoTab = await evaluate('return window.CVWorkspace.model.activeId;');
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime > .2;'), 'autoplay is enabled by default');
    assert.equal(await evaluate("return $('titlebar-filename').querySelector('.titlebar-filename-extension').textContent;"), '.mp4', 'Local extension keeps its accent');
    assert.equal(await evaluate("return state.settings.app.videoAutoplay && $('video-autoplay').getAttribute('aria-checked') === 'true';"), true);
    await evaluate("window.CVVideo.element.pause();"); await openMoreMenu();
    assert.equal(await evaluate("return getComputedStyle($('video-more'),'::after').display === 'none' && getComputedStyle($('video-more'),'::before').display === 'none';"), true, 'More tooltip is suppressed while its menu is open');
    assert.equal(await evaluate("const m=getComputedStyle($('video-menu')), c=getComputedStyle($('main-menu')); return m.backdropFilter === c.backdropFilter && m.backgroundImage === c.backgroundImage;"), true, 'Playback menu shares existing glass surfaces');
    win.setSize(1100, 520);
    await waitFor(() => evaluate('return innerHeight < 550;'), 'short playback window');
    await evaluate("if (!window.CVVideo.element.loop) $('video-loop').click();");
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate('applyAppearanceTheme(' + JSON.stringify(theme) + ", '#00d4ff');");
      await waitFor(() => evaluate(`const loop=$('video-loop');
        return document.documentElement.getAttribute('data-theme') === ${JSON.stringify(theme)} &&
          getComputedStyle(loop).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
          loop.getAnimations().every(animation => animation.playState !== 'running');`),
        'active Loop styling settles in ' + theme);
      const geometry = await evaluate(`const menu=$('video-menu'), rect=menu.getBoundingClientRect();
        const auto=$('video-auto-advance'), track=auto.querySelector('.video-auto-advance-track'), icon=auto.querySelector('svg');
        const loop=$('video-loop'), loopIcon=loop.querySelector('svg');
        return {top:rect.top,bottom:rect.bottom,tabsBottom:$('image-tabs').getBoundingClientRect().bottom,
          innerHeight,scrollHeight:menu.scrollHeight,clientHeight:menu.clientHeight,overflow:getComputedStyle(menu).overflowY,
          hidden:menu.hidden,idle:document.body.classList.contains('video-idle'),opacity:getComputedStyle($('video-controls')).opacity,
          autoWidth:auto.getBoundingClientRect().width,autoTrack:getComputedStyle(track).backgroundColor,autoIcon:getComputedStyle(icon).fill,
          loopBackground:getComputedStyle(loop).backgroundColor,loopColor:getComputedStyle(loop).color,loopIconStroke:getComputedStyle(loopIcon).stroke,
          loopPressed:loop.getAttribute('aria-pressed'),loopAccent:getComputedStyle(document.documentElement).getPropertyValue('--cyber-accent-rgb').trim()};`);
      assert.ok(geometry.top >= geometry.tabsBottom && geometry.bottom <= geometry.innerHeight - 11, JSON.stringify(geometry));
      assert.equal(geometry.hidden, false, 'More menu remains open in a short ' + theme + ' window');
      assert.equal(geometry.idle, false, 'More menu remains visible in a short ' + theme + ' window');
      assert.equal(geometry.opacity, '1', 'More controls remain visible in a short ' + theme + ' window');
      assert.equal(geometry.overflow, 'auto', 'More menu can scroll when constrained');
      assert.equal(geometry.autoWidth, 46, 'Autoplay-next keeps its pill width in ' + theme);
      assert.notEqual(geometry.autoTrack, 'rgba(0, 0, 0, 0)', 'Autoplay-next track is themed in ' + theme);
      assert.notEqual(geometry.autoIcon, 'rgba(0, 0, 0, 0)', 'Autoplay-next icon is themed in ' + theme);
      assert.notEqual(geometry.loopBackground, 'rgba(0, 0, 0, 0)', 'Active Loop background is themed in ' + theme + ': ' + JSON.stringify(geometry));
      assert.equal(geometry.loopIconStroke, geometry.loopColor, 'Active Loop icon follows the themed ink in ' + theme);
      fs.writeFileSync(path.join(dataDir, 'video-menu-short-' + theme + '.png'), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate("$('video-loop').click();");
    await evaluate(`const wrap=$('viewer-wrap'); wrap.style.flex='none'; wrap.style.height='260px';
      window.dispatchEvent(new Event('resize'));`);
    await waitFor(() => evaluate("const wrap=$('viewer-wrap'), menu=$('video-menu'); return wrap.clientHeight <= 260 && menu.scrollHeight > menu.clientHeight;"), 'constrained More menu overflows');
    const constrained = await evaluate(`const menu=$('video-menu');
      return {scrollHeight:menu.scrollHeight,clientHeight:menu.clientHeight};`);
    assert.ok(constrained.scrollHeight > constrained.clientHeight, JSON.stringify(constrained));
    await evaluate("applyAppearanceTheme('cyberviewer', '#00d4ff'); $('video-menu').scrollTop=$('video-menu').scrollHeight;");
    await waitFor(() => evaluate("return document.documentElement.getAttribute('data-theme') === 'cyberviewer' && $('video-menu').scrollTop > 0;"), 'More menu scrolled after theme switch');
    assert.equal(await evaluate(`const menu=$('video-menu'), rect=menu.getBoundingClientRect();
      const last=menu.querySelector('#video-sibling-tabs').getBoundingClientRect();
      return last.bottom <= rect.bottom && last.top >= rect.top;`), true, 'The last More action is reachable by scrolling');
    await evaluate("$('viewer-wrap').style.removeProperty('flex'); $('viewer-wrap').style.removeProperty('height');");
    win.setSize(1100, 800);
    await waitFor(() => evaluate('return innerHeight > 700;'), 'restored playback window');
    await evaluate("$('video-autoplay').click(); window.CVVideo.closeMenu();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.videoAutoplay === false, 'autoplay preference saved');
    assert.equal(await evaluate('return window.CVVideo.element.paused;'), true);
    await evaluate('window.CVVideo.element.muted = true; await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime > .5 && window.CVVideo.element.webkitAudioDecodedByteCount > 0;'), 'video and audio decoded');
    await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.currentTime=6;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'seek to six seconds');
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime - 6) < .1;'));
    const range = await evaluate('const r=await fetch(mediaUrl(' + JSON.stringify(file) + '),{headers:{Range:"bytes=100-199"}}); return {status:r.status,length:(await r.arrayBuffer()).byteLength,range:r.headers.get("content-range")};');
    assert.equal(range.status,206); assert.equal(range.length,100); assert.ok(range.range.startsWith('bytes 100-199/'));
    assert.equal(await evaluate("return $('btn-rot-l').disabled && $('btn-copy').disabled && $('btn-print').disabled;"), true);
    const before = fs.readFileSync(file);
    await evaluate('rotate(90); startCrop(); openResizeModal(); openAdjustModal(); await saveCurrent(); await copyToClipboard();');
    assert.deepEqual(fs.readFileSync(file), before);
    assert.equal(await evaluate('return state.hasChanges || state.isCropping;'), false);
    await evaluate('ensureSidebarOpen();');
    await waitFor(() => evaluate('return state.images.find(im=>im.file.name===' + JSON.stringify(path.basename(file)) + ')?.thumbUrl;'), 'video thumbnail', 25000);
    await evaluate('openPropertiesForCurrent();');
    await waitFor(() => evaluate(`const stageElement=$('props-preview-stage'), stage=stageElement.getBoundingClientRect();
      const image=$('props-preview'), rect=image.getBoundingClientRect();
      return $('modal-properties').classList.contains('active') && $('modal-properties').dataset.previewKind==='video' &&
        image.complete && image.naturalWidth>0 && $('props-video-preview').hidden &&
        getComputedStyle(stageElement).backgroundImage==='none' && rect.width>=stage.width-4 && rect.height>=stage.height-4;`),
    'video frame fills the solid properties preview area');
    await waitFor(() => evaluate("const box=$('modal-properties').querySelector('.modal-box'); return $('modal-properties').classList.contains('active') && window.__testAnimationsSettled(box);"), 'properties preview modal settles');
    await nextPaint();
    fs.writeFileSync(path.join(dataDir, 'video-properties.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("closeModal('modal-properties');");
    console.log('PASS playback, audio, seeking, exact byte range, edit guards and thumbnail');

    await evaluate(`window.__videoSourceCount=0;
      const createSource=AudioContext.prototype.createMediaElementSource;
      AudioContext.prototype.createMediaElementSource=function(element){window.__videoSourceCount++;return createSource.call(this,element);};
      const v=window.CVVideo.element; v.currentTime=1; v.muted=false; v.volume=.1; await window.CVVideo.toggle();`);
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime>1.1 && window.CVVideo.element.webkitAudioDecodedByteCount>0;'), 'video EQ playback');
    assert.equal(await evaluate("return $('audio-equalizer-toggle').disabled;"),false,'Local video exposes the equalizer');
    await evaluate("$('audio-equalizer-toggle').click();");
    assert.equal(await evaluate("return !$('audio-equalizer-panel').hidden && document.querySelectorAll('.audio-equalizer-band-input').length===10;"),true,'Video equalizer opens ten bands');
    await evaluate('await window.CVAudioEngine.prepare();');
    await waitFor(() => evaluate("return window.CVAudioEngine.inspect().state==='running';"),'video analyser ready');
    await evaluate(`window.__videoEqRms=async()=>{
      const analyser=window.CVAudioEngine.getAnalyser(),bytes=new Uint8Array(analyser.fftSize);
      let sum=0,count=0;
      for(let sample=0;sample<6;sample++){
        analyser.getByteTimeDomainData(bytes);
        for(const value of bytes){const centered=(value-128)/128;sum+=centered*centered;count++;}
        await new Promise(resolve=>setTimeout(resolve,40));
      }
      return Math.sqrt(sum/count);
    };`);
    const videoBypassRms=await evaluate('return window.__videoEqRms();');
    await evaluate("$('audio-equalizer-preamp').value='6'; $('audio-equalizer-preamp').dispatchEvent(new Event('input')); $('audio-equalizer-power').click();");
    await waitFor(() => evaluate("return window.CVAudioEngine.inspect().state==='running' && Math.abs(window.CVAudioEngine.inspect().preamp-Math.pow(10,6/20))<.02;"), 'video EQ preamp applied');
    const videoBoostedRms=await evaluate('return window.__videoEqRms();');
    assert.ok(videoBoostedRms>videoBypassRms*1.15,'Video audio is processed by the EQ: '+JSON.stringify({videoBypassRms,videoBoostedRms}));
    assert.equal(await evaluate('return window.__videoSourceCount;'),1,'Video and EQ share one media source');
    fs.writeFileSync(path.join(dataDir,'video-equalizer.png'),(await win.webContents.capturePage()).toPNG());
    await evaluate('window.CVVideo.element.pause();');
    await waitFor(() => evaluate("return window.CVAudioEngine.inspect().state==='suspended';"),'video EQ suspends with playback');
    await evaluate('window.CVVideo.toggle();');
    await waitFor(() => evaluate("return window.CVAudioEngine.inspect().state==='running' && !window.CVVideo.element.paused;"),'video EQ resumes with playback');
    await evaluate("$('audio-equalizer-power').click();");
    await waitFor(() => evaluate("return Math.abs(window.CVAudioEngine.inspect().preamp-1)<.0001 && Math.abs(window.CVAudioEngine.inspect().limiter.ratio-1)<.0001 && window.CVAudioEngine.inspect().bands.every(band=>Math.abs(band.gain)<.0001);"),'video EQ neutral bypass');
    assert.equal(await evaluate('return window.__videoSourceCount;'),1,'Bypass never reconnects video audio');
    await evaluate('window.CVVideo.closeMenu(); window.CVVideo.element.pause(); window.CVVideo.element.currentTime=6; window.CVVideo.element.muted=true;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'),'restore video after EQ check');
    await evaluate('window.CVWorkspace.capture(); await window.CVWorkspace.flush();');
    console.log('PASS local video EQ gain, single source, pause/resume suspension and neutral bypass');

    for (const name of ['compatible.mov','compatible.mkv','compatible.m4v','compatible.webm']) {
      await open(name); await loaded();
      await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
      await waitFor(() => evaluate('return window.CVVideo.element.currentTime > .2;'), name + ' playback');
      const thumbnail = await evaluate('return await window.electronAPI.getThumbnail(' + JSON.stringify(path.join(dataDir,name)) + ',{priority:true});');
      assert.ok(thumbnail, name + ' thumbnail exists');
      const bitmap = nativeImage.createFromPath(require('../lib/paths').cleanFsPath(thumbnail)).toBitmap();
      assert.ok(bitmap.some((value,index) => index % 4 !== 3 && value > 32), name + ' thumbnail contains a decoded frame');
    }
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(originalVideoTab) + ');'); await loaded();
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-6)<.3;'));
    assert.equal(await evaluate("return !$('video-mute').disabled;"),true, 'A paused restored video must not be reported as lacking playable audio');
    console.log('PASS MOV, MKV, M4V, WebM and playback position across tabs');
    await evaluate("$('video-loop').click();");
    assert.equal(await evaluate('return window.CVVideo.element.loop;'),true);
    assert.equal(await evaluate("return $('video-loop').getAttribute('aria-pressed');"),'true');
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.videoLoop === true, 'loop preference saved');
    await evaluate("$('video-loop').click(); $('video-volume').value='0.35'; $('video-volume').dispatchEvent(new Event('input'));");
    assert.equal(await evaluate('return window.CVVideo.element.volume;'),.35);
    await evaluate("$('video-mute').click();");
    assert.equal(await evaluate('return window.CVVideo.element.muted;'),true);
    assert.equal(await evaluate("return $('video-volume').value === '0' && $('video-volume').style.getPropertyValue('--video-progress') === '0%';"), true, 'Mute parks the thumb at the start of the rail');
    await evaluate("$('video-mute').click();");
    assert.equal(await evaluate("return !window.CVVideo.element.muted && Math.abs(window.CVVideo.element.volume-.35)<.0001 && $('video-volume').value === '0.35';"), true, 'Unmute restores the remembered level and thumb');
    await evaluate("$('video-volume').value='0'; $('video-volume').dispatchEvent(new Event('input'));");
    await evaluate("$('video-mute').click();");
    assert.equal(await evaluate("return !window.CVVideo.element.muted && Math.abs(window.CVVideo.element.volume-.35)<.0001 && $('video-volume').value === '0.35';"), true, 'Dragging to zero keeps the last audible level for unmute');
    // Leave the suite's original muted state in place: later sections rely on
    // a restored tab being allowed to start playback without a user gesture.
    await evaluate("$('video-mute').click();");
    assert.equal(await evaluate('return window.CVVideo.element.muted;'),true);
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));");
    await waitFor(() => evaluate('return !window.CVVideo.element.paused;'), 'Space plays video');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));");
    assert.equal(await evaluate('return window.CVVideo.element.paused;'),true);
    await evaluate("window.CVVideo.element.currentTime=2;");
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'keyboard seek setup');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));");
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'ArrowRight seeks video');
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-7)<.3;'));
    console.log('PASS playback keyboard, five-second seek, volume, mute and loop controls');

    // A pan on the zoomed frame ends with a click on the wrap. Releasing it
    // must belong to the drag, not toggle play/pause.
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return !window.CVVideo.element.paused;'), 'playback before pan');
    await evaluate('zoomAt(600, innerWidth/2, innerHeight/2);');
    const panFrom = await evaluate('return {x:Math.floor(innerWidth/2),y:Math.floor(innerHeight/2)};');
    win.webContents.sendInputEvent({ type:'mouseDown', x:panFrom.x, y:panFrom.y, button:'left', clickCount:1 });
    win.webContents.sendInputEvent({ type:'mouseMove', x:panFrom.x+90, y:panFrom.y+60, button:'left' });
    await waitFor(() => evaluate('return state.dragging && Math.abs(state.panX) > 20 && Math.abs(state.panY) > 10;'), 'zoomed frame pans with the pointer');
    await evaluate("window.__panClickSeen=false; window.addEventListener('click', () => { window.__panClickSeen=true; }, { once:true });");
    win.webContents.sendInputEvent({ type:'mouseUp', x:panFrom.x+90, y:panFrom.y+60, button:'left', clickCount:1 });
    await waitFor(() => evaluate('return !state.dragging && window.__panClickSeen;'), 'pan release click handled');
    const panReleaseTime = await evaluate('return window.CVVideo.element.currentTime;');
    await waitFor(() => evaluate(`const video=window.CVVideo.element; return !video.paused && video.currentTime > ${panReleaseTime + .35};`), 'pan release keeps playback running without toggling');
    assert.ok(await evaluate('return Math.abs(state.panX) > 20 && Math.abs(state.panY) > 10;'), 'The drag panned the zoomed frame');
    assert.equal(await evaluate('return window.CVVideo.element.paused;'), false, 'Releasing a pan must not toggle playback');
    await evaluate("$('btn-fit-hud').click();");
    assert.equal(await evaluate('return state.panX === 0 && state.panY === 0 && state.viewMode === "fit";'), true, 'Fit restores the frame after the pan');
    console.log('PASS panning the zoomed frame does not pause or resume playback');

    // Releasing a pan over the transport bar must stay a pan too: the click
    // lands on the toolbar, but the drag guard owns it, so playback keeps
    // going and the release does not seek the video.
    await evaluate('window.CVVideo.reveal();');
    await waitFor(() => evaluate("return !document.body.classList.contains('video-idle') && !$('video-controls').inert && getComputedStyle($('video-controls')).opacity === '1';"), 'transport visible before pan over the bar');
    await evaluate('zoomAt(600, innerWidth/2, innerHeight/2);');
    const beforeBarPan = await evaluate('return window.CVVideo.element.currentTime;');
    const panToBar = await evaluate("return (() => { const r = $('video-time').getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })();");
    win.webContents.sendInputEvent({ type:'mouseDown', x:panFrom.x, y:panFrom.y, button:'left', clickCount:1 });
    win.webContents.sendInputEvent({ type:'mouseMove', x:panToBar.x, y:panToBar.y, button:'left' });
    await waitFor(() => evaluate('return state.dragging && Math.abs(state.panY) > 20;'), 'zoomed frame pans toward the toolbar');
    await evaluate("window.__barPanClickSeen=false; window.addEventListener('click', () => { window.__barPanClickSeen=true; }, { once:true });");
    win.webContents.sendInputEvent({ type:'mouseUp', x:panToBar.x, y:panToBar.y, button:'left', clickCount:1 });
    await waitFor(() => evaluate('return !state.dragging && window.__barPanClickSeen;'), 'toolbar pan release click handled');
    const barPanReleaseTime = await evaluate('return window.CVVideo.element.currentTime;');
    await waitFor(() => evaluate(`const video=window.CVVideo.element; return !video.paused && !video.seeking && video.currentTime > ${barPanReleaseTime + .35} && video.currentTime < ${barPanReleaseTime + 2};`), 'toolbar pan release keeps playback running without seeking');
    assert.ok(await evaluate('return Math.abs(state.panY) > 20;'), 'The drag toward the toolbar panned the frame');
    assert.equal(await evaluate('return window.CVVideo.element.paused;'), false, 'Releasing a pan over the toolbar must not toggle playback');
    assert.ok(await evaluate(`return window.CVVideo.element.currentTime > ${beforeBarPan} && window.CVVideo.element.currentTime < ${beforeBarPan + 2};`), 'The toolbar release did not seek the video');
    await evaluate("$('btn-fit-hud').click();");
    // Leave the toolbar so its hover keeps it awake; the idle checks below
    // require the pointer over the frame.
    win.webContents.sendInputEvent({ type:'mouseMove', x: panFrom.x, y: panFrom.y });
    await waitFor(() => evaluate("return !document.querySelector('.video-transport:hover');"), 'pointer leaves the transport bar');
    console.log('PASS releasing a pan over the toolbar neither pauses nor seeks');

    // QHD and above must not decode a frame on every sweep step; the preview
    // waits until the pointer settles. The fixtures top out at 1080p, so
    // report 4K metadata for the main element during this check only.
    await evaluate("Object.defineProperty(window.CVVideo.element,'videoWidth',{configurable:true,value:3840}); Object.defineProperty(window.CVVideo.element,'videoHeight',{configurable:true,value:2160}); $('video-preview').removeAttribute('src'); $('video-preview').load(); window.CVVideo.reveal();");
    const sweepBar = await evaluate("return (() => { const r=$('video-seek').getBoundingClientRect(); return { left:r.left, top:r.top + r.height/2, width:r.width }; })();");
    for (const ratio of [0.2, 0.4, 0.6]) {
      assert.equal(await evaluate(`return (() => {
        const s=$('video-seek');
        s.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:${sweepBar.left} + ${sweepBar.width} * ${ratio},clientY:${sweepBar.top}}));
        return $('video-seek-preview').classList.contains('preview-pending') &&
          getComputedStyle($('video-preview')).opacity === '0' && getComputedStyle($('video-preview-frame')).opacity === '0';
      })()`), true, 'A high-quality thumb stays hidden while the pointer sweeps');
    }
    assert.equal(await evaluate("return !$('video-preview').hasAttribute('src') && !$('video-preview-frame').hasAttribute('src');"), true, 'A high-quality thumb is not decoded while the pointer sweeps');
    assert.equal(await evaluate("return $('video-seek-preview').classList.contains('preview-pending') && getComputedStyle($('video-preview')).opacity === '0' && getComputedStyle($('video-preview-frame')).opacity === '0';"), true, 'The stale thumb hides while the pointer sweeps');
    await waitFor(() => evaluate("return $('video-preview-frame').hasAttribute('src') && !$('video-preview-frame').hidden && getComputedStyle($('video-preview-frame')).opacity === '1' && !$('video-preview').hasAttribute('src') && !$('video-seek-preview').classList.contains('preview-pending');"), 'dedicated high-quality thumb renders after the pointer settles');
    assert.equal(await evaluate("return $('video-preview-frame').src.startsWith('data:image/jpeg');"), true, 'The dedicated preview returns a JPEG frame');

    // Clearing the live path exercises the twin fallback below. Flush and pause
    // session persistence first so a debounced save cannot snapshot this
    // deliberately pathless video and try to encode it as an image draft.
    await evaluate('window.CVWorkspace.capture(); await window.CVWorkspace.flush();');
    const fallbackPath = await evaluate('return state.images[state.current].file.path;');
    await evaluate("state.settings.app.restoreSession = false; state.images[state.current].file.path = '';");
    await evaluate(`(() => { const s=$('video-seek'); s.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:${sweepBar.left} + ${sweepBar.width} * 0.8,clientY:${sweepBar.top}})); })()`);
    await waitFor(() => evaluate("return $('video-preview').hasAttribute('src') && !$('video-preview').hidden && $('video-preview-frame').hidden && !$('video-seek-preview').classList.contains('preview-pending');"), 'dedicated preview falls back to the twin decoder');
    await evaluate(`state.images[state.current].file.path = ${JSON.stringify(fallbackPath)}; state.settings.app.restoreSession = true;`);
    await evaluate("delete window.CVVideo.element.videoWidth; delete window.CVVideo.element.videoHeight; $('video-seek').dispatchEvent(new Event('mouseleave',{bubbles:true}));");
    console.log('PASS high-quality seek previews use the dedicated decoder with a twin fallback');

    await open('4k.mp4');
    await waitFor(() => evaluate('return window.CVWorkspace.ready && !state.transitioning && window.CVVideo.element.readyState >= 2 && window.CVVideo.element.videoWidth === 3840 && window.CVVideo.element.videoHeight === 2160;'), 'real 4K video ready', 30000);
    await waitFor(() => BrowserWindow.getAllWindows().some(item => item.webContents.getURL().endsWith('video-thumbnail.html')), 'hidden preview window prepared before hover');
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle(); window.CVVideo.reveal();');
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime > .1;'), 'real 4K playback');
    const before4kPreview = await evaluate('return window.CVVideo.element.currentTime;');
    const bar4k = await evaluate("return (() => { const r=$('video-seek').getBoundingClientRect(); return { left:r.left, top:r.top + r.height/2, width:r.width }; })();");
    await evaluate(`(() => { const s=$('video-seek'); s.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:${bar4k.left} + ${bar4k.width} * .55,clientY:${bar4k.top}})); })()`);
    assert.equal(await evaluate("return $('video-seek-preview').classList.contains('preview-pending') && getComputedStyle($('video-preview')).opacity === '0' && getComputedStyle($('video-preview-frame')).opacity === '0';"), true, 'The 4K preview never flashes an empty black frame while preparing');
    await waitFor(() => evaluate("return $('video-preview-frame').hasAttribute('src') && !$('video-preview-frame').hidden && $('video-preview-frame').naturalWidth === 160 && $('video-preview-frame').naturalHeight === 90 && !$('video-preview').hasAttribute('src') && !$('video-seek-preview').classList.contains('preview-pending');"), 'real 4K dedicated preview', 30000);
    const after4kPreview = await evaluate('return {time:window.CVVideo.element.currentTime,paused:window.CVVideo.element.paused};');
    assert.ok(after4kPreview.time > before4kPreview + .05 && !after4kPreview.paused, '4K playback advances while the dedicated preview is generated: ' + JSON.stringify({before4kPreview,after4kPreview}));
    await evaluate("$('video-seek').dispatchEvent(new Event('mouseleave',{bubbles:true}));");
    console.log('PASS real 4K preview uses the hidden window without stopping playback');
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(originalVideoTab) + ');'); await loaded();

    await evaluate(`const video=window.CVVideo.element;
      video.pause(); video.currentTime=1;
      await new Promise(resolve => { if(!video.seeking) resolve(); else video.addEventListener('seeked',resolve,{once:true}); });
      await video.play(); window.CVVideo.reveal();`);
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime>1.05;'), 'playing video before windowed idle');
    await assertWindowedIdle('playing windowed video idles');
    console.log('PASS playing windowed video hides its controls after inactivity');

    // Paused playback idles the windowed bar too, and the held pause badge
    // leaves with it instead of fading on its own after half a second.
    await evaluate('state.settings.app.hudAutoHideDelay=900; window.CVVideo.element.pause(); window.CVVideo.reveal();');
    await waitFor(() => evaluate("const f=$('video-overlay-flash'); return !!f && f.classList.contains('held') && getComputedStyle(f).opacity === '1';"), 'pause badge stays while paused');
    await waitFor(() => evaluate("return document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '0' && getComputedStyle($('video-overlay-flash')).opacity === '0';"), 'paused player idles bar and badge');
    assert.equal(await evaluate("return $('video-controls').inert && !state.isGhost;"), true, 'Windowed controls hide on inactivity while paused');
    await evaluate('window.CVVideo.reveal();');
    await waitFor(() => evaluate("return !document.body.classList.contains('video-idle') && getComputedStyle($('video-overlay-flash')).opacity === '1';"), 'activity brings the paused badge back with the controls');
    console.log('PASS paused playback idles the windowed bar; the pause badge hides and returns with it');

    // Exercise the actual native fullscreen transition, not only a CSS class.
    await evaluate("state.settings.app.hudAutoHideDelay=350; $('video-fullscreen').click();");
    await waitFor(() => win.isFullScreen(), 'native fullscreen enabled');
    await waitFor(() => evaluate("return state.isGhost && $('viewer-wrap').clientHeight === innerHeight;"), 'fullscreen viewport');
    // Fractional display scaling (125%, 150%) snaps the composited video rect
    // to whole device pixels, so the width can miss innerWidth by a fraction
    // of a CSS pixel. Compare with a one-pixel tolerance instead of equality.
    assert.equal(await evaluate("return getComputedStyle($('main-video')).objectFit === 'contain' && getComputedStyle($('canvas-layer')).transform === 'none' && Math.abs($('main-video').getBoundingClientRect().width - innerWidth) <= 1 && getComputedStyle($('image-tabs')).display === 'none' && getComputedStyle($('topbar')).display === 'none';"), true, 'Native fullscreen fits the complete frame without app chrome');
    await evaluate('window.CVVideo.element.loop=true; await window.CVVideo.toggle(); window.CVVideo.reveal();');
    const center = await evaluate('return {x:Math.floor(innerWidth/2),y:Math.floor(innerHeight/2)};');
    win.webContents.sendInputEvent({type:'mouseMove', ...center});
    await waitFor(() => evaluate("return document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '0' && getComputedStyle($('ghost-close')).opacity === '0';"), 'fullscreen controls idle and fade completed');
    assert.equal(await evaluate("return getComputedStyle($('video-controls')).opacity === '0' && $('video-controls').inert && getComputedStyle($('ghost-close')).opacity === '0' && getComputedStyle($('viewer-wrap')).cursor === 'none';"), true, 'Idle fullscreen contains only the video');
    fs.writeFileSync(path.join(dataDir,'video-fullscreen-clean.png'), (await win.webContents.capturePage()).toPNG());
    win.webContents.sendInputEvent({type:'mouseMove',x:center.x+5,y:center.y+5});
    await waitFor(() => evaluate("return !document.body.classList.contains('video-idle');"), 'pointer reveals controls');
    // Shorten the idle timer to zero so its callback runs deterministically on
    // the next task; an open More menu must make it return without hiding.
    await evaluate('state.settings.app.hudAutoHideDelay=0;');
    await openMoreMenu();
    await waitFor(() => evaluate("return getComputedStyle($('video-controls')).opacity === '1' && window.__testAnimationsSettled($('video-controls'));"), 'fullscreen controls reveal before idle check');
    await evaluate('await new Promise(resolve => setTimeout(resolve, 0));');
    assert.equal(await evaluate("return !$('video-menu').hidden && !document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '1';"), true, 'The open More menu keeps fullscreen controls awake past the idle timer');
    await evaluate('state.settings.app.hudAutoHideDelay=350;');
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate('applyAppearanceTheme(' + JSON.stringify(theme) + ", state.settings.app.accentColor);");
      await nextPaint();
      await waitFor(() => evaluate(`return document.documentElement.getAttribute('data-theme') === ${JSON.stringify(theme)} &&
        !$('video-menu').hidden && !document.body.classList.contains('video-idle') &&
        getComputedStyle($('video-controls')).opacity === '1' &&
        window.__testAnimationsSettled($('video-controls'));`),
        'fullscreen More styling settles in ' + theme);
      const geometry = await evaluate(`const menu=$('video-menu'), rect=menu.getBoundingClientRect();
        const stage=$('viewer-wrap').getBoundingClientRect();
        return {top:rect.top,bottom:rect.bottom,stageTop:stage.top,stageBottom:stage.bottom,
          scrollHeight:menu.scrollHeight,clientHeight:menu.clientHeight,overflow:getComputedStyle(menu).overflowY,
          hidden:menu.hidden,idle:document.body.classList.contains('video-idle'),opacity:getComputedStyle($('video-controls')).opacity};`);
      assert.ok(geometry.top >= geometry.stageTop + 7 && geometry.bottom <= geometry.stageBottom - 11, JSON.stringify(geometry));
      assert.ok(geometry.scrollHeight <= geometry.clientHeight + 1, 'Fullscreen More uses the available height in ' + theme + ': ' + JSON.stringify(geometry));
      assert.equal(geometry.hidden, false, 'More menu remains open in fullscreen ' + theme);
      assert.equal(geometry.idle, false, 'More controls remain visible in fullscreen ' + theme);
      assert.equal(geometry.opacity, '1', 'More controls stay opaque in fullscreen ' + theme);
      assert.equal(geometry.overflow, 'auto', 'Fullscreen More retains scrolling for smaller viewports');
      await nextPaint();
      fs.writeFileSync(path.join(dataDir,'video-playback-menu-' + theme + '.png'), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate("applyAppearanceTheme('cyberviewer', state.settings.app.accentColor);");
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));");
    assert.equal(win.isFullScreen(), true, 'First Escape closes the playback menu');
    assert.equal(await evaluate("return $('video-menu').hidden;"), true);
    await waitFor(() => evaluate("return document.body.classList.contains('video-idle');"), 'controls hide again');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'m',bubbles:true}));");
    assert.equal(await evaluate("return document.body.classList.contains('video-idle');"), false, 'Keyboard reveals controls');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true})); $('video-play').focus();");
    await waitFor(() => evaluate("return !document.body.classList.contains('video-idle') && document.activeElement === $('video-play');"), 'Keyboard focus keeps playback controls available');
    await evaluate("state.settings.app.hudAutoHideDelay=0;");
    await evaluate("$('video-seek').dispatchEvent(new Event('pointerdown',{bubbles:true}));");
    await evaluate('await new Promise(resolve => setTimeout(resolve, 0));');
    assert.equal(await evaluate("return document.body.classList.contains('video-idle');"), false, 'Seeking gestures keep playback controls available past the idle timer');
    await evaluate('state.settings.app.hudAutoHideDelay=350;');
    await evaluate("window.dispatchEvent(new Event('pointerup')); $('video-play').blur();");
    await waitFor(() => evaluate("return document.activeElement !== $('video-play') && !document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '1' && window.__testAnimationsSettled($('video-controls'));"), 'fullscreen controls settle after seek release');
    await nextPaint();
    fs.writeFileSync(path.join(dataDir,'video-fullscreen-controls.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("window.CVVideo.element.pause(); if (window.CVVideo.element.loop) $('video-loop').click();");
    await waitFor(() => evaluate("return document.body.classList.contains('video-idle') && $('video-controls').inert && getComputedStyle($('video-controls')).opacity === '0' && getComputedStyle($('video-overlay-flash')).opacity === '0';"), 'paused fullscreen controls and badge fade out');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));");
    await waitFor(() => !win.isFullScreen(), 'Escape leaves native fullscreen');
    await waitFor(() => evaluate("return !state.isGhost && !document.body.classList.contains('no-hud-transition') && getComputedStyle($('topbar')).opacity === '1';"), 'normal window restored');
    await evaluate('state.settings.app.hudAutoHideDelay=2000;');
    console.log('PASS native fullscreen, complete frame, controls/cursor idle hide, pointer/keyboard reveal, menus and Escape');

    const normalBounds = win.getBounds();
    const normalMinimum = win.getMinimumSize();
    win.setMinimumSize(0, 0);
    win.setSize(960, 320);
    await waitFor(() => evaluate('return innerHeight <= 340;'), 'very short window');
    await evaluate("window.CVVideo.reveal();"); await openMoreMenu();
    await waitFor(() => evaluate("return !document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '1' && window.__testAnimationsSettled($('video-controls'));"), 'short window More menu settles');
    const shortMenu = await evaluate(`const menu=$('video-menu'), rect=menu.getBoundingClientRect();
      const stage=$('viewer-wrap').getBoundingClientRect();
      return {top:rect.top,bottom:rect.bottom,stageTop:stage.top,stageBottom:stage.bottom,
        scrollHeight:menu.scrollHeight,clientHeight:menu.clientHeight,overflow:getComputedStyle(menu).overflowY,hidden:menu.hidden};`);
    assert.ok(shortMenu.top >= shortMenu.stageTop + 7 && shortMenu.bottom <= shortMenu.stageBottom - 11, JSON.stringify(shortMenu));
    assert.ok(shortMenu.scrollHeight > shortMenu.clientHeight + 1, 'Very short More menu must overflow: ' + JSON.stringify(shortMenu));
    assert.equal(shortMenu.overflow, 'auto', 'Very short More menu keeps vertical scrolling');
    assert.equal(shortMenu.hidden, false, 'Very short More menu remains open');
    await evaluate("$('video-menu').scrollTop=$('video-menu').scrollHeight;");
    await waitFor(() => evaluate("return $('video-menu').scrollTop > 0;"), 'short More menu scrolls to its last actions');
    assert.equal(await evaluate(`const menu=$('video-menu'), last=$('video-menu-main').lastElementChild;
      const menuRect=menu.getBoundingClientRect(), lastRect=last.getBoundingClientRect();
      return menu.scrollTop>0 && lastRect.top>=menuRect.top-1 && lastRect.bottom<=menuRect.bottom+1;`), true,
    'The last More action is reachable by scrolling in a very short window');
    await nextPaint();
    fs.writeFileSync(path.join(dataDir,'video-playback-menu-short.png'), (await win.webContents.capturePage()).toPNG());
    await openMoreMenu();
    win.setMinimumSize(normalMinimum[0], normalMinimum[1]);
    win.setBounds(normalBounds);
    await waitFor(() => evaluate('return innerHeight > 400;'), 'normal window size restored');
    console.log('PASS More menu stays in bounds and scrolls in a very short window');

    await open('long.mp4'); await loaded();
    assert.ok(await evaluate('return window.CVVideo.element.duration>=599;'));
    await evaluate('window.CVVideo.element.currentTime=590;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking && Math.abs(window.CVVideo.element.currentTime-590)<.3;'), 'seek near end of ten-minute video');
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime>590.2;'), 'play from late range');
    await open('1080p.mp4');
    await waitFor(() => evaluate('return !state.transitioning && window.CVVideo.element.videoWidth===1920 && window.CVVideo.element.readyState>=2;'), '1080p decoded');
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime>.2;'), '1080p playback');
    await evaluate("$('video-preview').removeAttribute('src'); $('video-preview').load(); $('video-preview-frame').hidden=true; $('video-preview-frame').removeAttribute('src');");
    const bar1080 = await evaluate("return (() => { const r=$('video-seek').getBoundingClientRect(); return { left:r.left, top:r.top + r.height/2, width:r.width }; })();");
    await evaluate(`(() => { const s=$('video-seek'); s.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:${bar1080.left} + ${bar1080.width} * .45,clientY:${bar1080.top}})); })()`);
    assert.equal(await evaluate("return $('video-seek-preview').classList.contains('preview-pending') && getComputedStyle($('video-preview')).opacity === '0';"), true, 'The first 1080p preview hides the empty decoder instead of flashing black');
    await waitFor(() => evaluate("return $('video-preview').readyState >= 2 && !$('video-seek-preview').classList.contains('preview-pending') && getComputedStyle($('video-preview')).opacity === '1';"), '1080p twin preview renders after its first seek');
    await evaluate("$('video-seek').dispatchEvent(new Event('mouseleave',{bubbles:true}));");
    console.log('PASS ten-minute video with late seek and 1080p playback');
    const png = nativeImage.createFromBitmap(Buffer.alloc(80*60*4,255),{width:80,height:60}).toPNG();
    fs.writeFileSync(path.join(dataDir,'still.png'),png);
    await open('still.png');
    await waitFor(() => evaluate('return mainImg.complete && mainImg.naturalWidth === 80 && !state.transitioning;'), 'image after video');
    assert.equal(await evaluate('return window.CVVideo.element.hasAttribute("src");'), false);
    assert.equal(await evaluate("return $('btn-rot-l').disabled;"), false);
    assert.equal(await evaluate("return getComputedStyle($('kbd-hint')).display !== 'none' && !document.body.classList.contains('video-idle') && !$('ghost-close').inert;"), true, 'Image chrome and fullscreen exit are restored after video');
    await evaluate('state.settings.app.autoSaveRotation=true; await rotate(90);');
    await waitFor(() => evaluate('return mainImg.complete && mainImg.naturalWidth === 60 && !state.hasChanges && !window.CVWorkspace.busy;'), 'rotated image autosaved and reloaded');
    assert.equal(await evaluate('return state.hasChanges;'),false);
    assert.deepEqual(nativeImage.createFromPath(path.join(dataDir,'still.png')).getSize(), { width: 60, height: 80 });
    console.log('PASS image editing restored and inactive video decoder released');

    // Silent files have no audio track, so the container probe reports the
    // audio controls unavailable on load. A file whose track exists but whose
    // codec Chromium cannot decode disables them once playback proves that no
    // audio is being decoded.
    await open('silent.mp4'); await loaded();
    await waitFor(() => evaluate("return $('video-mute').disabled && $('video-volume').disabled && $('video-sound').classList.contains('audio-unavailable');"), 'silent.mp4 reports unavailable audio on load');
    assert.equal(await evaluate("return $('audio-equalizer-toggle').disabled;"),true,'Silent video cannot open the audio equalizer');
    assert.equal(await evaluate("return getComputedStyle($('video-volume')).display === 'none' && getComputedStyle($('video-mute')).display !== 'none';"), true, 'Unavailable audio shows only the speaker, with no dead slider');
    assert.equal(await evaluate("return $('video-volume').value === '0' && $('video-volume').style.getPropertyValue('--video-progress') === '0%';"), true, 'Silent video parks the hidden thumb at zero');
    await evaluate('window.CVVideo.reveal();');
    const originalTheme = await evaluate("return document.documentElement.dataset.theme;");
    for (const theme of ['cyberviewer','gray','light']) {
      const disabledStyle = await evaluate(`applyAppearanceTheme(${JSON.stringify(theme)}, state.settings.app.accentColor);
        const equalizer=getComputedStyle($('audio-equalizer-toggle')), fit=getComputedStyle($('video-fit'));
        return {color:equalizer.color,fitColor:fit.color,opacity:getComputedStyle($('audio-equalizer-toggle').querySelector('svg')).opacity,
          volumeOpacity:getComputedStyle($('video-mute').querySelector('svg')).opacity};`);
      assert.equal(disabledStyle.color, disabledStyle.fitColor, theme + ' disabled equalizer matches Fit to window');
      assert.equal(Number(disabledStyle.opacity), .38, theme + ' disabled equalizer glyph is dimmed');
      assert.equal(Number(disabledStyle.volumeOpacity), .38, theme + ' unavailable volume glyph is dimmed');
      win.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});
      await nextPaint();
      await waitFor(() => evaluate(`return document.documentElement.getAttribute('data-theme') === ${JSON.stringify(theme)} &&
        !document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '1' &&
        window.__testAnimationsSettled($('video-controls'));`), 'silent controls settle in ' + theme);
      await nextPaint();
      fs.writeFileSync(path.join(dataDir,'silent-controls-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
    }
    await evaluate('applyAppearanceTheme(' + JSON.stringify(originalTheme) + ', state.settings.app.accentColor);');
    const volumePoint = await evaluate("const r=$('video-sound').getBoundingClientRect(); return {x:Math.floor(r.left+r.width/2),y:Math.floor(r.top+r.height/2)};");
    win.webContents.sendInputEvent({type:'mouseMove', ...volumePoint});
    await waitFor(() => evaluate("const card=$('titlebar-tooltip'); return card && !card.hidden && card.classList.contains('is-visible') && card.querySelector('.tt-label').textContent === 'Video sin audio';"), 'unavailable volume tooltip opens');
    const equalizerPoint = await evaluate("const r=$('audio-equalizer-toggle').getBoundingClientRect(); return {x:Math.floor(r.left+r.width/2),y:Math.floor(r.top+r.height/2)};");
    win.webContents.sendInputEvent({type:'mouseMove', ...equalizerPoint});
    await waitFor(() => evaluate("const card=$('titlebar-tooltip'); return card && !card.hidden && card.classList.contains('is-visible') && card.querySelector('.tt-label').textContent === 'Ecualizador de 10 bandas con preamplificador y limitador';"), 'disabled equalizer tooltip opens');
    win.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime > .8;'), 'silent.mp4 playback');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'m',bubbles:true}));");
    assert.equal(await evaluate('return window.CVVideo.element.muted;'), true, 'Mute hotkey respects unavailable audio');
    assert.equal(await evaluate("return $('video-menu').hidden && $('video-mute').dataset.tooltip === 'Video sin audio';"), true, 'Unavailable audio is a card hint, never an automatic notice');
    await assertWindowedIdle('silent windowed video idles while playing');
    await evaluate('window.CVVideo.element.pause(); window.CVVideo.reveal(); await new Promise(resolve => setTimeout(resolve, 150));');
    fs.writeFileSync(path.join(dataDir,'silent.mp4-controls.png'), (await win.webContents.capturePage()).toPNG());
    // updateLanguage() re-reads the active code from the engine, so the engine has
    // to change first; the app does the same in applyAppSettings.
    await evaluate("state.settings.app.language='en'; CVI18n.setLanguage('en'); updateLanguage('en');");
    assert.equal(await evaluate("return $('video-mute').dataset.tooltip === 'Video without audio';"), true, 'The unavailable-audio hint is localized');
    assert.equal(await evaluate("return $('audio-equalizer-toggle').dataset.tooltip === '10-band equalizer with preamp and limiter';"), true, 'The equalizer hint is localized');
    await evaluate("state.settings.app.language='es'; CVI18n.setLanguage('es'); updateLanguage('es');");

    await open('unsupported-audio.mkv'); await loaded();
    assert.equal(await evaluate("return !$('video-mute').disabled && !$('video-volume').disabled;"), true, 'A new source is checked independently');
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    await waitFor(() => evaluate("return window.CVVideo.element.currentTime > .8 && $('video-mute').disabled && $('video-volume').disabled;"), 'unsupported-audio.mkv disables the undecodable audio controls');
    assert.equal(await evaluate("return $('audio-equalizer-toggle').disabled;"),true,'Undecodable video audio disables the equalizer');
    assert.equal(await evaluate('return window.CVVideo.element.webkitAudioDecodedByteCount === 0 && !window.CVVideo.element.paused && window.CVVideo.element.videoWidth === 320;'), true, 'The video keeps playing while its codec decodes no audio');
    await assertWindowedIdle('undecodable-audio windowed video idles while playing');
    fs.writeFileSync(path.join(dataDir,'unsupported-audio.mkv-controls.png'), (await win.webContents.capturePage()).toPNG());
    console.log('PASS silent and undecodable audio report icon-only controls, hints and localization');
    await open('delayed-audio.mp4'); await loaded();
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    await waitFor(() => evaluate("return window.CVVideo.element.currentTime>3.5 && window.CVVideo.element.webkitAudioDecodedByteCount>0 && !$('video-volume').disabled && !$('video-mute').disabled;"), 'audio controls recover when a delayed track becomes decodable');
    assert.equal(await evaluate("return $('video-volume').value === '0';"), true, 'The recovered rail keeps the thumb parked while muted');
    await evaluate("$('video-mute').click();");
    assert.equal(await evaluate("return !window.CVVideo.element.muted && Number($('video-volume').value) > 0 && Math.abs(Number($('video-volume').value)-window.CVVideo.element.volume)<.0001;"), true, 'The remembered level returns when audio becomes available and is unmuted');
    console.log('PASS unavailable-audio controls recover when a delayed track becomes decodable');
    await open('damaged.mp4');
    await waitFor(() => evaluate('return document.body.classList.contains("image-error") && !state.transitioning;'), 'incompatible video banner');
    assert.ok(await evaluate("return $('error-banner-sub').textContent.includes('códec');"));
    await evaluate("state.settings.app.language='en'; CVI18n.setLanguage('en'); updateLanguage('en'); setImageError(state.images[state.current]);");
    assert.ok(await evaluate("return $('error-banner-sub').textContent.includes('codec');"));
    console.log('PASS localized invalid-video message after undecodable audio');

    for (const name of ['unindexed.mkv', ...(fs.existsSync(path.join(dataDir,'regression-sample.mkv')) ? ['regression-sample.mkv'] : [])]) {
      await open(name);
      await waitFor(() => evaluate('return !state.transitioning && window.CVVideo.element.videoWidth > 0 && window.CVVideo.element.readyState >= 2 && !window.CVVideo.element.error;'), name + ' first frame');
      const restoredTab = await evaluate('return window.CVWorkspace.model.activeId;');
      await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
      await waitFor(() => evaluate('return window.CVVideo.element.currentTime > .3 && !window.CVVideo.element.error;'), name + ' playback');
      await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.currentTime=window.CVVideo.element.duration*.7;');
      await waitFor(() => evaluate('const v=window.CVVideo.element;return !v.seeking && Math.abs(v.currentTime-v.duration*.7)<.3 && !v.error;'), name + ' late seek');
      const sampleTime = await evaluate('return window.CVVideo.element.currentTime;');
      await open('autoplay.mp4'); await loaded();
      await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(restoredTab) + ');');
      await waitFor(() => evaluate('return !state.transitioning && window.CVVideo.element.readyState>=2 && !window.CVVideo.element.seeking && !window.CVVideo.element.error;'), name + ' restored tab');
      assert.ok(Math.abs(await evaluate('return window.CVVideo.element.currentTime;')-sampleTime)<.3, name + ' restored playback position');
      const thumbnail = await evaluate('return await window.electronAPI.getThumbnail(' + JSON.stringify(path.join(dataDir,name)) + ',{priority:true});');
      assert.ok(thumbnail, name + ' thumbnail after preload fix');
    }
    console.log('PASS unindexed MKV and optional real MKV: first frame, playback, seeking, tab restoration and thumbnail');

    await evaluate("$('video-autoplay').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.videoAutoplay === true, 'autoplay enabled preference saved');
    await evaluate("$('video-remember-state').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.keepMediaPausedOnTabReturn === false, 'remember-state toggle saved off');
    await evaluate("$('video-remember-state').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.keepMediaPausedOnTabReturn === true, 'remember-state toggle saved on');
    await evaluate("openConfig(); $('cfg-keep-media-paused').checked=false; $('cfg-keep-media-paused').dispatchEvent(new Event('change')); closeModal('modal-config');");
    // The autoplay check needs a genuinely new tab: a reused one would keep
    // its previous media state instead of following the autoplay preference.
    await evaluate("window.CVWorkspace.closeTabs(window.CVWorkspace.model.tabs.filter(tab => tab.image.file.name === 'autoplay.mp4').map(tab => tab.id), { discard: true, remember: false });");
    await open('autoplay.mp4'); await loaded();
    const autoplayTab = await evaluate('return window.CVWorkspace.model.activeId;');
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime > .2;'), 'autoplay starts a newly loaded video');
    await evaluate('window.CVVideo.element.pause();');
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(originalVideoTab) + ');'); await loaded();
    await waitFor(() => evaluate('return window.CVVideo.element.paused;'), 'returning to a tab keeps it paused with retention off');
    await evaluate("openConfig(); $('cfg-keep-media-paused').checked=true; $('cfg-keep-media-paused').dispatchEvent(new Event('change')); closeModal('modal-config'); window.CVVideo.element.pause();");
    assert.equal(await evaluate('return state.settings.app.keepMediaPausedOnTabReturn;'), true);
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(autoplayTab) + ');'); await loaded();
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(originalVideoTab) + ');'); await loaded();
    const tabPause = await evaluate('return {paused:window.CVVideo.element.paused, setting:state.settings.app.keepMediaPausedOnTabReturn, saved:state.images[state.current].pausedOnTabReturn, tabs:window.CVWorkspace.model.tabs.map(tab=>({name:tab.image.file.name,paused:tab.image.pausedOnTabReturn}))};');
    assert.equal(tabPause.paused, true, 'Optional pause is preserved across video tabs: ' + JSON.stringify(tabPause));
    await evaluate('state.settings.app.videoAutoplay=false; await window.electronAPI.saveSettings(state.settings.app); await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return !window.CVVideo.element.paused;'), 'video plays before leaving tab');
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(autoplayTab) + ');'); await loaded();
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(originalVideoTab) + ');'); await loaded();
    await waitFor(() => evaluate('return !window.CVVideo.element.paused;'), 'playing video resumes on tab return with new-media autoplay off');
    await evaluate('state.settings.app.videoAutoplay=true; await window.electronAPI.saveSettings(state.settings.app);');
    await evaluate("openConfig(); $('cfg-keep-media-paused').checked=false; $('cfg-keep-media-paused').dispatchEvent(new Event('change')); closeModal('modal-config');");
    await evaluate("$('video-autoplay').click();");
    assert.equal(await evaluate('return window.CVVideo.element.paused;'), false, 'Changing autoplay does not interrupt current playback');
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.videoAutoplay === false, 'manual playback preference saved');
    await open(path.basename(file)); await loaded();
    assert.equal(await evaluate('return window.CVVideo.element.paused;'), true, 'Disabled autoplay applies to the next loaded video');
    console.log('PASS default autoplay, persisted on/off switch and manual playback after changing preference');
    const beforeAutoAdvanceTab = await evaluate('return window.CVWorkspace.model.activeId;');
    const autoAdvanceDir = path.join(dataDir, 'auto-advance');
    fs.mkdirSync(autoAdvanceDir);
    const autoAdvanceFiles = ['a.mp4', 'b.mp4'].map(name => path.join(autoAdvanceDir, name));
    for (const target of autoAdvanceFiles) fs.copyFileSync(file, target);
    await evaluate('await window.CVWorkspace.openFiles(' + JSON.stringify(autoAdvanceFiles.map(filePath => ({ path: filePath, name: path.basename(filePath), size: 0 }))) + ', 0);');
    await loaded();
    await waitFor(() => evaluate("return state.images.length === 2 && state.images[state.current].file.name === 'a.mp4';"), 'video autoplay-next folder ready');
    await evaluate("state.settings.app.mediaAutoAdvance=true; state.settings.app.videoAutoplay=false; await window.electronAPI.saveSettings(state.settings.app); window.CVVideo.sync();");
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-disabled');"), 'false');
    await evaluate("$('video-auto-advance').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.mediaAutoAdvance === false, 'video autoplay-next off saved');
    await evaluate(`window.__videoEnded=false;
      window.CVVideo.element.addEventListener('ended', () => { window.__videoEnded=true; }, { once:true });
      if (window.CVVideo.element.loop) $('video-loop').click();
      await window.CVVideo.toggle();
      window.CVVideo.element.currentTime=window.CVVideo.element.duration-.12;`);
    await waitFor(() => evaluate('return window.__videoEnded && window.CVVideo.element.ended;'), 'video ends with autoplay-next off');
    assert.equal(await evaluate("return state.images[state.current].file.name;"), 'a.mp4', 'Autoplay-next off keeps the ended video open');
    await evaluate("window.CVVideo.element.currentTime=0; await new Promise(resolve => { if (!window.CVVideo.element.seeking) resolve(); else window.CVVideo.element.addEventListener('seeked', resolve, {once:true}); }); $('video-auto-advance').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.mediaAutoAdvance === true, 'video autoplay-next on saved');
    await evaluate("await window.CVVideo.toggle();");
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime > .1;'), 'ended video restarts before autoplay-next');
    await evaluate("window.CVVideo.element.currentTime=window.CVVideo.element.duration-.2;");
    let autoAdvanceState;
    try {
      await waitFor(async () => {
        autoAdvanceState = await evaluate(`return {name:state.images[state.current]?.file.name,paused:window.CVVideo.element.paused,ended:window.CVVideo.element.ended,
          time:window.CVVideo.element.currentTime,duration:window.CVVideo.element.duration,seeking:window.CVVideo.element.seeking,
          playbackRate:window.CVVideo.element.playbackRate,defaultPlaybackRate:window.CVVideo.element.defaultPlaybackRate,
          readyState:window.CVVideo.element.readyState,networkState:window.CVVideo.element.networkState,error:window.CVVideo.element.error?.code,
          buffered:Array.from({length:window.CVVideo.element.buffered.length},(_,i)=>[window.CVVideo.element.buffered.start(i),window.CVVideo.element.buffered.end(i)]),
          muted:window.CVVideo.element.muted,volume:window.CVVideo.element.volume,audio:window.CVAudioEngine.inspect(),
          visibility:document.visibilityState,transitioning:state.transitioning,autoplay:state.settings.app.videoAutoplay,autoAdvance:state.settings.app.mediaAutoAdvance,
          loop:window.CVVideo.element.loop,src:window.CVVideo.element.src,images:state.images.map(image=>image.file.name)};`);
        return autoAdvanceState.name === 'b.mp4' && !autoAdvanceState.paused && autoAdvanceState.time > .05;
      }, 'video auto-advances and plays with autoplay-on-open disabled');
    } catch (error) {
      console.error('Autoplay-next state:', autoAdvanceState);
      throw error;
    }
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-disabled');"), 'true');
    assert.equal(await evaluate("return $('video-auto-advance').dataset.tooltip;"), 'No next video in this folder');
    await evaluate("window.CVVideo.element.pause(); $('video-prev').click();");
    await loaded();
    await waitFor(() => evaluate("return state.images[state.current].file.name === 'a.mp4';"), 'back to first autoplay-next video');
    assert.ok(await evaluate('return window.CVVideo.element.paused && window.CVVideo.element.currentTime<.12 && Number($("video-seek").value)<.12;'),
      'Returning while paused to a completed video after auto-advance stays paused at zero');
    await evaluate("$('video-loop').click();");
    assert.equal(await evaluate('return window.CVVideo.element.loop;'), true);
    assert.equal(await evaluate('return state.settings.app.mediaAutoAdvance;'), false);
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-disabled');"), 'true');
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-checked');"), 'false');
    assert.equal(await evaluate("return $('video-auto-advance').dataset.tooltip;"), 'Turn off Loop to autoplay the next video in this folder');
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.mediaAutoAdvance === false, 'loop disables autoplay-next in settings');
    await evaluate("$('video-loop').click();");
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-disabled');"), 'false');
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-checked');"), 'false');
    await evaluate("$('video-auto-advance').click();");
    assert.equal(await evaluate('return window.CVVideo.element.loop;'), false);
    assert.equal(await evaluate('return state.settings.app.mediaAutoAdvance;'), true);
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-checked');"), 'true');
    console.log('PASS Loop disables autoplay-next and both controls persist without conflicting');
    await evaluate(`window.CVVideo.element.pause(); await window.CVWorkspace.activate(${JSON.stringify(beforeAutoAdvanceTab)});
      await window.CVWorkspace.closeTabs(window.CVWorkspace.model.tabs.filter(tab => tab.image.file.path?.includes('auto-advance')).map(tab => tab.id));`);
    await loaded();
    console.log('PASS video autoplay-next persists, respects its switch and disables after the last folder video');
    await evaluate("window.CVVideo.element.currentTime=6;");
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'reset position after keyboard test');
    await evaluate("state.settings.app.language='es'; CVI18n.setLanguage('es'); updateLanguage('es'); window.CVVideo.element.currentTime=6;");
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'final seek');
    await evaluate('window.CVWorkspace.capture(); await window.CVWorkspace.flush();');
    await waitFor(() => evaluate("return $('video-play-label').textContent === 'Reproducir' && !document.body.classList.contains('video-idle') && getComputedStyle($('video-controls')).opacity === '1' && window.__testAnimationsSettled($('video-controls'));"), 'final player UI settles in Spanish');
    await nextPaint();
    fs.writeFileSync(path.join(dataDir,'video-player.png'), (await win.webContents.capturePage()).toPNG());
    // updateLanguage() re-reads the active code from the engine, so the engine has
    // to change first; the app does the same in applyAppSettings.
    await evaluate("state.settings.app.language='en'; CVI18n.setLanguage('en'); updateLanguage('en');");
    assert.equal(await evaluate("return $('video-play-label').textContent;"),'Play');
    fs.writeFileSync(path.join(dataDir,'video-player-en.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("state.settings.app.language='es'; CVI18n.setLanguage('es'); updateLanguage('es');");
    const snapshot=JSON.parse(fs.readFileSync(path.join(dataDir,'session.json'),'utf8'));
    const snapshotActiveId=await evaluate('return window.CVWorkspace.model.activeId;');
    assert.ok(Math.abs(snapshot.tabs.find(tab=>tab.id===snapshotActiveId).view.videoTime-6)<.3);
    await evaluate('window.CVWorkspace.suspend();');
    assert.equal(await evaluate('return window.CVVideo.element.hasAttribute("src");'),false);
    await evaluate('await window.CVWorkspace.flush();');
    const suspendedSession=JSON.parse(fs.readFileSync(path.join(dataDir,'session.json'),'utf8'));
    assert.ok(Math.abs(suspendedSession.tabs.find(tab=>tab.id===snapshotActiveId).view.videoTime-6)<.3, 'Suspending preserves the captured position');
    await evaluate('state.settings.app.videoAutoplay=true; await window.electronAPI.saveSettings(state.settings.app);');
    console.log('PASS saved session position and decoder release on suspend');
  }
  // Decoder errors for the deliberately damaged fixture are expected.
  const unexpected=errors.filter(message=>!/(DEMUXER|FFmpegDemuxer|ERR_REQUEST_RANGE_NOT_SATISFIABLE)/i.test(message));
  assert.deepEqual(unexpected,[]);
  // Use the real close path so Chromium can release media before process teardown.
  for (const helper of BrowserWindow.getAllWindows()) {
    if (helper !== win && !helper.isDestroyed()) helper.destroy();
  }
  if (!win.isDestroyed()) {
    await new Promise(resolve => { win.once('closed', resolve); win.close(); });
  }
}).catch(error=>{console.error(error);app.exit(1)});
setTimeout(()=>{console.error('Video smoke timeout');app.exit(2)},80000);
