'use strict';

// The GIF/AVIF thumbnail frame must never relax web security: a data:
// document with webSecurity:false let a crafted image page reach local
// files. This guard keeps the frame on a static asset, sandboxed, with
// the source loaded through the allowlisted cvlocal protocol.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

describe('image thumbnail frame', () => {
  it('loads a static asset with sandbox and webSecurity enabled', () => {
    const source = read('main.js');
    const fn = /async function renderBrowserImageThumb[\s\S]*?\n}\n\nasync function renderVideoThumb/.exec(source);
    assert.ok(fn, 'renderBrowserImageThumb must exist');
    assert.match(fn[0], /webPreferences: \{ nodeIntegration: false, contextIsolation: true, sandbox: true/);
    assert.match(fn[0], /loadFile\(path\.join\(__dirname, 'assets', 'image-thumbnail\.html'\)\)/);
    assert.doesNotMatch(fn[0], /sandbox: false|webSecurity: false|data:text\/html|pathToFileURL/);
  });

  it('feeds the renderer only a cvlocal URL', () => {
    const source = read('main.js');
    const fn = /async function renderBrowserImageThumb[\s\S]*?\n}\n\nasync function renderVideoThumb/.exec(source);
    assert.ok(fn, 'renderBrowserImageThumb must exist');
    assert.match(fn[0], /window\.renderImageThumbnail\(\$\{JSON\.stringify\(toMediaUrl\(abs\)\)\}\)/);
    assert.match(fn[0], /pathAllowlist\.allowMediaFile\(abs\)/);
  });

  it('ships a CSP page that only loads cvlocal images', () => {
    const html = read('assets/image-thumbnail.html');
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /img-src cvlocal:/);
    assert.match(html, /script-src 'self'/);
    assert.match(html, /<script src="\.\.\/js\/image-thumbnail\.js"><\/script>/);
    assert.ok(!html.includes('data:text/html'), 'thumbnail page must not embed a data: document');
  });

  it('exposes one render function that only draws a 160x120 JPEG', () => {
    const script = read('js/image-thumbnail.js');
    assert.match(script, /window\.renderImageThumbnail = url => new Promise/);
    assert.match(script, /canvas\.width \/ img\.naturalWidth/);
    assert.match(script, /toDataURL\('image\/jpeg', 0\.8\)/);
  });
});
