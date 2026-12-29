'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fingerprint, create } = require('../js/image-files');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function image() {
  return { file: { path: 'C:\\Images\\sample.png' }, url: 'cvlocal://old', loaded: true, w: 120, h: 80 };
}

function setup(options = {}) {
  let info = { size: 100, modified: 10, created: 1 };
  let calls = 0;
  const invalidated = [];
  const sync = create({
    getInfo: async () => { calls++; return info; },
    invalidate: value => { invalidated.push(value); return [value]; },
    ...options
  });
  return {
    sync,
    invalidated,
    get calls() { return calls; },
    setInfo(value) { info = value; }
  };
}

describe('image file metadata sync', () => {
  it('fingerprints only size and timestamps without reading image content', () => {
    assert.equal(fingerprint({ size: 8, modified: 2, created: 1 }), '8:2:1');
    assert.equal(fingerprint({ size: 8, modified: 2.5, created: 1 }), '8:2.5:1');
    assert.equal(fingerprint(null), null);
  });

  it('establishes a baseline and leaves unchanged files alone', async () => {
    const harness = setup();
    const value = image();
    assert.deepEqual(await harness.sync.check(value), { changed: false, initialized: true, missing: false });
    assert.equal(value.diskFingerprint, '100:10:1');
    assert.deepEqual(await harness.sync.check(value), { changed: false, reverted: false });
    assert.equal(harness.calls, 2);
    assert.equal(harness.invalidated.length, 0);
  });

  it('invalidates a clean image when its metadata changes', async () => {
    const harness = setup();
    const value = image();
    await harness.sync.check(value);
    harness.setInfo({ size: 140, modified: 11, created: 1 });
    const result = await harness.sync.check(value);
    assert.equal(result.changed, true);
    assert.equal(result.missing, false);
    assert.deepEqual(result.images, [value]);
    assert.equal(value.diskFingerprint, '140:11:1');
    assert.equal(value.diskChanged, false);
    assert.deepEqual(harness.invalidated, [value]);
  });

  it('keeps pending edits and reports an external conflict instead of reloading', async () => {
    const harness = setup({ isEdited: () => true });
    const value = image();
    await harness.sync.check(value);
    harness.setInfo({ size: 150, modified: 12, created: 1 });
    assert.deepEqual(await harness.sync.check(value), {
      changed: false, conflict: true, missing: false, fingerprint: '150:12:1'
    });
    assert.equal(value.diskFingerprint, '100:10:1');
    assert.equal(value.diskChanged, true);
    assert.equal(harness.invalidated.length, 0);
    harness.setInfo({ size: 100, modified: 10, created: 1 });
    assert.deepEqual(await harness.sync.check(value), { changed: false, reverted: true });
    assert.equal(value.diskChanged, false);
  });

  it('reloads the external version after a pending conflict is discarded', async () => {
    let edited = true;
    const harness = setup({ isEdited: () => edited });
    const value = image();
    await harness.sync.check(value);
    harness.setInfo({ size: 150, modified: 12, created: 1 });
    assert.equal((await harness.sync.check(value)).conflict, true);
    edited = false;
    const result = await harness.sync.check(value);
    assert.equal(result.changed, true);
    assert.deepEqual(result.images, [value]);
    assert.equal(value.diskFingerprint, '150:12:1');
    assert.equal(value.diskChanged, false);
  });

  it('coalesces simultaneous checks into one metadata request', async () => {
    let resolveInfo;
    let calls = 0;
    const sync = create({ getInfo: () => {
      calls++;
      return new Promise(resolve => { resolveInfo = resolve; });
    } });
    const value = image();
    const first = sync.check(value);
    const second = sync.check(value);
    assert.equal(calls, 1);
    resolveInfo({ size: 100, modified: 10, created: 1 });
    const results = await Promise.all([first, second]);
    assert.equal(results[0].initialized, true);
    assert.equal(results[1].changed, false);
    assert.equal(calls, 1);
  });

  it('reads fresh metadata after establishing a saved baseline', async () => {
    const harness = setup();
    const value = image();
    assert.equal(await harness.sync.markBaseline(value), true);
    harness.setInfo({ size: 140, modified: 11, created: 1 });
    assert.equal((await harness.sync.check(value)).changed, true);
    assert.equal(harness.calls, 2);
    assert.deepEqual(harness.invalidated, [value]);
  });

  it('does not let an older baseline request overwrite a newer saved state', async () => {
    const requests = [];
    const sync = create({ getInfo: () => new Promise(resolve => requests.push(resolve)) });
    const value = image();
    const olderCheck = sync.check(value);
    const saved = sync.markBaseline(value);
    assert.equal(requests.length, 2);
    requests[1]({ size: 200, modified: 20, created: 1 });
    assert.equal(await saved, true);
    requests[0]({ size: 100, modified: 10, created: 1 });
    assert.equal(await olderCheck, null);
    assert.equal(value.diskFingerprint, '200:20:1');
  });

  it('reports a missing file once and reloads if it returns', async () => {
    const harness = setup();
    const value = image();
    await harness.sync.check(value);
    harness.setInfo(null);
    assert.equal((await harness.sync.check(value)).changed, true);
    assert.equal((await harness.sync.check(value)).changed, false);
    assert.equal(value.diskMissing, true);
    harness.setInfo({ size: 100, modified: 10, created: 1 });
    assert.equal((await harness.sync.check(value)).changed, true);
    assert.equal(value.diskMissing, false);
    assert.equal(harness.invalidated.length, 2);
  });

  it('ignores untracked documents and retries failed metadata requests', async () => {
    let fail = true;
    const sync = create({
      isTracked: value => !!value.file.path,
      getInfo: async () => {
        if (fail) throw new Error('offline');
        return { size: 1, modified: 2, created: 3 };
      }
    });
    assert.equal(await sync.check({ file: {} }), null);
    const value = image();
    assert.equal(await sync.check(value), null);
    fail = false;
    assert.equal((await sync.check(value)).initialized, true);
  });
});

