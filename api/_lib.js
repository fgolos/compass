// Общий код серверных функций: GitHub Contents API и проверка данных.
// Файлы с префиксом «_» Vercel не публикует как маршруты.
'use strict';

const REPO = process.env.COMPASS_REPO || 'fgolos/compass-data';
const BRANCH = process.env.COMPASS_BRANCH || 'main';
const FILE_PATH = process.env.COMPASS_FILE || 'chats.json';
const API_BASE = `https://api.github.com/repos/${REPO}/contents/${encodeURIComponent(FILE_PATH).replace(/%2F/g, '/')}`;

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

async function fetchFile() {
  const res = await fetch(`${API_BASE}?ref=${BRANCH}`, { headers: ghHeaders() });
  if (!res.ok) throw httpError(502, `GitHub не отдал файл (${res.status})`);
  const body = await res.json();
  const text = Buffer.from(body.content, 'base64').toString('utf8');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw httpError(502, 'chats.json в репозитории повреждён');
  }
  return { data, sha: body.sha };
}

async function putFile(content, sha) {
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

// Зеркало правил scripts/validate.py; возвращает каноническую копию данных.
function checkEntry(entry, size, links, where) {
  if (!Array.isArray(entry) || entry.length !== size || !entry.every((v) => typeof v === 'string')) {
    throw httpError(422, `Неверная структура записи (${where})`);
  }
  if (!entry[0].trim() || !entry[1].trim()) throw httpError(422, `Нужны иконка и название (${where})`);
  const raw = entry[entry.length - 1];
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw httpError(422, `Неверная ссылка (${where})`);
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
    throw httpError(422, `Ссылка должна быть HTTPS без логина и пароля (${where})`);
  }
  if (links.has(raw)) throw httpError(422, `Дубликат ссылки: ${raw}`);
  links.add(raw);
  return [...entry];
}

function validateData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw httpError(422, 'Неверный формат данных');
  if (!Array.isArray(data.projects) || !Array.isArray(data.groups)) {
    throw httpError(422, 'Нужны массивы projects и groups');
  }
  const links = new Set();
  const ids = new Set();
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
    return {
      id,
      name,
      icon,
      items: items.map((it, j) => checkEntry(it, 4, links, `${id}, карточка ${j + 1}`)),
    };
  });
  return { projects, groups };
}

module.exports = { fetchFile, putFile, validateData, httpError };
