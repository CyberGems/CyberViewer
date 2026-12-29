'use strict';

// Suite-standard tray menu (pattern from CyberLauncher, adapted to CyberViewer).
// DOM popup rendered in tray-menu.html; state arrives from the main process via
// tray-preload.js and every item reports back through 'tray-menu-action'.

const ICONS = {
  star: '<svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/></svg>',
  window: '<svg viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="10" y1="4" x2="10" y2="8"/><line x1="2" y1="8" x2="22" y2="8"/><line x1="6" y1="4" x2="6" y2="8"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h4l2 2.5h7A1.5 1.5 0 0 1 20 8v1H7.2a2 2 0 0 0-1.94 1.51L3.5 17.4V7z"/><path d="M3.66 17.6 6.2 10.9a1 1 0 0 1 .93-.65h13.3a.75.75 0 0 1 .7 1.02l-2.4 6.5a1.5 1.5 0 0 1-1.4.98H5.06a1.5 1.5 0 0 1-1.4-2.15z"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  recent: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
  help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  diamond: '<svg viewBox="0 0 24 24"><path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20"/><path d="M9 3l3 6 3-6"/></svg>',
  quit: '<svg viewBox="0 0 24 24"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M8 3h8l-1 5 3 3v2H6v-2l3-3z"/><path d="M12 13v8"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24"><rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M6.5 9.5h.01M10 9.5h.01M14 9.5h.01M17.5 9.5h.01M6.5 13h.01M10 13h.01M14 13h.01M17.5 13h.01M8.5 15.5h7"/></svg>',
  bug: '<svg viewBox="0 0 24 24"><path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/></svg>',
  clipboardCopy: '<svg viewBox="0 0 24 24"><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/><path d="M16 4h2a2 2 0 0 1 2 2v4"/><path d="M21 14H11"/><path d="m15 10-4 4 4 4"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M3 4.5A2.5 2.5 0 0 1 5.5 2H11v18H5.5A2.5 2.5 0 0 0 3 22.5z"/><path d="M21 4.5A2.5 2.5 0 0 0 18.5 2H13v18h5.5a2.5 2.5 0 0 1 2.5 2.5z"/></svg>',
  faq: '<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  tag: '<svg viewBox="0 0 24 24"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
  about: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
  update: '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
  chevron: '<svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>',
  chevronLeft: '<svg viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>',
  arrowRight: '<svg viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
  appDefault: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
};

function getApi() {
  return window.trayMenu || (window.electronAPI && window.electronAPI.trayMenu) || null;
}
const stageEl = document.getElementById('stage');
const cardEl = document.getElementById('card');
const headEl = document.getElementById('head');
const headDividerEl = document.getElementById('headDivider');
const groupEl = document.getElementById('group');
const exitDividerEl = document.getElementById('exitDivider');
const exitGroupEl = document.getElementById('exitGroup');
const flyoutRecentsEl = document.getElementById('flyoutRecents');
const flyoutHelpEl = document.getElementById('flyoutHelp');
const flyoutSuiteEl = document.getElementById('flyoutSuite');

// Recent files shown inline in the main card for one-click open; the full list
// lives in the side-by-side flyout.
const MAIN_RECENTS_LIMIT = 3;

let currentState = {
  version: '',
  lang: 'en',
  isVisible: false,
  // The main process sends the resolved chord with every state update;
  // renderView only runs from that handler, so there is no default here.
  shortcut: '',
  showTrayRecents: true,
  showSuiteRecommendations: true,
  recents: [],
  suiteApps: [],
  flyoutSide: 'left',
  verticalAlign: 'bottom',
};
let activeFlyout = null;
let flyoutOpenTimer = null;
let flyoutCloseTimer = null;

function cancelFlyoutTimers() {
  if (flyoutOpenTimer) {
    clearTimeout(flyoutOpenTimer);
    flyoutOpenTimer = null;
  }
  if (flyoutCloseTimer) {
    clearTimeout(flyoutCloseTimer);
    flyoutCloseTimer = null;
  }
}

function getFlyoutElement(target) {
  if (target === 'recents') return flyoutRecentsEl;
  if (target === 'help') return flyoutHelpEl;
  if (target === 'suite') return flyoutSuiteEl;
  return null;
}

