// Общий код серверных функций: GitHub Contents API и проверка данных.
// Файлы с префиксом «_» Vercel не публикует как маршруты.
'use strict';

const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');

const REPO = process.env.COMPASS_REPO || 'fgolos/compass-data';
const BRANCH = process.env.COMPASS_BRANCH || 'main';
const FILE_PATH = process.env.COMPASS_FILE || 'chats.json';
const API_BASE = `https://api.github.com/repos/${REPO}/contents/${encodeURIComponent(FILE_PATH).replace(/%2F/g, '/')}`;

// Локальный режим разработки: COMPASS_LOCAL_FILE в .env указывает на
// локальную копию chats.json — load/save работают с ней без коммитов в GitHub.
// На деплоях Vercel (production и preview) игнорируется: файловая система
// там эфемерна, сохранённое пропадёт; для preview задавать COMPASS_BRANCH.
const DEPLOYED = process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview';
const LOCAL_FILE = DEPLOYED ? '' : process.env.COMPASS_LOCAL_FILE || '';

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function ghHeaders() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw httpError(500, 'GITHUB_TOKEN не настроен на сервере');
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'compass-editor',
  };
}

// Git blob SHA содержимого — тот же формат, что отдаёт GitHub Contents API.
function blobSha(content) {
  const buf = Buffer.from(content, 'utf8');
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

function localPath() {
  return path.resolve(process.cwd(), LOCAL_FILE);
}

function parseData(text, where) {
  try {
    return JSON.parse(text);
  } catch {
    throw httpError(502, `chats.json ${where} повреждён`);
  }
}

async function fetchLocalFile() {
  const file = localPath();
  let text;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw httpError(500, `Не удалось прочитать ${LOCAL_FILE}`);
    // Первый запуск: один раз скачать данные из GitHub и работать с копией.
    if (!process.env.GITHUB_TOKEN) {
      throw httpError(500, `Нет файла ${LOCAL_FILE}; положите туда копию chats.json или задайте GITHUB_TOKEN для первичного скачивания`);
    }
    const { data } = await fetchRemoteFile();
    text = JSON.stringify(data, null, 2) + '\n';
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, text, 'utf8');
    console.log(`compass: ${LOCAL_FILE} создан из ${REPO}; дальше работаем локально`);
  }
  return { data: parseData(text, `(${LOCAL_FILE})`), sha: blobSha(text) };
}

async function putLocalFile(content, sha) {
  const file = localPath();
  let current;
  try {
    current = await fsp.readFile(file, 'utf8');
  } catch {
    throw httpError(409, 'Локальный файл не найден. Перезагрузите редактор.');
  }
  if (blobSha(current) !== sha) {
    throw httpError(409, 'Список изменился в другом месте. Перезагрузите редактор и повторите правку.');
  }
  await fsp.writeFile(file, content, 'utf8');
  return { content: { sha: blobSha(content) } };
}

async function fetchRemoteFile() {
  const res = await fetch(`${API_BASE}?ref=${BRANCH}`, { headers: ghHeaders() });
  if (!res.ok) throw httpError(502, `GitHub не отдал файл (${res.status})`);
  const body = await res.json();
  const text = Buffer.from(body.content, 'base64').toString('utf8');
  return { data: parseData(text, 'в репозитории'), sha: body.sha };
}

async function putRemoteFile(content, sha) {
  const res = await fetch(API_BASE, {
    method: 'PUT',
    headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'Edit chats via web editor',
      content: Buffer.from(content, 'utf8').toString('base64'),
      sha,
      branch: BRANCH,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 409 || (res.status === 422 && /sha|match/i.test(body.message || ''))) {
    throw httpError(409, 'Список изменился в другом месте. Перезагрузите редактор и повторите правку.');
  }
  if (!res.ok) throw httpError(502, `GitHub не принял изменения (${res.status})`);
  return body;
}

function fetchFile() {
  return LOCAL_FILE ? fetchLocalFile() : fetchRemoteFile();
}

function putFile(content, sha) {
  return LOCAL_FILE ? putLocalFile(content, sha) : putRemoteFile(content, sha);
}

// Зеркало правил scripts/validate.py; возвращает каноническую копию данных.
function checkEntry(entry, size, links, where) {
  if (!Array.isArray(entry) || entry.length !== size || !entry.every((v) => typeof v === 'string')) {
    throw httpError(422, `Неверная структура записи (${where})`);
  }
  if (!entry[0].trim() || !entry[1].trim()) throw httpError(422, `Нужны иконка и название (${where})`);
  const raw = entry[entry.length - 1];
  checkUrl(raw, where);
  if (links.has(raw)) throw httpError(422, `Дубликат ссылки: ${raw}`);
  links.add(raw);
  return [...entry];
}

function checkUrl(raw, where) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw httpError(422, `Неверная ссылка (${where})`);
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
    throw httpError(422, `Ссылка должна быть HTTPS без логина и пароля (${where})`);
  }
}

