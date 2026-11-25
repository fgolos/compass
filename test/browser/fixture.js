'use strict';

// Синтетический fixture для браузерных тестов drag-and-drop: длинная страница
// (несколько групп), пустая группа, закрепления и архив. Никаких реальных
// данных — только локальные тестовые URL.
function buildFixture() {
  const url = (slug) => `https://chatgpt.com/c/test-${slug}`;
  const group = (id, name, icon, slugs) => ({
    id,
    name,
    icon,
    items: slugs.map((slug, i) => [icon, `${name} ${i + 1}`, '', url(slug)]),
  });
  const groups = [
    group('rabota', 'Работа', '💼', ['ra-1', 'ra-2', 'ra-3', 'ra-4', 'ra-5', 'ra-6']),
    group('dom', 'Дом', '🏠', ['do-1', 'do-2', 'do-3', 'do-4']),
    { id: 'pustaya', name: 'Пустая', icon: '📭', items: [] },
    group('ucheba', 'Учёба', '📚', ['uc-1', 'uc-2', 'uc-3', 'uc-4', 'uc-5']),
    group('hobbi', 'Хобби', '🎨', ['ho-1', 'ho-2', 'ho-3', 'ho-4', 'ho-5']),
    group('zdorove', 'Здоровье', '🩺', ['zd-1', 'zd-2', 'zd-3', 'zd-4', 'zd-5']),
    group('poezdki', 'Поездки', '✈️', ['po-1', 'po-2', 'po-3', 'po-4', 'po-5']),
    group('raznoe', 'Разное', '🧩', ['rz-1', 'rz-2', 'rz-3', 'rz-4', 'rz-5']),
  ];
  return {
    projects: [['🧪', 'Тестовый проект', 'https://chatgpt.com/g/test-project']],
    groups,
    pinned: [url('ra-2'), url('do-1'), url('uc-3'), url('ho-1'), url('zd-2')],
    archive: [
      {
        item: ['🗄', 'Архивный с группой', '', url('arh-1')],
        groupId: 'dom',
        groupName: 'Дом',
        position: 1,
        archivedAt: '2026-11-20T10:00:00.000Z',
      },
      {
        item: ['🗄', 'Архивный без группы', '', url('arh-2')],
        groupId: 'udalennaya',
        groupName: 'Удалённая',
        position: 0,
        archivedAt: '2026-11-21T10:00:00.000Z',
      },
    ],
  };
}

module.exports = { buildFixture };
