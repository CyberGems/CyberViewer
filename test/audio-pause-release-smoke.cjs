'use strict';

// Focused check for the visualizer's pause release. It plays a short WAV to its
// end on purpose, then re-arms playback and asserts that the release across the
// pause is repainted progressively instead of snapping to rest.
//
// Run with node test/audio-pause-release-smoke.cjs (it respawns under Electron
// with an isolated profile).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

function writeWav(filePath, seconds = 2) {
  const rate = 44100;
  const samples = Math.floor(rate * seconds);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'latin1');
  header.write('fmt ', 12, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(filePath, Buffer.concat([header, data]));
}

if (!process.versions.electron) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-pause-release-'));
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, CV_PAUSE_RELEASE_DIR: dataDir },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 240000
  });
  console.log(result.stdout || '');
  if (result.stderr) console.error(result.stderr);
  if (result.error || result.status !== 0) {
    console.error(result.error || `Pause release smoke exited ${result.status}`);
    console.error('Isolated test data: ' + dataDir);
    process.exit(1);
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log('Pause release smoke passed');
  process.exit(0);
}

const { app, BrowserWindow } = require('electron');
const dataDir = process.env.CV_PAUSE_RELEASE_DIR;
if (!dataDir || !path.basename(dataDir).startsWith('cyberviewer-pause-release-')) throw new Error('Isolated profile required');
app.setPath('userData', dataDir);
app.setName('CyberViewer Pause Release Test');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
process.argv.push('--startup');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
  app: {
    language: 'en', onboardingDone: true, checkUpdatesOnStartup: false, toggleHotkey: 'disabled',
    contextMenuEnabled: false, closeChoiceMade: true, closeToTray: false, autoBackup: { enabled: false }
  },
  window: { width: 1200, height: 800, maximized: false }
}));
const wav = path.join(dataDir, 'Short tone.wav');
writeWav(wav);
require('../main');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(callback, label, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await callback()) return; await delay(50); }
  throw Error('Timed out: ' + label);
}

app.whenReady().then(async () => {
  let win;
  await waitFor(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
  const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
  // The runner disables system animations, which the app honors as reduced
  // motion: the visualizer is then off by design and has no release to paint.
  try {
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
    });
  } catch (error) {
    console.warn('Reduced-motion emulation unavailable:', error.message);
  }
  await waitFor(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace');

  await evaluate('await openImagePath(' + JSON.stringify(wav) + ');');
  await waitFor(() => evaluate('return window.CVVideo.element.readyState >= 2;'), 'audio decoded');
  await evaluate("if (window.CVVideo.element.paused) await window.CVVideo.toggle();");
  await waitFor(() => evaluate('return !window.CVVideo.element.paused && window.CVVideo.element.currentTime > .1;'), 'playing');
  await evaluate("$('audio-visualizer').value='waveform'; $('audio-visualizer').dispatchEvent(new Event('change'));");

  // Let the track end on purpose: the release must still be measurable.
  await waitFor(() => evaluate('return window.CVVideo.element.ended;'), 'track ends', 30000);

  // Re-arm playback exactly as the app user would, then wait for the level.
  await evaluate(`const e=window.CVVideo.element; e.currentTime=.2;
    await new Promise(r => { if(!e.seeking) return r(); e.addEventListener('seeked', r, {once:true}); });
    if(e.paused) await window.CVVideo.toggle();`);
  await waitFor(() => evaluate('return !window.CVVideo.element.paused && !window.CVVideo.element.ended;'), 're-armed playback');
  await delay(500);

  const diag = await evaluate(`const e=window.CVVideo.element; return {
    paused: e.paused, ended: e.ended, time: e.currentTime, duration: e.duration,
    hidden: document.hidden, mode: $('audio-visualizer').value,
    debug: window.__visualDebug ? window.__visualDebug() : null
  }`);
  console.log('PAUSE-DIAG ' + JSON.stringify(diag));

  const probe = await evaluate(`
    const e=window.CVVideo.element, signature=()=>{
      const c=document.createElement('canvas'); c.width=64; c.height=36;
      const x=c.getContext('2d',{willReadFrequently:true}); x.drawImage($('audio-canvas'),0,0,64,36);
      return Array.from(x.getImageData(0,0,64,36).data);
    };
    const before=signature(), frames=[], stamps=[];
    let capturing=true;
    const capture=()=>{ frames.push(signature()); stamps.push(performance.now()); if(capturing) requestAnimationFrame(capture); };
    const paused=new Promise(resolve=>e.addEventListener('pause',resolve,{once:true}));
    requestAnimationFrame(capture);
    e.pause(); await paused;
    await new Promise(r=>setTimeout(r,700));
    capturing=false;
    await new Promise(r=>requestAnimationFrame(r));
    return { before, frames, stamps, debugAfter: window.__visualDebug ? window.__visualDebug() : null };
  `);
  console.log('PAUSE-AFTER ' + JSON.stringify(probe.debugAfter));

  const painted = [];
  for (const frame of [probe.before, ...probe.frames]) {
    const last = painted[painted.length - 1];
    if (!last || frame.some((value, i) => value !== last[i])) painted.push(frame);
  }
  const gap = probe.stamps.length > 1 ? (probe.stamps[probe.stamps.length - 1] - probe.stamps[0]) / (probe.stamps.length - 1) : Infinity;
  assert.ok(probe.frames.length >= 2, 'Pause is sampled across several frames: ' + probe.frames.length);
  assert.ok(painted.length >= 2,
    `Pause repaints the visualization: ${painted.length} states (${probe.frames.length} frames, ${gap.toFixed(1)} ms apart)`);
  if (gap <= 50) {
    assert.ok(painted.length >= 3,
      `Pause paints a progressive release instead of snapping to rest: ${painted.length} states (${probe.frames.length} frames, ${gap.toFixed(1)} ms apart)`);
  }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
