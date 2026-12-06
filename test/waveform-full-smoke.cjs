'use strict';

// Exercise real MP3 decoding, a partial disk cache, seeking and every theme.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cyberviewer-full-wave-'));
  const env = { ...process.env, CV_FULL_WAVE_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true });
  child.on('exit', code => process.exit(code ?? 1));
} else {
  const { app, BrowserWindow } = require('electron');
  const dir = process.env.CV_FULL_WAVE_DIR;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-full-wave-')) throw Error('Isolated profile required');
  app.setPath('userData', dir);
  process.argv.push('--startup');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ app: {
    language: 'es', restoreSession: false, closeChoiceMade: true, closeToTray: false,
    checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false,
    videoAutoplay: false, autoBackup: { enabled: false }
  }, window: { width: 1100, height: 800, maximized: false } }));
  const frame = Buffer.alloc(417); frame.set([0xff, 0xfb, 0x90, 0]);
  const file = path.join(dir, 'Whole track.mp3');
  // A large valid ID3 padding area crosses the former 50 MiB limit while
  // keeping actual decoding fast and the playback window small.
  const tagSize = 51 * 1024 * 1024, tag = Buffer.alloc(tagSize + 10);
  tag.write('ID3'); tag[3] = 4;
  for (let i = 0; i < 4; i++) tag[6 + i] = (tagSize >>> ((3 - i) * 7)) & 127;
  fs.writeFileSync(file, tag); fs.appendFileSync(file, Buffer.concat(Array(4600).fill(frame)));
  assert.ok(fs.statSync(file).size > 50 * 1024 * 1024);
  let fullReads = 0;
  const analyzer = require('../lib/waveform-analysis'), analyze = analyzer.analyzeWaveform;
  analyzer.analyzeWaveform = (...args) => { fullReads++; return analyze(...args); };
  require('../main');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (check, label) => {
    for (let i = 0; i < 400; i++) { if (await check()) return; await delay(50); }
    throw Error('Timed out: ' + label);
  };
  const watchdog = setTimeout(() => { console.error('Full waveform smoke timeout'); app.exit(1); }, 60000);
  app.whenReady().then(async () => {
    let win;
    await until(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
    const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
    await until(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace');
    await evaluate(`await openImagePath(${JSON.stringify(file)});`);
    await until(() => evaluate('return state.images[state.current]?.loaded && !state.transitioning;'), 'loaded MP3');
    await evaluate(`const record=await window.electronAPI.openWaveformCache(${JSON.stringify(file)});
      const accepted=await window.electronAPI.saveWaveformCache(record.id,{kind:'progressive',duration:120,
        peaks:Array(1500).fill(12000),known:Array.from({length:1500},(_,i)=>Number(i<80)),skipped:Array(1500).fill(0)},record.generation);
      if(!accepted) throw Error('Could not seed partial cache');
      window.CVAudioWaveform.attach(state.images[state.current]);
      window.CVAudioWaveform.setProgress(0,120);`);
    await evaluate('window.CVVideo.element.currentTime=75;');
    await until(() => evaluate('return !window.CVVideo.element.seeking && window.CVAudioWaveform.diagnostics().full;'), 'full waveform after seek');
    assert.equal(fullReads, 1, 'one background read despite restore, seek and progress');
    for (const theme of await evaluate('return CV_THEMES;')) {
      await evaluate('applyAppearanceTheme(' + JSON.stringify(theme) + ');');
      await delay(100);
      const pixels = await evaluate(`const c=$('audio-track-waveform'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        let lit=0;for(let x=0;x<c.width;x++){for(let y=0;y<c.height;y++){if(d[(y*c.width+x)*4+3]>10){lit++;break;}}}
        return {lit,width:c.width,height:c.height};`);
      assert.ok(pixels.width > 100 && pixels.height > 4 && pixels.lit > pixels.width * .95, theme + ': ' + JSON.stringify(pixels));
      fs.writeFileSync(path.join(dir, 'full-waveform-' + theme + '.png'), (await win.webContents.capturePage()).toPNG());
      console.log('PASS complete MP3 waveform in ' + theme + ': ' + pixels.lit + '/' + pixels.width + ' columns');
    }
    await until(() => evaluate(`const record=await window.electronAPI.openWaveformCache(${JSON.stringify(file)});return record.snapshot?.kind==='full';`), 'full disk snapshot');
    await evaluate('window.CVAudioWaveform.attach(state.images[state.current]); window.CVAudioWaveform.setProgress(75,120);');
    await until(() => evaluate('const d=window.CVAudioWaveform.diagnostics();return d.full && d.restored;'), 'full cache restored');
    assert.equal(fullReads, 1, 'full cache restores without a second read');
    console.log('PASS MP3 full cache restores without re-decoding; screenshots: ' + dir);
    const longFile = path.join(dir, 'Long.wav'), seconds = 3601, rate = 8000;
    const wav = Buffer.alloc(44);
    wav.write('RIFF'); wav.writeUInt32LE(36 + seconds * rate * 2, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(seconds * rate * 2, 40);
    const fd = fs.openSync(longFile, 'w');
    fs.writeSync(fd, wav); fs.ftruncateSync(fd, 44 + seconds * rate * 2);
    const tone = Buffer.alloc(rate * 2);
    for (let i = 0; i < rate; i++) tone.writeInt16LE(Math.round(Math.sin(i * Math.PI * 440 / rate) * 20000), i * 2);
    fs.writeSync(fd, tone, 0, tone.length, 44); fs.writeSync(fd, tone, 0, tone.length, 44 + (seconds - 1) * rate * 2);
    fs.closeSync(fd);
    await evaluate('await openImagePath(' + JSON.stringify(longFile) + ');');
    await until(() => evaluate('return state.images[state.current]?.loaded && !state.transitioning;'), 'hour-long WAV playback');
    await evaluate('window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
    const counter = await evaluate('window.__waveHeartbeats=0; window.__waveTimer=setInterval(()=>window.__waveHeartbeats++,20); return performance.now();');
    await until(() => evaluate('return window.CVAudioWaveform.diagnostics().full;'), 'hour-long WAV full background shape');
    const responsiveness = await evaluate('clearInterval(window.__waveTimer); return {ticks:window.__waveHeartbeats,elapsed:performance.now()-' + counter + ',time:window.CVVideo.element.currentTime};');
    assert.ok(responsiveness.time > .1, 'playback advances during analysis');
    assert.ok(responsiveness.ticks * 20 / responsiveness.elapsed > .5, JSON.stringify(responsiveness));
    const saved = await evaluate('return (await window.electronAPI.openWaveformCache(' + JSON.stringify(longFile) + ')).snapshot;');
    assert.ok(saved.duration > 3600 && saved.peaks[0] > 1000 && saved.peaks[1499] > 1000);
    console.log('PASS waveform covers both ends of a one-hour track while playback and renderer timers advance', responsiveness);
    clearTimeout(watchdog); app.quit();
  }).catch(error => { console.error(error); app.exit(1); });
}
