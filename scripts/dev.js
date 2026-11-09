#!/usr/bin/env node
// Быстрый локальный сервер разработки: статика из dist/ плюс api/load и
// api/save без пересборки на каждый запрос (в отличие от `npx vercel dev`).
// Запуск: npm run dev [-- порт] (node scripts/dev.js). Переменные читаются из .env.
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.argv[2] || process.env.PORT || 3000);

// Загрузка .env (как у vercel dev: уже заданные переменные не трогаем).
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

const api = {
  '/api/load': require(path.join(ROOT, 'api', 'load.js')),
  '/api/save': require(path.join(ROOT, 'api', 'save.js')),
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

// Минимальный шим ответа в стиле Vercel (res.status().json()).
function extendRes(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
  };
  return res;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname.replace(/\/+$/, '') || '/';
  extendRes(res);

  const handler = api[route];
  if (handler) {
    try {
      if (req.method === 'POST') {
        const raw = await readBody(req);
        try { req.body = raw ? JSON.parse(raw) : undefined; } catch { req.body = undefined; }
      }
      await handler(req, res);
    } catch (e) {
      console.error(e);
      if (!res.writableEnded) res.status(500).json({ error: 'Внутренняя ошибка dev-сервера' });
    }
    return;
  }

  // Статика из dist/ с защитой от выхода за пределы папки.
  const rel = route === '/' ? 'index.html' : route.slice(1);
  const file = path.normalize(path.join(DIST, rel));
  if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return res.status(404).json({ error: 'Не найдено' });
  }
  res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, () => {
  const mode = process.env.COMPASS_LOCAL_FILE
    ? `локальный файл ${process.env.COMPASS_LOCAL_FILE}`
    : `GitHub (${process.env.COMPASS_REPO || 'fgolos/compass-data'})`;
  console.log(`Компас: http://localhost:${PORT} — данные: ${mode}`);
});