function setActiveFlyout(target) {
  activeFlyout = target;
  const flyouts = [
    ['recents', flyoutRecentsEl],
    ['help', flyoutHelpEl],
    ['suite', flyoutSuiteEl],
  ];
  for (const [id, el] of flyouts) {
    if (!el) continue;
    const isOpen = id === activeFlyout;
    el.classList.toggle('is-open', isOpen);
    el.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
  }
  if (cardEl) {
    const triggers = cardEl.querySelectorAll('[data-flyout-trigger]');
    for (const btn of triggers) {
      const isOpen = btn.dataset.flyoutTrigger === activeFlyout;
      btn.classList.toggle('is-flyout-open', isOpen);
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
  }
}

function scheduleFlyoutOpen(target) {
  cancelFlyoutTimers();
  if (activeFlyout === target) return;
  const delay = activeFlyout !== null ? 60 : 120;
  flyoutOpenTimer = setTimeout(() => {
    flyoutOpenTimer = null;
    setActiveFlyout(target);
  }, delay);
}

function scheduleFlyoutClose() {
  cancelFlyoutTimers();
  if (activeFlyout === null) return;
  flyoutCloseTimer = setTimeout(() => {
    flyoutCloseTimer = null;
    setActiveFlyout(null);
  }, 220);
}

function openFlyoutAndFocusFirst(target) {
  cancelFlyoutTimers();
  setActiveFlyout(target);
  requestAnimationFrame(() => {
    const el = getFlyoutElement(target);
    if (!el) return;
    const firstBtn = el.querySelector('button.item:not(.item-empty)');
    if (firstBtn) firstBtn.focus();
  });
}

function closeFlyoutAndReturnFocus() {
  const prev = activeFlyout;
  cancelFlyoutTimers();
  setActiveFlyout(null);
  if (prev && cardEl) {
    const trigger = cardEl.querySelector(`[data-flyout-trigger="${prev}"]`);
    if (trigger) trigger.focus();
  }
}


function t(key, vars = {}) {
  // The popup owns its own namespace; the main process pushes the language it
  // already resolved, and the runtime handles fallback and interpolation.
  return window.CVI18n.t(key, vars, 'tray');
}

function makeSeparator() {
  const sep = document.createElement('div');
  sep.className = 'submenu-divider';
  sep.setAttribute('role', 'separator');
  return sep;
}

function makeItem(def) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('role', 'menuitem');
  btn.className = 'item' + (def.danger ? ' item-danger' : '') + (def.donate ? ' item-donate' : '') + (def.stacked ? ' item-stacked' : '');
  // App-style bubble via [data-tooltip]; a native title would use the OS style.
  if (def.title) btn.dataset.tooltip = def.title;

  if (def.img) {
    const img = document.createElement('img');
    img.className = def.stacked ? 'item-suite-img' : 'item-img';
    img.src = def.img;
    img.alt = '';
    img.draggable = false;
    img.addEventListener('error', () => {
      img.style.display = 'none';
      const fallbackIco = document.createElement('span');
      fallbackIco.className = 'item-ico';
      fallbackIco.innerHTML = def.stacked ? ICONS.diamond : (ICONS[def.fallbackIcon] || ICONS.appDefault);
      btn.prepend(fallbackIco);
    }, { once: true });
    btn.appendChild(img);
  } else if (def.icon) {
    const ico = document.createElement('span');
    ico.className = 'item-ico';
    ico.innerHTML = ICONS[def.icon] || ICONS.appDefault;
    btn.appendChild(ico);
  }

  if (def.stacked) {
    const copy = document.createElement('div');
    copy.className = 'item-copy';
    const name = document.createElement('div');
    name.className = 'item-name';
    name.textContent = def.label;
    copy.appendChild(name);
    if (def.desc) {
      const desc = document.createElement('div');
      desc.className = 'item-desc';
      desc.textContent = def.desc;
      copy.appendChild(desc);
    }
    btn.appendChild(copy);
  } else {
    const lbl = document.createElement('span');
    lbl.className = 'item-label';
    lbl.textContent = def.label;
    btn.appendChild(lbl);
  }

  if (def.shortcut) {
    const sc = document.createElement('span');
    sc.className = 'item-shortcut';
    sc.textContent = def.shortcut;
    btn.appendChild(sc);
  }

  if (def.trailingIcon) {
    const ch = document.createElement('span');
    ch.className = 'item-chevron';
    ch.innerHTML = ICONS[def.trailingIcon] || ICONS.chevron;
    btn.appendChild(ch);
  }

  if (def.localAction) {
    btn.dataset.flyoutTrigger = def.localAction;
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', activeFlyout === def.localAction ? 'true' : 'false');
    if (activeFlyout === def.localAction) {
      btn.classList.add('is-flyout-open');
    }
    btn.addEventListener('mouseenter', () => {
      scheduleFlyoutOpen(def.localAction);
    });
  } else if (def.inMainCard) {
    btn.addEventListener('mouseenter', () => {
      scheduleFlyoutClose();
    });
  }

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (def.localAction) {
      cancelFlyoutTimers();
      setActiveFlyout(activeFlyout === def.localAction ? null : def.localAction);
    } else if (def.action) {
      cancelFlyoutTimers();
      setActiveFlyout(null);
      const api = getApi();
      if (api && api.action) {
        api.action(def.action, def.payload);
      }
    }
  });

  return btn;
}

