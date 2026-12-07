'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeClippedTabScrollDelta } = require('../js/tab-model');

test('computeClippedTabScrollDelta returns 0 when the tab already fits within tolerance', () => {
  const strip = { left: 100, right: 600 };
  assert.equal(computeClippedTabScrollDelta({ left: 120, right: 280 }, strip), 0);
  assert.equal(computeClippedTabScrollDelta({ left: 99.5, right: 600.8 }, strip), 0);
});

test('computeClippedTabScrollDelta reveals a right-clipped tab with padding', () => {
  const strip = { left: 100, right: 600 };
  assert.equal(computeClippedTabScrollDelta({ left: 480, right: 635 }, strip), 39);
});

test('computeClippedTabScrollDelta reveals a left-clipped tab with padding', () => {
  const strip = { left: 100, right: 600 };
  assert.equal(computeClippedTabScrollDelta({ left: 62, right: 220 }, strip), -42);
});

test('computeClippedTabScrollDelta clamps padding in tight strips so opposite edge stays visible', () => {
  const strip = { left: 100, right: 262 };
  assert.equal(computeClippedTabScrollDelta({ left: 130, right: 290 }, strip), 29);
});

test('computeClippedTabScrollDelta returns 0 for invalid dimensions or tabs clipped on both sides', () => {
  const strip = { left: 100, right: 250 };
  assert.equal(computeClippedTabScrollDelta({ left: 90, right: 260 }, strip), 0);
  assert.equal(computeClippedTabScrollDelta({ left: 100, right: 100 }, strip), 0);
  assert.equal(computeClippedTabScrollDelta({ left: 100, right: 200 }, { left: 10, right: 10 }), 0);
});
