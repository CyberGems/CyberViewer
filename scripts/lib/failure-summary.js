'use strict';

/**
 * The failure summary shared by this app's localization guards.
 *
 * `i18n:check` and `installer:check` both end a failed run with the same block,
 * which is also what the rest of the suite prints (CyberPaste's
 * `printFailureSummary`, CyberSnap's `Test-Localization.ps1`):
 *
 *     Localization: N problem(s) found:
 *       <category padded to 32>   <count>
 *
 * Categories are sorted most frequent first, so the first line of the block is
 * the one worth reading. The per-problem detail lines stay above it; this is a
 * digest, not a replacement.
 *
 * Keep the shape identical when editing this file. A reviewer switching between
 * repositories should read the same block in all of them.
 */

/**
 * Render the summary block as lines, without printing.
 *
 * The first line starts with a newline so the block is separated from the
 * detail lines above it. Exported separately so a test can pin the format
 * without capturing stderr.
 */
function formatSummary(entries) {
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  const lines = [`\nLocalization: ${total} problem(s) found:`];
  for (const [category, count] of [...entries].sort((a, b) => b[1] - a[1])) {
    lines.push(`  ${category.padEnd(32)} ${count}`);
  }
  return lines;
}

/**
 * A per-run failure counter. Each guard creates its own, so one script's
 * failures never leak into another's summary when both run in one process.
 */
function createFailureSummary() {
  const failures = new Map();
  return {
    record(category, count = 1) {
      if (count <= 0) return;
      failures.set(category, (failures.get(category) ?? 0) + count);
    },
    print() {
      if (failures.size === 0) return;
      for (const line of formatSummary([...failures.entries()])) console.error(line);
    },
    entries() {
      return [...failures.entries()];
    }
  };
}

module.exports = { createFailureSummary, formatSummary };
