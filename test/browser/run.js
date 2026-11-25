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
const screenshotDirArg = process.argv.find((a) => a.startsWith('--screenshot-dir='));
const screenshotDir = screenshotDirArg
  ? path.resolve(screenshotDirArg.slice('--screenshot-dir='.length))
  : path.join(ROOT, 'local', 'screenshots');

let cdp = null;
let server = null;
let fixtureFile = '';

// --- Помощники страницы ---

function writeFixture(mutate) {
  const fixture = buildFixture();
  if (mutate) mutate(fixture);
  fs.writeFileSync(fixtureFile, JSON.stringify(fixture, null, 2) + '\n', 'utf8');
}

async function reset({ width = 800, height = 1200, mobile = false, mutate } = {}) {
  writeFixture(mutate);
  cdp.dialogAction = 'accept';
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

async function assertPlaceholderBorder(label, screenshotName, expectedGroup) {
  const result = await cdp.eval(`(()=>{
    const placeholder=document.querySelector('.drag-placeholder');
    if(!placeholder)return null;
    const style=getComputedStyle(placeholder);
    return {
      group:placeholder.parentElement.dataset.groupId,
      previous:placeholder.previousElementSibling?.className||'',
      sides:['Top','Right','Bottom','Left'].map(side=>({
        style:style['border'+side+'Style'],
        width:parseFloat(style['border'+side+'Width']),
      })),
    };
  })()`);
  assert.ok(result, `${label}: не создан placeholder`);
  if (expectedGroup) assert.equal(result.group, expectedGroup, `${label}: неверная целевая группа`);
  if (screenshotName && process.argv.includes('--screenshots')) {
    await cdp.screenshot(path.join(screenshotDir, screenshotName));
  }
  assert.deepEqual(result.sides, ['Top', 'Right', 'Bottom', 'Left'].map(() => ({ style: 'dashed', width: 2 })),
    `${label}: стороны placeholder ${JSON.stringify(result.sides)}`);
  return result;
}

async function dragToRow(sourceList, sourceIndex, targetList, targetIndex, ratio, label, screenshotName, expectedGroup) {
  const source = await rowPart(sourceList, sourceIndex, 'name');
  const target = await rowPart(targetList, targetIndex, 'row');
  await cdp.mouseDrag(source.x, source.y, target.x, target.top + target.h * ratio, {
    beforeRelease: () => assertPlaceholderBorder(label, screenshotName, expectedGroup),
  });
}

// Прокрутить группу к верху видимой области (touch-тесты: с 5 закреплениями
// «Работа» при 390px уходит ниже сгиба).
async function scrollGroupToTop(id, offset = 90) {
  const top = await cdp.eval(`document.getElementById(${S(id)}).getBoundingClientRect().top+scrollY`);
  await scrollTo(Math.max(0, top - offset));
}

// Центр элемента, возвращаемого произвольным JS-выражением.
async function centerExpr(expr) {
  const rect = await cdp.eval(`(()=>{const el=${expr};if(!el)return null;const b=el.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2,top:b.top,h:b.height,bottom:b.bottom}})()`);
  if (!rect) throw new Error(`Элемент не найден: ${expr}`);
  return rect;
}

// Ждать, пока автопрокрутка дойдёт до упора (scrollY перестанет меняться).
async function waitScrollStable(maxMs = 12000) {
  let last = -1;
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const y = await scrollY();
    if (y === last) return y;
    last = y;
    await sleep(250);
  }
  return last;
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

test('edit pencil stays centered and survives rendering and editor toggle', async () => {
  for (const width of [320, 390, 800]) {
    await reset({ width, height: 844, mobile: width < 800 });
    const icon = await cdp.eval(`(()=>{
      const button=document.querySelector('#editToggle');
      const svg=button.querySelector('svg');
      const rect=button.getBoundingClientRect();
      const svgRect=svg.getBoundingClientRect();
      const box=svg.getBBox();
      return {
        button:{width:rect.width,height:rect.height},
        size:{width:svgRect.width,height:svgRect.height},
        centerOffset:{x:svgRect.left+svgRect.width/2-rect.left-rect.width/2,
          y:svgRect.top+svgRect.height/2-rect.top-rect.height/2},
        box:{x:box.x,y:box.y,width:box.width,height:box.height},
        stroke:svg.getAttribute('stroke-width'),
        label:button.getAttribute('aria-label'),title:button.title,
        hidden:svg.getAttribute('aria-hidden'),
      };
    })()`);
    assert.deepEqual(icon.button, { width: 44, height: 44 });
    assert.deepEqual(icon.size, { width: 20, height: 20 });
    assert.deepEqual(icon.centerOffset, { x: 0, y: 0 });
    assert.equal(icon.box.x + icon.box.width / 2, 12);
    assert.equal(icon.box.y + icon.box.height / 2, 12);
    assert.equal(icon.stroke, '2');
    assert.equal(icon.label, 'Редактировать список');
    assert.equal(icon.title, icon.label);
    assert.equal(icon.hidden, 'true');
    await cdp.eval('render()');
    assert.equal(await cdp.eval(`!!document.querySelector('#editToggle svg')`), true);
    await enterEdit();
    await cdp.clickSelector('#cancel');
    assert.equal(await cdp.eval(`!editing && !document.querySelector('#editToggle').hidden && !!document.querySelector('#editToggle svg')`), true);
    assert.equal(await cdp.eval(`document.activeElement.id`), 'editToggle');
  }
});

test('collapse all: persistence, mixed state, focus, archive and editor remain independent', async () => {
  await cdp.eval(`localStorage.setItem('compass.collapsed-groups.v1',JSON.stringify(['rabota','pustaya']));
    localStorage.setItem('compass.archive-collapsed.v1','false');location.reload()`);
  await cdp.waitFor(`typeof data!=='undefined'&&data&&document.querySelector('#collapseAll')&&document.querySelector('#dom .group-toggle')`);
  const before = await cdp.eval('JSON.stringify(data)');
  const savesBefore = await cdp.eval(`performance.getEntriesByType('resource').filter(e=>e.name.includes('/api/save')).length`);
  const initial = await cdp.eval(`({
    label:document.querySelector('#collapseAll').getAttribute('aria-label'),
    title:document.querySelector('#collapseAll').title,
    empty:document.querySelector('#pustaya'),
    archiveCollapsed,
    archiveHidden:document.querySelector('.archive-group .list').hidden,
    pinned:document.querySelectorAll('#focus .row').length,
  })`);
  assert.equal(initial.label, 'Свернуть все категории');
  assert.equal(initial.title, initial.label);
  assert.equal(initial.empty, null);
  assert.equal(initial.archiveCollapsed, false);
  assert.equal(initial.archiveHidden, false);
  assert.ok(initial.pinned > 0);

  await cdp.clickSelector('#collapseAll');
  const collapsed = await cdp.eval(`({
    focus:document.activeElement.id,
    label:document.querySelector('#collapseAll').getAttribute('aria-label'),
    all:[...document.querySelectorAll('#groups .group:not(.archive-group)')].every(g=>g.classList.contains('collapsed')),
    prefs:JSON.parse(localStorage.getItem('compass.collapsed-groups.v1')),
    archiveCollapsed,
    archiveHidden:document.querySelector('.archive-group .list').hidden,
    dirty,
    data:JSON.stringify(data),
    saves:performance.getEntriesByType('resource').filter(e=>e.name.includes('/api/save')).length,
  })`);
  assert.equal(collapsed.focus, 'collapseAll');
  assert.equal(collapsed.label, 'Развернуть все категории');
  assert.equal(collapsed.all, true);
  assert.ok(collapsed.prefs.includes('pustaya'), 'empty-group preference was removed');
  assert.equal(collapsed.archiveCollapsed, false);
  assert.equal(collapsed.archiveHidden, false);
  assert.equal(collapsed.dirty, false);
  assert.equal(collapsed.data, before);
  assert.equal(collapsed.saves, savesBefore);

  await cdp.key(' ', 'Space', 32, ' ');
  assert.equal(await cdp.eval(`document.querySelector('#collapseAll').getAttribute('aria-label')`), 'Свернуть все категории');
  await cdp.eval(`document.querySelector('#dom .group-toggle').click()`);
  assert.equal(await cdp.eval(`document.querySelector('#collapseAll').title`), 'Свернуть все категории');
  await cdp.clickSelector('#collapseAll');
  assert.equal(await cdp.eval(`document.querySelector('#collapseAll').title`), 'Развернуть все категории');

  await cdp.eval('location.reload()');
  await cdp.waitFor(`typeof data!=='undefined'&&data&&document.querySelector('#collapseAll')`);
  assert.equal(await cdp.eval(`document.querySelector('#collapseAll').title`), 'Развернуть все категории');
  assert.ok((await cdp.eval(`JSON.parse(localStorage.getItem('compass.collapsed-groups.v1'))`)).includes('pustaya'));
  assert.equal(await cdp.eval('archiveCollapsed'), false);
  await cdp.key('Tab', 'Tab', 9);
  assert.equal(await cdp.eval(`document.activeElement.id`), 'collapseAll');
  assert.equal(await cdp.eval(`document.activeElement.matches(':focus-visible')`), true);
  await cdp.key('Enter', 'Enter', 13, '\r');
  assert.equal(await cdp.eval(`document.querySelector('#collapseAll').title`), 'Свернуть все категории');
  assert.equal(await cdp.eval(`document.activeElement.id`), 'collapseAll');
  await cdp.clickSelector('#collapseAll');
  assert.equal(await cdp.eval(`document.querySelector('#collapseAll').title`), 'Развернуть все категории');

  await enterEdit();
  assert.equal(await cdp.eval(`document.querySelector('#viewActions').hidden`), true);
  assert.equal(await cdp.eval(`document.querySelector('#savebar').hidden`), false);
  await cdp.clickSelector('#cancel');
  await cdp.waitFor('!editing');
  assert.equal(await cdp.eval(`document.querySelector('#viewActions').hidden`), false);

  await enterEdit();
  await cdp.clickSelector('#focus .pin-btn');
  await cdp.clickSelector('#save');
  await cdp.waitFor('!editing&&!dirty');
  assert.equal(await cdp.eval(`document.querySelector('#viewActions').hidden`), false);
  assert.equal(await cdp.eval(`document.querySelector('#collapseAll').title`), 'Развернуть все категории');
});

test('collapse all: hidden when no visible ordinary categories exist', {
  mutate: f => { f.groups = []; f.pinned = []; },
}, async () => {
  assert.equal(await cdp.eval(`document.querySelector('#collapseAll').hidden`), true);
  assert.equal(await cdp.eval(`document.querySelector('#viewActions').hidden`), false);
  assert.equal(await cdp.eval(`document.querySelector('#editToggle').hidden`), false);
  assert.equal(await cdp.eval(`document.querySelectorAll('#focus .row').length`), 0);
});

test('collapse all: 44px adjacent controls and accessible bottom space across themes and widths', async () => {
  for (const width of [320, 390, 800]) {
    for (const dark of [false, true]) {
      await reset({ width, height: width === 320 ? 568 : 844, mobile: width < 650 });
      await cdp.setDarkMode(dark);
      const geometry = await cdp.eval(`(()=>{
        const group=document.querySelector('#collapseAll'),edit=document.querySelector('#editToggle');
        const a=group.getBoundingClientRect(),b=edit.getBoundingClientRect();
        return {
          clientWidth:document.documentElement.clientWidth,
          group:{width:a.width,height:a.height,left:a.left,right:a.right,top:a.top,bottom:a.bottom},
          edit:{width:b.width,height:b.height,left:b.left,right:b.right,top:b.top,bottom:b.bottom},
          hidden:document.querySelector('#viewActions').hidden,
          overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
          color:getComputedStyle(group).color,
          bg:getComputedStyle(group).backgroundColor,
        };
      })()`);
      assert.equal(geometry.hidden, false);
      assert.equal(geometry.group.width, 44);
      assert.equal(geometry.group.height, 44);
      assert.equal(geometry.edit.width, 44);
      assert.equal(geometry.edit.height, 44);
      assert.ok(geometry.group.left < geometry.edit.left);
      assert.equal(geometry.group.bottom, geometry.edit.bottom);
      assert.equal(geometry.edit.right, geometry.clientWidth - 14);
      assert.ok(geometry.overflow <= 0, `${width}px overflow ${geometry.overflow}`);
      assert.notEqual(geometry.color, geometry.bg);

      await cdp.eval(`scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})`);
      const overlaps = await cdp.eval(`(()=>{
        const fixed=document.querySelector('#viewActions').getBoundingClientRect();
        return [...document.querySelectorAll('#focus .row,#groups .row')].some(row=>{
          const r=row.getBoundingClientRect();
          return r.left<fixed.right&&r.right>fixed.left&&r.top<fixed.bottom&&r.bottom>fixed.top;
        });
      })()`);
      assert.equal(overlaps, false, `${width}px ${dark?'dark':'light'} bottom rows overlap controls`);
    }
  }
});

test('collapse all: SVG path bounds stay centered in both states on mobile and desktop', async () => {
  for (const width of [390, 800]) {
    await cdp.eval(`localStorage.setItem('compass.collapsed-groups.v1','[]')`);
    await reset({ width, height: width === 390 ? 844 : 1200, mobile: width < 650 });
    const measureCenter = async () => cdp.eval(`(()=>{
      const button=document.querySelector('#collapseAll');
      const svg=button.querySelector('svg');
      const paths=[...svg.querySelectorAll('path')];
      const boxes=paths.map(path=>path.getBBox());
      const left=Math.min(...boxes.map(box=>box.x));
      const top=Math.min(...boxes.map(box=>box.y));
      const right=Math.max(...boxes.map(box=>box.x+box.width));
      const bottom=Math.max(...boxes.map(box=>box.y+box.height));
      const center=new DOMPoint((left+right)/2,(top+bottom)/2).matrixTransform(svg.getScreenCTM());
      const rect=button.getBoundingClientRect();
      return {
        dx:center.x-(rect.left+rect.width/2),
        dy:center.y-(rect.top+rect.height/2),
        width:rect.width,
        height:rect.height,
      };
    })()`);
    const assertCentered = async (state) => {
      const geometry = await measureCenter();
      assert.equal(geometry.width, 44, `${width}px ${state}: button width`);
      assert.equal(geometry.height, 44, `${width}px ${state}: button height`);
      assert.ok(Math.abs(geometry.dx) <= 1, `${width}px ${state}: horizontal offset ${geometry.dx}px`);
      assert.ok(Math.abs(geometry.dy) <= 1, `${width}px ${state}: vertical offset ${geometry.dy}px`);
      if (process.argv.includes('--screenshots')) {
        await cdp.screenshot(path.join(screenshotDir, `collapse-all-${width}-${state}.png`));
      }
    };

    await assertCentered('collapse');
    await cdp.clickSelector('#collapseAll');
    const expandedTitle = await cdp.eval(`document.querySelector('#collapseAll').title`);
    assert.equal(expandedTitle, 'Развернуть все категории', `${width}px toggle did not enter expand state`);
    await assertCentered('expand');
  }
});

test('drag placeholder: all four dashed borders survive row, panel, group, empty and pinned insertions', async () => {
  await enterEdit();
  await dragToRow(G('rabota'), 0, G('rabota'), 1, 0.9, 'after regular row', 'drag-placeholder-after-row.png');

  await reset({ width: 390, height: 844, mobile: true });
  await enterEdit();
  await cdp.eval(`document.querySelectorAll('#rabota .row.editable')[1].querySelector('.edit-action').click()`);
  await cdp.waitFor(`!!document.querySelector('#rabota .panel.in-list')`);
  const panelSource = await rowPart(G('rabota'), 0, 'name');
  const panelTarget = await centerExpr(`document.querySelector('#rabota .panel.in-list')`);
  await cdp.mouseDrag(panelSource.x, panelSource.y, panelTarget.x, panelTarget.y, {
    beforeRelease: async () => {
      const placeholder = await assertPlaceholderBorder('after row editor panel');
      assert.match(placeholder.previous, /panel in-list/);
    },
  });

  await reset({ width: 390, height: 844, mobile: true });
  await enterEdit();
  await dragToRow(G('rabota'), 5, G('rabota'), 0, 0.1, 'first position');

  await reset({ width: 390, height: 844, mobile: true });
  await enterEdit();
  await dragToRow(G('rabota'), 0, G('rabota'), 5, 0.9, 'last position');

  await reset({ width: 390, height: 844, mobile: true });
  await enterEdit();
  await dragToRow(G('rabota'), 0, G('dom'), 0, 0.1, 'between groups', null, 'dom');

  await reset({ width: 390, height: 844, mobile: true });
  await enterEdit();
  await cdp.eval(`document.getElementById('pustaya').scrollIntoView({block:'center',behavior:'instant'})`);
  const emptySource = await rowPart(G('dom'), 3, 'name');
  const emptyTarget = await centerExpr(`document.querySelector('#pustaya .empty-list')`);
  await cdp.mouseDrag(emptySource.x, emptySource.y, emptyTarget.x, emptyTarget.y, {
    beforeRelease: () => assertPlaceholderBorder('empty group', null, 'pustaya'),
  });

  await reset({ width: 390, height: 844, mobile: true });
  await enterEdit();
  await dragToRow(G('pinned'), 0, G('pinned'), 1, 0.9, 'pinned list');

  for (const viewport of [
    { width: 320, height: 568, dark: false },
    { width: 390, height: 844, dark: true },
    { width: 800, height: 1200, dark: true },
  ]) {
    await reset({ width: viewport.width, height: viewport.height, mobile: viewport.width < 650 });
    await cdp.setDarkMode(viewport.dark);
    await enterEdit();
    await dragToRow(G('rabota'), 0, G('rabota'), 1, 0.9, `${viewport.width}px ${viewport.dark?'dark':'light'}`);
  }
});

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
  assert.deepEqual(st.pinned, [u('ra-2'), u('do-1'), u('uc-3'), u('ho-1'), u('zd-2')], 'порядок pinned не меняется');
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
  assert.deepEqual(st.pinned, [u('do-1'), u('uc-3'), u('ra-2'), u('ho-1'), u('zd-2')]);
  assert.deepEqual(st.groups[0].items, [u('ra-1'), u('ra-2'), u('ra-3'), u('ra-4'), u('ra-5'), u('ra-6')], 'группы не изменились');
  await noDragLeftovers();
});

