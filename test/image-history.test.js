'use strict';

/* global Blob */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { create } = require('../js/image-history');

function snapshot(value = 1, overrides = {}) {
  return {
    blob: new Blob([Buffer.alloc(value)]),
    width: 10,
    height: 10,
    rotation: 0,
    path: '/image.png',
    diskFingerprint: '1:2:3',
    pending: false,
    ...overrides
  };
}

function move(history, tab, direction) {
  const preview = direction === 'undo' ? history.previewUndo(tab) : history.previewRedo(tab);
  assert.ok(preview);
  assert.equal(history.commit(preview), true);
  return preview.state;
}

describe('image snapshot history', () => {
  it('loads before the app integration', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'CyberViewer.html'), 'utf8');
    assert.ok(html.indexOf('js/image-history.js') < html.indexOf('js/app.js'));
  });

  it('moves through per-tab states and branches after undo', () => {
    const history = create();
    const firstTab = {};
    const secondTab = {};
    history.baseline(firstTab, snapshot(1));
    history.append(firstTab, snapshot(2, { rotation: 90, pending: true }));
    history.append(firstTab, snapshot(3, { rotation: 180, pending: true }));
    assert.equal(move(history, firstTab, 'undo').rotation, 90);
    assert.equal(move(history, firstTab, 'redo').rotation, 180);
    assert.equal(move(history, firstTab, 'undo').rotation, 90);
    history.append(firstTab, snapshot(4, { rotation: 270, pending: true }));
    assert.equal(history.status(firstTab).canRedo, false);
    assert.equal(move(history, firstTab, 'undo').rotation, 90);
    assert.equal(history.status(secondTab).canUndo, false);
  });

  it('does not move the index until a decoded preview is committed', () => {
    const history = create();
    const tab = {};
    history.baseline(tab, snapshot(1));
    history.append(tab, snapshot(2, { rotation: 90, pending: true }));
    const preview = history.previewUndo(tab);
    assert.equal(preview.state.rotation, 0);
    assert.equal(history.current(tab).rotation, 90);
    assert.equal(history.commit(preview), true);
    assert.equal(history.current(tab).rotation, 0);
    const stale = history.previewRedo(tab);
    history.append(tab, snapshot(3, { rotation: 180, pending: true }));
    assert.equal(history.commit(stale), false);
  });

  it('counts a shared source blob once across rotations and tabs', () => {
    const history = create({ limits: { maxTotalBytes: 100 } });
    const first = {};
    const second = {};
    const third = {};
    const source = snapshot(80);
    history.baseline(first, source);
    history.append(first, { ...source, rotation: 90, pending: true });
    history.baseline(second, source);
    assert.equal(history.status(first).bytes, 80);
    assert.equal(history.status(second).bytes, 80);
    assert.equal(history.baseline(third, snapshot(20)).ok, true);
  });

  it('drops oldest states when the state limit is reached', () => {
    const history = create({ limits: { maxStates: 3 } });
    const tab = {};
    history.baseline(tab, snapshot(1, { rotation: 0 }));
    history.append(tab, snapshot(2, { rotation: 90 }));
    history.append(tab, snapshot(3, { rotation: 180 }));
    history.append(tab, snapshot(4, { rotation: 270 }));
    assert.equal(history.status(tab).states, 3);
    assert.equal(history.status(tab).truncated, 1);
    assert.equal(move(history, tab, 'undo').rotation, 180);
    assert.equal(move(history, tab, 'undo').rotation, 90);
    assert.equal(history.previewUndo(tab), null);
  });

  it('validates dimensions before capture and rejects oversized blobs', () => {
    const history = create({ limits: { maxPixels: 100, maxSnapshotBytes: 8 } });
    const tab = {};
    assert.equal(history.validateDimensions(11, 10), 'too-large');
    assert.deepEqual(history.baseline(tab, snapshot(1, { width: 11, height: 10 })), { ok: false, reason: 'too-large' });
    assert.deepEqual(history.baseline(tab, snapshot(9)), { ok: false, reason: 'too-large' });
    assert.equal(history.status(tab).unavailable, 'too-large');
    assert.equal(history.baseline(tab, snapshot(8)).ok, true);
    assert.equal(history.status(tab).unavailable, null);
  });

  it('invalidates an older sequence when a new snapshot cannot be stored', () => {
    const history = create({ limits: { maxSnapshotBytes: 8 } });
    const tab = {};
    history.baseline(tab, snapshot(8));
    history.append(tab, snapshot(8, { rotation: 90, pending: true }));
    assert.deepEqual(history.append(tab, snapshot(9, { rotation: 180, pending: true })), { ok: false, reason: 'too-large' });
    assert.equal(history.status(tab).states, 0);
    assert.equal(history.status(tab).unavailable, 'too-large');
  });

  it('enforces global state limits with least-recently-used eviction', () => {
    const history = create({ limits: { maxTotalStates: 4, maxTabs: 3 } });
    const first = {};
    const second = {};
    const third = {};
    history.baseline(first, snapshot(1));
    history.append(first, snapshot(1, { rotation: 90, pending: true }));
    history.baseline(second, snapshot(1));
    history.append(second, snapshot(1, { rotation: 90, pending: true }));
    history.current(first);
    history.baseline(third, snapshot(1));
    assert.equal(history.status(first).states, 2);
    assert.equal(history.status(second).states, 1);
    assert.equal(history.status(third).states, 1);
    assert.equal(history.current(second).rotation, 90);
    assert.equal(history.current(third).rotation, 0);
  });

  it('refuses new histories instead of evicting current states at the tab limit', () => {
    const evicted = [];
    const history = create({ limits: { maxTabs: 2 }, onEvict: tab => evicted.push(tab) });
    const first = {};
    const second = {};
    const third = {};
    history.baseline(first, snapshot(1));
    history.baseline(second, snapshot(1));
    history.current(first);
    assert.deepEqual(history.baseline(third, snapshot(1)), { ok: false, reason: 'memory' });
    assert.deepEqual(evicted, []);
    assert.equal(history.status(first).states, 1);
    assert.equal(history.status(second).states, 1);
    assert.equal(history.status(third).unavailable, 'memory');
    history.clear(second);
    assert.equal(history.baseline(third, snapshot(1)).ok, true);
  });

  it('drops all past states before refusing a snapshot over the global budget', () => {
    const history = create({ limits: { maxTabBytes: 30, maxTotalBytes: 40 } });
    const first = {};
    const second = {};
    const third = {};
    history.baseline(first, snapshot(20));
    history.append(first, snapshot(20));
    history.baseline(second, snapshot(20));
    assert.deepEqual(history.baseline(third, snapshot(20)), { ok: false, reason: 'memory' });
    assert.equal(history.status(first).states, 1);
    assert.equal(history.status(second).states, 1);
    assert.ok(history.status(first).bytes + history.status(second).bytes <= 40);
    const tight = create({ limits: { maxSnapshotBytes: 30, maxTotalBytes: 10 } });
    assert.deepEqual(tight.baseline({}, snapshot(20)), { ok: false, reason: 'memory' });
  });

  it('rejects larger replacements without evicting another current state', () => {
    const history = create({ limits: { maxTotalBytes: 10 } });
    const first = {};
    const second = {};
    history.baseline(first, snapshot(4));
    history.baseline(second, snapshot(4));
    assert.deepEqual(history.replaceCurrent(first, snapshot(8)), { ok: false, reason: 'memory' });
    assert.equal(history.status(first).states, 0);
    assert.equal(history.status(first).unavailable, 'memory');
    assert.equal(history.status(second).states, 1);

    const third = {};
    assert.equal(history.baseline(third, snapshot(4)).ok, true);
    assert.deepEqual(history.rebaseRotation(third, snapshot(8), 0), { ok: false, reason: 'memory' });
    assert.equal(history.status(third).states, 0);
    assert.equal(history.status(second).states, 1);
  });

  it('rebases rotation history onto a newly saved source', () => {
    const history = create();
    const tab = {};
    const original = snapshot(100);
    history.baseline(tab, original);
    history.append(tab, { ...original, rotation: 90, pending: true });
    const saved = snapshot(120, { width: 80, height: 10, path: '/saved.png', diskFingerprint: '4:5:6' });
    assert.equal(history.rebaseRotation(tab, saved, 90, { path: saved.path, diskFingerprint: saved.diskFingerprint }).ok, true);
    assert.equal(history.status(tab).bytes, 120);
    const previous = move(history, tab, 'undo');
    assert.equal(previous.rotation, 270);
    assert.equal(previous.pending, true);
    assert.equal(previous.width, 80);
    const current = move(history, tab, 'redo');
    assert.equal(current.rotation, 0);
    assert.equal(current.pending, false);
    assert.equal(current.diskFingerprint, '4:5:6');
  });

  it('discards a pending rotation back to the nearest saved state', () => {
    const history = create();
    const tab = {};
    history.baseline(tab, snapshot(10));
    history.append(tab, snapshot(20, { width: 20, height: 10, kind: 'pixels' }));
    history.append(tab, snapshot(20, { width: 20, height: 10, rotation: 90, pending: true }));
    const restored = history.discardPending(tab);
    assert.equal(restored.kind, 'pixels');
    assert.equal(restored.rotation, 0);
    assert.equal(restored.pending, false);
    assert.equal(history.status(tab).states, 2);
    assert.equal(history.status(tab).canUndo, true);
    assert.equal(history.status(tab).canRedo, false);
  });

  it('can discard an undone autosave forward to its saved state', () => {
    const history = create();
    const tab = {};
    const original = snapshot(10);
    history.baseline(tab, original);
    history.append(tab, { ...original, rotation: 90, pending: true });
    history.rebaseRotation(tab, snapshot(20), 90);
    move(history, tab, 'undo');
    assert.equal(history.current(tab).pending, true);
    const restored = history.discardPending(tab);
    assert.equal(restored.rotation, 0);
    assert.equal(restored.pending, false);
    assert.equal(history.status(tab).canUndo, true);
    assert.equal(history.status(tab).canRedo, false);
  });

  it('leaves externally conflicted histories for the caller to reload', () => {
    const history = create();
    const tab = {};
    history.baseline(tab, snapshot(10));
    history.append(tab, snapshot(10, { rotation: 90, pending: true }));
    history.markExternal(tab);
    assert.equal(history.discardPending(tab), null);
    assert.equal(history.status(tab).states, 2);
    assert.equal(history.current(tab).external, true);
  });

  it('replaces only the saved current state and marks external changes pending', () => {
    const history = create();
    const tab = {};
    history.baseline(tab, snapshot(10));
    history.append(tab, snapshot(20, { rotation: 90, pending: true }));
    history.replaceCurrent(tab, snapshot(30, { width: 30, height: 10, path: '/saved.png', diskFingerprint: '7:8:9' }));
    assert.equal(move(history, tab, 'undo').blob.size, 10);
    assert.equal(move(history, tab, 'redo').blob.size, 30);
    assert.equal(history.syncDisk(tab, { path: '/saved.png', diskFingerprint: 'changed' }), true);
    assert.equal(history.current(tab).pending, true);
    history.markSaved(tab, { path: '/saved.png', diskFingerprint: 'changed' });
    assert.equal(history.current(tab).pending, false);
  });

  it('tracks pixel edits across navigation even when the current state is metadata', () => {
    const history = create();
    const tab = {};
    history.baseline(tab, snapshot(10));
    assert.equal(history.status(tab).pixelEdits, false);
    history.append(tab, snapshot(20, { width: 20, height: 10, kind: 'pixels' }));
    history.append(tab, snapshot(20, { width: 20, height: 10, kind: 'pixels', rotation: 90, pending: true }));
    assert.equal(move(history, tab, 'undo').kind, 'pixels');
    assert.equal(history.status(tab).pixelEdits, true);
    history.append(tab, snapshot(20, { width: 20, height: 10, kind: 'metadata', rotation: 180, pending: true }));
    assert.equal(history.current(tab).kind, 'metadata');
    assert.equal(history.status(tab).pixelEdits, true);
    history.invalidate(tab);
    assert.equal(history.status(tab).pixelEdits, false);
  });

  it('notifies the owner when an empty history is evicted', () => {
    const evicted = [];
    const byTabs = create({ limits: { maxTabs: 2 }, onEvict: tab => evicted.push(tab) });
    const first = {};
    const second = {};
    const third = {};
    byTabs.baseline(first, snapshot(1));
    byTabs.baseline(second, snapshot(1));
    byTabs.current(first);
    assert.deepEqual(byTabs.baseline(third, snapshot(1)), { ok: false, reason: 'memory' });
    assert.deepEqual(evicted, []);
    byTabs.invalidate(second);
    byTabs.append(first, snapshot(1, { rotation: 90, pending: true }));
    assert.deepEqual(evicted, [second, third]);
    assert.equal(byTabs.status(second).states, 0);

    evicted.length = 0;
    const byBytes = create({ limits: { maxTotalBytes: 10 }, onEvict: tab => evicted.push(tab) });
    const oldTab = {};
    const emptyTab = {};
    const activeTab = {};
    byBytes.baseline(oldTab, snapshot(5));
    byBytes.append(oldTab, snapshot(5));
    byBytes.baseline(activeTab, snapshot(5));
    byBytes.current(oldTab);
    assert.deepEqual(byBytes.append(emptyTab, snapshot(6)), { ok: false, reason: 'memory' });
    assert.deepEqual(evicted, []);
    assert.equal(byBytes.status(oldTab).states, 1);
    assert.equal(byBytes.status(activeTab).states, 1);
    byBytes.invalidate(emptyTab);
    byBytes.append(oldTab, snapshot(1));
    assert.deepEqual(evicted, [emptyTab]);
  });

  it('rejects invalid previews after their history is cleared', () => {
    const history = create({ limits: { maxTabs: 1 } });
    const first = {};
    const second = {};
    history.baseline(first, snapshot(1));
    history.append(first, snapshot(1, { rotation: 90, pending: true }));
    const preview = history.previewUndo(first);
    history.clear(first);
    history.baseline(second, snapshot(1));
    assert.equal(history.commit(preview), false);
  });

  it('keeps a conflicted baseline pending until the disk version is accepted', () => {
    const history = create();
    const tab = {};
    history.baseline(tab, snapshot(1));
    history.append(tab, snapshot(2, { rotation: 90, pending: true }));
    history.markExternal(tab);
    assert.equal(move(history, tab, 'undo').pending, true);
    assert.equal(history.current(tab).pending, true);
    history.markSaved(tab);
    assert.equal(history.current(tab).pending, false);
    assert.equal(move(history, tab, 'redo').external, true);
    assert.equal(history.current(tab).pending, true);
  });

  it('keeps the only current state when the global budget is exhausted', () => {
    const evicted = [];
    const history = create({ limits: { maxTotalBytes: 5 }, onEvict: tab => evicted.push(tab) });
    const first = {};
    const second = {};
    history.baseline(first, snapshot(4));
    history.baseline(second, snapshot(4));
    history.current(first);
    assert.deepEqual(history.baseline(second, snapshot(4)), { ok: false, reason: 'memory' });
    assert.deepEqual(evicted, []);
    assert.equal(history.status(first).states, 1);
  });

  it('clears a tab and releases its compressed budget', () => {
    const history = create({ limits: { maxTotalBytes: 30 } });
    const first = {};
    const second = {};
    history.baseline(first, snapshot(20));
    history.baseline(second, snapshot(20));
    history.clear(first);
    assert.equal(history.status(first).states, 0);
    assert.equal(history.baseline(first, snapshot(20)).ok, true);
  });
});
