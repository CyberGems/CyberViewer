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
        fs.rmSync(dataDir, { recursive: true, force: true });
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

    await page.locator('#onboarding-accent-grid .color-opt[data-color="#ff2d78"]').click();
    await expect(async () => {
      const val = await page.evaluate(() => document.documentElement.style.getPropertyValue('--cyber-accent').trim());
      expect(val).toBe('#ff2d78');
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
