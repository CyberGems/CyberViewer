'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-mp3-tags-smoke-'));
  const env = { ...process.env, CV_MP3_TAG_SMOKE_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env,
    stdio: 'inherit',
    windowsHide: true,
    timeout: 90000
  });
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

const electron = require('electron');
const { app, BrowserWindow, nativeImage } = electron;
app.disableHardwareAcceleration();

const dir = process.env.CV_MP3_TAG_SMOKE_DIR;
if (!dir || !path.basename(dir).startsWith('cyberviewer-mp3-tags-smoke-')) {
  throw Error('Isolated profile required');
}
app.setPath('userData', dir);
app.setName('CyberViewer MP3 Tag Smoke');
process.argv.push('--startup');

fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
  app: {
    language: 'en',
    theme: 'default',
    restoreSession: false,
    closeChoiceMade: true,
    closeToTray: false,
    checkUpdatesOnStartup: false,
    toggleHotkey: 'disabled',
    contextMenuEnabled: false,
    videoAutoplay: false,
    autoBackup: { enabled: false }
  },
  window: { width: 1120, height: 820, maximized: false }
}));

// Valid 64x64 PNG generated via Electron nativeImage
const samplePng = nativeImage
  .createFromBitmap(Buffer.from([220, 70, 70, 255]), { width: 1, height: 1 })
  .resize({ width: 64, height: 64 })
  .toPNG();
assert.equal(nativeImage.createFromBuffer(samplePng).isEmpty(), false);

// Intercept clipboard:read-image in this isolated test process only so the
// real OS clipboard is never modified.
const origHandle = electron.ipcMain.handle.bind(electron.ipcMain);
electron.ipcMain.handle = (channel, listener) => {
  if (channel === 'clipboard:read-image') {
    return origHandle(channel, async () => ({
      ok: true,
      buffer: samplePng.toString('base64'),
      width: 1,
      height: 1,
      mime: 'image/png'
    }));
  }
  return origHandle(channel, listener);
};

const mp3Frame = Buffer.alloc(417);
mp3Frame.set([0xff, 0xfb, 0x90, 0x00]);
const mp3Path = path.join(dir, 'Sample Track.mp3');
const pngPath = path.join(dir, 'sample.png');
fs.writeFileSync(mp3Path, Buffer.concat(Array(120).fill(mp3Frame)));
fs.writeFileSync(pngPath, samplePng);

const { writeMp3Tags, readMp3Tags } = require('../lib/mp3-tags');
require('../main');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await check()) return;
    await delay(50);
  }
  throw Error('Timed out: ' + label);
}

const watchdog = setTimeout(() => {
  console.error('MP3 tag editor smoke timeout');
  app.exit(1);
}, 75000);

