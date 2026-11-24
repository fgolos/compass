'use strict';

// Браузерные поведенческие тесты drag-and-drop, быстрых действий и якоря
// закрепления (этап 2.4, Issue #11). Без зависимостей: установленный
// Edge/Chrome управляется по Chrome DevTools Protocol, ввод — настоящие
// события Input.dispatchMouseEvent / dispatchTouchEvent / dispatchKeyEvent.
//
// Запуск: npm run test:browser  (опционально: --headed, --screenshots)
// Сервер scripts/dev.js поднимается на свободном порту с временной копией
// синтетического fixture (test/browser/fixture.js); общие данные не трогаются.

const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { launch, sleep } = require('./cdp.js');
const { buildFixture } = require('./fixture.js');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = 4100 + Math.floor(Math.random() * 800);
const BASE = `http://127.0.0.1:${PORT}/`;
const S = JSON.stringify;
const u = (slug) => `https://chatgpt.com/c/test-${slug}`;
const G = (id) => `.list[data-group-id="${id}"]`;

let cdp = null;
let server = null;
let fixtureFile = '';

// --- Помощники страницы ---

function writeFixture() {
  fs.writeFileSync(fixtureFile, JSON.stringify(buildFixture(), null, 2) + '\n', 'utf8');
}

async function reset({ width = 800, height = 1200, mobile = false } = {}) {
  writeFixture();
  await cdp.setViewport(width, height, { mobile });
  await cdp.navigate(BASE);
  await cdp.waitFor(`(()=>{try{return !!data&&!!document.querySelector('#groups .group')}catch{return false}})()`, 5000);
}

async function enterEdit() {
  await cdp.clickSelector('#editToggle');
  await cdp.waitFor(`document.body.classList.contains('editing')`);
}

async function state() {
  return cdp.eval(`({dirty,editing,pinned:[...data.pinned],groups:data.groups.map(g=>({id:g.id,items:g.items.map(it=>it[3])}))})`);
}

// Центр части строки index в списке listSel; part: 'row'|'name'|'handle'|'pin'.
async function rowPart(listSel, index, part = 'name') {
  const sub = part === 'row' ? 'r' : `r.querySelector('.${part === 'pin' ? 'pin-btn' : part}')`;
  const rect = await cdp.eval(`(()=>{
    const list=document.querySelector(${S(listSel)});
    if(!list)return null;
    const rows=[...list.children].filter(x=>x.matches('.row')&&!x.classList.contains('drag-placeholder'));
    const r=rows[${index}];if(!r)return null;
    const t=${sub};if(!t)return null;
    const b=t.getBoundingClientRect();
    return {x:b.left+b.width/2,y:b.top+b.height/2,top:b.top,h:b.height};
  })()`);
  if (!rect) throw new Error(`Не найдена строка ${index} (${part}) в ${listSel}`);
  return rect;
}

async function rectOf(selector) {
  return cdp.center(selector);
}

async function scrollTo(top) {
  await cdp.eval(`scrollTo({top:${top},behavior:'instant'})`);
  await sleep(60);
}

async function scrollY() {
  return cdp.eval('scrollY');
}

async function rowTopByName(name) {
  return cdp.eval(`(()=>{
    const rows=[...document.querySelectorAll('#groups .row')];
    const r=rows.find(x=>x.querySelector('.name')?.textContent===${S(name)});
    return r?r.getBoundingClientRect().top:null;
  })()`);
}

async function noDragLeftovers() {
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-ghost')`), false, 'остался drag-ghost');
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-placeholder')`), false, 'остался placeholder');
  assert.equal(await cdp.eval(`!!document.querySelector('.row[style*="display: none"],.group[style*="display: none"]')`), false, 'остался скрытый элемент');
}

// --- Сценарии ---

const tests = [];
const test = (name, a, b) => {
  const fn = typeof a === 'function' ? a : b;
  const opts = typeof a === 'function' ? (b || {}) : a;
  tests.push({ name, fn, opts });
};

