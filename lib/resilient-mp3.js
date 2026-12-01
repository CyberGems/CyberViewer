'use strict';

const { Readable } = require('node:stream');

// Preserve byte offsets and HTTP range lengths. MPEG audio decoders resync at
// the next frame after a zero-filled gap. Never rewrite the source file.
function resilientMp3Stream(handle, start, end, report, options = {}) {
  const blockSize = options.blockSize ?? 32768;
  const deadline = options.deadline ?? 1500;
  const pending = new Set();
  const recoverTimeout = options.recoverTimeout ?? true;
  return Readable.from((async function* () {
    let skipped = 0;
    let totalSkipped = 0;
    try {
      for (let position = start; position <= end;) {
        const buffer = Buffer.alloc(Math.min(blockSize, end - position + 1));
        let timer;
        const waiting = setTimeout(() => report({ type: 'reading', deadline }), 100);
        const read = handle.read(buffer, 0, buffer.length, position);
        pending.add(read);
        read.then(() => pending.delete(read), () => pending.delete(read));
        try {
          const result = await Promise.race([read, new Promise((_, reject) => {
            timer = setTimeout(() => reject(Object.assign(new Error('Read stalled'), { code: 'ETIMEDOUT' })), deadline);
          })]);
          if (!result.bytesRead) throw Object.assign(new Error('Unexpected end of file'), { code: 'EIO' });
          skipped = 0;
          report({ type: 'progress' });
          yield buffer.subarray(0, result.bytesRead);
          position += result.bytesRead;
        } catch (error) {
          // Bound both lost audio and outstanding OS reads. A stuck disk call
          // cannot be cancelled by JavaScript; its buffer must never be reused.
          if (!(error.code === 'EIO' || (recoverTimeout && error.code === 'ETIMEDOUT')) || ++skipped > 8 || ++totalSkipped > 32 || pending.size > 8) throw error;
          report({ type: 'skipped', position, length: buffer.length });
          yield Buffer.alloc(buffer.length);
          position += buffer.length;
        } finally { clearTimeout(timer); clearTimeout(waiting); }
      }
    } catch (error) {
      if (error.code !== 'ABORT_ERR' && error.name !== 'AbortError') report({ type: 'read-error' });
      throw error;
    } finally {
      // FileHandle.close waits for in-flight reads without blocking the renderer.
      void Promise.allSettled([...pending]).then(() => handle.close()).catch(() => {});
    }
  })(), { objectMode: false, highWaterMark: blockSize });
}

module.exports = { resilientMp3Stream };
