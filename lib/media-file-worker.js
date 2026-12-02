'use strict';

const fs = require('node:fs');
const parentPort = process.parentPort || require('node:worker_threads').parentPort;
const send = message => parentPort.postMessage(message);
const { parseByteRange } = require('./media-protocol');

parentPort.on('message', event => {
  const job = process.parentPort ? event.data : event;
  let fd;
  try {
    fd = fs.openSync(job.path, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw Object.assign(new Error('Not a file'), { code: 'ENOENT' });
    const range = job.method === 'HEAD' ? null : parseByteRange(job.range, stat.size);
    if (range === false || (job.method !== 'HEAD' && (!range || range.end - range.start + 1 > 32768))) {
      send({ result: { size: stat.size, status: 416 } }); return;
    }
    if (job.method === 'HEAD') { send({ result: { size: stat.size, status: 200 } }); return; }
    const bytes = new Uint8Array(range.end - range.start + 1);
    send({ metadata: { size: stat.size, range } });
    let skipped = 0;
    for (let offset = 0; offset < bytes.length;) {
      const length = Math.min(4096, bytes.length - offset);
      send({ pending: { offset, length } });
      send({ event: { type: 'reading', deadline: job.budget || 1500 } });
      try {
        const count = fs.readSync(fd, bytes, offset, length, range.start + offset);
        if (!count) throw Object.assign(new Error('Unexpected end of file'), { code: 'EIO' });
        offset += count;
        send({ chunk: { offset: offset - count, bytes: bytes.slice(offset - count, offset) } });
        send({ event: { type: 'progress' } });
      } catch (error) {
          if (error.code !== 'EIO' || ++skipped > 8) throw error;
        bytes.fill(0, offset, offset + length);
        send({ event: { type: 'skipped', position: range.start + offset, length } });
        offset += length;
      }
    }
    send({ result: { size: stat.size, status: 206, range, bytes } });
  } catch (error) {
    send({ error: { code: error.code, message: error.message } });
  } finally { if (fd !== undefined) fs.closeSync(fd); }
});