function createBrandLogoSvg(clipId) {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      node.setAttribute(key, value);
    }
    return node;
  };
  const bodyD = 'M2556 233l7006 0c1277,0 2322,1045 2322,2322l0 7006c0,1277 -1045,2323 -2322,2323l-7006 0c-1277,0 -2323,-1046 -2323,-2323l0 -7006c0,-1277 1046,-2322 2323,-2322z';
  const svg = el('svg', {
    class: 'head-logo',
    viewBox: '0 0 12118 12116',
    width: '16',
    height: '16',
    'fill-rule': 'evenodd',
    'clip-rule': 'evenodd',
    'aria-hidden': 'true'
  });
  const defs = el('defs');
  const clipPath = el('clipPath', { id: clipId });
  clipPath.appendChild(el('path', { d: bodyD }));
  defs.appendChild(clipPath);
  svg.appendChild(defs);
  svg.appendChild(el('path', { fill: 'var(--brand-base, #11161f)', d: bodyD }));
  const clipped = el('g', { 'clip-path': `url(#${clipId})` });
  clipped.appendChild(el('path', {
    fill: 'var(--brand-mid, #249bb3)',
    d: 'M4058 12363c0,221 310,447 662,447l12883 0c206,0 596,-167 596,-404 0,-301 -77,-864 -411,-1175 -835,-889 -1621,-1530 -2640,-2168 -501,-393 -1352,-410 -1873,-92 -266,163 -570,365 -829,548 -440,311 -381,333 -670,11l-719 -815c-215,-272 -693,-769 -950,-1072 -861,-949 -1311,-939 -2164,42l-1379 1626c-48,58 -78,80 -122,135l-2208 2605c-64,82 -176,205 -176,312z'
  }));
  clipped.appendChild(el('path', {
    fill: 'var(--brand-bright, #5fd4e8)',
    d: 'M-5067 11310c-578,51 -924,658 -719,1161 94,229 266,403 501,490 162,61 267,48 446,54 1356,48 2394,488 3283,1192 47,37 90,71 133,113l132 113c156,133 473,480 593,643 338,457 580,842 798,1449 194,539 284,1062 303,1684 10,317 3,493 242,753 330,359 1021,374 1357,-122 177,-261 150,-488 145,-835 -15,-1034 -360,-2247 -857,-3118 -119,-208 -424,-697 -595,-896l-226 -274c-41,-47 -78,-82 -117,-128 -68,-80 -410,-424 -500,-492l-266 -225c-432,-341 -832,-598 -1383,-864 -697,-337 -1522,-565 -2324,-657 -274,-32 -673,-66 -946,-41z'
  }));
  clipped.appendChild(el('path', {
    fill: 'var(--brand-mid, #249bb3)',
    d: 'M2749 13817c-254,45 -448,174 -579,373 -39,57 -79,143 -104,220 -85,263 -35,533 114,752 449,660 1041,95 2074,795 437,297 876,785 1030,1513 41,191 56,376 56,575 0,188 62,367 150,492 409,583 1328,467 1560,-230 96,-286 23,-848 -32,-1149 -64,-347 -177,-667 -313,-959 -527,-1132 -1584,-1983 -2814,-2273 -282,-66 -852,-162 -1142,-109z'
  }));
  clipped.appendChild(el('path', {
    fill: 'var(--brand-bright, #5fd4e8)',
    d: 'M-1336 11485c0,243 310,492 663,492l12883 0 -2860 -47c-188,-3 -4147,-5003 -4637,-5636 -874,-1060 -1310,-1033 -2163,46l-1380 1788c-48,64 -77,88 -122,148l-2208 2865c-64,90 -176,226 -176,344z'
  }));
  svg.appendChild(clipped);
  svg.appendChild(el('path', {
    fill: 'var(--brand-tab, #7bc6d4)',
    'fill-rule': 'nonzero',
    d: 'M9562 465l-7006 0 0 -465 7006 0 0 0 0 465zm2556 2090l-467 0 0 0 -3 -107 -8 -106 -13 -104 -19 -103 -23 -100 -28 -99 -33 -97 -38 -95 -42 -92 -46 -91 -51 -87 -54 -85 -59 -82 -62 -79 -66 -76 -69 -73 -73 -69 -76 -66 -79 -63 -82 -58 -85 -55 -87 -50 -90 -46 -93 -42 -95 -38 -96 -33 -99 -28 -101 -23 -102 -19 -104 -13 -106 -8 -107 -3 0 -465 131 3 129 10 128 17 126 22 123 29 121 35 119 40 116 46 113 51 111 57 107 62 103 66 100 72 97 76 93 80 89 85 84 88 81 93 76 97 71 100 66 104 62 107 57 110 51 113 46 116 40 118 35 122 29 123 22 126 17 127 10 129 3 131 0 0zm-467 7006l0 -7006 467 0 0 7006 0 0 -467 0zm-2089 2555l0 -465 0 0 107 -3 106 -8 104 -13 102 -19 101 -23 99 -28 96 -33 95 -38 93 -42 90 -46 87 -50 85 -55 82 -58 79 -63 76 -65 73 -70 69 -73 66 -76 62 -79 59 -82 54 -85 51 -87 46 -90 42 -93 38 -95 33 -97 28 -98 23 -101 19 -103 13 -104 8 -106 3 -107 467 0 -3 131 -10 129 -17 128 -22 125 -29 124 -35 121 -40 118 -46 116 -51 114 -57 110 -62 107 -66 103 -71 100 -76 97 -81 93 -84 88 -89 85 -93 81 -97 76 -100 71 -103 67 -107 61 -111 57 -113 51 -116 46 -119 41 -121 34 -123 29 -126 23 -128 16 -129 10 -131 3 0 0zm-7006 -465l7006 0 0 465 -7006 0 0 0 0 -465zm-2556 -2090l467 0 0 0 3 107 8 106 13 104 18 103 24 101 28 98 33 97 38 95 42 93 46 90 50 87 55 85 58 82 63 79 66 76 69 73 73 70 76 65 79 63 82 58 85 55 87 50 90 46 93 42 94 38 97 33 99 28 101 23 102 19 104 13 106 8 107 3 0 465 -131 -3 -129 -10 -128 -16 -126 -23 -123 -29 -121 -34 -119 -41 -116 -46 -113 -51 -111 -57 -107 -61 -103 -67 -101 -71 -96 -76 -93 -81 -89 -85 -84 -88 -81 -93 -76 -97 -71 -100 -67 -103 -61 -107 -57 -110 -51 -114 -46 -116 -41 -118 -34 -121 -29 -124 -22 -125 -17 -128 -10 -129 -3 -131 0 0zm467 -7006l0 7006 -467 0 0 -7006 0 0 467 0zm2089 -2555l0 465 0 0 -107 3 -106 8 -104 13 -102 19 -101 23 -99 28 -97 33 -94 38 -93 42 -90 46 -87 50 -85 55 -82 58 -79 63 -76 66 -73 69 -69 73 -66 76 -63 79 -58 82 -55 85 -50 87 -46 91 -42 92 -38 95 -33 97 -28 99 -24 100 -18 103 -13 104 -8 106 -3 107 -467 0 3 -131 10 -129 17 -127 22 -126 29 -123 34 -122 41 -118 46 -116 51 -113 57 -110 61 -107 67 -104 71 -100 76 -97 81 -93 84 -88 89 -85 93 -80 96 -76 101 -72 103 -66 107 -62 111 -57 113 -51 116 -46 119 -40 121 -35 123 -29 126 -22 128 -17 129 -10 131 -3 0 0z'
  }));
  svg.appendChild(el('path', {
    fill: 'var(--brand-line, #e6e8ec)',
    d: 'M9421 3441l-1611 -952c-43,-25 -92,-38 -141,-37 -46,1 -91,13 -131,37 -40,24 -74,57 -98,98 -25,43 -38,92 -38,143l0 1903c0,50 13,100 38,143 24,40 58,74 98,98 40,23 85,36 131,37 2,0 3,0 5,0 47,0 94,-13 136,-37l1611 -952c43,-25 78,-62 102,-106 22,-41 34,-87 34,-135 0,-47 -12,-94 -34,-135 -24,-44 -59,-80 -102,-105z'
  }));
  return svg;
}

