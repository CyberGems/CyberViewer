'use strict';
/* global AbortSignal */

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_TITLE_LENGTH = 200;
const MAX_CACHE_ENTRIES = 100;
const THUMBNAIL_HOSTS = new Set(['i.ytimg.com', 'img.youtube.com']);

function cleanTitle(value, maxLength = MAX_TITLE_LENGTH) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, maxLength);
}

function cleanThumbnailUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    if (!THUMBNAIL_HOSTS.has(url.hostname.toLowerCase())) return '';
    return url.href;
  } catch (_) {
    return '';
  }
}

/**
 * Fetches public YouTube oEmbed metadata for a validated canonical source.
 * Results are cached in memory; failures are not cached so a retry can recover.
 */
function createYouTubeMetadataService({
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxEntries = MAX_CACHE_ENTRIES
} = {}) {
  const cache = new Map();

  function get(source) {
    const url = typeof source === 'string' ? source : source?.url;
    if (!url || typeof fetchImpl !== 'function') return Promise.resolve(null);
    if (cache.has(url)) return cache.get(url);

    const endpoint = new URL('https://www.youtube.com/oembed');
    endpoint.searchParams.set('url', url);
    endpoint.searchParams.set('format', 'json');
    const request = (async () => {
      try {
        const response = await fetchImpl(endpoint.href, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (!response || !response.ok) return null;
        const payload = await response.json();
        const title = cleanTitle(payload?.title);
        if (!title) return null;
        return {
          title,
          thumbnailUrl: cleanThumbnailUrl(payload?.thumbnail_url),
          author: cleanTitle(payload?.author_name)
        };
      } catch (_) {
        return null;
      }
    })();

    cache.set(url, request);
    request.then(result => {
      if (!result) {
        if (cache.get(url) === request) cache.delete(url);
        return;
      }
      while (cache.size > maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    });
    return request;
  }

  return {
    get,
    clear: () => cache.clear(),
    get size() { return cache.size; }
  };
}

module.exports = {
  createYouTubeMetadataService,
  cleanTitle,
  cleanThumbnailUrl,
  DEFAULT_TIMEOUT_MS,
  MAX_TITLE_LENGTH
};
