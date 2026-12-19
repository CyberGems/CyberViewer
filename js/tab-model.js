(function (root, factory) {
  'use strict';
  const api = factory(typeof module === 'object' && module.exports ? require('./youtube-source') : root.CVYouTubeSource);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CVTabs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (youtube) {
  'use strict';

  const MAX_TABS = 2000;
  const TAB_REVEAL_PADDING_PX = 4;
  const TAB_CLIP_TOLERANCE_PX = 1;
  const TAB_HOVER_REVEAL_MS = 140;

  function computeClippedTabScrollDelta(tab, strip, padding = TAB_REVEAL_PADDING_PX) {
    const tabWidth = tab.right - tab.left;
    const stripWidth = strip.right - strip.left;
    if (tabWidth <= 0 || stripWidth <= 0) return 0;

    const clippedRight = tab.right > strip.right + TAB_CLIP_TOLERANCE_PX;
    const clippedLeft = tab.left < strip.left - TAB_CLIP_TOLERANCE_PX;
    if (clippedLeft === clippedRight) return 0;

    const effectivePadding = Math.max(0, Math.min(padding, Math.floor((stripWidth - tabWidth) / 2)));
    if (clippedRight) {
      return Math.ceil(tab.right - strip.right + effectivePadding);
    }
    return Math.floor(tab.left - strip.left - effectivePadding);
  }
  function pathKey(value) {
    const source = youtube?.parse(value);
    if (source) return 'youtube:' + source.url;
    return typeof value === 'string' ? value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : '';
  }
  function defaultView() {
    return { viewMode: 'auto', selectedViewMode: 'auto', zoom: 1, panX: 0, panY: 0,
      currentRotation: 0, visualRotation: 0, hasChanges: false, videoTime: 0, youtubeIndex: 0, youtubeVideoId: '' };
  }
  function cleanView(value = {}) {
    const result = defaultView();
    for (const key of ['viewMode', 'selectedViewMode']) {
      if (['auto', 'fit', 'original', 'custom'].includes(value[key])) result[key] = value[key];
    }
    for (const key of ['zoom', 'panX', 'panY']) {
      if (Number.isFinite(value[key])) result[key] = key === 'zoom'
        ? Math.min(20, Math.max(0.05, value[key])) : Math.min(1e7, Math.max(-1e7, value[key]));
    }
    if (Number.isFinite(value.currentRotation) && value.currentRotation % 90 === 0) {
      result.currentRotation = ((value.currentRotation % 360) + 360) % 360;
    }
    result.visualRotation = result.currentRotation;
    result.hasChanges = result.currentRotation !== 0;
    if (Number.isFinite(value.videoTime)) result.videoTime = Math.max(0, Math.min(1e9, value.videoTime));
    if (Number.isSafeInteger(value.youtubeIndex)) result.youtubeIndex = Math.max(0, Math.min(100000, value.youtubeIndex));
    if (youtube?.VIDEO_ID.test(value.youtubeVideoId)) result.youtubeVideoId = value.youtubeVideoId;
    return result;
  }
  class TabModel {
    constructor() {
      this.tabs = [];
      this.activeId = null;
      this.closed = [];
      this.nextId = 1;
    }
    get active() { return this.tabs.find(tab => tab.id === this.activeId) || null; }
    findPath(filePath) {
      const key = pathKey(filePath);
      return key ? this.tabs.find(tab => tab.image && pathKey(tab.image.file.path) === key) : null;
    }
    open(image, { activate = true, view, source = 'folder', reusePath = true } = {}) {
      let tab = reusePath ? this.findPath(image.file.path) : null;
      if (!tab) {
        if (this.tabs.length >= MAX_TABS) throw new Error('TAB_LIMIT');
        tab = { id: `tab-${this.nextId++}`, image, view: cleanView(view), source,
          scrollTop: 0, sidebarOpen: null };
        this.tabs.push(tab);
      }
      if (activate) this.activeId = tab.id;
      return tab;
    }
    // A welcome tab is an empty placeholder that shows the welcome screen.
    // It has no image, stays out of closed history, and persists in session
    // snapshots like any other open tab.
    openWelcome({ activate = true } = {}) {
      if (this.tabs.length >= MAX_TABS) throw new Error('TAB_LIMIT');
      const tab = { id: `tab-${this.nextId++}`, image: null, welcome: true, view: cleanView(),
        source: 'welcome', scrollTop: 0, sidebarOpen: null };
      this.tabs.push(tab);
      if (activate) this.activeId = tab.id;
      return tab;
    }
    activate(id) {
      if (!this.tabs.some(tab => tab.id === id)) return false;
      this.activeId = id;
      return true;
    }
    close(id, { remember = true } = {}) {
      const index = this.tabs.findIndex(tab => tab.id === id);
      if (index < 0) return null;
      const [tab] = this.tabs.splice(index, 1);
      if (remember && !tab.welcome) {
        tab.reopenAsDuplicate = !!this.findPath(tab.image.file.path);
        this.closed.push(tab);
        if (this.closed.length > 20) this.closed.shift();
      }
      if (this.activeId === id) this.activeId = this.tabs[Math.min(index, this.tabs.length - 1)]?.id || null;
      return tab;
    }
    reopen() {
      return this.reopenAt(this.closed.length - 1);
    }
    reopenAt(index) {
      const tab = this.closed[index];
      if (!tab) return null;
      this.closed.splice(index, 1);
      const existing = tab.reopenAsDuplicate ? null : this.findPath(tab.image.file.path);
      if (existing) { this.activeId = existing.id; return existing; }
      if (this.tabs.length >= MAX_TABS) { this.closed.splice(index, 0, tab); throw new Error('TAB_LIMIT'); }
      this.tabs.push(tab);
      this.activeId = tab.id;
      return tab;
    }
    move(id, beforeId) {
      if (id === beforeId) return false;
      const index = this.tabs.findIndex(tab => tab.id === id);
      if (index < 0 || (beforeId && !this.tabs.some(tab => tab.id === beforeId))) return false;
      const [tab] = this.tabs.splice(index, 1);
      const target = beforeId ? this.tabs.findIndex(item => item.id === beforeId) : this.tabs.length;
      this.tabs.splice(target, 0, tab);
      return true;
    }
    // Absolute-position variant used by the drag preview, which computes a
    // plain insertion index from pointer geometry.
    moveTo(id, index) {
      const from = this.tabs.findIndex(tab => tab.id === id);
      if (from < 0) return false;
      const [tab] = this.tabs.splice(from, 1);
      this.tabs.splice(Math.max(0, Math.min(index, this.tabs.length)), 0, tab);
      return true;
    }
    snapshot() {
      const tabs = this.tabs.map(tab => tab.welcome
        ? { id: tab.id, welcome: true, view: cleanView(tab.view), source: 'welcome',
          scrollTop: 0, sidebarOpen: null }
        : { id: tab.id, path: tab.image.file.path || null, draftId: tab.image.draftId || null,
          name: tab.image.file.name, view: cleanView(tab.view), source: tab.source,
          scrollTop: tab.scrollTop,
          sidebarOpen: typeof tab.sidebarOpen === 'boolean' ? tab.sidebarOpen : null,
          ...(tab.source === 'favorites' ? {
            favoritesReturnId: typeof tab.favoritesReturnId === 'string' ? tab.favoritesReturnId : null,
            favoritesReturnPath: typeof tab.favoritesReturnPath === 'string' ? tab.favoritesReturnPath : null
          } : {}) });
      const activeId = tabs.some(tab => tab.id === this.activeId) ? this.activeId : (tabs[0]?.id || null);
      return { version: 1, activeId, tabs };
    }
  }
  return {
    TabModel,
    MAX_TABS,
    TAB_REVEAL_PADDING_PX,
    TAB_CLIP_TOLERANCE_PX,
    TAB_HOVER_REVEAL_MS,
    computeClippedTabScrollDelta,
    pathKey,
    defaultView,
    cleanView
  };
});
