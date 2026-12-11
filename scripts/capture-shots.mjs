import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from '@playwright/test';

const SUPPORTED_LANGS = ['en', 'es', 'de', 'fr', 'it', 'pt'];
const SUPPORTED_THEMES = ['cyberviewer', 'gray', 'light'];

function parseArgs(argv) {
  const opts = {
    out: 'test-results/shots',
    langs: ['en', 'es'],
    themes: ['cyberviewer', 'gray', 'light'],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (arg === '--langs' && argv[i + 1]) {
      opts.langs = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter((s) => SUPPORTED_LANGS.includes(s));
    } else if (arg === '--themes' && argv[i + 1]) {
      opts.themes = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter((s) => SUPPORTED_THEMES.includes(s));
    }
  }
  if (!opts.langs.length) throw new Error(`No valid languages specified. Supported: ${SUPPORTED_LANGS.join(', ')}`);
  if (!opts.themes.length) throw new Error(`No valid themes specified. Supported: ${SUPPORTED_THEMES.join(', ')}`);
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

async function createDemoPng(page, filePath) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 800;
    const ctx = canvas.getContext('2d');

    const sky = ctx.createLinearGradient(0, 0, 1280, 800);
    sky.addColorStop(0, '#07111e');
    sky.addColorStop(0.55, '#0c233a');
    sky.addColorStop(1, '#081726');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 1280, 800);

    const glow = ctx.createRadialGradient(880, 240, 20, 880, 240, 420);
    glow.addColorStop(0, 'rgba(0, 242, 255, 0.38)');
    glow.addColorStop(0.5, 'rgba(14, 165, 233, 0.14)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1280, 800);

    ctx.strokeStyle = 'rgba(0, 242, 255, 0.14)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= 1280; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 420);
      ctx.lineTo(x, 800);
      ctx.stroke();
    }
    for (let y = 420; y <= 800; y += 38) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(1280, y);
      ctx.stroke();
    }

    ctx.fillStyle = '#0f2740';
    ctx.beginPath();
    ctx.moveTo(0, 610);
    ctx.lineTo(280, 390);
    ctx.lineTo(540, 520);
    ctx.lineTo(840, 310);
    ctx.lineTo(1110, 480);
    ctx.lineTo(1280, 380);
    ctx.lineTo(1280, 800);
    ctx.lineTo(0, 800);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(0, 212, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(880, 240, 62, 0, Math.PI * 2);
    ctx.fill();

    return canvas.toDataURL('image/png').split(',')[1];
  });
  fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
  return fs.statSync(filePath).size;
}

async function capture(page, outDir, filename, meta, manifest) {
  const target = path.join(outDir, filename);
  await page.waitForTimeout(250);
  await page.screenshot({ path: target });
  const bytes = fs.statSync(target).size;
  manifest.push({ file: filename, bytes, ...meta });
  console.log(`shot: ${filename} (${Math.round(bytes / 1024)} KB)`);
}

/**
 * Refuses to publish pixels whose content does not match the running app
 * (SUITE-CAPTURES "Verify before saving"). `check` runs in the renderer and
 * returns { ok, why }.
 */
