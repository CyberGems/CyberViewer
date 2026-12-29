/* global state, $, mainImg, spinner, openModal, closeModal, hideInterfaceMenus,
   syncFilenameDisplays, toggleFullscreen, applyImmersiveFullscreen, showToast, openImageDialog */
'use strict';
window.CVYouTube = (() => {
  let owner = null, id = 0, timeout = null, error = null, blocked = false, info = null, frame = null, lastBounds = '', lastPlaylistState = '';
  let onReady = null, posterId = '', posterToken = 0;
  const text = (key, values) => window.CVI18n.t(key, values);
  const active = () => window.CVYouTubeSource.isYouTube(state.images[state.current]);
  function bounds() {
    const rect = $('youtube-slot').getBoundingClientRect();
    const keepPlaying = !!owner && !$('youtube-panel').hidden && !document.hidden;
    const overlay = document.querySelector('.modal-overlay.active, #update-popup.visible, #main-menu.open, .menu-sub.submenu-portal-open, #custom-ctx-menu.open, #about-overlay.active, #tab-switcher:not([hidden]), #shortcuts-popover:not([hidden]), #video-menu:not([hidden]), #video-speed-panel:not([hidden]), #audio-equalizer-panel:not([hidden])');
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: keepPlaying && !overlay, keepPlaying };
  }
  function updatePoster(videoId) {
    if (!window.CVYouTubeSource.VIDEO_ID.test(videoId) || videoId === posterId) return;
    const poster = $('youtube-poster');
    posterId = videoId;
    const token = ++posterToken;
    const candidates = ['hqdefault', 'mqdefault'];
    const load = index => {
      if (token !== posterToken || posterId !== videoId) return;
      if (index >= candidates.length) { poster.hidden = true; return; }
      poster.onload = () => { if (token === posterToken) syncPosterVisibility(); };
      poster.onerror = () => load(index + 1);
      poster.src = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${candidates[index]}.jpg`;
    };
    load(0);
  }
  function syncPosterVisibility(value = bounds()) {
    const poster = $('youtube-poster');
    const hidden = value.visible || !value.keepPlaying || !poster.complete || !poster.naturalWidth;
    if (poster.hidden !== hidden) poster.hidden = hidden;
  }
  function update(sync = false, force = false) {
    if (!owner) return;
    const value = bounds(), key = JSON.stringify(value);
    syncPosterVisibility(value);
    if (!force && key === lastBounds) return;
    if (sync) {
      if (window.electronAPI.youtube.resizeNow(id, value) !== false) lastBounds = key;
    } else {
      lastBounds = key;
      window.electronAPI.youtube.resize(id, value);
    }
  }
  function resize() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      update();
    });
  }
  function syncResize(force = false) {
    if (frame) { cancelAnimationFrame(frame); frame = null; }
    update(true, force);
  }
  function command(action, extra = {}) { if (owner) window.electronAPI.youtube.command(id, { action, ...extra }); }
  // Move the actual menu so switches, shortcuts and focus restoration stay shared.
  function dockMenu(online) {
    window.CVVideo.closeMenu();
    const host = document.querySelector(online ? '.youtube-view-actions' : '.video-actions');
    host.append($('video-more'));
    if (online) $('youtube-panel').append($('video-menu'));
    else $('video-speed-panel').before($('video-menu'));
  }
  function localize() {
    for (const [id, key] of [['previous', 'youtube_previous'], ['next', 'youtube_next'],
      ['loop', 'video_loop'], ['browser', 'youtube_browser'], ['fullscreen', 'video_enter_fullscreen']]) {
      $('youtube-' + id).dataset.tooltip = text(key);
    }
    status();
  }
  function status() {
    if (!owner) return;
    // Inline error: the action bar and statusbar have nothing to act on while
    // the embed is down (the panel offers Retry), so hide them like the
    // invalid-file banner does. Cleared as soon as the embed recovers.
    document.body.classList.toggle('youtube-error', !!error);
    if ($('youtube-title').textContent !== owner.file.name) $('youtube-title').textContent = owner.file.name;
    const playlist = isPlaylist();
    const copy = text(playlist ? 'youtube_copy_playlist' : 'youtube_copy_video');
    const label = $('youtube-copy').querySelector('span');
    if (label.textContent !== copy) {
      label.textContent = copy;
      $('youtube-copy').dataset.tooltip = copy;
    }
    $('youtube-copy-list').hidden = !playlist;
    $('youtube-copy-current').disabled = playlist && !info?.videoId;
    document.querySelector('.youtube-playlist-controls').hidden = !playlist || !!error;
    const position = info?.count && info.index >= 0 ? (info.index + 1) + ' / ' + info.count : '';
    if ($('youtube-position').textContent !== position) $('youtube-position').textContent = position;
    const key = error === 'network' ? 'youtube_network_error' : [100].includes(error) ? 'youtube_missing_error'
      : [101, 150].includes(error) ? 'youtube_embed_error' : error ? 'youtube_play_error'
      : blocked ? 'youtube_autoplay_blocked' : !info?.ready ? 'youtube_loading' : info.count ? 'youtube_playlist_status' : 'youtube_ready';
    const message = text(key, { current: (info?.index || 0) + 1, total: info?.count || 0 });
    const statusLine = $('youtube-status');
    if (statusLine.textContent !== message) statusLine.textContent = message;
    statusLine.classList.toggle('video-sr-only', key === 'youtube_ready' || key === 'youtube_playlist_status');
    $('youtube-retry').hidden = !error;
    $('youtube-previous').disabled = !info?.ready || !playlist;
    $('youtube-next').disabled = $('youtube-previous').disabled;
    $('youtube-loop').disabled = $('youtube-previous').disabled;
    $('youtube-repeat').hidden = !playlist || !!error;
    $('youtube-repeat').disabled = $('youtube-loop').disabled;
    $('youtube-repeat').setAttribute('aria-checked', $('youtube-loop').getAttribute('aria-pressed'));
  }
  function isPlaylist() { return !!(owner && window.CVYouTubeSource.from(owner)?.playlistId); }
  async function copyLink(current = false) {
    const url = current && isPlaylist()
      ? window.CVYouTubeSource.copyUrl('https://www.youtube.com/watch?v=' + info?.videoId)
      : owner && window.CVYouTubeSource.copyUrl(owner);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      showToast(text('youtube_link_copied'), 'success');
    } catch (error) {
      console.error('Unable to copy YouTube link:', error);
      showToast(text('youtube_copy_error'), 'error');
    }
  }
  function unload() {
    clearTimeout(timeout);
    if (owner) {
      dockMenu(false);
      window.electronAPI.youtube.close(id);
    }
    owner = null; info = null; error = null; onReady = null; lastBounds = ''; lastPlaylistState = '';
    posterId = ''; posterToken++;
    $('youtube-poster').removeAttribute('src');
    $('youtube-poster').hidden = true;
    $('youtube-panel').hidden = true;
    document.body.classList.remove('youtube-active');
    document.body.classList.remove('youtube-error');
  }
  function load(image, callback) {
    unload(); owner = image; id++; onReady = callback; blocked = false;
    delete image.youtubeQueueWarned;
    const source = image.file.youtube || window.CVYouTubeSource.from(image);
    const view = window.CVWorkspace.viewFor(image);
    image.w = 16; image.h = 9; image.loaded = true;
    mainImg.hidden = true; spinner.classList.remove('active');
    document.body.classList.add('youtube-active');
    $('youtube-panel').hidden = false;
    dockMenu(true);
    $('youtube-loop').setAttribute('aria-pressed', 'false');
    window.CVWorkspace.restoreView(0, 0);
    state.transitioning = false;
    window.CVVideo.syncTools(); status();
    const value = { ...source, videoId: view?.youtubeVideoId || source.videoId,
      index: view?.youtubeIndex ?? source.index, startSeconds: view?.videoTime ?? source.startSeconds,
      autoplay: window.CVMedia.shouldPlayMediaOnOpen(state.settings.app, image),
      ...window.CVVideo.preferences(),
      language: window.CVI18n.language(),
      playerLabel: window.CVI18n.t('youtube_player_label') };
    const current = id;
    updatePoster(view?.youtubeVideoId || source.videoId);
    window.electronAPI.youtube.open(current, value, bounds()).then(result => {
      if (id === current && owner === image && !result.ok) receive({ id: current, error: 'network' });
      syncResize(true);
    }).catch(() => receive({ id: current, error: 'network' }));
    timeout = setTimeout(() => receive({ id: current, error: 'network' }), 30000);
  }
  function receive(value) {
    if (!owner || value.id !== id) return;
    if (value.error) {
      error = value.error; clearTimeout(timeout);
      if (state.isGhost) applyImmersiveFullscreen(false);
    } else if (value.blocked) { blocked = true; clearTimeout(timeout); }
    else if (value.ready) {
      clearTimeout(timeout); error = null; info = value;
      updatePoster(value.videoId);
      const playlistState = `${value.videoId || ''}:${value.index ?? ''}:${value.count ?? ''}`;
      if (playlistState !== lastPlaylistState) {
        lastPlaylistState = playlistState;
        window.dispatchEvent(new CustomEvent('cv-youtube-info', { detail: value }));
      }
      if (value.state === 1) { blocked = false; delete owner.suppressAutoplayUntilPlayed; }
      if ([0, 1, 2, 5].includes(value.state)) owner.pausedOnTabReturn = value.state !== 1;
      if (value.videoId && [0, 1, 2, 5].includes(value.state)) {
        state.videoTime = value.time; state.youtubeIndex = value.index; state.youtubeVideoId = value.videoId;
      }
      if (value.title && owner.file.name !== value.title) { owner.file.name = value.title; syncFilenameDisplays(owner); window.CVWorkspace.render(); }
      // Record a link only after real playback starts, so failed or unplayable
      // entries never reach the Recent panel.
      if (value.state === 1 && !owner.recentRecorded) {
        const url = window.CVYouTubeSource.copyUrl(owner);
        const playlist = isPlaylist();
        const label = playlist ? '' : (value.title || '');
        if (url && (playlist || label)) {
          owner.recentRecorded = true;
          if (typeof window.pushRecentFile === 'function') window.pushRecentFile(url, label ? { label } : undefined);
          // Playlist iframes only report the current video title, so ask
          // oEmbed for the playlist's own title and replace the generic label
          // once it arrives. The entry is already stored if metadata fails.
          if (playlist && typeof window.setRecentLabel === 'function' &&
              window.electronAPI?.youtube?.metadata) {
            window.electronAPI.youtube.metadata(url).then(meta => {
              if (meta?.ok && meta.title) window.setRecentLabel(url, meta.title);
            }).catch(() => {});
          }
        }
      }
      window.CVWorkspace.changed();
    }
    if (value.dropped > 0 && owner && !owner.youtubeQueueWarned) {
      owner.youtubeQueueWarned = true;
      showToast(text('youtube_commands_dropped'), 'warning');
    }
    if (onReady && (value.ready || value.error)) { const done = onReady; onReady = null; done(); }
    status();
  }
  function openDialog() {
    // canSwitch (not isEditing) so a plain crop yields instead of blocking;
    // reopening the modal itself skips the guard entirely (no stray toast).
    const reopening = $('modal-youtube').classList.contains('active');
    if (!reopening && !window.CVWorkspace.canSwitch()) return;
    hideInterfaceMenus();
    $('youtube-url-error').hidden = true;
    $('youtube-autoplay').checked = state.settings.app.videoAutoplay !== false;
    openModal('modal-youtube');
    setTimeout(() => { $('youtube-url').focus(); $('youtube-url').select(); }, 0); resize();
  }
  // Open a validated link directly (no dialog). Used by the welcome Paste
  // affordance when the clipboard holds a YouTube URL instead of an image.
  async function openUrl(value) {
    const v = String(value || '').trim();
    if (!window.CVYouTubeSource.parse(v)) return false;
    await window.CVWorkspace.openYouTube(v);
    return true;
  }
  function initialize() {
    for (const [target, source] of [['previous', 'video-prev'], ['next', 'video-next'],
      ['loop', 'video-loop'], ['repeat', 'video-loop'], ['fullscreen', 'video-fullscreen'], ['import', 'video-open'],
      ['copy-current', 'youtube-copy'], ['copy-list', 'youtube-copy'], ['external', 'youtube-browser']]) {
      const icon = $(source).querySelector('svg').cloneNode(true);
      const button = $('youtube-' + target);
      if (button.closest('#video-menu')) icon.classList.add('menu-ico');
      button.prepend(icon);
    }
    localize();
    window.electronAPI.youtube.onState(receive);
    new ResizeObserver(resize).observe($('youtube-slot'));
    new MutationObserver(() => syncResize()).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class', 'hidden'] });
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', () => syncResize());
    $('video-youtube').addEventListener('click', () => { window.CVVideo.closeMenu(); openDialog(); });
    $('youtube-form').addEventListener('submit', async event => {
      event.preventDefault();
      const value = $('youtube-url').value.trim();
      if (!window.CVYouTubeSource.parse(value)) { $('youtube-url-error').textContent = text('youtube_invalid_url'); $('youtube-url-error').hidden = false; return; }
      state.settings.app.videoAutoplay = $('youtube-autoplay').checked;
      window.electronAPI.saveSettings(state.settings.app);
      closeModal('modal-youtube');
      await window.CVWorkspace.openYouTube(value);
    });
    $('youtube-previous').addEventListener('click', () => command('previous'));
    $('youtube-next').addEventListener('click', () => command('next'));
    $('youtube-loop').addEventListener('click', () => {
      const enabled = $('youtube-loop').getAttribute('aria-pressed') !== 'true';
      $('youtube-loop').setAttribute('aria-pressed', String(enabled));
      $('youtube-repeat').setAttribute('aria-checked', String(enabled));
      command('loop', { enabled });
    });
    $('youtube-repeat').addEventListener('click', () => $('youtube-loop').click());
    $('youtube-links').addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      window.CVVideo.closeMenu(true);
      if (button.id === 'youtube-external') $('youtube-browser').click();
      else void copyLink(button.id === 'youtube-copy-current');
    });
    $('youtube-copy').addEventListener('click', () => void copyLink());
    $('youtube-retry').addEventListener('click', () => { if (owner) void window.CVWorkspace.activate(window.CVWorkspace.model.activeId, { force: true }); });
    $('youtube-import').addEventListener('click', () => { window.CVVideo.closeMenu(); void openImageDialog(); });
    $('youtube-browser').addEventListener('click', () => {
      if (!owner) return;
      const url = window.CVYouTubeSource.externalUrl(owner, { videoId: info?.videoId, time: info?.time });
      if (url) void window.electronAPI.openExternal(url);
    });
    $('youtube-fullscreen').addEventListener('click', toggleFullscreen);
  }
  return { active, load, unload, resize, command, copyLink, isPlaylist, openDialog, openUrl, initialize, localize, get info() { return info; } };
})();