test('mouse: строка из первой позиции в последнюю и обратно одним жестом (5 позиций)', async () => {
  await enterEdit();
  const first = await rowPart(G('rabota'), 0, 'name');
  const last = await rowPart(G('rabota'), 5, 'row');
  await cdp.mouseDrag(first.x, first.y, last.x, last.top + last.h * 0.9, { steps: 16 });
  let st = await state();
  assert.deepEqual(st.groups[0].items, [u('ra-2'), u('ra-3'), u('ra-4'), u('ra-5'), u('ra-6'), u('ra-1')], 'перенос вниз через 5 позиций');
  assert.equal(st.dirty, true);
  assert.equal(await cdp.eval(`!!document.querySelector('.panel.in-list')`), false, 'drag не должен открывать редактор');
  await noDragLeftovers();
  // Обратно: тот же элемент с последней позиции на первую одним жестом.
  const cur = await rowPart(G('rabota'), 5, 'name');
  const top0 = await rowPart(G('rabota'), 0, 'row');
  await cdp.mouseDrag(cur.x, cur.y, top0.x, top0.top + top0.h * 0.1, { steps: 16 });
  st = await state();
  assert.deepEqual(st.groups[0].items, [u('ra-1'), u('ra-2'), u('ra-3'), u('ra-4'), u('ra-5'), u('ra-6')], 'возврат наверх');
  await noDragLeftovers();
});

test('mouse: перетаскивание за ручку ≡ работает так же, как за свободную область', async () => {
  await enterEdit();
  const handle = await rowPart(G('rabota'), 1, 'handle');
  const target = await rowPart(G('rabota'), 4, 'row');
  await cdp.mouseDrag(handle.x, handle.y, target.x, target.top + target.h * 0.9, { steps: 12 });
  const st = await state();
  assert.deepEqual(st.groups[0].items, [u('ra-1'), u('ra-3'), u('ra-4'), u('ra-5'), u('ra-2'), u('ra-6')]);
  await noDragLeftovers();
});

test('mouse: клик по названию без движения открывает редактор, dirty не меняется', async () => {
  await enterEdit();
  const r = await rowPart(G('rabota'), 2, 'name');
  await cdp.click(r.x, r.y);
  await cdp.waitFor(`!!document.querySelector('${G('rabota')} .panel.in-list')`);
  const st = await state();
  assert.equal(st.dirty, false);
});

test('mouse: no-op drag (возврат в тот же слот) не делает dirty', async () => {
  await enterEdit();
  const r = await rowPart(G('rabota'), 2, 'name');
  await cdp.mouseDrag(r.x, r.y, r.x, r.y + 10, { steps: 6 });
  const st = await state();
  assert.equal(st.dirty, false, 'no-op не должен помечать dirty');
  assert.deepEqual(st.groups[0].items.length, 6);
  await noDragLeftovers();
});

test('mouse: перенос между группами в середину сохраняет item, URL и pin', async () => {
  await enterEdit();
  const src = await rowPart(G('rabota'), 1, 'name'); // ra-2 — закреплена
  const dst = await rowPart(G('dom'), 1, 'row');
  await cdp.mouseDrag(src.x, src.y, dst.x, dst.top + dst.h * 0.1, { steps: 14 });
  const st = await state();
  assert.deepEqual(st.groups[0].items, [u('ra-1'), u('ra-3'), u('ra-4'), u('ra-5'), u('ra-6')]);
  assert.deepEqual(st.groups[1].items, [u('do-1'), u('ra-2'), u('do-2'), u('do-3'), u('do-4')]);
  assert.ok(st.pinned.includes(u('ra-2')), 'pin сохраняется при переносе');
  assert.deepEqual(st.pinned, [u('ra-2'), u('do-1'), u('uc-3')], 'порядок pinned не меняется');
  await noDragLeftovers();
});

test('mouse: перенос в пустую группу', async () => {
  await enterEdit();
  const pustayaTop = await cdp.eval(`document.getElementById('pustaya').getBoundingClientRect().top+scrollY`);
  await scrollTo(pustayaTop - 400);
  const src = await rowPart(G('dom'), 0, 'name');
  const dstList = await rectOf(G('pustaya'));
  await cdp.mouseDrag(src.x, src.y, dstList.x, dstList.y, { steps: 14 });
  const st = await state();
  assert.deepEqual(st.groups[2].items, [u('do-1')], 'карточка в пустой группе');
  assert.deepEqual(st.groups[1].items, [u('do-2'), u('do-3'), u('do-4')]);
  await noDragLeftovers();
});

