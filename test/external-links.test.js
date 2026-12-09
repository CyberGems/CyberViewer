'use strict';

// The renderer can only open links through the open-external IPC, which accepts
// an allowlist of hosts. This guard keeps that allowlist in sync with the links
// the interface actually ships, so a new destination fails here instead of
// silently doing nothing at runtime.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const hostOf = url => new URL(url).hostname.toLowerCase();

function allowedHosts() {
  const source = read('lib/updater.js');
  const block = /EXTERNAL_URL_HOSTS = new Set\(\[([^\]]+)\]\)/.exec(source);
  assert.ok(block, 'EXTERNAL_URL_HOSTS must be declared in lib/updater.js');
  const hosts = new Set([...block[1].matchAll(/'([^']+)'/g)].map(match => match[1]));
  assert.ok(hosts.size > 0, 'EXTERNAL_URL_HOSTS must not be empty');
  return hosts;
}

function staticExternalUrls() {
  const urls = new Set();
  // Every source must yield at least one URL: a silently empty scan would let
  // a new host slip through unnoticed.
  const add = (matches, source) => {
    assert.ok(matches.length > 0, `${source} must yield at least one external URL`);
    for (const match of matches) urls.add(match[1]);
  };

  const app = read('js/app.js');
  const help = /TITLEBAR_HELP_URLS = Object\.freeze\(\{([\s\S]*?)\}\)/.exec(app);
  assert.ok(help, 'TITLEBAR_HELP_URLS must stay a literal object');
  add([...help[1].matchAll(/'(https?:\/\/[^']+)'/g)], 'TITLEBAR_HELP_URLS');

  for (const file of ['js/app.js', 'js/youtube-player.js']) {
    // Optional: today these pass a variable, but a literal destination must
    // still be checked when one appears.
    for (const match of read(file).matchAll(/openExternal\(\s*'([^']+)'/g)) urls.add(match[1]);
  }

  // External YouTube links are built from these literals.
  add([...read('js/youtube-source.js').matchAll(/'(https:\/\/www\.youtube\.com\/[^']*)'/g)], 'youtube-source.js');

  return urls;
}

describe('external links', () => {
  it('every statically opened URL targets an allowlisted host', () => {
    const allowed = allowedHosts();
    const urls = staticExternalUrls();
    assert.ok(urls.size >= 3, 'the scan must find the known external links');
    for (const url of urls) {
      assert.ok(allowed.has(hostOf(url)), `${url} targets ${hostOf(url)}, which is missing from EXTERNAL_URL_HOSTS`);
    }
  });
});
