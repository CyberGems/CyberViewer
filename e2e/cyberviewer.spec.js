'use strict';

const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Minimal valid 1x1 transparent PNG so tabs and editor surfaces can open deterministically.
const MINIMAL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function waitForMainPage(app) {
  for (let attempt = 0; attempt < 100; attempt++) {
    for (const win of app.windows()) {
      if (win.url().includes('CyberViewer.html')) {
        return win;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return await app.firstWindow();
}

/**
 * Layout box of a tooltip pseudo-element, including its translate transform.
 * Pseudo-elements have no DOM node, so the box is rebuilt from the anchor rect
 * plus the resolved left/right/top/bottom and width/height the browser reports.
 */
async function tooltipBox(locator, pseudo = '::after') {
  return locator.evaluate((el, pseudoSelector) => {
    const cs = window.getComputedStyle(el, pseudoSelector);
    const r = el.getBoundingClientRect();
    const width = parseFloat(cs.width) || 0;
    const height = parseFloat(cs.height) || 0;
    const px = value => (value === 'auto' ? null : parseFloat(value));
    const left = px(cs.left);
    const right = px(cs.right);
    const top = px(cs.top);
    const bottom = px(cs.bottom);
    const x = left != null ? r.left + left : right != null ? r.right - right - width : r.left + (r.width - width) / 2;
    const y = top != null ? r.top + top : bottom != null ? r.bottom - bottom - height : r.top + (r.height - height) / 2;
    const m = new window.DOMMatrixReadOnly(cs.transform === 'none' ? undefined : cs.transform);
    return {
      left: x + m.e,
      top: y + m.f,
      right: x + m.e + width,
      bottom: y + m.f + height,
      width,
      height,
      opacity: cs.opacity,
      background: cs.backgroundColor,
      content: cs.content
    };
  }, pseudo);
}

/** Opens the first image of a seeded folder through the same entry the recent-folders menu uses. */
async function openRecentFolder(page, folder, firstFile = 'one.png') {
  await page.evaluate(folderPath => window.openRecentFolder(folderPath), folder);
  await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.active?.image?.file?.path))
    .toBe(path.join(folder, firstFile));
  // The panel slides open: hovering its controls mid-transition lands the
  // pointer where the button no longer is, so wait for the width to settle.
  await expect.poll(() => page.evaluate(() => {
    const sidebar = document.getElementById('sidebar');
    const target = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--panel-w')) || 132;
    return Math.abs(sidebar.getBoundingClientRect().width - target) < 1;
  })).toBe(true);
}

async function launchCyberViewer(seedSettings = null) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-pw-'));
  // A function seed can prepare files inside the profile before the app starts.
  const seed = typeof seedSettings === 'function' ? seedSettings(dataDir) : seedSettings;
  if (seed) {
    const normalizedSeed = {
      window: { width: 1200, height: 760, maximized: false },
      ...seed
    };
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(normalizedSeed, null, 2));
  }

  const env = { ...process.env, CV_E2E_USER_DATA: dataDir };
  delete env.ELECTRON_RUN_AS_NODE;

  const app = await electron.launch({
    args: [path.resolve(__dirname, '..')],
    env
  });

  const pageErrors = [];
  const page = await waitForMainPage(app);
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => !!(window.CVWorkspace && window.CVWorkspace.ready));

  return {
    app,
    page,
    dataDir,
    pageErrors,
    async close() {
      try {
        await app.close();
      } finally {
        // Windows can still hold a profile file for a moment after Electron
        // exits, so retry the cleanup instead of failing the test with EPERM.
        fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    }
  };
}

