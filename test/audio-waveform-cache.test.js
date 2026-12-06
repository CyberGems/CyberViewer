'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { AudioWaveformCache, mergeSnapshots, BUCKETS } = require('../lib/audio-waveform-cache');

async function fixture(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberviewer-waveform-cache-'));
  const root = path.join(dir, 'cache');
  const source = path.join(dir, 'track.mp3');
  await fs.writeFile(source, 'Original audio remains unchanged');
  const store = new AudioWaveformCache(root, { delay: 60000, ...options });
  t.after(async () => {
    await store.flush().catch(() => {});
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith('cyberviewer-waveform-cache-'));
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { dir, root, source, store };
}
function snapshot(bucket = 50) {
  const value = { kind: 'progressive', duration: 200,
    peaks: Array(BUCKETS).fill(0), known: Array(BUCKETS).fill(0), skipped: Array(BUCKETS).fill(0) };
  value.peaks[bucket] = 32768; value.known[bucket] = 1; value.skipped[bucket+1] = 1;
  return value;
}

test('full waveforms retain precise damage from later playback and cache hydration', () => {
  const full = { kind: 'full', duration: 3600, peaks: Array(BUCKETS).fill(32768) };
  const partial = { ...snapshot(), duration: 3600, damage: [42.123456, 60.75] };
  const merged = mergeSnapshots(full, partial);
  assert.equal(merged.kind, 'full');
  assert.equal(merged.peaks[1499], 32768);
  assert.deepEqual(merged.damage, [42.123456, 60.75]);
  assert.deepEqual(mergeSnapshots(merged, full).damage, merged.damage);
});

test('space limits prune oldest waveforms and apply reduced limits immediately', async t => {
  const {dir,root,store}=await fixture(t,{maxEntries:Infinity,maxBytes:Infinity});
  const ids=[];
  for(let i=0;i<3;i++) {
    const file=path.join(dir,i+'.mp3'); await fs.writeFile(file,'audio');
    const {id}=await store.open(file); ids.push(id); store.save(id,snapshot()); await store.flush();
    await fs.utimes(path.join(root,id+'.json'),new Date(1000*(i+1)),new Date(1000*(i+1)));
  }
  const size=(await fs.stat(path.join(root,ids[0]+'.json'))).size;
  store.maxBytes=size*2; await store.evict();
  assert.deepEqual((await fs.readdir(root)).sort(),ids.slice(1).map(id=>id+'.json').sort());
  store.maxBytes=size; await store.evict();
  assert.deepEqual(await fs.readdir(root),[ids[2]+'.json']);
});

test('restores partial waveforms and damage after restart using source metadata only', async t => {
  const { root, source, store } = await fixture(t);
  const opened = await store.open(source);
  assert.equal(opened.snapshot, null);
  assert.ok(store.save(opened.id, snapshot()));
  await store.flush();
  const restored = new AudioWaveformCache(root, { io: { ...fs, readFile: async (file, ...args) => {
    assert.equal(path.dirname(file), root, 'Only cache data may be read, never the source audio');
    return fs.readFile(file, ...args);
  } } });
  assert.deepEqual((await restored.open(source)).snapshot, snapshot());
  assert.equal(await fs.readFile(source, 'utf8'), 'Original audio remains unchanged');
});

test('invalidates a changed file even when its path and byte size stay the same', async t => {
  const { source, store } = await fixture(t);
  const first = await store.open(source);
  store.save(first.id, snapshot()); await store.flush();
  const info = await fs.stat(source);
  await fs.utimes(source, info.atime, new Date(info.mtimeMs+2000));
  const changed = await store.open(source);
  assert.notEqual(changed.id, first.id); assert.equal(changed.snapshot, null);
  await fs.appendFile(source, '!');
  assert.notEqual((await store.open(source)).id, changed.id);
});

test('merges new visits with cached regions instead of overwriting them during hydration', async t => {
  const { source, root, store } = await fixture(t);
  const first = await store.open(source);
  store.save(first.id, snapshot(100)); await store.flush();
  const second = new AudioWaveformCache(root, { delay: 60000 });
  const reopened = await second.open(source);
  second.save(reopened.id, snapshot(500)); await second.flush();
  const merged = (await new AudioWaveformCache(root).open(source)).snapshot;
  assert.equal(merged.known[100], 1); assert.equal(merged.known[500], 1);
  assert.equal(merged.skipped[101], 1); assert.equal(merged.skipped[501], 1);
  assert.equal(merged.known[300], 0);
});

test('preserves every visited bucket when merging a fractional MP3 duration', () => {
  const previous=snapshot(), next=snapshot();
  previous.duration=next.duration=171.04979591836735;
  previous.known.fill(0); previous.skipped.fill(0); previous.peaks.fill(0);
  next.known.fill(0); next.known.fill(1,0,218);
  const merged=mergeSnapshots(previous,next);
  assert.deepEqual(merged.known,next.known);
  assert.deepEqual(merged.skipped,next.skipped);
  assert.deepEqual(merged.peaks,next.peaks);
});

test('rejects invalid snapshots and recovers from corrupt or incompatible cache records', async t => {
  const { source, root, store } = await fixture(t);
  const { id } = await store.open(source);
  for (const invalid of [null, { ...snapshot(), duration: Infinity },
    { ...snapshot(), peaks: Array(BUCKETS).fill(NaN) }, { ...snapshot(), skipped: [] }]) {
    assert.equal(store.save(id, invalid), false);
  }
  assert.equal(store.save('../other-file', snapshot()), false);
  await fs.mkdir(root);
  const target = path.join(root, id+'.json');
  for (const text of ['{broken', JSON.stringify({ version: 999, id, snapshot: snapshot() }), ' '.repeat(65537)]) {
    await fs.writeFile(target, text);
    assert.equal((await new AudioWaveformCache(root).open(source)).snapshot, null);
  }
  store.save(id, snapshot()); await store.flush();
  assert.deepEqual((await new AudioWaveformCache(root).open(source)).snapshot, snapshot());
});

test('writes the latest pending changes before flush resolves, including concurrent flush calls', async t => {
  let release, started;
  const writing = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const { root, source, store } = await fixture(t, { io: { ...fs, writeFile: async (...args) => {
    started(); await blocked; return fs.writeFile(...args);
  } } });
  const { id } = await store.open(source);
  store.save(id, snapshot(100)); const first = store.flush();
  await writing;
  store.save(id, snapshot(700)); const second = store.flush();
  release(); await Promise.all([first, second]);
  assert.equal(store.pending, false);
  const saved = (await new AudioWaveformCache(root).open(source)).snapshot;
  assert.equal(saved.known[100], 1); assert.equal(saved.known[700], 1);
});

test('keeps the previous atomic record when a write fails and allows retry', async t => {
  let fail = false;
  const { root, source, store } = await fixture(t, { io: { ...fs, rename: async (...args) => {
    if (fail) throw new Error('Disk unavailable'); return fs.rename(...args);
  } } });
  const { id } = await store.open(source);
  store.save(id, snapshot(100)); await store.flush();
  fail = true; store.save(id, snapshot(700));
  await assert.rejects(store.flush(), /Disk unavailable/);
  assert.equal((await new AudioWaveformCache(root).open(source)).snapshot.known[700], 0);
  fail = false; await store.flush();
  assert.equal((await new AudioWaveformCache(root).open(source)).snapshot.known[700], 1);
});

test('shutdown flush also drains changes received during cache eviction', async t => {
  let release, started;
  const evicting=new Promise(resolve=>{started=resolve;});
  const blocked=new Promise(resolve=>{release=resolve;});
  const { root, source, store }=await fixture(t,{io:{...fs,readdir:async(...args)=>{
    started(); await blocked; return fs.readdir(...args);
  }}});
  const { id }=await store.open(source);
  store.save(id,snapshot(100)); const flushing=store.flush();
  await evicting;
  store.save(id,snapshot(800)); release(); await flushing;
  assert.equal(store.pending,false);
  assert.equal((await new AudioWaveformCache(root).open(source)).snapshot.known[800],1);
});

test('bounds the disk cache without deleting unrelated files', async t => {
  const { dir, root, store } = await fixture(t, { maxEntries: 2 });
  await fs.mkdir(root); await fs.writeFile(path.join(root, 'unrelated.json'), 'keep');
  for (let i = 0; i < 4; i++) {
    const source = path.join(dir, i+'.mp3'); await fs.writeFile(source, String(i));
    const { id } = await store.open(source); store.save(id, snapshot(i)); await store.flush();
  }
  assert.equal((await fs.readdir(root)).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).length, 2);
  assert.equal(await fs.readFile(path.join(root, 'unrelated.json'), 'utf8'), 'keep');
});

