'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function restorePlaylist(autoplay = false) {
  const cues = [], calls = {};
  let ids = [], index = -1;
  const player = {
    getIframe: () => null,
    getPlaylist: () => ids,
    getPlaylistIndex: () => index,
    getPlayerState: () => index < 0 ? -1 : 5,
    getVideoData: () => ({ video_id: ids[index] }),
    isMuted: () => false, getCurrentTime: () => 0, getDuration: () => 0,
    cuePlaylist(list, position, time) {
      if (Array.isArray(list)) cues.push({ ids: list, index: position, time });
      else cues.push({ list: list.list, index: list.index, time: list.startSeconds });
    },
    playVideoAt(position) { cues.push({ play: position }); }
  };
  const window = {
    youtubeHost: { onLoad(fn) { calls.load = fn; }, onCommand() {}, report(value) { calls.last = value; } },
    YT: { Player: function (_, options) { calls.events = options.events; return player; } },
    addEventListener() {}
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/youtube-embed'), 'utf8'), {
    window, location: { protocol: 'file:' },
    document: { createElement: () => ({}), head: { append() {} } },
    setTimeout() {},
    clearTimeout() {}, setInterval(fn) { calls.poll = fn; }
  });
  calls.load({ playlistId: 'list', index: 1, videoId: 'second', startSeconds: 17, autoplay });
  calls.events.onReady();
  return { cues, calls, receive(list, current) { ids = list; index = current; calls.poll(); } };
}

it('restores a paused playlist by video ID and time without fetching the list twice', () => {
  const { cues, receive, calls } = restorePlaylist();
  const ids = ['first', 'new', 'second'];
  receive(ids, 0);
  receive(ids, 0);
  assert.equal(calls.last.ready, false, 'ignore the stale cue for the first item');
  receive(ids, 2);
  assert.equal(calls.last.ready, true);
  receive([], -1);
  assert.equal(calls.last.ready, false, 'an unstarted player is not ready');
  assert.deepEqual(cues, [{ list: 'list', index: 0, time: 0 }, { ids, index: 2, time: 17 }]);
});

it('starts the saved item on the resolved list only when playback was active', () => {
  const { cues, receive } = restorePlaylist(true);
  receive([], -1);
  receive(['first', 'second'], 0);
  receive(['first', 'second'], 1);
  assert.deepEqual(cues, [{ list: 'list', index: 0, time: 0 }, { play: 1 }]);
});

it('keeps the selected item paused when it already matches the requested video', () => {
  const { cues, receive } = restorePlaylist();
  receive(['first', 'second'], 1);
  assert.equal(cues.length, 1);
});
