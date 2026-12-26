'use strict';

const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Keyboard Everywhere pilot for CyberViewer (runtime layer; see
// SUITE-KEYBOARD.md). Drives the real Electron app on a throwaway profile
// through the same launch/seeding contract as desktop.spec.js (helpers
// copied verbatim below because that spec owns its test() calls), but
// asserts the keyboard contract by final state: workspace navigation by
// arrows/Space, rotate transforms, favorite persistence to
// settings.json, layered Escape closes, the Settings modal focus trap
// with opener restore and its content-key guard, and Ctrl+Tab tab
// cycling. Mouse remains only as setup (opening fixtures through
// CVWorkspace.openFiles and focusing the menu button), mirroring the
// desktop lifecycle spec. Video playback keys (Space/arrows/M/rate) are
// NOT TESTED here: the shared PNG fixtures cannot play. The static layer
// is test/keyboard-inventory.test.js.

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PROFILE_PREFIX = 'cyberviewer-keyboard-e2e-';

const FIXTURES = {
  green: 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAwElEQVR4nO3ZwQnDQADEQBd2lajEVJl/IP6EsH4MXAVCK5/t67xyzncIFzrnVhGAAqhfVsKgAIpB/e9RY2IBFIMysVYXWg0KoBiUiaVBPfO7gkgHUAzKxNKg5j0W6QCKQZlY8+64KAZQDMrEmgfIy2oAxaBMLA1qHmORDqAYlIk1j46LYgDFoEyshxx/VgMoBmViaVDzHot0AMWgTKx5d1wUAygGZWLNA+RlNYBiUCaWBjWPsUgHUAzKxJpH5+O8AfwEAcO6sGmVAAAAAElFTkSuQmCC',
  red: 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAwElEQVR4nO3ZwQnDQADEQBemIlL7VZR/IP6EsH4MXAVCK5/t67xyzncIFzrnVhGAAqhfVsKgAIpB/e9RY2IBFIMysVYXWg0KoBiUiaVBPfO7gkgHUAzKxNKg5j0W6QCKQZlY8+64KAZQDMrEmgfIy2oAxaBMLA1qHmORDqAYlIk1j46LYgDFoEyshxx/VgMoBmViaVDzHot0AMWgTKx5d1wUAygGZWLNA+RlNYBiUCaWBjWPsUgHUAzKxJpH5+O8AdFj0eFcMD5CAAAAAElFTkSuQmCC',
  blue: 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAwElEQVR4nO3ZwQnDQADEQJdzNaVilZV/IP6EsH4MXAVCK5/t67xyzncIFzrnVhGAAqhfVsKgAIpB/e9RY2IBFIMysVYXWg0KoBiUiaVBPfO7gkgHUAzKxNKg5j0W6QCKQZlY8+64KAZQDMrEmgfIy2oAxaBMLA1qHmORDqAYlIk1j46LYgDFoEyshxx/VgMoBmViaVDzHot0AMWgTKx5d1wUAygGZWLNA+RlNYBiUCaWBjWPsUgHUAzKxJpH5+O8Acdw8cMIxusjAAAAAElFTkSuQmCC'
};

const SEEDED_SETTINGS = {
  window: { width: 1180, height: 760, maximized: false },
  app: {
    language: 'en',
    onboardingDone: true,
    restoreSession: true,
    closeChoiceMade: true,
    closeToTray: false,
    checkUpdatesOnStartup: false,
    toggleHotkey: 'disabled',
    contextMenuEnabled: false,
    sidebarOpen: true,
    autoBackup: { enabled: false }
  }
};

function createWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
  const profile = path.join(root, 'profile');
  const media = path.join(root, 'media');
  const counters = path.join(root, 'ipc-counters.json');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(media, { recursive: true });
  return { root, profile, media, counters };
}

