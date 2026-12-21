// Captures the wiki illustration pairs from the real app:
//   - wiki-editing-adjust: Color Adjustments drawer with a live preview
//   - wiki-editing-rotate: pending rotation with the Save/Discard controls
//   - wiki-editing-crop: crop frame with handles and Apply/Cancel
//   - wiki-viewing-home: Home tab with its action buttons and Recent thumbnails
//   - wiki-viewing-workspace: main viewer with the thumbnail sidebar open
//   - wiki-how-do-you-use: image context menu with the wallpaper styles submenu
//   - wiki-slideshow: windowed slideshow paused with the presentation bar visible
//   - wiki-settings-search: Settings search results across General and Interface
//   - wiki-shortcuts-guide: shortcut guide open with a query filtering its rows
//   - wiki-mp3-tag-editor: Properties with the ID3v2 tag editor
//   - wiki-appearance-gray-silver: Settings > Appearance with Gray + Silver
//   - wiki-settings-light: Settings > Appearance with Light + Cyan
// Every scene is captured in English and Spanish in the same session and
// seeded state. Usage:
//   node scripts/capture-wiki-shots.mjs [--out <dir>] [--langs en,es]
//     [--scenes id,id]
//
// The native Explorer preview capture is not part of this script: it drives
// Explorer instead of the Electron window (scripts/capture-explorer-preview.ps1).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { _electron as electron } from '@playwright/test';
import { prepareHomeScene, prepareShowcaseTabs, restoreShowcaseTabs, snapshotWorkspaceTabs, writeSampleImages } from './capture-readme-shots.mjs';

const require = createRequire(import.meta.url);

const SUPPORTED_LANGS = ['en', 'es'];
const WINDOW = { width: 1280, height: 800 };
// Published wiki illustrations are 1280x710 CSS pixels regardless of the host
// screen size; force that viewport before capturing.
const VIEWPORT = { width: 1280, height: 710 };
const DEFAULT_THEME = 'cyberviewer';
const DEFAULT_ACCENT = '#00d4ff';
const GRAY_THEME = 'gray';
const SILVER_ACCENT = '#c9c9c9';
const LIGHT_THEME = 'light';
const SEARCH_QUERIES = { en: 'tab', es: 'pestaña' };
const SHORTCUTS_QUERY = 'ctrl';

const MP3_SAMPLES = {
  en: {
    file: 'CyberGems-Horizon-Mix.mp3',
    title: 'CyberGems Horizon',
    artist: 'CyberGems',
    album: 'Sample Sessions',
    genre: 'Electronic',
    comment: 'Local sample track',
  },
  es: {
    file: 'CyberGems-Horizonte-Mezcla.mp3',
    title: 'CyberGems Horizonte',
    artist: 'CyberGems',
    album: 'Sesiones de ejemplo',
    genre: 'Electrónica',
    comment: 'Pista de ejemplo local',
  },
};

