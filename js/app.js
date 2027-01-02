
// ── Media / format helpers (from js/media-helpers.js) ──
/* exported clearViewer, mergeNeighbors, ttBind, cropSelectionSnapshot, setCyberTooltipRows */
const CVMedia = (typeof window !== 'undefined' && window.CVMedia) ? window.CVMedia : {};
// Folder ordering rules (js/folder-sort.js). The fallback keeps the app on the
// default name order if the module failed to load.
const CVFolderSort = (typeof window !== 'undefined' && window.CVFolderSort) ? window.CVFolderSort : {
  normalizeKey: value => (value === 'modified' || value === 'created' || value === 'size' || value === 'type' ? value : 'name'),
  normalizeDir: value => (value === 'desc' ? 'desc' : 'asc'),
  sortItems: items => (Array.isArray(items) ? items.slice() : [])
};
// The global show/hide chord lives in lib/hotkey.js, shared with the main
// process and the tray popup. The fallback keeps the window alive if the
// module is missing, the same way the CVMedia shims above behave.
const CVHotkey = (typeof window !== 'undefined' && window.CVHotkey) ? window.CVHotkey : {};
const DEFAULT_HOTKEY = CVHotkey.DEFAULT_HOTKEY || 'Alt+Shift+V';
const mediaUrl = CVMedia.mediaUrl || function () { return ''; };
const canvasExport = CVMedia.canvasExport || function (c, p) { return { buffer: '', filePath: p }; };
const formatBytes = CVMedia.formatBytes || function () { return '-'; };
const buildCssFilter = CVMedia.buildCssFilter || function () { return 'none'; };
const isIdentityAdjust = CVMedia.isIdentityAdjust || function () { return true; };
const buildAdjustPreviewFilter = CVMedia.buildAdjustPreviewFilter || function (opts) {
  const o = opts || {};
  if (!o.enabled || o.compareOriginal || isIdentityAdjust(o.controls)) return o.originalFilter || '';
  return buildCssFilter(o.controls, { blurScale: 1 });
};
const mimeFromPath = CVMedia.mimeFromPath || function () { return ''; };
const formatAspectRatio = CVMedia.formatAspectRatio || function () { return '-'; };
const formatMegapixels = CVMedia.formatMegapixels || function () { return '-'; };
const formatLikelyHasAlpha = CVMedia.formatLikelyHasAlpha || function () { return false; };
const screenCaptureZoom = CVMedia.screenCaptureZoom || function (dpr) {
  const scale = Number(dpr);
  return Number.isFinite(scale) && scale > 0 ? 1 / scale : 1;
};

function syncCurrentIndex(idx) {
  state.currentIdx = idx;
  state.current = idx;
}

// ── BASE CONSTANTS & ELECTRON BRIDGE ──
const isElectron = (typeof window.electronAPI !== 'undefined');
const $ = id => document.getElementById(id);

function setCyberTooltip(el, text) {
  if (typeof el === 'string') el = $(el);
  if (!el) return;
  delete el.__cyberTooltipRows;
  el.setAttribute('data-tooltip', text);
  el.removeAttribute('title');
  el.classList.add('cyber-tooltip');
  applyHudHotkeyBadge(el);
}

function setCyberTooltipRows(el, rows) {
  if (typeof el === 'string') el = $(el);
  if (!el) return;
  const prepared = (Array.isArray(rows) ? rows : [])
    .filter(row => row && String(row.text ?? '').trim())
    .map(row => ({ icon: row.icon || '', text: String(row.text ?? '') }));
  if (!prepared.length) {
    delete el.__cyberTooltipRows;
    el.removeAttribute('data-tooltip');
    el.removeAttribute('title');
    el.classList.remove('cyber-tooltip', 'tt-portaled');
    if (ttAnchor === el) ttHide();
    return;
  }
  el.__cyberTooltipRows = prepared;
  el.setAttribute('data-tooltip', prepared.map(row => row.text).join('\n'));
  el.removeAttribute('title');
  el.classList.add('cyber-tooltip', 'tt-portaled');
  if (ttAnchor === el) ttShow(el);
}

/**
 * Action-bar buttons show their shortcut as the same <kbd> badge the title bar
 * uses, instead of a parenthesized suffix inside the label. The hint is split
 * off the localized text ("Fit to Window (F)") so both languages keep a single
 * string and the badge is never stale.
 */
function applyHudHotkeyBadge(el) {
  if (!el.closest || !el.closest('#kbd-hint')) return;
  const match = (el.getAttribute('data-tooltip') || '').match(/^(.+?)\s*\(([A-Za-z0-9+]{1,16})\)$/);
  if (!match) return;
  el.dataset.tooltip = match[1];
  el.dataset.tooltipKbd = match[2];
  el.classList.add('tt-hotkey');
  if (el.dataset.ttBound) return;
  el.dataset.ttBound = '1';
  ttBind(el);
}

const overflowTooltipObservers = new WeakMap();
function setCyberTooltipWhenTruncated(el, text, measureEl = el, { portaled = false } = {}) {
  if (typeof el === 'string') el = $(el);
  if (typeof measureEl === 'string') measureEl = $(measureEl);
  if (!el || !measureEl) return;
  el.dataset.tooltipCandidate = text == null ? '' : String(text);
  const refresh = () => {
    const fullText = el.dataset.tooltipCandidate;
    if (fullText && measureEl.clientWidth > 0 && measureEl.scrollWidth > measureEl.clientWidth + 1) {
      if (portaled) setCyberTooltipRows(el, [{ text: fullText }]);
      else setCyberTooltip(el, fullText);
    } else if (portaled) {
      setCyberTooltipRows(el, []);
    } else {
      el.removeAttribute('data-tooltip');
      el.removeAttribute('title');
      el.classList.remove('cyber-tooltip');
    }
  };
  if (typeof ResizeObserver === 'function' && !overflowTooltipObservers.has(measureEl)) {
    const observer = new ResizeObserver(refresh);
    observer.observe(measureEl);
    overflowTooltipObservers.set(measureEl, observer);
  }
  requestAnimationFrame(refresh);
}

// ── TITLEBAR TOOLTIPS WITH HOTKEY BADGES (CyberNotes pattern) ──
// The CSS tooltips (attr(data-tooltip)) cannot render a chip badge inside the
// bubble, so the title bar uses a portaled card: same look as CyberNotes,
// showing a <kbd> badge whenever data-tooltip-kbd is present. Text comes from
// data-tooltip (dynamic) or from the data-i18n-tt key (localized).
const TT_SHOW_DELAY_MS = 250;
// Restoring from the taskbar makes Chromium re-fire mouseover under the
// stationary cursor, which would reshow the tooltip of the button that
// minimized the window. The pointer guard below holds suppression until it moves.
let ttRestoreSuppressUntil = 0;
let restorePointerPending = false;
const TT_VIEWPORT_MARGIN = 8;
const TT_GAP = 8;
let ttCard = null;
let ttAnchor = null;
let ttShowTimer = null;

function ttTextFor(el) {
  if (el.dataset.tooltip) return el.dataset.tooltip;
  const key = el.dataset.i18nTt;
  if (key) {
    return CVI18n.t(key);
  }
  return '';
}

/** Keep the card suppressed while the anchor's own menu/popover is open. */
function ttSuppressedWhileOpen(el) {
  if (el.id === 'btn-shortcuts') {
    const popover = $('shortcuts-popover');
    return !!(popover && !popover.hidden);
  }
  if (el.id === 'btn-menu') return el.classList.contains('open');
  return false;
}

function ttPositionCard() {
  if (!ttCard || !ttAnchor) return;
  const rect = ttAnchor.getBoundingClientRect();
  // The card keeps the left of the previous show, and a fixed element is laid
  // out as shrink-to-fit against the room that is left on its right. Near the
  // window border that wrapped the label mid-word ("Maximiza / r") and then
  // pushed the card over the edge. Park it on the left margin before measuring
  // so it can take its natural width, then clamp it into the window below.
  ttCard.style.left = `${TT_VIEWPORT_MARGIN}px`;
  ttCard.style.top = '0px';
  const card = ttCard.getBoundingClientRect();
  // Native YouTube content paints above the renderer. Keep help in the dock.
  const side = ttAnchor.closest('#youtube-footer') ? 'left' : ttAnchor.dataset.tooltipSide;
  if (side === 'right' || side === 'left') {
    let placeRight = side === 'right';
    if (placeRight && rect.right + TT_GAP + card.width > window.innerWidth - TT_VIEWPORT_MARGIN) placeRight = false;
    if (!placeRight && rect.left - TT_GAP - card.width < TT_VIEWPORT_MARGIN) placeRight = true;
    const left = placeRight ? rect.right + TT_GAP : rect.left - TT_GAP - card.width;
    const top = Math.max(TT_VIEWPORT_MARGIN, Math.min(rect.top + rect.height / 2 - card.height / 2,
      window.innerHeight - card.height - TT_VIEWPORT_MARGIN));
    const arrowY = Math.max(12, Math.min(rect.top + rect.height / 2 - top, card.height - 12));
    ttCard.classList.toggle('is-side-right', placeRight);
    ttCard.classList.toggle('is-side-left', !placeRight);
    ttCard.classList.remove('is-above');
    ttCard.style.left = `${Math.round(left)}px`;
    ttCard.style.top = `${Math.round(top)}px`;
    ttCard.style.setProperty('--tt-arrow-y', `${Math.round(arrowY)}px`);
    return;
  }
  ttCard.classList.remove('is-side-right', 'is-side-left');
  let left = rect.left + rect.width / 2 - card.width / 2;
  left = Math.max(TT_VIEWPORT_MARGIN, Math.min(left, window.innerWidth - card.width - TT_VIEWPORT_MARGIN));
  // Anchors in the lower half (action bar, status bar) open their card upward so
  // it never covers the status bar; the arrow follows to the opposite edge.
  const above = rect.top > window.innerHeight / 2 && rect.top - TT_GAP - card.height >= TT_VIEWPORT_MARGIN;
  const top = above ? rect.top - TT_GAP - card.height : rect.bottom + TT_GAP;
  const arrowX = Math.max(12, Math.min(rect.left + rect.width / 2 - left, card.width - 12));
  ttCard.classList.toggle('is-above', above);
  ttCard.style.left = `${Math.round(left)}px`;
  ttCard.style.top = `${Math.round(top)}px`;
  ttCard.style.setProperty('--tt-arrow-x', `${Math.round(arrowX)}px`);
}

/** Each whitespace- or slash-separated token in data-tooltip-kbd gets its own
 *  kbd badge ("← ↑ Backspace" renders three chips); combos like "Ctrl+Shift+O"
 *  contain no spaces, so they stay a single chip. */
function ttRenderRows(rows) {
  const list = document.createElement('div');
  list.className = 'tt-rows';
  for (const row of rows) {
    const line = document.createElement('div');
    line.className = 'tt-row';
    line.dataset.tooltipIcon = row.icon;
    const icon = document.createElement('span');
    icon.className = 'tt-row-icon';
    icon.setAttribute('aria-hidden', 'true');
    if (row.icon === 'sidebar-dot') {
      const dot = document.createElement('span');
      dot.className = 'tt-row-dot';
      icon.append(dot);
    } else {
      const glyph = iconSvg(row.icon);
      if (glyph) icon.append(glyph);
      else icon.hidden = true;
    }
    const label = document.createElement('span');
    label.className = 'tt-label';
    label.textContent = row.text;
    line.append(icon, label);
    list.append(line);
  }
  return list;
}

function ttRenderContent(el, text) {
  ttCard.replaceChildren();
  const rows = el.__cyberTooltipRows;
  ttCard.classList.toggle('is-rich', Array.isArray(rows) && rows.length > 0);
  if (rows?.length) {
    ttCard.append(ttRenderRows(rows));
  } else {
    const label = document.createElement('span');
    label.className = 'tt-label';
    label.textContent = text;
    ttCard.append(label);
  }
  ttRenderKbd(el.dataset.tooltipKbd);
}

function ttRenderKbd(kbdText) {
  ttCard.querySelectorAll('.tooltip-shortcut-key').forEach(key => key.remove());
  const tokens = (kbdText || '').split(/\s*\/\s*|\s+/).filter(Boolean);
  for (const token of tokens) {
    const kbd = document.createElement('kbd');
    kbd.className = 'tooltip-shortcut-key';
    kbd.textContent = token;
    ttCard.appendChild(kbd);
  }
}

function ttShow(el) {
  if (restorePointerPending) return;
  if (Date.now() < ttRestoreSuppressUntil) return;
  // Every portaled tooltip honors the global disable setting.
  if (document.body.classList.contains('no-tooltips')) return;
  if (ttSuppressedWhileOpen(el)) return;
  if ((el.id === 'btn-rot-l' || el.id === 'btn-rot-r') && $('pending-actions')?.classList.contains('visible')) return;
  const text = ttTextFor(el);
  if (!text) return;
  if (!ttCard) {
    ttCard = document.createElement('div');
    ttCard.id = 'titlebar-tooltip';
    ttCard.setAttribute('role', 'tooltip');
    ttCard.hidden = true;
    document.body.appendChild(ttCard);
  }
  ttAnchor = el;
  ttRenderContent(el, text);
  ttCard.hidden = false;
  ttPositionCard();
  requestAnimationFrame(() => {
    if (ttAnchor === el && ttCard) ttCard.classList.add('is-visible');
  });
}

function ttHide() {
  clearTimeout(ttShowTimer);
  ttShowTimer = null;
  ttAnchor = null;
  if (ttCard) {
    ttCard.classList.remove('is-visible');
    ttCard.hidden = true;
  }
}

function ttBind(el) {
  if (!el) return;
  el.addEventListener('mouseenter', () => {
    clearTimeout(ttShowTimer);
    ttShowTimer = setTimeout(() => ttShow(el), TT_SHOW_DELAY_MS);
  });
  el.addEventListener('mouseleave', ttHide);
  el.addEventListener('focus', () => ttShow(el));
  el.addEventListener('blur', ttHide);
  el.addEventListener('click', ttHide);
}

// Hide on scroll/wheel, window blur and tab hide, like the CyberNotes tooltip.
['wheel', 'scroll'].forEach(type => window.addEventListener(type, ttHide, true));
window.addEventListener('blur', ttHide);
document.addEventListener('visibilitychange', () => { if (document.hidden) ttHide(); });

// Bind controls that use the shared tooltip. Labels update via data-tooltip / data-i18n-tt.
['logo-trigger', 'titlebar-update-btn', 'btn-toggle-favs', 'btn-shortcuts',
  'btn-config', 'btn-menu', 'btn-about', 'win-min', 'win-max', 'win-close',
  'btn-prev', 'btn-next', 'video-play', 'video-mute', 'video-back', 'video-forward',
  'video-speed', 'video-more', 'video-fit', 'video-fullscreen', 'video-sound',
  'video-prev', 'video-next', 'video-loop', 'video-auto-advance', 'audio-equalizer-toggle',
  'audio-visualizer-toggle',
  'youtube-previous', 'youtube-next', 'youtube-loop', 'youtube-copy', 'youtube-browser', 'youtube-fullscreen',
  'audio-name-btn', 'audio-tags', 'audio-cover-btn',
  'btn-welcome-recents-collapse', 'btn-welcome-recents-expand'
].forEach(id => ttBind($(id)));

const ZOOM_MIN = 0.05;
const ZOOM_MAX = 20;
const PRELOAD_RANGE = 1;
/** Idle window after zoom/pan/nav before folder thumb scanning resumes. */
const SCAN_PAUSE_GRACE_MS = 3000;

// ── ELEMENTS ──
const app        = $('app');
const sidebar    = $('sidebar');
const viewerWrap = $('viewer-wrap');
const canvasL    = $('canvas-layer');
const mainImg    = $('main-img');
const spinner    = $('spinner');
const dropZone   = $('drop-zone');
const fileInput  = $('file-input');
const btnOpen    = $('btn-open');
const btnConfig  = $('btn-config');
const btnAbout   = $('btn-about');

// ── STATE ──
let thumbObserver = null;
/** Coalesce concurrent loadThumb IPC for the same index */
const thumbLoadInflight = new Map();
const state = {
  images: [],          // {file, url, w, h, loaded}
  currentIdx: -1,
  current: -1,
  viewMode: 'auto',     // initial contain, then 'fit', 'original', or 'custom'
  selectedViewMode: 'auto', // navigation starts contained until the user selects Fit / 1:1
  zoom: 1,
  panX: 0,
  panY: 0,
  dragging: false,
  dragStartX: 0,
  dragStartY: 0,
  panStartX: 0,
  panStartY: 0,
  transitioning: false,
  /** True between a tab activation and its load finishing: show the spinner, not the welcome banner. */
  viewerLoading: false,
  sidebarOpen: false,
  toolbarOpen: true,
  /** Monotonic token bumped per open so stale folder scans never merge. */
  openSeq: 0,
  scanInProgress: false,
  /** Resolves when the current main image has been displayed (or failed) */
  mainImageReady: Promise.resolve(),
  /** True after the active main image finished loading for this index */
  mainImageReadyIdx: -1,
  preloadCache: new Map(),
  currentRotation: 0,
  visualRotation: 0,
  hasChanges: false,
  videoTime: 0,
  videoSubtitle: 'off',
  youtubeIndex: 0,
  youtubeVideoId: '',
  isCropping: false,
  isGhost: false,
  zoomTimer: null,
  lastCanvasInteraction: 0,
  showingFavs: false,
  settings: { 
    app: { 
      sidebarOpen: false,
      showWelcomeRecents: true,
      statusbarVisible: true,
      closeToTray: false,
      closeChoiceMade: false,
      onboardingDone: true,
      closeImageOnTray: true,
      trayRecentImages: true,
      showSuiteRecommendations: true,
      autoStart: false, 
      accentColor: '#00d4ff',
      appearanceTheme: 'cyberviewer',
      modalOverlayOpacity: 84,
      language: 'en',
      favorites: [],
      animateGifs: true,
      autoSaveRotation: false,
      compactSidebarCards: false,
      folderSortBy: 'name',
      folderSortDir: 'asc',
      sidebarStatePerTab: true,
      showShortcutGuide: true,
      checkUpdatesOnStartup: true,
      // Toast once per version; badge stays until update is applied
      updateNotify: {
        lastNotifiedAvailable: null,
        lastNotifiedDownloaded: null
      },
      // Bottom action bar (kbd-hint); collapsible like sidebar
      toolbarOpen: true,
      // Transparency grid behind alpha pixels: auto | checker-dark | checker-light | solid
      alphaBackground: 'auto',
      imageOutline: false,
      recentFiles: [],
      recentFolders: [],
      recentLabels: {},
      // Slideshow
      slideshowIntervalMs: 3000,
      slideshowLoop: true,
      slideshowEnterFullscreen: true,
      restoreSession: false,
      videoAutoplay: true,
      mediaAutoAdvance: true,
      keepMediaPausedOnTabReturn: true,
      showTabMediaIcons: true,
      reuseOpenPath: false,
      videoLoop: false,
      videoVolume: 1,
      videoMuted: false,
      audioEqualizer: window.CVAudioEngine.defaults(),
      audioVisualizer: window.CVAudioVisualSettings.defaults(),
      showFileName: true,
      navZoomMode: 'reset'
    }
  },
  // Runtime slideshow (not persisted)
  slideshowActive: false,
  slideshowPlaying: false,
  slideshowTimer: null,
  slideshowEnteredFs: false
};

/** Max entries in File → Recent images / folders (balance usefulness vs menu height). */
const RECENT_MAX = 10;
/** Max entries for right-click menus and tray menu. */
const RECENT_CTX_MAX = 10;

// UI strings come from the shared runtime: js/i18n.js over the catalogs in
// i18n/locales (generated into i18n/ui.js). Nothing here reads a raw catalog.
const CVI18n = window.CVI18n;
window.CVVideo.initialize();
window.CVAudioEqualizer.initialize();
if (isElectron) window.CVYouTube.initialize();
const TRAY_PIN_REMINDER_KEY = 'cyberviewer_tray_pin_reminder_dismissed';
let pendingTrayPinReminder = false;
const TITLEBAR_HELP_URLS = Object.freeze({
  github: 'https://github.com/CyberGems/CyberViewer',
  docs: 'https://github.com/CyberGems/CyberViewer/wiki',
  faq: 'https://github.com/CyberGems/CyberViewer/wiki/FAQ',
  changelog: 'https://github.com/CyberGems/CyberViewer/blob/main/CHANGELOG.md',
  issues: 'https://github.com/CyberGems/CyberViewer/issues',
  website: 'https://cybergems.org',
  donate: 'https://github.com/CyberGems/CyberViewer#%EF%B8%8F-donate'
});

function openTitlebarHelpLink(destination) {
  const url = TITLEBAR_HELP_URLS[destination];
  if (!url) return;
  if (isElectron && window.electronAPI && typeof window.electronAPI.openExternal === 'function') {
    Promise.resolve(window.electronAPI.openExternal(url)).catch((error) => {
      console.error('Failed to open CyberViewer Help link:', error);
    });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
// ── MENU ICONS ──
// Maps i18n keys → icon name. Shared by the static burger menu
// (decorated from each label's data-i18n) and the dynamic context menus
// (resolved from the rendered label text via LABEL_TO_ICON below).
const MENU_ICON_BY_I18N = {
  menu_file: 'file', menu_edit: 'edit', menu_view: 'eye', menu_go: 'compass',
  github_star: 'star', menu_help: 'help-circle', menu_help_pin: 'pin', menu_help_docs: 'book-open',
  menu_help_faq: 'help-circle', menu_help_changelog: 'tag', menu_help_website: 'gem',
  menu_help_shortcuts: 'keyboard', menu_help_report_issue: 'bug', about_copy_diagnostics: 'clipboard-copy',
  menu_help_donate: 'heart', menu_prefs: 'gear', menu_about: 'info', menu_help_about: 'info',
  menu_updates: 'download', menu_help_check_updates: 'download',
  menu_open: 'image', menu_open_folder: 'folder', menu_recent: 'clock', youtube_open: 'play',
  menu_recent_folders: 'folder', menu_paste: 'clipboard', menu_close_image: 'close',
  tabs_reopen: 'restore',
  menu_show: 'folder-open', menu_open_containing_folder: 'folder-open', menu_save: 'save', menu_copy: 'copy',
  menu_copy_path: 'link', menu_copy_file_path: 'copy', menu_copy_file_name: 'file', menu_save_as: 'save',
  video_play: 'play', video_pause: 'pause', tabs_open_new: 'tab-new',
  menu_print: 'printer', menu_export_pdf: 'download',
  menu_props: 'info', menu_trash: 'trash', menu_quit: 'quit',
  menu_close_app: 'x',
  menu_rotate_l: 'rotate-ccw', menu_rotate_r: 'rotate-cw', menu_crop: 'crop',
  menu_resize: 'resize', menu_adjust: 'sliders', menu_flip_h: 'flip-h',
  menu_flip_v: 'flip-v', menu_fit: 'fit', menu_original: 'square',
  menu_fullscreen: 'fullscreen', menu_slideshow: 'presentation', menu_slideshow_loop: 'loop',
  menu_slideshow_interval: 'clock', menu_sidebar: 'panel-left',
  menu_slideshow_start: 'play', menu_slideshow_pause: 'pause', menu_slideshow_resume: 'play', menu_slideshow_stop: 'stop', menu_slideshow_exit: 'quit',
  menu_toolbar: 'panel-bottom', menu_show_hints: 'keyboard',
  menu_alpha_bg: 'grid', menu_next: 'next', menu_prev: 'prev',
  menu_favorite: 'star', menu_favs_view: 'star', menu_favs_close: 'star',
  menu_favorites: 'star', menu_favorite_add: 'star', menu_favorite_remove: 'star',
  menu_go_start: 'skip-start', menu_go_end: 'skip-end',
  menu_maximize: 'maximize', menu_autohide_nav: 'eye-off',
  menu_set_wallpaper: 'monitor',
  wallpaper_style_fill: 'maximize', wallpaper_style_fit: 'fit',
  wallpaper_style_center: 'square', wallpaper_style_span: 'layout',
  config: 'gear', about: 'info',
  favorite_add: 'star', favorite_remove: 'star'
};

// SVG markup (inner) for each icon name. Rendered as stroke icons that
// inherit currentColor, matching the existing burger-button style.
const MENU_ICONS = {
  'monitor': '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  'file': '<path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M14 3v5h5"/>',
  'image': '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-4.5-4.5L7 19"/>',
  'video': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  'audio': '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  'youtube': '<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/>',
  'folder': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'folder-open': '<path d="M4 4h5l2 2h7a2 2 0 0 1 2 2v2H4z"/><path d="M3 9h18l-2 9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  'clock': '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  'clipboard': '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/>',
  'close': '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>',
  'save': '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8V3"/><path d="M7 15h10v6H7z"/>',
  'copy': '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 0-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  'undo': '<path d="M9 7 4 12l5 5M4 12h9a6 6 0 0 1 6 6"/>',
  'redo': '<path d="m15 7 5 5-5 5M20 12h-9a6 6 0 0 0-6 6"/>',
  'cut': '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8.6 8.4 11 11M8.6 15.6l11-11"/>',
  'paste': '<path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M8 12h8M8 16h6"/>',
  'select-all': '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 3"/><path d="m8 12 3 3 5-6"/>',
  'tab-new': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18"/><path d="M12 11v6"/><path d="M9 14h6"/>',
  'flag': '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5z"/>',
  'tab-duplicate': '<path d="M7.5 19H4.5A2.5 2.5 0 0 1 2 16.5v-9A2.5 2.5 0 0 1 4.5 5H7.5"/><rect x="10" y="5" width="12" height="14" rx="2.5" fill="currentColor"/>',
  'search': '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  'link': '<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/>',
  'info': '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
  'help-circle': '<circle cx="12" cy="12" r="9"/><path d="M9.2 9a3 3 0 0 1 5.6 1c0 2-3 2.5-3 4"/><path d="M12 18h.01"/>',
  'alert': '<path d="M10.3 4.3 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  'pin': '<path d="M8 3h8l-1 5 3 3v2H6v-2l3-3z"/><path d="M12 13v8"/>',
  'trash': '<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  'quit': '<path d="M18.4 6.6a9 9 0 1 1-12.8 0"/><path d="M12 3v9"/>',
  'x': '<path d="M18 6L6 18M6 6l12 12"/>',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 2-4.6"/><path d="M3 4v5h5"/>',
  'restore': '<path d="M3 12a9 9 0 1 0 2-4.6"/><path d="M3 4v5h5"/>',
  'rotate-cw': '<path d="M21 12a9 9 0 1 1-2-4.6"/><path d="M21 4v5h-5"/>',
  'crop': '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
  'resize': '<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>',
  'sliders': '<path d="M4 9h16"/><path d="M4 15h16"/><path d="M8 5v8"/><path d="M16 11v8"/>',
  'flip-h': '<path d="M12 4v16"/><path d="M9 9l-4 3 4 3"/><path d="M15 9l4 3-4 3"/>',
  'flip-v': '<path d="M4 12h16"/><path d="M9 9l3-4 3 4"/><path d="M9 15l3 4 3-4"/>',
  'fit': '<path d="M4 4h6M4 4v6M20 4h-6M20 4v6M4 20h6M4 20v-6M20 20h-6M20 20v-6"/>',
  'square': '<rect x="5" y="5" width="14" height="14" rx="1"/>',
  'fullscreen': '<path d="M9 4H4v5M4 4l5 5M15 4h5v5M20 4l-5 5M4 15v5h5M4 20l5-5M15 20h5v-5M20 20l-5-5"/>',
  'play': '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M10 9l6 3-6 3z"/>',
  'presentation': '<rect x="6" y="5" width="15" height="15" rx="2"/><path d="M6 8H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1"/><path d="M12 10v5l4-2.5-4-2.5z" fill="currentColor" stroke="none"/>',
  'loop': '<path d="M17 2l4 4-4 4"/><path d="M3 6h18"/><path d="M7 22l-4-4 4-4"/><path d="M21 18H3"/>',
  'panel-left': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  'panel-bottom': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 15h18"/>',
  'keyboard': '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M12 10h.01M17 10h.01M8 14h8"/>',
  'grid': '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>',
  'layout': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>',
  'next': '<path d="M9 6l6 6-6 6"/>',
  'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  'sparkles': '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  'external-link': '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  'skip-forward': '<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>',
  'prev': '<path d="M15 6l-6 6 6 6"/>',
  'star': '<path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.9-5.2-2.7-5.2 2.7 1-5.9-4.3-4.1 5.9-.9z"/>',
  'settings': '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1l2.1-2.1M17 7l2.1-2.1"/>',
  'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>',
  'printer': '<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v7H6z"/>',
  'edit': '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  'eye': '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M3 3l18 18"/><path d="M10.6 10.6a3 3 0 0 0 4.2 4.2"/><path d="M9.9 5.1A9 9 0 0 1 12 5c5 0 9 4 9 7a13 13 0 0 1-1.7 2.8"/><path d="M6.1 6.1A13 13 0 0 0 3 12c0 1.5 3.4 7 9 7a9 9 0 0 0 3-.5"/>',
  'compass': '<circle cx="12" cy="12" r="9"/><path d="M16 8l-2 6-6 2 2-6z"/>',
  'skip-start': '<path d="M19 5L9 12l10 7z"/><path d="M5 5v14"/>',
  'skip-end': '<path d="M5 5l10 7-10 7z"/><path d="M19 5v14"/>',
  'maximize': '<path d="M8 4H6a2 2 0 0 0-2 2v2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M16 20h2a2 2 0 0 0 2-2v-2"/>',
  'pause': '<rect x="8" y="5" width="3" height="14" rx="1"/><rect x="13" y="5" width="3" height="14" rx="1"/>',
  'stop': '<path d="M8 3H16L21 8V16L16 21H8L3 16V8Z"/>',
  'globe': '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  'book-open': '<path d="M2 4v16a2 2 0 0 0 2 2h6a2 2 0 0 1 2 2V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/><path d="M22 4v16a2 2 0 0 1-2 2h-6a2 2 0 0 0-2 2V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2z"/>',
  'heart': '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
  'github': '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  'circle-dot': '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5.5"/>',
  'gem': '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  'bug': '<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/>',
  'clipboard-copy': '<path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/><path d="M16 4h2a2 2 0 0 1 2 2v4"/><path d="M21 14H11"/><path d="m15 10-4 4 4 4"/>',
  'check': '<path d="M20 6 9 17l-5-5"/>',
  'tag': '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z"/><circle cx="7" cy="7" r="1"/>'
}

// Glyph (Unicode/emoji) icons rendered as a styled <span>, complementing the
// SVG catalog above. A few items whose best visual is a symbol (e.g. the gear
// used for the Settings/Preferences entry) match the configuration modal
// header. iconSvg()/iconHtml() branch on this map before the SVG path catalog.
const MENU_GLYPHS = {
  'gear': '&#9881;&#xFE0E;'
};

function glyphIconClass(danger) {
  return 'menu-ico menu-ico-glyph' + (danger ? ' menu-ico-danger' : '');
};

// Label text (any language) → icon name, built once at load. Counts and
// trailing parentheticals are stripped so "Restaurar ocultos (3)" still
// resolves to the base entry.
const LABEL_TO_ICON = (() => {
  const map = {};
  // Every shipped language contributes its label spellings, so a label in any
  // of them resolves to the same icon.
  (CVI18n.languages ? CVI18n.languages.CODES : ['en']).forEach(code => {
    const t = CVI18n.packFor(code);
    Object.keys(MENU_ICON_BY_I18N).forEach(k => {
      const v = t[k];
      if (v) map[normalizeMenuLabel(v)] = MENU_ICON_BY_I18N[k];
    });
  });
  return map;
})();

function normalizeMenuLabel(s) {
  return String(s).replace(/\s*\([^)]*\)\s*$/, '').trim();
}

function iconNameForLabel(label) {
  if (!label) return null;
  return LABEL_TO_ICON[normalizeMenuLabel(label)] || null;
}

function iconNameForItem(item) {
  if (item.icon) return item.icon;
  return iconNameForLabel(item.label);
}

function iconSvg(name, danger) {
  const glyph = name && MENU_GLYPHS[name];
  if (glyph) {
    const span = document.createElement('span');
    span.className = glyphIconClass(danger);
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = glyph;
    return span;
  }
  const inner = name && MENU_ICONS[name];
  if (!inner) return null;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'menu-ico' + (danger ? ' menu-ico-danger' : ''));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = inner;
  return svg;
}

function iconHtml(name, danger) {
  const glyph = name && MENU_GLYPHS[name];
  if (glyph) {
    return '<span class="' + glyphIconClass(danger) + '" aria-hidden="true">' + glyph + '</span>';
  }
  const inner = name && MENU_ICONS[name];
  if (!inner) return '';
  return '<svg class="menu-ico' + (danger ? ' menu-ico-danger' : '') +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
}

// Resolve the icon element for a dynamic context-menu item.
function iconForItem(item) {
  const name = iconNameForItem(item);
  if (!name) return null;
  return iconSvg(name, item.danger || name === 'quit');
}

async function nativeMenuIconForItem(item) {
  const svg = iconForItem(item);
  if (!svg || svg.namespaceURI !== 'http://www.w3.org/2000/svg') return null;
  const swatch = document.createElement('span');
  swatch.style.color = 'var(--cyber-accent-ink)';
  document.body.appendChild(swatch);
  const color = getComputedStyle(swatch).color;
  swatch.remove();
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('color', color);
  svg.setAttribute('stroke', color);
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.outerHTML);
  try { await image.decode(); } catch (error) {
    console.error('Unable to render native menu icon:', error);
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  canvas.getContext('2d').drawImage(image, 0, 0, 16, 16);
  return canvas.toDataURL('image/png');
}

function isCloseToTrayEnabled() {
  return !!(state.settings && state.settings.app && state.settings.app.closeToTray);
}

/** Close-window menu: hide to tray → Close + X; otherwise Exit + power icon. */
function windowCloseMenuSpec() {
  if (isCloseToTrayEnabled()) {
    return { key: 'menu_close_app', icon: 'x', danger: false };
  }
  return { key: 'menu_quit', icon: 'quit', danger: true };
}

function syncWindowCloseMenuItem() {
  const btn = document.querySelector('#main-menu [data-action="quit"]');
  if (!btn) return;
  const spec = windowCloseMenuSpec();
  btn.classList.toggle('danger', spec.danger);
  const lbl = btn.querySelector('.menu-label');
  if (lbl) {
    lbl.dataset.i18n = spec.key;
    const t = CVI18n.t(spec.key);
    if (t) lbl.textContent = t;
  }
  const oldIco = btn.querySelector(':scope > .menu-ico');
  if (oldIco) oldIco.remove();
  const svg = iconSvg(spec.icon, spec.danger);
  if (svg) {
    btn.insertBefore(svg, btn.querySelector(':scope > .menu-check') || lbl);
  }
}

// Decorate the static burger menu items and categories with leading icons,
// derived from each label's data-i18n key. Idempotent → safe to call once.
function decorateMenuIcons(root) {
  if (!root) return;
  root.querySelectorAll('.menu-cat > .menu-label, .menu-item > .menu-label').forEach(lbl => {
    const host = lbl.parentNode;
    if (!host || host.querySelector(':scope > .menu-ico')) return;
    const name = MENU_ICON_BY_I18N[lbl.dataset.i18n];
    if (!name) return;
    const danger = host.classList.contains('danger') || lbl.dataset.i18n === 'menu_quit';
    const svg = iconSvg(name, danger);
    if (svg) host.insertBefore(svg, host.querySelector(':scope > .menu-check') || lbl);
  });
}
// Decorate modal icon slots with SVG icons so modal surfaces share the same
// visual language as the menus. Reuses the shared MENU_ICONS catalog (single
// source of truth). Idempotent (innerHTML reset on each call).
function decorateModalHeaderIcons() {
  document.querySelectorAll('[data-modal-icon]').forEach(slot => {
    const html = iconHtml(slot.dataset.modalIcon);
    if (html) slot.innerHTML = html;
  });
}
decorateModalHeaderIcons();
// Reuse the same shared icon catalog as the menus and tabs for the Home
// screen buttons, so their glyphs stay identical to the rest of the app.
function decorateButtonIcons(root = document) {
  root.querySelectorAll('[data-button-icon]').forEach(slot => {
    if (slot.querySelector('.menu-ico')) return;
    const icon = iconSvg(slot.dataset.buttonIcon);
    if (icon) slot.append(icon);
  });
}
decorateButtonIcons();

/**
 * Re-apply the active language across the static markup.
 *
 * The runtime already knows the language, so this only re-walks the DOM. The
 * `lang` argument is kept because callers inside a language change pass the new
 * code before settings settle; it is forwarded to the module localizers.
 */
function updateLanguage(lang = CVI18n.language()) {
  const pack = CVI18n.pack();
  window.CVYouTube.localize();
  document.documentElement.lang = CVI18n.htmlLang();
  window.CVAudioEqualizer.localize();
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.dataset.i18n;
    const value = pack[key];
    if (value !== undefined) {
      if (String(value).includes('<')) {
        el.innerHTML = value;
      } else {
        el.textContent = value;
      }
    }
  });
  window.CVConfigSelects.sync();
  window.CVMp3TagEditor?.localize();

  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.dataset.i18nTitle;
    if (pack[key] !== undefined) {
      setCyberTooltip(el, pack[key]);
    }
  });

  document.querySelectorAll('[data-i18n-aria]').forEach(el => {
    const key = el.dataset.i18nAria;
    if (pack[key] !== undefined) {
      el.setAttribute('aria-label', pack[key]);
    }
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.dataset.i18nPlaceholder;
    if (pack[key] !== undefined) {
      el.setAttribute('placeholder', pack[key]);
    }
  });

  document.querySelectorAll('[data-i18n-tooltip]').forEach(el => {
    const key = el.dataset.i18nTooltip;
    if (pack[key] !== undefined) {
      el.setAttribute('data-tooltip', pack[key]);
    }
  });

  document.querySelectorAll('[data-i18n-tt]').forEach(el => {
    const key = el.dataset.i18nTt;
    if (pack[key] !== undefined) {
      el.setAttribute('data-tooltip', pack[key]);
    }
  });

  document.querySelectorAll('[data-i18n-alt]').forEach(el => {
    const key = el.dataset.i18nAlt;
    if (pack[key] !== undefined) {
      el.setAttribute('alt', pack[key]);
    }
  });
  // Dynamic media labels swap with play/ghost state, so they run after the
  // static hooks and win over the static fullscreen and fit labels.
  window.CVVideo.localize();
  if (typeof syncFavoritesToggleButtonState === 'function') {
    syncFavoritesToggleButtonState(lang);
  }
  if (typeof updateSidebarFolderHeader === 'function') {
    updateSidebarFolderHeader();
  }
  if (typeof syncFolderSortControls === 'function') {
    syncFolderSortControls();
  }
  if (typeof syncSidebarHandleTooltip === 'function') {
    syncSidebarHandleTooltip();
  }
  if (typeof syncWindowCloseMenuItem === 'function') {
    syncWindowCloseMenuItem();
  }
  if (typeof syncFilenameDisplays === 'function') {
    syncFilenameDisplays();
  }
  if (typeof window.__cvSyncTitleBarUpdateButton === 'function') {
    window.__cvSyncTitleBarUpdateButton();
  }
  window.CVWorkspace.render();
  renderCacheSizes();
  if (typeof syncOnboardingLanguageUi === 'function') {
    syncOnboardingLanguageUi();
  }
  refreshConfigSearch();
  if (typeof applyShortcutsSearch === 'function') applyShortcutsSearch();
  if (document.body.classList.contains('image-error')) setImageError(state.images[state.current]);
}

// Native drag regions do not reliably deliver mouse events to the renderer.
let titlebarTooltipPoll = null;
let titlebarTooltipPolling = false;
let titlebarTooltipHoverSince = 0;
let titlebarTooltipPending = false;
let titlebarTooltipLastProbe = 0;
// Poll slowly while the pointer is elsewhere and quickly once it is over the
// title bar, so the steady state costs a third of the IPC round-trips.
const TITLEBAR_POLL_HOVER_MS = 100;
const TITLEBAR_POLL_IDLE_MS = 300;

function updateTitlebarTooltipFromPointer(pointer) {
  const title = $('titlebar-filename');
  const rect = title?.getBoundingClientRect();
  // The title bar is a native drag region, so the cursor can hover it while the
  // window is not focused (clicking a background window to focus it also drags
  // it). Requiring focus left the card unreachable whenever the pointer arrived
  // before the focus did, so only the pointer position and visibility matter.
  const inside = title?.dataset.tooltip && pointer && pointer.visible !== false && rect && !document.hidden &&
    !document.body.classList.contains('no-tooltips') && !document.body.classList.contains('ghost-mode') &&
    pointer.x >= rect.left && pointer.x < rect.right &&
    pointer.y >= rect.top && pointer.y < rect.bottom;
  if (!inside) {
    titlebarTooltipHoverSince = 0;
    if (ttAnchor === title) ttHide();
    return false;
  }
  if (!titlebarTooltipHoverSince) titlebarTooltipHoverSince = Date.now();
  if (Date.now() - titlebarTooltipHoverSince >= TT_SHOW_DELAY_MS && ttAnchor !== title) ttShow(title);
  return true;
}

function stopTitlebarTooltipMonitor() {
  titlebarTooltipPolling = false;
  if (titlebarTooltipPoll) clearTimeout(titlebarTooltipPoll);
  titlebarTooltipPoll = null;
  titlebarTooltipHoverSince = 0;
  if (ttAnchor === $('titlebar-filename')) ttHide();
}

async function probeTitlebarTooltip() {
  titlebarTooltipPoll = null;
  if (!titlebarTooltipPolling) return;
  // A pending probe skips this tick, but a probe that never settles (a
  // dropped IPC reply) must not retire the poll for good: after a grace
  // period the next tick runs anyway.
  if (titlebarTooltipPending && Date.now() - titlebarTooltipLastProbe < 1000) {
    titlebarTooltipPoll = setTimeout(probeTitlebarTooltip, TITLEBAR_POLL_HOVER_MS);
    return;
  }
  titlebarTooltipPending = true;
  titlebarTooltipLastProbe = Date.now();
  let inside = false;
  try {
    const pointer = document.hidden ? null : await window.electronAPI.getPointerInWindow();
    inside = updateTitlebarTooltipFromPointer(pointer);
  } catch (error) {
    stopTitlebarTooltipMonitor();
    console.error('Title tooltip pointer check failed:', error);
    return;
  } finally {
    titlebarTooltipPending = false;
  }
  if (titlebarTooltipPolling) {
    titlebarTooltipPoll = setTimeout(probeTitlebarTooltip, inside ? TITLEBAR_POLL_HOVER_MS : TITLEBAR_POLL_IDLE_MS);
  }
}

// The title bar is a native drag region, so hover events never reach the
// renderer; a cheap pointer poll keeps this tooltip working there. Shown for
// any named file: the card carries the full path, and a name that does not fit
// reads complete without opening Properties.
function syncTitlebarFilenameTooltip() {
  const title = $('titlebar-filename');
  if (!title) return;
  const label = title.dataset.fullPath || title.dataset.fullName || '';
  if (!label) {
    stopTitlebarTooltipMonitor();
    title.removeAttribute('data-tooltip');
    title.classList.remove('cyber-tooltip');
    return;
  }
  if (title.dataset.tooltip !== label) {
    titlebarTooltipHoverSince = 0;
    if (ttAnchor === title) ttHide();
  }
  setCyberTooltip(title, label);
  if (!titlebarTooltipPolling && isElectron && window.electronAPI.getPointerInWindow) {
    titlebarTooltipPolling = true;
    titlebarTooltipPoll = setTimeout(probeTitlebarTooltip, TITLEBAR_POLL_IDLE_MS);
  }
}

const titlebarFilenameBase = $('titlebar-filename')?.querySelector('.titlebar-filename-base');
if (titlebarFilenameBase && typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(syncTitlebarFilenameTooltip).observe(titlebarFilenameBase);
}

/** Keep the in-app title bar and fullscreen banner in sync with the active image. The native window title is handled by CVWorkspace.syncTitle(). */
function syncFilenameDisplays(image = state.images[state.current]) {
  const viewerFilename = $('viewer-filename');
  const titlebarFilename = $('titlebar-filename');
  const name = image && image.file ? image.file.name : '';
  const filePath = image && image.file ? image.file.path : '';

  if (viewerFilename) {
    viewerFilename.textContent = name || '';
    viewerFilename.removeAttribute('data-tooltip');
    viewerFilename.classList.remove('cyber-tooltip');
  }
  if (titlebarFilename) {
    const base = titlebarFilename.querySelector('.titlebar-filename-base');
    const extension = titlebarFilename.querySelector('.titlebar-filename-extension');
    const parts = window.CVYouTubeSource.isYouTube(image)
      ? { base: name, extension: '' } : splitFilenameExtension(name);
    if (base && extension) {
      base.textContent = parts.base;
      extension.textContent = parts.extension;
    } else {
      titlebarFilename.textContent = name || '';
    }
    titlebarFilename.dataset.empty = name ? 'false' : 'true';
    titlebarFilename.dataset.fullName = name || '';
    titlebarFilename.dataset.fullPath = filePath || name || '';
    syncTitlebarFilenameTooltip();
  }
  if (!filePath) return;

  if (viewerFilename) {
    setCyberTooltip(viewerFilename, filePath);
    viewerFilename.classList.add('tooltip-bottom');
  }
}

function shortcutsSearchHasQuery() {
  const input = $('shortcuts-search-input');
  return !!input && input.value.length > 0;
}

function shortcutsRowSearchText(row, list) {
  const keys = Array.from(row.querySelectorAll('dt kbd')).map(k => k.textContent || '');
  const heading = list.previousElementSibling?.classList?.contains('shortcuts-col-heading')
    ? list.previousElementSibling.textContent || ''
    : '';
  return [row.textContent || '', keys.join(' '), keys.map(k => k.trim()).join('+'), heading].join(' ');
}

function filterShortcutsList(list, query) {
  const heading = list.previousElementSibling?.classList?.contains('shortcuts-col-heading')
    ? list.previousElementSibling
    : null;
  let visible = 0;
  for (const row of Array.from(list.children)) {
    if (!row.matches('div')) continue;
    const search = window.CVShortcutsSearch;
    const matches = search ? search.matches(shortcutsRowSearchText(row, list), query) : true;
    row.hidden = !matches;
    if (matches) visible++;
  }
  list.hidden = visible === 0;
  if (heading) heading.hidden = visible === 0;
  return visible;
}

function filterShortcutsGrid(grid, query) {
  let total = 0;
  for (const col of Array.from(grid.children)) {
    if (!col.classList.contains('shortcuts-col')) continue;
    let colVisible = 0;
    for (const child of Array.from(col.children)) {
      if (child.classList.contains('shortcuts-sub')) {
        let subVisible = 0;
        for (const list of Array.from(child.querySelectorAll('.shortcuts-list'))) {
          subVisible += filterShortcutsList(list, query);
        }
        child.hidden = subVisible === 0;
        colVisible += subVisible;
      } else if (child.classList.contains('shortcuts-list')) {
        colVisible += filterShortcutsList(child, query);
      }
    }
    col.hidden = colVisible === 0;
    total += colVisible;
  }
  return total;
}

function applyShortcutsSearch() {
  const input = $('shortcuts-search-input');
  const clear = $('shortcuts-search-clear');
  const empty = $('shortcuts-search-empty');
  const popover = $('shortcuts-popover');
  if (!input || !popover) return;
  const query = input.value;
  const search = window.CVShortcutsSearch;
  const hasQuery = !!(search ? search.tokenize(query).length : query.trim());
  if (clear) clear.hidden = !query;
  const video = !!(window.CVVideo && window.CVVideo.active());
  const gridImage = $('shortcuts-grid-image');
  const gridVideo = $('shortcuts-grid-video');
  let activeMatches = 0;
  for (const [grid, isActive] of [[gridImage, !video], [gridVideo, video]]) {
    if (!grid) continue;
    const matches = filterShortcutsGrid(grid, query);
    if (isActive) activeMatches = matches;
    grid.hidden = !isActive || (hasQuery && matches === 0);
  }
  if (empty) empty.hidden = !(hasQuery && activeMatches === 0);
}

function clearShortcutsSearch({ focus = true } = {}) {
  const input = $('shortcuts-search-input');
  if (!input) return;
  input.value = '';
  applyShortcutsSearch();
  if (focus) input.focus();
}

function setShortcutsPopoverOpen(open) {
  const button = $('btn-shortcuts');
  const popover = $('shortcuts-popover');
  if (!button || !popover) return false;
  const next = !!open;
  popover.hidden = !next;
  button.classList.toggle('open', next);
  button.setAttribute('aria-expanded', String(next));
  if (next) {
    // Video mode gets its own shortcut sheet (playback + general).
    const video = window.CVVideo && window.CVVideo.active();
    const gridImage = $('shortcuts-grid-image');
    const gridVideo = $('shortcuts-grid-video');
    if (gridImage && gridVideo) {
      gridImage.hidden = video;
      gridVideo.hidden = !video;
    }
    button.blur();
    const modeBadge = $('shortcuts-popover-mode');
    if (modeBadge) {
      const audio = video && window.CVFormats?.isAudio?.(state.images[state.current]);
      const modeKey = !video ? 'shortcuts_mode_image' : (audio ? 'shortcuts_mode_audio' : 'shortcuts_mode_video');
      modeBadge.dataset.i18n = modeKey;
      modeBadge.textContent = CVI18n.t(modeKey);
    }
    applyShortcutsSearch();
  } else {
    const input = $('shortcuts-search-input');
    if (input && document.activeElement === input) input.blur();
    clearShortcutsSearch({ focus: false });
  }
  return next;
}

function closeShortcutsPopover() {
  const popover = $('shortcuts-popover');
  if (!popover || popover.hidden) return false;
  setShortcutsPopoverOpen(false);
  return true;
}

function closeImage() {
  const tab = window.CVWorkspace.model.active;
  if (tab) window.CVWorkspace.closeTabs([tab.id]);
}

function clearViewer(opts = {}) {
  // loading: a tab is about to load, so the viewer goes straight to the
  // spinner instead of flashing the welcome banner (see syncEmptyState).
  const loading = opts.loading === true;
  window.CVYouTube.unload();
  window.CVVideo.unload();
  if (typeof stopSlideshow === 'function') stopSlideshow({ silent: true });
  state.scanInProgress = false;
  if (state.resolveMainImage) state.resolveMainImage();
  mainImg.onload = null;
  mainImg.onerror = null;
  state.images.forEach(im => window.CVWorkspace.release(im));
  window.CVWorkspace.clearPreloads();
  thumbLoadInflight.clear();
  state.mainImageReady = Promise.resolve();
  state.mainImageReadyIdx = -1;
  state.images = [];
  state.viewerLoading = loading;
  state.transitioning = false;
  state.showingFavs = false;
  syncCurrentIndex(-1);
  state.viewMode = 'auto';
  state.selectedViewMode = 'auto';
  state.zoom = 1;
  state.panX = 0;
  state.panY = 0;
  state.currentRotation = 0; state.visualRotation = 0;
  state.hasChanges = false;
  exitCropMode(); // clears isCropping, cropState + overlay + body.crop-mode

  syncRotationState();
  updateHUDStates();

  dropZone.style.display = loading ? 'none' : 'flex';
  spinner.classList.toggle('active', loading);

  mainImg.src = '';
  mainImg.classList.remove('loaded', 'slide-in-left', 'slide-in-right', 'slide-out-left', 'slide-out-right');
  mainImg.removeAttribute('src');
  
  canvasL.style.transform = '';
  canvasL.style.transition = '';

  syncFilenameDisplays();

  buildSidebar();
  updateCounter();
  updateFileStats();

  state.openSeq++;
  updateThumbProgress(0, 0);

  const zoomPct = $('zoom-pct');
  if (zoomPct) zoomPct.textContent = '100%';
  const zoomSlider = $('zoom-slider');
  if (zoomSlider) zoomSlider.value = 500;

  updateFavButtonState();
  syncEmptyState();
}

// ── FILE HANDLING ──
const imageFileSync = window.CVImageFiles.create({
  getInfo: filePath => isElectron ? window.electronAPI.getFileInfo(filePath) : Promise.resolve(null),
  isTracked: image => !!image.file?.path && !window.CVFormats.isPlayable(image),
  isEdited: image => {
    const tab = window.CVWorkspace.model.tabs.find(item => item.image === image);
    return !image.file.path || !!tab?.view.hasChanges || window.CVWorkspace.historyPending(image) ||
      (window.CVWorkspace.model.active?.image === image && state.images[state.current] === image && state.hasChanges);
  },
  invalidate: image => window.CVWorkspace.invalidateExternal(image)
});
function checkImageFileChanges(image) { return imageFileSync.check(image); }

function loadFiles(files, initialIdx = 0, internal = false) {
  if (!internal) {
    const entries = Array.from(files).map(file => {
      const filePath = file.path || (isElectron && window.electronAPI.pathForFile ? window.electronAPI.pathForFile(file) : '');
      return filePath ? { name: file.name, path: filePath, size: file.size, type: file.type } : file;
    });
    const opened = window.CVWorkspace.openFiles(entries, initialIdx, { repositionReused: true });
    if (opened === false) showToast(CVI18n.t('toast_unsupported'), 'warning');
    return opened;
  }
  const loadSeq = state.openSeq;
  // Cancelar cualquier scan previo antes de reemplazar datos
  state.scanInProgress = false;
  if (state.showingFavs) {
    state.showingFavs = false;
    if (typeof syncFavoritesToggleButtonState === 'function') {
      syncFavoritesToggleButtonState();
    }
  }
  const imgs = Array.from(files).filter(window.CVFormats.isSupportedFile);

  if (!imgs.length) {
    console.warn('No supported media files were found.');
    return;
  }

  // Revoke old blob URLs; drop preload entries for the previous folder
  state.images.forEach(im => window.CVWorkspace.release(im));
  window.CVWorkspace.clearPreloads();
  thumbLoadInflight.clear();
  const firstPath = imgs[0] && imgs[0].path;
  const dir = firstPath ? folderDirFromPath(firstPath).toLowerCase() : '';
  const cachedFolder = dir ? folderScanCache.get(dir) : null;
  state.images = imgs.map(f => {
    const activeImage = window.CVWorkspace.model.active?.image;
    if (activeImage?.file === f) return activeImage;
    const p = f && f.path ? f.path.toLowerCase() : '';
    const cachedThumb = cachedFolder && p ? cachedFolder.thumbs.get(p) : null;
    return {
      file: f,
      url: null,
      thumbUrl: cachedThumb || null,
      w: 0,
      h: 0,
      loaded: false,
      // File API uses .size; scan-folder returns size on the plain object
      size: (f && (f.size || f.size === 0)) ? f.size : 0
    };
  });

  const pathsToAllow = state.images.filter(im => !window.CVYouTubeSource.isYouTube(im)).map(im => im.file && im.file.path).filter(Boolean);
  const finishLoad = () => {
    syncCurrentIndex(initialIdx);
    dropZone.style.display = 'none';
    state.viewerLoading = false;
    syncEmptyState();
    buildSidebar();
    // Main image first; thumbs after it paints (avoids large-folder decode thrash)
    showImage(initialIdx, null, true);
    // Kick the active thumb immediately with priority (does not wait for full paint)
    schedulePriorityThumb(initialIdx);
    const { done: doneCount, total: totalCount } = getFolderThumbStats();
    updateThumbProgress(doneCount, totalCount);
    const ready = state.mainImageReady || Promise.resolve();
    ready.then(() => {
      if (loadSeq === state.openSeq && (state.currentIdx === initialIdx || state.current === initialIdx)) {
        if (state.sidebarOpen && doneCount < totalCount) {
          startBackgroundScan();
        } else if (totalCount > 0 && doneCount >= totalCount) {
          updateThumbProgress(totalCount, totalCount);
        }
      }
    });
  };

  if (isElectron && pathsToAllow.length && window.electronAPI.registerPaths) {
    // The opener (open-file / dialog / folder-resolve) already allowlisted the parent
    // directory in main, so cvlocal can serve these paths immediately. Show the image
    // now and widen the allowlist for siblings in the background (non-blocking).
    finishLoad();
    window.electronAPI.registerPaths(pathsToAllow).catch(() => { /* ignore */ });
  } else {
    finishLoad();
  }
}

/**
 * Merge background-scanned siblings into the already-displayed single image WITHOUT
 * re-showing the main image. The opened image's entry object is reused by reference so
 * any in-flight mainImg.onload (from showImage) keeps mutating the live entry and the
 * already-decoded image is never fetched twice. Guards with openSeq so a stale scan
 * (e.g. the user opened another file meanwhile) never clobbers the current state.
 */
function getFolderThumbStats() {
  const total = Array.isArray(state.images) ? state.images.length : 0;
  if (total === 0) return { done: 0, total: 0 };
  let done = 0;
  for (let i = 0; i < total; i++) {
    const im = state.images[i];
    if (im && (im.thumbUrl || im.thumbFailed || !im.file?.path)) {
      done++;
    }
  }
  return { done, total };
}

const folderScanCache = new Map();
const MAX_FOLDER_SCAN_CACHE = 30;

function computeFolderSignature(files) {
  if (!Array.isArray(files) || files.length === 0) return '0:0';
  let totalBytes = 0;
  for (let i = 0; i < files.length; i++) {
    totalBytes += (files[i].size || 0);
  }
  const first = files[0].path || files[0].name || '';
  const last = files[files.length - 1].path || files[files.length - 1].name || '';
  return `${files.length}:${totalBytes}:${first}:${last}`;
}

function recordCachedThumb(filePath, thumbUrl) {
  if (!filePath || !thumbUrl) return;
  const dir = folderDirFromPath(filePath).toLowerCase();
  if (!dir) return;
  let entry = folderScanCache.get(dir);
  if (!entry) {
    entry = { signature: '', thumbs: new Map(), completed: false };
    folderScanCache.set(dir, entry);
    if (folderScanCache.size > MAX_FOLDER_SCAN_CACHE) {
      const oldestKey = folderScanCache.keys().next().value;
      folderScanCache.delete(oldestKey);
    }
  }
  entry.thumbs.set(filePath.toLowerCase(), thumbUrl);
}

// ── FOLDER SORT ORDER ──
// The folder scan keeps its raw order in the cache; every merge and every
// preference change applies this comparator, so switching the order on the fly
// never needs another scan or a reload of the active file.
let appliedFolderSort = '';
let appliedSidebarPreference;

function folderSortPrefs() {
  const app = (state.settings && state.settings.app) || {};
  return {
    key: CVFolderSort.normalizeKey(app.folderSortBy),
    dir: CVFolderSort.normalizeDir(app.folderSortDir)
  };
}

function sortFolderEntries(files) {
  const { key, dir } = folderSortPrefs();
  return CVFolderSort.sortItems(files, key, dir);
}

function sortFolderImages(images) {
  const { key, dir } = folderSortPrefs();
  return CVFolderSort.sortItems(images, key, dir, { toEntry: image => (image && image.file) || {} });
}

/** Mirror the stored folder order into both selects and the direction button. */
function syncFolderSortControls() {
  const { key, dir } = folderSortPrefs();
  for (const id of ['sidebar-sort-key', 'cfg-folder-sort']) {
    const select = $(id);
    if (select && select.value !== key) select.value = key;
  }
  const toggle = $('cfg-folder-sort-desc');
  if (toggle) toggle.checked = dir === 'desc';
  const button = $('btn-sort-dir');
  if (button) {
    const tip = CVI18n.t(dir === 'desc' ? 'folder_sort_desc_tip' : 'folder_sort_asc_tip');
    button.dataset.dir = dir;
    button.setAttribute('aria-pressed', String(dir === 'desc'));
    button.setAttribute('aria-label', tip);
    setCyberTooltip(button, tip);
  }
  if (window.CVConfigSelects) window.CVConfigSelects.sync();
}

/** Reorder the open folder in place, keeping the current file selected. */
function applyFolderSort() {
  if (state.showingFavs) return false;
  const list = state.images;
  if (!Array.isArray(list) || list.length < 2) return false;
  const sorted = sortFolderImages(list);
  if (sorted.every((image, index) => image === list[index])) return false;
  const current = list[state.current] || list[state.currentIdx] || null;
  state.images = sorted;
  const nextIdx = current ? sorted.indexOf(current) : -1;
  if (nextIdx >= 0) {
    syncCurrentIndex(nextIdx);
    if (state.mainImageReadyIdx >= 0) state.mainImageReadyIdx = nextIdx;
  }
  buildSidebar();
  updateSidebarActive();
  updateCounter();
  updateFileStats();
  if (nextIdx >= 0) schedulePriorityThumb(nextIdx);
  if (window.CVVideo && window.CVVideo.active()) window.CVVideo.sync();
  return true;
}

/** Persist a folder order change and apply it to the folder on screen. */
function setFolderSort(next = {}) {
  const app = ensureAppSettings();
  const prefs = folderSortPrefs();
  const key = next.key !== undefined ? CVFolderSort.normalizeKey(next.key) : prefs.key;
  const dir = next.dir !== undefined ? CVFolderSort.normalizeDir(next.dir) : prefs.dir;
  if (app.folderSortBy === key && app.folderSortDir === dir) {
    syncFolderSortControls();
    return;
  }
  app.folderSortBy = key;
  app.folderSortDir = dir;
  appliedFolderSort = `${key}:${dir}`;
  syncFolderSortControls();
  persistAppSettings();
  applyFolderSort();
}

function mergeNeighbors(neighbors, filePath, seq) {
  if (!Array.isArray(neighbors) || !neighbors.length) return;

  const files = neighbors.map(p => {
    const name = p.path.split(/[\\/]/).pop();
    return { name, path: p.path, size: p.size, mtimeMs: p.mtimeMs, birthtimeMs: p.birthtimeMs, type: '' };
  });

  const norm = String(filePath).toLowerCase();
  if (!files.some(f => f.path.toLowerCase() === norm)) return; // opened file no longer in folder — keep provisional view

  // Reuse the live entry for the opened image so the in-flight onload closure still
  // updates the same object (loaded/w/h land on the entry that ends up in state.images).
  const cur = state.images[state.currentIdx];
  const keepLoaded = !!cur && !!cur.file && cur.file.path &&
    cur.file.path.toLowerCase() === norm;

  const dir = folderDirFromPath(filePath).toLowerCase();
  // Signature stays on the scan order so changing the sort never resets the
  // thumbnail cache for the folder.
  const sig = computeFolderSignature(files);
  let cachedFolder = folderScanCache.get(dir);
  if (!cachedFolder) {
    cachedFolder = { signature: sig, thumbs: new Map(), completed: false };
    folderScanCache.set(dir, cachedFolder);
  } else if (cachedFolder.signature !== sig) {
    cachedFolder.signature = sig;
    cachedFolder.completed = false;
  }

  const ordered = sortFolderEntries(files);
  const targetIdx = ordered.findIndex(f => f.path.toLowerCase() === norm);

  state.images = ordered.map(f => {
    const pLower = f.path ? f.path.toLowerCase() : '';
    const cachedThumb = cachedFolder.thumbs.get(pLower) || null;
    if (keepLoaded && pLower === norm) {
      cur.file = f;            // now carries the real on-disk size from the scan
      cur.size = (f.size || f.size === 0) ? f.size : cur.size;
      if (!cur.thumbUrl && cachedThumb) cur.thumbUrl = cachedThumb;
      return cur;             // same object the provisional showImage closure captured
    }
    return {
      file: f,
      url: null,
      thumbUrl: cachedThumb,
      w: 0,
      h: 0,
      loaded: false,
      size: (f.size || f.size === 0) ? f.size : 0
    };
  });

  syncCurrentIndex(targetIdx);
  buildSidebar();
  updateSidebarActive();
  updateCounter();
  updateFileStats();
  schedulePriorityThumb(targetIdx);
  if (window.CVVideo && window.CVVideo.active()) window.CVVideo.sync();

  const { done: doneCount, total: totalCount } = getFolderThumbStats();
  updateThumbProgress(doneCount, totalCount);

  // finishLoad skipped its background thumb scan (currentIdx != initialIdx after merge),
  // so kick it here for the now-complete neighbor list.
  const ready = state.mainImageReady || Promise.resolve();
  ready.then(() => {
    if (seq === state.openSeq && state.currentIdx === targetIdx && state.sidebarOpen) {
      if (doneCount < totalCount) {
        startBackgroundScan();
      } else {
        cachedFolder.completed = true;
        updateThumbProgress(totalCount, totalCount);
      }
    }
  }).catch(() => { /* ignore */ });
}

function getRecentFiles() {
  const list = state.settings && state.settings.app && state.settings.app.recentFiles;
  return Array.isArray(list) ? list : [];
}

function getRecentFolders() {
  const list = state.settings && state.settings.app && state.settings.app.recentFolders;
  return Array.isArray(list) ? list : [];
}

function fileNameFromPath(filePath) {
  if (!filePath) return '';
  const parts = String(filePath).replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function recentIsYouTube(entry) {
  return !!(window.CVYouTubeSource && window.CVYouTubeSource.isYouTube(entry));
}

function recentEntryKey(entry) {
  const value = String(entry || '');
  // YouTube video IDs are case-sensitive; filesystem paths are not.
  return recentIsYouTube(value) ? value : value.toLowerCase();
}

function getRecentLabels() {
  const labels = state.settings && state.settings.app && state.settings.app.recentLabels;
  return labels && typeof labels === 'object' && !Array.isArray(labels) ? labels : {};
}

function recentEntryName(entry) {
  if (recentIsYouTube(entry)) {
    const label = getRecentLabels()[entry];
    if (typeof label === 'string' && label.trim()) return label;
    const source = window.CVYouTubeSource.from(entry);
    return CVI18n.t(source?.playlistId ? 'props_youtube_playlist' : 'props_youtube_video');
  }
  return fileNameFromPath(entry);
}

function recentEntryIcon(entry) {
  if (recentIsYouTube(entry)) return 'youtube';
  const formats = window.CVFormats || {};
  return formats.isAudio?.(entry) ? 'audio' : formats.isVideo?.(entry) ? 'video' : 'image';
}

// ── WELCOME SCREEN: COLLAPSIBLE RECENT FILES ──
let welcomeRecentsCollapsed = false;
try {
  welcomeRecentsCollapsed = window.localStorage.getItem('cv_welcome_recents_collapsed') === 'true';
} catch (_) { welcomeRecentsCollapsed = false; }
let welcomeRecentsSignature = '';
const recentThumbUrls = new Map();
const recentThumbPending = new Map();
const recentThumbNodes = new Map();
let recentThumbsSignature = null;

function syncRecentThumbCache(entries) {
  const keys = entries.map(entry => recentEntryKey(entry));
  const active = new Set(keys);
  for (const key of [...recentThumbUrls.keys()]) {
    if (!active.has(key)) recentThumbUrls.delete(key);
  }
  for (const key of [...recentThumbPending.keys()]) {
    if (!active.has(key)) recentThumbPending.delete(key);
  }
  const signature = keys.join('\n');
  if (signature === recentThumbsSignature) return;
  recentThumbsSignature = signature;
  if (isElectron && window.electronAPI?.syncRecentThumbs) {
    Promise.resolve(window.electronAPI.syncRecentThumbs(entries)).catch(() => {});
  }
}

function applyRecentThumb(entryPath, key, url) {
  const iconWrap = recentThumbNodes.get(key);
  if (!iconWrap) return;
  if (!url) {
    iconWrap.classList.remove('has-thumb');
    iconWrap.querySelector('.welcome-recents-thumb')?.remove();
    return;
  }
  let img = iconWrap.querySelector('.welcome-recents-thumb');
  if (!img) {
    img = document.createElement('img');
    img.className = 'welcome-recents-thumb';
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.addEventListener('load', () => {
      if (img.isConnected && img.naturalWidth > 0) iconWrap.classList.add('has-thumb');
    });
    img.addEventListener('error', () => {
      recentThumbUrls.set(key, '');
      img.remove();
      iconWrap.classList.remove('has-thumb');
    });
    iconWrap.append(img);
  }
  if (img.getAttribute('src') !== url) img.src = url;
  else if (img.complete && img.naturalWidth > 0) iconWrap.classList.add('has-thumb');
}

function hydrateRecentThumbs(entries) {
  if (!isElectron || !window.electronAPI?.getRecentThumbnail) return;
  if (!document.body.classList.contains('empty-state') || welcomeRecentsCollapsed) return;
  const active = new Set(entries.map(entry => recentEntryKey(entry)));
  for (const entryPath of entries) {
    const key = recentEntryKey(entryPath);
    const cached = recentThumbUrls.get(key);
    if (cached !== undefined) {
      if (cached) applyRecentThumb(entryPath, key, cached);
      continue;
    }
    if (recentThumbPending.has(key)) continue;
    const request = Promise.resolve().then(() => window.electronAPI.getRecentThumbnail(entryPath)).then(url => {
      if (recentThumbPending.get(key) !== request) return;
      recentThumbPending.delete(key);
      if (!active.has(key)) return;
      if (typeof url === 'string' && url) {
        recentThumbUrls.set(key, url);
        applyRecentThumb(entryPath, key, url);
      } else {
        recentThumbUrls.set(key, '');
      }
    }).catch(() => {
      if (recentThumbPending.get(key) === request) {
        recentThumbPending.delete(key);
        recentThumbUrls.set(key, '');
      }
    });
    recentThumbPending.set(key, request);
  }
}

function resetRecentThumbnailCache() {
  recentThumbUrls.clear();
  recentThumbPending.clear();
  recentThumbNodes.clear();
  welcomeRecentsSignature = '';
  renderWelcomeRecents();
}

function setWelcomeRecentsCollapsed(collapsed) {
  welcomeRecentsCollapsed = !!collapsed;
  try {
    window.localStorage.setItem('cv_welcome_recents_collapsed', String(welcomeRecentsCollapsed));
  } catch (_) { /* optional persistence */ }
  welcomeRecentsSignature = '';
  renderWelcomeRecents();
}

let welcomeRecentsTab = 'files';
// Which list is waiting for its inline clear confirmation ('files' or 'closed').
let welcomeRecentsPendingClear = null;

/** Closed tabs, most recently closed first, with their model index. */
function closedTabEntries() {
  const closed = window.CVWorkspace?.model?.closed || [];
  return closed.map((tab, index) => ({ tab, index })).reverse();
}

function closedTabPath(tab) {
  return tab?.image?.file?.path || '';
}

function closedTabName(tab) {
  return tab?.image?.file?.name || fileNameFromPath(closedTabPath(tab));
}

function welcomeRecentsEmptyItem(text) {
  const item = document.createElement('li');
  item.className = 'welcome-recents-empty';
  item.textContent = text;
  return item;
}

/** Trailing row that empties the list it belongs to, without touching the other.
 *  The first click asks inline, matching the tab switcher's close-all check. */
function welcomeRecentsClearItem(kind, onClear) {
  const item = document.createElement('li');
  item.className = 'welcome-recents-clear';
  if (welcomeRecentsPendingClear === kind) {
    const confirm = document.createElement('div');
    confirm.className = 'welcome-recents-clear-confirm';
    const question = document.createElement('span');
    question.className = 'welcome-recents-clear-question';
    question.textContent = CVI18n.t('welcome_recents_clear_confirm');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'welcome-recents-clear-btn is-cancel';
    cancel.textContent = CVI18n.t('config_cancel');
    cancel.addEventListener('click', () => {
      welcomeRecentsPendingClear = null;
      renderWelcomeRecents();
    });
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'welcome-recents-clear-btn is-confirm';
    confirmBtn.textContent = CVI18n.t('welcome_recents_clear');
    confirmBtn.addEventListener('click', () => {
      welcomeRecentsPendingClear = null;
      onClear();
    });
    confirm.append(question, cancel, confirmBtn);
    item.append(confirm);
    return item;
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'welcome-recents-clear-btn';
  // Same trash glyph as the rest of the app, in the neutral row color.
  const icon = iconSvg('trash');
  if (icon) {
    icon.classList.add('welcome-recents-clear-icon');
    button.append(icon);
  }
  const label = document.createElement('span');
  label.textContent = CVI18n.t('welcome_recents_clear');
  button.append(label);
  button.addEventListener('click', () => {
    welcomeRecentsPendingClear = kind;
    renderWelcomeRecents();
  });
  item.append(button);
  return item;
}

function renderRecentFileEntries(list, entries) {
  const fragment = document.createDocumentFragment();
  if (!entries.length) fragment.append(welcomeRecentsEmptyItem(CVI18n.t('menu_recent_empty')));
  for (const entryPath of entries) {
    const entry = document.createElement('li');
    entry.className = 'welcome-recents-entry';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'welcome-recents-item';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'welcome-recents-item-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    const iconName = recentEntryIcon(entryPath);
    iconWrap.dataset.mediaType = iconName;
    const icon = iconSvg(iconName);
    if (icon) iconWrap.append(icon);
    recentThumbNodes.set(recentEntryKey(entryPath), iconWrap);

    const textWrap = document.createElement('span');
    textWrap.className = 'welcome-recents-item-text';
    const nameNode = document.createElement('span');
    nameNode.className = 'welcome-recents-item-name';
    nameNode.textContent = recentEntryName(entryPath);
    const pathNode = document.createElement('span');
    pathNode.className = 'welcome-recents-item-path';
    pathNode.textContent = entryPath;
    textWrap.append(nameNode, pathNode);
    button.append(iconWrap, textWrap);
    // Portaled so the tooltip escapes the scrollable panel instead of being
    // clipped by it or widening its horizontal scroll area.
    ttBind(button);
    setCyberTooltipWhenTruncated(button, entryPath, pathNode, { portaled: true });
    button.addEventListener('click', () => {
      if (typeof openRecentPath === 'function') void openRecentPath(entryPath);
      else if (typeof openImagePath === 'function') void openImagePath(entryPath);
    });
    entry.append(button);
    fragment.append(entry);
  }
  if (entries.length) fragment.append(welcomeRecentsClearItem('files', clearRecentFiles));
  list.replaceChildren(fragment);
}

function renderClosedTabEntries(list, closed) {
  const fragment = document.createDocumentFragment();
  if (!closed.length) fragment.append(welcomeRecentsEmptyItem(CVI18n.t('welcome_recents_closed_empty')));
  for (const { tab } of closed) {
    const entry = document.createElement('li');
    entry.className = 'welcome-recents-entry';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'welcome-recents-item';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'welcome-recents-item-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    const iconName = recentEntryIcon(closedTabPath(tab));
    iconWrap.dataset.mediaType = iconName;
    const icon = iconSvg(iconName);
    if (icon) iconWrap.append(icon);

    const textWrap = document.createElement('span');
    textWrap.className = 'welcome-recents-item-text';
    const nameNode = document.createElement('span');
    nameNode.className = 'welcome-recents-item-name';
    nameNode.textContent = closedTabName(tab);
    const pathNode = document.createElement('span');
    pathNode.className = 'welcome-recents-item-path';
    pathNode.textContent = closedTabPath(tab);
    textWrap.append(nameNode, pathNode);
    button.append(iconWrap, textWrap);
    ttBind(button);
    setCyberTooltipWhenTruncated(button, closedTabPath(tab), pathNode, { portaled: true });
    button.addEventListener('click', () => {
      const index = window.CVWorkspace?.model?.closed.indexOf(tab) ?? -1;
      if (index >= 0) void window.CVWorkspace.reopenClosed(index);
    });
    entry.append(button);
    fragment.append(entry);
  }
  if (closed.length) {
    fragment.append(welcomeRecentsClearItem('closed', () => {
      window.CVWorkspace?.clearClosed?.();
      welcomeRecentsSignature = '';
      renderWelcomeRecents();
    }));
  }
  list.replaceChildren(fragment);
}

function renderWelcomeRecents() {
  const panel = $('welcome-recents');
  const expand = $('btn-welcome-recents-expand');
  const list = $('welcome-recents-list');
  if (!panel || !expand || !list) return;
  // Optional panel: the setting hides both the list and its collapsed pill.
  if (state.settings?.app?.showWelcomeRecents === false) {
    panel.hidden = true;
    expand.hidden = true;
    recentThumbNodes.clear();
    list.replaceChildren();
    welcomeRecentsSignature = '';
    return;
  }
  const entries = getRecentFiles().filter(item => typeof item === 'string' && item);
  const closed = closedTabEntries();
  syncRecentThumbCache(entries);
  if (!entries.length && !closed.length) {
    panel.hidden = true;
    expand.hidden = true;
    recentThumbNodes.clear();
    list.replaceChildren();
    welcomeRecentsSignature = '';
    return;
  }
  const signature = [
    // Labels are localized at render time, so a language switch must redraw.
    CVI18n.language(),
    entries.map(entry => entry + '\t' + (getRecentLabels()[entry] || '')).join('\n'),
    closed.map(({ tab }) => [tab.id, closedTabName(tab), closedTabPath(tab)].join('\t')).join('\n'),
    welcomeRecentsTab,
    welcomeRecentsPendingClear || '',
    welcomeRecentsCollapsed ? 'collapsed' : 'expanded'
  ].join('\n--\n');
  if (signature === welcomeRecentsSignature) {
    hydrateRecentThumbs(entries);
    return;
  }
  welcomeRecentsSignature = signature;
  panel.hidden = welcomeRecentsCollapsed;
  expand.hidden = !welcomeRecentsCollapsed;
  const collapse = $('btn-welcome-recents-collapse');
  if (collapse) collapse.setAttribute('aria-expanded', String(!welcomeRecentsCollapsed));
  expand.setAttribute('aria-expanded', String(!welcomeRecentsCollapsed));

  const showClosed = welcomeRecentsTab === 'closed';
  const count = String(showClosed ? closed.length : entries.length);
  if ($('welcome-recents-count')) $('welcome-recents-count').textContent = count;
  if ($('welcome-recents-expand-count')) $('welcome-recents-expand-count').textContent = count;
  document.querySelectorAll('[data-recents-tab]').forEach(btn => {
    const active = btn.dataset.recentsTab === welcomeRecentsTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  recentThumbNodes.clear();
  if (showClosed) {
    renderClosedTabEntries(list, closed);
  } else {
    renderRecentFileEntries(list, entries);
    hydrateRecentThumbs(entries);
  }
}

/** Copy text and report the real outcome. Awaiting the clipboard promise is
 *  the point: a rejected write must not look like a success. */
async function copyText(value, successKey = 'toast_path_copied', errorKey = 'toast_copy_error') {
  try {
    await navigator.clipboard.writeText(value);
    showToast(CVI18n.t(successKey), 'success');
    return true;
  } catch (error) {
    console.error('Unable to copy:', error);
    showToast(CVI18n.t(errorKey), 'error');
    return false;
  }
}

/** Copy just the name (with extension) and confirm it through the same toast
 *  the path action uses, so both copy entries behave alike. */
function copyFileName(filePath) {
  const name = fileNameFromPath(filePath);
  if (!name) return;
  void copyText(name, 'toast_name_copied', 'toast_copy_name_error');
}

function ensureAppSettings() {
  if (!state.settings) state.settings = { app: {} };
  if (!state.settings.app) state.settings.app = {};
  return state.settings.app;
}

function persistAppSettings() {
  if (isElectron && window.electronAPI.saveSettings && state.settings && state.settings.app) {
    window.electronAPI.saveSettings(state.settings.app);
  }
}

/** Move the pre-settings visual style preference into app settings once. */
function adoptLegacyVisualizerStyle() {
  try {
    const legacy = localStorage.getItem('cv_audio_visualizer');
    const style = legacy === 'flares' ? 'prism' : legacy;
    if (!window.CVAudioVisualSettings.styles.includes(style)) return false;
    state.settings.app.audioVisualizer = {
      ...window.CVAudioVisualSettings.defaults(),
      style
    };
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Open sidebar if closed so folder thumbs + scan are visible.
 * Session-only: expands the sidebar for the current window without persisting it,
 * so automatic folder opens never become the user's startup preference.
 */
function ensureSidebarOpen() {
  if (!state.sidebarOpen && typeof setSidebarOpen === 'function') {
    setSidebarOpen(true, { persist: false });
  }
}

/** Record an opened image, local media or successfully played YouTube link (MRU).
 *  Skips blob/clipboard-only entries. */
function pushRecentFile(filePath, options = {}) {
  if (!filePath || typeof filePath !== 'string') return;
  if (filePath.startsWith('blob:') || filePath.startsWith('data:')) return;
  const app = ensureAppSettings();
  const youtube = recentIsYouTube(filePath);
  const norm = youtube
    ? (window.CVYouTubeSource.copyUrl(filePath) || window.CVYouTubeSource.from(filePath)?.url || filePath)
    : filePath;
  const key = recentEntryKey(norm);
  recentThumbUrls.delete(key);
  recentThumbPending.delete(key);
  const prev = getRecentFiles().filter((p) => p && typeof p === 'string' && recentEntryKey(p) !== key);
  const entries = [norm, ...prev].slice(0, RECENT_MAX);
  app.recentFiles = entries;
  const labels = { ...getRecentLabels() };
  const nextLabels = {};
  for (const entry of entries) {
    if (typeof labels[entry] === 'string' && labels[entry]) nextLabels[entry] = labels[entry];
  }
  if (youtube && typeof options.label === 'string') {
    const label = options.label.trim().replace(/\s+/g, ' ').slice(0, 200);
    if (label) nextLabels[norm] = label;
  }
  app.recentLabels = nextLabels;
  persistAppSettings();
  renderWelcomeRecents();
}

/** Update the stored title of an existing recent entry without changing its
 *  order, used when YouTube metadata resolves after playback starts. */
function setRecentLabel(filePath, label) {
  if (!filePath || typeof filePath !== 'string') return;
  const app = ensureAppSettings();
  const youtube = recentIsYouTube(filePath);
  const norm = youtube
    ? (window.CVYouTubeSource.copyUrl(filePath) || window.CVYouTubeSource.from(filePath)?.url || filePath)
    : filePath;
  const key = recentEntryKey(norm);
  const entry = getRecentFiles().find(item => item && typeof item === 'string' && recentEntryKey(item) === key);
  if (!entry) return;
  const cleaned = typeof label === 'string' ? label.trim().replace(/\s+/g, ' ').slice(0, 200) : '';
  if (!cleaned) return;
  const labels = { ...getRecentLabels() };
  if (labels[entry] === cleaned) return;
  labels[entry] = cleaned;
  app.recentLabels = labels;
  persistAppSettings();
  renderWelcomeRecents();
}
window.setRecentLabel = setRecentLabel;

/** Record an opened folder path (MRU). */
function pushRecentFolder(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return;
  if (dirPath.startsWith('blob:') || dirPath.startsWith('data:')) return;
  const app = ensureAppSettings();
  const norm = dirPath.replace(/[\\/]+$/, '');
  const prev = getRecentFolders().filter((p) => p && typeof p === 'string' && p.toLowerCase() !== norm.toLowerCase());
  app.recentFolders = [norm, ...prev].slice(0, RECENT_MAX);
  persistAppSettings();
}

function clearRecentFiles() {
  const app = ensureAppSettings();
  app.recentFiles = [];
  app.recentLabels = {};
  persistAppSettings();
  renderWelcomeRecents();
  if (typeof showToast === 'function') {
    showToast(CVI18n.t('toast_recent_cleared'), 'info');
  }
}

function clearRecentFolders() {
  const app = ensureAppSettings();
  app.recentFolders = [];
  persistAppSettings();
  if (typeof showToast === 'function') {
    showToast(CVI18n.t('toast_recent_folders_cleared'), 'info');
  }
}

function removeRecentFile(filePath) {
  if (!filePath || !state.settings || !state.settings.app) return;
  const key = recentEntryKey(filePath);
  state.settings.app.recentFiles = getRecentFiles().filter((p) => p && recentEntryKey(p) !== key);
  const labels = { ...getRecentLabels() };
  for (const entry of Object.keys(labels)) {
    if (recentEntryKey(entry) === key) delete labels[entry];
  }
  state.settings.app.recentLabels = labels;
  persistAppSettings();
  renderWelcomeRecents();
}

function removeRecentFolder(dirPath) {
  if (!dirPath || !state.settings || !state.settings.app) return;
  const key = String(dirPath).replace(/[\\/]+$/, '').toLowerCase();
  state.settings.app.recentFolders = getRecentFolders().filter(
    (p) => p && String(p).replace(/[\\/]+$/, '').toLowerCase() !== key
  );
  persistAppSettings();
}

/** User-initiated open of a filesystem image (dialog, OS association, recent, folder). */
async function openImagePath(filePath, opts = {}) {
  if (!filePath) return false;
  const addRecent = opts.addRecent !== false;
  if (addRecent) pushRecentFile(filePath);
  if (opts.openSidebar) ensureSidebarOpen();
  return window.CVWorkspace.openPath(filePath, opts);
}

/**
 * Load a folder by first image path + optional dir for recents.
 * Opens sidebar so thumbs are usable right away.
 */
async function openFolderResult(res, opts = {}) {
  if (!res || !res.ok || !res.path) return false;
  if (res.dir) pushRecentFolder(res.dir);
  // Always expand sidebar when the user explicitly opens a folder
  if (opts.openSidebar !== false) ensureSidebarOpen();
  await openImagePath(res.path, { addRecent: opts.addRecentFile !== false });
  return true;
}

async function openImageDialog() {
  if (!isElectron || !window.electronAPI.openFile) {
    if (fileInput) fileInput.click();
    return;
  }
  let result;
  try {
    result = await window.electronAPI.openFile();
  } catch (error) {
    console.error('Unable to open the file dialog:', error);
    showToast(CVI18n.t('toast_open_error'), 'error');
    return;
  }
  const paths = Array.isArray(result) ? result : result ? [result] : [];
  if (!paths.length) return;
  const opened = await window.CVWorkspace.openFiles(
    paths.map(filePath => ({ name: fileNameFromPath(filePath), path: filePath, size: 0 })),
    0, { repositionReused: true });
  // Only remember what actually opened: unsupported picks must not pile up.
  if (opened !== false) for (const filePath of paths) pushRecentFile(filePath);
}

async function openFolderDialog() {
  const t = CVI18n.pack();
  if (!isElectron || !window.electronAPI.openFolder) {
    showToast(t.toast_folder_empty, 'warning');
    return;
  }
  let res;
  try {
    res = await window.electronAPI.openFolder();
  } catch (error) {
    console.error('Unable to open the folder dialog:', error);
    showToast(t.toast_open_error, 'error');
    return;
  }
  if (!res || res.canceled) return;
  if (!res.ok) {
    if (res.empty) {
      showToast(t.toast_folder_empty, 'warning');
    } else {
      showToast((res.error && String(res.error)) || (t.toast_folder_empty), 'error');
    }
    return;
  }
  await openFolderResult(res);
}

async function openRecentPath(filePath) {
  const t = CVI18n.pack();
  if (!filePath) return;
  if (recentIsYouTube(filePath)) {
    if (window.CVYouTube && typeof window.CVYouTube.openUrl === 'function') await window.CVYouTube.openUrl(filePath);
    else if (window.CVWorkspace && typeof window.CVWorkspace.openYouTube === 'function') await window.CVWorkspace.openYouTube(filePath);
    return;
  }
  if (!isElectron) return;

  try {
    if (window.electronAPI.validatePaths) {
      const valid = await window.electronAPI.validatePaths([filePath]);
      if (!Array.isArray(valid) || !valid.length) {
        removeRecentFile(filePath);
        showToast(t.toast_recent_missing, 'warning');
        return;
      }
      filePath = valid[0];
    }
    if (window.electronAPI.registerPaths) {
      const reg = await window.electronAPI.registerPaths([filePath]);
      if (!reg || !reg.registered || !reg.registered.length) {
        removeRecentFile(filePath);
        showToast(t.toast_recent_missing, 'warning');
        return;
      }
      filePath = reg.registered[0];
    }
  } catch (_) {
    removeRecentFile(filePath);
    showToast(t.toast_recent_missing, 'warning');
    return;
  }

  await openImagePath(filePath);
}

async function openRecentFolder(dirPath) {
  const t = CVI18n.pack();
  if (!dirPath || !isElectron || !window.electronAPI.openFolderPath) return;

  const res = await window.electronAPI.openFolderPath(dirPath);
  if (!res || !res.ok) {
    removeRecentFolder(dirPath);
    if (res && res.empty) {
      showToast(t.toast_folder_empty, 'warning');
    } else {
      showToast(t.toast_recent_folder_missing, 'warning');
    }
    return;
  }
  await openFolderResult(res);
}

async function startBackgroundScan() {
  if (window.CVYouTube?.active()) return;
  const total = state.images.length;
  if (total === 0 || !isElectron) return;

  const seq = state.openSeq;

  // Never compete with the main image decode on open
  if (state.mainImageReady) {
    try { await state.mainImageReady; } catch (_) { /* ignore */ }
  }

  const { done } = getFolderThumbStats();

  if (done >= total) {
    state.scanInProgress = false;
    updateThumbProgress(total, total);
    const firstPath = state.images[0]?.file?.path;
    if (firstPath) {
      const dir = folderDirFromPath(firstPath).toLowerCase();
      const entry = folderScanCache.get(dir);
      if (entry) entry.completed = true;
    }
    return;
  }

  state.scanInProgress = true;
  updateThumbProgress(done, total);
  let completedAll = true;
  let lastProgressPaint = performance.now();

  // Expand outward from the current index so nearby thumbs warm first
  const start = Math.max(0, state.currentIdx >= 0 ? state.currentIdx : state.current);
  const order = [];
  for (let d = 0; d < total; d++) {
    if (d === 0) {
      order.push(start);
    } else {
      const right = start + d;
      const left = start - d;
      if (right < total) order.push(right);
      if (left >= 0) order.push(left);
    }
  }

  const pending = [];
  for (const idx of order) {
    const im = state.images[idx];
    if (!im || !im.file?.path) continue;
    if (im.thumbUrl) {
      const imgEl = sidebar.querySelector(`.thumb-item[data-index="${idx}"] .thumb-static`);
      if (imgEl && imgEl.style.opacity === '0') {
        setSidebarThumbSrc(idx, imgEl);
      }
      continue;
    }
    if (!im.thumbFailed) {
      pending.push(idx);
    }
  }

  if (pending.length === 0) {
    state.scanInProgress = false;
    updateThumbProgress(total, total);
    const firstPath = state.images[0]?.file?.path;
    if (firstPath) {
      const dir = folderDirFromPath(firstPath).toLowerCase();
      const entry = folderScanCache.get(dir);
      if (entry) entry.completed = true;
    }
    return;
  }

  const SCAN_CONCURRENCY = 3;
  let pendingIdx = 0;

  const runWorker = async () => {
    while (pendingIdx < pending.length) {
      if (seq !== state.openSeq || !state.scanInProgress || !state.sidebarOpen) {
        completedAll = false;
        break;
      }

      // Pause/delay background scanning loop when user is actively interacting with the canvas
      let wasPaused = false;
      while (Date.now() - state.lastCanvasInteraction < SCAN_PAUSE_GRACE_MS) {
        if (seq !== state.openSeq || !state.scanInProgress || !state.sidebarOpen) {
          break;
        }
        if (!wasPaused) {
          wasPaused = true;
          const radarEl = $('footer-radar');
          if (radarEl) radarEl.classList.add('paused');
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      if (wasPaused) {
        const radarEl = $('footer-radar');
        if (radarEl) radarEl.classList.remove('paused');
      }

      if (seq !== state.openSeq || !state.scanInProgress || !state.sidebarOpen) {
        completedAll = false;
        break;
      }

      const itemPos = pendingIdx++;
      if (itemPos >= pending.length) break;
      const idx = pending[itemPos];
      const im = state.images[idx];
      if (!im || !im.file?.path || im.thumbUrl || im.thumbFailed) continue;

      try {
        const isCurrent = idx === state.currentIdx || idx === state.current;
        // Audio asks for embedded cover art here too: this background scan is
        // the path most sidebar cards take, so leaving it out showed the note
        // icon even on tracks that carry a picture.
        const wantsCover = window.CVFormats.isAudio(im);
        const thumbUrl = await window.electronAPI.getThumbnail(im.file.path, {
          priority: isCurrent,
          coverArt: wantsCover
        });
        if (thumbUrl) {
          im.thumbUrl = thumbUrl;
          recordCachedThumb(im.file.path, thumbUrl);
        } else if (!wantsCover) {
          // A missing cover is normal for audio, not a failed thumbnail.
          im.thumbFailed = true;
        }
      } catch (_) {
        im.thumbFailed = true;
      }

      if (seq !== state.openSeq || state.images[idx] !== im) { completedAll = false; break; }

      // Throttle radar HUD updates (~8/s) to cut layout thrash on large folders
      const currentDone = getFolderThumbStats().done;
      const now = performance.now();
      if (now - lastProgressPaint > 120 || currentDone >= total) {
        lastProgressPaint = now;
        updateThumbProgress(currentDone, total);
      }

      const imgEl = sidebar.querySelector(`.thumb-item[data-index="${idx}"] .thumb-static`);
      if (imgEl && im.thumbUrl) {
        setSidebarThumbSrc(idx, imgEl);
      }

      // Cooperative yield to UI thread so animations/scroll stay butter smooth
      await new Promise(resolve => setTimeout(resolve, 6));
    }
  };

  const workers = [];
  for (let w = 0; w < SCAN_CONCURRENCY; w++) {
    workers.push(runWorker());
  }
  await Promise.all(workers);

  const finalDone = getFolderThumbStats().done;
  updateThumbProgress(finalDone, total);
  if (completedAll && seq === state.openSeq) {
    state.scanInProgress = false;
    const firstPath = state.images[0]?.file?.path;
    if (firstPath) {
      const dir = folderDirFromPath(firstPath).toLowerCase();
      const entry = folderScanCache.get(dir);
      if (entry) entry.completed = true;
    }
  }
}

// ── SIDEBAR ──
const folderDirFromPath = CVMedia.folderDirFromPath || function (filePath) {
  if (!filePath) return '';
  const norm = String(filePath).replace(/[\\/]+$/, '');
  const i = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
  return i >= 0 ? norm.slice(0, i) : '';
};

const folderNameFromPath = CVMedia.folderNameFromPath || function (dirPath) {
  if (!dirPath) return '';
  const norm = String(dirPath).replace(/[\\/]+$/, '');
  const parts = norm.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
};

const splitFilenameExtension = CVMedia.splitFilenameExtension || function (fileName) {
  const name = String(fileName || '');
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return { base: name, extension: '' };
  return { base: name.slice(0, dot), extension: name.slice(dot) };
};

function updateSidebarFolderHeader() {
  const el = $('sidebar-folder');
  const nameEl = $('sidebar-folder-name');
  if (!el || !nameEl) return;

  const t = CVI18n.pack();

  if (state.showingFavs) {
    el.classList.remove('is-empty');
    el.classList.add('is-favs');
    el.setAttribute('aria-hidden', 'false');
    nameEl.textContent = t.sidebar_favorites;
    setCyberTooltip(el, t.sidebar_favorites);
    el.classList.add('tooltip-bottom');
    return;
  }

  el.classList.remove('is-favs');

  let filePath = null;
  const cur = state.images[state.currentIdx] || state.images[state.current];
  if (cur && cur.file && cur.file.path) {
    filePath = cur.file.path;
  } else {
    const first = state.images.find((im) => im && im.file && im.file.path);
    if (first) filePath = first.file.path;
  }

  if (!filePath) {
    el.classList.add('is-empty');
    el.setAttribute('aria-hidden', 'true');
    nameEl.textContent = t.sidebar_folder_empty;
    el.removeAttribute('data-tooltip');
    el.classList.remove('cyber-tooltip', 'tooltip-bottom');
    return;
  }

  const dir = folderDirFromPath(filePath);
  const name = folderNameFromPath(dir) || folderNameFromPath(filePath) || (t.sidebar_folder_empty);
  el.classList.remove('is-empty');
  el.setAttribute('aria-hidden', 'false');
  nameEl.textContent = name;
  setCyberTooltip(el, dir || filePath);
  el.classList.add('tooltip-bottom');
}

function updateCenterBtnVisibility() {
  const navRow = $('sidebar-nav-row');
  const btn = $('btn-center');
  const count = (state.images || []).length;
  const hasNavigation = count > 1;
  if (navRow) navRow.style.display = hasNavigation ? '' : 'none';
  if (btn) btn.style.display = hasNavigation ? '' : 'none';
  // Folder order applies to folder-backed views only: favorites keep their own
  // order and a lone YouTube tab has no folder to sort.
  const sortRow = $('sidebar-sort-row');
  if (sortRow) {
    const hasFolder = !state.showingFavs && (state.images || []).some(im =>
      im && im.file && im.file.path && !window.CVYouTubeSource.isYouTube(im));
    sortRow.style.display = hasFolder ? '' : 'none';
  }
}

/** One reusable sidebar card. Its listeners read the index from the dataset,
 *  so the same node can serve another entry after being recycled. */
function createThumbItem() {
  const item = document.createElement('div');
  item.className = 'thumb-item';
  item.classList.add('tt-portaled');

  const img = document.createElement('img');
  img.className = 'thumb-static';
  img.alt = '';
  img.style.opacity = '0';
  img.style.transition = 'opacity 200ms ease';
  img.draggable = false; // Bloquear drag nativo

  const animatedImg = document.createElement('img');
  animatedImg.className = 'thumb-animated';
  animatedImg.alt = '';
  animatedImg.draggable = false;

  const gifBadge = document.createElement('span');
  gifBadge.className = 'thumb-gif-badge';
  gifBadge.hidden = true;

  // Every card carries its file name: audio artwork is otherwise identical
  // from track to track, and images with similar previews are hard to tell
  // apart. The extension is dropped, since the icon and badge already say it.
  // The text lives in its own span so a long name can scroll inside the
  // caption without moving the strip itself.
  const name = document.createElement('span');
  name.className = 'thumb-name';
  const nameText = document.createElement('span');
  nameText.className = 'thumb-name-text';
  name.appendChild(nameText);

  const idx = document.createElement('span');
  idx.className = 'thumb-idx';

  item.append(img, animatedImg, gifBadge, name, idx);
  ttBind(item);

  const indexNow = () => parseInt(item.dataset.index, 10);
  item.addEventListener('contextmenu', (e) => {
    const i = indexNow();
    const im = state.images[i];
    if (!im) return;
    showCustomContextMenu(e, 'thumb', { path: im.file.path, index: i });
  });
  item.addEventListener('click', () => {
    const i = indexNow();
    if (state.transitioning) return;
    showImage(i, i > state.currentIdx ? 'left' : 'right');
  });
  item.addEventListener('auxclick', event => {
    if (event.button !== 1) return;
    event.preventDefault();
    const im = state.images[indexNow()];
    if (im?.file?.path) openImagePath(im.file.path);
  });
  item.addEventListener('mouseenter', () => {
    refreshSidebarGifAnimation(indexNow());
    // Compact mode hides the caption; the strip only has a width once it is
    // shown, so its scroll distance is measured on the first reveal.
    if (document.body.classList.contains('compact-thumbs')) {
      requestAnimationFrame(() => measureMarqueeNames(item));
    }
  });
  item.addEventListener('mouseleave', () => refreshSidebarGifAnimation(indexNow()));
  return item;
}

/** Point an existing card at one entry, reusing its nodes. */
function renderThumbItem(item, im, i) {
  item.dataset.index = i;
  setCyberTooltip(item, im.file.path || im.file.name);
  item.classList.toggle('active', i === state.currentIdx);

  const img = item.querySelector('.thumb-static');
  img.style.opacity = '0';
  img.removeAttribute('src');
  const animatedImg = item.querySelector('.thumb-animated');
  animatedImg.classList.remove('is-visible');
  animatedImg.removeAttribute('src');

  const gifBadge = item.querySelector('.thumb-gif-badge');
  const isGif = isGifImage(im);
  const playable = window.CVFormats.isPlayable(im);
  gifBadge.hidden = !(isGif || playable);
  if (isGif) gifBadge.textContent = 'GIF';
  else if (playable) gifBadge.textContent = '▶ ' + (im.file.name.split('.').pop() || '').toUpperCase();

  const name = item.querySelector('.thumb-name');
  name.classList.remove('is-marquee');
  const nameText = item.querySelector('.thumb-name-text');
  nameText.textContent = im.file.name.replace(/\.[^.]+$/, '');
  nameText.style.removeProperty('--marquee-distance');
  nameText.style.removeProperty('--marquee-duration');
  item.querySelector('.thumb-idx').textContent = i + 1;
}

// The sidebar can hold thousands of entries, so only the cards around the
// viewport stay in the DOM. Cards that scroll out go to a pool and are
// re-rendered for the entries that scroll in, which keeps node count, memory
// and per-navigation work bounded. Spacers keep the scrollbar honest.
const SIDEBAR_OVERSCAN = 8;

const sidebarVirtual = {
  entries: [],      // [image, index] in display order
  position: new Map(),
  nodes: new Map(), // window position -> card
  pool: [],
  list: null,
  topSpacer: null,
  bottomSpacer: null,
  start: -1,
  end: -1,
  cardH: 96,
  frame: 0
};

function sidebarCardHeight(card) {
  if (!card) return document.body.classList.contains('compact-thumbs') ? 62 : 96;
  return card.getBoundingClientRect().height + (parseFloat(getComputedStyle(card).marginBottom) || 0);
}

function renderSidebarWindow() {
  const v = sidebarVirtual;
  const scroller = $('sidebar-scroll');
  if (!v.list || !scroller) return;
  const count = v.entries.length;
  if (!count) {
    v.nodes.forEach(node => node.remove());
    v.nodes.clear();
    v.start = -1;
    v.end = -1;
    return;
  }
  const cardH = v.cardH || 96;
  const viewport = scroller.clientHeight || 600;
  const scrollTop = scroller.scrollTop;
  const start = Math.max(0, Math.floor(scrollTop / cardH) - SIDEBAR_OVERSCAN);
  const end = Math.min(count, Math.ceil((scrollTop + viewport) / cardH) + SIDEBAR_OVERSCAN);
  if (start === v.start && end === v.end) return;
  v.start = start;
  v.end = end;

  // Touch only what changed: moving every card on each scroll would restart
  // the animations of the visible ones.
  for (let pos = start; pos < end; pos++) {
    if (v.nodes.has(pos)) continue;
    const node = v.pool.pop() || createThumbItem();
    v.nodes.set(pos, node);
    const [im, i] = v.entries[pos];
    renderThumbItem(node, im, i);
    if (thumbObserver) thumbObserver.observe(node);
    v.list.insertBefore(node, v.nodes.get(pos + 1) || null);
  }
  for (const [pos, node] of [...v.nodes]) {
    if (pos >= start && pos < end) continue;
    v.nodes.delete(pos);
    if (thumbObserver) thumbObserver.unobserve(node);
    node.remove();
    v.pool.push(node);
  }
  v.topSpacer.style.height = `${start * cardH}px`;
  v.bottomSpacer.style.height = `${(count - end) * cardH}px`;
}

function scheduleSidebarWindow() {
  const v = sidebarVirtual;
  if (v.frame) return;
  v.frame = requestAnimationFrame(() => {
    v.frame = 0;
    renderSidebarWindow();
  });
}

let sidebarScrollBound = false;

function buildSidebar() {
  const container = $('sidebar-inner');
  if (!container) return;
  container.innerHTML = '';

  if (thumbObserver) thumbObserver.disconnect();
  thumbObserver = new IntersectionObserver(entries => {
    const strips = [];
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      const idx = parseInt(entry.target.dataset.index, 10);
      const img = entry.target.querySelector('.thumb-static');
      if (img && img.style.opacity === '0') {
        const isCurrent = idx === state.currentIdx || idx === state.current;
        // Current thumb: priority. Others wait until main image is ready.
        loadThumb(idx, img, { priority: isCurrent });
      }
      // Measure captions once the card is on screen: cards skipped by
      // content-visibility have no width to measure. While the panel is
      // closed its width is still sliding, so opening it re-measures instead.
      if (!state.sidebarOpen) return;
      const strip = entry.target.querySelector('.thumb-name');
      if (strip) strips.push(strip);
    });
    if (strips.length) scheduleMarqueeMeasure(strips);
  }, { root: $('sidebar-scroll'), rootMargin: '400px' });

  const v = sidebarVirtual;
  v.nodes.clear();
  v.pool.length = 0;
  v.start = -1;
  v.end = -1;

  const entries = [];
  state.images.forEach((im, i) => entries.push([im, i]));
  v.entries = entries;
  v.position = new Map(entries.map(([, i], pos) => [i, pos]));
  const hasImages = entries.length > 0;

  if (hasImages) {
    const startIndicator = document.createElement('div');
    startIndicator.className = 'sidebar-boundary-label start';
    startIndicator.textContent = CVI18n.t('hud_start');
    container.appendChild(startIndicator);
  }

  const topSpacer = document.createElement('div');
  topSpacer.className = 'sidebar-virtual-spacer';
  const list = document.createElement('div');
  list.className = 'sidebar-virtual-list';
  const bottomSpacer = document.createElement('div');
  bottomSpacer.className = 'sidebar-virtual-spacer';
  container.append(topSpacer, list, bottomSpacer);
  v.topSpacer = topSpacer;
  v.list = list;
  v.bottomSpacer = bottomSpacer;

  if (hasImages) {
    const endIndicator = document.createElement('div');
    endIndicator.className = 'sidebar-boundary-label end';
    endIndicator.textContent = CVI18n.t('hud_end');
    container.appendChild(endIndicator);
  }

  if (!sidebarScrollBound) {
    sidebarScrollBound = true;
    $('sidebar-scroll')?.addEventListener('scroll', scheduleSidebarWindow, { passive: true });
    window.addEventListener('resize', scheduleSidebarWindow);
  }

  if (hasImages) {
    // One probe card gives the row height, margin included.
    const probe = createThumbItem();
    renderThumbItem(probe, entries[0][0], entries[0][1]);
    list.appendChild(probe);
    v.cardH = sidebarCardHeight(probe);
    probe.remove();
    v.pool.push(probe);

    // Open the window around the active card, not at the top of the folder.
    const scroller = $('sidebar-scroll');
    const activePos = v.position.get(state.currentIdx);
    if (scroller && activePos !== undefined) {
      const target = activePos * v.cardH;
      if (target < scroller.scrollTop || target > scroller.scrollTop + scroller.clientHeight - v.cardH) {
        scroller.scrollTop = Math.max(0, target - scroller.clientHeight / 2);
      }
    }
  }

  renderSidebarWindow();
  updateNavVisibility();
  updateSidebarFolderHeader();
  updateCenterBtnVisibility();
}

// Long captions scroll instead of staying cut with an ellipsis. Measuring costs
// a layout pass per card, so it runs once per rebuild on the next frame, not on
// every scroll or selection change.
let marqueeFrame = 0;
let marqueeQueue = null;
/** Measure the given caption strips, or every one when called without a list. */
function scheduleMarqueeMeasure(targets) {
  if (targets) marqueeQueue = marqueeQueue ? marqueeQueue.concat(targets) : targets.slice();
  cancelAnimationFrame(marqueeFrame);
  marqueeFrame = requestAnimationFrame(() => {
    marqueeFrame = 0;
    const queued = marqueeQueue;
    marqueeQueue = null;
    measureMarqueeNames(queued || undefined);
  });
}

function measureMarqueeNames(scope) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const strips = Array.isArray(scope) ? scope : Array.from((scope || document).querySelectorAll('.thumb-name'));
  // Three passes keep every write out of the read loop: interleaving them
  // forced one synchronous layout per card, which stalled large folders.
  const pairs = [];
  for (const strip of strips) {
    const text = strip.querySelector('.thumb-name-text');
    if (!text) continue;
    // Reset before measuring: a running transform would skew scrollWidth.
    strip.classList.remove('is-marquee');
    text.style.removeProperty('--marquee-distance');
    text.style.removeProperty('--marquee-duration');
    pairs.push([strip, text]);
  }
  const overflowing = [];
  for (const [strip, text] of pairs) {
    if (reduced) continue;
    // A hidden caption (compact cards) has no width: nothing to scroll.
    if (!strip.clientWidth) continue;
    // Measure against the caption box: the text span is inline, so its own
    // clientWidth is always 0 and every name would look like it overflows.
    const overflow = text.scrollWidth - strip.clientWidth;
    if (overflow > 0) overflowing.push([strip, text, overflow]);
  }
  for (const [strip, text, overflow] of overflowing) {
    // Scroll exactly the hidden amount at a steady reading pace (~26 px/s). The
    // dwell at each end is short and fixed, so a caption that barely overflows
    // gets a brief nudge instead of the long, near-static crawl a proportional
    // buffer produced when the distance was only a few pixels.
    text.style.setProperty('--marquee-distance', `-${Math.ceil(overflow)}px`);
    text.style.setProperty('--marquee-duration', `${Math.max(1.4, 0.8 + overflow / 26).toFixed(2)}s`);
    strip.classList.add('is-marquee');
  }
}

/** Compact sidebar cards: hide the caption strip and shorten each preview. */
function applyCompactThumbs(enabled) {
  const active = enabled === true;
  if (document.body.classList.contains('compact-thumbs') === active) return;
  document.body.classList.toggle('compact-thumbs', active);
  // Captions are hidden in compact mode, so marquee state is stale either way.
  scheduleMarqueeMeasure();
  // The row height changes too: re-window with the new card size.
  const v = sidebarVirtual;
  if (v.list) {
    const card = v.nodes.values().next().value;
    if (card) v.cardH = sidebarCardHeight(card);
    v.start = -1;
    scheduleSidebarWindow();
  }
}

/** Toggle compact cards from the context menu, keeping Settings in sync. */
function setCompactSidebarCards(enabled) {
  const active = enabled === true;
  state.settings.app.compactSidebarCards = active;
  const toggle = $('cfg-compact-cards');
  if (toggle) toggle.checked = active;
  applyCompactThumbs(active);
  if (isElectron) window.electronAPI.saveSettings(state.settings.app);
}

// ── CONTEXT MENU ──
const EDITABLE_INPUT_TYPES = new Set([
  'text', 'search', 'password', 'email', 'url', 'tel', 'number',
  'date', 'datetime-local', 'month', 'time', 'week'
]);
let editableMenuRequest = 0;

function editableTextTarget(target) {
  if (!target || target.nodeType !== 1) return null;
  const editable = target.closest('textarea, [contenteditable]:not([contenteditable="false"])');
  if (editable) return editable;
  const input = target.closest('input');
  return input && EDITABLE_INPUT_TYPES.has(input.type || 'text') ? input : null;
}

function captureEditableSelection(field) {
  if (field.isContentEditable) {
    const selection = window.getSelection();
    if (selection?.rangeCount && field.contains(selection.anchorNode)) {
      return { text: selection.toString(), range: selection.getRangeAt(0).cloneRange() };
    }
    return { text: '', range: null };
  }
  try {
    const start = field.selectionStart;
    const end = field.selectionEnd;
    if (start != null && end != null) {
      return { text: String(field.value || '').slice(start, end), start, end, range: null };
    }
  } catch (_) { /* Selection is unavailable for this input type. */ }
  return { text: '', start: null, end: null, range: null };
}

function restoreEditableSelection(field, selection) {
  field.focus({ preventScroll: true });
  if (selection.range) {
    const current = window.getSelection();
    current.removeAllRanges();
    current.addRange(selection.range);
  } else if (selection.start != null && selection.end != null) {
    field.setSelectionRange(selection.start, selection.end);
  }
}

function editableValue(field) {
  return field.isContentEditable ? String(field.textContent || '') : String(field.value || '');
}

function editableCommandEnabled(command, canModify) {
  if (!canModify) return false;
  try { return document.queryCommandEnabled(command); } catch (_) { return false; }
}

function deleteEditableSelection(field, selection) {
  restoreEditableSelection(field, selection);
  if (document.execCommand('delete')) return;
  if (field.isContentEditable) {
    if (selection.range) {
      selection.range.deleteContents();
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return;
  }
  if (selection.start != null && selection.end != null) {
    field.setRangeText('', selection.start, selection.end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function insertEditableText(field, selection, value) {
  restoreEditableSelection(field, selection);
  if (document.execCommand('insertText', false, value)) return;
  if (!field.isContentEditable && selection.start != null && selection.end != null) {
    field.setRangeText(value, selection.start, selection.end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function selectEditableAll(field) {
  field.focus({ preventScroll: true });
  if (field.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(field);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  } else field.select();
}

async function writeEditableClipboard(value) {
  if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
}

function buildEditableMenuTemplate(field, clipboardText) {
  const label = key => CVI18n.t(key);
  const selection = captureEditableSelection(field);
  const canModify = !field.disabled && !field.readOnly;
  const hasSelection = selection.text.length > 0;
  const hasValue = editableValue(field).length > 0;
  const item = (key, icon, shortcut, enabled, action) =>
    ({ label: label(key), icon, shortcut, enabled, action });
  return [
    item('edit_undo', 'undo', 'Ctrl+Z', editableCommandEnabled('undo', canModify), () => {
      restoreEditableSelection(field, selection); document.execCommand('undo');
    }),
    item('edit_redo', 'redo', 'Ctrl+Y', editableCommandEnabled('redo', canModify), () => {
      restoreEditableSelection(field, selection); document.execCommand('redo');
    }),
    { type: 'separator' },
    item('edit_cut', 'cut', 'Ctrl+X', canModify && hasSelection, async () => {
      restoreEditableSelection(field, selection);
      if (!document.execCommand('cut')) {
        await writeEditableClipboard(selection.text);
        deleteEditableSelection(field, selection);
      }
    }),
    item('edit_copy', 'copy', 'Ctrl+C', hasSelection, async () => {
      restoreEditableSelection(field, selection);
      if (!document.execCommand('copy')) await writeEditableClipboard(selection.text);
    }),
    item('edit_paste', 'paste', 'Ctrl+V', canModify && clipboardText.length > 0, () => {
      insertEditableText(field, selection, clipboardText);
    }),
    { type: 'separator' },
    item('edit_select_all', 'select-all', 'Ctrl+A', hasValue, () => selectEditableAll(field)),
    item('edit_delete', 'trash', 'Del', canModify && hasSelection, () => deleteEditableSelection(field, selection))
  ];
}

async function readEditableClipboard() {
  if (window.electronAPI?.readClipboardText) {
    try { return String(await window.electronAPI.readClipboardText() || ''); } catch (_) { return ''; }
  }
  try { return String(await navigator.clipboard.readText() || ''); } catch (_) { return ''; }
}

async function showEditableContextMenu(event, field) {
  const request = ++editableMenuRequest;
  field.focus({ preventScroll: true });
  const clipboardText = await readEditableClipboard();
  if (request !== editableMenuRequest || !field.isConnected) return;
  showCustomContextMenu(event, 'editable', { field, clipboardText });
}

window.addEventListener('contextmenu', (e) => {
  const editable = editableTextTarget(e.target);
  if (editable) {
    e.preventDefault();
    e.stopPropagation();
    void showEditableContextMenu(e, editable);
    return;
  }
  if (e.target.closest('select')) return;
  const formInput = e.target.closest('input');
  if (formInput && !EDITABLE_INPUT_TYPES.has(formInput.type || 'text')) return;
  e.preventDefault();
  // The YouTube player is a native view above renderer menus. Its footer
  // already exposes the link actions, so suppress menus throughout this view.
  if (window.CVYouTube.active()) return;
  if (state.currentRotation !== 0 && state.hasChanges) return;

  if (e.target.closest('.thumb-item')) return;
  if (e.target.closest('#kbd-hint')) return; // Evitar menú en HUD
  if (e.target.closest('#video-controls')) return;
  if (e.target.closest('#topbar')) return;    // Evitar menú en barra de título
  if (e.target.closest('#sidebar')) return;   // Evitar menú en barra lateral
  // Dialogs and panels own their surface: the viewer's canvas menu must not
  // open over a modal, the tab switcher or an open menu.
  if (e.target.closest('.modal-overlay, #tab-switcher, .menu-panel')) return;

  // During an active slideshow, show a presentation-only context menu.
  if (state.slideshowActive) {
    showCustomContextMenu(e, 'slideshow', {});
    return;
  }

  const isInsideViewer = e.target.closest('#viewer-wrap');
  if (isInsideViewer && state.images.length > 0) {
    const rect = (window.CVVideo.active() ? window.CVVideo.element : mainImg).getBoundingClientRect();
    const onImage = (
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom
    );
    if (onImage) {
      showCustomContextMenu(e, 'image', { 
        path: state.images[state.currentIdx]?.file?.path || null,
        index: state.currentIdx
      });
    } else {
      showCustomContextMenu(e, 'canvas', { 
        path: state.images[state.currentIdx]?.file?.path || null
      });
    }
  } else {
    showCustomContextMenu(e, 'canvas', {
      path: null
    });
  }
});

function hideInterfaceMenus() {
  window.CVVideo.closeMenu();
  const mainMenu = $('main-menu');
  const btnMenu = $('btn-menu');
  if (mainMenu) {
    mainMenu.classList.remove('open');
    submenuPortal.closeAll(mainMenu);
  }
  if (btnMenu) {
    btnMenu.classList.remove('open');
    btnMenu.setAttribute('aria-expanded', 'false');
  }
  const focused = document.activeElement;
  if (mainMenu && focused && submenuPortal.contains(mainMenu, focused)) focused.blur();
  hideCustomContextMenu();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) hideInterfaceMenus();
  else maybeShowPendingTrayPinReminder();
});
window.addEventListener('blur', hideInterfaceMenus);
window.addEventListener('cv-window-blur', hideInterfaceMenus);

// A backdrop-filter cannot reach past an ancestor that has already been
// composited. Keep flyouts as direct children of body while they are open so
// each one samples the viewer image, just like the root menus do.
const submenuPortal = (() => {
  const GAP = 4;
  const EDGE = 10;

  function rootFor(cat) {
    return cat._submenuPortalRoot || cat.closest('.menu-panel');
  }

  function directSubmenu(cat) {
    return cat._submenuPortalSubmenu || cat.querySelector(':scope > .menu-sub');
  }

  function markChildren(sub, owner, root) {
    sub._submenuPortalOwner = owner;
    sub._submenuPortalRoot = root;
    sub.querySelectorAll(':scope > .menu-cat[data-sub]').forEach((child) => {
      child._submenuPortalParent = owner;
      child._submenuPortalRoot = root;
    });
  }

  function position(cat, sub, root) {
    const catRect = cat.getBoundingClientRect();
    const subWidth = sub.offsetWidth;
    const subHeight = sub.offsetHeight;
    const isContext = root && root.classList.contains('context-menu-panel');
    let opensRight = isContext && !root.classList.contains('open-left');
    let left = opensRight ? catRect.right + GAP : catRect.left - GAP - subWidth;

    // Prefer the root menu's direction, but keep every level usable at the
    // viewport edge (especially long recent-file menus).
    if (left < EDGE && catRect.right + GAP + subWidth <= window.innerWidth - EDGE) {
      opensRight = true;
      left = catRect.right + GAP;
    } else if (left + subWidth > window.innerWidth - EDGE && catRect.left - GAP - subWidth >= EDGE) {
      opensRight = false;
      left = catRect.left - GAP - subWidth;
    }

    const top = Math.min(
      Math.max(EDGE, catRect.top - 7),
      Math.max(EDGE, window.innerHeight - subHeight - EDGE)
    );
    sub.style.left = Math.round(Math.max(EDGE, Math.min(left, window.innerWidth - subWidth - EDGE))) + 'px';
    sub.style.top = Math.round(top) + 'px';
    sub.classList.toggle('submenu-portal-right', opensRight);
    cat.classList.toggle('submenu-portal-child-right', opensRight);
    cat.classList.toggle('submenu-portal-child-left', !opensRight);
  }

  function open(cat) {
    const sub = directSubmenu(cat);
    const root = rootFor(cat);
    if (!sub || !root) return;

    cat._submenuPortalSubmenu = sub;
    if (!sub.classList.contains('submenu-portal')) {
      const placeholder = document.createComment('submenu-portal');
      sub.parentNode.insertBefore(placeholder, sub);
      sub._submenuPortalPlaceholder = placeholder;
      document.body.appendChild(sub);
      sub.classList.add('submenu-portal');
    }
    markChildren(sub, cat, root);
    position(cat, sub, root);
    sub.classList.add('submenu-portal-open');
  }

  function restore(sub) {
    if (!sub) return;
    sub.querySelectorAll('.menu-cat[data-sub]').forEach((cat) => restore(cat._submenuPortalSubmenu));
    const placeholder = sub._submenuPortalPlaceholder;
    if (placeholder && placeholder.parentNode) {
      placeholder.parentNode.insertBefore(sub, placeholder);
      placeholder.remove();
    }
    sub.classList.remove('submenu-portal', 'submenu-portal-open', 'submenu-portal-right');
    sub.style.left = '';
    sub.style.top = '';
    sub._submenuPortalPlaceholder = null;
    sub._submenuPortalOwner = null;
    sub._submenuPortalRoot = null;
  }

  function close(cat) {
    if (!cat) return;
    if (cat._subCloseTimer) { clearTimeout(cat._subCloseTimer); cat._subCloseTimer = 0; }
    cat.classList.remove('sub-open');
    cat.classList.remove('submenu-portal-child-right', 'submenu-portal-child-left');
    cat.setAttribute('aria-expanded', 'false');
    restore(cat._submenuPortalSubmenu);
  }

  function closeAll(root) {
    if (!root) return;
    const cats = new Set(root.querySelectorAll('.menu-cat.sub-open'));
    document.querySelectorAll('.menu-sub.submenu-portal').forEach((sub) => {
      if (sub._submenuPortalRoot === root && sub._submenuPortalOwner) cats.add(sub._submenuPortalOwner);
    });
    cats.forEach(close);
  }

  function contains(root, target) {
    if (root && root.contains(target)) return true;
    return Array.from(document.querySelectorAll('.menu-sub.submenu-portal')).some((sub) =>
      sub._submenuPortalRoot === root && sub.contains(target)
    );
  }

  function belongsTo(cat, target) {
    const sub = cat && cat._submenuPortalSubmenu;
    return !!(cat && (cat.contains(target) || (sub && sub.contains(target))));
  }

  function parentFor(cat) {
    return cat._submenuPortalParent || (cat.parentElement && cat.parentElement.closest('.menu-cat[data-sub]'));
  }

  return { open, close, closeAll, contains, belongsTo, parentFor, position };
})();

let contextMenuCloseListener = null;
let contextMenuListenerTimer = null;
let contextMenuReturnFocus = null;

function clearContextMenuListeners() {
  if (contextMenuListenerTimer) {
    clearTimeout(contextMenuListenerTimer);
    contextMenuListenerTimer = null;
  }
  if (contextMenuCloseListener) {
    document.removeEventListener('pointerdown', contextMenuCloseListener);
    document.removeEventListener('contextmenu', contextMenuCloseListener);
    contextMenuCloseListener = null;
  }
}

function showCustomContextMenu(e, type, data) {
  e.preventDefault();
  e.stopPropagation();
  ttHide();

  // A previous outside-click listener can still be waiting while a new
  // context-menu event is being handled. Remove it before measuring and
  // positioning the reused panel so it cannot hide or re-trigger the menu.
  clearContextMenuListeners();

  // Close main/burger menu if open
  const mainMenu = $('main-menu');
  const btnMenu = $('btn-menu');
  if (mainMenu && mainMenu.classList.contains('open')) {
    mainMenu.classList.remove('open');
    submenuPortal.closeAll(mainMenu);
    if (btnMenu) {
      btnMenu.classList.remove('open');
      btnMenu.setAttribute('aria-expanded', 'false');
    }
  }

  // Clear context-active highlight from any previously right-clicked thumbnails
  sidebar.querySelectorAll('.thumb-item.context-active').forEach(el => el.classList.remove('context-active'));

  // Add highlight to current thumbnail if applicable
  if (type === 'thumb') {
    const thumbItem = e.target.closest('.thumb-item');
    if (thumbItem) {
      thumbItem.classList.add('context-active');
    }
  }

  const menu = $('custom-ctx-menu');
  if (!menu) return;

  submenuPortal.closeAll(menu);
  menu.innerHTML = '';
  menu.className = 'menu-panel context-menu-panel';
  menu.setAttribute('role', 'menu');

  const template = buildMenuTemplate(type, data);
  if (!template || template.length === 0) return;

  if (window.CVYouTube.active() && (type === 'tab' || type === 'tab-bar')) {
    hideCustomContextMenu();
    void Promise.all(template.map(async item => ({
      type: item.type === 'separator' ? 'separator' : 'normal',
      label: item.label, enabled: item.enabled !== false, shortcut: item.shortcut,
      icon: await nativeMenuIconForItem(item)
    }))).then(items => window.electronAPI.showNativeTabMenu(items)).then(index => {
      if (Number.isInteger(index) && template[index]?.enabled !== false) template[index].action?.();
    }).catch(error => console.error('Unable to show tab context menu:', error));
    return;
  }

  renderMenuTemplate(menu, template);

  menu.style.display = 'block';
  menu.style.visibility = 'hidden';

  const menuW = menu.offsetWidth;
  const menuH = menu.offsetHeight;

  let x = e.clientX;
  let y = e.clientY;

  const winW = window.innerWidth;
  const winH = window.innerHeight;

  if (x + menuW > winW) {
    x = winW - menuW - 10;
  }
  if (y + menuH > winH) {
    y = winH - menuH - 10;
  }
  
  x = Math.max(10, x);
  y = Math.max(10, y);

  const submenuW = 216;
  if (x + menuW + submenuW > winW) {
    menu.classList.add('open-left');
  }

  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  menu.style.visibility = 'visible';
  menu.classList.add('open');

  // Keyboard entry: name the menu after its header (the file name) and move
  // focus inside, remembering where it was so Escape can give it back.
  contextMenuReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const headerTag = menu.querySelector('.menu-header-tag');
  if (headerTag) {
    headerTag.id = 'ctx-menu-header';
    menu.setAttribute('aria-labelledby', 'ctx-menu-header');
  } else {
    menu.removeAttribute('aria-labelledby');
  }
  const firstItem = menu.querySelector('.menu-header-action:not(:disabled), .menu-item:not(:disabled), .menu-cat[data-sub]');
  if (firstItem) firstItem.focus({ preventScroll: true });

  const pathHeader = menu.querySelector('.menu-header-sub[data-tooltip]');
  if (pathHeader) {
    const rect = pathHeader.getBoundingClientRect();
    if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
      ttShow(pathHeader);
    }
  }

  contextMenuCloseListener = (evt) => {
    if (!submenuPortal.contains(menu, evt.target)) {
      hideCustomContextMenu();
    }
  };
  
  contextMenuListenerTimer = setTimeout(() => {
    contextMenuListenerTimer = null;
    if (!contextMenuCloseListener || !menu.classList.contains('open')) return;
    document.addEventListener('pointerdown', contextMenuCloseListener);
    document.addEventListener('contextmenu', contextMenuCloseListener);
  }, 50);
}

function hideCustomContextMenu(restoreFocus = false) {
  ttHide();
  clearContextMenuListeners();
  const menu = $('custom-ctx-menu');
  if (menu) {
    submenuPortal.closeAll(menu);
    menu.style.display = 'none';
    menu.classList.remove('open');
  }
  sidebar.querySelectorAll('.thumb-item.context-active').forEach(el => el.classList.remove('context-active'));
  const returnTo = contextMenuReturnFocus;
  contextMenuReturnFocus = null;
  if (restoreFocus && returnTo && returnTo.isConnected && !returnTo.disabled) {
    returnTo.focus({ preventScroll: true });
  }
}

function contextMenuNavigableItems(menu) {
  return Array.from(menu.querySelectorAll('.menu-header-action:not(:disabled), .menu-item:not(:disabled), .menu-cat[data-sub]'))
    .filter(el => (typeof el.checkVisibility === 'function' ? el.checkVisibility() : el.offsetParent !== null));
}

function handleContextMenuKeydown(event) {
  const menu = $('custom-ctx-menu');
  if (!menu || !menu.classList.contains('open')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    hideCustomContextMenu(true);
    return;
  }
  // Single-letter accelerators shown on the header actions.
  if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
    const hint = event.key.toUpperCase();
    const hinted = menu.querySelector(`.menu-header-action[data-key-hint="${hint}"]:not(:disabled)`);
    if (hinted) {
      event.preventDefault();
      event.stopPropagation();
      hinted.click();
      return;
    }
  }
  const items = contextMenuNavigableItems(menu);
  const step = delta => {
    const index = items.indexOf(document.activeElement);
    const next = delta > 0
      ? (index < 0 ? 0 : (index + 1) % items.length)
      : (index <= 0 ? items.length - 1 : index - 1);
    items[next]?.focus();
  };
  // Menu-scoped navigation, dispatched through a lookup: this handler only
  // runs while the context menu is open, so it is not a global key binding.
  const actions = {
    ArrowDown: () => step(1),
    ArrowUp: () => step(-1),
    Home: () => items[0]?.focus(),
    End: () => items[items.length - 1]?.focus(),
    // Activate the focused row explicitly: the window-level shortcut handler
    // also sees Enter and would otherwise swallow the button's default click.
    Enter: () => document.activeElement?.click(),
    ' ': () => document.activeElement?.click(),
    Tab: () => hideCustomContextMenu(true)
  };
  const action = actions[event.key];
  if (!action) return;
  event.preventDefault();
  // Activation opens panels (Properties, for example), and the window-level
  // Enter handler would then confirm the modal it just opened. Keep the key
  // inside the menu.
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  action();
}

$('custom-ctx-menu')?.addEventListener('keydown', handleContextMenuKeydown);

// Keyboard equivalent of right-click: Shift+F10 or the Menu key replays a
// contextmenu event on the focused surface, so every existing handler keeps
// deciding the menu type.
document.addEventListener('keydown', (event) => {
  const isMenuKey = event.key === 'ContextMenu' ||
    (event.shiftKey && event.key === 'F10');
  if (!isMenuKey) return;
  event.preventDefault();
  event.stopPropagation();
  const menu = $('custom-ctx-menu');
  if (menu && menu.classList.contains('open')) {
    hideCustomContextMenu(true);
    return;
  }
  let target = document.activeElement;
  if (!target || target === document.body) target = $('canvas-layer') || $('viewer-wrap') || document.body;
  // Focus inside the folder panel has no menu of its own: use the active card.
  if (target.closest && target.closest('#sidebar')) {
    target = sidebar.querySelector('.thumb-item.active') || target;
  }
  const rect = target.getBoundingClientRect();
  target.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: Math.round(rect.left + rect.width / 2),
    clientY: Math.round(rect.top + rect.height / 2)
  }));
});

function buildMenuTemplate(type, data) {
  const getTxt = (key, count) => CVI18n.t(key, count !== undefined ? { count } : undefined);

  const hasImages = state.images.length > 0;
  const isFav = hasImages && state.settings.app.favorites && state.images[state.currentIdx]?.file?.path && state.settings.app.favorites.includes(state.images[state.currentIdx].file.path);

  if (type === 'tab') return window.CVWorkspace.contextMenu(data.id);

  if (type === 'tab-bar') return window.CVWorkspace.barMenu();

  if (type === 'editable') return buildEditableMenuTemplate(data.field, data.clipboardText);

  if ((type === 'image' || type === 'thumb') && window.CVFormats.isPlayable(data.path || state.images[data.index ?? state.current])) {
    const filePath = data.path || state.images[state.current]?.file.path;
    return [
      {
        type: 'header',
        icon: 'play',
        label: getTxt(window.CVFormats.isAudio(data.path || state.images[state.current]) ? 'audio_label' : 'video_label'),
        subtitle: fileNameFromPath(filePath || ''),
        subtitleFilename: fileNameFromPath(filePath || ''),
        subTitleAttr: filePath || '',
        actions: [
          { id: 'copy', icon: 'copy', label: getTxt('ctx_action_copy'), action: () => { if (filePath) void copyText(filePath); } },
          { id: 'props', icon: 'info', label: getTxt('menu_props'), enabled: !!filePath, action: () => { if (filePath) void showPropertiesPanel(filePath); } },
          { id: 'favorite', icon: 'star', label: getTxt('ctx_action_favorite'), active: (state.settings.app.favorites || []).includes(filePath), action: () => toggleFavoritePath(filePath) },
          { id: 'delete', icon: 'trash', label: getTxt('ctx_action_delete'), danger: true, action: () => executeAction({ action: 'request-delete', index: data.index ?? state.current, path: filePath }) }
        ]
      },
      ...(type === 'image' ? [{ label: getTxt(window.CVVideo.element.paused ? 'video_play' : 'video_pause'),
        shortcut: 'Space', action: () => void window.CVVideo.toggle() }] : []),
      { label: getTxt('tabs_open_new'), action: () => openImagePath(filePath) },
      { label: getTxt('menu_show'), action: () => window.electronAPI.showItemInFolder(filePath) },
      { label: getTxt('menu_copy_file_name'), action: () => copyFileName(filePath) },
      // The playable branch returns before the shared thumbnail block, so the
      // card-size toggle is repeated here for audio and video cards.
      ...(type === 'thumb' ? [{
        label: getTxt('menu_compact_cards'),
        type: 'checkbox',
        checked: state.settings.app.compactSidebarCards === true,
        action: () => setCompactSidebarCards(state.settings.app.compactSidebarCards !== true)
      }] : [])
    ];
  }

  if (type === 'thumb') {
    const isFavThumb = !!(state.settings.app.favorites && data.path && state.settings.app.favorites.includes(data.path));
    const thumbName = data.path ? fileNameFromPath(data.path) : '';
    const thumbIdx = (data.index !== undefined) ? `#${data.index + 1}` : '';
    const thumbSub = [thumbIdx, thumbName].filter(Boolean).join(' · ');
    return [
      {
        type: 'header',
        icon: 'folder',
        label: getTxt('ctx_header_thumb'),
        prefix: thumbIdx,
        subtitle: thumbSub,
        subtitleFilename: thumbName,
        subTitleAttr: data.path || '',
        variant: 'thumb',
        actions: [
          { id: 'copy', icon: 'copy', label: getTxt('ctx_action_copy'), enabled: !!data.path, action: () => { if (data.path) window.electronAPI.copyImage(data.path); } },
          { id: 'props', icon: 'info', label: getTxt('menu_props'), enabled: !!data.path, action: () => { if (data.path) void showPropertiesPanel(data.path); } },
          { id: 'favorite', icon: 'star', label: getTxt('ctx_action_favorite'), active: isFavThumb, enabled: !!data.path, action: () => { if (data.path) toggleFavoritePath(data.path); } },
          { id: 'delete', icon: 'trash', label: getTxt('ctx_action_delete'), danger: true, action: () => executeAction({ action: 'request-delete', index: data.index, path: data.path }) }
        ]
      },
      {
        label: getTxt('tabs_open_new'),
        icon: 'image',
        action: () => openImagePath(data.path)
      },
      {
        label: getTxt('menu_file'),
        isSub: true,
        items: [
          {
            label: getTxt('menu_show'),
            action: () => window.electronAPI.showItemInFolder(data.path)
          },
          {
            label: getTxt('menu_copy_path'),
            enabled: !!data.path,
            visible: !!data.path,
            action: () => { if (data.path) void copyText(data.path); }
          },
          {
            label: getTxt('menu_copy_file_name'),
            enabled: !!data.path,
            visible: !!data.path,
            action: () => copyFileName(data.path)
          }
        ]
      },
      {
        label: getTxt('menu_set_wallpaper'),
        isSub: true,
        icon: 'monitor',
        items: [
          {
            label: getTxt('wallpaper_style_fill'),
            icon: 'maximize',
            action: () => setAsWallpaper(data.path, 'fill')
          },
          {
            label: getTxt('wallpaper_style_fit'),
            icon: 'fit',
            action: () => setAsWallpaper(data.path, 'fit')
          },
          {
            label: getTxt('wallpaper_style_center'),
            icon: 'square',
            action: () => setAsWallpaper(data.path, 'center')
          },
          {
            label: getTxt('wallpaper_style_span'),
            icon: 'layout',
            action: () => setAsWallpaper(data.path, 'span')
          }
        ]
      },
      {
        label: getTxt('menu_go'),
        isSub: true,
        items: [
          {
            label: getTxt('menu_go_start'),
            action: () => goToBoundary('start')
          },
          {
            label: getTxt('menu_go_end'),
            action: () => goToBoundary('end')
          }
        ]
      },
      {
        label: getTxt('menu_compact_cards'),
        type: 'checkbox',
        checked: state.settings.app.compactSidebarCards === true,
        action: () => setCompactSidebarCards(state.settings.app.compactSidebarCards !== true)
      },
      { type: 'separator' },
      {
        label: getTxt('menu_trash'),
        shortcut: 'Del',
        danger: true,
        action: () => executeAction({ action: 'request-delete', index: data.index, path: data.path })
      }
    ];
  } else if (type === 'image') {
    const imgName = data.path ? fileNameFromPath(data.path) : (state.images[data.index]?.file?.name || '');
    return [
      {
        type: 'header',
        icon: 'image',
        label: getTxt('ctx_header_image'),
        subtitle: imgName,
        subtitleFilename: imgName,
        subTitleAttr: data.path || '',
        variant: 'image',
        actions: [
          { id: 'copy', icon: 'copy', label: getTxt('ctx_action_copy'), action: () => copyToClipboard() },
          { id: 'props', icon: 'info', label: getTxt('menu_props'), enabled: !!data.path, action: () => { if (data.path) void showPropertiesPanel(data.path); } },
          { id: 'favorite', icon: 'star', label: getTxt('ctx_action_favorite'), active: isFav, action: () => toggleFavorite() },
          { id: 'delete', icon: 'trash', label: getTxt('ctx_action_delete'), danger: true, action: () => executeAction({ action: 'request-delete', index: data.index, path: data.path }) }
        ]
      },
      {
        label: getTxt('menu_save_as'),
        action: () => showSaveAsDialog(data.path)
      },
      {
        label: getTxt('menu_close_image'),
        action: () => closeImage()
      },
      {
        label: getTxt('menu_set_wallpaper'),
        isSub: true,
        icon: 'monitor',
        items: [
          {
            label: getTxt('wallpaper_style_fill'),
            icon: 'maximize',
            action: () => setAsWallpaper(data.path, 'fill')
          },
          {
            label: getTxt('wallpaper_style_fit'),
            icon: 'fit',
            action: () => setAsWallpaper(data.path, 'fit')
          },
          {
            label: getTxt('wallpaper_style_center'),
            icon: 'square',
            action: () => setAsWallpaper(data.path, 'center')
          },
          {
            label: getTxt('wallpaper_style_span'),
            icon: 'layout',
            action: () => setAsWallpaper(data.path, 'span')
          }
        ]
      },
      { type: 'separator' },
      {
        label: getTxt('menu_edit'),
        isSub: true,
        items: [
          {
            label: getTxt('menu_rotate_r'),
            shortcut: 'E',
            action: () => rotate(90)
          },
          {
            label: getTxt('menu_rotate_l'),
            shortcut: 'Q',
            action: () => rotate(-90)
          },
          { type: 'separator' },
          {
            label: getTxt('menu_crop'),
            shortcut: 'C',
            action: () => $('btn-crop').click()
          },
          {
            label: getTxt('menu_resize'),
            shortcut: 'R',
            action: () => $('btn-resize').click()
          },
          {
            label: getTxt('menu_adjust'),
            shortcut: 'J',
            action: () => { const b = $('btn-adjust'); if (b) b.click(); }
          },
          { type: 'separator' },
          {
            label: getTxt('menu_flip_h'),
            shortcut: 'H',
            action: () => flipImage('h')
          },
          {
            label: getTxt('menu_flip_v'),
            shortcut: 'Shift+H',
            action: () => flipImage('v')
          }
        ]
      },
      {
        label: getTxt('menu_go'),
        isSub: true,
        items: [
          {
            label: getTxt('menu_next'),
            shortcut: 'Space',
            action: () => next()
          },
          {
            label: getTxt('menu_prev'),
            shortcut: 'Backspace',
            action: () => prev()
          },
          { type: 'separator' },
          {
            label: getTxt('menu_go_start'),
            action: () => goToBoundary('start')
          },
          {
            label: getTxt('menu_go_end'),
            action: () => goToBoundary('end')
          }
        ]
      },
      { type: 'separator' },
      {
        label: getTxt('menu_copy_path'),
        enabled: !!data.path,
        visible: !!data.path,
        action: () => { if (data.path) void copyText(data.path); }
      },
      {
        label: getTxt('menu_copy_file_name'),
        enabled: !!data.path,
        visible: !!data.path,
        action: () => copyFileName(data.path)
      },
      {
        label: getTxt('menu_paste'),
        shortcut: 'Ctrl+V',
        action: () => pasteFromClipboard()
      },
      { type: 'separator' },
      {
        label: getTxt('menu_open_containing_folder'),
        enabled: !!data.path,
        visible: !!data.path,
        action: () => window.electronAPI.openContainingFolder(data.path)
      }
    ];
  } else if (type === 'slideshow') {
    // Presentation (slideshow) context menu — only useful controls while presenting
    const intervalSec = (getSlideshowIntervalMs() / 1000) + 's';
    return [
      {
        type: 'header',
        icon: 'presentation',
        label: getTxt('ctx_header_slideshow'),
        subtitle: getTxt('ctx_header_slideshow_sub'),
        variant: 'slideshow',
        actions: [
          { id: 'copy', icon: 'copy', label: getTxt('ctx_action_copy'), action: () => copyToClipboard() },
          { id: 'props', icon: 'info', label: getTxt('menu_props'), enabled: !!state.images[state.current]?.file?.path, action: () => { const p = state.images[state.current]?.file?.path; if (p) void showPropertiesPanel(p); } },
          { id: 'play', icon: state.slideshowPlaying ? 'pause' : 'play', label: state.slideshowPlaying ? getTxt('ctx_action_pause') : getTxt('ctx_action_resume'), action: () => toggleSlideshowPlay() },
          { id: 'stop', icon: 'stop', label: getTxt('ctx_action_stop'), danger: true, action: () => stopSlideshow({ keepFullscreen: true }) }
        ]
      },
      {
        label: getTxt('menu_prev'),
        shortcut: 'Backspace',
        action: () => slideshowAdvance(-1)
      },
      {
        label: getTxt('menu_next'),
        shortcut: 'Space',
        action: () => slideshowAdvance(1)
      },
      { type: 'separator' },
      {
        label: getTxt('menu_slideshow_loop'),
        type: 'checkbox',
        checked: isSlideshowLoop(),
        action: () => toggleSlideshowLoop()
      },
      {
        label: getTxt('menu_slideshow_interval'),
        shortcut: intervalSec,
        action: () => cycleSlideshowInterval()
      },
      { type: 'separator' },
      {
        label: getTxt('menu_slideshow_exit'),
        icon: 'quit',
        danger: true,
        action: () => stopSlideshow()
      }
    ];
  } else {
    // Canvas / empty-state context menu
    const tMenu = CVI18n.pack();
    const closeSpec = windowCloseMenuSpec();
    return [
      {
        type: 'header',
        icon: 'layout',
        label: getTxt('ctx_header_canvas'),
        subtitle: getTxt('ctx_header_canvas_sub'),
        variant: 'canvas',
        actions: [
          { id: 'copy', icon: 'copy', label: getTxt('ctx_action_copy'), enabled: hasImages, action: () => copyToClipboard() },
          { id: 'props', icon: 'info', label: getTxt('menu_props'), enabled: hasImages && !!state.images[state.current]?.file?.path, action: () => { const p = state.images[state.current]?.file?.path; if (p) void showPropertiesPanel(p); } },
          { id: 'paste', icon: 'paste', label: getTxt('ctx_action_paste'), action: () => pasteFromClipboard() },
          { id: 'open', icon: 'folder-open', label: getTxt('ctx_action_open'), action: () => openImageDialog() }
        ]
      },
      ...buildOpenFileContextItems(tMenu),
      ...(hasImages ? [
        {
          label: getTxt('menu_close_image'),
          action: () => closeImage()
        }
      ] : []),
      { type: 'separator' },
      {
        label: getTxt('menu_view'),
        isSub: true,
        items: [
          {
            label: getTxt('menu_fit'),
            shortcut: 'B',
            enabled: hasImages,
            action: () => { const b = $('btn-fit-hud'); if (b) b.click(); }
          },
          {
            label: getTxt('menu_original'),
            shortcut: 'A',
            enabled: hasImages,
            action: () => { const b = $('btn-orig-hud'); if (b) b.click(); }
          },
          {
            label: getTxt('menu_fullscreen'),
            shortcut: 'Enter',
            enabled: hasImages,
            action: () => { const b = $('btn-fs-hud'); if (b) b.click(); }
          },
          { type: 'separator' },
          {
            label: getTxt('menu_toolbar'),
            type: 'checkbox',
            checked: state.toolbarOpen !== false,
            action: () => setToolbarOpen(!(state.toolbarOpen !== false))
          },
          {
            label: getTxt('menu_autohide_nav'),
            type: 'checkbox',
            checked: state.settings.app.navAutoHide !== false,
            action: () => {
              state.settings.app.navAutoHide = !state.settings.app.navAutoHide;
              if (isElectron) window.electronAPI.saveSettings(state.settings.app);
              applySettings();
              resetHudTimer();
            }
          },
          {
            label: getTxt('menu_show_hints'),
            type: 'checkbox',
            checked: state.settings.app.showShortcutGuide !== false,
            action: () => {
              state.settings.app.showShortcutGuide = (state.settings.app.showShortcutGuide !== false) ? false : true;
              if (isElectron) window.electronAPI.saveSettings(state.settings.app);
              applySettings();
            }
          }
        ]
      },
      {
        label: getTxt('menu_slideshow'),
        isSub: true,
        items: [
          {
            label: getTxt('menu_slideshow_start'),
            shortcut: 'S',
            enabled: hasImages && !window.CVVideo.active(),
            action: () => startSlideshow()
          },
          { type: 'separator' },
          {
            label: getTxt('menu_slideshow_loop'),
            type: 'checkbox',
            checked: state.settings.app.slideshowLoop !== false,
            enabled: hasImages && !window.CVVideo.active(),
            action: () => toggleSlideshowLoop()
          },
          {
            label: getTxt('menu_slideshow_interval'),
            enabled: hasImages && !window.CVVideo.active(),
            action: () => cycleSlideshowInterval()
          }
        ]
      },
      { type: 'separator' },
      {
        label: getTxt('config'),
        action: () => openConfig()
      },
      {
        label: getTxt('about'),
        action: () => {
          if (typeof window.openAbout === 'function') window.openAbout();
          else if ($('btn-about')) $('btn-about').click();
        }
      },
      { type: 'separator' },
      {
        label: getTxt(closeSpec.key),
        icon: closeSpec.icon,
        danger: closeSpec.danger,
        action: () => window.electronAPI.close()
      }
    ];
  }
}

/**
 * Header action row: the few file operations worth reaching without scanning
 * the list, rendered under the menu header as short icon+label buttons.
 * Every action closes the menu before running, like a regular menu entry.
 */
function renderHeaderActions(actions) {
  const row = document.createElement('div');
  row.className = 'menu-header-actions';
  row.setAttribute('role', 'group');
  const usedHints = new Set();
  for (const item of actions) {
    if (!item || item.visible === false) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-header-action';
    btn.setAttribute('role', 'menuitem');
    if (item.id) btn.dataset.actionId = item.id;
    if (item.danger) btn.classList.add('is-danger');
    if (item.active) {
      btn.classList.add('is-active');
      btn.setAttribute('aria-pressed', 'true');
    }
    if (item.enabled === false) btn.disabled = true;
    btn.setAttribute('aria-label', item.label);

    const icon = iconSvg(item.icon, item.danger);
    if (icon) {
      icon.classList.add('menu-header-action-icon');
      btn.appendChild(icon);
    }

    const label = document.createElement('span');
    label.className = 'menu-header-action-label';
    label.textContent = item.label;
    btn.appendChild(label);

    // Single-letter accelerator, taken from the localized label so it always
    // matches what the button says. A repeated letter gets no badge (the first
    // action keeps it) and an explicit keyHint can settle a collision such as
    // Copy/Close.
    const hint = (item.keyHint || item.label.trim()[0] || '').toUpperCase();
    if (hint && !usedHints.has(hint)) {
      usedHints.add(hint);
      btn.dataset.keyHint = hint;
      const key = document.createElement('kbd');
      key.className = 'menu-header-action-key';
      key.textContent = hint;
      key.setAttribute('aria-hidden', 'true');
      btn.appendChild(key);
    }

    if (item.tooltip) setCyberTooltip(btn, item.tooltip);
    else setCyberTooltipWhenTruncated(btn, item.label, label);

    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      hideCustomContextMenu();
      item.action();
    });
    row.appendChild(btn);
  }
  return row.childElementCount ? row : null;
}

function renderMenuTemplate(container, template) {
  template.forEach(item => {
    if (item.type === 'header') {
      const hdr = document.createElement('div');
      hdr.className = 'menu-header' + (item.variant ? ` menu-header-${item.variant}` : '');

      const main = document.createElement('div');
      main.className = 'menu-header-main';

      const icon = iconForItem(item);
      if (icon) {
        icon.classList.add('menu-header-icon');
        main.appendChild(icon);
      }

      const tag = document.createElement('span');
      tag.className = 'menu-header-tag';
      // A long file name shrinks on its base while the extension stays visible.
      const tagParts = item.labelFilename ? splitFilenameExtension(item.labelFilename) : null;
      if (tagParts && tagParts.extension) {
        const tagBase = document.createElement('span');
        tagBase.className = 'menu-header-tag-base';
        tagBase.textContent = tagParts.base;
        const tagExt = document.createElement('span');
        tagExt.className = 'menu-header-tag-ext';
        tagExt.textContent = tagParts.extension;
        tag.append(tagBase, tagExt);
      } else {
        tag.textContent = item.label;
      }
      if (item.labelTitleAttr) {
        // The full path is one hover away instead of taking header space.
        setCyberTooltip(tag, item.labelTitleAttr);
        tag.classList.add('tt-portaled');
        tag.dataset.tooltipSide = 'right';
        ttBind(tag);
      }
      main.appendChild(tag);

      hdr.appendChild(main);

      if (item.subtitle) {
        const sub = document.createElement('span');
        sub.className = 'menu-header-sub';
        if (item.subTitleAttr) {
          setCyberTooltip(sub, item.subTitleAttr);
          sub.classList.add('tt-portaled');
          sub.dataset.tooltipSide = 'right';
          ttBind(sub);
        }

        if (item.subtitleFilename) {
          const parts = splitFilenameExtension(item.subtitleFilename);
          if (parts && parts.extension) {
            if (item.prefix) {
              const prefixSpan = document.createElement('span');
              prefixSpan.className = 'menu-header-sub-prefix';
              prefixSpan.textContent = `${item.prefix} · `;
              sub.appendChild(prefixSpan);
            }
            const baseSpan = document.createElement('span');
            baseSpan.className = 'menu-header-sub-base';
            baseSpan.textContent = parts.base;
            sub.appendChild(baseSpan);

            const extSpan = document.createElement('span');
            extSpan.className = 'menu-header-sub-ext';
            extSpan.textContent = parts.extension;
            sub.appendChild(extSpan);
          } else {
            const textSpan = document.createElement('span');
            textSpan.className = 'menu-header-sub-base';
            textSpan.textContent = item.subtitle;
            sub.appendChild(textSpan);
          }
        } else {
          const textSpan = document.createElement('span');
          textSpan.className = 'menu-header-sub-base';
          textSpan.textContent = item.subtitle;
          sub.appendChild(textSpan);
        }

        hdr.appendChild(sub);
      }

      container.appendChild(hdr);
      if (Array.isArray(item.actions) && item.actions.length) {
        const actions = renderHeaderActions(item.actions);
        if (actions) container.appendChild(actions);
      }
      return;
    }

    if (item.type === 'separator') {
      const sep = document.createElement('div');
      sep.className = 'menu-divider';
      container.appendChild(sep);
      return;
    }

    if (item.visible === false) return;

    if (item.isSub) {
      const cat = document.createElement('div');
      cat.className = 'menu-cat';
      cat.setAttribute('data-sub', '');
      cat.setAttribute('role', 'menuitem');
      cat.setAttribute('aria-haspopup', 'menu');
      cat.tabIndex = -1;
      if (item.enabled === false) cat.classList.add('disabled');

      const subIcon = iconForItem(item);
      if (subIcon) cat.appendChild(subIcon);

      const label = document.createElement('span');
      label.className = 'menu-label';
      label.textContent = item.label;
      cat.appendChild(label);

      const arrow = document.createElement('span');
      arrow.className = 'menu-arrow';
      arrow.innerHTML = '&#8250;';
      cat.appendChild(arrow);

      const sub = document.createElement('div');
      sub.className = 'menu-sub menu-recent-sub';
      sub.setAttribute('role', 'menu');
      renderMenuTemplate(sub, item.items || []);
      cat.appendChild(sub);

      container.appendChild(cat);
    } else {
      const btn = document.createElement('button');
      btn.className = 'menu-item';
      btn.setAttribute('role', item.type === 'checkbox' ? 'menuitemcheckbox' : 'menuitem');
      if (item.type === 'checkbox') btn.setAttribute('aria-checked', item.checked ? 'true' : 'false');
      if (item.enabled === false) {
        btn.classList.add('disabled');
        btn.classList.add('menu-recent-empty');
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      }
      if (item.recent) btn.classList.add('menu-recent-item');
      if (item.type === 'checkbox') {
        const check = document.createElement('span');
        check.className = 'menu-check';
        check.innerHTML = '&#10003;';
        btn.appendChild(check);
        if (item.checked) btn.classList.add('checked');
      }

      const label = document.createElement('span');
      label.className = 'menu-label';
      label.textContent = item.label;
      btn.appendChild(label);
      // A full path is useful only when the label is cut: the shared helper
      // shows the app tooltip in that case and nothing otherwise.
      if (item.title) setCyberTooltipWhenTruncated(btn, item.title, label);

      if (item.shortcut) {
        const shortcut = document.createElement('span');
        shortcut.className = 'menu-shortcut';
        shortcut.textContent = item.shortcut;
        btn.appendChild(shortcut);
      }

      if (item.danger) {
        btn.classList.add('danger');
      }

      const itemIcon = iconForItem(item);
      if (itemIcon) btn.insertBefore(itemIcon, btn.firstChild);

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (item.enabled === false) return;
        hideCustomContextMenu();
        if (item.action) item.action();
      });

      container.appendChild(btn);
    }
  });
}

/** Compact recent lists for context menus (top N). */
function buildRecentContextItems(kind, t) {
  const isFolder = kind === 'folder';
  const all = isFolder ? getRecentFolders() : getRecentFiles();
  const list = all.slice(0, RECENT_CTX_MAX);
  if (!list.length) {
    return [{
      label: isFolder
        ? (t.menu_recent_folders_empty)
        : (t.menu_recent_empty),
      icon: isFolder ? 'folder' : 'image',
      enabled: false
    }];
  }
  return list.map((entryPath) => ({
    label: isFolder ? fileNameFromPath(entryPath) : recentEntryName(entryPath),
    title: entryPath,
    icon: isFolder ? 'folder' : recentEntryIcon(entryPath),
    recent: true,
    action: () => {
      if (isFolder) openRecentFolder(entryPath);
      else openRecentPath(entryPath);
    }
  }));
}

/** Shared File-open block for canvas / empty context menus. */
function buildOpenFileContextItems(t) {
  return [
    {
      label: t.menu_open,
      shortcut: 'Ctrl+O',
      action: () => openImageDialog()
    },
    {
      label: t.menu_open_folder,
      shortcut: 'Alt+O',
      action: () => openFolderDialog()
    },
    { type: 'separator' },
    {
      label: t.menu_recent,
      isSub: true,
      items: buildRecentContextItems('file', t)
    },
    {
      label: t.menu_recent_folders,
      isSub: true,
      items: buildRecentContextItems('folder', t)
    }
  ];
}

async function showSaveAsDialog(filePath) {
  if (window.CVFormats.isPlayable(filePath || state.images[state.current])) return;
  return window.CVWorkspace.dialog(async () => {
    if (!isElectron) return;
    const im = state.images[state.current];
    const sourcePath = filePath || imageDiskPath(im);
    const sourceName = sourcePath ? sourcePath.split(/[\\/]/).pop() : ((im && im.file && im.file.name) || 'image');
    const baseName = sourceName.replace(/\.[^.]+$/, '') || 'image';
    const defaultName = `${baseName}_copy.png`;
    const t = CVI18n.pack();

    const result = await window.electronAPI.showSaveDialog({
      title: CVI18n.t('dialog_save_as_title'),
      defaultPath: defaultName,
      filters: [
        { name: t.dialog_filter_png, extensions: ['png'] },
        { name: t.dialog_filter_jpeg, extensions: ['jpg', 'jpeg'] },
        { name: t.dialog_save_filter_all || CVI18n.t('dialog_save_filter_all'), extensions: ['*'] }
      ]
    });
    if (result && !result.canceled && result.filePath) {
      await saveAsPath(/\.[^\\/]+$/.test(result.filePath) ? result.filePath : result.filePath + '.png');
    }
  });
}

function executeAction(data) {
  if (data.action === 'open-youtube') { window.CVYouTube.openDialog(); return; }
  if (data.action === 'fullscreen') { toggleFullscreen(); return; }
  if (data.action === 'youtube-tab-next' || data.action === 'youtube-tab-previous') {
    const tabs = window.CVWorkspace.model.tabs;
    const index = tabs.findIndex(tab => tab.id === window.CVWorkspace.model.activeId);
    if (tabs.length) void window.CVWorkspace.activate(tabs[(index + (data.action === 'youtube-tab-next' ? 1 : tabs.length - 1)) % tabs.length].id);
    return;
  }
  switch (data.action) {
    case 'go-start':
      goToBoundary('start');
      break;
    case 'go-end':
      goToBoundary('end');
      break;
    case 'request-delete':
      if (data.index !== undefined && data.path) {
        const image = state.images[data.index];
        const name = data.path.split(/[\\/]/).pop();
        showCyberConfirm({
          title: CVI18n.t('dialog_move_trash_title'),
          message: CVI18n.t('dialog_move_trash_message'),
          detail: name,
          danger: true,
          onConfirm: async () => {
            try {
              const result = await window.electronAPI.moveToTrash(data.path);
              if (result && result.success) {
                handleFileDeleted(image);
              } else {
                console.error('Could not move to trash:', result && result.error);
                showToast(CVI18n.t('toast_trash_error'), 'error');
              }
            } catch (err) {
              console.error('Could not move to trash:', err);
              showToast(CVI18n.t('toast_trash_error'), 'error');
            }
          }
        });
      }
      break;
    case 'file-deleted':
      if (data.index !== undefined) {
        handleFileDeleted(data.index);
      }
      break;
    case 'open-dir':
      btnOpen.click();
      break;
    case 'show-config':
      btnConfig.click();
      break;
    case 'toggle-autohide-nav':
      state.settings.app.navAutoHide = !state.settings.app.navAutoHide;
      if (isElectron) {
        window.electronAPI.saveSettings(state.settings.app);
      }
      applySettings();
      resetHudTimer();
      break;
    case 'rotate-r-save':
      rotate(90);
      break;
    case 'rotate-l-save':
      rotate(-90);
      break;
    case 'crop':
      const btnCrop = $('btn-crop');
      if (btnCrop) btnCrop.click();
      break;
    case 'resize':
      const btnResize = $('btn-resize');
      if (btnResize) btnResize.click();
      break;
    case 'adjust': {
      const btnAdjust = $('btn-adjust');
      if (btnAdjust) btnAdjust.click();
      break;
    }
    case 'toggle-favorite':
      toggleFavorite();
      break;
    case 'show-about':
      btnAbout.click();
      break;
    case 'show-shortcuts':
      setShortcutsPopoverOpen(true);
      break;
    case 'show-tray-pin-reminder':
      openTrayPinReminder();
      break;
    case 'check-updates':
      void window.openAbout?.().then(() => window.checkUpdatesGlobal?.());
      break;
    case 'fit-to-window': {
      const im = state.images[state.current];
      if (im && im.w) {
        state.viewMode = 'fit';
        state.selectedViewMode = 'fit';
        fitToWindow(im.w, im.h);
      }
      break;
    }
    case 'reset-zoom': {
      const im = state.images[state.current];
      if (im && im.w) {
        setOriginalView(false);
        updateFileStats();
      }
      break;
    }
    case 'save-changes':
      saveCurrent();
      break;
    case 'save-as':
      if (data.targetPath) {
        saveAsPath(data.targetPath);
      }
      break;
    case 'show-properties':
      showPropertiesPanel(data.path);
      break;
    case 'close-image':
      closeImage();
      break;
    case 'reopen-tab':
      window.CVWorkspace.reopen();
      break;
    case 'set-wallpaper':
      setAsWallpaper(data.path, data.style || 'fill');
      break;
    case 'toggle-hints':
      state.settings.app.showShortcutGuide = (state.settings.app.showShortcutGuide !== false) ? false : true;
      if (isElectron) window.electronAPI.saveSettings(state.settings.app);
      applySettings();
      break;
  }
}

  if (isElectron) {
    window.electronAPI.onMenuAction((data) => {
      executeAction(data);
    });
  }

async function saveWorkspaceImage(data) {
  const path = window.CVTabs.pathKey(data.filePath);
  const conflict = window.CVWorkspace.model.tabs.some(tab =>
    tab !== window.CVWorkspace.model.active && tab.image &&
    window.CVTabs.pathKey(tab.image.file.path) === path && tab.view.hasChanges);
  if (!data.createCopy && conflict) {
    return { success: false, error: CVI18n.t('tabs_save_conflict') };
  }
  return window.electronAPI.saveImage(data);
}

async function saveAsPath(targetPath) {
  if (window.CVVideo.active()) return;
  return window.CVWorkspace.edit(async () => {
    if (state.current === -1) return;
    const im = state.images[state.current];
    const tab = activeImageHistoryTab();
    const hadHistory = !!window.CVWorkspace.history.current(tab);
    if (!mainImg.complete || mainImg.naturalWidth === 0) {
      showToast(CVI18n.pack().toast_image_not_ready, 'error');
      return;
    }

    showToast(CVI18n.t('toast_saving_copy'), 'info');

    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');

      const iw = mainImg.naturalWidth;
      const ih = mainImg.naturalHeight;
      const rotation = state.currentRotation;

      if (rotation === 90 || rotation === 270) {
        canvas.width = ih;
        canvas.height = iw;
      } else {
        canvas.width = iw;
        canvas.height = ih;
      }

      const rad = rotation * Math.PI / 180;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(mainImg, -iw / 2, -ih / 2);

      const exported = canvasExport(canvas, targetPath);
      const result = await saveWorkspaceImage({
        filePath: exported.filePath,
        buffer: exported.buffer
      });

      if (result.success) {
        const currentPath = imageDiskPath(im);
        const savedPath = result.filePath || exported.filePath;
        if (window.electronAPI.registerPaths) {
          await window.electronAPI.registerPaths([savedPath]);
        }

        if (currentPath && window.CVTabs.pathKey(currentPath) !== window.CVTabs.pathKey(savedPath)) {
          await openImagePath(savedPath, { afterEdit: true });
          showModeHud(CVI18n.t('hud_copy_saved'));
          return;
        }

        await bindImageToDiskPath(im, savedPath);
        if (tab && hadHistory && window.CVWorkspace.model.active === tab && state.images[state.current] === im) {
          commitImageHistorySave(tab, im, canvas, exported.dataUrl, rotation);
        }

        state.currentRotation = 0; state.visualRotation = 0;
        state.hasChanges = false;
        buildSidebar();
        showImage(state.current, null, true);
        showModeHud(CVI18n.t('hud_image_saved'));
      } else {
        showToast(result.error || 'ERROR', 'error');
      }
    } catch (e) {
      console.error('Error in saveAsPath:', e);
      showToast(CVI18n.t('toast_error_detail', { message: e.message || 'Unknown' }), 'error');
    }
  });
}

/**
 * Load a sidebar thumbnail.
 * Non-current thumbs wait for mainImageReady so opening a large file is not
 * starved by bulk nativeImage thumb work on a heavy folder.
 * @param {number} i
 * @param {HTMLImageElement} imgEl
 * @param {{ priority?: boolean }} [opts]
 */
async function loadThumb(i, imgEl, opts) {
  if (!state.sidebarOpen || !imgEl) return;
  const im = state.images[i];
  if (!im) return;
  if (window.CVYouTubeSource.isYouTube(im)) return;
  const seq = state.openSeq;
  const isLive = () => seq === state.openSeq && state.images[i] === im && imgEl.isConnected;
  const key = im.file?.path || im.url || im;

  // Reuse cached thumb URL — avoids waiting or duplicate IPC when already hydrated
  if (im.thumbUrl) {
    setSidebarThumbSrc(i, imgEl);
    return;
  }

  const isCurrent = i === state.currentIdx || i === state.current;
  const priority = !!(opts && opts.priority) || isCurrent;
  const mainIsVideo = state.mainImageReadyIdx >= 0 && window.CVFormats.isVideo(state.images[state.mainImageReadyIdx]);

  // Let the opened media claim disk/CPU/GPU first. Video thumbnails spawn a
  // hidden BrowserWindow decoder, so wait for mainImageReady even for the
  // active video and while a main video is decoding its first frame.
  if (state.mainImageReady && (window.CVFormats.isVideo(im) || mainIsVideo || (!priority && state.mainImageReadyIdx !== i))) {
    try { await state.mainImageReady; } catch (_) { /* ignore */ }
  }
  if (!isLive()) return;

  // Re-check after awaiting mainImageReady in case another caller populated it
  if (im.thumbUrl) {
    setSidebarThumbSrc(i, imgEl);
    return;
  }

  // Coalesce concurrent requests for the same index
  if (thumbLoadInflight.has(key)) {
    try { await thumbLoadInflight.get(key); } catch (_) { /* ignore */ }
    if (isLive() && im.thumbUrl) {
      setSidebarThumbSrc(i, imgEl);
    }
    return;
  }

  const work = (async () => {
    if (isElectron && im.file && im.file.path && window.electronAPI.getThumbnail) {
      // Audio asks for embedded cover art: the handler falls back to null when
      // the tags carry no picture, and the generic note icon is used instead.
      const wantsCover = window.CVFormats.isAudio(im);
      const thumbUrl = await window.electronAPI.getThumbnail(im.file.path, { priority, coverArt: wantsCover });
      if (thumbUrl) {
        im.thumbUrl = thumbUrl;
        recordCachedThumb(im.file.path, thumbUrl);
        return;
      } else {
        // No cover in the tags is normal, not a failure: keep the note icon.
        if (!wantsCover) im.thumbFailed = true;
      }
    }
  })();

  thumbLoadInflight.set(key, work);
  try {
    await work;
  } finally {
    if (thumbLoadInflight.get(key) === work) thumbLoadInflight.delete(key);
  }
  if (!isLive()) return;

  if (im.thumbUrl) {
    setSidebarThumbSrc(i, imgEl);
    return;
  }

  setSidebarThumbSrc(i, imgEl);
}

function isGifImage(im) {
  const pathOrName = (im && imageDiskPath(im)) || (im && im.file && im.file.name) || '';
  return /\.gif$/i.test(pathOrName);
}

function areAnimatedGifsEnabled() {
  return !state.settings || !state.settings.app || state.settings.app.animateGifs !== false;
}

/**
 * Capture one GIF frame as a data URL so Chromium cannot continue animating it.
 * The original media URL remains in the image entry and is restored when the
 * setting is enabled again.
 */
function freezeGifFrame(im, sourceUrl) {
  if (!im || !isGifImage(im) || areAnimatedGifsEnabled()) return Promise.resolve('');
  if (im.staticUrl) return Promise.resolve(im.staticUrl);

  return new Promise((resolve) => {
    const source = mainImg && mainImg.naturalWidth > 0 && mainImg.src === sourceUrl
      ? mainImg
      : new Image();
    // cvlocal media is cross-origin to the file:// document, so the canvas stays
    // tainted unless the image is requested in CORS mode (Chromium 156+).
    source.crossOrigin = 'anonymous';
    const capture = () => {
      try {
        const width = source.naturalWidth || source.width;
        const height = source.naturalHeight || source.height;
        if (!width || !height) return resolve('');
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(source, 0, 0, width, height);
        im.staticUrl = canvas.toDataURL('image/png');
        resolve(im.staticUrl);
      } catch (_) {
        // A cached static thumbnail is a lower-resolution but still non-animated
        // fallback if the browser refuses to export the source frame.
        resolve(im.thumbUrl || '');
      }
    };

    if (source === mainImg) {
      capture();
    } else {
      source.onload = capture;
      source.onerror = () => resolve(im.thumbUrl || '');
      source.src = sourceUrl;
    }
  });
}

function syncGifAnimationSetting() {
  if (sidebar) {
    state.images.forEach((_, i) => refreshSidebarGifAnimation(i));
  }

  const im = state.images[state.current];
  if (!im || !isGifImage(im)) return;
  const sourceUrl = getUrl(state.current);
  if (!sourceUrl) return;

  if (areAnimatedGifsEnabled()) {
    // Re-capture if the user disables playback again later.
    im.staticUrl = null;
    if (mainImg.src !== sourceUrl) mainImg.src = sourceUrl;
    return;
  }

  freezeGifFrame(im, sourceUrl).then((staticUrl) => {
    if (staticUrl && state.images[state.current] === im && !areAnimatedGifsEnabled()) {
      mainImg.src = staticUrl;
    }
  });
}

function getSidebarThumbUrl(i) {
  const im = state.images[i];
  if (!im) return '';
  if (im.thumbUrl) return im.thumbUrl;
  if (window.CVFormats.isAudio(im)) return 'assets/audio-thumbnail.svg';
  if (isGifImage(im) || window.CVFormats.isPlayable(im)) return '';
  return getUrl(i);
}

function getSidebarGifAnimatedUrl(i) {
  const im = state.images[i];
  if (!im || !isGifImage(im)) return '';
  return getUrl(i);
}

function shouldAnimateSidebarThumb(i, item) {
  const im = state.images[i];
  return !!(areAnimatedGifsEnabled() && im && isGifImage(im) && item &&
    (item.classList.contains('active') || item.matches(':hover')));
}

function setSidebarThumbSrc(i, imgEl) {
  if (!imgEl) return;
  const nextSrc = getSidebarThumbUrl(i);
  if (!nextSrc) return;
  imgEl.onload = () => {
    imgEl.style.opacity = '1';
    refreshSidebarGifAnimation(i);
  };
  if (imgEl.src !== nextSrc) {
    imgEl.src = nextSrc;
  } else if (imgEl.complete && imgEl.naturalWidth > 0) {
    imgEl.style.opacity = '1';
    refreshSidebarGifAnimation(i);
  }
}

function refreshSidebarGifAnimation(i) {
  if (!sidebar) return;
  const item = sidebar.querySelector(`.thumb-item[data-index="${i}"]`);
  if (!item) return;
  const im = state.images[i];
  const staticImg = item.querySelector('.thumb-static');
  const animatedImg = item.querySelector('.thumb-animated');
  if (!animatedImg) return;

  const shouldAnimate = shouldAnimateSidebarThumb(i, item);
  const staticReady = !!(im && im.thumbUrl && staticImg && staticImg.style.opacity !== '0');
  if (!shouldAnimate || !staticReady) {
    animatedImg.classList.remove('is-visible');
    return;
  }

  const nextSrc = getSidebarGifAnimatedUrl(i);
  if (!nextSrc) return;
  if (animatedImg.src === nextSrc && animatedImg.complete && animatedImg.naturalWidth > 0) {
    animatedImg.classList.add('is-visible');
    return;
  }
  animatedImg.classList.remove('is-visible');
  animatedImg.onload = () => {
    if (shouldAnimateSidebarThumb(i, item)) animatedImg.classList.add('is-visible');
  };
  animatedImg.onerror = () => { animatedImg.classList.remove('is-visible'); };
  if (animatedImg.src !== nextSrc) animatedImg.src = nextSrc;
}

/** Ensure the active sidebar thumb is requested with high priority. */
function schedulePriorityThumb(idx) {
  if (!state.sidebarOpen) return;
  const item = sidebar && sidebar.querySelector(`.thumb-item[data-index="${idx}"]`);
  const img = item && item.querySelector('.thumb-static');
  if (img) loadThumb(idx, img, { priority: true });
}

function registerCanvasInteraction() {
  state.lastCanvasInteraction = Date.now();
  const radarEl = $('footer-radar');
  if (radarEl && radarEl.classList.contains('scanning')) {
    radarEl.classList.add('paused');
  }
}

function updateThumbProgress(p, t, _paused = false) {
  const total = t !== undefined ? t : state.images.length;
  const pct = total > 0 ? Math.round((p / total) * 100) : 0;
  $('radar-pct').textContent = pct + '%';
  $('radar-count').textContent = `[${p}/${total}]`;

  const radarEl = $('footer-radar');
  if (radarEl) {
    const active = state.scanInProgress && p < total && !_paused;
    if (active) {
      radarEl.classList.add('scanning');
      const isPaused = Date.now() - state.lastCanvasInteraction < SCAN_PAUSE_GRACE_MS;
      radarEl.classList.toggle('paused', isPaused);
    } else {
      radarEl.classList.remove('scanning');
      radarEl.classList.remove('paused');
    }
  }
}

function getUrl(i) {
  const im = state.images[i];
  if (!im) return '';
  if (window.CVYouTubeSource.isYouTube(im)) return im.file.path;
  if (im.missingDraft) return 'data:image/png;base64,';
  if (im.url) return im.url;

  if (im.file && im.file.path) {
    // Stable until the file changes on disk; the revision bypasses stale browser bytes.
    im.url = mediaUrl(im.file.path, im.diskRevision || null);
  } else if (im.file) {
    im.url = URL.createObjectURL(im.file);
    if (!window.CVFormats.isPlayable(im)) im.thumbUrl = im.url;
  }
  return im.url;
}

function updateSidebarActive() {
  const v = sidebarVirtual;
  const activePos = v.position.get(state.current);
  // The active card may sit outside the rendered window: scroll there first
  // so the loop below always finds it.
  if (activePos !== undefined && (activePos < v.start || activePos >= v.end)) {
    const scroller = $('sidebar-scroll');
    if (scroller) {
      scroller.scrollTop = Math.max(0, activePos * v.cardH - scroller.clientHeight / 2);
      renderSidebarWindow();
    }
  }
  const nextIndex = state.current;
  sidebar.querySelectorAll('.thumb-item').forEach((el) => {
    const idx = parseInt(el.dataset.index, 10);
    const active = idx === nextIndex;
    // Only the card that lost the state and the one that gained it need work.
    // Touching every card re-reads thumbnails and runs a query per card.
    if (!active && !el.classList.contains('active')) return;
    el.classList.toggle('active', active);
    const im = state.images[idx];
    const img = el.querySelector('.thumb-static');
    // Reuse an existing thumbnail only: assigning the full-size URL would
    // bypass the lazy loader, which owns when each card may load.
    if (img && im && im.thumbUrl) setSidebarThumbSrc(idx, img);
    refreshSidebarGifAnimation(idx);
  });
  // Scroll into view
  const active = sidebar.querySelector('.thumb-item.active');
  if (active) active.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ── SHOW IMAGE ──
// One-shot chrome settle after first paint (no polling).
function stabilizeUI() {
  const tb = $('topbar');
  const sb = $('statusbar');
  if (tb) {
    tb.style.display = 'flex';
    tb.style.height = '48px';
    tb.style.background = 'var(--cyber-panel)';
  }
  if (sb) {
    sb.style.display = 'flex';
    sb.style.height = '28px';
  }
}
if (document.readyState === 'complete') stabilizeUI();
else window.addEventListener('load', stabilizeUI, { once: true });

function showImage(idx, direction, isInitial = false) {
  if (idx < 0 || idx >= state.images.length) return;
  if (state.transitioning && direction !== null && !window.CVFormats.isPlayable(state.images[state.current])) return;
  if (!window.CVWorkspace.beforeShow(state.images[idx])) return;
  if (direction) window.CVVideo.prepareNavigation(state.images[idx]);
  window.CVYouTube.unload();
  window.CVVideo.unload();
  if (state.resolveMainImage) state.resolveMainImage();
  const seq = state.openSeq;
  const image = state.images[idx];
  const loadToken = state.imageSeq = (state.imageSeq || 0) + 1;
  const isLive = () => seq === state.openSeq && state.imageSeq === loadToken && state.images.includes(image);

  clearImageError();
  state.transitioning = true;

  let resolveMainReady = null;
  state.mainImageReadyIdx = idx;
  state.mainImageReady = new Promise((resolve) => {
    resolveMainReady = resolve;
  });
  const markMainReady = () => {
    if (typeof resolveMainReady === 'function') {
      resolveMainReady();
      resolveMainReady = null;
    }
    if (state.resolveMainImage === markMainReady) state.resolveMainImage = null;
  };
  state.resolveMainImage = markMainReady;

  const doLoad = () => {
    if (!isLive()) { markMainReady(); return; }
    idx = state.images.indexOf(image);
    syncCurrentIndex(idx);
    updateSidebarActive();
    updateCounter();
    updateFileStats();
    updateFavButtonState();

    const restoredView = window.CVWorkspace.viewFor(image);
    state.currentRotation = restoredView?.currentRotation || 0;
    state.visualRotation = restoredView?.visualRotation || 0;
    state.hasChanges = !!restoredView?.hasChanges;
    // Exit any leftover crop mode (e.g. new image opened from the OS while a
    // previous crop was unconfirmed - common with close-to-tray + file association).
    exitCropMode();
    syncRotationState();

    mainImg.style.transform = `rotate(${state.visualRotation}deg)`;

    spinner.classList.add('active');
    mainImg.classList.remove('loaded', 'slide-in-left', 'slide-in-right', 'slide-out-left', 'slide-out-right');
    
    // Scroll inteligente: 'center' para carga inicial/manual, 'nearest' para navegación
    const activeThumb = sidebar.querySelector(`.thumb-item[data-index="${idx}"]`);
    if (activeThumb) {
      activeThumb.scrollIntoView({ 
        behavior: isInitial ? 'auto' : 'smooth', 
        block: isInitial ? 'center' : 'nearest' 
      });
    }

    // Active thumb ASAP (priority IPC); bulk thumbs wait for main paint
    schedulePriorityThumb(idx);

    const url = getUrl(idx);
    const im = state.images[idx];
    
    // Update the permanent window title and the fullscreen-only banner.
    syncFilenameDisplays(im);

    if (window.CVYouTubeSource.isYouTube(im)) {
      window.CVYouTube.load(im, markMainReady);
      updateHUDStates();
      return;
    }
    if (window.CVFormats.isPlayable(im)) {
      state.currentRotation = 0; state.visualRotation = 0; state.hasChanges = false;
      window.CVVideo.load(im, url, markMainReady);
      updateHUDStates();
      return;
    }
    mainImg.hidden = false;
    window.CVVideo.syncTools();

    if (im.loaded) {
      if (areAnimatedGifsEnabled() || !isGifImage(im)) {
        displayImage(url, im.w, im.h, direction);
        markMainReady();
      } else {
        freezeGifFrame(im, url).then((staticUrl) => {
          if (!isLive() || state.images[state.current] !== im) {
            markMainReady();
            return;
          }
          const displayUrl = areAnimatedGifsEnabled() ? url : (staticUrl || url);
          displayImage(displayUrl, im.w, im.h, direction);
          markMainReady();
        });
      }
    } else {
      // Decode directly on mainImg instead of a throwaway Image(). displayImage()
      // reassigning the same URL is a no-op once loaded, so this is one fetch + decode
      // (the previous temp Image() forced a redundant second fetch + decode).
      const isCurrentImage = () => isLive() && state.images[state.current] === im;
      const onMainLoad = () => {
        if (!isCurrentImage()) {
          if (mainImg.onload === onMainLoad) mainImg.onload = null;
          if (mainImg.onerror === onMainError) mainImg.onerror = null;
          markMainReady();
          return;
        }
        im.loaded = true;
        im.w = mainImg.naturalWidth;
        im.h = mainImg.naturalHeight;
        if (mainImg.onload === onMainLoad) mainImg.onload = null;
        clearImageError();
        freezeGifFrame(im, url).then((staticUrl) => {
          if (!isLive() || state.images[state.current] !== im) {
            markMainReady();
            return;
          }
          const displayUrl = (!areAnimatedGifsEnabled() && staticUrl) ? staticUrl : url;
          displayImage(displayUrl, im.w, im.h, direction);
          markMainReady();
        });
      };
      const onMainError = () => {
        const isCurrent = isCurrentImage();
        if (mainImg.onload === onMainLoad) mainImg.onload = null;
        if (mainImg.onerror === onMainError) mainImg.onerror = null;
        if (!isCurrent) {
          markMainReady();
          return;
        }
        spinner.classList.remove('active');
        state.transitioning = false;
        im.loaded = false;
        im.w = 0; im.h = 0;
        clearImageError();
        setImageError(im);
        markMainReady();
      };
      mainImg.onload = onMainLoad;
      mainImg.onerror = onMainError;
      mainImg.src = url;
    }

    // Preload adjacent only after main has a chance to start (and prefers short range)
    setTimeout(() => {
      // Delay adjacent full-res preload slightly more on initial open
      if (isLive()) preloadAdjacent(state.images.indexOf(image));
    }, isInitial ? 200 : 80);
  };

  // Animate OUT current image
  if (direction && mainImg.classList.contains('loaded')) {
    const outClass = direction === 'left' ? 'slide-out-left' : 'slide-out-right';
    mainImg.classList.add(outClass);
    setTimeout(doLoad, 80);
  } else {
    // Clear stale inline opacity so removing .loaded actually hides the previous
    // image (CSS opacity:0) while the new one decodes — without this the inline
    // '1' kept the old frame visible until the new src finished loading.
    mainImg.style.opacity = '';
    mainImg.style.transition = 'none'; // Sin transición para máxima velocidad inicial
    doLoad();
  }
}

// Bumped per slide transition so a late timer cannot settle a newer one.
let imageTransitionToken = 0;

function displayImage(url, w, h, direction) {
  const target = window.CVVideo.active() ? window.CVVideo.element : mainImg;
  const restoredView = window.CVWorkspace.restoreView(w, h);
  // On navigation, return to the user's selected view mode (Fit / 1:1) when the
  // "reset to selected" preference is on; otherwise keep the live zoom ('custom').
  if (!restoredView && state.settings && state.settings.app && state.settings.app.navZoomMode !== 'keep' && state.selectedViewMode) {
    state.viewMode = state.selectedViewMode;
  }
  spinner.classList.remove('active');
  if (target === mainImg) mainImg.src = url;
  target.classList.remove('slide-in-left', 'slide-in-right', 'slide-out-left', 'slide-out-right');

  target.style.width  = w + 'px';
  target.style.height = h + 'px';

  if (restoredView) {
    // Each tab restores its own viewport, independently of folder navigation preferences.
  } else if (state.viewMode === 'auto') {
    const { vw, vh } = viewerFitSize();
    const view = CVMedia.initialContainedView(w, h, vw, vh, getOriginalZoom(), target !== mainImg);
    state.viewMode = view.viewMode;
    state.zoom = view.zoom;
    state.panX = 0;
    state.panY = 0;
  } else if (state.viewMode === 'original') {
    state.zoom = getOriginalZoom();
    state.panX = 0;
    state.panY = 0;
  } else if (state.viewMode === 'custom') {
    state.panX = 0;
    state.panY = 0;
  } else { // 'fit'
    const { vw, vh } = viewerFitSize();
    if (w && h) {
      state.zoom = Math.min(vw / w, vh / h);
    } else {
      state.zoom = 1;
    }
    state.panX = 0;
    state.panY = 0;
  }
  applyTransform(false);
  updateFileStats();
  // Returning to a tab whose crop was left open: re-enter the mode with the
  // remembered selection, on top of the restored view and rotation.
  if (restoredView && target === mainImg) {
    const backTab = window.CVWorkspace.model.active;
    if (backTab && backTab.pendingCrop) restorePendingCrop(backTab);
  }

  if (direction) {
    const inClass = direction === 'left' ? 'slide-in-left' : 'slide-in-right';
    mainImg.style.opacity = ''; // Limpiar opacidad inline para dejar que el CSS actúe
    mainImg.classList.add('loaded', inClass);
    // A window that does not paint (hidden, throttled, reduced motion) never
    // fires animationend, which used to leave navigation blocked forever.
    // Settle from a timer as well, ignoring stale transitions.
    const token = ++imageTransitionToken;
    const settle = () => {
      if (token !== imageTransitionToken) return;
      mainImg.classList.remove('slide-in-left', 'slide-in-right');
      state.transitioning = false;
    };
    mainImg.addEventListener('animationend', settle, { once: true });
    setTimeout(settle, 400);
  } else {
    target.style.opacity = ''; // Limpiar opacidad inline
    target.classList.add('loaded');
    state.transitioning = false;
  }
}

// ── PRELOAD ──
function preloadAdjacent(idx) {
  const seq = state.openSeq;
  for (let d = 1; d <= PRELOAD_RANGE; d++) {
    [idx + d, idx - d].forEach(i => {
      if (i >= 0 && i < state.images.length && !state.images[i].loaded && !window.CVFormats.isPlayable(state.images[i])) {
        const url = getUrl(i);
        if (state.preloadCache.has(url)) return;

        const tmp = new Image();
        const im = state.images[i];
        tmp._cvImage = im;
        
        // Mantener el tamaño de la caché bajo control (ej. máximo 15 imágenes precargadas)
        if (state.preloadCache.size > 15) {
          const [firstKey, entry] = state.preloadCache.entries().next().value;
          state.preloadCache.delete(firstKey);
          // An evicted Image must not fire onload later and claim pixels that
          // are no longer cached; the byte-limit eviction below does the same.
          if (entry._cvImage) entry._cvImage.loaded = false;
          entry.onload = null; entry.onerror = null; entry.removeAttribute('src');
        }
        
        state.preloadCache.set(url, tmp);

        tmp.onload = () => {
          if (seq !== state.openSeq || state.images[i] !== im) return;
          im.loaded = true;
          im.w = tmp.naturalWidth;
          im.h = tmp.naturalHeight;
          let decodedBytes = [...state.preloadCache.values()].reduce((bytes, entry) => bytes + entry.naturalWidth * entry.naturalHeight * 4, 0);
          for (const [key, entry] of state.preloadCache) {
            if (decodedBytes <= 96 * 1024 * 1024) break;
            decodedBytes -= entry.naturalWidth * entry.naturalHeight * 4;
            state.preloadCache.delete(key);
            if (entry._cvImage) entry._cvImage.loaded = false;
            entry.onload = null; entry.onerror = null; entry.removeAttribute('src');
          }
        };
        tmp.src = url;
      }
    });
  }
}
// ── IMAGE ROTATION & SAVE ──
function activeImageHistoryTab() {
  const image = state.images[state.current];
  return window.CVWorkspace.model.tabs.find(tab => tab.image === image) || null;
}

function imageHistoryIdentity(image) {
  return { path: imageDiskPath(image) || '', diskFingerprint: image.diskFingerprint || '' };
}

function applyImageFileCheckResult(image, result, tab = window.CVWorkspace.model.tabs.find(item => item.image === image) || null, { activating = false } = {}) {
  if (!result) return;
  const active = window.CVWorkspace.model.active?.image === image && state.images[state.current] === image;
  if (!active && !activating) return;
  if (tab) {
    window.CVWorkspace.history.syncDisk(tab, imageHistoryIdentity(image));
    if (active && window.CVWorkspace.history.current(tab)?.pending && !state.hasChanges) {
      state.hasChanges = true;
      syncRotationState();
      updateHUDStates();
    }
  }
  if (result.conflict) {
    if (tab) tab.view.hasChanges = true;
    if (tab && window.CVWorkspace.history.markExternal(tab) && active && !state.hasChanges) {
      state.hasChanges = true;
      syncRotationState();
      updateHUDStates();
    }
    if (!image.diskConflictNotified) {
      image.diskConflictNotified = true;
      showToast(CVI18n.pack().toast_image_external_conflict, 'warning');
    }
    return;
  }
  const revision = image.diskRevision || 0;
  if (active && result.changed && revision > (image.fileCheckRevision || 0)) {
    image.fileCheckRevision = revision;
    if (window.CVWorkspace.refresh(image) && !result.missing) {
      showToast(CVI18n.t('toast_image_reloaded'), 'success');
    }
  }
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Snapshot encoding failed')), 'image/png');
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, base64] = dataUrl.split(',');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: header.match(/data:([^;]+)/)?.[1] || 'image/png' });
}

async function captureImageHistorySnapshot(tab, { canvas = null, rotation = state.currentRotation, pending = state.hasChanges, kind = 'metadata' } = {}) {
  const image = tab.image;
  const width = canvas?.width || mainImg.naturalWidth;
  const height = canvas?.height || mainImg.naturalHeight;
  const reason = window.CVWorkspace.history.validateDimensions(width, height);
  if (reason) return { ok: false, reason };
  if (imageDiskPath(image) && !image.diskFingerprint) await imageFileSync.markBaseline(image);
  let source = canvas;
  if (!source) {
    source = document.createElement('canvas');
    source.width = width;
    source.height = height;
    const ctx = source.getContext('2d');
    if (!ctx) return { ok: false, reason: 'capture-failed' };
    ctx.drawImage(mainImg, 0, 0);
  }
  try {
    const blob = await canvasToPngBlob(source);
    return { ok: true, snapshot: { blob, width, height, rotation, pending, kind, ...imageHistoryIdentity(image) } };
  } catch (_) {
    return { ok: false, reason: 'capture-failed' };
  }
}

function showImageHistoryUnavailable() {
  showToast(CVI18n.pack().toast_image_history_unavailable, 'warning');
}

async function ensureImageHistoryBaseline(tab) {
  if (window.CVWorkspace.history.current(tab)) return true;
  const captured = await captureImageHistorySnapshot(tab, { pending: state.hasChanges });
  if (!captured.ok) return false;
  const result = window.CVWorkspace.history.baseline(tab, captured.snapshot);
  return result.ok;
}

async function applySavedImageHistory(tab, image, canvas, exported) {
  const identity = imageHistoryIdentity(image);
  const hadHistory = !!window.CVWorkspace.history.current(tab);
  const recorded = hadHistory ? window.CVWorkspace.history.append(tab, {
    blob: dataUrlToBlob(exported.dataUrl),
    width: canvas.width,
    height: canvas.height,
    rotation: 0,
    pending: false,
    kind: 'pixels',
    ...identity
  }) : { ok: false, reason: 'unavailable' };
  if (!recorded.ok) {
    window.CVWorkspace.clearHistory(tab);
    if (hadHistory) showImageHistoryUnavailable();
  }
  const url = recorded.ok ? URL.createObjectURL(recorded.state.blob) : mediaUrl(imageDiskPath(image), Date.now());
  try {
    mainImg.onload = null;
    mainImg.onerror = null;
    mainImg.src = url;
    await mainImg.decode();
  } catch (_) {
    URL.revokeObjectURL(url);
    window.CVWorkspace.clearHistory(tab);
    showImageHistoryUnavailable();
    return false;
  }
  if (window.CVWorkspace.model.active !== tab || state.images[state.current] !== image) {
    URL.revokeObjectURL(url);
    return false;
  }
  if (recorded.ok) window.CVWorkspace.setHistoryOverride(image, recorded.state, url);
  else {
    image.url = url;
    image.loaded = true;
  }
  image.w = canvas.width;
  image.h = canvas.height;
  state.currentRotation = 0;
  state.visualRotation = 0;
  state.hasChanges = false;
  state.panX = 0;
  state.panY = 0;
  mainImg.style.transition = 'none';
  mainImg.style.transform = 'none';
  mainImg.style.filter = adjustState.originalFilter || '';
  syncRotationState();
  updateHUDStates();
  updateFileStats();
  buildSidebar();
  fitToWindow(image.w, image.h);
  requestAnimationFrame(() => {
    mainImg.style.transition = 'transform 0.4s cubic-bezier(0.4, 0, 0.2, 1)';
  });
  return true;
}

function commitImageHistorySave(tab, image, canvas, dataUrl, rotation) {
  if (!tab) return;
  const identity = imageHistoryIdentity(image);
  const source = {
    blob: dataUrlToBlob(dataUrl),
    width: canvas.width,
    height: canvas.height,
    ...identity
  };
  const result = window.CVWorkspace.history.status(tab).pixelEdits
    ? window.CVWorkspace.history.replaceCurrent(tab, { ...source, rotation: 0, pending: false, kind: 'pixels' })
    : window.CVWorkspace.history.rebaseRotation(tab, source, rotation, identity);
  if (result.ok) {
    const url = URL.createObjectURL(result.state.blob);
    window.CVWorkspace.setHistoryOverride(image, result.state, url);
  } else {
    window.CVWorkspace.clearHistory(tab);
    showImageHistoryUnavailable();
  }
}

function currentImageHistoryPending() {
  const snapshot = window.CVWorkspace.history.current(activeImageHistoryTab());
  return !!snapshot?.pending || state.hasChanges || state.currentRotation !== 0;
}

function isRotationPreviewPending() {
  if (state.current < 0 || state.isCropping || !currentImageHistoryPending()) return false;
  const snapshot = window.CVWorkspace.history.current(activeImageHistoryTab());
  return !!snapshot?.pending || state.settings.app.autoSaveRotation !== true;
}

async function restoreImageHistoryPreview(preview) {
  const tab = preview.tab;
  const image = tab.image;
  if (window.CVWorkspace.model.active !== tab || state.images[state.current] !== image) return false;
  if (state.transitioning || !mainImg.complete || !mainImg.naturalWidth) return false;
  mainImg.onload = null;
  mainImg.onerror = null;
  const url = URL.createObjectURL(preview.state.blob);
  const rollback = () => {
    if (mainImg.src !== url) return;
    mainImg.onload = null;
    mainImg.onerror = null;
    mainImg.src = image.url || mediaUrl(imageDiskPath(image), Date.now());
  };
  try {
    mainImg.src = url;
    await mainImg.decode();
  } catch (_) {
    rollback();
    URL.revokeObjectURL(url);
    showImageHistoryUnavailable();
    return false;
  }
  if (window.CVWorkspace.model.active !== tab || state.images[state.current] !== image) {
    rollback();
    URL.revokeObjectURL(url);
    return false;
  }
  if (!window.CVWorkspace.history.commit(preview)) {
    rollback();
    URL.revokeObjectURL(url);
    return false;
  }
  window.CVWorkspace.history.syncDisk(tab, imageHistoryIdentity(image));
  const restored = window.CVWorkspace.history.current(tab);
  const sizeChanged = image.w !== restored.width || image.h !== restored.height;
  window.CVWorkspace.setHistoryOverride(image, restored, url);
  if (mainImg.src !== image.url) mainImg.src = image.url;
  state.currentRotation = restored.rotation;
  state.visualRotation = restored.rotation;
  state.hasChanges = restored.pending || restored.rotation !== 0;
  mainImg.style.transition = 'none';
  mainImg.style.transform = `rotate(${state.visualRotation}deg)`;
  syncRotationState();
  updateHUDStates();
  updateFileStats();
  buildSidebar();
  if (sizeChanged) fitToWindow(image.w, image.h); else applyTransform(false);
  return true;
}

let imageOperationQueue = Promise.resolve();
function queueImageOperation(task) {
  const result = imageOperationQueue.then(async () => {
    while (imageFileCheckPromise) await imageFileCheckPromise;
    return task();
  }).catch(error => {
    console.error('Unable to update image history:', error);
    showImageHistoryUnavailable();
    return false;
  });
  imageOperationQueue = result;
  return result;
}

function moveImageHistory(direction) {
  return queueImageOperation(async () => {
    if (window.CVVideo.active() || state.current < 0 || window.CVWorkspace.busy) return false;
    const tab = activeImageHistoryTab();
    if (!tab) return false;
    const preview = direction === 'undo'
      ? window.CVWorkspace.history.previewUndo(tab)
      : window.CVWorkspace.history.previewRedo(tab);
    if (!preview) return false;
    return window.CVWorkspace.edit(() => restoreImageHistoryPreview(preview)).finally(updateHUDStates);
  });
}

function rotate(deg) {
  return queueImageOperation(() => rotateNow(deg));
}

async function rotateNow(deg) {
  if (window.CVVideo.active()) return;
  if (window.CVWorkspace.busy) return;
  if (state.current === -1) return;

  // Seguridad: Si estamos recortando, cancelar recorte antes de rotar
  if (state.isCropping) {
    state.isCropping = false;
    $('crop-overlay').classList.remove('active');
  }

  const tab = activeImageHistoryTab();
  const image = state.images[state.current];
  let source = tab ? window.CVWorkspace.history.current(tab) : null;
  if (tab && !source) {
    const captured = await captureImageHistorySnapshot(tab, { pending: state.hasChanges });
    if (!captured.ok) {
      showImageHistoryUnavailable();
    } else if (window.CVWorkspace.model.active === tab && state.images[state.current] === image) {
      const result = window.CVWorkspace.history.baseline(tab, captured.snapshot);
      if (result.ok) {
        source = result.state;
        const url = URL.createObjectURL(source.blob);
        window.CVWorkspace.setHistoryOverride(image, source, url);
      } else {
        showImageHistoryUnavailable();
      }
    } else {
      return;
    }
  }
  if (window.CVWorkspace.model.active !== tab || state.images[state.current] !== image) return;

  // visualRotation accumulates continuously (no wrap) so the CSS animation always
  // turns the short way toward the pressed direction; currentRotation stays
  // normalized [0,360) for save/dimension logic.
  state.visualRotation += deg;
  state.currentRotation = ((state.visualRotation % 360) + 360) % 360;

  mainImg.style.transition = 'transform 0.4s cubic-bezier(0.4, 0, 0.2, 1)';
  mainImg.style.transform = `rotate(${state.visualRotation}deg)`;
  state.hasChanges = state.currentRotation !== 0 || !!source?.pending || state.hasChanges;
  if (tab && source) {
    const result = window.CVWorkspace.history.append(tab, {
      ...source,
      rotation: state.currentRotation,
      pending: state.hasChanges,
      ...imageHistoryIdentity(image)
    });
    if (result.ok) {
      const url = URL.createObjectURL(result.state.blob);
      window.CVWorkspace.setHistoryOverride(image, result.state, url);
    } else {
      window.CVWorkspace.clearHistory(tab);
      showImageHistoryUnavailable();
    }
  }
  syncRotationState();
  updateHUDStates();
  showModeHud(CVI18n.interpolate(CVI18n.t('hud_rotated'), { degrees: state.currentRotation }), true);
  if (state.settings.app.autoSaveRotation === true) {
    try { await saveCurrent(); } catch (_) { /* the save handler reports failures */ }
  }
}

// ── IMAGE FLIP (permanent copy) ──
async function flipImage(axis) {
  if (window.CVVideo.active()) return;
  return window.CVWorkspace.edit(async () => {
    // 'h' = horizontal mirror (X), 'v' = vertical mirror (Y)
    if (!checkImageLoaded()) return;
    const idx = state.current;
    if (idx === undefined || idx === -1) return;
    const im = state.images[idx];
    if (!im || !mainImg || !mainImg.naturalWidth) return;

    // Cancel any pending (unconfirmed) rotation — flip always applies to the original
    if (state.currentRotation !== 0 || state.hasChanges) {
      state.currentRotation = 0; state.visualRotation = 0;
      state.hasChanges = false;
      mainImg.style.transition = 'none';
      mainImg.style.transform = 'none';
      syncRotationState();
      updateHUDStates();
    }

    const i18nLang = CVI18n.pack();

    let fpath = imageDiskPath(im);
    if (!fpath) {
      fpath = await ensureImageDiskPath(im);
      if (!fpath) return;
    }

    showToast(i18nLang.toast_flipping, 'info');

    const iw = mainImg.naturalWidth;
    const ih = mainImg.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = iw;
    canvas.height = ih;
    const ctx = canvas.getContext('2d');

    ctx.save();
    ctx.translate(iw / 2, ih / 2);
    if (axis === 'h') ctx.scale(-1, 1);
    else ctx.scale(1, -1);
    ctx.drawImage(mainImg, -iw / 2, -ih / 2);
    ctx.restore();

    const exported = canvasExport(canvas, fpath);
    const result = await saveWorkspaceImage({
      filePath: exported.filePath,
      buffer: exported.buffer,
      createCopy: true,
      copySuffix: '_flipped'
    });

    if (result.success) {
      const successKey = axis === 'h' ? 'toast_flip_h_success' : 'toast_flip_v_success';
      const fallback = axis === 'h'
        ? 'IMAGE FLIPPED HORIZONTALLY (COPY CREATED)'
        : 'IMAGE FLIPPED VERTICALLY (COPY CREATED)';
      showToast(i18nLang[successKey] || fallback, 'success');
      await openImagePath(result.filePath, { afterEdit: true });
    } else {
      showToast(CVI18n.t('toast_flip_error'), 'error');
    }
  });
}

function syncRotationState() {
  window.CVWorkspace.capture();
  window.CVWorkspace.render();
  window.CVWorkspace.changed();
}

function reloadDiscardedHistoryImage(image) {
  const diskPath = imageDiskPath(image);
  if (!diskPath) return false;
  void imageFileSync.markBaseline(image);
  image.url = mediaUrl(diskPath, Date.now());
  image.thumbUrl = null;
  image.loaded = false;
  delete image.staticUrl;
  window.CVWorkspace.refresh(image);
  return true;
}

function discardPendingImageHistory() {
  const tab = activeImageHistoryTab();
  const image = state.images[state.current];
  const status = tab ? window.CVWorkspace.history.status(tab) : null;
  const restored = tab ? window.CVWorkspace.history.discardPending(tab) : null;
  const reload = !restored && (!!status?.pixelEdits || !!image?.diskChanged);
  if (!restored && tab) window.CVWorkspace.clearHistory(tab);
  if (restored) {
    window.CVWorkspace.setHistoryOverride(image, restored);
    if (mainImg.src !== image.url) mainImg.src = image.url;
    image.w = restored.width;
    image.h = restored.height;
  }
  state.currentRotation = restored?.rotation || 0;
  state.visualRotation = state.currentRotation;
  state.hasChanges = restored ? !!restored.pending || restored.rotation !== 0 : false;
  if (reload) reloadDiscardedHistoryImage(image);
  return restored;
}

/** Silently cancel any pending (unconfirmed) rotation so another action (crop/resize/adjust)
 *  operates on the original orientation. No toast — mirrors the flip behaviour. */
function discardPendingRotationSilently() {
  if (!currentImageHistoryPending()) return;
  discardPendingImageHistory();
  mainImg.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)';
  mainImg.style.transform = state.currentRotation ? `rotate(${state.currentRotation}deg)` : 'none';
  syncRotationState();
  updateHUDStates();
}

/** Discard preview rotation (and leave toolbar layout untouched). */
function discardPendingChanges() {
  if (state.isCropping) {
    // Crop has its own cancel path
    const cancelBtn = $('btn-crop-cancel');
    if (cancelBtn) cancelBtn.click();
    return;
  }

  const hadRotation = currentImageHistoryPending();
  discardPendingImageHistory();
  mainImg.style.transition = 'transform 0.35s cubic-bezier(0.4, 0, 0.2, 1)';
  mainImg.style.transform = state.currentRotation ? `rotate(${state.currentRotation}deg)` : 'rotate(0deg)';
  syncRotationState();
  updateHUDStates();

  if (hadRotation) {
    const t = CVI18n.pack();
    showToast(t.toast_changes_discarded, 'info');
  }
}

// ── CROP LOGIC PRO ──
const cropState = {
  active: false,
  x: 50, y: 50, w: 200, h: 200,
  isResizing: false,
  isMoving: false,
  handle: null,
  startX: 0, startY: 0,
  startRect: {}
};

/** The current selection in image space (0..1), resolution-independent so it
 *  survives tab switches and any zoom. Null when no crop is active. */
function cropSelectionSnapshot() {
  if (!cropState.active || !cropState.imgRealRect || !cropState.imgRealRect.w || !cropState.imgRealRect.h) return null;
  const r = cropState.imgRealRect;
  return { x: (cropState.x - r.x) / r.w, y: (cropState.y - r.y) / r.h, w: cropState.w / r.w, h: cropState.h / r.h };
}

/** Re-entering crop after a tab switch restores the remembered selection
 *  identically: keep the tab's view (rotation pending included), calibrate to
 *  the visible image, then remap the snapshot onto it. */
function restorePendingCrop(tab) {
  const snap = tab && tab.pendingCrop;
  tab.pendingCrop = null;
  if (!snap) return false;
  state.isCropping = true;
  updateHUDStates(); // toggles body.crop-mode synchronously
  const cropSeq = cropState.sequence = (cropState.sequence || 0) + 1;
  const cropImage = state.images[state.current];
  setTimeout(() => {
    if (!state.isCropping || cropState.sequence !== cropSeq || state.images[state.current] !== cropImage) return;
    calibrateAndShowCrop();
    if (!cropState.active || !cropState.imgRealRect) return;
    const r = cropState.imgRealRect;
    cropState.x = r.x + snap.x * r.w;
    cropState.y = r.y + snap.y * r.h;
    cropState.w = Math.max(8, Math.min(snap.w * r.w, r.x + r.w - cropState.x));
    cropState.h = Math.max(8, Math.min(snap.h * r.h, r.y + r.h - cropState.y));
    updateCropUI();
  }, 260);
  return true;
}

/** Single source of truth for leaving crop mode: clears cropState, the overlay,
 *  body.crop-mode (via updateHUDStates) and the HUD hide classes. Idempotent. */
function exitCropMode() {
  if (!state.isCropping && !cropState.active) return;
  cropState.active = false;
  cropState.sequence = (cropState.sequence || 0) + 1;
  state.isCropping = false;
  const overlay = $('crop-overlay');
  if (overlay) overlay.classList.remove('active');
  const cropSize = $('crop-size');
  if (cropSize) cropSize.hidden = true;
  const kbd = $('kbd-hint');
  if (kbd) kbd.classList.remove('hud-hidden');
  const filename = $('viewer-filename');
  if (filename) filename.classList.remove('hud-hidden-fade');
  syncRotationState();
  updateHUDStates(); // drops body.crop-mode and refreshes HUD states
  if (typeof resetHudTimer === 'function') resetHudTimer();
}

function startCrop() {
  if (window.CVVideo.active()) return;
  if (state.current === -1) return;
  // A crop remembered from before a tab switch restores itself once the image
  // is displayed; an explicit click just brings it back.
  const activeTab = window.CVWorkspace.model.tabs.find(tab => tab.image === state.images[state.current]);
  if (activeTab && activeTab.pendingCrop) { restorePendingCrop(activeTab); return; }
  discardPendingRotationSilently();
  if (!mainImg.complete || mainImg.naturalWidth === 0) {
    showToast(CVI18n.t('toast_initializing_engine'), 'info');
    return;
  }
  
  // Enter crop mode BEFORE measuring: crop-mode removes the toolbar + statusbar
  // (window mode), so the framing must use the *final* viewport - otherwise the
  // floating crop panel ends up in stale space and looks misplaced (fullscreen
  // already has no chrome, so it was fine there).
  state.isCropping = true;
  updateHUDStates(); // toggles body.crop-mode synchronously
  
  // Smart crop framing: leave room below for crop action panel + handles
  const vw = viewerWrap.clientWidth;
  const vh = viewerWrap.clientHeight;
  const iw = mainImg.naturalWidth;
  const ih = mainImg.naturalHeight;
  const isVert = state.currentRotation === 90 || state.currentRotation === 270;
  const curW = isVert ? ih : iw;
  const curH = isVert ? iw : ih;

  // Keep handles clear of chrome: top handles stick out ~8px past the rect
  const SIDE = 32;
  const ABOVE = 48; // breathing room above top handles (was flush against edge)
  const BELOW = 124; // gap + crop-actions (buttons + single-line copy toggle)
  const availW = Math.max(120, vw - SIDE * 2);
  const availH = Math.max(120, vh - ABOVE - BELOW);

  state.viewMode = 'custom';
  state.zoom = Math.min(availW / curW, availH / curH, 1);
  state.panX = 0;
  // Bias upward so leftover space sits under the image for controls
  state.panY = (ABOVE - BELOW) / 2;
  applyTransform(true);
  
  // Wait for transform, then calibrate crop overlay to the visible image
  const cropSeq = cropState.sequence = (cropState.sequence || 0) + 1;
  const cropImage = state.images[state.current];
  setTimeout(() => {
    if (state.isCropping && cropState.sequence === cropSeq && state.images[state.current] === cropImage) calibrateAndShowCrop();
  }, 260);
}

function calibrateAndShowCrop() {
  dismissToasts();
  // DETECCIÓN POR CONTACTO FÍSICO
  const imgB = mainImg.getBoundingClientRect();
  const wrapB = viewerWrap.getBoundingClientRect();
  
  const realX = imgB.left - wrapB.left;
  const realY = imgB.top - wrapB.top;
  const realW = imgB.width;
  const realH = imgB.height;

  cropState.active = true;
  state.isCropping = true;
  if (typeof pauseSlideshow === 'function') pauseSlideshow();
  $('crop-overlay').classList.add('active');
  $('kbd-hint').classList.add('hud-hidden');
  const filename = $('viewer-filename');
  if (filename) filename.classList.add('hud-hidden-fade');
  const nav = $('nav-container');
  if (nav) nav.classList.add('hud-hidden-fade');
  const ssHud = $('slideshow-hud');
  if (ssHud) ssHud.classList.add('hud-hidden-fade');
  
  // El marco nace ABRAZANDO los bordes reales
  cropState.x = realX;
  cropState.y = realY;
  cropState.w = realW;
  cropState.h = realH;
  
  // Guardamos la referencia base para el cálculo de píxeles
  cropState.imgRealRect = { x: realX, y: realY, w: realW, h: realH };
  
  updateCropUI();
  updateCropSaveEnabled();
  syncRotationState();
  updateHUDStates();
}

/** Placed position of the crop action panel, in viewer-wrap coordinates. */
let cropActionsBox = null;

function updateCropActionsPlacement() {
  const actions = $('crop-actions');
  if (!actions || !cropState.active) { cropActionsBox = null; return; }
  const wrapW = viewerWrap.clientWidth;
  const wrapH = viewerWrap.clientHeight;
  const gap = 14;
  const panelW = actions.offsetWidth;
  const panelH = actions.offsetHeight;
  const rectTop = cropState.y;
  const rectBottom = cropState.y + cropState.h;
  const need = panelH + gap + 4;
  const roomBelow = wrapH - rectBottom;
  const roomAbove = rectTop;
  const side = roomBelow >= need ? 'below' : (roomAbove >= need ? 'above' : (roomBelow >= roomAbove ? 'below' : 'above'));
  // A frame that fills the viewer leaves no room on either side. Clamping keeps
  // the buttons inside #crop-overlay (which clips) instead of losing them.
  const absTop = Math.max(8, Math.min(side === 'below' ? rectBottom + gap : rectTop - gap - panelH, wrapH - panelH - 8));
  const absLeft = Math.max(8, Math.min(cropState.x + cropState.w / 2 - panelW / 2, wrapW - panelW - 8));
  actions.style.top = `${absTop - rectTop}px`;
  actions.style.left = `${absLeft - cropState.x}px`;
  actions.style.bottom = 'auto';
  actions.style.transform = 'none';
  cropActionsBox = { top: absTop, bottom: absTop + panelH };
}

function updateCropSaveEnabled() {
  const btn = $('btn-crop-confirm');
  if (!btn) return;
  // "Guardar" stays apagado until the crop frame actually differs from the
  // original image bounds (moved or resized). At calibrate the frame embraces
  // the whole image, so the button starts disabled.
  let changed = false;
  if (cropState.active && cropState.imgRealRect) {
    const r = cropState.imgRealRect;
    changed = cropState.x !== r.x || cropState.y !== r.y ||
              cropState.w !== r.w || cropState.h !== r.h;
  }
  btn.disabled = !changed;
}

/** Pixel size of the full image and of the current crop selection, using the
 *  same scale the crop export uses so the readout matches the saved result. */
function cropPixelSize() {
  const img = cropState.imgRealRect;
  if (!img || !img.w || !img.h || !mainImg.naturalWidth) return null;
  const vertical = state.currentRotation === 90 || state.currentRotation === 270;
  const fullW = vertical ? mainImg.naturalHeight : mainImg.naturalWidth;
  const fullH = vertical ? mainImg.naturalWidth : mainImg.naturalHeight;
  const scale = fullW / img.w;
  return {
    fullW, fullH,
    width: Math.max(1, Math.round(cropState.w * scale)),
    height: Math.max(1, Math.round(cropState.h * scale))
  };
}

function updateCropSizeReadout() {
  const el = $('crop-size');
  if (!el) return;
  const size = cropState.active ? cropPixelSize() : null;
  if (!size) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = `${size.fullW} × ${size.fullH} → ${size.width} × ${size.height} px`;

  const wrapW = viewerWrap.clientWidth;
  const wrapH = viewerWrap.clientHeight;
  const chipW = el.offsetWidth;
  const chipH = el.offsetHeight;
  const gap = 10;
  const min = 8;
  const maxTop = Math.max(min, wrapH - chipH - min);
  const rectTop = cropState.y;
  const rectBottom = cropState.y + cropState.h;
  const panel = cropActionsBox;
  const clearOfPanel = (top) => top >= min && top <= maxTop &&
    (!panel || top + chipH + 4 <= panel.top || top - 4 >= panel.bottom);
  // Prefer the side the action panel is not using, then inside the frame, so the
  // readout never hides under the buttons or leaves the viewer.
  const outside = panel && panel.top >= rectBottom
    ? [rectTop - gap - chipH, rectBottom + gap]
    : [rectBottom + gap, rectTop - gap - chipH];
  const candidates = [...outside, rectTop + 6, rectBottom - chipH - 6];
  const top = candidates.find(clearOfPanel) ?? Math.max(min, Math.min(rectTop + 6, maxTop));
  el.style.top = `${top}px`;
  el.style.left = `${Math.max(4, Math.min(cropState.x, wrapW - chipW - 4))}px`;
}

function updateCropUI() {
  const rect = $('crop-rect');
  rect.style.left = cropState.x + 'px';
  rect.style.top = cropState.y + 'px';
  rect.style.width = cropState.w + 'px';
  rect.style.height = cropState.h + 'px';
  updateCropActionsPlacement();
  updateCropSaveEnabled();
  updateCropSizeReadout();
}

$('btn-crop').onclick = startCrop;
$('btn-crop-cancel').onclick = () => exitCropMode();

$('crop-rect').onmousedown = (e) => {
  if (!cropState.active) return;
  if (e.target.closest('#crop-actions')) return;
  e.stopPropagation();
  
  if (e.target.classList.contains('crop-handle')) {
    cropState.isResizing = true;
    cropState.handle = e.target.className.split(' ').find(c => c.startsWith('ch-'));
  } else {
    cropState.isMoving = true;
  }
  
  cropState.startX = e.clientX;
  cropState.startY = e.clientY;
  cropState.startRect = { x: cropState.x, y: cropState.y, w: cropState.w, h: cropState.h };
};

window.addEventListener('mousemove', (e) => {
  if (!cropState.active) return;
  if (!cropState.isMoving && !cropState.isResizing) return;
  
  const dx = e.clientX - cropState.startX;
  const dy = e.clientY - cropState.startY;
  
  if (cropState.isMoving) {
    const img = cropState.imgRealRect;
    let nx = cropState.startRect.x + dx;
    let ny = cropState.startRect.y + dy;
    // Constrain within image bounds
    nx = Math.max(img.x, Math.min(nx, img.x + img.w - cropState.w));
    ny = Math.max(img.y, Math.min(ny, img.y + img.h - cropState.h));
    cropState.x = nx;
    cropState.y = ny;
  } else if (cropState.isResizing) {
    const h = cropState.handle;
    const r = cropState.startRect;
    const minSize = 50;

    // Image bounds — crop cannot expand beyond the image
    const img = cropState.imgRealRect;
    const maxX = img.x + img.w;
    const maxY = img.y + img.h;

    const isCorner = (h === 'ch-tl' || h === 'ch-tr' || h === 'ch-bl' || h === 'ch-br');
    const aspect = r.w / r.h;

    // Corner classes are ch-tl/tr/bl/br — substring checks like '-l' fail on those.
    const resizeLeft = (h === 'ch-l' || h === 'ch-tl' || h === 'ch-bl');
    const resizeRight = (h === 'ch-r' || h === 'ch-tr' || h === 'ch-br');
    const resizeTop = (h === 'ch-t' || h === 'ch-tl' || h === 'ch-tr');
    const resizeBottom = (h === 'ch-b' || h === 'ch-bl' || h === 'ch-br');

    let x = r.x;
    let y = r.y;
    let w = r.w;
    let ht = r.h;

    if (resizeRight) {
      w = Math.max(minSize, r.w + dx);
    }
    if (resizeBottom) {
      ht = Math.max(minSize, r.h + dy);
    }
    if (resizeLeft) {
      const newW = Math.max(minSize, r.w - dx);
      x = r.x + (r.w - newW);
      w = newW;
    }
    if (resizeTop) {
      const newH = Math.max(minSize, r.h - dy);
      y = r.y + (r.h - newH);
      ht = newH;
    }

    // Corner handles: maintain aspect ratio
    if (isCorner) {
      if (resizeRight && resizeBottom) {
        // Bottom-right: prioritize width, adjust height
        ht = w / aspect;
      } else if (resizeLeft && resizeTop) {
        // Top-left: prioritize width, adjust height
        ht = w / aspect;
        y = r.y + (r.h - ht);
      } else if (resizeRight && resizeTop) {
        // Top-right: prioritize width, adjust height
        ht = w / aspect;
        y = r.y + (r.h - ht);
      } else if (resizeLeft && resizeBottom) {
        // Bottom-left: prioritize width, adjust height
        ht = w / aspect;
      }
    }

    // Constrain within image bounds
    x = Math.max(img.x, x);
    y = Math.max(img.y, y);
    w = Math.min(w, maxX - x);
    ht = Math.min(ht, maxY - y);

    cropState.x = x;
    cropState.y = y;
    cropState.w = w;
    cropState.h = ht;
  }
  
  updateCropUI();
});

window.addEventListener('mouseup', () => {
  cropState.isMoving = false;
  cropState.isResizing = false;
});

$('btn-crop-confirm').onclick = async () => {
  return window.CVWorkspace.edit(async () => {
    showToast(CVI18n.t('toast_saving_crop'), 'info');

    // 1. Extraer el ratio de escala respecto a los píxeles originales
    const isVert = state.currentRotation === 90 || state.currentRotation === 270;
    const origW = isVert ? mainImg.naturalHeight : mainImg.naturalWidth;
    const origH = isVert ? mainImg.naturalWidth : mainImg.naturalHeight;

    const scale = origW / cropState.imgRealRect.w;

    // 2. Render the selected region directly, clipping the rotated source to
    // the output canvas instead of allocating a second full-size image.
    const relX = Math.round((cropState.x - cropState.imgRealRect.x) * scale);
    const relY = Math.round((cropState.y - cropState.imgRealRect.y) * scale);
    const finalW = Math.round(cropState.w * scale);
    const finalH = Math.round(cropState.h * scale);

    // Validate dimensions before allocating the output canvas.
    if (finalW < 1 || finalH < 1) {
      showToast(CVI18n.t('toast_invalid_crop'), 'error');
      return;
    }
    const historyError = window.CVWorkspace.history.validateDimensions(finalW, finalH);
    if (historyError && historyError !== 'too-large') {
      showImageHistoryUnavailable();
      return;
    }

    const im = state.images[state.current];
    const tab = activeImageHistoryTab();
    await ensureImageHistoryBaseline(tab);

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = finalW;
    cropCanvas.height = finalH;
    const cctx = cropCanvas.getContext('2d');

    cctx.save();
    cctx.translate(-relX, -relY);
    cctx.translate(origW / 2, origH / 2);
    cctx.rotate(state.currentRotation * Math.PI / 180);
    cctx.drawImage(mainImg, -mainImg.naturalWidth / 2, -mainImg.naturalHeight / 2);
    cctx.restore();
    let fpath = imageDiskPath(im);
    const isPasted = !fpath;
    if (!fpath) {
      // Pasted image: build a disk path under the OS Pictures folder (no dialog)
      // so save-image mirrors disk behaviour (suffix + dedup when createCopy is on).
      fpath = await resolvePastedImagePath(im);
      if (!fpath) return;
    }
    const createCopy = !!($('cfg-crop-copy') && $('cfg-crop-copy').checked);
    const exported = canvasExport(cropCanvas, fpath);
    const result = await saveWorkspaceImage({
      filePath: exported.filePath,
      buffer: exported.buffer,
      createCopy,
      copySuffix: '_cropped'
    });

    if (result.success) {
      showToast(CVI18n.t('toast_crop_saved'), 'success');
      exitCropMode();

      const savedPath = result.filePath || exported.filePath;

      if (createCopy) {
        await openImagePath(savedPath, { afterEdit: true });
        return;
      }

      if (isPasted) {
        await bindImageToDiskPath(im, savedPath);
      } else {
        await bindImageToDiskPath(im, savedPath);
      }

      if (tab && window.CVWorkspace.model.active === tab && state.images[state.current] === im) {
        await applySavedImageHistory(tab, im, cropCanvas, exported);
      } else {
        mainImg.src = mediaUrl(savedPath, Date.now());
      }
    } else {
      showToast(CVI18n.t('toast_error_detail', { message: result.error }), 'error');
    }
  });
};

async function saveCurrent() {
  if (window.CVVideo.active()) return;
  if (window.CVWorkspace.busy) return;
  return window.CVWorkspace.edit(async () => {
    if (state.current === -1) return;
    const im = state.images[state.current];
    const tab = activeImageHistoryTab();
    const hadHistory = !!window.CVWorkspace.history.current(tab);
    const needsSave = state.hasChanges || !imageDiskPath(im);
    const createCopy = isRotationPreviewPending() && !!($('rotation-copy') && $('rotation-copy').checked);
    if (!needsSave) return;

    let fpath = imageDiskPath(im);
    if (!fpath) {
      // Pasted images do not have a disk path yet. Use the automatic Pictures
      // path so committing a rotation never opens a Save As dialog.
      fpath = await resolvePastedImagePath(im);
      if (!fpath) return;
    }
    if (!mainImg.complete || mainImg.naturalWidth === 0) {
      showToast(CVI18n.t('toast_image_not_ready'), 'error');
      return;
    }

    showToast(CVI18n.t('toast_saving_changes'), 'info');

    try {
      // ── Renderizar imagen rotada en canvas ──
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');

      const iw = mainImg.naturalWidth;
      const ih = mainImg.naturalHeight;
      const rotation = state.currentRotation;

      if (rotation === 90 || rotation === 270) {
        canvas.width = ih;
        canvas.height = iw;
      } else {
        canvas.width = iw;
        canvas.height = ih;
      }

      const rad = rotation * Math.PI / 180;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(mainImg, -iw / 2, -ih / 2);

      // PNG preserves the decoded pixels and alpha without another lossy pass.
      const dataUrl = canvas.toDataURL('image/png');
      const base64Data = dataUrl.substring(dataUrl.indexOf(',') + 1);

      const copyPath = createCopy ? fpath.replace(/\.[^./\\]+$/, '') + '.png' : fpath;
      const result = await saveWorkspaceImage({
        filePath: copyPath,
        buffer: base64Data,
        createCopy,
        copySuffix: '_rotated'
      });

      if (result.success) {
        const savedPath = result.filePath || copyPath;
        if (createCopy) {
          discardPendingRotationSilently();
          const copyToggle = $('rotation-copy');
          if (copyToggle) copyToggle.checked = false;
          await openImagePath(savedPath, { afterEdit: true });
          return;
        }
        await bindImageToDiskPath(im, savedPath);
        if (window.electronAPI.registerPaths) {
          await window.electronAPI.registerPaths([savedPath]);
        }

        mainImg.src = mediaUrl(imageDiskPath(im), Date.now());
        try {
          await mainImg.decode();
        } catch (_) {
          showToast(CVI18n.t('toast_image_not_ready'), 'error');
          return;
        }
        if (state.images[state.current] !== im) return;

        state.currentRotation = 0; state.visualRotation = 0;
        state.hasChanges = false;
        mainImg.style.transition = 'none';
        mainImg.style.transform = 'none';

        im.w = mainImg.naturalWidth;
        im.h = mainImg.naturalHeight;
        if (tab && hadHistory && window.CVWorkspace.model.active === tab && state.images[state.current] === im) {
          commitImageHistorySave(tab, im, canvas, dataUrl, rotation);
        }
        syncRotationState();
        updateHUDStates();
        updateFileStats();
        fitToWindow(im.w, im.h);

        requestAnimationFrame(() => {
          mainImg.style.transition = 'transform 0.4s cubic-bezier(0.4, 0, 0.2, 1)';
        });
      } else {
        showToast(result.error || 'ERROR', 'error');
      }
    } catch (e) {
      console.error('Error en saveCurrent:', e);
      showToast(CVI18n.t('toast_error_detail', { message: e.message || 'Unknown' }), 'error');
    }
  });
}
// ── RESIZE MODAL LOGIC ──
const resizeState = {
  aspectRatio: 1,
  lockAspect: true,
  currentAlgo: 'nearest'
};

function openResizeModal() {
  if (window.CVVideo.active()) return;
  try {
    const idx = state.current;
    const i18nLang = CVI18n.pack();

    discardPendingRotationSilently();

    if (idx === undefined || idx === -1) {
      showToast(i18nLang.toast_image_not_ready, 'error');
      return;
    }
    const im = state.images[idx];
    if (!im || !im.w) {
      showToast(i18nLang.toast_image_not_ready, 'error');
      return;
    }
    
    const wInput = $('resize-width');
    const hInput = $('resize-height');
    
    wInput.value = im.w;
    hInput.value = im.h;
    $('resize-slider').value = 100;
    $('resize-slider-w').value = 100;
    $('resize-slider-h').value = 100;
    $('slider-w-pct').textContent = '100%';
    $('slider-h-pct').textContent = '100%';
    
    resizeState.aspectRatio = im.w / im.h;
    resizeState.lockAspect = true;
    updateAspectLockButton();
    syncSliderVisibility();
    
    selectResampleAlgo('nearest');
    
    $('hud-orig-dims').innerHTML = `${im.w} <span style="font-size: 13px; color: var(--cyber-muted);">×</span> ${im.h} <span style="font-size: 11px; color: var(--cyber-muted);">PX</span>`;
    updateResizeDestInfo();

    if (typeof pauseSlideshow === 'function') pauseSlideshow();
    openModal('modal-resize');
  } catch (e) {
    console.error('Error opening resize modal:', e);
    showToast(CVI18n.t('toast_error_detail', { message: e.message }), 'error');
  }
}

const SVG_LOCKED = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="display: block;"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`;
const SVG_UNLOCKED = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="display: block;"><path d="M18.84 12.2a4.49 4.49 0 0 0-6.36-6.36l-1.54 1.54"></path><path d="M8.9 14.9L7.36 16.4a4.49 4.49 0 0 0 6.36 6.36l1.54-1.54"></path></svg>`;

function updateAspectLockButton() {
  const btn = $('btn-aspect-lock');
  // The button is icon-only, so its pressed state must be exposed, not just
  // painted through the active class.
  btn.setAttribute('aria-pressed', String(!!resizeState.lockAspect));
  if (resizeState.lockAspect) {
    btn.classList.add('active');
    $('aspect-lock-icon').innerHTML = SVG_LOCKED;
  } else {
    btn.classList.remove('active');
    $('aspect-lock-icon').innerHTML = SVG_UNLOCKED;
  }
}

function syncSliderVisibility() {
  if (resizeState.lockAspect) {
    $('slider-locked-container').style.display = 'block';
    $('slider-unlocked-container').style.display = 'none';
  } else {
    $('slider-locked-container').style.display = 'none';
    $('slider-unlocked-container').style.display = 'flex';
  }
}

function syncSlidersFromInputs() {
  const idx = state.current;
  if (idx === undefined || idx === -1) return;
  const im = state.images[idx];
  if (!im || !im.w || !im.h) return;

  const w = parseFloat($('resize-width').value) || 0;
  const h = parseFloat($('resize-height').value) || 0;

  const pctW = Math.round((w / im.w) * 100);
  const pctH = Math.round((h / im.h) * 100);

  if (resizeState.lockAspect) {
    $('resize-slider').value = Math.min(400, Math.max(10, pctW));
  } else {
    $('resize-slider-w').value = Math.min(400, Math.max(10, pctW));
    $('resize-slider-h').value = Math.min(400, Math.max(10, pctH));
    $('slider-w-pct').textContent = `${pctW}%`;
    $('slider-h-pct').textContent = `${pctH}%`;
  }
}

$('btn-aspect-lock').addEventListener('click', () => {
  resizeState.lockAspect = !resizeState.lockAspect;
  updateAspectLockButton();
  syncSliderVisibility();
  if (resizeState.lockAspect) {
    let w = parseFloat($('resize-width').value) || 0;
    if (w > 16384) {
      w = 16384;
      $('resize-width').value = 16384;
    }
    if (w > 0) {
      let h = Math.round(w / resizeState.aspectRatio);
      if (h > 16384) {
        h = 16384;
        $('resize-width').value = Math.round(h * resizeState.aspectRatio);
      }
      $('resize-height').value = h;
    }
  }
  syncSlidersFromInputs();
  updateResizeDestInfo();
});

$('resize-width').addEventListener('input', () => {
  let w = parseFloat($('resize-width').value) || 0;
  if (w > 16384) {
    w = 16384;
    $('resize-width').value = 16384;
  }
  if (resizeState.lockAspect && w > 0) {
    let h = Math.round(w / resizeState.aspectRatio);
    if (h > 16384) {
      h = 16384;
      $('resize-width').value = Math.round(h * resizeState.aspectRatio);
      w = parseFloat($('resize-width').value) || 0;
    }
    $('resize-height').value = h;
  }
  syncSlidersFromInputs();
  updateResizeDestInfo();
});

$('resize-height').addEventListener('input', () => {
  let h = parseFloat($('resize-height').value) || 0;
  if (h > 16384) {
    h = 16384;
    $('resize-height').value = 16384;
  }
  if (resizeState.lockAspect && h > 0) {
    let w = Math.round(h * resizeState.aspectRatio);
    if (w > 16384) {
      w = 16384;
      $('resize-height').value = Math.round(w / resizeState.aspectRatio);
      h = parseFloat($('resize-height').value) || 0;
    }
    $('resize-width').value = w;
  }
  syncSlidersFromInputs();
  updateResizeDestInfo();
});

$('resize-slider').addEventListener('input', (e) => {
  const idx = state.current;
  if (idx === undefined || idx === -1) return;
  const im = state.images[idx];
  if (!im) return;
  const pct = parseInt(e.target.value);
  
  let w = Math.round(im.w * (pct / 100));
  let h = Math.round(im.h * (pct / 100));
  if (w > 16384) {
    w = 16384;
    h = Math.round(w / resizeState.aspectRatio);
  }
  if (h > 16384) {
    h = 16384;
    w = Math.round(h * resizeState.aspectRatio);
  }
  $('resize-width').value = w;
  $('resize-height').value = h;
  updateResizeDestInfo();
});

$('resize-slider-w').addEventListener('input', (e) => {
  const idx = state.current;
  if (idx === undefined || idx === -1) return;
  const im = state.images[idx];
  if (!im) return;
  const pct = parseInt(e.target.value);
  
  let w = Math.round(im.w * (pct / 100));
  if (w > 16384) w = 16384;
  $('resize-width').value = w;
  $('slider-w-pct').textContent = `${pct}%`;
  updateResizeDestInfo();
});

$('resize-slider-h').addEventListener('input', (e) => {
  const idx = state.current;
  if (idx === undefined || idx === -1) return;
  const im = state.images[idx];
  if (!im) return;
  const pct = parseInt(e.target.value);
  
  let h = Math.round(im.h * (pct / 100));
  if (h > 16384) h = 16384;
  $('resize-height').value = h;
  $('slider-h-pct').textContent = `${pct}%`;
  updateResizeDestInfo();
});

function updateResizeDestInfo() {
  const idx = state.current;
  if (idx === undefined || idx === -1) return;
  const im = state.images[idx];
  if (!im || !im.w || !im.h) return;

  const w = parseInt($('resize-width').value) || 0;
  const h = parseInt($('resize-height').value) || 0;
  
  // 1. Update preset highlights
  updatePresetActiveStates(w, h);

  // 2. Calculate Scale Factor & Alteration percentage
  const scaleW = w / im.w;
  const scalePercent = Math.round(scaleW * 100);
  const alteration = scalePercent - 100;
  const sign = alteration > 0 ? '+' : '';
  
  $('hud-scale-stats').textContent = `${scalePercent}% (${sign}${alteration}%)`;

  // 3. Estimate disk weight
  let origWeightText = '0 KB';
  let estWeightText = '0 KB';
  if (im.size) {
    origWeightText = formatBytes(im.size);
    // Area scaling factor (w * h) / (im.w * im.h)
    const areaScale = (w * h) / (im.w * im.h);
    
    // Apply empirical multiplier based on selected algorithm to reflect complexity/weight difference
    let algoMultiplier = 1.0;
    if (resizeState.currentAlgo === 'nearest') {
      algoMultiplier = 0.85; // Fast (Nearest Neighbor) is usually smaller/less complex
    } else if (resizeState.currentAlgo === 'bicubic') {
      algoMultiplier = 1.15; // High Quality (Bicubic) preserves more fine details/gradients (larger file)
    } // Bilinear (balanced) is 1.0
    
    const estimatedSize = im.size * areaScale * algoMultiplier;
    estWeightText = formatBytes(estimatedSize);
  }
  
  $('hud-weight-stats').textContent = `${origWeightText} → ~${estWeightText}`;
  updateResizeSaveEnabled(im);
}

function updatePresetActiveStates(w, h) {
  const idx = state.current;
  if (idx === undefined || idx === -1) return;
  const im = state.images[idx];
  if (!im || !im.w || !im.h) return;

  const presets = [
    { el: $('preset-1080'), type: 'dims', w: 1080, h: 1080 },
    { el: $('preset-720'), type: 'dims', w: 1280, h: 720 },
    { el: $('preset-1080p'), type: 'dims', w: 1920, h: 1080 },
    { el: $('preset-pct25'), type: 'scale', val: 0.25 },
    { el: $('preset-pct50'), type: 'scale', val: 0.50 },
    { el: $('preset-pct200'), type: 'scale', val: 2.00 }
  ];

  presets.forEach(p => {
    if (!p.el) return;
    let isActive = false;
    if (p.type === 'dims') {
      if (resizeState.lockAspect) {
        isActive = (w === p.w);
      } else {
        isActive = (w === p.w && h === p.h);
      }
    } else if (p.type === 'scale') {
      const scaleW = w / im.w;
      const scaleH = h / im.h;
      if (Math.abs(scaleW - scaleH) < 0.005) {
        const currentScale = scaleW;
        isActive = (Math.abs(currentScale - p.val) < 0.005);
      }
    }
    p.el.classList.toggle('active', isActive);
  });
}

// Preset helpers kept for potential HUD bindings / future UI
function _applyResizePreset(w, h) {
  $('resize-width').value = w;
  if (resizeState.lockAspect) {
    $('resize-height').value = Math.round(w / resizeState.aspectRatio);
  } else {
    $('resize-height').value = h;
  }
  syncSlidersFromInputs();
  updateResizeDestInfo();
}

function _applyResizeScalePreset(scale) {
  const idx = state.current;
  if (idx === undefined || idx === -1) return;
  const im = state.images[idx];
  if (!im) return;
  $('resize-width').value = Math.round(im.w * scale);
  $('resize-height').value = Math.round(im.h * scale);
  syncSlidersFromInputs();
  updateResizeDestInfo();
}

function selectResampleAlgo(algo) {
  resizeState.currentAlgo = algo;
  ['nearest', 'bilinear', 'bicubic'].forEach(a => {
    $(`btn-algo-${a}`).classList.toggle('active', a === algo);
  });
  updateResizeDestInfo();
}

function updateResizeSaveEnabled(im) {
  const btn = $('btn-confirm-resize');
  if (!btn) return;
  if (!im || !im.w || !im.h) { btn.disabled = true; return; }
  const w = parseInt($('resize-width').value) || 0;
  const h = parseInt($('resize-height').value) || 0;
  const dimsChanged = w !== im.w || h !== im.h;
  const algoChanged = resizeState.currentAlgo !== 'nearest';
  btn.disabled = !(dimsChanged || algoChanged);
}

$('btn-resize').addEventListener('click', openResizeModal);
$('preset-1080').addEventListener('click', () => _applyResizePreset(1080, 1080));
$('preset-720').addEventListener('click', () => _applyResizePreset(1280, 720));
$('preset-1080p').addEventListener('click', () => _applyResizePreset(1920, 1080));
$('preset-pct25').addEventListener('click', () => _applyResizeScalePreset(0.25));
$('preset-pct50').addEventListener('click', () => _applyResizeScalePreset(0.50));
$('preset-pct200').addEventListener('click', () => _applyResizeScalePreset(2.00));
$('btn-algo-nearest').addEventListener('click', () => selectResampleAlgo('nearest'));
$('btn-algo-bilinear').addEventListener('click', () => selectResampleAlgo('bilinear'));
$('btn-algo-bicubic').addEventListener('click', () => selectResampleAlgo('bicubic'));

// ── ADJUST MODAL LOGIC ──
const adjustState = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  blur: 0,
  grayscale: false,
  invert: false,
  previewEnabled: true,
  compareOriginal: false,
  previewRaf: 0,
  originalFilter: ''
};

function defaultAdjustControls() {
  return {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    blur: 0,
    grayscale: false,
    invert: false
  };
}

function readAdjustControls() {
  return {
    brightness: parseInt($('adj-brightness') && $('adj-brightness').value, 10) || 0,
    contrast: parseInt($('adj-contrast') && $('adj-contrast').value, 10) || 0,
    saturation: parseInt($('adj-saturation') && $('adj-saturation').value, 10) || 0,
    blur: parseInt($('adj-blur') && $('adj-blur').value, 10) || 0,
    grayscale: !!( $('adj-grayscale') && $('adj-grayscale').checked ),
    invert: !!( $('adj-invert') && $('adj-invert').checked )
  };
}

function writeAdjustControls(vals) {
  const v = Object.assign(defaultAdjustControls(), vals || {});
  if ($('adj-brightness')) $('adj-brightness').value = v.brightness;
  if ($('adj-contrast')) $('adj-contrast').value = v.contrast;
  if ($('adj-saturation')) $('adj-saturation').value = v.saturation;
  if ($('adj-blur')) $('adj-blur').value = v.blur;
  if ($('adj-grayscale')) $('adj-grayscale').checked = !!v.grayscale;
  if ($('adj-invert')) $('adj-invert').checked = !!v.invert;
  syncAdjustValueLabels();
}

function updateAdjustSaveEnabled() {
  const btn = $('btn-confirm-adjust');
  if (!btn) return;
  btn.disabled = isIdentityAdjust(readAdjustControls());
}

function syncAdjustValueLabels() {
  const s = readAdjustControls();
  Object.assign(adjustState, s);
  const fmt = (n) => (n > 0 ? '+' : '') + String(n);
  if ($('adj-brightness-val')) $('adj-brightness-val').textContent = fmt(s.brightness);
  if ($('adj-contrast-val')) $('adj-contrast-val').textContent = fmt(s.contrast);
  if ($('adj-saturation-val')) $('adj-saturation-val').textContent = fmt(s.saturation);
  if ($('adj-blur-val')) $('adj-blur-val').textContent = String(s.blur);
  updateAdjustSaveEnabled();
}

function restoreAdjustPreview() {
  if (adjustState.previewRaf) {
    cancelAnimationFrame(adjustState.previewRaf);
    adjustState.previewRaf = 0;
  }
  if (mainImg) mainImg.style.filter = adjustState.originalFilter || '';
}

function applyAdjustPreview() {
  if (!mainImg || !mainImg.naturalWidth) return;
  mainImg.style.filter = buildAdjustPreviewFilter({
    controls: readAdjustControls(),
    enabled: adjustState.previewEnabled,
    compareOriginal: adjustState.compareOriginal,
    originalFilter: adjustState.originalFilter
  });
}

function setAdjustPreviewEnabled(enabled) {
  adjustState.previewEnabled = !!enabled;
  const input = $('adj-preview-enabled');
  if (input) input.checked = adjustState.previewEnabled;
  const compare = $('btn-adjust-compare');
  if (compare) {
    const disabled = !adjustState.previewEnabled;
    compare.disabled = disabled;
    compare.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    if (disabled) {
      adjustState.compareOriginal = false;
      compare.classList.remove('active');
      compare.setAttribute('aria-pressed', 'false');
    }
  }
  applyAdjustPreview();
}

function setAdjustCompare(on) {
  adjustState.compareOriginal = !!on && adjustState.previewEnabled;
  const btn = $('btn-adjust-compare');
  if (btn) {
    btn.classList.toggle('active', adjustState.compareOriginal);
    btn.setAttribute('aria-pressed', adjustState.compareOriginal ? 'true' : 'false');
  }
  applyAdjustPreview();
}

function scheduleAdjustPreview() {
  if (adjustState.previewRaf) cancelAnimationFrame(adjustState.previewRaf);
  adjustState.previewRaf = requestAnimationFrame(() => {
    adjustState.previewRaf = 0;
    applyAdjustPreview();
  });
}

function openAdjustModal() {
  if (window.CVVideo.active()) return;
  try {
    const idx = state.current;
    const i18nLang = CVI18n.pack();

    discardPendingRotationSilently();

    if (idx === undefined || idx === -1) {
      showToast(i18nLang.toast_image_not_ready, 'error');
      return;
    }
    const im = state.images[idx];
    if (!im || !mainImg || !mainImg.naturalWidth) {
      showToast(i18nLang.toast_image_not_ready, 'error');
      return;
    }

    if ($('modal-adjust') && $('modal-adjust').classList.contains('active')) {
      restoreAdjustPreview();
    }
    adjustState.originalFilter = mainImg.style.filter || '';
    writeAdjustControls(defaultAdjustControls());
    setAdjustPreviewEnabled(true);
    setAdjustCompare(false);

    if (typeof pauseSlideshow === 'function') pauseSlideshow();
    openModal('modal-adjust');
    applyAdjustPreview();
  } catch (e) {
    console.error('Error opening adjust modal:', e);
    showToast(CVI18n.t('toast_error_detail', { message: e.message }), 'error');
  }
}

function onAdjustControlInput() {
  syncAdjustValueLabels();
  scheduleAdjustPreview();
}

['adj-brightness', 'adj-contrast', 'adj-saturation', 'adj-blur'].forEach((id) => {
  const el = $(id);
  if (el) el.addEventListener('input', onAdjustControlInput);
});
['adj-grayscale', 'adj-invert'].forEach((id) => {
  const el = $(id);
  if (el) el.addEventListener('change', onAdjustControlInput);
});

if ($('adj-preview-enabled')) {
  $('adj-preview-enabled').addEventListener('change', (e) => {
    setAdjustPreviewEnabled(e.target.checked);
  });
}

// Compare UX: A/B is intentionally momentary. Holding it reveals the original
// and releasing it immediately restores the current live preview.
(function wireAdjustCompare() {
  const cmp = $('btn-adjust-compare');
  if (!cmp) return;
  let pointerActive = false;
  let keyboardActive = false;

  cmp.addEventListener('pointerdown', (e) => {
    if (e.button != null && e.button !== 0) return;
    if (cmp.disabled) return;
    pointerActive = true;
    try { cmp.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    setAdjustCompare(true);
  });
  const releasePointer = (e) => {
    if (!pointerActive) return;
    pointerActive = false;
    try { cmp.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    setAdjustCompare(false);
  };
  cmp.addEventListener('pointerup', releasePointer);
  cmp.addEventListener('pointercancel', () => {
    pointerActive = false;
    setAdjustCompare(false);
  });
  cmp.addEventListener('lostpointercapture', () => {
    if (!pointerActive) return;
    pointerActive = false;
    setAdjustCompare(false);
  });
  cmp.addEventListener('keydown', (e) => {
    if (cmp.disabled || keyboardActive || (e.key !== ' ' && e.key !== 'Enter')) return;
    e.preventDefault();
    keyboardActive = true;
    setAdjustCompare(true);
  });
  cmp.addEventListener('keyup', (e) => {
    if (!keyboardActive || (e.key !== ' ' && e.key !== 'Enter')) return;
    e.preventDefault();
    keyboardActive = false;
    setAdjustCompare(false);
  });
  cmp.addEventListener('blur', () => {
    if (!keyboardActive) return;
    keyboardActive = false;
    setAdjustCompare(false);
  });
})();

if ($('btn-adjust-reset')) {
  $('btn-adjust-reset').addEventListener('click', () => {
    writeAdjustControls(defaultAdjustControls());
    scheduleAdjustPreview();
  });
}

if ($('btn-adjust')) {
  $('btn-adjust').addEventListener('click', openAdjustModal);
}

if ($('btn-confirm-adjust')) {
  $('btn-confirm-adjust').addEventListener('click', async () => {
    return window.CVWorkspace.edit(async () => {
      try {
        const idx = state.current;
        if (idx === undefined || idx === -1) return;
        const im = state.images[idx];
        if (!im || !mainImg || !mainImg.naturalWidth) return;

        const i18nLang = CVI18n.pack();
        const filters = readAdjustControls();
        Object.assign(adjustState, filters);

        if (isIdentityAdjust(filters)) {
          showToast(i18nLang.toast_adjust_none, 'info');
          return;
        }

        const isPasted = !imageDiskPath(im);
        const createCopy = !!( $('cfg-adjust-copy') && $('cfg-adjust-copy').checked );

        let fpath = imageDiskPath(im);
        if (!fpath) {
          // Pasted (clipboard) images have no disk path: build one under the OS
          // Pictures folder (no dialog) so save-image works like disk images — it
          // adds the copy suffix (_adjusted) and dedups when createCopy is on, or
          // writes in place otherwise.
          fpath = await resolvePastedImagePath(im);
          if (!fpath) return;
        }
        showToast(i18nLang.toast_adjusting, 'info');

        const iw = mainImg.naturalWidth;
        const ih = mainImg.naturalHeight;
        const rotation = state.currentRotation || 0;
        const outputW = rotation === 90 || rotation === 270 ? ih : iw;
        const outputH = rotation === 90 || rotation === 270 ? iw : ih;
        const historyError = window.CVWorkspace.history.validateDimensions(outputW, outputH);
        if (historyError && historyError !== 'too-large') {
          showImageHistoryUnavailable();
          return;
        }
        const tab = activeImageHistoryTab();
        await ensureImageHistoryBaseline(tab);
        const canvas = document.createElement('canvas');
        canvas.width = outputW;
        canvas.height = outputH;
        const ctx = canvas.getContext('2d');

        // Bake pending rotation first, then apply color filters (full-res blurScale = 1)
        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2);
        if (rotation) ctx.rotate((rotation * Math.PI) / 180);
        ctx.filter = buildCssFilter(filters, { blurScale: 1 });
        ctx.drawImage(mainImg, -iw / 2, -ih / 2);
        ctx.restore();

        const exported = canvasExport(canvas, fpath);
        // Disk + pasted images both honor createCopy: save-image writes
        // name_adjusted.ext next to the original/pasted path (dedup) when on, or
        // overwrites in place when off. No dialog either way.
        const result = await saveWorkspaceImage({
          filePath: exported.filePath,
          buffer: exported.buffer,
          createCopy: createCopy,
          copySuffix: '_adjusted'
        });
        if (result.success) {
          showToast(i18nLang.toast_adjust_success, 'success');
          closeModal('modal-adjust');

          if (createCopy) {
            await openImagePath(result.filePath, { afterEdit: true });
          } else {
            const savedPath = result.filePath || exported.filePath;
            if (isPasted) await bindImageToDiskPath(im, savedPath);
            else await bindImageToDiskPath(im, savedPath);
            if (tab && window.CVWorkspace.model.active === tab && state.images[state.current] === im) {
              await applySavedImageHistory(tab, im, canvas, exported);
            } else {
              mainImg.src = mediaUrl(savedPath, Date.now());
            }
          }
        } else {
          showToast((i18nLang.toast_adjust_error) + ': ' + (result.error || ''), 'error');
        }
      } catch (e) {
        console.error('Error confirming adjust:', e);
        showToast(CVI18n.t('toast_error_detail', { message: e.message }), 'error');
      }
    });
  });
}

$('btn-confirm-resize').addEventListener('click', async () => {
  return window.CVWorkspace.edit(async () => {
    try {
      const idx = state.current;
      if (idx === undefined || idx === -1) return;
      const im = state.images[idx];
      if (!im) return;
      const i18nLang = CVI18n.pack();

      let fpath = imageDiskPath(im);
      const isPasted = !fpath;
      if (!fpath) {
        // Pasted image: build a disk path under the OS Pictures folder (no dialog)
        // so save-image mirrors disk behaviour (suffix + dedup when createCopy is on).
        fpath = await resolvePastedImagePath(im);
        if (!fpath) return;
      }
      const targetW = parseInt($('resize-width').value) || 0;
      const targetH = parseInt($('resize-height').value) || 0;

      if (targetW < 1 || targetH < 1) {
        showToast(i18nLang.toast_invalid_crop, 'error');
        return;
      }
      const historyError = window.CVWorkspace.history.validateDimensions(targetW, targetH);
      if (historyError) {
        showImageHistoryUnavailable();
        return;
      }
      const tab = activeImageHistoryTab();
      await ensureImageHistoryBaseline(tab);

      showToast(CVI18n.t('toast_resizing'), 'info');

      // Realizar redimensión en un canvas offscreen
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');

      const algo = resizeState.currentAlgo;
      if (algo === 'nearest') {
        ctx.imageSmoothingEnabled = false;
      } else if (algo === 'bilinear') {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'medium';
      } else { // bicubic
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
      }

      // Dibujar la imagen en las nuevas dimensiones
      ctx.drawImage(mainImg, 0, 0, targetW, targetH);

      const exported = canvasExport(canvas, fpath);
      const createCopy = $('cfg-resize-copy').checked;

      const result = await saveWorkspaceImage({
        filePath: exported.filePath,
        buffer: exported.buffer,
        createCopy: createCopy
      });

      if (result.success) {
        showToast(i18nLang.toast_resize_success, 'success');
        closeModal('modal-resize');

        if (createCopy) {
          await openImagePath(result.filePath, { afterEdit: true });
        } else {
          const savedPath = result.filePath || exported.filePath;
          if (isPasted) await bindImageToDiskPath(im, savedPath);
          else await bindImageToDiskPath(im, savedPath);
          if (tab && window.CVWorkspace.model.active === tab && state.images[state.current] === im) {
            await applySavedImageHistory(tab, im, canvas, exported);
          } else {
            mainImg.src = mediaUrl(savedPath, Date.now());
          }
        }
      } else {
        showToast(CVI18n.t('toast_error_detail', { message: result.error }), 'error');
      }
    } catch (e) {
      console.error('Error confirming resize:', e);
      showToast(CVI18n.t('toast_error_detail', { message: e.message }), 'error');
    }
  });
});

// ── ZOOM & PAN ──
/** Usable viewer size (excludes docked toolbar strip in window mode). */
function viewerFitSize() {
  const pad = window.CVVideo.active() ? 0 : 24;
  // Prefer live canvas-layer box (CSS already insets bottom for docked chrome)
  const layer = $('canvas-layer');
  if (layer && layer.clientWidth > 40 && layer.clientHeight > 40) {
    return {
      vw: Math.max(1, layer.clientWidth - pad),
      vh: Math.max(1, layer.clientHeight - pad)
    };
  }
  const docked = !state.isGhost && state.images.length > 0 && !document.body.classList.contains('empty-state');
  const dockH = docked ? 60 : 0;
  return {
    vw: Math.max(1, viewerWrap.clientWidth - pad),
    vh: Math.max(1, viewerWrap.clientHeight - pad - dockH)
  };
}

function fitToWindow(w, h) {
  if (window.CVYouTube.active()) { window.CVYouTube.resize(); return; }
  const { vw, vh } = viewerFitSize();
  if (!w || !h) { state.zoom = 1; return; }
  const scale = Math.min(vw / w, vh / h);
  state.zoom = scale;
  state.panX = 0;
  state.panY = 0;
  const target = window.CVVideo.active() ? window.CVVideo.element : mainImg;
  target.style.width  = w + 'px';
  target.style.height = h + 'px';
  applyTransform(false);
}

// capture() walks every open image and changed() resets the session timer, so
// running both on every pointer event of a pan or wheel zoom is wasted work.
// Continuous gestures coalesce them and commit once the gesture settles.
let transformCaptureTimer = null;

function commitTransformCapture() {
  if (transformCaptureTimer) {
    clearTimeout(transformCaptureTimer);
    transformCaptureTimer = null;
  }
  window.CVWorkspace.capture();
  window.CVWorkspace.changed();
}

function applyTransform(animate, opts = {}) {
  if (opts.coalesceCapture) {
    if (transformCaptureTimer) clearTimeout(transformCaptureTimer);
    transformCaptureTimer = setTimeout(commitTransformCapture, 150);
  } else {
    commitTransformCapture();
  }
  const t = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  canvasL.style.transition = animate ? 'transform 200ms cubic-bezier(.25,.46,.45,.94)' : 'none';
  canvasL.style.transform = t;
  updateZoomHUD(opts);
}

/**
 * The image bitmap is measured in physical pixels, while CSS px in Electron
 * are logical display pixels. Compensate for Windows display scaling so a
 * screenshot appears at the same on-screen size as the captured widget.
 */
function getOriginalZoom() {
  return screenCaptureZoom(typeof window !== 'undefined' ? window.devicePixelRatio : 1);
}

function setOriginalView(animate = false) {
  state.viewMode = 'original';
  state.selectedViewMode = 'original';
  state.zoom = getOriginalZoom();
  state.panX = 0;
  state.panY = 0;
  applyTransform(animate);
}

/** Reflect the active view mode on the Fit / 1:1 action buttons (like the fullscreen button). */
function syncViewModeButtons() {
  const fitBtn = $('btn-fit-hud');
  const origBtn = $('btn-orig-hud');
  if (fitBtn) fitBtn.classList.toggle('active', state.viewMode === 'fit');
  if (origBtn) origBtn.classList.toggle('active', state.viewMode === 'original');
  // Video bar fit button: enabled only while the video zoom has been adjusted
  // away from fit in windowed mode (native fullscreen blocks video zoom);
  // clicking returns the video to fit. It only switches between the dimmed
  // and the normal state, with no accent highlight.
  const videoFit = $('video-fit');
  if (videoFit) {
    const zoomed = window.CVVideo.active() && !window.CVFormats.isAudio(state.images[state.current]) && !window.CVYouTube.active() && !state.isGhost && state.viewMode !== 'fit';
    videoFit.disabled = !zoomed;
  }
}

function sliderToZoom(val) {
  if (CVMedia.sliderToZoom) return CVMedia.sliderToZoom(val, ZOOM_MIN, ZOOM_MAX);
  const minL = Math.log10(ZOOM_MIN);
  const maxL = Math.log10(ZOOM_MAX);
  const t = Math.max(0, Math.min(1, val / 1000));
  return Math.pow(10, minL + (maxL - minL) * t);
}

function zoomToSlider(zoom) {
  if (CVMedia.zoomToSlider) return CVMedia.zoomToSlider(zoom, ZOOM_MIN, ZOOM_MAX);
  const minL = Math.log10(ZOOM_MIN);
  const maxL = Math.log10(ZOOM_MAX);
  const t = (Math.log10(zoom) - minL) / (maxL - minL);
  return Math.round(Math.max(0, Math.min(1000, t * 1000)));
}

/**
 * @param {{ userZoom?: boolean }} [opts]
 *   userZoom — wheel/keyboard zoom. Floating badge only in fullscreen (not window slideshow;
 *   restored window already has the statusbar slider + %).
 */
function updateZoomHUD(opts = {}) {
  syncViewModeButtons();
  // Report zoom relative to the calibrated screen-capture size. Internally
  // state.zoom still contains the CSS-pixel transform (1 / devicePixelRatio
  // at capture 1:1), but the user-facing 1:1 view must read as 100%.
  const baseZoom = getOriginalZoom();
  const displayZoom = baseZoom > 0 ? state.zoom / baseZoom : state.zoom;
  const pct = Math.round(displayZoom * 100);
  $('zoom-pct').textContent = pct + '%';
  const slider = $('zoom-slider');
  if (slider) slider.value = zoomToSlider(displayZoom);
  const zoomHud = $('mode-hud'); // unified view HUD (zoom here, mode names elsewhere)
  if (!zoomHud) return;
  zoomHud.classList.remove('above-toolbar');

  // Floating badge is fullscreen-only
  if (!state.isGhost) {
    zoomHud.classList.remove('visible', 'hud-hidden-fade');
    clearTimeout(state.zoomTimer);
    return;
  }

  // Fullscreen presentation: show badge only on intentional user zoom, never on fit/slide
  if (state.slideshowActive && !opts.userZoom) {
    zoomHud.classList.remove('visible');
    zoomHud.classList.add('hud-hidden-fade');
    clearTimeout(state.zoomTimer);
    return;
  }

  // User zoom (or normal FS zoom) — show badge; own short fade so slideshow idle-hide won't kill it instantly
  zoomHud.textContent = pct + '%';
  zoomHud.classList.add('visible');
  zoomHud.classList.remove('hud-hidden-fade');
  clearTimeout(state.zoomTimer);
  // Don't call resetHudTimer here during slideshow — it was re-hiding the badge on every tick
  if (state.slideshowActive) {
    state.zoomTimer = setTimeout(() => {
      zoomHud.classList.remove('visible');
      zoomHud.classList.add('hud-hidden-fade');
    }, 1200);
  } else if (typeof resetHudTimer === 'function') {
    resetHudTimer();
  }
}

$('zoom-slider').addEventListener('input', (e) => {
  if (state.images.length === 0) return;
  registerCanvasInteraction();
  const val = parseInt(e.target.value, 10);
  const newZoom = sliderToZoom(val) * getOriginalZoom();
  state.viewMode = 'custom';
  state.zoom = newZoom;
  state.panX = 0;
  state.panY = 0;
  applyTransform(true, { userZoom: true });
});

$('zoom-slider').addEventListener('wheel', (e) => {
  if (state.images.length === 0) return;
  e.preventDefault();
  e.stopPropagation();
  // Slightly larger steps so the slider tracks wheel zoom better
  const delta = e.deltaY < 0 ? -22 : 22;
  let val = parseInt($('zoom-slider').value, 10) + delta;
  val = Math.max(0, Math.min(1000, val));
  $('zoom-slider').value = val;
  $('zoom-slider').dispatchEvent(new Event('input'));
}, { passive: false });

function updateFileStats() {
  if (window.CVYouTube.active()) return;
  const dimsEl = $('img-dims');
  const weightEl = $('img-weight');
  if (!dimsEl || !weightEl) return;

  if (state.current === -1 || !state.images[state.current]) {
    $('image-format').textContent = '';
    dimsEl.textContent = '—';
    weightEl.textContent = '—';
    return;
  }

  const im = state.images[state.current];
  $('image-format').textContent = window.CVFormats.extension(im).slice(1).toUpperCase();
  const w = window.CVFormats.isAudio(im) ? 0 : im.w || mainImg.naturalWidth || 0;
  const h = window.CVFormats.isAudio(im) ? 0 : im.h || mainImg.naturalHeight || 0;
  dimsEl.textContent = (w && h) ? `${w} × ${h}` : '—';

  // Prefer known size on the image entry / File object
  let bytes = Number(im.size);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    bytes = Number(im.file && im.file.size);
  }
  if (Number.isFinite(bytes) && bytes > 0) {
    im.size = bytes;
    weightEl.textContent = formatBytes(bytes);
  } else {
    weightEl.textContent = '…';
    // Resolve from disk when size wasn't provided by the open/scan path
    const fpath = im.file && im.file.path;
    if (isElectron && fpath && window.electronAPI.getFileInfo) {
      const token = fpath + '@' + state.current;
      weightEl.dataset.pending = token;
      window.electronAPI.getFileInfo(fpath).then((info) => {
        if (!info || weightEl.dataset.pending !== token) return;
        if (state.current < 0 || !state.images[state.current]) return;
        const cur = state.images[state.current];
        if (!cur.file || cur.file.path !== fpath) return;
        if (Number.isFinite(info.size) && info.size >= 0) {
          cur.size = info.size;
          if (cur.file) cur.file.size = info.size;
          weightEl.textContent = formatBytes(info.size);
        } else {
          weightEl.textContent = '—';
        }
        delete weightEl.dataset.pending;
      }).catch(() => {
        if (weightEl.dataset.pending === token) {
          weightEl.textContent = '—';
          delete weightEl.dataset.pending;
        }
      });
    } else {
      weightEl.textContent = '—';
    }
  }
}

/** Slightly faster than before (0.001 → 0.00145) so full range needs fewer wheel notches. */
const WHEEL_ZOOM_FACTOR = 0.00145;

function zoomAt(delta, cx, cy) {
  registerCanvasInteraction();
  state.viewMode = 'custom';
  const rect = viewerWrap.getBoundingClientRect();
  const ox = cx - rect.left - rect.width / 2;
  const oy = cy - rect.top  - rect.height / 2;

  const oldZoom = state.zoom;
  let newZoom = state.zoom * (1 + delta * WHEEL_ZOOM_FACTOR);
  const baseZoom = getOriginalZoom();
  newZoom = Math.max(ZOOM_MIN * baseZoom, Math.min(ZOOM_MAX * baseZoom, newZoom));

  const ratio = newZoom / oldZoom;
  state.panX = ox + (state.panX - ox) * ratio;
  state.panY = oy + (state.panY - oy) * ratio;
  state.zoom = newZoom;
  applyTransform(false, { userZoom: true, coalesceCapture: true });
}

// ── NAVIGATION ──
function goToBoundary(which) {
  if (!state.images.length) return;
  const idx = which === 'start' ? 0 : state.images.length - 1;
  if (idx === state.current && state.current >= 0) {
    updateSidebarActive();
    return;
  }
  // Use a null direction so this explicit command is never rejected while
  // another image transition is still settling.
  showImage(idx, null, true);
}

function prev() {
  registerCanvasInteraction();
  if (state.images.length === 0 || (state.transitioning && !window.CVFormats.isPlayable(state.images[state.current]))) return;
  const next = (state.current - 1 + state.images.length) % state.images.length;
  showImage(next, 'right');
  hideActionBarOnNavigate();
  if (state.slideshowPlaying) scheduleSlideshowTick();
}

function next() {
  registerCanvasInteraction();
  if (state.images.length === 0 || (state.transitioning && !window.CVFormats.isPlayable(state.images[state.current]))) return;
  const nxt = (state.current + 1) % state.images.length;
  showImage(nxt, 'left');
  hideActionBarOnNavigate();
  if (state.slideshowPlaying) scheduleSlideshowTick();
}

// ── SLIDESHOW ──
const SLIDESHOW_INTERVALS = [2000, 3000, 5000, 10000];

function getSlideshowIntervalMs() {
  const raw = state.settings && state.settings.app && state.settings.app.slideshowIntervalMs;
  const n = parseInt(raw, 10);
  if (SLIDESHOW_INTERVALS.includes(n)) return n;
  return 3000;
}

function isSlideshowLoop() {
  return !(state.settings && state.settings.app && state.settings.app.slideshowLoop === false);
}

function isSlideshowEnterFs() {
  return !(state.settings && state.settings.app && state.settings.app.slideshowEnterFullscreen === false);
}

function setSlideshowLoop(on) {
  const app = ensureAppSettings();
  app.slideshowLoop = !!on;
  persistAppSettings();
  updateSlideshowUI();
}

function setSlideshowIntervalMs(ms) {
  const app = ensureAppSettings();
  const n = parseInt(ms, 10);
  app.slideshowIntervalMs = SLIDESHOW_INTERVALS.includes(n) ? n : 3000;
  persistAppSettings();
  updateSlideshowUI();
  if (state.slideshowPlaying) scheduleSlideshowTick();
}

function clearSlideshowTimer() {
  if (state.slideshowTimer) {
    clearTimeout(state.slideshowTimer);
    state.slideshowTimer = null;
  }
}

function scheduleSlideshowTick() {
  clearSlideshowTimer();
  if (!state.slideshowActive || !state.slideshowPlaying) return;
  const ms = getSlideshowIntervalMs();
  state.slideshowTimer = setTimeout(() => {
    state.slideshowTimer = null;
    slideshowAdvance(1, { fromTimer: true });
  }, ms);
}

/**
 * Advance slideshow by ±1, skipping hidden images.
 * When loop is off, stop at ends instead of wrapping.
 */
function slideshowAdvance(dir, opts = {}) {
  if (!state.slideshowActive) return;
  const n = state.images.length;
  if (n === 0) {
    stopSlideshow({ silent: true });
    return;
  }

  const loop = isSlideshowLoop();
  let idx = state.current;
  if (idx < 0) idx = 0;

  for (let step = 0; step < n; step++) {
    let candidate = idx + dir;
    if (candidate < 0 || candidate >= n) {
      if (loop) {
        candidate = dir > 0 ? 0 : n - 1;
      } else {
        // End of set
        pauseSlideshow();
        const t = CVI18n.pack();
        if (opts.fromTimer && typeof showToast === 'function') {
          showToast(t.toast_slideshow_end, 'info');
        }
        updateSlideshowUI(); // keep fade state; end of set
        return;
      }
    }
    idx = candidate;
    const im = state.images[idx];
    if (im && !window.CVFormats.isPlayable(im)) {
      state.viewMode = 'fit';
      showImage(idx, dir > 0 ? 'left' : 'right');
      if (state.slideshowPlaying) scheduleSlideshowTick();
      // Labels/counter only — do not reveal chrome or reset HUD timer
      updateSlideshowUI();
      return;
    }
  }

  // No visible images
  stopSlideshow({ silent: true });
}

function startSlideshow(opts = {}) {
  if (window.CVVideo.active()) return;
  if (!checkImageLoaded()) return;
  if (visibleImageCount() <= 0) return;

  const t = CVI18n.pack();

  const wasActive = state.slideshowActive;
  state.slideshowActive = true;
  state.slideshowPlaying = true;
  document.body.classList.add('slideshow-active');

  // Enter immersive fullscreen once when starting (optional)
  const wantFs = opts.enterFullscreen !== undefined ? opts.enterFullscreen : isSlideshowEnterFs();
  if (wantFs && !state.isGhost) {
    state.slideshowEnteredFs = true;
    if (typeof applyImmersiveFullscreen === 'function') {
      applyImmersiveFullscreen(true);
    } else if (typeof toggleFullscreen === 'function') {
      toggleFullscreen();
    }
  }

  // Always fit for a clean presentation (reflow after dock hides via .slideshow-active)
  state.viewMode = 'fit';
  const refit = () => {
    const im = state.images[state.current];
    if (im && im.w && im.h) fitToWindow(im.w, im.h);
  };
  refit();
  requestAnimationFrame(refit);

  // Presentation chrome: hidden until the user moves the mouse
  updateSlideshowUI({ hide: true });
  hideFloatingChromeForSlideshow();
  if (typeof updateNavVisibility === 'function') updateNavVisibility();
  scheduleSlideshowTick();

  syncGhostCloseTooltip();

  if (!wasActive && typeof showToast === 'function') {
    const modeTip = state.isGhost
      ? (t.toast_slideshow_start_fs || t.toast_slideshow_start)
      : (t.toast_slideshow_start_win || t.toast_slideshow_start);
    showToast(modeTip, 'info', 1000);
  }
}

function pauseSlideshow() {
  if (!state.slideshowActive) return;
  state.slideshowPlaying = false;
  clearSlideshowTimer();
  updateSlideshowUI(); // no force reveal
}

function resumeSlideshow() {
  if (!state.slideshowActive) {
    startSlideshow();
    return;
  }
  state.slideshowPlaying = true;
  scheduleSlideshowTick();
  updateSlideshowUI(); // keep current visibility
}

/** Fade all floating chrome (incl. presentation bar). Mouse move re-shows via resetHudTimer. */
function hideFloatingChromeForSlideshow() {
  clearTimeout(hudTimer);
  const fade = (id, cls) => {
    const el = $(id);
    if (el) el.classList.add(cls);
  };
  fade('slideshow-hud', 'hud-hidden-fade');
  fade('ghost-close', 'hud-hidden-fade');
  fade('viewer-filename', 'hud-hidden-fade');
  fade('nav-container', 'hud-hidden-fade');
  fade('mode-hud', 'hud-hidden-fade');
  const kbd = $('kbd-hint');
  if (kbd && state.isGhost) kbd.classList.add('hud-hidden');
  const zh = $('mode-hud');
  if (zh) zh.classList.remove('visible');

  // Re-arm hide timer only after next mouse reveal (mousemove → resetHudTimer)
}

function toggleSlideshowPlay() {
  if (!state.slideshowActive) {
    startSlideshow();
    return;
  }
  if (state.slideshowPlaying) pauseSlideshow();
  else resumeSlideshow();
}

/**
 * End presentation. Optionally leave fullscreen only if we entered FS for this slideshow
 * (or re-entered FS while it was running). X / Enter alone never call this.
 * @param {{ silent?: boolean, keepFullscreen?: boolean }} [opts]
 */
function stopSlideshow(opts = {}) {
  const wasActive = state.slideshowActive;
  clearSlideshowTimer();
  state.slideshowActive = false;
  state.slideshowPlaying = false;
  document.body.classList.remove('slideshow-active');

  // Leave FS only if presentation "owns" it (started in FS or user re-entered FS while playing)
  const leaveFs = state.slideshowEnteredFs && state.isGhost && opts.keepFullscreen !== true;
  state.slideshowEnteredFs = false;

  updateSlideshowUI();
  syncGhostCloseTooltip();

  if (leaveFs && typeof applyImmersiveFullscreen === 'function') {
    // keepFullscreen path handled above; avoid re-entrancy on slideshowEnteredFs
    applyImmersiveFullscreen(false);
  }

  // Dock strip + side nav return — reflow fit layout
  if (wasActive) {
    if (typeof updateNavVisibility === 'function') updateNavVisibility();
    requestAnimationFrame(() => {
      const im = state.images[state.current];
      if (im && im.w && im.h && state.viewMode === 'fit') fitToWindow(im.w, im.h);
    });
  }

  if (wasActive && !opts.silent) {
    const t = CVI18n.pack();
    if (typeof showToast === 'function') {
      showToast(t.toast_slideshow_stop, 'info', 800);
    }
  }
}

/**
 * Sync slideshow chrome.
 * @param {{ reveal?: boolean, hide?: boolean }} [opts]
 *   reveal — show bar (mouse interaction / explicit)
 *   hide — start faded (presentation idle; mouse will reveal)
 * Never thrash classes on every slide tick.
 */
function updateSlideshowUI(opts = {}) {
  const hud = $('slideshow-hud');
  if (!hud) return;
  const active = !!state.slideshowActive;
  hud.hidden = !active;
  hud.setAttribute('aria-hidden', active ? 'false' : 'true');
  hud.classList.toggle('visible', active);

  if (!active) {
    hud.classList.remove('hud-hidden-fade', 'visible');
  } else if (opts.hide) {
    hud.classList.add('hud-hidden-fade');
  } else if (opts.reveal) {
    hud.classList.remove('hud-hidden-fade');
  }
  // else: leave current fade state alone (advance/tick only updates labels)

  const playBtn = $('ss-play');
  if (playBtn) {
    playBtn.classList.toggle('is-playing', state.slideshowPlaying);
    const t = CVI18n.pack();
    const tip = state.slideshowPlaying
      ? (t.ss_pause_title)
      : (t.ss_play_title);
    setCyberTooltip(playBtn, tip);
    playBtn.setAttribute('aria-label', tip);
    const iconPlay = playBtn.querySelector('.ss-ico-play');
    const iconPause = playBtn.querySelector('.ss-ico-pause');
    if (iconPlay) iconPlay.hidden = !!state.slideshowPlaying;
    if (iconPause) iconPause.hidden = !state.slideshowPlaying;
  }

  const loopBtn = $('ss-loop');
  if (loopBtn) {
    const loopOn = isSlideshowLoop();
    loopBtn.classList.toggle('active', loopOn);
    loopBtn.setAttribute('aria-pressed', loopOn ? 'true' : 'false');
    const t = CVI18n.pack();
    setCyberTooltip(loopBtn, loopOn
      ? (t.ss_loop_on_title)
      : (t.ss_loop_off_title));
  }

  const sel = $('ss-interval');
  if (sel) {
    const ms = getSlideshowIntervalMs();
    if (String(sel.value) !== String(ms)) sel.value = String(ms);
  }

  // Counter only — cheap update, no class thrashing
  const status = $('ss-status');
  if (status && state.images.length && state.current >= 0) {
    status.textContent = (state.current + 1) + ' / ' + state.images.length;
  } else if (status) {
    status.textContent = '';
  }

  const tb = $('btn-slideshow');
  if (tb) {
    tb.classList.toggle('active', state.slideshowActive && state.slideshowPlaying);
  }

  syncGhostCloseTooltip();
}

function toggleSlideshowLoop() {
  setSlideshowLoop(!isSlideshowLoop());
  const t = CVI18n.pack();
  if (typeof showToast === 'function') {
    showToast(
      isSlideshowLoop()
        ? (t.toast_slideshow_loop_on)
        : (t.toast_slideshow_loop_off),
      'info',
      800
    );
  }
}

function cycleSlideshowInterval() {
  const cur = getSlideshowIntervalMs();
  const i = SLIDESHOW_INTERVALS.indexOf(cur);
  const next = SLIDESHOW_INTERVALS[(i + 1) % SLIDESHOW_INTERVALS.length];
  setSlideshowIntervalMs(next);
  const t = CVI18n.pack();
  const sec = (next / 1000).toFixed(next % 1000 === 0 ? 0 : 1);
  if (typeof showToast === 'function') {
    showToast((t.toast_slideshow_interval).replace('{sec}', sec), 'info', 800);
  }
}

// ── UI UPDATES ──
function visibleImageCount() {
  return state.images.length;
}

function updateNavVisibility() {
  const nav = $('nav-container');
  if (!nav) return;
  // Side arrows hidden entirely during presentation (slideshow HUD has prev/next)
  if (state.slideshowActive) {
    nav.classList.add('nav-useless');
    return;
  }
  nav.classList.toggle('nav-useless', visibleImageCount() <= 1);
}

function updateCounter() {
  const el = $('img-counter');
  if (!el) return;

  if (state.images.length === 0) {
    el.textContent = '';
    el.removeAttribute('data-tooltip');
    el.classList.remove('cyber-tooltip');
    updateNavVisibility();
    syncEmptyState();
    return;
  }

  const t = CVI18n.pack();

  const currentNum = state.current + 1;
  const totalNum = state.images.length;

  const labelText = currentNum + ' / ' + totalNum;

  let tooltipText = t.image_counter_tooltip;
  tooltipText = tooltipText.replace('{current}', currentNum).replace('{total}', totalNum);

  el.textContent = labelText;
  setCyberTooltip(el, tooltipText);
  el.classList.add('tooltip-top');

  updateNavVisibility();
  syncEmptyState();
  if (state.slideshowActive && typeof updateSlideshowUI === 'function') {
    updateSlideshowUI();
  }
}

/**
 * Empty-state chrome: body.empty-state drives CSS (hide hints/status/nav noise).
 * Toolbar tools that need an image are disabled (and hidden via CSS in empty).
 */
function syncEmptyState() {
  const hasMedia = !!state.images.length && state.current >= 0;
  // While a tab is loading (viewerLoading), the chrome keeps its docked viewer
  // layout and the spinner shows instead; the welcome banner only appears when
  // the viewer is genuinely empty.
  const empty = !hasMedia && !state.viewerLoading;
  const idle = !hasMedia;
  if (empty && document.body.classList.contains('image-error')) {
    // Returning from an invalid favorite to an empty gallery must show only
    // the welcome banner, never the stale invalid-image banner as well.
    clearImageError();
  }
  document.body.classList.toggle('empty-state', empty);
  renderWelcomeRecents();

  const needs = document.querySelectorAll('#kbd-hint .needs-image, #kbd-hint .needs-image .kbd-btn');
  needs.forEach((el) => {
    if (el.classList && el.classList.contains('kbd-sep')) return;
    if (el.tagName === 'BUTTON' || el.classList.contains('kbd-btn')) {
      el.disabled = idle;
      el.classList.toggle('is-disabled', idle);
      if (idle) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    }
  });

  // Nested buttons inside .control-group.needs-image
  ['btn-show-folder', 'btn-fit-hud', 'btn-orig-hud', 'btn-fs-hud', 'btn-slideshow',
    'btn-rot-l', 'btn-rot-r', 'btn-history-undo', 'btn-history-redo', 'btn-crop', 'btn-resize', 'btn-adjust', 'btn-props', 'btn-copy', 'btn-trash', 'btn-print', 'btn-fav',
    'btn-center', 'btn-go-start', 'btn-go-end'
  ].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.disabled = idle;
    el.classList.toggle('is-disabled', idle);
  });

  updateHUDStates();
  updateCenterBtnVisibility();
}

/**
 * Invalid-image state: when the current image fails to decode (corrupted,
 * not a real image, or an unsupported container), show the error banner over
 * the canvas and disable the toolbar tools that can't operate without pixels.
 * Unlike empty-state (0 images), here state.images has an entry but the frame
 * is blank, so chrome is driven by a dedicated body.image-error class.
 *
 * Tools kept enabled (allowlist): Abrir, Propiedades, Borrar, Mostrar ruta.
 * Everything else under #kbd-hint (needs-image + rotate) is disabled.
 */
const IMAGE_ERROR_TOOLBAR_KEEP = new Set(['btn-open-hud', 'btn-props', 'btn-trash', 'btn-show-folder']);

function applyImageErrorToolbars(active) {
  const buttons = document.querySelectorAll('#kbd-hint button');
  buttons.forEach((b) => {
    if (!b || !b.id) return;
    if (IMAGE_ERROR_TOOLBAR_KEEP.has(b.id)) return;
    if (active) {
      b.disabled = true;
      b.classList.add('is-disabled');
      b.setAttribute('aria-disabled', 'true');
    } else {
      // Only re-enable tools that would be live for a real image. Empty-state
      // owns the 0-image case (it re-disables as needed via syncEmptyState).
      const empty = !state.images.length || state.current < 0;
      if (!empty) {
        b.disabled = false;
        b.classList.remove('is-disabled');
        b.removeAttribute('aria-disabled');
      }
    }
  });
}

function setImageError(im) {
  document.body.classList.add('image-error');
  // The banner is shown through the body class, so its own attributes must
  // follow: hidden + aria-hidden would keep its buttons out of the a11y tree.
  const banner = $('error-banner');
  if (banner) { banner.hidden = false; banner.setAttribute('aria-hidden', 'false'); }
  applyImageErrorToolbars(true);

  const t = CVI18n.pack();
  const sub = $('error-banner-sub');
  $('btn-relocate-tab').hidden = !isElectron;
  if (sub) {
    const name = (im && im.file && im.file.name) ? im.file.name : '';
    const tpl = im?.unavailable || im?.missingDraft ? t.tabs_missing : im?.mediaError ? CVI18n.t('media_error_' + im.mediaError) : window.CVFormats.isAudio(im) ? t.audio_error : window.CVFormats.isPlayable(im) ? t.video_error : t.error_image_sub;
    if (name && tpl) sub.textContent = tpl.replace('{name}', name);
    else sub.textContent = CVI18n.t('error_image_sub_generic');
  }
  if (mainImg) {
    mainImg.classList.remove('loaded');
    mainImg.style.opacity = '0';
  }
  if (typeof syncRotationState === 'function') syncRotationState();
  if (typeof updateFileStats === 'function') updateFileStats();
}

function clearImageError() {
  $('btn-relocate-tab').hidden = true;
  document.body.classList.remove('image-error');
  applyImageErrorToolbars(false);
  const banner = $('error-banner');
  if (banner) { banner.hidden = true; banner.setAttribute('aria-hidden', 'true'); }
  if (mainImg) mainImg.style.opacity = '';
}

// ── MOUSE / TOUCH ──
viewerWrap.addEventListener('wheel', e => {
  if (window.CVYouTube.active()) return;
  if (window.CVFormats.isAudio(state.images[state.current])) return;
  if (e.target.closest('#video-controls')) return;
  if (window.CVVideo.active() && state.isGhost) { e.preventDefault(); return; }
  // Invalid-file view: the blank frame has nothing to zoom.
  if (document.body.classList.contains('image-error')) return;
  if (state.images.length === 0 || state.isCropping) return;
  e.preventDefault();
  const delta = -e.deltaY;
  zoomAt(delta, e.clientX, e.clientY);
}, { passive: false });

viewerWrap.addEventListener('mousedown', e => {
  if (window.CVYouTube.active()) return;
  if (window.CVFormats.isAudio(state.images[state.current])) return;
  if (e.target.closest('#video-controls')) return;
  if (window.CVVideo.active() && state.isGhost) return;
  // Invalid-file view: there is no frame to pan, so the grab cursor and a
  // drag would only confuse (CSS also resets the cursor there).
  if (document.body.classList.contains('image-error')) return;
  if (e.target.closest('#kbd-hint') || e.target.closest('#topbar') || e.target.closest('#sidebar')) return;
  // The side arrows are navigation, not a pan surface: a press on them must not
  // start a drag of the frame underneath (visible in the video player too).
  if (e.target.closest('#nav-container')) return;
  if (e.button !== 0 || state.images.length === 0 || state.isCropping) return;
  state.dragging = true;
  state.dragStartX = e.clientX;
  state.dragStartY = e.clientY;
  state.panStartX  = state.panX;
  state.panStartY  = state.panY;
  viewerWrap.classList.add('dragging');
});

window.addEventListener('mousemove', e => {
  if (!state.dragging) return;
  registerCanvasInteraction();
  state.panX = state.panStartX + (e.clientX - state.dragStartX);
  state.panY = state.panStartY + (e.clientY - state.dragStartY);
  applyTransform(false, { coalesceCapture: true });
});

window.addEventListener('mouseup', () => {
  state.dragging = false;
  viewerWrap.classList.remove('dragging');
  if (transformCaptureTimer) commitTransformCapture();
});

// Double click action (configurable: fullscreen / toggle zoom (fit<->1:1) / fit / original / none)
viewerWrap.addEventListener('dblclick', e => {
  // Cropping owns the pointer: a double-click while adjusting the selection
  // would fullscreen or zoom the image mid-crop. Ignore it until Apply/Cancel.
  if (state.isCropping) return;
  // Invalid-file view: the banner owns the screen; a double-click must not
  // fullscreen or zoom a blank frame.
  if (document.body.classList.contains('image-error')) return;
  if (window.CVYouTube.active()) return;
  if (e.target.closest('#video-controls')) return;
  // The side arrows are player chrome too: a double-click on an arrow must not
  // fullscreen the video behind it.
  if (e.target.closest('#nav-container')) return;
  // In video mode double-click always fullscreens (YouTube behavior); the
  // single-click pause lives in the video player with its own timer.
  if (window.CVVideo.active()) { window.CVVideo.handleVideoDblClick(); return; }
  if (e.target.closest('#kbd-hint') || e.target.closest('#topbar') || e.target.closest('#sidebar') || e.target.closest('#nav-container')) return;
  // The drop-zone buttons already handle their own clicks; don't open the dialog twice on double-click.
  if (e.target.closest('#btn-drop-open') || e.target.closest('#btn-drop-paste') || e.target.closest('#btn-drop-youtube') || e.target.closest('#btn-drop-icon')) return;
  const action = state.settings && state.settings.app ? normalizeDblClickAction(state.settings.app.dblClickAction) : 'fullscreen';
  if (action === 'none') return;
  // Empty canvas: double-click opens an image (Photoshop-style), independent of the action setting.
  if (state.images.length === 0) {
    openImageDialog();
    return;
  }
  if (action === 'fullscreen') {
    toggleFullscreen();
    return;
  }
  const im = state.images[state.current];
  if (!im || !im.w) return;
  const vw = viewerWrap.clientWidth, vh = viewerWrap.clientHeight;
  const fitScale = Math.min((vw - 24) / im.w, (vh - 24) / im.h, 1);
  if (action === 'fit') {
    state.viewMode = 'fit';
    state.zoom = fitScale;
    state.panX = 0;
    state.panY = 0;
    applyTransform(true);
    return;
  }
  if (action === 'original') {
    setOriginalView(true);
    return;
  }
  // action === 'toggle-zoom' (legacy fit <-> 1:1)
  if (state.viewMode === 'original') {
    state.viewMode = 'fit';
    state.zoom = fitScale;
    state.panX = 0;
    state.panY = 0;
  } else {
    setOriginalView(true);
    return;
  }
  applyTransform(true);
});

// Touch pinch
let lastPinchDist = 0;
viewerWrap.addEventListener('touchstart', e => {
  if (window.CVYouTube.active()) return;
  if (window.CVFormats.isAudio(state.images[state.current])) return;
  if (e.target.closest('#video-controls')) return;
  if (window.CVVideo.active() && state.isGhost) return;
  if (e.target.closest('#kbd-hint') || e.target.closest('#topbar') || e.target.closest('#sidebar') || e.target.closest('#nav-container')) return;
  if (e.touches.length === 2) {
    lastPinchDist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
  } else if (e.touches.length === 1) {
    state.dragging = true;
    state.dragStartX = e.touches[0].clientX;
    state.dragStartY = e.touches[0].clientY;
    state.panStartX  = state.panX;
    state.panStartY  = state.panY;
  }
});

viewerWrap.addEventListener('touchmove', e => {
  if (window.CVYouTube.active()) return;
  if (e.target.closest('#video-controls')) return;
  if (window.CVVideo.active() && state.isGhost) { e.preventDefault(); return; }
  e.preventDefault();
  if (e.touches.length === 2) {
    const dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
    const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    if (lastPinchDist > 0) {
      const ratio = dist / lastPinchDist;
      const rect = viewerWrap.getBoundingClientRect();
      const ox = cx - rect.left - rect.width / 2;
      const oy = cy - rect.top  - rect.height / 2;
      state.viewMode = 'custom';
      const oldZoom = state.zoom;
      const baseZoom = getOriginalZoom();
      const newZoom = Math.max(ZOOM_MIN * baseZoom, Math.min(ZOOM_MAX * baseZoom, state.zoom * ratio));
      const r = newZoom / oldZoom;
      state.panX = ox + (state.panX - ox) * r;
      state.panY = oy + (state.panY - oy) * r;
      state.zoom = newZoom;
      applyTransform(false, { coalesceCapture: true });
    }
    lastPinchDist = dist;
  } else if (e.touches.length === 1 && state.dragging) {
    state.panX = state.panStartX + (e.touches[0].clientX - state.dragStartX);
    state.panY = state.panStartY + (e.touches[0].clientY - state.dragStartY);
    applyTransform(false, { coalesceCapture: true });
  }
}, { passive: false });

viewerWrap.addEventListener('touchend', e => {
  if (e.touches.length < 2) lastPinchDist = 0;
  if (e.touches.length === 0) state.dragging = false;
  if (transformCaptureTimer) commitTransformCapture();
});

// ── KEYBOARD ──
document.addEventListener('keydown', e => {
  if (e.isComposing) return;
  // Ctrl+F resolves in one place: inside Settings it focuses the search field
  // even when another control has focus; elsewhere it keeps the normal
  // fullscreen behaviour under the same guards as the other window shortcuts.
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    if ($('modal-config')?.classList.contains('active') && topModal() === $('modal-config') &&
        !isConfigHotkeyCapturing() && !$('custom-ctx-menu')?.classList.contains('open')) {
      e.preventDefault();
      focusConfigSearch();
      return;
    }
    if (window.CVWorkspace.busy) { e.preventDefault(); return; }
    if (editableTextTarget(e.target) || e.target.closest?.('select') || state.isCropping ||
        document.body.classList.contains('modal-open') || $('modal-first-close')?.classList.contains('active')) {
      return;
    }
    if (isRotationPreviewPending()) { e.preventDefault(); return; }
    e.preventDefault();
    if (checkImageLoaded()) toggleFullscreen();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l' && !e.altKey) { e.preventDefault(); window.CVYouTube.openDialog(); return; }
  if (window.CVWorkspace.busy && e.key !== 'F4') { e.preventDefault(); return; }
  // Escape always closes overlays, even when an input has focus
  if (e.key === 'Escape' || e.key === 'Esc') {
    // The context menu is the topmost layer: close it before anything else,
    // whichever handler the key event reaches first.
    if ($('custom-ctx-menu')?.classList.contains('open')) {
      e.preventDefault();
      hideCustomContextMenu(true);
      return;
    }
    // A styled select popup sits above its dialog: close only the popup.
    if (window.CVConfigSelects?.isOpen?.()) {
      e.preventDefault();
      window.CVConfigSelects.close(true);
      return;
    }
    // The tab switcher owns its confirmation state; it closes itself and
    // restores focus to its button.
    if (window.CVWorkspace.closeSwitcher?.()) { e.preventDefault(); return; }
    if (window.CVVideo.closeMenu(true)) { e.preventDefault(); return; }
    if (!$('shortcuts-popover')?.hidden && shortcutsSearchHasQuery()) {
      clearShortcutsSearch();
      e.preventDefault();
      return;
    }
    if (closeShortcutsPopover()) {
      e.preventDefault();
      return;
    }
    const menuPanel = $('main-menu');
    if (menuPanel && menuPanel.classList.contains('open')) {
      menuPanel.classList.remove('open');
      const btnMenu = $('btn-menu');
      if (btnMenu) btnMenu.classList.remove('open');
      e.preventDefault();
      return;
    }
    // Cancel crop (Esc) before other escape actions
    if (state.isCropping) {
      const cancelBtn = $('btn-crop-cancel');
      if (cancelBtn) cancelBtn.click();
      e.preventDefault();
      return;
    }
    if (isRotationPreviewPending()) {
      discardPendingChanges();
      e.preventDefault();
      return;
    }
    // Stop slideshow first (may also leave FS if we entered for it)
    if (state.slideshowActive) {
      stopSlideshow();
      e.preventDefault();
      return;
    }
    if (state.isGhost) toggleFullscreen();
    if (typeof isOnboardingActive === 'function' && isOnboardingActive()) {
      finishOnboarding();
      e.preventDefault();
      return;
    }
    if ($('modal-cyber-confirm')?.classList.contains('active')) {
      closeModal('modal-cyber-confirm');
      e.preventDefault();
      return;
    }
    // About can open over Settings: Escape closes only About.
    if ($('about-overlay')?.classList.contains('active')) {
      window.closeAbout?.();
      e.preventDefault();
      return;
    }
    if ($('modal-properties')?.classList.contains('active') && window.CVMp3TagEditor?.isActive()) {
      if (window.CVMp3TagEditor.isSaving?.()) {
        e.preventDefault();
        return;
      }
      if (window.CVMp3TagEditor.hasOpenOverlay()) {
        window.CVMp3TagEditor.closeOverlays();
        e.preventDefault();
        return;
      }
      if (window.CVMp3TagEditor.isDirty()) {
        requestClosePropertiesModal();
        e.preventDefault();
        return;
      }
    }
    if ($('modal-config')?.classList.contains('active') && topModal() === $('modal-config') &&
        configSearchHasQuery() && !isConfigHotkeyCapturing()) {
      clearConfigSearch();
      e.preventDefault();
      return;
    }
    closeModal('modal-config');
    closeModal('modal-youtube');
    closeModal('modal-resize');
    closeModal('modal-adjust');
    closeModal('modal-properties');
    closeModal('modal-print-export');
    closeModal('modal-cyber-confirm');
    closeModal('modal-first-close');
    refreshModalOpenFlag();
    e.preventDefault();
    return;
  }

  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's' &&
      $('modal-properties')?.classList.contains('active') && window.CVMp3TagEditor?.isActive()) {
    e.preventDefault();
    void window.CVMp3TagEditor.save();
    return;
  }

  if (editableTextTarget(e.target) || e.target.closest?.('select')) return;

  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v' &&
      $('modal-properties')?.classList.contains('active') && window.CVMp3TagEditor?.isBasicTab?.()) {
    e.preventDefault();
    void window.CVMp3TagEditor.pasteCover();
    return;
  }

  // ── TITLEBAR HOTKEYS (same assignments as the CyberNotes title bar) ──
  // Modifiers are read directly: the shared isCtrl const is declared further
  // down and would hit its temporal dead zone here.
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    switch (e.key.toLowerCase()) {
      case 'm': e.preventDefault(); $('btn-menu').click(); return;
      case 'u': {
        e.preventDefault();
        const updateBtn = $('titlebar-update-btn');
        if (updateBtn && updateBtn.style.display !== 'none') updateBtn.click();
        return;
      }
    }
    if (e.key === 'F4') { e.preventDefault(); if (isElectron) window.electronAPI.close(); return; }
  }
  if (e.key === 'F1') { e.preventDefault(); $('btn-about').click(); return; }
  if (e.key === '?') { e.preventDefault(); setShortcutsPopoverOpen($('shortcuts-popover').hidden); return; }

  // First-close dialog: Enter → minimize to tray, Space → quit (CyberNotes map).
  // Focused inputs keep their native behavior (the INPUT/TEXTAREA guard above
  // already returned); preventDefault cancels native button activation so the
  // choice never fires twice.
  if ($('modal-first-close').classList.contains('active')) {
    if (e.key === 'Enter') { e.preventDefault(); chooseFirstClose('tray'); return; }
    if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); chooseFirstClose('quit'); return; }
  }

  // Enter applies/confirms in modals
  if (e.key === 'Enter') {
    if (state.isCropping) {
      const confirmBtn = $('btn-crop-confirm');
      if (confirmBtn && !confirmBtn.disabled) confirmBtn.click();
      e.preventDefault();
      return;
    }
    if ($('modal-resize').classList.contains('active')) {
      const btn = $('btn-confirm-resize');
      if (btn && !btn.disabled) btn.click();
      e.preventDefault();
      return;
    }
    if ($('modal-adjust').classList.contains('active')) {
      const btn = $('btn-confirm-adjust');
      if (btn && !btn.disabled) btn.click();
      e.preventDefault();
      return;
    }
    if ($('modal-cyber-confirm').classList.contains('active')) {
      const btn = $('btn-confirm-ok');
      if (btn) btn.click();
      e.preventDefault();
      return;
    }
    if ($('modal-print-export').classList.contains('active')) {
      const btn = $('btn-print-now');
      if (btn) btn.click();
      e.preventDefault();
      return;
    }
    if ($('modal-properties').classList.contains('active')) {
      if (window.CVMp3TagEditor?.isSaving?.()) {
        e.preventDefault();
        return;
      }
      const target = e.target;
      const inTagInteractive = window.CVMp3TagEditor?.isActive() && target && target !== $('props-close-btn')
        && (target.closest?.('.props-mp3-tabs, .tag-editor-grid, .tag-editor-actions, .tag-unknown-drawer, .props-cover-actions, #props-panel-lyrics') || target === $('props-tag-save-btn'));
      if (!inTagInteractive) {
        const btn = $('props-close-btn');
        if (btn && !btn.disabled) btn.click();
        e.preventDefault();
      }
      return;
    }
    if (typeof isOnboardingActive === 'function' && isOnboardingActive()) {
      const btn = $('btn-onboarding-primary');
      if (btn) btn.click();
      e.preventDefault();
      return;
    }
  }

  if (state.isCropping) return; // modo Crop: el recorte es la unica accion activa

  // A dialog owns the keyboard: content hotkeys must not act behind the modal
  // nor fire their feedback banners (paste with no image, slideshow, view
  // modes, save dialogs...). Escape, titlebar keys and the modal-internal
  // Enter confirms already ran above; unhandled keys keep native behaviour
  // (Tab focus traversal inside the dialog still works).
  if (document.body.classList.contains('modal-open')) return;

  const pendingRotation = isRotationPreviewPending();
  const isCtrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (isCtrl && !e.altKey && (key === 'z' || key === 'y')) {
    const redo = key === 'y' || e.shiftKey;
    const status = window.CVWorkspace.history.status(activeImageHistoryTab());
    if (redo ? status.canRedo : status.canUndo) {
      e.preventDefault();
      if (!e.repeat) void moveImageHistory(redo ? 'redo' : 'undo');
    }
    return;
  }

  if (window.CVVideo.active() && !isCtrl && !e.altKey && !document.querySelector('.modal-overlay.active') && !$('main-menu').classList.contains('open')) {
    const key = e.key.toLowerCase();
    // Focused playback buttons keep their native Enter/Space activation.
    if ((key === ' ' || key === 'enter') && e.target.closest('#video-controls button, #youtube-panel button')) return;
    if (key === ' ') { e.preventDefault(); if (!e.repeat) void window.CVVideo.toggle(); return; }
    if (key === 'arrowleft' || key === 'arrowright') { e.preventDefault(); window.CVVideo.seekBy(key === 'arrowleft' ? -5 : 5); return; }
    if (key === 'm') { e.preventDefault(); if (!e.repeat) window.CVVideo.toggleMute(); return; }
    if (key === '>' || key === '<') { e.preventDefault(); if (!e.repeat) window.CVVideo.cyclePlaybackRate(key === '>' ? 1 : -1); return; }
    // Step the audio visualizations without opening a menu. Audio only, where
    // the target is unambiguous; Shift+V walks the list backwards.
    if (key === 'v' && window.CVFormats.isAudio(state.images[state.current])) {
      e.preventDefault();
      if (!e.repeat) window.CVAudioVisuals.cycle(e.shiftKey ? -1 : 1);
      return;
    }
  }

  if (pendingRotation) {
    const key = e.key.toLowerCase();
    if (key === 'enter') {
      e.preventDefault();
      if (checkImageLoaded()) void saveCurrent();
      return;
    }
    if (key === 'q' || key === 'e') {
      // allow only rotation controls + save/cancel while the preview is pending
    } else {
      e.preventDefault();
      return;
    }
  }

  // Shortcuts globales
  if (isCtrl) {
    switch (e.key.toLowerCase()) {
      case 'o':
        e.preventDefault();
        openImageDialog();
        break;
      case 's': e.preventDefault(); if (checkImageLoaded()) showSaveAsDialog(); break;
      case 'p': e.preventDefault(); if (checkImageLoaded()) openPrintExportModal(); break;
      case 'c': e.preventDefault(); if (checkImageLoaded()) copyToClipboard(); break;
      case 'v': e.preventDefault(); pasteFromClipboard(); break;
      case ',': e.preventDefault(); openConfig(); break;
      case 'i':
        e.preventDefault();
        if (e.shiftKey && isElectron && window.electronAPI && window.electronAPI.openDevTools) {
          window.electronAPI.openDevTools();
        }
        break;
    }
  }

  // Alt+O opens a folder: Ctrl+O already opens a single file, so the folder
  // dialog only needs one modifier and stays out of the two-modifier chords.
  if (e.altKey && !isCtrl && !e.shiftKey && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    openFolderDialog();
    return;
  }

  switch (e.key.toLowerCase()) {
    case ' ':
      if (!isCtrl) {
        e.preventDefault();
        if (state.slideshowActive) toggleSlideshowPlay();
        else next();
      }
      break;
    case 'arrowright': case 'arrowdown':
      if (!isCtrl) {
        e.preventDefault();
        if (state.slideshowActive) slideshowAdvance(1);
        else next();
      }
      break;
    case 'arrowleft':  case 'arrowup':   case 'backspace':
      if (!isCtrl) {
        e.preventDefault();
        if (state.slideshowActive) slideshowAdvance(-1);
        else prev();
      }
      break;
    case 'q': if (checkImageLoaded()) rotate(-90); break;
    case 'e': if (checkImageLoaded()) rotate(90); break;
    case 'c': 
      if (!isCtrl) {
        e.preventDefault();
        if (checkImageLoaded()) {
          const btn = $('btn-crop');
          if (btn) btn.click();
        }
      }
      break;
    case 'r':
      if (!isCtrl) {
        e.preventDefault();
        if (checkImageLoaded()) {
          const btn = $('btn-resize');
          if (btn) btn.click();
        }
      }
      break;
    case 'j':
      if (!isCtrl) {
        e.preventDefault();
        if (checkImageLoaded()) {
          const btn = $('btn-adjust');
          if (btn) btn.click();
        }
      }
      break;
    case 'h':
      if (!isCtrl) {
        e.preventDefault();
        if (checkImageLoaded()) flipImage(e.shiftKey ? 'v' : 'h');
      }
      break;
    case 'g': case 'G': if (!isCtrl && checkImageLoaded()) toggleFullscreen(); break;
    case 's':
      if (!isCtrl && checkImageLoaded()) {
        e.preventDefault();
        toggleSlideshowPlay();
      }
      break;
    case 'b': if (!isCtrl && checkImageLoaded()) $('btn-fit-hud').click(); break;
    case 'a': if (!isCtrl && checkImageLoaded()) $('btn-orig-hud').click(); break;
    case 'f': if (!isCtrl && checkImageLoaded()) toggleFavorite(); break;
    case 'w': if (!isCtrl && checkImageLoaded()) $('btn-show-folder').click(); break;
    case 'p': if (!isCtrl && checkImageLoaded()) openPropertiesForCurrent(); break;
    case 'delete':
      if (checkImageLoaded()) trashCurrentImage();
      break;
    case 'enter':
      e.preventDefault();
      if (checkImageLoaded()) toggleFullscreen();
      break;
    case '+': case '=':
      if (checkImageLoaded()) zoomAt(150, viewerWrap.clientWidth/2, viewerWrap.clientHeight/2);
      break;
    case '-':
      if (checkImageLoaded()) zoomAt(-150, viewerWrap.clientWidth/2, viewerWrap.clientHeight/2);
      break;
    case '0':
      if (checkImageLoaded()) {
        const im = state.images[state.current];
        if (im && im.w) { state.viewMode = 'fit'; fitToWindow(im.w, im.h); }
      }
      break;
  }
});

function handleFileDeleted(index) {
  const image = typeof index === 'number' ? state.images[index] : index;
  if (!image) return;
  const filePath = image.file?.path;
  if (filePath) {
    state.settings.app.favorites = (state.settings.app.favorites || []).filter(item =>
      window.CVTabs.pathKey(item) !== window.CVTabs.pathKey(filePath));
    if (isElectron) window.electronAPI.saveSettings(state.settings.app);
  }
  window.CVWorkspace.fileDeleted(image);
  updateCounter();
  updateFileStats();
}

async function trashCurrentImage() {
  if (window.CVYouTube.active()) return;
  const idx = state.current;
  if (idx === -1) return;
  const im = state.images[idx];
  if (!im) return;

  showCyberConfirm({
    title: CVI18n.t('dialog_move_trash_title'),
    message: CVI18n.t('dialog_move_trash_message'),
    detail: im.file ? im.file.name : (im.url || ''),
    danger: true,
    onConfirm: async () => {
      if (isElectron && im.file && im.file.path) {
        try {
          const result = await window.electronAPI.moveToTrash(im.file.path);
          if (result && result.success) {
            handleFileDeleted(im);
          } else {
            console.error('Could not move to trash:', result && result.error);
            showToast(CVI18n.t('toast_trash_error'), 'error');
          }
        } catch (err) {
          console.error('Could not move to trash:', err);
          showToast(CVI18n.t('toast_trash_error'), 'error');
        }
      } else {
        handleFileDeleted(im);
      }
    }
  });
}

function canvasForCurrentImage() {
  if (state.current === -1 || !mainImg.complete || mainImg.naturalWidth === 0) return null;
  const iw = mainImg.naturalWidth;
  const ih = mainImg.naturalHeight;
  const rotation = state.currentRotation || 0;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (rotation === 90 || rotation === 270) {
    canvas.width = ih;
    canvas.height = iw;
  } else {
    canvas.width = iw;
    canvas.height = ih;
  }

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(mainImg, -iw / 2, -ih / 2);
  ctx.restore();
  return canvas;
}

async function copyToClipboard() {
  if (window.CVVideo.active()) return;
  const idx = state.currentIdx;
  if (idx === -1) return;
  const i18nLang = CVI18n.pack();

  try {
    const canvas = canvasForCurrentImage();
    if (canvas && isElectron && window.electronAPI.copyImageBuffer) {
      const dataUrl = canvas.toDataURL('image/png');
      await window.electronAPI.copyImageBuffer(dataUrl.substring(dataUrl.indexOf(',') + 1));
    } else if (canvas && navigator.clipboard && navigator.clipboard.write) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('canvas export failed');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    } else {
      throw new Error('clipboard unavailable');
    }
    // Success feedback goes to the view HUD (toast stays for errors).
    showModeHud(i18nLang.toast_copied);
  } catch (err) {
    console.error('Error al copiar:', err);
    showToast(i18nLang.toast_copy_error, 'error');
  }
}

function clipboardDefaultName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `clipboard-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
}

function imageDiskPath(im) {
  if (!im) return null;
  return (im.file && im.file.path) || im.path || null;
}

function bindImageToDiskPath(im, diskPath) {
  if (!im || !diskPath) return Promise.resolve();
  window.CVWorkspace.dropHistoryOverride(im);
  const name = diskPath.split(/[\\/]/).pop();
  if (im.url && String(im.url).startsWith('blob:')) {
    try { URL.revokeObjectURL(im.url); } catch (_) { /* ignore */ }
    im.url = null;
  }
  im.file = { name, path: diskPath, size: im.size || 0 };
  im.path = diskPath;
  im.fromClipboard = false;
  im.loaded = false;
  im.url = mediaUrl(diskPath, Date.now());
  im.thumbUrl = null;
  delete im.staticUrl;
  window.CVWorkspace.imageBound(im);
  return imageFileSync.markBaseline(im);
}

async function promptSavePathForImage(im) {
  if (!isElectron || !window.electronAPI.showSaveDialog) return null;
  const defaultName = (im && im.file && im.file.name) || clipboardDefaultName();
  const result = await window.electronAPI.showSaveDialog({
    title: CVI18n.t('dialog_save_image_title'),
    defaultPath: defaultName,
    filters: [
      { name: 'PNG', extensions: ['png'] },
      { name: 'JPEG', extensions: ['jpg', 'jpeg'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  if (!result || result.canceled || !result.filePath) return null;
  return result.filePath;
}

/**
 * Resolve a disk path for saving a modified image that has none yet (e.g. pasted
 * from clipboard). Unlike ensureImageDiskPath, this NEVER opens a dialog: it
 * builds a path under the OS Pictures folder (allowlisted by the IPC handler)
 * and lets save-image add the copy suffix + dedup, exactly like disk images.
 * Returns the base path (no suffix); the image entry is not mutated here.
 */
async function resolvePastedImagePath(im) {
  if (!isElectron || !window.electronAPI.getDefaultSaveDir) return null;
  let dir = '';
  try { dir = await window.electronAPI.getDefaultSaveDir(); } catch (_) { return null; }
  if (!dir) return null;
  const cur = (im && im.file && im.file.name) || clipboardDefaultName();
  const base = String(cur).replace(/\.[^.]+$/, '') || 'image';
  const dot = cur ? cur.lastIndexOf('.') : -1;
  const ext = (dot > 0) ? cur.slice(dot).toLowerCase() : '.png';
  return dir.replace(/[\\/]+$/, '') + '/' + base + ext;
}

async function ensureImageDiskPath(im) {
  const existing = imageDiskPath(im);
  if (existing) return existing;
  return promptSavePathForImage(im);
}

function insertPastedImage(blob, mime = 'image/png') {
  const file = new File([blob], clipboardDefaultName(), { type: mime || 'image/png' });
  return window.CVWorkspace.openFiles([file]);
}

// When the clipboard holds a YouTube link (no image), open it directly.
// Returns true when it handled the paste.
async function pasteYouTubeFromClipboard() {
  if (!isElectron || !window.electronAPI || !window.electronAPI.probeClipboard) return false;
  if (!window.CVYouTube || typeof window.CVYouTube.openUrl !== 'function') return false;
  try {
    const probe = await window.electronAPI.probeClipboard();
    if (!probe || probe.hasImage || !probe.text) return false;
    const text = probe.text.trim();
    if (!window.CVYouTubeSource.parse(text)) return false;
    const ok = await window.CVYouTube.openUrl(text);
    if (ok) {
      const t = CVI18n.pack();
      showToast(t.toast_youtube_pasted, 'success');
    }
    return ok;
  } catch (_) { return false; }
}

let pasting = false;

async function pasteFromClipboard() {
  // The clipboard read is async: a double click or key repeat would otherwise
  // paste the same image twice as two pathless tabs.
  if (pasting) return;
  pasting = true;
  const t = CVI18n.pack();

  try {
    if (isElectron && window.electronAPI.readClipboardImage) {
      const res = await window.electronAPI.readClipboardImage();
      if (!res || !res.ok) {
        // No image: maybe a YouTube link instead.
        if (await pasteYouTubeFromClipboard()) return;
        showToast(t.toast_paste_empty, 'info');
        return;
      }
      const raw = atob(res.buffer);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const blob = new Blob([bytes], { type: res.mime || 'image/png' });
      insertPastedImage(blob, res.mime || 'image/png');
      showToast(t.toast_pasted, 'success');
      return;
    }

    if (!navigator.clipboard || !navigator.clipboard.read) {
      showToast(t.toast_paste_error, 'error');
      return;
    }
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const blob = await item.getType(type);
      insertPastedImage(blob, type);
      showToast(t.toast_pasted, 'success');
      return;
    }
    showToast(t.toast_paste_empty, 'info');
  } catch (err) {
    console.error('Error pegando desde clipboard:', err);
    showToast(t.toast_paste_error, 'error');
  } finally {
    pasting = false;
  }
}

function checkImageLoaded() {
  if (state.current === -1 || !state.images.length) {
    const msg = CVI18n.t('toast_load_image_first');
    showToast(msg, 'info');
    return false;
  }
  return true;
}

let pendingToast = null;
function dismissToasts() {
  pendingToast = null;
  document.querySelectorAll('.cyber-toast').forEach(el => {
    clearTimeout(el._toastTimer);
    el.remove();
  });
  document.body.classList.remove('toast-active');
}

function showToast(txt, type = 'info', durationMs = 2500) {
  // An empty message renders as an unlabeled colored pill, which reads as a
  // broken banner. Never render it: log the stack so the caller that passed
  // the empty text shows up in devtools instead.
  if (!txt || !String(txt).trim()) {
    console.warn('showToast called with an empty message', new Error().stack);
    return;
  }
  const isError = type === 'error' || type === 'danger';
  const activeError = document.querySelector('.cyber-toast[data-toast-type="error"]');
  // An error must not vanish because a later info/success toast arrived.
  if (activeError && !isError) {
    pendingToast = { txt, type, durationMs };
    return;
  }
  dismissToasts();

  const t = document.createElement('div');
  t.className = 'cyber-toast';
  t.dataset.toastType = isError ? 'error' : type;
  t.setAttribute('role', isError ? 'alert' : 'status');
  t.setAttribute('aria-live', isError ? 'assertive' : 'polite');
  t.setAttribute('aria-atomic', 'true');

  const duration = Math.max(400, Number(durationMs) || 2500);
  const fadeAt = Math.max(200, duration - 300);

  // Keep toasts near the top so they don't cover crop/action panels, but clear
  // the chrome: a fixed 64px now lands behind the tab strip.
  const tabStrip = $('image-tabs');
  const chromeBottom = tabStrip && tabStrip.offsetHeight > 0 ? tabStrip.getBoundingClientRect().bottom : 0;
  const toastTop = Math.round(Math.max(64, chromeBottom + 12));
  t.style.top = `${toastTop}px`;
  t.style.animation = `toast-in 220ms ease, toast-out 280ms ease ${fadeAt}ms forwards`;
  t.textContent = txt;
  document.body.appendChild(t);
  document.body.classList.add('toast-active');
  t._toastTimer = setTimeout(() => {
    if (t.parentNode) t.remove();
    if (!document.querySelector('.cyber-toast')) document.body.classList.remove('toast-active');
    if (pendingToast) {
      const next = pendingToast;
      pendingToast = null;
      showToast(next.txt, next.type, next.durationMs);
    }
  }, duration);
}

const style = document.createElement('style');
style.textContent = `
  @keyframes toast-in { from { opacity:0; transform:translateX(-50%) translateY(-12px); } to { opacity:1; transform:translateX(-50%) translateY(0); } }
  @keyframes toast-out { to { opacity:0; transform:translateX(-50%) translateY(-12px); } }
`;
document.head.appendChild(style);

// ── BUTTONS ──
$('btn-open-hud').addEventListener('click', () => { openImageDialog(); });
$('btn-drop-open').addEventListener('click', () => { openImageDialog(); });
// The drop icon is the primary affordance on the welcome banner.
if ($('btn-drop-icon')) $('btn-drop-icon').addEventListener('click', () => { openImageDialog(); });
if ($('btn-error-open')) $('btn-error-open').addEventListener('click', () => { openImageDialog(); });
if ($('btn-welcome-recents-collapse')) {
  $('btn-welcome-recents-collapse').addEventListener('click', () => {
    setWelcomeRecentsCollapsed(true);
    $('btn-welcome-recents-expand')?.focus();
  });
}
if ($('btn-welcome-recents-expand')) {
  $('btn-welcome-recents-expand').addEventListener('click', () => {
    setWelcomeRecentsCollapsed(false);
    $('btn-welcome-recents-collapse')?.focus();
  });
}
document.querySelectorAll('[data-recents-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    welcomeRecentsTab = btn.dataset.recentsTab === 'closed' ? 'closed' : 'files';
    welcomeRecentsSignature = '';
    renderWelcomeRecents();
  });
});
const btnDropPaste = $('btn-drop-paste');
if (btnDropPaste) {
  btnDropPaste.addEventListener('click', () => {
    if (state.clipboardYouTube && window.CVYouTube && typeof window.CVYouTube.openUrl === 'function') {
      void window.CVYouTube.openUrl(state.clipboardYouTube);
      return;
    }
    if (typeof pasteFromClipboard === 'function') pasteFromClipboard();
  });
}
// The Paste affordance is dynamic: when the clipboard holds a YouTube link
// instead of an image, it relabels to "Paste YouTube URL" and opens the link.
// Electron can read the clipboard without a user gesture, so we re-probe on
// focus/visibility. Best-effort: any failure leaves the default image label.
async function syncPasteAffordance() {
  const btn = $('btn-drop-paste');
  if (!btn) return;
  let ytUrl = null;
  try {
    if (isElectron && window.electronAPI && window.electronAPI.probeClipboard) {
      const probe = await window.electronAPI.probeClipboard();
      if (probe && !probe.hasImage && probe.text) {
        const text = probe.text.trim();
        if (window.CVYouTubeSource.parse(text)) ytUrl = text;
      }
    }
  } catch (_) { /* probe is best-effort */ }
  state.clipboardYouTube = ytUrl;
  // The dedicated YouTube button does the same job, so only one stays visible.
  const ytBtn = $('btn-drop-youtube');
  if (ytBtn) ytBtn.hidden = !!ytUrl;
  const t = CVI18n.pack();
  const key = ytUrl ? 'drop_paste_youtube' : 'drop_paste';
  // Only the label span changes; the Ctrl+V hint span stays untouched.
  const label = btn.querySelector('.drop-btn-label');
  if (label) {
    label.dataset.i18n = key;
    label.textContent = t[key] || (ytUrl ? 'Paste YouTube link' : 'Paste image');
  }
}
let imageFileCheckRunning = false;
let imageFileCheckPromise = null;
let imageFileCheckAgain = false;
async function refreshActiveImageFile() {
  const image = state.images[state.current];
  if (!isElectron || !image || document.hidden || window.CVWorkspace.busy || window.CVWorkspace.isEditing() ||
    state.transitioning || window.CVWorkspace.suspended) return;
  if (imageFileCheckRunning) { imageFileCheckAgain = true; return; }
  imageFileCheckRunning = true;
  const run = (async () => {
    try {
      const result = await checkImageFileChanges(image);
      const tab = window.CVWorkspace.model.tabs.find(item => item.image === image);
      if (result) applyImageFileCheckResult(image, result, tab);
      else if (tab) window.CVWorkspace.history.syncDisk(tab, imageHistoryIdentity(image));
    } catch (error) {
      console.error('Unable to check the active image:', error);
    } finally {
      imageFileCheckRunning = false;
      if (imageFileCheckAgain) {
        imageFileCheckAgain = false;
        Promise.resolve().then(() => { void refreshActiveImageFile(); });
      }
    }
  })();
  imageFileCheckPromise = run;
  await run;
  if (imageFileCheckPromise === run) imageFileCheckPromise = null;
}
window.addEventListener('focus', () => { void syncPasteAffordance(); void refreshActiveImageFile(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { void syncPasteAffordance(); void refreshActiveImageFile(); } });
if (isElectron) window.electronAPI.onWindowRestore(() => { void refreshActiveImageFile(); });
setTimeout(() => { void syncPasteAffordance(); }, 0);
// Welcome-screen shortcut to open a YouTube link without a file open.
const btnDropYoutube = $('btn-drop-youtube');
if (btnDropYoutube) {
  btnDropYoutube.addEventListener('click', () => {
    if (window.CVYouTube && typeof window.CVYouTube.openDialog === 'function') window.CVYouTube.openDialog();
  });
}
// Welcome drop tile: reveal the supported formats on hover/focus as badge
// chips (same curated lists as About). Kept off the banner text so it stays
// clean; the tile still opens the file dialog on click.
(function initDropFormats() {
  const tile = $('btn-drop-icon');
  const pop = $('drop-formats');
  const rows = $('drop-formats-rows');
  if (!tile || !pop || !rows) return;
  const build = () => {
    const t = CVI18n.pack();
    const formats = window.CVFormats || {};
    const badge = (label) => `<span class="drop-format-badge">${label}</span>`;
    const row = (label, labels) =>
      `<div class="drop-formats-row"><span class="drop-formats-label">${label}</span>${(labels || []).map(badge).join('')}</div>`;
    rows.innerHTML = [
      row(t.about_formats_images, formats.IMAGE_FORMAT_LABELS),
      row(t.about_formats_videos, formats.VIDEO_FORMAT_LABELS),
      row(t.audio_label, formats.AUDIO_FORMAT_LABELS)
    ].join('');
  };
  build();
  const show = () => {
    const appEl = $('app');
    if (appEl && appEl.classList.contains('drag-over')) return;
    build();
    pop.hidden = false;
    pop.setAttribute('aria-hidden', 'false');
  };
  const hide = () => {
    pop.hidden = true;
    pop.setAttribute('aria-hidden', 'true');
  };
  tile.addEventListener('mouseenter', show);
  tile.addEventListener('mouseleave', hide);
  tile.addEventListener('focus', show);
  tile.addEventListener('blur', hide);
})();
fileInput.addEventListener('change', e => {
  // Read the list synchronously (loadFiles snapshots it), then clear the
  // input so picking the same file again still fires a change event.
  loadFiles(e.target.files);
  e.target.value = '';
});

$('btn-show-folder').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  const path = state.images[state.current].file.path;
  if (path && isElectron) {
    window.electronAPI.showItemInFolder(path);
  }
});

// Transient view-mode banner (window mode): hotkeys B/A change the view and
// the only feedback otherwise is the statusbar slider. Mirrors the ghost
// zoom-hud: appears, names the mode, fades away.
function showModeHud(label, aboveToolbar = false) {
  const hud = $('mode-hud');
  if (!hud || document.body.classList.contains('modal-open')) return;
  // One shared timer with the zoom feedback: a zoom tick cancels a pending
  // mode fade and vice versa, so the last action always wins the HUD.
  hud.textContent = label;
  hud.classList.toggle('above-toolbar', aboveToolbar);
  hud.classList.add('visible');
  hud.classList.remove('hud-hidden-fade');
  clearTimeout(state.zoomTimer);
  state.zoomTimer = setTimeout(() => hud.classList.remove('visible', 'above-toolbar'), 950);
}

$('btn-fit-hud').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  const im = state.images[state.current];
  if (im && im.w) {
    state.viewMode = 'fit'; state.selectedViewMode = 'fit'; state.panX=0; state.panY=0; fitToWindow(im.w, im.h);
    showModeHud(CVI18n.pack().fit_to_window);
  }
});

$('btn-orig-hud').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  setOriginalView(true);
  showModeHud(CVI18n.pack().shortcuts_1_1);
});

$('btn-fs-hud').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  toggleFullscreen();
});

$('btn-history-undo').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  void moveImageHistory('undo');
});
$('btn-history-redo').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  void moveImageHistory('redo');
});
$('btn-rot-l').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  void rotate(-90);
});
$('btn-rot-r').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  void rotate(90);
});
const btnCommit = $('btn-commit');
if (btnCommit) {
  btnCommit.addEventListener('click', () => {
    if (window.CVWorkspace.busy || !checkImageLoaded()) return;
    void saveCurrent();
  });
}
const btnDiscard = $('btn-discard');
if (btnDiscard) {
  btnDiscard.addEventListener('click', () => {
    if (window.CVWorkspace.busy || !checkImageLoaded()) return;
    discardPendingChanges();
  });
}

$('btn-copy').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  copyToClipboard();
});

$('btn-trash').addEventListener('click', () => {
  if (!checkImageLoaded()) return;
  trashCurrentImage();
});



$('btn-prev').addEventListener('click', (e) => {
  e.currentTarget.blur();
  prev();
});
$('btn-next').addEventListener('click', (e) => {
  e.currentTarget.blur();
  next();
});

// Hide nav tooltips once the user starts clicking them, so they don't float
// while rapidly navigating images. Cleared on mouseleave so they reappear on re-entry.
['btn-prev', 'btn-next'].forEach(id => {
  const b = $(id);
  if (!b) return;
  b.addEventListener('mousedown', () => b.classList.add('tooltip-interacted'));
  b.addEventListener('mouseleave', () => b.classList.remove('tooltip-interacted'));
});
// Same idea for the zoom slider in the statusbar: dismiss its tooltip while dragging or
// keyboard-stepping it, and let it return once the pointer leaves / it loses focus.
(function () {
  const z = $('zoom-slider');
  const host = $('footer-zoom');
  if (!z || !host) return;
  const engage = () => host.classList.add('tooltip-interacted');
  const release = () => host.classList.remove('tooltip-interacted');
  z.addEventListener('mousedown', engage);
  z.addEventListener('input', engage);
  z.addEventListener('focus', engage);
  z.addEventListener('blur', release);
  host.addEventListener('mouseleave', release);
  window.addEventListener('pointerup', release);
}());

/** True when each tab keeps its own sidebar open/closed state (default on). */
function sidebarStatePerTab() {
  const app = state.settings && state.settings.app;
  // Absent means on: settings saved before the option existed must get the
  // default, not the old global behavior.
  return !app || app.sidebarStatePerTab !== false;
}

function sidebarHandleTooltipText(open) {
  const t = CVI18n.pack();
  if (open) {
    return t.sidebar_hide_tip || t.sidebar_title;
  }
  return t.sidebar_show_tip;
}

function syncSidebarHandleTooltip() {
  const handle = $('sidebar-handle');
  if (!handle) return;
  const text = sidebarHandleTooltipText(state.sidebarOpen);
  setCyberTooltip(handle, text);
  // The handle is glyph-only, so the tooltip text is also its accessible name.
  handle.setAttribute('aria-label', text);
  handle.setAttribute('aria-expanded', String(!!state.sidebarOpen));
  handle.classList.add('tooltip-right');
}

/**
 * @param {boolean} open
 * @param {{ persist?: boolean, scan?: boolean }} [opts] When `persist` is false
 *   the change is session-only and does not overwrite the user's persisted
 *   startup preference. Automatic flows (e.g. opening a folder) use it so
 *   expanding the sidebar for the current session never counts as the user's
 *   own choice for next launches. `scan: false` skips the folder thumbnail
 *   scan, which is what a tab switch wants: the incoming tab still holds the
 *   previous tab's images, so scanning there would index the wrong folder.
 */
function setSidebarOpen(open, opts = {}) {
  const persist = opts.persist !== false;
  const scan = opts.scan !== false;
  // Home has no folder to browse: the panel and its handle stay hidden there.
  if (open && window.CVWorkspace?.model?.active?.welcome) open = false;
  document.body.classList.remove('sidebar-handle-hover');

  state.sidebarOpen = !!open;
  // No inline `display`: the panel is hidden through the body class so the
  // width/opacity transition can actually run. CSS still removes it from the
  // layout once collapsed, via zero width.
  document.body.classList.toggle('sidebar-open', state.sidebarOpen);
  // The strip width changes with the panel, so overflow must be re-measured
  // once the 220ms width transition has settled. Measuring mid-transition
  // marks every caption as overflowing.
  setTimeout(() => {
    scheduleMarqueeMeasure();
    // The observer already delivered while the panel was collapsed (the
    // scrolling root keeps its size), so it will not fire again just because
    // the panel opened. Re-observing asks for the visible thumbnails again.
    if (state.sidebarOpen && thumbObserver && sidebar) {
      sidebar.querySelectorAll('.thumb-item').forEach(el => {
        thumbObserver.unobserve(el);
        thumbObserver.observe(el);
      });
    }
  }, 260);

  const handle = $('sidebar-handle');
  if (handle) {
    handle.style.left = '';
    handle.style.pointerEvents = 'none';
    requestAnimationFrame(() => {
      handle.style.pointerEvents = '';
    });
  }
  const arrow = $('sidebar-handle-arrow');
  if (arrow) arrow.textContent = state.sidebarOpen ? '◂' : '▸';
  syncSidebarHandleTooltip();

  if (persist && state.settings && state.settings.app) {
    // With per-tab sidebar state the toggle belongs to the active tab, so the
    // startup preference is left alone and every tab keeps its own answer.
    // Without it, the toggle is the single global preference, as before.
    if (sidebarStatePerTab()) {
      const tab = window.CVWorkspace && window.CVWorkspace.model.active;
      if (tab) tab.sidebarOpen = state.sidebarOpen;
      window.CVWorkspace?.render?.();
      window.CVWorkspace?.changed?.();
    } else {
      state.settings.app.sidebarOpen = state.sidebarOpen;
      if (isElectron) {
        window.electronAPI.saveSettings(state.settings.app);
      }
    }
  }

  if (!scan) return;

  if (state.sidebarOpen) {
    const { done, total } = getFolderThumbStats();
    if (total > 0 && done >= total) {
      state.scanInProgress = false;
      updateThumbProgress(total, total);
    } else {
      startBackgroundScan();
    }
  } else {
    state.scanInProgress = false;
    const { done, total } = getFolderThumbStats();
    updateThumbProgress(done, total, true);
  }
}

function toolbarHandleTooltipText(open) {
  const t = CVI18n.pack();
  return open
    ? (t.toolbar_handle_hide)
    : (t.toolbar_handle_show);
}

function syncToolbarHandle() {
  const handle = $('toolbar-handle');
  const chev = $('toolbar-handle-chevron');
  if (!handle) return;
  const open = state.toolbarOpen !== false;
  handle.setAttribute('aria-expanded', open ? 'true' : 'false');
  // Handle is only an “open” affordance when collapsed (menu hides the bar)
  if (chev) chev.textContent = '▴';
  setCyberTooltip(handle, toolbarHandleTooltipText(open));
  // Tooltip opens upward (default) — never tooltip-bottom near the statusbar
  handle.classList.remove('tooltip-bottom');
}

/**
 * Show/hide the bottom action bar (#kbd-hint).
 * Collapsed state is persisted; a handle pill reopens it in place (like sidebar).
 */
function setToolbarOpen(open) {
  state.toolbarOpen = open !== false;
  document.body.classList.toggle('toolbar-collapsed', !state.toolbarOpen);
  syncToolbarHandle();

  if (state.settings && state.settings.app) {
    state.settings.app.toolbarOpen = state.toolbarOpen;
    if (isElectron) window.electronAPI.saveSettings(state.settings.app);
  }

  // Refit image when dock height changes in window mode
  requestAnimationFrame(() => {
    const im = state.images[state.current];
    if (im && im.w && im.h && state.viewMode === 'fit' && typeof fitToWindow === 'function') {
      fitToWindow(im.w, im.h);
    } else if (typeof applyTransform === 'function') {
      applyTransform(false);
    }
  });
}

const toolbarHandleEl = $('toolbar-handle');
if (toolbarHandleEl) {
  toolbarHandleEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setToolbarOpen(!state.toolbarOpen);
  });
}

const sidebarHandleEl = $('sidebar-handle');
if (sidebarHandleEl) {
  const setHandleHover = (on) => {
    document.body.classList.toggle('sidebar-handle-hover', !!on);
  };
  sidebarHandleEl.addEventListener('mouseenter', () => setHandleHover(true));
  sidebarHandleEl.addEventListener('mouseleave', () => setHandleHover(false));
  sidebarHandleEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    // Invalid-file view: the sidebar cannot scan or list anything while the
    // tab's file is missing/unreadable; CSS deadens the toggle meanwhile and
    // the panel comes back untouched once the error clears.
    if (document.body.classList.contains('image-error')) return;
    setSidebarOpen(!state.sidebarOpen);
  });
}

// ── FULLSCREEN (OS exclusive + immersive ghost UI) ──
/**
 * Apply immersive UI (hide chrome, floating HUD). Internal name remains ghost-mode
 * for CSS compatibility; user-facing label is Fullscreen.
 * @param {boolean} on
 * @param {{ skipOs?: boolean }} [opts]
 */
function applyImmersiveFullscreen(on, opts = {}) {
  const want = !!on;
  if (state.isGhost === want) {
    // Still reflow image if size may have changed (e.g. OS fullscreen settled)
    scheduleFullscreenRefit();
    return;
  }

  document.body.classList.add('no-hud-transition');
  state.isGhost = want;
  if (want) state.isCropping = false; // AISLAMIENTO TOTAL
  document.body.classList.toggle('ghost-mode', want);
  if (want) {
    window.CVVideo.closeMenu();
    setShortcutsPopoverOpen(false);
  }

  // Presentation is independent of fullscreen:
  // entering FS during slideshow → Esc/stop may leave FS;
  // leaving FS (X) during slideshow → hybrid window presentation continues.
  if (state.slideshowActive) {
    state.slideshowEnteredFs = !!want;
  }

  updateHUDStates();
  syncGhostCloseTooltip();
  // Don't flash chrome on FS toggle during presentation — idle until mouse moves
  if (state.slideshowActive) {
    hideFloatingChromeForSlideshow();
  } else if (typeof resetHudTimer === 'function') {
    resetHudTimer();
  }

  // Forzar reflow para aplicar los cambios de layout instantáneamente sin animación
  document.body.offsetHeight;

  scheduleFullscreenRefit();

  // OS exclusive fullscreen (Electron) or Fullscreen API (browser fallback)
  if (!opts.skipOs) {
    // The immersive chrome has already switched by now: if the OS refuses,
    // undo it so the window keeps matching what actually happened, and say so.
    const revertFullscreen = (err) => {
      console.error('setFullScreen failed:', err);
      applyImmersiveFullscreen(!want, { skipOs: true });
      showToast(CVI18n.t('toast_fullscreen_error'), 'error');
    };
    if (isElectron && window.electronAPI && typeof window.electronAPI.setFullScreen === 'function') {
      window.electronAPI.setFullScreen(want).catch(revertFullscreen);
    } else if (typeof document !== 'undefined') {
      try {
        if (want) {
          const el = document.documentElement;
          if (el && el.requestFullscreen && !document.fullscreenElement) {
            el.requestFullscreen().catch(revertFullscreen);
          }
        } else if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(revertFullscreen);
        }
      } catch (err) { revertFullscreen(err); }
    }
  }

  // Hybrid presentation: reflow fit when leaving/entering FS with slideshow still on
  if (state.slideshowActive) {
    requestAnimationFrame(() => {
      const im = state.images[state.current];
      if (im && im.w && im.h && state.viewMode === 'fit') fitToWindow(im.w, im.h);
    });
  }
}

/** Tooltip on the fullscreen X: clarify that presentation keeps running. */
function syncGhostCloseTooltip() {
  const btn = $('ghost-close');
  if (!btn) return;
  const t = CVI18n.pack();
  let tip = t.ghost_close_title;
  if (state.slideshowActive) {
    tip = t.ghost_close_slideshow_title || tip;
  }
  setCyberTooltip(btn, tip);
}

function scheduleFullscreenRefit() {
  setTimeout(() => {
    document.body.classList.remove('no-hud-transition');
    if (window.CVYouTube.active()) { window.CVYouTube.resize(); return; }
    const im = state.images[state.current];
    if (!im) return;
    if (state.viewMode === 'original') {
      state.zoom = getOriginalZoom();
      state.panX = 0;
      state.panY = 0;
      applyTransform(false);
    } else if (state.viewMode === 'fit') {
      fitToWindow(im.w, im.h);
    } else {
      applyTransform(false);
    }
  }, 100);
}

function toggleFullscreen() {
  applyImmersiveFullscreen(!state.isGhost);
}

// Browser / non-Electron: keep UI in sync with Fullscreen API
if (typeof document !== 'undefined' && !isElectron) {
  document.addEventListener('fullscreenchange', () => {
    applyImmersiveFullscreen(!!document.fullscreenElement, { skipOs: true });
  });
}

// ── DRAG & DROP ──
let dragCount = 0;

function tabFileDropIndex(clientX) {
  const shells = [...$('image-tab-list').querySelectorAll('.image-tab-shell')];
  const index = shells.findIndex(shell => {
    const rect = shell.getBoundingClientRect();
    return clientX < rect.left + rect.width / 2;
  });
  return index < 0 ? shells.length : index;
}

function updateFileDropZone(clientX, clientY) {
  const bar = $('image-tabs');
  const barRect = bar.getBoundingClientRect();
  const overTabs = !bar.hidden && clientY >= barRect.top && clientY < barRect.bottom;
  bar.classList.toggle('file-drop-active', overTabs);
  app.classList.toggle('drag-over-viewer', !overTabs);
  if (!overTabs) {
    const key = state.settings?.app?.centerDropAction === 'replace' && window.CVWorkspace?.model.active
      ? 'drop_center_replace' : 'drop_center_new_tab';
    const label = CVI18n.pack()[key];
    if ($('drag-overlay-label').textContent !== label) $('drag-overlay-label').textContent = label;
  }
  if (overTabs) {
    const list = $('image-tab-list');
    const listRect = list.getBoundingClientRect();
    if (clientX < listRect.left + 28) list.scrollLeft -= 14;
    else if (clientX > listRect.right - 28) list.scrollLeft += 14;
    const shells = [...$('image-tab-list').querySelectorAll('.image-tab-shell')];
    const index = tabFileDropIndex(clientX);
    const lineX = index < shells.length ? shells[index].getBoundingClientRect().left :
      shells.at(-1)?.getBoundingClientRect().right || listRect.left;
    $('tab-file-drop-marker').style.left = `${Math.round(Math.max(listRect.left, Math.min(lineX, listRect.right)) - barRect.left)}px`;
  }
  return overTabs;
}

function clearFileDropZone() {
  dragCount = 0;
  app.classList.remove('drag-over', 'drag-over-viewer');
  $('image-tabs').classList.remove('file-drop-active');
}

function droppedFileEntries(files) {
  return Array.from(files).map(file => {
    const filePath = file.path || (isElectron && window.electronAPI.pathForFile ? window.electronAPI.pathForFile(file) : '');
    return filePath ? { name: file.name, path: filePath, size: file.size, type: file.type } : file;
  });
}

function dropOnViewer(files) {
  return window.CVWorkspace.dropFiles(files, {
    replace: state.settings?.app?.centerDropAction === 'replace'
  });
}

document.addEventListener('dragenter', e => {
  if ($('modal-properties')?.classList.contains('active') && window.CVMp3TagEditor?.isActive()) {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    return;
  }
  if (e.dataTransfer.types.includes('Files')) {
    e.preventDefault();
    dragCount++;
    app.classList.add('drag-over');
    updateFileDropZone(e.clientX, e.clientY);
  }
});

document.addEventListener('dragleave', () => {
  if ($('modal-properties')?.classList.contains('active') && window.CVMp3TagEditor?.isActive()) return;
  dragCount--;
  if (dragCount <= 0) clearFileDropZone();
});

document.addEventListener('dragover', e => {
  if ($('modal-properties')?.classList.contains('active') && window.CVMp3TagEditor?.isActive()) {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
    }
    return;
  }
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  app.classList.add('drag-over');
  updateFileDropZone(e.clientX, e.clientY);
});

document.addEventListener('drop', e => {
  if ($('modal-properties')?.classList.contains('active') && window.CVMp3TagEditor?.isActive()) {
    e.preventDefault();
    clearFileDropZone();
    return;
  }
  e.preventDefault();
  const overTabs = updateFileDropZone(e.clientX, e.clientY);
  const index = overTabs ? tabFileDropIndex(e.clientX) : null;
  clearFileDropZone();
  if (!e.dataTransfer.files.length) return;
  const files = droppedFileEntries(e.dataTransfer.files);
  if (overTabs) window.CVWorkspace.dropFiles(files, { insertAt: index });
  else dropOnViewer(files);
});

// ── RESIZE ──
window.addEventListener('resize', () => {
  if (state.images.length && state.current >= 0) {
    const im = state.images[state.current];
    if (im && im.w && state.viewMode === 'fit') fitToWindow(im.w, im.h);
    else if (im && im.w && state.viewMode === 'original') {
      state.zoom = getOriginalZoom();
      state.panX = 0;
      state.panY = 0;
      applyTransform(false);
    }
  }
});

// A Windows monitor change can update devicePixelRatio without a normal
// layout change. Re-arm the resolution query after every change so the
// calibrated original view follows 150% <-> 125% monitor moves.
function watchDisplayScale() {
  if (typeof window.matchMedia !== 'function') return;
  const dpr = Number(window.devicePixelRatio) || 1;
  const previousBaseZoom = screenCaptureZoom(dpr);
  const query = window.matchMedia(`(resolution: ${dpr}dppx)`);
  const onChange = () => {
    if (typeof query.removeEventListener === 'function') query.removeEventListener('change', onChange);
    else if (typeof query.removeListener === 'function') query.removeListener(onChange);
    if (state.images.length && state.current >= 0) {
      const im = state.images[state.current];
      if (state.viewMode === 'original') {
        state.zoom = getOriginalZoom();
        state.panX = 0;
        state.panY = 0;
        applyTransform(false);
      } else if (state.viewMode === 'custom' && previousBaseZoom > 0) {
        // Keep custom zoom relative to the calibrated 1:1 size when the
        // window moves between monitors with different Windows scaling.
        state.zoom = (state.zoom / previousBaseZoom) * getOriginalZoom();
        applyTransform(false);
      } else if (state.viewMode === 'fit' && im && im.w) {
        fitToWindow(im.w, im.h);
      }
    }
    watchDisplayScale();
  };
  if (typeof query.addEventListener === 'function') query.addEventListener('change', onChange);
  else if (typeof query.addListener === 'function') query.addListener(onChange);
}
watchDisplayScale();

// ── MODAL HELPERS ──
function isTrayPinReminderDismissed() {
  if (state.settings && state.settings.app && state.settings.app.hasSeenTrayPinTip === true) {
    return true;
  }
  try {
    return window.localStorage.getItem(TRAY_PIN_REMINDER_KEY) === 'true';
  } catch (_) {
    return false;
  }
}

function rememberTrayPinReminder() {
  if (state.settings && state.settings.app) {
    state.settings.app.hasSeenTrayPinTip = true;
  }
  try {
    window.localStorage.setItem(TRAY_PIN_REMINDER_KEY, 'true');
  } catch (_) {
    // localStorage may be unavailable in restricted or private contexts.
  }
}

function openTrayPinReminder({ automatic = false } = {}) {
  if (!isElectron || !window.electronAPI || typeof window.electronAPI.showTrayPinTip !== 'function') {
    return;
  }
  Promise.resolve(window.electronAPI.showTrayPinTip({ automatic: !!automatic })).catch((error) => {
    console.error('Failed to open tray pin tip window:', error);
  });
}

if (isElectron && window.electronAPI && typeof window.electronAPI.onTrayPinTipDismissed === 'function') {
  window.electronAPI.onTrayPinTipDismissed(() => {
    rememberTrayPinReminder();
  });
}

function maybeShowPendingTrayPinReminder() {
  if (!pendingTrayPinReminder) return;
  if (isTrayPinReminderDismissed()) {
    pendingTrayPinReminder = false;
    return;
  }
  if (document.visibilityState === 'hidden') return;
  if ($('modal-config') && $('modal-config').classList.contains('active')) return;
  if (isOnboardingActive() || shouldAutoOpenOnboarding()) return;
  pendingTrayPinReminder = false;
  openTrayPinReminder({ automatic: true });
}

function scheduleInitialTrayPinReminder() {
  if (isTrayPinReminderDismissed()) return;
  pendingTrayPinReminder = true;
  setTimeout(maybeShowPendingTrayPinReminder, 0);
}

// Track when any dialog covers the screen: hotkeys can still fire (slideshow,
// view modes, toasts) and their banners would glow through the modal backdrop.
function refreshModalOpenFlag() {
  const anyOpen = document.querySelector('.modal-overlay.active, #about-overlay.active');
  const wasOpen = document.body.classList.contains('modal-open');
  document.body.classList.toggle('modal-open', !!anyOpen);
  // A running slideshow would advance images behind the dialog: pause it for
  // the dialog's lifetime and resume when the last one closes.
  if (anyOpen && !wasOpen) pauseSlideshowForModal();
  else if (!anyOpen && wasOpen) resumeSlideshowForModal();
}

// A manual pause is the user's choice and stays put: only a pause caused by
// the dialog itself is reverted when it closes.
let slideshowPausedByModal = false;

function pauseSlideshowForModal() {
  if (state.slideshowActive && state.slideshowPlaying && !slideshowPausedByModal) {
    pauseSlideshow();
    slideshowPausedByModal = true;
  }
}

function resumeSlideshowForModal() {
  if (!slideshowPausedByModal) return;
  slideshowPausedByModal = false;
  if (state.slideshowActive && !state.slideshowPlaying) resumeSlideshow();
}

// Every dialog keeps the flag in sync by itself: the observer watches each
// overlay's class, so no open/close path (now or in future overlays) can
// leave a stale flag hiding the HUD or keeping the keyboard guard active.
const modalFlagObserver = new MutationObserver(refreshModalOpenFlag);
function watchModalFlag(el) {
  if (el) modalFlagObserver.observe(el, { attributes: true, attributeFilter: ['class'] });
}
document.querySelectorAll('.modal-overlay, #about-overlay').forEach(watchModalFlag);
new MutationObserver((mutations) => {
  for (const m of mutations) {
    for (const node of m.addedNodes) {
      if (node.nodeType === 1) {
        if (node.matches && node.matches('.modal-overlay, #about-overlay')) watchModalFlag(node);
        if (node.querySelectorAll) node.querySelectorAll('.modal-overlay, #about-overlay').forEach(watchModalFlag);
      }
    }
  }
}).observe(document.body, { childList: true, subtree: false });
refreshModalOpenFlag();

// Open dialogs, oldest first, with the element that opened each one so focus
// can go back where it came from. Nested dialogs (a confirm over Settings) are
// expected, so the top of the stack owns the keyboard.
const modalStack = [];

function modalFocusables(el) {
  return Array.from(el.querySelectorAll(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), ' +
    'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter(node => node.getClientRects().length > 0 && !node.closest('[hidden]'));
}

function topModal() {
  for (let i = modalStack.length - 1; i >= 0; i--) {
    const el = $(modalStack[i].id);
    if (el && el.classList.contains('active')) return el;
  }
  return null;
}

// Keep Tab inside the topmost dialog. Without this, keyboard users tab into
// the viewer behind the overlay and lose their place.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const el = topModal();
  if (!el) return;
  const items = modalFocusables(el);
  if (!items.length) {
    event.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const inside = el.contains(document.activeElement);
  if (event.shiftKey) {
    if (!inside || document.activeElement === first) {
      event.preventDefault();
      last.focus();
    }
  } else if (!inside || document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}, true);

// A focus target only counts if it is attached, enabled and actually rendered:
// an opener inside a menu that closed meanwhile cannot take focus back.
function canTakeFocus(node) {
  if (!(node instanceof HTMLElement) || !node.isConnected || node.disabled) return false;
  return typeof node.checkVisibility === 'function' ? node.checkVisibility() : node.getClientRects().length > 0;
}

let configAppearancePeek = null;

// Cancel an in-flight idle warm-up pass of the settings panel, so an open
// that lands mid-warm never stays invisible or unfocusable.
function clearConfigWarm(modal) {
  modal.classList.remove('config-warming');
  if (modal.inert) modal.inert = false;
}

function openModal(id, { focus = null } = {}) {
  // Dialogs never interrupt playback: media keeps running while any panel is
  // open, and the load/unload paths pause only when files actually change.
  const el = $(id);
  if (!el) return;
  ttHide();
  if (id === 'modal-config' && configAppearancePeek) configAppearancePeek.stop();
  if (id === 'modal-config') clearConfigWarm(el);
  hideInterfaceMenus();
  el.classList.add('active');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  refreshModalOpenFlag();
  // The opener is still the active element here: focus moves in the timeout
  // below. Nested dialogs are expected, so keep a stack instead of one slot.
  if (!modalStack.some(entry => entry.id === id)) {
    modalStack.push({
      id,
      opener: document.activeElement instanceof HTMLElement ? document.activeElement : null
    });
  }
  const focusable = focus instanceof HTMLElement && el.contains(focus)
    ? focus
    : el.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (focusable) {
    setTimeout(() => focusable.focus(), 0);
  }
}
function closeModal(id) {
  const el = $(id);
  if (!el) return;
  if (id === 'modal-adjust' && el.classList.contains('active')) {
    restoreAdjustPreview();
    adjustState.originalFilter = '';
    adjustState.compareOriginal = false;
  }
  // A click on the overlay or a programmatic close leaves focus on the body:
  // treat that as "focus was in the dialog" so the opener gets it back.
  const active = document.activeElement;
  const focusWasInside = !active || active === document.body || active === document.documentElement || el.contains(active);
  el.classList.remove('active');
  el.removeAttribute('aria-modal');
  refreshModalOpenFlag();
  const entryIndex = modalStack.findIndex(entry => entry.id === id);
  if (entryIndex !== -1 && focusWasInside) {
    const [{ opener }] = modalStack.splice(entryIndex, 1);
    // Give the dialog back to the element that opened it. If that opener is
    // hidden (for example a menu item that closed), Settings falls back to its
    // title-bar gear so keyboard users never land on the document body.
    const fallback = id === 'modal-config' ? $('btn-config') : null;
    if (canTakeFocus(opener)) {
      setTimeout(() => {
        opener.focus({ preventScroll: true });
        // Programmatic focus restoration fires the opener's focus tooltip even
        // though the pointer never hovered it; hide it so it cannot stay pinned
        // after the dialog closes.
        ttHide();
      }, 0);
    } else if (canTakeFocus(fallback)) {
      setTimeout(() => {
        fallback.focus({ preventScroll: true });
        ttHide();
      }, 0);
    }
  } else if (entryIndex !== -1) {
    modalStack.splice(entryIndex, 1);
  }
  if (id === 'modal-config') {
    if (configAppearancePeek) configAppearancePeek.stop();
    clearConfigWarm(el);
    resetConfigSearchDom();
    window.CVConfigSelects.close();
    clearConfigAccentPreview();
  }
  if (id === 'modal-config') setTimeout(maybeShowPendingTrayPinReminder, 0);
  if (id === 'modal-properties') window.CVMp3TagEditor?.reset();
}
window.closeModal = closeModal;

function requestClosePropertiesModal() {
  if (window.CVMp3TagEditor?.isSaving?.()) return;
  if (window.CVMp3TagEditor?.isActive() && window.CVMp3TagEditor.isDirty()) {
    showCyberConfirm({
      title: CVI18n.t('tag_discard_title'),
      message: CVI18n.t('tag_discard_message'),
      detail: CVI18n.t('tag_discard_detail'),
      danger: true,
      icon: 'alert',
      onConfirm: () => closeModal('modal-properties')
    });
    return;
  }
  closeModal('modal-properties');
}

function hexToRgbTriplet(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return '0, 212, 255';
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return '0, 212, 255';
  return `${r}, ${g}, ${b}`;
}

function setConfigAccentPreview(hex) {
  const modal = $('modal-config');
  if (!modal || !hex) return;
  const theme = document.documentElement.getAttribute('data-theme');
  const base = theme === 'light' ? CV_THEME_BOOT.lightAccentBase(hex) : hex;
  modal.style.setProperty('--preview-accent', base);
  modal.style.setProperty('--preview-accent-rgb', theme === 'light' ? CV_THEME_BOOT.lightAccentBaseRgb(hex) : hexToRgbTriplet(hex));
  // Accent-as-text inside the modal follows the theme's ink; small fills and
  // borders follow the theme's mid tone; large fills use the theme's base.
  modal.style.setProperty('--preview-accent-ink', theme === 'light' ? CV_THEME_BOOT.lightAccentInk(hex) : hex);
  modal.style.setProperty('--preview-accent-mid', theme === 'light' ? CV_THEME_BOOT.lightAccentBright(hex) : hex);
}

const CV_THEMES = ['cyberviewer', 'gray', 'light'];
const CV_THEME_BASE = { cyberviewer: '#080a0e', gray: '#0d0d0d', light: '#eef1f6' };
// The accent tone tables live in theme-boot.js, which paints them before the
// first frame; the runtime reuses them instead of keeping a second copy.
const CV_THEME_BOOT = window.CVThemeBoot;

function normalizeAppearanceTheme(value) {
  return CV_THEMES.includes(value) ? value : 'cyberviewer';
}

function normalizeAccentColor(value) {
  return CV_THEME_BOOT && typeof CV_THEME_BOOT.normalizeAccent === 'function'
    ? CV_THEME_BOOT.normalizeAccent(value)
    : '#00d4ff';
}

function normalizeModalOverlayOpacity(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return 84;
  if (typeof value === 'string' && value.trim() === '') return 84;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(40, Math.min(95, Math.round(number))) : 84;
}

function applyModalOverlayOpacity(value) {
  const percentage = normalizeModalOverlayOpacity(value);
  const alpha = percentage / 100;
  const root = document.documentElement;
  root.style.setProperty('--cyber-modal-overlay-opacity', String(alpha));
  root.style.setProperty('--cyber-modal-settings-opacity', (alpha * 0.70 / 0.84).toFixed(4));
  root.style.setProperty('--cyber-modal-soft-opacity', (alpha * 0.55 / 0.84).toFixed(4));

  const control = $('cfg-modal-overlay-opacity');
  if (control) {
    control.value = String(percentage);
    control.setAttribute('aria-valuetext', percentage + '%');
  }
  const output = $('cfg-modal-overlay-opacity-val');
  if (output) output.textContent = percentage + '%';

  try {
    window.localStorage.setItem('cv_modal_overlay_opacity', String(percentage));
  } catch (_) { /* storage may be unavailable in restricted contexts */ }
  return percentage;
}

/**
 * Paint each theme card preview with the live accent tint: the dark and gray
 * previews use the accent as stored, the light preview uses its deepened base.
 */
function syncThemePreviewAccents(accentColor) {
  const accent = normalizeAccentColor(accentColor || '#00d4ff');
  const lightBase = CV_THEME_BOOT.lightAccentBase(accent);
  document.querySelectorAll('#cfg-theme-group .theme-card, #onboarding-theme-grid .theme-card').forEach((card) => {
    const preview = card.querySelector('.theme-preview');
    if (!preview) return;
    preview.style.setProperty('--preview-accent', card.dataset.themeOpt === 'light' ? lightBase : accent);
  });
}

/**
 * Apply a theme and accent to the document. Uses the same tone tables as
 * theme-boot.js so the runtime path and the pre-paint path agree, including the
 * localStorage mirror used to avoid a flash on the next load.
 */
function applyAppearanceTheme(theme, accentColor) {
  const t = normalizeAppearanceTheme(theme);
  const accent = normalizeAccentColor(accentColor);
  const root = document.documentElement;

  syncThemePreviewAccents(accent);
  root.setAttribute('data-theme', t);
  const lightBase = t === 'light' ? CV_THEME_BOOT.lightAccentBase(accent) : accent;
  root.style.setProperty('--cyber-accent', lightBase);
  root.style.setProperty('--cyber-accent-rgb',
    t === 'light' ? CV_THEME_BOOT.lightAccentBaseRgb(accent) : hexToRgbTriplet(accent));
  if (t === 'light') {
    root.style.setProperty('--cyber-accent-ink', CV_THEME_BOOT.lightAccentInk(accent));
    root.style.setProperty('--cyber-accent-bright', CV_THEME_BOOT.lightAccentBright(accent));
    root.style.setProperty('--cyber-on-accent', CV_THEME_BOOT.lightAccentOn(accent));
  } else {
    root.style.setProperty('--cyber-accent-ink', accent);
    // Drop the inline overrides so the per-theme CSS tokens apply again.
    root.style.removeProperty('--cyber-accent-bright');
    root.style.removeProperty('--cyber-on-accent');
  }
  if (CV_THEME_BOOT && typeof CV_THEME_BOOT.applyBrandTokens === 'function') {
    CV_THEME_BOOT.applyBrandTokens(root, accent, t);
  }
  root.style.setProperty('--cyber-black', CV_THEME_BASE[t]);
  root.style.setProperty('--cyber-color-scheme', t === 'light' ? 'light' : 'dark');

  // Keep the modal-scoped accent preview coherent with the new theme's ink.
  const previewModal = $('modal-config');
  if (previewModal) {
    const preview = previewModal.style.getPropertyValue('--preview-accent').trim();
    if (preview) {
      previewModal.style.setProperty('--preview-accent-rgb', t === 'light' ? CV_THEME_BOOT.lightAccentBaseRgb(preview) : hexToRgbTriplet(preview));
      previewModal.style.setProperty('--preview-accent-ink', t === 'light' ? CV_THEME_BOOT.lightAccentInk(preview) : preview);
      previewModal.style.setProperty('--preview-accent-mid', t === 'light' ? CV_THEME_BOOT.lightAccentBright(preview) : preview);
    }
  }

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', t === 'light' ? 'light' : 'dark');

  try {
    window.localStorage.setItem('cv_theme', t);
    window.localStorage.setItem('cv_accent', accent);
  } catch (_) { /* storage may be unavailable in restricted contexts */ }

  // The auto alpha background follows the active theme.
  if (typeof state !== 'undefined' && state.settings && state.settings.app
    && state.settings.app.alphaBackground === 'auto') {
    applyAlphaBackground('auto');
  }
}

function clearConfigAccentPreview() {
  const modal = $('modal-config');
  if (!modal) return;
  modal.style.removeProperty('--preview-accent');
  modal.style.removeProperty('--preview-accent-rgb');
  modal.style.removeProperty('--preview-accent-ink');
  modal.style.removeProperty('--preview-accent-mid');
}

// Wire modal dismiss controls (CSP blocks inline onclick)
document.querySelectorAll('[data-close-modal]').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    const targetId = btn.getAttribute('data-close-modal');
    if (targetId === 'modal-properties') requestClosePropertiesModal();
    else closeModal(targetId);
  });
});
['modal-resize', 'modal-adjust', 'modal-config', 'modal-properties', 'modal-cyber-confirm', 'modal-print-export', 'modal-first-close'].forEach(id => {
  const overlay = $(id);
  if (!overlay) return;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      if (id === 'modal-properties') requestClosePropertiesModal();
      else closeModal(id);
    }
  });
});

// ── FIRST-CLOSE DIALOG (minimize to tray vs quit, CyberNotes pattern) ──
// The main process intercepts the window close and asks via 'confirm-first-close'
// until the user makes (and optionally remembers) a choice.
function chooseFirstClose(action) {
  const remember = !!($('cfg-first-close-remember') && $('cfg-first-close-remember').checked);
  closeModal('modal-first-close');
  // Keep the in-memory settings in sync with what main will persist
  const prevCloseToTray = state.settings && state.settings.app && state.settings.app.closeToTray === true;
  if (state.settings && state.settings.app) {
    if (remember) {
      state.settings.app.closeChoiceMade = true;
      state.settings.app.closeToTray = action === 'tray';
    }
  }
  // First time tray is chosen: remind about pinning the icon once the window
  // is visible again (the reminder pops on the next visibilitychange).
  if (action === 'tray' && !prevCloseToTray && !isTrayPinReminderDismissed()) {
    pendingTrayPinReminder = true;
  }
  if (isElectron && window.electronAPI.respondFirstClose) {
    void window.electronAPI.respondFirstClose(action, remember);
  }
}

const firstCloseTrayBtn = $('btn-first-close-tray');
if (firstCloseTrayBtn) firstCloseTrayBtn.addEventListener('click', () => chooseFirstClose('tray'));
const firstCloseQuitBtn = $('btn-first-close-quit');
if (firstCloseQuitBtn) firstCloseQuitBtn.addEventListener('click', () => chooseFirstClose('quit'));

if (typeof window.electronAPI.onConfirmFirstClose === 'function') {
  window.electronAPI.onConfirmFirstClose(() => {
    const checkbox = $('cfg-first-close-remember');
    if (checkbox) checkbox.checked = false;
    openModal('modal-first-close');
  });
}

// ── FIRST-RUN ONBOARDING ──
let onboardingStep = 1;
let onboardingReplay = false;
let onboardingInitialLang = 'en';

function isOnboardingActive() {
  const modal = $('modal-onboarding');
  return !!(modal && modal.classList.contains('active'));
}

function shouldAutoOpenOnboarding() {
  return !!(
    isElectron
    && state.settings
    && state.settings.app
    && state.settings.app.onboardingDone === false
    && (!state.images || state.images.length === 0)
  );
}

function syncOnboardingLanguageUi() {
  const langGrid = $('onboarding-lang-grid');
  const activeCode = CVI18n.language();
  if (langGrid) {
    langGrid.querySelectorAll('.onboarding-lang-btn').forEach((btn) => {
      const active = btn.dataset.langCode === activeCode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  const primaryLabel = $('btn-onboarding-primary-label');
  if (primaryLabel) {
    primaryLabel.textContent = CVI18n.t(onboardingStep === 3 ? 'onboarding_finish' : 'onboarding_next');
  }
}

function renderOnboardingLanguageButtons() {
  const langGrid = $('onboarding-lang-grid');
  if (!langGrid || !CVI18n.languages || !Array.isArray(CVI18n.languages.LANGUAGES)) return;
  langGrid.textContent = '';
  const activeCode = CVI18n.language();
  for (const entry of CVI18n.languages.LANGUAGES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'onboarding-lang-btn';
    btn.dataset.langCode = entry.code;
    btn.textContent = entry.nativeName;
    const isActive = entry.code === activeCode;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (state.settings && state.settings.app) {
        state.settings.app.language = entry.code;
      }
      CVI18n.setLanguage(entry.code);
      updateLanguage(entry.code);
      syncOnboardingLanguageUi();
    });
    langGrid.appendChild(btn);
  }
}

function syncOnboardingThemeAndAccent() {
  const appSettings = (state.settings && state.settings.app) || {};
  const theme = normalizeAppearanceTheme(appSettings.appearanceTheme);
  const accent = normalizeAccentColor(appSettings.accentColor || '#00d4ff');

  document.querySelectorAll('#onboarding-theme-grid .theme-card').forEach((card) => {
    const active = card.dataset.themeOpt === theme;
    card.classList.toggle('active', active);
    card.setAttribute('aria-checked', active ? 'true' : 'false');
  });

  document.querySelectorAll('#onboarding-accent-grid .color-opt').forEach((opt) => {
    const active = (opt.dataset.color || '').toLowerCase() === accent;
    opt.classList.toggle('active', active);
    opt.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  syncThemePreviewAccents(accent);
}

function syncOnboardingControls() {
  const appSettings = (state.settings && state.settings.app) || {};
  syncOnboardingThemeAndAccent();
  syncOnboardingLanguageUi();

  const trayCheck = $('ob-close-tray');
  if (trayCheck) trayCheck.checked = appSettings.closeToTray === true;
  const ctxCheck = $('ob-context-menu');
  if (ctxCheck) ctxCheck.checked = appSettings.contextMenuEnabled === true;
  const sessionCheck = $('ob-restore-session');
  if (sessionCheck) sessionCheck.checked = appSettings.restoreSession === true;

  const hotkeyEl = $('ob-hotkey-kbd');
  if (hotkeyEl) {
    const raw = (appSettings.toggleHotkey || '').trim();
    hotkeyEl.textContent = !raw || raw === CVHotkey.DISABLED ? DEFAULT_HOTKEY : raw;
  }
}

function setOnboardingStep(step) {
  const nextStep = Math.max(1, Math.min(3, Number(step) || 1));
  onboardingStep = nextStep;

  document.querySelectorAll('#modal-onboarding [data-onboarding-step]').forEach((section) => {
    const isCurrent = Number(section.dataset.onboardingStep) === nextStep;
    section.hidden = !isCurrent;
  });

  document.querySelectorAll('#modal-onboarding [data-onboarding-dot]').forEach((dot) => {
    const num = Number(dot.dataset.onboardingDot);
    dot.classList.toggle('active', num === nextStep);
    dot.classList.toggle('done', num < nextStep);
  });

  const skipBtn = $('btn-onboarding-skip');
  if (skipBtn) skipBtn.hidden = nextStep === 3;

  const backBtn = $('btn-onboarding-back');
  if (backBtn) backBtn.hidden = nextStep === 1;

  syncOnboardingLanguageUi();
}

function openOnboarding({ replay = false } = {}) {
  onboardingReplay = !!replay;
  onboardingInitialLang = (state.settings && state.settings.app && state.settings.app.language) || 'en';
  renderOnboardingLanguageButtons();
  syncOnboardingControls();
  setOnboardingStep(1);
  openModal('modal-onboarding');
}

function finishOnboarding() {
  if (!state.settings || !state.settings.app) {
    closeModal('modal-onboarding');
    return;
  }

  const appSettings = state.settings.app;
  const prevTray = appSettings.closeToTray === true;
  const prevContext = appSettings.contextMenuEnabled === true;

  const trayCheck = $('ob-close-tray');
  const ctxCheck = $('ob-context-menu');
  const sessionCheck = $('ob-restore-session');

  const nextTray = trayCheck ? trayCheck.checked : prevTray;
  const nextContext = ctxCheck ? ctxCheck.checked : prevContext;
  const nextRestore = sessionCheck ? sessionCheck.checked : (appSettings.restoreSession === true);

  appSettings.onboardingDone = true;
  appSettings.closeToTray = nextTray;
  if (nextTray) appSettings.closeChoiceMade = true;
  appSettings.contextMenuEnabled = nextContext;
  appSettings.restoreSession = nextRestore;

  const nextLang = appSettings.language || 'en';
  if (isElectron && window.electronAPI && window.electronAPI.registerContextMenu) {
    const langChanged = prevContext && nextContext && nextLang !== onboardingInitialLang;
    if (prevContext !== nextContext || langChanged) {
      window.electronAPI.registerContextMenu(nextContext, nextLang).catch((err) => {
        console.error('Error updating context menu from onboarding:', err);
      });
    }
  }

  applySettings();
  if (isElectron && window.electronAPI && window.electronAPI.saveSettings) {
    window.electronAPI.saveSettings(appSettings);
  }
  closeModal('modal-onboarding');

  if ((!onboardingReplay || (nextTray && !prevTray)) && !isTrayPinReminderDismissed()) {
    pendingTrayPinReminder = true;
    setTimeout(maybeShowPendingTrayPinReminder, 350);
  } else {
    maybeShowPendingTrayPinReminder();
  }
}

document.querySelectorAll('#onboarding-theme-grid .theme-card').forEach((card) => {
  card.addEventListener('click', () => {
    const theme = normalizeAppearanceTheme(card.dataset.themeOpt);
    if (state.settings && state.settings.app) {
      state.settings.app.appearanceTheme = theme;
      applyAppearanceTheme(theme, state.settings.app.accentColor);
    } else {
      applyAppearanceTheme(theme, '#00d4ff');
    }
    syncOnboardingThemeAndAccent();
  });
});

document.querySelectorAll('#onboarding-accent-grid .color-opt').forEach((opt) => {
  opt.addEventListener('click', () => {
    const color = opt.dataset.color || '#00d4ff';
    if (state.settings && state.settings.app) {
      state.settings.app.accentColor = color;
      applyAppearanceTheme(state.settings.app.appearanceTheme, color);
    } else {
      applyAppearanceTheme('cyberviewer', color);
    }
    syncOnboardingThemeAndAccent();
  });
});

const obDefaultAppsBtn = $('btn-onboarding-default-apps');
if (obDefaultAppsBtn) {
  obDefaultAppsBtn.addEventListener('click', () => {
    if (isElectron && window.electronAPI && window.electronAPI.openDefaultAppsSettings) {
      window.electronAPI.openDefaultAppsSettings();
    }
  });
}

const obCloseBtn = $('btn-onboarding-close');
if (obCloseBtn) obCloseBtn.addEventListener('click', finishOnboarding);
const obSkipBtn = $('btn-onboarding-skip');
if (obSkipBtn) obSkipBtn.addEventListener('click', finishOnboarding);
const obBackBtn = $('btn-onboarding-back');
if (obBackBtn) {
  obBackBtn.addEventListener('click', () => {
    setOnboardingStep(onboardingStep - 1);
  });
}
const obPrimaryBtn = $('btn-onboarding-primary');
if (obPrimaryBtn) {
  obPrimaryBtn.addEventListener('click', () => {
    if (onboardingStep < 3) {
      setOnboardingStep(onboardingStep + 1);
    } else {
      finishOnboarding();
    }
  });
}

const obOverlay = $('modal-onboarding');
if (obOverlay) {
  obOverlay.addEventListener('click', (e) => {
    if (e.target === obOverlay) finishOnboarding();
  });
}

const openOnboardingFromSettingsBtn = $('btn-open-onboarding');
if (openOnboardingFromSettingsBtn) {
  openOnboardingFromSettingsBtn.addEventListener('click', () => {
    closeModal('modal-config');
    openOnboarding({ replay: true });
  });
}

// ── PRINT / EXPORT PDF (Chromium engine, no native deps) ──
function bakePrintCanvas() {
  // Reuse the same rotation-only bake path as saveCurrent/saveAsPath so
  // print/PDF is WYSIWYG with what gets saved:
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const iw = mainImg.naturalWidth;
  const ih = mainImg.naturalHeight;
  const rotation = state.currentRotation;
  if (rotation === 90 || rotation === 270) {
    canvas.width = ih; canvas.height = iw;
  } else {
    canvas.width = iw; canvas.height = ih;
  }
  const rad = rotation * Math.PI / 180;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(rad);
  ctx.drawImage(mainImg, -iw / 2, -ih / 2);
  return { dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
}

const PE_PAGE_IN_RATIO = {
  Fit: 0, Letter: 8.5 / 11, A4: 8.27 / 11.69, Legal: 8.5 / 14, A3: 11.69 / 16.54
};

const PE_PAGE_CM = {
  Letter: { width: 21.59, height: 27.94 },
  A4: { width: 21.0, height: 29.7 },
  Legal: { width: 21.59, height: 35.56 },
  A3: { width: 29.7, height: 42.0 }
};

const peState = { pageSize: "Letter", orientation: "Portrait", baked: null, similar: null };

function updatePrintPreview() {
  const paper = $("pe-paper");
  const marginBox = $("pe-margin-box");
  const img = $("pe-preview-img");
  const hint = $("pe-fit-hint");
  const marginsSection = $("pe-margins-section");
  const orientationSection = $("pe-orientation-section");
  const orientationButtons = orientationSection ? Array.from(orientationSection.querySelectorAll(".pe-chip")) : [];
  const pageCount = $("pe-page-count");
  if (!paper || !img) return;

  const b = peState.baked;
  if (b) {
    paper.setAttribute("data-empty", "false");
    img.src = b.dataUrl;
  } else {
    paper.setAttribute("data-empty", "true");
    img.removeAttribute("src");
  }

  // Paper aspect ratio matches the page orientation.
  let ratio = PE_PAGE_IN_RATIO[peState.pageSize] || PE_PAGE_IN_RATIO.Letter;
  if (peState.pageSize !== "Fit") {
    ratio = peState.orientation === "Landscape" ? 1 / ratio : ratio;
  } else if (b) {
    ratio = b.width / b.height;
  }
  paper.style.aspectRatio = ratio ? ratio.toFixed(4) : "0.7727";

  // Fit hides margins (page == image). Margins previewed dynamically.
  const isFit = peState.pageSize === "Fit";
  if (marginsSection) marginsSection.classList.toggle("is-disabled", isFit);
  if (orientationSection) orientationSection.classList.toggle("is-disabled", isFit);
  orientationButtons.forEach((btn) => {
    btn.disabled = isFit;
    btn.setAttribute("aria-disabled", isFit ? "true" : "false");
  });
  if (hint) hint.hidden = !isFit;

  if (marginBox) {
    if (isFit) {
      marginBox.style.top = "0";
      marginBox.style.bottom = "0";
      marginBox.style.left = "0";
      marginBox.style.right = "0";
    } else {
      const mTop = parseFloat($("pe-mtop").value) || 0;
      const mBottom = parseFloat($("pe-mbottom").value) || 0;
      const mLeft = parseFloat($("pe-mleft").value) || 0;
      const mRight = parseFloat($("pe-mright").value) || 0;

      const size = PE_PAGE_CM[peState.pageSize] || PE_PAGE_CM.Letter;
      let pageW = size.width;
      let pageH = size.height;
      if (peState.orientation === "Landscape") {
        pageW = size.height;
        pageH = size.width;
      }

      const pctTop = Math.min(45, (mTop / pageH) * 100);
      const pctBottom = Math.min(45, (mBottom / pageH) * 100);
      const pctLeft = Math.min(45, (mLeft / pageW) * 100);
      const pctRight = Math.min(45, (mRight / pageW) * 100);

      marginBox.style.top = `${pctTop.toFixed(2)}%`;
      marginBox.style.bottom = `${pctBottom.toFixed(2)}%`;
      marginBox.style.left = `${pctLeft.toFixed(2)}%`;
      marginBox.style.right = `${pctRight.toFixed(2)}%`;
    }
  }

  // Single page in v1 (Fit/contain never splits).
  if (pageCount) pageCount.textContent = "1";
}

function readPeOptions() {
  return {
    pageSize: peState.pageSize,
    orientation: peState.orientation,
    marginTop: parseFloat($("pe-mtop").value) || 0,
    marginBottom: parseFloat($("pe-mbottom").value) || 0,
    marginLeft: parseFloat($("pe-mleft").value) || 0,
    marginRight: parseFloat($("pe-mright").value) || 0
  };
}

async function doExportPdf() {
  if (!peState.baked) return;
  const t = CVI18n.pack();
  showToast(CVI18n.t('toast_exporting_pdf'), 'info');
  try {
    const im = state.images[state.current];
    const sourcePath = imageDiskPath(im);
    let name = sourcePath ? sourcePath.split(/[\\/]/).pop() : ((im && im.file && im.file.name) || "image");
    name = name.replace(/\.[^.]+$/, "") || "image";
    const result = await window.electronAPI.exportImageToPdf({
      dataUrl: peState.baked.dataUrl,
      width: peState.baked.width,
      height: peState.baked.height,
      title: name,
      options: readPeOptions()
    });
    if (result && result.success) {
      showToast(t.toast_pdf_saved, "success");
      closeModal("modal-print-export");
    } else if (result && result.canceled) {
      // user dismissed the save dialog — keep the modal open
    } else {
      showToast(t.toast_pdf_error, "error");
    }
  } catch (e) {
    console.error("exportPdf error:", e);
    showToast(CVI18n.pack().toast_pdf_error, "error");
  }
}

async function doPrint() {
  if (!peState.baked) return;
  const t = CVI18n.pack();
  try {
    const im = state.images[state.current];
    const sourcePath = imageDiskPath(im);
    let name = sourcePath ? sourcePath.split(/[\\/]/).pop() : ((im && im.file && im.file.name) || "image");
    name = name.replace(/\.[^.]+$/, "") || "image";
    const result = await window.electronAPI.printImage({
      dataUrl: peState.baked.dataUrl,
      width: peState.baked.width,
      height: peState.baked.height,
      title: name,
      options: readPeOptions()
    });
    if (result && result.success) {
      closeModal("modal-print-export");
    } else if (result && result.error) {
      showToast(t.toast_print_error, "error");
    }
  } catch (e) {
    console.error("print error:", e);
    showToast(CVI18n.pack().toast_print_error, "error");
  }
}

function openPrintExportModal() {
  if (window.CVVideo.active()) return;
  if (!isElectron) return;
  if (!checkImageLoaded()) return;
  // Close any other modal so the print/export one is the sole focus (mirrors
  // closeOpenModals discipline used by resize/adjust).
  ["modal-config", "modal-resize", "modal-adjust", "modal-properties", "modal-cyber-confirm"].forEach((id) => {
    if (typeof closeModal === "function") closeModal(id);
  });
  const peAboutOverlay = $("about-overlay");
  if (peAboutOverlay) peAboutOverlay.classList.remove("active");
  refreshModalOpenFlag();
  if (state.isCropping) return;

  let baked;
  try { baked = bakePrintCanvas(); }
  catch (e) {
    showToast(CVI18n.pack().toast_image_not_ready, "error");
    return;
  }
  peState.baked = baked;
  updatePrintPreview();
  openModal("modal-print-export");
}

(function initPrintExportModal() {
  function setChips(rootId, valueKey, afterSel) {
    const root = $(rootId);
    if (!root) return;
    root.querySelectorAll(".pe-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        root.querySelectorAll(".pe-chip").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        peState[valueKey] = btn.dataset[valueKey];
        if (afterSel) afterSel();
      });
    });
  }
  setChips("pe-page-sizes", "pageSize", updatePrintPreview);
  setChips("pe-orientations", "orientation", updatePrintPreview);

  ["pe-mtop", "pe-mbottom", "pe-mleft", "pe-mright"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("input", updatePrintPreview);
  });

  const bPdf = $("btn-print-pdf");
  if (bPdf) bPdf.addEventListener("click", doExportPdf);
  const bPrint = $("btn-print-now");
  if (bPrint) bPrint.addEventListener("click", doPrint);

  // Toolbar shortcut: open the modal via the docked Print button.
  const tbPrint = $("btn-print");
  if (tbPrint) tbPrint.addEventListener("click", () => { if (checkImageLoaded()) openPrintExportModal(); });
})();

// ── CONFIG LOGIC ──
const CONFIG_CONTROL_ICON_BY_ID = {
  'cfg-lang': 'globe',
  'cfg-monitor': 'fullscreen',
  'cfg-alpha-bg': 'grid',
  'cfg-modal-overlay-opacity': 'sliders',
  'cfg-image-outline': 'eye',
  'cfg-subtitle-size': 'tag',
  'cfg-subtitle-color': 'eye',
  'cfg-subtitle-opacity': 'sliders',
  'cfg-sidebar': 'panel-left',
  'cfg-sidebar-per-tab': 'panel-left',
  'cfg-statusbar': 'panel-bottom',
  'cfg-animated-gifs': 'image',
  'cfg-auto-save-rotation': 'rotate-cw',
  'cfg-compact-cards': 'panel-bottom',
  'cfg-show-filename': 'tag',
  'cfg-banner-autohide': 'eye-off',
  'cfg-nav-autohide': 'eye-off',
  'cfg-hud-delay': 'clock',
  'cfg-show-hints': 'keyboard',
  'cfg-disable-tooltips': 'info',
  'cfg-dbl-click': 'settings',
  'cfg-nav-zoom-mode': 'fit',
  'cfg-ss-interval': 'clock',
  'cfg-ss-loop': 'loop',
  'cfg-ss-fs': 'fullscreen',
  'cfg-tray': 'panel-bottom',
  'cfg-close-image-tray': 'eye-off',
  'cfg-tray-recent-images': 'image',
  'cfg-clear-recent-images': 'image',
  'cfg-suite-recs': 'gem',
  'cfg-autostart': 'play',
  'cfg-update-notifications': 'rotate-cw',
  'cfg-contextmenu': 'settings',
  'cfg-restore-session': 'restore',
  'cfg-keep-media-paused': 'pause',
  'cfg-tab-media-icons': 'image',
  'cfg-tabs-open-next': 'image',
  'cfg-tabs-cancel-edits': 'image',
  'cfg-drop-center-action': 'copy',
  'cfg-hotkey': 'keyboard',
  'cfg-export-settings': 'save',
  'cfg-autobackup-enabled': 'save',
  'cfg-autobackup-frequency': 'clock',
  'cfg-autobackup-max': 'copy',
  'cfg-autobackup-path': 'folder',
  'cfg-autobackup-run': 'info',
  'cfg-autobackup-list': 'clock',
  'cfg-open-data-folder': 'folder-open',
  'cfg-clear-thumbnail-cache': 'trash',
  'cfg-thumbnail-cache-size': 'trash',
  'cfg-clear-waveform-cache': 'trash',
  'cfg-waveform-cache-size': 'trash',
  'cfg-clear-recent-history': 'clock',
  'cfg-reset-factory': 'rotate-ccw'
};

/** Add a small, consistent visual cue to every setting without changing its control or label. */
function initializeConfigControlIcons() {
  document.querySelectorAll('#modal-config .config-row').forEach(row => {
    if (row.dataset.configIconReady === 'true') return;

    const info = row.querySelector(':scope > .config-info');
    if (!info) return;

    const control = row.querySelector('[id], .color-grid');
    const iconName = (control && control.id && CONFIG_CONTROL_ICON_BY_ID[control.id]) ||
      (control && control.classList.contains('color-grid') && 'sliders') || 'settings';
    const icon = iconSvg(iconName);
    if (!icon) return;

    const copy = document.createElement('div');
    copy.className = 'config-row-copy';
    const iconWrap = document.createElement('span');
    iconWrap.className = 'config-control-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    iconWrap.appendChild(icon);

    row.insertBefore(copy, info);
    copy.append(iconWrap, info);
    row.dataset.configIconReady = 'true';
  });
}

initializeConfigControlIcons();

let configNameSeq = 0;
// Switches and ranges in Config rows sit next to their text instead of inside
// a label, so they carry no accessible name of their own. Derive one from the
// row's name element, which is already localized, and keep it linked so a
// language change updates the name too.
function wireConfigControlLabels() {
  document.querySelectorAll('#modal-config .config-row').forEach(row => {
    const name = row.querySelector('.config-name');
    if (!name) return;
    if (!name.id) name.id = `cfg-name-${++configNameSeq}`;
    row.querySelectorAll('input[type="checkbox"], input[type="radio"], input[type="range"]').forEach(input => {
      if (input.hasAttribute('aria-label') || input.hasAttribute('aria-labelledby') || input.hasAttribute('data-i18n-aria')) return;
      input.setAttribute('aria-labelledby', name.id);
    });
  });
}
wireConfigControlLabels();

// A tablist or radiogroup is one tab stop: the arrows move between its options
// and activate them, as the ARIA authoring practices describe.
function bindRovingKeys(container, selector) {
  if (!container) return;
  container.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const items = Array.from(container.querySelectorAll(selector))
      .filter(el => !el.disabled && !el.hidden && el.getClientRects().length);
    const index = items.indexOf(document.activeElement);
    if (index === -1) return;
    event.preventDefault();
    const delta = (event.key === 'ArrowRight' || event.key === 'ArrowDown') ? 1 : -1;
    const next = (index + delta + items.length) % items.length;
    items[next].focus();
    items[next].click();
  });
}
bindRovingKeys($('modal-config')?.querySelector('.config-nav-items'), '.config-nav-btn');
bindRovingKeys($('props-mp3-tabs'), '.props-mp3-tab');
bindRovingKeys($('cfg-theme-group'), '.theme-card');
bindRovingKeys($('onboarding-theme-grid'), '.theme-card');
bindRovingKeys($('cfg-accent-grid'), '.color-opt');
bindRovingKeys($('onboarding-accent-grid'), '.color-opt');

// ── SETTINGS SEARCH ──
// Filters the real controls across every tab in place. Searchable copy comes
// from localized markup and option labels; control values, paths and dynamic
// lists (backups, associations, cache sizes) are never indexed.
const CONFIG_SEARCH_DYNAMIC_EXCLUDE = [
  '#cfg-file-assoc',
  '#cfg-autobackup-path',
  '#cfg-autobackup-status',
  '#cfg-autobackup-list',
  '#cfg-autobackup-empty',
  '#cfg-thumbnail-cache-size',
  '#cfg-waveform-cache-size',
  '#cfg-hud-delay-val',
  '#cfg-modal-overlay-opacity-val',
  '.config-cache-usage'
].join(', ');

const configSearchState = {
  active: false,
  previousTab: 'general',
  previousScroll: 0,
  lastQuery: ''
};
const configScrollByTab = Object.create(null);
let configLastTab = 'general';

function configSearchInput() {
  return $('cfg-search');
}

function configSearchHasQuery() {
  const input = configSearchInput();
  return !!(window.CVSettingsSearch && input && window.CVSettingsSearch.tokenize(input.value).length);
}

function isConfigHotkeyCapturing() {
  const input = $('cfg-hotkey');
  return !!(input && input.classList.contains('capturing'));
}

function focusConfigSearch({ select = true } = {}) {
  const input = configSearchInput();
  if (!input) return;
  input.focus({ preventScroll: true });
  if (select) input.select();
}

function clearConfigSearch() {
  const input = configSearchInput();
  if (!input) return;
  input.value = '';
  renderConfigSearch();
  focusConfigSearch();
}

function currentConfigTab() {
  const active = document.querySelector('#modal-config [data-config-tab].active');
  return active ? active.dataset.configTab : 'general';
}

function configSearchNodeText(node) {
  if (!node) return '';
  const key = node.dataset ? node.dataset.i18n : '';
  if (key) return CVI18n.t(key);
  return (node.textContent || '').replace(/\s+/g, ' ').trim();
}

function configSearchExcluded(el) {
  return !!(el && el.closest && el.closest(CONFIG_SEARCH_DYNAMIC_EXCLUDE));
}

function configSearchAvailable(target, panel) {
  for (let el = target; el && el !== panel; el = el.parentElement) {
    if (el.hidden) return false;
  }
  return true;
}

function collectConfigSearchCopy(target) {
  const parts = [];
  const add = (value) => {
    const text = String(value == null ? '' : value).trim();
    if (text) parts.push(text);
  };
  const nodes = [
    target,
    ...target.querySelectorAll('[data-i18n], [data-i18n-aria], [data-i18n-tt], [data-i18n-tooltip], [data-i18n-title], [data-i18n-placeholder]')
  ];
  for (const el of nodes) {
    if (configSearchExcluded(el)) continue;
    if (el.dataset.i18n) add(CVI18n.t(el.dataset.i18n));
    if (el.dataset.i18nAria) add(CVI18n.t(el.dataset.i18nAria));
    if (el.dataset.i18nTt) add(CVI18n.t(el.dataset.i18nTt));
    if (el.dataset.i18nTooltip) add(CVI18n.t(el.dataset.i18nTooltip));
    if (el.dataset.i18nTitle) add(CVI18n.t(el.dataset.i18nTitle));
    if (el.dataset.i18nPlaceholder) add(CVI18n.t(el.dataset.i18nPlaceholder));
  }
  for (const option of target.querySelectorAll('select option')) {
    if (!configSearchExcluded(option)) add(option.textContent);
  }
  return parts.join(' ');
}

function collectConfigSearchOptions(target) {
  const options = [];
  for (const option of target.querySelectorAll('select option')) {
    if (!configSearchExcluded(option)) options.push(option.textContent.trim());
  }
  for (const swatch of target.querySelectorAll('.color-opt[data-i18n-aria]')) {
    if (!configSearchExcluded(swatch)) options.push(CVI18n.t(swatch.dataset.i18nAria));
  }
  for (const name of target.querySelectorAll('.theme-card-name[data-i18n]')) {
    if (!configSearchExcluded(name)) options.push(CVI18n.t(name.dataset.i18n));
  }
  return options.filter(Boolean);
}

function buildConfigSearchEntry(target, panel, tabLabel, sectionLabel) {
  const nameNode = target.querySelector('.config-label, .config-name');
  const descriptions = Array.from(target.querySelectorAll('.config-desc[data-i18n]'))
    .filter(el => !configSearchExcluded(el))
    .map(el => CVI18n.t(el.dataset.i18n));
  return {
    target,
    tab: panel.dataset.configPanel,
    tabLabel,
    section: sectionLabel,
    label: configSearchNodeText(nameNode),
    description: descriptions.join(' '),
    options: collectConfigSearchOptions(target),
    extra: collectConfigSearchCopy(target)
  };
}

function collectConfigSearchEntries(modal) {
  const entries = [];
  for (const panel of modal.querySelectorAll('.config-tab-panel')) {
    const tabId = panel.dataset.configPanel;
    const navBtn = modal.querySelector(`.config-nav-btn[data-config-tab="${tabId}"]`);
    const navLabel = navBtn ? navBtn.querySelector('[data-i18n]') : null;
    const tabLabel = navLabel && navLabel.dataset.i18n
      ? CVI18n.t(navLabel.dataset.i18n)
      : (navLabel ? navLabel.textContent.trim() : (navBtn ? navBtn.textContent.trim() : ''));
    for (const section of panel.querySelectorAll('.config-section')) {
      if (section.classList.contains('config-tab-intro')) continue;
      if (!configSearchAvailable(section, panel)) continue;
      const labelNode = section.querySelector('.config-label');
      const sectionLabel = configSearchNodeText(labelNode);
      const rows = Array.from(section.querySelectorAll('.config-row'));
      if (rows.length) {
        for (const row of rows) {
          if (!configSearchAvailable(row, panel)) continue;
          entries.push(buildConfigSearchEntry(row, panel, tabLabel, sectionLabel));
        }
      } else {
        entries.push(buildConfigSearchEntry(section, panel, tabLabel, sectionLabel));
      }
    }
  }
  return entries;
}

function configSearchPanelLabel(modal, panel) {
  const tabId = panel.dataset.configPanel;
  const navBtn = modal.querySelector(`.config-nav-btn[data-config-tab="${tabId}"]`);
  const navLabel = navBtn ? navBtn.querySelector('[data-i18n]') : null;
  if (navLabel && navLabel.dataset.i18n) return CVI18n.t(navLabel.dataset.i18n);
  return navLabel ? navLabel.textContent.trim() : (navBtn ? navBtn.textContent.trim() : tabId);
}

function ensureConfigSearchHeading(panel) {
  let heading = Array.from(panel.children).find(el => el.classList.contains('config-search-tab-heading'));
  if (!heading) {
    heading = document.createElement('div');
    heading.className = 'config-search-tab-heading';
    heading.setAttribute('role', 'heading');
    heading.setAttribute('aria-level', '2');
    panel.prepend(heading);
  }
  return heading;
}

function clearConfigSearchDom({ clearInput = true } = {}) {
  const modal = $('modal-config');
  if (!modal) return;
  modal.classList.remove('config-searching');
  modal.querySelectorAll('.config-search-hidden').forEach(el => el.classList.remove('config-search-hidden'));
  modal.querySelectorAll('.config-search-tab-heading').forEach(heading => heading.remove());
  const status = $('cfg-search-status');
  if (status) { status.hidden = true; status.textContent = ''; }
  const empty = $('cfg-search-empty');
  if (empty) empty.hidden = true;
  const input = configSearchInput();
  if (input && clearInput) input.value = '';
  const clearBtn = $('cfg-search-clear');
  if (clearBtn) clearBtn.hidden = !input || input.value.length === 0;
  configSearchState.active = false;
  configSearchState.lastQuery = '';
}

function endConfigSearch({ restoreTab = true, restoreScroll = true, keepInput = false } = {}) {
  const modal = $('modal-config');
  if (!modal) return;
  const wasActive = configSearchState.active;
  const restoreTo = configSearchState.previousTab;
  const restoreScrollTop = configSearchState.previousScroll;
  const rawValue = configSearchInput() ? configSearchInput().value : '';
  clearConfigSearchDom({ clearInput: !keepInput });
  if (keepInput) {
    const input = configSearchInput();
    if (input) input.value = rawValue;
    const clearBtn = $('cfg-search-clear');
    if (clearBtn) clearBtn.hidden = !input || input.value.length === 0;
  }
  if (!wasActive) return;
  setActiveConfigTab(restoreTab ? restoreTo : currentConfigTab());
  const content = modal.querySelector('.config-content');
  if (content) content.scrollTop = restoreScroll ? restoreScrollTop : 0;
}

function resetConfigSearchDom() {
  const modal = $('modal-config');
  if (!modal) return;
  if (configSearchState.active) {
    endConfigSearch({ restoreTab: true, restoreScroll: true });
    return;
  }
  clearConfigSearchDom();
}

function renderConfigSearch() {
  const modal = $('modal-config');
  const input = configSearchInput();
  if (!modal || !input || !window.CVSettingsSearch) return;
  if (!modal.classList.contains('active')) return;
  const clearBtn = $('cfg-search-clear');
  if (clearBtn) clearBtn.hidden = input.value.length === 0;
  if (!configSearchHasQuery()) {
    if (configSearchState.active) {
      endConfigSearch({ keepInput: true });
      return;
    }
    const status = $('cfg-search-status');
    if (status) { status.hidden = true; status.textContent = ''; }
    const empty = $('cfg-search-empty');
    if (empty) empty.hidden = true;
    modal.querySelectorAll('.config-search-tab-heading').forEach(heading => heading.remove());
    return;
  }

  const wasActive = configSearchState.active;
  const content = modal.querySelector('.config-content');
  if (!wasActive) {
    configSearchState.active = true;
    configSearchState.previousTab = currentConfigTab();
    configSearchState.previousScroll = content ? content.scrollTop : 0;
    modal.classList.add('config-searching');
    modal.querySelectorAll('.config-nav-btn.active').forEach(btn => {
      btn.classList.remove('active');
      btn.setAttribute('aria-selected', 'false');
    });
  }

  const entries = collectConfigSearchEntries(modal);
  const matches = window.CVSettingsSearch.search(entries, input.value);
  const matchingTargets = new Set(matches.map(entry => entry.target));

  for (const panel of modal.querySelectorAll('.config-tab-panel')) {
    const heading = ensureConfigSearchHeading(panel);
    heading.textContent = configSearchPanelLabel(modal, panel);
    const intro = panel.querySelector('.config-tab-intro');
    if (intro) intro.classList.add('config-search-hidden');

    let panelMatches = false;
    for (const row of panel.querySelectorAll('.config-row')) {
      const match = matchingTargets.has(row);
      row.classList.toggle('config-search-hidden', !match);
      if (match) panelMatches = true;
    }
    for (const section of panel.querySelectorAll('.config-section')) {
      if (section.classList.contains('config-tab-intro')) continue;
      const rows = section.querySelectorAll('.config-row');
      const sectionMatch = rows.length
        ? Array.from(rows).some(row => matchingTargets.has(row))
        : matchingTargets.has(section);
      section.classList.toggle('config-search-hidden', !sectionMatch);
      if (sectionMatch) panelMatches = true;
    }
    heading.hidden = !panelMatches;
    panel.hidden = !panelMatches;
    panel.classList.toggle('config-search-hidden', !panelMatches);
  }

  const status = $('cfg-search-status');
  if (status) {
    status.textContent = CVI18n.t('cfg_search_count', { count: matches.length });
    status.hidden = false;
  }
  const empty = $('cfg-search-empty');
  if (empty) empty.hidden = matches.length > 0;
  if (content && (!wasActive || configSearchState.lastQuery !== input.value)) content.scrollTop = 0;
  configSearchState.lastQuery = input.value;
}

function refreshConfigSearch() {
  const modal = $('modal-config');
  if (!modal || !modal.classList.contains('active')) return;
  renderConfigSearch();
}

const configSearchInputEl = $('cfg-search');
const configSearchClearBtn = $('cfg-search-clear');
if (configSearchInputEl) configSearchInputEl.addEventListener('input', renderConfigSearch);
if (configSearchClearBtn) {
  configSearchClearBtn.addEventListener('click', () => {
    clearConfigSearch();
  });
}

async function syncConfigBrandVersion() {
  const label = $('config-brand-version');
  if (!label || !isElectron || !window.electronAPI.getVersion) return;
  try {
    const version = await window.electronAPI.getVersion();
    if (version) label.textContent = `v${version}`;
  } catch (_) {
    // Keep the bundled fallback version when the native bridge is unavailable.
  }
}

const configBrandAbout = $('config-brand-about');
if (configBrandAbout) {
  configBrandAbout.addEventListener('click', () => {
    if (typeof window.openAbout === 'function') window.openAbout();
    else if ($('btn-about')) $('btn-about').click();
  });
}

/**
 * Populate the language picker from the shared registry.
 *
 * The list of shipped languages lives in i18n/languages.js, so a new locale
 * appears here without touching the markup. Each option is labeled with its own
 * native name, which stays correct whatever the active language is.
 */
function syncLanguageSelect(settings) {
  const select = $('cfg-lang');
  if (!select || !CVI18n.languages) return;
  const languages = CVI18n.languages;

  const autoLabel = CVI18n.t('language_auto');
  const wanted = [
    { value: languages.AUTO, label: autoLabel },
    ...languages.LANGUAGES.map(language => ({ value: language.code, label: language.nativeName }))
  ];

  const signature = wanted.map(option => `${option.value}:${option.label}`).join('\u0000');
  if (select.dataset.optionsSignature !== signature) {
    select.textContent = '';
    for (const option of wanted) {
      const el = document.createElement('option');
      el.value = option.value;
      el.textContent = option.label;
      if (option.value === languages.AUTO) el.dataset.i18n = 'language_auto';
      select.appendChild(el);
    }
    select.dataset.optionsSignature = signature;
    if (window.CVConfigSelects) window.CVConfigSelects.sync();
  }

  // Keep an unknown stored value visible instead of silently showing the wrong
  // language as selected.
  const stored = (settings && settings.language) || languages.AUTO;
  const known = wanted.some(option => option.value === stored);
  select.value = known ? stored : languages.AUTO;
}

function openConfig() {
  if (!state.settings) return;
  const s = state.settings.app;
  resetConfigSearchDom();
  $('cfg-thumbnail-cache-limit').value = String(s.thumbnailCacheLimitMiB || 200);
  $('cfg-waveform-cache-limit').value = String(s.waveformCacheLimitMiB || 16);
  $('cfg-sidebar').checked = s.sidebarOpen;
  if ($('cfg-sidebar-per-tab')) $('cfg-sidebar-per-tab').checked = s.sidebarStatePerTab !== false;
  if ($('cfg-folder-sort')) $('cfg-folder-sort').value = CVFolderSort.normalizeKey(s.folderSortBy);
  if ($('cfg-folder-sort-desc')) $('cfg-folder-sort-desc').checked = CVFolderSort.normalizeDir(s.folderSortDir) === 'desc';
  $('cfg-statusbar').checked = s.statusbarVisible;
  $('cfg-tray').checked = s.closeToTray;
  if ($('cfg-close-image-tray')) $('cfg-close-image-tray').checked = s.closeImageOnTray !== false;
  if ($('cfg-tray-recent-images')) $('cfg-tray-recent-images').checked = s.trayRecentImages !== false;
  if ($('cfg-suite-recs')) $('cfg-suite-recs').checked = s.showSuiteRecommendations !== false;
  $('cfg-autostart').checked = s.autoStart;
  $('cfg-update-notifications').checked = s.checkUpdatesOnStartup !== false;
  $('cfg-contextmenu').checked = s.contextMenuEnabled || false;
  $('cfg-restore-session').checked = s.restoreSession === true;
  $('cfg-keep-media-paused').checked = s.keepMediaPausedOnTabReturn !== false;
  $('cfg-tab-media-icons').checked = s.showTabMediaIcons !== false;
  $('cfg-tabs-open-next').checked = s.tabsOpenNextToCurrent !== false;
  $('cfg-tabs-reuse-open').checked = s.reuseOpenPath === true;
  $('cfg-tabs-cancel-edits').checked = s.tabsCancelPendingEdits !== false;
  $('cfg-drop-center-action').value = s.centerDropAction === 'replace' ? 'replace' : 'new-tab';
  if ($('cfg-animated-gifs')) $('cfg-animated-gifs').checked = s.animateGifs !== false;
  if ($('cfg-auto-save-rotation')) $('cfg-auto-save-rotation').checked = s.autoSaveRotation === true;
  if ($('cfg-compact-cards')) $('cfg-compact-cards').checked = s.compactSidebarCards === true;
  if ($('cfg-welcome-recents')) $('cfg-welcome-recents').checked = s.showWelcomeRecents !== false;
  $('cfg-show-filename').checked = s.showFileName !== false;
  syncLanguageSelect(s);
  $('cfg-hotkey').value = (!s.toggleHotkey || s.toggleHotkey === 'disabled') ? '' : s.toggleHotkey;
  // Disabled state reads as the CyberNotes-style Disabled marker.
  $('cfg-hotkey').placeholder = (!s.toggleHotkey || s.toggleHotkey === 'disabled')
    ? (CVI18n.pack().toggle_hotkey_disabled)
    : DEFAULT_HOTKEY;
  
  // Auto-hide settings (independent per element)
  $('cfg-banner-autohide').checked = s.bannerAutoHide !== false;
  if ($('cfg-dbl-click')) $('cfg-dbl-click').value = normalizeDblClickAction(s.dblClickAction);
  if ($('cfg-nav-zoom-mode')) $('cfg-nav-zoom-mode').value = normalizeNavZoomMode(s.navZoomMode);
  $('cfg-nav-autohide').checked = s.navAutoHide !== false;
  $('cfg-show-hints').checked = s.showShortcutGuide !== false;
  $('cfg-disable-tooltips').checked = !!s.disableTooltips;
  $('cfg-hud-delay').value = s.hudAutoHideDelay;
  const hudDelayLabel = (s.hudAutoHideDelay / 1000).toFixed(1) + 's';
  $('cfg-hud-delay-val').textContent = hudDelayLabel;
  $('cfg-hud-delay').setAttribute('aria-valuetext', hudDelayLabel);
  const alphaBg = normalizeAlphaBackground(s.alphaBackground);
  if ($('cfg-alpha-bg')) $('cfg-alpha-bg').value = alphaBg;
  applyModalOverlayOpacity(s.modalOverlayOpacity);
  if ($('cfg-image-outline')) $('cfg-image-outline').checked = s.imageOutline === true;
  if ($('cfg-subtitle-size')) $('cfg-subtitle-size').value = normalizeSubtitleTextSize(s.subtitleTextSize);
  if ($('cfg-subtitle-color')) $('cfg-subtitle-color').value = normalizeSubtitleTextColor(s.subtitleTextColor);
  const subtitleOpacity = normalizeSubtitleBackgroundOpacity(s.subtitleBackgroundOpacity);
  if ($('cfg-subtitle-opacity')) {
    $('cfg-subtitle-opacity').value = String(subtitleOpacity);
    $('cfg-subtitle-opacity').setAttribute('aria-valuetext', `${subtitleOpacity}%`);
  }
  if ($('cfg-subtitle-opacity-val')) $('cfg-subtitle-opacity-val').textContent = `${subtitleOpacity}%`;
  refreshFileAssociations();

  // Auto-backup settings
  const ab = currentAutoBackupSettings();
  if ($('cfg-autobackup-enabled')) $('cfg-autobackup-enabled').checked = ab.enabled;
  if ($('cfg-autobackup-frequency')) $('cfg-autobackup-frequency').value = ab.frequency;
  if ($('cfg-autobackup-max')) $('cfg-autobackup-max').value = String(ab.maxBackups);
  refreshAutoBackupControls();

  // Slideshow settings
  if ($('cfg-ss-interval')) $('cfg-ss-interval').value = String(getSlideshowIntervalMs());
  if ($('cfg-ss-loop')) $('cfg-ss-loop').checked = s.slideshowLoop !== false;
  if ($('cfg-ss-fs')) $('cfg-ss-fs').checked = s.slideshowEnterFullscreen !== false;
  
  // Monitor selection
  if (isElectron) {
    window.electronAPI.getMonitors().then(displays => {
      const select = $('cfg-monitor');
      // Limpiar salvo el primero
      while (select.options.length > 1) select.remove(1);
      
      displays.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.id;
        opt.textContent = d.label;
        select.appendChild(opt);
      });
      select.value = s.preferredDisplayId || 'auto';
      window.CVConfigSelects.sync();
      if (configSearchState.active) refreshConfigSearch();
    });
  }

  // Set active color + live preview in modal
  const accent = normalizeAccentColor(s.accentColor || '#00d4ff');
  document.querySelectorAll('#modal-config .color-opt').forEach(opt => {
    const isActive = opt.dataset.color === accent;
    opt.classList.toggle('active', isActive);
    opt.setAttribute('aria-checked', isActive ? 'true' : 'false');
  });
  setConfigAccentPreview(accent);
  syncThemePreviewAccents(accent);

  // Theme cards
  const theme = normalizeAppearanceTheme(s.appearanceTheme);
  document.querySelectorAll('#cfg-theme-group .theme-card').forEach(card => {
    const isActive = card.dataset.themeOpt === theme;
    card.classList.toggle('active', isActive);
    card.setAttribute('aria-checked', isActive ? 'true' : 'false');
  });

  setConfigAutosaveState(true, { visible: false });
  setActiveConfigTab(configLastTab);
  const configContent = $('modal-config')?.querySelector('.config-content');
  if (configContent) configContent.scrollTop = configScrollByTab[configLastTab] || 0;
  window.CVConfigSelects.sync();
  syncConfigBrandVersion();

  openModal('modal-config', { focus: configSearchInput() });
}

function setActiveConfigTab(tabId) {
  window.CVConfigSelects.close();
  const id = tabId || 'general';
  const content = $('modal-config')?.querySelector('.config-content');
  const activeNav = document.querySelector('#modal-config .config-nav-btn.active');
  if (content && activeNav && currentConfigTab() !== id && !configSearchState.active) {
    configScrollByTab[currentConfigTab()] = content.scrollTop;
  }
  configLastTab = id;
  if (id === 'backup') {
    void refreshWaveformCacheStats();
    void refreshThumbnailCacheStats();
  }
  document.querySelectorAll('#modal-config [data-config-tab]').forEach(btn => {
    const active = btn.dataset.configTab === id;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('#modal-config [data-config-panel]').forEach(panel => {
    const active = panel.dataset.configPanel === id;
    panel.classList.toggle('active', active);
    panel.hidden = !active;
  });
  if (id === 'backup') refreshAutoBackupControls();
}

document.querySelectorAll('#modal-config [data-config-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    const tabId = btn.dataset.configTab;
    if (configSearchState.active) {
      const input = configSearchInput();
      if (input) input.value = '';
      endConfigSearch({ restoreTab: false, restoreScroll: false });
    }
    setActiveConfigTab(tabId);
    const content = $('modal-config')?.querySelector('.config-content');
    if (content) content.scrollTop = configScrollByTab[tabId] || 0;
  });
});

// Narrow layouts turn the Settings navigation into a horizontal strip. A
// clipped tab reveals itself on hover following the suite tab contract
// (SUITE-TABS.md): 140 ms delay, 4 px padding, 1 px tolerance, cancel on
// leave or manual scroll, and an anti-ping-pong latch until 3 px of movement.
(function bindConfigNavHoverReveal() {
  const list = $('modal-config')?.querySelector('.config-nav-items');
  if (!list || !window.CVTabs) return;
  const { computeClippedTabScrollDelta, TAB_HOVER_REVEAL_MS } = window.CVTabs;
  let revealTimer = null;
  let suppressUntilMove = false;
  let origin = null;
  const clearRevealTimer = () => {
    if (revealTimer) { clearTimeout(revealTimer); revealTimer = null; }
  };
  const isHorizontalOverflow = () => list.scrollWidth > list.clientWidth + 1;
  const cancel = () => {
    clearRevealTimer();
    suppressUntilMove = false;
    origin = null;
  };

  list.addEventListener('pointerover', event => {
    const button = event.target.closest?.('.config-nav-btn');
    if (!button || !list.contains(button)) return;
    clearRevealTimer();
    if (!isHorizontalOverflow() || suppressUntilMove) return;
    const pointerPos = { x: event.clientX, y: event.clientY };
    revealTimer = setTimeout(() => {
      revealTimer = null;
      if (!button.isConnected || !button.matches(':hover') || suppressUntilMove || !isHorizontalOverflow()) return;
      const delta = computeClippedTabScrollDelta(
        button.getBoundingClientRect(),
        list.getBoundingClientRect()
      );
      if (!delta) return;
      suppressUntilMove = true;
      origin = pointerPos;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (typeof list.scrollBy === 'function') {
        list.scrollBy({ left: delta, behavior: reduced ? 'auto' : 'smooth' });
      } else {
        list.scrollLeft += delta;
      }
    }, TAB_HOVER_REVEAL_MS);
  });
  list.addEventListener('pointermove', event => {
    if (!suppressUntilMove) return;
    if (!origin || Math.abs(event.clientX - origin.x) >= 3 || Math.abs(event.clientY - origin.y) >= 3) {
      suppressUntilMove = false;
      origin = null;
    }
  });
  list.addEventListener('pointerleave', cancel);
  list.addEventListener('scroll', clearRevealTimer, { passive: true });
  list.addEventListener('wheel', clearRevealTimer, { passive: true });
  list.addEventListener('pointerdown', clearRevealTimer);
})();

const configContentScroller = $('modal-config')?.querySelector('.config-content');
if (configContentScroller) {
  configContentScroller.addEventListener('scroll', () => {
    if (configSearchState.active) return;
    const activeNav = document.querySelector('#modal-config .config-nav-btn.active');
    if (!activeNav) return;
    configScrollByTab[currentConfigTab()] = configContentScroller.scrollTop;
  }, { passive: true });
}

const CONFIG_SAVE_PULSE_MS = 1400;
const CONFIG_SAVED_VISIBLE_MS = 2200;
let configSavePulseTimer = null;
let configSavedHideTimer = null;

function pulseConfigSaveSeparator() {
  const pulse = $('config-save-pulse');
  if (!pulse) return;
  pulse.classList.remove('is-active');
  void pulse.offsetWidth;
  pulse.classList.add('is-active');
  if (configSavePulseTimer) clearTimeout(configSavePulseTimer);
  configSavePulseTimer = setTimeout(() => {
    configSavePulseTimer = null;
    pulse.classList.remove('is-active');
  }, CONFIG_SAVE_PULSE_MS);
}

function setConfigAutosaveState(saved, { visible = true } = {}) {
  const badge = $('config-autosave-state');
  const slot = $('config-autosave-slot');
  if (!badge) return;
  if (configSavedHideTimer) {
    clearTimeout(configSavedHideTimer);
    configSavedHideTimer = null;
  }
  badge.classList.toggle('saving', !saved);
  badge.textContent = saved
    ? CVI18n.t('config_autosave_saved')
    : CVI18n.t('config_autosave_saving');
  if (!visible) {
    if (slot) slot.classList.remove('is-visible');
    const pulse = $('config-save-pulse');
    if (pulse) pulse.classList.remove('is-active');
    if (configSavePulseTimer) {
      clearTimeout(configSavePulseTimer);
      configSavePulseTimer = null;
    }
    return;
  }
  if (slot) slot.classList.add('is-visible');
  if (!saved) return;
  pulseConfigSaveSeparator();
  configSavedHideTimer = setTimeout(() => {
    configSavedHideTimer = null;
    if (slot) slot.classList.remove('is-visible');
  }, CONFIG_SAVED_VISIBLE_MS);
}

function collectConfigSettings() {
  const activeOpt = document.querySelector('#modal-config .color-opt.active');
  const accentColor = (activeOpt && activeOpt.dataset.color) || '#00d4ff';
  const activeTheme = document.querySelector('#cfg-theme-group .theme-card.active');
  return {
    sidebarOpen: $('cfg-sidebar').checked,
    sidebarStatePerTab: !!($('cfg-sidebar-per-tab') && $('cfg-sidebar-per-tab').checked),
    statusbarVisible: $('cfg-statusbar').checked,
    closeToTray: $('cfg-tray').checked,
    closeImageOnTray: !!($('cfg-close-image-tray') && $('cfg-close-image-tray').checked),
    trayRecentImages: !!($('cfg-tray-recent-images') && $('cfg-tray-recent-images').checked),
    showSuiteRecommendations: !!($('cfg-suite-recs') && $('cfg-suite-recs').checked),
    autoStart: $('cfg-autostart').checked,
    checkUpdatesOnStartup: $('cfg-update-notifications').checked,
    preferredDisplayId: $('cfg-monitor').value,
    // 'auto' is stored as-is: the runtime resolves it against the system locale
    // on every read, so a changed system language applies without re-saving.
    language: $('cfg-lang').value || CVI18n.languages.AUTO,
    accentColor: accentColor,
    appearanceTheme: activeTheme ? normalizeAppearanceTheme(activeTheme.dataset.themeOpt) : 'cyberviewer',
    contextMenuEnabled: $('cfg-contextmenu').checked,
    restoreSession: $('cfg-restore-session').checked,
    keepMediaPausedOnTabReturn: $('cfg-keep-media-paused').checked,
    showTabMediaIcons: $('cfg-tab-media-icons').checked,
    tabsOpenNextToCurrent: $('cfg-tabs-open-next').checked,
    reuseOpenPath: $('cfg-tabs-reuse-open').checked,
    tabsCancelPendingEdits: $('cfg-tabs-cancel-edits').checked,
    centerDropAction: $('cfg-drop-center-action').value === 'replace' ? 'replace' : 'new-tab',
    animateGifs: !!($('cfg-animated-gifs') && $('cfg-animated-gifs').checked),
    autoSaveRotation: !!($('cfg-auto-save-rotation') && $('cfg-auto-save-rotation').checked),
    compactSidebarCards: !!($('cfg-compact-cards') && $('cfg-compact-cards').checked),
    showWelcomeRecents: !!($('cfg-welcome-recents') && $('cfg-welcome-recents').checked),
    folderSortBy: CVFolderSort.normalizeKey($('cfg-folder-sort') && $('cfg-folder-sort').value),
    folderSortDir: ($('cfg-folder-sort-desc') && $('cfg-folder-sort-desc').checked) ? 'desc' : 'asc',
    showFileName: $('cfg-show-filename').checked,
    toggleHotkey: $('cfg-hotkey') ? ($('cfg-hotkey').value.trim() || 'disabled') : 'disabled',
    bannerAutoHide: $('cfg-banner-autohide').checked,
    navAutoHide: $('cfg-nav-autohide').checked,
    showShortcutGuide: $('cfg-show-hints').checked,
    disableTooltips: $('cfg-disable-tooltips').checked,
    hudAutoHideDelay: parseInt($('cfg-hud-delay').value, 10),
    alphaBackground: normalizeAlphaBackground($('cfg-alpha-bg') && $('cfg-alpha-bg').value),
    modalOverlayOpacity: normalizeModalOverlayOpacity($('cfg-modal-overlay-opacity') && $('cfg-modal-overlay-opacity').value),
    alphaBgMigrated: !!(state.settings && state.settings.app && state.settings.app.alphaBgMigrated),
    imageOutline: !!($('cfg-image-outline') && $('cfg-image-outline').checked),
    subtitleTextSize: normalizeSubtitleTextSize($('cfg-subtitle-size') && $('cfg-subtitle-size').value),
    subtitleTextColor: normalizeSubtitleTextColor($('cfg-subtitle-color') && $('cfg-subtitle-color').value),
    subtitleBackgroundOpacity: normalizeSubtitleBackgroundOpacity($('cfg-subtitle-opacity') && $('cfg-subtitle-opacity').value),
    dblClickAction: normalizeDblClickAction(($('cfg-dbl-click') && $('cfg-dbl-click').value) || 'fullscreen'),
    navZoomMode: normalizeNavZoomMode(($('cfg-nav-zoom-mode') && $('cfg-nav-zoom-mode').value) || 'reset'),
    slideshowIntervalMs: parseInt(($('cfg-ss-interval') && $('cfg-ss-interval').value) || '3000', 10),
    slideshowLoop: !!( $('cfg-ss-loop') && $('cfg-ss-loop').checked ),
    slideshowEnterFullscreen: !!( $('cfg-ss-fs') && $('cfg-ss-fs').checked ),
    autoBackup: collectAutoBackupSettings(),
    thumbnailCacheLimitMiB: Number($('cfg-thumbnail-cache-limit').value) || 200,
    waveformCacheLimitMiB: Number($('cfg-waveform-cache-limit').value) || 16
  };
}

function getFactoryAppSettings() {
  const current = state.settings && state.settings.app ? state.settings.app : {};
  return {
    ...current,
    thumbnailCacheLimitMiB: 200,
    waveformCacheLimitMiB: 16,
    sidebarOpen: false,
    showWelcomeRecents: true,
    statusbarVisible: true,
    closeToTray: false,
    closeChoiceMade: false,
    onboardingDone: true,
    closeImageOnTray: true,
    trayRecentImages: true,
    showSuiteRecommendations: true,
    autoStart: false,
    startMinimized: false,
    accentColor: '#00d4ff',
    appearanceTheme: 'cyberviewer',
    language: 'en',
    preferredDisplayId: 'auto',
    contextMenuEnabled: false,
    toggleHotkey: DEFAULT_HOTKEY,
    checkUpdatesOnStartup: true,
    updateNotify: {
      lastNotifiedAvailable: null,
      lastNotifiedDownloaded: null
    },
    toolbarOpen: true,
    bannerAutoHide: true,
    hudAutoHideDelay: 2000,
    disableTooltips: false,
    showShortcutGuide: true,
    alphaBackground: 'auto',
    modalOverlayOpacity: 84,
    imageOutline: false,
    subtitleTextSize: 'medium',
    subtitleTextColor: 'white',
    subtitleBackgroundOpacity: 72,
    slideshowIntervalMs: 3000,
    slideshowLoop: true,
    slideshowEnterFullscreen: true,
    restoreSession: false,
    videoAutoplay: true,
    mediaAutoAdvance: true,
    keepMediaPausedOnTabReturn: true,
    showTabMediaIcons: true,
    reuseOpenPath: false,
    folderSortBy: 'name',
    folderSortDir: 'asc',
    centerDropAction: 'new-tab',
    mediaSiblingsNewTab: false,
    videoLoop: false,
    videoVolume: 1,
    videoMuted: false,
    audioEqualizer: window.CVAudioEngine.defaults(),
    audioVisualizer: window.CVAudioVisualSettings.defaults(),
    showFileName: true,
    animateGifs: true,
    autoSaveRotation: false,
    dblClickAction: 'fullscreen',
    navZoomMode: 'reset'
  };
}

function resetFactorySettings() {
  if (!state.settings || !state.settings.app) return;
  if (configAutosaveTimer) {
    clearTimeout(configAutosaveTimer);
    configAutosaveTimer = null;
  }

  const previous = state.settings.app;
  const defaults = getFactoryAppSettings();
  if (isElectron && previous.contextMenuEnabled && window.electronAPI.registerContextMenu) {
    window.electronAPI.registerContextMenu(false, 'en').catch((err) => {
      console.error('Error resetting context menu:', err);
    });
  }

  state.settings.app = defaults;
  applySettings();
  if (isElectron) window.electronAPI.saveSettings(state.settings.app);
  window.CVWorkspace.settingsChanged();
  openConfig();
  setConfigAutosaveState(true);
  showToast(CVI18n.t('toast_factory_reset'), 'success', 1200);
}

function saveConfigSettings({ toast = false, silent = false } = {}) {
  if (!state.settings || !state.settings.app) return;
  const newSettings = collectConfigSettings();
  const contextMenuEnabled = !!newSettings.contextMenuEnabled;
  const previousCloseToTray = state.settings.app.closeToTray === true;
  const nextCloseToTray = newSettings.closeToTray === true;

  if (isElectron) {
    const lang = newSettings.language || 'en';
    const prevContextMenu = !!(state.settings.app.contextMenuEnabled);
    const prevLang = state.settings.app.language || 'en';
    // The registry caption is written in one language at registration time, so
    // a language switch while the menu stays enabled needs a re-registration.
    const langChanged = prevContextMenu && contextMenuEnabled && lang !== prevLang;
    if (prevContextMenu !== contextMenuEnabled || langChanged) {
      window.electronAPI.registerContextMenu(contextMenuEnabled, lang).then(res => {
        if (res && !res.success) {
          showToast(CVI18n.t('toast_warning_prefix') + res.error, 'warning');
        }
      }).catch(err => console.error('Error saving context menu:', err));
    }
  }

  state.settings.app = Object.assign({}, state.settings.app, newSettings);
  if (!previousCloseToTray && nextCloseToTray && !isTrayPinReminderDismissed()) {
    pendingTrayPinReminder = true;
  }
  applySettings();
  if (isElectron) window.electronAPI.saveSettings(state.settings.app);
  window.CVWorkspace.settingsChanged();
  if (!silent) setConfigAutosaveState(true);
  if (pendingTrayPinReminder) setTimeout(maybeShowPendingTrayPinReminder, 0);

  if (toast) {
    showToast(CVI18n.pack().toast_saved, 'success', 900);
  }
}

let configAutosaveTimer = null;
function scheduleConfigAutosave({ immediate = false, toast = false } = {}) {
  if (configAutosaveTimer) {
    clearTimeout(configAutosaveTimer);
    configAutosaveTimer = null;
  }
  setConfigAutosaveState(false);
  if (immediate) {
    saveConfigSettings({ toast });
    return;
  }
  configAutosaveTimer = setTimeout(() => {
    configAutosaveTimer = null;
    saveConfigSettings({ toast });
  }, 220);
}

configAppearancePeek = window.CVAppearancePeek
  ? window.CVAppearancePeek.create({ overlaySelector: '#modal-config' })
  : null;

document.querySelectorAll('#modal-config .color-opt').forEach(opt => {
  opt.addEventListener('click', () => {
    document.querySelectorAll('#modal-config .color-opt').forEach(o => {
      o.classList.remove('active');
      o.setAttribute('aria-checked', 'false');
    });
    opt.classList.add('active');
    opt.setAttribute('aria-checked', 'true');
    if (configAppearancePeek) configAppearancePeek.start(opt);
    setConfigAccentPreview(opt.dataset.color);
    syncThemePreviewAccents(opt.dataset.color);
    scheduleConfigAutosave({ immediate: true });
  });
});

// Theme cards: apply the palette immediately (live) and persist.
document.querySelectorAll('#cfg-theme-group .theme-card').forEach(card => {
  card.addEventListener('click', () => {
    document.querySelectorAll('#cfg-theme-group .theme-card').forEach(c => {
      c.classList.remove('active');
      c.setAttribute('aria-checked', 'false');
    });
    card.classList.add('active');
    card.setAttribute('aria-checked', 'true');
    if (configAppearancePeek) configAppearancePeek.start(card);
    applyAppearanceTheme(card.dataset.themeOpt, state.settings && state.settings.app && state.settings.app.accentColor);
    scheduleConfigAutosave({ immediate: true });
  });
});

$('cfg-hud-delay').addEventListener('input', (e) => {
  const hudDelayLabel = (e.target.value / 1000).toFixed(1) + 's';
  $('cfg-hud-delay-val').textContent = hudDelayLabel;
  e.target.setAttribute('aria-valuetext', hudDelayLabel);
  scheduleConfigAutosave();
});

$('cfg-modal-overlay-opacity').addEventListener('input', (e) => {
  applyModalOverlayOpacity(e.target.value);
  scheduleConfigAutosave();
});

$('cfg-subtitle-opacity').addEventListener('input', (e) => {
  const value = normalizeSubtitleBackgroundOpacity(e.target.value);
  const label = `${value}%`;
  $('cfg-subtitle-opacity-val').textContent = label;
  e.target.setAttribute('aria-valuetext', label);
  applySubtitleAppearance({ subtitleBackgroundOpacity: value });
  scheduleConfigAutosave();
});

document.querySelectorAll('#modal-config input, #modal-config select').forEach(ctrl => {
  if (ctrl.id === 'cfg-hud-delay' || ctrl.id === 'cfg-modal-overlay-opacity' ||
      ctrl.id === 'cfg-subtitle-opacity' || ctrl.id === 'cfg-hotkey') return;
  ctrl.addEventListener('change', () => scheduleConfigAutosave({ immediate: true }));
});

// Folder order controls: the sidebar switches it on the fly; the config rows
// persist through the shared autosave path (collectConfigSettings + applySettings).
$('sidebar-sort-key')?.addEventListener('change', (event) => {
  setFolderSort({ key: event.target.value });
});
$('btn-sort-dir')?.addEventListener('click', () => {
  setFolderSort({ dir: folderSortPrefs().dir === 'desc' ? 'asc' : 'desc' });
});

// ── File association status (System tab) ──
// Windows 8+ protects per-extension defaults, so this surface is read-only:
// show which viewer owns each format and hand the user to Windows Settings.
const assocEscape = (value) => String(value).replace(/[&<>"]/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
}[c]));

async function refreshFileAssociations() {
  const container = $('cfg-file-assoc');
  if (!container || !isElectron || !window.electronAPI.getFileAssociations) return;
  let rows;
  try {
    rows = await window.electronAPI.getFileAssociations();
  } catch (_) {
    return;
  }
  if (!Array.isArray(rows) || !rows.length) return;
  const t = CVI18n.pack();
  const statusLabel = (status) => status === 'default'
    ? (t.cfg_file_assoc_default)
    : status === 'other'
      ? (t.cfg_file_assoc_other_app)
      : (t.cfg_file_assoc_unset);
  const groups = [
    { key: 'image', label: t.about_formats_images },
    { key: 'video', label: t.about_formats_videos },
    { key: 'audio', label: t.audio_label }
  ];
  container.innerHTML = groups.map((group) => {
    const chips = rows.filter((row) => row.group === group.key).map((row) => `
      <span class="cfg-file-assoc-chip is-${row.status} cyber-tooltip" data-tooltip="${assocEscape(statusLabel(row.status))}" role="status" aria-label="${assocEscape(`${row.ext}: ${statusLabel(row.status)}`)}">${assocEscape(row.ext)}</span>`).join('');
    return `<div class="cfg-file-assoc-group">
      <span class="cfg-file-assoc-group-label">${assocEscape(group.label)}</span>
      ${chips}
    </div>`;
  }).join('');
}

const fileAssocRefreshBtn = $('cfg-file-assoc-refresh');
if (fileAssocRefreshBtn) fileAssocRefreshBtn.addEventListener('click', () => { refreshFileAssociations(); });
const fileAssocSettingsBtn = $('cfg-file-assoc-settings');
if (fileAssocSettingsBtn) fileAssocSettingsBtn.addEventListener('click', () => {
  if (isElectron && window.electronAPI.openDefaultAppsSettings) window.electronAPI.openDefaultAppsSettings();
});

const resetFactoryBtn = $('cfg-reset-factory');
if (resetFactoryBtn) {
  resetFactoryBtn.addEventListener('click', () => {
    const t = CVI18n.pack();
    showCyberConfirm({
      title: t.cfg_reset_factory_confirm_title,
      message: t.cfg_reset_factory_confirm_message,
      detail: t.cfg_reset_factory_confirm_detail,
      danger: false,
      onConfirm: resetFactorySettings
    });
  });
}

function backupUiText() {
  return { t: CVI18n.pack() };
}

async function exportSettingsBackup() {
  if (!isElectron || !window.electronAPI || !window.electronAPI.exportSettingsBackup) return;
  const t = backupUiText();
  saveConfigSettings({ toast: false, silent: true });
  try {
    const res = await window.electronAPI.exportSettingsBackup(state.settings.app);
    if (!res || res.canceled) return;
    if (!res.ok) {
      showToast(t.toast_backup_export_error, 'error');
      return;
    }
    showToast(t.toast_backup_exported, 'success');
  } catch (err) {
    console.error('Error exporting settings:', err);
    showToast(CVI18n.t('toast_backup_export_error'), 'error');
  }
}

async function applyImportedBackup(payload) {
  if (!payload || !payload.ok) return;
  const previous = state.settings.app || {};
  const next = Object.assign({}, previous, payload.settings || {});
  next.favorites = Array.isArray(payload.favorites) ? payload.favorites.slice() : [];

  const previousContextMenu = !!previous.contextMenuEnabled;
  const contextMenuEnabled = !!next.contextMenuEnabled;
  // The registry caption keeps the language used at registration time, so an
  // imported backup that changes the language must re-register the verb too.
  const languageChanged = contextMenuEnabled && previousContextMenu
    && (next.language || 'en') !== (previous.language || 'en');
  if (isElectron && (previousContextMenu !== contextMenuEnabled || languageChanged) && window.electronAPI.registerContextMenu) {
    const lang = next.language || 'en';
    window.electronAPI.registerContextMenu(contextMenuEnabled, lang).catch((err) => {
      console.error('Error updating context menu:', err);
    });
  }

  if (state.showingFavs) {
    await toggleFavoritesView();
  }

  state.settings.app = next;
  applySettings();
  if (isElectron) window.electronAPI.saveSettings(state.settings.app);
  window.CVWorkspace.settingsChanged();
  openConfig();
  setActiveConfigTab('system');
  updateFavButtonState();
  setConfigAutosaveState(true);
  const t = backupUiText();
  showToast(t.toast_backup_imported, 'success');
}

function requestImportSettingsBackup() {
  if (!isElectron || !window.electronAPI || !window.electronAPI.importSettingsBackup) return;
  const t = backupUiText();
  showCyberConfirm({
    title: t.cfg_backup_import_confirm_title,
    message: t.cfg_backup_import_confirm_message,
    detail: t.cfg_backup_import_confirm_detail,
    danger: false,
    onConfirm: async () => {
      saveConfigSettings({ toast: false, silent: true });
      try {
        const res = await window.electronAPI.importSettingsBackup();
        if (!res || res.canceled) return;
        if (!res.ok) {
          const t2 = backupUiText();
          const msg = res.error === 'INVALID_JSON' || res.error === 'INVALID_SHAPE' ||
            res.error === 'EMPTY_BACKUP' || res.error === 'UNSUPPORTED_VERSION' || res.error === 'INVALID_FILE'
            ? (t2.toast_backup_import_invalid || 'INVALID SETTINGS FILE')
            : (t2.toast_backup_import_error || 'COULD NOT IMPORT SETTINGS');
          showToast(msg, 'error');
          return;
        }
        await applyImportedBackup(res);
      } catch (err) {
        console.error('Error importing settings:', err);
        const t3 = backupUiText();
        showToast(t3.toast_backup_import_error || 'COULD NOT IMPORT SETTINGS', 'error');
      }
    }
  });
}

async function openDataFolder() {
  if (!isElectron || !window.electronAPI || !window.electronAPI.openDataFolder) return;
  const t = backupUiText();
  try {
    const result = await window.electronAPI.openDataFolder();
    if (!result || !result.ok) {
      showToast(t.toast_data_folder_error, 'error');
    }
  } catch (err) {
    console.error('Error opening data folder:', err);
    showToast(t.toast_data_folder_error, 'error');
  }
}

// ── Automatic backups (config UI) ──
const AUTO_BACKUP_FREQUENCIES = ['onStartup', 'hourly', 'daily', 'weekly', 'monthly'];

/** Current auto-backup settings with defensive defaults (main sanitizes on save). */
function currentAutoBackupSettings() {
  const ab = (state.settings && state.settings.app && state.settings.app.autoBackup) || {};
  const freq = AUTO_BACKUP_FREQUENCIES.includes(ab.frequency) ? ab.frequency : 'daily';
  const max = Math.round(Number(ab.maxBackups));
  return {
    enabled: ab.enabled === true,
    frequency: freq,
    maxBackups: Number.isFinite(max) ? Math.min(50, Math.max(1, max)) : 5,
    customPath: typeof ab.customPath === 'string' ? ab.customPath : '',
    lastBackupTime: Number(ab.lastBackupTime) || 0
  };
}

function collectAutoBackupSettings() {
  const cur = currentAutoBackupSettings();
  const enabled = !!($('cfg-autobackup-enabled') && $('cfg-autobackup-enabled').checked);
  const freqEl = $('cfg-autobackup-frequency');
  const maxEl = $('cfg-autobackup-max');
  const max = Math.round(Number(maxEl && maxEl.value));
  return {
    enabled,
    frequency: freqEl && AUTO_BACKUP_FREQUENCIES.includes(freqEl.value) ? freqEl.value : cur.frequency,
    maxBackups: Number.isFinite(max) ? Math.min(50, Math.max(1, max)) : cur.maxBackups,
    customPath: cur.customPath,
    lastBackupTime: cur.lastBackupTime
  };
}

function formatBackupTimestamp(ms, lang) {
  if (!ms) return '';
  // `lang` is the code the caller is formatting for; fall back to the active
  // one when a caller omits it.
  const locale = CVI18n.languages ? CVI18n.languages.intlLocale(lang || CVI18n.language()) : undefined;
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric', month: 'short', day: '2-digit',
      hour: '2-digit', minute: '2-digit'
    }).format(new Date(ms));
  } catch (_) {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function formatBackupBytes(bytes, lang) {
  let n = Number(bytes) || 0;
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  const locale = CVI18n.languages ? CVI18n.languages.intlLocale(lang || CVI18n.language()) : undefined;
  const value = i === 0 ? String(Math.round(n)) : n.toLocaleString(locale, { maximumFractionDigits: 1 });
  return `${value} ${units[i]}`;
}

function refreshAutoBackupControls() {
  const body = $('cfg-autobackup-body');
  const enabled = !!($('cfg-autobackup-enabled') && $('cfg-autobackup-enabled').checked);
  if (body) body.hidden = !enabled;
  if (enabled) {
    refreshAutoBackupDir();
    refreshAutoBackupList();
  }
  if (configSearchState.active) refreshConfigSearch();
}

async function refreshAutoBackupDir() {
  const el = $('cfg-autobackup-path');
  if (!el || !isElectron || !window.electronAPI || !window.electronAPI.autoBackupDir) return;
  try {
    const res = await window.electronAPI.autoBackupDir();
    if (!res || !res.ok) return;
    const t = backupUiText();
    el.textContent = res.custom ? res.dir : (t.cfg_autobackup_location_default);
    setCyberTooltip(el, res.dir);
    const resetBtn = $('cfg-autobackup-reset');
    if (resetBtn) resetBtn.hidden = !res.custom;
  } catch (_) { /* keep the current label */ }
}

async function refreshAutoBackupList() {
  const listEl = $('cfg-autobackup-list');
  const emptyEl = $('cfg-autobackup-empty');
  const statusEl = $('cfg-autobackup-status');
  if (!listEl || !isElectron || !window.electronAPI || !window.electronAPI.autoBackupList) return;
  const t = backupUiText();
  try {
    const res = await window.electronAPI.autoBackupList();
    if (!res || !res.ok) {
      showToast(t.toast_autobackup_list_error, 'error');
      return;
    }
    const items = Array.isArray(res.backups) ? res.backups : [];
    listEl.innerHTML = '';
    items.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'cfg-backup-item';

      const meta = document.createElement('div');
      meta.className = 'cfg-backup-meta';
      const name = document.createElement('div');
      name.className = 'cfg-backup-name';
      name.textContent = item.filename;
      const sub = document.createElement('div');
      sub.className = 'cfg-backup-sub';
      const parts = [formatBackupTimestamp(item.timestamp), formatBackupBytes(item.sizeBytes)];
      if (item.valid === false) parts.push(t.cfg_autobackup_corrupt);
      sub.textContent = parts.join(' · ');
      meta.append(name, sub);

      const actions = document.createElement('div');
      actions.className = 'cfg-backup-item-actions';
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'top-btn config-backup-btn';
      restoreBtn.textContent = t.cfg_autobackup_restore;
      restoreBtn.disabled = item.valid === false;
      restoreBtn.addEventListener('click', () => requestRestoreAutoBackup(item));
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'top-btn config-backup-btn';
      delBtn.textContent = t.cfg_autobackup_delete;
      delBtn.addEventListener('click', () => requestDeleteAutoBackup(item));
      actions.append(restoreBtn, delBtn);

      row.append(meta, actions);
      listEl.appendChild(row);
    });

    if (emptyEl) emptyEl.hidden = items.length > 0;

    if (statusEl) {
      const latest = items.length ? formatBackupTimestamp(items[0].timestamp) : '';
      const summary = CVI18n.t('cfg_autobackup_status_count', {
        count: res.count != null ? res.count : items.length,
        size: formatBackupBytes(res.totalBytes != null ? res.totalBytes : 0)
      });
      statusEl.textContent = items.length
        ? `${(t.cfg_autobackup_status_last).replace('{time}', latest)} · ${summary}`
        : (t.cfg_autobackup_status_never);
    }
  } catch (err) {
    console.error('Error loading auto backups:', err);
    showToast(t.toast_autobackup_list_error, 'error');
  }
}

async function runAutoBackupNow() {
  if (!isElectron || !window.electronAPI || !window.electronAPI.autoBackupRun) return;
  const btn = $('cfg-autobackup-run');
  const t = backupUiText();
  if (btn) btn.disabled = true;
  try {
    const res = await window.electronAPI.autoBackupRun();
    if (!res || !res.ok) {
      showToast(t.toast_autobackup_error, 'error');
      return;
    }
    showToast(t.toast_autobackup_created, 'success');
    await refreshAutoBackupList();
  } catch (err) {
    console.error('Error running auto backup:', err);
    showToast(t.toast_autobackup_error, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function pickAutoBackupFolder() {
  if (!isElectron || !window.electronAPI || !window.electronAPI.autoBackupPickFolder) return;
  const t = backupUiText();
  try {
    const res = await window.electronAPI.autoBackupPickFolder();
    if (!res || res.canceled) return;
    if (!res.ok) {
      showToast(t.toast_autobackup_error, 'error');
      return;
    }
    const app = ensureAppSettings();
    app.autoBackup = { ...currentAutoBackupSettings(), customPath: res.path };
    persistAppSettings();
    saveConfigSettings({ toast: false, silent: true });
    await refreshAutoBackupDir();
    await refreshAutoBackupList();
  } catch (err) {
    console.error('Error picking backup folder:', err);
    showToast(t.toast_autobackup_error, 'error');
  }
}

function resetAutoBackupFolder() {
  const app = ensureAppSettings();
  app.autoBackup = { ...currentAutoBackupSettings(), customPath: '' };
  persistAppSettings();
  saveConfigSettings({ toast: false, silent: true });
  refreshAutoBackupDir();
  refreshAutoBackupList();
}

async function openAutoBackupFolder() {
  if (!isElectron || !window.electronAPI || !window.electronAPI.autoBackupOpenFolder) return;
  const t = backupUiText();
  try {
    const res = await window.electronAPI.autoBackupOpenFolder();
    if (!res || !res.ok) {
      showToast(t.toast_autobackup_folder_error, 'error');
    }
  } catch (err) {
    console.error('Error opening backup folder:', err);
    showToast(t.toast_autobackup_folder_error, 'error');
  }
}

function requestRestoreAutoBackup(item) {
  if (!isElectron || !window.electronAPI || !window.electronAPI.autoBackupRestore) return;
  const t = backupUiText();
  showCyberConfirm({
    title: t.cfg_autobackup_restore_confirm_title,
    message: t.cfg_autobackup_restore_confirm_message,
    detail: t.cfg_autobackup_restore_confirm_detail,
    danger: false,
    onConfirm: async () => {
      try {
        const res = await window.electronAPI.autoBackupRestore(item.filePath);
        if (!res || res.canceled) return;
        if (!res.ok) {
          const msg = res.error === 'SAFETY_BACKUP_FAILED'
            ? (t.toast_autobackup_error)
            : (t.toast_autobackup_restore_error);
          showToast(msg, 'error');
          return;
        }
        await applyImportedBackup(res);
        await refreshAutoBackupList();
      } catch (err) {
        console.error('Error restoring auto backup:', err);
        showToast(t.toast_autobackup_restore_error, 'error');
      }
    }
  });
}

function requestDeleteAutoBackup(item) {
  if (!isElectron || !window.electronAPI || !window.electronAPI.autoBackupDelete) return;
  const t = backupUiText();
  showCyberConfirm({
    title: t.cfg_autobackup_delete_confirm_title,
    message: t.cfg_autobackup_delete_confirm_message,
    detail: t.cfg_autobackup_delete_confirm_detail,
    danger: true,
    onConfirm: async () => {
      try {
        const res = await window.electronAPI.autoBackupDelete(item.filePath);
        if (!res || !res.ok) {
          showToast(t.toast_autobackup_delete_error, 'error');
          return;
        }
        showToast(t.toast_autobackup_deleted, 'info');
        await refreshAutoBackupList();
      } catch (err) {
        console.error('Error deleting auto backup:', err);
        showToast(t.toast_autobackup_delete_error, 'error');
      }
    }
  });
}

const autoBackupEnabledToggle = $('cfg-autobackup-enabled');
if (autoBackupEnabledToggle) {
  autoBackupEnabledToggle.addEventListener('change', () => {
    refreshAutoBackupControls();
  });
}
const autoBackupRunBtn = $('cfg-autobackup-run');
if (autoBackupRunBtn) {
  autoBackupRunBtn.addEventListener('click', () => { runAutoBackupNow(); });
}
const autoBackupBrowseBtn = $('cfg-autobackup-browse');
if (autoBackupBrowseBtn) {
  autoBackupBrowseBtn.addEventListener('click', () => { pickAutoBackupFolder(); });
}
const autoBackupOpenBtn = $('cfg-autobackup-open');
if (autoBackupOpenBtn) {
  autoBackupOpenBtn.addEventListener('click', () => { openAutoBackupFolder(); });
}
const autoBackupResetBtn = $('cfg-autobackup-reset');
if (autoBackupResetBtn) {
  autoBackupResetBtn.addEventListener('click', () => { resetAutoBackupFolder(); });
}

function clearRecentHistory() {
  const t = backupUiText();
  showCyberConfirm({
    title: t.cfg_recent_data_confirm_title,
    message: t.cfg_recent_data_confirm_message,
    detail: t.cfg_recent_data_confirm_detail,
    danger: false,
    onConfirm: () => {
      const app = ensureAppSettings();
      app.recentFiles = [];
      app.recentFolders = [];
      app.recentLabels = {};
      persistAppSettings();
      renderWelcomeRecents();
      showToast(t.toast_recent_history_cleared, 'info');
    }
  });
}

function requestClearThumbnailCache() {
  if (!isElectron || !window.electronAPI || !window.electronAPI.clearThumbnailCache) return;
  if ($('cfg-clear-thumbnail-cache').disabled) return;
  const t = backupUiText();
  showCyberConfirm({
    title: t.cfg_cache_confirm_title,
    message: t.cfg_cache_confirm_message,
    detail: t.cfg_cache_confirm_detail,
    danger: false,
    onConfirm: async () => {
      const button = $('cfg-clear-thumbnail-cache');
      button.disabled = true;
      try {
        const result = await window.electronAPI.clearThumbnailCache();
        if (!result || !result.ok) {
          showToast(t.toast_cache_clear_error, 'error');
          return;
        }
        resetRecentThumbnailCache();
        showToast(t.toast_cache_cleared, 'success');
      } catch (err) {
        console.error('Error clearing thumbnail cache:', err);
        showToast(t.toast_cache_clear_error, 'error');
      } finally {
        await cacheStatsPending.get('cfg-thumbnail-cache-size');
        await refreshThumbnailCacheStats();
        button.disabled = false;
      }
    }
  });
}

function renderCacheSizes() {
  for (const id of ['cfg-waveform-cache-size', 'cfg-thumbnail-cache-size']) {
    const output = $(id);
    if (!output) continue;
    const kind = id.includes('thumbnail') ? 'thumbnail' : 'waveform';
    const control = $('cfg-' + kind + '-cache-limit');
    const limitMiB = Number(control?.value) || (kind === 'thumbnail' ? 200 : 16);
    const percent = Math.max(0, Number(output.dataset.bytes) / (limitMiB * 1024 * 1024) * 100);
    const bar = $('cfg-' + kind + '-cache-usage');
    const label = output.dataset.bytes !== undefined
      ? CVI18n.t('cfg_cache_usage', { used: formatBytes(Number(output.dataset.bytes)), limit: control?.selectedOptions[0]?.textContent || formatBytes(limitMiB*1024*1024), percent: CVI18n.formatNumber(percent, {maximumFractionDigits:1}) })
      : CVI18n.t(output.dataset.failed === 'true' ? 'cfg_waveform_cache_unavailable' : 'cfg_waveform_cache_loading');
    if (output.textContent !== label) output.textContent = label;
    if (bar) {
      bar.hidden = output.dataset.bytes === undefined;
      bar.value = Math.min(100, percent || 0);
      bar.dataset.usageLevel = percent >= 95 ? 'critical' : percent >= 80 ? 'warning' : 'normal';
      bar.setAttribute('aria-valuetext', label);
    }
  }
}

const cacheStatsPending = new Map();
for (const kind of ['thumbnail', 'waveform']) {
  $('cfg-' + kind + '-cache-limit').addEventListener('change', renderCacheSizes);
}
function refreshCacheStats(id, request) {
  const output = $(id);
  if (!output || !request) return Promise.resolve();
  if (cacheStatsPending.has(id)) return cacheStatsPending.get(id);
  const pending = (async () => {
    try {
      const result = await request();
      if (!result?.ok) throw new Error('Cache size unavailable');
      output.dataset.bytes = String(result.bytes);
      delete output.dataset.failed;
    } catch (error) {
      console.warn('Cache size unavailable:', id, error.message);
      delete output.dataset.bytes; output.dataset.failed = 'true';
    }
  })().finally(() => { cacheStatsPending.delete(id); renderCacheSizes(); });
  cacheStatsPending.set(id, pending);
  return pending;
}

function refreshWaveformCacheStats() {
  return refreshCacheStats('cfg-waveform-cache-size', window.electronAPI?.waveformCacheStats);
}

function refreshThumbnailCacheStats() {
  return refreshCacheStats('cfg-thumbnail-cache-size', window.electronAPI?.thumbnailCacheStats);
}

function requestClearWaveformCache() {
  if (!window.electronAPI?.clearWaveformCache || $('cfg-clear-waveform-cache').disabled) return;
  showCyberConfirm({
    title: CVI18n.t('cfg_waveform_cache_confirm_title'),
    message: CVI18n.t('cfg_waveform_cache_confirm_message'),
    detail: CVI18n.t('cfg_waveform_cache_confirm_detail'),
    danger: false, icon: 'trash',
    onConfirm: async () => {
      const button = $('cfg-clear-waveform-cache');
      button.disabled = true;
      try {
        const result = await window.electronAPI.clearWaveformCache();
        if (!result?.ok) throw new Error('Waveform cache clear failed');
        showToast(CVI18n.t('toast_waveform_cache_cleared'), 'success');
      } catch (error) {
        console.error('Waveform cache clear failed:', error.message);
        showToast(CVI18n.t('toast_waveform_cache_clear_error'), 'error');
      } finally {
        await cacheStatsPending.get('cfg-waveform-cache-size');
        await refreshWaveformCacheStats();
        button.disabled = false;
      }
    }
  });
}

$('cfg-clear-waveform-cache').addEventListener('click', requestClearWaveformCache);
setInterval(() => {
  if ($('modal-config').classList.contains('active') &&
      document.querySelector('[data-config-panel="backup"].active')) {
    if (!$('cfg-clear-waveform-cache').disabled) void refreshWaveformCacheStats();
    if (!$('cfg-clear-thumbnail-cache').disabled) void refreshThumbnailCacheStats();
  }
}, 2000);

const exportSettingsBtn = $('cfg-export-settings');
if (exportSettingsBtn) {
  exportSettingsBtn.addEventListener('click', () => { exportSettingsBackup(); });
}
const importSettingsBtn = $('cfg-import-settings');
if (importSettingsBtn) {
  importSettingsBtn.addEventListener('click', () => { requestImportSettingsBackup(); });
}
const openDataFolderBtn = $('cfg-open-data-folder');
if (openDataFolderBtn) {
  openDataFolderBtn.addEventListener('click', () => { openDataFolder(); });
}
const clearThumbnailCacheBtn = $('cfg-clear-thumbnail-cache');
if (clearThumbnailCacheBtn) {
  clearThumbnailCacheBtn.addEventListener('click', () => { requestClearThumbnailCache(); });
}
const clearRecentHistoryBtn = $('cfg-clear-recent-history');
if (clearRecentHistoryBtn) {
  clearRecentHistoryBtn.addEventListener('click', () => { clearRecentHistory(); });
}
const clearRecentImagesBtn = $('cfg-clear-recent-images');
if (clearRecentImagesBtn) {
  clearRecentImagesBtn.addEventListener('click', () => { clearRecentFiles(); });
}

// ── Global toggle hotkey capture (accelerator format, e.g. "Alt+Shift+V") ──
(function () {
  const input = $('cfg-hotkey');
  const clearBtn = $('cfg-hotkey-clear');
  if (!input || !clearBtn) return;
  let capturing = false;

  // Translation keys for the capture placeholder hint.
  function tCapture() {
    const pack = CVI18n.pack();
    return pack.toggle_hotkey_press;
  }

  function tDisabled() {
    const pack = CVI18n.pack();
    return pack.toggle_hotkey_disabled;
  }

  // Placeholder reflects the state: a value hides it, "disabled" reads as the
  // CyberNotes-style Disabled marker, and capture mode asks for the keys.
  function syncHotkeyPlaceholder() {
    input.placeholder = input.value ? DEFAULT_HOTKEY : tDisabled();
    input.classList.toggle('is-disabled-hotkey', !input.value);
  }

  function setCapturing(on) {
    capturing = on;
    input.classList.toggle('capturing', on);
    if (on && !input.value) {
      input.placeholder = tCapture();
    } else if (!on) {
      syncHotkeyPlaceholder();
    }
  }

  // Click → enter capture mode (don't focus the readonly input itself).
  input.addEventListener('click', () => setCapturing(true));
  // Clicking elsewhere exits capture mode.
  document.addEventListener('pointerdown', (e) => {
    if (!capturing) return;
    if (e.target !== input && !input.contains(e.target) && e.target !== clearBtn) setCapturing(false);
  });

  input.addEventListener('keydown', (e) => {
    if (!capturing) return;
    e.preventDefault();
    e.stopPropagation();
    // Esc cancels capture without changing the value.
    if (e.key === 'Escape') { setCapturing(false); return; }
    // Backspace clears the current binding.
    if (e.key === 'Backspace' || e.key === 'Delete') {
      input.value = '';
      setCapturing(false);
      syncHotkeyPlaceholder();
      scheduleConfigAutosave({ immediate: true });
      return;
    }
    // Ignore bare modifier presses — wait for a real key + modifiers.
    const modKeys = ['Control', 'Alt', 'Shift', 'Meta', 'OS'];
    if (modKeys.includes(e.key)) return;

    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Meta');
    // Normalize the base key (letters uppercase, digits as-is).
    let key = e.key;
    if (key.length === 1) key = key.toUpperCase();
    const parts = mods.concat(key);
    const acc = parts.join('+');
    input.value = acc;
    setCapturing(false);
    syncHotkeyPlaceholder();
    scheduleConfigAutosave({ immediate: true });
  });

  clearBtn.addEventListener('click', () => {
    input.value = '';
    setCapturing(false);
    scheduleConfigAutosave({ immediate: true });
  });

  // Restore the factory binding. Note Limpiar does NOT do this: an empty value
  // means "disabled by design" (no global shortcut at all).
  const restoreBtn = $('cfg-hotkey-restore');
  if (restoreBtn) {
    restoreBtn.addEventListener('click', () => {
      input.value = DEFAULT_HOTKEY;
      setCapturing(false);
      scheduleConfigAutosave({ immediate: true });
    });
  }
})();

function applySettings() {
  const s = state.settings.app;
  s.accentColor = normalizeAccentColor(s.accentColor);
  window.CVAudioEqualizer.applySettings(s.audioEqualizer);
  window.CVAudioVisuals.applySettings(s.audioVisualizer);

  // Appearance theme (CyberViewer / gray / light) + accent. Gray accepts the
  // chosen accent tint too; Silver keeps it monochrome.
  applyAppearanceTheme(s.appearanceTheme, s.accentColor);

  // Visibility. The panel can also be opened per tab or automatically when a
  // folder opens, so re-applying an unchanged preference after any settings
  // save (a theme switch, for example) must not close what the user has open.
  // Only a real change of the stored preference moves the panel.
  const sidebarPreference = !!s.sidebarOpen;
  if (sidebarPreference !== appliedSidebarPreference) {
    appliedSidebarPreference = sidebarPreference;
    state.sidebarOpen = sidebarPreference;
    document.body.classList.toggle('sidebar-open', state.sidebarOpen);
    const arrow = $('sidebar-handle-arrow');
    if (arrow) arrow.textContent = state.sidebarOpen ? '◂' : '▸';
  }
  if (s.preferredDisplayId) $('cfg-monitor').value = s.preferredDisplayId;
  const handle = $('sidebar-handle');
  if (handle) handle.style.left = '';
  syncSidebarHandleTooltip();
  // Action bar (default open)
  state.toolbarOpen = s.toolbarOpen !== false;
  document.body.classList.toggle('toolbar-collapsed', !state.toolbarOpen);
  syncToolbarHandle();
  // Statusbar: user preference, but empty-state CSS hides it regardless
  if (s.statusbarVisible) {
    $('statusbar').style.display = '';
  } else {
    $('statusbar').style.display = 'none';
  }
  document.body.classList.toggle('statusbar-visible', !!s.statusbarVisible);

  // This is intentionally a new preference: an old hidden hint row must not
  // hide the newly discoverable shortcut-guide button.
  const shortcutsButton = $('btn-shortcuts');
  const showShortcutsButton = s.showShortcutGuide !== false;
  if (shortcutsButton) shortcutsButton.classList.toggle('hidden', !showShortcutsButton);
  if (!showShortcutsButton) setShortcutsPopoverOpen(false);

  // Disable all tooltips (user setting)
  document.body.classList.toggle("no-tooltips", !!s.disableTooltips);

  // Transparency / alpha checkerboard behind transparent pixels
  applyAlphaBackground(s.alphaBackground);
  applyModalOverlayOpacity(s.modalOverlayOpacity);
  applyImageOutline(s.imageOutline);
  applySubtitleAppearance(s);

  // Animated GIF playback
  syncGifAnimationSetting();

  // Compact sidebar cards (captions hidden, shorter previews)
  applyCompactThumbs(s.compactSidebarCards === true);

  // Folder sort order: apply a changed preference to the open folder. Config
  // autosave, backup import and factory reset all pass through here.
  const folderSort = folderSortPrefs();
  const folderSortStamp = `${folderSort.key}:${folderSort.dir}`;
  if (folderSortStamp !== appliedFolderSort) {
    appliedFolderSort = folderSortStamp;
    applyFolderSort();
  }

  // Language: the runtime owns resolution ('auto' follows the system) and every
  // module reads its active code from there.
  const lang = CVI18n.setLanguage(s.language);
  updateLanguage(lang);
  // The Home recents panel is optional and its labels are localized, so it
  // redraws after the language is applied.
  renderWelcomeRecents();
  syncEmptyState();
  if (typeof syncGhostCloseTooltip === 'function') syncGhostCloseTooltip();
  if (typeof updateSlideshowUI === 'function' && state.slideshowActive) updateSlideshowUI();
  // Filename/banner visibility depends on the per-element toggles; re-arm
  // HUD so changing "Show Filename"/"Auto-hide" applies without a mousemove.
  if (typeof resetHudTimer === 'function') resetHudTimer();
}

/** Normalize alpha background mode setting. */
function normalizeAlphaBackground(value) {
  if (value === 'auto' || value === 'checker-light' || value === 'solid' || value === 'checker-dark') return value;
  return 'auto';
}

/** Resolve the auto alpha background mode against the active theme. */
function resolveAlphaBackground(mode) {
  if (mode !== 'auto') return mode;
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'checker-light' : 'checker-dark';
}
/** Normalize double-click action setting. */
function normalizeDblClickAction(value) {
  if (value === 'fullscreen' || value === 'toggle-zoom' || value === 'fit' || value === 'original' || value === 'none') return value;
  return 'fullscreen';
}

/** Keep zoom across navigation ('keep') or reset to the selected view mode ('reset'). */
function normalizeNavZoomMode(value) {
  return value === 'keep' ? 'keep' : 'reset';
}

/** Apply body data attribute for CSS alpha grid. */
function applyAlphaBackground(value) {
  const mode = normalizeAlphaBackground(value);
  document.body.setAttribute('data-alpha-bg', resolveAlphaBackground(mode));
  if (state.settings && state.settings.app) {
    state.settings.app.alphaBackground = mode;
  }
}

/** Apply body data attribute for the optional image outline. */
function applyImageOutline(value) {
  const enabled = value === true;
  document.body.setAttribute('data-image-outline', enabled ? 'on' : 'off');
  if (state.settings && state.settings.app) {
    state.settings.app.imageOutline = enabled;
  }
}

const SUBTITLE_TEXT_COLORS = {
  white: '#ffffff',
  yellow: '#ffe45c',
  cyan: '#7fe7ff'
};

function normalizeSubtitleTextSize(value) {
  if (value === 'small' || value === 'medium' || value === 'large' || value === 'xlarge') return value;
  return 'medium';
}

function normalizeSubtitleTextColor(value) {
  if (value === 'white' || value === 'yellow' || value === 'cyan') return value;
  return 'white';
}

function normalizeSubtitleBackgroundOpacity(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 72;
  return Math.max(0, Math.min(100, Math.round(number)));
}

/** Apply the subtitle overlay appearance tokens read by #main-video::cue. */
function applySubtitleAppearance(settings) {
  const base = state.settings && state.settings.app ? state.settings.app : {};
  const source = settings || base;
  const size = normalizeSubtitleTextSize(source.subtitleTextSize ?? base.subtitleTextSize);
  const color = normalizeSubtitleTextColor(source.subtitleTextColor ?? base.subtitleTextColor);
  const opacity = normalizeSubtitleBackgroundOpacity(
    source.subtitleBackgroundOpacity ?? base.subtitleBackgroundOpacity
  );
  const root = document.documentElement;
  root.setAttribute('data-subtitle-size', size);
  root.setAttribute('data-subtitle-color', color);
  let style = document.getElementById('cv-subtitle-appearance');
  if (!style && document.head) {
    style = document.createElement('style');
    style.id = 'cv-subtitle-appearance';
    document.head.appendChild(style);
  }
  if (style) {
    // Chromium rejects var() inside ::cue, so the colour and background are
    // written as concrete values into a dedicated rule.
    const rule = `#main-video::cue { background: rgba(0, 0, 0, ${opacity / 100}); color: ${SUBTITLE_TEXT_COLORS[color]}; }`;
    if (style.textContent !== rule) style.textContent = rule;
  }
  if (state.settings && state.settings.app) {
    state.settings.app.subtitleTextSize = size;
    state.settings.app.subtitleTextColor = color;
    state.settings.app.subtitleBackgroundOpacity = opacity;
  }
}

/** Toggle alpha grid on/off from the View menu (checker ↔ solid). */
function toggleAlphaBackground() {
  const cur = normalizeAlphaBackground(
    state.settings && state.settings.app && state.settings.app.alphaBackground
  );
  // If light is selected, treat "off" as solid and "on" restore as light
  const next = cur === 'solid'
    ? (state._lastAlphaBg && state._lastAlphaBg !== 'solid' ? state._lastAlphaBg : 'auto')
    : (state._lastAlphaBg = cur, 'solid');
  applyAlphaBackground(next);
  if (isElectron) window.electronAPI.saveSettings(state.settings.app);
}



// ── ELECTRON WINDOW CONTROLS ──


/** Hide CSS :hover tooltips (e.g. stuck after minimize/restore). */
function suppressTooltips() {
  document.body.classList.add('suppress-tooltips');
  // Blur focused chrome so :hover can clear on next interaction
  const ae = document.activeElement;
  if (ae && typeof ae.blur === 'function' && ae !== document.body) {
    try { ae.blur(); } catch (_) { /* ignore */ }
  }
}
function releaseTooltipsOnNextPointer() {
  if (!document.body.classList.contains('suppress-tooltips')) return;
  const unlock = () => {
    if (restorePointerPending) return;
    document.body.classList.remove('suppress-tooltips');
    window.removeEventListener('pointermove', unlock, true);
    window.removeEventListener('pointerdown', unlock, true);
  };
  window.addEventListener('pointermove', unlock, true);
  window.addEventListener('pointerdown', unlock, true);
}

let restorePointerPoll = null;
let restorePointerAnchor = null;
let restorePointerGeneration = 0;
// The guard exists to ignore the phantom hover Chromium leaves behind after a
// restore. A pointer that never moves must not keep every tooltip dead for the
// rest of the session, so it expires on its own.
let restorePointerDeadline = 0;
const RESTORE_POINTER_MAX_MS = 5000;

function updateRestorePointerGuard(pointer) {
  if (!restorePointerPending || !restorePointerAnchor || !pointer) return;
  if (Math.abs(pointer.screenX - restorePointerAnchor.screenX) < 2 &&
      Math.abs(pointer.screenY - restorePointerAnchor.screenY) < 2) {
    if (Date.now() >= restorePointerDeadline) endRestorePointerGuard();
    return;
  }
  endRestorePointerGuard();
}

function endRestorePointerGuard() {
  restorePointerPending = false;
  clearInterval(restorePointerPoll);
  restorePointerPoll = null;
  restorePointerAnchor = null;
  restorePointerDeadline = 0;
  document.body.classList.remove('restore-pointer-pending', 'suppress-tooltips');
}

function failRestorePointerGuard(error) {
  console.error('Restore pointer check failed:', error);
  restorePointerAnchor = null;
  endRestorePointerGuard();
  releaseTooltipsOnNextPointer();
}

async function beginRestorePointerGuard() {
  const generation = ++restorePointerGeneration;
  clearInterval(restorePointerPoll);
  restorePointerPoll = null;
  restorePointerAnchor = null;
  restorePointerPending = true;
  restorePointerDeadline = Date.now() + RESTORE_POINTER_MAX_MS;
  ttHide();
  suppressTooltips();
  document.body.classList.add('restore-pointer-pending');
  ttRestoreSuppressUntil = Date.now() + 450;
  try {
    const anchor = await window.electronAPI.getPointerInWindow();
    if (generation !== restorePointerGeneration) return;
    if (!Number.isFinite(anchor?.screenX) || !Number.isFinite(anchor?.screenY)) throw new Error('Pointer position unavailable');
    restorePointerAnchor = anchor;
    restorePointerPoll = setInterval(async () => {
      try {
        const pointer = await window.electronAPI.getPointerInWindow();
        if (generation === restorePointerGeneration) updateRestorePointerGuard(pointer);
      } catch (error) {
        if (generation === restorePointerGeneration) failRestorePointerGuard(error);
      }
    }, 80);
  } catch (error) {
    if (generation === restorePointerGeneration) failRestorePointerGuard(error);
  }
}

if (isElectron) {
  $('win-min').addEventListener('click', () => {
    suppressTooltips();
    window.electronAPI.minimize();
  });
  $('win-max').addEventListener('click', () => window.electronAPI.maximize());
  $('win-close').addEventListener('click', () => window.electronAPI.close());
  // X in fullscreen: leave immersive mode only — never stop presentation (window hybrid)
  $('ghost-close').addEventListener('click', () => {
    if (!state.isGhost) return;
    applyImmersiveFullscreen(false);
    if (state.slideshowActive) {
      const t = CVI18n.pack();
      if (typeof showToast === 'function') {
        showToast(t.toast_slideshow_window, 'info', 900);
      }
    }
  });

  window.addEventListener('blur', suppressTooltips);
  window.addEventListener('focus', releaseTooltipsOnNextPointer);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suppressTooltips();
    else releaseTooltipsOnNextPointer();
  });

  // Modern maximize (arrows out) and restore (arrows in) icons
  const WIN_MAX_ICO = '<svg class="win-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  const WIN_RESTORE_ICO = '<svg class="win-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="10" y1="14" x2="3" y2="21"/></svg>';

  window.electronAPI.onWinState(winState => {
    const btn = $('win-max');
    const minBtn = $('win-min');
    const t = CVI18n.pack();
    // Avoid native title tooltips (they can stick after minimize/restore)
    if (winState === 'maximized') {
      document.body.classList.add('window-maximized');
      btn.classList.add('maximized');
      btn.innerHTML = WIN_RESTORE_ICO;
      // Tooltip card text and gesture badge: Windows restores with Win+Down.
      btn.dataset.tooltip = t.menu_restore;
      btn.dataset.tooltipKbd = 'Win+↓';
      // Win+Down restores, so Minimize has no shortcut to advertise.
      delete minBtn.dataset.tooltipKbd;
    } else {
      document.body.classList.remove('window-maximized');
      btn.classList.remove('maximized');
      btn.innerHTML = WIN_MAX_ICO;
      btn.dataset.tooltip = t.maximize;
      btn.dataset.tooltipKbd = 'Win+↑';
      minBtn.dataset.tooltipKbd = 'Win+↓';
    }
    suppressTooltips();
    releaseTooltipsOnNextPointer();
  });

  // Keep immersive UI in sync if OS fullscreen ends/starts externally
  if (typeof window.electronAPI.onFullscreenChanged === 'function') {
    window.electronAPI.onFullscreenChanged((isFs) => {
      // skipOs: main already changed exclusive fullscreen state
      applyImmersiveFullscreen(isFs, { skipOs: true });
    });
  }

  if (typeof window.electronAPI.onWindowBlur === 'function') {
    window.electronAPI.onWindowBlur(hideInterfaceMenus);
  }

  // On restore Chromium can keep the minimizing button hovered until the
  // physical pointer moves, regardless of synthetic mouseover events.
  if (typeof window.electronAPI.onWindowRestore === 'function') {
    window.electronAPI.onWindowRestore(() => {
      window.CVWorkspace.resume();
      void beginRestorePointerGuard();
    });
  }

  window.electronAPI.onOpenFile(async (filePath) => {
    hideInterfaceMenus();
    const paths = Array.isArray(filePath) ? filePath : filePath ? [filePath] : [];
    for (const item of paths) pushRecentFile(item);
    if (paths.length) await window.CVWorkspace.openFiles(paths.map(item => ({ path: item, name: fileNameFromPath(item), size: 0 })));
  });

  window.electronAPI.onOpenSettings(() => {
    openConfig();
  });

  if (typeof window.electronAPI.onRecentFilesCleared === 'function') {
    window.electronAPI.onRecentFilesCleared(() => {
      const app = ensureAppSettings();
      app.recentFiles = [];
      app.recentLabels = {};
      renderWelcomeRecents();
      if (typeof showToast === 'function') {
        showToast(CVI18n.t('toast_recent_cleared'), 'info');
      }
    });
  }

  // Load settings from Electron
  window.electronAPI.getSettings().then(async s => {
    if (s && s.app) {
      state.settings.app = { ...state.settings.app, ...s.app };
      // Older builds kept the active visual style only in localStorage. Move
      // that preference into the app settings once, then let the sanitizer and
      // backup path own it.
      if (!s.app.audioVisualizer && adoptLegacyVisualizerStyle()) persistAppSettings();
      const storedAccent = state.settings.app.accentColor;
      const canonicalAccent = normalizeAccentColor(storedAccent);
      if (canonicalAccent !== storedAccent) {
        state.settings.app.accentColor = canonicalAccent;
        if (typeof storedAccent === 'string' && storedAccent !== '') persistAppSettings();
      }
      if (state.settings.app.checkUpdatesOnStartup === undefined) {
        state.settings.app.checkUpdatesOnStartup = state.settings.app.manualUpdateOnly === undefined
          ? true
          : !state.settings.app.manualUpdateOnly;
      }
      if (!Array.isArray(state.settings.app.recentFiles)) {
        state.settings.app.recentFiles = [];
      }
      if (!Array.isArray(state.settings.app.recentFolders)) {
        state.settings.app.recentFolders = [];
      }
      if (!state.settings.app.recentLabels || typeof state.settings.app.recentLabels !== 'object' ||
          Array.isArray(state.settings.app.recentLabels)) {
        state.settings.app.recentLabels = {};
      }
      applySettings();
      await window.CVWorkspace.restore();
      scheduleInitialTrayPinReminder();
      if (shouldAutoOpenOnboarding()) {
        openOnboarding({ replay: false });
      }
      // Read any update already detected by the main process.
      if (window.electronAPI.getUpdateStatus) {
        window.electronAPI.getUpdateStatus().then((status) => {
          if (status && window.__cvApplyUpdateStatus) {
            window.__cvApplyUpdateStatus(status);
          }
        }).catch(() => {});
      }
    }
  }).catch(err => { console.error('Error cargando settings:', err); window.CVWorkspace.restore(); });
} else {
  // Modo browser
  adoptLegacyVisualizerStyle();
  applySettings();
  window.CVWorkspace.restore();
}

// ── HUD SYNC ──
function syncRotationPendingState(pending) {
  document.body.classList.toggle('rotation-pending', pending);
  const allowed = new Set(['btn-rot-l', 'btn-rot-r', 'btn-commit', 'btn-discard', 'btn-history-undo', 'btn-history-redo']);
  document.querySelectorAll('#kbd-hint button, #nav-container button, #sidebar-controls button, #btn-menu, #btn-config, #btn-shortcuts, #titlebar-update-btn, #btn-toggle-favs').forEach((el) => {
    if (allowed.has(el.id)) return;
    if (pending) {
      if (!el.dataset.rotationWasDisabled) el.dataset.rotationWasDisabled = el.disabled ? '1' : '0';
      el.disabled = true;
      el.classList.add('is-disabled');
      el.setAttribute('aria-disabled', 'true');
    } else if (el.dataset.rotationWasDisabled) {
      el.disabled = el.dataset.rotationWasDisabled === '1';
      delete el.dataset.rotationWasDisabled;
      el.classList.remove('is-disabled');
      if (!el.disabled) el.removeAttribute('aria-disabled');
    }
  });
  const bar = $('pending-actions');
  if (bar) {
    bar.hidden = !pending;
    bar.classList.toggle('visible', pending);
  }
  const cluster = $('edit-cluster');
  if (cluster) cluster.classList.toggle('has-pending', pending);
  const commit = $('btn-commit');
  const discard = $('btn-discard');
  const copy = $('rotation-copy');
  if (copy) {
    copy.disabled = !!window.CVWorkspace.busy;
    if (!pending) copy.checked = false;
  }
  if (commit) {
    commit.disabled = !!window.CVWorkspace.busy;
    commit.classList.toggle('active', pending);
  }
  if (discard) discard.disabled = !!window.CVWorkspace.busy;
  if (pending) ttHide();
  const menu = $('main-menu');
  if (menu) menu.classList.toggle('rotation-pending', pending);
}

function updateHUDStates() {
  const rotL = $('btn-rot-l');
  const rotR = $('btn-rot-r');
  const crop = $('btn-crop');
  const fsBtn = $('btn-fs-hud');

  // A pasted image has no folder, so the sidebar cannot scan or list
  // anything for this tab: the toggle is hidden for its lifetime.
  const cur = state.images[state.current];
  document.body.classList.toggle('current-unsaved', !!(cur && !cur.file.path));

  const pendingRotation = isRotationPreviewPending();
  syncRotationPendingState(pendingRotation);
  const historyStatus = window.CVWorkspace.history.status(activeImageHistoryTab());
  const historyDisabled = !cur || window.CVFormats.isPlayable(cur) ||
    document.body.classList.contains('image-error');
  const undo = $('btn-history-undo');
  const redo = $('btn-history-redo');
  if (undo) {
    undo.disabled = historyDisabled || !historyStatus.canUndo;
    undo.classList.toggle('is-disabled', undo.disabled);
    undo.setAttribute('aria-disabled', String(undo.disabled));
  }
  if (redo) {
    redo.disabled = historyDisabled || !historyStatus.canRedo;
    redo.classList.toggle('is-disabled', redo.disabled);
    redo.setAttribute('aria-disabled', String(redo.disabled));
  }
  if (pendingRotation) {
    if (rotL) rotL.classList.add('active');
    if (rotR) rotR.classList.add('active');
  } else {
    if (rotL) rotL.classList.remove('active');
    if (rotR) rotR.classList.remove('active');
  }

  // RECORTE
  if (state.isCropping) {
    if (crop) crop.classList.add('active');
  } else {
    if (crop) crop.classList.remove('active');
  }

  // FULLSCREEN
  if (state.isGhost) {
    if (fsBtn) fsBtn.classList.add('active');
  } else {
    if (fsBtn) fsBtn.classList.remove('active');
  }

  // VIEW MODE (1:1 / Fit-Window): mirror the selected view like the fullscreen button
  syncViewModeButtons();

  // Crop mode: despeja el chrome (barra + statusbar) mientras se recorta.
  // Se sincroniza aqui porque updateHUDStates() se llama en cada transicion
  // de isCropping (iniciar/cancelar/confirmar/entrar a pantalla completa).
  document.body.classList.toggle('crop-mode', !!state.isCropping);

  syncRotationState();
  window.CVVideo.syncTools();
}

$('btn-center').addEventListener('click', () => {
  const scrollArea = $('sidebar-scroll');
  const activeThumb = sidebar.querySelector('.thumb-item.active');
  if (activeThumb && scrollArea) {
    activeThumb.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});
$('btn-go-start').addEventListener('click', (e) => {
  e.currentTarget.blur();
  goToBoundary('start');
});
$('btn-go-end').addEventListener('click', (e) => {
  e.currentTarget.blur();
  goToBoundary('end');
});

// Modificar confirmCrop y cancelCrop para limpiar
// (Ya gestionado por listeners directos arriba)

// ── ABOUT MODAL + UPDATES ──
(function() {
  const overlay = document.createElement('div');
  overlay.id = 'about-overlay';
  overlay.className = 'modal-overlay';
  document.body.appendChild(overlay);

  const updatePopupEl = document.createElement('div');
  updatePopupEl.id = 'update-popup';
  updatePopupEl.tabIndex = -1;
  updatePopupEl.setAttribute('role', 'dialog');
  updatePopupEl.setAttribute('aria-labelledby', 'update-popup-title');
  document.body.appendChild(updatePopupEl);

  let updateStatus = { state: 'idle' };
  let aboutVersion = '';
  // Installed version for the update notice badges. Fetched once through the
  // same native API the About panel uses, so the notice works without About.
  let installedVersion = '';
  let installedVersionRequested = false;
  let checkResult = '';
  let checking = false;
  let manualVersion = '';
  let dismissedStage = '';
  let renderedKey = '';
  let renderedNotes = '';
  let actionError = null;
  let popupOpener = null;
  let receivedLiveStatus = false;

  function tAbout() {
    return CVI18n.pack();
  }

  async function loadInstalledVersion() {
    if (installedVersionRequested || !isElectron || !window.electronAPI?.getVersion) return;
    installedVersionRequested = true;
    try {
      const version = await window.electronAPI.getVersion();
      installedVersion = String(version || '').replace(/^v/i, '');
      syncUpdatePopup();
    } catch (_) {
      // Keep the latest-only notice when the native bridge is unavailable.
    }
  }
  loadInstalledVersion();

  function pendingUpdate() {
    const { state: phase, version } = updateStatus;
    if (!version || !['available', 'downloading', 'downloaded', 'installing'].includes(phase)) return false;
    if (phase !== 'available' || manualVersion === version) return true;
    const skipped = state.settings.app.updateNotify?.skippedVersion;
    const normalize = value => String(value || '').trim().toLowerCase().replace(/^v/, '');
    return state.settings.app.checkUpdatesOnStartup !== false && normalize(skipped) !== normalize(version);
  }

  function syncTitleBarUpdateButton() {
    const button = $('titlebar-update-btn');
    const pending = pendingUpdate();
    button.style.display = pending ? 'inline-flex' : 'none';
    if (pending) {
      const t = tAbout();
      const label = t.update_show_notice.replace('{version}', updateStatus.version);
      button.setAttribute('aria-label', label);
      setCyberTooltip(button, label);
    } else {
      setCyberTooltip(button, '');
    }
  }

  function syncAboutCheck() {
    const button = overlay.querySelector('#about-btn-update');
    if (!button) return;
    button.disabled = checking;
    button.querySelector('.menu-ico')?.classList.toggle('spin-icon', checking);

    const line = overlay.querySelector('#about-update-status');
    const t = tAbout();
    const result = checking ? 'checking' : checkResult;
    if (result === 'latest') {
      const headline = document.createElement('span');
      headline.className = 'about-update-headline';
      headline.textContent = t.about_up_to_date;
      const detail = document.createElement('span');
      detail.className = 'about-update-detail';
      detail.textContent = t.about_up_to_date_detail
        .replace('{version}', aboutVersion || '—');
      line.replaceChildren(headline, detail);
    } else {
      line.textContent = {
        checking: t.about_checking,
        available: t.update_check_available,
        error: t.about_update_err,
        dev: t.about_dev_hint
      }[result] || '';
    }
    line.dataset.result = result;
  }

  function applyUpdateStatus(status) {
    const next = status || { state: 'idle' };
    if (next.version !== updateStatus.version) {
      manualVersion = '';
      dismissedStage = '';
    }
    if (next.version !== updateStatus.version || next.state !== updateStatus.state) actionError = null;
    updateStatus = next;
    window.__cvUpdateStatus = updateStatus;
    syncTitleBarUpdateButton();
    syncUpdatePopup();
  }

  window.__cvApplyUpdateStatus = (status) => {
    if (!receivedLiveStatus) applyUpdateStatus(status);
  };
  window.__cvSyncTitleBarUpdateButton = () => {
    syncAboutCheck();
    syncTitleBarUpdateButton();
    syncUpdatePopup();
  };

  const escapePopupHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function popupStage() {
    return (updateStatus.state === 'installing' ? 'downloaded' : updateStatus.state) + ':' + updateStatus.version;
  }

  function dismissUpdatePopup() {
    dismissedStage = popupStage();
    syncUpdatePopup();
    popupOpener?.focus();
    popupOpener = null;
  }

  function openUpdatePopup(opener) {
    popupOpener = opener || null;
    dismissedStage = '';
    syncUpdatePopup();
    if (updatePopupEl.classList.contains('visible')) updatePopupEl.focus();
  }

  function updatePopupProgress() {
    const bar = updatePopupEl.querySelector('progress');
    const readout = updatePopupEl.querySelector('.update-popup-progress-value');
    if (!bar || !readout) return;
    const { percent, transferred, total } = updateStatus;
    bar.value = Math.max(0, Math.min(100, percent || 0));
    if (total > 0 && Number.isFinite(transferred)) {
      const units = new Intl.NumberFormat(state.settings.app.language, {
        style: 'unit', unit: 'megabyte', maximumFractionDigits: 1
      });
      readout.textContent = `${units.format(transferred / 1000000)} / ${units.format(total / 1000000)}`;
    } else {
      readout.textContent = `${bar.value}%`;
    }
  }

  function syncUpdatePopup() {
    const { state: phase, version, cancelling, portableUrl, notesLoading } = updateStatus;
    if (!pendingUpdate() || dismissedStage === popupStage()) {
      updatePopupEl.classList.remove('visible');
      renderedKey = '';
      return;
    }

    const lang = CVI18n.language();
    const rawNotes = updateStatus.releaseBody || updateStatus.releaseNotes || '';
    const error = actionError || (updateStatus.downloadFailed && 'update_download_failed')
      || (updateStatus.installFailed && 'update_install_failed');
    const key = [phase, version, installedVersion, lang, cancelling, notesLoading, portableUrl, error].join(':');
    if (renderedKey === key && renderedNotes === rawNotes) {
      if (phase === 'downloading') updatePopupProgress();
      return;
    }

    const t = tAbout();
    const active = updatePopupEl.contains(document.activeElement) ? document.activeElement : null;
    const activeAction = active?.dataset.popupAction;
    const title = {
      available: t.update_check_available,
      downloading: cancelling ? t.update_cancelling : t.update_downloading,
      downloaded: t.about_downloaded,
      installing: t.update_installing
    }[phase];
    const items = window.CVReleaseNotes.parseChangelogHighlights(rawNotes, lang);
    const noteList = items.length ? `<div class="update-popup-changelog-list">${items.map(item => `
      <div class="update-popup-changelog-item${item.isSubItem ? ' is-sub' : ''}">
        <span class="update-popup-changelog-bullet" aria-hidden="true">&#8226;</span>
        <span>${escapePopupHtml(item.text)}</span>
      </div>`).join('')}</div>`
      : `<div class="update-popup-changelog-empty">${t[notesLoading ? 'update_notes_loading' : 'update_notes_unavailable']}</div>`;

    const button = (action, text, { primary = false, disabled = false } = {}) =>
      `<button type="button" class="update-popup-btn${primary ? ' is-primary' : ''}" data-popup-action="${action}"${disabled ? ' disabled' : ''}>${text}</button>`;
    let actions = '';
    if (phase === 'available') {
      actions = button('release', t.update_view_github) + button('skip', t.about_skip_version)
        + button('dismiss', t.update_later)
        + button('download', portableUrl ? t.update_download_portable : t.update_now, { primary: true });
    } else if (phase === 'downloading') {
      actions = button('dismiss', t.update_background) + button('cancel', t.update_cancel, { disabled: cancelling });
    } else {
      actions = button('dismiss', t.update_later, { disabled: phase === 'installing' })
        + button('install', t.about_install_btn, { primary: true, disabled: phase === 'installing' });
    }

    updatePopupEl.innerHTML = `
      <div class="update-popup-header">
        <span class="update-popup-icon" aria-hidden="true">${iconHtml({
          available: 'sparkles', downloading: 'download', downloaded: 'check-circle', installing: 'rotate-cw'
        }[phase])}</span>
        <div class="update-popup-title-group">
          <h2 class="update-popup-title" id="update-popup-title">${title}</h2>
          <div class="update-popup-version-tags">
            ${installedVersion ? `
            <span class="update-popup-badge update-popup-badge-current" aria-label="${(t.update_installed_version).replace('{version}', escapePopupHtml(installedVersion))}">v${escapePopupHtml(installedVersion)}</span>
            <span class="update-popup-version-arrow" aria-hidden="true">&#8594;</span>` : ''}
            <span class="update-popup-badge update-popup-badge-latest" aria-label="${(t.update_available_version).replace('{version}', escapePopupHtml(version))}">v${escapePopupHtml(version)}</span>
          </div>
        </div>
        <button type="button" class="update-popup-close" data-popup-action="dismiss"
          aria-label="${phase === 'downloading' ? t.update_background : t.update_later}"${phase === 'installing' ? ' disabled' : ''}>&#10005;</button>
      </div>
      <section class="update-popup-changelog">
        <h3 class="update-popup-changelog-header">${t.about_release_notes}</h3>
        ${noteList}
      </section>
      ${phase === 'downloading' ? `<div class="update-popup-progress">
        <div class="update-popup-progress-meta">
          <span id="update-popup-progress-label">${t.update_progress}</span>
          <span class="update-popup-progress-value"></span>
        </div>
        <progress max="100" value="0" aria-labelledby="update-popup-progress-label"></progress>
      </div>` : ''}
      ${portableUrl ? `<p class="update-popup-hint">${t.about_portable_hint}</p>` : ''}
      ${error ? `<p class="update-popup-error" role="alert">${t[error]}</p>` : ''}
      <div class="update-popup-footer">${actions}</div>
    `;

    renderedKey = key;
    renderedNotes = rawNotes;
    if (phase === 'downloading') updatePopupProgress();
    updatePopupEl.classList.add('visible');
    if (active) {
      const replacement = activeAction && [...updatePopupEl.querySelectorAll('button')].find(
        button => button.className === active.className && button.dataset.popupAction === activeAction && !button.disabled
      );
      (replacement || updatePopupEl).focus();
    }
  }

  async function runPopupAction(action, errorKey) {
    if (!action) return false;
    actionError = null;
    syncUpdatePopup();
    const { version, state: phase } = updateStatus;
    try {
      if ((await action())?.ok) return true;
    } catch (error) {
      console.error('[Updater] Action failed:', error);
    }
    if (updateStatus.version === version && updateStatus.state === phase) {
      actionError = errorKey;
      syncUpdatePopup();
    }
    return false;
  }

  async function openUpdateLink(url) {
    const result = await window.electronAPI.openExternal(url);
    return { ok: result?.success };
  }

  updatePopupEl.addEventListener('click', event => {
    const button = event.target.closest('[data-popup-action]');
    if (!button) return;
    const { version, releaseUrl, portableUrl } = updateStatus;
    switch (button.dataset.popupAction) {
      case 'dismiss':
        dismissUpdatePopup();
        break;
      case 'skip': {
        const app = ensureAppSettings();
        app.updateNotify = { ...app.updateNotify, skippedVersion: version };
        manualVersion = '';
        persistAppSettings();
        dismissUpdatePopup();
        syncTitleBarUpdateButton();
        break;
      }
      case 'release':
        void runPopupAction(() => openUpdateLink(releaseUrl), 'update_link_failed');
        break;
      case 'download':
        if (portableUrl) {
          void runPopupAction(() => openUpdateLink(portableUrl), 'update_link_failed');
        } else {
          manualVersion = version;
          const notify = state.settings.app.updateNotify;
          if (notify?.skippedVersion) {
            notify.skippedVersion = null;
            persistAppSettings();
          }
          void runPopupAction(() => window.electronAPI.downloadUpdate(version), 'update_download_failed');
        }
        break;
      case 'cancel':
        void runPopupAction(() => window.electronAPI.cancelUpdateDownload(version), 'update_cancel_failed');
        break;
      case 'install':
        // Confirm edits and flush the workspace before letting NSIS start.
        window.CVWorkspace.requestUpdateInstall(() => runPopupAction(
          () => window.electronAPI.installUpdate(version), 'update_install_failed'
        ));
        break;
    }
  });

  updatePopupEl.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (updateStatus.state !== 'installing') dismissUpdatePopup();
  });

  if (isElectron && window.electronAPI.onUpdateStatus) {
    window.electronAPI.onUpdateStatus((status) => {
      receivedLiveStatus = true;
      applyUpdateStatus(status);
    });
  }

  window.checkUpdatesGlobal = async function() {
    if (!isElectron || checking) return;
    checking = true;
    syncAboutCheck();
    try {
      const result = await window.electronAPI.checkForUpdates();
      if (result?.ok && result.available) {
        checkResult = 'available';
        manualVersion = result.version;
        syncTitleBarUpdateButton();
        openUpdatePopup(overlay.querySelector('#about-btn-update'));
      } else if (result?.ok) {
        checkResult = 'latest';
      } else {
        checkResult = result?.error === 'DEV_NO_AUTO_UPDATE' ? 'dev' : 'error';
      }
    } catch (error) {
      console.error('[Updater] Check failed:', error);
      checkResult = 'error';
    } finally {
      checking = false;
      syncAboutCheck();
    }
  };

  // Curated About claims: formats the file filter accepts AND the Chromium
  // renderer decodes natively. TIFF has no renderer decoder, so it stays out
  // of the claims. Shared with the welcome formats flyout so both agree.
  const ABOUT_IMAGE_FORMATS = window.CVFormats.IMAGE_FORMAT_LABELS;
  const ABOUT_VIDEO_FORMATS = window.CVFormats.VIDEO_FORMAT_LABELS;

  let aboutOpener = null;

  async function openAbout() {
    if (!overlay.classList.contains('active')) {
      aboutOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    const t = CVI18n.pack();
    const version = (isElectron && window.electronAPI.getVersion)
      ? await window.electronAPI.getVersion()
      : '';
    aboutVersion = version;
    const versionLabel = (t.about_version_label)
      .replace('{version}', version || '—');

    // Suite strip: 4 random sibling apps (icons are local copies, offline-safe).
    // Honors the "CyberGems Suggestions" toggle, which also hides the tray view.
    const showSuiteRecommendations = state.settings && state.settings.app
      ? state.settings.app.showSuiteRecommendations !== false
      : true;
    const suitePool = [
      { slug: 'cyberclock', key: 'about_suite_clock' },
      { slug: 'cyberlauncher', key: 'about_suite_launcher' },
      { slug: 'cybermanager', key: 'about_suite_manager' },
      { slug: 'cybernotes', key: 'about_suite_notes' },
      { slug: 'cyberpaste', key: 'about_suite_paste' },
      { slug: 'cyberpdf', key: 'about_suite_pdf' },
      { slug: 'cybersnap', key: 'about_suite_snap' },
      { slug: 'cybertray', key: 'about_suite_tray' },
      { slug: 'cyberwall', key: 'about_suite_wall' }
    ];
    const suitePicks = [];
    const pool = suitePool.slice();
    while (showSuiteRecommendations && suitePicks.length < 4 && pool.length > 0) {
      const pick = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
      if (pick) suitePicks.push(pick);
    }
    const suiteHtml = suitePicks.map(app => {
      const pitch = t[app.key] || app.slug;
      return `<a class="about-suite-app cyber-tooltip" href="https://cybergems.org/apps/${app.slug}/" target="_blank" rel="noopener noreferrer" data-tooltip="${pitch}" aria-label="${pitch}"><img src="assets/suite/${app.slug}.png" alt="" width="26" height="26" draggable="false"></a>`;
    }).join('');

    overlay.innerHTML = `
      <div class="modal-box about-modal" role="dialog" aria-modal="true" aria-label="${t.about_title}">
        <div class="about-glass" aria-hidden="true">
          <span class="about-hairline"></span>
        </div>
        <div class="modal-header about-modal-header">
          <div class="about-header-spacer"></div>
          <button class="win-btn modal-close-btn cyber-tooltip" id="about-close-btn" data-tooltip="${t.close}" aria-label="${t.close}">&#10005;</button>
        </div>
        <div class="modal-body about-modal-body">
          <div class="about-hero">
            <div class="about-logo-wrap">
              <svg class="about-logo" viewBox="0 0 12118 12116" width="76" height="76" fill-rule="evenodd" clip-rule="evenodd" aria-hidden="true">
                <defs>
                  <clipPath id="cyberviewer-about-clip">
                    <path d="M2556 233l7006 0c1277,0 2322,1045 2322,2322l0 7006c0,1277 -1045,2323 -2322,2323l-7006 0c-1277,0 -2323,-1046 -2323,-2323l0 -7006c0,-1277 1046,-2322 2323,-2322z"/>
                  </clipPath>
                </defs>
                <path fill="var(--brand-base, #11161f)" d="M2556 233l7006 0c1277,0 2322,1045 2322,2322l0 7006c0,1277 -1045,2323 -2322,2323l-7006 0c-1277,0 -2323,-1046 -2323,-2323l0 -7006c0,-1277 1046,-2322 2323,-2322z"/>
                <g clip-path="url(#cyberviewer-about-clip)">
                  <path fill="var(--brand-mid, #249bb3)" d="M4058 12363c0,221 310,447 662,447l12883 0c206,0 596,-167 596,-404 0,-301 -77,-864 -411,-1175 -835,-889 -1621,-1530 -2640,-2168 -501,-393 -1352,-410 -1873,-92 -266,163 -570,365 -829,548 -440,311 -381,333 -670,11l-719 -815c-215,-272 -693,-769 -950,-1072 -861,-949 -1311,-939 -2164,42l-1379 1626c-48,58 -78,80 -122,135l-2208 2605c-64,82 -176,205 -176,312z"/>
                  <path fill="var(--brand-bright, #5fd4e8)" d="M-5067 11310c-578,51 -924,658 -719,1161 94,229 266,403 501,490 162,61 267,48 446,54 1356,48 2394,488 3283,1192 47,37 90,71 133,113l132 113c156,133 473,480 593,643 338,457 580,842 798,1449 194,539 284,1062 303,1684 10,317 3,493 242,753 330,359 1021,374 1357,-122 177,-261 150,-488 145,-835 -15,-1034 -360,-2247 -857,-3118 -119,-208 -424,-697 -595,-896l-226 -274c-41,-47 -78,-82 -117,-128 -68,-80 -410,-424 -500,-492l-266 -225c-432,-341 -832,-598 -1383,-864 -697,-337 -1522,-565 -2324,-657 -274,-32 -673,-66 -946,-41z"/>
                  <path fill="var(--brand-mid, #249bb3)" d="M2749 13817c-254,45 -448,174 -579,373 -39,57 -79,143 -104,220 -85,263 -35,533 114,752 449,660 1041,95 2074,795 437,297 876,785 1030,1513 41,191 56,376 56,575 0,188 62,367 150,492 409,583 1328,467 1560,-230 96,-286 23,-848 -32,-1149 -64,-347 -177,-667 -313,-959 -527,-1132 -1584,-1983 -2814,-2273 -282,-66 -852,-162 -1142,-109z"/>
                  <path fill="var(--brand-bright, #5fd4e8)" d="M-1336 11485c0,243 310,492 663,492l12883 0 -2860 -47c-188,-3 -4147,-5003 -4637,-5636 -874,-1060 -1310,-1033 -2163,46l-1380 1788c-48,64 -77,88 -122,148l-2208 2865c-64,90 -176,226 -176,344z"/>
                </g>
                <path fill="var(--brand-tab, #7bc6d4)" fill-rule="nonzero" d="M9562 465l-7006 0 0 -465 7006 0 0 0 0 465zm2556 2090l-467 0 0 0 -3 -107 -8 -106 -13 -104 -19 -103 -23 -100 -28 -99 -33 -97 -38 -95 -42 -92 -46 -91 -51 -87 -54 -85 -59 -82 -62 -79 -66 -76 -69 -73 -73 -69 -76 -66 -79 -63 -82 -58 -85 -55 -87 -50 -90 -46 -93 -42 -95 -38 -96 -33 -99 -28 -101 -23 -102 -19 -104 -13 -106 -8 -107 -3 0 -465 131 3 129 10 128 17 126 22 123 29 121 35 119 40 116 46 113 51 111 57 107 62 103 66 100 72 97 76 93 80 89 85 84 88 81 93 76 97 71 100 66 104 62 107 57 110 51 113 46 116 40 118 35 122 29 123 22 126 17 127 10 129 3 131 0 0zm-467 7006l0 -7006 467 0 0 7006 0 0 -467 0zm-2089 2555l0 -465 0 0 107 -3 106 -8 104 -13 102 -19 101 -23 99 -28 96 -33 95 -38 93 -42 90 -46 87 -50 85 -55 82 -58 79 -63 76 -65 73 -70 69 -73 66 -76 62 -79 59 -82 54 -85 51 -87 46 -90 42 -93 38 -95 33 -97 28 -98 23 -101 19 -103 13 -104 8 -106 3 -107 467 0 -3 131 -10 129 -17 128 -22 125 -29 124 -35 121 -40 118 -46 116 -51 114 -57 110 -62 107 -66 103 -71 100 -76 97 -81 93 -84 88 -89 85 -93 81 -97 76 -100 71 -103 67 -107 61 -111 57 -113 51 -116 46 -119 41 -121 34 -123 29 -126 23 -128 16 -129 10 -131 3 0 0zm-7006 -465l7006 0 0 465 -7006 0 0 0 0 -465zm-2556 -2090l467 0 0 0 3 107 8 106 13 104 18 103 24 101 28 98 33 97 38 95 42 93 46 90 50 87 55 85 58 82 63 79 66 76 69 73 73 70 76 65 79 63 82 58 85 55 87 50 90 46 93 42 94 38 97 33 99 28 101 23 102 19 104 13 106 8 107 3 0 465 -131 -3 -129 -10 -128 -16 -126 -23 -123 -29 -121 -34 -119 -41 -116 -46 -113 -51 -111 -57 -107 -61 -103 -67 -101 -71 -96 -76 -93 -81 -89 -85 -84 -88 -81 -93 -76 -97 -71 -100 -67 -103 -61 -107 -57 -110 -51 -114 -46 -116 -41 -118 -34 -121 -29 -124 -22 -125 -17 -128 -10 -129 -3 -131 0 0zm467 -7006l0 7006 -467 0 0 -7006 0 0 467 0zm2089 -2555l0 465 0 0 -107 3 -106 8 -104 13 -102 19 -101 23 -99 28 -97 33 -94 38 -93 42 -90 46 -87 50 -85 55 -82 58 -79 63 -76 66 -73 69 -69 73 -66 76 -63 79 -58 82 -55 85 -50 87 -46 91 -42 92 -38 95 -33 97 -28 99 -24 100 -18 103 -13 104 -8 106 -3 107 -467 0 3 -131 10 -129 17 -127 22 -126 29 -123 34 -122 41 -118 46 -116 51 -113 57 -110 61 -107 67 -104 71 -100 76 -97 81 -93 84 -88 89 -85 93 -80 96 -76 101 -72 103 -66 107 -62 111 -57 113 -51 116 -46 119 -40 121 -35 123 -29 126 -22 128 -17 129 -10 131 -3 0 0z"/>
                <path fill="var(--brand-line, #e6e8ec)" d="M9421 3441l-1611 -952c-43,-25 -92,-38 -141,-37 -46,1 -91,13 -131,37 -40,24 -74,57 -98,98 -25,43 -38,92 -38,143l0 1903c0,50 13,100 38,143 24,40 58,74 98,98 40,23 85,36 131,37 2,0 3,0 5,0 47,0 94,-13 136,-37l1611 -952c43,-25 78,-62 102,-106 22,-41 34,-87 34,-135 0,-47 -12,-94 -34,-135 -24,-44 -59,-80 -102,-105z"/>
              </svg>
            </div>
            <h1 class="about-brand">
              <span class="about-brand-cyber">Cyber</span><span class="about-brand-viewer">Viewer</span>
            </h1>
            <div class="about-version-label">${versionLabel}</div>
            <p class="about-desc">${t.about_tagline}</p>
            <div class="about-formats">
              <div class="about-formats-row">
                <span class="about-formats-label">${t.about_formats_images}</span>
                ${ABOUT_IMAGE_FORMATS.map((f) => `<kbd class="about-format-badge">${f}</kbd>`).join('')}
              </div>
              <div class="about-formats-row">
                <span class="about-formats-label">${t.about_formats_videos}</span>
                ${ABOUT_VIDEO_FORMATS.map((f) => `<kbd class="about-format-badge">${f}</kbd>`).join('')}
              </div>
              <div class="about-formats-row">
                <span class="about-formats-label">${t.audio_label}</span>
                ${window.CVFormats.AUDIO_FORMAT_LABELS.map((f) => `<kbd class="about-format-badge">${f}</kbd>`).join('')}
              </div>
              <span class="about-formats-tech">${t.about_formats_tech}</span>
            </div>
          </div>

          <div class="about-section">
            <div class="about-section-title">
              <span class="about-section-rule"></span>
              <span>${t.about_updates_heading || t.menu_updates}</span>
              <span class="about-section-rule"></span>
            </div>
            <div class="about-maintenance">
              <button type="button" id="about-btn-update" class="top-btn btn-cancel about-action-btn about-action-ghost">
                ${iconHtml('rotate-cw')}
                <span>${t.about_check_updates}</span>
              </button>
              <div id="about-update-status" class="about-update-status" role="status"></div>
            </div>
          </div>

          ${showSuiteRecommendations ? `
          <div class="about-section">
            <div class="about-section-title">
              <span class="about-section-rule"></span>
              <span>${t.about_suite_title}</span>
              <span class="about-section-rule"></span>
            </div>
            <div class="about-suite">
              ${suiteHtml}
            </div>
            <div class="about-suite-more-row">
              <a class="about-suite-more" href="https://cybergems.org/#apps" target="_blank" rel="noopener noreferrer">${t.about_suite_more}</a>
            </div>
          </div>
          ` : ''}
        </div>
        <div class="modal-footer about-modal-footer">
          <a
            class="about-footer-brand"
            href="https://cybergems.org"
            target="_blank"
            rel="noopener noreferrer"
            data-tooltip="${t.about_website_tooltip}"
            aria-label="${t.about_website_tooltip}"
          >&#169; CyberGems &#8226; 2026</a>
          <div class="about-footer-links">
            <a
              class="about-footer-icon cyber-tooltip"
              href="https://cybergems.org"
              target="_blank"
              rel="noopener noreferrer"
              data-tooltip="${t.about_website_tooltip}"
              aria-label="${t.about_website_tooltip}"
            >${iconHtml('gem')}</a>
            <a
              class="about-footer-icon cyber-tooltip"
              href="https://github.com/CyberGems/CyberViewer/wiki"
              target="_blank"
              rel="noopener noreferrer"
              data-tooltip="${t.about_docs_tooltip}"
              aria-label="${t.about_docs_tooltip}"
            >${iconHtml('book-open')}</a>
            <a
              class="about-footer-icon cyber-tooltip"
              href="https://github.com/CyberGems/CyberViewer"
              target="_blank"
              rel="noopener noreferrer"
              data-tooltip="${t.about_github_tooltip}"
              aria-label="${t.about_github_tooltip}"
            >${iconHtml('github')}</a>
            <a
              class="about-footer-icon cyber-tooltip"
              href="https://github.com/CyberGems/CyberViewer/issues"
              target="_blank"
              rel="noopener noreferrer"
              data-tooltip="${t.about_issues_tooltip}"
              aria-label="${t.about_issues_tooltip}"
            >${iconHtml('bug')}</a>
            ${isElectron ? `<button
              type="button"
              class="about-footer-icon about-diagnostics-btn cyber-tooltip"
              id="about-btn-diagnostics"
              data-tooltip="${t.about_copy_diagnostics}"
              aria-label="${t.about_copy_diagnostics}"
            >${iconHtml('clipboard-copy')}</button>` : ''}
            <a
              class="about-footer-icon cyber-tooltip tooltip-align-right"
              href="https://github.com/CyberGems/CyberViewer/releases"
              target="_blank"
              rel="noopener noreferrer"
              data-tooltip="${t.about_releases_tooltip}"
              aria-label="${t.about_releases_tooltip}"
            >${iconHtml('tag')}</a>
            <button type="button" id="about-btn-star" class="about-footer-icon cyber-tooltip"
              data-tooltip="${t.github_star}" aria-label="${t.github_star}">${iconHtml('star')}</button>
            <a
              class="about-footer-icon about-footer-heart cyber-tooltip tooltip-align-right"
              href="https://github.com/CyberGems/CyberViewer#%EF%B8%8F-donate"
              target="_blank"
              rel="noopener noreferrer"
              data-tooltip="${t.about_donate_tooltip}"
              aria-label="${t.about_donate_tooltip}"
            >${iconHtml('heart')}</a>
          </div>
        </div>
      </div>
    `;
    overlay.querySelector('#about-close-btn').addEventListener('click', closeAbout);

    // Edge fades: mask the scroll body near the top/bottom only while there
    // is more content beyond that edge, so cut-off rows fade out instead.
    const aboutBody = overlay.querySelector('.about-modal .modal-body');
    if (aboutBody) {
      const syncAboutFade = () => {
        const max = aboutBody.scrollHeight - aboutBody.clientHeight;
        aboutBody.classList.toggle('about-fade-top', aboutBody.scrollTop > 4);
        aboutBody.classList.toggle('about-fade-bottom', max > 4 && aboutBody.scrollTop < max - 4);
      };
      aboutBody.addEventListener('scroll', syncAboutFade, { passive: true });
      requestAnimationFrame(syncAboutFade);
    }

    overlay.querySelector('#about-btn-update').addEventListener('click', window.checkUpdatesGlobal);

    // Copy diagnostic info (CyberFeeds pattern): snapshot versions + OS to
    // clipboard, then flash a check + "copied" tooltip for 1.8s
    const starBtn = overlay.querySelector('#about-btn-star');
    starBtn.addEventListener('click', async () => {
      starBtn.disabled = true;
      const setLabel = key => {
        starBtn.dataset.tooltip = t[key];
        starBtn.setAttribute('aria-label', t[key]);
      };
      setLabel('github_star_busy');
      starBtn.setAttribute('aria-busy', 'true');
      try {
        if (!isElectron) {
          window.open('https://github.com/CyberGems/CyberViewer', '_blank', 'noopener,noreferrer');
          setLabel('github_star_opened');
          starBtn.disabled = false;
        } else {
          const result = await window.electronAPI.starRepository();
          setLabel('github_star_' + result);
          if (result === 'starred') starBtn.querySelector('svg').style.fill = 'currentColor';
          else starBtn.disabled = false;
        }
      } catch (error) {
        console.error('GitHub star failed', error);
        setLabel('github_star_error');
        starBtn.disabled = false;
      } finally { starBtn.setAttribute('aria-busy', 'false'); }
    });

    const diagBtn = overlay.querySelector('#about-btn-diagnostics');
    if (diagBtn) {
      let diagCopiedTimer = null;
      diagBtn.addEventListener('click', async () => {
        if (!isElectron || !window.electronAPI.getDiagnostics) return;
        let d;
        try {
          d = await window.electronAPI.getDiagnostics();
        } catch (e) {
          return;
        }
        if (!d) return;
        const td = tAbout();
        const platformLabel = d.platform === 'win32' ? 'Windows'
          : d.platform === 'darwin' ? 'macOS'
            : d.platform === 'linux' ? 'Linux' : d.platform;
        const lines = [
          `CyberViewer ${d.app}${d.portable ? ' (Portable)' : ''}`,
          `Electron: ${d.electron}`,
          `Chrome: ${d.chrome}`,
          `Node: ${d.node}`,
          `OS: ${platformLabel} ${d.osRelease} (${d.arch})`,
          `Portable: ${d.portable ? 'Yes' : 'No'}`,
          `Locale: ${state.settings.app.language || 'en'}`
        ];
        try {
          await navigator.clipboard.writeText(lines.join('\n'));
        } catch (e) {
          return;
        }
        diagBtn.innerHTML = iconHtml('check');
        diagBtn.setAttribute('data-tooltip', td.about_diagnostics_copied);
        diagBtn.setAttribute('aria-label', td.about_diagnostics_copied);
        diagBtn.classList.add('about-diagnostics-copied');
        if (diagCopiedTimer) clearTimeout(diagCopiedTimer);
        diagCopiedTimer = setTimeout(() => {
          diagBtn.innerHTML = iconHtml('clipboard-copy');
          diagBtn.setAttribute('data-tooltip', td.about_copy_diagnostics);
          diagBtn.setAttribute('aria-label', td.about_copy_diagnostics);
          diagBtn.classList.remove('about-diagnostics-copied');
        }, 1800);
      });
    }

    syncAboutCheck();
    overlay.classList.add('active');
    refreshModalOpenFlag();
    const closeBtn = overlay.querySelector('#about-close-btn');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function closeAbout(restoreFocus = true) {
    if (!overlay.classList.contains('active')) return;
    overlay.classList.remove('active');
    refreshModalOpenFlag();
    const opener = aboutOpener;
    aboutOpener = null;
    if (!restoreFocus) return;
    const fallback = $('btn-about');
    const target = canTakeFocus(opener) ? opener : (canTakeFocus(fallback) ? fallback : null);
    if (target) target.focus({ preventScroll: true });
  }

  overlay.addEventListener('click', e => { if (e.target === overlay) closeAbout(); });
  window.openAbout = openAbout;
  window.closeAbout = closeAbout;
  $('btn-about').addEventListener('click', openAbout);
  $('logo-trigger').addEventListener('click', openAbout);
  const titlebarUpdateBtn = $('titlebar-update-btn');
  if (titlebarUpdateBtn) {
    titlebarUpdateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openUpdatePopup(e.currentTarget);
    });
  }
})();

$('btn-config').addEventListener('click', openConfig);

(function initTitlebarControls() {
  const shortcutsButton = $('btn-shortcuts');
  const shortcutsPopover = $('shortcuts-popover');

  if (!shortcutsButton || !shortcutsPopover) return;
  // Portal out of #topbar so Chromium samples and blurs the viewer behind it,
  // matching main-menu behavior instead of losing backdrop-filter inside a
  // composited ancestor.
  document.body.appendChild(shortcutsPopover);
  shortcutsButton.addEventListener('click', () => {
    setShortcutsPopoverOpen(shortcutsPopover.hidden);
  });
  const shortcutsSearchInput = $('shortcuts-search-input');
  if (shortcutsSearchInput) {
    shortcutsSearchInput.addEventListener('input', applyShortcutsSearch);
  }
  const shortcutsSearchClear = $('shortcuts-search-clear');
  if (shortcutsSearchClear) {
    shortcutsSearchClear.addEventListener('click', () => clearShortcutsSearch());
  }
  document.addEventListener('pointerdown', event => {
    if (shortcutsPopover.hidden) return;
    if (!shortcutsPopover.contains(event.target) && !shortcutsButton.contains(event.target)) {
      setShortcutsPopoverOpen(false);
    }
  });
})();

// ── MAIN MENU (☰) ──
(function initMainMenu() {
  const btn = $('btn-menu');
  const panel = $('main-menu');
  if (!btn || !panel) return;

  // The titlebar is a composited backdrop-filter surface. Keeping the burger
  // menu inside it prevents Chromium from sampling the image behind the menu,
  // so portal the panel to body while preserving its existing flyout DOM.
  document.body.appendChild(panel);
  panel.classList.add('main-menu-portal');

  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  panel.querySelectorAll('.menu-cat[data-sub]').forEach((cat) => {
    cat.setAttribute('role', 'menuitem');
    cat.setAttribute('aria-haspopup', 'true');
    cat.setAttribute('aria-expanded', 'false');
  });
  // The menu owns the keyboard: entries are menuitems with a roving tabindex,
  // and Tab leaves the menu instead of walking every entry.
  function syncMenuA11y(root = panel) {
    if (!root) return;
    root.querySelectorAll('.menu-cat[data-sub]').forEach((cat) => { cat.tabIndex = -1; });
    root.querySelectorAll('.menu-item').forEach((item) => {
      const checkbox = !!item.querySelector('.menu-check');
      item.setAttribute('role', checkbox ? 'menuitemcheckbox' : 'menuitem');
      item.tabIndex = -1;
      if (checkbox) item.setAttribute('aria-checked', String(item.classList.contains('checked')));
      if (item.classList.contains('disabled')) item.setAttribute('aria-disabled', 'true');
      else item.removeAttribute('aria-disabled');
    });
  }
  syncMenuA11y();
  decorateMenuIcons(panel);
  syncWindowCloseMenuItem();

  function closeMenu() {
    panel.classList.remove('open');
    btn.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    submenuPortal.closeAll(panel);
    const a = document.activeElement;
    if (a && submenuPortal.contains(panel, a)) a.blur();
  }
  function fillRecentList(listEl, items, opts) {
    if (!listEl) return;
    listEl.innerHTML = '';

    if (!items.length) {
      const empty = document.createElement('button');
      empty.type = 'button';
      empty.className = 'menu-item menu-recent-empty';
      empty.innerHTML = iconHtml(opts.isFolder ? 'folder' : 'image') + `<span class="menu-label">${opts.emptyLabel}</span>`;
      listEl.appendChild(empty);
      return;
    }

    items.forEach((entryPath, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item menu-recent-item';
      btn.dataset.action = opts.action;
      btn.dataset.path = entryPath;
      const name = opts.isFolder ? fileNameFromPath(entryPath) : recentEntryName(entryPath);
      const iconName = opts.isFolder ? 'folder' : recentEntryIcon(entryPath);
      btn.innerHTML = iconHtml(iconName) + `<span class="menu-label">${escapeHtmlMenu(name)}</span><span class="menu-shortcut">${idx + 1}</span>`;
      setCyberTooltipWhenTruncated(btn, entryPath, btn.querySelector('.menu-label'));
      listEl.appendChild(btn);
    });
    const div = document.createElement('div');
    div.className = 'menu-divider';
    listEl.appendChild(div);
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'menu-item danger';
    clearBtn.dataset.action = opts.clearAction;
    clearBtn.innerHTML = iconHtml('trash', true) + `<span class="menu-label">${opts.clearLabel}</span>`;
    listEl.appendChild(clearBtn);
  }

  function rebuildRecentMenu() {
    const t = CVI18n.pack();
    fillRecentList(panel.querySelector('#menu-recent-list'), getRecentFiles(), {
      action: 'open-recent',
      clearAction: 'clear-recent',
      isFolder: false,
      emptyLabel: t.menu_recent_empty,
      clearLabel: t.menu_clear_recent
    });
    fillRecentList(panel.querySelector('#menu-recent-folders-list'), getRecentFolders(), {
      action: 'open-recent-folder',
      clearAction: 'clear-recent-folders',
      isFolder: true,
      emptyLabel: t.menu_recent_folders_empty,
      clearLabel: t.menu_clear_recent_folders
    });
  }

  function escapeHtmlMenu(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function refreshMenuState() {
    const hasImg = state.current !== -1 && state.images && state.images.length > 0;
    panel.querySelectorAll('[data-needs-image]').forEach(el => el.classList.toggle('disabled', !hasImg));
    const im = hasImg ? state.images[state.current] : null;
    window.CVVideo.syncTools();
    const favs = (state.settings && state.settings.app && state.settings.app.favorites) || [];
    const isFav = !!(im && im.file && im.file.path && favs.includes(im.file.path));
    const addFav = panel.querySelector('[data-action="favorite-add"]');
    if (addFav) {
      const dis = !hasImg || isFav;
      addFav.classList.toggle('disabled', dis);
      addFav.setAttribute('aria-disabled', String(dis));
    }
    const remFav = panel.querySelector('[data-action="favorite-remove"]');
    if (remFav) {
      const dis = !hasImg || !isFav;
      remFav.classList.toggle('disabled', dis);
      remFav.setAttribute('aria-disabled', String(dis));
    }
    const favsViewBtn = panel.querySelector('[data-action="favorites-view"]');
    if (favsViewBtn) {
      const lbl = favsViewBtn.querySelector('.menu-label');
      if (lbl) {
        const key = state.showingFavs ? 'menu_favs_close' : 'menu_favs_view';
        lbl.dataset.i18n = key;
        const t = CVI18n.t(key);
        if (t) lbl.textContent = t;
      }
    }
    const sb = panel.querySelector('[data-action="sidebar"]');
    if (sb) {
      // Invalid-file view: sidebar/toolbar toggles cannot do anything while
      // the error banner is up (their chrome is hidden); keep them inert.
      const err = document.body.classList.contains('image-error');
      sb.classList.toggle('checked', !!state.sidebarOpen);
      sb.classList.toggle('disabled', err);
      sb.setAttribute('aria-disabled', String(err));
    }
    const tb = panel.querySelector('[data-action="toolbar"]');
    if (tb) {
      const err = document.body.classList.contains('image-error');
      tb.classList.toggle('checked', state.toolbarOpen !== false);
      tb.classList.toggle('disabled', err);
      tb.setAttribute('aria-disabled', String(err));
    }
    const th = panel.querySelector('[data-action="toggle-hints"]');
    if (th) th.classList.toggle('checked', !!(state.settings && state.settings.app && state.settings.app.showShortcutGuide !== false));
    const ab = panel.querySelector('[data-action="toggle-alpha-bg"]');
    if (ab) {
      const mode = state.settings && state.settings.app
        ? normalizeAlphaBackground(state.settings.app.alphaBackground)
        : 'checker-dark';
      ab.classList.toggle('checked', mode !== 'solid');
    }
    const ssLoop = panel.querySelector('[data-action="slideshow-loop"]');
    if (ssLoop) ssLoop.classList.toggle('checked', isSlideshowLoop());
    const ssIntVal = panel.querySelector('#menu-ss-interval-val');
    if (ssIntVal) {
      const ms = getSlideshowIntervalMs();
      ssIntVal.textContent = (ms / 1000) + 's';
    }
    const ssPlay = panel.querySelector('[data-action="slideshow"]');
    if (ssPlay) ssPlay.classList.toggle('checked', !!(state.slideshowActive && state.slideshowPlaying));
    const trayOnlyVisible = isCloseToTrayEnabled();
    panel.querySelectorAll('[data-tray-only]').forEach((el) => {
      el.style.display = trayOnlyVisible ? '' : 'none';
    });
    rebuildRecentMenu();
    syncMenuA11y();
  }
  function openMenu() {
    if (typeof hideCustomContextMenu === 'function') hideCustomContextMenu();
    refreshMenuState();
    // Reset any submenu kept open by the close-delay so the menu reopens fresh.
    submenuPortal.closeAll(panel);
    panel.classList.add('open');
    positionMenu();
    btn.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    syncMenuA11y();
    menuLevelItems(panel)[0]?.focus();
  }

  function positionMenu() {
    if (!panel.classList.contains('open')) return;
    const buttonRect = btn.getBoundingClientRect();
    const gap = 6;
    const margin = 8;
    const menuWidth = panel.offsetWidth;
    const menuHeight = panel.offsetHeight;
    let left = buttonRect.right - menuWidth;
    let top = buttonRect.bottom + gap;

    if (left < margin) left = margin;
    if (left + menuWidth > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - menuWidth - margin);
    }
    if (top + menuHeight > window.innerHeight - margin && buttonRect.top - menuHeight - gap >= margin) {
      top = buttonRect.top - menuHeight - gap;
    }

    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
  }

  btn.addEventListener('click', e => {
    e.stopPropagation();
    panel.classList.contains('open') ? closeMenu() : openMenu();
  });
  document.addEventListener('pointerdown', e => {
    const outsideRootMenu = !panel.contains(e.target) && !btn.contains(e.target);
    if (panel.classList.contains('open') && outsideRootMenu && !submenuPortal.contains(panel, e.target)) closeMenu();
  });
  window.addEventListener('resize', positionMenu);

  function closeOpenModals() {
    closeModal('modal-config');
    closeModal('modal-resize');
    closeModal('modal-adjust');
    closeModal('modal-properties');
    closeModal('modal-cyber-confirm');
    window.closeAbout?.(false);
    refreshModalOpenFlag();
  }

  function runAction(action, itemEl) {
    // During crop, every action except toggling crop itself is disabled so the
    // recorte stays the sole focus (mirrors the hidden toolbar + blocked keys).
    if (state.isCropping && action !== 'crop') return;
    // Leave modal context so menu actions (and subsequent UI) aren't blocked
    if (action !== 'resize' && action !== 'adjust' && action !== 'preferences' && action !== 'about' && action !== 'check-updates') {
      closeOpenModals();
    }
    switch (action) {
      case 'open-image':     openImageDialog(); break;
      case 'open-youtube':   window.CVYouTube.openDialog(); break;
      case 'open-folder':    openFolderDialog(); break;
      case 'open-recent': {
        const path = itemEl && itemEl.dataset ? itemEl.dataset.path : null;
        if (path) openRecentPath(path);
        break;
      }
      case 'open-recent-folder': {
        const path = itemEl && itemEl.dataset ? itemEl.dataset.path : null;
        if (path) openRecentFolder(path);
        break;
      }
      case 'clear-recent':   clearRecentFiles(); break;
      case 'clear-recent-folders': clearRecentFolders(); break;
      case 'paste-image':    pasteFromClipboard(); break;
      case 'close-image':    closeImage(); break;
      case 'reopen-tab':     window.CVWorkspace.reopen(); break;
      case 'show-folder':    $('btn-show-folder').click(); break;
      case 'save':           saveCurrent(); break;
      case 'save-as':        showSaveAsDialog(); break;
      case 'export-pdf':    openPrintExportModal(); break;
      case 'print':         openPrintExportModal(); break;
      case 'copy':           copyToClipboard(); break;
      case 'properties':
        openPropertiesForCurrent();
        break;
      case 'set-wallpaper-fill':   setAsWallpaper(null, 'fill'); break;
      case 'set-wallpaper-fit':    setAsWallpaper(null, 'fit'); break;
      case 'set-wallpaper-center': setAsWallpaper(null, 'center'); break;
      case 'set-wallpaper-span':   setAsWallpaper(null, 'span'); break;
      case 'trash':          trashCurrentImage(); break;
      case 'rotate-left':    rotate(-90); break;
      case 'rotate-right':   rotate(90); break;
      case 'crop':           $('btn-crop').click(); break;
      case 'resize':         $('btn-resize').click(); break;
      case 'adjust':         { const b = $('btn-adjust'); if (b) b.click(); break; }
      case 'flip-h':         flipImage('h'); break;
      case 'flip-v':         flipImage('v'); break;
      case 'fit':            $('btn-fit-hud').click(); break;
      case 'original':       $('btn-orig-hud').click(); break;
      case 'fullscreen':     toggleFullscreen(); break;
      case 'sidebar':        $('sidebar-handle').click(); break;
      case 'toolbar':
        setToolbarOpen(!(state.toolbarOpen !== false));
        break;
      case 'toggle-hints':
        state.settings.app.showShortcutGuide = (state.settings.app.showShortcutGuide !== false) ? false : true;
        if (isElectron) window.electronAPI.saveSettings(state.settings.app);
        applySettings();
        break;
      case 'toggle-alpha-bg':
        toggleAlphaBackground();
        break;
      case 'start-slideshow':
        startSlideshow();
        break;
      case 'slideshow':
        toggleSlideshowPlay();
        break;
      case 'slideshow-loop':
        toggleSlideshowLoop();
        break;
      case 'slideshow-interval':
        cycleSlideshowInterval();
        break;
      case 'next':           next(); break;
      case 'prev':           prev(); break;
      case 'favorite':       $('btn-fav').click(); break;
      case 'favorite-add':    addFavorite(); break;
      case 'favorite-remove': removeFavorite(); break;
      case 'favorites-view':
        (async () => {
          const wasShowing = state.showingFavs;
          await toggleFavoritesView();
          // entering favorites view shows the full list in the sidebar — expand it if collapsed
          if (!wasShowing && state.showingFavs && !state.sidebarOpen) ensureSidebarOpen();
        })();
        break;
      case 'preferences':    $('btn-config').click(); break;
      case 'show-tray-pin-reminder':
        if (isCloseToTrayEnabled()) openTrayPinReminder();
        break;
      case 'help-shortcuts':  setShortcutsPopoverOpen(true); break;
      case 'help-report-issue': openTitlebarHelpLink('issues'); break;
      case 'help-copy-diagnostics':
        if (isElectron) void window.electronAPI.copyDiagnostics?.().catch(console.error);
        break;
      case 'help-star':       if (isElectron) void window.electronAPI.starRepository().catch(console.error); else openTitlebarHelpLink('github'); break;
      case 'help-docs':       openTitlebarHelpLink('docs'); break;
      case 'help-faq':        openTitlebarHelpLink('faq'); break;
      case 'help-changelog':  openTitlebarHelpLink('changelog'); break;
      case 'help-website':    openTitlebarHelpLink('website'); break;
      case 'help-donate':     openTitlebarHelpLink('donate'); break;
      case 'about':          $('btn-about').click(); break;
      case 'check-updates':
        void window.openAbout?.().then(() => window.checkUpdatesGlobal?.());
        break;
      case 'quit':
        if (isElectron && window.electronAPI && window.electronAPI.close) window.electronAPI.close();
        break;
    }
  }

  // Event delegation keeps working after an open submenu is portaled to body.
  document.addEventListener('click', e => {
    const item = e.target.closest('.menu-item');
    if (!item || !submenuPortal.contains(panel, item)) return;
    e.stopPropagation();
    if (item.classList.contains('disabled') || item.classList.contains('menu-recent-empty')) return;
    const action = item.dataset.action;
    if (!action) return;
    runAction(action, item);
    if (
      action === 'sidebar' || action === 'toggle-hints' ||
      action === 'toggle-alpha-bg' || action === 'clear-recent' || action === 'clear-recent-folders' ||
      action === 'slideshow-loop' || action === 'slideshow-interval' || action === 'slideshow'
    ) {
      item.blur();
      refreshMenuState();
    } else {
      closeMenu();
    }
  });
  // ── KEYBOARD NAVIGATION (ARIA menu pattern) ──
  function menuLevelItems(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(':scope > .menu-item, :scope > .menu-cat[data-sub]'))
      .filter(el => el.getClientRects().length && !el.classList.contains('disabled') && !el.hidden);
  }

  // Submenus are portaled to the body, so the handler lives on the document and
  // checks that focus is inside the menu or one of its flyouts.
  document.addEventListener('keydown', (event) => {
    if (!panel.classList.contains('open')) return;
    const active = document.activeElement;
    if (!active || !(panel.contains(active) || submenuPortal.contains(panel, active))) return;
    const item = active.closest('.menu-item, .menu-cat[data-sub]');
    if (!item) return;
    const level = item.closest('.menu-sub') || panel;
    const items = menuLevelItems(level);
    if (!items.length) return;
    const index = items.indexOf(item);
    const focusAt = (next) => items[(next + items.length) % items.length]?.focus();
    const isCategory = item.classList.contains('menu-cat') && item.hasAttribute('data-sub');
    const openCategory = () => {
      // The focusin listener in the submenu section opens the flyout; a
      // synthetic one reuses that path without reaching into its scope.
      item.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
      const sub = item._submenuPortalSubmenu || item.querySelector(':scope > .menu-sub');
      syncMenuA11y(sub);
      menuLevelItems(sub)[0]?.focus();
    };

    // Menu-scoped navigation, dispatched through a lookup: this handler only
    // runs while the menu is open and focused, so it is not a global binding
    // (same pattern as the context menu).
    const actions = {
      ArrowDown: () => focusAt(index + 1),
      ArrowUp: () => focusAt(index - 1),
      Home: () => focusAt(0),
      End: () => focusAt(items.length - 1),
      ArrowRight: () => { if (isCategory) openCategory(); },
      ArrowLeft: () => {
        const sub = item.closest('.menu-sub');
        if (!sub) return;
        const owner = sub._submenuPortalOwner;
        submenuPortal.close(owner);
        owner?.focus();
      },
      Enter: () => activateItem(),
      ' ': () => activateItem(),
      Escape: () => { closeMenu(); btn.focus(); },
      Tab: () => closeMenu()
    };
    function activateItem() {
      if (isCategory) {
        openCategory();
        return;
      }
      item.click();
      // An activated entry usually closes the menu: hand focus back to the
      // burger button instead of dropping it on the body.
      if (!panel.classList.contains('open')) btn.focus();
    }
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }, true);
})();

// ── SUBMENU CLOSE DELAY ──
// Submenus fade/slide in on hover (CSS), but stay open for a brief moment
// after the pointer leaves so the cursor can travel diagonally from a
// category into its submenu without the flyout snapping shut mid-move.
// Applies to both the burger menu and the right-click context menu since
// they share the .menu-cat[data-sub] / .menu-sub classes.
(function initSubmenuCloseDelay() {
  const SUB_CLOSE_DELAY = 280; // ms — muy leve, solo para salvar el recorrido del cursor
  const TKEY = '_subCloseTimer';

  function clearTimer(el) { if (el[TKEY]) { clearTimeout(el[TKEY]); el[TKEY] = 0; } }
  function openSub(cat) {
    clearTimer(cat);
    const root = cat._submenuPortalRoot || cat.closest('.menu-panel');
    if (!root || !root.classList.contains('open') || document.body.classList.contains('modal-open')) {
      submenuPortal.close(cat);
      return;
    }
    // Switching to a sibling category replaces the current flyout immediately
    // (no overlap). Re-adding .sub-open retriggers the CSS open animation.
    const sib = cat.parentElement ? cat.parentElement.querySelectorAll(':scope > .menu-cat.sub-open') : null;
    if (sib) sib.forEach((el) => {
      if (el !== cat) {
        submenuPortal.close(el);
      }
    });
    if (cat.classList.contains('sub-open')) return;
    cat.classList.add('sub-open');
    cat.setAttribute('aria-expanded', 'true');
    submenuPortal.open(cat);
  }
  function scheduleClose(cat) {
    clearTimer(cat);
    cat[TKEY] = setTimeout(() => {
      cat[TKEY] = 0;
      submenuPortal.close(cat);
    }, SUB_CLOSE_DELAY);
  }

  function categoryForTarget(target) {
    if (!target || !target.closest) return null;
    const category = target.closest('.menu-cat[data-sub]');
    if (category) return category;
    const portaledSubmenu = target.closest('.menu-sub.submenu-portal');
    return portaledSubmenu ? portaledSubmenu._submenuPortalOwner : null;
  }

  document.addEventListener('mouseover', (e) => {
    const cat = categoryForTarget(e.target);
    if (cat) openSub(cat);
  });
  document.addEventListener('focusin', (e) => {
    const cat = categoryForTarget(e.target);
    if (cat) openSub(cat);
  });
  document.addEventListener('mouseout', (e) => {
    const cat = categoryForTarget(e.target);
    if (!cat) return;
    const rt = e.relatedTarget;
    // Leaving a category fades its submenu after a brief delay; also fade any open
    // ancestor submenus if the pointer left their region too (nested flyouts).
    if (!rt || !submenuPortal.belongsTo(cat, rt)) scheduleClose(cat);
    let parent = submenuPortal.parentFor(cat);
    while (parent) {
      if ((!rt || !submenuPortal.belongsTo(parent, rt)) && parent.classList.contains('sub-open')) scheduleClose(parent);
      parent = submenuPortal.parentFor(parent);
    }
  });

})();
// ── HUD AUTO-HIDE (Sincronizado) ──
// Docked toolbar (#kbd-hint) only auto-hides in fullscreen (ghost). In window mode it is chrome.
/* Banner inventory (the floating chrome this array drives):
   - #topbar            window title bar (always; auto-hide in ghost)      — keep
   - #statusbar         footer: scan radar, dims, zoom slider (config)     — keep
   - #kbd-hint          docked action bar (user-collapsible)               — keep
   - #ghost-close       exit-fullscreen pill (fullscreen only)             — keep
   - #mode-hud          view HUD: mode names (B/A) + zoom % (wheel)      — new
   - #slideshow-hud     slideshow controls (hotkey S)                      — keep
   - #viewer-filename   filename banner (config / toast slot)              — keep
   - #nav-container     prev/next arrows                                   — keep
   All of them hide while a dialog is open (body.modal-open) so nothing
   glows through the modal backdrop; toasts are exempt (feedback must read).
   Content hotkeys are swallowed by the keydown guard for the same reason. */
let hudTimer = null;
let cursorOnCanvas = false;
const elementsToHide = [
  { el: $('topbar'), hideClass: 'hud-hidden-top', ghostOnly: false },
  { el: $('statusbar'), hideClass: 'hud-hidden-bottom', ghostOnly: false },
  { el: $('kbd-hint'), hideClass: 'hud-hidden', ghostOnly: true },
  { el: $('ghost-close'), hideClass: 'hud-hidden-fade', ghostOnly: true },
  { el: $('mode-hud'), hideClass: 'hud-hidden-fade', ghostOnly: true },
  { el: $('slideshow-hud'), hideClass: 'hud-hidden-fade', ghostOnly: false },
  { el: $('viewer-filename'), hideClass: 'hud-hidden-fade', ghostOnly: false },
  { el: $('nav-container'), hideClass: 'hud-hidden-fade', ghostOnly: false }
];

// Fullscreen (ghost mode): hide the floating action bar (#kbd-hint) the instant
// the user navigates with the on-screen nav buttons or hotkeys, and keep it
// hidden while the cursor stays over the nav-button surface so rapid flipping
// stays unobstructed. It re-shows once the cursor leaves the nav buttons -
// handled by the nav mouseleave -> resetHudTimer reveal pass below.
function navButtonsHovered() {
  const nav = $('nav-container');
  return !!(nav && nav.matches(':hover'));
}

function hideActionBarOnNavigate() {
  if (!state.isGhost) return;
  if (state.toolbarOpen === false) return; // user-collapsed bar stays collapsed
  const kbd = $('kbd-hint');
  if (kbd) kbd.classList.add('hud-hidden');
}

function resetHudTimer() {
  clearTimeout(hudTimer);
  if (window.CVVideo.active()) { window.CVVideo.reveal(); return; }

  // During crop, keep chrome out of the way — never re-reveal filename/HUD
  if (state.isCropping) {
    const filename = $('viewer-filename');
    if (filename) filename.classList.add('hud-hidden-fade');
    const kbd = $('kbd-hint');
    if (kbd && state.isGhost) kbd.classList.add('hud-hidden');
    const nav = $('nav-container');
    if (nav) nav.classList.add('hud-hidden-fade');
    const zh = $('mode-hud');
    if (zh && state.isGhost) zh.classList.add('hud-hidden-fade');
    const ss = $('slideshow-hud');
    if (ss && state.slideshowActive) ss.classList.add('hud-hidden-fade');
    return;
  }

  const bannerEnabled = state.settings?.app?.bannerAutoHide !== false;
  const navEnabled = state.settings?.app?.navAutoHide !== false;
  // During slideshow always auto-hide floating chrome (incl. presentation bar)
  const forceSlideshowHide = !!state.slideshowActive;

  elementsToHide.forEach(item => {
    if (!item.el) return;
    // Slideshow HUD only while presentation is active
    if (item.el.id === 'slideshow-hud' && !state.slideshowActive) {
      item.el.classList.add('hud-hidden-fade');
      return;
    }
    // Filename banner & nav buttons surface only over the canvas. Off the
    // canvas (over chrome) they always fade out so the viewer chrome stays
    // clear; the per-element toggles (nav/banner) only gate the inactivity
    // idle-hide while the cursor IS over the canvas. The "Show Filename"
    // master toggle hides the banner entirely (even over the canvas).
    if (item.el.id === 'viewer-filename') {
      const showFileName = state.settings?.app?.showFileName !== false;
      if (!showFileName || !(cursorOnCanvas || item.el.matches(':hover') || navButtonsHovered())) {
        item.el.classList.add(item.hideClass);
      } else {
        item.el.classList.remove(item.hideClass);
      }
      return;
    }
    if (item.el.id === 'nav-container') {
      if (cursorOnCanvas || item.el.matches(':hover')) {
        item.el.classList.remove(item.hideClass);
      } else {
        item.el.classList.add(item.hideClass);
      }
      return;
    }
    // Fullscreen: keep the floating action bar hidden while the cursor is over
    // the on-screen nav buttons (active image flipping via buttons/hotkeys).
    // navButtonsHovered() is live, so once the cursor leaves the nav surface
    // this guard passes and the bar is (re)revealed by the line below.
    if (item.el.id === 'kbd-hint' && state.isGhost && state.toolbarOpen !== false && navButtonsHovered()) {
      return;
    }
    item.el.classList.remove(item.hideClass);
    // Ensure docked toolbar never stays hidden after leaving fullscreen
    // (unless the user collapsed the action bar permanently)
    if (item.el.id === 'kbd-hint' && !state.isGhost && state.toolbarOpen !== false) {
      item.el.classList.remove('hud-hidden', 'hud-hidden-fade');
    }
    // The mode HUD manages its own visibility (transient timers); the mouse-idle
    // pass may hide it, but a reveal must not resurrect stale content.
    if (item.el.id === 'mode-hud') {
      return;
    }
  });

  // Skip the idle timer when nothing is configured to auto-hide:
  // banner/nav idle-hide is gated by their toggles, ghost chrome + slideshow
  // always auto-hide while those modes are active.
  if (!bannerEnabled && !navEnabled && !state.isGhost && !forceSlideshowHide) {
    return;
  }

  // No ocultar si el ratón está sobre el HUD
  const isHovering = elementsToHide.some(item => {
    if (!item.el) return false;
    if (item.el.id === 'slideshow-hud' && !state.slideshowActive) return false;
    return item.el.matches(':hover');
  });
  if (isHovering) return;

  const delay = (state.settings && state.settings.app && state.settings.app.hudAutoHideDelay !== undefined)
    ? state.settings.app.hudAutoHideDelay
    : 2000;

  hudTimer = setTimeout(() => {
    if (state.images.length === 0 && !state.isGhost && !state.slideshowActive) return;
    elementsToHide.forEach(item => {
      if (!item.el) return;
      if (item.el.id === 'slideshow-hud') {
        if (state.slideshowActive) item.el.classList.add(item.hideClass);
        return;
      }
      if (item.ghostOnly && !state.isGhost) return;

      if (item.el.id === 'nav-container') {
        // Keep nav buttons anchored to the canvas: still fade after the idle
        // timeout while hovering the image, but never fade while the pointer
        // is over a non-canvas surface.
        if (cursorOnCanvas && (navEnabled || forceSlideshowHide)) item.el.classList.add(item.hideClass);
        return;
      }
      if (item.el.id === 'viewer-filename') {
        if (cursorOnCanvas && (bannerEnabled || forceSlideshowHide)) item.el.classList.add(item.hideClass);
        return;
      }
      // Floating chrome (topbar/statusbar/kbd-hint/zoom-hud) always auto-hides
      // in fullscreen (ghost) and during slideshow; no user toggle for it.
      if (!state.isGhost && !forceSlideshowHide) return;

      // User-collapsed action bar stays collapsed (separate from FS auto-hide)
      if (item.el.id === 'kbd-hint' && state.toolbarOpen === false) return;

      const isTopbarOrStatusbar = (item.el.id === 'topbar' || item.el.id === 'statusbar');
      if (isTopbarOrStatusbar && !state.isGhost) return;
      item.el.classList.add(item.hideClass);
      if (item.el.id === 'zoom-hud') {
        item.el.classList.remove('visible');
      }
    });
  }, delay);
}

// Slideshow control wiring
(function initSlideshowControls() {
  const play = $('ss-play');
  const stop = $('ss-stop');
  const prevBtn = $('ss-prev');
  const nextBtn = $('ss-next');
  const loopBtn = $('ss-loop');
  const interval = $('ss-interval');
  const toolbar = $('btn-slideshow');

  if (play) play.addEventListener('click', (e) => { e.stopPropagation(); toggleSlideshowPlay(); });
  if (stop) stop.addEventListener('click', (e) => { e.stopPropagation(); stopSlideshow(); });
  if (prevBtn) prevBtn.addEventListener('click', (e) => { e.stopPropagation(); slideshowAdvance(-1); });
  if (nextBtn) nextBtn.addEventListener('click', (e) => { e.stopPropagation(); slideshowAdvance(1); });
  if (loopBtn) loopBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleSlideshowLoop(); });
  if (interval) {
    interval.addEventListener('change', (e) => {
      e.stopPropagation();
      setSlideshowIntervalMs(interval.value);
    });
    interval.addEventListener('click', (e) => e.stopPropagation());
  }
  if (toolbar) toolbar.addEventListener('click', () => toggleSlideshowPlay());

  // Hover keeps presentation bar visible; leave restarts idle hide
  const hud = $('slideshow-hud');
  if (hud) {
    hud.addEventListener('mouseenter', () => clearTimeout(hudTimer));
    hud.addEventListener('mouseleave', () => {
      if (typeof resetHudTimer === 'function') resetHudTimer();
    });
  }
})();

// Filename banner & nav buttons surface only while the cursor is over the
// canvas/image area. Derive that from the mousemove target — robust to the
// canvas-layer transform used by zoom/pan (its hit box moves) and to overlays,
// since it respects pointer-events — then run the usual HUD auto-hide pass.
window.addEventListener('mousemove', (e) => {
  const t = e.target;
  cursorOnCanvas = !!(t && (t === canvasL || canvasL.contains(t))) || t === viewerWrap;
  resetHudTimer();
});
elementsToHide.forEach(item => {
  if (item.el) {
    item.el.addEventListener('mouseenter', () => clearTimeout(hudTimer));
    item.el.addEventListener('mouseleave', resetHudTimer);
  }
});

// ── FAVORITES SYSTEM ──
function addFavorite() {
  const idx = state.current;
  if (idx === -1) return;
  const im = state.images[idx];
  if (!im || !im.file || !im.file.path) return;

  const path = im.file.path;
  const favs = state.settings.app.favorites || [];
  if (!favs.includes(path)) {
    favs.push(path);
    state.settings.app.favorites = favs;
    if (isElectron) {
      window.electronAPI.saveSettings(state.settings.app);
    }
    showModeHud(CVI18n.t('hud_added_favorites'));
    updateFavButtonState();
    if (typeof buildSidebar === 'function') buildSidebar();
  }
}

function removeFavorite() {
  const idx = state.current;
  if (idx === -1) return;
  const im = state.images[idx];
  if (!im || !im.file || !im.file.path) return;

  const path = im.file.path;
  const favs = state.settings.app.favorites || [];
  const index = favs.indexOf(path);
  if (index !== -1) {
    favs.splice(index, 1);
    state.settings.app.favorites = favs;
    if (isElectron) {
      window.electronAPI.saveSettings(state.settings.app);
    }
    showModeHud(CVI18n.t('hud_removed_favorites'));
    updateFavButtonState();
    if (typeof buildSidebar === 'function') buildSidebar();
  }
}

function toggleFavorite() {
  if (window.CVYouTube.active()) return;
  const idx = state.current;
  if (idx === -1) return;
  const im = state.images[idx];
  if (!im || !im.file || !im.file.path) return;
  const path = im.file.path;
  const favs = state.settings.app.favorites || [];
  if (favs.includes(path)) {
    removeFavorite();
  } else {
    addFavorite();
  }
}

// Toggle favorite for a specific image path (used by the thumb context menu,
// which can favorite an image that isn't the currently displayed one).
function toggleFavoritePath(filePath) {
  if (!filePath) return;
  const favs = state.settings.app.favorites || [];
  const index = favs.indexOf(filePath);
  if (index === -1) {
    favs.push(filePath);
    showToast(CVI18n.t('hud_added_favorites'), 'success');
  } else {
    favs.splice(index, 1);
    showToast(CVI18n.t('hud_removed_favorites'), 'info');
  }
  state.settings.app.favorites = favs;
  if (isElectron) {
    window.electronAPI.saveSettings(state.settings.app);
  }
  updateFavButtonState();
  if (typeof buildSidebar === 'function') buildSidebar();
}

function updateFavButtonState() {
  const btn = $('btn-fav');
  if (!btn) return;

  const im = state.images[state.current];
  const favs = state.settings.app.favorites || [];
  const isFav = !!(im && im.file && im.file.path && favs.includes(im.file.path));
  // Keep the SVG in place; CSS fills the same star when selected.
  btn.classList.toggle('favorited', isFav);
  btn.setAttribute('aria-pressed', String(isFav));
}

function syncFavoritesToggleButtonState() {
  const btn = $('btn-toggle-favs');
  if (!btn) return;
  const showing = !!state.showingFavs;
  const tooltip = CVI18n.t(showing ? 'sidebar_show_full_gallery' : 'sidebar_show_favorites');
  btn.setAttribute('data-tooltip', tooltip);
  btn.removeAttribute('title');
  btn.setAttribute('aria-label', tooltip);
  btn.setAttribute('aria-pressed', String(showing));
  btn.classList.toggle('active', showing);
  if (ttAnchor === btn && ttCard && !ttCard.hidden) ttShow(btn);
}

async function toggleFavoritesView() {
  if (window.CVWorkspace.isEditing()) return;
  if (state.showingFavs) {
    await window.CVWorkspace.leaveFavoritesView();
    return;
  }
  const favorites = state.settings.app.favorites || [];
  const valid = isElectron ? await window.electronAPI.validatePaths(favorites) : favorites;
  if (!valid.length) {
    showToast(CVI18n.t('toast_no_favorites_on_disk'), 'info');
    return;
  }
  if (isElectron) await window.electronAPI.registerPaths(valid);
  const model = window.CVWorkspace.model;
  const validKeys = new Set(valid.map(filePath => window.CVTabs.pathKey(filePath)));
  const existing = model.tabs.find(tab => tab.source === 'favorites' && tab.image?.file?.path &&
    validKeys.has(window.CVTabs.pathKey(tab.image.file.path)));
  if (existing) await window.CVWorkspace.activate(existing.id, { force: true });
  else await openImagePath(valid[0], { source: 'favorites', reusePath: false, keepWelcome: true });
  if (state.showingFavs && !state.sidebarOpen) ensureSidebarOpen();
}

$('btn-fav').addEventListener('click', toggleFavorite);
$('btn-toggle-favs').addEventListener('click', toggleFavoritesView);

// ── CUSTOM CONFIRMATION DIALOG ──
let confirmCallback = null;

$('btn-confirm-cancel').addEventListener('click', () => {
  closeModal('modal-cyber-confirm');
});
$('btn-confirm-ok').addEventListener('click', () => {
  closeModal('modal-cyber-confirm');
  if (confirmCallback) confirmCallback();
});

function showCyberConfirm({ title, message, detail, danger = true, icon, onConfirm }) {
  $('confirm-title-text').textContent = title;
  $('confirm-message').textContent = message;
  $('confirm-detail').textContent = detail || '';
  confirmCallback = onConfirm;
  
  const box = document.querySelector('.confirm-modal-box');
  const iconBox = $('confirm-icon-box');
  const okBtn = $('btn-confirm-ok');

  if (danger) {
    box.style.borderColor = 'var(--cyber-accent2)';
    box.style.boxShadow = '0 0 25px rgba(var(--cyber-accent2-rgb), 0.25)';
  } else {
    box.style.borderColor = 'var(--cyber-accent)';
    box.style.boxShadow = '0 0 25px rgba(var(--cyber-accent-rgb), 0.25)';
  }

  // The glyph carries the status colour and nothing else: the shared confirm
  // box uses the neutral text tone, and only a danger action inherits the
  // alert tint. Callers may pass their own icon name from MENU_ICONS.
  const glyph = icon || (danger ? 'trash' : 'alert');
  const glyphSvg = iconHtml(glyph);
  if (glyphSvg) iconBox.innerHTML = glyphSvg;
  iconBox.style.color = danger ? 'var(--cyber-accent2-ink)' : 'var(--cyber-text-soft-3)';

  $('btn-confirm-cancel').querySelector('.btn-label').textContent = CVI18n.pack().config_cancel;
  okBtn.querySelector('.btn-label').textContent = CVI18n.pack().confirm_action;
  okBtn.classList.toggle('btn-danger', danger);
  okBtn.classList.toggle('btn-primary', !danger);
  
  openModal('modal-cyber-confirm');
}

// ── PROPERTIES PANEL ──
let propsNativePath = null;
let propsSummaryText = '';
let propsYoutubePosition = '';
let propsRequestToken = 0;

function formatYoutubePlaylistPosition(index, count, i18nLang) {
  const current = Math.max(0, Number.isSafeInteger(index) ? index : 0) + 1;
  if (!Number.isSafeInteger(count) || count <= 0) return String(current);
  return (i18nLang.props_playlist_position_format)
    .replace('{current}', String(current))
    .replace('{total}', String(count));
}

window.addEventListener('cv-youtube-info', event => {
  const modal = $('modal-properties');
  if (!modal?.classList.contains('active') || modal.dataset.source !== 'youtube') return;
  const image = state.images[state.current];
  const source = image && window.CVYouTubeSource.from(image);
  if (!source?.playlistId) return;

  const i18nLang = CVI18n.pack();
  const info = event.detail || {};
  const index = Number.isSafeInteger(info.index) ? info.index : state.youtubeIndex;
  const count = Number.isSafeInteger(info.count) ? info.count : 0;
  const position = formatYoutubePlaylistPosition(index, count, i18nLang);
  if (position === propsYoutubePosition) return;

  propsYoutubePosition = position;
  $('props-index').textContent = position;
  $('props-readout').textContent = `${i18nLang.props_youtube_playlist} · ${position}`;
  const label = `${i18nLang.props_k_playlist_position}:`;
  const lines = propsSummaryText ? propsSummaryText.split('\n') : [];
  const lineIndex = lines.findIndex(line => line.startsWith(label));
  const summaryLine = `${label} ${position}`;
  if (lineIndex >= 0) lines[lineIndex] = summaryLine;
  else lines.push(summaryLine);
  propsSummaryText = lines.filter(Boolean).join('\n');
});

function openPropertiesForCurrent() {
  if (!checkImageLoaded()) return;
  const im = state.images[state.current];
  const fpath = im ? imageDiskPath(im) : '';
  showPropertiesPanel(fpath);
}

// Clipboard/dropped mime → file extension accepted by the wallpaper cache.
const WALLPAPER_MIME_EXTS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp'
};

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Set an in-memory image (pasted from the clipboard or dropped from a browser,
 * i.e. no file on disk) as wallpaper: the bytes are sent to the main process,
 * which materializes them to the wallpaper cache and applies them.
 * @returns {Promise<boolean>} true when the flow was handled (success or a
 *   shown error), false when it could not run (no usable in-memory image).
 */
async function setWallpaperFromMemory(im, style) {
  if (!im || !im.url || !isElectron || !window.electronAPI || !window.electronAPI.setWallpaperFromData) {
    return false;
  }
  try {
    const res = await fetch(im.url);
    if (!res.ok) return false;
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
      || (im.file && im.file.type) || '';
    const ext = WALLPAPER_MIME_EXTS[mime];
    if (!ext) return false;
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) return false;
    const r = await window.electronAPI.setWallpaperFromData(arrayBufferToBase64(buf), ext, style);
    if (r && r.success) {
      showToast(CVI18n.t('toast_wallpaper_set'), 'success');
      return true;
    }
    showToast((r && r.error) || (CVI18n.t('toast_wallpaper_err')), 'danger');
    return true;
  } catch (err) {
    console.error('Error setting wallpaper from memory:', err);
    return false;
  }
}

async function setAsWallpaper(targetPath, style = 'fill') {
  if (window.CVFormats.isPlayable(targetPath || state.images[state.current])) return;
  const im = state.current >= 0 ? state.images[state.current] : null;
  const p = targetPath || (im ? imageDiskPath(im) : null);
  if (!p) {
    // No file on disk (image pasted from the clipboard or dropped from a
    // browser): materialize the in-memory image instead of asking to load one.
    if (await setWallpaperFromMemory(im, style)) return;
    showToast(CVI18n.t('toast_load_image_first'), 'warn');
    return;
  }
  if (!isElectron || !window.electronAPI || !window.electronAPI.setWallpaper) {
    showToast(CVI18n.t('toast_web_mode_unavailable'), 'warn');
    return;
  }
  try {
    const res = await window.electronAPI.setWallpaper(p, style);
    if (res && res.success) {
      showToast(CVI18n.t('toast_wallpaper_set'), 'success');
    } else {
      const msg = res?.error || (CVI18n.t('toast_wallpaper_err'));
      showToast(msg, 'danger');
    }
  } catch (err) {
    console.error('Error setting desktop wallpaper:', err);
    showToast(CVI18n.t('toast_wallpaper_err'), 'danger');
  }
}

function buildPropsBadges(name, fpath, isFav, youtube = false) {
  const host = $('props-badges');
  if (!host) return;
  host.innerHTML = '';
  if (youtube) {
    const badge = document.createElement('span');
    badge.className = 'props-badge';
    badge.textContent = 'YOUTUBE';
    host.appendChild(badge);
    return;
  }
  const ext = name.includes('.') ? name.split('.').pop().toUpperCase() : '';
  if (ext) {
    const b = document.createElement('span');
    b.className = 'props-badge';
    b.textContent = ext;
    host.appendChild(b);
  }
  if (formatLikelyHasAlpha(name || fpath)) {
    const b = document.createElement('span');
    b.className = 'props-badge badge-alpha';
    b.textContent = 'ALPHA';
    host.appendChild(b);
  }
  if (isFav) {
    const b = document.createElement('span');
    b.className = 'props-badge badge-fav';
    b.textContent = 'FAV';
    host.appendChild(b);
  }
}

function formatPropsDate(ms, lang) {
  if (ms == null || !Number.isFinite(Number(ms))) return '-';
  try {
    return new Date(Number(ms)).toLocaleString(
      CVI18n.languages ? CVI18n.languages.intlLocale(lang || CVI18n.language()) : undefined
    );
  } catch (_) {
    return '-';
  }
}

/** Find the open-list entry that owns a file path, preferring the current one. */
function findImageEntryByPath(filePath) {
  if (!filePath) return null;
  const norm = (p) => String(p || '').replace(/\//g, '\\').toLowerCase();
  const target = norm(filePath);
  if (!target) return null;
  const current = state.images[state.current];
  const currentPath = (current && ((current.file && current.file.path) || current.path)) || '';
  if (currentPath && norm(currentPath) === target) return current;
  return (state.images || []).find((entry) => {
    const entryPath = (entry && ((entry.file && entry.file.path) || entry.path)) || '';
    return entryPath && norm(entryPath) === target;
  }) || null;
}

async function showPropertiesPanel(rawPath) {
  // A sidebar card can ask for Properties on its own file without opening it,
  // so resolve the entry from the requested path before falling back to the
  // image currently on screen.
  const requestedPath = typeof rawPath === 'string' ? rawPath.trim() : '';
  const currentIm = state.images[state.current];
  let im = requestedPath ? findImageEntryByPath(requestedPath) : null;
  if (!im && requestedPath) {
    const fallbackName = requestedPath.split(/[\\/]/).pop() || '';
    im = { file: { name: fallbackName, path: requestedPath }, url: null, thumbUrl: '', w: 0, h: 0, loaded: false };
  }
  if (!im) im = currentIm;
  if (!im) return;
  const requestToken = ++propsRequestToken;
  const openedForCurrent = state.images[state.current] === im;
  const isCurrentEntry = () => state.images[state.current] === im;

  const lang = (state.settings && state.settings.app && state.settings.app.language) || 'en';
  const i18nLang = CVI18n.pack();
  const youtube = window.CVYouTubeSource.isYouTube(im);
  const source = youtube ? window.CVYouTubeSource.from(im) : null;
  const videoInfo = youtube ? window.CVYouTube.info : null;
  const audio = window.CVFormats.isAudio(im);
  const video = window.CVFormats.isVideo(im);
  const playlist = !!source?.playlistId;
  const youtubeLink = youtube ? window.CVYouTubeSource.copyUrl(im) : '';
  const sourceType = playlist ? i18nLang.props_youtube_playlist : i18nLang.props_youtube_video;
  const playlistIndex = videoInfo?.index ?? state.youtubeIndex ?? 0;
  const playlistCount = videoInfo?.count || 0;
  const position = playlist ? formatYoutubePlaylistPosition(playlistIndex, playlistCount, i18nLang) : '';
  propsYoutubePosition = youtube && playlist ? position : '';
  const localizeLabel = (id, key) => {
    const el = $(id);
    el.dataset.i18n = key;
    el.textContent = i18nLang[key] || key;
  };
  $('modal-properties').dataset.source = youtube ? 'youtube' : 'file';
  $('modal-properties').dataset.previewKind = youtube ? 'youtube' : audio ? 'audio' : video ? 'video' : 'image';
  localizeLabel('props-intro', youtube ? 'props_intro_youtube' : 'props_intro');
  localizeLabel('props-file-section-label', youtube ? 'props_section_source' : 'props_section_file');
  localizeLabel('props-path-key', youtube ? 'props_k_link' : 'props_k_path');
  localizeLabel('props-index-key', youtube ? 'props_k_playlist_position' : 'props_k_index');
  localizeLabel('props-preview-label', youtube ? 'props_section_youtube' : 'props_preview_lbl');
  const copyPathButton = $('props-copy-path');
  copyPathButton.dataset.i18nTitle = 'props_copy_path_tooltip';
  copyPathButton.setAttribute('aria-label', i18nLang.props_copy_path || CVI18n.t('props_copy_path'));
  setCyberTooltip(copyPathButton, i18nLang.props_copy_path_tooltip);
  for (const id of ['props-size', 'props-created', 'props-modified']) $(id).closest('.props-row').hidden = youtube;
  $('props-index').closest('.props-row').hidden = youtube && !playlist;
  $('props-fav').closest('.props-row').hidden = youtube;
  $('props-native-btn').hidden = youtube;
  $('props-show-folder').hidden = youtube;
  $('props-video-preview').hidden = youtube || !video;
  $('props-youtube-preview').hidden = !youtube;
  const youtubeThumbnail = $('props-youtube-thumbnail');
  youtubeThumbnail.onload = null;
  youtubeThumbnail.onerror = null;
  youtubeThumbnail.hidden = true;
  if (youtube) {
    const videoId = videoInfo?.videoId || state.youtubeVideoId || source?.videoId || '';
    if (window.CVYouTubeSource.VIDEO_ID.test(videoId)) {
      const requestToken = (Number(youtubeThumbnail.dataset.requestToken) || 0) + 1;
      const candidates = ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault'];
      let candidateIndex = 0;
      let bestLowResolution = null;
      youtubeThumbnail.dataset.requestToken = String(requestToken);
      youtubeThumbnail.dataset.videoId = videoId;
      const isCurrentRequest = () => $('modal-properties').dataset.source === 'youtube' &&
        youtubeThumbnail.dataset.videoId === videoId && youtubeThumbnail.dataset.requestToken === String(requestToken);
      const loadNextThumbnail = () => {
        if (!isCurrentRequest()) return;
        if (candidateIndex >= candidates.length) {
          if (bestLowResolution) {
            const showAvailableThumbnail = () => {
              if (!isCurrentRequest()) return;
              youtubeThumbnail.hidden = false;
              $('props-youtube-preview').hidden = true;
            };
            const showFallback = () => {
              if (!isCurrentRequest()) return;
              youtubeThumbnail.hidden = true;
              $('props-youtube-preview').hidden = false;
            };
            if (youtubeThumbnail.src === bestLowResolution.src && youtubeThumbnail.complete && youtubeThumbnail.naturalWidth > 0) {
              showAvailableThumbnail();
            } else {
              youtubeThumbnail.hidden = true;
              $('props-youtube-preview').hidden = false;
              youtubeThumbnail.onload = showAvailableThumbnail;
              youtubeThumbnail.onerror = showFallback;
              youtubeThumbnail.src = bestLowResolution.src;
            }
          } else {
            youtubeThumbnail.hidden = true;
            $('props-youtube-preview').hidden = false;
          }
          return;
        }
        const thumbnailUrl = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${candidates[candidateIndex++]}.jpg`;
        if (youtubeThumbnail.src === thumbnailUrl && youtubeThumbnail.complete && youtubeThumbnail.naturalWidth > 0) {
          youtubeThumbnail.onload();
        } else {
          youtubeThumbnail.src = thumbnailUrl;
        }
      };
      youtubeThumbnail.onload = () => {
        if (!isCurrentRequest()) return;
        // YouTube may return a tiny placeholder image with a successful HTTP
        // response when a requested resolution is unavailable.
        if (youtubeThumbnail.naturalWidth < 240) {
          if (youtubeThumbnail.naturalWidth > 0 &&
              (!bestLowResolution || youtubeThumbnail.naturalWidth > bestLowResolution.width)) {
            bestLowResolution = { src: youtubeThumbnail.src, width: youtubeThumbnail.naturalWidth };
          }
          loadNextThumbnail();
          return;
        }
        youtubeThumbnail.hidden = false;
        $('props-youtube-preview').hidden = true;
      };
      youtubeThumbnail.onerror = () => {
        loadNextThumbnail();
      };
      loadNextThumbnail();
    } else {
      youtubeThumbnail.removeAttribute('src');
    }
  } else {
    youtubeThumbnail.removeAttribute('src');
  }

  const fpath = (im.file && im.file.path) || im.path || requestedPath || '';
  const name = (im.file && im.file.name) || (fpath ? fpath.split(/[\\/]/).pop() : '-');
  propsNativePath = youtube ? youtubeLink : fpath;
  const stillShowing = () => requestToken === propsRequestToken &&
    Boolean($('modal-properties')?.classList.contains('active')) &&
    propsNativePath === fpath;

  // Only the open image can borrow the viewer's decoded dimensions; another
  // card's file is measured asynchronously below.
  let w = im.w || (openedForCurrent ? mainImg.naturalWidth : 0) || 0;
  let h = im.h || (openedForCurrent ? mainImg.naturalHeight : 0) || 0;
  const ext = name.includes('.') ? name.split('.').pop().toUpperCase() : '';
  const mime = mimeFromPath(name || fpath);
  const mediaSection = $('props-dims').closest('.props-section');
  const sectionTitle = mediaSection.querySelector('.props-section-label');
  sectionTitle.dataset.i18n = 'props_section_properties';
  sectionTitle.textContent = i18nLang[sectionTitle.dataset.i18n];
  const audioCodecRow = $('props-audio-codec-row');
  const audioCodecValue = $('props-audio-codec');
  audioCodecRow.hidden = true;
  audioCodecValue.textContent = '-';
  for (const id of ['props-dims', 'props-ratio', 'props-mp']) $(id).closest('.props-row').style.display = audio || youtube ? 'none' : '';
  $('props-duration-row').hidden = !audio;
  $('props-duration').textContent = audio && Number.isFinite(im.duration) ? window.CVFormats.formatTime(im.duration) : '-';
  let ratio = formatAspectRatio(w, h);
  let mp = formatMegapixels(w, h);
  const entryIndex = state.images.indexOf(im);
  const idx = entryIndex >= 0 ? (entryIndex + 1) : (state.current >= 0 ? (state.current + 1) : 0);
  const total = state.images.length || 0;
  const favs = (state.settings && state.settings.app && state.settings.app.favorites) || [];
  const isFav = !!(fpath && favs.includes(fpath));

  // Instant fields
  if ($('props-name')) $('props-name').textContent = name || '-';
  const copyNameButton = $('props-copy-name');
  if (copyNameButton) {
    copyNameButton.dataset.i18nTitle = 'props_copy_name_tooltip';
    copyNameButton.setAttribute('aria-label', i18nLang.props_copy_name_tooltip || CVI18n.t('props_copy_name_tooltip'));
    setCyberTooltip(copyNameButton, i18nLang.props_copy_name_tooltip);
    copyNameButton.disabled = !name || name === '-';
  }
  if ($('props-format')) {
    $('props-format').textContent = youtube ? sourceType : mime ? (ext + ' · ' + mime) : (ext || '-');
  }
  if ($('props-dims')) $('props-dims').textContent = (w && h) ? (w + ' × ' + h + ' px') : '-';
  if ($('props-ratio')) $('props-ratio').textContent = ratio;
  if ($('props-mp')) $('props-mp').textContent = mp;
  if ($('props-index')) {
    $('props-index').textContent = youtube ? position : (total && idx) ? (idx + ' / ' + total) : '-';
  }
  if ($('props-fav')) {
    $('props-fav').textContent = isFav
      ? CVI18n.t('props_fav_yes')
      : CVI18n.t('props_fav_no');
  }
  if ($('props-size')) {
    $('props-size').textContent = (im.size || im.size === 0) ? formatBytes(im.size) : '…';
  }
  if ($('props-created')) $('props-created').textContent = '…';
  if ($('props-modified')) $('props-modified').textContent = '…';
  if ($('props-path')) {
    const fullPath = youtube ? youtubeLink : fpath || '-';
    const extension = youtube ? '' : splitFilenameExtension(name).extension;
    const pathParts = extension && fullPath.toLowerCase().endsWith(extension.toLowerCase())
      ? { base: fullPath.slice(0, -extension.length), extension }
      : { base: fullPath, extension: '' };
    $('props-path-base').textContent = pathParts.base || '-';
    $('props-path-extension').textContent = pathParts.extension;
    setCyberTooltipWhenTruncated($('props-path-tooltip'), fullPath, $('props-path-base'));
  }
  if ($('props-readout')) {
    $('props-readout').hidden = audio;
    $('props-readout').textContent = youtube ? [sourceType, position].filter(Boolean).join(' · ') : (w && h)
      ? (w + ' × ' + h + ' PX  ·  ' + ratio + '  ·  ' + mp)
      : '—';
  }
  buildPropsBadges(name, fpath, isFav, youtube);

  const preview = $('props-preview');
  if (preview) {
    preview.onerror = null;
    preview.onload = null;
    preview.classList.toggle('props-preview--audio', audio);
    preview.classList.toggle('props-preview--video', video);
    const currentPreviewUrl = openedForCurrent ? mainImg.getAttribute('src') : '';
    const filePreviewUrl = fpath ? mediaUrl(fpath, im.diskRevision || null) : '';
    const previewUrl = youtube ? ''
      : audio ? 'assets/audio-thumbnail.svg'
      : video ? im.thumbUrl
      : (currentPreviewUrl || filePreviewUrl || im.thumbUrl || '');
    if (video) {
      preview.onerror = () => {
        if ($('modal-properties').dataset.previewKind !== 'video') return;
        preview.style.display = 'none';
        $('props-video-preview').hidden = false;
      };
      preview.onload = () => {
        if ($('modal-properties').dataset.previewKind !== 'video') return;
        $('props-video-preview').hidden = true;
      };
    } else if (audio) {
      preview.onerror = () => {
        if ($('modal-properties').dataset.previewKind !== 'audio' || preview.src.endsWith('/assets/audio-thumbnail.svg')) return;
        preview.src = 'assets/audio-thumbnail.svg';
      };
    }
    if (previewUrl) {
      preview.src = previewUrl;
      preview.style.display = '';
      if (video && preview.complete && preview.naturalWidth > 0) preview.onload();
    } else {
      preview.removeAttribute('src');
      preview.style.display = 'none';
      if (video && !youtube) $('props-video-preview').hidden = false;
    }
  }

  // Footer tooltips (i18n may already set via data-i18n-title; reinforce native tip)
  if ($('props-native-btn')) {
    setCyberTooltip($('props-native-btn'), CVI18n.t('props_native_tooltip'));
  }

  const summaryEntry = (key, value) => {
    const text = value == null ? '' : String(value).trim();
    return text && text !== '-' ? `${i18nLang[key] || key}: ${text}` : '';
  };
  const summaryFormat = youtube ? sourceType : mime ? `${ext ? ext + ' · ' : ''}${mime}` : ext;
  const buildSummary = (sizeValue, createdValue = null, modifiedValue = null) => {
    if (youtube) {
      return [
        summaryEntry('props_k_name', name),
        summaryEntry('props_k_format', sourceType),
        summaryEntry('props_k_link', youtubeLink),
        playlist ? summaryEntry('props_k_playlist_position', propsYoutubePosition) : ''
      ].filter(Boolean).join('\n');
    }
    return [
      summaryEntry('props_k_name', name),
      summaryEntry('props_k_format', summaryFormat),
      audio && Number.isFinite(im.duration)
        ? summaryEntry('audio_duration', window.CVFormats.formatTime(im.duration)) : '',
      !audio && w && h ? summaryEntry('props_k_dims', `${w} × ${h} px`) : '',
      !audio ? summaryEntry('props_k_ratio', ratio) : '',
      !audio ? summaryEntry('props_k_mp', mp) : '',
      (sizeValue || sizeValue === 0) ? summaryEntry('props_k_size', formatBytes(sizeValue)) : '',
      createdValue != null ? summaryEntry('props_k_created', formatPropsDate(createdValue, lang)) : '',
      modifiedValue != null ? summaryEntry('props_k_modified', formatPropsDate(modifiedValue, lang)) : '',
      summaryEntry('props_k_path', fpath)
    ].filter(Boolean).join('\n');
  };
  propsSummaryText = buildSummary(im.size);

  if (typeof pauseSlideshow === 'function') pauseSlideshow();
  const isMp3 = audio && /\.mp3$/i.test(fpath) && isElectron && Boolean(window.electronAPI?.readMp3Tags);
  if (!isMp3) window.CVMp3TagEditor?.reset();
  openModal('modal-properties');
  if (youtube) return;

  // A card that is not the open image has not been decoded yet, so its
  // dimensions, duration and cover are read here from the file itself.
  // Fresh size / dates are read from disk below; the probes reuse them when
  // they resolve to rebuild the summary with the measured dimensions.
  let size = im.size;
  let modified = null;
  let created = null;
  const applyProbedDimensions = (nextW, nextH) => {
    if (!(nextW > 0 && nextH > 0)) return;
    w = nextW;
    h = nextH;
    ratio = formatAspectRatio(w, h);
    mp = formatMegapixels(w, h);
    im.w = nextW;
    im.h = nextH;
    if ($('props-dims')) $('props-dims').textContent = nextW + ' × ' + nextH + ' px';
    if ($('props-ratio')) $('props-ratio').textContent = ratio;
    if ($('props-mp')) $('props-mp').textContent = mp;
    if ($('props-readout')) {
      $('props-readout').hidden = audio;
      $('props-readout').textContent = nextW + ' × ' + nextH + ' PX  ·  ' + ratio + '  ·  ' + mp;
    }
    propsSummaryText = buildSummary(size, created, modified);
  };
  const probeUrl = fpath ? mediaUrl(fpath, im.diskRevision || null) : '';
  if (probeUrl) {
    if (!audio && !video && !(w > 0 && h > 0)) {
      const probe = new Image();
      probe.onload = () => {
        if (!stillShowing()) return;
        applyProbedDimensions(probe.naturalWidth, probe.naturalHeight);
      };
      probe.src = probeUrl;
    } else if (video && !(w > 0 && h > 0)) {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.muted = true;
      probe.onloadedmetadata = () => {
        if (!stillShowing()) return;
        applyProbedDimensions(probe.videoWidth, probe.videoHeight);
      };
      probe.src = probeUrl;
    } else if (audio && !Number.isFinite(im.duration)) {
      const probe = document.createElement('audio');
      probe.preload = 'metadata';
      probe.onloadedmetadata = () => {
        const duration = probe.duration;
        if (!Number.isFinite(duration)) return;
        im.duration = duration;
        if (!stillShowing()) return;
        if ($('props-duration')) $('props-duration').textContent = window.CVFormats.formatTime(duration);
        propsSummaryText = buildSummary(size, created, modified);
      };
      probe.src = probeUrl;
    }
  }

  if ((audio || video) && isElectron && fpath && window.electronAPI.getThumbnail) {
    window.electronAPI.getThumbnail(fpath, { priority: true, coverArt: audio }).then(thumbUrl => {
      if (!thumbUrl) return;
      if (video) {
        im.thumbUrl = thumbUrl;
        recordCachedThumb(fpath, thumbUrl);
      }
      if (!stillShowing() || (openedForCurrent && !isCurrentEntry()) ||
          $('modal-properties').dataset.previewKind !== (audio ? 'audio' : 'video')) return;
      if (isMp3 && window.CVMp3TagEditor?.isActive()) return;
      preview.src = thumbUrl;
      preview.style.display = '';
    }).catch(() => { /* keep the local media fallback */ });
  }

  // Fresh size / dates from disk
  if (isElectron && fpath && window.electronAPI.getFileInfo) {
    try {
      const info = await window.electronAPI.getFileInfo(fpath);
      if (info) {
        size = info.size;
        modified = info.modified;
        created = info.created;
        if (Number.isFinite(info.size)) {
          im.size = info.size;
          if (im.file) im.file.size = info.size;
        }
      }
    } catch (_) { /* keep fallbacks */ }
  }
  if (!stillShowing() || (openedForCurrent && !isCurrentEntry())) {
    return;
  }
  if ($('props-size')) {
    $('props-size').textContent = (size || size === 0) ? formatBytes(size) : '-';
  }
  if ($('props-modified')) $('props-modified').textContent = formatPropsDate(modified, lang);
  if ($('props-created')) $('props-created').textContent = formatPropsDate(created, lang);

  propsSummaryText = buildSummary(size, created, modified);

  if (isMp3 && window.CVMp3TagEditor) {
    void window.CVMp3TagEditor.open(fpath, im, {
      beforeSave: async (targetPath, savedIm) => {
        if (state.images[state.current] === savedIm && window.CVVideo?.active?.()) {
          const released = window.CVVideo.releaseMediaHandle?.();
          if (released) {
            await new Promise(resolve => setTimeout(resolve, 40));
            return { released };
          }
        }
        return null;
      },
      onSaved: async (res, savedPath, savedIm) => {
        if (Number.isFinite(res.size)) {
          savedIm.size = res.size;
          if (savedIm.file) savedIm.file.size = res.size;
          if ($('props-size')) $('props-size').textContent = formatBytes(res.size);
        }
        if (Number.isFinite(res.modified) && $('props-modified')) {
          $('props-modified').textContent = formatPropsDate(res.modified, lang);
        }
        propsSummaryText = buildSummary(savedIm.size, created, res.modified ?? modified);

        if (isElectron && window.electronAPI?.getThumbnail) {
          try {
            const thumbUrl = await window.electronAPI.getThumbnail(savedPath, { priority: true, coverArt: true });
            if (thumbUrl) recordCachedThumb(savedPath, thumbUrl);
          } catch (_) { /* optional */ }
        }

        window.CVAudioVisuals?.refreshTags?.();
      },
      afterSave: async (saveCtx, _ok, _res, savedPath, savedIm) => {
        if (!saveCtx?.released || state.images[state.current] !== savedIm) return;
        const { wasPlaying, resumeAt } = saveCtx.released;
        savedIm.videoTime = resumeAt;
        savedIm.pausedOnTabReturn = !wasPlaying;
        try {
          const mediaUrl = await window.electronAPI.toMediaUrl(savedPath);
          if (mediaUrl && state.images[state.current] === savedIm) {
            window.CVVideo.load(savedIm, mediaUrl, () => {}, { play: wasPlaying, time: resumeAt });
          }
        } catch (_) { /* keep UI intact if media reload fails */ }
      }
    });
  }

  if (video && isElectron && fpath && window.electronAPI.getVideoAudioCodec) {
    // Cached verdicts paint the row instantly; silent videos show it too.
    if (im.audioProbe === 'unavailable') {
      audioCodecValue.textContent = CVI18n.t('props_no_audio');
      audioCodecRow.hidden = false;
    } else if (im.audioProbe === 'available' && im.audioCodec) {
      audioCodecValue.textContent = im.audioCodec;
      audioCodecRow.hidden = false;
    }
    window.electronAPI.getVideoAudioCodec(fpath).then(result => {
      if (!result || !result.ok || !stillShowing() || (openedForCurrent && !isCurrentEntry()) ||
          $('modal-properties').dataset.previewKind !== 'video') return;
      im.audioProbe = result.codec ? 'available' : 'unavailable';
      im.audioCodec = result.codec;
      audioCodecValue.textContent = result.codec || CVI18n.t('props_no_audio');
      audioCodecRow.hidden = false;
    }).catch(() => { /* codec metadata is optional */ });
  }
}

if ($('props-native-btn')) {
  $('props-native-btn').addEventListener('click', () => {
    if (propsNativePath && isElectron && window.electronAPI.openNativeProperties) {
      window.electronAPI.openNativeProperties(propsNativePath);
    }
  });
}

if ($('props-copy-name')) {
  $('props-copy-name').addEventListener('click', async () => {
    const i18nLang = CVI18n.pack();
    const nameText = ($('props-name')?.textContent || '').trim();
    if (!nameText || nameText === '-') return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(nameText);
      } else if (isElectron && window.electronAPI && window.electronAPI.copyText) {
        await window.electronAPI.copyText(nameText);
      } else {
        throw new Error('no clipboard');
      }
      showToast(i18nLang.toast_name_copied, 'success');
    } catch (_) {
      showToast(i18nLang.toast_copy_error, 'error');
    }
  });
}

if ($('props-copy-path')) {
  $('props-copy-path').addEventListener('click', async () => {
    const i18nLang = CVI18n.pack();
    if (!propsNativePath) {
      showToast(i18nLang.toast_path_not_found, 'error');
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(propsNativePath);
      } else if (isElectron && window.electronAPI && window.electronAPI.copyText) {
        await window.electronAPI.copyText(propsNativePath);
      } else {
        throw new Error('no clipboard');
      }
      showToast(CVI18n.t($('modal-properties').dataset.source === 'youtube' ? 'youtube_link_copied' : 'toast_path_copied'), 'success');
    } catch (_) {
      showToast(i18nLang.toast_copy_error, 'error');
    }
  });
}

if ($('props-copy-summary')) {
  $('props-copy-summary').addEventListener('click', async () => {
    const i18nLang = CVI18n.pack();
    const text = propsSummaryText || '';
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else if (isElectron && window.electronAPI && window.electronAPI.copyText) {
        await window.electronAPI.copyText(text);
      } else {
        throw new Error('no clipboard');
      }
      showToast(i18nLang.toast_summary_copied, 'success');
    } catch (_) {
      showToast(i18nLang.toast_copy_error, 'error');
    }
  });
}

if ($('props-show-folder')) {
  $('props-show-folder').addEventListener('click', () => {
    if (propsNativePath && isElectron && window.electronAPI.showItemInFolder) {
      window.electronAPI.showItemInFolder(propsNativePath);
    } else if ($('btn-show-folder')) {
      $('btn-show-folder').click();
    }
  });
}

if ($('btn-props')) {
  $('btn-props').addEventListener('click', openPropertiesForCurrent);
}

function wireFooterPropsHit(id) {
  const el = $(id);
  if (!el) return;
  const open = (e) => {
    if (e) e.preventDefault();
    if (state.current >= 0 && state.images[state.current]) openPropertiesForCurrent();
  };
  el.addEventListener('click', open);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') open(e);
  });
}
wireFooterPropsHit('footer-size');
wireFooterPropsHit('footer-weight');

// ── INIT ──
window.CVWorkspace.initialize();
syncEmptyState();
updateCounter();
resetHudTimer();

// Warm the settings panel once the app goes idle. The first real open used to
// pay the cold style, layout, font and compositor work of the whole config
// subtree at click time, which showed as a one-off lag. One invisible frame
// here pays that cost at startup instead, so the first open behaves like the
// warm ones. Display comes from the .config-warming class, never .active, so
// open/close bookkeeping (focus stack, body flag) never sees this frame.
function warmConfigPanel() {
  const el = $('modal-config');
  if (!el || el.classList.contains('active') || el.classList.contains('config-warming')) return;
  el.classList.add('config-warming');
  el.inert = true;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => clearConfigWarm(el));
  });
}
if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(warmConfigPanel, { timeout: 12000 });
else setTimeout(warmConfigPanel, 4000);

// Tell main process the first paint is ready (avoids white flash on win.show)
if (isElectron && window.electronAPI && typeof window.electronAPI.uiReady === 'function') {
  const notifyReady = () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        try { window.electronAPI.uiReady(); } catch (_) { /* ignore */ }
      });
    });
  };
  if (document.readyState === 'complete') notifyReady();
  else window.addEventListener('load', notifyReady, { once: true });
}

// ── SIDEBAR DRAG TO SCROLL ──
(function() {
  const scrollArea = $('sidebar-scroll');
  if (!scrollArea) return;

  let isDraggingPossible = false;
  let isDragging = false;
  let startY = 0;
  let startScrollTop = 0;
  let hasDragged = false;
  let activePointerId = null;

  // Inertia settings
  let lastY = 0;
  let lastTime = 0;
  let velocity = 0;
  let rafId = null;

  scrollArea.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const target = e.target;
    if (target.closest('button, input, select, textarea')) return;

    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    isDraggingPossible = true;
    isDragging = false;
    startY = e.pageY;
    lastY = e.pageY;
    lastTime = Date.now();
    startScrollTop = scrollArea.scrollTop;
    hasDragged = false;
    velocity = 0;
    activePointerId = e.pointerId;
  });

  scrollArea.addEventListener('pointermove', (e) => {
    if (!isDraggingPossible) return;

    const deltaY = e.pageY - startY;

    // Start dragging only if movement threshold is crossed
    if (!isDragging && Math.abs(deltaY) > 5) {
      isDragging = true;
      hasDragged = true;
      scrollArea.style.cursor = 'grabbing';
      scrollArea.style.userSelect = 'none';
      try {
        scrollArea.setPointerCapture(activePointerId);
      } catch (_) {}
    }

    if (isDragging) {
      const now = Date.now();
      const elapsed = now - lastTime;

      scrollArea.scrollTop = startScrollTop - deltaY;

      if (elapsed > 0) {
        const currentVelocity = (e.pageY - lastY) / elapsed;
        velocity = velocity * 0.4 + currentVelocity * 0.6;
      }

      lastY = e.pageY;
      lastTime = now;
    }
  });

  scrollArea.addEventListener('pointerup', () => {
    const wasDragging = isDragging;
    isDraggingPossible = false;
    isDragging = false;
    scrollArea.style.cursor = '';
    scrollArea.style.userSelect = '';
    
    if (wasDragging && activePointerId !== null) {
      try { scrollArea.releasePointerCapture(activePointerId); } catch (_) {}
    }

    if (wasDragging) {
      const timeSinceLastMove = Date.now() - lastTime;
      if (timeSinceLastMove < 50 && Math.abs(velocity) > 0.05) {
        velocity = Math.max(-2.5, Math.min(2.5, velocity));
        applyInertia();
      }
    }
    activePointerId = null;
  });

  scrollArea.addEventListener('pointercancel', () => {
    const wasDragging = isDragging;
    isDraggingPossible = false;
    isDragging = false;
    scrollArea.style.cursor = '';
    scrollArea.style.userSelect = '';
    if (wasDragging && activePointerId !== null) {
      try { scrollArea.releasePointerCapture(activePointerId); } catch (_) {}
    }
    activePointerId = null;
  });

  scrollArea.addEventListener('click', (e) => {
    if (hasDragged) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  function applyInertia() {
    let lastFrameTime = performance.now();

    function step(now) {
      if (isDragging) return;
      const dt = now - lastFrameTime;
      lastFrameTime = now;

      const delta = velocity * Math.min(dt, 32);
      scrollArea.scrollTop -= delta;

      velocity *= 0.95; // friction

      if (Math.abs(velocity) > 0.01) {
        rafId = requestAnimationFrame(step);
      } else {
        rafId = null;
      }
    }

    rafId = requestAnimationFrame(step);
  }
})();