describe('image file sync wiring', () => {
  it('checks on focus, visibility, restore and tab activation without a file watcher', () => {
    const html = read('CyberViewer.html');
    const app = read('js/app.js');
    const workspace = read('js/workspace.js');
    const ui = JSON.parse(read('i18n/ui.json'));
    assert.ok(html.indexOf('js/image-files.js') < html.indexOf('js/workspace.js'));
    assert.match(app, /window\.addEventListener\('focus',[^\n]*refreshActiveImageFile/);
    assert.match(app, /visibilitychange[^\n]*refreshActiveImageFile/);
    assert.match(app, /onWindowRestore\(\(\) => \{ void refreshActiveImageFile\(\); \}\)/);
    assert.match(workspace, /await checkImageFileChanges\(tab\.image\)/);
    assert.match(app, /mediaUrl\(im\.file\.path, im\.diskRevision \|\| null\)/);
    assert.match(app, /await bindImageToDiskPath\(im, savedPath\);/);
    assert.match(app, /return imageFileSync\.markBaseline\(im\);/);
    const appCss = read('css/app.css');
    assert.match(app, /dataset\.toastType = isError \? 'error' : type;/);
    assert.match(appCss, /\.cyber-toast\[data-toast-type='warning'\] \{[\s\S]*?background: rgba\(var\(--cyber-danger-rgb\), 0\.12\);[\s\S]*?color: var\(--cyber-danger-ink\);/);
    assert.doesNotMatch(app, /fs\.watch|watchFile|setInterval\([^\n]*checkImageFileChanges/);
    for (const lang of ['en', 'es']) {
      assert.ok(ui[lang].toast_image_reloaded);
      assert.ok(ui[lang].toast_image_external_conflict);
    }
  });

  it('keeps pasted pixels bound to their blob until a save succeeds', () => {
    const app = read('js/app.js');
    const prompt = app.match(/async function promptSavePathForImage\(im\) \{[\s\S]*?\n\}/)?.[0];
    assert.ok(prompt);
    assert.doesNotMatch(prompt, /bindImageToDiskPath/);
    assert.match(prompt, /return result\.filePath;/);
  });
});
