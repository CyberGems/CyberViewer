/* global state */
'use strict';

// One bounded canvas and one lazy audio graph. Gradients, bands and particle
// links are reused; the 30 fps loop runs only during playback or a short release.
window.CVAudioVisuals = (() => {
  const stage = document.getElementById('audio-stage');
  const caption = stage.querySelector('.audio-caption');
  const canvas = document.getElementById('audio-canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const select = document.getElementById('audio-visualizer');
  const panel = document.getElementById('audio-visualizer-panel');
  const panelToggle = document.getElementById('audio-visualizer-toggle');
  const panelClose = document.getElementById('audio-visualizer-close');
  const panelReset = document.getElementById('audio-visualizer-reset');
  const panelResetAll = document.getElementById('audio-visualizer-reset-all');
  const panelProfile = document.getElementById('audio-visualizer-panel-profile');
  const panelPrev = document.getElementById('audio-visualizer-prev');
  const panelNext = document.getElementById('audio-visualizer-next');
  const panelStyle = document.getElementById('audio-visualizer-panel-style');
  const panelSettings = document.getElementById('audio-visualizer-style-settings');
  const panelEmpty = document.getElementById('audio-visualizer-empty');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const math = window.CVAudioVisualMath;
  const settingsModel = window.CVAudioVisualSettings;
  const defaultSettingsSignature = JSON.stringify(settingsModel.defaults().settings);
  // Every style the picker can reach, in menu order. 'off' stays last so the
  // cycle can step through the visual styles and land on it predictably. The
  // Set derives from the order so the picker, cycling and validation cannot
  // drift apart.
  const order = ['spectrum', 'spectrogram', 'waveform', 'envelope', 'meter', 'radial', 'particles', 'aurora',
    'tunnel', 'terrain', 'helix', 'spiral', 'grid', 'prism', 'off'];
  const styles = new Set(order);
  const bands = new Float32Array(64);
  const peaks = new Float32Array(64);
  const matrix = new window.CVMatrixEnvelope();
  let matrixFrequencies = null;
  let bandRanges = null;
  // Spectrogram history is a fixed-resolution waterfall: 128 columns at the
  // default 24 columns per second hold about 5.3 seconds (slower settings keep
  // a longer history, faster settings a shorter one). Levels stay as intensity
  // bytes so a theme change recolors the stored history through the shared LUT.
  const spectrogramColumns = 128, spectrogramRows = bands.length;
  const spectrogramLevels = new Uint8Array(spectrogramColumns * spectrogramRows);
  let spectrogramClock = 0, spectrogramDirty = true, spectrogramLut = null;
  let spectrogramCanvas = null, spectrogramContext = null, spectrogramImage = null, spectrogramPixels = null;
  // RMS per slice plus its held peak; both accumulate only while playing, so a
  // paused canvas keeps the exact envelope it froze at.
  const slices = new Float32Array(64);
  const slicePeaks = new Float32Array(64);
  const wavePoints = new Float32Array(192);
  const prismTipsX = new Float32Array(48);
  const prismTipsY = new Float32Array(48);
  const spiralMaxArms = 4, spiralPoints = 84;
  // The four Spiral densities share one caption-safe ellipse. Calm drops the
  // orbit guides and beads and turns slower; extra arms thin and dim slightly
  // so the inner arms stay readable around the bright core.
  const spiralVariants = {
    calm: { arms: 2, turns: 1.18, speed: .55, alpha: .78, glow: .62, width: .9, hue: 86, guides: false, beads: false },
    duo: { arms: 2, turns: 1.56, speed: .75, alpha: .92, glow: .88, width: 1.02, hue: 92, guides: true, beads: true },
    trio: { arms: 3, turns: 1.52, speed: .75, alpha: 1, glow: 1, width: 1, hue: 56, guides: true, beads: true },
    quad: { arms: 4, turns: 1.38, speed: .75, alpha: .86, glow: .8, width: .82, hue: 42, guides: true, beads: true }
  };
  const spiralX = new Float32Array(spiralMaxArms * spiralPoints);
  const spiralY = new Float32Array(spiralMaxArms * spiralPoints);
  const spiralValue = new Float32Array(spiralMaxArms * spiralPoints);
  const tunnelRings = 18, tunnelSegments = 64;
  const tunnelX = new Float32Array(tunnelRings * tunnelSegments);
  const tunnelY = new Float32Array(tunnelRings * tunnelSegments);
  const tunnelRingValues = new Float32Array(tunnelRings);
  const tunnelProgress = new Float32Array(tunnelRings);
  const tunnelOrder = Array.from({ length: tunnelRings }, (_, i) => i);
  const tunnelBands = new Float32Array(64);
  const tunnelPeaks = new Float32Array(64);
  const stars = Array.from({ length: 64 }, (_, i) => ({
    angle: i * 2.399963, radius: 0.16 + (i % 17) / 21,
    depth: 0.35 + (i % 5) * 0.16, size: 1 + i % 3
  }));
  const starX = new Float32Array(stars.length);
  const starY = new Float32Array(stars.length);
  const links = stars.map((_, i) => [i, (i + 13) % stars.length]);
  let mode = reducedMotion.matches ? 'off' : 'spectrum';
  try {
    const saved = localStorage.getItem('cv_audio_visualizer');
    if (saved === 'flares') {
      mode = 'prism';
      localStorage.setItem('cv_audio_visualizer', mode);
    } else if (styles.has(saved)) mode = saved;
  } catch (_) { /* optional preferences */ }
  let visualSettings = settingsModel.defaults();
  visualSettings.style = styles.has(mode) ? mode : 'spectrum';
  let visualSignature = JSON.stringify(visualSettings);
  let styleConfig = visualSettings.settings[mode] || {};
  let panelOpened = false, initialized = false, saveTimer = 0, localizedLang = '';
  const panelSettingSelects = [];
  let media = null, image = null, analyser = null;
  let frequencies = null, waveform = null, timeDomain = null;
  let meterLeft = null, meterRight = null, meterLeftSamples = null, meterRightSamples = null;
  let frame = 0, lastPaint = 0, elapsed = 0, level = 0;
  let energy = 0, bass = 0, highs = 0, waveGain = 1, spin = 0, flow = 0;
  let tunnelBass = 0, tunnelEnergy = 0, tunnelHighs = 0, tunnelTravel = 0, tunnelSpin = 0;
  let scopeGain = 1, envelopeClock = 0;
  // Level meter state in dBFS, indexed 0 for left and 1 for right: smoothed
  // RMS, instantaneous peak, a held peak that waits before falling, and the
  // shared latched clip lamp clock.
  const meterFloor = -60;
  const meterTicks = [0, -3, -6, -12, -24, -36, -48, -60];
  const meterRmsDb = new Float32Array(2).fill(meterFloor);
  const meterPeakDb = new Float32Array(2).fill(meterFloor);
  const meterHoldDb = new Float32Array(2).fill(meterFloor);
  const meterHoldClock = new Float32Array(2);
  let meterClipClock = 0;
  let visualTop = 0, visualBottom = 0;
  // Fullscreen audio hides the caption when the HUD idles; this tracks that
  // class so resize can hand the freed lower space to the composition. The
  // band eases toward its target over the same 160 ms as the caption fade.
  let idleLayout = document.body.classList.contains('video-idle');
  const layoutDuration = .16;
  let layoutTop = 0, layoutBottom = 0, layoutFromTop = 0, layoutFromBottom = 0;
  let layoutElapsed = 0, layoutAnimating = false;
  // Style-name flash shown after stepping with the arrows or the keyboard. It
  // is a DOM layer over the canvas, so painting stays free of UI state.
  const flash = document.getElementById('audio-visual-flash');
  const liveRegion = document.getElementById('audio-visual-live');
  let flashTimer = 0;
  const flashMs = 1150;
  // One envelope column every 1/24 s keeps the scroll time-accurate even when
  // frames are dropped; 64 columns hold roughly the last 2.7 seconds.
  const envelopeStep = 1 / 24;
  let palette = null, backdrop = null, barGradient = null, ribbonGradient = null;
  let envelopeTopGradient = null, envelopeBottomGradient = null, envelopeCoreGradient = null;
  let prismGradient = null, meterGradient = null;
  let auroraGradients = [];
  const tau = Math.PI * 2;
  // Horizontal inset of every composition. The canvas spans the whole viewer;
  // this keeps the drawn shapes off the very edge without shrinking them into
  // the caption's narrow column, which the earlier 10% inset did by accident.
  const inset = .04;
  const frameMs = 1000 / 30;
  const text = (key, values) => window.CVI18n.t(key, values);
  const enabled = () => !!image && mode !== 'off' && !reducedMotion.matches;
  const visible = () => enabled() && !document.hidden;
  const playing = () => visible() && image.loaded && !media.paused && !media.ended && !!analyser;

  async function prepare() {
    if (!enabled()) return;
    const ready = await window.CVAudioEngine.prepare();
    if (!ready || analyser) return;
    analyser = window.CVAudioEngine.getAnalyser();
    frequencies = new Uint8Array(analyser.frequencyBinCount);
    matrixFrequencies = new Float32Array(analyser.frequencyBinCount);
    waveform = new Uint8Array(analyser.fftSize);
    waveform.fill(128);
    timeDomain = new Float32Array(analyser.fftSize);
    const stereo = window.CVAudioEngine.getStereoAnalysers?.();
    if (stereo) {
      meterLeft = stereo.left; meterRight = stereo.right;
      meterLeftSamples = new Float32Array(stereo.left.fftSize);
      meterRightSamples = new Float32Array(stereo.right.fftSize);
    } else {
      meterLeft = meterRight = analyser;
      meterLeftSamples = meterRightSamples = timeDomain;
    }
    bandRanges = math.bandRanges(analyser.context.sampleRate, analyser.fftSize, bands.length);
  }

  function color(hue, alpha = 1, lightness = 64) {
    if (palette && palette.light) {
      // The alphas and near-white highlights were tuned against a black
      // field. On the pale one they wash out, so the faint strokes get a
      // nudge and the brightest tones come down to a readable ceiling.
      lightness = Math.min(lightness, 52);
      alpha = Math.min(1, alpha * 1.35);
    }
    return `hsla(${hue}, ${palette.gray ? 0 : 88}%, ${lightness}%, ${alpha})`;
  }

  // Resolve a theme colour token (hex or rgb) to bytes for canvas gradients.
  function cssRgb(css, name, fallback) {
    const raw = css.getPropertyValue(name).trim();
    const long = raw.match(/^#([0-9a-f]{6})$/i);
    if (long) {
      const value = parseInt(long[1], 16);
      return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
    }
    const short = raw.match(/^#([0-9a-f]{3})$/i);
    if (short) return short[1].split('').map(digit => parseInt(digit + digit, 16));
    const parts = raw.match(/[\d.]+/g);
    return parts && parts.length >= 3 ? parts.slice(0, 3).map(Number) : fallback;
  }

  function rebuildPalette() {
    const css = getComputedStyle(document.documentElement);
    const rgb = (css.getPropertyValue('--cyber-accent-rgb').match(/[\d.]+/g) || [0, 212, 255]).map(Number);
    const [r, g, b] = rgb.map(n => n / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let hue = !d ? 195 : max === r ? 60 * ((g - b) / d % 6)
      : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
    hue = (hue + 360) % 360;
    const theme = document.documentElement.dataset.theme || 'cyberviewer';
    const light = theme === 'light';
    // On a pale field the neon strokes wash out: the light theme draws with
    // the darkened accent ink and swaps the "white" highlights for dark ink,
    // so the shapes keep their contrast in both directions.
    const lightness = light ? 42 : 64;
    palette = { hue, gray: d < 0.06, light };
    palette.ink = color(hue, 1, lightness); palette.soft = color(hue, .18, lightness);
    palette.secondary = color(hue + 65, 1, light ? 38 : 64);
    palette.white = light ? '#1f2733' : '#e9faff';
    palette.ground = light ? '#eef2f7' : '#020202';
    palette.cutout = light ? '#eef2f7' : '#020202';
    palette.core = light ? '#ffffff' : '#080f1a';
    palette.deep = color(hue, 1, light ? 36 : 11);
    palette.stars = Array.from({ length: 3 }, (_, i) => color(hue + i * 42, 1, lightness));
    palette.font = css.getPropertyValue('--font-ui').trim() || 'sans-serif';
    // Meter zones follow the theme's status tokens, so the gray theme keeps
    // them neutral and the light theme uses its darker readable inks.
    const meterOk = cssRgb(css, '--cyber-ok', rgb);
    const meterWarn = cssRgb(css, '--cyber-cache-warning', rgb);
    const meterClip = cssRgb(css, '--cyber-danger', rgb);
    palette.meterClip = `rgb(${meterClip[0]}, ${meterClip[1]}, ${meterClip[2]})`;
    const w = canvas.width, h = canvas.height, unit = Math.min(w, h);
    const visualMid = (visualTop + visualBottom) / 2;
    // A near-black neutral field with a faint vignette. Earlier this was an
    // accent wash at 10% lightness, which read as a coloured patch behind every
    // shape and competed with the composition itself. The ground is now a pure
    // grey ramp (R=G=B), so it carries no hue of its own and the accent lives
    // only in the shapes.
    backdrop = ctx.createRadialGradient(w * .5, visualMid, 0, w * .5, visualMid, unit * .78);
    // Still a neutral ramp with no hue of its own: only its direction flips
    // with the theme, so the accent keeps living in the shapes.
    backdrop.addColorStop(0, light ? '#ffffff' : '#070707');
    backdrop.addColorStop(.55, light ? '#f7f9fc' : '#050505');
    backdrop.addColorStop(1, light ? '#eef2f7' : '#020202');
    barGradient = ctx.createLinearGradient(0, visualTop, 0, visualBottom);
    barGradient.addColorStop(0, palette.white); barGradient.addColorStop(.25, color(hue + 60, 1, lightness));
    barGradient.addColorStop(.65, color(hue, 1, lightness)); barGradient.addColorStop(1, color(hue, .15, lightness));
    const meterSpan = Math.min(w * .62, unit * 2.1), meterLeft = (w - meterSpan) / 2;
    const zone = (bytes, alpha) => `rgba(${bytes[0]}, ${bytes[1]}, ${bytes[2]}, ${alpha})`;
    meterGradient = ctx.createLinearGradient(meterLeft, 0, meterLeft + meterSpan, 0);
    meterGradient.addColorStop(0, zone(meterOk, .55));
    meterGradient.addColorStop(.7, zone(meterOk, .95));
    meterGradient.addColorStop(.8, zone(meterWarn, 1));
    meterGradient.addColorStop(.94, zone(meterWarn, 1));
    meterGradient.addColorStop(.95, zone(meterClip, 1));
    meterGradient.addColorStop(1, zone(meterClip, 1));
    ribbonGradient = ctx.createLinearGradient(w * inset, 0, w * (1 - inset), 0);
    ribbonGradient.addColorStop(0, color(hue + 65, .08));
    ribbonGradient.addColorStop(.35, color(hue + 65, .7));
    ribbonGradient.addColorStop(.7, color(hue, .85)); ribbonGradient.addColorStop(1, color(hue, .05));
    // The mirrored crests brighten from a quiet axis toward their own rim, so
    // the centre stays dark instead of washing into a pale band. The RMS core
    // uses an inverted gradient: dark on the centre line, bright at its edges.
    const envelopeAxis = (visualTop + visualBottom) / 2;
    envelopeTopGradient = ctx.createLinearGradient(0, envelopeAxis, 0, visualTop);
    envelopeTopGradient.addColorStop(0, color(hue + 20, .07));
    envelopeTopGradient.addColorStop(.55, color(hue, .4));
    envelopeTopGradient.addColorStop(1, color(hue, .88, 72));
    envelopeBottomGradient = ctx.createLinearGradient(0, envelopeAxis, 0, visualBottom);
    envelopeBottomGradient.addColorStop(0, color(hue + 20, .05));
    envelopeBottomGradient.addColorStop(.55, color(hue + 65, .32));
    envelopeBottomGradient.addColorStop(1, color(hue + 65, .76, 72));
    envelopeCoreGradient = ctx.createLinearGradient(0, visualTop, 0, visualBottom);
    envelopeCoreGradient.addColorStop(0, color(hue + 25, .7, 82));
    envelopeCoreGradient.addColorStop(.45, color(hue + 25, .16, 78));
    envelopeCoreGradient.addColorStop(.5, color(hue + 65, .05, 78));
    envelopeCoreGradient.addColorStop(.55, color(hue + 65, .16, 78));
    envelopeCoreGradient.addColorStop(1, color(hue + 65, .66, 82));
    prismGradient = ctx.createLinearGradient(w * .4, h * .25, w * .5, h * .52);
    prismGradient.addColorStop(0, color(hue + 65, .22, 78));
    prismGradient.addColorStop(.45, color(hue, .12, 42));
    prismGradient.addColorStop(1, color(hue, .03, 16));
    auroraGradients = [0, 1, 2].map(i => {
      const gradient = ctx.createLinearGradient(0, visualTop, 0, visualBottom);
      gradient.addColorStop(0, color(hue + i * 50, 0));
      gradient.addColorStop(.5, color(hue + i * 50, .08));
      gradient.addColorStop(1, color(hue + i * 50, .65));
      return gradient;
    });
    spectrogramLut = math.spectrogramLut(palette);
    spectrogramDirty = true;
  }

  function resize() {
    if (!image || document.hidden) return;
    if (mode === 'off') { canvas.width = 1; canvas.height = 1; layoutAnimating = false; return; }
    if (reducedMotion.matches) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scale = Math.min(window.devicePixelRatio || 1, 1.25, 1440 / rect.width, 810 / rect.height);
    const w = Math.max(1, Math.round(rect.width * scale)), h = Math.max(1, Math.round(rect.height * scale));
    const resized = canvas.width !== w || canvas.height !== h;
    if (resized) { canvas.width = w; canvas.height = h; }
    let nextTop, nextBottom;
    if (idleLayout) {
      nextTop = h * .06;
      nextBottom = h * .94;
    } else {
      const captionRect = caption.getBoundingClientRect();
      nextTop = h * .075;
      nextBottom = Math.max(nextTop + h * .24,
        Math.min(h * .74, (captionRect.top - rect.top) * h / rect.height - h * .018));
    }
    const sameGoal = Math.abs(layoutTop - nextTop) < .01 && Math.abs(layoutBottom - nextBottom) < .01;
    if (!resized && layoutAnimating && sameGoal) return;
    layoutTop = nextTop; layoutBottom = nextBottom;
    const moving = Math.abs(visualTop - layoutTop) > .01 || Math.abs(visualBottom - layoutBottom) > .01;
    if (resized || !palette || reducedMotion.matches || !moving) {
      visualTop = layoutTop; visualBottom = layoutBottom;
      layoutAnimating = false;
      rebuildPalette();
      if (!frame) paint();
      return;
    }
    layoutFromTop = visualTop; layoutFromBottom = visualBottom;
    layoutElapsed = 0;
    layoutAnimating = true;
    if (!frame) {
      if (visible()) { lastPaint = performance.now(); frame = requestAnimationFrame(tick); }
      else paint();
    }
  }

  function advanceLayout(delta) {
    layoutElapsed = Math.min(layoutDuration, layoutElapsed + delta);
    const progress = layoutElapsed / layoutDuration;
    const eased = progress * progress * (3 - 2 * progress);
    visualTop = layoutFromTop + (layoutTop - layoutFromTop) * eased;
    visualBottom = layoutFromBottom + (layoutBottom - layoutFromBottom) * eased;
    if (progress >= 1) {
      visualTop = layoutTop; visualBottom = layoutBottom;
      layoutAnimating = false;
    }
    rebuildPalette();
  }

  function resetMeter() {
    meterRmsDb.fill(meterFloor); meterPeakDb.fill(meterFloor); meterHoldDb.fill(meterFloor);
    meterHoldClock.fill(0); meterClipClock = 0;
  }

  function readMeterChannel(source, samples) {
    source.getFloatTimeDomainData(samples);
    let sum = 0, peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const value = samples[i];
      sum += value * value;
      const magnitude = Math.abs(value);
      if (magnitude > peak) peak = magnitude;
    }
    return {
      rmsDb: math.meterDecibels(Math.sqrt(sum / samples.length), meterFloor),
      peakDb: math.meterDecibels(peak, meterFloor),
      peak
    };
  }

  function updateMeterChannel(index, levels, delta) {
    const rms = meterRmsDb[index], peak = meterPeakDb[index];
    meterRmsDb[index] = rms + (levels.rmsDb - rms) * (1 - Math.exp(-delta / (levels.rmsDb > rms ? .055 : .45)));
    if (levels.peakDb >= peak) meterPeakDb[index] = levels.peakDb;
    else meterPeakDb[index] = peak + (levels.peakDb - peak) * (1 - Math.exp(-delta / .35));
    const holdSeconds = styleConfig.hold === 'short' ? .6 : styleConfig.hold === 'long' ? 2.2 : 1.2;
    if (levels.peakDb >= meterHoldDb[index]) {
      meterHoldDb[index] = levels.peakDb; meterHoldClock[index] = holdSeconds;
    } else if (meterHoldClock[index] > 0) {
      meterHoldClock[index] = Math.max(0, meterHoldClock[index] - delta);
    } else {
      meterHoldDb[index] = Math.max(levels.peakDb, meterHoldDb[index] - delta * 16);
    }
  }

  function sample(delta) {
    analyser.getByteFrequencyData(frequencies);
    if (mode === 'grid') {
      analyser.getFloatFrequencyData(matrixFrequencies);
      matrix.update(matrixFrequencies, analyser.context.sampleRate, delta);
    }
    if (mode === 'meter') {
      const left = readMeterChannel(meterLeft, meterLeftSamples);
      const right = meterLeft === meterRight ? left : readMeterChannel(meterRight, meterRightSamples);
      // Fast RMS attack and a slower fall read like a VU movement; each peak
      // snaps upward, holds for a beat and then falls at a visible rate.
      updateMeterChannel(0, left, delta);
      updateMeterChannel(1, right, delta);
      meterClipClock = Math.max(left.peak, right.peak) >= .98 ? 1.4 : Math.max(0, meterClipClock - delta);
    }
    if (mode === 'waveform' || mode === 'helix' || mode === 'envelope' || mode === 'prism') {
      analyser.getByteTimeDomainData(waveform);
      if (mode !== 'helix' && mode !== 'waveform') {
        let amplitude = .015;
        for (let i = 0; i < waveform.length; i += 4) amplitude = Math.max(amplitude, Math.abs(waveform[i] - 128) / 128);
        waveGain += (Math.min(8, .35 / amplitude) - waveGain) * (1 - Math.exp(-delta / .15));
      }
      if (mode === 'waveform') {
        let sum = 0;
        for (let i = 0; i < waveform.length; i++) {
          const value = (waveform[i] - 128) / 128;
          sum += value * value;
        }
        const rms = Math.sqrt(sum / waveform.length);
        const targetGain = Math.min(3.2, .18 / Math.max(.012, rms));
        scopeGain += (targetGain - scopeGain) * (1 - Math.exp(-delta / .18));
        const sampleWindow = waveform.length / wavePoints.length;
        for (let i = 0; i < wavePoints.length; i++) {
          const start = Math.floor(i * sampleWindow), end = Math.min(waveform.length, Math.ceil((i + 1) * sampleWindow));
          let total = 0;
          for (let j = start; j < end; j++) total += (waveform[j] - 128) / 128;
          const x = i / (wavePoints.length - 1), edge = Math.sin(x * Math.PI);
          const target = Math.tanh(total / Math.max(1, end - start) * scopeGain * 1.3
            + Math.sin(x * tau * 2 + elapsed * .35) * energy * .12) * edge;
          const smooth = 1 - Math.exp(-delta / (Math.abs(target) > Math.abs(wavePoints[i]) ? .085 : .22));
          wavePoints[i] += (target - wavePoints[i]) * smooth;
        }
      }
    }
    if (mode === 'envelope') {
      const last = slices.length - 1;
      // Body is RMS (perceived loudness), the silhouette is true peak: the
      // pairing audio editors use. waveGain normalizes both to the frame.
      let sum = 0, peak = 0;
      for (let i = 0; i < waveform.length; i += 2) {
        const value = (waveform[i] - 128) / 128;
        sum += value * value;
        peak = Math.max(peak, Math.abs(value));
      }
      const rms = Math.sqrt(sum / (waveform.length / 2));
      const body = Math.min(1, rms * waveGain * 2.6);
      const crest = Math.min(1, peak * waveGain * 2.4);
      envelopeClock += delta;
      while (envelopeClock >= envelopeStep) {
        envelopeClock -= envelopeStep;
        // Shift first, then write. Columns the history has not reached yet stay
        // empty and grow in from the right, so the opening reads as a waveform
        // building up instead of a uniform block.
        slices.copyWithin(0, 1); slicePeaks.copyWithin(0, 1);
        slices[last] = body; slicePeaks[last] = crest;
      }
      // Between steps the newest column keeps the loudest sample of its own
      // window; it resets on the next shift, so nothing accumulates across
      // columns the way a running maximum would.
      slices[last] = Math.max(slices[last], body);
      slicePeaks[last] = Math.max(slicePeaks[last], crest);
      // Caps fall at a fixed rate instead of with the level, so transients
      // leave a short readable trail behind the scrolling shape.
      for (let i = 0; i < slices.length; i++) {
        slicePeaks[i] = Math.max(slices[i], slicePeaks[i] - delta * .5);
      }
    }
    let sum = 0, low = 0, top = 0;
    for (let i = 0; i < bands.length; i++) {
      const start = bandRanges[i * 2], end = bandRanges[i * 2 + 1];
      let value = 0;
      for (let j = start; j < end; j++) value = Math.max(value, frequencies[j] / 255);
      const smooth = 1 - Math.exp(-delta / (value > bands[i] ? .045 : .18));
      bands[i] += (value - bands[i]) * smooth;
      peaks[i] = Math.max(bands[i], peaks[i] - delta * .45);
      sum += bands[i]; if (i < 25) low += bands[i]; if (i >= 44) top += bands[i];
    }
    energy += (sum / bands.length - energy) * (1 - Math.exp(-delta / .12));
    bass += (low / 25 - bass) * (1 - Math.exp(-delta / .1));
    highs += (top / (bands.length - 44) - highs) * (1 - Math.exp(-delta / .1));
    if (mode === 'spectrogram') {
      const spectrogramStep = 1 / (styleConfig.speed === 'slow' ? 12 : styleConfig.speed === 'fast' ? 48 : 24);
      spectrogramClock += delta;
      while (spectrogramClock >= spectrogramStep) {
        spectrogramClock -= spectrogramStep;
        spectrogramLevels.copyWithin(0, spectrogramRows);
        const last = (spectrogramColumns - 1) * spectrogramRows;
        for (let i = 0; i < spectrogramRows; i++) {
          spectrogramLevels[last + spectrogramRows - 1 - i] = Math.round(Math.min(1, bands[i] * level) * 255);
        }
        spectrogramDirty = true;
      }
    }
    // Tunnel integrates its own slow motion instead of multiplying phases whose
    // speeds can change abruptly from one audio frame to the next.
    const tunnelSmooth = 1 - Math.exp(-delta / .22);
    for (let i = 0; i < bands.length; i++) {
      tunnelBands[i] += (bands[i] - tunnelBands[i]) * tunnelSmooth;
      tunnelPeaks[i] = Math.max(tunnelBands[i], tunnelPeaks[i] - delta * .24);
    }
    tunnelBass += (bass - tunnelBass) * (1 - Math.exp(-delta / .28));
    tunnelEnergy += (energy - tunnelEnergy) * (1 - Math.exp(-delta / .24));
    tunnelHighs += (highs - tunnelHighs) * (1 - Math.exp(-delta / .24));
    const tunnelSpeed = visualSettings.settings.tunnel.speed === 'slow' ? .65
      : visualSettings.settings.tunnel.speed === 'fast' ? 1.5 : 1;
    tunnelTravel += delta * level * (.035 + tunnelBass * .085 + tunnelEnergy * .018) * tunnelSpeed;
    tunnelSpin += delta * level * (.028 + tunnelEnergy * .06 + tunnelHighs * .018) * tunnelSpeed;
  }

  function line(points, yFor, width, stroke) {
    ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.beginPath();
    for (let i = 0; i < points; i++) {
      const x = canvas.width * (inset + (1 - inset * 2) * i / (points - 1)), y = yFor(i);
      if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function spectrum(w, h, unit) {
    const span = w * (1 - inset * 2), step = span / bands.length;
    const baseline = visualBottom - h * .025, maxBar = baseline - visualTop - unit * .012;
    // A gentle sway keeps the whole array breathing with the track's energy.
    const sway = Math.sin(elapsed * .7) * unit * .012 * (.25 + energy) * level;
    ctx.fillStyle = palette.soft; ctx.fillRect(w * inset, baseline + 1, span, 1);
    ctx.fillStyle = color(palette.hue, .08 + bass * level * .4);
    ctx.fillRect(w * inset, baseline + 3, span, unit * .005);
    for (let i = 0; i < bands.length; i++) {
      const value = bands[i] * level, bar = math.spectrumHeight(value, unit, maxBar);
      const x = (w - span) / 2 + i * step + sway, width = Math.max(2, step * .64);
      ctx.fillStyle = barGradient; ctx.fillRect(x, baseline - bar, width, bar);
      // A bounded reflection and two crisp facets give depth without blurs.
      ctx.globalAlpha = .15; ctx.fillRect(x, baseline + 5, width, Math.min(bar * .12, h * .02)); ctx.globalAlpha = 1;
      ctx.fillStyle = color(palette.hue, .2 + value * .45, 92);
      ctx.fillRect(x, baseline - bar, Math.max(1, width * .12), bar);
      // Caps flare up while a band is still touching its recent peak. The cap
      // uses the same height curve as the bar, so at rest it stays just above
      // the bar top instead of sinking inside taller bars.
      if (styleConfig.peaks !== 'hide') {
        const hot = 1 - Math.min(1, (peaks[i] - bands[i]) * 4);
        ctx.fillStyle = palette.white;
        ctx.globalAlpha = .2 + level * .5 + hot * .3;
        const peak = Math.min(1, peaks[i] * level);
        ctx.fillRect(x, baseline - math.spectrumHeight(peak, unit, maxBar) - 4, width, 2);
        ctx.globalAlpha = 1;
      }
      // Crosscuts in the field colour make these feel like stacked cells.
      ctx.fillStyle = palette.cutout;
      const segments = Math.min(22, Math.floor(bar / (unit * .015)));
      for (let j = 1; j <= segments; j++) ctx.fillRect(x, baseline - j * unit * .015, width, 1);
    }
  }

  function ribbon(w, h, unit) {
    const area = visualBottom - visualTop, mid = (visualTop + visualBottom) / 2;
    const up = Math.min(h * .33, area * .46), down = Math.min(h * .2, area * .3);
    const gain = styleConfig.gain === 'low' ? .7 : styleConfig.gain === 'high' ? 1.35 : 1;
    const cy = mid - (bass - .25) * unit * .04 * level, n = wavePoints.length;
    ctx.fillStyle = ribbonGradient; ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = w * (inset + (1 - inset * 2) * i / (n - 1));
      const y = cy + wavePoints[i] * level * gain * up;
      if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(w * (inset + (1 - inset * 2) * i / (n - 1)), cy - wavePoints[i] * level * gain * down);
    ctx.closePath(); ctx.fill();
    const top = i => cy + wavePoints[i] * level * gain * up;
    line(n, top, unit * .014, color(palette.hue, .08));
    line(n, top, Math.max(1.5, unit * .003 * (1 + bass * .9)), palette.ink);
    line(n, i => cy - wavePoints[i] * level * gain * down, Math.max(1, unit * .002), palette.secondary);
    line(n, i => cy + wavePoints[i] * level * gain * down * .5, 1, color(palette.hue + 35, .3));
    // Echo ghosts trail the crests so the ribbon reads as moving energy.
    line(n, i => cy + wavePoints[i] * level * gain * up * .62 + unit * .012, 1, color(palette.hue + 20, .2 + level * .16));
    line(n, i => cy - wavePoints[i] * level * gain * down * .5 - unit * .012, 1, color(palette.hue + 65, .14 + level * .12));
    for (const x of [w * inset, w * (1 - inset)]) {
      ctx.fillStyle = palette.white; ctx.beginPath(); ctx.arc(x, cy, unit * .003, 0, tau); ctx.fill();
    }
  }

  // A scrolling audio-envelope view: the classic editor waveform, a two-tone
  // peak silhouette around a dark centre axis with the RMS ribbon traced
  // inside it as a lit-edged core.
  function envelope(w, h, unit) {
    const span = w * (1 - inset * 2), step = span / (slices.length - 1);
    const axis = (visualTop + visualBottom) / 2;
    const heightScale = styleConfig.height === 'compact' ? .72 : styleConfig.height === 'tall' ? 1.1 : 1;
    const max = Math.min(h * .3, (visualBottom - visualTop) * .44) * heightScale;
    const xAt = i => w * inset + i * step;
    // The history enters at the right edge and scrolls left. While a track
    // starts, the columns it has not reached hold zero and simply show the
    // axis, so the shape visibly grows out of the right side.
    ctx.fillStyle = color(palette.hue, .12 + bass * level * .2);
    ctx.fillRect(w * inset, axis - .5, span, 1);
    const top = i => axis - Math.min(1, slicePeaks[i] * level) * max;
    const bottom = i => axis + Math.min(1, slicePeaks[i] * level) * max;
    const fillHalf = (curve, gradient, alpha) => {
      ctx.fillStyle = gradient; ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(xAt(0), axis);
      for (let i = 0; i < slices.length; i++) ctx.lineTo(xAt(i), curve(i));
      ctx.lineTo(xAt(slices.length - 1), axis);
      ctx.closePath(); ctx.fill();
    };
    fillHalf(top, envelopeTopGradient, .55 + level * .35);
    fillHalf(bottom, envelopeBottomGradient, .55 + level * .35);
    // The RMS body sits inside as a narrower ribbon whose centre line stays
    // dark and whose edges glow, so it separates from the crests without a
    // flat pale fill.
    const rmsTop = i => axis - Math.min(1, slices[i] * level) * max * .82;
    const rmsBottom = i => axis + Math.min(1, slices[i] * level) * max * .82;
    fillHalf(rmsTop, envelopeCoreGradient, .48 + level * .35);
    fillHalf(rmsBottom, envelopeCoreGradient, .48 + level * .35);
    // Crisp crest and RMS edges keep the silhouette legible at a glance.
    ctx.globalAlpha = .55 + level * .45;
    line(slices.length, top, Math.max(1.5, unit * .0026), palette.white);
    ctx.globalAlpha = .38 + level * .38;
    line(slices.length, bottom, Math.max(1.2, unit * .0022), palette.secondary);
    ctx.globalAlpha = .28 + level * .3;
    line(slices.length, rmsTop, 1, color(palette.hue + 25, .92, palette.light ? 38 : 86));
    line(slices.length, rmsBottom, 1, color(palette.hue + 65, .85, palette.light ? 38 : 82));
    ctx.globalAlpha = 1;
  }

  function eclipse(w, h, unit) {
    const cx = w * .5, cy = (visualTop + visualBottom) / 2, radius = unit * (.16 + bass * level * .025);
    const count = 96;
    ctx.fillStyle = palette.core; ctx.beginPath(); ctx.arc(cx, cy, radius * .96, 0, tau); ctx.fill();
    ctx.strokeStyle = palette.soft; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, radius * 1.12, 0, tau); ctx.stroke();
    // Strong bass sends a faint pressure ring past the crown.
    const shock = Math.max(0, bass - .3);
    if (shock > 0) {
      ctx.strokeStyle = palette.secondary; ctx.globalAlpha = shock * 1.1 * level;
      ctx.lineWidth = unit * .004;
      ctx.beginPath(); ctx.arc(cx, cy, radius * 1.3 + shock * unit * .12, 0, tau); ctx.stroke();
    }
    for (let i = 0; i < count; i++) {
      // Mirrored frequency arcs form a balanced crown instead of one spike.
      const bin = Math.floor((i < count / 2 ? i : count - 1 - i) / (count / 2) * 63);
      const value = bands[bin] * level, angle = i / count * tau - Math.PI / 2;
      const outer = radius * 1.12 + unit * (.008 + value * .15);
      ctx.strokeStyle = i < count / 2 ? palette.ink : palette.secondary;
      ctx.globalAlpha = .18 + value * .8; ctx.lineWidth = Math.max(1.5, unit * .003);
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(angle) * radius * 1.12, cy + Math.sin(angle) * radius * 1.12);
      ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer); ctx.stroke();
      if (value > .55 && i % 12 === 0) {
        ctx.fillStyle = palette.white; ctx.globalAlpha = value * level * .8;
        ctx.beginPath(); ctx.arc(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer, unit * .004, 0, tau); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    if (styleConfig.orbits !== 'hide') {
      // A dashed halo slowly orbiting the eclipse speeds up with the energy.
      ctx.setLineDash([unit * .012, unit * .02]);
      ctx.lineDashOffset = -spin * unit * .6;
      ctx.strokeStyle = palette.ink; ctx.globalAlpha = .1 + level * .3;
      ctx.lineWidth = Math.max(1, unit * .002);
      ctx.beginPath(); ctx.arc(cx, cy, radius * 1.34, 0, tau); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      for (let i = 0; i < 3; i++) {
        const angle = elapsed * (.16 + i * .04) * (i % 2 ? -1 : 1) + i * 2.1;
        ctx.strokeStyle = i % 2 ? palette.secondary : palette.ink;
        ctx.globalAlpha = .16 + level * .55; ctx.lineWidth = unit * (i ? .002 : .005);
        ctx.beginPath(); ctx.arc(cx, cy, radius * (.77 + i * .115), angle, angle + Math.PI * (1.05 + energy * level)); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = palette.ink; ctx.globalAlpha = .2 + bass * level;
    ctx.beginPath(); ctx.arc(cx, cy, unit * (.006 + bass * level * .015), 0, tau); ctx.fill(); ctx.globalAlpha = 1;
  }

  function constellation(w, h, unit) {
    const cx = w * .5, cy = (visualTop + visualBottom) / 2;
    for (let i = 0; i < stars.length; i++) {
      const p = stars[i], value = bands[i] * level;
      // Each star twists a little further when its own band gets loud.
      const angle = p.angle + elapsed * (.045 + p.depth * .04) + bands[i] * .3;
      const radius = unit * p.radius * (.32 + value * .07 + bass * level * .035);
      starX[i] = cx + Math.cos(angle) * radius * 1.6;
      starY[i] = cy + Math.sin(angle) * radius * .75;
    }
    ctx.strokeStyle = palette.ink; ctx.lineWidth = 1;
    // Fixed sparse links replace any quadratic nearest-neighbour search.
    if (styleConfig.links !== 'hide') {
      for (const [a, b] of links) {
        ctx.globalAlpha = .035 + (bands[a] + bands[b]) * level * .12;
        ctx.beginPath(); ctx.moveTo(starX[a], starY[a]); ctx.lineTo(starX[b], starY[b]); ctx.stroke();
      }
    }
    for (let i = 0; i < stars.length; i++) {
      const p = stars[i], value = bands[i] * level, x = starX[i], y = starY[i];
      const twinkle = .8 + .2 * Math.sin(elapsed * 2.5 + i * 1.7);
      ctx.fillStyle = palette.stars[i % 3];
      ctx.globalAlpha = (.08 + p.depth * .16 + value * .7) * twinkle;
      ctx.beginPath(); ctx.arc(x, y, unit * (.0015 + p.size * .001 + value * .006), 0, tau); ctx.fill();
      if (i % 4 === 0) {
        const size = unit * (.004 + value * .016);
        ctx.strokeStyle = palette.stars[i % 3]; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x - size, y); ctx.lineTo(x + size, y);
        ctx.moveTo(x, y - size); ctx.lineTo(x, y + size); ctx.stroke();
      }
    }
    // A calm core keeps the constellation anchored and pulses with the bass.
    ctx.fillStyle = palette.ink; ctx.globalAlpha = .1 + bass * level * .45;
    ctx.beginPath(); ctx.arc(cx, cy, unit * (.004 + bass * level * .011), 0, tau); ctx.fill();
    ctx.strokeStyle = palette.ink; ctx.globalAlpha = .08 + bass * level * .3; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, unit * (.011 + bass * level * .03), 0, tau); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function aurora(w, h, unit) {
    const count = 112;
    const response = Math.min(1, energy * 3.2 + bass * .45 + highs * .7);
    const area = visualBottom - visualTop;
    const layers = styleConfig.layers === '1' ? 1 : styleConfig.layers === '2' ? 2 : 3;
    for (let layer = layers - 1; layer >= 0; layer--) {
      const cy = visualTop + area * (.42 + layer * .09);
      const roomDown = Math.max(h * .04, visualBottom - cy - unit * .015);
      const roomUp = Math.max(h * .04, cy - visualTop);
      const heightAt = i => {
        const x = i / (count - 1), edge = Math.pow(Math.sin(x * Math.PI), .7);
        const value = bands[Math.floor(x * 63)] * .2 + bass * (1 - x) * .7 + energy * x;
        const drift = (.018 + energy * .85 + bass * .1) * level;
        const ripple = (.008 + highs * .16) * level;
        const raw = edge * (Math.sin(x * 5 + elapsed * .4 + layer * 1.2) * drift
          + Math.sin(x * 11 - elapsed * .25 + layer) * ripple
          + value * .13) * h * level;
        // Soft-limit each curtain to the measured band so loud passages flatten
        // near the caption instead of washing behind it.
        const room = raw >= 0 ? roomDown : roomUp;
        return cy + Math.sign(raw) * room * (1 - Math.exp(-Math.abs(raw) / room));
      };
      ctx.fillStyle = auroraGradients[layer]; ctx.globalAlpha = .035 + response * .82;
      ctx.beginPath(); ctx.moveTo(w * inset, Math.max(visualTop, cy - unit * (.03 + response * .16) * level));
      for (let i = 0; i < count; i++) ctx.lineTo(w * (inset + (1 - inset * 2) * i / (count - 1)), heightAt(i));
      for (let i = count - 1; i >= 0; i--) {
        const edge = Math.sin(i / (count - 1) * Math.PI);
        ctx.lineTo(w * (inset + (1 - inset * 2) * i / (count - 1)), heightAt(i) - unit * (.035 + response * .22) * edge * level);
      }
      ctx.closePath(); ctx.fill();
      // Crests glow brighter when cymbals and highs carry the track.
      ctx.globalAlpha = .02 + response * .48 + highs * .5;
      line(count, heightAt, Math.max(1, unit * (.0016 + response * .002 + highs * .001)), palette.stars[layer]);
    }
    // Treble-driven speckles shimmer over the curtains.
    for (let i = 0; i < 30; i++) {
      if (highs * level < .025) break;
      const x = w * (.12 + ((i * 61) % 76) / 100), y = h * (.16 + ((i * 37) % 28) / 100);
      const shimmer = .5 + .5 * Math.sin(elapsed * 1.4 + i * 2.4);
      ctx.fillStyle = palette.stars[i % 3];
      ctx.globalAlpha = (.04 + .42 * shimmer * shimmer) * (.25 + highs * 1.5) * level;
      ctx.beginPath(); ctx.arc(x, y, unit * .0018, 0, tau); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // A spectral wireframe tunnel: every ring is deformed by its own frequency
  // band, while bass drives the forward rush and highs light the outer sparks.
  function tunnel(w, h, unit) {
    const cx = w * .5 + Math.sin(elapsed * .16) * unit * .004 * tunnelEnergy * level;
    const cy = (visualTop + visualBottom) / 2 + Math.cos(elapsed * .13) * unit * .004 * tunnelEnergy * level;
    const travel = tunnelTravel;
    for (let i = 0; i < tunnelRings; i++) {
      const progress = (i / tunnelRings + travel) % 1;
      tunnelProgress[i] = progress;
      tunnelOrder[i] = i;
      const depth = Math.pow(progress, 1.6);
      const baseRadius = unit * (.018 + depth * .63);
      let total = 0, peak = 0;
      for (let s = 0; s < tunnelSegments; s++) {
        const mirrored = s <= tunnelSegments / 2 ? s : tunnelSegments - s;
        const spectralPhase = (progress * .32 + mirrored / tunnelSegments * .55) % 1;
        const spectralIndex = spectralPhase * 63, band = Math.floor(spectralIndex), frac = spectralIndex - band;
        const nextBand = (band + 1) % tunnelBands.length;
        const value = (tunnelBands[band] * (1 - frac) + tunnelBands[nextBand] * frac) * level;
        const transient = Math.max(0, (tunnelPeaks[band] * (1 - frac) + tunnelPeaks[nextBand] * frac)
          - (tunnelBands[band] * (1 - frac) + tunnelBands[nextBand] * frac)) * level;
        const angle = s / tunnelSegments * tau + tunnelSpin * (.22 + progress * .32);
        const flutter = Math.sin(angle * 3 + progress * 9 - tunnelSpin * 1.2) * tunnelEnergy * level * .012;
        const deformation = (Math.pow(value, .9) * .085 + transient * .028 + flutter) * (.35 + progress * .65);
        const radius = baseRadius * (1 + deformation);
        const offset = i * tunnelSegments + s;
        tunnelX[offset] = cx + Math.cos(angle) * radius;
        tunnelY[offset] = cy + Math.sin(angle) * radius;
        total += value; peak = Math.max(peak, value);
      }
      tunnelRingValues[i] = total / tunnelSegments;
      const fade = Math.sin(progress * Math.PI);
      const value = tunnelRingValues[i];
      ctx.strokeStyle = i % 3 === 1 ? palette.secondary : i % 3 === 2 ? palette.white : palette.ink;
      ctx.globalAlpha = fade * (.025 + value * .58 + peak * .12) * (.3 + level * .7);
      ctx.lineWidth = Math.max(1, unit * (.0009 + progress * .0022 + value * .0018));
      const offset = i * tunnelSegments, last = offset + tunnelSegments - 1;
      ctx.beginPath();
      ctx.moveTo((tunnelX[offset] + tunnelX[last]) / 2, (tunnelY[offset] + tunnelY[last]) / 2);
      for (let s = 0; s < tunnelSegments; s++) {
        const current = offset + s, next = offset + (s + 1) % tunnelSegments;
        ctx.quadraticCurveTo(tunnelX[current], tunnelY[current],
          (tunnelX[current] + tunnelX[next]) / 2, (tunnelY[current] + tunnelY[next]) / 2);
      }
      ctx.closePath(); ctx.stroke();
    }

    tunnelOrder.sort((a, b) => tunnelProgress[a] - tunnelProgress[b]);
    for (let s = 0; s < tunnelSegments; s += 6) {
      const band = Math.floor((s % (tunnelSegments / 2)) / (tunnelSegments / 2) * 63);
      const value = tunnelBands[band] * level;
      ctx.strokeStyle = color(palette.hue + band / 63 * 80);
      ctx.globalAlpha = .008 + value * .14 * level;
      ctx.lineWidth = Math.max(1, unit * (.0007 + value * .0008));
      ctx.beginPath();
      for (let r = 0; r < tunnelRings; r++) {
        const offset = tunnelOrder[r] * tunnelSegments + s;
        if (!r) ctx.moveTo(tunnelX[offset], tunnelY[offset]); else ctx.lineTo(tunnelX[offset], tunnelY[offset]);
      }
      ctx.stroke();
    }

    const outer = tunnelOrder[tunnelRings - 1];
    if (tunnelHighs * level > .04) {
      ctx.fillStyle = palette.white;
      for (let s = 0; s < tunnelSegments; s += 6) {
        const band = Math.floor((s % (tunnelSegments / 2)) / (tunnelSegments / 2) * 63);
        const value = tunnelBands[band] * level;
        if (value < .28) continue;
        const offset = outer * tunnelSegments + s;
        ctx.globalAlpha = (.08 + tunnelHighs * .4) * value * level;
        ctx.beginPath(); ctx.arc(tunnelX[offset], tunnelY[offset], unit * (.001 + value * .0015), 0, tau); ctx.fill();
      }
    }
    ctx.fillStyle = palette.ink;
    ctx.globalAlpha = .06 + tunnelBass * level * .4;
    ctx.beginPath(); ctx.arc(cx, cy, unit * (.008 + tunnelBass * level * .025 + tunnelEnergy * level * .006), 0, tau); ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Layered ridges scroll at parallax speeds with the spectrum as skyline.
  function terrain(w, h, unit) {
    const rows = styleConfig.rows === '3' ? 3 : styleConfig.rows === '5' ? 5 : 7;
    const cols = 72, left = w * inset, span = w * (1 - inset * 2);
    const floor = visualBottom - h * .008, area = visualBottom - visualTop;
    for (let r = 0; r < rows; r++) {
      const depth = r / (rows - 1);
      const cy = visualTop + area * (.02 + depth * .82);
      const t0 = flow * (.1 + depth * .45) + r * .41;
      const amp = area * (.035 + depth * .09) * (.12 + energy * 1.8) * level;
      ctx.beginPath(); ctx.moveTo(left, floor);
      for (let c = 0; c < cols; c++) {
        const x = left + span * c / (cols - 1);
        const t = (c / (cols - 1) * 1.6 + t0) % 1;
        const index = t * 63, base = Math.floor(index), frac = index - base;
        const value = (bands[base] * (1 - frac) + bands[(base + 1) % 64] * frac) * level;
        ctx.lineTo(x, cy - (Math.sin(t * tau * 2 + r * 2.1) * .18 + value * 1.15) * amp);
      }
      ctx.lineTo(left + span, floor); ctx.closePath();
      ctx.fillStyle = palette.deep;
      ctx.globalAlpha = .05 + depth * .08 + energy * .65;
      ctx.fill();
      ctx.strokeStyle = r % 2 ? palette.ink : palette.secondary;
      ctx.globalAlpha = .02 + depth * .05 + energy * .45;
      ctx.lineWidth = Math.max(1, unit * (.0012 + depth * .0022));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Twin strands rotate through each other, amplitude riding the waveform.
  function helix(w, h, unit) {
    const n = 96, cy = (visualTop + visualBottom) / 2, left = w * inset, span = w * (1 - inset * 2);
    const response = Math.min(1, energy * 3.2 + bass * .45);
    const ampScale = styleConfig.amplitude === 'low' ? .7 : styleConfig.amplitude === 'high' ? 1.35 : 1;
    const amp = h * (.025 + response * .16) * level * ampScale;
    const sway = i => {
      const x = i / (n - 1);
      return Math.sin(x * tau * 1.6 - spin * 2.4) * Math.sin(x * Math.PI);
    };
    const wave = i => {
      const x = i / (n - 1);
      const sample = waveform ? (waveform[Math.floor(x * (waveform.length - 1))] - 128) / 128 : 0;
      return sample * Math.sin(x * Math.PI);
    };
    const spectral = i => bands[Math.floor(i / (n - 1) * 63)] * Math.sin(i / (n - 1) * tau * 3 + spin);
    const xAt = i => left + span * i / (n - 1);
    const strandA = i => cy + (sway(i) * .55 + wave(i) * .55 + spectral(i) * .16) * amp;
    const strandB = i => cy + (-sway(i) * .55 + wave(i) * .55 - spectral(i) * .16) * amp;
    ctx.globalAlpha = .08 + response * .92;
    line(n, strandA, Math.max(1, unit * (.0024 + response * .0025)), palette.ink);
    line(n, strandB, Math.max(1, unit * (.002 + response * .0025)), palette.secondary);
    for (let i = 4, j = 0; i < n - 4; i += 6, j++) {
      const value = bands[Math.floor(i * .7) % bands.length] * level;
      if (value < .015) continue;
      ctx.strokeStyle = color(palette.hue + (j % 2 ? 65 : 0), .04 + value * 1.2);
      ctx.lineWidth = Math.max(1, unit * (.0014 + value * .0016));
      ctx.beginPath(); ctx.moveTo(xAt(i), strandA(i)); ctx.lineTo(xAt(i), strandB(i)); ctx.stroke();
    }
    if (response > .03) {
      ctx.fillStyle = palette.white; ctx.globalAlpha = .08 + response * .65;
      for (let i = 11; i < n; i += 24) {
        ctx.beginPath(); ctx.arc(xAt(i), strandA(i), unit * (.0015 + response * .0015), 0, tau); ctx.fill();
        ctx.beginPath(); ctx.arc(xAt(i), strandB(i), unit * (.0015 + response * .0015), 0, tau); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // Spiral arms wrap the spectrum around a luminous core: bass swells the
  // orbit, each band pushes its stretch outward and the strongest frequencies
  // light beads along the curve. Every density shares the same ellipse bounds
  // so every rotation stays inside the caption-safe band.
  function spiral(w, h, unit) {
    const cx = w * .5, cy = (visualTop + visualBottom) / 2;
    const area = visualBottom - visualTop;
    const ry = Math.max(unit * .04, area * .44);
    const rx = Math.min(w * (1 - inset * 2) * .42, Math.max(ry * 1.65, unit * .48));
    const response = Math.min(1, energy * 3.2 + bass * .45 + highs * .7);
    const variant = spiralVariants[styleConfig.style] || spiralVariants.trio;
    const rotation = spin * .75 * variant.speed;
    const turns = variant.turns;
    const lightBase = palette.light ? 32 : 56;
    if (variant.guides) {
      ctx.strokeStyle = palette.soft;
      ctx.lineWidth = Math.max(1, unit * .0012);
      ctx.setLineDash([unit * .015, unit * .026]);
      ctx.lineDashOffset = -spin * unit * .35;
      for (let ring = 1; ring <= 2; ring++) {
        const scale = ring === 1 ? .84 : .98;
        ctx.globalAlpha = .3 + response * .22;
        ctx.beginPath(); ctx.ellipse(cx, cy, rx * scale, ry * scale, 0, 0, tau); ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = color(palette.hue + 52, .04 + bass * level * .13);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * (.42 + bass * level * .16), ry * (.42 + bass * level * .16), 0, 0, tau);
    ctx.fill();
    ctx.fillStyle = color(palette.hue + 110, .03 + response * .06);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * (.74 + response * .1), ry * (.74 + response * .1), 0, 0, tau);
    ctx.fill();
    for (let arm = 0; arm < variant.arms; arm++) {
      const phase = arm * tau / variant.arms + rotation;
      const armHue = palette.hue + arm * (variant.hue / variant.arms);
      const armLight = lightBase + arm * 6;
      const base = arm * spiralPoints;
      for (let i = 0; i < spiralPoints; i++) {
        const t = i / (spiralPoints - 1);
        const band = (Math.floor(t * 61) + arm * 17) % bands.length;
        const value = bands[band] * level;
        const theta = phase + t * turns * tau
          + Math.sin(t * 3.1 + elapsed * .22 + arm * 1.7) * (.018 + value * .025);
        const radius = Math.min(1.035, (.09 + .91 * Math.pow(t, .86))
          * (.96 + bass * level * .055 + response * .025) + value * (.095 + bass * level * .035));
        spiralX[base + i] = cx + Math.cos(theta) * radius * rx;
        spiralY[base + i] = cy + Math.sin(theta) * radius * ry;
        spiralValue[base + i] = value;
      }
      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(spiralX[base], spiralY[base]);
        for (let i = 1; i < spiralPoints; i++) ctx.lineTo(spiralX[base + i], spiralY[base + i]);
      };
      // A wide translucent pass fakes a glow without a per-frame blur.
      trace();
      ctx.strokeStyle = color(armHue + 12, .07 + response * .22, armLight);
      ctx.globalAlpha = .55 * variant.glow;
      ctx.lineWidth = Math.max(2, unit * (.012 + response * .007) * variant.width);
      ctx.stroke();
      trace();
      ctx.strokeStyle = color(armHue, 1, armLight);
      ctx.globalAlpha = (.05 + response * .82) * variant.alpha;
      ctx.lineWidth = Math.max(1, unit * (.0032 + response * .0026) * variant.width);
      ctx.stroke();
      trace();
      ctx.strokeStyle = palette.white;
      ctx.globalAlpha = (.03 + response * .22) * variant.glow;
      ctx.lineWidth = Math.max(1, unit * .0012);
      ctx.stroke();
      if (variant.beads) {
        for (let i = 8; i < spiralPoints; i += 5) {
          const value = spiralValue[base + i];
          if (value < .03) continue;
          const x = spiralX[base + i], y = spiralY[base + i];
          const size = unit * (.0016 + value * .0052 + bass * level * .0014);
          ctx.fillStyle = color(armHue + 18, 1, palette.light ? 34 : 78);
          ctx.globalAlpha = .16 + value * .84;
          ctx.beginPath(); ctx.arc(x, y, size, 0, tau); ctx.fill();
          if (value > .55) {
            ctx.fillStyle = palette.white;
            ctx.globalAlpha = .25 + (value - .55) * .7;
            ctx.beginPath(); ctx.arc(x, y, size * .42, 0, tau); ctx.fill();
          }
        }
      }
      const tip = base + spiralPoints - 1;
      ctx.fillStyle = palette.white;
      ctx.globalAlpha = .12 + response * .55;
      ctx.beginPath(); ctx.arc(spiralX[tip], spiralY[tip], unit * (.0022 + response * .0018), 0, tau); ctx.fill();
    }
    const core = unit * (.005 + bass * level * .019 + response * .003);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color(palette.hue + 52, .12 + response * .26, palette.light ? 36 : 68);
    ctx.beginPath(); ctx.arc(cx, cy, core * 2.7, 0, tau); ctx.fill();
    ctx.fillStyle = palette.white;
    ctx.globalAlpha = .14 + bass * level * .72;
    ctx.beginPath(); ctx.arc(cx, cy, core, 0, tau); ctx.fill();
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = .18 + response * .35;
    ctx.lineWidth = Math.max(1, unit * .0016);
    ctx.beginPath(); ctx.arc(cx, cy, core * 1.85, 0, tau); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // An LED wall: columns climb per frequency, caps fall, top cells blink.
  function ledGrid(w, h, unit) {
    const gap = unit * .01, bottom = visualBottom - h * .02, available = bottom - visualTop;
    const cellScale = styleConfig.resolution === 'coarse' ? 1.3 : styleConfig.resolution === 'fine' ? .78 : 1;
    let cell = Math.min(unit * .045 * cellScale, available / 8 - gap);
    // Square cells never stretch: wider windows get more columns and taller
    // windows get more rows inside the caption-safe composition.
    let cols = Math.round((w * (1 - inset * 2) + gap) / (cell + gap));
    cols = Math.max(16, Math.min(64, cols));
    cell = Math.min(cell, (w * (1 - inset * 2) + gap) / cols - gap);
    const rows = Math.max(8, Math.min(16, Math.round((available + gap) / (cell + gap))));
    cell = Math.min(cell, (available + gap) / rows - gap);
    cols = Math.max(16, Math.min(64, Math.round((w * (1 - inset * 2) + gap) / (cell + gap))));
    cell = Math.min(cell, (w * (1 - inset * 2) + gap) / cols - gap);
    const left = (w - (cols * (cell + gap) - gap)) / 2;
    ctx.fillStyle = palette.soft;
    ctx.fillRect(left - gap, bottom + gap * .5, cols * (cell + gap), Math.max(1, unit * .002));
    for (let c = 0; c < cols; c++) {
      const position = c / (cols - 1), value = matrix.at(position) * level;
      const peak = Math.min(rows, Math.max(.5, matrix.at(position, true) * level * rows + .5));
      const x = left + c * (cell + gap), lit = value * rows;
      ctx.fillStyle = barGradient;
      for (let r = 0; r < rows; r++) {
        let alpha = Math.min(1, Math.max(0, lit - r)) * (.25 + r / rows * .65);
        if (alpha <= 0) continue;
        if (r === Math.floor(lit - 1)) alpha *= .6 + .4 * Math.sin(elapsed * 5 + c * 1.3);
        ctx.globalAlpha = alpha;
        ctx.fillRect(x, bottom - (r + 1) * (cell + gap) + gap, cell, cell);
      }
      ctx.fillStyle = palette.white;
      ctx.globalAlpha = .3 + level * .4;
      ctx.fillRect(x, bottom - peak * (cell + gap) + gap * .25, cell, Math.max(1.5, unit * .0025));
    }
    ctx.globalAlpha = 1;
  }

  function prism(w, h, unit) {
    const cx = w * .43, cy = (visualTop + visualBottom) / 2, radius = unit * (.052 + bass * level * .024);
    const apexX = cx - radius, faceX = cx + radius * .72;
    const faceTop = cy - radius * .9, faceBottom = cy + radius * .9;
    const spreadScale = styleConfig.spread === 'narrow' ? .82 : styleConfig.spread === 'wide' ? 1.18 : 1;
    const count = prismTipsX.length, spread = (.62 + energy * level * .22) * spreadScale;
    // Keep the fan inside the caption-safe band: the widest angle plus the
    // loudest reach give the worst-case vertical travel from each face edge.
    const room = Math.max(0, Math.min(visualBottom - faceBottom, faceTop - visualTop));
    const reachLimit = room / (.62 * Math.max(.05, Math.sin(spread + .03)) * 1.04);
    const maxReach = Math.min(w * .54, unit * .78, reachLimit);
    const beamLeft = w * .055, beamPoints = 96;

    ctx.beginPath();
    for (let i = 0; i < beamPoints; i++) {
      const t = i / (beamPoints - 1);
      const actual = waveform ? (waveform[Math.floor(t * (waveform.length - 1))] - 128) / 128 : 0;
      const ripple = actual * waveGain * .8 + Math.sin(t * tau * 2 + elapsed * 1.2) * energy * .18;
      const x = beamLeft + (apexX - beamLeft) * t;
      const y = cy + ripple * unit * .028 * level;
      if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = palette.ink; ctx.globalAlpha = .035 + level * .14;
    ctx.lineWidth = unit * .012; ctx.stroke();
    ctx.strokeStyle = palette.white; ctx.globalAlpha = .14 + level * .52;
    ctx.lineWidth = Math.max(1, unit * .0022); ctx.stroke();

    for (let i = 0; i < count; i++) {
      const t = i / (count - 1), value = bands[Math.floor(t * 63)] * level;
      const angle = (t - .5) * spread * 2 + Math.sin(elapsed * .45) * .018 * level
        + Math.sin(elapsed * .6 + t * 5) * energy * level * .012;
      const originY = faceTop + (faceBottom - faceTop) * t;
      const reach = maxReach * (.34 + Math.pow(value, .8) * .66 + bass * level * .04);
      const x = faceX + Math.cos(angle) * reach;
      const y = originY + Math.sin(angle) * reach * .62;
      prismTipsX[i] = x; prismTipsY[i] = y;
      ctx.strokeStyle = color(palette.hue + t * 110);
      ctx.globalAlpha = .025 + value * .11;
      ctx.lineWidth = unit * (.007 + value * .009);
      ctx.beginPath(); ctx.moveTo(faceX, originY); ctx.lineTo(x, y); ctx.stroke();
      ctx.globalAlpha = .08 + value * .78;
      ctx.lineWidth = Math.max(1, unit * (.0012 + value * .0018));
      ctx.beginPath(); ctx.moveTo(faceX, originY); ctx.lineTo(x, y); ctx.stroke();
      if (t > .55 && value > .32) {
        const shimmer = .5 + .5 * Math.sin(elapsed * 4 + i * 1.9);
        ctx.fillStyle = palette.white;
        ctx.globalAlpha = (.2 + value * .6) * shimmer;
        ctx.beginPath(); ctx.arc(x, y, unit * (.0015 + value * .003), 0, tau); ctx.fill();
      }
    }

    ctx.beginPath(); ctx.moveTo(prismTipsX[0], prismTipsY[0]);
    for (let i = 1; i < count; i++) ctx.lineTo(prismTipsX[i], prismTipsY[i]);
    ctx.strokeStyle = color(palette.hue + 55, .1 + highs * level * .35, 82);
    ctx.lineWidth = Math.max(1, unit * .002); ctx.stroke();

    ctx.fillStyle = palette.ink; ctx.globalAlpha = .06 + bass * level * .32;
    ctx.beginPath(); ctx.arc(cx, cy, radius * (1.3 + bass * level * .35), 0, tau); ctx.fill();
    ctx.fillStyle = prismGradient; ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(apexX, cy); ctx.lineTo(faceX, faceTop); ctx.lineTo(faceX, faceBottom); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = palette.white; ctx.globalAlpha = .24 + level * .5;
    ctx.lineWidth = Math.max(1, unit * .0025); ctx.stroke();
    ctx.strokeStyle = palette.ink; ctx.globalAlpha = .2 + level * .45;
    ctx.lineWidth = 1; ctx.beginPath();
    ctx.moveTo(apexX, cy); ctx.lineTo(faceX, cy);
    ctx.moveTo(faceX, faceTop); ctx.lineTo(cx + radius * .1, cy); ctx.lineTo(faceX, faceBottom);
    ctx.stroke(); ctx.globalAlpha = 1;
  }

  function renderSpectrogram() {
    if (!spectrogramImage) {
      spectrogramCanvas = document.createElement('canvas');
      spectrogramCanvas.width = spectrogramColumns;
      spectrogramCanvas.height = spectrogramRows;
      spectrogramContext = spectrogramCanvas.getContext('2d');
      if (!spectrogramContext) return false;
      spectrogramImage = spectrogramContext.createImageData(spectrogramColumns, spectrogramRows);
      spectrogramPixels = new Uint32Array(spectrogramImage.data.buffer);
    }
    if (!spectrogramLut) return false;
    const levels = spectrogramLevels, lut = spectrogramLut;
    for (let i = 0; i < levels.length; i++) spectrogramPixels[i] = lut[levels[i]];
    spectrogramContext.putImageData(spectrogramImage, 0, 0);
    spectrogramDirty = false;
    return true;
  }

  // A time-versus-frequency waterfall: newest audio enters at the right edge,
  // low bands sit at the bottom, and the measured area above the caption bounds
  // it like Spectrum and Matrix.
  function spectrogram(w, h, unit) {
    if (spectrogramDirty && !renderSpectrogram()) return;
    if (!spectrogramCanvas) return;
    const left = w * inset, top = visualTop;
    const width = w * (1 - inset * 2);
    const height = Math.max(h * .12, visualBottom - visualTop - h * .02);
    ctx.drawImage(spectrogramCanvas, left, top, width, height);
    ctx.fillStyle = palette.soft;
    ctx.fillRect(left, top + height + 1, width, Math.max(1, unit * .0015));
  }

  // A stereo peak-and-RMS level meter driven by the float time-domain taps.
  // Left and right each get an RMS and a peak row on the shared -60..0 dBFS
  // scale, with held peak markers, dB ticks and a latched clip lamp; colour
  // zones come from the active theme's status tokens.
  function meter(w, h, unit) {
    const area = visualBottom - visualTop;
    const span = Math.min(w * .62, unit * 2.1);
    const left = (w - span) / 2;
    const barHeight = Math.min(area * .105, unit * .075);
    const rowGap = Math.min(area * .03, unit * .022);
    const groupGap = Math.min(area * .065, unit * .045);
    const labelSize = Math.max(10, unit * .018);
    const readoutSize = Math.max(12, unit * .024);
    const blockHeight = barHeight * 4 + rowGap * 2 + groupGap;
    const top = visualTop + (area - blockHeight) / 2 + readoutSize * .35;
    const rows = [
      top,
      top + barHeight + rowGap,
      top + barHeight * 2 + rowGap + groupGap,
      top + barHeight * 3 + rowGap * 2 + groupGap
    ];
    const bottom = rows[3] + barHeight;
    // Pausing fades the readings toward the floor instead of freezing a loud
    // frame, matching the release tail of the other compositions.
    const fade = meterFloor * (1 - Math.min(1, Math.max(0, level)));
    const db = value => Math.max(meterFloor, value + fade);
    const channels = [0, 1].map(channel => {
      const rmsDb = db(meterRmsDb[channel]), peakDb = db(meterPeakDb[channel]), holdDb = db(meterHoldDb[channel]);
      return {
        rmsDb, peakDb, holdDb,
        rmsX: left + span * math.meterPosition(rmsDb, meterFloor),
        peakX: left + span * math.meterPosition(peakDb, meterFloor),
        holdX: left + span * math.meterPosition(holdDb, meterFloor)
      };
    });
    for (const y of rows) {
      ctx.fillStyle = color(palette.hue, palette.light ? .07 : .055);
      ctx.fillRect(left, y, span, barHeight);
      ctx.strokeStyle = palette.soft; ctx.lineWidth = Math.max(1, unit * .0015);
      ctx.strokeRect(left + .5, y + .5, span - 1, barHeight - 1);
    }
    // One dB grid crosses all four rows; labels sit under the lower bar.
    ctx.font = `600 ${labelSize}px ${palette.font}`;
    ctx.textBaseline = 'top'; ctx.textAlign = 'center';
    ctx.strokeStyle = palette.soft; ctx.lineWidth = 1;
    ctx.fillStyle = palette.white; ctx.globalAlpha = .62;
    for (const tick of meterTicks) {
      const x = Math.round(left + span * math.meterPosition(tick, meterFloor)) + .5;
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
      const edge = tick === 0 ? 'right' : tick === meterFloor ? 'left' : 'center';
      ctx.textAlign = edge;
      ctx.fillText(String(tick), tick === 0 ? x - 2 : tick === meterFloor ? x + 2 : x, bottom + labelSize * .45);
    }
    ctx.globalAlpha = .62; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(text('audio_meter_left'), left, rows[0] - labelSize * .3);
    ctx.fillText(text('audio_meter_right'), left, rows[2] - labelSize * .3);
    ctx.globalAlpha = 1;
    // The gradient spans the full track, so each dB zone keeps its colour no
    // matter how far each bar reaches.
    ctx.fillStyle = meterGradient;
    for (let channel = 0; channel < 2; channel++) {
      const values = channels[channel];
      const rmsY = rows[channel * 2], peakY = rows[channel * 2 + 1];
      if (values.rmsX > left) ctx.fillRect(left, rmsY, values.rmsX - left, barHeight);
      if (values.peakX > left) ctx.fillRect(left, peakY, values.peakX - left, barHeight);
      if (meterHoldClock[channel] > 0 && values.holdDb > meterFloor + .01) {
        ctx.fillStyle = palette.white; ctx.globalAlpha = .9;
        ctx.fillRect(values.holdX - 1, peakY - unit * .004, Math.max(2, unit * .003), barHeight + unit * .008);
        ctx.globalAlpha = 1; ctx.fillStyle = meterGradient;
      }
    }
    // Peak-hold readout and clip lamp at the top-right of the meter block.
    const holdDb = Math.max(channels[0].holdDb, channels[1].holdDb);
    const lampRadius = Math.max(5, unit * .011);
    const lampX = left + span - lampRadius - 1, lampY = top - readoutSize * .75;
    ctx.font = `700 ${readoutSize}px ${palette.font}`;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    ctx.fillStyle = palette.white; ctx.globalAlpha = .88;
    ctx.fillText(`${Math.round(holdDb)} dB`, lampX - lampRadius - unit * .016, lampY);
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(lampX, lampY, lampRadius, 0, tau);
    if (meterClipClock > 0 && level > .02) {
      ctx.globalAlpha = Math.min(1, level);
      ctx.fillStyle = palette.meterClip; ctx.fill();
      ctx.strokeStyle = palette.white; ctx.lineWidth = Math.max(1, unit * .0025); ctx.stroke();
      ctx.beginPath(); ctx.arc(lampX, lampY, lampRadius * 1.9, 0, tau);
      ctx.globalAlpha = Math.min(.28, level * .28); ctx.fill();
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = color(palette.hue, .07); ctx.fill();
      ctx.strokeStyle = palette.soft; ctx.lineWidth = Math.max(1, unit * .0015); ctx.stroke();
    }
  }

  function paint() {
    if (!palette) return;
    const w = canvas.width, h = canvas.height, unit = Math.min(w, h);
    ctx.globalAlpha = 1; ctx.fillStyle = palette.ground; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = backdrop; ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (mode === 'spectrum') spectrum(w, h, unit);
    else if (mode === 'spectrogram') spectrogram(w, h, unit);
    else if (mode === 'waveform') ribbon(w, h, unit);
    else if (mode === 'envelope') envelope(w, h, unit);
    else if (mode === 'meter') meter(w, h, unit);
    else if (mode === 'radial') eclipse(w, h, unit);
    else if (mode === 'particles') constellation(w, h, unit);
    else if (mode === 'aurora') aurora(w, h, unit);
    else if (mode === 'tunnel') tunnel(w, h, unit);
    else if (mode === 'terrain') terrain(w, h, unit);
    else if (mode === 'helix') helix(w, h, unit);
    else if (mode === 'spiral') spiral(w, h, unit);
    else if (mode === 'grid') ledGrid(w, h, unit);
    else if (mode === 'prism') prism(w, h, unit);
    ctx.globalAlpha = 1;
  }

  // A brief style name over the composition, so stepping with the arrows, V or
  // the picker confirms itself without looking at the menu. It lives in its own
  // DOM layer instead of the canvas: the canvas stays a pure function of the
  // audio state, so the "paused means a frozen frame" invariant is untouched,
  // and the label can still fade while paused. The same name goes to the
  // screen-reader status region.
  function flashName(next) {
    const label = text(next === 'off' ? 'audio_effects_off' : 'audio_' + next);
    flash.textContent = label;
    if (liveRegion) liveRegion.textContent = label;
    flash.classList.remove('is-visible');
    // Restart the CSS animation on every step, even when it is already showing.
    void flash.offsetWidth;
    flash.classList.add('is-visible');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashTimer = 0;
      flash.classList.remove('is-visible');
    }, flashMs);
  }

  function stopFrames() { cancelAnimationFrame(frame); frame = 0; }
  function tick(now) {
    frame = 0;
    if (!visible()) return;
    const live = playing();
    if (now - lastPaint + .5 >= frameMs) {
      const wallDelta = Math.max(0, (now - lastPaint) / 1000);
      const delta = Math.min(.08, wallDelta);
      lastPaint = now;
      // Attack ~350 ms; release settles in <800 ms. Pause tails reuse the last
      // samples, so the audio context can sleep immediately, without more FFTs.
      level += ((live ? 1 : 0) - level) * (1 - Math.exp(-wallDelta / (live ? .1 : .13)));
      if (!live && level < .004) level = 0;
      if (live) sample(delta);
      if (layoutAnimating) advanceLayout(delta);
      elapsed += delta * level;
      // Reactive motion phases. Both freeze with level, so a paused canvas
      // stays byte-stable across idle repaints.
      spin += delta * level * (.14 + energy * .55);
      flow += delta * level * (.3 + energy * .85);
      paint();
    }
    if (live || level > 0 || layoutAnimating) frame = requestAnimationFrame(tick);
  }

  function refresh() {
    if (media?.paused) window.CVAudioEngine.suspend();
    if (!image) { stopFrames(); level = 0; layoutAnimating = false; return; }
    localize();
    if (!visible()) {
      stopFrames(); level = 0;
      // Reduced motion hides the canvas instead of painting an empty rest
      // frame; once the preference clears, updateMode resizes and resumes.
      if (!document.hidden && !reducedMotion.matches) { resize(); paint(); }
      return;
    }
    if (!palette) resize();
    if (playing() || level > 0 || layoutAnimating) {
      if (!frame) { lastPaint = performance.now(); frame = requestAnimationFrame(tick); }
    } else paint();
  }

  function localize() {
    select.value = mode;
    if (panelStyle) panelStyle.value = mode;
    canvas.hidden = mode === 'off' || reducedMotion.matches;
    select.setAttribute('aria-label', text('audio_visualizer'));
    const key = mode === 'off' ? 'audio_effects_off' : reducedMotion.matches ? 'audio_motion_reduced'
      : media?.paused || media?.ended ? 'audio_paused' : `audio_${mode}`;
    document.getElementById('audio-visual-status').textContent = text(key);
    // Generated panel labels and option text carry data-i18n hooks, but the
    // select trigger and its accessible name are refreshed here so a language
    // switch updates the styled control without reopening an active list.
    const lang = window.CVI18n.language();
    if (lang !== localizedLang) {
      localizedLang = lang;
      if (panelStyle) panelStyle.setAttribute('aria-label', text('audio_visual_style'));
      if (panelClose) panelClose.setAttribute('aria-label', text('audio_visual_close'));
      if (panelProfile) {
        panelProfile.setAttribute('aria-label', text('audio_visual_profile'));
        for (const option of panelProfile.options) {
          if (option.dataset.i18n) option.textContent = text(option.dataset.i18n);
        }
      }
      for (const entry of panelSettingSelects) {
        entry.label.textContent = text(entry.control.label);
        entry.field.setAttribute('aria-label', text(entry.control.label));
        for (const option of entry.field.options) {
          if (option.dataset.i18n) option.textContent = text(option.dataset.i18n);
        }
      }
      window.CVConfigSelects?.sync();
    }
    // Canvas labels (the meter channel names) follow a language change even
    // while the visual is paused and no animation frame is running.
    if (!frame && palette && visible()) paint();
  }

  // Tags enrich the caption but never gate playback: the file name paints
  // first, and a late answer for a track that is no longer on screen is dropped.
  let tagToken = 0;
  async function showTags(track) {
    const token = ++tagToken;
    const nameEl = document.getElementById('audio-name-btn');
    const tagsEl = document.getElementById('audio-tags');
    const coverEl = document.getElementById('audio-cover');
    const coverBtn = document.getElementById('audio-cover-btn');
    if (!track || !window.electronAPI?.getAudioTags) return;
    let tags;
    try {
      tags = await window.electronAPI.getAudioTags(track.file.path);
    } catch (_) {
      return;
    }
    // The user may have moved on while the tags were being read.
    if (token !== tagToken || image !== track || !tags || !tags.ok) return;
    // Cover art is independent of the text tags: a track with a picture but no
    // title still gets its art, and a track with neither keeps the plain caption.
    if (coverEl && coverBtn) {
      if (tags.cover) {
        coverEl.src = tags.cover;
        coverBtn.hidden = false;
      } else {
        coverEl.removeAttribute('src');
        coverBtn.hidden = true;
      }
    }
    if (!tags.title && !tags.artist && !tags.album) return;
    if (nameEl) nameEl.textContent = tags.title || track.file.name;
    // Artist and album are shown next to the format, never as a hidden tooltip:
    // the same line every track already has, so nothing new has to be learned.
    const detail = [tags.artist, tags.album].filter(Boolean).join(' · ');
    if (tagsEl) {
      tagsEl.textContent = detail;
      tagsEl.hidden = !detail;
    }
  }

  function attach(next) {
    stopFrames(); level = 0; elapsed = 0; energy = 0; bass = 0; highs = 0;
    waveGain = 1; scopeGain = 1; spin = 0; flow = 0; envelopeClock = 0;
    tunnelBass = 0; tunnelEnergy = 0; tunnelHighs = 0; tunnelTravel = 0; tunnelSpin = 0;
    layoutAnimating = false;
    clearTimeout(flashTimer); flashTimer = 0; flash?.classList.remove('is-visible');
    bands.fill(0); peaks.fill(0); tunnelBands.fill(0); tunnelPeaks.fill(0); waveform?.fill(128);
    matrix.reset();
    wavePoints.fill(0); slices.fill(0); slicePeaks.fill(0);
    spectrogramLevels.fill(0); spectrogramDirty = true; spectrogramClock = 0;
    resetMeter();
    image = next && window.CVFormats.isAudio(next) ? next : null;
    if (!image) setOpen(false);
    stage.hidden = !image;
    document.getElementById('audio-visualizer-row').hidden = !image;
    const tagsEl = document.getElementById('audio-tags');
    const coverEl = document.getElementById('audio-cover');
    const coverBtn = document.getElementById('audio-cover-btn');
    if (image) {
      const nameEl = document.getElementById('audio-name-btn');
      if (nameEl) nameEl.textContent = image.file.name;
      if (tagsEl) { tagsEl.textContent = ''; tagsEl.hidden = true; }
      // Reset the art with the rest of the caption so a previous track's cover
      // never flashes over the new one while its tags load.
      if (coverEl) coverEl.removeAttribute('src');
      if (coverBtn) coverBtn.hidden = true;
      document.getElementById('audio-format').textContent = image.file.name.split('.').pop().toUpperCase();
      // Deliberately not awaited: tags arrive after playback is already live.
      void showTags(image);
    } else {
      tagToken++;
      if (tagsEl) { tagsEl.textContent = ''; tagsEl.hidden = true; }
      if (coverEl) coverEl.removeAttribute('src');
      if (coverBtn) coverBtn.hidden = true;
    }
    resize(); refresh();
  }

  async function updateMode() {
    try { if (media && !media.paused) await prepare(); }
    catch (error) { console.error('Audio visualization failed:', error); }
    resize(); refresh();
  }

  function syncStyleConfig() {
    styleConfig = visualSettings.settings[mode] || {};
  }

  function syncStyleSelectors() {
    if (select) select.value = mode;
    if (panelStyle) panelStyle.value = mode;
  }

  function syncSettingsControls() {
    for (const entry of panelSettingSelects) {
      const settings = visualSettings.settings[entry.style] || {};
      const value = settings[entry.key];
      entry.field.value = entry.control.values.includes(value) ? value : entry.control.fallback;
    }
  }

  function settingsAreDefault() {
    return JSON.stringify(visualSettings.settings) === defaultSettingsSignature;
  }

  function syncProfileSelector() {
    if (!panelProfile) return;
    panelProfile.value = settingsModel.profileFor(visualSettings);
  }

  function updatePanel() {
    if (panelReset) panelReset.disabled = mode === 'off';
    if (panelResetAll) panelResetAll.disabled = settingsAreDefault();
    syncProfileSelector();
    if (panelEmpty) panelEmpty.hidden = mode !== 'off';
    if (panelSettings) {
      panelSettings.hidden = mode === 'off';
      for (const group of panelSettings.querySelectorAll('.audio-visualizer-style-settings')) {
        group.hidden = group.dataset.style !== mode;
      }
    }
  }

  function repaint() {
    if (!frame && palette && visible()) paint();
  }

  function persistVisualSettings() {
    try { localStorage.setItem('cv_audio_visualizer', mode); } catch (_) { /* optional */ }
    if (typeof state === 'undefined' || !state?.settings?.app) return;
    state.settings.app.audioVisualizer = settingsModel.normalize(visualSettings);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      if (typeof state === 'undefined' || !state?.settings?.app) return;
      window.electronAPI?.saveSettings?.(state.settings.app);
    }, 120);
  }

  function setMode(next) {
    const normalized = styles.has(next) ? next : 'off';
    if (normalized === mode) {
      syncStyleSelectors();
      syncSettingsControls();
      updatePanel();
      return;
    }
    mode = normalized;
    visualSettings.style = mode;
    visualSignature = JSON.stringify(visualSettings);
    syncStyleConfig();
    if (mode === 'meter') resetMeter();
    syncStyleSelectors();
    syncSettingsControls();
    updatePanel();
    window.CVConfigSelects?.sync();
    flashName(mode);
    persistVisualSettings();
    void updateMode();
  }

  function applySettings(value) {
    const next = settingsModel.normalize(value);
    const signature = JSON.stringify(next);
    const changed = signature !== visualSignature;
    visualSettings = next;
    visualSignature = signature;
    mode = next.style;
    syncStyleConfig();
    if (!initialized) return visualSettings;
    if (changed && mode === 'meter') resetMeter();
    syncStyleSelectors();
    syncSettingsControls();
    updatePanel();
    window.CVConfigSelects?.sync();
    if (changed) void updateMode();
    else repaint();
    return visualSettings;
  }

  function resetStyleSettings() {
    if (mode === 'off') return;
    const defaults = settingsModel.defaults().settings[mode];
    visualSettings.settings[mode] = { ...defaults };
    visualSignature = JSON.stringify(visualSettings);
    syncStyleConfig();
    syncSettingsControls();
    updatePanel();
    window.CVConfigSelects?.sync();
    persistVisualSettings();
    repaint();
  }

  function resetAllStyleSettings() {
    if (settingsAreDefault()) return;
    visualSettings = settingsModel.normalize({
      style: mode,
      settings: settingsModel.defaults().settings
    });
    visualSignature = JSON.stringify(visualSettings);
    syncStyleConfig();
    syncSettingsControls();
    updatePanel();
    window.CVConfigSelects?.sync();
    persistVisualSettings();
    repaint();
  }

  function applyProfile(id) {
    const profile = settingsModel.profiles.find(item => item.id === id);
    if (!profile) {
      syncProfileSelector();
      return;
    }
    const styleChanged = profile.style !== mode;
    applySettings({ style: profile.style, settings: profile.settings });
    if (styleChanged) flashName(mode);
    persistVisualSettings();
  }

  function setOpen(value, restoreFocus = false) {
    if (!panel || !panelToggle) return;
    const opened = value === true && !panelToggle.disabled;
    if (opened === panelOpened) return;
    panelOpened = opened;
    panel.hidden = !panelOpened;
    panelToggle.setAttribute('aria-expanded', String(panelOpened));
    if (panelOpened) {
      window.CVVideo?.closeMenu?.();
      window.CVAudioEqualizer?.setOpen(false);
      syncStyleSelectors();
      syncSettingsControls();
      updatePanel();
      window.CVConfigSelects?.sync();
    } else {
      window.CVConfigSelects?.close();
    }
    window.CVVideo?.reveal?.();
    if (restoreFocus) {
      if (panelOpened) {
        const trigger = panelStyle?.closest('.cfg-select-shell')?.querySelector('.cfg-select-trigger');
        (trigger || panelClose || panelToggle).focus();
      } else panelToggle.focus();
    }
  }

  function setAvailable(value) {
    if (!panelToggle) return;
    const disabled = value !== true;
    panelToggle.disabled = disabled;
    if (disabled) setOpen(false);
  }

  function buildPanel() {
    if (!panel || !panelStyle || !panelSettings) return;
    if (panelStyle.options.length === 0) {
      for (const option of select.options) panelStyle.appendChild(option.cloneNode(true));
    }
    panelStyle.value = mode;
    if (panelProfile && panelProfile.options.length === 0) {
      for (const profile of settingsModel.profiles) {
        const option = document.createElement('option');
        option.value = profile.id;
        option.dataset.i18n = profile.label;
        option.textContent = text(profile.label);
        panelProfile.appendChild(option);
      }
      const custom = document.createElement('option');
      custom.value = 'custom';
      custom.dataset.i18n = 'audio_visual_profile_custom';
      custom.textContent = text('audio_visual_profile_custom');
      custom.disabled = true;
      panelProfile.appendChild(custom);
    }
    if (panelSettings.children.length === 0) {
      for (const style of order) {
        const controls = settingsModel.controlsFor(style);
        if (!controls.length) continue;
        const group = document.createElement('div');
        group.className = 'audio-visualizer-style-settings';
        group.dataset.style = style;
        for (const control of controls) {
          const row = document.createElement('label');
          row.className = 'audio-visualizer-setting';
          const label = document.createElement('span');
          label.dataset.i18n = control.label;
          label.textContent = text(control.label);
          const field = document.createElement('select');
          field.className = 'cfg-select';
          field.dataset.settingStyle = style;
          field.dataset.settingKey = control.key;
          field.dataset.i18nAria = control.label;
          field.setAttribute('aria-label', text(control.label));
          for (const value of control.values) {
            const option = document.createElement('option');
            option.value = value;
            const labelKey = control.labels[value];
            option.dataset.i18n = labelKey;
            option.textContent = text(labelKey);
            field.appendChild(option);
          }
          row.append(label, field);
          group.appendChild(row);
          panelSettingSelects.push({ style, key: control.key, field, label, control });
        }
        panelSettings.appendChild(group);
      }
    }
    window.CVConfigSelects?.enhance(panelStyle);
    if (panelProfile) window.CVConfigSelects?.enhance(panelProfile);
    for (const entry of panelSettingSelects) window.CVConfigSelects?.enhance(entry.field);
    syncStyleSelectors();
    syncSettingsControls();
    updatePanel();
  }

  // Single entry point for arrows and keyboard: they all drive the real select,
  // so the value, the styled label, persistence and the change handler stay in
  // one path instead of three that could drift apart.
  function cycle(step) {
    if (!image) return;
    const index = order.indexOf(mode);
    const from = index < 0 ? 0 : index;
    const next = order[(from + step + order.length) % order.length];
    if (next === mode) return;
    select.value = next;
    // The change handler names the style, so arrows, keyboard and the picker
    // share one announcement path.
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Arrows flanking the styled picker, so one click steps a style instead of
  // opening the list. Built here because the select is moved into its shell.
  function buildPicker() {
    const shell = select.closest('.cfg-select-shell');
    const row = document.getElementById('audio-visualizer-row');
    if (!shell || !row) return;
    const arrow = (direction, key) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `visualizer-arrow visualizer-arrow-${direction < 0 ? 'prev' : 'next'}`;
      button.dataset.i18nAria = key;
      button.setAttribute('aria-label', text(key));
      button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
        + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'
        + (direction < 0 ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6') + '"/></svg>';
      button.addEventListener('click', () => cycle(direction));
      return button;
    };
    const wrap = document.createElement('div');
    wrap.className = 'visualizer-picker';
    shell.before(wrap);
    const prev = arrow(-1, 'audio_visual_prev');
    const next = arrow(1, 'audio_visual_next');
    wrap.append(prev, shell, next);
    for (const button of [prev, next]) {
      button.addEventListener('pointerenter', () => {
        prev.classList.remove('is-hovered');
        next.classList.remove('is-hovered');
        button.classList.add('is-hovered');
      });
      button.addEventListener('pointerleave', () => button.classList.remove('is-hovered'));
    }
    const styledTrigger = shell.querySelector('.cfg-select-trigger');
    if (styledTrigger) {
      const syncOpenState = () => wrap.classList.toggle('select-open', styledTrigger.getAttribute('aria-expanded') === 'true');
      new MutationObserver(syncOpenState).observe(styledTrigger, { attributes: true, attributeFilter: ['aria-expanded'] });
    }
    // The arrows are the discoverable route; the shortcut is the fast one, so
    // both arrows advertise it rather than leaving it buried in a menu.
    if (typeof window.setCyberTooltip === 'function') {
      const hint = text('audio_visualizer_hint');
      for (const button of [prev, next]) {
        window.setCyberTooltip(button, hint);
        button.dataset.tooltipKbd = 'V';
        button.classList.add('tooltip-bottom', button === next ? 'tooltip-align-right' : 'tooltip-align-left');
      }
    }
  }

  function initialize(element) {
    if (initialized) return;
    media = element;
    syncStyleSelectors();
    buildPanel();
    select.addEventListener('change', () => setMode(select.value));
    panelToggle?.addEventListener('click', () => setOpen(!panelOpened, true));
    panelClose?.addEventListener('click', () => setOpen(false, true));
    panelReset?.addEventListener('click', resetStyleSettings);
    panelResetAll?.addEventListener('click', resetAllStyleSettings);
    panelProfile?.addEventListener('change', () => {
      const id = panelProfile.value;
      if (id === 'custom') { syncProfileSelector(); return; }
      applyProfile(id);
    });
    panelPrev?.addEventListener('click', () => cycle(-1));
    panelNext?.addEventListener('click', () => cycle(1));
    panelStyle?.addEventListener('change', () => setMode(panelStyle.value));
    panelSettings?.addEventListener('change', event => {
      const field = event.target.closest?.('select[data-setting-style]');
      if (!field) return;
      const style = field.dataset.settingStyle;
      const key = field.dataset.settingKey;
      const control = settingsModel.controlsFor(style).find(item => item.key === key);
      if (!control || !control.values.includes(field.value)) return;
      visualSettings.settings[style][key] = field.value;
      visualSignature = JSON.stringify(visualSettings);
      syncStyleConfig();
      updatePanel();
      window.CVConfigSelects?.sync();
      if (style === mode) repaint();
      persistVisualSettings();
    });
    panel?.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !panelOpened) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, true);
    });
    buildPicker();
    ['playing', 'pause', 'ended', 'emptied'].forEach(event => media.addEventListener(event, refresh));
    document.addEventListener('visibilitychange', () => { resize(); refresh(); });
    reducedMotion.addEventListener('change', () => { void updateMode(); });
    new ResizeObserver(resize).observe(stage);
    new ResizeObserver(resize).observe(caption);
    new MutationObserver(resize).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] });
    new MutationObserver(() => {
      const idle = document.body.classList.contains('video-idle');
      if (idle === idleLayout) return;
      idleLayout = idle;
      resize();
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    initialized = true;
    syncStyleSelectors();
    syncSettingsControls();
    updatePanel();
    window.CVConfigSelects?.sync();
  }
  return { initialize, attach, prepare, refresh, localize, cycle, applySettings, setOpen, setAvailable,
    isOpen: () => panelOpened, refreshTags: () => { if (image) void showTags(image); } };
})();
