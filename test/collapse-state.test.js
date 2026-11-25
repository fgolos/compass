'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  listId, load, save, setAll, archiveListId, loadArchive, saveArchive,
} = require('../dist/collapse-state.js');

const storageKey = 'compass.collapsed-groups.v1';
const archiveStorageKey = 'compass.archive-collapsed.v1';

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

test('setAll changes only the supplied groups', () => {
  const collapsed = new Set(['empty', 'daily']);
  setAll(['daily', 'projects'], collapsed, true);
  assert.deepEqual([...collapsed], ['empty', 'daily', 'projects']);
  setAll(['daily', 'projects'], collapsed, false);
  assert.deepEqual([...collapsed], ['empty']);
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

test('archive collapse state defaults to collapsed and uses an independent key', () => {
  let value = null;
  withLocalStorage({
    getItem: (key) => {
      assert.equal(key, archiveStorageKey);
      return value;
    },
    setItem: (key, next) => {
      assert.equal(key, archiveStorageKey);
      value = next;
    },
  }, () => {
    assert.equal(loadArchive(), true);
    saveArchive(false);
    assert.equal(value, 'false');
    assert.equal(loadArchive(), false);
    saveArchive(true);
    assert.equal(value, 'true');
  });
});

test('archive collapse state falls back safely for corrupt or unavailable storage', () => {
  withLocalStorage({
    getItem: () => 'corrupt',
    setItem: () => { throw new Error('blocked'); },
  }, () => {
    assert.equal(loadArchive(), true);
    assert.doesNotThrow(() => saveArchive(false));
  });
  withLocalStorage({
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  }, () => {
    assert.equal(loadArchive(), true);
    assert.doesNotThrow(() => saveArchive(false));
  });
});

test('archive list DOM ID cannot collide with a category ID', () => {
  assert.equal(archiveListId(['daily']), 'compass-archive-items');
  assert.equal(archiveListId(['compass-archive-items', 'compass-archive-items-list']), 'compass-archive-items-list-list');
});
