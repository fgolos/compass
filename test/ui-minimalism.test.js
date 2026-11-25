'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const page = fs.readFileSync(require.resolve('../dist/index.html'), 'utf8');

test('minimal launcher has no project or category navigator UI', () => {
  for (const obsolete of [
    'id="projects"', 'id="projEd"', 'id="tabs"', 'class="toolbar"',
    'function renderProjects', 'function renderTabs', 'shortcuts://',
  ]) {
    assert.equal(page.includes(obsolete), false, `obsolete UI remains: ${obsolete}`);
  }
  assert.match(page, /projects:data\.projects\.map/);
  assert.match(page, /projects:b\.data\.projects\.map/);
});

test('pinned section keeps an accessible name without a visible heading', () => {
  assert.match(page, /section\.setAttribute\('aria-labelledby','focus-label'\)/);
  assert.match(page, /el\('h2','sr-only','В фокусе'\)/);
  assert.match(page, /\.focus-group\{margin:4px 0 16px\}/);
});

test('edit control is a fixed, safe-area-aware 44px control', () => {
  assert.match(page, /\.view-actions\{position:fixed;/);
  assert.match(page, /right:max\(14px,env\(safe-area-inset-right\)\)/);
  assert.match(page, /bottom:calc\(14px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(page, /width:44px;height:44px/);
  assert.match(page, /editToggle.*aria-label="Редактировать список"/);
  assert.match(page, /id="collapseAll" aria-label="Свернуть все категории"/);
  assert.match(page, /\.view-actions\[hidden\],\.edit-btn\[hidden\]\{display:none\}/);
});

test('global collapse control preserves empty-group preferences and drag placeholder borders', () => {
  assert.match(page, /GroupCollapseState\.setAll\(groupIds,collapsedGroups,collapse\)/);
  assert.match(page, /groupIds=data\?data\.groups\.filter\(g=>g\.items\.length\)\.map\(g=>g\.id\):\[\]/);
  assert.match(page, /function syncCollapseControl\(\)/);
  assert.match(page, /function toggleAllGroups\(\)/);
  assert.match(page, /focus\(\{preventScroll:true\}\)/);
  assert.match(page, /\.row\+\.row:not\(\.drag-placeholder\),\.panel\.in-list\+\.row:not\(\.drag-placeholder\)/);
});

test('normal category rows have a non-interactive accessible pin indicator', () => {
  assert.match(page, /data\.pinned\.includes\(url\)&&!focused/);
  assert.match(page, /el\('span','pinned-indicator','★'\)/);
  assert.match(page, /marker\.setAttribute\('role','img'\)/);
  assert.match(page, /marker\.setAttribute\('aria-label','Закреплено'\)/);
  assert.match(page, /pinned-indicator\{[^}]*pointer-events:none/);
});

test('editor uses fixed cancel/save actions instead of a close FAB', () => {
  assert.match(page, /id="cancel">Отменить/);
  assert.match(page, /id="save">Сохранить/);
  assert.match(page, /const tg=\$\('#editToggle'\);tg\.hidden=editing/);
  assert.match(page, /\$\('#editor-content'\)\.inert=saving/);
  assert.match(page, /const syncSaveButton=\(\)=>\{/);
  assert.match(page, /document\.documentElement\.style\.setProperty\('--savebar-height'/);
  assert.match(page, /\$\('#cancel'\)\.disabled=saving/);
  assert.match(page, /if\(!data\|\|!editing\|\|!dirty\|\|saving\)return/);
  assert.match(page, /if\(!editing\|\|saving\)return/);
  assert.match(page, /if\(dirty&&!confirm\('Выйти без сохранения\? Изменения будут потеряны\.'\)\)return/);
  assert.match(page, /\$\('#cancel'\)\.focus\(\)/);
  assert.match(page, /if\('ResizeObserver' in window\)/);
  assert.match(page, /resizeObserver\.observe\(\$\('#savebar'\)\)/);
  assert.match(page, /res\.status===409\?'Список изменился/);
  assert.match(page, /Перезагрузить и потерять несохранённые изменения/);
  assert.match(page, /if\(reloadButton\)reloadButton\.focus\(\)/);
});

test('edit rows expose direct actions and stable drag cancellation', () => {
  assert.match(page, /function quickArchive\(g,it\)/);
  assert.match(page, /function quickDelete\(g,it\)/);
  assert.match(page, /'quick-action'/);
  assert.match(page, /if\(saving\)return/);
  assert.match(page, /document\.addEventListener\('pointercancel',onPointerCancel\)/);
  assert.match(page, /document\.addEventListener\('keydown',onKey\)/);
  assert.match(page, /s\.ph=el\(isRow\?'div':'section',\(isRow\?'row ':''\)\+'drag-placeholder'\)/);
  assert.match(page, /drag-ghost/);
  assert.match(page, /a\.onpointerdown=e=>/);
  assert.match(page, /h\.onpointerdown=e=>/);
  assert.match(page, /aria-keyshortcuts/);
  assert.match(page, /function archiveRowEl\(entry\)/);
  assert.match(page, /Восстановить карточку/);
  assert.match(page, /Удалить карточку из архива/);
});

test('view hides empty categories while edit mode keeps drop targets', () => {
  assert.match(page, /if\(!editing&&!g\.items\.length\)return/);
  assert.match(page, /if\(!g\.items\.length&&editing\)list\.append\(el\('div','empty-list'/);
  assert.match(page, /list\.classList\.add\('drop-zone'\)/);
});

test('pinning anchors the source row and restores its focused action', () => {
  assert.match(page, /renderAnchor=\{key:itemKey\(it\),scope:'groups',offset:current\.getBoundingClientRect\(\)\.top\}/);
  assert.match(page, /renderAnchor=\{key:itemKey\(neighbor\.it\),scope:'focus',offset:row\.getBoundingClientRect\(\)\.top\}/);
  assert.match(page, /restoreFocusKey='pin:focus:'\+itemKey\(neighbor\.it\)/);
  assert.match(page, /focus\(\{preventScroll:true\}\)/);
  assert.match(page, /overflow-anchor:none/);
  assert.match(page, /behavior:'instant'/);
  assert.doesNotMatch(page, /behavior:'auto'/);
  assert.doesNotMatch(page, /function rememberViewport/);
});

test('drag sessions reject invalid targets and preserve exact list kinds', () => {
  assert.match(page, /const hitTarget=\(x,y\)=>\{\s*const hit=document\.elementFromPoint/);
  assert.match(page, /l\.dataset\.dropKind===dropKind/);
  assert.match(page, /if\(!s\.active\)\{cleanup\(\);return\}/);
  assert.match(page, /const drop=t\?resolveDrop\(\):null/);
  assert.match(page, /scrollBy\(\{top:delta,behavior:'instant'\}\)/);
  assert.match(page, /innerHeight-\(bar&&!bar\.hidden\?bar\.offsetHeight:0\)/);
  assert.match(page, /s\.raf=requestAnimationFrame\(autoscroll\)/);
  assert.match(page, /cancelAnimationFrame\(s\.raf\)/);
  assert.match(page, /root\.addEventListener\('lostpointercapture',onLost\)/);
  assert.match(page, /document\.addEventListener\('touchmove',blockTouch,\{passive:false\}\)/);
  assert.match(page, /ReorderOperations\.applyMove/);
  assert.match(page, /src="reorder-operations\.js"/);
});
