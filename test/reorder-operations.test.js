'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { applyMove, keyboardTarget } = require('../dist/reorder-operations.js');

test('applyMove reorders within one list using placeholder indexes', () => {
  const items = ['a', 'b', 'c', 'd'];
  // Индекс считается среди остальных элементов (без перетаскиваемого):
  // 'a' после 'c' → позиция 2.
  assert.equal(applyMove(items, items, 'a', 2), true);
  assert.deepEqual(items, ['b', 'c', 'a', 'd']);
});

test('applyMove moves to both ends through multiple positions', () => {
  const items = ['a', 'b', 'c', 'd', 'e'];
  assert.equal(applyMove(items, items, 'a', 4), true);
  assert.deepEqual(items, ['b', 'c', 'd', 'e', 'a']);
  assert.equal(applyMove(items, items, 'a', 0), true);
  assert.deepEqual(items, ['a', 'b', 'c', 'd', 'e']);
});

test('applyMove same position is a no-op and reports no change', () => {
  const items = ['a', 'b', 'c'];
  assert.equal(applyMove(items, items, 'b', 1), false);
  assert.deepEqual(items, ['a', 'b', 'c']);
});

test('applyMove clamps out-of-range indexes instead of corrupting data', () => {
  const items = ['a', 'b', 'c'];
  assert.equal(applyMove(items, items, 'a', 99), true);
  assert.deepEqual(items, ['b', 'c', 'a']);
  assert.equal(applyMove(items, items, 'a', -5), true);
  assert.deepEqual(items, ['a', 'b', 'c']);
});

test('applyMove transfers the exact item between lists, including empty target', () => {
  const item = ['💬', 'Чат', '', 'https://chatgpt.com/c/1'];
  const source = [item];
  const target = [];
  assert.equal(applyMove(source, target, item, 0), true);
  assert.deepEqual(source, []);
  assert.equal(target[0], item); // тот же объект, не копия
});

test('applyMove inserts at start, middle and end of another list', () => {
  const a = ['x'];
  const b = ['1', '2', '3'];
  assert.equal(applyMove(a, b, 'x', 1), true);
  assert.deepEqual(b, ['1', 'x', '2', '3']);
  assert.equal(applyMove(b, a, 'x', 0), true);
  assert.deepEqual(a, ['x']);
  assert.equal(applyMove(a, b, 'x', 3), true);
  assert.deepEqual(b, ['1', '2', '3', 'x']);
});

test('applyMove rejects unknown models and invalid indexes', () => {
  const items = ['a', 'b'];
  assert.equal(applyMove(items, items, 'zzz', 0), false);
  assert.equal(applyMove(items, items, 'a', 1.5), false);
  assert.equal(applyMove(items, items, 'a', NaN), false);
  assert.deepEqual(items, ['a', 'b']);
});

test('keyboardTarget maps arrows and Home/End within bounds', () => {
  assert.equal(keyboardTarget('ArrowUp', 2, 4), 1);
  assert.equal(keyboardTarget('ArrowDown', 2, 4), 3);
  assert.equal(keyboardTarget('Home', 2, 4), 0);
  assert.equal(keyboardTarget('End', 2, 4), 3);
});

test('keyboardTarget refuses moves outside the list or without effect', () => {
  assert.equal(keyboardTarget('ArrowUp', 0, 4), -1);
  assert.equal(keyboardTarget('ArrowDown', 3, 4), -1);
  assert.equal(keyboardTarget('Home', 0, 4), -1);
  assert.equal(keyboardTarget('End', 3, 4), -1);
  assert.equal(keyboardTarget('ArrowUp', -1, 4), -1);
  assert.equal(keyboardTarget('PageUp', 1, 4), -1);
});
