import { pathToFileURL } from 'node:url';
// Captures the website/README screenshot sets (main, main-light, main-gray,
// home, home-light, settings-search, appearance, adjust, audio, video) from
// the real Electron app in every requested language.
// Usage: node scripts/capture-readme-shots.mjs [--out <dir>] [--langs en,es] [--views main,home,...]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { _electron as electron } from '@playwright/test';

const require = createRequire(import.meta.url);

const SUPPORTED_LANGS = ['en', 'es', 'de', 'fr', 'it', 'pt'];
// Capture raw windows at 1280x710 DIP; website staging outputs 1600x900.
const WINDOW = { width: 1280, height: 710 };
export const WEBSITE_PUBLISH = { width: 1600, height: 900 };
const THEME = 'cyberviewer';
const LIGHT_THEME = 'light';
const GRAY_THEME = 'gray';
const FIXTURE_PHOTOS_DIR = path.resolve(import.meta.dirname, 'fixtures', 'photos');
const FIXTURE_PHOTO_FILES = [
  '01-lighthouse.jpg',
  '02-prism.jpg',
  '03-workbench.jpg',
  '04-studio.jpg',
  '05-aurora.jpg',
];

function hasFixturePhotos() {
  return FIXTURE_PHOTO_FILES.every((file) => fs.existsSync(path.join(FIXTURE_PHOTOS_DIR, file)));
}