test('reports generated cache bytes and clears them without changing sources or session data', async t => {
  const { dir, root, source, store }=await fixture(t);
  assert.deepEqual(await store.stats(),{bytes:0});
  const session=path.join(dir,'session.json'); await fs.writeFile(session,'saved session');
  const { id }=await store.open(source); store.save(id,snapshot());
  const stats=await store.stats();
  assert.equal(stats.bytes,(await fs.stat(path.join(root,id+'.json'))).size);
  await fs.writeFile(path.join(root,id+'.json.tmp'),'unfinished');
  await fs.writeFile(path.join(root,'unrelated.json'),'keep');
  const result=await store.clear();
  assert.equal(result.removed,2); assert.equal(result.freedBytes,stats.bytes+10);
  assert.deepEqual(await store.stats(),{bytes:0});
  assert.equal(await fs.readFile(source,'utf8'),'Original audio remains unchanged');
  assert.equal(await fs.readFile(session,'utf8'),'saved session');
  assert.equal(await fs.readFile(path.join(root,'unrelated.json'),'utf8'),'keep');
});

test('clearing rejects old renderer snapshots even after the same file is reopened', async t => {
  const { source,store }=await fixture(t);
  const old=await store.open(source); store.save(old.id,snapshot(),old.generation);
  await store.clear();
  const fresh=await store.open(source);
  assert.equal(fresh.id,old.id); assert.notEqual(fresh.generation,old.generation);
  assert.equal(fresh.snapshot,null);
  assert.equal(store.save(old.id,snapshot(),old.generation),false);
  assert.deepEqual(await store.stats(),{bytes:0});
  assert.equal(store.save(fresh.id,snapshot(800),fresh.generation),true);
  await store.flush();
  const saved=(await store.open(source)).snapshot;
  assert.equal(saved.known[50],0); assert.equal(saved.known[800],1);
});

