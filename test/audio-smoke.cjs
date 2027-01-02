'use strict';

// Real decoding and canvas rendering in an isolated profile. No FFmpeg install.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const formatSamples = ['tone.flac', 'tone.ogg', 'tone.oga', 'voice.ogg', 'voice.opus', 'tone.aac', 'tone.m4a'];
const sampleName = name => 'Format #ñ % ' + name;
if (!process.versions.electron) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-audio-test-'));
  for (const name of formatSamples) fs.copyFileSync(path.join(__dirname, 'fixtures', 'audio', name), path.join(dataDir, sampleName(name)));
  const env = { ...process.env, CV_AUDIO_TEST_DIR: dataDir };
  delete env.ELECTRON_RUN_AS_NODE;
  // Each phase decodes seven formats, animates thirteen styles through both
  // audible and silenced samples and reads the full-track waveform. A
  // software-rendered machine needs several minutes; this only catches hangs.
  for (const phase of ['initial', 'restore']) {
    const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
      env: { ...env, CV_AUDIO_TEST_PHASE: phase }, windowsHide: true, encoding: 'utf8',
      timeout: phase === 'initial' ? 270000 : 210000
    });
    console.log(result.stdout || '');
    if (result.stderr) console.error(result.stderr);
    if (result.error || result.status !== 0) {
      console.error(result.error || `Audio smoke exited ${result.status}`);
      console.error('Isolated test data: ' + dataDir); process.exit(1);
    }
  }
  console.log('Audio test data and screenshots: ' + dataDir); process.exit(0);
}

