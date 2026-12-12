'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { loadTrayMenuDocument } = require('../lib/tray-menu-load');

function fixture() {
  const window = new EventEmitter(), errors = [];
  let resolve, reject, destroyed = false;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  window.isDestroyed = () => destroyed;
  window.webContents = { isDestroyed: () => destroyed, stop: () => reject({ errno: -3 }) };
  window.loadFile = () => promise;
  const loading = loadTrayMenuDocument(window, 'tray-menu.html', error => errors.push(error));
  return { window, errors, loading, resolve, reject, destroy: () => { destroyed = true; window.emit('closed'); } };
}

test('explicit quit cancels a pending tray navigation without a false failure', async () => {
  const f = fixture(); f.loading.cancel();
  assert.equal(await f.loading.done, false); assert.deepEqual(f.errors, []);
  assert.equal(f.window.listenerCount('closed'), 0);
});

test('destroying a cold tray window handles the Windows ERR_FAILED cancellation', async () => {
  const f = fixture(); f.destroy(); f.reject({ errno: -2 });
  assert.equal(await f.loading.done, false); assert.deepEqual(f.errors, []);
});

test('a genuine tray load failure is still reported while its window is alive', async () => {
  const f = fixture(), error = { errno: -2 }; f.reject(error);
  assert.equal(await f.loading.done, false); assert.deepEqual(f.errors, [error]);
});

test('unrelated errors remain visible even during closing', async () => {
  const f = fixture(); f.destroy(); f.reject({ errno: -6 });
  await f.loading.done; assert.equal(f.errors.length, 1);
});

test('a completed tray document releases its cancellation listeners', async () => {
  const f = fixture(); f.resolve();
  assert.equal(await f.loading.done, true);
  assert.equal(f.window.listenerCount('close'), 0);
  assert.equal(f.window.listenerCount('closed'), 0);
});

test('the appearance query reaches the tray document', async () => {
  const window = new EventEmitter();
  let args = null;
  window.isDestroyed = () => false;
  window.webContents = { isDestroyed: () => false, stop: () => {} };
  window.loadFile = (...rest) => { args = rest; return Promise.resolve(); };
  const loading = loadTrayMenuDocument(window, 'tray-menu.html', () => {}, { theme: 'light', accent: '#00d4ff' });
  assert.equal(await loading.done, true);
  assert.deepEqual(args, ['tray-menu.html', { query: { theme: 'light', accent: '#00d4ff' } }]);
});
