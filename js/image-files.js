(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CVImageFiles = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function fingerprint(info) {
    if (!info) return null;
    return [info.size, info.modified, info.created].map(value => Number.isFinite(value) ? value : '').join(':');
  }

  function create({ getInfo, isTracked = () => true, isEdited = () => false, invalidate = () => [] } = {}) {
    const pending = new WeakMap();

    function entryFor(image) {
      let entry = pending.get(image);
      if (!entry) {
        entry = { generation: 0, promise: null };
        pending.set(image, entry);
      }
      return entry;
    }

    function read(image, entry) {
      const generation = ++entry.generation;
      const promise = (async () => {
        const info = await getInfo(image.file.path);
        if (entry.generation !== generation) return null;
        return info ? { value: fingerprint(info), missing: false } : { value: null, missing: true };
      })();
      entry.promise = promise;
      return promise;
    }

    async function markBaseline(image) {
      if (!image?.file?.path || !isTracked(image)) return false;
      const entry = entryFor(image);
      const request = read(image, entry);
      let result;
      try {
        result = await request;
      } catch (_) {
        return false;
      } finally {
        if (entry.promise === request) entry.promise = null;
      }
      if (!result?.value) return false;
      image.diskFingerprint = result.value;
      image.diskChanged = false;
      image.diskMissing = false;
      image.diskConflictNotified = false;
      return true;
    }

    async function check(image) {
      if (!image?.file?.path || !isTracked(image)) return null;
      const entry = entryFor(image);
      if (!entry.promise) entry.promise = read(image, entry);
      const generation = entry.generation;
      const promise = entry.promise;
      let result;
      try {
        result = await promise;
      } catch (_) {
        result = null;
      } finally {
        if (entry.promise === promise) entry.promise = null;
      }
      if (!result || entry.generation !== generation) return null;
      const { value: next, missing } = result;
      if (typeof image.diskFingerprint !== 'string') {
        const recovering = !!image.diskMissing;
        if (next) image.diskFingerprint = next;
        image.diskChanged = !!missing;
        image.diskMissing = !!missing;
        if (recovering && !missing) {
          const images = invalidate(image) || [];
          return { changed: true, initialized: true, missing: false, images };
        }
        return { changed: false, initialized: true, missing };
      }
      if (missing) {
        const changed = !image.diskChanged;
        image.diskChanged = true;
        image.diskMissing = true;
        if (isEdited(image)) return { changed: false, conflict: true, missing: true };
        if (!changed) return { changed: false, missing: true, images: [] };
        const images = invalidate(image) || [];
        for (const item of images) item.diskMissing = true;
        return { changed, missing: true, images };
      }
      if (next === image.diskFingerprint) {
        const reverted = !!image.diskChanged;
        const recovering = !!image.diskMissing;
        image.diskChanged = false;
        image.diskMissing = false;
        image.diskConflictNotified = false;
        if (recovering && !isEdited(image)) {
          const images = invalidate(image) || [];
          return { changed: true, reverted, missing: false, images };
        }
        return { changed: false, reverted };
      }

      const edited = isEdited(image);
      image.diskChanged = true;
      image.diskMissing = false;
      if (edited) return { changed: false, conflict: true, missing: false, fingerprint: next };
      const images = invalidate(image) || [];
      for (const item of images) {
        item.diskFingerprint = next;
        item.diskChanged = false;
        item.diskConflictNotified = false;
      }
      return { changed: true, missing: false, fingerprint: next, images };
    }

    return { check, markBaseline };
  }

  return { fingerprint, create };
});
