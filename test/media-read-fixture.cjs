'use strict';

// Fault injection lives in the test worker only. The production reader never
// receives fault instructions from the renderer or environment.
const fs = require('node:fs');
const path = require('node:path');
const open = fs.openSync, read = fs.readSync, close = fs.closeSync;
const files = new Map();
fs.openSync = (...args) => { const fd = open(...args); files.set(fd, path.basename(String(args[0]))); return fd; };
fs.closeSync = fd => { files.delete(fd); return close(fd); };
fs.readSync = (fd, buffer, offset, length, position) => {
  const name = files.get(fd);
  const fault = (byte, delay, code) => {
    if (position <= byte && position + length > byte) {
      if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
      throw Object.assign(new Error('Injected storage failure'), { code });
    }
  };
  if (name === 'a-damaged.mp3' && position>=131072) throw Object.assign(new Error('Unreadable tail'),{code:'EACCES'});
  if (name === 'Recover.mp3') fault(32768, 8000, 'EIO');
  if (name === 'Large CBR.mp3') {
    fault(5297162, 1500, 'EACCES');
    fault(10101770, 0, 'EIO');
  }
  return read(fd, buffer, offset, length, position);
};
require('../lib/media-file-worker');
