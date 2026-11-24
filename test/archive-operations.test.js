'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { archiveItem, restoreItem, deleteArchivedItem } = require('../dist/archive-operations.js');

function dataFixture() {
  const first = ['💬', 'First', '', 'https://chatgpt.com/c/first'];
  const second = ['💬', 'Second', '', 'https://chatgpt.com/c/second'];
  return {
    groups: [{ id: 'daily', name: 'Today', items: [first, second] }],
    pinned: [second[3], first[3]],
    archive: [],
    first,
    second,
  };
}

test('archiving preserves card data and position, removes only its pin, and prepends it', () => {
  const data = dataFixture();
  const timestamp = '2026-11-24T12:30:11.560Z';
  const archived = archiveItem(data, data.groups[0], data.first, timestamp);
  assert.deepEqual(archived, {
    item: data.first,
    groupId: 'daily',
    groupName: 'Today',
    position: 0,
    archivedAt: timestamp,
  });
  assert.deepEqual(data.groups[0].items, [data.second]);
  assert.deepEqual(data.pinned, [data.second[3]]);
  assert.deepEqual(data.archive, [archived]);
});

test('restore reinserts into the original group at its bounded position without pinning', () => {
  const data = dataFixture();
  const archived = archiveItem(data, data.groups[0], data.second, '2026-11-24T12:30:11.560Z');
  assert.equal(restoreItem(data, archived), true);
  assert.deepEqual(data.groups[0].items, [data.first, data.second]);
  assert.deepEqual(data.pinned, [data.first[3]]);
  assert.deepEqual(data.archive, []);
});

test('restore requires a destination if the source group is gone', () => {
  const data = dataFixture();
  const archived = archiveItem(data, data.groups[0], data.first, '2026-11-24T12:30:11.560Z');
  data.groups = [];
  assert.equal(restoreItem(data, archived), false);
  assert.equal(data.archive.length, 1);
  data.groups.push({ id: 'other', name: 'Other', items: [] });
  assert.equal(restoreItem(data, archived, 'other'), true);
  assert.deepEqual(data.groups[0].items, [data.first]);
  assert.deepEqual(data.archive, []);
});

test('cards archived from the same group restore in order regardless of restoration order', () => {
  for (const restoreSecondFirst of [false, true]) {
    const data = dataFixture();
    const original = [...data.groups[0].items];
    archiveItem(data, data.groups[0], data.first, '2026-11-24T12:30:11.560Z');
    const second = archiveItem(data, data.groups[0], data.second, '2026-11-24T12:31:11.560Z');
    const first = data.archive.find((entry) => entry.item === data.first);
    assert.equal(first.position, 0);
    assert.equal(second.position, 1);
    if (restoreSecondFirst) {
      restoreItem(data, second);
      restoreItem(data, first);
    } else {
      restoreItem(data, first);
      restoreItem(data, second);
    }
    assert.deepEqual(data.groups[0].items, original);
  }
});

test('archived items can be permanently deleted without touching other data', () => {
  const data = dataFixture();
  const archived = archiveItem(data, data.groups[0], data.first, '2026-11-24T12:30:11.560Z');
  assert.equal(deleteArchivedItem(data, archived), true);
  assert.deepEqual(data.archive, []);
  assert.deepEqual(data.groups[0].items, [data.second]);
  assert.deepEqual(data.pinned, [data.second[3]]);
});

test('permanent deletion shifts later archived positions before restore', () => {
  const data = dataFixture();
  const [first, second] = data.groups[0].items;
  const firstEntry = archiveItem(data, data.groups[0], first, '2026-11-24T12:30:11.560Z');
  const secondEntry = archiveItem(data, data.groups[0], second, '2026-11-24T12:31:11.560Z');
  const third = ['💬', 'Third', '', 'https://chatgpt.com/c/third'];
  data.groups[0].items.push(third);

  assert.equal(deleteArchivedItem(data, firstEntry), true);
  assert.equal(secondEntry.position, 0);
  assert.equal(restoreItem(data, secondEntry), true);
  assert.deepEqual(data.groups[0].items, [second, third]);
});
