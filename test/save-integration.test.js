'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

async function unusedPort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

test('local API preserves pinned URL lifecycle and rejects stale saves', async (t) => {
  const root = path.resolve(__dirname, '..');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'compass-pins-'));
  const file = path.join(directory, 'chats.json');
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  await fs.writeFile(file, JSON.stringify({
    projects: [[' 🧭 ', ' Project ', 'https://chatgpt.com/g/project']],
    groups: [
      { id: 'source', name: 'Source', icon: '📁', items: [
        ['💬', 'Chat A', '', 'https://chatgpt.com/c/a'],
        ['💬', 'Chat B', '', 'https://chatgpt.com/c/b'],
      ] },
      { id: 'target', name: 'Target', icon: '📂', items: [
        ['💬', 'Chat C', '', 'https://chatgpt.com/c/c'],
      ] },
    ],
  }));
  const server = spawn(process.execPath, ['scripts/dev.js', String(port)], {
    cwd: root,
    env: { ...process.env, COMPASS_LOCAL_FILE: file },
    stdio: 'ignore',
  });
  t.after(async () => {
    server.kill();
    await fs.rm(directory, { recursive: true, force: true });
  });

  let loaded;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const response = await fetch(`${base}/api/load`);
      if (response.ok) {
        loaded = await response.json();
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(loaded, 'local API server should start');
  assert.equal(loaded.data.pinned, undefined, 'legacy file remains readable');

  async function save(data, sha) {
    return fetch(`${base}/api/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, sha }),
    });
  }

  const staleSha = loaded.sha;
  const pinned = {
    ...loaded.data,
    pinned: ['https://chatgpt.com/c/a', 'https://chatgpt.com/c/b'],
  };
  let response = await save(pinned, loaded.sha);
  assert.equal(response.status, 200);
  loaded = await (await fetch(`${base}/api/load`)).json();
  assert.deepEqual(loaded.data.pinned, pinned.pinned);
  assert.deepEqual(loaded.data.projects, [[' 🧭 ', ' Project ', 'https://chatgpt.com/g/project']],
    'ordinary saves preserve hidden project tuple values exactly');

  const changedUrl = 'https://chatgpt.com/c/a-renamed';
  const source = loaded.data.groups[0].items;
  const [chatA] = source.splice(0, 1);
  chatA[1] = 'Renamed Chat A';
  chatA[3] = changedUrl;
  loaded.data.groups[1].items.push(chatA);
  loaded.data.pinned = ['https://chatgpt.com/c/b', changedUrl];
  response = await save(loaded.data, loaded.sha);
  assert.equal(response.status, 200);
  loaded = await (await fetch(`${base}/api/load`)).json();
  assert.deepEqual(loaded.data.pinned, ['https://chatgpt.com/c/b', changedUrl]);
  assert.equal(loaded.data.groups[1].items[1][1], 'Renamed Chat A');

  loaded.data.groups[0].items = loaded.data.groups[0].items.filter((item) => item[3] !== 'https://chatgpt.com/c/b');
  loaded.data.pinned = [changedUrl];
  response = await save(loaded.data, loaded.sha);
  assert.equal(response.status, 200, 'deleting a pinned chat after unpinning it should save');
  loaded = await (await fetch(`${base}/api/load`)).json();
  assert.deepEqual(loaded.data.pinned, [changedUrl]);

  const invalidPins = { ...loaded.data, pinned: [...loaded.data.pinned, 'https://chatgpt.com/c/missing'] };
  response = await save(invalidPins, loaded.sha);
  assert.equal(response.status, 422, 'nonexistent pinned chat URL is rejected');

  response = await save(loaded.data, staleSha);
  assert.equal(response.status, 409, 'stale SHA is rejected');

  loaded.data.pinned = [];
  response = await save(loaded.data, loaded.sha);
  assert.equal(response.status, 200, 'unpinning all chats saves');
  loaded = await (await fetch(`${base}/api/load`)).json();
  assert.deepEqual(loaded.data.pinned, []);

  const archiveSourceGroup = loaded.data.groups[1];
  const [archivedItem] = archiveSourceGroup.items.splice(0, 1);
  loaded.data.archive.unshift({
    item: archivedItem,
    groupId: archiveSourceGroup.id,
    groupName: archiveSourceGroup.name,
    position: 0,
    archivedAt: '2026-11-24T12:30:11.560Z',
  });
  response = await save(loaded.data, loaded.sha);
  assert.equal(response.status, 200, 'archive records save through the API');
  loaded = await (await fetch(`${base}/api/load`)).json();
  assert.equal(loaded.data.archive[0].item[1], archivedItem[1], 'archive survives load after save');

  const legacyClientData = { ...loaded.data };
  delete legacyClientData.archive;
  response = await save(legacyClientData, loaded.sha);
  assert.equal(response.status, 409, 'an older client cannot erase an existing archive');
  loaded = await (await fetch(`${base}/api/load`)).json();
  assert.equal(loaded.data.archive.length, 1, 'rejected legacy save leaves archive intact');
});
