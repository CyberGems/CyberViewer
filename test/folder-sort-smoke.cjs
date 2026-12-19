'use strict';

// Folder sort order: the sidebar select, the direction toggle, the
// Configuration rows and the persisted setting reorder the open folder without
// a reload, and next/previous follow the new order.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.versions.electron) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-sort-test-'));
  const environment = { ...process.env, CV_SORT_TEST_DIR: dataDir };
  // An inherited ELECTRON_RUN_AS_NODE would start the binary as plain Node.
  delete environment.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: environment,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 180000
  });
  console.log(result.stdout || '');
  if (result.stderr) console.error(result.stderr);
  if (result.error || result.status !== 0) {
    console.error(result.error || `Folder sort smoke exited ${result.status}`);
    console.error('Isolated test data: ' + dataDir);
    process.exit(1);
  }
  console.log('Folder sort test data and screenshots: ' + dataDir);
  process.exit(0);
}

const { app, BrowserWindow, nativeImage } = require('electron');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// Restricted shells without a usable GPU can opt into software rendering.
if (process.env.CV_SMOKE_SOFTWARE_RENDERING === '1') {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}
const dataDir = process.env.CV_SORT_TEST_DIR;
if (!dataDir || !path.basename(dataDir).startsWith('cyberviewer-sort-test-')) {
  throw Error('Isolated profile required');
}
app.setPath('userData', dataDir);
app.setName('CyberViewer Folder Sort Test');
process.argv.push('--startup');

// Creation order sets the birth time; utimes below sets the modified time.
// Sizes follow the pixel dimensions so size order is deterministic too.
const fixtures = [
  { name: 'charlie.png', kind: 'png', width: 180, height: 120, modifiedMinutes: 10 },
  { name: 'alpha.jpg', kind: 'jpg', width: 60, height: 40, modifiedMinutes: 30 },
  { name: 'bravo.mp3', kind: 'mp3', modifiedMinutes: 20 },
  { name: 'delta.png', kind: 'png', width: 220, height: 160, modifiedMinutes: 40 }
];

function pngOf(width, height, tint) {
  const bitmap = Buffer.alloc(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    bitmap[p * 4] = (p % width + tint) % 256;
    bitmap[p * 4 + 1] = (Math.floor(p / width) + tint) % 256;
    bitmap[p * 4 + 2] = tint;
    bitmap[p * 4 + 3] = 255;
  }
  return nativeImage.createFromBitmap(bitmap, { width, height });
}

function writeFixtures() {
  const now = Date.now();
  fixtures.forEach((fixture, index) => {
    const target = path.join(dataDir, fixture.name);
    if (fixture.kind === 'mp3') {
      const silentFrame = Buffer.alloc(417);
      silentFrame.set([0xff, 0xfb, 0x90, 0x00]);
      fs.writeFileSync(target, Buffer.concat(Array(40 + index * 10).fill(silentFrame)));
    } else {
      const image = pngOf(fixture.width, fixture.height, 40 + index * 30);
      fs.writeFileSync(target, fixture.kind === 'jpg' ? image.toJPEG(92) : image.toPNG());
    }
    const when = new Date(now - (120 - fixture.modifiedMinutes) * 60000);
    fs.utimesSync(target, when, when);
    // Windows timestamps advance in ~15.6 ms ticks; space the creations out so
    // each fixture gets its own birth time.
    const until = Date.now() + 40;
    while (Date.now() < until) { /* spin */ }
  });
}

if (!fs.existsSync(path.join(dataDir, 'settings.json'))) {
  writeFixtures();
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
    app: {
      language: 'en', sidebarOpen: true, restoreSession: false, closeChoiceMade: true,
      closeToTray: false, checkUpdatesOnStartup: false, toggleHotkey: 'disabled',
      contextMenuEnabled: false, animateGifs: false, autoBackup: { enabled: false }
    },
    window: { width: 1100, height: 820, maximized: false }
  }));
}

