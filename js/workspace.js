/* global state, $, mainImg, isElectron, mediaUrl, loadFiles,
   closeImage, clearViewer, mergeNeighbors, folderScanCache, showImage,
   folderDirFromPath, buildSidebar, showToast, showCyberConfirm,
   stopSlideshow, getOriginalZoom, viewerFitSize, syncRotationState,
   updateHUDStates, syncFavoritesToggleButtonState,
   showCustomContextMenu, syncCurrentIndex, setCyberTooltipRows, ttBind, ttHide, iconSvg,
   setSidebarOpen, sidebarStatePerTab, checkImageFileChanges,
   applyImageFileCheckResult */
'use strict';

// Tabs retain document metadata and compressed clipboard blobs, never a hidden
// full-resolution <img>, canvas, renderer process, or complete folder per tab.
window.CVWorkspace = (() => {
  const { TabModel, pathKey, defaultView, TAB_HOVER_REVEAL_MS, computeClippedTabScrollDelta } = window.CVTabs;
  const model = new TabModel();
  const imageHistory = window.CVImageHistory.create({ onEvict: tab => dropHistoryOverride(tab.image) });
  const historyOverrides = new WeakMap();
  const ownedImages = new Set();
  let pendingView = null;
  let busy = false;
  let suspended = false;
  let ready = false;
  let sessionTimer = null;
  let sessionQueue = Promise.resolve();
  let lastSession = '';
  let saveErrorShown = false;
  let restoreEnabled = false;
  let allowUnload = false;
  // Tab drag state. A pointer-driven drag replaces native DnD so the ghost
  // stays inside the strip band and the strip previews the drop live.
  let tabDrag = null;        // { id, shell, ghost, grabX, grabY, originIndex, pointerId, x, y }
  let tabDragPending = null; // { shell, id, pointerId, x, y }
  let tabDragClickTrap = false;
  let tabDragRaf = 0;
  let tabFlipCleanup = 0;
  let deferredActivation = null;
  let pendingSuspend = false;
  let dialogDepth = 0;
  let activationSeq = 0;
  // In global sidebar mode Home hides the panel without persisting; remember
  // the outgoing answer so the next folder tab restores it.
  let sidebarBeforeWelcome = null;

  // Forward the values as well: the counted strings need `{ count }` for the
  // runtime to pick the right plural form.
  const text = (key, values) => window.CVI18n.t(key, values);
  const isWelcome = tab => !!tab?.welcome;
  const tabName = tab => isWelcome(tab) ? text('tabs_welcome') : (tab.image?.file?.name || '');
  const edited = tab => !isWelcome(tab) &&
    (tab.view.hasChanges || !tab.image.file.path || !!imageHistory.current(tab)?.pending);
  function syncTitle() {
    if (!isElectron) return;
    const tab = model.active;
    const name = tab?.image?.file?.name || '';
    const title = name ? `CyberViewer · ${name}${edited(tab) ? '*' : ''}` : 'CyberViewer';
    if (document.title !== title) document.title = title;
  }
  const retained = image => model.tabs.some(tab => tab.image === image) || model.closed.some(tab => tab.image === image);
  function release(image) {
    if (retained(image)) return;
    for (const url of new Set([image.url, image.thumbUrl])) {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    }
    ownedImages.delete(image);
  }
  function prune() { for (const image of ownedImages) release(image); }
  function clearPreloads() {
    for (const image of state.preloadCache.values()) {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute('src');
    }
    state.preloadCache.clear();
  }
  function dropHistoryOverride(image) {
    const override = historyOverrides.get(image);
    if (!override) return;
    URL.revokeObjectURL(override.url);
    if (image.url === override.url) image.url = null;
    if (image.thumbUrl === override.url) image.thumbUrl = null;
    historyOverrides.delete(image);
  }
  function setHistoryOverride(image, state, url = null) {
    const previous = historyOverrides.get(image);
    if (previous && previous.blob === state.blob) {
      if (url && url !== previous.url) URL.revokeObjectURL(url);
      url = previous.url;
    } else {
      if (!url) url = URL.createObjectURL(state.blob);
      if (previous) {
        URL.revokeObjectURL(previous.url);
        if (image.url === previous.url) image.url = null;
        if (image.thumbUrl === previous.url) image.thumbUrl = null;
      }
    }
    historyOverrides.set(image, { blob: state.blob, url });
    image.url = url;
    image.w = state.width;
    image.h = state.height;
    image.loaded = true;
    delete image.staticUrl;
  }
  function clearHistory(tab) {
    if (!tab) return;
    imageHistory.clear(tab);
    dropHistoryOverride(tab.image);
  }
  function historyPending(image) {
    const tab = model.tabs.find(item => item.image === image);
    return !!imageHistory.current(tab)?.pending;
  }
  function capture() {
    const tab = model.active;
    if (!tab || isWelcome(tab) || state.images[state.current] !== tab.image || suspended || pendingView?.tab === tab) return;
    for (const key of Object.keys(defaultView())) tab.view[key] = state[key];
    // pendingCrop is written by canSwitch() when the crop yields to the switch;
    // by the time capture() runs the crop is already closed, so nothing to do
    // here. In-memory only: snapshot() serializes named fields and cleanView
    // drops this, keeping session files free of ephemeral selections.
    tab.source = window.CVYouTubeSource.isYouTube(tab.image) ? 'youtube' : state.showingFavs ? 'favorites' : 'folder';
    tab.scrollTop = $('sidebar-scroll')?.scrollTop || 0;
    // Recorded only while the feature is on: turning it off must not overwrite
    // the answers already stored for the other tabs.
    if (sidebarStatePerTab()) tab.sidebarOpen = !!state.sidebarOpen;
  }
  // Modals that hold uncommitted image work. Declared once so a new one cannot
  // silently escape the discard and quit guards.
  const EDITING_MODAL_IDS = ['modal-adjust', 'modal-resize'];
  const QUIT_BLOCKING_MODAL_IDS = [...EDITING_MODAL_IDS, 'modal-print-export', 'modal-youtube'];
  function activeModalAmong(ids) {
    return ids.map(id => document.getElementById(id)).find(el => el && el.classList.contains('active')) || null;
  }
  function isEditing() {
    return busy || dialogDepth > 0 || state.isCropping || !!document.querySelector('.modal-overlay.active');
  }
  function canSwitch() {
    if (!isEditing()) return true;
    // Uncommitted, viewer-local states: crop and the adjust/resize editing
    // modals. Switching tabs or receiving an external open cancels them
    // instead of blocking the whole workspace (old pre-tabs flow), unless the
    // user turned that off in Config. busy (save/reload work), pending
    // confirm dialogs and other overlays (print/export, dialogs) still need
    // an explicit finish or cancel, since they hold real work or a decision.
    const editingModal = activeModalAmong(EDITING_MODAL_IDS);
    if ((state.isCropping || editingModal) && !busy && dialogDepth === 0 &&
      state.settings.app.tabsCancelPendingEdits !== false) {
      if (state.isCropping) {
        // Snapshot the open selection BEFORE the yield closes it: capture()
        // runs after canSwitch() on every open path, when the crop is already
        // gone, so it can never see an active selection.
        const active = model.active;
        const snap = typeof window.cropSelectionSnapshot === 'function' ? window.cropSelectionSnapshot() : null;
        window.exitCropMode();
        if (active) active.pendingCrop = snap;
      }
      if (editingModal) window.closeModal(editingModal.id);
      return true;
    }
    showToast(text('tabs_finish_edit'), 'info');
    return false;
  }
  function imageForFile(file, { reusePath = true } = {}) {
    const existing = reusePath ? model.findPath(file.path) : null;
    if (existing) return existing.image;
    const image = { file, url: null, thumbUrl: null, w: 0, h: 0, loaded: false, size: file.size || 0, fromClipboard: !file.path };
    ownedImages.add(image);
    return image;
  }
  async function scan(tab, seq) {
    const filePath = tab.image.file.path;
    if (!isElectron || !filePath || window.CVYouTubeSource.isYouTube(filePath)) return;
    if (window.CVFormats.isVideo(tab.image) && state.mainImageReady) {
      try { await state.mainImageReady; } catch (_) { /* ignore */ }
      if (seq !== state.openSeq || model.active !== tab) return;
    }
    const dir = pathKey(folderDirFromPath(filePath));
    const cached = folderScanCache.get(dir);
    if (cached?.files && Date.now() - cached.scannedAt < 2000) {
      if (seq === state.openSeq && model.active === tab) { mergeNeighbors(cached.files, filePath, seq); restoreSidebar(tab, { alreadyBuilt: true }); }
      return;
    }
    try {
      const neighbors = await window.electronAPI.scanFolder(filePath);
      if (seq !== state.openSeq || model.active !== tab) return;
      mergeNeighbors(neighbors, filePath, seq);
      const entry = folderScanCache.get(dir);
      if (entry) { entry.files = neighbors; entry.scannedAt = Date.now(); }
      restoreSidebar(tab, { alreadyBuilt: true });
    } catch (error) {
      console.error('Unable to scan tab folder:', error);
      window.showToast?.(text('toast_scan_error'), 'error');
    }
  }
  function restoreSidebar(tab, { alreadyBuilt = false } = {}) {
    if (!alreadyBuilt) buildSidebar();
    if ($('sidebar-scroll')) $('sidebar-scroll').scrollTop = tab.scrollTop;
  }
  async function activate(id, { force = false, source } = {}) {
    const tab = model.tabs.find(item => item.id === id);
    if (!tab) return false;
    if (!force && model.active === tab && !suspended) {
      // A repeated activation still supersedes an older asynchronous switch.
      activationSeq++;
      return true;
    }
    if (!force && !canSwitch()) return false;
    const previousForFavorites = model.active;
    if (previousForFavorites && previousForFavorites !== tab && (source || tab.source) === 'favorites' &&
        previousForFavorites.source !== 'favorites') {
      tab.favoritesReturnId = previousForFavorites.id;
      tab.favoritesReturnPath = isWelcome(previousForFavorites) ? null : previousForFavorites.image?.file?.path || null;
    }
    const activation = ++activationSeq;
    if (isWelcome(tab)) {
      capture();
      if (!isWelcome(model.active) && !sidebarBeforeWelcome) sidebarBeforeWelcome = { open: !!state.sidebarOpen };
      // Home has no folder to browse, so the sidebar is never part of this
      // view. The outgoing tab already captured its own state, and closing
      // without persist keeps the current tab's saved answer intact.
      if (typeof setSidebarOpen === 'function') setSidebarOpen(false, { persist: false, scan: false });
      if (model.active?.image) { delete model.active.image.staticUrl; model.active.image.loaded = false; }
      model.activate(id);
      suspended = false;
      pendingView = null;
      clearViewer();
      render();
      changed();
      return true;
    }
    let fileCheck = null;
    if (isElectron && typeof checkImageFileChanges === 'function') {
      try { fileCheck = await checkImageFileChanges(tab.image); } catch (_) { /* metadata checks are best-effort */ }
    }
    if (activation !== activationSeq || !model.tabs.includes(tab)) return false;
    if (fileCheck && typeof applyImageFileCheckResult === 'function') applyImageFileCheckResult(tab.image, fileCheck, tab, { activating: true });
    capture();
    if (model.active?.image) { delete model.active.image.staticUrl; model.active.image.loaded = false; }
    model.activate(id);
    if (source) tab.source = source;
    // Per-tab sidebar state: a tab that was collapsed comes back collapsed, so
    // switching to it never starts a folder scan the user did not ask for.
    // A tab that never recorded a state follows the active tab's current state.
    if (sidebarStatePerTab()) {
      if (tab.sidebarOpen == null) tab.sidebarOpen = !!state.sidebarOpen;
      else if (tab.sidebarOpen !== state.sidebarOpen && typeof setSidebarOpen === 'function') {
        setSidebarOpen(tab.sidebarOpen, { persist: false, scan: false });
      }
    } else if (sidebarBeforeWelcome && typeof setSidebarOpen === 'function' &&
      sidebarBeforeWelcome.open !== !!state.sidebarOpen) {
      setSidebarOpen(sidebarBeforeWelcome.open, { persist: false, scan: false });
    }
    sidebarBeforeWelcome = null;
    // Loading mode: straight to the spinner, never the welcome banner.
    clearViewer({ loading: true });
    suspended = false;
    tab.image.loaded = false; // Dimensions alone do not imply decoded pixels remain resident.
    pendingView = { tab, view: { ...tab.view } };
    const seq = state.openSeq;
    render();
    if (isElectron && tab.image.file.path && !window.CVYouTubeSource.isYouTube(tab.image)) {
      try {
        const result = await window.electronAPI.registerPaths([tab.image.file.path]);
        if (seq !== state.openSeq || model.active !== tab) return false;
        tab.image.unavailable = !result?.registered?.length;
      } catch (_) { tab.image.unavailable = true; }
    }
    if (seq !== state.openSeq || model.active !== tab) return false;
    loadFiles([tab.image.file], 0, true);
    if (tab.source === 'favorites') {
      const paths = state.settings.app.favorites || [];
      state.showingFavs = true;
      state.images = paths.map(filePath => pathKey(filePath) === pathKey(tab.image.file.path) ? tab.image :
        imageForFile({ path: filePath, name: filePath.split(/[\\/]/).pop(), size: 0 }));
      if (!state.images.includes(tab.image)) state.images.unshift(tab.image);
      syncCurrentIndex(state.images.indexOf(tab.image));
      syncFavoritesToggleButtonState();
      restoreSidebar(tab);
      if (isElectron && paths.length) {
        // A restored favorites list can span several directories. Register its
        // paths after starting the active image, then retry any early thumbs.
        window.electronAPI.registerPaths(paths).then(result => {
          if (seq !== state.openSeq || model.active !== tab) return;
          const registered = new Set((result.registered || []).map(pathKey));
          state.images.forEach(image => { if (registered.has(pathKey(image.file.path))) image.thumbFailed = false; });
          buildSidebar();
        }).catch(error => console.error('Unable to register favorite paths:', error));
      }
    } else {
      state.showingFavs = false;
      syncFavoritesToggleButtonState();
      void scan(tab, seq);
    }
    render();
    changed();
    return true;
  }
  function disposeFavoritesTab(tab) {
    if (!tab || !model.tabs.includes(tab) || edited(tab)) return;
    clearHistory(tab);
    model.close(tab.id, { remember: false });
    prune();
    render();
    changed();
  }
  async function leaveFavoritesView() {
    const tab = model.active;
    if (!tab || tab.source !== 'favorites') {
      state.showingFavs = false;
      if (typeof syncFavoritesToggleButtonState === 'function') syncFavoritesToggleButtonState();
      return false;
    }
    const origin = model.tabs.find(item => item.id === tab.favoritesReturnId &&
      item !== tab && item.source !== 'favorites');
    if (origin) {
      if (await activate(origin.id, { force: true })) {
        disposeFavoritesTab(tab);
        return true;
      }
    }
    if (tab.favoritesReturnPath) {
      const returnPath = tab.favoritesReturnPath;
      const opened = await openFiles([{
        name: returnPath.split(/[\\/]/).pop(), path: returnPath, size: 0, type: ''
      }], 0, { source: 'folder', reusePath: false, keepWelcome: true });
      if (opened) {
        disposeFavoritesTab(tab);
        return true;
      }
    }
    await activate(tab.id, { force: true, source: 'folder' });
    return true;
  }
  async function openFiles(files, initialIdx = 0, options = {}) {
    const accepted = Array.from(files).filter(window.CVFormats.isSupportedFile);
    if (!accepted.length) return false;
    capture();
    let target;
    let insertion = Number.isInteger(options.insertAt) ? Math.max(0, options.insertAt) : null;
    // A welcome tab is a placeholder, like a new-tab page: opening files into
    // it replaces it in place instead of leaving an extra blank tab behind.
    if (insertion === null && options.activate !== false && options.keepWelcome !== true && isWelcome(model.active)) {
      const welcome = model.active;
      const index = model.tabs.indexOf(welcome);
      model.close(welcome.id, { remember: false });
      insertion = Math.min(index, model.tabs.length);
    }
    // "Open next to current" (default): new tabs land right after the active
    // one instead of at the end. Drops with an explicit position keep it, and
    // an explicit Open dialog can also bring a reused tab next to the active one.
    const nextToCurrent = insertion === null && state.settings.app.tabsOpenNextToCurrent !== false;
    const repositionReused = options.repositionReused === true;
    const reusePath = options.reusePath ?? (state.settings.app.reuseOpenPath === true);
    const known = new Set(model.tabs);
    const anchor = model.tabs.indexOf(model.active);
    const base = anchor < 0 ? model.tabs.length : anchor + 1;
    let placed = 0;
    // Moving a tab is an indexOf + splice on a growing array, so doing it per
    // file made opening a folder quadratic. New tabs with no explicit
    // position are the common case: collect them and reorder once below.
    const pending = [];
    let batchable = nextToCurrent && insertion === null;
    try {
      for (let index = 0; index < accepted.length; index++) {
        const file = accepted[index];
        const tab = model.open(imageForFile(file, { reusePath }), {
          activate: false, source: options.source, view: options.view, reusePath
        });
        const fresh = !known.has(tab);
        if (fresh && sidebarStatePerTab()) tab.sidebarOpen = !!state.sidebarOpen;
        if (insertion !== null) model.moveTo(tab.id, insertion++);
        else if (nextToCurrent && (fresh || repositionReused)) {
          if (batchable && fresh) {
            pending.push(tab);
          } else {
            // Leave batching: apply what was collected, then move one by one.
            const first = base + placed - pending.length;
            pending.forEach((batched, k) => model.moveTo(batched.id, first + k));
            pending.length = 0;
            batchable = false;
            model.moveTo(tab.id, base + placed);
          }
          placed++;
        }
        if (index === initialIdx) target = tab;
      }
      if (pending.length) {
        const moving = new Set(pending);
        const rest = model.tabs.filter(tab => !moving.has(tab));
        // All pending tabs are new and were appended at the end, so inserting
        // them in order at the anchor reproduces the sequential moves.
        rest.splice(base, 0, ...pending);
        model.tabs = rest;
      }
    } catch (error) {
      showToast(text('tabs_limit'), 'warning');
      console.error('Unable to open tabs:', error);
    }
    target ||= model.tabs[model.tabs.length - 1];
    const deferActivation = target && ((busy && options.afterEdit) || dialogDepth > 0);
    if (deferActivation) deferredActivation = target.id;
    if (target && options.activate !== false && !deferActivation && canSwitch()) await activate(target.id, { force: true, source: options.source });
    else { render(); changed(); }
    prune();
    return !!target;
  }
  function dropFiles(files, { insertAt = null, replace = false } = {}) {
    if (!canSwitch()) return false;
    const accepted = Array.from(files).filter(window.CVFormats.isSupportedFile);
    if (!accepted.length) {
      window.showToast?.(text('toast_unsupported'), 'warning');
      return false;
    }
    if (!replace || !model.active || isWelcome(model.active)) return openFiles(accepted, 0, { insertAt });
    const previous = model.active;
    const position = model.tabs.indexOf(previous);
    if (accepted[0].path && pathKey(accepted[0].path) === pathKey(previous.image.file.path)) {
      return openFiles(accepted, 0, { insertAt: position });
    }
    const finish = () => {
      if (!model.tabs.includes(previous)) return;
      capture();
      previous.view.currentRotation = 0;
      previous.view.visualRotation = 0;
      previous.view.hasChanges = false;
      clearHistory(previous);
      model.close(previous.id);
      void openFiles(accepted, 0, { insertAt: position });
    };
    confirmDiscard([previous], finish);
    return true;
  }
  async function openPath(filePath, options = {}) {
    if (!filePath) return false;
    return openFiles([{ name: filePath.split(/[\\/]/).pop(), path: filePath, size: 0, type: '' }], 0, options);
  }
  async function openYouTube(value) {
    const source = window.CVYouTubeSource.parse(value);
    if (!source || !canSwitch()) return false;
    const existing = model.findPath(source.url);
    if (existing) {
      if (source.startSeconds || source.index) {
        const view = { videoTime: source.startSeconds, youtubeIndex: source.index, youtubeVideoId: source.videoId || '' };
        Object.assign(existing.view, view);
        if (model.active === existing) Object.assign(state, view);
      }
      return activate(existing.id, { force: true });
    }
    const file = { name: 'YouTube · ' + (source.videoId || source.playlistId), path: source.url, size: 0, youtube: source };
    const result = await openFiles([file], 0, { source: 'youtube', view: { videoTime: source.startSeconds, youtubeIndex: source.index, youtubeVideoId: source.videoId || '' } });
    return result;
  }
  // Folder browsing stays in the current clean tab, even if another tab shows
  // the same path. A pending edit/paste opens a separate tab for the target.
  function beforeShow(image) {
    const tab = model.active;
    if (tab?.image === image) return true;
    if (busy) return false;
    if (tab && state.images[state.current] === tab.image) capture();
    if (!tab || isWelcome(tab) || edited(tab)) {
      void openFiles([image.file], 0, { source: state.showingFavs ? 'favorites' : 'folder', reusePath: false });
      return false;
    }
    // Favorites may borrow another tab's image object. Keep the two documents
    // independent before replacing this tab's current image.
    if (model.tabs.some(other => other !== tab && other.image === image)) {
      const index = state.images.indexOf(image);
      image = imageForFile(image.file, { reusePath: false });
      state.images[index] = image;
    }
    const previous = tab.image;
    clearHistory(tab);
    tab.image = image;
    ownedImages.add(image);
    tab.view = defaultView();
    tab.source = state.showingFavs ? 'favorites' : 'folder';
    release(previous);
    pendingView = null;
    render();
    changed();
    return true;
  }
  function viewFor(image) { return pendingView?.tab.image === image ? pendingView.view : null; }
  function restoreView(w, h) {
    if (!pendingView || model.active !== pendingView.tab) return false;
    Object.assign(state, pendingView.view);
    if (state.viewMode === 'auto' && w && h) {
      const { vw, vh } = viewerFitSize();
      const view = window.CVMedia.initialContainedView(w, h, vw, vh, getOriginalZoom(), window.CVVideo.active());
      state.viewMode = view.viewMode;
      state.zoom = view.zoom;
    } else if (state.viewMode === 'fit' && w && h) {
      const { vw, vh } = viewerFitSize();
      state.zoom = Math.min(vw / w, vh / h);
    } else if (state.viewMode === 'original') state.zoom = getOriginalZoom();
    mainImg.style.transform = `rotate(${state.visualRotation}deg)`;
    pendingView = null;
    syncRotationState();
    updateHUDStates();
    return true;
  }
  // Close warning tailored to what is actually pending: pending rotations,
  // images that never made it to a file (pasted/dropped), or both — and
  // singular/plural, so a single pasted image does not read like a rotation.
  //
  // The count goes to the engine, which picks the category with
  // Intl.PluralRules and falls back to `_other`. Picking a suffix here asked
  // for `_many`, which the catalog does not carry, so closing two or more tabs
  // with both conditions rendered the raw key.
  function tabsUnsavedMessage(pending) {
    const hasRot = pending.some(tab => tab.view.hasChanges);
    const hasUnsaved = pending.some(tab => !tab.image.file.path);
    const key = hasRot && hasUnsaved
      ? 'tabs_unsaved_rot_file'
      : hasRot
        ? 'tabs_unsaved_rot'
        : 'tabs_unsaved_file';
    return `${text(key, { count: pending.length })} ${text('tabs_unsaved_close_question')}`;
  }
  function clipboardSavedInSession(tab) {
    const image = tab.image;
    return state.settings.app.restoreSession && image.fromClipboard && !image.file.path && !image.missingDraft;
  }
  // Tab closes still warn: only quitting or updating can preserve pathless
  // clipboard bytes in the session instead of removing them with the tab.
  function confirmDiscard(tabs, callback, { sessionPreserved = false } = {}) {
    capture();
    const pending = tabs.filter(tab => edited(tab) && !(sessionPreserved && clipboardSavedInSession(tab)));
    if (!pending.length) { callback(); return; }
    showCyberConfirm({ title: text('tabs_unsaved_title'), message: tabsUnsavedMessage(pending),
      detail: pending.map(tab => tab.image.file.name).join('\n'), danger: false, onConfirm: callback });
  }
  // Installing an update is a quit in disguise: resolve the same
  // pending-changes warning the close flow uses BEFORE the updater spawns the
  // NSIS installer, so the uninstall phase never races a live app that is
  // showing a modal. Discarding leaves the pending state as-is, so allowUnload
  // then lets the updater's own quit land on the first attempt; a refused
  // install (dev/portable) restores close protection.
  function requestUpdateInstall(onProceed) {
    capture();
    if (state.isCropping) window.exitCropMode();
    if (busy || dialogDepth > 0 || activeModalAmong(QUIT_BLOCKING_MODAL_IDS)) {
      showToast(text('tabs_finish_edit'), 'warning');
      return;
    }
    document.querySelectorAll('.modal-overlay.active').forEach(overlay => overlay.classList.remove('active'));
    const proceed = async () => {
      if (state.settings.app.restoreSession && !(await flush())) return;
      allowUnload = true;
      const ok = await onProceed();
      if (ok === false) allowUnload = false;
    };
    confirmDiscard(model.tabs, () => void proceed(), { sessionPreserved: true });
  }
  function closeTabs(ids, { discard = false, remember = true } = {}) {
    if (!canSwitch()) return;
    const tabs = model.tabs.filter(tab => ids.includes(tab.id));
    const finish = () => {
      const previous = model.activeId;
      capture();
      for (const tab of tabs) {
        // Discard is explicit. Reopening must not resurrect a discarded edit.
        tab.view.currentRotation = 0; tab.view.visualRotation = 0; tab.view.hasChanges = false;
        clearHistory(tab);
        model.close(tab.id, { remember });
      }
      if (previous !== model.activeId) {
        if (model.activeId) void activate(model.activeId, { force: true });
        else { clearViewer(); render(); changed(); }
      } else { render(); changed(); }
      prune();
    };
    if (discard) finish(); else confirmDiscard(tabs, finish);
  }
  function duplicateTabsToClose() {
    const groups = new Map();
    for (const tab of model.tabs) {
      if (isWelcome(tab)) continue;
      const path = tab.image.file.path;
      if (!path || window.CVYouTubeSource.isYouTube(tab.image)) continue;
      const key = pathKey(path);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(tab);
    }
    const ids = [];
    for (const tabs of groups.values()) {
      if (tabs.length < 2) continue;
      ids.push(tabs[0].id);
    }
    return ids;
  }
  async function openWelcomeTab() {
    if (!canSwitch()) return null;
    const previous = model.active;
    let tab;
    try { tab = model.openWelcome({ activate: false }); }
    catch (_) { showToast(text('tabs_limit'), 'warning'); return null; }
    if (previous && state.settings.app.tabsOpenNextToCurrent !== false) {
      model.moveTo(tab.id, model.tabs.indexOf(previous) + 1);
    }
    await activate(tab.id, { force: true });
    return model.tabs.includes(tab) ? tab : null;
  }
  function reopen() {
    return reopenClosed(model.closed.length - 1);
  }
  // Reopen one entry of the closed-tab history, keeping the usual placement.
  function reopenClosed(index) {
    if (!canSwitch()) return;
    capture();
    try {
      const known = new Set(model.tabs);
      const anchor = model.active;
      const tab = model.reopenAt(index);
      if (tab && !known.has(tab) && anchor && state.settings.app.tabsOpenNextToCurrent !== false) {
        model.moveTo(tab.id, model.tabs.indexOf(anchor) + 1);
      }
      if (tab) void activate(tab.id, { force: true });
    } catch (_) { showToast(text('tabs_limit'), 'warning'); }
  }
  // Empty the reopen history (the welcome panel's closed-tabs list).
  function clearClosed() {
    if (!model.closed.length) return;
    model.closed.length = 0;
    changed();
  }
  function cycle(offset) {
    if (!model.tabs.length) return Promise.resolve(false);
    const index = model.tabs.findIndex(tab => tab.id === model.activeId);
    return activate(model.tabs[(index + offset + model.tabs.length) % model.tabs.length].id);
  }
  function contextMenu(id) {
    const index = model.tabs.findIndex(tab => tab.id === id);
    const tab = model.tabs[index];
    const filePath = tab?.image?.file?.path || null;
    const localPath = filePath && !window.CVYouTubeSource.isYouTube(tab.image) ? filePath : null;
    const favorite = !!filePath && (state.settings.app.favorites || []).includes(filePath);
    const duplicates = duplicateTabsToClose();
    const copyTabPath = () => {
      if (typeof window.copyText === 'function') void window.copyText(localPath);
      else if (window.navigator?.clipboard?.writeText) void window.navigator.clipboard.writeText(localPath);
    };
    const copyTabName = () => {
      if (!localPath) return;
      if (typeof window.copyFileName === 'function') { window.copyFileName(localPath); return; }
      const name = localPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
      if (!name) return;
      if (typeof window.copyText === 'function') void window.copyText(name, 'toast_name_copied', 'toast_copy_name_error');
      else if (window.navigator?.clipboard?.writeText) void window.navigator.clipboard.writeText(name);
    };
    const tabName = tab?.image?.file?.name || '';
    return [
      {
        type: 'header',
        icon: 'image',
        label: tabName || text('tabs_label'),
        labelFilename: tabName,
        labelTitleAttr: filePath || '',
        variant: 'tab',
        actions: [
          {
            id: 'copy',
            icon: 'copy',
            label: text('ctx_action_copy'),
            enabled: !!localPath,
            action: copyTabPath
          },
          {
            id: 'props',
            icon: 'info',
            label: text('menu_props'),
            enabled: !!localPath,
            action: () => {
              if (localPath && typeof window.showPropertiesPanel === 'function') void window.showPropertiesPanel(localPath);
            }
          },
          {
            id: 'favorite',
            icon: 'star',
            label: text('ctx_action_favorite'),
            active: favorite,
            enabled: !!filePath,
            action: () => window.toggleFavoritePath && window.toggleFavoritePath(filePath)
          },
          {
            id: 'close',
            icon: 'x',
            label: text('ctx_action_close'),
            action: () => closeTabs([id])
          }
        ]
      },
      ...(filePath ? [...(localPath ? [
        { label: text('menu_copy_file_name'), icon: 'file', action: copyTabName },
        { label: text('menu_show'), icon: 'folder-open', action: () => window.electronAPI?.showItemInFolder?.(localPath) }
      ] : []), { type: 'separator' }] : []),
      { label: text('tabs_close_others'), icon: 'x', enabled: model.tabs.length > 1,
        action: () => closeTabs(model.tabs.filter(tab => tab.id !== id).map(tab => tab.id)) },
      { label: text('tabs_close_left'), icon: 'x', enabled: index > 0,
        action: () => closeTabs(model.tabs.slice(0, index).map(tab => tab.id)) },
      { label: text('tabs_close_right'), icon: 'x', enabled: index < model.tabs.length - 1,
        action: () => closeTabs(model.tabs.slice(index + 1).map(tab => tab.id)) },
      { label: text('tabs_close_duplicates'), icon: 'tab-duplicate', enabled: duplicates.length > 0,
        action: () => closeTabs(duplicateTabsToClose()) },
      { label: text('tabs_close_all'), icon: 'x', action: () => closeTabs(model.tabs.map(tab => tab.id)) },
      { type: 'separator' },
      { label: text('tabs_reopen'), shortcut: 'Ctrl+Shift+T', icon: 'restore', enabled: model.closed.length > 0, action: reopen }
    ];
  }
  // Menu for right-clicks on the tab bar's empty strip (CyberFeeds pattern).
  function barMenu() {
    return [
      {
        type: 'header',
        icon: 'tab-new',
        label: text('tabs_label'),
        actions: [
          {
            id: 'new',
            icon: 'tab-new',
            label: text('tabs_new'),
            action: () => void openWelcomeTab()
          },
          {
            id: 'open',
            icon: 'image',
            label: text('ctx_action_open'),
            action: () => window.openImageDialog && window.openImageDialog()
          },
          {
            id: 'paste',
            icon: 'paste',
            label: text('ctx_action_paste'),
            action: () => window.pasteFromClipboard && window.pasteFromClipboard()
          },
          {
            id: 'close-all',
            icon: 'x',
            label: text('ctx_action_close_all'),
            enabled: model.tabs.length > 0,
            danger: true,
            action: () => closeTabs(model.tabs.map(tab => tab.id))
          }
        ]
      },
      { label: text('tabs_list_tip'), shortcut: 'Ctrl+K', icon: 'search', enabled: model.tabs.length > 0, action: toggleTabSwitcher },
      { type: 'separator' },
      { label: text('menu_open_folder'), shortcut: 'Alt+O', icon: 'folder', action: () => window.openFolderDialog && window.openFolderDialog() },
      { type: 'separator' },
      { label: text('tabs_reopen'), shortcut: 'Ctrl+Shift+T', icon: 'restore', enabled: model.closed.length > 0, action: reopen }
    ];
  }
  // Show the edge navigation buttons only when the strip actually overflows,
  // and only on the side that still has hidden tabs.
  function syncTabOverflow() {
    const left = $('image-tabs-scroll-left');
    const right = $('image-tabs-scroll-right');
    const list = $('image-tab-list');
    if (!left || !right || !list) return;
    // The new-tab button rides with the tabs while it fully fits and anchors
    // beside the edge chevrons the moment it would be clipped. Measure the
    // space after the last tab, not scrollWidth: a non-overflowing flex list
    // reports scrollWidth === clientWidth, which would always look full. The
    // last shell's edge does not move when the button is added, so the answer
    // is the same in both placements and cannot oscillate.
    const addBtn = $('image-tabs-open');
    const inlineAdd = addBtn && addBtn.parentElement === list;
    const listRect = list.getBoundingClientRect();
    const shells = [...list.querySelectorAll('.image-tab-shell')];
    const contentRight = shells.length
      ? shells[shells.length - 1].getBoundingClientRect().right
      : listRect.left;
    const addWidth = addBtn ? addBtn.getBoundingClientRect().width + 4 : 0;
    const fitsInline = !list.clientWidth || listRect.right - contentRight >= addWidth;
    if (addBtn) {
      if (!fitsInline && inlineAdd) $('image-tabs').insertBefore(addBtn, $('image-tabs-list-btn'));
      else if (fitsInline && !inlineAdd) list.appendChild(addBtn);
    }
    const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
    const overflowing = maxScroll > 1;
    const atStart = list.scrollLeft <= 1;
    const atEnd = list.scrollLeft >= maxScroll - 1;
    // Always visible while overflowing; disabled at their end of the strip so
    // they cannot vanish mid-interaction and cause mis-clicks.
    left.hidden = !overflowing;
    right.hidden = !overflowing;
    left.disabled = atStart;
    right.disabled = atEnd;
    // Fade only the clipped side, matching the edge navigation state.
    list.classList.toggle('tab-fade-left', overflowing && !atStart);
    list.classList.toggle('tab-fade-right', overflowing && !atEnd);
  }
  function revealActiveTab() {
    const list = $('image-tab-list');
    const active = list?.querySelector('.image-tab-shell.active');
    if (!active || !list.clientWidth) return;
    const viewport = list.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < viewport.left) list.scrollLeft -= viewport.left - tab.left;
    else if (tab.right > viewport.right) list.scrollLeft += tab.right - viewport.right;
    syncTabOverflow();
  }
  // ── Tab drag (pointer-driven) ──
  // Native DnD let the OS ghost wander across the whole interface and hid the
  // drop outcome. This drag keeps the ghost clamped to the strip band, shifts
  // the tabs live while hovering, auto-scrolls at the edges, and restores the
  // original order when the pointer is released off the strip.
  const TAB_DRAG_THRESHOLD = 6;

  function tabStripRect() {
    return $('image-tab-list').getBoundingClientRect();
  }

  function beginTabDrag() {
    const pending = tabDragPending;
    tabDragPending = null;
    const rect = pending.shell.getBoundingClientRect();
    const ghost = pending.shell.cloneNode(true);
    ghost.className = 'image-tab-shell image-tab-ghost';
    ghost.style.width = rect.width + 'px';
    document.body.append(ghost);
    pending.shell.classList.add('tab-drag-source');
    document.body.classList.add('tab-drag-active');
    ttHide();
    let pointerId = null;
    try { pending.shell.setPointerCapture(pending.pointerId); pointerId = pending.pointerId; }
    catch (_) { /* pointer already gone; window listeners still track it */ }
    tabDrag = { id: pending.id, shell: pending.shell, ghost, grabX: pending.x - rect.left, grabY: pending.y - rect.top,
      originIndex: model.tabs.findIndex(tab => tab.id === pending.id), x: pending.x, y: pending.y, pointerId };
    tabDropCache = null;
    tabDragClickTrap = true;
    previewTabDrop();
    positionTabGhost();
    if (!tabDragRaf) tabDragRaf = requestAnimationFrame(tabDragTick);
  }

  function positionTabGhost() {
    if (!tabDrag) return;
    const rect = tabStripRect();
    const width = tabDrag.ghost.offsetWidth, height = tabDrag.ghost.offsetHeight;
    const x = Math.min(Math.max(tabDrag.x - tabDrag.grabX, rect.left), Math.max(rect.left, rect.right - width));
    const y = Math.min(Math.max(tabDrag.y - tabDrag.grabY, rect.top), Math.max(rect.top, rect.bottom - height));
    tabDrag.ghost.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(1.03)`;
  }

  // Settle any in-flight slot animation so the next FLIP starts from real
  // layout positions instead of mid-transition transforms.
  function settleTabFlip() {
    if (!tabFlipCleanup) return;
    cancelAnimationFrame(tabFlipCleanup);
    tabFlipCleanup = 0;
    for (const node of $('image-tab-list').children) { node.style.transition = ''; node.style.transform = ''; }
  }

  // Midpoints of every tab shell, read once per layout change instead of on
  // every animation frame while a tab is dragged.
  let tabDropCache = null;

  function tabDropIndex(shells) {
    const list = $('image-tab-list');
    if (!tabDropCache || tabDropCache.count !== shells.length || tabDropCache.scrollLeft !== list.scrollLeft) {
      tabDropCache = {
        count: shells.length,
        scrollLeft: list.scrollLeft,
        mids: shells.map(node => { const rect = node.getBoundingClientRect(); return rect.left + rect.width / 2; })
      };
    }
    const index = tabDropCache.mids.findIndex(mid => tabDrag.x < mid);
    return index === -1 ? tabDropCache.mids.length : index;
  }

  function previewTabDrop() {
    // A reorder that is still animating has transient positions: wait for the
    // FLIP to settle instead of measuring them.
    if (!tabDrag || tabFlipCleanup) return;
    const shells = [...$('image-tab-list').children].filter(node => node.classList.contains('image-tab-shell'));
    const index = tabDropIndex(shells);
    if (model.tabs.findIndex(tab => tab.id === tabDrag.id) === index) return;
    settleTabFlip();
    const list = $('image-tab-list');
    const before = new Map([...list.children]
      .filter(node => node.classList.contains('image-tab-shell'))
      .map(node => [node, node.getBoundingClientRect().left]));
    model.moveTo(tabDrag.id, index);
    render();
    tabDropCache = null;
    // FLIP: shift each moved shell back to where it was, then let the CSS
    // transition slide it into its new slot, like the tab strips in browsers.
    let moved = false;
    for (const node of list.children) {
      const prev = before.get(node);
      if (prev === undefined) continue;
      const delta = prev - node.getBoundingClientRect().left;
      if (!delta) continue;
      moved = true;
      node.style.transition = 'none';
      node.style.transform = `translateX(${delta}px)`;
    }
    if (moved) {
      void list.offsetWidth;
      for (const node of list.children) {
        if (!node.style.transform) continue;
        node.style.transition = '';
        node.style.transform = '';
      }
      tabFlipCleanup = requestAnimationFrame(settleTabFlip);
    }
  }

  function tabDragTick() {
    if (!tabDrag) { tabDragRaf = 0; return; }
    const rect = tabStripRect(), edge = 36, list = $('image-tab-list');
    if (tabDrag.x < rect.left + edge) list.scrollLeft -= Math.ceil(10 * (1 - (tabDrag.x - rect.left) / edge));
    else if (tabDrag.x > rect.right - edge) list.scrollLeft += Math.ceil(10 * (1 - (rect.right - tabDrag.x) / edge));
    previewTabDrop();
    positionTabGhost();
    tabDragRaf = requestAnimationFrame(tabDragTick);
  }

  function endTabDrag(commit) {
    const drag = tabDrag;
    if (!drag) return;
    tabDrag = null;
    tabDropCache = null;
    if (tabDragRaf) { cancelAnimationFrame(tabDragRaf); tabDragRaf = 0; }
    settleTabFlip();
    drag.ghost.remove();
    drag.shell.classList.remove('tab-drag-source');
    document.body.classList.remove('tab-drag-active');
    if (drag.pointerId !== null) {
      try { drag.shell.releasePointerCapture(drag.pointerId); } catch (_) { /* already released */ }
    }
    if (commit) changed();
    else {
      model.moveTo(drag.id, drag.originIndex);
      render();
    }
    // The click trailing the drag must not activate the tab.
    setTimeout(() => { tabDragClickTrap = false; }, 0);
  }

  function bindTabDrag() {
    const list = $('image-tab-list');
    list.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      const shell = event.target.closest('.image-tab-shell');
      if (!shell || event.target.closest('.image-tab-close')) return;
      tabDragPending = { shell, id: shell.dataset.tabId, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    });
    window.addEventListener('pointermove', event => {
      if (tabDrag) {
        if (tabDrag.pointerId === null || event.pointerId === tabDrag.pointerId) {
          tabDrag.x = event.clientX; tabDrag.y = event.clientY;
          positionTabGhost();
        }
        return;
      }
      if (!tabDragPending || event.pointerId !== tabDragPending.pointerId) return;
      if (Math.abs(event.clientX - tabDragPending.x) < TAB_DRAG_THRESHOLD && Math.abs(event.clientY - tabDragPending.y) < TAB_DRAG_THRESHOLD) return;
      beginTabDrag();
    });
    window.addEventListener('pointerup', event => {
      if (tabDragPending && event.pointerId === tabDragPending.pointerId) tabDragPending = null;
      if (!tabDrag) return;
      tabDrag.x = event.clientX; tabDrag.y = event.clientY;
      const rect = tabStripRect();
      // Releasing over the strip commits the previewed order; anywhere else
      // hands the tab back to its original slot.
      endTabDrag(event.clientY >= rect.top - 10 && event.clientY <= rect.bottom + 10);
    });
    window.addEventListener('pointercancel', () => endTabDrag(false));
    // Losing the window mid-drag (Alt+Tab, stray release outside) must not
    // leave a ghost hanging until the next press.
    window.addEventListener('blur', () => endTabDrag(false));
    list.addEventListener('click', event => {
      if (!tabDragClickTrap) return;
      tabDragClickTrap = false;
      event.stopPropagation();
      event.preventDefault();
    }, true);
  }

  // The media icon only depends on the type, so build each SVG once and clone
  // it: a 1000-tab open paid for 1000 identical icon builds.
  const mediaIconCache = new Map();
  function cachedMediaIcon(type) {
    if (!mediaIconCache.has(type)) mediaIconCache.set(type, iconSvg(type));
    return mediaIconCache.get(type).cloneNode(true);
  }

  function render() {
    const bar = $('image-tabs');
    const list = $('image-tab-list');
    syncTitle();
    if (!bar || !list) return;
    bar.hidden = !model.tabs.length;
    document.body.classList.toggle('has-image-tabs', !!model.tabs.length);
    bar.setAttribute('aria-label', text('tabs_label'));
    // Only tab shells live in the map: the inline new-tab button shares the
    // list while the tabs fit and must not be mistaken for a tab to remove.
    const nodes = new Map([...list.children]
      .filter(node => node.classList.contains('image-tab-shell'))
      .map(node => [node.dataset.tabId, node]));
    const pathCounts = new Map();
    for (const tab of model.tabs) {
      if (isWelcome(tab)) continue;
      const path = tab.image.file.path;
      if (!path || window.CVYouTubeSource.isYouTube(tab.image)) continue;
      const key = pathKey(path);
      pathCounts.set(key, (pathCounts.get(key) || 0) + 1);
    }
    let position = 0;
    for (const tab of model.tabs) {
      let shell = nodes.get(tab.id);
      if (!shell) {
        shell = document.createElement('div');
        shell.className = 'image-tab-shell';
        shell.setAttribute('role', 'presentation');
        shell.dataset.tabId = tab.id;
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'image-tab'; button.setAttribute('role', 'tab');
        button.id = tab.id; button.setAttribute('aria-controls', 'viewer-wrap');
        const dot = document.createElement('span'); dot.className = 'image-tab-dirty'; dot.setAttribute('aria-hidden', 'true');
        const mediaIcon = document.createElement('span'); mediaIcon.className = 'image-tab-media-icon'; mediaIcon.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span'); label.className = 'image-tab-name';
        const duplicateIcon = document.createElement('span'); duplicateIcon.className = 'image-tab-duplicate'; duplicateIcon.setAttribute('aria-hidden', 'true');
        duplicateIcon.append(cachedMediaIcon('tab-duplicate'));
        // Per-tab sidebar state: a small dot marks tabs whose sidebar is open.
        const sidebarDot = document.createElement('span'); sidebarDot.className = 'image-tab-sidebar-open'; sidebarDot.setAttribute('aria-hidden', 'true');
        button.append(dot, mediaIcon, label, duplicateIcon, sidebarDot);
        button.addEventListener('focus', () => prepareTooltip(button));
        ttBind(button);
        button.addEventListener('click', () => void activate(tab.id));
        const close = document.createElement('button');
        close.type = 'button'; close.className = 'image-tab-close'; close.append(cachedMediaIcon('x'));
        close.addEventListener('click', () => closeTabs([tab.id]));
        shell.append(button, close);
        shell.addEventListener('auxclick', event => { if (event.button === 1) { event.preventDefault(); closeTabs([tab.id]); } });
        shell.addEventListener('contextmenu', event => showCustomContextMenu(event, 'tab', { id: tab.id }));
        // Keep the parts the update pass needs: querying them per tab on every
        // render was a measurable slice of a large open.
        shell._tabButton = button;
        shell._tabClose = close;
        shell._mediaIcon = mediaIcon;
        shell._tabName = label;
      }
      nodes.delete(tab.id);
      const active = tab.id === model.activeId;
      shell.classList.toggle('active', active);
      shell.classList.toggle('dirty', edited(tab));
      const duplicate = !isWelcome(tab) && (pathCounts.get(pathKey(tab.image.file.path)) || 0) > 1;
      shell.classList.toggle('duplicate', duplicate);
      const sidebarOpen = !isWelcome(tab) && sidebarStatePerTab() && tab.sidebarOpen === true;
      shell.classList.toggle('sidebar-open', sidebarOpen);
      const button = shell._tabButton;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      const name = tabName(tab);
      const mediaType = mediaTypeForTab(tab);
      const mediaIcon = shell._mediaIcon;
      if (mediaIcon.dataset.mediaType !== mediaType) {
        mediaIcon.replaceChildren(cachedMediaIcon(mediaType));
        mediaIcon.dataset.mediaType = mediaType;
      }
      // The Favorites star identifies the view, not a media type, so the
      // media icon preference never hides it.
      mediaIcon.hidden = state.settings.app.showTabMediaIcons === false && mediaType !== 'star';
      button.setAttribute('aria-label', name + (edited(tab) ? ` (${text('tabs_unsaved')})` : '') +
        (duplicate ? ` (${text('tabs_also_open')})` : '') +
        (sidebarOpen ? ` (${text('tabs_sidebar_open')})` : ''));
      shell._tabName.textContent = name;
      shell._tabClose.setAttribute('aria-label', text('tabs_close_named').replace('{name}', name));
      shell._tabClose.tabIndex = active ? 0 : -1;
      if (list.children[position] !== shell) list.insertBefore(shell, list.children[position] || null);
      if (button === document.activeElement || button.matches(':hover')) prepareTooltip(button);
      position++;
    }
    nodes.forEach(node => node.remove());
    revealActiveTab();
    $('image-tabs-list-btn').setAttribute('aria-label', text('tabs_list', { count: model.tabs.length }));
    $('image-tabs-count').textContent = model.tabs.length;
    $('image-tabs-open').setAttribute('aria-label', text('tabs_new'));
    list.setAttribute('aria-label', text('tabs_label'));
    $('viewer-wrap').setAttribute('role', 'tabpanel');
    if (model.activeId) $('viewer-wrap').setAttribute('aria-labelledby', model.activeId);
    else $('viewer-wrap').removeAttribute('aria-labelledby');
    if (!$('tab-switcher').hidden) renderSwitcher();
    syncTabOverflow();
  }
  function prepareTooltip(button) {
    const tab = model.tabs.find(item => item.id === button.id);
    if (!tab) {
      setCyberTooltipRows(button, []);
      return;
    }
    if (isWelcome(tab)) {
      setCyberTooltipRows(button, [{ icon: 'flag', text: text('tabs_welcome_sub') }]);
      return;
    }
    const shell = button.closest('.image-tab-shell');
    const duplicate = shell?.classList.contains('duplicate');
    const sidebarOpen = shell?.classList.contains('sidebar-open');
    const rows = [{ icon: tab.source === 'favorites' ? 'star' : 'file', text: tab.image.file.path || tab.image.file.name }];
    if (duplicate) rows.push({ icon: 'tab-duplicate', text: text('tabs_also_open') });
    if (sidebarOpen) rows.push({ icon: 'sidebar-dot', text: text('tabs_sidebar_open') });
    setCyberTooltipRows(button, rows);
  }
  function mediaTypeForTab(tab) {
    if (isWelcome(tab)) return 'flag';
    if (tab.source === 'favorites') return 'star';
    return window.CVYouTubeSource.isYouTube(tab.image) ? 'youtube'
      : window.CVFormats.isAudio(tab.image) ? 'audio'
      : window.CVFormats.isVideo(tab.image) ? 'video' : 'image';
  }
  function setSwitcherHidden(hidden) {
    $('tab-switcher').hidden = hidden;
    $('image-tabs-list-btn').setAttribute('aria-expanded', String(!hidden));
  }
  function toggleTabSwitcher() {
    if (!$('tab-switcher').hidden) { closeSwitcher(); return; }
    setSwitcherHidden(false);
    setCloseAllConfirmation(false);
    $('tab-search').value = '';
    renderSwitcher();
    $('tab-search').focus();
  }
  function listFocusIndex(items, key, current, forwardKey, backwardKey) {
    if (!items.length) return -1;
    if (key === 'Home') return 0;
    if (key === 'End') return items.length - 1;
    if (key === forwardKey) return (items.indexOf(current) + 1) % items.length;
    if (key === backwardKey) return (items.indexOf(current) + items.length - 1) % items.length;
    return -1;
  }
  // One owner for closing the tab switcher: the central Escape chain in
  // app.js calls it, so the focus restore cannot race a second key handler.
  function closeSwitcher() {
    if ($('tab-switcher').hidden) return false;
    if (!$('tab-switcher-close-confirm').hidden) setCloseAllConfirmation(false, true);
    else {
      // Move focus out before hiding: hiding the panel that contains the
      // focused list button would otherwise blur it to the body.
      $('image-tabs-list-btn').focus();
      setSwitcherHidden(true);
    }
    return true;
  }
  function setCloseAllConfirmation(open, focus = false) {    const button = $('tab-switcher-close-all');
    const confirmation = $('tab-switcher-close-confirm');
    const showing = open && model.tabs.length > 0;
    button.hidden = showing;
    button.setAttribute('aria-expanded', String(showing));
    confirmation.hidden = !showing;
    if (showing) {
      // The runtime owns plural selection: it derives the category from the
      // count, so this call site never picks a suffix by hand and never asks for
      // a bare key the catalog no longer carries.
      $('tab-switcher-close-confirm-text').textContent =
        text('tabs_close_all_confirm', { count: model.tabs.length });
      if (focus) $('tab-switcher-close-cancel').focus();
    } else if (focus) button.focus();
  }
  function renderSwitcher() {
    // The last tab may close (Ctrl+W) while the switcher is open: hide it
    // instead of leaving an empty panel with focus on a hidden button.
    if (!model.tabs.length && !$('tab-switcher').hidden) closeSwitcher();
    const query = $('tab-search').value.toLowerCase();
    $('tab-search').placeholder = text('tabs_search');
    $('tab-search').setAttribute('aria-label', text('tabs_search'));
    $('tab-switcher-count').textContent = model.tabs.length;
    $('tab-switcher-close-all').disabled = !model.tabs.length;
    $('tab-switcher-close-duplicates').disabled = duplicateTabsToClose().length === 0;
    if (!model.tabs.length) setCloseAllConfirmation(false);
    else if (!$('tab-switcher-close-confirm').hidden) setCloseAllConfirmation(true);
    const list = $('tab-switcher-list');
    list.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const tab of model.tabs) {
      const welcome = isWelcome(tab);
      const name = tabName(tab);
      const subline = welcome ? text('tabs_welcome_sub') : (tab.image.file.path || text('tabs_clipboard'));
      const haystack = (name + ' ' + (welcome ? subline : (tab.image.file.path || ''))).toLowerCase();
      if (!haystack.includes(query)) continue;
      const row = document.createElement('div');
      row.className = 'tab-switcher-item';
      row.classList.toggle('active', tab.id === model.activeId);
      const open = document.createElement('button');
      open.type = 'button'; open.className = 'tab-switcher-item-open';
      const title = document.createElement('span'); title.className = 'tab-switcher-item-title';
      const mediaType = mediaTypeForTab(tab);
      const icon = document.createElement('span'); icon.className = 'tab-switcher-item-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.dataset.mediaType = mediaType;
      icon.hidden = state.settings.app.showTabMediaIcons === false && mediaType !== 'star';
      if (!icon.hidden) icon.append(iconSvg(mediaType));
      const nameNode = document.createElement('span'); nameNode.className = 'tab-switcher-item-name'; nameNode.textContent = name;
      title.append(icon, nameNode);
      const filePath = document.createElement('small'); filePath.textContent = subline;
      open.append(title, filePath);
      open.addEventListener('click', () => { setCloseAllConfirmation(false); setSwitcherHidden(true); void activate(tab.id); });
      const close = document.createElement('button');
      close.type = 'button'; close.className = 'tab-switcher-item-close';
      close.setAttribute('aria-label', text('tabs_close_named').replace('{name}', name));
      close.append(iconSvg('x'));
      close.addEventListener('click', event => { event.stopPropagation(); closeTabs([tab.id]); });
      row.append(open, close);
      fragment.append(row);
    }
    if (!fragment.childNodes.length) {
      const empty = document.createElement('p'); empty.className = 'tab-switcher-empty';
      empty.textContent = query ? text('tabs_search_empty') : text('tabs_none_open');
      fragment.append(empty);
    }
    list.append(fragment);
  }
  async function ensureDraft(tab) {
    if (isWelcome(tab)) return;
    const image = tab.image;
    if (image.file.path || image.draftId) return;
    if (!image.draftPromise) {
      image.draftPromise = (async () => {
        const url = image.url || URL.createObjectURL(image.file);
        let blob;
        try { blob = await (await fetch(url)).blob(); }
        finally { if (url !== image.url) URL.revokeObjectURL(url); }
        if (blob.type !== 'image/png') {
          const source = new Image();
          const temporary = URL.createObjectURL(blob);
          try {
            source.src = temporary; await source.decode();
            const canvas = document.createElement('canvas'); canvas.width = source.naturalWidth; canvas.height = source.naturalHeight;
            canvas.getContext('2d').drawImage(source, 0, 0);
            blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          } finally { source.removeAttribute('src'); URL.revokeObjectURL(temporary); }
        }
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        const result = await window.electronAPI.saveSessionDraft(btoa(binary));
        if (!result.ok) throw new Error(result.error || 'DRAFT_SAVE_FAILED');
        image.draftId = result.id;
      })().finally(() => { delete image.draftPromise; });
    }
    await image.draftPromise;
  }
  function changed() {
    syncTitle();
    // The welcome panel lists closed tabs, so it follows every tab change.
    window.renderWelcomeRecents?.();
    if (!ready || !isElectron || !state.settings.app.restoreSession) return;
    clearTimeout(sessionTimer);
    sessionTimer = setTimeout(() => void flush(), 400);
  }
  function flush() {
    clearTimeout(sessionTimer);
    sessionQueue = sessionQueue.catch(() => false).then(async () => {
      if (!ready || !isElectron || !state.settings.app.restoreSession) return true;
      capture();
      for (const tab of [...model.tabs]) await ensureDraft(tab);
      capture();
      const snapshot = model.snapshot();
      const serialized = JSON.stringify(snapshot);
      if (serialized === lastSession) return true;
      const result = await window.electronAPI.saveSession(snapshot);
      if (!result.ok) throw new Error(result.error || 'SESSION_SAVE_FAILED');
      lastSession = serialized; saveErrorShown = false;
      return true;
    }).catch(error => {
      const detail = error && typeof error === 'object'
        ? [error.name, error.message, error.stack].filter(Boolean).join('\n') || String(error)
        : String(error);
      const pending = model.tabs
        .filter(tab => !isWelcome(tab) && !tab.image?.file?.path && !tab.image?.draftId)
        .map(tab => `${tab.id}:${tab.image?.file?.name || '?'}:${JSON.stringify(tab.image?.file || null).slice(0, 240)}`)
        .join(' | ');
      console.error('Unable to save workspace:', detail + (pending ? ` (pending drafts: ${pending})` : ''));
      if (!saveErrorShown) showToast(text('tabs_session_save_error'), 'error', 5000);
      saveErrorShown = true;
      return false;
    });
    return sessionQueue;
  }
  function settingsChanged() {
    if (!ready || !isElectron) return;
    const enabled = state.settings.app.restoreSession === true;
    if (enabled === restoreEnabled) return;
    restoreEnabled = enabled;
    lastSession = '';
    if (enabled) changed();
    else {
      clearTimeout(sessionTimer);
      sessionQueue = sessionQueue.then(async () => {
        // Restored clipboard images may be served directly from a draft file.
        // Keep their bytes in memory before removing session-owned files.
        for (const tab of [...model.tabs, ...model.closed]) {
          if (isWelcome(tab)) continue;
          const image = tab.image;
          if (!image.file.path && image.draftId && image.url && !image.url.startsWith('blob:')) {
            image.url = URL.createObjectURL(await (await fetch(image.url)).blob());
            image.thumbUrl = image.url;
          }
          delete image.draftId;
        }
        const result = await window.electronAPI.clearSession();
        if (!result.ok) throw new Error(result.error);
      }).catch(error => { console.error('Unable to clear saved session:', error); showToast(text('tabs_session_save_error'), 'error'); });
    }
  }
  async function restore() {
    restoreEnabled = state.settings.app.restoreSession === true;
    if (isElectron && restoreEnabled) {
      try {
        const result = await window.electronAPI.loadSession();
        if (!result.ok) showToast(text('tabs_session_load_error'), 'warning', 5000);
        if (result.recovered) showToast(text('tabs_session_recovered'), 'warning', 5000);
        for (const item of result.session.tabs) {
          if (item.welcome) {
            const welcomeTab = model.openWelcome({ activate: false });
            welcomeTab.id = item.id;
            continue;
          }
          // Restored media must stay quiet until the user explicitly plays it.
          // This runtime flag is intentionally absent from the saved session.
          const image = { file: { name: item.name || item.path?.split(/[\\/]/).pop() || text('tabs_clipboard'), path: item.path, size: 0 },
            draftId: item.draftId, url: item.draftPath ? mediaUrl(item.draftPath) : null,
            fromClipboard: !item.path, missingDraft: !item.path && !item.draftPath, loaded: false, w: 0, h: 0, size: 0,
            suppressAutoplayUntilPlayed: true };
          ownedImages.add(image);
          const tab = model.open(image, { activate: false, view: item.view, source: item.source, reusePath: false });
          tab.id = item.id; tab.scrollTop = item.scrollTop;
          tab.sidebarOpen = typeof item.sidebarOpen === 'boolean' ? item.sidebarOpen : null;
          if (item.source === 'favorites') {
            tab.favoritesReturnId = item.favoritesReturnId || null;
            tab.favoritesReturnPath = item.favoritesReturnPath || null;
          }
        }
        model.nextId = Math.max(0, ...model.tabs.map(tab => Number(tab.id.slice(4)))) + 1;
        const target = model.tabs.find(tab => tab.id === result.session.activeId) || model.tabs[0];
        if (target) {
          if (!isWelcome(target) && sidebarStatePerTab()) {
            if (result.forceSidebarClosed) {
              target.sidebarOpen = false;
              setSidebarOpen(false, { persist: false, scan: false });
            } else {
              if (target.sidebarOpen == null) target.sidebarOpen = !!state.sidebarOpen;
              setSidebarOpen(target.sidebarOpen, { persist: false, scan: false });
            }
          }
          if (result.hasPendingOpen) {
            model.activate(target.id);
            clearViewer({ loading: true });
          } else {
            await activate(target.id, { force: true });
          }
        }
      } catch (error) { console.error('Unable to restore workspace:', error); showToast(text('tabs_session_load_error'), 'warning', 5000); }
    }
    ready = true;
    render();
    requestAnimationFrame(revealActiveTab);
    if (isElectron) window.electronAPI.workspaceReady();
  }
  async function edit(callback) {
    if (busy) return;
    busy = true;
    document.body.classList.add('workspace-busy');
    try {
      await callback();
      // Save handlers reload the shared image. Keep navigation locked until that
      // load has finished, including handlers that await path registration.
      if (mainImg.getAttribute('src') && !mainImg.complete) {
        try { await mainImg.decode(); } catch (_) { /* the normal image error UI remains responsible */ }
      }
      capture(); render(); changed();
    } finally {
      busy = false; document.body.classList.remove('workspace-busy');
      if (deferredActivation && !dialogDepth) {
        const id = deferredActivation; deferredActivation = null;
        await activate(id, { force: true });
      }
      if (pendingSuspend) suspend();
    }
  }
  async function dialog(callback) {
    dialogDepth++;
    try { return await callback(); }
    finally {
      dialogDepth--;
      if (!dialogDepth && !busy && deferredActivation) {
        const id = deferredActivation; deferredActivation = null;
        await activate(id, { force: true });
      }
      if (pendingSuspend) suspend();
    }
  }
  function suspend() {
    if (busy || state.isCropping || isEditing()) { pendingSuspend = true; return; }
    pendingSuspend = false;
    capture();
    // Unloading images on tray hide must not interrupt background music.
    // Page visibility stops the visualizer; retain only the active decoder.
    if (window.CVFormats.isAudio(model.active?.image) && !window.CVVideo.element.paused && !window.CVVideo.element.ended) {
      state.openSeq++; state.scanInProgress = false;
      clearPreloads();
      void flush();
      return;
    }
    window.CVYouTube.unload();
    window.CVVideo.unload();
    stopSlideshow({ silent: true });
    state.openSeq++; state.scanInProgress = false;
    clearPreloads();
    if (state.resolveMainImage) state.resolveMainImage();
    mainImg.onload = null; mainImg.onerror = null; mainImg.removeAttribute('src');
    $('sidebar-inner').replaceChildren();
    for (const tab of model.tabs) {
      if (isWelcome(tab)) continue;
      delete tab.image.staticUrl; tab.image.loaded = false;
    }
    suspended = true;
    void flush();
  }
  function resume() { pendingSuspend = false; if (suspended && model.activeId) void activate(model.activeId, { force: true }); }
  function imageHasPendingEdits(image) {
    const tab = model.tabs.find(item => item.image === image);
    return !image.file.path || !!tab?.view.hasChanges || !!imageHistory.current(tab)?.pending ||
      (model.active?.image === image && state.images[state.current] === image && state.hasChanges);
  }
  function invalidateExternal(image) {
    const key = pathKey(image.file.path);
    const candidates = new Set([...model.tabs.filter(tab => !isWelcome(tab)).map(tab => tab.image), ...state.images]);
    const invalidated = [];
    for (const item of candidates) {
      if (pathKey(item.file.path) !== key || imageHasPendingEdits(item)) continue;
      const tab = model.tabs.find(entry => entry.image === item);
      if (tab) clearHistory(tab); else dropHistoryOverride(item);
      item.diskRevision = (item.diskRevision || 0) + 1;
      item.url = null;
      item.thumbUrl = null;
      item.thumbFailed = false;
      item.loaded = false;
      item.w = 0;
      item.h = 0;
      delete item.staticUrl;
      invalidated.push(item);
    }
    if (!invalidated.length) return invalidated;
    clearPreloads();
    for (const item of invalidated) {
      const itemTab = model.tabs.find(entry => entry.image === item);
      if (itemTab) dropHistoryOverride(item);
    }
    const dir = pathKey(folderDirFromPath(image.file.path));
    const cached = folderScanCache.get(dir);
    if (cached) {
      cached.thumbs.delete(key);
      cached.scannedAt = 0;
      cached.signature = '';
    }
    return invalidated;
  }
  function refresh(image) {
    const tab = model.active;
    const index = state.images.indexOf(image);
    if (!tab || isWelcome(tab) || tab.image !== image || index < 0 || busy || suspended || state.transitioning || pendingView) return false;
    capture();
    pendingView = { tab, view: { ...tab.view } };
    clearPreloads();
    showImage(index, null, true);
    buildSidebar();
    render();
    changed();
    return true;
  }
  function imageBound(image) {
    const tab = model.tabs.find(item => item.image === image);
    if (!tab) return;
    for (const other of model.tabs) {
      if (other === tab || pathKey(other.image.file.path) !== pathKey(image.file.path)) continue;
      clearHistory(other);
      other.image.loaded = false;
      other.image.url = null;
      other.image.thumbUrl = null;
      other.image.thumbFailed = false;
      other.image.w = 0;
      other.image.h = 0;
      delete other.image.staticUrl;
    }
    folderScanCache.delete(pathKey(folderDirFromPath(image.file.path)));
    if (model.active === tab) buildSidebar();
    render(); changed();
  }
  async function relocate(id, filePath) {
    if (!canSwitch()) return;
    const tab = model.tabs.find(item => item.id === id);
    if (!tab) return;
    const result = await window.electronAPI.registerPaths([filePath]);
    if (!model.tabs.includes(tab)) return;
    if (!result.registered?.length) {
      window.showToast?.(text('toast_relocate_error'), 'error');
      return;
    }
    const existing = model.findPath(result.registered[0]);
    if (existing && existing !== tab) { await activate(existing.id); return; }
    clearHistory(tab);
    tab.image.file = { name: result.registered[0].split(/[\\/]/).pop(), path: result.registered[0], size: 0 };
    delete tab.image.diskFingerprint;
    tab.image.diskChanged = false;
    tab.image.diskConflictNotified = false;
    tab.image.url = null; tab.image.unavailable = false; tab.image.missingDraft = false;
    delete tab.image.draftId;
    await activate(id, { force: true });
  }
  function fileDeleted(image) {
    capture();
    const key = pathKey(image.file.path);
    const neighbors = state.images.filter(item => item !== image && (!key || pathKey(item.file.path) !== key));
    const previous = model.activeId;
    for (const tab of [...model.tabs]) {
      if (tab.image === image || (key && tab.image && pathKey(tab.image.file.path) === key)) {
        clearHistory(tab);
        model.close(tab.id, { remember: false });
      }
    }
    model.closed = model.closed.filter(tab => tab.image !== image &&
      (!key || !tab.image || pathKey(tab.image.file.path) !== key));
    if (key) folderScanCache.delete(pathKey(folderDirFromPath(image.file.path)));
    if (previous !== model.activeId) {
      if (!model.activeId && neighbors.length) model.open(neighbors[0]);
      if (model.activeId) void activate(model.activeId, { force: true });
      else { clearViewer(); render(); changed(); }
    } else {
      state.images = neighbors;
      syncCurrentIndex(state.images.indexOf(model.active?.image));
      buildSidebar(); changed();
    }
    prune();
  }
  function initialize() {
    const list = $('image-tab-list');
    ttBind($('image-tabs-open'));
    ttBind($('image-tabs-list-btn'));
    let tabWheelRaf = null;
    let tabWheelTarget = 0;
    let tabHoverRevealTimer = null;
    let tabScrollIdleTimer = null;
    let suppressTabRevealUntilMove = false;
    let tabRevealPointerOrigin = null;
    let hoveredTabShell = null;
    const clearTabHoverRevealTimer = () => {
      if (tabHoverRevealTimer) {
        clearTimeout(tabHoverRevealTimer);
        tabHoverRevealTimer = null;
      }
    };
    const stopTabWheelScroll = () => {
      if (tabWheelRaf) cancelAnimationFrame(tabWheelRaf);
      tabWheelRaf = null;
    };
    const stepTabWheelScroll = () => {
      const current = list.scrollLeft;
      const distance = tabWheelTarget - current;
      if (Math.abs(distance) < .5) {
        list.scrollLeft = tabWheelTarget;
        tabWheelRaf = null;
        return;
      }
      list.scrollLeft = current + distance * .22;
      // Chromium can round subpixel scrolls to physical pixels and stop making progress.
      if (list.scrollLeft === current) {
        list.scrollLeft = tabWheelTarget;
        tabWheelRaf = null;
        return;
      }
      tabWheelRaf = requestAnimationFrame(stepTabWheelScroll);
    };
    list.addEventListener('wheel', event => {
      clearTabHoverRevealTimer();
      if (event.ctrlKey || list.scrollWidth <= list.clientWidth) { stopTabWheelScroll(); return; }
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!delta) return;
      const scale = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? list.clientWidth : 1;
      const maxScroll = list.scrollWidth - list.clientWidth;
      event.preventDefault();
      tabWheelTarget = Math.max(0, Math.min(maxScroll,
        (tabWheelRaf ? tabWheelTarget : list.scrollLeft) + delta * scale));
      if (!tabWheelRaf) tabWheelRaf = requestAnimationFrame(stepTabWheelScroll);
    }, { passive: false });
    window.addEventListener('blur', stopTabWheelScroll);
    list.addEventListener('pointerover', event => {
      const button = event.target.closest('.image-tab');
      if (button) prepareTooltip(button);

      const shell = event.target.closest('.image-tab-shell');
      if (shell === hoveredTabShell) return;
      hoveredTabShell = shell;
      clearTabHoverRevealTimer();
      if (
        !shell ||
        list.scrollWidth <= list.clientWidth + 2 ||
        suppressTabRevealUntilMove ||
        tabScrollIdleTimer ||
        tabWheelRaf ||
        tabScrollRaf ||
        tabDrag ||
        tabDragPending
      ) {
        return;
      }
      const pointerPos = { x: event.clientX, y: event.clientY };
      tabHoverRevealTimer = setTimeout(() => {
        tabHoverRevealTimer = null;
        if (
          !shell.isConnected ||
          !shell.matches(':hover') ||
          suppressTabRevealUntilMove ||
          tabScrollIdleTimer ||
          tabWheelRaf ||
          tabScrollRaf ||
          tabDrag ||
          tabDragPending
        ) {
          return;
        }
        const delta = computeClippedTabScrollDelta(
          shell.getBoundingClientRect(),
          list.getBoundingClientRect()
        );
        if (delta !== 0) {
          suppressTabRevealUntilMove = true;
          tabRevealPointerOrigin = pointerPos;
          list.scrollBy({ left: delta, behavior: 'smooth' });
        }
      }, TAB_HOVER_REVEAL_MS);
    });
    list.addEventListener('pointermove', event => {
      if (!suppressTabRevealUntilMove) return;
      if (
        !tabRevealPointerOrigin ||
        Math.abs(event.clientX - tabRevealPointerOrigin.x) >= 3 ||
        Math.abs(event.clientY - tabRevealPointerOrigin.y) >= 3
      ) {
        suppressTabRevealUntilMove = false;
        tabRevealPointerOrigin = null;
      }
    });
    list.addEventListener('pointerleave', () => {
      hoveredTabShell = null;
      clearTabHoverRevealTimer();
      suppressTabRevealUntilMove = false;
      tabRevealPointerOrigin = null;
    });
    list.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Delete') {
        event.preventDefault(); event.stopPropagation();
        closeImage();
        const button = $(model.activeId); if (button) button.focus();
        return;
      }
      const target = listFocusIndex(model.tabs, event.key, model.active, 'ArrowRight', 'ArrowLeft');
      if (target < 0) return;
      event.preventDefault(); event.stopPropagation();
      const focusActive = () => { const button = $(model.activeId); if (button) button.focus(); };
      void activate(model.tabs[target].id).then(focusActive);
    });
    $('image-tabs-list-btn').addEventListener('click', toggleTabSwitcher);
    $('image-tabs-open').addEventListener('click', () => void openWelcomeTab());
    $('tab-switcher-close-duplicates').addEventListener('click', () => {
      setCloseAllConfirmation(false);
      closeTabs(duplicateTabsToClose());
    });
    $('tab-switcher-close-all').addEventListener('click', () => {
      setCloseAllConfirmation(true, true);
    });
    $('tab-switcher-close-cancel').addEventListener('click', () => setCloseAllConfirmation(false, true));
    $('tab-switcher-close-confirm-btn').addEventListener('click', () => {
      setCloseAllConfirmation(false);
      setSwitcherHidden(true);
      closeTabs(model.tabs.map(tab => tab.id));
    });
    const tabBar = $('image-tabs');
    const tabList = $('image-tab-list');
    // Double-click on the empty strip opens the file dialog, like a browser.
    tabBar.addEventListener('dblclick', (event) => {
      if ((event.target === tabBar || event.target === tabList) && window.openImageDialog) window.openImageDialog();
    });
    // Context menu for the empty strip (tab shells bind their own).
    tabBar.addEventListener('contextmenu', (event) => {
      if (event.target === tabBar || event.target === tabList) showCustomContextMenu(event, 'tab-bar', {});
    });
    // Press-and-hold scrolls the strip steadily; a short click still jumps a page.
    let tabScrollRaf = null;
    let tabScrollHeld = false;
    const stopTabScroll = () => {
      if (tabScrollRaf) { cancelAnimationFrame(tabScrollRaf); tabScrollRaf = null; }
    };
    const startTabScroll = (direction) => {
      clearTabHoverRevealTimer();
      stopTabScroll();
      stopTabWheelScroll();
      tabScrollHeld = true;
      const step = () => {
        tabList.scrollLeft += direction * 8;
        tabScrollRaf = requestAnimationFrame(step);
      };
      tabScrollRaf = requestAnimationFrame(step);
    };
    const bindHoldScroll = (btn, direction) => {
      btn.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        startTabScroll(direction);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stopTabScroll));
      btn.addEventListener('click', () => {
        if (tabScrollHeld) { tabScrollHeld = false; return; }
        clearTabHoverRevealTimer();
        stopTabWheelScroll();
        tabList.scrollBy({ left: direction * tabList.clientWidth * 0.75, behavior: 'smooth' });
      });
    };
    bindHoldScroll($('image-tabs-scroll-left'), -1);
    bindHoldScroll($('image-tabs-scroll-right'), 1);
    bindTabDrag();
    tabList.addEventListener('scroll', syncTabOverflow, { passive: true });
    tabList.addEventListener('scroll', () => {
      clearTabHoverRevealTimer();
      if (tabScrollIdleTimer) clearTimeout(tabScrollIdleTimer);
      tabScrollIdleTimer = setTimeout(() => {
        tabScrollIdleTimer = null;
      }, TAB_HOVER_REVEAL_MS);
    }, { passive: true });
    window.addEventListener('resize', revealActiveTab);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) requestAnimationFrame(revealActiveTab);
    });
    $('btn-relocate-tab').addEventListener('click', async () => {
      const id = model.activeId;
      const result = await window.electronAPI.openFile();
      const filePath = Array.isArray(result) ? result[0] : result;
      if (filePath) await relocate(id, filePath);
    });
    $('tab-search').addEventListener('input', renderSwitcher);
    $('tab-search').addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'Enter') {
        event.preventDefault(); event.stopPropagation();
        $('tab-switcher-list').querySelector('.tab-switcher-item-open')?.focus();
      }
    });
    $('tab-switcher-list').addEventListener('keydown', event => {
      const items = [...$('tab-switcher-list').querySelectorAll('.tab-switcher-item-open')];
      const target = listFocusIndex(items, event.key, document.activeElement, 'ArrowDown', 'ArrowUp');
      if (target < 0) return;
      event.stopPropagation();
      event.preventDefault();
      items[target]?.focus();
      // Other keys, Escape included, keep bubbling: the document handler
      // closes the switcher and returns focus to its button.
    });
    document.addEventListener('pointerdown', event => {
      if (!event.target.closest('#tab-switcher, #image-tabs-list-btn')) {
        setSwitcherHidden(true);
        setCloseAllConfirmation(false);
      }
    });
    document.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const isReopen = (event.shiftKey && event.key.toLowerCase() === 't');
      if (!['tab', 'w', 't', 'k'].includes(key)) return;
      if (event.shiftKey && !isReopen && key !== 'tab') return;
      if (event.target?.closest?.('input, textarea, [contenteditable="true"]') && event.key !== 'Tab') return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'Tab') {
        event.preventDefault(); event.stopImmediatePropagation();
        void cycle(event.shiftKey ? -1 : 1);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'w') {
        event.preventDefault(); event.stopImmediatePropagation();
        closeImage();
        return;
      }
      if (isReopen) {
        event.preventDefault(); event.stopImmediatePropagation();
        reopen();
        return;
      }
      const blocked = state.isCropping ||
        document.body.classList.contains('modal-open') ||
        document.querySelector('.modal-overlay.active') ||
        busy;
      if (!blocked && (event.ctrlKey || event.metaKey) && key === 'k') {
        event.preventDefault(); event.stopImmediatePropagation();
        toggleTabSwitcher();
        return;
      }
      if (!blocked && (event.ctrlKey || event.metaKey) && key === 't') {
        event.preventDefault(); event.stopImmediatePropagation();
        void openWelcomeTab().then(tab => { if (tab) $(tab.id)?.focus(); });
      }
    }, true);
    document.addEventListener('click', event => {
      if (busy && event.target.closest('#kbd-hint, #sidebar, #main-menu, .modal-overlay')) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, true);
    window.addEventListener('pointerup', changed);
    window.addEventListener('wheel', changed, { passive: true });
    window.addEventListener('keyup', changed);
    window.addEventListener('beforeunload', event => {
      capture();
      if (allowUnload || !isElectron) return;
      event.returnValue = false;
      // Overlays that hold in-progress image work must not be dismissed by a
      // quit; chrome-only ones (config, properties, reminders) hold nothing,
      // so they are closed here instead of stalling the quit chain and
      // pulling the hidden window back on screen. Crop holds nothing
      // committed either: it is cancelled, not used as a quit blocker.
      if (state.isCropping) window.exitCropMode();
      if (busy || dialogDepth > 0 || activeModalAmong(QUIT_BLOCKING_MODAL_IDS)) {
        showToast(text('tabs_finish_edit'), 'warning');
        return;
      }
      document.querySelectorAll('.modal-overlay.active').forEach(overlay => overlay.classList.remove('active'));
      const finish = async () => {
        if (state.settings.app.restoreSession && !(await flush())) return;
        await window.CVAudioEngine.shutdown();
        allowUnload = true;
        window.electronAPI.finishWorkspaceClose();
      };
      confirmDiscard(model.tabs, () => void finish(), { sessionPreserved: true });
    });
    if (isElectron) window.electronAPI.onSuspendWorkspace(suspend);
    render();
  }
  return { model, history: imageHistory, get busy() { return busy; }, get ready() { return ready; }, capture, render,
    activate, leaveFavoritesView, openPath, openFiles, dropFiles, openYouTube, beforeShow, viewFor, restoreView, closeTabs, reopen, reopenClosed, clearClosed,
    contextMenu, barMenu, clearPreloads, release, changed, flush, settingsChanged, restore, edit, dialog, syncTitle,
    suspend, resume, imageBound, invalidateExternal, refresh, relocate, fileDeleted, initialize, isEditing, canSwitch, requestUpdateInstall,
    setHistoryOverride, dropHistoryOverride, clearHistory, historyPending, closeSwitcher, openWelcomeTab };
})();