function renderHead() {
  headEl.replaceChildren();
  headDividerEl.style.display = 'block';
  const version = (currentState && currentState.version) || '';
  headEl.className = 'head';
  headEl.setAttribute('role', 'button');
  headEl.setAttribute('tabindex', '0');

  const logo = createBrandLogoSvg('cyberviewer-tray-clip');

  const titleWrap = document.createElement('span');
  titleWrap.className = 'head-title';
  const prefix = document.createElement('span');
  prefix.className = 'head-title-prefix';
  prefix.textContent = 'Cyber';
  const suffix = document.createElement('span');
  suffix.className = 'head-title-accent';
  suffix.textContent = 'Viewer';
  const ver = document.createElement('span');
  ver.className = 'head-ver';
  ver.textContent = `v${version}`;
  titleWrap.append(prefix, suffix, ' ', ver);
  if (currentState && currentState.dev) {
    const devChip = document.createElement('span');
    devChip.className = 'head-dev';
    devChip.textContent = 'Dev';
    titleWrap.appendChild(devChip);
  }

  headEl.appendChild(logo);
  headEl.appendChild(titleWrap);
  headEl.dataset.tooltip = t('about');
  headEl.onmouseenter = () => {
    scheduleFlyoutClose();
  };
  headEl.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const api = getApi();
    if (api && api.action) api.action('about-modal');
  };
  headEl.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const api = getApi();
      if (api && api.action) api.action('about-modal');
    }
  };
}