/** Moves the real OS cursor outside the window so stray OS hover cannot paint a tile or button. */
function moveCursor(point) {
  if (process.platform !== 'win32') return;
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${point.x}, ${point.y})`,
  ]);
}

// Sample media names follow the capture's language, per the docs rules.
const NAMES = {
  en: { images: ['Nordic-Lighthouse.jpg', 'Chromatic-Prism.jpg', 'Audio-Workbench.jpg', 'Studio-Desk.jpg', 'Aurora-Fjord.jpg'], audio: 'CyberGems-Horizon-Mix.wav', video: 'Aurora-Fjord-Preview.mp4', caption: 'CYBERGEMS · CONCEPT 01' },
  es: { images: ['Faro-del-Norte.jpg', 'Prisma-Cromatico.jpg', 'Taller-de-Audio.jpg', 'Estudio-Nocturno.jpg', 'Fiordo-Aurora.jpg'], audio: 'CyberGems-Horizonte-Mezcla.wav', video: 'Fiordo-Aurora-Demo.mp4', caption: 'CYBERGEMS · CONCEPTO 01' },
  de: { images: ['Nordischer-Leuchtturm.jpg', 'Chromatisches-Prisma.jpg', 'Audio-Werkbank.jpg', 'Studio-Tisch.jpg', 'Aurora-Fjord.jpg'], audio: 'CyberGems-Horizont-Mix.wav', video: 'Aurora-Fjord-Vorschau.mp4', caption: 'CYBERGEMS · KONZEPT 01' },
  fr: { images: ['Phare-Nordique.jpg', 'Prisme-Chromatique.jpg', 'Atelier-Audio.jpg', 'Bureau-Studio.jpg', 'Fjord-Aurore.jpg'], audio: 'CyberGems-Horizon-Mix.wav', video: 'Fjord-Aurore-Apercu.mp4', caption: 'CYBERGEMS · CONCEPT 01' },
  it: { images: ['Faro-Nordico.jpg', 'Prisma-Cromatico.jpg', 'Banco-Audio.jpg', 'Scrivania-Studio.jpg', 'Fiordo-Aurora.jpg'], audio: 'CyberGems-Orizzonte-Mix.wav', video: 'Fiordo-Aurora-Anteprima.mp4', caption: 'CYBERGEMS · CONCETTO 01' },
  pt: { images: ['Farol-Nordico.jpg', 'Prisma-Cromatico.jpg', 'Bancada-Audio.jpg', 'Mesa-Estudio.jpg', 'Fiorde-Aurora.jpg'], audio: 'CyberGems-Horizonte-Mix.wav', video: 'Fiorde-Aurora-Previa.mp4', caption: 'CYBERGEMS · CONCEITO 01' },
};

const FOLDERS = { en: 'CyberGems', es: 'CyberGems', de: 'CyberGems', fr: 'CyberGems', it: 'CyberGems', pt: 'CyberGems' };
const SETTINGS_SEARCH_QUERY = { en: 'tab', es: 'pestaña', de: 'Tab', fr: 'onglet', it: 'sched', pt: 'aba' };
const ALL_VIEWS = ['main', 'home', 'settings-search', 'appearance', 'adjust', 'audio', 'video'];
const OPTIONAL_VIEWS = ['youtube'];
const KNOWN_VIEWS = [...ALL_VIEWS, ...OPTIONAL_VIEWS];
const YOUTUBE_CANDIDATES = [
  { url: 'https://www.youtube.com/watch?v=LXb3EKWsInQ&t=45', start: 45 },
  { url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=12', start: 12 },
  { url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE&t=12', start: 12 },
];

function parseArgs(argv) {
  const opts = { out: 'test-results/readme-shots', langs: ['en', 'es'], webp: null, views: ALL_VIEWS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (arg === '--webp' && argv[i + 1]) opts.webp = argv[++i];
    else if (arg === '--langs' && argv[i + 1]) {
      opts.langs = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter((s) => SUPPORTED_LANGS.includes(s));
    } else if (arg === '--views' && argv[i + 1]) {
      const views = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter((s) => KNOWN_VIEWS.includes(s));
      if (!views.length) throw new Error(`No valid views. Supported: ${KNOWN_VIEWS.join(', ')}`);
      opts.views = views;
    }
  }
  if (!opts.langs.length) throw new Error(`No valid languages. Supported: ${SUPPORTED_LANGS.join(', ')}`);
  return opts;
}

function resolveFfmpeg() {
  const candidates = [];
  if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
  candidates.push('ffmpeg');
  try {
    const bundled = require('ffmpeg-static');
    if (bundled) candidates.push(bundled);
  } catch (_) {
    // ffmpeg-static is optional here; PATH and FFMPEG_PATH still work.
  }
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['-version'], { stdio: 'ignore' });
      return candidate;
    } catch (_) {
      // Try the next candidate.
    }
  }
  throw new Error('FFmpeg not found on PATH or in the bundled ffmpeg-static package (or set FFMPEG_PATH).');
}

/**
 * Forces the renderer viewport to the published capture size. The app
 * reasserts its startup bounds during the first 2.5 s, so wait that out,
 * then size the content in a loop because Windows adds a frame offset that
 * varies with DPI and clamps the startup window on small CI displays.
 */
async function fitViewport(app, page, target) {
  await page.waitForTimeout(3000);
  let want = { width: target.width, height: target.height };
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    if (current.width === target.width && current.height === target.height) return;
    want = {
      width: Math.max(1, want.width + (target.width - current.width)),
      height: Math.max(1, want.height + (target.height - current.height)),
    };
    await app.evaluate(({ BrowserWindow }, size) => {
      const targetWin = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('CyberViewer.html'));
      if (!targetWin) throw new Error('The CyberViewer window is not available.');
      if (targetWin.isMaximized()) targetWin.unmaximize();
      targetWin.setContentSize(size.width, size.height);
    }, want);
    await page.waitForTimeout(250);
  }
  const final = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  throw new Error(`Could not fit the capture viewport to ${target.width}x${target.height} (got ${final.width}x${final.height}).`);
}

async function waitForMainPage(app) {
  for (let attempt = 0; attempt < 100; attempt++) {
    for (const win of app.windows()) {
      if (win.url().includes('CyberViewer.html')) return win;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return await app.firstWindow();
}

/** Publishes one lossless WebP at the site dimensions; sharp is a devDependency. */
async function exportWebsiteWebp(outDir, webpOut, view, lang) {
  const sharp = (await import('sharp')).default;
  fs.mkdirSync(webpOut, { recursive: true });
  const inPath = path.join(outDir, `${view}-${lang}.png`);
  const outPath = path.join(webpOut, `${view}-${lang}.webp`);
  let image = sharp(inPath);
  const meta = await image.metadata();
  if (meta.width !== WEBSITE_PUBLISH.width || meta.height !== WEBSITE_PUBLISH.height) {
    image = image.resize(WEBSITE_PUBLISH.width, WEBSITE_PUBLISH.height, { kernel: 'lanczos3' });
  }
  await image.webp({ lossless: true, effort: 6 }).toFile(outPath);
  const stat = fs.statSync(outPath);
  console.log(`WebP ${path.basename(outPath)} (${WEBSITE_PUBLISH.width}x${WEBSITE_PUBLISH.height}, ${Math.round(stat.size / 1024)} KB)`);
}

async function capture(page, outDir, filename) {
  const target = path.join(outDir, filename);
  await page.waitForTimeout(300);
  await page.screenshot({ path: target, scale: 'css' });
  console.log(`shot: ${filename} (${Math.round(fs.statSync(target).size / 1024)} KB)`);
}

// Copies the 5 curated real photographs from scripts/fixtures/photos/ when
// available, falling back to procedural artwork if the fixtures are absent.
export async function writeSampleImages(page, dir, lang) {
  if (hasFixturePhotos()) {
    return FIXTURE_PHOTO_FILES.map((fixture, index) => {
      const name = NAMES[lang].images[index];
      const filePath = path.join(dir, name);
      fs.copyFileSync(path.join(FIXTURE_PHOTOS_DIR, fixture), filePath);
      return { path: filePath, name, size: fs.statSync(filePath).size };
    });
  }
  const { caption } = NAMES[lang];
  const payloads = await page.evaluate((label) => {
    const W = 1280, H = 760;
    const base = (ctx, c1, c2) => {
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    };
    const stars = (ctx, count, seed) => {
      ctx.fillStyle = 'rgba(200, 240, 255, 0.75)';
      let value = seed;
      for (let i = 0; i < count; i++) {
        value = (value * 16807) % 2147483647;
        const x = (value / 2147483647) * W;
        value = (value * 16807) % 2147483647;
        const y = (value / 2147483647) * H * 0.8;
        ctx.beginPath();
        ctx.arc(x, y, i % 7 === 0 ? 1.8 : 1, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    const horizon = (ctx) => {
      base(ctx, '#07111e', '#0b2b45');
      const glow = ctx.createRadialGradient(860, 300, 20, 860, 300, 380);
      glow.addColorStop(0, 'rgba(0, 242, 255, 0.4)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);
      stars(ctx, 60, 7);
      ctx.fillStyle = 'rgba(0, 212, 255, 0.9)';
      ctx.beginPath(); ctx.arc(860, 300, 58, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(160, 240, 255, 0.6)';
      ctx.beginPath(); ctx.arc(860, 300, 82, 0, Math.PI * 2); ctx.stroke();
      const ranges = [[0, 560, 300, 420, 520, 610, 760, 540, 980, 640, 1280, 500], [0, 660, 340, 520, 620, 600, 900, 700, 1280, 640]];
      ranges.forEach((points, layer) => {
        ctx.fillStyle = layer ? '#081726' : '#0d2942';
        ctx.beginPath();
        ctx.moveTo(0, H);
        for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 212, 255, 0.35)';
        ctx.stroke();
      });
      ctx.fillStyle = 'rgba(8, 20, 34, 0.72)';
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.5)';
      ctx.font = '600 20px Segoe UI, sans-serif';
      const width = ctx.measureText(label).width + 56;
      ctx.beginPath();
      ctx.roundRect(220, 120, width, 46, 9);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#cdefff';
      ctx.fillText(label, 248, 150);
    };
    const architecture = (ctx) => {
      base(ctx, '#0a1522', '#123350');
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.22)';
      for (let x = 0; x < W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y < H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(0, 242, 255, 0.8)';
      ctx.lineWidth = 2;
      [[240, 200, 520, 340], [520, 340, 860, 240], [860, 240, 1020, 460], [520, 340, 700, 560], [240, 200, 380, 480]].forEach(([x1, y1, x2, y2]) => {
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.fillStyle = '#0a1522';
        ctx.beginPath(); ctx.arc(x1, y1, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
    };
    const spectrum = (ctx) => {
      base(ctx, '#0a0d1c', '#22143c');
      for (let layer = 0; layer < 5; layer++) {
        ctx.strokeStyle = `rgba(${120 + layer * 25}, ${90 + layer * 20}, 255, ${0.85 - layer * 0.13})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 4) {
          const y = H / 2 + Math.sin(x / (60 + layer * 24) + layer) * (90 - layer * 12) * Math.sin(x / W * Math.PI);
          x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    };
    const orbital = (ctx) => {
      base(ctx, '#061018', '#0b2a3c');
      stars(ctx, 40, 11);
      for (let ring = 1; ring <= 4; ring++) {
        ctx.strokeStyle = `rgba(0, 212, 255, ${0.55 - ring * 0.08})`;
        ctx.beginPath();
        ctx.ellipse(W / 2, H / 2, 110 * ring, 60 * ring, ring * 0.4, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0, 230, 255, 0.9)';
      ctx.beginPath(); ctx.arc(W / 2, H / 2, 46, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 4; i++) {
        const angle = i * 1.7;
        ctx.fillStyle = 'rgba(180, 240, 255, 0.9)';
        ctx.beginPath(); ctx.arc(W / 2 + Math.cos(angle) * 110 * (i + 1), H / 2 + Math.sin(angle) * 60 * (i + 1), 7, 0, Math.PI * 2); ctx.fill();
      }
    };
    const workspace = (ctx) => {
      base(ctx, '#0b1420', '#132c42');
      const panels = [[80, 90, 520, 330], [620, 90, 580, 200], [620, 310, 280, 330], [920, 310, 280, 330], [80, 440, 520, 230]];
      panels.forEach(([x, y, w, h], i) => {
        ctx.fillStyle = i % 2 ? 'rgba(0, 212, 255, 0.12)' : 'rgba(0, 242, 255, 0.08)';
        ctx.strokeStyle = 'rgba(0, 212, 255, 0.5)';
        ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(150, 230, 255, 0.35)';
        for (let line = 0; line < 4; line++) ctx.fillRect(x + 22, y + 28 + line * 22, (w - 44) * (0.35 + ((line + i) % 3) * 0.2), 6);
      });
    };
    const draws = { horizon, architecture, spectrum, orbital, workspace };
    return Object.values(draws).map((draw) => {
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      draw(ctx);
      return canvas.toDataURL('image/png').split(',')[1];
    });
  }, caption);
  return payloads.map((data, index) => {
    const name = NAMES[lang].images[index].replace(/\.jpg$/i, '.png');
    const filePath = path.join(dir, name);
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
    return { path: filePath, name, size: fs.statSync(filePath).size };
  });
}