require('../main');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(callback, label) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    if (await callback()) return;
    await delay(50);
  }
  throw Error('Timed out: ' + label);
}

app.whenReady().then(async () => {
  let win;
  await waitFor(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
  const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
  await waitFor(() => evaluate('return !!(window.CVWorkspace && window.CVWorkspace.ready);'), 'workspace');

  const errors = [];
  win.webContents.on('console-message', event => {
    if (event.level === 'error') errors.push(event.message);
  });

  const names = () => evaluate('return state.images.map(im => im.file.name);');
  const current = () => evaluate('return (state.images[state.current] || {}).file?.name || "";');
  const waitOrder = (expected, label) => waitFor(async () => {
    const actual = await names();
    return actual.length === expected.length && actual.every((name, index) => name === expected[index]);
  }, label);

  // Real on-disk facts drive the expected order, so the smoke verifies the UI
  // against the files it wrote instead of duplicating the comparator.
  const stats = Object.fromEntries(fixtures.map(fixture => {
    const stat = fs.statSync(path.join(dataDir, fixture.name));
    return [fixture.name, { name: fixture.name, size: stat.size, mtimeMs: stat.mtimeMs, birthtimeMs: stat.birthtimeMs }];
  }));
  const orderFor = (key, dir) => {
    const sorted = [...fixtures.map(fixture => stats[fixture.name])];
    sorted.sort((a, b) => {
      const byName = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      let primary = 0;
      if (key === 'modified') primary = a.mtimeMs - b.mtimeMs;
      else if (key === 'created') primary = a.birthtimeMs - b.birthtimeMs;
      else if (key === 'size') primary = a.size - b.size;
      else if (key === 'type') {
        const ext = item => item.name.split('.').pop().toLowerCase();
        primary = ext(a).localeCompare(ext(b), undefined, { numeric: true, sensitivity: 'base' });
      }
      const result = key === 'name' ? byName : (primary !== 0 ? primary : byName);
      return dir === 'desc' ? -result : result;
    });
    return sorted.map(item => item.name);
  };
  // Birth times depend on the filesystem clock, so they may tie on a fast
  // runner; orderFor mirrors the comparator's name fallback and the UI must
  // produce that same deterministic order either way.
  const birthTimes = fixtures.map(fixture => stats[fixture.name].birthtimeMs);
  console.log('fixture birth times: ' + JSON.stringify(birthTimes));
  assert.equal(new Set(fixtures.map(fixture => stats[fixture.name].mtimeMs)).size, fixtures.length, 'fixture modified times must differ');
  assert.equal(new Set(fixtures.map(fixture => stats[fixture.name].size)).size, fixtures.length, 'fixture sizes must differ');

  const alpha = path.join(dataDir, 'alpha.jpg');
  await evaluate(`await openImagePath(${JSON.stringify(alpha)});`);
  await waitFor(() => evaluate('return state.images.length === 4 && !state.transitioning;'), 'folder scanned');
  await evaluate('setSidebarOpen(true);');
  await waitFor(() => evaluate('return document.getElementById("sidebar").getBoundingClientRect().width > 100;'), 'sidebar visible');
  await delay(250);

  // ── Default: name ascending, sidebar control visible and enhanced ──
  await waitOrder(orderFor('name', 'asc'), 'default name order');
  const initial = await evaluate(`
    const select = document.getElementById('sidebar-sort-key');
    const trigger = document.querySelector('#sidebar-sort-row .cfg-select-trigger');
    const button = document.getElementById('btn-sort-dir');
    const row = document.getElementById('sidebar-sort-row');
    return {
      value: select.value,
      triggerText: trigger ? trigger.querySelector('.cfg-select-value').textContent : null,
      dir: button.dataset.dir,
      pressed: button.getAttribute('aria-pressed'),
      tooltip: button.getAttribute('data-tooltip'),
      rowDisplay: getComputedStyle(row).display,
      rowWidth: row.getBoundingClientRect().width,
      triggerWidth: trigger ? trigger.getBoundingClientRect().width : 0,
      buttonWidth: button.getBoundingClientRect().width
    };
  `);
  console.log('initial sort control: ' + JSON.stringify(initial));
  assert.equal(initial.value, 'name');
  assert.equal(initial.triggerText, 'Name');
  assert.equal(initial.dir, 'asc');
  assert.equal(initial.pressed, 'false');
  assert.match(initial.tooltip, /Ascending/);
  assert.notEqual(initial.rowDisplay, 'none');
  assert.ok(initial.rowWidth > 80 && initial.triggerWidth > 40 && initial.buttonWidth >= 24, 'sort row fits the sidebar');
  assert.equal(await current(), 'alpha.jpg');

  // ── Switch the key from the sidebar dropdown (real popup path) ──
  await evaluate(`document.querySelector('#sidebar-sort-row .cfg-select-trigger').click();`);
  await waitFor(() => evaluate('return !!document.getElementById("cfg-select-listbox");'), 'sort menu open');
  const menuOptions = await evaluate('return [...document.querySelectorAll("#cfg-select-listbox .cfg-select-option")].map(o => o.textContent);');
  assert.deepEqual(menuOptions, ['Name', 'Modified', 'Created', 'Size', 'Type']);
  const sidebarRect = await evaluate(`
    const r = document.getElementById('sidebar').getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
  `);
  await delay(200);
  const shotsDir = path.join(dataDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.writeFileSync(path.join(shotsDir, 'sort-menu.png'), (await win.webContents.capturePage()).toPNG());
  await evaluate(`
    const option = [...document.querySelectorAll('#cfg-select-listbox .cfg-select-option')].find(o => o.textContent === 'Modified');
    option.click();
  `);
  await waitOrder(orderFor('modified', 'asc'), 'modified order');
  assert.equal(await current(), 'alpha.jpg', 'the open file stays selected after reordering');
  assert.equal(await evaluate('return state.currentIdx;'), orderFor('modified', 'asc').indexOf('alpha.jpg'));
  assert.equal(await evaluate('return document.getElementById("img-counter").textContent;'),
    `${orderFor('modified', 'asc').indexOf('alpha.jpg') + 1} / 4`);
  assert.equal(await evaluate('return state.settings.app.folderSortBy;'), 'modified');
  await waitFor(() => evaluate('return !document.getElementById("cfg-select-listbox");'), 'sort menu closed');

  // The sidebar cards follow the new order, not the old indices.
  const cardNames = await evaluate(`
    return [...document.querySelectorAll('#sidebar-inner .thumb-item')]
      .map(item => item.querySelector('.thumb-name-text')?.textContent || item.dataset.path || '');
  `);
  console.log('sidebar cards after modified sort: ' + JSON.stringify(cardNames));
  const modifiedAsc = orderFor('modified', 'asc');
  const stem = name => name.replace(/\.[^.]+$/, '');
  const rendered = cardNames.filter(name => modifiedAsc.map(stem).includes(name));
  assert.ok(rendered.length >= 2, 'sidebar rendered folder cards: ' + JSON.stringify(cardNames));
  assert.deepEqual(rendered, modifiedAsc.map(stem).filter(name => rendered.includes(name)), 'sidebar cards follow the sort order');

  // ── Navigation follows the new order ──
  const nextName = modifiedAsc[modifiedAsc.indexOf('alpha.jpg') + 1];
  await evaluate('next();');
  await waitFor(async () => (await current()) === nextName && evaluate('return !state.transitioning;'), 'next follows sort order');
  await evaluate('prev();');
  await waitFor(async () => (await current()) === 'alpha.jpg' && evaluate('return !state.transitioning;'), 'prev follows sort order');

  // ── Direction toggle reverses the order and keeps the current file ──
  await evaluate('document.getElementById("btn-sort-dir").click();');
  await waitOrder(orderFor('modified', 'desc'), 'modified desc order');
  assert.equal(await current(), 'alpha.jpg');
  const toggled = await evaluate(`
    const button = document.getElementById('btn-sort-dir');
    return { dir: button.dataset.dir, pressed: button.getAttribute('aria-pressed'), tooltip: button.getAttribute('data-tooltip') };
  `);
  assert.equal(toggled.dir, 'desc');
  assert.equal(toggled.pressed, 'true');
  assert.match(toggled.tooltip, /Descending/);
  assert.equal(await evaluate('return state.settings.app.folderSortDir;'), 'desc');

  // ── Configuration rows persist through the autosave path ──
  // openConfig() populates every control, exactly like opening the dialog;
  // the autosave collects the whole form, so the language select must be set.
  await evaluate(`
    openConfig();
    setActiveConfigTab('interface');
    const row = document.getElementById('cfg-folder-sort').closest('.config-row');
    row.scrollIntoView({ block: 'center' });
  `);
  await delay(250);
  fs.writeFileSync(path.join(shotsDir, 'config-sort.png'), (await win.webContents.capturePage()).toPNG());
  await evaluate(`
    const select = document.getElementById('cfg-folder-sort');
    select.value = 'size';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  `);
  await waitOrder(orderFor('size', 'desc'), 'size desc order via config');
  await waitFor(() => evaluate('return state.settings.app.folderSortBy === "size";'), 'config select persisted');
  assert.equal(await evaluate('return document.getElementById("sidebar-sort-key").value;'), 'size');
  assert.equal(await evaluate('return document.getElementById("cfg-folder-sort-desc").checked;'), true);

  await evaluate(`
    const toggle = document.getElementById('cfg-folder-sort-desc');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  `);
  await waitOrder(orderFor('size', 'asc'), 'size asc order via config switch');
  assert.equal(await evaluate('return state.settings.app.folderSortDir;'), 'asc');
  assert.equal(await evaluate('return document.getElementById("btn-sort-dir").dataset.dir;'), 'asc');
  await evaluate("closeModal('modal-config');");

  // ── Created and type orders, driven from the sidebar select ──
  for (const [key, dir] of [['created', 'asc'], ['type', 'asc']]) {
    await evaluate(`
      const select = document.getElementById('sidebar-sort-key');
      select.value = ${JSON.stringify(key)};
      select.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await waitOrder(orderFor(key, dir), `${key} order`);
  }

  // ── Persisted settings reach disk ──
  await waitFor(() => {
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).app;
      return saved.folderSortBy === 'type' && saved.folderSortDir === 'asc';
    } catch (_) { return false; }
  }, 'settings persisted to disk');

  // ── A second tab scans in the stored order too, and the first keeps it ──
  await evaluate(`await openImagePath(${JSON.stringify(path.join(dataDir, 'charlie.png'))});`);
  await waitFor(() => evaluate('return window.CVWorkspace.model.tabs.length === 2;'), 'second tab');
  await waitOrder(orderFor('type', 'asc'), 'second tab uses stored order');
  await evaluate(`await window.CVWorkspace.activate('tab-1');`);
  await waitOrder(orderFor('type', 'asc'), 'first tab keeps stored order');

  await evaluate(`setSidebarOpen(true);`);
  await waitFor(() => evaluate('return document.getElementById("sidebar").getBoundingClientRect().width > 100;'), 'sidebar visible again');
  await delay(300);
  fs.writeFileSync(path.join(shotsDir, 'sidebar-sort.png'), (await win.webContents.capturePage(sidebarRect)).toPNG());
  console.log('Screenshot: ' + path.join(shotsDir, 'sort-menu.png'));
  console.log('Screenshot: ' + path.join(shotsDir, 'config-sort.png'));
  console.log('Screenshot: ' + path.join(shotsDir, 'sidebar-sort.png'));

  assert.deepEqual(errors, [], 'no renderer errors');
  console.log('PASS folder sort order: sidebar control, direction toggle, config rows, persistence, navigation');
  app.quit();
}).catch(error => {
  console.error(error && error.stack || error);
  app.exit(1);
});