const { app, BrowserWindow, clipboard, dialog, nativeImage } = require('electron');
app.disableHardwareAcceleration();
// The visualizer draws in requestAnimationFrame; an occluded CI window would
// otherwise be throttled and the canvas would look static.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const dataDir = process.env.CV_AUDIO_TEST_DIR;
if (!dataDir || !path.basename(dataDir).startsWith('cyberviewer-audio-test-')) throw Error('Isolated profile required');
const restoring = process.env.CV_AUDIO_TEST_PHASE === 'restore';
app.setPath('userData', dataDir); app.setName('CyberViewer Audio Test');
process.argv.push('--startup');
if (!restoring) {
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ app: {
    language: 'es', restoreSession: true, closeChoiceMade: true, closeToTray: false,
    checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false,
    videoAutoplay: false, videoVolume: 0.2, autoBackup: { enabled: false }
  }, window: { width: 1100, height: 800, maximized: false } }));
  const rate = 44100, samples = rate * 12, pcm = Buffer.alloc(44 + samples * 2);
  pcm.write('RIFF'); pcm.writeUInt32LE(pcm.length - 8, 4); pcm.write('WAVEfmt ', 8);
  pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24); pcm.writeUInt32LE(rate * 2, 28); pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const t = i / rate, beat = Math.pow((1 + Math.sin(t * Math.PI * 4)) / 2, 5);
    const envelope = 0.55 + 0.35 * Math.sin(t * Math.PI * 2 * .8);
    const signal = Math.sin(t * Math.PI * 110) * .24 * beat
      + Math.sin(t * Math.PI * 440) * .2 * envelope + Math.sin(t * Math.PI * 880) * .15
      + Math.sin(t * Math.PI * 1760) * .07 * (1 - envelope)
      + Math.sin(t * Math.PI * 3520) * .06 * envelope;
    pcm.writeInt16LE(Math.round(signal * 26000), 44 + i * 2);
  }
  fs.writeFileSync(path.join(dataDir, 'Tone #ñ %.wav'), pcm);
  // MPEG-1 Layer III: 128 kb/s, 44.1 kHz stereo, no reservoir or spectral
  // coefficients. These valid silent frames exercise the actual MP3 decoder.
  const mp3Frame = Buffer.alloc(417); mp3Frame.set([0xff, 0xfb, 0x90, 0x00]);
  fs.writeFileSync(path.join(dataDir, 'Silence.mp3'), Buffer.concat(Array(230).fill(mp3Frame)));
  // ID3v2.3 text frames: TIT2 (title), TPE1 (artist), TALB (album). Each frame
  // is a 10-byte header, an encoding byte (3 = UTF-8) and the text.
  const textFrame = (id, value) => {
    const body = Buffer.concat([Buffer.from([3]), Buffer.from(value, 'utf8')]);
    const head = Buffer.alloc(10);
    head.write(id, 0, 'ascii');
    head.writeUInt32BE(body.length, 4);
    return Buffer.concat([head, body]);
  };
  const tagBody = Buffer.concat([
    textFrame('TIT2', 'Tagged Track'),
    textFrame('TPE1', 'Tagged Artist'),
    textFrame('TALB', 'Tagged Album')
  ]);
  const tagHeader = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (tagBody.length >> 21) & 0x7f,
    (tagBody.length >> 14) & 0x7f, (tagBody.length >> 7) & 0x7f, tagBody.length & 0x7f]);
  fs.writeFileSync(path.join(dataDir, 'Tagged.mp3'), Buffer.concat([tagHeader, tagBody, ...Array(230).fill(mp3Frame)]));
  const artwork = fs.readFileSync(path.join(__dirname, '..', 'assets', 'icon.png'));
  const writeCoverMp3 = (filePath, cover) => {
    const picture = Buffer.concat([Buffer.from([0]), Buffer.from('image/png\0', 'ascii'), Buffer.from([3, 0]), cover]);
    const pictureFrameHead = Buffer.alloc(10); pictureFrameHead.write('APIC'); pictureFrameHead.writeUInt32BE(picture.length, 4);
    const pictureFrame = Buffer.concat([pictureFrameHead, picture]);
    const tagSize = pictureFrame.length;
    const id3Header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (tagSize >> 21) & 0x7f,
      (tagSize >> 14) & 0x7f, (tagSize >> 7) & 0x7f, tagSize & 0x7f]);
    fs.writeFileSync(filePath, Buffer.concat([id3Header, pictureFrame, ...Array(230).fill(mp3Frame)]));
  };
  writeCoverMp3(path.join(dataDir, 'Cover.mp3'), artwork);
  const artworkDir = path.join(dataDir, 'cover-artwork'); fs.mkdirSync(artworkDir);
  const coverA = nativeImage.createFromBitmap(Buffer.from([220, 70, 70, 255]), { width: 1, height: 1 }).resize({ width: 96, height: 96 }).toPNG();
  const coverB = nativeImage.createFromBitmap(Buffer.from([60, 180, 110, 255]), { width: 1, height: 1 }).resize({ width: 96, height: 96 }).toPNG();
  writeCoverMp3(path.join(artworkDir, 'Cover A.mp3'), coverA);
  writeCoverMp3(path.join(artworkDir, 'Cover B.mp3'), coverB);
  fs.copyFileSync(path.join(dataDir, 'Silence.mp3'), path.join(artworkDir, 'No Cover.mp3'));
  fs.writeFileSync(path.join(dataDir, 'Broken.wav'), 'not a wav');
  fs.writeFileSync(path.join(dataDir, 'Picture.png'), nativeImage.createFromBitmap(Buffer.from([50, 100, 170, 255]), { width: 1, height: 1 }).resize({ width: 120, height: 80 }).toPNG());
}
require('../main');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(callback, label) {
  const start = Date.now();
  while (Date.now() - start < 15000) { if (await callback()) return; await delay(50); }
  throw Error('Timed out: ' + label);
}
app.whenReady().then(async () => {
  let win;
  await waitFor(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
  // userGesture: the visualizer only wires its AudioContext after real sticky
  // activation, so a script without a gesture would never create the analyser
  // and every animation assertion would fail for the wrong reason.
  const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
  // CI runners disable system animations, which the app honors as reduced
  // motion: the visualizer then stays off by design and CSS @media rules hide
  // the equalizer spectra and layer buttons. Keep the debugger attached with
  // the normal preference for the whole suite, and switch it to reduce only
  // inside the explicit reduced-motion check.
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
  });
  await evaluate(`{
    const descriptor = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches');
    const noMotion = () => Object.defineProperty(MediaQueryList.prototype, 'matches', {
      configurable: true,
      get() { return false; }
    });
    noMotion();
    window.__applyNoMotion = noMotion;
    window.__restoreMqlMatches = () => Object.defineProperty(MediaQueryList.prototype, 'matches', descriptor);
  }`);
  await waitFor(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace');
  await evaluate(`const connect=AudioContext.prototype.createMediaElementSource;
    window.__sourceCount=0;
    AudioContext.prototype.createMediaElementSource=function(element){
      window.__audioContext=this; window.__sourceCount++; return connect.call(this,element);
    };`);
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const wav = path.join(dataDir, 'Tone #ñ %.wav');
  const open = name => evaluate('await openImagePath(' + JSON.stringify(path.join(dataDir, name)) + ');');
  const openOrActivate = name => evaluate(`const filePath=${JSON.stringify(path.join(dataDir, name))};
    const tab=window.CVWorkspace.model.tabs.find(item => window.CVTabs.pathKey(item.image.file.path) === window.CVTabs.pathKey(filePath));
    if (tab) await window.CVWorkspace.activate(tab.id); else await openImagePath(filePath);`);
  const ready = () => waitFor(() => evaluate('return !state.transitioning && window.CVVideo.element.readyState >= 2 && state.images[state.current]?.loaded;'), 'audio loaded');
  async function checkFormat(name, restoringPosition = false) {
    const label = name.split('.').pop().toUpperCase();
    await openOrActivate(sampleName(name)); await ready();
    const info = await evaluate(`return {audio:document.body.classList.contains('audio-active'), label:$('audio-format').textContent,
      duration:window.CVVideo.element.duration, time:window.CVVideo.element.currentTime, paused:window.CVVideo.element.paused};`);
    assert.equal(info.audio, true, name);
    assert.equal(info.label, label, name);
    assert.ok(info.duration >= 11.5 && info.duration < 13, name + ' has a usable duration: ' + info.duration);
    assert.equal(info.paused, true, name + ' opens paused');
    if (restoringPosition) {
      assert.ok(Math.abs(info.time - 4) < .2, name + ' restores four seconds after a real restart: ' + info.time);
      console.log('PASS ' + name + ' position restored after restart');
      return;
    }
    await evaluate(`window.__audioPeak=0; window.CVVideo.setPlaybackRate(1); window.CVVideo.element.loop=false;
      window.CVVideo.element.muted=false; window.CVVideo.element.volume=.1;
      $('audio-visualizer').value='spectrum'; $('audio-visualizer').dispatchEvent(new Event('change')); await window.CVVideo.toggle();`);
    try {
      await waitFor(() => evaluate('return window.CVVideo.element.currentTime>.15 && window.CVVideo.element.webkitAudioDecodedByteCount>0 && window.__audioPeak>0;'), name + ' decodes and feeds the visualizer');
    } catch (error) {
      console.error(name, await evaluate(`const e=window.CVVideo.element;return {time:e.currentTime,paused:e.paused,ended:e.ended,
        error:e.error?.code,ready:e.readyState,decoded:e.webkitAudioDecodedByteCount,peak:window.__audioPeak,context:window.__audioContext?.state};`));
      throw error;
    }
    await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.currentTime=2.5;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), name + ' seek');
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-2.5)<.1;'), name + ' exact seek');
    await evaluate('window.CVVideo.seekBy(5);');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), name + ' forward');
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-7.5)<.1;'), name + ' skips five seconds forward');
    await evaluate('window.CVVideo.seekBy(-5);');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), name + ' backward');
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-2.5)<.1;'), name + ' skips five seconds backward');
    await evaluate('await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime>2.65 && !window.CVVideo.element.paused;'), name + ' resumes after seeking');
    await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.currentTime=4;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking && Math.abs(state.videoTime-4)<.1;'), name + ' saved position');
    await evaluate('window.CVWorkspace.capture(); await window.CVWorkspace.flush();');
    // Reopen another tab and return to the original one, exercising restoration before restarting.
    await openOrActivate('Tone #ñ %.wav'); await ready();
    await openOrActivate(sampleName(name)); await ready();
    const restored = await evaluate('return {time:window.CVVideo.element.currentTime,name:state.images[state.current].file.name};');
    assert.ok(Math.abs(restored.time - 4) < .2 && restored.name === sampleName(name), name + ' restores across tabs: ' + JSON.stringify(restored));
    console.log('PASS ' + name + ' decoding, visualization, seeking, +/-5s and tab position');
  }
  if (restoring) {
    await ready();
    assert.equal(await evaluate('return state.settings.app.videoAutoplay;'), true, 'The autoplay preference stays enabled');
    assert.equal(await evaluate("return document.body.classList.contains('audio-active') && window.CVVideo.element.paused;"), true);
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime - 4) < .2;'));
    assert.equal(await evaluate("return $('audio-visualizer').value;"), 'off');
    const restoredVisual = await evaluate(`const saved=state.settings.app.audioVisualizer;
      const styleSelect=$('audio-visualizer-panel-style');
      $('audio-visualizer-toggle').click();
      styleSelect.value='spiral'; styleSelect.dispatchEvent(new Event('change',{bubbles:true}));
      const field=document.querySelector('select[data-setting-style="spiral"]');
      const speed=document.querySelector('select[data-setting-style="spectrogram"]');
      return {savedStyle:saved.style,savedSpiral:saved.settings.spiral.style,savedSpeed:saved.settings.spectrogram.speed,
        open:!$('audio-visualizer-panel').hidden,value:field.value,
        label:field.closest('.cfg-select-shell').querySelector('.cfg-select-value').textContent.trim(),
        expected:window.CVI18n.t('audio_spiral_quad'),speed:speed.value};`);
    assert.equal(restoredVisual.savedStyle, 'off');
    assert.equal(restoredVisual.savedSpiral, 'quad');
    assert.equal(restoredVisual.savedSpeed, 'fast');
    assert.equal(restoredVisual.open, true, 'Visualization panel opens after restart');
    assert.equal(restoredVisual.value, 'quad', 'Spiral variant restores in its control');
    assert.equal(restoredVisual.speed, 'fast', 'Per-style settings restore in their controls');
    assert.equal(restoredVisual.label, restoredVisual.expected, 'Restored control label matches the active language');
    await evaluate(`const styleSelect=$('audio-visualizer-panel-style'); styleSelect.value='off';
      styleSelect.dispatchEvent(new Event('change',{bubbles:true})); $('audio-visualizer-close').click();`);
    const restoredEqualizer = await evaluate('return window.CVAudioEngine.snapshot();');
    assert.equal(restoredEqualizer.enabled, false);
    assert.equal(restoredEqualizer.preset, 'custom');
    assert.equal(restoredEqualizer.preamp, -2);
    assert.deepEqual(restoredEqualizer.gains, [3, -1, 0, 2, 4, 5, 3, 1, 0, -1]);
    assert.equal(restoredEqualizer.customPresets.length, 1);
    assert.equal(restoredEqualizer.customPresets[0].name, 'Mezcla focal');
    assert.equal(restoredEqualizer.customPresets[0].preamp, -2);
    assert.equal(restoredEqualizer.customPresets[0].gains[3], 6);
    const restoredLayers = await evaluate(`const button=layer=>document.querySelector('[data-spectrum-layer="'+layer+'"]');
      const group=document.querySelector('#audio-equalizer-spectrum'),pre=document.querySelector('#audio-equalizer-spectrum-pre');
      return {prePressed:button('pre').getAttribute('aria-pressed'),postPressed:button('post').getAttribute('aria-pressed'),
        postHidden:group.classList.contains('is-hidden') && getComputedStyle(group).display==='none',
        preHidden:pre.classList.contains('is-hidden')};`);
    assert.deepEqual(restoredLayers, { prePressed: 'true', postPressed: 'false', postHidden: true, preHidden: false },
      'Spectrum layer choices restore from saved settings');
    await evaluate("document.querySelector('[data-spectrum-layer=\"post\"]').click();");
    await waitFor(() => evaluate(`return document.querySelector('[data-spectrum-layer="post"]').getAttribute('aria-pressed')==='true' &&
      !document.querySelector('#audio-equalizer-spectrum').classList.contains('is-hidden');`), 'restored spectrum layer re-enabled');
    await evaluate(`window.CVAudioEngine.applyPreset(${JSON.stringify(restoredEqualizer.customPresets[0].id)});`);
    assert.equal(await evaluate('return window.CVAudioEngine.snapshot().preset;'), restoredEqualizer.customPresets[0].id,
      'A disabled custom equalizer restores without reconnecting audio');
    for (const name of formatSamples) await checkFormat(name, true);
    console.log('PASS audio session restores position, paused playback and effects preference');

    const audioTabId = await evaluate(`return window.CVWorkspace.model.tabs.find(tab =>
      window.CVTabs.pathKey(tab.image.file.path) === window.CVTabs.pathKey(${JSON.stringify(wav)}))?.id;`);
    assert.ok(audioTabId, 'restored session keeps the WAV tab');
    const placementDir = path.join(dataDir, 'more-placement');
    fs.mkdirSync(placementDir, { recursive: true });
    const placementFiles = ['before-1.png', 'before-2.png', 'from-more.png', 'reused-from-more.png']
      .map(name => path.join(placementDir, name));
    const placementPng = fs.readFileSync(path.join(dataDir, 'Picture.png'));
    for (const file of placementFiles) fs.writeFileSync(file, placementPng);
    const placementImageReady = () => waitFor(() => evaluate('return !state.transitioning && mainImg.complete && mainImg.naturalWidth === 120;'), 'placement image loaded');
    const openPlacementImage = async name => {
      await evaluate('await openImagePath(' + JSON.stringify(path.join(placementDir, name)) + ');');
      await placementImageReady();
    };
    await openPlacementImage('before-1.png');
    await openPlacementImage('before-2.png');
    await openPlacementImage('reused-from-more.png');
    const playAudio = async () => {
      await evaluate(`await window.CVWorkspace.activate(${JSON.stringify(audioTabId)}); window.CVVideo.reveal();`);
      await ready();
      await evaluate(`const element=window.CVVideo.element; element.currentTime=0; element.muted=false; element.volume=.1; await element.play();`);
      await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime > .1;'), 'audio playing before More open');
    };
    const originalOpenDialog = dialog.showOpenDialog;
    try {
      await playAudio();
      const newAnchor = await evaluate('return window.CVWorkspace.model.tabs.indexOf(window.CVWorkspace.model.active);');
      const beforeNewCount = await evaluate('return window.CVWorkspace.model.tabs.length;');
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [placementFiles[2]] });
      await evaluate("$('video-more').click(); $('video-open').click();");
      await waitFor(() => evaluate(`return window.CVWorkspace.model.tabs.length === ${beforeNewCount + 1} &&
        window.CVWorkspace.model.active.image.file.path === ${JSON.stringify(placementFiles[2])};`), 'new image opened from More');
      await placementImageReady();
      const newIndex = await evaluate('return window.CVWorkspace.model.tabs.indexOf(window.CVWorkspace.model.active);');
      assert.equal(newIndex, newAnchor + 1, 'More opens a new image immediately after the active audio tab');

      await playAudio();
      const reusedAnchor = await evaluate('return window.CVWorkspace.model.tabs.indexOf(window.CVWorkspace.model.active);');
      const reusedBefore = await evaluate(`return window.CVWorkspace.model.tabs.findIndex(tab => tab.image.file.path === ${JSON.stringify(placementFiles[3])});`);
      assert.ok(reusedBefore > reusedAnchor + 1, 'the reused image starts far behind the active audio tab');
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [placementFiles[3]] });
      await evaluate("$('video-more').click(); $('video-open').click();");
      await waitFor(() => evaluate(`return window.CVWorkspace.model.active.image.file.path === ${JSON.stringify(placementFiles[3])};`), 'reused image opened from More');
      await placementImageReady();
      const reusedAfter = await evaluate('return window.CVWorkspace.model.tabs.indexOf(window.CVWorkspace.model.active);');
      assert.equal(reusedAfter, reusedAnchor + 1, 'More brings an already-open image next to the active audio tab');
    } finally {
      dialog.showOpenDialog = originalOpenDialog;
    }
    await evaluate(`await window.CVWorkspace.activate(${JSON.stringify(audioTabId)}); window.CVVideo.element.pause();
      window.CVWorkspace.closeTabs(window.CVWorkspace.model.tabs.filter(tab => tab.image.file.path?.startsWith(${JSON.stringify(placementDir)})).map(tab => tab.id));`);
    await ready();
    console.log('PASS More opens new and reused images next to the active audio tab');
  } else {
    await openOrActivate('Tone #ñ %.wav'); await ready();
    const originalId = await evaluate('return window.CVWorkspace.model.activeId;');
    const navDir = path.join(dataDir, 'navigation');
    fs.mkdirSync(navDir);
    const navFiles = ['a.wav', 'b.wav'].map(name => path.join(navDir, name));
    for (const file of navFiles) fs.copyFileSync(wav, file);
    await evaluate('await window.CVWorkspace.openFiles(' + JSON.stringify(navFiles.map(file => ({ path: file, name: path.basename(file), size: 0 }))) + ');');
    await ready();
    await waitFor(() => evaluate('return state.images.length === 2;'), 'audio navigation folder scan');
    const browsingId = await evaluate('return window.CVWorkspace.model.activeId;');
    await evaluate("window.CVVideo.sync(); $('video-next').click();");
    await ready();
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), browsingId,
      'audio navigation keeps the current tab when the target is already open');
    assert.equal(await evaluate("return document.querySelectorAll('.image-tab-shell.duplicate').length;"), 2);
    await evaluate("window.CVVideo.sync(); $('video-prev').click();");
    await ready();
    assert.equal(await evaluate("return state.images[state.current].file.name;"), 'a.wav');
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-disabled');"), 'false');
    await evaluate("$('video-auto-advance').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.mediaAutoAdvance === false, 'autoplay-next off saved');
    await evaluate("window.CVVideo.element.loop=false; await window.CVVideo.toggle(); window.CVVideo.element.currentTime=window.CVVideo.element.duration-.12;");
    await waitFor(() => evaluate('return window.CVVideo.element.ended;'), 'audio ends with autoplay-next off');
    await delay(250);
    assert.equal(await evaluate("return state.images[state.current].file.name;"), 'a.wav', 'Autoplay-next off keeps the ended track open');
    await evaluate("window.CVVideo.element.currentTime=0; await new Promise(resolve => { if (!window.CVVideo.element.seeking) resolve(); else window.CVVideo.element.addEventListener('seeked', resolve, {once:true}); }); $('video-auto-advance').click();");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.mediaAutoAdvance === true, 'autoplay-next on saved');
    await evaluate("await window.CVVideo.toggle();");
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime > .1;'), 'ended audio restarts before autoplay-next');
    await evaluate("window.CVVideo.element.currentTime=window.CVVideo.element.duration-.2;");
    await waitFor(() => evaluate("return state.images[state.current].file.name==='b.wav' && !window.CVVideo.element.paused && window.CVVideo.element.currentTime>.05;"), 'audio auto-advances and plays with autoplay-on-open disabled');
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-disabled');"), 'true');
    assert.equal(await evaluate("return $('video-auto-advance').getAttribute('aria-checked');"), 'true');
    assert.equal(await evaluate("return $('video-auto-advance').dataset.tooltip;"), 'No hay otra pista de audio en esta carpeta');
    await evaluate("state.settings.app.language='en'; window.CVI18n.setLanguage('en'); updateLanguage('en');");
    assert.equal(await evaluate("return $('video-auto-advance').dataset.tooltip;"), 'No next audio file in this folder');
    await evaluate("state.settings.app.language='es'; window.CVI18n.setLanguage('es'); updateLanguage('es');");
    await evaluate("$('video-auto-advance').click();");
    assert.equal(await evaluate("return state.settings.app.mediaAutoAdvance;"), true, 'Disabled autoplay-next keeps the saved preference');
    await evaluate("window.CVVideo.element.pause(); $('video-prev').click();");
    await ready();
    assert.equal(await evaluate("return state.images[state.current].file.name;"), 'a.wav');
    console.log('PASS audio autoplay-next persists, respects its switch and disables after the last folder track');
    assert.ok(await evaluate('return window.CVVideo.element.paused && window.CVVideo.element.currentTime<.12 && Number($("video-seek").value)<.12;'),
      'Returning while paused to completed audio after auto-advance stays paused at zero');
    const tabCount = await evaluate('return window.CVWorkspace.model.tabs.length;');
    await evaluate("state.settings.app.mediaSiblingsNewTab = true; window.CVVideo.sync(); $('video-next').click();");
    await waitFor(() => evaluate(`return window.CVWorkspace.model.tabs.length === ${tabCount + 1};`), 'audio sibling in new tab');
    await ready();
    assert.notEqual(await evaluate('return window.CVWorkspace.model.activeId;'), browsingId);
    assert.equal(await evaluate('return window.CVWorkspace.model.active.image.file.name;'), 'b.wav');
    await evaluate(`state.settings.app.mediaSiblingsNewTab = false; await window.CVWorkspace.activate(${JSON.stringify(originalId)});
      window.CVWorkspace.closeTabs(window.CVWorkspace.model.tabs.filter(tab => tab.image.file.path?.includes('navigation')).map(tab => tab.id));`);
    await ready();
    console.log('PASS local audio siblings stay in the chosen tab or open an explicit duplicate tab');
    // The side arrows are the same surface the image viewer uses; on audio they
    // must be reachable, styled for the dark player and labelled as files.
    assert.equal(await evaluate(`const nav=$('nav-container'), style=getComputedStyle(nav);
      return !nav.hidden && !nav.classList.contains('nav-useless') && style.display !== 'none' &&
        $('btn-prev').getAttribute('aria-label') === 'Archivo anterior' &&
        $('btn-next').getAttribute('aria-label') === 'Archivo siguiente' &&
        $('btn-prev').dataset.tooltip === 'Archivo anterior';`), true,
    'audio keeps the shared side arrows visible and labelled for files');
    assert.equal(await evaluate('return document.body.classList.contains("audio-active") && !$("audio-stage").hidden && !$("video-controls").hidden;'), true);
    assert.equal(await evaluate('return window.CVVideo.element.videoWidth;'), 0);
    await evaluate('state.settings.app.hudAutoHideDelay=150; window.CVVideo.element.pause(); window.CVVideo.reveal();');
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
    await delay(450);
    assert.equal(await evaluate("return !document.body.classList.contains('video-idle') && !$('video-controls').inert && getComputedStyle($('video-controls')).opacity === '1';"), true,
      'Windowed audio keeps its transport controls visible after inactivity');
    assert.equal(await evaluate("const c=document.querySelector('.audio-caption'); return !c.inert && getComputedStyle(c).opacity === '1';"), true,
      'Windowed audio keeps the track caption visible after inactivity');
    const visualExtent = () => evaluate(`const c=$('audio-canvas'),x=c.getContext('2d'),d=x.getImageData(0,0,c.width,c.height).data;
      let top=-1,bottom=-1;
      for(let y=0;y<c.height;y++){for(let px=0;px<c.width;px+=4){const i=(y*c.width+px)*4;if((d[i]+d[i+1]+d[i+2])/3>12){if(top<0)top=y;bottom=y;break;}}}
      return {top,bottom,height:c.height};`);
    await evaluate(`$('audio-visualizer').value='spectrum'; $('audio-visualizer').dispatchEvent(new Event('change'));
      if(window.CVVideo.element.paused) await window.CVVideo.toggle();`);
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime>.1;'), 'playback for fullscreen layout');
    await delay(300);
    await evaluate("$('video-fullscreen').click();");
    await waitFor(() => win.isFullScreen(), 'audio fullscreen enabled');
    await waitFor(() => evaluate('return state.isGhost;'), 'audio fullscreen viewport');
    const center = await evaluate('return {x:Math.floor(innerWidth/2),y:Math.floor(innerHeight/2)};');
    win.webContents.sendInputEvent({ type: 'mouseMove', ...center });
    await waitFor(() => evaluate("return document.body.classList.contains('video-idle') && $('video-controls').inert && getComputedStyle($('video-controls')).opacity === '0';"), 'fullscreen audio controls idle');
    await waitFor(() => evaluate("const c=document.querySelector('.audio-caption'); return c.inert && Number(getComputedStyle(c).opacity) === 0;"), 'fullscreen audio caption fades with the HUD');
    // The band eases to its idle extent over 160 ms alongside the caption fade.
    await waitFor(async () => { const extent = await visualExtent(); return extent.bottom > extent.height * .82; }, 'fullscreen idle expands visualization band');
    const idleExtent = await visualExtent();
    assert.ok(idleExtent.bottom > idleExtent.height * .82,
      'Fullscreen idle expands visualizations toward the lower edge: ' + JSON.stringify(idleExtent));
    await evaluate('state.settings.app.hudAutoHideDelay=2200; window.CVVideo.reveal();');
    await waitFor(async () => { const extent = await visualExtent(); return extent.bottom < idleExtent.bottom - idleExtent.height * .1; }, 'revealed HUD restores the caption-safe band');
    const revealedExtent = await visualExtent();
    assert.ok(revealedExtent.bottom < idleExtent.bottom - idleExtent.height * .1,
      'Revealed fullscreen HUD restores the caption-safe band: ' + JSON.stringify({ idleExtent, revealedExtent }));
    await evaluate("$('video-fullscreen').click();");
    await waitFor(() => !win.isFullScreen(), 'audio fullscreen disabled');
    await waitFor(() => evaluate('return !state.isGhost;'), 'windowed audio restored');
    assert.equal(await evaluate("return document.querySelector('.audio-caption').inert === false;"), true, 'Leaving idle restores the caption');
    await evaluate('window.CVVideo.element.pause(); state.settings.app.hudAutoHideDelay=2000; window.CVVideo.reveal();');
    console.log('PASS audio controls stay visible in window and idle only in fullscreen');
    const thumb = await evaluate('return await window.electronAPI.getThumbnail(' + JSON.stringify(wav) + ');');
    assert.ok(thumb.endsWith('audio-thumbnail.svg'));
    assert.equal(await evaluate('return await window.electronAPI.getThumbnail(' + JSON.stringify(wav) + ', { coverArt: true });'), null,
      'Audio without embedded artwork reports no cover');
    await evaluate('openPropertiesForCurrent();');
    await waitFor(() => evaluate(`const stage=$('props-preview-stage'), image=$('props-preview'), sr=stage.getBoundingClientRect(), ir=image.getBoundingClientRect();
      return $('modal-properties').dataset.previewKind==='audio' && image.complete && image.naturalWidth>0 &&
        image.src.endsWith('/assets/audio-thumbnail.svg') && $('props-readout').hidden && getComputedStyle(stage).backgroundImage==='none' &&
        getComputedStyle(stage).backgroundColor===getComputedStyle(image).backgroundColor && ir.width>=sr.width-4 && ir.height>=sr.height-4;`),
    'audio without cover uses its full-area icon on a solid background');
    await evaluate("closeModal('modal-properties');");
    const range = await evaluate('const r=await fetch(mediaUrl(' + JSON.stringify(wav) + '), {headers:{Range:"bytes=0-43"}});return {status:r.status,mime:r.headers.get("content-type"),size:(await r.arrayBuffer()).byteLength};');
    assert.deepEqual(range, { status: 206, mime: 'audio/wav', size: 44 });
    // Test uses an offscreen/hidden app profile; visibility is controlled here
    // to exercise both scheduler states without showing a window on the desktop.
    await evaluate('window.__audioHidden=false; Object.defineProperty(document,"hidden",{configurable:true,get:()=>window.__audioHidden});');
    await evaluate(`
      const read = AnalyserNode.prototype.getByteFrequencyData;
      const readFloat = AnalyserNode.prototype.getFloatFrequencyData;
      const readWaveform = AnalyserNode.prototype.getByteTimeDomainData;
      const readFloatWaveform = AnalyserNode.prototype.getFloatTimeDomainData;
      // __visualizerInput feeds the visualizer a known signal ('silence' or
      // 'loud') so reactivity is measured against a controlled input instead
      // of whatever the track happens to play at that instant.
      window.__audioPeak=0; window.__analysisReads=0;
      AnalyserNode.prototype.getByteFrequencyData=function(bytes){
        const mode=window.__visualizerInput;
        if(mode==='silence') bytes.fill(0);
        else if(mode==='loud') for(let i=0;i<bytes.length;i++) bytes[i]=Math.max(0,220-i*3);
        else read.call(this,bytes);
        window.__analysisReads++; window.__audioPeak=Math.max(...bytes);
      };
      AnalyserNode.prototype.getByteTimeDomainData=function(bytes){
        const mode=window.__visualizerInput;
        if(mode==='silence') bytes.fill(128);
        else if(mode==='loud'){
          // Two full cycles across the buffer: a real periodic signal, so the
          // window averages the oscilloscope plots carry amplitude instead of
          // cancelling every alternating sample to zero.
          for(let i=0;i<bytes.length;i++) bytes[i]=Math.round(128+Math.sin(i/bytes.length*Math.PI*4)*80);
        }
        else readWaveform.call(this,bytes);
      };
      AnalyserNode.prototype.getFloatTimeDomainData=function(values){
        const mode=window.__visualizerInput;
        if(mode==='silence') values.fill(0);
        else if(mode==='loud'){
          const stereo=window.CVAudioEngine.getStereoAnalysers?.();
          const amplitude=stereo && this===stereo.right ? .5 : 1;
          for(let i=0;i<values.length;i++) values[i]=Math.sin(i/values.length*Math.PI*4)*amplitude;
        }
        else readFloatWaveform.call(this,values);
      };
      AnalyserNode.prototype.getFloatFrequencyData=function(values){
        const mode=window.__visualizerInput;
        if(mode==='silence') values.fill(-Infinity);
        else if(mode==='loud') for(let i=0;i<values.length;i++) values[i]=-10-i*.5;
        else readFloat.call(this,values);
      };
      const raf=window.requestAnimationFrame;
      window.__paintTimes=[];
      window.requestAnimationFrame=callback=>raf(now=>{
        const reads=window.__analysisReads, start=performance.now(); callback(now);
        if(window.__analysisReads>reads) window.__paintTimes.push(performance.now()-start);
      });
      const signature=document.createElement('canvas'); signature.width=64; signature.height=36;
      const signatureContext=signature.getContext('2d',{willReadFrequently:true});
      window.__visualSignature=()=>{
        signatureContext.drawImage($('audio-canvas'),0,0,64,36);
        return Array.from(signatureContext.getImageData(0,0,64,36).data);
      };
      // drawImage downscaling samples the source instead of averaging it, so
      // a thin bright line can vanish or dominate depending on its alignment.
      // Energy is measured from a true area-averaged 64x36 grid instead.
      const buckets=(canvas)=>{
        if(window.__energyBuckets?.width===canvas.width && window.__energyBuckets?.height===canvas.height) return window.__energyBuckets;
        const columns=new Uint8Array(canvas.width), rows=new Uint8Array(canvas.height);
        for(let x=0;x<canvas.width;x++) columns[x]=Math.min(63,Math.floor(x*64/canvas.width));
        for(let y=0;y<canvas.height;y++) rows[y]=Math.min(35,Math.floor(y*36/canvas.height));
        const counts=new Uint32Array(64*36);
        for(let y=0;y<canvas.height;y++) for(let x=0;x<canvas.width;x++) counts[rows[y]*64+columns[x]]++;
        return window.__energyBuckets={width:canvas.width,height:canvas.height,columns,rows,counts};
      };
      window.__visualEnergy=async()=>{
        const canvas=$('audio-canvas'), map=buckets(canvas);
        const sourceContext=canvas.getContext('2d',{willReadFrequently:true});
        const samples=[];
        for(let i=0;i<3;i++){
          await new Promise(resolve=>setTimeout(resolve,70));
          const source=sourceContext.getImageData(0,0,canvas.width,canvas.height).data;
          const sums=new Float64Array(64*36);
          let p=0;
          for(let y=0;y<canvas.height;y++){
            const rowBase=map.rows[y]*64;
            for(let x=0;x<canvas.width;x++,p+=4) sums[rowBase+map.columns[x]]+=(source[p]+source[p+1]+source[p+2])/3;
          }
          let sum=0,squares=0,lit=0;
          for(let b=0;b<sums.length;b++){
            const value=sums[b]/map.counts[b];
            // Thin strokes average down inside one cell, so the lit cutoff sits
            // at 25: well above the 4-7 backdrop and still reached by line art.
            sum+=value; squares+=value*value; if(value>25) lit++;
          }
          const count=sums.length,mean=sum/count;
          samples.push({mean,lit:lit/count,variance:squares/count-mean*mean});
        }
        return {
          mean:samples.reduce((total,item)=>total+item.mean,0)/samples.length,
          lit:samples.reduce((total,item)=>total+item.lit,0)/samples.length,
          variance:samples.reduce((total,item)=>total+item.variance,0)/samples.length
        };
      };
      window.__visualLayout=()=>{
        const canvas=$('audio-canvas'),stage=$('audio-stage').getBoundingClientRect();
        const caption=document.querySelector('.audio-caption').getBoundingClientRect();
        const startY=Math.min(canvas.height-1,Math.ceil((caption.top-stage.top)*canvas.height/stage.height+2));
        const context=canvas.getContext('2d');
        const data=context.getImageData(0,0,canvas.width,canvas.height).data;
        let top=-1,maxBelow=0,litBelow=0;
        for(let y=0;y<canvas.height;y++) for(let x=0;x<canvas.width;x++){
          const p=(y*canvas.width+x)*4,value=(data[p]+data[p+1]+data[p+2])/3;
          if(value>12 && top<0) top=y;
          if(y>=startY){maxBelow=Math.max(maxBelow,value);if(value>12)litBelow++;}
        }
        return {top,startY,height:canvas.height,maxBelow,litBelow};
      };
    `);
    await evaluate('await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime > .15 && window.CVVideo.element.webkitAudioDecodedByteCount > 0;'), 'WAV audio decoded');
    await evaluate('window.CVVideo.element.currentTime=.5;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'visualizer playback rewind');
    const stereo = await evaluate(`const s=window.CVAudioEngine.getStereoAnalysers(), mono=window.CVAudioEngine.getAnalyser();
      return {present:!!s,distinct:!!s && s.left!==s.right && s.left!==mono && s.right!==mono,
        fft:s && s.left.fftSize===2048 && s.right.fftSize===2048};`);
    assert.deepEqual(stereo,{present:true,distinct:true,fft:true}, 'Shared graph exposes stereo analyser taps');
    const renderStats = {}, reactivity = {};
    for (const mode of ['spectrum', 'spectrogram', 'waveform', 'envelope', 'meter', 'radial', 'particles', 'aurora', 'tunnel', 'terrain', 'helix', 'spiral', 'grid', 'prism']) {
      await evaluate(`const e=window.CVVideo.element;
        if(e.ended || e.currentTime>8){ e.currentTime=.5;
          await new Promise(resolve=>{ if(!e.seeking) return resolve(); e.addEventListener('seeked',resolve,{once:true}); });
          if(e.paused) await window.CVVideo.toggle(); }
        $('audio-visualizer').value='${mode}'; $('audio-visualizer').dispatchEvent(new Event('change'));`);
      await evaluate('window.__paintTimes=[];');
      await delay(180);
      const first = await evaluate("return $('audio-canvas').toDataURL();");
      await delay(150);
      const second = await evaluate("return $('audio-canvas').toDataURL();");
      // Some compositions can look identical across two nearby frames; retry
      // with a wider gap before calling it static.
      let changed = first !== second;
      for (let attempt = 0; !changed && attempt < 3; attempt++) {
        await delay(220);
        changed = await evaluate(`return $('audio-canvas').toDataURL()!==${JSON.stringify(first)};`);
      }
      assert.ok(changed, mode + ' reacts/animates during actual audio playback');
      fs.writeFileSync(path.join(dataDir, mode + '.png'), (await win.webContents.capturePage()).toPNG());
      assert.equal(await evaluate("return $('audio-canvas').width<=1440 && $('audio-canvas').height<=810;"), true);
      renderStats[mode] = await evaluate('return window.__paintTimes.reduce((a,b)=>a+b,0)/Math.max(1,window.__paintTimes.length);');
      if (['spectrum', 'spectrogram', 'terrain', 'grid', 'prism', 'aurora', 'meter', 'spiral', 'envelope'].includes(mode)) {
        const layout = await evaluate('return window.__visualLayout();');
        console.log(`VISUAL_LAYOUT ${mode} ${JSON.stringify(layout)}`);
        if (mode === 'grid') {
          // This moderate tone mix should leave room for stronger accents.
          // Matrix used to lift this fixture almost to the top on every beat.
          assert.ok(layout.top > layout.height * .18 && layout.top < layout.height * .65,
            'Matrix leaves headroom while retaining visible columns: ' + JSON.stringify(layout));
        } else if (mode === 'spectrogram') {
          // High bands are silent in this fixture, so the lit rows start lower
          // than the spectrum bars but still stay above the caption.
          assert.ok(layout.top >= 0 && layout.top < layout.startY,
            'Spectrogram draws inside the caption-safe area: ' + JSON.stringify(layout));
        } else if (mode === 'prism' || mode === 'aurora') {
          // Both shapes keep their lower edge inside the measured band; the top
          // bound is not asserted because they sit deeper in the stage.
          if (layout.top >= 0) assert.ok(layout.top < layout.startY,
            mode + ' draws inside the caption-safe area: ' + JSON.stringify(layout));
        } else if (mode === 'meter') {
          assert.ok(layout.top >= 0 && layout.top > layout.height * .075 && layout.top < layout.startY,
            'Levels draws inside the caption-safe area: ' + JSON.stringify(layout));
        } else if (mode === 'envelope') {
          // Waveform amplitude depends on the current mix, so its top moves
          // inside the centred band; the bound below the caption still holds.
          if (layout.top >= 0) assert.ok(layout.top < layout.startY,
            'Waveform draws inside the caption-safe area: ' + JSON.stringify(layout));
        } else {
          const topLimit = mode === 'spectrum' ? .18 : .17;
          // 2 px of slack: the runner's smaller work area changes the canvas
          // geometry, and the tallest bar can land a fraction of a pixel over
          // the relative limit without meaning anything.
          assert.ok(layout.top >= 0 && layout.top < layout.height * topLimit + 2,
            mode + ' uses the upper part of the caption-safe area: ' + JSON.stringify(layout));
        }
        assert.equal(layout.litBelow, 0, mode + ' does not paint over the track caption: ' + JSON.stringify(layout));
      }
      // Measure a settled response to a known input. The fixture is short, so
      // rewind and resume before each sample or the canvas stops repainting.
      const measure = async (input, settle) => {
        await evaluate(`const e=window.CVVideo.element;
          if(e.ended || e.currentTime>6){ e.currentTime=.5;
            await new Promise(r=>{ if(!e.seeking) return r(); e.addEventListener('seeked',r,{once:true}); }); }
          if(e.paused) await window.CVVideo.toggle();
          window.__visualizerInput=${JSON.stringify(input)};`);
        if (settle) {
          await waitFor(async () => {
            const first = await evaluate('return window.__visualEnergy();');
            await delay(200);
            const second = await evaluate('return window.__visualEnergy();');
            return Math.abs(first.mean - second.mean) < 0.05 && Math.abs(first.variance - second.variance) < 1;
          }, mode + ' visualizer settles with ' + input + ' input');
        } else {
          await delay(1200);
        }
        return evaluate('return window.__visualEnergy();');
      };
      const silent = await measure('silence', true);
      const audible = await measure('loud', false);
      await evaluate('window.__visualizerInput=null;');
      await delay(250);
      reactivity[mode] = { audible, silent };
      console.log(`AUDIO_REACTIVITY ${mode} ${JSON.stringify(reactivity[mode])}`);
      assert.ok(audible.mean > silent.mean * 1.05 && audible.lit > silent.lit * 1.12 && audible.variance > silent.variance * 1.2,
        mode + ' changes materially when the analyser is silenced: ' + JSON.stringify({ audible, silent }));
      if (['spectrum', 'spectrogram', 'prism', 'tunnel', 'terrain', 'grid', 'aurora', 'helix', 'spiral', 'meter', 'envelope'].includes(mode)) {
        const label = { spectrum: 'Spectrum', spectrogram: 'Spectrogram', prism: 'Prism', tunnel: 'Tunnel', terrain: 'Terrain', grid: 'Matrix', aurora: 'Aurora', helix: 'Helix', spiral: 'Spiral', meter: 'Levels', envelope: 'Waveform' }[mode];
        for (const theme of ['cyberviewer', 'gray', 'light']) {
          await evaluate(`applyAppearanceTheme('${theme}','#00d4ff');`);
          await delay(100);
          fs.writeFileSync(path.join(dataDir, `${mode}-${theme}.png`), (await win.webContents.capturePage()).toPNG());
        }
        await evaluate("applyAppearanceTheme('cyberviewer','#00d4ff');");
        console.log(`PASS ${label} reacts to audio and renders in all appearance themes`);
      }
    }
    console.log('Mean drawing time (ms, software-rendered test): ' + JSON.stringify(renderStats));
    // Spectrogram must keep the 30 fps cadence in the gray and light themes.
    await evaluate(`const e=window.CVVideo.element;
      if(e.ended || e.currentTime>6){ e.pause(); e.currentTime=.5;
        await new Promise(r=>{ if(!e.seeking) return r(); e.addEventListener('seeked',r,{once:true}); }); }
      if(e.paused) await window.CVVideo.toggle();`);
    for (const theme of ['gray', 'light']) {
      await evaluate(`applyAppearanceTheme('${theme}','#00d4ff'); window.__paintTimes=[]; $('audio-visualizer').value='spectrogram'; $('audio-visualizer').dispatchEvent(new Event('change'));`);
      await delay(350);
      const base = await evaluate('return {reads:window.__analysisReads,time:performance.now()};');
      await delay(1200);
      const themeFps = await evaluate(`return (window.__analysisReads-${base.reads})*1000/(performance.now()-${base.time});`);
      const paintMs = await evaluate('return window.__paintTimes.length ? window.__paintTimes.reduce((a,b)=>a+b,0)/window.__paintTimes.length : 0;');
      assert.ok(themeFps > 10 && themeFps <= 32, 'Spectrogram keeps the 30 fps cap in the ' + theme + ' theme: ' + themeFps);
      assert.ok(paintMs < 33, 'Spectrogram paint stays inside the 30 fps frame budget in the ' + theme + ' theme: ' + paintMs);
      fs.writeFileSync(path.join(dataDir, `spectrogram-${theme}-30fps.png`), (await win.webContents.capturePage()).toPNG());
      console.log(`SPECTROGRAM_PERF ${theme} fps=${themeFps.toFixed(1)} paintMs=${paintMs.toFixed(2)}`);
    }
    await evaluate("applyAppearanceTheme('cyberviewer','#00d4ff');");
    await evaluate(`const e=window.CVVideo.element;
      e.pause(); e.currentTime=.4;
      await new Promise(resolve=>{ if(!e.seeking) return resolve(); e.addEventListener('seeked',resolve,{once:true}); });
      await window.CVVideo.toggle();`);
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime>.5;'), 'equalizer playback');
    assert.equal(await evaluate("return $('audio-equalizer-toggle').disabled;"), false, 'Local audio exposes the equalizer');
    await evaluate("$('audio-equalizer-toggle').click();");
    const equalizerPanel = await evaluate(`const panel=$('audio-equalizer-panel'),rect=panel.getBoundingClientRect();
      return {hidden:panel.hidden,bands:panel.querySelectorAll('.audio-equalizer-band-input').length,
        expanded:$('audio-equalizer-toggle').getAttribute('aria-expanded'),glass:getComputedStyle(panel).backdropFilter,
        bounds:{left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom},width:innerWidth,height:innerHeight};`);
    assert.equal(equalizerPanel.hidden, false);
    assert.equal(equalizerPanel.expanded, 'true');
    assert.equal(equalizerPanel.bands, 10);
    assert.notEqual(equalizerPanel.glass, 'none');
    assert.ok(equalizerPanel.bounds.left>=0 && equalizerPanel.bounds.top>=0 && equalizerPanel.bounds.right<=equalizerPanel.width && equalizerPanel.bounds.bottom<=equalizerPanel.height,
      'Equalizer stays inside the viewport: ' + JSON.stringify(equalizerPanel.bounds));
    await waitFor(() => evaluate("return [...document.querySelectorAll('#audio-equalizer-spectrum rect, #audio-equalizer-spectrum-pre rect')].some(r=>Number(r.getAttribute('height'))>4);"), 'equalizer spectra react');
    const eqAnalysers = await evaluate(`const pre=window.CVAudioEngine.getPreAnalyser?.(),post=window.CVAudioEngine.getAnalyser();return {present:!!pre,distinct:!!pre&&pre!==post};`);
    assert.deepEqual(eqAnalysers,{present:true,distinct:true},'Equalizer exposes a pre-EQ analyser beside the post-EQ analyser');
    const spectrum = await evaluate(`const group=document.querySelector('#audio-equalizer-spectrum'),pre=document.querySelector('#audio-equalizer-spectrum-pre');
      const rects=[...group.querySelectorAll('rect')],preRects=[...pre.querySelectorAll('rect')];
      const svg=group.ownerSVGElement,area=svg.querySelector('#audio-equalizer-area');
      return {count:rects.length,preCount:preRects.length,preBehind:group.previousElementSibling===pre,behind:area.previousElementSibling===group,
        heights:rects.map(r=>Number(r.getAttribute('height'))),preHeights:preRects.map(r=>Number(r.getAttribute('height'))),
        xs:rects.map(r=>Number(r.getAttribute('x'))),preXs:preRects.map(r=>Number(r.getAttribute('x')))};`);
    assert.equal(spectrum.count, 10, 'Equalizer draws one spectrum bar per band');
    assert.equal(spectrum.preCount, 10, 'Equalizer draws one pre-EQ spectrum bar per band');
    assert.ok(spectrum.preBehind, 'Pre-EQ spectrum sits behind the post-EQ spectrum');
    assert.ok(spectrum.behind, 'Live spectra sit behind the equalizer curve');
    assert.ok(spectrum.heights.some(height => height > 4), 'Post-EQ spectrum follows the playing audio: ' + JSON.stringify(spectrum.heights));
    assert.ok(spectrum.preHeights.some(height => height > 4), 'Pre-EQ spectrum follows the playing audio: ' + JSON.stringify(spectrum.preHeights));
    assert.deepEqual(spectrum.xs, Array.from({length:10},(_,i)=>50+i*100-32));
    assert.deepEqual(spectrum.preXs, Array.from({length:10},(_,i)=>50+i*100-42));
    const layers = await evaluate(`const group=document.querySelector('.audio-equalizer-spectrum-layers');
      return {role:group?.getAttribute('role'),label:group?.getAttribute('aria-label'),
        buttons:[...group.querySelectorAll('[data-spectrum-layer]')].map(button=>({layer:button.dataset.spectrumLayer,
          pressed:button.getAttribute('aria-pressed'),text:button.textContent.trim(),swatch:!!button.querySelector('.audio-equalizer-layer-swatch')}))};`);
    assert.equal(layers.role, 'group');
    assert.equal(layers.label, 'Capas del espectro');
    assert.deepEqual(layers.buttons.map(button => button.layer), ['pre', 'post']);
    assert.deepEqual(layers.buttons.map(button => button.pressed), ['true', 'true']);
    assert.deepEqual(layers.buttons.map(button => button.text), ['Pre-EQ', 'Post-EQ']);
    assert.ok(layers.buttons.every(button => button.swatch), 'Each spectrum layer legend shows its swatch');
    const layerState = () => evaluate(`const group=document.querySelector('#audio-equalizer-spectrum'),pre=document.querySelector('#audio-equalizer-spectrum-pre');
      const heights=host=>[...host.querySelectorAll('rect')].map(r=>Number(r.getAttribute('height')));
      const button=layer=>document.querySelector('[data-spectrum-layer="'+layer+'"]');
      return {postDisplay:getComputedStyle(group).display,preDisplay:getComputedStyle(pre).display,
        postPressed:button('post').getAttribute('aria-pressed'),prePressed:button('pre').getAttribute('aria-pressed'),
        postHeights:heights(group),preHeights:heights(pre)};`);
    await evaluate("document.querySelector('[data-spectrum-layer=\"post\"]').click();");
    await waitFor(async () => {
      const state = await layerState();
      return state.postPressed === 'false' && state.postDisplay === 'none' && state.postHeights.every(height => height === 0) &&
        state.prePressed === 'true' && state.preDisplay !== 'none' && state.preHeights.some(height => height > 4);
    }, 'post-EQ layer hides while pre-EQ keeps updating');
    await evaluate("document.querySelector('[data-spectrum-layer=\"post\"]').click();");
    await waitFor(async () => {
      const state = await layerState();
      return state.postPressed === 'true' && state.postDisplay !== 'none' && state.postHeights.some(height => height > 4);
    }, 'post-EQ layer restores');
    await evaluate("document.querySelector('[data-spectrum-layer=\"pre\"]').click();");
    await waitFor(async () => {
      const state = await layerState();
      return state.prePressed === 'false' && state.preDisplay === 'none' && state.preHeights.every(height => height === 0) &&
        state.postPressed === 'true' && state.postDisplay !== 'none' && state.postHeights.some(height => height > 4);
    }, 'pre-EQ layer hides while post-EQ keeps updating');
    await evaluate("document.querySelector('[data-spectrum-layer=\"pre\"]').click();");
    await waitFor(async () => {
      const state = await layerState();
      return state.prePressed === 'true' && state.preDisplay !== 'none' && state.preHeights.some(height => height > 4);
    }, 'pre-EQ layer restores');
    await evaluate('window.CVVideo.element.pause();');
    await waitFor(() => evaluate("return [...document.querySelectorAll('#audio-equalizer-spectrum rect, #audio-equalizer-spectrum-pre rect')].every(r=>Number(r.getAttribute('height'))===0);"), 'equalizer spectra clear on pause');
    await evaluate('await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime>.1;'), 'equalizer playback resumes');
    assert.equal(await evaluate('return window.__sourceCount;'), 1, 'Audio and visuals still share one media source');
    await evaluate(`window.__eqRms=async()=>{
      const analyser=window.CVAudioEngine.getAnalyser(),bytes=new Uint8Array(analyser.fftSize);
      let sum=0,count=0;
      for(let sample=0;sample<8;sample++){
        analyser.getByteTimeDomainData(bytes);
        for(const value of bytes){const centered=(value-128)/128;sum+=centered*centered;count++;}
        await new Promise(resolve=>setTimeout(resolve,35));
      }
      return Math.sqrt(sum/count);
    };`);
    const bypassRms = await evaluate('return window.__eqRms();');
    await evaluate("$('audio-equalizer-preamp').value='6'; $('audio-equalizer-preamp').dispatchEvent(new Event('input')); $('audio-equalizer-power').click();");
    await waitFor(() => evaluate("return window.CVAudioEngine.inspect().state==='running' && Math.abs(window.CVAudioEngine.inspect().preamp-Math.pow(10,6/20))<.02;"), 'equalizer preamp applied');
    const boostedRms = await evaluate('return window.__eqRms();');
    assert.ok(boostedRms>bypassRms*1.15, 'The real post-EQ signal is louder with preamp: ' + JSON.stringify({bypassRms,boostedRms}));
    await evaluate("$('audio-equalizer-preamp').value='0'; $('audio-equalizer-preamp').dispatchEvent(new Event('input')); $('audio-equalizer-preset').value='bass_boost'; $('audio-equalizer-preset').dispatchEvent(new Event('change'));");
    await evaluate("document.querySelectorAll('.audio-equalizer-band-input')[3].value='6'; document.querySelectorAll('.audio-equalizer-band-input')[3].dispatchEvent(new Event('input'));");
    await waitFor(() => evaluate('return Math.abs(window.CVAudioEngine.inspect().bands[3].gain-6)<.05;'), 'equalizer band applied');
    const dsp = await evaluate('return window.CVAudioEngine.inspect();');
    assert.equal(dsp.bands.length,10);
    assert.equal(dsp.bands[0].frequency,62);
    assert.equal(dsp.bands[9].frequency,13000);
    assert.ok(Math.abs(dsp.bands[3].gain-6)<.05);
    assert.ok(Math.abs(dsp.limiter.threshold+1.5)<.05);
    assert.ok(Math.abs(dsp.limiter.ratio-20)<.05);
    assert.equal(await evaluate('return window.CVAudioEngine.snapshot().preset;'),'custom');
    assert.equal(await evaluate('return window.__sourceCount;'),1,'EQ changes never create another media source');
    const savedPreset = await evaluate(`
      $('audio-equalizer-save-preset').click();
      $('audio-equalizer-preset-name').value='Mi mezcla';
      $('audio-equalizer-preset-confirm').click();
      return window.CVAudioEngine.snapshot().customPresets[0];
    `);
    assert.equal(savedPreset.name,'Mi mezcla');
    assert.equal(savedPreset.preamp,-2);
    assert.equal(savedPreset.gains[3],6);
    assert.equal(await evaluate('return window.CVAudioEngine.snapshot().preset;'),savedPreset.id);
    await evaluate(`
      $('audio-equalizer-rename-preset').click();
      $('audio-equalizer-preset-name').value='Mezcla focal';
      $('audio-equalizer-preset-confirm').click();
    `);
    assert.equal(await evaluate('return window.CVAudioEngine.getCustomPresets()[0].name;'),'Mezcla focal');
    assert.equal(await evaluate("return $('audio-equalizer-preset').selectedOptions[0].textContent;"),'Mezcla focal');
    assert.ok((await evaluate("return $('audio-equalizer-status').textContent;")).includes('Mezcla focal'));
    const duplicate = await evaluate(`
      $('audio-equalizer-save-preset').click();
      $('audio-equalizer-preset-name').value='mezcla focal';
      $('audio-equalizer-preset-confirm').click();
      return {hidden:$('audio-equalizer-preset-error').hidden,text:$('audio-equalizer-preset-error').textContent};
    `);
    assert.equal(duplicate.hidden,false);
    assert.equal(duplicate.text,'Ya existe un preajuste con este nombre.');
    await evaluate("$('audio-equalizer-preset-cancel').click();");
    await evaluate(`$('audio-equalizer-preset').value='flat'; $('audio-equalizer-preset').dispatchEvent(new Event('change'));
      $('audio-equalizer-preset').value=${JSON.stringify(savedPreset.id)}; $('audio-equalizer-preset').dispatchEvent(new Event('change'));`);
    assert.equal(await evaluate('return window.CVAudioEngine.snapshot().gains[3];'),6);
    const temporary = await evaluate(`
      $('audio-equalizer-save-preset').click();
      $('audio-equalizer-preset-name').value='Temporal';
      $('audio-equalizer-preset-confirm').click();
      const id=window.CVAudioEngine.snapshot().preset;
      $('audio-equalizer-delete-preset').click();
      return {id,label:$('audio-equalizer-preset-editor-label').textContent,inputHidden:$('audio-equalizer-preset-name').hidden};
    `);
    assert.ok(temporary.label.includes('Temporal'));
    assert.equal(temporary.inputHidden,true);
    await evaluate("$('audio-equalizer-preset-confirm').click();");
    assert.equal(await evaluate('return window.CVAudioEngine.getCustomPresets().length;'),1);
    assert.equal(await evaluate('return window.CVAudioEngine.getCustomPresets()[0].name;'),'Mezcla focal');
    await evaluate(`$('audio-equalizer-preset').value=${JSON.stringify(savedPreset.id)}; $('audio-equalizer-preset').dispatchEvent(new Event('change'));`);

    await evaluate("$('audio-equalizer-rename-preset').click();");
    const previousClipboard = await clipboard.readText();
    try {
      await clipboard.writeText('Contexto');
      const inputPoint = await evaluate(`const r=$('audio-equalizer-preset-name').getBoundingClientRect();
        const x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);
        return {point:{x,y},target:hit?.closest('input')?.id||hit?.id||hit?.className||hit?.tagName};`);
      const { target, point } = inputPoint;
      fs.writeFileSync(path.join(dataDir,'equalizer-before-context-menu.png'),(await win.webContents.capturePage()).toPNG());
      assert.equal(target, 'audio-equalizer-preset-name', 'Right-click hits the preset name field: ' + JSON.stringify(inputPoint));
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',button:'none',...point});
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'right',clickCount:1,...point});
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'right',clickCount:1,...point});
      await waitFor(() => evaluate("return $('custom-ctx-menu').classList.contains('open')"),'styled editable context menu');
      const editMenu = await evaluate(`return {labels:[...$('custom-ctx-menu').querySelectorAll('.menu-item .menu-label')].map(el=>el.textContent),
        icons:$('custom-ctx-menu').querySelectorAll('.menu-item .menu-ico').length,pasteDisabled:[...$('custom-ctx-menu').querySelectorAll('.menu-item')].find(el=>el.textContent.includes('Pegar')).disabled};`);
      assert.deepEqual(editMenu.labels,['Deshacer','Rehacer','Cortar','Copiar','Pegar','Seleccionar todo','Eliminar']);
      assert.equal(editMenu.icons,7);
      assert.equal(editMenu.pasteDisabled,false);
      await delay(180);
      fs.writeFileSync(path.join(dataDir,'equalizer-editable-context-menu.png'),(await win.webContents.capturePage()).toPNG());
      const beforePaste = await evaluate(`const input=$('audio-equalizer-preset-name');return {value:input.value,start:input.selectionStart,end:input.selectionEnd};`);
      await evaluate(`[...$('custom-ctx-menu').querySelectorAll('.menu-item')].find(el=>el.textContent.includes('Pegar')).click();`);
      assert.equal(await evaluate("return $('audio-equalizer-preset-name').value;"),
        beforePaste.value.slice(0,beforePaste.start)+'Contexto'+beforePaste.value.slice(beforePaste.end));
      const beforeDelete = await evaluate("return $('audio-equalizer-preset-name').value;");
      await evaluate(`const input=$('audio-equalizer-preset-name');input.focus();input.setSelectionRange(0,1);
        input.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:400,clientY:300}));`);
      await waitFor(() => evaluate("return $('custom-ctx-menu').classList.contains('open')"),'editable delete menu');
      await evaluate(`[...$('custom-ctx-menu').querySelectorAll('.menu-item')].find(el=>el.textContent.includes('Eliminar')).click();`);
      assert.equal(await evaluate("return $('audio-equalizer-preset-name').value;"),beforeDelete.slice(1));
    } finally {
      await clipboard.writeText(previousClipboard);
    }
    await evaluate("$('audio-equalizer-preset-cancel').click();");
    console.log('PASS custom EQ presets save, rename, duplicate validation, delete confirmation and styled text editing');
    for (const theme of ['cyberviewer','gray','light']) {
      await evaluate(`applyAppearanceTheme('${theme}','#00d4ff');`);
      await delay(250);
      const powerStyle = await evaluate(`const button=$('audio-equalizer-power'),sw=button.querySelector('.video-menu-switch');
        const knob=getComputedStyle(sw,'::before');return {checked:button.getAttribute('aria-checked'),background:getComputedStyle(sw).backgroundColor,
          offset:new DOMMatrixReadOnly(knob.transform).m41,preamp:$('audio-equalizer-preamp').value,
          progress:parseFloat($('audio-equalizer-preamp').style.getPropertyValue('--video-progress'))};`);
      assert.equal(powerStyle.checked,'true',theme+' keeps the power switch checked');
      assert.notEqual(powerStyle.background,'rgba(0, 0, 0, 0)',theme+' paints the active switch');
      assert.ok(powerStyle.offset>15,theme+' moves the active switch knob: '+powerStyle.offset);
      assert.equal(powerStyle.preamp,'-2');
      assert.ok(Math.abs(powerStyle.progress-41.6667)<.01);
      await evaluate("$('audio-equalizer-save-preset').click();");
      await delay(180);
      const editorState = await evaluate(`const editor=$('audio-equalizer-preset-editor'),rect=editor.getBoundingClientRect(),
          input=$('audio-equalizer-preset-name'),ir=input.getBoundingClientRect(),hit=document.elementFromPoint(ir.left+ir.width/2,ir.top+ir.height/2);
        return {hidden:editor.hidden,display:getComputedStyle(editor).display,height:rect.height,top:rect.top,
          inputHit:hit===input?'audio-equalizer-preset-name':hit?.id||hit?.className||hit?.tagName,
          value:input.value,disabled:$('audio-equalizer-save-preset').disabled};`);
      assert.equal(editorState.hidden,false,theme+' opens the preset editor: '+JSON.stringify(editorState));
      assert.ok(editorState.height>0,theme+' renders the preset editor: '+JSON.stringify(editorState));
      assert.equal(editorState.inputHit,'audio-equalizer-preset-name',theme+' exposes the preset name field: '+JSON.stringify(editorState));
      fs.writeFileSync(path.join(dataDir,`equalizer-preset-editor-${theme}.png`),(await win.webContents.capturePage()).toPNG());
      await evaluate("$('audio-equalizer-preset-cancel').click();");
      fs.writeFileSync(path.join(dataDir,`equalizer-${theme}.png`),(await win.webContents.capturePage()).toPNG());
    }
    await evaluate("applyAppearanceTheme('cyberviewer','#00d4ff');");
    await evaluate("$('video-more').click();");
    assert.equal(await evaluate("return $('audio-equalizer-panel').hidden;"),true,'More closes the equalizer');
    await evaluate("window.CVVideo.closeMenu(); $('audio-equalizer-toggle').click(); $('video-speed').click();");
    assert.equal(await evaluate("return $('audio-equalizer-panel').hidden && !$('video-speed-panel').hidden;"),true,'Speed closes the equalizer');
    await evaluate("window.CVVideo.closeMenu(); $('audio-equalizer-toggle').click(); $('audio-equalizer-panel').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));");
    assert.equal(await evaluate("return $('audio-equalizer-panel').hidden && document.activeElement===$('audio-equalizer-toggle');"),true,'Escape closes the equalizer and restores toolbar focus');
    assert.ok(await evaluate("return [...document.querySelectorAll('#audio-equalizer-spectrum rect, #audio-equalizer-spectrum-pre rect')].every(r=>Number(r.getAttribute('height'))===0);"), 'Closing the equalizer clears its spectra');
    // Visualization settings panel: a toolbar toggle, one schema-driven control
    // per style, live repaint while paused and settings persistence.
    assert.equal(await evaluate("return $('audio-visualizer-toggle').disabled;"), false, 'Local audio exposes visualization settings');
    await evaluate("$('audio-visualizer-toggle').click();");
    const visualPanel = await evaluate(`const panel=$('audio-visualizer-panel'),rect=panel.getBoundingClientRect();
      const trigger=select=>select.nextElementSibling;
      const box=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,centerY:r.top+r.height/2};};
      const profile=trigger($('audio-visualizer-panel-profile')),style=trigger($('audio-visualizer-panel-style'));
      const setting=trigger(document.querySelector('#audio-visualizer-style-settings .audio-visualizer-style-settings:not([hidden]) select[data-setting-style]'));
      const prev=$('audio-visualizer-prev'),next=$('audio-visualizer-next');
      return {hidden:panel.hidden,expanded:$('audio-visualizer-toggle').getAttribute('aria-expanded'),
        glass:getComputedStyle(panel).backdropFilter,styleOptions:$('audio-visualizer-panel-style').options.length,
        profileOptions:[...$('audio-visualizer-panel-profile').options].map(option=>option.value),
        profileCustomDisabled:$('audio-visualizer-panel-profile').options[3]?.disabled,
        prevLabel:prev.getAttribute('aria-label'),nextLabel:next.getAttribute('aria-label'),
        emptyHidden:$('audio-visualizer-empty').hidden,resetDisabled:$('audio-visualizer-reset').disabled,
        layout:{profile:box(profile),style:box(style),setting:box(setting),prev:box(prev),next:box(next)},
        bounds:{left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom},width:innerWidth,height:innerHeight};`);
    assert.equal(visualPanel.hidden, false);
    assert.equal(visualPanel.expanded, 'true');
    assert.notEqual(visualPanel.glass, 'none');
    assert.equal(visualPanel.styleOptions, 15);
    assert.deepEqual(visualPanel.profileOptions, ['balanced', 'sober', 'energetic', 'custom']);
    assert.equal(visualPanel.profileCustomDisabled, true, 'Custom is a derived state, not a preset');
    assert.equal(visualPanel.prevLabel, 'Visualización anterior');
    assert.equal(visualPanel.nextLabel, 'Visualización siguiente');
    assert.equal(visualPanel.emptyHidden, true);
    assert.equal(visualPanel.resetDisabled, false);
    const layout = visualPanel.layout;
    for (const name of ['profile', 'style', 'setting']) {
      assert.ok(Math.abs(layout[name].width - 200) < .6, name + ' selector fills its column: ' + JSON.stringify(layout[name]));
    }
    for (const name of ['profile', 'setting']) {
      assert.ok(Math.abs(layout[name].left - layout.style.left) < .6 && Math.abs(layout[name].right - layout.style.right) < .6,
        name + ' selector aligns with the style selector: ' + JSON.stringify(layout));
    }
    const gapLeft = layout.style.left - layout.prev.right;
    const gapRight = layout.next.left - layout.style.right;
    assert.ok(gapLeft >= 4 && gapLeft <= 8, 'left style chevron sits just outside the selector: ' + gapLeft);
    assert.ok(Math.abs(gapLeft - gapRight) < .6, 'style chevrons are equidistant from the selector: ' + JSON.stringify({ gapLeft, gapRight }));
    assert.ok(Math.abs(layout.prev.centerY - layout.style.centerY) < 1 && Math.abs(layout.next.centerY - layout.style.centerY) < 1,
      'style chevrons align vertically with the selector: ' + JSON.stringify(layout));
    assert.ok(visualPanel.bounds.left>=0 && visualPanel.bounds.top>=0 && visualPanel.bounds.right<=visualPanel.width && visualPanel.bounds.bottom<=visualPanel.height,
      'Visualization panel stays inside the viewport: ' + JSON.stringify(visualPanel.bounds));
    await evaluate("$('audio-equalizer-toggle').click();");
    assert.equal(await evaluate("return $('audio-visualizer-panel').hidden && !$('audio-equalizer-panel').hidden;"), true,
      'Opening the equalizer closes visualization settings');
    await evaluate("$('audio-visualizer-toggle').click();");
    assert.equal(await evaluate("return !$('audio-visualizer-panel').hidden && $('audio-equalizer-panel').hidden;"), true,
      'Opening visualization settings closes the equalizer');
    await evaluate("$('video-more').click();");
    assert.equal(await evaluate("return $('audio-visualizer-panel').hidden && !$('video-menu').hidden;"), true,
      'Opening the player menu closes visualization settings');
    await evaluate("window.CVVideo.closeMenu(); $('audio-visualizer-toggle').click();");
    const panelStyles = await evaluate(`return (() => {
      const styleSelect=$('audio-visualizer-panel-style'),out={};
      for(const option of [...styleSelect.options]){
        const value=option.value;
        styleSelect.value=value; styleSelect.dispatchEvent(new Event('change',{bubbles:true}));
        const groups=[...document.querySelectorAll('#audio-visualizer-style-settings .audio-visualizer-style-settings')];
        const shown=groups.filter(group=>!group.hidden);
        const field=shown[0]?.querySelector('select[data-setting-style]');
        out[value]={groups:groups.length,shown:shown.length,style:shown[0]?.dataset.style||'',
          fields:shown[0]?.querySelectorAll('select[data-setting-style]').length||0,
          fieldKey:field?.dataset.settingKey||'',fieldValue:field?.value||'',
          empty:!$('audio-visualizer-empty').hidden,reset:$('audio-visualizer-reset').disabled,main:$('audio-visualizer').value};
      }
      return out;
    })()`);
    for (const [style, info] of Object.entries(panelStyles)) {
      assert.equal(info.groups, 14, 'Every visualization contributes a settings group');
      assert.equal(info.main, style, 'Panel style selection synchronizes the main picker');
      if (style === 'off') {
        assert.equal(info.shown, 0);
        assert.equal(info.empty, true);
        assert.equal(info.reset, true);
      } else {
        assert.equal(info.shown, 1, style + ' shows exactly one settings group');
        assert.equal(info.style, style);
        assert.equal(info.fields, 1, style + ' exposes its control');
        assert.ok(info.fieldKey, style + ' control has a schema key');
        assert.ok(info.fieldValue, style + ' control has a value');
        assert.equal(info.empty, false);
        assert.equal(info.reset, false);
      }
    }
    // The styled select route updates the native control, settings and trigger.
    await evaluate(`const s=$('audio-visualizer-panel-style'); s.value='spiral'; s.dispatchEvent(new Event('change',{bubbles:true}));
      document.querySelector('select[data-setting-style="spiral"]').closest('.cfg-select-shell').querySelector('.cfg-select-trigger').click();`);
    await waitFor(() => evaluate("return !!document.querySelector('.cfg-select-menu');"), 'spiral settings select opens');
    assert.equal(await evaluate("return document.querySelectorAll('.cfg-select-menu .cfg-select-option').length;"), 4);
    await evaluate("document.querySelector('.cfg-select-menu .cfg-select-option').click();");
    await waitFor(() => evaluate("return state.settings.app.audioVisualizer.settings.spiral.style==='calm';"), 'spiral variant saved');
    const spiralControl = await evaluate(`const field=document.querySelector('select[data-setting-style="spiral"]');
      return {value:field.value,label:field.closest('.cfg-select-shell').querySelector('.cfg-select-value').textContent.trim(),
        expected:window.CVI18n.t('audio_spiral_calm')};`);
    assert.equal(spiralControl.value, 'calm');
    assert.equal(spiralControl.label, spiralControl.expected, 'Styled select trigger follows the chosen spiral variant');
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate(`applyAppearanceTheme('${theme}','#00d4ff');`);
      await delay(100);
      fs.writeFileSync(path.join(dataDir, `visualizer-panel-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate("applyAppearanceTheme('cyberviewer','#00d4ff');");
    // Paused repaint proves each variant produces a distinct composition.
    await evaluate("window.CVVideo.element.pause(); await new Promise(r=>setTimeout(r,1300));");
    const calmShot = await evaluate("return $('audio-canvas').toDataURL();");
    await evaluate(`const field=document.querySelector('select[data-setting-style="spiral"]');
      field.value='quad'; field.dispatchEvent(new Event('change',{bubbles:true}));`);
    assert.equal(await evaluate("return state.settings.app.audioVisualizer.settings.spiral.style;"), 'quad');
    const quadShot = await evaluate("return $('audio-canvas').toDataURL();");
    assert.notEqual(quadShot, calmShot, 'Spiral variants repaint distinct canvases while paused');
    // Reset restores only the active style defaults.
    await evaluate(`const styleSelect=$('audio-visualizer-panel-style'); styleSelect.value='spectrum'; styleSelect.dispatchEvent(new Event('change',{bubbles:true}));
      const field=document.querySelector('select[data-setting-style="spectrum"]');
      field.value='hide'; field.dispatchEvent(new Event('change',{bubbles:true}));`);
    assert.equal(await evaluate("return state.settings.app.audioVisualizer.settings.spectrum.peaks;"), 'hide');
    await evaluate("$('audio-visualizer-reset').click();");
    assert.deepEqual(await evaluate(`const field=document.querySelector('select[data-setting-style="spectrum"]');
      return {value:field.value,state:state.settings.app.audioVisualizer.settings.spectrum.peaks};`), { value: 'show', state: 'show' },
      'Reset restores the active style defaults');
    assert.equal(await evaluate("return state.settings.app.audioVisualizer.settings.spiral.style;"), 'quad',
      'Reset leaves inactive style adjustments untouched');
    // In-panel arrows step styles without opening either dropdown.
    await evaluate("$('audio-visualizer-next').click();");
    const nextStep = await evaluate(`const field=document.querySelector('select[data-setting-style="spectrogram"]');
      return {main:$('audio-visualizer').value,panel:$('audio-visualizer-panel-style').value,
        group:document.querySelector('#audio-visualizer-style-settings .audio-visualizer-style-settings:not([hidden])')?.dataset.style,
        fieldLabel:field.closest('.cfg-select-shell').querySelector('.cfg-select-value').textContent.trim(),
        expected:window.CVI18n.t('audio_visual_setting_spectrogram_speed')};`);
    assert.equal(nextStep.main, 'spectrogram', 'Next arrow updates the main picker');
    assert.equal(nextStep.panel, 'spectrogram', 'Next arrow updates the panel selector');
    assert.equal(nextStep.group, 'spectrogram', 'Next arrow shows the matching settings group');
    assert.ok(nextStep.fieldLabel.length > 0);
    await evaluate("$('audio-visualizer-prev').click();");
    assert.equal(await evaluate("return $('audio-visualizer').value==='spectrum' && $('audio-visualizer-panel-style').value==='spectrum';"), true,
      'Previous arrow returns to the previous style');
    // Built-in profiles combine an active style with every style's settings.
    assert.deepEqual(await evaluate(`return {profile:$('audio-visualizer-panel-profile').value,
      spiral:document.querySelector('select[data-setting-style="spiral"]').value};`), { profile: 'custom', spiral: 'quad' },
      'Edited inactive styles show the derived Custom profile');
    await evaluate(`const select=$('audio-visualizer-panel-profile'); select.value='sober';
      select.dispatchEvent(new Event('change',{bubbles:true}));`);
    const sober = await evaluate(`return {style:$('audio-visualizer').value,panelStyle:$('audio-visualizer-panel-style').value,
      profile:$('audio-visualizer-panel-profile').value,
      label:$('audio-visualizer-panel-profile').closest('.cfg-select-shell').querySelector('.cfg-select-value').textContent.trim(),
      expected:window.CVI18n.t('audio_visual_profile_sober'),
      gain:document.querySelector('select[data-setting-style="waveform"]').value,
      spiral:document.querySelector('select[data-setting-style="spiral"]').value};`);
    assert.equal(sober.style, 'waveform');
    assert.equal(sober.panelStyle, 'waveform');
    assert.equal(sober.profile, 'sober');
    assert.equal(sober.label, sober.expected);
    assert.equal(sober.gain, 'low');
    assert.equal(sober.spiral, 'calm');
    await evaluate(`const field=document.querySelector('select[data-setting-style="waveform"]');
      field.value='high'; field.dispatchEvent(new Event('change',{bubbles:true}));`);
    const custom = await evaluate(`return {profile:$('audio-visualizer-panel-profile').value,
      label:$('audio-visualizer-panel-profile').closest('.cfg-select-shell').querySelector('.cfg-select-value').textContent.trim(),
      expected:window.CVI18n.t('audio_visual_profile_custom')};`);
    assert.equal(custom.profile, 'custom', 'Editing a profile control leaves the preset');
    assert.equal(custom.label, custom.expected);
    await evaluate(`const select=$('audio-visualizer-panel-profile'); select.value='energetic';
      select.dispatchEvent(new Event('change',{bubbles:true}));`);
    const energetic = await evaluate(`return {style:$('audio-visualizer').value,profile:$('audio-visualizer-panel-profile').value,
      spread:document.querySelector('select[data-setting-style="prism"]').value,
      resolution:document.querySelector('select[data-setting-style="grid"]').value,
      saved:state.settings.app.audioVisualizer.style};`);
    assert.equal(energetic.style, 'prism');
    assert.equal(energetic.profile, 'energetic');
    assert.equal(energetic.spread, 'wide');
    assert.equal(energetic.resolution, 'fine');
    assert.equal(energetic.saved, 'prism');
    await waitFor(() => {
      try {
        const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.audioVisualizer;
        return saved?.style === 'prism' && saved.settings.prism.spread === 'wide' && saved.settings.grid.resolution === 'fine';
      } catch (_) { return false; }
    }, 'energetic profile saved for restore');
    const customSelection = await evaluate(`const select=$('audio-visualizer-panel-profile'); select.value='custom';
      select.dispatchEvent(new Event('change',{bubbles:true}));
      return {profile:select.value,style:$('audio-visualizer').value};`);
    assert.deepEqual(customSelection, { profile: 'energetic', style: 'prism' },
      'Selecting the derived custom row does not change the active profile');
    await evaluate(`const select=$('audio-visualizer-panel-profile'); select.value='balanced';
      select.dispatchEvent(new Event('change',{bubbles:true}));`);
    const balanced = await evaluate(`const field=document.querySelector('select[data-setting-style="spiral"]');
      return {style:$('audio-visualizer').value,profile:$('audio-visualizer-panel-profile').value,
        label:$('audio-visualizer-panel-profile').closest('.cfg-select-shell').querySelector('.cfg-select-value').textContent.trim(),
        expected:window.CVI18n.t('audio_visual_profile_balanced'),
        spiral:field.value,peaks:document.querySelector('select[data-setting-style="spectrum"]').value,
        stateSpiral:state.settings.app.audioVisualizer.settings.spiral.style};`);
    assert.equal(balanced.style, 'spectrum');
    assert.equal(balanced.profile, 'balanced');
    assert.equal(balanced.label, balanced.expected);
    assert.equal(balanced.spiral, 'trio', 'Balanced restores every style to its defaults');
    assert.equal(balanced.stateSpiral, 'trio');
    assert.equal(balanced.peaks, 'show');
    // Unavailable media disables the toggle and closes its panel.
    await evaluate("window.CVAudioVisuals.setAvailable(false);");
    assert.equal(await evaluate("return $('audio-visualizer-toggle').disabled && $('audio-visualizer-panel').hidden;"), true,
      'Unavailable audio closes and disables visualization settings');
    await evaluate("window.CVAudioVisuals.setAvailable(true);");
    assert.equal(await evaluate("return $('audio-visualizer-toggle').disabled;"), false);
    await evaluate("$('audio-visualizer-toggle').click(); $('audio-visualizer-panel').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));");
    assert.equal(await evaluate("return $('audio-visualizer-panel').hidden && document.activeElement===$('audio-visualizer-toggle');"), true,
      'Escape closes visualization settings and restores toolbar focus');
    // Keep non-default choices to verify they survive a real restart.
    await evaluate(`const styleSelect=$('audio-visualizer-panel-style');
      const setStyle=value=>{styleSelect.value=value;styleSelect.dispatchEvent(new Event('change',{bubbles:true}));};
      setStyle('spectrogram');
      const speed=document.querySelector('select[data-setting-style="spectrogram"]');
      speed.value='fast'; speed.dispatchEvent(new Event('change',{bubbles:true}));
      setStyle('spiral');
      const spiral=document.querySelector('select[data-setting-style="spiral"]');
      spiral.value='quad'; spiral.dispatchEvent(new Event('change',{bubbles:true}));
      setStyle('spectrum');`);
    await waitFor(() => {
      try {
        const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.audioVisualizer;
        return saved?.style === 'spectrum' && saved.settings.spiral.style === 'quad' && saved.settings.spectrogram.speed === 'fast';
      } catch (_) { return false; }
    }, 'visualization settings saved for restore');
    console.log('PASS visualization settings panel, per-style controls, spiral variants and persistence');
    await evaluate("$('audio-equalizer-preset').value='vocal'; $('audio-equalizer-preset').dispatchEvent(new Event('change')); $('audio-equalizer-preamp').value='-2'; $('audio-equalizer-preamp').dispatchEvent(new Event('input'));");
    await evaluate("document.querySelectorAll('.audio-equalizer-band-input')[0].value='3'; document.querySelectorAll('.audio-equalizer-band-input')[0].dispatchEvent(new Event('input'));");
    await waitFor(() => {
      try { return JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.audioEqualizer?.enabled===true; }
      catch (_) { return false; }
    }, 'enabled equalizer saved');
    // Keep the short fixture running so the suspended audio graph applies the
    // bypass and the parameter ramps can settle.
    await evaluate(`const e=window.CVVideo.element;
      if(e.ended || e.currentTime>9 || e.paused){ e.pause(); e.currentTime=.4;
        await new Promise(r=>{ if(!e.seeking) return r(); e.addEventListener('seeked',r,{once:true}); });
        if(e.paused) await window.CVVideo.toggle(); }`);
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime>.5;'), 'equalizer bypass playback');
    await evaluate("$('audio-equalizer-power').click();");
    await waitFor(() => {
      try {
        const saved=JSON.parse(fs.readFileSync(path.join(dataDir,'settings.json'),'utf8')).app.audioEqualizer;
        return saved?.enabled===false && saved.preset==='custom' && saved.preamp===-2 && saved.gains[0]===3 &&
          saved.customPresets?.length===1 && saved.customPresets[0].name==='Mezcla focal' && saved.customPresets[0].gains[3]===6;
      } catch (_) { return false; }
    }, 'custom equalizer saved for restore');
    await waitFor(() => evaluate("return Math.abs(window.CVAudioEngine.inspect().preamp-1)<.0001 && Math.abs(window.CVAudioEngine.inspect().limiter.ratio-1)<.0001 && window.CVAudioEngine.inspect().bands.every(band=>Math.abs(band.gain)<.0001);"), 'audio EQ neutral bypass');
    const bypassDsp=await evaluate('return window.CVAudioEngine.inspect();');
    assert.ok(Math.abs(bypassDsp.preamp-1)<.0001);
    assert.ok(bypassDsp.bands.every(band=>Math.abs(band.gain)<.0001));
    assert.ok(Math.abs(bypassDsp.limiter.ratio-1)<.0001);
    console.log('PASS ten-band EQ, real preamp gain, limiter, bypass, themes, panel behavior and persistence');
    await evaluate("document.querySelector('[data-spectrum-layer=\"post\"]').click();");
    await waitFor(() => {
      try {
        const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.audioEqualizer;
        return saved?.spectrumLayers?.pre === true && saved?.spectrumLayers?.post === false;
      } catch (_) { return false; }
    }, 'spectrum layer choice saved for restore');
    await evaluate(`const e=window.CVVideo.element;
      if(e.ended || e.currentTime>10){ e.currentTime=.5;
        await new Promise(resolve=>{ if(!e.seeking) return resolve(); e.addEventListener('seeked',resolve,{once:true}); });
        if(e.paused) await window.CVVideo.toggle(); }`);
    const counter = await evaluate('return {reads:window.__analysisReads,time:performance.now()};'); await delay(1000);
    const fps = await evaluate(`return (window.__analysisReads-${counter.reads})*1000/(performance.now()-${counter.time});`);
    assert.ok(fps > 10 && fps <= 32, 'Live analysis/drawing remains capped near 30 fps: ' + fps);
    assert.ok(await evaluate('return window.__audioPeak > 20;'), 'Analyser receives real audio, not CORS-muted silence');
    // Full-track waveform under the seek bar: decoded once from the file, not
    // the live analyser, so this check is independent of the styles above.
    // It runs after the fps probe because reading a wide canvas costs track
    // time, and the probe above is sensitive to how long the track keeps going.
    await waitFor(() => evaluate('return document.body.classList.contains("waveform-ready");'), 'track waveform ready');
    const wave = await evaluate(`const c=$('audio-track-waveform'), x=c.getContext('2d');
      const d=x.getImageData(0,0,c.width,c.height).data, heights=[];
      for(let px=0;px<c.width;px++){let top=-1,bottom=-1;
        for(let py=0;py<c.height;py++){const i=(py*c.width+px)*4;
          if(d[i+3]>10){if(top<0)top=py;bottom=py;}}
        heights.push(top<0?0:bottom-top+1);}
      return {width:c.width,height:c.height,lit:heights.filter(h=>h>0).length};`);
    assert.ok(wave.width > 100 && wave.height > 4, 'track waveform canvas has real pixel size');
    assert.ok(wave.lit > wave.width * .9, 'track waveform spans the whole seek bar: ' + wave.lit + '/' + wave.width);
    const waveBefore = await evaluate("return $('audio-track-waveform').toDataURL();");
    // A value far from the live position, so the repaint cannot be mistaken for
    // the timeline's own sync. No pause here: later assertions measure the shape
    // captured immediately before pausing, and pausing early would disturb them.
    await evaluate('window.CVAudioWaveform.setProgress(.02, 12);');
    await delay(120);
    assert.notEqual(await evaluate("return $('audio-track-waveform').toDataURL();"), waveBefore,
      'track waveform repaints its played portion');
    console.log('PASS full-track waveform is decoded from the file and drawn across the seek bar');
    // Start from no-preference before restoring the JS getter so the switch to
    // reduce always emits a change event, even on a runner whose OS already
    // reports reduce motion.
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await evaluate('window.__restoreMqlMatches?.();');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await waitFor(() => evaluate('return matchMedia("(prefers-reduced-motion: reduce)").matches;'), 'reduced motion');
    await delay(100);
    const reduced = await evaluate("return {hidden:$('audio-canvas').hidden,data:$('audio-canvas').toDataURL()};"); await delay(150);
    assert.equal(reduced.hidden, true, 'Reduced motion hides the visualization');
    assert.equal(await evaluate("return $('audio-canvas').toDataURL();"), reduced.data, 'Reduced motion keeps the hidden visualization static');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await delay(100);
    // Dialogs must never interrupt playback (openModal used to pause the media).
    // The 12 s fixture runs out during the checks above, and a completed track
    // reports paused+ended. Always rewind to the start and play from there, so
    // the assertion cannot race the end of the fixture.
    await evaluate(`const e=window.CVVideo.element;
      e.pause(); e.currentTime=0.2;
      await new Promise(r => { if(!e.seeking) return r(); e.addEventListener('seeked', r, {once:true}); });
      await window.CVVideo.toggle();`);
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && !window.CVVideo.element.ended && window.CVVideo.element.currentTime < 5;'), 'playback restarted for the dialog check');
    await evaluate('$("btn-config").click();');
    assert.equal(await evaluate("return $('modal-config').classList.contains('active');"), true, 'Config dialog opens during playback');
    assert.equal(await evaluate('return !window.CVVideo.element.paused;'), true, 'Playback continues while the config dialog is open');
    await evaluate("$('cfg-lang').closest('.cfg-select-shell').querySelector('.cfg-select-trigger').click();");
    await waitFor(() => evaluate("return !!document.querySelector('.cfg-select-menu');"), 'configuration dropdown opens');
    assert.equal(await evaluate("return document.querySelectorAll('.cfg-select-menu .cfg-select-scroll[hidden]').length;"), 2,
      'Short configuration lists do not show scroll chevrons');
    await evaluate('window.CVConfigSelects.close();');
    await evaluate('window.closeModal("modal-config");');
    assert.equal(await evaluate("return !$('modal-config').classList.contains('active') && !window.CVVideo.element.paused;"), true, 'Playback continues after closing the config dialog');
    await evaluate("$('video-more').click();");
    await waitFor(() => evaluate("return !$('video-menu').hidden;"), 'visualization picker menu');
    const point = selector => evaluate(`const r=document.querySelector('${selector}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};`);
    const move = async selector => {
      const pos = await point(selector);
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pos });
      return pos;
    };
    await move('.visualizer-arrow-next');
    await waitFor(() => evaluate("const b=document.querySelector('.visualizer-arrow-next');return b.classList.contains('is-hovered') && Number(getComputedStyle(b,'::after').opacity)>.9;"), 'right visualization tooltip');
    const hover = await evaluate(`return [...document.querySelectorAll('.visualizer-arrow')].map(button=>{
      const style=getComputedStyle(button),tip=getComputedStyle(button,'::after');
      return {direction:button.classList.contains('visualizer-arrow-next')?'next':'prev',active:button.classList.contains('is-hovered'),
        background:style.backgroundColor,border:style.borderColor,tooltipOpacity:Number(tip.opacity),tooltipRight:tip.right,
        tooltipTop:tip.top,buttonHeight:button.getBoundingClientRect().height};
    });`);
    assert.equal(hover.filter(item => item.active).length, 1, 'Only the hovered visualization arrow is active');
    assert.equal(hover.find(item => item.active).direction, 'next');
    assert.ok(hover.find(item => item.direction === 'next').tooltipOpacity > .9, 'The right arrow tooltip is visible: ' + JSON.stringify(hover));
    assert.equal(hover.find(item => item.direction === 'prev').tooltipOpacity, 0, 'The left tooltip clears immediately');
    assert.equal(hover[0].background, 'rgba(255, 255, 255, 0.04)', 'The previous arrow does not keep its hover tint');
    assert.equal(hover.find(item => item.direction === 'next').tooltipRight, '0px', 'The right tooltip is aligned inside the window edge');
    assert.equal(hover.find(item => item.active).tooltipTop, '42px', 'The tooltip uses the compact arrow offset');
    assert.equal(42 - hover.find(item => item.active).buttonHeight, 8, 'The tooltip keeps the standard 8px gap');
    await move('.visualizer-arrow-prev');
    await waitFor(() => evaluate("const b=document.querySelector('.visualizer-arrow-prev');return b.classList.contains('is-hovered') && Number(getComputedStyle(b,'::after').opacity)>.9;"), 'left visualization tooltip');
    const leftTip = await evaluate(`const b=document.querySelector('.visualizer-arrow-prev'),tip=getComputedStyle(b,'::after'),button=b.getBoundingClientRect(),menu=$('video-menu').getBoundingClientRect();
      return {opacity:Number(tip.opacity),left:tip.left,width:parseFloat(tip.width),buttonLeft:button.left,menuLeft:menu.left,menuRight:menu.right};`);
    assert.ok(leftTip.opacity > .9, 'The left arrow tooltip is visible: ' + JSON.stringify(leftTip));
    assert.equal(leftTip.left, '0px', 'The left tooltip aligns with the left arrow');
    assert.ok(leftTip.buttonLeft + leftTip.width <= leftTip.menuRight + .5,
      'The left tooltip stays inside the visualization menu: ' + JSON.stringify(leftTip));
    assert.ok(leftTip.buttonLeft >= leftTip.menuLeft, 'The left arrow sits inside the visualization menu');
    const headerPoint = await point('#audio-visualizer-row > span');
    const styleBeforeHeader = await evaluate("return $('audio-visualizer').value;");
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...headerPoint, button: 'left', clickCount: 1 });
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...headerPoint, button: 'left', clickCount: 1 });
    await delay(160);
    assert.equal(await evaluate("return $('audio-visualizer').value;"), styleBeforeHeader,
      'Clicking the visualization heading does not trigger the left arrow');
    fs.writeFileSync(path.join(dataDir, 'visualizer-arrow-tooltip.png'), (await win.webContents.capturePage()).toPNG());
    const triggerPoint = await point('#audio-visualizer-row .cfg-select-trigger');
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...triggerPoint, button: 'left', clickCount: 1 });
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...triggerPoint, button: 'left', clickCount: 1 });
    await waitFor(() => evaluate("return !!document.querySelector('.cfg-select-menu');"), 'visualization list opens');
    const dropdown = await evaluate(`const menu=document.querySelector('.cfg-select-menu'),viewport=menu.querySelector('.cfg-select-options'),
      up=menu.querySelector('.cfg-select-scroll:first-child'),down=menu.querySelector('.cfg-select-scroll:last-child'),r=menu.getBoundingClientRect();
      return {expanded:$('audio-visualizer-row').querySelector('.cfg-select-trigger').getAttribute('aria-expanded'),options:viewport.children.length,
        overflow:viewport.scrollHeight>viewport.clientHeight+1,scrollTop:viewport.scrollTop,upHidden:up.hidden,downHidden:down.hidden,
        upDisabled:up.disabled,downDisabled:down.disabled,upLabel:up.getAttribute('aria-label'),downLabel:down.getAttribute('aria-label'),
        bounds:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},width:innerWidth,height:innerHeight,
        tooltips:[...document.querySelectorAll('.visualizer-arrow')].map(button=>Number(getComputedStyle(button,'::after').opacity))};`);
    assert.equal(dropdown.expanded, 'true');
    assert.ok(dropdown.options >= 12 && dropdown.overflow, 'The effects list exposes its overflow');
    assert.equal(dropdown.upHidden, false);
    assert.equal(dropdown.downHidden, false);
    assert.ok(dropdown.upLabel && dropdown.downLabel, 'Scroll chevrons have accessible names');
    assert.ok(dropdown.bounds.left >= 0 && dropdown.bounds.top >= 0 && dropdown.bounds.right <= dropdown.width && dropdown.bounds.bottom <= dropdown.height,
      'The dropdown stays inside the viewport: ' + JSON.stringify(dropdown.bounds));
    assert.deepEqual(dropdown.tooltips, [0, 0], 'Visualization tooltips stay hidden while the list is open');
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate(`applyAppearanceTheme('${theme}','#00d4ff');`);
      await delay(100);
      fs.writeFileSync(path.join(dataDir, `visualizer-picker-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate("applyAppearanceTheme('cyberviewer','#00d4ff');");
    await evaluate("document.querySelector('.cfg-select-scroll:first-child').click();");
    await delay(450);
    assert.equal(await evaluate("return document.querySelector('.cfg-select-options').scrollTop;"), 0, 'The up chevron returns to the first option');
    assert.equal(await evaluate("return document.querySelector('.cfg-select-scroll:first-child').disabled;"), true, 'The up chevron disables at the top');
    await evaluate("document.querySelector('.cfg-select-scroll:last-child').click();");
    await delay(450);
    assert.ok(await evaluate("return document.querySelector('.cfg-select-options').scrollTop>0;"), 'The down chevron scrolls the list');
    assert.equal(await evaluate("return document.querySelector('.cfg-select-scroll:first-child').disabled;"), false, 'The up chevron enables after scrolling');
    await evaluate("document.querySelector('.cfg-select-options').scrollTop=0;");
    await delay(100);
    await evaluate("$('audio-visualizer-row').querySelector('.cfg-select-trigger').dispatchEvent(new KeyboardEvent('keydown',{key:'PageDown',bubbles:true,cancelable:true}));");
    await delay(450);
    assert.ok(await evaluate("return document.querySelector('.cfg-select-options').scrollTop>0;"), 'PageDown provides keyboard scrolling');
    await evaluate("document.querySelector('.cfg-select-option[aria-selected=\"true\"]').click();");
    assert.equal(await evaluate("return !!document.querySelector('.cfg-select-menu');"), false, 'Choosing an option closes the list');
    await evaluate("$('video-more').click();");
    assert.equal(await evaluate("return $('video-menu').hidden;"), true, 'The visualization menu closes after the picker check');
    console.log('PASS visualization arrows, edge-safe tooltips and dropdown scroll navigation');
    // Clicking the stage to dismiss the More menu must not toggle playback.
    const menuCheck = await evaluate(`
      const target = $('canvas-layer');
      $('video-more').click();
      const opened = !$('video-menu').hidden;
      target.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
      target.dispatchEvent(new MouseEvent('click', {bubbles: true}));
      return {opened, menuAfter: !$('video-menu').hidden, paused: window.CVVideo.element.paused};
    `);
    assert.equal(menuCheck.opened, true, 'More menu opens during playback');
    assert.equal(menuCheck.menuAfter, false, 'A stage click closes the More menu');
    assert.equal(menuCheck.paused, false, 'Dismissing the More menu with a stage click keeps playback running');
    // A plain stage click still toggles play/pause. Rewind first: the fixture is
    // short and a track that reaches its end is already paused, which would make
    // this pause assertion pass for the wrong reason.
    await evaluate(`const e=window.CVVideo.element;
      if(e.ended || e.currentTime > 8){ e.pause(); e.currentTime=0.2;
        await new Promise(r => { if(!e.seeking) return r(); e.addEventListener('seeked', r, {once:true}); }); }
      if(e.paused) await window.CVVideo.toggle();`);
    await waitFor(() => evaluate('return !window.CVVideo.element.paused && !window.CVVideo.element.ended;'), 'playing before the stage-click check');
    await evaluate(`const t=$('canvas-layer'); t.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); t.dispatchEvent(new MouseEvent('click',{bubbles:true}));`);
    await waitFor(() => evaluate('return window.CVVideo.element.paused;'), 'plain stage click pauses');
    // Resume from a rewound position so the release measurement below starts
    // with the visualizer actually running. Oscilloscope is explicit because its
    // smoothed trace must lose amplitude during release, not only move its axis.
    await evaluate("$('audio-visualizer').value='waveform'; $('audio-visualizer').dispatchEvent(new Event('change'));");
    await evaluate(`const e=window.CVVideo.element; e.currentTime=0.2;
      await new Promise(r => { if(!e.seeking) return r(); e.addEventListener('seeked', r, {once:true}); });
      await window.CVVideo.toggle();`);
    await waitFor(() => evaluate('return !window.CVVideo.element.paused;'), 'resume after stage click check');
    // Give the visualizer time to reach full level: the pause-release measurement
    // compares frames, and a just-started visual has nothing to release yet.
    await delay(450);
    const waveformPlaying = await evaluate('return window.__visualEnergy();');
    // The runner's system animations are off, which turns the visualizer off by
    // design; the suite's own reduced-motion check already ran, so force the
    // normal preference again for this measurement.
    await evaluate('window.__applyNoMotion?.();');
    // Sample the release frame by frame inside the page. Counting painted
    // frames instead of wall-clock time keeps the ramp check honest on a loaded
    // machine: a slow machine paints fewer frames, it does not skip the ramp.
    // The window is bounded and only costs a few frames.
    const pauseFrames = await evaluate(`
      const e=window.CVVideo.element, before=window.__visualSignature(), frames=[], stamps=[];
      let capturing=true;
      const capture=()=>{ frames.push(window.__visualSignature()); stamps.push(performance.now()); if(capturing) requestAnimationFrame(capture); };
      const paused=new Promise(resolve=>e.addEventListener('pause',resolve,{once:true}));
      requestAnimationFrame(capture);
      e.pause(); await paused;
      await new Promise(r=>setTimeout(r,700));
      capturing=false;
      await new Promise(r=>requestAnimationFrame(r));
      return {before,frames,stamps};
    `);
    const painted = [];
    for (const frame of [pauseFrames.before, ...pauseFrames.frames]) {
      const last = painted[painted.length - 1];
      if (!last || frame.some((value, i) => value !== last[i])) painted.push(frame);
    }
    const distance = (a, b) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
    const stamps = pauseFrames.stamps;
    const frameGap = stamps.length > 1 ? (stamps[stamps.length - 1] - stamps[0]) / (stamps.length - 1) : Infinity;
    assert.ok(pauseFrames.frames.length >= 2, 'Pause is sampled across several frames: ' + pauseFrames.frames.length);
    // The frame count, cadence and distinct states are part of the message on
    // purpose: a runner failure must say whether the canvas never repainted or
    // whether the release simply finished between two paints.
    assert.ok(painted.length >= 2,
      `Pause repaints the visualization: ${painted.length} states (${pauseFrames.frames.length} frames, ${frameGap.toFixed(1)} ms apart)`);
    // An intermediate release frame can only be observed when frames are
    // painted faster than the release itself: a slow runner skips it no matter
    // how the release is implemented, so the stricter check needs a fast cadence.
    if (frameGap <= 50) {
      assert.ok(painted.length >= 3, 'Pause paints a progressive release instead of snapping to rest: ' + painted.length + ' states');
    }
    assert.ok(distance(pauseFrames.before, painted[painted.length - 1]) > 0,
      'the release settles into a different state than the playing frame');
    await evaluate('window.__restoreMqlMatches?.();');
    // Wait for the canvas to actually stop changing instead of assuming the
    // release finished within a fixed delay. Two matching samples are not
    // enough: the decay is slow enough that two close reads can coincide while
    // the ramp is still running, so stillness must hold for several reads.
    const stoppedStart = Date.now();
    let stopped = await evaluate("return $('audio-canvas').toDataURL();");
    let still = 0;
    while (still < 4) {
      await delay(150);
      const next = await evaluate("return $('audio-canvas').toDataURL();");
      still = next === stopped ? still + 1 : 0;
      stopped = next;
      if (Date.now() - stoppedStart > 8000) throw Error('Paused canvas never settled');
    }
    const releaseReads = await evaluate('return window.__analysisReads;');
    await delay(180);
    assert.equal(await evaluate("return $('audio-canvas').toDataURL();"), stopped, 'Paused canvas is static');
    await evaluate('window.CVAudioVisuals.refresh();');
    assert.equal(await evaluate("return $('audio-canvas').toDataURL();"), stopped, 'Idle repaint leaves no accumulating trails');
    const waveformPaused = await evaluate('return window.__visualEnergy();');
    assert.ok(waveformPaused.mean < waveformPlaying.mean * .85,
      'Oscilloscope attenuates its smoothed trace while paused: ' + JSON.stringify({ waveformPlaying, waveformPaused }));
    assert.equal(await evaluate('return window.__analysisReads;'), releaseReads, 'Release reuses frozen samples without extra FFT work');
    // Natural end uses the same short release, then leaves no animation loop.
    await evaluate('window.CVVideo.element.loop=false; window.CVVideo.element.currentTime=window.CVVideo.element.duration-.18;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'seek close to natural end');
    await evaluate('await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.ended;'), 'natural end');
    const endStart = await evaluate("return $('audio-canvas').toDataURL();"); await delay(180);
    assert.ok(await evaluate(`return $('audio-canvas').toDataURL()!==${JSON.stringify(endStart)};`), 'End of track settles smoothly');
    await delay(850);
    const ended = await evaluate("return $('audio-canvas').toDataURL();"); await delay(150);
    assert.equal(await evaluate("return $('audio-canvas').toDataURL();"), ended, 'Ended canvas stops drawing');
    await evaluate('await window.CVVideo.toggle();');
    for (let i = 0; i < 3; i++) {
      await evaluate('window.CVVideo.element.pause();'); await delay(40);
      await evaluate('await window.CVVideo.toggle();'); await delay(40);
    }
    assert.equal(await evaluate('return !window.CVVideo.element.paused && window.__audioContext.state==="running";'), true, 'Rapid pause/resume during release preserves playback');
    await evaluate('window.CVVideo.element.pause();'); await delay(850);
    await evaluate('await window.CVVideo.toggle(); window.__audioHidden=true; document.dispatchEvent(new Event("visibilitychange"));');
    const hidden = await evaluate("return $('audio-canvas').toDataURL();"); await delay(150);
    assert.equal(await evaluate("return $('audio-canvas').toDataURL();"), hidden, 'Hidden canvas stops');
    assert.equal(await evaluate('return window.CVVideo.element.paused;'), false, 'Audio continues while effects are hidden');
    await evaluate('window.CVWorkspace.suspend();');
    assert.equal(await evaluate('return !window.CVVideo.element.paused && !!window.CVVideo.element.getAttribute("src");'), true, 'Tray image unloading keeps playing audio');
    await evaluate('window.__audioHidden=false; document.dispatchEvent(new Event("visibilitychange"));');
    await evaluate("$('audio-visualizer').value='off'; $('audio-visualizer').dispatchEvent(new Event('change'));");
    const off = await evaluate("return $('audio-canvas').toDataURL();"); await delay(150);
    assert.equal(await evaluate("return $('audio-canvas').toDataURL();"), off);
    const reads = await evaluate('return window.__analysisReads;'); await delay(100);
    assert.equal(await evaluate('return window.__analysisReads;'), reads, 'Effects off does not analyse frames');
    assert.equal(await evaluate('return window.__audioContext.state;'), 'running', 'Effects off preserves the audio output');
    await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.currentTime=3;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'seek');
    await evaluate('window.CVVideo.seekBy(1);');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'skip');
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-4)<.1;'));
    await evaluate("$('video-more').click(); $('audio-visualizer').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));");
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-4)<.1;'), 'Visualization selector does not seek playback');
    await evaluate("window.CVVideo.closeMenu(); openPropertiesForCurrent();");
    assert.equal(await evaluate("return $('props-duration').textContent==='0:12' && !$('props-duration-row').hidden && $('props-dims').closest('.props-row').style.display==='none';"), true);
    await evaluate("closeModal('modal-properties');");
    await evaluate("$('video-mute').click(); $('video-loop').click(); window.CVVideo.setPlaybackRate(1.25);");
    assert.equal(await evaluate('return window.CVVideo.element.muted && window.CVVideo.element.loop && window.CVVideo.element.playbackRate===1.25;'), true);
    console.log('PASS PCM WAV, every animated mode, smooth pause/end, 30 fps cap, hide/off and shared controls');
    await open('Silence.mp3'); await ready();
    await evaluate('await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime > .15 && window.CVVideo.element.webkitAudioDecodedByteCount > 0;'), 'MP3 decoder');
    await evaluate('window.CVVideo.element.pause();');
    console.log('PASS direct MP3 decoding without conversion');
    // Tags must enrich the caption without delaying playback or replacing the
    // name before the answer arrives.
    await open('Tagged.mp3'); await ready();
    // attach() must paint the file name synchronously, before any await, so
    // playback never waits on the tag lookup.
    const synchronousCaption = await evaluate(`const el=$('audio-name-btn');
      let seen=null;
      const observer=new MutationObserver(() => { if (seen===null) seen=el.textContent; });
      observer.observe(el, { childList: true, characterData: true, subtree: true });
      window.CVAudioVisuals.attach(state.images[state.current]);
      const painted=el.textContent;
      observer.disconnect();
      return { painted, firstMutation: seen, tagsHidden: $('audio-tags').hidden };`);
    console.log('caption at attach: ' + JSON.stringify(synchronousCaption));
    assert.equal(synchronousCaption.painted, 'Tagged.mp3', 'attach paints the file name synchronously');
    assert.equal(synchronousCaption.tagsHidden, true, 'the tag line stays hidden until tags arrive');
    await waitFor(() => evaluate(`return $('audio-name-btn').textContent === 'Tagged Track'
      && $('audio-tags').textContent === 'Tagged Artist · Tagged Album' && !$('audio-tags').hidden;`), 'ID3 tags reach the caption');
    await evaluate('await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime > .15 && window.CVVideo.element.audioTracks !== undefined || window.CVVideo.element.webkitAudioDecodedByteCount > 0;'), 'tagged MP3 still plays');
    await evaluate('window.CVVideo.element.pause();');
    const captionRect = await evaluate(`
      const caption = document.querySelector('.audio-caption').getBoundingClientRect();
      return { x: Math.round(caption.left - 20), y: Math.round(caption.top - 12),
               width: Math.round(caption.width + 40), height: Math.round(caption.height + 24) };
    `);
    fs.writeFileSync(path.join(dataDir, 'tagged-caption.png'), (await win.webContents.capturePage(captionRect)).toPNG());
    // A track without tags keeps the plain name and hides the extra line.
    await open('Silence.mp3'); await ready();
    await delay(300);
    assert.equal(await evaluate(`return $('audio-name-btn').textContent === 'Silence.mp3' && $('audio-tags').hidden
      && $('audio-tags').textContent === '';`), true, 'an untagged track keeps the plain file name');
    console.log('PASS ID3 title, artist and album enrich the caption after playback is already live');
    await open('Cover.mp3'); await ready();
    await waitFor(() => evaluate("return !$('audio-cover-btn').hidden && $('audio-cover').complete && $('audio-cover').naturalWidth > 0;"), 'embedded cover visible in the caption');
    // The title and the cover are the audio caption's own Properties entry
    // points; clicking either one opens the same inspector as P.
    for (const id of ['audio-name-btn', 'audio-cover-btn']) {
      await evaluate(`$('${id}').click();`);
      await waitFor(() => evaluate("return $('modal-properties').classList.contains('active');"), id + ' opens Properties');
      assert.equal(await evaluate("return $('modal-properties').dataset.previewKind === 'audio' && $('props-name').textContent === 'Cover.mp3';"), true,
        id + ' inspects the playing track');
      await evaluate("closeModal('modal-properties');");
    }
    // The caption buttons must receive a real pointer over a stage that
    // otherwise ignores the pointer, and the press must not reach the wrap's
    // play/pause click handler.
    win.focus();
    await waitFor(() => evaluate('return document.hasFocus();'), 'window focused for the caption click');
    await waitFor(() => evaluate("return !$('modal-properties').classList.contains('active');"), 'previous inspector closed');
    await delay(200);
    const wasPlaying = await evaluate('return !window.CVVideo.element.paused;');
    const coverPoint = await evaluate(`const rect=$('audio-cover-btn').getBoundingClientRect();
      const x=Math.round(rect.left+rect.width/2), y=Math.round(rect.top+rect.height/2);
      const hit=document.elementFromPoint(x,y);
      return {x, y, hit: hit ? (hit.id || hit.className) : null};`);
    assert.equal(coverPoint.hit, 'audio-cover', 'the cover is the topmost element at its own center: ' + JSON.stringify(coverPoint));
    win.webContents.sendInputEvent({ type: 'mouseMove', x: coverPoint.x, y: coverPoint.y });
    win.webContents.sendInputEvent({ type: 'mouseDown', x: coverPoint.x, y: coverPoint.y, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: coverPoint.x, y: coverPoint.y, button: 'left', clickCount: 1 });
    await waitFor(() => evaluate("return $('modal-properties').classList.contains('active');"), 'a real click on the cover opens Properties');
    await evaluate("closeModal('modal-properties');");
    await delay(400);
    assert.equal(await evaluate('return !window.CVVideo.element.paused;'), wasPlaying,
      'the caption press does not toggle playback behind the inspector');
    // The button keeps its keyboard contract: Space opens Properties instead of
    // advancing to the next file through the global shortcut handler.
    await evaluate(`$('audio-name-btn').focus(); $('audio-name-btn').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));`);
    await waitFor(() => evaluate("return $('modal-properties').classList.contains('active');"), 'Space on the title opens Properties');
    await evaluate("closeModal('modal-properties');");
    assert.equal(await evaluate("return state.images[state.current].file.name;"), 'Cover.mp3', 'Space on the title does not change files');
    console.log('PASS the audio title and cover open Properties by click and keyboard');
    await evaluate('openPropertiesForCurrent();');
    await waitFor(() => evaluate(`const stageElement=$('props-preview-stage'); const stage=stageElement.getBoundingClientRect();
      const image=$('props-preview'); const rect=image.getBoundingClientRect();
      return $('modal-properties').classList.contains('active') && image.complete && image.naturalWidth > 0 &&
        !image.src.endsWith('/assets/audio-thumbnail.svg') &&
        $('modal-properties').dataset.previewKind === 'audio' && getComputedStyle(stageElement).backgroundImage === 'none' &&
        getComputedStyle(stageElement).backgroundColor === getComputedStyle(image).backgroundColor &&
        rect.width >= stage.width-4 && rect.height >= stage.height-4;`), 'audio cover fills the solid preview area');
    await delay(350);
    fs.writeFileSync(path.join(dataDir, 'audio-cover-properties.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("closeModal('modal-properties');");
    console.log('PASS embedded MP3 artwork is extracted and fills the preview without the image checker');
    await evaluate('ensureSidebarOpen();');
    await evaluate('await openImagePath(' + JSON.stringify(path.join(dataDir, 'cover-artwork', 'Cover A.mp3')) + ');'); await ready();
    await waitFor(() => evaluate('return state.images.length === 3;'), 'MP3 artwork folder scan');
    await waitFor(() => evaluate(`const names=['Cover A.mp3','Cover B.mp3'];
      return !state.scanInProgress && names.every(name=>{
        const index=state.images.findIndex(item=>item.file.name===name), image=state.images[index];
        const element=document.querySelector('.thumb-item[data-index="'+index+'"] .thumb-static');
        return image?.thumbUrl && element?.complete && element.naturalWidth>0 && getComputedStyle(element).opacity==='1' &&
          !element.src.endsWith('/assets/audio-thumbnail.svg');
      });`), 'all sidebar MP3 covers load before changing tracks');
    await waitFor(() => evaluate(`const index=state.images.findIndex(item=>item.file.name==='No Cover.mp3');
      const image=document.querySelector('.thumb-item[data-index="'+index+'"] .thumb-static');
      return state.images[index]?.thumbUrl===null && image?.complete && image.naturalWidth>0 &&
        getComputedStyle(image).opacity==='1' && image.src.endsWith('/assets/audio-thumbnail.svg');`), 'generic icon for MP3 without artwork');
    assert.equal(await evaluate(`const index=state.images.findIndex(item=>item.file.name==='No Cover.mp3');
      const image=document.querySelector('.thumb-item[data-index="'+index+'"] .thumb-static');
      return state.images[index].thumbUrl===null && image.complete && image.naturalWidth>0 &&
        getComputedStyle(image).opacity==='1' && image.src.endsWith('/assets/audio-thumbnail.svg');`), true,
    'an MP3 without artwork keeps the generic sidebar icon');
    assert.equal(await evaluate('return state.images[state.current].file.name;'), 'Cover A.mp3');
    const sidebarRect = await evaluate("return $('sidebar').getBoundingClientRect().toJSON();");
    fs.writeFileSync(path.join(dataDir,'mp3-sidebar-covers.png'), (await win.webContents.capturePage(sidebarRect)).toPNG());
    await evaluate(`const index=state.images.findIndex(item=>item.file.name==='Cover B.mp3');
      document.querySelector('.thumb-item[data-index="'+index+'"]').click();`);
    await ready();
    assert.equal(await evaluate(`return state.images[state.current].file.name==='Cover B.mp3' && ['Cover A.mp3','Cover B.mp3'].every(name=>{
      const index=state.images.findIndex(item=>item.file.name===name), image=state.images[index];
      const element=document.querySelector('.thumb-item[data-index="'+index+'"] .thumb-static');
      return element.src===new URL(image.thumbUrl,location.href).href && getComputedStyle(element).opacity==='1';
    });`), true, 'selecting another track preserves each embedded sidebar cover');
    console.log('PASS sidebar hydrates every MP3 cover before selection and keeps untagged tracks generic');
    const videoBytes = await evaluate(`
      const c=document.createElement('canvas'); c.width=1280; c.height=720;
      const draw=c.getContext('2d'), stream=c.captureStream(10), ac=new AudioContext();
      const tone=ac.createOscillator(), output=ac.createMediaStreamDestination();
      tone.connect(output); tone.start(); await ac.resume();
      output.stream.getAudioTracks().forEach(track=>stream.addTrack(track));
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8,opus'}),chunks=[];
      recorder.ondataavailable=e=>chunks.push(e.data);
      const stopped=new Promise(resolve=>recorder.onstop=resolve);recorder.start();
      for(let i=0;i<10;i++){draw.fillStyle=i%2?'#124':'#abd';draw.fillRect(0,0,c.width,c.height);await new Promise(resolve=>setTimeout(resolve,60));}
      recorder.stop();await stopped;tone.stop();stream.getTracks().forEach(track=>track.stop());await ac.close();
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    `);
    fs.writeFileSync(path.join(dataDir, 'Video.webm'), Buffer.from(videoBytes));
    await open('Video.webm'); await ready();
    const videoPath = path.join(dataDir, 'Video.webm');
    // The hidden frame window waits on a presented video frame, which a loaded
    // machine can miss; each miss returns null without caching, so retry.
    let videoThumb = null;
    for (let attempt = 1; attempt <= 3 && !videoThumb; attempt++) {
      videoThumb = await evaluate('return await window.electronAPI.getThumbnail(' + JSON.stringify(videoPath) + ', { priority: true });');
    }
    assert.ok(videoThumb, 'Generated video frame thumbnail exists');
    await evaluate('openPropertiesForCurrent();');
    await waitFor(() => evaluate(`const stageElement=$('props-preview-stage'), stage=stageElement.getBoundingClientRect();
      const image=$('props-preview'), rect=image.getBoundingClientRect();
      return $('modal-properties').classList.contains('active') && $('modal-properties').dataset.previewKind==='video' &&
        image.complete && image.naturalWidth===960 && image.naturalHeight===540 && $('props-video-preview').hidden &&
        getComputedStyle(stageElement).backgroundImage==='none' &&
        getComputedStyle(stageElement).backgroundColor!=='rgba(0, 0, 0, 0)' &&
        rect.width>=stage.width-4 && rect.height>=stage.height-4;`), 'video frame fills the solid preview area');
    await delay(350);
    fs.writeFileSync(path.join(dataDir, 'video-cover-properties.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("closeModal('modal-properties');");
    console.log('PASS local video frame fills the preview area without the image checker');
    const originalVideoId = await evaluate('return window.CVWorkspace.model.activeId;');
    const videoNavDir = path.join(dataDir, 'video-navigation');
    fs.mkdirSync(videoNavDir);
    const videoNavFiles = ['a.webm', 'b.webm'].map(name => path.join(videoNavDir, name));
    for (const file of videoNavFiles) fs.copyFileSync(videoPath, file);
    await evaluate('await window.CVWorkspace.openFiles(' + JSON.stringify(videoNavFiles.map(file => ({ path: file, name: path.basename(file), size: 0 }))) + ');');
    await ready();
    await waitFor(() => evaluate('return state.images.length === 2;'), 'video navigation folder scan');
    const videoBrowsingId = await evaluate('return window.CVWorkspace.model.activeId;');
    await evaluate("window.CVVideo.sync(); $('video-next').click();");
    await ready();
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), videoBrowsingId,
      'video navigation keeps the current tab when the target is already open');
    await evaluate("window.CVVideo.sync(); $('video-prev').click();");
    await ready();
    const videoTabCount = await evaluate('return window.CVWorkspace.model.tabs.length;');
    await evaluate("state.settings.app.mediaSiblingsNewTab = true; window.CVVideo.sync(); $('video-next').click();");
    await waitFor(() => evaluate(`return window.CVWorkspace.model.tabs.length === ${videoTabCount + 1};`), 'video sibling in new tab');
    await ready();
    assert.notEqual(await evaluate('return window.CVWorkspace.model.activeId;'), videoBrowsingId);
    assert.equal(await evaluate('return window.CVWorkspace.model.active.image.file.name;'), 'b.webm');
    await evaluate(`state.settings.app.mediaSiblingsNewTab = false; await window.CVWorkspace.activate(${JSON.stringify(originalVideoId)});
      window.CVWorkspace.closeTabs(window.CVWorkspace.model.tabs.filter(tab => tab.image.file.path?.includes('video-navigation')).map(tab => tab.id));`);
    await ready();
    console.log('PASS local video siblings stay in the chosen tab or open an explicit duplicate tab');
    // The side arrows are visible in the video player too, styled for the dark
    // surface and labelled for files rather than images. They follow the
    // player's reveal/idle rhythm, so reveal first like a pointer move would.
    await evaluate('window.CVVideo.reveal();');
    await waitFor(() => evaluate(`
      const nav=$('nav-container'), style=getComputedStyle(nav);
      return !nav.hidden && style.display !== 'none' && style.opacity === '1' &&
        $('btn-prev').getAttribute('aria-label') === window.CVI18n.t('prev_file_title') &&
        $('btn-next').getAttribute('aria-label') === window.CVI18n.t('next_file_title') &&
        !document.body.classList.contains('video-idle');`),
    'video keeps the shared side arrows visible and labelled for files');
    assert.equal(await evaluate("return !$('audio-stage').hidden || !$('audio-visualizer-row').hidden || document.body.classList.contains('audio-active');"), false);
    assert.equal(await evaluate("return $('audio-visualizer-toggle').disabled;"), true, 'Video does not expose audio visualization settings');
    await evaluate('await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return window.CVVideo.element.currentTime>.1 && window.CVVideo.element.webkitAudioDecodedByteCount>0;'), 'video with audio after audio playback');
    assert.equal(await evaluate('return window.__audioContext.state;'), 'running');
    await open('Picture.png');
    await waitFor(() => evaluate('return !state.transitioning && mainImg.naturalWidth===120;'), 'image after audio and video');
    assert.equal(await evaluate("return !$('audio-stage').hidden || window.CVVideo.active();"), false);
    assert.equal(await evaluate("return $('audio-visualizer-toggle').disabled;"), true, 'Images do not expose visualization settings');
    await evaluate('openPropertiesForCurrent();');
    assert.equal(await evaluate("return $('modal-properties').dataset.previewKind==='image' && getComputedStyle($('props-preview-stage')).backgroundImage!=='none';"), true,
      'The checker remains available for ordinary image previews');
    await evaluate("closeModal('modal-properties');");
    assert.equal(await evaluate('return window.__sourceCount;'), 1, 'All local media share a single audio graph');
    console.log('PASS audio/video/image switches preserve decoding and release the visualizer');
    for (const name of formatSamples) await checkFormat(name);
    await evaluate("$('audio-visualizer').value='off'; $('audio-visualizer').dispatchEvent(new Event('change'));");
    for (const lang of ['en', 'es']) {
      await evaluate(`state.settings.app.language='${lang}'; window.CVI18n.setLanguage('${lang}'); updateLanguage('${lang}');`);
      assert.equal(await evaluate("return $('audio-visualizer').getAttribute('aria-label');"), lang === 'es' ? 'Visualización' : 'Visualization');
    }
    await open('Broken.wav');
    await waitFor(() => evaluate('return document.body.classList.contains("image-error");'), 'damaged audio error');
    const damagedAudio = await evaluate(`const image=state.images[state.current];
      return {reason:image.mediaError,text:$('error-banner-sub').textContent,
        expected:window.CVI18n.t('media_error_'+image.mediaError,{name:image.file.name})};`);
    assert.ok(['codec','decode'].includes(damagedAudio.reason));
    assert.equal(damagedAudio.text, damagedAudio.expected);
    await openOrActivate('Tone #ñ %.wav'); await ready();
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-4)<.2;'));
    await evaluate('window.CVVideo.element.currentTime=4;');
    await waitFor(() => evaluate('return !window.CVVideo.element.seeking;'), 'session seek');
    await evaluate('window.CVWorkspace.capture(); await window.CVWorkspace.flush();');
    await evaluate('state.settings.app.videoAutoplay=true; state.settings.app.keepMediaPausedOnTabReturn=true; await window.electronAPI.saveSettings(state.settings.app);');
    await open('Silence.mp3'); await ready();
    await openOrActivate('Tone #ñ %.wav'); await ready();
    assert.equal(await evaluate('return window.CVVideo.element.paused;'), true, 'Optional pause is preserved across audio tabs');
    await evaluate('state.settings.app.videoAutoplay=false; await window.electronAPI.saveSettings(state.settings.app); await window.CVVideo.toggle();');
    await waitFor(() => evaluate('return !window.CVVideo.element.paused;'), 'audio plays before leaving tab');
    await open('Silence.mp3'); await ready();
    await openOrActivate('Tone #ñ %.wav'); await ready();
    await waitFor(() => evaluate('return !window.CVVideo.element.paused;'), 'playing audio resumes on tab return with new-media autoplay off');
    await evaluate('state.settings.app.videoAutoplay=true; await window.electronAPI.saveSettings(state.settings.app);');
    await evaluate('window.CVWorkspace.capture(); await window.CVWorkspace.flush();');
    console.log('PASS bilingual labels, damaged audio error and position across tabs');
    const unexpected = errors.filter(message => !/(DEMUXER|FFmpegDemuxer)/i.test(message));
    assert.deepEqual(unexpected, []);
  }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
setTimeout(() => { console.error('Audio smoke timeout'); app.exit(2); }, restoring ? 180000 : 240000);
