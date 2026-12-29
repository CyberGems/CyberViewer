'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { TextDecoder } = require('util');

const SUBTITLE_EXTS = new Set(['.srt', '.vtt', '.ass', '.ssa']);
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
  return String(value ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n');
}

/**
 * Decode a subtitle file from disk. UTF-8 and UTF-16 honour their BOMs (or a
 * zero-byte pattern for BOM-less UTF-16), while legacy Windows-1252 files
 * common in Spanish, French and German releases fall back cleanly instead of
 * turning accented letters into replacement characters.
 */
function decodeSubtitleBuffer(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  if (!buffer.length) return '';
  if (buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
    return new TextDecoder('utf-8').decode(buffer.subarray(3));
  }
  if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
    return new TextDecoder('utf-16be').decode(buffer.subarray(2));
  }
  const sample = buffer.subarray(0, Math.min(buffer.length, 512));
  if (sample.length >= 4) {
    let evenZeros = 0;
    let oddZeros = 0;
    for (let index = 0; index < sample.length; index += 1) {
      if (sample[index] === 0) {
        if (index % 2 === 0) evenZeros += 1;
        else oddZeros += 1;
      }
    }
    if (oddZeros > sample.length * 0.2 && evenZeros === 0) {
      return new TextDecoder('utf-16le').decode(buffer);
    }
    if (evenZeros > sample.length * 0.2 && oddZeros === 0) {
      return new TextDecoder('utf-16be').decode(buffer);
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch (_) { /* legacy single-byte encoding */ }
  try {
    return new TextDecoder('windows-1252').decode(buffer);
  } catch (_) {
    return buffer.toString('latin1');
  }
}

function vttTimestamp(hours, minutes, seconds, millis) {
  const ms = String(millis ?? '0').padEnd(3, '0').slice(0, 3);
  return `${String(hours || 0).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${ms}`;
}

/**
 * Strip markup that WebVTT does not understand (ASS override blocks and
 * <font> tags) while keeping supported cue tags and escaping stray text.
 */
function cleanCueText(value) {
  let text = String(value ?? '')
    .replace(/\{[^}]*\\[^}]*\}/g, '')
    .replace(/\r\n?/g, '\n');
  text = text.replace(/<\/?font(?:\s+[^<>]*)?>/gi, '');
  text = text.replace(/<[^>]*>/g, tag => {
    if (/^<\/?(?:b|i|u|v|c|lang|ruby|rt)(?:\.[\w-]+|\s+[^<>]*)?>$/i.test(tag)) return tag;
    return tag.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  });
  text = text.replace(/<(?!\/?(?:b|i|u|v|c|lang|ruby|rt)(?:\.[\w-]+|\s+[^<>]*)?>)/gi, '&lt;');
  text = text.replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, '&amp;');
  return text;
}

const SRT_TIMING = /^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})(.*)$/;

function convertSrtToVtt(source) {
  const lines = source.split('\n');
  const cues = [];
  let index = 0;
  while (index < lines.length) {
    const timing = SRT_TIMING.exec(lines[index]);
    if (!timing) {
      index += 1;
      continue;
    }
    const start = vttTimestamp(timing[1], timing[2], timing[3], timing[4]);
    const end = vttTimestamp(timing[5], timing[6], timing[7], timing[8]);
    const settings = timing[9] ? timing[9].trim() : '';
    index += 1;
    const textLines = [];
    while (index < lines.length && !SRT_TIMING.test(lines[index])) {
      if (!lines[index].trim()) {
        index += 1;
        break;
      }
      // A missing blank line can leave the next cue's numeric id attached to
      // this cue's text; drop it when a timing line follows immediately.
      if (/^\s*\d+\s*$/.test(lines[index]) &&
          index + 1 < lines.length && SRT_TIMING.test(lines[index + 1])) {
        break;
      }
      textLines.push(cleanCueText(lines[index]));
      index += 1;
    }
    const text = textLines.join('\n').trim();
    if (text) cues.push(`${start} --> ${end}${settings ? ` ${settings}` : ''}\n${text}`);
    while (index < lines.length && !lines[index].trim()) index += 1;
  }
  return `WEBVTT\n\n${cues.join('\n\n')}${cues.length ? '\n' : ''}`;
}

