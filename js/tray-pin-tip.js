'use strict';

// Standalone tray pin tip renderer (loaded in tray-pin-tip.html).
// State arrives from main.js via tray-pin-preload.js; strings come from the
// shared 'tray' namespace via CVI18n so no inline dictionary lives here.

const titleEl = document.getElementById('title');
const bodyPrefixEl = document.getElementById('bodyPrefix');
const bodySuffixEl = document.getElementById('bodySuffix');
const errorBannerEl = document.getElementById('errorBanner');
const dontShowRowEl = document.getElementById('dontShowRow');
const dontShowInputEl = document.getElementById('dontShowInput');
const dontShowTextEl = document.getElementById('dontShowText');
const gotItBtn = document.getElementById('gotIt');
const openSettingsBtn = document.getElementById('openSettings');
const gotItLabel = document.getElementById('gotItLabel');
const openSettingsLabel = document.getElementById('openSettingsLabel');
const closeBtn = document.getElementById('close');
const cardEl = document.querySelector('.card');

let isAutomatic = true;
let busy = false;
let resizeRaf = null;

function getApi() {
  return window.trayPinTip || null;
}

function t(key) {
  return window.CVI18n.t(key, undefined, 'tray');
}

function normalizeTheme(theme) {
  return ['cyberviewer', 'gray', 'light'].includes(theme) ? theme : 'cyberviewer';
}

function hexToRgbString(hex) {
  const clean = String(hex || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return '0, 212, 255';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

function applyThemeAndAccent(themeName, accentRaw) {
  const root = document.documentElement;
  const boot = window.CVThemeBoot;
  const tip = window.CVTrayPinTip;
  const theme = normalizeTheme(themeName);
  const accent = boot ? boot.normalizeAccent(accentRaw) : '#00d4ff';

  root.setAttribute('data-theme', theme);
  const effectiveAccent = theme === 'light' && boot ? boot.lightAccentBase(accent) : accent;
  const effectiveRgb = theme === 'light' && boot ? boot.lightAccentBaseRgb(accent) : hexToRgbString(accent);
  const accentInk = theme === 'light' && boot ? boot.lightAccentInk(accent) : accent;

  root.style.setProperty('--cyber-accent', effectiveAccent);
  root.style.setProperty('--cyber-accent-rgb', effectiveRgb);
  root.style.setProperty('--cyber-accent-ink', accentInk);
  root.style.setProperty('--cyber-color-scheme', theme === 'light' ? 'light' : 'dark');

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? 'light' : 'dark');

  if (boot && typeof boot.applyBrandTokens === 'function') {
    boot.applyBrandTokens(root, accent, theme);
  }

  const primaryFill = tip ? tip.withReadableWhiteText(effectiveAccent) : '#0e7490';
  root.style.setProperty('--pin-primary-fill', primaryFill);
}

function measureAndResize() {
  const api = getApi();
  if (!api || !api.resize || !cardEl) return;
  if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = null;
    const padY = window.CVTrayPinTip ? window.CVTrayPinTip.TRAY_PIN_TIP_PAD_Y : 36;
    const height = Math.ceil(cardEl.getBoundingClientRect().height) + padY;
    if (height > 0) api.resize(height);
  });
}

function applyState(state = {}) {
  const lang = window.CVI18n.setLanguage(state.lang || 'en');
  document.documentElement.lang = window.CVI18n.htmlLang();
  isAutomatic = state.automatic !== false;

  applyThemeAndAccent(state.theme, state.accent);

  titleEl.textContent = t('pinTipTitle');
  bodyPrefixEl.textContent = t('pinTipBodyPrefix');
  bodySuffixEl.textContent = t('pinTipBodySuffix');
  dontShowTextEl.textContent = t('pinTipDontShow');
  gotItLabel.textContent = t('pinTipGotIt');
  openSettingsLabel.textContent = t('pinTipOpenSettings');
  closeBtn.setAttribute('aria-label', t('pinTipClose'));

  if (errorBannerEl) {
    errorBannerEl.hidden = true;
    errorBannerEl.textContent = '';
  }

  if (dontShowRowEl) dontShowRowEl.hidden = !isAutomatic;
  if (dontShowInputEl) dontShowInputEl.checked = isAutomatic;

  void lang;
  measureAndResize();
}

function readDontShow() {
  return Boolean(isAutomatic && dontShowInputEl && dontShowInputEl.checked);
}

function showError() {
  if (!errorBannerEl) return;
  errorBannerEl.textContent = t('pinTipOpenError');
  errorBannerEl.hidden = false;
  measureAndResize();
}

function handleDismiss() {
  const api = getApi();
  if (api && api.dismiss) void api.dismiss(readDontShow());
}

async function handleOpenSettings() {
  if (busy) return;
  const api = getApi();
  if (!api || !api.openSettings) return;
  busy = true;
  openSettingsBtn.disabled = true;
  try {
    const result = await api.openSettings(readDontShow());
    if (result && result.success === false) {
      showError();
    }
  } catch (_) {
    showError();
  } finally {
    busy = false;
    openSettingsBtn.disabled = false;
  }
}

gotItBtn.addEventListener('click', handleDismiss);
closeBtn.addEventListener('click', handleDismiss);
openSettingsBtn.addEventListener('click', () => { void handleOpenSettings(); });

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    handleDismiss();
  }
});

document.addEventListener('contextmenu', (event) => event.preventDefault());

// The keyframes start when the stage mounts. Hold the stage until the app icon
// is decoded so the first run never animates an empty slot while it loads.
function warmAnimationIcon() {
  const stage = document.querySelector('.tray-pin-anim-stage');
  if (!stage) return;
  let settled = false;
  const markReady = () => {
    if (settled) return;
    settled = true;
    stage.classList.add('is-ready');
  };
  const image = new Image();
  image.onload = markReady;
  image.onerror = markReady;
  image.src = 'assets/icon.png';
  if (typeof image.decode === 'function') {
    image.decode().then(markReady).catch(() => { /* onload/onerror still settle */ });
  }
  setTimeout(markReady, 1500);
}
warmAnimationIcon();

if (typeof ResizeObserver === 'function' && cardEl) {
  const observer = new ResizeObserver(() => measureAndResize());
  observer.observe(cardEl);
}

const api = getApi();
if (api && api.onState) {
  api.onState((state) => applyState(state));
}

if (api && api.requestState) {
  api.requestState();
} else {
  applyState({ lang: 'en', automatic: true });
}