test('mouse: порядок закреплений меняется в своём списке и не трогает группы', async () => {
  await enterEdit();
  const src = await rowPart('#focus-section .list', 0, 'name');
  const dst = await rowPart('#focus-section .list', 2, 'row');
  await cdp.mouseDrag(src.x, src.y, dst.x, dst.top + dst.h * 0.9, { steps: 10 });
  const st = await state();
  assert.deepEqual(st.pinned, [u('do-1'), u('uc-3'), u('ra-2')]);
  assert.deepEqual(st.groups[0].items, [u('ra-1'), u('ra-2'), u('ra-3'), u('ra-4'), u('ra-5'), u('ra-6')], 'группы не изменились');
  await noDragLeftovers();
});

test('mouse: строка группы не получает preview и не падает в список закреплений', async () => {
  await enterEdit();
  const src = await rowPart(G('rabota'), 0, 'name');
  const pinnedList = await rectOf('#focus-section .list');
  await cdp.mouseDrag(src.x, src.y, pinnedList.x, pinnedList.y, {
    steps: 12,
    beforeRelease: async () => {
      const phParent = await cdp.eval(`document.querySelector('.drag-placeholder')?.parentElement?.dataset.groupId??null`);
      assert.notEqual(phParent, 'pinned', 'placeholder не должен входить в список закреплений');
    },
  });
  const st = await state();
  assert.deepEqual(st.groups[0].items[0], u('ra-1'), 'сброс на чужой вид списка не меняет данные');
  assert.equal(st.dirty, false);
  await noDragLeftovers();
});

test('mouse: отпускание над savebar и над архивом не меняет данные', async () => {
  await enterEdit();
  let src = await rowPart(G('rabota'), 0, 'name');
  const savebar = await rectOf('#savebar');
  await cdp.mouseDrag(src.x, src.y, savebar.x, savebar.y, { steps: 10 });
  let st = await state();
  assert.equal(st.dirty, false, 'drop на savebar отменяется');
  await noDragLeftovers();
  // Архив: прокручиваем вниз и бросаем на архивную группу.
  const archTop = await cdp.eval(`document.querySelector('.archive-group').getBoundingClientRect().top+scrollY`);
  await scrollTo(archTop - 500);
  src = await rowPart(G('raznoe'), 0, 'name');
  const arch = await rectOf('.archive-group .group-toggle');
  await cdp.mouseDrag(src.x, src.y, arch.x, arch.y, { steps: 10 });
  st = await state();
  assert.equal(st.dirty, false, 'drop на архив отменяется');
  assert.deepEqual(st.groups[7].items[0], u('rz-1'));
  await noDragLeftovers();
});

test('mouse: Escape отменяет drag без следов, следующий drag работает', async () => {
  await enterEdit();
  const src = await rowPart(G('rabota'), 0, 'name');
  const mid = await rowPart(G('rabota'), 3, 'row');
  await cdp.mouse('mousePressed', src.x, src.y);
  for (let i = 1; i <= 8; i++) {
    await cdp.mouse('mouseMoved', src.x, src.y + ((mid.y - src.y) * i) / 8, { pressed: true });
    await sleep(16);
  }
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-ghost')`), true, 'drag активен перед Escape');
  await cdp.key('Escape', 'Escape', 27);
  await noDragLeftovers();
  await cdp.mouse('mouseReleased', mid.x, mid.y);
  await sleep(100);
  let st = await state();
  assert.equal(st.dirty, false, 'после Escape данные не изменились');
  assert.deepEqual(st.groups[0].items[0], u('ra-1'));
  // Повторный drag после отмены работает.
  const again = await rowPart(G('rabota'), 0, 'name');
  const last = await rowPart(G('rabota'), 5, 'row');
  await cdp.mouseDrag(again.x, again.y, last.x, last.top + last.h * 0.9, { steps: 12 });
  st = await state();
  assert.deepEqual(st.groups[0].items[5], u('ra-1'), 'drag после Escape работает');
  await noDragLeftovers();
});