function makeSuiteBrandHead(brandNode) {
  const head = document.createElement('div');
  head.className = 'flyout-head';
  head.appendChild(brandNode);
  return head;
}

function makeFlyoutDivider() {
  const div = document.createElement('div');
  div.className = 'divider';
  return div;
}

function recentItemDef(r, inMainCard = false) {
  return {
    action: 'open-recent',
    payload: { path: r.path },
    img: r.thumb || undefined,
    icon: r.thumb ? undefined : 'image',
    fallbackIcon: 'image',
    label: r.name,
    title: r.path,
    inMainCard,
  };
}

function renderMainView() {
  const isVis = Boolean(currentState && currentState.isVisible);
  const shortcut = (currentState && currentState.shortcut) || '';
  const showRecents = currentState ? currentState.showTrayRecents !== false : true;
  const showSuite = currentState ? currentState.showSuiteRecommendations !== false : true;
  const recents = (currentState && Array.isArray(currentState.recents)) ? currentState.recents : [];

  const items = [];

  // Live status row
  const statusRow = document.createElement('div');
  statusRow.className = 'status-row';
  statusRow.innerHTML = `
    <span class="status-dot ${isVis ? 'active' : 'idle'}" aria-hidden="true"></span>
    <span class="status-text">${isVis ? t('statusVisible') : t('statusHidden')}</span>
  `;
  statusRow.addEventListener('mouseenter', () => scheduleFlyoutClose());
  items.push(statusRow);

  // Show / Hide action
  items.push(
    makeItem({
      action: isVis ? 'hide' : 'show',
      icon: 'window',
      label: isVis ? t('hide') : t('show'),
      shortcut: shortcut || undefined,
      inMainCard: true,
    })
  );

  // Open file
  items.push(
    makeItem({
      action: 'open-file',
      icon: 'open',
      label: t('openFile'),
      inMainCard: true,
    })
  );

  // Settings
  items.push(
    makeItem({
      action: 'settings',
      icon: 'settings',
      label: t('settings'),
      inMainCard: true,
    })
  );

  // Recent files (top few for one-click open; full list in side-by-side flyout)
  if (showRecents) {
    items.push(makeSeparator());

    const labelRow = document.createElement('div');
    labelRow.className = 'section-label';
    labelRow.textContent = t('recentsTitle');
    items.push(labelRow);

    if (recents.length > 0) {
      for (const r of recents.slice(0, MAIN_RECENTS_LIMIT)) {
        items.push(makeItem(recentItemDef(r, true)));
      }

      if (recents.length > MAIN_RECENTS_LIMIT) {
        items.push(
          makeItem({
            localAction: 'recents',
            icon: 'recent',
            label: t('viewAllRecents', { count: Math.min(recents.length, 10) }),
            trailingIcon: 'chevron',
          })
        );
      }
    } else {
      const emptyRow = document.createElement('div');
      emptyRow.className = 'item item-empty';
      emptyRow.innerHTML = `<span class="item-ico">${ICONS.recent}</span><span class="item-label item-empty-label">${t('noRecents')}</span>`;
      items.push(emptyRow);
    }
  }

  // Side-by-side flyout submenus
  items.push(makeSeparator());
  items.push(
    makeItem({
      localAction: 'help',
      icon: 'help',
      label: t('help'),
      trailingIcon: 'chevron',
    })
  );

  if (showSuite) {
    items.push(
      makeItem({
        localAction: 'suite',
        icon: 'diamond',
        label: t('suite'),
        trailingIcon: 'chevron',
      })
    );
  }

  groupEl.replaceChildren(...items);

  // Exit button
  exitDividerEl.style.display = 'block';
  exitGroupEl.style.display = 'flex';
  exitGroupEl.replaceChildren(
    makeItem({
      action: 'quit',
      icon: 'quit',
      label: t('quit'),
      danger: true,
      inMainCard: true,
    })
  );
}