app.whenReady().then(async () => {
  await writeMp3Tags(mp3Path, {
    id3v1: { remove: true },
    id3v2: {
      title: 'Initial Title',
      artist: 'Initial Artist',
      album: 'Initial Album'
    }
  });

  let win;
  await until(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
  const pageErrors = [];
  win.webContents.on('console-message', event => {
    if (event.level === 'error') pageErrors.push(event.message);
  });

  const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
  await until(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace ready');

  // Spy on navigator.clipboard.writeText inside the isolated renderer window
  await evaluate(`
    window.__copiedClipboardText = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (txt) => { window.__copiedClipboardText = String(txt); } }
    });
  `);

  // 1. Open MP3 and verify initial caption
  await evaluate(`await openImagePath(${JSON.stringify(mp3Path)});`);
  await until(() => evaluate(`
    return state.images[state.current]?.loaded &&
      $('audio-name-btn')?.textContent === 'Initial Title' &&
      $('audio-cover-btn')?.hidden === true;
  `), 'initial MP3 caption loaded');
  console.log('PASS MP3 opens with initial ID3 caption and no cover');

  // 2. Open Properties and check MP3 tabs, Path-under-Name layout, and Copy Name button
  await evaluate('openPropertiesForCurrent();');
  await until(() => evaluate(`
    return $('modal-properties').classList.contains('active') &&
      $('modal-properties').dataset.mp3Editor === 'true' &&
      !$('props-mp3-tabs').hidden &&
      $('tag-title') &&
      window.CVMp3TagEditor.isBasicTab();
  `), 'Properties MP3 editor initialized');

  const layoutCheck = await evaluate(`
    const nameRow = document.querySelector('.props-name-row');
    const pathRow = document.querySelector('.props-path-row');
    return {
      adjacent: nameRow?.nextElementSibling === pathRow,
      nameText: $('props-name')?.textContent,
      saveDisabledInitially: $('props-tag-save-btn')?.disabled
    };
  `);
  assert.equal(layoutCheck.adjacent, true, 'Path row sits directly below Name row');
  assert.equal(layoutCheck.nameText, 'Sample Track.mp3');
  assert.equal(layoutCheck.saveDisabledInitially, true);

  await evaluate("$('props-copy-name').click();");
  await until(() => evaluate("return window.__copiedClipboardText === 'Sample Track.mp3';"), 'copy name button');
  console.log('PASS Path sits under Name and Copy Name copies the filename');

  await until(() => evaluate(`
    const box = document.querySelector('#modal-properties .props-modal-box');
    return !!box && box.getAnimations().every(a => a.playState !== 'running');
  `), 'properties modal open animation settled');

  const measureBox = () => evaluate(`
    const box = document.querySelector('#modal-properties .props-modal-box').getBoundingClientRect();
    const footer = document.querySelector('#modal-properties .props-footer').getBoundingClientRect();
    return { width: box.width, height: box.height, footerTop: footer.top };
  `);
  const baseBox = await measureBox();

  // 3. Edit ID3v2 fields
  await evaluate(`
    $('props-tab-id3v2').click();
    const setVal = (id, val) => {
      const el = $(id);
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setVal('tag-title', 'Smoke Title — 東京');
    setVal('tag-artist', 'Smoke Artist');
    setVal('tag-album', 'Smoke Album');
    setVal('tag-comment', 'Smoke Comment');
    setVal('tag-rating', '5');
    setVal('tag-bpm', '124');
    $('tag-compilation').checked = true;
    $('tag-compilation').dispatchEvent(new Event('change', { bubbles: true }));
  `);
  const v2Box = await measureBox();
  assert.ok(Math.abs(v2Box.height - baseBox.height) <= 1 && Math.abs(v2Box.footerTop - baseBox.footerTop) <= 1, 'ID3v2 keeps consistent modal size');
  assert.equal(await evaluate("return $('props-tag-save-btn').disabled === false;"), true, 'Save enables on ID3v2 edit');

  // Check Unknown fields drawer also keeps consistent modal size
  await evaluate("$('tag-unknown-btn').click();");
  const unkBox = await measureBox();
  assert.ok(Math.abs(unkBox.height - baseBox.height) <= 1 && Math.abs(unkBox.footerTop - baseBox.footerTop) <= 1, 'Unknown drawer keeps consistent modal size');
  await evaluate("$('tag-unknown-close-btn').click();");

  // 4. Edit Lyrics
  await evaluate(`
    $('props-tab-lyrics').click();
    const ly = $('tag-lyrics');
    ly.value = 'Line one\\nLine two';
    ly.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  const lyricsBox = await measureBox();
  assert.ok(Math.abs(lyricsBox.height - baseBox.height) <= 1 && Math.abs(lyricsBox.footerTop - baseBox.footerTop) <= 1, 'Lyrics keeps consistent modal size');

  // 5. Verify ID3v1 constraints and edit ID3v1 title
  await evaluate("$('props-tab-id3v1').click();");
  const v1Box = await measureBox();
  assert.ok(Math.abs(v1Box.height - baseBox.height) <= 1 && Math.abs(v1Box.footerTop - baseBox.footerTop) <= 1, 'ID3v1 keeps consistent modal size');
  console.log('PASS Modal size and footer position remain consistent across all MP3 tabs');
  const v1State = await evaluate(`
    return {
      titleDisabled: $('tag-title').disabled,
      albumArtistDisabled: $('tag-album-artist').disabled,
      bpmDisabled: $('tag-bpm').disabled,
      compilationDisabled: $('tag-compilation').disabled,
      unknownHidden: $('tag-unknown-row').hidden
    };
  `);
  assert.equal(v1State.titleDisabled, false);
  assert.equal(v1State.albumArtistDisabled, true);
  assert.equal(v1State.bpmDisabled, true);
  assert.equal(v1State.compilationDisabled, true);
  assert.equal(v1State.unknownHidden, true);

  await evaluate(`
    $('tag-title').value = 'Smoke V1 Title';
    $('tag-title').dispatchEvent(new Event('input', { bubbles: true }));
  `);
  console.log('PASS ID3v2, Lyrics, and ID3v1 tabs enforce constraints and track edits');

  // 6. Switch to Basic tab and paste cover image
  await evaluate("$('props-tab-basic').click();");
  await evaluate("$('props-cover-paste-btn').click();");
  await until(() => evaluate(`
    const src = $('props-preview')?.getAttribute('src') || '';
    return src.startsWith('data:image/png;base64,') && !$('props-cover-save-btn').disabled && !$('props-cover-remove-btn').disabled;
  `), 'cover pasted into Basic preview');
  console.log('PASS Paste cover updates preview and enables Save/Remove cover actions');

  // 7. Cycle themes with tag editor open (cyberviewer -> gray -> light -> cyberviewer)
  for (const theme of ['gray', 'light', 'cyberviewer']) {
    await evaluate(`applyAppearanceTheme(${JSON.stringify(theme)}, '#00d4ff');`);
    const applied = await evaluate("return document.documentElement.getAttribute('data-theme') || 'cyberviewer';");
    assert.equal(applied, theme);
  }
  console.log('PASS MP3 tag editor switches cleanly across all three themes');

  // 8. Start playback, save tags + cover, verify playback pauses cleanly during save and resumes automatically afterward
  await evaluate(`
    window.CVVideo.element.loop = true;
    await window.CVVideo.toggle();
  `);
  await until(() => evaluate(`
    const el = window.CVVideo.element;
    return !el.paused && el.currentTime >= 0.4 && el.currentTime < 1.5;
  `), 'MP3 actively playing before save');
  const timeBeforeSave = await evaluate('return window.CVVideo.element.currentTime;');

  const duringSave = await evaluate(`
    $('props-tag-save-btn').click();
    const stateWhileSaving = {
      isSaving: window.CVMp3TagEditor.isSaving() === true,
      closeDisabled: $('props-close-btn').disabled === true,
      headerCloseDisabled: document.querySelector('#modal-properties .modal-close-btn').disabled === true,
      pausedDuringSave: window.CVVideo.element.paused === true,
      controlsShowingPlaying: $('video-controls').classList.contains('video-playing')
    };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    $('modal-properties').click();
    return {
      ...stateWhileSaving,
      propsOpen: $('modal-properties').classList.contains('active'),
      confirmOpen: $('modal-cyber-confirm').classList.contains('active')
    };
  `);
  assert.equal(duringSave.isSaving, true, 'isSaving() is true immediately on Save');
  assert.equal(duringSave.closeDisabled, true, 'Footer Close button disabled while saving');
  assert.equal(duringSave.headerCloseDisabled, true, 'Header X close button disabled while saving');
  assert.equal(duringSave.pausedDuringSave, true, 'Playback pauses cleanly during save');
  assert.equal(duringSave.controlsShowingPlaying, false, 'Play/Pause UI reflects paused state during save');
  assert.equal(duringSave.propsOpen, true, 'Properties remains open while saving');
  assert.equal(duringSave.confirmOpen, false, 'Discard confirmation does not open while saving');

  await until(() => evaluate(`
    return !window.CVMp3TagEditor.isSaving() &&
      $('props-tag-save-btn').disabled === true &&
      $('props-close-btn').disabled === false &&
      document.querySelector('#modal-properties .modal-close-btn').disabled === false;
  `), 'save completed and close controls re-enabled');
  console.log('PASS Properties close controls lock while saving without triggering Discard prompt');

  await until(() => evaluate(`
    const el = window.CVVideo.element;
    return !el.paused &&
      $('video-controls').classList.contains('video-playing') &&
      el.currentTime > ${Number(timeBeforeSave)} + 0.15;
  `), 'MP3 resumes playing automatically from saved position after tag write');
  await evaluate('window.CVVideo.element.pause(); window.CVVideo.element.loop = false;');
  console.log('PASS Playing MP3 pauses during tag write and resumes automatically afterward');
  await until(() => evaluate(`
    return $('audio-name-btn')?.textContent === 'Smoke Title — 東京' &&
      $('audio-tags')?.textContent === 'Smoke Artist · Smoke Album' &&
      $('audio-cover-btn')?.hidden === false &&
      ($('audio-cover')?.getAttribute('src') || '').startsWith('data:image/png;base64,');
  `), 'audio stage caption and cover updated live');

  const onDisk = await readMp3Tags(mp3Path);
  assert.equal(onDisk.id3v2.title, 'Smoke Title — 東京');
  assert.equal(onDisk.id3v2.artist, 'Smoke Artist');
  assert.equal(onDisk.id3v2.album, 'Smoke Album');
  assert.equal(onDisk.id3v2.comment, 'Smoke Comment');
  assert.equal(onDisk.id3v2.userRating, '5');
  assert.equal(onDisk.id3v2.bpm, '124');
  assert.equal(onDisk.id3v2.compilation, true);
  assert.equal(onDisk.id3v2.lyrics, 'Line one\nLine two');
  assert.equal(onDisk.id3v2.cover?.mime, 'image/png');
  assert.equal(onDisk.id3v1.present, true);
  assert.equal(onDisk.id3v1.title, 'Smoke V1 Title');

  const mm = await import('music-metadata');
  const parsed = await mm.parseFile(mp3Path, { duration: false });
  assert.equal(parsed.common.title, 'Smoke Title — 東京');
  assert.equal(parsed.common.picture?.[0]?.format, 'image/png');
  console.log('PASS Saved ID3v1, ID3v2, lyrics, and PNG cover verified on disk and live stage');

  // 9. Close modal, click #audio-tags subtitle to reopen Properties, then verify non-MP3 behavior
  await evaluate("closeModal('modal-properties');");
  await until(() => evaluate("return !$('modal-properties').classList.contains('active');"), 'properties closed');
  await evaluate("$('audio-tags').click();");
  await until(() => evaluate("return $('modal-properties').classList.contains('active') && $('modal-properties').dataset.mp3Editor === 'true';"), 'clicking #audio-tags opens MP3 properties');
  console.log('PASS Clicking #audio-tags subtitle opens Properties');

  await evaluate("closeModal('modal-properties');");
  await evaluate(`await openImagePath(${JSON.stringify(pngPath)});`);
  await until(() => evaluate("return state.images[state.current]?.loaded && state.images[state.current]?.file?.name === 'sample.png';"), 'image loaded');
  await evaluate('openPropertiesForCurrent();');
  await until(() => evaluate("return $('modal-properties').classList.contains('active') && $('props-name').textContent === 'sample.png';"), 'image properties opened');
  const imgProps = await evaluate(`
    return {
      mp3Attr: $('modal-properties').dataset.mp3Editor || '',
      tabsHidden: $('props-mp3-tabs').hidden,
      coverActionsHidden: $('props-cover-actions').hidden,
      saveHidden: $('props-tag-save-btn').hidden
    };
  `);
  assert.equal(imgProps.mp3Attr, '');
  assert.equal(imgProps.tabsHidden, true);
  assert.equal(imgProps.coverActionsHidden, true);
  assert.equal(imgProps.saveHidden, true);

  await evaluate("$('props-copy-name').click();");
  await until(() => evaluate("return window.__copiedClipboardText === 'sample.png';"), 'copy name on image');
  await evaluate("closeModal('modal-properties');");
  console.log('PASS Non-MP3 Properties hides tag editor and keeps Copy Name working');

  assert.equal(pageErrors.length, 0, 'Unexpected console errors: ' + pageErrors.join('; '));
  clearTimeout(watchdog);
  app.exit(0);
}).catch(error => {
  console.error(error);
  clearTimeout(watchdog);
  app.exit(1);
});