function parseAssTime(value) {
  const match = /^\s*(\d{1,3}):(\d{2}):(\d{2})[.,](\d{1,3})\s*$/.exec(String(value || ''));
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4].padEnd(3, '0').slice(0, 3));
  if (![hours, minutes, seconds, millis].every(Number.isFinite)) return null;
  return {
    hours,
    minutes,
    seconds,
    millis,
    totalMs: ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis
  };
}

function convertAssToVtt(source) {
  const lines = source.split('\n');
  const cues = [];
  let inEvents = false;
  let format = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^\[.*\]$/.test(line)) {
      inEvents = /^\[events\]$/i.test(line);
      format = null;
      continue;
    }
    if (!inEvents) continue;
    const formatMatch = /^Format:\s*(.*)$/i.exec(line);
    if (formatMatch) {
      format = formatMatch[1].split(',').map(column => column.trim().toLowerCase());
      continue;
    }
    const dialogue = /^Dialogue:\s*(.*)$/i.exec(line);
    if (!dialogue || !format) continue;
    const startIndex = format.indexOf('start');
    const endIndex = format.indexOf('end');
    const textIndex = format.indexOf('text');
    if (startIndex < 0 || endIndex < 0 || textIndex < 0 || textIndex < format.length - 1) continue;
    const fields = [];
    let remaining = dialogue[1];
    for (let column = 0; column < format.length - 1; column += 1) {
      const comma = remaining.indexOf(',');
      if (comma < 0) break;
      fields.push(remaining.slice(0, comma));
      remaining = remaining.slice(comma + 1);
    }
    fields.push(remaining);
    if (fields.length !== format.length) continue;
    const start = parseAssTime(fields[startIndex]);
    const end = parseAssTime(fields[endIndex]);
    if (!start || !end || end.totalMs <= start.totalMs) continue;
    let text = fields[textIndex]
      .replace(/\\N/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\h/g, ' ');
    text = cleanCueText(text)
      .split('\n')
      .map(part => part.trim())
      .filter(Boolean)
      .join('\n');
    if (!text) continue;
    cues.push({ start, end, startMs: start.totalMs, text });
  }
  cues.sort((a, b) => a.startMs - b.startMs);
  const body = cues.map(cue => {
    const start = vttTimestamp(cue.start.hours, cue.start.minutes, cue.start.seconds, cue.start.millis);
    const end = vttTimestamp(cue.end.hours, cue.end.minutes, cue.end.seconds, cue.end.millis);
    return `${start} --> ${end}\n${cue.text}`;
  });
  return `WEBVTT\n\n${body.join('\n\n')}${body.length ? '\n' : ''}`;
}

/**
 * Convert SubRip, SubStation Alpha or WebVTT text into WebVTT. Browsers only
 * decode WebVTT in <track>, so sidecar files are converted before they reach
 * the renderer. Existing WebVTT is normalized without altering its cues.
 */
function convertSubtitle(value, ext = '.srt') {
  const source = normalizeText(value);
  const extension = String(ext).toLowerCase();
  if (extension === '.ass' || extension === '.ssa') return convertAssToVtt(source);
  if (/^WEBVTT(?:[ \t\n]|$)/.test(source)) return source;
  if (extension === '.vtt') return `WEBVTT\n\n${source.replace(/^\n+/, '')}`.trimEnd() + '\n';
  return convertSrtToVtt(source);
}

function hasSubtitleCues(value) {
  return /^\s*(?:\d{1,3}:)?\d{2}:\d{2}\.\d{3}\s+-->\s+(?:\d{1,3}:)?\d{2}:\d{2}\.\d{3}/m.test(String(value || ''));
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
  if (!hasSubtitleCues(content)) return null;
  return content;
}

function cloneSubtitleItems(items) {
  return items.map(item => ({ ...item }));
}

function cloneSubtitleInfo(info) {
  return {
    tracks: cloneSubtitleItems(info && Array.isArray(info.tracks) ? info.tracks : []),
    unsupported: (info && Array.isArray(info.unsupported) ? info.unsupported : []).map(item => ({ ...item }))
  };
}

function embeddedCacheKey(abs, stat, binary) {
  return `${binary}\0${abs}\0${stat.size}\0${stat.mtimeMs}`;
}

function readEmbeddedCache(key) {
  const entry = embeddedSubtitleCache.get(key);
  if (!entry) return null;
  embeddedSubtitleCache.delete(key);
  embeddedSubtitleCache.set(key, entry);
  return cloneSubtitleInfo(entry.info);
}