export const SCENES = [
  {
    id: 'editing-adjust',
    file: (lang) => `wiki-editing-adjust-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'editing-rotate',
    file: (lang) => `wiki-editing-rotate-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'editing-crop',
    file: (lang) => `wiki-editing-crop-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'viewing-home',
    file: (lang) => `wiki-viewing-home-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'viewing-workspace',
    file: (lang) => `wiki-viewing-workspace-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'how-do-you-use',
    file: (lang) => `wiki-how-do-you-use-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'slideshow',
    file: (lang) => `wiki-slideshow-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'settings-search',
    file: (lang) => `wiki-settings-search-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'shortcuts-guide',
    file: (lang) => `wiki-shortcuts-guide-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'mp3-tag-editor',
    file: (lang) => `wiki-mp3-tag-editor-${lang}.png`,
    theme: DEFAULT_THEME,
    accent: DEFAULT_ACCENT,
  },
  {
    id: 'appearance-gray-silver',
    file: (lang) => `wiki-appearance-gray-silver-${lang}.png`,
    theme: GRAY_THEME,
    accent: SILVER_ACCENT,
  },
  {
    id: 'settings-light',
    file: (lang) => `wiki-settings-light-${lang}.png`,
    theme: LIGHT_THEME,
    accent: DEFAULT_ACCENT,
  },
];

function parseArgs(argv) {
  const opts = { out: 'test-results/wiki-shots', langs: ['en', 'es'], scenes: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (arg === '--langs' && argv[i + 1]) {
      opts.langs = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter((s) => SUPPORTED_LANGS.includes(s));
    } else if (arg === '--scenes' && argv[i + 1]) {
      const wanted = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
      const known = new Set(SCENES.map((scene) => scene.id));
      for (const id of wanted) {
        if (!known.has(id)) throw new Error(`Unknown scene "${id}". Supported: ${[...known].join(', ')}`);
      }
      opts.scenes = wanted.length ? wanted : null;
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

/**
 * Forces the renderer viewport to the published capture size. The app
 * reasserts its startup window bounds during the first 2.5 s, so wait that
 * out, then size the content in a loop because Windows adds a frame offset
 * that varies with DPI and can clamp the startup window on small CI displays.
 */
async function fitViewport(app, page) {
  await page.waitForTimeout(3000);
  let want = { width: VIEWPORT.width, height: VIEWPORT.height };
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    if (current.width === VIEWPORT.width && current.height === VIEWPORT.height) return;
    want = {
      width: Math.max(1, want.width + (VIEWPORT.width - current.width)),
      height: Math.max(1, want.height + (VIEWPORT.height - current.height)),
    };
    await app.evaluate(({ BrowserWindow }, size) => {
      const target = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('CyberViewer.html'));
      if (!target) throw new Error('The CyberViewer window is not available.');
      if (target.isMaximized()) target.unmaximize();
      target.setContentSize(size.width, size.height);
    }, want);
    await page.waitForTimeout(250);
  }
  const final = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  throw new Error(`Could not fit the capture viewport to ${VIEWPORT.width}x${VIEWPORT.height} (got ${final.width}x${final.height}).`);
}

/**
 * Parks the pointer away from every control and clears focus so hover rings,
 * tooltips and focus outlines do not depend on where the last click landed,
 * then waits for the short CSS transitions (180-300 ms) to settle. Without
 * this, two runs of the same scene differ in the hovered swatch and row.
 */
async function settle(page) {
  await page.mouse.move(4, 4);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.waitForTimeout(2000);
}

async function capture(page, outDir, filename, options = {}) {
  if (!options.skipSettle) await settle(page);
  const target = path.join(outDir, filename);
  await page.screenshot({ path: target, scale: 'css' });
  const bytes = fs.statSync(target).size;
  if (bytes < 20000) {
    throw new Error(`The saved PNG is suspiciously small (${bytes} bytes): ${target}`);
  }
  console.log(`shot: ${filename} (${Math.round(bytes / 1024)} KB)`);
  return { file: filename, bytes };
}

async function captureEditingAdjust(page, outDir, lang) {
  await page.locator('#btn-adjust').click();
  await page.waitForFunction(() => document.getElementById('modal-adjust')?.classList.contains('active'));
  await page.evaluate(() => {
    const set = (id, value) => {
      const el = document.getElementById(id);
      el.value = String(value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('adj-brightness', 8);
    set('adj-contrast', 14);
    set('adj-saturation', 18);
  });
  await page.waitForFunction(() => (document.getElementById('main-img')?.style.filter || '').length > 0);
  await assertScene(page, (expected) => {
    const base = (() => {
      if (window.CVI18n?.language?.() !== expected.lang) return `language is ${window.CVI18n?.language?.()}`;
      if (document.documentElement.getAttribute('data-theme') !== expected.theme) return `theme is ${document.documentElement.getAttribute('data-theme')}`;
      return null;
    })();
    if (base) return { ok: false, why: base };
    const img = document.getElementById('main-img');
    if (!document.getElementById('modal-adjust')?.classList.contains('active')) return { ok: false, why: 'the adjust modal is not open' };
    if (!img || !img.complete || img.naturalWidth === 0) return { ok: false, why: 'the image did not load' };
    if (document.getElementById('adj-brightness')?.value !== '8') return { ok: false, why: 'brightness is not set' };
    if (document.getElementById('adj-contrast')?.value !== '14') return { ok: false, why: 'contrast is not set' };
    if (document.getElementById('adj-saturation')?.value !== '18') return { ok: false, why: 'saturation is not set' };
    if (!document.getElementById('main-img')?.style.filter) return { ok: false, why: 'the live preview filter is not applied' };
    return { ok: true };
  }, 'adjust scene', { lang, theme: DEFAULT_THEME });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'editing-adjust').file(lang));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-adjust')?.classList.contains('active'));
  await page.waitForTimeout(200);
  return shot;
}

async function captureEditingRotate(page, outDir, lang) {
  await page.locator('#btn-rot-r').click();
  await page.waitForFunction(() => {
    const bar = document.getElementById('pending-actions');
    return !!bar && !bar.hidden && bar.classList.contains('visible');
  });
  await assertScene(page, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: 'theme is not the default' };
    const bar = document.getElementById('pending-actions');
    const commit = document.getElementById('btn-commit');
    const discard = document.getElementById('btn-discard');
    const img = document.getElementById('main-img');
    if (!bar || bar.hidden || !bar.classList.contains('visible')) return { ok: false, why: 'pending actions are not visible' };
    if (!document.body.classList.contains('rotation-pending')) return { ok: false, why: 'rotation-pending is not set' };
    if (!commit || commit.disabled) return { ok: false, why: 'Save is not enabled' };
    if (!discard || discard.disabled) return { ok: false, why: 'Discard is not enabled' };
    if (!img || !img.complete || img.naturalWidth === 0) return { ok: false, why: 'the image did not load' };
    return { ok: true };
  }, 'rotate scene', { lang, theme: DEFAULT_THEME });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'editing-rotate').file(lang));
  await page.locator('#btn-discard').click();
  await page.waitForFunction(() => {
    const bar = document.getElementById('pending-actions');
    return !!bar && bar.hidden;
  });
  await page.waitForTimeout(200);
  return shot;
}

async function captureEditingCrop(page, outDir, lang) {
  await page.locator('#btn-crop').click();
  await page.waitForFunction(() => document.getElementById('crop-overlay')?.classList.contains('active'));
  await page.waitForFunction(() => {
    const rect = document.getElementById('crop-rect');
    return !!rect && rect.offsetWidth > 50 && rect.offsetHeight > 50;
  });
  // The frame starts around the whole image, so Apply starts disabled; drag
  // the bottom-right handle inward to make a real selection first.
  const confirmDisabled = await page.evaluate(() => {
    const btn = document.getElementById('btn-crop-confirm');
    return !btn || btn.disabled;
  });
  if (confirmDisabled) {
    const handle = page.locator('#crop-rect .ch-br');
    const box = await handle.boundingBox();
    if (!box) throw new Error('The crop bottom-right handle has no bounds.');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 140, y - 90, { steps: 12 });
    await page.mouse.up();
  }
  await page.waitForFunction(() => {
    const btn = document.getElementById('btn-crop-confirm');
    return !!btn && !btn.disabled;
  });
  await assertScene(page, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: 'theme is not the default' };
    const overlay = document.getElementById('crop-overlay');
    const rect = document.getElementById('crop-rect');
    const confirm = document.getElementById('btn-crop-confirm');
    const cancel = document.getElementById('btn-crop-cancel');
    const copy = document.getElementById('cfg-crop-copy');
    if (!overlay?.classList.contains('active')) return { ok: false, why: 'the crop overlay is not active' };
    if (!document.body.classList.contains('crop-mode')) return { ok: false, why: 'crop-mode is not set' };
    if (!rect || rect.offsetWidth < 50 || rect.offsetHeight < 50) return { ok: false, why: 'the crop rectangle is not visible' };
    if (!confirm || confirm.disabled) return { ok: false, why: 'Apply is not enabled' };
    if (!cancel) return { ok: false, why: 'Cancel is missing' };
    if (!copy?.checked) return { ok: false, why: 'Apply to a copy is not enabled' };
    return { ok: true };
  }, 'crop scene', { lang, theme: DEFAULT_THEME });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'editing-crop').file(lang));
  await page.locator('#btn-crop-cancel').click();
  await page.waitForFunction(() => !document.getElementById('crop-overlay')?.classList.contains('active'));
  await page.waitForTimeout(200);
  return shot;
}

async function captureViewingHome(page, outDir, lang, context) {
  if (!context?.images?.length) throw new Error('The viewing Home capture needs the sample images.');
  const originalTabs = await snapshotWorkspaceTabs(page);
  await prepareHomeScene(page, context.images, lang, DEFAULT_THEME);
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'viewing-home').file(lang));
  await restoreShowcaseTabs(page, originalTabs);
  return shot;
}

async function captureViewingWorkspace(page, outDir, lang, context) {
  if (!context?.images?.length) throw new Error('The viewing workspace capture needs the sample images.');
  const originalTabs = await snapshotWorkspaceTabs(page);
  await prepareShowcaseTabs(page, context.images);
  await page.evaluate(() => {
    if (!state.sidebarOpen) document.getElementById('sidebar-handle').click();
  });
  await page.waitForFunction(() => state.sidebarOpen === true && document.body.classList.contains('sidebar-open'));
  await page.waitForTimeout(350);
  // Editing scenes can leave a custom zoom; return to Fit with the sidebar
  // already open so the capture is identical whether scenes run alone or all.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('b');
  await page.waitForFunction(() => state.viewMode === 'fit');
  await page.waitForFunction(() => {
    const hud = document.getElementById('mode-hud');
    return !hud || !hud.classList.contains('visible');
  });
  await page.waitForTimeout(300);
  await page.waitForFunction(() => {
    // Wait for every generated thumbnail URL, not the full-size image
    // fallback that is shown first; the two resample differently and the
    // sidebar lists all neighboring files in the folder.
    if (!state.images.length || !state.images.every((im) => im && im.thumbUrl)) return false;
    const thumbs = [...document.querySelectorAll('#sidebar .thumb-item .thumb-static')];
    return thumbs.length >= 3 && thumbs.every((img) => img.complete && img.naturalWidth > 0 && img.style.opacity === '1');
  });
  await assertScene(page, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: 'theme is not the default' };
    const img = document.getElementById('main-img');
    const tabs = document.querySelectorAll('.image-tab-shell');
    const thumbs = document.querySelectorAll('#sidebar .thumb-item');
    const activeTab = document.querySelector('.image-tab-shell.active');
    const activeThumb = document.querySelector('#sidebar .thumb-item.active');
    const star = document.querySelector('.image-tab-shell .image-tab-media-icon[data-media-type="star"]');
    const list = document.getElementById('image-tab-list');
    if (!state.sidebarOpen || !document.body.classList.contains('sidebar-open')) return { ok: false, why: 'the thumbnail sidebar is closed' };
    if (!img || !img.complete || img.naturalWidth === 0) return { ok: false, why: 'the image did not load' };
    if (!activeTab) return { ok: false, why: 'no active image tab is visible' };
    if (!activeThumb) return { ok: false, why: 'no active thumbnail is marked' };
    if (tabs.length < 7) return { ok: false, why: `only ${tabs.length} image tab(s) are open` };
    if (!star || star.hidden) return { ok: false, why: 'the Favorites tab star is missing' };
    if (state.showingFavs) return { ok: false, why: 'the Favorites view is active instead of the folder view' };
    if (!list || list.scrollWidth <= list.clientWidth + 1) return { ok: false, why: 'the tab strip does not overflow' };
    if (!list.classList.contains('tab-fade-right')) return { ok: false, why: 'the clipped right edge is not faded' };
    if (thumbs.length < 3) return { ok: false, why: `only ${thumbs.length} thumbnail(s) are rendered` };
    return { ok: true };
  }, 'viewing workspace scene', { lang, theme: DEFAULT_THEME });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'viewing-workspace').file(lang));
  await restoreShowcaseTabs(page, originalTabs);
  await page.evaluate(() => {
    if (state.sidebarOpen) document.getElementById('sidebar-handle').click();
  });
  await page.waitForFunction(() => state.sidebarOpen === false && !document.body.classList.contains('sidebar-open'));
  await page.waitForTimeout(300);
  return shot;
}

async function captureHowDoYouUse(page, outDir, lang) {
  // Keep the workspace clear: no sidebar, first image active, no focus ring.
  await page.evaluate(() => {
    if (state.sidebarOpen) document.getElementById('sidebar-handle').click();
  });
  await page.waitForFunction(() => !state.sidebarOpen && !document.body.classList.contains('sidebar-open'));
  await page.locator('.image-tab-shell').first().click();
  await page.waitForFunction(() => {
    const im = state.images[state.current];
    return state.current >= 0 && !!im && im.loaded;
  });
  await waitIdle(page);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  // Earlier scenes (or crop cancel) can leave a custom zoom; the documented B
  // shortcut returns to Fit so the framing does not depend on scene order.
  await page.keyboard.press('b');
  await page.waitForFunction(() => state.viewMode === 'fit');
  await page.waitForFunction(() => {
    const hud = document.getElementById('mode-hud');
    return !hud || !hud.classList.contains('visible');
  });
  await page.waitForTimeout(300);
  const imgBox = await page.locator('#main-img').boundingBox();
  if (!imgBox) throw new Error('The main image has no bounds.');
  await page.mouse.click(
    Math.round(imgBox.x + Math.min(imgBox.width * 0.3, 420)),
    Math.round(imgBox.y + Math.min(imgBox.height * 0.35, 230)),
    { button: 'right' },
  );
  await page.waitForFunction(() => {
    const menu = document.getElementById('custom-ctx-menu');
    return !!menu && menu.classList.contains('open') && menu.style.display !== 'none';
  });
  const category = await page.evaluate(() => {
    const label = window.CVI18n.t('menu_set_wallpaper');
    const cat = [...document.querySelectorAll('#custom-ctx-menu .menu-cat[data-sub]')]
      .find((el) => el.querySelector(':scope > .menu-label')?.textContent === label);
    if (!cat) return null;
    const rect = cat.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  if (!category) throw new Error('The wallpaper category is missing from the context menu.');
  await page.mouse.move(category.x + category.width / 2, category.y + category.height / 2);
  await page.waitForFunction(() => {
    const cat = document.querySelector('#custom-ctx-menu .menu-cat.sub-open');
    const sub = document.querySelector('.menu-sub.submenu-portal.submenu-portal-open');
    return !!cat && !!sub && getComputedStyle(sub).opacity === '1';
  });
  await page.waitForTimeout(400);
  await assertScene(page, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: 'theme is not the default' };
    const t = window.CVI18n.pack();
    const menu = document.getElementById('custom-ctx-menu');
    const cat = menu?.querySelector('.menu-cat.sub-open');
    const sub = document.querySelector('.menu-sub.submenu-portal.submenu-portal-open');
    const saveAs = [...menu?.querySelectorAll('.menu-item') || []]
      .find((el) => el.querySelector('.menu-label')?.textContent === t.menu_save_as);
    const wallpaperLabel = cat?.querySelector(':scope > .menu-label')?.textContent;
    const styles = sub ? [...sub.querySelectorAll('.menu-item .menu-label')].map((el) => el.textContent) : [];
    const expectedStyles = [t.wallpaper_style_fill, t.wallpaper_style_fit, t.wallpaper_style_center, t.wallpaper_style_span];
    const im = document.getElementById('main-img');
    if (!menu?.classList.contains('open') || menu.style.display === 'none') return { ok: false, why: 'the image context menu is not open' };
    if (!saveAs) return { ok: false, why: 'the Save As item is missing' };
    if (!cat || wallpaperLabel !== t.menu_set_wallpaper) return { ok: false, why: 'the wallpaper category is not open' };
    if (cat.getAttribute('aria-expanded') !== 'true') return { ok: false, why: 'the wallpaper category is not expanded' };
    if (!cat.matches(':hover')) return { ok: false, why: 'the pointer is not over the wallpaper category' };
    if (!sub) return { ok: false, why: 'the wallpaper submenu is not visible' };
    if (styles.length !== expectedStyles.length || expectedStyles.some((label, i) => styles[i] !== label)) return { ok: false, why: `wallpaper styles are ${styles.join(', ')}` };
    if (!im || !im.complete || im.naturalWidth === 0) return { ok: false, why: 'the image did not load' };
    if (state.sidebarOpen) return { ok: false, why: 'the thumbnail sidebar is open' };
    if (state.viewMode !== 'fit') return { ok: false, why: `view mode is ${state.viewMode}` };
    const modeHud = document.getElementById('mode-hud');
    if (modeHud?.classList.contains('visible')) return { ok: false, why: 'the mode HUD is still visible' };
    return { ok: true };
  }, 'How Do You Use scene', { lang, theme: DEFAULT_THEME });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'how-do-you-use').file(lang), { skipSettle: true });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => {
    const menu = document.getElementById('custom-ctx-menu');
    return !menu || !menu.classList.contains('open') || menu.style.display === 'none';
  });
  await page.mouse.move(4, 4);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.waitForTimeout(200);
  return shot;
}

async function captureSlideshow(page, outDir, lang) {
  // Reset to the first image so the counter and composition are deterministic
  // regardless of which scenes ran before this one.
  await page.locator('.image-tab-shell').first().click();
  await page.waitForFunction(() => {
    const im = state.images[state.current];
    return state.current >= 0 && !!im && im.loaded;
  });
  await waitIdle(page);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  // The seeded settings disable fullscreen on start, so the presentation runs
  // in the normal window at the captured viewport.
  await page.keyboard.press('s');
  await page.waitForFunction(() => {
    const hud = document.getElementById('slideshow-hud');
    return state.slideshowActive && state.slideshowPlaying
      && document.body.classList.contains('slideshow-active')
      && !!hud && !hud.hidden;
  });
  // Pause so the capture is deterministic and the bar shows the Play action.
  await page.keyboard.press('Space');
  await page.waitForFunction(() => state.slideshowActive && !state.slideshowPlaying);
  await page.waitForFunction(() => !document.querySelector('.cyber-toast') && !document.body.classList.contains('toast-active'));
  // The bar starts faded and pointer-events: none; move over its area to
  // reveal it, then keep the pointer inside its padding so hover holds it open
  // instead of letting the 2 s idle timer fade it before the screenshot.
  const hud = page.locator('#slideshow-hud');
  let box = await hud.boundingBox();
  if (!box) throw new Error('The slideshow HUD has no bounds.');
  const padX = box.x + box.width / 2;
  const padY = box.y + box.height - 4;
  await page.mouse.move(padX, padY);
  await page.waitForFunction(() => {
    const el = document.getElementById('slideshow-hud');
    return !!el && !el.classList.contains('hud-hidden-fade') && getComputedStyle(el).opacity === '1';
  });
  await page.mouse.move(padX + 2, padY);
  await page.waitForTimeout(250);
  await assertScene(page, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: 'theme is not the default' };
    const bar = document.getElementById('slideshow-hud');
    const status = document.getElementById('ss-status');
    const interval = document.getElementById('ss-interval');
    const loop = document.getElementById('ss-loop');
    const play = document.getElementById('ss-play');
    const stop = document.getElementById('ss-stop');
    const kbd = document.getElementById('kbd-hint');
    if (!state.slideshowActive || state.slideshowPlaying) return { ok: false, why: 'slideshow is not active and paused' };
    if (!document.body.classList.contains('slideshow-active')) return { ok: false, why: 'slideshow-active is not set' };
    if (!bar || bar.hidden) return { ok: false, why: 'the presentation bar is hidden' };
    if (bar.classList.contains('hud-hidden-fade') || getComputedStyle(bar).opacity !== '1') return { ok: false, why: 'the presentation bar is faded' };
    if (bar.getAttribute('aria-hidden') !== 'false') return { ok: false, why: 'the presentation bar is aria-hidden' };
    if (!kbd || getComputedStyle(kbd).display !== 'none') return { ok: false, why: 'the main action bar is still visible' };
    const counter = `${state.current + 1} / ${state.images.length}`;
    if (!status || status.textContent.trim() !== counter) return { ok: false, why: `counter is ${status?.textContent}, expected ${counter}` };
    if (!interval || interval.value !== '3000') return { ok: false, why: `interval is ${interval?.value}` };
    if (!loop || loop.getAttribute('aria-pressed') !== 'true') return { ok: false, why: 'loop is not enabled' };
    if (!play || play.getAttribute('aria-label') !== window.CVI18n.t('ss_play_title')) return { ok: false, why: 'the play button label is not localized' };
    if (!stop || stop.offsetParent === null) return { ok: false, why: 'the stop button is not visible' };
    const im = document.getElementById('main-img');
    if (!im || !im.complete || im.naturalWidth === 0) return { ok: false, why: 'the image did not load' };
    return { ok: true };
  }, 'slideshow scene', { lang, theme: DEFAULT_THEME });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'slideshow').file(lang), { skipSettle: true });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => {
    const bar = document.getElementById('slideshow-hud');
    return !state.slideshowActive && !document.body.classList.contains('slideshow-active') && (!bar || bar.hidden);
  });
  await page.waitForFunction(() => !document.querySelector('.cyber-toast') && !document.body.classList.contains('toast-active'));
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.waitForTimeout(300);
  return shot;
}

async function writeMp3Sample(mediaDir, lang) {
  const sample = MP3_SAMPLES[lang];
  const filePath = path.join(mediaDir, sample.file);
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  fs.writeFileSync(filePath, Buffer.concat(Array(240).fill(frame)));
  const { writeMp3Tags } = require('../lib/mp3-tags.js');
  await writeMp3Tags(filePath, {
    id3v1: { remove: true },
    id3v2: {
      title: sample.title,
      artist: sample.artist,
      album: sample.album,
      genre: sample.genre,
      year: '2026',
      track: '1',
      albumArtist: 'CyberGems',
      comment: sample.comment,
      publisher: 'CyberGems',
      composer: 'CyberGems',
      userRating: '5',
      bpm: '120',
    },
  });
  return { path: filePath, name: sample.file, size: fs.statSync(filePath).size, ...sample };
}

async function captureShortcutsGuide(page, outDir, lang) {
  // Keep the viewer behind the guide deterministic: first image tab, fit mode,
  // sidebar closed and no long-lived toast or focus ring.
  await page.evaluate(() => {
    if (state.sidebarOpen) document.getElementById('sidebar-handle').click();
  });
  await page.waitForFunction(() => !state.sidebarOpen && !document.body.classList.contains('sidebar-open'));
  await page.locator('.image-tab-shell').first().click();
  await page.waitForFunction(() => {
    const im = state.images[state.current];
    return state.current >= 0 && !!im && im.loaded;
  });
  await waitIdle(page);
  await page.keyboard.press('b');
  await page.waitForFunction(() => state.viewMode === 'fit');
  await page.waitForFunction(() => {
    const hud = document.getElementById('mode-hud');
    return !hud || !hud.classList.contains('visible');
  });
  await page.waitForTimeout(250);

  await page.locator('#btn-shortcuts').click();
  await page.waitForFunction(() => {
    const popover = document.getElementById('shortcuts-popover');
    const button = document.getElementById('btn-shortcuts');
    return !!popover && !popover.hidden && button?.getAttribute('aria-expanded') === 'true';
  });
  const input = page.locator('#shortcuts-search-input');
  await input.waitFor({ state: 'visible' });
  await input.fill(SHORTCUTS_QUERY);
  await page.waitForFunction((query) => {
    const search = document.getElementById('shortcuts-search-input');
    const clear = document.getElementById('shortcuts-search-clear');
    const empty = document.getElementById('shortcuts-search-empty');
    const grid = document.getElementById('shortcuts-grid-image');
    if (!search || search.value !== query || !clear || clear.hidden || !empty?.hidden || !grid || grid.hidden) return false;
    const rows = [...grid.querySelectorAll('.shortcuts-list > div')];
    const visible = rows.filter((row) => !row.hidden).length;
    const hidden = rows.filter((row) => row.hidden).length;
    return visible >= 5 && hidden >= 5;
  }, SHORTCUTS_QUERY);
  await assertScene(page, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: `theme is ${document.documentElement.getAttribute('data-theme')}` };
    const popover = document.getElementById('shortcuts-popover');
    const button = document.getElementById('btn-shortcuts');
    const title = document.getElementById('shortcuts-popover-title');
    const search = document.getElementById('shortcuts-search-input');
    const clear = document.getElementById('shortcuts-search-clear');
    const empty = document.getElementById('shortcuts-search-empty');
    const grid = document.getElementById('shortcuts-grid-image');
    const videoGrid = document.getElementById('shortcuts-grid-video');
    const rows = grid ? [...grid.querySelectorAll('.shortcuts-list > div')] : [];
    const visible = rows.filter((row) => !row.hidden);
    const hidden = rows.filter((row) => row.hidden);
    if (!popover || popover.hidden) return { ok: false, why: 'the shortcut guide is not open' };
    if (button?.getAttribute('aria-expanded') !== 'true') return { ok: false, why: 'the title-bar shortcut button is not expanded' };
    if (!title || title.textContent.trim() !== window.CVI18n.t('shortcuts_title')) return { ok: false, why: `the guide title is ${title?.textContent}` };
    if (!search || search.value !== expected.query) return { ok: false, why: `the search query is ${search?.value}` };
    if (search.placeholder !== window.CVI18n.t('shortcuts_search_placeholder')) return { ok: false, why: 'the search placeholder is not localized' };
    if (search.getAttribute('aria-label') !== search.placeholder) return { ok: false, why: 'the search accessible name does not match the placeholder' };
    if (!clear || clear.hidden) return { ok: false, why: 'the clear search button is hidden' };
    if (!empty || !empty.hidden) return { ok: false, why: 'the no-results message is visible' };
    if (!grid || grid.hidden || videoGrid?.hidden !== true) return { ok: false, why: 'the image shortcut grid is not the visible grid' };
    if (visible.length < 5 || hidden.length < 5) return { ok: false, why: `filtering left ${visible.length} visible and ${hidden.length} hidden rows` };
    const normalizedQuery = window.CVShortcutsSearch.normalize(expected.query);
    if (!visible.every((row) => window.CVShortcutsSearch.normalize(row.textContent || '').includes(normalizedQuery) || row.querySelector('dt kbd')?.textContent?.toLowerCase().includes(normalizedQuery))) {
      return { ok: false, why: 'a visible row does not match the search query' };
    }
    return { ok: true };
  }, 'shortcut guide scene', { lang, query: SHORTCUTS_QUERY, theme: DEFAULT_THEME });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'shortcuts-guide').file(lang));
  await page.locator('#btn-shortcuts').click();
  await page.waitForFunction(() => document.getElementById('shortcuts-popover')?.hidden === true);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.mouse.move(4, 4);
  await page.waitForTimeout(200);
  return shot;
}

async function captureMp3TagEditor(page, outDir, lang, context) {
  if (!context?.mediaDir) throw new Error('The MP3 tag editor capture needs a media folder.');
  const mp3 = await writeMp3Sample(context.mediaDir, lang);
  await page.evaluate(async (item) => { await window.CVWorkspace.openFiles([item]); }, mp3);
  await waitIdle(page);
  await page.waitForFunction(() => {
    const im = state.images[state.current];
    return !!(im && im.loaded && !document.getElementById('audio-stage')?.hidden);
  });
  await page.waitForTimeout(300);
  // The image toolbar is hidden in the audio view; P is the documented
  // Properties shortcut there.
  await page.keyboard.press('p');
  await page.waitForFunction(() => {
    const modal = document.getElementById('modal-properties');
    return !!modal && modal.classList.contains('active') && modal.dataset.mp3Editor === 'true' && !document.getElementById('props-mp3-tabs')?.hidden;
  });
  await page.locator('#props-tab-id3v2').click();
  await page.waitForFunction(() => document.getElementById('props-tab-id3v2')?.getAttribute('aria-selected') === 'true');
  await assertScene(page, (expected) => {
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (document.documentElement.getAttribute('data-theme') !== expected.theme) return { ok: false, why: 'theme is not the default' };
    const modal = document.getElementById('modal-properties');
    if (!modal?.classList.contains('active') || modal.dataset.mp3Editor !== 'true') return { ok: false, why: 'the MP3 tag editor is not open' };
    if (document.getElementById('props-tab-id3v2')?.getAttribute('aria-selected') !== 'true') return { ok: false, why: 'the ID3v2 tab is not selected' };
    const panel = document.getElementById('props-panel-tags');
    if (!panel || panel.offsetParent === null) return { ok: false, why: 'the ID3v2 panel is not visible' };
    if (document.getElementById('tag-title')?.value !== expected.title) return { ok: false, why: `title is ${document.getElementById('tag-title')?.value}` };
    if (document.getElementById('tag-artist')?.value !== expected.artist) return { ok: false, why: `artist is ${document.getElementById('tag-artist')?.value}` };
    return { ok: true };
  }, 'MP3 tag editor scene', { lang, theme: DEFAULT_THEME, title: mp3.title, artist: mp3.artist });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'mp3-tag-editor').file(lang));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-properties')?.classList.contains('active'));
  await page.waitForTimeout(200);
  await page.keyboard.press('Control+w');
  await page.waitForFunction(() => document.querySelectorAll('.image-tab-shell').length === 3);
  await waitIdle(page);
  await page.waitForTimeout(300);
  return shot;
}

async function closeSettingsModal(page) {
  await page.locator('#modal-config .modal-close-btn').click();
  await page.waitForFunction(() => !document.getElementById('modal-config')?.classList.contains('active'));
  await page.waitForTimeout(200);
}

async function captureSettingsSearch(page, outDir, lang) {
  const query = SEARCH_QUERIES[lang];
  if (!query) throw new Error(`No settings search query is configured for ${lang}.`);
  await page.locator('#btn-config').click();
  await page.waitForFunction(() => document.getElementById('modal-config')?.classList.contains('active'));
  const search = page.locator('#cfg-search');
  await search.waitFor({ state: 'visible' });
  await search.fill(query);
  await page.waitForFunction((expected) => {
    const modal = document.getElementById('modal-config');
    const input = document.getElementById('cfg-search');
    const status = document.getElementById('cfg-search-status');
    const groups = modal ? modal.querySelectorAll('.config-tab-panel:not([hidden]) .config-search-tab-heading:not([hidden])') : [];
    return !!input && input.value === expected
      && !!status && !status.hidden && status.textContent.trim().length > 0
      && groups.length >= 2;
  }, query);
  await assertScene(page, (expected) => {
    const modal = document.getElementById('modal-config');
    if (!modal) return { ok: false, why: 'the settings modal is missing' };
    const root = document.documentElement;
    const input = document.getElementById('cfg-search');
    const status = document.getElementById('cfg-search-status');
    const clear = document.getElementById('cfg-search-clear');
    const empty = document.getElementById('cfg-search-empty');
    const panels = [...modal.querySelectorAll('.config-tab-panel:not([hidden])')];
    const headings = [...modal.querySelectorAll('.config-tab-panel:not([hidden]) .config-search-tab-heading:not([hidden])')];
    const visibleRows = [...modal.querySelectorAll('.config-tab-panel:not([hidden]) .config-row')].filter((row) => !row.classList.contains('config-search-hidden'));
    const countMatch = /\d+/.exec(status?.textContent || '');
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (root.getAttribute('data-theme') !== expected.theme) return { ok: false, why: `theme is ${root.getAttribute('data-theme')}` };
    if (!modal.classList.contains('active')) return { ok: false, why: 'Settings is not open' };
    if (!modal.classList.contains('config-searching')) return { ok: false, why: 'search mode is not active' };
    if (input?.value !== expected.query) return { ok: false, why: `query is ${input?.value}` };
    if (!clear || clear.hidden) return { ok: false, why: 'the clear button is hidden' };
    if (!status || status.hidden || !status.textContent.trim()) return { ok: false, why: 'the result count is hidden' };
    if (!countMatch || Number(countMatch[0]) < 2) return { ok: false, why: `unexpected result count: ${status.textContent}` };
    if (!empty?.hidden) return { ok: false, why: 'the no-results message is visible' };
    if (panels.length < 2) return { ok: false, why: `only ${panels.length} tab group(s) are visible` };
    if (headings.length !== panels.length) return { ok: false, why: 'a visible tab group is missing its heading' };
    if (visibleRows.length === 0) return { ok: false, why: 'no matching setting row is visible' };
    if (input.placeholder !== window.CVI18n.t('cfg_search_placeholder')) return { ok: false, why: 'the search placeholder is not localized' };
    if (input.getAttribute('aria-label') !== input.placeholder) return { ok: false, why: 'the accessible name does not match the placeholder' };
    return { ok: true };
  }, 'settings search results', { lang, query, theme: DEFAULT_THEME });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'settings-search').file(lang));
  await closeSettingsModal(page);
  return shot;
}

async function captureAppearanceGraySilver(page, outDir, lang) {
  await page.locator('#btn-config').click();
  await page.waitForFunction(() => document.getElementById('modal-config')?.classList.contains('active'));
  await page.locator('#modal-config [data-config-tab="appearance"]').click();
  await page.waitForFunction(() => {
    const panel = document.getElementById('config-tab-appearance');
    return !!panel && panel.offsetParent !== null;
  });
  await page.locator('#cfg-theme-group .theme-card[data-theme-opt="gray"]').click();
  await page.locator('#cfg-accent-row .color-opt[data-color="#c9c9c9"]').click();
  await assertScene(page, (expected) => {
    const root = document.documentElement;
    const modal = document.getElementById('modal-config');
    const tab = document.querySelector('#modal-config [data-config-tab="appearance"]');
    const panel = document.getElementById('config-tab-appearance');
    const gray = document.querySelector('#cfg-theme-group .theme-card[data-theme-opt="gray"]');
    const silver = document.querySelector('#cfg-accent-row .color-opt[data-color="#c9c9c9"]');
    const search = document.getElementById('cfg-search');
    const clear = document.getElementById('cfg-search-clear');
    const status = document.getElementById('cfg-search-status');
    const accent = getComputedStyle(root).getPropertyValue('--cyber-accent').trim().toLowerCase();
    const settings = state?.settings?.app || {};
    const lightBase = (window.CVThemeBoot?.lightAccentBase?.(expected.accent) || expected.accent).toLowerCase();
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
    if (silver?.getAttribute('aria-checked') !== 'true') return { ok: false, why: 'Silver accent is not checked' };
    if (!silver?.classList.contains('active')) return { ok: false, why: 'Silver accent is not active' };
    const card = document.getElementById('cfg-appearance-card');
    if (!card) return { ok: false, why: 'the combined appearance card is missing' };
    if (card.querySelector('.theme-card-desc')) return { ok: false, why: 'a theme card carries description text' };
    if (card.querySelector('#cfg-theme-row .config-label')?.textContent.trim() !== window.CVI18n.t('cfg_theme_section')) return { ok: false, why: 'the theme title is not localized' };
    if (card.querySelector('#cfg-theme-row .config-desc')?.textContent.trim() !== window.CVI18n.t('cfg_theme_section_desc')) return { ok: false, why: 'the theme helper is not localized' };
    if (card.querySelector('#cfg-accent-row .config-label')?.textContent.trim() !== window.CVI18n.t('accent_color')) return { ok: false, why: 'the tint title is not localized' };
    if (card.querySelector('#cfg-accent-row .config-desc')?.textContent.trim() !== window.CVI18n.t('accent_desc')) return { ok: false, why: 'the tint helper is not localized' };
    for (const themeCard of card.querySelectorAll('#cfg-theme-group .theme-card')) {
      const previewAccent = (themeCard.querySelector('.theme-preview')?.style.getPropertyValue('--preview-accent') || '').trim().toLowerCase();
      const want = themeCard.dataset.themeOpt === 'light' ? lightBase : expected.accent.toLowerCase();
      if (previewAccent !== want) return { ok: false, why: `the ${themeCard.dataset.themeOpt} preview accent is ${previewAccent}` };
    }
    const swatches = [...card.querySelectorAll('#cfg-accent-grid .color-opt')];
    // Compare centres so the hovered swatch's 1.1x scale does not read as a second row.
    const swatchRows = new Set(swatches.map((el) => {
      const rect = el.getBoundingClientRect();
      return Math.round(rect.top + rect.height / 2);
    }));
    if (swatches.length !== 10 || swatchRows.size !== 1) return { ok: false, why: `the accent row is not a single row of ten (${swatches.length} swatches, ${swatchRows.size} rows)` };
    const cardRect = card.getBoundingClientRect();
    if (swatches.some((el) => {
      const rect = el.getBoundingClientRect();
      return rect.left < cardRect.left || rect.right > cardRect.right;
    })) return { ok: false, why: 'an accent swatch overflows the appearance card' };
    if (!search || search.offsetParent === null) return { ok: false, why: 'the search field is not visible' };
    if (search.value !== '') return { ok: false, why: 'the search field is not empty' };
    if (search.placeholder !== window.CVI18n.t('cfg_search_placeholder')) return { ok: false, why: 'the search placeholder is not localized' };
    if (search.getAttribute('aria-label') !== search.placeholder) return { ok: false, why: 'the accessible name does not match the placeholder' };
    if (!clear?.hidden || !status?.hidden) return { ok: false, why: 'search controls are visible with an empty query' };
    return { ok: true };
  }, 'Gray theme with the Silver accent', { lang, accent: SILVER_ACCENT });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'appearance-gray-silver').file(lang));
  await closeSettingsModal(page);
  return shot;
}

async function captureSettingsLight(page, outDir, lang) {
  await page.locator('#btn-config').click();
  await page.waitForFunction(() => document.getElementById('modal-config')?.classList.contains('active'));
  await page.locator('#modal-config [data-config-tab="appearance"]').click();
  await page.waitForFunction(() => {
    const panel = document.getElementById('config-tab-appearance');
    return !!panel && panel.offsetParent !== null;
  });
  await page.locator('#cfg-theme-group .theme-card[data-theme-opt="light"]').click();
  await page.locator('#cfg-accent-row .color-opt[data-color="#00d4ff"]').click();
  await assertScene(page, (expected) => {
    const root = document.documentElement;
    const modal = document.getElementById('modal-config');
    const tab = document.querySelector('#modal-config [data-config-tab="appearance"]');
    const panel = document.getElementById('config-tab-appearance');
    const light = document.querySelector('#cfg-theme-group .theme-card[data-theme-opt="light"]');
    const cyan = document.querySelector('#cfg-accent-row .color-opt[data-color="#00d4ff"]');
    const search = document.getElementById('cfg-search');
    const clear = document.getElementById('cfg-search-clear');
    const status = document.getElementById('cfg-search-status');
    const accent = getComputedStyle(root).getPropertyValue('--cyber-accent').trim().toLowerCase();
    const ink = getComputedStyle(root).getPropertyValue('--cyber-accent-ink').trim().toLowerCase();
    const settings = state?.settings?.app || {};
    const lightBase = (window.CVThemeBoot?.lightAccentBase?.(expected.accent) || expected.accent).toLowerCase();
    const lightInk = (window.CVThemeBoot?.lightAccentInk?.(expected.accent) || expected.accent).toLowerCase();
    if (window.CVI18n?.language?.() !== expected.lang) return { ok: false, why: `language is ${window.CVI18n?.language?.()}` };
    if (root.getAttribute('data-theme') !== expected.theme) return { ok: false, why: `theme is ${root.getAttribute('data-theme')}` };
    if (settings.appearanceTheme !== expected.theme) return { ok: false, why: `saved theme is ${settings.appearanceTheme}` };
    if ((settings.accentColor || '').toLowerCase() !== expected.accent) return { ok: false, why: `saved accent is ${settings.accentColor}` };
    if (accent !== lightBase) return { ok: false, why: `computed accent is ${accent}, expected ${lightBase}` };
    if (ink !== lightInk) return { ok: false, why: `computed accent ink is ${ink}, expected ${lightInk}` };
    if (!modal?.classList.contains('active')) return { ok: false, why: 'Settings is not open' };
    if (tab?.getAttribute('aria-selected') !== 'true') return { ok: false, why: 'Appearance tab is not selected' };
    if (!panel || panel.offsetParent === null) return { ok: false, why: 'Appearance panel is not visible' };
    if (light?.getAttribute('aria-checked') !== 'true') return { ok: false, why: 'Light theme card is not checked' };
    if (cyan?.getAttribute('aria-checked') !== 'true') return { ok: false, why: 'Cyan accent is not checked' };
    if (!cyan?.classList.contains('active')) return { ok: false, why: 'Cyan accent is not active' };
    const card = document.getElementById('cfg-appearance-card');
    if (!card) return { ok: false, why: 'the combined appearance card is missing' };
    if (card.querySelector('.theme-card-desc')) return { ok: false, why: 'a theme card carries description text' };
    if (card.querySelector('#cfg-theme-row .config-label')?.textContent.trim() !== window.CVI18n.t('cfg_theme_section')) return { ok: false, why: 'the theme title is not localized' };
    if (card.querySelector('#cfg-theme-row .config-desc')?.textContent.trim() !== window.CVI18n.t('cfg_theme_section_desc')) return { ok: false, why: 'the theme helper is not localized' };
    if (card.querySelector('#cfg-accent-row .config-label')?.textContent.trim() !== window.CVI18n.t('accent_color')) return { ok: false, why: 'the tint title is not localized' };
    if (card.querySelector('#cfg-accent-row .config-desc')?.textContent.trim() !== window.CVI18n.t('accent_desc')) return { ok: false, why: 'the tint helper is not localized' };
    for (const themeCard of card.querySelectorAll('#cfg-theme-group .theme-card')) {
      const previewAccent = (themeCard.querySelector('.theme-preview')?.style.getPropertyValue('--preview-accent') || '').trim().toLowerCase();
      const want = themeCard.dataset.themeOpt === 'light' ? lightBase : expected.accent.toLowerCase();
      if (previewAccent !== want) return { ok: false, why: `the ${themeCard.dataset.themeOpt} preview accent is ${previewAccent}` };
    }
    const swatches = [...card.querySelectorAll('#cfg-accent-grid .color-opt')];
    // Compare centres so the hovered swatch's 1.1x scale does not read as a second row.
    const swatchRows = new Set(swatches.map((el) => {
      const rect = el.getBoundingClientRect();
      return Math.round(rect.top + rect.height / 2);
    }));
    if (swatches.length !== 10 || swatchRows.size !== 1) return { ok: false, why: `the accent row is not a single row of ten (${swatches.length} swatches, ${swatchRows.size} rows)` };
    const cardRect = card.getBoundingClientRect();
    if (swatches.some((el) => {
      const rect = el.getBoundingClientRect();
      return rect.left < cardRect.left || rect.right > cardRect.right;
    })) return { ok: false, why: 'an accent swatch overflows the appearance card' };
    if (!search || search.offsetParent === null) return { ok: false, why: 'the search field is not visible' };
    if (search.value !== '') return { ok: false, why: 'the search field is not empty' };
    if (search.placeholder !== window.CVI18n.t('cfg_search_placeholder')) return { ok: false, why: 'the search placeholder is not localized' };
    if (search.getAttribute('aria-label') !== search.placeholder) return { ok: false, why: 'the accessible name does not match the placeholder' };
    if (!clear?.hidden || !status?.hidden) return { ok: false, why: 'search controls are visible with an empty query' };
    return { ok: true };
  }, 'Light theme with the Cyan accent', { lang, theme: LIGHT_THEME, accent: DEFAULT_ACCENT });
  const shot = await capture(page, outDir, SCENES.find((s) => s.id === 'settings-light').file(lang));
  await closeSettingsModal(page);
  return shot;
}

const RUNNERS = {
  'editing-adjust': captureEditingAdjust,
  'editing-rotate': captureEditingRotate,
  'editing-crop': captureEditingCrop,
  'viewing-home': captureViewingHome,
  'viewing-workspace': captureViewingWorkspace,
  'how-do-you-use': captureHowDoYouUse,
  'slideshow': captureSlideshow,
  'settings-search': captureSettingsSearch,
  'shortcuts-guide': captureShortcutsGuide,
  'mp3-tag-editor': captureMp3TagEditor,
  'appearance-gray-silver': captureAppearanceGraySilver,
  'settings-light': captureSettingsLight,
};

async function captureLanguage(outDir, lang, selectedScenes) {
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
          appearanceTheme: DEFAULT_THEME,
          accentColor: DEFAULT_ACCENT,
          onboardingDone: true,
          closeChoiceMade: true,
          closeToTray: false,
          checkUpdatesOnStartup: false,
          toggleHotkey: 'disabled',
          contextMenuEnabled: false,
          slideshowEnterFullscreen: false,
          slideshowIntervalMs: 3000,
          slideshowLoop: true,
          autoBackup: { enabled: false },
        },
      }),
    );

    const env = { ...process.env, CV_E2E_USER_DATA: dataDir };
    delete env.ELECTRON_RUN_AS_NODE;
    // Render at 1x device pixels so local and CI captures share the same CSS
    // layout and font rasterization, independent of the host display scaling.
    app = await electron.launch({
      args: [path.resolve(import.meta.dirname, '..'), '--force-device-scale-factor=1'],
      env,
    });
    const page = await waitForMainPage(app);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => !!(window.CVWorkspace && window.CVWorkspace.ready));
    await fitViewport(app, page);

    const images = await writeSampleImages(page, mediaDir, lang);
    await page.evaluate(async (items) => { await window.CVWorkspace.openFiles(items); }, images.slice(0, 3));
    await waitIdle(page);
    await page.waitForTimeout(500);

    // The MP3 sample is created only when its scene runs so earlier scenes do
    // not see an extra file in the folder.
    const context = { mediaDir, images };
    const items = [];
    for (const scene of selectedScenes) {
      const shot = await RUNNERS[scene.id](page, outDir, lang, context);
      items.push({ scene: scene.id, lang, theme: scene.theme, accent: scene.accent, ...shot });
    }
    return items;
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(process.cwd(), opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const selectedScenes = opts.scenes
    ? SCENES.filter((scene) => opts.scenes.includes(scene.id))
    : SCENES;
  const items = [];
  for (const lang of opts.langs) {
    console.log(`Capturing ${lang} wiki scenes...`);
    items.push(...await captureLanguage(outDir, lang, selectedScenes));
  }
  const sharp = (await import('sharp')).default;
  for (const scene of selectedScenes) {
    const sceneItems = items.filter((item) => item.scene === scene.id);
    const dimensions = [];
    for (const item of sceneItems) {
      const meta = await sharp(path.join(outDir, item.file)).metadata();
      item.width = meta.width;
      item.height = meta.height;
      dimensions.push(`${meta.width}x${meta.height}`);
    }
    if (new Set(dimensions).size !== 1) {
      throw new Error(`Scene ${scene.id} does not share one size across languages: ${dimensions.join(', ')}`);
    }
  }
  const manifest = {
    generatedAt: new Date().toISOString(),
    scenes: selectedScenes.map(({ id, theme, accent }) => ({ id, theme, accent })),
    items,
  };
  fs.writeFileSync(path.join(outDir, 'wiki-shots-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Captured ${items.length} wiki shot(s) -> ${outDir}`);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