function validateData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw httpError(422, 'Неверный формат данных');
  if (!Array.isArray(data.projects) || !Array.isArray(data.groups)) {
    throw httpError(422, 'Нужны массивы projects и groups');
  }
  const pinnedInput = data.pinned === undefined ? [] : data.pinned;
  if (!Array.isArray(pinnedInput)) throw httpError(422, 'pinned должен быть массивом ссылок на чаты');
  const links = new Set();
  const ids = new Set();
  const chatLinks = new Set();
  const projects = data.projects.map((p, i) => checkEntry(p, 3, links, `проект ${i + 1}`));
  const groups = data.groups.map((g, i) => {
    if (!g || typeof g !== 'object' || Array.isArray(g)) throw httpError(422, `Неверная группа ${i + 1}`);
    const { id, name, icon, items } = g;
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) {
      throw httpError(422, `Неверный ID группы ${i + 1}: строчные латинские буквы, цифры и дефис`);
    }
    if (id === 'all' || ids.has(id)) throw httpError(422, `Дубликат или зарезервированный ID группы: ${id}`);
    ids.add(id);
    if (typeof name !== 'string' || !name.trim()) throw httpError(422, `Нужно название группы (${id})`);
    if (typeof icon !== 'string' || !icon.trim()) throw httpError(422, `Нужна иконка группы (${id})`);
    if (!Array.isArray(items)) throw httpError(422, `items должен быть массивом (${id})`);
    const checkedItems = items.map((it, j) => {
      const checked = checkEntry(it, 4, links, `${id}, карточка ${j + 1}`);
      chatLinks.add(checked[3]);
      return checked;
    });
    return {
      id,
      name,
      icon,
      items: checkedItems,
    };
  });
  const archiveInput = data.archive === undefined ? [] : data.archive;
  if (!Array.isArray(archiveInput)) throw httpError(422, 'archive должен быть массивом архивных карточек');
  const archivePositions = new Set();
  const archive = archiveInput.map((entry, i) => {
    const where = `архив, карточка ${i + 1}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw httpError(422, `Неверная запись (${where})`);
    }
    const fields = ['item', 'groupId', 'groupName', 'position', 'archivedAt'];
    if (Object.keys(entry).length !== fields.length || fields.some((field) => !Object.hasOwn(entry, field))) {
      throw httpError(422, `Неверные поля (${where})`);
    }
    const item = checkEntry(entry.item, 4, links, where);
    if (typeof entry.groupId !== 'string' || !/^[a-z][a-z0-9-]*$/.test(entry.groupId) || entry.groupId === 'all') {
      throw httpError(422, `Неверный ID исходной группы (${where})`);
    }
    if (typeof entry.groupName !== 'string' || !entry.groupName.trim()) {
      throw httpError(422, `Нужно название исходной группы (${where})`);
    }
    if (!Number.isSafeInteger(entry.position) || entry.position < 0) {
      throw httpError(422, `Позиция должна быть неотрицательным целым числом (${where})`);
    }
    const positionKey = JSON.stringify([entry.groupId, entry.position]);
    if (archivePositions.has(positionKey)) {
      throw httpError(422, `Повторная позиция исходной группы (${where})`);
    }
    archivePositions.add(positionKey);
    if (typeof entry.archivedAt !== 'string' ||
        !/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.archivedAt) ||
        !Number.isFinite(Date.parse(entry.archivedAt)) ||
        new Date(entry.archivedAt).toISOString() !== entry.archivedAt) {
      throw httpError(422, `archivedAt должен быть датой UTC в формате YYYY-MM-DDTHH:mm:ss.sssZ (${where})`);
    }
    return {
      item,
      groupId: entry.groupId,
      groupName: entry.groupName,
      position: entry.position,
      archivedAt: entry.archivedAt,
    };
  });
  const seenPins = new Set();
  const pinned = pinnedInput.map((raw, i) => {
    if (typeof raw !== 'string') throw httpError(422, `Неверная ссылка в pinned (${i + 1})`);
    checkUrl(raw, `pinned, ссылка ${i + 1}`);
    if (!chatLinks.has(raw)) throw httpError(422, `В pinned должна быть ссылка на существующий чат: ${raw}`);
    if (seenPins.has(raw)) throw httpError(422, `Дубликат ссылки в pinned: ${raw}`);
    seenPins.add(raw);
    return raw;
  });
  return { projects, groups, pinned, archive };
}

module.exports = { fetchFile, putFile, validateData, httpError };
