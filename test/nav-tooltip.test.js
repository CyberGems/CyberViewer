const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const videoJs = fs.readFileSync(path.join(root, 'js', 'video-player.js'), 'utf8');
const videoCss = fs.readFileSync(path.join(root, 'css', 'video.css'), 'utf8');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function tagById(id) {
  const match = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`));
  assert.ok(match, `${id} should exist in the HTML`);
  return match[0];
}

describe('nav arrow badge tooltips', () => {
  it('binds the nav arrows to the badge card instead of the CSS bubble', () => {
    // The card is the only system that renders kbd badges; the CSS bubble
    // paints data-tooltip as plain text, so the arrows must never go back to it.
    const bindList = appJs.match(/\[[^\]]*'btn-prev'[\s\S]*?\]\.forEach\(id => ttBind/);
    assert.ok(bindList, 'ttBind list should include the nav arrows');
    assert.match(bindList[0], /'btn-next'/);
    for (const id of ['btn-prev', 'btn-next']) {
      const tag = tagById(id);
      assert.ok(!tag.includes('cyber-tooltip'), `${id} must not draw the CSS bubble`);
      assert.match(tag, /data-tooltip-kbd="[^"]+"/, `${id} should carry kbd badges`);
      assert.match(tag, /data-i18n-aria=/, `${id} should expose a localized accessible name`);
    }
  });

  it('hides portaled tooltips when a modal opens and after focus is restored on close', () => {
    const open = appJs.match(/function openModal\(id, \{ focus = null \} = \{\}\) \{[\s\S]*?\n\}/)[0];
    assert.match(open, /if \(!el\) return;\s*ttHide\(\);/);
    const close = appJs.match(/function closeModal\(id\) \{[\s\S]*?\n\}/)[0];
    assert.match(close, /setTimeout\(\(\) => \{\s*opener\.focus\(\{ preventScroll: true \}\);[\s\S]*?ttHide\(\);\s*\}, 0\);/);
    assert.match(close, /setTimeout\(\(\) => \{\s*fallback\.focus\(\{ preventScroll: true \}\);\s*ttHide\(\);\s*\}, 0\);/);
    assert.match(appJs, /requestAnimationFrame\(\(\) => \{\s*if \(ttAnchor === el && ttCard\) ttCard\.classList\.add\('is-visible'\);\s*\}\);/);
  });

  it('renders one kbd chip per key and keeps combos unsplit', () => {
    assert.match(appJs, /function ttRenderKbd\(kbdText\)/);
    // Tokens split on whitespace or slashes; "Ctrl+Shift+O" has no spaces, so
    // it stays a single chip.
    assert.match(appJs, /split\(\/\\s\*\\\/\\s\*\|\\s\+\/\)\.filter\(Boolean\)/);
    assert.match(appJs, /className = 'tooltip-shortcut-key'/);
  });

  it('gives video transport buttons card tooltips backed by static kbd badges', () => {
    const badges = [
      ['video-play', 'Space'],
      ['video-mute', 'M'],
      ['video-back', '&#8592;'],
      ['video-forward', '&#8594;'],
      ['video-speed', '&gt; &lt;'],
      ['video-fit', 'B'],
      ['video-fullscreen', 'Ctrl\\+F']
    ];
    for (const [id, kbd] of badges) {
      assert.match(tagById(id), new RegExp(`data-tooltip-kbd="${kbd}"`), `${id} badge`);
    }
    // Sync/localize feed the card labels through dataset, not the CSS bubble.
    assert.match(videoJs, /\$\('video-play'\)\.dataset\.tooltip = text\(/);
    // back/forward/speed/more labels are assigned through the shared id/key loop.
    assert.match(videoJs, /\[\['video-back', 'video_back'\][\s\S]*?\$\(id\)\.dataset\.tooltip = text\(key\);/);
    assert.match(videoJs, /\$\('video-fit'\)\.dataset\.tooltip = text\('menu_fit'\)/);
    // The fullscreen label swaps with the ghost state inside reveal().
    assert.match(videoJs, /\$\('video-fullscreen'\)\.dataset\.tooltip = text\(fsKey\)/);
    // B is the fit key since the rework; the stale F hint must stay out.
    assert.doesNotMatch(tagById('video-fit'), /aria-keyshortcuts="F"/);
  });

  it('gives every video transport button a localized accessible name', () => {
    for (const [id, key] of [
      ['video-back', 'video_back'],
      ['video-forward', 'video_forward'],
      ['video-speed', 'video_speed'],
      ['video-fit', 'menu_fit'],
      ['video-fullscreen', 'menu_fullscreen'],
      ['video-more', 'video_more']
    ]) {
      const tag = tagById(id);
      assert.match(tag, new RegExp(`data-i18n-aria="${key}"`), `${id} aria hook`);
      assert.match(tag, /data-i18n-tooltip="[^"]+"/, `${id} tooltip hook`);
      assert.match(tag, /aria-label="[^"]+"/, `${id} accessible name`);
      assert.match(html, new RegExp(`id="${id}"[\\s\\S]*?<span class="video-sr-only"[^>]*data-i18n="[^"]+"`), `${id} sr-only label`);
    }
  });

  it('keeps the no-audio notice on the card instead of a CSS bubble', () => {
    // The old bubble on the sound group overlapped the mute badge card; the
    // notice now replaces the mute hint and marks the group's own card.
    assert.doesNotMatch(videoJs, /setCyberTooltip\(sound/);
    assert.match(videoJs, /sound\.dataset\.tooltip = text\('video_audio_unavailable'\)/);
    assert.match(videoJs, /\$\('video-mute'\)\.dataset\.tooltip = text\('video_audio_unavailable'\)/);
    assert.match(videoJs, /delete \$\('video-mute'\)\.dataset\.tooltipKbd/);
    assert.match(videoJs, /\$\('video-mute'\)\.dataset\.tooltip = text\('video_mute_shortcut'\)/);
    assert.match(appJs, /'video-speed', 'video-more', 'video-fit', 'video-fullscreen', 'video-sound'/);
  });

  it('opens the speed panel as a standalone popover above its own button', () => {
    // The panel left the More menu, so toggling it must not mark the More
    // button expanded; closeMenu tears both popups down and Escape still
    // consumes when either was open.
    assert.doesNotMatch(videoJs, /\$\('video-menu-main'\)\.hidden = on/);
    assert.doesNotMatch(videoJs, /\$\('video-speed-back'\)/);
    assert.match(videoJs, /function positionSpeedPanel\(\)/);
    assert.match(videoJs, /\$\('video-speed'\)\.addEventListener\('click', \(\) => \{\s*setSpeedPanel\(\$\('video-speed-panel'\)\.hidden\);/);
    assert.match(videoJs, /setSpeedPanel\(false\);\s*if \(hadMenu\) setMenu\(false\);/);
  });

  it('settles audio availability from container metadata, without playback', () => {
    // music-metadata reads the container's tracks (verified against generated
    // silent/voiced fixtures), so volume shows its real state right at open
    // and no decode probe ever plays the video.
    assert.doesNotMatch(videoJs, /probeAudioAvailability/);
    assert.match(videoJs, /getVideoAudioCodec\(probePath\)/);
    assert.match(videoJs, /image\.audioProbe = result\.codec \? 'available' : 'unavailable';/);
    assert.match(videoJs, /audioStatus = image\.audioProbe \|\| 'pending';/);
    // A track whose codec decodes nothing still reports unavailable once
    // playback proves it, without losing the delayed-track recovery.
    assert.match(videoJs, /probeStatus === 'unavailable' \|\| decodedStatus === 'unavailable' \? 'unavailable'/);
    assert.doesNotMatch(videoJs, /video-audio-note/);
    assert.doesNotMatch(videoJs, /video-audio-info/);
  });

  it('shows only the speaker when the audio is unavailable', () => {
    assert.match(videoCss, /\.video-sound\.audio-unavailable #video-volume \{ display: none; \}/);
    assert.match(videoCss, /\.video-sound\.audio-unavailable \.video-icon-sound \{ display: none; \}/);
    assert.match(videoCss, /\.video-sound\.audio-unavailable \.video-icon-muted \{ display: initial; \}/);
    assert.doesNotMatch(videoCss, /audio-unavailable #video-mute,[^}]*opacity: var\(--disabled-opacity\)/);
  });

  it('keeps the sibling arrows visible, disabled with their own hint', () => {
    // Without a sibling video the arrow stays in the bar, dimmed via
    // aria-disabled (the tooltip must keep working on it). Hints ride the
    // badge card so they clamp to the viewport instead of clipping.
    assert.match(videoJs, /classList\.toggle\('is-disabled', !hasPrev\)/);
    assert.match(videoJs, /prev\.dataset\.tooltip = hasPrev \? text\(audio \? 'audio_prev' : 'video_prev'\) : text\('video_no_prev'\)/);
    assert.match(appJs, /'video-prev', 'video-next'/);
    assert.doesNotMatch(html, /id="video-prev" hidden/);
    assert.doesNotMatch(html, /id="video-next" hidden/);
    assert.match(videoCss, /#video-prev\.is-disabled, #video-next\.is-disabled \{ opacity: var\(--disabled-opacity\);/);
  });

  it('shows a persistent speed chip that fades with the controls', () => {
    // Top-left, mirrored from the fullscreen close button (top-right): below
    // the chrome in windowed mode, up next to the close X in true fullscreen,
    // and only meaningful while the rate differs from 1×.
    assert.match(html, /id="speed-indicator" role="status" hidden/);
    assert.match(videoJs, /indicator\.hidden = rate === 1;/);
    assert.match(videoCss, /top: 92px;\s*\n\s*left: 20px;/);
    assert.match(videoCss, /body\.ghost-mode #speed-indicator \{ top: 16px; \}/);
    assert.match(videoCss, /body\.video-active #speed-indicator:not\(\[hidden\]\) \{ display: block; \}/);
    // The fullscreen video title is centered so it never competes with the
    // chip (left) or the close button (right).
    assert.match(videoCss, /#video-heading \{[\s\S]*?text-align: center;/);
    // The seek preview hides with visibility, not display: cycling the box's
    // display mounts and unmounts a second hardware decoder on every hover,
    // which subtly churns the main video's rendered size on GPU decode.
    assert.match(videoCss, /#video-seek-preview\[hidden\] \{ visibility: hidden; \}/);
    assert.doesNotMatch(videoCss, /#video-seek-preview\[hidden\] \{ display: none; \}/);
    // Normal files use the twin decoder after hover intent and seek at most
    // ~4 times per second. QHD and above request one 160x90 JPEG from the
    // hidden preview window after the pointer settles, with the twin decoder
    // retained as the fallback.
    assert.match(videoJs, /if \(typeof previewVideo\.fastSeek === 'function'\) previewVideo\.fastSeek\(target\);/);
    assert.match(videoJs, /const PREVIEW_INTENT_MS = 200;/);
    assert.match(videoJs, /const PREVIEW_SEEK_MS = 250;/);
    assert.match(videoJs, /previewIntentTimer = setTimeout\(\(\) => \{/);
    assert.match(videoJs, /previewSeekTimer = setTimeout\(pumpPreview, PREVIEW_SEEK_MS\)/);
    assert.match(videoJs, /if \(previewPendingTime < 0 \|\| Math\.abs\(previewPendingTime - previewLast\) < PREVIEW_MIN_DELTA\) return;/);
    // QHD and above skip the sweep entirely: the stale frame hides, and the
    // thumb is only requested once the pointer settles, so no 4K keyframe
    // decodes compete with playback.
    assert.match(videoJs, /const PREVIEW_SETTLE_MS = 160;/);
    assert.match(videoJs, /const PREVIEW_REVEAL_MS = 700;/);
    assert.match(videoJs, /const previewSettlesOnly = \(\) =>/);
    assert.match(videoJs, /if \(settlesOnly\) \{/);
    assert.match(videoJs, /await previewFrame\.decode\(\);/);
    assert.match(videoJs, /primeVideoPreview/);
    assert.match(videoJs, /previewSettleTimer = setTimeout\(\(\) => \{/);
    assert.match(videoJs, /previewBox\.classList\.add\('preview-pending'\)/);
    assert.match(videoJs, /previewBox\.classList\.remove\('preview-pending'\)/);
    assert.match(videoCss, /#video-seek-preview\.preview-pending #video-preview,\s*\n\s*#video-seek-preview\.preview-pending #video-preview-frame \{ opacity: 0; transition: none; \}/);
    assert.match(videoJs, /\$\('video-seek'\)\.addEventListener\('mouseleave', \(\) => \{/);
    assert.match(videoJs, /previewPendingTime = -1;/);
    assert.match(videoJs, /previewVideo\.pause\(\);/);
  });

  it('swaps the nav badges contextually while video or audio is active', () => {
    // In video/audio the left/right arrows seek 5 seconds and Space pauses, so
    // the badges may only list the keys that still jump between files.
    assert.match(videoJs, /navPrev\.dataset\.tooltipKbd = video \? '↑ Backspace' : '← ↑ Backspace'/);
    assert.match(videoJs, /navNext\.dataset\.tooltipKbd = video \? '↓' : '→ ↓ Space'/);
  });

  it('keeps the side arrows in the media players instead of hiding them', () => {
    // Images, video and audio share one navigation surface, so the arrows no
    // longer disappear in the players; only YouTube keeps its own playlist
    // arrows, and the idle/reveal rhythm is the player's, not the image HUD's.
    assert.doesNotMatch(videoCss, /body\.video-active[^{]*#nav-container[^{]*\{[^}]*display: none/);
    assert.match(videoCss, /body\.video-idle #nav-container \{ opacity: 0 !important; pointer-events: none !important; \}/);
    assert.match(read('css/youtube.css'), /body\.youtube-active #nav-container \{ display: none !important; \}/);
    assert.match(videoJs, /\$\('nav-container'\)\.classList\.remove\('hud-hidden-fade'\)/);
    assert.match(videoJs, /#ghost-close:hover, #nav-container:hover/);
    // Player-side glyphs and hover chip use the overlay material, which reads
    // on black in every theme.
    assert.match(videoCss, /body\.video-active \.nav-btn \{ color: #f2f5fa; \}/);
    assert.match(videoCss, /body\.video-active \.nav-btn:hover \{ color: #fff; background: rgba\(0, 0, 0, 0\.62\); \}/);
    // The media labels stop saying "image" while a player is active.
    assert.match(videoJs, /const prevKey = video \? 'prev_file_title' : 'prev_title'/);
    assert.match(videoJs, /const nextKey = video \? 'next_file_title' : 'next_title'/);
    assert.match(videoJs, /button\.dataset\.i18nTooltip = key/);
    const ui = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));
    for (const lang of ['en', 'es']) {
      assert.ok(ui[lang].prev_file_title.trim(), `${lang}.prev_file_title`);
      assert.ok(ui[lang].next_file_title.trim(), `${lang}.next_file_title`);
    }
    assert.doesNotMatch(ui.en.prev_file_title, /image/i);
  });

  it('opens Properties from the audio title, subtitle, and cover art', () => {
    // The track title, subtitle, and embedded cover are the closest thing audio
    // has to an image, so all three open the same inspector on click or keyboard.
    assert.match(html, /<button type="button" class="audio-name-btn" id="audio-name-btn"[^>]*data-i18n-tooltip="audio_props_hint"/);
    assert.match(html, /<button type="button" class="audio-tags-btn" id="audio-tags"[^>]*data-i18n-tooltip="audio_props_hint"[^>]*hidden/);
    assert.match(html, /<button type="button" class="audio-cover-btn" id="audio-cover-btn"[^>]*data-i18n-tooltip="audio_props_hint"[^>]*hidden/);
    assert.match(html, /id="audio-cover" alt="" draggable="false"/);
    assert.match(videoJs, /for \(const id of \['audio-name-btn', 'audio-tags', 'audio-cover-btn'\]\)/);
    assert.match(videoJs, /propsTarget\.addEventListener\('click', openProps\)/);
    assert.match(videoJs, /propsTarget\.addEventListener\('dblclick', \(event\) => event\.stopPropagation\(\)\)/);
    assert.match(videoJs, /if \(event\.key !== ' ' && event\.key !== 'Enter'\) return;/);
    assert.match(appJs, /'audio-name-btn', 'audio-tags', 'audio-cover-btn'/);
    // The visualizer writes into the button, and the wrapper only appears when
    // the file really carries a picture.
    const visuals = fs.readFileSync(path.join(root, 'js', 'audio-visualizer.js'), 'utf8');
    assert.match(visuals, /document\.getElementById\('audio-name-btn'\)/);
    assert.match(visuals, /coverBtn\.hidden = false/);
    assert.match(visuals, /coverBtn\.hidden = true/);
    const audioCss = fs.readFileSync(path.join(root, 'css', 'audio.css'), 'utf8');
    // Accent ink, not the vivid accent: the caption also sits on the light theme.
    assert.match(audioCss, /\.audio-name-btn:hover \{ color: var\(--cyber-accent-ink\); \}/);
    assert.match(audioCss, /#audio-tags:hover \{ color: var\(--cyber-accent-ink\); \}/);
    assert.match(audioCss, /\.audio-cover-btn\[hidden\] \{ display: none; \}/);
    const ui = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));
    for (const lang of ['en', 'es']) assert.ok(ui[lang].audio_props_hint.trim(), `${lang}.audio_props_hint`);
  });
});
