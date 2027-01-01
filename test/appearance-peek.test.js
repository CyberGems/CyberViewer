'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Peek = require('../js/appearance-peek.js');
const root = path.join(__dirname, '..');

function fakeEnvironment(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      const set = listeners.get(type) || new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of [...(listeners.get(type) || [])]) fn();
    },
  };
  const overlay = {
    classes: new Set(),
    classList: {
      add(name) { overlay.classes.add(name); },
      remove(name) { overlay.classes.delete(name); },
    },
  };
  const target = {
    closest(selector) {
      return selector === '#modal-config' ? overlay : null;
    },
  };
  const doc = { querySelectorAll: () => [] };
  return { win, overlay, target, doc };
}

describe('CyberViewer appearance preview peek', () => {
  it('holds the backdrop clear through a pointer drag past the idle window', (t) => {
    const { win, overlay, target, doc } = fakeEnvironment(t);
    const peek = Peek.create({ overlaySelector: '#modal-config', window: win, document: doc });
    try {
      peek.start(target, { holdPointer: true });
      assert.equal(overlay.classes.has('is-peeking'), true);
      peek.start(target);
      t.mock.timers.tick(Peek.PEEK_IDLE_MS + 2000);
      assert.equal(overlay.classes.has('is-peeking'), true);

      win.dispatch('pointerup');
      t.mock.timers.tick(Peek.PEEK_RELEASE_MS);
      assert.equal(overlay.classes.has('is-peeking'), false);

      peek.start(target);
      assert.equal(overlay.classes.has('is-peeking'), true);
      t.mock.timers.tick(Peek.PEEK_IDLE_MS);
      assert.equal(overlay.classes.has('is-peeking'), false);

      peek.start(target, { holdPointer: true });
      win.dispatch('pointercancel');
      assert.equal(overlay.classes.has('is-peeking'), false);
    } finally {
      peek.dispose();
      t.mock.timers.reset();
    }
  });

  it('wires the peek helper, CSS states and cleanup in the settings modal', () => {
    const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
    const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
    const css = fs.readFileSync(path.join(root, 'css/app.css'), 'utf8');
    assert.ok(html.indexOf('js/appearance-peek.js') < html.indexOf('js/app.js'));
    assert.match(app, /CVAppearancePeek\.create\(\{ overlaySelector: '#modal-config' \}\)/);
    assert.match(app, /configAppearancePeek\.start\(opt\)/);
    assert.match(app, /configAppearancePeek\.start\(card\)/);
    assert.match(app, /configAppearancePeek\.stop\(\)/);
    assert.match(css, /#modal-config\.is-peeking\s*\{[^}]*background:\s*transparent/);
    assert.match(css, /#modal-config\.is-peeking\s*\{[^}]*backdrop-filter:\s*none/);
    assert.match(css, /#modal-config\.is-peeking \.config-modal-box/);
  });
});