test('mouse: группа перетаскивается за заголовок и за ручку, архив остаётся последним', async () => {
  await enterEdit();
  // За свободную область заголовка (название группы) — ниже середины dom.
  const name = await rectOf('#rabota h2 .group-name');
  const domSec = await cdp.eval(`(()=>{const r=document.getElementById('dom').getBoundingClientRect();return {x:r.left+r.width/2,bottom:r.bottom}})()`);
  await cdp.mouseDrag(name.x, name.y, domSec.x, domSec.bottom - 15, { steps: 14 });
  let st = await state();
  assert.deepEqual(st.groups.map((g) => g.id).slice(0, 3), ['dom', 'rabota', 'pustaya'], 'группа через заголовок');
  await noDragLeftovers();
  // Обратно за ручку ≡.
  const handle = await rectOf('#rabota h2 .handle');
  const domH2 = await rectOf('#dom h2');
  await cdp.mouseDrag(handle.x, handle.y, domH2.x, domH2.y - 10, { steps: 14 });
  st = await state();
  assert.deepEqual(st.groups.map((g) => g.id).slice(0, 3), ['rabota', 'dom', 'pustaya'], 'группа обратно за ручку');
  const lastSection = await cdp.eval(`[...document.querySelectorAll('#groups > section')].at(-1).className`);
  assert.ok(lastSection.includes('archive-group'), 'архив остаётся последним');
  await noDragLeftovers();
});

test('mouse: отпускание группы над savebar не меняет порядок', async () => {
  await enterEdit();
  const name = await rectOf('#rabota h2 .group-name');
  const savebar = await rectOf('#savebar');
  await cdp.mouseDrag(name.x, name.y, savebar.x, savebar.y, { steps: 10 });
  const st = await state();
  assert.equal(st.dirty, false);
  assert.equal(st.groups[0].id, 'rabota');
  await noDragLeftovers();
});

test('mouse: автопрокрутка у нижнего края при неподвижном указателе', async () => {
  await enterEdit();
  const src = await rowPart(G('rabota'), 0, 'name');
  await cdp.mouse('mousePressed', src.x, src.y);
  const edgeY = await cdp.eval(`innerHeight-document.querySelector('#savebar').offsetHeight-30`);
  for (let i = 1; i <= 10; i++) {
    await cdp.mouse('mouseMoved', src.x, src.y + ((edgeY - src.y) * i) / 10, { pressed: true });
    await sleep(16);
  }
  const y0 = await scrollY();
  await sleep(900); // указатель неподвижен — скролл обязан продолжаться
  const y1 = await scrollY();
  assert.ok(y1 > y0 + 150, `автопрокрутка продолжается (было ${y0}, стало ${y1})`);
  const phGroup = await cdp.eval(`document.querySelector('.drag-placeholder')?.parentElement?.dataset.groupId??null`);
  assert.notEqual(phGroup, null, 'placeholder пересчитывается при прокрутке');
  await cdp.key('Escape', 'Escape', 27);
  await cdp.mouse('mouseReleased', src.x, edgeY);
  await sleep(100);
  const st = await state();
  assert.equal(st.dirty, false);
  await noDragLeftovers();
});

test('keyboard: стрелки на ручке строки и группы, фокус и live-объявление', async () => {
  await enterEdit();
  await cdp.eval(`document.querySelector('${G('rabota')} .row .handle').focus()`);
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  let st = await state();
  assert.deepEqual(st.groups[0].items.slice(0, 2), [u('ra-2'), u('ra-1')], 'ArrowDown меняет порядок');
  assert.equal(await cdp.eval(`document.activeElement.classList.contains('handle')&&document.activeElement.closest('.row').querySelector('.name').textContent`), 'Работа 1', 'фокус остаётся на ручке той же карточки');
  assert.ok(await cdp.eval(`document.getElementById('live').textContent.includes('позиция 2')`), 'live-объявление позиции');
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  st = await state();
  assert.deepEqual(st.groups[0].items.slice(0, 2), [u('ra-1'), u('ra-2')]);
  // Группа: End уводит в конец списка групп.
  await cdp.eval(`document.querySelector('#rabota h2 .handle').focus()`);
  await cdp.key('End', 'End', 35);
  st = await state();
  assert.equal(st.groups[7].id, 'rabota', 'End перемещает группу в конец');
  assert.equal(await cdp.eval(`document.activeElement.dataset.focusKey`), 'group:rabota', 'фокус остаётся на ручке группы');
});

