'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { TabModel, MAX_TABS, cleanView } = require('../js/tab-model');

const image = filePath => ({ file: { name: filePath.split(/[\\/]/).pop(), path: filePath } });

describe('image tab model', () => {
  it('deduplicates Windows paths while keeping independent documents and views', () => {
    const model = new TabModel();
    const first = model.open(image('C:\\Photos\\one.png'));
    first.view.zoom = 2;
    first.view.panX = 42;
    const second = model.open(image('D:/Photos/two.png'));
    assert.notEqual(first.id, second.id);
    assert.equal(second.view.zoom, 1);
    assert.equal(model.open(image('c:/photos/ONE.png')), first);
    assert.equal(model.tabs.length, 2);
    assert.equal(model.active.view.panX, 42);
  });
  it('allows explicit local duplicates and reopens each tab independently', () => {
    const model = new TabModel();
    const reference = model.open(image('C:/Photos/one.png'));
    const browsing = model.open(image('c:\\photos\\ONE.png'), { reusePath: false });
    browsing.view.zoom = 2;
    assert.notEqual(reference.image, browsing.image);
    assert.equal(model.tabs.length, 2);
    assert.equal(model.open(image('C:/Photos/one.png')), reference);
    model.close(reference.id);
    assert.equal(model.reopen(), reference);
    assert.equal(model.tabs.length, 2);
    assert.equal(browsing.view.zoom, 2);
  });
  it('closes adjacent tabs, reopens in order, and never duplicates a reopened path', () => {
    const model = new TabModel();
    const first = model.open(image('C:/one.png'));
    const middle = model.open(image('C:/two.png'));
    const last = model.open(image('C:/three.png'));
    model.activate(middle.id);
    model.close(middle.id);
    assert.equal(model.active, last);
    assert.equal(model.reopen(), middle);
    model.close(middle.id);
    const replacement = model.open(image('C:/two.png'));
    assert.equal(model.reopen(), replacement);
    assert.equal(model.tabs.length, 3);
    model.close(first.id);
    assert.equal(model.active, replacement);
  });
  it('moves tabs without changing their identity, active state, or pending rotation', () => {
    const model = new TabModel();
    const first = model.open(image('C:/one.png'));
    const second = model.open(image('C:/two.png'));
    second.view.currentRotation = 90;
    second.view.hasChanges = true;
    assert.equal(model.move(second.id, first.id), true);
    assert.deepEqual(model.tabs.map(tab => tab.id), [second.id, first.id]);
    assert.equal(model.active, second);
    assert.equal(second.view.currentRotation, 90);
    assert.equal(model.move(second.id, 'unknown'), false);
    assert.equal(model.move(second.id, null), true);
    assert.equal(model.tabs[1], second);
  });
  it('moveTo places a tab at an absolute index and clamps out-of-range targets', () => {
    const model = new TabModel();
    const first = model.open(image('C:/one.png'));
    const second = model.open(image('C:/two.png'));
    const third = model.open(image('C:/three.png'));
    assert.equal(model.moveTo(second.id, 0), true);
    assert.deepEqual(model.tabs.map(tab => tab.id), [second.id, first.id, third.id]);
    assert.equal(model.moveTo(second.id, 99), true);
    assert.deepEqual(model.tabs.map(tab => tab.id), [first.id, third.id, second.id]);
    assert.equal(model.moveTo(second.id, -4), true);
    assert.deepEqual(model.tabs.map(tab => tab.id), [second.id, first.id, third.id]);
    assert.equal(model.moveTo('unknown', 1), false);
    assert.equal(model.active, third);
  });
  it('keeps hundreds of inactive tabs as metadata and limits closed history', () => {
    const model = new TabModel();
    for (let i = 0; i < 1000; i++) model.open(image('C:/images/' + i + '.png'), { activate: false });
    assert.equal(model.tabs.length, 1000);
    assert.equal(model.activeId, null);
    for (const tab of [...model.tabs]) model.close(tab.id);
    assert.equal(model.activeId, null);
    assert.equal(model.closed.length, 20);
  });
  it('reports the tab limit without dropping existing tabs or history', () => {
    const model = new TabModel();
    for (let i = 0; i < MAX_TABS; i++) model.open(image('C:/' + i + '.png'));
    assert.throws(() => model.open(image('C:/extra.png')), /TAB_LIMIT/);
    assert.equal(model.tabs.length, MAX_TABS);
    assert.equal(model.open(image('C:/1.png')).image.file.path, 'C:/1.png');
  });
  it('opens welcome tabs as clean placeholders that stay out of history and persist in sessions', () => {
    const model = new TabModel();
    const file = model.open(image('C:/one.png'));
    const welcome = model.openWelcome();
    assert.equal(welcome.welcome, true);
    assert.equal(welcome.image, null);
    assert.equal(model.active, welcome);
    assert.equal(model.findPath(''), null);
    const snapshot = model.snapshot();
    assert.deepEqual(snapshot.tabs.map(tab => tab.id), [file.id, welcome.id]);
    assert.equal(snapshot.activeId, welcome.id, 'the active welcome tab is preserved in the snapshot');
    assert.equal(snapshot.tabs[0].welcome, undefined);
    assert.equal(snapshot.tabs[1].welcome, true);
    assert.equal('path' in snapshot.tabs[1], false, 'a welcome placeholder stores no file path');
    assert.equal(snapshot.tabs[1].source, 'welcome');
    assert.equal(model.close(welcome.id), welcome);
    assert.equal(model.closed.length, 0, 'closing a welcome tab never enters closed history');
    assert.equal(model.active, file);
    assert.equal(model.reopen(), null);
  });
  it('serializes file and clipboard tabs, retaining viewport and rotation recipes', () => {
    const model = new TabModel();
    const first = model.open(image('C:/one.png'));
    first.view = { viewMode: 'custom', selectedViewMode: 'fit', zoom: 2.5, panX: 31, panY: -20,
      currentRotation: 450, hasChanges: true };
    const pasted = model.open({ file: { name: 'Clipboard.png', path: null }, draftId: 'draft.png' });
    const result = model.snapshot();
    assert.equal(result.activeId, pasted.id);
    assert.equal(result.tabs[0].view.currentRotation, 90);
    assert.equal(result.tabs[0].view.panY, -20);
    assert.equal(result.tabs[1].draftId, 'draft.png');
    assert.ok(!('image' in result.tabs[0]));
  });
  it('round-trips a pending non-rotation edit marker while keeping clean tabs clean', () => {
    const model = new TabModel();
    const edited = model.open(image('C:/edited.png'));
    const clean = model.open(image('C:/clean.png'), { activate: false });
    edited.view.hasChanges = true;
    edited.view.pendingCrop = { x: 1, y: 2, w: 3, h: 4 };
    const snapshot = model.snapshot();
    assert.equal(snapshot.tabs[0].view.currentRotation, 0);
    assert.equal(snapshot.tabs[0].view.visualRotation, 0);
    assert.equal(snapshot.tabs[0].view.hasChanges, true);
    assert.equal('pendingCrop' in snapshot.tabs[0].view, false, 'ephemeral view data stays out of snapshots');
    assert.equal(snapshot.tabs[1].view.hasChanges, false);

    const restored = new TabModel();
    const restoredEdited = restored.open(image('C:/edited.png'), { view: snapshot.tabs[0].view });
    const restoredClean = restored.open(image('C:/clean.png'), { view: snapshot.tabs[1].view });
    assert.equal(restored.tabs.length, 2);
    assert.equal(restoredEdited.view.hasChanges, true);
    assert.equal(restoredEdited.view.currentRotation, 0);
    assert.equal(restoredClean.view.hasChanges, false);
    assert.equal(clean.view.hasChanges, false);
  });
  it('treats rotation as a pending edit even when the view says otherwise', () => {
    const result = cleanView({ currentRotation: 90, hasChanges: false });
    assert.equal(result.currentRotation, 90);
    assert.equal(result.hasChanges, true);
  });
  it('serializes each tab sidebar state without inventing one for new tabs', () => {
    const model = new TabModel();
    const first = model.open(image('C:/one.png'));
    const second = model.open(image('C:/two.png'));
    model.open(image('C:/three.png'));
    first.sidebarOpen = true;
    second.sidebarOpen = false;
    assert.deepEqual(model.snapshot().tabs.map(tab => tab.sidebarOpen), [true, false, null]);
  });
  it('serializes Favorites return context only for favorites tabs', () => {
    const model = new TabModel();
    const origin = model.open(image('C:/one.png'));
    const favorites = model.open(image('C:/two.png'), { source: 'favorites', reusePath: false });
    favorites.favoritesReturnId = origin.id;
    favorites.favoritesReturnPath = 'C:/one.png';
    const snapshot = model.snapshot();
    assert.equal(snapshot.tabs[0].favoritesReturnId, undefined);
    assert.equal(snapshot.tabs[1].favoritesReturnId, origin.id);
    assert.equal(snapshot.tabs[1].favoritesReturnPath, 'C:/one.png');
  });
  it('sanitizes untrusted view values', () => {
    const result = cleanView({ zoom: Infinity, panX: NaN, panY: -Infinity, currentRotation: 91,
      hasChanges: true, viewMode: 'execute', selectedViewMode: 'invalid' });
    assert.equal(result.zoom, 1);
    assert.equal(result.currentRotation, 0);
    assert.equal(result.hasChanges, false);
    assert.equal(result.viewMode, 'auto');
  });
});