// 18 seconds of an evolving chord with a soft pulse, as 16-bit stereo WAV.
function writeSampleAudio(filePath, seconds = 18, sampleRate = 44100) {
  const frames = seconds * sampleRate;
  const data = Buffer.alloc(frames * 4);
  const chord = [220, 277.18, 329.63, 440];
  for (let i = 0; i < frames; i++) {
    const t = i / sampleRate;
    const swell = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.11 * t);
    const pulse = Math.exp(-8 * ((t * 2.5) % 1)) * 0.35;
    let value = 0;
    chord.forEach((freq, index) => {
      value += Math.sin(2 * Math.PI * freq * t + index) * (0.16 + 0.08 * Math.sin(2 * Math.PI * (0.13 + index * 0.05) * t));
    });
    value += Math.sin(2 * Math.PI * 55 * t) * pulse;
    value = Math.max(-1, Math.min(1, value * (0.55 + 0.35 * swell)));
    const sample = Math.round(value * 32767);
    data.writeInt16LE(sample, i * 4);
    data.writeInt16LE(sample, i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(filePath, Buffer.concat([header, data]));
  return fs.statSync(filePath).size;
}

function writeSampleVideo(ffmpeg, imagePath, filePath, seconds = 8) {
  execFileSync(ffmpeg, [
    '-hide_banner', '-v', 'error', '-nostdin', '-y',
    '-i', imagePath,
    '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=44100:duration=${seconds}`,
    '-t', String(seconds),
    '-vf', `scale=1280:760,zoompan=z='min(zoom+0.0006,1.18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${seconds * 25}:s=1280x760:fps=25,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart',
    filePath,
  ], { stdio: 'inherit', windowsHide: true });
  return fs.statSync(filePath).size;
}

async function waitIdle(page) {
  await page.waitForFunction(() => window.CVWorkspace?.ready && !window.CVWorkspace.busy, null, { timeout: 30000 });
}

/** Saves the tabs and Favorites list so a capture can restore the workspace. */
export async function snapshotWorkspaceTabs(page) {
  return await page.evaluate(() => ({
    ids: window.CVWorkspace.model.tabs.map(tab => tab.id),
    activeId: window.CVWorkspace.model.activeId,
    favorites: [...(state.settings.app.favorites || [])],
  }));
}

/**
 * Expands the three-tab workspace into the published showcase: a Favorites
 * tab with its star, the remaining sample images and a Home tab. Seven tabs
 * overflow the strip, so the clipped-edge fade is visible in the capture.
 */
export async function prepareShowcaseTabs(page, images) {
  await page.waitForFunction(() => window.CVWorkspace?.ready && !window.CVWorkspace.busy && !window.CVWorkspace.isEditing(),
    null, { timeout: 15000 });
  await page.evaluate(async (items) => {
    const previousNextToCurrent = state.settings.app.tabsOpenNextToCurrent;
    state.settings.app.tabsOpenNextToCurrent = false;
    try {
      const origin = window.CVWorkspace.model.tabs.find(tab => tab.source !== 'favorites' && !tab.welcome);
      state.settings.app.favorites = [items[1].path, items[2].path];
      await toggleFavoritesView();
      await window.CVWorkspace.activate(origin.id);
      await window.CVWorkspace.openFiles(items.slice(3), 0, { insertAt: window.CVWorkspace.model.tabs.length });
      await window.CVWorkspace.openWelcomeTab();
      await window.CVWorkspace.activate(origin.id);
      window.dispatchEvent(new Event('resize'));
    } finally {
      state.settings.app.tabsOpenNextToCurrent = previousNextToCurrent;
    }
  }, images);
  await waitIdle(page);
  // Show the start of the strip so only the right clipped edge fades.
  await page.evaluate(() => {
    const list = document.getElementById('image-tab-list');
    if (!list) return;
    list.scrollLeft = 0;
    list.dispatchEvent(new Event('scroll'));
  });
  await page.waitForFunction(() => {
    const list = document.getElementById('image-tab-list');
    return document.querySelectorAll('.image-tab-shell').length >= 7 &&
      !!list && list.scrollWidth > list.clientWidth + 1 && list.classList.contains('tab-fade-right');
  }, null, { timeout: 15000 });
  await page.waitForTimeout(500);
}

export async function restoreShowcaseTabs(page, original) {
  await page.evaluate(async (saved) => {
    const workspace = window.CVWorkspace;
    const keep = new Set(saved.ids);
    if (saved.activeId) await workspace.activate(saved.activeId);
    const extraIds = workspace.model.tabs.filter(tab => !keep.has(tab.id)).map(tab => tab.id);
    if (extraIds.length) workspace.closeTabs(extraIds, { discard: true, remember: false });
    state.settings.app.favorites = saved.favorites;
    window.dispatchEvent(new Event('resize'));
  }, original);
  await waitIdle(page);
  await page.waitForFunction((saved) => {
    const tabs = window.CVWorkspace.model.tabs;
    return tabs.length === saved.ids.length && tabs.every(tab => saved.ids.includes(tab.id));
  }, original);
  await page.waitForTimeout(250);
}

/**
 * Refuses to publish pixels whose content does not match the running app
 * (SUITE-CAPTURES "Verify before saving"). `check` runs in the renderer and
 * returns { ok, why }.
 */
async function assertScene(page, check, what, arg) {
  const result = await page.evaluate(check, arg);
  if (!result?.ok) throw new Error(`Capture assertion failed: ${result?.why || what}.`);
}

async function captureSettingsSearch(win, outDir, lang, webpOut = null) {
  const query = SETTINGS_SEARCH_QUERY[lang];
  if (!query) throw new Error(`No settings search query is configured for ${lang}.`);
  await win.locator('#btn-config').click();
  await win.waitForFunction(() => document.getElementById('modal-config')?.classList.contains('active'));
  const search = win.locator('#cfg-search');
  await search.waitFor({ state: 'visible' });
  await search.fill(query);
  await win.waitForFunction((expected) => {
    const modal = document.getElementById('modal-config');
    const input = document.getElementById('cfg-search');
    const status = document.getElementById('cfg-search-status');
    const groups = modal ? modal.querySelectorAll('.config-tab-panel:not([hidden]) .config-search-tab-heading:not([hidden])') : [];
    return !!input && input.value === expected
      && !!status && !status.hidden && status.textContent.trim().length > 0
      && groups.length >= 2;
  }, query);
  await assertScene(win, (expected) => {
    const modal = document.getElementById('modal-config');
    if (!modal) return { ok: false, why: 'the settings modal is missing' };
    const input = document.getElementById('cfg-search');
    const status = document.getElementById('cfg-search-status');
    const clear = document.getElementById('cfg-search-clear');
    const empty = document.getElementById('cfg-search-empty');
    const panels = modal.querySelectorAll('.config-tab-panel:not([hidden])');
    const headings = modal.querySelectorAll('.config-tab-panel:not([hidden]) .config-search-tab-heading:not([hidden])');
    const rows = [...modal.querySelectorAll('.config-tab-panel:not([hidden]) .config-row')].filter((row) => !row.classList.contains('config-search-hidden'));
    const countMatch = /\d+/.exec(status?.textContent || '');
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: 'theme is not the default' };
    if (!modal.classList.contains('active')) return { ok: false, why: 'Settings is not open' };
    if (!modal.classList.contains('config-searching')) return { ok: false, why: 'search mode is not active' };
    if (input?.value !== expected.query) return { ok: false, why: `query is ${input?.value}` };
    if (!clear || clear.hidden) return { ok: false, why: 'the clear button is hidden' };
    if (!status || status.hidden || !status.textContent.trim()) return { ok: false, why: 'the result count is hidden' };
    if (!countMatch || Number(countMatch[0]) < 2) return { ok: false, why: `unexpected result count: ${status.textContent}` };
    if (!empty?.hidden) return { ok: false, why: 'the no-results message is visible' };
    if (panels.length < 2) return { ok: false, why: `only ${panels.length} tab group(s) are visible` };
    if (headings.length !== panels.length) return { ok: false, why: 'a visible tab group is missing its heading' };
    if (rows.length === 0) return { ok: false, why: 'no matching setting row is visible' };
    if (input.placeholder !== window.CVI18n.t('cfg_search_placeholder')) return { ok: false, why: 'the search placeholder is not localized' };
    if (input.getAttribute('aria-label') !== input.placeholder) return { ok: false, why: 'the accessible name does not match the placeholder' };
    return { ok: true };
  }, 'settings search scene', { lang, query, theme: THEME });
  // Park hover and focus like the wiki captures so the result state, not a
  // transient ring or hover highlight, is what gets published.
  await win.mouse.move(4, 4);
  await win.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await win.waitForTimeout(300);
  await capture(win, outDir, `settings-search-${lang}.png`);
  if (webpOut) await exportWebsiteWebp(outDir, webpOut, 'settings-search', lang);
  await win.locator('#modal-config .modal-close-btn').click();
  await win.waitForFunction(() => !document.getElementById('modal-config')?.classList.contains('active'));
  await win.waitForTimeout(200);
}

async function captureAppearance(win, outDir, lang, webpOut = null) {
  await win.locator('#btn-config').click();
  await win.waitForFunction(() => document.getElementById('modal-config')?.classList.contains('active'));
  await win.locator('#modal-config [data-config-tab="appearance"]').click();
  await win.waitForFunction(() => {
    const group = document.getElementById('cfg-theme-group');
    const cards = group ? group.querySelectorAll('.theme-card').length : 0;
    return cards >= 3;
  });
  await assertScene(win, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: 'theme is not the default' };
    const cards = document.querySelectorAll('#cfg-theme-group .theme-card').length;
    if (cards < 3) return { ok: false, why: `expected 3 theme cards, got ${cards}` };
    return { ok: true };
  }, 'appearance scene', { lang, theme: THEME });
  await win.mouse.move(4, 4);
  await win.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await win.waitForTimeout(300);
  await capture(win, outDir, `appearance-${lang}.png`);
  if (webpOut) await exportWebsiteWebp(outDir, webpOut, 'appearance', lang);
  await win.locator('#modal-config .modal-close-btn').click();
  await win.waitForFunction(() => !document.getElementById('modal-config')?.classList.contains('active'));
  await win.waitForTimeout(200);
}

/**
 * Seeds the Home tab and its Recent panel with the sample media. The README
 * `--views home` captures and the wiki Home scene share this state so both
 * stay in sync with the real welcome screen.
 */
export async function prepareHomeScene(win, images, lang, theme) {
  await win.evaluate(async (items) => {
    for (const item of [...items].reverse()) pushRecentFile(item.path);
    window.electronAPI.saveSettings(state.settings.app);
    setWelcomeRecentsCollapsed(false);
    const welcome = window.CVWorkspace.model.tabs.find(tab => tab.welcome);
    if (welcome) await window.CVWorkspace.activate(welcome.id, { force: true });
    else await window.CVWorkspace.openWelcomeTab();
    if (state.sidebarOpen) document.getElementById('sidebar-handle').click();
    await window.electronAPI.syncRecentThumbs(state.settings.app.recentFiles);
    resetRecentThumbnailCache();
  }, images);
  await waitIdle(win);
  await win.evaluate(() => {
    const list = document.getElementById('image-tab-list');
    const active = list?.querySelector('.image-tab-shell.active');
    if (!list || !active) return;
    const viewport = list.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < viewport.left) list.scrollLeft -= viewport.left - tab.left + 4;
    else if (tab.right > viewport.right) list.scrollLeft += tab.right - viewport.right + 4;
    list.dispatchEvent(new Event('scroll'));
  });
  await win.waitForFunction((expected) => {
    const active = window.CVWorkspace?.model?.active;
    const panel = document.getElementById('welcome-recents');
    const items = [...document.querySelectorAll('#welcome-recents-list .welcome-recents-item')];
    const iconWraps = items.map(item => item.querySelector('.welcome-recents-item-icon'));
    return !!active?.welcome && !!panel && !panel.hidden &&
      items.length === expected &&
      iconWraps.every(wrap => wrap?.classList.contains('has-thumb') &&
        wrap.querySelector('.welcome-recents-thumb')?.naturalWidth > 0) &&
      document.querySelectorAll('#drop-zone .drop-btn-icon .menu-ico').length === 2 &&
      !state.sidebarOpen && !state.showingFavs;
  }, images.length, { timeout: 45000 });
  await assertScene(win, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) {
      return { ok: false, why: `theme is ${document.documentElement.getAttribute('data-theme')}` };
    }
    if (!window.CVWorkspace?.model?.active?.welcome) return { ok: false, why: 'the Home tab is not active' };
    if (state.sidebarOpen) return { ok: false, why: 'the sidebar is open on Home' };
    if (state.showingFavs) return { ok: false, why: 'Favorites view is active on Home' };
    const panel = document.getElementById('welcome-recents');
    const list = document.getElementById('welcome-recents-list');
    if (!panel || panel.hidden || !list) return { ok: false, why: 'the Recent panel is hidden' };
    const items = [...list.querySelectorAll('.welcome-recents-item')];
    if (items.length !== expected.count) return { ok: false, why: `the Recent list has ${items.length} items` };
    if (items.some(item => !(item.querySelector('.welcome-recents-item-icon.has-thumb .welcome-recents-thumb')?.naturalWidth > 0))) {
      return { ok: false, why: 'a Recent thumbnail is missing or not loaded' };
    }
    if (list.scrollWidth > list.clientWidth + 1) return { ok: false, why: 'the Recent list overflows horizontally' };
    const strip = document.getElementById('image-tab-list');
    const activeTab = strip?.querySelector('.image-tab-shell.active');
    if (!strip || !activeTab) return { ok: false, why: 'the Home tab button is missing' };
    const stripRect = strip.getBoundingClientRect();
    const tabRect = activeTab.getBoundingClientRect();
    if (tabRect.left < stripRect.left - 1 || tabRect.right > stripRect.right + 1) {
      return { ok: false, why: 'the active Home tab is outside the visible tab strip' };
    }
    const paste = document.getElementById('btn-drop-paste');
    const youtube = document.getElementById('btn-drop-youtube');
    if (!paste?.querySelector('.drop-btn-icon .menu-ico') || !youtube?.querySelector('.drop-btn-icon .menu-ico')) {
      return { ok: false, why: 'the Home action icons are missing' };
    }
    if (paste.querySelector('.drop-btn-label')?.textContent !== window.CVI18n.t('drop_paste')) {
      return { ok: false, why: 'the Paste label is not localized' };
    }
    if (youtube.querySelector('.drop-btn-label')?.textContent !== window.CVI18n.t('drop_youtube')) {
      return { ok: false, why: 'the YouTube label is not localized' };
    }
    return { ok: true };
  }, 'Home scene', { lang, theme, count: images.length });
}

async function captureHome(win, outDir, lang, theme, webpOut, images) {
  await prepareHomeScene(win, images, lang, theme);
  // Park the pointer and focus so no hover or focus ring is published.
  await win.mouse.move(4, 4);
  await win.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (typeof ttHide === 'function') ttHide();
  });
  await win.waitForTimeout(400);
  const view = theme === LIGHT_THEME ? 'home-light' : 'home';
  await capture(win, outDir, `${view}-${lang}.png`);
  if (webpOut) await exportWebsiteWebp(outDir, webpOut, view, lang);
}

async function captureLanguage(app, outDir, lang, theme = THEME, webpOut = null, views = ALL_VIEWS) {
  const selected = new Set(views);
  const ffmpeg = resolveFfmpeg();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-readme-'));
  // Use a neutral workspace folder when running locally so Home Recent paths
  // never expose a personal Windows username.
  const suiteTempRoot = path.resolve(import.meta.dirname, '..', '..', '_AgentsTemp');
  const neutralRoot = fs.existsSync(suiteTempRoot)
    ? fs.mkdtempSync(path.join(suiteTempRoot, 'cv-samples-'))
    : null;
  const mediaDir = path.join(neutralRoot || dataDir, FOLDERS[lang]);
  fs.mkdirSync(mediaDir, { recursive: true });
  let win;
  let savedCursor = null;
  try {
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
      window: { ...WINDOW, maximized: false },
      app: {
        language: lang, appearanceTheme: theme, onboardingDone: true, closeChoiceMade: true,
        closeToTray: false, checkUpdatesOnStartup: false, toggleHotkey: 'disabled', contextMenuEnabled: false,
        autoBackup: { enabled: false },
      },
    }));
    const env = { ...process.env, CV_E2E_USER_DATA: dataDir };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({ args: [path.resolve(import.meta.dirname, '..')], env });
    if (process.platform === 'win32') {
      savedCursor = await app.evaluate(({ screen }) => screen.getCursorScreenPoint()).catch(() => null);
      moveCursor({ x: 0, y: 0 });
    }
    win = await waitForMainPage(app);
    await win.waitForLoadState('domcontentloaded');
    await win.waitForFunction(() => !!(window.CVWorkspace && window.CVWorkspace.ready));
    // Soften the decorative 40px canvas grid slightly in dark/gray captures so
    // downscaling + WebP encoding does not exaggerate it beyond real-monitor visibility.
    if (theme !== LIGHT_THEME) {
      await win.addStyleTag({ content: '#viewer-wrap::before { opacity: 0.65; }' });
    }
    // The display may be smaller than the capture size, so force the viewport
    // once the startup bounds settle.
    await fitViewport(app, win, WINDOW);
    const contentSize = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    console.log(`  window content: ${contentSize.width}×${contentSize.height}`);

    const images = await writeSampleImages(win, mediaDir, lang);
    await win.evaluate(async (items) => { await window.CVWorkspace.openFiles(items); }, images.slice(0, 3));
    await waitIdle(win);
    await win.waitForTimeout(700);
    const originalTabs = await snapshotWorkspaceTabs(win);
    await prepareShowcaseTabs(win, images);
    if (selected.has('main')) {
      // The main shot shows the thumbnail sidebar, so reveal it first.
      await win.evaluate(() => { if (!state.sidebarOpen) document.getElementById('sidebar-handle').click(); });
      await win.waitForFunction(() => state.sidebarOpen === true);
      await win.waitForTimeout(700);
      await assertScene(win, () => {
        const img = document.getElementById('main-img');
        const tabs = document.querySelectorAll('.image-tab-shell').length;
        const star = document.querySelector('.image-tab-shell .image-tab-media-icon[data-media-type="star"]');
        const list = document.getElementById('image-tab-list');
        if (!document.body.classList.contains('sidebar-open')) return { ok: false, why: 'the thumbnail sidebar is closed' };
        if (!img || !img.complete || img.naturalWidth === 0) return { ok: false, why: 'the featured image did not load' };
        if (tabs < 7) return { ok: false, why: `only ${tabs} tabs are open` };
        if (!star || star.hidden) return { ok: false, why: 'the Favorites tab star is missing' };
        if (state.showingFavs) return { ok: false, why: 'the Favorites view is active instead of the folder view' };
        if (!list || list.scrollWidth <= list.clientWidth + 1) return { ok: false, why: 'the tab strip does not overflow' };
        if (!list.classList.contains('tab-fade-right')) return { ok: false, why: 'the clipped right edge is not faded' };
        return { ok: true };
      }, 'main viewer scene');
      await win.mouse.move(4, 4);
      await win.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await win.waitForTimeout(250);
      const mainView = theme === LIGHT_THEME ? 'main-light' : theme === GRAY_THEME ? 'main-gray' : 'main';
      await capture(win, outDir, `${mainView}-${lang}.png`);
      if (webpOut) await exportWebsiteWebp(outDir, webpOut, mainView, lang);
    }
    await win.evaluate(() => { if (state.sidebarOpen) document.getElementById('sidebar-handle').click(); });
    await win.waitForFunction(() => state.sidebarOpen === false);

    if (theme === GRAY_THEME) return;
    if (selected.has('home')) await captureHome(win, outDir, lang, theme, webpOut, images);

    // The light run only publishes the main and Home twins; the media views are dark.
    if (theme !== THEME) return;
    await restoreShowcaseTabs(win, originalTabs);

    // Settings search across every tab with grouped results.
    if (selected.has('settings-search')) await captureSettingsSearch(win, outDir, lang, webpOut);

    // Appearance settings tab with all 3 theme cards and accent swatches.
    if (selected.has('appearance')) await captureAppearance(win, outDir, lang, webpOut);

    if (selected.has('adjust')) {
      // Adjustments panel with a live preview.
      await win.locator('#btn-adjust').click();
      await win.waitForFunction(() => document.getElementById('modal-adjust')?.classList.contains('active'));
      await win.evaluate(() => {
        const set = (id, value) => {
          const el = document.getElementById(id);
          el.value = String(value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        set('adj-brightness', 8);
        set('adj-contrast', 14);
        set('adj-saturation', 18);
      });
      await win.waitForTimeout(500);
      await assertScene(win, () => {
        const img = document.getElementById('main-img');
        if (!document.getElementById('modal-adjust')?.classList.contains('active')) return { ok: false, why: 'the adjust modal is not open' };
        if (!img || !img.complete || img.naturalWidth === 0) return { ok: false, why: 'the adjust preview image did not load' };
        return { ok: true };
      }, 'adjust scene');
      await capture(win, outDir, `adjust-${lang}.png`);
      if (webpOut) await exportWebsiteWebp(outDir, webpOut, 'adjust', lang);
      await win.keyboard.press('Escape');
      await win.waitForFunction(() => !document.getElementById('modal-adjust')?.classList.contains('active'));
    }

    if (selected.has('audio')) {
      // Audio player with the spectrum visualizer and the equalizer open.
      const audioPath = path.join(mediaDir, NAMES[lang].audio);
      const audioSize = writeSampleAudio(audioPath);
      await win.evaluate(async (item) => { await window.CVWorkspace.openFiles([item]); }, { path: audioPath, name: NAMES[lang].audio, size: audioSize });
      await waitIdle(win);
      await win.waitForFunction(() => !document.getElementById('audio-stage')?.hidden);
      await win.waitForFunction(() => document.body.classList.contains('waveform-ready'), null, { timeout: 30000 });
      await win.waitForTimeout(800);
      await win.locator('#audio-equalizer-toggle').click();
      await win.waitForFunction(() => !document.getElementById('audio-equalizer-panel')?.hidden);
      await win.evaluate(() => {
        const power = document.getElementById('audio-equalizer-power');
        if (power.getAttribute('aria-checked') !== 'true') power.click();
      });
      await win.evaluate(() => {
        const preset = document.getElementById('audio-equalizer-preset');
        preset.value = 'electronic';
        preset.dispatchEvent(new Event('input', { bubbles: true }));
        preset.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await win.waitForTimeout(1200);
      await assertScene(win, () => {
        if (document.getElementById('audio-stage')?.hidden) return { ok: false, why: 'the audio stage is hidden' };
        if (!document.body.classList.contains('waveform-ready')) return { ok: false, why: 'the waveform never became ready' };
        if (document.getElementById('audio-equalizer-panel')?.hidden) return { ok: false, why: 'the equalizer panel is hidden' };
        return { ok: true };
      }, 'audio scene');
      await capture(win, outDir, `audio-${lang}.png`);
      if (webpOut) await exportWebsiteWebp(outDir, webpOut, 'audio', lang);
      await win.locator('#audio-equalizer-close').click();
    }

    if (selected.has('video')) {
      // Video player using the Aurora Fjord photo so it stays distinct from main.
      const videoPath = path.join(mediaDir, NAMES[lang].video);
      const videoSize = writeSampleVideo(ffmpeg, images[4].path, videoPath);
      await win.evaluate(async (item) => { await window.CVWorkspace.openFiles([item]); }, { path: videoPath, name: NAMES[lang].video, size: videoSize });
      await waitIdle(win);
      await win.waitForFunction(() => window.CVVideo?.element?.readyState >= 2, null, { timeout: 30000 });
      await win.evaluate(() => window.CVVideo.element.play());
      await win.waitForTimeout(2200);
      // Hover inside the real viewport so the transport controls stay visible.
      const viewport = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
      await win.mouse.move(viewport.width / 2, viewport.height - 100);
      await assertScene(win, () => {
        if ((window.CVVideo?.element?.readyState ?? 0) < 2) return { ok: false, why: 'the video never became ready' };
        if (window.CVVideo?.element?.paused) return { ok: false, why: 'the video is paused in the capture' };
        return { ok: true };
      }, 'video scene');
      await capture(win, outDir, `video-${lang}.png`);
      if (webpOut) await exportWebsiteWebp(outDir, webpOut, 'video', lang);
    }

    if (selected.has('youtube')) {
      await captureYouTube(app, win, outDir, lang, webpOut);
    }
  } finally {
    if (savedCursor) {
      try { moveCursor(savedCursor); } catch { /* ignore */ }
    }
    if (app) await app.close().catch(() => {});
    for (let attempt = 0; attempt < 6; attempt++) {
      try { fs.rmSync(dataDir, { recursive: true, force: true }); break; }
      catch { await new Promise((resolve) => setTimeout(resolve, 500)); }
    }
    if (neutralRoot) {
      for (let attempt = 0; attempt < 6; attempt++) {
        try { fs.rmSync(neutralRoot, { recursive: true, force: true }); break; }
        catch { await new Promise((resolve) => setTimeout(resolve, 500)); }
      }
    }
  }
}

async function captureYouTube(app, win, outDir, lang, webpOut = null) {
  const BOT_WALL_RE = /no eres un bot|Sign in to confirm|confirm you.?re not a bot/i;
  const checkBotWall = async () => {
    const hostStatus = await win.evaluate(() => document.getElementById('youtube-status')?.textContent || '').catch(() => '');
    if (BOT_WALL_RE.test(hostStatus)) {
      throw new Error(`YOUTUBE_BOT_WALL: ${hostStatus.trim()}`);
    }
    const frameTexts = await app.evaluate(({ webContents }) => {
      const child = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/assets/youtube-player.html'));
      if (!child) return [];
      return Promise.all(
        child.mainFrame.frames.map((f) => f.executeJavaScript('document.body ? document.body.innerText.slice(0, 1200) : ""').catch(() => '')),
      );
    }).catch(() => []);
    for (const text of frameTexts) {
      if (BOT_WALL_RE.test(text)) {
        throw new Error(`YOUTUBE_BOT_WALL: YouTube presented a sign-in or bot verification wall.`);
      }
    }
  };

  const loadAndPlay = async (url, startSeconds) => {
    await win.evaluate((targetUrl) => {
      window.CVYouTube.openDialog();
      const input = document.getElementById('youtube-url');
      input.value = targetUrl;
      document.getElementById('youtube-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }, url);
    await win.waitForFunction(() => !document.getElementById('youtube-panel')?.hidden, null, { timeout: 15000 });
    await win.waitForFunction(() => Boolean(window.CVYouTube?.info?.videoId), null, { timeout: 30000 });
    await checkBotWall();
    await win.evaluate(() => window.CVYouTube.command('mute'));
    await win.waitForFunction(() => Boolean(window.CVYouTube?.info?.muted), null, { timeout: 10000 }).catch(() => {});
    await win.evaluate(() => window.CVYouTube.command('toggle'));

    const playDeadline = Date.now() + 25000;
    let clickedOfficialPlay = false;
    while (Date.now() < playDeadline) {
      await checkBotWall();
      const info = await win.evaluate(() => window.CVYouTube?.info || {});
      if (info.error && typeof info.error === 'number') {
        throw new Error(`YOUTUBE_EMBED_ERROR: ${info.error}`);
      }
      if (info.state === 1 && info.time > startSeconds + 0.8) return info;
      if (!clickedOfficialPlay && info.state !== 1) {
        const statusText = await win.evaluate(() => document.getElementById('youtube-status')?.textContent || '').catch(() => '');
        if (/pulsa|press|autoplay|play/i.test(statusText) || info.state === 5 || info.state === 2) {
          clickedOfficialPlay = true;
          await app.evaluate(({ BrowserWindow, webContents }) => {
            const mainWin = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('CyberViewer.html'));
            const child = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/assets/youtube-player.html'));
            if (!mainWin || !child) return false;
            mainWin.show();
            mainWin.focus();
            child.focus();
            const frame = child.mainFrame.frames.find((f) => /^https:\/\/www\.youtube(?:-nocookie)?\.com\//.test(f.url));
            if (!frame) return false;
            return frame.executeJavaScript(
              '(() => { const btn = document.querySelector(".ytp-large-play-button, .ytp-play-button, .ytmCuedOverlayPlayButton"); if (btn) { btn.click(); return true; } return false; })()',
              true,
            ).catch(() => false);
          }).catch(() => {});
        }
      }
      await win.waitForTimeout(400);
    }
    throw new Error('YOUTUBE_PLAY_TIMEOUT: Video did not reach active playback in time.');
  };

  let info = null;
  let lastError = null;
  for (let i = 0; i < YOUTUBE_CANDIDATES.length; i += 1) {
    const candidate = YOUTUBE_CANDIDATES[i];
    try {
      info = await loadAndPlay(candidate.url, candidate.start);
      break;
    } catch (err) {
      if (String(err.message || err).startsWith('YOUTUBE_BOT_WALL')) throw err;
      lastError = err;
      console.warn(`YouTube candidate ${i + 1} (${candidate.url}) failed (${err.message}); trying next...`);
      await win.evaluate(() => {
        const ws = window.CVWorkspace;
        if (ws?.model?.activeId) ws.closeTabs([ws.model.activeId], { discard: true, remember: false });
      }).catch(() => {});
      await win.waitForTimeout(300);
    }
  }
  if (!info) throw lastError || new Error('All YouTube sample candidates failed.');

  console.log(`  YouTube playing: id=${info.videoId} state=${info.state} t=${info.time.toFixed(1)}s`);
  await win.waitForTimeout(1600);
  await checkBotWall();
  await win.mouse.move(4, 4);
  await win.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await win.waitForTimeout(250);

  const hostBuf = await win.screenshot({ scale: 'css' });
  const childShot = await app.evaluate(async ({ BrowserWindow, webContents }) => {
    const mainWin = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('CyberViewer.html'));
    const child = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/assets/youtube-player.html'));
    if (!mainWin || !child) throw new Error('YouTube WebContentsView not found for capture.');
    const view = mainWin.contentView.children.find((item) => item.webContents === child);
    if (!view || !view.getVisible()) throw new Error('YouTube WebContentsView is not visible.');
    await child.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const bounds = view.getBounds();
    const img = await child.capturePage();
    return { bounds, pngBase64: img.toPNG().toString('base64') };
  });

  const sharp = (await import('sharp')).default;
  const targetW = Math.max(1, Math.round(childShot.bounds.width));
  const targetH = Math.max(1, Math.round(childShot.bounds.height));
  const childPng = await sharp(Buffer.from(childShot.pngBase64, 'base64'))
    .resize(targetW, targetH, { kernel: 'lanczos3' })
    .png()
    .toBuffer();

  const outPath = path.join(outDir, `youtube-${lang}.png`);
  await sharp(hostBuf)
    .composite([{
      input: childPng,
      left: Math.max(0, Math.round(childShot.bounds.x)),
      top: Math.max(0, Math.round(childShot.bounds.y)),
    }])
    .png()
    .toFile(outPath);

  console.log(`shot: youtube-${lang}.png (${Math.round(fs.statSync(outPath).size / 1024)} KB, view=${Math.round(childShot.bounds.x)},${Math.round(childShot.bounds.y)} ${targetW}x${targetH})`);
  if (webpOut) await exportWebsiteWebp(outDir, webpOut, 'youtube', lang);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(process.cwd(), opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const webpOut = opts.webp ? path.resolve(process.cwd(), opts.webp) : null;
  const onlyYouTube = opts.views.length === 1 && opts.views[0] === 'youtube';
  const themes = onlyYouTube ? [THEME] : [THEME, LIGHT_THEME, GRAY_THEME];
  for (const lang of opts.langs) {
    console.log(`Capturing ${lang}...`);
    for (const theme of themes) {
      await captureLanguage(null, outDir, lang, theme, webpOut, opts.views);
    }
  }
  console.log(`Captured ${opts.langs.length} language(s) -> ${outDir}`);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
