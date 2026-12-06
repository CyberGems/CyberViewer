'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-window-test-'));
  const env = { ...process.env, CV_MP3_WINDOW_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const source = path.join(dir, 'reader-source');
  fs.mkdirSync(path.join(source, 'js'), { recursive: true });
  fs.cpSync(path.join(__dirname, '../lib'), path.join(source, 'lib'), { recursive: true });
  fs.cpSync(path.join(__dirname, '../js'), path.join(source, 'js'), { recursive: true });
  require('@electron/asar').createPackage(source, path.join(dir, 'reader.asar')).then(() => {
    const child = require('node:child_process').spawn(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true });
    child.on('exit', code => process.exit(code ?? 1));
  }).catch(error => { console.error(error); process.exit(1); });
} else {
  const { app, BrowserWindow } = require('electron');
  const dir = process.env.CV_MP3_WINDOW_DIR;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-window-test-')) throw Error('Isolated profile required');
  app.setPath('userData', dir);
  process.argv.push('--startup');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ app: {
    language: 'es', restoreSession: false, closeChoiceMade: true, closeToTray: false,
    checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false,
    videoAutoplay: false, autoBackup: { enabled: false }
  }, window: { width: 1100, height: 800, maximized: false } }));
  function fixture(name, count, variable) {
    const file = path.join(dir, name), fd = fs.openSync(file, 'w');
    let fraction = 0;
    try {
      if (!variable && name === 'Large CBR.mp3') {
        const tag = Buffer.alloc(2 * 1024 * 1024 + 10);
        tag.write('ID3'); tag[3]=4; tag[6]=1;
        fs.writeSync(fd, tag);
      }
      for (let i = 0; i < count;) {
        const frames = [];
        for (let n = 0; n < 1000 && i < count; n++, i++) {
          const high = variable && i % 2;
          const ideal = 144 * (high ? 320000 : 128000) / 44100;
          fraction += ideal - Math.floor(ideal);
          const padding = fraction >= 1 ? 1 : 0; fraction -= padding;
          const frame = Buffer.alloc(Math.floor(ideal) + padding);
          frame.set([0xff, 0xfb, (high ? 0xe0 : 0x90) | (padding << 1), 0]);
          if (variable && i === 0) { frame.write('Xing', 36); frame.writeUInt32BE(1, 40); frame.writeUInt32BE(count, 44); }
          frames.push(frame);
        }
        fs.writeSync(fd, Buffer.concat(frames));
      }
    } finally { fs.closeSync(fd); }
    return file;
  }
  const cbr = fixture('Large CBR.mp3', 130000, false);
  const vbr = fixture('Large VBR.mp3', 13000, true);
  assert.ok(fs.statSync(cbr).size > 50 * 1024 * 1024);
  assert.ok(fs.statSync(vbr).size > 8 * 1024 * 1024);
  let skipped = 0;
  const { utilityProcess } = require('electron');
  const nativeFork = utilityProcess.fork.bind(utilityProcess);
  utilityProcess.fork = (filename, ...args) => {
    const reader = String(filename).endsWith('media-file-worker.js');
    const child = nativeFork(reader ? path.join(__dirname, 'media-read-fixture.cjs') : filename, ...args);
    if (reader) child.on('message', message => { if (message.event?.type === 'skipped') skipped++; });
    return child;
  };
  require('../main');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(check, label, timeout = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeout) { if (await check()) return; await delay(50); }
    throw Error('Timed out: ' + label);
  }
  const watchdog = setTimeout(() => { console.error('MP3 window smoke timeout'); app.exit(1); }, 120000);
  app.whenReady().then(async () => {
    let win;
    await until(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
    win.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
    const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
    await until(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace');
    const open = file => evaluate('await openImagePath(' + JSON.stringify(file) + ');');
    const loaded = () => until(() => evaluate('return state.images[state.current]?.loaded && !state.transitioning;'), 'decoded MP3');
    const stats = () => evaluate(`const e=window.CVVideo.element; let seconds=0;
      for(let i=0;i<e.buffered.length;i++) seconds+=e.buffered.end(i)-e.buffered.start(i);
      return {...window.CVVideo.streamDiagnostics(),seconds,time:e.currentTime,paused:e.paused,error:state.images[state.current].mediaError,seeking:e.seeking,ready:e.readyState,ranges:Array.from({length:e.buffered.length},(_,i)=>[e.buffered.start(i),e.buffered.end(i)])};`);
    const seek = async time => {
      await evaluate('window.CVVideo.element.currentTime=' + time + ';');
      try { await until(() => evaluate('const e=window.CVVideo.element; return !e.seeking && Math.abs(e.currentTime-' + time + ')<.2;'), 'seek ' + time, 30000); } catch(error) { console.log(await stats()); throw error; }
      const info = await stats();
      assert.ok(info.seconds < 80, JSON.stringify(info));
      assert.equal(info.error, undefined);
    };
    await new Promise((resolve, reject) => {
      const probe = nativeFork(path.join(dir, 'reader.asar', 'lib', 'media-file-worker.js'));
      const timer = setTimeout(() => { probe.kill(); reject(Error('Packaged worker timeout')); }, 8000);
      probe.once('error', error => { clearTimeout(timer); reject(error); });
      probe.on('message', message => {
        if (message.result) {
          clearTimeout(timer); probe.kill();
          if (message.result.size !== fs.statSync(cbr).size) reject(Error('Packaged reader returned the wrong size'));
          else resolve();
        }
        if (message.error) { clearTimeout(timer); probe.kill(); reject(Error(message.error.message)); }
      });
      probe.once('spawn',()=>probe.postMessage({ path: cbr, method: 'HEAD' }));
    });
    console.log('PASS media worker loads from the packaged ASAR archive');
    const start = Date.now();
    await open(cbr); await loaded();
    const readyMs = Date.now() - start;
    await until(() => evaluate('const e=window.CVVideo.element; return e.buffered.length && e.buffered.end(e.buffered.length-1)>=30;'), 'initial window');
    let info = await stats();
    assert.ok(info.bytesRead < 1024 * 1024, JSON.stringify(info));
    assert.ok(info.seconds < 40, JSON.stringify(info));
    await until(() => evaluate('return window.CVAudioWaveform.diagnostics().known>0;'), 'progressive waveform');
    const wave = await evaluate('return window.CVAudioWaveform.diagnostics();');
    assert.ok(wave.known<1500 && wave.queued<=48 && wave.bytes<2*1024*1024, JSON.stringify(wave));
    assert.equal(wave.skipped, 0, 'Unread regions are not marked as damaged');
    const initialBytes = info.bytesRead;
    await delay(700);
    assert.equal((await stats()).bytesRead, initialBytes, 'Paused audio stops reading when its window is full');
    console.log('PASS large CBR starts in ' + readyMs + ' ms with ' + initialBytes + ' bytes read');
    const playbackUrl=await evaluate('return window.CVVideo.sourceUrl();');
    for(let i=0;i<40;i++) win.webContents.send('media-read',{url:playbackUrl,type:'skipped',position:i*4096,length:4096});
    await delay(100);
    assert.equal((await stats()).error,undefined,'Accumulated recovered blocks cannot fail healthy playback');
    assert.equal(await evaluate('return [...document.querySelectorAll(".cyber-toast")].some(e=>e.textContent===window.CVI18n.t("media_recovered"));'),false,'No recovery banner during paused read-ahead');
    await seek(500);
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    await until(() => evaluate('return window.CVVideo.element.currentTime>501 && window.CVVideo.element.webkitAudioDecodedByteCount>0;'), 'playback across CRC window');
    assert.ok(skipped > 0, 'A confirmed CRC error was skipped');
    await until(()=>evaluate('return window.CVAudioWaveform.diagnostics().skipped>0;'),'skipped audio marked on waveform');
    await until(()=>evaluate('return [...document.querySelectorAll(".cyber-toast")].some(e=>e.textContent===window.CVI18n.t("media_recovered"));'),'recovery banner at playback boundary');
    await delay(3500);
    assert.equal(await evaluate('return [...document.querySelectorAll(".cyber-toast")].some(e=>e.textContent===window.CVI18n.t("media_recovered"));'),true,'Recovery banner remains readable');
    await evaluate('window.CVVideo.element.pause();');
    const marked = await evaluate('return window.CVAudioWaveform.diagnostics().skipped;');
    const hoverDamage = () => evaluate(`const mark=window.CVAudioWaveform.diagnostics().damage[0],e=$('video-seek'),r=e.getBoundingClientRect();
      e.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.left+mark/window.CVVideo.element.duration*r.width,clientY:r.top+r.height/2}));
      return {mark,note:$('audio-damage-note').textContent,visible:!$('audio-damage-note').hidden,
        preview:!$('video-seek-preview').hidden,time:$('video-seek-preview-time').textContent};`);
    for(const code of await evaluate('return CVI18n.languages.CODES;')) {
      await evaluate('state.settings.app.language='+JSON.stringify(code)+'; CVI18n.setLanguage('+JSON.stringify(code)+'); updateLanguage();');
      const hover=await hoverDamage();
      assert.ok(hover.visible && hover.preview, code);
      assert.equal(hover.note,await evaluate('return CVI18n.t("media_recovered");'),code);
      assert.equal(hover.time,await evaluate('return CVFormats.formatTime('+hover.mark+');'),code);
    }
    await evaluate('state.settings.app.language="es"; CVI18n.setLanguage("es"); updateLanguage();');
    for (const theme of await evaluate('return CV_THEMES;')) {
      await evaluate('applyAppearanceTheme('+JSON.stringify(theme)+');');
      await hoverDamage();
      await delay(150);
      const pixels = await evaluate(`const c=$('audio-track-waveform'), ctx=c.getContext('2d');
        const swatch=document.createElement('canvas').getContext('2d');
        swatch.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--cyber-danger-ink').trim();
        swatch.fillRect(0,0,1,1); const color=swatch.getImageData(0,0,1,1).data;
        const y=Math.floor(c.height/4), row=ctx.getImageData(0,y,c.width,1).data;
        let marks=0,blank=0;
        for(let i=0;i<row.length;i+=4) {
          if(row[i+3]>150 && [0,1,2].every(n=>Math.abs(row[i+n]-color[n])<4)) marks++;
          if(!row[i+3]) blank++;
        }
        return {marks,blank,width:c.width};`);
      assert.ok(pixels.marks>0 && pixels.blank>pixels.width/2, JSON.stringify({theme,...pixels}));
      fs.writeFileSync(path.join(dir,'skipped-waveform-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
    }
    console.log('PASS skipped audio stays visible and differs from unread regions in every theme');
    console.log('PASS exact damage hover boundary and localized warning in all six languages');
    await seek(10);
    assert.equal(await evaluate('return window.CVAudioWaveform.diagnostics().skipped;'),marked,'Seeking preserves discovered damage');
    await evaluate('window.CVVideo.element.currentTime=200; await new Promise(r=>setTimeout(r,30)); window.CVVideo.element.currentTime=450; await new Promise(r=>setTimeout(r,30)); window.CVVideo.element.currentTime=60;');
    await until(() => evaluate('const e=window.CVVideo.element; return !e.seeking && Math.abs(e.currentTime-60)<.2;'), 'rapid seeks');
    info = await stats();
    assert.ok(info.bytesRead < 4 * 1024 * 1024, JSON.stringify(info));
    assert.ok(info.seconds < 80, JSON.stringify(info));
    assert.equal(info.error, undefined);
    await delay(1800);
    assert.equal((await stats()).error, undefined, 'A late error from the cancelled range cannot fail the active window');
    await evaluate('window.CVVideo.element.playbackRate=8; await window.CVVideo.toggle();');
    await until(() => evaluate('return window.CVVideo.element.currentTime>100;'), 'continuous window advancement');
    await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.playbackRate=1;');
    info = await stats();
    assert.ok(info.seconds<80 && info.ranges[0][0]>60, JSON.stringify(info));
    console.log('PASS CBR forward/backward/rapid seeks, stale-error isolation, continuous eviction and damaged-block recovery');
    await open(vbr); await loaded();
    assert.equal(await evaluate('return window.CVAudioWaveform.diagnostics().skipped;'),0,'Damage does not leak into another track');
    await open(cbr); await loaded();
    assert.ok(await evaluate('return window.CVAudioWaveform.diagnostics().skipped>0;'),'Returning to a cached track restores damage markers');
    await open(vbr); await loaded();
    assert.ok((await stats()).bytesRead < 1024 * 1024);
    await seek(250);
    await evaluate('await window.CVVideo.toggle();');
    await until(() => evaluate('return window.CVVideo.element.currentTime>251;'), 'VBR playback');
    await evaluate('window.CVVideo.element.pause();');
    await seek(15);
    info = await stats();
    assert.ok(info.seconds < 80, JSON.stringify(info));
    console.log('PASS large VBR starts incrementally and keeps seeking with bounded audio memory');
    const tail=await evaluate('return window.CVVideo.element.duration-35;');
    await seek(tail);
    await evaluate('state.settings.app.mediaAutoAdvance=false; window.CVVideo.element.loop=false; window.CVVideo.element.playbackRate=8; await window.CVVideo.toggle();');
    await until(()=>evaluate('return window.CVVideo.element.ended;'),'end after eviction reopens MediaSource');
    assert.equal(await evaluate('return document.body.classList.contains("image-error");'),false);
    console.log('PASS EOF remains final after eviction of old buffered audio');
    await evaluate('state.settings.app.mediaAutoAdvance=false; window.CVVideo.element.loop=false; window.CVVideo.element.dispatchEvent(new Event("error"));');
    await loaded();
    assert.ok(await evaluate('return !document.body.classList.contains("image-error") && window.CVVideo.element.paused && window.CVVideo.element.currentTime<.2;'),'Runtime decoder failure stops in a usable player');
    const ending = path.join(dir,'ending'); fs.mkdirSync(ending);
    const damaged = fixture('ending/a-damaged.mp3',2300,false);
    fixture('ending/z-next.mp3',2300,false);
    await open(damaged); await loaded();
    await until(()=>evaluate('return window.CVVideo.element.duration<15;'),'last readable duration');
    await evaluate('state.settings.app.mediaAutoAdvance=false; window.CVVideo.element.loop=false; window.CVVideo.element.muted=true; window.CVVideo.element.playbackRate=8; await window.CVVideo.toggle();');
    await until(()=>evaluate('return window.CVVideo.element.ended;'),'damaged track stops normally');
    assert.equal(await evaluate('return document.body.classList.contains("image-error");'),false);
    await evaluate('window.CVVideo.element.loop=true; await window.CVVideo.toggle();');
    await until(()=>evaluate('return window.CVVideo.element.currentTime>3;'),'loop approaches end');
    await until(()=>evaluate('return window.CVVideo.element.currentTime<2;'),'damaged track loops');
    await evaluate('window.CVVideo.element.loop=false; state.settings.app.mediaAutoAdvance=true;');
    await until(()=>evaluate('return state.images[state.current]?.file.name==="z-next.mp3" && !window.CVVideo.element.paused;'),'damaged track auto advances');
    console.log('PASS readable prefix stops, loops and advances without an error screen');
    console.log('Window test profile: ' + dir);
    clearTimeout(watchdog); app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}
