'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  createYouTubeMetadataService,
  cleanTitle,
  cleanThumbnailUrl
} = require('../lib/youtube-metadata');

describe('YouTube metadata', () => {
  it('cleans titles and only accepts HTTPS thumbnails from YouTube image hosts', () => {
    assert.equal(cleanTitle('  CyberGems\n  Playlist  2026  '), 'CyberGems Playlist 2026');
    assert.equal(cleanTitle('x'.repeat(300)).length, 200);
    assert.equal(cleanTitle(null), '');
    assert.equal(
      cleanThumbnailUrl('https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg'),
      'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg'
    );
    assert.equal(cleanThumbnailUrl('http://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg'), '');
    assert.equal(cleanThumbnailUrl('https://example.com/image.jpg'), '');
    assert.equal(cleanThumbnailUrl('https://i.ytimg.com:444/image.jpg'), '');
    assert.equal(cleanThumbnailUrl('not a url'), '');
  });

  it('requests oEmbed with the canonical URL and caches successful results', async () => {
    const calls = [];
    const service = createYouTubeMetadataService({
      fetchImpl: async (url) => {
        calls.push(url);
        return {
          ok: true,
          json: async () => ({
            title: '  Pop Music\nPlaylist  ',
            author_name: 'Redlist',
            thumbnail_url: 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg'
          })
        };
      }
    });
    const source = { url: 'https://www.youtube.com/playlist?list=PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj' };
    const first = await service.get(source);
    assert.deepEqual(first, {
      title: 'Pop Music Playlist',
      thumbnailUrl: 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg',
      author: 'Redlist'
    });
    assert.equal(calls.length, 1);
    const endpoint = new URL(calls[0]);
    assert.equal(endpoint.origin + endpoint.pathname, 'https://www.youtube.com/oembed');
    assert.equal(endpoint.searchParams.get('url'), source.url);
    assert.equal(endpoint.searchParams.get('format'), 'json');
    const second = await service.get(source);
    assert.equal(second, first);
    assert.equal(calls.length, 1, 'cached metadata does not hit the network again');
  });

  it('drops unsafe thumbnail URLs and does not cache failures', async () => {
    let calls = 0;
    const service = createYouTubeMetadataService({
      fetchImpl: async () => {
        calls++;
        if (calls === 1) return { ok: false };
        return {
          ok: true,
          json: async () => ({ title: 'Recovered', thumbnail_url: 'https://evil.example/thumb.jpg' })
        };
      }
    });
    const source = { url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE' };
    assert.equal(await service.get(source), null);
    const recovered = await service.get(source);
    assert.deepEqual(recovered, { title: 'Recovered', thumbnailUrl: '', author: '' });
    assert.equal(calls, 2, 'failure is retried on the next request');
    assert.equal(service.size, 1);
  });

  it('returns null on network errors or invalid payloads', async () => {
    const throwing = createYouTubeMetadataService({ fetchImpl: async () => { throw new Error('offline'); } });
    assert.equal(await throwing.get({ url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE' }), null);
    const empty = createYouTubeMetadataService({ fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
    assert.equal(await empty.get({ url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE' }), null);
    const noUrl = createYouTubeMetadataService({ fetchImpl: async () => ({ ok: true, json: async () => ({ title: 'x' }) }) });
    assert.equal(await noUrl.get({}), null);
  });
});
