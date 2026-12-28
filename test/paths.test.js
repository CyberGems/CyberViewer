'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const os = require('os');
const fs = require('fs');
const {
  cleanFsPath,
  toMediaUrl,
  mimeForPath,
  canvasMimeForPath,
  createPathAllowlist,
  isImagePath
} = require('../lib/paths');
const { clearThumbCache, evictThumbCache, thumbCacheStats } = require('../lib/thumb-cache');

describe('cleanFsPath', () => {
  // cleanFsPath normalizes Windows paths: its file:// and cvlocal:// branches
  // only strip the leading slash of /C:/... on win32 and then hand the string to
  // the host path.resolve, so these two contracts are meaningful on Windows only.
  const win32Only = { skip: process.platform === 'win32' ? false : 'requires win32 path semantics' };

  it('strips file:// and resolves', win32Only, () => {
    const sample = path.resolve('C:\\Images\\photo.png');
    const url = 'file:///' + sample.replace(/\\/g, '/');
    const cleaned = cleanFsPath(url);
    assert.equal(cleaned.toLowerCase(), sample.toLowerCase());
  });

  it('reads cvlocal ?p= query (Windows-safe)', () => {
    const sample = path.resolve('C:\\Images\\a.jpg');
    const url = toMediaUrl(sample, 123);
    const cleaned = cleanFsPath(url);
    assert.equal(cleaned.toLowerCase(), sample.toLowerCase());
  });

  it('recovers legacy drive-as-host form', win32Only, () => {
    const cleaned = cleanFsPath('cvlocal://c/Users/test/pic.png');
    assert.match(cleaned.toLowerCase(), /c:\\users\\test\\pic\.png$/);
  });
});

describe('toMediaUrl', () => {
  it('uses query param, not path host', () => {
    const sample = path.resolve('C:\\x\\y.png');
    const url = toMediaUrl(sample);
    assert.match(url, /^cvlocal:\/\/media\/\?p=/);
    assert.ok(url.includes(encodeURIComponent(sample)) || url.includes(encodeURIComponent(sample.replace(/\\/g, '\\'))));
    assert.ok(!/^cvlocal:\/\/\/[A-Za-z]:/.test(url));
  });
});

describe('canvasMimeForPath', () => {
  it('uses jpeg for jpg', () => {
    assert.equal(canvasMimeForPath('a.JPG').mime, 'image/jpeg');
  });
  it('uses png for png/webp/gif', () => {
    assert.equal(canvasMimeForPath('a.png').mime, 'image/png');
    assert.equal(canvasMimeForPath('a.webp').mime, 'image/png');
    assert.equal(canvasMimeForPath('a.gif').mime, 'image/png');
  });
});

describe('mimeForPath', () => {
  it('serves ICO files with an image MIME type', () => {
    assert.equal(mimeForPath('assets/icon.ico'), 'image/x-icon');
  });
  it('serves AVIF files with the AVIF image MIME type', () => {
    assert.equal(mimeForPath('images/sample.avif'), 'image/avif');
  });
});

describe('isImagePath', () => {
  it('accepts common extensions', () => {
    assert.equal(isImagePath('x.tiff'), true);
    assert.equal(isImagePath('x.ico'), true);
    assert.equal(isImagePath('x.avif'), true);
    assert.equal(isImagePath('x.txt'), false);
  });
});

describe('path allowlist', () => {
  it('allows registered roots and rejects others', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-allow-'));
    const nested = path.join(tmp, 'nested');
    fs.mkdirSync(nested);
    const img = path.join(nested, 'pic.png');
    fs.writeFileSync(img, 'x');

    const allow = createPathAllowlist([tmp]);
    assert.equal(allow.isAllowed(img), true);
    assert.equal(allow.isAllowed(path.join(os.tmpdir(), 'other-cv', 'nope.png')), false);

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('allowFile grants only the exact path, not its siblings or folder', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-allow-file-'));
    const img = path.join(tmp, 'pic.png');
    const sibling = path.join(tmp, 'sibling.png');
    fs.writeFileSync(img, 'x');
    fs.writeFileSync(sibling, 'x');

    const allow = createPathAllowlist([]);
    assert.equal(allow.allowFile(img), true);
    assert.equal(allow.isFileAllowed(img), true);
    assert.equal(allow.isAllowed(img), true);
    assert.equal(allow.isFileAllowed(sibling), false);
    assert.equal(allow.isAllowed(sibling), false);
    assert.equal(allow.isAllowed(tmp), false);
    assert.equal(allow.isAllowed(path.join(tmp, 'other.png')), false);

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe('evictThumbCache', () => {
  it('removes oldest files when over maxFiles', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-thumbs-'));
    for (let i = 0; i < 5; i++) {
      const f = path.join(tmp, `t${i}.jpg`);
      fs.writeFileSync(f, Buffer.alloc(100));
      const past = new Date(Date.now() - (5 - i) * 1000);
      fs.utimesSync(f, past, past);
    }
    const result = evictThumbCache(tmp, { maxFiles: 2, maxBytes: 1024 * 1024 });
    assert.equal(result.removed, 3);
    assert.equal(fs.readdirSync(tmp).filter((n) => n.endsWith('.jpg')).length, 2);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe('clearThumbCache', () => {
  it('removes only generated jpg thumbnails and reports freed bytes', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-clear-thumbs-'));
    fs.writeFileSync(path.join(tmp, 'one.jpg'), Buffer.alloc(12));
    fs.writeFileSync(path.join(tmp, 'two.jpg'), Buffer.alloc(8));
    fs.writeFileSync(path.join(tmp, 'keep.txt'), 'keep');

    const result = clearThumbCache(tmp);
    assert.deepEqual(result, { removed: 2, freedBytes: 20 });
    assert.deepEqual(fs.readdirSync(tmp), ['keep.txt']);

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe('thumbCacheStats', () => {
  it('counts only generated thumbnail files and reflects clearing', async t => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-thumb-size-'));
    t.after(() => {
      assert.equal(path.dirname(path.resolve(tmp)), path.resolve(os.tmpdir()));
      assert.ok(path.basename(tmp).startsWith('cv-thumb-size-'));
      fs.rmSync(tmp, { recursive: true, force: true });
    });
    fs.writeFileSync(path.join(tmp, 'one.jpg'), Buffer.alloc(12));
    fs.writeFileSync(path.join(tmp, 'two.jpg'), Buffer.alloc(8));
    fs.writeFileSync(path.join(tmp, 'keep.txt'), 'keep');
    fs.mkdirSync(path.join(tmp, 'folder.jpg'));
    assert.deepEqual(await thumbCacheStats(tmp), { bytes: 20 });
    clearThumbCache(tmp);
    assert.deepEqual(await thumbCacheStats(tmp), { bytes: 0 });
    assert.equal(fs.readFileSync(path.join(tmp, 'keep.txt'), 'utf8'), 'keep');
  });

  it('reports an absent cache as empty and surfaces other filesystem failures', async t => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-thumb-size-'));
    t.after(() => {
      assert.equal(path.dirname(path.resolve(tmp)), path.resolve(os.tmpdir()));
      assert.ok(path.basename(tmp).startsWith('cv-thumb-size-'));
      fs.rmSync(tmp, { recursive: true, force: true });
    });
    assert.deepEqual(await thumbCacheStats(path.join(tmp, 'missing')), { bytes: 0 });
    const file = path.join(tmp, 'file.txt'); fs.writeFileSync(file, 'not a directory');
    await assert.rejects(thumbCacheStats(file));
  });
});