function renderHelpView() {
  if (!flyoutHelpEl) return;
  const group = document.createElement('div');
  group.className = 'group group-bottom';
  group.replaceChildren(
    makeItem({ action: 'help-shortcuts', icon: 'keyboard', label: t('shortcuts') }),
    makeItem({ action: 'help-docs', icon: 'book', label: t('docs') }),
    makeItem({ action: 'help-faq', icon: 'faq', label: t('faq') }),
    makeItem({ action: 'help-changelog', icon: 'tag', label: t('changelog') }),
    makeItem({ action: 'help-report-issue', icon: 'bug', label: t('reportIssue') }),
    makeItem({ action: 'help-copy-diagnostics', icon: 'clipboardCopy', label: t('copyDiagnostics') }),
    makeSeparator(),
    makeItem({ action: 'help-star', icon: 'star', label: t('star') }),
    makeItem({ action: 'help-website', icon: 'diamond', label: t('website') }),
    makeItem({ action: 'help-donate', icon: 'heart', label: t('donate'), donate: true }),
    makeSeparator(),
    makeItem({ action: 'help-pin', icon: 'pin', label: t('pin') }),
    makeSeparator(),
    makeItem({ action: 'check-updates', icon: 'update', label: t('updates') }),
    makeItem({ action: 'about-modal', icon: 'about', label: t('about') })
  );
  flyoutHelpEl.replaceChildren(group);
}

function renderSuiteView() {
  if (!flyoutSuiteEl) return;
  const apps = (currentState && Array.isArray(currentState.suiteApps)) ? currentState.suiteApps : [];
  const sisterApps = apps.filter((a) => a && a.slug !== 'cyberviewer');

  const brandBtn = document.createElement('button');
  brandBtn.type = 'button';
  brandBtn.className = 'suite-brand-mark';
  brandBtn.innerHTML = `<img class="suite-brand-logo" src="assets/cybergems-logo.svg" alt="" onerror="this.onerror=null;this.src='assets/cybergems-logo.png'"><span class="suite-brand-name">CyberGems</span>`;
  brandBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const api = getApi();
    if (api && api.action) api.action('suite-home');
  };

  const items = sisterApps.map((app) => {
    return makeItem({
      action: 'suite-app',
      payload: { site: app.site, slug: app.slug },
      img: `assets/suite/${app.slug}.png`,
      icon: 'diamond',
      label: app.name,
      desc: app.desc,
      stacked: true,
    });
  });

  items.push(makeSeparator());
  items.push(
    makeItem({
      action: 'suite-view-all',
      icon: 'arrowRight',
      label: t('viewAllSuite'),
    })
  );

  const group = document.createElement('div');
  group.className = 'group group-bottom';
  group.replaceChildren(...items);

  flyoutSuiteEl.replaceChildren(
    makeSuiteBrandHead(brandBtn),
    makeFlyoutDivider(),
    group
  );
}

