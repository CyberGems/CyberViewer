'use strict';

const { defineConfig } = require('@playwright/test');

// Dedicated configuration for the desktop lifecycle suite.
//
// It is kept apart from playwright.config.js on purpose: that file runs the
// interaction/UI suite in e2e/, while this one launches, kills and relaunches
// the real application several times per test. Separate output folders keep one
// report from overwriting the other in CI.
module.exports = defineConfig({
  testDir: './tests/e2e',
  timeout: 180_000,
  expect: {
    timeout: 15_000
  },
  // The app owns a single resident process and a single profile per launch,
  // and its tray/taskbar integration is machine-wide, so tests never overlap.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-desktop' }]],
  outputDir: 'test-results-desktop'
});