test('keyboard: перенос через select сохраняет фокус и объявляет группу', async () => {
  await enterEdit();
  const r = await rowPart(G('rabota'), 0, 'name');
  await cdp.click(r.x, r.y);
  await cdp.waitFor(`!!document.querySelector('${G('rabota')} .panel.in-list select')`);
  await cdp.eval(`(()=>{const s=document.querySelector('${G('rabota')} .panel.in-list select');s.value='dom';s.dispatchEvent(new Event('change'))})()`);
  await sleep(150);
  const st = await state();
  assert.deepEqual(st.groups[1].items.at(-1), u('ra-1'), 'карточка в конце целевой группы');
  assert.equal(await cdp.eval(`document.activeElement.tagName==='SELECT'&&document.activeElement.dataset.focusKey?.startsWith('movesel:')`), true, 'фокус на select после переноса');
  assert.ok(await cdp.eval(`document.getElementById('live').textContent.includes('Дом')`), 'live-объявление целевой группы');
});

test('touch: вертикальное движение до удержания остаётся нативной прокруткой', { mobile: true }, async () => {
  await enterEdit();
  const r = await rowPart(G('rabota'), 3, 'name');
  await cdp.touch('touchStart', [{ x: r.x, y: r.y }]);
  await cdp.touchMoveSeq(r.x, r.y, r.x, r.y - 200, 12);
  const ghostDuring = await cdp.eval(`!!document.querySelector('.drag-ghost')`);
  await cdp.touch('touchEnd', []);
  await sleep(150);
  assert.equal(ghostDuring, false, 'drag не начинается при прокрутке до удержания');
  assert.ok((await scrollY()) > 50, 'страница прокрутилась нативно');
  const st = await state();
  assert.equal(st.dirty, false);
  await noDragLeftovers();
});

test('touch: удержание запускает drag, прокрутка подавлена, drop применяется', { mobile: true }, async () => {
  await enterEdit();
  const src = await rowPart(G('rabota'), 0, 'name');
  await cdp.touch('touchStart', [{ x: src.x, y: src.y }]);
  await sleep(400); // удержание 300мс + запас
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-ghost')`), true, 'удержание активирует drag');
  const y0 = await scrollY();
  // Цель — чуть выше третьей строки (вставка на позицию 1), вне зоны автопрокрутки.
  const dst = await rowPart(G('rabota'), 2, 'row');
  await cdp.touchMoveSeq(src.x, src.y, dst.x, dst.top - 5, 12);
  assert.equal(await scrollY(), y0, 'страница не прокручивается во время drag');
  await cdp.touch('touchEnd', []);
  await sleep(150);
  const st = await state();
  assert.deepEqual(st.groups[0].items.slice(0, 3), [u('ra-2'), u('ra-1'), u('ra-3')], 'touch-перенос применён');
  assert.equal(st.dirty, true);
  await noDragLeftovers();
});

test('touch: tap по названию открывает редактор', { mobile: true }, async () => {
  await enterEdit();
  const r = await rowPart(G('rabota'), 1, 'name');
  await cdp.touch('touchStart', [{ x: r.x, y: r.y }]);
  await sleep(50);
  await cdp.touch('touchEnd', []);
  await cdp.waitFor(`!!document.querySelector('${G('rabota')} .panel.in-list')`);
  const st = await state();
  assert.equal(st.dirty, false);
});

test('anchor: pin/unpin обычной карточки держит её экранную позицию (≤2 CSS px)', async () => {
  await enterEdit();
  const uchebaTop = await cdp.eval(`document.getElementById('ucheba').getBoundingClientRect().top+scrollY`);
  await scrollTo(uchebaTop - 300);
  const name = 'Учёба 2';
  const before = await rowTopByName(name);
  await cdp.eval(`(()=>{
    const rows=[...document.querySelectorAll('#groups .row')];
    const r=rows.find(x=>x.querySelector('.name')?.textContent===${S(name)});
    r.querySelector('.pin-btn').click();
  })()`);
  await sleep(150);
  let st = await state();
  assert.ok(st.pinned.includes(u('uc-2')), 'карточка закреплена');
  const after = await rowTopByName(name);
  assert.ok(Math.abs(after - before) <= 2, `pin: сдвиг ${Math.abs(after - before)}px ≤ 2px`);
  // Unpin из той же строки категории.
  await cdp.eval(`(()=>{
    const rows=[...document.querySelectorAll('#groups .row')];
    const r=rows.find(x=>x.querySelector('.name')?.textContent===${S(name)});
    r.querySelector('.pin-btn').click();
  })()`);
  await sleep(150);
  st = await state();
  assert.ok(!st.pinned.includes(u('uc-2')), 'карточка откреплена');
  const after2 = await rowTopByName(name);
  assert.ok(Math.abs(after2 - before) <= 2, `unpin: сдвиг ${Math.abs(after2 - before)}px ≤ 2px`);
});

