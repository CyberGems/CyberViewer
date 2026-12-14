'use strict';

const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Desktop end-to-end test for CyberViewer.
//
// The point of this suite is to exercise the real application the way a user
// does: launch Electron from this checkout, interact with the window using
// real clicks, right clicks and keystrokes, close it through the title bar, and
// prove the effect survived on disk by relaunching the app over the same
// profile. The app has no SQL engine: its persisted state is settings.json and
// session.json, both written by main.js, so those files are the database this
// test asserts against.
//
// Isolation: every app instance reads and writes a throwaway profile created
// with fs.mkdtemp under the OS temp directory and passed through
// CV_E2E_USER_DATA (the app's own test hook). The user profile is never
// touched, and the directory is removed in a finally block even when an
// assertion fails.

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PROFILE_PREFIX = 'cyberviewer-desktop-e2e-';

// 96x64 solid PNGs. Stored inline so the fixtures do not depend on any image
// library or on the network, and every run gets identical pixels.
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

test.describe('desktop lifecycle', () => {
  test('opens real files, closes a tab with the keyboard, writes the session to disk and restores it after a relaunch', async () => {
    const workspace = createWorkspace();
    const fixtures = writeFixtures(workspace);
    let ctx = null;
    try {
      // Seed the profile first: a first run would open the onboarding wizard,
      // whose modal deliberately blocks tab activation.
      ctx = await launchApp(workspace, { counters: true, settings: SEEDED_SETTINGS });
      const { page } = ctx;

      // Real open path: hand the workspace the same file descriptors the app
      // builds from a folder scan or an OS association.
      const files = [fixtures.green, fixtures.red, fixtures.blue].map(file =>
        ({ path: file, name: path.basename(file), size: fs.statSync(file).size }));
      await page.evaluate(async items => { await window.CVWorkspace.openFiles(items); }, files);
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(3);
      await expect(page.locator('#image-tab-list .image-tab-shell')).toHaveCount(3);
      await expect(page.locator('#main-img')).toHaveClass(/\bloaded\b/);

      // The session write is debounced. Wait for the file and for the counter
      // before asserting contents.
      const sessionFile = path.join(workspace.profile, 'session.json');
      await expect.poll(() => fs.existsSync(sessionFile)).toBe(true);
      await expect.poll(() => (readCounters(workspace.counters)['session:save'] || 0)).toBeGreaterThan(0);
      expect(readJson(sessionFile).tabs).toHaveLength(3);

      // Real keyboard input on the tab strip: Ctrl+W closes the active tab.
      // The test reads the active id first so it asserts on the tab that the
      // app really considers active, not on an assumed ordering.
      const activeId = await page.evaluate(() => window.CVWorkspace.model.activeId);
      const closingPath = await page.evaluate(() => window.CVWorkspace.model.active?.image?.file?.path);
      await page.locator(`#image-tab-list [role="tab"]#${activeId}`).focus();
      await expect(page.locator(`#image-tab-list [role="tab"]#${activeId}`)).toBeFocused();
      const before = readCounters(workspace.counters)['session:save'] || 0;
      await page.keyboard.press('Control+W');
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(2);
      await expect(page.locator('#image-tab-list .image-tab-shell')).toHaveCount(2);

      // One gesture must produce exactly one persistence write. The dedupe in
      // the workspace means a second save of an unchanged snapshot is not
      // counted, so any extra increment here is a real duplicate write.
      await expect.poll(() => (readCounters(workspace.counters)['session:save'] || 0))
        .toBe(before + 1);
      const afterClose = readJson(sessionFile);
      expect(afterClose.tabs).toHaveLength(2);
      expect(afterClose.tabs.map(tab => path.resolve(tab.path))).not.toContain(path.resolve(closingPath));

      // Close the app through its real title-bar control and confirm the
      // process is gone (not merely hidden in the tray).
      expect(await closeThroughTitleBar(ctx)).toBe(true);
      ctx = null;

      // The close chain flushes the final session.
      const finalSession = readJson(sessionFile);
      expect(finalSession.tabs).toHaveLength(2);
      expect(finalSession.activeId).toBeTruthy();

      // Relaunch over the same profile. Restored tabs can only come from
      // session.json, never from process memory, so the expected set is read
      // from that file rather than assumed.
      const expectedPaths = finalSession.tabs.map(tab => path.resolve(tab.path)).sort();
      const relaunched = await launchApp(workspace, { counters: true });
      try {
        await expect.poll(() => relaunched.page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(2);
        const restored = await relaunched.page.evaluate(() =>
          window.CVWorkspace.model.tabs.map(tab => tab.image.file.path));
        expect(restored.map(p => path.resolve(p)).sort()).toEqual(expectedPaths);
        expect(relaunched.pageErrors).toEqual([]);
      } finally {
        await relaunched.app.close().catch(() => {});
        await waitForExit(relaunched.pid).catch(() => false);
      }
    } finally {
      if (ctx) {
        await ctx.app.close().catch(() => {});
        await waitForExit(ctx.pid).catch(() => false);
      }
      fs.rmSync(workspace.root, { recursive: true, force: true });
    }
  });

  test('right-clicking the image opens the app menu, and Add to Favorites reaches settings.json', async () => {
    const workspace = createWorkspace();
    const fixtures = writeFixtures(workspace);
    let ctx = null;
    try {
      ctx = await launchApp(workspace, { counters: true, settings: SEEDED_SETTINGS });
      const { page } = ctx;

      await page.evaluate(async items => { await window.CVWorkspace.openFiles(items); },
        [{ path: fixtures.green, name: 'green.png', size: fs.statSync(fixtures.green).size }]);
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(1);
      await expect.poll(() => page.evaluate(() => document.getElementById('main-img').naturalWidth)).toBe(96);

      // Real right click over the rendered image.
      const box = await page.locator('#main-img').boundingBox();
      expect(box, 'the image must be laid out before it can be right-clicked').toBeTruthy();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
      const menu = page.locator('#custom-ctx-menu');
      await expect(menu).toHaveClass(/\bopen\b/);
      await expect(menu).toBeVisible();

      // The image menu holds an Edit submenu; the favorite action lives there.
      // Opening the submenu moves it to <body> (the portal keeps the flyout
      // from sampling the already-composited parent), so it is located by its
      // own class, not as a descendant of the root panel.
      const editCategory = menu.locator('.menu-cat[data-sub]').filter({ hasText: 'Edit' });
      await expect(editCategory).toHaveCount(1);
      await editCategory.hover();
      const favoriteItem = page.locator('.menu-sub.submenu-portal-open .menu-item')
        .filter({ hasText: 'Add to Favorites' });
      await expect(favoriteItem).toBeVisible();
      // The flyout is portaled and re-positioned while it animates, so Playwright
      // refuses the actionability check. Click where the user would instead.
      const favoriteBox = await favoriteItem.boundingBox();
      expect(favoriteBox, 'the favorite entry must be laid out').toBeTruthy();
      await page.mouse.click(
        favoriteBox.x + favoriteBox.width / 2,
        favoriteBox.y + favoriteBox.height / 2
      );
      await expect(menu).not.toHaveClass(/\bopen\b/);

      // Provenance: the change must reach settings.json, not just the DOM.
      const settingsFile = path.join(workspace.profile, 'settings.json');
      await expect.poll(() => {
        try {
          return (readJson(settingsFile).app?.favorites || []).map(item => path.resolve(item));
        } catch (_) {
          return [];
        }
      }).toContain(path.resolve(fixtures.green));
      expect(await page.evaluate(() => document.getElementById('btn-fav').getAttribute('aria-pressed'))).toBe('true');
      expect(ctx.pageErrors).toEqual([]);
    } finally {
      if (ctx) {
        await ctx.app.close().catch(() => {});
        await waitForExit(ctx.pid).catch(() => false);
      }
      fs.rmSync(workspace.root, { recursive: true, force: true });
    }
  });

  test('the first-run wizard persists language and session preference, and a relaunch honours both', async () => {
    const workspace = createWorkspace();
    let first = null;
    let second = null;
    try {
      // No settings.json: this is a genuine first run, so the wizard opens.
      first = await launchApp(workspace, { counters: true });
      const onboarding = first.page.locator('#modal-onboarding');
      await expect(onboarding).toHaveClass(/\bactive\b/);

      // Real clicks: pick Spanish, walk to the system step, enable session
      // restore, then finish the wizard.
      await first.page.locator('#onboarding-lang-grid .onboarding-lang-btn[data-lang-code="es"]').click();
      await expect(first.page.locator('html')).toHaveAttribute('lang', 'es');
      await first.page.locator('#btn-onboarding-primary').click();
      await expect(first.page.locator('[data-onboarding-step="2"]')).toBeVisible();
      // The switch input is visually hidden (opacity 0, zero size) and the
      // styled track is its label, which is what a user clicks.
      await first.page.locator('label[for="ob-restore-session"]').click();
      await expect(first.page.locator('#ob-restore-session')).toBeChecked();
      await first.page.locator('#btn-onboarding-primary').click();
      await first.page.locator('#btn-onboarding-primary').click();
      await expect(onboarding).not.toHaveClass(/\bactive\b/);

      const settingsFile = path.join(workspace.profile, 'settings.json');
      await expect.poll(() => {
        try {
          const app = readJson(settingsFile).app || {};
          return { language: app.language, restoreSession: app.restoreSession, onboardingDone: app.onboardingDone };
        } catch (_) {
          return null;
        }
      }).toEqual({ language: 'es', restoreSession: true, onboardingDone: true });

      expect(await closeThroughTitleBar(first, { quitOnFirstClose: true })).toBe(true);
      const firstPid = first.pid;
      first = null;
      expect(processAlive(firstPid)).toBe(false);

      // Relaunch: the wizard stays closed and the interface comes up in Spanish.
      second = await launchApp(workspace);
      await expect(second.page.locator('#modal-onboarding')).not.toHaveClass(/\bactive\b/);
      await expect(second.page.locator('html')).toHaveAttribute('lang', 'es');
      expect(await second.page.evaluate(() => window.CVI18n.language())).toBe('es');
      await expect(second.page.locator('#btn-config')).toHaveAttribute('aria-label', 'Configuración');
      expect(second.pageErrors).toEqual([]);
    } finally {
      if (first) {
        await first.app.close().catch(() => {});
        await waitForExit(first.pid).catch(() => false);
      }
      if (second) {
        await second.app.close().catch(() => {});
        await waitForExit(second.pid).catch(() => false);
      }
      fs.rmSync(workspace.root, { recursive: true, force: true });
    }
  });
});
