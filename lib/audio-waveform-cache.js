'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const BUCKETS = 1500;
// Old damage markers interpolated byte offsets and must not be restored.
const VERSION = 2;
const MAX_RECORD_BYTES = 128 * 1024;

function validSnapshot(value) {
  const vector = (items, max) => Array.isArray(items) && items.length === BUCKETS &&
    items.every(item => Number.isInteger(item) && item >= 0 && item <= max);
  return value && ['full', 'progressive'].includes(value.kind) &&
    Number.isFinite(value.duration) && value.duration > 0 &&
    (value.damage === undefined || (Array.isArray(value.damage) && value.damage.length <= 4096 &&
      value.damage.every(time => Number.isFinite(time) && time >= 0))) &&
    vector(value.peaks, 65535) && (value.kind === 'full' ||
      (vector(value.known, 1) && vector(value.skipped, 1)));
}

function copySnapshot(value) {
  return value ? { kind: value.kind, duration: value.duration, peaks: [...value.peaks],
    ...(value.damage ? { damage: [...value.damage] } : {}),
    ...(value.kind === 'progressive' ? { known: [...value.known], skipped: [...value.skipped] } : {}) } : null;
}

function mergeSnapshots(previous, next) {
  const damage = [...new Set([...(previous?.damage || []), ...(next.damage || [])])].sort((a, b) => a - b).slice(0, 4096);
  if (!previous || previous.kind !== next.kind || next.kind === 'full') {
    const result = copySnapshot(previous?.kind === 'full' && next.kind === 'progressive' ? previous : next);
    if (damage.length) result.damage = damage;
    return result;
  }
  const merged = copySnapshot(previous);
  if (damage.length) merged.damage = damage;
  const ratio = next.duration / previous.duration;
  for (let i = 0; i < BUCKETS; i++) {
    const first = Math.floor(i * ratio), end = Math.min(BUCKETS, Math.ceil((i+1) * ratio));
    if (first >= BUCKETS) break;
    for (let bucket = first; bucket < end; bucket++) {
      merged.peaks[bucket] = Math.max(merged.peaks[bucket], next.peaks[i]);
      merged.known[bucket] |= next.known[i];
      merged.skipped[bucket] |= next.skipped[i];
    }
  }
  return merged;
}

class AudioWaveformCache {
  constructor(directory, options = {}) {
    this.directory = directory;
    this.io = options.io || fs;
    this.maxEntries = options.maxEntries ?? 256;
    this.maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
    this.delay = options.delay ?? 500;
    this.records = new Map();
    this.loading = new Map();
    this.dirty = new Set();
    this.timer = null;
    this.writing = null;
    this.clearing = null;
    this.generation = 0;
  }

  async open(filePath) {
    const generation = this.generation;
    if (this.clearing) await this.clearing;
    // Only metadata is read from the source. Audio bytes never enter this store.
    const info = await this.io.stat(filePath);
    if (generation !== this.generation) return null;
    if (!info.isFile()) return null;
    const normalized = process.platform === 'win32' ? path.resolve(filePath).toLowerCase() : path.resolve(filePath);
    const id = crypto.createHash('sha256').update(`${VERSION}|${normalized}|${info.size}|${info.mtimeMs}`).digest('hex');
    if (!this.records.has(id)) {
      if (!this.loading.has(id)) {
        this.loading.set(id, this.read(id).then(snapshot => {
          if (generation !== this.generation) return;
          this.records.set(id, snapshot);
          // Bound resident records as well as files. Dirty records are retained
          // until the asynchronous writer has consumed their latest snapshot.
          for (const key of this.records.keys()) {
            if (this.records.size <= Math.min(this.maxEntries, 256)) break;
            if (key !== id && !this.dirty.has(key)) this.records.delete(key);
          }
        }).finally(() => this.loading.delete(id)));
      }
      await this.loading.get(id);
    }
    return generation === this.generation ? { id, generation, snapshot: copySnapshot(this.records.get(id)) } : null;
  }