function renderRecentsView() {
  if (!flyoutRecentsEl) return;
  const recents = ((currentState && Array.isArray(currentState.recents)) ? currentState.recents : []).slice(0, 10);
  const items = [];

  if (recents.length === 0) {
    const emptyRow = document.createElement('div');
    emptyRow.className = 'item item-empty';
    emptyRow.innerHTML = `<span class="item-ico">${ICONS.recent}</span><span class="item-label item-empty-label">${t('noRecents')}</span>`;
    items.push(emptyRow);
  } else {
    for (const r of recents) {
      items.push(makeItem(recentItemDef(r)));
    }
  }

  items.push(makeSeparator());
  items.push(
    makeItem({
      action: 'clear-recent',
      icon: 'trash',
      label: t('clearRecents'),
    })
  );

  const group = document.createElement('div');
  group.className = 'group group-bottom';
  group.replaceChildren(...items);

  flyoutRecentsEl.replaceChildren(group);
}

function renderView(prepared = false) {
  if (stageEl) {
    stageEl.dataset.flyoutSide = currentState?.flyoutSide === 'right' ? 'right' : 'left';
    stageEl.dataset.verticalAlign = currentState?.verticalAlign === 'top' ? 'top' : 'bottom';
  }

  renderHead();
  groupEl.className = 'group';
  renderMainView();
  renderRecentsView();
  renderHelpView();
  renderSuiteView();

  const showRecents = currentState ? currentState.showTrayRecents !== false : true;
  const showSuite = currentState ? currentState.showSuiteRecommendations !== false : true;
  const recents = (currentState && Array.isArray(currentState.recents)) ? currentState.recents : [];
  if (activeFlyout === 'recents' && (!showRecents || recents.length <= MAIN_RECENTS_LIMIT)) {
    activeFlyout = null;
  } else if (activeFlyout === 'suite' && !showSuite) {
    activeFlyout = null;
  }
  setActiveFlyout(activeFlyout);

  reportSize(prepared);
}

function measureCardHeight(el) {
  if (!el) return 0;
  return Math.max(el.scrollHeight, Math.ceil(el.getBoundingClientRect().height));
}

let revealRaf = null;

function cancelPendingReveal() {
  if (revealRaf !== null) { cancelAnimationFrame(revealRaf); revealRaf = null; }
}

function sendMeasuredSize(prepared) {
  if (!cardEl) return;
  if (stageEl) void stageEl.offsetWidth;
  const pad = 24;
  const showRecents = currentState ? currentState.showTrayRecents !== false : true;
  const showSuite = currentState ? currentState.showSuiteRecommendations !== false : true;
  const recents = (currentState && Array.isArray(currentState.recents)) ? currentState.recents : [];

  const cardH = Math.max(
    measureCardHeight(cardEl),
    measureCardHeight(flyoutHelpEl),
    showSuite ? measureCardHeight(flyoutSuiteEl) : 0,
    (showRecents && recents.length > MAIN_RECENTS_LIMIT) ? measureCardHeight(flyoutRecentsEl) : 0
  );
  const h = Math.ceil(cardH + 2 * pad);
  const w = Math.ceil(cardEl.offsetWidth + 2 * pad);
  const api = getApi();
  if (api && api.ready && w > 0 && h > 0) {
    api.ready({ width: w, height: h, view: 'main', prepared: Boolean(prepared) });
  }
}

function reportSize(prepared) {
  sendMeasuredSize(prepared);
}

function hideMenu() {
  cancelFlyoutTimers();
  setActiveFlyout(null);
  const api = getApi();
  if (api && api.hide) {
    api.hide();
  }
}

