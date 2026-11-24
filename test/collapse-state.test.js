'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { listId, load, save } = require('../dist/collapse-state.js');

const storageKey = 'compass.collapsed-groups.v1';

function withLocalStorage(storage, callback) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    callback();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
}

test('new and corrupt storage starts with every group expanded', () => {
  let value = null;
  withLocalStorage({
    getItem: () => value,
    setItem: () => {},
  }, () => {
    assert.deepEqual([...load(['daily'])], []);
    for (value of ['{broken', '{}', '["daily",1]']) {
      assert.deepEqual([...load(['daily'])], []);
    }
  });
});

test('load keeps collapsed state by ID and ignores deleted groups', () => {
  withLocalStorage({
    getItem: () => JSON.stringify(['daily', 'deleted']),
  }, () => {
    assert.deepEqual([...load(['daily', 'projects'])], ['daily']);
  });
});

test('list IDs avoid group ID collisions', () => {
  assert.equal(listId(0, ['compass-group-items-0']), 'compass-group-items-0-list');
  assert.equal(
    listId(1, ['compass-group-items-1', 'compass-group-items-1-list']),
    'compass-group-items-1-list-list',
  );
});

test('save removes stale IDs from memory and local storage', () => {
  let value;
  withLocalStorage({
    getItem: () => value,
    setItem: (key, next) => {
      assert.equal(key, storageKey);
      value = next;
    },
  }, () => {
    const collapsed = new Set(['daily', 'deleted']);
    save(['daily', 'projects'], collapsed);
    assert.equal(value, '["daily"]');
    assert.deepEqual([...collapsed], ['daily']);
    save([], collapsed);
    assert.equal(value, '[]');
    assert.deepEqual([...collapsed], []);
    save(['daily'], collapsed);
    assert.equal(value, '[]');
    assert.deepEqual([...collapsed], []);
  });
});

test('unavailable storage does not prevent state fallback or saving', () => {
  withLocalStorage({
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  }, () => {
    const collapsed = load(['daily']);
    collapsed.add('daily');
    assert.deepEqual([...collapsed], ['daily']);
    assert.doesNotThrow(() => save(['daily'], collapsed));
  });
});