async function assertScene(page, check, what) {
  const result = await page.evaluate(check);
  if (!result?.ok) throw new Error(`Capture assertion failed: ${result?.why || what}.`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(process.cwd(), opts.out);
  fs.mkdirSync(outDir, { recursive: true });

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-shots-'));
  const manifest = [];
  let app;

  try {
    fs.writeFileSync(
      path.join(dataDir, 'settings.json'),
      JSON.stringify({
        window: { width: 1280, height: 800, maximized: false },
        app: {
          language: opts.langs[0],
          appearanceTheme: opts.themes[0],
          onboardingDone: false,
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

    app = await electron.launch({ args: [path.resolve(import.meta.dirname, '..')], env });
    const page = await waitForMainPage(app);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => !!(window.CVWorkspace && window.CVWorkspace.ready));
    await page.waitForTimeout(450);

    const demoImgPath = path.join(dataDir, 'demo-horizon.png');
    const demoImgSize = await createDemoPng(page, demoImgPath);

    // 1. Capture onboarding shots across requested themes and languages.
    for (const lang of opts.langs) {
      await page.locator(`#onboarding-lang-grid .onboarding-lang-btn[data-lang-code="${lang}"]`).click();
      for (const theme of opts.themes) {
        await page.locator(`#onboarding-theme-grid .theme-card[data-theme-opt="${theme}"]`).click();
        await capture(page, outDir, `01-onboarding-${lang}-${theme}.png`, { view: 'onboarding', lang, theme }, manifest);
      }
    }

    // Complete onboarding cleanly so we can open media and Settings.
    await page.locator('#btn-onboarding-primary').click();
    await page.locator('#btn-onboarding-primary').click();
    await page.locator('#btn-onboarding-primary').click();

    await page.evaluate(
      async (fileInfo) => {
        await window.CVWorkspace.openFiles([fileInfo]);
      },
      { path: demoImgPath, name: 'demo-horizon.png', size: demoImgSize },
    );
    await page.waitForFunction(
      () =>
        window.CVWorkspace?.ready &&
        !window.CVWorkspace.busy &&
        document.getElementById('main-img')?.complete &&
        document.getElementById('main-img')?.naturalWidth > 0,
    );

    // 2. Capture viewer and settings shots for each (lang, theme).
    for (const lang of opts.langs) {
      await page.locator('#btn-config').click();
      await page.evaluate((code) => {
        const sel = document.getElementById('cfg-lang');
        if (sel) {
          sel.value = code;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }, lang);
      await page.keyboard.press('Escape');

      for (const theme of opts.themes) {
        await page.locator('#btn-config').click();
        await page.locator('#modal-config [data-config-tab="appearance"]').click();
        await page.locator(`#cfg-theme-group .theme-card[data-theme-opt="${theme}"]`).click();
        await capture(page, outDir, `03-settings-${lang}-${theme}.png`, { view: 'settings', lang, theme }, manifest);

        await page.keyboard.press('Escape');
        // The featured promise keeps the thumbnail sidebar open in every
        // theme; the settings round trip can close it, so ensure per capture.
        const sidebarOpen = await page.evaluate(() => document.body.classList.contains('sidebar-open'));
        if (!sidebarOpen) {
          await page.locator('#sidebar-handle').click();
          await page.waitForFunction(() => document.body.classList.contains('sidebar-open'));
        }
        // The viewer shot must show the seeded sample in an active tab with
        // the sidebar open and populated, never an empty placeholder state.
        await assertScene(
          page,
          () => {
            const model = window.CVWorkspace?.model;
            const tabs = document.querySelectorAll('.image-tab-shell').length;
            const active = document.querySelector('.image-tab-shell.active .image-tab[aria-selected="true"]');
            const img = document.getElementById('main-img');
            const thumbs = document.querySelectorAll('#sidebar-inner .thumb-item').length;
            if (tabs < 1) return { ok: false, why: 'no image tab is open' };
            if (!active) return { ok: false, why: 'no tab is marked active' };
            if (!img || !img.complete || img.naturalWidth === 0) return { ok: false, why: 'the main image did not load' };
            if (!document.body.classList.contains('sidebar-open')) return { ok: false, why: 'the thumbnail sidebar is closed' };
            if (thumbs < 1) return { ok: false, why: 'the sidebar shows no thumbnails' };
            const activeTab = model?.tabs?.find((t) => t.id === model.activeId);
            const name = activeTab?.image?.file?.name || '';
            if (!name.includes('demo-horizon')) return { ok: false, why: 'the active tab is not the seeded sample file' };
            return { ok: true };
          },
          'viewer scene',
        );
        await capture(page, outDir, `02-viewer-${lang}-${theme}.png`, { view: 'viewer', lang, theme }, manifest);
      }
    }

    const manifestPath = path.join(outDir, 'manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify({ generatedAt: new Date().toISOString(), count: manifest.length, items: manifest }, null, 2));
    console.log(`Captured ${manifest.length} screenshot(s) -> ${outDir}`);
  } finally {
    if (app) {
      await app.close();
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
