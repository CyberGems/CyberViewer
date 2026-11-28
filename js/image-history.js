(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CVImageHistory = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_LIMITS = {
    maxStates: 12,
    maxSnapshotBytes: 24 * 1024 * 1024,
    maxTabBytes: 64 * 1024 * 1024,
    maxTotalBytes: 128 * 1024 * 1024,
    maxPixels: 20 * 1000 * 1000,
    maxTotalStates: 96,
    maxTabs: 32
  };

  function create({ limits = {}, onEvict = null } = {}) {
    const config = { ...DEFAULT_LIMITS, ...limits };
    const histories = new Map();
    let totalBytes = 0;
    let sequence = 0;

    function emptyHistory() {
      return { states: [], index: -1, bytes: 0, truncated: 0, unavailable: null, lastUsed: 0 };
    }

    function recount() {
      const allBlobs = new Set();
      for (const history of histories.values()) {
        const tabBlobs = new Set();
        for (const state of history.states) {
          if (tabBlobs.has(state.blob)) continue;
          tabBlobs.add(state.blob);
          allBlobs.add(state.blob);
        }
        history.bytes = 0;
        for (const blob of tabBlobs) history.bytes += blob.size;
      }
      totalBytes = 0;
      for (const blob of allBlobs) totalBytes += blob.size;
    }

    function touch(tab, history = histories.get(tab)) {
      if (!history) return null;
      history.lastUsed = ++sequence;
      return history;
    }

    function historyFor(tab) {
      let history = histories.get(tab);
      if (!history) {
        history = emptyHistory();
        histories.set(tab, history);
      }
      return touch(tab, history);
    }

    function validateDimensions(width, height) {
      if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return 'capture-failed';
      if (width * height > config.maxPixels) return 'too-large';
      return null;
    }

    function validate(snapshot) {
      const dimensionError = validateDimensions(snapshot?.width, snapshot?.height);
      if (dimensionError) return dimensionError;
      if (!snapshot?.blob || !Number.isFinite(snapshot.blob.size)) return 'capture-failed';
      if (snapshot.blob.size > config.maxSnapshotBytes) return 'too-large';
      return null;
    }

    function makeState(snapshot) {
      return Object.freeze({
        blob: snapshot.blob,
        width: snapshot.width,
        height: snapshot.height,
        rotation: ((Number(snapshot.rotation) || 0) % 360 + 360) % 360,
        path: typeof snapshot.path === 'string' ? snapshot.path : '',
        diskFingerprint: typeof snapshot.diskFingerprint === 'string' ? snapshot.diskFingerprint : '',
        pending: !!snapshot.pending,
        kind: snapshot.kind === 'pixels' ? 'pixels' : 'metadata',
        seq: ++sequence,
        external: !!snapshot.external
      });
    }

    function dropOldest(history) {
      if (!history || history.index <= 0) return false;
      history.states.shift();
      history.index--;
      history.truncated++;
      recount();
      return true;
    }

    function oldestPast() {
      let oldest = null;
      for (const [tab, history] of histories) {
        if (history.index <= 0) continue;
        const state = history.states[0];
        if (!oldest || history.lastUsed < oldest.history.lastUsed ||
          (history.lastUsed === oldest.history.lastUsed && state.seq < oldest.state.seq)) {
          oldest = { tab, history, state };
        }
      }
      return oldest;
    }

    function invalidate(tab) {
      const history = histories.get(tab);
      if (!history) return;
      history.states = [];
      history.index = -1;
      history.bytes = 0;
      touch(tab, history);
      recount();
    }

    function evict(tab) {
      const history = histories.get(tab);
      if (!history || history.index >= 0) return false;
      histories.delete(tab);
      if (typeof onEvict === 'function') onEvict(tab);
      return true;
    }

    function trim(protectedTab) {
      for (const [tab, history] of histories) {
        if (tab !== protectedTab && history.index < 0) {
          evict(tab);
          continue;
        }
        while (history.states.length > config.maxStates || history.bytes > config.maxTabBytes) {
          if (!dropOldest(history)) break;
        }
      }
      recount();
      let stateCount = 0;
      for (const history of histories.values()) stateCount += history.states.length;
      while (stateCount > config.maxTotalStates) {
        const candidate = oldestPast();
        if (!candidate) break;
        dropOldest(candidate.history);
        stateCount--;
      }
      while (totalBytes > config.maxTotalBytes) {
        const candidate = oldestPast();
        if (!candidate) break;
        dropOldest(candidate.history);
      }
    }

    function failMemory(tab, history) {
      invalidate(tab);
      history.unavailable = 'memory';
      return { ok: false, reason: 'memory' };
    }

    function append(tab, snapshot) {
      const history = historyFor(tab);
      const reason = validate(snapshot);
      if (reason) {
        invalidate(tab);
        history.unavailable = reason;
        return { ok: false, reason };
      }
      if (!history.states.length) {
        let occupiedTabs = 0;
        for (const entry of histories.values()) if (entry.states.length) occupiedTabs++;
        if (occupiedTabs >= config.maxTabs) {
          history.unavailable = 'memory';
          return { ok: false, reason: 'memory' };
        }
      }
      if (history.index >= 0) history.states = history.states.slice(0, history.index + 1);
      history.states.push(makeState(snapshot));
      history.index = history.states.length - 1;
      history.unavailable = null;
      recount();
      trim(tab);
      if (!history.states.length || totalBytes > config.maxTotalBytes) return failMemory(tab, history);
      history.index = Math.min(history.index, history.states.length - 1);
      return { ok: true, state: history.states[history.index] };
    }

    function baseline(tab, snapshot) {
      const history = histories.get(tab);
      if (history?.states.length) return { ok: true, state: history.states[history.index] };
      return append(tab, snapshot);
    }

    function previewUndo(tab) {
      const history = touch(tab);
      if (!history || history.index <= 0) return null;
      return { tab, history, state: history.states[history.index - 1], index: history.index - 1, from: history.index };
    }

    function previewRedo(tab) {
      const history = touch(tab);
      if (!history || history.index >= history.states.length - 1) return null;
      return { tab, history, state: history.states[history.index + 1], index: history.index + 1, from: history.index };
    }

    function commit(preview) {
      if (!preview || histories.get(preview.tab) !== preview.history || preview.history.index !== preview.from ||
        preview.history.states[preview.index] !== preview.state) return false;
      preview.history.index = preview.index;
      touch(preview.tab, preview.history);
      return true;
    }

    function markSaved(tab, identity = {}) {
      const history = touch(tab);
      const state = history?.states[history.index];
      if (!state) return false;
      history.states[history.index] = Object.freeze({
        ...state,
        path: typeof identity.path === 'string' ? identity.path : state.path,
        diskFingerprint: typeof identity.diskFingerprint === 'string' ? identity.diskFingerprint : state.diskFingerprint,
        pending: false,
        external: false
      });
      return true;
    }

    function syncDisk(tab, identity = {}) {
      const history = touch(tab);
      const state = history?.states[history.index];
      if (!state) return false;
      const path = typeof identity.path === 'string' ? identity.path : state.path;
      const diskFingerprint = typeof identity.diskFingerprint === 'string' ? identity.diskFingerprint : state.diskFingerprint;
      const pending = state.pending || state.external || path !== state.path || diskFingerprint !== state.diskFingerprint;
      history.states[history.index] = Object.freeze({ ...state, path, diskFingerprint, pending });
      return true;
    }

    function markExternal(tab) {
      const history = touch(tab);
      if (!history?.states.length) return false;
      history.states = history.states.map(state => Object.freeze({ ...state, external: true, pending: true }));
      return true;
    }

    function discardPending(tab) {
      const history = histories.get(tab);
      if (!history?.states.length) return null;
      let savedIndex = -1;
      for (let distance = 0; distance < history.states.length; distance++) {
        const before = history.index - distance;
        const after = history.index + distance;
        if (before >= 0 && !history.states[before].pending && !history.states[before].external) {
          savedIndex = before;
          break;
        }
        if (after < history.states.length && !history.states[after].pending && !history.states[after].external) {
          savedIndex = after;
          break;
        }
      }
      if (savedIndex < 0) return null;
      history.states = history.states.slice(0, savedIndex + 1);
      history.index = savedIndex;
      touch(tab, history);
      recount();
      return history.states[history.index];
    }

    function replaceCurrent(tab, snapshot) {
      const history = historyFor(tab);
      if (!history.states.length) return append(tab, snapshot);
      const reason = validate(snapshot);
      if (reason) {
        invalidate(tab);
        history.unavailable = reason;
        return { ok: false, reason };
      }
      history.states = history.states.slice(0, history.index + 1);
      history.states[history.index] = makeState(snapshot);
      history.unavailable = null;
      recount();
      trim(tab);
      if (!history.states.length || totalBytes > config.maxTotalBytes) return failMemory(tab, history);
      return { ok: true, state: history.states[history.index] };
    }

    function rebaseRotation(tab, source, delta, identity = {}) {
      const history = historyFor(tab);
      if (!history.states.length) return append(tab, { ...source, ...identity, rotation: 0, pending: false });
      const reason = validate(source);
      if (reason) {
        invalidate(tab);
        history.unavailable = reason;
        return { ok: false, reason };
      }
      const rotationDelta = Number(delta) || 0;
      const path = typeof identity.path === 'string' ? identity.path : source.path || '';
      const diskFingerprint = typeof identity.diskFingerprint === 'string' ? identity.diskFingerprint : source.diskFingerprint || '';
      history.states = history.states.map(state => Object.freeze({
        ...state,
        blob: source.blob,
        width: source.width,
        height: source.height,
        rotation: ((state.rotation - rotationDelta) % 360 + 360) % 360,
        path,
        diskFingerprint,
        pending: true
      }));
      history.unavailable = null;
      recount();
      trim(tab);
      if (!history.states.length || totalBytes > config.maxTotalBytes) return failMemory(tab, history);
      markSaved(tab, { path, diskFingerprint });
      return { ok: true, state: history.states[history.index] };
    }

    function current(tab) {
      const history = touch(tab);
      return history?.states[history.index] || null;
    }

    function status(tab) {
      const history = touch(tab);
      if (!history) return { canUndo: false, canRedo: false, states: 0, bytes: 0, truncated: 0, unavailable: null, pending: false, pixelEdits: false };
      const state = history.states[history.index];
      return {
        canUndo: history.index > 0,
        canRedo: history.index < history.states.length - 1,
        states: history.states.length,
        bytes: history.bytes,
        truncated: history.truncated,
        unavailable: history.unavailable,
        pending: !!state?.pending,
        pixelEdits: history.states.some(item => item.kind === 'pixels')
      };
    }

    function clear(tab) {
      const history = histories.get(tab);
      if (!history) return;
      histories.delete(tab);
      recount();
    }

    return {
      baseline, append, previewUndo, previewRedo, commit, markSaved, syncDisk, replaceCurrent,
      rebaseRotation, current, status, clear, invalidate, markExternal, discardPending, validate, validateDimensions, limits: config
    };
  }

  return { create };
});
