'use strict';

/**
 * Pin the shared failure-summary format.
 *
 * The block is duplicated by design across the suite (CyberPaste in Node,
 * CyberSnap in PowerShell), because there is no shared package between the
 * repositories and each one is cloned on its own in CI. Within this app it is
 * one module, and these assertions keep it byte-stable: an edit that reorders
 * the columns or drops the blank line fails here instead of surfacing as two
 * different-looking logs in different repositories.
 */
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { createFailureSummary, formatSummary } = require(
  path.join(__dirname, '..', 'scripts', 'lib', 'failure-summary')
);

describe('shared failure summary', () => {
  it('renders the total first, then categories sorted most frequent first', () => {
    assert.deepEqual(formatSummary([['Orphaned keys', 1], ['Missing keys', 7]]), [
      '\nLocalization: 8 problem(s) found:',
      '  Missing keys                     7',
      '  Orphaned keys                    1'
    ]);
  });

  it('pads every category to 32 columns and keeps the two-space indent', () => {
    // The heading carries the leading newline that separates the block from the
    // detail lines above it, so it is one line, not an empty line plus a title.
    const lines = formatSummary([['Missing keys', 3], ['Placeholder mismatches', 1]]);
    assert.equal(lines[0], '\nLocalization: 4 problem(s) found:');
    const rows = lines.slice(1);
    assert.equal(rows.length, 2);
    for (const [category, count] of [['Missing keys', 3], ['Placeholder mismatches', 1]]) {
      assert.ok(rows.includes(`  ${category.padEnd(32)} ${count}`));
    }
  });

  it('counts repeated records under one category', () => {
    const summary = createFailureSummary();
    summary.record('Missing keys');
    summary.record('Missing keys');
    summary.record('Empty values', 3);
    assert.deepEqual(summary.entries(), [['Missing keys', 2], ['Empty values', 3]]);
  });

  it('ignores a record with no problems', () => {
    const summary = createFailureSummary();
    summary.record('Missing keys', 0);
    assert.deepEqual(summary.entries(), []);
  });

  it('prints nothing when a run recorded no failures', () => {
    const original = console.error;
    const printed = [];
    console.error = line => printed.push(line);
    try {
      createFailureSummary().print();
    } finally {
      console.error = original;
    }
    assert.deepEqual(printed, []);
  });

  it('keeps separate counters per guard in one process', () => {
    const first = createFailureSummary();
    const second = createFailureSummary();
    first.record('Missing keys', 5);
    assert.deepEqual(second.entries(), []);
  });
});
