'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { validateData } = require('../api/_lib.js');

const chatUrl = 'https://chatgpt.com/c/chat-1';
const projectUrl = 'https://chatgpt.com/g/project-1';
const baseData = () => ({
  projects: [['🧭', 'Проект', projectUrl]],
  groups: [{
    id: 'daily',
    name: 'Сегодня',
    icon: '☀️',
    items: [
      ['💬', 'Чат 1', '', chatUrl],
      ['💬', 'Чат 2', '', 'https://chatgpt.com/c/chat-2'],
    ],
  }],
});

test('legacy data without pinned canonicalizes to an empty array', () => {
  assert.deepEqual(validateData(baseData()).pinned, []);
  assert.deepEqual(validateData(baseData()).archive, []);
});

test('pinned chat URLs retain their requested order', () => {
  const data = baseData();
  data.pinned = ['https://chatgpt.com/c/chat-2', chatUrl];
  assert.deepEqual(validateData(data).pinned, data.pinned);
});

test('pinned rejects URLs that are not unique existing chat links', () => {
  for (const pinned of [
    [chatUrl, chatUrl],
    [projectUrl],
    ['https://chatgpt.com/c/missing'],
  ]) {
    assert.throws(() => validateData({ ...baseData(), pinned }), { status: 422 });
  }
});

test('pinned rejects malformed or non-HTTPS URLs and non-string values', () => {
  for (const pinned of [
    ['http://chatgpt.com/c/chat-1'],
    ['not a URL'],
    [null],
  ]) {
    assert.throws(() => validateData({ ...baseData(), pinned }), { status: 422 });
  }
});

test('archive accepts removed source groups and preserves its canonical record', () => {
  const entry = {
    item: ['💬', ' Archived chat ', 'Details', 'https://chatgpt.com/c/archived'],
    groupId: 'removed-group',
    groupName: ' Old name ',
    position: 4,
    archivedAt: '2026-11-24T12:30:11.560Z',
  };
  assert.deepEqual(validateData({ ...baseData(), archive: [entry] }).archive, [entry]);
});

test('archive rejects malformed records, invalid timestamps, and duplicate links', () => {
  const valid = {
    item: ['💬', 'Archived chat', '', 'https://chatgpt.com/c/archived'],
    groupId: 'removed-group',
    groupName: 'Old name',
    position: 0,
    archivedAt: '2026-11-24T12:30:11.560Z',
  };
  const invalidRecords = [
    { ...valid, extra: true },
    { ...valid, groupId: 'Bad ID' },
    { ...valid, groupName: '  ' },
    { ...valid, position: -1 },
    { ...valid, position: 1.5 },
    { ...valid, archivedAt: '2026-02-30T12:30:11.560Z' },
    { ...valid, archivedAt: '2026-11-24T12:30:11Z' },
    { ...valid, archivedAt: '0000-01-01T00:00:00.000Z' },
    { ...valid, item: ['💬', 'Archived chat', '', chatUrl] },
  ];
  for (const entry of invalidRecords) {
    assert.throws(() => validateData({ ...baseData(), archive: [entry] }), { status: 422 });
  }
  assert.throws(() => validateData({
    ...baseData(),
    archive: [valid, { ...valid, item: [...valid.item], position: 1 }],
  }), { status: 422 }, 'archive links must be globally unique');
  assert.throws(() => validateData({
    ...baseData(),
    archive: [valid, {
      ...valid,
      item: ['💬', 'Another archived chat', '', 'https://chatgpt.com/c/another-archived'],
    }],
  }), { status: 422 }, 'positions must be unique within a source group');
  assert.throws(() => validateData({
    ...baseData(),
    archive: [{ ...valid, item: [...valid.item.slice(0, 3), projectUrl] }],
  }), { status: 422 }, 'archive links must not duplicate project links');
  for (const archivedAt of ['0001-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z']) {
    assert.equal(validateData({ ...baseData(), archive: [{ ...valid, archivedAt }] }).archive[0].archivedAt, archivedAt);
  }
});

test('pinned rejects archived chat URLs', () => {
  const data = {
    ...baseData(),
    archive: [{
      item: ['💬', 'Archived chat', '', 'https://chatgpt.com/c/archived'],
      groupId: 'daily',
      groupName: 'Сегодня',
      position: 0,
      archivedAt: '2026-11-24T12:30:11.560Z',
    }],
    pinned: ['https://chatgpt.com/c/archived'],
  };
  assert.throws(() => validateData(data), { status: 422 });
});
