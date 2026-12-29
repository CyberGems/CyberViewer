'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FolderSort = require('../js/folder-sort');
const { pickSettings } = require('../lib/settings-backup');

const names = list => list.map(item => item.name);

const FILES = [
  { name: 'beta.jpg', path: 'C:/p/beta.jpg', size: 300, mtimeMs: 1000, birthtimeMs: 500 },
  { name: 'alpha.png', path: 'C:/p/alpha.png', size: 100, mtimeMs: 3000, birthtimeMs: 900 },
  { name: 'gamma.mp4', path: 'C:/p/gamma.mp4', size: 200, mtimeMs: 2000, birthtimeMs: 700 },
  { name: 'Alpha.jpg', path: 'C:/p/Alpha.jpg', size: 400, mtimeMs: 2000, birthtimeMs: 500 }
];

describe('folder sort order', () => {
  it('normalizes unknown keys and directions to the defaults', () => {
    assert.equal(FolderSort.normalizeKey('size'), 'size');
    assert.equal(FolderSort.normalizeKey('bogus'), 'name');
    assert.equal(FolderSort.normalizeKey(undefined), 'name');
    assert.equal(FolderSort.normalizeDir('desc'), 'desc');
    assert.equal(FolderSort.normalizeDir('sideways'), 'asc');
  });

  it('orders by name with natural, case-insensitive comparison', () => {
    const result = FolderSort.sortItems(FILES, 'name', 'asc');
    assert.deepEqual(names(result), ['Alpha.jpg', 'alpha.png', 'beta.jpg', 'gamma.mp4']);
    assert.deepEqual(names(FolderSort.sortItems(FILES, 'name', 'desc')),
      ['gamma.mp4', 'beta.jpg', 'alpha.png', 'Alpha.jpg']);
  });

  it('orders by modified time with the name as tie-breaker', () => {
    assert.deepEqual(names(FolderSort.sortItems(FILES, 'modified', 'asc')),
      ['beta.jpg', 'Alpha.jpg', 'gamma.mp4', 'alpha.png']);
    assert.deepEqual(names(FolderSort.sortItems(FILES, 'modified', 'desc')),
      ['alpha.png', 'Alpha.jpg', 'gamma.mp4', 'beta.jpg']);
  });

  it('keeps name ties ascending in both directions for non-name keys', () => {
    const tied = [
      { name: 'beta.jpg', path: 'C:/p/beta.jpg', size: 10, mtimeMs: 500, birthtimeMs: 500 },
      { name: 'alpha.jpg', path: 'C:/p/alpha.jpg', size: 10, mtimeMs: 500, birthtimeMs: 500 },
      { name: 'gamma.jpg', path: 'C:/p/gamma.jpg', size: 10, mtimeMs: 500, birthtimeMs: 500 }
    ];
    for (const key of ['modified', 'created', 'size', 'type']) {
      assert.deepEqual(names(FolderSort.sortItems(tied, key, 'desc')),
        ['alpha.jpg', 'beta.jpg', 'gamma.jpg'], `descending ${key} ties`);
    }
    assert.deepEqual(names(FolderSort.sortItems(tied.slice().reverse(), 'size', 'desc')),
      ['alpha.jpg', 'beta.jpg', 'gamma.jpg']);
  });

  it('reverses names for an explicit descending name sort', () => {
    assert.deepEqual(names(FolderSort.sortItems(FILES, 'name', 'desc')),
      ['gamma.mp4', 'beta.jpg', 'alpha.png', 'Alpha.jpg']);
  });

  it('orders by creation time and by size', () => {
    assert.deepEqual(names(FolderSort.sortItems(FILES, 'created', 'asc')),
      ['Alpha.jpg', 'beta.jpg', 'gamma.mp4', 'alpha.png']);
    assert.deepEqual(names(FolderSort.sortItems(FILES, 'size', 'asc')),
      ['alpha.png', 'gamma.mp4', 'beta.jpg', 'Alpha.jpg']);
    assert.deepEqual(names(FolderSort.sortItems(FILES, 'size', 'desc')),
      ['Alpha.jpg', 'beta.jpg', 'gamma.mp4', 'alpha.png']);
  });

  it('groups by file extension and breaks ties by name', () => {
    const result = FolderSort.sortItems(FILES, 'type', 'asc');
    assert.deepEqual(names(result), ['Alpha.jpg', 'beta.jpg', 'gamma.mp4', 'alpha.png']);
    assert.deepEqual(names(FolderSort.sortItems(FILES, 'type', 'desc')),
      ['alpha.png', 'gamma.mp4', 'Alpha.jpg', 'beta.jpg']);
  });

  it('keeps missing timestamps at zero instead of producing NaN order', () => {
    const legacy = [
      { name: 'b.jpg', path: 'C:/p/b.jpg', size: 1 },
      { name: 'a.jpg', path: 'C:/p/a.jpg', size: 1, mtimeMs: 10, birthtimeMs: 10 }
    ];
    assert.deepEqual(names(FolderSort.sortItems(legacy, 'modified', 'asc')), ['b.jpg', 'a.jpg']);
    assert.deepEqual(names(FolderSort.sortItems(legacy, 'created', 'desc')), ['a.jpg', 'b.jpg']);
  });

  it('supports a custom entry accessor without mutating the input', () => {
    const images = FILES.map(file => ({ file, label: file.name.toUpperCase() }));
    const before = images.slice();
    const result = FolderSort.sortItems(images, 'size', 'desc', { toEntry: image => image.file });
    assert.deepEqual(result.map(image => image.label), ['ALPHA.JPG', 'BETA.JPG', 'GAMMA.MP4', 'ALPHA.PNG']);
    assert.deepEqual(images, before, 'sortItems must not reorder the caller array');
    assert.deepEqual(FolderSort.sortItems(null, 'name', 'asc'), []);
    assert.deepEqual(FolderSort.sortItems([{ name: 'only.jpg' }], 'size', 'desc').length, 1);
  });

  it('keeps the incoming order for equal entries', () => {
    const equal = [
      { name: 'same.jpg', path: 'C:/a/same.jpg', size: 5, mtimeMs: 1 },
      { name: 'same.jpg', path: 'C:/b/same.jpg', size: 5, mtimeMs: 1 }
    ];
    const result = FolderSort.sortItems(equal, 'size', 'desc');
    assert.equal(result[0], equal[0]);
    assert.equal(result[1], equal[1]);
  });

  it('keeps folder sort keys when importing a settings backup', () => {
    const picked = pickSettings({ folderSortBy: 'created', folderSortDir: 'desc' });
    assert.equal(picked.folderSortBy, 'created');
    assert.equal(picked.folderSortDir, 'desc');
    const rejected = pickSettings({ folderSortBy: 'executable', folderSortDir: 'down' });
    assert.equal('folderSortBy' in rejected, false);
    assert.equal('folderSortDir' in rejected, false);
  });

  it('ships the sort module before the renderer and wires both controls', () => {
    const root = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
    const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
    assert.ok(html.indexOf('js/folder-sort.js') > 0);
    assert.ok(html.indexOf('js/folder-sort.js') < html.indexOf('js/app.js'));
    assert.match(html, /id="sidebar-sort-key"[\s\S]*?id="btn-sort-dir"/);
    assert.match(html, /id="cfg-folder-sort"[\s\S]*?id="cfg-folder-sort-desc"/);
    assert.match(app, /const ordered = sortFolderEntries\(files\);/);
    assert.match(app, /\$\('sidebar-sort-key'\)\?\.addEventListener\('change'/);
    assert.match(app, /\$\('btn-sort-dir'\)\?\.addEventListener\('click'/);
  });
});
