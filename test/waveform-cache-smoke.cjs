'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-waveform-restart-'));
  const frame = Buffer.alloc(417); frame.set([0xff, 0xfb, 0x90, 0]);
  const tag = Buffer.alloc(2*1024*1024+10); tag.write('ID3'); tag[3]=4; tag[6]=1;
  const mp3 = fs.openSync(path.join(dir, 'Large CBR.mp3'), 'w');
  try {
    fs.writeSync(mp3, tag);
    const frames = Buffer.concat(Array(1000).fill(frame));
    // More than thirty minutes of audio keeps this fixture progressive: it
    // tests persistence of partial peaks and damage rather than a full snapshot.
    for (let i=0; i<130; i++) fs.writeSync(mp3, frames);
  } finally { fs.closeSync(mp3); }
  assert.ok(fs.statSync(path.join(dir, 'Large CBR.mp3')).size > 50 * 1024 * 1024);
  const wav = Buffer.alloc(44+44100*2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(44100,24); wav.writeUInt32LE(88200,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
  wav.write('data',36); wav.writeUInt32LE(wav.length-44,40);
  for (let i=0; i<44100; i++) wav.writeInt16LE(Math.round(Math.sin(i*Math.PI*880/44100)*15000),44+i*2);
  const wavPath=path.join(dir,'Tone.wav'); fs.writeFileSync(wavPath,wav);
  const env = { ...process.env, CV_WAVEFORM_RESTART_DIR: dir }; delete env.ELECTRON_RUN_AS_NODE;
  for (const phase of ['initial','restore','changed']) {
    if (phase==='changed') {
      const info=fs.statSync(wavPath); fs.utimesSync(wavPath,info.atime,new Date(info.mtimeMs+2000));
    }
    const child = require('node:child_process').spawnSync(require('electron'),[__filename],{
      env:{...env,CV_WAVEFORM_RESTART_PHASE:phase},encoding:'utf8',windowsHide:true,timeout:100000
    });
    process.stdout.write(child.stdout || ''); process.stderr.write(child.stderr || '');
    if(child.error || child.status!==0) { console.error(child.error || 'Cache phase exited '+child.status); process.exit(1); }
    const records=fs.readdirSync(path.join(dir,'waveform_cache')).filter(name=>name.endsWith('.json'));
    assert.ok(records.length>=2,'Normal quit flushes both waveforms before process exit');
  }
  console.log('Waveform restart profile/screenshots: '+dir); process.exit(0);
} else {
  const { app, BrowserWindow, utilityProcess }=require('electron');
  const dir=process.env.CV_WAVEFORM_RESTART_DIR, phase=process.env.CV_WAVEFORM_RESTART_PHASE;
  if(!dir || !path.basename(dir).startsWith('cyberviewer-waveform-restart-')) throw Error('Isolated profile required');
  app.disableHardwareAcceleration(); app.setPath('userData',dir); process.argv.push('--startup');
  fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({app:{language:'es',restoreSession:false,
    closeChoiceMade:true,closeToTray:false,checkUpdatesOnStartup:false,toggleHotkey:'disabled',
    videoAutoplay:false,autoBackup:{enabled:false}},window:{width:1100,height:800,maximized:false}}));
  const nativeFork=utilityProcess.fork.bind(utilityProcess);
  let skips=0;
  utilityProcess.fork=(filename,...args)=>{
    const reader=String(filename).endsWith('media-file-worker.js');
    const child=nativeFork(reader && phase==='initial'?path.join(__dirname,'media-read-fixture.cjs'):filename,...args);
    if(reader) child.on('message',message=>{if(message.event?.type==='skipped') skips++;});
    return child;
  };
  let wholeWaveformReads = 0;
  const analyzer = require('../lib/waveform-analysis'), analyze = analyzer.analyzeWaveform;
  analyzer.analyzeWaveform = (file, ...args) => { if(file.endsWith('.wav')) wholeWaveformReads++; return analyze(file, ...args); };
  require('../main');
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function until(check,label,timeout=20000) {
    const start=Date.now(); while(Date.now()-start<timeout) {if(await check()) return; await delay(50);}
    throw Error('Timed out: '+label);
  }
  const watchdog=setTimeout(()=>{console.error('Waveform restart timed out');app.exit(1);},90000);
  app.whenReady().then(async()=>{
    let win;
    await until(()=>(win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('CyberViewer.html'))),'window');
    const evaluate=body=>win.webContents.executeJavaScript('(async()=>{'+body+'})()',true);
    await until(()=>evaluate('return window.CVWorkspace?.ready;'),'workspace');
    const mp3=path.join(dir,'Large CBR.mp3'), wav=path.join(dir,'Tone.wav');
    const open=async file=>{
      await evaluate('await openImagePath('+JSON.stringify(file)+');');
      await until(()=>evaluate('return state.images[state.current]?.loaded && !state.transitioning;'),'loaded media');
    };
    if(phase!=='changed') {
      await open(mp3);
      if(phase==='initial') {
        await until(()=>evaluate('return window.CVAudioWaveform.diagnostics().known>0;'),'initial waveform');
        await evaluate('window.CVVideo.element.currentTime=500; window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
        await until(()=>evaluate('return window.CVVideo.element.currentTime>501 && window.CVAudioWaveform.diagnostics().skipped>0;'),'visited damage');
        await evaluate('window.CVVideo.element.pause();');
        const expected=await evaluate('return window.CVAudioWaveform.diagnostics();');
        assert.ok(skips>0); fs.writeFileSync(path.join(dir,'expected-waveform.json'),JSON.stringify(expected));
        await until(()=>evaluate('const r=await window.electronAPI.openWaveformCache('+JSON.stringify(mp3)+'); return r?.snapshot?.skipped.some(Boolean);'),'damage accepted by cache');
        console.log('PASS progressive waveform and skipped damage queued for persistent cache');
      } else {
        const expected=JSON.parse(fs.readFileSync(path.join(dir,'expected-waveform.json'),'utf8'));
        await until(()=>evaluate('return window.CVAudioWaveform.diagnostics().restored;'),'persisted MP3 waveform');
        const actual=await evaluate('return window.CVAudioWaveform.diagnostics();');
        assert.ok(actual.known>=expected.known && actual.skipped>=expected.skipped,JSON.stringify({actual,expected}));
        for(const time of expected.damage) assert.ok(actual.damage.some(value=>Math.abs(value-time)<.001),'Exact damage timestamp restored: '+time);
        assert.equal(skips,0,'Damage is restored without re-reading its region');
        assert.ok(await evaluate('return window.CVVideo.streamDiagnostics().bytesRead<1024*1024;'),'Only the initial playback window was read');
        for(const theme of await evaluate('return CV_THEMES;')) {
          await evaluate('applyAppearanceTheme('+JSON.stringify(theme)+');'); await delay(100);
          fs.writeFileSync(path.join(dir,'restored-waveform-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
        }
        console.log('PASS restart restores distant visited regions and damage without reading those audio bytes');
      }
    }
    const real=process.env.CV_WAVEFORM_REAL_FILE;
    if(real && phase!=='changed') {
      await open(real);
      if(phase==='initial') {
        await evaluate('window.CVVideo.element.currentTime=90; window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
        await until(()=>evaluate('const d=window.CVAudioWaveform.diagnostics(); return window.CVVideo.element.currentTime>91 && d.skipped>0 && d.known>0;'),'real MP3 visited damage',45000);
        await evaluate('window.CVVideo.element.pause();');
        fs.writeFileSync(path.join(dir,'expected-real-waveform.json'),JSON.stringify(await evaluate('return window.CVAudioWaveform.diagnostics();')));
        await until(()=>evaluate('const r=await window.electronAPI.openWaveformCache('+JSON.stringify(real)+'); return r?.snapshot?.skipped.some(Boolean);'),'real MP3 damage cached');
      } else {
        const expected=JSON.parse(fs.readFileSync(path.join(dir,'expected-real-waveform.json'),'utf8'));
        await until(()=>evaluate('return window.CVAudioWaveform.diagnostics().restored;'),'real MP3 cache restored');
        const actual=await evaluate('return window.CVAudioWaveform.diagnostics();');
        assert.ok(actual.known>=expected.known && actual.skipped>=expected.skipped,JSON.stringify({expected,actual}));
        assert.ok(await evaluate('return window.CVVideo.streamDiagnostics().bytesRead<1024*1024;'),'Real MP3 recovery uses cache plus its initial playback window');
        console.log('PASS real damaged MP3 waveform and marks survive process restart');
      }
    }
    await open(wav);
    await until(()=>evaluate('return document.body.classList.contains("waveform-ready");'),'WAV waveform');
    if(phase==='restore') {
      assert.equal(await evaluate('return window.CVAudioWaveform.diagnostics().restored;'),true);
      assert.equal(wholeWaveformReads,0,'Cached waveform requires no full-file fetch');
      console.log('PASS full waveform also restores without decoding the source again');
    } else {
      assert.equal(await evaluate('return window.CVAudioWaveform.diagnostics().restored;'),false);
      assert.equal(wholeWaveformReads,1);
      console.log('PASS '+(phase==='changed'?'modified source invalidates the old waveform':'full waveform generated once'));
    }
    await until(()=>evaluate('const r=await window.electronAPI.openWaveformCache('+JSON.stringify(wav)+'); return r?.snapshot?.kind==="full" && r.snapshot.peaks.some(n=>n>1000);'),'full waveform accepted by cache');
    clearTimeout(watchdog); app.quit();
  }).catch(error=>{console.error(error);app.exit(1);});
}
