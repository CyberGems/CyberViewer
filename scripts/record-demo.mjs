import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from '@playwright/test';

const SUPPORTED_LANGS = ['en', 'es', 'de', 'fr', 'it', 'pt'];
const SUPPORTED_THEMES = ['cyberviewer', 'gray', 'light'];

function parseArgs(argv) {
  const opts = {
    out: 'test-results/demos',
    lang: 'en',
    theme: 'cyberviewer',
    fps: 15,
    width: 960,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (arg === '--lang' && argv[i + 1]) opts.lang = argv[++i].trim().toLowerCase();
    else if (arg === '--theme' && argv[i + 1]) opts.theme = argv[++i].trim().toLowerCase();
    else if (arg === '--fps' && argv[i + 1]) opts.fps = Math.max(5, Math.min(30, Number(argv[++i]) || 15));
    else if (arg === '--width' && argv[i + 1]) opts.width = Math.max(480, Math.min(1280, Number(argv[++i]) || 960));
  }
  if (!SUPPORTED_LANGS.includes(opts.lang)) throw new Error(`Unsupported language: ${opts.lang}`);
  if (!SUPPORTED_THEMES.includes(opts.theme)) throw new Error(`Unsupported theme: ${opts.theme}`);
  return opts;
}

function resolveFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return 'ffmpeg';
  } catch {
    const cacheRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
    if (fs.existsSync(cacheRoot)) {
      for (const entry of fs.readdirSync(cacheRoot)) {
        if (!entry.startsWith('ffmpeg-')) continue;
        const candidate = path.join(cacheRoot, entry, process.platform === 'win32' ? 'ffmpeg-win64.exe' : 'ffmpeg-linux');
        if (fs.existsSync(candidate)) return candidate;
        const fallback = path.join(cacheRoot, entry, 'ffmpeg.exe');
        if (fs.existsSync(fallback)) return fallback;
      }
    }
  }
  throw new Error('FFmpeg not found on PATH or inside ms-playwright cache.');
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

async function writeSampleImages(page, dataDir) {
  const payloads = await page.evaluate(() => {
    const build = (c1, c2, c3, shape) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      const grad = ctx.createLinearGradient(0, 0, 1280, 720);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1280, 720);

      ctx.fillStyle = c3;
      if (shape === 'circle') {
        ctx.beginPath();
        ctx.arc(640, 360, 175, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(640, 360);
        ctx.rotate(Math.PI / 6);
        ctx.fillRect(-150, -150, 300, 300);
        ctx.restore();
      }
      return canvas.toDataURL('image/png').split(',')[1];
    };
    return [
      { name: 'demo-nebula.png', data: build('#091426', '#103554', 'rgba(0, 242, 255, 0.78)', 'circle') },
      { name: 'demo-prism.png', data: build('#1c122e', '#3b1d5e', 'rgba(244, 114, 182, 0.8)', 'square') },
    ];
  });

  return payloads.map((item) => {
    const filePath = path.join(dataDir, item.name);
    fs.writeFileSync(filePath, Buffer.from(item.data, 'base64'));
    return { path: filePath, name: item.name, size: fs.statSync(filePath).size };
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ffmpegBin = resolveFfmpeg();
  const outDir = path.resolve(process.cwd(), opts.out);
  fs.mkdirSync(outDir, { recursive: true });

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-demo-user-'));
  const rawVideoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-demo-vid-'));
  let app;
  let video;

  try {
    fs.writeFileSync(
      path.join(dataDir, 'settings.json'),
      JSON.stringify({
        window: { width: 1280, height: 720, maximized: false },
        app: {
          language: opts.lang,
          appearanceTheme: opts.theme,
          onboardingDone: true,
          closeChoiceMade: true,
          closeToTray: false,
          checkUpdatesOnStartup: false,
          toggleHotkey: 'disabled',
          contextMenuEnabled: false,
        },
      }),
    );

    const env = { ...process.env, CV_E2E_USER_DATA: dataDir };
    delete env.ELECTRON_RUN_AS_NODE;

    const launchTs = Date.now();
    app = await electron.launch({
      args: [path.resolve(import.meta.dirname, '..')],
      env,
      recordVideo: { dir: rawVideoDir, size: { width: 1280, height: 720 } },
    });

    const page = await waitForMainPage(app);
    video = page.video();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => !!(window.CVWorkspace && window.CVWorkspace.ready));
    await page.waitForTimeout(450);
    const trimSec = Math.max(0.2, (Date.now() - launchTs) / 1000 - 0.1).toFixed(2);

    const files = await writeSampleImages(page, dataDir);
    await page.evaluate(async (items) => {
      await window.CVWorkspace.openFiles(items);
    }, files);

    await page.waitForFunction(() => window.CVWorkspace?.model?.tabs?.length === 2);
    await page.waitForTimeout(900);

    // Switch between tabs so the viewer transitions between images.
    await page.locator('#image-tab-list .image-tab').nth(1).click();
    await page.waitForTimeout(900);

    // Open Settings -> Appearance and cycle themes live.
    await page.locator('#btn-config').click();
    await page.locator('#modal-config [data-config-tab="appearance"]').click();
    await page.waitForTimeout(550);

    await page.locator('#cfg-theme-group .theme-card[data-theme-opt="gray"]').click();
    await page.waitForTimeout(650);

    await page.locator('#cfg-theme-group .theme-card[data-theme-opt="light"]').click();
    await page.waitForTimeout(650);

    await page.locator('#cfg-theme-group .theme-card[data-theme-opt="cyberviewer"]').click();
    await page.waitForTimeout(550);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(750);

    await app.close();
    app = null;

    if (!video) throw new Error('Playwright video handle was not created for Electron window.');
    const recordedPath = await video.path();
    const outWebm = path.join(outDir, `cyberviewer-demo-${opts.lang}.webm`);
    const outGif = path.join(outDir, `cyberviewer-demo-${opts.lang}.gif`);
    execFileSync(
      ffmpegBin,
      ['-ss', trimSec, '-i', recordedPath, '-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-an', '-y', outWebm],
      { stdio: 'inherit' },
    );

    const filter = `fps=${opts.fps},scale=${opts.width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`;
    execFileSync(ffmpegBin, ['-i', outWebm, '-vf', filter, '-loop', '0', '-y', outGif], { stdio: 'inherit' });

    const webmSize = fs.statSync(outWebm).size;
    const gifSize = fs.statSync(outGif).size;
    console.log(`Demo WebM: ${outWebm} (${Math.round(webmSize / 1024)} KB)`);
    console.log(`Demo GIF : ${outGif} (${Math.round(gifSize / 1024)} KB)`);
  } finally {
    if (app) await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(rawVideoDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
