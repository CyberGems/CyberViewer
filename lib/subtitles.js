'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const SUBTITLE_EXTS = new Set(['.srt', '.vtt']);
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const MAX_SUBTITLES = 24;
const MAX_EMBEDDED_TRACKS = 12;
const PROBE_MAX_BYTES = 256 * 1024;
const MAX_EMBEDDED_CACHE_ENTRIES = 32;
const MAX_EMBEDDED_CACHE_BYTES = 32 * 1024 * 1024;
const BITMAP_SUBTITLE_CODECS = new Set([
  'hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub', 'dvb_teletext'
]);
const LANGUAGE_ALIASES = {
  eng: 'en', spa: 'es', deu: 'de', ger: 'de', fra: 'fr', fre: 'fr', ita: 'it', por: 'pt'
};
const embeddedSubtitleCache = new Map();
const embeddedSubtitleRequests = new Map();
let embeddedSubtitleCacheBytes = 0;

function normalizeText(value) {
  return String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function vttTimestamp(hours, minutes, seconds, millis) {
  return `${String(hours || 0).padStart(2, '0')}:${minutes.padStart(2, '0')}:${String(seconds || 0).padStart(2, '0')}.${millis}`;
}

/**
 * Convert SubRip text into WebVTT. Browsers only decode WebVTT in <track>,
 * so sidecar .srt files are converted before they reach the renderer.
 * Existing WebVTT is normalized without altering its cues.
 */
function convertSubtitle(value, ext = '.srt') {
  const source = normalizeText(value);
  if (/^WEBVTT(?:[ \t\n]|$)/.test(source)) return source;
  if (String(ext).toLowerCase() === '.vtt') return `WEBVTT\n\n${source.replace(/^\n+/, '')}`.trimEnd() + '\n';
  const lines = source.split('\n');
  const output = [];
  const timing = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{3})(.*)$/;
  for (const line of lines) {
    const match = timing.exec(line);
    if (!match) {
      output.push(line);
      continue;
    }
    // Drop the numeric cue identifier that SubRip puts above each timing line.
    if (output.length && /^\s*\d+\s*$/.test(output[output.length - 1]) &&
        (output.length === 1 || output[output.length - 2] === '')) {
      output.pop();
    }
    output.push(`${vttTimestamp(match[1], match[2], match[3], match[4])} --> ${vttTimestamp(match[5], match[6], match[7], match[8])}${match[9] || ''}`);
  }
  return `WEBVTT\n\n${output.join('\n').replace(/^\n+/, '').replace(/\n+$/, '')}\n`;
}

function sidecarLabel(name, base) {
  const ext = path.extname(name);
  const stem = name.slice(0, -ext.length);
  if (stem.toLowerCase() === base.toLowerCase()) return stem;
  const suffix = stem.slice(base.length).replace(/^[._\-\s]+/, '').trim();
  return suffix || stem;
}

function sidecarLanguage(label) {
  const value = String(label || '').trim();
  if (/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})?$/i.test(value)) return value.replace('_', '-');
  const tokens = value.split(/[._\s]+/).filter(Boolean);
  const candidate = tokens[tokens.length - 1] || '';
  return /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})?$/i.test(candidate) ? candidate.replace('_', '-') : '';
}

function matchesSidecar(fileName, base) {
  const ext = path.extname(fileName).toLowerCase();
  if (!SUBTITLE_EXTS.has(ext)) return false;
  const stem = fileName.slice(0, -ext.length).toLowerCase();
  const baseLower = base.toLowerCase();
  if (stem === baseLower) return true;
  if (!stem.startsWith(baseLower)) return false;
  return /[._\-\s]/.test(stem[baseLower.length] || '');
}

