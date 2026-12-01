'use strict';

const { setImmediate } = require('node:timers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resilientMp3Stream } = require('../lib/resilient-mp3');

async function collect(read, options = {}, end = 15) {
  const events = [];
  let closed = false;
  const stream = resilientMp3Stream({ read, close: async () => { closed = true; } }, 0, end,
    event => events.push(event), { blockSize: 4, deadline: 10, ...options });
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  await new Promise(resolve => setImmediate(resolve));
  return { bytes: Buffer.concat(chunks), events, closed };
}

test('MP3 recovery preserves readable bytes and byte offsets across an I/O failure', async () => {
  const source = Buffer.from('abcdefghijklmnop');
  const result = await collect(async (buffer, offset, length, position) => {
    if (position === 4) throw Object.assign(new Error('CRC'), { code: 'EIO' });
    source.copy(buffer, offset, position, position + length);
    return { bytesRead: length };
  });
  assert.deepEqual(result.bytes, Buffer.concat([source.subarray(0, 4), Buffer.alloc(4), source.subarray(8)]));
  assert.deepEqual(result.events.filter(e => e.type === 'skipped'), [{ type: 'skipped', position: 4, length: 4 }]);
  assert.equal(result.closed, true);
});

test('MP3 recovery skips a stalled read without using its subsequently modified buffer', async () => {
  const result = await collect(async (buffer, _offset, length, position) => {
    if (position === 4) await new Promise(resolve => setTimeout(resolve, 30));
    buffer.fill(7);
    return { bytesRead: length };
  });
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(result.bytes.subarray(4, 8), Buffer.alloc(4));
  assert.equal(result.bytes[8], 7);
});

test('MP3 recovery stops after bounded damage and reports a storage failure', async () => {
  let closed = false;
  const events = [];
  const stream = resilientMp3Stream({
    read: async () => { throw Object.assign(new Error('CRC'), { code: 'EIO' }); },
    close: async () => { closed = true; }
  }, 0, 100, event => events.push(event), { blockSize: 4 });
  await assert.rejects(async () => { for await (const chunk of stream) assert.equal(chunk.length, 4); }, { code: 'EIO' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.filter(e => e.type === 'skipped').length, 8);
  assert.equal(events.at(-1).type, 'read-error');
  assert.equal(closed, true);
});

test('MP3 recovery never hides permission errors', async () => {
  await assert.rejects(() => collect(async () => { throw Object.assign(new Error('Denied'), { code: 'EACCES' }); }), { code: 'EACCES' });
});

test('incremental playback does not discard readable data just because storage is slow', async () => {
  const result = await collect(async (buffer, _offset, length) => {
    await new Promise(resolve => setTimeout(resolve, 15));
    buffer.fill(9);
    return { bytesRead: length };
  }, { deadline: 100, recoverTimeout: false });
  assert.deepEqual(result.bytes, Buffer.alloc(16, 9));
  assert.equal(result.events.some(e => e.type === 'skipped'), false);
  await assert.rejects(() => collect(() => new Promise(() => {}), { recoverTimeout: false }), { code: 'ETIMEDOUT' });
});

test('separate damaged areas do not share the consecutive-failure budget', async () => {
  const result = await collect(async (buffer, _offset, length, position) => {
    if ((position / 4) % 2 === 0) throw Object.assign(new Error('CRC'), { code: 'EIO' });
    buffer.fill(1);
    return { bytesRead: length };
  }, {}, 79);
  assert.equal(result.bytes.length, 80);
  assert.equal(result.events.filter(e => e.type === 'skipped').length, 10);
});

test('cancelling a media request closes its descriptor without a storage error', async () => {
  let closed = false;
  const events = [];
  const stream = resilientMp3Stream({
    read: async (buffer, _offset, length) => { buffer.fill(1); return { bytesRead: length }; },
    close: async () => { closed = true; }
  }, 0, 100000, event => events.push(event), { blockSize: 4 });
  for await (const chunk of stream) { assert.equal(chunk.length, 4); break; }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, true);
  assert.equal(events.some(e => e.type === 'read-error'), false);
});