  async read(id) {
    const target = path.join(this.directory, id + '.json');
    try {
      if ((await this.io.stat(target)).size > MAX_RECORD_BYTES) return null;
      const record = JSON.parse(await this.io.readFile(target, 'utf8'));
      return record.version === VERSION && record.id === id && validSnapshot(record.snapshot) ? copySnapshot(record.snapshot) : null;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) console.warn('Waveform cache read failed:', error.message);
      return null;
    }
  }

  save(id, snapshot, generation = this.generation) {
    if (this.clearing || generation !== this.generation || !this.records.has(id) || !validSnapshot(snapshot)) return false;
    this.records.set(id, mergeSnapshots(this.records.get(id), snapshot));
    this.dirty.add(id);
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush().catch(error => console.warn('Waveform cache write failed:', error.message));
      }, this.delay);
      this.timer.unref?.();
    }
    return true;
  }

  get pending() { return this.dirty.size > 0 || !!this.writing || !!this.clearing; }

  async flush() {
    if (this.clearing) { await this.clearing; return; }
    clearTimeout(this.timer); this.timer = null;
    if (this.writing) { await this.writing; return this.flush(); }
    if (!this.dirty.size) return;
    this.writing = (async () => {
      await this.io.mkdir(this.directory, { recursive: true });
      while (this.dirty.size) {
        const id = this.dirty.values().next().value;
        const text = JSON.stringify({ version: VERSION, id, snapshot: this.records.get(id) });
        this.dirty.delete(id);
        const target = path.join(this.directory, id + '.json');
        try {
          await this.io.writeFile(target + '.tmp', text, 'utf8');
          await this.io.rename(target + '.tmp', target);
        } catch (error) { this.dirty.add(id); throw error; }
      }
      await this.evict();
    })();
    try { await this.writing; } finally { this.writing = null; }
    if (this.dirty.size) await this.flush();
  }

  async evict() {
    const entries = [];
    for (const name of await this.io.readdir(this.directory)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const target = path.join(this.directory, name);
      try { const info = await this.io.stat(target); entries.push({ target, modified: info.mtimeMs, bytes: info.size }); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    entries.sort((a, b) => b.modified - a.modified);
    let bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
    while (entries.length > this.maxEntries || bytes > this.maxBytes) {
      const entry = entries.pop();
      await this.io.unlink(entry.target); bytes -= entry.bytes;
    }
  }

  async files() {
    let names;
    try { names = await this.io.readdir(this.directory); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const entries = [];
    for (const name of names) {
      if (!/^[a-f0-9]{64}\.json(?:\.tmp)?$/.test(name)) continue;
      const target = path.join(this.directory, name);
      try {
        const info = await this.io.lstat(target);
        if (info.isFile()) entries.push({ target, bytes: info.size });
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return entries;
  }

  async stats() {
    if (this.clearing) await this.clearing;
    await this.flush();
    const entries = await this.files();
    return { bytes: entries.reduce((sum, entry) => sum+entry.bytes, 0) };
  }

  clear() {
    if (this.clearing) return this.clearing;
    this.generation++;
    clearTimeout(this.timer); this.timer = null;
    this.dirty.clear(); this.records.clear();
    this.clearing = (async () => {
      // Finish an already-started atomic write, then delete only cache-owned
      // records. Old readers and renderer snapshots cannot restore this epoch.
      await Promise.allSettled([...this.loading.values(), this.writing].filter(Boolean));
      this.loading.clear(); this.dirty.clear(); this.records.clear();
      let removed = 0, freedBytes = 0;
      for (const entry of await this.files()) {
        try { await this.io.unlink(entry.target); removed++; freedBytes += entry.bytes; }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      return { removed, freedBytes };
    })().finally(() => { this.clearing = null; });
    return this.clearing;
  }
}

module.exports = { AudioWaveformCache, validSnapshot, mergeSnapshots, BUCKETS };