test('mouse: закрепление из первой позиции в последнюю и обратно одним жестом', async () => {
  await enterEdit();
  const first = await rowPart('#focus-section .list', 0, 'name');
  const last = await rowPart('#focus-section .list', 4, 'row');
  await cdp.mouseDrag(first.x, first.y, last.x, last.top + last.h * 0.9, { steps: 14 });
  let st = await state();
  assert.deepEqual(st.pinned, [u('do-1'), u('uc-3'), u('ho-1'), u('zd-2'), u('ra-2')], 'закрепление в конец через 4 позиции');
  const cur = await rowPart('#focus-section .list', 4, 'name');
  const top0 = await rowPart('#focus-section .list', 0, 'row');
  await cdp.mouseDrag(cur.x, cur.y, top0.x, top0.top + top0.h * 0.1, { steps: 14 });
  st = await state();
  assert.deepEqual(st.pinned, [u('ra-2'), u('do-1'), u('uc-3'), u('ho-1'), u('zd-2')], 'возврат наверх');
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
  await scrollGroupToTop('rabota');
  const y0 = await scrollY();
  const r = await rowPart(G('rabota'), 3, 'name');
  await cdp.touch('touchStart', [{ x: r.x, y: r.y }]);
  await cdp.touchMoveSeq(r.x, r.y, r.x, r.y - 200, 12);
  const ghostDuring = await cdp.eval(`!!document.querySelector('.drag-ghost')`);
  await cdp.touch('touchEnd', []);
  await sleep(150);
  assert.equal(ghostDuring, false, 'drag не начинается при прокрутке до удержания');
  assert.ok((await scrollY()) > y0 + 50, 'страница прокрутилась нативно');
  const st = await state();
  assert.equal(st.dirty, false);
  await noDragLeftovers();
});

