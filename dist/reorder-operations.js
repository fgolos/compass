'use strict';

// Чистая логика перестановок для drag-and-drop и клавиатурных перемещений.
// Подключается в index.html и тестируется в Node (test/reorder-operations.test.js).
(function (root) {
  // Переносит model из source в target на позицию index. Индекс считается в
  // пространстве целевого списка без самого model (как позиция placeholder
  // среди остальных строк). Выход за границы ограничивается доступным
  // диапазоном. Возвращает true, если данные изменились (no-op → false).
  function applyMove(source, target, model, index) {
    if (!Array.isArray(source) || !Array.isArray(target) || !Number.isInteger(index)) return false;
    const from = source.indexOf(model);
    if (from < 0) return false;
    const max = source === target ? target.length - 1 : target.length;
    const to = Math.max(0, Math.min(index, max));
    if (source === target && to === from) return false;
    source.splice(from, 1);
    target.splice(to, 0, model);
    return true;
  }

  // Целевая позиция для клавиатурного перемещения; -1 — движения нет.
  function keyboardTarget(key, from, length) {
    if (!Number.isInteger(from) || from < 0 || from >= length) return -1;
    const to = key === 'Home' ? 0
      : key === 'End' ? length - 1
      : key === 'ArrowUp' ? from - 1
      : key === 'ArrowDown' ? from + 1
      : -1;
    return to < 0 || to >= length || to === from ? -1 : to;
  }

  const api = { applyMove, keyboardTarget };
  root.ReorderOperations = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
