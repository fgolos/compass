'use strict';

// Минимальный клиент Chrome DevTools Protocol без зависимостей (Node >= 22,
// встроенный клиент WebSocket). Запускает установленный Edge/Chrome в headless
// и отправляет настоящие события ввода (мышь, touch, клавиатура) через Input.*,
// проходящие через полный конвейер ввода браузера, включая нативную прокрутку.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    process.env.COMPASS_BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('Не найден Chrome/Edge; задайте COMPASS_BROWSER=<путь к браузеру>');
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`CDP HTTP ${res.status} для ${url}`);
  return res.json();
}

class Cdp {
  constructor(ws, proc, userDataDir) {
    this.ws = ws;
    this.proc = proc;
    this.userDataDir = userDataDir;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method && this.handlers.has(msg.method)) {
        for (const fn of this.handlers.get(msg.method)) fn(msg.params);
      }
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }

  // --- Высокоуровневые помощники ---

  async navigate(url) {
    const loaded = new Promise((resolve) => {
      this.on('Page.loadEventFired', resolve);
    });
    await this.send('Page.navigate', { url });
    await loaded;
    await sleep(100); // даём приложению загрузить данные и отрисоваться
  }

  // Выражение вычисляется в главном мире страницы; top-level let/const
  // (data, dirty и т.п.) видны так же, как в консоли DevTools.
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Ошибка в странице: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result.value;
  }

  async waitFor(expression, timeout = 3000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await this.eval(`!!(${expression})`)) return;
      await sleep(50);
    }
    throw new Error(`Условие не выполнено за ${timeout}мс: ${expression}`);
  }

  // Центр элемента по селектору (CSS-пиксели viewport).
  async center(selector) {
    const rect = await this.eval(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};})()`);
    if (!rect) throw new Error(`Элемент не найден: ${selector}`);
    return rect;
  }

  mouse(type, x, y, extra = {}) {
    return this.send('Input.dispatchMouseEvent', {
      type, x: Math.round(x), y: Math.round(y),
      button: 'left', buttons: type === 'mouseMoved' && !extra.pressed ? 0 : 1,
      clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 1 : 0,
      pointerType: 'mouse',
      ...extra,
    });
  }

  async click(x, y) {
    await this.mouse('mousePressed', x, y);
    await sleep(30);
    await this.mouse('mouseReleased', x, y);
    await sleep(60);
  }

  async clickSelector(selector) {
    const c = await this.center(selector);
    await this.click(c.x, c.y);
  }

  // Непрерывный mouse-drag одной сессией: нажатие, плавные шаги, отпускание.
  async mouseDrag(x1, y1, x2, y2, { steps = 12, settle = 60, beforeRelease } = {}) {
    await this.mouse('mousePressed', x1, y1);
    await sleep(30);
    for (let i = 1; i <= steps; i++) {
      const x = x1 + ((x2 - x1) * i) / steps;
      const y = y1 + ((y2 - y1) * i) / steps;
      await this.mouse('mouseMoved', x, y, { pressed: true });
      await sleep(16);
    }
    await sleep(settle);
    if (beforeRelease) await beforeRelease();
    await this.mouse('mouseReleased', x2, y2);
    await sleep(120);
  }

  touch(type, points) {
    return this.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), radiusX: 2, radiusY: 2, force: 1, id: p.id || 1 })),
    });
  }

  async touchMoveSeq(x1, y1, x2, y2, steps = 10) {
    for (let i = 1; i <= steps; i++) {
      const x = x1 + ((x2 - x1) * i) / steps;
      const y = y1 + ((y2 - y1) * i) / steps;
      await this.touch('touchMove', [{ x, y }]);
      await sleep(16);
    }
  }

  async key(key, code, keyCode, text) {
    // text ('\r' для Enter) нужен, чтобы сработала нативная активация кнопок.
    const type = text ? 'keyDown' : 'rawKeyDown';
    await this.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
    await sleep(60);
  }

  async setViewport(width, height, { mobile = true } = {}) {
    // deviceScaleFactor оставляем 1: в headless-эмуляции масштаб >1 удваивает
    // дельты координат dispatchTouchEvent и ломает попадание жестов.
    await this.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile,
    });
    if (mobile) await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  }

  async setDarkMode(dark) {
    await this.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }],
    });
  }

  async screenshot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }

  async close() {
    try { this.ws.close(); } catch {}
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
      await new Promise((r) => { this.proc.once('exit', r); setTimeout(r, 3000); });
    }
    try { fs.rmSync(this.userDataDir, { recursive: true, force: true }); } catch {}
  }
}

async function launch({ headless = true } = {}) {
  const exe = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'compass-cdp-'));
  const args = [
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-features=msEdgeSidebarV2,msHubApps',
    '--mute-audio',
    'about:blank',
  ];
  if (headless) args.unshift('--headless=new');
  const proc = spawn(exe, args, { stdio: ['ignore', 'ignore', 'ignore'] });
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  const deadline = Date.now() + 20000;
  let port = 0;
  while (Date.now() < deadline) {
    try {
      port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
      if (port) break;
    } catch {}
    await sleep(100);
  }
  if (!port) { proc.kill(); throw new Error('Браузер не открыл DevTools-порт'); }
  const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`);
  const page = targets.find((t) => t.type === 'page');
  if (!page) { proc.kill(); throw new Error('Нет страницы для подключения'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket к браузеру не открылся')), { once: true });
  });
  const cdp = new Cdp(ws, proc, userDataDir);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  // Отложенное восстановление прокрутки при повторной навигации ломает
  // координаты тестов (контент рендерится асинхронно) — отключаем.
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: "history.scrollRestoration='manual'" });
  // confirm()/alert() в тестах принимаем автоматически, если не переопределено.
  cdp.dialogAction = 'accept';
  cdp.on('Page.javascriptDialogOpening', () => {
    cdp.send('Page.handleJavaScriptDialog', { accept: cdp.dialogAction === 'accept' }).catch(() => {});
  });
  return cdp;
}

module.exports = { launch, sleep };