test('touch: удержание запускает drag, прокрутка подавлена, drop применяется', { mobile: true }, async () => {
  await enterEdit();
  await scrollGroupToTop('rabota');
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
  await scrollGroupToTop('rabota');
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
  assert.deepEqual(st.pinned, [u('ra-2'), u('uc-3'), u('ho-1'), u('zd-2')]);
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
  assert.deepEqual(saved.pinned, [u('ra-2'), u('do-1'), u('uc-3'), u('ho-1'), u('zd-2')]);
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

const rectCheckExpr = `(()=>{
  const out=[];
  const vw=document.documentElement.clientWidth;
  if(document.documentElement.scrollWidth>vw)out.push('горизонтальный overflow '+(document.documentElement.scrollWidth-vw)+'px');
  for(const b of document.querySelectorAll('button,select,input')){
    if(b.closest('[hidden]')||(b.disabled&&b.matches('.group-toggle')))continue;
    const r=b.getBoundingClientRect();
    if(!r.width&&!r.height)continue;
    const tag=(b.className||b.tagName)+' «'+(b.textContent||'').trim().slice(0,12)+'»';
    if(r.height<43.5)out.push(tag+' высота '+Math.round(r.height));
    if(r.width<43.5&&!b.matches('select,input'))out.push(tag+' ширина '+Math.round(r.width));
    if(r.right>vw+0.5)out.push(tag+' выходит за правый край');
    if(r.left<-0.5)out.push(tag+' выходит за левый край');
    const list=b.closest('.list');
    if(list){
      const lr=list.getBoundingClientRect();
      if(r.right>lr.right+0.5||r.left<lr.left-0.5)out.push(tag+' выходит за контейнер .list');
    }
  }
  return out;
})()`;

test('compact 320: контролы ≥44px, в пределах .list, без наложений и overflow', { mobile: true, width: 320, height: 568 }, async () => {
  await enterEdit();
  // Проход 1: открыт редактор обычной карточки (строка видима на экране).
  await scrollGroupToTop('rabota');
  const r = await rowPart(G('rabota'), 0, 'name');
  await cdp.click(r.x, r.y);
  await cdp.waitFor(`!!document.querySelector('.panel.in-list')`);
  assert.deepEqual(await cdp.eval(rectCheckExpr), [], 'контролы с открытым редактором карточки');
  // Проход 2: открыта панель архивной карточки без исходной группы (select категории).
  await cdp.eval(`(()=>{
    const row=[...document.querySelectorAll('.archive-group .row')].find(x=>x.querySelector('.name')?.textContent==='Архивный без группы');
    row.scrollIntoView({block:'center',behavior:'instant'});
    row.querySelector('.edit-action').click();
  })()`);
  await cdp.waitFor(`!!document.querySelector('.archive-group .panel.in-list select')`);
  assert.deepEqual(await cdp.eval(rectCheckExpr), [], 'контролы с открытой панелью архива');
  assert.deepEqual(await cdp.eval(`(()=>{
    const buttons=[...document.querySelectorAll('.archive-actions button')],errors=[];
    for(const b of buttons)if(b.scrollWidth>b.clientWidth+1)errors.push('обрезан текст '+b.textContent);
    for(let i=0;i<buttons.length;i++)for(let j=i+1;j<buttons.length;j++){
      const a=buttons[i].getBoundingClientRect(),b=buttons[j].getBoundingClientRect();
      if(a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top)errors.push('перекрываются кнопки');
    }
    return errors;
  })()`), [], 'текст и кнопки панели не перекрываются');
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

test('mouse: после отменённого/no-op drag следующий клик открывает редактор', async () => {
  await enterEdit();
  const openAndClose = async (what) => {
    const r = await rowPart(G('rabota'), 0, 'name');
    await cdp.click(r.x, r.y);
    await cdp.waitFor(`!!document.querySelector('${G('rabota')} .panel.in-list')`, 2000).catch(() => {
      throw new Error(`клик после «${what}» не открыл редактор`);
    });
    await cdp.click(r.x, r.y); // повторный клик закрывает панель
    await sleep(100);
    assert.equal(await cdp.eval(`!!document.querySelector('${G('rabota')} .panel.in-list')`), false, `панель закрыта после «${what}»`);
  };
  const dragWithoutRelease = async () => {
    const src = await rowPart(G('rabota'), 0, 'name');
    const mid = await rowPart(G('rabota'), 2, 'row');
    await cdp.mouse('mousePressed', src.x, src.y);
    for (let i = 1; i <= 6; i++) {
      await cdp.mouse('mouseMoved', src.x, src.y + ((mid.y - src.y) * i) / 6, { pressed: true });
      await sleep(16);
    }
    return mid;
  };
  // 1. Escape: фокус возвращается на ручку, следующий клик работает.
  let mid = await dragWithoutRelease();
  await cdp.key('Escape', 'Escape', 27);
  assert.equal(await cdp.eval(`document.activeElement.classList.contains('handle')`), true, 'фокус на ручке после Escape');
  await cdp.mouse('mouseReleased', mid.x, mid.y);
  await sleep(80);
  await openAndClose('Escape');
  // 2. Недопустимый drop (savebar).
  const src2 = await rowPart(G('rabota'), 0, 'name');
  const savebar = await rectOf('#savebar');
  await cdp.mouseDrag(src2.x, src2.y, savebar.x, savebar.y, { steps: 8 });
  await openAndClose('drop на savebar');
  // 3. No-op drop в тот же слот.
  const src3 = await rowPart(G('rabota'), 0, 'name');
  await cdp.mouseDrag(src3.x, src3.y, src3.x, src3.y + 10, { steps: 5 });
  await openAndClose('no-op');
  // 4. Принудительная потеря capture.
  await cdp.eval(`window.__pidc=undefined;document.addEventListener('pointerdown',e=>{if(window.__pidc===undefined)window.__pidc=e.pointerId},true)`);
  mid = await dragWithoutRelease();
  await cdp.eval(`document.documentElement.releasePointerCapture(window.__pidc)`);
  await cdp.mouse('mouseMoved', mid.x, mid.y + 5, { pressed: true });
  await sleep(80);
  await cdp.mouse('mouseReleased', mid.x, mid.y + 5);
  await sleep(80);
  await openAndClose('потеря capture');
  const st = await state();
  assert.equal(st.dirty, false, 'отменённые жесты не меняют данные');
  await noDragLeftovers();
});

test('mouse: группа первая→последняя→первая с автопрокруткой у краёв и вставкой', async () => {
  await enterEdit();
  // Вниз: указатель неподвижен у нижнего края, автопрокрутка довозит до конца.
  const name = await rectOf('#rabota h2 .group-name');
  await cdp.mouse('mousePressed', name.x, name.y);
  const edgeY = await cdp.eval(`innerHeight-document.querySelector('#savebar').offsetHeight-30`);
  for (let i = 1; i <= 10; i++) {
    await cdp.mouse('mouseMoved', name.x, name.y + ((edgeY - name.y) * i) / 10, { pressed: true });
    await sleep(16);
  }
  const bottomY = await waitScrollStable();
  assert.ok(bottomY > 400, `автопрокрутка дошла до низа (scrollY=${bottomY})`);
  // Отпускаем ниже середины последней группы — placeholder в конце списка.
  const limit = await cdp.eval(`innerHeight-document.querySelector('#savebar').offsetHeight`);
  const rz = await centerExpr(`document.getElementById('raznoe')`);
  const relY = Math.min(rz.bottom - 15, limit - 10);
  assert.ok(relY > rz.y, 'точка отпускания ниже середины последней группы');
  await cdp.mouse('mouseMoved', rz.x, relY, { pressed: true });
  await sleep(80);
  const phNext = await cdp.eval(`document.querySelector('#groups > .drag-placeholder')?.nextElementSibling?.className??null`);
  assert.ok(phNext && phNext.includes('add-line'), `placeholder в конце списка групп (next=${phNext})`);
  await cdp.mouse('mouseReleased', rz.x, relY);
  await sleep(150);
  let st = await state();
  assert.equal(st.groups[7].id, 'rabota', 'группа в конце после автопрокрутки вниз');
  await noDragLeftovers();
  // Вверх: с нижней позиции удерживаем у верхнего края до упора и вставляем первой.
  const name2 = await rectOf('#rabota h2 .group-name');
  await cdp.mouse('mousePressed', name2.x, name2.y);
  for (let i = 1; i <= 10; i++) {
    await cdp.mouse('mouseMoved', name2.x, name2.y + ((60 - name2.y) * i) / 10, { pressed: true });
    await sleep(16);
  }
  const topY = await waitScrollStable();
  assert.ok(topY <= 1, `автопрокрутка дошла до верха (scrollY=${topY})`);
  const dom = await centerExpr(`document.getElementById('dom')`);
  await cdp.mouse('mouseMoved', dom.x, dom.top + 5, { pressed: true });
  await sleep(80);
  await cdp.mouse('mouseReleased', dom.x, dom.top + 5);
  await sleep(150);
  st = await state();
  assert.deepEqual(st.groups.map((g) => g.id).slice(0, 2), ['rabota', 'dom'], 'группа снова первая');
  await noDragLeftovers();
});

test('touch: удержание тащит заголовок группы и закрепление', {
  mobile: true,
  mutate: (f) => {
    for (const g of f.groups) g.items = g.items.slice(0, 2);
    f.pinned = [u('ra-2'), u('do-1')];
  },
}, async () => {
  await enterEdit();
  // Группа: удержание на свободной области заголовка (имя группы); обе
  // группы прокручены в видимую область вне зоны автопрокрутки.
  await scrollGroupToTop('rabota');
  const name = await centerExpr(`document.querySelector('#rabota h2 .group-name')`);
  await cdp.touch('touchStart', [{ x: name.x, y: name.y }]);
  await sleep(400);
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-ghost')`), true, 'удержание активирует drag группы');
  const dom = await centerExpr(`document.getElementById('dom')`);
  await cdp.touchMoveSeq(name.x, name.y, dom.x, dom.bottom - 20, 12);
  await cdp.touch('touchEnd', []);
  await sleep(150);
  let st = await state();
  assert.deepEqual(st.groups.map((g) => g.id).slice(0, 2), ['dom', 'rabota'], 'группа перенесена touch-удержанием');
  await noDragLeftovers();
  // Закрепление: удержание на строке верхнего блока.
  await scrollTo(0);
  const p0 = await rowPart('#focus-section .list', 0, 'name');
  const p1 = await rowPart('#focus-section .list', 1, 'row');
  await cdp.touch('touchStart', [{ x: p0.x, y: p0.y }]);
  await sleep(400);
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-ghost')`), true, 'удержание активирует drag закрепления');
  await cdp.touchMoveSeq(p0.x, p0.y, p1.x, p1.top + p1.h * 0.9, 10);
  await cdp.touch('touchEnd', []);
  await sleep(150);
  st = await state();
  assert.deepEqual(st.pinned, [u('do-1'), u('ra-2')], 'закрепление перенесено touch-удержанием');
  await noDragLeftovers();
});

test('mouse: удаление карточки с подтверждением (отказ и согласие)', async () => {
  await enterEdit();
  const del = await centerExpr(`document.querySelectorAll('${G('rabota')} .row')[1].querySelector('.btn-del.quick-action')`);
  cdp.dialogAction = 'dismiss';
  await cdp.click(del.x, del.y);
  await sleep(150);
  let st = await state();
  assert.equal(st.groups[0].items.length, 6, 'отказ от подтверждения не удаляет');
  assert.equal(st.dirty, false);
  cdp.dialogAction = 'accept';
  await cdp.click(del.x, del.y);
  await sleep(150);
  st = await state();
  assert.equal(st.groups[0].items.length, 5, 'подтверждение удаляет карточку');
  assert.ok(!st.groups[0].items.includes(u('ra-2')));
  assert.ok(!st.pinned.includes(u('ra-2')), 'pin удалённой карточки снят');
});

test('archive: быстрые действия — в архив, восстановление, удаление с подтверждением', async () => {
  await enterEdit();
  // 📦 на закреплённой ra-2: уходит в архив, pin снимается, подтверждение не нужно.
  const arch = await centerExpr(`document.querySelectorAll('${G('rabota')} .row')[1].querySelector('.quick-action:not(.btn-del)')`);
  await cdp.click(arch.x, arch.y);
  await sleep(150);
  let st = await state();
  assert.equal(st.groups[0].items.length, 5);
  assert.ok(!st.pinned.includes(u('ra-2')), 'архивирование снимает pin');
  let archive = await cdp.eval(`data.archive.map(e=>({url:e.item[3],groupId:e.groupId,position:e.position}))`);
  assert.equal(archive.length, 3);
  const entry = archive.find((e) => e.url === u('ra-2'));
  assert.deepEqual(entry, { url: u('ra-2'), groupId: 'rabota', position: 1 }, 'метаданные архивной записи');
  // Восстановление в существующую исходную группу одним нажатием, на прежнюю позицию.
  await cdp.eval(`[...document.querySelectorAll('.archive-group .row')].find(x=>x.querySelector('.name')?.textContent==='Архивный с группой').scrollIntoView({block:'center',behavior:'instant'})`);
  await sleep(80);
  const restore = await centerExpr(`[...document.querySelectorAll('.archive-group .row')].find(x=>x.querySelector('.name')?.textContent==='Архивный с группой').querySelector('.quick-action:not(.btn-del)')`);
  await cdp.click(restore.x, restore.y);
  await sleep(150);
  st = await state();
  assert.deepEqual(st.groups[1].items, [u('do-1'), u('arh-1'), u('do-2'), u('do-3'), u('do-4')], 'восстановление на исходную позицию');
  assert.equal(await cdp.eval(`data.archive.length`), 2);
  // Удаление архивной записи: отказ, затем согласие. У записи без исходной
  // группы нет кнопки быстрого восстановления — только «Восстановить…» и удаление.
  await cdp.eval(`[...document.querySelectorAll('.archive-group .row')].find(x=>x.querySelector('.name')?.textContent==='Архивный без группы').scrollIntoView({block:'center',behavior:'instant'})`);
  await sleep(80);
  assert.equal(await cdp.eval(`!![...document.querySelectorAll('.archive-group .row')].find(x=>x.querySelector('.name')?.textContent==='Архивный без группы').querySelector('.quick-action:not(.btn-del)')`), false, 'у осиротевшей записи нет кнопки быстрого восстановления');
  const delBtn = await centerExpr(`[...document.querySelectorAll('.archive-group .row')].find(x=>x.querySelector('.name')?.textContent==='Архивный без группы').querySelector('.btn-del')`);
  cdp.dialogAction = 'dismiss';
  await cdp.click(delBtn.x, delBtn.y);
  await sleep(150);
  assert.equal(await cdp.eval(`data.archive.length`), 2, 'отказ не удаляет из архива');
  cdp.dialogAction = 'accept';
  await cdp.click(delBtn.x, delBtn.y);
  await sleep(150);
  assert.equal(await cdp.eval(`data.archive.length`), 1, 'подтверждение удаляет запись');
  assert.equal((await state()).dirty, true);
});

test('anchor: первое закрепление и открепление последнего (пустой блок) ≤2 CSS px', { mutate: (f) => { f.pinned = []; } }, async () => {
  await enterEdit();
  assert.equal(await cdp.eval(`!!document.querySelector('#focus-section')`), false, 'блок закреплений пуст');
  const uchebaTop = await cdp.eval(`document.getElementById('ucheba').getBoundingClientRect().top+scrollY`);
  await scrollTo(uchebaTop - 300);
  const name = 'Учёба 2';
  const clickPin = () => cdp.eval(`(()=>{
    const rows=[...document.querySelectorAll('#groups .row')];
    rows.find(x=>x.querySelector('.name')?.textContent===${S(name)}).querySelector('.pin-btn').click();
  })()`);
  const before = await rowTopByName(name);
  await clickPin(); // первое закрепление: блок появляется над контентом
  await sleep(150);
  assert.equal(await cdp.eval(`data.pinned.length`), 1);
  const after = await rowTopByName(name);
  assert.ok(Math.abs(after - before) <= 2, `первый pin: сдвиг ${Math.abs(after - before)}px ≤ 2px`);
  await clickPin(); // открепление последнего: блок исчезает целиком
  await sleep(150);
  assert.equal(await cdp.eval(`data.pinned.length`), 0);
  assert.equal(await cdp.eval(`!!document.querySelector('#focus-section')`), false);
  const after2 = await rowTopByName(name);
  assert.ok(Math.abs(after2 - before) <= 2, `последний unpin: сдвиг ${Math.abs(after2 - before)}px ≤ 2px`);
});

test('editor: Cancel и Save клавиатурой во время активного drag отменяют жест чисто', async () => {
  await enterEdit();
  // Черновик + активный drag, затем Cancel (Enter на кнопке).
  await cdp.eval(`document.querySelector('${G('rabota')} .row .handle').focus()`);
  await cdp.key('ArrowDown', 'ArrowDown', 40); // dirty: [ra-2, ra-1, ...]
  let src = await rowPart(G('dom'), 0, 'name');
  let mid = await rowPart(G('dom'), 2, 'row');
  await cdp.mouse('mousePressed', src.x, src.y);
  for (let i = 1; i <= 6; i++) {
    await cdp.mouse('mouseMoved', src.x, src.y + ((mid.y - src.y) * i) / 6, { pressed: true });
    await sleep(16);
  }
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-ghost')`), true);
  await cdp.eval(`document.querySelector('#cancel').focus()`);
  await cdp.key('Enter', 'Enter', 13, '\r'); // confirm принимается автоматически
  await cdp.waitFor(`!editing`, 3000);
  await noDragLeftovers();
  await cdp.mouse('mouseReleased', mid.x, mid.y);
  await sleep(100);
  let st = await state();
  assert.deepEqual(st.groups[0].items.slice(0, 2), [u('ra-1'), u('ra-2')], 'Cancel откатил черновик, drop не применился');
  assert.deepEqual(st.groups[1].items[0], u('do-1'));
  // Save во время активного drag: применяется черновик, не drop.
  await enterEdit();
  await cdp.eval(`document.querySelector('${G('rabota')} .row .handle').focus()`);
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  src = await rowPart(G('dom'), 0, 'name');
  mid = await rowPart(G('dom'), 2, 'row');
  await cdp.mouse('mousePressed', src.x, src.y);
  for (let i = 1; i <= 6; i++) {
    await cdp.mouse('mouseMoved', src.x, src.y + ((mid.y - src.y) * i) / 6, { pressed: true });
    await sleep(16);
  }
  assert.equal(await cdp.eval(`!!document.querySelector('.drag-ghost')`), true);
  await cdp.eval(`document.querySelector('#save').focus()`);
  await cdp.key('Enter', 'Enter', 13, '\r');
  await cdp.waitFor(`!editing&&!dirty`, 5000);
  await noDragLeftovers();
  await cdp.mouse('mouseReleased', mid.x, mid.y);
  await sleep(100);
  const saved = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
  assert.deepEqual(saved.groups[0].items.map((it) => it[3]).slice(0, 2), [u('ra-2'), u('ra-1')], 'Save сохранил черновик');
  assert.deepEqual(saved.groups[1].items.map((it) => it[3])[0], u('do-1'), 'drop во время Save не применился');
});

test('keyboard: End уводит фокус в видимую область (ensureVisible над savebar)', async () => {
  await enterEdit();
  await scrollTo(0);
  await cdp.eval(`document.querySelector('#rabota h2 .handle').focus()`);
  await cdp.key('End', 'End', 35); // группа уезжает в конец длинной страницы
  await sleep(150);
  const visible = await cdp.eval(`(()=>{
    const r=document.activeElement.getBoundingClientRect();
    const bar=document.querySelector('#savebar');
    const limit=innerHeight-(bar&&!bar.hidden?bar.offsetHeight:0);
    return r.top>=0&&r.bottom<=limit&&document.activeElement.dataset.focusKey==='group:rabota';
  })()`);
  assert.equal(visible, true, 'сфокусированная ручка видна выше savebar');
});

test('tooltips: краткие названия действий и контекстные доступные имена', async () => {
  await enterEdit();
  const actual = await cdp.eval(`(()=>{
    const fields=row=>[...row.querySelectorAll('button:not(.handle)')].map(b=>[b.title,b.getAttribute('aria-label')]);
    const rows=document.querySelectorAll('${G('rabota')} > .row');
    const pinned=document.querySelector('#focus-section .row');
    const archive=[...document.querySelectorAll('.archive-row-button')];
    return {
      ordinary:fields(rows[0]), pinnedInGroup:fields(rows[1]), pinned:fields(pinned),
      name:rows[0].querySelector('.name').title,
      archive:archive.map(fields),
    };
  })()`);
  assert.deepEqual(actual.ordinary, [
    ['Редактировать', 'Редактировать «Работа 1»'],
    ['Закрепить', 'Закрепить «Работа 1»'],
    ['В архив', 'В архив «Работа 1»'],
    ['Удалить', 'Удалить «Работа 1» из меню'],
  ]);
  assert.deepEqual(actual.pinnedInGroup, [
    ['Редактировать', 'Редактировать «Работа 2»'],
    ['Открепить', 'Открепить «Работа 2»'],
    ['В архив', 'В архив «Работа 2»'],
    ['Удалить', 'Удалить «Работа 2» из меню'],
  ]);
  assert.deepEqual(actual.pinned, [
    ['Открепить', 'Открепить «Работа 2»'],
    ['В архив', 'В архив «Работа 2»'],
    ['Удалить', 'Удалить «Работа 2» из меню'],
  ]);
  assert.equal(actual.name, 'Работа 1');
  assert.deepEqual(actual.archive, [
    [['Восстановить', 'Восстановить карточку'], ['Удалить', 'Удалить карточку из архива']],
    [['Выбрать категорию для восстановления', 'Выбрать категорию для восстановления'], ['Удалить', 'Удалить карточку из архива']],
  ]);
});

test('polish: строки, длинная группа и подсказки на 320/390 в обеих темах', async () => {
  for (const width of [320, 390, 800]) {
    for (const dark of [false, true]) {
      await cdp.setDarkMode(dark);
      await reset({ width, height: 844, mobile: width < 800, mutate: f => {
        f.groups[0].name = 'Оченьдлинноенеразрывноеназваниегруппы'.repeat(4);
        f.groups[0].items[1][1] = 'Очень длинное название карточки '.repeat(5);
      } });
      await enterEdit();
      const errors = await cdp.eval(`(()=>{
        const errors=[], vw=document.documentElement.clientWidth;
        if(document.documentElement.scrollWidth>vw)errors.push('overflow');
        for(const row of document.querySelectorAll('.row.editable,.archive-row-button')){
          const bounds=row.getBoundingClientRect();
          const parts=[...row.children].filter(e=>e.matches('button,.emoji,.name,.archive-row-content'));
          for(let i=0;i<parts.length;i++){
            const r=parts[i].getBoundingClientRect();
            if(r.left<bounds.left-1||r.right>bounds.right+1)errors.push('за краем строки');
            if(i&&r.left<parts[i-1].getBoundingClientRect().right-0.5)errors.push('перекрытие');
            if(parts[i].matches('button')&&(r.width<43.5||r.height<43.5))errors.push('кнопка меньше 44px');
            if(parts[i].matches('button')&&Math.abs((r.top+r.bottom)/2-(bounds.top+bounds.bottom)/2)>1)errors.push('кнопка на другой строке');
          }
        }
        for(const b of document.querySelectorAll('.handle,.mini,.row.editable button,.archive-row-button button')){
          if(!b.title||!b.getAttribute('aria-label'))errors.push('нет title или имени');
        }
        const g=document.querySelector('#rabota .group-name'),h=g.closest('h2'),r=g.getBoundingClientRect();
        if(r.height<25)errors.push('название группы не перенесено');
        if(h.scrollWidth>h.clientWidth+1)errors.push('переполнение заголовка');
        const archive=document.querySelector('.archive-row-button');
        if([...archive.children].findIndex(x=>x.classList.contains('archive-row-content'))>
           [...archive.children].findIndex(x=>x.matches('button')))errors.push('архив: текст после действий');
        if(document.querySelector('#focus-section .name').title!==${S('Очень длинное название карточки '.repeat(5))})errors.push('полное название закрепления');
        return errors;
      })()`);
      assert.deepEqual(errors, [], `${width}px, ${dark ? 'dark' : 'light'}`);
    }
  }
});

test('polish: выбор восстановления внизу виден, фокусируется и позволяет отменить или восстановить', { mobile: true, width: 320, height: 568 }, async () => {
  await enterEdit();
  await cdp.eval(`scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})`);
  const chooser = `[...document.querySelectorAll('.archive-row-button')].find(r=>r.querySelector('.name').textContent==='Архивный без группы').querySelector('.edit-action')`;
  const button = await centerExpr(chooser);
  await cdp.click(button.x, button.y);
  await cdp.waitFor(`!!document.querySelector('.archive-group select')`);
  const geometry = await cdp.eval(`(()=>{
    const s=document.querySelector('.archive-group select'),p=s.closest('.panel'),r=p.getBoundingClientRect();
    return {focused:document.activeElement===s,top:r.top,bottom:r.bottom,limit:document.querySelector('#savebar').getBoundingClientRect().top};
  })()`);
  assert.equal(geometry.focused, true);
  assert.ok(geometry.top >= 0 && geometry.bottom <= geometry.limit + 1, JSON.stringify(geometry));
  assert.equal(await cdp.eval('data.archive.length'), 2);
  await cdp.clickSelector('#cancel');
  await cdp.waitFor('!editing');
  assert.equal(await cdp.eval('data.archive.length'), 2);
  await enterEdit();
  await cdp.eval(`scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})`);
  const again = await centerExpr(chooser);
  await cdp.click(again.x, again.y);
  await cdp.waitFor(`!!document.querySelector('.archive-group select')`);
  await cdp.eval(`(()=>{const s=document.querySelector('.archive-group select');s.value='dom';s.dispatchEvent(new Event('change'))})()`);
  const restore = await centerExpr(`document.querySelector('.archive-group .panel .grow')`);
  await cdp.click(restore.x, restore.y);
  await cdp.waitFor(`data.archive.length===1`);
  assert.ok((await state()).groups[1].items.includes(u('arh-2')));
});

test('polish: индикатор закрепления доступен и контрастен в обеих темах', async () => {
  for (const dark of [false, true]) {
    await cdp.setDarkMode(dark);
    await reset({ width: 390, height: 844, mobile: true });
    const result = await cdp.eval(`(()=>{
      const m=document.querySelector('#groups .pinned-indicator'), style=getComputedStyle(m);
      const rgb=s=>s.match(/\\d+/g).slice(0,3).map(Number);
      const lum=c=>c.map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((a,x,i)=>a+x*[.2126,.7152,.0722][i],0);
      const a=lum(rgb(style.color)),b=lum(rgb(getComputedStyle(m.closest('.list')).backgroundColor));
      return {size:parseFloat(style.fontSize),contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),
        label:m.getAttribute('aria-label'),next:m.nextElementSibling?.classList.contains('arrow'),
        focus:!!document.querySelector('#focus-section .pinned-indicator'),archive:!!document.querySelector('.archive-group .pinned-indicator')};
    })()`);
    assert.ok(result.size >= 16 && result.size <= 18);
    assert.ok(result.contrast >= 3, JSON.stringify(result));
    assert.equal(result.label, 'Закреплено');
    assert.equal(result.next, true);
    assert.equal(result.focus || result.archive, false);
  }
});

test('polish: при отсутствии категорий выбор восстановления фокусирует подсказку', {
  mobile: true, width: 320, height: 568,
  mutate: f => { f.groups = []; f.pinned = []; },
}, async () => {
  await enterEdit();
  const chooser = await centerExpr(`document.querySelector('.archive-row-button .edit-action')`);
  await cdp.click(chooser.x, chooser.y);
  await cdp.waitFor(`!!document.querySelector('.archive-guidance')`);
  assert.equal(await cdp.eval(`document.activeElement.classList.contains('archive-guidance')`), true);
  assert.equal(await cdp.eval(`document.querySelector('.archive-group .panel select')`), null);
  assert.equal(await cdp.eval(`data.archive.length`), 2);
});

// --- Скриншоты (запускаются при --screenshots) ---

async function screenshots(dir) {
  const archivePrep = async () => {
    await cdp.eval(`(()=>{
      const row=[...document.querySelectorAll('.archive-group .row')].find(x=>x.querySelector('.name')?.textContent==='Архивный без группы');
      row.scrollIntoView({block:'center',behavior:'instant'});
      row.querySelector('.edit-action').click();
    })()`);
    await cdp.waitFor(`!!document.querySelector('.archive-group .panel.in-list select')`);
  };
  const shots = [
    { name: 'view-800-light', width: 800, height: 1200, mobile: false, dark: false, edit: false },
    { name: 'view-800-dark', width: 800, height: 1200, mobile: false, dark: true, edit: false },
    { name: 'view-390-light', width: 390, height: 844, dark: false, edit: false },
    { name: 'edit-390-light', width: 390, height: 844, dark: false, edit: true },
    { name: 'view-320-light', width: 320, height: 568, dark: false, edit: false },
    { name: 'edit-320-light', width: 320, height: 568, dark: false, edit: true },
    { name: 'view-390-dark', width: 390, height: 844, dark: true, edit: false },
    { name: 'edit-390-dark', width: 390, height: 844, dark: true, edit: true },
    { name: 'view-320-dark', width: 320, height: 568, dark: true, edit: false },
    { name: 'edit-320-dark', width: 320, height: 568, dark: true, edit: true },
    { name: 'edit-390-light-archive', width: 390, height: 844, dark: false, edit: true, prep: archivePrep },
    { name: 'edit-320-dark-archive', width: 320, height: 568, dark: true, edit: true, prep: archivePrep },
  ];
  for (const s of shots) {
    await reset({ width: s.width, height: s.height, mobile: s.mobile !== false });
    await cdp.setDarkMode(s.dark);
    await sleep(100);
    if (s.edit) await enterEdit();
    if (s.prep) await s.prep();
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
        mutate: t.opts.mutate,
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
    console.log('Скриншоты →', screenshotDir);
    try {
      await screenshots(screenshotDir);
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