test('clear waits for an active atomic write and prevents its data from reappearing', async t => {
  let release,started;
  const writing=new Promise(resolve=>{started=resolve;});
  const blocked=new Promise(resolve=>{release=resolve;});
  const { root,source,store }=await fixture(t,{io:{...fs,writeFile:async(...args)=>{
    started(); await blocked; return fs.writeFile(...args);
  }}});
  const record=await store.open(source); store.save(record.id,snapshot());
  const flushing=store.flush(); await writing;
  const clearing=store.clear();
  assert.equal(store.save(record.id,snapshot(600),record.generation),false);
  release(); await Promise.all([flushing,clearing]);
  assert.deepEqual(await store.stats(),{bytes:0});
  assert.equal((await new AudioWaveformCache(root).open(source)).snapshot,null);
});

test('an in-flight cache load cannot repopulate records after clear', async t => {
  const { root,source,store }=await fixture(t);
  const record=await store.open(source); store.save(record.id,snapshot()); await store.flush();
  let release,started;
  const reading=new Promise(resolve=>{started=resolve;});
  const blocked=new Promise(resolve=>{release=resolve;});
  const reader=new AudioWaveformCache(root,{io:{...fs,readFile:async(...args)=>{
    started(); await blocked; return fs.readFile(...args);
  }}});
  const opening=reader.open(source); await reading;
  const clearing=reader.clear(); release();
  assert.equal(await opening,null); await clearing;
  assert.equal((await reader.open(source)).snapshot,null);
});

test('reports a locked cache file as a failure and keeps its actual size visible', async t => {
  let locked=false;
  const { source,store }=await fixture(t,{io:{...fs,unlink:async(...args)=>{
    if(locked) throw new Error('Cache file locked'); return fs.unlink(...args);
  }}});
  const record=await store.open(source); store.save(record.id,snapshot());
  const before=await store.stats(); locked=true;
  await assert.rejects(store.clear(),/Cache file locked/);
  assert.deepEqual(await store.stats(),before);
  locked=false; await store.clear(); assert.deepEqual(await store.stats(),{bytes:0});
});
