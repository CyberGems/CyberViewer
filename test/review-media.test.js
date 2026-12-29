'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const player = read('js/video-player.js');
const thumbnail = read('js/video-thumbnail.js');
const main = read('main.js');
const embed = read('js/youtube-embed.js');
const bridge = read('lib/youtube-player.js');
const youtube = read('js/youtube-player.js');
const tagEditor = read('js/mp3-tag-editor.js');
const workspace = read('js/workspace.js');

describe('media review guards', () => {
  it('caps damaged MP3 recovery attempts instead of reloading forever', () => {
    assert.match(player, /if \(!recovery\) \{ delete image\.mediaRecoveryStopped; image\.mp3RecoveryAttempts = 0; \}/);
    assert.match(player, /if \(audio && finished && image\.loaded && disposeMp3 && \(image\.mp3RecoveryAttempts \|\| 0\) < 2\)/);
    assert.match(player, /image\.mp3RecoveryAttempts = \(image\.mp3RecoveryAttempts \|\| 0\) \+ 1;/);
  });

  it('keeps the seek bar stable during drag and commits on change', () => {
    assert.match(player, /let seekDragging = false;/);
    assert.match(player, /if \(!seekDragging\) \{[\s\S]*?seek\.value = String\(current\);/);
    assert.match(player, /seekInput\.addEventListener\('pointerdown', \(\) => \{ seekDragging = true; \}\);/);
    assert.match(player, /seekInput\.addEventListener\('input', event => \{[\s\S]*?seekDragging = true;[\s\S]*?event\.target\.style\.setProperty\('--video-progress'/);
    assert.match(player, /seekInput\.addEventListener\('change', \(\) => \{[\s\S]*?element\.currentTime = Math\.max\(0, Math\.min\(element\.duration, value\)\);[\s\S]*?seekDragging = false;/);
  });

  it('clears the delayed click timer on unload and suspends the audio context', () => {
    assert.match(player, /function unload\(\) \{[\s\S]*?if \(videoClickTimer\) \{ clearTimeout\(videoClickTimer\); videoClickTimer = null; \}/);
    assert.match(player, /function unload\(\) \{[\s\S]*?window\.CVAudioEngine\.suspend\(\);/);
    assert.match(player, /window\.CVAudioEngine\.suspend\(\);/);
  });

  it('re-registers preview handlers and captures the paused target frame', () => {
    assert.match(thumbnail, /const timer = setTimeout\(\(\) => finish\(null\), 3000\);/);
    assert.doesNotMatch(thumbnail, /previewVideo\.play\(/);
    assert.match(thumbnail, /previewVideo\.onloadeddata = ready;\s*if \(previewVideo\.getAttribute\('src'\) !== url\) \{[\s\S]*?\} else if \(previewVideo\.readyState >= 2\) ready\(\);\s*else previewVideo\.load\(\);/);
    assert.match(thumbnail, /previewVideo\.requestVideoFrameCallback\(\(\) => \{\s*framePresented = true;\s*draw\(\);/);
    assert.match(thumbnail, /frameFallback = setTimeout\(\(\) => \{[\s\S]*?if \(settled \|\| framePresented\) return;[\s\S]*?draw\(\);/);
  });

  it('deduplicates in-flight thumbnails, hashes size, and never unlinks a published cache file', () => {
    assert.match(main, /const localThumbInFlight = new Map\(\);/);
    assert.match(main, /let job = localThumbInFlight\.get\(cacheFile\);[\s\S]*?renderLocalThumb\(abs, cacheFile,[\s\S]*?\.finally\(\(\) => \{ if \(localThumbInFlight\.get\(cacheFile\) === job\) localThumbInFlight\.delete\(cacheFile\); \}\);/);
    assert.match(main, /update\(normalizedPath \+ stats\.mtimeMs \+ stats\.size \+ thumbVersion\)/);
    assert.match(main, /const tmpFile = `\$\{cacheFile\}\.\$\{process\.pid\}\.\$\{\+\+localThumbTmpCounter\}\.tmp`;/);
    assert.match(main, /const existing = await fs\.promises\.stat\(cacheFile\)\.catch\(\(\) => null\);\s*if \(existing && existing\.size > 0\) \{\s*await fs\.promises\.unlink\(tmpFile\)\.catch\(\(\) => \{\}\);\s*return true;\s*\}/);
  });

  it('resets the audio shutdown latch so the graph can rebuild', async () => {
    const engine = read('js/audio-engine.js');
    assert.match(engine, /\}\)\(\)\.finally\(\(\) => \{ shutdownPromise = null; \}\);/);
  });

  it('surfaces dropped YouTube commands instead of losing them silently', () => {
    assert.match(embed, /let droppedCommands = 0;/);
    assert.match(embed, /else droppedCommands \+= 1;/);
    assert.match(embed, /function flushPending\(\) \{[\s\S]*?for \(const command of pending\.splice\(0\)\) control\(command\);/);
    assert.match(embed, /const dropped = droppedCommands;\s*droppedCommands = 0;[\s\S]*?dropped \}\);/);
    assert.match(embed, /flushPending\(\);/);
    assert.match(bridge, /dropped: Number\.isSafeInteger\(value\?\.dropped\) \? Math\.max\(0, Math\.min\(10000, value\.dropped\)\) : 0/);
    assert.match(youtube, /if \(value\.dropped > 0 && owner && !owner\.youtubeQueueWarned\) \{[\s\S]*?showToast\(text\('youtube_commands_dropped'\), 'warning'\);/);
    for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      const catalog = JSON.parse(read(`i18n/locales/${code}.json`));
      assert.ok(typeof catalog.ui.youtube_commands_dropped === 'string' && catalog.ui.youtube_commands_dropped.length > 0, `${code} missing youtube_commands_dropped`);
    }
  });

  it('warns when a lossy ID3v1 footer is skipped', () => {
    assert.match(tagEditor, /if \(res\.id3v1Skipped\) toast\(t\('tag_saved_id3v1_skipped'\), 'warning'\);/);
    for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      const catalog = JSON.parse(read(`i18n/locales/${code}.json`));
      assert.ok(typeof catalog.ui.tag_saved_id3v1_skipped === 'string' && catalog.ui.tag_saved_id3v1_skipped.length > 0, `${code} missing tag_saved_id3v1_skipped`);
    }
  });

  it('keeps workspace changed() debounced for per-second media sync calls', () => {
    assert.match(workspace, /function changed\(\) \{[\s\S]*?clearTimeout\(sessionTimer\);\s*sessionTimer = setTimeout\(\(\) => void flush\(\), 400\);/);
  });
});
