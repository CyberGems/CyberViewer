'use strict';

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { cleanFsPath, mimeForPath, MEDIA_EXTS } = require('./paths');

// A single byte range is sufficient for Chromium's media loader. Reject malformed
// or unsatisfiable ranges explicitly, without reading the whole file into memory.
function parseByteRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size === 0) return false;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) || (last !== null && !Number.isSafeInteger(last))) return false;
  if (first === null) return last > 0 ? { start: Math.max(0, size - last), end: size - 1 } : false;
  if (first >= size || (last !== null && last < first)) return false;
  return { start: first, end: Math.min(last ?? size - 1, size - 1) };
}

function mediaHeaders(request, abs) {
  const headers = {
    'Content-Type': mimeForPath(abs), 'Accept-Ranges': 'bytes',
    'Cache-Control': /[\\/](?:thumb_cache|recent_thumbs)[\\/]/i.test(abs) ? 'private, max-age=86400' : 'no-cache, must-revalidate'
  };
  // Canvas access is restricted to the local renderer, including byte windows.
  const origin = request.headers.get('origin');
  if (origin === 'file://' || origin === 'null') {
    headers['Access-Control-Allow-Origin'] = origin;
    headers.Vary = 'Origin';
  }
  return headers;
}

async function incrementalResponse(request, abs, report) {
  const { readMediaRange } = require('./media-read-pool');
  const playbackUrl = request.url.replace(/&incremental=1(?:&window=\d+)?(?:&budget=\d+)?/, '');
  const notify = event => report({ ...event, url: playbackUrl, requestUrl: request.url });
  try {
    const result = await readMediaRange({ path: abs, method: request.method, range: request.headers.get('range'), key: playbackUrl, budget: Math.max(1500, Math.min(10000, Number(new URL(request.url).searchParams.get('budget')) || 10000)) }, notify, request.signal);
    const headers = mediaHeaders(request, abs);
    if (result.status === 416) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${result.size}` } });
    headers['Content-Length'] = String(result.bytes?.length ?? result.size);
    if (result.range) headers['Content-Range'] = `bytes ${result.range.start}-${result.range.end}/${result.size}`;
    return new Response(result.bytes || null, { status: result.status, headers });
  } catch (error) {
    if (error.code === 'ABORT_ERR') return new Response(null, { status: 499 });
    notify({ type: 'read-error' });
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return new Response('Not Found', { status: 404 });
    throw error;
  }
}

async function createMediaResponse(request, allowlist, report = () => {}) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const abs = cleanFsPath(request.url);
  if (!allowlist.isAllowed(abs)) return new Response('Forbidden', { status: 403 });
  // The allowlist covers whole directories (app folder, Pictures, thumb cache),
  // so restrict the protocol to media files: a private file next to a photo
  // must not become readable just because its folder is allowed.
  if (!MEDIA_EXTS.has(path.extname(abs).toLowerCase())) return new Response('Forbidden', { status: 403 });
  if (/\.mp3$/i.test(abs) && new URL(request.url).searchParams.get('incremental') === '1') return incrementalResponse(request, abs, report);
  let handle;
  try {
    handle = await fs.promises.open(abs, 'r');
    const stat = await handle.stat();
    if (!stat.isFile()) { await handle.close(); return new Response('Not Found', { status: 404 }); }
    const headers = mediaHeaders(request, abs);
    const range = parseByteRange(request.method === 'GET' ? request.headers.get('range') : null, stat.size);
    if (range === false) {
      await handle.close();
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${stat.size}` } });
    }
    const length = range ? range.end - range.start + 1 : stat.size;
    headers['Content-Length'] = String(length);
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
    const status = range ? 206 : 200;
    if (request.method === 'HEAD' || length === 0) {
      await handle.close();
      return new Response(null, { status, headers });
    }
    if (/\.mp3$/i.test(abs)) {
      const { resilientMp3Stream } = require('./resilient-mp3');
      const stream = resilientMp3Stream(handle, range?.start ?? 0, range?.end ?? stat.size - 1,
        event => report({ ...event, url: request.url }));
      handle = null; // The recovery stream owns and closes this descriptor.
      return new Response(Readable.toWeb(stream, { strategy: { highWaterMark: 32768, size: chunk => chunk.length } }), { status, headers });
    }
    const stream = handle.createReadStream({ ...(range || {}), highWaterMark: 256 * 1024 });
    stream.on('data', () => report({ url: request.url, type: 'progress' }));
    stream.on('error', error => {
      if (error.code !== 'ABORT_ERR') report({ url: request.url, type: 'read-error' });
    });
    // Readable.toWeb propagates cancellation to the file stream, closing the
    // descriptor when a tab is switched or Chromium abandons a range request.
    return new Response(Readable.toWeb(stream), { status, headers });
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    report({ url: request.url, type: 'read-error' });
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) return new Response('Not Found', { status: 404 });
    throw error;
  }
}

module.exports = { parseByteRange, createMediaResponse };
