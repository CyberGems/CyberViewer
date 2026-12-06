'use strict';

const { Worker } = require('node:worker_threads');
const path = require('node:path');
const slots = [];
const queue = [];

function sameFsPath(a, b) {
  if (!a || !b) return false;
  const resolvedA = path.resolve(String(a));
  const resolvedB = path.resolve(String(b));
  return process.platform === 'win32'
    ? resolvedA.toLowerCase() === resolvedB.toLowerCase()
    : resolvedA === resolvedB;
}

// Utility processes isolate reads and can be killed even inside a blocked OS
// call. Two slots bound resource use; Node workers support standalone tests.
function dispatch() {
  while (queue.length) {
    let slot = slots.find(item => !item.job);
    if (!slot && slots.length < 2) {
      const utility = process.versions.electron ? require('electron').utilityProcess : null;
      const worker = utility ? utility.fork(path.join(__dirname, 'media-file-worker.js'), [], { serviceName: 'CyberViewer Media Reader' }) : new Worker(path.join(__dirname, 'media-file-worker.js'));
      const kill = () => {
        if (utility && worker.pid && process.platform === 'win32') {
          try { process.kill(worker.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
        } else if (utility) worker.kill(); else void worker.terminate();
      };
      slot = { worker, job: null, utility, kill };
      slots.push(slot);
      worker.on('message', message => {
        const job = slot.job;
        if (!job) return;
        if (message.metadata) { job.metadata = message.metadata; job.bytes = new Uint8Array(message.metadata.range.end-message.metadata.range.start+1); return; }
        if (message.pending) { job.pending = message.pending; job.arm(); return; }
        if (message.chunk) { job.bytes.set(message.chunk.bytes, message.chunk.offset); return; }
        if (message.event) { job.arm(); if (!job.settled) job.report(message.event); return; }
        slot.job = null;
        job.finish(message.error ? Object.assign(new Error(message.error.message), { code: message.error.code }) : null, message.result);
        dispatch();
      });
      worker.on('error', error => {
        const job = slot.job;
        slot.job = null;
        slots.splice(slots.indexOf(slot), 1);
        job?.finish(error);
        dispatch();
      });
      worker.on('exit', code => {
        const at = slots.indexOf(slot);
        if (at < 0) return;
        slots.splice(at, 1);
        slot.job?.finish(new Error('Media reader exited: ' + code));
        slot.job = null; dispatch();
      });
      worker.unref?.();
    }
    if (!slot) break;
    const job = queue.shift();
    if (job.settled) continue;
    slot.job = job;
    job.arm();
    job.report({ type: 'reading', deadline: 15000 });
    const post = () => { if (!job.settled) slot.worker.postMessage(job.input); else slot.kill(); };
    if (slot.utility && !slot.worker.pid) slot.worker.once('spawn', post); else post();
  }
}

function readMediaRange(input, report, signal) {
  // The viewer has one active incremental player. A newer range supersedes
  // its older work even if Chromium does not forward Request.signal aborts.
  if (input.key) {
    for (const old of [...queue, ...slots.map(slot => slot.job)].filter(Boolean)) {
      if (old.input.key && !old.settled) old.finish(Object.assign(new Error('Superseded media range'), { code: 'ABORT_ERR' }));
    }
  }
  return new Promise((resolve, reject) => {
    let timer;
    const job = {
      input: { ...input, budget: input.budget || 15000 }, report, settled: false,
      arm: () => {
        clearTimeout(timer);
        if (!job.settled) timer = setTimeout(() => {
          if (job.metadata && job.pending && job.input.method === 'GET') {
            const { offset, length } = job.pending;
            const range = { start: job.metadata.range.start, end: job.metadata.range.start + offset + length - 1 };
            job.report({ type: 'skipped', position: range.start + offset, length });
            const owner = slots.find(slot => slot.job === job);
            if (owner) { owner.job = null; slots.splice(slots.indexOf(owner), 1); owner.kill(); }
            job.finish(null, { size: job.metadata.size, status: 206, range, bytes: job.bytes.slice(0, offset + length) });
            dispatch();
          } else job.finish(Object.assign(new Error('Media read stalled'), { code: 'ETIMEDOUT' }));
        }, job.pending ? job.input.budget : 15000);
      },
      finish: (error, result) => {
        clearTimeout(timer);
        if (job.settled) return;
        job.settled = true;
        if (error) {
          const owner = slots.find(slot => slot.job === job);
          if (owner) {
            owner.job = null; slots.splice(slots.indexOf(owner), 1); owner.kill();
          }
        }
        signal?.removeEventListener('abort', abort);
        const queued = queue.indexOf(job);
        if (queued >= 0) queue.splice(queued, 1);
        if (error) reject(error); else resolve(result);
        dispatch();
      }
    };
    const abort = () => job.finish(Object.assign(new Error('Media request cancelled'), { code: 'ABORT_ERR' }));
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    queue.push(job); job.arm(); report({ type: 'reading', deadline: 15000 }); dispatch();
  });
}

async function cancelMediaReads(targetPath) {
  const queuedMatches = queue.filter(job => !job.settled && sameFsPath(job.input?.path, targetPath));
  const activeOwners = slots.filter(slot => slot.job && !slot.job.settled && sameFsPath(slot.job.input?.path, targetPath));
  const exitWaits = activeOwners.map(slot => new Promise(resolve => {
    let done = false;
    const finishWait = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const timer = setTimeout(finishWait, 150);
    slot.worker?.once?.('exit', () => {
      clearTimeout(timer);
      finishWait();
    });
  }));

  for (const job of queuedMatches) {
    job.finish(Object.assign(new Error('Cancelled for tag write'), { code: 'ABORT_ERR' }));
  }
  for (const slot of activeOwners) {
    slot.job?.finish(Object.assign(new Error('Cancelled for tag write'), { code: 'ABORT_ERR' }));
  }

  if (exitWaits.length) {
    await Promise.all(exitWaits);
  }
}

module.exports = { readMediaRange, cancelMediaReads };
