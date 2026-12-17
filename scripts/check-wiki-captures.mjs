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
// Differences inside the rasterization tolerance (a few antialias and subpixel
// edges on a 1280x710 frame, especially between the local 125% display and the
// CI runner) are reported but accepted. The comparison averages 8x8 blocks so
// font and edge antialiasing do not dominate, then fails on any strongly
// changed block, a broad cluster of changed blocks, or a shifted overall tone,
// so a real theme or UI regression cannot slip through.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { SCENES } from './capture-wiki-shots.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WIKI_DIR = path.resolve(ROOT, '..', 'CyberViewer.wiki', 'images');
const RAW_BASE = 'https://raw.githubusercontent.com/wiki/CyberGems/CyberViewer/images/';
const BLOCK_SIZE = 8;
const BLOCK_SOFT_DELTA = 16;
const BLOCK_HARD_DELTA = 40;
const MAX_SOFT_BLOCKS = 80;
const MAX_MEAN_DELTA = 1.5;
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
  const cols = Math.floor(width / BLOCK_SIZE);
  const rows = Math.floor(height / BLOCK_SIZE);
  let softBlocks = 0;
  let hardBlocks = 0;
  let changedBlocks = 0;
  let maxBlockDelta = 0;
  let sumBlockDelta = 0;
  let minX = cols;
  let maxX = -1;
  let minY = rows;
  let maxY = -1;
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      let ar = 0;
      let ag = 0;
      let ab = 0;
      let br = 0;
      let bg = 0;
      let bb = 0;
      for (let y = 0; y < BLOCK_SIZE; y++) {
        for (let x = 0; x < BLOCK_SIZE; x++) {
          const i = ((by * BLOCK_SIZE + y) * width + (bx * BLOCK_SIZE + x)) * 3;
          ar += a[i];
          ag += a[i + 1];
          ab += a[i + 2];
          br += b[i];
          bg += b[i + 1];
          bb += b[i + 2];
        }
      }
      const area = BLOCK_SIZE * BLOCK_SIZE;
      const delta = Math.max(
        Math.abs(ar - br) / area,
        Math.abs(ag - bg) / area,
        Math.abs(ab - bb) / area,
      );
      sumBlockDelta += delta;
      if (delta > maxBlockDelta) maxBlockDelta = delta;
      if (delta > 1) {
        changedBlocks += 1;
        if (bx < minX) minX = bx;
        if (bx > maxX) maxX = bx;
        if (by < minY) minY = by;
        if (by > maxY) maxY = by;
      }
      if (delta > BLOCK_SOFT_DELTA) softBlocks += 1;
      if (delta > BLOCK_HARD_DELTA) hardBlocks += 1;
    }
  }
  const totalBlocks = cols * rows;
  const meanBlockDelta = totalBlocks ? sumBlockDelta / totalBlocks : 0;
  const ok = hardBlocks === 0 && softBlocks <= MAX_SOFT_BLOCKS && meanBlockDelta <= MAX_MEAN_DELTA;
  const stats = `max block delta ${maxBlockDelta.toFixed(1)}, mean ${meanBlockDelta.toFixed(2)}, ${softBlocks} block(s) over ${BLOCK_SOFT_DELTA}`;
  const bbox = changedBlocks && maxX >= 0
    ? `bbox ${minX * BLOCK_SIZE},${minY * BLOCK_SIZE}-${(maxX + 1) * BLOCK_SIZE - 1},${(maxY + 1) * BLOCK_SIZE - 1}`
    : 'no changes';
  return {
    ok,
    changedBlocks,
    softBlocks,
    hardBlocks,
    maxBlockDelta,
    meanBlockDelta,
    bbox,
    size: `${width}x${height}`,
    reason: ok
      ? (changedBlocks === 0 ? 'identical' : stats)
      : `${hardBlocks} block(s) over ${BLOCK_HARD_DELTA} and ${stats} (${bbox})`,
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
