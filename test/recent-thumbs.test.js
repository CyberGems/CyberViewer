'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  recentThumbEntryKey,
  recentThumbFileName,
  recentThumbPath,
  youtubeThumbnailUrl,
  pruneRecentThumbs
} = require('../lib/recent-thumbs');

describe('recent thumbnail cache', () => {
  it('identifies entries with case-insensitive paths and case-sensitive YouTube links', () => {
    assert.equal(recentThumbEntryKey('C:\\Images\\Photo.PNG'), 'c:\\images\\photo.png');
    assert.equal(recentThumbEntryKey('  C:\\Images\\Photo.PNG  '), 'c:\\images\\photo.png');
    assert.equal(
      recentThumbEntryKey('https://www.youtube.com/watch?v=AbCdEfGhIjK'),
      'https://www.youtube.com/watch?v=AbCdEfGhIjK'
    );
    assert.notEqual(
      recentThumbEntryKey('https://www.youtube.com/watch?v=AbCdEfGhIjK'),
      recentThumbEntryKey('https://www.youtube.com/watch?v=abcdefghijk')
    );
    assert.equal(recentThumbEntryKey(''), '');
    assert.equal(recentThumbEntryKey(null), '');
  });

  it('maps each entry to a deterministic safe cache filename', () => {
    const first = recentThumbFileName('C:\\Images\\Photo.PNG');
    const second = recentThumbFileName('c:\\images\\photo.png');
    assert.equal(first, second);
    assert.match(first, /^[a-f0-9]{32}\.jpg$/);
    assert.notEqual(first, recentThumbFileName('C:\\Images\\Other.PNG'));
    assert.equal(recentThumbPath('C:\\cache', 'C:\\Images\\Photo.PNG'), path.join('C:\\cache', first));
    assert.equal(recentThumbPath('C:\\cache', ''), '');
  });

  it('uses validated metadata thumbnails and falls back to the video frame', () => {
    const source = { videoId: 'M7lc1UVf-VE' };
    assert.equal(
      youtubeThumbnailUrl(source, { thumbnailUrl: 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg' }),
      'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg'
    );
    assert.equal(
      youtubeThumbnailUrl(source, null),
      'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg'
    );
    assert.equal(youtubeThumbnailUrl({ playlistId: 'PL1234567890' }, null), '');
    assert.equal(youtubeThumbnailUrl({}, null), '');
  });

  it('keeps only active thumbnails and removes stale files and interrupted writes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-recent-thumbs-'));
    try {
      const activeEntry = 'C:\\Images\\Keep.png';
      const removedEntry = 'C:\\Images\\Old.png';
      const activeFile = recentThumbFileName(activeEntry);
      const removedFile = recentThumbFileName(removedEntry);
      const tempFile = recentThumbFileName('C:\\Images\\Partial.png') + '.tmp';
      const unrelated = 'notes.txt';
      fs.writeFileSync(path.join(dir, activeFile), Buffer.alloc(10));
      fs.writeFileSync(path.join(dir, removedFile), Buffer.alloc(7));
      fs.writeFileSync(path.join(dir, tempFile), Buffer.alloc(3));
      fs.writeFileSync(path.join(dir, unrelated), 'keep');
      const result = pruneRecentThumbs(dir, [activeEntry, '']);
      assert.deepEqual(result, { removed: 2, freedBytes: 10 });
      assert.deepEqual(fs.readdirSync(dir).sort(), [activeFile, unrelated].sort());
      assert.deepEqual(pruneRecentThumbs(path.join(dir, 'missing'), [activeEntry]), { removed: 0, freedBytes: 0 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('can clear every cached recent thumbnail', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-recent-thumbs-clear-'));
    try {
      fs.writeFileSync(path.join(dir, recentThumbFileName('a.png')), Buffer.alloc(4));
      fs.writeFileSync(path.join(dir, recentThumbFileName('b.png')), Buffer.alloc(6));
      assert.deepEqual(pruneRecentThumbs(dir, []), { removed: 2, freedBytes: 10 });
      assert.deepEqual(fs.readdirSync(dir), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
