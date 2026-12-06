'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/mp3-stream.js'), 'utf8'), context);
const { estimateDuration } = context.window.CVMp3Stream;
const { appendRecovered } = context.window.CVMp3Stream;

test('damage boundaries follow decoded audio before the gap instead of interpolated bytes', async () => {
  let clock = 42;
  const bytes = Buffer.from([1, 1, 1, 0, 0, 1, 1, 1]);
  const parts = [];
  const boundaries = await appendRecovered(bytes, 100, [{ position: 103, length: 2 }], async part => {
    parts.push(Array.from(part));
    // Compressed zeros have no decoded duration; readable bytes are VBR here.
    for (const value of part) clock += value * .25;
  }, () => clock);
  assert.deepEqual(Array.from(boundaries), [42.75]);
  assert.deepEqual(parts, [[1, 1, 1], [0, 0], [1, 1, 1]]);
  assert.equal(clock, 43.5);
});

test('estimates a CBR duration using the audio size after ID3, without scanning the track', () => {
  const prefix = Buffer.alloc(100);
  prefix.write('ID3'); prefix[3] = 4; prefix[9] = 20;
  prefix.set([0xff, 0xfb, 0x90, 0], 30);
  assert.equal(estimateDuration(prefix, 160030), 10);
});

test('uses Xing frame counts for VBR instead of the bitrate of its first frame', () => {
  const prefix = Buffer.alloc(100);
  prefix.set([0xff, 0xfb, 0x90, 0]);
  prefix.write('Xing', 36); prefix.writeUInt32BE(1, 40); prefix.writeUInt32BE(1000, 44);
  assert.equal(estimateDuration(prefix, 500000), 1000 * 1152 / 44100);
});

test('handles MPEG-2 mono Xing frame counts at the correct sample rate', () => {
  const prefix = Buffer.alloc(100);
  prefix.set([0xff, 0xf3, 0x80, 0xc0]);
  prefix.write('Info', 13); prefix.writeUInt32BE(1, 17); prefix.writeUInt32BE(500, 21);
  assert.equal(estimateDuration(prefix, 500000), 500 * 576 / 22050);
});

test('does not infer audio from an incomplete tag or reserved MPEG header', () => {
  const prefix = Buffer.alloc(100);
  prefix.write('ID3'); prefix[8] = 1;
  assert.equal(estimateDuration(prefix, 1000), 0);
  prefix.fill(0); prefix.set([0xff, 0xeb, 0xfc, 0]);
  assert.equal(estimateDuration(prefix, 1000), 0);
});
