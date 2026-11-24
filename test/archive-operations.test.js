'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  archiveItem, restoreItem, deleteArchivedItem, remapArchiveGroupIds,
} = require('../dist/archive-operations.js');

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

test('restore clamps saved position to a shortened renamed source group', () => {
  const data = dataFixture();
  const archived = archiveItem(data, data.groups[0], data.second, '2026-11-24T12:30:11.560Z');
  data.groups[0].name = 'Renamed';
  data.groups[0].items.length = 0;
  assert.equal(archived.position, 1);
  assert.equal(restoreItem(data, archived), true);
  assert.deepEqual(data.groups[0].items, [data.second]);
  assert.equal(data.groups[0].name, 'Renamed');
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

test('three cards archived from the same group restore in every order', () => {
  const restoreOrders = [
    [0, 1, 2], [0, 2, 1], [1, 0, 2],
    [1, 2, 0], [2, 0, 1], [2, 1, 0],
  ];
  for (const order of restoreOrders) {
    const data = dataFixture();
    const third = ['💬', 'Third', '', 'https://chatgpt.com/c/third'];
    const fourth = ['💬', 'Fourth', '', 'https://chatgpt.com/c/fourth'];
    data.groups[0].items.push(third, fourth);
    const original = [...data.groups[0].items];
    archiveItem(data, data.groups[0], data.first, '2026-11-24T12:30:11.560Z');
    archiveItem(data, data.groups[0], data.second, '2026-11-24T12:31:11.560Z');
    archiveItem(data, data.groups[0], third, '2026-11-24T12:32:11.560Z');
    assert.deepEqual(data.archive.map((entry) => entry.position), [2, 1, 0]);
    const entries = [data.first, data.second, third].map((item) =>
      data.archive.find((entry) => entry.item === item));
    for (const index of order) restoreItem(data, entries[index]);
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

test('permanent deletion keeps remaining archived positions ordered before restore', () => {
  for (const order of [[0, 1], [1, 0]]) {
    const data = dataFixture();
    const third = ['💬', 'Third', '', 'https://chatgpt.com/c/third'];
    data.groups[0].items.push(third);
    const firstEntry = archiveItem(data, data.groups[0], data.first, '2026-11-24T12:30:11.560Z');
    const secondEntry = archiveItem(data, data.groups[0], data.second, '2026-11-24T12:31:11.560Z');
    const thirdEntry = archiveItem(data, data.groups[0], third, '2026-11-24T12:32:11.560Z');
    deleteArchivedItem(data, secondEntry);
    assert.deepEqual([firstEntry.position, thirdEntry.position], [0, 1]);
    const entries = [firstEntry, thirdEntry];
    for (const index of order) restoreItem(data, entries[index]);
    assert.deepEqual(data.groups[0].items, [data.first, third]);
  }
});

test('archive source group IDs are remapped in copied entries for newly named groups', () => {
  const data = dataFixture();
  const temporaryId = 'group';
  const entry = {
    item: ['💬', 'Moved chat', '', 'https://chatgpt.com/c/moved'],
    groupId: temporaryId,
    groupName: 'New group',
    position: 0,
    archivedAt: '2026-11-24T12:30:11.560Z',
  };
  data.archive.push(entry);
  const remapped = remapArchiveGroupIds(data.archive, new Map([[temporaryId, 'new-group']]));
  assert.equal(remapped[0].groupId, 'new-group');
  assert.equal(data.archive[0].groupId, temporaryId, 'save preparation does not mutate edit state');
  assert.notEqual(remapped[0].item, entry.item);
});
