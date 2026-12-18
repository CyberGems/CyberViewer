'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { parse: parseYouTubeSource } = require('../js/youtube-source');

const MAX_KEPT_ENTRIES = 50;
const THUMB_EXT = '.jpg';
const TMP_SUFFIX = '.jpg.tmp';

/** Same identity rule as the renderer: YouTube links are case-sensitive,
 *  filesystem paths are not. */
function recentThumbEntryKey(entry) {
  if (typeof entry !== 'string') return '';
  const value = entry.trim();
  if (!value) return '';
  return parseYouTubeSource(value) ? value : value.toLowerCase();
}

function recentThumbFileName(entry) {
  const key = recentThumbEntryKey(entry);
  if (!key) return '';
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32) + THUMB_EXT;
}

function recentThumbPath(dir, entry) {
  const name = recentThumbFileName(entry);
  return name ? path.join(dir, name) : '';
}

/** Build a safe YouTube thumbnail URL from oEmbed metadata or a validated video ID. */
function youtubeThumbnailUrl(source, metadata) {
  if (metadata?.thumbnailUrl) return metadata.thumbnailUrl;
  if (source?.videoId) return `https://i.ytimg.com/vi/${encodeURIComponent(source.videoId)}/hqdefault.jpg`;
  return '';
}

/**
 * Delete recent-thumbnail files that no longer belong to an active recent
 * entry, plus stale temporary files from interrupted writes.
 * @returns {{ removed: number, freedBytes: number }}
 */
function pruneRecentThumbs(dir, entries) {
  const list = (Array.isArray(entries) ? entries : [])
    .filter((entry) => typeof entry === 'string' && entry)
    .slice(0, MAX_KEPT_ENTRIES);
  const keep = new Set(list.map(recentThumbFileName).filter(Boolean));
  if (!fs.existsSync(dir)) return { removed: 0, freedBytes: 0 };

  let names;
  try { names = fs.readdirSync(dir); }
  catch (_) { return { removed: 0, freedBytes: 0 }; }

  let removed = 0;
  let freedBytes = 0;
  for (const name of names) {
    const isThumb = name.endsWith(THUMB_EXT);
    const isTemp = name.endsWith(TMP_SUFFIX);
    if (!isThumb && !isTemp) continue;
    if (isThumb && keep.has(name)) continue;
    const full = path.join(dir, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      fs.unlinkSync(full);
      removed++;
      freedBytes += stat.size;
    } catch (_) {
      // Skip files already gone or briefly locked.
    }
  }
  return { removed, freedBytes };
}

module.exports = {
  recentThumbEntryKey,
  recentThumbFileName,
  recentThumbPath,
  youtubeThumbnailUrl,
  pruneRecentThumbs,
  THUMB_EXT,
  TMP_SUFFIX
};
