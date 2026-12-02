'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-recovery-test-'));
  const env = { ...process.env, CV_RECOVERY_DIR: dataDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true });
  child.on('exit', code => process.exit(code ?? 1));
} else {
  const { app, BrowserWindow } = require('electron');
  const dir = process.env.CV_RECOVERY_DIR;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-recovery-test-')) throw Error('Isolated profile required');
  app.setPath('userData', dir);
  process.argv.push('--startup');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ app: {
    language: 'es', restoreSession: false, closeChoiceMade: true, closeToTray: false,
    checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false,
    videoAutoplay: false, autoBackup: { enabled: false }
  }, window: { width: 1100, height: 800, maximized: false } }));
  const frame = Buffer.alloc(417); frame.set([0xff, 0xfb, 0x90, 0]);
  fs.writeFileSync(path.join(dir, 'Recover.mp3'), Buffer.concat(Array(2300).fill(frame)));
  fs.writeFileSync(path.join(dir, 'Broken.mp3'), 'not MPEG audio');
  fs.writeFileSync(path.join(dir, 'Stalled.wav'), 'RIFF stalled fixture');
  // Inject a deterministic read failure into a real MP3 transport and decoder.
  const open = fs.promises.open.bind(fs.promises);
  fs.promises.open = async (...args) => {
    const handle = await open(...args);
    if (args[0] === path.join(dir, 'Stalled.wav')) {
      handle.createReadStream = () => {
        const { PassThrough } = require('node:stream');
        const stream = new PassThrough();
        stream.on('close', () => { void handle.close(); });
        return stream;
      };
    }
    return handle;
  };
  const { utilityProcess } = require('electron');
  const nativeFork = utilityProcess.fork.bind(utilityProcess);
  utilityProcess.fork = (filename, ...args) => {
    const reader = String(filename).endsWith('media-file-worker.js');
    const child = nativeFork(reader ? path.join(__dirname, 'media-read-fixture.cjs') : filename, ...args);
    return child;
  };
  require('../main');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(check, label, timeout = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeout) { if (await check()) return; await delay(50); }
    throw Error('Timed out: ' + label);
  }
  const watchdog = setTimeout(() => { console.error('Recovery smoke timeout'); app.exit(1); }, 180000);
  app.whenReady().then(async () => {
    let win;
    await until(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
    win.webContents.on('console-message', event => { if (/media-open|DEMUXER|FFmpeg|Error/i.test(event.message)) console.log(event.message); });
    const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
    await until(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace');
    const load = file => evaluate('await openImagePath(' + JSON.stringify(file) + ');');
    const loaded = () => until(() => evaluate('return state.images[state.current]?.loaded && !state.transitioning;'), 'decoded audio');
    const initialStart = Date.now();
    await load(path.join(dir, 'Recover.mp3')); await loaded();
    assert.ok(await evaluate('return window.CVVideo.element.src.startsWith("blob:");'), 'MP3 uses the incremental decoder');
    console.log('Initial ready with delayed CRC: ' + (Date.now() - initialStart) + ' ms');
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    assert.ok(Date.now() - initialStart < 7000, 'Starts before the eight-second defective read finishes');
    await until(() => evaluate('return window.CVVideo.element.currentTime > 5 && window.CVVideo.element.webkitAudioDecodedByteCount > 0;'), 'playback across skipped block');
    assert.equal(await evaluate('return document.body.classList.contains("image-error");'), false);
    console.log('PASS real MP3 decoder continues across an injected CRC gap');
    await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.currentTime=4;');
    await until(() => evaluate('return !window.CVVideo.element.seeking;'), 'position before tab switch');
    const recoverTab = await evaluate('return window.CVWorkspace.model.activeId;');
    await load(path.join(dir, 'Broken.mp3'));
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(recoverTab) + ');');
    await loaded();
    assert.ok(await evaluate('return Math.abs(window.CVVideo.element.currentTime-4)<.2 && window.CVVideo.element.paused;'), 'Incremental MP3 restores its position and pause state');
    console.log('PASS incremental MP3 restores position after switching tabs');
    const oldUrl = await evaluate('return window.CVVideo.sourceUrl();');
    await load(path.join(dir, 'Broken.mp3'));
    await until(() => evaluate('return document.body.classList.contains("image-error");'), 'invalid audio error');
    const reason = await evaluate('return state.images[state.current].mediaError;');
    assert.ok(['codec', 'decode'].includes(reason), reason);
    console.log('PASS invalid media is distinguished from storage failure');
    await load(path.join(dir, 'Recover.mp3')); await loaded();
    win.webContents.send('media-read', { url: oldUrl, type: 'read-error' });
    await delay(100);
    assert.equal(await evaluate('return document.body.classList.contains("image-error");'), false);
    fs.copyFileSync(path.join(__dirname, 'fixtures/audio/tone.flac'), path.join(dir,'Read.flac'));
    await load(path.join(dir,'Read.flac')); await loaded();
    win.webContents.send('media-read', { url: await evaluate('return window.CVVideo.sourceUrl();'), type: 'read-error' });
    await until(() => evaluate('return state.images[state.current].mediaError === "read";'), 'storage error');
    assert.ok(await evaluate('return getComputedStyle($("nav-container")).display!=="none";'),'Navigation remains available on the error screen');
    const failedPath=await evaluate('return state.images[state.current].file.path;');
    await evaluate('$("btn-next").click();');
    await until(()=>evaluate('return state.images[state.current].file.path!=='+JSON.stringify(failedPath)+';'),'navigate away from read failure');
    await load(path.join(dir,'Read.flac')); await loaded();
    win.webContents.send('media-read',{url:await evaluate('return window.CVVideo.sourceUrl();'),type:'read-error'});
    await until(()=>evaluate('return document.body.classList.contains("image-error");'),'read error for theme capture');
    const themes = await evaluate('return CV_THEMES;');
    for (const theme of themes) {
      await evaluate('applyAppearanceTheme(' + JSON.stringify(theme) + ');');
      await delay(100);
      assert.ok(await evaluate('return $("error-banner-sub").textContent.includes("almacenamiento");'));
      assert.ok(await evaluate('const frame=document.querySelector(".err-frame"),icon=document.querySelector(".err-logo"),corner=document.querySelector(".err-corner"); const ink=getComputedStyle(icon).color; return getComputedStyle(frame).borderTopColor===ink && getComputedStyle(corner).borderTopColor===ink && getComputedStyle(icon).opacity==="1";'), 'Frame, corner and icon share their exact theme color');
      fs.writeFileSync(path.join(dir, 'read-error-' + theme + '.png'), (await win.webContents.capturePage()).toPNG());
    }
    console.log('PASS localized read error in all themes: ' + themes.join(', '));
    const stallStart = Date.now();
    await load(path.join(dir, 'Stalled.wav'));
    await until(() => evaluate('return state.images[state.current]?.mediaError === "stalled";'), 'idle loading timeout', 8000);
    assert.ok(Date.now() - stallStart >= 4900 && Date.now() - stallStart < 7500);
    console.log('PASS loading without progress stops after five seconds');
    if (process.env.CV_RECOVERY_FILE) {
      const start = Date.now();
      await load(process.env.CV_RECOVERY_FILE);
      try { await until(() => evaluate('return state.images[state.current]?.loaded && !state.transitioning;'), 'real sample decoded', 45000); } catch (error) {
        console.log(await evaluate('return {image:state.images[state.current]?.file?.name, reason:state.images[state.current]?.mediaError, error:window.CVVideo.element.error?.message,ready:window.CVVideo.element.readyState,transitioning:state.transitioning};'));
        throw error;
      }
      console.log('Real sample ready in ' + (Date.now() - start) + ' ms');
      await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
      await until(() => evaluate('return window.CVVideo.element.currentTime > .25 && window.CVVideo.element.webkitAudioDecodedByteCount > 0;'), 'real sample first decoded audio', 5000);
      console.log('Real sample playing in ' + (Date.now() - start) + ' ms');
      await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.currentTime=90; await window.CVVideo.toggle();');
      await until(() => evaluate('return window.CVVideo.element.currentTime > 91 && window.CVVideo.element.webkitAudioDecodedByteCount > 0;'), 'real sample playback after damaged region', 20000);
      assert.equal(await evaluate('return document.body.classList.contains("image-error");'), false);
      await evaluate('window.CVVideo.element.currentTime=150;');
      try { await until(() => evaluate('return window.CVVideo.element.currentTime>151;'), 'playback near end', 45000); } catch(error) {
        console.log(await evaluate('const e=window.CVVideo.element; return {...window.CVVideo.streamDiagnostics(),name:state.images[state.current]?.file?.name,error:state.images[state.current]?.mediaError,time:e.currentTime,paused:e.paused,seeking:e.seeking,duration:e.duration,ranges:Array.from({length:e.buffered.length},(_,i)=>[e.buffered.start(i),e.buffered.end(i)])};')); throw error;
      }
      assert.equal(await evaluate('return document.body.classList.contains("image-error");'), false);
      const windowSeconds=await evaluate('const e=window.CVVideo.element; let n=0; for(let i=0;i<e.buffered.length;i++) n+=e.buffered.end(i)-e.buffered.start(i); return n;');
      assert.ok(windowSeconds<80, 'The real track keeps only a bounded playback window');
      await until(()=>evaluate('return window.CVAudioWaveform.diagnostics().known>0;'),'real MP3 progressive waveform');
      assert.ok(await evaluate('return window.CVAudioWaveform.diagnostics().skipped>0;'),'Real damaged regions are marked on the waveform');
      for (const theme of await evaluate('return CV_THEMES;')) {
        await evaluate('applyAppearanceTheme('+JSON.stringify(theme)+');');
        await delay(150);
        fs.writeFileSync(path.join(dir,'real-skipped-waveform-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
      }
      await evaluate('state.settings.app.mediaAutoAdvance=false; window.CVVideo.element.loop=false; window.CVVideo.element.playbackRate=4; window.CVVideo.element.currentTime=0;');
      const probe=setInterval(async()=>console.log('CONTINUOUS',await evaluate('const e=window.CVVideo.element;return {...window.CVVideo.streamDiagnostics(),time:e.currentTime,paused:e.paused,seeking:e.seeking,duration:e.duration,ranges:Array.from({length:e.buffered.length},(_,i)=>[e.buffered.start(i),e.buffered.end(i)])};')),10000);
      try { await until(()=>evaluate('return window.CVVideo.element.ended || state.images[state.current].mediaRecoveryStopped || document.body.classList.contains("image-error");'),'real track continuous playback to end',110000); } finally { clearInterval(probe); }
      const ending=await evaluate('return {time:window.CVVideo.element.currentTime,ended:window.CVVideo.element.ended,stopped:state.images[state.current].mediaRecoveryStopped,error:document.body.classList.contains("image-error")};');
      assert.ok((ending.ended || ending.stopped) && !ending.error,JSON.stringify(ending));
      console.log('PASS real sample continuous playback, progressive waveform and natural end: '+JSON.stringify(ending));
    }
    console.log('Recovery screenshots/profile: ' + dir);
    clearTimeout(watchdog); app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}
