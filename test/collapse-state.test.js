'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { load, save } = require('../dist/collapse-state.js');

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

test('save stores only collapsed IDs that still exist', () => {
  let value;
  withLocalStorage({
    getItem: () => value,
    setItem: (key, next) => {
      assert.equal(key, storageKey);
      value = next;
    },
  }, () => {
    save(['daily', 'projects'], new Set(['daily', 'deleted']));
    assert.equal(value, '["daily"]');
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
