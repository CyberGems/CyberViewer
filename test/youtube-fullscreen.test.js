'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

describe('official YouTube player isolation', () => {
  it('never injects scripts or drag bridges into the embed', () => {
    const player = read('lib/youtube-player.js');
    assert.doesNotMatch(player, /executeJavaScript|frame-created|FULLSCREEN_CONTROLS|FILE_DRAG_BRIDGE|syncHtmlFullscreen|acceptsDrop/);
    assert.equal(fs.existsSync(path.join(root, 'lib/youtube-fullscreen.js')), false);
    assert.equal(fs.existsSync(path.join(root, 'lib/youtube-file-drop.js')), false);
    for (const file of ['main.js', 'preload.js', 'js/app.js', 'youtube-preload.js']) {
      assert.doesNotMatch(read(file), /youtube:file-drop|onYouTubeFileDrop|__cyberviewerFileDragBridge/);
    }
  });

  it('keeps the preload limited to playback IPC without DOM overlays', () => {
    const preload = read('youtube-preload.js');
    assert.match(preload, /onLoad: callback => ipcRenderer\.on\('youtube:load'/);
    assert.match(preload, /onCommand: callback => ipcRenderer\.on\('youtube:command'/);
    assert.match(preload, /report: value => ipcRenderer\.send\('youtube:state'/);
    assert.doesNotMatch(preload, /webUtils|createElement|appendChild|addEventListener|postMessage|shield|zIndex/);
  });

  it('uses native HTML fullscreen events without modifying the YouTube document', () => {
    const player = read('lib/youtube-player.js');
    assert.match(player, /contents\.on\('enter-html-full-screen', \(\) => \{/);
    assert.match(player, /contents\.on\('leave-html-full-screen', \(\) => \{/);
    assert.match(player, /this\.htmlFullscreen = true;/);
    assert.match(player, /this\.htmlFullscreen = false;/);
    assert.match(player, /if \(input\.key === 'Escape' && this\.window\.isFullScreen\(\) && !this\.htmlFullscreen\) action = 'fullscreen';/);
    assert.match(player, /if \(ctrl && input\.key\.toLowerCase\(\) === 'o'\) action = 'open-image';/);
  });

  it('hides the viewer drop overlay while the native player is active', () => {
    assert.match(read('css/youtube.css'), /body\.youtube-active #drag-overlay \{ display: none !important; \}/);
    assert.match(read('js/youtube-embed.js'), /controls: 1,/);
    assert.match(read('js/youtube-embed.js'), /fs: 1/);
  });
});