test('anchor: unpin из верхнего блока держит видимого соседа (≤2 CSS px)', async () => {
  await enterEdit();
  await scrollTo(80); // запас прокрутки для компенсации, блок ещё виден
  const neighborBefore = await cdp.eval(`(()=>{
    const rows=[...document.querySelectorAll('#focus-section .row')];
    return rows[2].getBoundingClientRect().top;
  })()`);
  await cdp.eval(`(()=>{
    const rows=[...document.querySelectorAll('#focus-section .row')];
    rows[1].querySelector('.pin-btn').click(); // do-1, сосед uc-3 остаётся
  })()`);
  await sleep(150);
  const st = await state();
  assert.deepEqual(st.pinned, [u('ra-2'), u('uc-3')]);
  const neighborAfter = await cdp.eval(`(()=>{
    const rows=[...document.querySelectorAll('#focus-section .row')];
    return rows[1].getBoundingClientRect().top;
  })()`);
  assert.ok(Math.abs(neighborAfter - neighborBefore) <= 2, `сосед сдвинулся на ${Math.abs(neighborAfter - neighborBefore)}px ≤ 2px`);
  const focused = await cdp.eval(`document.activeElement.classList.contains('pin-btn')&&document.activeElement.closest('#focus-section')!==null`);
  assert.equal(focused, true, 'фокус на кнопке соседа в блоке закреплений');
});

test('view: пустые категории скрыты, в Edit видны как drop target', async () => {
  assert.equal(await cdp.eval(`!!document.getElementById('pustaya')`), false, 'пустая группа скрыта в View');
  await enterEdit();
  assert.equal(await cdp.eval(`!!document.getElementById('pustaya')`), true, 'пустая группа видна в Edit');
  assert.equal(await cdp.eval(`document.querySelector('${G('pustaya')}').classList.contains('drop-zone')`), true);
});

test('save: порядок после drag сохраняется в файл; cancel откатывает сессию', async () => {
  await enterEdit();
  const first = await rowPart(G('rabota'), 0, 'name');
  const last = await rowPart(G('rabota'), 5, 'row');
  await cdp.mouseDrag(first.x, first.y, last.x, last.top + last.h * 0.9, { steps: 12 });
  await cdp.clickSelector('#save');
  await cdp.waitFor(`!editing&&!dirty`, 5000);
  const saved = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
  assert.deepEqual(saved.groups[0].items.map((it) => it[3]).at(-1), u('ra-1'), 'порядок сохранён в файл');
  assert.deepEqual(saved.pinned, [u('ra-2'), u('do-1'), u('uc-3')]);
  assert.equal(saved.archive.length, 2, 'архив не тронут');
  // Cancel: новое изменение откатывается (confirm принимается автоматически).
  await enterEdit();
  const a = await rowPart(G('dom'), 0, 'name');
  const b = await rowPart(G('dom'), 2, 'row');
  await cdp.mouseDrag(a.x, a.y, b.x, b.top + b.h * 0.9, { steps: 10 });
  assert.equal((await state()).dirty, true);
  await cdp.clickSelector('#cancel');
  await cdp.waitFor(`!editing`, 3000);
  const st = await state();
  assert.deepEqual(st.groups[1].items, [u('do-1'), u('do-2'), u('do-3'), u('do-4')], 'cancel откатил черновик');
  const fileAfter = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
  assert.deepEqual(fileAfter.groups[1].items.map((it) => it[3]), [u('do-1'), u('do-2'), u('do-3'), u('do-4')]);
});

