// Verifies that the wiki illustration captures still regenerate unchanged.
// Runs the real Electron capture script (and optionally the Explorer preview
// script) into a temporary folder, then compares every PNG against the
// published image in CyberViewer.wiki/images (local checkout when present, raw
// GitHub otherwise).
//
// Usage:
//   node scripts/check-wiki-captures.mjs [--with-explorer] [--wiki <dir>]
//     [--out <dir>] [--online]
//
// Differences inside the rasterization tolerance (a few pixels per channel on
// a 1280x710 frame) are reported but accepted; any pixel beyond the hard cap
// or a broad soft drift fails, so a real theme or UI regression cannot slip
// through.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { SCENES } from './capture-wiki-shots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WIKI_DIR = path.resolve(ROOT, '..', 'CyberViewer.wiki', 'images');
const RAW_BASE = 'https://raw.githubusercontent.com/CyberGems/CyberViewer.wiki/master/images/';
const HARD_CHANNEL_DELTA = 16;
const SOFT_CHANNEL_DELTA = 4;
const MAX_SOFT_PIXELS = 5000;
const EXPLORER_SAMPLES = {
  en: 'CyberGems-Horizon.png',
  es: 'CyberGems-Horizonte.png',
};

function parseArgs(argv) {
  const opts = {
    wikiDir: DEFAULT_WIKI_DIR,
    out: null,
    withExplorer: false,
    online: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--with-explorer') opts.withExplorer = true;
    else if (arg === '--online') opts.online = true;
    else if (arg === '--wiki' && argv[i + 1]) opts.wikiDir = path.resolve(argv[++i]);
    else if (arg === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
  }
  return opts;
}

async function loadReference(name, wikiDir, online) {
  const local = path.join(wikiDir, name);
  if (fs.existsSync(local)) {
    return { buffer: fs.readFileSync(local), source: local };
  }
  if (!online && fs.existsSync(wikiDir)) {
    // The checkout exists but the file is missing: do not silently fetch a
    // different revision; report the missing published image.
    throw new Error(`Published image is missing from ${wikiDir}: ${name}`);
  }
  const response = await fetch(RAW_BASE + encodeURIComponent(name));
  if (!response.ok) {
    throw new Error(`Could not fetch published image ${name}: HTTP ${response.status}`);
  }
  return { buffer: Buffer.from(await response.arrayBuffer()), source: RAW_BASE + name };
}

async function toRgb(buffer) {
  const { data, info } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function comparePngs(generatedBuffer, referenceBuffer) {
  const generated = await toRgb(generatedBuffer);
  const reference = await toRgb(referenceBuffer);
  if (generated.width !== reference.width || generated.height !== reference.height) {
    return {
      ok: false,
      size: { generated: `${generated.width}x${generated.height}`, reference: `${reference.width}x${reference.height}` },
      reason: `size ${generated.width}x${generated.height} != published ${reference.width}x${reference.height}`,
    };
  }
  const { width, height, data: a } = generated;
  const b = reference.data;
  let changed = 0;
  let soft = 0;
  let hard = 0;
  let maxDelta = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      let delta = 0;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(a[i + c] - b[i + c]);
        if (d > delta) delta = d;
      }
      if (delta > 0) {
        changed += 1;
        if (delta > maxDelta) maxDelta = delta;
        if (delta > SOFT_CHANNEL_DELTA) soft += 1;
        if (delta > HARD_CHANNEL_DELTA) hard += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const ok = hard === 0 && soft <= MAX_SOFT_PIXELS;
  return {
    ok,
    changed,
    soft,
    hard,
    maxDelta,
    bbox: changed ? [minX, minY, maxX, maxY] : null,
    size: `${width}x${height}`,
    reason: ok
      ? (changed === 0 ? 'identical' : `${changed} pixel(s) differ by <= ${HARD_CHANNEL_DELTA} levels (max delta ${maxDelta})`)
      : `${hard} pixel(s) exceed delta ${HARD_CHANNEL_DELTA} and ${soft} exceed delta ${SOFT_CHANNEL_DELTA} (max delta ${maxDelta}, bbox ${minX},${minY}-${maxX},${maxY})`,
  };
}

function run(command, args) {
  console.log(`> ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with code ${result.status}`);
  }
}

function explorerCapture(lang, imagePath, outFile) {
  const script = path.join(ROOT, 'scripts', 'capture-explorer-preview.ps1');
  run('powershell', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-Lang', lang, '-ImagePath', imagePath, '-Out', outFile,
  ]);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-wiki-check-'));
  const keepOut = opts.out;
  const shotsDir = keepOut || path.join(tempRoot, 'shots');
  const referenceDir = fs.existsSync(opts.wikiDir) ? opts.wikiDir : null;
  console.log(`Wiki images: ${referenceDir || RAW_BASE}`);
  let failures = 0;
  try {
    run(process.execPath, [
      path.join(ROOT, 'scripts', 'capture-wiki-shots.mjs'),
      '--out', shotsDir,
      '--langs', 'en,es',
    ]);

    for (const scene of SCENES) {
      for (const lang of ['en', 'es']) {
        const name = scene.file(lang);
        const generatedPath = path.join(shotsDir, name);
        if (!fs.existsSync(generatedPath)) {
          console.error(`FAIL ${name}: the capture script did not produce it`);
          failures += 1;
          continue;
        }
        const reference = await loadReference(name, opts.wikiDir, opts.online);
        const result = await comparePngs(fs.readFileSync(generatedPath), reference.buffer);
        if (result.ok) {
          console.log(`OK   ${name} (${result.size}, ${result.reason})`);
        } else {
          console.error(`FAIL ${name}: ${result.reason}`);
          failures += 1;
        }
      }
    }

    if (opts.withExplorer) {
      if (process.platform !== 'win32') {
        console.error('FAIL Explorer captures need Windows (capture-explorer-preview.ps1).');
        failures += 1;
      } else {
        // The published Explorer captures use the app's CyberGems logo asset
        // as the previewed image, so seed a localized file name from it.
        const explorerDir = path.join(tempRoot, 'explorer', 'CyberGems');
        fs.mkdirSync(explorerDir, { recursive: true });
        const logo = path.join(ROOT, 'assets', 'cybergems-logo.png');
        if (!fs.existsSync(logo)) throw new Error(`CyberGems logo asset is missing: ${logo}`);
        const samples = {};
        for (const lang of ['en', 'es']) {
          const sample = path.join(explorerDir, EXPLORER_SAMPLES[lang]);
          fs.copyFileSync(logo, sample);
          samples[lang] = sample;
        }
        for (const lang of ['en', 'es']) {
          const name = `wiki-explorer-preview-${lang}.png`;
          const generatedPath = path.join(tempRoot, name);
          try {
            explorerCapture(lang, samples[lang], generatedPath);
          } catch (error) {
            console.error(`FAIL ${name}: Explorer capture failed: ${error.message}`);
            failures += 1;
            continue;
          }
          const reference = await loadReference(name, opts.wikiDir, opts.online);
          const referenceMeta = await sharp(reference.buffer).metadata();
          let generatedBuffer = fs.readFileSync(generatedPath);
          let cropped = '';
          const generatedMeta = await sharp(generatedBuffer).metadata();
          // The Spanish label makes the item a little wider; the published
          // image keeps the common 398px width with the extra right margin cut.
          if (generatedMeta.width > referenceMeta.width && generatedMeta.height === referenceMeta.height) {
            generatedBuffer = await sharp(generatedBuffer)
              .extract({ left: 0, top: 0, width: referenceMeta.width, height: referenceMeta.height })
              .png()
              .toBuffer();
            cropped = ' (cropped to published width)';
          }
          const result = await comparePngs(generatedBuffer, reference.buffer);
          if (result.ok) {
            console.log(`OK   ${name} (${result.size}, ${result.reason})${cropped}`);
          } else {
            console.error(`FAIL ${name}: ${result.reason}`);
            failures += 1;
          }
        }
      }
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  if (failures) {
    console.error(`Wiki captures check failed: ${failures} problem(s).`);
    process.exitCode = 1;
    return;
  }
  console.log('Wiki captures unchanged.');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
