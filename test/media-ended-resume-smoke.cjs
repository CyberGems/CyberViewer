'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-ended-resume-'));
  const { spawnSync } = require('node:child_process');
  const ffmpeg = require('ffmpeg-static');
  for (const ext of ['wav', 'mp3', 'mp4']) {
    const folder = path.join(dir, ext); fs.mkdirSync(folder);
    const audio = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100'];
    const video = ext === 'mp4' ? ['-f', 'lavfi', '-i', 'color=c=blue:size=160x90:rate=24'] : [];
    const codec = ext === 'wav' ? ['-c:a', 'pcm_s16le'] : ext === 'mp3' ? ['-c:a', 'libmp3lame']
      : ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac'];
    const result = spawnSync(ffmpeg, ['-nostdin', '-v', 'error', ...video, ...audio, '-t', '3', ...codec, path.join(folder, 'a.' + ext)], { windowsHide: true });
    if (result.status !== 0) throw Error(String(result.stderr || result.error));
    fs.copyFileSync(path.join(folder, 'a.' + ext), path.join(folder, 'b.' + ext));
  }
  const env = { ...process.env, CV_ENDED_DIR: dir }; delete env.ELECTRON_RUN_AS_NODE;
  for (const phase of ['initial', 'restore']) {
    const result = spawnSync(require('electron'), [__filename], { env: { ...env, CV_ENDED_PHASE: phase }, windowsHide: true, encoding: 'utf8', timeout: 180000 });
    process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
    if (result.error || result.status !== 0) { console.error(result.error || 'Ended resume phase failed: ' + phase); process.exit(1); }
  }
  console.log('Ended resume test profile: ' + dir);
} else {
  const { app, BrowserWindow } = require('electron');
  const dir = process.env.CV_ENDED_DIR;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-ended-resume-')) throw Error('Isolated profile required');
  app.setPath('userData', dir); process.argv.push('--startup');
  if (process.env.CV_ENDED_PHASE === 'initial') fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ app: {
    language: 'es', restoreSession: true, closeChoiceMade: true, closeToTray: false, videoAutoplay: false,
    mediaAutoAdvance: true, keepMediaPausedOnTabReturn: true, checkUpdatesOnStartup: false,
    toggleHotkey: 'disabled', contextMenuEnabled: false, autoBackup: { enabled: false }
  }, window: { width: 1000, height: 750, maximized: false } }));
  require('../main');
  const until = async (check, label, timeout = 30000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) { if (await check()) return; await delay(40); }
    throw Error('Timed out: ' + label);
  };
  const watchdog = setTimeout(() => { console.error('Ended resume timeout'); app.exit(1); }, 140000);
  app.whenReady().then(async () => {
    let win;
    await until(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
    const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
    const ready = () => until(() => evaluate('return state.images[state.current]?.loaded && !state.transitioning && !window.CVVideo.element.seeking;'), 'decoded media');
    const position = () => evaluate('return {time:window.CVVideo.element.currentTime,head:Number($("video-seek").value),saved:state.videoTime,paused:window.CVVideo.element.paused};');
    const atStart = async label => {
      await ready(); const state = await position();
      assert.ok(state.time < .12 && state.head < .12 && state.saved < .12, label + ': ' + JSON.stringify(state));
      assert.equal(state.paused, true, label + ': returning while paused does not start playback');
    };
    await until(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace');
    const expectedFile = path.join(dir, 'expected.json');
    if (process.env.CV_ENDED_PHASE === 'restore') {
      for (const expected of JSON.parse(fs.readFileSync(expectedFile, 'utf8'))) {
        await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(expected.id) + ');'); await ready();
        const actual = await position();
        assert.ok(Math.abs(actual.time - expected.time) < .15, JSON.stringify({ expected, actual }));
        assert.equal(actual.paused, true, 'Session restores paused playback');
      }
      console.log('PASS completed tracks restore at zero and unfinished tracks retain their position after restart');
    } else {
      const expected = [];
      for (const ext of ['wav', 'mp3', 'mp4']) {
        await evaluate('state.settings.app.videoAutoplay=false;');
        await evaluate('await openImagePath(' + JSON.stringify(path.join(dir, ext, 'a.' + ext)) + ');'); await ready();
        await until(() => evaluate('return state.images.length===2;'), 'folder siblings');
        const finish = async (newTab, pause = true) => {
          await evaluate(`state.settings.app.mediaAutoAdvance=true; state.settings.app.mediaSiblingsNewTab=${newTab};
            const e=window.CVVideo.element; e.loop=false; e.muted=true; e.currentTime=e.duration-.2;
            await new Promise(resolve=>{if(!e.seeking)resolve();else e.addEventListener('seeked',resolve,{once:true});}); await e.play();`);
          await until(() => evaluate('return state.images[state.current]?.file.name===' + JSON.stringify('b.' + ext) + ' && !state.transitioning && !window.CVVideo.element.paused;'), 'auto advance ' + ext);
          // A new tab starts with only its own file until the folder scan
          // merges the siblings; pressing Previous before that is a no-op
          // because there is no sibling to navigate to yet.
          if (newTab) await until(() => evaluate('return state.images.length===2;'), 'folder siblings after auto advance ' + ext);
          if (pause) await evaluate('window.CVVideo.element.pause();');
        };
        const previousPlaying = async button => {
          await evaluate('$("' + button + '").click();');
          // The new-tab path opens a tab, decodes and starts playback, which is
          // the slowest step in this suite. On a loaded CI runner it can exceed
          // the old 15s budget, so the wait is longer and a timeout reports the
          // state it was waiting on instead of a bare label.
          const want = 'state.images[state.current]?.file.name===' + JSON.stringify('a.' + ext) +
            ' && !state.transitioning && !window.CVVideo.element.paused && window.CVVideo.element.currentTime>.05';
          try {
            await until(() => evaluate('return ' + want + ';'), 'previous completed track keeps Play: ' + ext + ' ' + button, 45000);
          } catch (error) {
            const snapshot = await evaluate(
              'const e=window.CVVideo.element; return {name:state.images[state.current]?.file.name,' +
              'transitioning:state.transitioning,paused:e.paused,time:e.currentTime,readyState:e.readyState,' +
              'ended:e.ended,error:e.error&&e.error.code};');
            throw Error(error.message + ' state=' + JSON.stringify(snapshot));
          }
          const resumed = await position();
          assert.ok(resumed.time < 1, ext + ': completed track starts playing from zero: ' + JSON.stringify(resumed));
          await evaluate('window.CVVideo.element.pause();');
        };
        const originalId = await evaluate('return window.CVWorkspace.model.activeId;');
        await finish(false);
        await evaluate('state.settings.app.videoAutoplay=true; $("video-prev").click();');
        await atStart(ext + ' returning in the same tab');
        console.log('PASS ' + ext + ': previous completed track returns to zero in the same tab');
        await finish(false, false); await previousPlaying('video-prev');
        console.log('PASS ' + ext + ': previous transport button keeps Play from zero');
        // A pause just before the end must remain resumable, rather than being
        // mistaken for completion by a duration/position tolerance.
        const nearEnd = await evaluate('const e=window.CVVideo.element; e.pause(); e.currentTime=e.duration-.4; return e.currentTime;');
        await ready(); await evaluate('window.CVVideo.sync(); $("video-next").click();'); await ready();
        await evaluate('$("video-prev").click();'); await ready();
        assert.ok(Math.abs((await position()).time - nearEnd) < .15, ext + ': unfinished near-end position survives');
        assert.equal((await position()).paused, true, 'Paused folder navigation stays paused');
        await finish(false, false); await previousPlaying('btn-prev');
        console.log('PASS ' + ext + ': folder arrow keeps Play from zero');
        await finish(true);
        const nextId = await evaluate('return window.CVWorkspace.model.activeId;'); assert.notEqual(nextId, originalId);
        await evaluate('window.CVVideo.element.currentTime=1.25;'); await ready();
        await evaluate('window.CVVideo.sync(); $("video-prev").click();');
        await atStart(ext + ' previous in a new tab while paused');
        await evaluate('window.CVVideo.sync(); await window.CVWorkspace.activate(' + JSON.stringify(originalId) + ');');
        await atStart(ext + ' returning to the previous tab');
        expected.push({ id: originalId, time: 0 }, { id: nextId, time: 1.25 });
        await finish(true, false); await previousPlaying('video-prev');
        console.log('PASS ' + ext + ': previous in a new tab keeps Play from zero');
        console.log('PASS ' + ext + ': completed tab resets and unfinished near-end playback is retained');
      }
      await evaluate('await window.CVWorkspace.flush();');
      const session = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8'));
      for (const item of expected) assert.ok(Math.abs(session.tabs.find(tab => tab.id === item.id).view.videoTime - item.time) < .15);
      fs.writeFileSync(expectedFile, JSON.stringify(expected));
    }
    clearTimeout(watchdog); app.quit();
  }).catch(error => { console.error(error); app.exit(1); });
}
