#!/usr/bin/env node
/**
 * Guards the light theme accent.
 *
 * The light face is already cyan; what it lacked was contrast. Its two
 * accent tokens sit on pale cards and one of them also carries a white label,
 * so both directions are measured here. The values live in a single block of
 * css/app.css, and the smoke run calls this file.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.resolve('css/app.css'), 'utf8');

/** The `html[data-theme='light']` block, which closes at the first `}`. */
const start = css.indexOf("html[data-theme='light'] {");
assert.notEqual(start, -1, 'app.css has no light theme block');
const block = css.slice(start, css.indexOf('}', start));

const token = (name) => {
  const match = new RegExp(`--cyber-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
  assert.ok(match, `the light theme has no --cyber-${name}`);
  return match[1];
};

const rgb = (hex) => [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
const luminance = (color) => {
  const linear = color.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};
const contrast = (a, b) => {
  const [high, low] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

// The two surfaces the accent is painted on in this face.
const card = token('panel');
const background = token('black');
const accentBright = token('accent-bright');
const brandAccent = token('brand-accent');

// Cyan, not the blue it used to be: a hue in the cyan band keeps the face in
// the same family as the rest of the suite.
const hue = (hex) => {
  const [r, g, b] = rgb(hex).map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let degrees;
  if (max === r) degrees = 60 * (((g - b) / delta) % 6);
  else if (max === g) degrees = 60 * ((b - r) / delta + 2);
  else degrees = 60 * ((r - g) / delta + 4);
  if (degrees < 0) degrees += 360;
  return degrees;
};
for (const [name, hex] of [['accent-bright', accentBright], ['brand-accent', brandAccent]]) {
  assert.ok(hue(hex) > 180 && hue(hex) < 200, `--cyber-${name} (${hex}) is not a cyan tone`);
}

// accent-bright fills a button that carries white text, and brand-accent is
// set as the "Viewer" half of the logo on the pale surface.
for (const [name, hex] of [['accent-bright', accentBright], ['brand-accent', brandAccent]]) {
  for (const [surfaceName, surface] of [['card', card], ['background', background]]) {
    const ratio = contrast(hex, surface);
    assert.ok(ratio >= 4.5, `--cyber-${name} is ${ratio.toFixed(2)}:1 on the ${surfaceName}`);
  }
}
const onAccent = contrast('#ffffff', accentBright);
assert.ok(onAccent >= 4.5, `white text on --cyber-accent-bright is ${onAccent.toFixed(2)}:1`);

console.log(`Light theme accent checks passed (${accentBright}, ${brandAccent}: cyan and 4.5:1 on card and background)`);
