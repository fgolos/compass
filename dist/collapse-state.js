'use strict';

(function (root) {
  const STORAGE_KEY = 'compass.collapsed-groups.v1';
  const ARCHIVE_STORAGE_KEY = 'compass.archive-collapsed.v1';

  function listId(index, groupIds) {
    let id = `compass-group-items-${index}`;
    const ids = new Set(groupIds);
    while (ids.has(id)) id += '-list';
    return id;
  }

  function load(groupIds) {
    try {
      const saved = JSON.parse(root.localStorage.getItem(STORAGE_KEY) || '[]');
      if (!Array.isArray(saved) || saved.some(id => typeof id !== 'string')) return new Set();
      const validIds = new Set(groupIds);
      return new Set(saved.filter(id => validIds.has(id)));
    } catch {
      return new Set();
    }
  }

  function save(groupIds, collapsedIds) {
    const validIds = new Set(groupIds);
    for (const id of collapsedIds) {
      if (!validIds.has(id)) collapsedIds.delete(id);
    }

    try {
      root.localStorage.setItem(STORAGE_KEY, JSON.stringify([...collapsedIds]));
    } catch {
      // The in-memory state remains usable when browser storage is unavailable.
    }
  }

  function setAll(groupIds, collapsedIds, collapsed) {
    for (const id of groupIds) {
      if (collapsed) collapsedIds.add(id);
      else collapsedIds.delete(id);
    }
  }

  function archiveListId(groupIds) {
    let id = 'compass-archive-items';
    const ids = new Set(groupIds);
    while (ids.has(id)) id += '-list';
    return id;
  }

  function loadArchive() {
    try {
      const saved = root.localStorage.getItem(ARCHIVE_STORAGE_KEY);
      return saved === 'true' ? true : saved === 'false' ? false : true;
    } catch {
      return true;
    }
  }

  function saveArchive(collapsed) {
    try {
      root.localStorage.setItem(ARCHIVE_STORAGE_KEY, String(Boolean(collapsed)));
    } catch {
      // The in-memory state remains usable when browser storage is unavailable.
    }
  }

  const api = { listId, load, save, setAll, archiveListId, loadArchive, saveArchive };
  root.GroupCollapseState = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
