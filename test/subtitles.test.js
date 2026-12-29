'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { EventEmitter } = require('node:events');
const {
  convertSubtitle, discoverSubtitles, discoverEmbeddedSubtitles, parseFfmpegSubtitleStreams,
  normalizeEmbeddedLanguage, sidecarLabel, sidecarLanguage, matchesSidecar
} = require('../lib/subtitles');
const { cleanView, TabModel } = require('../js/tab-model');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

function createSpawnMock(calls, getCue, delayMs = 0) {
  return (_binary, args) => {
    calls.push(args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    const emit = () => {
      if (!args.includes('-map')) {
        child.stderr.emit('data', Buffer.from('  Stream #0:1(spa): Subtitle: subrip\n'));
        child.emit('close', 1);
        return;
      }
      child.stdout.emit('data', Buffer.from(`WEBVTT\n\n00:00.000 --> 00:02.000\n${getCue()}\n`));
      child.emit('close', 0);
    };
    if (delayMs) setTimeout(emit, delayMs);
    else Promise.resolve().then(emit);
    return child;
  };
}

describe('subtitle conversion and discovery', () => {
  it('converts SubRip cues into WebVTT with dotted timestamps', () => {
    const srt = '\uFEFF1\r\n00:00:01,000 --> 00:00:04,250\r\nHello\r\n\r\n2\r\n01:02:03,500 --> 01:02:05,000\r\n<i>World</i>\r\n';
    const vtt = convertSubtitle(srt, '.srt');
    assert.match(vtt, /^WEBVTT\n\n/);
    assert.match(vtt, /00:00:01\.000 --> 00:00:04\.250\nHello/);
    assert.match(vtt, /01:02:03\.500 --> 01:02:05\.000\n<i>World<\/i>/);
    assert.doesNotMatch(vtt, /^\d+\s*$/m, 'numeric SubRip cue ids are removed');
    assert.doesNotMatch(vtt, /\r/);
  });

  it('preserves WebVTT and adds a missing header', () => {
    const complete = 'WEBVTT\n\n00:00.000 --> 00:02.000\nReady\n';
    assert.equal(convertSubtitle(complete, '.vtt'), complete);
    assert.match(convertSubtitle('00:00.000 --> 00:02.000\nReady\n', '.vtt'), /^WEBVTT\n\n/);
  });

  it('matches only sidecars with the same base and a separator', () => {
    assert.equal(matchesSidecar('movie.srt', 'movie'), true);
    assert.equal(matchesSidecar('movie.en.vtt', 'movie'), true);
    assert.equal(matchesSidecar('movie - forced.srt', 'movie'), true);
    assert.equal(matchesSidecar('movie2.srt', 'movie'), false);
    assert.equal(matchesSidecar('other.srt', 'movie'), false);
    assert.equal(matchesSidecar('movie.txt', 'movie'), false);
  });

  it('derives readable labels and language hints', () => {
    assert.equal(sidecarLabel('movie.es.srt', 'movie'), 'es');
    assert.equal(sidecarLabel('movie.srt', 'movie'), 'movie');
    assert.equal(sidecarLanguage('forced en'), 'en');
    assert.equal(sidecarLanguage('es-ES'), 'es-ES');
    assert.equal(sidecarLanguage('forced'), '');
  });

  it('parses embedded subtitle metadata and extracts WebVTT through ffmpeg', async () => {
    const stderr = [
      "  Stream #0:0: Video: h264 (High), yuv420p, 320x180",
      "  Stream #0:1[0x2](spa): Subtitle: mov_text (tx3g), 0 kb/s",
      '    Metadata:',
      '      title           : Español incrustado',
      '  Stream #0:2(eng): Subtitle: subrip',
      '    Metadata:',
      '      title           : English embedded',
      '  Stream #0:3: Subtitle: hdmv_pgs_subtitle'
    ].join('\n');
    assert.deepEqual(parseFfmpegSubtitleStreams(stderr), [
      { index: 0, language: 'es', codec: 'mov_text', title: 'Español incrustado' },
      { index: 1, language: 'en', codec: 'subrip', title: 'English embedded' },
      { index: 2, language: '', codec: 'hdmv_pgs_subtitle', title: '' }
    ]);
    assert.equal(normalizeEmbeddedLanguage('spa'), 'es');
    assert.equal(normalizeEmbeddedLanguage('und'), '');
    assert.equal(normalizeEmbeddedLanguage('jpn'), 'jpn');

    const calls = [];
    const spawn = (_binary, args) => {
      calls.push(args);
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      Promise.resolve().then(() => {
        if (!args.includes('-map')) {
          child.stderr.emit('data', Buffer.from(stderr));
          child.emit('close', 1);
        } else if (args[args.indexOf('-map') + 1] === '0:s:0') {
          child.stdout.emit('data', Buffer.from('WEBVTT\n\n00:00.000 --> 00:02.000\nHola incrustado\n'));
          child.emit('close', 0);
        } else {
          child.stdout.emit('data', Buffer.from('WEBVTT\n\n00:00.000 --> 00:02.000\nHello embedded\n'));
          child.emit('close', 0);
        }
      });
      return child;
    };
    const found = await discoverEmbeddedSubtitles('/tmp/movie.mkv', { binary: 'ffmpeg', spawn });
    assert.deepEqual(found.map(item => ({ key: item.key, label: item.label, language: item.language })), [
      { key: 'embedded:0', label: 'Español incrustado', language: 'es' },
      { key: 'embedded:1', label: 'English embedded', language: 'en' }
    ]);
    assert.match(found[0].content, /00:00\.000 --> 00:02\.000\nHola incrustado/);
    assert.match(found[1].content, /Hello embedded/);
    assert.equal(calls.length, 3, 'one probe plus one extraction per text subtitle stream');
    assert.ok(calls.slice(1).every(args => args.includes('-protocol_whitelist') && args.includes('file,pipe')));
    assert.ok(calls.slice(1).every(args => !args.includes('0:s:2')), 'bitmap subtitle streams are skipped');
  });

  it('caches embedded subtitle discovery per file until size or mtime changes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-subs-cache-'));
    try {
      const video = path.join(dir, 'clip.mkv');
      fs.writeFileSync(video, 'v1');
      const calls = [];
      let cue = 'Primera';
      const spawn = createSpawnMock(calls, () => cue);
      const first = await discoverEmbeddedSubtitles(video, { binary: 'ffmpeg', spawn });
      assert.equal(calls.length, 2, 'first discovery probes and extracts once');
      assert.match(first[0].content, /Primera/);
      const second = await discoverEmbeddedSubtitles(video, { binary: 'ffmpeg', spawn });
      assert.equal(calls.length, 2, 'unchanged file reuses cached tracks');
      assert.deepEqual(second, first);
      assert.notEqual(second, first);
      assert.notEqual(second[0], first[0]);

      const touched = new Date(Date.now() + 5000);
      fs.utimesSync(video, touched, touched);
      cue = 'Tras tocar la fecha';
      const third = await discoverEmbeddedSubtitles(video, { binary: 'ffmpeg', spawn });
      assert.equal(calls.length, 4, 'mtime change reprobes and extracts');
      assert.match(third[0].content, /Tras tocar la fecha/);

      fs.writeFileSync(video, 'longer file content');
      const resized = new Date(Date.now() + 10000);
      fs.utimesSync(video, resized, resized);
      cue = 'Tras cambiar el tamano';
      const fourth = await discoverEmbeddedSubtitles(video, { binary: 'ffmpeg', spawn });
      assert.equal(calls.length, 6, 'size change reprobes and extracts');
      assert.match(fourth[0].content, /Tras cambiar el tamano/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('shares an in-flight extraction between concurrent requests', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-subs-pending-'));
    try {
      const video = path.join(dir, 'clip.mkv');
      fs.writeFileSync(video, 'video');
      const calls = [];
      const spawn = createSpawnMock(calls, () => 'Compartida', 5);
      const [first, second] = await Promise.all([
        discoverEmbeddedSubtitles(video, { binary: 'ffmpeg', spawn }),
        discoverEmbeddedSubtitles(video, { binary: 'ffmpeg', spawn })
      ]);
      assert.equal(calls.length, 2, 'concurrent calls share one probe and extraction');
      assert.deepEqual(first, second);
      assert.notEqual(first, second);
      assert.match(first[0].content, /Compartida/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('discovers sidecars near a video and ignores unrelated files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-subs-'));
    try {
      const video = path.join(dir, 'clip.mp4');
      fs.writeFileSync(video, 'fake');
      fs.writeFileSync(path.join(dir, 'clip.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHola\n');
      fs.writeFileSync(path.join(dir, 'clip.en.vtt'), 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n');
      fs.writeFileSync(path.join(dir, 'clip2.srt'), '1\n00:00:01,000 --> 00:00:02,000\nNope\n');
      fs.writeFileSync(path.join(dir, 'other.srt'), '1\n00:00:01,000 --> 00:00:02,000\nNope\n');
      const found = await discoverSubtitles(video);
      assert.deepEqual(found.map(item => item.name), ['clip.en.vtt', 'clip.srt']);
      assert.deepEqual(found.map(item => item.key), ['sidecar:clip.en.vtt', 'sidecar:clip.srt']);
      assert.equal(found[0].language, 'en');
      assert.match(found[1].content, /^WEBVTT\n\n/);
      assert.match(found[1].content, /00:00:01\.000 --> 00:00:02\.000\nHola/);
      assert.deepEqual(await discoverSubtitles(path.join(dir, 'missing.mp4')), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('subtitle selection persistence', () => {
  it('sanitizes videoSubtitle in the shared view model', () => {
    assert.equal(cleanView({}).videoSubtitle, 'off');
    assert.equal(cleanView({ videoSubtitle: 'sidecar:clip.en.vtt' }).videoSubtitle, 'sidecar:clip.en.vtt');
    assert.equal(cleanView({ videoSubtitle: 'embedded:0' }).videoSubtitle, 'embedded:0');
    for (const bad of ['', 'sidecar:', '../outside.srt', 'sidecar:a\nb', 'other', 12, null]) {
      assert.equal(cleanView({ videoSubtitle: bad }).videoSubtitle, 'off', `reject ${JSON.stringify(bad)}`);
    }
    const model = new TabModel();
    const tab = model.open({ file: { name: 'clip.mp4', path: 'C:/video/clip.mp4' } }, { view: { videoSubtitle: 'sidecar:clip.es.srt' } });
    assert.equal(model.snapshot().tabs[0].view.videoSubtitle, 'sidecar:clip.es.srt');
    assert.equal(tab.view.videoSubtitle, 'sidecar:clip.es.srt');
  });

  it('wires discovery through a sender-checked IPC and the shared select', () => {
    const main = read('main.js');
    const preload = read('preload.js');
    const html = read('CyberViewer.html');
    const player = read('js/video-player.js');
    const app = read('js/app.js');
    assert.match(main, /ipcMain\.handle\('get-subtitles', async \(event, filePath\) => \{\s*if \(!isMainRenderer\(event\) \|\| typeof filePath !== 'string'\) return \[\];/);
    assert.match(main, /if \(!isVideoPath\(abs\)\) return \[\];\s*return await discoverSubtitles\(abs, \{ includeEmbedded: true \}\);/);
    assert.match(preload, /getSubtitles: \(path\) => ipcRenderer\.invoke\('get-subtitles', path\)/);
    assert.match(html, /id="video-subtitle-row"[\s\S]*?<select id="video-subtitle" class="cfg-select" data-i18n-aria="video_subtitles"/);
    assert.match(html, /<option value="off" data-i18n="video_subtitles_off">/);
    assert.match(player, /window\.electronAPI\?\.getSubtitles\?\.\(image\.file\.path\)/);
    assert.match(player, /trackElement\.kind = 'subtitles'/);
    assert.match(player, /const extractedEmbedded = items\.some\(item =>[\s\S]*?item\.key\.startsWith\('embedded:'\)/);
    assert.match(player, /if \(!extractedEmbedded\) \{/);
    assert.match(player, /if \(item\.track\) item\.track\.mode = active \? 'showing' : 'disabled'/);
    assert.match(player, /element\.textTracks\.addEventListener\('change', \(\) => \{[\s\S]*?const mode = item === selected \? 'showing' : 'disabled';/);
    assert.match(player, /state\.videoSubtitle = window\.CVWorkspace\.viewFor\(image\)\?\.videoSubtitle \?\? image\.videoSubtitle \?\? 'off'/);
    assert.match(app, /videoSubtitle: 'off',/);
    for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      const catalog = JSON.parse(read(`i18n/locales/${code}.json`));
      assert.ok(catalog.ui.video_subtitles && catalog.ui.video_subtitles_off, `${code} subtitle labels`);
    }
  });
});
