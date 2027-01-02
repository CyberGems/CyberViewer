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
const stageEl = document.querySelector('.tray-pin-anim-stage');

let isAutomatic = true;
let busy = false;
let resizeRaf = null;

/** Arrow tip inside the cursor SVG viewBox (18x22) and the hold offset: how
    far the tip sits above-left of the icon centre while the pointer carries it. */
const CURSOR_TIP = { x: 2.2, y: 1.8, viewW: 18, viewH: 22 };
const CURSOR_HOLD = { x: -6, y: -5 };

/** Read the real boxes (with the choreography parked at its first frame) and
    feed the drop and pointer targets to the keyframes through CSS variables,
    so the dragged icon lands on the open slot centre and each click lands on
    its target even when the font or the taskbar layout moves the items. */
function measureChoreography() {
  if (!stageEl) return;
  const slotTarget = stageEl.querySelector('.tray-pin-anim-slot-target');
  const chevron = stageEl.querySelector('.tray-pin-anim-chevron');
  const drag = stageEl.querySelector('.tray-pin-anim-drag');
  const cursor = stageEl.querySelector('.tray-pin-anim-cursor');
  if (!slotTarget || !chevron || !drag || !cursor) return;

  const tracks = typeof stageEl.getAnimations === 'function'
    ? stageEl.getAnimations({ subtree: true })
    : [];
  const parked = tracks
    .filter((track) => typeof track.currentTime === 'number')
    .map((track) => ({ track, at: track.currentTime }));
  for (const item of parked) {
    try {
      // Only move the clock. pause()/play() overrides the CSS
      // animation-play-state, so the choreography stays frozen after is-ready.
      item.track.currentTime = 0;
    } catch (error) { /* keep the unfinished frame */ }
  }

  try {
    const stageBox = stageEl.getBoundingClientRect();
    const originX = stageBox.left + stageEl.clientLeft;
    const originY = stageBox.top + stageEl.clientTop;
    const slotBox = slotTarget.getBoundingClientRect();
    const chevronBox = chevron.getBoundingClientRect();
    // At width 0 the slot keeps its right edge where the open slot ends,
    // and the chevron is back beside it (the closed position).
    const slotCenter = {
      x: slotBox.right - originX - 12,
      y: slotBox.top - originY + slotBox.height / 2
    };
    const chevronCenter = {
      x: chevronBox.left - originX + chevronBox.width / 2,
      y: chevronBox.top - originY + chevronBox.height / 2
    };
    const dragCenter = {
      x: drag.offsetLeft + drag.offsetWidth / 2,
      y: drag.offsetTop + drag.offsetHeight / 2
    };
    const cursorBox = {
      x: cursor.offsetLeft,
      y: cursor.offsetTop,
      w: cursor.offsetWidth,
      h: cursor.offsetHeight
    };
    const glyph = Math.min(cursorBox.w / CURSOR_TIP.viewW, cursorBox.h / CURSOR_TIP.viewH);
    const tip = {
      x: cursorBox.x + (cursorBox.w - CURSOR_TIP.viewW * glyph) / 2 + CURSOR_TIP.x * glyph,
      y: cursorBox.y + (cursorBox.h - CURSOR_TIP.viewH * glyph) / 2 + CURSOR_TIP.y * glyph
    };
    const round = (value) => Math.round(value * 100) / 100;
    const set = (name, point) => {
      stageEl.style.setProperty('--cv-anim-' + name + '-x', round(point.x) + 'px');
      stageEl.style.setProperty('--cv-anim-' + name + '-y', round(point.y) + 'px');
    };
    const aim = (target) => ({
      x: target.x + CURSOR_HOLD.x - tip.x,
      y: target.y + CURSOR_HOLD.y - tip.y
    });
    set('drag-end', { x: slotCenter.x - dragCenter.x, y: slotCenter.y - dragCenter.y });
    set('cursor-chev', { x: chevronCenter.x - tip.x, y: chevronCenter.y - tip.y });
    set('cursor-pick', aim(dragCenter));
    set('cursor-drop', aim(slotCenter));
  } finally {
    for (const item of parked) {
      try {
        item.track.currentTime = item.at;
      } catch (error) { /* restore the best state we can */ }
    }
  }
}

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
  if (!stageEl) return;
  let settled = false;
  const markReady = () => {
    if (settled) return;
    settled = true;
    measureChoreography();
    stageEl.classList.add('is-ready');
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
if (stageEl && typeof ResizeObserver === 'function') {
  const stageObserver = new ResizeObserver(() => measureChoreography());
  stageObserver.observe(stageEl);
}
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => measureChoreography()).catch(() => {});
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
