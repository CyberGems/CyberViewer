'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-startup-test-'));
  const env = { ...process.env, CV_STARTUP_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawn(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true });
  child.on('exit', code => process.exit(code ?? 1));
} else {
  const { app, BrowserWindow } = require('electron');
  const dir = process.env.CV_STARTUP_DIR;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-startup-test-')) throw Error('Isolated profile required');
  app.setPath('userData', dir); process.argv.push('--startup');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ app: {
    language: 'es', restoreSession: false, closeChoiceMade: true, closeToTray: false,
    checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false,
    videoAutoplay: false, autoBackup: { enabled: false }
  }, window: { width: 1100, height: 800, maximized: false } }));
  const stalled = path.join(dir, 'a-stalled.wav'), good = path.join(dir, 'b-good.mp3');
  fs.writeFileSync(stalled, 'RIFF stalled fixture');
  const frame = Buffer.alloc(417); frame.set([0xff, 0xfb, 0x90, 0]);
  fs.writeFileSync(good, Buffer.concat(Array(2300).fill(frame)));
  const open = fs.promises.open.bind(fs.promises);
  fs.promises.open = async (...args) => {
    const handle = await open(...args);
    if (args[0] === stalled) handle.createReadStream = () => {
      const stream = new (require('node:stream').PassThrough)();
      stream.on('close', () => { void handle.close(); });
      return stream;
    };
    return handle;
  };
  require('../main');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (check, label, timeout = 25000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) { if (await check()) return; await delay(50); }
    throw Error('Timed out: ' + label);
  };
  const watchdog = setTimeout(() => { console.error('Media startup smoke timeout'); app.exit(1); }, 95000);
  app.whenReady().then(async () => {
    let win;
    await until(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
    const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
    await until(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace');
    const load = file => evaluate('await openImagePath(' + JSON.stringify(file) + ');');
    const diagnostics = () => evaluate(`const e=window.CVVideo.element;return {name:state.images[state.current]?.file.name,
      loaded:state.images[state.current]?.loaded,reason:state.images[state.current]?.mediaError,
      transitioning:state.transitioning,ready:e.readyState,seeking:e.seeking,time:e.currentTime,
      duration:e.duration,stream:window.CVVideo.streamDiagnostics(),spinner:$('spinner').classList.contains('active')};`);
    if (process.env.CV_STARTUP_REAL_FILE) {
      const started = Date.now();
      await load(process.env.CV_STARTUP_REAL_FILE);
      await until(() => evaluate('return !state.transitioning;'), 'initial real track');
      await evaluate(`const image=state.images[state.current];
        image.videoTime=Number(${JSON.stringify(process.env.CV_STARTUP_REAL_TIME || '227.173982')});
        const view=window.CVWorkspace.viewFor(image); if(view) view.videoTime=image.videoTime;
        state.transitioning=true; $('spinner').classList.add('active');
        window.CVVideo.load(image,window.CVVideo.sourceUrl(),()=>{});`);
      const probe = setInterval(async () => console.log('REAL', await diagnostics()), 5000);
      try {
        await until(() => evaluate('return !state.transitioning;'), 'real damaged track settles', 25000);
      } finally { clearInterval(probe); }
      console.log('REAL settled in ' + (Date.now() - started) + ' ms', await diagnostics());
      assert.equal(await evaluate('return $("spinner").classList.contains("active");'), false);
      const previous = await evaluate('return state.images[state.current].file.path;');
      await evaluate('$("btn-next").click();');
      await until(() => evaluate('return state.images[state.current].file.path!==' + JSON.stringify(previous) + ';'), 'navigate away from real damaged track');
      console.log('PASS actual damaged source releases the spinner and permits navigation');
    }
    await load(stalled);
    // Folder scans finish after openImagePath resolves. Wait for the sibling
    // to exist before sending navigation; a one-item list has nowhere to go.
    const folderReady = () => until(() => evaluate('return state.images.some(image=>image.file.path===' + JSON.stringify(good) + ');'), 'fixture folder scanned');
    await folderReady();
    await until(() => evaluate('return state.transitioning;'), 'stalled load starts');
    await evaluate('$("btn-next").click();');
    await until(() => evaluate('return state.images[state.current].file.path===' + JSON.stringify(good) + ' && !state.transitioning;'), 'next interrupts pending load', 4000);
    console.log('PASS next arrow cancels a pending media load and opens its sibling');
    await load(stalled);
    await folderReady();
    await evaluate('$("btn-prev").click();');
    await until(() => evaluate('return state.images[state.current].file.path===' + JSON.stringify(good) + ' && !state.transitioning;'), 'previous interrupts pending load', 4000);
    console.log('PASS previous arrow cancels a pending media load');
    const startupFailure = await evaluate(`const image=state.images[state.current];
      state.transitioning=true; $('spinner').classList.add('active');
      window.CVVideo.load(image,window.CVVideo.sourceUrl(),()=>{});
      window.CVVideo.element.dispatchEvent(new Event('error'));
      return {error:image.mediaError,transitioning:state.transitioning,spinner:$('spinner').classList.contains('active')};`);
    assert.deepEqual(startupFailure, { error: 'decode', transitioning: false, spinner: false });
    console.log('PASS a cached loaded flag cannot retry a failed startup as active playback');
    await load(stalled);
    await folderReady();
    const url = await evaluate('return window.CVVideo.sourceUrl();');
    // Read progress without a decoded frame must not keep startup alive forever.
    const pulse = setInterval(() => win.webContents.send('media-read', { url, type: 'reading', deadline: 15000 }), 100);
    const start = Date.now();
    try {
      await until(() => evaluate('return state.images[state.current]?.mediaError==="stalled" && !state.transitioning;'), 'absolute startup deadline', 23000);
    } finally { clearInterval(pulse); }
    assert.ok(Date.now() - start < 22000);
    assert.equal(await evaluate('return $("spinner").classList.contains("active");'), false);
    console.log('PASS repeated storage activity cannot keep the startup spinner alive');
    clearTimeout(watchdog); app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}