test('mouse: потеря capture и второй указатель не ломают сессию', async () => {
  await enterEdit();
  const src = await rowPart(G('rabota'), 0, 'name');
  const mid = await rowPart(G('rabota'), 2, 'row');
  await cdp.eval(`document.addEventListener('pointerdown',e=>{if(window.__pid===undefined)window.__pid=e.pointerId},true)`);
  await cdp.mouse('mousePressed', src.x, src.y);
  for (let i = 1; i <= 6; i++) {
    await cdp.mouse('mouseMoved', src.x, src.y + ((mid.y - src.y) * i) / 6, { pressed: true });
    await sleep(16);
  }
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-ghost')`), true, 'drag активен');
  // Второй указатель (touch) во время активного drag игнорируется.
  await cdp.touch('touchStart', [{ x: 50, y: 50, id: 2 }]);
  await sleep(50);
  await cdp.touch('touchEnd', []);
  assert.equal(await cdp.eval(`document.querySelectorAll('.drag-ghost').length`), 1, 'вторая сессия не создаётся');
  // Принудительная потеря capture: обрабатывается на следующем pointer-событии.
  await cdp.eval(`document.documentElement.releasePointerCapture(window.__pid)`);
  await cdp.mouse('mouseMoved', mid.x, mid.y + 5, { pressed: true });
  await sleep(100);
  await noDragLeftovers();
  await cdp.mouse('mouseReleased', mid.x, mid.y);
  await sleep(100);
  const st = await state();
  assert.equal(st.dirty, false, 'после потери capture данные не изменились');
  assert.deepEqual(st.groups[0].items[0], u('ra-1'));
});

test('compact 320: контролы ≥44px, строки и панели без наложений и overflow', { mobile: true, width: 320, height: 568 }, async () => {
  await enterEdit();
  // Открываем редактор карточки и архивную панель, чтобы проверить и их.
  const r = await rowPart(G('rabota'), 0, 'name');
  await cdp.click(r.x, r.y);
  await cdp.waitFor(`!!document.querySelector('.panel.in-list')`);
  const problems = await cdp.eval(`(()=>{
    const out=[];
    const vw=document.documentElement.clientWidth;
    if(document.documentElement.scrollWidth>vw)out.push('горизонтальный overflow '+(document.documentElement.scrollWidth-vw)+'px');
    for(const b of document.querySelectorAll('button,select,input')){
      if(b.closest('[hidden]')||b.disabled&&b.matches('.group-toggle'))continue;
      const r=b.getBoundingClientRect();
      if(!r.width&&!r.height)continue;
      if(r.height<44-0.5&&!b.matches('.mini'))out.push((b.className||b.tagName)+' высота '+Math.round(r.height));
      if(r.width<44-0.5&&!b.matches('.mini,select,input'))out.push((b.className||b.tagName)+' ширина '+Math.round(r.width));
      if(r.right>vw+0.5)out.push((b.className||b.tagName)+' выходит за правый край');
      if(r.left<-0.5)out.push((b.className||b.tagName)+' выходит за левый край');
    }
    return out;
  })()`);
  assert.deepEqual(problems, [], 'контролы 44px и без выхода за край');
  // Архивные строки: кнопки видимы и не уже 44px.
  const archProblems = await cdp.eval(`(()=>{
    const out=[];
    const vw=document.documentElement.clientWidth;
    for(const b of document.querySelectorAll('.archive-row button')){
      const r=b.getBoundingClientRect();
      if(r.height<43.5)out.push('архив: '+b.textContent+' высота '+Math.round(r.height));
      if(r.right>vw+0.5||r.left<-0.5)out.push('архив: '+b.textContent+' за краем');
    }
    return out;
  })()`);
  assert.deepEqual(archProblems, [], 'архивные кнопки корректны');
});

test('save: stale SHA (409) не теряет черновик и показывает ошибку', async () => {
  await enterEdit();
  const first = await rowPart(G('rabota'), 0, 'name');
  const last = await rowPart(G('rabota'), 5, 'row');
  await cdp.mouseDrag(first.x, first.y, last.x, last.top + last.h * 0.9, { steps: 12 });
  assert.equal((await state()).dirty, true);
  // Внешнее изменение файла после загрузки страницы → blob SHA устарел.
  const external = buildFixture();
  external.groups[1].name = 'Дом (изменено извне)';
  fs.writeFileSync(fixtureFile, JSON.stringify(external, null, 2) + '\n', 'utf8');
  await cdp.clickSelector('#save');
  await cdp.waitFor(`document.querySelector('#status').classList.contains('err')`, 5000);
  const st = await state();
  assert.equal(st.editing, true, 'редактор не закрывается при ошибке');
  assert.equal(st.dirty, true, 'черновик сохраняется');
  assert.deepEqual(st.groups[0].items.at(-1), u('ra-1'), 'правка не потеряна');
  assert.ok(await cdp.eval(`document.querySelector('#status').textContent.includes('изменился')`), 'сообщение о конфликте');
  const onDisk = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
  assert.equal(onDisk.groups[1].name, 'Дом (изменено извне)', 'чужая правка не затёрта');
});