function writeFixtures(workspace) {
  const files = {};
  for (const [name, base64] of Object.entries(FIXTURES)) {
    const file = path.join(workspace.media, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
    files[name] = file;
  }
  return files;
}

// Seed the profile the way the app stores its own data: settings.json is the
// file main.js reads at startup. Nothing here invents a schema the app does not
// already write.
function seedProfile(workspace, settings = SEEDED_SETTINGS) {
  fs.writeFileSync(path.join(workspace.profile, 'settings.json'), JSON.stringify(settings, null, 2));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readCounters(file) {
  if (!fs.existsSync(file)) return {};
  try {
    return readJson(file).counts || {};
  } catch (_) {
    return {};
  }
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function waitForMainPage(app) {
  for (let attempt = 0; attempt < 200; attempt++) {
    for (const win of app.windows()) {
      if (win.url().includes('CyberViewer.html')) return win;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return app.firstWindow();
}

/**
 * Launch the real app against the throwaway profile.
 *
 * `counters: true` turns on the opt-in IPC counter file (CV_TEST_IPC_COUNTERS).
 * That hook is inert unless the variable is present, so shipping code never
 * writes it. The killed PID is read from the main process itself.
 */
async function launchApp(workspace, { counters = false, settings, args = [] } = {}) {
  if (settings) seedProfile(workspace, settings);
  const env = { ...process.env, CV_E2E_USER_DATA: workspace.profile };
  delete env.ELECTRON_RUN_AS_NODE;
  if (counters) env.CV_TEST_IPC_COUNTERS = workspace.counters;
  else delete env.CV_TEST_IPC_COUNTERS;

  const app = await electron.launch({ args: [REPO_ROOT, ...args], env });
  // Collect errors from the moment a window exists, not after the app has
  // finished booting, so a crash during startup is not silently lost.
  const pageErrors = [];
  app.on('window', window => window.on('pageerror', error => pageErrors.push(error.message)));
  const page = await waitForMainPage(app);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => !!(window.CVWorkspace && window.CVWorkspace.ready));
  const pid = await app.evaluate(() => process.pid);
  return { app, page, pageErrors, pid };
}

async function waitForExit(pid, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (processAlive(pid)) {
    if (Date.now() > deadline) return false;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return true;
}

// Close through the real title-bar button. The renderer runs a close chain
// (session flush, discard prompt) before acknowledging, so this waits for the
// process to actually die instead of assuming the click is enough.
//
// A profile that never recorded a closing preference gets the first-close
// dialog instead of a close; `quitOnFirstClose` answers it the way a user does.
async function closeThroughTitleBar(ctx, { quitOnFirstClose = false } = {}) {
  const closed = ctx.app.waitForEvent('close', { timeout: 30_000 }).catch(() => null);
  await ctx.page.locator('#win-close').click();
  if (quitOnFirstClose) {
    const firstClose = ctx.page.locator('#modal-first-close');
    await expect(firstClose).toHaveClass(/\bactive\b/);
    // Answering "quit" starts the shutdown, so the page may disappear before
    // the dialog can be asserted gone; the close event below is the real check.
    await ctx.page.locator('#btn-first-close-quit').click();
  }
  await closed;
  return waitForExit(ctx.pid);
}

test.describe('keyboard contract', () => {
  test('folder navigation, zoom and favorite work from the keyboard alone', async () => {
    const workspace = createWorkspace();
    const fixtures = writeFixtures(workspace);
    let ctx = null;
    try {
      ctx = await launchApp(workspace, { counters: true, settings: SEEDED_SETTINGS });
      const { page } = ctx;

      // One tab holding the folder's three images: opening a single file
      // scans its folder and merges the neighbors into the tab, so
      // arrows/Space navigate state.images inside the tab.
      await page.evaluate(async file => { await window.CVWorkspace.openPath(file); }, fixtures.green);
      await expect(page.locator('#main-img')).toHaveClass(/\bloaded\b/);
      await expect.poll(() => page.evaluate(() => document.querySelectorAll('#sidebar-inner > *').length)).toBeGreaterThanOrEqual(3);
      // The workspace guard swallows content keys while busy (preloading
      // after open), so wait it out before pressing anything.
      const waitNotBusy = () => expect.poll(() => page.evaluate(() => window.CVWorkspace.busy)).toBe(false);
      // Slide transitions block further navigation until they settle
      // (animationend or the 400ms fallback in displayImage).
      const waitSettled = async () => {
        await waitNotBusy();
        await expect.poll(() => page.evaluate(() => {
          const img = document.querySelector('#main-img');
          return Boolean(img?.classList.contains('loaded') && !/slide-(in|out)/.test(img.className));
        })).toBe(true);
      };
      await waitNotBusy();
      const currentName = () => page.evaluate(() => {
        const src = document.querySelector('#main-img')?.getAttribute('src') ?? '';
        const decoded = decodeURIComponent(src);
        const cut = Math.max(decoded.lastIndexOf('/'), decoded.lastIndexOf('\\'));
        return decoded.slice(cut + 1).replace(/\.png$/, '');
      });
      const initialName = await currentName();
      expect(['green', 'red', 'blue']).toContain(initialName);

      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('ArrowRight');
      await expect.poll(currentName).not.toBe(initialName);
      const afterRight = await currentName();
      await waitSettled();
      await page.keyboard.press('ArrowLeft');
      await expect.poll(currentName).toBe(initialName);
      await waitSettled();
      await page.keyboard.press('Space');
      await expect.poll(currentName).toBe(afterRight);
      await waitSettled();
      await page.keyboard.press('ArrowLeft');
      await expect.poll(currentName).toBe(initialName);
      console.log('[keyboard-e2e] arrow and Space navigation moved between folder images');

      const canvasTransform = () => page.evaluate(() => document.querySelector('#canvas-layer')?.style.transform ?? '');
      const zoomBefore = await canvasTransform();
      await page.keyboard.press('+');
      await expect.poll(canvasTransform).not.toBe(zoomBefore);
      console.log('[keyboard-e2e] zoom-in transform changed from + after committing rotation');

      // Favorite (F) persists the current file to settings.json favorites.
      const activePath = await page.evaluate(() => window.CVWorkspace.model.active?.image?.file?.path);
      await page.keyboard.press('f');
      await expect.poll(() => page.evaluate(() => document.getElementById('btn-fav')?.getAttribute('aria-pressed'))).toBe('true');
      const settingsFile = path.join(workspace.profile, 'settings.json');
      await expect.poll(() => {
        try {
          const favorites = readJson(settingsFile).app?.favorites ?? [];
          return favorites.some(entry => path.resolve(entry?.path ?? entry) === path.resolve(activePath));
        } catch (_) {
          return false;
        }
      }).toBe(true);
      console.log('[keyboard-e2e] favorite toggle reached settings.json');

      // Favorite (F) has its own test below with a fresh launch: after a
      // navigation+rotation sequence the renderer can become unresponsive
      // on the favorite save path (finding CV-KB-002 in SUITE-KEYBOARD.md),
      // which would mask every later assertion in this test.

      const pageErrors = ctx.pageErrors;
      // Nothing here hides the title bar (a bare Enter would toggle fullscreen,
      // which is why it is not pressed), so close through the real button.
      expect(await closeThroughTitleBar(ctx)).toBe(true);
      ctx = null;
      expect(pageErrors).toEqual([]);
    } finally {
      if (ctx) {
        await ctx.app.close().catch(() => {});
        await waitForExit(ctx.pid).catch(() => false);
      }
      fs.rmSync(workspace.root, { recursive: true, force: true });
    }
  });

  test('rotate from the keyboard writes the img transform', async () => {
    const workspace = createWorkspace();
    const fixtures = writeFixtures(workspace);
    let ctx = null;
    try {
      ctx = await launchApp(workspace, { counters: true, settings: SEEDED_SETTINGS });
      const { page } = ctx;
      await page.evaluate(async file => { await window.CVWorkspace.openPath(file); }, fixtures.green);
      await expect(page.locator('#main-img')).toHaveClass(/\bloaded\b/);
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.busy)).toBe(false);
      const mainImgTransform = () => page.evaluate(() => document.querySelector('#main-img')?.style.transform ?? '');
      await page.keyboard.press('e');
      await expect.poll(mainImgTransform).toContain('rotate(90deg)');
      await page.keyboard.press('q');
      await expect.poll(mainImgTransform).not.toContain('rotate(90deg)');
      console.log('[keyboard-e2e] rotate transforms changed from E/Q');
      const pageErrors = ctx.pageErrors;
      // Q leaves the rotation preview pending, so clicking the title-bar close
      // opens the app's "Unsaved images or changes" confirmation and the window
      // stays open. This test only asserts the transforms, so exit through the
      // main process; the discard flow belongs to the confirmation's own tests.
      await ctx.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      expect(await waitForExit(ctx.pid)).toBe(true);
      ctx = null;
      expect(pageErrors).toEqual([]);
    } finally {
      if (ctx) {
        await ctx.app.close().catch(() => {});
        await waitForExit(ctx.pid).catch(() => false);
      }
      fs.rmSync(workspace.root, { recursive: true, force: true });
    }
  });


  test('Escape layers, Settings trap/restore and workspace tab cycling work from the keyboard', async () => {
    const workspace = createWorkspace();
    const fixtures = writeFixtures(workspace);
    let ctx = null;
    try {
      ctx = await launchApp(workspace, { counters: true, settings: SEEDED_SETTINGS });
      const { page } = ctx;

      const files = [fixtures.green, fixtures.red, fixtures.blue].map(file =>
        ({ path: file, name: path.basename(file), size: fs.statSync(file).size }));
      await page.evaluate(async items => { await window.CVWorkspace.openFiles(items); }, files);
      await expect(page.locator('#main-img')).toHaveClass(/\bloaded\b/);
      const activeId = () => page.evaluate(() => window.CVWorkspace.model.activeId);
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(3);

      // --- Escape layers: main menu (Alt+M), then shortcuts popover (?) ---
      await page.locator('#btn-menu').focus();
      await page.keyboard.press('Alt+m');
      await expect(page.locator('#main-menu')).toHaveClass(/\bopen\b/);
      await page.keyboard.press('Escape');
      await expect(page.locator('#main-menu')).not.toHaveClass(/\bopen\b/);
      await page.keyboard.press('?');
      await expect(page.locator('#shortcuts-popover')).toBeVisible();
      const shortcutSearch = page.locator('#shortcuts-search-input');
      await shortcutSearch.fill('rotate');
      await expect(page.locator('#shortcuts-grid-image .shortcuts-list > div:visible')).toHaveCount(1);
      await expect(page.locator('#shortcuts-search-clear')).toBeVisible();
      await shortcutSearch.fill('no-such-shortcut');
      await expect(page.locator('#shortcuts-grid-image')).toBeHidden();
      await expect(page.locator('#shortcuts-search-empty')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#shortcuts-popover')).toBeVisible();
      await expect(shortcutSearch).toHaveValue('');
      await expect(page.locator('#shortcuts-search-empty')).toBeHidden();
      await expect(page.locator('#shortcuts-grid-image .shortcuts-list > div:visible').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#shortcuts-popover')).toBeHidden();
      console.log('[keyboard-e2e] Escape closed the menu and shortcuts popover layers');

      // --- Settings modal: focus lands inside, Tab is trapped, content
      // keys are guarded behind the modal, Escape closes and restores
      // focus to the opener (the menu button focused before Ctrl+,). ---
      await page.locator('#btn-menu').focus();
      await expect(page.locator('#btn-menu')).toBeFocused();
      await page.keyboard.press('Control+,');
      await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
      await expect.poll(() => page.evaluate(() => {
        const modal = document.querySelector('#modal-config');
        return Boolean(modal?.contains(document.activeElement));
      })).toBe(true);
      const activeBeforeArrow = await activeId();
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => {
          const modal = document.querySelector('#modal-config');
          return Boolean(modal?.contains(document.activeElement));
        });
        expect(inside, `Tab escaped the Settings modal at step ${attempt}`).toBe(true);
      }
      await page.keyboard.press('ArrowRight');
      expect(await activeId()).toBe(activeBeforeArrow);
      console.log('[keyboard-e2e] Settings trapped Tab and ignored content keys behind the modal');
      await page.keyboard.press('Escape');
      await expect(page.locator('#modal-config')).not.toHaveClass(/\bactive\b/);
      await expect(page.locator('#btn-menu')).toBeFocused();
      console.log('[keyboard-e2e] Escape closed Settings and restored focus to the opener');

      // --- Workspace tabs: Ctrl+Tab cycles, Ctrl+Shift+Tab cycles back ---
      const beforeCycle = await activeId();
      await page.keyboard.press('Control+Tab');
      await expect.poll(activeId).not.toBe(beforeCycle);
      const afterCycle = await activeId();
      await page.keyboard.press('Control+Shift+Tab');
      await expect.poll(activeId).toBe(beforeCycle);
      expect(afterCycle).not.toBe(beforeCycle);
      console.log('[keyboard-e2e] Ctrl+Tab and Ctrl+Shift+Tab cycled workspace tabs');

      const pageErrors = ctx.pageErrors;
      expect(await closeThroughTitleBar(ctx)).toBe(true);
      ctx = null;
      expect(pageErrors).toEqual([]);
    } finally {
      if (ctx) {
        await ctx.app.close().catch(() => {});
        await waitForExit(ctx.pid).catch(() => false);
      }
      fs.rmSync(workspace.root, { recursive: true, force: true });
    }
  });

  test('Ctrl+T opens a welcome tab, Ctrl+K drives the tab list and arrow keys move focus', async () => {
    const workspace = createWorkspace();
    const fixtures = writeFixtures(workspace);
    let ctx = null;
    try {
      ctx = await launchApp(workspace, { counters: true, settings: SEEDED_SETTINGS });
      const { page } = ctx;
      const files = [fixtures.green, fixtures.red].map(file =>
        ({ path: file, name: path.basename(file), size: fs.statSync(file).size }));
      await page.evaluate(async items => { await window.CVWorkspace.openFiles(items); }, files);
      await expect(page.locator('#main-img')).toHaveClass(/\bloaded\b/);
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(2);

      // Ctrl+T opens the welcome screen in a new active, focused tab.
      await page.keyboard.press('Control+t');
      await expect.poll(() => page.evaluate(() => Boolean(window.CVWorkspace.model.active?.welcome))).toBe(true);
      await expect(page.locator('#drop-zone')).toBeVisible();
      await expect(page.locator('#image-tab-list .image-tab-shell.active .image-tab-name')).toHaveText('Home');
      await expect.poll(() => page.evaluate(() => document.activeElement?.id === window.CVWorkspace.model.activeId)).toBe(true);
      console.log('[keyboard-e2e] Ctrl+T opened a focused welcome tab');

      // Ctrl+K opens the searchable tab list; typing filters, arrows/Home/End
      // move through rows, Enter activates and Escape restores focus.
      await page.keyboard.press('Control+k');
      await expect(page.locator('#tab-switcher')).toBeVisible();
      await expect(page.locator('#tab-search')).toBeFocused();
      await expect(page.locator('#image-tabs-list-btn')).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.type('Home');
      await expect(page.locator('.tab-switcher-item-open')).toHaveCount(1);
      await page.keyboard.press('ArrowDown');
      await expect(page.locator('.tab-switcher-item-open').first()).toBeFocused();
      await page.locator('#tab-search').fill('');
      await page.locator('#tab-search').focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('End');
      await expect(page.locator('.tab-switcher-item-open').last()).toBeFocused();
      await page.keyboard.press('Home');
      await expect(page.locator('.tab-switcher-item-open').first()).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.locator('#tab-switcher')).toBeHidden();
      await expect(page.locator('#image-tabs-list-btn')).toBeFocused();
      await expect(page.locator('#image-tabs-list-btn')).toHaveAttribute('aria-expanded', 'false');
      console.log('[keyboard-e2e] Ctrl+K opened the tab list and arrows/Home/End/Escape kept focus logical');

      // Ctrl+W closes the welcome tab; the plus button opens one and opening a
      // file from it replaces the placeholder.
      await page.keyboard.press('Control+w');
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(2);
      await expect.poll(() => page.evaluate(() => Boolean(window.CVWorkspace.model.active?.welcome))).toBe(false);
      await page.locator('#image-tabs-open').click();
      await expect.poll(() => page.evaluate(() => Boolean(window.CVWorkspace.model.active?.welcome))).toBe(true);
      const beforeReplace = await page.evaluate(() => window.CVWorkspace.model.tabs.length);
      await page.evaluate(async file => { await window.CVWorkspace.openPath(file); }, fixtures.blue);
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(beforeReplace);
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.active?.image?.file?.name)).toBe('blue.png');
      console.log('[keyboard-e2e] the plus button opened a welcome tab and opening a file replaced it');

      // Tab strip arrows activate the neighbouring tab and move focus with it.
      const beforeArrow = await page.evaluate(() => window.CVWorkspace.model.activeId);
      await page.locator(`#${beforeArrow}`).focus();
      await page.keyboard.press('ArrowLeft');
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.activeId)).not.toBe(beforeArrow);
      const afterArrow = await page.evaluate(() => window.CVWorkspace.model.activeId);
      await expect(page.locator(`#${afterArrow}`)).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.activeId)).toBe(beforeArrow);
      await expect(page.locator(`#${beforeArrow}`)).toBeFocused();
      console.log('[keyboard-e2e] tab strip arrows activated neighbouring tabs and kept focus on the active tab');

      const pageErrors = ctx.pageErrors;
      expect(await closeThroughTitleBar(ctx)).toBe(true);
      ctx = null;
      expect(pageErrors).toEqual([]);
    } finally {
      if (ctx) {
        await ctx.app.close().catch(() => {});
        await waitForExit(ctx.pid).catch(() => false);
      }
      fs.rmSync(workspace.root, { recursive: true, force: true });
    }
  });

  test('Settings keyboard: focus on open/close and one Escape layer at a time', async () => {
    const workspace = createWorkspace();
    let ctx = null;
    try {
      ctx = await launchApp(workspace, { counters: true, settings: SEEDED_SETTINGS });
      const { page } = ctx;
      const config = page.locator('#modal-config');
      const search = page.locator('#cfg-search');

      // Opening Settings lands on the search field.
      await page.locator('#btn-config').click();
      await expect(config).toHaveClass(/\bactive\b/);
      await expect(search).toBeFocused();

      // Roving tab stop: Tab reaches the active tab, arrows switch tabs and
      // keep focus on the newly active tab.
      await page.keyboard.press('Tab');
      await expect(page.locator('#config-tab-btn-general')).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.locator('#config-tab-btn-appearance')).toBeFocused();
      await expect(page.locator('#config-tab-btn-appearance')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#config-tab-btn-appearance')).toHaveAttribute('tabindex', '0');
      await expect(page.locator('#config-tab-btn-general')).toHaveAttribute('tabindex', '-1');
      await expect(page.locator('#config-tab-appearance')).toBeVisible();
      await page.keyboard.press('ArrowUp');
      await expect(page.locator('#config-tab-btn-general')).toBeFocused();
      await expect(page.locator('#config-tab-general')).toBeVisible();

      // An open select popup owns Escape: it closes alone and returns focus to
      // its trigger while Settings stays open.
      const trigger = page.locator('#cfg-lang + .cfg-select-trigger');
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toBeFocused();
      await expect(config).toHaveClass(/\bactive\b/);

      // A confirmation dialog over Settings closes alone and returns focus to
      // the button that opened it.
      await page.locator('#modal-config [data-config-tab="backup"]').click();
      const reset = page.locator('#cfg-reset-factory');
      await reset.click();
      await expect(page.locator('#modal-cyber-confirm')).toHaveClass(/\bactive\b/);
      await page.keyboard.press('Escape');
      await expect(page.locator('#modal-cyber-confirm')).not.toHaveClass(/\bactive\b/);
      await expect(config).toHaveClass(/\bactive\b/);
      await expect(reset).toBeFocused();

      // About over Settings closes alone and returns focus to the footer button.
      const aboutBtn = page.locator('#config-brand-about');
      await aboutBtn.click();
      await expect(page.locator('#about-overlay')).toHaveClass(/\bactive\b/);
      await expect(page.locator('#about-close-btn')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.locator('#about-overlay')).not.toHaveClass(/\bactive\b/);
      await expect(config).toHaveClass(/\bactive\b/);
      await expect(aboutBtn).toBeFocused();

      // The next Escape closes Settings and returns focus to its gear.
      await page.keyboard.press('Escape');
      await expect(config).not.toHaveClass(/\bactive\b/);
      await expect(page.locator('#btn-config')).toBeFocused();

      // Closing with an overlay click also gives focus back to the opener.
      await page.locator('#btn-config').click();
      await expect(search).toBeFocused();
      await config.click({ position: { x: 12, y: 300 } });
      await expect(config).not.toHaveClass(/\bactive\b/);
      await expect(page.locator('#btn-config')).toBeFocused();
      console.log('[keyboard-e2e] Settings focus, roving tabs and layered Escape worked');

      const pageErrors = ctx.pageErrors;
      expect(await closeThroughTitleBar(ctx)).toBe(true);
      ctx = null;
      expect(pageErrors).toEqual([]);
    } finally {
      if (ctx) {
        await ctx.app.close().catch(() => {});
        await waitForExit(ctx.pid).catch(() => false);
      }
      fs.rmSync(workspace.root, { recursive: true, force: true });
    }
  });
});