function resolveFfmpegBinary(options = {}) {
  return (options.binary || require('ffmpeg-static')).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

function runFfmpeg(binary, args, { timeoutMs, maxOutputBytes, spawnImpl = spawn }) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawnImpl(binary, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ code: null, stdout: Buffer.alloc(0), stderr: '', error, timedOut: false, truncated: false });
      return;
    }
    const chunks = [];
    let stdoutBytes = 0;
    let stderr = '';
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;
    let truncated = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch (_) { /* already gone */ }
    }, timeoutMs);
    child.once('spawn', () => {
      try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) { /* platform policy */ }
    });
    child.stdout?.on('data', chunk => {
      if (stdoutBytes + chunk.length > maxOutputBytes) {
        truncated = true;
        const allowed = Math.max(0, maxOutputBytes - stdoutBytes);
        if (allowed) chunks.push(chunk.subarray(0, allowed));
        stdoutBytes = maxOutputBytes;
        try { child.kill(); } catch (_) { /* already gone */ }
        return;
      }
      chunks.push(chunk);
      stdoutBytes += chunk.length;
    });
    child.stderr?.on('data', chunk => {
      if (stderrBytes >= maxOutputBytes) return;
      const allowed = maxOutputBytes - stderrBytes;
      const slice = chunk.length > allowed ? chunk.subarray(0, allowed) : chunk;
      stderrBytes += slice.length;
      stderr += slice.toString('utf8');
    });
    const fail = error => finish({
      code: null, stdout: Buffer.concat(chunks), stderr, error, timedOut, truncated
    });
    child.once('error', fail);
    child.once('close', code => finish({
      code, stdout: Buffer.concat(chunks), stderr, error: null, timedOut, truncated
    }));
  });
}

function normalizeEmbeddedLanguage(value) {
  const raw = String(value || '').trim().replace(/_/g, '-').toLowerCase();
  if (!raw || raw === 'und' || raw === 'unknown') return '';
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(raw)) return '';
  return LANGUAGE_ALIASES[raw] || raw;
}

/** Parse subtitle stream metadata and labels from ffmpeg's input listing. */
function parseFfmpegSubtitleStreams(stderr) {
  const streams = [];
  let current = null;
  for (const line of String(stderr || '').split(/\r?\n/)) {
    const stream = /^\s*Stream #0:\d+(?:\[[^\]]*\])?(?:\(([^)]*)\))?: Subtitle:\s*([^\s,]+)/.exec(line);
    if (stream) {
      current = {
        index: streams.length,
        language: normalizeEmbeddedLanguage(stream[1]),
        codec: stream[2].toLowerCase(),
        title: ''
      };
      streams.push(current);
      continue;
    }
    if (/^\s*Stream #0:/.test(line)) {
      current = null;
      continue;
    }
    if (!current) continue;
    const meta = /^\s+([A-Za-z0-9_ -]+?)\s*:\s*(.+?)\s*$/.exec(line);
    if (!meta) continue;
    const key = meta[1].trim().toLowerCase();
    if (key === 'title' && !current.title) {
      current.title = meta[2].replace(/\s+/g, ' ').trim().slice(0, 120);
    } else if ((key === 'language' || key === 'lang') && !current.language) {
      current.language = normalizeEmbeddedLanguage(meta[2]);
    }
  }
  return streams.slice(0, MAX_EMBEDDED_TRACKS);
}

async function extractEmbeddedTrack(videoPath, track, binary, options) {
  const result = await runFfmpeg(binary, [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1',
    '-protocol_whitelist', 'file,pipe', '-i', videoPath,
    '-map', `0:s:${track.index}`, '-vn', '-an', '-dn',
    '-f', 'webvtt', 'pipe:1'
  ], {
    timeoutMs: options.extractTimeoutMs ?? 10000,
    maxOutputBytes: MAX_SUBTITLE_BYTES + 1024,
    spawnImpl: options.spawn
  });
  if (result.error || result.timedOut || result.truncated || result.code !== 0) return null;
  const raw = result.stdout.toString('utf8');
  if (!raw.trim() || Buffer.byteLength(raw) > MAX_SUBTITLE_BYTES) return null;
  const content = convertSubtitle(raw, '.vtt');
  if (!content.replace(/^WEBVTT\s*/, '').trim()) return null;
  return content;
}

function cloneSubtitleItems(items) {
  return items.map(item => ({ ...item }));
}

function embeddedCacheKey(abs, stat, binary) {
  return `${binary}\0${abs}\0${stat.size}\0${stat.mtimeMs}`;
}

function readEmbeddedCache(key) {
  const entry = embeddedSubtitleCache.get(key);
  if (!entry) return null;
  embeddedSubtitleCache.delete(key);
  embeddedSubtitleCache.set(key, entry);
  return cloneSubtitleItems(entry.items);
}

