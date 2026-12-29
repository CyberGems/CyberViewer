'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const app = read('js/app.js');
const html = read('CyberViewer.html');
const css = read('css/app.css');

describe('toast accessibility and theming', () => {
  it('announces toasts and keeps an error visible when another toast arrives', () => {
    assert.match(app, /t\.setAttribute\('role', isError \? 'alert' : 'status'\)/);
    assert.match(app, /t\.setAttribute\('aria-live', isError \? 'assertive' : 'polite'\)/);
    assert.match(app, /t\.setAttribute\('aria-atomic', 'true'\)/);
    assert.match(app, /const activeError = document\.querySelector\('\.cyber-toast\[data-toast-type="error"\]'\)/);
    assert.match(app, /if \(activeError && !isError\) \{\s*pendingToast = \{ txt, type, durationMs \};\s*return;\s*\}/);
  });

  it('styles toasts from theme tokens instead of hardcoded cyan/red/green', () => {
    assert.doesNotMatch(app, /rgba\(0,\s*212,\s*255|rgba\(255,\s*80,\s*80|rgba\(0,\s*255,\s*170/);
    assert.match(css, /\.cyber-toast \{[\s\S]*?background: var\(--cyber-accent\);[\s\S]*?color: var\(--cyber-on-accent\);/);
    assert.match(css, /\.cyber-toast\[data-toast-type='error'\],\s*\.cyber-toast\[data-toast-type='danger'\] \{[\s\S]*?background: var\(--cyber-danger\);/);
    assert.match(css, /\.cyber-toast\[data-toast-type='success'\] \{[\s\S]*?background: var\(--cyber-ok\);/);
    assert.match(css, /\.cyber-toast\[data-toast-type='warning'\] \{[\s\S]*?color: var\(--cyber-danger-ink\);/);
  });
});

describe('dialog and tab panel semantics', () => {
  it('marks every modal overlay as a dialog in the static markup', () => {
    const overlays = [...html.matchAll(/<div[^>]*class="[^"]*modal-overlay[^"]*"[^>]*>/g)].map(match => match[0]);
    assert.ok(overlays.length > 0);
    for (const tag of overlays) {
      assert.match(tag, /role="dialog"/, `missing role: ${tag.slice(0, 120)}`);
      assert.match(tag, /aria-modal="true"/, `missing aria-modal: ${tag.slice(0, 120)}`);
    }
  });

  it('exposes the viewer as the tab panel controlled by the tab strip', () => {
    assert.match(html, /<div id="viewer-wrap" role="tabpanel">/);
    assert.match(read('js/workspace.js'), /\$\('viewer-wrap'\)\.setAttribute\('role', 'tabpanel'\)/);
  });
});
