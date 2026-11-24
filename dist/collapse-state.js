'use strict';

(function (root) {
  const STORAGE_KEY = 'compass.collapsed-groups.v1';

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
    try {
      const validIds = new Set(groupIds);
      const saved = [...collapsedIds].filter(id => validIds.has(id));
      root.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      // The in-memory state remains usable when browser storage is unavailable.
    }
  }

  const api = { load, save };
  root.GroupCollapseState = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
