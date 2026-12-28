'use strict';

const fs = require('fs');
const path = require('path');

const SUBTITLE_EXTS = new Set(['.srt', '.vtt']);
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const MAX_SUBTITLES = 24;

function normalizeText(value) {
  return String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function vttTimestamp(hours, minutes, seconds, millis) {
  return `${String(hours || 0).padStart(2, '0')}:${minutes.padStart(2, '0')}:${seconds.padStart(2, '0')}.${millis}`;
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

async function discoverSubtitles(videoPath) {
  const abs = path.resolve(videoPath);
  const dir = path.dirname(abs);
  const base = path.basename(abs, path.extname(abs));
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (_) {
    return [];
  }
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
  return subtitles;
}

module.exports = {
  SUBTITLE_EXTS,
  MAX_SUBTITLE_BYTES,
  MAX_SUBTITLES,
  convertSubtitle,
  sidecarLabel,
  sidecarLanguage,
  matchesSidecar,
  discoverSubtitles
};
