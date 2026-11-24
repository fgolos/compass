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