// --- Скриншоты (запускаются при --screenshots) ---

async function screenshots(dir) {
  const shots = [
    { name: 'view-390-light', width: 390, height: 844, dark: false, edit: false },
    { name: 'edit-390-light', width: 390, height: 844, dark: false, edit: true },
    { name: 'view-320-light', width: 320, height: 568, dark: false, edit: false },
    { name: 'edit-320-light', width: 320, height: 568, dark: false, edit: true },
    { name: 'view-390-dark', width: 390, height: 844, dark: true, edit: false },
    { name: 'edit-390-dark', width: 390, height: 844, dark: true, edit: true },
  ];
  for (const s of shots) {
    await reset({ width: s.width, height: s.height, mobile: true });
    await cdp.setDarkMode(s.dark);
    await sleep(100);
    if (s.edit) await enterEdit();
    await cdp.screenshot(path.join(dir, `${s.name}.png`));
    // Горизонтальный overflow недопустим.
    const overflow = await cdp.eval(`document.documentElement.scrollWidth-document.documentElement.clientWidth`);
    assert.ok(overflow <= 0, `${s.name}: горизонтальный overflow ${overflow}px`);
    console.log(`  📸 ${s.name}.png (overflow ${overflow}px)`);
  }
}

// --- Запуск ---

async function startServer() {
  fixtureFile = path.join(os.tmpdir(), `compass-browser-test-${process.pid}.json`);
  writeFixture();
  server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'dev.js'), String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, COMPASS_LOCAL_FILE: fixtureFile, GITHUB_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(BASE + 'api/load');
      if (res.ok) return;
    } catch {}
    await sleep(150);
  }
  throw new Error('dev-сервер не поднялся');
}

async function main() {
  const headed = process.argv.includes('--headed');
  const withShots = process.argv.includes('--screenshots');
  const filterArg = process.argv.find((a) => a.startsWith('--filter='));
  const selected = filterArg ? tests.filter((t) => t.name.includes(filterArg.slice(9))) : tests;
  await startServer();
  cdp = await launch({ headless: !headed });
  let pass = 0;
  const failures = [];
  for (const t of selected) {
    try {
      await reset({
        mobile: !!t.opts.mobile,
        width: t.opts.width || (t.opts.mobile ? 390 : 800),
        height: t.opts.height || (t.opts.mobile ? 844 : 1200),
      });
      await t.fn();
      pass++;
      console.log(`✓ ${t.name}`);
    } catch (e) {
      failures.push({ name: t.name, error: e });
      console.log(`✗ ${t.name}\n   ${e.message}`);
      // Упавший тест мог оставить незавершённый жест — освобождаем ввод.
      try { await cdp.touch('touchEnd', []); } catch {}
      try { await cdp.mouse('mouseReleased', 10, 10); } catch {}
      try { await cdp.key('Escape', 'Escape', 27); } catch {}
    }
  }
  if (withShots) {
    const dir = path.join(ROOT, 'local', 'screenshots');
    console.log('Скриншоты →', dir);
    try {
      await screenshots(dir);
    } catch (e) {
      failures.push({ name: 'screenshots', error: e });
      console.log(`✗ screenshots: ${e.message}`);
    }
  }
  console.log(`\nИтог: ${pass}/${selected.length} пройдено${failures.length ? `, ${failures.length} упало` : ''}`);
  await cdp.close();
  if (server) server.kill();
  try { fs.rmSync(fixtureFile, { force: true }); } catch {}
  process.exit(failures.length ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  if (cdp) await cdp.close().catch(() => {});
  if (server) server.kill();
  process.exit(1);
});
