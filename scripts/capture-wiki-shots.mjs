// Captures the wiki illustration pair for the Gray theme with the Silver
// accent: Settings > Appearance in English and Spanish, from the real app.
// Usage: node scripts/capture-wiki-shots.mjs [--out <dir>] [--langs en,es]
//
// The native Explorer preview capture is not part of this script: it drives
// Explorer instead of the Electron window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron as electron } from '@playwright/test';
import { writeSampleImages } from './capture-readme-shots.mjs';

const SUPPORTED_LANGS = ['en', 'es'];
const WINDOW = { width: 1280, height: 800 };
const THEME = 'gray';
const ACCENT = '#c9c9c9';

function parseArgs(argv) {
  const opts = { out: 'test-results/wiki-shots', langs: ['en', 'es'] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (arg === '--langs' && argv[i + 1]) {
      opts.langs = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter((s) => SUPPORTED_LANGS.includes(s));
    }
  }
  if (!opts.langs.length) throw new Error(`No valid languages. Supported: ${SUPPORTED_LANGS.join(', ')}`);
  return opts;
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

async function waitIdle(page) {
  await page.waitForFunction(() => window.CVWorkspace?.ready && !window.CVWorkspace.busy, null, { timeout: 30000 });
}

async function assertScene(page, check, what, arg) {
  const result = await page.evaluate(check, arg);
  if (!result?.ok) throw new Error(`Capture assertion failed: ${result?.why || what}.`);
}

async function capture(page, outDir, filename) {
  const target = path.join(outDir, filename);
  await page.waitForTimeout(450);
  await page.screenshot({ path: target, scale: 'css' });
  const bytes = fs.statSync(target).size;
  if (bytes < 20000) {
    throw new Error(`The saved PNG is suspiciously small (${bytes} bytes): ${target}`);
  }
  console.log(`shot: ${filename} (${Math.round(bytes / 1024)} KB)`);
  return { file: filename, bytes };
}

async function captureLanguage(outDir, lang) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-wiki-'));
  const mediaDir = path.join(dataDir, 'CyberGems');
  fs.mkdirSync(mediaDir, { recursive: true });
  let app;
  try {
    fs.writeFileSync(
      path.join(dataDir, 'settings.json'),
      JSON.stringify({
        window: { ...WINDOW, maximized: false },
        app: {
          language: lang,
          appearanceTheme: THEME,
          accentColor: ACCENT,
          onboardingDone: true,
          closeChoiceMade: true,
          closeToTray: false,
          checkUpdatesOnStartup: false,
          toggleHotkey: 'disabled',
          contextMenuEnabled: false,
          autoBackup: { enabled: false },
        },
      }),
    );

    const env = { ...process.env, CV_E2E_USER_DATA: dataDir };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({ args: [path.resolve(import.meta.dirname, '..')], env });
    const page = await waitForMainPage(app);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => !!(window.CVWorkspace && window.CVWorkspace.ready));

    await app.evaluate(({ BrowserWindow }, size) => {
      const target = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('CyberViewer.html'));
      if (!target) return null;
      if (target.isMaximized()) target.unmaximize();
      target.setContentSize(size.width, size.height);
      return target.getContentSize();
    }, WINDOW);
    await page.waitForTimeout(500);

    const images = await writeSampleImages(page, mediaDir, lang);
    await page.evaluate(async (items) => { await window.CVWorkspace.openFiles(items); }, images.slice(0, 3));
    await waitIdle(page);
    await page.waitForTimeout(500);

    await page.locator('#btn-config').click();
    await page.waitForFunction(() => document.getElementById('modal-config')?.classList.contains('active'));
    await page.locator('#modal-config [data-config-tab="appearance"]').click();
    await page.waitForFunction(() => {
      const panel = document.getElementById('config-tab-appearance');
      return !!panel && panel.offsetParent !== null;
    });
    await page.locator('#cfg-theme-group .theme-card[data-theme-opt="gray"]').click();
    await page.locator('#cfg-accent-row .color-opt[data-color="#c9c9c9"]').click();
    await page.waitForTimeout(500);

    await assertScene(page, (expected) => {
      const root = document.documentElement;
      const modal = document.getElementById('modal-config');
      const tab = document.querySelector('#modal-config [data-config-tab="appearance"]');
      const panel = document.getElementById('config-tab-appearance');
      const gray = document.querySelector('#cfg-theme-group .theme-card[data-theme-opt="gray"]');
      const silver = document.querySelector('#cfg-accent-row .color-opt[data-color="#c9c9c9"]');
      const accent = getComputedStyle(root).getPropertyValue('--cyber-accent').trim().toLowerCase();
      const settings = state?.settings?.app || {};
      const accentOk = accent === expected.accent || accent === 'rgb(201, 201, 201)';
      if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
      if (root.getAttribute('data-theme') !== 'gray') return { ok: false, why: `theme is ${root.getAttribute('data-theme')}` };
      if (settings.appearanceTheme !== 'gray') return { ok: false, why: `saved theme is ${settings.appearanceTheme}` };
      if ((settings.accentColor || '').toLowerCase() !== expected.accent) return { ok: false, why: `saved accent is ${settings.accentColor}` };
      if (!accentOk) return { ok: false, why: `computed accent is ${accent}` };
      if (!modal?.classList.contains('active')) return { ok: false, why: 'Settings is not open' };
      if (tab?.getAttribute('aria-selected') !== 'true') return { ok: false, why: 'Appearance tab is not selected' };
      if (!panel || panel.offsetParent === null) return { ok: false, why: 'Appearance panel is not visible' };
      if (gray?.getAttribute('aria-checked') !== 'true') return { ok: false, why: 'Gray theme card is not checked' };
      if (silver?.getAttribute('aria-pressed') !== 'true') return { ok: false, why: 'Silver accent is not pressed' };
      if (!silver?.classList.contains('active')) return { ok: false, why: 'Silver accent is not active' };
      return { ok: true };
    }, 'Gray theme with the Silver accent', { lang, accent: ACCENT });

    const shot = await capture(page, outDir, `wiki-appearance-gray-silver-${lang}.png`);
    return { lang, ...shot };
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(process.cwd(), opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const items = [];
  for (const lang of opts.langs) {
    console.log(`Capturing ${lang} Gray + Silver...`);
    items.push(await captureLanguage(outDir, lang));
  }
  const sharp = (await import('sharp')).default;
  const dimensions = [];
  for (const item of items) {
    const meta = await sharp(path.join(outDir, item.file)).metadata();
    dimensions.push(`${meta.width}x${meta.height}`);
  }
  if (new Set(dimensions).size !== 1) {
    throw new Error(`The language pair does not share one size: ${dimensions.join(', ')}`);
  }
  const manifest = { generatedAt: new Date().toISOString(), theme: THEME, accent: ACCENT, size: dimensions[0], items };
  fs.writeFileSync(path.join(outDir, 'wiki-shots-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Captured ${items.length} wiki appearance shot(s) -> ${outDir} (${dimensions[0]})`);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