function writeEmbeddedCache(key, items) {
  const bytes = items.reduce((total, item) => total + Buffer.byteLength(item.content || ''), 0);
  if (bytes > MAX_EMBEDDED_CACHE_BYTES) return;
  const existing = embeddedSubtitleCache.get(key);
  if (existing) {
    embeddedSubtitleCache.delete(key);
    embeddedSubtitleCacheBytes -= existing.bytes;
  }
  embeddedSubtitleCache.set(key, { items: cloneSubtitleItems(items), bytes });
  embeddedSubtitleCacheBytes += bytes;
  while (embeddedSubtitleCache.size > MAX_EMBEDDED_CACHE_ENTRIES ||
         embeddedSubtitleCacheBytes > MAX_EMBEDDED_CACHE_BYTES) {
    const oldestKey = embeddedSubtitleCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = embeddedSubtitleCache.get(oldestKey);
    embeddedSubtitleCache.delete(oldestKey);
    embeddedSubtitleCacheBytes -= oldest.bytes;
  }
}

async function loadEmbeddedSubtitles(abs, binary, options) {
  const probe = await runFfmpeg(binary, [
    '-nostdin', '-hide_banner', '-protocol_whitelist', 'file,pipe', '-i', abs
  ], {
    timeoutMs: options.probeTimeoutMs ?? 5000,
    maxOutputBytes: PROBE_MAX_BYTES,
    spawnImpl: options.spawn
  });
  if (probe.error || probe.timedOut) return null;
  const streams = parseFfmpegSubtitleStreams(probe.stderr);
  const subtitles = [];
  for (const track of streams) {
    if (BITMAP_SUBTITLE_CODECS.has(track.codec)) continue;
    const content = await extractEmbeddedTrack(abs, track, binary, options);
    if (!content) continue;
    subtitles.push({
      key: `embedded:${track.index}`,
      name: track.title || track.language || `embedded:${track.index}`,
      label: track.title || track.language || '',
      language: track.language || '',
      content
    });
  }
  return subtitles;
}

async function discoverEmbeddedSubtitles(videoPath, options = {}) {
  const abs = path.resolve(videoPath);
  const binary = resolveFfmpegBinary(options);
  let stat = null;
  try {
    stat = await fs.promises.stat(abs);
  } catch (_) { /* A missing path falls back to ffmpeg without caching. */ }
  if (!stat || !stat.isFile()) {
    return await loadEmbeddedSubtitles(abs, binary, options) || [];
  }
  const key = embeddedCacheKey(abs, stat, binary);
  const cached = readEmbeddedCache(key);
  if (cached) return cached;
  const pending = embeddedSubtitleRequests.get(key);
  if (pending) return cloneSubtitleItems(await pending);
  const request = loadEmbeddedSubtitles(abs, binary, options);
  embeddedSubtitleRequests.set(key, request);
  try {
    const items = await request;
    if (items === null) return [];
    writeEmbeddedCache(key, items);
    return cloneSubtitleItems(items);
  } finally {
    if (embeddedSubtitleRequests.get(key) === request) embeddedSubtitleRequests.delete(key);
  }
}

async function discoverSubtitles(videoPath, options = {}) {
  const abs = path.resolve(videoPath);
  const dir = path.dirname(abs);
  const base = path.basename(abs, path.extname(abs));
  let entries = [];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (_) { /* no readable sidecar directory */ }
  const candidates = entries
    .filter(entry => entry.isFile() && matchesSidecar(entry.name, base))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .slice(0, MAX_SUBTITLES);
  const subtitles = [];
  for (const name of candidates) {
    const file = path.join(dir, name);
    try {
      const stat = await fs.promises.stat(file);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_SUBTITLE_BYTES) continue;
      const raw = await fs.promises.readFile(file, 'utf8');
      if (!raw.trim()) continue;
      const ext = path.extname(name).toLowerCase();
      const label = sidecarLabel(name, base);
      subtitles.push({
        key: `sidecar:${name}`,
        name,
        label,
        language: sidecarLanguage(label),
        content: convertSubtitle(raw, ext)
      });
    } catch (_) { /* A disappearing or unreadable sidecar is simply skipped. */ }
  }
  if (options.includeEmbedded) {
    try {
      subtitles.push(...await discoverEmbeddedSubtitles(abs, options));
    } catch (_) { /* embedding extraction is best-effort */ }
  }
  return subtitles.slice(0, MAX_SUBTITLES);
}

module.exports = {
  SUBTITLE_EXTS,
  MAX_SUBTITLE_BYTES,
  MAX_SUBTITLES,
  MAX_EMBEDDED_TRACKS,
  convertSubtitle,
  sidecarLabel,
  sidecarLanguage,
  matchesSidecar,
  normalizeEmbeddedLanguage,
  parseFfmpegSubtitleStreams,
  discoverEmbeddedSubtitles,
  discoverSubtitles
};