function writeEmbeddedCache(key, info) {
  const bytes = info.tracks.reduce((total, item) => total + Buffer.byteLength(item.content || ''), 0);
  if (bytes > MAX_EMBEDDED_CACHE_BYTES) return;
  const existing = embeddedSubtitleCache.get(key);
  if (existing) {
    embeddedSubtitleCache.delete(key);
    embeddedSubtitleCacheBytes -= existing.bytes;
  }
  embeddedSubtitleCache.set(key, { info: cloneSubtitleInfo(info), bytes });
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
  const tracks = [];
  const unsupported = [];
  for (const track of streams) {
    if (BITMAP_SUBTITLE_CODECS.has(track.codec)) {
      unsupported.push({ codec: track.codec, language: track.language, title: track.title });
      continue;
    }
    const content = await extractEmbeddedTrack(abs, track, binary, options);
    if (!content) continue;
    tracks.push({
      key: `embedded:${track.index}`,
      name: track.title || track.language || `embedded:${track.index}`,
      label: track.title || track.language || '',
      language: track.language || '',
      content
    });
  }
  return { tracks, unsupported };
}

async function discoverEmbeddedInfo(videoPath, options = {}) {
  const abs = path.resolve(videoPath);
  const binary = resolveFfmpegBinary(options);
  let stat = null;
  try {
    stat = await fs.promises.stat(abs);
  } catch (_) { /* A missing path falls back to ffmpeg without caching. */ }
  if (!stat || !stat.isFile()) {
    return (await loadEmbeddedSubtitles(abs, binary, options)) || { tracks: [], unsupported: [] };
  }
  const key = embeddedCacheKey(abs, stat, binary);
  const cached = readEmbeddedCache(key);
  if (cached) return cached;
  const pending = embeddedSubtitleRequests.get(key);
  if (pending) return cloneSubtitleInfo(await pending);
  const request = loadEmbeddedSubtitles(abs, binary, options);
  embeddedSubtitleRequests.set(key, request);
  try {
    const info = await request;
    if (info === null) return { tracks: [], unsupported: [] };
    writeEmbeddedCache(key, info);
    return cloneSubtitleInfo(info);
  } finally {
    if (embeddedSubtitleRequests.get(key) === request) embeddedSubtitleRequests.delete(key);
  }
}

async function discoverEmbeddedSubtitles(videoPath, options = {}) {
  return (await discoverEmbeddedInfo(videoPath, options)).tracks;
}

async function discoverSubtitleInfo(videoPath, options = {}) {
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
  const tracks = [];
  for (const name of candidates) {
    const file = path.join(dir, name);
    try {
      const stat = await fs.promises.stat(file);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_SUBTITLE_BYTES) continue;
      const raw = decodeSubtitleBuffer(await fs.promises.readFile(file));
      if (!raw.trim()) continue;
      const ext = path.extname(name).toLowerCase();
      const label = sidecarLabel(name, base);
      const content = convertSubtitle(raw, ext);
      if (!hasSubtitleCues(content)) continue;
      tracks.push({
        key: `sidecar:${name}`,
        name,
        label,
        language: sidecarLanguage(label),
        content
      });
    } catch (_) { /* A disappearing or unreadable sidecar is simply skipped. */ }
  }
  let unsupported = [];
  if (options.includeEmbedded) {
    try {
      const embedded = await discoverEmbeddedInfo(abs, options);
      tracks.push(...embedded.tracks);
      unsupported = embedded.unsupported;
    } catch (_) { /* embedding extraction is best-effort */ }
  }
  return {
    tracks: tracks.slice(0, MAX_SUBTITLES),
    unsupported: unsupported.slice(0, MAX_EMBEDDED_TRACKS)
  };
}

async function discoverSubtitles(videoPath, options = {}) {
  return (await discoverSubtitleInfo(videoPath, options)).tracks;
}

module.exports = {
  SUBTITLE_EXTS,
  MAX_SUBTITLE_BYTES,
  MAX_SUBTITLES,
  MAX_EMBEDDED_TRACKS,
  decodeSubtitleBuffer,
  convertSubtitle,
  hasSubtitleCues,
  cleanCueText,
  sidecarLabel,
  sidecarLanguage,
  matchesSidecar,
  normalizeEmbeddedLanguage,
  parseFfmpegSubtitleStreams,
  discoverEmbeddedSubtitles,
  discoverSubtitleInfo,
  discoverSubtitles
};
