'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SessionStore, sanitizeSession } = require('../lib/session-store');

const snapshot = filePath => ({ version: 1, activeId: 'tab-1', tabs: [
  { id: 'tab-1', path: filePath, name: 'one.png', view: { currentRotation: 90, zoom: 2, panX: 25 } }
] });
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-session-test-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith('cyberviewer-session-test-'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, store: new SessionStore(dir) };
}
describe('workspace session persistence', () => {
  it('round-trips tabs without requiring inactive files to exist', t => {
    const { store } = fixture(t);
    store.write(snapshot('Z:/offline/one.png'));
    const result = store.read();
    assert.equal(result.ok, true);
    assert.equal(result.session.tabs[0].path, 'Z:/offline/one.png');
    assert.equal(result.session.tabs[0].view.currentRotation, 90);
    assert.equal(result.session.tabs[0].view.panX, 25);
  });
  it('round-trips a pending non-rotation edit and strips unknown view fields', t => {
    const { store } = fixture(t);
    const input = snapshot('C:/edited.png');
    input.tabs[0].view = { currentRotation: 0, hasChanges: true, pendingCrop: { x: 1, y: 2 } };
    store.write(input);
    const result = store.read();
    assert.equal(result.ok, true);
    assert.equal(result.session.tabs[0].view.currentRotation, 0);
    assert.equal(result.session.tabs[0].view.hasChanges, true);
    assert.equal('pendingCrop' in result.session.tabs[0].view, false);
  });
  it('round-trips sidebar state and normalizes missing or invalid values', t => {
    const { store } = fixture(t);
    const input = snapshot('C:/one.png');
    input.tabs[0].sidebarOpen = true;
    input.tabs.push(
      { id: 'tab-2', path: 'C:/two.png', sidebarOpen: false },
      { id: 'tab-3', path: 'C:/three.png', sidebarOpen: null },
      { id: 'tab-4', path: 'C:/four.png' },
      { id: 'tab-5', path: 'C:/five.png', sidebarOpen: 'true' }
    );
    store.write(input);
    const result = store.read();
    assert.equal(result.ok, true);
    assert.deepEqual(result.session.tabs.map(tab => tab.sidebarOpen), [true, false, null, null, null]);
  });
  it('round-trips welcome placeholders and keeps an active welcome tab', t => {
    const { store } = fixture(t);
    store.write({ version: 1, activeId: 'tab-2', tabs: [
      { id: 'tab-1', path: 'C:/one.png', name: 'one.png' },
      { id: 'tab-2', welcome: true, source: 'welcome', view: {}, scrollTop: 0, sidebarOpen: null }
    ] });
    const result = store.read();
    assert.equal(result.ok, true);
    assert.equal(result.session.activeId, 'tab-2');
    assert.deepEqual(result.session.tabs.map(tab => ({
      id: tab.id, welcome: tab.welcome === true, path: tab.path, draftId: tab.draftId, source: tab.source
    })), [
      { id: 'tab-1', welcome: false, path: 'C:/one.png', draftId: null, source: 'folder' },
      { id: 'tab-2', welcome: true, path: null, draftId: null, source: 'welcome' }
    ]);
  });
  it('round-trips favorites return context and drops malformed values', () => {
    const input = { version: 1, activeId: 'tab-2', tabs: [
      { id: 'tab-1', path: 'C:/one.png', name: 'one.png' },
      { id: 'tab-2', path: 'C:/two.png', name: 'two.png', source: 'favorites',
        favoritesReturnId: 'tab-1', favoritesReturnPath: 'C:/one.png' }
    ] };
    const sanitized = sanitizeSession(input);
    assert.equal(sanitized.tabs[1].source, 'favorites');
    assert.equal(sanitized.tabs[1].favoritesReturnId, 'tab-1');
    assert.equal(sanitized.tabs[1].favoritesReturnPath, 'C:/one.png');
    assert.equal(sanitized.tabs[0].favoritesReturnId, undefined);
    const malformed = sanitizeSession({ ...input, tabs: [input.tabs[0], {
      ...input.tabs[1], favoritesReturnId: '../tab-1', favoritesReturnPath: '../outside.png'
    }] });
    assert.equal(malformed.tabs[1].favoritesReturnId, null);
    assert.equal(malformed.tabs[1].favoritesReturnPath, null);
  });
  it('recovers the previous valid snapshot when the latest file is corrupt', t => {
    const { store } = fixture(t);
    store.write(snapshot('C:/first.png'));
    store.write(snapshot('C:/second.png'));
    fs.writeFileSync(store.file, '{broken');
    const result = store.read();
    assert.equal(result.ok, true);
    assert.equal(result.recovered, true);
    assert.equal(result.session.tabs[0].path, 'C:/first.png');
    store.write(snapshot('C:/third.png'));
    fs.writeFileSync(store.file, '{broken again');
    assert.equal(store.read().session.tabs[0].path, 'C:/first.png');
  });
  it('rejects invalid writes without replacing the current session', t => {
    const { store } = fixture(t);
    store.write(snapshot('C:/valid.png'));
    assert.throws(() => store.write({ version: 2, tabs: [] }), /INVALID_SESSION/);
    assert.equal(store.read().session.tabs[0].path, 'C:/valid.png');
    assert.throws(() => store.write(snapshot('../relative.png')), /INVALID_SESSION_TAB/);
    assert.equal(store.read().ok, true);
  });
  it('reports failed recovery without pretending there was an empty session', t => {
    const { store } = fixture(t);
    fs.writeFileSync(store.file, '{}');
    assert.equal(store.read().ok, false);
    assert.equal(store.read().session.tabs.length, 0);
  });
  it('retains separate local tabs with the same path while rejecting duplicate identities', () => {
    const input = snapshot('C:/one.png');
    input.tabs.push({ ...input.tabs[0], id: 'tab-2', path: 'c:\\ONE.png' });
    const sanitized = sanitizeSession(input);
    assert.equal(sanitized.tabs.length, 2);
    assert.equal(sanitized.tabs[1].path, 'c:\\ONE.png');
    input.tabs[1].path = 'C:/two.png'; input.tabs[1].id = 'tab-1';
    assert.throws(() => sanitizeSession(input), /DUPLICATE_SESSION_ID/);
    input.tabs.pop(); input.activeId = 'tab-999';
    assert.equal(sanitizeSession(input).activeId, 'tab-1');
  });
  it('keeps online sources and clipboard drafts unique', () => {
    const input = { version: 1, activeId: 'tab-1', tabs: [
      { id: 'tab-1', path: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      { id: 'tab-2', path: 'https://youtu.be/dQw4w9WgXcQ' }
    ] };
    assert.throws(() => sanitizeSession(input), /DUPLICATE_SESSION_PATH/);
    input.tabs = [
      { id: 'tab-1', draftId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png' },
      { id: 'tab-2', draftId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png' }
    ];
    assert.throws(() => sanitizeSession(input), /DUPLICATE_SESSION_PATH/);
  });
  it('stores clipboard bytes using opaque IDs and prevents path traversal', t => {
    const { store } = fixture(t);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
    const id = store.saveDraft(png.toString('base64'));
    assert.deepEqual(fs.readFileSync(store.draftPath(id)), png);
    assert.equal(store.draftPath('../settings.json'), null);
    assert.equal(store.draftPath('not-an-id.png'), null);
    assert.throws(() => store.saveDraft(Buffer.from('not a PNG').toString('base64')), /INVALID_DRAFT/);
    store.write({ version: 1, activeId: 'tab-1', tabs: [{ id: 'tab-1', draftId: id, name: 'Clipboard.png' }] });
    assert.equal(store.read().session.tabs[0].draftId, id);
  });
  it('prunes draft images the saved session no longer references', t => {
    const { store } = fixture(t);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
    const kept = store.saveDraft(png.toString('base64'));
    const stale = store.saveDraft(png.toString('base64'));
    const fresh = store.saveDraft(png.toString('base64'));
    const old = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(path.join(store.draftDir, stale), old, old);

    store.write({ version: 1, activeId: 'tab-1', tabs: [{ id: 'tab-1', draftId: kept, name: 'Clipboard.png' }] });

    assert.ok(fs.existsSync(path.join(store.draftDir, kept)), 'the referenced draft stays');
    assert.equal(fs.existsSync(path.join(store.draftDir, stale)), false, 'an old unreferenced draft is removed');
    assert.ok(fs.existsSync(path.join(store.draftDir, fresh)), 'a fresh unreferenced draft may still be pasted');
  });
  it('clears only session-owned files when the option is disabled', t => {
    const { dir, store } = fixture(t);
    store.write(snapshot('C:/one.png'));
    store.write(snapshot('C:/two.png'));
    fs.writeFileSync(path.join(dir, 'settings.json'), 'keep settings');
    fs.mkdirSync(store.draftDir, { recursive: true });
    fs.writeFileSync(path.join(store.draftDir, 'unrelated.txt'), 'keep unrelated');
    store.clear();
    assert.equal(fs.existsSync(store.file), false);
    assert.equal(fs.existsSync(store.file + '.bak'), false);
    assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), 'keep settings');
    assert.equal(fs.readFileSync(path.join(store.draftDir, 'unrelated.txt'), 'utf8'), 'keep unrelated');
  });
});
