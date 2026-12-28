'use strict';
// Runs only in the isolated player view. All media stays in YouTube's iframe.
(() => {
  let player = null, options = null, timer = null, ready = false, mediaReady = false, selected = false, lastError = null;
  const pending = [];
  let droppedCommands = 0;
  let initialSeek = false, initialVideoId = '', awaitingVideoId = '';
  function markReady(state) {
    if (options.playlistId && !selected) return;
    if (![0, 1, 2, 5].includes(state)) return;
    const id = player.getVideoData()?.video_id;
    if (!id || (awaitingVideoId && awaitingVideoId !== id)) return;
    awaitingVideoId = '';
    mediaReady = true;
  }
  const report = value => window.youtubeHost.report(value);
  function flushPending() {
    if (!ready || !player || !mediaReady) return;
    for (const command of pending.splice(0)) control(command);
  }
  function snapshot() {
    if (!ready || !player) return;
    const video = player.getVideoData();
    const dropped = droppedCommands;
    droppedCommands = 0;
    report({ ready: mediaReady && player.getPlayerState() !== -1, error: lastError,
      muted: typeof player.isMuted === 'function' ? player.isMuted() : false,
      title: video?.title || '', videoId: video?.video_id || '',
      time: player.getCurrentTime() || 0, duration: player.getDuration() || 0,
      rate: typeof player.getPlaybackRate === 'function' ? player.getPlaybackRate() || 1 : 1,
      volume: typeof player.getVolume === 'function' ? player.getVolume() : 100,
      state: player.getPlayerState(), index: player.getPlaylistIndex(), count: player.getPlaylist()?.length || 0,
      dropped });
  }
  function select() {
    // Wait for the initial cue to settle before selecting a different item.
    // Issuing a cue inside its state callback can leave the first video's
    // metadata paired with the requested index.
    if (selected || !options?.playlistId || ![1, 2, 5].includes(player.getPlayerState())) return false;
    const ids = player.getPlaylist() || [];
    if (!ids.length) return false;
    selected = true;
    const found = options.videoId ? ids.indexOf(options.videoId) : -1;
    const index = found >= 0 ? found : Math.min(options.index || 0, ids.length - 1);
    initialVideoId = ids[index];
    awaitingVideoId = initialVideoId;
    // Keep the playlist YouTube already resolved. Re-fetching a channel
    // playlist by ID at a non-zero index can yield a cued but empty list.
    if (options.autoplay) player.playVideoAt(index);
    else if (index !== player.getPlaylistIndex()) player.cuePlaylist(ids, index, options.startSeconds || 0);
    else return false;
    return true;
  }
  // The API names the iframe "YouTube video player", which shows a native hover
  // tooltip. Drop it and keep a localized, screen-reader-only accessible name.
  function labelFrame() {
    const frame = player.getIframe();
    if (!frame) return;
    frame.removeAttribute('title');
    frame.setAttribute('aria-label', options.playerLabel || 'YouTube player');
  }
  function create() {
    if (!options || !window.YT?.Player || player) return;
    const vars = { controls: 1, autoplay: 0, playsinline: 1, rel: 0, hl: options.language, fs: 1 };
    if (['https:', 'http:'].includes(location.protocol)) vars.origin = location.origin;
    player = new window.YT.Player('player', { width: '100%', height: '100%', host: 'https://www.youtube-nocookie.com',
      playerVars: vars, events: {
        onReady: () => {
          ready = true;
          if (Number.isFinite(options.rate)) player.setPlaybackRate(Math.max(0.25, Math.min(3, options.rate)));
          if (Number.isFinite(options.volume)) player.setVolume(Math.max(0, Math.min(100, options.volume * 100)));
          if (options.muted === true || options.volume === 0) player.mute();
          else if (options.muted === false) player.unMute();
          const item = { videoId: options.videoId, startSeconds: options.startSeconds || 0 };
          if (options.playlistId) {
            player.cuePlaylist({ list: options.playlistId, listType: 'playlist', index: 0,
              startSeconds: options.index ? 0 : options.startSeconds || 0 });
          } else if (options.autoplay) player.loadVideoById(item); else player.cueVideoById(item);
          clearTimeout(timer); timer = setInterval(() => {
            if (select()) mediaReady = false;
            // Re-cueing an already selected item need not produce a new state
            // event. Poll the actual state too, so restored playlists settle.
            else markReady(player.getPlayerState());
            snapshot();
            flushPending();
          }, 1000);
          snapshot();
          flushPending();
        },
        onStateChange: event => {
          markReady(event.data);
          if (event.data === 1) lastError = null;
          if (event.data === 1 && initialSeek) {
            initialSeek = false;
            if (player.getVideoData()?.video_id === initialVideoId && Math.abs(player.getCurrentTime() - options.startSeconds) > 1) player.seekTo(options.startSeconds, true);
          }
          snapshot();
          flushPending();
        },
        onError: event => { lastError = Number(event.data) || 'playback'; report({ error: lastError }); },
        onAutoplayBlocked: () => { mediaReady = true; report({ blocked: true }); snapshot(); flushPending(); }
      } });
    labelFrame();
  }
  window.onYouTubeIframeAPIReady = create;
  window.youtubeHost.onLoad(value => {
    options = value;
    initialSeek = value.startSeconds > 0;
    initialVideoId = value.videoId || '';
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => report({ error: 'network' });
    document.head.append(script);
    timer = setTimeout(() => report({ error: 'network' }), 25000);
    create();
  });
  function control(command) {
    if (!ready || !player || !mediaReady) { if (pending.length < 10) pending.push(command); else droppedCommands += 1; return; }
    switch (command.action) {
      case 'toggle': if (player.getPlayerState() === 1) player.pauseVideo(); else player.playVideo(); break;
      case 'pause': player.pauseVideo(); break;
      case 'seek': player.seekTo(Math.max(0, player.getCurrentTime() + command.seconds), true); break;
      case 'mute': if (player.isMuted()) player.unMute(); else player.mute(); break;
      case 'muted': if (command.muted) player.mute(); else player.unMute(); break;
      case 'rate': player.setPlaybackRate(Math.max(0.25, Math.min(3, Number(command.rate) || 1))); break;
      case 'volume': {
        const volume = Math.max(0, Math.min(1, Number(command.volume) || 0));
        player.setVolume(volume * 100);
        if (volume === 0) player.mute(); else player.unMute();
        break;
      }
      case 'next': player.nextVideo(); break;
      case 'previous': player.previousVideo(); break;
      case 'loop': player.setLoop(!!command.enabled); break;
    }
    snapshot();
  }
  window.youtubeHost.onCommand(control);
  window.addEventListener('offline', () => report({ error: 'network' }));
})();
