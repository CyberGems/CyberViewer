'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-subtitle-test-'));
  const ffmpeg = require('ffmpeg-static');
  const srt = (file, text) => fs.writeFileSync(path.join(dir, file), `1\n00:00:00,000 --> 00:00:02,000\n${text}\n`);
  const encode = args => {
    const result = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args], { encoding: 'utf8', windowsHide: true });
    if (result.status === 0) return;
    console.error(result.stderr || result.error || 'Exit code: ' + result.status);
    console.error('Subtitle test data: ' + dir);
    process.exit(1);
  };
  const pgsSegment = (pts, type, payload) => {
    const header = Buffer.alloc(13);
    header.write('PG', 0, 'ascii');
    header.writeUInt32BE(pts >>> 0, 2);
    header.writeUInt32BE(0, 6);
    header[10] = type;
    header.writeUInt16BE(payload.length, 11);
    return Buffer.concat([header, payload]);
  };
  const writePgsFixture = file => {
    const pcs = Buffer.alloc(19);
    pcs.writeUInt16BE(320, 0);
    pcs.writeUInt16BE(180, 2);
    pcs[4] = 0x10; // 23.976 fps display rate code.
    pcs[7] = 0x80; // Epoch start composition state.
    pcs[10] = 1; // One composition object.
    pcs.writeUInt16BE(0, 11); // Object id.
    pcs.writeUInt16BE(20, 15);
    pcs.writeUInt16BE(20, 17);
    const palette = Buffer.from([0, 0, 0, 0, 128, 128, 128, 0, 1, 235, 128, 128, 255]);
    const window = Buffer.from([1, 0, 0, 0, 0, 0, 0, 100, 0, 40]);
    const object = Buffer.from([0, 0, 0, 0xC0, 0, 1, 0, 1, 0x01, 0x01, 0x00]);
    // Minimal display set so FFmpeg exposes the stream as hdmv_pgs_subtitle.
    fs.writeFileSync(file, Buffer.concat([
      pgsSegment(0, 0x16, pcs),
      pgsSegment(0, 0x17, window),
      pgsSegment(0, 0x14, palette),
      pgsSegment(0, 0x15, object),
      pgsSegment(0, 0x80, Buffer.alloc(0))
    ]));
  };
  srt('embedded-es.srt', 'Hola incrustado');
  srt('embedded-en.srt', 'Hello embedded');
  srt('mp4-source.srt', 'Hola MP4');
  writePgsFixture(path.join(dir, 'bitmap.sup'));
  encode([
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:d=2',
    '-i', path.join(dir, 'embedded-es.srt'),
    '-i', path.join(dir, 'embedded-en.srt'),
    '-f', 'sup', '-i', path.join(dir, 'bitmap.sup'),
    '-t', '2', '-map', '0:v:0', '-map', '1:s:0', '-map', '2:s:0', '-map', '3:s:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:s:0', 'srt', '-c:s:1', 'srt', '-c:s:2', 'copy',
    '-metadata:s:s:0', 'language=spa', '-metadata:s:s:0', 'title=Spanish embedded',
    '-metadata:s:s:1', 'language=eng', '-metadata:s:s:1', 'title=English embedded',
    '-metadata:s:s:2', 'language=fra', '-metadata:s:s:2', 'title=Bitmap PGS',
    path.join(dir, 'sample.mkv')
  ]);
  const sampleProbe = spawnSync(ffmpeg, ['-hide_banner', '-i', path.join(dir, 'sample.mkv')], {
    encoding: 'utf8', windowsHide: true
  });
  assert.match(sampleProbe.stderr, /Subtitle: hdmv_pgs_subtitle/,
    'MKV fixture includes a real bitmap subtitle stream');
  encode([
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:d=2',
    '-i', path.join(dir, 'mp4-source.srt'),
    '-t', '2', '-map', '0:v:0', '-map', '1:s:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:s', 'mov_text',
    '-metadata:s:s:0', 'language=spa', path.join(dir, 'movie.mp4')
  ]);
  fs.writeFileSync(path.join(dir, 'webm-source.vtt'),
    'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello WebM\n');
  encode([
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:d=2',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
    '-i', path.join(dir, 'webm-source.vtt'),
    '-t', '2', '-map', '0:v:0', '-map', '1:a:0', '-map', '2:s:0',
    '-c:v', 'libvpx', '-b:v', '200k', '-c:a', 'libvorbis', '-c:s', 'webvtt',
    '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=English WebM',
    '-f', 'webm', path.join(dir, 'movie.webm')
  ]);
  srt('sample.fr.srt', 'Bonjour latéral');
  fs.writeFileSync(path.join(dir, 'sample.it.vtt'),
    'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nCiao laterale\n');
  fs.writeFileSync(path.join(dir, 'sample.pt.srt'),
    Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nOlá ação: \x80 5\n', 'latin1'));
  fs.writeFileSync(path.join(dir, 'sample.de.ass'), [
    '[Script Info]', 'ScriptType: v4.00+', '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,Hallo ASS\\Nzweite Zeile'
  ].join('\n'));

  const electron = require('electron');
  for (const phase of ['initial', 'restore']) {
    const env = { ...process.env, CV_SUBTITLE_TEST_DIR: dir, CV_SUBTITLE_TEST_PHASE: phase };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = spawnSync(electron, [__filename], {
      env, stdio: 'inherit', windowsHide: true, timeout: 120000
    });
    if (result.error || result.status !== 0) {
      console.error(result.error || 'Exit code: ' + result.status);
      console.error('Subtitle test data: ' + dir);
      process.exit(1);
    }
  }
  console.log('Subtitle test data and screenshots: ' + dir);
} else {
  const { app, BrowserWindow } = require('electron');
  const dir = process.env.CV_SUBTITLE_TEST_DIR;
  const phase = process.env.CV_SUBTITLE_TEST_PHASE;
  if (!dir || !path.basename(dir).startsWith('cyberviewer-subtitle-test-')) {
    throw new Error('Isolated test directory required');
  }
  app.setPath('userData', dir);
  process.argv.push('--startup');
  if (phase === 'initial') {
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
      app: {
        language: 'es', restoreSession: true, closeChoiceMade: true, closeToTray: false,
        checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false,
        videoAutoplay: false, autoBackup: { enabled: false }
      },
      window: { width: 1100, height: 800, maximized: false }
    }));
  }
  require(path.join(ROOT, 'main.js'));

  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(check, label, timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await check()) return;
      await delay(50);
    }
    throw new Error('Timed out: ' + label);
  }
  const watchdog = setTimeout(() => { console.error('Subtitle smoke timeout'); app.exit(2); }, 120000);

  app.whenReady().then(async () => {
    let win;
    await until(() => (win = BrowserWindow.getAllWindows().find(item =>
      item.webContents.getURL().includes('CyberViewer.html'))), 'main window');
    const errors = [];
    win.webContents.on('console-message', event => {
      if (event.level === 'error') errors.push(event.message);
    });
    const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
    await until(() => evaluate('return window.CVWorkspace?.ready;'), 'workspace ready');
    const openVideo = async name => {
      await evaluate('await openImagePath(' + JSON.stringify(path.join(dir, name)) + ');');
      await until(() => evaluate(`const v=window.CVVideo.element;
        return !state.transitioning && v.readyState >= 2 && v.videoWidth === 320 &&
          state.images[state.current]?.file?.name === ${JSON.stringify(name)};`), name + ' video ready', 25000);
      await until(() => evaluate("return !$('video-subtitle-row').hidden;"), name + ' subtitle row');
    };
    const optionsNow = () => evaluate("return [...$('video-subtitle').options].map(o=>({value:o.value,text:o.textContent}));");
    if (phase === 'initial') {
      await openVideo('sample.mkv');
    } else {
      await until(() => evaluate(`const v=window.CVVideo.element;
        return !state.transitioning && v.readyState >= 2 && v.videoWidth === 320 &&
          state.images[state.current]?.file?.name === 'sample.mkv';`), 'video ready', 25000);
      await until(() => evaluate("return !$('video-subtitle-row').hidden;"), 'subtitle row');
    }
    const mkvTab = await evaluate('return window.CVWorkspace.model.activeId;');
    const options = await optionsNow();
    // The MKV also carries a PGS bitmap track; only its two text tracks are offered.
    assert.deepEqual(options, [
      { value: 'off', text: 'Desactivados' },
      { value: 'sidecar:sample.de.ass', text: 'Alemán' },
      { value: 'sidecar:sample.fr.srt', text: 'Francés' },
      { value: 'sidecar:sample.it.vtt', text: 'Italiano' },
      { value: 'sidecar:sample.pt.srt', text: 'Portugués' },
      { value: 'embedded:0', text: 'Spanish embedded' },
      { value: 'embedded:1', text: 'English embedded' }
    ]);
    assert.equal(await evaluate("return $('main-video').querySelectorAll('track').length;"), 6);
    assert.ok(await evaluate("return [...$('main-video').querySelectorAll('track')].every(t=>t.src.startsWith('blob:'));"));
    assert.equal(await evaluate("return $('video-subtitle-note').hidden;"), false);
    assert.equal(await evaluate("return $('video-subtitle-note').textContent;"),
      'Este vídeo también tiene subtítulos basados en imagen, que no se pueden mostrar.');

    const selectSubtitle = async key => {
      await evaluate("const s=$('video-subtitle'); s.value=" + JSON.stringify(key) +
        "; s.dispatchEvent(new Event('change',{bubbles:true}));");
      await until(() => evaluate(`const selected=[...$('main-video').textTracks].filter(t=>t.mode==='showing');
        const track=selected[0];
        return selected.length===1 && track && track.cues && [...track.cues].length > 0 &&
          [...track.cues].every(cue => cue.text.trim().length > 0);`), 'cues for ' + key);
    };
    const cueText = () => evaluate(`const track=[...$('main-video').textTracks].find(t=>t.mode==='showing');
      return {label:track.label,language:track.language,cues:track.cues?[...track.cues].map(c=>c.text):[]};`);

    if (phase === 'restore') {
      await until(() => evaluate(`const s=$('video-subtitle');
        const showing=[...$('main-video').textTracks].filter(t=>t.mode==='showing');
        const track=showing[0];
        return s.value==='embedded:0' && state.videoSubtitle==='embedded:0' &&
          showing.length===1 && track.cues && [...track.cues].some(cue=>cue.text.includes('Hola incrustado'));`),
      'restored embedded subtitle');
      const shown = await cueText();
      assert.deepEqual(shown, { label: 'Spanish embedded', language: 'es', cues: ['Hola incrustado'] });
      console.log('PASS embedded subtitle selection and cues restored after relaunch');
    } else {
      await selectSubtitle('embedded:0');
      let shown = await cueText();
      assert.deepEqual(shown, { label: 'Spanish embedded', language: 'es', cues: ['Hola incrustado'] });
      assert.equal(await evaluate('return state.videoSubtitle;'), 'embedded:0');

      await selectSubtitle('embedded:1');
      shown = await cueText();
      assert.deepEqual(shown, { label: 'English embedded', language: 'en', cues: ['Hello embedded'] });
      assert.deepEqual(await evaluate("return [...$('main-video').textTracks].map(t=>t.mode);"),
        ['disabled', 'disabled', 'disabled', 'disabled', 'disabled', 'showing']);

      await selectSubtitle('sidecar:sample.fr.srt');
      shown = await cueText();
      assert.deepEqual(shown, { label: 'Francés', language: 'fr', cues: ['Bonjour latéral'] });

      await selectSubtitle('sidecar:sample.it.vtt');
      shown = await cueText();
      assert.deepEqual(shown, { label: 'Italiano', language: 'it', cues: ['Ciao laterale'] });

      await selectSubtitle('sidecar:sample.pt.srt');
      shown = await cueText();
      assert.deepEqual(shown, { label: 'Portugués', language: 'pt', cues: ['Olá ação: € 5'] });

      await selectSubtitle('sidecar:sample.de.ass');
      shown = await cueText();
      assert.deepEqual(shown, { label: 'Alemán', language: 'de', cues: ['Hallo ASS\nzweite Zeile'] });

      const appearance = await evaluate(`
        state.settings.app.subtitleTextSize = 'large';
        state.settings.app.subtitleTextColor = 'yellow';
        state.settings.app.subtitleBackgroundOpacity = 40;
        applySettings();
        const root = document.documentElement;
        const applied = {
          size: root.getAttribute('data-subtitle-size'),
          color: root.getAttribute('data-subtitle-color'),
          style: document.getElementById('cv-subtitle-appearance')?.textContent || ''
        };
        openConfig();
        const controls = {
          size: $('cfg-subtitle-size').value,
          color: $('cfg-subtitle-color').value,
          opacity: $('cfg-subtitle-opacity').value,
          output: $('cfg-subtitle-opacity-val').textContent
        };
        closeModal('modal-config');
        state.settings.app.subtitleTextSize = 'medium';
        state.settings.app.subtitleTextColor = 'white';
        state.settings.app.subtitleBackgroundOpacity = 72;
        applySettings();
        return { applied, controls };`);
      assert.deepEqual(appearance.applied, {
        size: 'large',
        color: 'yellow',
        style: '#main-video::cue { background: rgba(0, 0, 0, 0.4); color: #ffe45c; }'
      });
      assert.deepEqual(appearance.controls, { size: 'large', color: 'yellow', opacity: '40', output: '40%' });

      const verifyEmbeddedContainer = async (name, expectedOptions, expectedCue) => {
        await openVideo(name);
        assert.deepEqual(await optionsNow(), expectedOptions);
        assert.equal(await evaluate("return $('main-video').querySelectorAll('track').length;"), 1);
        assert.ok(await evaluate("return $('main-video').querySelector('track').src.startsWith('blob:');"));
        await selectSubtitle('embedded:0');
        const cue = await cueText();
        assert.deepEqual(cue, expectedCue);
        const active = await evaluate('return window.CVWorkspace.model.activeId;');
        assert.notEqual(active, mkvTab);
        await evaluate(`await window.CVWorkspace.closeTabs([${JSON.stringify(active)}], { discard: true, remember: false });`);
        await until(() => evaluate(`const v=window.CVVideo.element;
          return window.CVWorkspace.model.activeId === ${JSON.stringify(mkvTab)} &&
            state.images[state.current]?.file?.name === 'sample.mkv' &&
            v.readyState >= 2 && $('video-subtitle').options.length === 7;`), 'back to MKV tab');
      };
      await verifyEmbeddedContainer('movie.mp4',
        [{ value: 'off', text: 'Desactivados' }, { value: 'embedded:0', text: 'Español' }],
        { label: 'Español', language: 'es', cues: ['Hola MP4'] });
      await verifyEmbeddedContainer('movie.webm',
        [{ value: 'off', text: 'Desactivados' }, { value: 'embedded:0', text: 'English WebM' }],
        { label: 'English WebM', language: 'en', cues: ['Hello WebM'] });

      await selectSubtitle('embedded:0');
      await evaluate('window.CVWorkspace.changed();');
      await until(() => {
        try {
          const saved = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8'));
          return saved.tabs?.some(tab => tab.id === mkvTab && tab.view?.videoSubtitle === 'embedded:0');
        } catch (_) { return false; }
      }, 'session saved embedded subtitle');
      console.log('PASS sidecars and embedded MKV text tracks (PGS bitmap skipped), MP4 mov_text and WebM subtitles, CSP blob tracks, selection and session write');
    }
    assert.deepEqual(errors, [], 'no console errors');
    clearTimeout(watchdog);
    app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}
