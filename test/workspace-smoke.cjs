'use strict';
// Run through scripts/test-workspace.cjs, never against the user's app data.
const { app, BrowserWindow, dialog, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const dataDir = process.env.CV_WORKSPACE_TEST_DIR;
if (!dataDir || !path.basename(dataDir).startsWith('cyberviewer-workspace-test-')) throw new Error('Isolated test directory required');
const phase = process.env.CV_WORKSPACE_TEST_PHASE;
app.setPath('userData', dataDir);
app.setName('CyberViewer Workspace Test');
process.argv.push('--startup');
const files = ['one.png', 'two.png', 'three #ñ %.png'].map(name => path.join(dataDir, name));
const pngAt = (width, height, value = 255) => nativeImage.createFromBitmap(
  Buffer.alloc(width * height * 4, value), { width, height }
).toPNG();
if (phase === 'initial' || phase === 'history') {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ app: {
    language: 'es', restoreSession: false, closeChoiceMade: true, closeToTray: false,
    checkUpdatesOnStartup: false, toggleHotkey: 'disabled', sidebarOpen: false, contextMenuEnabled: false,
    autoBackup: { enabled: false }
  }, window: { width: 1100, height: 760, maximized: false } }));
}
require('../main');
if (phase === 'forward') return;

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function waitFor(callback, description, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await callback();
    if (value) return value;
    await delay(40);
  }
  throw new Error('Timed out: ' + description);
}
app.whenReady().then(async () => {
  const win = await waitFor(() => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('CyberViewer.html')), 'main window');
  const evaluate = body => win.webContents.executeJavaScript('(async () => {' + body + '})()');
  const loaded = () => waitFor(() => evaluate('return window.CVWorkspace?.ready && !window.CVWorkspace.busy && mainImg.complete && mainImg.naturalWidth > 0 && !state.transitioning;'), 'active image decoded').catch(async error => {
    console.error(await evaluate("return { active: window.CVWorkspace.model.activeId, tabs: window.CVWorkspace.model.tabs.length, src: mainImg.src, complete: mainImg.complete, width: mainImg.naturalWidth, transitioning: state.transitioning, editing: window.CVWorkspace.isEditing(), errors: document.body.className };"));
    throw error;
  });
  await waitFor(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace ready');
  if (phase === 'initial') {
    const bitmap = Buffer.alloc(120 * 80 * 4);
    for (let i = 0; i < bitmap.length; i += 4) {
      bitmap[i] = 100; bitmap[i + 1] = Math.floor(i / 4 / 120) * 3; bitmap[i + 2] = (i / 4 % 120) * 2; bitmap[i + 3] = 255;
    }
    const png = nativeImage.createFromBitmap(bitmap, { width: 120, height: 80 }).toPNG();
    for (const file of files) fs.writeFileSync(file, png);
    await evaluate('await window.CVWorkspace.openFiles(' + JSON.stringify(files.map(file => ({ path: file, name: path.basename(file), size: png.length }))) + ');');
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 3);
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 120);
    await waitFor(() => evaluate(`return ['one.png', 'two.png', 'three #ñ %.png'].every(name =>
      state.images.some(image => image.file.name === name));`), 'folder scan');

    fs.writeFileSync(files[0], pngAt(90, 60, 180));
    await evaluate("window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return mainImg.complete && mainImg.naturalWidth === 90 && !state.transitioning;'), 'clean external reload');
    assert.equal(await evaluate('return state.images[state.current].diskRevision;'), 1);
    assert.equal(await evaluate('return state.images[state.current].diskChanged;'), false);
    assert.equal(await evaluate('return mainImg.src.includes("t=1");'), true);

    await evaluate('await rotate(90);');
    fs.writeFileSync(files[0], pngAt(100, 50, 210));
    await evaluate("window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return state.images[state.current].diskChanged;'), 'pending-edit conflict');
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 90, 'an external change must not replace pending pixels');
    assert.equal(await evaluate('return state.hasChanges && state.images[state.current].diskConflictNotified;'), true);
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return mainImg.complete && mainImg.naturalWidth === 100 && !state.images[state.current].diskChanged;'), 'reload after discarding pending edits');

    fs.writeFileSync(files[0], png);
    await evaluate("window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return mainImg.complete && mainImg.naturalWidth === 120 && !state.transitioning;'), 'restore original fixture');
    await evaluate("await window.CVWorkspace.activate('tab-2');");
    await loaded();
    fs.writeFileSync(files[0], pngAt(70, 45, 160));
    await evaluate("await window.CVWorkspace.activate('tab-1');");
    await loaded();
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 70, 'tab activation checks external metadata before loading');
    fs.writeFileSync(files[0], png);
    await evaluate("window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return mainImg.complete && mainImg.naturalWidth === 120 && !state.transitioning;'), 'restore fixture after activation check');

    const originalOpenDialog = dialog.showOpenDialog;
    const dialogCalls = [];
    let dialogResult = { canceled: false, filePaths: [files[0]] };
    dialog.showOpenDialog = async (_window, options) => {
      dialogCalls.push(options);
      return dialogResult;
    };
    try {
      assert.deepEqual(await evaluate('return window.electronAPI.openFile();'), [files[0]]);
      assert.equal(dialogCalls[0].defaultPath, undefined, 'the first file dialog uses the system default');
      assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.lastOpenDir,
        dataDir, 'a selected file persists its directory');
      await evaluate('return window.electronAPI.openFile();');
      assert.equal(dialogCalls[1].defaultPath, dataDir, 'the next file dialog starts in the last directory');

      // Alt+O must reach the folder picker, not just the context menu.
      const altKeyCalls = dialogCalls.length;
      dialogResult = { canceled: true, filePaths: [] };
      assert.equal(await evaluate("return document.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', altKey: true, bubbles: true, cancelable: true }));"),
        false, 'Alt+O consumes the key');
      await waitFor(() => dialogCalls.length > altKeyCalls, 'Alt+O folder dialog');
      assert.deepEqual(dialogCalls[altKeyCalls].properties, ['openDirectory'], 'Alt+O opens the folder picker');
      assert.equal(dialogCalls[altKeyCalls].defaultPath, dataDir, 'Alt+O shares the remembered directory');

      const dialogFolder = path.join(dataDir, 'dialog-folder');
      fs.mkdirSync(dialogFolder);
      fs.copyFileSync(files[0], path.join(dialogFolder, 'folder-image.png'));
      dialogResult = { canceled: false, filePaths: [dialogFolder] };
      const folderCall = dialogCalls.length;
      const folderResult = await evaluate('return window.electronAPI.openFolder();');
      assert.equal(folderResult.ok, true, 'the folder dialog opens the selected directory');
      assert.equal(dialogCalls[folderCall].defaultPath, dataDir, 'the folder dialog shares the remembered directory');
      assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.lastOpenDir,
        dialogFolder, 'a selected folder becomes the remembered directory');

      dialogResult = { canceled: true, filePaths: [] };
      assert.equal(await evaluate('return window.electronAPI.openFile();'), null);
      assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.lastOpenDir,
        dialogFolder, 'canceling a dialog preserves the last directory');

      fs.renameSync(dialogFolder, dialogFolder + '-moved');
      dialogResult = { canceled: false, filePaths: [files[0]] };
      await evaluate('return window.electronAPI.openFile();');
      assert.equal(dialogCalls[dialogCalls.length - 1].defaultPath, undefined, 'a missing remembered directory falls back to the system default');
    } finally {
      dialog.showOpenDialog = originalOpenDialog;
    }

    await evaluate("$('btn-next').click();");
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), 'tab-1',
      'folder navigation must keep the current tab even when the target is already open');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs[1].image.file.name;'), 'two.png');
    assert.equal(await evaluate("return document.querySelectorAll('.image-tab-shell.duplicate').length;"), 2);
    assert.equal(await evaluate("return $('tab-1').getAttribute('aria-label').includes('Pestaña duplicada');"), true);
    assert.equal(await evaluate("state.settings.app.language='en'; CVI18n.setLanguage('en'); updateLanguage('en'); const translated=$('tab-1').getAttribute('aria-label').includes('Duplicate tab'); state.settings.app.language='es'; CVI18n.setLanguage('es'); updateLanguage('es'); return translated;"), true);
    assert.equal(await evaluate("return $('nav-container').classList.contains('nav-useless');"), false);
    assert.equal(await evaluate("return getComputedStyle(document.querySelector('.image-tab-shell.duplicate .image-tab-duplicate')).display;"), 'flex');
    fs.writeFileSync(path.join(dataDir, 'duplicate-tabs.png'), (await win.webContents.capturePage()).toPNG());
    assert.equal(await evaluate(`const workspace=window.CVWorkspace, active=workspace.model.active;
      const reference=workspace.model.tabs.find(tab=>tab!==active &&
        window.CVTabs.pathKey(tab.image.file.path)===window.CVTabs.pathKey(active.image.file.path));
      reference.view.hasChanges=true;
      const result=await saveWorkspaceImage({filePath:active.image.file.path,buffer:''});
      reference.view.hasChanges=false;
      return result.success===false;`), true, 'saving must respect pending edits in another tab for the same file');
    await evaluate('window.CVWorkspace.imageBound(window.CVWorkspace.model.active.image);');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 3,
      'binding a saved file must preserve other tabs showing that file');
    await evaluate("$('btn-prev').click();");
    await loaded();
    assert.equal(await evaluate("return document.querySelectorAll('.image-tab-shell.duplicate').length;"), 0);
    const smallPath = path.join(dataDir, 'capture-270x130.png');
    const largePath = path.join(dataDir, 'capture-2000x1200.png');
    for (const [file, width, height] of [[smallPath, 270, 130], [largePath, 2000, 1200]]) {
      fs.writeFileSync(file, nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, 255), { width, height }).toPNG());
      await evaluate('await window.CVWorkspace.openFiles([{ path: ' + JSON.stringify(file) + ', name: ' + JSON.stringify(path.basename(file)) + ', size: 0 }]);');
      await loaded();
      const view = await evaluate(`return { mode: state.viewMode, zoom: state.zoom, original: getOriginalZoom(),
        bounds: mainImg.getBoundingClientRect().toJSON(), viewport: viewerFitSize(), dpr: window.devicePixelRatio };`);
      if (width === 270) {
        assert.equal(view.mode, 'original', 'small capture opens at 1:1');
        assert.ok(Math.abs(view.zoom - view.original) < 1e-6);
        assert.ok(Math.abs(view.bounds.width * view.dpr - width) < 2, 'capture pixels map to screen pixels');
        await evaluate("$('btn-fit-hud').click();");
        assert.equal(await evaluate('return state.viewMode === "fit" && state.zoom > getOriginalZoom();'), true,
          'explicit Fit may enlarge a small capture');
      } else {
        assert.equal(view.mode, 'fit', 'large capture opens fitted');
        assert.ok(view.zoom < view.original);
        assert.ok(view.bounds.width <= view.viewport.vw + 1 && view.bounds.height <= view.viewport.vh + 1);
      }
      await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId]);');
      await loaded();
      assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 3);
    }
    await evaluate("await window.CVWorkspace.activate('tab-1');"); await loaded();
    await evaluate("state.settings.app.autoSaveRotation=false; state.viewMode = 'custom'; state.zoom = 1.75; state.panX = 31; state.panY = -22; applyTransform(false); await rotate(90);");
    assert.deepEqual(nativeImage.createFromPath(files[0]).getSize(), { width: 120, height: 80 });
    assert.equal(await evaluate("return state.currentRotation === 90 && state.hasChanges && !$('pending-actions').hidden && $('pending-actions').classList.contains('visible');"), true,
      'default rotation waits for confirmation without writing the file');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));");
    assert.equal(await evaluate("return state.currentRotation === 0 && !state.hasChanges && $('pending-actions').hidden;"), true,
      'Escape discards the rotation preview');
    await evaluate("openConfig(); $('cfg-auto-save-rotation').checked=true; saveConfigSettings({silent:true}); closeModal('modal-config');");
    assert.equal(await evaluate('return state.settings.app.autoSaveRotation;'), true, 'the Configuration toggle enables autosave');
    await evaluate("state.viewMode = 'custom'; state.zoom = 1.75; state.panX = 31; state.panY = -22; applyTransform(false); await rotate(90);");
    await loaded();
    assert.deepEqual(nativeImage.createFromPath(files[0]).getSize(), { width: 80, height: 120 });
    const rotatedBitmap = Buffer.alloc(80 * 120 * 4);
    for (let y = 0; y < 120; y++) {
      for (let x = 0; x < 80; x++) {
        const sourceOffset = ((79 - x) * 120 + y) * 4;
        rotatedBitmap.set(bitmap.subarray(sourceOffset, sourceOffset + 4), (y * 80 + x) * 4);
      }
    }
    assert.equal(nativeImage.createFromPath(files[0]).getBitmap().equals(rotatedBitmap), true,
      'a right-angle PNG rotation preserves every decoded pixel');
    assert.equal(await evaluate("return state.currentRotation === 0 && !state.hasChanges && $('pending-actions').hidden;"), true,
      'autosaved rotation commits and hides the confirmation control');
    await waitFor(() => evaluate('return !!state.images[state.current].diskFingerprint && !state.images[state.current].diskChanged;'), 'saved-file baseline');
    const savedRevision = await evaluate('return state.images[state.current].diskRevision;');
    await evaluate("window.dispatchEvent(new Event('focus'));");
    await delay(150);
    assert.equal(await evaluate('return state.images[state.current].diskRevision;'), savedRevision,
      'a local save must not be mistaken for an external change');
    assert.equal(await evaluate('return state.images[state.current].diskChanged;'), false);
    await evaluate("state.viewMode = 'custom'; state.zoom = 1.75; state.panX = 31; state.panY = -22; applyTransform(false); await window.CVWorkspace.activate('tab-2');");
    await loaded();
    let result = await evaluate('return { view: window.CVWorkspace.model.tabs[0].view, rotation: state.currentRotation };');
    assert.equal(result.view.zoom, 1.75); assert.equal(result.view.panX, 31); assert.equal(result.view.panY, -22);
    assert.equal(result.view.currentRotation, 0); assert.equal(result.rotation, 0);
    await evaluate("window.CVWorkspace.closeTabs(['tab-2']);");
    await loaded();
    await evaluate("await window.CVWorkspace.activate('tab-1');"); await loaded();
    await evaluate('window.CVWorkspace.reopen();');
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), 'tab-2');
    assert.deepEqual(await evaluate('return window.CVWorkspace.model.tabs.map(tab=>tab.image.file.name);'),
      ['one.png','two.png','three #ñ %.png'], 'Reopening places the tab immediately after the active tab');
    await evaluate("await window.CVWorkspace.activate('tab-1'); window.CVWorkspace.closeTabs(['tab-2']);"); await loaded();
    await evaluate("state.settings.app.tabsOpenNextToCurrent=false; window.CVWorkspace.reopen();"); await loaded();
    assert.deepEqual(await evaluate('return window.CVWorkspace.model.tabs.map(tab=>tab.image.file.name);'),
      ['one.png','three #ñ %.png','two.png'], 'Disabling next-to-current appends reopened tabs');
    await evaluate("state.settings.app.tabsOpenNextToCurrent=true;");
    await evaluate("window.CVWorkspace.model.move('tab-2', 'tab-1'); window.CVWorkspace.render();");
    await evaluate('await openImagePath(' + JSON.stringify(files[0].toUpperCase()) + ');');
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 4);
    assert.equal(await evaluate("return window.CVWorkspace.model.activeId !== 'tab-1' && state.currentRotation === 0;"), true,
      'reopening the same path creates an independent tab with its own view');
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3 && !window.CVWorkspace.busy;'), 'uppercase duplicate cleanup');
    await evaluate("await window.CVWorkspace.activate('tab-1');"); await loaded();
    assert.equal(await evaluate('return state.currentRotation;'), 0);
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 80);
    assert.equal(await evaluate('return state.panX;'), 31);

    // 150 background tabs must not create 150 full-resolution image elements.
    const bulkDir = path.join(dataDir, 'bulk'); fs.mkdirSync(bulkDir);
    const bulk = Array.from({ length: 150 }, (_, index) => ({ path: path.join(bulkDir, index + '.png'), name: index + '.png', size: png.length }));
    for (const file of bulk) fs.writeFileSync(file.path, png);
    await evaluate('await window.CVWorkspace.openFiles(' + JSON.stringify(bulk) + ', 0, { activate: false });');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 153);
    assert.equal(await evaluate("return document.querySelectorAll('#main-img').length;"), 1);
    await evaluate("$('image-tabs-list-btn').click(); $('tab-search').value = '149.png'; $('tab-search').dispatchEvent(new Event('input'));");
    assert.equal(await evaluate("return $('tab-switcher-list').querySelectorAll('.tab-switcher-item-open').length;"), 1);
    await evaluate("$('tab-switcher').hidden = true; window.CVWorkspace.closeTabs(window.CVWorkspace.model.tabs.filter(tab => tab.image.file.path.includes('bulk')).map(tab => tab.id));");
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 3);

    // A queued opening must not retarget a document operation in flight.
    await evaluate('window._editPromise = window.CVWorkspace.edit(() => new Promise(resolve => { window._releaseEdit = resolve; }));');
    await evaluate('await openImagePath(' + JSON.stringify(files[2]) + ', { afterEdit: true });');
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), 'tab-1');
    await evaluate('window._releaseEdit(); await window._editPromise;');
    await loaded();
    assert.equal(await evaluate(`return window.CVWorkspace.model.tabs.length === 4 &&
      window.CVWorkspace.model.active.image.file.path === ${JSON.stringify(files[2])};`), true,
      'a queued repeated open activates its independent tab');
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3 && !window.CVWorkspace.busy;'), 'queued duplicate cleanup');
    await evaluate("await window.CVWorkspace.activate('tab-3');"); await loaded();
    await evaluate("await window.CVWorkspace.activate('tab-2');"); await loaded();
    await evaluate("state.settings.app.autoSaveRotation=false; await rotate(90);");
    assert.deepEqual(nativeImage.createFromPath(files[1]).getSize(), { width: 120, height: 80 });
    await evaluate("$('btn-commit').click();"); await loaded();
    assert.deepEqual(nativeImage.createFromPath(files[1]).getSize(), { width: 80, height: 120 });
    assert.equal(await evaluate("return window.CVWorkspace.model.tabs.find(tab => tab.id === 'tab-1').view.currentRotation;"), 0);
    await evaluate("state.settings.app.autoSaveRotation=true; await rotate(-90);"); await loaded();
    assert.deepEqual(nativeImage.createFromPath(files[1]).getSize(), { width: 120, height: 80 });
    const restoredBitmap = nativeImage.createFromPath(files[1]).getBitmap();
    assert.equal(restoredBitmap.equals(bitmap), true,
      'an opposite autosaved rotation restores every decoded pixel');

    // File associations always forward to the resident window, even when an
    // obsolete multi-instance preference was saved by an older version.
    const oldSettings = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
    oldSettings.app.allowMultipleInstances = true;
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(oldSettings));
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [__filename, files[2]], {
        env: { ...process.env, CV_WORKSPACE_TEST_PHASE: 'forward' }, windowsHide: true, stdio: 'ignore'
      });
      child.on('error', reject);
      child.on('exit', status => status === 0 ? resolve() : reject(new Error('Forwarding launch failed: ' + status)));
    });
    await waitFor(() => evaluate(`return window.CVWorkspace.model.tabs.length === 4 &&
      window.CVWorkspace.model.activeId !== 'tab-3' &&
      window.CVWorkspace.model.active.image.file.path === ${JSON.stringify(files[2])};`), 'second-instance forwarding');
    await loaded();
    assert.equal(BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('CyberViewer.html')).length, 1);
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3 && !window.CVWorkspace.busy;'), 'forwarded duplicate cleanup');
    await evaluate("await window.CVWorkspace.activate('tab-2');");
    await loaded();
    await evaluate("await Promise.all(['tab-1', 'tab-2', 'tab-3', 'tab-1', 'tab-2'].map(id => window.CVWorkspace.activate(id)));");
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), 'tab-2');
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 120);
    await loaded();
    assert.deepEqual(nativeImage.createFromPath(files[1]).getSize(), { width: 120, height: 80 });
    assert.equal(await evaluate('return state.hasChanges;'), false);
    await evaluate('window._dialogPromise = window.CVWorkspace.dialog(() => new Promise(resolve => { window._releaseDialog = resolve; }));');
    await evaluate('await openImagePath(' + JSON.stringify(files[2]) + ');');
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), 'tab-2');
    await evaluate('window._releaseDialog(); await window._dialogPromise;');
    await loaded();
    assert.equal(await evaluate(`return window.CVWorkspace.model.tabs.length === 4 &&
      window.CVWorkspace.model.activeId !== 'tab-2' &&
      window.CVWorkspace.model.active.image.file.path === ${JSON.stringify(files[2])};`), true,
      'a dialog-blocked repeated open activates its independent tab afterward');
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3 && !window.CVWorkspace.busy;'), 'dialog duplicate cleanup');
    await evaluate("await window.CVWorkspace.activate('tab-2');"); await loaded();
    const originalBytes = fs.readFileSync(files[1]);
    const savedCopyPath = path.join(dataDir, 'saved-copy.png');
    const originalSaveDialog = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: savedCopyPath });
    try {
      await evaluate('await showSaveAsDialog();');
    } finally {
      dialog.showSaveDialog = originalSaveDialog;
    }
    assert.deepEqual(fs.readFileSync(savedCopyPath), originalBytes);
    await waitFor(() => evaluate(`return window.CVWorkspace.model.tabs.length === 4 && !window.CVWorkspace.busy &&
      window.CVWorkspace.model.active.image.file.path === ${JSON.stringify(savedCopyPath)};`), 'saved copy tab');
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3 && !window.CVWorkspace.busy;'), 'saved copy cleanup');

    await evaluate("await window.CVWorkspace.activate('tab-1');"); await loaded();
    const repeatedOpen = await evaluate(`const original = window.CVWorkspace.model.tabs.find(tab => tab.id === 'tab-1');
      await window.CVWorkspace.openPath(${JSON.stringify(files[0])});
      const active = window.CVWorkspace.model.active;
      return { count: window.CVWorkspace.model.tabs.length, activeId: active.id,
        independent: active.image !== original.image,
        besideOriginal: window.CVWorkspace.model.tabs[window.CVWorkspace.model.tabs.indexOf(original) + 1] === active };`);
    assert.equal(repeatedOpen.count, 4, 'opening the same file again creates another tab by default');
    assert.equal(repeatedOpen.independent, true, 'the repeated open has an independent image document');
    assert.equal(repeatedOpen.besideOriginal, true, 'the repeated open lands beside the active tab');
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3 && !window.CVWorkspace.busy;'), 'repeated tab cleanup');

    await evaluate("await window.CVWorkspace.activate('tab-1');"); await loaded();
    await evaluate(`window.CVWorkspace.dropFiles([{ path: ${JSON.stringify(files[1])},
      name: 'two.png', size: 0, type: '' }]);`);
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 4 && !window.CVWorkspace.busy;'), 'dropped duplicate tab');
    assert.equal(await evaluate(`const active = window.CVWorkspace.model.active;
      const original = window.CVWorkspace.model.tabs.find(tab => tab.id === 'tab-2');
      return active.image.file.path === original.image.file.path && active.image !== original.image;`), true,
      'dropping an open file creates an independent tab by default');
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3 && !window.CVWorkspace.busy;'), 'dropped tab cleanup');

    await evaluate("state.settings.app.reuseOpenPath = true; await window.CVWorkspace.activate('tab-1');" +
      `await window.CVWorkspace.openPath(${JSON.stringify(files[0])}); state.settings.app.reuseOpenPath = false;`);
    assert.equal(await evaluate("return window.CVWorkspace.model.tabs.length === 3 && window.CVWorkspace.model.activeId === 'tab-1';"),
      true, 'the optional reuse setting returns to the existing tab');
    await evaluate("await window.CVWorkspace.activate('tab-2');"); await loaded();

    const finishCopy = async expectedSize => {
      await waitFor(() => evaluate('return !window.CVWorkspace.busy && window.CVWorkspace.model.tabs.length === 4;'), 'copy tab');
      await loaded();
      const copy = await evaluate('return window.CVWorkspace.model.active.image.file.path;');
      assert.notEqual(copy, files[1], 'the edit copy is active before cleanup');
      assert.deepEqual(nativeImage.createFromPath(copy).getSize(), expectedSize);
      await evaluate('closeImage();');
      await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3 && !window.CVWorkspace.busy;'), 'copy tab cleanup');
      await evaluate("await window.CVWorkspace.activate('tab-2');"); await loaded();
    };
    await evaluate('await flipImage("h");');
    await finishCopy({ width: 120, height: 80 });
    await evaluate("openResizeModal(); $('resize-width').value = '60'; $('resize-height').value = '40'; $('cfg-resize-copy').checked = true; updateResizeSaveEnabled(state.images[state.current]); $('btn-confirm-resize').click();");
    await finishCopy({ width: 60, height: 40 });
    await evaluate("openAdjustModal(); $('adj-brightness').value = '30'; $('adj-brightness').dispatchEvent(new Event('input')); $('cfg-adjust-copy').checked = true; $('btn-confirm-adjust').click();");
    await finishCopy({ width: 120, height: 80 });
    await evaluate('startCrop();');
    await waitFor(() => evaluate('return state.isCropping && cropState.active && cropState.imgRealRect?.w > 0;'), 'crop geometry');
    await evaluate("cropState.x = cropState.imgRealRect.x; cropState.y = cropState.imgRealRect.y; cropState.w = cropState.imgRealRect.w / 2; cropState.h = cropState.imgRealRect.h / 2; updateCropUI(); $('cfg-crop-copy').checked = true; $('btn-crop-confirm').click();");
    await finishCopy({ width: 60, height: 40 });
    await evaluate("startCrop(); exitCropMode(); await window.CVWorkspace.activate('tab-3');"); await loaded();
    await delay(300);
    assert.equal(await evaluate('return state.isCropping;'), false);

    await evaluate('state.settings.app.favorites = ' + JSON.stringify([files[1], files[2]]) + '; await toggleFavoritesView();');
    await loaded();
    assert.equal(await evaluate('return state.showingFavs;'), true);
    assert.equal(await evaluate('return state.images.length;'), 2);
    assert.equal(await evaluate(`return window.CVWorkspace.model.tabs.length === 4 &&
      window.CVWorkspace.model.active.image !== window.CVWorkspace.model.tabs.find(tab => tab.id === 'tab-2').image;`), true,
      'opening the first favorite creates an independent tab when that file is already open');
    const favToggleOn = await evaluate(`return { pressed: $('btn-toggle-favs').getAttribute('aria-pressed'),
      active: $('btn-toggle-favs').classList.contains('active'),
      label: $('btn-toggle-favs').getAttribute('aria-label'),
      expected: CVI18n.t('sidebar_show_full_gallery') };`);
    assert.deepEqual(favToggleOn, {
      pressed: 'true', active: true, label: favToggleOn.expected, expected: favToggleOn.expected
    }, 'the titlebar Favorites toggle reflects the active favorites view');
    const favToggleThemes = await evaluate(`const results = {};
      for (const theme of ['cyberviewer', 'gray', 'light']) {
        applyAppearanceTheme(theme, '#00d4ff');
        await new Promise(resolve => setTimeout(resolve, 360));
        const style = getComputedStyle($('btn-toggle-favs'));
        const tabStar = document.querySelector('.image-tab-shell.active .image-tab-media-icon[data-media-type="star"]');
        results[theme] = { color: style.color, background: style.backgroundColor,
          fill: getComputedStyle(document.querySelector('#btn-toggle-favs .win-ico')).fill,
          tabStarColor: tabStar ? getComputedStyle(tabStar).color : '',
          tabStarFill: tabStar?.querySelector('.menu-ico') ? getComputedStyle(tabStar.querySelector('.menu-ico')).fill : '' };
      }
      applyAppearanceTheme('cyberviewer', '#00d4ff');
      return results;`);
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      assert.equal(favToggleThemes[theme].fill, favToggleThemes[theme].color,
        `the active titlebar Favorites star fills with its themed ink (${theme})`);
      assert.equal(favToggleThemes[theme].tabStarColor, favToggleThemes[theme].color,
        `the Favorites tab star uses the themed star ink (${theme})`);
      assert.equal(favToggleThemes[theme].tabStarFill, favToggleThemes[theme].color,
        `the Favorites tab star fills with its themed ink (${theme})`);
      assert.notEqual(favToggleThemes[theme].background, 'rgba(0, 0, 0, 0)',
        `the active titlebar Favorites toggle has a themed background (${theme})`);
    }
    assert.notEqual(favToggleThemes.cyberviewer.color, favToggleThemes.gray.color);
    assert.notEqual(favToggleThemes.gray.color, favToggleThemes.light.color);
    const favTabStar = await evaluate(`const active = window.CVWorkspace.model.active;
      const icon = document.querySelector('.image-tab-shell[data-tab-id="' + active.id + '"] .image-tab-media-icon');
      $('tab-switcher').hidden = true; $('image-tabs-list-btn').click();
      const row = document.querySelector('.tab-switcher-item.active .tab-switcher-item-icon');
      const result = {
        tabType: icon?.dataset.mediaType, tabVisible: icon ? !icon.hidden : false, tabSvg: !!icon?.querySelector('svg'),
        switcherType: row?.dataset.mediaType, switcherVisible: row ? !row.hidden : false, switcherSvg: !!row?.querySelector('svg')
      };
      window.CVWorkspace.closeSwitcher();
      const beforeSetting = state.settings.app.showTabMediaIcons;
      state.settings.app.showTabMediaIcons = false;
      window.CVWorkspace.render();
      const otherIcon = document.querySelector('.image-tab-shell:not(.active) .image-tab-media-icon');
      $('image-tabs-list-btn').click();
      const hiddenRow = document.querySelector('.tab-switcher-item.active .tab-switcher-item-icon');
      result.hiddenSetting = { tabStar: icon.hidden, otherMedia: otherIcon?.hidden, switcherStar: hiddenRow?.hidden };
      window.CVWorkspace.closeSwitcher();
      state.settings.app.showTabMediaIcons = beforeSetting;
      window.CVWorkspace.render();
      return result;`);
    assert.equal(favTabStar.tabType, 'star', 'the Favorites tab uses the star media type');
    assert.equal(favTabStar.tabVisible && favTabStar.tabSvg, true, 'the Favorites tab renders a visible star icon');
    assert.equal(favTabStar.switcherType, 'star', 'the tab switcher marks the Favorites tab with a star');
    assert.equal(favTabStar.switcherVisible && favTabStar.switcherSvg, true, 'the tab switcher renders the Favorites star');
    assert.deepEqual(favTabStar.hiddenSetting, { tabStar: false, otherMedia: true, switcherStar: false },
      'the Favorites star stays visible when media type icons are hidden');
    await evaluate('await toggleFavoritesView();'); await loaded();
    assert.equal(await evaluate('return state.showingFavs;'), false);
    const favoriteExit = await evaluate(`return { tabs: window.CVWorkspace.model.tabs.length,
      activeId: window.CVWorkspace.model.activeId,
      activePath: window.CVWorkspace.model.active?.image?.file?.path,
      favoritesTabs: window.CVWorkspace.model.tabs.filter(tab => tab.source === 'favorites').length,
      pressed: $('btn-toggle-favs').getAttribute('aria-pressed'),
      active: $('btn-toggle-favs').classList.contains('active'),
      label: $('btn-toggle-favs').getAttribute('aria-label'),
      expected: CVI18n.t('sidebar_show_favorites') };`);
    assert.deepEqual(favoriteExit, {
      tabs: 3, activeId: 'tab-3', activePath: files[2], favoritesTabs: 0,
      pressed: 'false', active: false, label: favoriteExit.expected, expected: favoriteExit.expected
    }, 'leaving Favorites returns to the same folder image and closes the temporary view tab');

    // Opening Home after leaving Favorites never inherits the empty sidebar
    // left by the panel; returning to the folder tab restores its own state.
    await evaluate("setSidebarOpen(true, { scan: false });");
    const originBeforeHome = await evaluate("return { tabId: window.CVWorkspace.model.activeId, saved: window.CVWorkspace.model.active.sidebarOpen };");
    assert.equal(originBeforeHome.saved, true, 'the folder tab records its open sidebar before Home');
    await evaluate("$('image-tabs-open').click();");
    await waitFor(() => evaluate('return window.CVWorkspace.model.active?.welcome === true;'), 'plus opens Home for the sidebar check');
    const homeId = await evaluate('return window.CVWorkspace.model.activeId;');
    await waitFor(() => evaluate(`return !state.sidebarOpen && !document.body.classList.contains('sidebar-open') &&
      $('sidebar').getBoundingClientRect().width < 1;`), 'Home collapses the sidebar completely');
    assert.equal(await evaluate("return window.CVWorkspace.model.tabs.find(tab => tab.id === " + JSON.stringify(originBeforeHome.tabId) + ").sidebarOpen;"), true,
      'Home leaves the outgoing tab saved sidebar state untouched');
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(originBeforeHome.tabId) + ');');
    await loaded();
    await waitFor(() => evaluate("return state.sidebarOpen && document.body.classList.contains('sidebar-open');"),
      'returning from Home restores the folder sidebar state');
    await evaluate('window.CVWorkspace.closeTabs([' + JSON.stringify(homeId) + ']);');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3;'), 'Home tab closes after the sidebar check');

    // With per-tab sidebar state off, Home still hides the panel and hands the
    // previous global state back when a folder tab becomes active again.
    await evaluate("state.settings.app.sidebarStatePerTab = false; setSidebarOpen(true, { scan: false });");
    await evaluate("$('image-tabs-open').click();");
    await waitFor(() => evaluate("return window.CVWorkspace.model.active?.welcome === true && !state.sidebarOpen && !document.body.classList.contains('sidebar-open');"),
      'Home hides the global sidebar');
    const globalHomeId = await evaluate('return window.CVWorkspace.model.activeId;');
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(originBeforeHome.tabId) + ');');
    await loaded();
    await waitFor(() => evaluate("return state.sidebarOpen && document.body.classList.contains('sidebar-open');"),
      'leaving Home restores the global sidebar state');
    await evaluate('window.CVWorkspace.closeTabs([' + JSON.stringify(globalHomeId) + ']);');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 3;'), 'global Home tab closes');
    await evaluate("state.settings.app.sidebarStatePerTab = true; setSidebarOpen(true, { scan: false });");

    await evaluate("openConfig(); $('cfg-restore-session').click();");
    await waitFor(() => evaluate('return state.settings.app.restoreSession === true;'), 'session preference autosave');
    await evaluate("closeModal('modal-config');");
    await evaluate("const bytes = Uint8Array.from(atob('" + png.toString('base64') + "'), value => value.charCodeAt(0)); await insertPastedImage(new Blob([bytes], { type: 'image/png' }));");
    await loaded();
    const pastedTabId = await evaluate('return window.CVWorkspace.model.activeId;');
    for (const [id, open] of [['tab-1', true], ['tab-2', false], ['tab-3', true], [pastedTabId, false]]) {
      await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(id) + ');');
      await loaded();
      await evaluate('setSidebarOpen(' + open + ', { scan: false });');
    }
    assert.equal(await evaluate('return await window.CVWorkspace.flush();'), true);
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'session.json'), 'utf8'));
    assert.equal(saved.tabs.length, 4);
    assert.ok(saved.tabs.find(tab => !tab.path).draftId);
    assert.equal(saved.tabs.find(tab => tab.id === 'tab-1').view.currentRotation, 0);
    assert.deepEqual(Object.fromEntries(saved.tabs.map(tab => [tab.id, tab.sidebarOpen])), {
      'tab-1': true, 'tab-2': false, 'tab-3': true, [pastedTabId]: false
    });
    fs.writeFileSync(path.join(dataDir, 'expected-session.json'), JSON.stringify(saved));
    console.log('PASS initial: independent views/edits, 153 tabs/search, close/reopen/reorder, single-instance forwarding, rapid switches, save conflicts, rotation/flip/resize/adjust/crop, favorites, clipboard session');
  } else if (phase === 'sidebar-manual') {
    await loaded();
    const manualSidebar = await evaluate(`const tab = window.CVWorkspace.model.active;
      return {
        activeId: tab.id,
        open: state.sidebarOpen,
        saved: tab.sidebarOpen,
        marked: document.querySelector('.image-tab-shell[data-tab-id="' + tab.id + '"]')?.classList.contains('sidebar-open')
      };`);
    assert.deepEqual(manualSidebar, { activeId: 'tab-1', open: false, saved: false, marked: false },
      'a manual launch stays closed even when the restored active tab was saved open');
    win.close();
    await waitFor(() => win.isDestroyed(), 'manual-launch sidebar check closes');
    console.log('PASS sidebar manual launch: restored open state does not reopen the panel');
  } else if (phase === 'restore') {
    await loaded();
    const expected = JSON.parse(fs.readFileSync(path.join(dataDir, 'expected-session.json'), 'utf8'));
    assert.deepEqual(await evaluate('return window.CVWorkspace.model.tabs.map(tab => tab.id);'), expected.tabs.map(tab => tab.id));
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), expected.activeId);
    assert.equal(await evaluate('return window.CVWorkspace.model.active.image.fromClipboard;'), true);
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 120);
    const startupSidebar = await evaluate(`return {
      open: state.sidebarOpen,
      tabs: window.CVWorkspace.model.tabs.map(tab => ({
        id: tab.id,
        saved: tab.sidebarOpen,
        marked: document.querySelector('.image-tab-shell[data-tab-id="' + tab.id + '"]')?.classList.contains('sidebar-open')
      }))
    };`);
    assert.equal(startupSidebar.open, false, 'the restored active tab controls the sidebar before any manual activation');
    assert.deepEqual(startupSidebar.tabs, expected.tabs.map(tab => ({
      id: tab.id, saved: tab.sidebarOpen, marked: tab.sidebarOpen
    })), 'every restored tab marker matches its saved sidebar state immediately');
    await evaluate("await window.CVWorkspace.activate('tab-1');"); await loaded();
    assert.equal(await evaluate('return state.currentRotation;'), 0);
    assert.equal(await evaluate('return state.sidebarOpen;'), true, 'activating a restored open-sidebar tab applies its panel state');
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 80);
    assert.equal(await evaluate('return state.zoom;'), 1.75);
    assert.equal(await evaluate('return state.panX;'), 31);
    assert.equal(await evaluate('return state.panY;'), -22);
    await evaluate("await window.CVWorkspace.activate('tab-3');");
    await waitFor(() => evaluate("return document.body.classList.contains('image-error');"), 'missing file error');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 4);
    assert.equal(await evaluate("return $('btn-relocate-tab').hidden;"), false);
    await evaluate("await window.CVWorkspace.relocate('tab-3', " + JSON.stringify(path.join(dataDir, 'three-moved.png')) + ');'); await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.activeId;'), 'tab-3');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 4);

    // Hiding to tray unloads pixels, preserving all tabs and pending state.
    await evaluate('window.CVWorkspace.suspend();');
    assert.equal(await evaluate("return mainImg.getAttribute('src');"), null);
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 4);
    await evaluate('window.CVWorkspace.resume();'); await loaded();
    await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
    const footerTips = () => evaluate("return ['footer-size', 'footer-weight', 'footer-zoom'].map(id => {" +
      "const el = $(id); const after = getComputedStyle(el, '::after'); return { text: el.dataset.tooltip, height: parseFloat(after.height) }; });");
    const spanishTips = await footerTips();
    assert.deepEqual(spanishTips.map(tip => tip.text), [
      'Dimensiones en píxeles ⋅ Clic para Propiedades',
      'Tamaño en disco ⋅ Clic para Propiedades',
      'Nivel de escala ⋅ 100% = 1:1'
    ]);
    // Short footer tooltips stay on one line: the base tooltip may wrap, but
    // only when the text cannot fit (a single 11px line with padding is < 34px).
    assert.ok(spanishTips.every(tip => tip.height < 34), JSON.stringify(spanishTips));
    assert.equal(await evaluate("return $('img-dims').textContent;"), '120 × 80');
    const spanish = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dataDir, 'tabs-es.png'), spanish.toPNG());
    await evaluate("state.settings.app.language = 'en'; CVI18n.setLanguage('en'); updateLanguage('en');");
    await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
    const englishTips = await footerTips();
    assert.deepEqual(englishTips.map(tip => tip.text), [
      'Dimensions in pixels ⋅ Click for Properties',
      'Size on disk ⋅ Click for Properties',
      'Scale level ⋅ 100% = 1:1'
    ]);
    assert.ok(englishTips.every(tip => tip.height < 34));
    const english = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dataDir, 'tabs-en.png'), english.toPNG());

    await evaluate("openConfig(); $('cfg-restore-session').click();");
    await waitFor(() => evaluate('return state.settings.app.restoreSession === false;'), 'disable session preference');
    await evaluate("closeModal('modal-config'); await window.CVWorkspace.flush();");
    assert.equal(fs.existsSync(path.join(dataDir, 'session.json')), false);
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(expected.activeId) + ');'); await loaded();
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 120);
    await evaluate('closeImage();');
    assert.equal(await evaluate("return $('modal-cyber-confirm').classList.contains('active');"), true);
    await evaluate("$('btn-confirm-cancel').click();");
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 4);
    win.close();
    await waitFor(() => evaluate("return $('modal-cyber-confirm').classList.contains('active');"), 'quit confirmation');
    await evaluate("$('btn-confirm-cancel').click();");
    assert.equal(win.isDestroyed(), false);
    console.log('PASS restore: actual restart, saved rotation/viewport, missing-file relocation, tray unloading, EN/ES screenshots, disable without data loss, close/quit cancellation');
  } else if (phase === 'overflow') {
    await loaded();
    if (!win.isVisible()) win.show();
    await waitFor(() => win.isVisible(), 'overflow window visible');
    await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
    const position = await evaluate(`const list = $('image-tab-list');
      const active = list.querySelector('.image-tab-shell.active');
      const viewport = list.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      return { count: window.CVWorkspace.model.tabs.length, activeId: window.CVWorkspace.model.activeId,
        scrollLeft: list.scrollLeft, viewport: viewport.toJSON(), tab: tab.toJSON() };`);
    assert.equal(position.count, 40);
    assert.equal(position.activeId, 'tab-40');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.find(tab => tab.id === "tab-1").sidebarOpen;'), null,
      'legacy tabs keep an unrecorded sidebar state for dynamic inheritance');
    await evaluate('setSidebarOpen(true, { scan: false }); await window.CVWorkspace.activate("tab-1");');
    await loaded();
    assert.equal(await evaluate('return state.sidebarOpen && window.CVWorkspace.model.active.sidebarOpen === true;'), true,
      'a legacy tab inherits the current open sidebar instead of the startup preference');
    await evaluate('setSidebarOpen(false, { scan: false }); await window.CVWorkspace.activate("tab-2");');
    await loaded();
    assert.equal(await evaluate('return !state.sidebarOpen && window.CVWorkspace.model.active.sidebarOpen === false;'), true,
      'a legacy tab also inherits a subsequently closed sidebar');
    await evaluate('await window.CVWorkspace.activate("tab-40");');
    await loaded();
    await evaluate('setSidebarOpen(false, { scan: false });');
    assert.equal(await evaluate(`const tabs=window.CVWorkspace.model.tabs;
      return tabs[0].image.file.path===tabs[38].image.file.path && tabs[0].image!==tabs[38].image &&
        document.querySelectorAll('.image-tab-shell.duplicate').length===2 &&
        $('tab-39').getAttribute('aria-label').includes(CVI18n.pack().tabs_also_open);`), true,
    'session restore retains independent tabs for the same local file');
    assert.ok(position.tab.left >= position.viewport.left - 1 && position.tab.right <= position.viewport.right + 1,
      'restored active tab should be visible in the tab strip: ' + JSON.stringify(position));
    const afterResize = await evaluate(`const list = $('image-tab-list');
      list.scrollLeft = 0;
      window.dispatchEvent(new Event('resize'));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const viewport = list.getBoundingClientRect();
      const tab = list.querySelector('.image-tab-shell.active').getBoundingClientRect();
      return { scrollLeft: list.scrollLeft, viewport: viewport.toJSON(), tab: tab.toJSON() };`);
    assert.ok(afterResize.tab.left >= afterResize.viewport.left - 1 && afterResize.tab.right <= afterResize.viewport.right + 1,
      'active tab should be visible after the strip is laid out again: ' + JSON.stringify(afterResize));
    await evaluate("const list = $('image-tab-list'); list.scrollLeft = 0; list.dispatchEvent(new Event('scroll'));");
    await waitFor(() => evaluate(`const list = $('image-tab-list');
      return !list.classList.contains('tab-fade-left') && list.classList.contains('tab-fade-right');`),
      'right edge fades at the start of the overflowing strip');
    await evaluate("const list = $('image-tab-list'); list.scrollLeft = 120; list.dispatchEvent(new Event('scroll'));");
    await waitFor(() => evaluate(`const list = $('image-tab-list');
      return list.classList.contains('tab-fade-left') && list.classList.contains('tab-fade-right');`),
      'both edges fade while tabs are clipped on both sides');
    const fadeMask = await evaluate("const list = $('image-tab-list'); return getComputedStyle(list).maskImage || getComputedStyle(list).webkitMaskImage;");
    assert.match(String(fadeMask), /linear-gradient/, 'the fade uses a real CSS mask');
    await evaluate("const list = $('image-tab-list'); list.scrollLeft = list.scrollWidth; list.dispatchEvent(new Event('scroll'));");
    await waitFor(() => evaluate(`const list = $('image-tab-list');
      return list.classList.contains('tab-fade-left') && !list.classList.contains('tab-fade-right');`),
      'left edge fades at the end of the overflowing strip');
    console.log('PASS overflow: active tab remains visible after restoring 40 tabs and resizing');

    const wheelMotion = await evaluate(`return new Promise(resolve => {
      const list = $('image-tab-list');
      list.scrollLeft = 0;
      const samples = [list.scrollLeft];
      const event = new WheelEvent('wheel', { deltaY: 120, deltaMode: 0, cancelable: true, bubbles: true });
      list.dispatchEvent(event);
      const started = performance.now();
      const sample = () => {
        samples.push(list.scrollLeft);
        if (performance.now() - started < 220) requestAnimationFrame(sample);
        else resolve({ prevented: event.defaultPrevented, samples, final: list.scrollLeft });
      };
      requestAnimationFrame(sample);
    });`);
    assert.equal(wheelMotion.prevented, true, 'horizontal tab scrolling owns the wheel gesture');
    assert.ok(wheelMotion.final > 50, 'pixel wheel delta moves the strip toward its target: ' + wheelMotion.final);
    assert.ok(new Set(wheelMotion.samples.map(value => Math.round(value))).size >= 3,
      'wheel scrolling advances through intermediate positions: ' + JSON.stringify(wheelMotion.samples));
    await waitFor(() => evaluate("return $('image-tab-list').scrollLeft === 120;"), 'pixel wheel scroll settles');
    assert.equal(await evaluate(`const list = $('image-tab-list'); list.scrollLeft = 0;
      const event = new WheelEvent('wheel', { deltaY: 1, deltaMode: 1, cancelable: true, bubbles: true });
      list.dispatchEvent(event); return event.defaultPrevented;`), true, 'line wheel delta is normalized');
    await waitFor(() => evaluate("return $('image-tab-list').scrollLeft === 40;"), 'line wheel scroll settles');
    const ctrlWheel = await evaluate(`const list = $('image-tab-list'); const before = list.scrollLeft;
      const event = new WheelEvent('wheel', { deltaY: 120, deltaMode: 0, ctrlKey: true, cancelable: true, bubbles: true });
      list.dispatchEvent(event); return { prevented: event.defaultPrevented, before, after: list.scrollLeft };`);
    assert.equal(ctrlWheel.prevented, false, 'Ctrl+wheel remains available to the browser');
    assert.equal(ctrlWheel.after, ctrlWheel.before, 'Ctrl+wheel does not move the tab strip');
    await evaluate("window.dispatchEvent(new Event('resize'));");
    console.log('PASS tab strip wheel scrolling is smooth, normalized, and preserves Ctrl+wheel');

    await waitFor(() => evaluate("return $('titlebar-filename').textContent === 'overflow-40.png';"),
      'title bar reflects the restored active file');
    const overflowPath = path.join(dataDir, 'overflow-40.png');
    const titleRegion = await evaluate("const el = $('titlebar-filename'); return {" +
      "tag: el.tagName, region: getComputedStyle(el).getPropertyValue('-webkit-app-region')," +
      "name: el.textContent, tooltip: el.dataset.tooltip, cursor: getComputedStyle(el).cursor };");
    assert.equal(titleRegion.tag, 'DIV');
    assert.equal(titleRegion.region, 'drag');
    assert.equal(titleRegion.name, 'overflow-40.png');
    assert.equal(titleRegion.tooltip, overflowPath, 'title tooltip carries the full path');
    assert.equal(titleRegion.cursor, 'default');
    const clippedTitle = await evaluate(`const el = $('titlebar-filename');
      el.style.maxWidth = '60px';
      const base = el.querySelector('.titlebar-filename-base');
      return { clipped: base.scrollWidth > base.clientWidth + 1,
        title: el.getBoundingClientRect().toJSON() };`);
    assert.equal(clippedTitle.clipped, true);
    await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
    await waitFor(() => evaluate("return $('titlebar-filename').dataset.tooltip === " + JSON.stringify(overflowPath) + ";"),
      'full path tooltip remains available after layout');
    const pointer = await evaluate('return window.electronAPI.getPointerInWindow();');
    assert.ok(Number.isFinite(pointer.x) && Number.isFinite(pointer.y),
      'native cursor coordinates should be available independently of title hover events');
    await waitFor(() => evaluate('return !restorePointerPending && Date.now() >= ttRestoreSuppressUntil;'),
      'restore pointer guard and tooltip suppression finished');
    assert.equal(await evaluate('return !!titlebarTooltipPoll;'), true);
    await evaluate('stopTitlebarTooltipMonitor();');
    await waitFor(() => evaluate('return !titlebarTooltipPending;'), 'title tooltip pointer probe settled');
    await waitFor(() => evaluate(`updateTitlebarTooltipFromPointer(${JSON.stringify({
      x: clippedTitle.title.x + clippedTitle.title.width / 2,
      y: clippedTitle.title.y + clippedTitle.title.height / 2, focused: true
    })});
      return ttAnchor === $('titlebar-filename') && !$('titlebar-tooltip')?.hidden;`),
      'full path tooltip is shown over the clipped title');
    const shown = await evaluate(`return { text: $('titlebar-tooltip')?.querySelector('.tt-label')?.textContent,
      visible: !$('titlebar-tooltip')?.hidden, anchor: ttAnchor?.id };`);
    assert.deepEqual(shown, { text: overflowPath, visible: true, anchor: 'titlebar-filename' });
    await waitFor(() => evaluate("return $('titlebar-tooltip').classList.contains('is-visible') && getComputedStyle($('titlebar-tooltip')).opacity === '1';"),
      'full filename card is painted');
    fs.writeFileSync(path.join(dataDir, 'title-tooltip.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate('updateTitlebarTooltipFromPointer({ x: -1, y: -1, focused: true });');
    assert.equal(await evaluate("return $('titlebar-tooltip').hidden;"), true);
    await evaluate(`$('titlebar-filename').style.maxWidth = '';`);
    await waitFor(() => evaluate("return $('titlebar-filename').dataset.tooltip === " + JSON.stringify(overflowPath) + ";"),
      'full path tooltip remains when the filename fits again');
    await evaluate("$('footer-size').click();");
    await waitFor(() => evaluate("return $('modal-properties').classList.contains('active');"),
      'footer still opens Properties');
    assert.equal(await evaluate("const button = $('props-close-btn'); return !button.hasAttribute('data-tooltip') && !button.hasAttribute('title');"), true,
      'Properties Close has no redundant tooltip');
    await evaluate("closeModal('modal-properties');");
    assert.equal(await evaluate("return !$('titlebar-properties-btn') && !!$('btn-toggle-favs') && $('btn-toggle-favs').closest('#topbar') !== null && !$('sidebar-folder').contains($('btn-toggle-favs'));"), true,
      'the titlebar Properties button is gone and the Favorites toggle lives in the titlebar');
    console.log('PASS title bar: document title uses the native drag region; Properties remain accessible from the footer and the Favorites toggle replaces Properties in the titlebar');

    await waitFor(() => evaluate('return !restorePointerPending && Date.now() >= ttRestoreSuppressUntil;'),
      'restore pointer guard finished (Config tooltip)');
    await evaluate("$('btn-config').focus(); $('btn-config').click();");
    await waitFor(() => evaluate("return $('modal-config').classList.contains('active');"), 'Settings opens for the tooltip check');
    assert.equal(await evaluate(`const tip = $('titlebar-tooltip');
      return (!tip || (tip.hidden && !tip.classList.contains('is-visible'))) && ttAnchor === null;`), true,
    'opening Settings hides any visible title-bar tooltip');
    await evaluate("closeModal('modal-config');");
    await delay(80);
    assert.equal(await evaluate(`const tip = $('titlebar-tooltip');
      return (!tip || (tip.hidden && !tip.classList.contains('is-visible'))) && ttAnchor === null && document.activeElement === $('btn-config');`), true,
    'closing Settings restores Config focus without leaving its tooltip pinned');
    console.log('PASS Settings open and close hide the title-bar tooltip even after focus restoration');

    const mediaProperties = await evaluate(`const previousImages = state.images;
      const previousCurrent = state.current;
      const previousCurrentIdx = state.currentIdx;
      const samples = [
        { path: 'C:/test/sample.png', name: 'sample.png', kind: 'image' },
        { path: 'C:/test/sample.mp4', name: 'sample.mp4', kind: 'video' },
        { path: 'C:/test/sample.mp3', name: 'sample.mp3', kind: 'audio' },
        { path: 'https://www.youtube.com/watch?v=abcdefghijk&list=UU_x5XG1OV2P6uZZ5FSM9Ttw', name: 'Playlist video', kind: 'youtube' }
      ];
      const results = [];
      try {
        for (const sample of samples) {
          state.images = [{ file: { path: sample.path, name: sample.name }, w: 120, h: 80 }];
          state.current = 0;
          state.currentIdx = 0;
          syncEmptyState();
          $('btn-props').click();
          results.push({ kind: sample.kind,
            buttonEnabled: !$('btn-props').disabled,
            modalOpen: $('modal-properties').classList.contains('active'),
            name: $('props-name').textContent,
            path: $('props-path').textContent,
            source: $('modal-properties').dataset.source,
            fileSizeHidden: $('props-size').closest('.props-row').hidden,
            nativeHidden: $('props-native-btn').hidden,
            youtubePreviewVisible: !$('props-youtube-preview').hidden });
          if (sample.kind !== 'youtube') closeModal('modal-properties');
        }
      } finally {
        state.images = previousImages;
        state.current = previousCurrent;
        state.currentIdx = previousCurrentIdx;
        syncEmptyState();
      }
      return results;`);
    assert.equal(mediaProperties.every(item => item.buttonEnabled && item.modalOpen && item.name), true,
      'the toolbar opens Properties for every media type');
    assert.equal(mediaProperties.slice(0, 3).every(item => item.source === 'file' && !item.fileSizeHidden && !item.nativeHidden && !item.youtubePreviewVisible), true,
      'local media retain file properties and native actions');
    assert.deepEqual(mediaProperties[3], {
      kind: 'youtube', buttonEnabled: true, modalOpen: true, name: 'Playlist video',
      path: 'https://www.youtube.com/playlist?list=UU_x5XG1OV2P6uZZ5FSM9Ttw',
      source: 'youtube', fileSizeHidden: true, nativeHidden: true, youtubePreviewVisible: true
    }, 'YouTube Properties show the playlist link and hide file-only actions');
    await delay(350);
    fs.writeFileSync(path.join(dataDir, 'youtube-properties.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("closeModal('modal-properties');");
    console.log('PASS toolbar Properties: image, video, audio and YouTube use relevant details');

    assert.equal(await evaluate("return state.settings.app.centerDropAction;"), 'new-tab');
    const centerLabel = await evaluate(`const rect = $('viewer-wrap').getBoundingClientRect();
      updateFileDropZone(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return $('drag-overlay-label').textContent;`);
    assert.equal(centerLabel, 'Open in new tabs');
    assert.equal(await evaluate("return getComputedStyle($('drag-overlay')).display;"), 'block');
    await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
    fs.writeFileSync(path.join(dataDir, 'viewer-file-drop.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate('clearFileDropZone();');
    const centerFile = path.join(dataDir, 'center-drop.png');
    const stripFile = path.join(dataDir, 'strip-drop.png');
    const replacementFile = path.join(dataDir, 'replacement-drop.png');
    for (const file of [centerFile, stripFile, replacementFile]) fs.copyFileSync(path.join(dataDir, 'one.png'), file);
    await evaluate("const input = document.createElement('input'); input.type = 'file'; input.id = 'test-file-drop'; document.body.append(input);");
    win.webContents.debugger.attach('1.3');
    const { root } = await win.webContents.debugger.sendCommand('DOM.getDocument');
    const { nodeId } = await win.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#test-file-drop' });
    const nativeDrop = async (file, zone) => {
      await win.webContents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [file] });
      await evaluate(`const transfer = new DataTransfer(); transfer.items.add($('test-file-drop').files[0]);
        const target = $('${zone}'); const rect = target.getBoundingClientRect();
        const x = '${zone}' === 'image-tabs' ? $('image-tab-list').children[2].getBoundingClientRect().left + 2 : rect.left + rect.width / 2;
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer,
          clientX: x, clientY: rect.top + rect.height / 2 }));`);
    };
    await nativeDrop(centerFile, 'viewer-wrap');
    await waitFor(() => evaluate('return window.CVWorkspace.model.active?.image.file.name === "center-drop.png";'), 'center drop active');
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 41);
    assert.equal(await evaluate('return window.CVWorkspace.model.active.image.file.name;'), 'center-drop.png');
    await evaluate('await window.CVWorkspace.dropFiles([{ path: ' + JSON.stringify(centerFile) + ', name: "center-drop.png", size: 0 }], { insertAt: 1 });');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 42);
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs[1].image.file.name;'), 'center-drop.png');
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 41 && !window.CVWorkspace.busy;'),
      'repeated center drop cleanup');
    const stripZone = await evaluate(`const bar = $('image-tabs').getBoundingClientRect();
      const shell = $('image-tab-list').children[2].getBoundingClientRect();
      const index = tabFileDropIndex(shell.left + 2);
      updateFileDropZone(shell.left + 2, bar.top + bar.height / 2);
      const marker = getComputedStyle($('tab-file-drop-marker')).display;
      return { index, marker };`);
    assert.deepEqual(stripZone, { index: 2, marker: 'block' });
    fs.writeFileSync(path.join(dataDir, 'tab-file-drop.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate('clearFileDropZone();');
    await nativeDrop(stripFile, 'image-tabs');
    await waitFor(() => evaluate('return window.CVWorkspace.model.active?.image.file.name === "strip-drop.png";'), 'strip drop active');
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs[2].image.file.name;'), 'strip-drop.png');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 42);
    win.webContents.debugger.detach();
    await evaluate('state.settings.app.centerDropAction = "replace"; dropOnViewer([{ path: ' + JSON.stringify(replacementFile) + ', name: "replacement-drop.png", size: 0 }]);');
    await waitFor(() => evaluate('return window.CVWorkspace.model.active?.image.file.name === "replacement-drop.png";'), 'replacement drop active');
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 42);
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs[2].image.file.name;'), 'replacement-drop.png');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.some(tab => tab.image.file.name === "strip-drop.png");'), false);
    const replaceLabel = await evaluate(`const rect = $('viewer-wrap').getBoundingClientRect();
      updateFileDropZone(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const label = $('drag-overlay-label').textContent; clearFileDropZone(); return label;`);
    assert.equal(replaceLabel, 'Replace the current tab');
    const guardedFile = path.join(dataDir, 'guarded-drop.png');
    fs.copyFileSync(path.join(dataDir, 'one.png'), guardedFile);
    await evaluate('state.hasChanges = true; dropOnViewer([{ path: ' + JSON.stringify(guardedFile) + ', name: "guarded-drop.png", size: 0 }]);');
    assert.equal(await evaluate("return $('modal-cyber-confirm').classList.contains('active');"), true,
      'replacing an unsaved tab should require confirmation');
    await evaluate("$('btn-confirm-cancel').click(); state.hasChanges = false; window.CVWorkspace.model.active.view.hasChanges = false;");
    assert.equal(await evaluate('return window.CVWorkspace.model.active.image.file.name;'), 'replacement-drop.png');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 42);
    await evaluate("openConfig(); $('cfg-drop-center-action').value = 'new-tab'; $('cfg-drop-center-action').dispatchEvent(new Event('change', { bubbles: true }));");
    await waitFor(() => evaluate("return state.settings.app.centerDropAction === 'new-tab';"), 'drop preference saved in UI');
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.centerDropAction === 'new-tab',
      'drop preference persisted to settings');
    fs.writeFileSync(path.join(dataDir, 'drop-setting.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("closeModal('modal-config');");
    console.log('PASS file drops: viewer preference, tab-strip insertion and replacement preserve tab order');
    win.webContents.send('window-restore');
    await waitFor(() => evaluate('return restorePointerPending && !!restorePointerAnchor;'), 'restore pointer guard armed');
    await evaluate(`clearInterval(restorePointerPoll);
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
      ttShow($('win-min'));`);
    await delay(550);
    assert.equal(await evaluate(`return restorePointerPending && document.body.classList.contains('restore-pointer-pending') &&
      document.body.classList.contains('suppress-tooltips') && !document.querySelector('#titlebar-tooltip:not([hidden])');`), true,
    'synthetic pointer events and elapsed time do not expose the minimize tooltip');
    await evaluate('updateRestorePointerGuard({ screenX: restorePointerAnchor.screenX + 3, screenY: restorePointerAnchor.screenY });');
    assert.equal(await evaluate("return !restorePointerPending && !document.body.classList.contains('restore-pointer-pending');"), true,
      'physical pointer movement releases restore guard');
    console.log('PASS restore keeps minimize hover and tooltip hidden until physical pointer movement');
    const tabMediaIcons = await evaluate(`const model = window.CVWorkspace.model;
      const samples = [
        { path: 'C:/test/sample.png', name: 'sample.png', kind: 'image' },
        { path: 'C:/test/sample.mp4', name: 'sample.mp4', kind: 'video' },
        { path: 'C:/test/sample.mp3', name: 'sample.mp3', kind: 'audio' },
        { path: 'https://www.youtube.com/playlist?list=UU_x5XG1OV2P6uZZ5FSM9Ttw', name: 'YouTube playlist', kind: 'youtube' }
      ];
      const ids = samples.map(sample => model.open({ file: sample }, { activate: false }).id);
      window.CVWorkspace.render();
      const icons = ids.map((id, index) => {
        const icon = document.getElementById(id).querySelector('.image-tab-media-icon');
        return { kind: icon.dataset.mediaType, visible: !icon.hidden, svg: !!icon.querySelector('svg'), expected: samples[index].kind };
      });
      $('tab-switcher').hidden = true;
      $('image-tabs-list-btn').click();
      const pickerIcons = [...$('tab-switcher-list').querySelectorAll('.tab-switcher-item')].slice(-ids.length)
        .map((row, index) => ({ icon: !!row.querySelector('.tab-switcher-item-icon svg'),
          title: row.querySelector('.tab-switcher-item-name')?.textContent, expected: samples[index].name }));
      $('tab-switcher').hidden = true;
      ids.forEach(id => model.close(id, { remember: false }));
      window.CVWorkspace.render();
      return { icons, pickerIcons };`);
    assert.equal(tabMediaIcons.icons.every(icon => icon.kind === icon.expected && icon.visible && icon.svg), true,
      'all four tab media types have visible icons by default');
    assert.equal(tabMediaIcons.pickerIcons.every(row => row.icon && row.title === row.expected), true,
      'tab picker shows the same four icons beside their titles');
    await evaluate("openConfig(); $('cfg-tab-media-icons').click();");
    await waitFor(() => evaluate("return state.settings.app.showTabMediaIcons === false && [...document.querySelectorAll('.image-tab-media-icon')].every(icon => icon.hidden);"),
      'media icons hidden on existing tabs');
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.showTabMediaIcons === false,
      'media icon preference saved');
    assert.equal(await evaluate(`$('tab-switcher').hidden = true; $('image-tabs-list-btn').click();
      const hidden = [...$('tab-switcher-list').querySelectorAll('.tab-switcher-item-icon')].every(icon => icon.hidden);
      $('tab-switcher').hidden = true; return hidden;`), true,
    'tab picker respects the visibility setting');
    await evaluate("$('cfg-tab-media-icons').click(); closeModal('modal-config');");
    await waitFor(() => evaluate("return state.settings.app.showTabMediaIcons === true && [...document.querySelectorAll('.image-tab-media-icon')].every(icon => !icon.hidden);"),
      'media icons restored on existing tabs');
    console.log('PASS image, video, audio and YouTube tab icons and saved visibility preference');
    const headingState = await evaluate(`return {
      titles: [...document.querySelectorAll('.modal-overlay .modal-title')].map(el => getComputedStyle(el).textTransform),
      helpers: ['modal-config', 'modal-print-export', 'modal-properties', 'modal-resize', 'modal-adjust']
        .map(id => $(id).querySelector('.modal-subtitle')?.textContent),
      section: getComputedStyle($('modal-properties').querySelector('.props-section-label')).textTransform
    };`);
    assert.equal(headingState.titles.every(value => value === 'none'), true, 'modal titles use natural case');
    assert.equal(headingState.helpers.every(Boolean), true, 'tool modals include a short helper line');
    assert.equal(headingState.section, 'none', 'modal section titles use natural case');
    await evaluate("openConfig();");
    const originalWindowSize = win.getSize();
    win.setSize(1180, 700);
    const configHeaderGeometry = await evaluate(`return ['general', 'appearance', 'interface', 'slideshow', 'system', 'backup']
      .map(id => { setActiveConfigTab(id);
        const header = $('modal-config').querySelector('.modal-header').getBoundingClientRect();
        const body = $('modal-config').querySelector('.config-modal-body').getBoundingClientRect();
        return { id, headerHeight: header.height, bodyTop: body.top };
      });`);
    assert.equal(configHeaderGeometry.every(item =>
      Math.abs(item.headerHeight - configHeaderGeometry[0].headerHeight) < 1 &&
      Math.abs(item.bodyTop - configHeaderGeometry[0].bodyTop) < 1), true,
    `settings header should stay fixed across sections: ${JSON.stringify(configHeaderGeometry)}`);
    win.setSize(...originalWindowSize);
    const configTabGeometry = await evaluate(`return ['general', 'appearance', 'interface', 'slideshow', 'system', 'backup']
      .map(id => { setActiveConfigTab(id);
        const content = $('modal-config').querySelector('.config-content');
        const panel = $('config-tab-' + id).getBoundingClientRect();
        return { id, contentWidth: content.clientWidth, panelLeft: panel.left, panelWidth: panel.width };
      });`);
    const firstConfigTab = configTabGeometry[0];
    assert.equal(configTabGeometry.every(item => item.contentWidth === firstConfigTab.contentWidth &&
      Math.abs(item.panelLeft - firstConfigTab.panelLeft) < 1 &&
      Math.abs(item.panelWidth - firstConfigTab.panelWidth) < 1), true,
    `settings panels should not jump when their scrollbar appears: ${JSON.stringify(configTabGeometry)}`);

    await evaluate("setActiveConfigTab('appearance');");
    const opacityDefaults = await evaluate(`const alpha = id => Number(getComputedStyle($(id)).backgroundColor.match(/([\\d.]+)\\)$/)[1]);
      return { value: $('cfg-modal-overlay-opacity').value, min: $('cfg-modal-overlay-opacity').min,
        max: $('cfg-modal-overlay-opacity').max, step: $('cfg-modal-overlay-opacity').step,
        output: $('cfg-modal-overlay-opacity-val').textContent,
        valueText: $('cfg-modal-overlay-opacity').getAttribute('aria-valuetext'),
        general: alpha('modal-cyber-confirm'), settings: alpha('modal-config'), about: alpha('about-overlay') };`);
    assert.deepEqual(opacityDefaults, { value: '84', min: '40', max: '95', step: '1', output: '84%',
      valueText: '84%', general: 0.84, settings: 0.70, about: 0.55 },
    'the opacity control exposes the current defaults and lighter special backdrops');
    assert.deepEqual(await evaluate(`return [undefined, null, '', 'invalid', 5, 120, 72.6]
      .map(normalizeModalOverlayOpacity);`), [84, 84, 84, 84, 40, 95, 73],
    'renderer opacity normalization is bounded and safe');

    await evaluate("$('cfg-modal-overlay-opacity').focus();");
    const debuggerWasAttached = win.webContents.debugger.isAttached();
    if (!debuggerWasAttached) win.webContents.debugger.attach('1.3');
    const pressRangeKey = async key => {
      const virtualKey = key === 'Home' ? 36 : 39;
      const code = key === 'Home' ? 'Home' : 'ArrowRight';
      for (const type of ['keyDown', 'keyUp']) {
        await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
          type, key, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey
        });
      }
    };
    try {
      await pressRangeKey('Home');
      await waitFor(() => evaluate("return $('cfg-modal-overlay-opacity').value === '40';"),
        'Home moves modal opacity to its minimum');
      for (let index = 0; index < 20; index++) await pressRangeKey('ArrowRight');
      await waitFor(() => evaluate("return $('cfg-modal-overlay-opacity').value === '60';"),
        'keyboard adjusts modal opacity to 60 percent');
    } finally {
      if (!debuggerWasAttached) win.webContents.debugger.detach();
    }
    const opacityPreview = await evaluate(`const alpha = id => Number(getComputedStyle($(id)).backgroundColor.match(/([\\d.]+)\\)$/)[1]);
      return { output: $('cfg-modal-overlay-opacity-val').textContent,
        valueText: $('cfg-modal-overlay-opacity').getAttribute('aria-valuetext'),
        general: alpha('modal-cyber-confirm'), settings: alpha('modal-config'), about: alpha('about-overlay') };`);
    assert.deepEqual({ output: opacityPreview.output, valueText: opacityPreview.valueText },
      { output: '60%', valueText: '60%' }, 'the slider updates its visible and accessible percentage');
    assert.ok(Math.abs(opacityPreview.general - 0.60) < 0.001 &&
      Math.abs(opacityPreview.settings - 0.50) < 0.001 &&
      Math.abs(opacityPreview.about - 0.3929) < 0.001,
    'the slider previews every backdrop immediately and keeps special backdrops proportional');
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app.modalOverlayOpacity === 60,
      'modal opacity autosaves to settings.json');
    await evaluate("closeModal('modal-config'); openConfig(); setActiveConfigTab('appearance');");
    assert.equal(await evaluate("return $('cfg-modal-overlay-opacity').value;"), '60',
      'reopening Settings restores the saved opacity');

    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate(`document.querySelector('[data-theme-opt="${theme}"]').click();`);
      await waitFor(() => evaluate(`return state.settings.app.appearanceTheme === '${theme}';`),
        `${theme} theme selection saves`);
      const themedOpacity = await evaluate(`return {
        general: Number(getComputedStyle($('modal-cyber-confirm')).backgroundColor.match(/([\\d.]+)\\)$/)[1]),
        settings: Number(getComputedStyle($('modal-config')).backgroundColor.match(/([\\d.]+)\\)$/)[1]),
        stored: state.settings.app.modalOverlayOpacity };`);
      assert.deepEqual(themedOpacity, { general: 0.60, settings: 0.50, stored: 60 },
        `custom modal opacity survives the ${theme} theme`);
      fs.writeFileSync(path.join(dataDir, `modal-opacity-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate("document.querySelector('[data-theme-opt=\"cyberviewer\"]').click();");
    await waitFor(() => evaluate("return state.settings.app.appearanceTheme === 'cyberviewer';"),
      'default theme restored after opacity theme checks');
    console.log('PASS modal opacity keyboard preview, autosave, reopen, and all themes');

    await evaluate("openAbout();");
    const aboutTooltipStyles = await evaluate(`return [...document.querySelectorAll('#about-overlay .cyber-tooltip')].map(el => {
      const style = getComputedStyle(el, '::after');
      return { whiteSpace: style.whiteSpace, maxWidth: style.maxWidth, width: style.width };
    });`);
    assert.ok(aboutTooltipStyles.length > 0, 'About exposes tooltip controls');
    assert.ok(aboutTooltipStyles.every(item => item.whiteSpace === 'nowrap' && item.maxWidth === 'none'),
      `About tooltips must stay on one line: ${JSON.stringify(aboutTooltipStyles)}`);
    await evaluate("$('about-close-btn').click();");
    console.log('PASS About tooltips stay on one line');

    await evaluate("setActiveConfigTab('general');");
    assert.equal(await evaluate(`return $('config-tab-general').querySelector('.config-row select')?.id;`),
      'cfg-lang', 'language selector is first in General');
    await evaluate("document.querySelector('#cfg-drop-center-action + .cfg-select-trigger').click();");
    assert.equal(await evaluate(`return document.querySelectorAll('#cfg-select-listbox [role="option"]').length;`),
      2, 'settings dropdown uses the themed option list');
    await new Promise(resolve => setTimeout(resolve, 80));
    fs.writeFileSync(path.join(dataDir, 'config-select-open.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate(`document.querySelectorAll('#cfg-select-listbox [role="option"]')[1].click();`);
    await waitFor(() => evaluate("return $('cfg-drop-center-action').value === 'replace';"), 'custom dropdown updates the original select');
    await evaluate(`const trigger = document.querySelector('#cfg-drop-center-action + .cfg-select-trigger');
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));`);
    await waitFor(() => evaluate("return $('cfg-drop-center-action').value === 'new-tab';"), 'settings dropdown keyboard selection');
    await evaluate("document.querySelector('#cfg-lang + .cfg-select-trigger').click();");
    // The themed list mirrors the native select, which carries one option per
    // shipped language plus the 'auto' entry. Comparing against the select keeps
    // the check true when a language is added, and catches a list that opened
    // before the option list was populated.
    assert.equal(await evaluate("return document.querySelectorAll('#cfg-select-listbox [role=option]').length === document.querySelector('#cfg-lang').options.length && document.querySelector('#cfg-lang').options.length === CVI18n.languages.CODES.length + 1;"),
      true, 'language dropdown lists every shipped language plus auto');
    // Pick the option by its value: with six shipped languages the index of
    // Spanish is no longer the second entry.
    await evaluate("const index = [...document.querySelector('#cfg-lang').options].findIndex(option => option.value === 'es'); document.querySelectorAll('#cfg-select-listbox [role=option]')[index].click();");
    await waitFor(() => evaluate("return document.documentElement.lang === 'es';"), 'custom language dropdown switches to Spanish');
    await evaluate("setActiveConfigTab('appearance');");
    assert.deepEqual(await evaluate(`return { label: document.querySelector('label[for="cfg-modal-overlay-opacity"]').textContent,
      aria: $('cfg-modal-overlay-opacity').getAttribute('aria-label') };`),
    { label: 'Opacidad del fondo de los modales', aria: 'Opacidad del fondo de los modales' },
    'the opacity control is localized in Spanish');
    await evaluate("setActiveConfigTab('general');");
    await evaluate("document.querySelector('#cfg-lang + .cfg-select-trigger').click();");
    assert.equal(await evaluate("return document.querySelectorAll('#cfg-select-listbox [role=option]').length === document.querySelector('#cfg-lang').options.length;"),
      true, 'language dropdown reopens after applying Spanish');
    // 'auto' is the first entry, so English is picked by value as well.
    await evaluate("const index = [...document.querySelector('#cfg-lang').options].findIndex(option => option.value === 'en'); document.querySelectorAll('#cfg-select-listbox [role=option]')[index].click();");
    await waitFor(() => evaluate("return document.documentElement.lang === 'en';"), 'custom language dropdown switches back to English');
    await evaluate("setActiveConfigTab('appearance');");
    assert.deepEqual(await evaluate(`return { label: document.querySelector('label[for="cfg-modal-overlay-opacity"]').textContent,
      aria: $('cfg-modal-overlay-opacity').getAttribute('aria-label') };`),
    { label: 'Modal backdrop opacity', aria: 'Modal backdrop opacity' },
    'the opacity control is localized in English');
    await evaluate("setActiveConfigTab('general');");
    await evaluate("document.querySelector('#cfg-lang + .cfg-select-trigger').click();");
    assert.equal(await evaluate("return !!document.querySelector('#cfg-select-listbox');"), true,
      'language dropdown opens before Escape');
    await evaluate(`document.querySelector('#cfg-lang + .cfg-select-trigger')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));`);
    const escapeState = await evaluate(`return {
      menuClosed: !document.querySelector('#cfg-select-listbox'),
      modalOpen: $('modal-config').classList.contains('active'),
      focused: document.activeElement.className,
      expanded: document.querySelector('#cfg-lang + .cfg-select-trigger').getAttribute('aria-expanded')
    };`);
    assert.equal(escapeState.menuClosed && escapeState.modalOpen &&
      escapeState.focused.includes('cfg-select-trigger') && escapeState.expanded === 'false',
    true, `Escape closes the dropdown and restores focus: ${JSON.stringify(escapeState)}`);
    await new Promise(resolve => setTimeout(resolve, 220));
    fs.writeFileSync(path.join(dataDir, 'config-heading.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate("closeModal('modal-config');");
    let closeAllCount = await evaluate('return window.CVWorkspace.model.tabs.length;');
    await evaluate("await window.CVWorkspace.activate('tab-39');");
    await loaded();
    await evaluate("setSidebarOpen(false, { scan: false });");
    assert.equal(await evaluate(`const tab=window.CVWorkspace.model.active;
      return !state.sidebarOpen && tab.sidebarOpen === false &&
        !document.querySelector('.image-tab-shell[data-tab-id="tab-39"]').classList.contains('sidebar-open');`), true,
      'closing the sidebar immediately clears the active tab marker');
    await evaluate("setSidebarOpen(true, { scan: false });");
    assert.equal(await evaluate(`const tab=window.CVWorkspace.model.active;
      return state.sidebarOpen && tab.sidebarOpen === true &&
        document.querySelector('.image-tab-shell[data-tab-id="tab-39"]').classList.contains('sidebar-open');`), true,
      'opening the sidebar immediately sets the active tab marker');
    await evaluate("state.settings.app.language='es'; CVI18n.setLanguage('es'); updateLanguage('es'); $('tab-39').dispatchEvent(new FocusEvent('focus'));");
    // Showing the window arms the restore guard, which drops every tooltip for
    // up to five seconds while it waits for the physical pointer. The focus
    // event above is suppressed until that window closes, the same wait the
    // pointer-probe section performs before it asserts a visible tooltip.
    await waitFor(() => evaluate('return !restorePointerPending && Date.now() >= ttRestoreSuppressUntil;'),
      'restore pointer guard and tooltip suppression finished (tab tooltip)');
    await evaluate("$('tab-39').dispatchEvent(new FocusEvent('focus'));");
    await waitFor(() => evaluate("return !!$('titlebar-tooltip') && !$('titlebar-tooltip').hidden;"),
      'tab tooltip visible before context menu');
    const tabTooltip = await evaluate(`const card = $('titlebar-tooltip');
      const rows = [...card.querySelectorAll('.tt-row')].map(row => ({
        icon: row.dataset.tooltipIcon,
        text: row.querySelector('.tt-label').textContent,
        glyph: !!row.querySelector('.tt-row-icon svg'),
        dot: !!row.querySelector('.tt-row-dot')
      }));
      return { rich: card.classList.contains('is-rich'),
        path: window.CVWorkspace.model.active.image.file.path, rows };`);
    assert.equal(tabTooltip.rich, true, 'tab tooltips use the shared rich card');
    assert.deepEqual(tabTooltip.rows, [
      { icon: 'file', text: tabTooltip.path, glyph: true, dot: false },
      { icon: 'tab-duplicate', text: 'Pestaña duplicada', glyph: true, dot: false },
      { icon: 'sidebar-dot', text: 'Panel lateral abierto', glyph: false, dot: true }
    ], 'the full path and each tab state render on separate icon rows');
    await evaluate("state.settings.app.language='en'; CVI18n.setLanguage('en'); updateLanguage('en');");
    const contextTooltip = await evaluate(`const shell = document.querySelector('.image-tab-shell[data-tab-id="tab-39"]');
      const rect = shell.getBoundingClientRect();
      shell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
      return { menuOpen: $('custom-ctx-menu').classList.contains('open'),
        tooltipHidden: !!$('titlebar-tooltip') && $('titlebar-tooltip').hidden };`);
    assert.equal(contextTooltip.menuOpen && contextTooltip.tooltipHidden, true,
      'opening a tab context menu hides its visible tooltip');
    await evaluate("hideCustomContextMenu(); const shell = document.querySelector('.image-tab-shell[data-tab-id=\"tab-39\"]');" +
      "$('tab-39').dispatchEvent(new MouseEvent('mouseenter'));" +
      "shell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));");
    await delay(320);
    assert.equal(await evaluate("return !!$('titlebar-tooltip') && $('titlebar-tooltip').hidden;"), true,
      'opening a context menu also cancels a pending tab tooltip');
    await evaluate("hideCustomContextMenu();");
    console.log('PASS tab context menus hide visible and pending tooltips');
    const extraDuplicateId = await evaluate(`const active = window.CVWorkspace.model.active;
      const tab = window.CVWorkspace.model.open({ file: { path: active.image.file.path, name: active.image.file.name, size: 0 } },
        { activate: false, reusePath: false });
      window.CVWorkspace.render(); return tab.id;`);
    const duplicateBar = await evaluate(`$('tab-switcher').hidden = true; $('image-tabs-list-btn').click();
      const row = document.querySelector('.tab-switcher-actions');
      const duplicate = $('tab-switcher-close-duplicates');
      const all = $('tab-switcher-close-all');
      const duplicateRect = duplicate.getBoundingClientRect();
      const allRect = all.getBoundingClientRect();
      return { display: getComputedStyle(row).display, sameRow: Math.abs(duplicateRect.top - allRect.top) < 1,
        enabled: !duplicate.disabled, sameColor: getComputedStyle(duplicate).color === getComputedStyle(all).color,
        label: duplicate.textContent.trim() };`);
    assert.equal(duplicateBar.display, 'flex');
    assert.equal(duplicateBar.sameRow, true, 'duplicate and close-all actions share one row');
    assert.equal(duplicateBar.enabled, true, 'duplicate closing is enabled while duplicate tabs exist');
    assert.equal(duplicateBar.sameColor, true, 'both actions use the same themed styling');
    assert.equal(duplicateBar.label, 'Close duplicate tabs');
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate(`applyAppearanceTheme('${theme}','#00d4ff');`);
      await delay(80);
      assert.equal(await evaluate(`const dot = document.querySelector('.image-tab-shell[data-tab-id="tab-39"] .image-tab-sidebar-open');
        const style = getComputedStyle(dot);
        return style.display !== 'none' && style.backgroundColor !== 'transparent' &&
          dot.getBoundingClientRect().width > 0;`), true, `open-sidebar marker remains visible in ${theme}`);
      fs.writeFileSync(path.join(dataDir, `tab-duplicates-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate("applyAppearanceTheme('cyberviewer','#00d4ff'); $('tab-switcher').hidden = true;");
    const duplicateTabMenu = await evaluate(`const shell = document.querySelector('.image-tab-shell[data-tab-id="tab-39"]');
      const rect = shell.getBoundingClientRect();
      shell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
      const item = [...$('custom-ctx-menu').querySelectorAll('.menu-item')]
        .find(element => element.textContent.includes(CVI18n.pack().tabs_close_duplicates));
      return { open: $('custom-ctx-menu').classList.contains('open'), found: !!item, enabled: !!item && !item.disabled };`);
    assert.equal(duplicateTabMenu.open && duplicateTabMenu.found && duplicateTabMenu.enabled, true,
      'each tab context menu offers enabled duplicate closing');
    await evaluate(`[...$('custom-ctx-menu').querySelectorAll('.menu-item')]
      .find(element => element.textContent.includes(CVI18n.pack().tabs_close_duplicates)).click();`);
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === ' + closeAllCount + ';'),
      'context menu closes one duplicate from a three-copy group');
    assert.equal(await evaluate(`return window.CVWorkspace.model.activeId === 'tab-39' &&
      !window.CVWorkspace.model.tabs.some(tab => tab.id === 'tab-1') &&
      document.querySelectorAll('.image-tab-shell.duplicate').length === 2;`), true,
    'context menu removes only the first copy and leaves two duplicates');
    await evaluate("$('tab-switcher').hidden = true; $('image-tabs-list-btn').click();");
    assert.equal(await evaluate("return !$('tab-switcher-close-duplicates').disabled;"), true,
      'switcher remains enabled while another duplicate exists');
    await evaluate("$('tab-switcher-close-duplicates').click();");
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === ' + (closeAllCount - 1) + ';'),
      'switcher closes one remaining duplicate');
    assert.equal(await evaluate(`return window.CVWorkspace.model.activeId !== 'tab-39' &&
      window.CVWorkspace.model.tabs.some(tab => tab.id === ${JSON.stringify(extraDuplicateId)}) &&
      !window.CVWorkspace.model.tabs.some(tab => tab.id === 'tab-39') &&
      $('tab-switcher-close-duplicates').disabled && !document.querySelector('.image-tab-shell.duplicate');`), true,
    'switcher can close the active copy and disables the action when none remain');
    console.log('PASS duplicate-tab actions close one copy per group, including the active copy');
    closeAllCount = await evaluate('return window.CVWorkspace.model.tabs.length;');
    await evaluate("$('tab-switcher').hidden = true; $('image-tabs-list-btn').click(); $('tab-switcher-close-all').click();");
    fs.writeFileSync(path.join(dataDir, 'tab-close-confirm.png'), (await win.webContents.capturePage()).toPNG());
    assert.equal(await evaluate(`return !$('tab-switcher-close-confirm').hidden && $('tab-switcher-close-all').hidden &&
      $('tab-switcher-close-confirm-text').textContent.includes(String(window.CVWorkspace.model.tabs.length));`), true,
    'close-all opens an inline confirmation with the current tab count');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), closeAllCount,
      'first click leaves all tabs open');
    await evaluate("$('tab-switcher-close-cancel').click();");
    assert.equal(await evaluate("return $('tab-switcher-close-confirm').hidden && !$('tab-switcher-close-all').hidden;"), true,
      'Cancel restores the close-all action');
    await evaluate("$('tab-switcher-close-all').click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
    assert.equal(await evaluate("return $('tab-switcher-close-confirm').hidden && !$('tab-switcher').hidden;"), true,
      'Escape dismisses only the inline confirmation');
    await evaluate("$('tab-switcher-close-all').click(); $('tab-switcher-close-confirm-btn').click();");
    await waitFor(() => evaluate("return window.CVWorkspace.model.tabs.length === 0 || $('modal-cyber-confirm').classList.contains('active');"),
      'close-all runs after inline confirmation');
    if (await evaluate("return $('modal-cyber-confirm').classList.contains('active');")) await evaluate("$('btn-confirm-ok').click();");
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 0;'), 'all tabs closed');
    console.log('PASS modal headings, stable settings layout, themed selectors, and inline close-all confirmation');

    assert.equal(await evaluate('return state.settings.app.restoreSession;'), true);
    const png = fs.readFileSync(path.join(dataDir, 'one.png'));
    await evaluate("const bytes = Uint8Array.from(atob('" + png.toString('base64') + "'), value => value.charCodeAt(0)); await insertPastedImage(new Blob([bytes], { type: 'image/png' }));");
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 1);
    assert.equal(await evaluate('return window.CVWorkspace.model.active.image.fromClipboard;'), true);
    assert.equal(await evaluate('return await window.CVWorkspace.flush();'), true);
    const clipboardSession = JSON.parse(fs.readFileSync(path.join(dataDir, 'session.json'), 'utf8'));
    assert.equal(clipboardSession.tabs.length, 1);
    assert.ok(clipboardSession.tabs[0].draftId);
    console.log('PASS clipboard close setup: one pasted image is saved in the session');
  } else if (phase === 'session-close') {
    await loaded();
    const restoredOpacity = await evaluate(`return { stored: state.settings.app.modalOverlayOpacity,
      mirror: localStorage.getItem('cv_modal_overlay_opacity'),
      boot: new URLSearchParams(location.search).get('modalOpacity'),
      inline: document.documentElement.style.getPropertyValue('--cyber-modal-overlay-opacity'),
      settings: Number(getComputedStyle($('modal-config')).backgroundColor.match(/([\\d.]+)\\)$/)[1]) };`);
    assert.deepEqual(restoredOpacity, { stored: 60, mirror: '60', boot: '60', inline: '0.6', settings: 0.50 },
    'a new process restores modal opacity through the boot parameter and localStorage mirror');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 1);
    assert.equal(await evaluate('return window.CVWorkspace.model.active.image.fromClipboard;'), true);
    await evaluate('window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId]);');
    assert.equal(await evaluate("return $('modal-cyber-confirm').classList.contains('active');"), true,
      'closing the pasted tab itself must still warn about lost data');
    await evaluate("$('btn-confirm-cancel').click();");
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 1);
    win.close();
    await delay(300);
    if (!win.isDestroyed()) {
      assert.equal(await evaluate("return $('modal-cyber-confirm').classList.contains('active');"), false,
        'a session-preserved pasted image must not block app close');
    }
    await waitFor(() => win.isDestroyed(), 'app closes with only a pasted image', 10000);
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'session.json'), 'utf8'));
    assert.equal(saved.tabs.length, 1);
    assert.ok(saved.tabs[0].draftId);
    console.log('PASS session close: pasted image stays saved and app closes without an unsaved modal');
  } else if (phase === 'history') {
    const historyPath = path.join(dataDir, 'history.png');
    const otherPath = path.join(dataDir, 'history-other.png');
    const bitmap = Buffer.alloc(30 * 20 * 4);
    for (let index = 0; index < 30 * 20; index++) {
      const offset = index * 4;
      bitmap[offset] = 40 + index % 30 * 4;
      bitmap[offset + 1] = 60 + Math.floor(index / 30) * 5;
      bitmap[offset + 2] = 90;
      bitmap[offset + 3] = 255;
    }
    const historyPng = nativeImage.createFromBitmap(bitmap, { width: 30, height: 20 }).toPNG();
    const inactiveConflictPng = nativeImage.createFromBitmap(Buffer.alloc(31 * 21 * 4, 170), { width: 31, height: 21 }).toPNG();
    fs.writeFileSync(historyPath, historyPng);
    fs.writeFileSync(otherPath, nativeImage.createFromBitmap(Buffer.alloc(40 * 10 * 4, 180), { width: 40, height: 10 }).toPNG());
    await evaluate('await window.CVWorkspace.openPath(' + JSON.stringify(historyPath) + ');');
    await loaded();
    const historyStatus = () => evaluate(`const tab = activeImageHistoryTab();
      return window.CVWorkspace.history.status(tab);`);
    // History actions are dropped while an edit is still settling (`busy`), and
    // `state.currentRotation` flips inside that edit, so a waitFor on the
    // rotation alone can fire a beat early. Every input waits for idle first.
    const idle = () => waitFor(() => evaluate('return !window.CVWorkspace.busy && !state.transitioning;'), 'history workspace idle');
    const clickHistory = async selector => {
      await idle();
      await evaluate(`$(${JSON.stringify(selector)}).click();`);
    };
    const pressHistoryKey = async (key, options = {}) => {
      await idle();
      return evaluate(`const event = new KeyboardEvent('keydown', {
      key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(options)}
    });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;`);
    };
    const pixel = () => evaluate(`const canvas = document.createElement('canvas');
      canvas.width = mainImg.naturalWidth; canvas.height = mainImg.naturalHeight;
      const context = canvas.getContext('2d'); context.drawImage(mainImg, 0, 0);
      return Array.from(context.getImageData(0, 0, 1, 1).data);`);

    await evaluate('state.settings.app.autoSaveRotation = false; await rotate(90);');
    assert.deepEqual(nativeImage.createFromPath(historyPath).getSize(), { width: 30, height: 20 });
    assert.equal(await evaluate('return state.currentRotation === 90 && !$("btn-history-undo").disabled && $("btn-history-redo").disabled;'), true);
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 0 && !state.hasChanges && $("btn-history-undo").disabled && !$("btn-history-redo").disabled;'), 'keyboard Undo');
    await clickHistory("btn-history-redo");
    await waitFor(() => evaluate('return state.currentRotation === 90 && $("btn-history-undo").disabled === false;'), 'Redo button');
    await clickHistory("btn-history-undo");
    await waitFor(() => evaluate('return state.currentRotation === 0;'), 'Undo button');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true, shiftKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 90;'), 'Ctrl+Shift+Z Redo');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 0;'), 'second keyboard Undo');
    assert.equal(await pressHistoryKey('y', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 90;'), 'Ctrl+Y Redo');

    const nativeKeys = await evaluate(`const fields = [
      Object.assign(document.createElement('input'), { type: 'text', value: 'field' }),
      Object.assign(document.createElement('textarea'), { value: 'field' }),
      Object.assign(document.createElement('div'), { contentEditable: 'true', textContent: 'field' }),
      Object.assign(document.createElement('select'), { innerHTML: '<option>field</option>' })
    ];
      document.body.append(...fields);
      const results = fields.map(field => {
        field.focus();
        const event = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
        field.dispatchEvent(event);
        return event.defaultPrevented;
      });
      const composing = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, isComposing: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(composing);
      results.push(composing.defaultPrevented);
      fields.forEach(field => field.remove());
      return results;`);
    assert.deepEqual(nativeKeys, [false, false, false, false, false], 'editable fields and IME keep native Undo');
    assert.equal(await evaluate('return state.currentRotation;'), 90);

    await evaluate('await window.CVWorkspace.openPath(' + JSON.stringify(otherPath) + ');');
    await loaded();
    await evaluate('await rotate(180);');
    await evaluate('await window.CVWorkspace.activate("tab-1");');
    await loaded();
    assert.equal(await evaluate('return state.currentRotation;'), 90, 'the first tab restores its own rotation');
    assert.equal((await historyStatus()).canUndo, true);
    await evaluate('await window.CVWorkspace.activate("tab-2");');
    await loaded();
    assert.equal(await evaluate('return state.currentRotation;'), 180, 'the second tab keeps an independent rotation');
    fs.writeFileSync(historyPath, inactiveConflictPng);
    await evaluate('await window.CVWorkspace.activate("tab-1");');
    await loaded();
    await waitFor(() => evaluate('return state.images[state.current].diskChanged;'), 'inactive tab conflict');
    assert.equal(await evaluate('return state.currentRotation === 90 && state.hasChanges && mainImg.naturalWidth === 30 && window.CVWorkspace.history.current(activeImageHistoryTab()).external;'), true,
      'activating an edited tab preserves its pixels and marks the conflict');
    await evaluate('await window.CVWorkspace.activate("tab-2");');
    await loaded();
    await evaluate('window.CVWorkspace.closeTabs(["tab-2"], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 1 && !window.CVWorkspace.busy;'), 'second history tab cleanup');
    await evaluate('await window.CVWorkspace.activate("tab-1");');
    await loaded();

    await evaluate('state.settings.app.autoSaveRotation = true; await rotate(90);');
    await loaded();
    await waitFor(() => evaluate('return !!state.images[state.current].diskFingerprint && !state.images[state.current].diskChanged;'), 'autosaved history baseline');
    assert.deepEqual(nativeImage.createFromPath(historyPath).getSize(), { width: 30, height: 20 });
    assert.equal(await evaluate('return state.currentRotation === 0 && !state.hasChanges && window.CVWorkspace.history.status(activeImageHistoryTab()).canUndo;'), true);
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 270 && state.hasChanges;'), 'Undo after autosave');
    assert.deepEqual(nativeImage.createFromPath(historyPath).getSize(), { width: 30, height: 20 }, 'Undo must not rewrite an autosaved file');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true, shiftKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 0 && !state.hasChanges;'), 'Redo after autosave');
    await evaluate('state.settings.app.autoSaveRotation = false;');

    await evaluate('await rotate(90); await saveCurrent();');
    await loaded();
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 270 && state.hasChanges;'), 'Undo after explicit save');
    assert.deepEqual(nativeImage.createFromPath(historyPath).getSize(), { width: 20, height: 30 }, 'Undo must not rewrite an explicitly saved file');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true, shiftKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 0 && !state.hasChanges;'), 'Redo after explicit save');

    fs.writeFileSync(historyPath, historyPng);
    await evaluate("window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return mainImg.naturalWidth === 30 && mainImg.naturalHeight === 20 && window.CVWorkspace.history.status(activeImageHistoryTab()).states === 0;'), 'clean reload before pixel edits');

    const originalBytes = fs.readFileSync(historyPath);
    const rotatedCollision = path.join(dataDir, 'history_rotated.png');
    const rotatedCopy = path.join(dataDir, 'history_rotated (2).png');
    fs.writeFileSync(rotatedCollision, pngAt(3, 2, 90));
    await evaluate('$("rotation-copy").checked = true; await rotate(90); $("btn-commit").click();');
    await waitFor(() => evaluate('return !window.CVWorkspace.busy && window.CVWorkspace.model.active?.image.file.path === ' + JSON.stringify(rotatedCopy) + ';'), 'rotated copy tab');
    await loaded();
    assert.deepEqual(fs.readFileSync(historyPath), originalBytes, 'saving a rotated copy leaves the original bytes untouched');
    assert.deepEqual(nativeImage.createFromPath(rotatedCopy).getSize(), { width: 20, height: 30 });
    assert.equal(await evaluate('return state.currentRotation === 0 && !state.hasChanges && !$("rotation-copy").checked && $("pending-actions").hidden;'), true,
      'the rotated copy is clean and the inline copy switch resets');
    const rotatedCopyTabId = await evaluate('return window.CVWorkspace.model.activeId;');
    await evaluate('await window.CVWorkspace.activate("tab-1");');
    await loaded();
    const originalState = await evaluate(`const history = window.CVWorkspace.history.status(activeImageHistoryTab());
      return {
        rotation: state.currentRotation,
        changes: state.hasChanges,
        pending: history.pending,
        canUndo: history.canUndo,
        width: mainImg.naturalWidth,
        height: mainImg.naturalHeight
      };`);
    assert.deepEqual(originalState, { rotation: 0, changes: false, pending: false, canUndo: false, width: 30, height: 20 },
      'the original tab keeps its clean orientation after the copy is saved');
    await evaluate('await window.CVWorkspace.closeTabs([' + JSON.stringify(rotatedCopyTabId) + '], { discard: true });');
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 1 && !window.CVWorkspace.busy;'), 'rotated copy cleanup');

    await evaluate('openResizeModal(); resizeState.lockAspect = false; $("resize-width").value = "16"; $("resize-width").dispatchEvent(new Event("input")); $("resize-height").value = "8"; $("resize-height").dispatchEvent(new Event("input")); $("cfg-resize-copy").checked = false; $("btn-confirm-resize").click();');
    await waitFor(() => evaluate('return !window.CVWorkspace.busy && !$("modal-resize").classList.contains("active") && mainImg.naturalWidth === 16 && mainImg.naturalHeight === 8;'), 'in-place resize');
    assert.deepEqual(nativeImage.createFromPath(historyPath).getSize(), { width: 16, height: 8 });
    assert.equal(await evaluate('return window.CVWorkspace.history.current(activeImageHistoryTab()).kind === "pixels" && window.CVWorkspace.history.status(activeImageHistoryTab()).pixelEdits;'), true);
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return mainImg.naturalWidth === 30 && mainImg.naturalHeight === 20;'), 'Undo resize');
    assert.deepEqual(nativeImage.createFromPath(historyPath).getSize(), { width: 16, height: 8 }, 'Undo resize keeps the saved file');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true, shiftKey: true }), true);
    await waitFor(() => evaluate('return mainImg.naturalWidth === 16 && mainImg.naturalHeight === 8;'), 'Redo resize');

    const preserved = await evaluate(`await rotate(90); openResizeModal();
      const tab = activeImageHistoryTab();
      return { states: window.CVWorkspace.history.status(tab).states,
        rotation: state.currentRotation, changes: state.hasChanges,
        kind: window.CVWorkspace.history.current(tab).kind,
        width: mainImg.naturalWidth, height: mainImg.naturalHeight };`);
    assert.deepEqual(preserved, { states: 2, rotation: 0, changes: false, kind: 'pixels', width: 16, height: 8 },
      'opening another tool discards only the pending rotation and keeps confirmed history');
    await evaluate("closeModal('modal-resize');");

    await evaluate('startCrop();');
    await waitFor(() => evaluate('return state.isCropping && cropState.imgRealRect?.w > 0;'), 'history crop geometry');
    await evaluate('cropState.x = cropState.imgRealRect.x; cropState.y = cropState.imgRealRect.y; cropState.w = cropState.imgRealRect.w / 2; cropState.h = cropState.imgRealRect.h / 2; updateCropUI(); $("cfg-crop-copy").checked = false; $("btn-crop-confirm").click();');
    await waitFor(() => evaluate('return !window.CVWorkspace.busy && !state.isCropping && mainImg.naturalWidth === 8 && mainImg.naturalHeight === 4;'), 'in-place crop');
    assert.deepEqual(nativeImage.createFromPath(historyPath).getSize(), { width: 8, height: 4 });
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return mainImg.naturalWidth === 16 && mainImg.naturalHeight === 8;'), 'Undo crop');
    assert.deepEqual(nativeImage.createFromPath(historyPath).getSize(), { width: 8, height: 4 }, 'Undo crop keeps the saved file');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true, shiftKey: true }), true);
    await waitFor(() => evaluate('return mainImg.naturalWidth === 8 && mainImg.naturalHeight === 4;'), 'Redo crop');

    const beforeAdjust = await pixel();
    await evaluate('openAdjustModal(); $("adj-brightness").value = "40"; $("adj-brightness").dispatchEvent(new Event("input")); $("cfg-adjust-copy").checked = false; $("btn-confirm-adjust").click();');
    await waitFor(() => evaluate('return !window.CVWorkspace.busy && !$("modal-adjust").classList.contains("active");'), 'in-place adjustment');
    const afterAdjust = await pixel();
    assert.notDeepEqual(afterAdjust, beforeAdjust, 'the adjustment changes displayed pixels');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return !window.CVWorkspace.busy;'), 'Undo adjustment decoded');
    assert.deepEqual(await pixel(), beforeAdjust, 'Undo restores the exact previous pixels');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true, shiftKey: true }), true);
    await waitFor(() => evaluate('return !window.CVWorkspace.busy;'), 'Redo adjustment decoded');
    assert.deepEqual(await pixel(), afterAdjust, 'Redo restores the exact adjusted pixels');

    await evaluate('await rotate(90);');
    fs.writeFileSync(historyPath, nativeImage.createFromBitmap(Buffer.alloc(11 * 7 * 4, 210), { width: 11, height: 7 }).toPNG());
    await evaluate("window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return state.images[state.current].diskChanged;'), 'history external conflict');
    assert.equal(await evaluate('return mainImg.naturalWidth === 8 && mainImg.naturalHeight === 4 && window.CVWorkspace.history.status(activeImageHistoryTab()).canUndo;'), true,
      'an external conflict preserves displayed pixels and history');
    while ((await historyStatus()).canUndo) {
      const sequence = await evaluate('return window.CVWorkspace.history.current(activeImageHistoryTab()).seq;');
      await clickHistory("btn-history-undo");
      await waitFor(() => evaluate(`return !window.CVWorkspace.busy && window.CVWorkspace.history.current(activeImageHistoryTab())?.seq !== ${sequence};`), 'Undo through external conflict');
    }
    assert.equal(await evaluate('return mainImg.naturalWidth === 30 && mainImg.naturalHeight === 20 && state.hasChanges && window.CVWorkspace.history.current(activeImageHistoryTab()).pending;'), true,
      'the conflicted baseline stays pending after Undo reaches it');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return mainImg.naturalWidth === 11 && mainImg.naturalHeight === 7 && window.CVWorkspace.history.status(activeImageHistoryTab()).states === 0;'), 'external reload clears history');

    await evaluate('await rotate(90);');
    fs.writeFileSync(historyPath, nativeImage.createFromBitmap(Buffer.alloc(13 * 9 * 4, 220), { width: 13, height: 9 }).toPNG());
    await evaluate("window.dispatchEvent(new Event('focus'));");
    await waitFor(() => evaluate('return state.images[state.current].diskChanged && state.currentRotation === 90;'), 'rotation-only external conflict');
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));");
    await waitFor(() => evaluate('return mainImg.naturalWidth === 13 && mainImg.naturalHeight === 9 && !state.hasChanges && window.CVWorkspace.history.status(activeImageHistoryTab()).states === 0;'),
      'discarding a rotation-only conflict reloads external pixels');

    await evaluate('openResizeModal(); resizeState.lockAspect = false; $("resize-width").value = "5000"; $("resize-width").dispatchEvent(new Event("input")); $("resize-height").value = "5000"; $("resize-height").dispatchEvent(new Event("input"));');
    const oversizedCanvases = await evaluate(`const originalCreate = document.createElement;
      let canvases = 0;
      document.createElement = function(tag, ...args) {
        if (String(tag).toLowerCase() === 'canvas') canvases++;
        return originalCreate.call(this, tag, ...args);
      };
      $('btn-confirm-resize').click();
      await new Promise(resolve => setTimeout(resolve, 120));
      document.createElement = originalCreate;
      return canvases;`);
    assert.equal(oversizedCanvases, 0, 'oversized resize is rejected before allocating a canvas');
    assert.equal(await evaluate('return mainImg.naturalWidth === 13 && mainImg.naturalHeight === 9;'), true);
    await evaluate("closeModal('modal-resize');");

    await evaluate('await rotate(90);');
    const loadingRace = await evaluate(`const tab = activeImageHistoryTab();
      const before = window.CVWorkspace.history.current(tab).seq;
      state.transitioning = true;
      mainImg.onload = () => { state.transitioning = false; };
      mainImg.onerror = () => { state.transitioning = false; };
      mainImg.src = mediaUrl(imageDiskPath(state.images[state.current]), Date.now());
      await moveImageHistory('undo');
      return { unchanged: window.CVWorkspace.history.current(tab).seq === before, transitioned: !state.transitioning };`);
    assert.equal(loadingRace.unchanged && loadingRace.transitioned, true, 'Undo waits while a new image decode is still transitioning');
    await loaded();
    await evaluate('dismissToasts();');
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await evaluate(`applyAppearanceTheme('${theme}','#00d4ff'); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));`);
      const toolbar = await evaluate(`const cluster = $('edit-cluster').getBoundingClientRect();
        const undo = $('btn-history-undo').getBoundingClientRect();
        const redo = $('btn-history-redo').getBoundingClientRect();
        return { inside: undo.left >= cluster.left && redo.right <= cluster.right + 1,
          visible: undo.width > 0 && redo.width > 0 && cluster.right <= window.innerWidth + 1,
          undoDisabled: $('btn-history-undo').disabled, redoDisabled: $('btn-history-redo').disabled };`);
      assert.equal(toolbar.inside && toolbar.visible, true, `history controls fit the toolbar in ${theme}`);
      assert.equal(toolbar.undoDisabled, false);
      assert.equal(toolbar.redoDisabled, true);
      const commitPoint = await evaluate(`const rect = $('btn-commit').getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };`);
      win.webContents.sendInputEvent({ type: 'mouseMove', ...commitPoint });
      await waitFor(() => evaluate('return $("btn-commit").matches(":hover");'), `pending commit hover in ${theme}`);
      const pendingGeometry = await evaluate(`const rect = id => $(id).getBoundingClientRect();
        const cancel = rect('btn-discard'); const commit = rect('btn-commit'); const actions = rect('pending-actions');
        return { aligned: Math.abs(cancel.top - commit.top) < 0.5 && Math.abs(cancel.bottom - commit.bottom) < 0.5,
          sameSize: cancel.width === commit.width && cancel.height === commit.height,
          transform: getComputedStyle($('btn-commit')).transform,
          inside: actions.left >= 0 && actions.right <= window.innerWidth + 1,
          visible: !$('pending-actions').hidden && actions.width > 0 && actions.height > 0 };`);
      assert.equal(pendingGeometry.aligned && pendingGeometry.sameSize && pendingGeometry.inside && pendingGeometry.visible, true,
        `pending rotation actions stay aligned and visible in ${theme}: ${JSON.stringify(pendingGeometry)}`);
      assert.equal(pendingGeometry.transform, 'none', `hovering commit must not shift it in ${theme}`);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 0, y: 0 });
      fs.writeFileSync(path.join(dataDir, `history-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await evaluate("applyAppearanceTheme('cyberviewer','#00d4ff');");
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 0 && !state.hasChanges;'), 'toolbar Undo');

    await evaluate('state.settings.app.restoreSession = true; await window.electronAPI.saveSettings(state.settings.app); window.CVWorkspace.settingsChanged(); await rotate(90); await window.CVWorkspace.flush();');
    const historySession = JSON.parse(fs.readFileSync(path.join(dataDir, 'session.json'), 'utf8'));
    assert.doesNotMatch(JSON.stringify(historySession), /"(?:blob|dataUrl|history|snapshot)"/i, 'session files must not contain image history snapshots');
    assert.equal((await historyStatus()).states, 2, 'flushing a session keeps in-memory history');
    assert.equal(await pressHistoryKey('z', { ctrlKey: true }), true);
    await waitFor(() => evaluate('return state.currentRotation === 0 && !state.hasChanges;'), 'Undo after session flush');
    await evaluate('state.settings.app.restoreSession = false; await window.electronAPI.saveSettings(state.settings.app); window.CVWorkspace.settingsChanged(); await window.CVWorkspace.flush();');

    const pressure = await evaluate(`const history = window.CVWorkspace.history;
      const tab = activeImageHistoryTab();
      const current = history.current(tab);
      const maxTabs = history.limits.maxTabs;
      const maxTotalBytes = history.limits.maxTotalBytes;
      history.limits.maxTabs = 1;
      const tabCandidate = {};
      const tabResult = history.baseline(tabCandidate, { ...current, blob: new Blob([current.blob]) });
      const preservedAfterTabs = history.current(tab) === current;
      history.clear(tabCandidate);
      history.limits.maxTabs = maxTabs;
      history.limits.maxTotalBytes = history.status(tab).bytes;
      const byteCandidate = {};
      const byteResult = history.baseline(byteCandidate, { blob: new Blob([1]), width: 1, height: 1 });
      const preservedAfterBytes = history.current(tab) === current;
      history.clear(byteCandidate);
      history.limits.maxTotalBytes = maxTotalBytes;
      return { tabResult: tabResult.reason, byteResult: byteResult.reason, preservedAfterTabs, preservedAfterBytes };`);
    assert.deepEqual(pressure, { tabResult: 'memory', byteResult: 'memory', preservedAfterTabs: true, preservedAfterBytes: true },
      'memory and tab limits never evict the visible current state');

    await evaluate(`window.CVWorkspace.history.limits.maxSnapshotBytes = 1;
      window.CVWorkspace.clearHistory(activeImageHistoryTab());
      openResizeModal(); resizeState.lockAspect = false;
      $('resize-width').value = '12'; $('resize-width').dispatchEvent(new Event('input'));
      $('resize-height').value = '6'; $('resize-height').dispatchEvent(new Event('input'));
      $('cfg-resize-copy').checked = false; $('btn-confirm-resize').click();`);
    await waitFor(() => evaluate('return !window.CVWorkspace.busy && !$("modal-resize").classList.contains("active") && mainImg.naturalWidth === 12 && mainImg.naturalHeight === 6;'), 'resize without history capture');
    assert.equal((await historyStatus()).states, 0, 'a valid edit still succeeds when snapshots are unavailable');
    await evaluate('window.CVWorkspace.history.limits.maxSnapshotBytes = 24 * 1024 * 1024;');
    console.log('PASS history: per-tab Undo/Redo, shortcuts and native fields, autosave/save, rotated copies, resize/crop/adjust pixels, external conflicts, memory preflight, aligned pending actions in three themes, memory-only sessions');
  } else if (phase === 'no-restore-setup') {
    await loaded();
    assert.equal(await evaluate('return window.CVWorkspace.model.active.image.fromClipboard;'), true);
    await evaluate("openConfig(); $('cfg-restore-session').click();");
    await waitFor(() => evaluate('return state.settings.app.restoreSession === false;'), 'disable session before restart');
    await evaluate("closeModal('modal-config'); await window.CVWorkspace.flush();");
    assert.equal(fs.existsSync(path.join(dataDir, 'session.json')), false);
    assert.equal(await evaluate('return mainImg.naturalWidth;'), 80,
      'disabling session restore keeps the pasted image in the current process');
    console.log('PASS no-restore setup: pasted image remains visible until restart');
  } else if (phase === 'no-restore') {
    assert.equal(await evaluate('return state.settings.app.restoreSession;'), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'session.json')), false);
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 0);
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.some(tab => tab.image.fromClipboard);'), false);
    console.log('PASS no-restore: pasted image does not return after restarting with session saving disabled');
  } else if (phase === 'welcome') {
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 0);
    assert.equal(await evaluate("return $('image-tabs').hidden && document.body.classList.contains('empty-state');"), true,
      'a fresh empty workspace keeps the tab strip hidden');

    const welcomeFile = path.join(dataDir, 'welcome-file.png');
    const welcomePng = pngAt(36, 24, 200);
    fs.writeFileSync(welcomeFile, welcomePng);
    await evaluate('await window.CVWorkspace.openFiles([{ path: ' + JSON.stringify(welcomeFile) + ', name: "welcome-file.png", size: ' + welcomePng.length + ' }]);');
    await loaded();
    const fileTabId = await evaluate('return window.CVWorkspace.model.activeId;');

    // The tab menu toggles Favorites for file tabs from its header actions,
    // while the empty-strip menu exposes its own action header.
    const favoriteMenu = await evaluate(`const id = ${JSON.stringify(fileTabId)};
      const filePath = ${JSON.stringify(welcomeFile)};
      const beforeFav = (state.settings.app.favorites || []).includes(filePath);
      const headerOf = entries => entries.find(entry => entry.type === 'header');
      const favOf = entries => (headerOf(entries)?.actions || []).find(action => action.id === 'favorite');
      const first = window.CVWorkspace.contextMenu(id);
      const item = favOf(first);
      const labelBefore = item?.label;
      item?.action();
      const toggled = (state.settings.app.favorites || []).includes(filePath);
      const second = window.CVWorkspace.contextMenu(id);
      const after = favOf(second);
      const labelAfter = after?.label;
      const activeAfter = !!after?.active;
      item?.action();
      return {
        hasItem: !!item,
        labelBefore,
        labelAfter,
        expected: CVI18n.t('ctx_action_favorite'),
        toggled: toggled !== beforeFav,
        activeAfter,
        restored: ((state.settings.app.favorites || []).includes(filePath)) === beforeFav
      };`);
    assert.equal(favoriteMenu.hasItem, true, 'file tabs expose a Favorites action in the tab menu header');
    assert.equal(favoriteMenu.labelBefore, favoriteMenu.expected);
    assert.equal(favoriteMenu.labelAfter, favoriteMenu.expected);
    assert.equal(favoriteMenu.toggled, true, 'the Favorites action toggles the file path');
    assert.equal(favoriteMenu.activeAfter, true, 'the action reports the active state after toggling');
    assert.equal(favoriteMenu.restored, true, 'the test restores the original Favorites state');
    const emptyStripMenu = await evaluate(`const entries = window.CVWorkspace.barMenu(); return {
      first: entries[0].type,
      actions: (entries[0].actions || []).map(action => action.id),
      labels: entries.slice(1).map(entry => entry.label || entry.type),
      expectedFind: CVI18n.t('tabs_list_tip')
    };`);
    assert.equal(emptyStripMenu.first, 'header', 'the empty tab-strip menu starts with its action header');
    assert.deepEqual(emptyStripMenu.actions, ['new', 'open', 'paste', 'close-all'],
      'the strip header offers new, open, paste and close-all');
    assert.equal(emptyStripMenu.labels[0], emptyStripMenu.expectedFind,
      'the entries after the header start with the find-tab action, without repeating the header actions');

    // The restore pointer guard drops tooltips while the window is shown until
    // the pointer moves or its short deadline expires.
    await waitFor(() => evaluate('return !restorePointerPending && Date.now() >= ttRestoreSuppressUntil;'),
      'restore pointer guard and tooltip suppression finished (welcome tooltips)');

    // Tooltips advertise the shortcut chips on the two tab-bar controls.
    await evaluate("$('image-tabs-open').focus();");
    await waitFor(() => evaluate(`const card = $('titlebar-tooltip');
      return card?.querySelector('.tt-label')?.textContent === CVI18n.t('tabs_new') &&
        [...card.querySelectorAll('.tooltip-shortcut-key')].map(node => node.textContent).join('+') === 'Ctrl+T';`),
      'plus button tooltip');
    const plusTip = await evaluate(`const card = $('titlebar-tooltip');
      return { label: $('image-tabs-open').getAttribute('aria-label'),
        text: card?.querySelector('.tt-label')?.textContent || '',
        kbd: [...(card?.querySelectorAll('.tooltip-shortcut-key') || [])].map(node => node.textContent).join('+') };`);
    assert.deepEqual(plusTip, {
      label: await evaluate("return CVI18n.t('tabs_new');"),
      text: await evaluate("return CVI18n.t('tabs_new');"),
      kbd: 'Ctrl+T'
    }, 'the plus button advertises Ctrl+T in its tooltip and accessible name');
    await evaluate("$('image-tabs-open').blur(); $('image-tabs-list-btn').focus();");
    await waitFor(() => evaluate(`const card = $('titlebar-tooltip');
      return card?.querySelector('.tt-label')?.textContent === CVI18n.t('tabs_list_tip') &&
        [...card.querySelectorAll('.tooltip-shortcut-key')].map(node => node.textContent).join('+') === 'Ctrl+K';`),
      'tab list button tooltip');
    const listTip = await evaluate(`const card = $('titlebar-tooltip');
      return { text: card?.querySelector('.tt-label')?.textContent || '',
        kbd: [...(card?.querySelectorAll('.tooltip-shortcut-key') || [])].map(node => node.textContent).join('+') };`);
    assert.deepEqual(listTip, {
      text: await evaluate("return CVI18n.t('tabs_list_tip');"),
      kbd: 'Ctrl+K'
    }, 'the tab list button advertises Ctrl+K in its tooltip');

    // The plus button opens the welcome screen in a new tab.
    await evaluate('clearRecentFiles(); pushRecentFile(' + JSON.stringify(welcomeFile) + ');');
    await evaluate("$('image-tabs-open').click();");
    await waitFor(() => evaluate('return window.CVWorkspace.model.active?.welcome === true;'), 'plus opens a welcome tab');
    const welcomeId = await evaluate('return window.CVWorkspace.model.activeId;');
    assert.equal(await evaluate('return window.CVWorkspace.contextMenu(' + JSON.stringify(welcomeId) + ').some(entry => entry.icon === \'star\');'), false,
      'welcome tabs have no file Favorites action in their context menu');
    const welcomeState = await evaluate(`return {
      count: window.CVWorkspace.model.tabs.length,
      index: window.CVWorkspace.model.tabs.findIndex(tab => tab.id === window.CVWorkspace.model.activeId),
      empty: document.body.classList.contains('empty-state'),
      bar: !$('image-tabs').hidden,
      drop: getComputedStyle($('drop-zone')).display !== 'none' && !$('drop-zone').hidden,
      label: document.querySelector('.image-tab-shell.active .image-tab-name')?.textContent,
      expectedLabel: CVI18n.t('tabs_welcome'),
      mediaIcon: !!document.querySelector('.image-tab-shell.active .image-tab-media-icon svg'),
      spinner: $('spinner').classList.contains('active')
    };`);
    assert.equal(welcomeState.count, 2);
    assert.equal(welcomeState.index, 1, 'the new tab lands next to the active tab by default');
    assert.equal(welcomeState.empty, true);
    assert.equal(welcomeState.bar, true);
    assert.equal(welcomeState.drop, true);
    assert.equal(welcomeState.label, welcomeState.expectedLabel);
    assert.equal(welcomeState.mediaIcon, true);
    assert.equal(welcomeState.spinner, false, 'the loading spinner stays hidden on the welcome screen');
    assert.equal(await evaluate("return $('image-tabs-list-btn').getAttribute('aria-label');"),
      await evaluate("return CVI18n.t('tabs_list', { count: window.CVWorkspace.model.tabs.length });"),
      'the tab list accessible name resolves its plural label with the count');

    // The welcome screen lists recent files in a collapsible panel; collapsing
    // it leaves the welcome card centered again.
    await waitFor(() => evaluate("return !$('welcome-recents').hidden && $('welcome-recents-list').querySelectorAll('.welcome-recents-item').length === 1;"),
      'welcome recent list rendered');
    await waitFor(() => evaluate("const button = $('welcome-recents-list').querySelector('.welcome-recents-item'); return !!button?.classList.contains('tt-portaled') && !!button?.classList.contains('cyber-tooltip');"),
      'recent row tooltip is portaled');
    const recentsState = await evaluate(`const zone = $('drop-zone').getBoundingClientRect();
      const card = document.querySelector('#drop-zone .drop-frame').getBoundingClientRect();
      const list = $('welcome-recents-list');
      const button = list.querySelector('.welcome-recents-item');
      const pathNode = button.querySelector('.welcome-recents-item-path');
      return {
        items: [...list.querySelectorAll('.welcome-recents-item')].map(item => ({
          name: item.querySelector('.welcome-recents-item-name').textContent,
          path: item.querySelector('.welcome-recents-item-path').textContent
        })),
        title: $('welcome-recents-title').textContent,
        expectedTitle: CVI18n.t('menu_recent'),
        count: $('welcome-recents-count').textContent,
        collapseLabel: $('btn-welcome-recents-collapse').getAttribute('aria-label'),
        expectedCollapse: CVI18n.t('welcome_recent_collapse'),
        collapseExpanded: $('btn-welcome-recents-collapse').getAttribute('aria-expanded'),
        expandHidden: $('btn-welcome-recents-expand').hidden,
        cardCenter: card.left + card.width / 2,
        zoneCenter: zone.left + zone.width / 2,
        icon: !!button?.querySelector('.welcome-recents-item-icon svg'),
        pathTruncated: pathNode.scrollWidth > pathNode.clientWidth + 1,
        portaled: button.classList.contains('cyber-tooltip') && button.classList.contains('tt-portaled'),
        pseudoDisplay: getComputedStyle(button, '::after').display,
        horizontalOverflow: list.scrollWidth - list.clientWidth
      };`);
    assert.deepEqual(recentsState.items, [{ name: 'welcome-file.png', path: welcomeFile }]);
    assert.equal(recentsState.title, recentsState.expectedTitle);
    assert.equal(recentsState.count, '1');
    assert.equal(recentsState.collapseLabel, recentsState.expectedCollapse);
    assert.equal(recentsState.collapseExpanded, 'true');
    assert.equal(recentsState.expandHidden, true);
    assert.equal(recentsState.icon, true);
    assert.equal(recentsState.pathTruncated, true, 'the long recent path is truncated and owns a tooltip');
    assert.equal(recentsState.portaled, true, 'the recent row uses the portaled tooltip');
    assert.equal(recentsState.pseudoDisplay, 'none', 'the clipped CSS bubble is disabled for the recent row');
    assert.ok(recentsState.horizontalOverflow <= 0,
      `the recent list has no horizontal scrollbar (overflow ${recentsState.horizontalOverflow})`);
    assert.ok(recentsState.cardCenter < recentsState.zoneCenter - 50,
      'the expanded recent list shifts the welcome card left');

    // Recent rows hydrate real thumbnails from a pruned per-entry cache.
    const recentThumbDir = path.join(dataDir, 'recent_thumbs');
    const thumbLoaded = () => evaluate(`const img = $('welcome-recents-list').querySelector('.welcome-recents-item-icon .welcome-recents-thumb');
      return !!img && img.complete && img.naturalWidth > 0 && img.closest('.welcome-recents-item-icon').classList.contains('has-thumb');`);
    await waitFor(thumbLoaded, 'recent local thumbnail renders');
    await waitFor(() => fs.existsSync(recentThumbDir) && fs.readdirSync(recentThumbDir).some(name => name.endsWith('.jpg')),
      'recent thumbnail is cached on disk');
    assert.equal(await evaluate('const r = await window.electronAPI.clearThumbnailCache(); return r.ok;'), true);
    await waitFor(() => !fs.readdirSync(recentThumbDir).some(name => name.endsWith('.jpg')),
      'thumbnail cache clear removes recent previews');
    await evaluate('resetRecentThumbnailCache();');
    await waitFor(thumbLoaded, 'recent thumbnail regenerates after clearing cache');

    await evaluate("$('welcome-recents-list').querySelector('.welcome-recents-item').focus();");
    await waitFor(() => evaluate(`const tip = $('titlebar-tooltip');
      return !!tip && !tip.hidden && tip.classList.contains('is-visible') &&
        tip.querySelector('.tt-label')?.textContent === ${JSON.stringify(welcomeFile)};`),
      'recent row tooltip escapes the panel');
    const recentTooltip = await evaluate(`const tip = $('titlebar-tooltip');
      const rect = tip.getBoundingClientRect();
      const item = $('welcome-recents-list').querySelector('.welcome-recents-item');
      const result = { parentBody: tip.parentElement === document.body,
        position: getComputedStyle(tip).position,
        inViewport: rect.left >= 0 && rect.right <= window.innerWidth && rect.top >= 0 && rect.bottom <= window.innerHeight,
        width: rect.width };
      item.blur();
      result.hiddenAfterBlur = tip.hidden;
      return result;`);
    assert.deepEqual(recentTooltip, {
      parentBody: true, position: 'fixed', inViewport: true, width: recentTooltip.width, hiddenAfterBlur: true
    }, 'the recent row tooltip is portaled to the viewport and hides on blur');

    await evaluate("$('btn-welcome-recents-collapse').click();");
    await waitFor(() => evaluate("return $('welcome-recents').hidden && !$('btn-welcome-recents-expand').hidden && document.activeElement?.id === 'btn-welcome-recents-expand';"),
      'collapsing the recent list moves focus to the expand control');
    const collapsedState = await evaluate(`const zone = $('drop-zone').getBoundingClientRect();
      const card = document.querySelector('#drop-zone .drop-frame').getBoundingClientRect();
      return {
        centerDelta: Math.abs((card.left + card.width / 2) - (zone.left + zone.width / 2)),
        expandLabel: $('btn-welcome-recents-expand').getAttribute('aria-label'),
        expectedExpand: CVI18n.t('welcome_recent_expand'),
        expanded: $('btn-welcome-recents-expand').getAttribute('aria-expanded')
      };`);
    assert.ok(collapsedState.centerDelta <= 1.5,
      `collapsing the recent list centers the card again (delta ${collapsedState.centerDelta})`);
    assert.equal(collapsedState.expandLabel, collapsedState.expectedExpand);
    assert.equal(collapsedState.expanded, 'false');

    const expandCentering = await evaluate(`
      const deltas = {};
      for (const theme of ['cyberviewer', 'gray', 'light']) {
        applyAppearanceTheme(theme, '#00d4ff');
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const button = $('btn-welcome-recents-expand').getBoundingClientRect();
        const zone = $('drop-zone').getBoundingClientRect();
        deltas[theme] = Math.abs((button.top + button.height / 2) - (zone.top + zone.height / 2));
      }
      applyAppearanceTheme('cyberviewer', '#00d4ff');
      return deltas;
    `);
    for (const [theme, delta] of Object.entries(expandCentering)) {
      assert.ok(delta <= 1.5, `the expand control stays vertically centered in ${theme} (delta ${delta})`);
    }
    const expandPoint = await evaluate(`const rect = $('btn-welcome-recents-expand').getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };`);
    win.webContents.sendInputEvent({ type: 'mouseMove', ...expandPoint });
    await waitFor(() => evaluate('return $("btn-welcome-recents-expand").matches(":hover");'), 'expand control hover');
    win.webContents.sendInputEvent({ type: 'mouseDown', x: expandPoint.x, y: expandPoint.y, button: 'left', clickCount: 1 });
    await waitFor(() => evaluate('return $("btn-welcome-recents-expand").matches(":active");'), 'expand control pressed');
    const pressedExpand = await evaluate(`const button = $('btn-welcome-recents-expand');
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(${expandPoint.x}, ${expandPoint.y});
      return {
        hitInside: !!hit?.closest('#btn-welcome-recents-expand'),
        centerDelta: Math.abs((rect.top + rect.height / 2) - ${expandPoint.y}),
        translate: getComputedStyle(button).translate
      };`);
    assert.equal(pressedExpand.hitInside, true, 'pressing the expand control keeps the pointer inside it');
    assert.ok(pressedExpand.centerDelta <= 2,
      `pressing the expand control does not jump (delta ${pressedExpand.centerDelta})`);
    assert.notEqual(pressedExpand.translate, 'none', 'pressing the expand control keeps its centering translate');
    win.webContents.sendInputEvent({ type: 'mouseUp', x: expandPoint.x, y: expandPoint.y, button: 'left', clickCount: 1 });
    await waitFor(() => evaluate("return !$('welcome-recents').hidden && $('btn-welcome-recents-expand').hidden && document.activeElement?.id === 'btn-welcome-recents-collapse';"),
      'a real click expands the recent list and moves focus to the collapse control');

    // The welcome CTA uses the deeper light fill with a white label.
    await evaluate("applyAppearanceTheme('light', '#00d4ff');");
    await delay(420);
    const lightCta = await evaluate(`const style = getComputedStyle($('btn-drop-open'));
      const result = { background: style.backgroundColor, color: style.color };
      applyAppearanceTheme('cyberviewer', '#00d4ff');
      return result;`);
    assert.deepEqual(lightCta, { background: 'rgb(0, 121, 139)', color: 'rgb(255, 255, 255)' },
      'the light theme Open button has white text on the deeper accent fill');

    // Ctrl+T creates another welcome tab, focuses its tab button and ArrowLeft
    // moves activation and focus to the previous tab.
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, bubbles: true, cancelable: true }));");
    await waitFor(() => evaluate("return window.CVWorkspace.model.tabs.length === 3 && window.CVWorkspace.model.active?.welcome === true && document.activeElement?.id === window.CVWorkspace.model.activeId;"),
      'Ctrl+T opens and focuses a welcome tab');
    const secondWelcome = await evaluate('return window.CVWorkspace.model.activeId;');
    assert.notEqual(secondWelcome, welcomeId);
    await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));");
    await waitFor(() => evaluate('return window.CVWorkspace.model.activeId === ' + JSON.stringify(welcomeId) + ' && document.activeElement?.id === ' + JSON.stringify(welcomeId) + ';'),
      'ArrowLeft activates the previous welcome tab');
    await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));");
    await loaded();
    await waitFor(() => evaluate('return window.CVWorkspace.model.activeId === ' + JSON.stringify(fileTabId) + ' && document.activeElement?.id === ' + JSON.stringify(fileTabId) + ';'),
      'Home activates the first tab and focuses its button');

    // Ctrl+K toggles the searchable switcher; Home/End and Escape work from
    // the keyboard and focus returns to the list button.
    await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));");
    await waitFor(() => evaluate("return !$('tab-switcher').hidden && document.activeElement?.id === 'tab-search' && $('image-tabs-list-btn').getAttribute('aria-expanded') === 'true';"),
      'Ctrl+K opens the tab switcher with focus in its search field');
    await evaluate("$('tab-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));");
    assert.equal(await evaluate("return document.activeElement?.classList.contains('tab-switcher-item-open');"), true);
    await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));");
    assert.equal(await evaluate("return document.activeElement === $('tab-switcher-list').querySelectorAll('.tab-switcher-item-open')[window.CVWorkspace.model.tabs.length - 1];"), true);
    await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));");
    await waitFor(() => evaluate("return $('tab-switcher').hidden && document.activeElement?.id === 'image-tabs-list-btn' && $('image-tabs-list-btn').getAttribute('aria-expanded') === 'false';"),
      'Escape closes the switcher and restores focus to its button');

    // Opening a file from an active welcome tab replaces that placeholder.
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(welcomeId) + ');');
    const beforeReplace = await evaluate('return window.CVWorkspace.model.tabs.length;');
    await evaluate('await window.CVWorkspace.openPath(' + JSON.stringify(welcomeFile) + ');');
    await loaded();
    const afterReplace = await evaluate(`const active = window.CVWorkspace.model.active;
      return { count: window.CVWorkspace.model.tabs.length, welcome: !!active.welcome,
        path: active.image?.file?.path, remains: window.CVWorkspace.model.tabs.some(tab => tab.welcome) };`);
    assert.equal(afterReplace.count, beforeReplace, 'opening files from a welcome tab reuses its slot');
    assert.equal(afterReplace.welcome, false);
    assert.equal(afterReplace.path, welcomeFile);
    assert.equal(afterReplace.remains, true, 'other welcome tabs stay open');

    // Clicking a recent row opens the file in the active welcome slot.
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(secondWelcome) + ');');
    await waitFor(() => evaluate('return window.CVWorkspace.model.activeId === ' + JSON.stringify(secondWelcome) + ' && !$(\'welcome-recents\').hidden;'),
      'second welcome active with recent list visible');
    await evaluate("$('welcome-recents-list').querySelector('.welcome-recents-item').click();");
    await loaded();
    await waitFor(() => evaluate('return !window.CVWorkspace.model.active?.welcome && window.CVWorkspace.model.active?.image?.file?.path === ' + JSON.stringify(welcomeFile) + ';'),
      'recent row opens the file in the welcome slot');
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.some(tab => tab.welcome);'), false,
      'clicking the recent row replaced the active welcome placeholder');

    await evaluate('window.CVWorkspace.closeTabs(window.CVWorkspace.model.tabs.filter(tab => tab.welcome).map(tab => tab.id));');
    await waitFor(() => evaluate('return !window.CVWorkspace.model.tabs.some(tab => tab.welcome);'), 'welcome tabs close cleanly');
    assert.equal(await evaluate('return window.CVWorkspace.model.closed.some(tab => tab.welcome);'), false,
      'closing a welcome tab never enters the reopen history');

    const tabMenuActions = await evaluate(`const model = window.CVWorkspace.model;
      const active = model.active;
      const filePath = active.image.file.path;
      const menu = window.CVWorkspace.contextMenu(active.id);
      const copyNameItem = menu.find(item => item.label === CVI18n.t('menu_copy_file_name'));
      const copyItem = (menu.find(item => item.type === 'header')?.actions || []).find(action => action.id === 'copy');
      const showItem = menu.find(item => item.label === CVI18n.t('menu_show'));
      const closeLeftItem = menu.find(item => item.label === CVI18n.t('tabs_close_left'));
      let copied = '';
      let copiedName = '';
      const originalCopyText = window.copyText;
      window.copyText = value => {
        if (value === filePath) copied = value;
        else copiedName = value;
        return Promise.resolve(true);
      };
      copyNameItem?.action();
      copyItem?.action();
      window.copyText = originalCopyText;
      return {
        copied, copiedName, filePath,
        copyNameIcon: copyNameItem?.icon,
        copyIcon: copyItem?.icon,
        showIcon: showItem?.icon,
        showLabel: showItem?.label,
        closeLeftEnabled: closeLeftItem?.enabled,
        closeLeftLabel: closeLeftItem?.label,
        expectedCloseLeft: CVI18n.t('tabs_close_left'),
        index: model.tabs.indexOf(active),
        count: model.tabs.length
      };`);
    assert.deepEqual({
      copied: tabMenuActions.copied,
      copiedName: tabMenuActions.copiedName,
      filePath: tabMenuActions.filePath,
      copyNameIcon: tabMenuActions.copyNameIcon,
      copyIcon: tabMenuActions.copyIcon,
      showIcon: tabMenuActions.showIcon,
      showLabel: tabMenuActions.showLabel
    }, {
      copied: tabMenuActions.filePath,
      copiedName: 'welcome-file.png',
      filePath: tabMenuActions.filePath,
      copyNameIcon: 'file',
      copyIcon: 'copy',
      showIcon: 'folder-open',
      showLabel: await evaluate("return CVI18n.t('menu_show');")
    }, 'the tab context menu copies the file name and path and exposes Show in Explorer');
    assert.equal(tabMenuActions.closeLeftLabel, tabMenuActions.expectedCloseLeft);
    assert.equal(tabMenuActions.closeLeftEnabled, tabMenuActions.index > 0);
    await evaluate(`const model = window.CVWorkspace.model;
      const active = model.active;
      const item = window.CVWorkspace.contextMenu(active.id).find(entry => entry.label === CVI18n.t('tabs_close_left'));
      item.action();`);
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 1 && window.CVWorkspace.model.activeId;'),
      'close tabs to the left');
    assert.equal(await evaluate('return window.CVWorkspace.model.active.id;'), await evaluate('return window.CVWorkspace.model.tabs[0].id;'));

    // Recent entries cover YouTube videos and playlists too, with their own
    // icon, title, canonical link and a single "Recent" heading.
    await evaluate("$('image-tabs-open').click();");
    await waitFor(() => evaluate('return window.CVWorkspace.model.active?.welcome === true;'), 'welcome tab for recent YouTube checks');
    await evaluate(`clearRecentFiles();
      pushRecentFile(${JSON.stringify(welcomeFile)});
      pushRecentFile('https://youtu.be/abcdefghijk', { label: 'CyberGems Demo Video' });
      pushRecentFile('https://www.youtube.com/watch?v=M7lc1UVf-VE&list=PLC77007E23FF423C6');`);
    const recentEntries = await evaluate(`return {
      title: $('welcome-recents-title').textContent,
      expectedTitle: CVI18n.t('menu_recent'),
      items: [...$('welcome-recents-list').querySelectorAll('.welcome-recents-item')].map(item => ({
        name: item.querySelector('.welcome-recents-item-name').textContent,
        path: item.querySelector('.welcome-recents-item-path').textContent,
        icon: item.querySelector('.welcome-recents-item-icon').dataset.mediaType
      })),
      expectedPlaylist: CVI18n.t('props_youtube_playlist')
    };`);
    assert.equal(recentEntries.title, 'Recent', 'the recent panel heading is just Recent');
    assert.equal(recentEntries.title, recentEntries.expectedTitle);
    assert.deepEqual(recentEntries.items, [
      { name: recentEntries.expectedPlaylist, path: 'https://www.youtube.com/playlist?list=PLC77007E23FF423C6', icon: 'youtube' },
      { name: 'CyberGems Demo Video', path: 'https://www.youtube.com/watch?v=abcdefghijk', icon: 'youtube' },
      { name: 'welcome-file.png', path: welcomeFile, icon: 'image' }
    ], 'recent entries list YouTube playlists, videos and local files with their own icons and names');
    await waitFor(() => {
      const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
      return disk.app.recentFiles?.[0] === 'https://www.youtube.com/playlist?list=PLC77007E23FF423C6' &&
        disk.app.recentLabels?.['https://www.youtube.com/watch?v=abcdefghijk'] === 'CyberGems Demo Video';
    }, 'recent YouTube entries and labels persist to settings');
    const playlistUrl = 'https://www.youtube.com/playlist?list=PLC77007E23FF423C6';
    await evaluate('setRecentLabel(' + JSON.stringify(playlistUrl) + ', "  CyberGems   Playlist  ");');
    const labeledRecent = await evaluate(`return [...$('welcome-recents-list').querySelectorAll('.welcome-recents-item')].map(item => ({
      name: item.querySelector('.welcome-recents-item-name').textContent,
      path: item.querySelector('.welcome-recents-item-path').textContent
    }));`);
    assert.deepEqual(labeledRecent.map(item => item.path), [
      playlistUrl,
      'https://www.youtube.com/watch?v=abcdefghijk',
      welcomeFile
    ], 'metadata updates the playlist label without changing recent order');
    assert.equal(labeledRecent[0].name, 'CyberGems Playlist');
    await waitFor(() => {
      const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
      return disk.app.recentLabels?.[playlistUrl] === 'CyberGems Playlist';
    }, 'resolved playlist title persists to settings');
    const openedRecent = await evaluate(`let opened = '';
      const original = window.CVYouTube.openUrl;
      window.CVYouTube.openUrl = async value => { opened = value; return true; };
      $('welcome-recents-list').querySelectorAll('.welcome-recents-item')[1].click();
      await Promise.resolve();
      window.CVYouTube.openUrl = original;
      return opened;`);
    assert.equal(openedRecent, 'https://www.youtube.com/watch?v=abcdefghijk',
      'clicking a recent YouTube entry sends its canonical link to the YouTube viewer');
    fs.mkdirSync(recentThumbDir, { recursive: true });
    fs.writeFileSync(path.join(recentThumbDir, 'stale-old.jpg'), Buffer.alloc(16));
    await evaluate('clearRecentFiles();');
    await waitFor(() => {
      const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
      return disk.app.recentFiles?.length === 0 && Object.keys(disk.app.recentLabels || {}).length === 0;
    }, 'clearing recent entries also clears their YouTube labels');
    await waitFor(() => !fs.existsSync(recentThumbDir) || !fs.readdirSync(recentThumbDir).some(name => name.endsWith('.jpg')),
      'clearing recent entries removes cached thumbnails');
    console.log('PASS welcome: plus and Ctrl+T open the welcome screen in a new tab, Ctrl+K drives the switcher, recents collapse cleanly, and keyboard navigation keeps focus');
  } else if (phase === 'welcome-session') {
    assert.equal(await evaluate('return window.CVWorkspace.model.tabs.length;'), 0,
      'fresh workspace starts empty for welcome session setup');
    const welcomeFile = path.join(dataDir, 'welcome-file.png');
    await evaluate('await window.CVWorkspace.openPath(' + JSON.stringify(welcomeFile) + ');');
    await loaded();
    await evaluate("$('image-tabs-open').click();");
    await waitFor(() => evaluate('return window.CVWorkspace.model.active?.welcome === true;'), 'first welcome tab for session');
    const firstWelcome = await evaluate('return window.CVWorkspace.model.activeId;');
    await evaluate("$('image-tabs-open').click();");
    await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.filter(tab => tab.welcome).length === 2;'), 'second welcome tab for session');
    const secondWelcome = await evaluate('return window.CVWorkspace.model.activeId;');
    await evaluate('await window.CVWorkspace.activate(' + JSON.stringify(firstWelcome) + ');');
    await waitFor(() => evaluate('return window.CVWorkspace.model.activeId === ' + JSON.stringify(firstWelcome) + ';'), 'first welcome tab active');
    assert.equal(await evaluate('return await window.CVWorkspace.flush();'), true, 'flushes welcome tabs to the session');
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'session.json'), 'utf8'));
    assert.equal(saved.tabs.length, 3);
    assert.equal(saved.tabs.filter(tab => tab.welcome).length, 2);
    assert.equal(saved.activeId, firstWelcome);
    fs.writeFileSync(path.join(dataDir, 'welcome-session-expected.json'), JSON.stringify({
      ids: saved.tabs.map(tab => tab.id),
      welcomeIds: saved.tabs.filter(tab => tab.welcome).map(tab => tab.id),
      activeId: saved.activeId
    }));
    console.log('PASS welcome-session: welcome placeholders save with their order and active tab');
  } else if (phase === 'welcome-restore') {
    const expected = JSON.parse(fs.readFileSync(path.join(dataDir, 'welcome-session-expected.json'), 'utf8'));
    const restored = await evaluate(`const active = window.CVWorkspace.model.active;
      return {
        ids: window.CVWorkspace.model.tabs.map(tab => tab.id),
        welcomeIds: window.CVWorkspace.model.tabs.filter(tab => tab.welcome).map(tab => tab.id),
        activeId: window.CVWorkspace.model.activeId,
        activeWelcome: !!active?.welcome,
        activeWelcomeImage: active ? active.image : 'missing',
        empty: document.body.classList.contains('empty-state'),
        drop: getComputedStyle($('drop-zone')).display !== 'none' && !$('drop-zone').hidden,
        tabsVisible: !$('image-tabs').hidden,
        label: document.querySelector('.image-tab-shell.active .image-tab-name')?.textContent,
        expectedLabel: CVI18n.t('tabs_welcome'),
        spinner: $('spinner').classList.contains('active')
      };`);
    assert.deepEqual(restored.ids, expected.ids);
    assert.deepEqual(restored.welcomeIds, expected.welcomeIds);
    assert.equal(restored.activeId, expected.activeId);
    assert.equal(restored.activeWelcome, true, 'the saved active welcome tab is restored as active');
    assert.equal(restored.activeWelcomeImage, null);
    assert.equal(restored.empty, true);
    assert.equal(restored.drop, true);
    assert.equal(restored.tabsVisible, true);
    assert.equal(restored.label, restored.expectedLabel);
    assert.equal(restored.spinner, false);

    const welcomeFile = path.join(dataDir, 'welcome-file.png');
    await evaluate('await window.CVWorkspace.openPath(' + JSON.stringify(welcomeFile) + ');');
    await loaded();
    const afterOpen = await evaluate(`return {
      count: window.CVWorkspace.model.tabs.length,
      welcomes: window.CVWorkspace.model.tabs.filter(tab => tab.welcome).map(tab => tab.id),
      activeWelcome: !!window.CVWorkspace.model.active?.welcome,
      activePath: window.CVWorkspace.model.active?.image?.file?.path
    };`);
    assert.equal(afterOpen.count, expected.ids.length);
    assert.equal(afterOpen.activeWelcome, false);
    assert.equal(afterOpen.activePath, welcomeFile);
    assert.deepEqual(afterOpen.welcomes, expected.welcomeIds.filter(id => id !== expected.activeId));
    console.log('PASS welcome-restore: restored welcome tabs keep order, active state and placeholder behavior after restart');
  }
  app.exit(0);
}).catch(error => { fs.writeSync(2, (error.stack || error) + '\n'); app.exit(1); });
setTimeout(() => { fs.writeSync(2, 'Workspace smoke timeout\n'); app.exit(2); }, 85000);