test('first-run onboarding supports 6 languages, 3 themes, step flow and persistence', async () => {
  const ctx = await launchCyberViewer();
  try {
    const { page, dataDir, pageErrors } = ctx;
    const onboarding = page.locator('#modal-onboarding');
    await expect(onboarding).toHaveClass(/\bactive\b/);

    const langButtons = page.locator('#onboarding-lang-grid .onboarding-lang-btn');
    await expect(langButtons).toHaveCount(6);

    const titles = new Set();
    for (const code of ['es', 'de', 'en']) {
      await page.locator(`#onboarding-lang-grid .onboarding-lang-btn[data-lang-code="${code}"]`).click();
      const title = (await page.locator('#onboarding-title').innerText()).trim();
      expect(title.length).toBeGreaterThan(0);
      titles.add(title);
    }
    expect(titles.size).toBe(3);

    const accentSection = page.locator('#onboarding-accent-section');
    await page.locator('#onboarding-theme-grid .theme-card[data-theme-opt="gray"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'gray');
    await expect(accentSection).not.toHaveClass(/\bis-theme-disabled\b/);

    await page.locator('#onboarding-accent-grid .color-opt[data-color="#e467a6"]').click();
    await expect(async () => {
      const val = await page.evaluate(() => document.documentElement.style.getPropertyValue('--cyber-accent').trim());
      expect(val).toBe('#e467a6');
    }).toPass();

    await page.locator('#onboarding-accent-grid .color-opt[data-color="#c9c9c9"]').click();
    await expect(async () => {
      const val = await page.evaluate(() => document.documentElement.style.getPropertyValue('--cyber-accent').trim());
      expect(val).toBe('#c9c9c9');
    }).toPass();

    await page.locator('#onboarding-theme-grid .theme-card[data-theme-opt="light"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(accentSection).not.toHaveClass(/\bis-theme-disabled\b/);
    await expect(async () => {
      const val = await page.evaluate(() => document.documentElement.style.getPropertyValue('--cyber-accent').trim());
      expect(val).toBe('#5b6472');
    }).toPass();

    await page.locator('#onboarding-accent-grid .color-opt[data-color="#00d4ff"]').click();
    await page.locator('#onboarding-theme-grid .theme-card[data-theme-opt="cyberviewer"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'cyberviewer');

    await page.locator('#btn-onboarding-primary').click();
    await expect(page.locator('#modal-onboarding [data-onboarding-step="2"]')).toBeVisible();

    await page.locator('#btn-onboarding-primary').click();
    await expect(page.locator('#modal-onboarding [data-onboarding-step="3"]')).toBeVisible();

    await page.locator('#btn-onboarding-primary').click();
    await expect(onboarding).not.toHaveClass(/\bactive\b/);

    await expect.poll(() => {
      const file = path.join(dataDir, 'settings.json');
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, 'utf8')).app?.onboardingDone ?? null;
    }).toBe(true);

    await expect.poll(() => ctx.app.windows().some(w => w.url().includes('tray-pin-tip.html'))).toBe(true);

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('legacy profile skips auto-onboarding, allows replay and live theme switching', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      appearanceTheme: 'cyberviewer',
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, pageErrors } = ctx;
    await expect(page.locator('#modal-onboarding')).not.toHaveClass(/\bactive\b/);

    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);

    await page.locator('#btn-open-onboarding').click();
    await expect(page.locator('#modal-onboarding')).toHaveClass(/\bactive\b/);

    await page.keyboard.press('Escape');
    await expect(page.locator('#modal-onboarding')).not.toHaveClass(/\bactive\b/);

    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await page.locator('#modal-config [data-config-tab="appearance"]').click();

    await page.locator('#cfg-theme-group .theme-card[data-theme-opt="gray"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'gray');

    await page.locator('#cfg-theme-group .theme-card[data-theme-opt="light"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('settings keeps keyboard focus inside the dialog and returns it on close', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      appearanceTheme: 'cyberviewer',
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, pageErrors } = ctx;
    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    // Wait for openModal's deferred focus before tabbing.
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('#modal-config'))).toBe(true);

    const insideDialog = () => page.evaluate(() => {
      const active = document.activeElement;
      const dialog = document.getElementById('modal-config');
      return { id: active?.id || active?.tagName, inside: !!active && dialog.contains(active) };
    });
    // Enough presses to walk past the dialog's own controls and wrap around.
    for (let press = 0; press < 40; press++) {
      await page.keyboard.press('Tab');
      const state = await insideDialog();
      expect(state.inside, `Tab ${press + 1} left the dialog at ${state.id}`).toBe(true);
    }
    // Backwards from the first control wraps to the last, never to the page.
    for (let press = 0; press < 6; press++) {
      await page.keyboard.press('Shift+Tab');
      const state = await insideDialog();
      expect(state.inside, `Shift+Tab ${press + 1} left the dialog at ${state.id}`).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(page.locator('#modal-config')).not.toHaveClass(/\bactive\b/);
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('btn-config');
    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('editable search field opens localized custom styled context menu on right-click', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'es',
      onboardingDone: true,
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    const pngBuffer = Buffer.from(MINIMAL_PNG_BASE64, 'base64');
    const samplePath = path.join(dataDir, 'sample.png');
    fs.writeFileSync(samplePath, pngBuffer);

    await page.evaluate(async (fileInfo) => {
      await window.CVWorkspace.openFiles([fileInfo]);
    }, { path: samplePath, name: 'sample.png', size: pngBuffer.length });

    await expect.poll(async () => {
      return await page.evaluate(() => window.CVWorkspace.model.tabs.length);
    }).toBe(1);

    await page.locator('#image-tabs-list-btn').click();
    await expect(page.locator('#tab-switcher')).toBeVisible();

    const searchInput = page.locator('#tab-search');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('sample');
    await searchInput.focus();
    await searchInput.click({ button: 'right' });

    const customMenu = page.locator('#custom-ctx-menu');
    await expect(customMenu).toHaveClass(/\bopen\b/);
    await expect(customMenu).toBeVisible();

    const menuItems = customMenu.locator('.menu-item');
    const itemCount = await menuItems.count();
    expect(itemCount).toBeGreaterThanOrEqual(6);
    await expect(customMenu).toHaveAttribute('role', 'menu');
    await expect(menuItems.first()).toHaveAttribute('role', 'menuitem');

    const menuText = await customMenu.innerText();
    expect(menuText).toContain('Copiar');
    expect(menuText).toContain('Pegar');
    expect(menuText).toContain('Seleccionar todo');

    // Keyboard: entry focus and arrow navigation with real input.
    const enabledItems = customMenu.locator('.menu-item:not(:disabled)');
    await expect(enabledItems.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(enabledItems.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(enabledItems.first()).toBeFocused();

    // Escape closes the topmost layer only: the menu first, the switcher next.
    await page.keyboard.press('Escape');
    await expect(customMenu).toBeHidden();
    await expect(page.locator('#tab-switcher')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#tab-switcher')).toBeHidden();

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('recent folder from the menu opens its first image', async () => {
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'recent-folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'recent.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    return {
      app: {
        language: 'en',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    const folder = path.join(dataDir, 'recent-folder');

    await page.locator('#btn-menu').click();
    await expect(page.locator('#main-menu')).toHaveClass(/\bopen\b/);

    const fileCategory = page.locator('#main-menu .menu-cat[data-sub]')
      .filter({ has: page.locator('[data-action="open-image"]') });
    await fileCategory.hover();
    await page.locator('#menu-recent-folders-cat').hover();

    const recentItem = page.locator('#menu-recent-folders-list [data-action="open-recent-folder"]').first();
    await expect(recentItem).toBeVisible();
    // The full path is exposed through the app's own tooltip, shown only when
    // the label is truncated, instead of a native title.
    expect(await recentItem.evaluate(el => el.dataset.tooltip || el.dataset.tooltipCandidate)).toBe(folder);
    await recentItem.click();

    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(1);
    const activePath = await page.evaluate(() => window.CVWorkspace.model.active?.image?.file?.path);
    expect(activePath).toBe(path.join(folder, 'recent.png'));

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('tab switcher moves with the keyboard and activates with Enter', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      onboardingDone: true,
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    const png = Buffer.from(MINIMAL_PNG_BASE64, 'base64');
    const files = ['first.png', 'second.png'].map(name => {
      const filePath = path.join(dataDir, name);
      fs.writeFileSync(filePath, png);
      return { path: filePath, name, size: png.length };
    });
    await page.evaluate(async (items) => { await window.CVWorkspace.openFiles(items); }, files);
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(2);

    await page.locator('#image-tabs-list-btn').click();
    await expect(page.locator('#tab-switcher')).toBeVisible();
    await page.locator('#tab-search').focus();
    await page.keyboard.press('ArrowDown');

    const focusedName = await page.evaluate(() => document.activeElement.querySelector('.tab-switcher-item-name')?.textContent);
    expect(focusedName).toBeTruthy();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.active?.image?.file?.name)).toBe(focusedName);

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('Escape from the tab switcher closes it and restores focus', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      onboardingDone: true,
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    const png = Buffer.from(MINIMAL_PNG_BASE64, 'base64');
    const files = ['first.png', 'second.png'].map(name => {
      const filePath = path.join(dataDir, name);
      fs.writeFileSync(filePath, png);
      return { path: filePath, name, size: png.length };
    });
    await page.evaluate(async (items) => { await window.CVWorkspace.openFiles(items); }, files);
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(2);

    await page.locator('#image-tabs-list-btn').click();
    await expect(page.locator('#tab-switcher')).toBeVisible();
    await page.locator('#tab-search').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(page.locator('#tab-switcher')).toBeHidden();
    await expect(page.locator('#image-tabs-list-btn')).toBeFocused();

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('plus opens the welcome screen in a new tab and the tab bar buttons advertise their shortcuts', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      onboardingDone: true,
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    const png = Buffer.from(MINIMAL_PNG_BASE64, 'base64');
    const samplePath = path.join(dataDir, 'sample.png');
    fs.writeFileSync(samplePath, png);
    await page.evaluate(async fileInfo => { await window.CVWorkspace.openFiles([fileInfo]); },
      { path: samplePath, name: 'sample.png', size: png.length });
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(1);
    // Showing the window arms the restore pointer guard, which drops tooltips
    // until the pointer moves or its short deadline expires.
    await expect.poll(() => page.evaluate(() => !document.body.classList.contains('restore-pointer-pending') && !document.body.classList.contains('suppress-tooltips')), { timeout: 8000 }).toBe(true);
    await page.waitForTimeout(500);

    await page.locator('#image-tabs-open').focus();
    await expect(page.locator('#titlebar-tooltip .tt-label')).toHaveText('New tab');
    await expect(page.locator('#titlebar-tooltip .tooltip-shortcut-key')).toHaveText('Ctrl+T');
    await page.locator('#image-tabs-list-btn').focus();
    await expect(page.locator('#titlebar-tooltip .tt-label')).toHaveText('Find an open tab');
    await expect(page.locator('#titlebar-tooltip .tooltip-shortcut-key')).toHaveText('Ctrl+K');

    await page.locator('#image-tabs-open').click();
    await expect.poll(() => page.evaluate(() => Boolean(window.CVWorkspace.model.active?.welcome))).toBe(true);
    await expect(page.locator('#drop-zone')).toBeVisible();
    await expect(page.locator('#image-tab-list .image-tab-shell.active .image-tab-name')).toHaveText('Home');
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(2);

    // Opening a file from the welcome tab replaces it in place.
    await page.evaluate(async fileInfo => { await window.CVWorkspace.openFiles([fileInfo]); },
      { path: samplePath, name: 'sample.png', size: png.length });
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(2);
    await expect.poll(() => page.evaluate(() => Boolean(window.CVWorkspace.model.active?.welcome))).toBe(false);
    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('settings search filters across tabs, restores view, layers Escape and supports Ctrl+F and context menu', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      onboardingDone: true,
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, pageErrors } = ctx;
    const search = page.locator('#cfg-search');

    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await expect(search).toBeFocused();
    await expect(search).toHaveAttribute('type', 'search');
    await expect(search).toHaveAttribute('placeholder', 'Search settings…');
    await expect(search).toHaveAttribute('aria-label', 'Search settings…');

    // Start from a scrolled Interface tab so clearing can prove both restore.
    await page.locator('#modal-config [data-config-tab="interface"]').click();
    await expect(page.locator('#config-tab-interface')).toBeVisible();
    const beforeScroll = await page.evaluate(() => {
      const box = document.querySelector('#modal-config .config-content');
      box.scrollTop = 160;
      return box.scrollTop;
    });
    expect(beforeScroll).toBeGreaterThan(0);

    // A match in another tab is reachable and stays editable.
    await search.fill('silver');
    await expect(page.locator('#config-tab-appearance')).toBeVisible();
    await expect(page.locator('#config-tab-interface')).toBeHidden();
    await expect(page.locator('#config-tab-appearance .config-search-tab-heading')).toHaveText('Appearance');
    await expect(page.locator('#cfg-accent-row')).toBeVisible();
    await expect(page.locator('#cfg-theme-group')).toBeHidden();
    await expect(page.locator('#cfg-search-status')).toHaveText('1 result');
    await expect(page.locator('#cfg-search-status')).toHaveAttribute('aria-live', 'polite');
    const silver = page.locator('#cfg-accent-row .color-opt[data-color="#c9c9c9"]');
    await expect(silver).toBeVisible();
    await silver.click();
    await expect(silver).toHaveAttribute('aria-checked', 'true');

    // Clear with the button: restores tab, scroll and a clean view.
    const clear = page.locator('#cfg-search-clear');
    await expect(clear).toBeVisible();
    await clear.click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(clear).toBeHidden();
    await expect(page.locator('#cfg-search-status')).toBeHidden();
    await expect(page.locator('#cfg-search-empty')).toBeHidden();
    await expect(page.locator('#config-tab-interface')).toBeVisible();
    await expect(page.locator('#config-tab-appearance')).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.querySelector('#modal-config .config-content').scrollTop)).toBe(beforeScroll);
    await expect(page.locator('#modal-config .config-search-hidden')).toHaveCount(0);
    await expect(page.locator('#modal-config .config-search-tab-heading:not([hidden])')).toHaveCount(0);
    await expect(page.locator('#config-tab-interface .config-row').first()).toBeVisible();

    // Multi-token AND across tab and setting label.
    await search.fill('slideshow interval');
    await expect(page.locator('#config-tab-slideshow')).toBeVisible();
    await expect(page.locator('#config-tab-slideshow .cfg-select-trigger')).toBeVisible();
    await expect(page.locator('#config-tab-slideshow .config-row:not(.config-search-hidden)')).toHaveCount(1);
    await expect(page.locator('#config-tab-interface')).toBeHidden();
    await expect(page.locator('#cfg-search-status')).toHaveText('1 result');

    // No results stays editable and Enter never closes Settings from the field.
    await search.fill('zzzzzz');
    await expect(page.locator('#cfg-search-empty')).toBeVisible();
    await expect(page.locator('#cfg-search-empty')).toContainText('No settings match your search.');
    await expect(page.locator('#cfg-search-status')).toHaveText('0 results');
    await expect(page.locator('#modal-config .config-tab-panel:visible')).toHaveCount(0);
    await expect(search).toBeVisible();
    await expect(search).toBeEditable();
    await search.press('Enter');
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await expect(search).toHaveValue('zzzzzz');

    // Escape clears first and keeps Settings open; the next Escape closes it.
    await search.press('Escape');
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(page.locator('#config-tab-interface')).toBeVisible();
    await expect(page.locator('#cfg-search-empty')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('#modal-config')).not.toHaveClass(/\bactive\b/);
    await expect(page.locator('#btn-config')).toBeFocused();

    // Ctrl+F selects the current query, and the field uses the shared menu.
    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await expect(search).toBeFocused();
    await search.fill('theme');
    await page.locator('#config-brand-about').focus();
    await page.keyboard.press('Control+f');
    await expect(search).toBeFocused();
    const selection = await search.evaluate(el => ({ start: el.selectionStart, end: el.selectionEnd, value: el.value }));
    expect(selection).toEqual({ start: 0, end: 5, value: 'theme' });
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);

    await search.click({ button: 'right' });
    await expect(page.locator('#custom-ctx-menu')).toHaveClass(/\bopen\b/);
    const labels = await page.locator('#custom-ctx-menu .menu-label').allInnerTexts();
    for (const label of ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select all', 'Delete']) {
      expect(labels).toContain(label);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#custom-ctx-menu')).not.toHaveClass(/\bopen\b/);
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await expect(search).toHaveValue('theme');

    // Choosing a navigation tab clears the filter and switches normally.
    await page.locator('#modal-config [data-config-tab="general"]').click();
    await expect(search).toHaveValue('');
    await expect(page.locator('#config-tab-general')).toBeVisible();
    await expect(page.locator('#cfg-search-status')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('#modal-config')).not.toHaveClass(/\bactive\b/);

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('settings writes pulse the footer separator and show Saved until it collapses', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      onboardingDone: true,
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, pageErrors } = ctx;
    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);

    const slot = page.locator('#config-autosave-slot');
    const pulse = page.locator('#config-save-pulse');
    const badge = page.locator('#config-autosave-state');
    const pill = page.locator('#modal-config .config-autosave-pill');
    await expect(slot).not.toHaveClass(/\bis-visible\b/);
    await expect(pulse).not.toHaveClass(/\bis-active\b/);

    await page.locator('#cfg-statusbar').evaluate((input) => input.click());
    await expect(badge).toHaveText('Saved');
    await expect(slot).toHaveClass(/\bis-visible\b/);
    await expect(pulse).toHaveClass(/\bis-active\b/);
    await expect.poll(() => pulse.evaluate(el => el.ownerDocument.defaultView.getComputedStyle(el).animationName)).toBe('configSavePulse');
    await expect.poll(() => slot.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(18);
    await expect(pill).toHaveCSS('font-size', '12px');

    // The confirmation stays for a moment, then the pill collapses on its own.
    await expect(slot).not.toHaveClass(/\bis-visible\b/, { timeout: 5000 });
    await expect(pulse).not.toHaveClass(/\bis-active\b/);
    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('settings search re-queries and relocalizes when the language changes', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      onboardingDone: true,
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, pageErrors } = ctx;
    const search = page.locator('#cfg-search');
    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await expect(search).toBeFocused();

    await search.fill('theme');
    await expect(page.locator('#config-tab-appearance')).toBeVisible();
    await expect(page.locator('#cfg-theme-group')).toBeVisible();

    await page.evaluate(() => {
      const select = document.getElementById('cfg-lang');
      select.value = 'es';
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    await expect(search).toHaveAttribute('placeholder', 'Buscar ajustes…');
    await expect(search).toHaveAttribute('aria-label', 'Buscar ajustes…');
    await expect(page.locator('#cfg-search-empty')).toBeVisible();
    await expect(page.locator('#cfg-search-empty')).toContainText('Ningún ajuste coincide con la búsqueda.');
    await expect(page.locator('#cfg-search-status')).toContainText('0 resultado');

    await search.fill('plata');
    await expect(page.locator('#cfg-accent-row')).toBeVisible();
    await expect(page.locator('#config-tab-appearance .config-search-tab-heading')).toHaveText('Apariencia');
    await expect(page.locator('#cfg-search-status')).toHaveText('1 resultado');
    await expect(page.locator('#config-tab-appearance')).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('settings search surface adapts to all three themes', async () => {
  const ctx = await launchCyberViewer({
    app: {
      language: 'en',
      onboardingDone: true,
      checkUpdatesOnStartup: false,
      toggleHotkey: 'disabled',
      closeChoiceMade: true,
      closeToTray: false,
      contextMenuEnabled: false
    }
  });
  try {
    const { page, pageErrors } = ctx;
    const search = page.locator('#cfg-search');
    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await expect(search).toBeFocused();

    const snapshots = {};
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await page.locator('#modal-config [data-config-tab="appearance"]').click();
      await page.locator(`#cfg-theme-group .theme-card[data-theme-opt="${theme}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await search.fill('zzzzzz');
      await expect(page.locator('#cfg-search-empty')).toBeVisible();
      await expect(page.locator('#cfg-search-status')).toBeVisible();
      snapshots[theme] = await page.evaluate(() => {
        const input = window.getComputedStyle(document.getElementById('cfg-search'));
        const field = window.getComputedStyle(document.querySelector('#modal-config .config-search'));
        const icon = window.getComputedStyle(document.querySelector('#modal-config .config-search-icon'));
        const underline = window.getComputedStyle(document.querySelector('#modal-config .config-search .search-underline'));
        const empty = window.getComputedStyle(document.querySelector('#cfg-search-empty p'));
        const status = window.getComputedStyle(document.getElementById('cfg-search-status'));
        return {
          inputColor: input.color,
          fieldBackground: field.backgroundColor,
          fieldBorder: field.borderTopColor,
          iconColor: icon.color,
          underlinePresent: !!underline.backgroundImage && underline.backgroundImage !== 'none',
          emptyColor: empty.color,
          statusColor: status.color
        };
      });
      expect(snapshots[theme].inputColor).not.toBe('rgba(0, 0, 0, 0)');
      expect(snapshots[theme].emptyColor).not.toBe('rgba(0, 0, 0, 0)');
      expect(snapshots[theme].statusColor).not.toBe('rgba(0, 0, 0, 0)');
      expect(snapshots[theme].fieldBorder).not.toBe(snapshots[theme].fieldBackground);
      expect(snapshots[theme].iconColor).not.toBe('rgba(0, 0, 0, 0)');
      expect(snapshots[theme].underlinePresent).toBe(true);
    }
    expect(snapshots.light.fieldBackground).not.toBe(snapshots.cyberviewer.fieldBackground);
    expect(snapshots.light.fieldBorder).not.toBe(snapshots.cyberviewer.fieldBorder);
    expect(new Set(Object.values(snapshots).map(s => `${s.inputColor}|${s.emptyColor}`)).size).toBeGreaterThan(1);
    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('sidebar controls keep one height and their tooltips stay inside the window', async () => {
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'tooltip-folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'one.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    fs.writeFileSync(path.join(folder, 'two.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    return {
      app: {
        language: 'es',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        restoreSession: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    await openRecentFolder(page, path.join(dataDir, 'tooltip-folder'));
    await expect(page.locator('body')).toHaveClass(/\bsidebar-open\b/);

    // The sort direction button shares the row with the sort dropdown, so both
    // must be exactly as tall.
    const heights = await page.evaluate(() => ({
      button: document.getElementById('btn-sort-dir').getBoundingClientRect().height,
      trigger: document.querySelector('#sidebar-sort-row .cfg-select-trigger').getBoundingClientRect().height
    }));
    expect(heights.button).toBe(heights.trigger);

    // Every tooltip in the panel must render fully inside the window, including
    // the ones anchored right next to the left edge.
    const controls = page.locator('#sidebar-controls .cyber-tooltip');
    const count = await controls.count();
    expect(count).toBeGreaterThanOrEqual(4);
    const viewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    await page.bringToFront();
    for (let i = 0; i < count; i++) {
      const control = controls.nth(i);
      await control.hover();
      // The fade itself is not the subject here and a throttled runner can
      // freeze it; the box is resolved from the rules either way.
      const box = await tooltipBox(control);
      const label = await control.getAttribute('data-tooltip');
      expect(box.content, `tooltip ${label}`).not.toBe('none');
      // Over a bright image a translucent bubble washes out its text.
      const alpha = /rgba\([^)]*,\s*([\d.]+)\)$/.exec(box.background);
      expect(alpha ? Number(alpha[1]) : 1, `tooltip "${label}" background opacity`).toBe(1);
      expect(box.left, `tooltip "${label}" left edge`).toBeGreaterThanOrEqual(0);
      expect(box.right, `tooltip "${label}" right edge`).toBeLessThanOrEqual(viewport.width);
      expect(box.top, `tooltip "${label}" top edge`).toBeGreaterThanOrEqual(0);
      expect(box.bottom, `tooltip "${label}" bottom edge`).toBeLessThanOrEqual(viewport.height);
      // The direction toggle sits next to the panel divider: its bubble must
      // not cross into the viewer.
      if (await control.evaluate(el => el.id === 'btn-sort-dir')) {
        const sidebarRight = await page.locator('#sidebar').evaluate(el => el.getBoundingClientRect().right);
        expect(box.right, 'sort tooltip stays inside the panel').toBeLessThanOrEqual(sidebarRight);
      }
    }

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('switching the theme keeps the open sidebar', async () => {
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'theme-folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'one.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    return {
      app: {
        language: 'en',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        restoreSession: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    await openRecentFolder(page, path.join(dataDir, 'theme-folder'));
    await expect(page.locator('body')).toHaveClass(/\bsidebar-open\b/);

    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await page.locator('#modal-config [data-config-tab="appearance"]').click();
    const current = await page.locator('#cfg-theme-group .theme-card.active').getAttribute('data-theme-opt');
    const next = current === 'light' ? 'cyberviewer' : 'light';
    await page.locator(`#cfg-theme-group .theme-card[data-theme-opt="${next}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', next);

    // The autosave that follows the theme click re-applies every setting; an
    // unchanged sidebar preference must not close the panel.
    await page.waitForTimeout(800);
    await expect(page.locator('body')).toHaveClass(/\bsidebar-open\b/);
    expect(await page.evaluate(() => window.CVWorkspace.model.active?.sidebarOpen ?? null)).not.toBe(false);

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('context menu header actions follow the theme and run from the keyboard', async () => {
  const longName = 'Incredible Bongo Band - Apache (Grandmaster Flash Remix).png';
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'actions-folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, longName), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    return {
      app: {
        language: 'es',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        restoreSession: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    await openRecentFolder(page, path.join(dataDir, 'actions-folder'), longName);
    await expect(page.locator('body')).toHaveClass(/\bsidebar-open\b/);

    const thumb = page.locator('#sidebar-inner .thumb-item').first();
    const menu = page.locator('#custom-ctx-menu');
    const paints = {};
    for (const theme of ['cyberviewer', 'gray', 'light']) {
      await page.evaluate(value => window.applyAppearanceTheme(value, '#00d4ff'), theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      await thumb.click({ button: 'right' });
      await expect(menu).toHaveClass(/\bopen\b/);
      const actions = menu.locator('.menu-header-action');
      await expect(actions).toHaveCount(4);
      await expect(actions.nth(0)).toHaveAttribute('data-action-id', 'copy');
      await expect(actions.nth(1)).toHaveAttribute('data-action-id', 'props');
      await expect(actions.nth(2)).toHaveAttribute('data-action-id', 'favorite');
      await expect(actions.nth(3)).toHaveAttribute('data-action-id', 'delete');

      paints[theme] = await menu.evaluate((el) => {
        const row = el.querySelector('.menu-header-actions');
        const action = el.querySelector('.menu-header-action');
        const icon = el.querySelector('.menu-header-action-icon');
        const cs = node => window.getComputedStyle(node);
        return {
          rowBackground: cs(row).backgroundColor,
          rowBorder: cs(row).borderTopColor,
          label: cs(action).color,
          icon: cs(icon).color
        };
      });
      expect(paints[theme].label, `${theme} label color`).not.toBe('rgba(0, 0, 0, 0)');
      expect(paints[theme].icon, `${theme} icon color`).not.toBe('rgba(0, 0, 0, 0)');
      expect(paints[theme].rowBorder, `${theme} row border`).not.toBe(paints[theme].rowBackground);
      // Short, quiet accelerators derived from the Spanish labels.
      expect(await actions.evaluateAll(btns => btns.map(btn => btn.querySelector('.menu-header-action-key')?.textContent || '')))
        .toEqual(['C', 'P', 'F', 'E']);

      await page.keyboard.press('Escape');
      await expect(menu).not.toHaveClass(/\bopen\b/);
    }

    // The first action takes focus when the menu opens, and arrows move
    // between the header actions before reaching the list.
    const focusedAction = () => page.evaluate(() => document.activeElement?.dataset?.actionId || null);
    await thumb.click({ button: 'right' });
    await expect(menu).toHaveClass(/\bopen\b/);
    expect(await focusedAction()).toBe('copy');
    await page.keyboard.press('ArrowDown');
    expect(await focusedAction()).toBe('props');
    await page.keyboard.press('Enter');
    await expect(page.locator('#modal-properties')).toHaveClass(/\bactive\b/);
    await page.locator('#props-close-btn').click();

    // A single letter runs the matching action.
    await thumb.click({ button: 'right' });
    await expect(menu).toHaveClass(/\bopen\b/);
    await page.keyboard.press('f');
    await expect(menu).not.toHaveClass(/\bopen\b/);
    await thumb.click({ button: 'right' });
    await expect(menu.locator('.menu-header-action[data-action-id="favorite"]')).toHaveClass(/is-active/);
    await page.keyboard.press('f');
    await expect(menu).not.toHaveClass(/\bopen\b/);

    // Shift+F10 opens the same menu for the focused tab.
    await page.locator('#image-tab-list .image-tab').first().focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toHaveClass(/\bopen\b/);
    await expect(menu.locator('.menu-header-action')).toHaveCount(4);
    await page.keyboard.press('Escape');
    await expect(menu).not.toHaveClass(/\bopen\b/);

    // The tab menu exposes the same action strip. Right-click the long-named
    // tab itself: a thumbnail right-click may activate a different card.
    await page.locator('#image-tab-list .image-tab-shell')
      .filter({ hasText: 'Incredible Bongo' })
      .click({ button: 'right' });
    await expect(menu).toHaveClass(/\bopen\b/);
    await expect(menu.locator('.menu-header-action')).toHaveCount(4);
    await expect(menu.locator('.menu-header-action[data-action-id="props"]')).toBeEnabled();
    // The close action is a normal action, not a destructive one.
    await expect(menu.locator('.menu-header-action[data-action-id="close"]')).not.toHaveClass(/is-danger/);
    // The path moved from the header row to the title's hover tooltip.
    await expect(menu.locator('.menu-header-tag'))
      .toHaveAttribute('data-tooltip', path.join(dataDir, 'actions-folder', longName));
    await expect(menu.locator('.menu-header-sub')).toHaveCount(0);

    // A long file name shrinks on its base, never on the extension, and never
    // pushes the path out of the header.
    const title = await menu.locator('.menu-header-tag').evaluate(el => {
      const base = el.querySelector('.menu-header-tag-base');
      const ext = el.querySelector('.menu-header-tag-ext');
      const header = el.closest('.menu-header');
      const sub = el.closest('.menu-header').querySelector('.menu-header-sub');
      return {
        truncated: !!base && base.scrollWidth > base.clientWidth,
        baseWidth: base ? base.getBoundingClientRect().width : null,
        baseScroll: base ? base.scrollWidth : null,
        baseText: base ? base.textContent : null,
        extension: ext ? ext.textContent : null,
        extensionWidth: ext ? ext.getBoundingClientRect().width : 0,
        tagWidth: el.getBoundingClientRect().width,
        tagRight: el.getBoundingClientRect().right,
        headerRight: header.getBoundingClientRect().right,
        subWidth: sub ? sub.getBoundingClientRect().width : null,
        menuWidth: el.closest('#custom-ctx-menu').getBoundingClientRect().width
      };
    });
    expect(title.truncated).toBe(true);
    expect(title.extension).toBe('.png');
    expect(title.extensionWidth).toBeGreaterThan(0);
    expect(title.tagRight).toBeLessThanOrEqual(title.headerRight);

    // The empty tab strip gets its own action header too.
    await page.keyboard.press('Escape');
    await page.locator('#image-tab-list').click({ button: 'right', position: { x: 400, y: 10 } });
    await expect(menu).toHaveClass(/\bopen\b/);
    await expect(menu.locator('.menu-header-action')).toHaveCount(4);
    await expect(menu.locator('.menu-header-action[data-action-id="paste"]')).toBeEnabled();
    await page.keyboard.press('Escape');

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('window chrome tooltips stay inside the window', async () => {
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'chrome-folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'one.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    fs.writeFileSync(path.join(folder, 'two.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    return {
      app: {
        language: 'es',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        restoreSession: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    await openRecentFolder(page, path.join(dataDir, 'chrome-folder'));
    await expect(page.locator('body')).toHaveClass(/\bsidebar-open\b/);

    const portaled = page.locator('#titlebar-tooltip');
    const measure = async (control) => {
      // Leave the previous tooltip before hovering the next control.
      await page.mouse.move(600, 300);
      await page.waitForTimeout(120);
      await control.hover();
      for (let attempt = 0; attempt < 20; attempt++) {
        if (await portaled.isVisible().catch(() => false)) {
          return portaled.evaluate(el => {
            const r = el.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          });
        }
        const pseudo = await tooltipBox(control);
        if (pseudo.opacity === '1' && pseudo.content !== 'none') return pseudo;
        await page.waitForTimeout(100);
      }
      return null;
    };

    const controls = page.locator(
      '#topbar [data-tooltip]:visible, #sidebar-controls [data-tooltip]:visible, ' +
      '#statusbar [data-tooltip]:visible, #sidebar-handle[data-tooltip]:visible'
    );
    const count = await controls.count();
    expect(count).toBeGreaterThan(5);
    const viewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    let measured = 0;
    await page.bringToFront();
    await page.addStyleTag({ content: '.cyber-tooltip:hover::after, .cyber-tooltip:hover::before { transition: none !important; }' });
    for (let i = 0; i < count; i++) {
      const control = controls.nth(i);
      const name = await control.evaluate(el => el.id || el.getAttribute('aria-label') || el.dataset.tooltip || el.tagName);
      const box = await measure(control);
      if (!box) continue;
      measured++;
      expect(box.left, `"${name}" tooltip left edge`).toBeGreaterThanOrEqual(0);
      expect(box.right, `"${name}" tooltip right edge`).toBeLessThanOrEqual(viewport.width);
      expect(box.top, `"${name}" tooltip top edge`).toBeGreaterThanOrEqual(0);
      expect(box.bottom, `"${name}" tooltip bottom edge`).toBeLessThanOrEqual(viewport.height);
    }
    expect(measured).toBeGreaterThan(5);

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('recently closed tabs are listed and reopen from the Recents panel', async () => {
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'closed-folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'one.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    fs.writeFileSync(path.join(folder, 'two.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    return {
      app: {
        language: 'en',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        restoreSession: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    await openRecentFolder(page, path.join(dataDir, 'closed-folder'), 'one.png');
    await page.evaluate(() => window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId]));
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.closed.length)).toBe(1);

    const closedTab = page.locator('#welcome-recents-tab-closed');
    await expect(closedTab).toBeVisible();
    await closedTab.click();
    await expect(closedTab).toHaveAttribute('aria-selected', 'true');
    const entries = page.locator('#welcome-recents-list .welcome-recents-entry');
    await expect(entries).toHaveCount(1);
    await expect(entries.first()).toContainText('one.png');

    await entries.first().locator('button').click();
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(1);
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.active?.image?.file?.name)).toBe('one.png');

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('recents lists clear independently and the panel can be turned off', async () => {
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'recents-folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'one.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    fs.writeFileSync(path.join(folder, 'two.png'), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    return {
      app: {
        language: 'es',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        restoreSession: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    await openRecentFolder(page, path.join(dataDir, 'recents-folder'), 'one.png');
    await page.evaluate(() => window.CVWorkspace.closeTabs([window.CVWorkspace.model.activeId]));
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.closed.length)).toBe(1);

    // Clearing the closed list asks inline first and leaves the files list alone.
    await page.locator('#welcome-recents-tab-closed').click();
    await expect(page.locator('#welcome-recents-list .welcome-recents-entry')).toHaveCount(1);
    const clearRow = page.locator('#welcome-recents-list .welcome-recents-clear');
    await expect(clearRow.locator('.welcome-recents-clear-icon')).toBeVisible();
    await clearRow.locator('.welcome-recents-clear-btn').click();
    await expect(clearRow.locator('.welcome-recents-clear-confirm')).toBeVisible();
    // Cancel keeps the list.
    await clearRow.locator('.welcome-recents-clear-btn.is-cancel').click();
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.closed.length)).toBe(1);
    // Confirm empties it.
    await clearRow.locator('.welcome-recents-clear-btn').click();
    await clearRow.locator('.welcome-recents-clear-btn.is-confirm').click();
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.closed.length)).toBe(0);
    await expect(page.locator('#welcome-recents-list .welcome-recents-entry')).toHaveCount(0);
    await page.locator('#welcome-recents-tab-files').click();
    await expect(page.locator('#welcome-recents-list .welcome-recents-entry').first()).toBeVisible();

    // The clear label follows a language change while the panel is open.
    await page.locator('#btn-config').click();
    await page.locator('#modal-config [data-config-tab="general"]').click();
    await page.evaluate(() => {
      const select = document.getElementById('cfg-lang');
      select.value = 'en';
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('#welcome-recents-list .welcome-recents-clear-btn')).toContainText('Clear');

    // The panel is optional, on by default.
    await page.locator('#btn-config').click();
    await expect(page.locator('#modal-config')).toHaveClass(/\bactive\b/);
    await page.locator('#modal-config [data-config-tab="interface"]').click();
    const toggle = page.locator('#cfg-welcome-recents');
    await expect(toggle).toBeChecked();
    await page.locator('#cfg-welcome-recents + .slider').click();
    await expect(toggle).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.locator('#welcome-recents')).toBeHidden();
    await expect(page.locator('#btn-welcome-recents-expand')).toBeHidden();

    // Turning it back on restores the panel.
    await page.locator('#btn-config').click();
    await page.locator('#modal-config [data-config-tab="interface"]').click();
    await page.locator('#cfg-welcome-recents + .slider').click();
    await expect(toggle).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.locator('#welcome-recents')).toBeVisible();

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('the new-tab button stays with the tabs until it would be clipped', async () => {
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'overflow-folder');
    fs.mkdirSync(folder, { recursive: true });
    for (let i = 1; i <= 14; i++) {
      fs.writeFileSync(path.join(folder, `img-${String(i).padStart(2, '0')}.png`), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    }
    return {
      app: {
        language: 'en',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        restoreSession: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    const folder = path.join(dataDir, 'overflow-folder');
    await openRecentFolder(page, folder, 'img-01.png');

    // The button sits inside the scrollable list, right after the last tab,
    // until the strip fills up; then it anchors beside the edge chevrons.
    const placement = () => page.evaluate(() => {
      const list = document.getElementById('image-tab-list');
      const btn = document.getElementById('image-tabs-open');
      const shells = [...list.querySelectorAll('.image-tab-shell')];
      return {
        parent: btn.parentElement.id,
        lastChild: list.lastElementChild === btn,
        afterLastTab: shells.length === 0 || shells[shells.length - 1].nextElementSibling === btn,
        right: btn.getBoundingClientRect().right,
        listRight: list.getBoundingClientRect().right,
        prev: btn.previousElementSibling?.id || null,
        next: btn.nextElementSibling?.id || null
      };
    });
    await expect.poll(placement).toMatchObject({ parent: 'image-tab-list', lastChild: true, afterLastTab: true });

    let anchored = false;
    for (let i = 0; i < 12; i++) {
      await page.evaluate(() => window.CVWorkspace.openWelcomeTab());
      await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(i + 2);
      const state = await placement();
      if (state.parent === 'image-tab-list') {
        // Never half-clipped: it anchors as soon as it would not fit.
        expect(state.right, `inline + fully visible with ${i + 2} tabs`).toBeLessThanOrEqual(state.listRight + 1);
        expect(anchored, 'the button does not return inline once anchored').toBe(false);
      } else {
        anchored = true;
        expect(state.prev, `anchored + follows the right chevron (${i + 2} tabs)`).toBe('image-tabs-scroll-right');
        expect(state.next, `anchored + precedes the tab list button (${i + 2} tabs)`).toBe('image-tabs-list-btn');
      }
    }
    expect(anchored, 'the strip overflowed and the button anchored').toBe(true);

    // Closing tabs frees space again: the button comes back with the tabs.
    while (await page.evaluate(() => window.CVWorkspace.model.tabs.length) > 1) {
      await page.evaluate(() => {
        const model = window.CVWorkspace.model;
        return window.CVWorkspace.closeTabs([model.tabs[model.tabs.length - 1].id]);
      });
    }
    await expect.poll(() => page.evaluate(() => document.getElementById('image-tabs-open').parentElement.id))
      .toBe('image-tab-list');
    expect(await placement()).toMatchObject({ parent: 'image-tab-list', lastChild: true, afterLastTab: true });

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('dragging a tab reorders the strip', async () => {
  const ctx = await launchCyberViewer((dataDir) => {
    const folder = path.join(dataDir, 'drag-folder');
    fs.mkdirSync(folder, { recursive: true });
    for (const name of ['a.png', 'b.png', 'c.png']) {
      fs.writeFileSync(path.join(folder, name), Buffer.from(MINIMAL_PNG_BASE64, 'base64'));
    }
    return {
      app: {
        language: 'en',
        onboardingDone: true,
        checkUpdatesOnStartup: false,
        toggleHotkey: 'disabled',
        closeChoiceMade: true,
        closeToTray: false,
        contextMenuEnabled: false,
        restoreSession: false,
        recentFolders: [folder]
      }
    };
  });
  try {
    const { page, dataDir, pageErrors } = ctx;
    await openRecentFolder(page, path.join(dataDir, 'drag-folder'), 'a.png');
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(1);
    // Add two more tabs so the strip has something to reorder.
    await page.evaluate(() => Promise.all([window.CVWorkspace.openWelcomeTab(), window.CVWorkspace.openWelcomeTab()]));
    await expect.poll(() => page.evaluate(() => window.CVWorkspace.model.tabs.length)).toBe(3);
    await expect.poll(() => page.evaluate(() => !window.CVWorkspace.busy)).toBe(true);

    const order = () => page.evaluate(() => window.CVWorkspace.model.tabs.map(tab => tab.id));
    const before = await order();
    const points = await page.locator('#image-tab-list .image-tab-shell').evaluateAll(nodes => nodes.slice(0, 2).map(node => {
      const r = node.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }));
    await page.mouse.move(points[0].x, points[0].y);
    await page.mouse.down();
    await page.mouse.move(points[1].x + 40, points[1].y, { steps: 12 });
    await page.mouse.up();

    await expect.poll(async () => (await order()).indexOf(before[0])).toBeGreaterThan(0);
    const after = await order();
    expect(after).toHaveLength(before.length);
    expect([...after].sort()).toEqual([...before].sort());

    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});