if (cardEl) {
  cardEl.addEventListener('mouseleave', () => {
    scheduleFlyoutClose();
  });
}

for (const flyoutEl of [flyoutRecentsEl, flyoutHelpEl, flyoutSuiteEl]) {
  if (!flyoutEl) continue;
  flyoutEl.addEventListener('mouseenter', () => {
    cancelFlyoutTimers();
  });
  flyoutEl.addEventListener('mouseleave', () => {
    scheduleFlyoutClose();
  });
}

document.addEventListener('mousedown', (e) => {
  const target = e.target;
  if (!(target instanceof Node)) return;
  if (cardEl && cardEl.contains(target)) return;
  const openFlyout = getFlyoutElement(activeFlyout);
  if (openFlyout && openFlyout.contains(target)) return;
  hideMenu();
});

// Global key handlers
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    if (activeFlyout !== null) {
      closeFlyoutAndReturnFocus();
    } else {
      hideMenu();
    }
    return;
  }

  const flyoutSide = currentState?.flyoutSide === 'right' ? 'right' : 'left';
  const openKey = flyoutSide === 'left' ? 'ArrowLeft' : 'ArrowRight';
  const closeKey = flyoutSide === 'left' ? 'ArrowRight' : 'ArrowLeft';
  const openFlyoutEl = getFlyoutElement(activeFlyout);
  const activeEl = document.activeElement;
  const inFlyout = Boolean(openFlyoutEl && activeEl && openFlyoutEl.contains(activeEl));

  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const scope = (inFlyout && openFlyoutEl) ? openFlyoutEl : cardEl;
    if (!scope) return;
    const buttons = Array.from(scope.querySelectorAll('button.item:not(.item-empty)'));
    if (buttons.length === 0) return;
    e.preventDefault();
    const idx = buttons.indexOf(activeEl);
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    const nextIdx = idx === -1
      ? (delta > 0 ? 0 : buttons.length - 1)
      : (idx + delta + buttons.length) % buttons.length;
    buttons[nextIdx]?.focus();
    return;
  }

  if (e.key === openKey || (!inFlyout && e.key === closeKey)) {
    const triggerTarget = activeEl && activeEl.dataset ? activeEl.dataset.flyoutTrigger : null;
    if (!inFlyout && triggerTarget) {
      e.preventDefault();
      openFlyoutAndFocusFirst(triggerTarget);
      return;
    }
  }

  if (e.key === closeKey && activeFlyout !== null) {
    e.preventDefault();
    closeFlyoutAndReturnFocus();
  }
});

// Disable right-click menu inside tray menu
document.addEventListener('contextmenu', (e) => e.preventDefault());

// Blur dismiss
window.addEventListener('blur', () => {
  cancelFlyoutTimers();
  setActiveFlyout(null);
  setTimeout(() => {
    const api = getApi();
    if (api && api.hide) api.hide();
  }, 100);
});

function resetToMain() {
  cancelPendingReveal();
  cancelFlyoutTimers();
  setActiveFlyout(null);
}

// Subscribe to IPC
let ipcInitialized = false;
function initIpc() {
  if (ipcInitialized) return true;
  const api = getApi();
  if (!api) return false;

  if (api.onState) {
    api.onState((state) => {
      if (state) {
        currentState = { ...currentState, ...state };
        // The main process resolves 'auto' and sends the code it settled on, so
        // the popup never guesses at the system language itself.
        window.CVI18n.setLanguage(state.lang);
        if (state.resetView) {
          cancelFlyoutTimers();
          activeFlyout = null;
        }
      }
      renderView(Boolean(state && state.prepareReveal));
    });
  }

  if (api.onShow) {
    api.onShow(() => {
      cancelPendingReveal();
      revealRaf = requestAnimationFrame(() => {
        revealRaf = null;
        if (stageEl) stageEl.classList.remove('is-offscreen');
      });
    });
  }

  if (api.onReset) {
    api.onReset(() => resetToMain());
  }

  ipcInitialized = true;
  return true;
}

if (!initIpc()) {
  window.addEventListener('DOMContentLoaded', () => {
    if (!initIpc()) {
      setTimeout(initIpc, 50);
      setTimeout(initIpc, 200);
    }
  });
}
