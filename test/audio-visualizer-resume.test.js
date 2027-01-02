const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const visualizer = fs.readFileSync(path.join(root, 'js', 'audio-visualizer.js'), 'utf8');
const engine = fs.readFileSync(path.join(root, 'js', 'audio-engine.js'), 'utf8');
const player = fs.readFileSync(path.join(root, 'js', 'video-player.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const bundledI18n = fs.readFileSync(path.join(root, 'i18n', 'ui.js'), 'utf8');
const i18n = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));

describe('shared audio graph resume guard', () => {
  it('never wires the audio graph before a user gesture exists', () => {
    assert.match(engine, /if \(!navigator\.userActivation\?\.hasBeenActive\) return false;/);
    assert.match(engine, /if \(context\.state === 'suspended'\) await context\.resume\(\)\.catch\(\(\) => \{\}\);/);
    const prepare = engine.match(/async function prepare\(\) \{[\s\S]*?\n  \}/)[0];
    const gateIndex = prepare.indexOf('userActivation');
    const resumeIndex = prepare.indexOf("context.state === 'suspended'");
    assert.ok(gateIndex >= 0 && resumeIndex > gateIndex, 'resume check should follow the creation gate');
  });

  it('keeps one media source and lets the visualizer share its analyser', () => {
    assert.equal((engine.match(/createMediaElementSource/g) || []).length, 1);
    assert.doesNotMatch(visualizer, /createMediaElementSource|new window\.AudioContext|function wire\(/);
    assert.match(visualizer, /await window\.CVAudioEngine\.prepare\(\)/);
    assert.match(visualizer, /analyser = window\.CVAudioEngine\.getAnalyser\(\)/);
    assert.ok(html.indexOf('js/audio-engine.js') < html.indexOf('js/audio-visualizer.js'));
    assert.match(engine, /preamp\.connect\(preAnalyser\);[\s\S]*?let previous = preAnalyser;/);
    assert.match(engine, /previous\.connect\(limiter\)/);
  });
});

describe('Prism audio visualization', () => {
  it('replaces Fireworks in the picker and both languages', () => {
    assert.match(html, /<option value="prism" data-i18n="audio_prism">Prisma<\/option>/);
    assert.doesNotMatch(html, /audio_flares|value="flares"/);
    assert.equal(i18n.en.audio_prism, 'Prism');
    assert.equal(i18n.es.audio_prism, 'Prisma');
    assert.match(bundledI18n, /"audio_prism":"Prism"/);
    assert.doesNotMatch(bundledI18n, /"audio_flares"/);
  });

  it('registers Prism for selection, cycling and saved-preference migration', () => {
    const order = visualizer.match(/const order = \[([\s\S]*?)\];/)[1];
    assert.match(order, /'prism'/);
    assert.doesNotMatch(order, /'flares'/);
    assert.match(visualizer, /const styles = new Set\(order\);/);
    assert.match(visualizer, /if \(saved === 'flares'\) \{\s*mode = 'prism';\s*localStorage\.setItem\('cv_audio_visualizer', mode\);/);
    assert.match(visualizer, /else if \(mode === 'prism'\) prism\(w, h, unit\);/);
    assert.doesNotMatch(visualizer, /function flares|mode === 'flares'/);
  });

  it('derives the beam and spectrum fan from live audio data', () => {
    const prism = visualizer.match(/function prism\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    for (const source of ['waveform', 'waveGain', 'bands', 'bass', 'energy', 'highs']) {
      assert.ok(prism.includes(source), `Prism should react to ${source}`);
    }
    assert.match(visualizer, /mode === 'envelope' \|\| mode === 'prism'/);
  });
});

describe('Tunnel audio visualization', () => {
  it('deforms a smoothly tracked spectral wireframe with live frequency data', () => {
    const tunnel = visualizer.match(/function tunnel\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    for (const source of ['tunnelBands', 'tunnelPeaks', 'tunnelBass', 'tunnelEnergy', 'tunnelHighs', 'tunnelTravel', 'tunnelSpin']) {
      assert.ok(tunnel.includes(source), `Tunnel should react to ${source}`);
    }
    assert.match(visualizer, /tunnelBands\[i\] \+= \(bands\[i\] - tunnelBands\[i\]\) \* tunnelSmooth/);
    assert.match(visualizer, /delta \/ \.22/);
    assert.match(visualizer, /tunnelBass \+= \(bass - tunnelBass\) \* \(1 - Math\.exp\(-delta \/ \.28\)\)/);
    assert.match(visualizer, /tunnelPeaks\[i\] = Math\.max\(tunnelBands\[i\], tunnelPeaks\[i\] - delta \* \.24\)/);
    assert.match(visualizer, /const tunnelSpeed = visualSettings\.settings\.tunnel\.speed === 'slow' \? \.65\s*: visualSettings\.settings\.tunnel\.speed === 'fast' \? 1\.5 : 1;/);
    assert.match(visualizer, /tunnelTravel \+= delta \* level \* \(\.035 \+ tunnelBass \* \.085 \+ tunnelEnergy \* \.018\) \* tunnelSpeed;/);
    assert.match(visualizer, /tunnelSpin \+= delta \* level \* \(\.028 \+ tunnelEnergy \* \.06 \+ tunnelHighs \* \.018\) \* tunnelSpeed;/);
    assert.match(tunnel, /tunnelOrder\.sort/);
    assert.match(tunnel, /quadraticCurveTo/);
    assert.match(tunnel, /nextBand/);
    assert.doesNotMatch(tunnel, /\bflow\b|\bspin\b/);
  });
});

describe('Oscilloscope audio visualization', () => {
  it('filters waveform windows and gain before drawing the ribbon', () => {
    const sample = visualizer.match(/function sample\(delta\) \{[\s\S]*?\n  \}/)[0];
    const ribbon = visualizer.match(/function ribbon\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    assert.match(sample, /if \(mode === 'waveform'\)/);
    assert.match(sample, /scopeGain \+= \(targetGain - scopeGain\)/);
    assert.match(sample, /const sampleWindow = waveform\.length \/ wavePoints\.length/);
    assert.match(sample, /Math\.tanh\(/);
    assert.match(sample, /Math\.abs\(target\) > Math\.abs\(wavePoints\[i\]\) \? \.085 : \.22/);
    assert.match(sample, /\) \* edge;/);
    assert.doesNotMatch(sample, /edge \* level/);
    assert.match(ribbon, /wavePoints\[i\] \* level/);
    assert.doesNotMatch(ribbon, /wavePoints\[i\]\s*=|waveform|waveGain/);
  });
});

describe('caption-safe visualization layout', () => {
  it('measures the space above the track caption', () => {
    assert.match(visualizer, /nextTop = h \* \.075/);
    assert.match(visualizer, /captionRect\.top - rect\.top/);
    assert.match(visualizer, /new ResizeObserver\(resize\)\.observe\(caption\)/);
  });

  it('expands Spectrum, Spectrogram, Matrix and Terrain through that space', () => {
    const spectrum = visualizer.match(/function spectrum\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    const grid = visualizer.match(/function ledGrid\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    const terrain = visualizer.match(/function terrain\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    const spectrogram = visualizer.match(/function spectrogram\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    assert.match(spectrum, /baseline = visualBottom - h \* \.025/);
    assert.match(spectrum, /maxBar = baseline - visualTop/);
    assert.match(grid, /bottom = visualBottom - h \* \.02/);
    assert.match(grid, /available = bottom - visualTop/);
    assert.match(grid, /Math\.round\(\(available \+ gap\) \/ \(cell \+ gap\)\)/);
    assert.match(grid, /lit = value \* rows/);
    assert.match(grid, /position = c \/ \(cols - 1\)/);
    assert.match(grid, /matrix\.at\(position\)/);
    assert.match(terrain, /floor = visualBottom - h \* \.008/);
    assert.match(terrain, /area = visualBottom - visualTop/);
    assert.match(spectrogram, /const height = Math\.max\(h \* \.12, visualBottom - visualTop - h \* \.02\);/);
  });

  it('expands the caption-safe band while fullscreen audio is idle', () => {
    const resize = visualizer.match(/function resize\(\) \{[\s\S]*?\n  \}/)[0];
    const advance = visualizer.match(/function advanceLayout\(delta\) \{[\s\S]*?\n  \}/)[0];
    assert.match(visualizer, /let idleLayout = document\.body\.classList\.contains\('video-idle'\);/);
    assert.match(visualizer, /const layoutDuration = \.16;/);
    assert.match(resize, /if \(idleLayout\) \{\s*nextTop = h \* \.06;\s*nextBottom = h \* \.94;/);
    assert.match(resize, /if \(!resized && layoutAnimating && sameGoal\) return;/);
    assert.match(resize, /layoutFromTop = visualTop; layoutFromBottom = visualBottom;/);
    assert.match(resize, /layoutAnimating = true;/);
    assert.match(advance, /layoutElapsed = Math\.min\(layoutDuration, layoutElapsed \+ delta\);/);
    assert.match(advance, /const eased = progress \* progress \* \(3 - 2 \* progress\);/);
    assert.match(advance, /visualTop = layoutFromTop \+ \(layoutTop - layoutFromTop\) \* eased;/);
    assert.match(advance, /visualBottom = layoutFromBottom \+ \(layoutBottom - layoutFromBottom\) \* eased;/);
    assert.match(advance, /if \(progress >= 1\) \{\s*visualTop = layoutTop; visualBottom = layoutBottom;\s*layoutAnimating = false;/);
    assert.match(advance, /rebuildPalette\(\);/);
    assert.match(visualizer, /if \(layoutAnimating\) advanceLayout\(delta\);/);
    assert.match(visualizer, /if \(live \|\| level > 0 \|\| layoutAnimating\) frame = requestAnimationFrame\(tick\);/);
    assert.match(visualizer, /if \(playing\(\) \|\| level > 0 \|\| layoutAnimating\) \{/);
    assert.match(visualizer, /new MutationObserver\(\(\) => \{\s*const idle = document\.body\.classList\.contains\('video-idle'\);\s*if \(idle === idleLayout\) return;\s*idleLayout = idle;\s*resize\(\);\s*\}\)\.observe\(document\.body, \{ attributes: true, attributeFilter: \['class'\] \}\);/);
    for (const style of ['eclipse', 'constellation', 'tunnel', 'helix', 'spiral', 'prism']) {
      const fn = visualizer.match(new RegExp(`function ${style}\\(w, h, unit\\) \\{[\\s\\S]*?\\n  \\}`))[0];
      assert.match(fn, /cy = \(visualTop \+ visualBottom\) \/ 2/, style + ' centres in the measured band');
    }
  });

  it('keeps Waveform, Oscilloscope, Prism and Aurora inside the caption-safe band', () => {
    const ribbon = visualizer.match(/function ribbon\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    const envelope = visualizer.match(/function envelope\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    const prism = visualizer.match(/function prism\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    const aurora = visualizer.match(/function aurora\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    assert.match(ribbon, /const area = visualBottom - visualTop, mid = \(visualTop \+ visualBottom\) \/ 2;/);
    assert.match(ribbon, /const up = Math\.min\(h \* \.33, area \* \.46\), down = Math\.min\(h \* \.2, area \* \.3\);/);
    assert.match(envelope, /const axis = \(visualTop \+ visualBottom\) \/ 2;/);
    assert.match(envelope, /const heightScale = styleConfig\.height === 'compact' \? \.72 : styleConfig\.height === 'tall' \? 1\.1 : 1;/);
    assert.match(envelope, /const max = Math\.min\(h \* \.3, \(visualBottom - visualTop\) \* \.44\) \* heightScale;/);
    assert.match(prism, /const room = Math\.max\(0, Math\.min\(visualBottom - faceBottom, faceTop - visualTop\)\);/);
    assert.match(prism, /const reachLimit = room \/ \(\.62 \* Math\.max\(\.05, Math\.sin\(spread \+ \.03\)\) \* 1\.04\);/);
    assert.match(prism, /const maxReach = Math\.min\(w \* \.54, unit \* \.78, reachLimit\);/);
    assert.match(aurora, /const cy = visualTop \+ area \* \(\.42 \+ layer \* \.09\);/);
    assert.match(aurora, /return cy \+ Math\.sign\(raw\) \* room \* \(1 - Math\.exp\(-Math\.abs\(raw\) \/ room\)\);/);
  });
});

describe('Waveform audio visualization', () => {
  it('draws a split two-tone crest ribbon with a dark centre and lit RMS core', () => {
    assert.doesNotMatch(visualizer, /envelopeGradient/);
    assert.match(visualizer, /const envelopeAxis = \(visualTop \+ visualBottom\) \/ 2;/);
    assert.match(visualizer, /envelopeTopGradient = ctx\.createLinearGradient\(0, envelopeAxis, 0, visualTop\);/);
    assert.match(visualizer, /envelopeBottomGradient = ctx\.createLinearGradient\(0, envelopeAxis, 0, visualBottom\);/);
    assert.match(visualizer, /envelopeCoreGradient = ctx\.createLinearGradient\(0, visualTop, 0, visualBottom\);/);
    assert.match(visualizer, /envelopeCoreGradient\.addColorStop\(0, color\(hue \+ 25, \.7, 82\)\);/);
    assert.match(visualizer, /envelopeCoreGradient\.addColorStop\(\.5, color\(hue \+ 65, \.05, 78\)\);/);
    const envelope = visualizer.match(/function envelope\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    assert.match(envelope, /ctx\.fillStyle = color\(palette\.hue, \.12 \+ bass \* level \* \.2\);/);
    assert.doesNotMatch(envelope, /axis \+ unit \* \.004/, 'the thick centre glow bar is gone');
    assert.match(envelope, /fillHalf\(top, envelopeTopGradient, \.55 \+ level \* \.35\);/);
    assert.match(envelope, /fillHalf\(bottom, envelopeBottomGradient, \.55 \+ level \* \.35\);/);
    assert.match(envelope, /fillHalf\(rmsTop, envelopeCoreGradient, \.48 \+ level \* \.35\);/);
    assert.match(envelope, /fillHalf\(rmsBottom, envelopeCoreGradient, \.48 \+ level \* \.35\);/);
    assert.match(envelope, /line\(slices\.length, top, Math\.max\(1\.5, unit \* \.0026\), palette\.white\);/);
    assert.match(envelope, /line\(slices\.length, bottom, Math\.max\(1\.2, unit \* \.0022\), palette\.secondary\);/);
    assert.match(envelope, /line\(slices\.length, rmsTop, 1, color\(palette\.hue \+ 25, \.92, palette\.light \? 38 : 86\)\);/);
    assert.match(envelope, /line\(slices\.length, rmsBottom, 1, color\(palette\.hue \+ 65, \.85, palette\.light \? 38 : 82\)\);/);
  });
});

describe('visualization picker and dropdown navigation', () => {
  it('isolates arrow tooltips and aligns both inside the menu edges', () => {
    assert.match(visualizer, /visualizer-arrow-\$\{direction < 0 \? 'prev' : 'next'\}/);
    assert.match(visualizer, /button\.classList\.add\('tooltip-bottom', button === next \? 'tooltip-align-right' : 'tooltip-align-left'\);/);
    assert.match(html, /<div id="audio-visualizer-row" hidden>/);
    assert.doesNotMatch(html, /<label id="audio-visualizer-row"/, 'the picker row must not forward clicks to the first button');
    const styles = fs.readFileSync(path.join(root, 'css', 'audio.css'), 'utf8');
    const shared = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
    assert.match(styles, /visualizer-arrow\.is-hovered::after/);
    assert.match(styles, /visualizer-picker\.select-open \.visualizer-arrow::after/);
    assert.match(visualizer, /button\.classList\.add\('is-hovered'\)/);
    assert.match(visualizer, /MutationObserver\(syncOpenState\)/);
    assert.match(shared, /\.cyber-tooltip\.tooltip-bottom\.tooltip-align-left::after \{\s*left: 0 !important;\s*right: auto !important;/);
  });

  it('adds localized scroll chevrons and keyboard paging to overflowing selects', () => {
    const selects = fs.readFileSync(path.join(root, 'js', 'config-selects.js'), 'utf8');
    assert.match(selects, /className = 'cfg-select-options'/);
    assert.match(selects, /cfg_select_scroll_up/);
    assert.match(selects, /cfg_select_scroll_down/);
    assert.match(selects, /viewport\.scrollBy/);
    assert.match(selects, /event\.key === 'PageDown' \|\| event\.key === 'PageUp'/);
    assert.equal(i18n.en.cfg_select_scroll_up, 'Scroll up');
    assert.equal(i18n.es.cfg_select_scroll_up, 'Desplazar arriba');
    assert.equal(i18n.en.cfg_select_scroll_down, 'Scroll down');
    assert.equal(i18n.es.cfg_select_scroll_down, 'Desplazar abajo');
  });
});

describe('visualization settings panel', () => {
  it('adds a toolbar toggle and a panel styled like the equalizer', () => {
    assert.match(html, /<button type="button" id="audio-visualizer-toggle" aria-controls="audio-visualizer-panel" aria-expanded="false" data-i18n-tooltip="audio_visual_panel_hint" disabled>/);
    assert.match(html, /<section id="audio-visualizer-panel" class="menu-panel audio-visualizer-panel" role="dialog" aria-modal="false" aria-labelledby="audio-visualizer-title" hidden>/);
    assert.match(html, /id="audio-visualizer-panel-style" class="cfg-select" aria-label="Estilo" data-i18n-aria="audio_visual_style"/);
    assert.match(html, /id="audio-visualizer-panel-profile" class="cfg-select" aria-label="Perfil" data-i18n-aria="audio_visual_profile"/);
    assert.match(html, /id="audio-visualizer-prev"[^>]*data-i18n-aria="audio_visual_prev"/);
    assert.match(html, /id="audio-visualizer-next"[^>]*data-i18n-aria="audio_visual_next"/);
    assert.match(html, /id="audio-visualizer-reset"/);
    assert.doesNotMatch(html, /audio-visualizer-reset-all|audio_visual_reset_all/);
    assert.match(html, /id="audio-visualizer-style-settings"/);
    assert.match(html, /id="audio-visualizer-empty"[^>]*data-i18n="audio_visual_none"/);
    assert.ok(html.indexOf('js/audio-visual-math.js') < html.indexOf('js/audio-visual-settings.js'));
    assert.ok(html.indexOf('js/audio-visual-settings.js') < html.indexOf('js/audio-visualizer.js'));
    const styles = fs.readFileSync(path.join(root, 'css', 'video.css'), 'utf8');
    assert.match(styles, /#audio-visualizer-panel\[hidden\]/);
    assert.match(styles, /#audio-visualizer-panel \{/);
    assert.match(styles, /#audio-visualizer-toggle\[aria-expanded="true"\]/);
    assert.match(styles, /#audio-equalizer-panel,\s*#audio-visualizer-panel \{ width: calc\(100% - 16px\)/);
    assert.match(styles, /#audio-equalizer-panel:not\(\[hidden\]\),\s*#audio-visualizer-panel:not\(\[hidden\]\) \{ animation: none; \}/);
    assert.match(styles, /\.audio-visualizer-style-nav \{/);
    assert.doesNotMatch(styles, /audio-visualizer-panel-footer|audio-visualizer-reset-all/);
    assert.doesNotMatch(styles, /#audio-visualizer-panel button \{/, 'action button rules must not resize the styled select triggers');
    assert.match(styles, /#audio-visualizer-panel :is\(\.audio-visualizer-reset, \.audio-visualizer-close, \.audio-visualizer-step\) \{/);
    assert.match(styles, /grid-template-columns: minmax\(0, 1fr\) 276px;/);
    assert.match(styles, /\.audio-visualizer-style-nav \{[^}]*width: 276px;/);
    assert.match(styles, /#audio-visualizer-panel \.cfg-select-trigger \{/);
    assert.match(styles, /#audio-visualizer-panel \.cfg-select-trigger \{[\s\S]*?justify-content: space-between;/);
  });

  it('builds per-style controls from the shared schema and persists them', () => {
    assert.match(visualizer, /const settingsModel = window\.CVAudioVisualSettings;/);
    assert.match(visualizer, /for \(const style of order\) \{\s*const controls = settingsModel\.controlsFor\(style\);/);
    assert.match(visualizer, /field\.dataset\.settingStyle = style;/);
    assert.match(visualizer, /field\.dataset\.settingKey = control\.key;/);
    assert.match(visualizer, /window\.CVConfigSelects\?\.enhance\(entry\.field\)/);
    assert.match(visualizer, /panelSettings\?\.addEventListener\('change', event => \{/);
    assert.match(visualizer, /visualSettings\.settings\[style\]\[key\] = field\.value;/);
    assert.match(visualizer, /function persistVisualSettings\(\) \{[\s\S]*?localStorage\.setItem\('cv_audio_visualizer', mode\);[\s\S]*?state\.settings\.app\.audioVisualizer = settingsModel\.normalize\(visualSettings\);[\s\S]*?window\.electronAPI\?\.saveSettings\?\.\(state\.settings\.app\);/);
    const apply = visualizer.match(/function applySettings\(value\) \{[\s\S]*?\n  \}/)[0];
    assert.match(apply, /const next = settingsModel\.normalize\(value\);/);
    assert.match(apply, /mode = next\.style;/);
    assert.match(apply, /if \(!initialized\) return visualSettings;/);
    assert.match(visualizer, /function resetStyleSettings\(\) \{[\s\S]*?settingsModel\.defaults\(\)\.settings\[mode\][\s\S]*?persistVisualSettings\(\);/);
    assert.match(visualizer, /panelReset\?\.addEventListener\('click', resetStyleSettings\)/);
    assert.match(visualizer, /panelStyle\?\.addEventListener\('change', \(\) => setMode\(panelStyle\.value\)\)/);
    assert.match(visualizer, /event\.key !== 'Escape' \|\| !panelOpened/);
    assert.match(visualizer, /return \{ initialize, attach, prepare, refresh, localize, cycle, applySettings, setOpen, setAvailable,/);
  });

  it('offers built-in profiles and in-panel style navigation', () => {
    assert.match(visualizer, /const panelProfile = document\.getElementById\('audio-visualizer-panel-profile'\);/);
    assert.match(visualizer, /const panelPrev = document\.getElementById\('audio-visualizer-prev'\);/);
    assert.match(visualizer, /const panelNext = document\.getElementById\('audio-visualizer-next'\);/);
    assert.match(visualizer, /for \(const profile of settingsModel\.profiles\) \{\s*const option = document\.createElement\('option'\);\s*option\.value = profile\.id;/);
    assert.match(visualizer, /custom\.disabled = true;/);
    assert.match(visualizer, /window\.CVConfigSelects\?\.enhance\(panelProfile\)/);
    assert.match(visualizer, /function syncProfileSelector\(\) \{[\s\S]*?panelProfile\.value = settingsModel\.profileFor\(visualSettings\);/);
    assert.match(visualizer, /function applyProfile\(id\) \{[\s\S]*?const profile = settingsModel\.profiles\.find\(item => item\.id === id\);[\s\S]*?applySettings\(\{ style: profile\.style, settings: profile\.settings \}\);/);
    assert.match(visualizer, /panelProfile\?\.addEventListener\('change', \(\) => \{/);
    assert.match(visualizer, /panelPrev\?\.addEventListener\('click', \(\) => cycle\(-1\)\);/);
    assert.match(visualizer, /panelNext\?\.addEventListener\('click', \(\) => cycle\(1\)\);/);
    assert.doesNotMatch(visualizer, /resetAllStyleSettings|panelResetAll/);
    assert.match(visualizer, /option\.dataset\.i18n = profile\.label;/);
    assert.match(visualizer, /for \(const option of panelProfile\.options\) \{\s*if \(option\.dataset\.i18n\) option\.textContent = text\(option\.dataset\.i18n\);/);
  });

  it('routes every style through its own setting', () => {
    for (const pattern of [
      /if \(styleConfig\.peaks !== 'hide'\) \{/,
      /const spectrogramStep = 1 \/ \(styleConfig\.speed === 'slow' \? 12 : styleConfig\.speed === 'fast' \? 48 : 24\);/,
      /const gain = styleConfig\.gain === 'low' \? \.7 : styleConfig\.gain === 'high' \? 1\.35 : 1;/,
      /const heightScale = styleConfig\.height === 'compact' \? \.72 : styleConfig\.height === 'tall' \? 1\.1 : 1;/,
      /const holdSeconds = styleConfig\.hold === 'short' \? \.6 : styleConfig\.hold === 'long' \? 2\.2 : 1\.2;/,
      /if \(styleConfig\.orbits !== 'hide'\) \{/,
      /if \(styleConfig\.links !== 'hide'\) \{/,
      /const layers = styleConfig\.layers === '1' \? 1 : styleConfig\.layers === '2' \? 2 : 3;/,
      /visualSettings\.settings\.tunnel\.speed === 'slow' \? \.65/,
      /const rows = styleConfig\.rows === '3' \? 3 : styleConfig\.rows === '5' \? 5 : 7;/,
      /const ampScale = styleConfig\.amplitude === 'low' \? \.7 : styleConfig\.amplitude === 'high' \? 1\.35 : 1;/,
      /const variant = spiralVariants\[styleConfig\.style\] \|\| spiralVariants\.trio;/,
      /const cellScale = styleConfig\.resolution === 'coarse' \? 1\.3 : styleConfig\.resolution === 'fine' \? \.78 : 1;/,
      /const spreadScale = styleConfig\.spread === 'narrow' \? \.82 : styleConfig\.spread === 'wide' \? 1\.18 : 1;/
    ]) assert.match(visualizer, pattern);
    assert.match(visualizer, /panelStyle\.options\.length === 0[\s\S]*?panelStyle\.appendChild\(option\.cloneNode\(true\)\);/);
    assert.match(visualizer, /updatePanel\(\) \{[\s\S]*?group\.hidden = group\.dataset\.style !== mode;/);
  });

  it('coordinates the panel with the player chrome and migrates legacy style storage', () => {
    assert.match(player, /const visualizerAvailable = active\(\) && window\.CVFormats\.isAudio\(state\.images\[state\.current\]\) && !unavailable;/);
    assert.match(player, /\$\('audio-visualizer-toggle'\)\.disabled = !visualizerAvailable;/);
    assert.match(player, /window\.CVAudioVisuals\.setAvailable\(visualizerAvailable\);/);
    const setMenu = player.match(/function setMenu\(open\) \{[\s\S]*?\n  \}/)[0];
    assert.match(setMenu, /window\.CVAudioVisuals\.setOpen\(false\);/);
    const speed = player.match(/function setSpeedPanel\(on\) \{[\s\S]*?\n  \}/)[0];
    assert.match(speed, /window\.CVAudioVisuals\.setOpen\(false\)/);
    assert.match(player, /window\.CVAudioEqualizer\.isOpen\(\) \|\| window\.CVAudioVisuals\.isOpen\(\)/);
    assert.match(player, /closeMenu\(\);\s*window\.CVAudioEqualizer\.setOpen\(false\);\s*window\.CVAudioVisuals\.setOpen\(false\);/);
    assert.match(player, /#audio-visualizer-toggle, #audio-visualizer-panel/);
    assert.match(player, /if \(!overPopup\) \{\s*closeMenu\(\);\s*window\.CVAudioEqualizer\.setOpen\(false\);\s*window\.CVAudioVisuals\.setOpen\(false\);\s*\}/);
    const equalizer = fs.readFileSync(path.join(root, 'js', 'audio-equalizer.js'), 'utf8');
    const setOpen = equalizer.match(/function setOpen\(value, restoreFocus = false\) \{[\s\S]*?\n  \}/)[0];
    assert.match(setOpen, /window\.CVAudioVisuals\?\.setOpen\?\.\(false\)/);
    const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
    assert.match(app, /'audio-visualizer-toggle'/);
    assert.match(app, /audioVisualizer: window\.CVAudioVisualSettings\.defaults\(\)/);
    assert.match(app, /window\.CVAudioVisuals\.applySettings\(s\.audioVisualizer\);/);
    assert.match(app, /function adoptLegacyVisualizerStyle\(\) \{[\s\S]*?localStorage\.getItem\('cv_audio_visualizer'\);[\s\S]*?state\.settings\.app\.audioVisualizer = \{[\s\S]*?\.\.\.window\.CVAudioVisualSettings\.defaults\(\),\s*style\s*\};/);
    assert.match(app, /if \(!s\.app\.audioVisualizer && adoptLegacyVisualizerStyle\(\)\) persistAppSettings\(\);/);
    const backup = fs.readFileSync(path.join(root, 'lib', 'settings-backup.js'), 'utf8');
    assert.match(backup, /const VisualSettings = require\('\.\.\/js\/audio-visual-settings\.js'\);/);
    assert.match(backup, /function pickAudioVisualizer\(value\) \{[\s\S]*?return VisualSettings\.normalize\(value\);/);
    assert.match(backup, /const visualizer = pickAudioVisualizer\(src\.audioVisualizer\);\s*if \(visualizer\) out\.audioVisualizer = visualizer;/);
  });
});

describe('visualization frequency mapping and accessibility', () => {
  it('maps bands from Hz through the shared helper and raises FFT resolution', () => {
    assert.match(engine, /analyser\.fftSize = 2048;/);
    assert.match(visualizer, /const math = window\.CVAudioVisualMath;/);
    assert.match(visualizer, /bandRanges = math\.bandRanges\(analyser\.context\.sampleRate, analyser\.fftSize, bands\.length\);/);
    assert.match(visualizer, /const start = bandRanges\[i \* 2\], end = bandRanges\[i \* 2 \+ 1\];/);
    assert.doesNotMatch(visualizer, /Math\.pow\(440,/);
    assert.ok(html.indexOf('js/audio-visual-math.js') < html.indexOf('js/matrix-envelope.js'));
    assert.ok(html.indexOf('js/audio-visual-math.js') < html.indexOf('js/audio-visualizer.js'));
  });

  it('draws spectrum bars and caps with the same height scale', () => {
    const spectrum = visualizer.match(/function spectrum\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    assert.equal((spectrum.match(/math\.spectrumHeight\(/g) || []).length, 2);
    assert.match(spectrum, /const peak = Math\.min\(1, peaks\[i\] \* level\);/);
  });

  it('hides the canvas when reduced motion is requested', () => {
    assert.match(visualizer, /if \(mode === 'off'\) \{ canvas\.width = 1; canvas\.height = 1; layoutAnimating = false; return; \}\s*if \(reducedMotion\.matches\) return;/);
    assert.match(visualizer, /canvas\.hidden = mode === 'off' \|\| reducedMotion\.matches;/);
    assert.match(visualizer, /if \(!document\.hidden && !reducedMotion\.matches\) \{ resize\(\); paint\(\); \}/);
  });

  it('announces style changes from every path with a live region', () => {
    assert.match(html, /<span id="audio-visual-live" class="video-sr-only" role="status" aria-live="polite"><\/span>/);
    assert.match(visualizer, /if \(liveRegion\) liveRegion\.textContent = label;/);
    assert.match(visualizer, /select\.addEventListener\('change', \(\) => setMode\(select\.value\)\);/);
    const mode = visualizer.match(/function setMode\(next\) \{[\s\S]*?\n  \}/)[0];
    assert.match(mode, /flashName\(mode\);/);
    assert.match(mode, /persistVisualSettings\(\);/);
    const cycle = visualizer.match(/function cycle\(step\) \{[\s\S]*?\n  \}/)[0];
    assert.doesNotMatch(cycle, /flashName\(next\)/);
    assert.match(cycle, /select\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\);/);
  });
});

describe('Spiral audio visualization', () => {
  it('offers the style in the picker and all six languages', () => {
    assert.match(html, /<option value="helix" data-i18n="audio_helix">Hélice<\/option>\s*<option value="spiral" data-i18n="audio_spiral">Espiral<\/option>\s*<option value="grid" data-i18n="audio_grid">Matriz<\/option>/);
    assert.match(visualizer, /'helix', 'spiral', 'grid', 'prism', 'off'/);
    assert.equal(i18n.en.audio_spiral, 'Spiral');
    assert.equal(i18n.es.audio_spiral, 'Espiral');
    assert.equal(i18n.de.audio_spiral, 'Spirale');
    assert.equal(i18n.fr.audio_spiral, 'Spirale');
    assert.equal(i18n.it.audio_spiral, 'Spirale');
    assert.equal(i18n.pt.audio_spiral, 'Espiral');
    assert.match(bundledI18n, /"audio_spiral":"Spiral"/);
  });

  it('wraps the spectrum around a rotating ellipse bounded by the caption-safe band', () => {
    const spiral = visualizer.match(/function spiral\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    for (const source of ['bands', 'bass', 'energy', 'highs', 'spin', 'elapsed', 'level', 'palette.light']) {
      assert.ok(spiral.includes(source), `Spiral should react to ${source}`);
    }
    assert.match(spiral, /const cx = w \* \.5, cy = \(visualTop \+ visualBottom\) \/ 2;/);
    assert.match(spiral, /const ry = Math\.max\(unit \* \.04, area \* \.44\);/);
    assert.match(spiral, /const rx = Math\.min\(w \* \(1 - inset \* 2\) \* \.42/);
    assert.match(spiral, /ctx\.ellipse\(cx, cy, rx \* scale, ry \* scale, 0, 0, tau\)/);
    assert.match(spiral, /Math\.min\(1\.035,/);
    assert.match(spiral, /const variant = spiralVariants\[styleConfig\.style\] \|\| spiralVariants\.trio;/);
    assert.match(spiral, /for \(let arm = 0; arm < variant\.arms; arm\+\+\)/);
    assert.match(spiral, /const rotation = spin \* \.75 \* variant\.speed;/);
    assert.match(spiral, /const armHue = palette\.hue \+ arm \* \(variant\.hue \/ variant\.arms\);/);
    assert.match(spiral, /if \(variant\.guides\) \{/);
    assert.match(spiral, /if \(variant\.beads\) \{/);
    assert.match(spiral, /color\(armHue \+ 18, 1, palette\.light \? 34 : 78\)/);
    assert.match(spiral, /ctx\.globalAlpha = \.14 \+ bass \* level \* \.72;/);
    assert.match(visualizer, /const spiralMaxArms = 4, spiralPoints = 84;/);
    for (const [name, arms, turns] of [['calm', 2, '1.18'], ['duo', 2, '1.56'], ['trio', 3, '1.52'], ['quad', 4, '1.38']]) {
      assert.match(visualizer, new RegExp(`${name}: \\{ arms: ${arms}, turns: ${turns},`), `Spiral ${name} variant`);
    }
    assert.match(visualizer, /calm: \{[^}]*guides: false, beads: false \}/);
    assert.match(visualizer, /spiralX\[base \+ i\] = cx \+ Math\.cos\(theta\) \* radius \* rx;/);
    assert.match(visualizer, /else if \(mode === 'spiral'\) spiral\(w, h, unit\);/);
  });
});

describe('Spectrogram audio visualization', () => {
  it('offers the style in the picker and all six languages', () => {
    assert.match(html, /<option value="spectrogram" data-i18n="audio_spectrogram">Espectrograma<\/option>/);
    assert.match(visualizer, /const order = \['spectrum', 'spectrogram',/);
    assert.equal(i18n.en.audio_spectrogram, 'Spectrogram');
    assert.equal(i18n.es.audio_spectrogram, 'Espectrograma');
    assert.equal(i18n.de.audio_spectrogram, 'Spektrogramm');
    assert.equal(i18n.fr.audio_spectrogram, 'Spectrogramme');
    assert.equal(i18n.it.audio_spectrogram, 'Spettrogramma');
    assert.equal(i18n.pt.audio_spectrogram, 'Espectrograma');
    assert.match(bundledI18n, /"audio_spectrogram":"Spectrogram"/);
  });

  it('scrolls a bounded theme-aware waterfall from live bands', () => {
    const sample = visualizer.match(/function sample\(delta\) \{[\s\S]*?\n  \}/)[0];
    assert.match(sample, /if \(mode === 'spectrogram'\)/);
    assert.match(sample, /spectrogramLevels\.copyWithin\(0, spectrogramRows\)/);
    assert.match(sample, /spectrogramLevels\[last \+ spectrogramRows - 1 - i\] = Math\.round\(Math\.min\(1, bands\[i\] \* level\) \* 255\);/);
    const paint = visualizer.match(/function paint\(\) \{[\s\S]*?\n  \}/)[0];
    assert.match(paint, /mode === 'spectrogram'\) spectrogram\(w, h, unit\)/);
    assert.match(visualizer, /spectrogramLut = math\.spectrogramLut\(palette\);/);
    const spectrogram = visualizer.match(/function spectrogram\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    assert.match(spectrogram, /drawImage\(spectrogramCanvas, left, top, width, height\)/);
    assert.match(spectrogram, /visualBottom - visualTop/);
    assert.match(visualizer, /spectrogramLevels\.fill\(0\); spectrogramDirty = true; spectrogramClock = 0;/);
  });
});

describe('Levels audio visualization', () => {
  it('offers the style in the picker and all six languages', () => {
    assert.match(html, /<option value="meter" data-i18n="audio_meter">Niveles<\/option>/);
    assert.match(visualizer, /const order = \[[^\]]*'meter'/);
    assert.equal(i18n.en.audio_meter, 'Levels');
    assert.equal(i18n.es.audio_meter, 'Niveles');
    assert.equal(i18n.de.audio_meter, 'Pegel');
    assert.equal(i18n.fr.audio_meter, 'Niveaux');
    assert.equal(i18n.it.audio_meter, 'Livelli');
    assert.equal(i18n.pt.audio_meter, 'Níveis');
    assert.equal(i18n.en.audio_meter_left, 'Left');
    assert.equal(i18n.es.audio_meter_left, 'Izquierda');
    assert.equal(i18n.de.audio_meter_right, 'Rechts');
    assert.equal(i18n.fr.audio_meter_right, 'Droite');
    assert.equal(i18n.it.audio_meter_left, 'Sinistra');
    assert.equal(i18n.pt.audio_meter_right, 'Direita');
    assert.match(bundledI18n, /"audio_meter":"Levels"/);
    assert.match(bundledI18n, /"audio_meter_left":"Left"/);
  });

  it('measures stereo RMS and peak in dBFS with held peaks and a clip lamp', () => {
    const sample = visualizer.match(/function sample\(delta\) \{[\s\S]*?\n  \}/)[0];
    assert.match(sample, /const left = readMeterChannel\(meterLeft, meterLeftSamples\);/);
    assert.match(sample, /const right = meterLeft === meterRight \? left : readMeterChannel\(meterRight, meterRightSamples\);/);
    assert.match(sample, /updateMeterChannel\(0, left, delta\);/);
    assert.match(sample, /updateMeterChannel\(1, right, delta\);/);
    assert.match(sample, /meterClipClock = Math\.max\(left\.peak, right\.peak\) >= \.98 \? 1\.4 : Math\.max\(0, meterClipClock - delta\)/);
    assert.match(visualizer, /function readMeterChannel\(source, samples\) \{[\s\S]*?math\.meterDecibels\(Math\.sqrt\(sum \/ samples\.length\), meterFloor\)/);
    assert.match(visualizer, /function updateMeterChannel\(index, levels, delta\) \{[\s\S]*?const holdSeconds = styleConfig\.hold === 'short' \? \.6 : styleConfig\.hold === 'long' \? 2\.2 : 1\.2;[\s\S]*?meterHoldClock\[index\] = holdSeconds;/);
    assert.match(visualizer, /timeDomain = new Float32Array\(analyser\.fftSize\);/);
    assert.match(visualizer, /window\.CVAudioEngine\.getStereoAnalysers\?\.\(\)/);
    assert.match(visualizer, /meterLeft = stereo\.left; meterRight = stereo\.right;/);
    assert.match(visualizer, /meterLeft = meterRight = analyser;\s*meterLeftSamples = meterRightSamples = timeDomain;/);
    assert.match(engine, /splitter = context\.createChannelSplitter\(2\);/);
    assert.match(engine, /limiter\.connect\(splitter\);[\s\S]*?splitter\.connect\(stereoLeft, 0\);[\s\S]*?splitter\.connect\(stereoRight, 1\);/);
    assert.match(engine, /getStereoAnalysers: \(\) => \(stereoLeft && stereoRight \? \{ left: stereoLeft, right: stereoRight \} : null\)/);
    assert.match(visualizer, /if \(mode === 'meter'\) resetMeter\(\);/);
    assert.match(visualizer, /spectrogramLevels\.fill\(0\); spectrogramDirty = true; spectrogramClock = 0;\s*resetMeter\(\);/);
    assert.match(visualizer, /function resetMeter\(\) \{[\s\S]*?meterHoldClock\.fill\(0\); meterClipClock = 0;/);
  });

  it('draws themed stereo rows, ticks, readout and clip lamp inside the caption-safe band', () => {
    const meter = visualizer.match(/function meter\(w, h, unit\) \{[\s\S]*?\n  \}/)[0];
    assert.match(meter, /const area = visualBottom - visualTop;/);
    assert.match(meter, /const blockHeight = barHeight \* 4 \+ rowGap \* 2 \+ groupGap;/);
    assert.match(meter, /const channels = \[0, 1\]\.map\(channel => \{/);
    assert.match(meter, /math\.meterPosition\(rmsDb, meterFloor\)/);
    assert.match(meter, /math\.meterPosition\(peakDb, meterFloor\)/);
    assert.match(meter, /ctx\.fillText\(text\('audio_meter_left'\), left, rows\[0\] - labelSize \* \.3\);/);
    assert.match(meter, /ctx\.fillText\(text\('audio_meter_right'\), left, rows\[2\] - labelSize \* \.3\);/);
    assert.match(meter, /meterTicks/);
    assert.match(meter, /meterGradient/);
    assert.match(meter, /meterHoldClock\[channel\] > 0/);
    assert.match(meter, /palette\.meterClip/);
    assert.match(meter, /ctx\.fillText\(`\$\{Math\.round\(holdDb\)\} dB`/);
    assert.match(visualizer, /if \(!frame && palette && visible\(\)\) paint\(\);/);
    assert.match(visualizer, /cssRgb\(css, '--cyber-ok', rgb\)/);
    assert.match(visualizer, /cssRgb\(css, '--cyber-cache-warning', rgb\)/);
    assert.match(visualizer, /cssRgb\(css, '--cyber-danger', rgb\)/);
    assert.match(visualizer, /else if \(mode === 'meter'\) meter\(w, h, unit\);/);
  });
});

describe('fullscreen audio caption fade', () => {
  it('fades, disables and restores the caption with the player idle state', () => {
    const styles = fs.readFileSync(path.join(root, 'css', 'audio.css'), 'utf8');
    assert.match(styles, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.audio-caption \{ transition: opacity 160ms ease; \}/);
    assert.match(styles, /body\.video-idle \.audio-caption \{ opacity: 0; \}/);
    assert.match(styles, /body\.video-idle \.audio-caption,\s*body\.video-idle \.audio-caption \* \{ pointer-events: none !important; \}/);
    assert.match(player, /const audioCaption = document\.querySelector\('\.audio-caption'\);/);
    assert.match(player, /if \(audioCaption\) audioCaption\.inert = false;/);
    assert.match(player, /if \(audioCaption\) audioCaption\.inert = true;/);
    assert.match(player, /audioCaption\?\.contains\(document\.activeElement\)/);
  });
});
