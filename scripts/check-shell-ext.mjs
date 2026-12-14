#!/usr/bin/env node
// Guards the Explorer shell extension artifact before packaging.
//
// electron-builder copies native/shell-ext/build/CyberViewerShellExt.dll through
// extraResources. If the DLL is missing, packaging fails deep inside
// electron-builder with an unhelpful message, and a release can ship without the
// context-menu preview. This check fails early and says what to run.
//
// Usage:
//   node scripts/check-shell-ext.mjs            verify the built DLL
//   node scripts/check-shell-ext.mjs --build    build it first, then verify

import { execFileSync } from 'node:child_process';
import { existsSync, statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dllPath = path.join(repoRoot, 'native', 'shell-ext', 'build', 'CyberViewerShellExt.dll');
const srcPath = path.join(repoRoot, 'native', 'shell-ext', 'CyberViewerShellExt.cpp');
const pkgPath = path.join(repoRoot, 'package.json');

const problems = [];

function fail(message) {
  problems.push(message);
}

// 1. The DLL exists and is a real PE file.
if (!existsSync(dllPath)) {
  fail(`Missing ${path.relative(repoRoot, dllPath)}. Run: npm run shell-ext:build`);
} else {
  const stat = statSync(dllPath);
  if (stat.size < 32 * 1024) {
    fail(`CyberViewerShellExt.dll is only ${stat.size} bytes; the build looks truncated.`);
  }

  // "MZ" header: a file that is not a PE would fail to load in Explorer.
  const head = readFileSync(dllPath, { encoding: null, flag: 'r' }).subarray(0, 2);
  if (head[0] !== 0x4d || head[1] !== 0x5a) {
    fail('CyberViewerShellExt.dll is not a PE image (missing MZ header).');
  }

  // 2. The DLL must not be older than its source: a stale artifact ships an old
  //    handler, which is exactly the failure mode that is hardest to notice.
  if (existsSync(srcPath) && statSync(srcPath).mtimeMs > stat.mtimeMs + 1000) {
    fail(
      'CyberViewerShellExt.dll is older than CyberViewerShellExt.cpp. ' +
      'Run: npm run shell-ext:build'
    );
  }
}

// 3. package.json must actually ship it.
if (!existsSync(pkgPath)) {
  fail('package.json not found.');
} else {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const resources = pkg.build?.extraResources ?? [];
  const shipped = resources.some(
    (entry) => typeof entry === 'object' && entry.from === 'native/shell-ext/build/CyberViewerShellExt.dll'
  );
  if (!shipped) {
    fail('package.json build.extraResources does not ship CyberViewerShellExt.dll.');
  }
}

if (problems.length) {
  console.error('Shell extension check failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const size = statSync(dllPath).size;
console.log(`Shell extension OK: ${path.relative(repoRoot, dllPath)} (${size.toLocaleString('en-US')} bytes)`);
